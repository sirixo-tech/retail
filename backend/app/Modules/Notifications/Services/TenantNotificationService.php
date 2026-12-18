<?php

namespace App\Modules\Notifications\Services;

use App\Modules\Integrations\Support\TenantIntegrationStore;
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
 * Strictly resolves credentials from Tenant Integrations (`tenant_integrations`).
 * NEVER falls back to Super Admin platform credentials (which are reserved for
 * Super Admin <-> Tenant communications and all portal authentication OTPs).
 */
class TenantNotificationService
{
    /**
     * @param  array{
     *     from_name?: string,
     *     reply_to?: string,
     *     reference_id?: string,
     *     event_key?: string,
     *     store_id?: string,
     *     attachment?: array{bytes: string, filename: string, mime?: string}
     * }  $options
     * @return array{status: string, detail: string}
     */
    public function sendEmail(
        string $tenantId,
        string $to,
        string $subject,
        string $html,
        array $options = []
    ): array {
        $to = trim($to);
        if ($to === '' || ! filter_var($to, FILTER_VALIDATE_EMAIL)) {
            return ['status' => 'failed', 'detail' => 'Invalid recipient email address.'];
        }

        $record = TenantIntegrationStore::get($tenantId, 'email', $options['store_id'] ?? null);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);

        $host = trim((string) ($fields['host'] ?? ''));
        $fromEmail = trim((string) ($fields['from_email'] ?? ''));
        $eventKey = (string) ($options['event_key'] ?? 'tenant.email');
        $referenceId = $options['reference_id'] ?? null;

        if ($host === '' || $fromEmail === '') {
            $this->log($tenantId, 'email', $eventKey, 'not_configured', $referenceId, "Tenant Email integration not configured ({$to})");

            return ['status' => 'not_configured', 'detail' => 'Tenant Email integration is not configured. Configure it under Integrations → Email.'];
        }

        $port = (int) ($fields['port'] ?? 587);
        $encryption = strtolower(trim((string) ($fields['encryption'] ?? 'tls')));
        $scheme = $encryption === 'ssl' ? 'smtps' : null;
        $fromName = trim((string) ($options['from_name'] ?? ($fields['from_name'] ?? 'Store')));
        $replyTo = trim((string) ($options['reply_to'] ?? ($fields['reply_to'] ?? '')));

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
                        'password' => ($secrets['password'] ?? '') !== '' ? $secrets['password'] : null,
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

            $this->log($tenantId, 'email', $eventKey, 'sent', $referenceId, "Delivered to {$to}");

