<?php

namespace App\Modules\Storefront\Http\Controllers;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Orders\Services\DeliveryPromiseService;
use App\Modules\Orders\Services\FulfillmentRouter;
use App\Modules\Promotions\Services\PromotionEngineService;
use App\Modules\Support\Http\Controllers\SupportTicketController;
use App\Modules\Tenancy\Http\Controllers\OrganizationBannerController;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Modules\Tenancy\Services\StoreAvailabilityService;
use App\Modules\Warehouse\Services\FulfillmentWarehouseResolver;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\BrandConfig;
use App\Support\ProductMedia;
use App\Support\Tenancy\OrganizationScope;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use App\Support\TenantSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class PublicShopController
{
    public function index(Request $request): JsonResponse
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($request): JsonResponse {
            $q = trim((string) $request->query('q', ''));
            $city = trim((string) $request->query('city', ''));
            $pincode = trim((string) $request->query('pincode', ''));
            $categoryFilter = trim((string) $request->query('category', ''));
            if (strtolower($categoryFilter) === 'all') {
                $categoryFilter = '';
            }

            $latRaw = $request->query('lat', $request->query('latitude'));
            $lngRaw = $request->query('lng', $request->query('longitude'));
            $userLat = is_numeric($latRaw) ? (float) $latRaw : null;
            $userLng = is_numeric($lngRaw) ? (float) $lngRaw : null;
            $hasCoords = $userLat !== null && $userLng !== null
                && $userLat >= -90.0 && $userLat <= 90.0
                && $userLng >= -180.0 && $userLng <= 180.0;

            $radiusRaw = $request->query('radius_km');
            $radiusKm = is_numeric($radiusRaw) && (float) $radiusRaw > 0 ? (float) $radiusRaw : null;

            $openNowRaw = $request->query('open_now');
            $openNowOnly = $openNowRaw !== null
                && in_array(strtolower(trim((string) $openNowRaw)), ['1', 'true', 'yes'], true);

            $sortParam = strtolower(trim((string) $request->query('sort', '')));
            if (! in_array($sortParam, ['distance', 'items', 'name'], true)) {
                $sortParam = $hasCoords ? 'distance' : 'items';
            }

            $likeOp = DB::getDriverName() === 'pgsql' ? 'ilike' : 'like';

            $query = Store::query()
                ->withoutGlobalScopes()
                ->join('tenants', 'tenants.id', '=', 'stores.tenant_id')
                ->where('tenants.status', 'active')
                ->whereNull('tenants.deleted_at')
                ->where('stores.status', 'active')
                ->whereNull('stores.deleted_at')
                ->whereNotNull('stores.public_slug')
                ->where(function ($qb): void {
                    $qb->whereNull('stores.location_role')
                        ->orWhereNotIn('stores.location_role', ['warehouse', 'dark_store'])
                        ->orWhere(function ($w): void {
                            $w->whereIn('stores.location_role', ['warehouse', 'dark_store'])
                                ->where('stores.accepts_online_orders', true)
                                ->where(function ($wt): void {
                                    $wt->whereNull('stores.warehouse_type')
                                        ->orWhere('stores.warehouse_type', '!=', 'in_store_hub');
                                });
                        });
                });

            if ($city !== '') {
                $query->where(function ($qb) use ($city, $likeOp): void {
                    $qb->where('stores.city', $likeOp, "%{$city}%")
                        ->orWhere('stores.address_line', $likeOp, "%{$city}%")
                        ->orWhere('stores.pincode', $likeOp, "%{$city}%");
                });
            }

            if ($q !== '') {
                $query->where(function ($qb) use ($q, $likeOp): void {
                    $qb->where('stores.name', $likeOp, "%{$q}%")
                        ->orWhere('stores.public_slug', $likeOp, "%{$q}%")
                        ->orWhere('stores.city', $likeOp, "%{$q}%")
                        ->orWhere('stores.address_line', $likeOp, "%{$q}%")
                        ->orWhere('stores.pincode', $likeOp, "%{$q}%");
                });
            }

            $selectCols = [
                'stores.id',
                'stores.tenant_id',
                'stores.name',
                'stores.public_slug',
                'stores.address_line',
                'stores.city',
                'stores.pincode',
                'stores.lat',
                'stores.lng',
                'stores.timezone',
                'stores.settings',
                'stores.location_role',
                'stores.warehouse_type',
                'stores.service_radius_km',
                'stores.serviceable_pincodes',
                'stores.accepts_online_orders',
                'tenants.settings as tenant_settings_raw',
            ];

            $stores = $query->limit(250)->get($selectCols);

            $storeIds = $stores->pluck('id')->map(static fn ($id): string => (string) $id)->values()->all();
            $tenantIds = $stores->pluck('tenant_id')->map(static fn ($id): string => (string) $id)->unique()->values()->all();

            // PERF-01 / DB-38: Constant batched queries (<= 4 queries total, zero N+1)
            $itemCountsByStore = $storeIds === []
                ? collect()
                : DB::table('store_items')
                    ->whereIn('store_id', $storeIds)
                    ->whereNull('deleted_at')
                    ->groupBy('store_id')
                    ->selectRaw('store_id, COUNT(*) as total_count, SUM(CASE WHEN online_visible THEN 1 ELSE 0 END) as online_count')
                    ->get()
                    ->keyBy('store_id');

            $gatewaysByStore = [];
            $gatewaysByTenant = [];
            if ($storeIds !== [] || $tenantIds !== []) {
                $gwRows = DB::table('payment_gateways')
                    ->where('status', 'active')
                    ->where(function ($qb) use ($storeIds, $tenantIds): void {
                        if ($storeIds !== []) {
                            $qb->whereIn('store_id', $storeIds);
                        }
                        if ($tenantIds !== []) {
                            $qb->orWhereIn('tenant_id', $tenantIds);
                        }
                    })
                    ->get(['store_id', 'tenant_id', 'provider']);

                foreach ($gwRows as $gw) {
                    $prov = (string) $gw->provider;
                    if (! empty($gw->store_id)) {
                        $gatewaysByStore[(string) $gw->store_id][$prov] = true;
                    }
                    if (! empty($gw->tenant_id)) {
                        $gatewaysByTenant[(string) $gw->tenant_id][$prov] = true;
                    }
                }
            }

            $zoneMatchStoreIds = [];
            if ($pincode !== '' && $storeIds !== [] && Schema::hasTable('delivery_zones')) {
                $zoneMatchStoreIds = array_flip(
                    DB::table('delivery_zones')
                        ->whereIn('store_id', $storeIds)
                        ->where('pincode', $pincode)
                        ->pluck('store_id')
                        ->map(static fn ($id): string => (string) $id)
                        ->all()
                );
            }

            $fulfillmentRouter = app(FulfillmentRouter::class);
            $deliveryPromiseService = app(DeliveryPromiseService::class);

            $tenantSettingsByTid = [];
            foreach ($stores as $stRow) {
                $rawTs = $stRow->getAttribute('tenant_settings_raw');
                $tenantSettingsByTid[(string) $stRow->tenant_id] = ! empty($rawTs)
                    ? (is_string($rawTs) ? (json_decode($rawTs, true) ?: []) : (array) $rawTs)
                    : [];
            }
            $poolAvailabilityByStoreId = $fulfillmentRouter->evaluatePoolAvailabilityBatch(
                $stores,
                $tenantSettingsByTid,
                null,
                $pincode !== '' ? $pincode : null,
                $hasCoords ? $userLat : null,
                $hasCoords ? $userLng : null,
            );

            $enriched = [];
            foreach ($stores as $store) {
                $settings = is_array($store->settings) ? $store->settings : [];
                $onlineStore = is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [];
                $onlineBasics = is_array($onlineStore['basics'] ?? null) ? $onlineStore['basics'] : [];

                // Skip stores that explicitly disabled online store ordering
                if (($onlineBasics['enabled'] ?? true) === false) {
                    continue;
                }

                $rawTenantSettings = $store->getAttribute('tenant_settings_raw');
                $tenantSettings = [];
                if (! empty($rawTenantSettings)) {
                    $tenantSettings = is_string($rawTenantSettings)
                        ? (json_decode($rawTenantSettings, true) ?: [])
                        : (array) $rawTenantSettings;
                }

                $isWarehouseNode = in_array(strtolower(trim((string) ($store->location_role ?? 'store'))), ['warehouse', 'dark_store'], true);
                if ($isWarehouseNode) {
                    $tProfile = is_array($tenantSettings['profile'] ?? null) ? $tenantSettings['profile'] : [];
                    $rawFulfillSource = strtolower(trim((string) ($tProfile['online_fulfillment_source'] ?? ($tenantSettings['online_fulfillment_source'] ?? 'stores'))));
                    if (! in_array($rawFulfillSource, ['warehouses', 'dark_stores', 'smart_auto', 'warehouse_then_store', 'dark_store_then_store'], true)) {
                        continue;
                    }
                }

                if ($pincode !== '') {
                    $allPins = [];
                    $whCfg = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];
                    foreach ([$store->serviceable_pincodes ?? null, $whCfg['serviceable_pincodes'] ?? null, $settings['serviceable_pincodes'] ?? null] as $rawPins) {
                        if (is_array($rawPins)) {
                            foreach ($rawPins as $p) {
                                $cp = trim((string) $p);
                                if ($cp !== '') {
                                    $allPins[] = $cp;
                                }
                            }
                        } elseif (is_string($rawPins) && trim($rawPins) !== '') {
                            foreach (preg_split('/[\s,;]+/', trim($rawPins)) ?: [] as $p) {
                                $cp = trim($p);
                                if ($cp !== '') {
                                    $allPins[] = $cp;
                                }
                            }
                        }
                    }
                    $pinMatched = trim((string) ($store->pincode ?? '')) === $pincode
                        || in_array($pincode, $allPins, true)
                        || isset($zoneMatchStoreIds[(string) $store->id]);
                    if (! $pinMatched) {
                        continue;
                    }
                }

                $storeCategory = $this->resolveStoreCategory($settings, $tenantSettings);
                if ($categoryFilter !== '' && ! str_contains(mb_strtolower($storeCategory), mb_strtolower($categoryFilter))) {
                    continue;
                }

                [$storeLat, $storeLng] = $this->resolveStoreCoordinates($store, $settings);
                $distanceKm = ($hasCoords && $storeLat !== null && $storeLng !== null)
                    ? $this->haversineKm($userLat, $userLng, $storeLat, $storeLng)
                    : null;

                if ($hasCoords && $radiusKm !== null) {
                    if ($distanceKm === null || $distanceKm > $radiusKm) {
                        continue;
                    }
                }

                $whCfgForRad = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];
                $storeServiceRadiusRaw = $store->service_radius_km
                    ?? ($whCfgForRad['delivery_radius_km'] ?? ($settings['delivery_radius_km'] ?? null));
                $storeServiceRadius = is_numeric($storeServiceRadiusRaw) && (float) $storeServiceRadiusRaw > 0
                    ? (float) $storeServiceRadiusRaw
                    : null;
                if ($hasCoords && $storeServiceRadius !== null && $distanceKm !== null && $distanceKm > $storeServiceRadius + 0.0001) {
                    continue;
                }

                $avail = $poolAvailabilityByStoreId[(string) $store->id] ?? $fulfillmentRouter->evaluatePoolAvailability(
                    $store,
                    null,
                    $pincode !== '' ? $pincode : null,
                    $hasCoords ? $userLat : null,
                    $hasCoords ? $userLng : null,
                );
                $isOpenNow = (bool) ($avail['open_now'] ?? true);
                if ($openNowOnly && ! $isOpenNow) {
                    continue;
                }

                $promiseCfg = $deliveryPromiseService->configForStore($store);
                $promiseComputed = $deliveryPromiseService->computeForOrder($store);
                $etaMinutes = $promiseCfg['mode'] === 'minutes' ? (int) $promiseCfg['max_minutes'] : null;
                $deliveryPromise = array_merge($promiseCfg, $promiseComputed, [
                    'label' => $promiseCfg['summary_label'],
                    'eta_minutes' => $etaMinutes,
                ]);

                $displayName = $onlineBasics['storeName']
                    ?? ($settings['tenant']['tradeName'] ?? $store->name);
                $customPath = trim((string) ($onlineBasics['storeUrlPath'] ?? ''));
                $resolvedSlug = $customPath !== '' ? $customPath : $store->public_slug;
                $countRow = $itemCountsByStore->get($store->id);
                $itemsCount = $countRow ? (int) $countRow->online_count : 0;
                $totalCount = $countRow ? (int) $countRow->total_count : 0;

                $mergedGateways = array_keys(
                    ($gatewaysByStore[(string) $store->id] ?? [])
                    + ($gatewaysByTenant[(string) $store->tenant_id] ?? [])
                );

                $bannerUrl = $onlineStore['theme']['heroBannerUrl']
                    ?? ($onlineStore['branding']['bannerUrl'] ?? null);
                if (! $bannerUrl && is_array($onlineStore['banners'] ?? null) && ! empty($onlineStore['banners'][0])) {
                    $firstBanner = $onlineStore['banners'][0];
                    if (is_array($firstBanner)) {
                        $bannerUrl = $firstBanner['image_url'] ?? ($firstBanner['image'] ?? ($firstBanner['url'] ?? null));
                    }
                }

                $logoUrl = $onlineStore['branding']['logoUrl']
                    ?? ($onlineStore['theme']['logoUrl']
                        ?? ($settings['logo_url']
                            ?? ($settings['tenant']['logoUrl']
                                ?? ($tenantSettings['logo_url'] ?? null))));

                $accentColor = $onlineStore['branding']['primaryColor']
                    ?? ($onlineStore['theme']['primaryColor'] ?? null);

                $openStatusLabel = $isOpenNow
                    ? 'Open Now'
                    : ($avail['next_open_label'] ?: 'Closed');

                $showLiveMap = (bool) ($tenantSettings['profile']['show_tracking_live_map']
                    ?? ($tenantSettings['show_tracking_live_map'] ?? true));
                $deliveryFeePaise = (int) ($onlineStore['delivery']['flatFeePaise']
                    ?? ($onlineStore['shipping']['flat_fee_paise'] ?? 0));
                $freeDeliveryAbove = isset($onlineStore['delivery']['freeAbovePaise'])
                    ? (int) $onlineStore['delivery']['freeAbovePaise']
                    : (isset($onlineStore['shipping']['free_above_paise']) ? (int) $onlineStore['shipping']['free_above_paise'] : null);

                $enriched[] = [
                    '_total_count' => $totalCount,
                    '_is_warehouse' => $isWarehouseNode,
                    'id' => (string) $store->id,
                    'tenant_id' => (string) $store->tenant_id,
                    'name' => is_string($displayName) && trim($displayName) !== '' ? trim($displayName) : (string) $store->name,
                    'location_role' => $isWarehouseNode ? 'warehouse' : 'store',
                    'public_slug' => (string) $resolvedSlug,
                    'raw_public_slug' => (string) $store->public_slug,
                    'address_line' => $store->address_line ?: ($settings['tenant']['registeredAddress'] ?? null),
                    'city' => $store->city,
                    'pincode' => $store->pincode,
                    'lat' => $storeLat,
                    'lng' => $storeLng,
                    'distance_km' => $distanceKm,
                    'service_radius_km' => $store->service_radius_km !== null ? (float) $store->service_radius_km : null,
                    'open_now' => $isOpenNow,
                    'is_open' => $isOpenNow,
                    'open_status_label' => $openStatusLabel,
                    'next_open_label' => $avail['next_open_label'] ?? null,
                    'hours_label' => $avail['hours_label'] ?? null,
                    'closed_message' => $avail['closed_message'] ?? null,
                    'allow_scheduled_orders_when_closed' => (bool) ($avail['allow_scheduled_orders_when_closed'] ?? false),
                    'category' => $storeCategory,
                    'logo_url' => $logoUrl,
                    'banner_url' => $bannerUrl,
                    'accent_color' => is_string($accentColor) && trim($accentColor) !== '' ? trim($accentColor) : null,
                    'delivery_promise' => $deliveryPromise,
                    'delivery_promise_label' => $promiseCfg['summary_label'],
                    'eta_minutes' => $etaMinutes,
                    'delivery_fee_paise' => max(0, $deliveryFeePaise),
                    'free_delivery_above_paise' => $freeDeliveryAbove,
                    'show_live_map' => $showLiveMap,
                    'items_count' => $itemsCount,
                    'active_gateways' => $mergedGateways,
                ];
            }

            // Deduplicate standalone darkstores: suppress a darkstore when the same tenant already has a matched
            // retail store in the same city / within 60 km, while surfacing darkstore-only cities cleanly!
            $retailByTenant = [];
            foreach ($enriched as $entry) {
                if (empty($entry['_is_warehouse'])) {
                    $retailByTenant[$entry['tenant_id']][] = $entry;
                }
            }
            $enriched = array_values(array_filter($enriched, function (array $entry) use ($retailByTenant): bool {
                if (empty($entry['_is_warehouse'])) {
                    return true;
                }
                $peerRetail = $retailByTenant[$entry['tenant_id']] ?? [];
                if ($peerRetail === []) {
                    return true;
                }
                $wCity = strtolower(trim((string) ($entry['city'] ?? '')));
                $wLat = is_numeric($entry['lat'] ?? null) ? (float) $entry['lat'] : null;
                $wLng = is_numeric($entry['lng'] ?? null) ? (float) $entry['lng'] : null;

                foreach ($peerRetail as $r) {
                    $rLat = is_numeric($r['lat'] ?? null) ? (float) $r['lat'] : null;
                    $rLng = is_numeric($r['lng'] ?? null) ? (float) $r['lng'] : null;
                    if ($wLat !== null && $wLng !== null && $rLat !== null && $rLng !== null) {
                        if ($this->haversineKm($wLat, $wLng, $rLat, $rLng) <= FulfillmentRouter::MULTI_CITY_DISTANCE_KM) {
                            return false;
                        }

                        continue;
                    }
                    $rCity = strtolower(trim((string) ($r['city'] ?? '')));
                    if ($wCity === '' || $rCity === '' || $wCity === $rCity) {
                        return false;
                    }
                }

                return true;
            }));

            usort($enriched, static function (array $a, array $b) use ($sortParam, $hasCoords): int {
                if ($sortParam === 'distance' && $hasCoords) {
                    $da = $a['distance_km'] ?? INF;
                    $db = $b['distance_km'] ?? INF;
                    if ($da !== $db) {
                        return $da <=> $db;
                    }

                    return ($b['items_count'] <=> $a['items_count']) ?: strcasecmp($a['name'], $b['name']);
                }

                if ($sortParam === 'name') {
                    return strcasecmp($a['name'], $b['name']);
                }

                // Default 'items' sort: preserves existing total_count desc ordering
                return ($b['_total_count'] <=> $a['_total_count'])
                    ?: ($b['items_count'] <=> $a['items_count'])
                    ?: strcasecmp($a['name'], $b['name']);
            });

            $rows = array_map(static function (array $row): array {
                unset($row['_total_count'], $row['_is_warehouse']);

                return $row;
            }, $enriched);

            return ApiResponse::ok($rows);
        });
    }

    /**
     * GET /api/v1/public/marketplace/items
     * Cross-store public product search across active retail stores (PG18 + SQLite compatible).
     */
    public function marketplaceItems(Request $request): JsonResponse
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($request): JsonResponse {
            $q = trim((string) $request->query('q', ''));
            $city = trim((string) $request->query('city', ''));
            $pincode = trim((string) $request->query('pincode', ''));
            $categoryFilter = trim((string) $request->query('category', ''));
            if (strtolower($categoryFilter) === 'all') {
                $categoryFilter = '';
            }

            $latRaw = $request->query('lat', $request->query('latitude'));
            $lngRaw = $request->query('lng', $request->query('longitude'));
            $userLat = is_numeric($latRaw) ? (float) $latRaw : null;
            $userLng = is_numeric($lngRaw) ? (float) $lngRaw : null;
            $hasCoords = $userLat !== null && $userLng !== null
                && $userLat >= -90.0 && $userLat <= 90.0
                && $userLng >= -180.0 && $userLng <= 180.0;

            $radiusRaw = $request->query('radius_km');
            $radiusKm = is_numeric($radiusRaw) && (float) $radiusRaw > 0 ? (float) $radiusRaw : null;

            $page = max(1, (int) $request->query('page', 1));
            $perPage = max(1, min(50, (int) $request->query('per_page', 24)));

            $likeOp = DB::getDriverName() === 'pgsql' ? 'ilike' : 'like';
            $catalogProducts = DB::getDriverName() === 'pgsql' ? 'catalog.products' : 'catalog_products';

            // 1. Resolve eligible active retail stores first (cleanly handles proximity, pincode, city & availability)
            $storeQuery = Store::query()
                ->withoutGlobalScopes()
                ->join('tenants', 'tenants.id', '=', 'stores.tenant_id')
                ->where('tenants.status', 'active')
                ->whereNull('tenants.deleted_at')
                ->where('stores.status', 'active')
                ->whereNull('stores.deleted_at')
                ->whereNotNull('stores.public_slug')
                ->where(function ($qb): void {
                    $qb->whereNull('stores.location_role')
                        ->orWhereNotIn('stores.location_role', ['warehouse', 'dark_store']);
                });

            if ($city !== '') {
                $storeQuery->where(function ($qb) use ($city, $likeOp): void {
                    $qb->where('stores.city', $likeOp, "%{$city}%")
                        ->orWhere('stores.address_line', $likeOp, "%{$city}%")
                        ->orWhere('stores.pincode', $likeOp, "%{$city}%");
                });
            }

            $storeCols = [
                'stores.id',
                'stores.tenant_id',
                'stores.name',
                'stores.public_slug',
                'stores.city',
                'stores.pincode',
                'stores.lat',
                'stores.lng',
                'stores.timezone',
                'stores.settings',
                'stores.serviceable_pincodes',
                'tenants.settings as tenant_settings_raw',
            ];

            $candidateStores = $storeQuery->limit(250)->get($storeCols);
            if ($candidateStores->isEmpty()) {
                return ApiResponse::paginated([], 0, $page, $perPage);
            }

            $candStoreIds = $candidateStores->pluck('id')->map(static fn ($id): string => (string) $id)->all();

            $zoneMatchStoreIds = [];
            if ($pincode !== '' && Schema::hasTable('delivery_zones')) {
                $zoneMatchStoreIds = array_flip(
                    DB::table('delivery_zones')
                        ->whereIn('store_id', $candStoreIds)
                        ->where('pincode', $pincode)
                        ->pluck('store_id')
                        ->map(static fn ($id): string => (string) $id)
                        ->all()
                );
            }

            $fulfillmentRouter = app(FulfillmentRouter::class);
            $searchTenantSettingsByTid = [];
            foreach ($candidateStores as $csRow) {
                $rawTs = $csRow->getAttribute('tenant_settings_raw');
                $searchTenantSettingsByTid[(string) $csRow->tenant_id] = ! empty($rawTs)
                    ? (is_string($rawTs) ? (json_decode($rawTs, true) ?: []) : (array) $rawTs)
                    : [];
            }
            $searchPoolAvailByStoreId = $fulfillmentRouter->evaluatePoolAvailabilityBatch($candidateStores, $searchTenantSettingsByTid);
            $storeMetaById = [];

            foreach ($candidateStores as $store) {
                $settings = is_array($store->settings) ? $store->settings : [];
                $onlineStore = is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [];
                $onlineBasics = is_array($onlineStore['basics'] ?? null) ? $onlineStore['basics'] : [];

                if (($onlineBasics['enabled'] ?? true) === false) {
                    continue;
                }

                if ($pincode !== '') {
                    $serviceablePins = is_array($store->serviceable_pincodes) ? $store->serviceable_pincodes : [];
                    $pinMatched = trim((string) ($store->pincode ?? '')) === $pincode
                        || in_array($pincode, array_map('strval', $serviceablePins), true)
                        || isset($zoneMatchStoreIds[(string) $store->id]);
                    if (! $pinMatched) {
                        continue;
                    }
                }

                [$storeLat, $storeLng] = $this->resolveStoreCoordinates($store, $settings);
                $distanceKm = ($hasCoords && $storeLat !== null && $storeLng !== null)
                    ? $this->haversineKm($userLat, $userLng, $storeLat, $storeLng)
                    : null;

                if ($hasCoords && $radiusKm !== null) {
                    if ($distanceKm === null || $distanceKm > $radiusKm) {
                        continue;
                    }
                }

                $rawTenantSettings = $store->getAttribute('tenant_settings_raw');
                $tenantSettings = [];
                if (! empty($rawTenantSettings)) {
                    $tenantSettings = is_string($rawTenantSettings)
                        ? (json_decode($rawTenantSettings, true) ?: [])
                        : (array) $rawTenantSettings;
                }

                $avail = $searchPoolAvailByStoreId[(string) $store->id] ?? $fulfillmentRouter->evaluatePoolAvailability($store);
                $displayName = $onlineBasics['storeName']
                    ?? ($settings['tenant']['tradeName'] ?? $store->name);
                $customPath = trim((string) ($onlineBasics['storeUrlPath'] ?? ''));
                $resolvedSlug = $customPath !== '' ? $customPath : $store->public_slug;
                $logoUrl = $onlineStore['branding']['logoUrl']
                    ?? ($onlineStore['theme']['logoUrl']
                        ?? ($settings['logo_url']
                            ?? ($settings['tenant']['logoUrl']
                                ?? ($tenantSettings['logo_url'] ?? null))));

                $storeMetaById[(string) $store->id] = [
                    'store_id' => (string) $store->id,
                    'store_slug' => (string) $resolvedSlug,
                    'store_name' => is_string($displayName) && trim($displayName) !== '' ? trim($displayName) : (string) $store->name,
                    'store_logo_url' => $logoUrl,
                    'store_category' => $this->resolveStoreCategory($settings, $tenantSettings),
                    'distance_km' => $distanceKm,
                    'open_now' => (bool) ($avail['open_now'] ?? true),
                ];
            }

            if ($storeMetaById === []) {
                return ApiResponse::paginated([], 0, $page, $perPage);
            }

            if ($hasCoords) {
                uasort($storeMetaById, static fn (array $a, array $b): int => ($a['distance_km'] ?? INF) <=> ($b['distance_km'] ?? INF));
            }

            $eligibleStoreIds = array_keys($storeMetaById);

            // 2. Query active, online-visible items across all eligible retail stores
            $itemQuery = DB::table('store_items as si')
                ->leftJoin($catalogProducts.' as mp', 'mp.id', '=', 'si.master_product_id')
                ->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id')
                ->leftJoin('tenant_categories as tsc', 'tsc.id', '=', 'si.sub_category_id')
                ->leftJoin('tenant_brands as tb', 'tb.id', '=', 'si.brand_id')
                ->leftJoin('tenant_units as tu', 'tu.id', '=', 'si.unit_id')
                ->whereIn('si.store_id', $eligibleStoreIds)
                ->where('si.online_visible', true)
                ->whereNull('si.deleted_at')
                ->where(function ($qb): void {
                    $qb->whereNull('si.status')->orWhere('si.status', 'active');
                })
                ->where(function ($qb): void {
                    $qb->whereNull('si.category_id')
                        ->orWhere(function ($c): void {
                            $c->where(function ($s): void {
                                $s->whereNull('tc.status')->orWhere('tc.status', '!=', 'inactive');
                            })->where(function ($v): void {
                                $v->whereNull('tc.online_visible')->orWhere('tc.online_visible', true);
                            });
                        });
                })
                ->where(function ($qb): void {
                    $qb->whereNull('si.sub_category_id')
                        ->orWhere(function ($c): void {
                            $c->where(function ($s): void {
                                $s->whereNull('tsc.status')->orWhere('tsc.status', '!=', 'inactive');
                            })->where(function ($v): void {
                                $v->whereNull('tsc.online_visible')->orWhere('tsc.online_visible', true);
                            });
                        });
                })
                ->where(function ($qb): void {
                    $qb->whereNull('si.brand_id')
                        ->orWhereNull('tb.status')
                        ->orWhere('tb.status', '!=', 'inactive');
                });

            if (Schema::hasColumn('store_items', 'is_available')) {
                $itemQuery->where(function ($qb): void {
                    $qb->whereNull('si.is_available')->orWhere('si.is_available', true);
                });
            }

            if ($categoryFilter !== '') {
                $catPattern = '%'.$categoryFilter.'%';
                $matchingStoreIdsForCategory = array_keys(array_filter(
                    $storeMetaById,
                    static fn (array $m): bool => str_contains(mb_strtolower($m['store_category']), mb_strtolower($categoryFilter))
                ));

                $itemQuery->where(function ($qb) use ($likeOp, $catPattern, $matchingStoreIdsForCategory): void {
                    $qb->where('tc.name', $likeOp, $catPattern);
                    if ($matchingStoreIdsForCategory !== []) {
                        $qb->orWhereIn('si.store_id', $matchingStoreIdsForCategory);
                    }
                });
            }

            if ($q !== '') {
                $pattern = '%'.$q.'%';
                $matchingStoreIdsByName = array_keys(array_filter(
                    $storeMetaById,
                    static fn (array $m): bool => str_contains(mb_strtolower($m['store_name']), mb_strtolower($q))
                ));

                $itemQuery->where(function ($qb) use ($likeOp, $pattern, $matchingStoreIdsByName): void {
                    $qb->where('si.name_override', $likeOp, $pattern)
                        ->orWhere('mp.name', $likeOp, $pattern)
                        ->orWhere('si.sku', $likeOp, $pattern)
                        ->orWhere('tc.name', $likeOp, $pattern)
                        ->orWhere('tb.name', $likeOp, $pattern);
                    if ($matchingStoreIdsByName !== []) {
                        $qb->orWhereIn('si.store_id', $matchingStoreIdsByName);
                    }
                });
            }

            $total = (clone $itemQuery)->count();
            if ($total === 0) {
                return ApiResponse::paginated([], 0, $page, $perPage);
            }

            $orderedQuery = clone $itemQuery;
            if ($hasCoords) {
                $rankedStoreIds = array_slice($eligibleStoreIds, 0, 100);
                if ($rankedStoreIds !== []) {
                    $caseParts = [];
                    foreach ($rankedStoreIds as $idx => $sId) {
                        $caseParts[] = 'WHEN ? THEN '.(int) $idx;
                    }
                    $orderedQuery->orderByRaw('CASE si.store_id '.implode(' ', $caseParts).' ELSE 9999 END ASC', $rankedStoreIds);
                }
            }

            $itemSelect = [
                'si.id',
                'si.tenant_id',
                'si.store_id',
                'si.sku',
                'si.name_override',
                'si.image',
                'si.image_url',
                'si.details',
                'si.track_stock',
                'si.is_available',
                'mp.name as master_name',
                'mp.image_url as master_image_url',
                'mp.reference_mrp_paise as master_reference_mrp_paise',
                'tc.name as category_name',
                'tb.name as brand_name',
                'tu.short_name as unit_short',
            ];
            if (Schema::hasColumn('store_items', 'is_returnable')) {
                $itemSelect[] = 'si.is_returnable';
            }
            if (Schema::hasColumn('store_items', 'return_window_days')) {
                $itemSelect[] = 'si.return_window_days';
            }

            $items = $orderedQuery
                ->orderByRaw('COALESCE(si.name_override, mp.name, si.sku) ASC')
                ->orderBy('si.id')
                ->forPage($page, $perPage)
                ->get($itemSelect);

            $itemIds = $items->pluck('id')->map(static fn ($id): string => (string) $id)->values()->all();
            $latestPrices = [];
            if ($itemIds !== []) {
                $customerAuth = app(StorefrontCustomerAuthService::class);
                $itemsByTenant = $items->groupBy(static fn (object $it): string => (string) $it->tenant_id);
                foreach ($itemsByTenant as $tid => $tenantItems) {
                    $tenantIdStr = (string) $tid;
                    $tenantItemIds = $tenantItems->pluck('id')->map(static fn ($id): string => (string) $id)->values()->all();
                    $authCustomerId = null;
                    try {
                        $resolvedAuth = $customerAuth->resolveForTenant($request, $tenantIdStr, null);
                        if (! empty($resolvedAuth['customer']?->id)) {
                            $authCustomerId = (string) $resolvedAuth['customer']->id;
                        }
                    } catch (\Throwable) {
                        $authCustomerId = null;
                    }
                    $onlinePriceListId = ActiveItemPrice::resolvePriceListId($tenantIdStr, $authCustomerId, 'online');
                    foreach (ActiveItemPrice::forItems($tenantItemIds, null, $onlinePriceListId) as $iid => $pRow) {
                        $latestPrices[$iid] = $pRow;
                    }
                }
            }

            $balances = $itemIds === []
                ? collect()
                : DB::table('stock_balances')
                    ->whereIn('store_item_id', $itemIds)
                    ->get(['store_id', 'store_item_id', 'on_hand', 'reserved'])
                    ->mapWithKeys(static fn ($b): array => [
                        ((string) $b->store_id).':'.((string) $b->store_item_id) => max(0.0, (float) $b->on_hand - (float) ($b->reserved ?? 0)),
                    ]);

            $rows = $items->map(static function (object $item) use ($latestPrices, $balances, $storeMetaById): array {
                $itemId = (string) $item->id;
                $storeId = (string) $item->store_id;
                $meta = $storeMetaById[$storeId] ?? [];
                $price = $latestPrices[$itemId] ?? null;

                $rawDetails = [];
                if (! empty($item->details)) {
                    $rawDetails = is_string($item->details)
                        ? (json_decode($item->details, true) ?: [])
                        : (array) $item->details;
                }

                $firstDetailImage = ProductMedia::firstDetailImage($rawDetails);

                $image = $item->image
                    ?: ($item->image_url
                        ?: ($rawDetails['image']
                            ?? ($firstDetailImage
                                ?? ($item->master_image_url ?? null))));

                $galleryImages = ProductMedia::mergeGallery(
                    is_string($item->image ?? null) ? $item->image : null,
                    is_string($item->image_url ?? null) ? $item->image_url : null,
                    $rawDetails,
                    is_string($item->master_image_url ?? null) ? $item->master_image_url : null,
                );

                $isFashion = ! empty($rawDetails['fashion_enabled']) || ! empty($rawDetails['is_fashion_item']);
                $details = [];
                if ($rawDetails !== []) {
                    $details = [
                        'description' => isset($rawDetails['description']) && is_string($rawDetails['description']) ? Str::limit($rawDetails['description'], 500) : null,
                        'type' => $rawDetails['type'] ?? null,
                        'product_type' => $rawDetails['product_type'] ?? ($rawDetails['type'] ?? null),
                        'tax_type' => $rawDetails['tax_type'] ?? null,
                        'is_fashion_item' => $isFashion,
                        'fashion_enabled' => $isFashion,
                        'fashion_category' => $isFashion ? ($rawDetails['fashion_category'] ?? null) : null,
                        'tryon_enabled' => $isFashion && ! empty($rawDetails['tryon_enabled']),
                        'tryon_garment_id' => $isFashion ? ($rawDetails['tryon_garment_id'] ?? null) : null,
                        'tryon_category' => $isFashion ? ($rawDetails['tryon_category'] ?? null) : null,
                        'tryon_cutout_url' => $isFashion ? ($rawDetails['tryon_cutout_url'] ?? null) : null,
                        'fabric' => $isFashion ? ($rawDetails['fabric'] ?? null) : null,
                        'fit_type' => $isFashion ? ($rawDetails['fit_type'] ?? null) : null,
                        'gender' => $isFashion ? ($rawDetails['gender'] ?? null) : null,
                        'sizes' => $isFashion ? ($rawDetails['sizes'] ?? null) : null,
                        'colors' => $isFashion ? ($rawDetails['colors'] ?? null) : null,
                        'pattern' => $isFashion ? ($rawDetails['pattern'] ?? null) : null,
                        'sleeve_neckline' => $isFashion ? ($rawDetails['sleeve_neckline'] ?? null) : null,
                        'care_instructions' => $isFashion ? ($rawDetails['care_instructions'] ?? null) : null,
                        'season_occasion' => $isFashion ? ($rawDetails['season_occasion'] ?? null) : null,
                        'size_guide_note' => $isFashion ? ($rawDetails['size_guide_note'] ?? null) : null,
                        'dietary_type' => $rawDetails['dietary_type'] ?? null,
                        'modifiers' => is_array($rawDetails['modifiers'] ?? null) ? $rawDetails['modifiers'] : [],
                    ];
                }

                $resolvedDescription = null;
                if (isset($rawDetails['description']) && is_string($rawDetails['description']) && trim($rawDetails['description']) !== '') {
                    $resolvedDescription = trim($rawDetails['description']);
                } elseif (isset($rawDetails['note']) && is_string($rawDetails['note']) && trim($rawDetails['note']) !== '') {
                    $resolvedDescription = trim($rawDetails['note']);
                }

                $sellingPaise = $price ? (int) $price->selling_price_paise : 0;
                $mrpPaise = ($price && $price->mrp_paise !== null) ? (int) $price->mrp_paise : null;
                $masterRefMrp = isset($item->master_reference_mrp_paise) && $item->master_reference_mrp_paise !== null
                    ? (int) $item->master_reference_mrp_paise
                    : null;
                if ($sellingPaise > 0 && ($mrpPaise === null || $mrpPaise <= $sellingPaise) && $masterRefMrp !== null && $masterRefMrp > $sellingPaise) {
                    $mrpPaise = $masterRefMrp;
                }

                $trackStock = (bool) ($item->track_stock ?? true);
                $onHand = (float) ($balances->get($storeId.':'.$itemId) ?? 0.0);
                $isAvailable = (bool) ($item->is_available ?? true);
                $inStock = $isAvailable && (! $trackStock || $onHand > 0);

                $soldBy = strtolower(trim((string) ($rawDetails['sold_by'] ?? ''))) === 'weight'
                    || in_array(strtolower(trim((string) ($rawDetails['product_type'] ?? $rawDetails['type'] ?? ''))), ['weighted', 'loose', 'weight'], true)
                    ? 'weight'
                    : 'unit';

                $name = $item->name_override ?: ($item->master_name ?: ($item->sku ?: 'Catalog Item'));

                return [
                    'id' => $itemId,
                    'store_item_id' => $itemId,
                    'name' => (string) $name,
                    'sku' => (string) $item->sku,
                    'image' => $image,
                    'gallery' => $galleryImages,
                    'description' => $resolvedDescription,
                    'variant_group_id' => $rawDetails['variant_group_id'] ?? null,
                    'variant_label' => $rawDetails['variant_label'] ?? null,
                    'variant_parent_name' => $rawDetails['variant_parent_name'] ?? null,
                    'is_returnable' => property_exists($item, 'is_returnable') ? (bool) ($item->is_returnable ?? true) : true,
                    'return_window_days' => (property_exists($item, 'return_window_days') && $item->return_window_days !== null)
                        ? (int) $item->return_window_days
                        : null,
                    'details' => $details,
                    'selling_price_paise' => $sellingPaise,
                    'mrp_paise' => $mrpPaise,
                    'unit_short' => $item->unit_short ? (string) $item->unit_short : null,
                    'sold_by' => $soldBy,
                    'in_stock' => $inStock,
                    'is_available' => $isAvailable,
                    'on_hand' => $isAvailable ? $onHand : 0.0,
                    'track_stock' => $trackStock,
                    'category' => $item->category_name ? (string) $item->category_name : null,
                    'brand' => $item->brand_name ? (string) $item->brand_name : null,
                    'store_id' => $storeId,
                    'store_slug' => (string) ($meta['store_slug'] ?? ''),
                    'store_name' => (string) ($meta['store_name'] ?? ''),
                    'store_logo_url' => $meta['store_logo_url'] ?? null,
                    'distance_km' => $meta['distance_km'] ?? null,
                    'open_now' => (bool) ($meta['open_now'] ?? true),
                ];
            })->values()->all();

            return ApiResponse::paginated($rows, $total, $page, $perPage);
        });
    }

    /**
     * @param  array<string, mixed>  $storeSettings
     * @param  array<string, mixed>  $tenantSettings
     */
    private function resolveStoreCategory(array $storeSettings, array $tenantSettings): string
    {
        $candidates = [
            $storeSettings['online_store']['basics']['category'] ?? null,
            $storeSettings['category'] ?? null,
            $tenantSettings['category'] ?? null,
            $tenantSettings['store_category'] ?? null,
            $tenantSettings['business_type'] ?? null,
        ];

        foreach ($candidates as $cand) {
            if (is_string($cand) && trim($cand) !== '') {
                return trim($cand);
            }
        }

        return 'Retail Store';
    }

    /**
     * @param  array<string, mixed>  $settings
     * @return array{0: float|null, 1: float|null}
     */
    private function resolveStoreCoordinates(Store $store, array $settings): array
    {
        $lat = $store->lat;
        $lng = $store->lng;

        if ($lat === null || $lng === null) {
            $contact = is_array($settings['online_store']['contact'] ?? null)
                ? $settings['online_store']['contact']
                : [];
            $lat ??= $contact['storeLatitude'] ?? ($contact['lat'] ?? null);
            $lng ??= $contact['storeLongitude'] ?? ($contact['lng'] ?? null);
        }

        if (is_numeric($lat) && is_numeric($lng)) {
            $fLat = (float) $lat;
            $fLng = (float) $lng;
            if ($fLat >= -90.0 && $fLat <= 90.0 && $fLng >= -180.0 && $fLng <= 180.0 && ($fLat !== 0.0 || $fLng !== 0.0)) {
                return [$fLat, $fLng];
            }
        }

        return [null, null];
    }

    private function haversineKm(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $earthRadiusKm = 6371.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);
        $a = (sin($dLat / 2) ** 2)
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * (sin($dLng / 2) ** 2);
        $c = 2 * atan2(sqrt($a), sqrt(max(0.0, 1.0 - $a)));

        return round($earthRadiusKm * $c, 2);
    }

    public function stores(string $slug): JsonResponse
    {
        $tenant = Tenant::query()->where('slug', $slug)->first();
        if (! $tenant) {
            ['store' => $aliasStore] = $this->resolveStoreWithAlias($slug);
            if ($aliasStore) {
                $tenant = Tenant::query()->find($aliasStore->tenant_id);
            }
        }
        if (! $tenant) {
            return ApiResponse::error('resource.not_found', 'Organisation not found.', 404);
        }

        if ($tenant->kind === 'organization') {
            $memberIds = Tenant::query()
                ->where('organization_id', $tenant->id)
                ->where('status', 'active')
                ->pluck('id')
                ->push($tenant->id)
                ->all();

            $visibility = is_array($tenant->settings['storefront']['store_visibility'] ?? null)
                ? $tenant->settings['storefront']['store_visibility']
                : [];
            $orderList = is_array($tenant->settings['storefront']['store_order'] ?? null)
                ? array_values($tenant->settings['storefront']['store_order'])
                : [];

            $stores = Store::query()
                ->whereIn('tenant_id', $memberIds)
                ->where('status', 'active')
                ->where(function ($q): void {
                    $q->whereNull('location_role')
                        ->orWhereNotIn('location_role', ['warehouse', 'dark_store']);
                })
                ->orderBy('name')
                ->get()
                ->filter(function (Store $store) use ($visibility) {
                    if (array_key_exists($store->id, $visibility) && ! $visibility[$store->id]) {
                        return false;
                    }
                    if (array_key_exists($store->tenant_id, $visibility) && ! $visibility[$store->tenant_id]) {
                        return false;
                    }

                    return true;
                })
                ->sortBy(function (Store $store) use ($orderList) {
                    $idx = array_search($store->id, $orderList, true);
                    if ($idx === false) {
                        $idx = array_search($store->tenant_id, $orderList, true);
                    }

                    return $idx === false ? 9999 : (int) $idx;
                })
                ->values()
                ->map(function (Store $store) {
                    $settings = is_array($store->settings) ? $store->settings : [];
                    $customPath = trim((string) ($settings['online_store']['basics']['storeUrlPath'] ?? ''));

                    return [
                        'id' => $store->id,
                        'tenant_id' => $store->tenant_id,
                        'name' => $store->name,
                        'public_slug' => $customPath !== '' ? $customPath : $store->public_slug,
                        'city' => $store->city,
                        'address_line' => $store->address_line,
                    ];
                });

            return ApiResponse::ok($stores);
        }

        $rows = Store::query()
            ->where('tenant_id', $tenant->id)
            ->where('status', 'active')
            ->where(function ($q): void {
                $q->whereNull('location_role')
                    ->orWhereNotIn('location_role', ['warehouse', 'dark_store']);
            })
            ->orderBy('name')
            ->get(['id', 'name', 'public_slug', 'city', 'address_line']);

        return ApiResponse::ok($rows);
    }

    public function strings(string $locale): JsonResponse
    {
        $packs = [
            'en' => ['search' => 'Search', 'cart' => 'Cart', 'account' => 'Account', 'closed' => 'The shop is closed'],
            'te' => ['search' => 'వెతకండి', 'cart' => 'బండి', 'account' => 'ఖాతా', 'closed' => 'షాప్ మూసి ఉంది'],
            'hi' => ['search' => 'खोजें', 'cart' => 'कार्ट', 'account' => 'खाता', 'closed' => 'दुकान बंद है'],
        ];
        if (! isset($packs[$locale])) {
            return ApiResponse::error('validation.failed', 'Choose en, te, or hi.', 422);
        }

        return ApiResponse::ok($packs[$locale]);
    }

    public function sections(string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $rows = DB::table('storefront_sections')->where('store_id', $store->id)->orderBy('position')->get(['position', 'kind', 'title']);

        return ApiResponse::ok($rows);
    }

    public function page(string $slug): JsonResponse
    {
        $page = DB::table('cms_pages')->where('slug', $slug)->where('status', 'published')->whereNull('tenant_id')->first();
        if (! $page) {
            return ApiResponse::error('resource.not_found', 'Page not found.', 404);
        }

        return ApiResponse::ok(['slug' => $page->slug, 'title' => $page->title, 'body' => $page->body]);
    }

    public function requestOtp(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $onlineBasics = is_array($store->settings['online_store']['basics'] ?? null)
            ? $store->settings['online_store']['basics']
            : [];
        if (($onlineBasics['phoneSignIn'] ?? true) === false) {
            return ApiResponse::error('auth.disabled', 'Phone OTP sign-in is disabled for this store.', 403);
        }

        $data = $request->validate(['phone' => ['required', 'string', 'max:20']]);
        $customerAuth = app(StorefrontCustomerAuthService::class);
        $phone = $customerAuth->normalizePhone10($data['phone']);
        if (strlen($phone) < 10) {
            return ApiResponse::error('validation.failed', 'Enter a valid 10-digit mobile number.', 422);
        }

        // Per-phone SMS pumping rate limiter (5 OTP requests per 10 minutes per store+phone)
        $rateKey = "sf_otp:{$store->id}:{$phone}";
        if (RateLimiter::tooManyAttempts($rateKey, 5)) {
            $retryAfter = RateLimiter::availableIn($rateKey);

            return ApiResponse::error(
                'rate_limit.exceeded',
                "Too many OTP requests for this number. Please wait {$retryAfter} seconds.",
                429
            );
        }
        RateLimiter::hit($rateKey, 600);

        $tenantNotifier = app(TenantNotificationService::class);
        $hasTenantSms = $tenantNotifier->hasEnabledSms((string) $store->tenant_id, (string) $store->id);

        $gateway = app(SmsGateway::class);
        $firebase = $gateway->publicFirebase();
        $hasPlatformArbitrary = $gateway->canSendArbitrary();

        // Keep Firebase Phone Auth intact when Tenant has not enabled their own SMS gateway
        if (! $hasTenantSms && ! empty($firebase['active'])) {
            return ApiResponse::ok([
                'status' => 'firebase',
                'firebase' => $firebase,
                'sms_gateway_active' => true,
                'sms_source' => 'firebase',
            ]);
        }

        $hasAnyGateway = $hasTenantSms || $hasPlatformArbitrary;
        if (! $hasAnyGateway && ! app()->environment('local', 'testing')) {
            return ApiResponse::error(
                'sms.not_configured',
                'SMS OTP sign-in is unavailable until this store or platform configures an active SMS gateway. Please continue with Guest Checkout.',
                422
            );
        }

        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $otpId = (string) Str::uuid7();
        DB::table('customer_otps')->insert([
            'id' => $otpId,
            'store_id' => $store->id,
            'phone' => $phone,
            'code_hash' => hash_hmac('sha256', $code, (string) config('app.key')),
            'attempts' => 0,
            'expires_at' => now()->addMinutes(10),
            'created_at' => now(),
        ]);

        $dispatch = $tenantNotifier->sendTenantSmsOrFallback(
            (string) $store->tenant_id,
            $phone,
            'Your '.$store->name.' verification code is '.$code.'. It expires in 10 minutes.',
            [
                'store_id' => (string) $store->id,
                'event_key' => 'customer.otp',
                'reference_id' => $otpId,
                'is_otp' => true,
                'otp_code' => $code,
            ]
        );

        // NEVER silently return 200 {sent: true} when a configured SMS carrier failed
        if ($hasAnyGateway && ! ($dispatch['sent'] ?? false)) {
            DB::table('customer_otps')->where('id', $otpId)->delete();
            $errorCode = (string) ($dispatch['error'] ?: 'sms.failed');
            $httpStatus = $errorCode === 'sms.quota_exceeded' ? 429 : 502;

            return ApiResponse::error(
                $errorCode,
                (string) ($dispatch['detail'] ?: 'Failed to deliver verification OTP via SMS.'),
                $httpStatus
            );
        }

        $payload = [
            'sent' => (bool) ($dispatch['sent'] ?? false),
            'status' => (string) ($dispatch['status'] ?? 'not_configured'),
            'sms_gateway_active' => $hasAnyGateway,
            'sms_source' => (string) ($dispatch['source'] ?? 'none'),
        ];
        if (app()->environment('local', 'testing')) {
            $payload['code'] = $code;
            $payload['dev_otp'] = $code;
        }

        return ApiResponse::ok($payload);
    }

    public function verifyOtp(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $onlineBasics = is_array($store->settings['online_store']['basics'] ?? null)
            ? $store->settings['online_store']['basics']
            : [];
        if (($onlineBasics['phoneSignIn'] ?? true) === false) {
            return ApiResponse::error('auth.disabled', 'Phone OTP sign-in is disabled for this store.', 403);
        }

        $data = $request->validate([
            'phone' => ['nullable', 'string', 'max:20'],
            'code' => ['nullable', 'string', 'max:20'],
            'otp' => ['nullable', 'string', 'max:20'],
            'id_token' => ['nullable', 'string', 'max:4000'],
            'firebase_id_token' => ['nullable', 'string', 'max:4000'],
        ]);

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $idToken = (string) ($data['id_token'] ?? $data['firebase_id_token'] ?? '');
        $tenDigits = '';
        $phone = '';
        $authProvider = 'otp';
        $matchedE164 = null;
        $isNonIndianInternational = false;

        if ($idToken !== '') {
            $authProvider = 'firebase';
            $gateway = app(SmsGateway::class);
            $firebase = $gateway->publicFirebase();
            if (empty($firebase['active'])) {
                return ApiResponse::error('sms.not_configured', 'Firebase Phone Auth is not the active provider.', 422);
            }

            $tokenReplayKey = 'firebase_id_token_used:'.hash('sha256', $idToken);
            if (Cache::has($tokenReplayKey)) {
                return ApiResponse::error('auth.token_replayed', 'That Firebase sign-in token has already been used.', 401);
            }

            $lookup = Http::connectTimeout(3)->timeout(12)->post(
                'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='.urlencode((string) $firebase['api_key']),
                ['idToken' => $idToken],
            );
            $rawFirebasePhone = trim((string) $lookup->json('users.0.phoneNumber'));
            $allDigits = preg_replace('/\D+/', '', $rawFirebasePhone) ?? '';
            if (! $lookup->successful() || strlen($allDigits) < 10 || strlen($allDigits) > 15) {
                return ApiResponse::error('auth.invalid_code', 'That Firebase sign-in could not be verified.', 401);
            }

            if (! Cache::add($tokenReplayKey, true, now()->addHour())) {
                return ApiResponse::error('auth.token_replayed', 'That Firebase sign-in token has already been used.', 401);
            }

            $isIndian = (strlen($allDigits) === 10 && ! str_starts_with($rawFirebasePhone, '+'))
                || (strlen($allDigits) === 12 && str_starts_with($allDigits, '91'));

            if ($isIndian) {
                $tenDigits = substr($allDigits, -10);
                $phone = $tenDigits;
                $matchedE164 = '+91'.$tenDigits;
            } else {
                $isNonIndianInternational = true;
                $matchedE164 = '+'.$allDigits;
                $tenDigits = $matchedE164;
                $phone = $matchedE164;
            }

            DB::table('customer_otps')->insert([
                'id' => (string) Str::uuid7(),
                'store_id' => $store->id,
                'phone' => $phone,
                'code_hash' => hash_hmac('sha256', 'firebase', (string) config('app.key')),
                'attempts' => 0,
                'verified_at' => now(),
                'expires_at' => now()->addMinutes(15),
                'created_at' => now(),
            ]);
        } else {
            $phone = $customerAuth->normalizePhone10((string) ($data['phone'] ?? ''));
            $rawCode = trim((string) ($data['code'] ?? $data['otp'] ?? ''));
            if (strlen($phone) < 10) {
                return ApiResponse::error('validation.failed', 'Enter a valid 10-digit mobile number.', 422);
            }
            if (strlen($rawCode) !== 6) {
                return ApiResponse::error('validation.failed', 'Enter a 6-digit OTP code.', 422);
            }
            $row = DB::table('customer_otps')
                ->where('store_id', $store->id)
                ->where(function ($q) use ($phone): void {
                    $q->where('phone', $phone)->orWhere('phone', 'like', '%'.$phone);
                })
                ->whereNull('verified_at')
                ->orderByDesc('created_at')
                ->first();
            if (! $row || now()->greaterThan($row->expires_at)) {
                return ApiResponse::error('auth.invalid_code', 'That code is not valid.', 422);
            }
            if ((int) $row->attempts >= 5) {
                return ApiResponse::error('auth.locked', 'Too many attempts.', 423);
            }
            $expected = hash_hmac('sha256', $rawCode, (string) config('app.key'));
            if (! hash_equals($row->code_hash, $expected)) {
                DB::table('customer_otps')->where('id', $row->id)->increment('attempts');

                return ApiResponse::error('auth.invalid_code', 'That code is not valid.', 422);
            }
            DB::table('customer_otps')->where('id', $row->id)->update(['verified_at' => now()]);
            $tenDigits = $phone;
        }

        if ($isNonIndianInternational && $matchedE164 !== null) {
            $lastOrder = DB::table('orders')
                ->where('tenant_id', $store->tenant_id)
                ->where('customer_phone', $matchedE164)
                ->orderByDesc('created_at')
                ->first();

            $customer = DB::table('customers')
                ->where('tenant_id', $store->tenant_id)
                ->whereNull('deleted_at')
                ->where('phone_e164', $matchedE164)
                ->orderByDesc('updated_at')
                ->first();

            if (! $customer) {
                $newCustomerId = (string) Str::uuid7();
                DB::table('customers')->insert([
                    'id' => $newCustomerId,
                    'tenant_id' => $store->tenant_id,
                    'name' => trim((string) ($lastOrder?->customer_name ?: 'Customer')),
                    'phone_e164' => $matchedE164,
                    'email' => null,
                    'loyalty_points' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                $customer = DB::table('customers')->where('id', $newCustomerId)->first();
            }

            if (Schema::hasColumn('orders', 'customer_id')) {
                DB::table('orders')
                    ->where('tenant_id', $store->tenant_id)
                    ->whereNull('customer_id')
                    ->where('customer_phone', $matchedE164)
                    ->update([
                        'customer_id' => $customer->id,
                        'updated_at' => now(),
                    ]);
            }
        } else {
            $lastOrder = DB::table('orders')
                ->where('tenant_id', $store->tenant_id)
                ->where(function ($q) use ($tenDigits): void {
                    $q->where('customer_phone', $tenDigits)
                        ->orWhere('customer_phone', '+91'.$tenDigits)
                        ->orWhere('customer_phone', '91'.$tenDigits);
                })
                ->orderByDesc('created_at')
                ->first();

            if ($authProvider === 'firebase') {
                $customer = DB::table('customers')
                    ->where('tenant_id', $store->tenant_id)
                    ->whereNull('deleted_at')
                    ->whereIn('phone_e164', [$tenDigits, '+91'.$tenDigits, '91'.$tenDigits])
                    ->orderByDesc('updated_at')
                    ->first();

                if (! $customer) {
                    $newCustomerId = (string) Str::uuid7();
                    DB::table('customers')->insert([
                        'id' => $newCustomerId,
                        'tenant_id' => $store->tenant_id,
                        'name' => trim((string) ($lastOrder?->customer_name ?: 'Customer')),
                        'phone_e164' => '+91'.$tenDigits,
                        'email' => null,
                        'loyalty_points' => 0,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                    $customer = DB::table('customers')->where('id', $newCustomerId)->first();
                }

                if (Schema::hasColumn('orders', 'customer_id')) {
                    DB::table('orders')
                        ->where('tenant_id', $store->tenant_id)
                        ->whereNull('customer_id')
                        ->whereIn('customer_phone', [$tenDigits, '+91'.$tenDigits, '91'.$tenDigits])
                        ->update([
                            'customer_id' => $customer->id,
                            'updated_at' => now(),
                        ]);
                }
            } else {
                $customer = $customerAuth->findOrCreateByPhone(
                    (string) $store->tenant_id,
                    $tenDigits,
                    $lastOrder?->customer_name ?: null,
                    null
                );

                // User Q2: auto-link past guest orders placed with this verified phone number.
                $customerAuth->linkGuestOrdersToCustomer((string) $store->tenant_id, $customer);
            }
        }

        $addresses = $customerAuth->listAddresses((string) $store->tenant_id, (string) $customer->id);
        $lastAddress = $addresses[0]['full_address'] ?? null;
        $lastPincode = $addresses[0]['pincode'] ?? null;
        if (! $lastAddress && $lastOrder && $lastOrder->address_snapshot) {
            $snap = is_string($lastOrder->address_snapshot)
                ? json_decode($lastOrder->address_snapshot, true)
                : (array) $lastOrder->address_snapshot;
            $lastAddress = $snap['address'] ?? null;
            $lastPincode = $snap['pincode'] ?? null;
        }

        // Issue revocable DB-backed storefront customer session token (survives cache:clear)
        $customerSessionToken = $customerAuth->issueSession(
            (string) $store->tenant_id,
            (string) $store->id,
            (string) $customer->id,
            $authProvider,
            $request
        );

        $secureCookie = $request->isSecure() || app()->environment('production');

        return ApiResponse::ok([
            'verified' => true,
            'phone' => $tenDigits,
            'customer_id' => (string) $customer->id,
            'customer_name' => $customer->name ?: ($lastOrder?->customer_name ?? null),
            'email' => $customer->email ?? null,
            'loyalty_points' => (int) ($customer->loyalty_points ?? 0),
            'address' => $lastAddress,
            'pincode' => $lastPincode,
            'customer' => $customerAuth->sanitizeCustomer($customer),
            'addresses' => $addresses,
            'customer_session_token' => $customerSessionToken,
            'session_expires_at' => now()->addDays(StorefrontCustomerAuthService::SESSION_TTL_DAYS)->toIso8601String(),
        ])->cookie(
            StorefrontCustomerAuthService::COOKIE_NAME,
            $customerSessionToken,
            StorefrontCustomerAuthService::SESSION_TTL_DAYS * 1440,
            '/',
            null,
            $secureCookie,
            true,
            false,
            'Lax'
        );
    }

    public function organizationHub(string $slug): JsonResponse
    {
        $org = app(TenantContext::class)->withoutTenantScope(fn () => Tenant::query()
            ->where('slug', $slug)
            ->where('kind', 'organization')
            ->whereNull('deleted_at')
            ->first());

        if (! $org || $org->status !== 'active') {
            return ApiResponse::error('resource.not_found', 'Organization not found.', 404);
        }

        $orgSettings = is_array($org->settings) ? $org->settings : [];
        $sfSettings = is_array($orgSettings['storefront'] ?? null) ? $orgSettings['storefront'] : [];
        $brandSettings = is_array($orgSettings['branding'] ?? null) ? $orgSettings['branding'] : [];

        if (($sfSettings['enabled'] ?? true) === false) {
            return ApiResponse::error('storefront.disabled', 'This organization storefront is currently disabled.', 403);
        }

        return OrganizationScope::run($org, function (array $memberIds) use ($org, $orgSettings, $sfSettings, $brandSettings) {
            $memberTenants = ! empty($memberIds)
                ? Tenant::query()
                    ->whereIn('id', $memberIds)
                    ->where('status', 'active')
                    ->get()
                : collect();

            $activeMemberIds = $memberTenants->pluck('id')->all();

            // Strictly exclude org's phantom MAIN store and any warehouse / dark_store locations
            $stores = ! empty($activeMemberIds)
                ? Store::withoutGlobalScope(TenantScope::class)
                    ->whereIn('tenant_id', $activeMemberIds)
                    ->where('status', 'active')
                    ->where(function ($q) {
                        $q->whereNull('location_role')
                            ->orWhereNotIn('location_role', ['warehouse', 'dark_store']);
                    })
                    ->get()
                : collect();

            $visibility = is_array($sfSettings['store_visibility'] ?? null) ? $sfSettings['store_visibility'] : [];
            $orderList = is_array($sfSettings['store_order'] ?? null) ? array_values($sfSettings['store_order']) : [];
            $placements = is_array($orgSettings['member_placements'] ?? null) ? $orgSettings['member_placements'] : [];

            $locationsRows = DB::table('organization_locations')
                ->where('tenant_id', $org->id)
                ->where('is_active', true)
                ->orderBy('sort_order')
                ->orderBy('name')
                ->get(['id', 'parent_id', 'name', 'slug', 'type', 'address_line', 'lat', 'lng']);
            $locById = $locationsRows->keyBy('id');
            $locByName = [];
            foreach ($locationsRows as $lr) {
                $locByName[strtolower(trim((string) $lr->name))] = $lr;
            }

            $tenantById = $memberTenants->keyBy('id');
            $availabilityService = app(StoreAvailabilityService::class);
            $brandService = app(BrandConfig::class);

            // Pick each member tenant's primary retail store (or all active retail outlets)
            $visibleStores = $stores
                ->filter(function (Store $store) use ($visibility) {
                    if (array_key_exists($store->id, $visibility) && ! $visibility[$store->id]) {
                        return false;
                    }
                    if (array_key_exists($store->tenant_id, $visibility) && ! $visibility[$store->tenant_id]) {
                        return false;
                    }

                    return true;
                })
                ->sortBy(function (Store $store) use ($orderList, $placements) {
                    $plSort = (int) ($placements[$store->tenant_id]['sort_order'] ?? 9999);
                    $idx = array_search($store->id, $orderList, true);
                    if ($idx === false) {
                        $idx = array_search($store->tenant_id, $orderList, true);
                    }

                    return [$idx === false ? $plSort : (int) $idx, strtolower((string) $store->name)];
                })
                ->values();

            $visibleStoreIds = $visibleStores->pluck('id')->all();
            $itemsCountByStore = ! empty($visibleStoreIds)
                ? DB::table('store_items')
                    ->whereIn('store_id', $visibleStoreIds)
                    ->where('online_visible', true)
                    ->whereNull('deleted_at')
                    ->selectRaw('store_id, count(*) as aggregate')
                    ->groupBy('store_id')
                    ->pluck('aggregate', 'store_id')
                : collect();

            $rootLocationCounts = [];
            $openNowCount = 0;

            $hubTenantSettingsByTid = [];
            foreach ($memberTenants as $mt) {
                $hubTenantSettingsByTid[(string) $mt->id] = is_array($mt->settings) ? $mt->settings : [];
            }
            $hubPoolAvailByStoreId = app(FulfillmentRouter::class)->evaluatePoolAvailabilityBatch($visibleStores, $hubTenantSettingsByTid);

            $memberStoreEntries = $visibleStores->map(function (Store $store) use (
                $tenantById,
                $placements,
                $locById,
                $locByName,
                $itemsCountByStore,
                $hubPoolAvailByStoreId,
                $brandService,
                &$rootLocationCounts,
                &$openNowCount
            ) {
                $tenant = $tenantById->get($store->tenant_id);
                $storeSettings = is_array($store->settings) ? $store->settings : [];
                $tenantSettings = is_array($tenant?->settings) ? $tenant->settings : [];
                $customPath = trim((string) ($storeSettings['online_store']['basics']['storeUrlPath'] ?? ''));
                $resolvedSlug = $customPath !== '' ? $customPath : ($store->public_slug ?: ($tenant?->slug ?? $store->id));
                $displayName = $storeSettings['online_store']['basics']['storeName']
                    ?? ($storeSettings['tenant']['tradeName'] ?? ($tenant?->name ?: ($store->name ?: 'Store')));

                $avail = $hubPoolAvailByStoreId[(string) $store->id] ?? app(FulfillmentRouter::class)->evaluatePoolAvailability($store);
                $isOpenNow = (bool) ($avail['open_now'] ?? true);
                if ($isOpenNow) {
                    $openNowCount++;
                }

                // Resolve hierarchical location & readable placement breadcrumb (e.g., "Saravam Complex · Ground · Unit A-02")
                $pl = is_array($placements[$store->tenant_id] ?? null) ? $placements[$store->tenant_id] : [];
                $locId = trim((string) ($pl['location_id'] ?? ''));
                $locNode = $locId !== '' ? $locById->get($locId) : null;
                if (! $locNode) {
                    $fallbackName = strtolower(trim((string) (($pl['venue_area'] ?? '') ?: ($pl['block'] ?? '') ?: ($store->city ?? ''))));
                    if ($fallbackName !== '' && isset($locByName[$fallbackName])) {
                        $locNode = $locByName[$fallbackName];
                        $locId = (string) $locNode->id;
                    }
                }

                $rootLocId = null;
                $rootLocName = trim((string) (($pl['venue_area'] ?? '') ?: ($pl['block'] ?? '') ?: ($store->city ?? '')));
                $breadcrumbParts = [];
                if ($locNode) {
                    $chain = [];
                    $cursor = $locNode;
                    $guard = 0;
                    while ($cursor && $guard < 10) {
                        array_unshift($chain, $cursor);
                        $cursor = $cursor->parent_id ? $locById->get($cursor->parent_id) : null;
                        $guard++;
                    }
                    $rootNode = $chain[0] ?? $locNode;
                    $rootLocId = (string) $rootNode->id;
                    $rootLocName = (string) $rootNode->name;
                    foreach ($chain as $cNode) {
                        $breadcrumbParts[] = (string) $cNode->name;
                    }
                    $rootLocationCounts[$rootLocId] = ($rootLocationCounts[$rootLocId] ?? 0) + 1;
                } elseif ($rootLocName !== '') {
                    $breadcrumbParts[] = $rootLocName;
                }

                $floorLabel = trim((string) ($pl['floor'] ?? ''));
                if ($floorLabel !== '' && ! in_array($floorLabel, $breadcrumbParts, true)) {
                    $breadcrumbParts[] = preg_match('/^\d+$/', $floorLabel) ? "Floor {$floorLabel}" : $floorLabel;
                }
                $unitLabel = trim((string) ($pl['unit_number'] ?? ''));
                if ($unitLabel !== '') {
                    $breadcrumbParts[] = $unitLabel;
                }
                $placementLabel = implode(' · ', array_values(array_filter($breadcrumbParts)));

                $activeGateways = DB::table('payment_gateways')
                    ->where(function ($q) use ($store) {
                        $q->where('store_id', $store->id)
                            ->orWhere('tenant_id', $store->tenant_id);
                    })
                    ->where('status', 'active')
                    ->pluck('provider')
                    ->unique()
                    ->values()
                    ->all();

                $outletsForTenant = Store::withoutGlobalScope(TenantScope::class)
                    ->where('tenant_id', $store->tenant_id)
                    ->where('status', 'active')
                    ->where(function ($q) {
                        $q->whereNull('location_role')
                            ->orWhereNotIn('location_role', ['warehouse', 'dark_store']);
                    })
                    ->count();

                $logoUrl = $storeSettings['online_store']['branding']['logoUrl']
                    ?? $storeSettings['online_store']['theme']['logoUrl']
                    ?? $storeSettings['logo_url']
                    ?? $storeSettings['tenant']['logoUrl']
                    ?? $tenantSettings['logo_url']
                    ?? null;

                return [
                    'id' => $tenant?->id ?? $store->tenant_id,
                    'store_id' => $store->id,
                    'name' => is_string($displayName) && trim($displayName) !== '' ? $displayName : $store->name,
                    'merchant_name' => $tenant?->name ?? $store->name,
                    'slug' => $tenant?->slug ?? $resolvedSlug,
                    'public_slug' => $resolvedSlug,
                    'active_storefront_url' => $tenant ? $brandService->storefrontUrl((string) $resolvedSlug, $tenant) : null,
                    'access_method' => $tenant ? $brandService->effectiveAccessMethod($tenant) : 'subfolder',
                    'outlets_count' => max(1, $outletsForTenant),
                    'items_count' => (int) ($itemsCountByStore[$store->id] ?? 0),
                    'category' => trim((string) ($tenantSettings['category'] ?? ($tenantSettings['store_category'] ?? ($storeSettings['online_store']['basics']['category'] ?? '')))) ?: 'Retail Store',
                    'location_id' => $locId !== '' ? $locId : null,
                    'root_location_id' => $rootLocId,
                    'area_name' => $rootLocName,
                    'placement_label' => $placementLabel !== '' ? $placementLabel : ($store->city ?: ($store->address_line ?? '')),
                    'location' => $placementLabel !== '' ? $placementLabel : ($store->city ?: ($store->address_line ?? '')),
                    'address_line' => $store->address_line ?: ($storeSettings['tenant']['registeredAddress'] ?? ''),
                    'city' => $store->city ?? '',
                    'pincode' => $store->pincode ?? '',
                    'phone' => $storeSettings['online_store']['basics']['contactPhone'] ?? ($storeSettings['tenant']['phone'] ?? null),
                    'logo_url' => $logoUrl,
                    'banner_url' => $storeSettings['online_store']['theme']['heroBannerUrl'] ?? null,
                    'open_now' => $isOpenNow,
                    'is_open' => $isOpenNow,
                    'status_reason' => $avail['status_reason'] ?? ($isOpenNow ? 'open' : 'closed'),
                    'next_open_label' => $avail['next_open_label'] ?? null,
                    'hours_label' => $avail['hours_label'] ?? null,
                    'closed_message' => $avail['closed_message'] ?? null,
                    'allow_scheduled_orders_when_closed' => (bool) ($avail['allow_scheduled_orders_when_closed'] ?? false),
                    'active_gateways' => $activeGateways,
                ];
            });

            // Build top-level location pills with live listed store counts (Image 10)
            $locationPills = $locationsRows
                ->filter(fn ($l) => $l->parent_id === null)
                ->map(fn ($l) => [
                    'id' => (string) $l->id,
                    'name' => (string) $l->name,
                    'slug' => (string) $l->slug,
                    'type' => (string) $l->type,
                    'stores_count' => (int) ($rootLocationCounts[(string) $l->id] ?? 0),
                ])
                ->values();

            // Active scheduled promo banners from organization_banners (HIGH-14: evaluate UTC-midnight ends_at at org end-of-day)
            $nowUtc = now('UTC');
            $orgTz = OrganizationBannerController::resolveOrganizationTimezone($org);
            $banners = DB::table('organization_banners')
                ->where('tenant_id', $org->id)
                ->where('is_active', true)
                ->orderBy('sort_order')
                ->orderByDesc('created_at')
                ->get()
                ->filter(function ($b) use ($nowUtc, $orgTz): bool {
                    if (! empty($b->starts_at)) {
                        $rawStart = trim((string) $b->starts_at);
                        $effectiveStart = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawStart) === 1
                            ? Carbon::createFromFormat('Y-m-d', $rawStart, $orgTz)->startOfDay()->utc()
                            : PromotionEngineService::resolveEffectiveStartsAt(Carbon::parse($rawStart, 'UTC'), $orgTz);
                        if ($effectiveStart !== null && $nowUtc->lt($effectiveStart)) {
                            return false;
                        }
                    }
                    if (! empty($b->ends_at)) {
                        $rawEnd = trim((string) $b->ends_at);
                        $effectiveEnd = preg_match('/^\d{4}-\d{2}-\d{2}$/', $rawEnd) === 1
                            ? Carbon::createFromFormat('Y-m-d', $rawEnd, $orgTz)->endOfDay()->utc()
                            : PromotionEngineService::resolveEffectiveEndsAt(Carbon::parse($rawEnd, 'UTC'), $orgTz);
                        if ($effectiveEnd !== null && $nowUtc->gt($effectiveEnd)) {
                            return false;
                        }
                    }

                    return true;
                })
                ->map(function ($b) use ($tenantById) {
                    $target = $b->target_tenant_id ? $tenantById->get($b->target_tenant_id) : null;

                    return [
                        'id' => (string) $b->id,
                        'title' => (string) $b->title,
                        'subtitle' => $b->subtitle,
                        'image_url' => (string) $b->image_url,
                        'cta_label' => $b->cta_label ?: 'Shop now',
                        'cta_url' => $b->cta_url,
                        'target_store_slug' => $target?->slug,
                        'target_store_name' => $target?->name,
                    ];
                })->values();

            $unifiedLogo = $brandSettings['storefront_logo_url']
                ?? $brandSettings['organization_logo_url']
                ?? $sfSettings['logo_url']
                ?? $brandSettings['logo_url']
                ?? $orgSettings['logo_url']
                ?? null;
            $coverUrl = $brandSettings['cover_image_url'] ?? ($sfSettings['banner_url'] ?? null);

            $addressText = trim((string) implode(', ', array_filter([
                trim((string) ($sfSettings['address'] ?? '')),
                trim((string) ($sfSettings['city'] ?? '')),
            ])));
            $lat = $sfSettings['lat'] ?? null;
            $lng = $sfSettings['lng'] ?? null;
            $directionsUrl = trim((string) ($sfSettings['directions_url'] ?? ''));
            if ($directionsUrl === '') {
                if (is_numeric($lat) && is_numeric($lng)) {
                    $directionsUrl = 'https://www.google.com/maps/search/?api=1&query='.rawurlencode($lat.','.$lng);
                } elseif ($addressText !== '') {
                    $directionsUrl = 'https://www.google.com/maps/search/?api=1&query='.rawurlencode($addressText);
                }
            }

            $brandCfg = is_array($org->brand_config) ? $org->brand_config : [];
            $isWhiteLabel = ! empty($org->custom_domain) && $org->custom_domain_verified_at !== null && $brandService->effectiveAccessMethod($org) === 'custom_domain';
            $poweredByVisible = array_key_exists('powered_by_visible', $brandCfg)
                ? (bool) $brandCfg['powered_by_visible']
                : (! $isWhiteLabel);

            $primaryColor = trim((string) ($brandSettings['primary_color'] ?? ''));
            if ($primaryColor === '' || strtolower($primaryColor) === '#0f172a') {
                $primaryColor = '#F26B21';
            }
            $accentColor = trim((string) ($brandSettings['accent_color'] ?? '')) ?: '#16A34A';

            return ApiResponse::ok([
                'organization' => [
                    'id' => $org->id,
                    'name' => $sfSettings['name'] ?? $org->name,
                    'legal_name' => $org->legal_name,
                    'org_type' => $orgSettings['org_type'] ?? 'Retail Hub',
                    'slug' => $org->slug,
                    'access_method' => $brandService->effectiveAccessMethod($org),
                    'active_storefront_url' => $brandService->storefrontUrl((string) $org->slug, $org),
                    'tagline' => $sfSettings['tagline'] ?? ($orgSettings['tagline'] ?? 'Multi-Store Retail Destination'),
                    'description' => $sfSettings['description'] ?? ($orgSettings['description'] ?? 'Select a store below to browse its catalog, add items, and place your order directly.'),
                    'hub_name' => (($sfSettings['address'] ?? '') !== '' ? $sfSettings['address'] : ($orgSettings['hub_name'] ?? 'Main Retail Hub')),
                    'banner_text' => $sfSettings['announcement_text'] ?? ($orgSettings['banner_text'] ?? ''),
                    'logo_url' => $unifiedLogo,
                    'banner_url' => $coverUrl,
                    'banner_title' => $sfSettings['banner_title'] ?? ('Welcome to '.($sfSettings['name'] ?? $org->name)),
                    'banner_subtitle' => $sfSettings['banner_subtitle'] ?? ($sfSettings['description'] ?? 'Choose a store below to browse products and order online.'),
                    'announcement_text' => $sfSettings['announcement_text'] ?? null,
                    'contact_email' => $sfSettings['contact_email'] ?? $org->email,
                    'contact_phone' => $sfSettings['contact_phone'] ?? $org->phone_e164,
                    'address' => $addressText !== '' ? $addressText : null,
                    'city' => $sfSettings['city'] ?? null,
                    'directions_url' => $directionsUrl !== '' ? $directionsUrl : null,
                    'social_links' => $sfSettings['social_links'] ?? [],
                    'seo_title' => $sfSettings['seo_title'] ?? $org->name,
                    'seo_description' => $sfSettings['seo_description'] ?? null,
                    'white_label' => $isWhiteLabel,
                    'powered_by_visible' => $poweredByVisible,
                    'branding' => [
                        'logo_url' => $unifiedLogo,
                        'storefront_logo_url' => $unifiedLogo,
                        'cover_image_url' => $coverUrl,
                        'primary_color' => $primaryColor,
                        'secondary_color' => $brandSettings['secondary_color'] ?? '#7C3AED',
                        'accent_color' => $accentColor,
                        'theme_mode' => $brandSettings['theme_mode'] ?? 'light',
                    ],
                ],
                'locations' => $locationPills,
                'banners' => $banners,
                'member_stores' => $memberStoreEntries,
                'metrics' => [
                    'total_merchants' => $memberTenants->count(),
                    'total_outlets' => $memberStoreEntries->count(),
                    'open_now_count' => $openNowCount,
                    'available_catalog_items' => ! empty($visibleStoreIds)
                        ? DB::table('store_items')
                            ->whereIn('store_id', $visibleStoreIds)
                            ->where('online_visible', true)
                            ->whereNull('deleted_at')
                            ->count()
                        : 0,
                ],
            ]);
        });
    }

    public function organizationItems(Request $request, string $slug): JsonResponse
    {
        $org = app(TenantContext::class)->withoutTenantScope(fn () => Tenant::query()
            ->where('slug', $slug)
            ->where('kind', 'organization')
            ->whereNull('deleted_at')
            ->first());

        if (! $org || $org->status !== 'active') {
            return ApiResponse::error('resource.not_found', 'Organization not found.', 404);
        }

        $orgSettings = is_array($org->settings) ? $org->settings : [];
        $sfSettings = is_array($orgSettings['storefront'] ?? null) ? $orgSettings['storefront'] : [];
        if (($sfSettings['enabled'] ?? true) === false) {
            return ApiResponse::error('storefront.disabled', 'This organization storefront is currently disabled.', 403);
        }

        return OrganizationScope::run($org, function () use ($request, $org, $sfSettings) {
            $visibility = is_array($sfSettings['store_visibility'] ?? null) ? $sfSettings['store_visibility'] : [];
            $storeFilter = trim((string) $request->query('store', ''));
            $searchQ = trim((string) $request->query('q', ''));
            $catalogProducts = DB::getDriverName() === 'pgsql' ? 'catalog.products' : 'catalog_products';

            $query = DB::table('store_items')
                ->join('stores', 'store_items.store_id', '=', 'stores.id')
                ->join('tenants', 'stores.tenant_id', '=', 'tenants.id')
                ->leftJoin($catalogProducts.' as products', 'store_items.master_product_id', '=', 'products.id')
                ->where('tenants.organization_id', $org->id)
                ->where('stores.status', 'active')
                ->where(function ($q) {
                    $q->whereNull('stores.location_role')
                        ->orWhereNotIn('stores.location_role', ['warehouse', 'dark_store']);
                })
                ->where('tenants.status', 'active')
                ->where('store_items.online_visible', true)
                ->whereNull('store_items.deleted_at');

            if ($storeFilter !== '') {
                $query->where(function ($q) use ($storeFilter) {
                    $q->where('stores.public_slug', $storeFilter)
                        ->orWhere('tenants.slug', $storeFilter);
                    if (Str::isUuid($storeFilter)) {
                        $q->orWhere('stores.id', $storeFilter);
                    }
                });
            }

            if ($searchQ !== '') {
                $like = '%'.strtolower($searchQ).'%';
                $query->where(function ($q) use ($like) {
                    $q->whereRaw('lower(coalesce(store_items.name_override, products.name, store_items.sku)) like ?', [$like])
                        ->orWhereRaw('lower(store_items.sku) like ?', [$like])
                        ->orWhereRaw('lower(tenants.name) like ?', [$like]);
                });
            }

            $items = $query->select(
                'store_items.*',
                'products.name as master_product_name',
                'products.image_url as master_image_url',
                'stores.name as store_name',
                'stores.public_slug as store_public_slug',
                'stores.settings as store_settings',
                'tenants.id as merchant_tenant_id',
                'tenants.name as merchant_name',
                'tenants.slug as merchant_slug'
            )->limit(150)->get();

            $itemIds = $items->pluck('id')->map(static fn ($id): string => (string) $id)->values()->all();
            // R2-C11: Use stock_balances (on_hand - reserved) AND FulfillmentWarehouseResolver parity matching SaleController::publicItems().
            $stockBalances = [];
            if ($itemIds !== []) {
                $directBalances = DB::table('stock_balances')
                    ->whereIn('store_item_id', $itemIds)
                    ->get(['store_id', 'store_item_id', 'on_hand', 'reserved'])
                    ->mapWithKeys(static fn ($b): array => [
                        ((string) $b->store_id).':'.((string) $b->store_item_id) => max(0.0, (float) $b->on_hand - (float) ($b->reserved ?? 0)),
                    ]);

                $storeIdsInItems = $items->pluck('store_id')->map(static fn ($id): string => (string) $id)->unique()->values()->all();
                $storeModelsById = Store::query()
                    ->withoutGlobalScopes()
                    ->whereIn('id', $storeIdsInItems)
                    ->get()
                    ->keyBy('id');

                $resolver = app(FulfillmentWarehouseResolver::class);
                $itemsByStore = $items->groupBy('store_id');

                foreach ($itemsByStore as $sId => $storeItemsGroup) {
                    $sIdStr = (string) $sId;
                    $storeModel = $storeModelsById->get($sIdStr);
                    $fulfillmentSource = $storeModel
                        ? (string) (TenantSettings::forTenant((string) $storeModel->tenant_id)['online_fulfillment_source'] ?? 'stores')
                        : 'stores';

                    if ($storeModel && in_array($fulfillmentSource, ['warehouses', 'warehouse_then_store', 'smart_auto'], true)) {
                        $whIds = $resolver->orderedOnlineWarehousesForStore($storeModel)
                            ->pluck('id')
                            ->map(static fn ($id): string => (string) $id)
                            ->values()
                            ->all();
                        $candLocIds = $whIds;
                        if ($fulfillmentSource !== 'warehouses') {
                            $candLocIds[] = $sIdStr;
                        }
                        $candLocIds = array_values(array_unique($candLocIds));

                        if ($candLocIds === []) {
                            foreach ($storeItemsGroup as $it) {
                                $stockBalances[(string) $it->id] = 0.0;
                            }

                            continue;
                        }

                        $groupItemIds = $storeItemsGroup->pluck('id')->map(static fn ($id): string => (string) $id)->all();
                        $groupMasterIds = $storeItemsGroup->pluck('master_product_id')->filter()->map(static fn ($id): string => (string) $id)->unique()->values()->all();
                        $groupSkus = $storeItemsGroup->pluck('sku')->map(static fn ($s): string => strtolower(trim((string) $s)))->filter()->unique()->values()->all();

                        $candItems = DB::table('store_items')
                            ->whereIn('store_id', $candLocIds)
                            ->whereNull('deleted_at')
                            ->where(function ($qb) use ($groupItemIds, $groupMasterIds, $groupSkus): void {
                                $has = false;
                                if ($groupItemIds !== []) {
                                    $qb->whereIn('id', $groupItemIds);
                                    $has = true;
                                }
                                if ($groupMasterIds !== []) {
                                    $has ? $qb->orWhereIn('master_product_id', $groupMasterIds) : $qb->whereIn('master_product_id', $groupMasterIds);
                                    $has = true;
                                }
                                if ($groupSkus !== []) {
                                    $placeholders = implode(',', array_fill(0, count($groupSkus), '?'));
                                    $has
                                        ? $qb->orWhereRaw("LOWER(sku) IN ({$placeholders})", $groupSkus)
                                        : $qb->whereRaw("LOWER(sku) IN ({$placeholders})", $groupSkus);
                                }
                            })
                            ->get(['id', 'store_id', 'master_product_id', 'sku']);

                        $candIds = $candItems->pluck('id')->map(static fn ($id): string => (string) $id)->all();
                        $candBalMap = $candIds === []
                            ? collect()
                            : DB::table('stock_balances')
                                ->whereIn('store_id', $candLocIds)
                                ->whereIn('store_item_id', $candIds)
                                ->get(['store_id', 'store_item_id', 'on_hand', 'reserved'])
                                ->mapWithKeys(static fn ($b): array => [
                                    ((string) $b->store_id).':'.((string) $b->store_item_id) => max(0.0, (float) $b->on_hand - (float) ($b->reserved ?? 0)),
                                ]);

                        $availByLocMaster = [];
                        $availByLocSku = [];
                        $availByDirect = [];
                        foreach ($candItems as $ci) {
                            $locId = (string) $ci->store_id;
                            $avail = (float) ($candBalMap->get($locId.':'.((string) $ci->id)) ?? 0.0);
                            $availByDirect[$locId.':'.((string) $ci->id)] = $avail;
                            if (! empty($ci->master_product_id)) {
                                $mKey = (string) $ci->master_product_id;
                                $availByLocMaster[$locId][$mKey] = max($availByLocMaster[$locId][$mKey] ?? 0.0, $avail);
                            }
                            $sKey = strtolower(trim((string) ($ci->sku ?? '')));
                            if ($sKey !== '') {
                                $availByLocSku[$locId][$sKey] = max($availByLocSku[$locId][$sKey] ?? 0.0, $avail);
                            }
                        }

                        foreach ($storeItemsGroup as $it) {
                            $best = 0.0;
                            $mId = ! empty($it->master_product_id) ? (string) $it->master_product_id : null;
                            $sKey = strtolower(trim((string) ($it->sku ?? '')));
                            foreach ($candLocIds as $locId) {
                                if ($locId === $sIdStr) {
                                    $locAvail = (float) ($availByDirect[$locId.':'.((string) $it->id)] ?? 0.0);
                                } elseif ($mId !== null && array_key_exists($mId, $availByLocMaster[$locId] ?? [])) {
                                    $locAvail = (float) $availByLocMaster[$locId][$mId];
                                } elseif ($sKey !== '' && array_key_exists($sKey, $availByLocSku[$locId] ?? [])) {
                                    $locAvail = (float) $availByLocSku[$locId][$sKey];
                                } else {
                                    $locAvail = 0.0;
                                }
                                if ($locAvail > $best) {
                                    $best = $locAvail;
                                }
                            }
                            $stockBalances[(string) $it->id] = $best;
                        }
                    } else {
                        foreach ($storeItemsGroup as $it) {
                            $stockBalances[(string) $it->id] = (float) ($directBalances->get($sIdStr.':'.((string) $it->id)) ?? 0.0);
                        }
                    }
                }
            }

            $latestPricesMap = [];
            if (! empty($itemIds)) {
                $customerAuth = app(StorefrontCustomerAuthService::class);
                $itemsByTenant = $items->groupBy(static fn (object $it): string => (string) ($it->merchant_tenant_id ?? $it->tenant_id ?? ''));
                foreach ($itemsByTenant as $tid => $tenantItems) {
                    $tenantIdStr = (string) $tid;
                    $tenantItemIds = $tenantItems->pluck('id')->map(static fn ($id): string => (string) $id)->values()->all();
                    $onlinePriceListId = null;
                    if ($tenantIdStr !== '') {
                        $authCustomerId = null;
                        try {
                            $resolvedAuth = $customerAuth->resolveForTenant($request, $tenantIdStr, null);
                            if (! empty($resolvedAuth['customer']?->id)) {
                                $authCustomerId = (string) $resolvedAuth['customer']->id;
                            }
                        } catch (\Throwable) {
                            $authCustomerId = null;
                        }
                        $onlinePriceListId = ActiveItemPrice::resolvePriceListId($tenantIdStr, $authCustomerId, 'online');
                    }
                    foreach (ActiveItemPrice::forItems($tenantItemIds, null, $onlinePriceListId) as $iid => $pRow) {
                        $latestPricesMap[$iid] = $pRow;
                    }
                }
            }
            $latestPrices = collect($latestPricesMap);

            $rows = $items
                ->filter(function ($item) use ($visibility) {
                    if (array_key_exists($item->store_id, $visibility) && ! $visibility[$item->store_id]) {
                        return false;
                    }
                    if (array_key_exists($item->merchant_tenant_id, $visibility) && ! $visibility[$item->merchant_tenant_id]) {
                        return false;
                    }

                    return true;
                })
                ->values()
                ->map(function ($item) use ($latestPrices, $stockBalances) {
                    $price = $latestPrices->get($item->id);
                    $rawDetails = ! empty($item->details) ? (is_string($item->details) ? json_decode($item->details, true) : (array) $item->details) : [];
                    $storeSettings = ! empty($item->store_settings) ? (is_string($item->store_settings) ? json_decode($item->store_settings, true) : (array) $item->store_settings) : [];
                    $customPath = trim((string) ($storeSettings['online_store']['basics']['storeUrlPath'] ?? ''));
                    $resolvedStoreSlug = $customPath !== '' ? $customPath : ($item->store_public_slug ?: $item->merchant_slug);
                    $trackStock = (bool) ($item->track_stock ?? true);
                    $onHand = (float) ($stockBalances[$item->id] ?? 0);
                    if ($trackStock && ComboStockService::isComboDetails($rawDetails)) {
                        $comboModel = StoreItem::withoutGlobalScopes()->find($item->id);
                        if ($comboModel) {
                            $onHand = app(ComboStockService::class)->maxBuildableQty($comboModel, (string) $item->store_id);
                        }
                    }
                    $isAvailable = (bool) ($item->is_available ?? true) && (! $trackStock || $onHand > 0);
                    $soldBy = strtolower(trim((string) ($rawDetails['sold_by'] ?? ''))) === 'weight'
                        || in_array(strtolower(trim((string) ($rawDetails['product_type'] ?? $rawDetails['type'] ?? ''))), ['weighted', 'loose', 'weight'], true)
                        ? 'weight'
                        : 'unit';

                    return [
                        'id' => $item->id,
                        'name' => $item->name_override ?: ($item->master_product_name ?: ($item->sku ?: 'Catalog Item')),
                        'sku' => $item->sku,
                        'sold_by' => $soldBy,
                        'price_paise' => $price?->selling_price_paise ?? 0,
                        'mrp_paise' => $price?->mrp_paise ?? ($price?->selling_price_paise ?? 0),
                        'store_id' => $item->store_id,
                        'store_name' => $item->merchant_name ?: $item->store_name,
                        'store_slug' => $resolvedStoreSlug,
                        'merchant_slug' => $item->merchant_slug,
                        'image_url' => $item->image ?: ($item->image_url ?: ($rawDetails['images'][0] ?? ($item->master_image_url ?? null))),
                        'is_available' => $isAvailable,
                        'in_stock' => $isAvailable,
                        'qty_on_hand' => $trackStock ? $onHand : null,
                        'available_qty' => $trackStock ? $onHand : null,
                        'is_returnable' => property_exists($item, 'is_returnable') ? (bool) ($item->is_returnable ?? true) : true,
                        'return_window_days' => (property_exists($item, 'return_window_days') && $item->return_window_days !== null && (bool) ($item->is_returnable ?? true))
                            ? (int) $item->return_window_days
                            : null,
                    ];
                });

            return ApiResponse::ok($rows);
        });
    }

    public function subscribe(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'email' => ['nullable', 'email', 'max:180'],
            'phone' => ['nullable', 'string', 'max:24'],
            'source' => ['nullable', 'string', 'max:80'],
        ]);

        if (empty($data['email']) && empty($data['phone'])) {
            return ApiResponse::error('validation.failed', 'Provide an email or phone number to subscribe.', 422);
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $onlineStore = is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [];
        $subscribers = is_array($onlineStore['subscribers'] ?? null) ? $onlineStore['subscribers'] : [];

        $newSubscriber = [
            'id' => 'sub-'.Str::lower(Str::random(8)),
            'email' => trim((string) ($data['email'] ?? '—')),
            'phone' => trim((string) ($data['phone'] ?? '—')),
            'source' => trim((string) ($data['source'] ?? 'Storefront Newsletter')),
            'subscribedAt' => now()->format('Y-m-d H:i'),
            'status' => 'active',
        ];

        array_unshift($subscribers, $newSubscriber);
        $onlineStore['subscribers'] = array_slice($subscribers, 0, 500);
        $settings['online_store'] = $onlineStore;
        $store->settings = $settings;
        $store->save();

        return ApiResponse::ok(['subscribed' => true, 'subscriber' => $newSubscriber]);
    }

    public function contactMessage(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'customerName' => ['required_without:requester_name', 'nullable', 'string', 'max:140'],
            'requester_name' => ['required_without:customerName', 'nullable', 'string', 'max:140'],
            'email' => ['nullable', 'string', 'max:180'],
            'requester_email' => ['nullable', 'string', 'max:180'],
            'phone' => ['nullable', 'string', 'max:32'],
            'requester_phone' => ['nullable', 'string', 'max:32'],
            'subject' => ['nullable', 'string', 'max:200'],
            'message' => ['required_without:description', 'nullable', 'string', 'max:4000'],
            'description' => ['required_without:message', 'nullable', 'string', 'max:4000'],
            'category' => ['nullable', 'string', 'max:64'],
            'order_number' => ['nullable', 'string', 'max:64'],
        ]);

        $requesterName = trim((string) ($data['customerName'] ?? $data['requester_name'] ?? ''));
        $requesterEmail = trim((string) ($data['email'] ?? $data['requester_email'] ?? ''));
        $requesterPhone = trim((string) ($data['phone'] ?? $data['requester_phone'] ?? ''));
        $subject = trim((string) ($data['subject'] ?? '')) ?: 'Storefront Inquiry';
        $body = trim((string) ($data['message'] ?? $data['description'] ?? ''));
        $requestedCategory = trim((string) ($data['category'] ?? 'other'));
        $category = array_key_exists($requestedCategory, SupportTicketController::CUSTOMER_CATEGORIES)
            ? $requestedCategory
            : 'other';

        if ($requesterName === '' || $body === '') {
            return ApiResponse::error('validation.failed', 'Please enter your name and message.', 422);
        }

        $created = app(TenantContext::class)->withoutTenantScope(function () use (
            $store,
            $requesterName,
            $requesterEmail,
            $requesterPhone,
            $subject,
            $body,
            $category,
            $data,
        ): array {
            $ticketId = (string) Str::uuid7();
            $prefix = 'TKT-'.now()->format('ym').'-';
            do {
                $ticketNumber = $prefix.strtoupper(Str::random(4));
            } while (DB::table('support_tickets')->where('ticket_number', $ticketNumber)->exists());

            $token = Str::random(32);
            $now = now();

            $ticketInsert = [
                'id' => $ticketId,
                'ticket_number' => $ticketNumber,
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'source' => 'customer',
                'handler_level' => 'tenant',
                'category' => $category,
                'sub_category' => null,
                'affected_module' => 'online_store',
                'subject' => mb_substr($subject, 0, 200),
                'description' => $body,
                'priority' => 'medium',
                'status' => 'open',
                'requester_name' => mb_substr($requesterName, 0, 140),
                'requester_email' => ($requesterEmail !== '' && filter_var($requesterEmail, FILTER_VALIDATE_EMAIL)) ? $requesterEmail : null,
                'requester_phone' => $requesterPhone !== '' ? mb_substr($requesterPhone, 0, 32) : null,
                'order_number' => ! empty($data['order_number']) ? strtoupper(trim((string) $data['order_number'])) : null,
                'public_tracking_token' => $token,
                'metadata' => json_encode([
                    'store_slug' => $store->public_slug,
                    'store_name' => $store->name,
                    'origin' => 'storefront_contact_form',
                ]),
                'created_at' => $now,
                'updated_at' => $now,
            ];
            if (Schema::hasColumn('support_tickets', 'sla_first_response_due_at')) {
                $ticketInsert['sla_first_response_due_at'] = $now->copy()->addMinutes(240);
                $ticketInsert['sla_resolution_due_at'] = $now->copy()->addHours(72);
            }

            DB::table('support_tickets')->insert($ticketInsert);

            DB::table('support_ticket_messages')->insert([
                'id' => (string) Str::uuid7(),
                'ticket_id' => $ticketId,
                'tenant_id' => $store->tenant_id,
                'sender_type' => 'customer',
                'sender_user_id' => null,
                'sender_name' => mb_substr($requesterName, 0, 140),
                'body' => $body,
                'is_internal_note' => false,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            return [
                'id' => $ticketId,
                'ticket_number' => $ticketNumber,
                'public_tracking_token' => $token,
                'customerName' => $requesterName,
                'email' => $requesterEmail !== '' ? $requesterEmail : '—',
                'phone' => $requesterPhone !== '' ? $requesterPhone : '—',
                'subject' => $subject,
                'message' => $body,
                'createdAt' => $now->format('Y-m-d H:i'),
                'status' => 'open',
            ];
        });

        return ApiResponse::ok([
            'sent' => true,
            'ticket_id' => $created['id'],
            'ticket_number' => $created['ticket_number'],
            'public_tracking_token' => $created['public_tracking_token'],
            'inquiry' => $created,
        ], 201);
    }

    /**
     * GET /api/v1/public/stores/{slug}/serviceability?pincode=...&lat=...&lng=...
     * R2-C11: Check storefront delivery serviceability against delivery_zones, store/warehouse
     * serviceable_pincodes, delivery_radius_km, and accepts_online_orders.
     */
    public function serviceability(Request $request, string $slug): JsonResponse
    {
        [
            'store' => $store,
            'matched_via_alias' => $matchedViaAlias,
            'canonical_slug' => $canonicalSlug,
        ] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $pincode = trim((string) $request->query('pincode', ''));
        $latRaw = $request->query('lat', $request->query('latitude'));
        $lngRaw = $request->query('lng', $request->query('longitude'));
        $lat = is_numeric($latRaw) ? (float) $latRaw : null;
        $lng = is_numeric($lngRaw) ? (float) $lngRaw : null;

        if ($pincode === '' && ($lat === null || $lng === null)) {
            return ApiResponse::error(
                'validation.failed',
                'Provide a pincode or latitude & longitude to check delivery serviceability.',
                422,
            );
        }

        $result = app(TenantContext::class)->withoutTenantScope(
            fn (): array => app(FulfillmentRouter::class)->checkServiceability(
                $store,
                $pincode !== '' ? $pincode : null,
                $lat,
                $lng,
            )
        );
        $result['canonical_slug'] = $canonicalSlug ?: (string) $store->public_slug;
        $result['resolved_via_alias'] = $matchedViaAlias;

        return ApiResponse::ok($result);
    }

    /**
     * Resolve an active public store by canonical slug first, falling back to `stores.settings.slug_aliases`
     * so shared links to previous slugs never break with 404.
     *
     * @return array{store: ?Store, matched_via_alias: bool, canonical_slug: ?string}
     */
    private function resolveStoreWithAlias(string $slug): array
    {
        $clean = trim($slug);
        if ($clean === '') {
            return ['store' => null, 'matched_via_alias' => false, 'canonical_slug' => null];
        }

        $direct = Store::resolvePublic($clean);
        if ($direct) {
            return [
                'store' => $direct,
                'matched_via_alias' => false,
                'canonical_slug' => $this->canonicalSlugForStore($direct),
            ];
        }

        $lower = mb_strtolower($clean);
        $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $lower);
        $likePattern = '%'.$escaped.'%';
        $driver = DB::getDriverName();

        $aliasMatch = app(TenantContext::class)->withoutTenantScope(function () use ($driver, $likePattern, $lower): ?Store {
            $query = Store::query()
                ->where('status', 'active')
                ->whereNotNull('settings');

            if ($driver === 'pgsql') {
                $query->whereRaw('LOWER(CAST(settings AS text)) LIKE ?', [$likePattern]);
            } else {
                $query->whereRaw('LOWER(settings) LIKE ?', [$likePattern]);
            }

            foreach ($query->limit(50)->get() as $candidate) {
                $aliases = is_array($candidate->settings['slug_aliases'] ?? null)
                    ? $candidate->settings['slug_aliases']
                    : [];
                foreach ($aliases as $alias) {
                    if (is_string($alias) && mb_strtolower(trim($alias)) === $lower) {
                        return $candidate;
                    }
                }
            }

            return null;
        });

        if (! $aliasMatch) {
            return ['store' => null, 'matched_via_alias' => false, 'canonical_slug' => null];
        }

        app(TenantContext::class)->setTenantId((string) $aliasMatch->tenant_id);

        return [
            'store' => $aliasMatch,
            'matched_via_alias' => true,
            'canonical_slug' => $this->canonicalSlugForStore($aliasMatch),
        ];
    }

    private function canonicalSlugForStore(Store $store): string
    {
        $custom = trim((string) ($store->settings['online_store']['basics']['storeUrlPath'] ?? ''));
        if ($custom !== '') {
            return $custom;
        }
        $basicsSlug = trim((string) ($store->settings['online_store']['basics']['slug'] ?? ''));
        if ($basicsSlug !== '') {
            return $basicsSlug;
        }

        return (string) $store->public_slug;
    }
}
