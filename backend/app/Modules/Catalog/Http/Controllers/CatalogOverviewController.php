<?php

declare(strict_types=1);

namespace App\Modules\Catalog\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class CatalogOverviewController
{
    public function overview(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $tenantId = (string) $storeModel->tenant_id;
        $storeId = (string) $storeModel->id;
        $hasSortOrder = Schema::hasColumn('store_items', 'sort_order');

        // 1. All tenant categories ordered by sort_order ASC, name ASC
        $categories = DB::table('tenant_categories')
            ->where('tenant_id', $tenantId)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'parent_id', 'code', 'name', 'image', 'status', 'online_visible', 'sort_order']);

        $knownCategoryIds = array_fill_keys(
            $categories->pluck('id')->map(static fn ($id): string => (string) $id)->all(),
            true
        );

        // 2. Single SQL aggregate across all store_items + stock_balances (ZERO N+1!)
        $aggRows = DB::table('store_items as si')
            ->leftJoin('stock_balances as sb', function ($join) use ($storeId): void {
                $join->on('sb.store_item_id', '=', 'si.id')
                    ->where('sb.store_id', '=', $storeId);
            })
            ->where('si.tenant_id', $tenantId)
            ->where('si.store_id', $storeId)
            ->whereNull('si.deleted_at')
            ->groupBy('si.category_id')
            ->select([
                'si.category_id',
                DB::raw('COUNT(*) as total_items'),
                DB::raw('SUM(CASE WHEN si.is_available = true THEN 1 ELSE 0 END) as available_items'),
                DB::raw('SUM(CASE WHEN si.is_available = false THEN 1 ELSE 0 END) as unavailable_items'),
                DB::raw('SUM(CASE WHEN si.track_stock = true AND ((COALESCE(sb.on_hand, 0) - COALESCE(sb.reserved, 0)) <= 0 OR (COALESCE(si.reorder_point, 0) > 0 AND (COALESCE(sb.on_hand, 0) - COALESCE(sb.reserved, 0)) <= si.reorder_point)) THEN 1 ELSE 0 END) as low_stock_items'),
            ])
            ->get();

        $aggByCategory = [];
        $uncatTotals = [
            'total_items' => 0,
            'available_items' => 0,
            'unavailable_items' => 0,
            'low_stock_items' => 0,
        ];
        $productsCount = 0;
        $unavailableCount = 0;
        $lowStockCount = 0;

        foreach ($aggRows as $row) {
            $tot = (int) $row->total_items;
            $avail = (int) $row->available_items;
            $unavail = (int) $row->unavailable_items;
            $low = (int) $row->low_stock_items;

            $productsCount += $tot;
            $unavailableCount += $unavail;
            $lowStockCount += $low;

            $catId = $row->category_id !== null ? (string) $row->category_id : null;
            if ($catId !== null && isset($knownCategoryIds[$catId])) {
                $aggByCategory[$catId] = [
                    'total_items' => $tot,
                    'available_items' => $avail,
                    'unavailable_items' => $unavail,
                    'low_stock_items' => $low,
                ];
            } else {
                $uncatTotals['total_items'] += $tot;
                $uncatTotals['available_items'] += $avail;
                $uncatTotals['unavailable_items'] += $unavail;
                $uncatTotals['low_stock_items'] += $low;
            }
        }

        // 3. Top 4 preview items per category (and uncategorized) via single window-function SQL query
        $sortColSelect = $hasSortOrder ? 'si.sort_order' : '0 AS sort_order';
        $sortOrderBy = $hasSortOrder
            ? 'si.sort_order ASC, COALESCE(si.name_override, si.sku) ASC, si.sku ASC'
            : 'COALESCE(si.name_override, si.sku) ASC, si.sku ASC';

        $previewSql = "
            SELECT ranked.*
            FROM (
                SELECT
                    si.id,
                    si.category_id,
                    si.sku,
                    si.name_override,
                    si.master_product_id,
                    si.image,
                    si.image_url,
                    si.details,
                    si.is_available,
                    si.track_stock,
                    si.reorder_point,
                    {$sortColSelect},
                    COALESCE(sb.on_hand, 0) - COALESCE(sb.reserved, 0) AS available_qty,
                    ROW_NUMBER() OVER (
                        PARTITION BY si.category_id
                        ORDER BY {$sortOrderBy}
                    ) AS rn
                FROM store_items si
                LEFT JOIN stock_balances sb
                    ON sb.store_item_id = si.id AND sb.store_id = si.store_id
                WHERE si.tenant_id = ?
                  AND si.store_id = ?
                  AND si.deleted_at IS NULL
            ) ranked
            WHERE ranked.rn <= 4
            ORDER BY ranked.sort_order ASC, COALESCE(ranked.name_override, ranked.sku) ASC, ranked.sku ASC
        ";

        $previewRows = collect(DB::select($previewSql, [$tenantId, $storeId]));

        $previewIds = $previewRows->pluck('id')->map(static fn ($id): string => (string) $id)->all();
        $masterIds = $previewRows->pluck('master_product_id')->filter()->unique()->values()->all();

        $pricesByItem = ActiveItemPrice::forItems($previewIds);
        $masterNames = $masterIds === []
            ? collect()
            : Product::query()->whereIn('id', $masterIds)->pluck('name', 'id');

        $previewsByCategory = [];
        $uncatPreviews = [];

        foreach ($previewRows as $item) {
            $id = (string) $item->id;
            $rawDetails = [];
            if (is_string($item->details) && $item->details !== '') {
                $decoded = json_decode($item->details, true);
                $rawDetails = is_array($decoded) ? $decoded : [];
            } elseif (is_array($item->details)) {
                $rawDetails = $item->details;
            }

            $price = $pricesByItem[$id] ?? null;
            $masterName = $item->master_product_id ? ($masterNames[$item->master_product_id] ?? null) : null;
            $name = (string) ($item->name_override ?: ($masterName ?: $item->sku));
            $isAvailable = (bool) ($item->is_available ?? true);
            $rawQty = max(0.0, (float) ($item->available_qty ?? 0.0));
            $trackStock = (bool) ($item->track_stock ?? true);

            $firstDetailImage = null;
            if (isset($rawDetails['images']) && is_array($rawDetails['images']) && ! empty($rawDetails['images'][0]) && is_string($rawDetails['images'][0])) {
                $firstDetailImage = $rawDetails['images'][0];
            } elseif (isset($rawDetails['gallery']) && is_array($rawDetails['gallery']) && ! empty($rawDetails['gallery'][0]) && is_string($rawDetails['gallery'][0])) {
                $firstDetailImage = $rawDetails['gallery'][0];
            }
            $image = $item->image ?: ($item->image_url ?: ($rawDetails['image'] ?? $firstDetailImage));

            $formattedPreview = [
                'id' => $id,
                'name' => $name,
                'sku' => (string) $item->sku,
                'image' => is_string($image) && trim($image) !== '' ? $image : null,
                'selling_price_paise' => $price ? (int) $price->selling_price_paise : null,
                'mrp_paise' => ($price && $price->mrp_paise !== null) ? (int) $price->mrp_paise : null,
                'is_available' => $isAvailable,
                'in_stock' => $isAvailable && (! $trackStock || $rawQty > 0),
                'track_stock' => $trackStock,
                'on_hand' => $isAvailable ? $rawQty : 0.0,
                'sort_order' => (int) ($item->sort_order ?? 0),
            ];

            $catId = $item->category_id !== null ? (string) $item->category_id : null;
            if ($catId !== null && isset($knownCategoryIds[$catId])) {
                $previewsByCategory[$catId][] = $formattedPreview;
            } elseif (count($uncatPreviews) < 4) {
                $uncatPreviews[] = $formattedPreview;
            }
        }

        // 4. Time slots (for availability_label + stats.time_slots_count)
        $timeSlotsCount = 0;
        $slotsByCategoryId = [];
        if (Schema::hasTable('time_slots')) {
            $slotRows = DB::table('time_slots')
                ->where('tenant_id', $tenantId)
                ->where('is_active', true)
                ->where(function ($q) use ($storeId): void {
                    $q->whereNull('store_id')->orWhere('store_id', $storeId);
                })
                ->orderBy('sort_order')
                ->orderBy('name')
                ->get(['id', 'name', 'start_time', 'end_time', 'category_ids']);

            $timeSlotsCount = $slotRows->count();
            foreach ($slotRows as $slot) {
                $catIds = is_string($slot->category_ids)
                    ? (json_decode($slot->category_ids, true) ?: [])
                    : (is_array($slot->category_ids) ? $slot->category_ids : []);
                $label = trim((string) $slot->name);
                if (! empty($slot->start_time) && ! empty($slot->end_time)) {
                    $label .= " ({$slot->start_time}–{$slot->end_time})";
                }
                foreach ($catIds as $cid) {
                    if (is_string($cid) && $cid !== '') {
                        $slotsByCategoryId[$cid][] = $label;
                    }
                }
            }
        }

        // 5. Brands count + active upsell rules count
        $brandsCount = DB::table('tenant_brands')
            ->where('tenant_id', $tenantId)
            ->count();

        $activeUpsellRulesCount = Schema::hasTable('recommendation_rules')
            ? DB::table('recommendation_rules')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $storeId)
                ->where('is_active', true)
                ->count()
            : 0;

        $categoryPayload = $categories->map(function (object $cat) use ($aggByCategory, $previewsByCategory, $slotsByCategoryId): array {
            $catId = (string) $cat->id;
            $counts = $aggByCategory[$catId] ?? [
                'total_items' => 0,
                'available_items' => 0,
                'unavailable_items' => 0,
                'low_stock_items' => 0,
            ];
            $status = (string) ($cat->status ?: 'active');
            $onlineVisible = (bool) ($cat->online_visible ?? true);
            $isVisible = $onlineVisible && $status === 'active';
            $slotLabels = $slotsByCategoryId[$catId] ?? [];

            if ($slotLabels !== []) {
                $availabilityLabel = count($slotLabels) <= 2
                    ? implode(', ', $slotLabels)
                    : $slotLabels[0].' +'.(count($slotLabels) - 1).' more';
            } elseif (! $isVisible) {
                $availabilityLabel = 'Hidden from online store';
            } else {
                $availabilityLabel = 'Always available';
            }

            $slugSource = trim((string) ($cat->code ?: $cat->name));

            return [
                'id' => $catId,
                'parent_id' => $cat->parent_id ? (string) $cat->parent_id : null,
                'name' => (string) $cat->name,
                'code' => (string) ($cat->code ?? ''),
                'slug' => Str::slug($slugSource) ?: Str::slug((string) $cat->name),
                'image' => is_string($cat->image) && trim($cat->image) !== '' ? trim($cat->image) : null,
                'status' => $status,
                'is_visible' => $isVisible,
                'online_visible' => $onlineVisible,
                'sort_order' => (int) ($cat->sort_order ?? 0),
                'availability_label' => $availabilityLabel,
                'total_items' => $counts['total_items'],
                'available_items' => $counts['available_items'],
                'unavailable_items' => $counts['unavailable_items'],
                'low_stock_items' => $counts['low_stock_items'],
                'preview_items' => $previewsByCategory[$catId] ?? [],
            ];
        })->values()->all();

        return ApiResponse::ok([
            'stats' => [
                'categories_count' => $categories->count(),
                'products_count' => $productsCount,
                'unavailable_count' => $unavailableCount,
                'low_stock_count' => $lowStockCount,
                'brands_count' => $brandsCount,
                'active_upsell_rules_count' => $activeUpsellRulesCount,
                'time_slots_count' => $timeSlotsCount,
            ],
            'categories' => $categoryPayload,
            'uncategorized' => [
                'total_items' => $uncatTotals['total_items'],
                'available_items' => $uncatTotals['available_items'],
                'unavailable_items' => $uncatTotals['unavailable_items'],
                'low_stock_items' => $uncatTotals['low_stock_items'],
                'preview_items' => $uncatPreviews,
            ],
        ]);
    }

    public function reorderCategories(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $data = $request->validate([
            'category_ids' => ['required', 'array', 'min:1'],
            'category_ids.*' => ['required', 'uuid'],
        ]);

        $orderedIds = array_values(array_unique(array_map('strval', $data['category_ids'])));
        $now = now();
        $updatedCount = 0;

        DB::transaction(function () use ($tenantId, $orderedIds, $now, &$updatedCount): void {
            foreach ($orderedIds as $index => $catId) {
                $affected = DB::table('tenant_categories')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $catId)
                    ->update([
                        'sort_order' => $index + 1,
                        'updated_at' => $now,
                    ]);
                $updatedCount += $affected;
            }
        });

        return ApiResponse::ok([
            'reordered' => true,
            'updated_count' => $updatedCount,
            'category_ids' => $orderedIds,
        ]);
    }

    public function reorderItems(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $data = $request->validate([
            'item_ids' => ['required', 'array', 'min:1'],
            'item_ids.*' => ['required', 'uuid'],
            'category_id' => ['nullable', 'uuid'],
        ]);

        $orderedIds = array_values(array_unique(array_map('strval', $data['item_ids'])));
        $categoryId = ! empty($data['category_id']) ? (string) $data['category_id'] : null;
        $now = now();
        $updatedCount = 0;

        if (Schema::hasColumn('store_items', 'sort_order')) {
            DB::transaction(function () use ($storeModel, $orderedIds, $categoryId, $now, &$updatedCount): void {
                foreach ($orderedIds as $index => $itemId) {
                    $query = DB::table('store_items')
                        ->where('tenant_id', $storeModel->tenant_id)
                        ->where('store_id', $storeModel->id)
                        ->where('id', $itemId)
                        ->whereNull('deleted_at');

                    if ($categoryId !== null) {
                        $query->where('category_id', $categoryId);
                    }

                    $affected = $query->update([
                        'sort_order' => $index + 1,
                        'updated_at' => $now,
                    ]);
                    $updatedCount += $affected;
                }
            });
        }

        return ApiResponse::ok([
            'reordered' => true,
            'updated_count' => $updatedCount,
            'item_ids' => $orderedIds,
            'category_id' => $categoryId,
        ]);
    }

    private function resolveTenantId(Request $request): string
    {
        return (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: ''
        );
    }

    private function resolveStore(Request $request, string $storeId): Store|JsonResponse
    {
        if (! Str::isUuid($storeId)) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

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

        $effectiveTenantId = $this->resolveTenantId($request);
        if ((string) $store->tenant_id !== $effectiveTenantId) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $effectiveTenantId)) {
            return $denied;
        }

        return $store;
    }
}
