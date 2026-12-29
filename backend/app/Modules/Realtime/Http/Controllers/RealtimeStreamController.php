<?php

declare(strict_types=1);

namespace App\Modules\Realtime\Http\Controllers;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Models\TerminalDevice;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Support\ApiResponse;
use App\Support\IsoTime;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Worker-safe Server-Sent Events (SSE) controller for authenticated staff/suppliers
 * and public customer order tracking streams.
 *
 * Safeguards:
 *  - Closes Laravel session lock BEFORE streaming (`$request->session()->save()`).
 *  - Disconnects DB (`DB::disconnect()`) BEFORE entering the stream loop.
 *  - Enforces global active-slot semaphore (`REALTIME_SSE_MAX_WORKERS`, default 8, TTL 30s)
 *    with guaranteed `finally` release; falls back to polling cleanly when saturated.
 *  - Immediately falls back to polling on `cli-server` (`php artisan serve`) or when
 *    `REALTIME_SSE_ENABLED=false` (0s worker hold).
 *  - Bounds every stream window to `REALTIME_SSE_WINDOW_SECONDS` (default 18s, < Next.js 30s).
 */
class RealtimeStreamController
{
    private const SLOT_KEY_PREFIX = 'rt:v1:sse:slot:';

    private const SLOT_TTL_SECONDS = 30;

    private const PING_INTERVAL_SECONDS = 10.0;

    private const POLL_TICK_MICROSECONDS = 500_000;

