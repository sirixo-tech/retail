<?php

namespace App\Modules\Orders\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Support\Gtin;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use RuntimeException;

class ProjectFlowController
{
    public function legalEntities(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $entities = DB::table('legal_entities')
            ->where('tenant_id', $tenantId)
            ->orderBy('name')
            ->get();

        $storeCounts = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->whereNotNull('legal_entity_id')
            ->selectRaw('legal_entity_id, count(*) as total')
            ->groupBy('legal_entity_id')
            ->pluck('total', 'legal_entity_id');

        $rows = $entities->map(function ($entity) use ($storeCounts) {
            $entity->locations_count = (int) ($storeCounts[$entity->id] ?? 0);

            return $entity;
        });

        return ApiResponse::ok($rows);
    }

    public function storeLegalEntity(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:180'],
            'gstin' => ['nullable', 'string', 'max:15'],
            'state' => ['nullable', 'string', 'max:80'],
            'region' => ['nullable', 'string', 'max:80'],
            'city' => ['nullable', 'string', 'max:80'],
            'registered_address' => ['nullable', 'string', 'max:500'],
            'effective_from' => ['nullable', 'date'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);
        $id = (string) Str::uuid7();
        $insert = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $data['name'],
            'gstin' => ! empty($data['gstin']) ? strtoupper(trim($data['gstin'])) : null,
            'state' => $data['state'] ?? null,
            'region' => $data['region'] ?? null,
            'city' => $data['city'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('legal_entities', 'registered_address')) {
            $insert['registered_address'] = $data['registered_address'] ?? null;
        }
        if (Schema::hasColumn('legal_entities', 'effective_from')) {
            $insert['effective_from'] = $data['effective_from'] ?? null;
        }
        if (Schema::hasColumn('legal_entities', 'status')) {
            $insert['status'] = $data['status'] ?? 'active';
        }
        DB::table('legal_entities')->insert($insert);
        AuditLog::write($tenantId, $request->user()?->id, 'legal_entity.created', $id);

        return ApiResponse::ok(DB::table('legal_entities')->where('id', $id)->first(), 201);
    }

