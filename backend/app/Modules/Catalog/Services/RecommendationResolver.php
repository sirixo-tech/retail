<?php

declare(strict_types=1);

namespace App\Modules\Catalog\Services;

use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\RecommendationRule;
use App\Modules\Inventory\Models\StoreItem;
use App\Support\ActiveItemPrice;
use App\Support\ProductMedia;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class RecommendationResolver
{
    /** @var list<string> */
    public const CHANNELS = ['online', 'pos', 'kiosk'];

    public function normalizeChannel(?string $channel): string
    {
        $clean = strtolower(trim((string) $channel));
        if ($clean === 'storefront' || $clean === 'web') {
            return 'online';
        }

        return in_array($clean, self::CHANNELS, true) ? $clean : 'online';
    }

    /**
     * @param  array<string, mixed>|null  $channels
     * @return array{online: bool, pos: bool, kiosk: bool}
     */
    public function normalizeChannels(?array $channels): array
    {
        $raw = is_array($channels) ? $channels : [];

        return [
            'online' => ($raw['online'] ?? true) !== false,
            'pos' => ($raw['pos'] ?? true) !== false,
            'kiosk' => ($raw['kiosk'] ?? true) !== false,
        ];
    }

    public function resolveHeadline(?string $customHeadline, string $ruleKind): string
    {
        $trimmed = $customHeadline !== null ? trim($customHeadline) : '';
        if ($trimmed !== '') {
            return $trimmed;
        }

        return match (strtolower(trim($ruleKind))) {
            'upsell' => 'Frequently bought together',
            'recommended' => 'Complete your basket',
            'popular' => 'Store favorites',
            default => 'Recommended for you',
        };
    }

    /**
     * Lightweight list of active rules enabled for a single public/client channel.
     *
     * @return list<array<string, mixed>>
     */
    public function activeRulesForChannel(string $tenantId, string $storeId, string $channel): array
    {
        if (! Schema::hasTable('recommendation_rules')) {
            return [];
        }

        $normalizedChannel = $this->normalizeChannel($channel);

        $columns = [
            'id',
            'title',
            'trigger_type',
            'trigger_item_id',
            'trigger_category_id',
            'rule_kind',
            'suggested_item_ids',
            'channels',
            'priority',
        ];
        if (Schema::hasColumn('recommendation_rules', 'min_cart_paise')) {
            $columns[] = 'min_cart_paise';
        }
        if (Schema::hasColumn('recommendation_rules', 'headline')) {
            $columns[] = 'headline';
        }
        if (Schema::hasColumn('recommendation_rules', 'hide_out_of_stock')) {
            $columns[] = 'hide_out_of_stock';
        }

        $rows = DB::table('recommendation_rules')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->where('is_active', true)
            ->orderBy('priority')
            ->orderBy('created_at')
            ->get($columns);

        $out = [];
        foreach ($rows as $row) {
            $channels = $this->decodeJsonArray($row->channels);
            if (($channels[$normalizedChannel] ?? true) !== true) {
                continue;
            }

            $suggestedIds = array_values(array_unique(array_filter(array_map(
                static fn (mixed $id): string => is_string($id) ? trim($id) : '',
                $this->decodeJsonArray($row->suggested_item_ids)
            ))));

            if ($suggestedIds === []) {
                continue;
            }

            $headline = property_exists($row, 'headline') && $row->headline !== null && trim((string) $row->headline) !== ''
                ? trim((string) $row->headline)
                : null;

            $out[] = [
                'id' => (string) $row->id,
                'title' => $row->title !== null ? (string) $row->title : null,
                'headline' => $headline,
                'trigger_type' => (string) $row->trigger_type,
                'trigger_item_id' => $row->trigger_item_id !== null ? (string) $row->trigger_item_id : null,
                'trigger_category_id' => $row->trigger_category_id !== null ? (string) $row->trigger_category_id : null,
                'min_cart_paise' => property_exists($row, 'min_cart_paise') && $row->min_cart_paise !== null
                    ? (int) $row->min_cart_paise
                    : null,
                'rule_kind' => (string) ($row->rule_kind ?: 'upsell'),
                'suggested_item_ids' => $suggestedIds,
                'hide_out_of_stock' => property_exists($row, 'hide_out_of_stock') && $row->hide_out_of_stock !== null
                    ? (bool) $row->hide_out_of_stock
                    : true,
                'priority' => (int) $row->priority,
            ];
        }

        return $out;
    }

    /**
     * Resolve cart-aware recommendations: manual rules first (item > category > cart_value > always),
     * then real 90-day order & POS sale history (co-purchased > most-ordered),
     * then legacy `is_popular` items as final tie-breaker.
     *
     * @param  list<string>  $cartItemIds
     * @return array{
     *     items: list<array<string, mixed>>,
     *     channel: string,
     *     matched_rule_ids: list<string>,
     *     matched_headline: string|null,
     *     manual_count: int,
     *     history_count: int
     * }
     */
    public function resolveForCart(
        string $tenantId,
        string $storeId,
        string $channel = 'online',
        array $cartItemIds = [],
        int $limit = 8,
        int $cartSubtotalPaise = 0,
    ): array {
        $normalizedChannel = $this->normalizeChannel($channel);
        $limit = max(1, min(50, $limit));
        $cartSubtotalPaise = max(0, $cartSubtotalPaise);

        $cleanCartIds = array_values(array_unique(array_filter(
            array_map(static fn (mixed $id): string => is_string($id) ? trim($id) : '', $cartItemIds),
            static fn (string $id): bool => $id !== '' && Str::isUuid($id)
        )));
        $cartSet = array_fill_keys($cleanCartIds, true);

        $selectedOrder = [];
        $selectedMeta = [];
        $matchedRuleIds = [];
        $firstMatchedHeadline = null;

        // 1. Evaluate active manual rules scoped to (tenant_id, store_id, channel)
        if (Schema::hasTable('recommendation_rules')) {
            $activeRules = DB::table('recommendation_rules')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $storeId)
                ->where('is_active', true)
                ->orderBy('priority')
                ->orderBy('created_at')
                ->get();

            $channelRules = [];
            foreach ($activeRules as $rule) {
                $channels = $this->decodeJsonArray($rule->channels);
                if (($channels[$normalizedChannel] ?? true) !== true) {
                    continue;
                }
                $channelRules[] = $rule;
            }

            if ($channelRules !== []) {
                $cartCategorySet = [];
                if ($cleanCartIds !== []) {
                    $cartRows = DB::table('store_items')
                        ->where('tenant_id', $tenantId)
                        ->where('store_id', $storeId)
                        ->whereNull('deleted_at')
                        ->whereIn('id', $cleanCartIds)
                        ->get(['category_id', 'sub_category_id']);

                    foreach ($cartRows as $cartRow) {
                        if (! empty($cartRow->category_id)) {
                            $cartCategorySet[(string) $cartRow->category_id] = true;
                        }
                        if (! empty($cartRow->sub_category_id)) {
                            $cartCategorySet[(string) $cartRow->sub_category_id] = true;
                        }
                    }
                }

                $tierItem = [];
                $tierCategory = [];
                $tierCartValue = [];
                $tierAlways = [];
                $candidateIds = [];

                foreach ($channelRules as $rule) {
                    $triggerType = (string) $rule->trigger_type;
                    $matched = false;
                    if ($triggerType === 'item') {
                        $matched = ! empty($rule->trigger_item_id) && isset($cartSet[(string) $rule->trigger_item_id]);
                        if ($matched) {
                            $tierItem[] = $rule;
                        }
                    } elseif ($triggerType === 'category') {
                        $matched = ! empty($rule->trigger_category_id) && isset($cartCategorySet[(string) $rule->trigger_category_id]);
                        if ($matched) {
                            $tierCategory[] = $rule;
                        }
                    } elseif ($triggerType === 'cart_value') {
                        $minCartPaise = property_exists($rule, 'min_cart_paise') ? (int) ($rule->min_cart_paise ?? 0) : 0;
                        $matched = $cartSubtotalPaise >= $minCartPaise;
                        if ($matched) {
                            $tierCartValue[] = $rule;
                        }
                    } elseif ($triggerType === 'always') {
                        $matched = true;
                        $tierAlways[] = $rule;
                    }

                    if ($matched) {
                        foreach ($this->decodeJsonArray($rule->suggested_item_ids) as $rawSuggested) {
                            if (is_string($rawSuggested) && Str::isUuid($rawSuggested)) {
                                $candidateIds[] = $rawSuggested;
                            }
                        }
                    }
                }

                $orderedMatchedRules = array_merge($tierItem, $tierCategory, $tierCartValue, $tierAlways);
                $candidateIds = array_values(array_unique($candidateIds));

                $eligibleMap = $this->loadEligibleCandidateMeta(
                    $tenantId,
                    $storeId,
                    $normalizedChannel,
                    $candidateIds,
                );

                foreach ($orderedMatchedRules as $rule) {
                    if (count($selectedOrder) >= $limit) {
                        break;
                    }

                    $ruleKind = (string) ($rule->rule_kind ?: 'upsell');
                    $ruleHeadline = $this->resolveHeadline(
                        property_exists($rule, 'headline') && $rule->headline !== null ? (string) $rule->headline : null,
                        $ruleKind,
                    );
                    $hideOutOfStock = property_exists($rule, 'hide_out_of_stock') && $rule->hide_out_of_stock !== null
                        ? (bool) $rule->hide_out_of_stock
                        : true;

                    $ruleAddedAny = false;
                    foreach ($this->decodeJsonArray($rule->suggested_item_ids) as $rawSuggested) {
                        if (! is_string($rawSuggested) || $rawSuggested === '') {
                            continue;
                        }
                        if (isset($cartSet[$rawSuggested]) || isset($selectedMeta[$rawSuggested])) {
                            continue;
                        }
                        if (! isset($eligibleMap[$rawSuggested])) {
                            continue;
                        }
                        if ($hideOutOfStock && ! $eligibleMap[$rawSuggested]['in_stock']) {
                            continue;
                        }

                        $selectedOrder[] = $rawSuggested;
                        $selectedMeta[$rawSuggested] = [
                            'source' => 'manual_rule',
                            'rule_kind' => $ruleKind,
                            'matched_rule_id' => (string) $rule->id,
                            'headline' => $ruleHeadline,
                        ];
                        $ruleAddedAny = true;

                        if (count($selectedOrder) >= $limit) {
                            break;
                        }
                    }

                    if ($ruleAddedAny) {
                        $matchedRuleIds[] = (string) $rule->id;
                        if ($firstMatchedHeadline === null) {
                            $firstMatchedHeadline = $ruleHeadline;
                        }
                    }
                }
            }
        }

        $manualCount = count($selectedOrder);

        // 2. Fill remainder from actual 90-day order_lines + sale_lines history, then legacy is_popular tie-breaker
        if (count($selectedOrder) < $limit) {
            $remaining = $limit - count($selectedOrder);
            $excludeSet = array_merge($cartSet, array_fill_keys($selectedOrder, true));

            $historyCandidates = $this->rankOrderHistoryCandidates(
                $tenantId,
                $storeId,
                $normalizedChannel,
                $cleanCartIds,
                $excludeSet,
                $remaining,
            );

            foreach ($historyCandidates as $candidate) {
                $cid = $candidate['id'];
                if (isset($excludeSet[$cid])) {
                    continue;
                }
                $excludeSet[$cid] = true;
                $histKind = $candidate['co_purchased'] ? 'upsell' : 'popular';
                $selectedOrder[] = $cid;
                $selectedMeta[$cid] = [
                    'source' => 'order_history',
                    'rule_kind' => $histKind,
                    'matched_rule_id' => null,
                    'headline' => $this->resolveHeadline(null, $histKind),
                ];
                if (count($selectedOrder) >= $limit) {
                    break;
                }
            }

            // Final tie-breaker: legacy is_popular / featured flags on available store_items
            if (count($selectedOrder) < $limit) {
                $legacyNeeded = $limit - count($selectedOrder);
                $legacyIds = $this->resolveLegacyPopularFallbackIds(
                    $tenantId,
                    $storeId,
                    $normalizedChannel,
                    $excludeSet,
                    $legacyNeeded,
                );
                foreach ($legacyIds as $lid) {
                    if (isset($excludeSet[$lid])) {
                        continue;
                    }
                    $excludeSet[$lid] = true;
                    $selectedOrder[] = $lid;
                    $selectedMeta[$lid] = [
                        'source' => 'order_history',
                        'rule_kind' => 'popular',
                        'matched_rule_id' => null,
                        'headline' => $this->resolveHeadline(null, 'popular'),
                    ];
                    if (count($selectedOrder) >= $limit) {
                        break;
                    }
                }
            }
        }

        $hydratedMap = $this->hydrateStoreItems($tenantId, $storeId, $selectedOrder);

        $items = [];
        foreach ($selectedOrder as $itemId) {
            if (! isset($hydratedMap[$itemId])) {
                continue;
            }
            $meta = $selectedMeta[$itemId];
            $items[] = array_merge($hydratedMap[$itemId], [
                'source' => $meta['source'],
                'rule_kind' => $meta['rule_kind'],
                'matched_rule_id' => $meta['matched_rule_id'],
                'headline' => $meta['headline'],
            ]);
        }

        return [
            'items' => $items,
            'channel' => $normalizedChannel,
            'matched_rule_ids' => array_values(array_unique($matchedRuleIds)),
            'matched_headline' => $firstMatchedHeadline ?? ($items[0]['headline'] ?? null),
            'manual_count' => $manualCount,
            'history_count' => max(0, count($items) - $manualCount),
        ];
    }

    /**
     * Keep legacy store_items.details.is_popular + popular_rank synced from active
     * `always` or `popular`-kind rules (only when the store has >= 1 rule so stores
     * with 0 rules retain legacy flags untouched).
     */
    public function syncLegacyPopularFlags(string $tenantId, string $storeId): void
    {
        if (! Schema::hasTable('recommendation_rules')) {
            return;
        }

        $totalRules = RecommendationRule::query()
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->count();

        if ($totalRules === 0) {
            return;
        }

        $popularRules = RecommendationRule::query()
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->where('is_active', true)
            ->where(function ($q): void {
                $q->where('trigger_type', 'always')
                    ->orWhere('rule_kind', 'popular');
            })
            ->orderBy('priority')
            ->orderBy('created_at')
            ->get(['suggested_item_ids']);

        $rankByItemId = [];
        $rank = 1;
        foreach ($popularRules as $rule) {
            $suggested = is_array($rule->suggested_item_ids) ? $rule->suggested_item_ids : [];
            foreach ($suggested as $rawId) {
                $sid = is_string($rawId) ? trim($rawId) : '';
                if ($sid === '' || isset($rankByItemId[$sid])) {
                    continue;
                }
                $rankByItemId[$sid] = $rank++;
            }
        }

        $items = StoreItem::query()
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->get();

        foreach ($items as $item) {
            $id = (string) $item->id;
            $shouldBePopular = isset($rankByItemId[$id]);
            $desiredRank = $shouldBePopular ? $rankByItemId[$id] : null;
            $details = is_array($item->details) ? $item->details : [];

            $currentPopular = ! empty($details['is_popular']);
            $currentFeatured = ! empty($details['featured']);
            $currentRank = isset($details['popular_rank']) ? (int) $details['popular_rank'] : null;

            if ($currentPopular === $shouldBePopular && $currentFeatured === $shouldBePopular && $currentRank === $desiredRank) {
                continue;
            }

            $details['is_popular'] = $shouldBePopular;
            $details['featured'] = $shouldBePopular;
            if ($desiredRank !== null) {
                $details['popular_rank'] = $desiredRank;
            } else {
                unset($details['popular_rank']);
            }
            $item->details = $details;
            $item->save();
        }
    }

    /**
     * Batch-hydrate store items for rules listing and recommendations response (0 N+1 queries).
     *
     * @param  list<string>  $itemIds
     * @return array<string, array<string, mixed>>
     */
    public function hydrateStoreItems(string $tenantId, string $storeId, array $itemIds): array
    {
        $cleanIds = array_values(array_unique(array_filter(
            $itemIds,
            static fn (mixed $id): bool => is_string($id) && Str::isUuid($id)
        )));

        if ($cleanIds === []) {
            return [];
        }

        $rows = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->whereIn('id', $cleanIds)
            ->get();

        if ($rows->isEmpty()) {
            return [];
        }

        $foundIds = $rows->pluck('id')->map(static fn ($id): string => (string) $id)->all();
        $masterIds = $rows->pluck('master_product_id')->filter()->unique()->values()->all();
        $categoryIds = $rows->pluck('category_id')->filter()->unique()->values()->all();

        $masterNames = $masterIds === []
            ? collect()
            : Product::query()->whereIn('id', $masterIds)->pluck('name', 'id');

        $categories = $categoryIds === []
            ? collect()
            : DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $categoryIds)
                ->pluck('name', 'id');

        $pricesByItem = ActiveItemPrice::forItems($foundIds);

        $balancesByItem = DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->whereIn('store_item_id', $foundIds)
            ->get(['store_item_id', 'on_hand', 'reserved'])
            ->keyBy(static fn (object $b): string => (string) $b->store_item_id);

        $map = [];
        foreach ($rows as $row) {
            $id = (string) $row->id;
            $rawDetails = $this->decodeJsonArray($row->details);
            $price = $pricesByItem[$id] ?? null;
            $masterName = $row->master_product_id ? ($masterNames[$row->master_product_id] ?? null) : null;
            $name = $row->name_override ?: ($masterName ?: $row->sku);
            $isAvailable = (bool) ($row->is_available ?? true);
            $bal = $balancesByItem->get($id);
            $rawOnHand = $bal ? (float) $bal->on_hand : 0.0;
            $rawReserved = $bal ? (float) ($bal->reserved ?? 0.0) : 0.0;
            $rawAvailable = max(0.0, $rawOnHand - $rawReserved);
            $onHand = $isAvailable ? $rawOnHand : 0.0;
            $availableQty = $isAvailable ? $rawAvailable : 0.0;
            $trackStock = (bool) ($row->track_stock ?? true);

            $firstGalleryImage = ProductMedia::firstDetailImage($rawDetails);
            $image = $row->image ?: ($row->image_url ?: ($rawDetails['image'] ?? $firstGalleryImage));
            $gallery = ProductMedia::mergeGallery(
                is_string($row->image ?? null) ? $row->image : null,
                is_string($row->image_url ?? null) ? $row->image_url : null,
                $rawDetails,
            );

            $map[$id] = [
                'id' => $id,
                'name' => (string) $name,
                'sku' => (string) $row->sku,
                'category_id' => $row->category_id ? (string) $row->category_id : null,
                'category' => $row->category_id ? ($categories[$row->category_id] ?? null) : null,
                'image' => is_string($image) && trim($image) !== '' ? $image : null,
                'gallery' => $gallery,
                'variant_group_id' => $rawDetails['variant_group_id'] ?? null,
                'variant_label' => $rawDetails['variant_label'] ?? null,
                'variant_parent_name' => $rawDetails['variant_parent_name'] ?? null,
                'selling_price_paise' => $price ? (int) $price->selling_price_paise : null,
                'mrp_paise' => ($price && $price->mrp_paise !== null) ? (int) $price->mrp_paise : null,
                'is_available' => $isAvailable,
                'in_stock' => $isAvailable && (! $trackStock || $rawAvailable > 0),
                'track_stock' => $trackStock,
                'on_hand' => $onHand,
                'available_qty' => $availableQty,
            ];
        }

        return $map;
    }

    /**
     * Filter candidate store item IDs using the canonical eligibility rules shared across
     * Tier 1 (manual rules), Tier 2 (90-day order/sale history), and Tier 3 (legacy popular):
     * active + available + not deleted, channel visibility (`online_visible = true` on `online`,
     * `kiosk_visible !== false` on `kiosk`), and live `stock_balances` (`on_hand - reserved > 0`
     * whenever `track_stock = true`).
     *
     * @param  list<string>  $candidateIds
     * @return array<string, array{track_stock: bool, available_qty: float, in_stock: bool}>
     */
    private function loadEligibleCandidateMeta(
        string $tenantId,
        string $storeId,
        string $channel,
        array $candidateIds,
    ): array {
        if ($candidateIds === []) {
            return [];
        }

        $query = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_available', true)
            ->where('status', 'active')
            ->whereIn('id', $candidateIds);

        if ($channel === 'online' && Schema::hasColumn('store_items', 'online_visible')) {
            $query->where('online_visible', true);
        }

        $validRows = $query->get(['id', 'track_stock', 'details']);
        if ($validRows->isEmpty()) {
            return [];
        }

        $trackStockById = [];
        $validIdList = [];
        foreach ($validRows as $vRow) {
            if ($channel === 'kiosk') {
                $details = $this->decodeJsonArray($vRow->details);
                if (($details['kiosk_visible'] ?? true) === false) {
                    continue;
                }
            }
            $vid = (string) $vRow->id;
            $trackStockById[$vid] = (bool) ($vRow->track_stock ?? true);
            $validIdList[] = $vid;
        }

        if ($validIdList === []) {
            return [];
        }

        $availableQtyById = [];
        $balRows = DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->whereIn('store_item_id', $validIdList)
            ->get(['store_item_id', 'on_hand', 'reserved']);

        foreach ($balRows as $bal) {
            $availableQtyById[(string) $bal->store_item_id] = max(
                0.0,
                (float) $bal->on_hand - (float) ($bal->reserved ?? 0)
            );
        }

        $eligible = [];
        foreach ($validIdList as $vid) {
            $tracksStock = $trackStockById[$vid];
            $availQty = $availableQtyById[$vid] ?? 0.0;
            $eligible[$vid] = [
                'track_stock' => $tracksStock,
                'available_qty' => $availQty,
                'in_stock' => ! $tracksStock || $availQty > 0.0,
            ];
        }

        return $eligible;
    }

    /**
     * Rank available store_items from 90-day order_lines & sale_lines history
     * (co-purchased with cart items ranked ahead of overall best-sellers).
     *
     * @param  list<string>  $cartItemIds
     * @param  array<string, bool>  $excludeSet
     * @return list<array{id: string, co_purchased: bool}>
     */
    private function rankOrderHistoryCandidates(
        string $tenantId,
        string $storeId,
        string $channel,
        array $cartItemIds,
        array $excludeSet,
        int $limit,
    ): array {
        if ($limit <= 0) {
            return [];
        }

        $since = now()->subDays(90);
        $coScore = [];
        $popScore = [];

        // Co-purchased & overall from online/kiosk orders (order_lines + orders)
        if (Schema::hasTable('order_lines') && Schema::hasTable('orders')) {
            if ($cartItemIds !== []) {
                $matchingOrderIds = DB::table('order_lines as ol')
                    ->join('orders as o', 'o.id', '=', 'ol.order_id')
                    ->where('o.tenant_id', $tenantId)
                    ->where('o.store_id', $storeId)
                    ->where('o.created_at', '>=', $since)
                    ->whereNotIn('o.status', ['cancelled', 'rejected'])
                    ->whereIn('ol.store_item_id', $cartItemIds)
                    ->distinct()
                    ->limit(500)
                    ->pluck('ol.order_id')
                    ->all();

                if ($matchingOrderIds !== []) {
                    $coOrderRows = DB::table('order_lines as ol')
                        ->whereIn('ol.order_id', $matchingOrderIds)
                        ->groupBy('ol.store_item_id')
                        ->select([
                            'ol.store_item_id',
                            DB::raw('COUNT(DISTINCT ol.order_id) as doc_count'),
                            DB::raw('SUM(ol.qty) as total_qty'),
                        ])
                        ->get();

                    foreach ($coOrderRows as $row) {
                        $sid = (string) $row->store_item_id;
                        if (isset($excludeSet[$sid])) {
                            continue;
                        }
                        $coScore[$sid] = ($coScore[$sid] ?? 0.0) + ((float) $row->doc_count * 10.0) + (float) $row->total_qty;
                    }
                }
            }

            $topOrderRows = DB::table('order_lines as ol')
                ->join('orders as o', 'o.id', '=', 'ol.order_id')
                ->where('o.tenant_id', $tenantId)
                ->where('o.store_id', $storeId)
                ->where('o.created_at', '>=', $since)
                ->whereNotIn('o.status', ['cancelled', 'rejected'])
                ->groupBy('ol.store_item_id')
                ->select([
                    'ol.store_item_id',
                    DB::raw('COUNT(DISTINCT ol.order_id) as doc_count'),
                    DB::raw('SUM(ol.qty) as total_qty'),
                ])
                ->orderByDesc('total_qty')
                ->limit(100)
                ->get();

            foreach ($topOrderRows as $row) {
                $sid = (string) $row->store_item_id;
                if (isset($excludeSet[$sid])) {
                    continue;
                }
                $popScore[$sid] = ($popScore[$sid] ?? 0.0) + ((float) $row->doc_count * 2.0) + (float) $row->total_qty;
            }
        }

        // Co-purchased & overall from POS sales (sale_lines + sales)
        if (Schema::hasTable('sale_lines') && Schema::hasTable('sales')) {
            if ($cartItemIds !== []) {
                $matchingSaleIds = DB::table('sale_lines as sl')
                    ->join('sales as s', 's.id', '=', 'sl.sale_id')
                    ->where('s.tenant_id', $tenantId)
                    ->where('s.store_id', $storeId)
                    ->where('s.created_at', '>=', $since)
                    ->whereNotIn('s.status', ['void', 'voided', 'cancelled'])
                    ->whereIn('sl.store_item_id', $cartItemIds)
                    ->distinct()
                    ->limit(500)
                    ->pluck('sl.sale_id')
                    ->all();

                if ($matchingSaleIds !== []) {
                    $coSaleRows = DB::table('sale_lines as sl')
                        ->whereIn('sl.sale_id', $matchingSaleIds)
                        ->groupBy('sl.store_item_id')
                        ->select([
                            'sl.store_item_id',
                            DB::raw('COUNT(DISTINCT sl.sale_id) as doc_count'),
                            DB::raw('SUM(sl.qty) as total_qty'),
                        ])
                        ->get();

                    foreach ($coSaleRows as $row) {
                        $sid = (string) $row->store_item_id;
                        if (isset($excludeSet[$sid])) {
                            continue;
                        }
                        $coScore[$sid] = ($coScore[$sid] ?? 0.0) + ((float) $row->doc_count * 10.0) + (float) $row->total_qty;
                    }
                }
            }

            $topSaleRows = DB::table('sale_lines as sl')
                ->join('sales as s', 's.id', '=', 'sl.sale_id')
                ->where('s.tenant_id', $tenantId)
                ->where('s.store_id', $storeId)
                ->where('s.created_at', '>=', $since)
                ->whereNotIn('s.status', ['void', 'voided', 'cancelled'])
                ->groupBy('sl.store_item_id')
                ->select([
                    'sl.store_item_id',
                    DB::raw('COUNT(DISTINCT sl.sale_id) as doc_count'),
                    DB::raw('SUM(sl.qty) as total_qty'),
                ])
                ->orderByDesc('total_qty')
                ->limit(100)
                ->get();

            foreach ($topSaleRows as $row) {
                $sid = (string) $row->store_item_id;
                if (isset($excludeSet[$sid])) {
                    continue;
                }
                $popScore[$sid] = ($popScore[$sid] ?? 0.0) + ((float) $row->doc_count * 2.0) + (float) $row->total_qty;
            }
        }

        $allCandidateIds = array_values(array_unique(array_merge(array_keys($coScore), array_keys($popScore))));
        if ($allCandidateIds === []) {
            return [];
        }

        $eligibleMap = $this->loadEligibleCandidateMeta($tenantId, $storeId, $channel, $allCandidateIds);

        $ranked = [];
        foreach ($eligibleMap as $vid => $meta) {
            if (isset($excludeSet[$vid]) || ! $meta['in_stock']) {
                continue;
            }
            $ranked[] = [
                'id' => $vid,
                'co' => $coScore[$vid] ?? 0.0,
                'pop' => $popScore[$vid] ?? 0.0,
            ];
        }

        usort($ranked, static function (array $a, array $b): int {
            if ($a['co'] !== $b['co']) {
                return $b['co'] <=> $a['co'];
            }
            if ($a['pop'] !== $b['pop']) {
                return $b['pop'] <=> $a['pop'];
            }

            return strcmp($a['id'], $b['id']);
        });

        $out = [];
        foreach (array_slice($ranked, 0, $limit) as $entry) {
            $out[] = [
                'id' => $entry['id'],
                'co_purchased' => $entry['co'] > 0.0,
            ];
        }

        return $out;
    }

    /**
     * Legacy is_popular / featured tie-breaker when neither manual rules nor recent orders fill $limit.
     *
     * @param  array<string, bool>  $excludeSet
     * @return list<string>
     */
    private function resolveLegacyPopularFallbackIds(
        string $tenantId,
        string $storeId,
        string $channel,
        array $excludeSet,
        int $limit,
    ): array {
        if ($limit <= 0) {
            return [];
        }

        $hasSortOrder = Schema::hasColumn('store_items', 'sort_order');
        $query = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_available', true)
            ->where('status', 'active')
            ->whereNotNull('details');

        if ($channel === 'online' && Schema::hasColumn('store_items', 'online_visible')) {
            $query->where('online_visible', true);
        }

        if ($hasSortOrder) {
            $query->orderBy('sort_order');
        }
        $rows = $query->orderBy('sku')->limit(300)->get(['id', 'details', 'sku']);

        $popularCandidates = [];
        foreach ($rows as $row) {
            $id = (string) $row->id;
            if (isset($excludeSet[$id])) {
                continue;
            }
            $details = $this->decodeJsonArray($row->details);
            if (empty($details['is_popular']) && empty($details['featured'])) {
                continue;
            }
            $popularCandidates[] = [
                'id' => $id,
                'rank' => isset($details['popular_rank']) && is_numeric($details['popular_rank'])
                    ? (int) $details['popular_rank']
                    : 999999,
                'sku' => (string) $row->sku,
            ];
        }

        if ($popularCandidates === []) {
            return [];
        }

        $eligibleMap = $this->loadEligibleCandidateMeta(
            $tenantId,
            $storeId,
            $channel,
            array_column($popularCandidates, 'id'),
        );

        $popular = array_values(array_filter(
            $popularCandidates,
            static fn (array $entry): bool => isset($eligibleMap[$entry['id']]) && $eligibleMap[$entry['id']]['in_stock'],
        ));

        usort($popular, static function (array $a, array $b): int {
            if ($a['rank'] !== $b['rank']) {
                return $a['rank'] <=> $b['rank'];
            }

            return strcmp($a['sku'], $b['sku']);
        });

        return array_map(
            static fn (array $row): string => $row['id'],
            array_slice($popular, 0, $limit)
        );
    }

    /**
     * @return array<mixed>
     */
    private function decodeJsonArray(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && trim($raw) !== '') {
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? $decoded : [];
        }

        return [];
    }
}
