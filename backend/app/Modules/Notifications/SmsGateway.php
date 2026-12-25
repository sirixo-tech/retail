<?php

declare(strict_types=1);

namespace App\Modules\Notifications;

use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Plans\Support\Entitlement;
use App\Support\PhoneNumber;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Super Admin Platform Transactional SMS Gateway + Unified Firebase Phone Auth Config Resolver.
 *
 * Separation of responsibilities (CRIT-21 / D2):
 * - Super Admin Transactional SMS (`msg91`, `fast2sms`, `twilio`, `sns`, `log` in local/testing)
 *   powers Platform <-> Tenant/Admin OTPs & alerts and serves as fallback when a tenant has not
 *   configured its own SMS gateway.
 * - Firebase Phone Auth is strictly decoupled from `sms_providers`: its on/off toggle lives in
 *   `platform_settings` (`auth.firebase_phone_auth_enabled`) and its public Web SDK configuration
 *   is read directly from the unified `platform_push_settings` table shared with FCM Push Notifications
 *   (with non-destructive backwards-compatible fallback for legacy `sms_providers.firebase` rows).
 */
class SmsGateway
{
    /** @var list<string> */
    public const TRANSACTIONAL_PROVIDERS = ['msg91', 'fast2sms', 'twilio', 'sns', 'log'];

    /**
     * @return array<string, mixed>
     */
    public function providers(): array
    {
        $stored = PlatformConfig::all()['sms_providers'] ?? [];

        return is_array($stored) ? $stored : [];
    }

    /**
     * Returns the active transactional DLT/carrier SMS provider.
     * Never returns `firebase` — Firebase Phone Auth is managed separately under Authentication.
     *
     * @return array{key: string, config: array<string, mixed>}|null
     */
    public function active(): ?array
    {
        foreach ($this->providers() as $key => $config) {
            $providerKey = (string) $key;
            if (! in_array($providerKey, self::TRANSACTIONAL_PROVIDERS, true)) {
                continue;
            }
            if (! is_array($config)) {
                continue;
            }
            if (! empty($config['enabled']) && ! empty($config['active'])) {
                return ['key' => $providerKey, 'config' => $config];
            }
        }

        return null;
    }

    /**
     * True ONLY when an active transactional SMS carrier (`msg91`, `fast2sms`, `twilio`, `sns`
     * with required credentials, OR `log` in local/testing) is ready to dispatch server-side SMS.
     * Never returns true when only Firebase Phone Auth is enabled.
     */
    public function canSendArbitrary(): bool
    {
        $active = $this->active();
        if (! $active) {
            return false;
        }
        if ($active['key'] === 'firebase') {
            return false;
        }
        if ($active['key'] === 'log') {
            return app()->environment(['local', 'testing']);
        }

        return $this->credentialsReady($active['key'], $active['config']);
    }

    /**
     * @param  array<string, mixed>  $config
     */
    public function credentialsReady(string $key, array $config): bool
    {
        return match ($key) {
            'log' => true,
            'twilio' => $this->filled($config, 'account_sid', 'auth_token', 'from'),
            'msg91' => $this->filled($config, 'auth_key', 'sender_id', 'template_id'),
            'fast2sms' => $this->filled($config, 'api_key')
                && (strtolower(trim((string) ($config['route'] ?? 'q'))) !== 'dlt' || $this->filled($config, 'sender_id', 'template_id')),
            'sns' => $this->filled($config, 'access_key', 'secret', 'region'),
            'firebase' => $this->filled($config, 'api_key', 'auth_domain', 'project_id', 'app_id'),
            default => false,
        };
    }

