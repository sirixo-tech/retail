<?php

namespace App\Modules\Integrations\Http\Controllers;

use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\PlatformConfig;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Dedicated backend controller for Tenant Messaging Channels:
 * Email (SMTP / Transactional), WhatsApp Business Cloud API, and SMS (TRAI DLT)
 * test dispatches, template sync, delivery logs, bounce suppressions, and inbound webhooks.
 */
class ChannelMessagingController
{
    public function sendTest(Request $request, string $provider, TenantNotificationService $notifier): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $storeId = trim((string) ($request->session()->get('store_id') ?: $request->header('X-Store-Id') ?: ''));
        $baseOpts = [
            'event_key' => 'integration.test',
            'allow_disabled' => true,
        ];
        if ($storeId !== '' && Str::isUuid($storeId)) {
            $baseOpts['store_id'] = $storeId;
        }

        if ($provider === 'email') {
            $data = $request->validate([
                'to' => ['required', 'email', 'max:190'],
                'subject' => ['nullable', 'string', 'max:160'],
                'body' => ['nullable', 'string', 'max:1000'],
            ]);
            $subject = trim((string) ($data['subject'] ?? '')) ?: 'SelfX Retail — SMTP Configuration Test';
            $rawBody = trim((string) ($data['body'] ?? ''))
                ?: 'Your tenant Email (SMTP / Transactional) integration is configured and delivering messages properly.';
            $htmlBody = '<p>'.nl2br(htmlspecialchars($rawBody, ENT_QUOTES, 'UTF-8')).'</p>';

            $res = $notifier->sendEmail(
                $tenantId,
                (string) $data['to'],
                $subject,
                $htmlBody,
                array_merge($baseOpts, ['ignore_suppression' => true])
            );

            $sent = (bool) ($res['sent'] ?? (($res['status'] ?? '') === 'sent'));
            $this->recordTestOutcome($tenantId, 'email', $sent, $sent ? null : (string) ($res['detail'] ?? ''));

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'integrations',
                action: 'messaging.test_sent',
                entityType: 'channel',
                entityLabel: 'email',
                after: ['provider' => 'email', 'to' => $data['to'], 'sent' => $sent],
                status: $sent ? 'success' : 'failed',
                severity: $sent ? 'info' : 'warning',
                request: $request,
                storeId: $storeId !== '' ? $storeId : null,
            );

            if (! $sent) {
                return ApiResponse::error(
                    'email.test_failed',
                    (string) ($res['detail'] ?? 'Could not send test email.'),
                    422
                );
            }

