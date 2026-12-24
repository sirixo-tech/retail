<?php

namespace App\Modules\Integrations\Http\Controllers;

use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Support\ApiResponse;
use App\Support\PlatformConfig;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/**
 * Dedicated backend controller for Part C3:
 * Purpose-built Email, WhatsApp Business, and SMS (TRAI DLT) test sends,
 * template sync, delivery logs, bounce suppressions, and inbound webhooks.
 */
class ChannelMessagingController
{
    public function sendTest(Request $request, string $provider, TenantNotificationService $notifier): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        if ($provider === 'email') {
            $data = $request->validate([
                'to' => ['required', 'email', 'max:190'],
                'subject' => ['nullable', 'string', 'max:160'],
                'body' => ['nullable', 'string', 'max:1000'],
            ]);
            $subject = $data['subject'] ?? 'SelfX Retail — SMTP Configuration Test';
            $body = $data['body'] ?? 'Your tenant Email (SMTP / Transactional) integration is configured and delivering messages properly.';
            $res = $notifier->sendEmail($tenantId, $data['to'], $subject, $body, 'integration.test');
            $this->logDelivery($tenantId, 'email', $data['to'], $res['sent'] ? 'sent' : 'failed', $res['error'] ?? null);

            if (! ($res['sent'] ?? false)) {
                return ApiResponse::error('email.test_failed', (string) ($res['error'] ?? 'Could not send test email.'), 422);
            }

            return ApiResponse::ok(['sent' => true, 'to' => $data['to'], 'message' => "Test email sent to {$data['to']}."]);
        }

        if ($provider === 'whatsapp') {
            $data = $request->validate([
                'to' => ['required', 'string', 'min:8', 'max:24'],
                'message' => ['nullable', 'string', 'max:1000'],
            ]);
            $msg = $data['message'] ?? 'Hello from SelfX Retail! Your WhatsApp Business API integration is connected.';
            $res = $notifier->sendWhatsApp($tenantId, $data['to'], $msg, 'integration.test');
            $this->logDelivery($tenantId, 'whatsapp', $data['to'], ($res['sent'] ?? false) ? 'sent' : 'failed', $res['error'] ?? null);

            if (! ($res['sent'] ?? false)) {
                return ApiResponse::error('whatsapp.test_failed', (string) ($res['error'] ?? 'Could not send test WhatsApp message.'), 422);
            }

            return ApiResponse::ok(['sent' => true, 'to' => $data['to'], 'message' => "Test WhatsApp message dispatched to {$data['to']}."]);
        }

        if ($provider === 'sms') {
            $data = $request->validate([
                'to' => ['required', 'string', 'min:8', 'max:24'],
                'message' => ['nullable', 'string', 'max:480'],
            ]);
            $msg = $data['message'] ?? 'SelfX Retail: Your SMS Gateway (TRAI DLT) integration is active.';
            $res = $notifier->sendSms($tenantId, $data['to'], $msg, 'integration.test');
            $this->logDelivery($tenantId, 'sms', $data['to'], ($res['sent'] ?? false) ? 'sent' : 'failed', $res['error'] ?? null);

            if (! ($res['sent'] ?? false)) {
                return ApiResponse::error('sms.test_failed', (string) ($res['error'] ?? 'Could not send test SMS.'), 422);
            }

            return ApiResponse::ok(['sent' => true, 'to' => $data['to'], 'message' => "Test SMS sent to {$data['to']}."]);
        }

