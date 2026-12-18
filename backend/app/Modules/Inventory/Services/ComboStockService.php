<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Services;

use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Services\BatchManagementService;
use App\Support\Tenancy\TenantScope;
use App\Support\TenantSettings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Real Combo / Bundle Product Bill-of-Materials (BOM) Stock Engine (Q3 = Option B).
 *
 * When a StoreItem has `details.product_type === 'Combo'` (case-insensitive) and non-empty
 * `details.combo_components`, all stock checks, online reservations, POS/online deductions,
 * FEFO batch allocations, voids, returns, and cancellations operate atomically against
 * the resolved component SKUs in the target store.
 */
class ComboStockService
{
    public function __construct(
        private PostStock $stock,
        private BatchManagementService $batches,
    ) {}

    public function isCombo(StoreItem $item): bool
    {
        return self::isComboDetails($item->details);
    }

    public static function isComboDetails(mixed $rawDetails): bool
    {
        $details = is_string($rawDetails)
            ? (json_decode($rawDetails, true) ?: [])
            : (is_array($rawDetails) ? $rawDetails : []);

        $type = strtolower(trim((string) ($details['product_type'] ?? $details['type'] ?? '')));
        if ($type !== 'combo') {
            return false;
        }

        $components = $details['combo_components'] ?? null;

        return is_array($components) && count($components) > 0;
    }

    /**
     * Resolve all BOM components for a combo product inside $storeId, strictly tenant-scoped
     * and sorted deterministically by component store_item_id ASC to prevent deadlocks.
     *
     * @return list<array{item: StoreItem, qty_per_combo: float}>
     */
    public function resolveComponents(StoreItem $comboItem, string $storeId, bool $withTrashed = false): array
    {
        $details = is_array($comboItem->details) ? $comboItem->details : [];
        $rawComponents = is_array($details['combo_components'] ?? null) ? $details['combo_components'] : [];
        $tenantId = (string) $comboItem->tenant_id;

        /** @var array<string, array{item: StoreItem, qty_per_combo: float}> $byId */
        $byId = [];

        foreach ($rawComponents as $spec) {
            if (! is_array($spec)) {
                continue;
            }
            $compQty = (float) ($spec['qty'] ?? $spec['quantity'] ?? 0);
            if ($compQty <= 0.0001) {
                continue;
            }

            $compItem = $this->findComponentInStore($tenantId, $storeId, $spec, $withTrashed);
            if (! $compItem) {
                if ($withTrashed) {
                    continue;
                }
                $missingLabel = trim((string) ($spec['name'] ?? $spec['sku'] ?? $spec['store_item_id'] ?? 'Unknown component'));
                throw new RuntimeException("stock.insufficient:Combo component '{$missingLabel}' is not stocked in this store.");
            }

            // Guard against cyclic self-reference
            if ((string) $compItem->id === (string) $comboItem->id) {
                continue;
            }

            $cid = (string) $compItem->id;
            if (! isset($byId[$cid])) {
                $byId[$cid] = [
                    'item' => $compItem,
                    'qty_per_combo' => 0.0,
                ];
            }
            $byId[$cid]['qty_per_combo'] += $compQty;
        }

        ksort($byId);

        return array_values($byId);
    }

    /**
     * Compute maximum whole buildable combo quantity available in $storeId based on component balances.
     */
    public function maxBuildableQty(StoreItem $comboItem, string $storeId): float
    {
        try {
            $components = $this->resolveComponents($comboItem, $storeId);
        } catch (RuntimeException) {
            return 0.0;
        }

        if ($components === []) {
            return 0.0;
        }

        $minBuildable = PHP_FLOAT_MAX;

        foreach ($components as $entry) {
            $compItem = $entry['item'];
            $qtyPer = $entry['qty_per_combo'];

            if ($this->isAlwaysInStock($compItem)) {
                continue;
            }

            $bal = DB::table('stock_balances')
                ->where('store_id', $storeId)
                ->where('store_item_id', $compItem->id)
                ->first(['on_hand', 'reserved']);

            $avail = $bal ? max(0.0, (float) $bal->on_hand - (float) ($bal->reserved ?? 0.0)) : 0.0;
            $buildable = floor(($avail + 0.0001) / $qtyPer);
            if ($buildable < $minBuildable) {
                $minBuildable = $buildable;
            }
        }

        if ($minBuildable === PHP_FLOAT_MAX) {
            return 999999.0;
        }

        return max(0.0, $minBuildable);
    }

