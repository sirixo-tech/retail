<?php

namespace App\Modules\Printing\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Printing\Drivers\TsplDriver;
use App\Modules\Printing\Drivers\ZplDriver;
use App\Modules\Printing\Enums\DocumentKind;
use App\Modules\Printing\Enums\PrintJobStatus;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Models\PrintJob;
use App\Modules\Printing\Services\PairingService;
use App\Modules\Printing\Services\PrintJobFailureHandler;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Printing\Services\TemplateCompiler;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Autonomous Print Agent v2.2 Polling (Single-Printer & Store/Warehouse Hub Mode with
 * Instant Wake HTTP Long-Polling), Lease-Claim, Ack with 8x Exponential Backoff & Dead-Letter Alerting,
 * Batch Hub Heartbeat, Cash Drawer Kick, and ZPL/TSPL Barcode Label compilation endpoints.
 */
class PrintAgentController extends Controller
{
    private function authenticatePrinter(Request $request): Printer|JsonResponse
    {
        $rawToken = trim((string) ($request->header('X-Device-Token') ?: $request->bearerToken() ?: ''));
        if ($rawToken === '') {
            return ApiResponse::error('auth.unauthorized', 'Printer device token is required.', 401);
        }

        $tokenHash = hash('sha256', $rawToken);

        // SEC-26 + ARCH-001: Verify active non-revoked token strictly by SHA-256 hash inside withoutTenantScope(),
        // never accepting raw stored token_hash as a bearer credential.
        $printer = app(TenantContext::class)->withoutTenantScope(function () use ($tokenHash): ?Printer {
            $query = Printer::withoutGlobalScopes()
                ->where('device_token_hash', $tokenHash)
                ->whereNull('deleted_at')
                ->where('is_active', true);
            if (Schema::hasColumn('printers', 'revoked_at')) {
                $query->whereNull('revoked_at');
            }
            $found = $query->first();
            if ($found && hash_equals((string) ($found->device_token_hash ?? ''), $tokenHash)) {
                return $found;
            }

            // B-HIGH-66: Never fall back to historical completed `pairing_sessions` once a printer has
            // been deleted, deactivated, revoked, or had its `device_token_hash` rotated/cleared.
            return null;
        });

        if (! $printer) {
            return ApiResponse::error('auth.unauthorized', 'Invalid or revoked printer device token.', 401);
        }

        if (! empty($printer->tenant_id)) {
            app(TenantContext::class)->setTenantId((string) $printer->tenant_id);
        }

        return $printer;
    }

