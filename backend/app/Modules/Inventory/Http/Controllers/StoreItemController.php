<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\AddStoreItems;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\OpeningStockService;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class StoreItemController
{
    public function __construct(private AddStoreItems $items, private PostStock $stock) {}

    public function index(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $syncCursor = now()->utc()->toIso8601ZuluString();

        $hasSortOrder = Schema::hasColumn('store_items', 'sort_order');
        $query = StoreItem::query()
            ->leftJoin('stock_balances as sb', function ($join) use ($model): void {
                $join->on('sb.store_item_id', '=', 'store_items.id')
                    ->where('sb.store_id', '=', $model->id);
            })
            ->where('store_items.store_id', $model->id)
            ->select('store_items.*');

        $q = trim((string) ($request->query('search', '') ?: $request->query('q', '')));
        if ($q !== '') {
            $like = '%'.mb_strtolower($q).'%';
            $query->where(function ($sub) use ($like): void {
                $sub->whereRaw('LOWER(store_items.sku) LIKE ?', [$like])
                    ->orWhereRaw("LOWER(COALESCE(store_items.name_override, '')) LIKE ?", [$like])
                    ->orWhereExists(function ($bcSub) use ($like): void {
                        $bcSub->select(DB::raw(1))
                            ->from('store_item_barcodes as sib')
                            ->whereColumn('sib.store_item_id', 'store_items.id')
                            ->whereRaw('LOWER(sib.value_normalised) LIKE ?', [$like]);
                    });
            });
        }

        $categoryId = trim((string) $request->query('category_id', ''));
        if ($categoryId !== '' && Str::isUuid($categoryId)) {
            $query->where('store_items.category_id', $categoryId);
        }

        if (strtolower(trim((string) $request->query('channel', ''))) === 'pos' || $request->boolean('available_only')) {
            $query->where(function ($sub): void {
                $sub->whereNull('store_items.category_id')
                    ->orWhereNotExists(function ($catSub): void {
                        $catSub->select(DB::raw(1))
                            ->from('tenant_categories as tc_chk')
                            ->whereColumn('tc_chk.id', 'store_items.category_id')
                            ->where('tc_chk.status', 'inactive');
                    });
            })->where(function ($sub): void {
                $sub->whereNull('store_items.sub_category_id')
                    ->orWhereNotExists(function ($subCatSub): void {
                        $subCatSub->select(DB::raw(1))
                            ->from('tenant_categories as tsc_chk')
                            ->whereColumn('tsc_chk.id', 'store_items.sub_category_id')
                            ->where('tsc_chk.status', 'inactive');
                    });
            })->where(function ($sub): void {
                $sub->whereNull('store_items.brand_id')
                    ->orWhereNotExists(function ($brandSub): void {
                        $brandSub->select(DB::raw(1))
                            ->from('tenant_brands as tb_chk')
                            ->whereColumn('tb_chk.id', 'store_items.brand_id')
                            ->where('tb_chk.status', 'inactive');
                    });
            });
        }

        $updatedSinceRaw = trim((string) $request->query('updated_since', ''));
        $updatedSince = null;
        if ($updatedSinceRaw !== '') {
            // Preserve unencoded '+' timezone offsets that query-string decoding turned into a space.
            $normalizedSince = preg_replace('/T(\d{2}:\d{2}:\d{2}(?:\.\d+)?) (\d{2}:\d{2})$/', 'T$1+$2', $updatedSinceRaw) ?? $updatedSinceRaw;
            try {
                $updatedSince = Carbon::parse($normalizedSince)->utc();
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid updated_since timestamp.', 422);
            }

            $query->where(function ($sub) use ($updatedSince, $model): void {
                $sub->where('store_items.updated_at', '>=', $updatedSince)
                    ->orWhereExists(function ($priceSub) use ($updatedSince): void {
                        $priceSub->select(DB::raw(1))
                            ->from('store_item_prices')
                            ->whereColumn('store_item_prices.store_item_id', 'store_items.id')
                            ->where(function ($p) use ($updatedSince): void {
                                $p->where('store_item_prices.updated_at', '>=', $updatedSince)
                                    ->orWhere('store_item_prices.starts_at', '>=', $updatedSince);
                            });
                    })
                    ->orWhereExists(function ($balSub) use ($updatedSince, $model): void {
                        $balSub->select(DB::raw(1))
                            ->from('stock_balances')
                            ->whereColumn('stock_balances.store_item_id', 'store_items.id')
                            ->where('stock_balances.store_id', $model->id)
                            ->where('stock_balances.updated_at', '>=', $updatedSince);
                    });
            });
        }

        // Portable SQL expressions (SQLite + PostgreSQL 18) for stock status, full-catalog summary, and sorting
        $isPgsql = DB::getDriverName() === 'pgsql';
        $trackedCond = $isPgsql ? 'COALESCE(store_items.track_stock, true) IS TRUE' : 'COALESCE(store_items.track_stock, 1) != 0';
        $untrackedCond = $isPgsql ? 'store_items.track_stock IS FALSE' : 'store_items.track_stock = 0';
        $onHandExpr = 'COALESCE(sb.on_hand, 0)';
        $availExpr = 'CASE WHEN (COALESCE(sb.on_hand, 0) - COALESCE(sb.reserved, 0)) > 0 THEN (COALESCE(sb.on_hand, 0) - COALESCE(sb.reserved, 0)) ELSE 0 END';
        $reorderExpr = 'COALESCE(store_items.reorder_point, 0)';
        $valueExpr = 'CASE WHEN COALESCE(sb.on_hand, 0) > 0 THEN (COALESCE(sb.on_hand, 0) * COALESCE(store_items.cost_paise, 0)) ELSE 0 END';

        $negativeCond = "({$trackedCond}) AND ({$onHandExpr}) < 0";
        $outCond = "({$trackedCond}) AND ({$availExpr}) <= 0";
        $lowCond = "({$trackedCond}) AND ({$availExpr}) > 0 AND ({$reorderExpr}) > 0 AND ({$availExpr}) <= ({$reorderExpr})";
        $inStockCond = "({$untrackedCond}) OR (({$availExpr}) > 0 AND (({$reorderExpr}) <= 0 OR ({$availExpr}) > ({$reorderExpr})))";

        $summaryRow = (clone $query)
            ->toBase()
            ->reorder()
            ->select([DB::raw("
                COUNT(store_items.id) as total_items,
                COALESCE(SUM({$onHandExpr}), 0) as total_units,
                COALESCE(SUM(CASE WHEN {$inStockCond} THEN 1 ELSE 0 END), 0) as in_stock,
                COALESCE(SUM(CASE WHEN {$lowCond} THEN 1 ELSE 0 END), 0) as low_stock,
                COALESCE(SUM(CASE WHEN {$outCond} THEN 1 ELSE 0 END), 0) as out_of_stock,
                COALESCE(SUM(CASE WHEN {$negativeCond} THEN 1 ELSE 0 END), 0) as negative_count,
                COALESCE(SUM({$valueExpr}), 0) as total_value_paise
            ")])
            ->first();

        $summary = [
            'total_items' => (int) ($summaryRow->total_items ?? 0),
            'total_units' => round((float) ($summaryRow->total_units ?? 0), 3),
            'in_stock' => (int) ($summaryRow->in_stock ?? 0),
            'low_stock' => (int) ($summaryRow->low_stock ?? 0),
            'out_of_stock' => (int) ($summaryRow->out_of_stock ?? 0),
            'negative_count' => (int) ($summaryRow->negative_count ?? 0),
            'total_value_paise' => (int) round((float) ($summaryRow->total_value_paise ?? 0)),
        ];

        $statusFilter = strtolower(trim((string) $request->query('status', '')));
        if ($statusFilter === 'in_stock') {
            $query->whereRaw("({$inStockCond})");
        } elseif ($statusFilter === 'low' || $statusFilter === 'low_stock') {
            $query->whereRaw("({$lowCond})");
        } elseif ($statusFilter === 'out' || $statusFilter === 'out_of_stock') {
            $query->whereRaw("({$outCond})");
        } elseif ($statusFilter === 'negative') {
            $query->whereRaw("({$negativeCond})");
        }

        $sortParam = strtolower(trim((string) $request->query('sort', '')));
        if ($sortParam === 'name') {
            $query->orderByRaw('COALESCE(store_items.name_override, store_items.sku) ASC')->orderBy('store_items.sku');
        } elseif ($sortParam === 'on_hand_asc') {
            $query->orderByRaw("{$onHandExpr} ASC")->orderByRaw('COALESCE(store_items.name_override, store_items.sku) ASC');
        } elseif ($sortParam === 'on_hand_desc') {
            $query->orderByRaw("{$onHandExpr} DESC")->orderByRaw('COALESCE(store_items.name_override, store_items.sku) ASC');
        } elseif ($sortParam === 'value_desc') {
            $query->orderByRaw("({$valueExpr}) DESC")->orderByRaw('COALESCE(store_items.name_override, store_items.sku) ASC');
        } else {
            if ($hasSortOrder) {
                $query->orderBy('store_items.sort_order');
            }
            $query->orderByRaw('COALESCE(store_items.name_override, store_items.sku) ASC')->orderBy('store_items.sku');
        }

        $isPaginated = $request->has('page') || $request->has('per_page') || $updatedSince !== null;
        if ($isPaginated) {
            $perPage = max(1, min(200, (int) $request->query('per_page', 100)));
            $page = max(1, (int) $request->query('page', 1));
            $total = (clone $query)->toBase()->reorder()->getCountForPagination();
            $rows = $query->forPage($page, $perPage)->get();
        } else {
            $total = (clone $query)->toBase()->reorder()->getCountForPagination();
            $rows = $query->limit(1000)->get();
            $page = 1;
            $perPage = max(1, min(200, $total));
        }

        $mastersById = Product::query()
            ->whereIn('id', $rows->pluck('master_product_id')->filter())
            ->get(['id', 'name', 'tax_class_id'])
            ->keyBy('id');
        $taxClassIds = $mastersById->pluck('tax_class_id')->filter()->unique()->values()->all();
        $taxClassTable = DB::getDriverName() === 'pgsql' ? 'catalog.tax_classes' : 'catalog_tax_classes';
        $taxClassesById = ($taxClassIds !== [] && Schema::hasTable($taxClassTable))
            ? DB::table($taxClassTable)->whereIn('id', $taxClassIds)->get(['id', 'hsn', 'gst_bps', 'cess_bps'])->keyBy('id')
            : collect();
        $taxCalculator = app(OrderTaxCalculator::class);
        $storeSettingsArr = is_array($model->settings) ? $model->settings : [];
        $isCompositionDealer = (bool) ($model->is_composition_dealer ?? false)
            || (bool) ($storeSettingsArr['tenant']['isCompositionDealer'] ?? false);

        $categories = DB::table('tenant_categories')->where('tenant_id', $model->tenant_id)->pluck('name', 'id');
        $brands = DB::table('tenant_brands')->where('tenant_id', $model->tenant_id)->pluck('name', 'id');
        $units = DB::table('tenant_units')->where('tenant_id', $model->tenant_id)->get(['id', 'name', 'short_name'])->keyBy('id');
        $suppliersById = DB::table('suppliers')
            ->where('tenant_id', $model->tenant_id)
            ->whereNull('deleted_at')
            ->pluck('name', 'id');
        $itemIds = $rows->pluck('id')->all();
        $mappedSuppliersByItem = empty($itemIds) ? collect() : DB::table('supplier_products')
            ->where('tenant_id', $model->tenant_id)
            ->whereIn('store_item_id', $itemIds)
            ->orderByDesc('is_preferred')
            ->orderBy('created_at')
            ->get(['store_item_id', 'supplier_id'])
            ->groupBy('store_item_id')
            ->map(fn ($g) => (string) $g->first()->supplier_id);
        $inTransit = $this->inTransitByItem($model->id, $rows);
        $balancesByItem = DB::table('stock_balances')
            ->where('store_id', $model->id)
            ->whereIn('store_item_id', $itemIds)
            ->get(['store_item_id', 'on_hand', 'reserved'])
            ->keyBy('store_item_id');
        $pricesByItem = ActiveItemPrice::forItems($itemIds);

        $mapped = $rows->map(function (StoreItem $item) use ($model, $mastersById, $taxClassesById, $taxCalculator, $isCompositionDealer, $categories, $brands, $units, $suppliersById, $mappedSuppliersByItem, $inTransit, $balancesByItem, $pricesByItem) {
            $master = $item->master_product_id ? $mastersById->get((string) $item->master_product_id) : null;
            $taxClass = ($master && $master->tax_class_id) ? $taxClassesById->get((string) $master->tax_class_id) : null;
            $resolvedTax = $taxCalculator->resolveLineRates($model, $item, $taxClass, $isCompositionDealer);
            $price = $pricesByItem[(string) $item->id] ?? null;
            $balRow = $balancesByItem[$item->id] ?? null;
            $rawOnHand = $balRow !== null ? (float) $balRow->on_hand : 0.0;
            $reservedQty = $balRow !== null ? (float) ($balRow->reserved ?? 0.0) : 0.0;
            $availableQty = max(0.0, $rawOnHand - $reservedQty);
            $trackStock = (bool) $item->track_stock;
            $reorderLevel = (float) ($item->reorder_point ?? 0);
            $stockStatus = $this->computeStockStatus($trackStock, $availableQty, $reorderLevel);
            $details = is_array($item->details) ? $item->details : [];
            $unitRow = $item->unit_id ? ($units[$item->unit_id] ?? null) : null;
            $prefSupplierId = ! empty($details['preferred_supplier_id'])
                ? (string) $details['preferred_supplier_id']
                : ($mappedSuppliersByItem[$item->id] ?? null);
            $prefSupplierName = $prefSupplierId ? ($suppliersById[$prefSupplierId] ?? null) : null;
            $costPaise = (int) ($item->cost_paise ?? 0);

            return [
                'id' => $item->id,
                'sku' => $item->sku,
                'name' => $item->name_override ?: ($master->name ?? $item->sku),
                'master_product_id' => $item->master_product_id,
                'mrp_paise' => $price ? (int) $price->mrp_paise : null,
                'selling_price_paise' => $price ? (int) $price->selling_price_paise : null,
                'cost_paise' => $costPaise,
                'stock_value_paise' => (int) round(max(0.0, $rawOnHand) * $costPaise),
                'preferred_supplier_id' => $prefSupplierId,
                'preferred_supplier_name' => $prefSupplierName,
                'notes' => isset($details['notes']) ? (string) $details['notes'] : '',
                'wholesale_paise' => isset($details['wholesale_paise']) ? (int) $details['wholesale_paise'] : 0,
                'min_price_paise' => isset($details['min_price_paise']) ? (int) $details['min_price_paise'] : 0,
                'gst_bps' => (int) ($item->gst_bps ?? 0),
                'cess_bps' => (int) ($item->cess_bps ?? ($taxClass->cess_bps ?? 0)),
                'effective_gst_bps' => (int) $resolvedTax['gst_bps'],
                'effective_cess_bps' => (int) $resolvedTax['cess_bps'],
                'hsn_code' => ($taxClass && ! empty($taxClass->hsn)) ? (string) $taxClass->hsn : ($item->hsn_code ?? null),
                'category_id' => $item->category_id,
                'sub_category_id' => $item->sub_category_id ?? ($details['sub_category_id'] ?? null),
                'brand_id' => $item->brand_id,
                'unit_id' => $item->unit_id,
                'category' => $item->category_id ? ($categories[$item->category_id] ?? null) : null,
                'sub_category' => ($item->sub_category_id ?? ($details['sub_category_id'] ?? null)) ? ($categories[$item->sub_category_id ?? $details['sub_category_id']] ?? null) : null,
                'brand' => $item->brand_id ? ($brands[$item->brand_id] ?? null) : null,
                'unit' => $unitRow?->name,
                'unit_short' => $unitRow?->short_name,
                'on_hand' => $balRow === null ? '0.000' : (string) $rawOnHand,
                'reserved' => $balRow === null ? '0.000' : (string) $reservedQty,
                'available' => $balRow === null ? '0.000' : (string) $availableQty,
                'stock_status' => $stockStatus,
                'in_transit_qty' => (string) ($inTransit[$item->id] ?? 0),
                'reorder_point' => (string) $item->reorder_point,
                'online_visible' => (bool) $item->online_visible,
                'is_available' => (bool) ($item->is_available ?? true),
                'is_returnable' => (bool) ($item->is_returnable ?? true),
                'return_window_days' => $item->return_window_days !== null ? (int) $item->return_window_days : null,
                'kiosk_visible' => ($details['kiosk_visible'] ?? true) !== false,
                'is_popular' => ! empty($details['is_popular']) || ! empty($details['featured']),
                'sort_order' => (int) ($item->sort_order ?? 0),
                'fashion_enabled' => ! empty($details['fashion_enabled']) || ! empty($details['is_fashion_item']),
                'track_stock' => $trackStock,
                'sold_by' => strtolower(trim((string) ($details['sold_by'] ?? ''))) === 'weight'
                    || in_array(strtolower(trim((string) ($details['product_type'] ?? $details['type'] ?? ''))), ['weighted', 'loose', 'weight'], true)
                    ? 'weight'
                    : 'unit',
                'status' => (string) ($item->status ?: 'active'),
                'image' => $item->image ?: ($item->image_url ?: ($details['image'] ?? null)),
                'image_url' => $item->image_url ?: ($item->image ?: ($details['image'] ?? null)),
                'variant_group_id' => $details['variant_group_id'] ?? null,
                'variant_label' => $details['variant_label'] ?? null,
                'variant_parent_name' => $details['variant_parent_name'] ?? null,
                'translations' => is_array($item->translations)
                    ? $item->translations
                    : (is_array($details['translations'] ?? null) ? $details['translations'] : []),
                'details' => $details,
            ];
        });

        if ($isPaginated) {
            $deletedIds = [];
            if ($updatedSince !== null && Schema::hasColumn('store_items', 'deleted_at')) {
                $deletedIds = StoreItem::onlyTrashed()
                    ->where('tenant_id', $model->tenant_id)
                    ->where('store_id', $model->id)
                    ->where('deleted_at', '>=', $updatedSince)
                    ->pluck('id')
                    ->map(fn ($id) => (string) $id)
                    ->values()
                    ->all();
            }
            $lastPage = max(1, (int) ceil($total / $perPage));
            $itemsList = $mapped->values();
            $resp = ApiResponse::ok($itemsList, 200, [
                'current_page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => $lastPage,
                'pagination' => [
                    'page' => $page,
                    'per_page' => $perPage,
                    'total' => $total,
                    'last_page' => $lastPage,
                    'next_cursor' => null,
                ],
                'sync_cursor' => $syncCursor,
                'has_more' => ($page * $perPage) < $total,
                'delta' => $updatedSince !== null,
                'deleted_ids' => $deletedIds,
                'summary' => $summary,
            ]);
            $payload = $resp->getData(true);
            $payload['items'] = $payload['data'];
            if ($updatedSince !== null) {
                $payload['meta']['updated_since'] = $updatedSince->toIso8601String();
            }

            return response()->json($payload, $resp->getStatusCode())
                ->header('X-Request-Id', (string) ($payload['meta']['request_id'] ?? ''));
        }

        return ApiResponse::ok($mapped->values(), 200, [
            'sync_cursor' => $syncCursor,
            'total' => $total,
            'delta' => false,
            'deleted_ids' => [],
            'summary' => $summary,
        ]);
    }

    private function computeStockStatus(bool $trackStock, float $availableQty, float $reorderLevel): string
    {
        if (! $trackStock) {
            return 'in_stock';
        }
        if ($availableQty <= 0.0) {
            return 'out_of_stock';
        }
        if ($reorderLevel > 0.0 && $availableQty <= $reorderLevel) {
            return 'low_stock';
        }

        return 'in_stock';
    }

    public function fromCatalog(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'margin_bps' => ['required', 'integer', 'min:0', 'max:9000'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.master_product_id' => ['required', 'uuid'],
            'items.*.mrp_paise' => ['nullable', 'integer', 'min:1'],
            'items.*.opening_qty' => ['nullable', 'numeric', 'min:0'],
        ]);

        return ApiResponse::ok($this->items->fromCatalog($model, $data['items'], (int) $data['margin_bps']));
    }

    public function bulkFromCatalog(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'master_product_ids' => ['required', 'array', 'min:1'],
            'master_product_ids.*' => ['required', 'uuid'],
            'margin_bps' => ['nullable', 'integer', 'min:0', 'max:9000'],
            'opening_qty' => ['nullable', 'numeric', 'min:0'],
            'mrp_paise' => ['nullable', 'integer', 'min:1'],
        ]);

        $marginBps = (int) ($data['margin_bps'] ?? 0);
        $openingQty = (float) ($data['opening_qty'] ?? 0);
        $mrpPaise = isset($data['mrp_paise']) ? (int) $data['mrp_paise'] : null;
        $items = array_map(fn ($id) => array_filter([
            'master_product_id' => $id,
            'opening_qty' => $openingQty,
            'mrp_paise' => $mrpPaise,
        ], fn ($v) => $v !== null), $data['master_product_ids']);

        $result = $this->items->fromCatalog($model, $items, $marginBps);

        return ApiResponse::ok([
            'added' => count($result['added']),
            'items' => $result['added'],
            'skipped' => $result['skipped'],
        ]);
    }

    public function getSubscription(Request $request, string $item): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $sub = DB::table('catalog_subscriptions')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $item)
            ->first();

        if (! $sub) {
            return ApiResponse::error('subscription.not_found', 'No global catalog subscription for this item.', 404);
        }

        $sub->auto_update_price = (bool) $sub->auto_update_price;
        $sub->auto_update_name = (bool) $sub->auto_update_name;
        $sub->auto_update_description = (bool) $sub->auto_update_description;
        $sub->auto_update_tax = (bool) $sub->auto_update_tax;

        return ApiResponse::ok($sub);
    }

    public function updateSubscription(Request $request, string $item): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'auto_update_price' => ['nullable', 'boolean'],
            'auto_update_name' => ['nullable', 'boolean'],
            'auto_update_description' => ['nullable', 'boolean'],
            'auto_update_tax' => ['nullable', 'boolean'],
        ]);

        $existing = DB::table('catalog_subscriptions')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $item)
            ->first();

        if (! $existing) {
            return ApiResponse::error('subscription.not_found', 'No global catalog subscription for this item.', 404);
        }

        $update = array_filter($data, fn ($v) => $v !== null);
        $update['updated_at'] = now();

        DB::table('catalog_subscriptions')
            ->where('id', $existing->id)
            ->update($update);

        $fresh = DB::table('catalog_subscriptions')->where('id', $existing->id)->first();
        $fresh->auto_update_price = (bool) $fresh->auto_update_price;
        $fresh->auto_update_name = (bool) $fresh->auto_update_name;
        $fresh->auto_update_description = (bool) $fresh->auto_update_description;
        $fresh->auto_update_tax = (bool) $fresh->auto_update_tax;

        return ApiResponse::ok($fresh);
    }

    public function lookup(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $code = (string) $request->query('code', '');
        $found = $this->items->lookup($model, $code);
        if (! $found) {
            return ApiResponse::error('resource.not_found', 'No store item uses that code.', 404);
        }

        return ApiResponse::ok($found);
    }

    public function adjust(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'store_item_id' => ['required', 'uuid'],
            'batch_id' => ['nullable', 'uuid'],
            'qty_delta' => ['required_without:counted_qty', 'nullable', 'numeric'],
            'counted_qty' => ['nullable', 'numeric', 'min:0'],
            'adjustment_type' => ['nullable', 'in:waste,count,receive,manual'],
            'reason_code' => ['nullable', 'in:damaged,expired,lost,theft,found,count_correction,internal_use,manual_receive,other'],
            'unit_cost_paise' => ['nullable', 'integer', 'min:0'],
            'notes' => ['nullable', 'string', 'max:500'],
            'reorder_point' => ['nullable', 'numeric', 'min:0', 'max:999999'],
            'reason' => ['required', 'string', 'max:240'],
        ]);

        $item = StoreItem::query()->where('store_id', $model->id)->find($data['store_item_id']);
        if (! $item) {
            return ApiResponse::error('resource.not_found', 'That item is not in this store.', 404);
        }

        $beforeQty = (float) (DB::table('stock_balances')->where('store_item_id', $item->id)->where('store_id', $model->id)->value('on_hand') ?? 0);

        $type = (string) ($data['adjustment_type'] ?? 'manual');
        $hasCountedQty = array_key_exists('counted_qty', $data) && $data['counted_qty'] !== null;
        $delta = ($type === 'count' && $hasCountedQty)
            ? ((float) $data['counted_qty'] - $beforeQty)
            : (float) ($data['qty_delta'] ?? 0);
        $hasReorderUpdate = array_key_exists('reorder_point', $data) && $data['reorder_point'] !== null;

        if (abs($delta) < 0.0001 && ! $hasReorderUpdate) {
            return ApiResponse::error('validation.failed', 'Provide a non-zero quantity change or updated reorder level.', 422);
        }

        // B7 / INV-06 Governance: ANY positive stock adjustment (receive, count, manual) requires `inventory.manual_receive`
        if ($delta > 0.0001) {
            $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id);
            $canReceive = app(PermissionResolver::class)->hasAny(
                (string) $request->user()->id,
                $tenantId,
                ['inventory.manual_receive'],
                (string) $model->id,
                (bool) $request->session()->get('impersonator_id'),
            );
            if (! $canReceive) {
                return ApiResponse::error(
                    'permission.denied',
                    'Positive stock adjustments require Owner/Manager approval (inventory.manual_receive). Use a verified GRN or transfer instead.',
                    403
                );
            }
        }

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $reasonCode = $data['reason_code'] ?? match ($type) {
            'waste' => 'damaged',
            'count' => 'count_correction',
            'receive' => 'manual_receive',
            default => 'other',
        };
        $unitCostPaise = isset($data['unit_cost_paise']) ? (int) $data['unit_cost_paise'] : ($item->cost_paise ? (int) $item->cost_paise : null);
        $notes = isset($data['notes']) ? trim((string) $data['notes']) : trim((string) $data['reason']);

        $batchId = ! empty($data['batch_id']) ? (string) $data['batch_id'] : null;

        try {
            $delta = DB::transaction(function () use ($model, $item, $delta, $data, $type, $hasCountedQty, $hasReorderUpdate, $unitCostPaise, $actorId, $reasonCode, $notes, $batchId): float {
                if (abs($delta) >= 0.0001 || ($type === 'count' && $hasCountedQty)) {
                    $ledgerReason = substr(($type !== 'manual' ? "[{$type}] " : '').trim($data['reason']), 0, 120);
                    if ($type === 'count' && $hasCountedQty) {
                        $delta = $this->stock->setExactQty(
                            item: $item,
                            targetOnHand: (float) $data['counted_qty'],
                            reason: $ledgerReason,
                            unitCostPaise: $unitCostPaise,
                            referenceType: 'adjustment',
                            referenceId: null,
                            actorId: $actorId,
                            warehouseHubId: null,
                            reasonCode: $reasonCode,
                            notes: $notes,
                        );
                    } else {
                        $this->stock->post(
                            item: $item,
                            qtyDelta: $delta,
                            reason: $ledgerReason,
                            unitCostPaise: $unitCostPaise,
                            allowNegative: false,
                            referenceType: $batchId ? 'batch_write_off' : 'adjustment',
                            referenceId: $batchId,
                            actorId: $actorId,
                            warehouseHubId: null,
                            reasonCode: $reasonCode,
                            notes: $notes,
                        );
                    }

                    // Atomically deduct from the specific batch when writing off expired/damaged batch stock
                    if ($batchId && $delta < 0 && Schema::hasTable('stock_batches')) {
                        $batch = DB::table('stock_batches')
                            ->where('id', $batchId)
                            ->where('tenant_id', $model->tenant_id)
                            ->where('store_item_id', $item->id)
                            ->lockForUpdate()
                            ->first();
                        if ($batch) {
                            $newRemaining = max(0.0, (float) $batch->qty_remaining + $delta);
                            $batchUpdate = [
                                'qty_remaining' => $newRemaining,
                                'updated_at' => now(),
                            ];
                            if ($newRemaining <= 0.0001) {
                                $batchUpdate['status'] = $reasonCode === 'expired' ? 'expired' : 'depleted';
                            }
                            DB::table('stock_batches')->where('id', $batch->id)->update($batchUpdate);
                        }
                    }

                    // Track damaged/expired condition bucket if writing off from sellable stock
                    if ($delta < 0 && in_array($reasonCode, ['damaged', 'expired'], true) && Schema::hasTable('stock_condition_buckets')) {
                        DB::table('stock_condition_buckets')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $model->tenant_id,
                            'store_id' => $model->id,
                            'store_item_id' => $item->id,
                            'condition' => $reasonCode,
                            'qty' => abs($delta),
                            'reason' => $notes ?: trim($data['reason']),
                            'reference_type' => $batchId ? 'batch_write_off' : 'stock_adjustment',
                            'reference_id' => $batchId,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }
                if ($hasReorderUpdate) {
                    $item->reorder_point = $data['reorder_point'];
                    $item->save();
                }

                return (float) $delta;
            });
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'conflict.insufficient_stock') {
                return ApiResponse::error(
                    'conflict.insufficient_stock',
                    'This adjustment would push stock below zero, which is blocked by the store negative-stock policy.',
                    409
                );
            }
            throw $e;
        }

        $onHand = (float) (DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand') ?? 0);

        if (Schema::hasTable('audit_logs')) {
            AuditLog::write(
                (string) $model->tenant_id,
                $request->user()?->id ? (string) $request->user()->id : null,
                'inventory.stock_adjusted',
                (string) $item->id,
                [
                    'store_id' => (string) $model->id,
                    'adjustment_type' => $type,
                    'before_qty' => $beforeQty,
                    'qty_delta' => $delta,
                    'after_qty' => $onHand,
                    'reorder_point' => $hasReorderUpdate ? (float) $data['reorder_point'] : null,
                    'reason' => trim($data['reason']),
                ]
            );
        }

        return ApiResponse::ok([
            'store_item_id' => $item->id,
            'on_hand' => (string) $onHand,
            'reorder_point' => (string) $item->reorder_point,
        ]);
    }

    public function reorder(Request $request, string $store, string $item): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'reorder_point' => ['required', 'numeric', 'min:0', 'max:999999'],
        ]);
        $row = StoreItem::query()->where('store_id', $model->id)->find($item);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'That item is not in this store.', 404);
        }
        $row->reorder_point = $data['reorder_point'];
        $row->save();

        return ApiResponse::ok(['id' => $row->id, 'reorder_point' => (string) $row->reorder_point]);
    }

    public function quickKeys(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $rows = DB::table('pos_quick_keys')
            ->where('store_id', $model->id)
            ->orderBy('position')
            ->get(['store_item_id', 'position'])
            ->map(fn ($row) => [
                'store_item_id' => $row->store_item_id,
                'position' => (int) $row->position,
            ]);

        return ApiResponse::ok($rows);
    }

    public function saveQuickKeys(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'keys' => ['present', 'array', 'max:12'],
            'keys.*.store_item_id' => ['required', 'uuid'],
            'keys.*.position' => ['required', 'integer', 'min:1', 'max:12'],
        ]);
        $positions = [];
        $items = [];
        foreach ($data['keys'] as $key) {
            if (isset($positions[$key['position']]) || isset($items[$key['store_item_id']])) {
                return ApiResponse::error('validation.failed', 'Each position and item can appear once.', 422);
            }
            $positions[$key['position']] = true;
            $items[$key['store_item_id']] = true;
            $owns = StoreItem::query()->where('store_id', $model->id)->where('id', $key['store_item_id'])->exists();
            if (! $owns) {
                return ApiResponse::error('resource.not_found', 'That item is not in this store.', 404);
            }
        }
        DB::transaction(function () use ($model, $data) {
            DB::table('pos_quick_keys')->where('store_id', $model->id)->delete();
            foreach ($data['keys'] as $key) {
                DB::table('pos_quick_keys')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $model->tenant_id,
                    'store_id' => $model->id,
                    'store_item_id' => $key['store_item_id'],
                    'position' => (int) $key['position'],
                    'created_at' => now(),
                ]);
            }
        });

        return ApiResponse::ok(['count' => count($data['keys'])]);
    }

    /**
     * @param  Collection<int, StoreItem>  $rows
     * @return array<string, float>
     */
    private function inTransitByItem(string $storeId, $rows): array
    {
        $totals = [];
        $lines = DB::table('stock_transfer_lines')
            ->join('stock_transfers', 'stock_transfers.id', '=', 'stock_transfer_lines.transfer_id')
            ->whereIn('stock_transfers.status', ['in_transit', 'partially_received'])
            ->where(function ($query) use ($storeId) {
                $query->where('stock_transfers.from_store_id', $storeId)
                    ->orWhere('stock_transfers.to_store_id', $storeId);
            })
            ->groupBy([
                'stock_transfers.from_store_id',
                'stock_transfers.to_store_id',
                'stock_transfer_lines.store_item_id',
            ])
            ->select([
                'stock_transfers.from_store_id',
                'stock_transfers.to_store_id',
                'stock_transfer_lines.store_item_id',
                DB::raw('SUM(CASE WHEN (stock_transfer_lines.qty - COALESCE(stock_transfer_lines.received_qty, 0)) > 0 THEN (stock_transfer_lines.qty - COALESCE(stock_transfer_lines.received_qty, 0)) ELSE 0 END) as remaining_qty'),
            ])
            ->get();
        $byId = $rows->keyBy('id');
        foreach ($lines as $line) {
            $remaining = (float) ($line->remaining_qty ?? 0);
            if ($remaining <= 0.0) {
                continue;
            }
            $source = $byId->get($line->store_item_id);
            if ((string) $line->from_store_id === $storeId) {
                $totals[$line->store_item_id] = ($totals[$line->store_item_id] ?? 0) + $remaining;

                continue;
            }
            if (! $source) {
                $source = StoreItem::query()->find($line->store_item_id);
            }
            if (! $source) {
                continue;
            }
            $destination = $rows->first(function (StoreItem $item) use ($source) {
                if ($source->master_product_id && $item->master_product_id === $source->master_product_id) {
                    return true;
                }

                return $item->sku === $source->sku;
            });
            if ($destination) {
                $totals[$destination->id] = ($totals[$destination->id] ?? 0) + $remaining;
            }
        }

        return $totals;
    }

    public function togglePopular(Request $request, string $store, string $item): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'is_popular' => ['nullable', 'boolean'],
        ]);
        $row = StoreItem::query()->where('store_id', $model->id)->where('id', $item)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Item not found in this store.', 404);
        }

        $details = is_array($row->details) ? $row->details : [];
        $current = ! empty($details['is_popular']) || ! empty($details['featured']);
        $next = array_key_exists('is_popular', $data) && $data['is_popular'] !== null
            ? (bool) $data['is_popular']
            : ! $current;

        $details['is_popular'] = $next;
        $details['featured'] = $next;
        $row->details = $details;
        $row->save();

        return ApiResponse::ok([
            'id' => $row->id,
            'is_popular' => $next,
        ]);
    }

    public function syncPopularItems(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'item_ids' => ['present', 'array'],
            'item_ids.*' => ['string', 'uuid'],
        ]);
        $popularSet = array_fill_keys(array_map('strval', $data['item_ids']), true);

        $rows = StoreItem::query()->where('store_id', $model->id)->get();
        $updatedCount = 0;
        DB::transaction(function () use ($rows, $popularSet, &$updatedCount): void {
            foreach ($rows as $row) {
                $details = is_array($row->details) ? $row->details : [];
                $shouldBePopular = isset($popularSet[(string) $row->id]);
                $wasPopular = ! empty($details['is_popular']) || ! empty($details['featured']);
                if ($shouldBePopular !== $wasPopular || ($details['is_popular'] ?? null) !== $shouldBePopular) {
                    $details['is_popular'] = $shouldBePopular;
                    $details['featured'] = $shouldBePopular;
                    $row->details = $details;
                    $row->save();
                    $updatedCount++;
                }
            }
        });

        return ApiResponse::ok([
            'item_ids' => array_keys($popularSet),
            'popular_count' => count($popularSet),
            'updated' => $updatedCount,
        ]);
    }

    public function movements(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $result = $this->queryMovements((string) $model->tenant_id, (string) $model->id, $request);
        if ($result instanceof JsonResponse) {
            return $result;
        }

        if ($request->boolean('include_meta') || $request->has('page')) {
            return ApiResponse::ok($result);
        }

        return ApiResponse::ok($result['items']);
    }

    /**
     * GET /api/v1/inventory/movements
     * Tenant-wide immutable stock movements ledger across all Warehouses & Retail Stores.
     */
    public function allMovements(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);

        $rawStoreId = trim((string) $request->query('store_id', ''));
        $storeId = ($rawStoreId !== '' && strtolower($rawStoreId) !== 'all') ? $rawStoreId : null;
        if ($storeId !== null) {
            if ($denied = $resolver->assertStoreAllowed($request, $storeId, $tenantId)) {
                return $denied;
            }
            $owns = Store::query()->where('tenant_id', $tenantId)->where('id', $storeId)->exists();
            if (! $owns) {
                return ApiResponse::error('resource.not_found', 'Location not found.', 404);
            }
        }

        $result = $this->queryMovements($tenantId, $storeId, $request, $assignedStoreIds);
        if ($result instanceof JsonResponse) {
            return $result;
        }

        return ApiResponse::ok($result);
    }

    /**
     * GET /api/v1/stores/{store}/items/{item}/activity
     * Real-time item activity summary + cross-location stock breakdown (for Warehouse Inventory Activity Modal).
     */
    public function itemActivity(Request $request, string $store, string $item): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $row = StoreItem::query()->where('store_id', $model->id)->where('id', $item)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Item not found in this location.', 404);
        }

        $details = is_array($row->details) ? $row->details : [];
        $masterName = $row->master_product_id
            ? Product::query()->where('id', $row->master_product_id)->value('name')
            : null;
        $unitRow = $row->unit_id
            ? DB::table('tenant_units')->where('id', $row->unit_id)->first(['name', 'short_name'])
            : null;

        $bal = DB::table('stock_balances')
            ->where('store_id', $model->id)
            ->where('store_item_id', $row->id)
            ->first(['on_hand', 'reserved']);
        $rawOnHand = $bal ? (float) $bal->on_hand : 0.0;
        $reservedQty = $bal ? (float) ($bal->reserved ?? 0.0) : 0.0;
        $availableQty = max(0.0, $rawOnHand - $reservedQty);
        $costPaise = (int) ($row->cost_paise ?? 0);

        $lastReceivedAt = DB::table('stock_ledger_entries')
            ->where('tenant_id', $model->tenant_id)
            ->where('store_id', $model->id)
            ->where('store_item_id', $row->id)
            ->where('qty_delta', '>', 0)
            ->orderByDesc('occurred_at')
            ->value('occurred_at');

        // Build recent movements for this specific item
        $movRequest = clone $request;
        $movRequest->query->set('store_item_id', (string) $row->id);
        $movRequest->query->set('limit', '15');
        $movData = $this->queryMovements((string) $model->tenant_id, (string) $model->id, $movRequest);
        if ($movData instanceof JsonResponse) {
            return $movData;
        }

        // Cross-location stock for the same SKU / master_product_id across all active stores & warehouses
        $siblingItems = StoreItem::query()
            ->where('tenant_id', $model->tenant_id)
            ->where(function ($q) use ($row): void {
                $q->where('sku', $row->sku);
                if ($row->master_product_id) {
                    $q->orWhere('master_product_id', $row->master_product_id);
                }
            })
            ->get(['id', 'store_id', 'reorder_point', 'status']);

        $siblingStoreIds = $siblingItems->pluck('store_id')->unique()->values()->all();
        $storesMap = empty($siblingStoreIds) ? collect() : DB::table('stores')
            ->whereIn('id', $siblingStoreIds)
            ->whereNull('deleted_at')
            ->get(['id', 'name', 'code', 'location_role'])
            ->keyBy('id');
        $siblingBalances = empty($siblingItems) ? collect() : DB::table('stock_balances')
            ->whereIn('store_item_id', $siblingItems->pluck('id')->all())
            ->get(['store_item_id', 'on_hand', 'reserved'])
            ->keyBy('store_item_id');

        $acrossLocations = $siblingItems->map(function (StoreItem $si) use ($storesMap, $siblingBalances) {
            $st = $storesMap->get($si->store_id);
            if (! $st) {
                return null;
            }
            $b = $siblingBalances->get($si->id);
            $sibOnHand = $b ? (float) $b->on_hand : 0.0;
            $sibReserved = $b ? (float) ($b->reserved ?? 0.0) : 0.0;
            $sibAvailable = max(0.0, $sibOnHand - $sibReserved);

            return [
                'store_id' => (string) $st->id,
                'store_name' => (string) $st->name,
                'store_code' => (string) ($st->code ?? ''),
                'location_role' => (string) ($st->location_role ?? 'store'),
                'store_item_id' => (string) $si->id,
                'on_hand' => $sibOnHand,
                'reserved' => $sibReserved,
                'available' => $sibAvailable,
                'reorder_point' => (float) ($si->reorder_point ?? 0),
                'status' => (string) ($si->status ?? 'active'),
            ];
        })->filter()->values();

        return ApiResponse::ok([
            'item' => [
                'id' => (string) $row->id,
                'name' => (string) ($row->name_override ?: ($masterName ?: $row->sku)),
                'sku' => (string) $row->sku,
                'unit' => $unitRow?->name,
                'unit_short' => $unitRow?->short_name ?: 'pcs',
                'cost_paise' => $costPaise,
                'reorder_point' => (float) ($row->reorder_point ?? 0),
                'status' => (string) ($row->status ?: 'active'),
                'notes' => isset($details['notes']) ? (string) $details['notes'] : '',
            ],
            'location' => [
                'id' => (string) $model->id,
                'name' => (string) $model->name,
                'code' => (string) ($model->code ?? ''),
                'location_role' => (string) ($model->location_role ?? 'store'),
            ],
            'on_hand' => $rawOnHand,
            'reserved' => $reservedQty,
            'available' => $availableQty,
            'stock_status' => $this->computeStockStatus((bool) $row->track_stock, $availableQty, (float) ($row->reorder_point ?? 0)),
            'cost_value_paise' => (int) round(max(0.0, $rawOnHand) * $costPaise),
            'last_received_at' => $lastReceivedAt ? (string) $lastReceivedAt : null,
            'total_movements' => (int) ($movData['total'] ?? count($movData['items'])),
            'recent_movements' => $movData['items'],
            'stock_across_locations' => $acrossLocations,
        ]);
    }

    /**
     * POST /api/v1/stores/{store}/items/warehouse-assign
     * Assign an existing tenant product (or quick-create a retail product) into a warehouse/store inventory
     * with cost per unit, preferred supplier, opening stock, reorder level, and notes.
     */
    public function assignWarehouseItem(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'source_store_item_id' => ['nullable', 'uuid'],
            'name' => ['required_without:source_store_item_id', 'nullable', 'string', 'max:180'],
            'sku' => ['nullable', 'string', 'max:80'],
            'unit_id' => ['nullable', 'uuid'],
            'status' => ['nullable', 'in:active,inactive'],
            'cost_paise' => ['nullable', 'integer', 'min:0'],
            'selling_price_paise' => ['nullable', 'integer', 'min:0'],
            'preferred_supplier_id' => ['nullable', 'uuid'],
            'opening_stock' => ['nullable', 'numeric', 'min:0', 'max:999999'],
            'reorder_point' => ['nullable', 'numeric', 'min:0', 'max:999999'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $openingSvc = app(OpeningStockService::class);

        $item = DB::transaction(function () use ($model, $data, $actorId, $openingSvc): StoreItem {
            if (! empty($data['source_store_item_id'])) {
                $source = StoreItem::query()
                    ->where('tenant_id', $model->tenant_id)
                    ->find($data['source_store_item_id']);
                if (! $source) {
                    throw new \RuntimeException('Selected product was not found.');
                }
                $item = $openingSvc->resolveOrProvisionItem($model, $source);
            } else {
                $sku = trim((string) ($data['sku'] ?? ''));
                if ($sku === '') {
                    $sku = 'SKU-'.strtoupper(Str::random(6));
                }
                $existing = StoreItem::query()
                    ->where('tenant_id', $model->tenant_id)
                    ->where('store_id', $model->id)
                    ->where('sku', $sku)
                    ->first();
                if ($existing) {
                    $item = $existing;
                } else {
                    $item = StoreItem::query()->create([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $model->tenant_id,
                        'store_id' => $model->id,
                        'sku' => $sku,
                        'name_override' => trim((string) $data['name']),
                        'unit_id' => $data['unit_id'] ?? null,
                        'cost_paise' => (int) ($data['cost_paise'] ?? 0),
                        'reorder_point' => (float) ($data['reorder_point'] ?? 0),
                        'track_stock' => true,
                        'online_visible' => false,
                        'status' => $data['status'] ?? 'active',
                        'details' => [],
                    ]);

                    $sellPaise = isset($data['selling_price_paise']) && (int) $data['selling_price_paise'] > 0
                        ? (int) $data['selling_price_paise']
                        : (int) ($data['cost_paise'] ?? 0);
                    if ($sellPaise > 0) {
                        $priceListId = DB::table('price_lists')
                            ->where('tenant_id', $model->tenant_id)
                            ->orderByDesc('is_default')
                            ->value('id');
                        if (! $priceListId) {
                            $priceListId = (string) Str::uuid7();
                            DB::table('price_lists')->insert([
                                'id' => $priceListId,
                                'tenant_id' => $model->tenant_id,
                                'name' => 'Standard',
                                'is_default' => true,
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);
                        }
                        DB::table('store_item_prices')->insert([
                            'id' => (string) Str::uuid7(),
                            'store_item_id' => $item->id,
                            'price_list_id' => $priceListId,
                            'mrp_paise' => $sellPaise,
                            'selling_price_paise' => $sellPaise,
                            'starts_at' => now(),
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }
            }

            // Apply updated inventory metadata (cost, reorder, unit, status, preferred supplier, notes)
            $details = is_array($item->details) ? $item->details : [];
            if (array_key_exists('cost_paise', $data) && $data['cost_paise'] !== null) {
                $item->cost_paise = (int) $data['cost_paise'];
            }
            if (array_key_exists('reorder_point', $data) && $data['reorder_point'] !== null) {
                $item->reorder_point = (float) $data['reorder_point'];
            }
            if (array_key_exists('unit_id', $data) && ! empty($data['unit_id'])) {
                $item->unit_id = $data['unit_id'];
            }
            if (! empty($data['status'])) {
                $item->status = $data['status'];
            }
            if (array_key_exists('preferred_supplier_id', $data)) {
                $details['preferred_supplier_id'] = $data['preferred_supplier_id'] ?: null;
            }
            if (array_key_exists('notes', $data)) {
                $details['notes'] = trim((string) ($data['notes'] ?? ''));
            }
            $item->details = $details;
            $item->save();

            // Sync supplier_products preferred mapping if supplier provided
            if (! empty($data['preferred_supplier_id'])) {
                $supExists = DB::table('suppliers')
                    ->where('id', $data['preferred_supplier_id'])
                    ->where('tenant_id', $model->tenant_id)
                    ->whereNull('deleted_at')
                    ->exists();
                if ($supExists) {
                    $existingMap = DB::table('supplier_products')
                        ->where('tenant_id', $model->tenant_id)
                        ->where('supplier_id', $data['preferred_supplier_id'])
                        ->where('store_item_id', $item->id)
                        ->first();
                    if ($existingMap) {
                        DB::table('supplier_products')->where('id', $existingMap->id)->update([
                            'purchase_price_paise' => (int) ($item->cost_paise ?? 0),
                            'is_preferred' => true,
                            'updated_at' => now(),
                        ]);
                    } else {
                        DB::table('supplier_products')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $model->tenant_id,
                            'supplier_id' => $data['preferred_supplier_id'],
                            'store_item_id' => $item->id,
                            'purchase_price_paise' => (int) ($item->cost_paise ?? 0),
                            'is_preferred' => true,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }
            }

            // Post opening stock into the immutable ledger if > 0
            $openingQty = (float) ($data['opening_stock'] ?? 0);
            if ($openingQty > 0) {
                $this->stock->post(
                    item: $item,
                    qtyDelta: $openingQty,
                    reason: 'opening',
                    unitCostPaise: (int) ($item->cost_paise ?? 0) ?: null,
                    allowNegative: false,
                    referenceType: 'opening_stock',
                    referenceId: (string) $item->id,
                    actorId: $actorId,
                    warehouseHubId: ($model->location_role ?? 'store') === 'warehouse' ? (string) $model->id : null,
                    reasonCode: 'opening_stock',
                    notes: ! empty($data['notes']) ? trim((string) $data['notes']) : 'Opening stock',
                );
            }

            return $item;
        });

        $onHand = (float) (DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand') ?? 0);

        return ApiResponse::ok([
            'id' => (string) $item->id,
            'store_id' => (string) $item->store_id,
            'sku' => (string) $item->sku,
            'name' => (string) ($item->name_override ?: $item->sku),
            'cost_paise' => (int) ($item->cost_paise ?? 0),
            'reorder_point' => (string) $item->reorder_point,
            'on_hand' => (string) $onHand,
            'status' => (string) $item->status,
        ], 201);
    }

    /**
     * PATCH /api/v1/stores/{store}/items/{item}/inventory-meta
     * Edit warehouse/store inventory item metadata (name, sku, unit, cost, supplier, reorder, status, notes).
     */
    public function updateInventoryMeta(Request $request, string $store, string $item): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $row = StoreItem::query()->where('store_id', $model->id)->where('id', $item)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Item not found in this location.', 404);
        }

        $data = $request->validate([
            'name' => ['nullable', 'string', 'max:180'],
            'sku' => ['nullable', 'string', 'max:80'],
            'unit_id' => ['nullable', 'uuid'],
            'cost_paise' => ['nullable', 'integer', 'min:0'],
            'reorder_point' => ['nullable', 'numeric', 'min:0', 'max:999999'],
            'status' => ['nullable', 'in:active,inactive'],
            'preferred_supplier_id' => ['nullable', 'uuid'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        if (! empty($data['sku']) && $data['sku'] !== $row->sku) {
            $dup = StoreItem::query()
                ->where('store_id', $model->id)
                ->where('sku', trim($data['sku']))
                ->where('id', '!=', $row->id)
                ->exists();
            if ($dup) {
                return ApiResponse::error('validation.failed', 'Another item in this location already uses that SKU.', 422);
            }
            $row->sku = trim($data['sku']);
        }
        if (array_key_exists('name', $data) && trim((string) $data['name']) !== '') {
            $row->name_override = trim((string) $data['name']);
        }
        if (array_key_exists('unit_id', $data)) {
            $row->unit_id = $data['unit_id'] ?: null;
        }
        if (array_key_exists('cost_paise', $data) && $data['cost_paise'] !== null) {
            $row->cost_paise = (int) $data['cost_paise'];
        }
        if (array_key_exists('reorder_point', $data) && $data['reorder_point'] !== null) {
            $row->reorder_point = (float) $data['reorder_point'];
        }
        if (! empty($data['status'])) {
            $row->status = $data['status'];
        }

        $details = is_array($row->details) ? $row->details : [];
        if (array_key_exists('preferred_supplier_id', $data)) {
            if (! empty($data['preferred_supplier_id'])) {
                $supExists = DB::table('suppliers')
                    ->where('id', $data['preferred_supplier_id'])
                    ->where('tenant_id', $model->tenant_id)
                    ->whereNull('deleted_at')
                    ->exists();
                if (! $supExists) {
                    return ApiResponse::error('validation.failed', 'Selected preferred supplier does not belong to this business.', 422);
                }
            }
            $details['preferred_supplier_id'] = $data['preferred_supplier_id'] ?: null;
            if (! empty($data['preferred_supplier_id'])) {
                $existingMap = DB::table('supplier_products')
                    ->where('tenant_id', $model->tenant_id)
                    ->where('supplier_id', $data['preferred_supplier_id'])
                    ->where('store_item_id', $row->id)
                    ->first();
                if ($existingMap) {
                    DB::table('supplier_products')->where('id', $existingMap->id)->update([
                        'purchase_price_paise' => (int) ($row->cost_paise ?? 0),
                        'is_preferred' => true,
                        'updated_at' => now(),
                    ]);
                } else {
                    DB::table('supplier_products')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $model->tenant_id,
                        'supplier_id' => $data['preferred_supplier_id'],
                        'store_item_id' => $row->id,
                        'purchase_price_paise' => (int) ($row->cost_paise ?? 0),
                        'is_preferred' => true,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }
        }
        if (array_key_exists('notes', $data)) {
            $details['notes'] = trim((string) ($data['notes'] ?? ''));
        }
        $row->details = $details;
        $row->save();

        return ApiResponse::ok([
            'id' => (string) $row->id,
            'sku' => (string) $row->sku,
            'name' => (string) ($row->name_override ?: $row->sku),
            'cost_paise' => (int) ($row->cost_paise ?? 0),
            'reorder_point' => (string) $row->reorder_point,
            'status' => (string) $row->status,
            'preferred_supplier_id' => $details['preferred_supplier_id'] ?? null,
            'notes' => $details['notes'] ?? '',
        ]);
    }

    /**
     * Canonical query helper for stock_ledger_entries with rich filters, counts, and source resolution.
     *
     * @param  list<string>|null  $allowedStoreIds
     * @return array<string, mixed>|JsonResponse
     */
    private function queryMovements(string $tenantId, ?string $storeId, Request $request, ?array $allowedStoreIds = null): array|JsonResponse
    {
        $itemId = trim((string) $request->query('store_item_id', ''));
        $skuFilter = trim((string) $request->query('sku', ''));
        $typeFilter = strtolower(trim((string) $request->query('type', 'all')));
        $search = trim((string) $request->query('q', ''));
        $fromDate = trim((string) $request->query('from_date', $request->query('from', '')));
        $toDate = trim((string) $request->query('to_date', $request->query('to', '')));
        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(200, max(1, (int) $request->query('per_page', $request->query('limit', 50))));

        $parsedFrom = null;
        if ($fromDate !== '') {
            try {
                $parsedFrom = Carbon::parse($fromDate)->startOfDay();
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid from_date value.', 422);
            }
        }
        $parsedTo = null;
        if ($toDate !== '') {
            try {
                $parsedTo = Carbon::parse($toDate)->endOfDay();
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid to_date value.', 422);
            }
        }

        $base = DB::table('stock_ledger_entries as sle')
            ->join('store_items as si', 'si.id', '=', 'sle.store_item_id')
            ->join('stores as st', 'st.id', '=', 'sle.store_id')
            ->leftJoin('tenant_units as tu', 'tu.id', '=', 'si.unit_id')
            ->where('sle.tenant_id', $tenantId);

        if ($storeId !== null) {
            $base->where('sle.store_id', $storeId);
        } elseif ($allowedStoreIds !== null) {
            $base->whereIn('sle.store_id', $allowedStoreIds);
        }
        if ($itemId !== '') {
            $base->where('sle.store_item_id', $itemId);
        }
        if ($skuFilter !== '') {
            $base->where('si.sku', $skuFilter);
        }
        if ($parsedFrom !== null) {
            $base->where('sle.occurred_at', '>=', $parsedFrom);
        }
        if ($parsedTo !== null) {
            $base->where('sle.occurred_at', '<=', $parsedTo);
        }
        if ($search !== '') {
            $like = '%'.strtolower($search).'%';
            $base->where(function ($sub) use ($like): void {
                $sub->whereRaw('LOWER(COALESCE(si.name_override, si.sku)) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(si.sku) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(sle.reason, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(sle.notes, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(st.name) LIKE ?', [$like]);
            });
        }

        $hasActor = Schema::hasColumn('stock_ledger_entries', 'actor_id');
        if ($hasActor) {
            $base->leftJoin('users as u', 'u.id', '=', 'sle.actor_id');
        }

        // INV-20: Compute per-type counts in SQL via CASE WHEN + GROUP BY instead of loading
        // the entire tenant ledger into PHP memory, and filter in SQL before LIMIT/OFFSET.
        $typeCaseSql = "CASE
            WHEN LOWER(COALESCE(sle.reason_code, '')) = 'opening_stock'
                OR LOWER(COALESCE(sle.reference_type, '')) = 'opening_stock'
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%opening%' THEN 'opening'
            WHEN LOWER(COALESCE(sle.reference_type, '')) IN ('goods_receipt', 'purchase_order')
                OR LOWER(COALESCE(sle.reason, '')) IN ('receipt', 'replacement_receipt')
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%grn%' THEN 'purchase'
            WHEN LOWER(COALESCE(sle.reference_type, '')) IN ('stock_transfer', 'transfer')
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%transfer%' THEN 'transfer'
            WHEN LOWER(COALESCE(sle.reference_type, '')) IN ('sale', 'pos_sale', 'order', 'online_order')
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%sale%'
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%order%' THEN 'sale'
            WHEN LOWER(COALESCE(sle.reason_code, '')) IN ('damaged', 'expired', 'lost', 'theft')
                OR LOWER(COALESCE(sle.reference_type, '')) = 'batch_write_off'
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%waste%'
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%damage%'
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%expir%' THEN 'waste'
            WHEN LOWER(COALESCE(sle.reason_code, '')) = 'count_correction'
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%[count]%'
                OR LOWER(COALESCE(sle.reason, '')) LIKE '%count%' THEN 'count'
            ELSE 'adjustment'
        END";

        $groupedCounts = (clone $base)
            ->selectRaw("({$typeCaseSql}) as type_key, COUNT(*) as cnt")
            ->groupByRaw($typeCaseSql)
            ->pluck('cnt', 'type_key');

        $counts = [
            'all' => 0,
            'opening' => (int) ($groupedCounts['opening'] ?? 0),
            'purchase' => (int) ($groupedCounts['purchase'] ?? 0),
            'sale' => (int) ($groupedCounts['sale'] ?? 0),
            'transfer' => (int) ($groupedCounts['transfer'] ?? 0),
            'waste' => (int) ($groupedCounts['waste'] ?? 0),
            'count' => (int) ($groupedCounts['count'] ?? 0),
            'adjustment' => (int) ($groupedCounts['adjustment'] ?? 0),
        ];
        $counts['all'] = $counts['opening'] + $counts['purchase'] + $counts['sale']
            + $counts['transfer'] + $counts['waste'] + $counts['count'] + $counts['adjustment'];

        // Fetch matching rows (if type filter is active, filter accurately in SQL before LIMIT/OFFSET)
        $cols = [
            'sle.id',
            'sle.store_id',
            'sle.store_item_id',
            'sle.qty_delta',
            'sle.unit_cost_paise',
            'sle.reason',
            'sle.reason_code',
            'sle.notes',
            'sle.reference_type',
            'sle.reference_id',
            'sle.occurred_at',
            'sle.created_at',
            'si.sku',
            'si.name_override',
            'si.master_product_id',
            'st.name as location_name',
            'st.code as location_code',
            'st.location_role',
            'tu.short_name as unit_short',
            $hasActor ? DB::raw("COALESCE(u.name, 'System') as actor_name") : DB::raw("'System' as actor_name"),
        ];

        $ordered = (clone $base)
            ->orderByDesc('sle.occurred_at')
            ->orderByDesc('sle.created_at');

        if ($typeFilter !== '' && $typeFilter !== 'all') {
            $ordered->whereRaw("({$typeCaseSql}) = ?", [$typeFilter]);
            $total = (int) ($counts[$typeFilter] ?? 0);
            $slice = $ordered->forPage($page, $perPage)->get($cols);
        } else {
            $total = $counts['all'];
            $slice = $ordered->forPage($page, $perPage)->get($cols);
        }

        // Batch-resolve master product names (safe Eloquent query, zero invalid SQL join)
        $masterIds = $slice->pluck('master_product_id')->filter()->unique()->values()->all();
        $masterNames = empty($masterIds) ? collect() : Product::query()->whereIn('id', $masterIds)->pluck('name', 'id');

        // Batch-resolve source document numbers for clickable Source column
        $orderRefIds = [];
        $saleRefIds = [];
        $grnRefIds = [];
        $poRefIds = [];
        $trfRefIds = [];
        foreach ($slice as $r) {
            if (empty($r->reference_id)) {
                continue;
            }
            $rt = strtolower((string) ($r->reference_type ?? ''));
            $rid = (string) $r->reference_id;
            if ($rt === 'order' || $rt === 'online_order') {
                $orderRefIds[] = $rid;
            } elseif ($rt === 'sale' || $rt === 'pos_sale' || $rt === 'sale_return') {
                $saleRefIds[] = $rid;
            } elseif ($rt === 'goods_receipt') {
                $grnRefIds[] = $rid;
            } elseif ($rt === 'purchase_order') {
                $poRefIds[] = $rid;
            } elseif ($rt === 'stock_transfer' || $rt === 'transfer') {
                $trfRefIds[] = $rid;
            }
        }

        $ordersMap = empty($orderRefIds) ? collect() : DB::table('orders')->whereIn('id', array_unique($orderRefIds))->pluck('number', 'id');
        $salesMap = empty($saleRefIds) ? collect() : DB::table('sales')->whereIn('id', array_unique($saleRefIds))->pluck('number', 'id');
        $grnsMap = empty($grnRefIds) ? collect() : DB::table('goods_receipts as gr')
            ->leftJoin('purchase_orders as po', 'po.id', '=', 'gr.purchase_order_id')
            ->whereIn('gr.id', array_unique($grnRefIds))
            ->get(['gr.id', 'gr.grn_number', 'gr.purchase_order_id', 'po.number as po_number'])
            ->keyBy('id');
        $posMap = empty($poRefIds) ? collect() : DB::table('purchase_orders')->whereIn('id', array_unique($poRefIds))->pluck('number', 'id');
        $transfersMap = empty($trfRefIds) ? collect() : DB::table('stock_transfers')->whereIn('id', array_unique($trfRefIds))->pluck('transfer_number', 'id');

        $items = $slice->map(function ($r) use ($masterNames, $ordersMap, $salesMap, $grnsMap, $posMap, $transfersMap) {
            $delta = (float) $r->qty_delta;
            $reason = (string) ($r->reason ?? '');
            $reasonCode = (string) ($r->reason_code ?? '');
            $refType = strtolower((string) ($r->reference_type ?? ''));
            $refId = $r->reference_id ? (string) $r->reference_id : null;
            $typeKey = $this->classifyMovementType($reason, $refType, $reasonCode);

            $kind = match ($typeKey) {
                'opening' => 'Opening stock',
                'purchase' => 'Purchase receipt',
                'sale' => $refType === 'order' || str_contains(strtolower($reason), 'order') ? 'Online order' : 'Sale',
                'transfer' => $delta >= 0 ? 'Transfer in' : 'Transfer out',
                'waste' => $reasonCode === 'expired' || str_contains(strtolower($reason), 'expir') ? 'Expired write-off' : 'Waste / Damage',
                'count' => 'Physical count',
                default => 'Adjustment',
            };

            $sourceLabel = (string) ($r->actor_name ?? 'System');
            $sourceHref = null;
            if ($refId && $ordersMap->has($refId)) {
                $sourceLabel = 'Order #'.$ordersMap->get($refId);
                $sourceHref = '/orders/'.$refId;
            } elseif ($refId && $salesMap->has($refId)) {
                $sourceLabel = 'Sale #'.$salesMap->get($refId);
                $sourceHref = '/orders';
            } elseif ($refId && $grnsMap->has($refId)) {
                $g = $grnsMap->get($refId);
                $sourceLabel = $g->po_number ? ('PO '.$g->po_number) : ('GRN '.($g->grn_number ?: substr($refId, 0, 8)));
                $sourceHref = ! empty($g->purchase_order_id) ? ('/purchases/'.$g->purchase_order_id) : '/inventory/purchase-orders';
            } elseif ($refId && $posMap->has($refId)) {
                $sourceLabel = 'PO '.($posMap->get($refId) ?: substr($refId, 0, 8));
                $sourceHref = '/purchases/'.$refId;
            } elseif ($refId && $transfersMap->has($refId)) {
                $sourceLabel = 'Transfer #'.($transfersMap->get($refId) ?: substr($refId, 0, 8));
                $sourceHref = '/warehouse/transfers/'.$refId;
            }

            $itemName = $r->name_override ?: ($r->master_product_id ? ($masterNames[$r->master_product_id] ?? $r->sku) : $r->sku);

            return [
                'id' => (string) $r->id,
                'store_id' => (string) $r->store_id,
                'location_name' => (string) ($r->location_name ?? ''),
                'location_code' => (string) ($r->location_code ?? ''),
                'location_role' => (string) ($r->location_role ?? 'store'),
                'store_item_id' => (string) $r->store_item_id,
                'item_name' => (string) $itemName,
                'sku' => (string) ($r->sku ?? ''),
                'unit_short' => (string) ($r->unit_short ?: 'pcs'),
                'type_key' => $typeKey,
                'kind' => $kind,
                'qty_delta' => $delta,
                'unit_cost_paise' => $r->unit_cost_paise !== null ? (int) $r->unit_cost_paise : null,
                'reason' => $reason,
                'reason_code' => $reasonCode ?: null,
                'note' => trim((string) ($r->notes ?: $reason)),
                'reference_type' => $r->reference_type,
                'reference_id' => $refId,
                'source_label' => $sourceLabel,
                'source_href' => $sourceHref,
                'actor_name' => (string) ($r->actor_name ?? 'System'),
                'occurred_at' => (string) ($r->occurred_at ?? $r->created_at),
            ];
        })->values();

        $itemFilterMeta = null;
        if ($itemId !== '') {
            $fi = StoreItem::query()->where('tenant_id', $tenantId)->find($itemId);
            if ($fi) {
                $itemFilterMeta = [
                    'id' => (string) $fi->id,
                    'name' => (string) ($fi->name_override ?: $fi->sku),
                    'sku' => (string) $fi->sku,
                ];
            }
        }

        return [
            'items' => $items,
            'total' => $total,
            'page' => $page,
            'per_page' => $perPage,
            'last_page' => max(1, (int) ceil($total / $perPage)),
            'counts' => $counts,
            'item_filter' => $itemFilterMeta,
        ];
    }

    private function classifyMovementType(string $reason, string $refType, string $reasonCode): string
    {
        $r = strtolower($reason);
        $rt = strtolower($refType);
        $rc = strtolower($reasonCode);

        if ($rc === 'opening_stock' || $rt === 'opening_stock' || str_contains($r, 'opening')) {
            return 'opening';
        }
        if ($rt === 'goods_receipt' || $rt === 'purchase_order' || $r === 'receipt' || $r === 'replacement_receipt' || str_contains($r, 'grn')) {
            return 'purchase';
        }
        if ($rt === 'stock_transfer' || $rt === 'transfer' || str_contains($r, 'transfer')) {
            return 'transfer';
        }
        if ($rt === 'sale' || $rt === 'pos_sale' || $rt === 'order' || $rt === 'online_order' || str_contains($r, 'sale') || str_contains($r, 'order')) {
            return 'sale';
        }
        if (in_array($rc, ['damaged', 'expired', 'lost', 'theft'], true) || $rt === 'batch_write_off' || str_contains($r, 'waste') || str_contains($r, 'damage') || str_contains($r, 'expir')) {
            return 'waste';
        }
        if ($rc === 'count_correction' || str_contains($r, '[count]') || str_contains($r, 'count')) {
            return 'count';
        }

        return 'adjustment';
    }

    private function store(Request $request, string $storeId): Store|JsonResponse
    {
        $store = Store::query()->find($storeId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()?->kind === 'platform') {
            if ($request->hasSession() && $request->session()->get('tenant_id') !== $store->tenant_id) {
                $request->session()->put('tenant_id', $store->tenant_id);
            }

            return $store;
        }

        $effectiveTenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: app(TenantContext::class)->id()
            ?: ''
        );
        if ((string) $store->tenant_id !== $effectiveTenantId) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $effectiveTenantId)) {
            return $denied;
        }

        return $store;
    }
}
