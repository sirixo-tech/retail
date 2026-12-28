<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\ErrorTelemetry;
use App\Support\IsoTime;
use App\Support\PlatformConfig;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Facades\Schema;

class PlatformQueueController
{
    /** @var list<string> */
    private const CORE_QUEUES = ['default', 'notifications'];

    /** @var list<string> */
    private const HEARTBEAT_CACHE_KEYS = [
        'selfx:queue:worker_heartbeat',
        'queue:worker:heartbeat',
        'selfx_queue_worker_heartbeat',
    ];

    public function status(): JsonResponse
    {
        $connection = (string) config('queue.default', 'database');
        $driver = (string) config("queue.connections.{$connection}.driver", $connection);
        $nowTs = time();

        $jobsTable = (string) config("queue.connections.{$connection}.table", 'jobs');
        $failedTable = (string) config('queue.failed.table', 'failed_jobs');
        $batchesTable = (string) config('queue.batching.table', 'job_batches');

        $queues = [];
        $readyTotal = 0;
        $reservedTotal = 0;
        $delayedTotal = 0;
        $pendingTotal = 0;
        $oldestPendingAge = null;
        $latestReservedAt = null;
        $redisError = null;

        // 1. Collect per-queue failed counts first so we include any custom queues with failures
        $failedByQueue = [];
        $failedCount = 0;
        $recentFailedCount1h = 0;
        $recentFailed = [];

        try {
            if (Schema::hasTable($failedTable)) {
                $failedCount = (int) DB::table($failedTable)->count();
                $recentFailedCount1h = (int) DB::table($failedTable)
                    ->where('failed_at', '>=', now()->subHour()->toDateTimeString())
                    ->count();

                foreach (DB::table($failedTable)->select('queue', DB::raw('COUNT(*) as cnt'))->groupBy('queue')->get() as $fq) {
                    $qName = trim((string) ($fq->queue ?? 'default')) ?: 'default';
                    $failedByQueue[$qName] = (int) $fq->cnt;
                }

                $hasUuid = Schema::hasColumn($failedTable, 'uuid');
                $cols = ['id', 'connection', 'queue', 'payload', 'exception', 'failed_at'];
                if ($hasUuid) {
                    $cols[] = 'uuid';
                }

                $recentFailed = DB::table($failedTable)
                    ->orderByDesc('failed_at')
                    ->limit(50)
                    ->get($cols)
                    ->map(fn (object $row): array => $this->presentFailedJob($row, $hasUuid))
                    ->values()
                    ->all();
            }
        } catch (\Throwable) {
            // Safe fallback if failed_jobs table is unavailable
        }

        // 2. Inspect queue depths by active driver
        $queueNames = array_values(array_unique(array_merge(self::CORE_QUEUES, array_keys($failedByQueue))));

        if ($driver === 'database') {
            try {
                if (Schema::hasTable($jobsTable)) {
                    $dbQueueNames = DB::table($jobsTable)
                        ->select('queue')
                        ->distinct()
                        ->pluck('queue')
                        ->map(static fn ($q): string => trim((string) $q) ?: 'default')
                        ->all();
                    $queueNames = array_values(array_unique(array_merge($queueNames, $dbQueueNames)));

                    $maxReserved = DB::table($jobsTable)->whereNotNull('reserved_at')->max('reserved_at');
                    if (is_numeric($maxReserved) && (int) $maxReserved > 0) {
                        $latestReservedAt = (int) $maxReserved;
                    }

                    foreach ($queueNames as $qName) {
                        $ready = (int) DB::table($jobsTable)
                            ->where('queue', $qName)
                            ->whereNull('reserved_at')
                            ->where('available_at', '<=', $nowTs)
                            ->count();
                        $reserved = (int) DB::table($jobsTable)
                            ->where('queue', $qName)
                            ->whereNotNull('reserved_at')
                            ->count();
                        $delayed = (int) DB::table($jobsTable)
                            ->where('queue', $qName)
                            ->whereNull('reserved_at')
                            ->where('available_at', '>', $nowTs)
                            ->count();

                        $oldestAvail = DB::table($jobsTable)
                            ->where('queue', $qName)
                            ->whereNull('reserved_at')
                            ->where('available_at', '<=', $nowTs)
                            ->min('available_at');
                        $qOldestAge = is_numeric($oldestAvail) && (int) $oldestAvail > 0
                            ? max(0, $nowTs - (int) $oldestAvail)
                            : null;

                        $qTotal = $ready + $reserved + $delayed;
                        $readyTotal += $ready;
                        $reservedTotal += $reserved;
                        $delayedTotal += $delayed;
                        $pendingTotal += $qTotal;

                        if ($qOldestAge !== null && ($oldestPendingAge === null || $qOldestAge > $oldestPendingAge)) {
                            $oldestPendingAge = $qOldestAge;
                        }

                        $queues[] = [
                            'queue' => $qName,
                            'pending' => $ready,
                            'reserved' => $reserved,
                            'delayed' => $delayed,
                            'total' => $qTotal,
                            'failed' => $failedByQueue[$qName] ?? 0,
                            'oldest_pending_age_seconds' => $qOldestAge,
                        ];
                    }
                }
            } catch (\Throwable) {
                // Safe fallback if jobs table doesn't exist
            }
        } elseif ($driver === 'redis') {
            $redisConnName = (string) config("queue.connections.{$connection}.connection", 'default');
            try {
                $redis = Redis::connection($redisConnName);
                foreach ($queueNames as $qName) {
                    $ready = (int) $redis->llen("queues:{$qName}");
                    $reserved = (int) $redis->zcard("queues:{$qName}:reserved");
                    $delayed = (int) $redis->zcard("queues:{$qName}:delayed");
                    $qOldestAge = null;

                    if ($ready > 0) {
                        $headRaw = $redis->lindex("queues:{$qName}", 0);
                        if (is_string($headRaw) && $headRaw !== '') {
                            $headJson = json_decode($headRaw, true);
                            $pushedAt = is_array($headJson) ? ($headJson['pushedAt'] ?? $headJson['createdAt'] ?? null) : null;
                            if (is_numeric($pushedAt) && (float) $pushedAt > 0) {
                                $qOldestAge = max(0, $nowTs - (int) floor((float) $pushedAt));
                            }
                        }
                    }

                    $qTotal = $ready + $reserved + $delayed;
                    $readyTotal += $ready;
                    $reservedTotal += $reserved;
                    $delayedTotal += $delayed;
                    $pendingTotal += $qTotal;

                    if ($qOldestAge !== null && ($oldestPendingAge === null || $qOldestAge > $oldestPendingAge)) {
                        $oldestPendingAge = $qOldestAge;
                    }

                    $queues[] = [
                        'queue' => $qName,
                        'pending' => $ready,
                        'reserved' => $reserved,
                        'delayed' => $delayed,
                        'total' => $qTotal,
                        'failed' => $failedByQueue[$qName] ?? 0,
                        'oldest_pending_age_seconds' => $qOldestAge,
                    ];
                }
            } catch (\Throwable $e) {
                $redisError = $e->getMessage();
                foreach ($queueNames as $qName) {
                    $queues[] = [
                        'queue' => $qName,
                        'pending' => 0,
                        'reserved' => 0,
                        'delayed' => 0,
                        'total' => 0,
                        'failed' => $failedByQueue[$qName] ?? 0,
                        'oldest_pending_age_seconds' => null,
                    ];
                }
            }
        } else {
            // sync / deferred / other driver
            foreach ($queueNames as $qName) {
                $queues[] = [
                    'queue' => $qName,
                    'pending' => 0,
                    'reserved' => 0,
                    'delayed' => 0,
                    'total' => 0,
                    'failed' => $failedByQueue[$qName] ?? 0,
                    'oldest_pending_age_seconds' => null,
                ];
            }
        }

        // Ensure core queues appear even if DB jobs table didn't exist
        if ($queues === []) {
            foreach (self::CORE_QUEUES as $qName) {
                $queues[] = [
                    'queue' => $qName,
                    'pending' => 0,
                    'reserved' => 0,
                    'delayed' => 0,
                    'total' => 0,
                    'failed' => $failedByQueue[$qName] ?? 0,
                    'oldest_pending_age_seconds' => null,
                ];
            }
        }

        // 3. Honest Worker Health Evaluation (never blindly hardcoded 'operational')
        $heartbeatTs = $this->resolveWorkerHeartbeatTimestamp($latestReservedAt);
        $health = $this->evaluateWorkerHealth(
            driver: $driver,
            heartbeatTs: $heartbeatTs,
            readyJobs: $readyTotal,
            reservedJobs: $reservedTotal,
            failedJobs: $failedCount,
            recentFailed1h: $recentFailedCount1h,
            oldestPendingAge: $oldestPendingAge,
            redisError: $redisError,
            nowTs: $nowTs,
        );

        // 4. Job Batches summary
        $jobBatches = $this->loadJobBatchesSummary($batchesTable);

        // 5. Scheduled IST Maintenance Tasks overview
        $scheduledTasks = $this->scheduledTasksOverview();

        return ApiResponse::ok([
            'connection' => $connection,
            'driver' => $driver,
            'status' => $health['worker_status'],
            'worker_status' => $health['worker_status'],
            'worker_status_reason' => $health['reason'],
            'last_heartbeat_at' => $heartbeatTs !== null ? IsoTime::toIso(Carbon::createFromTimestampUTC($heartbeatTs)) : null,
            'oldest_job_age_seconds' => $oldestPendingAge,
            'pending_jobs' => $pendingTotal,
            'ready_jobs' => $readyTotal,
            'reserved_jobs' => $reservedTotal,
            'delayed_jobs' => $delayedTotal,
            'failed_jobs' => $failedCount,
            'queues' => $queues,
            'recent_failed' => $recentFailed,
            'job_batches' => $jobBatches,
            'scheduled_tasks' => $scheduledTasks,
            'redis_error' => $redisError,
            'recommended_worker' => 'php /var/www/retail/backend/artisan queue:work --queue=notifications,default --sleep=3 --tries=3 --timeout=90',
            'supervisor_conf_path' => 'deploy/supervisor-queue.conf',
            'systemd_service_path' => 'deploy/selfx-queue.service',
            'checked_at' => IsoTime::toIso(now()),
        ]);
    }

