<?php

namespace App\Modules\Warehouse\Services;

use App\Modules\Warehouse\Models\WarehouseDepartment;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class WarehouseRoutingService
{
    /**
     * Return active default department for a store, ensuring one is marked default if any exist.
     */
    public function ensureDefaultDepartment(string $tenantId, string $storeId): ?WarehouseDepartment
    {
        $departments = WarehouseDepartment::withoutTenancy()
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->orderBy('sort_order')
            ->orderBy('created_at')
            ->get();

        if ($departments->isEmpty()) {
            return null;
        }

        $default = $departments->first(fn (WarehouseDepartment $d) => $d->is_default && $d->is_active)
            ?? $departments->first(fn (WarehouseDepartment $d) => $d->is_default);

        if ($default) {
            return $default;
        }

        $candidate = $departments->first(fn (WarehouseDepartment $d) => $d->is_active) ?? $departments->first();
        if ($candidate) {
            $candidate->is_default = true;
            $candidate->save();
        }

        return $candidate;
    }

    /**
     * Resolve effective warehouse department metadata for a list of store_item_ids.
     * Precedence: active product override > active category default > active branch default > first active department.
     *
     * @param  list<string>  $storeItemIds
     * @return array<string, array{department_id: string, department_name: string, counter_name: string, code: ?string, zone: ?string, printer_id: ?string, sort_order: int, is_override: bool}>
     */
    public function resolveForItems(string $storeId, array $storeItemIds, ?string $channel = null): array
    {
        $uniqueIds = array_values(array_unique(array_filter(array_map('strval', $storeItemIds))));
        if ($uniqueIds === []) {
            return [];
        }

        $departments = DB::table('warehouse_departments')
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->orderBy('created_at')
            ->get();

        if ($departments->isEmpty()) {
            return [];
        }

        $channelFiltered = $departments->filter(function ($dept) use ($channel) {
            if ($channel === 'pos' || $channel === 'counter') {
                return (bool) $dept->accepts_pos;
            }
            if ($channel === 'online' || $channel === 'kiosk') {
                return (bool) $dept->accepts_online;
            }

            return true;
        })->values();

        $activeDepts = $channelFiltered->isNotEmpty() ? $channelFiltered : $departments;
        $deptById = $activeDepts->keyBy('id');

        $defaultDept = $activeDepts->first(fn ($d) => (bool) $d->is_default)
            ?? $departments->first(fn ($d) => (bool) $d->is_default)
            ?? $activeDepts->first();

        $routes = DB::table('warehouse_department_routes')
            ->where('store_id', $storeId)
            ->get(['department_id', 'target_type', 'target_id']);

        $productRoutes = [];
        $categoryRoutes = [];
        foreach ($routes as $route) {
            $deptId = (string) $route->department_id;
            if (! $deptById->has($deptId)) {
                continue;
            }
            if ($route->target_type === 'product') {
                $productRoutes[(string) $route->target_id] = $deptId;
            } elseif ($route->target_type === 'category') {
                $categoryRoutes[(string) $route->target_id] = $deptId;
            }
        }

        $localItems = DB::table('store_items')
            ->where('store_id', $storeId)
            ->whereIn('id', $uniqueIds)
            ->get(['id', 'category_id']);

        $itemCategories = [];
        $mappedItemIds = [];
        foreach ($localItems as $li) {
            $lid = (string) $li->id;
            $itemCategories[$lid] = $li->category_id ? (string) $li->category_id : '';
            $mappedItemIds[$lid] = $lid;
        }

        // Cross-store resolution: when an online order is placed on Retail Store A and allocated
        // to Warehouse W, order_lines.store_item_id references Store A. Map them cleanly to Warehouse W's
        // corresponding items via master_product_id or sku so product & category routing still resolves.
        $missingIds = array_values(array_diff($uniqueIds, array_keys($mappedItemIds)));
        if ($missingIds !== []) {
            $foreignItems = DB::table('store_items')
                ->whereIn('id', $missingIds)
                ->get(['id', 'master_product_id', 'sku', 'category_id']);

            $foreignMasterIds = $foreignItems->pluck('master_product_id')->filter()->unique()->values()->all();
            $foreignSkus = $foreignItems->pluck('sku')->filter()->unique()->values()->all();

            $whByMaster = $foreignMasterIds !== []
                ? DB::table('store_items')
                    ->where('store_id', $storeId)
                    ->whereIn('master_product_id', $foreignMasterIds)
                    ->get(['id', 'master_product_id', 'category_id'])
                    ->keyBy('master_product_id')
                : collect();

            $foreignSkusLower = $foreignItems->pluck('sku')
                ->filter()
                ->map(fn ($s) => strtolower((string) $s))
                ->unique()
                ->values()
                ->all();

            $whBySku = $foreignSkusLower !== []
                ? DB::table('store_items')
                    ->where('store_id', $storeId)
                    ->whereIn(DB::raw('LOWER(sku)'), $foreignSkusLower)
                    ->get(['id', 'sku', 'category_id'])
                    ->keyBy(fn ($row) => strtolower((string) $row->sku))
                : collect();

            foreach ($foreignItems as $fi) {
                $fid = (string) $fi->id;
                $match = ($fi->master_product_id ? $whByMaster->get($fi->master_product_id) : null)
                    ?? ($fi->sku ? $whBySku->get(strtolower((string) $fi->sku)) : null);
                $mappedItemIds[$fid] = $match ? (string) $match->id : $fid;
                $catId = $match?->category_id ?? $fi->category_id;
                $itemCategories[$fid] = $catId ? (string) $catId : '';
            }
        }

        $resolved = [];
        foreach ($uniqueIds as $itemId) {
            $isOverride = false;
            $dept = null;
            $effectiveItemId = $mappedItemIds[$itemId] ?? $itemId;

            if (isset($productRoutes[$itemId]) && $deptById->has($productRoutes[$itemId])) {
                $dept = $deptById->get($productRoutes[$itemId]);
                $isOverride = true;
            } elseif (isset($productRoutes[$effectiveItemId]) && $deptById->has($productRoutes[$effectiveItemId])) {
                $dept = $deptById->get($productRoutes[$effectiveItemId]);
                $isOverride = true;
            } else {
                $catId = (string) ($itemCategories[$itemId] ?? '');
                if ($catId !== '' && isset($categoryRoutes[$catId]) && $deptById->has($categoryRoutes[$catId])) {
                    $dept = $deptById->get($categoryRoutes[$catId]);
                }
            }

            $dept = $dept ?? $defaultDept;
            if (! $dept) {
                continue;
            }

            $resolved[$itemId] = [
                'department_id' => (string) $dept->id,
                'department_name' => (string) $dept->name,
                'counter_name' => (string) $dept->counter_name,
                'code' => $dept->code !== null ? (string) $dept->code : null,
                'zone' => $dept->zone !== null ? (string) $dept->zone : null,
                'printer_id' => $dept->printer_id !== null ? (string) $dept->printer_id : null,
                'backup_printer_id' => property_exists($dept, 'backup_printer_id') && $dept->backup_printer_id !== null
                    ? (string) $dept->backup_printer_id
                    : null,
                'sort_order' => (int) ($dept->sort_order ?? 0),
                'is_override' => $isOverride,
            ];
        }

        return $resolved;
    }

    /**
     * Group sale/order lines into ordered warehouse department buckets for ticket printing.
     *
     * @param  Collection<int, object>  $lines
     * @return list<array{department_id: string, department_name: string, counter_name: string, code: ?string, zone: ?string, printer_id: ?string, sort_order: int, items: list<array<string, string>>}>
     */
    public function groupLinesByDepartment(string $storeId, Collection $lines, string $channel = 'pos', ?string $onlyDepartmentId = null): array
    {
        $itemIds = $lines->pluck('store_item_id')->filter()->map(fn ($v) => (string) $v)->values()->all();
        $resolvedMap = $this->resolveForItems($storeId, $itemIds, $channel);

        if ($resolvedMap === []) {
            return [];
        }

        $fallbackDept = DB::table('warehouse_departments')
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->orderByDesc('is_default')
            ->orderBy('sort_order')
            ->orderBy('created_at')
            ->first();

        $buckets = [];
        foreach ($lines as $line) {
            $itemId = (string) ($line->store_item_id ?? '');
            $deptInfo = ($itemId !== '' && isset($resolvedMap[$itemId])) ? $resolvedMap[$itemId] : null;

            if (! $deptInfo && $fallbackDept) {
                $deptInfo = [
                    'department_id' => (string) $fallbackDept->id,
                    'department_name' => (string) $fallbackDept->name,
                    'counter_name' => (string) $fallbackDept->counter_name,
                    'code' => $fallbackDept->code !== null ? (string) $fallbackDept->code : null,
                    'zone' => $fallbackDept->zone !== null ? (string) $fallbackDept->zone : null,
                    'printer_id' => $fallbackDept->printer_id !== null ? (string) $fallbackDept->printer_id : null,
                    'backup_printer_id' => property_exists($fallbackDept, 'backup_printer_id') && $fallbackDept->backup_printer_id !== null
                        ? (string) $fallbackDept->backup_printer_id
                        : null,
                    'sort_order' => (int) ($fallbackDept->sort_order ?? 0),
                    'is_override' => false,
                ];
            }

            if (! $deptInfo) {
                continue;
            }

            if ($onlyDepartmentId !== null && $onlyDepartmentId !== '' && $deptInfo['department_id'] !== $onlyDepartmentId) {
                continue;
            }

            $key = $deptInfo['department_id'];
            if (! isset($buckets[$key])) {
                $buckets[$key] = [
                    'department_id' => $deptInfo['department_id'],
                    'department_name' => $deptInfo['department_name'],
                    'counter_name' => $deptInfo['counter_name'],
                    'code' => $deptInfo['code'],
                    'zone' => $deptInfo['zone'],
                    'printer_id' => $deptInfo['printer_id'],
                    'backup_printer_id' => $deptInfo['backup_printer_id'] ?? null,
                    'sort_order' => $deptInfo['sort_order'],
                    'items' => [],
                ];
            }

            $name = (string) ($line->name_snapshot ?? $line->description_snapshot ?? 'Item');
            $qtyNum = (float) ($line->qty ?? 1);
            $qty = fmod($qtyNum, 1.0) === 0.0 ? (string) (int) $qtyNum : rtrim(rtrim(number_format($qtyNum, 3, '.', ''), '0'), '.');
            $amountPaise = isset($line->line_total_paise)
                ? (int) $line->line_total_paise
                : (int) round($qtyNum * ((int) ($line->unit_price_paise ?? 0)));

            $buckets[$key]['items'][] = [
                'name' => $name,
                'qty' => $qty,
                'amount' => '₹'.number_format($amountPaise / 100, 2),
            ];
        }

        $result = array_values($buckets);
        usort($result, fn ($a, $b) => $a['sort_order'] <=> $b['sort_order']);

        return $result;
    }

    /**
     * Compute exact category & product override counts per department (no double-counting overridden products).
     *
     * @return array<string, array{categories_count: int, product_overrides_count: int, routed_products_count: int, category_ids: list<string>, product_ids: list<string>}>
     */
    public function computeDepartmentStats(string $tenantId, string $storeId): array
    {
        $departments = DB::table('warehouse_departments')
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->pluck('id')
            ->all();

        $stats = [];
        foreach ($departments as $deptId) {
            $stats[(string) $deptId] = [
                'categories_count' => 0,
                'product_overrides_count' => 0,
                'routed_products_count' => 0,
                'category_ids' => [],
                'product_ids' => [],
            ];
        }

        $routes = DB::table('warehouse_department_routes')
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->get(['department_id', 'target_type', 'target_id']);

        $categoryToDept = [];
        $productToDept = [];

        foreach ($routes as $route) {
            $deptId = (string) $route->department_id;
            if (! isset($stats[$deptId])) {
                continue;
            }
            $targetId = (string) $route->target_id;
            if ($route->target_type === 'category') {
                $categoryToDept[$targetId] = $deptId;
                $stats[$deptId]['categories_count']++;
                $stats[$deptId]['category_ids'][] = $targetId;
            } elseif ($route->target_type === 'product') {
                $productToDept[$targetId] = $deptId;
                $stats[$deptId]['product_overrides_count']++;
                $stats[$deptId]['product_ids'][] = $targetId;
            }
        }

        $items = DB::table('store_items')
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where(function ($q): void {
                $q->whereNull('status')->orWhere('status', '!=', 'inactive');
            })
            ->get(['id', 'category_id']);

        foreach ($items as $item) {
            $itemId = (string) $item->id;
            if (isset($productToDept[$itemId])) {
                $deptId = $productToDept[$itemId];
                if (isset($stats[$deptId])) {
                    $stats[$deptId]['routed_products_count']++;
                }

                continue;
            }

            $catId = (string) ($item->category_id ?? '');
            if ($catId !== '' && isset($categoryToDept[$catId])) {
                $deptId = $categoryToDept[$catId];
                if (isset($stats[$deptId])) {
                    $stats[$deptId]['routed_products_count']++;
                }
            }
        }

        return $stats;
    }
}
