<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Jobs\DispatchPushCampaignJob;
use App\Modules\Platform\Services\FcmHttpV1Service;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class PlatformPushController
{
    private const MASKED_PLACEHOLDER = '********';

    public function show(): JsonResponse
    {
        $settings = DB::table('platform_push_settings')->first();

        if (! $settings) {
            $id = (string) Str::uuid7();
            DB::table('platform_push_settings')->insert([
                'id' => $id,
                'status' => 'not_configured',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $settings = DB::table('platform_push_settings')->where('id', $id)->first();
        }

        return ApiResponse::ok($this->presentSettings($settings));
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'web_api_key' => ['nullable', 'string', 'max:255'],
            'auth_domain' => ['nullable', 'string', 'max:255'],
            'project_id' => ['nullable', 'string', 'max:255'],
            'app_id' => ['nullable', 'string', 'max:255'],
            'messaging_sender_id' => ['nullable', 'string', 'max:255'],
            'pos_android_app_id' => ['nullable', 'string', 'max:255'],
            'pos_ios_app_id' => ['nullable', 'string', 'max:255'],
            'kiosk_android_app_id' => ['nullable', 'string', 'max:255'],
            'kiosk_ios_app_id' => ['nullable', 'string', 'max:255'],
            'customer_android_app_id' => ['nullable', 'string', 'max:255'],
            'customer_ios_app_id' => ['nullable', 'string', 'max:255'],
            'vapid_key' => ['nullable', 'string', 'max:500'],
            'service_account_json' => ['nullable', 'string'],
        ]);

        $existing = DB::table('platform_push_settings')->first();

        $rawServiceAccount = $data['service_account_json'] ?? null;
        if ($rawServiceAccount === self::MASKED_PLACEHOLDER || $rawServiceAccount === '' || $rawServiceAccount === null) {
            $storedServiceAccount = $existing?->service_account_json;
        } else {
            $decoded = json_decode($rawServiceAccount, true);
            if (! is_array($decoded) || empty($decoded['project_id']) || empty($decoded['private_key'])) {
                return ApiResponse::error(
                    'validation.failed',
                    'Invalid Service Account JSON format. Must contain "project_id" and "private_key".',
                    422
                );
            }
            $storedServiceAccount = 'enc:'.Crypt::encryptString($rawServiceAccount);
        }

        $isConfigured = ! empty($data['web_api_key'])
            || ! empty($data['project_id'])
            || ! empty($storedServiceAccount);

        $status = $isConfigured ? 'ready' : 'not_configured';

        $payload = [
            'web_api_key' => $data['web_api_key'] ?? null,
            'auth_domain' => $data['auth_domain'] ?? null,
            'project_id' => $data['project_id'] ?? null,
            'app_id' => $data['app_id'] ?? null,
            'messaging_sender_id' => $data['messaging_sender_id'] ?? null,
            'pos_android_app_id' => $data['pos_android_app_id'] ?? null,
            'pos_ios_app_id' => $data['pos_ios_app_id'] ?? null,
            'kiosk_android_app_id' => $data['kiosk_android_app_id'] ?? null,
            'kiosk_ios_app_id' => $data['kiosk_ios_app_id'] ?? null,
            'customer_android_app_id' => $data['customer_android_app_id'] ?? null,
            'customer_ios_app_id' => $data['customer_ios_app_id'] ?? null,
            'vapid_key' => $data['vapid_key'] ?? null,
            'service_account_json' => $storedServiceAccount,
            'status' => $status,
            'updated_at' => now(),
        ];

        if ($existing) {
            DB::table('platform_push_settings')->where('id', $existing->id)->update($payload);
            $id = $existing->id;
        } else {
            $id = (string) Str::uuid7();
            $payload['id'] = $id;
            $payload['created_at'] = now();
            DB::table('platform_push_settings')->insert($payload);
        }

        $row = DB::table('platform_push_settings')->where('id', $id)->first();

        return ApiResponse::ok($this->presentSettings($row));
    }

    public static function decryptServiceAccount(?string $stored): ?string
    {
        if (! is_string($stored) || trim($stored) === '') {
            return null;
        }
        if (str_starts_with($stored, 'enc:')) {
            try {
                return Crypt::decryptString(substr($stored, 4));
            } catch (\Throwable) {
                return null;
            }
        }

        return $stored;
    }

    private function presentSettings(?object $row): array
    {
        if (! $row) {
            return [];
        }
        $arr = (array) $row;
        $hasSa = ! empty($arr['service_account_json']);
        $arr['has_service_account'] = $hasSa;
        $arr['service_account_json'] = $hasSa ? self::MASKED_PLACEHOLDER : null;

        return $arr;
    }

    public function test(Request $request): JsonResponse
    {
        $settings = DB::table('platform_push_settings')->first();

        $inputSa = $request->input('service_account_json');
        $serviceAccount = ($inputSa && $inputSa !== self::MASKED_PLACEHOLDER)
            ? (string) $inputSa
            : self::decryptServiceAccount($settings?->service_account_json);
        $vapidKey = $request->input('vapid_key', $settings?->vapid_key);
        $projectId = $request->input('project_id', $settings?->project_id);

        if (! $serviceAccount && ! $projectId && ! $vapidKey) {
            return ApiResponse::error(
                'validation.failed',
                'No push notification credentials configured yet. Please provide a Firebase Project ID, Service Account JSON, or VAPID key.',
                422
            );
        }

        if ($serviceAccount) {
            $decoded = json_decode($serviceAccount, true);
            if (! is_array($decoded) || empty($decoded['project_id']) || empty($decoded['private_key']) || empty($decoded['client_email'])) {
                return ApiResponse::error(
                    'validation.failed',
                    'Invalid Service Account JSON format. Must contain "project_id", "client_email", and "private_key".',
                    422
                );
            }

            $project = (string) $decoded['project_id'];
            // FLOW-13: Verify real Firebase Admin OAuth2 JWT token exchange
            $oauth = app(FcmHttpV1Service::class)->accessToken($decoded);
            if (! $oauth['ok']) {
                return ApiResponse::error('push.unreachable', 'Connection Test Failed: '.($oauth['error'] ?? 'OAuth2 exchange failed.'), 422);
            }

            return ApiResponse::ok([
                'success' => true,
                'provider' => 'firebase_fcm',
                'project_id' => $project,
                'client_email' => $decoded['client_email'] ?? null,
                'message' => 'OAuth2 Service Account Verified & Ready for FCM HTTP v1',
                'tested_at' => now()->toISOString(),
            ]);
        }

        return ApiResponse::error(
            'validation.failed',
            'Firebase Service Account JSON (with project_id, client_email, and private_key) is required for FCM HTTP v1 server push delivery.',
            422
        );
    }

    public function registerToken(Request $request): JsonResponse
    {
        $data = $request->validate([
            'token' => ['required', 'string', 'min:16', 'max:512'],
            'platform' => ['nullable', 'in:android,ios,web'],
            'topics' => ['nullable', 'array'],
            'topics.*' => ['string', 'max:64'],
        ]);

        $tenantId = $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: $request->user()?->tenant_id;
        $userId = $request->user()?->id;
        $now = now();

        // F-31/F-58: Preserve existing primary key UUID & created_at when re-registering an existing push token
        $existing = DB::table('push_device_tokens')->where('token', $data['token'])->first(['id']);
        $mutable = [
            'tenant_id' => $tenantId ? (string) $tenantId : null,
            'user_id' => $userId ? (string) $userId : null,
            'platform' => $data['platform'] ?? 'web',
            'topics' => json_encode($data['topics'] ?? ['all']),
            'is_active' => true,
            'last_seen_at' => $now,
            'updated_at' => $now,
        ];

        if ($existing) {
            DB::table('push_device_tokens')->where('id', $existing->id)->update($mutable);
        } else {
            DB::table('push_device_tokens')->insert(array_merge($mutable, [
                'id' => (string) Str::uuid7(),
                'token' => $data['token'],
                'created_at' => $now,
            ]));
        }

        return ApiResponse::ok(['registered' => true], 201);
    }

    public function unregisterToken(Request $request): JsonResponse
    {
        $data = $request->validate(['token' => ['required', 'string', 'max:512']]);
        DB::table('push_device_tokens')->where('token', $data['token'])->update([
            'is_active' => false,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['unregistered' => true]);
    }

    public function campaigns(): JsonResponse
    {
        $campaigns = DB::table('push_campaigns')->orderByDesc('created_at')->limit(50)->get();
        $activeTokens = DB::table('push_device_tokens')->where('is_active', true)->count();

        return ApiResponse::ok([
            'campaigns' => $campaigns,
            'active_devices' => $activeTokens,
        ]);
    }

    public function sendCampaign(Request $request): JsonResponse
    {
        $data = $request->validate([
            'title' => ['required', 'string', 'max:180'],
            'body' => ['required', 'string', 'max:1000'],
            'target_topic' => ['nullable', 'string', 'max:120'],
            'target_platform' => ['nullable', 'in:android,ios,web'],
        ]);

        $settings = DB::table('platform_push_settings')->first();
        $saRaw = self::decryptServiceAccount($settings?->service_account_json);
        $sa = $saRaw ? json_decode($saRaw, true) : null;
        if (! is_array($sa) || empty($sa['project_id']) || empty($sa['private_key']) || empty($sa['client_email'])) {
            return ApiResponse::error(
                'push.not_configured',
                'Configure a valid Firebase Service Account JSON before sending push campaigns.',
                422
            );
        }

        $q = DB::table('push_device_tokens')->where('is_active', true);
        if (! empty($data['target_platform'])) {
            $q->where('platform', $data['target_platform']);
        }
        $targetCount = $q->count();

        $id = (string) Str::uuid7();
        DB::table('push_campaigns')->insert([
            'id' => $id,
            'title' => trim($data['title']),
            'body' => trim($data['body']),
            'target_topic' => $data['target_topic'] ?? 'all',
            'target_platform' => $data['target_platform'] ?? null,
            'status' => 'queued',
            'sent_count' => 0,
            'failed_count' => 0,
            'created_by' => $request->user()?->id,
            'sent_at' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DispatchPushCampaignJob::dispatch($id);
        $latest = DB::table('push_campaigns')->where('id', $id)->first();

        return ApiResponse::ok([
            'id' => $id,
            'status' => (string) ($latest->status ?? 'queued'),
            'target_count' => $targetCount,
            'sent_count' => (int) ($latest->sent_count ?? 0),
            'failed_count' => (int) ($latest->failed_count ?? 0),
        ], 201);
    }
}
