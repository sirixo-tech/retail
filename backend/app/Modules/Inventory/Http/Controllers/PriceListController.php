<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Multi-Tier Channel & B2B/Bulk Quantity Price Lists Controller.
 * Strictly supports `all|pos|online|wholesale|b2b` channel & bulk quantity tiers (NO VIP/loyalty tiers).
 */
class PriceListController
{
    /** @var list<string> */
    public const CHANNELS = ['all', 'pos', 'online', 'wholesale', 'b2b'];

    private const MAX_SYNC_CSV_ROWS = 2000;

    /**
     * GET /api/v1/price-lists
     */
    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $permissions = app(PermissionResolver::class);
        $assignedStoreIds = $permissions->assignedStoreIdsForRequest($request, $tenantId);

        $rawStoreId = trim((string) $request->query('store_id', ''));
        $scopedStoreId = null;
        if ($rawStoreId !== '' && strtolower($rawStoreId) !== 'all') {
            if (! Str::isUuid($rawStoreId)) {
                return ApiResponse::error('validation.failed', 'Invalid store_id parameter.', 422);
            }
            if ($denied = $permissions->assertStoreAllowed($request, $rawStoreId, $tenantId)) {
                return $denied;
            }
            $scopedStoreId = $rawStoreId;
        }

        $lists = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('priority')
            ->orderBy('name')
            ->get();

        $listIds = $lists->pluck('id')->all();
        $now = now();
        $nowStr = $now->toDateTimeString();

        $allStoresCountsByList = [];
        $storeCountsByList = [];
        $customersCountsByList = [];

        if ($listIds !== []) {
            $allStoresQuery = DB::table('store_item_prices as sip')
                ->join('store_items as si', 'si.id', '=', 'sip.store_item_id')
                ->where('si.tenant_id', $tenantId)
                ->whereNull('si.deleted_at')
                ->whereIn('sip.price_list_id', $listIds)
                ->where(function ($q) use ($nowStr): void {
                    $q->whereNull('sip.ends_at')->orWhere('sip.ends_at', '>', $nowStr);
                });

            if ($assignedStoreIds !== null) {
                $allStoresQuery->whereIn('si.store_id', $assignedStoreIds);
            }

            $allStoresCountsByList = $allStoresQuery
                ->groupBy('sip.price_list_id')
                ->selectRaw('sip.price_list_id, COUNT(*) as cnt')
                ->pluck('cnt', 'sip.price_list_id')
                ->all();

            if ($scopedStoreId !== null) {
                $storeCountsByList = DB::table('store_item_prices as sip')
                    ->join('store_items as si', 'si.id', '=', 'sip.store_item_id')
                    ->where('si.tenant_id', $tenantId)
                    ->where('si.store_id', $scopedStoreId)
                    ->whereNull('si.deleted_at')
                    ->whereIn('sip.price_list_id', $listIds)
                    ->where(function ($q) use ($nowStr): void {
                        $q->whereNull('sip.ends_at')->orWhere('sip.ends_at', '>', $nowStr);
                    })
                    ->groupBy('sip.price_list_id')
                    ->selectRaw('sip.price_list_id, COUNT(*) as cnt')
                    ->pluck('cnt', 'sip.price_list_id')
                    ->all();
            } else {
                $storeCountsByList = $allStoresCountsByList;
            }

            if (Schema::hasTable('customers') && Schema::hasColumn('customers', 'price_list_id')) {
                $custQuery = DB::table('customers')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('price_list_id', $listIds);
                if (Schema::hasColumn('customers', 'deleted_at')) {
                    $custQuery->whereNull('deleted_at');
                }
                $customersCountsByList = $custQuery
                    ->groupBy('price_list_id')
                    ->selectRaw('price_list_id, COUNT(*) as cnt')
                    ->pluck('cnt', 'price_list_id')
                    ->all();
            }
        }

        $payload = $lists->map(function (object $pl) use ($storeCountsByList, $allStoresCountsByList, $customersCountsByList, $now): array {
            $storeCount = (int) ($storeCountsByList[$pl->id] ?? 0);
            $allStoresCount = (int) ($allStoresCountsByList[$pl->id] ?? 0);

            return [
                'id' => (string) $pl->id,
                'name' => (string) $pl->name,
                'is_default' => (bool) $pl->is_default,
                'channel' => (string) ($pl->channel ?? 'all'),
                'priority' => (int) ($pl->priority ?? 10),
                'is_active' => property_exists($pl, 'is_active') ? (bool) $pl->is_active : true,
                'description' => $pl->description ?? null,
                'starts_at' => property_exists($pl, 'starts_at') ? $this->formatIsoUtc($pl->starts_at) : null,
                'ends_at' => property_exists($pl, 'ends_at') ? $this->formatIsoUtc($pl->ends_at) : null,
                'schedule_status' => ActiveItemPrice::scheduleStatus($pl, $now),
                'items_count' => $storeCount,
                'store_items_count' => $storeCount,
                'all_stores_items_count' => $allStoresCount,
                'customers_count' => (int) ($customersCountsByList[$pl->id] ?? 0),
                'created_at' => $pl->created_at,
                'updated_at' => $pl->updated_at,
            ];
        })->values()->all();

