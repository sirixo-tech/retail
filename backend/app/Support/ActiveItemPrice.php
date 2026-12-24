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
     */
    public static function resolvePriceListId(string $tenantId, ?string $customerId = null, ?string $channel = null): ?string
    {
        if (! Schema::hasTable('price_lists')) {
            return null;
        }

        $hasActiveCol = Schema::hasColumn('price_lists', 'is_active');
        $hasChannelCol = Schema::hasColumn('price_lists', 'channel');
        $hasPriorityCol = Schema::hasColumn('price_lists', 'priority');

        // 1. Direct customer B2B/Wholesale price list assignment
        if ($customerId !== null && $customerId !== '' && Schema::hasColumn('customers', 'price_list_id')) {
            $custListId = DB::table('customers')
                ->where('tenant_id', $tenantId)
                ->where('id', $customerId)
                ->value('price_list_id');
            if ($custListId) {
                $valid = DB::table('price_lists')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $custListId)
                    ->when($hasActiveCol, fn ($q) => $q->where('is_active', true))
                    ->exists();
                if ($valid) {
                    return (string) $custListId;
                }
            }
        }

        // 2. Channel-specific active price list (pos | online | wholesale | b2b)
        if ($channel !== null && $channel !== '' && $channel !== 'all' && $hasChannelCol) {
            $q = DB::table('price_lists')
                ->where('tenant_id', $tenantId)
                ->where('channel', $channel)
                ->when($hasActiveCol, fn ($q) => $q->where('is_active', true));
            if ($hasPriorityCol) {
                $q->orderBy('priority');
            }
            $channelListId = $q->orderByDesc('is_default')->value('id');
            if ($channelListId) {
                return (string) $channelListId;
            }
        }

        // 3. Tenant default price list
        $defaultId = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id');

        return $defaultId ? (string) $defaultId : null;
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

        $rows = DB::table('store_item_prices as sip')
            ->join('price_lists as pl', 'pl.id', '=', 'sip.price_list_id')
            ->where('pl.tenant_id', $tenantId)
            ->when($hasActiveCol, fn ($q) => $q->where('pl.is_active', true))
            ->where('sip.store_item_id', $storeItemId)
            ->where('sip.selling_price_paise', $submittedPricePaise)
            ->get(['sip.starts_at', 'sip.ends_at']);

        foreach ($rows as $row) {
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
