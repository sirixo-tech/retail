<?php

namespace App\Services;

use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Support\ActivityLogger;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class BatchManagementService
{
    /**
     * Allocate quantity from batches using FEFO (First Expiring First Out) or FIFO.
     * Excludes expired batches (expiry_date < today) so expired stock is never allocated (INV-10).
     *
     * @return list<array{batch_id: string, qty: float, expiry_date: string|null}>
     */
    public function allocateBatch(StoreItem $item, float $qty, string $method = 'FEFO'): array
    {
        $today = now()->toDateString();
        $query = DB::table('stock_batches')
            ->where('store_item_id', $item->id)
            ->where('status', 'active')
            ->where('qty_remaining', '>', 0)
            ->where(function ($q) use ($today): void {
                $q->whereNull('expiry_date')
                    ->orWhere('expiry_date', '>=', $today);
            });

        if ($method === 'FIFO') {
            $query->orderBy('created_at', 'asc');
        } else {
            // FEFO
            $query->orderByRaw('expiry_date ASC NULLS LAST');
        }

        $batches = $query->lockForUpdate()->get();

        // W5.2 / R2-M04: Block selling if stock belongs exclusively to recalled or expired batches
        if ($batches->isEmpty()) {
            $hasRecalled = DB::table('stock_batches')
                ->where('store_item_id', $item->id)
                ->where('status', 'recalled')
                ->where('qty_remaining', '>', 0)
                ->exists();
            if (! $hasRecalled && Schema::hasTable('stock_condition_buckets')) {
                $hasRecalled = DB::table('stock_condition_buckets as scb')
                    ->join('stock_batches as sb', 'sb.id', '=', 'scb.batch_id')
                    ->where('sb.store_item_id', $item->id)
                    ->where('sb.status', 'recalled')
                    ->where('scb.condition', 'quarantined')
                    ->where('scb.qty', '>', 0)
                    ->exists();
            }
            if ($hasRecalled) {
                throw new RuntimeException('batch.recalled');
            }

            $tracksBatches = (bool) ($item->enable_batch_tracking ?? false)
                || (bool) ($item->track_batches ?? false);
            if ($tracksBatches) {
                $hasExpired = DB::table('stock_batches')
                    ->where('store_item_id', $item->id)
                    ->where('qty_remaining', '>', 0)
                    ->where(function ($q) use ($today): void {
                        $q->where('status', 'expired')
                            ->orWhere(function ($sub) use ($today): void {
                                $sub->where('status', 'active')
                                    ->whereNotNull('expiry_date')
                                    ->where('expiry_date', '<', $today);
                            });
                    })
                    ->exists();
                if ($hasExpired && ! $this->storeAllowsExpiredSale($item)) {
                    throw new RuntimeException('conflict.expired_batch_only');
                }
            }
        }

        $allocated = [];
        $remaining = $qty;

        foreach ($batches as $batch) {
            if ($remaining <= 0) {
                break;
            }

            $batchQty = (float) $batch->qty_remaining;
            $allocate = min($batchQty, $remaining);

            $allocated[] = [
                'batch_id' => $batch->id,
                'batch_number' => $batch->batch_number,
                'qty' => $allocate,
                'expiry_date' => $batch->expiry_date,
                'manufacturing_date' => $batch->manufacturing_date ?? null,
                'cost_paise' => isset($batch->cost_paise) ? (int) $batch->cost_paise : null,
            ];

            $newRemaining = max(0.0, $batchQty - $allocate);
            $batchUpdate = [
                'qty_remaining' => $newRemaining <= 0.0001 ? 0.0 : $newRemaining,
                'updated_at' => now(),
            ];
            if ($newRemaining <= 0.0001) {
                $batchUpdate['status'] = 'depleted';
            }
            DB::table('stock_batches')
                ->where('id', $batch->id)
                ->update($batchUpdate);

            $remaining -= $allocate;
        }

        return $allocated;
    }

    private function storeAllowsExpiredSale(StoreItem $item): bool
    {
        if (empty($item->store_id)) {
            return false;
        }
        $raw = DB::table('stores')->where('id', $item->store_id)->value('settings');
        $settings = is_string($raw) ? (json_decode($raw, true) ?: []) : (is_array($raw) ? $raw : []);

        return (bool) (
            $settings['allow_expired_sale']
            ?? $settings['allow_expired_stock_sale']
            ?? $settings['inventory']['allow_expired_sale']
            ?? $settings['inventory']['allow_expired_stock_sale']
            ?? $settings['pos']['allow_expired_sale']
            ?? false
        );
    }

    /**
     * Create a new batch.
     */
    public function createBatch(StoreItem $item, array $data): string
    {
        $id = (string) Str::uuid7();

        DB::table('stock_batches')->insert([
            'id' => $id,
            'tenant_id' => $item->tenant_id,
            'store_item_id' => $item->id,
            'batch_number' => $data['batch_number'],
            'manufacturing_date' => $data['manufacturing_date'] ?? null,
            'expiry_date' => $data['expiry_date'] ?? null,
            'supplier_id' => $data['supplier_id'] ?? null,
            'purchase_id' => $data['purchase_id'] ?? null,
            'qty_purchased' => (float) ($data['qty'] ?? $data['qty_purchased'] ?? 0),
            'qty_remaining' => (float) ($data['qty'] ?? $data['qty_remaining'] ?? $data['qty_purchased'] ?? 0),
            'cost_paise' => (int) ($data['cost_paise'] ?? $item->cost_paise ?? 0),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    /**
     * Find batches approaching expiry within specified days.
     */
    public function checkNearExpiry(string $tenantId, int $days = 30): Collection
    {
        $cutoff = now()->addDays($days)->toDateString();

        return DB::table('stock_batches')
            ->join('store_items', 'store_items.id', '=', 'stock_batches.store_item_id')
            ->where('stock_batches.tenant_id', $tenantId)
            ->where('stock_batches.status', 'active')
            ->where('stock_batches.qty_remaining', '>', 0)
            ->whereNotNull('stock_batches.expiry_date')
            ->where('stock_batches.expiry_date', '<=', $cutoff)
            ->select([
                'stock_batches.*',
                'store_items.sku',
                'store_items.name_override',
            ])
            ->orderBy('stock_batches.expiry_date', 'asc')
            ->get();
    }

    /**
     * W5.2: Recall a batch — immediately blocks POS & Online allocation and returns affected sales/customers.
     *
     * @return array<string, mixed>
     */
    public function recallBatch(string $tenantId, string $batchId, string $reason, ?string $actorId = null): array
    {
        $batch = DB::transaction(function () use ($tenantId, $batchId, $reason, $actorId): object {
            $locked = DB::table('stock_batches')
                ->where('tenant_id', $tenantId)
                ->where('id', $batchId)
                ->lockForUpdate()
                ->first();

            if (! $locked) {
                throw new RuntimeException('batch.not_found');
            }

            $wasActive = (string) $locked->status === 'active';
            $qtyRem = (float) $locked->qty_remaining;
            $update = [
                'status' => 'recalled',
                'qty_remaining' => 0,
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('stock_batches', 'recalled_at')) {
                $update['recalled_at'] = now();
                $update['recall_reason'] = trim($reason);
            }
            DB::table('stock_batches')->where('id', $batchId)->update($update);

            // Atomically deduct recalled remaining qty from stock_balances and segregate into stock_condition_buckets (INV-10 / R2-M04)
            // Only segregate if the batch was still 'active' so already-expired/depleted/recalled batches are never double-deducted.
            if ($wasActive && $qtyRem > 0.0001) {
                $this->segregateBatchStock(
                    $tenantId,
                    $locked,
                    $qtyRem,
                    'batch_recall',
                    'quarantined',
                    trim($reason),
                    $actorId,
                );
            }

            return $locked;
        });

        $affectedSales = [];
        if (Schema::hasTable('sale_line_batches')) {
            $affectedSales = DB::table('sale_line_batches as slb')
                ->join('sale_lines as sl', 'sl.id', '=', 'slb.sale_line_id')
                ->join('sales as s', 's.id', '=', 'sl.sale_id')
                ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                ->where('slb.batch_id', $batchId)
                ->orderByDesc('s.created_at')
                ->get([
                    's.id as sale_id',
                    's.number as sale_number',
                    's.created_at as sold_at',
                    'slb.qty',
                    'c.id as customer_id',
                    'c.name as customer_name',
                    'c.phone_e164 as customer_phone',
                ])
                ->all();
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $actorId,
            module: 'inventory',
            action: 'batch.recalled',
            entityType: 'stock_batch',
            entityId: $batchId,
            entityLabel: (string) $batch->batch_number,
            severity: 'critical',
            after: [
                'reason' => trim($reason),
                'qty_remaining_blocked' => (float) $batch->qty_remaining,
                'affected_sales_count' => count($affectedSales),
            ],
        );

        return [
            'batch' => DB::table('stock_batches')->where('id', $batchId)->first(),
            'affected_sales_count' => count($affectedSales),
            'affected_sales' => $affectedSales,
        ];
    }

    /**
     * Mark a single batch expired atomically: updates status, deducts remaining qty from stock_balances,
     * and segregates it in stock_condition_buckets (INV-10).
     */
    public function expireSingleBatch(string $tenantId, string $batchId, ?string $actorId = null): object
    {
        return DB::transaction(function () use ($tenantId, $batchId, $actorId): object {
            $locked = DB::table('stock_batches')
                ->where('tenant_id', $tenantId)
                ->where('id', $batchId)
                ->lockForUpdate()
                ->first();

            if (! $locked) {
                throw new RuntimeException('batch.not_found');
            }

            $wasActive = (string) $locked->status === 'active';
            $qtyRem = (float) $locked->qty_remaining;
            DB::table('stock_batches')->where('id', $batchId)->update([
                'status' => 'expired',
                'qty_remaining' => 0,
                'updated_at' => now(),
            ]);

            if ($wasActive && $qtyRem > 0.0001) {
                $this->segregateBatchStock(
                    $tenantId,
                    $locked,
                    $qtyRem,
                    'batch_expired',
                    'expired',
                    'Batch marked expired',
                    $actorId,
                );
            }

            return DB::table('stock_batches')->where('id', $batchId)->first();
        });
    }

    /**
     * Mark expired batches as expired (optionally scoped to a single tenant for RLS safety).
     */
    public function markExpired(?string $tenantId = null): int
    {
        $query = DB::table('stock_batches')
            ->where('status', 'active')
            ->whereNotNull('expiry_date')
            ->where('expiry_date', '<', now()->toDateString());

        if ($tenantId !== null) {
            $query->where('tenant_id', $tenantId);
        }

        $rows = $query->get(['id', 'tenant_id']);
        $count = 0;
        foreach ($rows as $row) {
            try {
                $this->expireSingleBatch((string) $row->tenant_id, (string) $row->id, null);
                $count++;
            } catch (\Throwable) {
            }
        }

        return $count;
    }

    private function segregateBatchStock(
        string $tenantId,
        object $batch,
        float $qtyRem,
        string $ledgerReason,
        string $bucketCondition,
        string $reasonText,
        ?string $actorId,
    ): void {
        $item = StoreItem::withTrashed()
            ->where('tenant_id', $tenantId)
            ->find($batch->store_item_id);
        if (! $item) {
            return;
        }

        $bal = DB::table('stock_balances')
            ->where('store_item_id', $item->id)
            ->where('store_id', $item->store_id)
            ->lockForUpdate()
            ->first();

        $available = $bal ? max(0.0, (float) $bal->on_hand - (float) $bal->reserved) : 0.0;
        $deductQty = min($qtyRem, $available);
        if ($deductQty > 0.0001) {
            $unitCost = isset($batch->cost_paise) && (int) $batch->cost_paise > 0
                ? (int) $batch->cost_paise
                : ((int) ($item->cost_paise ?? 0) ?: null);
            app(PostStock::class)->post(
                $item,
                -1 * $deductQty,
                $ledgerReason,
                $unitCost,
                false,
                'stock_batch',
                (string) $batch->id,
                $actorId,
                null,
                $bucketCondition,
                $reasonText,
            );
        }

        if (Schema::hasTable('stock_condition_buckets')) {
            DB::table('stock_condition_buckets')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => (string) $item->store_id,
                'store_item_id' => (string) $item->id,
                'batch_id' => (string) $batch->id,
                'condition' => $bucketCondition,
                'qty' => $qtyRem,
                'reason' => $reasonText,
                'reference_type' => 'stock_batch',
                'reference_id' => (string) $batch->id,
                'user_id' => $actorId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }
}
