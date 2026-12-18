<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Services\BatchManagementService;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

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
