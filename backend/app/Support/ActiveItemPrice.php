<?php

namespace App\Support;

use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

class ActiveItemPrice
{
    /**
     * Resolve the price row active for $storeItemId at $at (defaults to now()).
     * Scheduled future rows (starts_at > $at) and expired rows (ends_at <= $at) are excluded.
     */
    public static function forItem(string $storeItemId, ?Carbon $at = null): ?object
    {
        $moment = $at ?? now();
        $rows = DB::table('store_item_prices')
            ->where('store_item_id', $storeItemId)
            ->orderByDesc('starts_at')
            ->get();

        $parsed = [];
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
                    $end = Carbon::parse((string) $row->ends_at);
                    if ($end->lte($moment)) {
                        continue;
                    }
                } catch (\Throwable) {
                    // keep row if ends_at is malformed
                }
            }
            $parsed[] = [$start->getTimestamp(), $row];
        }

        if ($parsed === []) {
            return null;
        }

        usort($parsed, static fn (array $a, array $b): int => $b[0] <=> $a[0]);

        return $parsed[0][1];
    }

    /**
     * Batch-resolve active price rows for many store items at $at (defaults to now()).
     * Eliminates N+1 queries on catalog/inventory list and report endpoints (DB-35).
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
        /** @var array<string, array{0: int, 1: object}> $best */
        $best = [];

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
                $ts = $start->getTimestamp();
                if (! isset($best[$itemId]) || $ts > $best[$itemId][0]) {
                    $best[$itemId] = [$ts, $row];
                }
            }
        }

        $result = [];
        foreach ($best as $itemId => $entry) {
            $result[$itemId] = $entry[1];
        }

        return $result;
    }
}
