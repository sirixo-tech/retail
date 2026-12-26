<?php

declare(strict_types=1);

namespace App\Modules\Orders\Services;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Orders\Contracts\DistanceProviderInterface;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Services\StoreAvailabilityService;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantScope;
use App\Support\TenantSettings;
use Carbon\CarbonInterface;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;

/**
 * Unified 6-step Proximity & Multi-Mode Online Fulfillment Router.
 *
 * Modes:
 *  - 'stores'     : Retail stores only (accepts_online_orders = true)
 *  - 'warehouses' : Online warehouses / dark stores only (accepts_online_orders = true, in_store_hub privacy honored)
 *  - 'smart_auto' : Both eligible retail stores & online warehouses
 *      - preference 'nearest_wins'    (default): shortest Haversine distance wins regardless of role
 *      - preference 'warehouse_first' (legacy warehouse_then_store): warehouses bucket 0, stores bucket 1
 */
class FulfillmentRouter
{
    public const DEFAULT_MULTI_LOCATION_RADIUS_KM = 25.0;

    public const MULTI_CITY_DISTANCE_KM = 60.0;

    public const GEOCODE_URL = 'https://maps.googleapis.com/maps/api/geocode/json';

    // F-58: Canonical active load statuses (removed ghost 'new' and 'confirmed')
    public const ACTIVE_LOAD_STATUSES = [
        'placed',
        'accepted',
        'packing',
    ];

    /**
     * Normalize tenant settings into canonical ('stores'|'warehouses'|'smart_auto') + ('nearest_wins'|'warehouse_first').
     *
     * @return array{
     *     mode: string,
     *     preference: string,
     *     raw_source: string,
     *     default_warehouse_id: string,
     *     traffic_eta_tiebreaker: bool,
     *     allow_split_order_checkout: bool
     * }
     */
    public function resolveModeAndPreference(string $tenantId): array
    {
        $profile = TenantSettings::forTenant($tenantId);
        $rawSource = strtolower(trim((string) ($profile['online_fulfillment_source'] ?? 'stores')));
        $rawPref = strtolower(trim((string) ($profile['online_smart_auto_preference'] ?? 'nearest_wins')));
        $defaultWhId = trim((string) ($profile['default_fulfillment_warehouse_id'] ?? ''));
        $trafficEta = PlatformConfig::mapsKey() !== null;
        $allowSplit = (bool) ($profile['allow_split_order_checkout'] ?? false);

        if (in_array($rawSource, ['warehouses', 'dark_stores'], true)) {
            return [
                'mode' => 'warehouses',
                'preference' => 'nearest_wins',
                'raw_source' => 'warehouses',
                'default_warehouse_id' => $defaultWhId,
                'traffic_eta_tiebreaker' => $trafficEta,
                'allow_split_order_checkout' => $allowSplit,
            ];
        }

        if (in_array($rawSource, ['warehouse_then_store', 'dark_store_then_store'], true)) {
            return [
                'mode' => 'smart_auto',
                'preference' => 'warehouse_first',
                'raw_source' => 'warehouse_then_store',
                'default_warehouse_id' => $defaultWhId,
                'traffic_eta_tiebreaker' => $trafficEta,
                'allow_split_order_checkout' => $allowSplit,
            ];
        }

        if ($rawSource === 'smart_auto') {
            $pref = in_array($rawPref, ['warehouse_first', 'prefer_warehouse_first'], true)
                ? 'warehouse_first'
                : 'nearest_wins';

            return [
                'mode' => 'smart_auto',
                'preference' => $pref,
                'raw_source' => 'smart_auto',
                'default_warehouse_id' => $defaultWhId,
                'traffic_eta_tiebreaker' => $trafficEta,
                'allow_split_order_checkout' => $allowSplit,
            ];
        }

        return [
            'mode' => 'stores',
            'preference' => 'nearest_wins',
            'raw_source' => 'stores',
            'default_warehouse_id' => $defaultWhId,
            'traffic_eta_tiebreaker' => $trafficEta,
            'allow_split_order_checkout' => $allowSplit,
        ];
    }

    /**
     * Run the 6-step routing engine and return the winner, ranked fallback candidates, item maps,
     * failure code/message (when no candidate qualifies), and a structured decision log.
     *
     * @param  array<int, mixed>  $cartLines
     * @param  array{
     *     pincode?: ?string,
     *     lat?: ?float,
     *     lng?: ?float,
     *     is_scheduled?: bool,
     *     exclude_store_ids?: list<string>,
     *     check_stock?: bool,
     *     check_capacity?: bool,
     *     skip_serviceability?: bool
     * }  $context
     * @return array{
     *     winner: ?Store,
     *     ranked_candidates: list<Store>,
     *     item_maps: array<string, array<string, string>>,
     *     failure_code: ?string,
     *     failure_message: ?string,
     *     nearest_out_of_area_km: ?float,
     *     any_geo_configured: bool,
     *     decision_log: array<string, mixed>
     * }
     */
    public function resolve(Store $originStore, array $cartLines = [], array $context = []): array
    {
        $tenantId = (string) $originStore->tenant_id;
        $cfg = $this->resolveModeAndPreference($tenantId);
        $mode = $cfg['mode'];
        $preference = $cfg['preference'];
        $useRoadEta = array_key_exists('use_road_eta', $context)
            ? (bool) $context['use_road_eta']
            : $cfg['traffic_eta_tiebreaker'];

        $cleanPin = trim((string) ($context['pincode'] ?? ''));
        $lat = isset($context['lat']) && is_numeric($context['lat']) ? (float) $context['lat'] : null;
        $lng = isset($context['lng']) && is_numeric($context['lng']) ? (float) $context['lng'] : null;
        $isScheduled = ! empty($context['is_scheduled']);
        $checkStock = array_key_exists('check_stock', $context) ? (bool) $context['check_stock'] : true;

        $pre = $this->evaluatePreStockPool($originStore, $cfg, $context);
        $candidateMeta = $pre['candidate_meta'];
        $afterCapacityIds = $pre['after_capacity_ids'];
        $nearestOutOfAreaKm = $pre['nearest_out_of_area_km'];
        $anyGeoConfigured = $pre['any_geo_configured'];
        $isMultiCity = (bool) ($pre['is_multi_city'] ?? false);

        if ($pre['failure_code'] !== null) {
            return $this->buildResult(
                mode: $mode,
                preference: $preference,
                cleanPin: $cleanPin,
                lat: $lat,
                lng: $lng,
                isScheduled: $isScheduled,
                winner: null,
                ranked: [],
                itemMaps: [],
                candidateMeta: $candidateMeta,
                failureCode: $pre['failure_code'],
                failureMessage: $pre['failure_message'],
                nearestOutOfAreaKm: $nearestOutOfAreaKm !== null ? round($nearestOutOfAreaKm, 2) : null,
                anyGeoConfigured: $anyGeoConfigured,
                isMultiCity: $isMultiCity,
                useRoadEta: $useRoadEta,
            );
        }

        // ------------------------------------------------------------------
        // STEP 5 — Full-Cart Stock Coverage Check (Batched, zero N+1)
        // ------------------------------------------------------------------
        /** @var array<string, array<string, string>> $itemMaps */
        $itemMaps = [];
        /** @var list<string> $survivorIds */
        $survivorIds = [];

        $normalizedLines = ($checkStock && $cartLines !== [])
            ? $this->normalizeCartLines($originStore, $cartLines)
            : [];

        if (! $checkStock || $normalizedLines === []) {
            $survivorIds = $afterCapacityIds;
        } else {
            $matrix = $this->fetchCandidateStockMatrix($afterCapacityIds, $normalizedLines);
            $byStoreDirect = $matrix['by_store_direct'];
            $byStoreMaster = $matrix['by_store_master'];
            $byStoreSku = $matrix['by_store_sku'];
            $availByStoreItem = $matrix['avail_by_store_item'];

            foreach ($afterCapacityIds as $locId) {
                $nodeMap = [];
                $missing = [];

                foreach ($normalizedLines as $nl) {
                    $originId = $nl['origin_item_id'];
                    $matched = null;

                    if (isset($byStoreDirect[$locId][$originId])) {
                        $matched = $byStoreDirect[$locId][$originId];
                    } elseif ($nl['master_product_id'] !== null && isset($byStoreMaster[$locId][$nl['master_product_id']])) {
                        $matched = $byStoreMaster[$locId][$nl['master_product_id']];
                    } elseif ($nl['sku_lower'] !== '' && isset($byStoreSku[$locId][$nl['sku_lower']])) {
                        $matched = $byStoreSku[$locId][$nl['sku_lower']];
                    }

                    if ($matched !== null) {
                        $nodeMap[$originId] = (string) $matched->id;
                    }

                    if (! $nl['track_stock']) {
                        continue;
                    }

                    if ($matched === null) {
                        $missing[] = "{$nl['label']} (not stocked)";

                        continue;
                    }

                    if ($this->isAlwaysInStockRow($matched)) {
                        continue;
                    }

                    if (ComboStockService::isComboDetails($matched->details ?? null)) {
                        $comboModel = StoreItem::withoutGlobalScopes()->find($matched->id);
                        $avail = $comboModel
                            ? app(ComboStockService::class)->maxBuildableQty($comboModel, $locId)
                            : 0.0;
                    } else {
                        $avail = $availByStoreItem[$locId.':'.((string) $matched->id)] ?? 0.0;
                    }
                    if ($avail + 0.0001 < $nl['qty']) {
                        $missing[] = sprintf('%s (need %s, avail %s)', $nl['label'], $this->fmtQty($nl['qty']), $this->fmtQty($avail));
                    }
                }

                if ($missing !== []) {
                    $candidateMeta[$locId]['status'] = 'skipped';
                    $candidateMeta[$locId]['skip_reason'] = 'out_of_stock';
                    $candidateMeta[$locId]['missing_items'] = $missing;

                    continue;
                }

                $itemMaps[$locId] = $nodeMap;
                $survivorIds[] = $locId;
            }
        }

        if ($survivorIds === []) {
            return $this->buildResult(
                mode: $mode,
                preference: $preference,
                cleanPin: $cleanPin,
                lat: $lat,
                lng: $lng,
                isScheduled: $isScheduled,
                winner: null,
                ranked: [],
                itemMaps: [],
                candidateMeta: $candidateMeta,
                failureCode: 'conflict.insufficient_stock',
                failureMessage: 'No single fulfillment location currently has sufficient stock for all items in your cart.',
                nearestOutOfAreaKm: $nearestOutOfAreaKm !== null ? round($nearestOutOfAreaKm, 2) : null,
                anyGeoConfigured: $anyGeoConfigured,
                isMultiCity: $isMultiCity,
                useRoadEta: $useRoadEta,
            );
        }

        // ------------------------------------------------------------------
        // STEP 6 — Deterministic Ranking & Optional Road Traffic ETA Tie-Break
        // ------------------------------------------------------------------
        $this->sortCandidateIdsByHaversine($survivorIds, $candidateMeta, $mode, $preference);

        if ($useRoadEta && $lat !== null && $lng !== null && count($survivorIds) > 1) {
            $this->refineTopCandidatesWithRoadEta($survivorIds, $candidateMeta, $lat, $lng, $mode, $preference);
        }

        /** @var list<Store> $rankedStores */
        $rankedStores = [];
        foreach ($survivorIds as $idx => $id) {
            $candidateMeta[$id]['status'] = $idx === 0 ? 'selected' : 'eligible';
            $rankedStores[] = $candidateMeta[$id]['store'];
        }

        $winner = $rankedStores[0];

        return $this->buildResult(
            mode: $mode,
            preference: $preference,
            cleanPin: $cleanPin,
            lat: $lat,
            lng: $lng,
            isScheduled: $isScheduled,
            winner: $winner,
            ranked: $rankedStores,
            itemMaps: $itemMaps,
            candidateMeta: $candidateMeta,
            failureCode: null,
            failureMessage: null,
            nearestOutOfAreaKm: $nearestOutOfAreaKm !== null ? round($nearestOutOfAreaKm, 2) : null,
            anyGeoConfigured: $anyGeoConfigured,
            isMultiCity: $isMultiCity,
            useRoadEta: $useRoadEta,
        );
    }

