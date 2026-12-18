<?php

namespace App\Services;

use App\Support\TenantSettings;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class InventoryReportService
{
    /**
     * Dead Stock Analysis: items with positive balance but no sales in $days.
     */
    public function deadStockAnalysis(string $tenantId, ?int $days = null): array
    {
        if ($days === null) {
            $prefs = TenantSettings::forTenant($tenantId)['report_preferences'] ?? [];
            $days = max(7, min(365, (int) ($prefs['dead_stock_days'] ?? 90)));
        }
        $cutoff = now()->subDays($days);

        $deadStock = DB::table('store_items')
            ->join('stock_balances', function ($j) {
                $j->on('store_items.id', '=', 'stock_balances.store_item_id')
                    ->on('store_items.store_id', '=', 'stock_balances.store_id');
            })
            ->where('store_items.tenant_id', $tenantId)
            ->whereNull('store_items.deleted_at')
            ->where('stock_balances.on_hand', '>', 0)
            ->whereNotExists(function ($sub) use ($cutoff) {
                $sub->select(DB::raw(1))
                    ->from('sale_lines')
                    ->join('sales', 'sale_lines.sale_id', '=', 'sales.id')
                    ->whereColumn('sale_lines.store_item_id', 'store_items.id')
                    ->where('sales.created_at', '>=', $cutoff)
                    ->where('sales.status', '!=', 'voided');
            })
            ->select([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                'store_items.cost_paise',
                'stock_balances.on_hand',
                DB::raw('stock_balances.on_hand * COALESCE(store_items.cost_paise, 0) as blocked_value_paise'),
            ])
            ->orderByDesc('blocked_value_paise')
            ->get();

        $totalBlockedValue = (int) $deadStock->sum('blocked_value_paise');

        return [
            'days_threshold' => $days,
            'item_count' => $deadStock->count(),
            'total_blocked_value_paise' => $totalBlockedValue,
            'items' => $deadStock,
        ];
    }

    /**
     * Stock Aging Report: items grouped into age buckets (0-30, 31-60, 61-90, 90+ days).
     */
    public function stockAgingReport(string $tenantId): array
    {
        $now = now();
        $items = DB::table('store_items')
            ->join('stock_balances', 'store_items.id', '=', 'stock_balances.store_item_id')
            ->where('store_items.tenant_id', $tenantId)
            ->whereNull('store_items.deleted_at')
            ->whereColumn('store_items.store_id', 'stock_balances.store_id')
            ->where('stock_balances.on_hand', '>', 0)
            ->select([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                'store_items.cost_paise',
                'store_items.created_at',
                'stock_balances.on_hand',
                DB::raw('stock_balances.on_hand * store_items.cost_paise as value_paise'),
            ])
            ->get();

        $prefs = TenantSettings::forTenant($tenantId)['report_preferences'] ?? [];
        $rawBuckets = array_values(array_filter(
            array_map('intval', explode(',', (string) ($prefs['aging_buckets'] ?? '30,60,90'))),
            fn (int $v) => $v > 0
        ));
        sort($rawBuckets);
        $b1 = $rawBuckets[0] ?? 30;
        $b2 = $rawBuckets[1] ?? max($b1 + 30, 60);
        $b3 = $rawBuckets[2] ?? max($b2 + 30, 90);

        $buckets = [
            '0_30' => ['label' => "0 - {$b1} days", 'count' => 0, 'value_paise' => 0, 'items' => []],
            '31_60' => ['label' => ($b1 + 1)." - {$b2} days", 'count' => 0, 'value_paise' => 0, 'items' => []],
            '61_90' => ['label' => ($b2 + 1)." - {$b3} days", 'count' => 0, 'value_paise' => 0, 'items' => []],
            '90_plus' => ['label' => "{$b3}+ days", 'count' => 0, 'value_paise' => 0, 'items' => []],
        ];

        $earliestBatches = Schema::hasTable('stock_batches')
            ? DB::table('stock_batches')
                ->where('tenant_id', $tenantId)
                ->where('qty_remaining', '>', 0)
                ->groupBy('store_item_id')
                ->selectRaw('store_item_id, MIN(created_at) as oldest_batch_at')
                ->pluck('oldest_batch_at', 'store_item_id')
            : collect();

        foreach ($items as $item) {
            $basisDate = $earliestBatches[$item->id] ?? $item->created_at;
            $ageDays = Carbon::parse($basisDate)->diffInDays($now);
            $val = (int) $item->value_paise;

            if ($ageDays <= $b1) {
                $bucket = '0_30';
            } elseif ($ageDays <= $b2) {
                $bucket = '31_60';
            } elseif ($ageDays <= $b3) {
                $bucket = '61_90';
            } else {
                $bucket = '90_plus';
            }

            $buckets[$bucket]['count']++;
            $buckets[$bucket]['value_paise'] += $val;
            if (count($buckets[$bucket]['items']) < 15) {
                $buckets[$bucket]['items'][] = [
                    'sku' => $item->sku,
                    'name' => $item->name_override,
                    'qty' => (float) $item->on_hand,
                    'age_days' => $ageDays,
                    'value_paise' => $val,
                ];
            }
        }

        return [
            'total_items' => $items->count(),
            'total_value_paise' => (int) $items->sum('value_paise'),
            'buckets' => $buckets,
        ];
    }

    /**
     * Shrinkage Report: stock adjustments due to damage, shrinkage, theft, expiration.
     */
    public function shrinkageReport(string $tenantId, Carbon $start, Carbon $end): array
    {
        $records = [];
        $totalLostValue = 0;
        $totalLostQty = 0;
        $seenKeys = [];

        // INV-11: Use stock_ledger_entries as the primary shrinkage/loss source and avoid double-counting
        // items already deducted via stock_ledger_entries when checking stock_condition_buckets.
        if (Schema::hasTable('stock_ledger_entries')) {
            $adjustments = DB::table('stock_ledger_entries')
                ->join('store_items', 'stock_ledger_entries.store_item_id', '=', 'store_items.id')
                ->where('stock_ledger_entries.tenant_id', $tenantId)
                ->whereBetween('stock_ledger_entries.created_at', [$start, $end])
                ->where('stock_ledger_entries.qty_delta', '<', 0)
                ->whereIn('stock_ledger_entries.reason', [
                    'damage', 'damaged', 'expiry', 'expired', 'shrinkage', 'wastage', 'write_off', 'loss', 'adjustment',
                ])
                ->select([
                    'stock_ledger_entries.id',
                    'stock_ledger_entries.store_item_id',
                    'stock_ledger_entries.reason as reason',
                    'stock_ledger_entries.qty_delta as delta_qty',
                    'stock_ledger_entries.created_at',
                    'store_items.sku',
                    'store_items.name_override',
                    'store_items.cost_paise',
                    DB::raw('ABS(stock_ledger_entries.qty_delta) * COALESCE(store_items.cost_paise, 0) as lost_value_paise'),
                ])
                ->orderByDesc('stock_ledger_entries.created_at')
                ->get();

            foreach ($adjustments as $adj) {
                $lostQty = abs((float) $adj->delta_qty);
                $lostVal = (int) $adj->lost_value_paise;
                $totalLostQty += $lostQty;
                $totalLostValue += $lostVal;
                $dayKey = $adj->store_item_id.'|'.substr((string) $adj->created_at, 0, 10).'|'.round($lostQty, 3);
                $seenKeys[$dayKey] = ($seenKeys[$dayKey] ?? 0) + 1;

                $records[] = [
                    'id' => $adj->id,
                    'sku' => $adj->sku,
                    'name' => $adj->name_override,
                    'reason' => $adj->reason,
                    'qty_lost' => $lostQty,
                    'cost_paise' => (int) ($adj->cost_paise ?? 0),
                    'lost_value_paise' => $lostVal,
                    'date' => $adj->created_at,
                ];
            }
        }

        // Only include non-ledger condition bucket entries (e.g. damaged customer returns that bypassed PostStock)
        // that are not already represented in stock_ledger_entries.
        if (Schema::hasTable('stock_condition_buckets')) {
            $buckets = DB::table('stock_condition_buckets')
                ->join('store_items', 'stock_condition_buckets.store_item_id', '=', 'store_items.id')
                ->where('stock_condition_buckets.tenant_id', $tenantId)
                ->whereBetween('stock_condition_buckets.updated_at', [$start, $end])
                ->where('stock_condition_buckets.qty', '>', 0)
                ->whereIn('stock_condition_buckets.condition', ['damaged', 'expired', 'write_off'])
                ->select([
                    'stock_condition_buckets.id',
                    'stock_condition_buckets.store_item_id',
                    'stock_condition_buckets.condition as reason',
                    'stock_condition_buckets.qty',
                    'stock_condition_buckets.reference_type',
                    'stock_condition_buckets.updated_at',
                    'store_items.sku',
                    'store_items.name_override',
                    'store_items.cost_paise',
                ])
                ->get();

            foreach ($buckets as $b) {
                $lostQty = (float) $b->qty;
                $dayKey = $b->store_item_id.'|'.substr((string) $b->updated_at, 0, 10).'|'.round($lostQty, 3);
                if (($seenKeys[$dayKey] ?? 0) > 0) {
                    $seenKeys[$dayKey]--;

                    continue;
                }
                // Skip buckets that were created alongside a stock_ledger_entries deduction
                if (in_array((string) ($b->reference_type ?? ''), ['stock_adjustment', 'condition_bucket', 'manual'], true) && $records !== []) {
                    continue;
                }
                $lostVal = (int) round($lostQty * (int) ($b->cost_paise ?? 0));
                $totalLostQty += $lostQty;
                $totalLostValue += $lostVal;
                $records[] = [
                    'id' => $b->id,
                    'sku' => $b->sku,
                    'name' => $b->name_override,
                    'reason' => 'condition_'.$b->reason,
                    'qty_lost' => $lostQty,
                    'cost_paise' => (int) ($b->cost_paise ?? 0),
                    'lost_value_paise' => $lostVal,
                    'date' => $b->updated_at,
                ];
            }
        }

        return [
            'period' => [
                'start' => $start->toIso8601String(),
                'end' => $end->toIso8601String(),
            ],
            'total_incidents' => count($records),
            'total_lost_qty' => $totalLostQty,
            'total_lost_value_paise' => $totalLostValue,
            'records' => $records,
        ];
    }

    /**
     * Fast-Moving Items: top items by quantity and revenue over the last 30 days.
     */
    public function fastMovingItems(string $tenantId, int $limit = 50): array
    {
        $since = now()->subDays(30);

        $items = DB::table('sale_lines')
            ->join('sales', 'sale_lines.sale_id', '=', 'sales.id')
            ->join('store_items', 'sale_lines.store_item_id', '=', 'store_items.id')
            ->leftJoin('stock_balances', 'store_items.id', '=', 'stock_balances.store_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->where('sales.created_at', '>=', $since)
            ->groupBy('store_items.id', 'store_items.sku', 'store_items.name_override', 'stock_balances.on_hand')
            ->select([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                DB::raw('COALESCE(stock_balances.on_hand, 0) as current_stock'),
                DB::raw('SUM(sale_lines.qty) as total_qty_sold'),
                DB::raw('SUM(sale_lines.line_total_paise) as total_revenue_paise'),
            ])
            ->orderByDesc('total_qty_sold')
            ->limit($limit)
            ->get();

        return [
            'period_days' => 30,
            'count' => $items->count(),
            'items' => $items,
        ];
    }

    /**
     * Slow-Moving Items: items sold at low velocity over the last 30 days.
     */
    public function slowMovingItems(string $tenantId, int $limit = 50): array
    {
        $since = now()->subDays(30);

        $items = DB::table('sale_lines')
            ->join('sales', 'sale_lines.sale_id', '=', 'sales.id')
            ->join('store_items', 'sale_lines.store_item_id', '=', 'store_items.id')
            ->leftJoin('stock_balances', 'store_items.id', '=', 'stock_balances.store_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->where('sales.created_at', '>=', $since)
            ->groupBy('store_items.id', 'store_items.sku', 'store_items.name_override', 'stock_balances.on_hand')
            ->select([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                DB::raw('COALESCE(stock_balances.on_hand, 0) as current_stock'),
                DB::raw('SUM(sale_lines.qty) as total_qty_sold'),
                DB::raw('SUM(sale_lines.line_total_paise) as total_revenue_paise'),
            ])
            ->havingRaw('SUM(sale_lines.qty) > 0')
            ->orderBy('total_qty_sold', 'asc')
            ->limit($limit)
            ->get();

        return [
            'period_days' => 30,
            'count' => $items->count(),
            'items' => $items,
        ];
    }
}
