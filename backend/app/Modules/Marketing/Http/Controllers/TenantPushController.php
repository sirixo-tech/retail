<?php

declare(strict_types=1);

namespace App\Modules\Marketing\Http\Controllers;

use App\Jobs\DispatchPushCampaignJob;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Platform\Http\Controllers\PlatformPushController;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Tenant Admin Push Notification Broadcast API (FCM HTTP v1).
 *
 * Strictly scoped to the authenticated tenant's devices across:
 *  - Customer devices (`push_device_tokens` customer tokens + tenant-linked `global_shopper_push_tokens`)
 *  - Rider devices (`push_device_tokens` driver tokens)
 *  - Store / POS devices (`push_device_tokens` `app_type = 'pos'`)
 */
class TenantPushController
{
    public function stats(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $firebaseReady = $this->isFirebaseReady();
        $counts = $this->tenantDeviceCounts($tenantId);

        return ApiResponse::ok([
            'firebase_ready' => $firebaseReady,
            'customer_devices' => $counts['customer_devices'],
            'rider_devices' => $counts['rider_devices'],
            'store_devices' => $counts['store_devices'],
            'staff_devices' => $counts['store_devices'],
            'total_devices' => $counts['total_devices'],
        ]);
    }

    public function campaigns(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $campaigns = [];
        if (Schema::hasTable('push_campaigns') && Schema::hasColumn('push_campaigns', 'tenant_id')) {
            $campaigns = DB::table('push_campaigns')
                ->where('tenant_id', $tenantId)
                ->orderByDesc('created_at')
                ->limit(50)
                ->get()
                ->values()
                ->all();
        }

        $counts = $this->tenantDeviceCounts($tenantId);

        return ApiResponse::ok([
            'firebase_ready' => $this->isFirebaseReady(),
            'campaigns' => $campaigns,
            'customer_devices' => $counts['customer_devices'],
            'rider_devices' => $counts['rider_devices'],
            'store_devices' => $counts['store_devices'],
            'staff_devices' => $counts['store_devices'],
            'total_devices' => $counts['total_devices'],
        ]);
    }