    /**
     * Plan an opt-in 2-node split fulfillment when single-node routing cannot cover 100% of the cart.
     *
     * Strictly returns null unless `allow_split_order_checkout === true` and at most 2 serviceable,
     * open, under-capacity locations can wholly cover all requested cart lines without splitting
     * individual line quantities across nodes.
     *
     * @param  array<int, mixed>  $cartLines
     * @param  array{
     *     pincode?: ?string,
     *     lat?: ?float,
     *     lng?: ?float,
     *     is_scheduled?: bool,
     *     exclude_store_ids?: list<string>,
     *     check_capacity?: bool,
     *     skip_serviceability?: bool,
     *     use_road_eta?: bool
     * }  $context
     * @return array{
     *     is_split_order: true,
     *     fulfillment_count: int,
     *     legs: list<array{
     *         leg_index: int,
     *         suffix: string,
     *         store: Store,
     *         store_id: string,
     *         store_name: string,
     *         location_role: string,
     *         distance_km: ?float,
     *         haversine_distance_km: ?float,
     *         eta_minutes: ?int,
     *         distance_provider: string,
     *         road_eta_cached: bool,
     *         item_count: int,
     *         line_count: int,
     *         origin_item_ids: list<string>,
     *         item_map: array<string, string>,
     *         line_skus: list<string>
     *     }>,
     *     any_geo_configured: bool,
     *     decision_log: array<string, mixed>
     * }|null
     */
    public function planSplitFulfillment(Store $originStore, array $cartLines, array $context = []): ?array
    {
        $tenantId = (string) $originStore->tenant_id;
        $cfg = $this->resolveModeAndPreference($tenantId);
        if (! $cfg['allow_split_order_checkout']) {
            return null;
        }

        if ($cartLines === []) {
            return null;
        }

        $normalizedLines = $this->normalizeCartLines($originStore, $cartLines);
        if (count($normalizedLines) < 2) {
            return null;
        }

        $mode = $cfg['mode'];
        $preference = $cfg['preference'];
        $useRoadEta = array_key_exists('use_road_eta', $context)
            ? (bool) $context['use_road_eta']
            : $cfg['traffic_eta_tiebreaker'];

        $cleanPin = trim((string) ($context['pincode'] ?? ''));
        $lat = isset($context['lat']) && is_numeric($context['lat']) ? (float) $context['lat'] : null;
        $lng = isset($context['lng']) && is_numeric($context['lng']) ? (float) $context['lng'] : null;
        $isScheduled = ! empty($context['is_scheduled']);

        $pre = $this->evaluatePreStockPool($originStore, $cfg, $context);
        if ($pre['failure_code'] !== null) {
            return null;
        }

        $candidateMeta = $pre['candidate_meta'];
        $afterCapacityIds = $pre['after_capacity_ids'];
        $anyGeoConfigured = $pre['any_geo_configured'];
        $isMultiCity = (bool) ($pre['is_multi_city'] ?? false);

        if (count($afterCapacityIds) < 2) {
            return null;
        }

        $this->sortCandidateIdsByHaversine($afterCapacityIds, $candidateMeta, $mode, $preference);

        if ($useRoadEta && $lat !== null && $lng !== null && count($afterCapacityIds) > 1) {
            $this->refineTopCandidatesWithRoadEta($afterCapacityIds, $candidateMeta, $lat, $lng, $mode, $preference);
        }

        $matrix = $this->fetchCandidateStockMatrix($afterCapacityIds, $normalizedLines);
        $byStoreDirect = $matrix['by_store_direct'];
        $byStoreMaster = $matrix['by_store_master'];
        $byStoreSku = $matrix['by_store_sku'];
        $availByStoreItem = $matrix['avail_by_store_item'];

        /** @var array<string, array{origin_item_id: string, qty: float, master_product_id: ?string, sku: string, sku_lower: string, track_stock: bool, label: string}> $linesByOriginId */
        $linesByOriginId = [];
        foreach ($normalizedLines as $nl) {
            $linesByOriginId[$nl['origin_item_id']] = $nl;
        }
        $allOriginIds = array_keys($linesByOriginId);
        $totalLines = count($allOriginIds);

        /** @var array<string, array<string, string>> $coveredByLoc */
        $coveredByLoc = [];
        foreach ($afterCapacityIds as $locId) {
            $coveredMap = [];
            $missing = [];

            foreach ($normalizedLines as $nl) {
                $originId = $nl['origin_item_id'];
                $matched = null;

                if (isset($byStoreDirect[$locId][$originId])) {
                    $matched = $byStoreDirect[$locId][$originId];
                } elseif ($nl['master_product_id'] !== null && isset($byStoreMaster[$locId][$nl['master_product_id']])) {
                    $matched = $byStoreMaster[$locId][$nl['master_product_id']];
                } elseif ($nl['sku_lower'] !== '' && isset($byStoreSku[$locId][$nl['sku_lower']])) {
                    $matched = $byStoreSku[$locId][$nl['sku_lower']];
                }

                if (! $nl['track_stock']) {
                    $coveredMap[$originId] = $matched !== null ? (string) $matched->id : $originId;

                    continue;
                }

                if ($matched === null) {
                    $missing[] = "{$nl['label']} (not stocked)";

                    continue;
                }

                if ($this->isAlwaysInStockRow($matched)) {
                    $coveredMap[$originId] = (string) $matched->id;

                    continue;
                }

                if (ComboStockService::isComboDetails($matched->details ?? null)) {
                    $comboModel = StoreItem::withoutGlobalScopes()->find($matched->id);
                    $avail = $comboModel
                        ? app(ComboStockService::class)->maxBuildableQty($comboModel, $locId)
                        : 0.0;
                } else {
                    $avail = $availByStoreItem[$locId.':'.((string) $matched->id)] ?? 0.0;
                }
                if ($avail + 0.0001 >= $nl['qty']) {
                    $coveredMap[$originId] = (string) $matched->id;
                } else {
                    $missing[] = sprintf('%s (need %s, avail %s)', $nl['label'], $this->fmtQty($nl['qty']), $this->fmtQty($avail));
                }
            }

            $coveredByLoc[$locId] = $coveredMap;
            if ($missing !== []) {
                $candidateMeta[$locId]['missing_items'] = $missing;
            }
        }

        // Greedy 2-node cover: prefer assigning the maximum number of lines to the nearest candidate first,
        // then assign all remaining uncovered lines wholly to the next nearest candidate covering 100% of them
        // within the same city cluster (never split an order across two different cities).
        $chosenPair = null;
        foreach ($afterCapacityIds as $loc1Id) {
            $loc1Map = $coveredByLoc[$loc1Id] ?? [];
            $loc1CoveredIds = array_values(array_intersect($allOriginIds, array_keys($loc1Map)));
            $loc1Count = count($loc1CoveredIds);

            if ($loc1Count === 0 || $loc1Count >= $totalLines) {
                continue;
            }

            $remainingIds = array_values(array_diff($allOriginIds, $loc1CoveredIds));

            foreach ($afterCapacityIds as $loc2Id) {
                if ($loc2Id === $loc1Id) {
                    continue;
                }
                if (! $this->isNodeInSameClusterAsOrigin($candidateMeta[$loc1Id]['store'], $candidateMeta[$loc2Id]['store'])) {
                    continue;
                }
                $loc2Map = $coveredByLoc[$loc2Id] ?? [];
                $coversAllRemaining = true;
                foreach ($remainingIds as $remId) {
                    if (! isset($loc2Map[$remId])) {
                        $coversAllRemaining = false;
                        break;
                    }
                }
                if ($coversAllRemaining) {
                    $chosenPair = [
                        'leg1_id' => $loc1Id,
                        'leg1_origin_ids' => $loc1CoveredIds,
                        'leg2_id' => $loc2Id,
                        'leg2_origin_ids' => $remainingIds,
                    ];
                    break 2;
                }
            }
        }

        if ($chosenPair === null) {
            return null;
        }

        $suffixes = [1 => 'A', 2 => 'B'];
        $legSpecs = [
            1 => ['id' => $chosenPair['leg1_id'], 'origin_ids' => $chosenPair['leg1_origin_ids']],
            2 => ['id' => $chosenPair['leg2_id'], 'origin_ids' => $chosenPair['leg2_origin_ids']],
        ];

        $selectedIds = [$chosenPair['leg1_id'], $chosenPair['leg2_id']];
        foreach ($afterCapacityIds as $cid) {
            if (in_array($cid, $selectedIds, true)) {
                $candidateMeta[$cid]['status'] = 'selected';
                $candidateMeta[$cid]['skip_reason'] = null;
            } else {
                $candidateMeta[$cid]['status'] = 'skipped';
                $candidateMeta[$cid]['skip_reason'] = ! empty($candidateMeta[$cid]['missing_items'])
                    ? 'out_of_stock'
                    : 'not_selected_for_split';
            }
        }

        $legs = [];
        $splitLegsLog = [];
        foreach ($legSpecs as $legIdx => $spec) {
            $locId = $spec['id'];
            $originIds = $spec['origin_ids'];
            $m = $candidateMeta[$locId];
            /** @var Store $node */
            $node = $m['store'];

            $itemMap = [];
            $lineSkus = [];
            $qtySum = 0.0;
            foreach ($originIds as $oid) {
                $itemMap[$oid] = $coveredByLoc[$locId][$oid] ?? $oid;
                $nl = $linesByOriginId[$oid];
                $qtySum += $nl['qty'];
                $lineSkus[] = $nl['sku'] !== '' ? $nl['sku'] : $nl['label'];
            }

            $effectiveDist = $m['road_distance_km'] ?? $m['distance_km'];
            $effectiveEta = $m['road_eta_minutes'] ?? $m['eta_minutes'];

            $legs[] = [
                'leg_index' => $legIdx,
                'suffix' => $suffixes[$legIdx],
                'store' => $node,
                'store_id' => $locId,
                'store_name' => (string) $node->name,
                'location_role' => $m['location_role'],
                'distance_km' => $effectiveDist,
                'haversine_distance_km' => $m['distance_km'],
                'eta_minutes' => $effectiveEta,
                'distance_provider' => $m['distance_provider'],
                'road_eta_cached' => (bool) $m['road_eta_cached'],
                'item_count' => max(count($originIds), (int) round($qtySum)),
                'line_count' => count($originIds),
                'origin_item_ids' => $originIds,
                'item_map' => $itemMap,
                'line_skus' => $lineSkus,
            ];

            $splitLegsLog[] = [
                'leg_index' => $legIdx,
                'suffix' => $suffixes[$legIdx],
                'store_id' => $locId,
                'store_name' => (string) $node->name,
                'location_role' => $m['location_role'],
                'distance_km' => $effectiveDist,
                'eta_minutes' => $effectiveEta,
                'distance_provider' => $m['distance_provider'],
                'road_eta_cached' => (bool) $m['road_eta_cached'],
                'item_count' => max(count($originIds), (int) round($qtySum)),
                'line_skus' => $lineSkus,
                'origin_item_ids' => $originIds,
            ];
        }

        $orderedLogIds = array_values(array_unique(array_merge($selectedIds, $afterCapacityIds, array_keys($candidateMeta))));
        $candidatesLog = $this->formatCandidatesLog($orderedLogIds, $candidateMeta);

        $leg1Meta = $candidateMeta[$chosenPair['leg1_id']];
        /** @var Store $leg1Store */
        $leg1Store = $leg1Meta['store'];

        return [
            'is_split_order' => true,
            'fulfillment_count' => count($legs),
            'legs' => $legs,
            'any_geo_configured' => $anyGeoConfigured,
            'is_multi_city' => $isMultiCity,
            'decision_log' => [
                'evaluated_at' => now()->toIso8601String(),
                'mode' => $mode,
                'preference' => $preference,
                'is_split_order' => true,
                'is_multi_city' => $isMultiCity,
                'fulfillment_count' => count($legs),
                'customer_pincode' => $cleanPin !== '' ? $cleanPin : null,
                'customer_lat' => $lat,
                'customer_lng' => $lng,
                'is_scheduled' => $isScheduled,
                'winner_id' => (string) $leg1Store->id,
                'winner_name' => (string) $leg1Store->name,
                'winner_role' => $this->normalizeRole($leg1Store),
                'winner_distance_km' => $leg1Meta['distance_km'],
                'distance_provider' => $leg1Meta['distance_provider'],
                'road_distance_km' => $leg1Meta['road_distance_km'],
                'road_eta_minutes' => $leg1Meta['road_eta_minutes'],
                'road_eta_cached' => (bool) $leg1Meta['road_eta_cached'],
                'traffic_eta_tiebreaker' => $useRoadEta,
                'split_legs' => $splitLegsLog,
                'candidates' => $candidatesLog,
            ],
        ];
    }