    public function updateLegalEntity(Request $request, string $entity): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $existing = DB::table('legal_entities')->where('id', $entity)->where('tenant_id', $tenantId)->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Legal entity not found.', 404);
        }
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:180'],
            'gstin' => ['nullable', 'string', 'max:15'],
            'state' => ['nullable', 'string', 'max:80'],
            'region' => ['nullable', 'string', 'max:80'],
            'city' => ['nullable', 'string', 'max:80'],
            'registered_address' => ['nullable', 'string', 'max:500'],
            'effective_from' => ['nullable', 'date'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ]);
        $updates = ['updated_at' => now()];
        foreach (['name', 'state', 'region', 'city', 'registered_address', 'effective_from', 'status'] as $col) {
            if (array_key_exists($col, $data) && Schema::hasColumn('legal_entities', $col)) {
                $updates[$col] = $data[$col];
            }
        }
        if (array_key_exists('gstin', $data)) {
            $updates['gstin'] = ! empty($data['gstin']) ? strtoupper(trim((string) $data['gstin'])) : null;
        }
        DB::table('legal_entities')->where('id', $entity)->update($updates);
        AuditLog::write($tenantId, $request->user()?->id, 'legal_entity.updated', $entity);

        return ApiResponse::ok(DB::table('legal_entities')->where('id', $entity)->first());
    }

    public function updateServiceArea(Request $request, string $store): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'service_area_notes' => ['nullable', 'string', 'max:2000'],
        ]);
        $row = Store::query()->where('id', $store)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $row->update(['service_area_notes' => $data['service_area_notes'] ?? null]);
        AuditLog::write($tenantId, $request->user()?->id, 'store.service_area_updated', $row->id);

        return ApiResponse::ok($row->fresh());
    }

    public function allocate(Request $request, string $order): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $orderRow = DB::table('orders')->where('id', $order)->where('tenant_id', $tenantId)->first();
        if (! $orderRow) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);
        $requestedStoreId = ! empty($data['store_id']) ? (string) $data['store_id'] : '';
        $reason = isset($data['reason']) && trim((string) $data['reason']) !== '' ? trim((string) $data['reason']) : null;
        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $originalBrandStoreId = (string) ($orderRow->store_id ?? '');
        $currentOriginStoreId = (string) ($orderRow->allocated_store_id ?: $orderRow->store_id);

        $perms = app(PermissionResolver::class);
        if ($denied = $perms->assertStoreAllowed($request, $currentOriginStoreId, $tenantId)) {
            return $denied;
        }
        if ($requestedStoreId !== '' && ($denied = $perms->assertStoreAllowed($request, $requestedStoreId, $tenantId))) {
            return $denied;
        }

        // R2-M01 + Batch 3 + CRIT-13: Atomically guard terminal/invoiced orders, release prior store(s) reservations
        // (including split-order legs), update allocated_store_id, append manual_reassignments[] to routing_decision_log,
        // reserve stock (including combos) on target store, and recalculate interstate GST if state changed.
        try {
            $allocResult = DB::transaction(function () use ($tenantId, $order, $requestedStoreId, $reason, $actorId): array {
                $lockedOrder = DB::table('orders')
                    ->where('id', $order)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();
                if (! $lockedOrder) {
                    throw new RuntimeException('resource.not_found');
                }
                if (
                    ! empty($lockedOrder->sale_id)
                    || ! in_array((string) $lockedOrder->status, ['awaiting_payment', 'placed', 'accepted', 'confirmed', 'packing', 'partner_assigned'], true)
                ) {
                    throw new RuntimeException('conflict.invalid_status');
                }

                $fromStoreId = ! empty($lockedOrder->allocated_store_id)
                    ? (string) $lockedOrder->allocated_store_id
                    : (string) ($lockedOrder->store_id ?? '');
                $fromStoreName = $fromStoreId !== ''
                    ? (string) (DB::table('stores')->where('id', $fromStoreId)->value('name') ?? '')
                    : null;

                if ($requestedStoreId !== '') {
                    $targetStore = Store::query()
                        ->where('id', $requestedStoreId)
                        ->where('tenant_id', $tenantId)
                        ->where('status', 'active')
                        ->first();
                    if (! $targetStore) {
                        throw new RuntimeException('resource.not_found');
                    }
                } else {
                    $targetStore = $this->chooseFulfilmentStore($tenantId, $lockedOrder);
                }

                $activeReservations = DB::table('stock_reservations')
                    ->where('order_id', $lockedOrder->id)
                    ->where('status', 'reserved')
                    ->orderBy('store_item_id')
                    ->lockForUpdate()
                    ->get();

                $wasSplitOrder = (bool) ($lockedOrder->is_split_order ?? false);
                $alreadyReservedOnTarget = ! $wasSplitOrder
                    && $activeReservations->isNotEmpty()
                    && $activeReservations->every(fn ($r) => (string) $r->store_id === (string) $targetStore->id);

                $updatedDecisionLog = null;
                $hasDecisionLogCol = Schema::hasColumn('orders', 'routing_decision_log');
                if ($hasDecisionLogCol) {
                    $existingLog = property_exists($lockedOrder, 'routing_decision_log') && $lockedOrder->routing_decision_log !== null
                        ? (is_string($lockedOrder->routing_decision_log)
                            ? (json_decode($lockedOrder->routing_decision_log, true) ?: [])
                            : (array) $lockedOrder->routing_decision_log)
                        : [];
                    if (! is_array($existingLog['manual_reassignments'] ?? null)) {
                        $existingLog['manual_reassignments'] = [];
                    }
                    $existingLog['manual_reassignments'][] = [
                        'reassigned_at' => now()->toIso8601String(),
                        'by_user_id' => $actorId,
                        'from_store_id' => $fromStoreId !== '' ? $fromStoreId : null,
                        'from_store_name' => $fromStoreName !== '' ? $fromStoreName : null,
                        'to_store_id' => (string) $targetStore->id,
                        'to_store_name' => (string) $targetStore->name,
                        'reason' => $reason,
                    ];
                    $updatedDecisionLog = $existingLog;
                }

                $orderUpdate = [
                    'allocated_store_id' => $targetStore->id,
                    'updated_at' => now(),
                ];
                if ($hasDecisionLogCol && $updatedDecisionLog !== null) {
                    $orderUpdate['routing_decision_log'] = json_encode($updatedDecisionLog);
                }
                if ($wasSplitOrder) {
                    if (Schema::hasColumn('orders', 'is_split_order')) {
                        $orderUpdate['is_split_order'] = false;
                    }
                    if (Schema::hasColumn('orders', 'fulfillment_count')) {
                        $orderUpdate['fulfillment_count'] = 1;
                    }
                }

                if (! $alreadyReservedOnTarget) {
                    foreach ($activeReservations as $res) {
                        $oldBal = DB::table('stock_balances')
                            ->where('store_id', $res->store_id)
                            ->where('store_item_id', $res->store_item_id)
                            ->lockForUpdate()
                            ->first();
                        if ($oldBal) {
                            $nextReserved = max(0.0, (float) $oldBal->reserved - (float) $res->qty);
                            DB::table('stock_balances')->where('id', $oldBal->id)->update([
                                'reserved' => $nextReserved,
                                'updated_at' => now(),
                            ]);
                        }
                        DB::table('stock_reservations')
                            ->where('id', $res->id)
                            ->where('status', 'reserved')
                            ->update([
                                'status' => 'released',
                                'updated_at' => now(),
                            ]);
                    }

                    if ($wasSplitOrder && Schema::hasTable('order_fulfillments')) {
                        DB::table('order_fulfillments')
                            ->where('order_id', $lockedOrder->id)
                            ->update(['status' => 'cancelled', 'updated_at' => now()]);
                        if (Schema::hasColumn('order_lines', 'order_fulfillment_id')) {
                            DB::table('order_lines')
                                ->where('order_id', $lockedOrder->id)
                                ->update(['order_fulfillment_id' => null, 'updated_at' => now()]);
                        }
                    }

                    DB::table('orders')->where('id', $lockedOrder->id)->update($orderUpdate);
                    $lockedOrder->allocated_store_id = $targetStore->id;

                    $this->reserveAgainstLocked($lockedOrder, $targetStore, true);

                    // Recalculate GST (IGST vs CGST/SGST) when moving to a store in a different state
                    if ($fromStoreId !== (string) $targetStore->id) {
                        $this->recalculateOrderTotals((string) $lockedOrder->id);
                    }
                } else {
                    DB::table('orders')->where('id', $lockedOrder->id)->update($orderUpdate);
                }

                return [
                    'store' => $targetStore,
                    'from_store_id' => $fromStoreId,
                    'routing_decision_log' => $updatedDecisionLog,
                    'fresh_order' => DB::table('orders')->where('id', $lockedOrder->id)->first(),
                ];
            });
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'resource.not_found') {
                return ApiResponse::error('resource.not_found', 'Order or target store not found.', 404);
            }
            if ($e->getMessage() === 'conflict.invalid_status') {
                return ApiResponse::error('conflict.invalid_status', 'Cannot reallocate an invoiced, dispatched, delivered, or cancelled order.', 409);
            }

            return ApiResponse::error($e->getMessage(), $this->allocationMessage($e->getMessage()), 422);
        }

        /** @var Store $store */
        $store = $allocResult['store'];
        $fromStoreId = (string) ($allocResult['from_store_id'] ?? '');
        $freshOrder = $allocResult['fresh_order'] ?? $orderRow;

        AuditLog::write($tenantId, $actorId, 'order.allocated', $order, [
            'from_store_id' => $fromStoreId !== '' ? $fromStoreId : null,
            'store_id' => $store->id,
            'reason' => $reason,
        ]);

        $brandStore = ($originalBrandStoreId !== '' && $originalBrandStoreId !== (string) $store->id)
            ? (Store::query()->withoutGlobalScopes()->find($originalBrandStoreId) ?? $store)
            : $store;

        // Notify the newly assigned location's warehouse_manager / orders.manage staff (non-blocking)
        try {
            app(StoreOrderNotifier::class)->notifyOrderReassigned($brandStore, $store, $freshOrder, $reason);
        } catch (\Throwable $e) {
            Log::warning('ProjectFlowController::allocate reassignment notification failed', [
                'order_id' => $order,
                'store_id' => $store->id,
                'error' => $e->getMessage(),
            ]);
        }

        // Trigger fresh Packing Slip print job at the newly allocated location's printer with strict idempotency
        $printJobIds = [];
        if (Schema::hasTable('print_jobs') && Schema::hasColumn('print_jobs', 'order_id')) {
            $alreadyPrintedAtTarget = DB::table('print_jobs')
                ->where('order_id', $order)
                ->where('store_id', $store->id)
                ->exists();
            if (! $alreadyPrintedAtTarget) {
                try {
                    $queuedJobs = app(ReceiptDispatch::class)->forOrderCopy(
                        store: $store,
                        orderId: $order,
                        channel: (string) ($orderRow->channel ?: 'online'),
                        copyMode: 'store_copy',
                        force: false,
                        departmentId: null,
                        brandStore: $brandStore,
                        trigger: 'manual_reallocation',
                    );
                    $printJobIds = array_map(static fn ($j): string => (string) $j->id, $queuedJobs);
                } catch (\Throwable $e) {
                    Log::warning('ProjectFlowController::allocate print dispatch failed', [
                        'order_id' => $order,
                        'store_id' => $store->id,
                        'error' => $e->getMessage(),
                    ]);
                }
            }
        }

        return ApiResponse::ok([
            'id' => $order,
            'allocated_store_id' => $store->id,
            'allocated_store_name' => $store->name,
            'location_role' => $store->location_role,
            'routing_decision_log' => $allocResult['routing_decision_log'],
            'print_job_ids' => $printJobIds,
        ]);
    }

    public function reserve(Request $request, string $order): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $orderRow = DB::table('orders')->where('id', $order)->where('tenant_id', $tenantId)->first();
        if (! $orderRow) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        $storeId = (string) ($orderRow->allocated_store_id ?: $orderRow->store_id);
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $storeId, $tenantId)) {
            return $denied;
        }
        if (in_array((string) $orderRow->status, ['cancelled', 'rejected', 'voided', 'delivered', 'picked_up'], true)) {
            return ApiResponse::error('conflict.invalid_status', 'Cannot reserve stock for a terminal or cancelled order.', 409);
        }
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $before = (float) DB::table('stock_balances')->where('store_id', $store->id)->sum('on_hand');
        try {
            $orderRow->store_id = $store->id;
            $this->reserveAgainst($orderRow, $store);
        } catch (RuntimeException $e) {
            return ApiResponse::error($e->getMessage(), 'Not enough stock is available to reserve.', 422);
        }
        $after = (float) DB::table('stock_balances')->where('store_id', $store->id)->sum('on_hand');

        return ApiResponse::ok([
            'id' => $order,
            'on_hand_unchanged' => abs($before - $after) < 0.0001,
        ]);
    }

    public function pick(Request $request, string $order, string $line): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $data = $request->validate([
            'result' => ['required', 'string', 'in:pending,picked,unavailable,substituted,damaged'],
            'substitute_item_id' => ['nullable', 'uuid'],
            'scanned_barcode' => ['nullable', 'string', 'max:120'],
        ]);
        if ($data['result'] === 'substituted' && empty($data['substitute_item_id'])) {
            return ApiResponse::error('validation.failed', 'Substituted requires a selected replacement item.', 422);
        }
        $row = DB::table('order_lines')
            ->join('orders', 'orders.id', '=', 'order_lines.order_id')
            ->where('order_lines.id', $line)
            ->where('orders.id', $order)
            ->where('orders.tenant_id', $tenantId)
            ->select(
                'order_lines.*',
                'orders.store_id as order_store_id',
                'orders.allocated_store_id as order_allocated_store_id',
                'orders.status as order_status',
                'orders.sale_id as order_sale_id'
            )
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Order line not found.', 404);
        }

        // Resolve line's fulfilling store (supporting split-order Leg 2 order_fulfillments!)
        $fulfillStoreId = (string) ($row->order_allocated_store_id ?: $row->order_store_id);
        if (property_exists($row, 'order_fulfillment_id') && ! empty($row->order_fulfillment_id) && Schema::hasTable('order_fulfillments')) {
            $legStoreId = DB::table('order_fulfillments')->where('id', $row->order_fulfillment_id)->value('store_id');
            if ($legStoreId) {
                $fulfillStoreId = (string) $legStoreId;
            }
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $fulfillStoreId, $tenantId)) {
            return $denied;
        }
        if (! empty($row->order_sale_id) || ! in_array((string) $row->order_status, ['placed', 'accepted', 'confirmed', 'packing', 'partner_assigned'], true)) {
            return ApiResponse::error(
                'conflict.invalid_status',
                'Cannot modify pick status for an already-invoiced, dispatched, delivered, or cancelled order.',
                409,
            );
        }

        // R2-M01: Validate substitute_item_id belongs to this tenant & the line's fulfillment store
        if ($data['result'] === 'substituted') {
            $validSub = DB::table('store_items')
                ->where('id', (string) $data['substitute_item_id'])
                ->where('tenant_id', $tenantId)
                ->where('store_id', $fulfillStoreId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $validSub) {
                return ApiResponse::error(
                    'validation.invalid_substitute',
                    'Selected replacement item does not belong to this tenant or fulfillment store.',
                    422
                );
            }
        }

        // Strict barcode validation when operator scans a barcode during picking (R2-C04)
        if (! empty($data['scanned_barcode']) && $data['result'] === 'picked') {
            $scan = trim((string) $data['scanned_barcode']);
            $itemRow = DB::table('store_items')->where('id', $row->store_item_id)->first(['sku']);
            $matchesSku = $itemRow && strcasecmp((string) $itemRow->sku, $scan) === 0;

            $candidates = [$scan];
            $compactUpper = preg_replace('/\s+/', '', strtoupper($scan)) ?: $scan;
            $candidates[] = $compactUpper;
            $candidates[] = strtolower($compactUpper);
            try {
                $norm = Gtin::normalise($scan);
                $candidates[] = $norm;
                $unpadded = ltrim($norm, '0');
                if ($unpadded !== '') {
                    $candidates[] = $unpadded;
                }
            } catch (\InvalidArgumentException) {
                $digitsOnly = preg_replace('/\D+/', '', $scan) ?? '';
                if ($digitsOnly !== '') {
                    $candidates[] = $digitsOnly;
                }
            }
            $candidates = array_values(array_unique(array_filter($candidates)));

            $matchesBarcode = DB::table('store_item_barcodes')
                ->where('tenant_id', $tenantId)
                ->where('store_item_id', $row->store_item_id)
                ->where(function ($q) use ($candidates, $scan): void {
                    $q->whereIn('value_normalised', $candidates);
                    if (Schema::hasColumn('store_item_barcodes', 'value')) {
                        $q->orWhere('value', $scan);
                    }
                })
                ->exists();
            if (! $matchesSku && ! $matchesBarcode) {
                return ApiResponse::error(
                    'validation.barcode_mismatch',
                    "Scanned barcode '{$scan}' does not match the ordered item's SKU or registered barcodes.",
                    422,
                );
            }
        }
        $persistedResult = $data['result'] === 'pending' ? null : $data['result'];
        DB::table('order_lines')->where('id', $line)->update([
            'pick_result' => $persistedResult,
            'substitute_item_id' => $data['result'] === 'substituted' ? $data['substitute_item_id'] : null,
            'substitution_decision' => $data['result'] === 'substituted' || $data['result'] === 'pending' ? null : $row->substitution_decision,
            'updated_at' => now(),
        ]);

        if (in_array($data['result'], ['pending', 'unavailable', 'damaged', 'picked'], true)) {
            $this->recalculateOrderTotals($order);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'order.line_picked', $line, [
            'order_id' => $order,
            'result' => $data['result'],
            'substitute_item_id' => $data['substitute_item_id'] ?? null,
            'scanned_barcode' => $data['scanned_barcode'] ?? null,
        ]);

        return ApiResponse::ok(DB::table('order_lines')->where('id', $line)->first());
    }

    public function substitute(Request $request, string $order): JsonResponse
    {
        $data = $request->validate([
            'line_id' => ['required', 'uuid'],
            'accept' => ['required', 'boolean'],
            'phone' => ['nullable', 'string', 'max:20'],
            'tracking_token' => ['nullable', 'string', 'max:128'],
            'token' => ['nullable', 'string', 'max:128'],
            'client_uuid' => ['nullable', 'uuid'],
        ]);

        $presentedToken = trim((string) (
            $data['tracking_token']
            ?? $data['token']
            ?? $request->header('X-Order-Tracking-Token')
            ?? ''
        ));

        return app(TenantContext::class)->withoutTenantScope(function () use ($request, $order, $data, $presentedToken): JsonResponse {
            return DB::transaction(function () use ($request, $order, $data, $presentedToken): JsonResponse {
                $row = DB::table('orders')->where('id', $order)->lockForUpdate()->first();
                if (! $row) {
                    return ApiResponse::error('resource.not_found', 'Order not found.', 404);
                }

                $customerAuth = app(StorefrontCustomerAuthService::class);
                $authorized = false;
                if ($presentedToken !== '' && $customerAuth->verifyOrderTrackingToken((string) $row->id, (string) $row->tenant_id, $presentedToken)) {
                    $authorized = true;
                }
                if (! $authorized) {
                    $resolvedAuth = $customerAuth->resolveForTenant($request, (string) $row->tenant_id, (string) ($row->store_id ?? ''));
                    if ($resolvedAuth && (string) $resolvedAuth['session']->tenant_id === (string) $row->tenant_id) {
                        $cust = $resolvedAuth['customer'];
                        $idMatch = ! empty($row->customer_id) && (string) $row->customer_id === (string) $cust->id;
                        $cust10 = $customerAuth->normalizePhone10((string) ($cust->phone_e164 ?? ''));
                        $ord10 = $customerAuth->normalizePhone10((string) ($row->customer_phone ?? ''));
                        if ($idMatch || (strlen($cust10) === 10 && $cust10 === $ord10)) {
                            $authorized = true;
                        }
                    }
                }
                if (! $authorized && ! empty($data['phone'])) {
                    $phone = substr(preg_replace('/\D/', '', (string) $data['phone']) ?? '', -10);
                    $orderPhone = substr(preg_replace('/\D/', '', (string) $row->customer_phone) ?? '', -10);
                    if ($phone !== '' && $phone === $orderPhone) {
                        $authorized = true;
                    }
                }
                if (! $authorized) {
                    return ApiResponse::error('auth.forbidden', 'Not authorized to confirm substitution for this order.', 403);
                }

                if (! empty($row->sale_id) || ! in_array((string) $row->status, ['placed', 'accepted', 'confirmed', 'packing', 'partner_assigned'], true)) {
                    return ApiResponse::error('conflict.invalid_status', 'Substitutions can no longer be changed for this order.', 409);
                }

                $line = DB::table('order_lines')->where('id', $data['line_id'])->where('order_id', $order)->lockForUpdate()->first();
                if (! $line || $line->pick_result !== 'substituted') {
                    return ApiResponse::error('validation.failed', 'That line is not waiting on a substitute.', 422);
                }
                $decision = $data['accept'] ? 'accepted' : 'removed';
                if ($line->substitution_decision === $decision) {
                    $freshOrder = DB::table('orders')->where('id', $order)->first();
                    $freshLine = (array) DB::table('order_lines')->where('id', $line->id)->first();
                    $freshLine['order_subtotal_paise'] = (int) ($freshOrder->subtotal_paise ?? 0);
                    $freshLine['order_total_paise'] = (int) ($freshOrder->total_paise ?? 0);

                    return ApiResponse::ok($freshLine);
                }

                $lineUpdates = [
                    'substitution_decision' => $decision,
                    'updated_at' => now(),
                ];

                if ($decision === 'accepted' && ! empty($line->substitute_item_id)) {
                    $subItem = StoreItem::query()
                        ->withoutGlobalScopes()
                        ->where('tenant_id', $row->tenant_id)
                        ->find($line->substitute_item_id);
                    if ($subItem) {
                        $subPrice = ActiveItemPrice::forItem((string) $subItem->id);
                        if ($subPrice) {
                            $unitPaise = (int) $subPrice->selling_price_paise;
                            $lineUpdates['unit_price_paise'] = $unitPaise;
                            if (Schema::hasColumn('order_lines', 'line_total_paise')) {
                                $lineUpdates['line_total_paise'] = (int) round($unitPaise * (float) $line->qty);
                            }
                        }
                        $masterName = $subItem->master_product_id
                            ? Product::query()->where('id', $subItem->master_product_id)->value('name')
                            : null;
                        $lineUpdates['name_snapshot'] = $subItem->name_override ?: ($masterName ?: $subItem->sku);
                    }
                }

                DB::table('order_lines')->where('id', $line->id)->update($lineUpdates);
                $this->recalculateOrderTotals($order);
                AuditLog::write((string) $row->tenant_id, null, 'order.substitution_decided', $line->id, [
                    'order_id' => $order,
                    'decision' => $decision,
                    'client_uuid' => $data['client_uuid'] ?? null,
                ]);

                $freshOrder = DB::table('orders')->where('id', $order)->first();
                $freshLine = (array) DB::table('order_lines')->where('id', $line->id)->first();
                $freshLine['order_subtotal_paise'] = (int) ($freshOrder->subtotal_paise ?? 0);
                $freshLine['order_total_paise'] = (int) ($freshOrder->total_paise ?? 0);

                return ApiResponse::ok($freshLine);
            });
        });
    }

    public function customerSales(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = trim((string) $request->query('from', ''));
        $to = trim((string) $request->query('to', ''));
        $storeId = trim((string) $request->query('store_id', ''));

        $query = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->leftJoin('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->leftJoin('stores', 'stores.id', '=', 'sales.store_id')
            ->where('sales.tenant_id', $tenantId);

        if ($from !== '') {
            $query->whereDate('sales.created_at', '>=', $from);
        }
        if ($to !== '') {
            $query->whereDate('sales.created_at', '<=', $to);
        }
        if ($storeId !== '' && $storeId !== 'ALL') {
            $query->where('sales.store_id', $storeId);
        }

        $rows = $query->orderByDesc('sales.created_at')->get([
            'sales.id',
            'sales.number as sale_number',
            'sales.store_id',
            'stores.name as store_name',
            'sales.created_at',
            'sale_lines.id as line_id',
            'sale_lines.description_snapshot as item_name',
            'store_items.sku',
            'sale_lines.qty',
            'sale_lines.unit_price_paise',
            'sale_lines.line_total_paise',
        ]);

        return ApiResponse::ok($rows);
    }

    public function supplierPayables(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = trim((string) $request->query('from', ''));
        $to = trim((string) $request->query('to', ''));

        $supplierNames = DB::table('suppliers')->where('tenant_id', $tenantId)->pluck('name', 'id');
        $query = DB::table('supplier_ledger_entries')->where('tenant_id', $tenantId);
        if ($from !== '') {
            $query->whereDate('created_at', '>=', $from);
        }
        if ($to !== '') {
            $query->whereDate('created_at', '<=', $to);
        }
        $rows = $query->orderByDesc('created_at')->get()->map(function ($row) use ($supplierNames) {
            $row->supplier_name = $row->supplier_id ? ($supplierNames[$row->supplier_id] ?? 'Supplier') : 'Supplier';

            return $row;
        });

        return ApiResponse::ok($rows);
    }

    private function recalculateOrderTotals(string $orderId): void
    {
        $order = DB::table('orders')->where('id', $orderId)->first();
        if (! $order) {
            return;
        }

        $snapshot = is_string($order->address_snapshot ?? null)
            ? (json_decode((string) $order->address_snapshot, true) ?: [])
            : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);

        $lines = DB::table('order_lines')->where('order_id', $orderId)->get();
        $activeLines = [];
        $itemIds = [];
        foreach ($lines as $l) {
            if (in_array($l->pick_result, ['unavailable', 'damaged'], true)) {
                continue;
            }
            if ($l->pick_result === 'substituted' && $l->substitution_decision === 'removed') {
                continue;
            }
            $effectiveItemId = ($l->pick_result === 'substituted' && $l->substitution_decision === 'accepted' && ! empty($l->substitute_item_id))
                ? (string) $l->substitute_item_id
                : (string) $l->store_item_id;
            $itemIds[$effectiveItemId] = true;
            $activeLines[] = [
                'line' => $l,
                'item_id' => $effectiveItemId,
            ];
        }

        $itemsById = $itemIds === []
            ? collect()
            : StoreItem::withTrashed()
                ->withoutGlobalScopes()
                ->whereIn('id', array_keys($itemIds))
                ->get()
                ->keyBy('id');

        $subtotal = 0;
        $taxLines = [];
        foreach ($activeLines as $entry) {
            $l = $entry['line'];
            $qty = (float) $l->qty;
            $unitPaise = (int) $l->unit_price_paise;
            $grossPaise = isset($l->line_total_paise) && $l->line_total_paise !== null
                ? (int) $l->line_total_paise
                : (int) round($unitPaise * $qty);
            $subtotal += $grossPaise;

            $taxLines[] = [
                'item' => $itemsById->get($entry['item_id']),
                'qty' => $qty,
                'unit_price_paise' => $unitPaise,
                'gross_paise' => $grossPaise,
            ];
        }

        $deliveryFee = max(0, (int) ($order->delivery_fee_paise ?? 0));
        $packagingFee = max(0, (int) ($snapshot['packaging_fee_paise'] ?? 0));
        $tipPaise = max(0, (int) ($order->tip_paise ?? ($snapshot['tip_paise'] ?? 0)));
        $loyaltyDiscount = max(0, (int) ($snapshot['loyalty_discount_paise'] ?? 0));
        $rawCommercial = array_key_exists('commercial_discount_paise', $snapshot)
            ? max(0, (int) $snapshot['commercial_discount_paise'])
            : max(0, (int) ($order->discount_paise ?? 0) - $loyaltyDiscount);
        $commercialDiscount = min($subtotal, $rawCommercial);

        $store = Store::query()->withoutGlobalScopes()->find($order->store_id);
        $dispatchStore = ! empty($order->allocated_store_id) && (string) $order->allocated_store_id !== (string) $order->store_id
            ? (Store::query()->withoutGlobalScopes()->find($order->allocated_store_id) ?? $store)
            : $store;

        if ($store) {
            $taxCalc = app(OrderTaxCalculator::class)->calculate(
                store: $store,
                lines: $taxLines,
                discountPaise: $commercialDiscount,
                deliveryFeePaise: $deliveryFee,
                packagingFeePaise: $packagingFee,
                dispatchStore: $dispatchStore,
                addressSnapshot: $snapshot,
                buyerState: $snapshot['state_code'] ?? $snapshot['state'] ?? null,
                buyerGstin: $snapshot['gstin'] ?? null,
            );
            $effectiveLoyalty = min($loyaltyDiscount, max(0, (int) $taxCalc['grand_total_paise']));
            $total = max(0, (int) $taxCalc['grand_total_paise'] - $effectiveLoyalty) + $tipPaise;
            $discount = $commercialDiscount + $effectiveLoyalty;
            $snapshot['cgst_paise'] = $taxCalc['cgst_paise'];
            $snapshot['sgst_paise'] = $taxCalc['sgst_paise'];
            $snapshot['igst_paise'] = $taxCalc['igst_paise'];
            $snapshot['cess_paise'] = $taxCalc['cess_paise'];
            $snapshot['is_interstate'] = $taxCalc['is_interstate'];
            $snapshot['is_tax_inclusive'] = $taxCalc['is_tax_inclusive'];
            $snapshot['commercial_discount_paise'] = $commercialDiscount;
            $snapshot['loyalty_discount_paise'] = $effectiveLoyalty;
            $snapshot['packaging_fee_paise'] = $packagingFee;
            $snapshot['tip_paise'] = $tipPaise;
        } else {
            $discount = min($subtotal, $commercialDiscount + $loyaltyDiscount);
            $total = max(0, $subtotal - $discount + $deliveryFee + $packagingFee + $tipPaise);
        }

        $update = [
            'subtotal_paise' => $subtotal,
            'discount_paise' => $discount,
            'total_paise' => $total,
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('orders', 'address_snapshot')) {
            $update['address_snapshot'] = json_encode($snapshot);
        }

        DB::table('orders')->where('id', $orderId)->update($update);
    }

    private function chooseFulfilmentStore(string $tenantId, object $order): Store
    {
        $profile = TenantSettings::forTenant($tenantId);
        $source = (string) ($profile['online_fulfillment_source'] ?? 'stores');
        $smartPref = (string) ($profile['online_smart_auto_preference'] ?? 'nearest_wins');
        $lines = DB::table('order_lines')->where('order_id', $order->id)->get();
        $warehouses = $this->candidates($tenantId, ['warehouse', 'dark_store'], $lines, true);
        if ($warehouses === []) {
            $warehouses = $this->candidates($tenantId, ['warehouse', 'dark_store'], $lines, false);
        }
        $stores = $this->candidates($tenantId, ['store'], $lines, false);

        if (in_array($source, ['warehouses', 'dark_stores'], true)) {
            if ($this->darkStoreMissingArea($tenantId) && $warehouses === []) {
                throw new RuntimeException('service_area.unset');
            }
            if ($warehouses === []) {
                throw new RuntimeException('allocate.no_dark_store');
            }

            return $warehouses[0];
        }
        if (
            in_array($source, ['warehouse_then_store', 'dark_store_then_store'], true)
            || ($source === 'smart_auto' && in_array($smartPref, ['warehouse_first', 'prefer_warehouse_first'], true))
        ) {
            if ($warehouses !== []) {
                return $warehouses[0];
            }
            if ($stores === []) {
                throw new RuntimeException('allocate.no_store');
            }

            return $stores[0];
        }
        if ($source === 'smart_auto') {
            if ($stores !== []) {
                return $stores[0];
            }
            if ($warehouses !== []) {
                return $warehouses[0];
            }

            throw new RuntimeException('allocate.no_store');
        }
        if ($stores === []) {
            throw new RuntimeException('allocate.no_store');
        }

        return $stores[0];
    }

    /**
     * @param  string|list<string>  $role
     * @param  Collection<int, object>  $lines
     * @return list<Store>
     */
    private function candidates(string $tenantId, string|array $role, $lines, bool $requireArea): array
    {
        $roles = is_array($role) ? $role : [$role];
        $query = Store::query()->where('tenant_id', $tenantId)->whereIn('location_role', $roles)->orderBy('name');
        if ($requireArea) {
            $query->whereNotNull('service_area_notes')->where('service_area_notes', '!=', '');
        }
        $found = [];
        foreach ($query->get() as $store) {
            if ($this->covers($store, $lines)) {
                $found[] = $store;
            }
        }

        return $found;
    }

    private function darkStoreMissingArea(string $tenantId): bool
    {
        $warehouses = Store::query()
            ->where('tenant_id', $tenantId)
            ->whereIn('location_role', ['warehouse', 'dark_store'])
            ->get();
        if ($warehouses->isEmpty()) {
            return false;
        }

        return $warehouses->every(fn (Store $store) => trim((string) $store->service_area_notes) === '');
    }

    /**
     * @param  Collection<int, object>  $lines
     */
    private function covers(Store $store, $lines): bool
    {
        foreach ($lines as $line) {
            $source = StoreItem::query()->find($line->store_item_id);
            if (! $source) {
                return false;
            }
            $item = StoreItem::query()->where('store_id', $store->id)->where(function ($q) use ($source) {
                if ($source->master_product_id) {
                    $q->where('master_product_id', $source->master_product_id);
                } else {
                    $q->whereRaw('LOWER(sku) = ?', [strtolower((string) $source->sku)]);
                }
            })->first();
            if (! $item) {
                return false;
            }
            $balance = DB::table('stock_balances')->where('store_id', $store->id)->where('store_item_id', $item->id)->first();
            $available = $balance ? ((float) $balance->on_hand - (float) $balance->reserved) : 0;
            if ($available + 0.0001 < (float) $line->qty) {
                return false;
            }
        }

        return true;
    }

    private function reserveAgainst(object $order, Store $store): void
    {
        DB::transaction(function () use ($order, $store): void {
            DB::table('orders')->where('id', $order->id)->lockForUpdate()->first();
            $this->reserveAgainstLocked($order, $store, false);
        });
    }

    /**
     * Reserve stock for $order against $store inside an already-open DB transaction with $order locked.
     */
    private function reserveAgainstLocked(object $order, Store $store, bool $remapOrderLines): void
    {
        if (! empty($order->sale_id)) {
            return;
        }
        $held = DB::table('stock_reservations')
            ->where('order_id', $order->id)
            ->whereIn('status', ['reserved', 'converted'])
            ->lockForUpdate()
            ->exists();
        if ($held) {
            return;
        }

        $comboStock = app(ComboStockService::class);
        $lines = DB::table('order_lines')->where('order_id', $order->id)->get();
        /** @var array<string, array{item: StoreItem, qty: float}> $resolved */
        $resolved = [];
        /** @var array<string, string> $lineRemaps */
        $lineRemaps = [];

        foreach ($lines as $line) {
            $pickResult = property_exists($line, 'pick_result') ? strtolower(trim((string) ($line->pick_result ?? ''))) : '';
            $subDecision = property_exists($line, 'substitution_decision') ? strtolower(trim((string) ($line->substitution_decision ?? ''))) : '';
            if (in_array($pickResult, ['unavailable', 'damaged'], true) || ($pickResult === 'substituted' && $subDecision === 'removed')) {
                continue;
            }
            $source = StoreItem::query()->withoutGlobalScopes()->find($line->store_item_id);
            if (! $source) {
                throw new RuntimeException('allocate.no_store');
            }
            $item = ((string) $source->store_id === (string) $store->id)
                ? $source
                : StoreItem::query()->withoutGlobalScopes()->where('store_id', $store->id)->where(function ($q) use ($source) {
                    if ($source->master_product_id) {
                        $q->where('master_product_id', $source->master_product_id);
                    } else {
                        $q->whereRaw('LOWER(sku) = ?', [strtolower((string) ($source->sku ?? ''))]);
                    }
                })->first();
            if (! $item) {
                throw new RuntimeException('allocate.no_store');
            }
            if ($remapOrderLines && (string) $item->id !== (string) $line->store_item_id) {
                $lineRemaps[(string) $line->id] = (string) $item->id;
            }
            if ($comboStock->isCombo($item)) {
                $components = $comboStock->resolveComponents($item, (string) $store->id);
                foreach ($components as $comp) {
                    $compItem = $comp['item'];
                    if (! (bool) ($compItem->track_stock ?? true)) {
                        continue;
                    }
                    $cid = (string) $compItem->id;
                    if (! isset($resolved[$cid])) {
                        $resolved[$cid] = ['item' => $compItem, 'qty' => 0.0];
                    }
                    $resolved[$cid]['qty'] += ((float) $line->qty) * $comp['qty_per_combo'];
                }

                continue;
            }
            if (! (bool) $item->track_stock) {
                continue;
            }
            $itemId = (string) $item->id;
            if (! isset($resolved[$itemId])) {
                $resolved[$itemId] = ['item' => $item, 'qty' => 0.0];
            }
            $resolved[$itemId]['qty'] += (float) $line->qty;
        }

        ksort($resolved);

        foreach ($resolved as $itemId => $entry) {
            $qty = $entry['qty'];
            $balance = DB::table('stock_balances')
                ->where('store_id', $store->id)
                ->where('store_item_id', $itemId)
                ->lockForUpdate()
                ->first();
            $onHand = $balance ? (float) $balance->on_hand : 0.0;
            $reserved = $balance ? (float) $balance->reserved : 0.0;
            if (! $balance || $onHand - $reserved + 0.0001 < $qty) {
                throw new RuntimeException('conflict.insufficient_stock');
            }
            DB::table('stock_balances')->where('id', $balance->id)->update([
                'reserved' => $reserved + $qty,
                'updated_at' => now(),
            ]);
            DB::table('stock_reservations')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $order->tenant_id,
                'store_id' => $store->id,
                'store_item_id' => $itemId,
                'order_id' => $order->id,
                'qty' => $qty,
                'status' => 'reserved',
                'reserved_at' => now(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        foreach ($lineRemaps as $lineId => $newItemId) {
            DB::table('order_lines')->where('id', $lineId)->update([
                'store_item_id' => $newItemId,
                'updated_at' => now(),
            ]);
        }
    }

    private function resolveTenantId(Request $request): string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }
        $fromCtx = (string) (app(TenantContext::class)->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->user()) {
            return (string) (DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') ?? '');
        }

        return '';
    }

    private function allocationMessage(string $code): string
    {
        return match ($code) {
            'service_area.unset' => 'No service area is set for a dark store.',
            'allocate.no_dark_store' => 'No dark store can fulfil this order.',
            'allocate.no_store' => 'No store can fulfil this order.',
            'conflict.insufficient_stock' => 'Not enough stock is available at the target store to allocate this order.',
            default => 'No store can fulfil this order.',
        };
    }
}
