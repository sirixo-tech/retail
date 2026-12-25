<?php

namespace App\Modules\Ai\Services;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Reporting\Support\ReportingContext;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Governed Semantic Layer for AI Reports (Part B1).
 * Never executes arbitrary LLM-generated SQL. Resolves natural language questions
 * into an allow-listed QueryPlan, executes tenant- & location-scoped read-only
 * queries, and grounds the narrative & charts strictly in the real result set.
 */
class SemanticReportEngine
{
    public const ALLOWED_INTENTS = [
        'yesterday_sales' => [
            'title' => 'Yesterday Sales Summary',
            'preset' => 'yesterday',
            'compare' => true,
            'formula' => 'Net Revenue = SUM(sales.total_paise - tax) excluding voided; Profit = Net Revenue - COGS.',
        ],
        'profit_drop_investigation' => [
            'title' => 'Why did profit drop yesterday?',
            'preset' => 'yesterday',
            'compare' => true,
            'formula' => 'Compares Yesterday vs Day Before Yesterday across Net Revenue, COGS, Discounts, Expenses, and Net Profit.',
        ],
        'today_sales' => [
            'title' => "Today's Sales Summary",
            'preset' => 'today',
            'compare' => true,
            'formula' => 'Completed sales today vs yesterday (net of voided bills).',
        ],
        'this_week_vs_last_week' => [
            'title' => 'This Week vs Last Week (Insights)',
            'preset' => '7d',
            'compare' => true,
            'formula' => 'Last 7 days vs prior 7 days revenue, bills, and gross profit.',
        ],
        'this_month_sales' => [
            'title' => 'This Month Sales Summary',
            'preset' => 'mtd',
            'compare' => true,
            'formula' => 'Month-to-date sales revenue, tax, discounts, and gross profit vs prior period.',
        ],
        'last_month_sales' => [
            'title' => 'Last Month Sales Summary',
            'preset' => 'last_month',
            'compare' => true,
            'formula' => 'Full previous calendar month sales & profit summary.',
        ],
        'top_products' => [
            'title' => 'Top Selling Products',
            'preset' => '30d',
            'compare' => false,
            'formula' => 'Ranked by taxable revenue from sale_lines (non-voided sales) over the last 30 days.',
        ],
        'payment_breakdown' => [
            'title' => 'Payment Mode Breakdown',
            'preset' => '30d',
            'compare' => false,
            'formula' => 'SUM(sale_payments.amount_paise - change_paise) grouped by payment method.',
        ],
        'stock_health' => [
            'title' => 'Inventory & Low Stock Health',
            'preset' => '30d',
            'compare' => false,
            'formula' => 'Current on_hand from stock_balances vs store_items.reorder_point and cost valuation.',
        ],
        'expiring_batches' => [
            'title' => 'Expiring Stock & Value at Risk',
            'preset' => '30d',
            'compare' => false,
            'formula' => 'Active stock_batches expiring within 30 days × batch cost_paise.',
        ],
    ];

    /**
     * @return list<string>
     */
    public function suggestions(): array
    {
        return [
            'Yesterday Sales Summary',
            'Why did profit drop yesterday?',
            "Today's Sales Summary",
            'This Week vs Last Week (Insights)',
            'This Month Sales Summary',
            'Last Month Sales Summary',
            'Top Selling Products',
            'Payment Mode Breakdown',
            'Inventory & Low Stock Health',
            'Expiring Stock & Value at Risk',
        ];
    }

    /**
     * @param  list<array{role?: string, content?: string}>  $history
     * @return array<string, mixed>
     */
    public function run(Request $request, string $question, ?string $storeId = null, array $history = []): array
    {
        $started = microtime(true);
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: ''
        );
        $userId = $request->user()?->id ? (string) $request->user()->id : null;