    public function retryAll(Request $request): JsonResponse
    {
        try {
            $failedTable = (string) config('queue.failed.table', 'failed_jobs');
            $beforeCount = Schema::hasTable($failedTable) ? (int) DB::table($failedTable)->count() : 0;

            Artisan::call('queue:retry', ['id' => 'all']);
            $output = trim(Artisan::output());

            $this->writeAudit($request, 'platform.queue.retry_all', null, [
                'failed_count_before' => $beforeCount,
            ]);

            return ApiResponse::ok([
                'message' => 'All failed queue jobs queued for retry.',
                'retried_count' => $beforeCount,
                'output' => $output,
                'retried_at' => IsoTime::toIso(now()),
            ]);
        } catch (\Throwable $e) {
            return ApiResponse::error('queue.retry_failed', $e->getMessage(), 500);
        }
    }

    public function flush(Request $request): JsonResponse
    {
        try {
            $failedTable = (string) config('queue.failed.table', 'failed_jobs');
            $beforeCount = Schema::hasTable($failedTable) ? (int) DB::table($failedTable)->count() : 0;

            Artisan::call('queue:flush');

            $this->writeAudit($request, 'platform.queue.flushed', null, [
                'flushed_count' => $beforeCount,
            ]);

            return ApiResponse::ok([
                'message' => 'Failed jobs queue flushed.',
                'flushed_count' => $beforeCount,
                'flushed_at' => IsoTime::toIso(now()),
            ]);
        } catch (\Throwable $e) {
            return ApiResponse::error('queue.flush_failed', $e->getMessage(), 500);
        }
    }