            return ApiResponse::ok([
                'sent' => true,
                'status' => (string) ($res['status'] ?? 'sent'),
                'to' => $data['to'],
                'provider' => (string) ($res['provider'] ?? 'smtp'),
                'message' => "Test email sent to {$data['to']}.",
            ]);
        }

        if ($provider === 'whatsapp') {
            $data = $request->validate([
                'to' => ['required', 'string', 'min:8', 'max:24'],
                'message' => ['nullable', 'string', 'max:1000'],
            ]);
            $msg = trim((string) ($data['message'] ?? ''))
                ?: 'Hello from SelfX Retail! Your WhatsApp Business API integration is connected.';

            $res = $notifier->sendWhatsApp($tenantId, (string) $data['to'], $msg, $baseOpts);
            $sent = (bool) ($res['sent'] ?? (($res['status'] ?? '') === 'sent'));
            $this->recordTestOutcome($tenantId, 'whatsapp', $sent, $sent ? null : (string) ($res['detail'] ?? ''));

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'integrations',
                action: 'messaging.test_sent',
                entityType: 'channel',
                entityLabel: 'whatsapp',
                after: ['provider' => 'whatsapp', 'to' => $data['to'], 'sent' => $sent],
                status: $sent ? 'success' : 'failed',
                severity: $sent ? 'info' : 'warning',
                request: $request,
                storeId: $storeId !== '' ? $storeId : null,
            );

            if (! $sent) {
                return ApiResponse::error(
                    'whatsapp.test_failed',
                    (string) ($res['detail'] ?? 'Could not send test WhatsApp message.'),
                    422
                );
            }

            return ApiResponse::ok([
                'sent' => true,
                'status' => (string) ($res['status'] ?? 'sent'),
                'to' => $data['to'],
                'provider' => (string) ($res['provider'] ?? 'whatsapp_cloud'),
                'provider_message_id' => $res['provider_message_id'] ?? null,
                'message' => "Test WhatsApp message dispatched to {$data['to']}.",
            ]);
        }

        if ($provider === 'sms') {
            $data = $request->validate([
                'to' => ['required', 'string', 'min:8', 'max:24'],
                'message' => ['nullable', 'string', 'max:480'],
            ]);
            $msg = trim((string) ($data['message'] ?? ''))
                ?: 'SelfX Retail: Your SMS Gateway (TRAI DLT) integration is active.';

            $res = $notifier->sendSms($tenantId, (string) $data['to'], $msg, $baseOpts);
            $sent = (bool) ($res['sent'] ?? in_array($res['status'] ?? '', ['sent', 'logged'], true));
            $this->recordTestOutcome($tenantId, 'sms', $sent, $sent ? null : (string) ($res['detail'] ?? ''));

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'integrations',
                action: 'messaging.test_sent',
                entityType: 'channel',
                entityLabel: 'sms',
                after: ['provider' => 'sms', 'to' => $data['to'], 'sent' => $sent],
                status: $sent ? 'success' : 'failed',
                severity: $sent ? 'info' : 'warning',
                request: $request,
                storeId: $storeId !== '' ? $storeId : null,
            );

            if (! $sent) {
                return ApiResponse::error(
                    'sms.test_failed',
                    (string) ($res['detail'] ?? 'Could not send test SMS.'),
                    422
                );
            }

            return ApiResponse::ok([
                'sent' => true,
                'status' => (string) ($res['status'] ?? 'sent'),
                'to' => $data['to'],
                'provider' => (string) ($res['provider'] ?? ''),
                'provider_message_id' => $res['provider_message_id'] ?? null,
                'message' => "Test SMS sent to {$data['to']}.",
            ]);
        }

        return ApiResponse::error('validation.failed', 'Unsupported channel provider.', 422);
    }

    public function deliveryLogs(Request $request, string $provider): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }
        if (! in_array($provider, ['email', 'sms', 'whatsapp'], true)) {
            return ApiResponse::error('validation.failed', 'Unsupported channel provider.', 422);
        }

        $rows = DB::table('notification_logs')
            ->where('tenant_id', $tenantId)
            ->where('channel', $provider)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get([
                'id',
                'channel',
                'provider',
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
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $cfg = TenantIntegrationStore::get($tenantId, 'whatsapp');
        $fields = is_array($cfg['fields'] ?? null) ? $cfg['fields'] : [];
        $templates = $cfg['templates'] ?? [];
        $wabaId = trim((string) ($fields['waba_id'] ?? $fields['business_account_id'] ?? ''));

        return ApiResponse::ok([
            'templates' => is_array($templates) ? $templates : [],
            'waba_id' => $wabaId,
            'business_account_id' => $wabaId,
            'phone_number_id' => (string) ($fields['phone_number_id'] ?? ''),
        ]);
    }

    public function syncWhatsappTemplates(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $cfg = TenantIntegrationStore::get($tenantId, 'whatsapp');
        $fields = is_array($cfg['fields'] ?? null) ? $cfg['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($cfg);

        $wabaId = trim((string) ($fields['waba_id'] ?? $fields['business_account_id'] ?? ''));
        $token = trim((string) ($secrets['access_token'] ?? ''));
        $version = trim((string) ($fields['api_version'] ?? 'v21.0')) ?: 'v21.0';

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

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'integrations',
                action: 'messaging.whatsapp_templates_synced',
                entityType: 'channel',
                entityLabel: 'whatsapp',
                after: ['synced_count' => count($list)],
                request: $request,
            );

            return ApiResponse::ok(['synced_count' => count($list), 'templates' => $list]);
        } catch (\Throwable $e) {
            return ApiResponse::error('whatsapp.sync_failed', 'Network error while syncing templates from Meta.', 502);
        }
    }

    public function emailSuppressions(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $rows = DB::table('email_suppressions')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get();

        return ApiResponse::ok($rows);
    }

    /**
     * Public Meta WhatsApp Webhook Verification (GET) — strictly scoped to tenant's own verify_token.
     */
    public function whatsappVerify(Request $request, string $tenant): Response
    {
        if (! Str::isUuid($tenant)) {
            return response('Forbidden', 403);
        }

        $mode = (string) $request->query('hub_mode', '');
        $token = (string) $request->query('hub_verify_token', '');
        $challenge = (string) $request->query('hub_challenge', '');

        $cfg = TenantIntegrationStore::get($tenant, 'whatsapp');
        $fields = is_array($cfg['fields'] ?? null) ? $cfg['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($cfg);
        $expected = trim((string) ($fields['verify_token'] ?? $secrets['verify_token'] ?? ''));

        if ($mode === 'subscribe' && $expected !== '' && $token !== '' && hash_equals($expected, $token)) {
            return response($challenge, 200)->header('Content-Type', 'text/plain');
        }

        return response('Forbidden', 403);
    }

    /**
     * Public Meta WhatsApp Delivery/Read Status Webhook (POST) — strictly verifies
     * X-Hub-Signature-256 against the target tenant's own encrypted app_secret / webhook_secret.
     * NEVER accepts blank secrets, global platform secrets, or another tenant's secret.
     */
    public function whatsappWebhook(Request $request, string $tenant): JsonResponse
    {
        if (! Str::isUuid($tenant)) {
            return ApiResponse::error('webhook.invalid_signature', 'Missing or invalid WhatsApp webhook signature.', 401);
        }

        $cfg = TenantIntegrationStore::get($tenant, 'whatsapp');
        $fields = is_array($cfg['fields'] ?? null) ? $cfg['fields'] : [];
        $secrets = TenantIntegrationStore::decryptSecrets($cfg);

        $secret = trim((string) (
            $secrets['app_secret']
            ?? $secrets['webhook_secret']
            ?? $fields['app_secret']
            ?? $fields['webhook_secret']
            ?? ''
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
                    $msgId = trim((string) ($st['id'] ?? ''));
                    $status = strtolower(trim((string) ($st['status'] ?? '')));
                    if ($msgId === '' || ! in_array($status, ['sent', 'delivered', 'read', 'failed'], true)) {
                        continue;
                    }
                    $patch = ['delivery_status' => $status];
                    if ($status === 'delivered') {
                        $patch['delivered_at'] = now();
                    } elseif ($status === 'read') {
                        $patch['read_at'] = now();
                    } elseif ($status === 'failed') {
                        $patch['status'] = 'failed';
                        $firstErr = is_array($st['errors'][0] ?? null) ? $st['errors'][0] : [];
                        if (! empty($firstErr['code'])) {
                            $patch['error_code'] = mb_substr((string) $firstErr['code'], 0, 60);
                        }
                        if (! empty($firstErr['title']) || ! empty($firstErr['message'])) {
                            $patch['error_message'] = (string) ($firstErr['message'] ?? $firstErr['title']);
                        }
                    }

                    $updated += DB::table('notification_logs')
                        ->where('tenant_id', $tenant)
                        ->where('channel', 'whatsapp')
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
        if (! Str::isUuid($tenant)) {
            return ApiResponse::error('webhook.invalid_signature', 'Invalid tenant identifier.', 401);
        }

        $cfg = TenantIntegrationStore::get($tenant, 'email');
        $secrets = TenantIntegrationStore::decryptSecrets($cfg);
        $tenantSecret = trim((string) ($secrets['bounce_webhook_secret'] ?? ($cfg['fields']['bounce_webhook_secret'] ?? '')));

        $secret = $tenantSecret !== ''
            ? $tenantSecret
            : trim((string) (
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

    private function recordTestOutcome(string $tenantId, string $provider, bool $ok, ?string $error): void
    {
        try {
            if (! Schema::hasTable('tenant_integrations')) {
                return;
            }
            $update = [
                'last_tested_at' => now(),
                'last_error' => $ok ? null : ($error !== null && $error !== '' ? mb_substr($error, 0, 500) : null),
                'updated_at' => now(),
            ];
            if ($ok) {
                $update['status'] = 'connected';
            }

            DB::table('tenant_integrations')
                ->where('tenant_id', $tenantId)
                ->where('provider', $provider)
                ->update($update);
        } catch (\Throwable) {
        }
    }
}