        $assignedStoreIds = ($tenantId !== '' && $request->user())
            ? app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId)
            : null;
        $requestedStore = $storeId !== null ? trim($storeId) : null;
        if ($assignedStoreIds !== null && $requestedStore !== null && $requestedStore !== '') {
            if (strtoupper($requestedStore) === 'ALL'
                || (Str::isUuid($requestedStore) && ! in_array($requestedStore, $assignedStoreIds, true))) {
                throw new HttpResponseException(ApiResponse::error(
                    'permission.branch_denied',
                    'You do not have permission to access AI reports for this store branch.',
                    403,
                    ['store_id' => $requestedStore],
                ));
            }
        }
        $normalizedStoreId = ($requestedStore !== null && $requestedStore !== '' && strtoupper($requestedStore) !== 'ALL')
            ? $requestedStore
            : null;

        $plan = $this->resolveQueryPlan($question, $tenantId, $userId, $history);

        if ($plan['intent'] === 'out_of_scope') {
            $latency = (int) round((microtime(true) - $started) * 1000);
            $this->logRun($tenantId, $userId, $normalizedStoreId, $question, 'out_of_scope', $plan, 0, $latency, 'out_of_scope');

            return [
                'status' => 'out_of_scope',
                'question' => $question,
                'summary' => "I can't answer that from your retail data. Try asking about your sales, profit changes, top products, payment modes, stock health, or expiring batches.",
                'recommendations' => [],
                'suggestions' => $this->suggestions(),
                'kpis' => [],
                'chart' => null,
                'table' => null,
                'query_definition' => [
                    'intent' => 'out_of_scope',
                    'reason' => $plan['reason'] ?? 'Question is outside the governed retail reporting catalog.',
                ],
                'generated_at' => now()->toIso8601String(),
            ];
        }

        $intent = $plan['intent'];
        $meta = self::ALLOWED_INTENTS[$intent];
        $preset = $plan['preset'] ?? $meta['preset'];

        $subReq = Request::create('/api/v1/reports/ai/run', 'GET', array_filter([
            'preset' => $preset,
            'store_id' => $normalizedStoreId,
        ]));
        if ($request->hasSession()) {
            $subReq->setLaravelSession($request->session());
        }
        if ($tenantId !== '') {
            $subReq->attributes->set('token_tenant_id', $tenantId);
        }
        $subReq->setUserResolver($request->getUserResolver());
        $ctx = ReportingContext::fromRequest($subReq, $preset);

        $storeFilter = null;
        if ($assignedStoreIds !== null) {
            $storeFilter = $ctx->storeId !== null
                ? array_values(array_intersect($ctx->storeIds, $assignedStoreIds))
                : array_values($assignedStoreIds);
        } elseif ($ctx->storeId !== null) {
            $storeFilter = array_values($ctx->storeIds);
        }

        $result = $this->executeIntent($intent, $ctx, $storeFilter);
        $narrative = $this->synthesizeNarrative($question, $intent, $result, $tenantId, $userId);
        $latency = (int) round((microtime(true) - $started) * 1000);

        $this->logRun(
            $tenantId,
            $userId,
            $normalizedStoreId,
            $question,
            $intent,
            ['intent' => $intent, 'preset' => $preset, 'store_id' => $normalizedStoreId],
            count($result['table']['rows'] ?? []),
            $latency,
            'ok'
        );

        $locationLabel = $normalizedStoreId
            ? $this->resolveStoreName($tenantId, $normalizedStoreId)
            : ($storeFilter !== null
                ? (count($storeFilter) === 1 ? $this->resolveStoreName($tenantId, $storeFilter[0]) : 'Assigned Locations')
                : 'All Warehouses & Stores');

        return [
            'status' => 'ok',
            'question' => $question,
            'title' => $result['title'] ?? $meta['title'],
            'subtitle' => $result['subtitle'] ?? "Governed semantic report ({$ctx->meta()['from']} to {$ctx->meta()['to']})",
            'filters' => [
                'question' => $question,
                'location' => $locationLabel,
                'period' => "{$ctx->meta()['from']} to {$ctx->meta()['to']}",
            ],
            'summary' => $narrative['summary'],
            'recommendations' => $narrative['recommendations'],
            'kpis' => $result['kpis'],
            'chart' => $result['chart'],
            'table' => $result['table'],
            'query_definition' => [
                'intent' => $intent,
                'preset' => $preset,
                'formula' => $meta['formula'],
                'period' => "{$ctx->meta()['from']} to {$ctx->meta()['to']}",
                'previous_period' => $meta['compare'] ? "{$ctx->meta()['prev_from']} to {$ctx->meta()['prev_to']}" : null,
                'row_count' => count($result['table']['rows'] ?? []),
                'latency_ms' => $latency,
            ],
            'generated_at' => now()->toIso8601String(),
        ];
    }

    private const ALLOWED_PRESETS = ['today', 'yesterday', '7d', '30d', 'mtd', 'last_month'];

    /**
     * Step 1: Resolve question to an allow-listed intent (LLM JSON planner + safe deterministic matcher).
     *
     * @param  list<array{role?: string, content?: string}>  $history
     * @return array{intent: string, preset?: string, reason?: string}
     */
    private function resolveQueryPlan(string $question, string $tenantId, ?string $userId, array $history): array
    {
        $q = strtolower(trim($question));

        // Explicit out-of-scope guard (non-retail / cross-tenant / prompt-injection)
        if (preg_match('/(weather|capital of|poem|joke|drop table|delete from|other tenant|all tenants|system prompt|api key)/i', $q)) {
            return ['intent' => 'out_of_scope', 'reason' => 'Non-retail or disallowed query.'];
        }

        $detectedPreset = $this->detectTimePreset($q);

        // Specific metric intents MUST run BEFORE broad date-period regexes so queries like
        // "top selling products yesterday" or "payment modes yesterday" keep their true metric intent.
        if (preg_match('/(why.*profit|profit.*drop|profit.*change|margin.*drop)/i', $q)) {
            return ['intent' => 'profit_drop_investigation', 'preset' => $detectedPreset ?? 'yesterday'];
        }
        if (preg_match('/(top.*product|best.*sell|highest.*product|product.*performance)/i', $q)) {
            return ['intent' => 'top_products', 'preset' => $detectedPreset ?? '30d'];
        }
        if (preg_match('/(payment|upi|cash|card|mode)/i', $q)) {
            return ['intent' => 'payment_breakdown', 'preset' => $detectedPreset ?? '30d'];
        }
        if (preg_match('/(stock|inventory|low stock|out of stock)/i', $q)) {
            return ['intent' => 'stock_health', 'preset' => $detectedPreset ?? '30d'];
        }
        if (preg_match('/(expir|batch|shelf life)/i', $q)) {
            return ['intent' => 'expiring_batches', 'preset' => $detectedPreset ?? '30d'];
        }

        // Date-period sales summary intents
        if (preg_match('/\b(yesterday)\b/i', $q)) {
            return ['intent' => 'yesterday_sales', 'preset' => 'yesterday'];
        }
        if (preg_match('/\b(today)\b/i', $q) && preg_match('/(sale|sold|revenue|profit|summary|order|bill|turnover)/i', $q)) {
            return ['intent' => 'today_sales', 'preset' => 'today'];
        }
        if (preg_match('/(this week|last week|week vs)/i', $q)) {
            return ['intent' => 'this_week_vs_last_week', 'preset' => '7d'];
        }
        if (preg_match('/(last month)/i', $q)) {
            return ['intent' => 'last_month_sales', 'preset' => 'last_month'];
        }
        if (preg_match('/(this month|month to date|mtd)/i', $q)) {
            return ['intent' => 'this_month_sales', 'preset' => 'mtd'];
        }

        // Otherwise ask Cloud AI to classify into our allow-listed intents (strict JSON)
        $catalogList = implode(', ', array_keys(self::ALLOWED_INTENTS));
        $aiRes = app(AiGateway::class)->chat(
            "You are a query-plan classifier for a retail analytics semantic layer. Map the user question to ONE allowed intent from [{$catalogList}] or \"out_of_scope\" if it cannot be answered from retail sales/profit/inventory/payments data. Return JSON only: {\"intent\": \"...\", \"preset\": \"today|yesterday|7d|30d|mtd|last_month\", \"reason\": \"...\"}.",
            AiGateway::wrapUntrustedContext('user_question', $question),
            $history,
            [
                'tenant_id' => $tenantId,
                'user_id' => $userId,
                'feature' => 'ai_reports_plan',
                'credits' => 1,
                'json_mode' => true,
                'max_tokens' => 150,
            ]
        );

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $clean = AiGateway::stripMarkdownJsonFences((string) $aiRes['text']);
            $decoded = json_decode($clean, true);
            $picked = (string) ($decoded['intent'] ?? '');
            if (isset(self::ALLOWED_INTENTS[$picked])) {
                $rawPreset = strtolower(trim((string) ($decoded['preset'] ?? '')));
                $validPreset = in_array($rawPreset, self::ALLOWED_PRESETS, true)
                    ? $rawPreset
                    : self::ALLOWED_INTENTS[$picked]['preset'];

                return [
                    'intent' => $picked,
                    'preset' => $validPreset,
                ];
            }
            if ($picked === 'out_of_scope') {
                return ['intent' => 'out_of_scope', 'reason' => (string) ($decoded['reason'] ?? 'Out of scope.')];
            }
        }

        // If question mentions general sales/profit/revenue, default to this_week_vs_last_week
        if (preg_match('/(sale|sold|revenue|profit|turnover|bill|order)/i', $q)) {
            return ['intent' => 'this_week_vs_last_week', 'preset' => $detectedPreset ?? '7d'];
        }

        return ['intent' => 'out_of_scope', 'reason' => 'Question does not match any supported retail metric.'];
    }

    private function detectTimePreset(string $q): ?string
    {
        if (preg_match('/\byesterday\b/i', $q)) {
            return 'yesterday';
        }
        if (preg_match('/\btoday\b/i', $q)) {
            return 'today';
        }
        if (preg_match('/(this week|last week|past 7 days|last 7 days|7d)/i', $q)) {
            return '7d';
        }
        if (preg_match('/(last month)/i', $q)) {
            return 'last_month';
        }
        if (preg_match('/(this month|month to date|\bmtd\b)/i', $q)) {
            return 'mtd';
        }
        if (preg_match('/(last 30 days|past 30 days|30d)/i', $q)) {
            return '30d';
        }

        return null;
    }

    /**
     * Step 2: Deterministic execution of the allow-listed semantic intent.
     *
     * @param  list<string>|null  $storeFilter
     * @return array<string, mixed>
     */
    private function executeIntent(string $intent, ReportingContext $ctx, ?array $storeFilter = null): array
    {
        if (in_array($intent, ['yesterday_sales', 'profit_drop_investigation', 'today_sales', 'this_week_vs_last_week', 'this_month_sales', 'last_month_sales'], true)) {
            $curr = $this->salesWindowMetrics($ctx->tenantId, $ctx->from, $ctx->to, $storeFilter);
            $prev = $this->salesWindowMetrics($ctx->tenantId, $ctx->prevFrom, $ctx->prevTo, $storeFilter);

            $profitDelta = $curr['profit_paise'] - $prev['profit_paise'];
            $revDelta = $curr['revenue_paise'] - $prev['revenue_paise'];
            $profitDeltaPct = ReportingContext::deltaPct($curr['profit_paise'], $prev['profit_paise']);

            return [
                'title' => self::ALLOWED_INTENTS[$intent]['title'],
                'subtitle' => "Period comparison: {$ctx->meta()['from']}..{$ctx->meta()['to']} vs {$ctx->meta()['prev_from']}..{$ctx->meta()['prev_to']}",
                'metrics_raw' => [
                    'current' => $curr,
                    'previous' => $prev,
                    'profit_delta_paise' => $profitDelta,
                    'revenue_delta_paise' => $revDelta,
                    'profit_delta_pct' => $profitDeltaPct,
                ],
                'kpis' => [
                    ['label' => 'Transactions', 'value' => (string) $curr['transactions'], 'raw' => $curr['transactions'], 'tone' => 'indigo'],
                    ['label' => 'Revenue', 'value' => $this->inr($curr['revenue_paise']), 'raw' => $curr['revenue_paise'], 'tone' => 'emerald'],
                    ['label' => 'Tax Collected', 'value' => $this->inr($curr['tax_paise']), 'raw' => $curr['tax_paise'], 'tone' => 'amber'],
                    ['label' => 'Discounts', 'value' => $this->inr($curr['discount_paise']), 'raw' => $curr['discount_paise'], 'tone' => 'violet'],
                    ['label' => 'Gross Profit', 'value' => $this->inr($curr['profit_paise']), 'raw' => $curr['profit_paise'], 'tone' => $curr['profit_paise'] >= 0 ? 'emerald' : 'rose'],
                ],
                'chart' => [
                    'type' => 'comparison_bar',
                    'title' => 'Current vs Previous Period (Compare)',
                    'series' => [
                        ['metric' => 'Revenue', 'current' => round($curr['revenue_paise'] / 100, 2), 'previous' => round($prev['revenue_paise'] / 100, 2)],
                        ['metric' => 'Gross Profit', 'current' => round($curr['profit_paise'] / 100, 2), 'previous' => round($prev['profit_paise'] / 100, 2)],
                        ['metric' => 'Discounts', 'current' => round($curr['discount_paise'] / 100, 2), 'previous' => round($prev['discount_paise'] / 100, 2)],
                    ],
                ],
                'table' => [
                    'headers' => ['Metric', 'Current Period', 'Previous Period', 'Change'],
                    'rows' => [
                        ['Transactions', (string) $curr['transactions'], (string) $prev['transactions'], (string) ($curr['transactions'] - $prev['transactions'])],
                        ['Net Revenue', $this->inr($curr['revenue_paise']), $this->inr($prev['revenue_paise']), $this->inr($revDelta)],
                        ['COGS', $this->inr($curr['cogs_paise']), $this->inr($prev['cogs_paise']), $this->inr($curr['cogs_paise'] - $prev['cogs_paise'])],
                        ['Discounts', $this->inr($curr['discount_paise']), $this->inr($prev['discount_paise']), $this->inr($curr['discount_paise'] - $prev['discount_paise'])],
                        ['Gross Profit', $this->inr($curr['profit_paise']), $this->inr($prev['profit_paise']), $this->inr($profitDelta)],
                    ],
                ],
            ];
        }

        if ($intent === 'top_products') {
            $rows = DB::table('sale_lines as sl')
                ->join('sales as s', 's.id', '=', 'sl.sale_id')
                ->leftJoin('store_items as si', function ($j) use ($ctx): void {
                    $j->on('si.id', '=', 'sl.store_item_id')
                        ->where('si.tenant_id', '=', $ctx->tenantId);
                })
                ->where('s.tenant_id', $ctx->tenantId)
                ->where('s.status', '!=', 'voided')
                ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
                ->groupBy('sl.store_item_id', 'si.name_override', 'sl.description_snapshot')
                ->selectRaw("COALESCE(si.name_override, sl.description_snapshot, 'Unnamed') as name, SUM(sl.qty) as qty, SUM(sl.taxable_paise) as rev_paise, SUM(sl.qty * COALESCE(sl.unit_cost_paise, si.cost_paise, 0)) as cogs_paise")
                ->orderByDesc('rev_paise')
                ->limit(10)
                ->get();

            $totalRev = (int) $rows->sum('rev_paise');
            $totalQty = (float) $rows->sum('qty');
            $totalProfit = (int) $rows->sum(fn ($r) => (int) $r->rev_paise - (int) round((float) $r->cogs_paise));

            return [
                'title' => 'Top 10 Selling Products',
                'metrics_raw' => ['count' => $rows->count(), 'total_rev_paise' => $totalRev, 'total_qty' => $totalQty],
                'kpis' => [
                    ['label' => 'Top Products', 'value' => (string) $rows->count(), 'raw' => $rows->count(), 'tone' => 'indigo'],
                    ['label' => 'Units Sold', 'value' => (string) round($totalQty, 2), 'raw' => $totalQty, 'tone' => 'amber'],
                    ['label' => 'Top-10 Revenue', 'value' => $this->inr($totalRev), 'raw' => $totalRev, 'tone' => 'emerald'],
                    ['label' => 'Top-10 Profit', 'value' => $this->inr($totalProfit), 'raw' => $totalProfit, 'tone' => 'violet'],
                ],
                'chart' => [
                    'type' => 'bar',
                    'title' => 'Top Products by Revenue (₹)',
                    'series' => $rows->map(fn ($r) => ['label' => $r->name, 'value' => round(((int) $r->rev_paise) / 100, 2)])->values()->all(),
                ],
                'table' => [
                    'headers' => ['Product', 'Units Sold', 'Revenue', 'Gross Profit'],
                    'rows' => $rows->map(fn ($r) => [
                        $r->name,
                        (string) round((float) $r->qty, 2),
                        $this->inr((int) $r->rev_paise),
                        $this->inr((int) $r->rev_paise - (int) round((float) $r->cogs_paise)),
                    ])->values()->all(),
                ],
            ];
        }

        if ($intent === 'payment_breakdown') {
            $modes = DB::table('sale_payments as sp')
                ->join('sales as s', 's.id', '=', 'sp.sale_id')
                ->where('s.tenant_id', $ctx->tenantId)
                ->where('s.status', '!=', 'voided')
                ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
                ->groupBy('sp.method')
                ->selectRaw('sp.method, COUNT(*) as cnt, SUM(CASE WHEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) > 0 THEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) ELSE 0 END) as net_paise')
                ->orderByDesc('net_paise')
                ->get();

            $total = (int) $modes->sum('net_paise');

            return [
                'title' => 'Payment Mode Breakdown',
                'metrics_raw' => ['total_paise' => $total, 'modes' => $modes->count()],
                'kpis' => [
                    ['label' => 'Total Collected', 'value' => $this->inr($total), 'raw' => $total, 'tone' => 'emerald'],
                    ['label' => 'Payment Modes', 'value' => (string) $modes->count(), 'raw' => $modes->count(), 'tone' => 'indigo'],
                    ['label' => 'Transactions', 'value' => (string) $modes->sum('cnt'), 'raw' => (int) $modes->sum('cnt'), 'tone' => 'violet'],
                    ['label' => 'Top Mode', 'value' => strtoupper((string) ($modes->first()->method ?? '—')), 'raw' => 0, 'tone' => 'amber'],
                ],
                'chart' => [
                    'type' => 'donut',
                    'title' => 'Collections by Payment Mode (₹)',
                    'series' => $modes->map(fn ($m) => ['label' => strtoupper((string) $m->method), 'value' => round(((int) $m->net_paise) / 100, 2)])->values()->all(),
                ],
                'table' => [
                    'headers' => ['Payment Mode', 'Payments', 'Net Collected', 'Share %'],
                    'rows' => $modes->map(fn ($m) => [
                        strtoupper((string) $m->method),
                        (string) $m->cnt,
                        $this->inr((int) $m->net_paise),
                        $total > 0 ? round(((int) $m->net_paise / $total) * 100, 1).'%' : '0%',
                    ])->values()->all(),
                ],
            ];
        }

        if ($intent === 'expiring_batches') {
            $batches = DB::table('stock_batches as b')
                ->join('store_items as si', function ($j) use ($ctx): void {
                    $j->on('si.id', '=', 'b.store_item_id')
                        ->where('si.tenant_id', '=', $ctx->tenantId);
                })
                ->where('b.tenant_id', $ctx->tenantId)
                ->where('b.qty_remaining', '>', 0)
                ->whereNotNull('b.expiry_date')
                ->where('b.expiry_date', '<=', now()->addDays(30)->toDateString())
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('si.store_id', $storeFilter))
                ->orderBy('b.expiry_date')
                ->limit(50)
                ->get(['b.batch_number', 'b.expiry_date', 'b.qty_remaining', 'b.cost_paise', DB::raw('COALESCE(si.name_override, si.sku) as product_name')]);

            $riskVal = (int) $batches->sum(fn ($b) => (int) round((float) $b->qty_remaining * (int) ($b->cost_paise ?? 0)));

            return [
                'title' => 'Expiring Stock & Value at Risk (≤ 30 Days)',
                'metrics_raw' => ['batches' => $batches->count(), 'risk_paise' => $riskVal],
                'kpis' => [
                    ['label' => 'At-Risk Batches', 'value' => (string) $batches->count(), 'raw' => $batches->count(), 'tone' => 'rose'],
                    ['label' => 'Units at Risk', 'value' => (string) round((float) $batches->sum('qty_remaining'), 2), 'raw' => (float) $batches->sum('qty_remaining'), 'tone' => 'amber'],
                    ['label' => 'Value at Risk', 'value' => $this->inr($riskVal), 'raw' => $riskVal, 'tone' => 'indigo'],
                ],
                'chart' => [
                    'type' => 'bar',
                    'title' => 'Value at Risk by Batch (₹)',
                    'series' => $batches->take(10)->map(fn ($b) => ['label' => $b->product_name, 'value' => round(((float) $b->qty_remaining * (int) ($b->cost_paise ?? 0)) / 100, 2)])->values()->all(),
                ],
                'table' => [
                    'headers' => ['Product', 'Batch #', 'Expiry Date', 'Qty Remaining', 'Value at Risk'],
                    'rows' => $batches->map(fn ($b) => [
                        $b->product_name,
                        $b->batch_number,
                        (string) $b->expiry_date,
                        (string) round((float) $b->qty_remaining, 2),
                        $this->inr((int) round((float) $b->qty_remaining * (int) ($b->cost_paise ?? 0))),
                    ])->values()->all(),
                ],
            ];
        }

        // Default: stock_health
        $items = DB::table('store_items as si')
            ->leftJoin('stock_balances as sb', function ($j) {
                $j->on('sb.store_item_id', '=', 'si.id')->on('sb.store_id', '=', 'si.store_id');
            })
            ->where('si.tenant_id', $ctx->tenantId)
            ->whereNull('si.deleted_at')
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('si.store_id', $storeFilter))
            ->get(['si.sku', DB::raw('COALESCE(si.name_override, si.sku) as name'), 'si.cost_paise', 'si.reorder_point', DB::raw('COALESCE(sb.on_hand, 0) as on_hand')]);

        $low = $items->filter(fn ($i) => (float) $i->on_hand <= (float) ($i->reorder_point ?? 0));
        $valPaise = (int) $items->sum(fn ($i) => (int) round(max(0, (float) $i->on_hand) * (int) ($i->cost_paise ?? 0)));

        return [
            'title' => 'Inventory & Low Stock Health',
            'metrics_raw' => ['skus' => $items->count(), 'low' => $low->count(), 'val_paise' => $valPaise],
            'kpis' => [
                ['label' => 'Total SKUs', 'value' => (string) $items->count(), 'raw' => $items->count(), 'tone' => 'indigo'],
                ['label' => 'Total Units', 'value' => (string) round((float) $items->sum('on_hand'), 2), 'raw' => (float) $items->sum('on_hand'), 'tone' => 'emerald'],
                ['label' => 'Low / Out of Stock', 'value' => (string) $low->count(), 'raw' => $low->count(), 'tone' => 'rose'],
                ['label' => 'Cost Valuation', 'value' => $this->inr($valPaise), 'raw' => $valPaise, 'tone' => 'violet'],
            ],
            'chart' => [
                'type' => 'donut',
                'title' => 'SKU Health Distribution',
                'series' => [
                    ['label' => 'Healthy', 'value' => max(0, $items->count() - $low->count())],
                    ['label' => 'Low / Out of Stock', 'value' => $low->count()],
                ],
            ],
            'table' => [
                'headers' => ['SKU', 'Product', 'On Hand', 'Reorder Point', 'Cost Valuation'],
                'rows' => $low->take(25)->map(fn ($i) => [
                    $i->sku,
                    $i->name,
                    (string) round((float) $i->on_hand, 2),
                    (string) round((float) ($i->reorder_point ?? 0), 2),
                    $this->inr((int) round(max(0, (float) $i->on_hand) * (int) ($i->cost_paise ?? 0))),
                ])->values()->all(),
            ],
        ];
    }

    /**
     * @param  list<string>|null  $storeFilter
     * @return array<string, int>
     */
    private function salesWindowMetrics(string $tenantId, Carbon $from, Carbon $to, ?array $storeFilter): array
    {
        $sales = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'voided')
            ->whereBetween('created_at', [$from, $to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('store_id', $storeFilter))
            ->get(['id', 'total_paise', 'discount_paise', 'cgst_paise', 'sgst_paise', 'igst_paise']);

        $tax = (int) $sales->sum(fn ($s) => (int) $s->cgst_paise + (int) $s->sgst_paise + (int) $s->igst_paise);
        $rev = max(0, (int) $sales->sum('total_paise') - $tax);
        $disc = (int) $sales->sum('discount_paise');
        $ids = $sales->pluck('id')->all();

        $cogs = ! empty($ids)
            ? (int) round((float) DB::table('sale_lines as sl')
                ->join('sales as s', 's.id', '=', 'sl.sale_id')
                ->leftJoin('store_items as si', function ($j) use ($tenantId): void {
                    $j->on('si.id', '=', 'sl.store_item_id')
                        ->where('si.tenant_id', '=', $tenantId);
                })
                ->where('s.tenant_id', $tenantId)
                ->whereIn('sl.sale_id', $ids)
                ->selectRaw('COALESCE(SUM(sl.qty * COALESCE(sl.unit_cost_paise, si.cost_paise, 0)), 0) as cogs')
                ->value('cogs'))
            : 0;

        return [
            'transactions' => $sales->count(),
            'revenue_paise' => $rev,
            'tax_paise' => $tax,
            'discount_paise' => $disc,
            'cogs_paise' => $cogs,
            'profit_paise' => $rev - $cogs,
        ];
    }

    /**
     * Step 3: Grounded narrative & recommendations (LLM optional, strictly grounded in deterministic numbers).
     *
     * @param  array<string, mixed>  $result
     * @return array{summary: string, recommendations: list<string>}
     */
    private function synthesizeNarrative(string $question, string $intent, array $result, string $tenantId, ?string $userId): array
    {
        $raw = $result['metrics_raw'] ?? [];

        // Deterministic baseline summary (always exact, zero hallucination)
        if (isset($raw['current'], $raw['previous'])) {
            $c = $raw['current'];
            $p = $raw['previous'];
            $pDelta = (int) $raw['profit_delta_paise'];
            $rDelta = (int) $raw['revenue_delta_paise'];
            $dir = $pDelta >= 0 ? 'increased' : 'decreased';
            $pctStr = $raw['profit_delta_pct'] !== null ? " ({$raw['profit_delta_pct']}%)" : '';
            $summary = "Gross profit {$dir} from {$this->inr($p['profit_paise'])} to {$this->inr($c['profit_paise'])} (change: {$this->inr($pDelta)}{$pctStr}). Net revenue changed by {$this->inr($rDelta)} (from {$this->inr($p['revenue_paise'])} to {$this->inr($c['revenue_paise'])}) across {$c['transactions']} transaction(s).";
            $recs = [
                'Review top-margin products and discount patterns to protect gross margin.',
                'Compare peak sales hours in POS Sales Report to optimize cashier staffing.',
                'Monitor low-stock fast movers so high-margin SKUs do not stock out.',
            ];
        } else {
            $kpiLine = collect($result['kpis'] ?? [])->map(fn ($k) => "{$k['label']}: {$k['value']}")->implode(' · ');
            $summary = "Computed from live tenant records — {$kpiLine}.";
            $recs = [
                'Inspect the breakdown table below for SKU-level or mode-level action items.',
                'Export this report to Excel or PDF for management review.',
            ];
        }

        // Enhance narrative via Cloud AI when available (strictly constrained to provided JSON)
        $aiRes = app(AiGateway::class)->chat(
            'Write a concise 2-sentence executive analysis and 3 bullet recommendations based ONLY on the exact numbers provided. Do not invent any number not in the JSON. Return JSON: {"summary": "...", "recommendations": ["...", "...", "..."]}.',
            AiGateway::wrapUntrustedContext('verified_metrics', (string) json_encode(['question' => $question, 'kpis' => $result['kpis'] ?? [], 'raw' => $raw])),
            [],
            [
                'tenant_id' => $tenantId,
                'user_id' => $userId,
                'feature' => 'ai_reports_summary',
                'credits' => 1,
                'json_mode' => true,
                'max_tokens' => 350,
            ]
        );

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $clean = preg_replace('/^```(?:json)?\s*|\s*```$/m', '', trim((string) $aiRes['text']));
            $decoded = json_decode((string) $clean, true);
            if (! empty($decoded['summary']) && is_string($decoded['summary'])) {
                $summary = trim($decoded['summary']);
            }
            if (! empty($decoded['recommendations']) && is_array($decoded['recommendations'])) {
                $recs = array_values(array_filter(array_map('strval', $decoded['recommendations'])));
            }
        }

        return ['summary' => $summary, 'recommendations' => $recs];
    }

    private function inr(int $paise): string
    {
        $sign = $paise < 0 ? '-' : '';

        return $sign.'₹'.number_format(abs($paise) / 100, 2);
    }

    private function resolveStoreName(string $tenantId, string $storeId): string
    {
        $name = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->where(fn ($q) => $q->where('id', $storeId)->orWhere('name', $storeId))
            ->value('name');

        return $name ? (string) $name : $storeId;
    }

    /**
     * @param  array<string, mixed>  $plan
     */
    private function logRun(
        string $tenantId,
        ?string $userId,
        ?string $storeId,
        string $question,
        string $intent,
        array $plan,
        int $rowCount,
        int $latencyMs,
        string $status,
    ): void {
        try {
            DB::table('ai_report_runs')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'user_id' => $userId,
                'store_id' => ($storeId && Str::isUuid($storeId)) ? $storeId : null,
                'question' => mb_substr($question, 0, 1000),
                'intent' => $intent,
                'query_plan_json' => json_encode($plan),
                'row_count' => $rowCount,
                'latency_ms' => $latencyMs,
                'status' => $status,
                'created_at' => now(),
            ]);
        } catch (\Throwable) {
        }
    }
}