    /**
     * Assert every component in the combo has sufficient available balance (`on_hand - reserved`).
     * Throws `RuntimeException('stock.insufficient:...')` (mapped to HTTP 422) naming the exact missing component/SKU.
     */
    public function assertComponentsAvailable(
        StoreItem $comboItem,
        string $storeId,
        float $comboQty,
        string $negativePolicy = 'block',
    ): void {
        if ($comboQty <= 0.0001) {
            return;
        }

        $components = $this->resolveComponents($comboItem, $storeId);
        if (strtolower(trim($negativePolicy)) !== 'block') {
            return;
        }

        foreach ($components as $entry) {
            $compItem = $entry['item'];
            if ($this->isAlwaysInStock($compItem)) {
                continue;
            }

            $totalRequired = $comboQty * $entry['qty_per_combo'];
            $bal = DB::table('stock_balances')
                ->where('store_id', $storeId)
                ->where('store_item_id', $compItem->id)
                ->lockForUpdate()
                ->first(['on_hand', 'reserved']);

            $avail = $bal ? max(0.0, (float) $bal->on_hand - (float) ($bal->reserved ?? 0.0)) : 0.0;
            if ($avail + 0.0001 < $totalRequired) {
                $compName = trim((string) ($compItem->name_override ?: $compItem->sku));
                $compSku = (string) $compItem->sku;
                $needStr = $this->fmtQty($totalRequired);
                $availStr = $this->fmtQty($avail);

                throw new RuntimeException(
                    "stock.insufficient:Insufficient stock for combo component {$compName} ({$compSku}): need {$needStr}, available {$availStr}."
                );
            }
        }
    }