            return ['status' => 'sent', 'detail' => "Email delivered to {$to}."];
        } catch (\Throwable $e) {
            Log::warning('Tenant email dispatch failed', [
                'tenant_id' => $tenantId,
                'to' => $to,
                'event' => $eventKey,
                'error' => $e->getMessage(),
            ]);
            $this->log($tenantId, 'email', $eventKey, 'failed', $referenceId, mb_substr($e->getMessage(), 0, 240));

            return ['status' => 'failed', 'detail' => 'Email delivery failed: '.$e->getMessage()];
        }
    }

    /**
     * @param  array{
     *     reference_id?: string,
     *     event_key?: string,
     *     store_id?: string,
     *     dlt_template_id?: string
     * }  $options
     * @return array{status: string, detail: string}
     */
    public function sendSms(
        string $tenantId,
        string $phone,
        string $message,
        array $options = []
    ): array {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        if (strlen($digits) < 10) {
            return ['status' => 'failed', 'detail' => 'Invalid recipient phone number.'];
        }

        $record = TenantIntegrationStore::get($tenantId, 'sms', $options['store_id'] ?? null);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);

        $provider = strtolower(trim((string) ($fields['provider'] ?? '')));
        $apiKey = trim((string) ($secrets['api_key'] ?? ''));
        $senderHeader = strtoupper(trim((string) ($fields['sender_header'] ?? '')));
        $dltEntityId = trim((string) ($fields['dlt_entity_id'] ?? ''));
        $eventKey = (string) ($options['event_key'] ?? 'tenant.sms');
        $referenceId = $options['reference_id'] ?? null;

        if ($provider === '' || ($provider !== 'log' && $apiKey === '')) {
            $this->log($tenantId, 'sms', $eventKey, 'not_configured', $referenceId, "Tenant SMS integration not configured ({$digits})");

            return ['status' => 'not_configured', 'detail' => 'Tenant SMS Gateway is not configured. Configure it under Integrations → SMS Gateway.'];
        }

        try {
            if ($provider === 'log') {
                $maskedMessage = preg_replace('/\b\d{4,8}\b/', '******', $message) ?? $message;
                Log::info('Tenant SMS [log]', [
                    'tenant_id' => $tenantId,
                    'to' => $digits,
                    'sender' => $senderHeader,
                    'dlt_entity_id' => $dltEntityId,
                    'message' => $maskedMessage,
                ]);
                $this->log($tenantId, 'sms', $eventKey, 'sent', $referenceId, "Logged SMS to {$digits}");

                return ['status' => 'sent', 'detail' => "SMS logged for {$digits}."];
            }

            if ($provider === 'msg91') {
                $payload = [
                    'sender' => $senderHeader !== '' ? $senderHeader : 'SELFXR',
                    'route' => '4',
                    'country' => '91',
                    'DLT_TE_ID' => (string) ($options['dlt_template_id'] ?? ''),
                    'sms' => [['message' => $message, 'to' => [substr($digits, -10)]]],
                ];
                $res = Http::timeout(10)->withHeaders(['authkey' => $apiKey])
                    ->post('https://api.msg91.com/api/v2/sendsms', $payload);
                $ok = $res->successful();
                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "MSG91 sent to {$digits}" : 'HTTP '.$res->status());

                return ['status' => $ok ? 'sent' : 'failed', 'detail' => $ok ? "SMS sent via MSG91 to {$digits}." : 'MSG91 returned HTTP '.$res->status()];
            }

            if ($provider === 'fast2sms') {
                $res = Http::timeout(10)->withHeaders(['authorization' => $apiKey])
                    ->post('https://www.fast2sms.com/dev/bulkV2', [
                        'route' => $dltEntityId !== '' ? 'dlt' : 'q',
                        'sender_id' => $senderHeader,
                        'message' => $message,
                        'numbers' => substr($digits, -10),
                        'entity_id' => $dltEntityId,
                    ]);
                $ok = $res->successful();
                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Fast2SMS sent to {$digits}" : 'HTTP '.$res->status());

                return ['status' => $ok ? 'sent' : 'failed', 'detail' => $ok ? "SMS sent via Fast2SMS to {$digits}." : 'Fast2SMS returned HTTP '.$res->status()];
            }

            if ($provider === 'twilio') {
                $sid = trim((string) ($fields['account_sid'] ?? ''));
                $from = trim((string) ($fields['from_number'] ?? ''));
                $e164 = str_starts_with($phone, '+') ? $phone : '+'.$digits;
                $res = Http::timeout(10)->withBasicAuth($sid, $apiKey)->asForm()
                    ->post("https://api.twilio.com/2010-04-01/Accounts/{$sid}/Messages.json", [
                        'To' => $e164,
                        'From' => $from,
                        'Body' => $message,
                    ]);
                $ok = $res->successful();
                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Twilio sent to {$e164}" : 'HTTP '.$res->status());

                return ['status' => $ok ? 'sent' : 'failed', 'detail' => $ok ? "SMS sent via Twilio to {$e164}." : 'Twilio returned HTTP '.$res->status()];
            }

            if ($provider === 'custom_http') {
                $endpoint = trim((string) ($fields['endpoint_url'] ?? ''));
                $res = SafeHttpClient::client($endpoint, 10)
                    ->withHeaders(['Authorization' => 'Bearer '.$apiKey])
                    ->post($endpoint, [
                        'to' => $digits,
                        'message' => $message,
                        'sender_id' => $senderHeader,
                        'dlt_entity_id' => $dltEntityId,
                    ]);
                $ok = $res->successful();
                $this->log($tenantId, 'sms', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Custom HTTP sent to {$digits}" : 'HTTP '.$res->status());

                return ['status' => $ok ? 'sent' : 'failed', 'detail' => $ok ? "SMS sent to {$digits}." : 'SMS gateway returned HTTP '.$res->status()];
            }

            return ['status' => 'failed', 'detail' => "Unsupported SMS provider: {$provider}."];
        } catch (\Throwable $e) {
            $this->log($tenantId, 'sms', $eventKey, 'failed', $referenceId, mb_substr($e->getMessage(), 0, 240));

            return ['status' => 'failed', 'detail' => 'SMS dispatch failed: '.$e->getMessage()];
        }
    }

    /**
     * @param  array{reference_id?: string, event_key?: string, store_id?: string}  $options
     * @return array{status: string, detail: string}
     */
    public function sendWhatsAppText(
        string $tenantId,
        string $phone,
        string $message,
        array $options = []
    ): array {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        if (strlen($digits) < 10) {
            return ['status' => 'failed', 'detail' => 'Invalid recipient WhatsApp number.'];
        }
        if (strlen($digits) === 10) {
            $digits = '91'.$digits;
        }

        $record = TenantIntegrationStore::get($tenantId, 'whatsapp', $options['store_id'] ?? null);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);

        $phoneNumberId = trim((string) ($fields['phone_number_id'] ?? ''));
        $accessToken = trim((string) ($secrets['access_token'] ?? ''));
        $version = trim((string) ($fields['api_version'] ?? 'v21.0')) ?: 'v21.0';
        $eventKey = (string) ($options['event_key'] ?? 'tenant.whatsapp');
        $referenceId = $options['reference_id'] ?? null;

        if ($phoneNumberId === '' || $accessToken === '') {
            $this->log($tenantId, 'whatsapp', $eventKey, 'not_configured', $referenceId, "Tenant WhatsApp integration not configured ({$digits})");

            return ['status' => 'not_configured', 'detail' => 'Tenant WhatsApp Business integration is not configured. Configure it under Integrations → WhatsApp Business.'];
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
            $this->log($tenantId, 'whatsapp', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "Sent to {$digits}" : 'HTTP '.$res->status());

            return ['status' => $ok ? 'sent' : 'failed', 'detail' => $ok ? "WhatsApp sent to {$digits}." : 'WhatsApp Cloud API returned HTTP '.$res->status()];
        } catch (\Throwable $e) {
            $this->log($tenantId, 'whatsapp', $eventKey, 'failed', $referenceId, mb_substr($e->getMessage(), 0, 240));

            return ['status' => 'failed', 'detail' => 'WhatsApp dispatch failed: '.$e->getMessage()];
        }
    }

    /**
     * Upload a PDF to Meta WhatsApp Cloud Media API and send as a document message.
     *
     * @param  array{reference_id?: string, event_key?: string, store_id?: string}  $options
     * @return array{status: string, detail: string}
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
        if (strlen($digits) < 10) {
            return ['status' => 'failed', 'detail' => 'Invalid recipient WhatsApp number.'];
        }
        if (strlen($digits) === 10) {
            $digits = '91'.$digits;
        }

        $record = TenantIntegrationStore::get($tenantId, 'whatsapp', $options['store_id'] ?? null);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($record);

        $phoneNumberId = trim((string) ($fields['phone_number_id'] ?? ''));
        $accessToken = trim((string) ($secrets['access_token'] ?? ''));
        $version = trim((string) ($fields['api_version'] ?? 'v21.0')) ?: 'v21.0';
        $eventKey = (string) ($options['event_key'] ?? 'tenant.whatsapp_document');
        $referenceId = $options['reference_id'] ?? null;

        if ($phoneNumberId === '' || $accessToken === '') {
            $this->log($tenantId, 'whatsapp', $eventKey, 'not_configured', $referenceId, "Tenant WhatsApp not configured for PDF ({$digits})");

            return ['status' => 'not_configured', 'detail' => 'Tenant WhatsApp Business integration is not configured.'];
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
                $this->log($tenantId, 'whatsapp', $eventKey, 'failed', $referenceId, 'Media upload failed: HTTP '.$upload->status());

                return ['status' => 'failed', 'detail' => 'WhatsApp media upload failed (HTTP '.$upload->status().').'];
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
            $this->log($tenantId, 'whatsapp', $eventKey, $ok ? 'sent' : 'failed', $referenceId, $ok ? "PDF {$filename} sent to {$digits}" : 'HTTP '.$send->status());

            return ['status' => $ok ? 'sent' : 'failed', 'detail' => $ok ? "PDF sent on WhatsApp to {$digits}." : 'WhatsApp document send failed (HTTP '.$send->status().').'];
        } catch (\Throwable $e) {
            $this->log($tenantId, 'whatsapp', $eventKey, 'failed', $referenceId, mb_substr($e->getMessage(), 0, 240));

            return ['status' => 'failed', 'detail' => 'WhatsApp document dispatch failed: '.$e->getMessage()];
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

    private function log(
        string $tenantId,
        string $channel,
        string $eventKey,
        string $status,
        ?string $referenceId,
        string $detail
    ): void {
        try {
            if (! Schema::hasTable('notification_logs')) {
                return;
            }
            DB::table('notification_logs')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'channel' => $channel,
                'template' => $eventKey,
                'status' => $status,
                'reference_id' => $referenceId,
                'detail' => mb_substr($detail, 0, 240),
                'created_at' => now(),
            ]);
        } catch (\Throwable) {
            // Never break business flow on logging error
        }
    }
}