    /**
     * Single source of truth for Firebase Web SDK configuration shared between
     * Push Notifications (FCM) and Firebase Phone Auth.
     *
     * Reads directly from `platform_push_settings` first, with non-destructive backwards-compatible
     * fallback to legacy `platform_config_store['sms_providers']['firebase']` if populated.
     *
     * @return array{
     *     api_key: string,
     *     auth_domain: string,
     *     project_id: string,
     *     app_id: string,
     *     messaging_sender_id: string,
     *     configured: bool,
     *     source: string
     * }
     */
    public function firebaseWebConfig(): array
    {
        $pushRow = null;
        try {
            if (Schema::hasTable('platform_push_settings')) {
                $pushRow = DB::table('platform_push_settings')->first([
                    'web_api_key',
                    'auth_domain',
                    'project_id',
                    'app_id',
                    'messaging_sender_id',
                ]);
            }
        } catch (\Throwable) {
            $pushRow = null;
        }

        $pushConfig = [
            'api_key' => trim((string) ($pushRow->web_api_key ?? '')),
            'auth_domain' => trim((string) ($pushRow->auth_domain ?? '')),
            'project_id' => trim((string) ($pushRow->project_id ?? '')),
            'app_id' => trim((string) ($pushRow->app_id ?? '')),
            'messaging_sender_id' => trim((string) ($pushRow->messaging_sender_id ?? '')),
        ];

        if ($this->credentialsReady('firebase', $pushConfig)) {
            return array_merge($pushConfig, [
                'configured' => true,
                'source' => 'platform_push_settings',
            ]);
        }

        // Non-destructive backwards-compatible fallback for pre-migration sms_providers.firebase rows
        $legacyRaw = is_array($this->providers()['firebase'] ?? null) ? $this->providers()['firebase'] : [];
        $legacyApiKey = trim((string) ($legacyRaw['api_key'] ?? ''));
        if (str_contains($legacyApiKey, '••')) {
            $legacyApiKey = '';
        }
        $legacyConfig = [
            'api_key' => $legacyApiKey,
            'auth_domain' => trim((string) ($legacyRaw['auth_domain'] ?? '')),
            'project_id' => trim((string) ($legacyRaw['project_id'] ?? '')),
            'app_id' => trim((string) ($legacyRaw['app_id'] ?? '')),
            'messaging_sender_id' => trim((string) ($legacyRaw['messaging_sender_id'] ?? '')),
        ];

        $merged = [
            'api_key' => $pushConfig['api_key'] !== '' ? $pushConfig['api_key'] : $legacyConfig['api_key'],
            'auth_domain' => $pushConfig['auth_domain'] !== '' ? $pushConfig['auth_domain'] : $legacyConfig['auth_domain'],
            'project_id' => $pushConfig['project_id'] !== '' ? $pushConfig['project_id'] : $legacyConfig['project_id'],
            'app_id' => $pushConfig['app_id'] !== '' ? $pushConfig['app_id'] : $legacyConfig['app_id'],
            'messaging_sender_id' => $pushConfig['messaging_sender_id'] !== '' ? $pushConfig['messaging_sender_id'] : $legacyConfig['messaging_sender_id'],
        ];

        $configured = $this->credentialsReady('firebase', $merged);
        $hasPushAny = $pushConfig['api_key'] !== '' || $pushConfig['project_id'] !== '' || $pushConfig['app_id'] !== '';
        $hasLegacyAny = $legacyConfig['api_key'] !== '' || $legacyConfig['project_id'] !== '' || $legacyConfig['app_id'] !== '';

        $source = 'none';
        if ($configured && $hasLegacyAny && ! $hasPushAny) {
            $source = 'legacy_sms_providers';
        } elseif ($hasPushAny) {
            $source = 'platform_push_settings';
        } elseif ($hasLegacyAny) {
            $source = 'legacy_sms_providers';
        }

        return array_merge($merged, [
            'configured' => $configured,
            'source' => $source,
        ]);
    }

    /**
     * Whether Firebase Phone Auth is enabled in Authentication settings AND has a complete
     * Firebase Web SDK configuration in `platform_push_settings` (or legacy fallback).
     */
    public function isFirebasePhoneAuthEnabled(): bool
    {
        $all = PlatformConfig::all();
        $authCfg = is_array($all['auth'] ?? null) ? $all['auth'] : [];

        if (array_key_exists('firebase_phone_auth_enabled', $authCfg)) {
            $toggleOn = (bool) $authCfg['firebase_phone_auth_enabled'];
        } else {
            // Backwards-compatible fallback if old deployment enabled sms_providers.firebase before migrating
            $legacyFb = is_array($all['sms_providers']['firebase'] ?? null) ? $all['sms_providers']['firebase'] : [];
            $toggleOn = ! empty($legacyFb['enabled']) && ! empty($legacyFb['active']);
        }

        if (! $toggleOn) {
            return false;
        }

        return $this->firebaseWebConfig()['configured'];
    }