    /**
     * Atomically deduct every component's stock via PostStock (and FEFO batches if expiry-tracked).
     */
    public function deductComponents(
        StoreItem $comboItem,
        string $storeId,
        float $comboQty,
        string $reason = 'sale',
        ?string $referenceType = null,
        ?string $referenceId = null,
        ?string $saleLineId = null,
        ?string $actorId = null,
        bool $allowNegative = false,
    ): void {
        if ($comboQty <= 0.0001) {
            return;
        }

        DB::transaction(function () use ($comboItem, $storeId, $comboQty, $reason, $referenceType, $referenceId, $saleLineId, $actorId, $allowNegative): void {
            $policy = $allowNegative ? 'allow' : 'block';
            $this->assertComponentsAvailable($comboItem, $storeId, $comboQty, $policy);

            $components = $this->resolveComponents($comboItem, $storeId);
            $comboSku = (string) ($comboItem->sku ?: $comboItem->id);
            $note = "Combo component deduction for {$comboSku}";

            $rawPickRule = strtoupper(trim((string) (TenantSettings::forTenant((string) $comboItem->tenant_id)['pick_rule'] ?? '')));
            $strategy = in_array($rawPickRule, ['FEFO', 'FIFO'], true) ? $rawPickRule : 'FEFO';
            $hasBatchesTable = Schema::hasTable('stock_batches');
            $hasSaleLineBatches = Schema::hasTable('sale_line_batches');
            $hasBinsTable = Schema::hasTable('warehouse_bin_balances');

            foreach ($components as $entry) {
                $compItem = $entry['item'];
                $deductQty = $comboQty * $entry['qty_per_combo'];

                if ($hasBatchesTable && $this->shouldTrackBatches($compItem)) {
                    $allocated = $this->batches->allocateBatch($compItem, $deductQty, $strategy);
                    if ($saleLineId !== null && $hasSaleLineBatches) {
                        foreach ($allocated as $batch) {
                            DB::table('sale_line_batches')->insert([
                                'id' => (string) Str::uuid7(),
                                'sale_line_id' => $saleLineId,
                                'batch_id' => $batch['batch_id'],
                                'qty' => $batch['qty'],
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);
                        }
                    }
                }

                $unitCost = $compItem->cost_paise ? (int) $compItem->cost_paise : null;
                $this->stock->post(
                    item: $compItem,
                    qtyDelta: -1 * $deductQty,
                    reason: $reason,
                    unitCostPaise: $unitCost,
                    allowNegative: $allowNegative,
                    referenceType: $referenceType,
                    referenceId: $referenceId,
                    actorId: $actorId,
                    warehouseHubId: null,
                    reasonCode: 'combo_deduction',
                    notes: $note,
                );

                if ($hasBinsTable) {
                    $remainingBin = $deductQty;
                    $binRows = DB::table('warehouse_bin_balances')
                        ->where('tenant_id', $compItem->tenant_id)
                        ->where('store_id', $storeId)
                        ->where('store_item_id', $compItem->id)
                        ->where('qty', '>', 0)
                        ->orderBy('updated_at')
                        ->lockForUpdate()
                        ->get();
                    foreach ($binRows as $binRow) {
                        if ($remainingBin <= 0.0001) {
                            break;
                        }
                        $take = min((float) $binRow->qty, $remainingBin);
                        DB::table('warehouse_bin_balances')->where('id', $binRow->id)->update([
                            'qty' => max(0.0, (float) $binRow->qty - $take),
                            'updated_at' => now(),
                        ]);
                        $remainingBin -= $take;
                    }
                }
            }
        });
    }

    /**
     * Atomically restore every component's stock (on POS void/return or online order cancel/return).
     */
    public function restoreComponents(
        StoreItem $comboItem,
        string $storeId,
        float $comboQty,
        string $reason = 'return',
        ?string $referenceType = null,
        ?string $referenceId = null,
        ?string $saleLineId = null,
        ?string $actorId = null,
    ): void {
        if ($comboQty <= 0.0001) {
            return;
        }

        DB::transaction(function () use ($comboItem, $storeId, $comboQty, $reason, $referenceType, $referenceId, $saleLineId, $actorId): void {
            $components = $this->resolveComponents($comboItem, $storeId, withTrashed: true);
            $comboSku = (string) ($comboItem->sku ?: $comboItem->id);
            $note = "Combo component restoration for {$comboSku}";
            $hasBatchesTable = Schema::hasTable('stock_batches');
            $hasSaleLineBatches = Schema::hasTable('sale_line_batches');
            $hasBinsTable = Schema::hasTable('warehouse_bin_balances');

            foreach ($components as $entry) {
                $compItem = $entry['item'];
                $restoreQty = $comboQty * $entry['qty_per_combo'];

                $unitCost = $compItem->cost_paise ? (int) $compItem->cost_paise : null;
                $this->stock->post(
                    item: $compItem,
                    qtyDelta: $restoreQty,
                    reason: $reason,
                    unitCostPaise: $unitCost,
                    allowNegative: true,
                    referenceType: $referenceType,
                    referenceId: $referenceId,
                    actorId: $actorId,
                    warehouseHubId: null,
                    reasonCode: 'combo_restoration',
                    notes: $note,
                );

                if ($hasBatchesTable) {
                    $remaining = $restoreQty;
                    if ($saleLineId !== null && $hasSaleLineBatches) {
                        $allocs = DB::table('sale_line_batches as slb')
                            ->join('stock_batches as sb', 'sb.id', '=', 'slb.batch_id')
                            ->where('slb.sale_line_id', $saleLineId)
                            ->where('sb.store_item_id', $compItem->id)
                            ->orderBy('slb.created_at')
                            ->get(['slb.batch_id', 'slb.qty']);
                        foreach ($allocs as $alloc) {
                            if ($remaining <= 0.0001) {
                                break;
                            }
                            $take = min($remaining, (float) $alloc->qty);
                            $batch = DB::table('stock_batches')->where('id', $alloc->batch_id)->lockForUpdate()->first();
                            if ($batch) {
                                DB::table('stock_batches')->where('id', $batch->id)->update([
                                    'qty_remaining' => (float) $batch->qty_remaining + $take,
                                    'status' => $batch->status === 'depleted' ? 'active' : $batch->status,
                                    'updated_at' => now(),
                                ]);
                                $remaining -= $take;
                            }
                        }
                    }

                    if ($remaining > 0.0001 && $this->shouldTrackBatches($compItem)) {
                        $latestBatch = DB::table('stock_batches')
                            ->where('tenant_id', $compItem->tenant_id)
                            ->where('store_item_id', $compItem->id)
                            ->whereIn('status', ['active', 'depleted'])
                            ->orderByDesc('created_at')
                            ->lockForUpdate()
                            ->first();
                        if ($latestBatch) {
                            DB::table('stock_batches')->where('id', $latestBatch->id)->update([
                                'qty_remaining' => (float) $latestBatch->qty_remaining + $remaining,
                                'status' => 'active',
                                'updated_at' => now(),
                            ]);
                        }
                    }
                }

                if ($hasBinsTable) {
                    $binRow = DB::table('warehouse_bin_balances')
                        ->where('tenant_id', $compItem->tenant_id)
                        ->where('store_id', $storeId)
                        ->where('store_item_id', $compItem->id)
                        ->orderByDesc('updated_at')
                        ->lockForUpdate()
                        ->first();
                    if ($binRow) {
                        DB::table('warehouse_bin_balances')->where('id', $binRow->id)->update([
                            'qty' => (float) $binRow->qty + $restoreQty,
                            'updated_at' => now(),
                        ]);
                    }
                }
            }
        });
    }

    /**
     * Atomically reserve component `stock_balances.reserved` for an online order.
     */
    public function reserveComponents(
        StoreItem $comboItem,
        string $storeId,
        float $comboQty,
        string $orderId,
        ?string $reservationTenantId = null,
    ): void {
        if ($comboQty <= 0.0001) {
            return;
        }

        $tenantId = $reservationTenantId ?: (string) $comboItem->tenant_id;

        DB::transaction(function () use ($comboItem, $storeId, $comboQty, $orderId, $tenantId): void {
            $this->assertComponentsAvailable($comboItem, $storeId, $comboQty, 'block');
            $components = $this->resolveComponents($comboItem, $storeId);

            foreach ($components as $entry) {
                $compItem = $entry['item'];
                if ($this->isAlwaysInStock($compItem)) {
                    continue;
                }
                $reqQty = $comboQty * $entry['qty_per_combo'];

                $balance = DB::table('stock_balances')
                    ->where('store_id', $storeId)
                    ->where('store_item_id', $compItem->id)
                    ->lockForUpdate()
                    ->first();

                if (! $balance || ((float) $balance->on_hand - (float) $balance->reserved + 0.0001) < $reqQty) {
                    $compName = trim((string) ($compItem->name_override ?: $compItem->sku));
                    throw new RuntimeException(
                        "stock.insufficient:Insufficient stock for combo component {$compName} ({$compItem->sku})."
                    );
                }

                DB::table('stock_balances')->where('id', $balance->id)->update([
                    'reserved' => (float) $balance->reserved + $reqQty,
                    'updated_at' => now(),
                ]);

                DB::table('stock_reservations')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => $storeId,
                    'store_item_id' => $compItem->id,
                    'order_id' => $orderId,
                    'qty' => $reqQty,
                    'status' => 'reserved',
                    'reserved_at' => now(),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        });
    }

    /**
     * Atomically release reserved component `stock_balances.reserved` for an online order.
     */
    public function releaseComponents(
        StoreItem $comboItem,
        string $storeId,
        float $comboQty,
        string $orderId,
    ): void {
        if ($comboQty <= 0.0001) {
            return;
        }

        DB::transaction(function () use ($comboItem, $storeId, $orderId): void {
            $components = $this->resolveComponents($comboItem, $storeId, withTrashed: true);
            $compIds = array_map(static fn (array $e): string => (string) $e['item']->id, $components);
            if ($compIds === []) {
                return;
            }

            $rows = DB::table('stock_reservations')
                ->where('order_id', $orderId)
                ->where('store_id', $storeId)
                ->whereIn('store_item_id', $compIds)
                ->where('status', 'reserved')
                ->orderBy('store_item_id')
                ->lockForUpdate()
                ->get();

            foreach ($rows as $row) {
                $bal = DB::table('stock_balances')
                    ->where('store_id', $row->store_id)
                    ->where('store_item_id', $row->store_item_id)
                    ->lockForUpdate()
                    ->first();
                if ($bal) {
                    DB::table('stock_balances')->where('id', $bal->id)->update([
                        'reserved' => max(0.0, (float) $bal->reserved - (float) $row->qty),
                        'updated_at' => now(),
                    ]);
                }
                DB::table('stock_reservations')
                    ->where('id', $row->id)
                    ->where('status', 'reserved')
                    ->update([
                        'status' => 'released',
                        'updated_at' => now(),
                    ]);
            }
        });
    }

    /**
     * Compute estimated BOM cost_paise for a combo item from its components.
     */
    public function computeComponentCostPaise(StoreItem $comboItem, string $storeId): int
    {
        try {
            $components = $this->resolveComponents($comboItem, $storeId);
        } catch (RuntimeException) {
            return (int) ($comboItem->cost_paise ?? 0);
        }

        $sum = 0;
        foreach ($components as $entry) {
            $sum += (int) round(((int) ($entry['item']->cost_paise ?? 0)) * $entry['qty_per_combo']);
        }

        return $sum > 0 ? $sum : (int) ($comboItem->cost_paise ?? 0);
    }

    /**
     * @param  array<string, mixed>  $spec
     */
    private function findComponentInStore(string $tenantId, string $storeId, array $spec, bool $withTrashed): ?StoreItem
    {
        $baseQuery = static function () use ($tenantId, $withTrashed) {
            $q = StoreItem::query()->withoutGlobalScope(TenantScope::class)->where('tenant_id', $tenantId);
            if ($withTrashed) {
                $q->withTrashed();
            }

            return $q;
        };

        $compId = trim((string) ($spec['store_item_id'] ?? ''));
        if ($compId !== '') {
            $exact = $baseQuery()->where('store_id', $storeId)->find($compId);
            if ($exact) {
                return $exact;
            }

            // Cross-location fallback (e.g. combo fulfilled from warehouse whose BOM referenced primary store item ID)
            $otherStoreItem = $baseQuery()->find($compId);
            if ($otherStoreItem) {
                if (! empty($otherStoreItem->master_product_id)) {
                    $byMaster = $baseQuery()
                        ->where('store_id', $storeId)
                        ->where('master_product_id', $otherStoreItem->master_product_id)
                        ->first();
                    if ($byMaster) {
                        return $byMaster;
                    }
                }
                $otherSku = trim((string) ($otherStoreItem->sku ?? ''));
                if ($otherSku !== '') {
                    $byOtherSku = $baseQuery()
                        ->where('store_id', $storeId)
                        ->whereRaw('LOWER(sku) = ?', [strtolower($otherSku)])
                        ->first();
                    if ($byOtherSku) {
                        return $byOtherSku;
                    }
                }
            }
        }

        $sku = trim((string) ($spec['sku'] ?? ''));
        if ($sku !== '') {
            return $baseQuery()
                ->where('store_id', $storeId)
                ->whereRaw('LOWER(sku) = ?', [strtolower($sku)])
                ->first();
        }

        return null;
    }

    private function isAlwaysInStock(StoreItem $item): bool
    {
        $details = is_array($item->details) ? $item->details : [];

        return ! (bool) $item->track_stock
            || ! empty($details['always_in_stock'])
            || in_array(strtolower((string) ($details['type'] ?? '')), ['service', 'service product'], true);
    }

    private function shouldTrackBatches(StoreItem $item): bool
    {
        $details = is_array($item->details) ? $item->details : [];

        return ! empty($item->enable_batch_tracking)
            || ! empty($details['track_expiry'])
            || ! empty($details['pharmacy_batch_mode']);
    }

    private function fmtQty(float $qty): string
    {
        return fmod($qty, 1.0) === 0.0 ? (string) (int) $qty : rtrim(rtrim(number_format($qty, 3, '.', ''), '0'), '.');
    }
}
