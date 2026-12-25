<?php

namespace App\Modules\Notifications\Services;

use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Notifications\SmsGateway;
use App\Support\SafeHttpClient;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Unified outbound notification engine for ALL Tenant-owned communications:
 *   - Tenant <-> Supplier
 *   - Online Store <-> Customer
 *   - Tenant <-> Customer
 *   - Tenant Marketing Campaigns
 *
 * Direct `sendEmail`, `sendSms`, `sendWhatsApp`, `sendWhatsAppText`, and `sendWhatsAppDocument`
 * strictly resolve credentials from Tenant Integrations (`tenant_integrations`).
 *
 * `sendTenantSmsOrFallback` implements Tenant SMS ownership with graceful Super Admin
 * `SmsGateway` fallback when the tenant has not enabled their own SMS gateway.
 */
class TenantNotificationService
{
    /**
     * Check whether the tenant has an enabled, credential-ready SMS integration configured.
     */
    public function hasEnabledSms(string $tenantId, ?string $storeId = null): bool
    {
        $record = TenantIntegrationStore::get($tenantId, 'sms', $storeId);
        if (! $this->isRecordEnabled($record)) {
            return false;
        }

        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);
        $provider = $this->resolveSmsProvider($fields);
        if ($provider === '') {
            return false;
        }

        $apiKey = $this->resolveSmsApiKey($secrets);