    public function sendCampaign(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'title' => ['required', 'string', 'max:180'],
            'body' => ['required', 'string', 'max:1000'],
            'audience' => ['required', 'in:all,customers,drivers,pos,staff,segment'],
            'segment_id' => ['nullable', 'string', 'max:120'],
            'image_url' => ['nullable', 'string', 'max:500'],
            'deep_link' => ['nullable', 'string', 'max:500'],
            'target_platform' => ['nullable', 'in:android,ios,web'],
        ]);

        $audience = (string) $data['audience'];
        $targetTopic = match ($audience) {
            'staff' => 'pos',
            'segment' => 'customers',
            default => $audience,
        };
        $firebaseReady = $this->isFirebaseReady();
        $counts = $this->tenantDeviceCounts($tenantId);
        $targetCount = match ($audience) {
            'customers', 'segment' => $counts['customer_devices'],
            'drivers' => $counts['rider_devices'],
            'pos', 'staff' => $counts['store_devices'],
            default => $counts['total_devices'],
        };

        $id = (string) Str::uuid7();
        $now = now();
        $insert = [
            'id' => $id,
            'title' => trim((string) $data['title']),
            'body' => trim((string) $data['body']),
            'target_topic' => $targetTopic,
            'target_platform' => $data['target_platform'] ?? null,
            'status' => 'queued',
            'sent_count' => 0,
            'failed_count' => 0,
            'created_by' => $request->user()?->id ? (string) $request->user()->id : null,
            'sent_at' => null,
            'created_at' => $now,
            'updated_at' => $now,
        ];
        if (Schema::hasColumn('push_campaigns', 'tenant_id')) {
            $insert['tenant_id'] = $tenantId;
        }
        if (Schema::hasColumn('push_campaigns', 'audience')) {
            $insert['audience'] = $audience;
        }
        if (Schema::hasColumn('push_campaigns', 'image_url')) {
            $img = trim((string) ($data['image_url'] ?? ''));
            $insert['image_url'] = $img !== '' ? $img : null;
        }
        if (Schema::hasColumn('push_campaigns', 'deep_link')) {
            $dl = trim((string) ($data['deep_link'] ?? ''));
            $insert['deep_link'] = $dl !== '' ? $dl : null;
        }

        DB::table('push_campaigns')->insert($insert);

        $warning = null;
        if ($firebaseReady) {
            DispatchPushCampaignJob::dispatch($id);
        } else {
            $warning = 'Firebase Cloud Messaging (Service Account JSON) is not configured in Super Admin yet. Campaign was saved but cannot be delivered until Firebase is configured.';
            DispatchPushCampaignJob::dispatch($id);
        }

        $latest = DB::table('push_campaigns')->where('id', $id)->first();

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'marketing',
            action: 'push.campaign_sent',
            entityType: 'push_campaign',
            entityId: $id,
            entityLabel: trim((string) $data['title']),
            after: [
                'title' => trim((string) $data['title']),
                'audience' => $audience,
                'target_platform' => $data['target_platform'] ?? null,
                'target_count' => $targetCount,
                'status' => (string) ($latest->status ?? 'queued'),
            ],
            request: $request,
        );

        return ApiResponse::ok([
            'id' => $id,
            'tenant_id' => $tenantId,
            'audience' => $audience,
            'title' => trim((string) $data['title']),
            'body' => trim((string) $data['body']),
            'image_url' => $insert['image_url'] ?? null,
            'deep_link' => $insert['deep_link'] ?? null,
            'status' => (string) ($latest->status ?? 'queued'),
            'firebase_ready' => $firebaseReady,
            'warning' => $warning,
            'target_count' => $targetCount,
            'sent_count' => (int) ($latest->sent_count ?? 0),
            'failed_count' => (int) ($latest->failed_count ?? 0),
        ], 202);
    }

    private function resolveTenantId(Request $request): string
    {
        return (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: app(TenantContext::class)->id()
            ?: ''
        );
    }

    private function isFirebaseReady(): bool
    {
        if (! Schema::hasTable('platform_push_settings')) {
            return false;
        }

        $settings = DB::table('platform_push_settings')->where('status', 'ready')->first();
        if (! $settings || empty($settings->service_account_json)) {
            return false;
        }

        $saRaw = PlatformPushController::decryptServiceAccount($settings->service_account_json);
        $sa = $saRaw ? json_decode($saRaw, true) : null;

        return is_array($sa)
            && ! empty($sa['project_id'])
            && ! empty($sa['private_key'])
            && ! empty($sa['client_email']);
    }

    /**
     * @return array{customer_devices: int, rider_devices: int, store_devices: int, total_devices: int}
     */
    private function tenantDeviceCounts(string $tenantId): array
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($tenantId): array {
            $customerTokens = [];
            $riderTokens = [];
            $storeTokens = [];
            $allTokens = [];

            if (Schema::hasTable('push_device_tokens')) {
                $hasAppType = Schema::hasColumn('push_device_tokens', 'app_type');
                $cols = ['token', 'customer_id', 'user_id', 'topics'];
                if ($hasAppType) {
                    $cols[] = 'app_type';
                }

                $rows = DB::table('push_device_tokens')
                    ->where('tenant_id', $tenantId)
                    ->where('is_active', true)
                    ->get($cols);

                foreach ($rows as $row) {
                    $tok = trim((string) ($row->token ?? ''));
                    if ($tok === '') {
                        continue;
                    }
                    $allTokens[$tok] = true;
                    $appType = $hasAppType ? strtolower(trim((string) ($row->app_type ?? ''))) : '';
                    $topics = is_string($row->topics ?? null) ? (json_decode($row->topics, true) ?: []) : [];

                    if ($appType === 'customer' || ! empty($row->customer_id)) {
                        $customerTokens[$tok] = true;
                    } elseif (
                        $appType === 'driver'
                        || ($appType === '' && ! empty($row->user_id) && (
                            in_array('driver_orders', $topics, true)
                            || in_array('driver_chat', $topics, true)
                            || in_array('fleet_trips', $topics, true)
                        ))
                    ) {
                        $riderTokens[$tok] = true;
                    } elseif (
                        in_array($appType, ['pos', 'staff', 'store'], true)
                        || ($appType === '' && (
                            in_array('pos_orders', $topics, true)
                            || in_array('new_online_order', $topics, true)
                            || in_array('staff', $topics, true)
                            || in_array('staff_alerts', $topics, true)
                            || (! empty($row->user_id) && empty($row->customer_id))
                        ))
                    ) {
                        $storeTokens[$tok] = true;
                    }
                }
            }

            if (Schema::hasTable('global_shopper_push_tokens') && Schema::hasTable('global_shoppers')) {
                $authSvc = app(StorefrontCustomerAuthService::class);
                $phones = [];
                $emails = [];

                if (Schema::hasTable('customers')) {
                    $custRows = DB::table('customers')
                        ->where('tenant_id', $tenantId)
                        ->whereNull('deleted_at')
                        ->get(['phone_e164', 'email']);
                    foreach ($custRows as $cr) {
                        if (! empty($cr->phone_e164)) {
                            $phones = array_merge($phones, $authSvc->phoneVariants((string) $cr->phone_e164));
                        }
                        if (! empty($cr->email)) {
                            $emails[] = strtolower(trim((string) $cr->email));
                        }
                    }
                }

                if (Schema::hasTable('orders')) {
                    $orderPhones = DB::table('orders')
                        ->where('tenant_id', $tenantId)
                        ->whereNotNull('customer_phone')
                        ->distinct()
                        ->pluck('customer_phone');
                    foreach ($orderPhones as $op) {
                        if (is_string($op) && trim($op) !== '') {
                            $phones = array_merge($phones, $authSvc->phoneVariants($op));
                        }
                    }
                }

                $phones = array_values(array_unique(array_filter($phones)));
                $emails = array_values(array_unique(array_filter($emails)));

                if ($phones !== [] || $emails !== []) {
                    $shopperIdSet = [];
                    foreach (array_chunk($phones, 1000) as $phoneChunk) {
                        $ids = DB::table('global_shoppers')
                            ->whereNull('deleted_at')
                            ->whereIn('phone_e164', $phoneChunk)
                            ->pluck('id');
                        foreach ($ids as $sid) {
                            $shopperIdSet[(string) $sid] = true;
                        }
                    }
                    foreach (array_chunk($emails, 1000) as $emailChunk) {
                        $ids = DB::table('global_shoppers')
                            ->whereNull('deleted_at')
                            ->whereIn(DB::raw('LOWER(email)'), $emailChunk)
                            ->pluck('id');
                        foreach ($ids as $sid) {
                            $shopperIdSet[(string) $sid] = true;
                        }
                    }
                    $shopperIds = array_keys($shopperIdSet);

                    if ($shopperIds !== []) {
                        foreach (array_chunk($shopperIds, 1000) as $sidChunk) {
                            $gsTokens = DB::table('global_shopper_push_tokens')
                                ->whereIn('shopper_id', $sidChunk)
                                ->pluck('token');
                            foreach ($gsTokens as $gt) {
                                $tok = trim((string) $gt);
                                if ($tok !== '') {
                                    $customerTokens[$tok] = true;
                                    $allTokens[$tok] = true;
                                }
                            }
                        }
                    }
                }
            }

            return [
                'customer_devices' => count($customerTokens),
                'rider_devices' => count($riderTokens),
                'store_devices' => count($storeTokens),
                'total_devices' => count($allTokens),
            ];
        });
    }
}
