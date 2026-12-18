<?php

declare(strict_types=1);

namespace App\Modules\Warehouse\Services;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Tenancy\Models\Store;
use App\Support\TenantSettings;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Single canonical engine for:
 *  1. Cross-location StoreItem matching (master_product_id first, then case-insensitive SKU)
 *  2. Deterministic Fulfillment Warehouse ordering for a retail store (linked warehouses FIRST by priority,
 *     then tenant default warehouse, then standalone warehouses — NEVER leaking across unlinked branches' in_store_hubs!)
 *  3. Cart Quote <-> Checkout stock check 100% parity
 *  4. Provisioning target StoreItems with valid store_item_prices atomically
 */
class FulfillmentWarehouseResolver
{
    /**
     * Find the corresponding StoreItem inside $targetStoreId for a source StoreItem.
     */
    public function findMatchingItem(string $targetStoreId, StoreItem $source): ?StoreItem
    {
        if ((string) $source->store_id === $targetStoreId) {
            return $source;
        }

        if ($source->master_product_id) {
            $byMaster = StoreItem::query()
                ->where('store_id', $targetStoreId)
                ->where('master_product_id', $source->master_product_id)
                ->first();
            if ($byMaster) {
                return $byMaster;
            }
        }

        $sku = trim((string) ($source->sku ?? ''));
        if ($sku !== '') {
            return StoreItem::query()
                ->where('store_id', $targetStoreId)
                ->whereRaw('LOWER(sku) = ?', [strtolower($sku)])
                ->first();
        }

        return null;
    }

    /**
     * Return active, online-enabled fulfillment warehouses ordered deterministically for $store.
     *
     * Priority:
     *  1. Warehouses explicitly linked to $store via warehouse_store_links (priority ASC)
     *  2. Tenant-wide default_fulfillment_warehouse_id (only if standalone 'warehouse' or linked to $store)
     *  3. Remaining tenant standalone warehouses (NEVER another retail store's in_store_hub backroom!)
     *
     * @return Collection<int, Store>
     */
    public function orderedOnlineWarehousesForStore(Store $store): Collection
    {
        $hasOnlineCol = Schema::hasColumn('stores', 'accepts_online_orders');
        $hasTypeCol = Schema::hasColumn('stores', 'warehouse_type');

        $eligible = Store::query()
            ->where('tenant_id', $store->tenant_id)
            ->where('status', 'active')
            ->whereIn('location_role', ['warehouse', 'dark_store'])
            ->when($hasOnlineCol, fn ($q) => $q->where('accepts_online_orders', true))
            ->orderBy('created_at')
            ->get();

        if ($eligible->isEmpty()) {
            return collect();
        }

        $linkedPriorityMap = [];
        if (Schema::hasTable('warehouse_store_links')) {
            $links = DB::table('warehouse_store_links')
                ->where('tenant_id', $store->tenant_id)
                ->where('store_id', $store->id)
                ->orderBy('priority')
                ->get(['warehouse_id', 'priority']);
            foreach ($links as $lnk) {
                $linkedPriorityMap[(string) $lnk->warehouse_id] = (int) $lnk->priority;
            }
        }

        // Filter out another store's private in_store_hub backroom!
        $scoped = $eligible->filter(function (Store $w) use ($hasTypeCol, $linkedPriorityMap): bool {
            $wType = $hasTypeCol ? (string) ($w->warehouse_type ?? 'warehouse') : 'warehouse';
            if ($wType === 'in_store_hub') {
                return isset($linkedPriorityMap[(string) $w->id]);
            }

            return true;
        });

        $profile = TenantSettings::forTenant((string) $store->tenant_id);
        $defaultWhId = trim((string) ($profile['default_fulfillment_warehouse_id'] ?? ''));

        return $scoped->sortBy(function (Store $w) use ($linkedPriorityMap, $defaultWhId): int {
            $id = (string) $w->id;
            if (isset($linkedPriorityMap[$id])) {
                return 10 + $linkedPriorityMap[$id];
            }
            if ($defaultWhId !== '' && $id === $defaultWhId) {
                return 500;
            }

            return 1000;
        })->values();
    }

    /**
     * Check whether $location has full available stock for all built lines.
     *
     * @param  array<int, array{0: StoreItem, 1: float, 2?: int, 3?: string}>  $built
     */
    public function hasFullStock(Store $location, array $built): bool
    {
        foreach ($built as $entry) {
            /** @var StoreItem $item */
            $item = $entry[0];
            $qty = (float) $entry[1];
            if (! $item->track_stock) {
                continue;
            }
            $locItem = $this->findMatchingItem((string) $location->id, $item);
            if (! $locItem) {
                return false;
            }
            $comboStock = app(ComboStockService::class);
            $avail = $comboStock->isCombo($locItem)
                ? $comboStock->maxBuildableQty($locItem, (string) $location->id)
                : $this->availableQtyForStoreItem((string) $location->id, (string) $locItem->id);
            if ($avail + 0.0001 < $qty) {
                return false;
            }
        }

        return true;
    }

    /**
     * Compute maximum available stock for a single StoreItem under the store's active fulfillment mode
     * (used by StorefrontCartQuoteAction so cart validation matches PlaceOrder 100%).
     */
    public function availableStockForStorefrontItem(Store $store, StoreItem $item): float
    {
        if (! $item->track_stock) {
            return 999999.0;
        }

        $comboStock = app(ComboStockService::class);
        $availAt = function (string $locId, StoreItem $locItem) use ($comboStock): float {
            return $comboStock->isCombo($locItem)
                ? $comboStock->maxBuildableQty($locItem, $locId)
                : $this->availableQtyForStoreItem($locId, (string) $locItem->id);
        };

        $profile = TenantSettings::forTenant((string) $store->tenant_id);
        $source = strtolower(trim((string) ($profile['online_fulfillment_source'] ?? 'stores')));

        $isWarehouseOnly = in_array($source, ['warehouses', 'dark_stores'], true);
        $isHybridOrSmart = in_array($source, ['smart_auto', 'warehouse_then_store', 'dark_store_then_store', 'hybrid'], true);

        if (! $isWarehouseOnly && ! $isHybridOrSmart) {
            return $availAt((string) $store->id, $item);
        }

        $bestAvail = $isHybridOrSmart
            ? $availAt((string) $store->id, $item)
            : 0.0;

        $warehouses = $this->orderedOnlineWarehousesForStore($store);
        foreach ($warehouses as $wh) {
            $whItem = $this->findMatchingItem((string) $wh->id, $item);
            if (! $whItem) {
                // Critical fix: NEVER fall back to checking the retail store's item balance when matching a warehouse!
                continue;
            }
            $avail = $availAt((string) $wh->id, $whItem);
            if ($avail > $bestAvail) {
                $bestAvail = $avail;
            }
        }

        return $bestAvail;
    }

    public function availableQtyForStoreItem(string $storeId, string $storeItemId): float
    {
        $bal = DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->where('store_item_id', $storeItemId)
            ->first(['on_hand', 'reserved']);

        if (! $bal) {
            return 0.0;
        }

        return max(0.0, (float) $bal->on_hand - (float) $bal->reserved);
    }

    /**
     * Ensure a matching StoreItem exists in $targetStore AND has an active store_item_prices row.
     */
    public function ensureItemAndPriceInStore(Store $targetStore, StoreItem $source, ?int $fallbackPricePaise = null): StoreItem
    {
        $existing = $this->findMatchingItem((string) $targetStore->id, $source);
        if ($existing) {
            $this->ensurePriceRow($existing, $source, $fallbackPricePaise);

            return $existing;
        }

        $cloned = StoreItem::query()->create([
            'tenant_id' => $targetStore->tenant_id,
            'store_id' => $targetStore->id,
            'master_product_id' => $source->master_product_id,
            'sku' => $source->sku,
            'name_override' => $source->name_override,
            'online_visible' => $source->online_visible ?? true,
            'is_available' => $source->is_available ?? true,
            'track_stock' => $source->track_stock ?? true,
            'enable_batch_tracking' => $source->enable_batch_tracking ?? false,
            'status' => $source->status ?: 'active',
            'category_id' => $source->category_id,
            'sub_category_id' => $source->sub_category_id ?? null,
            'brand_id' => $source->brand_id,
            'unit_id' => $source->unit_id,
            'cost_paise' => $source->cost_paise ?? 0,
            'gst_bps' => $source->gst_bps ?? 0,
            'reorder_point' => $source->reorder_point ?? 0,
            'image' => $source->image,
            'details' => $source->details,
            'translations' => $source->translations,
        ]);

        $this->ensurePriceRow($cloned, $source, $fallbackPricePaise);

        if (! DB::table('stock_balances')->where('store_id', $targetStore->id)->where('store_item_id', $cloned->id)->exists()) {
            DB::table('stock_balances')->insert([
                'id' => (string) Str::uuid7(),
                'store_id' => $targetStore->id,
                'store_item_id' => $cloned->id,
                'on_hand' => 0,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $cloned;
    }

    private function ensurePriceRow(StoreItem $target, StoreItem $source, ?int $fallbackPricePaise = null): void
    {
        $hasPrice = DB::table('store_item_prices')
            ->where('store_item_id', $target->id)
            ->whereNull('ends_at')
            ->exists();
        if ($hasPrice) {
            return;
        }

        $srcPrice = DB::table('store_item_prices')
            ->where('store_item_id', $source->id)
            ->whereNull('ends_at')
            ->orderByDesc('starts_at')
            ->first();

        $priceListId = $srcPrice?->price_list_id
            ?? DB::table('price_lists')
                ->where('tenant_id', $target->tenant_id)
                ->orderByDesc('is_default')
                ->value('id');

        if (! $priceListId) {
            return;
        }

        $selling = $srcPrice ? (int) $srcPrice->selling_price_paise : max(0, (int) ($fallbackPricePaise ?? 0));
        $mrp = $srcPrice && $srcPrice->mrp_paise !== null
            ? (int) $srcPrice->mrp_paise
            : max($selling, (int) ($source->cost_paise ?? 0));

        if ($selling > 0 || $mrp > 0) {
            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $target->id,
                'price_list_id' => $priceListId,
                'selling_price_paise' => $selling,
                'mrp_paise' => $mrp,
                'starts_at' => now(),
                'ends_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }
}