        return match ($provider) {
            'log' => true,
            'msg91', 'fast2sms' => $apiKey !== '',
            'twilio' => $apiKey !== ''
                && trim((string) ($fields['account_sid'] ?? '')) !== ''
                && trim((string) ($fields['from_number'] ?? $fields['from'] ?? '')) !== '',
            'sns' => trim((string) ($fields['access_key'] ?? $secrets['access_key'] ?? '')) !== ''
                && trim((string) ($secrets['secret_access_key'] ?? $secrets['secret'] ?? $apiKey)) !== ''
                && trim((string) ($fields['region'] ?? 'ap-south-1')) !== '',
            'custom_http', 'webhook' => $apiKey !== ''
                && trim((string) ($fields['endpoint_url'] ?? $fields['custom_url'] ?? '')) !== '',
            default => false,
        };
    }

    /**
     * Route Tenant <-> Customer and Tenant <-> Supplier SMS:
     * 1. If the tenant has enabled their own SMS integration, send STRICTLY via Tenant's gateway.
     * 2. Otherwise, fall back cleanly to Super Admin `SmsGateway` (if configured & capable of arbitrary SMS).
     * 3. If neither can deliver, return explicit failure (`sent: false, error: 'sms.not_configured'`).
     *
     * @param  array{
     *     reference_id?: string,
     *     event_key?: string,
     *     store_id?: string,
     *     dlt_template_id?: string,
     *     is_otp?: bool,
     *     otp_code?: string,
     *     variables_values?: string
     * }  $options
     * @return array{
     *     sent: bool,
     *     status: string,
     *     detail: string,
     *     error: ?string,
     *     source: string,
     *     provider: string,
     *     provider_message_id: ?string
     * }
     */
    public function sendTenantSmsOrFallback(
        string $tenantId,
        string $phone,
        string $message,
        array $options = []
    ): array {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        $storeId = isset($options['store_id']) && trim((string) $options['store_id']) !== ''
            ? trim((string) $options['store_id'])
            : null;
        $eventKey = (string) ($options['event_key'] ?? 'tenant.sms');
        $referenceId = isset($options['reference_id']) ? (string) $options['reference_id'] : null;

        if (strlen($digits) < 10) {
            return [
                'sent' => false,
                'status' => 'failed',
                'detail' => 'Invalid recipient phone number.',
                'error' => 'sms.invalid_phone',
                'source' => 'none',
                'provider' => '',
                'provider_message_id' => null,
            ];
        }

        // Priority 1: Tenant's own enabled SMS gateway (strictly no silent fallback if tenant carrier fails)
        if ($this->hasEnabledSms($tenantId, $storeId)) {
            $res = $this->sendSms($tenantId, $phone, $message, $options);
            $sent = in_array($res['status'] ?? '', ['sent', 'logged'], true);

            return [
                'sent' => $sent,
                'status' => (string) ($res['status'] ?? 'failed'),
                'detail' => (string) ($res['detail'] ?? ''),
                'error' => $sent ? null : ($res['error'] ?? 'sms.failed'),
                'source' => 'tenant',
                'provider' => (string) ($res['provider'] ?? ''),
                'provider_message_id' => $res['provider_message_id'] ?? null,
            ];
        }

        // Priority 2: Super Admin platform SMS fallback (when tenant has not configured/enabled their own)
        $gateway = app(SmsGateway::class);
        if ($gateway->canSendArbitrary()) {
            $activeKey = (string) (($gateway->active()['key'] ?? 'platform'));
            $fallback = $gateway->send($phone, $message, $tenantId);
            $status = (string) ($fallback['status'] ?? 'failed');
            $detail = (string) ($fallback['detail'] ?? '');
            $sent = in_array($status, ['sent', 'logged'], true);
            $errorCode = $sent ? null : ($status === 'quota_exceeded' ? 'sms.quota_exceeded' : 'sms.failed');

            $this->log(
                $tenantId,
                'sms',
                $eventKey,
                $status,
                $referenceId,
                $detail !== '' ? $detail : "Platform SMS ({$activeKey}) -> {$digits}",
                [
                    'store_id' => $storeId,
                    'provider' => 'platform:'.$activeKey,
                    'recipient' => $digits,
                    'delivery_status' => $sent ? 'sent' : 'failed',
                    'error_code' => $errorCode,
                    'error_message' => $sent ? null : $detail,
                ]
            );

            return [
                'sent' => $sent,
                'status' => $status,
                'detail' => $detail,
                'error' => $errorCode,
                'source' => 'platform',
                'provider' => $activeKey,
                'provider_message_id' => null,
            ];
        }

        $detail = 'No active SMS gateway is configured. Configure your store SMS Gateway under Integrations → SMS, or ask Super Admin to activate a platform SMS provider.';
        $this->log(
            $tenantId,
            'sms',
            $eventKey,
            'not_configured',
            $referenceId,
            "No tenant or platform SMS gateway active ({$digits})",
            [
                'store_id' => $storeId,
                'provider' => null,
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'sms.not_configured',
                'error_message' => $detail,
            ]
        );

        return [
            'sent' => false,
            'status' => 'not_configured',
            'detail' => $detail,
            'error' => 'sms.not_configured',
            'source' => 'none',
            'provider' => '',
            'provider_message_id' => null,
        ];
    }

    /**
     * @param  array{
     *     from_name?: ?string,
     *     reply_to?: ?string,
     *     reference_id?: ?string,
     *     event_key?: string,
     *     store_id?: ?string,
     *     allow_disabled?: bool,
     *     ignore_suppression?: bool,
     *     attachment?: array{bytes: string, filename: string, mime?: string}
     * }  $options
     * @return array{status: string, sent: bool, detail: string, error: ?string, provider: string, provider_message_id: ?string}
     */
    public function sendEmail(
        string $tenantId,
        string $to,
        string $subject,
        string $html,
        array $options = []
    ): array {
        $to = trim($to);
        $eventKey = (string) ($options['event_key'] ?? 'tenant.email');
        $referenceId = isset($options['reference_id']) ? (string) $options['reference_id'] : null;
        $storeId = isset($options['store_id']) && trim((string) $options['store_id']) !== ''
            ? trim((string) $options['store_id'])
            : null;

        if ($to === '' || ! filter_var($to, FILTER_VALIDATE_EMAIL)) {
            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => 'Invalid recipient email address.',
                'error' => 'email.invalid_recipient',
                'provider' => 'smtp',
                'provider_message_id' => null,
            ];
        }

        if (empty($options['ignore_suppression']) && $this->isEmailSuppressed($tenantId, $to)) {
            $detail = "Recipient {$to} is on the tenant bounce suppression list.";
            $this->log($tenantId, 'email', $eventKey, 'suppressed', $referenceId, $detail, [
                'store_id' => $storeId,
                'provider' => 'smtp',
                'recipient' => strtolower($to),
                'delivery_status' => 'failed',
                'error_code' => 'email.suppressed',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'suppressed',
                'sent' => false,
                'detail' => $detail,
                'error' => 'email.suppressed',
                'provider' => 'smtp',
                'provider_message_id' => null,
            ];
        }

        $record = TenantIntegrationStore::get($tenantId, 'email', $storeId);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);
        $driver = strtolower(trim((string) ($fields['driver'] ?? $fields['provider'] ?? 'smtp'))) ?: 'smtp';

        if (empty($options['allow_disabled']) && ! $this->isRecordEnabled($record)) {
            $detail = 'Tenant Email integration is disabled or not configured. Enable it under Integrations → Email.';
            $this->log($tenantId, 'email', $eventKey, 'not_configured', $referenceId, "Tenant Email disabled/unconfigured ({$to})", [
                'store_id' => $storeId,
                'provider' => $driver,
                'recipient' => strtolower($to),
                'delivery_status' => 'failed',
                'error_code' => 'email.not_configured',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'not_configured',
                'sent' => false,
                'detail' => $detail,
                'error' => 'email.not_configured',
                'provider' => $driver,
                'provider_message_id' => null,
            ];
        }

        $host = trim((string) ($fields['host'] ?? ''));
        $fromEmail = trim((string) ($fields['from_email'] ?? $fields['from_address'] ?? ''));

        if ($host === '' || $fromEmail === '' || ! filter_var($fromEmail, FILTER_VALIDATE_EMAIL)) {
            $detail = 'Tenant Email integration is not configured. Configure SMTP host and From email under Integrations → Email.';
            $this->log($tenantId, 'email', $eventKey, 'not_configured', $referenceId, "Tenant Email integration not configured ({$to})", [
                'store_id' => $storeId,
                'provider' => $driver,
                'recipient' => strtolower($to),
                'delivery_status' => 'failed',
                'error_code' => 'email.not_configured',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'not_configured',
                'sent' => false,
                'detail' => $detail,
                'error' => 'email.not_configured',
                'provider' => $driver,
                'provider_message_id' => null,
            ];
        }

        $port = (int) ($fields['port'] ?? 587);
        $encryption = strtolower(trim((string) ($fields['encryption'] ?? 'tls')));
        $scheme = $encryption === 'ssl' ? 'smtps' : null;
        $fromName = trim((string) ($options['from_name'] ?? ($fields['from_name'] ?? 'Store')));
        $replyTo = trim((string) ($options['reply_to'] ?? ($fields['reply_to'] ?? '')));
        $password = trim((string) ($secrets['password'] ?? $secrets['api_key'] ?? ''));

        try {
            // In testing with array mailer, use array transport so Mail::fake() / Mail assertions work cleanly
            $isTestingArray = config('mail.default') === 'array' && app()->environment('testing');
            if ($isTestingArray) {
                $mailerName = 'array';
            } else {
                $mailerName = 'tenant_smtp';
                config([
                    'mail.mailers.tenant_smtp' => [
                        'transport' => 'smtp',
                        'host' => $host,
                        'port' => $port > 0 ? $port : 587,
                        'username' => ($fields['username'] ?? '') !== '' ? $fields['username'] : null,
                        'password' => $password !== '' ? $password : null,
                        'scheme' => $scheme,
                        'timeout' => 15,
                    ],
                ]);
                Mail::purge('tenant_smtp');
            }

            Mail::mailer($mailerName)->html($html, function ($message) use ($to, $subject, $fromEmail, $fromName, $replyTo, $options): void {
                $message->to($to)
                    ->from($fromEmail, $fromName !== '' ? $fromName : $fromEmail)
                    ->subject($subject);

                if ($replyTo !== '' && filter_var($replyTo, FILTER_VALIDATE_EMAIL)) {
                    $message->replyTo($replyTo);
                }

                if (! empty($options['attachment']['bytes']) && ! empty($options['attachment']['filename'])) {
                    $message->attachData(
                        (string) $options['attachment']['bytes'],
                        (string) $options['attachment']['filename'],
                        ['mime' => (string) ($options['attachment']['mime'] ?? 'application/pdf')]
                    );
                }
            });

            $this->log($tenantId, 'email', $eventKey, 'sent', $referenceId, "Delivered to {$to}", [
                'store_id' => $storeId,
                'provider' => $driver,
                'recipient' => strtolower($to),
                'delivery_status' => 'sent',
            ]);

            return [
                'status' => 'sent',
                'sent' => true,
                'detail' => "Email delivered to {$to}.",
                'error' => null,
                'provider' => $driver,
                'provider_message_id' => null,
            ];
        } catch (\Throwable $e) {
            Log::warning('Tenant email dispatch failed', [
                'tenant_id' => $tenantId,
                'to' => $to,
                'event' => $eventKey,
                'error' => $e->getMessage(),
            ]);
            $errMsg = 'Email delivery failed: '.$e->getMessage();
            $this->log($tenantId, 'email', $eventKey, 'failed', $referenceId, mb_substr($e->getMessage(), 0, 240), [
                'store_id' => $storeId,
                'provider' => $driver,
                'recipient' => strtolower($to),
                'delivery_status' => 'failed',
                'error_code' => 'email.failed',
                'error_message' => mb_substr($e->getMessage(), 0, 500),
            ]);

            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => $errMsg,
                'error' => 'email.failed',
                'provider' => $driver,
                'provider_message_id' => null,
            ];
        }
    }

    /**
     * @param  array{
     *     reference_id?: ?string,
     *     event_key?: string,
     *     store_id?: ?string,
     *     dlt_template_id?: ?string,
     *     is_otp?: bool,
     *     otp_code?: ?string,
     *     variables_values?: ?string,
     *     allow_disabled?: bool
     * }  $options
     * @return array{status: string, sent: bool, detail: string, error: ?string, provider: string, provider_message_id: ?string}
     */
    public function sendSms(
        string $tenantId,
        string $phone,
        string $message,
        array $options = []
    ): array {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        $eventKey = (string) ($options['event_key'] ?? 'tenant.sms');
        $referenceId = isset($options['reference_id']) ? (string) $options['reference_id'] : null;
        $storeId = isset($options['store_id']) && trim((string) $options['store_id']) !== ''
            ? trim((string) $options['store_id'])
            : null;

        if (strlen($digits) < 10) {
            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => 'Invalid recipient phone number.',
                'error' => 'sms.invalid_phone',
                'provider' => '',
                'provider_message_id' => null,
            ];
        }

        $record = TenantIntegrationStore::get($tenantId, 'sms', $storeId);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);

        $provider = $this->resolveSmsProvider($fields);
        $apiKey = $this->resolveSmsApiKey($secrets);
        $senderHeader = strtoupper(trim((string) ($fields['sender_header'] ?? $fields['sender_id'] ?? '')));
        $dltEntityId = trim((string) ($fields['dlt_entity_id'] ?? ''));
        $dltTemplateId = $this->resolveDltTemplateId($record, $fields, $eventKey, $options);

        if (empty($options['allow_disabled']) && ! $this->isRecordEnabled($record)) {
            $detail = 'Tenant SMS Gateway is disabled or not configured. Configure it under Integrations → SMS Gateway.';
            $this->log($tenantId, 'sms', $eventKey, 'not_configured', $referenceId, "Tenant SMS disabled/unconfigured ({$digits})", [
                'store_id' => $storeId,
                'provider' => $provider ?: null,
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'sms.not_configured',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'not_configured',
                'sent' => false,
                'detail' => $detail,
                'error' => 'sms.not_configured',
                'provider' => $provider,
                'provider_message_id' => null,
            ];
        }

        $isSns = $provider === 'sns';
        $awsAccessKey = trim((string) ($fields['access_key'] ?? $secrets['access_key'] ?? ''));
        $awsSecret = trim((string) ($secrets['secret_access_key'] ?? $secrets['secret'] ?? $apiKey));

        if ($provider === '' || ($provider !== 'log' && ! $isSns && $apiKey === '') || ($isSns && ($awsAccessKey === '' || $awsSecret === ''))) {
            $detail = 'Tenant SMS Gateway is not configured. Configure it under Integrations → SMS Gateway.';
            $this->log($tenantId, 'sms', $eventKey, 'not_configured', $referenceId, "Tenant SMS integration not configured ({$digits})", [
                'store_id' => $storeId,
                'provider' => $provider ?: null,
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'sms.not_configured',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'not_configured',
                'sent' => false,
                'detail' => $detail,
                'error' => 'sms.not_configured',
                'provider' => $provider,
                'provider_message_id' => null,
            ];
        }

        try {
            if ($provider === 'log') {
                $maskedMessage = preg_replace('/\b\d{4,8}\b/', '******', $message) ?? $message;
                Log::info('Tenant SMS [log]', [
                    'tenant_id' => $tenantId,
                    'to' => $digits,
                    'sender' => $senderHeader,
                    'dlt_entity_id' => $dltEntityId,
                    'dlt_template_id' => $dltTemplateId,
                    'message' => $maskedMessage,
                ]);
                $this->log($tenantId, 'sms', $eventKey, 'sent', $referenceId, "Logged SMS to {$digits}", [
                    'store_id' => $storeId,
                    'provider' => 'log',
                    'recipient' => $digits,
                    'delivery_status' => 'sent',
                ]);

                return [
                    'status' => 'sent',
                    'sent' => true,
                    'detail' => "SMS logged for {$digits}.",
                    'error' => null,
                    'provider' => 'log',
                    'provider_message_id' => null,
                ];
            }

            if ($provider === 'msg91') {
                $mobileWithCountry = strlen($digits) === 10 ? '91'.$digits : $digits;
                if ($dltTemplateId !== '') {
                    $res = Http::timeout(10)->withHeaders(['authkey' => $apiKey])
                        ->post('https://control.msg91.com/api/v5/flow', [
                            'template_id' => $dltTemplateId,
                            'short_url' => '0',
                            'sender' => $senderHeader !== '' ? $senderHeader : 'SELFXR',
                            'recipients' => [[
                                'mobiles' => $mobileWithCountry,
                                'VAR1' => (string) ($options['otp_code'] ?? $message),
                                'message' => $message,
                            ]],
                        ]);
                } else {
                    $res = Http::timeout(10)->withHeaders(['authkey' => $apiKey])
                        ->post('https://api.msg91.com/api/v2/sendsms', [
                            'sender' => $senderHeader !== '' ? $senderHeader : 'SELFXR',
                            'route' => '4',
                            'country' => '91',
                            'DLT_TE_ID' => '',
                            'sms' => [['message' => $message, 'to' => [substr($digits, -10)]]],
                        ]);
                }

                $ok = $res->successful() && strtolower((string) ($res->json('type') ?? '')) !== 'error';
                $msgId = trim((string) ($res->json('request_id') ?? '')) ?: null;
                $detail = $ok
                    ? "SMS sent via MSG91 to {$digits}."
                    : 'MSG91 returned HTTP '.$res->status().($res->json('message') ? ': '.(string) $res->json('message') : '');

                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "MSG91 sent to {$digits}" : $detail, [
                    'store_id' => $storeId,
                    'provider' => 'msg91',
                    'recipient' => $digits,
                    'provider_message_id' => $msgId,
                    'delivery_status' => $ok ? 'sent' : 'failed',
                    'error_code' => $ok ? null : 'sms.provider_error',
                    'error_message' => $ok ? null : $detail,
                ]);

                return [
                    'status' => $ok ? 'sent' : 'failed',
                    'sent' => $ok,
                    'detail' => $detail,
                    'error' => $ok ? null : 'sms.provider_error',
                    'provider' => 'msg91',
                    'provider_message_id' => $msgId,
                ];
            }

            if ($provider === 'fast2sms') {
                $useDlt = $dltTemplateId !== '';
                $payload = [
                    'route' => $useDlt ? 'dlt' : 'q',
                    'numbers' => substr($digits, -10),
                    'flash' => '0',
                ];
                if ($useDlt) {
                    $payload['sender_id'] = $senderHeader;
                    $payload['message'] = $dltTemplateId;
                    $payload['variables_values'] = (string) ($options['variables_values'] ?? $options['otp_code'] ?? $message);
                } else {
                    $payload['message'] = $message;
                    if ($senderHeader !== '') {
                        $payload['sender_id'] = $senderHeader;
                    }
                }
                if ($dltEntityId !== '') {
                    $payload['entity_id'] = $dltEntityId;
                }

                $res = Http::timeout(10)->withHeaders(['authorization' => $apiKey])
                    ->post('https://www.fast2sms.com/dev/bulkV2', $payload);
                $ok = $res->successful() && $res->json('return') !== false;
                $msgId = trim((string) ($res->json('request_id') ?? '')) ?: null;
                $detail = $ok ? "SMS sent via Fast2SMS to {$digits}." : 'Fast2SMS returned HTTP '.$res->status();

                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Fast2SMS sent to {$digits}" : $detail, [
                    'store_id' => $storeId,
                    'provider' => 'fast2sms',
                    'recipient' => $digits,
                    'provider_message_id' => $msgId,
                    'delivery_status' => $ok ? 'sent' : 'failed',
                    'error_code' => $ok ? null : 'sms.provider_error',
                    'error_message' => $ok ? null : $detail,
                ]);

                return [
                    'status' => $ok ? 'sent' : 'failed',
                    'sent' => $ok,
                    'detail' => $detail,
                    'error' => $ok ? null : 'sms.provider_error',
                    'provider' => 'fast2sms',
                    'provider_message_id' => $msgId,
                ];
            }

            if ($provider === 'twilio') {
                $sid = trim((string) ($fields['account_sid'] ?? ''));
                $from = trim((string) ($fields['from_number'] ?? $fields['from'] ?? ''));
                if ($sid === '' || $from === '') {
                    $detail = 'Twilio Account SID and From Number are required.';
                    $this->log($tenantId, 'sms', $eventKey, 'not_configured', $referenceId, $detail, [
                        'store_id' => $storeId,
                        'provider' => 'twilio',
                        'recipient' => $digits,
                        'delivery_status' => 'failed',
                        'error_code' => 'sms.not_configured',
                        'error_message' => $detail,
                    ]);

                    return [
                        'status' => 'not_configured',
                        'sent' => false,
                        'detail' => $detail,
                        'error' => 'sms.not_configured',
                        'provider' => 'twilio',
                        'provider_message_id' => null,
                    ];
                }

                $e164 = str_starts_with(trim($phone), '+')
                    ? '+'.$digits
                    : (strlen($digits) === 10 ? '+91'.$digits : '+'.$digits);
                $res = Http::timeout(10)->withBasicAuth($sid, $apiKey)->asForm()
                    ->post("https://api.twilio.com/2010-04-01/Accounts/{$sid}/Messages.json", [
                        'To' => $e164,
                        'From' => $from,
                        'Body' => $message,
                    ]);
                $ok = $res->successful();
                $msgId = trim((string) ($res->json('sid') ?? '')) ?: null;
                $detail = $ok ? "SMS sent via Twilio to {$e164}." : 'Twilio returned HTTP '.$res->status();

                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Twilio sent to {$e164}" : $detail, [
                    'store_id' => $storeId,
                    'provider' => 'twilio',
                    'recipient' => $e164,
                    'provider_message_id' => $msgId,
                    'delivery_status' => $ok ? 'sent' : 'failed',
                    'error_code' => $ok ? null : 'sms.provider_error',
                    'error_message' => $ok ? null : $detail,
                ]);

                return [
                    'status' => $ok ? 'sent' : 'failed',
                    'sent' => $ok,
                    'detail' => $detail,
                    'error' => $ok ? null : 'sms.provider_error',
                    'provider' => 'twilio',
                    'provider_message_id' => $msgId,
                ];
            }

            if ($provider === 'sns') {
                $region = trim((string) ($fields['region'] ?? 'ap-south-1')) ?: 'ap-south-1';
                $e164 = str_starts_with(trim($phone), '+')
                    ? '+'.$digits
                    : (strlen($digits) === 10 ? '+91'.$digits : '+'.$digits);
                $snsRes = $this->dispatchAwsSns($awsAccessKey, $awsSecret, $region, $senderHeader, $e164, $message);
                $ok = $snsRes['ok'];
                $msgId = $snsRes['message_id'];
                $detail = $snsRes['detail'];

                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Amazon SNS sent to {$e164}" : $detail, [
                    'store_id' => $storeId,
                    'provider' => 'sns',
                    'recipient' => $e164,
                    'provider_message_id' => $msgId,
                    'delivery_status' => $ok ? 'sent' : 'failed',
                    'error_code' => $ok ? null : 'sms.provider_error',
                    'error_message' => $ok ? null : $detail,
                ]);

                return [
                    'status' => $ok ? 'sent' : 'failed',
                    'sent' => $ok,
                    'detail' => $detail,
                    'error' => $ok ? null : 'sms.provider_error',
                    'provider' => 'sns',
                    'provider_message_id' => $msgId,
                ];
            }

            if ($provider === 'custom_http' || $provider === 'webhook') {
                $endpoint = trim((string) ($fields['endpoint_url'] ?? $fields['custom_url'] ?? ''));
                if ($endpoint === '' || ! filter_var($endpoint, FILTER_VALIDATE_URL)) {
                    $detail = 'Custom HTTP SMS endpoint URL is required.';
                    $this->log($tenantId, 'sms', $eventKey, 'not_configured', $referenceId, $detail, [
                        'store_id' => $storeId,
                        'provider' => $provider,
                        'recipient' => $digits,
                        'delivery_status' => 'failed',
                        'error_code' => 'sms.not_configured',
                        'error_message' => $detail,
                    ]);

                    return [
                        'status' => 'not_configured',
                        'sent' => false,
                        'detail' => $detail,
                        'error' => 'sms.not_configured',
                        'provider' => $provider,
                        'provider_message_id' => null,
                    ];
                }

                $res = SafeHttpClient::client($endpoint, 10)
                    ->withHeaders(['Authorization' => 'Bearer '.$apiKey])
                    ->post($endpoint, [
                        'to' => $digits,
                        'message' => $message,
                        'sender_id' => $senderHeader,
                        'sender_header' => $senderHeader,
                        'dlt_entity_id' => $dltEntityId,
                        'dlt_template_id' => $dltTemplateId,
                    ]);
                $ok = $res->successful();
                $msgId = trim((string) ($res->json('message_id') ?? $res->json('id') ?? '')) ?: null;
                $detail = $ok ? "SMS sent to {$digits}." : 'SMS gateway returned HTTP '.$res->status();

                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Custom HTTP sent to {$digits}" : $detail, [
                    'store_id' => $storeId,
                    'provider' => $provider,
                    'recipient' => $digits,
                    'provider_message_id' => $msgId,
                    'delivery_status' => $ok ? 'sent' : 'failed',
                    'error_code' => $ok ? null : 'sms.provider_error',
                    'error_message' => $ok ? null : $detail,
                ]);

                return [
                    'status' => $ok ? 'sent' : 'failed',
                    'sent' => $ok,
                    'detail' => $detail,
                    'error' => $ok ? null : 'sms.provider_error',
                    'provider' => $provider,
                    'provider_message_id' => $msgId,
                ];
            }

            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => "Unsupported SMS provider: {$provider}.",
                'error' => 'sms.unsupported_provider',
                'provider' => $provider,
                'provider_message_id' => null,
            ];
        } catch (\Throwable $e) {
            $detail = 'SMS dispatch failed: '.$e->getMessage();
            $this->log($tenantId, 'sms', $eventKey, 'failed', $referenceId, mb_substr($e->getMessage(), 0, 240), [
                'store_id' => $storeId,
                'provider' => $provider,
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'sms.failed',
                'error_message' => mb_substr($e->getMessage(), 0, 500),
            ]);

            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => $detail,
                'error' => 'sms.failed',
                'provider' => $provider,
                'provider_message_id' => null,
            ];
        }
    }

    /**
     * Alias for `sendWhatsAppText` to prevent method-name mismatches across controllers and listeners.
     *
     * @param  array{reference_id?: ?string, event_key?: string, store_id?: ?string, allow_disabled?: bool}  $options
     * @return array{status: string, sent: bool, detail: string, error: ?string, provider: string, provider_message_id: ?string}
     */
    public function sendWhatsApp(
        string $tenantId,
        string $phone,
        string $message,
        array $options = []
    ): array {
        return $this->sendWhatsAppText($tenantId, $phone, $message, $options);
    }

    /**
     * @param  array{reference_id?: ?string, event_key?: string, store_id?: ?string, allow_disabled?: bool}  $options
     * @return array{status: string, sent: bool, detail: string, error: ?string, provider: string, provider_message_id: ?string}
     */
    public function sendWhatsAppText(
        string $tenantId,
        string $phone,
        string $message,
        array $options = []
    ): array {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        $eventKey = (string) ($options['event_key'] ?? 'tenant.whatsapp');
        $referenceId = isset($options['reference_id']) ? (string) $options['reference_id'] : null;
        $storeId = isset($options['store_id']) && trim((string) $options['store_id']) !== ''
            ? trim((string) $options['store_id'])
            : null;

        if (strlen($digits) < 10) {
            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => 'Invalid recipient WhatsApp number.',
                'error' => 'whatsapp.invalid_phone',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => null,
            ];
        }
        if (strlen($digits) === 10) {
            $digits = '91'.$digits;
        }

        $record = TenantIntegrationStore::get($tenantId, 'whatsapp', $storeId);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);

        if (empty($options['allow_disabled']) && ! $this->isRecordEnabled($record)) {
            $detail = 'Tenant WhatsApp Business integration is disabled or not configured. Enable it under Integrations → WhatsApp Business.';
            $this->log($tenantId, 'whatsapp', $eventKey, 'not_configured', $referenceId, "Tenant WhatsApp disabled/unconfigured ({$digits})", [
                'store_id' => $storeId,
                'provider' => 'whatsapp_cloud',
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'whatsapp.not_configured',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'not_configured',
                'sent' => false,
                'detail' => $detail,
                'error' => 'whatsapp.not_configured',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => null,
            ];
        }

        $phoneNumberId = trim((string) ($fields['phone_number_id'] ?? ''));
        $accessToken = trim((string) ($secrets['access_token'] ?? ''));
        $version = trim((string) ($fields['api_version'] ?? 'v21.0')) ?: 'v21.0';

        if ($phoneNumberId === '' || $accessToken === '') {
            $detail = 'Tenant WhatsApp Business integration is not configured. Configure it under Integrations → WhatsApp Business.';
            $this->log($tenantId, 'whatsapp', $eventKey, 'not_configured', $referenceId, "Tenant WhatsApp integration not configured ({$digits})", [
                'store_id' => $storeId,
                'provider' => 'whatsapp_cloud',
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'whatsapp.not_configured',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'not_configured',
                'sent' => false,
                'detail' => $detail,
                'error' => 'whatsapp.not_configured',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => null,
            ];
        }

        try {
            $res = Http::timeout(12)
                ->withToken($accessToken)
                ->post("https://graph.facebook.com/{$version}/{$phoneNumberId}/messages", [
                    'messaging_product' => 'whatsapp',
                    'to' => $digits,
                    'type' => 'text',
                    'text' => ['preview_url' => true, 'body' => $message],
                ]);

            $ok = $res->successful();
            $providerMessageId = trim((string) ($res->json('messages.0.id') ?? '')) ?: null;
            $metaError = trim((string) ($res->json('error.message') ?? ''));
            $detail = $ok
                ? "WhatsApp sent to {$digits}."
                : 'WhatsApp Cloud API returned HTTP '.$res->status().($metaError !== '' ? ': '.$metaError : '');

            $this->log($tenantId, 'whatsapp', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Sent to {$digits}" : $detail, [
                'store_id' => $storeId,
                'provider' => 'whatsapp_cloud',
                'recipient' => $digits,
                'provider_message_id' => $providerMessageId,
                'delivery_status' => $ok ? 'sent' : 'failed',
                'error_code' => $ok ? null : (string) ($res->json('error.code') ?? 'whatsapp.provider_error'),
                'error_message' => $ok ? null : $detail,
            ]);

            return [
                'status' => $ok ? 'sent' : 'failed',
                'sent' => $ok,
                'detail' => $detail,
                'error' => $ok ? null : 'whatsapp.provider_error',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => $providerMessageId,
            ];
        } catch (\Throwable $e) {
            $detail = 'WhatsApp dispatch failed: '.$e->getMessage();
            $this->log($tenantId, 'whatsapp', $eventKey, 'failed', $referenceId, mb_substr($e->getMessage(), 0, 240), [
                'store_id' => $storeId,
                'provider' => 'whatsapp_cloud',
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'whatsapp.failed',
                'error_message' => mb_substr($e->getMessage(), 0, 500),
            ]);

            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => $detail,
                'error' => 'whatsapp.failed',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => null,
            ];
        }
    }

    /**
     * Upload a PDF to Meta WhatsApp Cloud Media API and send as a document message.
     *
     * @param  array{reference_id?: ?string, event_key?: string, store_id?: ?string, allow_disabled?: bool}  $options
     * @return array{status: string, sent: bool, detail: string, error: ?string, provider: string, provider_message_id: ?string}
     */
    public function sendWhatsAppDocument(
        string $tenantId,
        string $phone,
        string $pdfBytes,
        string $filename,
        string $caption = '',
        array $options = []
    ): array {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        $eventKey = (string) ($options['event_key'] ?? 'tenant.whatsapp_document');
        $referenceId = isset($options['reference_id']) ? (string) $options['reference_id'] : null;
        $storeId = isset($options['store_id']) && trim((string) $options['store_id']) !== ''
            ? trim((string) $options['store_id'])
            : null;

        if (strlen($digits) < 10) {
            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => 'Invalid recipient WhatsApp number.',
                'error' => 'whatsapp.invalid_phone',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => null,
            ];
        }
        if (strlen($digits) === 10) {
            $digits = '91'.$digits;
        }

        $record = TenantIntegrationStore::get($tenantId, 'whatsapp', $storeId);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);

        if (empty($options['allow_disabled']) && ! $this->isRecordEnabled($record)) {
            $detail = 'Tenant WhatsApp Business integration is disabled or not configured.';
            $this->log($tenantId, 'whatsapp', $eventKey, 'not_configured', $referenceId, "Tenant WhatsApp disabled for PDF ({$digits})", [
                'store_id' => $storeId,
                'provider' => 'whatsapp_cloud',
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'whatsapp.not_configured',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'not_configured',
                'sent' => false,
                'detail' => $detail,
                'error' => 'whatsapp.not_configured',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => null,
            ];
        }

        $phoneNumberId = trim((string) ($fields['phone_number_id'] ?? ''));
        $accessToken = trim((string) ($secrets['access_token'] ?? ''));
        $version = trim((string) ($fields['api_version'] ?? 'v21.0')) ?: 'v21.0';

        if ($phoneNumberId === '' || $accessToken === '') {
            $detail = 'Tenant WhatsApp Business integration is not configured.';
            $this->log($tenantId, 'whatsapp', $eventKey, 'not_configured', $referenceId, "Tenant WhatsApp not configured for PDF ({$digits})", [
                'store_id' => $storeId,
                'provider' => 'whatsapp_cloud',
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'whatsapp.not_configured',
                'error_message' => $detail,
            ]);

            return [
                'status' => 'not_configured',
                'sent' => false,
                'detail' => $detail,
                'error' => 'whatsapp.not_configured',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => null,
            ];
        }

        try {
            $upload = Http::timeout(20)
                ->withToken($accessToken)
                ->attach('file', $pdfBytes, $filename, ['Content-Type' => 'application/pdf'])
                ->post("https://graph.facebook.com/{$version}/{$phoneNumberId}/media", [
                    'messaging_product' => 'whatsapp',
                    'type' => 'application/pdf',
                ]);

            if (! $upload->successful() || ! $upload->json('id')) {
                $detail = 'WhatsApp media upload failed (HTTP '.$upload->status().').';
                $this->log($tenantId, 'whatsapp', $eventKey, 'failed', $referenceId, $detail, [
                    'store_id' => $storeId,
                    'provider' => 'whatsapp_cloud',
                    'recipient' => $digits,
                    'delivery_status' => 'failed',
                    'error_code' => 'whatsapp.media_upload_failed',
                    'error_message' => $detail,
                ]);

                return [
                    'status' => 'failed',
                    'sent' => false,
                    'detail' => $detail,
                    'error' => 'whatsapp.media_upload_failed',
                    'provider' => 'whatsapp_cloud',
                    'provider_message_id' => null,
                ];
            }

            $mediaId = (string) $upload->json('id');

            $send = Http::timeout(12)
                ->withToken($accessToken)
                ->post("https://graph.facebook.com/{$version}/{$phoneNumberId}/messages", [
                    'messaging_product' => 'whatsapp',
                    'to' => $digits,
                    'type' => 'document',
                    'document' => [
                        'id' => $mediaId,
                        'filename' => $filename,
                        'caption' => $caption,
                    ],
                ]);

            $ok = $send->successful();
            $providerMessageId = trim((string) ($send->json('messages.0.id') ?? '')) ?: null;
            $detail = $ok ? "PDF sent on WhatsApp to {$digits}." : 'WhatsApp document send failed (HTTP '.$send->status().').';

            $this->log($tenantId, 'whatsapp', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "PDF {$filename} sent to {$digits}" : $detail, [
                'store_id' => $storeId,
                'provider' => 'whatsapp_cloud',
                'recipient' => $digits,
                'provider_message_id' => $providerMessageId,
                'delivery_status' => $ok ? 'sent' : 'failed',
                'error_code' => $ok ? null : 'whatsapp.provider_error',
                'error_message' => $ok ? null : $detail,
            ]);

            return [
                'status' => $ok ? 'sent' : 'failed',
                'sent' => $ok,
                'detail' => $detail,
                'error' => $ok ? null : 'whatsapp.provider_error',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => $providerMessageId,
            ];
        } catch (\Throwable $e) {
            $detail = 'WhatsApp document dispatch failed: '.$e->getMessage();
            $this->log($tenantId, 'whatsapp', $eventKey, 'failed', $referenceId, mb_substr($e->getMessage(), 0, 240), [
                'store_id' => $storeId,
                'provider' => 'whatsapp_cloud',
                'recipient' => $digits,
                'delivery_status' => 'failed',
                'error_code' => 'whatsapp.failed',
                'error_message' => mb_substr($e->getMessage(), 0, 500),
            ]);

            return [
                'status' => 'failed',
                'sent' => false,
                'detail' => $detail,
                'error' => 'whatsapp.failed',
                'provider' => 'whatsapp_cloud',
                'provider_message_id' => null,
            ];
        }
    }

    /**
     * Record an in-platform notification visible in the console notification bell.
     */
    public function notifyInPlatform(
        string $tenantId,
        ?string $userId,
        string $type,
        string $title,
        string $body,
        ?string $actionUrl = null
    ): void {
        try {
            if (Schema::hasTable('notifications')) {
                $notifiableId = $userId;
                if (! $notifiableId && Schema::hasTable('staff_profiles')) {
                    $notifiableId = DB::table('staff_profiles')
                        ->where('tenant_id', $tenantId)
                        ->where('status', 'active')
                        ->orderBy('created_at')
                        ->value('user_id');
                }
                if ($notifiableId) {
                    DB::table('notifications')->insert([
                        'id' => (string) Str::uuid(),
                        'type' => $type,
                        'notifiable_type' => 'App\\Modules\\Identity\\Models\\User',
                        'notifiable_id' => (string) $notifiableId,
                        'data' => json_encode([
                            'tenant_id' => $tenantId,
                            'title' => $title,
                            'body' => $body,
                            'action_url' => $actionUrl,
                        ]),
                        'read_at' => null,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }
        } catch (\Throwable $e) {
            Log::warning('In-platform notification insert failed', ['error' => $e->getMessage()]);
        }
    }

    /**
     * @param  array<string, mixed>  $record
     */
    private function isRecordEnabled(array $record): bool
    {
        if ($record === []) {
            return false;
        }
        if (array_key_exists('enabled', $record) && $record['enabled'] === false) {
            return false;
        }
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        if (array_key_exists('enabled', $fields) && ! (bool) $fields['enabled']) {
            return false;
        }

        return true;
    }

    /**
     * @param  array<string, mixed>  $fields
     */
    private function resolveSmsProvider(array $fields): string
    {
        return strtolower(trim((string) ($fields['provider'] ?? $fields['gateway'] ?? '')));
    }

    /**
     * @param  array<string, string>  $secrets
     */
    private function resolveSmsApiKey(array $secrets): string
    {
        return trim((string) ($secrets['api_key'] ?? $secrets['auth_token'] ?? $secrets['auth_key'] ?? ''));
    }

    /**
     * @param  array<string, mixed>  $record
     * @param  array<string, mixed>  $fields
     * @param  array<string, mixed>  $options
     */
    private function resolveDltTemplateId(array $record, array $fields, string $eventKey, array $options): string
    {
        $explicit = trim((string) ($options['dlt_template_id'] ?? ''));
        if ($explicit !== '') {
            return $explicit;
        }

        $templates = is_array($record['templates'] ?? null) ? $record['templates'] : [];
        foreach ($templates as $tpl) {
            if (! is_array($tpl)) {
                continue;
            }
            $tplEvent = trim((string) ($tpl['event'] ?? ''));
            $tplId = trim((string) ($tpl['template_id'] ?? ''));
            if ($tplEvent !== '' && $tplId !== '' && strcasecmp($tplEvent, $eventKey) === 0) {
                return $tplId;
            }
        }

        $isOtp = ! empty($options['is_otp']) || str_contains(strtolower($eventKey), 'otp');
        if ($isOtp) {
            $otpTemplateId = trim((string) ($fields['otp_template_id'] ?? ''));
            if ($otpTemplateId !== '') {
                return $otpTemplateId;
            }
        }

        return trim((string) ($fields['dlt_template_id'] ?? ''));
    }

    private function isEmailSuppressed(string $tenantId, string $email): bool
    {
        try {
            if (! Schema::hasTable('email_suppressions')) {
                return false;
            }

            return DB::table('email_suppressions')
                ->where('tenant_id', $tenantId)
                ->whereRaw('LOWER(email) = ?', [strtolower($email)])
                ->exists();
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * @return array{ok: bool, detail: string, message_id: ?string}
     */
    private function dispatchAwsSns(
        string $accessKey,
        string $secretKey,
        string $region,
        string $senderHeader,
        string $toE164,
        string $message
    ): array {
        $host = 'sns.'.$region.'.amazonaws.com';
        $amzDate = gmdate('Ymd\THis\Z');
        $date = gmdate('Ymd');
        $payload = [
            'Action' => 'Publish',
            'Message' => $message,
            'PhoneNumber' => $toE164,
            'Version' => '2010-03-31',
        ];
        if ($senderHeader !== '') {
            $payload['MessageAttributes.entry.1.Name'] = 'AWS.SNS.SMS.SenderID';
            $payload['MessageAttributes.entry.1.Value.DataType'] = 'String';
            $payload['MessageAttributes.entry.1.Value.StringValue'] = $senderHeader;
        }
        ksort($payload);
        $body = http_build_query($payload, '', '&', PHP_QUERY_RFC3986);
        $payloadHash = hash('sha256', $body);
        $canonicalHeaders = "content-type:application/x-www-form-urlencoded\nhost:{$host}\nx-amz-date:{$amzDate}\n";
        $signedHeaders = 'content-type;host;x-amz-date';
        $canonical = "POST\n/\n\n{$canonicalHeaders}\n{$signedHeaders}\n{$payloadHash}";
        $scope = "{$date}/{$region}/sns/aws4_request";
        $stringToSign = "AWS4-HMAC-SHA256\n{$amzDate}\n{$scope}\n".hash('sha256', $canonical);
        $kDate = hash_hmac('sha256', $date, 'AWS4'.$secretKey, true);
        $kRegion = hash_hmac('sha256', $region, $kDate, true);
        $kService = hash_hmac('sha256', 'sns', $kRegion, true);
        $signing = hash_hmac('sha256', 'aws4_request', $kService, true);
        $signature = hash_hmac('sha256', $stringToSign, $signing);
        $authorization = "AWS4-HMAC-SHA256 Credential={$accessKey}/{$scope}, SignedHeaders={$signedHeaders}, Signature={$signature}";

        $res = Http::withHeaders([
            'Content-Type' => 'application/x-www-form-urlencoded',
            'Host' => $host,
            'X-Amz-Date' => $amzDate,
            'Authorization' => $authorization,
        ])->withBody($body, 'application/x-www-form-urlencoded')
            ->timeout(12)
            ->post("https://{$host}/");

        $ok = $res->successful() && str_contains($res->body(), 'PublishResponse');
        $messageId = null;
        if ($ok && preg_match('/<MessageId>([^<]+)<\/MessageId>/', $res->body(), $m) === 1) {
            $messageId = trim($m[1]);
        }

        return [
            'ok' => $ok,
            'detail' => $ok ? "SMS sent via Amazon SNS to {$toE164}." : 'Amazon SNS returned HTTP '.$res->status(),
            'message_id' => $messageId,
        ];
    }

    /**
     * @param  array{
     *     store_id?: ?string,
     *     provider?: ?string,
     *     recipient?: ?string,
     *     provider_message_id?: ?string,
     *     delivery_status?: ?string,
     *     error_code?: ?string,
     *     error_message?: ?string
     * }  $meta
     */
    private function log(
        string $tenantId,
        string $channel,
        string $eventKey,
        string $status,
        ?string $referenceId,
        string $detail,
        array $meta = []
    ): void {
        try {
            if (! Schema::hasTable('notification_logs')) {
                return;
            }
            $columns = array_flip(Schema::getColumnListing('notification_logs'));
            $row = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'channel' => $channel,
                'template' => $eventKey,
                'status' => $status,
                'reference_id' => $referenceId,
                'detail' => mb_substr($detail, 0, 240),
                'created_at' => now(),
            ];

            if (isset($columns['store_id']) && ! empty($meta['store_id'])) {
                $row['store_id'] = (string) $meta['store_id'];
            }
            if (isset($columns['provider']) && ! empty($meta['provider'])) {
                $row['provider'] = mb_substr((string) $meta['provider'], 0, 40);
            }
            if (isset($columns['recipient']) && ! empty($meta['recipient'])) {
                $row['recipient'] = mb_substr((string) $meta['recipient'], 0, 190);
            }
            if (isset($columns['provider_message_id']) && ! empty($meta['provider_message_id'])) {
                $row['provider_message_id'] = mb_substr((string) $meta['provider_message_id'], 0, 160);
            }
            if (isset($columns['delivery_status'])) {
                $row['delivery_status'] = mb_substr((string) ($meta['delivery_status'] ?? $status), 0, 30);
            }
            if (isset($columns['error_code']) && ! empty($meta['error_code'])) {
                $row['error_code'] = mb_substr((string) $meta['error_code'], 0, 60);
            }
            if (isset($columns['error_message']) && ! empty($meta['error_message'])) {
                $row['error_message'] = (string) $meta['error_message'];
            }

            DB::table('notification_logs')->insert($row);
        } catch (\Throwable) {
            // Never break business flow on logging error
        }
    }
}
