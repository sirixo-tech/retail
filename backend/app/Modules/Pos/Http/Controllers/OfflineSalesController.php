<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Pos\Actions\CompleteCashSale;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use RuntimeException;

class OfflineSalesController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: '');
        $perPage = min(100, max(10, (int) $request->query('per_page', 25)));
        $page = max(1, (int) $request->query('page', 1));

        $base = DB::table('offline_sales as os')
            ->leftJoin('stores as st', 'st.id', '=', 'os.store_id')
            ->where('os.tenant_id', $tenantId);

        $summaryRow = DB::table('offline_sales')
            ->where('tenant_id', $tenantId)
            ->selectRaw("
                COUNT(*) as total,
                SUM(CASE WHEN status = 'synced' THEN 1 ELSE 0 END) as synced,
                SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as rejected,
                SUM(CASE WHEN status = 'discarded' THEN 1 ELSE 0 END) as discarded
            ")
            ->first();

        if ($status = trim((string) $request->query('status', ''))) {
            $base->where('os.status', $status);
        }
        if ($storeId = trim((string) $request->query('store_id', ''))) {
            $base->where('os.store_id', $storeId);
        }
        if ($cashierId = trim((string) $request->query('cashier_id', ''))) {
            $base->where('os.cashier_id', $cashierId);
        }
        if ($from = trim((string) $request->query('from', ''))) {
            $base->where('os.rung_up_at', '>=', $from.' 00:00:00');
        }
        if ($to = trim((string) $request->query('to', ''))) {
            $base->where('os.rung_up_at', '<=', $to.' 23:59:59');
        }
        if ($q = trim((string) $request->query('q', ''))) {
            $like = '%'.$q.'%';
            $base->where(function ($sub) use ($like): void {
                $sub->where('os.customer_name', 'like', $like)
                    ->orWhere('os.cashier_name', 'like', $like)
                    ->orWhere('os.provisional_number', 'like', $like)
                    ->orWhere('os.sale_number', 'like', $like)
                    ->orWhere('os.rejection_reason', 'like', $like);
            });
        }

        $total = (clone $base)->count();
        $rows = $base
            ->select([
                'os.*',
                'st.name as store_name',
            ])
            ->orderByDesc('os.rung_up_at')
            ->offset(($page - 1) * $perPage)
            ->limit($perPage)
            ->get()
            ->map(function ($r) {
                $r->payload = is_string($r->payload) ? json_decode($r->payload, true) : $r->payload;

                return $r;
            });

        $stores = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderBy('name')
            ->get(['id', 'name', 'location_role']);

        $cashiers = DB::table('offline_sales')
            ->where('tenant_id', $tenantId)
            ->whereNotNull('cashier_id')
            ->distinct()
            ->get(['cashier_id as id', 'cashier_name as name']);

        return ApiResponse::ok([
            'summary' => [
                'total' => (int) ($summaryRow->total ?? 0),
                'synced' => (int) ($summaryRow->synced ?? 0),
                'rejected' => (int) ($summaryRow->rejected ?? 0),
                'discarded' => (int) ($summaryRow->discarded ?? 0),
            ],
            'items' => $rows,
            'meta' => [
                'total' => $total,
                'page' => $page,
                'per_page' => $perPage,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
            'filters' => [
                'stores' => $stores,
                'cashiers' => $cashiers,
            ],
        ]);
    }

    public function retry(Request $request, string $offlineSale, CompleteCashSale $complete): JsonResponse
    {
        $tenantId = (string) ($request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: '');
        $row = DB::table('offline_sales')
            ->where('tenant_id', $tenantId)
            ->where('id', $offlineSale)
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Offline sale record not found.', 404);
        }
        if ($row->status === 'synced') {
            return ApiResponse::ok(['status' => 'synced', 'sale_id' => $row->sale_id, 'sale_number' => $row->sale_number]);
        }
        if ($row->status === 'discarded') {
            return ApiResponse::error('conflict.discarded', 'Discarded offline sales cannot be retried.', 409);
        }

        $store = Store::query()->where('tenant_id', $tenantId)->find($row->store_id);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store location not found.', 404);
        }

        $payload = is_string($row->payload) ? json_decode($row->payload, true) : (array) $row->payload;

        $originalCashierId = trim((string) ($row->cashier_id ?? ($payload['cashier_id'] ?? '')));
        $queuedRedeemPoints = max(0, (int) ($payload['loyalty_points'] ?? $payload['redeem_points'] ?? 0));
        $queuedCouponCode = isset($payload['coupon_code']) && trim((string) $payload['coupon_code']) !== ''
            ? trim((string) $payload['coupon_code'])
            : null;

        try {
            $sale = $complete->handle(
                store: $store,
                userId: $originalCashierId !== '' ? $originalCashierId : (string) $request->user()->id,
                clientUuid: (string) $row->client_uuid,
                lines: $payload['lines'] ?? [],
                cashTenderPaise: (int) ($payload['cash_tender_paise'] ?? $row->total_paise),
                customerId: $payload['customer_id'] ?? null,
                redeemPoints: $queuedRedeemPoints,
                discountPaise: (int) ($payload['discount_paise'] ?? 0),
                payments: $payload['payments'] ?? null,
                oversell: false,
                counterId: $payload['terminal_id'] ?? null,
                couponCode: $queuedCouponCode,
            );

            DB::table('offline_sales')->where('id', $row->id)->update([
                'status' => 'synced',
                'sale_id' => $sale['id'] ?? null,
                'sale_number' => $sale['number'] ?? null,
                'synced_at' => now(),
                'rejection_code' => null,
                'rejection_reason' => null,
                'updated_at' => now(),
            ]);

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: (string) $request->user()->id,
                module: 'pos',
                action: 'offline_sale.retried_synced',
                entityType: 'offline_sale',
                entityId: (string) $row->id,
                entityLabel: (string) ($sale['number'] ?? $row->provisional_number),
                before: ['status' => $row->status, 'rejection_reason' => $row->rejection_reason],
                after: ['status' => 'synced', 'sale_id' => $sale['id'] ?? null],
            );

            return ApiResponse::ok(['status' => 'synced', 'sale' => $sale]);
        } catch (RuntimeException $e) {
            DB::table('offline_sales')->where('id', $row->id)->update([
                'status' => 'rejected',
                'rejection_code' => $e->getMessage(),
                'rejection_reason' => $this->friendlyReason($e->getMessage()),
                'updated_at' => now(),
            ]);

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: (string) $request->user()->id,
                module: 'pos',
                action: 'offline_sale.retry_failed',
                entityType: 'offline_sale',
                entityId: (string) $row->id,
                entityLabel: (string) $row->provisional_number,
                status: 'failed',
                severity: 'warning',
                after: ['rejection_code' => $e->getMessage()],
            );

            return ApiResponse::error($e->getMessage(), $this->friendlyReason($e->getMessage()), 422);
        }
    }

    public function discard(Request $request, string $offlineSale): JsonResponse
    {
        $tenantId = (string) ($request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: '');
        $row = DB::table('offline_sales')
            ->where('tenant_id', $tenantId)
            ->where('id', $offlineSale)
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Offline sale record not found.', 404);
        }
        if ($row->status === 'synced') {
            return ApiResponse::error('conflict.already_synced', 'Synced sales cannot be discarded; void the invoice instead.', 409);
        }

        $reason = trim((string) $request->input('reason', 'Discarded by supervisor'));
        DB::table('offline_sales')->where('id', $row->id)->update([
            'status' => 'discarded',
            'rejection_reason' => $reason ?: $row->rejection_reason,
            'discarded_by' => $request->user()->id,
            'discarded_at' => now(),
            'updated_at' => now(),
        ]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: (string) $request->user()->id,
            module: 'pos',
            action: 'offline_sale.discarded',
            entityType: 'offline_sale',
            entityId: (string) $row->id,
            entityLabel: (string) $row->provisional_number,
            before: ['status' => $row->status],
            after: ['status' => 'discarded', 'reason' => $reason],
            severity: 'warning',
        );

        return ApiResponse::ok(['id' => $row->id, 'status' => 'discarded']);
    }

    private function friendlyReason(string $code): string
    {
        return match ($code) {
            'conflict.insufficient_stock' => 'Stock no longer available at this store.',
            'conflict.shift_open' => 'No open register shift on this store.',
            'price.too_high', 'price.too_low' => 'Product price or tier changed since offline checkout.',
            default => str_replace('_', ' ', $code),
        };
    }
}
