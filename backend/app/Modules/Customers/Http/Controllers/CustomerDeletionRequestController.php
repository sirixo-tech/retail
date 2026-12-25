<?php

declare(strict_types=1);

namespace App\Modules\Customers\Http\Controllers;

use App\Modules\Customers\Services\CustomerAccountDeletionService;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

class CustomerDeletionRequestController
{
    public function __construct(
        private readonly CustomerAccountDeletionService $deletionService,
    ) {}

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

    /**
     * GET /api/v1/customers/deletion-requests?status=all|pending|completed|rejected
     */
    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $statusFilter = strtolower(trim((string) $request->query('status', 'all')));
        $allowedStatuses = ['pending', 'completed', 'rejected', 'cancelled'];

        $countsRaw = DB::table('customer_deletion_requests')
            ->where('tenant_id', $tenantId)
            ->selectRaw('status, COUNT(*) as cnt')
            ->groupBy('status')
            ->pluck('cnt', 'status');

        $counts = [
            'pending' => (int) ($countsRaw['pending'] ?? 0),
            'completed' => (int) ($countsRaw['completed'] ?? 0),
            'rejected' => (int) ($countsRaw['rejected'] ?? 0),
            'cancelled' => (int) ($countsRaw['cancelled'] ?? 0),
        ];
        $counts['all'] = $counts['pending'] + $counts['completed'] + $counts['rejected'] + $counts['cancelled'];

        $query = DB::table('customer_deletion_requests as cdr')
            ->leftJoin('customers as c', 'c.id', '=', 'cdr.customer_id')
            ->leftJoin('users as u', 'u.id', '=', 'cdr.reviewed_by')
            ->where('cdr.tenant_id', $tenantId);

        if ($statusFilter !== '' && $statusFilter !== 'all' && in_array($statusFilter, $allowedStatuses, true)) {
            $query->where('cdr.status', $statusFilter);
        }

        $rows = $query
            ->orderByRaw("CASE WHEN cdr.status = 'pending' THEN 0 ELSE 1 END ASC")
            ->orderByDesc('cdr.requested_at')
            ->limit(200)
            ->get([
                'cdr.*',
                'c.name as customer_name',
                'c.phone_e164 as customer_phone',
                'c.email as customer_email',
                'c.deleted_at as customer_deleted_at',
                'u.name as reviewed_by_name',
            ]);

        $items = $rows->map(function ($row) use ($tenantId): array {
            $snapshot = is_string($row->blockers_snapshot ?? null)
                ? json_decode($row->blockers_snapshot, true)
                : (is_array($row->blockers_snapshot ?? null) ? $row->blockers_snapshot : null);

            $liveBlockers = null;
            if ($row->status === 'pending' && $row->customer_name !== null && $row->customer_deleted_at === null) {
                $liveBlockers = $this->deletionService->evaluateBlockers($tenantId, (object) [
                    'id' => $row->customer_id,
                    'phone_e164' => $row->customer_phone,
                ]);
            }

            $effectiveBlockers = $liveBlockers ?? (is_array($snapshot) ? $snapshot : null);

            return [
                'id' => (string) $row->id,
                'tenant_id' => (string) $row->tenant_id,
                'customer_id' => (string) $row->customer_id,
                'customer_name' => $row->customer_name ?? 'Deleted Customer',
                'customer_phone' => $row->customer_phone,
                'customer_email' => $row->customer_email,
                'requested_via' => (string) $row->requested_via,
                'reason' => $row->reason,
                'status' => (string) $row->status,
                'blockers_snapshot' => is_array($snapshot) ? $snapshot : null,
                'live_blockers' => $liveBlockers,
                'blockers' => $effectiveBlockers,
                'can_delete' => (bool) ($effectiveBlockers['can_delete'] ?? false),
                'reviewed_by' => $row->reviewed_by ? (string) $row->reviewed_by : null,
                'reviewed_by_name' => $row->reviewed_by_name,
                'review_notes' => $row->review_notes,
                'requested_at' => $row->requested_at,
                'reviewed_at' => $row->reviewed_at,
                'completed_at' => $row->completed_at,
                'created_at' => $row->created_at,
            ];
        })->values()->all();

