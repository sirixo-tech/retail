<?php

namespace App\Modules\Audit\Http\Controllers;

use App\Support\ApiResponse;
use App\Support\BrandConfig;
use App\Support\ErrorCode;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Throwable;

class HealthController
{
    public function apiInfo(): JsonResponse
    {
        $brandName = (string) (app(BrandConfig::class)->resolve()['app_name'] ?? 'SelfX Retail');

        return ApiResponse::ok([
            'name' => trim($brandName).' API',
            'live' => '/health/live',
            'ready' => '/health/ready',
        ]);
    }

    public function unauthenticated(): JsonResponse
    {
        return ApiResponse::error(
            ErrorCode::AUTH_UNAUTHORIZED,
            'Please authenticate.',
            401,
        );
    }

    public function check(): JsonResponse
    {
        $checks = [];
        $overallHealthy = true;

        // 1. Database Check
        try {
            DB::connection()->getPdo();
            $checks['database'] = ['status' => 'ok'];
        } catch (Throwable) {
            $overallHealthy = false;
            $checks['database'] = ['status' => 'error'];
        }

        // 2. Cache Check
        try {
            Cache::put('health_ping', 'pong', 10);
            $cacheOk = Cache::get('health_ping') === 'pong';
            if (! $cacheOk && app()->isProduction()) {
                $overallHealthy = false;
                $checks['cache'] = ['status' => 'error'];
            } else {
                $checks['cache'] = ['status' => $cacheOk ? 'ok' : 'warning'];
            }
        } catch (Throwable) {
            if (app()->isProduction()) {
                $overallHealthy = false;
                $checks['cache'] = ['status' => 'error'];
            } else {
                $checks['cache'] = ['status' => 'warning'];
            }
        }

        // 3. Storage Check
        try {
            $freeBytes = disk_free_space(base_path());
            $totalBytes = disk_total_space(base_path());
            $usagePercent = $totalBytes > 0 ? round((($totalBytes - $freeBytes) / $totalBytes) * 100, 1) : 0;
            $checks['storage'] = ['status' => $usagePercent > 90 ? 'warning' : 'ok'];
        } catch (Throwable) {
            $checks['storage'] = ['status' => 'ok'];
        }

        // 4. Queue Check
        try {
            if (Schema::hasTable('failed_jobs')) {
                $failedJobsCount = DB::table('failed_jobs')->count();
                $checks['queue'] = ['status' => $failedJobsCount > 10 ? 'warning' : 'ok'];
            } else {
                $checks['queue'] = ['status' => 'ok'];
            }
        } catch (Throwable) {
            $checks['queue'] = ['status' => 'ok'];
        }

        $statusCode = $overallHealthy ? 200 : 503;

        return response()->json([
            'status' => $overallHealthy ? 'healthy' : 'unhealthy',
            'timestamp' => now()->toIso8601String(),
            'checks' => $checks,
        ], $statusCode);
    }

    public function live(): JsonResponse
    {
        return $this->envelope(['status' => 'ok']);
    }

    public function ready(): JsonResponse
    {
        $checks = [
            'database' => $this->database(),
            'redis' => $this->redis(),
            'typesense' => $this->typesense(),
            'storage' => $this->storage(),
            'queue' => $this->queue(),
        ];

        $failed = [];
        $required = config('health.required', ['database']);
        // In production/staging, Redis and Queue are mandatory readiness checks (SA-05)
        if (! app()->environment(['local', 'testing'])) {
            $required = array_values(array_unique(array_merge($required, ['database', 'redis', 'queue'])));
        }
        foreach ($required as $name) {
            if (! ($checks[$name]['ok'] ?? false)) {
                $failed[] = $name;
            }
        }

        $ok = $failed === [];

        return $this->envelope([
            'status' => $ok ? 'ok' : 'degraded',
            'checks' => $checks,
        ], $ok ? 200 : 503);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function envelope(array $data, int $status = 200): JsonResponse
    {
        return response()->json([
            'data' => $data,
            'meta' => ['request_id' => (string) Str::uuid7()],
            'error' => null,
        ], $status);
    }

    /**
     * @return array{ok: bool, driver?: string}
     */
    private function database(): array
    {
        try {
            DB::select('select 1');

            return ['ok' => true, 'driver' => (string) config('database.default')];
        } catch (Throwable) {
            return ['ok' => false, 'driver' => (string) config('database.default')];
        }
    }

    /**
     * @return array{ok: bool}
     */
    private function redis(): array
    {
        try {
            $pong = Redis::connection()->ping();

            return ['ok' => $pong === true || $pong === 'PONG' || $pong === '+PONG'];
        } catch (Throwable) {
            return ['ok' => false];
        }
    }

    /**
     * @return array{ok: bool}
     */
    private function typesense(): array
    {
        try {
            $response = Http::timeout(2)->get(rtrim((string) config('health.typesense_url'), '/').'/health');

            return ['ok' => $response->ok()];
        } catch (Throwable) {
            return ['ok' => false];
        }
    }

    /**
     * @return array{ok: bool}
     */
    private function storage(): array
    {
        try {
            $path = 'health/'.Str::uuid7().'.txt';
            Storage::disk('local')->put($path, 'ok');
            Storage::disk('local')->delete($path);

            return ['ok' => true];
        } catch (Throwable) {
            return ['ok' => false];
        }
    }

    /**
     * @return array{ok: bool, driver: string}
     */
    private function queue(): array
    {
        $driver = (string) config('queue.default');

        if ($driver === 'sync') {
            return ['ok' => true, 'driver' => $driver];
        }

        if ($driver === 'database') {
            try {
                DB::table('jobs')->limit(1)->get();

                return ['ok' => true, 'driver' => $driver];
            } catch (Throwable) {
                return ['ok' => false, 'driver' => $driver];
            }
        }

        $redis = $this->redis();

        return ['ok' => $redis['ok'], 'driver' => $driver];
    }
}
