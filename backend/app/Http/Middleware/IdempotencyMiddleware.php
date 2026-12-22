<?php

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use App\Support\ErrorCode;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

/**
 * Enforces RFC-style `Idempotency-Key` deduplication on money- and stock-mutating POST endpoints (W3.1).
 * Backed by the `idempotency_keys` table (24h TTL) so flaky mobile/POS retries never double-post.
 */
class IdempotencyMiddleware
{
    public function handle(Request $request, Closure $next, string $scope = ''): Response
    {
        if (! in_array($request->method(), ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
            return $next($request);
        }

        $rawKey = trim((string) ($request->header('Idempotency-Key') ?? ''));
        if ($rawKey === '' || ! Schema::hasTable('idempotency_keys')) {
            return $next($request);
        }

        if (strlen($rawKey) > 160) {
            return ApiResponse::error(ErrorCode::VALIDATION_FAILED, 'Idempotency-Key must be 160 characters or fewer.', 422);
        }

        $tenantId = app(TenantContext::class)->id()
            ?? ($request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '')
            ?: null;
        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $resolvedScope = $scope !== '' ? $scope : ($request->method().':'.$request->path());
        $requestHash = hash('sha256', $request->method().'|'.$request->path().'|'.$request->getContent());

        // PG FORCE RLS (F-21): pre-tenant / public routes execute with tenant_id = NULL, so wrap DB ops in withoutTenantScope
        $runDb = static function (callable $fn) use ($tenantId) {
            if ($tenantId === null) {
                return app(TenantContext::class)->withoutTenantScope($fn);
            }

            return $fn();
        };

        // Purge expired entry or stale in-flight lock (> 60s without response_status)
        $runDb(static function () use ($tenantId, $resolvedScope, $rawKey): void {
            $q = DB::table('idempotency_keys')
                ->where('scope', $resolvedScope)
                ->where('idempotency_key', $rawKey);
            $tenantId === null ? $q->whereNull('tenant_id') : $q->where('tenant_id', $tenantId);

            $q->where(function ($query) {
                $staleCutoff = now()->subSeconds(60);
                $query->where('expires_at', '<', now())
                    ->orWhere(function ($stale) use ($staleCutoff) {
                        $stale->whereNull('response_status')
                            ->where(function ($lockTime) use ($staleCutoff) {
                                $lockTime->where('locked_at', '<', $staleCutoff)
                                    ->orWhere(function ($noLock) use ($staleCutoff) {
                                        $noLock->whereNull('locked_at')
                                            ->where('created_at', '<', $staleCutoff);
                                    });
                            });
                    });
            })->delete();
        });

        $existing = $runDb(static function () use ($tenantId, $resolvedScope, $rawKey): ?object {
            $q = DB::table('idempotency_keys')
                ->where('scope', $resolvedScope)
                ->where('idempotency_key', $rawKey);
            $tenantId === null ? $q->whereNull('tenant_id') : $q->where('tenant_id', $tenantId);

            return $q->first();
        });

        if ($existing) {
            if ((string) $existing->request_hash !== $requestHash) {
                return ApiResponse::error(
                    ErrorCode::CONFLICT_IDEMPOTENCY_MISMATCH,
                    'This Idempotency-Key was already used with a different request payload.',
                    409,
                );
            }

            if ($existing->response_status !== null) {
                $body = (string) ($existing->response_body ?? '{}');

                return response($body, (int) $existing->response_status, [
                    'Content-Type' => 'application/json',
                    'X-Idempotent-Replayed' => 'true',
                ]);
            }

            return ApiResponse::error(
                ErrorCode::CONFLICT_IDEMPOTENCY_IN_PROGRESS,
                'A request with this Idempotency-Key is already in progress. Retry shortly.',
                409,
            );
        }

        $recordId = (string) Str::uuid7();
        try {
            $runDb(static function () use ($recordId, $tenantId, $actorId, $resolvedScope, $rawKey, $requestHash): void {
                DB::table('idempotency_keys')->insert([
                    'id' => $recordId,
                    'tenant_id' => $tenantId,
                    'actor_id' => $actorId,
                    'scope' => $resolvedScope,
                    'idempotency_key' => $rawKey,
                    'request_hash' => $requestHash,
                    'response_status' => null,
                    'response_body' => null,
                    'locked_at' => now(),
                    'expires_at' => now()->addHours(24),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            });
        } catch (\Throwable) {
            // Concurrent race on unique (tenant_id, scope, idempotency_key)
            return ApiResponse::error(
                ErrorCode::CONFLICT_IDEMPOTENCY_IN_PROGRESS,
                'A concurrent request with this Idempotency-Key is already in progress.',
                409,
            );
        }

        try {
            $response = $next($request);
        } catch (\Throwable $e) {
            $runDb(static fn () => DB::table('idempotency_keys')->where('id', $recordId)->delete());
            throw $e;
        }

        $status = $response->getStatusCode();
        // SEC/UX (F-09): Never cache/replay 5xx, 401 (e.g. auth.pin_required), or 403 so Supervisor PIN / auth retries succeed cleanly
        if ($status >= 500 || in_array($status, [401, 403], true)) {
            $runDb(static fn () => DB::table('idempotency_keys')->where('id', $recordId)->delete());
        } else {
            $runDb(static function () use ($recordId, $status, $response): void {
                DB::table('idempotency_keys')->where('id', $recordId)->update([
                    'response_status' => $status,
                    'response_body' => (string) $response->getContent(),
                    'locked_at' => null,
                    'updated_at' => now(),
                ]);
            });
        }

        return $response;
    }
}
