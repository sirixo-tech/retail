<?php

namespace App\Modules\Ai\Services;

use App\Modules\Plans\Support\Entitlement;
use App\Support\BusinessModules;
use Illuminate\Support\Facades\DB;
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
     * Check whether a tenant is allowed to run an AI feature (master switch, module flag, daily & monthly quota).
     *
     * @return array{allowed: bool, code?: string, message?: string, credits_left?: int}
     */
    public static function checkTenantQuota(?string $tenantId, string $feature = 'ai_assistant', int $creditsRequired = 1): array
    {
        $cfg = AiConfigStore::get();
        if (empty($cfg['ai_enabled'])) {
            return ['allowed' => false, 'code' => 'ai.disabled', 'message' => 'AI features are currently disabled by platform administrator.'];
        }

        if ($tenantId === null || $tenantId === '') {
            return ['allowed' => true, 'credits_left' => (int) ($cfg['credits_per_store'] ?? 200)];
        }

        // Enforce tenant business module enablement when configured
        try {
            $moduleKey = $feature === 'ai_reports' ? 'reports' : 'ai_assistant';
            if (method_exists(BusinessModules::class, 'isEnabledForTenant')) {
                if (! BusinessModules::isEnabledForTenant($tenantId, $moduleKey)) {
                    return [
                        'allowed' => false,
                        'code' => 'module.disabled',
                        'message' => 'AI Assistant module is disabled for this business.',
                    ];
                }
            }
        } catch (\Throwable) {
        }

        $dailyLimit = max(10, (int) ($cfg['per_tenant_daily_limit'] ?? 500));
        $monthlyCredits = self::monthlyCreditAllowance($tenantId, $cfg);

        if (! Schema::hasTable('ai_usage_logs')) {
            return ['allowed' => true, 'credits_left' => $monthlyCredits];
        }

        $todayCalls = DB::table('ai_usage_logs')
            ->where('tenant_id', $tenantId)
            ->where('created_at', '>=', now()->startOfDay())
            ->where('status', 'ok')
            ->count();

        if ($todayCalls >= $dailyLimit) {
            return [
                'allowed' => false,
                'code' => 'ai.daily_limit_exceeded',
                'message' => "Daily AI request limit ({$dailyLimit}) reached for today.",
                'credits_left' => 0,
            ];
        }

        $monthlyTokenBudget = (int) ($cfg['monthly_token_budget'] ?? 0);
        if ($monthlyTokenBudget > 0) {
            $usedTokens = self::tokensUsedThisMonth($tenantId);
            if ($usedTokens >= $monthlyTokenBudget) {
                return [
                    'allowed' => false,
                    'code' => 'ai.token_budget_exceeded',
                    'message' => 'Monthly AI token budget has been reached.',
                    'credits_left' => 0,
                ];
            }
        }

        $usedCredits = (int) DB::table('ai_usage_logs')
            ->where('tenant_id', $tenantId)
            ->where('created_at', '>=', now()->startOfMonth())
            ->where('status', 'ok')
            ->sum('credits_charged');

        if ($monthlyCredits < 0) {
            return ['allowed' => true, 'credits_left' => 999999];
        }

        $left = max(0, $monthlyCredits - $usedCredits);
        if ($creditsRequired > 0 && $left < $creditsRequired) {
            return [
                'allowed' => false,
                'code' => 'ai.credits_exhausted',
                'message' => 'Monthly AI credits exhausted. Upgrade plan or increase store credit allowance.',
                'credits_left' => 0,
            ];
        }

        return ['allowed' => true, 'credits_left' => $left];
    }

    public static function creditsRemaining(?string $tenantId): int
    {
        $cfg = AiConfigStore::get();
        $allowance = self::monthlyCreditAllowance($tenantId, $cfg);
        if (! $tenantId || ! Schema::hasTable('ai_usage_logs')) {
            return $allowance;
        }

        $used = (int) DB::table('ai_usage_logs')
            ->where('tenant_id', $tenantId)
            ->where('created_at', '>=', now()->startOfMonth())
            ->where('status', 'ok')
            ->sum('credits_charged');

        return max(0, $allowance - $used);
    }

    public static function tokensUsedThisMonth(?string $tenantId = null): int
    {
        if (! Schema::hasTable('ai_usage_logs')) {
            return 0;
        }

        return (int) DB::table('ai_usage_logs')
            ->when($tenantId, fn ($q) => $q->where('tenant_id', $tenantId))
            ->where('created_at', '>=', now()->startOfMonth())
            ->selectRaw('COALESCE(SUM(input_tokens + output_tokens), 0) as total')
            ->value('total');
    }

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

        try {
            DB::table('ai_usage_logs')->insert([
                'id' => (string) Str::uuid(),
                'tenant_id' => $entry['tenant_id'] ?? null,
                'user_id' => $entry['user_id'] ?? null,
                'feature' => substr((string) ($entry['feature'] ?? 'chat'), 0, 60),
                'provider' => substr($provider, 0, 30),
                'model' => isset($entry['model']) ? substr((string) $entry['model'], 0, 100) : null,
                'input_tokens' => $inputTokens,
                'output_tokens' => $outputTokens,
                'credits_charged' => max(0, (int) ($entry['credits_charged'] ?? 0)),
                'estimated_cost_usd' => $cost,
                'latency_ms' => max(0, (int) ($entry['latency_ms'] ?? 0)),
                'status' => substr((string) ($entry['status'] ?? 'ok'), 0, 24),
                'error_code' => isset($entry['error_code']) ? substr((string) $entry['error_code'], 0, 80) : null,
                'created_at' => now(),
            ]);
        } catch (\Throwable) {
        }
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
        $totals = DB::table('ai_usage_logs')
            ->where('created_at', '>=', $since)
            ->selectRaw('COUNT(*) as reqs, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens, COALESCE(SUM(credits_charged), 0) as credits, COALESCE(SUM(estimated_cost_usd), 0) as cost_usd')
            ->first();

        $byFeature = DB::table('ai_usage_logs')
            ->where('created_at', '>=', $since)
            ->groupBy('feature')
            ->selectRaw('feature, COUNT(*) as requests, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens, COALESCE(SUM(credits_charged), 0) as credits, COALESCE(SUM(estimated_cost_usd), 0) as cost_usd, AVG(latency_ms) as avg_latency_ms')
            ->orderByDesc('requests')
            ->get();

        $byProvider = DB::table('ai_usage_logs')
            ->where('created_at', '>=', $since)
            ->groupBy('provider')
            ->selectRaw('provider, COUNT(*) as requests, SUM(CASE WHEN status = \'error\' THEN 1 ELSE 0 END) as errors, COALESCE(SUM(estimated_cost_usd), 0) as cost_usd')
            ->get();

        $byTenant = DB::table('ai_usage_logs')
            ->leftJoin('tenants', 'tenants.id', '=', 'ai_usage_logs.tenant_id')
            ->where('ai_usage_logs.created_at', '>=', $since)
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
    }

    /**
     * Resolve monthly AI credit allowance via real Entitlements (`subscriptions`, `plan_features`,
     * `features`, `tenant_feature_overrides`, organization billing, or licensed mode).
     *
     * @param  array<string, mixed>  $cfg
     */
    private static function monthlyCreditAllowance(?string $tenantId, array $cfg): int
    {
        $default = max(10, (int) ($cfg['credits_per_store'] ?? 200));
        if (! $tenantId) {
            return $default;
        }

        try {
            if (Schema::hasTable('features') && Schema::hasTable('subscriptions') && Schema::hasTable('plan_features')) {
                $hasFeature = DB::table('features')->where('key', 'limit.ai_credits_per_month')->exists();
                $hasSub = DB::table('subscriptions')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('status', ['active', 'trialing'])
                    ->exists();
                $hasOverride = Schema::hasTable('tenant_feature_overrides')
                    && DB::table('tenant_feature_overrides as tfo')
                        ->join('features as f', 'f.id', '=', 'tfo.feature_id')
                        ->where('tfo.tenant_id', $tenantId)
                        ->where('f.key', 'limit.ai_credits_per_month')
                        ->exists();

                if ($hasFeature && ($hasSub || $hasOverride || config('deployment.mode', 'saas') === 'licensed')) {
                    return app(Entitlement::class)->value($tenantId, 'limit.ai_credits_per_month');
                }
            }
        } catch (\Throwable) {
        }

        return $default;
    }
}