    /**
     * Autonomous Print Agent poll: atomically leases up to 5 queued jobs (or expired >30s claims
     * or legacy 'pending' jobs) with zero Schema::hasColumn() overhead on the hot path.
     * Supports optional HTTP long-polling (`wait_seconds` or `?wait=`, clamped 0..20, default 0)
     * backed by instant `print_jobs_wake:{storeId}` cache notifications.
     */
    public function poll(Request $request): JsonResponse
    {
        $printer = $this->authenticatePrinter($request);
        if ($printer instanceof JsonResponse) {
            return $printer;
        }

        $agentId = trim((string) ($request->input('agent_id') ?: $request->header('X-Agent-Id') ?: 'agent-v2'));
        $scopeHeader = strtolower(trim((string) ($request->header('X-Agent-Scope') ?: $request->input('scope') ?: '')));
        $params = is_array($printer->connection_params) ? $printer->connection_params : [];
        $isHubMode = $scopeHeader === 'store' || ! empty($params['is_hub']);
        // Never hold long-poll sleep loops inside single-worker `php artisan serve` (`cli-server`) or
        // synchronous PHP-FPM pools unless PRINT_AGENT_LONG_POLL=true (e.g. Octane/Swoole/RoadRunner),
        // otherwise concurrent Print Agents will starve web requests like /auth/staff/me and /store-display.
        $longPollAllowed = PHP_SAPI !== 'cli-server'
            && filter_var(config('printing.agent_long_poll', false), FILTER_VALIDATE_BOOLEAN);
        $requestedWait = max(0, min(20, (int) ($request->input('wait_seconds') ?? $request->query('wait') ?? 0)));
        $waitSeconds = $longPollAllowed ? $requestedWait : 0;

        $storeId = (string) $printer->store_id;
        $wakeKey = "print_jobs_wake:{$storeId}";

        $this->touchStoreAgentPresence($storeId, [
            'agent_id' => $agentId,
            'scope' => $isHubMode ? 'store' : 'printer',
            'printer_id' => (string) $printer->id,
        ]);

        $claimed = $this->claimJobsForAgent($printer, $agentId, $isHubMode, touchHeartbeat: true);

        if ($claimed === [] && $waitSeconds > 0) {
            $deadline = microtime(true) + $waitSeconds;
            $lastWake = Cache::get($wakeKey);
            $lastDbCheck = microtime(true);

            while (microtime(true) < $deadline) {
                usleep(150_000);

                $currentWake = Cache::get($wakeKey);
                $nowFloat = microtime(true);

                if (($currentWake !== null && $currentWake !== $lastWake) || ($nowFloat - $lastDbCheck >= 3.0)) {
                    $lastWake = $currentWake;
                    $lastDbCheck = $nowFloat;
                    $claimed = $this->claimJobsForAgent($printer, $agentId, $isHubMode, touchHeartbeat: false);
                    if ($claimed !== []) {
                        break;
                    }
                }
            }
        }

        return ApiResponse::ok([
            'printer_id' => (string) $printer->id,
            'scope' => $isHubMode ? 'store' : 'printer',
            'poll_interval_ms' => $longPollAllowed ? 150 : 500,
            'jobs' => $claimed,
            'managed_printers' => $this->managedPrintersForStore($storeId),
        ]);
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function claimJobsForAgent(Printer $printer, string $agentId, bool $isHubMode, bool $touchHeartbeat): array
    {
        $now = now();
        $leaseExpiredBefore = $now->copy()->subSeconds(30);

        return DB::transaction(function () use ($printer, $agentId, $isHubMode, $leaseExpiredBefore, $now, $touchHeartbeat): array {
            // Sweep stale queued/pending/abandoned jobs whose expiry TTL has elapsed BEFORE claiming,
            // preventing a reconnecting printer from dumping hours-old backlog receipts onto the counter.
            $expireQuery = DB::table('print_jobs')
                ->where('tenant_id', $printer->tenant_id)
                ->where('store_id', $printer->store_id)
                ->where(function ($q) use ($leaseExpiredBefore): void {
                    $q->whereIn('status', [PrintJobStatus::QUEUED->value, PrintJobStatus::PENDING->value])
                        ->orWhere(function ($sub) use ($leaseExpiredBefore): void {
                            $sub->where('status', PrintJobStatus::CLAIMED->value)
                                ->where('claimed_at', '<', $leaseExpiredBefore)
                                ->where(function ($agentQ): void {
                                    $agentQ->whereNull('claimed_by_agent')
                                        ->orWhere('claimed_by_agent', 'not like', 'pos-app%');
                                });
                        });
                })
                ->whereNotNull('expires_at')
                ->where('expires_at', '<', $now);

            if (! $isHubMode) {
                $expireQuery->where(function ($q) use ($printer): void {
                    $q->where('printer_id', $printer->id)
                        ->orWhereNull('printer_id');
                });
            }

            $expireQuery->update([
                'status' => PrintJobStatus::EXPIRED->value,
                'failure_reason' => 'Job expired before printer came online (reprint manually from /printers if needed).',
                'claimed_at' => null,
                'claimed_by_agent' => null,
                'next_retry_at' => null,
                'updated_at' => $now,
            ]);

            $query = DB::table('print_jobs')
                ->where('tenant_id', $printer->tenant_id)
                ->where('store_id', $printer->store_id)
                ->where(function ($q) use ($leaseExpiredBefore): void {
                    $q->whereIn('status', [PrintJobStatus::QUEUED->value, PrintJobStatus::PENDING->value])
                        ->orWhere(function ($sub) use ($leaseExpiredBefore): void {
                            $sub->where('status', PrintJobStatus::CLAIMED->value)
                                ->where('claimed_at', '<', $leaseExpiredBefore)
                                ->where(function ($agentQ): void {
                                    $agentQ->whereNull('claimed_by_agent')
                                        ->orWhere('claimed_by_agent', 'not like', 'pos-app%');
                                });
                        });
                })
                ->where(function ($q) use ($now): void {
                    $q->whereNull('next_retry_at')
                        ->orWhere('next_retry_at', '<=', $now);
                })
                ->where(function ($q) use ($now): void {
                    $q->whereNull('expires_at')
                        ->orWhere('expires_at', '>=', $now);
                });

            if ($isHubMode) {
                // Hub Mode: claim jobs for the paired hub printer + any active store printer that is online
                // OR has never been probed yet (last_heartbeat_at IS NULL), while skipping printers explicitly
                // reported offline/error by a hub probe until the next active probe brings them back online.
                $targetIds = DB::table('printers')
                    ->where('store_id', $printer->store_id)
                    ->whereNull('deleted_at')
                    ->where('is_active', true)
                    ->where(function ($q) use ($printer): void {
                        $q->where('id', $printer->id)
                            ->orWhere(function ($sub): void {
                                $sub->where(function ($s): void {
                                    $s->whereNull('status')
                                        ->orWhereNotIn('status', ['error', 'offline']);
                                })->orWhere(function ($s): void {
                                    $s->where('status', 'offline')
                                        ->whereNull('last_heartbeat_at');
                                });
                            });
                    })
                    ->pluck('id')
                    ->map(fn ($id) => (string) $id)
                    ->values()
                    ->all();

                $query->where(function ($q) use ($targetIds): void {
                    $q->whereNull('printer_id');
                    if ($targetIds !== []) {
                        $q->orWhereIn('printer_id', $targetIds);
                    }
                });
            } else {
                $query->where(function ($q) use ($printer): void {
                    $q->where('printer_id', $printer->id)
                        ->orWhereNull('printer_id');
                });
            }

            $query->orderBy('created_at', 'asc')
                ->orderBy('sequence', 'asc')
                ->limit(5);
            if (DB::getDriverName() === 'pgsql') {
                $query->lock('for update skip locked');
            } else {
                $query->lockForUpdate();
            }
            $candidates = $query->get();

            $matched = [];
            foreach ($candidates as $job) {
                $plan = is_string($job->command_plan) ? (json_decode($job->command_plan, true) ?: []) : (array) $job->command_plan;

                // Never double-print jobs claimed for direct_local printing by pos_app.
                if (($plan['metadata']['client_print_mode'] ?? null) === 'direct_local') {
                    continue;
                }

                // Secondary safety check for legacy rows where `printer_id` column was null
                if (! $isHubMode && empty($job->printer_id)) {
                    $legacyTarget = $plan['printer_id'] ?? ($plan['metadata']['printer_id'] ?? null);
                    if ($legacyTarget && (string) $legacyTarget !== (string) $printer->id) {
                        continue;
                    }
                }

                DB::table('print_jobs')->where('id', $job->id)->update([
                    'status' => PrintJobStatus::CLAIMED->value,
                    'claimed_at' => $now,
                    'claimed_by_agent' => $agentId,
                    'updated_at' => $now,
                ]);

                $matched[] = [
                    'id' => (string) $job->id,
                    'kind' => (string) $job->kind,
                    'purpose' => (string) ($job->purpose ?? 'receipt'),
                    'printer_id' => ! empty($job->printer_id)
                        ? (string) $job->printer_id
                        : ($plan['printer_id'] ?? ($plan['metadata']['printer_id'] ?? null)),
                    'order_id' => $job->order_id ?? ($plan['order_id'] ?? null),
                    'department_id' => $job->department_id ?? ($plan['department_id'] ?? null),
                    'sequence' => (int) ($job->sequence ?? 1),
                    'cut' => (string) ($job->cut ?? 'partial'),
                    'drawer' => (bool) ($job->drawer ?? false),
                    'retry_count' => (int) ($job->retry_count ?? 0),
                    'command_plan' => $plan,
                    'status' => PrintJobStatus::CLAIMED->value,
                ];
            }

            if ($touchHeartbeat) {
                // Throttle heartbeat writes (at most every 15s) so fast non-blocking polling
                // never write-locks SQLite / bloats WAL on every 500ms poll.
                $lastHb = $printer->last_heartbeat_at;
                $stale = $lastHb === null
                    || strtolower((string) $printer->status) !== 'online'
                    || Carbon::parse($lastHb)->lt($now->copy()->subSeconds(15));
                if ($stale) {
                    DB::table('printers')->where('id', $printer->id)->update([
                        'status' => 'online',
                        'last_heartbeat_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }

            return $matched;
        });
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function managedPrintersForStore(string $storeId): array
    {
        return Printer::withoutGlobalScopes()
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->orderByDesc('is_default')
            ->orderBy('name')
            ->get(['id', 'name', 'transport', 'driver', 'status', 'connection_params'])
            ->map(fn (Printer $p) => [
                'id' => (string) $p->id,
                'name' => (string) $p->name,
                'transport' => (string) $p->transport,
                'driver' => (string) $p->driver,
                'status' => (string) ($p->status ?? 'offline'),
                'connection_params' => is_array($p->connection_params) ? $p->connection_params : [],
            ])
            ->values()
            ->all();
    }

    /**
     * Acknowledge a claimed print job as printed or failed (delegates transient retries
     * with exponential backoff & dead-letter alerting to PrintJobFailureHandler).
     */
    public function ack(Request $request, string $jobId): JsonResponse
    {
        $printer = $this->authenticatePrinter($request);
        if ($printer instanceof JsonResponse) {
            return $printer;
        }

        $data = $request->validate([
            'status' => ['required', 'in:printed,failed'],
            'error_message' => ['nullable', 'string', 'max:500'],
        ]);

        $job = PrintJob::withoutGlobalScopes()
            ->where('id', $jobId)
            ->where('tenant_id', $printer->tenant_id)
            ->where('store_id', $printer->store_id)
            ->first();

        if (! $job) {
            return ApiResponse::error('resource.not_found', 'Print job not found.', 404);
        }

        $now = now();

        if ($data['status'] === 'printed') {
            DB::table('print_jobs')->where('id', $job->id)->update([
                'status' => PrintJobStatus::PRINTED->value,
                'failure_reason' => null,
                'acknowledged_at' => $now,
                'next_retry_at' => null,
                'claimed_at' => null,
                'claimed_by_agent' => null,
                'updated_at' => $now,
            ]);

            $printerIdsToTouch = [(string) $printer->id];
            if (! empty($job->printer_id)) {
                $printerIdsToTouch[] = (string) $job->printer_id;
            }
            DB::table('printers')
                ->whereIn('id', array_values(array_unique($printerIdsToTouch)))
                ->where('store_id', $printer->store_id)
                ->update([
                    'status' => 'online',
                    'last_heartbeat_at' => $now,
                    'last_printed_at' => $now,
                    'updated_at' => $now,
                ]);

            return ApiResponse::ok([
                'id' => (string) $job->id,
                'status' => PrintJobStatus::PRINTED->value,
                'acknowledged_at' => $now->toIso8601String(),
            ]);
        }

        $reason = trim((string) ($data['error_message'] ?? '')) ?: 'Printer write failed';
        app(PrintJobFailureHandler::class)->handleFailure($job, $reason);
        $fresh = $job->fresh();

        return ApiResponse::ok([
            'id' => (string) $job->id,
            'status' => (string) ($fresh?->status ?? PrintJobStatus::FAILED->value),
            'retry_count' => (int) ($fresh?->retry_count ?? ($job->retry_count ?? 1)),
            'failure_reason' => (string) ($fresh?->failure_reason ?? $reason),
            'next_retry_at' => $fresh?->next_retry_at?->toIso8601String(),
        ]);
    }

    /**
     * Record agent heartbeat — supports both single-printer status and Hub Agent batch `printers` array,
     * returning `managed_printers` so the Hub Agent actively probes & heartbeats every printer in the branch.
     */
    public function heartbeat(Request $request): JsonResponse
    {
        $printer = $this->authenticatePrinter($request);
        if ($printer instanceof JsonResponse) {
            return $printer;
        }

        $data = $request->validate([
            'status' => ['nullable', 'string', 'in:online,offline,paper_out,error'],
            'agent_id' => ['nullable', 'string', 'max:160'],
            'scope' => ['nullable', 'string', 'max:32'],
            'version' => ['nullable', 'string', 'max:32'],
            'platform' => ['nullable', 'string', 'max:32'],
            'arch' => ['nullable', 'string', 'max:32'],
            'fingerprint' => ['nullable', 'string', 'max:160'],
            'printers' => ['nullable', 'array'],
            'printers.*.printer_id' => ['required_with:printers', 'uuid'],
            'printers.*.status' => ['required_with:printers', 'string', 'in:online,offline,paper_out,error'],
            'discovered_printers' => ['nullable', 'array', 'max:50'],
            'discovered_printers.*.name' => ['required_with:discovered_printers', 'string', 'max:160'],
            'discovered_printers.*.transport' => ['nullable', 'string', 'max:40'],
            'discovered_printers.*.status' => ['nullable', 'string', 'max:32'],
            'discovered_printers.*.connection_params' => ['nullable', 'array'],
        ]);

        $now = now();
        $status = (string) ($data['status'] ?? 'online');
        DB::table('printers')->where('id', $printer->id)->update([
            'status' => $status,
            'last_heartbeat_at' => $now,
            'updated_at' => $now,
        ]);

        $this->touchStoreAgentPresence((string) $printer->store_id, [
            'agent_id' => trim((string) ($data['agent_id'] ?? $request->header('X-Agent-Id') ?? 'agent-v2')),
            'scope' => trim((string) ($data['scope'] ?? $request->header('X-Agent-Scope') ?? 'store')),
            'version' => isset($data['version']) ? trim((string) $data['version']) : null,
            'platform' => isset($data['platform']) ? trim((string) $data['platform']) : null,
            'arch' => isset($data['arch']) ? trim((string) $data['arch']) : null,
            'fingerprint' => isset($data['fingerprint']) ? trim((string) $data['fingerprint']) : null,
            'printer_id' => (string) $printer->id,
            'discovered_printers' => array_key_exists('discovered_printers', $data)
                ? array_values(is_array($data['discovered_printers']) ? $data['discovered_printers'] : [])
                : null,
        ]);

        $updatedPrinters = 0;
        if (! empty($data['printers']) && is_array($data['printers'])) {
            foreach ($data['printers'] as $entry) {
                $pid = (string) ($entry['printer_id'] ?? '');
                $pStatus = (string) ($entry['status'] ?? 'online');
                if ($pid === '') {
                    continue;
                }
                $updatedPrinters += DB::table('printers')
                    ->where('id', $pid)
                    ->where('tenant_id', $printer->tenant_id)
                    ->where('store_id', $printer->store_id)
                    ->whereNull('deleted_at')
                    ->update([
                        'status' => $pStatus,
                        'last_heartbeat_at' => $now,
                        'updated_at' => $now,
                    ]);
            }
        }

        return ApiResponse::ok([
            'printer_id' => (string) $printer->id,
            'status' => $status,
            'updated_printers' => $updatedPrinters,
            'managed_printers' => $this->managedPrintersForStore((string) $printer->store_id),
            'server_time' => $now->toIso8601String(),
        ]);
    }

    /**
     * GET /api/v1/stores/{store}/print-agent/status
     * Returns real-time cloud presence and USB/OS discovered printers reported by the store's paired Print Agent,
     * enabling full visibility & 1-click printer discovery even when browser->localhost is blocked or on remote PCs.
     */
    public function storeAgentStatus(Request $request, string $storeId): JsonResponse
    {
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: app(TenantContext::class)->id()
            ?: ''
        );
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()) {
            $resolver = app(PermissionResolver::class);
            $allowed = method_exists($resolver, 'assignedStoreIds')
                ? $resolver->assignedStoreIds((string) $request->user()->id, $tenantId)
                : null;
            if ($allowed !== null && ! in_array((string) $store->id, $allowed, true)) {
                return ApiResponse::error('auth.forbidden', 'You are not authorized to access printing resources for this branch.', 403);
            }
        }

        $cached = Cache::get("print_agent_presence:{$store->id}");
        $now = now();
        $freshCutoff = $now->copy()->subSeconds(90);

        $lastDbHb = DB::table('printers')
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->max('last_heartbeat_at');

        $pairedOnlineCount = (int) DB::table('printers')
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->where('is_active', true)
            ->where('status', 'online')
            ->where('last_heartbeat_at', '>=', $freshCutoff)
            ->count();

        $cacheLastSeen = is_array($cached) && ! empty($cached['last_seen_at'])
            ? Carbon::parse((string) $cached['last_seen_at'])
            : null;
        $dbLastSeen = $lastDbHb ? Carbon::parse((string) $lastDbHb) : null;

        $effectiveLastSeen = $cacheLastSeen;
        if ($dbLastSeen && (! $effectiveLastSeen || $dbLastSeen->gt($effectiveLastSeen))) {
            $effectiveLastSeen = $dbLastSeen;
        }

        $online = ($cacheLastSeen !== null && $cacheLastSeen->gte($freshCutoff))
            || $pairedOnlineCount > 0;
        $secondsAgo = $effectiveLastSeen ? max(0, (int) $effectiveLastSeen->diffInSeconds($now)) : null;

        return ApiResponse::ok([
            'online' => $online,
            'source' => $online ? 'cloud_heartbeat' : 'none',
            'store_id' => (string) $store->id,
            'agent_id' => is_array($cached) ? ($cached['agent_id'] ?? null) : null,
            'version' => is_array($cached) ? ($cached['version'] ?? null) : null,
            'platform' => is_array($cached) ? ($cached['platform'] ?? null) : null,
            'arch' => is_array($cached) ? ($cached['arch'] ?? null) : null,
            'fingerprint' => is_array($cached) ? ($cached['fingerprint'] ?? null) : null,
            'scope' => is_array($cached) ? ($cached['scope'] ?? 'store') : 'store',
            'last_seen_at' => $effectiveLastSeen?->toIso8601String(),
            'seconds_ago' => $secondsAgo,
            'paired_printers_online' => $pairedOnlineCount,
            'discovered_printers' => is_array($cached) && is_array($cached['discovered_printers'] ?? null)
                ? array_values($cached['discovered_printers'])
                : [],
        ]);
    }

    /**
     * @param  array<string, mixed>  $patch
     */
    private function touchStoreAgentPresence(string $storeId, array $patch): void
    {
        if ($storeId === '') {
            return;
        }
        $key = "print_agent_presence:{$storeId}";
        $existing = Cache::get($key);
        $merged = is_array($existing) ? $existing : [];
        foreach ($patch as $k => $v) {
            if ($v !== null && $v !== '') {
                $merged[$k] = $v;
            } elseif ($k === 'discovered_printers' && is_array($v)) {
                $merged[$k] = $v;
            }
        }
        $merged['last_seen_at'] = now()->toIso8601String();
        Cache::put($key, $merged, now()->addSeconds(90));
    }

    private function resolveAuthTenantId(Request $request): string
    {
        $fromToken = trim((string) ($request->attributes->get('token_tenant_id') ?? ''));
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromCtx = trim((string) (app(TenantContext::class)->id() ?? ''));
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->hasSession()) {
            $fromSession = trim((string) ($request->session()->get('tenant_id') ?? ''));
            if ($fromSession !== '') {
                return $fromSession;
            }
        }
        if ($request->user()) {
            $fromProfile = DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id');
            if ($fromProfile) {
                return (string) $fromProfile;
            }
        }

        return '';
    }

    /**
     * Real Cash Drawer Kick: enqueues a single PrintJob(drawer: true, data: '') carrying full
     * target printer connection metadata so the agent/printer triggers exactly ONE pulse (no double-kick!).
     * Resolves explicit `printer_id` -> `terminal_id` (`counters.receipt_printer_id`) -> store default printer.
     */
    public function kickCashDrawer(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveAuthTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()) {
            $resolver = app(PermissionResolver::class);
            $allowed = method_exists($resolver, 'assignedStoreIds')
                ? $resolver->assignedStoreIds((string) $request->user()->id, $tenantId)
                : null;
            if ($allowed !== null && ! in_array((string) $store->id, $allowed, true)) {
                return ApiResponse::error('auth.forbidden', 'You are not authorized to access printing resources for this branch.', 403);
            }
        }

        $requestedPrinterId = $request->input('printer_id');
        $terminalId = $request->input('terminal_id') ?? $request->input('counter_id');
        $printerQuery = Printer::withoutGlobalScopes()
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->where('is_active', true);

        $printerModel = null;
        if (is_string($requestedPrinterId) && $requestedPrinterId !== '') {
            $printerModel = (clone $printerQuery)->where('id', $requestedPrinterId)->first();
        }
        if (! $printerModel && is_string($terminalId) && $terminalId !== '') {
            $counterPrinterId = DB::table('counters')
                ->where('id', $terminalId)
                ->where('store_id', $store->id)
                ->value('receipt_printer_id');
            if ($counterPrinterId) {
                $printerModel = (clone $printerQuery)->where('id', (string) $counterPrinterId)->first();
            }
        }
        if (! $printerModel) {
            $printerModel = (clone $printerQuery)
                ->orderByDesc('is_pos_receipt')
                ->orderByDesc('is_default')
                ->first();
        }

        $printerId = $printerModel ? (string) $printerModel->id : null;
        $params = $printerModel && is_array($printerModel->connection_params) ? $printerModel->connection_params : [];
        $paperWidthMm = ReceiptDispatch::parsePaperWidthMm($params['paper_width'] ?? $params['paper_mm'] ?? null) ?? 80;

        $metadata = [
            'printer_id' => $printerId,
            'printer_name' => $printerModel?->name,
            'printer_transport' => $printerModel?->transport,
            'paper_width_mm' => $paperWidthMm,
            'action' => 'cash_drawer_kick',
            'terminal_id' => is_string($terminalId) && $terminalId !== '' ? $terminalId : null,
            'triggered_by' => $request->user()?->id ? (string) $request->user()->id : null,
        ];
        $ip = trim((string) ($params['ip'] ?? $params['host'] ?? ''));
        if ($ip !== '') {
            $metadata['printer_ip'] = $ip;
            $metadata['printer_port'] = (string) ($params['port'] ?? '9100');
        }
        $devicePath = trim((string) ($params['device_path'] ?? $params['usb_path'] ?? $params['serial_port'] ?? ''));
        if ($devicePath !== '') {
            $metadata['device_path'] = $devicePath;
        }
        $spoolerName = trim((string) ($params['spooler_name'] ?? $params['queue_name'] ?? $params['os_printer'] ?? ''));
        if ($spoolerName !== '') {
            $metadata['spooler_name'] = $spoolerName;
        }

        $job = new PrintJob;
        $job->id = (string) Str::uuid7();
        $job->tenant_id = $store->tenant_id;
        $job->store_id = $store->id;
        $job->kind = DocumentKind::RECEIPT->value;
        if (Schema::hasColumn('print_jobs', 'printer_id')) {
            $job->printer_id = $printerId;
        }
        if (Schema::hasColumn('print_jobs', 'sequence')) {
            $job->sequence = 1;
        }
        if (Schema::hasColumn('print_jobs', 'trigger_source')) {
            $job->trigger_source = 'cash_drawer';
        }
        $job->purpose = 'cash_drawer';
        $job->drawer = true;
        $job->cut = 'none';
        $job->status = PrintJobStatus::QUEUED->value;
        $job->retry_count = 0;
        if (Schema::hasColumn('print_jobs', 'expires_at')) {
            $job->expires_at = ReceiptDispatch::resolveJobExpiresAt($store);
        }
        $job->command_plan = [
            'format' => 'escpos',
            // Empty data + drawer:true ensures print-agent emits ONE pulse without double-kicking
            'data' => '',
            'printer_id' => $printerId,
            'metadata' => $metadata,
        ];
        $job->save();

        ReceiptDispatch::notifyStoreQueue((string) $store->id);

        return ApiResponse::ok([
            'job_id' => (string) $job->id,
            'printer_id' => $printerId,
            'status' => 'queued',
            'drawer' => true,
        ], 201);
    }

    /**
     * Compile ZPL-II, TSPL2, and thermal ESC/POS barcode / weighing-scale labels.
     */
    public function compileLabel(Request $request, string $storeId, ZplDriver $zpl, TsplDriver $tspl): JsonResponse
    {
        $tenantId = $this->resolveAuthTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()) {
            $resolver = app(PermissionResolver::class);
            $allowed = method_exists($resolver, 'assignedStoreIds')
                ? $resolver->assignedStoreIds((string) $request->user()->id, $tenantId)
                : null;
            if ($allowed !== null && ! in_array((string) $store->id, $allowed, true)) {
                return ApiResponse::error('auth.forbidden', 'You are not authorized to access printing resources for this branch.', 403);
            }
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'sku' => ['nullable', 'string', 'max:64'],
            'barcode' => ['nullable', 'string', 'max:64'],
            'plu' => ['nullable', 'string', 'max:32'],
            'weight_kg' => ['nullable', 'numeric', 'min:0', 'max:9999'],
            'rate_per_kg_paise' => ['nullable', 'integer', 'min:0'],
            'total_paise' => ['nullable', 'integer', 'min:0'],
            'paper_width_mm' => ['nullable', 'integer', 'in:56,58,80,112'],
            'symbology' => ['nullable', 'in:EAN13,EAN8,UPCA,CODE128,CODE39'],
            'driver' => ['nullable', 'in:zpl,tspl,escpos,both,all'],
            'mrp_paise' => ['nullable', 'integer', 'min:0'],
            'selling_price_paise' => ['nullable', 'integer', 'min:0'],
            'net_weight' => ['nullable', 'string', 'max:40'],
            'packed_date' => ['nullable', 'string', 'max:20'],
            'expiry_date' => ['nullable', 'string', 'max:20'],
            'fssai' => ['nullable', 'string', 'max:32'],
            'copies' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        $barcode = trim((string) ($data['barcode'] ?? ''));
        $plu = trim((string) ($data['plu'] ?? ''));
        $sku = trim((string) ($data['sku'] ?? ''));
        $weightKg = array_key_exists('weight_kg', $data) && $data['weight_kg'] !== null
            ? (float) $data['weight_kg']
            : null;

        if ($barcode === '' && $plu !== '' && $weightKg !== null) {
            $barcode = $this->buildWeightEan13($plu, $weightKg);
        } elseif ($barcode === '' && $sku !== '') {
            $barcode = $sku;
        } elseif ($barcode === '' && $plu !== '') {
            $barcode = $plu;
        }
        if ($barcode === '') {
            return ApiResponse::error('validation.failed', 'A barcode, PLU, or SKU is required to compile a label.', 422);
        }

        $netWeight = trim((string) ($data['net_weight'] ?? ''));
        if ($netWeight === '' && $weightKg !== null) {
            $netWeight = number_format($weightKg, 3).' kg';
        }

        $ratePerKgPaise = isset($data['rate_per_kg_paise']) ? (int) $data['rate_per_kg_paise'] : null;
        $totalPaise = isset($data['total_paise']) ? (int) $data['total_paise'] : null;
        $sellingPricePaise = isset($data['selling_price_paise'])
            ? (int) $data['selling_price_paise']
            : ($totalPaise ?? $ratePerKgPaise);
        $mrpPaise = isset($data['mrp_paise']) ? (int) $data['mrp_paise'] : null;
        $paperWidthMm = (int) ($data['paper_width_mm'] ?? 58);
        $copies = max(1, min(100, (int) ($data['copies'] ?? 1)));

        $symbology = strtoupper((string) ($data['symbology'] ?? (preg_match('/^\d{13}$/', $barcode) ? 'EAN13' : 'CODE128')));
        $payload = array_merge($data, [
            'store_name' => $store->name,
            'barcode' => $barcode,
            'symbology' => $symbology,
            'net_weight' => $netWeight !== '' ? $netWeight : null,
            'selling_price_paise' => $sellingPricePaise,
            'copies' => $copies,
        ]);
        $driver = strtolower((string) ($data['driver'] ?? 'both'));

        $escposBase64 = $this->compileThermalLabelEscpos(
            storeName: (string) $store->name,
            name: (string) $data['name'],
            barcode: $barcode,
            symbology: $symbology,
            paperWidthMm: $paperWidthMm,
            copies: min(20, $copies),
            weightKg: $weightKg,
            netWeight: $netWeight,
            ratePerKgPaise: $ratePerKgPaise,
            totalPaise: $totalPaise,
            sellingPricePaise: $sellingPricePaise,
            mrpPaise: $mrpPaise,
            plu: $plu,
            sku: $sku,
            packedDate: trim((string) ($data['packed_date'] ?? '')),
            expiryDate: trim((string) ($data['expiry_date'] ?? '')),
            fssai: trim((string) ($data['fssai'] ?? ($store->fssai_number ?? ''))),
        );

        return ApiResponse::ok([
            'symbology' => $symbology,
            'barcode' => $barcode,
            'zpl' => in_array($driver, ['zpl', 'both', 'all'], true) ? $zpl->compileProductLabel($payload) : null,
            'tspl' => in_array($driver, ['tspl', 'both', 'all'], true) ? $tspl->compileProductLabel($payload) : null,
            'escpos_base64' => $escposBase64,
            'command_plan' => [
                'format' => 'escpos',
                'data' => $escposBase64,
                'metadata' => [
                    'paper_width_mm' => $paperWidthMm,
                    'symbology' => $symbology,
                    'barcode' => $barcode,
                    'copies' => $copies,
                ],
            ],
        ]);
    }

    private function buildWeightEan13(string $plu, float $weightKg): string
    {
        $pluDigits = str_pad(substr(preg_replace('/\D/', '', $plu) ?? '0', -5), 5, '0', STR_PAD_LEFT);
        $grams = max(0, min(99999, (int) round($weightKg * 1000)));
        $gramsDigits = str_pad((string) $grams, 5, '0', STR_PAD_LEFT);
        $base12 = '20'.$pluDigits.$gramsDigits;

        $sum = 0;
        for ($i = 0; $i < 12; $i++) {
            $d = (int) $base12[$i];
            $sum += ($i % 2 === 0) ? $d : ($d * 3);
        }
        $check = (10 - ($sum % 10)) % 10;

        return $base12.$check;
    }

    private function isValidEan13(string $code): bool
    {
        if (preg_match('/^\d{13}$/', $code) !== 1) {
            return false;
        }
        $sum = 0;
        for ($i = 0; $i < 12; $i++) {
            $d = (int) $code[$i];
            $sum += ($i % 2 === 0) ? $d : ($d * 3);
        }

        return ((10 - ($sum % 10)) % 10) === (int) $code[12];
    }

    private function compileThermalLabelEscpos(
        string $storeName,
        string $name,
        string $barcode,
        string $symbology,
        int $paperWidthMm,
        int $copies,
        ?float $weightKg,
        string $netWeight,
        ?int $ratePerKgPaise,
        ?int $totalPaise,
        ?int $sellingPricePaise,
        ?int $mrpPaise,
        string $plu,
        string $sku,
        string $packedDate,
        string $expiryDate,
        string $fssai,
    ): string {
        $escposSym = ($symbology === 'EAN13' && $this->isValidEan13($barcode))
            ? 'EAN13'
            : (in_array($symbology, ['CODE39', 'UPCA'], true) ? $symbology : 'CODE128');

        $blocks = [
            ['type' => 'text', 'content' => '{{store_name}}', 'align' => 'center', 'size' => 'sm'],
            ['type' => 'text', 'content' => '{{name}}', 'align' => 'center', 'weight' => 'bold', 'size' => 'md'],
        ];

        if ($weightKg !== null) {
            $weightParts = ['WT: '.number_format($weightKg, 3).' kg'];
            if ($ratePerKgPaise !== null && $ratePerKgPaise > 0) {
                $weightParts[] = 'Rate: Rs.'.number_format($ratePerKgPaise / 100, 2).'/kg';
            }
            $blocks[] = ['type' => 'text', 'content' => implode(' | ', $weightParts), 'align' => 'center', 'size' => 'sm'];

            $finalPaise = $totalPaise ?? ($ratePerKgPaise !== null ? (int) round($ratePerKgPaise * $weightKg) : ($sellingPricePaise ?? 0));
            $blocks[] = ['type' => 'text', 'content' => 'TOTAL Rs.'.number_format($finalPaise / 100, 2), 'align' => 'center', 'weight' => 'bold', 'size' => 'lg'];
        } else {
            $priceBits = [];
            if ($mrpPaise !== null && $mrpPaise > 0) {
                $priceBits[] = 'MRP Rs.'.number_format($mrpPaise / 100, 2);
            }
            if ($sellingPricePaise !== null && $sellingPricePaise > 0) {
                $priceBits[] = 'Price Rs.'.number_format($sellingPricePaise / 100, 2);
            }
            if ($priceBits !== []) {
                $blocks[] = ['type' => 'text', 'content' => implode('  ', $priceBits), 'align' => 'center', 'weight' => 'bold', 'size' => 'md'];
            }
            if ($netWeight !== '') {
                $blocks[] = ['type' => 'text', 'content' => 'Net Wt: '.$netWeight, 'align' => 'center', 'size' => 'sm'];
            }
        }

        $metaBits = array_filter([
            $plu !== '' ? 'PLU:'.$plu : null,
            $sku !== '' ? 'SKU:'.$sku : null,
            $packedDate !== '' ? 'PKD:'.$packedDate : null,
            $expiryDate !== '' ? 'EXP:'.$expiryDate : null,
            $fssai !== '' ? 'FSSAI:'.$fssai : null,
        ]);
        if ($metaBits !== []) {
            $blocks[] = ['type' => 'text', 'content' => implode('  ', $metaBits), 'align' => 'center', 'size' => 'sm'];
        }

        $blocks[] = ['type' => 'barcode', 'data' => '{{barcode}}', 'barcodeType' => $escposSym, 'symbology' => $escposSym, 'height' => 54];
        $blocks[] = ['type' => 'cut', 'mode' => 'partial'];

        $plan = app(TemplateCompiler::class)->compileCustom(
            ['paper_width_mm' => $paperWidthMm, 'blocks' => $blocks],
            'en',
            [
                '_escpos_codepage' => 'PC437',
                'store_name' => $storeName,
                'name' => $name,
                'barcode' => $barcode,
            ],
            'escpos',
        );

        $singleBytes = base64_decode($plan->data, true);
        if (! is_string($singleBytes) || $singleBytes === '') {
            return $plan->data;
        }

        return base64_encode(str_repeat($singleBytes, max(1, $copies)));
    }

    /**
     * POST /api/v1/printers/pair-handoff
     * Zero-browser 1-click Print Agent handoff: mints a fresh store-hub device_token via PairingService,
     * encrypts it behind a single-use 60s handoff_code in Cache, and returns loopback handoff URLs.
     */
    public function pairHandoff(Request $request, PairingService $pairingService): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['required', 'uuid'],
        ]);

        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: app(TenantContext::class)->id()
            ?: ''
        );

        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $store = Store::query()
            ->where('id', $data['store_id'])
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()) {
            $resolver = app(PermissionResolver::class);
            $allowed = method_exists($resolver, 'assignedStoreIds')
                ? $resolver->assignedStoreIds((string) $request->user()->id, $tenantId)
                : null;
            if ($allowed !== null && ! in_array((string) $store->id, $allowed, true)) {
                return ApiResponse::error('auth.forbidden', 'You are not authorized to pair a Print Agent for this branch.', 403);
            }
        }

        $agentFingerprint = 'handoff-'.Str::random(16);
        $session = $pairingService->initiatePairing((string) $store->id, $agentFingerprint);
        $paired = $pairingService->submitPairingCode(
            (string) $session->code,
            (string) $store->id,
            $request->ip(),
        );

        $handoffCode = Str::random(40);
        $payload = [
            'device_token' => (string) $paired['device_token'],
            'scope' => 'store',
            'store_id' => (string) $store->id,
            'store_name' => (string) $store->name,
            'printer_id' => (string) $paired['printer_id'],
            'tenant_id' => (string) $store->tenant_id,
        ];

        Cache::put(
            "print_agent_handoff:{$handoffCode}",
            Crypt::encryptString(json_encode($payload, JSON_THROW_ON_ERROR)),
            now()->addSeconds(60),
        );

        $cloudUrl = rtrim($request->getSchemeAndHttpHost(), '/');
        $query = http_build_query([
            'cloud' => $cloudUrl,
            'handoff' => $handoffCode,
        ]);

        return ApiResponse::ok([
            'handoff_code' => $handoffCode,
            'expires_in_seconds' => 60,
            'cloud_url' => $cloudUrl,
            'handoff_url_19100' => "http://127.0.0.1:19100/handoff?{$query}",
            'handoff_url_27182' => "http://127.0.0.1:27182/handoff?{$query}",
        ], 201);
    }

    /**
     * POST /api/v1/agent/claim-handoff
     * Public throttled single-use handoff claim endpoint consumed by the local Go Print Agent.
     */
    public function claimHandoff(Request $request): JsonResponse
    {
        $data = $request->validate([
            'handoff_code' => ['required', 'string', 'max:256'],
            'fingerprint' => ['nullable', 'string', 'max:160'],
            'version' => ['nullable', 'string', 'max:32'],
            'platform' => ['nullable', 'string', 'max:32'],
            'arch' => ['nullable', 'string', 'max:32'],
        ]);

        $handoffCode = trim((string) $data['handoff_code']);
        $encrypted = Cache::pull("print_agent_handoff:{$handoffCode}");
        if (! is_string($encrypted) || $encrypted === '') {
            return ApiResponse::error('handoff.invalid_or_expired', 'Handoff code is invalid, expired, or has already been claimed.', 404);
        }

        try {
            $decoded = json_decode(Crypt::decryptString($encrypted), true, 512, JSON_THROW_ON_ERROR);
        } catch (\Throwable) {
            return ApiResponse::error('handoff.invalid_or_expired', 'Handoff code payload could not be decrypted.', 404);
        }

        if (! is_array($decoded) || empty($decoded['device_token']) || empty($decoded['store_id'])) {
            return ApiResponse::error('handoff.invalid_or_expired', 'Handoff code payload is incomplete.', 404);
        }

        $fingerprint = isset($data['fingerprint']) ? trim((string) $data['fingerprint']) : '';
        $this->touchStoreAgentPresence((string) $decoded['store_id'], [
            'agent_id' => $fingerprint !== '' ? $fingerprint : 'agent-v2',
            'scope' => (string) ($decoded['scope'] ?? 'store'),
            'version' => isset($data['version']) ? trim((string) $data['version']) : null,
            'platform' => isset($data['platform']) ? trim((string) $data['platform']) : null,
            'arch' => isset($data['arch']) ? trim((string) $data['arch']) : null,
            'fingerprint' => $fingerprint !== '' ? $fingerprint : null,
            'printer_id' => (string) ($decoded['printer_id'] ?? ''),
        ]);

        return ApiResponse::ok([
            'device_token' => (string) $decoded['device_token'],
            'scope' => (string) ($decoded['scope'] ?? 'store'),
            'store_id' => (string) $decoded['store_id'],
            'store_name' => (string) ($decoded['store_name'] ?? ''),
            'printer_id' => (string) ($decoded['printer_id'] ?? ''),
            'agent_id' => $fingerprint !== '' ? $fingerprint : null,
        ]);
    }
}
