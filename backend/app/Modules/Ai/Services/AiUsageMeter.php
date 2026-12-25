<?php

namespace App\Modules\Ai\Services;

use App\Modules\Plans\Support\Entitlement;
use App\Support\BusinessModules;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class AiUsageMeter
{
    /**
     * Approximate blended USD cost per 1M tokens for observability.
     */
    private const COST_PER_1M_TOKENS = [
        'gemini' => 0.15,
        'openai' => 0.45,
        'anthropic' => 3.00,
        'groq' => 0.25,
    ];

    /**
     * Minutes an in-flight `'reserved'` quota hold remains active before auto-expiring
     * (protects against crashed PHP workers permanently holding credits).
     */
    private const RESERVATION_TTL_MINUTES = 3;

    /**
     * Request attribute key used to deduplicate repeated pre-checks inside the same
     * routed HTTP request (e.g. controller pre-check followed by AiGateway check).
     */
    private const REQUEST_ATTR_RESERVATION = '_ai_quota_reservation';

    /**
     * Per-process FIFO queue of direct (non-HTTP-routed) reservation IDs so a subsequent
     * `record()` call in the same PHP process promotes its own reservation in-place.
     *
     * @var array<string, list<string>>
     */
    private static array $directReservations = [];

    /**
     * Atomically check AND reserve tenant AI quota (master switch, module flag, daily & monthly limit).
     *
     * Replaces check-then-increment with a single transactional lock + conditional SQL
     * `INSERT ... SELECT ... WHERE (used_and_reserved + requested) <= limit`, eliminating
     * concurrent TOCTOU quota bypass (`CRIT-25`).
     *
     * @return array{allowed: bool, code?: string, message?: string, credits_left?: int, reservation_id?: string}
     */
    public static function checkTenantQuota(?string $tenantId, string $feature = 'ai_assistant', int $creditsRequired = 1): array
    {
        $cfg = AiConfigStore::get();
        if (empty($cfg['ai_enabled'])) {
            return ['allowed' => false, 'code' => 'ai.disabled', 'message' => 'AI features are currently disabled by platform administrator.'];
        }

        if ($tenantId === null || $tenantId === '') {
            $allowance = (int) ($cfg['credits_per_store'] ?? 200);

            return ['allowed' => true, 'credits_left' => $allowance < 0 ? 999999 : $allowance];
        }

        // Enforce tenant business module enablement when configured
        try {
            $moduleKey = str_starts_with($feature, 'ai_reports') ? 'reports' : 'ai_assistant';
            if (method_exists(BusinessModules::class, 'isEnabledForTenant')) {
                if (! BusinessModules::isEnabledForTenant($tenantId, $moduleKey)) {
                    return [
                        'allowed' => false,
                        'code' => 'module.disabled',
                        'message' => $moduleKey === 'reports'
                            ? 'Reports module is disabled for this business.'
                            : 'AI Assistant module is disabled for this business.',
                    ];
                }
            }
        } catch (\Throwable $e) {
            Log::warning('AiUsageMeter module check failed', ['tenant_id' => $tenantId, 'error' => $e->getMessage()]);
        }

        $dailyLimit = max(10, (int) ($cfg['per_tenant_daily_limit'] ?? 500));
        $monthlyCredits = self::monthlyCreditAllowance($tenantId, $cfg);
        $creditsNeeded = max(0, $creditsRequired);

        if (! Schema::hasTable('ai_usage_logs')) {
            return ['allowed' => true, 'credits_left' => $monthlyCredits < 0 ? 999999 : $monthlyCredits];
        }

        // Deduplicate controller pre-check + AiGateway check within the exact same routed HTTP request.
        $routedRequest = self::currentRoutedRequest();
        if ($routedRequest !== null) {
            $existing = $routedRequest->attributes->get(self::REQUEST_ATTR_RESERVATION);
            if (is_array($existing)
                && ($existing['tenant_id'] ?? null) === $tenantId
                && ($existing['feature'] ?? null) === $feature
                && ((int) ($existing['credits'] ?? 0)) >= $creditsNeeded
                && ! empty($existing['id'])) {
                $stillActive = DB::table('ai_usage_logs')
                    ->where('id', (string) $existing['id'])
                    ->where('status', 'reserved')
                    ->exists();
                if ($stillActive) {
                    return [
                        'allowed' => true,
                        'credits_left' => self::creditsRemaining($tenantId),
                        'reservation_id' => (string) $existing['id'],
                    ];
                }
            }
        }

        // Enforce monthly_token_budget strictly platform-wide (all tenants combined)
        $monthlyTokenBudget = (int) ($cfg['monthly_token_budget'] ?? 0);
        if ($monthlyTokenBudget > 0) {
            $usedTokens = self::tokensUsedThisMonth(null);
            if ($usedTokens >= $monthlyTokenBudget) {
                return [
                    'allowed' => false,
                    'code' => 'ai.token_budget_exceeded',
                    'message' => 'Platform monthly AI token budget has been reached.',
                    'credits_left' => 0,
                ];
            }
        }

        $reservationId = (string) Str::uuid();
        $nowTs = now()->toDateTimeString();
        $dayStartTs = now()->startOfDay()->toDateTimeString();
        $monthStartTs = now()->startOfMonth()->toDateTimeString();
        $reservationCutoffTs = now()->subMinutes(self::RESERVATION_TTL_MINUTES)->toDateTimeString();
        $provider = substr((string) ($cfg['active_provider'] ?? 'gemini'), 0, 30);
        $featureKey = substr($feature, 0, 60);
        $isUnlimited = $monthlyCredits < 0;

        $result = DB::transaction(function () use (
            $tenantId,
            $reservationId,
            $featureKey,
            $provider,
            $creditsNeeded,
            $dailyLimit,
            $monthlyCredits,
            $isUnlimited,
            $nowTs,
            $dayStartTs,
            $monthStartTs,
            $reservationCutoffTs
        ): array {
            // Serialize concurrent requests for the same tenant on PostgreSQL.
            if (DB::getDriverName() === 'pgsql' && Schema::hasTable('tenants')) {
                DB::table('tenants')->where('id', $tenantId)->lockForUpdate()->first(['id']);
            }

            $isPg = DB::getDriverName() === 'pgsql';
            $idExpr = $isPg ? 'CAST(? AS uuid)' : '?';
            $tenantExpr = $isPg ? 'CAST(? AS uuid)' : '?';
            $strExpr = $isPg ? 'CAST(? AS varchar)' : '?';
            $intExpr = $isPg ? 'CAST(? AS integer)' : '?';
            $tsExpr = $isPg ? 'CAST(? AS timestamp)' : '?';

            if ($isUnlimited) {
                $sql = "INSERT INTO ai_usage_logs (
                        id, tenant_id, user_id, feature, provider, model,
                        input_tokens, output_tokens, credits_charged,
                        estimated_cost_usd, latency_ms, status, error_code, created_at
                    )
                    SELECT {$idExpr}, {$tenantExpr}, NULL, {$strExpr}, {$strExpr}, NULL,
                           0, 0, {$intExpr}, 0, 0, 'reserved', NULL, {$tsExpr}
                    WHERE (
                        SELECT COUNT(*)
                        FROM ai_usage_logs
                        WHERE tenant_id = {$tenantExpr}
                          AND created_at >= {$tsExpr}
                          AND (status = 'ok' OR (status = 'reserved' AND created_at >= {$tsExpr}))
                    ) < {$intExpr}";
                $bindings = [
                    $reservationId,
                    $tenantId,
                    $featureKey,
                    $provider,
                    $creditsNeeded,
                    $nowTs,
                    $tenantId,
                    $dayStartTs,
                    $reservationCutoffTs,
                    $dailyLimit,
                ];
            } else {
                $sql = "INSERT INTO ai_usage_logs (
                        id, tenant_id, user_id, feature, provider, model,
                        input_tokens, output_tokens, credits_charged,
                        estimated_cost_usd, latency_ms, status, error_code, created_at
                    )
                    SELECT {$idExpr}, {$tenantExpr}, NULL, {$strExpr}, {$strExpr}, NULL,
                           0, 0, {$intExpr}, 0, 0, 'reserved', NULL, {$tsExpr}
                    WHERE (
                        SELECT COALESCE(SUM(credits_charged), 0)
                        FROM ai_usage_logs
                        WHERE tenant_id = {$tenantExpr}
                          AND created_at >= {$tsExpr}
                          AND (status = 'ok' OR (status = 'reserved' AND created_at >= {$tsExpr}))
                    ) + {$intExpr} <= {$intExpr}
                    AND (
                        SELECT COUNT(*)
                        FROM ai_usage_logs
                        WHERE tenant_id = {$tenantExpr}
                          AND created_at >= {$tsExpr}
                          AND (status = 'ok' OR (status = 'reserved' AND created_at >= {$tsExpr}))
                    ) < {$intExpr}";
                $bindings = [
                    $reservationId,
                    $tenantId,
                    $featureKey,
                    $provider,
                    $creditsNeeded,
                    $nowTs,
                    $tenantId,
                    $monthStartTs,
                    $reservationCutoffTs,
                    $creditsNeeded,
                    $monthlyCredits,
                    $tenantId,
                    $dayStartTs,
                    $reservationCutoffTs,
                    $dailyLimit,
                ];
            }

            $inserted = DB::affectingStatement($sql, $bindings);

            if ($inserted === 1) {
                if ($isUnlimited) {
                    return ['allowed' => true, 'credits_left' => 999999, 'reservation_id' => $reservationId];
                }

                $usedAfter = (int) DB::table('ai_usage_logs')
                    ->where('tenant_id', $tenantId)
                    ->where('created_at', '>=', $monthStartTs)
                    ->where(function ($q) use ($reservationCutoffTs): void {
                        $q->where('status', 'ok')
                            ->orWhere(function ($sub) use ($reservationCutoffTs): void {
                                $sub->where('status', 'reserved')->where('created_at', '>=', $reservationCutoffTs);
                            });
                    })
                    ->sum('credits_charged');

                return [
                    'allowed' => true,
                    'credits_left' => max(0, $monthlyCredits - $usedAfter),
                    'reservation_id' => $reservationId,
                ];
            }

            // Atomic conditional insert did not pass — determine exact reason (daily limit vs monthly credits).
            $todayCalls = (int) DB::table('ai_usage_logs')
                ->where('tenant_id', $tenantId)
                ->where('created_at', '>=', $dayStartTs)
                ->where(function ($q) use ($reservationCutoffTs): void {
                    $q->where('status', 'ok')
                        ->orWhere(function ($sub) use ($reservationCutoffTs): void {
                            $sub->where('status', 'reserved')->where('created_at', '>=', $reservationCutoffTs);
                        });
                })
                ->count();

            if ($todayCalls >= $dailyLimit) {
                return [
                    'allowed' => false,
                    'code' => 'ai.daily_limit_exceeded',
                    'message' => "Daily AI request limit ({$dailyLimit}) reached for today.",
                    'credits_left' => 0,
                ];
            }

            return [
                'allowed' => false,
                'code' => 'ai.credits_exhausted',
                'message' => 'Monthly AI credits exhausted. Upgrade plan or increase store credit allowance.',
                'credits_left' => 0,
            ];
        });

        if (! empty($result['allowed']) && ! empty($result['reservation_id'])) {
            $resId = (string) $result['reservation_id'];
            if ($routedRequest !== null) {
                $routedRequest->attributes->set(self::REQUEST_ATTR_RESERVATION, [
                    'id' => $resId,
                    'tenant_id' => $tenantId,
                    'feature' => $feature,
                    'credits' => $creditsNeeded,
                ]);
                // Automatically release unconsumed reservations if the controller returns early (e.g. 503 not configured).
                app()->terminating(static function () use ($resId): void {
                    self::releaseReservation($resId);
                });
            } else {
                $queueKey = $tenantId.'|'.$featureKey;
                self::$directReservations[$queueKey][] = $resId;
            }
        }

        return $result;
    }

    /**
     * Release an unconsumed `'reserved'` quota hold (sets `status = 'released'` and `credits_charged = 0`).
     * Runs inside `TenantContext::withoutTenantScope()` so PostgreSQL 16 FORCE RLS never drops releases
     * executed during `app()->terminating()` after tenant middleware resets session context.
     */
    public static function releaseReservation(string $reservationId): void
    {
        if ($reservationId === '' || ! Schema::hasTable('ai_usage_logs')) {
            return;
        }

        try {
            app(TenantContext::class)->withoutTenantScope(static function () use ($reservationId): void {
                DB::table('ai_usage_logs')
                    ->where('id', $reservationId)
                    ->where('status', 'reserved')
                    ->update([
                        'status' => 'released',
                        'credits_charged' => 0,
                    ]);
            });
        } catch (\Throwable $e) {
            Log::warning('AiUsageMeter::releaseReservation failed', [
                'reservation_id' => $reservationId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    public static function isUnlimited(?string $tenantId): bool
    {
        return self::monthlyCreditAllowance($tenantId, AiConfigStore::get()) < 0;
    }

    public static function monthlyAllowance(?string $tenantId): int
    {
        return self::monthlyCreditAllowance($tenantId, AiConfigStore::get());
    }

    public static function creditsUsedThisMonth(?string $tenantId): int
    {
        if (! $tenantId || ! Schema::hasTable('ai_usage_logs')) {
            return 0;
        }

        return (int) DB::table('ai_usage_logs')
            ->where('tenant_id', $tenantId)
            ->where('created_at', '>=', now()->startOfMonth()->toDateTimeString())
            ->where('status', 'ok')
            ->sum('credits_charged');
    }

    public static function creditsRemaining(?string $tenantId): int
    {
        $cfg = AiConfigStore::get();
        $allowance = self::monthlyCreditAllowance($tenantId, $cfg);
        if ($allowance < 0) {
            return 999999;
        }
        if (! $tenantId || ! Schema::hasTable('ai_usage_logs')) {
            return max(0, $allowance);
        }

        $reservationCutoffTs = now()->subMinutes(self::RESERVATION_TTL_MINUTES)->toDateTimeString();
        $used = (int) DB::table('ai_usage_logs')
            ->where('tenant_id', $tenantId)
            ->where('created_at', '>=', now()->startOfMonth()->toDateTimeString())
            ->where(function ($q) use ($reservationCutoffTs): void {
                $q->where('status', 'ok')
                    ->orWhere(function ($sub) use ($reservationCutoffTs): void {
                        $sub->where('status', 'reserved')->where('created_at', '>=', $reservationCutoffTs);
                    });
            })
            ->sum('credits_charged');

        return max(0, $allowance - $used);
    }

    public static function tokensUsedThisMonth(?string $tenantId = null): int
    {
        if (! Schema::hasTable('ai_usage_logs')) {
            return 0;
        }

        $query = static fn (): int => (int) DB::table('ai_usage_logs')
            ->when($tenantId, fn ($q) => $q->where('tenant_id', $tenantId))
            ->where('created_at', '>=', now()->startOfMonth())
            ->whereNotIn('status', ['reserved', 'released'])
            ->selectRaw('COALESCE(SUM(input_tokens + output_tokens), 0) as total')
            ->value('total');

        if ($tenantId === null) {
            return (int) app(TenantContext::class)->withoutTenantScope($query);
        }

        return $query();
    }

    /**
     * @param  array<string, mixed>  $entry
     */
    public static function record(array $entry): void
    {
        if (! Schema::hasTable('ai_usage_logs')) {
            return;
        }

        $provider = (string) ($entry['provider'] ?? 'gemini');
        $inputTokens = max(0, (int) ($entry['input_tokens'] ?? 0));
        $outputTokens = max(0, (int) ($entry['output_tokens'] ?? 0));
        $totalTokens = $inputTokens + $outputTokens;
        $rate = self::COST_PER_1M_TOKENS[$provider] ?? 0.30;
        $cost = $entry['estimated_cost_usd'] ?? round(($totalTokens / 1_000_000) * $rate, 6);
        $status = substr((string) ($entry['status'] ?? 'ok'), 0, 24);
        $tenantId = isset($entry['tenant_id']) && $entry['tenant_id'] !== '' ? (string) $entry['tenant_id'] : null;
        $featureKey = substr((string) ($entry['feature'] ?? 'chat'), 0, 60);
        $creditsCharged = $status === 'ok' ? max(0, (int) ($entry['credits_charged'] ?? 0)) : 0;
        $preserveReservation = ! empty($entry['preserve_reservation']);

        // Promote or release an active reservation in-place (never hijack another request's row on 'blocked'
        // or when preserving the reservation across multi-provider failover attempts).
        $reservationId = null;
        if (! $preserveReservation && $status !== 'blocked' && $tenantId !== null) {
            if (! empty($entry['reservation_id'])) {
                $reservationId = (string) $entry['reservation_id'];
            } else {
                $routedRequest = self::currentRoutedRequest();
                if ($routedRequest !== null) {
                    $attr = $routedRequest->attributes->get(self::REQUEST_ATTR_RESERVATION);
                    if (is_array($attr) && ($attr['tenant_id'] ?? null) === $tenantId && ! empty($attr['id'])) {
                        $reservationId = (string) $attr['id'];
                        $routedRequest->attributes->remove(self::REQUEST_ATTR_RESERVATION);
                    }
                } else {
                    $queueKey = $tenantId.'|'.$featureKey;
                    if (! empty(self::$directReservations[$queueKey])) {
                        $reservationId = array_shift(self::$directReservations[$queueKey]);
                    }
                }
            }
        }

        try {
            if ($reservationId !== null) {
                $updated = DB::table('ai_usage_logs')
                    ->where('id', $reservationId)
                    ->where('status', 'reserved')
                    ->update([
                        'user_id' => $entry['user_id'] ?? null,
                        'feature' => $featureKey,
                        'provider' => substr($provider, 0, 30),
                        'model' => isset($entry['model']) ? substr((string) $entry['model'], 0, 100) : null,
                        'input_tokens' => $inputTokens,
                        'output_tokens' => $outputTokens,
                        'credits_charged' => $creditsCharged,
                        'estimated_cost_usd' => $cost,
                        'latency_ms' => max(0, (int) ($entry['latency_ms'] ?? 0)),
                        'status' => $status,
                        'error_code' => isset($entry['error_code']) ? substr((string) $entry['error_code'], 0, 80) : null,
                    ]);

                if ($updated > 0) {
                    return;
                }
            }

            DB::table('ai_usage_logs')->insert([
                'id' => (string) Str::uuid(),
                'tenant_id' => $tenantId,
                'user_id' => $entry['user_id'] ?? null,
                'feature' => $featureKey,
                'provider' => substr($provider, 0, 30),
                'model' => isset($entry['model']) ? substr((string) $entry['model'], 0, 100) : null,
                'input_tokens' => $inputTokens,
                'output_tokens' => $outputTokens,
                'credits_charged' => $creditsCharged,
                'estimated_cost_usd' => $cost,
                'latency_ms' => max(0, (int) ($entry['latency_ms'] ?? 0)),
                'status' => $status,
                'error_code' => isset($entry['error_code']) ? substr((string) $entry['error_code'], 0, 80) : null,
                'created_at' => now(),
            ]);
        } catch (\Throwable $e) {
            Log::warning('AiUsageMeter::record failed', ['feature' => $featureKey, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Tenant-scoped AI usage summary and recent activity log for `GET /api/v1/ai/usage`.
     *
     * @return array<string, mixed>
     */
    public static function tenantUsageHistory(string $tenantId, int $limit = 30): array
    {
        $clampedLimit = max(1, min(100, $limit));
        $allowance = self::monthlyAllowance($tenantId);
        $isUnlimited = $allowance < 0;
        $creditsRemaining = self::creditsRemaining($tenantId);
        $creditsUsed = self::creditsUsedThisMonth($tenantId);
        $tokensUsed = self::tokensUsedThisMonth($tenantId);
        $monthStart = now()->startOfMonth()->toDateTimeString();

        if (! Schema::hasTable('ai_usage_logs')) {
            return [
                'allowance' => $allowance,
                'unlimited' => $isUnlimited,
                'credits_used_this_month' => 0,
                'credits_remaining' => $creditsRemaining,
                'tokens_used_this_month' => 0,
                'resets_on' => now()->addMonth()->startOfMonth()->toDateString(),
                'by_feature' => [],
                'recent' => [],
            ];
        }

        $byFeature = DB::table('ai_usage_logs')
            ->where('tenant_id', $tenantId)
            ->where('created_at', '>=', $monthStart)
            ->whereNotIn('status', ['reserved', 'released'])
            ->groupBy('feature')
            ->selectRaw('feature, COUNT(*) as requests, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens, COALESCE(SUM(credits_charged), 0) as credits')
            ->orderByDesc('credits')
            ->get();

        $recent = DB::table('ai_usage_logs')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['reserved', 'released'])
            ->orderByDesc('created_at')
            ->limit($clampedLimit)
            ->get([
                'id',
                'feature',
                'provider',
                'model',
                'input_tokens',
                'output_tokens',
                'credits_charged',
                'latency_ms',
                'status',
                'error_code',
                'created_at',
            ]);

        return [
            'allowance' => $allowance,
            'unlimited' => $isUnlimited,
            'credits_used_this_month' => $creditsUsed,
            'credits_remaining' => $creditsRemaining,
            'tokens_used_this_month' => $tokensUsed,
            'resets_on' => now()->addMonth()->startOfMonth()->toDateString(),
            'by_feature' => $byFeature,
            'recent' => $recent,
        ];
    }

    /**
     * Platform-wide usage summary for Super Admin observability.
     *
     * @return array<string, mixed>
     */
    public static function platformSummary(int $days = 30): array
    {
        if (! Schema::hasTable('ai_usage_logs')) {
            return [
                'period_days' => $days,
                'total_requests' => 0,
                'total_tokens' => 0,
                'total_credits' => 0,
                'estimated_cost_usd' => 0.0,
                'by_feature' => [],
                'by_provider' => [],
                'by_tenant' => [],
            ];
        }

        $since = now()->subDays(max(1, min(365, $days)));

        return app(TenantContext::class)->withoutTenantScope(static function () use ($days, $since): array {
            $totals = DB::table('ai_usage_logs')
                ->where('created_at', '>=', $since)
                ->whereNotIn('status', ['reserved', 'released'])
                ->selectRaw('COUNT(*) as reqs, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens, COALESCE(SUM(credits_charged), 0) as credits, COALESCE(SUM(estimated_cost_usd), 0) as cost_usd')
                ->first();

            $byFeature = DB::table('ai_usage_logs')
                ->where('created_at', '>=', $since)
                ->whereNotIn('status', ['reserved', 'released'])
                ->groupBy('feature')
                ->selectRaw('feature, COUNT(*) as requests, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens, COALESCE(SUM(credits_charged), 0) as credits, COALESCE(SUM(estimated_cost_usd), 0) as cost_usd, AVG(latency_ms) as avg_latency_ms')
                ->orderByDesc('requests')
                ->get();

            $byProvider = DB::table('ai_usage_logs')
                ->where('created_at', '>=', $since)
                ->whereNotIn('status', ['reserved', 'released'])
                ->groupBy('provider')
                ->selectRaw('provider, COUNT(*) as requests, SUM(CASE WHEN status = \'error\' THEN 1 ELSE 0 END) as errors, COALESCE(SUM(estimated_cost_usd), 0) as cost_usd')
                ->get();

            $byTenant = DB::table('ai_usage_logs')
                ->leftJoin('tenants', 'tenants.id', '=', 'ai_usage_logs.tenant_id')
                ->where('ai_usage_logs.created_at', '>=', $since)
                ->whereNotIn('ai_usage_logs.status', ['reserved', 'released'])
                ->whereNotNull('ai_usage_logs.tenant_id')
                ->groupBy('ai_usage_logs.tenant_id', 'tenants.name')
                ->selectRaw('ai_usage_logs.tenant_id, COALESCE(tenants.name, \'Unknown\') as tenant_name, COUNT(*) as requests, COALESCE(SUM(ai_usage_logs.credits_charged), 0) as credits, COALESCE(SUM(ai_usage_logs.estimated_cost_usd), 0) as cost_usd')
                ->orderByDesc('credits')
                ->limit(25)
                ->get();

            return [
                'period_days' => $days,
                'total_requests' => (int) ($totals->reqs ?? 0),
                'total_tokens' => (int) ($totals->tokens ?? 0),
                'total_credits' => (int) ($totals->credits ?? 0),
                'estimated_cost_usd' => round((float) ($totals->cost_usd ?? 0), 4),
                'by_feature' => $byFeature,
                'by_provider' => $byProvider,
                'by_tenant' => $byTenant,
            ];
        });
    }

    private static function currentRoutedRequest(): ?Request
    {
        if (! app()->bound('request')) {
            return null;
        }
        $req = app('request');
        if (! $req instanceof Request || $req->route() === null) {
            return null;
        }

        return $req;
    }

    /**
     * Resolve monthly AI credit allowance via real Entitlements (`subscriptions`, `plan_features`,
     * `features`, `tenant_feature_overrides`, organization billing, or licensed mode).
     *
     * Rules:
     * 1. Platform-wide unlimited (`credits_per_store === -1`) -> returns `-1`.
     * 2. Explicit `tenant_feature_overrides` or active/trial/trialing own/org subscription -> returns `Entitlement::value`.
     * 3. Tenant (or paying parent org) has a subscription record that is expired/cancelled/suspended -> fails closed to `0`.
     * 4. Only falls back to platform `credits_per_store` when tenant has no subscription record yet (e.g. standalone seeded store).
     *
     * @param  array<string, mixed>  $cfg
     */
    private static function monthlyCreditAllowance(?string $tenantId, array $cfg): int
    {
        $default = array_key_exists('credits_per_store', $cfg) && is_numeric($cfg['credits_per_store'])
            ? (int) $cfg['credits_per_store']
            : 200;
        if (! $tenantId) {
            return $default;
        }

        if ($default < 0) {
            return -1;
        }

        try {
            if (Schema::hasTable('features') && Schema::hasTable('subscriptions') && Schema::hasTable('plan_features')) {
                $hasFeature = DB::table('features')->where('key', 'limit.ai_credits_per_month')->exists();
                if ($hasFeature) {
                    $entitlement = app(Entitlement::class);

                    if (config('deployment.mode', 'saas') === 'licensed') {
                        return $entitlement->value($tenantId, 'limit.ai_credits_per_month');
                    }

                    $hasOverride = Schema::hasTable('tenant_feature_overrides')
                        && app(TenantContext::class)->withoutTenantScope(
                            fn () => DB::table('tenant_feature_overrides as tfo')
                                ->join('features as f', 'f.id', '=', 'tfo.feature_id')
                                ->where('tfo.tenant_id', $tenantId)
                                ->where('f.key', 'limit.ai_credits_per_month')
                                ->exists()
                        );

                    if ($hasOverride) {
                        return $entitlement->value($tenantId, 'limit.ai_credits_per_month');
                    }

                    $context = $entitlement->billingContext($tenantId);
                    $orgId = ! empty($context['organization_id']) ? (string) $context['organization_id'] : null;

                    $ownActivePlan = $entitlement->activePlanId($tenantId);
                    $orgActivePlan = ($orgId !== null && $context['is_tenant_covered'])
                        ? $entitlement->activePlanId($orgId)
                        : null;

                    if ($ownActivePlan !== null || $orgActivePlan !== null) {
                        return $entitlement->value($tenantId, 'limit.ai_credits_per_month');
                    }

                    // Fail closed if tenant (or paying parent org) has a subscription record that is expired/cancelled/suspended
                    $planHolderIds = array_values(array_unique(array_filter([
                        $tenantId,
                        $context['effective_mode'] === 'organization_pays' ? $orgId : null,
                    ])));
                    $hasAnySubRecord = app(TenantContext::class)->withoutTenantScope(
                        fn () => DB::table('subscriptions')->whereIn('tenant_id', $planHolderIds)->exists()
                    );
                    if ($hasAnySubRecord) {
                        return 0;
                    }
                }
            }
        } catch (\Throwable $e) {
            Log::warning('AiUsageMeter::monthlyCreditAllowance failed', [
                'tenant_id' => $tenantId,
                'error' => $e->getMessage(),
            ]);
        }

        return $default;
    }
}