    public function stream(Request $request): StreamedResponse|JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store workspace.', 401);
        }

        $supplierCtx = $this->resolveSupplierContext($request, $tenantId);
        if ($supplierCtx['is_supplier'] && $supplierCtx['supplier_id'] === null) {
            return ApiResponse::error('auth.forbidden', 'Supplier account is inactive.', 403);
        }

        $user = $request->user();
        $isSupplier = $supplierCtx['is_supplier'];
        $supplierId = $supplierCtx['supplier_id'];
        $audience = $isSupplier ? 'supplier' : 'staff';
        $userId = ($user && ! ($user instanceof TerminalDevice)) ? (string) $user->id : null;

        $allowedStoreIds = $isSupplier
            ? null
            : app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);

        $requestedStoreId = trim((string) $request->query('store_id', ''));
        $storeId = null;
        if (! $isSupplier) {
            if ($requestedStoreId !== '' && Str::isUuid($requestedStoreId)) {
                if ($allowedStoreIds === null || in_array($requestedStoreId, $allowedStoreIds, true)) {
                    $storeId = $requestedStoreId;
                } elseif ($allowedStoreIds !== []) {
                    $storeId = $allowedStoreIds[0];
                }
            } elseif ($allowedStoreIds !== null && count($allowedStoreIds) === 1) {
                $storeId = $allowedStoreIds[0];
            }
        }

        $unreadCount = $this->computeUnreadCount(
            $tenantId,
            $isSupplier,
            $supplierId,
            $userId,
            $allowedStoreIds,
            $storeId
        );

        $rawCursor = $request->query('cursor') ?? $request->header('Last-Event-ID');
        $hasExplicitCursor = $rawCursor !== null && is_numeric($rawCursor) && (int) $rawCursor >= 0;
        $latestSeq = RealtimeBroker::latestSeq($tenantId);
        $cursor = $hasExplicitCursor ? (int) $rawCursor : $latestSeq;

        // Release Laravel session lock immediately BEFORE streaming begins.
        if ($request->hasSession()) {
            $request->session()->save();
        }

        $sseEnabled = $this->isSseEnabled();
        $maxWorkers = $this->maxWorkers();
        $windowSeconds = $this->windowSeconds();
        $isCliServer = PHP_SAPI === 'cli-server';

        $snapshot = [
            'cursor' => $latestSeq,
            'audience' => $audience,
            'store_id' => $storeId,
            'unread_count' => $unreadCount,
            'server_time' => now()->utc()->toIso8601ZuluString(),
        ];

        return response()->stream(function () use (
            $tenantId,
            $audience,
            $supplierId,
            $userId,
            $storeId,
            $allowedStoreIds,
            $cursor,
            $hasExplicitCursor,
            $snapshot,
            $sseEnabled,
            $maxWorkers,
            $windowSeconds,
            $isCliServer,
        ): void {
            $this->emitLine('retry: 2000');
            $this->emitEvent('snapshot', $snapshot, (int) $snapshot['cursor']);

            // Deliver any missed events immediately if caller supplied a cursor / Last-Event-ID.
            if ($hasExplicitCursor) {
                $missed = RealtimeBroker::eventsSince(
                    $tenantId,
                    $cursor,
                    $audience,
                    $supplierId,
                    $userId,
                    $storeId,
                    $allowedStoreIds
                );
                foreach ($missed as $ev) {
                    $this->emitEvent((string) $ev['topic'], $ev, (int) $ev['seq']);
                    $cursor = max($cursor, (int) $ev['seq']);
                }
            }

            if ($isCliServer || ! $sseEnabled) {
                $this->emitEvent('fallback', [
                    'mode' => 'poll',
                    'retry_ms' => 10000,
                    'reason' => $isCliServer ? 'cli_server' : 'sse_disabled',
                ]);

                return;
            }

            $leaseId = (string) Str::uuid7();
            $slotKey = $this->acquireWorkerSlot($maxWorkers, $leaseId);
            if ($slotKey === null) {
                $this->emitEvent('fallback', [
                    'mode' => 'poll',
                    'retry_ms' => 10000,
                    'reason' => 'workers_busy',
                ]);

                return;
            }

            try {
                // Never hold a PostgreSQL/MySQL/file-DB connection open across the SSE streaming window.
                // (Skip disconnecting SQLite :memory: in tests so the in-memory DB is not destroyed.)
                $this->disconnectDatabaseIfSafe();

                $startedAt = microtime(true);
                $lastPingAt = $startedAt;

                while ((microtime(true) - $startedAt) < $windowSeconds) {
                    if (connection_aborted() !== 0) {
                        break;
                    }

                    $events = RealtimeBroker::eventsSince(
                        $tenantId,
                        $cursor,
                        $audience,
                        $supplierId,
                        $userId,
                        $storeId,
                        $allowedStoreIds
                    );
                    foreach ($events as $ev) {
                        $this->emitEvent((string) $ev['topic'], $ev, (int) $ev['seq']);
                        $cursor = max($cursor, (int) $ev['seq']);
                    }

                    $nowMicro = microtime(true);
                    if (($nowMicro - $lastPingAt) >= self::PING_INTERVAL_SECONDS) {
                        $this->emitComment('ping');
                        $lastPingAt = $nowMicro;
                    }

                    if (($nowMicro - $startedAt) >= $windowSeconds) {
                        break;
                    }

                    usleep(self::POLL_TICK_MICROSECONDS);
                }

                $this->emitLine('retry: 2000');
                $this->emitEvent('reconnect', [
                    'cursor' => $cursor,
                    'retry_ms' => 2000,
                ], $cursor);
            } finally {
                $this->releaseWorkerSlot($slotKey, $leaseId);
            }
        }, 200, $this->sseHeaders());
    }

    public function publicOrderStream(Request $request, string $trackingToken): StreamedResponse|JsonResponse
    {
        $cleanToken = trim($trackingToken);
        if ($cleanToken === '' || strlen($cleanToken) > 128) {
            return ApiResponse::error('auth.unauthorized', 'Invalid order tracking token.', 401);
        }

        $order = $this->resolveOrderForTrackingToken($request, $cleanToken);
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order tracking stream not found or token invalid.', 404);
        }

        RealtimeBroker::registerPublicOrderToken($cleanToken, (string) $order->id, (string) $order->tenant_id);

        $rawCursor = $request->query('cursor') ?? $request->header('Last-Event-ID');
        $hasExplicitCursor = $rawCursor !== null && is_numeric($rawCursor) && (int) $rawCursor >= 0;
        $latestSeq = RealtimeBroker::latestPublicOrderSeq($cleanToken);
        $cursor = $hasExplicitCursor ? (int) $rawCursor : $latestSeq;

        $snapshot = [
            'cursor' => $latestSeq,
            'order_id' => (string) $order->id,
            'number' => (string) ($order->number ?? ''),
            'status' => (string) ($order->status ?? ''),
            'delivery_status' => (string) ($order->delivery_status ?? ''),
            'packing_status' => (string) ($order->packing_status ?? ''),
            'payment_status' => (string) ($order->payment_status ?? ''),
            'estimated_delivery_label' => $order->estimated_delivery_label ?? null,
            'updated_at' => IsoTime::toIso($order->updated_at),
            'server_time' => now()->utc()->toIso8601ZuluString(),
        ];

        if ($request->hasSession()) {
            $request->session()->save();
        }

        $sseEnabled = $this->isSseEnabled();
        $maxWorkers = $this->maxWorkers();
        $windowSeconds = $this->windowSeconds();
        $isCliServer = PHP_SAPI === 'cli-server';

        return response()->stream(function () use (
            $cleanToken,
            $cursor,
            $hasExplicitCursor,
            $snapshot,
            $sseEnabled,
            $maxWorkers,
            $windowSeconds,
            $isCliServer,
        ): void {
            $this->emitLine('retry: 2000');
            $this->emitEvent('snapshot', $snapshot, (int) $snapshot['cursor']);

            if ($hasExplicitCursor) {
                $missed = RealtimeBroker::publicOrderEventsSince($cleanToken, $cursor);
                foreach ($missed as $ev) {
                    $this->emitEvent((string) $ev['topic'], $ev, (int) $ev['seq']);
                    $cursor = max($cursor, (int) $ev['seq']);
                }
            }

            if ($isCliServer || ! $sseEnabled) {
                $this->emitEvent('fallback', [
                    'mode' => 'poll',
                    'retry_ms' => 10000,
                    'reason' => $isCliServer ? 'cli_server' : 'sse_disabled',
                ]);

                return;
            }

            $leaseId = (string) Str::uuid7();
            $slotKey = $this->acquireWorkerSlot($maxWorkers, $leaseId);
            if ($slotKey === null) {
                $this->emitEvent('fallback', [
                    'mode' => 'poll',
                    'retry_ms' => 10000,
                    'reason' => 'workers_busy',
                ]);

                return;
            }

            try {
                $this->disconnectDatabaseIfSafe();

                $startedAt = microtime(true);
                $lastPingAt = $startedAt;

                while ((microtime(true) - $startedAt) < $windowSeconds) {
                    if (connection_aborted() !== 0) {
                        break;
                    }

                    $events = RealtimeBroker::publicOrderEventsSince($cleanToken, $cursor);
                    foreach ($events as $ev) {
                        $this->emitEvent((string) $ev['topic'], $ev, (int) $ev['seq']);
                        $cursor = max($cursor, (int) $ev['seq']);
                    }

                    $nowMicro = microtime(true);
                    if (($nowMicro - $lastPingAt) >= self::PING_INTERVAL_SECONDS) {
                        $this->emitComment('ping');
                        $lastPingAt = $nowMicro;
                    }

                    if (($nowMicro - $startedAt) >= $windowSeconds) {
                        break;
                    }

                    usleep(self::POLL_TICK_MICROSECONDS);
                }

                $this->emitLine('retry: 2000');
                $this->emitEvent('reconnect', [
                    'cursor' => $cursor,
                    'retry_ms' => 2000,
                ], $cursor);
            } finally {
                $this->releaseWorkerSlot($slotKey, $leaseId);
            }
        }, 200, $this->sseHeaders());
    }

    /**
     * @return array<string, string>
     */
    private function sseHeaders(): array
    {
        return [
            'Content-Type' => 'text/event-stream; charset=UTF-8',
            'Cache-Control' => 'no-cache, no-store, no-transform',
            'X-Accel-Buffering' => 'no',
            'Content-Encoding' => 'none',
        ];
    }

    private function isSseEnabled(): bool
    {
        $configured = config('realtime.sse_enabled');
        if ($configured !== null) {
            return filter_var($configured, FILTER_VALIDATE_BOOLEAN);
        }

        return filter_var(env('REALTIME_SSE_ENABLED', true), FILTER_VALIDATE_BOOLEAN);
    }

    private function maxWorkers(): int
    {
        $configured = config('realtime.sse_max_workers');
        if ($configured !== null) {
            return max(0, (int) $configured);
        }

        return max(0, (int) env('REALTIME_SSE_MAX_WORKERS', 8));
    }

    private function windowSeconds(): int
    {
        $configured = config('realtime.sse_window_seconds');
        if ($configured !== null) {
            return max(0, min(25, (int) $configured));
        }

        if (app()->environment('testing')) {
            return 0;
        }

        return max(1, min(25, (int) env('REALTIME_SSE_WINDOW_SECONDS', 18)));
    }

    private function disconnectDatabaseIfSafe(): void
    {
        $connName = DB::getDefaultConnection();
        $driver = DB::getDriverName();
        $database = (string) config("database.connections.{$connName}.database", '');
        if ($driver === 'sqlite' && $database === ':memory:') {
            return;
        }

        DB::disconnect();
    }

    private function acquireWorkerSlot(int $maxWorkers, string $leaseId): ?string
    {
        if ($maxWorkers <= 0) {
            return null;
        }

        for ($slot = 0; $slot < $maxWorkers; $slot++) {
            $key = self::SLOT_KEY_PREFIX.$slot;
            if (Cache::add($key, $leaseId, self::SLOT_TTL_SECONDS)) {
                return $key;
            }
        }

        return null;
    }

    private function releaseWorkerSlot(string $slotKey, string $leaseId): void
    {
        try {
            if (Cache::get($slotKey) === $leaseId) {
                Cache::forget($slotKey);
            }
        } catch (\Throwable) {
        }
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function emitEvent(string $event, array $data, ?int $id = null): void
    {
        if ($id !== null && $id > 0) {
            echo "id: {$id}\n";
        }
        echo "event: {$event}\n";
        echo 'data: '.(json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?: '{}')."\n\n";
        $this->flushOutput();
    }

    private function emitComment(string $comment): void
    {
        echo ": {$comment}\n\n";
        $this->flushOutput();
    }

    private function emitLine(string $line): void
    {
        echo "{$line}\n\n";
        $this->flushOutput();
    }

    private function flushOutput(): void
    {
        if (ob_get_level() > 0) {
            @ob_flush();
        }
        @flush();
    }

    private function resolveOrderForTrackingToken(Request $request, string $trackingToken): ?object
    {
        $customerAuth = app(StorefrontCustomerAuthService::class);

        return app(TenantContext::class)->withoutTenantScope(function () use ($request, $trackingToken, $customerAuth): ?object {
            $orderIdParam = trim((string) $request->query('order_id', ''));
            if ($orderIdParam !== '' && Str::isUuid($orderIdParam)) {
                $row = DB::table('orders')->where('id', $orderIdParam)->first();
                if ($row && $customerAuth->verifyOrderTrackingToken((string) $row->id, (string) $row->tenant_id, $trackingToken)) {
                    return $row;
                }

                return null;
            }

            $cached = RealtimeBroker::resolvePublicOrderToken($trackingToken);
            if ($cached !== null) {
                $row = DB::table('orders')
                    ->where('id', $cached['order_id'])
                    ->where('tenant_id', $cached['tenant_id'])
                    ->first();
                if ($row && $customerAuth->verifyOrderTrackingToken((string) $row->id, (string) $row->tenant_id, $trackingToken)) {
                    return $row;
                }
            }

            $numberParam = trim((string) $request->query('number', ''));
            if ($numberParam !== '') {
                $candidates = DB::table('orders')
                    ->where('number', $numberParam)
                    ->orderByDesc('created_at')
                    ->limit(25)
                    ->get();
                foreach ($candidates as $cand) {
                    if ($customerAuth->verifyOrderTrackingToken((string) $cand->id, (string) $cand->tenant_id, $trackingToken)) {
                        return $cand;
                    }
                }

                return null;
            }

            // Bounded fallback for freshly restarted cache when client connects with token alone
            $recent = DB::table('orders')
                ->where('created_at', '>=', now()->subDays(14))
                ->orderByDesc('created_at')
                ->limit(200)
                ->get(['id', 'tenant_id', 'number', 'status', 'delivery_status', 'packing_status', 'payment_status', 'estimated_delivery_label', 'updated_at']);
            foreach ($recent as $cand) {
                if ($customerAuth->verifyOrderTrackingToken((string) $cand->id, (string) $cand->tenant_id, $trackingToken)) {
                    return $cand;
                }
            }

            return null;
        });
    }

    /**
     * @param  list<string>|null  $allowedStoreIds
     */
    private function computeUnreadCount(
        string $tenantId,
        bool $isSupplier,
        ?string $supplierId,
        ?string $userId,
        ?array $allowedStoreIds,
        ?string $storeId,
    ): int {
        if (! Schema::hasTable('in_app_notifications')) {
            return 0;
        }

        $query = DB::table('in_app_notifications')
            ->where('tenant_id', $tenantId)
            ->whereNull('read_at');

        if ($isSupplier) {
            if ($supplierId === null) {
                return 0;
            }

            return $query->where('audience', 'supplier')
                ->where('recipient_supplier_id', $supplierId)
                ->count();
        }

        $query->where('audience', 'staff');
        if ($userId !== null) {
            $query->where(function ($q) use ($userId): void {
                $q->whereNull('recipient_user_id')->orWhere('recipient_user_id', $userId);
            });
        } else {
            $query->whereNull('recipient_user_id');
        }

        if ($allowedStoreIds !== null) {
            if ($allowedStoreIds === []) {
                $query->whereNull('store_id');
            } else {
                $query->where(function ($q) use ($allowedStoreIds): void {
                    $q->whereNull('store_id')->orWhereIn('store_id', $allowedStoreIds);
                });
            }
        } elseif ($storeId !== null) {
            $query->where(function ($q) use ($storeId): void {
                $q->whereNull('store_id')->orWhere('store_id', $storeId);
            });
        }

        return $query->count();
    }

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
}