        return ApiResponse::error('validation.failed', 'Unsupported channel provider.', 422);
    }

    public function deliveryLogs(Request $request, string $provider): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $rows = DB::table('notification_logs')
            ->where('tenant_id', $tenantId)
            ->where('channel', $provider)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get([
                'id',
                'channel',
                'template',
                'status',
                'delivery_status',
                'recipient',
                'provider_message_id',
                'error_code',
                'error_message',
                'detail',
                'delivered_at',
                'read_at',
                'created_at',
            ]);

        return ApiResponse::ok($rows);
    }

    public function whatsappTemplates(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $cfg = TenantIntegrationStore::get($tenantId, 'whatsapp');
        $templates = $cfg['templates'] ?? [];

        return ApiResponse::ok([
            'templates' => is_array($templates) ? $templates : [],
            'waba_id' => $cfg['fields']['business_account_id'] ?? '',
            'phone_number_id' => $cfg['fields']['phone_number_id'] ?? '',
        ]);
    }

    public function syncWhatsappTemplates(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $cfg = TenantIntegrationStore::get($tenantId, 'whatsapp');
        $wabaId = trim((string) ($cfg['fields']['business_account_id'] ?? ''));
        $token = trim((string) ($cfg['secrets']['access_token'] ?? ''));
        $version = trim((string) ($cfg['fields']['api_version'] ?? 'v21.0'));

        if ($wabaId === '' || $token === '') {
            return ApiResponse::error('whatsapp.not_configured', 'Configure Business Account ID (WABA ID) and Access Token before syncing Meta templates.', 422);
        }

        if (preg_match('/^v\d+\.\d+$/', $version) !== 1 || preg_match('/^\d+$/', $wabaId) !== 1) {
            return ApiResponse::error('validation.failed', 'Invalid Meta Graph API version or Business Account ID format.', 422);
        }

        try {
            $res = Http::withoutRedirecting()->timeout(15)
                ->withToken($token)
                ->get("https://graph.facebook.com/{$version}/{$wabaId}/message_templates", ['limit' => 50]);

            if (! $res->successful()) {
                return ApiResponse::error('whatsapp.sync_failed', 'Meta Graph API returned HTTP '.$res->status().': '.($res->json('error.message') ?? 'Unknown error'), 422);
            }

            $list = collect($res->json('data') ?? [])->map(fn ($t) => [
                'id' => (string) ($t['id'] ?? ''),
                'name' => (string) ($t['name'] ?? ''),
                'language' => (string) ($t['language'] ?? 'en'),
                'category' => (string) ($t['category'] ?? 'UTILITY'),
                'status' => (string) ($t['status'] ?? 'PENDING'),
                'components' => $t['components'] ?? [],
            ])->values()->all();

            DB::table('tenant_integrations')
                ->where('tenant_id', $tenantId)
                ->where('provider', 'whatsapp')
                ->update([
                    'templates_json' => json_encode($list),
                    'last_synced_at' => now(),
                    'updated_at' => now(),
                ]);

            return ApiResponse::ok(['synced_count' => count($list), 'templates' => $list]);
        } catch (\Throwable $e) {
            return ApiResponse::error('whatsapp.sync_failed', 'Network error while syncing templates from Meta.', 502);
        }
    }

    public function emailSuppressions(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $rows = DB::table('email_suppressions')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get();

        return ApiResponse::ok($rows);
    }

    /**
     * Public Meta WhatsApp Webhook Verification (GET)
     */
    public function whatsappVerify(Request $request, string $tenant): Response
    {
        $mode = (string) $request->query('hub_mode', '');
        $token = (string) $request->query('hub_verify_token', '');
        $challenge = (string) $request->query('hub_challenge', '');

        $cfg = TenantIntegrationStore::get($tenant, 'whatsapp');
        $expected = trim((string) ($cfg['fields']['verify_token'] ?? $cfg['secrets']['verify_token'] ?? ''));

        if ($mode === 'subscribe' && $expected !== '' && hash_equals($expected, $token)) {
            return response($challenge, 200)->header('Content-Type', 'text/plain');
        }

        return response('Forbidden', 403);
    }

    /**
     * Public Meta WhatsApp Delivery/Read Status Webhook (POST)
     */
    public function whatsappWebhook(Request $request, string $tenant): JsonResponse
    {
        $cfg = Str::isUuid($tenant) ? TenantIntegrationStore::get($tenant, 'whatsapp') : [];
        $tenantSecret = '';
        if (! empty($cfg['fields']['webhook_secret'])) {
            $tenantSecret = (string) $cfg['fields']['webhook_secret'];
        } elseif (! empty($cfg['fields']['app_secret'])) {
            $tenantSecret = (string) $cfg['fields']['app_secret'];
        } elseif (! empty($cfg['secret']) && is_string($cfg['secret'])) {
            try {
                $decrypted = decrypt($cfg['secret']);
                $decoded = is_string($decrypted) ? json_decode($decrypted, true) : $decrypted;
                if (is_array($decoded)) {
                    $tenantSecret = (string) ($decoded['webhook_secret'] ?? $decoded['app_secret'] ?? '');
                }
            } catch (\Throwable) {
                // Ignore non-JSON or undecryptable legacy secret payload
            }
        }

        $secret = trim((string) (
            ($tenantSecret !== '' ? $tenantSecret : null)
            ?? PlatformConfig::all()['whatsapp']['app_secret']
            ?? config('services.whatsapp.app_secret', '')
        ));

        $sigHeader = (string) $request->header('X-Hub-Signature-256', '');
        if ($secret === '' || ! str_starts_with($sigHeader, 'sha256=')) {
            return ApiResponse::error('webhook.invalid_signature', 'Missing or invalid WhatsApp webhook signature.', 401);
        }
        $expected = 'sha256='.hash_hmac('sha256', $request->getContent(), $secret);
        if (! hash_equals($expected, $sigHeader)) {
            return ApiResponse::error('webhook.invalid_signature', 'Invalid WhatsApp webhook signature.', 401);
        }

        $entries = $request->input('entry', []);
        $updated = 0;

        foreach ((array) $entries as $entry) {
            foreach ((array) ($entry['changes'] ?? []) as $change) {
                foreach ((array) ($change['value']['statuses'] ?? []) as $st) {
                    $msgId = (string) ($st['id'] ?? '');
                    $status = strtolower((string) ($st['status'] ?? ''));
                    if ($msgId === '' || ! in_array($status, ['sent', 'delivered', 'read', 'failed'], true)) {
                        continue;
                    }
                    $patch = ['delivery_status' => $status];
                    if ($status === 'delivered') {
                        $patch['delivered_at'] = now();
                    } elseif ($status === 'read') {
                        $patch['read_at'] = now();
                    }
                    $updated += DB::table('notification_logs')
                        ->where('tenant_id', $tenant)
                        ->where('provider_message_id', $msgId)
                        ->update($patch);
                }
            }
        }

        return ApiResponse::ok(['received' => true, 'updated' => $updated]);
    }

    /**
     * Public Email Bounce / Complaint Webhook (POST)
     */
    public function emailBounce(Request $request, string $tenant): JsonResponse
    {
        $secret = trim((string) (
            PlatformConfig::all()['mail']['bounce_webhook_secret']
            ?? config('services.mail.bounce_webhook_secret', '')
        ));
        $provided = (string) ($request->header('X-Webhook-Secret') ?: $request->header('X-Bounce-Signature', ''));
        if ($secret === '') {
            return ApiResponse::error('webhook.not_configured', 'Email bounce webhook secret is not configured.', 401);
        }
        $expectedHmac = hash_hmac('sha256', $request->getContent(), $secret);
        if ($provided === '' || (! hash_equals($secret, $provided) && ! hash_equals($expectedHmac, $provided))) {
            return ApiResponse::error('webhook.invalid_signature', 'Invalid email bounce webhook signature.', 401);
        }

        $data = $request->validate([
            'email' => ['required', 'email', 'max:190'],
            'reason' => ['nullable', 'string', 'max:30'],
            'event' => ['nullable', 'string', 'max:120'],
        ]);

        DB::table('email_suppressions')->updateOrInsert(
            ['tenant_id' => $tenant, 'email' => strtolower(trim($data['email']))],
            [
                'id' => (string) Str::uuid7(),
                'reason' => $data['reason'] ?? 'bounce',
                'source_event' => $data['event'] ?? 'webhook',
                'created_at' => now(),
            ]
        );

        return ApiResponse::ok(['suppressed' => true]);
    }

    private function logDelivery(string $tenantId, string $channel, string $recipient, string $status, ?string $error): void
    {
        try {
            DB::transaction(function () use ($tenantId, $channel, $recipient, $status, $error): void {
                DB::table('notification_logs')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'channel' => $channel,
                    'template' => 'integration.test',
                    'status' => $status,
                    'delivery_status' => $status,
                    'recipient' => $recipient,
                    'error_message' => $error,
                    'detail' => $error ?: "Test {$channel} dispatched to {$recipient}",
                    'created_at' => now(),
                ]);
            });
        } catch (\Throwable) {
        }
    }
}