    /**
     * Run Steps 1–4 (eligibility, serviceability, operating hours, active load cap).
     *
     * @param  array<string, mixed>  $cfg
     * @param  array<string, mixed>  $context
     * @return array{
     *     candidate_meta: array<string, array<string, mixed>>,
     *     after_capacity_ids: list<string>,
     *     nearest_out_of_area_km: ?float,
     *     any_geo_configured: bool,
     *     failure_code: ?string,
     *     failure_message: ?string
     * }
     */
    private function evaluatePreStockPool(Store $originStore, array $cfg, array $context): array
    {
        $tenantId = (string) $originStore->tenant_id;
        $mode = (string) $cfg['mode'];
        $defaultWhId = (string) $cfg['default_warehouse_id'];

        $cleanPin = trim((string) ($context['pincode'] ?? ''));
        $lat = isset($context['lat']) && is_numeric($context['lat']) ? (float) $context['lat'] : null;
        $lng = isset($context['lng']) && is_numeric($context['lng']) ? (float) $context['lng'] : null;
        $isScheduled = ! empty($context['is_scheduled']);
        $checkCapacity = array_key_exists('check_capacity', $context) ? (bool) $context['check_capacity'] : true;
        $skipServiceability = ! empty($context['skip_serviceability']);
        $excludeIds = array_values(array_unique(array_filter(array_map(
            static fn ($id): string => trim((string) $id),
            is_array($context['exclude_store_ids'] ?? null) ? $context['exclude_store_ids'] : []
        ))));

        $hasOnlineCol = Schema::hasColumn('stores', 'accepts_online_orders');
        $hasTypeCol = Schema::hasColumn('stores', 'warehouse_type');

        /** @var array<string, int> $linkedPriorityMap */
        $linkedPriorityMap = [];
        if (Schema::hasTable('warehouse_store_links')) {
            $links = DB::table('warehouse_store_links')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $originStore->id)
                ->orderBy('priority')
                ->get(['warehouse_id', 'priority']);
            foreach ($links as $lnk) {
                $linkedPriorityMap[(string) $lnk->warehouse_id] = (int) $lnk->priority;
            }
        }

        // STEP 1 — Eligibility Pool
        $allOnlineLocations = Store::query()
            ->withoutGlobalScope(TenantScope::class)
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->when($hasOnlineCol, fn ($q) => $q->where('accepts_online_orders', true))
            ->when($excludeIds !== [], fn ($q) => $q->whereNotIn('id', $excludeIds))
            ->orderBy('created_at')
            ->get();

        /** @var list<Store> $pool */
        $pool = [];
        foreach ($allOnlineLocations as $node) {
            $role = $this->normalizeRole($node);
            if ($mode === 'stores' && $role !== 'store') {
                continue;
            }
            if ($mode === 'warehouses' && $role !== 'warehouse') {
                continue;
            }
            if ($role === 'warehouse') {
                $wType = $hasTypeCol ? (string) ($node->warehouse_type ?? 'warehouse') : 'warehouse';
                if ($wType === 'in_store_hub' && ! isset($linkedPriorityMap[(string) $node->id])) {
                    continue;
                }
            }
            $pool[] = $node;
        }

        /** @var array<string, array<string, mixed>> $candidateMeta */
        $candidateMeta = [];
        foreach ($pool as $node) {
            $id = (string) $node->id;
            $coords = $this->extractNodeCoords($node);
            $distanceKm = ($coords !== null && $lat !== null && $lng !== null)
                ? round($this->haversineKm($lat, $lng, $coords['lat'], $coords['lng']), 2)
                : null;
            $candidateMeta[$id] = [
                'store' => $node,
                'id' => $id,
                'name' => (string) $node->name,
                'location_role' => $this->normalizeRole($node),
                'node_lat' => $coords['lat'] ?? null,
                'node_lng' => $coords['lng'] ?? null,
                'distance_km' => $distanceKm,
                'eta_minutes' => $distanceKm !== null ? HaversineDistanceProvider::estimateEtaMinutes($distanceKm) : null,
                'distance_provider' => 'haversine',
                'road_distance_km' => null,
                'road_eta_minutes' => null,
                'road_eta_cached' => false,
                'status' => 'eligible',
                'skip_reason' => null,
                'missing_items' => [],
                'active_orders' => null,
                'max_concurrent_orders' => $node->max_concurrent_orders !== null ? (int) $node->max_concurrent_orders : null,
                'online_routing_priority' => $node->online_routing_priority !== null ? (int) $node->online_routing_priority : 100,
                'is_linked' => isset($linkedPriorityMap[$id]) || ($id === (string) $originStore->id),
                'link_priority' => isset($linkedPriorityMap[$id])
                    ? (int) $linkedPriorityMap[$id]
                    : ($id === (string) $originStore->id ? 0 : ($defaultWhId !== '' && $id === $defaultWhId ? 500 : 9999)),
            ];
        }

        if ($pool === []) {
            return [
                'candidate_meta' => $candidateMeta,
                'after_capacity_ids' => [],
                'nearest_out_of_area_km' => null,
                'any_geo_configured' => false,
                'is_multi_city' => false,
                'failure_code' => 'store_not_accepting_online_orders',
                'failure_message' => $mode === 'warehouses'
                    ? 'No online fulfillment warehouse is currently available.'
                    : 'This store is not currently accepting online orders.',
            ];
        }

        // STEP 2 — Serviceability Filter (Pincode & Haversine Radius — Multi-City Hardened)
        $poolIds = array_keys($candidateMeta);
        $poolSize = count($pool);
        $isMultiCity = $this->isPoolMultiCity($pool);

        /** @var array<string, list<string>> $zonePinsByStore */
        $zonePinsByStore = [];
        if (Schema::hasTable('delivery_zones') && $poolIds !== []) {
            $zoneRows = DB::table('delivery_zones')
                ->whereIn('store_id', $poolIds)
                ->get(['store_id', 'pincode']);
            foreach ($zoneRows as $zr) {
                $zp = trim((string) ($zr->pincode ?? ''));
                if ($zp !== '') {
                    $zonePinsByStore[(string) $zr->store_id][] = $zp;
                }
            }
        }

        $anyGeoConfigured = false;
        /** @var array<string, list<string>> $nodePinsById */
        $nodePinsById = [];
        /** @var array<string, ?float> $nodeRadiusById */
        $nodeRadiusById = [];
        $needsPincodeGeocode = false;

        foreach ($pool as $node) {
            $id = (string) $node->id;
            $pins = $this->extractNodePincodes($node, $zonePinsByStore[$id] ?? []);
            $rad = $this->extractNodeRadiusKm($node);
            $nodePinsById[$id] = $pins;
            $nodeRadiusById[$id] = $rad;

            $hasPins = $pins !== [];
            $hasRad = $rad !== null && $rad > 0.0;
            if ($hasPins || $hasRad) {
                $anyGeoConfigured = true;
            }
            if ($candidateMeta[$id]['node_lat'] !== null && ($hasRad || (! $hasPins && ($poolSize > 1 || $isMultiCity)))) {
                $needsPincodeGeocode = true;
            }
        }

        $hasCustomerPin = $cleanPin !== '';
        $hasCustomerCoords = $lat !== null && $lng !== null;
        $hasGeocodedCoords = false;

        if (! $skipServiceability && $hasCustomerPin && ! $hasCustomerCoords && $needsPincodeGeocode) {
            $geocoded = $this->geocodePincode($cleanPin);
            if ($geocoded !== null) {
                $hasGeocodedCoords = true;
                foreach ($pool as $node) {
                    $id = (string) $node->id;
                    if ($candidateMeta[$id]['node_lat'] !== null && $candidateMeta[$id]['node_lng'] !== null) {
                        $dist = round($this->haversineKm(
                            $geocoded['lat'],
                            $geocoded['lng'],
                            (float) $candidateMeta[$id]['node_lat'],
                            (float) $candidateMeta[$id]['node_lng'],
                        ), 2);
                        $candidateMeta[$id]['distance_km'] = $dist;
                        $candidateMeta[$id]['eta_minutes'] = HaversineDistanceProvider::estimateEtaMinutes($dist);
                    }
                }
            }
        }

        $nearestOutOfAreaKm = null;
        /** @var list<string> $afterGeoIds */
        $afterGeoIds = [];

        foreach ($pool as $node) {
            $id = (string) $node->id;
            $distanceKm = $candidateMeta[$id]['distance_km'];
            $eligible = $this->evaluateNodeServiceability(
                node: $node,
                nodePins: $nodePinsById[$id] ?? [],
                radiusKm: $nodeRadiusById[$id] ?? null,
                distanceKm: $distanceKm,
                cleanPin: $cleanPin,
                hasCustomerCoords: $hasCustomerCoords,
                hasGeocodedCoords: $hasGeocodedCoords,
                skipServiceability: $skipServiceability,
                poolSize: $poolSize,
                anyGeoConfigured: $anyGeoConfigured,
                isMultiCity: $isMultiCity,
            );

            if (! $eligible) {
                $candidateMeta[$id]['status'] = 'skipped';
                $candidateMeta[$id]['skip_reason'] = 'out_of_service_area';
                if ($distanceKm !== null) {
                    $nearestOutOfAreaKm = $nearestOutOfAreaKm === null
                        ? $distanceKm
                        : min($nearestOutOfAreaKm, $distanceKm);
                }

                continue;
            }

            $afterGeoIds[] = $id;
        }

        if ($afterGeoIds === []) {
            $distNote = $nearestOutOfAreaKm !== null
                ? ' Nearest location is '.rtrim(rtrim(number_format($nearestOutOfAreaKm, 1, '.', ''), '0'), '.').' km away.'
                : '';

            return [
                'candidate_meta' => $candidateMeta,
                'after_capacity_ids' => [],
                'nearest_out_of_area_km' => $nearestOutOfAreaKm,
                'any_geo_configured' => $anyGeoConfigured,
                'is_multi_city' => $isMultiCity,
                'failure_code' => 'delivery.out_of_service_area',
                'failure_message' => ($hasCustomerPin && ! $hasCustomerCoords
                    ? "Sorry, we do not deliver to pincode {$cleanPin} yet."
                    : ($hasCustomerPin
                        ? "Sorry, we do not deliver to your location ({$cleanPin}) yet."
                        : 'Your location is currently outside our delivery service area.')).$distNote,
            ];
        }

        // STEP 3 — Operating Hours Filter
        // Q1 Option A: Scheduled slots only bypass operating hours when `allow_scheduled_orders_when_closed` is explicitly true.
        // Non-checkout discovery passes (checkServiceability fallback / catalog browsing) explicitly pass `bypass_hours_check = true`.
        $bypassHoursCheck = ! empty($context['bypass_hours_check']);
        $allowScheduledWhenClosed = array_key_exists('allow_scheduled_orders_when_closed', $context)
            ? (bool) $context['allow_scheduled_orders_when_closed']
            : $this->allowScheduledOrdersWhenClosed($originStore);

        /** @var list<string> $afterHoursIds */
        $afterHoursIds = [];
        if ($bypassHoursCheck || ($isScheduled && $allowScheduledWhenClosed)) {
            $afterHoursIds = $afterGeoIds;
        } else {
            foreach ($afterGeoIds as $id) {
                /** @var Store $node */
                $node = $candidateMeta[$id]['store'];
                if (! $this->isNodeOpenNow($node)) {
                    $candidateMeta[$id]['status'] = 'skipped';
                    $candidateMeta[$id]['skip_reason'] = 'closed_now';

                    continue;
                }
                $afterHoursIds[] = $id;
            }
        }

        if ($afterHoursIds === []) {
            $originEval = app(StoreAvailabilityService::class)->evaluate($originStore);
            $customClosedMsg = is_string($originEval['closed_message'] ?? null) && trim($originEval['closed_message']) !== ''
                ? trim($originEval['closed_message'])
                : null;
            $closedFailureMsg = $allowScheduledWhenClosed
                ? ($customClosedMsg ?: 'All nearby fulfillment locations are currently closed. Please schedule a delivery slot or check back later.')
                : ($customClosedMsg ?: StoreAvailabilityService::DEFAULT_OUTSIDE_HOURS_MESSAGE);

            return [
                'candidate_meta' => $candidateMeta,
                'after_capacity_ids' => [],
                'nearest_out_of_area_km' => $nearestOutOfAreaKm,
                'any_geo_configured' => $anyGeoConfigured,
                'is_multi_city' => $isMultiCity,
                'failure_code' => 'delivery.all_locations_closed',
                'failure_message' => $closedFailureMsg,
            ];
        }

        // STEP 4 — Active Load Cap Filter (batched SQL GROUP BY)
        /** @var array<string, int> $activeOrderCounts */
        $activeOrderCounts = [];
        if (Schema::hasTable('orders') && $afterHoursIds !== []) {
            $countRows = DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->whereIn('status', self::ACTIVE_LOAD_STATUSES)
                ->where('created_at', '>=', now()->subDays(2))
                ->where(function ($q) use ($afterHoursIds): void {
                    $q->whereIn('allocated_store_id', $afterHoursIds)
                        ->orWhere(function ($sub) use ($afterHoursIds): void {
                            $sub->whereNull('allocated_store_id')
                                ->whereIn('store_id', $afterHoursIds);
                        });
                })
                ->selectRaw('COALESCE(allocated_store_id, store_id) as loc_id, COUNT(*) as cnt')
                ->groupBy(DB::raw('COALESCE(allocated_store_id, store_id)'))
                ->get();

            foreach ($countRows as $cr) {
                $activeOrderCounts[(string) $cr->loc_id] = (int) $cr->cnt;
            }

            if (Schema::hasTable('order_fulfillments')) {
                $legRows = DB::table('order_fulfillments')
                    ->where('tenant_id', $tenantId)
                    ->where('leg_index', '>', 1)
                    ->whereIn('store_id', $afterHoursIds)
                    ->whereIn('status', self::ACTIVE_LOAD_STATUSES)
                    ->where('created_at', '>=', now()->subDays(2))
                    ->selectRaw('store_id as loc_id, COUNT(*) as cnt')
                    ->groupBy('store_id')
                    ->get();

                foreach ($legRows as $lr) {
                    $lid = (string) $lr->loc_id;
                    $activeOrderCounts[$lid] = ($activeOrderCounts[$lid] ?? 0) + (int) $lr->cnt;
                }
            }
        }

