<?php

declare(strict_types=1);

namespace App\Modules\Notifications\Http\Controllers;

use App\Modules\Identity\Models\TerminalDevice;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Notifications\Services\InAppNotificationService;
use App\Support\ApiResponse;
use App\Support\IsoTime;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class NotificationController
{
    /** @var list<string> */
    private const OUTBOUND_LOG_CHANNELS = ['sms', 'whatsapp', 'email', 'driver_dispatch'];

    /** @var list<string> */
    private const LEGACY_LOG_STATUSES = ['sent', 'failed', 'not_configured', 'queued', 'suppressed'];

    private function resolveTenantId(Request $request): string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        if ($request->hasSession()) {
            $fromSession = (string) ($request->session()->get('tenant_id') ?? '');
            if ($fromSession !== '') {
                return $fromSession;
            }
        }
        $fromCtx = (string) (app(TenantContext::class)->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        $user = $request->user();
        if ($user && ! empty($user->tenant_id)) {
            return (string) $user->tenant_id;
        }

        return '';
    }

    /**
     * Detect whether the authenticated caller is a Supplier user (strict fail-closed isolation).
     *
     * @return array{is_supplier: bool, supplier_id: ?string}
     */
    private function resolveSupplierContext(Request $request, string $tenantId): array
    {
        $user = $request->user();
        if (! $user || $user instanceof TerminalDevice) {
            return ['is_supplier' => false, 'supplier_id' => null];
        }

        $userId = (string) $user->id;
        if (Schema::hasTable('suppliers') && Schema::hasColumn('suppliers', 'user_id')) {
            $activeSupplier = DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $userId)
                ->whereNull('deleted_at')
                ->first(['id']);
            if ($activeSupplier) {
                return ['is_supplier' => true, 'supplier_id' => (string) $activeSupplier->id];
            }

            // Fail-closed: if user is a supplier kind, had a soft-deleted supplier, or only holds supplier roles,
            // NEVER fall through to staff/tenant notification logs.
            $isSupplierKind = (string) ($user->kind ?? '') === 'supplier';
            $hadDeletedSupplier = DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $userId)
                ->whereNotNull('deleted_at')
                ->exists();
            $staffRole = Schema::hasTable('staff_profiles') && Schema::hasColumn('staff_profiles', 'role')
                ? strtolower(trim((string) (DB::table('staff_profiles')->where('tenant_id', $tenantId)->where('user_id', $userId)->value('role') ?? '')))
                : '';
            $hasOnlySupplierRole = false;
            if (Schema::hasTable('model_has_roles') && Schema::hasTable('roles')) {
                $roleNames = DB::table('model_has_roles as mhr')
                    ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                    ->where('mhr.model_id', $userId)
                    ->where('r.tenant_id', $tenantId)
                    ->pluck('r.name')
                    ->map(static fn ($n): string => strtolower(trim((string) $n)))
                    ->all();
                $sawSupplier = false;
                $sawOther = false;
                foreach ($roleNames as $rn) {
                    if ($rn === 'supplier' || str_starts_with($rn, 'supplier_')) {
                        $sawSupplier = true;
                    } else {
                        $sawOther = true;
                    }
                }
                $hasOnlySupplierRole = $sawSupplier && ! $sawOther;
            }

            if ($isSupplierKind || $hadDeletedSupplier || $staffRole === 'supplier' || $hasOnlySupplierRole) {
                return ['is_supplier' => true, 'supplier_id' => null];
            }
        }

        return ['is_supplier' => false, 'supplier_id' => null];
    }

    /**
     * Build the strictly scoped base query on `in_app_notifications` for the current actor.
     *
     * @param  list<string>|null  $assignedStoreIds
     */
    private function scopedInAppQuery(
        string $tenantId,
        bool $isSupplier,
        ?string $supplierId,
        ?string $userId,
        ?array $assignedStoreIds,
        ?string $requestedStoreId = null,
    ): Builder {
        $query = DB::table('in_app_notifications')
            ->where('tenant_id', $tenantId);

        if ($isSupplier) {
            $query->where('audience', 'supplier');
            if ($supplierId === null) {
                return $query->whereRaw('1 = 0');
            }

            return $query->where('recipient_supplier_id', $supplierId);
        }

        $query->where('audience', 'staff');

        if ($userId !== null) {
            $query->where(function ($q) use ($userId): void {
                $q->whereNull('recipient_user_id')
                    ->orWhere('recipient_user_id', $userId);
            });
        } else {
            $query->whereNull('recipient_user_id');
        }

        if ($assignedStoreIds !== null) {
            if ($assignedStoreIds === []) {
                $query->whereNull('store_id');
            } else {
                $query->where(function ($q) use ($assignedStoreIds): void {
                    $q->whereNull('store_id')
                        ->orWhereIn('store_id', $assignedStoreIds);
                });
            }
        }

        if ($requestedStoreId !== null && Str::isUuid($requestedStoreId)) {
            if ($assignedStoreIds === null || in_array($requestedStoreId, $assignedStoreIds, true)) {
                $query->where(function ($q) use ($requestedStoreId): void {
                    $q->whereNull('store_id')
                        ->orWhere('store_id', $requestedStoreId);
                });
            }
        }

        return $query;
    }

    /**
     * @return array<string, mixed>
     */
    private function presentInAppRow(object $row): array
    {
        $meta = [];
        if (! empty($row->meta_json)) {
            $decoded = is_string($row->meta_json) ? json_decode($row->meta_json, true) : $row->meta_json;
            if (is_array($decoded)) {
                $meta = $decoded;
            }
        }

        $title = (string) ($row->title ?? '');
        $body = $row->body !== null ? (string) $row->body : null;
        $detail = $body !== null && $body !== '' ? "{$title} — {$body}" : $title;
        $isRead = $row->read_at !== null;

        return [
            'id' => (string) $row->id,
            'source' => 'in_app',
            'audience' => (string) ($row->audience ?? 'staff'),
            'store_id' => $row->store_id ? (string) $row->store_id : null,
            'category' => (string) ($row->category ?? 'system'),
            'event_key' => (string) ($row->event_key ?? 'system.notice'),
            'title' => $title,
            'body' => $body,
            'action_url' => $row->action_url ? (string) $row->action_url : null,
            'meta' => $meta,
            'read_at' => IsoTime::toIso($row->read_at),
            'is_read' => $isRead,
            // Backward-compatible fields for existing Console bell drawer & /notifications page
            'channel' => 'in_app',
            'template' => (string) ($row->event_key ?? 'system.notice'),
            'status' => $isRead ? 'read' : 'unread',
            'reference_id' => isset($meta['order_id'])
                ? (string) $meta['order_id']
                : (isset($meta['reference_id']) ? (string) $meta['reference_id'] : null),
            'detail' => $detail,
            'created_at' => IsoTime::toIso($row->created_at),
        ];
    }

    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        $supplierCtx = $this->resolveSupplierContext($request, $tenantId);
        $isSupplier = $supplierCtx['is_supplier'];
        $supplierId = $supplierCtx['supplier_id'];

        $channel = strtolower(trim((string) $request->query('channel', '')));
        $scope = strtolower(trim((string) $request->query('scope', '')));
        $category = strtolower(trim((string) $request->query('category', '')));
        $status = strtolower(trim((string) $request->query('status', '')));
        $unreadOnly = $request->boolean('unread_only', false) || $status === 'unread';
        $search = trim((string) $request->query('search', ''));
        $limit = min(200, max(10, (int) $request->query('limit', 100)));
        $withSummary = (bool) ($request->query('with_summary') || $request->query('summary'));
        $hasInAppTable = Schema::hasTable('in_app_notifications');

        // STRICT SUPPLIER ISOLATION: zero access to notification_logs or tenant customer SMS/Email logs.
        if ($isSupplier) {
            if (! $hasInAppTable || $supplierId === null) {
                if ($withSummary) {
                    return ApiResponse::ok([
                        'items' => [],
                        'summary' => $this->emptySupplierSummary(),
                    ]);
                }

                return ApiResponse::ok([]);
            }

            $base = $this->scopedInAppQuery($tenantId, true, $supplierId, null, null);
            $filtered = clone $base;

            if ($category !== '' && $category !== 'all') {
                $filtered->where('category', $category);
            }
            if ($unreadOnly) {
                $filtered->whereNull('read_at');
            } elseif ($status === 'read') {
                $filtered->whereNotNull('read_at');
            }
            if ($search !== '') {
                $term = '%'.$search.'%';
                $filtered->where(function ($q) use ($term): void {
                    $q->where('title', 'like', $term)
                        ->orWhere('body', 'like', $term)
                        ->orWhere('event_key', 'like', $term)
                        ->orWhere('category', 'like', $term);
                });
            }

            $items = $filtered->orderByDesc('created_at')
                ->limit($limit)
                ->get()
                ->map(fn (object $r): array => $this->presentInAppRow($r))
                ->values();

            if ($withSummary) {
                $totalCount = (clone $base)->count();
                $unreadCount = (clone $base)->whereNull('read_at')->count();
                $byCategory = $this->categoryBreakdown($base);

                return ApiResponse::ok([
                    'items' => $items,
                    'summary' => [
                        'total' => $totalCount,
                        'unread_count' => $unreadCount,
                        'read_count' => max(0, $totalCount - $unreadCount),
                        'sent' => $totalCount,
                        'not_configured' => 0,
                        'failed' => 0,
                        'by_category' => $byCategory,
                        'by_channel' => [
                            'in_app' => $totalCount,
                            'sms' => 0,
                            'whatsapp' => 0,
                            'email' => 0,
                            'system' => 0,
                        ],
                        'channels' => [
                            'in_app' => $totalCount,
                            'sms' => 0,
                            'whatsapp' => 0,
                            'email' => 0,
                            'system' => 0,
                        ],
                    ],
                ]);
            }

            return ApiResponse::ok($items);
        }

        // STAFF / OWNER / TERMINAL FLOW
        $user = $request->user();
        $userId = ($user && ! ($user instanceof TerminalDevice)) ? (string) $user->id : null;
        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
        $requestedStoreId = trim((string) $request->query('store_id', '')) ?: null;

        $inAppBase = $hasInAppTable
            ? $this->scopedInAppQuery($tenantId, false, null, $userId, $assignedStoreIds, $requestedStoreId)
            : null;
        $inAppTotal = $inAppBase ? (clone $inAppBase)->count() : 0;

        $logsBase = $this->scopedLogsQuery($tenantId, $assignedStoreIds, $requestedStoreId);
        $logsTotal = Schema::hasTable('notification_logs') ? (clone $logsBase)->count() : 0;

        $explicitOutboundLogs = $scope === 'logs'
            || in_array($channel, self::OUTBOUND_LOG_CHANNELS, true)
            || in_array($status, self::LEGACY_LOG_STATUSES, true);
        $explicitInApp = $scope === 'in_app'
            || $channel === 'in_app'
            || ($category !== '' && $category !== 'all')
            || $unreadOnly
            || $status === 'read';

        // Default bell drawer uses `in_app_notifications` when available; gracefully falls back to
        // `notification_logs` when staff explicitly requests outbound channels (sms/whatsapp/email)
        // or when no in-app rows exist yet (legacy `/notifications` diagnostics compatibility).
        $useLogs = $explicitOutboundLogs || (! $explicitInApp && $inAppTotal === 0 && $logsTotal > 0);

        if ($useLogs) {
            $logQuery = clone $logsBase;
            if ($channel !== '' && $channel !== 'all') {
                $logQuery->where('channel', $channel);
            }
            if ($status !== '' && $status !== 'all') {
                $logQuery->where('status', $status);
            }
            if ($search !== '') {
                $searchTerm = '%'.$search.'%';
                $logQuery->where(function ($q) use ($searchTerm): void {
                    $q->where('detail', 'like', $searchTerm)
                        ->orWhere('template', 'like', $searchTerm)
                        ->orWhere('channel', 'like', $searchTerm);
                });
            }

            $rows = $logQuery->orderByDesc('created_at')
                ->limit($limit)
                ->get(['id', 'channel', 'template', 'status', 'reference_id', 'detail', 'created_at']);

            if ($withSummary) {
                return ApiResponse::ok([
                    'items' => $rows,
                    'summary' => $this->buildStaffSummary($inAppBase, $logsBase, $inAppTotal, $logsTotal, true),
                ]);
            }

            return ApiResponse::ok($rows);
        }

        $items = collect();
        if ($inAppBase !== null) {
            $filtered = clone $inAppBase;
            if ($category !== '' && $category !== 'all') {
                $filtered->where('category', $category);
            }
            if ($unreadOnly) {
                $filtered->whereNull('read_at');
            } elseif ($status === 'read') {
                $filtered->whereNotNull('read_at');
            }
            if ($search !== '') {
                $term = '%'.$search.'%';
                $filtered->where(function ($q) use ($term): void {
                    $q->where('title', 'like', $term)
                        ->orWhere('body', 'like', $term)
                        ->orWhere('event_key', 'like', $term)
                        ->orWhere('category', 'like', $term);
                });
            }

            $items = $filtered->orderByDesc('created_at')
                ->limit($limit)
                ->get()
                ->map(fn (object $r): array => $this->presentInAppRow($r))
                ->values();
        }

        if ($withSummary) {
            return ApiResponse::ok([
                'items' => $items,
                'summary' => $this->buildStaffSummary($inAppBase, $logsBase, $inAppTotal, $logsTotal, false),
            ]);
        }

        return ApiResponse::ok($items);
    }

    public function markRead(Request $request, string $id): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }
        if (! Schema::hasTable('in_app_notifications')) {
            return ApiResponse::error('not_found', 'Notification not found.', 404);
        }

        $supplierCtx = $this->resolveSupplierContext($request, $tenantId);
        if ($supplierCtx['is_supplier'] && $supplierCtx['supplier_id'] === null) {
            return ApiResponse::error('auth.forbidden', 'Supplier account is inactive.', 403);
        }

        $user = $request->user();
        $userId = ($user && ! ($user instanceof TerminalDevice)) ? (string) $user->id : null;
        $assignedStoreIds = $supplierCtx['is_supplier']
            ? null
            : app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);

        $base = $this->scopedInAppQuery(
            $tenantId,
            $supplierCtx['is_supplier'],
            $supplierCtx['supplier_id'],
            $userId,
            $assignedStoreIds
        );

        $existing = (clone $base)->where('id', $id)->first(['id', 'read_at']);
        if (! $existing) {
            return ApiResponse::error('not_found', 'Notification not found.', 404);
        }

        $readAt = $existing->read_at;
        if ($readAt === null) {
            $now = now();
            DB::table('in_app_notifications')
                ->where('id', $id)
                ->where('tenant_id', $tenantId)
                ->update([
                    'read_at' => $now,
                    'updated_at' => $now,
                ]);
            $readAt = $now;
        }

        $unreadCount = (clone $base)->whereNull('read_at')->count();

        return ApiResponse::ok([
            'id' => $id,
            'read' => true,
            'read_at' => IsoTime::toIso($readAt),
            'unread_count' => $unreadCount,
        ]);
    }

    public function markAllRead(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }
        if (! Schema::hasTable('in_app_notifications')) {
            return ApiResponse::ok(['read_all' => true, 'marked' => 0, 'unread_count' => 0]);
        }

        $supplierCtx = $this->resolveSupplierContext($request, $tenantId);
        if ($supplierCtx['is_supplier'] && $supplierCtx['supplier_id'] === null) {
            return ApiResponse::error('auth.forbidden', 'Supplier account is inactive.', 403);
        }

        $user = $request->user();
        $userId = ($user && ! ($user instanceof TerminalDevice)) ? (string) $user->id : null;
        $assignedStoreIds = $supplierCtx['is_supplier']
            ? null
            : app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);

        $base = $this->scopedInAppQuery(
            $tenantId,
            $supplierCtx['is_supplier'],
            $supplierCtx['supplier_id'],
            $userId,
            $assignedStoreIds
        );

        $category = strtolower(trim((string) ($request->input('category') ?? $request->query('category', ''))));
        $updateQuery = (clone $base)->whereNull('read_at');
        if ($category !== '' && $category !== 'all') {
            $updateQuery->where('category', $category);
        }

        $now = now();
        $marked = $updateQuery->update([
            'read_at' => $now,
            'updated_at' => $now,
        ]);
        $unreadCount = (clone $base)->whereNull('read_at')->count();

        return ApiResponse::ok([
            'read_all' => true,
            'marked' => $marked,
            'unread_count' => $unreadCount,
        ]);
    }

    public function destroy(Request $request, string $id): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        $supplierCtx = $this->resolveSupplierContext($request, $tenantId);
        if ($supplierCtx['is_supplier']) {
            if ($supplierCtx['supplier_id'] === null) {
                return ApiResponse::error('auth.forbidden', 'Supplier account is inactive.', 403);
            }
            $deleted = Schema::hasTable('in_app_notifications')
                ? $this->scopedInAppQuery($tenantId, true, $supplierCtx['supplier_id'], null, null)
                    ->where('id', $id)
                    ->delete()
                : 0;
            if (! $deleted) {
                return ApiResponse::error('not_found', 'Notification not found.', 404);
            }

            return ApiResponse::ok(['deleted' => true]);
        }

        $user = $request->user();
        $userId = ($user && ! ($user instanceof TerminalDevice)) ? (string) $user->id : null;
        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);

        $deleted = 0;
        if (Schema::hasTable('in_app_notifications')) {
            $deleted = $this->scopedInAppQuery($tenantId, false, null, $userId, $assignedStoreIds)
                ->where('id', $id)
                ->delete();
        }

        if (! $deleted && Schema::hasTable('notification_logs')) {
            $deleted = $this->scopedLogsQuery($tenantId, $assignedStoreIds)
                ->where('id', $id)
                ->delete();
        }

        if (! $deleted) {
            return ApiResponse::error('not_found', 'Notification not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    public function clearAll(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        $supplierCtx = $this->resolveSupplierContext($request, $tenantId);
        if ($supplierCtx['is_supplier']) {
            if ($supplierCtx['supplier_id'] === null) {
                return ApiResponse::error('auth.forbidden', 'Supplier account is inactive.', 403);
            }
            $deleted = Schema::hasTable('in_app_notifications')
                ? $this->scopedInAppQuery($tenantId, true, $supplierCtx['supplier_id'], null, null)->delete()
                : 0;

            return ApiResponse::ok(['cleared' => true, 'count' => $deleted]);
        }

        $user = $request->user();
        $userId = ($user && ! ($user instanceof TerminalDevice)) ? (string) $user->id : null;
        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
        $scope = strtolower(trim((string) ($request->input('scope') ?? $request->query('scope', ''))));

        $deleted = 0;
        if ($scope !== 'logs' && Schema::hasTable('in_app_notifications')) {
            $deleted += $this->scopedInAppQuery($tenantId, false, null, $userId, $assignedStoreIds)->delete();
        }
        if ($scope !== 'in_app' && Schema::hasTable('notification_logs')) {
            $deleted += $this->scopedLogsQuery($tenantId, $assignedStoreIds)->delete();
        }

        return ApiResponse::ok(['cleared' => true, 'count' => $deleted]);
    }

    /**
     * @param  list<string>|null  $assignedStoreIds
     */
    private function scopedLogsQuery(string $tenantId, ?array $assignedStoreIds, ?string $requestedStoreId = null): Builder
    {
        $query = DB::table('notification_logs')->where('tenant_id', $tenantId);
        $hasStoreCol = Schema::hasTable('notification_logs') && Schema::hasColumn('notification_logs', 'store_id');

        if ($hasStoreCol && $assignedStoreIds !== null) {
            if ($assignedStoreIds === []) {
                $query->whereNull('store_id');
            } else {
                $query->where(function ($q) use ($assignedStoreIds): void {
                    $q->whereNull('store_id')
                        ->orWhereIn('store_id', $assignedStoreIds);
                });
            }
        }

        if ($hasStoreCol && $requestedStoreId !== null && Str::isUuid($requestedStoreId)) {
            if ($assignedStoreIds === null || in_array($requestedStoreId, $assignedStoreIds, true)) {
                $query->where(function ($q) use ($requestedStoreId): void {
                    $q->whereNull('store_id')
                        ->orWhere('store_id', $requestedStoreId);
                });
            }
        }

        return $query;
    }

    /**
     * @return array<string, int>
     */
    private function categoryBreakdown(?Builder $base): array
    {
        $counts = array_fill_keys(InAppNotificationService::CATEGORIES, 0);
        if ($base === null) {
            return $counts;
        }

        $rows = (clone $base)
            ->selectRaw('category, COUNT(*) as cnt')
            ->groupBy('category')
            ->pluck('cnt', 'category');

        foreach ($rows as $cat => $cnt) {
            $counts[(string) $cat] = (int) $cnt;
        }

        return $counts;
    }

    /**
     * @return array<string, mixed>
     */
    private function buildStaffSummary(
        ?Builder $inAppBase,
        Builder $logsBase,
        int $inAppTotal,
        int $logsTotal,
        bool $logsMode,
    ): array {
        $unreadCount = $inAppBase ? (clone $inAppBase)->whereNull('read_at')->count() : 0;
        $byCategory = $this->categoryBreakdown($inAppBase);

        $hasLogs = Schema::hasTable('notification_logs');
        $sentCount = $hasLogs ? (clone $logsBase)->where('status', 'sent')->count() : 0;
        $unconfiguredCount = $hasLogs ? (clone $logsBase)->where('status', 'not_configured')->count() : 0;
        $failedCount = $hasLogs ? (clone $logsBase)->where('status', 'failed')->count() : 0;

        $smsCount = $hasLogs ? (clone $logsBase)->where('channel', 'sms')->count() : 0;
        $whatsappCount = $hasLogs ? (clone $logsBase)->where('channel', 'whatsapp')->count() : 0;
        $emailCount = $hasLogs ? (clone $logsBase)->where('channel', 'email')->count() : 0;
        $systemLogCount = $hasLogs ? (clone $logsBase)->where('channel', 'system')->count() : 0;

        $byChannel = [
            'in_app' => $inAppTotal,
            'sms' => $smsCount,
            'whatsapp' => $whatsappCount,
            'email' => $emailCount,
            'system' => $systemLogCount,
        ];

        return [
            'total' => $logsMode ? $logsTotal : $inAppTotal,
            'unread_count' => $unreadCount,
            'read_count' => max(0, $inAppTotal - $unreadCount),
            'in_app_total' => $inAppTotal,
            'logs_total' => $logsTotal,
            'sent' => $sentCount,
            'not_configured' => $unconfiguredCount,
            'failed' => $failedCount,
            'by_category' => $byCategory,
            'by_channel' => $byChannel,
            'channels' => $byChannel,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function emptySupplierSummary(): array
    {
        return [
            'total' => 0,
            'unread_count' => 0,
            'read_count' => 0,
            'sent' => 0,
            'not_configured' => 0,
            'failed' => 0,
            'by_category' => array_fill_keys(InAppNotificationService::CATEGORIES, 0),
            'by_channel' => ['in_app' => 0, 'sms' => 0, 'whatsapp' => 0, 'email' => 0, 'system' => 0],
            'channels' => ['in_app' => 0, 'sms' => 0, 'whatsapp' => 0, 'email' => 0, 'system' => 0],
        ];
    }
}