    public function retryOne(Request $request, string $uuid): JsonResponse
    {
        $cleanId = trim($uuid);
        $failedTable = (string) config('queue.failed.table', 'failed_jobs');
        if ($cleanId === '' || ! Schema::hasTable($failedTable)) {
            return ApiResponse::error('resource.not_found', 'Failed job not found.', 404);
        }

        $row = $this->findFailedJob($failedTable, $cleanId);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Failed job not found.', 404);
        }

        $retryIdentifier = (property_exists($row, 'uuid') && ! empty($row->uuid))
            ? (string) $row->uuid
            : (string) $row->id;

        try {
            $exitCode = Artisan::call('queue:retry', ['id' => [$retryIdentifier]]);
            $output = trim(Artisan::output());
            if ($exitCode !== 0) {
                return ApiResponse::error('queue.retry_failed', $output !== '' ? $output : 'Failed to retry job.', 500);
            }

            $this->writeAudit($request, 'platform.queue.job_retried', null, [
                'uuid' => $retryIdentifier,
                'queue' => (string) ($row->queue ?? 'default'),
                'connection' => (string) ($row->connection ?? ''),
            ]);

            return ApiResponse::ok([
                'retried' => true,
                'uuid' => $retryIdentifier,
                'message' => 'Failed job queued for retry.',
                'output' => $output,
                'retried_at' => IsoTime::toIso(now()),
            ]);
        } catch (\Throwable $e) {
            return ApiResponse::error('queue.retry_failed', $e->getMessage(), 500);
        }
    }

    public function forgetOne(Request $request, string $uuid): JsonResponse
    {
        $cleanId = trim($uuid);
        $failedTable = (string) config('queue.failed.table', 'failed_jobs');
        if ($cleanId === '' || ! Schema::hasTable($failedTable)) {
            return ApiResponse::error('resource.not_found', 'Failed job not found.', 404);
        }

        $row = $this->findFailedJob($failedTable, $cleanId);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Failed job not found.', 404);
        }

        $identifier = (property_exists($row, 'uuid') && ! empty($row->uuid))
            ? (string) $row->uuid
            : (string) $row->id;

        try {
            DB::table($failedTable)->where('id', $row->id)->delete();

            $this->writeAudit($request, 'platform.queue.job_forgotten', null, [
                'uuid' => $identifier,
                'queue' => (string) ($row->queue ?? 'default'),
                'connection' => (string) ($row->connection ?? ''),
            ]);

            return ApiResponse::ok([
                'deleted' => true,
                'uuid' => $identifier,
                'message' => 'Failed job deleted.',
                'deleted_at' => IsoTime::toIso(now()),
            ]);
        } catch (\Throwable $e) {
            return ApiResponse::error('queue.forget_failed', $e->getMessage(), 500);
        }
    }

    private function findFailedJob(string $failedTable, string $identifier): ?object
    {
        $hasUuid = Schema::hasColumn($failedTable, 'uuid');
        $query = DB::table($failedTable);

        if ($hasUuid) {
            $query->where('uuid', $identifier);
            if (ctype_digit($identifier)) {
                $query->orWhere('id', (int) $identifier);
            }

            return $query->first();
        }

        return $query->where('id', $identifier)->first();
    }

    /**
     * @return array<string, mixed>
     */
    private function presentFailedJob(object $row, bool $hasUuid): array
    {
        $payloadRaw = is_string($row->payload ?? null) ? $row->payload : '';
        $decoded = $payloadRaw !== '' ? json_decode($payloadRaw, true) : null;
        $jobClass = 'UnknownJob';
        $payloadPretty = '{}';

        if (is_array($decoded)) {
            $jobClass = (string) ($decoded['displayName'] ?? $decoded['job'] ?? 'UnknownJob');
            $scrubbed = ErrorTelemetry::scrubArray($decoded);
            if (isset($scrubbed['data']['command']) && is_string($scrubbed['data']['command']) && strlen($scrubbed['data']['command']) > 1200) {
                $scrubbed['data']['command'] = mb_substr($scrubbed['data']['command'], 0, 1200).'… [truncated]';
            }
            $encoded = json_encode($scrubbed, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
            if (is_string($encoded)) {
                $payloadPretty = mb_strlen($encoded) > 16384
                    ? mb_substr($encoded, 0, 16384)."\n… [truncated]"
                    : $encoded;
            }
        } elseif ($payloadRaw !== '') {
            $payloadPretty = mb_substr(ErrorTelemetry::scrubText($payloadRaw), 0, 4096);
        }

        $exceptionFull = is_string($row->exception ?? null) ? $row->exception : '';
        $summary = '';
        foreach (preg_split('/\r\n|\r|\n/', $exceptionFull) ?: [] as $line) {
            $trimmed = trim($line);
            if ($trimmed !== '') {
                $summary = $trimmed;
                break;
            }
        }
        if ($summary === '') {
            $summary = 'Job failed without exception message';
        }

        $uuid = ($hasUuid && ! empty($row->uuid)) ? (string) $row->uuid : (string) $row->id;

        return [
            'id' => $row->id,
            'uuid' => $uuid,
            'queue' => (string) ($row->queue ?? 'default'),
            'connection' => (string) ($row->connection ?? ''),
            'job_class' => $jobClass,
            'summary' => $summary,
            'short_error' => $summary,
            'exception_full' => $exceptionFull,
            'payload_pretty' => $payloadPretty,
            'failed_at' => IsoTime::toIso($row->failed_at ?? null),
        ];
    }

    private function resolveWorkerHeartbeatTimestamp(?int $latestReservedAt): ?int
    {
        $bestTs = null;

        foreach (self::HEARTBEAT_CACHE_KEYS as $key) {
            try {
                $val = Cache::get($key);
                $ts = $this->parseTimestampValue($val);
                if ($ts !== null && ($bestTs === null || $ts > $bestTs)) {
                    $bestTs = $ts;
                }
            } catch (\Throwable) {
                // Ignore cache errors
            }
        }

        if ($latestReservedAt !== null && ($bestTs === null || $latestReservedAt > $bestTs)) {
            $bestTs = $latestReservedAt;
        }

        return $bestTs;
    }

    private function parseTimestampValue(mixed $val): ?int
    {
        if ($val === null || $val === '') {
            return null;
        }
        if (is_int($val) || (is_string($val) && ctype_digit($val))) {
            $n = (int) $val;

            return $n > 0 ? $n : null;
        }
        if (is_array($val)) {
            return $this->parseTimestampValue($val['timestamp'] ?? $val['at'] ?? $val['last_heartbeat_at'] ?? null);
        }
        if (is_string($val)) {
            try {
                return Carbon::parse($val)->utc()->getTimestamp();
            } catch (\Throwable) {
                return null;
            }
        }

        return null;
    }

    /**
     * @return array{worker_status: string, reason: string}
     */
    private function evaluateWorkerHealth(
        string $driver,
        ?int $heartbeatTs,
        int $readyJobs,
        int $reservedJobs,
        int $failedJobs,
        int $recentFailed1h,
        ?int $oldestPendingAge,
        ?string $redisError,
        int $nowTs,
    ): array {
        if ($redisError !== null) {
            return [
                'worker_status' => 'offline',
                'reason' => 'Unable to connect to Redis queue broker: '.$redisError,
            ];
        }

        if ($driver === 'sync') {
            if ($failedJobs > 0) {
                return [
                    'worker_status' => 'degraded',
                    'reason' => "Queue driver is 'sync' (inline execution); {$failedJobs} failed job(s) recorded.",
                ];
            }

            return [
                'worker_status' => 'idle',
                'reason' => "Queue driver is 'sync' (jobs run inline without a background worker daemon).",
            ];
        }

        $heartbeatFresh = $heartbeatTs !== null && ($nowTs - $heartbeatTs) <= 180;

        // Severe queue backlog (>= 5 min old ready job)
        if ($oldestPendingAge !== null && $oldestPendingAge >= 300) {
            if (! $heartbeatFresh && $reservedJobs === 0) {
                return [
                    'worker_status' => 'offline',
                    'reason' => "Queue backlog detected ({$readyJobs} ready job(s), oldest {$oldestPendingAge}s) with no active worker heartbeat.",
                ];
            }

            return [
                'worker_status' => 'degraded',
                'reason' => "Queue backlog detected ({$readyJobs} ready job(s), oldest {$oldestPendingAge}s).",
            ];
        }

        // Moderate lag (>= 60s old ready job)
        if ($oldestPendingAge !== null && $oldestPendingAge >= 60) {
            if (! $heartbeatFresh && $reservedJobs === 0) {
                return [
                    'worker_status' => 'offline',
                    'reason' => "Pending job waiting {$oldestPendingAge}s with no worker heartbeat detected.",
                ];
            }

            return [
                'worker_status' => 'degraded',
                'reason' => "Queue lag elevated ({$oldestPendingAge}s oldest pending job).",
            ];
        }

        // Fresh heartbeat or actively processing reserved jobs
        if ($heartbeatFresh || $reservedJobs > 0) {
            if ($recentFailed1h > 0) {
                return [
                    'worker_status' => 'degraded',
                    'reason' => "Worker active, but {$recentFailed1h} job(s) failed in the last hour.",
                ];
            }

            return [
                'worker_status' => 'healthy',
                'reason' => $reservedJobs > 0
                    ? "Worker actively processing {$reservedJobs} reserved job(s)."
                    : 'Worker heartbeat verified within the last 3 minutes.',
            ];
        }

        // No heartbeat observed yet
        if ($readyJobs > 0) {
            return [
                'worker_status' => 'degraded',
                'reason' => "{$readyJobs} job(s) waiting in queue; no worker heartbeat recorded yet.",
            ];
        }

        if ($failedJobs > 0) {
            return [
                'worker_status' => 'degraded',
                'reason' => "No active worker heartbeat detected and {$failedJobs} failed job(s) require attention.",
            ];
        }

        return [
            'worker_status' => 'idle',
            'reason' => 'No pending jobs and no recent worker heartbeat observed.',
        ];
    }

    /**
     * @return array{total: int, active: int, failed: int, recent: array<int, array<string, mixed>>}
     */
    private function loadJobBatchesSummary(string $batchesTable): array
    {
        if (! Schema::hasTable($batchesTable)) {
            return [
                'total' => 0,
                'active' => 0,
                'failed' => 0,
                'recent' => [],
            ];
        }

        try {
            $total = (int) DB::table($batchesTable)->count();
            $active = (int) DB::table($batchesTable)
                ->whereNull('finished_at')
                ->whereNull('cancelled_at')
                ->count();
            $failed = (int) DB::table($batchesTable)
                ->where('failed_jobs', '>', 0)
                ->count();

            $recent = DB::table($batchesTable)
                ->orderByDesc('created_at')
                ->limit(10)
                ->get(['id', 'name', 'total_jobs', 'pending_jobs', 'failed_jobs', 'created_at', 'finished_at', 'cancelled_at'])
                ->map(static function (object $b): array {
                    $totalJobs = max(0, (int) ($b->total_jobs ?? 0));
                    $pendingJobs = max(0, (int) ($b->pending_jobs ?? 0));
                    $processed = max(0, $totalJobs - $pendingJobs);
                    $progress = $totalJobs > 0 ? (int) round(($processed / $totalJobs) * 100) : 100;

                    return [
                        'id' => (string) $b->id,
                        'name' => (string) ($b->name ?? 'Batch'),
                        'total_jobs' => $totalJobs,
                        'pending_jobs' => $pendingJobs,
                        'failed_jobs' => (int) ($b->failed_jobs ?? 0),
                        'progress_percent' => $progress,
                        'created_at' => is_numeric($b->created_at) ? IsoTime::toIso(Carbon::createFromTimestampUTC((int) $b->created_at)) : IsoTime::toIso($b->created_at),
                        'finished_at' => is_numeric($b->finished_at) ? IsoTime::toIso(Carbon::createFromTimestampUTC((int) $b->finished_at)) : IsoTime::toIso($b->finished_at),
                        'cancelled_at' => is_numeric($b->cancelled_at) ? IsoTime::toIso(Carbon::createFromTimestampUTC((int) $b->cancelled_at)) : IsoTime::toIso($b->cancelled_at),
                    ];
                })
                ->values()
                ->all();

            return [
                'total' => $total,
                'active' => $active,
                'failed' => $failed,
                'recent' => $recent,
            ];
        } catch (\Throwable) {
            return [
                'total' => 0,
                'active' => 0,
                'failed' => 0,
                'recent' => [],
            ];
        }
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function scheduledTasksOverview(): array
    {
        $backupSched = PlatformConfig::all()['backup_schedule'] ?? [];
        $backupTimeIst = is_array($backupSched) && is_string($backupSched['time_ist'] ?? null)
            ? $backupSched['time_ist']
            : '02:30';

        return [
            [
                'command' => 'stock:release-reservations',
                'cadence' => 'Every minute',
                'schedule_ist' => '* * * * * (IST)',
                'queue' => 'default',
                'description' => 'Releases expired unpaid storefront stock reservations.',
            ],
            [
                'command' => 'marketing:dispatch-scheduled',
                'cadence' => 'Every minute',
                'schedule_ist' => '* * * * * (IST)',
                'queue' => 'default',
                'description' => 'Dispatches scheduled marketing campaigns due to send.',
            ],
            [
                'command' => 'fleet:check-offline-devices',
                'cadence' => 'Every 2 minutes',
                'schedule_ist' => '*/2 * * * * (IST)',
                'queue' => 'default',
                'description' => 'Flags fleet GPS devices that stopped reporting heartbeats.',
            ],
            [
                'command' => 'integrations:sync',
                'cadence' => 'Every 5 minutes',
                'schedule_ist' => '*/5 * * * * (IST)',
                'queue' => 'default',
                'description' => 'Syncs connected external channel integrations.',
            ],
            [
                'command' => 'support:check-sla-breaches',
                'cadence' => 'Every 5 minutes',
                'schedule_ist' => '*/5 * * * * (IST)',
                'queue' => 'default',
                'description' => 'Marks overdue support tickets that breached response/resolution SLA.',
            ],
            [
                'command' => 'CheckLowStockJob',
                'cadence' => 'Every 30 minutes',
                'schedule_ist' => '*/30 * * * * (IST)',
                'queue' => 'default',
                'description' => 'Evaluates low-stock reorder thresholds across tenant stores.',
            ],
            [
                'command' => 'reports:send-schedules',
                'cadence' => 'Hourly',
                'schedule_ist' => '0 * * * * (IST)',
                'queue' => 'default',
                'description' => 'Delivers scheduled tenant email reports.',
            ],
            [
                'command' => 'catalog:pull-due',
                'cadence' => 'Hourly',
                'schedule_ist' => '0 * * * * (IST)',
                'queue' => 'default',
                'description' => 'Pulls scheduled catalog provider updates.',
            ],
            [
                'command' => 'marketing:run-automations',
                'cadence' => 'Hourly',
                'schedule_ist' => '0 * * * * (IST)',
                'queue' => 'default',
                'description' => 'Executes lifecycle marketing automation rules.',
            ],
            [
                'command' => 'reports:aggregate-daily',
                'cadence' => 'Daily at 00:20 IST',
                'schedule_ist' => '00:20 IST',
                'queue' => 'default',
                'description' => 'Rolls up daily store revenue, tax, and order metrics.',
            ],
            [
                'command' => 'loyalty:expire-points',
                'cadence' => 'Daily at 01:30 IST',
                'schedule_ist' => '01:30 IST',
                'queue' => 'default',
                'description' => 'Expires overdue customer loyalty points.',
            ],
            [
                'command' => 'billing:run-lifecycle',
                'cadence' => 'Daily at 02:00 IST',
                'schedule_ist' => '02:00 IST',
                'queue' => 'default',
                'description' => 'Runs SaaS trial expiry, dunning reminders, and grace period transitions.',
            ],
            [
                'command' => 'db:backup',
                'cadence' => "Daily at {$backupTimeIst} IST",
                'schedule_ist' => "{$backupTimeIst} IST",
                'queue' => 'default',
                'description' => 'Creates PostgreSQL/SQLite snapshot, SHA-256 sidecar, and prunes old archives.',
            ],
            [
                'command' => 'portal-tokens:prune-revoked',
                'cadence' => 'Daily at 03:15 IST',
                'schedule_ist' => '03:15 IST',
                'queue' => 'default',
                'description' => 'Purges expired revoked portal JWT entries.',
            ],
            [
                'command' => 'CheckBackupStatusJob',
                'cadence' => 'Daily at 03:30 IST',
                'schedule_ist' => '03:30 IST',
                'queue' => 'default',
                'description' => 'Verifies backup freshness within the 26-hour RPO SLA.',
            ],
            [
                'command' => 'fleet:prune-telemetry',
                'cadence' => 'Daily at 03:45 IST',
                'schedule_ist' => '03:45 IST',
                'queue' => 'default',
                'description' => 'Prunes aged GPS telemetry logs.',
            ],
            [
                'command' => 'CheckExpiringStockJob',
                'cadence' => 'Daily at 07:00 IST',
                'schedule_ist' => '07:00 IST',
                'queue' => 'default',
                'description' => 'Alerts stores about near-expiry stock batches.',
            ],
            [
                'command' => 'SendDailyStockDigestJob',
                'cadence' => 'Daily at 08:00 IST',
                'schedule_ist' => '08:00 IST',
                'queue' => 'default',
                'description' => 'Dispatches daily morning inventory digest emails.',
            ],
        ];
    }

    /**
     * @param  array<string, mixed>  $meta
     */
    private function writeAudit(Request $request, string $action, ?string $subjectId, array $meta): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }
        AuditLog::write(
            null,
            $request->user()?->id ? (string) $request->user()->id : null,
            $action,
            $subjectId,
            $meta
        );
    }
}
