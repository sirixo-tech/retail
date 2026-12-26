<?php

namespace App\Support;

use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class ActiveItemPrice
{
    /**
     * Resolve the active price row for $storeItemId at $at (defaults to now()),
     * preferring the tenant's internal default price list row and falling back
     * to the latest active row where starts_at <= $at and (ends_at IS NULL OR ends_at > $at).
     */
    public static function forItem(string $storeItemId, ?Carbon $at = null): ?object
    {
        $result = self::forItems([$storeItemId], $at);

        return $result[$storeItemId] ?? null;
    }

    /**
     * Batch-resolve active price rows for many store items at $at (defaults to now()),
     * preferring the tenant's internal default price list row and falling back to the
     * latest active row. Eliminates N+1 queries on catalog/inventory list and report endpoints (DB-35).
     *
     * @param  list<string>  $storeItemIds
     * @return array<string, object> Keyed by store_item_id
     */
    public static function forItems(array $storeItemIds, ?Carbon $at = null): array
    {
        $ids = array_values(array_unique(array_filter(
            array_map(static fn ($id): string => trim((string) $id), $storeItemIds),
            static fn (string $id): bool => $id !== '',
        )));
        if ($ids === []) {
            return [];
        }

        $moment = $at ?? now();
        $hasMinQty = Schema::hasColumn('store_item_prices', 'min_qty');

        // Look up each tenant's internal default price_lists row (chunked to stay safe on large batches).
        $defaultPriceListByTenant = [];
        $tenantByItemId = [];
        if (Schema::hasTable('price_lists')) {
            foreach (array_chunk($ids, 1000) as $chunk) {
                $itemTenants = DB::table('store_items')
                    ->whereIn('id', $chunk)
                    ->pluck('tenant_id', 'id')
                    ->all();
                foreach ($itemTenants as $iid => $tid) {
                    $tenantByItemId[(string) $iid] = (string) $tid;
                }
            }

            $uniqueTenants = array_values(array_unique(array_values($tenantByItemId)));
            foreach (array_chunk($uniqueTenants, 1000) as $tenantChunk) {
                $defRows = DB::table('price_lists')
                    ->whereIn('tenant_id', $tenantChunk)
                    ->where('is_default', true)
                    ->get(['tenant_id', 'id']);
                foreach ($defRows as $dr) {
                    $defaultPriceListByTenant[(string) $dr->tenant_id] = (string) $dr->id;
                }
            }
        }

        /** @var array<string, array{row: object, ts: int}> $bestDefault */
        $bestDefault = [];
        /** @var array<string, array{row: object, ts: int}> $bestAny */
        $bestAny = [];

        foreach (array_chunk($ids, 1000) as $chunk) {
            $rows = DB::table('store_item_prices')
                ->whereIn('store_item_id', $chunk)
                ->orderByDesc('starts_at')
                ->orderByDesc('created_at')
                ->get();

            foreach ($rows as $row) {
                if ($hasMinQty && isset($row->min_qty) && $row->min_qty !== null && (float) $row->min_qty > 1.0) {
                    continue;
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
                        $end = Carbon::parse((string) $row->ends_at);
                        if ($end->lte($moment)) {
                            continue;
                        }
                    } catch (\Throwable) {
                        // keep row if ends_at is malformed
                    }
                }

                $itemId = (string) $row->store_item_id;
                $ts = $start->getTimestamp();
                $rowPriceListId = (string) ($row->price_list_id ?? '');
                $tenantId = $tenantByItemId[$itemId] ?? null;
                $defaultListId = $tenantId !== null ? ($defaultPriceListByTenant[$tenantId] ?? null) : null;

                if ($defaultListId !== null && $defaultListId !== '' && $rowPriceListId === $defaultListId) {
                    if (! isset($bestDefault[$itemId]) || $ts > $bestDefault[$itemId]['ts']) {
                        $bestDefault[$itemId] = ['row' => $row, 'ts' => $ts];
                    }
                }

                if (! isset($bestAny[$itemId]) || $ts > $bestAny[$itemId]['ts']) {
                    $bestAny[$itemId] = ['row' => $row, 'ts' => $ts];
                }
            }
        }

        $result = [];
        foreach ($ids as $itemId) {
            if (isset($bestDefault[$itemId])) {
                $result[$itemId] = $bestDefault[$itemId]['row'];
            } elseif (isset($bestAny[$itemId])) {
                $result[$itemId] = $bestAny[$itemId]['row'];
            }
        }

        return $result;
    }
}
