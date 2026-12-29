<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Services\BatchManagementService;
use App\Support\ActiveItemPrice;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class BatchController
{
    public function __construct(
        private BatchManagementService $batchService,
        private PostStock $stock,
    ) {}

    public function index(Request $request, string $item): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);

        $storeItem = StoreItem::where('tenant_id', $tenantId)->findOrFail($item);
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $storeItem->store_id, $tenantId)) {
            return $denied;
        }

        $storeTz = $this->resolveStoreTimezone($tenantId, (string) $storeItem->store_id);

        $batches = DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $storeItem->id)
            ->orderBy('expiry_date', 'asc')
            ->get()
            ->map(fn (object $batch): object => $this->attachExpiryFields($batch, $storeTz))
            ->values();

        return ApiResponse::ok($batches);
    }

    public function store(Request $request, string $item): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $storeItem = StoreItem::where('tenant_id', $tenantId)->findOrFail($item);
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $storeItem->store_id, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'batch_number' => ['required', 'string', 'max:100'],
            'manufacturing_date' => ['nullable', 'date'],
            'expiry_date' => ['nullable', 'date', 'after_or_equal:manufacturing_date'],
            'supplier_id' => ['nullable', 'uuid'],
            'purchase_id' => ['nullable', 'uuid'],
            'qty' => ['required', 'numeric', 'min:0.001'],
            'cost_paise' => ['nullable', 'integer', 'min:0'],
        ]);

        $batchId = DB::transaction(function () use ($storeItem, $data, $request): string {
            $id = $this->batchService->createBatch($storeItem, $data);

            // Keep stock_balances in parity when creating a standalone manual batch (INV-10)
            if (empty($data['purchase_id'])) {
                $qty = (float) $data['qty'];
                if ($qty > 0) {
                    $cost = isset($data['cost_paise']) ? (int) $data['cost_paise'] : ((int) ($storeItem->cost_paise ?? 0) ?: null);
                    $this->stock->post(
                        $storeItem,
                        $qty,
                        'batch_receipt',
                        $cost,
                        false,
                        'stock_batch',
                        $id,
                        $request->user()?->id ? (string) $request->user()->id : null,
                    );
                }
            }

            return $id;
        });

        $batch = DB::table('stock_batches')->where('id', $batchId)->first();
        if ($batch) {
            $storeTz = $this->resolveStoreTimezone($tenantId, (string) $storeItem->store_id);
            $batch = $this->attachExpiryFields($batch, $storeTz);
        }

        return ApiResponse::ok($batch, 201);
    }

    public function expiring(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $days = (int) $request->query('days', 30);

        $batches = $this->batchService->checkNearExpiry($tenantId, $days);
        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
        if ($assignedStoreIds !== null) {
            $allowedItemIds = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereIn('store_id', $assignedStoreIds)
                ->pluck('id')
                ->map(static fn ($id): string => (string) $id)
                ->all();
            $allowedSet = array_fill_keys($allowedItemIds, true);
            $batches = $batches->filter(static fn ($b): bool => isset($allowedSet[(string) $b->store_item_id]))->values();
        }

        $itemIds = $batches->pluck('store_item_id')->filter()->unique()->values()->all();
        $storeByItem = $itemIds !== []
            ? DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $itemIds)
                ->pluck('store_id', 'id')
            : collect();
        $storeIds = $storeByItem->filter()->unique()->values()->all();
        $tzByStore = $storeIds !== []
            ? DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $storeIds)
                ->pluck('timezone', 'id')
            : collect();
        $fallbackTz = $this->resolveTenantFallbackTimezone($tenantId);

        $batches = $batches->map(function (object $batch) use ($storeByItem, $tzByStore, $fallbackTz): object {
            $sid = $storeByItem->get((string) $batch->store_item_id);
            $rawTz = $sid ? (string) ($tzByStore->get((string) $sid) ?? '') : '';
            $storeTz = OrderNumberGenerator::sanitizeTimezone($rawTz) ?? $fallbackTz;

            return $this->attachExpiryFields($batch, $storeTz);
        })->values();

        return ApiResponse::ok($batches);
    }

    public function markExpired(Request $request, string $batch): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);

        $record = DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('id', $batch)
            ->first();

        if (! $record) {
            return ApiResponse::error('batch.not_found', 'Batch not found.', 404);
        }

        $itemStoreId = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('id', $record->store_item_id)
            ->value('store_id');
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $itemStoreId ? (string) $itemStoreId : null, $tenantId)) {
            return $denied;
        }

        $updated = $this->batchService->expireSingleBatch(
            $tenantId,
            $batch,
            $request->user()?->id ? (string) $request->user()->id : null,
        );

        $storeTz = $this->resolveStoreTimezone($tenantId, $itemStoreId ? (string) $itemStoreId : null);
        $updated = $this->attachExpiryFields($updated, $storeTz);

        return ApiResponse::ok($updated);
    }

    public function recall(Request $request, string $batch): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:300'],
        ]);

        $record = DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('id', $batch)
            ->first();
        if (! $record) {
            return ApiResponse::error('batch.not_found', 'Batch not found.', 404);
        }
        $itemStoreId = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('id', $record->store_item_id)
            ->value('store_id');
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $itemStoreId ? (string) $itemStoreId : null, $tenantId)) {
            return $denied;
        }

        try {
            $result = $this->batchService->recallBatch(
                $tenantId,
                $batch,
                (string) $data['reason'],
                $request->user()?->id ? (string) $request->user()->id : null
            );
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'batch.not_found') {
                return ApiResponse::error('batch.not_found', 'Batch not found.', 404);
            }
            throw $e;
        }

        if (isset($result['batch']) && is_object($result['batch'])) {
            $storeTz = $this->resolveStoreTimezone($tenantId, $itemStoreId ? (string) $itemStoreId : null);
            $result['batch'] = $this->attachExpiryFields($result['batch'], $storeTz);
        }

        return ApiResponse::ok($result);
    }

    /**
     * PATCH /api/v1/inventory/batches/{batch}
     * Update batch metadata (batch_number, manufacturing_date, expiry_date, unit_cost_paise) with audit log.
     */
    public function updateBatch(Request $request, string $batch): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $record = DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('id', $batch)
            ->first();
        if (! $record) {
            return ApiResponse::error('batch.not_found', 'Batch not found.', 404);
        }

        $itemStoreId = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('id', $record->store_item_id)
            ->value('store_id');
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $itemStoreId ? (string) $itemStoreId : null, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'batch_number' => ['sometimes', 'required', 'string', 'max:100'],
            'manufacturing_date' => ['sometimes', 'nullable', 'date'],
            'expiry_date' => ['sometimes', 'nullable', 'date'],
            'unit_cost_paise' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'cost_paise' => ['sometimes', 'nullable', 'integer', 'min:0'],
        ]);

        $nextBatchNumber = array_key_exists('batch_number', $data)
            ? trim((string) $data['batch_number'])
            : (string) $record->batch_number;
        if ($nextBatchNumber === '') {
            return ApiResponse::error('validation.failed', 'Batch number cannot be empty.', 422);
        }

        $nextMfg = array_key_exists('manufacturing_date', $data)
            ? ($data['manufacturing_date'] ?: null)
            : ($record->manufacturing_date ?? null);
        $nextExp = array_key_exists('expiry_date', $data)
            ? ($data['expiry_date'] ?: null)
            : ($record->expiry_date ?? null);

        if ($nextMfg !== null && $nextExp !== null && (string) $nextExp < (string) $nextMfg) {
            return ApiResponse::error('validation.failed', 'Expiry date must be on or after the manufacturing date.', 422);
        }

        if ($nextBatchNumber !== (string) $record->batch_number) {
            $dup = DB::table('stock_batches')
                ->where('tenant_id', $tenantId)
                ->where('store_item_id', $record->store_item_id)
                ->where('batch_number', $nextBatchNumber)
                ->where('id', '!=', $record->id)
                ->exists();
            if ($dup) {
                return ApiResponse::error('conflict.duplicate_batch', "Batch number '{$nextBatchNumber}' already exists for this item.", 422);
            }
        }

        $updates = ['updated_at' => now()];
        if (array_key_exists('batch_number', $data)) {
            $updates['batch_number'] = $nextBatchNumber;
        }
        if (array_key_exists('manufacturing_date', $data)) {
            $updates['manufacturing_date'] = $nextMfg;
        }
        if (array_key_exists('expiry_date', $data)) {
            $updates['expiry_date'] = $nextExp;
        }
        if (array_key_exists('unit_cost_paise', $data) || array_key_exists('cost_paise', $data)) {
            $rawCost = array_key_exists('unit_cost_paise', $data) ? $data['unit_cost_paise'] : $data['cost_paise'];
            if ($rawCost !== null) {
                $updates['cost_paise'] = (int) $rawCost;
            }
        }

        $before = [
            'batch_number' => (string) $record->batch_number,
            'manufacturing_date' => $record->manufacturing_date ?? null,
            'expiry_date' => $record->expiry_date ?? null,
            'cost_paise' => (int) ($record->cost_paise ?? 0),
        ];

        DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('id', $record->id)
            ->update($updates);

        $updated = DB::table('stock_batches')->where('id', $record->id)->first();
        $after = [
            'batch_number' => (string) ($updated->batch_number ?? $nextBatchNumber),
            'manufacturing_date' => $updated->manufacturing_date ?? null,
            'expiry_date' => $updated->expiry_date ?? null,
            'cost_paise' => (int) ($updated->cost_paise ?? 0),
        ];

        AuditLog::write(
            $tenantId,
            $request->user()?->id ? (string) $request->user()->id : null,
            'inventory.batch_updated',
            (string) $record->id,
            [
                'store_id' => $itemStoreId ? (string) $itemStoreId : null,
                'entity_type' => 'stock_batch',
                'entity_label' => (string) ($updated->batch_number ?? $nextBatchNumber),
                'store_item_id' => (string) $record->store_item_id,
                'before' => $before,
                'after' => $after,
            ],
        );

        if ($updated) {
            $storeTz = $this->resolveStoreTimezone($tenantId, $itemStoreId ? (string) $itemStoreId : null);
            $updated = $this->attachExpiryFields($updated, $storeTz);
            $updated->unit_cost_paise = (int) ($updated->cost_paise ?? 0);
        }

        return ApiResponse::ok($updated);
    }

    /**
     * POST /api/v1/inventory/batches/{batch}/unrecall
     * Release a recalled/quarantined batch back to active (or expired if past expiry_date) with mandatory reason + audit log.
     */
    public function unrecallBatch(Request $request, string $batch): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $data = $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:300'],
        ]);

        $record = DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('id', $batch)
            ->first();
        if (! $record) {
            return ApiResponse::error('batch.not_found', 'Batch not found.', 404);
        }

        $storeItem = StoreItem::withTrashed()
            ->where('tenant_id', $tenantId)
            ->where('id', $record->store_item_id)
            ->first();
        $itemStoreId = $storeItem ? (string) $storeItem->store_id : null;
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $itemStoreId, $tenantId)) {
            return $denied;
        }

        if (! in_array((string) $record->status, ['recalled', 'quarantined'], true)) {
            return ApiResponse::error('batch.not_recalled', 'Only recalled or quarantined batches can be released.', 422);
        }

        $storeTz = $this->resolveStoreTimezone($tenantId, $itemStoreId);
        $today = Carbon::now($storeTz)->startOfDay()->toDateString();
        $reason = trim((string) $data['reason']);
        $actorId = $request->user()?->id ? (string) $request->user()->id : null;

        $restoredQty = 0.0;
        $targetStatus = 'active';

        $updated = DB::transaction(function () use ($tenantId, $batch, $storeItem, $today, $reason, $actorId, &$restoredQty, &$targetStatus): object {
            $locked = DB::table('stock_batches')
                ->where('tenant_id', $tenantId)
                ->where('id', $batch)
                ->lockForUpdate()
                ->first();
            if (! $locked) {
                throw new \RuntimeException('batch.not_found');
            }

            $quarantinedQty = 0.0;
            if (Schema::hasTable('stock_condition_buckets')) {
                $qBuckets = DB::table('stock_condition_buckets')
                    ->where('tenant_id', $tenantId)
                    ->where('batch_id', $batch)
                    ->where('condition', 'quarantined')
                    ->where('qty', '>', 0)
                    ->lockForUpdate()
                    ->get(['id', 'qty']);
                foreach ($qBuckets as $qb) {
                    $quarantinedQty += (float) $qb->qty;
                    DB::table('stock_condition_buckets')->where('id', $qb->id)->update([
                        'qty' => 0,
                        'updated_at' => now(),
                    ]);
                }
            }

            $isExpired = ! empty($locked->expiry_date) && (string) $locked->expiry_date < $today;
            $targetStatus = $isExpired ? 'expired' : 'active';
            $nextQtyRemaining = (float) $locked->qty_remaining;

            if ($targetStatus === 'active' && $quarantinedQty > 0.0001) {
                $restoredQty = round($quarantinedQty, 3);
                $nextQtyRemaining = round($nextQtyRemaining + $restoredQty, 3);
                if ($storeItem) {
                    $unitCost = isset($locked->cost_paise) && (int) $locked->cost_paise > 0
                        ? (int) $locked->cost_paise
                        : ((int) ($storeItem->cost_paise ?? 0) ?: null);
                    $this->stock->post(
                        $storeItem,
                        $restoredQty,
                        'batch_unrecall',
                        $unitCost,
                        false,
                        'stock_batch',
                        (string) $locked->id,
                        $actorId,
                        null,
                        'quarantine_release',
                        $reason,
                    );
                }
            } elseif ($targetStatus === 'expired' && $quarantinedQty > 0.0001 && $storeItem && Schema::hasTable('stock_condition_buckets')) {
                // Batch expired while in quarantine: reclassify quarantined units to expired bucket (do not add to sellable on_hand)
                DB::table('stock_condition_buckets')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => (string) $storeItem->store_id,
                    'store_item_id' => (string) $storeItem->id,
                    'batch_id' => (string) $locked->id,
                    'condition' => 'expired',
                    'qty' => round($quarantinedQty, 3),
                    'reason' => "Released from quarantine after expiry: {$reason}",
                    'reference_type' => 'stock_batch',
                    'reference_id' => (string) $locked->id,
                    'user_id' => $actorId,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            $batchUpdate = [
                'status' => $targetStatus,
                'qty_remaining' => $nextQtyRemaining,
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('stock_batches', 'recalled_at')) {
                $batchUpdate['recalled_at'] = null;
            }
            if (Schema::hasColumn('stock_batches', 'recall_reason')) {
                $batchUpdate['recall_reason'] = null;
            }

            DB::table('stock_batches')->where('id', $locked->id)->update($batchUpdate);

            return DB::table('stock_batches')->where('id', $locked->id)->first();
        });

        AuditLog::write(
            $tenantId,
            $actorId,
            'inventory.batch_unrecalled',
            (string) $record->id,
            [
                'store_id' => $itemStoreId,
                'entity_type' => 'stock_batch',
                'entity_label' => (string) $record->batch_number,
                'reason' => $reason,
                'restored_qty' => $restoredQty,
                'before' => [
                    'status' => (string) $record->status,
                    'qty_remaining' => (float) $record->qty_remaining,
                    'recall_reason' => $record->recall_reason ?? null,
                ],
                'after' => [
                    'status' => $targetStatus,
                    'qty_remaining' => (float) $updated->qty_remaining,
                    'release_reason' => $reason,
                ],
            ],
        );

        $updated = $this->attachExpiryFields($updated, $storeTz);
        $updated->restored_qty = $restoredQty;

        return ApiResponse::ok($updated);
    }

    /**
     * POST /api/v1/inventory/batches/{batch}/markdown
     * Apply near-expiry clearance markdown price or discount percentage on a batch.
     */
    public function applyMarkdown(Request $request, string $batch): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $data = $request->validate([
            'markdown_price_paise' => ['nullable', 'integer', 'min:1'],
            'markdown_pct' => ['nullable', 'numeric', 'min:0', 'max:99.99'],
            'clear' => ['nullable', 'boolean'],
        ]);

        $record = DB::table('stock_batches')
            ->where('tenant_id', $tenantId)
            ->where('id', $batch)
            ->first();
        if (! $record) {
            return ApiResponse::error('batch.not_found', 'Batch not found.', 404);
        }

        $storeItem = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('id', $record->store_item_id)
            ->first(['id', 'store_id', 'sku', 'name_override']);
        if (! $storeItem) {
            return ApiResponse::error('resource.not_found', 'Store item not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $storeItem->store_id, $tenantId)) {
            return $denied;
        }

        if (! Schema::hasColumn('stock_batches', 'markdown_price_paise')) {
            return ApiResponse::error('feature.unavailable', 'Batch markdown columns are not migrated yet.', 503);
        }

        if (! empty($data['clear'])) {
            DB::table('stock_batches')->where('id', $record->id)->update([
                'markdown_price_paise' => null,
                'markdown_pct' => null,
                'markdown_applied_at' => null,
                'updated_at' => now(),
            ]);
        } else {
            $activePrice = ActiveItemPrice::forItem((string) $storeItem->id);
            $baseSelling = (int) ($activePrice?->selling_price_paise ?? 0);

            $markdownPrice = isset($data['markdown_price_paise']) ? (int) $data['markdown_price_paise'] : null;
            $markdownPct = isset($data['markdown_pct']) ? round((float) $data['markdown_pct'], 2) : null;

            if ($markdownPrice === null && $markdownPct === null) {
                return ApiResponse::error('validation.failed', 'Provide markdown_price_paise or markdown_pct.', 422);
            }

            if ($markdownPrice === null && $markdownPct !== null && $baseSelling > 0) {
                $markdownPrice = max(1, (int) round($baseSelling * (1 - ($markdownPct / 100))));
            }
            if ($markdownPct === null && $markdownPrice !== null && $baseSelling > 0) {
                $markdownPct = round(max(0.0, (($baseSelling - $markdownPrice) / $baseSelling) * 100), 2);
            }

            DB::table('stock_batches')->where('id', $record->id)->update([
                'markdown_price_paise' => $markdownPrice,
                'markdown_pct' => $markdownPct,
                'markdown_applied_at' => now(),
                'updated_at' => now(),
            ]);

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'inventory',
                action: 'batch.markdown_applied',
                entityType: 'stock_batch',
                entityId: (string) $record->id,
                entityLabel: (string) $record->batch_number,
                after: [
                    'store_item_id' => (string) $storeItem->id,
                    'sku' => (string) $storeItem->sku,
                    'markdown_price_paise' => $markdownPrice,
                    'markdown_pct' => $markdownPct,
                ],
                request: $request,
            );
        }

        $updated = DB::table('stock_batches')->where('id', $record->id)->first();
        if ($updated) {
            $storeTz = $this->resolveStoreTimezone($tenantId, (string) $storeItem->store_id);
            $updated = $this->attachExpiryFields($updated, $storeTz);
        }

        return ApiResponse::ok($updated);
    }

    private function resolveTenantId(Request $request): string
    {
        return (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: app(TenantContext::class)->id()
            ?: ''
        );
    }

    private function resolveStoreTimezone(string $tenantId, ?string $storeId): string
    {
        if ($storeId !== null && $storeId !== '') {
            $rawStoreTz = (string) (DB::table('stores')->where('id', $storeId)->value('timezone') ?? '');
            $cleanStoreTz = OrderNumberGenerator::sanitizeTimezone($rawStoreTz);
            if ($cleanStoreTz !== null) {
                return $cleanStoreTz;
            }
        }

        return $this->resolveTenantFallbackTimezone($tenantId);
    }

    private function resolveTenantFallbackTimezone(string $tenantId): string
    {
        if ($tenantId !== '') {
            $rawTenantTz = (string) (DB::table('tenants')->where('id', $tenantId)->value('timezone') ?? '');
            $cleanTenantTz = OrderNumberGenerator::sanitizeTimezone($rawTenantTz);
            if ($cleanTenantTz !== null) {
                return $cleanTenantTz;
            }
        }

        return 'Asia/Kolkata';
    }

    private function attachExpiryFields(object $batch, string $storeTz): object
    {
        $expiryRaw = $batch->expiry_date ?? $batch->expires_on ?? null;
        $meta = self::computeExpiryMeta($expiryRaw !== null ? (string) $expiryRaw : null, $storeTz);
        $batch->days_to_expiry = $meta['days_to_expiry'];
        $batch->expiry_bucket = $meta['expiry_bucket'];

        return $batch;
    }

    /**
     * @return array{days_to_expiry: ?int, expiry_bucket: string}
     */
    private static function computeExpiryMeta(?string $expiryRaw, string $storeTz): array
    {
        if ($expiryRaw === null || trim($expiryRaw) === '') {
            return [
                'days_to_expiry' => null,
                'expiry_bucket' => 'no_expiry',
            ];
        }

        $todayDate = Carbon::now($storeTz)->startOfDay()->toDateString();
        $expDate = Carbon::parse($expiryRaw, $storeTz)->startOfDay()->toDateString();
        $days = (int) round(
            Carbon::createFromFormat('!Y-m-d', $todayDate, 'UTC')
                ->diffInDays(Carbon::createFromFormat('!Y-m-d', $expDate, 'UTC'), false)
        );

        $bucket = match (true) {
            $days < 0 => 'expired',
            $days <= 7 => 'critical_7d',
            $days <= 30 => 'warning_30d',
            $days <= 90 => 'upcoming_90d',
            default => 'healthy',
        };

        return [
            'days_to_expiry' => $days,
            'expiry_bucket' => $bucket,
        ];
    }
}
