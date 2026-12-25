<?php

namespace App\Modules\Inventory\Services;

use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\ActivityLogger;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Single source of truth for Opening Stock across Add/Edit Product and /products/opening.
 * Supports posting opening stock to ANY active location (store or warehouse).
 */
class OpeningStockService
{
    public function __construct(private readonly PostStock $stock) {}

    /**
     * Resolve or auto-provision a StoreItem on $targetStore matching $sourceItem (by SKU or master_product_id).
     */
    public function resolveOrProvisionItem(Store $targetStore, StoreItem $sourceItem): StoreItem
    {
        if ((string) $sourceItem->store_id === (string) $targetStore->id) {
            return $sourceItem;
        }

        $existing = StoreItem::query()
            ->where('tenant_id', $targetStore->tenant_id)
            ->where('store_id', $targetStore->id)
            ->where(function ($q) use ($sourceItem): void {
                $q->where('sku', $sourceItem->sku);
                if ($sourceItem->master_product_id) {
                    $q->orWhere('master_product_id', $sourceItem->master_product_id);
                }
            })
            ->first();

        if ($existing) {
            return $existing;
        }

        DB::table('tenants')->where('id', $targetStore->tenant_id)->lockForUpdate()->first();
        $productLimit = app(Entitlement::class)->enforcedLimit((string) $targetStore->tenant_id, 'limit.products');
        if ($productLimit !== null) {
            $currentCount = StoreItem::query()->where('tenant_id', $targetStore->tenant_id)->count();
            if ($currentCount >= $productLimit) {
                throw new RuntimeException('entitlement.limit_exceeded:Product limit reached for this plan.');
            }
        }

        $attrs = [
            'id' => (string) Str::uuid7(),
            'tenant_id' => $targetStore->tenant_id,
            'store_id' => $targetStore->id,
            'master_product_id' => $sourceItem->master_product_id,
            'sku' => $sourceItem->sku,
            'name_override' => $sourceItem->name_override,
            'category_id' => $sourceItem->category_id,
            'sub_category_id' => $sourceItem->sub_category_id,
            'brand_id' => $sourceItem->brand_id,
            'unit_id' => $sourceItem->unit_id,
            'cost_paise' => $sourceItem->cost_paise ?? 0,
            'gst_bps' => $sourceItem->gst_bps,
            'hsn_code' => $sourceItem->hsn_code,
            'cess_bps' => $sourceItem->cess_bps ?? 0,
            'plu_code' => $sourceItem->plu_code,
            'image' => $sourceItem->image,
            'image_url' => $sourceItem->image_url,
            'reorder_point' => $sourceItem->reorder_point ?? 0,
            'reorder_qty' => $sourceItem->reorder_qty ?? 0,
            'max_stock' => $sourceItem->max_stock,
            'enable_batch_tracking' => (bool) ($sourceItem->enable_batch_tracking ?? false),
            'is_available' => (bool) ($sourceItem->is_available ?? true),
            'is_returnable' => (bool) ($sourceItem->is_returnable ?? true),
            'return_window_days' => $sourceItem->return_window_days,
            'track_stock' => (bool) $sourceItem->track_stock,
            'online_visible' => (bool) $sourceItem->online_visible,
            'status' => $sourceItem->status ?: 'active',
            'details' => $sourceItem->details,
            'translations' => $sourceItem->translations,
        ];

        $cloned = StoreItem::query()->create($attrs);

        // Propagate extended metadata columns (not in StoreItem::$fillable) gated by Schema::hasColumn
        $extCols = [];
        foreach (['size_guide_id', 'hsn_code', 'cess_bps', 'plu_code', 'reorder_qty', 'max_stock', 'food_meta'] as $col) {
            if (Schema::hasColumn('store_items', $col) && $sourceItem->getAttribute($col) !== null) {
                $val = $sourceItem->getAttribute($col);
                $extCols[$col] = ($col === 'food_meta' && is_array($val)) ? json_encode($val) : $val;
            }
        }
        if ($extCols !== []) {
            DB::table('store_items')->where('id', $cloned->id)->update($extCols);
            $cloned->refresh();
        }

        // Clone active store_item_prices so destination store can immediately sell at POS
        $activePrice = ActiveItemPrice::forItem((string) $sourceItem->id);
        if ($activePrice) {
            $priceRow = [
                'id' => (string) Str::uuid7(),
                'store_item_id' => $cloned->id,
                'price_list_id' => $activePrice->price_list_id,
                'mrp_paise' => $activePrice->mrp_paise,
                'selling_price_paise' => $activePrice->selling_price_paise,
                'starts_at' => now(),
                'ends_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (property_exists($activePrice, 'wholesale_price_paise') && Schema::hasColumn('store_item_prices', 'wholesale_price_paise')) {
                $priceRow['wholesale_price_paise'] = $activePrice->wholesale_price_paise;
            }
            if (property_exists($activePrice, 'wholesale_min_qty') && Schema::hasColumn('store_item_prices', 'wholesale_min_qty')) {
                $priceRow['wholesale_min_qty'] = $activePrice->wholesale_min_qty;
            }
            DB::table('store_item_prices')->insert($priceRow);
        }

        // Clone store_item_barcodes scoped to target store (INV-04 / DB-50)
        $hasBarcodeStoreId = Schema::hasColumn('store_item_barcodes', 'store_id');
        $hasSymbology = Schema::hasColumn('store_item_barcodes', 'symbology');
        $sourceBarcodes = DB::table('store_item_barcodes')
            ->where('store_item_id', $sourceItem->id)
            ->get();
        foreach ($sourceBarcodes as $bc) {
            $bcInsert = [
                'id' => (string) Str::uuid7(),
                'store_item_id' => $cloned->id,
                'tenant_id' => $targetStore->tenant_id,
                'value_normalised' => (string) $bc->value_normalised,
                'type' => (string) ($bc->type ?: 'store'),
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if ($hasBarcodeStoreId) {
                $bcInsert['store_id'] = $targetStore->id;
            }
            if ($hasSymbology) {
                $bcInsert['symbology'] = $bc->symbology ?? null;
                $bcInsert['pack_qty'] = $bc->pack_qty ?? 1;
            }
            DB::table('store_item_barcodes')->insertOrIgnore($bcInsert);
        }

        DB::table('stock_balances')->insertOrIgnore([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $cloned->id,
            'store_id' => $targetStore->id,
            'on_hand' => 0,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $cloned;
    }

    /**
     * Post opening stock entries for a target location (store or warehouse).
     *
     * @param  list<array{store_item_id?: string, sku?: string, qty: float|int, unit_cost_paise?: int|null, bin_code?: string|null}>  $entries
     * @return array{posted: int, store_id: string, store_name: string}
     */
    public function postForLocation(Store $targetLocation, array $entries, ?string $actorId = null, bool $allowOverride = false): array
    {
        $posted = 0;

        DB::transaction(function () use ($targetLocation, $entries, $actorId, $allowOverride, &$posted): void {
            foreach ($entries as $entry) {
                $qty = (float) ($entry['qty'] ?? 0);
                if ($qty <= 0) {
                    continue;
                }

                $item = null;
                if (! empty($entry['store_item_id'])) {
                    $source = StoreItem::query()
                        ->where('tenant_id', $targetLocation->tenant_id)
                        ->find($entry['store_item_id']);
                    if ($source) {
                        $item = $this->resolveOrProvisionItem($targetLocation, $source);
                    }
                } elseif (! empty($entry['sku'])) {
                    $sku = trim((string) $entry['sku']);
                    $item = StoreItem::query()
                        ->where('tenant_id', $targetLocation->tenant_id)
                        ->where('store_id', $targetLocation->id)
                        ->where('sku', $sku)
                        ->first();
                    if (! $item) {
                        $source = StoreItem::query()
                            ->where('tenant_id', $targetLocation->tenant_id)
                            ->where('sku', $sku)
                            ->first();
                        if ($source) {
                            $item = $this->resolveOrProvisionItem($targetLocation, $source);
                        }
                    }
                }

                if (! $item) {
                    throw new RuntimeException('Unknown product SKU/ID for opening stock.');
                }

                if (! $allowOverride) {
                    $hasLiveTxn = DB::table('stock_ledger_entries')
                        ->where('store_item_id', $item->id)
                        ->where('store_id', $targetLocation->id)
                        ->whereNotIn('reason', ['opening', 'opening_stock', 'opening_reversal'])
                        ->exists();
                    if ($hasLiveTxn) {
                        throw new RuntimeException("Cannot post opening stock for SKU '{$item->sku}': live sales/GRN ledger transactions already exist.");
                    }
                }

                $cost = isset($entry['unit_cost_paise']) && $entry['unit_cost_paise'] !== null
                    ? (int) $entry['unit_cost_paise']
                    : ((int) ($item->cost_paise ?? 0) ?: null);

                $binCode = isset($entry['bin_code']) ? (trim((string) $entry['bin_code']) ?: null) : null;

                $this->stock->post(
                    $item,
                    $qty,
                    'opening',
                    $cost,
                    false,
                    'opening_stock',
                    $item->id,
                    $actorId,
                    $targetLocation->location_role === 'warehouse' ? $targetLocation->id : null,
                    null,
                    $binCode !== null ? "Bin: {$binCode}" : null,
                );

                if ($binCode !== null) {
                    $this->attachBinBalance(
                        (string) $targetLocation->tenant_id,
                        (string) $targetLocation->id,
                        (string) $item->id,
                        $binCode,
                        $qty,
                    );
                }

                $posted++;
            }
        });

        if ($posted > 0) {
            ActivityLogger::record(
                tenantId: (string) $targetLocation->tenant_id,
                actorId: $actorId,
                module: 'inventory',
                action: 'opening_stock.posted',
                entityType: 'store',
                entityId: (string) $targetLocation->id,
                entityLabel: $targetLocation->name,
                after: ['posted_lines' => $posted, 'location_role' => $targetLocation->location_role],
            );
        }

        return [
            'posted' => $posted,
            'store_id' => (string) $targetLocation->id,
            'store_name' => (string) $targetLocation->name,
        ];
    }

    /**
     * Attach opening stock quantity to a matching active warehouse bin for the store/warehouse.
     * Mirrors an active warehouse_locations entry into warehouse_bins when needed so bin_code
     * is never silently dropped. Returns the matched bin UUID or null when no matching bin exists.
     */
    public function attachBinBalance(
        string $tenantId,
        string $storeId,
        string $storeItemId,
        string $binCode,
        float $qty,
        ?string $batchId = null,
    ): ?string {
        $cleanCode = trim($binCode);
        if ($cleanCode === '' || $qty <= 0 || ! Schema::hasTable('warehouse_bins') || ! Schema::hasTable('warehouse_bin_balances')) {
            return null;
        }

        $bin = $this->findOrMirrorActiveBin($tenantId, $storeId, $cleanCode);
        if (! $bin) {
            return null;
        }

        $existingQuery = DB::table('warehouse_bin_balances')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->where('bin_id', $bin->id)
            ->where('store_item_id', $storeItemId)
            ->where('status', 'available');

        if ($batchId !== null) {
            $existingQuery->where('batch_id', $batchId);
        } else {
            $existingQuery->whereNull('batch_id');
        }

        $existingBal = $existingQuery->lockForUpdate()->first();

        if ($existingBal) {
            DB::table('warehouse_bin_balances')->where('id', $existingBal->id)->update([
                'qty' => (float) $existingBal->qty + $qty,
                'updated_at' => now(),
            ]);
        } else {
            DB::table('warehouse_bin_balances')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'bin_id' => $bin->id,
                'store_item_id' => $storeItemId,
                'batch_id' => $batchId,
                'qty' => $qty,
                'status' => 'available',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return (string) $bin->id;
    }

    /**
     * Reverse/deduct bin balance quantity when an opening stock import row is reversed.
     */
    public function detachBinBalance(
        string $tenantId,
        string $storeId,
        string $storeItemId,
        string $binCode,
        float $qty,
    ): void {
        $cleanCode = trim($binCode);
        if ($cleanCode === '' || $qty <= 0 || ! Schema::hasTable('warehouse_bins') || ! Schema::hasTable('warehouse_bin_balances')) {
            return;
        }

        $bin = DB::table('warehouse_bins')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->whereRaw('LOWER(bin_code) = ?', [strtolower($cleanCode)])
            ->first();

        if (! $bin) {
            return;
        }

        $remaining = $qty;
        $rows = DB::table('warehouse_bin_balances')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->where('bin_id', $bin->id)
            ->where('store_item_id', $storeItemId)
            ->where('qty', '>', 0)
            ->orderByDesc('updated_at')
            ->lockForUpdate()
            ->get();

        foreach ($rows as $bal) {
            if ($remaining <= 0.0001) {
                break;
            }
            $deduct = min((float) $bal->qty, $remaining);
            $nextQty = max(0.0, (float) $bal->qty - $deduct);
            DB::table('warehouse_bin_balances')->where('id', $bal->id)->update([
                'qty' => $nextQty <= 0.0001 ? 0.0 : $nextQty,
                'updated_at' => now(),
            ]);
            $remaining -= $deduct;
        }
    }

    private function findOrMirrorActiveBin(string $tenantId, string $storeId, string $binCode): ?object
    {
        $bin = DB::table('warehouse_bins')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->where('status', 'active')
            ->whereRaw('LOWER(bin_code) = ?', [strtolower($binCode)])
            ->first();

        if ($bin) {
            return $bin;
        }

        if (! Schema::hasTable('warehouse_locations')) {
            return null;
        }

        $loc = DB::table('warehouse_locations')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->where('is_active', true)
            ->whereRaw('LOWER(code) = ?', [strtolower($binCode)])
            ->first();

        if (! $loc) {
            return null;
        }

        $binId = (string) Str::uuid7();
        DB::table('warehouse_bins')->insertOrIgnore([
            'id' => $binId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'zone' => trim((string) ($loc->zone ?? '')) ?: 'MAIN',
            'aisle' => $loc->aisle ?? null,
            'rack' => $loc->rack ?? null,
            'shelf' => $loc->shelf ?? null,
            'bin_code' => (string) $loc->code,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return DB::table('warehouse_bins')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->whereRaw('LOWER(bin_code) = ?', [strtolower((string) $loc->code)])
            ->first();
    }

    /**
     * Fetch opening stock history + current on-hand per location (or for a specific product SKU).
     *
     * @param  list<string>|null  $allowedStoreIds
     * @return array<string, mixed>
     */
    public function summary(string $tenantId, ?string $storeId = null, ?string $sku = null, ?array $allowedStoreIds = null): array
    {
        $q = DB::table('stock_ledger_entries as sle')
            ->join('store_items as si', 'si.id', '=', 'sle.store_item_id')
            ->join('stores as st', 'st.id', '=', 'sle.store_id')
            ->leftJoin('stock_balances as sb', function ($j): void {
                $j->on('sb.store_item_id', '=', 'si.id')->on('sb.store_id', '=', 'sle.store_id');
            })
            ->where('sle.tenant_id', $tenantId)
            ->where('sle.reason', 'opening');

        if ($allowedStoreIds !== null) {
            $q->whereIn('sle.store_id', $allowedStoreIds);
        }
        if ($storeId) {
            $q->where('sle.store_id', $storeId);
        }
        if ($sku) {
            $q->where('si.sku', $sku);
        }

        $cols = [
            'sle.id',
            'sle.store_id',
            'st.name as store_name',
            'st.location_role',
            'sle.store_item_id',
            'si.sku',
            'si.name_override as item_name',
            'sle.qty_delta as opening_qty',
            'sle.unit_cost_paise',
            'sle.occurred_at',
            'sb.on_hand as current_on_hand',
        ];
        if (Schema::hasColumn('stock_ledger_entries', 'notes')) {
            $cols[] = 'sle.notes';
        }

        $entries = $q->orderByDesc('sle.occurred_at')
            ->limit(200)
            ->get($cols);

        return [
            'entries' => $entries,
            'total_entries' => $entries->count(),
            'total_opening_qty' => (float) $entries->sum('opening_qty'),
        ];
    }
}
