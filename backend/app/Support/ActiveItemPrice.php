<?php

namespace App\Support;

use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class ActiveItemPrice
{
    /**
     * Resolve the active price row for $storeItemId at $at (defaults to now()),
     * honoring resolved $priceListId (falling back to tenant default price list) and
     * highest qualifying bulk quantity tier (`min_qty <= $qty`).
     */
    public static function forItem(
        string $storeItemId,
        ?Carbon $at = null,
        ?string $priceListId = null,
        float $qty = 1.0,
    ): ?object {
        $result = self::forItems([$storeItemId], $at, $priceListId, [$storeItemId => $qty]);

        return $result[$storeItemId] ?? null;
    }

    /**
     * Batch-resolve active price rows for many store items at $at (defaults to now()),
     * strictly honoring resolved $priceListId and bulk quantity tiers (`min_qty <= qty`).
     * Eliminates N+1 queries on catalog/inventory list and report endpoints (DB-35).
     *
     * @param  list<string>  $storeItemIds
     * @param  array<string, float|int>  $qtyByItemId
     * @return array<string, object> Keyed by store_item_id
     */
    public static function forItems(
        array $storeItemIds,
        ?Carbon $at = null,
        ?string $priceListId = null,
        array $qtyByItemId = [],
    ): array {
        $ids = array_values(array_unique(array_filter(
            array_map(static fn ($id): string => trim((string) $id), $storeItemIds),
            static fn (string $id): bool => $id !== '',
        )));
        if ($ids === []) {
            return [];
        }

        $moment = $at ?? now();
        $hasMinQty = Schema::hasColumn('store_item_prices', 'min_qty');

        // Look up tenant default price lists for fallback when priceListId is null or has no item row
        $defaultPriceListByTenant = [];
        $tenantByItemId = [];
        if (Schema::hasTable('price_lists')) {
            $itemTenants = DB::table('store_items')
                ->whereIn('id', $ids)
                ->pluck('tenant_id', 'id')
                ->all();
            foreach ($itemTenants as $iid => $tid) {
                $tenantByItemId[(string) $iid] = (string) $tid;
            }
            $uniqueTenants = array_values(array_unique(array_values($tenantByItemId)));
            if ($uniqueTenants !== []) {
                $defRows = DB::table('price_lists')
                    ->whereIn('tenant_id', $uniqueTenants)
                    ->where('is_default', true)
                    ->get(['tenant_id', 'id']);
                foreach ($defRows as $dr) {
                    $defaultPriceListByTenant[(string) $dr->tenant_id] = (string) $dr->id;
                }
            }
        }

        /** @var array<string, list<array{row: object, ts: int, min_qty: float, price_list_id: string}>> $byItem */
        $byItem = [];

        foreach (array_chunk($ids, 1000) as $chunk) {
            $rows = DB::table('store_item_prices')
                ->whereIn('store_item_id', $chunk)
                ->orderByDesc('starts_at')
                ->get();

            foreach ($rows as $row) {
                $itemId = (string) $row->store_item_id;
                try {
                    $start = $row->starts_at ? Carbon::parse((string) $row->starts_at) : Carbon::createFromTimestamp(0);
                } catch (\Throwable) {
                    $start = Carbon::createFromTimestamp(0);
                }
                if ($start->gt($moment)) {
                    continue;
                }
                if ($row->ends_at !== null && trim((string) $row->ends_at) !== '') {
                    try {
                        $end = Carbon::parse((string) $row->ends_at);
                        if ($end->lte($moment)) {
                            continue;
                        }
                    } catch (\Throwable) {
                        // keep row if ends_at is malformed
                    }
                }

                $minQty = $hasMinQty && isset($row->min_qty) && $row->min_qty !== null
                    ? (float) $row->min_qty
                    : 1.0;

                $byItem[$itemId][] = [
                    'row' => $row,
                    'ts' => $start->getTimestamp(),
                    'min_qty' => max(0.0, $minQty),
                    'price_list_id' => (string) ($row->price_list_id ?? ''),
                ];
            }
        }

        $result = [];
        foreach ($byItem as $itemId => $entries) {
            $qty = isset($qtyByItemId[$itemId]) ? max(0.001, (float) $qtyByItemId[$itemId]) : 1.0;
            $tenantId = $tenantByItemId[$itemId] ?? null;
            $defaultListId = $tenantId !== null ? ($defaultPriceListByTenant[$tenantId] ?? null) : null;

            $selected = null;

            // 1. Strict requested price_list_id first
            if ($priceListId !== null && $priceListId !== '') {
                $selected = self::pickBestForQty(
                    array_values(array_filter($entries, static fn (array $e): bool => $e['price_list_id'] === $priceListId)),
                    $qty,
                );
            }

            // 2. Fallback to tenant default price list
            if ($selected === null && $defaultListId !== null && $defaultListId !== '') {
                $selected = self::pickBestForQty(
                    array_values(array_filter($entries, static fn (array $e): bool => $e['price_list_id'] === $defaultListId)),
                    $qty,
                );
            }

            // 3. Fallback to any active row (backward compatibility for tests/rows without default price list)
            if ($selected === null) {
                $selected = self::pickBestForQty($entries, $qty);
            }

            if ($selected !== null) {
                $result[$itemId] = $selected;
            }
        }

        return $result;
    }

    /**
     * Resolve effective price_list_id for a customer & sales channel
     * (strictly Channel & B2B/Bulk pricing — NO VIP / Loyalty Tiers).
     *
     * Precedence:
     *  1. $explicitPriceListId (belongs to tenant, active, and in-schedule)
     *  2. Direct customer B2B/Wholesale customers.price_list_id (active & in-schedule)
     *  3. Active & in-schedule channel-specific price list (priority ASC, is_default DESC)
     *  4. Tenant default price list (is_default = true)
     */
    public static function resolvePriceListId(
        string $tenantId,
        ?string $customerId = null,
        ?string $channel = null,
        ?string $explicitPriceListId = null,
        ?Carbon $at = null,
    ): ?string {
        $resolved = self::resolvePriceListWithMeta($tenantId, $customerId, $channel, $explicitPriceListId, $at);

        return $resolved['price_list'] ? (string) $resolved['price_list']->id : null;
    }

    /**
     * Simulate live price resolution for a tenant store item across channel, quantity, customer, and optional explicit price list.
     *
     * @return array{
     *     resolved_price_list_id: ?string,
     *     resolved_price_list_name: ?string,
     *     resolved_price_list_channel: ?string,
     *     matched_on: string,
     *     selling_price_paise: int,
     *     mrp_paise: int,
     *     min_qty: float,
     *     line_total_paise: int,
     *     base_selling_price_paise: int,
     *     base_mrp_paise: int,
     *     cost_paise: int,
     *     savings_paise: int,
     *     delta_pct: float,
     *     margin_pct: ?float,
     *     below_cost: bool
     * }
     */
    public static function simulate(
        string $tenantId,
        string $storeItemId,
        string $channel = 'pos',
        float $qty = 1.0,
        ?string $customerId = null,
        ?string $explicitPriceListId = null,
        ?Carbon $at = null,
    ): array {
        $moment = $at ?? now();
        $safeQty = max(0.001, $qty);

        $resolution = self::resolvePriceListWithMeta($tenantId, $customerId, $channel, $explicitPriceListId, $moment);
        $candidatePl = $resolution['price_list'];
        $initialMatchedOn = $resolution['matched_on'];

        $priceRow = self::forItem(
            $storeItemId,
            $moment,
            $candidatePl ? (string) $candidatePl->id : null,
            $safeQty,
        );

        $defaultPl = Schema::hasTable('price_lists')
            ? DB::table('price_lists')
                ->where('tenant_id', $tenantId)
                ->where('is_default', true)
                ->first()
            : null;

        $baseRow = $defaultPl
            ? self::forItem($storeItemId, $moment, (string) $defaultPl->id, 1.0)
            : self::forItem($storeItemId, $moment, null, 1.0);

        $actualPlId = ($priceRow && ! empty($priceRow->price_list_id))
            ? (string) $priceRow->price_list_id
            : null;

        if ($priceRow === null) {
            $matchedOn = 'fallback';
            $effectivePl = null;
        } elseif ($candidatePl !== null && $actualPlId === (string) $candidatePl->id) {
            $matchedOn = $initialMatchedOn;
            $effectivePl = $candidatePl;
        } else {
            $matchedOn = 'fallback';
            if ($defaultPl !== null && $actualPlId === (string) $defaultPl->id) {
                $effectivePl = $defaultPl;
            } elseif ($actualPlId !== null && Schema::hasTable('price_lists')) {
                $effectivePl = DB::table('price_lists')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $actualPlId)
                    ->first();
            } else {
                $effectivePl = null;
            }
        }

        $sellingPaise = $priceRow ? (int) $priceRow->selling_price_paise : 0;
        $mrpPaise = $priceRow ? (int) $priceRow->mrp_paise : 0;
        $minQty = ($priceRow && property_exists($priceRow, 'min_qty') && $priceRow->min_qty !== null)
            ? (float) $priceRow->min_qty
            : 1.0;
        $lineTotalPaise = (int) round($sellingPaise * $safeQty);

        $baseSellingPaise = $baseRow ? (int) $baseRow->selling_price_paise : $sellingPaise;
        $baseMrpPaise = $baseRow ? (int) $baseRow->mrp_paise : $mrpPaise;

        $costPaise = 0;
        if (Schema::hasTable('store_items') && Schema::hasColumn('store_items', 'cost_paise')) {
            $rawCost = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->where('id', $storeItemId)
                ->value('cost_paise');
            $costPaise = $rawCost !== null ? max(0, (int) $rawCost) : 0;
        }

        $savingsPaise = $baseSellingPaise - $sellingPaise;
        $deltaPct = $baseSellingPaise > 0
            ? round((($sellingPaise - $baseSellingPaise) / $baseSellingPaise) * 100.0, 2)
            : 0.0;
        $marginPct = ($costPaise > 0 && $sellingPaise > 0)
            ? round((($sellingPaise - $costPaise) / $sellingPaise) * 100.0, 2)
            : null;
        $belowCost = $priceRow !== null && $costPaise > 0 && $sellingPaise < $costPaise;

        return [
            'resolved_price_list_id' => $effectivePl ? (string) $effectivePl->id : null,
            'resolved_price_list_name' => $effectivePl ? (string) $effectivePl->name : null,
            'resolved_price_list_channel' => $effectivePl ? (string) ($effectivePl->channel ?? 'all') : null,
            'matched_on' => $matchedOn,
            'selling_price_paise' => $sellingPaise,
            'mrp_paise' => $mrpPaise,
            'min_qty' => $minQty,
            'line_total_paise' => $lineTotalPaise,
            'base_selling_price_paise' => $baseSellingPaise,
            'base_mrp_paise' => $baseMrpPaise,
            'cost_paise' => $costPaise,
            'savings_paise' => $savingsPaise,
            'delta_pct' => $deltaPct,
            'margin_pct' => $marginPct,
            'below_cost' => $belowCost,
        ];
    }

    /**
     * Compute human-readable schedule status for a price list row: paused | scheduled | expired | active.
     */
    public static function scheduleStatus(object $priceList, ?Carbon $at = null): string
    {
        $moment = $at ?? now();
        $isActive = property_exists($priceList, 'is_active') ? (bool) $priceList->is_active : true;
        if (! $isActive) {
            return 'paused';
        }

        if (property_exists($priceList, 'starts_at') && $priceList->starts_at !== null && trim((string) $priceList->starts_at) !== '') {
            try {
                if (Carbon::parse((string) $priceList->starts_at)->gt($moment)) {
                    return 'scheduled';
                }
            } catch (\Throwable) {
            }
        }

        if (property_exists($priceList, 'ends_at') && $priceList->ends_at !== null && trim((string) $priceList->ends_at) !== '') {
            try {
                if (Carbon::parse((string) $priceList->ends_at)->lte($moment)) {
                    return 'expired';
                }
            } catch (\Throwable) {
            }
        }

        return 'active';
    }

    /**
     * Check whether a submitted POS unit price matches any currently active price list tier
     * for this tenant & store item (so cashiers don't require a supervisor override PIN for valid B2B/bulk rates).
     */
    public static function matchesActivePriceListRate(string $tenantId, string $storeItemId, int $submittedPricePaise, ?Carbon $at = null): bool
    {
        if (! Schema::hasTable('store_item_prices') || ! Schema::hasTable('price_lists')) {
            return false;
        }
        $moment = $at ?? now();
        $hasActiveCol = Schema::hasColumn('price_lists', 'is_active');
        $hasPlStartsAt = Schema::hasColumn('price_lists', 'starts_at');
        $hasPlEndsAt = Schema::hasColumn('price_lists', 'ends_at');

        $selectCols = ['sip.starts_at', 'sip.ends_at'];
        if ($hasPlStartsAt) {
            $selectCols[] = 'pl.starts_at as pl_starts_at';
        }
        if ($hasPlEndsAt) {
            $selectCols[] = 'pl.ends_at as pl_ends_at';
        }

        $rows = DB::table('store_item_prices as sip')
            ->join('price_lists as pl', 'pl.id', '=', 'sip.price_list_id')
            ->where('pl.tenant_id', $tenantId)
            ->when($hasActiveCol, fn ($q) => $q->where('pl.is_active', true))
            ->where('sip.store_item_id', $storeItemId)
            ->where('sip.selling_price_paise', $submittedPricePaise)
            ->get($selectCols);

        foreach ($rows as $row) {
            if ($hasPlStartsAt && isset($row->pl_starts_at) && trim((string) $row->pl_starts_at) !== '') {
                try {
                    if (Carbon::parse((string) $row->pl_starts_at)->gt($moment)) {
                        continue;
                    }
                } catch (\Throwable) {
                }
            }
            if ($hasPlEndsAt && isset($row->pl_ends_at) && trim((string) $row->pl_ends_at) !== '') {
                try {
                    if (Carbon::parse((string) $row->pl_ends_at)->lte($moment)) {
                        continue;
                    }
                } catch (\Throwable) {
                }
            }

            try {
                $start = $row->starts_at ? Carbon::parse((string) $row->starts_at) : Carbon::createFromTimestamp(0);
            } catch (\Throwable) {
                $start = Carbon::createFromTimestamp(0);
            }
            if ($start->gt($moment)) {
                continue;
            }
            if ($row->ends_at !== null && trim((string) $row->ends_at) !== '') {
                try {
                    if (Carbon::parse((string) $row->ends_at)->lte($moment)) {
                        continue;
                    }
                } catch (\Throwable) {
                }
            }

            return true;
        }

        return false;
    }

    /**
     * Shared internal resolver returning both the matched price list row and match reason (`explicit|customer|channel|default|fallback`).
     *
     * @return array{price_list: ?object, matched_on: string}
     */
    private static function resolvePriceListWithMeta(
        string $tenantId,
        ?string $customerId = null,
        ?string $channel = null,
        ?string $explicitPriceListId = null,
        ?Carbon $at = null,
    ): array {
        if (! Schema::hasTable('price_lists')) {
            return ['price_list' => null, 'matched_on' => 'fallback'];
        }

        $moment = $at ?? now();
        $hasActiveCol = Schema::hasColumn('price_lists', 'is_active');
        $hasChannelCol = Schema::hasColumn('price_lists', 'channel');
        $hasPriorityCol = Schema::hasColumn('price_lists', 'priority');

        // 1. Explicit price_list_id (e.g., POS cashier-selected Wholesale/B2B rate card)
        if ($explicitPriceListId !== null && trim($explicitPriceListId) !== '') {
            $explicitPl = DB::table('price_lists')
                ->where('tenant_id', $tenantId)
                ->where('id', trim($explicitPriceListId))
                ->first();
            if ($explicitPl && self::isPriceListEligible($explicitPl, $moment, $hasActiveCol)) {
                return ['price_list' => $explicitPl, 'matched_on' => 'explicit'];
            }
        }

        // 2. Direct customer B2B/Wholesale price list assignment
        if ($customerId !== null && trim($customerId) !== '' && Schema::hasColumn('customers', 'price_list_id')) {
            $custListId = DB::table('customers')
                ->where('tenant_id', $tenantId)
                ->where('id', trim($customerId))
                ->value('price_list_id');
            if ($custListId) {
                $custPl = DB::table('price_lists')
                    ->where('tenant_id', $tenantId)
                    ->where('id', (string) $custListId)
                    ->first();
                if ($custPl && self::isPriceListEligible($custPl, $moment, $hasActiveCol)) {
                    return ['price_list' => $custPl, 'matched_on' => 'customer'];
                }
            }
        }

        // 3. Active & in-schedule channel-specific price list (pos | online | wholesale | b2b)
        if ($channel !== null && trim($channel) !== '' && $channel !== 'all' && $hasChannelCol) {
            $q = DB::table('price_lists')
                ->where('tenant_id', $tenantId)
                ->where('channel', trim($channel))
                ->when($hasActiveCol, fn ($q) => $q->where('is_active', true));
            if ($hasPriorityCol) {
                $q->orderBy('priority');
            }
            $candidates = $q->orderByDesc('is_default')->get();
            foreach ($candidates as $candPl) {
                if (self::isPriceListEligible($candPl, $moment, $hasActiveCol)) {
                    return ['price_list' => $candPl, 'matched_on' => 'channel'];
                }
            }
        }

        // 4. Tenant default price list
        $defaultPl = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->first();

        if ($defaultPl) {
            return ['price_list' => $defaultPl, 'matched_on' => 'default'];
        }

        return ['price_list' => null, 'matched_on' => 'fallback'];
    }

    /**
     * Check whether a price list row is active and currently within its [starts_at, ends_at) schedule window.
     */
    private static function isPriceListEligible(object $priceList, Carbon $moment, bool $hasActiveCol): bool
    {
        if ($hasActiveCol && property_exists($priceList, 'is_active') && ! (bool) $priceList->is_active) {
            return false;
        }

        if (property_exists($priceList, 'starts_at') && $priceList->starts_at !== null && trim((string) $priceList->starts_at) !== '') {
            try {
                if (Carbon::parse((string) $priceList->starts_at)->gt($moment)) {
                    return false;
                }
            } catch (\Throwable) {
            }
        }

        if (property_exists($priceList, 'ends_at') && $priceList->ends_at !== null && trim((string) $priceList->ends_at) !== '') {
            try {
                if (Carbon::parse((string) $priceList->ends_at)->lte($moment)) {
                    return false;
                }
            } catch (\Throwable) {
            }
        }

        return true;
    }

    /**
     * Pick the active row with highest qualifying min_qty <= $qty, breaking ties by latest starts_at.
     *
     * @param  list<array{row: object, ts: int, min_qty: float, price_list_id: string}>  $entries
     */
    private static function pickBestForQty(array $entries, float $qty): ?object
    {
        if ($entries === []) {
            return null;
        }

        $qualifying = array_values(array_filter(
            $entries,
            static fn (array $e): bool => $e['min_qty'] <= ($qty + 0.0001),
        ));

        // If qty < smallest min_qty (e.g., fractional 0.5 kg on a min_qty=1 row), fall back to lowest min_qty tier
        if ($qualifying === []) {
            usort($entries, static function (array $a, array $b): int {
                $cmp = $a['min_qty'] <=> $b['min_qty'];

                return $cmp !== 0 ? $cmp : ($b['ts'] <=> $a['ts']);
            });

            return $entries[0]['row'];
        }

        usort($qualifying, static function (array $a, array $b): int {
            $cmp = $b['min_qty'] <=> $a['min_qty'];

            return $cmp !== 0 ? $cmp : ($b['ts'] <=> $a['ts']);
        });

        return $qualifying[0]['row'];
    }
}
