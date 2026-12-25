<?php

namespace App\Jobs;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Platform\Http\Controllers\PlatformPushController;
use App\Modules\Platform\Services\FcmHttpV1Service;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Throwable;

class DispatchPushCampaignJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /** @var list<int> */
    public array $backoff = [15, 60, 180];

    public int $timeout = 180;

    public function __construct(public string $campaignId)
    {
        $this->onQueue('notifications');
    }

    public function handle(FcmHttpV1Service $fcm): void
    {
        app(TenantContext::class)->withoutTenantScope(function () use ($fcm): void {
            $campaign = DB::table('push_campaigns')->where('id', $this->campaignId)->first();
            if (! $campaign) {
                return;
            }

            $settings = DB::table('platform_push_settings')->first();
            $saRaw = PlatformPushController::decryptServiceAccount($settings?->service_account_json);
            $sa = $saRaw ? json_decode($saRaw, true) : null;

            $tenantId = (property_exists($campaign, 'tenant_id') && ! empty($campaign->tenant_id))
                ? (string) $campaign->tenant_id
                : null;
            $audience = strtolower(trim((string) (property_exists($campaign, 'audience') ? ($campaign->audience ?? '') : '')));
            if ($audience === '') {
                $audience = 'all';
            }
            $topic = trim((string) ($campaign->target_topic ?? 'all'));
            $targetPlatform = ! empty($campaign->target_platform) ? (string) $campaign->target_platform : null;

            /** @var array<string, array{source: string, id: string, token: string}> $targetsByToken */
            $targetsByToken = [];

            // 1. Collect eligible active tokens from `push_device_tokens`
            if (Schema::hasTable('push_device_tokens')) {
                $hasAppType = Schema::hasColumn('push_device_tokens', 'app_type');
                $selectCols = ['id', 'token', 'topics', 'customer_id', 'user_id'];
                if ($hasAppType) {
                    $selectCols[] = 'app_type';
                }

                $query = DB::table('push_device_tokens')->where('is_active', true);
                if ($tenantId !== null) {
                    $query->where('tenant_id', $tenantId);
                }
                if ($targetPlatform !== null) {
                    $query->where('platform', $targetPlatform);
                }

                $rows = $query->orderBy('id')->get($selectCols);

                foreach ($rows as $row) {
                    $tok = trim((string) ($row->token ?? ''));
                    if ($tok === '') {
                        continue;
                    }

                    $topics = is_string($row->topics ?? null) ? (json_decode($row->topics, true) ?: []) : [];
                    $appType = $hasAppType ? strtolower(trim((string) ($row->app_type ?? ''))) : '';

                    if (! $this->matchesAudience($audience, $appType, $row->customer_id ?? null, $row->user_id ?? null, $topics)) {
                        continue;
                    }

                    // For Super Admin topic-based campaigns (no tenant audience), preserve topic filtering
                    if ($tenantId === null && $topic !== '' && $topic !== 'all') {
                        if (! is_array($topics) || (! in_array($topic, $topics, true) && ! in_array('all', $topics, true))) {
                            continue;
                        }
                    }

                    $targetsByToken[$tok] = [
                        'source' => 'push_device_tokens',
                        'id' => (string) $row->id,
                        'token' => $tok,
                    ];
                }
            }

            // 2. Unify `global_shopper_push_tokens` (`user_app` shoppers) for `customers`, `segment`, or `all` audiences
            $includeGlobalShoppers = in_array($audience, ['all', 'customers', 'segment'], true)
                && ($tenantId !== null || in_array($topic, ['', 'all', 'customers', 'promotions', 'order_updates'], true));

            if (
                $includeGlobalShoppers
                && Schema::hasTable('global_shopper_push_tokens')
                && Schema::hasTable('global_shoppers')
            ) {
                $gsQuery = DB::table('global_shopper_push_tokens as gspt')
                    ->join('global_shoppers as gs', 'gs.id', '=', 'gspt.shopper_id')
                    ->whereNull('gs.deleted_at');

                if ($targetPlatform !== null) {
                    $gsQuery->where('gspt.platform', $targetPlatform);
                }

                if ($tenantId !== null) {
                    $tenantShopperIds = $this->resolveTenantLinkedGlobalShopperIds($tenantId);
                    if ($tenantShopperIds === []) {
                        $gsRows = collect();
                    } else {
                        $gsRows = $gsQuery
                            ->whereIn('gspt.shopper_id', $tenantShopperIds)
                            ->orderBy('gspt.id')
                            ->get(['gspt.id', 'gspt.token']);
                    }
                } else {
                    $gsRows = $gsQuery->orderBy('gspt.id')->get(['gspt.id', 'gspt.token']);
                }

                foreach ($gsRows as $gsRow) {
                    $tok = trim((string) ($gsRow->token ?? ''));
                    if ($tok !== '' && ! isset($targetsByToken[$tok])) {
                        $targetsByToken[$tok] = [
                            'source' => 'global_shopper_push_tokens',
                            'id' => (string) $gsRow->id,
                            'token' => $tok,
                        ];
                    }
                }
            }

            $eligible = array_values($targetsByToken);

            if ($eligible === []) {
                DB::table('push_campaigns')->where('id', $campaign->id)->update([
                    'status' => 'sent',
                    'sent_count' => 0,
                    'failed_count' => 0,
                    'sent_at' => now(),
                    'updated_at' => now(),
                ]);

                return;
            }

            if (! is_array($sa) || empty($sa['project_id']) || empty($sa['private_key'])) {
                DB::table('push_campaigns')->where('id', $campaign->id)->update([
                    'status' => 'failed',
                    'sent_count' => 0,
                    'failed_count' => count($eligible),
                    'updated_at' => now(),
                ]);

                return;
            }

            $payloadData = [
                'campaign_id' => (string) $campaign->id,
                'topic' => $topic !== '' ? $topic : $audience,
                'audience' => $audience,
                'type' => 'campaign_broadcast',
            ];
            if ($tenantId !== null) {
                $payloadData['tenant_id'] = $tenantId;
            }
            if (property_exists($campaign, 'image_url') && ! empty($campaign->image_url)) {
                $payloadData['image_url'] = (string) $campaign->image_url;
            }
            if (property_exists($campaign, 'deep_link') && ! empty($campaign->deep_link)) {
                $payloadData['deep_link'] = (string) $campaign->deep_link;
            }

            $sent = 0;
            $failed = 0;
            $stalePdtIds = [];
            $staleGsptIds = [];

            foreach ($eligible as $device) {
                $res = $fcm->sendToToken(
                    serviceAccount: $sa,
                    deviceToken: $device['token'],
                    title: (string) $campaign->title,
                    body: (string) $campaign->body,
                    data: $payloadData,
                );
                if (! empty($res['ok'])) {
                    $sent++;
                } else {
                    $failed++;
                    if (! empty($res['unregistered'])) {
                        if ($device['source'] === 'push_device_tokens') {
                            $stalePdtIds[] = $device['id'];
                        } elseif ($device['source'] === 'global_shopper_push_tokens') {
                            $staleGsptIds[] = $device['id'];
                        }
                    }
                }
            }

            if ($stalePdtIds !== []) {
                DB::table('push_device_tokens')
                    ->whereIn('id', $stalePdtIds)
                    ->update(['is_active' => false, 'updated_at' => now()]);
            }
            if ($staleGsptIds !== []) {
                DB::table('global_shopper_push_tokens')
                    ->whereIn('id', $staleGsptIds)
                    ->delete();
            }

            DB::table('push_campaigns')->where('id', $campaign->id)->update([
                'status' => $sent > 0 ? 'sent' : 'failed',
                'sent_count' => $sent,
                'failed_count' => $failed,
                'sent_at' => now(),
                'updated_at' => now(),
            ]);
        });
    }

    /**
     * @param  array<int, mixed>  $topics
     */
    private function matchesAudience(string $audience, string $appType, mixed $customerId, mixed $userId, array $topics): bool
    {
        if ($audience === '' || $audience === 'all') {
            return true;
        }

        if ($audience === 'customers' || $audience === 'segment') {
            return $appType === 'customer' || ! empty($customerId);
        }

        if ($audience === 'drivers') {
            return $appType === 'driver'
                || ($appType === '' && ! empty($userId) && (
                    in_array('driver_orders', $topics, true)
                    || in_array('driver_chat', $topics, true)
                    || in_array('fleet_trips', $topics, true)
                ));
        }

        if (in_array($audience, ['pos', 'staff', 'store'], true)) {
            $isDriver = $appType === 'driver'
                || ($appType === '' && ! empty($userId) && (
                    in_array('driver_orders', $topics, true)
                    || in_array('driver_chat', $topics, true)
                    || in_array('fleet_trips', $topics, true)
                ));
            if ($isDriver || $appType === 'customer' || ! empty($customerId)) {
                return false;
            }

            return in_array($appType, ['pos', 'staff', 'store'], true)
                || ($appType === '' && (
                    in_array('pos_orders', $topics, true)
                    || in_array('new_online_order', $topics, true)
                    || in_array('staff', $topics, true)
                    || in_array('staff_alerts', $topics, true)
                    || ! empty($userId)
                ));
        }

        return false;
    }

    /**
     * Resolve `global_shoppers.id` records linked to a specific tenant via customer CRM phone/email
     * or placed storefront orders so tenant broadcasts never leak cross-tenant.
     *
     * @return list<string>
     */
    private function resolveTenantLinkedGlobalShopperIds(string $tenantId): array
    {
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

        if ($phones === [] && $emails === []) {
            return [];
        }

        $idSet = [];
        foreach (array_chunk($phones, 1000) as $phoneChunk) {
            $ids = DB::table('global_shoppers')
                ->whereNull('deleted_at')
                ->whereIn('phone_e164', $phoneChunk)
                ->pluck('id');
            foreach ($ids as $sid) {
                $idSet[(string) $sid] = true;
            }
        }
        foreach (array_chunk($emails, 1000) as $emailChunk) {
            $ids = DB::table('global_shoppers')
                ->whereNull('deleted_at')
                ->whereIn(DB::raw('LOWER(email)'), $emailChunk)
                ->pluck('id');
            foreach ($ids as $sid) {
                $idSet[(string) $sid] = true;
            }
        }

        return array_keys($idSet);
    }

    public function failed(Throwable $e): void
    {
        Log::error('[DispatchPushCampaignJob] failed', [
            'campaign_id' => $this->campaignId,
            'error' => $e->getMessage(),
        ]);
        try {
            app(TenantContext::class)->withoutTenantScope(function (): void {
                DB::table('push_campaigns')->where('id', $this->campaignId)->update([
                    'status' => 'failed',
                    'updated_at' => now(),
                ]);
            });
        } catch (Throwable) {
        }
    }
}
