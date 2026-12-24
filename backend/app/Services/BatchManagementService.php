<?php

namespace App\Services;

use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Support\ActivityLogger;
use Carbon\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class BatchManagementService
{
    /**
     * Auto-calculate expiry date from manufacturing_date + shelf_life_value / shelf_life_unit.
     */
    public static function computeExpiryDate(?string $manufacturingDate, mixed $shelfLifeValue, ?string $shelfLifeUnit): ?string
    {
        if ($manufacturingDate === null || trim($manufacturingDate) === '') {
            return null;
        }
        if ($shelfLifeValue === null || ! is_numeric($shelfLifeValue) || (int) $shelfLifeValue <= 0) {
            return null;
        }
        $val = (int) $shelfLifeValue;
        $unit = strtolower(trim((string) ($shelfLifeUnit ?: 'days')));
        try {
            $mfg = Carbon::parse($manufacturingDate);
        } catch (\Throwable) {
            return null;
        }

        $expiry = match (true) {
            str_starts_with($unit, 'year') => $mfg->copy()->addYears($val),
            str_starts_with($unit, 'month') => $mfg->copy()->addMonths($val),
            str_starts_with($unit, 'week') => $mfg->copy()->addWeeks($val),
            default => $mfg->copy()->addDays($val),
        };

        return $expiry->toDateString();
    }

    /**
     * Auto-generate a deterministic daily batch number (BATCH-YYYYMMDD).
     */
    public static function generateBatchNumber(?string $date = null): string
    {
        try {
            $stamp = $date ? Carbon::parse($date)->format('Ymd') : now()->format('Ymd');
        } catch (\Throwable) {
            $stamp = now()->format('Ymd');
        }

        return 'BATCH-'.$stamp;
    }

    /**
     * Safely upsert a stock batch for (store_item_id, batch_number), avoiding unique constraint crashes.
     */
    public static function upsertBatch(
        string $tenantId,
        string $storeItemId,
        string $batchNumber,
        float $qty,
        ?string $manufacturingDate = null,
        ?string $expiryDate = null,
        int $costPaise = 0,
        ?string $goodsReceiptId = null,
        ?string $supplierId = null,
    ): string {
        $batchNum = trim($batchNumber);
        if ($batchNum === '') {
            $batchNum = self::generateBatchNumber($manufacturingDate);
        }

        $existing = DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $storeItemId)
            ->where('batch_number', $batchNum)
            ->lockForUpdate()
            ->first();

        if ($existing) {
            $nextRem = max(0.0, (float) $existing->qty_remaining + $qty);
            $nextPurch = max(0.0, (float) $existing->qty_purchased + max(0.0, $qty));
            $update = [
                'qty_purchased' => $nextPurch,
                'qty_remaining' => $nextRem,
                'expiry_date' => $expiryDate ?: $existing->expiry_date,
                'manufacturing_date' => $manufacturingDate ?: ($existing->manufacturing_date ?? null),
                'cost_paise' => $costPaise > 0 ? $costPaise : (int) ($existing->cost_paise ?? 0),
                'status' => $nextRem > 0.0001 ? 'active' : 'depleted',
                'updated_at' => now(),
            ];
            if ($goodsReceiptId !== null && empty($existing->goods_receipt_id) && Schema::hasColumn('stock_batches', 'goods_receipt_id')) {
                $update['goods_receipt_id'] = $goodsReceiptId;
            }
            if ($supplierId !== null && empty($existing->supplier_id) && Schema::hasColumn('stock_batches', 'supplier_id')) {
                $update['supplier_id'] = $supplierId;
            }
            DB::table('stock_batches')->where('id', $existing->id)->update($update);

            return (string) $existing->id;
        }

        $id = (string) Str::uuid7();
        $insert = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_item_id' => $storeItemId,
            'batch_number' => $batchNum,
            'manufacturing_date' => $manufacturingDate,
            'expiry_date' => $expiryDate,
            'qty_purchased' => max(0.0, $qty),
            'qty_remaining' => max(0.0, $qty),
            'cost_paise' => $costPaise,
            'status' => $qty > 0.0001 ? 'active' : 'depleted',
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if ($goodsReceiptId !== null && Schema::hasColumn('stock_batches', 'goods_receipt_id')) {
            $insert['goods_receipt_id'] = $goodsReceiptId;
        }
        if ($supplierId !== null && Schema::hasColumn('stock_batches', 'supplier_id')) {
            $insert['supplier_id'] = $supplierId;
        }
        DB::table('stock_batches')->insert($insert);

        return $id;
    }

    /**
     * Check whether an item has any active, expired, or recalled batches on record.
     */
    public function hasBatchesForItem(string $storeItemId): bool
    {
        if (! Schema::hasTable('stock_batches')) {
            return false;
        }

        if (DB::table('stock_batches')
            ->where('store_item_id', $storeItemId)
            ->where('qty_remaining', '>', 0)
            ->exists()) {
            return true;
        }

        if (Schema::hasTable('stock_condition_buckets')) {
            return DB::table('stock_condition_buckets as scb')
                ->join('stock_batches as sb', 'sb.id', '=', 'scb.batch_id')
                ->where('sb.store_item_id', $storeItemId)
                ->where('sb.status', 'recalled')
                ->where('scb.condition', 'quarantined')
                ->where('scb.qty', '>', 0)
                ->exists();
        }

        return false;
    }

    /**
     * Allocate quantity from batches using FEFO (First Expiring First Out) or FIFO,
     * with optional explicit preferred batch_id override (e.g., cashier manual batch selection).
     * Excludes expired batches (expiry_date < today) so expired stock is never allocated (INV-10).
     *
     * @return list<array{batch_id: string, batch_number: string, qty: float, expiry_date: string|null, manufacturing_date: string|null, cost_paise: int|null}>
     */
    public function allocateBatch(StoreItem $item, float $qty, string $method = 'FEFO', ?string $preferredBatchId = null): array
    {
        $today = now()->toDateString();
        $allowsExpired = $this->storeAllowsExpiredSale($item);

        $allocated = [];
        $remaining = $qty;

        if ($preferredBatchId !== null && trim($preferredBatchId) !== '') {
            $pref = DB::table('stock_batches')
                ->where('id', trim($preferredBatchId))
                ->where('store_item_id', $item->id)
                ->lockForUpdate()
                ->first();

            if (! $pref) {
                throw new RuntimeException('Selected batch was not found for this item.');
            }
            if ((string) $pref->status === 'recalled') {
                throw new RuntimeException('batch.recalled');
            }
            $prefExpired = (string) $pref->status === 'expired'
                || ($pref->expiry_date !== null && (string) $pref->expiry_date < $today);
            if ($prefExpired && ! $allowsExpired) {
                throw new RuntimeException('conflict.expired_batch_only');
            }
            $prefQty = (float) $pref->qty_remaining;
            if ($prefQty <= 0.0001) {
                throw new RuntimeException('conflict.insufficient_stock');
            }

            $take = min($prefQty, $remaining);
            $allocated[] = [
                'batch_id' => (string) $pref->id,
                'batch_number' => (string) $pref->batch_number,
                'qty' => $take,
                'expiry_date' => $pref->expiry_date,
                'manufacturing_date' => $pref->manufacturing_date ?? null,
                'cost_paise' => isset($pref->cost_paise) ? (int) $pref->cost_paise : null,
            ];
            $newRem = max(0.0, $prefQty - $take);
            $upd = [
                'qty_remaining' => $newRem <= 0.0001 ? 0.0 : $newRem,
                'updated_at' => now(),
            ];
            if ($newRem <= 0.0001) {
                $upd['status'] = 'depleted';
            }
            DB::table('stock_batches')->where('id', $pref->id)->update($upd);
            $remaining -= $take;
        }

        if ($remaining <= 0.0001) {
            return $allocated;
        }

        $query = DB::table('stock_batches')
            ->where('store_item_id', $item->id)
            ->where('status', 'active')
            ->where('qty_remaining', '>', 0)
            ->where(function ($q) use ($today): void {
                $q->whereNull('expiry_date')
                    ->orWhere('expiry_date', '>=', $today);
            });

        if ($preferredBatchId !== null && trim($preferredBatchId) !== '') {
            $query->where('id', '!=', trim($preferredBatchId));
        }

        if (strtoupper($method) === 'FIFO') {
            $query->orderBy('created_at', 'asc');
        } else {
            // FEFO
            $query->orderByRaw('expiry_date ASC NULLS LAST')->orderBy('created_at', 'asc');
        }

        $batches = $query->lockForUpdate()->get();

        // W5.2 / R2-M04: Block selling if stock belongs exclusively to recalled or expired batches
        if ($batches->isEmpty() && $allocated === []) {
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
            if ($hasExpired && ! $allowsExpired) {
                throw new RuntimeException('conflict.expired_batch_only');
            }
        }

        foreach ($batches as $batch) {
            if ($remaining <= 0.0001) {
                break;
            }

            $batchQty = (float) $batch->qty_remaining;
            $allocate = min($batchQty, $remaining);

            $allocated[] = [
                'batch_id' => (string) $batch->id,
                'batch_number' => (string) $batch->batch_number,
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

        // If active unexpired batches ran out mid-request while expired/recalled stock still sits on the shelf, reject!
        if ($remaining > 0.0001 && ! $allowsExpired) {
            $hasExpiredOrRecalled = DB::table('stock_batches')
                ->where('store_item_id', $item->id)
                ->where('qty_remaining', '>', 0)
                ->where(function ($q) use ($today): void {
                    $q->whereIn('status', ['expired', 'recalled'])
                        ->orWhere(function ($sub) use ($today): void {
                            $sub->where('status', 'active')
                                ->whereNotNull('expiry_date')
                                ->where('expiry_date', '<', $today);
                        });
                })
                ->exists();
            if ($hasExpiredOrRecalled) {
                throw new RuntimeException('conflict.expired_batch_only');
            }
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
     * Find batches approaching expiry within specified days (plus expired/recalled batches).
     */
    public function checkNearExpiry(string $tenantId, int $days = 30): Collection
    {
        $cutoff = now()->addDays($days)->toDateString();

        return DB::table('stock_batches')
            ->join('store_items', 'store_items.id', '=', 'stock_batches.store_item_id')
            ->where('stock_batches.tenant_id', $tenantId)
            ->whereIn('stock_batches.status', ['active', 'expired', 'recalled'])
            ->where(function ($q) use ($cutoff): void {
                $q->where(function ($exp) use ($cutoff): void {
                    $exp->where('stock_batches.qty_remaining', '>', 0)
                        ->whereNotNull('stock_batches.expiry_date')
                        ->where('stock_batches.expiry_date', '<=', $cutoff);
                })->orWhere('stock_batches.status', 'recalled');
            })
            ->select([
                'stock_batches.*',
                'store_items.sku',
                'store_items.name_override',
            ])
            ->orderByRaw('stock_batches.expiry_date ASC NULLS LAST')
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