        /** @var list<string> $afterCapacityIds */
        $afterCapacityIds = [];
        foreach ($afterHoursIds as $id) {
            $activeCount = $activeOrderCounts[$id] ?? 0;
            $candidateMeta[$id]['active_orders'] = $activeCount;
            $maxCap = $candidateMeta[$id]['max_concurrent_orders'];

            if ($checkCapacity && $maxCap !== null && $maxCap > 0 && $activeCount >= $maxCap) {
                $candidateMeta[$id]['status'] = 'skipped';
                $candidateMeta[$id]['skip_reason'] = 'overloaded_capacity';

                continue;
            }
            $afterCapacityIds[] = $id;
        }

        if ($afterCapacityIds === []) {
            return [
                'candidate_meta' => $candidateMeta,
                'after_capacity_ids' => [],
                'nearest_out_of_area_km' => $nearestOutOfAreaKm,
                'any_geo_configured' => $anyGeoConfigured,
                'is_multi_city' => $isMultiCity,
                'failure_code' => 'delivery.all_locations_busy',
                'failure_message' => 'All nearby fulfillment locations are currently at full capacity. Please try again shortly.',
            ];
        }

        return [
            'candidate_meta' => $candidateMeta,
            'after_capacity_ids' => $afterCapacityIds,
            'nearest_out_of_area_km' => $nearestOutOfAreaKm,
            'any_geo_configured' => $anyGeoConfigured,
            'is_multi_city' => $isMultiCity,
            'failure_code' => null,
            'failure_message' => null,
        ];
    }

    /**
     * Batched 2-query lookup of candidate store_items and stock_balances across surviving nodes (zero N+1).
     *
     * @param  list<string>  $storeIds
     * @param  list<array{origin_item_id: string, qty: float, master_product_id: ?string, sku: string, sku_lower: string, track_stock: bool, label: string}>  $normalizedLines
     * @return array{
     *     by_store_direct: array<string, array<string, object>>,
     *     by_store_master: array<string, array<string, object>>,
     *     by_store_sku: array<string, array<string, object>>,
     *     avail_by_store_item: array<string, float>
     * }
     */
    private function fetchCandidateStockMatrix(array $storeIds, array $normalizedLines): array
    {
        $originItemIds = [];
        $masterProductIds = [];
        $lowerSkus = [];
        foreach ($normalizedLines as $nl) {
            $originItemIds[] = $nl['origin_item_id'];
            if ($nl['master_product_id'] !== null && $nl['master_product_id'] !== '') {
                $masterProductIds[] = $nl['master_product_id'];
            }
            if ($nl['sku_lower'] !== '') {
                $lowerSkus[] = $nl['sku_lower'];
            }
        }
        $originItemIds = array_values(array_unique($originItemIds));
        $masterProductIds = array_values(array_unique($masterProductIds));
        $lowerSkus = array_values(array_unique($lowerSkus));

        $candItems = DB::table('store_items')
            ->whereIn('store_id', $storeIds)
            ->whereNull('deleted_at')
            ->where(function ($qb) use ($originItemIds, $masterProductIds, $lowerSkus): void {
                $hasClause = false;
                if ($originItemIds !== []) {
                    $qb->whereIn('id', $originItemIds);
                    $hasClause = true;
                }
                if ($masterProductIds !== []) {
                    $hasClause
                        ? $qb->orWhereIn('master_product_id', $masterProductIds)
                        : $qb->whereIn('master_product_id', $masterProductIds);
                    $hasClause = true;
                }
                if ($lowerSkus !== []) {
                    $placeholders = implode(',', array_fill(0, count($lowerSkus), '?'));
                    $hasClause
                        ? $qb->orWhereRaw("LOWER(TRIM(sku)) IN ({$placeholders})", $lowerSkus)
                        : $qb->whereRaw("LOWER(TRIM(sku)) IN ({$placeholders})", $lowerSkus);
                }
            })
            ->get(['id', 'store_id', 'master_product_id', 'sku', 'track_stock', 'details']);

        $candItemIds = $candItems->pluck('id')->map(static fn ($v): string => (string) $v)->values()->all();

        /** @var array<string, float> $availByStoreItem */
        $availByStoreItem = [];
        if ($candItemIds !== []) {
            $balRows = DB::table('stock_balances')
                ->whereIn('store_id', $storeIds)
                ->whereIn('store_item_id', $candItemIds)
                ->get(['store_id', 'store_item_id', 'on_hand', 'reserved']);
            foreach ($balRows as $br) {
                $key = ((string) $br->store_id).':'.((string) $br->store_item_id);
                $availByStoreItem[$key] = max(0.0, (float) $br->on_hand - (float) ($br->reserved ?? 0.0));
            }
        }

        $byStoreDirect = [];
        $byStoreMaster = [];
        $byStoreSku = [];
        foreach ($candItems as $ci) {
            $sId = (string) $ci->store_id;
            $ciId = (string) $ci->id;
            $byStoreDirect[$sId][$ciId] = $ci;
            if (! empty($ci->master_product_id)) {
                $mKey = (string) $ci->master_product_id;
                if (! isset($byStoreMaster[$sId][$mKey])) {
                    $byStoreMaster[$sId][$mKey] = $ci;
                }
            }
            $skuKey = strtolower(trim((string) ($ci->sku ?? '')));
            if ($skuKey !== '' && ! isset($byStoreSku[$sId][$skuKey])) {
                $byStoreSku[$sId][$skuKey] = $ci;
            }
        }

        return [
            'by_store_direct' => $byStoreDirect,
            'by_store_master' => $byStoreMaster,
            'by_store_sku' => $byStoreSku,
            'avail_by_store_item' => $availByStoreItem,
        ];
    }

    /**
     * @param  list<string>  $ids
     * @param  array<string, array<string, mixed>>  $candidateMeta
     */
    private function sortCandidateIdsByHaversine(array &$ids, array $candidateMeta, string $mode, string $preference): void
    {
        usort($ids, function (string $aId, string $bId) use ($candidateMeta, $mode, $preference): int {
            $a = $candidateMeta[$aId];
            $b = $candidateMeta[$bId];

            if ($mode === 'smart_auto' && $preference === 'warehouse_first') {
                $aBucket = $a['location_role'] === 'warehouse' ? 0 : 1;
                $bBucket = $b['location_role'] === 'warehouse' ? 0 : 1;
                if ($aBucket !== $bBucket) {
                    return $aBucket <=> $bBucket;
                }
            }

            $aHasDist = $a['distance_km'] !== null ? 0 : 1;
            $bHasDist = $b['distance_km'] !== null ? 0 : 1;
            if ($aHasDist !== $bHasDist) {
                return $aHasDist <=> $bHasDist;
            }
            if ($a['distance_km'] !== null && $b['distance_km'] !== null) {
                $diff = $a['distance_km'] - $b['distance_km'];
                if (abs($diff) > 0.0001) {
                    return $diff <=> 0.0;
                }
            }

            $aLinked = $a['is_linked'] ? 0 : 1;
            $bLinked = $b['is_linked'] ? 0 : 1;
            if ($aLinked !== $bLinked) {
                return $aLinked <=> $bLinked;
            }
            if ($a['link_priority'] !== $b['link_priority']) {
                return $a['link_priority'] <=> $b['link_priority'];
            }

            if ($a['online_routing_priority'] !== $b['online_routing_priority']) {
                return $a['online_routing_priority'] <=> $b['online_routing_priority'];
            }

            /** @var Store $aStore */
            $aStore = $a['store'];
            /** @var Store $bStore */
            $bStore = $b['store'];
            $aCreated = $aStore->created_at ? $aStore->created_at->format('Y-m-d H:i:s.u') : '';
            $bCreated = $bStore->created_at ? $bStore->created_at->format('Y-m-d H:i:s.u') : '';
            $cmpCreated = strcmp($aCreated, $bCreated);
            if ($cmpCreated !== 0) {
                return $cmpCreated;
            }

            return strcmp($aId, $bId);
        });
    }

    /**
     * Refine the top-3 Haversine finalists via GoogleRoutesDistanceProvider (or bound DistanceProviderInterface)
     * and re-sort within the same priority bucket by road ETA ASC, then distance ASC, then online_routing_priority ASC.
     *
     * @param  list<string>  $ids
     * @param  array<string, array<string, mixed>>  $candidateMeta
     */
    private function refineTopCandidatesWithRoadEta(
        array &$ids,
        array &$candidateMeta,
        float $lat,
        float $lng,
        string $mode,
        string $preference,
    ): void {
        $topSlice = array_slice($ids, 0, GoogleRoutesDistanceProvider::MAX_API_DESTINATIONS);
        $restSlice = array_slice($ids, GoogleRoutesDistanceProvider::MAX_API_DESTINATIONS);

        $destinations = [];
        foreach ($topSlice as $cid) {
            $m = $candidateMeta[$cid];
            if ($m['node_lat'] !== null && $m['node_lng'] !== null) {
                $destinations[] = [
                    'store_id' => $cid,
                    'lat' => (float) $m['node_lat'],
                    'lng' => (float) $m['node_lng'],
                ];
            }
        }

        if ($destinations === []) {
            return;
        }

        /** @var DistanceProviderInterface $provider */
        $provider = app()->bound(DistanceProviderInterface::class)
            ? app(DistanceProviderInterface::class)
            : app(GoogleRoutesDistanceProvider::class);

        $measurements = $provider->measureMany($lat, $lng, $destinations);

        foreach ($measurements as $cid => $measured) {
            if (! isset($candidateMeta[$cid])) {
                continue;
            }
            $candidateMeta[$cid]['distance_provider'] = $measured['provider'];
            $candidateMeta[$cid]['road_distance_km'] = $measured['distance_km'];
            $candidateMeta[$cid]['road_eta_minutes'] = $measured['eta_minutes'];
            $candidateMeta[$cid]['road_eta_cached'] = (bool) $measured['cached'];
            $candidateMeta[$cid]['eta_minutes'] = $measured['eta_minutes'];
        }

        usort($topSlice, function (string $aId, string $bId) use ($candidateMeta, $mode, $preference): int {
            $a = $candidateMeta[$aId];
            $b = $candidateMeta[$bId];

            // Keep role priority bucket intact when smart_auto + warehouse_first
            if ($mode === 'smart_auto' && $preference === 'warehouse_first') {
                $aBucket = $a['location_role'] === 'warehouse' ? 0 : 1;
                $bBucket = $b['location_role'] === 'warehouse' ? 0 : 1;
                if ($aBucket !== $bBucket) {
                    return $aBucket <=> $bBucket;
                }
            }

            // Road ETA minutes ASC (nulls last)
            $aEta = $a['road_eta_minutes'] ?? $a['eta_minutes'];
            $bEta = $b['road_eta_minutes'] ?? $b['eta_minutes'];
            $aHasEta = $aEta !== null ? 0 : 1;
            $bHasEta = $bEta !== null ? 0 : 1;
            if ($aHasEta !== $bHasEta) {
                return $aHasEta <=> $bHasEta;
            }
            if ($aEta !== null && $bEta !== null && $aEta !== $bEta) {
                return $aEta <=> $bEta;
            }

            // Road distance (or Haversine) ASC (nulls last)
            $aDist = $a['road_distance_km'] ?? $a['distance_km'];
            $bDist = $b['road_distance_km'] ?? $b['distance_km'];
            $aHasDist = $aDist !== null ? 0 : 1;
            $bHasDist = $bDist !== null ? 0 : 1;
            if ($aHasDist !== $bHasDist) {
                return $aHasDist <=> $bHasDist;
            }
            if ($aDist !== null && $bDist !== null) {
                $diff = $aDist - $bDist;
                if (abs($diff) > 0.0001) {
                    return $diff <=> 0.0;
                }
            }

            // online_routing_priority ASC
            if ($a['online_routing_priority'] !== $b['online_routing_priority']) {
                return $a['online_routing_priority'] <=> $b['online_routing_priority'];
            }

            // is_linked DESC, link_priority ASC
            $aLinked = $a['is_linked'] ? 0 : 1;
            $bLinked = $b['is_linked'] ? 0 : 1;
            if ($aLinked !== $bLinked) {
                return $aLinked <=> $bLinked;
            }
            if ($a['link_priority'] !== $b['link_priority']) {
                return $a['link_priority'] <=> $b['link_priority'];
            }

            /** @var Store $aStore */
            $aStore = $a['store'];
            /** @var Store $bStore */
            $bStore = $b['store'];
            $aCreated = $aStore->created_at ? $aStore->created_at->format('Y-m-d H:i:s.u') : '';
            $bCreated = $bStore->created_at ? $bStore->created_at->format('Y-m-d H:i:s.u') : '';
            $cmpCreated = strcmp($aCreated, $bCreated);
            if ($cmpCreated !== 0) {
                return $cmpCreated;
            }

            return strcmp($aId, $bId);
        });

        $ids = array_values(array_merge($topSlice, $restSlice));
    }

    /**
     * Public storefront serviceability check (Steps 1-3, check_stock = false).
     *
     * @return array{
     *     serviceable: bool,
     *     pincode: ?string,
     *     delivery_charge_paise: int,
     *     delivery_fee_paise: int,
     *     estimated_promise: ?string,
     *     nearest_location: ?array{id: string, name: string, location_role: string, distance_km: ?float},
     *     out_of_area_nearest_km: ?float,
     *     all_closed_now: bool,
     *     message: string
     * }
     */
    public function checkServiceability(Store $originStore, ?string $pincode, ?float $lat, ?float $lng): array
    {
        $cleanPin = trim((string) ($pincode ?? ''));

        $res = $this->resolve($originStore, [], [
            'pincode' => $cleanPin !== '' ? $cleanPin : null,
            'lat' => $lat,
            'lng' => $lng,
            'is_scheduled' => false,
            'check_stock' => false,
            'check_capacity' => false,
        ]);

        $storeSettings = is_array($originStore->settings) ? $originStore->settings : [];
        $onlineSettings = is_array($storeSettings['online_store'] ?? null) ? $storeSettings['online_store'] : [];
        $shipping = is_array($onlineSettings['shipping'] ?? null) ? $onlineSettings['shipping'] : [];
        $checkout = is_array($onlineSettings['checkout'] ?? null) ? $onlineSettings['checkout'] : [];
        $standardFeePaise = max(0, (int) round(((float) ($shipping['standardDeliveryFee'] ?? ($checkout['deliveryFee'] ?? 0))) * 100));

        $promise = app(DeliveryPromiseService::class)->computeForOrder($originStore);
        $estimatedPromise = $promise['estimated_delivery_label'] ?? null;

        $failureCode = $res['failure_code'];

        if ($failureCode === 'store_not_accepting_online_orders') {
            return [
                'serviceable' => false,
                'pincode' => $cleanPin !== '' ? $cleanPin : null,
                'delivery_charge_paise' => 0,
                'delivery_fee_paise' => 0,
                'estimated_promise' => null,
                'nearest_location' => null,
                'out_of_area_nearest_km' => null,
                'all_closed_now' => false,
                'message' => $res['failure_message'] ?: 'This store is currently not accepting online orders.',
            ];
        }

        if ($failureCode === 'delivery.out_of_service_area') {
            return [
                'serviceable' => false,
                'pincode' => $cleanPin !== '' ? $cleanPin : null,
                'delivery_charge_paise' => 0,
                'delivery_fee_paise' => 0,
                'estimated_promise' => null,
                'nearest_location' => null,
                'out_of_area_nearest_km' => $res['nearest_out_of_area_km'],
                'all_closed_now' => false,
                'message' => $res['failure_message'] ?: 'Sorry, we do not deliver to this location yet.',
            ];
        }

        $allClosedNow = $failureCode === 'delivery.all_locations_closed';
        $winner = $res['winner'];
        $winnerDist = $res['decision_log']['winner_distance_km'] ?? null;

        // When all serviceable locations are closed right now, still identify the nearest serviceable location
        // for display / scheduled delivery via an hours-bypassed pass.
        if ($allClosedNow && $winner === null) {
            $scheduledRes = $this->resolve($originStore, [], [
                'pincode' => $cleanPin !== '' ? $cleanPin : null,
                'lat' => $lat,
                'lng' => $lng,
                'is_scheduled' => true,
                'bypass_hours_check' => true,
                'check_stock' => false,
                'check_capacity' => false,
            ]);
            $winner = $scheduledRes['winner'];
            $winnerDist = $scheduledRes['decision_log']['winner_distance_km'] ?? null;
        }

        $chargePaise = $standardFeePaise;
        if ($cleanPin !== '' && Schema::hasTable('delivery_zones')) {
            $lookupIds = array_values(array_unique(array_filter([
                $winner ? (string) $winner->id : null,
                (string) $originStore->id,
            ])));
            $matchedZone = DB::table('delivery_zones')
                ->whereIn('store_id', $lookupIds)
                ->where('pincode', $cleanPin)
                ->orderByRaw('CASE WHEN store_id = ? THEN 0 ELSE 1 END', [$winner ? (string) $winner->id : (string) $originStore->id])
                ->first();
            if ($matchedZone) {
                $chargePaise = max(0, (int) $matchedZone->charge_paise);
            }
        }

        $nearestLocation = $winner ? [
            'id' => (string) $winner->id,
            'name' => (string) $winner->name,
            'location_role' => $this->normalizeRole($winner),
            'distance_km' => $winnerDist,
        ] : null;

        if ($allClosedNow) {
            return [
                'serviceable' => true,
                'pincode' => $cleanPin !== '' ? $cleanPin : null,
                'delivery_charge_paise' => $chargePaise,
                'delivery_fee_paise' => $chargePaise,
                'estimated_promise' => $estimatedPromise,
                'nearest_location' => $nearestLocation,
                'out_of_area_nearest_km' => null,
                'all_closed_now' => true,
                'message' => 'Delivery is available to your area, but all nearby locations are currently closed. You can schedule a delivery slot.',
            ];
        }

        return [
            'serviceable' => true,
            'pincode' => $cleanPin !== '' ? $cleanPin : null,
            'delivery_charge_paise' => $chargePaise,
            'delivery_fee_paise' => $chargePaise,
            'estimated_promise' => $estimatedPromise,
            'nearest_location' => $nearestLocation,
            'out_of_area_nearest_km' => null,
            'all_closed_now' => false,
            'message' => $cleanPin !== '' ? "Delivery available to {$cleanPin}." : 'Delivery available at your location.',
        ];
    }

    /**
     * Return ranked eligible location IDs for storefront catalog browsing (`SaleController::publicItems`).
     *
     * @return list<string>
     */
    public function eligibleBrowsingStoreIds(Store $originStore, ?string $pincode = null, ?float $lat = null, ?float $lng = null): array
    {
        $res = $this->resolve($originStore, [], [
            'pincode' => $pincode,
            'lat' => $lat,
            'lng' => $lng,
            'is_scheduled' => true,
            'bypass_hours_check' => true,
            'check_stock' => false,
            'check_capacity' => false,
        ]);

        return array_values(array_map(
            static fn (Store $s): string => (string) $s->id,
            $res['ranked_candidates']
        ));
    }

    /**
     * Determine whether the tenant/store explicitly opted into accepting scheduled delivery slots
     * while outside operational hours (Q1 Option A: default false).
     */
    public function allowScheduledOrdersWhenClosed(Store $originStore): bool
    {
        $settings = is_array($originStore->settings) ? $originStore->settings : [];
        $rich = is_array($settings['hours_availability'] ?? null) ? $settings['hours_availability'] : null;
        if ($rich !== null && array_key_exists('allow_scheduled_orders_when_closed', $rich)) {
            return (bool) $rich['allow_scheduled_orders_when_closed'];
        }

        $profile = TenantSettings::forTenant((string) $originStore->tenant_id);
        if (array_key_exists('allow_scheduled_orders_when_closed', $profile)) {
            return (bool) $profile['allow_scheduled_orders_when_closed'];
        }

        return false;
    }

    /**
     * Evaluate effective storefront operational availability across the tenant's active fulfillment pool
     * according to `resolveModeAndPreference($originStore->tenant_id)`.
     *
     * @return array<string, mixed>
     */
    public function evaluatePoolAvailability(
        Store $originStore,
        ?CarbonInterface $at = null,
        ?string $pincode = null,
        ?float $lat = null,
        ?float $lng = null,
    ): array {
        $availabilityService = app(StoreAvailabilityService::class);
        $originEval = $availabilityService->evaluate($originStore, $at);
        $allowScheduled = $this->allowScheduledOrdersWhenClosed($originStore);
        $originEval['allow_scheduled_orders_when_closed'] = $allowScheduled;

        $tenantId = (string) $originStore->tenant_id;
        $cfg = $this->resolveModeAndPreference($tenantId);
        $mode = $cfg['mode'];

        $hasOnlineCol = Schema::hasColumn('stores', 'accepts_online_orders');
        $hasTypeCol = Schema::hasColumn('stores', 'warehouse_type');

        $linkedWarehouseIds = [];
        if (Schema::hasTable('warehouse_store_links')) {
            $linkedWarehouseIds = DB::table('warehouse_store_links')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $originStore->id)
                ->pluck('warehouse_id')
                ->map(static fn ($id): string => (string) $id)
                ->flip()
                ->all();
        }

        $allOnlineLocations = Store::query()
            ->withoutGlobalScope(TenantScope::class)
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->when($hasOnlineCol, fn ($q) => $q->where('accepts_online_orders', true))
            ->orderBy('created_at')
            ->get();

        /** @var list<Store> $pool */
        $pool = [];
        foreach ($allOnlineLocations as $node) {
            $role = $this->normalizeRole($node);
            if ($mode === 'stores' && $role !== 'store') {
                continue;
            }
            if ($mode === 'warehouses' && $role !== 'warehouse') {
                continue;
            }
            if ($role === 'warehouse') {
                $wType = $hasTypeCol ? (string) ($node->warehouse_type ?? 'warehouse') : 'warehouse';
                if ($wType === 'in_store_hub' && ! isset($linkedWarehouseIds[(string) $node->id])) {
                    continue;
                }
            }
            $pool[] = $node;
        }

        // Bug A8: Narrow pool by customer geo (when supplied) or by origin city/cluster so a different city's
        // open store/darkstore never makes a closed city's storefront falsely report "Open Now".
        if ($pool !== []) {
            $cleanPin = trim((string) ($pincode ?? ''));
            $hasCoords = $lat !== null && $lng !== null;
            if ($cleanPin !== '' || $hasCoords) {
                $geoFiltered = $this->filterPoolByGeo($pool, $cleanPin, $lat, $lng);
                $pool = $geoFiltered !== []
                    ? $geoFiltered
                    : array_values(array_filter(
                        $pool,
                        fn (Store $n): bool => $this->isNodeInSameClusterAsOrigin($originStore, $n, $linkedWarehouseIds),
                    ));
            } else {
                $pool = array_values(array_filter(
                    $pool,
                    fn (Store $n): bool => $this->isNodeInSameClusterAsOrigin($originStore, $n, $linkedWarehouseIds),
                ));
            }
        }

        // Single-store 'stores' mode (or empty pool fallback): return origin store's direct evaluation
        if ($pool === [] || ($mode === 'stores' && count($pool) === 1 && (string) $pool[0]->id === (string) $originStore->id)) {
            return $originEval;
        }

        $firstOpenEval = null;
        $earliestClosedEval = null;
        $earliestClosedTs = null;
        $firstClosedEval = null;

        foreach ($pool as $node) {
            $nodeEval = (string) $node->id === (string) $originStore->id
                ? $originEval
                : $availabilityService->evaluate($node, $at);
            $nodeOpen = $this->isNodeOpenNow($node, $at);

            if ($nodeOpen) {
                if ($firstOpenEval === null || (string) $node->id === (string) $originStore->id) {
                    $firstOpenEval = $nodeEval;
                }

                continue;
            }

            if ($firstClosedEval === null) {
                $firstClosedEval = $nodeEval;
            }

            $nextOpenAt = is_string($nodeEval['next_open_at'] ?? null) ? trim($nodeEval['next_open_at']) : '';
            if ($nextOpenAt !== '') {
                try {
                    $ts = Carbon::parse($nextOpenAt)->getTimestamp();
                    if ($earliestClosedTs === null || $ts < $earliestClosedTs) {
                        $earliestClosedTs = $ts;
                        $earliestClosedEval = $nodeEval;
                    }
                } catch (\Throwable) {
                }
            }
        }

        if ($firstOpenEval !== null) {
            return array_merge($originEval, [
                'open' => $firstOpenEval['open'] ?? $originEval['open'],
                'close' => $firstOpenEval['close'] ?? $originEval['close'],
                'open_now' => true,
                'is_open' => true,
                'status_reason' => 'open',
                'closed_message' => null,
                'hours_label' => $firstOpenEval['hours_label'] ?? $originEval['hours_label'] ?? null,
                'next_open_at' => null,
                'next_open_label' => null,
                'allow_scheduled_orders_when_closed' => $allowScheduled,
            ]);
        }

        $chosenClosed = $earliestClosedEval ?? $firstClosedEval ?? $originEval;
        $closedMessage = (! empty($originEval['closed_message']) && ! ($originEval['open_now'] ?? true))
            ? $originEval['closed_message']
            : ($chosenClosed['closed_message'] ?? StoreAvailabilityService::DEFAULT_OUTSIDE_HOURS_MESSAGE);

        return array_merge($originEval, [
            'open' => $chosenClosed['open'] ?? $originEval['open'],
            'close' => $chosenClosed['close'] ?? $originEval['close'],
            'open_now' => false,
            'is_open' => (bool) ($chosenClosed['is_open'] ?? false),
            'status_reason' => (string) ($chosenClosed['status_reason'] ?? 'outside_hours'),
            'closed_message' => $closedMessage,
            'hours_label' => $chosenClosed['hours_label'] ?? $originEval['hours_label'] ?? null,
            'next_open_at' => $chosenClosed['next_open_at'] ?? null,
            'next_open_label' => $chosenClosed['next_open_label'] ?? null,
            'allow_scheduled_orders_when_closed' => $allowScheduled,
        ]);
    }

    /**
     * Batched, zero-N+1 version of `evaluatePoolAvailability()` for public store listings and search.
     *
     * Executes at most 1 query for all active online locations across all supplied tenants (plus 1
     * query for `warehouse_store_links` ONLY if an `in_store_hub` warehouse is present), and 0
     * queries against `tenants` when `$tenantSettingsByTenantId` is provided.
     *
     * @param  iterable<int|string, Store>  $stores
     * @param  array<string, array<string, mixed>>|null  $tenantSettingsByTenantId
     * @return array<string, array<string, mixed>> Map of store_id => availability array
     */
    public function evaluatePoolAvailabilityBatch(
        iterable $stores,
        ?array $tenantSettingsByTenantId = null,
        ?CarbonInterface $at = null,
        ?string $pincode = null,
        ?float $lat = null,
        ?float $lng = null,
    ): array {
        $storeList = [];
        $tenantIds = [];
        foreach ($stores as $s) {
            $storeList[] = $s;
            $tid = (string) $s->tenant_id;
            if ($tid !== '') {
                $tenantIds[$tid] = true;
            }
        }
        if ($storeList === []) {
            return [];
        }

        $tenantIdList = array_keys($tenantIds);
        $availabilityService = app(StoreAvailabilityService::class);

        if ($tenantSettingsByTenantId === null) {
            $tenantSettingsByTenantId = [];
            $tRows = DB::table('tenants')->whereIn('id', $tenantIdList)->get(['id', 'settings']);
            foreach ($tRows as $tr) {
                $decoded = is_string($tr->settings ?? null)
                    ? (json_decode((string) $tr->settings, true) ?: [])
                    : (is_array($tr->settings ?? null) ? $tr->settings : []);
                $tenantSettingsByTenantId[(string) $tr->id] = $decoded;
            }
        }

        $allOnlineLocations = Store::query()
            ->withoutGlobalScope(TenantScope::class)
            ->whereIn('tenant_id', $tenantIdList)
            ->where('status', 'active')
            ->where('accepts_online_orders', true)
            ->orderBy('created_at')
            ->get([
                'id',
                'tenant_id',
                'location_role',
                'warehouse_type',
                'accepts_online_orders',
                'city',
                'pincode',
                'lat',
                'lng',
                'service_radius_km',
                'serviceable_pincodes',
                'timezone',
                'settings',
                'status',
                'created_at',
            ]);

        /** @var array<string, list<Store>> $onlineByTenant */
        $onlineByTenant = [];
        $hasAnyInStoreHub = false;
        $allOnlineIds = [];
        foreach ($allOnlineLocations as $loc) {
            $tid = (string) $loc->tenant_id;
            $onlineByTenant[$tid][] = $loc;
            $allOnlineIds[] = (string) $loc->id;
            if (
                $this->normalizeRole($loc) === 'warehouse'
                && (string) ($loc->warehouse_type ?? 'warehouse') === 'in_store_hub'
            ) {
                $hasAnyInStoreHub = true;
            }
        }

        $cleanPin = trim((string) ($pincode ?? ''));
        $hasCoords = $lat !== null && $lng !== null;
        /** @var array<string, list<string>> $zonePinsByStore */
        $zonePinsByStore = [];
        if ($cleanPin !== '' && $allOnlineIds !== [] && Schema::hasTable('delivery_zones')) {
            foreach (DB::table('delivery_zones')->whereIn('store_id', $allOnlineIds)->get(['store_id', 'pincode']) as $zr) {
                $zp = trim((string) ($zr->pincode ?? ''));
                if ($zp !== '') {
                    $zonePinsByStore[(string) $zr->store_id][] = $zp;
                }
            }
        }

        /** @var array<string, array<string, bool>> $linkedByStoreId */
        $linkedByStoreId = [];
        if ($hasAnyInStoreHub) {
            $linkRows = DB::table('warehouse_store_links')
                ->whereIn('tenant_id', $tenantIdList)
                ->get(['store_id', 'warehouse_id']);
            foreach ($linkRows as $lr) {
                $linkedByStoreId[(string) $lr->store_id][(string) $lr->warehouse_id] = true;
            }
        }

        $nodeEvalCache = [];
        $nodeOpenCache = [];
        $results = [];

        foreach ($storeList as $originStore) {
            $originId = (string) $originStore->id;
            $tid = (string) $originStore->tenant_id;
            $tSettings = $tenantSettingsByTenantId[$tid] ?? [];
            $profile = is_array($tSettings['profile'] ?? null) ? $tSettings['profile'] : [];

            $rawSource = strtolower(trim((string) ($profile['online_fulfillment_source'] ?? ($tSettings['online_fulfillment_source'] ?? 'stores'))));
            $mode = match (true) {
                in_array($rawSource, ['warehouses', 'dark_stores'], true) => 'warehouses',
                in_array($rawSource, ['smart_auto', 'warehouse_then_store', 'dark_store_then_store'], true) => 'smart_auto',
                default => 'stores',
            };

            $originEval = $nodeEvalCache[$originId] ??= $availabilityService->evaluate($originStore, $at);
            $originSettings = is_array($originStore->settings) ? $originStore->settings : [];
            $rich = is_array($originSettings['hours_availability'] ?? null) ? $originSettings['hours_availability'] : null;
            $allowScheduled = ($rich !== null && array_key_exists('allow_scheduled_orders_when_closed', $rich))
                ? (bool) $rich['allow_scheduled_orders_when_closed']
                : (bool) ($profile['allow_scheduled_orders_when_closed'] ?? ($tSettings['allow_scheduled_orders_when_closed'] ?? false));
            $originEval['allow_scheduled_orders_when_closed'] = $allowScheduled;

            $linkedForOrigin = $linkedByStoreId[$originId] ?? [];
            $pool = [];
            foreach ($onlineByTenant[$tid] ?? [] as $node) {
                $role = $this->normalizeRole($node);
                if ($mode === 'stores' && $role !== 'store') {
                    continue;
                }
                if ($mode === 'warehouses' && $role !== 'warehouse') {
                    continue;
                }
                if ($role === 'warehouse') {
                    $wType = (string) ($node->warehouse_type ?? 'warehouse');
                    if ($wType === 'in_store_hub' && empty($linkedForOrigin[(string) $node->id])) {
                        continue;
                    }
                }
                $pool[] = $node;
            }

            if ($pool !== []) {
                if ($cleanPin !== '' || $hasCoords) {
                    $geoFiltered = $this->filterPoolByGeo($pool, $cleanPin, $lat, $lng, $zonePinsByStore);
                    $pool = $geoFiltered !== []
                        ? $geoFiltered
                        : array_values(array_filter(
                            $pool,
                            fn (Store $n): bool => $this->isNodeInSameClusterAsOrigin($originStore, $n, $linkedForOrigin),
                        ));
                } else {
                    $pool = array_values(array_filter(
                        $pool,
                        fn (Store $n): bool => $this->isNodeInSameClusterAsOrigin($originStore, $n, $linkedForOrigin),
                    ));
                }
            }

            if ($pool === [] || ($mode === 'stores' && count($pool) === 1 && (string) $pool[0]->id === $originId)) {
                $results[$originId] = $originEval;

                continue;
            }

            $firstOpenEval = null;
            $earliestClosedEval = null;
            $earliestClosedTs = null;
            $firstClosedEval = null;

            foreach ($pool as $node) {
                $nid = (string) $node->id;
                $nodeEval = $nodeEvalCache[$nid] ??= $availabilityService->evaluate($node, $at);
                $nodeOpen = $nodeOpenCache[$nid] ??= $this->isNodeOpenNow($node, $at);

                if ($nodeOpen) {
                    if ($firstOpenEval === null || $nid === $originId) {
                        $firstOpenEval = $nodeEval;
                    }

                    continue;
                }

                if ($firstClosedEval === null) {
                    $firstClosedEval = $nodeEval;
                }

                $nextOpenAt = is_string($nodeEval['next_open_at'] ?? null) ? trim($nodeEval['next_open_at']) : '';
                if ($nextOpenAt !== '') {
                    try {
                        $ts = Carbon::parse($nextOpenAt)->getTimestamp();
                        if ($earliestClosedTs === null || $ts < $earliestClosedTs) {
                            $earliestClosedTs = $ts;
                            $earliestClosedEval = $nodeEval;
                        }
                    } catch (\Throwable) {
                    }
                }
            }

            if ($firstOpenEval !== null) {
                $results[$originId] = array_merge($originEval, [
                    'open' => $firstOpenEval['open'] ?? $originEval['open'],
                    'close' => $firstOpenEval['close'] ?? $originEval['close'],
                    'open_now' => true,
                    'is_open' => true,
                    'status_reason' => 'open',
                    'closed_message' => null,
                    'hours_label' => $firstOpenEval['hours_label'] ?? $originEval['hours_label'] ?? null,
                    'next_open_at' => null,
                    'next_open_label' => null,
                    'allow_scheduled_orders_when_closed' => $allowScheduled,
                ]);

                continue;
            }

            $chosenClosed = $earliestClosedEval ?? $firstClosedEval ?? $originEval;
            $closedMessage = (! empty($originEval['closed_message']) && ! ($originEval['open_now'] ?? true))
                ? $originEval['closed_message']
                : ($chosenClosed['closed_message'] ?? StoreAvailabilityService::DEFAULT_OUTSIDE_HOURS_MESSAGE);

            $results[$originId] = array_merge($originEval, [
                'open' => $chosenClosed['open'] ?? $originEval['open'],
                'close' => $chosenClosed['close'] ?? $originEval['close'],
                'open_now' => false,
                'is_open' => (bool) ($chosenClosed['is_open'] ?? false),
                'status_reason' => (string) ($chosenClosed['status_reason'] ?? 'outside_hours'),
                'closed_message' => $closedMessage,
                'hours_label' => $chosenClosed['hours_label'] ?? $originEval['hours_label'] ?? null,
                'next_open_at' => $chosenClosed['next_open_at'] ?? null,
                'next_open_label' => $chosenClosed['next_open_label'] ?? null,
                'allow_scheduled_orders_when_closed' => $allowScheduled,
            ]);
        }

        return $results;
    }

    /**
     * Great-circle distance in kilometers using the Haversine formula.
     */
    public function haversineKm(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $earthRadiusKm = 6371.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);
        $a = sin($dLat / 2) * sin($dLat / 2)
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2)) * sin($dLng / 2) * sin($dLng / 2);

        return 2 * $earthRadiusKm * asin(min(1.0, sqrt($a)));
    }

    public function normalizeRole(Store $store): string
    {
        $raw = strtolower(trim((string) ($store->location_role ?? 'store')));

        return in_array($raw, ['warehouse', 'dark_store'], true) ? 'warehouse' : 'store';
    }

    /**
     * @param  list<string>  $zonePins
     * @return list<string>
     */
    private function extractNodePincodes(Store $node, array $zonePins = []): array
    {
        $pins = $zonePins;
        $settings = is_array($node->settings) ? $node->settings : [];
        $whSettings = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];

        $sources = [
            $node->serviceable_pincodes ?? null,
            $whSettings['serviceable_pincodes'] ?? null,
            $settings['serviceable_pincodes'] ?? null,
        ];

        foreach ($sources as $raw) {
            if (is_array($raw)) {
                foreach ($raw as $p) {
                    $cp = trim((string) $p);
                    if ($cp !== '') {
                        $pins[] = $cp;
                    }
                }
            } elseif (is_string($raw) && trim($raw) !== '') {
                foreach (preg_split('/[\s,;]+/', trim($raw)) ?: [] as $p) {
                    $cp = trim($p);
                    if ($cp !== '') {
                        $pins[] = $cp;
                    }
                }
            }
        }

        return array_values(array_unique($pins));
    }

    private function extractNodeRadiusKm(Store $node): ?float
    {
        $settings = is_array($node->settings) ? $node->settings : [];
        $whSettings = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];

        $candidates = [
            $node->service_radius_km ?? null,
            $whSettings['delivery_radius_km'] ?? null,
            $whSettings['service_radius_km'] ?? null,
            $settings['delivery_radius_km'] ?? null,
            $settings['online_store']['shipping']['deliveryRadiusKm'] ?? null,
        ];

        foreach ($candidates as $raw) {
            if (is_numeric($raw) && (float) $raw > 0) {
                return (float) $raw;
            }
        }

        return null;
    }

    /**
     * @return array{lat: float, lng: float}|null
     */
    private function extractNodeCoords(Store $node): ?array
    {
        $settings = is_array($node->settings) ? $node->settings : [];
        $nodeLat = is_numeric($node->lat ?? null)
            ? (float) $node->lat
            : (is_numeric($settings['online_store']['contact']['storeLatitude'] ?? null)
                ? (float) $settings['online_store']['contact']['storeLatitude']
                : null);
        $nodeLng = is_numeric($node->lng ?? null)
            ? (float) $node->lng
            : (is_numeric($settings['online_store']['contact']['storeLongitude'] ?? null)
                ? (float) $settings['online_store']['contact']['storeLongitude']
                : null);

        if ($nodeLat === null || $nodeLng === null) {
            return null;
        }

        return ['lat' => $nodeLat, 'lng' => $nodeLng];
    }

    private function distanceForNode(Store $node, ?float $customerLat, ?float $customerLng): ?float
    {
        if ($customerLat === null || $customerLng === null) {
            return null;
        }

        $coords = $this->extractNodeCoords($node);
        if ($coords === null) {
            return null;
        }

        return round($this->haversineKm($customerLat, $customerLng, $coords['lat'], $coords['lng']), 2);
    }

    public function isNodeOpenNow(Store $node, ?CarbonInterface $at = null): bool
    {
        $settings = is_array($node->settings) ? $node->settings : [];
        $tz = OrderNumberGenerator::sanitizeTimezone((string) ($node->timezone ?: 'Asia/Kolkata')) ?? 'Asia/Kolkata';
        $now = $at ? Carbon::instance($at)->setTimezone($tz) : Carbon::now($tz);

        // 1. Rich hours_availability panel (manual closed toggle + weekly shifts) — authoritative when configured!
        // Bug A10: NEVER fall through to stale legacy settings['warehouse']['open_time'|'close_time'] when modern hours_availability exists.
        if (is_array($settings['hours_availability'] ?? null)) {
            $eval = app(StoreAvailabilityService::class)->evaluate($node, $now);

            return (bool) ($eval['open_now'] ?? true);
        }

        // 2. Standard settings['hours'] ({ open, close }) — supports overnight spans cleanly
        $legacyHours = is_array($settings['hours'] ?? null) ? $settings['hours'] : null;
        if ($legacyHours !== null) {
            $open = trim((string) ($legacyHours['open'] ?? ''));
            $close = trim((string) ($legacyHours['close'] ?? ''));
            if ($this->isValidClock($open) && $this->isValidClock($close)) {
                $clock = $now->format('H:i');
                if (! $this->isClockWithinSpan($clock, $open, $close)) {
                    return false;
                }
            }
        }

        // 3. Warehouse operating hours settings['warehouse']['open_time'] .. ['close_time']
        $whSettings = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : null;
        if ($whSettings !== null) {
            $whOpen = trim((string) ($whSettings['open_time'] ?? ''));
            $whClose = trim((string) ($whSettings['close_time'] ?? ''));
            if ($this->isValidClock($whOpen) && $this->isValidClock($whClose)) {
                $clock = $now->format('H:i');
                if (! $this->isClockWithinSpan($clock, $whOpen, $whClose)) {
                    return false;
                }
            }
        }

        return true;
    }

    private function isValidClock(string $value): bool
    {
        return (bool) preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $value);
    }

    /**
     * Evaluate whether $clock ('HH:MM') falls inside [$open, $close), cleanly supporting overnight spans (e.g. 20:00..04:00).
     */
    private function isClockWithinSpan(string $clock, string $open, string $close): bool
    {
        if ($open === $close) {
            return true;
        }
        if ($open < $close) {
            return $clock >= $open && $clock < $close;
        }

        // Overnight span (e.g. open 20:00, close 04:00)
        return $clock >= $open || $clock < $close;
    }

    /**
     * Normalize cart lines from either PlaceOrder tuple format ([StoreItem, qty, ...]) or associative array format.
     *
     * @param  array<int, mixed>  $cartLines
     * @return list<array{origin_item_id: string, qty: float, master_product_id: ?string, sku: string, sku_lower: string, track_stock: bool, label: string}>
     */
    private function normalizeCartLines(Store $originStore, array $cartLines): array
    {
        $missingIds = [];
        foreach ($cartLines as $entry) {
            if (is_array($entry) && ! (($entry[0] ?? null) instanceof StoreItem) && ! (($entry['item'] ?? null) instanceof StoreItem)) {
                $id = trim((string) ($entry['store_item_id'] ?? ''));
                if ($id !== '') {
                    $missingIds[] = $id;
                }
            }
        }

        $loadedItems = $missingIds !== []
            ? StoreItem::query()
                ->withoutGlobalScope(TenantScope::class)
                ->where('tenant_id', $originStore->tenant_id)
                ->whereIn('id', array_values(array_unique($missingIds)))
                ->get()
                ->keyBy('id')
            : collect();

        /** @var array<string, array{origin_item_id: string, qty: float, master_product_id: ?string, sku: string, sku_lower: string, track_stock: bool, label: string}> $byItemId */
        $byItemId = [];

        foreach ($cartLines as $entry) {
            if (! is_array($entry)) {
                continue;
            }

            /** @var StoreItem|null $item */
            $item = null;
            $qty = 0.0;
            $originId = '';

            if (($entry[0] ?? null) instanceof StoreItem) {
                $item = $entry[0];
                $originId = (string) $item->id;
                $qty = (float) ($entry[1] ?? 0);
            } else {
                $originId = trim((string) ($entry['store_item_id'] ?? ''));
                $qty = (float) ($entry['qty'] ?? 0);
                $item = ($entry['item'] ?? null) instanceof StoreItem
                    ? $entry['item']
                    : ($originId !== '' ? $loadedItems->get($originId) : null);
            }

            if ($originId === '' || $qty <= 0) {
                continue;
            }

            $masterId = $item && ! empty($item->master_product_id) ? (string) $item->master_product_id : null;
            $sku = $item ? trim((string) ($item->sku ?? '')) : trim((string) ($entry['sku'] ?? ''));
            $skuLower = strtolower($sku);
            $trackStock = $item ? ! $this->isAlwaysInStockModel($item) : true;
            $label = $item
                ? (string) ($item->name_override ?: ($item->sku ?: $originId))
                : (string) ($entry['name'] ?? $originId);

            if (! isset($byItemId[$originId])) {
                $byItemId[$originId] = [
                    'origin_item_id' => $originId,
                    'qty' => 0.0,
                    'master_product_id' => $masterId,
                    'sku' => $sku,
                    'sku_lower' => $skuLower,
                    'track_stock' => $trackStock,
                    'label' => $label,
                ];
            }
            $byItemId[$originId]['qty'] += $qty;
        }

        return array_values($byItemId);
    }

    private function isAlwaysInStockModel(StoreItem $item): bool
    {
        if (($item->track_stock ?? true) === false) {
            return true;
        }
        $details = is_array($item->details) ? $item->details : [];

        return ! empty($details['always_in_stock'])
            || in_array(strtolower((string) ($details['type'] ?? '')), ['service', 'service product'], true);
    }

    private function isAlwaysInStockRow(object $row): bool
    {
        if (property_exists($row, 'track_stock') && ! (bool) $row->track_stock) {
            return true;
        }
        $details = is_string($row->details ?? null)
            ? (json_decode((string) $row->details, true) ?: [])
            : (is_array($row->details ?? null) ? $row->details : []);

        return ! empty($details['always_in_stock'])
            || in_array(strtolower((string) ($details['type'] ?? '')), ['service', 'service product'], true);
    }

    private function fmtQty(float $qty): string
    {
        return fmod($qty, 1.0) === 0.0 ? (string) (int) $qty : rtrim(rtrim(number_format($qty, 3, '.', ''), '0'), '.');
    }

    /**
     * @param  list<string>  $orderedLogIds
     * @param  array<string, array<string, mixed>>  $candidateMeta
     * @return list<array<string, mixed>>
     */
    private function formatCandidatesLog(array $orderedLogIds, array $candidateMeta): array
    {
        $candidatesLog = [];
        foreach ($orderedLogIds as $cid) {
            if (! isset($candidateMeta[$cid])) {
                continue;
            }
            $m = $candidateMeta[$cid];
            $entry = [
                'id' => $m['id'],
                'name' => $m['name'],
                'location_role' => $m['location_role'],
                'distance_km' => $m['distance_km'],
                'distance_provider' => $m['distance_provider'] ?? 'haversine',
                'road_distance_km' => $m['road_distance_km'] ?? null,
                'road_eta_minutes' => $m['road_eta_minutes'] ?? null,
                'road_eta_cached' => (bool) ($m['road_eta_cached'] ?? false),
                'status' => $m['status'],
                'skip_reason' => $m['skip_reason'],
                'active_orders' => $m['active_orders'],
                'max_concurrent_orders' => $m['max_concurrent_orders'],
            ];
            if (! empty($m['missing_items'])) {
                $entry['missing_items'] = $m['missing_items'];
            }
            $candidatesLog[] = $entry;
        }

        return $candidatesLog;
    }

    /**
     * @param  list<Store>  $ranked
     * @param  array<string, array<string, string>>  $itemMaps
     * @param  array<string, array<string, mixed>>  $candidateMeta
     * @return array{
     *     winner: ?Store,
     *     ranked_candidates: list<Store>,
     *     item_maps: array<string, array<string, string>>,
     *     failure_code: ?string,
     *     failure_message: ?string,
     *     nearest_out_of_area_km: ?float,
     *     any_geo_configured: bool,
     *     decision_log: array<string, mixed>
     * }
     */
    private function buildResult(
        string $mode,
        string $preference,
        string $cleanPin,
        ?float $lat,
        ?float $lng,
        bool $isScheduled,
        ?Store $winner,
        array $ranked,
        array $itemMaps,
        array $candidateMeta,
        ?string $failureCode,
        ?string $failureMessage,
        ?float $nearestOutOfAreaKm,
        bool $anyGeoConfigured,
        bool $isMultiCity = false,
        bool $useRoadEta = false,
    ): array {
        $winnerId = $winner ? (string) $winner->id : null;
        $winnerMeta = ($winnerId !== null && isset($candidateMeta[$winnerId]))
            ? $candidateMeta[$winnerId]
            : null;
        $winnerDist = $winnerMeta !== null ? $winnerMeta['distance_km'] : null;

        // Order candidate logs cleanly: ranked survivors first, then skipped candidates
        $orderedLogIds = array_map(static fn (Store $s): string => (string) $s->id, $ranked);
        foreach (array_keys($candidateMeta) as $cid) {
            if (! in_array($cid, $orderedLogIds, true)) {
                $orderedLogIds[] = $cid;
            }
        }

        $candidatesLog = $this->formatCandidatesLog($orderedLogIds, $candidateMeta);

        return [
            'winner' => $winner,
            'ranked_candidates' => $ranked,
            'item_maps' => $itemMaps,
            'failure_code' => $failureCode,
            'failure_message' => $failureMessage,
            'nearest_out_of_area_km' => $nearestOutOfAreaKm,
            'any_geo_configured' => $anyGeoConfigured,
            'is_multi_city' => $isMultiCity,
            'decision_log' => [
                'evaluated_at' => now()->toIso8601String(),
                'mode' => $mode,
                'preference' => $preference,
                'is_split_order' => false,
                'is_multi_city' => $isMultiCity,
                'fulfillment_count' => $winner !== null ? 1 : 0,
                'customer_pincode' => $cleanPin !== '' ? $cleanPin : null,
                'customer_lat' => $lat,
                'customer_lng' => $lng,
                'is_scheduled' => $isScheduled,
                'winner_id' => $winnerId,
                'winner_name' => $winner ? (string) $winner->name : null,
                'winner_role' => $winner ? $this->normalizeRole($winner) : null,
                'winner_distance_km' => $winnerDist,
                'distance_provider' => $winnerMeta['distance_provider'] ?? 'haversine',
                'road_distance_km' => $winnerMeta['road_distance_km'] ?? null,
                'road_eta_minutes' => $winnerMeta['road_eta_minutes'] ?? null,
                'road_eta_cached' => (bool) ($winnerMeta['road_eta_cached'] ?? false),
                'traffic_eta_tiebreaker' => $useRoadEta,
                'candidates' => $candidatesLog,
            ],
        ];
    }

    /**
     * Determine whether the tenant's active online fulfillment pool spans 2+ cities
     * (either 2+ distinct non-empty city labels OR any pair of nodes > 60 km apart).
     *
     * @param  list<Store>  $pool
     */
    private function isPoolMultiCity(array $pool): bool
    {
        if (count($pool) < 2) {
            return false;
        }

        $cities = [];
        $coordsList = [];
        foreach ($pool as $node) {
            $c = strtolower(trim((string) ($node->city ?? '')));
            if ($c !== '') {
                $cities[$c] = true;
            }
            $coords = $this->extractNodeCoords($node);
            if ($coords !== null) {
                $coordsList[] = $coords;
            }
        }

        if (count($cities) >= 2) {
            return true;
        }

        $n = count($coordsList);
        for ($i = 0; $i < $n; $i++) {
            for ($j = $i + 1; $j < $n; $j++) {
                if ($this->haversineKm(
                    $coordsList[$i]['lat'],
                    $coordsList[$i]['lng'],
                    $coordsList[$j]['lat'],
                    $coordsList[$j]['lng'],
                ) > self::MULTI_CITY_DISTANCE_KM) {
                    return true;
                }
            }
        }

        return false;
    }

    /**
     * Check whether `$node` belongs to the same city/cluster as `$originStore`
     * (used when evaluating open/closed status without customer coords/pincode and when pairing split-order legs).
     *
     * @param  array<string, mixed>  $linkedWarehouseIds
     */
    private function isNodeInSameClusterAsOrigin(Store $originStore, Store $node, array $linkedWarehouseIds = []): bool
    {
        if ((string) $node->id === (string) $originStore->id) {
            return true;
        }
        if (isset($linkedWarehouseIds[(string) $node->id])) {
            return true;
        }

        $oCoords = $this->extractNodeCoords($originStore);
        $nCoords = $this->extractNodeCoords($node);
        if ($oCoords !== null && $nCoords !== null) {
            return $this->haversineKm($oCoords['lat'], $oCoords['lng'], $nCoords['lat'], $nCoords['lng']) <= self::MULTI_CITY_DISTANCE_KM;
        }

        $oCity = strtolower(trim((string) ($originStore->city ?? '')));
        $nCity = strtolower(trim((string) ($node->city ?? '')));
        if ($oCity !== '' && $nCity !== '') {
            return $oCity === $nCity;
        }

        return true;
    }

    /**
     * Shared Step 2 geo-serviceability filter for `evaluatePoolAvailability` and `evaluatePoolAvailabilityBatch`.
     *
     * @param  list<Store>  $pool
     * @param  array<string, list<string>>|null  $zonePinsByStore
     * @return list<Store>
     */
    private function filterPoolByGeo(
        array $pool,
        string $cleanPin,
        ?float $lat,
        ?float $lng,
        ?array $zonePinsByStore = null,
    ): array {
        $poolSize = count($pool);
        $isMultiCity = $this->isPoolMultiCity($pool);

        if ($zonePinsByStore === null) {
            $zonePinsByStore = [];
            $poolIds = array_map(static fn (Store $n): string => (string) $n->id, $pool);
            if ($cleanPin !== '' && $poolIds !== [] && Schema::hasTable('delivery_zones')) {
                foreach (DB::table('delivery_zones')->whereIn('store_id', $poolIds)->get(['store_id', 'pincode']) as $zr) {
                    $zp = trim((string) ($zr->pincode ?? ''));
                    if ($zp !== '') {
                        $zonePinsByStore[(string) $zr->store_id][] = $zp;
                    }
                }
            }
        }

        $anyGeoConfigured = false;
        $nodePinsById = [];
        $nodeRadiusById = [];
        $nodeCoordsById = [];
        $needsGeocode = false;
        foreach ($pool as $node) {
            $id = (string) $node->id;
            $pins = $this->extractNodePincodes($node, $zonePinsByStore[$id] ?? []);
            $rad = $this->extractNodeRadiusKm($node);
            $coords = $this->extractNodeCoords($node);
            $nodePinsById[$id] = $pins;
            $nodeRadiusById[$id] = $rad;
            $nodeCoordsById[$id] = $coords;
            $hasPins = $pins !== [];
            $hasRad = $rad !== null && $rad > 0.0;
            if ($hasPins || $hasRad) {
                $anyGeoConfigured = true;
            }
            if ($coords !== null && ($hasRad || (! $hasPins && ($poolSize > 1 || $isMultiCity)))) {
                $needsGeocode = true;
            }
        }

        $hasCustomerCoords = $lat !== null && $lng !== null;
        $hasGeocodedCoords = false;
        $effLat = $lat;
        $effLng = $lng;
        if ($cleanPin !== '' && ! $hasCustomerCoords && $needsGeocode) {
            $geo = $this->geocodePincode($cleanPin);
            if ($geo !== null) {
                $hasGeocodedCoords = true;
                $effLat = $geo['lat'];
                $effLng = $geo['lng'];
            }
        }

        $matched = [];
        foreach ($pool as $node) {
            $id = (string) $node->id;
            $coords = $nodeCoordsById[$id];
            $dist = ($coords !== null && $effLat !== null && $effLng !== null)
                ? round($this->haversineKm($effLat, $effLng, $coords['lat'], $coords['lng']), 2)
                : null;
            if ($this->evaluateNodeServiceability(
                node: $node,
                nodePins: $nodePinsById[$id] ?? [],
                radiusKm: $nodeRadiusById[$id] ?? null,
                distanceKm: $dist,
                cleanPin: $cleanPin,
                hasCustomerCoords: $hasCustomerCoords,
                hasGeocodedCoords: $hasGeocodedCoords,
                skipServiceability: false,
                poolSize: $poolSize,
                anyGeoConfigured: $anyGeoConfigured,
                isMultiCity: $isMultiCity,
            )) {
                $matched[] = $node;
            }
        }

        return $matched;
    }

    /**
     * Strict multi-city geo-serviceability evaluation for a single fulfillment node (Bugs A2, A3, A4, A6).
     *
     * @param  list<string>  $nodePins
     */
    private function evaluateNodeServiceability(
        Store $node,
        array $nodePins,
        ?float $radiusKm,
        ?float $distanceKm,
        string $cleanPin,
        bool $hasCustomerCoords,
        bool $hasGeocodedCoords,
        bool $skipServiceability,
        int $poolSize,
        bool $anyGeoConfigured,
        bool $isMultiCity,
    ): bool {
        $hasCustomerPin = $cleanPin !== '';
        $hasPincodes = $nodePins !== [];
        $hasRadius = $radiusKm !== null && $radiusKm > 0.0;

        if ($skipServiceability || (! $hasCustomerPin && ! $hasCustomerCoords)) {
            return true;
        }

        // Case 1: Customer provided explicit GPS lat/lng (never let a stale prefilled pincode bridge cities!).
        if ($hasCustomerCoords) {
            if ($distanceKm !== null) {
                if ($hasRadius) {
                    // Explicit GPS delivery radius is primary truth; also allow explicitly whitelisted
                    // serviceable pincode within a local safety cap (never bridging cities).
                    if ($distanceKm <= $radiusKm + 0.0001) {
                        return true;
                    }
                    if ($hasPincodes && $hasCustomerPin && in_array($cleanPin, $nodePins, true)) {
                        $pinSafetyCapKm = max($radiusKm, self::DEFAULT_MULTI_LOCATION_RADIUS_KM);

                        return $distanceKm <= $pinSafetyCapKm + 0.0001;
                    }

                    return false;
                }

                if ($hasPincodes) {
                    // Pincode-configured node with coords: enforce multi-location safety radius first so stale pincode cannot bridge cities.
                    if (($poolSize > 1 || $isMultiCity) && $distanceKm > self::DEFAULT_MULTI_LOCATION_RADIUS_KM + 0.0001) {
                        return false;
                    }

                    return $hasCustomerPin
                        ? in_array($cleanPin, $nodePins, true)
                        : ($distanceKm <= self::DEFAULT_MULTI_LOCATION_RADIUS_KM + 0.0001);
                }

                // Unconfigured node (neither radius nor pincodes): enforce 25 km safety guard in multi-location / geo-configured tenants (Bug A2).
                if ($poolSize > 1 || $anyGeoConfigured || $isMultiCity) {
                    return $distanceKm <= self::DEFAULT_MULTI_LOCATION_RADIUS_KM + 0.0001;
                }

                return true;
            }

            // Node has NO coordinates while customer sent GPS
            if ($hasPincodes) {
                if ($hasCustomerPin) {
                    return in_array($cleanPin, $nodePins, true);
                }

                // Bug A4: GPS-only customer vs pincode-only unlocated node must fail closed.
                return false;
            }

            if ($hasRadius || ($anyGeoConfigured && ($poolSize > 1 || $isMultiCity))) {
                return false;
            }

            return true;
        }

        // Case 2: Customer provided PINCODE ONLY (no GPS lat/lng).
        if ($hasPincodes && in_array($cleanPin, $nodePins, true)) {
            return true;
        }

        if ($hasPincodes) {
            // Node has explicit serviceable pincodes and customer's pincode is not among them.
            // If node also configured a radius and we successfully geocoded the pincode, check radius strictly.
            if ($hasRadius && $hasGeocodedCoords && $distanceKm !== null) {
                return $distanceKm <= $radiusKm + 0.0001;
            }

            return false;
        }

        // Node has NO explicit serviceable_pincodes: check store's own pincode as a baseline match.
        $storeOwnPin = trim((string) ($node->pincode ?? ''));
        if ($storeOwnPin !== '' && $storeOwnPin === $cleanPin) {
            return true;
        }

        // If geocoding resolved the customer's pincode, evaluate radius (or 25 km multi-location safety guard).
        if ($hasGeocodedCoords && $distanceKm !== null) {
            $effectiveRadiusKm = $hasRadius
                ? $radiusKm
                : (($poolSize > 1 || $anyGeoConfigured || $isMultiCity) ? self::DEFAULT_MULTI_LOCATION_RADIUS_KM : null);

            return $effectiveRadiusKm === null || ($distanceKm <= $effectiveRadiusKm + 0.0001);
        }

        // Bug A3: Without geocoded coords, a radius-only or multi-city/geo-configured node must NEVER blindly match another city's pincode!
        if ($hasRadius || $anyGeoConfigured || $isMultiCity) {
            return false;
        }

        return true;
    }

    /**
     * Cached Google Geocoding lookup for pincode-only checkout/serviceability.
     *
     * @return array{lat: float, lng: float}|null
     */
    private function geocodePincode(string $cleanPin): ?array
    {
        if ($cleanPin === '') {
            return null;
        }

        $cacheKey = 'fulfillment:geocode:pin:'.strtolower($cleanPin);
        try {
            $cached = Cache::get($cacheKey);
            if (is_array($cached) && isset($cached['lat'], $cached['lng'])) {
                return ['lat' => (float) $cached['lat'], 'lng' => (float) $cached['lng']];
            }
            if ($cached === false) {
                return null;
            }
        } catch (\Throwable) {
        }

        $apiKey = PlatformConfig::mapsServerKey();
        if ($apiKey === null || $apiKey === '' || (app()->runningUnitTests() && ! $this->isHttpFaked())) {
            return null;
        }

        try {
            $resp = Http::timeout(2.5)->get(self::GEOCODE_URL, [
                'components' => 'postal_code:'.$cleanPin.'|country:IN',
                'key' => $apiKey,
            ]);
            if ($resp->successful()) {
                $loc = $resp->json('results.0.geometry.location');
                if (is_array($loc) && is_numeric($loc['lat'] ?? null) && is_numeric($loc['lng'] ?? null)) {
                    $coords = ['lat' => (float) $loc['lat'], 'lng' => (float) $loc['lng']];
                    try {
                        Cache::put($cacheKey, $coords, 86400 * 30);
                    } catch (\Throwable) {
                    }

                    return $coords;
                }
            }
            try {
                Cache::put($cacheKey, false, 3600);
            } catch (\Throwable) {
            }
        } catch (\Throwable) {
        }

        return null;
    }

    private function isHttpFaked(): bool
    {
        try {
            $factory = Http::getFacadeRoot();
            if (! is_object($factory)) {
                return false;
            }
            $ref = new \ReflectionObject($factory);
            if ($ref->hasProperty('stubCallbacks')) {
                $prop = $ref->getProperty('stubCallbacks');
                $stubs = $prop->getValue($factory);

                return $stubs instanceof Collection && $stubs->isNotEmpty();
            }
        } catch (\Throwable) {
        }

        return false;
    }
}