        return ApiResponse::ok([
            'requests' => $items,
            'counts' => $counts,
            'stats' => $counts,
        ]);
    }

    /**
     * POST /api/v1/customers/deletion-requests/{request}/approve
     */
    public function approve(Request $httpRequest, string $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($httpRequest);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $data = $httpRequest->validate([
            'review_notes' => ['nullable', 'string', 'max:500'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);
        $reviewNotesRaw = trim((string) ($data['review_notes'] ?? ($data['notes'] ?? '')));
        $reviewNotes = $reviewNotesRaw !== '' ? $reviewNotesRaw : null;

        if (! Str::isUuid($request)) {
            return ApiResponse::error('resource.not_found', 'Deletion request not found.', 404);
        }

        $row = DB::table('customer_deletion_requests')
            ->where('id', $request)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Deletion request not found.', 404);
        }

        if ($row->status !== 'pending') {
            return ApiResponse::error(
                'conflict.invalid_status',
                "Deletion request cannot be approved because its status is '{$row->status}'.",
                409,
            );
        }

        $customer = DB::table('customers')
            ->where('id', $row->customer_id)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->first();

        if (! $customer) {
            return ApiResponse::error('resource.not_found', 'Customer profile not found or already erased.', 404);
        }

        $reviewerId = (string) ($httpRequest->user()?->id ?? '');

        try {
            $erasure = $this->deletionService->executeApprovedErasure(
                $tenantId,
                $customer,
                $reviewerId,
                (string) $row->id,
                $reviewNotes,
            );
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'resource.not_found:')) {
                return ApiResponse::error('resource.not_found', substr($e->getMessage(), strlen('resource.not_found:')), 404);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        if (! empty($erasure['blocked'])) {
            return ApiResponse::error(
                'conflict.deletion_blocked',
                'Cannot erase customer account while open orders or open returns exist.',
                409,
                ['blockers' => $erasure['blockers']],
            );
        }

        $updatedRequest = DB::table('customer_deletion_requests')->where('id', $row->id)->first();
        if ($updatedRequest && is_string($updatedRequest->blockers_snapshot ?? null)) {
            $updatedRequest->blockers_snapshot = json_decode($updatedRequest->blockers_snapshot, true);
        }

        return ApiResponse::ok([
            'request' => $updatedRequest,
            'customer_id' => $erasure['customer_id'],
            'erasure_mode' => $erasure['erasure_mode'],
            'had_financial_records' => $erasure['had_financial_records'],
            'blockers' => $erasure['blockers'],
        ]);
    }

    /**
     * POST /api/v1/customers/deletion-requests/{request}/reject
     */
    public function reject(Request $httpRequest, string $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($httpRequest);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $data = $httpRequest->validate([
            'review_notes' => ['nullable', 'string', 'max:500'],
            'notes' => ['nullable', 'string', 'max:500'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);
        $reviewNotesRaw = trim((string) ($data['review_notes'] ?? ($data['notes'] ?? ($data['reason'] ?? ''))));
        $reviewNotes = $reviewNotesRaw !== '' ? $reviewNotesRaw : null;

        if (! Str::isUuid($request)) {
            return ApiResponse::error('resource.not_found', 'Deletion request not found.', 404);
        }

        $reviewerId = $httpRequest->user()?->id ? (string) $httpRequest->user()->id : null;
        $now = now();

        // HIGH-14 / B-HIGH-46: Atomically lock deletion request row & enforce status = 'pending' so concurrent approve+reject cannot revert 'completed'
        try {
            $lockedCustomerId = DB::transaction(function () use ($request, $tenantId, $reviewerId, $reviewNotes, $now): string {
                $locked = DB::table('customer_deletion_requests')
                    ->where('id', $request)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();

                if (! $locked) {
                    throw new RuntimeException('resource.not_found:Deletion request not found.');
                }

                if ($locked->status !== 'pending') {
                    throw new RuntimeException("conflict.invalid_status:Deletion request cannot be rejected because its status is '{$locked->status}'.");
                }

                $affected = DB::table('customer_deletion_requests')
                    ->where('id', $locked->id)
                    ->where('tenant_id', $tenantId)
                    ->where('status', 'pending')
                    ->update([
                        'status' => 'rejected',
                        'reviewed_by' => $reviewerId,
                        'review_notes' => $reviewNotes,
                        'reviewed_at' => $now,
                        'updated_at' => $now,
                    ]);

                if ($affected === 0) {
                    throw new RuntimeException('conflict.invalid_status:Deletion request status changed concurrently and can no longer be rejected.');
                }

                return (string) $locked->customer_id;
            });
        } catch (RuntimeException $e) {
            [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());
            if ($code === 'resource.not_found') {
                return ApiResponse::error($code, $msg, 404);
            }
            if (str_starts_with($code, 'conflict.')) {
                return ApiResponse::error($code, $msg, 409);
            }
            throw $e;
        }

        AuditLog::write($tenantId, $reviewerId, 'customer.deletion_rejected', $request, [
            'customer_id' => $lockedCustomerId,
            'review_notes' => $reviewNotes,
        ]);

        $updated = DB::table('customer_deletion_requests')->where('id', $request)->first();
        if ($updated && is_string($updated->blockers_snapshot ?? null)) {
            $updated->blockers_snapshot = json_decode($updated->blockers_snapshot, true);
        }

        return ApiResponse::ok([
            'request' => $updated,
        ]);
    }
}