    /**
     * Dispatch a server-side transactional SMS via the active Super Admin carrier.
     *
     * @param  array<string, mixed>  $options
     * @return array{status: string, detail: string}
     */
    public function send(?string $phone, string $message, ?string $tenantId = null, array $options = []): array
    {
        $resolvedTenantId = $tenantId ?: app(TenantContext::class)->id();
        if ($resolvedTenantId) {
            try {
                app(Entitlement::class)->assertSms($resolvedTenantId);
            } catch (\RuntimeException) {
                return ['status' => 'quota_exceeded', 'detail' => 'Monthly SMS limit reached for your subscription plan.'];
            }
        }

        $active = $this->active();
        if (! $active) {
            return ['status' => 'not_configured', 'detail' => 'No transactional SMS provider is active.'];
        }
        if ($active['key'] === 'log' && ! app()->environment(['local', 'testing'])) {
            return ['status' => 'not_configured', 'detail' => 'Local Sandbox SMS driver cannot send messages in production. Configure a transactional SMS carrier.'];
        }
        if (! $this->credentialsReady($active['key'], $active['config'])) {
            return ['status' => 'not_configured', 'detail' => 'The active SMS provider is missing required credentials.'];
        }

        $to = PhoneNumber::e164((string) $phone);
        if ($to === '') {
            return ['status' => 'failed', 'detail' => 'A valid mobile number is required.'];
        }

        try {
            return match ($active['key']) {
                'log' => $this->sendLog($to, $message),
                'twilio' => $this->sendTwilio($active['config'], $to, $message),
                'msg91' => $this->sendMsg91($active['config'], $to, $message, $options),
                'fast2sms' => $this->sendFast2Sms($active['config'], $to, $message, $options),
                'sns' => $this->sendSns($active['config'], $to, $message, $options),
                default => ['status' => 'not_configured', 'detail' => 'This provider cannot send transactional SMS.'],
            };
        } catch (\Throwable $e) {
            Log::warning('SMS send failed', ['provider' => $active['key'], 'error' => $e->getMessage()]);

            return ['status' => 'failed', 'detail' => 'The SMS provider rejected the message.'];
        }
    }

    /**
     * Dispatch an SMS for a tenant-scoped portal/workflow (tenant <-> customer / supplier / staff / driver):
     * 1) Tries the tenant's own SMS integration via TenantNotificationService first.
     * 2) Falls back to Super Admin platform transactional SMS when the tenant has not configured its own carrier.
     *
     * @param  array<string, mixed>  $options
     * @return array{status: string, detail: string, via: string}
     */
    public function sendForTenantOrPlatform(?string $tenantId, string $phone, string $message, array $options = []): array
    {
        $cleanTenantId = $tenantId !== null ? trim($tenantId) : '';
        if ($cleanTenantId !== '' && Str::isUuid($cleanTenantId)) {
            $tenantNotifier = app(TenantNotificationService::class);
            if (method_exists($tenantNotifier, 'sendTenantSmsOrFallback')) {
                /** @var array{status?: string, detail?: string, via?: string, source?: string} $delegated */
                $delegated = $tenantNotifier->sendTenantSmsOrFallback($cleanTenantId, $phone, $message, $options);

                return [
                    'status' => (string) ($delegated['status'] ?? 'failed'),
                    'detail' => (string) ($delegated['detail'] ?? ''),
                    'via' => (string) ($delegated['via'] ?? $delegated['source'] ?? 'none'),
                ];
            }

            if ($this->tenantHasConfiguredSms($cleanTenantId, isset($options['store_id']) ? (string) $options['store_id'] : null)) {
                $tenantResult = $tenantNotifier->sendSms($cleanTenantId, $phone, $message, $options);
                if (in_array($tenantResult['status'], ['sent', 'logged'], true)) {
                    return array_merge($tenantResult, ['via' => 'tenant']);
                }
                if ($tenantResult['status'] !== 'not_configured') {
                    if ($this->canSendArbitrary()) {
                        $platformResult = $this->send($phone, $message, $cleanTenantId, $options);

                        return array_merge($platformResult, ['via' => 'platform_fallback']);
                    }

                    return array_merge($tenantResult, ['via' => 'tenant']);
                }
            }
        }

        if ($this->canSendArbitrary()) {
            $platformResult = $this->send($phone, $message, $cleanTenantId !== '' ? $cleanTenantId : null, $options);

            return array_merge($platformResult, ['via' => 'platform']);
        }

        return [
            'status' => 'not_configured',
            'detail' => 'No transactional SMS gateway is configured. Configure an SMS carrier in Store Integrations or Super Admin SMS Settings.',
            'via' => 'none',
        ];
    }