        return ApiResponse::ok($payload);
    }

    /**
     * POST /api/v1/price-lists
     */
    public function store(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $endsAtRules = ['nullable', 'date'];
        if ($request->filled('starts_at')) {
            $endsAtRules[] = 'after:starts_at';
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'channel' => ['nullable', 'string', Rule::in(self::CHANNELS)],
            'priority' => ['nullable', 'integer', 'min:1', 'max:1000'],
            'is_default' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:500'],
            'starts_at' => ['nullable', 'date'],
            'ends_at' => $endsAtRules,
        ]);

        $id = (string) Str::uuid7();
        $isDefault = (bool) ($data['is_default'] ?? false);

        DB::transaction(function () use ($tenantId, $id, $data, $isDefault): void {
            if ($isDefault) {
                DB::table('price_lists')->where('tenant_id', $tenantId)->update(['is_default' => false, 'updated_at' => now()]);
            }

            $insert = [
                'id' => $id,
                'tenant_id' => $tenantId,
                'name' => trim($data['name']),
                'is_default' => $isDefault,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('price_lists', 'channel')) {
                $insert['channel'] = $data['channel'] ?? 'all';
            }
            if (Schema::hasColumn('price_lists', 'priority')) {
                $insert['priority'] = (int) ($data['priority'] ?? 10);
            }
            if (Schema::hasColumn('price_lists', 'is_active')) {
                $insert['is_active'] = (bool) ($data['is_active'] ?? true);
            }
            if (Schema::hasColumn('price_lists', 'description')) {
                $insert['description'] = isset($data['description']) ? trim((string) $data['description']) : null;
            }
            if (Schema::hasColumn('price_lists', 'starts_at')) {
                $insert['starts_at'] = ! empty($data['starts_at'])
                    ? Carbon::parse((string) $data['starts_at'])->utc()->toDateTimeString()
                    : null;
            }
            if (Schema::hasColumn('price_lists', 'ends_at')) {
                $insert['ends_at'] = ! empty($data['ends_at'])
                    ? Carbon::parse((string) $data['ends_at'])->utc()->toDateTimeString()
                    : null;
            }
            DB::table('price_lists')->insert($insert);
        });

        AuditLog::write($tenantId, $request->user()?->id, 'catalog.price_list_created', $id, ['name' => $data['name']]);

        $created = DB::table('price_lists')->where('id', $id)->first();
        $payload = $created ? array_merge((array) $created, [
            'starts_at' => property_exists($created, 'starts_at') ? $this->formatIsoUtc($created->starts_at) : null,
            'ends_at' => property_exists($created, 'ends_at') ? $this->formatIsoUtc($created->ends_at) : null,
            'schedule_status' => ActiveItemPrice::scheduleStatus($created),
        ]) : null;

        return ApiResponse::ok($payload, 201);
    }

    /**
     * PUT /api/v1/price-lists/{priceList}
     */
    public function update(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $endsAtRules = ['sometimes', 'nullable', 'date'];
        if ($request->filled('starts_at')) {
            $endsAtRules[] = 'after:starts_at';
        }

        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'],
            'channel' => ['sometimes', 'string', Rule::in(self::CHANNELS)],
            'priority' => ['sometimes', 'integer', 'min:1', 'max:1000'],
            'is_default' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'description' => ['sometimes', 'nullable', 'string', 'max:500'],
            'starts_at' => ['sometimes', 'nullable', 'date'],
            'ends_at' => $endsAtRules,
        ]);

        // Cross-check effective starts_at / ends_at when only one bound is updated
        $effectiveStarts = array_key_exists('starts_at', $data)
            ? (! empty($data['starts_at']) ? Carbon::parse((string) $data['starts_at'])->utc() : null)
            : (property_exists($row, 'starts_at') && ! empty($row->starts_at) ? Carbon::parse((string) $row->starts_at)->utc() : null);
        $effectiveEnds = array_key_exists('ends_at', $data)
            ? (! empty($data['ends_at']) ? Carbon::parse((string) $data['ends_at'])->utc() : null)
            : (property_exists($row, 'ends_at') && ! empty($row->ends_at) ? Carbon::parse((string) $row->ends_at)->utc() : null);

        if ($effectiveStarts !== null && $effectiveEnds !== null && $effectiveEnds->lte($effectiveStarts)) {
            return ApiResponse::error(
                'validation.failed',
                'End date must be after start date.',
                422,
                ['errors' => ['ends_at' => ['The ends at field must be a date after starts at.']]],
            );
        }

        DB::transaction(function () use ($tenantId, $priceList, $data): void {
            if (! empty($data['is_default'])) {
                DB::table('price_lists')->where('tenant_id', $tenantId)->update(['is_default' => false, 'updated_at' => now()]);
            }

            $update = ['updated_at' => now()];
            foreach (['name', 'channel', 'priority', 'is_default', 'is_active', 'description'] as $col) {
                if (array_key_exists($col, $data) && Schema::hasColumn('price_lists', $col)) {
                    $update[$col] = is_string($data[$col]) ? trim($data[$col]) : $data[$col];
                }
            }
            foreach (['starts_at', 'ends_at'] as $tsCol) {
                if (array_key_exists($tsCol, $data) && Schema::hasColumn('price_lists', $tsCol)) {
                    $update[$tsCol] = ! empty($data[$tsCol])
                        ? Carbon::parse((string) $data[$tsCol])->utc()->toDateTimeString()
                        : null;
                }
            }
            DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->update($update);
        });

        $fresh = DB::table('price_lists')->where('id', $priceList)->first();
        $payload = $fresh ? array_merge((array) $fresh, [
            'starts_at' => property_exists($fresh, 'starts_at') ? $this->formatIsoUtc($fresh->starts_at) : null,
            'ends_at' => property_exists($fresh, 'ends_at') ? $this->formatIsoUtc($fresh->ends_at) : null,
            'schedule_status' => ActiveItemPrice::scheduleStatus($fresh),
        ]) : null;

        return ApiResponse::ok($payload);
    }

    /**
     * DELETE /api/v1/price-lists/{priceList}
     */
    public function destroy(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }
        if ($row->is_default) {
            return ApiResponse::error('conflict.default_price_list', 'The default price list cannot be deleted.', 422);
        }

        DB::transaction(function () use ($tenantId, $priceList): void {
            if (Schema::hasColumn('customers', 'price_list_id')) {
                DB::table('customers')->where('tenant_id', $tenantId)->where('price_list_id', $priceList)->update(['price_list_id' => null]);
            }
            if (Schema::hasColumn('customer_segments', 'price_list_id')) {
                DB::table('customer_segments')->where('tenant_id', $tenantId)->where('price_list_id', $priceList)->update(['price_list_id' => null]);
            }
            DB::table('store_item_prices')->where('price_list_id', $priceList)->delete();
            DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->delete();
        });

        return ApiResponse::ok(['deleted' => true, 'id' => $priceList]);
    }

    /**
     * GET /api/v1/price-lists/{priceList}/items
     */
    public function items(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $pl = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $pl) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $permissions = app(PermissionResolver::class);
        $assignedStoreIds = $permissions->assignedStoreIdsForRequest($request, $tenantId);
        $nowStr = now()->toDateTimeString();

        $catalogProductsTable = DB::getDriverName() === 'pgsql' ? 'catalog.products' : 'catalog_products';
        $hasMasterTable = Schema::hasTable($catalogProductsTable);
        $hasCategories = Schema::hasTable('tenant_categories');
        $hasBrands = Schema::hasTable('tenant_brands');
        $hasUnits = Schema::hasTable('tenant_units');
        $hasCostPaise = Schema::hasColumn('store_items', 'cost_paise');
        $hasMinQty = Schema::hasColumn('store_item_prices', 'min_qty');

        $query = DB::table('store_item_prices as sip')
            ->join('store_items as si', 'si.id', '=', 'sip.store_item_id')
            ->leftJoin('stores as st', 'st.id', '=', 'si.store_id')
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at')
            ->where('sip.price_list_id', $priceList)
            ->where(function ($q) use ($nowStr): void {
                $q->whereNull('sip.ends_at')->orWhere('sip.ends_at', '>', $nowStr);
            })
            ->orderBy('si.sku');

        if ($hasMasterTable) {
            $query->leftJoin($catalogProductsTable.' as mp', 'mp.id', '=', 'si.master_product_id');
        }
        if ($hasCategories) {
            $query->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id');
        }
        if ($hasBrands) {
            $query->leftJoin('tenant_brands as tb', 'tb.id', '=', 'si.brand_id');
        }
        if ($hasUnits) {
            $query->leftJoin('tenant_units as tu', 'tu.id', '=', 'si.unit_id');
        }

        if ($hasMinQty) {
            $query->orderBy('sip.min_qty');
        }

        $storeIdParam = trim((string) $request->query('store_id', ''));
        if ($storeIdParam !== '' && strtolower($storeIdParam) !== 'all') {
            if (! Str::isUuid($storeIdParam)) {
                return ApiResponse::error('validation.failed', 'Invalid store_id parameter.', 422);
            }
            if ($denied = $permissions->assertStoreAllowed($request, $storeIdParam, $tenantId)) {
                return $denied;
            }
            $query->where('si.store_id', $storeIdParam);
        } elseif ($assignedStoreIds !== null) {
            $query->whereIn('si.store_id', $assignedStoreIds);
        }

        $cols = [
            'sip.id',
            'sip.store_item_id',
            'sip.price_list_id',
            'sip.mrp_paise',
            'sip.selling_price_paise',
            'sip.starts_at',
            'sip.ends_at',
            'si.store_id',
            'st.name as store_name',
            'si.sku',
            'si.name_override as item_name',
        ];
        if ($hasMasterTable) {
            $cols[] = 'mp.name as master_name';
        }
        if ($hasCategories) {
            $cols[] = 'tc.name as category_name';
        }
        if ($hasBrands) {
            $cols[] = 'tb.name as brand_name';
        }
        if ($hasUnits) {
            $cols[] = 'tu.short_name as unit_short';
        }
        if ($hasCostPaise) {
            $cols[] = 'si.cost_paise';
        }
        if ($hasMinQty) {
            $cols[] = 'sip.min_qty';
        }

        $rawRows = $query->get($cols);
        $uniqueItemIds = $rawRows->pluck('store_item_id')->map(static fn ($id): string => (string) $id)->unique()->values()->all();

        $defaultPriceListId = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id');
        $basePricesByItem = $uniqueItemIds === []
            ? []
            : ActiveItemPrice::forItems(
                $uniqueItemIds,
                null,
                $defaultPriceListId ? (string) $defaultPriceListId : null,
            );

        $rows = $rawRows->map(static function (object $r) use ($basePricesByItem): array {
            $itemId = (string) $r->store_item_id;
            $sellingPaise = (int) $r->selling_price_paise;
            $mrpPaise = (int) $r->mrp_paise;
            $basePrice = $basePricesByItem[$itemId] ?? null;
            $baseSellingPaise = $basePrice ? (int) $basePrice->selling_price_paise : $sellingPaise;
            $baseMrpPaise = $basePrice ? (int) $basePrice->mrp_paise : $mrpPaise;
            $costPaise = property_exists($r, 'cost_paise') && $r->cost_paise !== null ? max(0, (int) $r->cost_paise) : 0;

            $deltaPct = $baseSellingPaise > 0
                ? round((($sellingPaise - $baseSellingPaise) / $baseSellingPaise) * 100.0, 2)
                : 0.0;
            $marginPct = ($costPaise > 0 && $sellingPaise > 0)
                ? round((($sellingPaise - $costPaise) / $sellingPaise) * 100.0, 2)
                : null;
            $belowCost = $costPaise > 0 && $sellingPaise < $costPaise;

            $itemName = (string) ($r->item_name ?: ((property_exists($r, 'master_name') && $r->master_name) ? $r->master_name : $r->sku));

            return [
                'id' => (string) $r->id,
                'store_item_id' => $itemId,
                'store_id' => (string) $r->store_id,
                'store_name' => $r->store_name !== null ? (string) $r->store_name : null,
                'sku' => (string) $r->sku,
                'item_name' => $itemName,
                'category_name' => property_exists($r, 'category_name') && $r->category_name !== null ? (string) $r->category_name : null,
                'brand_name' => property_exists($r, 'brand_name') && $r->brand_name !== null ? (string) $r->brand_name : null,
                'unit_short' => property_exists($r, 'unit_short') && $r->unit_short !== null ? (string) $r->unit_short : null,
                'min_qty' => property_exists($r, 'min_qty') && $r->min_qty !== null ? (float) $r->min_qty : 1.0,
                'mrp_paise' => $mrpPaise,
                'selling_price_paise' => $sellingPaise,
                'base_selling_price_paise' => $baseSellingPaise,
                'base_mrp_paise' => $baseMrpPaise,
                'cost_paise' => $costPaise,
                'delta_pct' => $deltaPct,
                'margin_pct' => $marginPct,
                'below_cost' => $belowCost,
                'starts_at' => $r->starts_at,
                'ends_at' => $r->ends_at,
            ];
        })->values()->all();

        $priceListPayload = array_merge((array) $pl, [
            'starts_at' => property_exists($pl, 'starts_at') ? $this->formatIsoUtc($pl->starts_at) : null,
            'ends_at' => property_exists($pl, 'ends_at') ? $this->formatIsoUtc($pl->ends_at) : null,
            'schedule_status' => ActiveItemPrice::scheduleStatus($pl),
        ]);

        return ApiResponse::ok([
            'price_list' => $priceListPayload,
            'items' => $rows,
        ]);
    }

    /**
     * DELETE /api/v1/price-lists/{priceList}/items/{itemPrice}
     */
    public function destroyItem(Request $request, string $priceList, string $itemPrice): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $pl = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $pl) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $row = DB::table('store_item_prices as sip')
            ->join('store_items as si', 'si.id', '=', 'sip.store_item_id')
            ->where('sip.id', $itemPrice)
            ->where('sip.price_list_id', $priceList)
            ->where('si.tenant_id', $tenantId)
            ->first(['sip.id', 'sip.store_item_id', 'si.store_id']);

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Price list item not found.', 404);
        }

        $permissions = app(PermissionResolver::class);
        if ($denied = $permissions->assertStoreAllowed($request, (string) $row->store_id, $tenantId)) {
            return $denied;
        }

        if ((bool) $pl->is_default) {
            $moment = now();
            $otherRows = DB::table('store_item_prices')
                ->where('store_item_id', $row->store_item_id)
                ->where('price_list_id', $priceList)
                ->where('id', '!=', $itemPrice)
                ->get(['starts_at', 'ends_at']);

            $otherActiveCount = 0;
            foreach ($otherRows as $other) {
                $started = true;
                if ($other->starts_at !== null && trim((string) $other->starts_at) !== '') {
                    try {
                        if (Carbon::parse((string) $other->starts_at)->gt($moment)) {
                            $started = false;
                        }
                    } catch (\Throwable) {
                    }
                }
                if (! $started) {
                    continue;
                }
                if ($other->ends_at !== null && trim((string) $other->ends_at) !== '') {
                    try {
                        if (Carbon::parse((string) $other->ends_at)->lte($moment)) {
                            continue;
                        }
                    } catch (\Throwable) {
                    }
                }
                $otherActiveCount++;
            }

            if ($otherActiveCount === 0) {
                return ApiResponse::error(
                    'conflict.last_base_price',
                    'Cannot remove the only base price of a product. Edit its price in All Products instead.',
                    422,
                );
            }
        }

        DB::table('store_item_prices')
            ->where('id', $itemPrice)
            ->where('price_list_id', $priceList)
            ->delete();

        AuditLog::write(
            $tenantId,
            $request->user()?->id,
            'catalog.price_list_item_deleted',
            $itemPrice,
            [
                'price_list_id' => $priceList,
                'store_item_id' => (string) $row->store_item_id,
                'store_id' => (string) $row->store_id,
            ],
        );

        return ApiResponse::ok(['deleted' => true, 'id' => $itemPrice]);
    }

    /**
     * POST /api/v1/price-lists/{priceList}/bulk-generate
     */
    public function bulkGenerate(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $pl = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $pl) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $data = $request->validate([
            'store_id' => ['required', 'uuid'],
            'scope' => ['required', Rule::in(['all', 'category', 'brand'])],
            'category_id' => ['nullable', 'uuid', 'required_if:scope,category'],
            'brand_id' => ['nullable', 'uuid', 'required_if:scope,brand'],
            'rule_type' => ['required', Rule::in(['discount_pct', 'markup_pct', 'cost_markup_pct', 'clone_base'])],
            'percent' => ['nullable', 'numeric', 'min:0', 'max:500'],
            'min_qty' => ['nullable', 'numeric', 'gt:0'],
            'rounding' => ['nullable', Rule::in(['exact', 'nearest_1', 'nearest_50p', 'ending_99'])],
            'preview' => ['nullable', 'boolean'],
        ]);

        $ruleType = (string) $data['rule_type'];
        $percent = isset($data['percent']) && $data['percent'] !== null ? (float) $data['percent'] : 0.0;
        if ($ruleType === 'discount_pct' && $percent > 95.0) {
            return ApiResponse::error(
                'validation.failed',
                'Discount percentage cannot exceed 95%.',
                422,
                ['errors' => ['percent' => ['The percent field must not be greater than 95 for discount_pct.']]],
            );
        }

        $storeId = (string) $data['store_id'];
        $storeExists = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->where('id', $storeId)
            ->whereNull('deleted_at')
            ->exists();
        if (! $storeExists) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $permissions = app(PermissionResolver::class);
        if ($denied = $permissions->assertStoreAllowed($request, $storeId, $tenantId)) {
            return $denied;
        }

        $minQty = isset($data['min_qty']) ? round((float) $data['min_qty'], 3) : 1.0;
        $rounding = (string) ($data['rounding'] ?? 'nearest_1');
        $preview = (bool) ($data['preview'] ?? false);

        $catalogProductsTable = DB::getDriverName() === 'pgsql' ? 'catalog.products' : 'catalog_products';
        $hasMasterTable = Schema::hasTable($catalogProductsTable);
        $hasCostPaise = Schema::hasColumn('store_items', 'cost_paise');
        $hasSubCategory = Schema::hasColumn('store_items', 'sub_category_id');

        $itemQuery = DB::table('store_items as si')
            ->where('si.tenant_id', $tenantId)
            ->where('si.store_id', $storeId)
            ->whereNull('si.deleted_at')
            ->orderBy('si.sku');

        if ($hasMasterTable) {
            $itemQuery->leftJoin($catalogProductsTable.' as mp', 'mp.id', '=', 'si.master_product_id');
        }
        if ($data['scope'] === 'category' && ! empty($data['category_id'])) {
            $catId = (string) $data['category_id'];
            if ($hasSubCategory) {
                $itemQuery->where(function ($q) use ($catId): void {
                    $q->where('si.category_id', $catId)->orWhere('si.sub_category_id', $catId);
                });
            } else {
                $itemQuery->where('si.category_id', $catId);
            }
        } elseif ($data['scope'] === 'brand' && ! empty($data['brand_id'])) {
            $itemQuery->where('si.brand_id', (string) $data['brand_id']);
        }

        $cols = ['si.id', 'si.sku', 'si.name_override'];
        if ($hasMasterTable) {
            $cols[] = 'mp.name as master_name';
        }
        if ($hasCostPaise) {
            $cols[] = 'si.cost_paise';
        }

        $items = $itemQuery->get($cols);
        $itemIds = $items->pluck('id')->map(static fn ($id): string => (string) $id)->values()->all();

        $defaultPriceListId = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id');
        $basePrices = $itemIds === []
            ? []
            : ActiveItemPrice::forItems(
                $itemIds,
                null,
                $defaultPriceListId ? (string) $defaultPriceListId : null,
            );

        $generated = [];
        $skippedCount = 0;
        $belowCostCount = 0;

        foreach ($items as $item) {
            $itemId = (string) $item->id;
            $baseRow = $basePrices[$itemId] ?? null;
            $baseSellingPaise = $baseRow ? (int) $baseRow->selling_price_paise : 0;
            $baseMrpPaise = $baseRow ? (int) $baseRow->mrp_paise : $baseSellingPaise;
            $costPaise = ($hasCostPaise && isset($item->cost_paise)) ? max(0, (int) $item->cost_paise) : 0;

            if ($baseSellingPaise <= 0) {
                $skippedCount++;

                continue;
            }
            if ($ruleType === 'cost_markup_pct' && $costPaise <= 0) {
                $skippedCount++;

                continue;
            }

            $rawPaise = match ($ruleType) {
                'discount_pct' => $baseSellingPaise * (1.0 - ($percent / 100.0)),
                'markup_pct' => $baseSellingPaise * (1.0 + ($percent / 100.0)),
                'cost_markup_pct' => $costPaise * (1.0 + ($percent / 100.0)),
                default => (float) $baseSellingPaise,
            };

            $generatedSellingPaise = $this->applyRounding($rawPaise, $rounding);
            $generatedMrpPaise = max($baseMrpPaise, $generatedSellingPaise);

            $deltaPct = $baseSellingPaise > 0
                ? round((($generatedSellingPaise - $baseSellingPaise) / $baseSellingPaise) * 100.0, 2)
                : 0.0;
            $marginPct = ($costPaise > 0 && $generatedSellingPaise > 0)
                ? round((($generatedSellingPaise - $costPaise) / $generatedSellingPaise) * 100.0, 2)
                : null;
            $belowCost = $costPaise > 0 && $generatedSellingPaise < $costPaise;
            if ($belowCost) {
                $belowCostCount++;
            }

            $itemName = (string) ($item->name_override ?: ((property_exists($item, 'master_name') && $item->master_name) ? $item->master_name : $item->sku));

            $generated[] = [
                'store_item_id' => $itemId,
                'sku' => (string) $item->sku,
                'item_name' => $itemName,
                'base_selling_paise' => $baseSellingPaise,
                'base_mrp_paise' => $baseMrpPaise,
                'cost_paise' => $costPaise,
                'generated_selling_paise' => $generatedSellingPaise,
                'generated_mrp_paise' => $generatedMrpPaise,
                'delta_pct' => $deltaPct,
                'margin_pct' => $marginPct,
                'below_cost' => $belowCost,
            ];
        }

        if ($preview) {
            return ApiResponse::ok([
                'price_list_id' => $priceList,
                'total_matched' => count($generated),
                'skipped_count' => $skippedCount,
                'below_cost_count' => $belowCostCount,
                'sample' => array_slice($generated, 0, 25),
            ]);
        }

        $hasMinQty = Schema::hasColumn('store_item_prices', 'min_qty');
        $applied = 0;

        DB::transaction(function () use ($priceList, $generated, $minQty, $hasMinQty, &$applied): void {
            $startsAt = now()->subMinute()->toDateTimeString();
            $timestamp = now();

            foreach ($generated as $entry) {
                $del = DB::table('store_item_prices')
                    ->where('store_item_id', $entry['store_item_id'])
                    ->where('price_list_id', $priceList);
                if ($hasMinQty) {
                    $del->where('min_qty', $minQty);
                }
                $del->delete();

                $insert = [
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $entry['store_item_id'],
                    'price_list_id' => $priceList,
                    'mrp_paise' => $entry['generated_mrp_paise'],
                    'selling_price_paise' => $entry['generated_selling_paise'],
                    'starts_at' => $startsAt,
                    'ends_at' => null,
                    'created_at' => $timestamp,
                    'updated_at' => $timestamp,
                ];
                if ($hasMinQty) {
                    $insert['min_qty'] = $minQty;
                }
                DB::table('store_item_prices')->insert($insert);
                $applied++;
            }
        });

        AuditLog::write(
            $tenantId,
            $request->user()?->id,
            'catalog.price_list_bulk_generated',
            $priceList,
            [
                'store_id' => $storeId,
                'scope' => $data['scope'],
                'category_id' => $data['category_id'] ?? null,
                'brand_id' => $data['brand_id'] ?? null,
                'rule_type' => $ruleType,
                'percent' => $percent,
                'min_qty' => $minQty,
                'rounding' => $rounding,
                'applied' => $applied,
                'skipped_count' => $skippedCount,
                'below_cost_count' => $belowCostCount,
            ],
        );

        return ApiResponse::ok([
            'price_list_id' => $priceList,
            'applied' => $applied,
            'skipped_count' => $skippedCount,
            'below_cost_count' => $belowCostCount,
        ]);
    }

    /**
     * GET /api/v1/price-lists/{priceList}/export
     */
    public function exportCsv(Request $request, string $priceList): Response|JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $pl = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $pl) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $permissions = app(PermissionResolver::class);
        $assignedStoreIds = $permissions->assignedStoreIdsForRequest($request, $tenantId);

        $rawStoreId = trim((string) $request->query('store_id', ''));
        $scopedStoreId = null;
        if ($rawStoreId !== '' && strtolower($rawStoreId) !== 'all') {
            if (! Str::isUuid($rawStoreId)) {
                return ApiResponse::error('validation.failed', 'Invalid store_id parameter.', 422);
            }
            if ($denied = $permissions->assertStoreAllowed($request, $rawStoreId, $tenantId)) {
                return $denied;
            }
            $scopedStoreId = $rawStoreId;
        }

        $includeAllStoreSkus = $request->boolean('include_all_store_skus');
        $nowStr = now()->toDateTimeString();
        $hasMinQty = Schema::hasColumn('store_item_prices', 'min_qty');
        $catalogProductsTable = DB::getDriverName() === 'pgsql' ? 'catalog.products' : 'catalog_products';
        $hasMasterTable = Schema::hasTable($catalogProductsTable);

        $tierQuery = DB::table('store_item_prices as sip')
            ->join('store_items as si', 'si.id', '=', 'sip.store_item_id')
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at')
            ->where('sip.price_list_id', $priceList)
            ->where(function ($q) use ($nowStr): void {
                $q->whereNull('sip.ends_at')->orWhere('sip.ends_at', '>', $nowStr);
            })
            ->orderBy('si.sku');

        if ($hasMasterTable) {
            $tierQuery->leftJoin($catalogProductsTable.' as mp', 'mp.id', '=', 'si.master_product_id');
        }
        if ($hasMinQty) {
            $tierQuery->orderBy('sip.min_qty');
        }
        if ($scopedStoreId !== null) {
            $tierQuery->where('si.store_id', $scopedStoreId);
        } elseif ($assignedStoreIds !== null) {
            $tierQuery->whereIn('si.store_id', $assignedStoreIds);
        }

        $tierCols = [
            'sip.store_item_id',
            'sip.selling_price_paise',
            'sip.mrp_paise',
            'si.sku',
            'si.name_override',
        ];
        if ($hasMasterTable) {
            $tierCols[] = 'mp.name as master_name';
        }
        if ($hasMinQty) {
            $tierCols[] = 'sip.min_qty';
        }

        $tierRows = $tierQuery->get($tierCols);
        $includedItemIds = $tierRows->pluck('store_item_id')->map(static fn ($id): string => (string) $id)->unique()->values()->all();

        $extraStoreItems = collect();
        if ($includeAllStoreSkus) {
            $allSkuQuery = DB::table('store_items as si')
                ->where('si.tenant_id', $tenantId)
                ->whereNull('si.deleted_at')
                ->orderBy('si.sku');
            if ($hasMasterTable) {
                $allSkuQuery->leftJoin($catalogProductsTable.' as mp', 'mp.id', '=', 'si.master_product_id');
            }
            if ($scopedStoreId !== null) {
                $allSkuQuery->where('si.store_id', $scopedStoreId);
            } elseif ($assignedStoreIds !== null) {
                $allSkuQuery->whereIn('si.store_id', $assignedStoreIds);
            }
            if ($includedItemIds !== []) {
                $allSkuQuery->whereNotIn('si.id', $includedItemIds);
            }
            $extraCols = ['si.id as store_item_id', 'si.sku', 'si.name_override'];
            if ($hasMasterTable) {
                $extraCols[] = 'mp.name as master_name';
            }
            $extraStoreItems = $allSkuQuery->get($extraCols);
        }

        $allItemIds = array_values(array_unique(array_merge(
            $includedItemIds,
            $extraStoreItems->pluck('store_item_id')->map(static fn ($id): string => (string) $id)->all(),
        )));

        $defaultPriceListId = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id');
        $basePrices = $allItemIds === []
            ? []
            : ActiveItemPrice::forItems(
                $allItemIds,
                null,
                $defaultPriceListId ? (string) $defaultPriceListId : null,
            );

        $stream = fopen('php://temp', 'r+');
        if ($stream === false) {
            return ApiResponse::error('server.error', 'Could not open CSV export stream.', 500);
        }

        fputcsv($stream, ['sku', 'min_qty', 'selling_price_rupees', 'mrp_rupees', 'product_name', 'base_price_rupees']);

        foreach ($tierRows as $r) {
            $itemId = (string) $r->store_item_id;
            $baseRow = $basePrices[$itemId] ?? null;
            $baseSellingPaise = $baseRow ? (int) $baseRow->selling_price_paise : (int) $r->selling_price_paise;
            $minQty = property_exists($r, 'min_qty') && $r->min_qty !== null ? (float) $r->min_qty : 1.0;
            $productName = (string) ($r->name_override ?: ((property_exists($r, 'master_name') && $r->master_name) ? $r->master_name : $r->sku));

            fputcsv($stream, [
                (string) $r->sku,
                $this->formatCsvQty($minQty),
                number_format(((int) $r->selling_price_paise) / 100.0, 2, '.', ''),
                number_format(((int) $r->mrp_paise) / 100.0, 2, '.', ''),
                $this->sanitizeCsvCell($productName),
                number_format($baseSellingPaise / 100.0, 2, '.', ''),
            ]);
        }

        foreach ($extraStoreItems as $extra) {
            $itemId = (string) $extra->store_item_id;
            $baseRow = $basePrices[$itemId] ?? null;
            $baseSellingPaise = $baseRow ? (int) $baseRow->selling_price_paise : 0;
            $baseMrpPaise = $baseRow ? (int) $baseRow->mrp_paise : $baseSellingPaise;
            if ($baseSellingPaise <= 0) {
                continue;
            }
            $productName = (string) ($extra->name_override ?: ((property_exists($extra, 'master_name') && $extra->master_name) ? $extra->master_name : $extra->sku));

            fputcsv($stream, [
                (string) $extra->sku,
                '1',
                number_format($baseSellingPaise / 100.0, 2, '.', ''),
                number_format(max($baseSellingPaise, $baseMrpPaise) / 100.0, 2, '.', ''),
                $this->sanitizeCsvCell($productName),
                number_format($baseSellingPaise / 100.0, 2, '.', ''),
            ]);
        }

        rewind($stream);
        $csvContent = stream_get_contents($stream) ?: '';
        fclose($stream);

        $slug = Str::slug((string) $pl->name) ?: 'price-list';

        return response($csvContent, 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="'.$slug.'-prices.csv"',
        ]);
    }

    /**
     * POST /api/v1/price-lists/simulate
     */
    public function simulate(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'store_id' => ['required', 'uuid'],
            'store_item_id' => ['required', 'uuid'],
            'channel' => ['required', Rule::in(self::CHANNELS)],
            'qty' => ['required', 'numeric', 'gt:0'],
            'customer_id' => ['nullable', 'uuid'],
            'price_list_id' => ['nullable', 'uuid'],
            'at' => ['nullable', 'date'],
        ]);

        $storeId = (string) $data['store_id'];
        $permissions = app(PermissionResolver::class);
        if ($denied = $permissions->assertStoreAllowed($request, $storeId, $tenantId)) {
            return $denied;
        }

        $itemExists = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->where('id', $data['store_item_id'])
            ->whereNull('deleted_at')
            ->exists();
        if (! $itemExists) {
            return ApiResponse::error('resource.not_found', 'Store item not found.', 404);
        }

        if (! empty($data['customer_id'])) {
            $custExists = DB::table('customers')
                ->where('tenant_id', $tenantId)
                ->where('id', $data['customer_id'])
                ->exists();
            if (! $custExists) {
                return ApiResponse::error('resource.not_found', 'Customer not found.', 404);
            }
        }

        if (! empty($data['price_list_id'])) {
            $plExists = DB::table('price_lists')
                ->where('tenant_id', $tenantId)
                ->where('id', $data['price_list_id'])
                ->exists();
            if (! $plExists) {
                return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
            }
        }

        $result = ActiveItemPrice::simulate(
            tenantId: $tenantId,
            storeItemId: (string) $data['store_item_id'],
            channel: (string) $data['channel'],
            qty: (float) $data['qty'],
            customerId: ! empty($data['customer_id']) ? (string) $data['customer_id'] : null,
            explicitPriceListId: ! empty($data['price_list_id']) ? (string) $data['price_list_id'] : null,
            at: ! empty($data['at']) ? Carbon::parse((string) $data['at']) : null,
        );

        return ApiResponse::ok($result);
    }

    /**
     * POST /api/v1/price-lists/{priceList}/items
     * Supports both inline JSON grid (`items[]`) and bulk CSV upload (`csv_file` or `csv_text`).
     */
    public function upsertItems(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $pl = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $pl) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'items' => ['nullable', 'array', 'max:500'],
            'items.*.store_item_id' => ['required_with:items', 'uuid'],
            'items.*.min_qty' => ['nullable', 'numeric', 'gt:0'],
            'items.*.selling_price_paise' => ['required_with:items', 'integer', 'min:0'],
            'items.*.mrp_paise' => ['nullable', 'integer', 'min:0'],
            'items.*.starts_at' => ['nullable', 'date'],
            'items.*.ends_at' => ['nullable', 'date'],
            'csv_text' => ['nullable', 'string', 'max:200000'],
            'csv_file' => ['nullable', 'file', 'max:4096'],
        ]);

        $permissions = app(PermissionResolver::class);
        $assignedStoreIds = $permissions->assignedStoreIdsForRequest($request, $tenantId);

        if (! empty($data['store_id'])) {
            if ($denied = $permissions->assertStoreAllowed($request, (string) $data['store_id'], $tenantId)) {
                return $denied;
            }
        }

        $entries = [];
        $errors = [];

        if (! empty($data['items'])) {
            foreach ($data['items'] as $idx => $itemIn) {
                $sellingPaise = (int) $itemIn['selling_price_paise'];
                $mrpPaise = isset($itemIn['mrp_paise']) ? (int) $itemIn['mrp_paise'] : $sellingPaise;
                if ($mrpPaise < $sellingPaise) {
                    $errors[] = ['index' => $idx, 'store_item_id' => (string) $itemIn['store_item_id'], 'error' => 'MRP cannot be lower than selling price.'];

                    continue;
                }
                $entries[] = [
                    'index' => $idx,
                    'store_item_id' => (string) $itemIn['store_item_id'],
                    'min_qty' => isset($itemIn['min_qty']) ? round((float) $itemIn['min_qty'], 3) : 1.0,
                    'selling_price_paise' => $sellingPaise,
                    'mrp_paise' => $mrpPaise,
                    'starts_at' => ! empty($itemIn['starts_at'])
                        ? Carbon::parse((string) $itemIn['starts_at'])->utc()->toDateTimeString()
                        : now()->subMinute()->toDateTimeString(),
                    'ends_at' => ! empty($itemIn['ends_at'])
                        ? Carbon::parse((string) $itemIn['ends_at'])->utc()->toDateTimeString()
                        : null,
                ];
            }
        }

        // Parse optional CSV bulk upload: sku,min_qty,selling_price_rupees,mrp_rupees[,product_name,base_price_rupees]
        $csvRaw = null;
        if ($request->hasFile('csv_file')) {
            $csvRaw = (string) file_get_contents((string) $request->file('csv_file')->getRealPath());
        } elseif (! empty($data['csv_text'])) {
            $csvRaw = (string) $data['csv_text'];
        }

        $hasCsvValidationErrors = false;
        if ($csvRaw !== null && trim($csvRaw) !== '') {
            $csvRaw = ltrim($csvRaw, "\xEF\xBB\xBF");
            $lines = preg_split('/\r\n|\r|\n/', trim($csvRaw)) ?: [];
            if (count($lines) > self::MAX_SYNC_CSV_ROWS + 1) {
                return ApiResponse::error(
                    'validation.too_many_rows',
                    'CSV upload exceeds the maximum synchronous limit of '.self::MAX_SYNC_CSV_ROWS.' rows.',
                    422
                );
            }

            $storeFilter = $data['store_id'] ?? null;
            $skuGroups = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->when($storeFilter, fn ($q) => $q->where('store_id', $storeFilter))
                ->when($storeFilter === null && $assignedStoreIds !== null, fn ($q) => $q->whereIn('store_id', $assignedStoreIds))
                ->get(['id', 'sku', 'store_id'])
                ->groupBy(static fn ($r): string => strtolower((string) $r->sku));

            foreach ($lines as $rowIdx => $lineStr) {
                if (trim($lineStr) === '') {
                    continue;
                }
                $cols = str_getcsv($lineStr);
                $first = strtolower(trim((string) ($cols[0] ?? '')));
                if ($rowIdx === 0 && in_array($first, ['sku', 'item_sku', 'code'], true)) {
                    continue; // header row
                }
                if (count($cols) < 3) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) ($cols[0] ?? '')), 'error' => 'Row must include sku, min_qty, and selling_price_rupees.'];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                $matchedGroup = $skuGroups->get($first);
                if (! $matchedGroup || $matchedGroup->isEmpty()) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => 'SKU not found.'];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                if ($storeFilter === null && $matchedGroup->count() > 1) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => 'Ambiguous SKU exists in multiple stores; specify store_id.'];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                $matchedItem = $matchedGroup->first();

                // CRIT-24 / CRIT-07: Strictly validate numeric price, MRP, and min_qty strings (NEVER coerce malformed/negative strings to ₹0!)
                $rawMinQty = trim((string) ($cols[1] ?? ''));
                if ($rawMinQty !== '') {
                    if (! is_numeric($rawMinQty) || (float) $rawMinQty <= 0) {
                        $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => "Invalid min_qty '{$rawMinQty}'; must be a positive number."];
                        $hasCsvValidationErrors = true;

                        continue;
                    }
                    $minQty = round((float) $rawMinQty, 3);
                } else {
                    $minQty = 1.0;
                }

                $rawSelling = trim((string) ($cols[2] ?? ''));
                if ($rawSelling === '' || ! is_numeric($rawSelling)) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => "Invalid selling price '{$rawSelling}'; must be a valid positive number."];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                $sellingFloat = (float) $rawSelling;
                if ($sellingFloat <= 0) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => "Selling price '{$rawSelling}' must be greater than 0."];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                $sellingPaise = (int) round($sellingFloat * 100);

                $rawMrp = isset($cols[3]) ? trim((string) $cols[3]) : '';
                if ($rawMrp !== '') {
                    if (! is_numeric($rawMrp) || (float) $rawMrp <= 0) {
                        $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => "Invalid MRP '{$rawMrp}'; must be a valid positive number."];
                        $hasCsvValidationErrors = true;

                        continue;
                    }
                    $mrpPaise = (int) round(((float) $rawMrp) * 100);
                    if ($mrpPaise < $sellingPaise) {
                        $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => 'MRP cannot be lower than selling price.'];
                        $hasCsvValidationErrors = true;

                        continue;
                    }
                } else {
                    $mrpPaise = $sellingPaise;
                }

                $entries[] = [
                    'index' => $rowIdx,
                    'store_item_id' => (string) $matchedItem->id,
                    'min_qty' => $minQty,
                    'selling_price_paise' => $sellingPaise,
                    'mrp_paise' => $mrpPaise,
                    'starts_at' => now()->subMinute()->toDateTimeString(),
                    'ends_at' => null,
                ];
            }
        }

        if ($hasCsvValidationErrors) {
            return ApiResponse::error(
                'validation.invalid_price',
                'Price list CSV contains invalid, non-numeric, or negative price rows.',
                422,
                [
                    'price_list_id' => $priceList,
                    'applied' => 0,
                    'failed' => count($errors),
                    'errors' => $errors,
                ],
            );
        }

        if ($entries === [] && $errors === []) {
            return ApiResponse::error('validation.failed', 'Provide items[] or csv_text/csv_file to update price list items.', 422);
        }
        if ($entries === [] && $errors !== []) {
            return ApiResponse::error(
                'validation.failed',
                'No valid price list items could be applied.',
                422,
                [
                    'price_list_id' => $priceList,
                    'applied' => 0,
                    'failed' => count($errors),
                    'errors' => $errors,
                ],
            );
        }

        $hasMinQty = Schema::hasColumn('store_item_prices', 'min_qty');
        $applied = 0;

        DB::transaction(function () use ($tenantId, $priceList, $entries, $hasMinQty, $assignedStoreIds, &$applied, &$errors): void {
            $validItemIds = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('store_id', $assignedStoreIds))
                ->whereIn('id', array_values(array_unique(array_column($entries, 'store_item_id'))))
                ->pluck('id')
                ->map(static fn ($id): string => (string) $id)
                ->all();
            $validSet = array_flip($validItemIds);

            foreach ($entries as $entry) {
                if (! isset($validSet[$entry['store_item_id']])) {
                    $errors[] = ['store_item_id' => $entry['store_item_id'], 'error' => 'Store item not found in workspace.'];

                    continue;
                }

                $del = DB::table('store_item_prices')
                    ->where('store_item_id', $entry['store_item_id'])
                    ->where('price_list_id', $priceList);
                if ($hasMinQty) {
                    $del->where('min_qty', $entry['min_qty']);
                }
                $del->delete();

                $insert = [
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $entry['store_item_id'],
                    'price_list_id' => $priceList,
                    'mrp_paise' => max($entry['selling_price_paise'], $entry['mrp_paise']),
                    'selling_price_paise' => $entry['selling_price_paise'],
                    'starts_at' => $entry['starts_at'],
                    'ends_at' => $entry['ends_at'],
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasMinQty) {
                    $insert['min_qty'] = $entry['min_qty'];
                }
                DB::table('store_item_prices')->insert($insert);
                $applied++;
            }
        });

        return ApiResponse::ok([
            'price_list_id' => $priceList,
            'applied' => $applied,
            'failed' => count($errors),
            'errors' => $errors,
        ]);
    }

    private function applyRounding(float $rawPaise, string $rounding): int
    {
        $safe = max(1.0, $rawPaise);

        return match ($rounding) {
            'exact' => max(1, (int) round($safe)),
            'nearest_50p' => max(50, (int) (round($safe / 50.0) * 50)),
            'ending_99' => max(99, ((int) round($safe / 100.0)) * 100 - 1),
            default => max(100, (int) (round($safe / 100.0) * 100)),
        };
    }

    private function sanitizeCsvCell(string $value): string
    {
        $clean = str_replace(["\r", "\n"], ' ', $value);
        if ($clean !== '' && in_array($clean[0], ['=', '+', '-', '@', "\t"], true)) {
            return "'".$clean;
        }

        return $clean;
    }

    private function formatIsoUtc(mixed $value): ?string
    {
        if ($value === null || trim((string) $value) === '') {
            return null;
        }
        try {
            return Carbon::parse((string) $value, 'UTC')->utc()->toIso8601ZuluString();
        } catch (\Throwable) {
            return (string) $value;
        }
    }

    private function formatCsvQty(float $qty): string
    {
        $formatted = number_format($qty, 3, '.', '');

        return rtrim(rtrim($formatted, '0'), '.') ?: '1';
    }

    private function tenantId(Request $request): string
    {
        if ($request->hasSession()) {
            $sid = (string) ($request->session()->get('tenant_id') ?? '');
            if ($sid !== '') {
                return $sid;
            }
        }

        return (string) ($request->attributes->get('token_tenant_id') ?? '');
    }
}
