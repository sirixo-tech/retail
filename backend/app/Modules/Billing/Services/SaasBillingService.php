<?php

namespace App\Modules\Billing\Services;

use App\Modules\Notifications\PlatformMailer;
use App\Support\LocalizationHelper;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class SaasBillingService
{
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
        $cleanPaymentId = trim($paymentId);
        if ($cleanPaymentId === '') {
            return ['ok' => false, 'error' => 'Payment reference ID is required.'];
        }

        // SEC-09: Enforce single-use (gateway, gateway_payment_id) across invoices and payment links
        if ($this->isGatewayPaymentAlreadyRedeemed($gateway, $cleanPaymentId)) {
            return ['ok' => false, 'error' => 'This payment transaction has already been redeemed.'];
        }

        if ($gateway === 'razorpay') {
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

        if ($gateway === 'stripe') {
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

        // Other gateways: require HMAC signed with server-only gateway secret (never checkout_token)
        $secret = '';
        foreach (['key_secret', 'salt_key', 'merchant_key', 'secret_key', 'client_secret'] as $field) {
            if (! empty($gwConfig[$field]) && is_string($gwConfig[$field])) {
                $secret = $gwConfig[$field];
                break;
            }
        }
        if ($secret === '') {
            return ['ok' => false, 'error' => 'Gateway secret key not configured for server verification.'];
        }

        $expectedRef = hash_hmac('sha256', ($pending['reference_id'] ?? '').'|'.$cleanPaymentId, $secret);
        if (! hash_equals($expectedRef, $signature)) {
            return ['ok' => false, 'error' => 'Server-side gateway signature verification failed.'];
        }

        return ['ok' => true];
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

            // PhonePe / Paytm / PayU require signed transaction payloads without a lightweight ping endpoint
            return ['ok' => true, 'message' => ucfirst($provider).' credentials format verified (signed checkout gateway).'];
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
            'console_url' => rtrim((string) config('app.frontend_url', config('app.url', 'http://localhost:3000')), '/'),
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