    /**
     * True if either the tenant has an enabled SMS carrier OR the platform has an active transactional SMS carrier.
     */
    public function canSendForTenantOrPlatform(?string $tenantId, ?string $storeId = null): bool
    {
        $cleanTenantId = $tenantId !== null ? trim($tenantId) : '';
        if ($cleanTenantId !== '' && Str::isUuid($cleanTenantId) && $this->tenantHasConfiguredSms($cleanTenantId, $storeId)) {
            return true;
        }

        return $this->canSendArbitrary();
    }

    public function record(?string $tenantId, string $template, string $detail, ?string $phone = null, ?string $message = null, ?string $referenceId = null): string
    {
        $status = 'not_configured';
        $storedDetail = $detail;
        if ($phone && $message && $this->canSendArbitrary()) {
            $result = $this->send($phone, $message, $tenantId);
            $status = $result['status'] === 'firebase' ? 'not_configured' : $result['status'];
            if (! in_array($status, ['sent', 'logged'], true) && $result['detail'] !== '') {
                $storedDetail = $result['detail'];
            }
        }

        if ($tenantId) {
            DB::table('notification_logs')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'channel' => 'sms',
                'template' => $template,
                'status' => $status,
                'reference_id' => $referenceId,
                'detail' => mb_substr($storedDetail, 0, 240),
                'created_at' => now(),
            ]);
        }

        return $status;
    }

    /**
     * Public Firebase Web SDK payload for web storefront / console login flows.
     *
     * @return array<string, mixed>
     */
    public function publicFirebase(): array
    {
        if (! $this->isFirebasePhoneAuthEnabled()) {
            return ['active' => false];
        }

        $config = $this->firebaseWebConfig();

        return [
            'active' => true,
            'api_key' => $config['api_key'],
            'auth_domain' => $config['auth_domain'],
            'project_id' => $config['project_id'],
            'app_id' => $config['app_id'],
            'messaging_sender_id' => $config['messaging_sender_id'],
        ];
    }

    private function tenantHasConfiguredSms(string $tenantId, ?string $storeId = null): bool
    {
        try {
            $tenantNotifier = app(TenantNotificationService::class);
            if (method_exists($tenantNotifier, 'hasEnabledSms')) {
                return (bool) $tenantNotifier->hasEnabledSms($tenantId, $storeId);
            }

            $record = TenantIntegrationStore::get($tenantId, 'sms', $storeId);
            if ($record === []) {
                return false;
            }
            if (array_key_exists('enabled', $record) && ! (bool) $record['enabled']) {
                return false;
            }
            $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
            $secrets = TenantIntegrationStore::decryptSecrets($record);
            $provider = strtolower(trim((string) ($fields['provider'] ?? $fields['gateway'] ?? '')));
            if ($provider === '') {
                return false;
            }
            if ($provider === 'log') {
                return app()->environment(['local', 'testing']);
            }
            $secretKey = trim((string) ($secrets['api_key'] ?? $secrets['auth_key'] ?? $secrets['auth_token'] ?? ''));

            return $secretKey !== '';
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * @return array{status: string, detail: string}
     */
    private function sendLog(string $to, string $message): array
    {
        $maskedMessage = preg_replace('/\b\d{4,8}\b/', '******', $message) ?? $message;
        Log::info('SMS log provider', ['to' => $to, 'message' => $maskedMessage]);

        return ['status' => 'logged', 'detail' => 'Written to the application log. No SMS was sent.'];
    }

    /**
     * @param  array<string, mixed>  $config
     * @return array{status: string, detail: string}
     */
    private function sendTwilio(array $config, string $to, string $message): array
    {
        $sid = trim((string) $config['account_sid']);
        $response = Http::withBasicAuth($sid, trim((string) $config['auth_token']))
            ->asForm()
            ->timeout(12)
            ->post("https://api.twilio.com/2010-04-01/Accounts/{$sid}/Messages.json", [
                'From' => trim((string) $config['from']),
                'To' => $to,
                'Body' => $message,
            ]);
        if ($response->successful()) {
            return ['status' => 'sent', 'detail' => 'Twilio accepted the message.'];
        }

        $errMsg = trim((string) ($response->json('message') ?? ''));

        return [
            'status' => 'failed',
            'detail' => $errMsg !== '' ? "Twilio error: {$errMsg}" : 'Twilio returned HTTP '.$response->status().'.',
        ];
    }

    /**
     * @param  array<string, mixed>  $config
     * @param  array<string, mixed>  $options
     * @return array{status: string, detail: string}
     */
    private function sendMsg91(array $config, string $to, string $message, array $options = []): array
    {
        $mobile = ltrim($to, '+');
        $templateId = trim((string) ($options['dlt_template_id'] ?? $config['template_id'] ?? ''));
        $senderId = trim((string) ($config['sender_id'] ?? ''));
        $dltEntityId = trim((string) ($config['dlt_entity_id'] ?? ''));

        $payload = [
            'template_id' => $templateId,
            'short_url' => '0',
            'recipients' => [[
                'mobiles' => $mobile,
                'VAR1' => $message,
            ]],
        ];
        if ($senderId !== '') {
            $payload['sender'] = $senderId;
        }
        if ($dltEntityId !== '') {
            $payload['PE_ID'] = $dltEntityId;
            $payload['DLT_TE_ID'] = $templateId;
        }

        $response = Http::withHeaders([
            'authkey' => trim((string) $config['auth_key']),
            'accept' => 'application/json',
            'content-type' => 'application/json',
        ])
            ->timeout(12)
            ->post('https://control.msg91.com/api/v5/flow', $payload);

        if ($response->successful() && strtolower((string) $response->json('type', 'success')) !== 'error') {
            return ['status' => 'sent', 'detail' => 'MSG91 accepted the message.'];
        }

        $errMsg = trim((string) ($response->json('message') ?? ''));

        return [
            'status' => 'failed',
            'detail' => $errMsg !== '' ? "MSG91 error: {$errMsg}" : 'MSG91 returned HTTP '.$response->status().'.',
        ];
    }

    /**
     * @param  array<string, mixed>  $config
     * @param  array<string, mixed>  $options
     * @return array{status: string, detail: string}
     */
    private function sendFast2Sms(array $config, string $to, string $message, array $options = []): array
    {
        $route = strtolower(trim((string) ($config['route'] ?? 'q'))) ?: 'q';
        $numbers = PhoneNumber::digits($to);
        $senderId = trim((string) ($config['sender_id'] ?? ''));
        $templateId = trim((string) ($options['dlt_template_id'] ?? $config['template_id'] ?? ''));
        $dltEntityId = trim((string) ($config['dlt_entity_id'] ?? ''));

        $payload = [
            'route' => $route,
            'numbers' => $numbers,
            'flash' => '0',
        ];
        if ($route === 'dlt') {
            $payload['sender_id'] = $senderId;
            $payload['message'] = $templateId;
            $payload['variables_values'] = $message;
            if ($dltEntityId !== '') {
                $payload['entity_id'] = $dltEntityId;
            }
        } else {
            $payload['message'] = $message;
            if ($senderId !== '') {
                $payload['sender_id'] = $senderId;
            }
        }

        $response = Http::withHeaders([
            'authorization' => trim((string) $config['api_key']),
            'accept' => 'application/json',
        ])
            ->timeout(12)
            ->post('https://www.fast2sms.com/dev/bulkV2', $payload);

        if ($response->successful() && $response->json('return') !== false) {
            return ['status' => 'sent', 'detail' => 'Fast2SMS accepted the message.'];
        }

        $rawMsg = $response->json('message');
        $errMsg = is_array($rawMsg) ? implode('; ', array_map('strval', $rawMsg)) : trim((string) $rawMsg);

        return [
            'status' => 'failed',
            'detail' => $errMsg !== '' ? "Fast2SMS error: {$errMsg}" : 'Fast2SMS returned HTTP '.$response->status().'.',
        ];
    }

    /**
     * @param  array<string, mixed>  $config
     * @param  array<string, mixed>  $options
     * @return array{status: string, detail: string}
     */
    private function sendSns(array $config, string $to, string $message, array $options = []): array
    {
        $region = trim((string) $config['region']);
        $host = 'sns.'.$region.'.amazonaws.com';
        $amzDate = gmdate('Ymd\THis\Z');
        $date = gmdate('Ymd');
        $payload = [
            'Action' => 'Publish',
            'Message' => $message,
            'PhoneNumber' => $to,
            'Version' => '2010-03-31',
        ];

        $attrIdx = 1;
        $payload["MessageAttributes.entry.{$attrIdx}.Name"] = 'AWS.SNS.SMS.SMSType';
        $payload["MessageAttributes.entry.{$attrIdx}.Value.DataType"] = 'String';
        $payload["MessageAttributes.entry.{$attrIdx}.Value.StringValue"] = 'Transactional';
        $attrIdx++;

        $sender = trim((string) ($config['sender_id'] ?? ''));
        if ($sender !== '') {
            $payload["MessageAttributes.entry.{$attrIdx}.Name"] = 'AWS.SNS.SMS.SenderID';
            $payload["MessageAttributes.entry.{$attrIdx}.Value.DataType"] = 'String';
            $payload["MessageAttributes.entry.{$attrIdx}.Value.StringValue"] = $sender;
            $attrIdx++;
        }

        $entityId = trim((string) ($config['dlt_entity_id'] ?? ''));
        if ($entityId !== '') {
            $payload["MessageAttributes.entry.{$attrIdx}.Name"] = 'AWS.MM.SMS.EntityId';
            $payload["MessageAttributes.entry.{$attrIdx}.Value.DataType"] = 'String';
            $payload["MessageAttributes.entry.{$attrIdx}.Value.StringValue"] = $entityId;
            $attrIdx++;
        }

        $templateId = trim((string) ($options['dlt_template_id'] ?? $config['template_id'] ?? ''));
        if ($templateId !== '') {
            $payload["MessageAttributes.entry.{$attrIdx}.Name"] = 'AWS.MM.SMS.TemplateId';
            $payload["MessageAttributes.entry.{$attrIdx}.Value.DataType"] = 'String';
            $payload["MessageAttributes.entry.{$attrIdx}.Value.StringValue"] = $templateId;
        }

        ksort($payload);
        $body = http_build_query($payload, '', '&', PHP_QUERY_RFC3986);
        $payloadHash = hash('sha256', $body);
        $canonicalHeaders = "content-type:application/x-www-form-urlencoded\nhost:{$host}\nx-amz-date:{$amzDate}\n";
        $signedHeaders = 'content-type;host;x-amz-date';
        $canonical = "POST\n/\n\n{$canonicalHeaders}\n{$signedHeaders}\n{$payloadHash}";
        $scope = "{$date}/{$region}/sns/aws4_request";
        $stringToSign = "AWS4-HMAC-SHA256\n{$amzDate}\n{$scope}\n".hash('sha256', $canonical);
        $secret = trim((string) $config['secret']);
        $kDate = hash_hmac('sha256', $date, 'AWS4'.$secret, true);
        $kRegion = hash_hmac('sha256', $region, $kDate, true);
        $kService = hash_hmac('sha256', 'sns', $kRegion, true);
        $signing = hash_hmac('sha256', 'aws4_request', $kService, true);
        $signature = hash_hmac('sha256', $stringToSign, $signing);
        $key = trim((string) $config['access_key']);
        $authorization = "AWS4-HMAC-SHA256 Credential={$key}/{$scope}, SignedHeaders={$signedHeaders}, Signature={$signature}";

        $response = Http::withHeaders([
            'Content-Type' => 'application/x-www-form-urlencoded',
            'Host' => $host,
            'X-Amz-Date' => $amzDate,
            'Authorization' => $authorization,
        ])->withBody($body, 'application/x-www-form-urlencoded')->timeout(12)->post("https://{$host}/");

        if ($response->successful() && str_contains($response->body(), 'PublishResponse')) {
            return ['status' => 'sent', 'detail' => 'Amazon SNS accepted the message.'];
        }

        $xmlMsg = '';
        if (preg_match('/<Message>(.*?)<\/Message>/s', $response->body(), $m) === 1) {
            $xmlMsg = trim(strip_tags($m[1]));
        }

        return [
            'status' => 'failed',
            'detail' => $xmlMsg !== '' ? "Amazon SNS error: {$xmlMsg}" : 'Amazon SNS returned HTTP '.$response->status().'.',
        ];
    }

    /**
     * @param  array<string, mixed>  $config
     */
    private function filled(array $config, string ...$keys): bool
    {
        foreach ($keys as $key) {
            if (trim((string) ($config[$key] ?? '')) === '') {
                return false;
            }
        }

        return true;
    }
}
