<?php

namespace App\Modules\Payments\Services;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Orders\Actions\CancelUnpaidOrderAction;
use App\Modules\Payments\Actions\CapturePrepaidPayment;
use App\Modules\Payments\Support\PaytmChecksum;
use App\Modules\Tenancy\Models\Store;
use App\Support\LocalizationHelper;
use App\Support\UrlResolver;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class PaymentGatewayService
{
    public function __construct(private CapturePrepaidPayment $capture) {}

    /**
     * Resolve the store/tenant's configured ISO-4217 3-letter currency code (uppercase), defaulting to INR.
     */
    public function resolveStoreCurrency(Store $store): string
    {
        $settings = is_array($store->settings ?? null) ? $store->settings : [];
        $locCfg = is_array($settings['localization'] ?? null) ? $settings['localization'] : [];
        $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];

        $candidates = [
            $settings['currency'] ?? null,
            $locCfg['currency_code'] ?? null,
            $locCfg['currency'] ?? null,
            $tenantCfg['currency_code'] ?? null,
            $tenantCfg['currency'] ?? null,
        ];

        if (! empty($store->tenant_id) && Schema::hasTable('tenants')) {
            $columns = ['id'];
            if (Schema::hasColumn('tenants', 'currency')) {
                $columns[] = 'currency';
            }
            if (Schema::hasColumn('tenants', 'settings')) {
                $columns[] = 'settings';
            }
            $tenant = DB::table('tenants')->where('id', $store->tenant_id)->first($columns);
            if ($tenant) {
                $candidates[] = $tenant->currency ?? null;
                $rawTenantSettings = $tenant->settings ?? null;
                $tenantSettings = is_array($rawTenantSettings)
                    ? $rawTenantSettings
                    : (is_string($rawTenantSettings) ? json_decode($rawTenantSettings, true) : null);
                if (is_array($tenantSettings)) {
                    $candidates[] = $tenantSettings['currency_code'] ?? null;
                    $candidates[] = $tenantSettings['currency'] ?? null;
                }
            }
        }

        foreach ($candidates as $raw) {
            $code = LocalizationHelper::normalizeCurrencyCode($raw);
            if ($code !== null && preg_match('/^[A-Z]{3}$/', $code) === 1) {
                return $code;
            }
        }

        $localized = LocalizationHelper::resolveStoreLocalization($store)['currency_code'] ?? null;
        $fallback = LocalizationHelper::normalizeCurrencyCode($localized);

        return ($fallback !== null && preg_match('/^[A-Z]{3}$/', $fallback) === 1) ? $fallback : 'INR';
    }

    private function shouldSkipRemoteHttpInTests(?string $targetUrl = null): bool
    {
        if (! app()->environment('testing')) {
            return false;
        }

        try {
            $factory = Http::getFacadeRoot();
            if (! is_object($factory)) {
                return true;
            }
            $ref = new \ReflectionObject($factory);
            if (! $ref->hasProperty('stubCallbacks')) {
                return true;
            }
            $prop = $ref->getProperty('stubCallbacks');
            $stubs = $prop->getValue($factory);

            if (! ($stubs instanceof Collection) || $stubs->isEmpty()) {
                return true;
            }

            if ($targetUrl === null || $targetUrl === '') {
                return false;
            }

            foreach ($stubs as $stub) {
                if (! ($stub instanceof \Closure)) {
                    return false;
                }
                $outerVars = (new \ReflectionFunction($stub))->getStaticVariables();
                $inner = $outerVars['callback'] ?? null;
                if (! ($inner instanceof \Closure)) {
                    return false;
                }
                $innerVars = (new \ReflectionFunction($inner))->getStaticVariables();
                $pattern = $innerVars['url'] ?? null;
                if (! is_string($pattern) || $pattern === '') {
                    return false;
                }
                if (Str::is(Str::start($pattern, '*'), $targetUrl)) {
                    return false;
                }
            }
        } catch (\Throwable) {
        }

        return true;
    }

    /**
     * Resolve decrypted credentials for a given store and payment provider.
     * Checks payment_gateways table first, then store settings fallback.
     *
     * @return array{key_id: string, key_secret: string, mode: string, config: array<string, mixed>}|null
     */
    public function resolveCredentials(string $storeId, string $provider): ?array
    {
        $gateway = DB::table('payment_gateways')
            ->where('store_id', $storeId)
            ->where('provider', $provider)
            ->where('status', 'active')
            ->whereNotNull('credentials_ciphertext')
            ->first();

        if (! $gateway) {
            $gateway = DB::table('payment_gateways')
                ->where('store_id', $storeId)
                ->where('provider', $provider)
                ->whereNotNull('credentials_ciphertext')
                ->orderByDesc('updated_at')
                ->first();
        }

        if ($gateway && $gateway->credentials_ciphertext) {
            try {
                $decoded = json_decode(Crypt::decryptString($gateway->credentials_ciphertext), true);
                if (is_array($decoded) && ! empty($decoded['key_id']) && ! empty($decoded['key_secret'])) {
                    $config = is_array($decoded['config'] ?? null) ? $decoded['config'] : [];
                    $storeModel = Store::query()->find($storeId);
                    $gwConfig = ($storeModel && is_array($storeModel->settings)) ? ($storeModel->settings['gateway_configs'][$provider] ?? []) : [];
                    $config = array_merge($gwConfig, $config);

                    $keyId = (string) $decoded['key_id'];

                    if ($provider === 'phonepe') {
                        if (trim((string) ($config['provider_id'] ?? '')) === '') {
                            $config['provider_id'] = $config['x_provider_id'] ?? ($config['store_terminal_id'] ?? null);
                        }
                        if (trim((string) ($config['salt_index'] ?? '')) === '') {
                            $config['salt_index'] = '1';
                        }
                    }

                    return [
                        'key_id' => trim($keyId),
                        'key_secret' => trim((string) $decoded['key_secret']),
                        'mode' => (string) ($gateway->mode ?? 'test'),
                        'config' => $config,
                    ];
                }
            } catch (\Throwable $e) {
                Log::warning('Failed decrypting payment credentials', ['store_id' => $storeId, 'provider' => $provider, 'error' => $e->getMessage()]);
            }
        }

        // Fallback: check store settings online_store.payments or gateway_configs
        $store = Store::query()->find($storeId);
        if ($store && is_array($store->settings)) {
            $onlinePayments = $store->settings['online_store']['payments'] ?? [];
            $gwConfig = $store->settings['gateway_configs'][$provider] ?? [];

            if ($provider === 'phonepe') {
                $ph = $onlinePayments['phonepe'] ?? [];
                $mid = $ph['merchantId'] ?? ($gwConfig['key_id'] ?? null);
                $salt = $ph['saltKey'] ?? ($gwConfig['key_secret'] ?? null);
                if (! empty($mid) && ! empty($salt)) {
                    $config = array_merge($gwConfig, [
                        'salt_index' => $ph['saltIndex'] ?? ($gwConfig['salt_index'] ?? '1'),
                        'provider_id' => $gwConfig['provider_id'] ?? ($gwConfig['x_provider_id'] ?? ($gwConfig['store_terminal_id'] ?? null)),
                        'store_id' => $gwConfig['store_id'] ?? ($ph['storeId'] ?? null),
                        'terminal_id' => $gwConfig['terminal_id'] ?? ($ph['terminalId'] ?? null),
                        'upi_vpa' => $gwConfig['upi_vpa'] ?? ($store->settings['online_store']['payments']['upiQr']['vpa'] ?? null),
                    ]);

                    return [
                        'key_id' => (string) $mid,
                        'key_secret' => (string) $salt,
                        'mode' => (string) ($ph['mode'] ?? ($gwConfig['mode'] ?? 'test')),
                        'config' => $config,
                    ];
                }
            } elseif ($provider === 'paytm') {
                $ptm = $onlinePayments['paytm'] ?? [];
                $mid = $ptm['merchantId'] ?? ($gwConfig['key_id'] ?? null);
                $mkey = $ptm['merchantKey'] ?? ($gwConfig['key_secret'] ?? null);
                if (! empty($mid) && ! empty($mkey)) {
                    return [
                        'key_id' => (string) $mid,
                        'key_secret' => (string) $mkey,
                        'mode' => (string) ($ptm['mode'] ?? ($gwConfig['mode'] ?? 'test')),
                        'config' => $gwConfig,
                    ];
                }
            } elseif ($provider === 'razorpay') {
                $rzp = $onlinePayments['razorpay'] ?? [];
                $key = $rzp['keyId'] ?? ($gwConfig['key_id'] ?? null);
                $secret = $rzp['keySecret'] ?? ($gwConfig['key_secret'] ?? null);
                if (! empty($key) && ! empty($secret)) {
                    return [
                        'key_id' => (string) $key,
                        'key_secret' => (string) $secret,
                        'mode' => (string) ($rzp['mode'] ?? ($gwConfig['mode'] ?? 'test')),
                        'config' => $gwConfig,
                    ];
                }
            } elseif ($provider === 'stripe') {
                $st = $onlinePayments['stripe'] ?? [];
                $key = $st['publishableKey'] ?? ($gwConfig['key_id'] ?? null);
                $secret = $st['secretKey'] ?? ($gwConfig['key_secret'] ?? null);
                if (! empty($secret)) {
                    return [
                        'key_id' => (string) ($key ?? ''),
                        'key_secret' => (string) $secret,
                        'mode' => (string) ($st['mode'] ?? ($gwConfig['mode'] ?? 'test')),
                        'config' => $gwConfig,
                    ];
                }
            }
        }

        // Platform (Super Admin) gateway keys bill tenant subscriptions only.
        // They are never used for a store's checkout or POS.
        return null;
    }

    /**
     * @param  array{key_id?: string, mode?: string}|null  $creds
     */
    private function phonePeIsLive(?array $creds): bool
    {
        return ((string) ($creds['mode'] ?? 'test')) === 'live';
    }

    /**
     * @return array{dqr: string, pg: string}
     */
    private function phonePeHosts(bool $live): array
    {
        return $live
            ? [
                'dqr' => 'https://mercury.phonepe.com/enterprise',
                'pg' => 'https://api.phonepe.com/apis/hermes',
            ]
            : [
                'dqr' => 'https://mercury-uat.phonepe.com/enterprise-sandbox',
                'pg' => 'https://api-preprod.phonepe.com/apis/pg-sandbox',
            ];
    }

    private function validVpa(string $vpa): bool
    {
        return (bool) preg_match('/^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,64}$/', trim($vpa));
    }

    /** PhonePe accepts only letters and digits, 1–34 characters. */
    private function phonePeRef(string $raw): string
    {
        $clean = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $raw) ?? '');
        if ($clean === '') {
            $clean = strtoupper(bin2hex(random_bytes(8)));
        }

        return substr($clean, 0, 34);
    }

    /**
     * @param  array<string, mixed>  $body
     */
    private function phonePeFailure(array $body, int $status): string
    {
        $message = trim((string) ($body['message'] ?? $body['code'] ?? ''));
        if ($message === '' && is_array($body['data'] ?? null)) {
            $message = trim((string) ($body['data']['message'] ?? $body['data']['responseCode'] ?? ''));
        }
        if ($message === '' && $status === 401) {
            return 'PhonePe rejected the Merchant ID, salt key, salt index, or Provider ID (401). Save those four values in Live mode and turn PhonePe on.';
        }

        return $message !== '' ? $message : 'PhonePe returned HTTP '.$status;
    }

    /**
     * @param  array<string, mixed>  $body
     */
    private function phonePeLooksPaid(array $body, ?int $expectedPaise = null): bool
    {
        $data = is_array($body['data'] ?? null) ? $body['data'] : [];
        if ($expectedPaise !== null) {
            if (! isset($data['amount']) || (int) $data['amount'] <= 0 || (int) $data['amount'] < $expectedPaise) {
                return false;
            }
        }
        $code = strtoupper((string) ($body['code'] ?? ''));
        $state = strtoupper((string) ($data['state'] ?? $data['paymentState'] ?? ''));
        $responseCode = strtoupper((string) ($data['responseCode'] ?? $data['payResponseCode'] ?? ''));
        if (in_array($code, ['PAYMENT_SUCCESS', 'PAYMENT_COMPLETED'], true)) {
            return true;
        }
        if (in_array($state, ['COMPLETED', 'SUCCESS', 'PAYMENT_SUCCESS', 'TRANSACTION_SUCCESS'], true)) {
            return true;
        }

        return $responseCode === 'SUCCESS' && ! in_array($state, ['PENDING', 'FAILED', 'DECLINED', 'CANCELLED'], true);
    }

    /**
     * @param  array<string, mixed>  $body
     */
    private function phonePeLooksFailed(array $body): bool
    {
        $data = is_array($body['data'] ?? null) ? $body['data'] : [];
        $code = strtoupper((string) ($body['code'] ?? ''));
        $state = strtoupper((string) ($data['state'] ?? $data['paymentState'] ?? ''));

        return in_array($code, ['PAYMENT_ERROR', 'PAYMENT_DECLINED', 'PAYMENT_CANCELLED', 'TIMED_OUT', 'TRANSACTION_NOT_FOUND'], true)
            || in_array($state, ['FAILED', 'DECLINED', 'CANCELLED', 'EXPIRED'], true);
    }

    /**
     * Dynamic QR used by POS and the storefront. PhonePe accounts onboarded with a
     * Provider ID are authorized on this API, not always on the hosted pay-page API.
     *
     * @param  array{key_id?: string, key_secret?: string, mode?: string, config?: array<string, mixed>}  $creds
     * @param  array<string, mixed>  $payload
     * @return array{ok: bool, qr: ?string, error: ?string}
     */
    private function phonePeQrInit(array $creds, array $payload): array
    {
        $saltKey = trim((string) ($creds['key_secret'] ?? ''));
        $saltIndex = trim((string) ($creds['config']['salt_index'] ?? ''));
        if ($saltIndex === '') {
            $saltIndex = '1';
        }
        $providerId = trim((string) ($creds['config']['provider_id'] ?? ''));
        $encoded = base64_encode((string) json_encode($payload, JSON_UNESCAPED_SLASHES));
        $checksum = hash('sha256', $encoded.'/v3/qr/init'.$saltKey).'###'.$saltIndex;
        $headers = [
            'Content-Type' => 'application/json',
            'Accept' => 'application/json',
            'X-VERIFY' => $checksum,
        ];
        if ($providerId !== '') {
            $headers['X-PROVIDER-ID'] = $providerId;
        }
        $callback = UrlResolver::webhookUrl('/api/v1/public/webhooks/phonepe');
        if (str_starts_with($callback, 'https://')) {
            $headers['X-CALLBACK-URL'] = $callback;
        }
        $bases = $this->phonePeDqrBases($this->phonePeIsLive($creds));
        $lastError = 'PhonePe did not return a QR.';
        foreach ($bases as $base) {
            try {
                $response = Http::withHeaders($headers)->timeout(8)->post($base.'/v3/qr/init', [
                    'request' => $encoded,
                ]);
                $body = $response->json() ?? [];
                $instrument = is_array($body['data']['instrumentResponse'] ?? null) ? $body['data']['instrumentResponse'] : [];
                $qr = (string) ($body['data']['qrString'] ?? $body['data']['qrData'] ?? $instrument['qrData'] ?? $instrument['intentUrl'] ?? '');
                $accepted = ! empty($body['success']) || in_array((string) ($body['code'] ?? ''), ['SUCCESS', 'PAYMENT_INITIATED'], true);
                if ($response->successful() && $accepted && $qr !== '') {
                    return ['ok' => true, 'qr' => $qr, 'error' => null];
                }
                $lastError = $this->phonePeFailure(is_array($body) ? $body : [], $response->status());
                if (! in_array($response->status(), [401, 403, 404], true)) {
                    break;
                }
            } catch (\Throwable $e) {
                $lastError = 'PhonePe could not be reached.';
                Log::warning('PhonePe DQR error', ['error' => $e->getMessage(), 'host' => $base]);
            }
        }

        return ['ok' => false, 'qr' => null, 'error' => $lastError];
    }

    private function phonePeAppUrl(string $qr): string
    {
        if (str_starts_with($qr, 'phonepe://')) {
            return $qr;
        }
        if (str_starts_with($qr, 'upi://')) {
            return 'phonepe://'.substr($qr, strlen('upi://'));
        }

        return $qr;
    }

    /**
     * @param  array{key_id?: string, key_secret?: string, mode?: string, config?: array<string, mixed>}  $creds
     * @return array{ok: bool, qr: ?string, error: ?string}
     */
    private function phonePeHermesQr(array $creds, string $txnId, int $amountPaise): array
    {
        $merchantId = trim((string) ($creds['key_id'] ?? ''));
        $saltKey = trim((string) ($creds['key_secret'] ?? ''));
        $saltIndex = trim((string) ($creds['config']['salt_index'] ?? ''));
        if ($saltIndex === '') {
            $saltIndex = '1';
        }
        $providerId = trim((string) ($creds['config']['provider_id'] ?? ''));
        $payload = [
            'merchantId' => $merchantId,
            'merchantTransactionId' => $txnId,
            'merchantUserId' => substr('POS'.$txnId, 0, 36),
            'amount' => $amountPaise,
            'paymentInstrument' => ['type' => 'UPI_QR'],
        ];
        $callback = UrlResolver::webhookUrl('/api/v1/public/webhooks/phonepe');
        if (str_starts_with($callback, 'https://')) {
            $payload['callbackUrl'] = $callback;
        }
        $encoded = base64_encode((string) json_encode($payload, JSON_UNESCAPED_SLASHES));
        $checksum = hash('sha256', $encoded.'/pg/v1/pay'.$saltKey).'###'.$saltIndex;
        $headers = [
            'Content-Type' => 'application/json',
            'Accept' => 'application/json',
            'X-VERIFY' => $checksum,
            'X-MERCHANT-ID' => $merchantId,
        ];
        if ($providerId !== '') {
            $headers['X-PROVIDER-ID'] = $providerId;
        }

        try {
            $base = $this->phonePeHosts($this->phonePeIsLive($creds))['pg'];
            $response = Http::withHeaders($headers)->timeout(8)->post($base.'/pg/v1/pay', [
                'request' => $encoded,
            ]);
            $body = $response->json() ?? [];
            $instrument = is_array($body['data']['instrumentResponse'] ?? null) ? $body['data']['instrumentResponse'] : [];
            $qr = (string) ($instrument['qrData'] ?? $instrument['intentUrl'] ?? '');
            if ($response->successful() && $qr !== '') {
                return ['ok' => true, 'qr' => $qr, 'error' => null];
            }

            return ['ok' => false, 'qr' => null, 'error' => $this->phonePeFailure(is_array($body) ? $body : [], $response->status())];
        } catch (\Throwable $e) {
            Log::warning('PhonePe UPI QR error', ['error' => $e->getMessage()]);

            return ['ok' => false, 'qr' => null, 'error' => 'PhonePe could not be reached.'];
        }
    }

    /**
     * @return list<string>
     */
    private function phonePeDqrBases(bool $live): array
    {
        return $live
            ? ['https://mercury.phonepe.com/enterprise', 'https://mercury.phonepe.com']
            : ['https://mercury-uat.phonepe.com/enterprise-sandbox', 'https://mercury-uat.phonepe.com'];
    }

    /**
     * Initiate prepaid payment session and generate redirect / UPI intent URLs.
     *
     * @param  array<string, mixed>  $order
     * @param  array<string, mixed>  $customerData
     * @return array<string, mixed>
     */
    public function initiate(Store $store, array $order, string $provider, array $customerData, string $returnUrl): array
    {
        $paymentId = (string) Str::uuid7();
        $token = Str::random(40);
        $amountPaise = $this->orderPayablePaise($order);
        $currencyCode = $this->resolveStoreCurrency($store);
        $creds = $this->resolveCredentials($store->id, $provider);

        $mode = is_array($creds) ? (string) ($creds['mode'] ?? 'test') : 'test';
        $vpa = trim((string) (
            (is_array($creds) ? ($creds['config']['upi_vpa'] ?? null) : null)
            ?? ($store->settings['online_store']['payments']['upiQr']['vpa']
            ?? ($store->settings['gateway_configs']['upi_qr']['upi_vpa']
            ?? ''))
        ));
        $payeeName = trim((string) (
            (is_array($creds) ? ($creds['config']['merchant_name'] ?? null) : null)
            ?? ($store->settings['online_store']['payments']['upiQr']['merchantName']
            ?? ($store->settings['tenant']['tradeName']
            ?? $store->name))
        ));

        $txnId = $this->phonePeRef('TXN'.(string) $order['number'].(string) $order['id']);

        $paymentUrl = null;
        $upiIntentUrl = null;
        $allUpiUris = [];

        $gatewayError = null;

        // A static UPI link is only valid when the payee is a real VPA (name@bank).
        // A Merchant ID is not a UPI ID. PhonePe shows "Invalid UPI ID" if pa= is empty or a MID.
        if (! $this->validVpa($vpa)) {
            $vpa = '';
        }

        $providerReference = null;
        $redirectForm = null;
        $checkoutQr = null;

        // Build generic NPCI UPI URIs if VPA is available
        if ($vpa !== '') {
            $formattedAmount = number_format($amountPaise / 100, 2, '.', '');
            $encodedPayee = rawurlencode($payeeName);
            $encodedNote = rawurlencode('Order #'.$order['number']);
            $baseUpi = "upi://pay?pa={$vpa}&pn={$encodedPayee}&am={$formattedAmount}&cu={$currencyCode}&tn={$encodedNote}&tr={$txnId}";
            $upiIntentUrl = $baseUpi;

            $allUpiUris = [
                'standard' => $baseUpi,
                'gpay' => "tez://upi/pay?pa={$vpa}&pn={$encodedPayee}&am={$formattedAmount}&cu={$currencyCode}&tn={$encodedNote}&tr={$txnId}",
                'phonepe' => "phonepe://pay?pa={$vpa}&pn={$encodedPayee}&am={$formattedAmount}&cu={$currencyCode}&tn={$encodedNote}&tr={$txnId}",
                'paytm' => "paytmmp://pay?pa={$vpa}&pn={$encodedPayee}&am={$formattedAmount}&cu={$currencyCode}&tn={$encodedNote}&tr={$txnId}",
                'bhim' => "bhim://pay?pa={$vpa}&pn={$encodedPayee}&am={$formattedAmount}&cu={$currencyCode}&tn={$encodedNote}&tr={$txnId}",
            ];
        }

        if ($provider === 'phonepe' && is_array($creds)) {
            $merchantId = $creds['key_id'] ?? null;
            $saltKey = $creds['key_secret'] ?? null;
            $saltIndex = (string) ($creds['config']['salt_index'] ?? '1');
            $providerId = trim((string) (
                $creds['config']['provider_id']
                ?? ($creds['config']['x_provider_id']
                ?? ($creds['config']['store_terminal_id'] ?? ''))
            ));
            $storeDqrId = trim((string) ($creds['config']['store_id'] ?? ''));
            $terminalDqrId = trim((string) ($creds['config']['terminal_id'] ?? ''));

            if (! empty($merchantId) && ! empty($saltKey)) {
                $mercurySuccess = false;
                $live = $this->phonePeIsLive($creds);
                $hosts = $this->phonePeHosts($live);
                $mercuryBase = $hosts['dqr'];

                // 1. First try PhonePe Mercury POS DQR API
                $dqrPayload = [
                    'merchantId' => $merchantId,
                    'transactionId' => $txnId,
                    'merchantOrderId' => $this->phonePeRef('ORD'.(string) $order['number']),
                    'amount' => $amountPaise,
                    'expiresIn' => 1800,
                ];
                if ($storeDqrId !== '') {
                    $dqrPayload['storeId'] = $storeDqrId;
                }
                if ($terminalDqrId !== '') {
                    $dqrPayload['terminalId'] = $terminalDqrId;
                }

                $qrInit = $this->phonePeQrInit($creds, $dqrPayload);
                if ($qrInit['ok'] && is_string($qrInit['qr'])) {
                    $checkoutQr = $qrInit['qr'];
                    $upiIntentUrl = $qrInit['qr'];
                    $mercurySuccess = true;
                    $gatewayError = null;
                    if (preg_match('/[?&]pa=([^&]+)/', $qrInit['qr'], $vpaM)) {
                        $vpa = urldecode($vpaM[1]);
                    }
                } else {
                    $gatewayError = $qrInit['error'];
                }

                if ($paymentUrl === null) {
                    $phonePeBase = $hosts['pg'];

                    $custPhone = substr(preg_replace('/\D/', '', (string) ($customerData['phone'] ?? '9999999999')), -10);

                    $payload = [
                        'merchantId' => $merchantId,
                        'merchantTransactionId' => $txnId,
                        'merchantUserId' => 'CUST_'.$custPhone,
                        'amount' => $amountPaise,
                        'redirectUrl' => $returnUrl,
                        'redirectMode' => 'REDIRECT',
                        'callbackUrl' => UrlResolver::webhookUrl('/api/v1/public/webhooks/phonepe'),
                        'mobileNumber' => $custPhone,
                        'paymentInstrument' => [
                            'type' => 'PAY_PAGE',
                        ],
                    ];

                    $encodedPayload = base64_encode((string) json_encode($payload, JSON_UNESCAPED_SLASHES));
                    $checksum = hash('sha256', $encodedPayload.'/pg/v1/pay'.$saltKey).'###'.$saltIndex;

                    $hermesHeaders = [
                        'Content-Type' => 'application/json',
                        'Accept' => 'application/json',
                        'X-VERIFY' => $checksum,
                    ];
                    if ($providerId !== '') {
                        $hermesHeaders['X-PROVIDER-ID'] = $providerId;
                    }

                    try {
                        $response = Http::withHeaders($hermesHeaders)->timeout(8)->post("{$phonePeBase}/pg/v1/pay", [
                            'request' => $encodedPayload,
                        ]);

                        $resData = $response->json() ?? [];
                        if ($response->successful() && ! empty($resData['success'])) {
                            $redirectInfo = $resData['data']['instrumentResponse']['redirectInfo'] ?? [];
                            if (! empty($redirectInfo['url'])) {
                                $paymentUrl = (string) $redirectInfo['url'];
                                $gatewayError = null;
                            }
                            if (! empty($resData['data']['instrumentResponse']['intentUrl'])) {
                                $upiIntentUrl = (string) $resData['data']['instrumentResponse']['intentUrl'];
                            }
                        } else {
                            $gatewayError = $this->phonePeFailure(is_array($resData) ? $resData : [], $response->status());
                            Log::warning('PhonePe checkout rejected', ['order_id' => $order['id'], 'status' => $response->status(), 'message' => $gatewayError]);
                        }
                    } catch (\Throwable $e) {
                        $gatewayError = 'PhonePe checkout could not be reached.';
                        Log::warning('PhonePe Hermes PG API error', ['order_id' => $order['id'], 'error' => $e->getMessage()]);
                    }
                }
            }

            if (! $paymentUrl && $upiIntentUrl && $this->validVpa($vpa)) {
                $paymentUrl = $upiIntentUrl;
            }
            if ($checkoutQr) {
                $gatewayError = null;
            } elseif (! $paymentUrl && $gatewayError === null) {
                $gatewayError = 'PhonePe did not return a payment page. Check the Merchant ID, salt key, salt index, and Provider ID, then turn PhonePe on.';
            }
        } elseif ($provider === 'razorpay' && is_array($creds)) {
            $started = $this->startRazorpay($creds, $amountPaise, $order, $customerData, $returnUrl, $currencyCode);
            $paymentUrl = $started['url'];
            $providerReference = $started['reference'];
            $gatewayError = $started['error'];
        } elseif ($provider === 'stripe' && is_array($creds)) {
            $secretKey = $creds['key_secret'] ?? null;
            if (! empty($secretKey) && ! $this->shouldSkipRemoteHttpInTests('https://api.stripe.com/v1/checkout/sessions')) {
                try {
                    $stripeRes = Http::withToken($secretKey)->asForm()->timeout(8)->post('https://api.stripe.com/v1/checkout/sessions', [
                        'success_url' => $returnUrl.(str_contains($returnUrl, '?') ? '&' : '?').'session_id={CHECKOUT_SESSION_ID}',
                        'cancel_url' => $returnUrl,
                        'mode' => 'payment',
                        'line_items' => [
                            [
                                'price_data' => [
                                    'currency' => strtolower($currencyCode),
                                    'product_data' => [
                                        'name' => 'Order #'.$order['number'],
                                    ],
                                    'unit_amount' => $amountPaise,
                                ],
                                'quantity' => 1,
                            ],
                        ],
                        'client_reference_id' => (string) $order['id'],
                    ]);
                    if ($stripeRes->successful()) {
                        $stripeData = $stripeRes->json();
                        $paymentUrl = $stripeData['url'] ?? null;
                        $providerReference = $stripeData['id'] ?? null;
                    } else {
                        $gatewayError = (string) ($stripeRes->json('error.message') ?? 'Stripe did not open a checkout page.');
                    }
                } catch (\Throwable $e) {
                    Log::warning('Stripe Session Create error', ['order_id' => $order['id'], 'error' => $e->getMessage()]);
                }
            }
        } elseif ($provider === 'paytm' && is_array($creds)) {
            $started = $this->startPaytm($creds, $amountPaise, $order, $customerData, $returnUrl, $currencyCode);
            $redirectForm = $started['form'];
            $providerReference = $started['reference'];
            $gatewayError = $started['error'];
            if ($redirectForm !== null) {
                $paymentUrl = $redirectForm['action'];
            }
        }

        $paymentRow = [
            'id' => $paymentId,
            'tenant_id' => $store->tenant_id,
            'store_id' => $store->id,
            'order_id' => $order['id'],
            'provider' => $provider,
            'mode' => $mode,
            'amount_paise' => $amountPaise,
            'status' => 'created',
            'provider_reference' => $providerReference,
            'capture_token_hash' => hash_hmac('sha256', $token, (string) config('app.key')),
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if ($provider === 'phonepe') {
            $paymentRow['provider_reference'] = $txnId;
        }
        if (! Schema::hasColumn('payments', 'provider_reference')) {
            unset($paymentRow['provider_reference']);
        }
        DB::table('payments')->insert($paymentRow);

        $orderIdStr = (string) ($order['id'] ?? '');
        $trackingToken = (string) (
            $order['tracking_token']
            ?? ($orderIdStr !== ''
                ? app(StorefrontCustomerAuthService::class)->makeOrderTrackingToken($orderIdStr, (string) $store->tenant_id)
                : '')
        );
        $qrData = $checkoutQr ?: (is_string($upiIntentUrl) && str_starts_with($upiIntentUrl, 'upi://') ? $upiIntentUrl : null);

        $result = [
            'id' => $paymentId,
            'provider' => $provider,
            'mode' => $mode,
            'amount_paise' => $amountPaise,
            'currency' => $currencyCode,
            'order_id' => $orderIdStr,
            'tracking_token' => $trackingToken !== '' ? $trackingToken : null,
            'transaction_id' => $txnId,
            'payment_url' => $paymentUrl,
            'checkout_url' => $paymentUrl,
            'redirect_url' => $paymentUrl,
            'redirect_form' => $redirectForm,
            'qr_string' => $checkoutQr,
            'qr_data' => $qrData,
            'app_url' => is_string($checkoutQr) ? $this->phonePeAppUrl($checkoutQr) : null,
            'upi_intent_url' => $upiIntentUrl,
            'upi_uris' => $allUpiUris,
            'razorpay_order_id' => $provider === 'razorpay' ? $providerReference : null,
            'key_id' => ($provider === 'razorpay' && is_array($creds) && ! empty($creds['key_id'])) ? (string) $creds['key_id'] : null,
            'vpa' => $this->validVpa($vpa) ? $vpa : null,
            'payee_name' => $payeeName,
            'error' => $gatewayError,
        ];

        if (app()->environment('local', 'testing')) {
            $result['capture_token'] = $token;
        }

        return $result;
    }

    /**
     * Generate dynamic counter QR for POS / Kiosk terminals.
     *
     * @return array<string, mixed>
     */
    public function generatePosQr(Store $store, int $amountPaise, string $orderRef, ?string $preferredProvider = null): array
    {
        $preferred = $preferredProvider !== null ? strtolower(trim($preferredProvider)) : null;
        if ($preferred === '' || $preferred === 'upi_test') {
            $preferred = null;
        }

        $creds = $this->resolveCredentials($store->id, 'phonepe');
        if (! $creds) {
            $otherStore = DB::table('payment_gateways')
                ->where('tenant_id', $store->tenant_id)
                ->where('provider', 'phonepe')
                ->where('status', 'active')
                ->whereNotNull('credentials_ciphertext')
                ->value('store_id');
            if (is_string($otherStore) && $otherStore !== '') {
                $creds = $this->resolveCredentials($otherStore, 'phonepe');
            }
        }

        $buildConfiguredVpaQr = function () use ($store, $creds, $amountPaise, $orderRef): ?array {
            $fallbackVpa = trim((string) (
                (is_array($creds) ? ($creds['config']['upi_vpa'] ?? null) : null)
                ?: ($store->settings['gateway_configs']['upi_qr']['upi_vpa']
                ?? ($store->settings['gateway_configs']['phonepe']['upi_vpa']
                ?? ($store->settings['online_store']['payments']['phonepe']['upi_vpa']
                ?? ($store->settings['online_store']['payments']['upiQr']['vpa']
                ?? ($store->settings['online_store']['payments']['upiVpaId']
                ?? '')))))
            ));
            if (! $this->validVpa($fallbackVpa)) {
                return null;
            }
            $payee = (string) ((is_array($creds) ? ($creds['config']['merchant_name'] ?? null) : null) ?: ($store->name ?: 'Store'));
            $formattedAmount = number_format($amountPaise / 100, 2, '.', '');
            $posCurrency = $this->resolveStoreCurrency($store);
            $genericUri = "upi://pay?pa={$fallbackVpa}&pn=".rawurlencode($payee)."&am={$formattedAmount}&cu={$posCurrency}&tn=".rawurlencode("POS Counter Bill {$orderRef}");

            return [
                'success' => true,
                'provider' => 'upi',
                'transaction_id' => null,
                'qr_string' => $genericUri,
                'vpa' => $fallbackVpa,
                'payee_name' => $payee,
            ];
        };

        if (in_array($preferred, ['upi', 'upi_qr'], true)) {
            $vpaQr = $buildConfiguredVpaQr();
            if ($vpaQr !== null) {
                return $vpaQr;
            }
        }

        if (in_array($preferred, ['razorpay', 'stripe', 'paytm'], true)) {
            $hostedPreferred = $this->hostedPosCheckout($store, $amountPaise, $orderRef, $preferred);
            if ($hostedPreferred !== null) {
                return $hostedPreferred;
            }
        }

        $phonePeError = null;
        if ($creds && ! empty($creds['key_id']) && ! empty($creds['key_secret'])) {
            $merchantId = $creds['key_id'];
            $storeDqrId = trim((string) ($creds['config']['store_id'] ?? ''));
            $terminalDqrId = trim((string) ($creds['config']['terminal_id'] ?? ''));

            $txnId = $this->phonePeRef('POS'.$orderRef.(string) time());

            $payload = [
                'merchantId' => $merchantId,
                'transactionId' => $txnId,
                'merchantOrderId' => $this->phonePeRef($orderRef),
                'amount' => $amountPaise,
                'expiresIn' => 1800,
            ];
            if ($storeDqrId !== '') {
                $payload['storeId'] = $storeDqrId;
            }
            if ($terminalDqrId !== '') {
                $payload['terminalId'] = $terminalDqrId;
            }

            $qrInit = $this->phonePeQrInit($creds, $payload);
            if (! ($qrInit['ok'] && is_string($qrInit['qr']))) {
                $qrInit = $this->phonePeHermesQr($creds, $txnId, $amountPaise);
            }
            if ($qrInit['ok'] && is_string($qrInit['qr'])) {
                $qrString = $qrInit['qr'];
                $vpa = '';
                if (preg_match('/[?&]pa=([^&]+)/', $qrString, $m)) {
                    $vpa = urldecode($m[1]);
                }
                if (! $this->validVpa($vpa)) {
                    $vpa = '';
                }
                $payeeName = (string) ($creds['config']['merchant_name'] ?? ($store->name ?: 'Store'));
                if (preg_match('/[?&]pn=([^&]+)/', $qrString, $m)) {
                    $payeeName = urldecode($m[1]);
                }

                return [
                    'success' => true,
                    'provider' => 'phonepe',
                    'transaction_id' => $txnId,
                    'qr_string' => $qrString,
                    'vpa' => $vpa,
                    'payee_name' => $payeeName,
                ];
            }
            $phonePeError = $qrInit['error'];
        }

        $vpaQr = $buildConfiguredVpaQr();
        if ($vpaQr !== null) {
            return $vpaQr;
        }

        $hosted = $this->hostedPosCheckout($store, $amountPaise, $orderRef, $preferred);
        if ($hosted !== null) {
            return $hosted;
        }

        return [
            'success' => false,
            'provider' => $preferred ?: 'phonepe',
            'transaction_id' => null,
            'qr_string' => null,
            'vpa' => null,
            'payee_name' => $store->name,
            'error' => $phonePeError ?: 'No live payment gateway returned a QR. Turn on PhonePe, Razorpay, Stripe, or Paytm and save its live keys.',
        ];
    }

    /**
     * Check POS dynamic QR payment status and return verified paid amount_paise (SEC-05).
     *
     * @return array{paid: bool, status: string, amount_paise: int}
     */
    public function verifyPosQrStatus(Store $store, string $transactionId, string $provider = 'phonepe', ?int $expectedAmountPaise = null): array
    {
        if ($provider === 'razorpay') {
            return $this->razorpayPosStatus($store->id, $transactionId, $expectedAmountPaise);
        }
        if ($provider === 'stripe') {
            return $this->stripePosStatus($store->id, $transactionId, $expectedAmountPaise);
        }
        if ($provider === 'paytm') {
            return $this->paytmPosStatus($store->id, $transactionId, $expectedAmountPaise);
        }

        return $this->phonePePosStatus($store, $transactionId, $expectedAmountPaise);
    }

    /**
     * @return array{paid: bool, status: string, amount_paise: int}
     */
    private function razorpayPosStatus(string $storeId, string $linkId, ?int $expectedAmountPaise = null): array
    {
        $creds = $this->resolveCredentials($storeId, 'razorpay');
        if (! is_array($creds) || $linkId === '') {
            return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
        }
        try {
            $response = Http::withBasicAuth((string) $creds['key_id'], (string) $creds['key_secret'])
                ->timeout(8)
                ->get('https://api.razorpay.com/v1/payment_links/'.$linkId);
            if (! $response->successful() || $response->json('status') !== 'paid') {
                return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
            }
            $amountPaise = (int) ($response->json('amount_paid') ?? $response->json('amount') ?? 0);
            if ($amountPaise <= 0 || ($expectedAmountPaise !== null && $amountPaise < $expectedAmountPaise)) {
                return ['paid' => false, 'status' => 'AMOUNT_MISMATCH', 'amount_paise' => $amountPaise];
            }

            return ['paid' => true, 'status' => 'COMPLETED', 'amount_paise' => $amountPaise];
        } catch (\Throwable) {
            return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
        }
    }

    /**
     * @return array{paid: bool, status: string, amount_paise: int}
     */
    private function stripePosStatus(string $storeId, string $sessionId, ?int $expectedAmountPaise = null): array
    {
        $creds = $this->resolveCredentials($storeId, 'stripe');
        if (! is_array($creds) || $sessionId === '' || empty($creds['key_secret'])) {
            return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
        }
        try {
            $response = Http::withToken((string) $creds['key_secret'])
                ->timeout(8)
                ->get('https://api.stripe.com/v1/checkout/sessions/'.$sessionId);
            if (! $response->successful() || $response->json('payment_status') !== 'paid') {
                return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
            }
            $amountPaise = (int) ($response->json('amount_total') ?? 0);
            if ($amountPaise <= 0 || ($expectedAmountPaise !== null && $amountPaise < $expectedAmountPaise)) {
                return ['paid' => false, 'status' => 'AMOUNT_MISMATCH', 'amount_paise' => $amountPaise];
            }

            return ['paid' => true, 'status' => 'COMPLETED', 'amount_paise' => $amountPaise];
        } catch (\Throwable) {
            return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
        }
    }

    /**
     * @return array{paid: bool, status: string, amount_paise: int}
     */
    private function paytmPosStatus(string $storeId, string $orderId, ?int $expectedAmountPaise = null): array
    {
        $creds = $this->resolveCredentials($storeId, 'paytm');
        if (! is_array($creds) || $orderId === '' || empty($creds['key_secret'])) {
            return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
        }
        $live = ($creds['mode'] ?? 'test') === 'live';
        $host = $live ? 'https://securegw.paytm.in' : 'https://securegw-stage.paytm.in';
        $body = ['mid' => (string) $creds['key_id'], 'orderId' => $orderId];
        try {
            $response = Http::timeout(8)->post($host.'/v3/order/status', [
                'body' => $body,
                'head' => ['signature' => PaytmChecksum::signBody($body, (string) $creds['key_secret'])],
            ]);
            if ((string) $response->json('body.resultInfo.resultStatus') !== 'TXN_SUCCESS') {
                return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
            }
            $amountPaise = (int) round(((float) $response->json('body.txnAmount', 0)) * 100);
            if ($amountPaise <= 0 || ($expectedAmountPaise !== null && $amountPaise < $expectedAmountPaise)) {
                return ['paid' => false, 'status' => 'AMOUNT_MISMATCH', 'amount_paise' => $amountPaise];
            }

            return ['paid' => true, 'status' => 'COMPLETED', 'amount_paise' => $amountPaise];
        } catch (\Throwable) {
            return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
        }
    }

    /**
     * @return array{paid: bool, status: string, amount_paise: int}
     */
    public function phonePePosStatus(Store $store, string $transactionId, ?int $expectedAmountPaise = null): array
    {
        $creds = $this->resolveCredentials($store->id, 'phonepe');
        if ($creds && ! empty($creds['key_id']) && ! empty($creds['key_secret'])) {
            $merchantId = $creds['key_id'];
            $saltKey = $creds['key_secret'];
            $saltIndex = (string) ($creds['config']['salt_index'] ?? '1');
            $providerId = trim((string) (
                $creds['config']['provider_id']
                ?? ($creds['config']['x_provider_id']
                ?? ($creds['config']['store_terminal_id'] ?? ''))
            ));

            $endpoint = "/v3/transaction/{$merchantId}/{$transactionId}/status";
            $checksum = hash('sha256', $endpoint.$saltKey).'###'.$saltIndex;

            $headers = [
                'Content-Type' => 'application/json',
                'Accept' => 'application/json',
                'X-VERIFY' => $checksum,
            ];
            if (! empty($providerId)) {
                $headers['X-PROVIDER-ID'] = $providerId;
            }

            foreach ($this->phonePeDqrBases($this->phonePeIsLive($creds)) as $mercuryBase) {
                try {
                    $res = Http::withHeaders($headers)->timeout(5)->get("{$mercuryBase}{$endpoint}");
                    if ($res->successful()) {
                        $body = $res->json();
                        if (is_array($body) && $this->phonePeLooksPaid($body, $expectedAmountPaise)) {
                            $paidAmount = (int) ($body['data']['amount'] ?? 0);
                            if ($expectedAmountPaise !== null && ($paidAmount <= 0 || $paidAmount < $expectedAmountPaise)) {
                                return ['paid' => false, 'status' => 'AMOUNT_MISMATCH', 'amount_paise' => $paidAmount];
                            }

                            return ['paid' => true, 'status' => 'COMPLETED', 'amount_paise' => $paidAmount];
                        }
                    }
                } catch (\Throwable $e) {
                    // Ignore transient network errors during status poll
                }
            }

            $phonePeBase = $this->phonePeHosts($this->phonePeIsLive($creds))['pg'];
            $hermesEndpoint = "/pg/v1/status/{$merchantId}/{$transactionId}";
            $hermesChecksum = hash('sha256', $hermesEndpoint.$saltKey).'###'.$saltIndex;
            $hermesHeaders = [
                'Content-Type' => 'application/json',
                'Accept' => 'application/json',
                'X-VERIFY' => $hermesChecksum,
                'X-MERCHANT-ID' => $merchantId,
            ];
            if ($providerId !== '') {
                $hermesHeaders['X-PROVIDER-ID'] = $providerId;
            }
            try {
                $hermes = Http::withHeaders($hermesHeaders)->timeout(6)->get($phonePeBase.$hermesEndpoint);
                if ($hermes->successful()) {
                    $hermesBody = $hermes->json();
                    if (is_array($hermesBody) && $this->phonePeLooksPaid($hermesBody, $expectedAmountPaise)) {
                        $paidAmount = (int) ($hermesBody['data']['amount'] ?? 0);
                        if ($expectedAmountPaise !== null && ($paidAmount <= 0 || $paidAmount < $expectedAmountPaise)) {
                            return ['paid' => false, 'status' => 'AMOUNT_MISMATCH', 'amount_paise' => $paidAmount];
                        }

                        return ['paid' => true, 'status' => 'COMPLETED', 'amount_paise' => $paidAmount];
                    }
                }
            } catch (\Throwable $e) {
                // Ignore transient network errors during status poll
            }
        }

        return ['paid' => false, 'status' => 'PENDING', 'amount_paise' => 0];
    }

    /**
     * Check and verify order payment status with gateway provider.
     * SEC-04: Never mint or expose tracking_token from verifyStatus().
     *
     * @return array{paid: bool, status: string, method?: string, sale_id?: string|null}
     */
    public function verifyStatus(string $orderId): array
    {
        $order = DB::table('orders')->where('id', $orderId)->first();
        if (! $order) {
            return ['paid' => false, 'status' => 'not_found'];
        }

        $expectedPaise = $this->orderPayablePaise($order);
        $baseMeta = [
            'method' => (string) $order->payment_method,
            'number' => (string) $order->number,
            'total_paise' => (int) $order->total_paise,
            'gift_card_discount_paise' => max(0, (int) ($order->gift_card_discount_paise ?? 0)),
            'payable_total_paise' => $expectedPaise,
            'fulfillment' => (string) $order->fulfillment,
            'estimated_delivery_label' => $order->estimated_delivery_label ?? null,
            'estimated_delivery_date' => $order->estimated_delivery_date ?? null,
            'sale_id' => $order->sale_id,
        ];

        if ($order->payment_status === 'captured') {
            return array_merge($baseMeta, [
                'paid' => true,
                'status' => 'captured',
            ]);
        }

        if ($order->payment_status === 'failed' || in_array((string) $order->status, ['cancelled', 'rejected'], true)) {
            $lastPay = DB::table('payments')->where('order_id', $orderId)->orderByDesc('created_at')->first();

            return array_merge($baseMeta, [
                'paid' => false,
                'status' => 'failed',
                'failure_code' => $lastPay->failure_code ?? 'payment_failed',
                'failure_reason' => $lastPay->failure_reason ?? ($order->cancellation_reason ?? 'Payment was not completed.'),
            ]);
        }

        $payment = DB::table('payments')
            ->where('order_id', $orderId)
            ->orderByDesc('created_at')
            ->first();

        if (! $payment) {
            return array_merge($baseMeta, ['paid' => false, 'status' => (string) $order->payment_status]);
        }

        if ($payment->status === 'captured') {
            return array_merge($baseMeta, [
                'paid' => true,
                'status' => 'captured',
                'method' => (string) $payment->provider,
            ]);
        }

        if ($payment->status === 'failed') {
            return array_merge($baseMeta, [
                'paid' => false,
                'status' => 'failed',
                'method' => (string) $payment->provider,
                'failure_code' => $payment->failure_code ?? 'payment_failed',
                'failure_reason' => $payment->failure_reason ?? 'Payment failed at the bank or gateway.',
            ]);
        }

        // Expire stale unpaid awaiting_payment orders automatically
        if (
            (string) $order->status === 'awaiting_payment'
            && ! empty($order->payment_expires_at)
            && now()->greaterThan($order->payment_expires_at)
        ) {
            app(CancelUnpaidOrderAction::class)
                ->execute($orderId, 'Payment session expired', 'payment_expired', true);

            return array_merge($baseMeta, [
                'paid' => false,
                'status' => 'failed',
                'method' => (string) $payment->provider,
                'failure_code' => 'payment_expired',
                'failure_reason' => 'Your payment session timed out. Please try again from your cart.',
            ]);
        }

        // PhonePe Status Check API (Checks Mercury DQR first, then Hermes PG)
        if ($payment->provider === 'phonepe') {
            $creds = $this->resolveCredentials($payment->store_id, 'phonepe');
            if ($creds) {
                $merchantId = $creds['key_id'];
                $saltKey = $creds['key_secret'];
                $saltIndex = (string) ($creds['config']['salt_index'] ?? '1');
                $providerId = trim((string) (
                    $creds['config']['provider_id']
                    ?? ($creds['config']['x_provider_id']
                    ?? ($creds['config']['store_terminal_id'] ?? ''))
                ));

                $txnId = (string) ($payment->provider_reference ?: $this->phonePeRef('TXN'.$order->number.$order->id));

                // 1. Try Mercury DQR Status
                $mercuryEndpoint = "/v3/transaction/{$merchantId}/{$txnId}/status";
                $mercuryChecksum = hash('sha256', $mercuryEndpoint.$saltKey).'###'.$saltIndex;
                $mercuryHeaders = [
                    'Content-Type' => 'application/json',
                    'Accept' => 'application/json',
                    'X-VERIFY' => $mercuryChecksum,
                ];
                if (! empty($providerId)) {
                    $mercuryHeaders['X-PROVIDER-ID'] = $providerId;
                }

                foreach ($this->phonePeDqrBases($this->phonePeIsLive($creds)) as $mercuryBase) {
                    try {
                        $mRes = Http::withHeaders($mercuryHeaders)->timeout(6)->get("{$mercuryBase}{$mercuryEndpoint}");
                        if ($mRes->successful()) {
                            $mBody = $mRes->json();
                            if (is_array($mBody) && $this->phonePeLooksPaid($mBody, $expectedPaise)) {
                                $this->capture->captureFromProvider($payment->id);
                                $fresh = DB::table('orders')->where('id', $orderId)->first();

                                return array_merge($baseMeta, [
                                    'paid' => true,
                                    'status' => 'captured',
                                    'method' => 'phonepe',
                                    'sale_id' => $fresh->sale_id ?? null,
                                ]);
                            }
                            if (is_array($mBody) && $this->phonePeLooksFailed($mBody)) {
                                $reason = $this->phonePeFailure($mBody, $mRes->status());
                                app(CancelUnpaidOrderAction::class)
                                    ->execute($orderId, $reason, 'phonepe_failed', true);

                                return array_merge($baseMeta, [
                                    'paid' => false,
                                    'status' => 'failed',
                                    'method' => 'phonepe',
                                    'failure_code' => 'phonepe_failed',
                                    'failure_reason' => $reason,
                                ]);
                            }
                        }
                    } catch (\Throwable) {
                    }
                }

                // 2. Try Hermes PG Status
                $phonePeBase = $this->phonePeHosts($this->phonePeIsLive($creds))['pg'];
                $endpoint = "/pg/v1/status/{$merchantId}/{$txnId}";
                $checksum = hash('sha256', $endpoint.$saltKey).'###'.$saltIndex;

                try {
                    $statusHeaders = [
                        'Content-Type' => 'application/json',
                        'Accept' => 'application/json',
                        'X-VERIFY' => $checksum,
                        'X-MERCHANT-ID' => $merchantId,
                    ];
                    if ($providerId !== '') {
                        $statusHeaders['X-PROVIDER-ID'] = $providerId;
                    }
                    $response = Http::withHeaders($statusHeaders)->timeout(8)->get("{$phonePeBase}{$endpoint}");

                    if ($response->successful()) {
                        $resData = $response->json();
                        if (is_array($resData) && $this->phonePeLooksPaid($resData, $expectedPaise)) {
                            $this->capture->captureFromProvider($payment->id);
                            $fresh = DB::table('orders')->where('id', $orderId)->first();

                            return array_merge($baseMeta, [
                                'paid' => true,
                                'status' => 'captured',
                                'method' => 'phonepe',
                                'sale_id' => $fresh->sale_id ?? null,
                            ]);
                        }
                        if (is_array($resData) && $this->phonePeLooksFailed($resData)) {
                            $reason = $this->phonePeFailure($resData, $response->status());
                            app(CancelUnpaidOrderAction::class)
                                ->execute($orderId, $reason, 'phonepe_failed', true);

                            return array_merge($baseMeta, [
                                'paid' => false,
                                'status' => 'failed',
                                'method' => 'phonepe',
                                'failure_code' => 'phonepe_failed',
                                'failure_reason' => $reason,
                            ]);
                        }
                    }
                } catch (\Throwable $e) {
                    Log::warning('PhonePe Status Check API error', ['order_id' => $orderId, 'error' => $e->getMessage()]);
                }
            }
        } elseif (in_array($payment->provider, ['razorpay', 'stripe', 'paytm'], true)) {
            if ($this->providerPaymentCaptured($payment, $order)) {
                $this->capture->captureFromProvider($payment->id);
                $fresh = DB::table('orders')->where('id', $orderId)->first();

                return array_merge($baseMeta, [
                    'paid' => true,
                    'status' => 'captured',
                    'method' => (string) $payment->provider,
                    'sale_id' => $fresh->sale_id ?? null,
                ]);
            }
        }

        return array_merge($baseMeta, [
            'paid' => false,
            'status' => (string) $payment->status,
            'method' => (string) $payment->provider,
        ]);
    }

    /**
     * Initiate a full or partial refund for a captured online payment.
     * Real online gateways (Razorpay, Stripe, PhonePe) must succeed against the provider API;
     * failures return success=false rather than silently fabricating a refund reference.
     *
     * @return array{success: bool, mode: string, refund_reference: string, error: ?string}
     */
    public function refundPayment(Store $store, object $payment, int $amountPaise, string $reason = 'Order return refund'): array
    {
        $provider = strtolower((string) ($payment->provider ?? 'manual'));
        $providerRef = trim((string) ($payment->provider_reference ?? ''));
        $gatewayPaymentId = trim((string) ($payment->gateway_payment_id ?? ''));
        $providerPaymentId = trim((string) ($payment->provider_payment_id ?? ''));
        $meta = $this->decodePaymentMeta($payment);
        $hasMetaRef = is_array($meta) && (
            ! empty($meta['payment_intent'])
            || ! empty($meta['charge'])
            || ! empty($meta['gateway_payment_id'])
            || ! empty($meta['provider_payment_id'])
            || ! empty($meta['checkout_session_id'])
            || ! empty($meta['session_id'])
        );
        $hasGatewayRef = $providerRef !== '' || $gatewayPaymentId !== '' || $providerPaymentId !== '' || $hasMetaRef;
        $manualRef = 'RFND-'.strtoupper(Str::random(10));

        if ($amountPaise <= 0) {
            return ['success' => false, 'mode' => 'invalid', 'refund_reference' => '', 'error' => 'Invalid refund amount.'];
        }

        $refundTargetUrl = match ($provider) {
            'razorpay' => 'https://api.razorpay.com/v1/payments/refund',
            'stripe' => 'https://api.stripe.com/v1/refunds',
            'phonepe' => 'https://api-preprod.phonepe.com/apis/pg-sandbox/pg/v1/refund',
            default => null,
        };
        if ($this->shouldSkipRemoteHttpInTests($refundTargetUrl)) {
            return ['success' => true, 'mode' => 'manual_recorded', 'refund_reference' => $manualRef, 'error' => null];
        }

        if (! $hasGatewayRef || in_array($provider, ['manual', 'cash', 'cod', 'pay_at_store'], true)) {
            return ['success' => true, 'mode' => 'manual_recorded', 'refund_reference' => $manualRef, 'error' => null];
        }

        $creds = $this->resolveCredentials($store->id, $provider);
        if (! is_array($creds) || empty($creds['key_secret'])) {
            return [
                'success' => false,
                'mode' => 'gateway',
                'refund_reference' => '',
                'error' => ucfirst($provider).' credentials are not configured for this store. Configure gateway keys before issuing an online refund.',
            ];
        }

        try {
            $refundRef = $gatewayPaymentId !== ''
                ? $gatewayPaymentId
                : ($providerPaymentId !== '' ? $providerPaymentId : $providerRef);
            if ($provider === 'razorpay') {
                $res = Http::withBasicAuth((string) $creds['key_id'], (string) $creds['key_secret'])
                    ->timeout(8)
                    ->post("https://api.razorpay.com/v1/payments/{$refundRef}/refund", [
                        'amount' => $amountPaise,
                        'notes' => ['reason' => $reason],
                    ]);
                if ($res->successful()) {
                    return ['success' => true, 'mode' => 'gateway', 'refund_reference' => (string) ($res->json('id') ?: $manualRef), 'error' => null];
                }

                return ['success' => false, 'mode' => 'gateway', 'refund_reference' => '', 'error' => (string) ($res->json('error.description') ?? 'Razorpay refund failed.')];
            }

            if ($provider === 'stripe') {
                $target = $this->resolveStripeRefundTarget($payment, (string) $creds['key_secret']);
                if (! $target['ok']) {
                    return [
                        'success' => false,
                        'mode' => 'gateway',
                        'refund_reference' => '',
                        'error' => (string) ($target['error'] ?? 'Could not resolve Stripe PaymentIntent or Charge for refund.'),
                    ];
                }

                $payload = [
                    'amount' => $amountPaise,
                    $target['field'] => $target['id'],
                    'metadata[reason]' => $reason,
                ];
                $res = Http::asForm()->withToken((string) $creds['key_secret'])->timeout(8)->post('https://api.stripe.com/v1/refunds', $payload);
                if ($res->successful()) {
                    return ['success' => true, 'mode' => 'gateway', 'refund_reference' => (string) ($res->json('id') ?: $manualRef), 'error' => null];
                }

                return ['success' => false, 'mode' => 'gateway', 'refund_reference' => '', 'error' => (string) ($res->json('error.message') ?? 'Stripe refund failed.')];
            }

            if ($provider === 'phonepe') {
                $live = $this->phonePeIsLive($creds);
                $host = $this->phonePeHosts($live)['pg'] ?? 'https://api.phonepe.com/apis/hermes';
                $merchantTxnId = 'RFND'.strtoupper(Str::random(12));
                $bodyArr = [
                    'merchantId' => (string) $creds['key_id'],
                    'merchantUserId' => 'CUST-'.substr((string) ($payment->order_id ?? ''), 0, 8),
                    'originalTransactionId' => $providerRef ?: $refundRef,
                    'merchantTransactionId' => $merchantTxnId,
                    'amount' => $amountPaise,
                    'callbackUrl' => UrlResolver::webhookUrl('/api/v1/public/webhooks/phonepe'),
                ];
                $encoded = base64_encode((string) json_encode($bodyArr));
                $saltIdx = (string) ($creds['config']['salt_index'] ?? '1');
                $xVerify = hash('sha256', $encoded.'/pg/v1/refund'.(string) $creds['key_secret']).'###'.$saltIdx;
                $res = Http::withHeaders(['X-VERIFY' => $xVerify, 'Content-Type' => 'application/json'])
                    ->timeout(8)
                    ->post(rtrim($host, '/').'/pg/v1/refund', ['request' => $encoded]);
                if ($res->successful() && ! empty($res->json('success'))) {
                    return ['success' => true, 'mode' => 'gateway', 'refund_reference' => $merchantTxnId, 'error' => null];
                }

                return ['success' => false, 'mode' => 'gateway', 'refund_reference' => '', 'error' => (string) ($res->json('message') ?? 'PhonePe refund request was rejected.')];
            }
        } catch (\Throwable $e) {
            Log::warning('Gateway refund exception', ['provider' => $provider, 'error' => $e->getMessage()]);

            return ['success' => false, 'mode' => 'gateway', 'refund_reference' => '', 'error' => 'Gateway refund failed: '.$e->getMessage()];
        }

        return ['success' => false, 'mode' => 'gateway', 'refund_reference' => '', 'error' => "Automated refunds are not supported for gateway '{$provider}'."];
    }

    /**
     * @return array<string, mixed>|null
     */
    private function decodePaymentMeta(object $payment): ?array
    {
        if (! isset($payment->meta)) {
            return null;
        }
        if (is_array($payment->meta)) {
            return $payment->meta;
        }
        if (is_string($payment->meta) && trim($payment->meta) !== '') {
            $decoded = json_decode($payment->meta, true);

            return is_array($decoded) ? $decoded : null;
        }

        return null;
    }

    /**
     * Resolve a valid Stripe refund target (`payment_intent` pi_... or `charge` ch_.../py_...).
     * Never passes a Checkout Session (`cs_...`) ID straight to `/v1/refunds`; resolves it via
     * `GET /v1/checkout/sessions/{cs_id}` first.
     *
     * @return array{ok: bool, field?: 'payment_intent'|'charge', id?: string, error?: string}
     */
    private function resolveStripeRefundTarget(object $payment, string $secretKey): array
    {
        $candidates = [];
        foreach ([
            $payment->gateway_payment_id ?? null,
            $payment->provider_payment_id ?? null,
        ] as $val) {
            if (is_string($val) && trim($val) !== '') {
                $candidates[] = trim($val);
            }
        }

        $meta = $this->decodePaymentMeta($payment);
        if (is_array($meta)) {
            foreach (['payment_intent', 'charge', 'gateway_payment_id', 'provider_payment_id', 'checkout_session_id', 'session_id'] as $mk) {
                $mv = $meta[$mk] ?? null;
                if (is_string($mv) && trim($mv) !== '') {
                    $candidates[] = trim($mv);
                }
            }
        }

        $providerRef = trim((string) ($payment->provider_reference ?? ''));
        if ($providerRef !== '') {
            $candidates[] = $providerRef;
        }

        $candidates = array_values(array_unique($candidates));

        // 1. Direct PaymentIntent (pi_...)
        foreach ($candidates as $cand) {
            if (str_starts_with($cand, 'pi_')) {
                return ['ok' => true, 'field' => 'payment_intent', 'id' => $cand];
            }
        }

        // 2. Direct Charge (ch_... or py_...)
        foreach ($candidates as $cand) {
            if (str_starts_with($cand, 'ch_') || str_starts_with($cand, 'py_')) {
                return ['ok' => true, 'field' => 'charge', 'id' => $cand];
            }
        }

        // 3. Checkout Session (cs_...) -> resolve payment_intent/charge from Stripe API first
        foreach ($candidates as $cand) {
            if (! str_starts_with($cand, 'cs_')) {
                continue;
            }
            $sessionRes = Http::withToken($secretKey)
                ->timeout(8)
                ->get('https://api.stripe.com/v1/checkout/sessions/'.rawurlencode($cand));
            if (! $sessionRes->successful()) {
                return [
                    'ok' => false,
                    'error' => (string) ($sessionRes->json('error.message') ?? 'Could not retrieve Stripe Checkout Session for refund.'),
                ];
            }

            $pi = $sessionRes->json('payment_intent');
            $piId = is_string($pi) ? trim($pi) : (is_array($pi) && is_string($pi['id'] ?? null) ? trim($pi['id']) : '');
            if ($piId !== '' && str_starts_with($piId, 'pi_')) {
                if (! empty($payment->id) && Schema::hasColumn('payments', 'provider_payment_id')) {
                    DB::table('payments')->where('id', $payment->id)->update([
                        'provider_payment_id' => $piId,
                        'updated_at' => now(),
                    ]);
                }

                return ['ok' => true, 'field' => 'payment_intent', 'id' => $piId];
            }

            $ch = $sessionRes->json('charge');
            $chId = is_string($ch) ? trim($ch) : (is_array($ch) && is_string($ch['id'] ?? null) ? trim($ch['id']) : '');
            if ($chId !== '' && (str_starts_with($chId, 'ch_') || str_starts_with($chId, 'py_'))) {
                if (! empty($payment->id) && Schema::hasColumn('payments', 'provider_payment_id')) {
                    DB::table('payments')->where('id', $payment->id)->update([
                        'provider_payment_id' => $chId,
                        'updated_at' => now(),
                    ]);
                }

                return ['ok' => true, 'field' => 'charge', 'id' => $chId];
            }

            return [
                'ok' => false,
                'error' => 'Stripe Checkout Session did not include a refundable payment_intent or charge.',
            ];
        }

        return [
            'ok' => false,
            'error' => 'No valid Stripe PaymentIntent (pi_...) or Charge (ch_...) was found for this payment.',
        ];
    }

    /**
     * @param  array{key_id?: string, key_secret?: string, mode?: string, config?: array<string, mixed>}  $creds
     * @param  array<string, mixed>  $order
     * @param  array<string, mixed>  $customer
     * @return array{url: ?string, reference: ?string, error: ?string}
     */
    private function startRazorpay(array $creds, int $amountPaise, array $order, array $customer, string $returnUrl, string $currency = 'INR'): array
    {
        if ($this->shouldSkipRemoteHttpInTests('https://api.razorpay.com/v1/payment_links') || empty($creds['key_id']) || empty($creds['key_secret'])) {
            return ['url' => null, 'reference' => null, 'error' => empty($creds['key_secret']) ? 'Save the Razorpay key id and key secret.' : null];
        }
        $phone = substr(preg_replace('/\D/', '', (string) ($customer['customer_phone'] ?? $customer['phone'] ?? '')) ?? '', -10);
        $payload = [
            'amount' => $amountPaise,
            'currency' => strtoupper(trim($currency) ?: 'INR'),
            'accept_partial' => false,
            'description' => 'Order '.$order['number'],
            'notify' => ['sms' => false, 'email' => false],
            'reminder_enable' => false,
            'callback_url' => $returnUrl,
            'callback_method' => 'get',
            'notes' => ['order_id' => (string) $order['id']],
        ];
        if ($phone !== '') {
            $payload['customer'] = array_filter([
                'name' => (string) ($customer['customer_name'] ?? $customer['name'] ?? 'Customer'),
                'contact' => $phone,
                'email' => $customer['customer_email'] ?? $customer['email'] ?? null,
            ]);
        }
        try {
            $response = Http::withBasicAuth((string) $creds['key_id'], (string) $creds['key_secret'])
                ->timeout(8)
                ->post('https://api.razorpay.com/v1/payment_links', $payload);
            if ($response->successful() && is_string($response->json('short_url'))) {
                return ['url' => $response->json('short_url'), 'reference' => $response->json('id'), 'error' => null];
            }
            $message = (string) ($response->json('error.description') ?? 'Razorpay did not open a payment page.');

            return ['url' => null, 'reference' => null, 'error' => $message];
        } catch (\Throwable $e) {
            Log::warning('Razorpay payment link error', ['error' => $e->getMessage()]);

            return ['url' => null, 'reference' => null, 'error' => 'Razorpay could not be reached.'];
        }
    }

    /**
     * @param  array{key_id?: string, key_secret?: string, mode?: string, config?: array<string, mixed>}  $creds
     * @param  array<string, mixed>  $order
     * @param  array<string, mixed>  $customer
     * @return array{form: ?array{action: string, method: string, fields: array<string, string>}, reference: ?string, error: ?string}
     */
    private function startPaytm(array $creds, int $amountPaise, array $order, array $customer, string $returnUrl, string $currency = 'INR'): array
    {
        $live = ($creds['mode'] ?? 'test') === 'live';
        $host = $live ? 'https://securegw.paytm.in' : 'https://securegw-stage.paytm.in';
        if ($this->shouldSkipRemoteHttpInTests($host.'/theia/api/v1/initiateTransaction') || empty($creds['key_id']) || empty($creds['key_secret'])) {
            return ['form' => null, 'reference' => null, 'error' => empty($creds['key_secret']) ? 'Save the Paytm merchant id and merchant key.' : null];
        }
        $mid = (string) $creds['key_id'];
        $orderId = strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', 'PT'.$order['number'].$order['id']) ?? 'PT', 0, 40));
        $website = (string) ($creds['config']['website'] ?? ($live ? 'DEFAULT' : 'WEBSTAGING'));
        $body = [
            'requestType' => 'Payment',
            'mid' => $mid,
            'websiteName' => $website,
            'orderId' => $orderId,
            'callbackUrl' => UrlResolver::webhookUrl('/api/v1/public/webhooks/paytm'),
            'txnAmount' => [
                'value' => number_format($amountPaise / 100, 2, '.', ''),
                'currency' => strtoupper(trim($currency) ?: 'INR'),
            ],
            'userInfo' => [
                'custId' => 'CUST'.substr(preg_replace('/\D/', '', (string) ($customer['customer_phone'] ?? '10001')) ?? '10001', -10),
            ],
        ];
        $payload = [
            'body' => $body,
            'head' => ['signature' => PaytmChecksum::signBody($body, (string) $creds['key_secret'])],
        ];
        try {
            $response = Http::timeout(8)->post($host.'/theia/api/v1/initiateTransaction?mid='.rawurlencode($mid).'&orderId='.rawurlencode($orderId), $payload);
            $token = $response->json('body.txnToken');
            if ($response->successful() && is_string($token) && $token !== '') {
                Cache::put('paytm_return_'.$orderId, $returnUrl, now()->addHours(3));

                return [
                    'form' => [
                        'action' => $host.'/theia/api/v1/showPaymentPage?mid='.rawurlencode($mid).'&orderId='.rawurlencode($orderId),
                        'method' => 'POST',
                        'fields' => [
                            'mid' => $mid,
                            'orderId' => $orderId,
                            'txnToken' => $token,
                        ],
                    ],
                    'reference' => $orderId,
                    'error' => null,
                ];
            }
            $message = (string) ($response->json('body.resultInfo.resultMsg') ?? 'Paytm did not open a payment page.');

            return ['form' => null, 'reference' => null, 'error' => $message];
        } catch (\Throwable $e) {
            Log::warning('Paytm initiate error', ['error' => $e->getMessage()]);

            return ['form' => null, 'reference' => null, 'error' => 'Paytm could not be reached.'];
        }
    }

    /**
     * @return array{success: bool, provider: string, transaction_id: ?string, qr_string: ?string, vpa: ?string, payee_name: string, error?: string}|null
     */
    private function hostedPosCheckout(Store $store, int $amountPaise, string $orderRef, ?string $preferredProvider = null): ?array
    {
        if ($this->shouldSkipRemoteHttpInTests()) {
            return null;
        }
        $returnUrl = url('/');
        $currencyCode = $this->resolveStoreCurrency($store);
        $stubOrder = ['id' => (string) Str::uuid7(), 'number' => $orderRef, 'total_paise' => $amountPaise];
        $customer = ['customer_phone' => '9999999999', 'customer_name' => $store->name];
        $candidates = ['razorpay', 'stripe', 'paytm'];
        if ($preferredProvider !== null && in_array($preferredProvider, $candidates, true)) {
            $candidates = array_values(array_unique(array_merge([$preferredProvider], $candidates)));
        }
        foreach ($candidates as $provider) {
            if (! $this->gatewayActive($store->id, $provider)) {
                continue;
            }
            $creds = $this->resolveCredentials($store->id, $provider);
            if (! is_array($creds)) {
                continue;
            }
            if ($provider === 'razorpay') {
                $started = $this->startRazorpay($creds, $amountPaise, $stubOrder, $customer, $returnUrl, $currencyCode);
                if (is_string($started['url']) && $started['url'] !== '') {
                    return [
                        'success' => true,
                        'provider' => 'razorpay',
                        'transaction_id' => $started['reference'],
                        'qr_string' => $started['url'],
                        'vpa' => null,
                        'payee_name' => $store->name,
                    ];
                }
            }
            if ($provider === 'stripe' && ! empty($creds['key_secret']) && ! $this->shouldSkipRemoteHttpInTests('https://api.stripe.com/v1/checkout/sessions')) {
                try {
                    $response = Http::withToken((string) $creds['key_secret'])->asForm()->timeout(8)->post('https://api.stripe.com/v1/checkout/sessions', [
                        'success_url' => $returnUrl,
                        'cancel_url' => $returnUrl,
                        'mode' => 'payment',
                        'line_items' => [[
                            'price_data' => [
                                'currency' => strtolower($currencyCode),
                                'product_data' => ['name' => 'Counter '.$orderRef],
                                'unit_amount' => $amountPaise,
                            ],
                            'quantity' => 1,
                        ]],
                    ]);
                    $url = $response->json('url');
                    if (is_string($url) && $url !== '') {
                        return [
                            'success' => true,
                            'provider' => 'stripe',
                            'transaction_id' => $response->json('id'),
                            'qr_string' => $url,
                            'vpa' => null,
                            'payee_name' => $store->name,
                        ];
                    }
                } catch (\Throwable $e) {
                    Log::warning('Stripe POS session error', ['error' => $e->getMessage()]);
                }
            }
            if ($provider === 'paytm') {
                $started = $this->startPaytm($creds, $amountPaise, $stubOrder, $customer, $returnUrl, $currencyCode);
                if (is_array($started['form'])) {
                    return [
                        'success' => true,
                        'provider' => 'paytm',
                        'transaction_id' => $started['reference'],
                        'qr_string' => $started['form']['action'],
                        'vpa' => null,
                        'payee_name' => $store->name,
                    ];
                }
            }
        }

        return null;
    }

    private function gatewayActive(string $storeId, string $provider): bool
    {
        return DB::table('payment_gateways')
            ->where('store_id', $storeId)
            ->where('provider', $provider)
            ->where('status', 'active')
            ->exists();
    }

    private function providerPaymentCaptured(object $payment, object $order): bool
    {
        $reference = (string) ($payment->provider_reference ?? '');
        if ($reference === '') {
            return false;
        }
        $paymentId = isset($payment->id) ? (string) $payment->id : null;
        $expectedPaise = $this->orderPayablePaise($order);
        if ($payment->provider === 'razorpay') {
            return $this->razorpayLinkPaid((string) $payment->store_id, $reference, $expectedPaise, $paymentId);
        }
        if ($payment->provider === 'stripe') {
            return $this->stripeSessionPaid((string) $payment->store_id, $reference, $expectedPaise, $paymentId);
        }
        if ($payment->provider === 'paytm') {
            return $this->paytmOrderPaid((string) $payment->store_id, $reference, $expectedPaise);
        }

        return false;
    }

    /**
     * Online gateway payable amount after subtracting any Gift Card balance redeemed on the order.
     *
     * @param  object|array<string, mixed>  $order
     */
    private function orderPayablePaise(object|array $order): int
    {
        $total = is_array($order) ? (int) ($order['total_paise'] ?? 0) : (int) ($order->total_paise ?? 0);
        $gcDiscount = is_array($order)
            ? (int) ($order['gift_card_discount_paise'] ?? 0)
            : (int) ($order->gift_card_discount_paise ?? 0);

        return max(0, $total - max(0, $gcDiscount));
    }

    private function razorpayLinkPaid(string $storeId, string $linkId, ?int $amountPaise = null, ?string $paymentId = null): bool
    {
        $creds = $this->resolveCredentials($storeId, 'razorpay');
        if (! is_array($creds) || $linkId === '') {
            return false;
        }
        try {
            $response = Http::withBasicAuth((string) $creds['key_id'], (string) $creds['key_secret'])
                ->timeout(8)
                ->get('https://api.razorpay.com/v1/payment_links/'.$linkId);
            if (! $response->successful() || $response->json('status') !== 'paid') {
                return false;
            }
            if ($amountPaise !== null && (int) $response->json('amount') !== $amountPaise) {
                return false;
            }

            if ($paymentId !== null && Schema::hasColumn('payments', 'provider_payment_id')) {
                $payments = $response->json('payments');
                $rpPaymentId = '';
                if (is_array($payments)) {
                    foreach ($payments as $p) {
                        if (is_array($p) && ! empty($p['payment_id'])) {
                            $rpPaymentId = (string) $p['payment_id'];
                            if (($p['status'] ?? '') === 'captured') {
                                break;
                            }
                        }
                    }
                }
                if ($rpPaymentId === '' && is_string($response->json('payment_id'))) {
                    $rpPaymentId = (string) $response->json('payment_id');
                }
                if ($rpPaymentId !== '') {
                    DB::table('payments')->where('id', $paymentId)->update([
                        'provider_payment_id' => $rpPaymentId,
                        'updated_at' => now(),
                    ]);
                }
            }

            return true;
        } catch (\Throwable) {
            return false;
        }
    }

    private function stripeSessionPaid(string $storeId, string $sessionId, ?int $amountPaise = null, ?string $paymentId = null): bool
    {
        $creds = $this->resolveCredentials($storeId, 'stripe');
        if (! is_array($creds) || $sessionId === '' || empty($creds['key_secret'])) {
            return false;
        }
        try {
            $response = Http::withToken((string) $creds['key_secret'])
                ->timeout(8)
                ->get('https://api.stripe.com/v1/checkout/sessions/'.$sessionId);
            if (! $response->successful() || $response->json('payment_status') !== 'paid') {
                return false;
            }
            if ($amountPaise !== null && (int) $response->json('amount_total') !== $amountPaise) {
                return false;
            }

            if ($paymentId !== null && Schema::hasColumn('payments', 'provider_payment_id')) {
                $pi = $response->json('payment_intent');
                $piId = is_string($pi) ? $pi : (is_array($pi) && is_string($pi['id'] ?? null) ? $pi['id'] : '');
                if ($piId !== '') {
                    DB::table('payments')->where('id', $paymentId)->update([
                        'provider_payment_id' => $piId,
                        'updated_at' => now(),
                    ]);
                }
            }

            return true;
        } catch (\Throwable) {
            return false;
        }
    }

    private function paytmOrderPaid(string $storeId, string $orderId, ?int $amountPaise = null): bool
    {
        $creds = $this->resolveCredentials($storeId, 'paytm');
        if (! is_array($creds) || $orderId === '' || empty($creds['key_secret'])) {
            return false;
        }
        $live = ($creds['mode'] ?? 'test') === 'live';
        $host = $live ? 'https://securegw.paytm.in' : 'https://securegw-stage.paytm.in';
        $body = ['mid' => (string) $creds['key_id'], 'orderId' => $orderId];
        try {
            $response = Http::timeout(8)->post($host.'/v3/order/status', [
                'body' => $body,
                'head' => ['signature' => PaytmChecksum::signBody($body, (string) $creds['key_secret'])],
            ]);
            $status = (string) $response->json('body.resultInfo.resultStatus');
            if ($status !== 'TXN_SUCCESS') {
                return false;
            }
            if ($amountPaise !== null) {
                $rupees = (float) $response->json('body.txnAmount');
                if ((int) round($rupees * 100) !== $amountPaise) {
                    return false;
                }
            }

            return true;
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * Provider-native webhooks. Returns null when the body is the internal test format.
     *
     * @param  array<string, mixed>  $form
     * @return array{status: int, redirect?: string}|null
     */
    public function handleNativeWebhook(string $provider, string $raw, ?string $signature, array $form = []): ?array
    {
        if ($provider === 'phonepe' && isset($form['response']) && is_string($form['response'])) {
            return ['status' => $this->acceptPhonePeWebhook($form['response'], $signature) ? 200 : 400];
        }
        if ($provider === 'paytm' && isset($form['CHECKSUMHASH'], $form['ORDERID'])) {
            $paid = $this->acceptPaytmCallback($form);
            $redirect = Cache::get('paytm_return_'.(string) $form['ORDERID']);

            return [
                'status' => $paid ? 200 : 400,
                'redirect' => is_string($redirect) ? $redirect : null,
            ];
        }

        $payload = json_decode($raw, true);
        if (! is_array($payload) || isset($payload['event_id'])) {
            return null;
        }
        if ($provider === 'razorpay' && isset($payload['event'])) {
            return ['status' => $this->acceptRazorpayWebhook($raw, $signature, $payload) ? 200 : 400];
        }
        if ($provider === 'stripe' && isset($payload['type'])) {
            return ['status' => $this->acceptStripeWebhook($raw, $signature, $payload) ? 200 : 400];
        }
        if ($provider === 'phonepe' && isset($payload['response'])) {
            return ['status' => $this->acceptPhonePeWebhook((string) $payload['response'], $signature) ? 200 : 400];
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function acceptRazorpayWebhook(string $raw, ?string $signature, array $payload): bool
    {
        $linkEntity = $payload['payload']['payment_link']['entity'] ?? [];
        $payEntity = $payload['payload']['payment']['entity'] ?? [];
        $notes = $linkEntity['notes'] ?? $payEntity['notes'] ?? [];
        $orderId = is_array($notes) ? ($notes['order_id'] ?? null) : null;
        if (! is_string($orderId) || $orderId === '') {
            return false;
        }
        $payment = DB::table('payments')->where('order_id', $orderId)->where('provider', 'razorpay')->orderByDesc('created_at')->first();
        if (! $payment) {
            return false;
        }
        $creds = $this->resolveCredentials((string) $payment->store_id, 'razorpay');
        $secret = is_array($creds) ? (string) ($creds['config']['webhook_secret'] ?? $creds['key_secret'] ?? '') : '';
        if ($secret === '' || ! is_string($signature) || ! hash_equals(hash_hmac('sha256', $raw, $secret), $signature)) {
            return false;
        }
        $event = (string) ($payload['event'] ?? '');
        if (in_array($event, ['payment.failed', 'payment_link.cancelled', 'payment_link.expired'], true)) {
            $reason = (string) ($payEntity['error_description'] ?? $payEntity['error_reason'] ?? 'Razorpay payment failed or expired.');
            app(CancelUnpaidOrderAction::class)
                ->execute($orderId, $reason, $event, true);

            return true;
        }
        if (! in_array($event, ['payment_link.paid', 'payment.captured'], true)) {
            return true;
        }

        // SEC-16: Strict positive exact amount & currency validation before capture
        $order = DB::table('orders')->where('id', $orderId)->first();
        $store = Store::query()->find($payment->store_id);
        $expectedCurrency = $store ? $this->resolveStoreCurrency($store) : 'INR';
        $paidAmount = (int) ($payEntity['amount'] ?? $linkEntity['amount_paid'] ?? $linkEntity['amount'] ?? 0);
        $currency = strtoupper((string) ($payEntity['currency'] ?? $linkEntity['currency'] ?? $expectedCurrency));
        if (! $order || $paidAmount <= 0 || $paidAmount !== $this->orderPayablePaise($order) || $currency !== $expectedCurrency) {
            return false;
        }
        if (! empty($payEntity['id']) && Schema::hasColumn('payments', 'provider_payment_id')) {
            DB::table('payments')->where('id', $payment->id)->update(['provider_payment_id' => (string) $payEntity['id']]);
        }
        $eventId = (string) ($payload['id'] ?? $payEntity['id'] ?? $orderId.':'.$event);
        if (! $this->recordNativeWebhookReceipt('razorpay', $eventId, $payload)) {
            return true;
        }
        $this->capture->captureFromProvider((string) $payment->id);

        return true;
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function acceptStripeWebhook(string $raw, ?string $signature, array $payload): bool
    {
        $session = $payload['data']['object'] ?? [];
        $orderId = is_array($session) ? ($session['client_reference_id'] ?? null) : null;
        if (! is_string($orderId) || $orderId === '') {
            return false;
        }
        $payment = DB::table('payments')->where('order_id', $orderId)->where('provider', 'stripe')->orderByDesc('created_at')->first();
        if (! $payment) {
            return false;
        }
        $creds = $this->resolveCredentials((string) $payment->store_id, 'stripe');
        $secret = is_array($creds) ? (string) ($creds['config']['webhook_secret'] ?? '') : '';
        if ($secret === '' || ! $this->stripeSignatureValid($raw, $signature, $secret)) {
            return false;
        }
        $type = (string) ($payload['type'] ?? '');
        if (in_array($type, ['checkout.session.expired', 'checkout.session.async_payment_failed'], true)) {
            app(CancelUnpaidOrderAction::class)
                ->execute($orderId, 'Stripe checkout session expired or payment failed.', $type, true);

            return true;
        }
        if ($type === 'checkout.session.completed' && ($session['payment_status'] ?? '') === 'paid') {
            $order = DB::table('orders')->where('id', $orderId)->first();
            $store = Store::query()->find($payment->store_id);
            $expectedCurrency = strtolower($store ? $this->resolveStoreCurrency($store) : 'INR');
            $amountTotal = (int) ($session['amount_total'] ?? 0);
            $currency = strtolower((string) ($session['currency'] ?? $expectedCurrency));
            if (! $order || $amountTotal <= 0 || $amountTotal !== $this->orderPayablePaise($order) || $currency !== $expectedCurrency) {
                return false;
            }
            if (! empty($session['payment_intent']) && Schema::hasColumn('payments', 'provider_payment_id')) {
                DB::table('payments')->where('id', $payment->id)->update(['provider_payment_id' => (string) $session['payment_intent']]);
            }
            $eventId = (string) ($payload['id'] ?? $session['id'] ?? $orderId.':'.$type);
            if (! $this->recordNativeWebhookReceipt('stripe', $eventId, $payload)) {
                return true;
            }
            $this->capture->captureFromProvider((string) $payment->id);
        }

        return true;
    }

    private function stripeSignatureValid(string $raw, ?string $header, string $secret): bool
    {
        if (! is_string($header) || ! preg_match('/t=(\d+)/', $header, $tMatch)) {
            return false;
        }
        // Replay-attack protection: reject Stripe webhook timestamps older/newer than 5 minutes
        if (abs(time() - (int) $tMatch[1]) > 300) {
            return false;
        }
        if (! preg_match_all('/v1=([a-f0-9]+)/', $header, $vMatches) || empty($vMatches[1])) {
            return false;
        }
        $expected = hash_hmac('sha256', $tMatch[1].'.'.$raw, $secret);
        foreach ($vMatches[1] as $candidate) {
            if (hash_equals($expected, $candidate)) {
                return true;
            }
        }

        return false;
    }

    private function acceptPhonePeWebhook(string $encoded, ?string $signature): bool
    {
        $decoded = json_decode(base64_decode($encoded, true) ?: '', true);
        if (! is_array($decoded)) {
            return false;
        }
        $txnId = (string) ($decoded['data']['merchantTransactionId'] ?? $decoded['data']['transactionId'] ?? '');
        $payment = $txnId === '' ? null : DB::table('payments')->where('provider_reference', $txnId)->where('provider', 'phonepe')->first();
        if (! $payment) {
            return false;
        }
        $creds = $this->resolveCredentials((string) $payment->store_id, 'phonepe');
        if (! is_array($creds)) {
            return false;
        }
        $saltIndex = (string) ($creds['config']['salt_index'] ?? '1');
        $expected = hash('sha256', $encoded.(string) $creds['key_secret']).'###'.$saltIndex;
        if (! is_string($signature) || ! hash_equals($expected, $signature)) {
            // Security: strictly reject invalid/unsigned PhonePe webhooks instead of making unauthenticated outbound calls
            return false;
        }
        $code = strtoupper((string) ($decoded['code'] ?? ''));
        if ($this->phonePeLooksFailed($decoded)) {
            $reason = $this->phonePeFailure($decoded, 200);
            app(CancelUnpaidOrderAction::class)
                ->execute((string) $payment->order_id, $reason, strtolower($code ?: 'phonepe_failed'), true);

            return true;
        }
        if ($code === 'PAYMENT_SUCCESS' || $this->phonePeLooksPaid($decoded)) {
            $order = DB::table('orders')->where('id', $payment->order_id)->first();
            $amt = isset($decoded['data']['amount']) ? (int) $decoded['data']['amount'] : 0;
            if (! $order || $amt <= 0 || $amt !== $this->orderPayablePaise($order)) {
                return false;
            }
            if (! $this->recordNativeWebhookReceipt('phonepe', $txnId.':'.$code, $decoded)) {
                return true;
            }
            $this->capture->captureFromProvider((string) $payment->id);
        }

        return true;
    }

    /**
     * @param  array<string, mixed>  $form
     */
    private function acceptPaytmCallback(array $form): bool
    {
        $orderId = (string) ($form['ORDERID'] ?? '');
        $payment = DB::table('payments')->where('provider', 'paytm')->where('provider_reference', $orderId)->first();
        if (! $payment) {
            return false;
        }
        $creds = $this->resolveCredentials((string) $payment->store_id, 'paytm');
        if (! is_array($creds) || empty($creds['key_secret'])) {
            return false;
        }
        $checksum = (string) ($form['CHECKSUMHASH'] ?? '');
        if (! PaytmChecksum::verifyParams($form, (string) $creds['key_secret'], $checksum)) {
            return false;
        }
        $status = strtoupper((string) ($form['STATUS'] ?? ''));
        if ($status === 'TXN_FAILURE') {
            $reason = trim((string) ($form['RESPMSG'] ?? 'Paytm payment failed.'));
            app(CancelUnpaidOrderAction::class)
                ->execute((string) $payment->order_id, $reason, (string) ($form['RESPCODE'] ?? 'paytm_failed'), true);

            return true;
        }
        if ($status === 'TXN_SUCCESS') {
            $order = DB::table('orders')->where('id', $payment->order_id)->first();
            $store = Store::query()->find($payment->store_id);
            $expectedCurrency = $store ? $this->resolveStoreCurrency($store) : 'INR';
            $txnAmountPaise = isset($form['TXNAMOUNT']) ? (int) round(((float) $form['TXNAMOUNT']) * 100) : 0;
            $currency = strtoupper((string) ($form['CURRENCY'] ?? $expectedCurrency));
            if (! $order || $txnAmountPaise <= 0 || abs($txnAmountPaise - $this->orderPayablePaise($order)) > 1 || $currency !== $expectedCurrency) {
                return false;
            }
            $eventId = (string) ($form['TXNID'] ?? $orderId.':TXN_SUCCESS');
            if (! $this->recordNativeWebhookReceipt('paytm', $eventId, $form)) {
                return true;
            }
            $this->capture->captureFromProvider((string) $payment->id);
        }

        return true;
    }

    /**
     * SEC-16: Insert real schema columns into `webhook_receipts` and enforce unique (provider, provider_event_id) deduplication.
     * Returns true if this event is newly recorded, or false if it was already processed (duplicate).
     *
     * @param  array<string, mixed>  $payload
     */
    private function recordNativeWebhookReceipt(string $provider, string $eventId, array $payload = []): bool
    {
        if (! Schema::hasTable('webhook_receipts')) {
            return true;
        }
        $trimmedEventId = Str::limit($eventId, 160, '');
        $inserted = DB::table('webhook_receipts')->insertOrIgnore([
            'id' => (string) Str::uuid7(),
            'provider' => $provider,
            'provider_event_id' => $trimmedEventId,
            'signature_ok' => true,
            'payload' => json_encode($payload) ?: '{}',
            'processed_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $inserted > 0;
    }
}
