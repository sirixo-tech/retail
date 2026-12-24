<?php

namespace App\Modules\Warehouse\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\OpeningStockService;
use App\Modules\Printing\Models\Printer;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Warehouse\Models\WarehouseDepartment;
use App\Modules\Warehouse\Models\WarehouseDepartmentRoute;
use App\Modules\Warehouse\Services\WarehouseRoutingService;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class WarehouseController
{
    public function __construct(
        private WarehouseRoutingService $routingService,
    ) {}

    /**
     * POST /api/v1/warehouses/{warehouse}/quick-restock
     * 1-Click Quick Restock Shelf (Backroom / Warehouse -> Linked Retail Store):
     * Atomically creates a completed internal stock_transfer and posts balanced
     * double-entry transfer_out / transfer_in stock ledger movements.
     */
    public function quickRestock(Request $request, string $warehouse): JsonResponse
    {
        $tenantId = (string) ($request->hasSession() ? ($request->session()->get('tenant_id') ?: '') : '');
        if ($tenantId === '') {
            $tenantId = (string) ($request->attributes->get('token_tenant_id') ?: '');
        }
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $warehouseModel = Store::query()
            ->where('id', $warehouse)
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->first();
        if (! $warehouseModel) {
            return ApiResponse::error('resource.not_found', 'Warehouse not found.', 404);
        }
        if (! in_array((string) ($warehouseModel->location_role ?? 'store'), ['warehouse', 'dark_store'], true)) {
            return ApiResponse::error('validation.not_a_warehouse', 'Quick Restock source must be an active warehouse or backroom.', 422);
        }

        $permResolver = app(PermissionResolver::class);
        if ($denied = $permResolver->assertStoreAllowed($request, (string) $warehouseModel->id, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'target_store_id' => ['nullable', 'uuid'],
            'lines' => ['required', 'array', 'min:1', 'max:200'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $targetStore = null;
        if (! empty($data['target_store_id'])) {
            $targetStore = Store::query()
                ->where('id', (string) $data['target_store_id'])
                ->where('tenant_id', $tenantId)
                ->where('status', 'active')
                ->where(fn ($q) => $q->whereNull('location_role')->orWhere('location_role', 'store'))
                ->first();
            if (! $targetStore || (string) $targetStore->id === (string) $warehouseModel->id) {
                return ApiResponse::error(
                    'validation.invalid_target_store',
                    'Target retail store was not found or is not an active retail store.',
                    422
                );
            }
        } else {
            $linkedStoreId = null;
            if (Schema::hasTable('warehouse_store_links')) {
                $linkedStoreId = DB::table('warehouse_store_links as wsl')
                    ->join('stores as s', 's.id', '=', 'wsl.store_id')
                    ->where('wsl.tenant_id', $tenantId)
                    ->where('wsl.warehouse_id', $warehouseModel->id)
                    ->whereNull('s.deleted_at')
                    ->where('s.status', 'active')
                    ->where(fn ($q) => $q->whereNull('s.location_role')->orWhere('s.location_role', 'store'))
                    ->orderByDesc('wsl.is_default')
                    ->orderBy('wsl.priority')
                    ->orderBy('wsl.created_at')
                    ->value('s.id');
            }
            if ($linkedStoreId) {
                $targetStore = Store::query()
                    ->where('id', (string) $linkedStoreId)
                    ->where('tenant_id', $tenantId)
                    ->where('status', 'active')
                    ->first();
            }
            if (! $targetStore) {
                return ApiResponse::error(
                    'warehouse.no_linked_store',
                    'No linked active retail store found for this warehouse. Provide target_store_id or link a retail store first.',
                    422
                );
            }
        }

        if ($denied = $permResolver->assertStoreAllowed($request, (string) $targetStore->id, $tenantId)) {
            return $denied;
        }

        // Aggregate duplicate store_item_id lines while preserving deterministic lock order
        /** @var array<string, float> $qtyByItem */
        $qtyByItem = [];
        foreach ($data['lines'] as $line) {
            $itemId = (string) $line['store_item_id'];
            $qtyByItem[$itemId] = ($qtyByItem[$itemId] ?? 0.0) + (float) $line['qty'];
        }
        ksort($qtyByItem);

        $rawNotes = trim((string) ($data['notes'] ?? ''));
        $restockNote = 'Quick Restock Shelf (Backroom → Store)'.($rawNotes !== '' ? " · {$rawNotes}" : '');
        $actorId = $request->user()?->id ? (string) $request->user()->id : null;

        try {
            $result = DB::transaction(function () use (
                $tenantId,
                $warehouseModel,
                $targetStore,
                $qtyByItem,
                $restockNote,
                $actorId
            ): array {
                /** @var array<string, array{source: StoreItem, qty: float}> $verifiedLines */
                $verifiedLines = [];
                foreach ($qtyByItem as $itemId => $qty) {
                    $sourceItem = StoreItem::query()
                        ->where('tenant_id', $tenantId)
                        ->where('store_id', $warehouseModel->id)
                        ->whereNull('deleted_at')
                        ->find($itemId);
                    if (! $sourceItem) {
                        throw new RuntimeException('validation.invalid_item');
                    }

                    $balance = DB::table('stock_balances')
                        ->where('store_id', $warehouseModel->id)
                        ->where('store_item_id', $sourceItem->id)
                        ->lockForUpdate()
                        ->first();
                    $available = $balance ? ((float) $balance->on_hand - (float) $balance->reserved) : 0.0;
                    if ((bool) $sourceItem->track_stock && ($available + 0.0001 < $qty)) {
                        throw new RuntimeException('conflict.insufficient_stock');
                    }

                    $verifiedLines[$itemId] = [
                        'source' => $sourceItem,
                        'qty' => $qty,
                    ];
                }

                $now = now();
                $transferId = (string) Str::uuid7();
                $seq = DB::table('stock_transfers')->where('tenant_id', $tenantId)->count() + 1;
                $transferNumber = 'TR-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);
                if (Schema::hasColumn('stock_transfers', 'transfer_number')) {
                    while (DB::table('stock_transfers')->where('tenant_id', $tenantId)->where('transfer_number', $transferNumber)->exists()) {
                        $seq++;
                        $transferNumber = 'TR-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);
                    }
                }

                $header = [
                    'id' => $transferId,
                    'tenant_id' => $tenantId,
                    'from_store_id' => $warehouseModel->id,
                    'to_store_id' => $targetStore->id,
                    'status' => 'received',
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
                if (Schema::hasColumn('stock_transfers', 'transfer_number')) {
                    $header['transfer_number'] = $transferNumber;
                }
                if (Schema::hasColumn('stock_transfers', 'dispatched_at')) {
                    $header['dispatched_at'] = $now;
                }
                if (Schema::hasColumn('stock_transfers', 'received_at')) {
                    $header['received_at'] = $now;
                }
                if (Schema::hasColumn('stock_transfers', 'approved_at')) {
                    $header['approved_at'] = $now;
                    $header['approved_by'] = $actorId;
                }
                if (Schema::hasColumn('stock_transfers', 'picked_at')) {
                    $header['picked_at'] = $now;
                }
                if (Schema::hasColumn('stock_transfers', 'transfer_type')) {
                    $header['transfer_type'] = 'replenishment';
                }
                if (Schema::hasColumn('stock_transfers', 'discrepancy_status')) {
                    $header['discrepancy_status'] = 'none';
                }
                if (Schema::hasColumn('stock_transfers', 'notes')) {
                    $header['notes'] = $restockNote;
                }
                if (Schema::hasColumn('stock_transfers', 'variance_notes')) {
                    $header['variance_notes'] = $restockNote;
                }

                DB::table('stock_transfers')->insert($header);

                $provisioner = app(OpeningStockService::class);
                $postStock = app(PostStock::class);
                $hasRequestedQty = Schema::hasColumn('stock_transfer_lines', 'requested_qty');
                $hasDispatchedQty = Schema::hasColumn('stock_transfer_lines', 'dispatched_qty');
                $hasReceivedQty = Schema::hasColumn('stock_transfer_lines', 'received_qty');
                $hasVarianceQty = Schema::hasColumn('stock_transfer_lines', 'variance_qty');
                $hasBatchAllocsCol = Schema::hasColumn('stock_transfer_lines', 'batch_allocations_json');
                $hasBatchesTable = Schema::hasTable('stock_batches');

                $totalQty = 0.0;
                foreach ($verifiedLines as $entry) {
                    $sourceItem = $entry['source'];
                    $qty = $entry['qty'];
                    $totalQty += $qty;

                    $destItem = $provisioner->resolveOrProvisionItem($targetStore, $sourceItem);

                    // Carry over FEFO stock_batches from warehouse/backroom to linked retail store (excluding expired batches)
                    $batchAllocations = [];
                    if ($hasBatchesTable) {
                        $todayDate = now()->toDateString();
                        $sourceBatches = DB::table('stock_batches')
                            ->where('tenant_id', $tenantId)
                            ->where('store_item_id', $sourceItem->id)
                            ->where('status', 'active')
                            ->where('qty_remaining', '>', 0)
                            ->where(function ($q) use ($todayDate): void {
                                $q->whereNull('expiry_date')->orWhere('expiry_date', '>=', $todayDate);
                            })
                            ->orderByRaw('expiry_date ASC NULLS LAST, created_at ASC')
                            ->lockForUpdate()
                            ->get();

                        $remainingToMove = $qty;
                        foreach ($sourceBatches as $srcBatch) {
                            if ($remainingToMove <= 0.0001) {
                                break;
                            }
                            $srcRem = (float) $srcBatch->qty_remaining;
                            $take = min($srcRem, $remainingToMove);
                            if ($take <= 0.0001) {
                                continue;
                            }

                            $nextSrcRem = max(0.0, $srcRem - $take);
                            $srcBatchUpdate = [
                                'qty_remaining' => $nextSrcRem <= 0.0001 ? 0.0 : $nextSrcRem,
                                'updated_at' => $now,
                            ];
                            if ($nextSrcRem <= 0.0001) {
                                $srcBatchUpdate['status'] = 'depleted';
                            }
                            DB::table('stock_batches')->where('id', $srcBatch->id)->update($srcBatchUpdate);

                            $bNum = (string) $srcBatch->batch_number;
                            $existingDestBatch = DB::table('stock_batches')
                                ->where('tenant_id', $tenantId)
                                ->where('store_item_id', $destItem->id)
                                ->where('batch_number', $bNum)
                                ->lockForUpdate()
                                ->first();

                            if ($existingDestBatch) {
                                DB::table('stock_batches')->where('id', $existingDestBatch->id)->update([
                                    'qty_purchased' => (float) $existingDestBatch->qty_purchased + $take,
                                    'qty_remaining' => (float) $existingDestBatch->qty_remaining + $take,
                                    'expiry_date' => $existingDestBatch->expiry_date ?: ($srcBatch->expiry_date ?? null),
                                    'manufacturing_date' => $existingDestBatch->manufacturing_date ?: ($srcBatch->manufacturing_date ?? null),
                                    'cost_paise' => (int) ($srcBatch->cost_paise ?? 0) ?: (int) ($existingDestBatch->cost_paise ?? 0),
                                    'status' => $existingDestBatch->status === 'depleted' ? 'active' : $existingDestBatch->status,
                                    'updated_at' => $now,
                                ]);
                            } else {
                                DB::table('stock_batches')->insert([
                                    'id' => (string) Str::uuid7(),
                                    'tenant_id' => $tenantId,
                                    'store_item_id' => $destItem->id,
                                    'batch_number' => $bNum,
                                    'manufacturing_date' => $srcBatch->manufacturing_date ?? null,
                                    'expiry_date' => $srcBatch->expiry_date ?? null,
                                    'supplier_id' => $srcBatch->supplier_id ?? null,
                                    'purchase_id' => $srcBatch->purchase_id ?? null,
                                    'qty_purchased' => $take,
                                    'qty_remaining' => $take,
                                    'cost_paise' => (int) ($srcBatch->cost_paise ?? $sourceItem->cost_paise ?? 0),
                                    'status' => 'active',
                                    'created_at' => $now,
                                    'updated_at' => $now,
                                ]);
                            }

                            $batchAllocations[] = [
                                'batch_id' => (string) $srcBatch->id,
                                'batch_number' => $bNum,
                                'qty' => $take,
                                'expiry_date' => $srcBatch->expiry_date ?? null,
                                'manufacturing_date' => $srcBatch->manufacturing_date ?? null,
                                'cost_paise' => (int) ($srcBatch->cost_paise ?? $sourceItem->cost_paise ?? 0),
                            ];

                            $remainingToMove -= $take;
                        }
                    }

                    $lineInsert = [
                        'id' => (string) Str::uuid7(),
                        'transfer_id' => $transferId,
                        'store_item_id' => $sourceItem->id,
                        'qty' => $qty,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ];
                    if ($hasRequestedQty) {
                        $lineInsert['requested_qty'] = $qty;
                        $lineInsert['approved_qty'] = $qty;
                    }
                    if ($hasDispatchedQty) {
                        $lineInsert['dispatched_qty'] = $qty;
                    }
                    if ($hasReceivedQty) {
                        $lineInsert['received_qty'] = $qty;
                    }
                    if ($hasVarianceQty) {
                        $lineInsert['variance_qty'] = 0;
                    }
                    if ($hasBatchAllocsCol && $batchAllocations !== []) {
                        $lineInsert['batch_allocations_json'] = json_encode($batchAllocations);
                    }
                    DB::table('stock_transfer_lines')->insert($lineInsert);

                    $unitCost = $sourceItem->cost_paise ? (int) $sourceItem->cost_paise : null;
                    $prevDestOnHand = max(0.0, (float) (DB::table('stock_balances')
                        ->where('store_id', $targetStore->id)
                        ->where('store_item_id', $destItem->id)
                        ->value('on_hand') ?? 0));
                    $postStock->post(
                        item: $sourceItem,
                        qtyDelta: -1 * $qty,
                        reason: 'transfer_out',
                        unitCostPaise: $unitCost,
                        allowNegative: false,
                        referenceType: 'stock_transfer',
                        referenceId: $transferId,
                        actorId: $actorId,
                        warehouseHubId: (string) $warehouseModel->id,
                        reasonCode: 'quick_restock',
                        notes: $restockNote,
                    );
                    $postStock->post(
                        item: $destItem,
                        qtyDelta: $qty,
                        reason: 'transfer_in',
                        unitCostPaise: $unitCost,
                        allowNegative: false,
                        referenceType: 'stock_transfer',
                        referenceId: $transferId,
                        actorId: $actorId,
                        warehouseHubId: (string) $warehouseModel->id,
                        reasonCode: 'quick_restock',
                        notes: $restockNote,
                    );
                    if ($unitCost !== null && $unitCost > 0) {
                        $prevDestCost = (int) ($destItem->cost_paise ?? 0);
                        $newDestWac = ($prevDestOnHand <= 0.0001 || $prevDestCost <= 0)
                            ? $unitCost
                            : (int) round((($prevDestOnHand * $prevDestCost) + ($qty * $unitCost)) / ($prevDestOnHand + $qty));
                        DB::table('store_items')->where('id', $destItem->id)->update([
                            'cost_paise' => $newDestWac,
                            'updated_at' => $now,
                        ]);
                        $destItem->cost_paise = $newDestWac;
                    }
                }

                return [
                    'transfer_id' => $transferId,
                    'transfer_number' => $transferNumber,
                    'from_warehouse_id' => (string) $warehouseModel->id,
                    'to_store_id' => (string) $targetStore->id,
                    'lines_count' => count($verifiedLines),
                    'total_qty' => $totalQty,
                ];
            });
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'conflict.insufficient_stock') {
                return ApiResponse::error(
                    'conflict.insufficient_stock',
                    'Insufficient available stock in the warehouse/backroom to complete Quick Restock.',
                    409
                );
            }
            if ($e->getMessage() === 'validation.invalid_item') {
                return ApiResponse::error(
                    'validation.invalid_item',
                    'One or more items do not belong to this warehouse.',
                    422
                );
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        AuditLog::write($tenantId, $actorId, 'warehouse.quick_restock', $result['transfer_id'], [
            'transfer_number' => $result['transfer_number'],
            'from_warehouse_id' => $result['from_warehouse_id'],
            'to_store_id' => $result['to_store_id'],
            'lines_count' => $result['lines_count'],
            'total_qty' => $result['total_qty'],
        ]);

        return ApiResponse::ok($result, 201);
    }

    public function departments(Request $request, string $storeId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $departments = WarehouseDepartment::query()
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->orderBy('sort_order')
            ->orderBy('created_at')
            ->get();

        $printers = Printer::query()
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->orderBy('name')
            ->get();
        $printersById = $printers->keyBy('id');

        $deptStats = $this->routingService->computeDepartmentStats($tenantId, $store->id);

        $totalCategories = DB::table('tenant_categories')
            ->where('tenant_id', $tenantId)
            ->count();
        $totalProducts = DB::table('store_items')
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where(function ($q): void {
                $q->whereNull('status')->orWhere('status', '!=', 'inactive');
            })
            ->count();

        $routedCategoryIds = DB::table('warehouse_department_routes')
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->where('target_type', 'category')
            ->distinct('target_id')
            ->count('target_id');

        $productOverridesCount = DB::table('warehouse_department_routes')
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->where('target_type', 'product')
            ->distinct('target_id')
            ->count('target_id');

        $presented = $departments->map(function (WarehouseDepartment $dept) use ($printersById, $deptStats) {
            $stat = $deptStats[$dept->id] ?? [
                'categories_count' => 0,
                'product_overrides_count' => 0,
                'routed_products_count' => 0,
                'category_ids' => [],
                'product_ids' => [],
            ];
            $printer = $dept->printer_id ? $printersById->get($dept->printer_id) : null;

            return $this->presentDepartment($dept, $printer, $stat);
        })->values();

        $activeDepts = $presented->filter(fn ($d) => $d['is_active']);
        $needingPrinter = $activeDepts->filter(fn ($d) => empty($d['printer_id']))->values();
        $printersConfigured = $activeDepts->filter(fn ($d) => ! empty($d['printer_id']))->count();

        return ApiResponse::ok([
            'branch' => [
                'id' => $store->id,
                'name' => $store->name,
                'code' => $store->code,
                'lat' => $store->lat !== null ? (float) $store->lat : null,
                'lng' => $store->lng !== null ? (float) $store->lng : null,
                'accepts_online_orders' => (bool) ($store->accepts_online_orders ?? false),
                'service_radius_km' => $store->service_radius_km !== null
                    ? (float) $store->service_radius_km
                    : (isset($store->settings['warehouse']['delivery_radius_km']) ? (float) $store->settings['warehouse']['delivery_radius_km'] : null),
                'serviceable_pincodes' => $store->serviceable_pincodes
                    ?? ($store->settings['warehouse']['serviceable_pincodes'] ?? null),
                'max_concurrent_orders' => $store->max_concurrent_orders !== null ? (int) $store->max_concurrent_orders : null,
                'online_routing_priority' => $store->online_routing_priority !== null ? (int) $store->online_routing_priority : 100,
            ],
            'stats' => [
                'total_departments' => $presented->count(),
                'active_departments' => $activeDepts->count(),
                'printers_configured' => $printersConfigured,
                'departments_needing_printer' => $needingPrinter->count(),
                'categories_routed' => $routedCategoryIds,
                'total_categories' => $totalCategories,
                'product_overrides' => $productOverridesCount,
                'total_products' => $totalProducts,
            ],
            'departments' => $presented,
            'departments_needing_printer' => $needingPrinter->map(fn ($d) => [
                'id' => $d['id'],
                'name' => $d['name'],
                'counter_name' => $d['counter_name'],
                'code' => $d['code'],
            ])->values(),
            'printers' => $printers->map(fn (Printer $p) => [
                'id' => $p->id,
                'name' => $p->name,
                'transport' => $p->transport,
                'driver' => $p->driver,
                'status' => $p->status,
                'is_active' => (bool) ($p->is_active ?? ($p->connection_params['active'] ?? true)),
                'is_default' => (bool) ($p->is_default ?? ($p->connection_params['is_default'] ?? false)),
                'is_pos_receipt' => (bool) ($p->is_pos_receipt ?? ($p->connection_params['pos_receipt'] ?? true)),
                'connection_params' => $p->connection_params,
            ])->values(),
        ]);
    }

    public function storeDepartment(Request $request, string $storeId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'counter_name' => ['required', 'string', 'max:100'],
            'code' => ['nullable', 'string', 'max:24'],
            'zone' => ['nullable', 'string', 'max:80'],
            'sort_order' => ['nullable', 'integer', 'min:0', 'max:9999'],
            'is_active' => ['nullable', 'boolean'],
            'is_default' => ['nullable', 'boolean'],
            'accepts_pos' => ['nullable', 'boolean'],
            'accepts_online' => ['nullable', 'boolean'],
            'printer_id' => ['nullable', 'uuid'],
            'backup_printer_id' => ['nullable', 'uuid'],
        ]);

        $printer = null;
        if (! empty($data['printer_id'])) {
            $printer = Printer::query()
                ->where('id', $data['printer_id'])
                ->where('store_id', $store->id)
                ->where('tenant_id', $tenantId)
                ->first();
            if (! $printer) {
                return ApiResponse::error('validation.failed', 'Selected printer does not belong to this branch.', 422);
            }
        }
        if (! empty($data['backup_printer_id'])) {
            $validBackup = Printer::query()
                ->where('id', $data['backup_printer_id'])
                ->where('store_id', $store->id)
                ->where('tenant_id', $tenantId)
                ->exists();
            if (! $validBackup) {
                return ApiResponse::error('validation.failed', 'Selected backup printer does not belong to this branch.', 422);
            }
        }

        $code = strtoupper(trim((string) ($data['code'] ?? '')));
        if ($code === '') {
            $count = WarehouseDepartment::query()->withTrashed()->where('store_id', $store->id)->count();
            $idx = $count + 1;
            $code = 'WH'.$idx;
            while (WarehouseDepartment::query()->where('store_id', $store->id)->where('code', $code)->exists()) {
                $idx++;
                $code = 'WH'.$idx;
            }
        }

        $department = DB::transaction(function () use ($tenantId, $store, $data, $code) {
            $existingCount = WarehouseDepartment::query()->where('store_id', $store->id)->count();
            $makeDefault = (bool) ($data['is_default'] ?? false) || $existingCount === 0;

            if ($makeDefault) {
                WarehouseDepartment::query()
                    ->where('store_id', $store->id)
                    ->update(['is_default' => false]);
            }

            return WarehouseDepartment::query()->create([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'name' => trim($data['name']),
                'counter_name' => trim($data['counter_name']),
                'code' => $code,
                'zone' => isset($data['zone']) && trim((string) $data['zone']) !== '' ? trim((string) $data['zone']) : null,
                'printer_id' => $data['printer_id'] ?? null,
                'backup_printer_id' => $data['backup_printer_id'] ?? null,
                'sort_order' => (int) ($data['sort_order'] ?? 0),
                'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : true,
                'is_default' => $makeDefault,
                'accepts_pos' => array_key_exists('accepts_pos', $data) ? (bool) $data['accepts_pos'] : true,
                'accepts_online' => array_key_exists('accepts_online', $data) ? (bool) $data['accepts_online'] : true,
            ]);
        });

        return ApiResponse::ok($this->presentDepartment($department, $printer, [
            'categories_count' => 0,
            'product_overrides_count' => 0,
            'routed_products_count' => 0,
            'category_ids' => [],
            'product_ids' => [],
        ]), 201);
    }

    public function updateDepartment(Request $request, string $storeId, string $departmentId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $department = WarehouseDepartment::query()
            ->where('id', $departmentId)
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $department) {
            return ApiResponse::error('resource.not_found', 'Warehouse department not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:100'],
            'counter_name' => ['sometimes', 'required', 'string', 'max:100'],
            'code' => ['sometimes', 'nullable', 'string', 'max:24'],
            'zone' => ['sometimes', 'nullable', 'string', 'max:80'],
            'sort_order' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:9999'],
            'is_active' => ['sometimes', 'boolean'],
            'is_default' => ['sometimes', 'boolean'],
            'accepts_pos' => ['sometimes', 'boolean'],
            'accepts_online' => ['sometimes', 'boolean'],
            'printer_id' => ['sometimes', 'nullable', 'uuid'],
            'backup_printer_id' => ['sometimes', 'nullable', 'uuid'],
        ]);

        if (array_key_exists('printer_id', $data) && ! empty($data['printer_id'])) {
            $validPrinter = Printer::query()
                ->where('id', $data['printer_id'])
                ->where('store_id', $store->id)
                ->where('tenant_id', $tenantId)
                ->exists();
            if (! $validPrinter) {
                return ApiResponse::error('validation.failed', 'Selected printer does not belong to this branch.', 422);
            }
        }
        if (array_key_exists('backup_printer_id', $data) && ! empty($data['backup_printer_id'])) {
            $validBackup = Printer::query()
                ->where('id', $data['backup_printer_id'])
                ->where('store_id', $store->id)
                ->where('tenant_id', $tenantId)
                ->exists();
            if (! $validBackup) {
                return ApiResponse::error('validation.failed', 'Selected backup printer does not belong to this branch.', 422);
            }
        }

        DB::transaction(function () use ($department, $store, $data) {
            if (array_key_exists('name', $data)) {
                $department->name = trim((string) $data['name']);
            }
            if (array_key_exists('counter_name', $data)) {
                $department->counter_name = trim((string) $data['counter_name']);
            }
            if (array_key_exists('code', $data)) {
                $cleanCode = strtoupper(trim((string) ($data['code'] ?? '')));
                $department->code = $cleanCode !== '' ? $cleanCode : null;
            }
            if (array_key_exists('zone', $data)) {
                $cleanZone = trim((string) ($data['zone'] ?? ''));
                $department->zone = $cleanZone !== '' ? $cleanZone : null;
            }
            if (array_key_exists('sort_order', $data)) {
                $department->sort_order = (int) ($data['sort_order'] ?? 0);
            }
            if (array_key_exists('is_active', $data)) {
                $department->is_active = (bool) $data['is_active'];
            }
            if (array_key_exists('accepts_pos', $data)) {
                $department->accepts_pos = (bool) $data['accepts_pos'];
            }
            if (array_key_exists('accepts_online', $data)) {
                $department->accepts_online = (bool) $data['accepts_online'];
            }
            if (array_key_exists('printer_id', $data)) {
                $department->printer_id = $data['printer_id'] ?: null;
            }
            if (array_key_exists('backup_printer_id', $data)) {
                $department->backup_printer_id = $data['backup_printer_id'] ?: null;
            }
            if (array_key_exists('is_default', $data)) {
                if ($data['is_default']) {
                    WarehouseDepartment::query()
                        ->where('store_id', $store->id)
                        ->where('id', '!=', $department->id)
                        ->update(['is_default' => false]);
                    $department->is_default = true;
                } else {
                    $department->is_default = false;
                }
            }

            $department->save();
        });

        $printer = $department->printer_id ? Printer::query()->find($department->printer_id) : null;
        $stats = $this->routingService->computeDepartmentStats($tenantId, $store->id);

        return ApiResponse::ok($this->presentDepartment($department, $printer, $stats[$department->id] ?? [
            'categories_count' => 0,
            'product_overrides_count' => 0,
            'routed_products_count' => 0,
            'category_ids' => [],
            'product_ids' => [],
        ]));
    }

    public function destroyDepartment(Request $request, string $storeId, string $departmentId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $department = WarehouseDepartment::query()
            ->where('id', $departmentId)
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $department) {
            return ApiResponse::error('resource.not_found', 'Warehouse department not found.', 404);
        }

        $promotedId = DB::transaction(function () use ($department, $store) {
            $wasDefault = (bool) $department->is_default;
            WarehouseDepartmentRoute::query()
                ->where('department_id', $department->id)
                ->delete();

            $department->is_default = false;
            $department->save();
            $department->delete();

            if (! $wasDefault) {
                return null;
            }

            $next = WarehouseDepartment::query()
                ->where('store_id', $store->id)
                ->orderByDesc('is_active')
                ->orderBy('sort_order')
                ->orderBy('created_at')
                ->first();

            if ($next) {
                $next->is_default = true;
                $next->save();

                return $next->id;
            }

            return null;
        });

        return ApiResponse::ok([
            'deleted' => true,
            'promoted_default_id' => $promotedId,
        ]);
    }

    public function routing(Request $request, string $storeId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $departments = WarehouseDepartment::query()
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->orderBy('sort_order')
            ->orderBy('created_at')
            ->get();
        $deptById = $departments->keyBy('id');
        $defaultDept = $departments->first(fn ($d) => $d->is_default && $d->is_active)
            ?? $departments->first(fn ($d) => $d->is_active)
            ?? $departments->first();

        $printersById = Printer::query()
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->get()
            ->keyBy('id');

        $routes = WarehouseDepartmentRoute::query()
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->get();

        $categoryRoutes = [];
        $productRoutes = [];
        foreach ($routes as $route) {
            if ($route->target_type === 'category') {
                $categoryRoutes[(string) $route->target_id] = (string) $route->department_id;
            } elseif ($route->target_type === 'product') {
                $productRoutes[(string) $route->target_id] = (string) $route->department_id;
            }
        }

        $rawCategories = DB::table('tenant_categories')
            ->where('tenant_id', $tenantId)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'name', 'code', 'parent_id', 'sort_order']);

        $items = DB::table('store_items')
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where(function ($q): void {
                $q->whereNull('status')->orWhere('status', '!=', 'inactive');
            })
            ->orderBy('sku')
            ->get(['id', 'master_product_id', 'sku', 'name_override', 'category_id', 'status']);

        $masterNames = Product::query()
            ->whereIn('id', $items->pluck('master_product_id')->filter())
            ->pluck('name', 'id');

        $latestPrices = DB::table('store_item_prices')
            ->whereIn('store_item_id', $items->pluck('id'))
            ->orderByDesc('starts_at')
            ->get(['store_item_id', 'selling_price_paise'])
            ->unique('store_item_id')
            ->pluck('selling_price_paise', 'store_item_id');

        $stockBalances = DB::table('stock_balances')
            ->where('store_id', $store->id)
            ->whereIn('store_item_id', $items->pluck('id'))
            ->pluck('on_hand', 'store_item_id');

        $catItemCounts = [];
        foreach ($items as $item) {
            if ($item->category_id) {
                $cid = (string) $item->category_id;
                $catItemCounts[$cid] = ($catItemCounts[$cid] ?? 0) + 1;
            }
        }

        $categoryNameById = $rawCategories->pluck('name', 'id');

        $categoriesPayload = $rawCategories->map(function ($cat) use ($categoryRoutes, $deptById, $catItemCounts) {
            $assignedId = $categoryRoutes[(string) $cat->id] ?? null;
            $dept = $assignedId ? $deptById->get($assignedId) : null;

            return [
                'id' => (string) $cat->id,
                'name' => (string) $cat->name,
                'code' => (string) $cat->code,
                'parent_id' => $cat->parent_id ? (string) $cat->parent_id : null,
                'items_count' => (int) ($catItemCounts[(string) $cat->id] ?? 0),
                'department_id' => $dept ? (string) $dept->id : null,
                'department_name' => $dept ? (string) $dept->name : null,
                'counter_name' => $dept ? (string) $dept->counter_name : null,
            ];
        })->values();

        $productsPayload = $items->map(function ($item) use ($masterNames, $latestPrices, $stockBalances, $categoryNameById, $categoryRoutes, $productRoutes, $deptById, $defaultDept) {
            $itemId = (string) $item->id;
            $catId = $item->category_id ? (string) $item->category_id : null;
            $overrideDeptId = $productRoutes[$itemId] ?? null;
            $categoryDeptId = $catId ? ($categoryRoutes[$catId] ?? null) : null;
            $effectiveDeptId = $overrideDeptId ?? $categoryDeptId ?? ($defaultDept ? (string) $defaultDept->id : null);
            $effectiveDept = $effectiveDeptId ? $deptById->get($effectiveDeptId) : null;
            $routingSource = $overrideDeptId !== null
                ? 'override'
                : ($categoryDeptId !== null
                    ? 'category'
                    : ($defaultDept !== null ? 'default' : 'unassigned'));

            return [
                'id' => $itemId,
                'sku' => (string) $item->sku,
                'name' => (string) ($item->name_override ?: ($masterNames[$item->master_product_id] ?? $item->sku)),
                'category_id' => $catId,
                'category_name' => $catId ? ($categoryNameById[$catId] ?? null) : null,
                'selling_price_paise' => isset($latestPrices[$itemId]) ? (int) $latestPrices[$itemId] : 0,
                'on_hand' => isset($stockBalances[$itemId]) ? (float) $stockBalances[$itemId] : 0.0,
                'override_department_id' => $overrideDeptId,
                'category_department_id' => $categoryDeptId,
                'effective_department_id' => $effectiveDept ? (string) $effectiveDept->id : null,
                'effective_department_name' => $effectiveDept ? (string) $effectiveDept->name : null,
                'effective_counter_name' => $effectiveDept ? (string) $effectiveDept->counter_name : null,
                'routing_source' => $routingSource,
                'is_override' => $overrideDeptId !== null,
            ];
        })->values();

        $deptStats = $this->routingService->computeDepartmentStats($tenantId, $store->id);

        return ApiResponse::ok([
            'departments' => $departments->map(fn (WarehouseDepartment $d) => $this->presentDepartment(
                $d,
                $d->printer_id ? $printersById->get($d->printer_id) : null,
                $deptStats[$d->id] ?? [
                    'categories_count' => 0,
                    'product_overrides_count' => 0,
                    'routed_products_count' => 0,
                    'category_ids' => [],
                    'product_ids' => [],
                ]
            ))->values(),
            'categories' => $categoriesPayload,
            'products' => $productsPayload,
            'summary' => [
                'total_categories' => $categoriesPayload->count(),
                'categories_routed' => count($categoryRoutes),
                'total_products' => $productsPayload->count(),
                'product_overrides' => count($productRoutes),
            ],
        ]);
    }

    public function saveDepartmentRouting(Request $request, string $storeId, string $departmentId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $department = WarehouseDepartment::query()
            ->where('id', $departmentId)
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $department) {
            return ApiResponse::error('resource.not_found', 'Warehouse department not found.', 404);
        }

        $data = $request->validate([
            'category_ids' => ['present', 'array'],
            'category_ids.*' => ['uuid'],
            'product_ids' => ['present', 'array'],
            'product_ids.*' => ['uuid'],
        ]);

        $categoryIds = array_values(array_unique(array_map('strval', $data['category_ids'])));
        $productIds = array_values(array_unique(array_map('strval', $data['product_ids'])));

        if ($categoryIds !== []) {
            $validCount = DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $categoryIds)
                ->count();
            if ($validCount !== count($categoryIds)) {
                return ApiResponse::error('validation.failed', 'One or more categories do not belong to this store.', 422);
            }
        }

        if ($productIds !== []) {
            $validCount = DB::table('store_items')
                ->where('store_id', $store->id)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->whereIn('id', $productIds)
                ->count();
            if ($validCount !== count($productIds)) {
                return ApiResponse::error('validation.failed', 'One or more products do not belong to this branch.', 422);
            }
        }

        DB::transaction(function () use ($tenantId, $store, $department, $categoryIds, $productIds) {
            $this->syncDepartmentTargetRoutes($tenantId, $store->id, $department->id, 'category', $categoryIds);
            $this->syncDepartmentTargetRoutes($tenantId, $store->id, $department->id, 'product', $productIds);
        });

        $stats = $this->routingService->computeDepartmentStats($tenantId, $store->id);

        return ApiResponse::ok([
            'saved' => true,
            'department_id' => $department->id,
            'stats' => $stats[$department->id] ?? [
                'categories_count' => count($categoryIds),
                'product_overrides_count' => count($productIds),
                'routed_products_count' => 0,
                'category_ids' => $categoryIds,
                'product_ids' => $productIds,
            ],
        ]);
    }

    public function bulkRouting(Request $request, string $storeId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'category_routes' => ['sometimes', 'array'],
            'category_routes.*.category_id' => ['required', 'uuid'],
            'category_routes.*.department_id' => ['nullable', 'uuid'],
            'product_overrides' => ['sometimes', 'array'],
            'product_overrides.*.product_id' => ['required', 'uuid'],
            'product_overrides.*.department_id' => ['nullable', 'uuid'],
        ]);

        $catRoutes = $data['category_routes'] ?? [];
        $prodRoutes = $data['product_overrides'] ?? [];

        $deptIds = array_values(array_unique(array_filter(array_merge(
            array_column($catRoutes, 'department_id'),
            array_column($prodRoutes, 'department_id'),
        ))));

        if ($deptIds !== []) {
            $validDepts = WarehouseDepartment::query()
                ->where('store_id', $store->id)
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $deptIds)
                ->count();
            if ($validDepts !== count($deptIds)) {
                return ApiResponse::error('validation.failed', 'One or more target departments do not belong to this branch.', 422);
            }
        }

        $catIds = array_values(array_unique(array_column($catRoutes, 'category_id')));
        if ($catIds !== []) {
            $validCats = DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $catIds)
                ->count();
            if ($validCats !== count($catIds)) {
                return ApiResponse::error('validation.failed', 'One or more categories do not belong to this store.', 422);
            }
        }

        $prodIds = array_values(array_unique(array_column($prodRoutes, 'product_id')));
        if ($prodIds !== []) {
            $validProds = DB::table('store_items')
                ->where('store_id', $store->id)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->whereIn('id', $prodIds)
                ->count();
            if ($validProds !== count($prodIds)) {
                return ApiResponse::error('validation.failed', 'One or more products do not belong to this branch.', 422);
            }
        }

        DB::transaction(function () use ($tenantId, $store, $catRoutes, $prodRoutes) {
            foreach ($catRoutes as $entry) {
                $this->assignSingleRoute(
                    $tenantId,
                    $store->id,
                    'category',
                    (string) $entry['category_id'],
                    ! empty($entry['department_id']) ? (string) $entry['department_id'] : null,
                );
            }
            foreach ($prodRoutes as $entry) {
                $this->assignSingleRoute(
                    $tenantId,
                    $store->id,
                    'product',
                    (string) $entry['product_id'],
                    ! empty($entry['department_id']) ? (string) $entry['department_id'] : null,
                );
            }
        });

        return ApiResponse::ok(['updated' => true]);
    }

    /**
     * @param  list<string>  $targetIds
     */
    private function syncDepartmentTargetRoutes(string $tenantId, string $storeId, string $departmentId, string $targetType, array $targetIds): void
    {
        $removeQuery = DB::table('warehouse_department_routes')
            ->where('store_id', $storeId)
            ->where('department_id', $departmentId)
            ->where('target_type', $targetType);

        if ($targetIds !== []) {
            $removeQuery->whereNotIn('target_id', $targetIds);
        }
        $removeQuery->delete();

        foreach ($targetIds as $targetId) {
            $this->assignSingleRoute($tenantId, $storeId, $targetType, $targetId, $departmentId);
        }
    }

    private function assignSingleRoute(string $tenantId, string $storeId, string $targetType, string $targetId, ?string $departmentId): void
    {
        if ($departmentId === null || $departmentId === '') {
            DB::table('warehouse_department_routes')
                ->where('store_id', $storeId)
                ->where('target_type', $targetType)
                ->where('target_id', $targetId)
                ->delete();

            return;
        }

        $existing = DB::table('warehouse_department_routes')
            ->where('store_id', $storeId)
            ->where('target_type', $targetType)
            ->where('target_id', $targetId)
            ->first(['id']);

        if ($existing) {
            DB::table('warehouse_department_routes')
                ->where('id', $existing->id)
                ->update([
                    'department_id' => $departmentId,
                    'updated_at' => now(),
                ]);
        } else {
            DB::table('warehouse_department_routes')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'department_id' => $departmentId,
                'target_type' => $targetType,
                'target_id' => $targetId,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    /**
     * @param  array{categories_count: int, product_overrides_count: int, routed_products_count: int, category_ids: list<string>, product_ids: list<string>}  $stats
     * @return array<string, mixed>
     */
    private function presentDepartment(WarehouseDepartment $dept, ?Printer $printer, array $stats): array
    {
        return [
            'id' => $dept->id,
            'store_id' => $dept->store_id,
            'tenant_id' => $dept->tenant_id,
            'name' => $dept->name,
            'counter_name' => $dept->counter_name,
            'code' => $dept->code,
            'zone' => $dept->zone,
            'printer_id' => $dept->printer_id,
            'backup_printer_id' => $dept->backup_printer_id,
            'printer' => $printer ? [
                'id' => $printer->id,
                'name' => $printer->name,
                'transport' => $printer->transport,
                'driver' => $printer->driver,
                'status' => $printer->status,
                'is_active' => (bool) ($printer->is_active ?? ($printer->connection_params['active'] ?? true)),
                'connection_params' => $printer->connection_params,
            ] : null,
            'sort_order' => (int) $dept->sort_order,
            'is_active' => (bool) $dept->is_active,
            'is_default' => (bool) $dept->is_default,
            'accepts_pos' => (bool) $dept->accepts_pos,
            'accepts_online' => (bool) $dept->accepts_online,
            'categories_count' => $stats['categories_count'],
            'product_overrides_count' => $stats['product_overrides_count'],
            'routed_products_count' => $stats['routed_products_count'],
            'category_ids' => $stats['category_ids'],
            'product_ids' => $stats['product_ids'],
            'created_at' => $dept->created_at?->toIso8601String(),
            'updated_at' => $dept->updated_at?->toIso8601String(),
        ];
    }
}
