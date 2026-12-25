<?php

namespace App\Modules\Billing\Services;

use App\Modules\Notifications\PlatformMailer;
use App\Modules\Payments\Support\PaytmChecksum;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\LocalizationHelper;
use App\Support\PlatformConfig;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class SaasBillingService
{
    /** @var list<string> */
    public const SUPPORTED_ONLINE_GATEWAYS = ['razorpay', 'stripe', 'phonepe', 'paytm'];

    /** @var list<string> */
    public const COMING_SOON_GATEWAYS = ['payu', 'paypal', 'paystack', 'flutterwave', 'mollie', 'dodopayments'];

    public const COMING_SOON_ERROR_CODE = 'gateway.coming_soon';

    public const COMING_SOON_MESSAGE = 'This payment gateway is coming soon and not yet available for live checkout.';

    public function isComingSoonGateway(string $provider): bool
    {
        $clean = strtolower(trim($provider));
        if (! in_array($clean, self::COMING_SOON_GATEWAYS, true)) {
            return false;
        }

        if ((bool) config('billing.enable_coming_soon_gateways', false)) {
            return false;
        }

        if ((bool) config("billing.gateways.{$clean}.enabled", false)) {
            return false;
        }

        return true;
    }

    /**
     * Initiate a live SaaS subscription or payment-link checkout session for any of the
     * 4 supported gateways (razorpay, stripe, phonepe, paytm). Explicitly gates the 6
     * unimplemented gateways behind 422 `gateway.coming_soon` unless enabled by feature flag.
     *
     * @param  array<string, mixed>  $gwConfig
     * @param  array<string, mixed>  $context
     * @return array<string, mixed>
     */
    public function initiateGatewayCheckout(string $gateway, array $gwConfig, array $context): array
    {
        $provider = strtolower(trim($gateway));
        if ($this->isComingSoonGateway($provider)) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => self::COMING_SOON_ERROR_CODE,
                'error' => self::COMING_SOON_MESSAGE,
            ];
        }

        if (! in_array($provider, self::SUPPORTED_ONLINE_GATEWAYS, true)) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'gateway.not_configured',
                'error' => "Payment gateway '{$provider}' is not supported.",
            ];
        }

        if (array_key_exists('enabled', $gwConfig) && $gwConfig['enabled'] !== true) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'gateway.not_configured',
                'error' => "Payment gateway '{$provider}' is not enabled on this platform.",
            ];
        }

        if (! $this->hasRequiredGatewayCredentials($provider, $gwConfig)) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'gateway.credentials_incomplete',
                'error' => ucfirst($provider).' credentials are incomplete.',
            ];
        }

        $referenceId = trim((string) ($context['reference_id'] ?? ('SAAS-'.strtoupper(Str::random(10)))));
        $amountPaise = (int) ($context['amount_paise'] ?? 0);
        if ($amountPaise <= 0) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'validation.failed',
                'error' => 'Checkout amount must be greater than zero.',
            ];
        }

        $currency = strtoupper(trim((string) ($context['currency'] ?? ($gwConfig['currency'] ?? 'INR')))) ?: 'INR';
        $mode = (string) ($gwConfig['mode'] ?? 'test');
        $tenantId = trim((string) ($context['tenant_id'] ?? ''));
        $notes = is_array($context['notes'] ?? null) ? $context['notes'] : [];
        $notes['reference_id'] = $referenceId;
        if ($tenantId !== '' && ! isset($notes['tenant_id'])) {
            $notes['tenant_id'] = $tenantId;
        }

        if ($provider === 'razorpay') {
            try {
                $resp = Http::timeout(10)
                    ->withBasicAuth((string) $gwConfig['key_id'], (string) $gwConfig['key_secret'])
                    ->post('https://api.razorpay.com/v1/orders', [
                        'amount' => $amountPaise,
                        'currency' => $currency,
                        'receipt' => $referenceId,
                        'notes' => $notes,
                    ]);
                if (! $resp->successful() || ! $resp->json('id')) {
                    return [
                        'ok' => false,
                        'status' => 502,
                        'code' => 'gateway.order_failed',
                        'error' => 'Could not create Razorpay order: '.($resp->json('error.description') ?? 'HTTP '.$resp->status()),
                    ];
                }

                return [
                    'ok' => true,
                    'gateway' => 'razorpay',
                    'gateway_order_id' => (string) $resp->json('id'),
                    'client_secret' => null,
                    'payment_url' => null,
                    'redirect_form' => null,
                    'txn_token' => null,
                    'key_id' => (string) $gwConfig['key_id'],
                    'publishable_key' => null,
                    'mode' => $mode,
                    'currency' => $currency,
                ];
            } catch (\Throwable $e) {
                return [
                    'ok' => false,
                    'status' => 502,
                    'code' => 'gateway.unreachable',
                    'error' => 'Could not reach Razorpay API: '.$e->getMessage(),
                ];
            }
        }

        if ($provider === 'stripe') {
            try {
                $stripePayload = [
                    'amount' => $amountPaise,
                    'currency' => strtolower($currency),
                ];
                foreach ($notes as $k => $v) {
                    $stripePayload["metadata[{$k}]"] = (string) $v;
                }
                $resp = Http::timeout(10)
                    ->asForm()
                    ->withToken((string) $gwConfig['secret_key'])
                    ->post('https://api.stripe.com/v1/payment_intents', $stripePayload);
                if (! $resp->successful() || ! $resp->json('id')) {
                    return [
                        'ok' => false,
                        'status' => 502,
                        'code' => 'gateway.order_failed',
                        'error' => 'Could not create Stripe PaymentIntent: '.($resp->json('error.message') ?? 'HTTP '.$resp->status()),
                    ];
                }

                return [
                    'ok' => true,
                    'gateway' => 'stripe',
                    'gateway_order_id' => (string) $resp->json('id'),
                    'client_secret' => (string) $resp->json('client_secret', ''),
                    'payment_url' => null,
                    'redirect_form' => null,
                    'txn_token' => null,
                    'key_id' => (string) ($gwConfig['publishable_key'] ?? ''),
                    'publishable_key' => (string) ($gwConfig['publishable_key'] ?? ''),
                    'mode' => $mode,
                    'currency' => $currency,
                ];
            } catch (\Throwable $e) {
                return [
                    'ok' => false,
                    'status' => 502,
                    'code' => 'gateway.unreachable',
                    'error' => 'Could not reach Stripe API: '.$e->getMessage(),
                ];
            }
        }

        if ($provider === 'phonepe') {
            $merchantId = trim((string) $gwConfig['merchant_id']);
            $saltKey = trim((string) $gwConfig['salt_key']);
            $saltIndex = trim((string) ($gwConfig['salt_index'] ?? '1')) ?: '1';
            $providerId = trim((string) ($gwConfig['provider_id'] ?? ''));
            $live = $mode === 'live';
            $base = $live
                ? 'https://api.phonepe.com/apis/hermes'
                : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
            $merchantTxnId = substr(preg_replace('/[^A-Za-z0-9_-]/', '', $referenceId) ?: ('SAAS'.strtoupper(Str::random(10))), 0, 34);
            $returnUrl = trim((string) ($context['return_url'] ?? '')) ?: UrlResolver::consoleUrl('/billing', $tenantId !== '' ? $tenantId : null);
            $callbackUrl = trim((string) ($context['callback_url'] ?? '')) ?: UrlResolver::webhookUrl('/api/v1/public/webhooks/billing/phonepe');
            $userSlug = preg_replace('/[^A-Za-z0-9]/', '', $tenantId) ?: 'SAAS';

            $payload = [
                'merchantId' => $merchantId,
                'merchantTransactionId' => $merchantTxnId,
                'merchantUserId' => substr('TENANT_'.$userSlug, 0, 36),
                'amount' => $amountPaise,
                'redirectUrl' => $returnUrl,
                'redirectMode' => 'REDIRECT',
                'callbackUrl' => $callbackUrl,
                'paymentInstrument' => [
                    'type' => 'PAY_PAGE',
                ],
            ];
            $mobileDigits = substr(preg_replace('/\D/', '', (string) ($context['customer_phone'] ?? '')) ?? '', -10);
            if (strlen($mobileDigits) === 10) {
                $payload['mobileNumber'] = $mobileDigits;
            }

            $encoded = base64_encode((string) json_encode($payload, JSON_UNESCAPED_SLASHES));
            $xVerify = hash('sha256', $encoded.'/pg/v1/pay'.$saltKey).'###'.$saltIndex;
            $headers = [
                'Content-Type' => 'application/json',
                'Accept' => 'application/json',
                'X-VERIFY' => $xVerify,
            ];
            if ($providerId !== '') {
                $headers['X-PROVIDER-ID'] = $providerId;
            }

            try {
                $resp = Http::timeout(10)
                    ->withHeaders($headers)
                    ->post($base.'/pg/v1/pay', ['request' => $encoded]);
                $body = $resp->json() ?? [];
                $redirectUrl = (string) data_get($body, 'data.instrumentResponse.redirectInfo.url', '');
                if (! $resp->successful() || empty($body['success']) || $redirectUrl === '') {
                    return [
                        'ok' => false,
                        'status' => 502,
                        'code' => 'gateway.order_failed',
                        'error' => 'Could not create PhonePe checkout session: '.((string) ($body['message'] ?? $body['code'] ?? ('HTTP '.$resp->status()))),
                    ];
                }

                return [
                    'ok' => true,
                    'gateway' => 'phonepe',
                    'gateway_order_id' => $merchantTxnId,
                    'merchant_transaction_id' => $merchantTxnId,
                    'client_secret' => null,
                    'payment_url' => $redirectUrl,
                    'redirect_form' => null,
                    'txn_token' => null,
                    'key_id' => $merchantId,
                    'publishable_key' => null,
                    'mode' => $mode,
                    'currency' => 'INR',
                ];
            } catch (\Throwable $e) {
                return [
                    'ok' => false,
                    'status' => 502,
                    'code' => 'gateway.unreachable',
                    'error' => 'Could not reach PhonePe API: '.$e->getMessage(),
                ];
            }
        }

        // Paytm All-In-One initiateTransaction
        $mid = trim((string) $gwConfig['mid']);
        $merchantKey = trim((string) $gwConfig['merchant_key']);
        $live = $mode === 'live';
        $host = $live ? 'https://securegw.paytm.in' : 'https://securegw-stage.paytm.in';
        $website = trim((string) ($gwConfig['website'] ?? '')) ?: ($live ? 'DEFAULT' : 'WEBSTAGING');
        $orderId = substr(preg_replace('/[^A-Za-z0-9_-]/', '', $referenceId) ?: ('PTM'.strtoupper(Str::random(10))), 0, 40);
        $callbackUrl = trim((string) ($context['callback_url'] ?? '')) ?: UrlResolver::webhookUrl('/api/v1/public/webhooks/billing/paytm');
        $custSlug = preg_replace('/[^A-Za-z0-9]/', '', $tenantId) ?: 'SAAS';

        $body = [
            'requestType' => 'Payment',
            'mid' => $mid,
            'websiteName' => $website,
            'orderId' => $orderId,
            'callbackUrl' => $callbackUrl,
            'txnAmount' => [
                'value' => number_format($amountPaise / 100, 2, '.', ''),
                'currency' => $currency,
            ],
            'userInfo' => [
                'custId' => substr('TENANT_'.$custSlug, 0, 36),
            ],
        ];
        $signature = PaytmChecksum::signBody($body, $merchantKey);

        try {
            $resp = Http::timeout(10)->post(
                $host.'/theia/api/v1/initiateTransaction?mid='.rawurlencode($mid).'&orderId='.rawurlencode($orderId),
                [
                    'body' => $body,
                    'head' => ['signature' => $signature],
                ]
            );
            $txnToken = (string) $resp->json('body.txnToken', '');
            if (! $resp->successful() || $txnToken === '') {
                return [
                    'ok' => false,
                    'status' => 502,
                    'code' => 'gateway.order_failed',
                    'error' => 'Could not create Paytm checkout session: '.((string) ($resp->json('body.resultInfo.resultMsg') ?? ('HTTP '.$resp->status()))),
                ];
            }

            $actionUrl = $host.'/theia/api/v1/showPaymentPage?mid='.rawurlencode($mid).'&orderId='.rawurlencode($orderId);

            return [
                'ok' => true,
                'gateway' => 'paytm',
                'gateway_order_id' => $orderId,
                'client_secret' => null,
                'payment_url' => $actionUrl,
                'txn_token' => $txnToken,
                'redirect_form' => [
                    'action' => $actionUrl,
                    'method' => 'POST',
                    'fields' => [
                        'mid' => $mid,
                        'orderId' => $orderId,
                        'txnToken' => $txnToken,
                    ],
                ],
                'key_id' => $mid,
                'publishable_key' => null,
                'mode' => $mode,
                'currency' => $currency,
            ];
        } catch (\Throwable $e) {
            return [
                'ok' => false,
                'status' => 502,
                'code' => 'gateway.unreachable',
                'error' => 'Could not reach Paytm API: '.$e->getMessage(),
            ];
        }
    }

    public function nextInvoiceNumber(): string
    {
        $legal = DB::table('platform_settings')->first();
        $prefix = trim((string) ($legal->invoice_prefix ?? 'SFX-'));
        if ($prefix === '') {
            $prefix = 'SFX-';
        }

        return DB::transaction(function () use ($prefix): string {
            $seq = DB::table('billing_invoice_sequences')
                ->where('prefix', $prefix)
                ->lockForUpdate()
                ->first();

            if (! $seq) {
                $existingMax = $this->inferExistingMaxSequence($prefix);
                $next = $existingMax + 1;
                DB::table('billing_invoice_sequences')->insert([
                    'prefix' => $prefix,
                    'last_number' => $next,
                    'updated_at' => now(),
                ]);
            } else {
                $next = ((int) $seq->last_number) + 1;
                DB::table('billing_invoice_sequences')
                    ->where('prefix', $prefix)
                    ->update([
                        'last_number' => $next,
                        'updated_at' => now(),
                    ]);
            }

            return $prefix.str_pad((string) $next, 6, '0', STR_PAD_LEFT);
        });
    }

    /**
     * @return array{subtotal_paise: int, cgst_paise: int, sgst_paise: int, igst_paise: int, tax_paise: int, total_paise: int}
     */
    public function computeTax(int $subtotalPaise, ?string $tenantGstin = null, ?string $platformGstin = null): array
    {
        $subtotalPaise = max(0, $subtotalPaise);
        $taxPaise = (int) round($subtotalPaise * 1800 / 10000);

        $tState = $this->gstStateCode($tenantGstin);
        $pState = $this->gstStateCode($platformGstin);
        $isInterState = $tState !== null && $pState !== null && $tState !== $pState;

        if ($isInterState) {
            $cgst = 0;
            $sgst = 0;
            $igst = $taxPaise;
        } else {
            $cgst = intdiv($taxPaise, 2);
            $sgst = $taxPaise - $cgst;
            $igst = 0;
        }

        return [
            'subtotal_paise' => $subtotalPaise,
            'cgst_paise' => $cgst,
            'sgst_paise' => $sgst,
            'igst_paise' => $igst,
            'tax_paise' => $taxPaise,
            'total_paise' => $subtotalPaise + $taxPaise,
        ];
    }

    /**
     * Compute unused-days credit when upgrading mid-cycle from an active paid subscription.
     */
    public function computeUpgradeProration(?object $currentSub, int $newSubtotalPaise): int
    {
        if (! $currentSub || $currentSub->status !== 'active') {
            return 0;
        }
        $currentAmount = (int) ($currentSub->amount_paise ?? 0);
        if ($currentAmount <= 0 || $newSubtotalPaise <= $currentAmount) {
            return 0;
        }
        if (empty($currentSub->current_period_start) || empty($currentSub->current_period_end)) {
            return 0;
        }

        $start = Carbon::parse($currentSub->current_period_start);
        $end = Carbon::parse($currentSub->current_period_end);
        $now = now();

        if ($now->gte($end) || $end->lte($start)) {
            return 0;
        }

        $totalSeconds = max(1, $start->diffInSeconds($end));
        $remainingSeconds = max(0, $now->diffInSeconds($end, false));
        $credit = (int) floor($currentAmount * ($remainingSeconds / $totalSeconds));

        return min($newSubtotalPaise, max(0, $credit));
    }

    /**
     * Server-side payment verification. Never trusts client-known checkout_token.
     *
     * @param  array<string, mixed>  $gwConfig
     * @param  array<string, mixed>  $pending
     * @return array{ok: bool, error?: string}
     */
    public function verifyGatewayPayment(string $gateway, array $gwConfig, array $pending, string $paymentId, string $signature): array
    {
        $cleanGateway = strtolower(trim($gateway));
        if ($this->isComingSoonGateway($cleanGateway)) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => self::COMING_SOON_ERROR_CODE,
                'error' => self::COMING_SOON_MESSAGE,
            ];
        }

        $cleanPaymentId = trim($paymentId);
        if ($cleanPaymentId === '') {
            return ['ok' => false, 'error' => 'Payment reference ID is required.'];
        }

        // SEC-09: Enforce single-use (gateway, gateway_payment_id) across invoices and payment links
        if ($this->isGatewayPaymentAlreadyRedeemed($cleanGateway, $cleanPaymentId)) {
            return ['ok' => false, 'error' => 'This payment transaction has already been redeemed.'];
        }

        if ($cleanGateway === 'razorpay') {
            $keyId = trim((string) ($gwConfig['key_id'] ?? ''));
            $keySecret = trim((string) ($gwConfig['key_secret'] ?? ''));
            $orderId = trim((string) ($pending['gateway_order_id'] ?? ''));

            if ($keyId === '' || $keySecret === '' || $orderId === '') {
                return ['ok' => false, 'error' => 'Razorpay gateway order or credentials missing.'];
            }

            $expected = hash_hmac('sha256', $orderId.'|'.$cleanPaymentId, $keySecret);
            if (! hash_equals($expected, $signature)) {
                return ['ok' => false, 'error' => 'Invalid Razorpay payment signature.'];
            }

            // Server-to-server verification against Razorpay Payments API
            try {
                $resp = Http::timeout(10)
                    ->withBasicAuth($keyId, $keySecret)
                    ->get('https://api.razorpay.com/v1/payments/'.urlencode($cleanPaymentId));

                if (! $resp->successful()) {
                    return ['ok' => false, 'error' => 'Razorpay payment lookup failed (HTTP '.$resp->status().').'];
                }

                $status = (string) $resp->json('status', '');
                $amount = (int) $resp->json('amount', 0);
                $respOrderId = (string) $resp->json('order_id', '');

                if (! in_array($status, ['captured', 'authorized'], true)) {
                    return ['ok' => false, 'error' => "Razorpay payment status is '{$status}', expected captured."];
                }
                if ($amount <= 0 || $amount < (int) ($pending['amount_paise'] ?? 0)) {
                    return ['ok' => false, 'error' => 'Captured Razorpay amount is less than invoice total.'];
                }
                if ($respOrderId !== '' && $respOrderId !== $orderId) {
                    return ['ok' => false, 'error' => 'Razorpay payment order_id mismatch.'];
                }

                return ['ok' => true];
            } catch (\Throwable $e) {
                return ['ok' => false, 'error' => 'Could not verify payment with Razorpay: '.$e->getMessage()];
            }
        }

        if ($cleanGateway === 'stripe') {
            $secretKey = trim((string) ($gwConfig['secret_key'] ?? ''));
            $expectedOrderId = trim((string) ($pending['gateway_order_id'] ?? ''));
            if ($secretKey === '' || $expectedOrderId === '') {
                return ['ok' => false, 'error' => 'Stripe secret key or expected PaymentIntent is missing.'];
            }
            // SEC-09: Bind verification strictly to the server-created PaymentIntent ID
            if (! hash_equals($expectedOrderId, $cleanPaymentId)) {
                return ['ok' => false, 'error' => 'Stripe PaymentIntent ID does not match this checkout session.'];
            }
            try {
                $resp = Http::timeout(10)
                    ->withToken($secretKey)
                    ->get('https://api.stripe.com/v1/payment_intents/'.urlencode($cleanPaymentId));

                if (! $resp->successful()) {
                    return ['ok' => false, 'error' => 'Stripe PaymentIntent verification failed (HTTP '.$resp->status().').'];
                }
                $status = (string) $resp->json('status', '');
                $amount = (int) $resp->json('amount_received', $resp->json('amount', 0));
                $expectedAmount = (int) ($pending['amount_paise'] ?? 0);
                if ($status !== 'succeeded') {
                    return ['ok' => false, 'error' => "Stripe payment status is '{$status}', expected succeeded."];
                }
                if ($amount <= 0 || $amount < $expectedAmount) {
                    return ['ok' => false, 'error' => 'Stripe payment amount mismatch.'];
                }

                $respCurrency = strtolower(trim((string) $resp->json('currency', '')));
                $expectedCurrency = strtolower(trim((string) ($pending['currency'] ?? $gwConfig['currency'] ?? 'inr')));
                if ($respCurrency !== '' && $expectedCurrency !== '' && $respCurrency !== $expectedCurrency) {
                    return ['ok' => false, 'error' => 'Stripe payment currency mismatch.'];
                }

                $metadata = $resp->json('metadata');
                if (is_array($metadata) && $metadata !== []) {
                    if (isset($metadata['tenant_id']) && ! empty($pending['tenant_id']) && (string) $metadata['tenant_id'] !== (string) $pending['tenant_id']) {
                        return ['ok' => false, 'error' => 'Stripe payment tenant metadata mismatch.'];
                    }
                    if (isset($metadata['reference_id']) && ! empty($pending['reference_id']) && (string) $metadata['reference_id'] !== (string) $pending['reference_id']) {
                        return ['ok' => false, 'error' => 'Stripe payment reference metadata mismatch.'];
                    }
                    if (isset($metadata['payment_link_id']) && ! empty($pending['payment_link_id']) && (string) $metadata['payment_link_id'] !== (string) $pending['payment_link_id']) {
                        return ['ok' => false, 'error' => 'Stripe payment link metadata mismatch.'];
                    }
                }

                return ['ok' => true];
            } catch (\Throwable $e) {
                return ['ok' => false, 'error' => 'Could not verify payment with Stripe: '.$e->getMessage()];
            }
        }

        if ($cleanGateway === 'phonepe') {
            $merchantId = trim((string) ($gwConfig['merchant_id'] ?? ''));
            $saltKey = trim((string) ($gwConfig['salt_key'] ?? ''));
            $saltIndex = trim((string) ($gwConfig['salt_index'] ?? '1')) ?: '1';
            $providerId = trim((string) ($gwConfig['provider_id'] ?? ''));
            $merchantTxnId = trim((string) ($pending['gateway_order_id'] ?? ($pending['reference_id'] ?? '')));

            if ($merchantId === '' || $saltKey === '' || $merchantTxnId === '') {
                return ['ok' => false, 'error' => 'PhonePe merchant credentials or transaction reference missing.'];
            }

            $cleanSig = trim($signature);
            if ($cleanSig !== '') {
                $expectedXVerify = hash('sha256', $merchantTxnId.'|'.$cleanPaymentId.$saltKey).'###'.$saltIndex;
                $expectedHmacOrder = hash_hmac('sha256', $merchantTxnId.'|'.$cleanPaymentId, $saltKey);
                $expectedHmacRef = hash_hmac('sha256', (string) ($pending['reference_id'] ?? $merchantTxnId).'|'.$cleanPaymentId, $saltKey);
                if (
                    ! hash_equals($expectedXVerify, $cleanSig)
                    && ! hash_equals($expectedHmacOrder, $cleanSig)
                    && ! hash_equals($expectedHmacRef, $cleanSig)
                ) {
                    return ['ok' => false, 'error' => 'Invalid PhonePe payment signature.'];
                }
            }

            $live = ((string) ($gwConfig['mode'] ?? 'test')) === 'live';
            $base = $live
                ? 'https://api.phonepe.com/apis/hermes'
                : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
            $endpoint = "/pg/v1/status/{$merchantId}/{$merchantTxnId}";
            $statusVerify = hash('sha256', $endpoint.$saltKey).'###'.$saltIndex;
            $headers = [
                'Content-Type' => 'application/json',
                'Accept' => 'application/json',
                'X-VERIFY' => $statusVerify,
                'X-MERCHANT-ID' => $merchantId,
            ];
            if ($providerId !== '') {
                $headers['X-PROVIDER-ID'] = $providerId;
            }

            try {
                $resp = Http::timeout(10)->withHeaders($headers)->get($base.$endpoint);
                if (! $resp->successful()) {
                    return ['ok' => false, 'error' => 'PhonePe payment status lookup failed (HTTP '.$resp->status().').'];
                }

                $code = strtoupper((string) $resp->json('code', ''));
                $state = strtoupper((string) $resp->json('data.state', ''));
                $paidAmount = (int) $resp->json('data.amount', 0);
                $respMerchantTxnId = trim((string) $resp->json('data.merchantTransactionId', ''));
                $expectedAmount = (int) ($pending['amount_paise'] ?? 0);

                $isPaid = in_array($code, ['PAYMENT_SUCCESS', 'PAYMENT_COMPLETED'], true)
                    || in_array($state, ['COMPLETED', 'SUCCESS'], true);
                if (! $isPaid) {
                    return ['ok' => false, 'error' => "PhonePe payment status is '{$code}' ({$state}), expected PAYMENT_SUCCESS."];
                }
                if ($paidAmount <= 0 || $paidAmount < $expectedAmount) {
                    return ['ok' => false, 'error' => 'PhonePe paid amount is less than expected total.'];
                }
                if ($respMerchantTxnId !== '' && ! hash_equals($merchantTxnId, $respMerchantTxnId)) {
                    return ['ok' => false, 'error' => 'PhonePe merchantTransactionId mismatch.'];
                }

                return ['ok' => true];
            } catch (\Throwable $e) {
                return ['ok' => false, 'error' => 'Could not verify payment with PhonePe: '.$e->getMessage()];
            }
        }

        if ($cleanGateway === 'paytm') {
            $mid = trim((string) ($gwConfig['mid'] ?? ''));
            $merchantKey = trim((string) ($gwConfig['merchant_key'] ?? ''));
            $orderId = trim((string) ($pending['gateway_order_id'] ?? ($pending['reference_id'] ?? '')));

            if ($mid === '' || $merchantKey === '' || $orderId === '') {
                return ['ok' => false, 'error' => 'Paytm merchant credentials or order ID missing.'];
            }

            $cleanSig = trim($signature);
            if ($cleanSig !== '') {
                $checksumOk = PaytmChecksum::verify($orderId.'|'.$cleanPaymentId, $merchantKey, $cleanSig);
                $hmacOrderOk = hash_equals(hash_hmac('sha256', $orderId.'|'.$cleanPaymentId, $merchantKey), $cleanSig);
                $hmacRefOk = hash_equals(hash_hmac('sha256', (string) ($pending['reference_id'] ?? $orderId).'|'.$cleanPaymentId, $merchantKey), $cleanSig);
                if (! $checksumOk && ! $hmacOrderOk && ! $hmacRefOk) {
                    return ['ok' => false, 'error' => 'Invalid Paytm payment checksum signature.'];
                }
            }

            $live = ((string) ($gwConfig['mode'] ?? 'test')) === 'live';
            $host = $live ? 'https://securegw.paytm.in' : 'https://securegw-stage.paytm.in';
            $body = ['mid' => $mid, 'orderId' => $orderId];

            try {
                $resp = Http::timeout(10)->post($host.'/v3/order/status', [
                    'body' => $body,
                    'head' => ['signature' => PaytmChecksum::signBody($body, $merchantKey)],
                ]);
                if (! $resp->successful()) {
                    return ['ok' => false, 'error' => 'Paytm order status lookup failed (HTTP '.$resp->status().').'];
                }

                $resultStatus = strtoupper((string) $resp->json('body.resultInfo.resultStatus', ''));
                if ($resultStatus !== 'TXN_SUCCESS') {
                    return ['ok' => false, 'error' => "Paytm payment status is '{$resultStatus}', expected TXN_SUCCESS."];
                }

                $paidPaise = (int) round(((float) $resp->json('body.txnAmount', 0)) * 100);
                $expectedAmount = (int) ($pending['amount_paise'] ?? 0);
                if ($paidPaise <= 0 || ($paidPaise + 1) < $expectedAmount) {
                    return ['ok' => false, 'error' => 'Paytm transaction amount is less than expected total.'];
                }

                $respTxnId = trim((string) $resp->json('body.txnId', ''));
                if ($respTxnId !== '' && $cleanPaymentId !== $orderId && ! hash_equals($respTxnId, $cleanPaymentId)) {
                    return ['ok' => false, 'error' => 'Paytm transaction ID mismatch.'];
                }

                return ['ok' => true];
            } catch (\Throwable $e) {
                return ['ok' => false, 'error' => 'Could not verify payment with Paytm: '.$e->getMessage()];
            }
        }

        return ['ok' => false, 'error' => "Unsupported payment gateway '{$cleanGateway}'."];
    }

    /**
     * Handle SaaS billing & Payment Link webhooks across all 4 live gateways
     * (razorpay, stripe, phonepe, paytm). Reconciles both `platform_sub_checkout_*`
     * subscription checkouts and `platform_paylink_*` payment links idempotently.
     */
    public function handleSaasWebhook(Request $request, string $provider): JsonResponse
    {
        $cleanProvider = strtolower(trim($provider));
        if ($this->isComingSoonGateway($cleanProvider)) {
            return ApiResponse::error(
                self::COMING_SOON_ERROR_CODE,
                self::COMING_SOON_MESSAGE,
                422
            );
        }

        $rawBody = $request->getContent();
        $platformConfig = PlatformConfig::all();
        $gwConfig = is_array($platformConfig['gateways'][$cleanProvider] ?? null) ? $platformConfig['gateways'][$cleanProvider] : [];

        $payload = [];
        $eventId = '';
        $eventType = '';
        $referenceId = '';
        $paymentId = '';
        $paymentLinkIdHint = '';
        $webhookAmount = 0;
        $isSuccessEvent = false;

        if ($cleanProvider === 'razorpay') {
            $webhookSecret = trim((string) ($gwConfig['webhook_secret'] ?? ''));
            if ($webhookSecret === '') {
                return ApiResponse::error('webhook.not_configured', 'Webhook secret is not configured for razorpay.', 422);
            }
            $sig = (string) $request->header('X-Razorpay-Signature', '');
            $expected = hash_hmac('sha256', $rawBody, $webhookSecret);
            if ($sig === '' || ! hash_equals($expected, $sig)) {
                return ApiResponse::error('webhook.invalid_signature', 'Invalid Razorpay webhook signature.', 401);
            }
            $payload = json_decode($rawBody, true) ?: [];
            $paymentEntity = data_get($payload, 'payload.payment.entity', []);
            $orderEntity = data_get($payload, 'payload.order.entity', []);
            $eventId = (string) ($request->header('X-Razorpay-Event-Id') ?: ($payload['event'] ?? 'evt').':'.data_get($paymentEntity, 'id', md5($rawBody)));
            $eventType = (string) ($payload['event'] ?? '');
            $referenceId = (string) (
                data_get($paymentEntity, 'notes.reference_id')
                ?: data_get($orderEntity, 'notes.reference_id')
                ?: data_get($orderEntity, 'receipt', '')
            );
            $paymentLinkIdHint = (string) (
                data_get($paymentEntity, 'notes.payment_link_id')
                ?: data_get($orderEntity, 'notes.payment_link_id', '')
            );
            $paymentId = (string) data_get($paymentEntity, 'id', '');
            $webhookAmount = (int) data_get($paymentEntity, 'amount', data_get($orderEntity, 'amount_paid', 0));
            $isSuccessEvent = in_array($eventType, ['payment.captured', 'order.paid'], true);
        } elseif ($cleanProvider === 'stripe') {
            $webhookSecret = trim((string) ($gwConfig['webhook_secret'] ?? ''));
            if ($webhookSecret === '') {
                return ApiResponse::error('webhook.not_configured', 'Webhook secret is not configured for stripe.', 422);
            }
            $sigHeader = (string) $request->header('Stripe-Signature', '');
            $parts = [];
            foreach (explode(',', $sigHeader) as $kv) {
                $pair = explode('=', trim($kv), 2);
                if (count($pair) === 2) {
                    $parts[$pair[0]] = $pair[1];
                }
            }
            $ts = $parts['t'] ?? '';
            $v1 = $parts['v1'] ?? '';
            if ($ts === '' || ! ctype_digit($ts) || abs(time() - (int) $ts) > 300) {
                return ApiResponse::error('webhook.expired_timestamp', 'Stripe webhook timestamp is outside tolerance.', 401);
            }
            $expected = hash_hmac('sha256', $ts.'.'.$rawBody, $webhookSecret);
            if ($v1 === '' || ! hash_equals($expected, $v1)) {
                return ApiResponse::error('webhook.invalid_signature', 'Invalid Stripe webhook signature.', 401);
            }
            $payload = json_decode($rawBody, true) ?: [];
            $eventId = (string) ($payload['id'] ?? md5($rawBody));
            $eventType = (string) ($payload['type'] ?? '');
            $referenceId = (string) data_get($payload, 'data.object.metadata.reference_id', '');
            $paymentLinkIdHint = (string) data_get($payload, 'data.object.metadata.payment_link_id', '');
            $paymentId = (string) data_get($payload, 'data.object.id', '');
            $webhookAmount = (int) data_get($payload, 'data.object.amount_received', data_get($payload, 'data.object.amount', 0));
            $isSuccessEvent = in_array($eventType, ['payment_intent.succeeded', 'checkout.session.completed'], true);
        } elseif ($cleanProvider === 'phonepe') {
            $saltKey = trim((string) ($gwConfig['salt_key'] ?? ''));
            $saltIndex = trim((string) ($gwConfig['salt_index'] ?? '1')) ?: '1';
            if ($saltKey === '') {
                return ApiResponse::error('webhook.not_configured', 'PhonePe salt_key is not configured.', 422);
            }
            $jsonBody = json_decode($rawBody, true);
            $encoded = is_array($jsonBody) && is_string($jsonBody['response'] ?? null)
                ? (string) $jsonBody['response']
                : (string) $request->post('response', '');
            if ($encoded === '') {
                return ApiResponse::error('webhook.invalid_payload', 'Missing PhonePe base64 response payload.', 400);
            }
            $sig = trim((string) $request->header('X-VERIFY', ''));
            $expected = hash('sha256', $encoded.$saltKey).'###'.$saltIndex;
            if ($sig === '' || ! hash_equals($expected, $sig)) {
                return ApiResponse::error('webhook.invalid_signature', 'Invalid PhonePe X-VERIFY webhook signature.', 401);
            }
            $decoded = json_decode(base64_decode($encoded, true) ?: '', true);
            if (! is_array($decoded)) {
                return ApiResponse::error('webhook.invalid_payload', 'Malformed PhonePe response payload.', 400);
            }
            $payload = $decoded;
            $code = strtoupper((string) ($decoded['code'] ?? ''));
            $state = strtoupper((string) data_get($decoded, 'data.state', ''));
            $merchantTxnId = trim((string) data_get($decoded, 'data.merchantTransactionId', ''));
            $phonePeTxnId = trim((string) data_get($decoded, 'data.transactionId', ''));
            $referenceId = $merchantTxnId;
            $paymentId = $phonePeTxnId !== '' ? $phonePeTxnId : $merchantTxnId;
            $webhookAmount = (int) data_get($decoded, 'data.amount', 0);
            $eventType = $code !== '' ? $code : ($state !== '' ? $state : 'PHONEPE_CALLBACK');
            $eventId = 'phonepe:'.$merchantTxnId.':'.$paymentId.':'.$eventType;
            $isSuccessEvent = in_array($code, ['PAYMENT_SUCCESS', 'PAYMENT_COMPLETED'], true)
                || in_array($state, ['COMPLETED', 'SUCCESS'], true);
        } elseif ($cleanProvider === 'paytm') {
            $merchantKey = trim((string) ($gwConfig['merchant_key'] ?? ''));
            if ($merchantKey === '') {
                return ApiResponse::error('webhook.not_configured', 'Paytm merchant_key is not configured.', 422);
            }
            $jsonBody = json_decode($rawBody, true);
            if (is_array($jsonBody) && is_array($jsonBody['body'] ?? null) && is_string(data_get($jsonBody, 'head.signature'))) {
                $bodyJson = (string) json_encode($jsonBody['body'], JSON_UNESCAPED_SLASHES);
                $sig = (string) data_get($jsonBody, 'head.signature');
                if (! PaytmChecksum::verify($bodyJson, $merchantKey, $sig)) {
                    return ApiResponse::error('webhook.invalid_signature', 'Invalid Paytm JSON webhook checksum.', 401);
                }
                $params = $jsonBody['body'];
            } else {
                $params = $request->post();
                if (! is_array($params) || $params === []) {
                    $params = is_array($jsonBody) ? $jsonBody : [];
                }
                $checksum = trim((string) ($params['CHECKSUMHASH'] ?? ''));
                if ($checksum === '' || ! PaytmChecksum::verifyParams($params, $merchantKey, $checksum)) {
                    return ApiResponse::error('webhook.invalid_signature', 'Invalid Paytm CHECKSUMHASH webhook signature.', 401);
                }
            }

            $payload = $params;
            $referenceId = trim((string) ($params['ORDERID'] ?? ($params['orderId'] ?? '')));
            $paymentId = trim((string) ($params['TXNID'] ?? ($params['txnId'] ?? $referenceId)));
            $txnStatus = strtoupper(trim((string) ($params['STATUS'] ?? data_get($params, 'resultInfo.resultStatus', ''))));
            $rawTxnAmount = $params['TXNAMOUNT'] ?? ($params['txnAmount'] ?? 0);
            $webhookAmount = (int) round(((float) $rawTxnAmount) * 100);
            $eventType = $txnStatus !== '' ? $txnStatus : 'PAYTM_CALLBACK';
            $eventId = 'paytm:'.$referenceId.':'.$paymentId.':'.$eventType;
            $isSuccessEvent = $txnStatus === 'TXN_SUCCESS';
        } else {
            return ApiResponse::error('webhook.unsupported_provider', "SaaS billing webhook not supported for {$cleanProvider}.", 422);
        }

        // Strict idempotency check
        if (DB::table('billing_webhook_events')->where('provider', $cleanProvider)->where('event_id', $eventId)->exists()) {
            return ApiResponse::ok(['received' => true, 'duplicate' => true]);
        }

        $status = 'ignored';
        $reconciledTarget = null;

        if ($isSuccessEvent && ($referenceId !== '' || $paymentLinkIdHint !== '')) {
            $resolvedPaymentRef = $paymentId !== '' ? $paymentId : $referenceId;

            // 1. Check SaaS Subscription checkout session (`platform_sub_checkout_*`)
            if ($referenceId !== '' && is_array(Cache::get('platform_sub_checkout_'.$referenceId))) {
                $lock = Cache::lock('billing_checkout_confirm_'.$referenceId, 15);
                if ($lock->get()) {
                    try {
                        $pending = Cache::get('platform_sub_checkout_'.$referenceId);
                        if (is_array($pending) && ! empty($pending['tenant_id'])) {
                            $expectedAmount = (int) ($pending['amount_paise'] ?? 0);
                            $amountOk = $webhookAmount <= 0
                                ? ($expectedAmount <= 0)
                                : (($webhookAmount + 1) >= $expectedAmount);

                            if ($amountOk && ! $this->isGatewayPaymentAlreadyRedeemed($cleanProvider, $resolvedPaymentRef)) {
                                $now = now();
                                $periodEnd = ($pending['cycle'] ?? 'monthly') === 'annual' ? $now->copy()->addYear() : $now->copy()->addMonth();
                                $targetTenantId = (string) $pending['tenant_id'];

                                DB::transaction(function () use ($targetTenantId, $pending, $cleanProvider, $resolvedPaymentRef, $now, $periodEnd): void {
                                    if ($this->isGatewayPaymentAlreadyRedeemed($cleanProvider, $resolvedPaymentRef)) {
                                        return;
                                    }
                                    $existing = DB::table('subscriptions')->where('tenant_id', $targetTenantId)->lockForUpdate()->first();
                                    $subId = $existing ? (string) $existing->id : (string) Str::uuid7();
                                    $subFields = [
                                        'plan_id' => $pending['plan_id'],
                                        'plan_price_id' => $pending['plan_price_id'],
                                        'status' => 'active',
                                        'cancel_at_period_end' => false,
                                        'cancelled_at' => null,
                                        'trial_ends_at' => null,
                                        'dunning_attempts' => 0,
                                        'current_period_start' => $now,
                                        'current_period_end' => $periodEnd,
                                        'updated_at' => $now,
                                    ];
                                    if (Schema::hasColumn('subscriptions', 'grace_ends_at')) {
                                        $subFields['grace_ends_at'] = null;
                                    }
                                    if ($existing) {
                                        DB::table('subscriptions')->where('id', $existing->id)->update($subFields);
                                    } else {
                                        DB::table('subscriptions')->insert(array_merge([
                                            'id' => $subId,
                                            'tenant_id' => $targetTenantId,
                                            'created_at' => $now,
                                        ], $subFields));
                                    }

                                    DB::table('tenants')
                                        ->where('id', $targetTenantId)
                                        ->whereIn('status', ['suspended', 'past_due', 'inactive'])
                                        ->update([
                                            'status' => 'active',
                                            'updated_at' => $now,
                                        ]);

                                    $this->createInvoice(
                                        $targetTenantId,
                                        $subId,
                                        (int) ($pending['raw_subtotal_paise'] ?? $pending['subtotal_paise'] ?? $pending['amount_paise']),
                                        $now,
                                        $periodEnd,
                                        'paid',
                                        [
                                            'credit_applied_paise' => (int) ($pending['proration_credit_paise'] ?? 0),
                                            'payment_gateway' => $cleanProvider,
                                            'payment_reference' => $resolvedPaymentRef,
                                            'paid_at' => $now,
                                        ]
                                    );
                                });

                                Cache::forget('platform_sub_checkout_'.$referenceId);
                                $status = 'processed';
                                $reconciledTarget = 'subscription';
                            }
                        }
                    } finally {
                        $lock->release();
                    }
                }
            }

            // 2. Check Platform Payment Link checkout session (`platform_paylink_*` or metadata `payment_link_id`)
            if ($status === 'ignored') {
                $pendingPaylink = $referenceId !== '' ? Cache::get('platform_paylink_'.$referenceId) : null;
                $targetLinkId = is_array($pendingPaylink)
                    ? trim((string) ($pendingPaylink['payment_link_id'] ?? ''))
                    : trim($paymentLinkIdHint);

                if ($targetLinkId !== '') {
                    $lockKey = 'paylink_confirm_'.($referenceId !== '' ? $referenceId : $targetLinkId);
                    $lock = Cache::lock($lockKey, 15);
                    if ($lock->get()) {
                        try {
                            $pendingFresh = $referenceId !== '' ? Cache::get('platform_paylink_'.$referenceId) : null;
                            $expectedAmount = is_array($pendingFresh) ? (int) ($pendingFresh['amount_paise'] ?? 0) : 0;

                            $txResult = DB::transaction(function () use ($targetLinkId, $cleanProvider, $resolvedPaymentRef, $webhookAmount, $expectedAmount): array {
                                $locked = DB::table('billing_payment_links')->where('id', $targetLinkId)->lockForUpdate()->first();
                                if (! $locked) {
                                    return ['status' => 'ignored'];
                                }
                                if ($locked->status === 'paid' && ! empty($locked->invoice_id)) {
                                    return ['status' => 'already_paid', 'link' => $locked];
                                }
                                if ($locked->status === 'cancelled') {
                                    return ['status' => 'ignored'];
                                }

                                $requiredAmount = $expectedAmount > 0 ? $expectedAmount : (int) $locked->amount_paise;
                                if ($requiredAmount > 0 && ($webhookAmount <= 0 || ($webhookAmount + 1) < $requiredAmount)) {
                                    return ['status' => 'amount_mismatch'];
                                }

                                if ($this->isGatewayPaymentAlreadyRedeemed($cleanProvider, $resolvedPaymentRef)) {
                                    return ['status' => 'duplicate_reference'];
                                }

                                $now = now();
                                $invoice = $this->createPaymentLinkInvoice($locked, 'paid', [
                                    'payment_gateway' => $cleanProvider,
                                    'payment_reference' => $resolvedPaymentRef,
                                    'paid_at' => $now,
                                ]);

                                DB::table('billing_payment_links')->where('id', $locked->id)->update([
                                    'status' => 'paid',
                                    'paid_at' => $now,
                                    'payment_gateway' => $cleanProvider,
                                    'payment_reference' => $resolvedPaymentRef,
                                    'invoice_id' => (string) $invoice->id,
                                    'updated_at' => $now,
                                ]);

                                if (Schema::hasTable('billing_utrs')) {
                                    DB::table('billing_utrs')
                                        ->where('invoice_id', $invoice->id)
                                        ->where('status', 'pending')
                                        ->update([
                                            'status' => 'approved',
                                            'review_note' => 'Settled automatically via '.$cleanProvider.' webhook.',
                                            'reviewed_at' => $now,
                                            'updated_at' => $now,
                                        ]);
                                }

                                return [
                                    'status' => 'processed',
                                    'link' => DB::table('billing_payment_links')->where('id', $locked->id)->first(),
                                    'invoice' => $invoice,
                                ];
                            });

                            if (($txResult['status'] ?? '') === 'processed') {
                                $status = 'processed';
                                $reconciledTarget = 'payment_link';
                                if ($referenceId !== '') {
                                    Cache::forget('platform_paylink_'.$referenceId);
                                }
                                $linkObj = $txResult['link'] ?? null;
                                $invObj = $txResult['invoice'] ?? null;
                                if (is_object($linkObj)) {
                                    AuditLog::write(
                                        (string) $linkObj->tenant_id,
                                        null,
                                        'billing.payment_link_paid_webhook',
                                        (string) $linkObj->code,
                                        [
                                            'gateway' => $cleanProvider,
                                            'payment_id' => $resolvedPaymentRef,
                                            'invoice_id' => is_object($invObj) ? (string) $invObj->id : null,
                                        ]
                                    );
                                }
                            } elseif (($txResult['status'] ?? '') === 'already_paid') {
                                $status = 'already_paid';
                                $reconciledTarget = 'payment_link';
                                if ($referenceId !== '') {
                                    Cache::forget('platform_paylink_'.$referenceId);
                                }
                            }
                        } finally {
                            $lock->release();
                        }
                    }
                }
            }
        }

        DB::table('billing_webhook_events')->insert([
            'id' => (string) Str::uuid7(),
            'provider' => $cleanProvider,
            'event_id' => $eventId,
            'event_type' => $eventType,
            'status' => $status,
            'payload' => json_encode($payload),
            'processed_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok([
            'received' => true,
            'status' => $status,
            'target' => $reconciledTarget,
        ]);
    }

    public function isGatewayPaymentAlreadyRedeemed(string $gateway, string $paymentId): bool
    {
        $cleanGateway = strtolower(trim($gateway));
        $cleanPaymentId = trim($paymentId);
        if ($cleanGateway === '' || $cleanPaymentId === '') {
            return false;
        }

        if (Schema::hasTable('billing_invoices')
            && Schema::hasColumn('billing_invoices', 'payment_gateway')
            && Schema::hasColumn('billing_invoices', 'payment_reference')) {
            $usedInInvoice = DB::table('billing_invoices')
                ->where('payment_gateway', $cleanGateway)
                ->where('payment_reference', $cleanPaymentId)
                ->where('status', 'paid')
                ->exists();
            if ($usedInInvoice) {
                return true;
            }
        }

        if (Schema::hasTable('billing_payment_links')
            && Schema::hasColumn('billing_payment_links', 'payment_gateway')
            && Schema::hasColumn('billing_payment_links', 'payment_reference')) {
            $usedInLink = DB::table('billing_payment_links')
                ->where('payment_gateway', $cleanGateway)
                ->where('payment_reference', $cleanPaymentId)
                ->where('status', 'paid')
                ->exists();
            if ($usedInLink) {
                return true;
            }
        }

        return false;
    }

    /**
     * Real HTTP connection probe per platform gateway.
     *
     * @param  array<string, mixed>  $cfg
     * @return array{ok: bool, status_code?: int, message: string}
     */
    public function testGatewayConnection(string $provider, array $cfg): array
    {
        $provider = strtolower(trim($provider));
        if ($this->isComingSoonGateway($provider)) {
            return [
                'ok' => false,
                'status_code' => 422,
                'code' => self::COMING_SOON_ERROR_CODE,
                'message' => self::COMING_SOON_MESSAGE,
            ];
        }

        try {
            if ($provider === 'razorpay') {
                $resp = Http::timeout(8)
                    ->withBasicAuth((string) ($cfg['key_id'] ?? ''), (string) ($cfg['key_secret'] ?? ''))
                    ->get('https://api.razorpay.com/v1/orders', ['count' => 1]);

                return $resp->successful()
                    ? ['ok' => true, 'status_code' => $resp->status(), 'message' => 'Razorpay API authenticated successfully (HTTP '.$resp->status().').']
                    : ['ok' => false, 'status_code' => $resp->status(), 'message' => 'Razorpay rejected credentials: '.($resp->json('error.description') ?? 'HTTP '.$resp->status())];
            }

            if ($provider === 'stripe') {
                $resp = Http::timeout(8)
                    ->withToken((string) ($cfg['secret_key'] ?? ''))
                    ->get('https://api.stripe.com/v1/balance');

                return $resp->successful()
                    ? ['ok' => true, 'status_code' => $resp->status(), 'message' => 'Stripe API authenticated successfully (HTTP '.$resp->status().').']
                    : ['ok' => false, 'status_code' => $resp->status(), 'message' => 'Stripe rejected credentials: '.($resp->json('error.message') ?? 'HTTP '.$resp->status())];
            }

            if ($provider === 'paypal') {
                $base = ($cfg['mode'] ?? 'test') === 'live'
                    ? 'https://api-m.paypal.com'
                    : 'https://api-m.sandbox.paypal.com';
                $resp = Http::timeout(8)
                    ->asForm()
                    ->withBasicAuth((string) ($cfg['client_id'] ?? ''), (string) ($cfg['client_secret'] ?? ''))
                    ->post($base.'/v1/oauth2/token', ['grant_type' => 'client_credentials']);

                return $resp->successful()
                    ? ['ok' => true, 'status_code' => $resp->status(), 'message' => 'PayPal OAuth token issued successfully.']
                    : ['ok' => false, 'status_code' => $resp->status(), 'message' => 'PayPal authentication failed: '.($resp->json('error_description') ?? 'HTTP '.$resp->status())];
            }

            if ($provider === 'paystack') {
                $resp = Http::timeout(8)
                    ->withToken((string) ($cfg['secret_key'] ?? ''))
                    ->get('https://api.paystack.co/bank', ['perPage' => 1]);

                return $resp->successful()
                    ? ['ok' => true, 'status_code' => $resp->status(), 'message' => 'Paystack API authenticated successfully.']
                    : ['ok' => false, 'status_code' => $resp->status(), 'message' => 'Paystack rejected key (HTTP '.$resp->status().').'];
            }

            if ($provider === 'flutterwave') {
                $resp = Http::timeout(8)
                    ->withToken((string) ($cfg['secret_key'] ?? ''))
                    ->get('https://api.flutterwave.com/v3/balances');

                return $resp->successful()
                    ? ['ok' => true, 'status_code' => $resp->status(), 'message' => 'Flutterwave API authenticated successfully.']
                    : ['ok' => false, 'status_code' => $resp->status(), 'message' => 'Flutterwave rejected key (HTTP '.$resp->status().').'];
            }

            if ($provider === 'mollie') {
                $resp = Http::timeout(8)
                    ->withToken((string) ($cfg['api_key'] ?? ''))
                    ->get('https://api.mollie.com/v2/methods');

                return $resp->successful()
                    ? ['ok' => true, 'status_code' => $resp->status(), 'message' => 'Mollie API authenticated successfully.']
                    : ['ok' => false, 'status_code' => $resp->status(), 'message' => 'Mollie rejected API key (HTTP '.$resp->status().').'];
            }

            if ($provider === 'dodopayments') {
                $base = ($cfg['mode'] ?? 'test') === 'live'
                    ? 'https://live.dodopayments.com'
                    : 'https://test.dodopayments.com';
                $resp = Http::timeout(8)
                    ->withToken((string) ($cfg['api_key'] ?? ''))
                    ->get($base.'/products', ['page_size' => 1]);

                return $resp->successful()
                    ? ['ok' => true, 'status_code' => $resp->status(), 'message' => 'DodoPayments API authenticated successfully.']
                    : ['ok' => false, 'status_code' => $resp->status(), 'message' => 'DodoPayments rejected API key (HTTP '.$resp->status().').'];
            }

            if ($provider === 'bank_transfer') {
                $ok = ! empty($cfg['account_number']) && ! empty($cfg['ifsc']);

                return $ok
                    ? ['ok' => true, 'message' => 'Bank transfer account details validated (manual UTR settlement).']
                    : ['ok' => false, 'message' => 'Bank account number and IFSC are required.'];
            }

            if ($provider === 'phonepe') {
                $ok = $this->hasRequiredGatewayCredentials('phonepe', $cfg);

                return $ok
                    ? ['ok' => true, 'message' => 'PhonePe Merchant ID and Salt Key validated (signed PG checkout ready).']
                    : ['ok' => false, 'message' => 'PhonePe Merchant ID and Salt Key are required.'];
            }

            if ($provider === 'paytm') {
                $ok = $this->hasRequiredGatewayCredentials('paytm', $cfg);

                return $ok
                    ? ['ok' => true, 'message' => 'Paytm MID and Merchant Key validated (signed checksum checkout ready).']
                    : ['ok' => false, 'message' => 'Paytm MID and Merchant Key are required.'];
            }

            return ['ok' => false, 'message' => "Unsupported gateway '{$provider}'."];
        } catch (\Throwable $e) {
            return ['ok' => false, 'message' => 'Connection error reaching '.$provider.': '.$e->getMessage()];
        }
    }

    /**
     * @param  array<string, mixed>  $extra
     */
    public function createInvoice(
        string $tenantId,
        string $subscriptionId,
        int $subtotalPaise,
        Carbon $periodStart,
        Carbon $periodEnd,
        string $status = 'open',
        array $extra = []
    ): object {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $legal = DB::table('platform_settings')->first();
        $platformGstin = is_object($legal) ? ($legal->gstin ?? null) : null;
        $specimen = ! is_string($platformGstin) || trim($platformGstin) === '';

        $creditApplied = max(0, (int) ($extra['credit_applied_paise'] ?? 0));
        $taxableSubtotal = max(0, $subtotalPaise - $creditApplied);
        $tax = $this->computeTax($taxableSubtotal, $tenant->gstin ?? null, $platformGstin);

        $now = now();
        $id = (string) Str::uuid7();
        $number = $this->nextInvoiceNumber();

        $row = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'subscription_id' => $subscriptionId,
            'number' => $number,
            'status' => $status,
            'specimen' => $specimen,
            'subtotal_paise' => $tax['subtotal_paise'],
            'cgst_paise' => $tax['cgst_paise'],
            'sgst_paise' => $tax['sgst_paise'],
            'igst_paise' => $tax['igst_paise'],
            'tax_paise' => $tax['tax_paise'],
            'credit_applied_paise' => $creditApplied,
            'total_paise' => $tax['total_paise'],
            'refunded_paise' => 0,
            'payment_gateway' => $extra['payment_gateway'] ?? null,
            'payment_reference' => $extra['payment_reference'] ?? null,
            'utr' => $extra['utr'] ?? null,
            'period_start' => $periodStart,
            'period_end' => $periodEnd,
            'issued_at' => $extra['issued_at'] ?? $now,
            'due_at' => $extra['due_at'] ?? $now->copy()->addDays(7),
            'paid_at' => $status === 'paid' ? ($extra['paid_at'] ?? $now) : null,
            'notes' => $extra['notes'] ?? null,
            'created_at' => $now,
            'updated_at' => $now,
        ];

        if (Schema::hasColumn('billing_invoices', 'currency')) {
            $row['currency'] = strtoupper((string) ($extra['currency'] ?? LocalizationHelper::defaultCurrency()['code']));
        }
        if (Schema::hasColumn('billing_invoices', 'title') && array_key_exists('title', $extra)) {
            $row['title'] = $extra['title'];
        }
        if (Schema::hasColumn('billing_invoices', 'payment_link_id') && array_key_exists('payment_link_id', $extra)) {
            $row['payment_link_id'] = $extra['payment_link_id'];
        }

        DB::table('billing_invoices')->insert($row);

        return (object) $row;
    }

    /**
     * Create or update a standalone billing invoice for a Payment Link (never touches subscriptions).
     *
     * @param  array<string, mixed>  $extra
     */
    public function createPaymentLinkInvoice(object $link, string $status = 'paid', array $extra = []): object
    {
        $now = now();
        $totalPaise = max(0, (int) $link->amount_paise);
        $currency = strtoupper((string) ($link->currency ?: LocalizationHelper::defaultCurrency()['code']));

        // Reuse an existing open invoice linked to this payment link when present (e.g., UTR submitted -> settled)
        $existing = null;
        if (! empty($link->invoice_id)) {
            $existing = DB::table('billing_invoices')->where('id', $link->invoice_id)->first();
        }
        if (! $existing && Schema::hasColumn('billing_invoices', 'payment_link_id')) {
            $existing = DB::table('billing_invoices')
                ->where('payment_link_id', $link->id)
                ->orderByDesc('created_at')
                ->first();
        }

        if ($existing) {
            $patch = [
                'status' => $status,
                'title' => (string) $link->title,
                'currency' => $currency,
                'updated_at' => $now,
            ];
            if (array_key_exists('payment_gateway', $extra) && $extra['payment_gateway'] !== null) {
                $patch['payment_gateway'] = $extra['payment_gateway'];
            }
            if (array_key_exists('payment_reference', $extra) && $extra['payment_reference'] !== null) {
                $patch['payment_reference'] = $extra['payment_reference'];
            }
            if (array_key_exists('utr', $extra) && $extra['utr'] !== null) {
                $patch['utr'] = $extra['utr'];
            }
            if (array_key_exists('notes', $extra) && $extra['notes'] !== null) {
                $patch['notes'] = $extra['notes'];
            }
            if ($status === 'paid') {
                $patch['paid_at'] = $extra['paid_at'] ?? ($existing->paid_at ?? $now);
            }

            DB::table('billing_invoices')->where('id', $existing->id)->update($patch);

            return (object) DB::table('billing_invoices')->where('id', $existing->id)->first();
        }

        $tenant = DB::table('tenants')->where('id', $link->tenant_id)->first();
        $legal = DB::table('platform_settings')->first();
        $platformGstin = is_object($legal) ? ($legal->gstin ?? null) : null;
        $specimen = ! is_string($platformGstin) || trim($platformGstin) === '';

        if ($currency === 'INR') {
            $subtotalPaise = (int) round($totalPaise * 10000 / 11800);
            $taxPaise = max(0, $totalPaise - $subtotalPaise);
            $tState = $this->gstStateCode(is_object($tenant) ? ($tenant->gstin ?? null) : null);
            $pState = $this->gstStateCode($platformGstin);
            $isInterState = $tState !== null && $pState !== null && $tState !== $pState;
            if ($isInterState) {
                $cgst = 0;
                $sgst = 0;
                $igst = $taxPaise;
            } else {
                $cgst = intdiv($taxPaise, 2);
                $sgst = $taxPaise - $cgst;
                $igst = 0;
            }
        } else {
            $subtotalPaise = $totalPaise;
            $taxPaise = 0;
            $cgst = 0;
            $sgst = 0;
            $igst = 0;
        }

        $id = (string) Str::uuid7();
        $number = $this->nextInvoiceNumber();
        $dueAt = ! empty($link->expires_at) ? Carbon::parse((string) $link->expires_at) : $now;

        $row = [
            'id' => $id,
            'tenant_id' => (string) $link->tenant_id,
            'subscription_id' => null,
            'payment_link_id' => (string) $link->id,
            'title' => (string) $link->title,
            'currency' => $currency,
            'number' => $number,
            'status' => $status,
            'specimen' => $specimen,
            'subtotal_paise' => $subtotalPaise,
            'cgst_paise' => $cgst,
            'sgst_paise' => $sgst,
            'igst_paise' => $igst,
            'tax_paise' => $taxPaise,
            'credit_applied_paise' => 0,
            'total_paise' => $totalPaise,
            'refunded_paise' => 0,
            'payment_gateway' => $extra['payment_gateway'] ?? null,
            'payment_reference' => $extra['payment_reference'] ?? null,
            'utr' => $extra['utr'] ?? null,
            'period_start' => $now,
            'period_end' => $now,
            'issued_at' => $extra['issued_at'] ?? $now,
            'due_at' => $dueAt,
            'paid_at' => $status === 'paid' ? ($extra['paid_at'] ?? $now) : null,
            'notes' => $extra['notes'] ?? ($link->description ?? null),
            'created_at' => $now,
            'updated_at' => $now,
        ];

        DB::table('billing_invoices')->insert($row);

        return (object) $row;
    }

    /**
     * Strictly resolve platform gateways where `enabled === true` AND required credentials exist.
     * Includes `bank_transfer` when enabled + bank account/IFSC or UPI ID is configured.
     *
     * @param  array<string, mixed>  $gateways
     * @return list<string>
     */
    public function resolveActivePlatformGateways(array $gateways, bool $includeBankTransfer = true): array
    {
        $active = [];
        $providers = ['razorpay', 'stripe', 'phonepe', 'paytm'];
        if ($includeBankTransfer) {
            $providers[] = 'bank_transfer';
        }

        foreach ($providers as $provider) {
            $cfg = $gateways[$provider] ?? null;
            if (! is_array($cfg)) {
                continue;
            }
            if (($cfg['enabled'] ?? false) !== true) {
                continue;
            }
            if ($this->hasRequiredGatewayCredentials($provider, $cfg)) {
                $active[] = $provider;
            }
        }

        return $active;
    }

    /**
     * Build public-safe metadata for all enabled & configured platform gateways (never leaks secrets).
     *
     * @param  array<string, mixed>  $gateways
     * @return list<array<string, mixed>>
     */
    public function resolvePublicPlatformGateways(array $gateways): array
    {
        $labels = [
            'razorpay' => 'Razorpay',
            'stripe' => 'Stripe',
            'phonepe' => 'PhonePe',
            'paytm' => 'Paytm',
            'bank_transfer' => 'Bank Transfer / NEFT / UPI',
        ];

        $legal = null;
        if (Schema::hasTable('platform_settings')) {
            $legal = DB::table('platform_settings')->first();
        }

        $out = [];
        foreach ($this->resolveActivePlatformGateways($gateways, true) as $provider) {
            $cfg = is_array($gateways[$provider] ?? null) ? $gateways[$provider] : [];
            $entry = [
                'provider' => $provider,
                'label' => $labels[$provider] ?? ucfirst($provider),
                'mode' => (string) ($cfg['mode'] ?? 'test'),
            ];

            if ($provider === 'razorpay') {
                $entry['key_id'] = trim((string) ($cfg['key_id'] ?? ''));
            } elseif ($provider === 'stripe') {
                $entry['publishable_key'] = trim((string) ($cfg['publishable_key'] ?? ''));
            } elseif ($provider === 'bank_transfer') {
                $entry['bank_name'] = trim((string) ($cfg['bank_name'] ?? '')) ?: (is_object($legal) ? ($legal->bank_name ?? null) : null);
                $entry['account_name'] = trim((string) ($cfg['account_name'] ?? '')) ?: (is_object($legal) ? ($legal->bank_account_name ?? null) : null);
                $entry['account_number'] = trim((string) ($cfg['account_number'] ?? '')) ?: (is_object($legal) ? ($legal->bank_account_number ?? null) : null);
                $entry['ifsc'] = trim((string) ($cfg['ifsc'] ?? '')) ?: (is_object($legal) ? ($legal->bank_ifsc ?? null) : null);
                $entry['branch'] = trim((string) ($cfg['branch'] ?? '')) ?: (is_object($legal) ? ($legal->bank_branch ?? null) : null);
                $entry['upi_id'] = trim((string) ($cfg['upi_id'] ?? '')) ?: (is_object($legal) ? ($legal->bank_upi_id ?? null) : null);
                $entry['instructions'] = trim((string) ($cfg['instructions'] ?? '')) ?: null;
            }

            $out[] = $entry;
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $cfg
     */
    private function hasRequiredGatewayCredentials(string $provider, array $cfg): bool
    {
        if ($provider === 'razorpay') {
            return trim((string) ($cfg['key_id'] ?? '')) !== '' && trim((string) ($cfg['key_secret'] ?? '')) !== '';
        }
        if ($provider === 'stripe') {
            return trim((string) ($cfg['publishable_key'] ?? '')) !== '' && trim((string) ($cfg['secret_key'] ?? '')) !== '';
        }
        if ($provider === 'phonepe') {
            return trim((string) ($cfg['merchant_id'] ?? '')) !== '' && trim((string) ($cfg['salt_key'] ?? '')) !== '';
        }
        if ($provider === 'paytm') {
            return trim((string) ($cfg['mid'] ?? '')) !== '' && trim((string) ($cfg['merchant_key'] ?? '')) !== '';
        }
        if ($provider === 'bank_transfer') {
            $hasAccount = trim((string) ($cfg['account_number'] ?? '')) !== '' && trim((string) ($cfg['ifsc'] ?? '')) !== '';
            $hasUpi = trim((string) ($cfg['upi_id'] ?? '')) !== '';
            if ($hasAccount || $hasUpi) {
                return true;
            }
            if (Schema::hasTable('platform_settings')) {
                $legal = DB::table('platform_settings')->first();
                if ($legal) {
                    $legalAcct = trim((string) ($legal->bank_account_number ?? '')) !== '' && trim((string) ($legal->bank_ifsc ?? '')) !== '';
                    $legalUpi = trim((string) ($legal->bank_upi_id ?? '')) !== '';

                    return $legalAcct || $legalUpi;
                }
            }

            return false;
        }

        return false;
    }

    /**
     * Dispatch a billing lifecycle email and persist a real billing_reminders row.
     *
     * @param  array<string, string>  $variables
     * @return array{status: string, detail: string, reminder_id: string}
     */
    public function sendBillingReminder(
        string $templateKey,
        string $tenantId,
        array $variables,
        ?string $subscriptionId = null,
        ?string $invoiceId = null,
        string $kind = 'manual',
        ?string $sentBy = null
    ): array {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $recipient = trim((string) ($tenant->email ?? ''));

        if ($recipient === '') {
            $owner = DB::table('staff_profiles')
                ->join('users', 'users.id', '=', 'staff_profiles.user_id')
                ->where('staff_profiles.tenant_id', $tenantId)
                ->orderBy('staff_profiles.created_at')
                ->first(['users.email', 'users.name']);
            $recipient = trim((string) ($owner->email ?? ''));
        }

        $vars = array_merge([
            'platform_name' => 'SelfX Retail Cloud',
            'tenant_name' => (string) ($tenant->name ?? 'Merchant'),
            'owner_name' => (string) ($tenant->legal_name ?? ($tenant->name ?? 'Merchant')),
            'owner_email' => $recipient,
            'console_url' => UrlResolver::consoleUrl('', $tenantId),
        ], $variables);

        if ($recipient === '') {
            $result = ['status' => 'failed', 'detail' => 'No tenant email address on file.'];
        } else {
            $mailer = app(PlatformMailer::class);
            $result = $mailer->sendTemplate($templateKey, $recipient, $vars, $tenantId, $invoiceId ?? $subscriptionId);
        }

        $reminderId = (string) Str::uuid7();
        DB::table('billing_reminders')->insert([
            'id' => $reminderId,
            'tenant_id' => $tenantId,
            'subscription_id' => $subscriptionId,
            'invoice_id' => $invoiceId,
            'kind' => $kind,
            'channel' => 'email',
            'recipient' => $recipient ?: null,
            'status' => $result['status'] ?? 'failed',
            'detail' => Str::limit((string) ($result['detail'] ?? ''), 490),
            'sent_by' => $sentBy,
            'sent_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($subscriptionId) {
            DB::table('subscriptions')->where('id', $subscriptionId)->update([
                'last_reminder_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return [
            'status' => (string) ($result['status'] ?? 'failed'),
            'detail' => (string) ($result['detail'] ?? ''),
            'reminder_id' => $reminderId,
        ];
    }

    private function gstStateCode(?string $gstin): ?string
    {
        $clean = strtoupper(trim((string) $gstin));
        if (strlen($clean) >= 2 && ctype_digit(substr($clean, 0, 2))) {
            return substr($clean, 0, 2);
        }

        return null;
    }

    private function inferExistingMaxSequence(string $prefix): int
    {
        $numbers = DB::table('billing_invoices')
            ->where('number', 'like', $prefix.'%')
            ->pluck('number');

        $max = 0;
        foreach ($numbers as $num) {
            $suffix = substr((string) $num, strlen($prefix));
            if (ctype_digit($suffix)) {
                $max = max($max, (int) $suffix);
            }
        }

        return $max;
    }
}
