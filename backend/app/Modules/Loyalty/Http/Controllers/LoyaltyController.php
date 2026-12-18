<?php

declare(strict_types=1);

namespace App\Modules\Loyalty\Http\Controllers;

use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Dedicated Loyalty Program, Member Directory, Points Ledger, Manual Adjustment & Analytics Reports Controller.
 */
class LoyaltyController
{
    public function __construct(private LoyaltyProgramService $loyalty) {}

    /**
     * GET /api/v1/loyalty/overview
     * Accurate DB-aggregated KPIs across ALL customers (fixes the 100-customer silent truncation!).
     */
    public function overview(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $storeId = $request->query('store_id') ? (string) $request->query('store_id') : null;
        $program = $this->loyalty->programForTenant($tenantId, $storeId);
        $paisePerPoint = max(1, (int) ($program['redeemPaisePerPoint'] ?? 100));

        $totalCustomers = DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->count();

        $hasEnrolledCol = Schema::hasColumn('customers', 'loyalty_enrolled_at');
        $membersWithActivity = DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where(function ($q) use ($tenantId, $hasEnrolledCol): void {
                $q->where('loyalty_points', '>', 0);
                if ($hasEnrolledCol) {
                    $q->orWhereNotNull('loyalty_enrolled_at');
                }
                $q->orWhereExists(function ($sub) use ($tenantId): void {
                    $sub->selectRaw('1')
                        ->from('loyalty_entries')
                        ->whereColumn('loyalty_entries.customer_id', 'customers.id')
                        ->where('loyalty_entries.tenant_id', $tenantId);
                });
            })
            ->count();

        $outstandingPoints = (int) DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->sum('loyalty_points');

        $entrySums = DB::table('loyalty_entries')
            ->where('tenant_id', $tenantId)
            ->selectRaw('direction, COALESCE(SUM(points), 0) as total_points, COUNT(*) as tx_count')
            ->groupBy('direction')
            ->get()
            ->keyBy('direction');

        $adjustCreditTotal = (int) DB::table('loyalty_entries')
            ->where('tenant_id', $tenantId)
            ->where('direction', 'adjust')
            ->where('points', '>', 0)
            ->sum('points');
        $adjustDebitTotal = (int) abs((int) DB::table('loyalty_entries')
            ->where('tenant_id', $tenantId)
            ->where('direction', 'adjust')
            ->where('points', '<', 0)
            ->sum('points'));

        $earnedTotal = (int) ($entrySums['earn']->total_points ?? 0)
            + (int) ($entrySums['bonus']->total_points ?? 0)
            + (int) ($entrySums['adjust_credit']->total_points ?? 0)
            + $adjustCreditTotal;
        $redeemedTotal = (int) ($entrySums['redeem']->total_points ?? 0)
            + (int) abs((int) ($entrySums['adjust_debit']->total_points ?? 0))
            + $adjustDebitTotal;
        $expiredTotal = (int) ($entrySums['expire']->total_points ?? 0);
        $voidedTotal = (int) ($entrySums['void']->total_points ?? 0);
        $refundedTotal = (int) ($entrySums['refund']->total_points ?? 0);

        $redemptionRate = $earnedTotal > 0 ? round(($redeemedTotal / $earnedTotal) * 100, 1) : 0.0;

        return ApiResponse::ok([
            'entitled' => $this->loyalty->isEntitled($tenantId),
            'tiers_enabled' => false,
            'tiers' => [],
            'program' => $program,
            'kpis' => [
                'total_customers' => $totalCustomers,
                'enrolled_members' => $membersWithActivity,
                'outstanding_points' => $outstandingPoints,
                'liability_paise' => $outstandingPoints * $paisePerPoint,
                'total_points_earned' => $earnedTotal,
                'total_points_redeemed' => $redeemedTotal,
                'total_points_expired' => $expiredTotal,
                'total_points_voided' => $voidedTotal,
                'total_points_refunded' => $refundedTotal,
                'redemption_rate_pct' => $redemptionRate,
                'redeem_paise_per_point' => $paisePerPoint,
            ],
            'tier_distribution' => [],
        ]);
    }

    /**
     * GET /api/v1/loyalty/members?q=&tier=&sort=&page=&per_page=
     */
    public function members(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $program = $this->loyalty->programForTenant($tenantId);
        $paisePerPoint = max(1, (int) ($program['redeemPaisePerPoint'] ?? 100));

        $q = trim((string) $request->query('q', ''));
        $sort = (string) $request->query('sort', 'points_desc');
        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(100, max(10, (int) $request->query('per_page', 25)));

        $custQuery = DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at');

        if ($q !== '') {
            $needle = '%'.strtolower($q).'%';
            $custQuery->where(function ($sub) use ($needle): void {
                $sub->whereRaw('LOWER(name) LIKE ?', [$needle])
                    ->orWhereRaw('LOWER(COALESCE(phone_e164, \'\')) LIKE ?', [$needle])
                    ->orWhereRaw('LOWER(COALESCE(email, \'\')) LIKE ?', [$needle]);
            });
        }

        $selectCols = ['id', 'name', 'phone_e164', 'email', 'loyalty_points', 'created_at'];
        if (Schema::hasColumn('customers', 'loyalty_enrolled_at')) {
            $selectCols[] = 'loyalty_enrolled_at';
        }
        $customers = $custQuery->get($selectCols);

        $entryStats = DB::table('loyalty_entries')
            ->where('tenant_id', $tenantId)
            ->selectRaw("customer_id,
                COALESCE(SUM(CASE WHEN direction IN ('earn','bonus') THEN points ELSE 0 END), 0) as lifetime_earned,
                COALESCE(SUM(CASE WHEN direction = 'redeem' THEN points ELSE 0 END), 0) as lifetime_redeemed,
                COUNT(*) as tx_count,
                MAX(created_at) as last_activity_at")
            ->groupBy('customer_id')
            ->get()
            ->keyBy('customer_id');

        $rows = [];
        foreach ($customers as $c) {
            $st = $entryStats->get($c->id);
            $lifetimeEarned = max((int) $c->loyalty_points, (int) ($st->lifetime_earned ?? 0));

            $rows[] = [
                'id' => (string) $c->id,
                'name' => (string) ($c->name ?: 'Customer'),
                'phone' => $c->phone_e164 ? (string) $c->phone_e164 : null,
                'email' => $c->email ? (string) $c->email : null,
                'loyalty_points' => (int) ($c->loyalty_points ?? 0),
                'cash_value_paise' => (int) ($c->loyalty_points ?? 0) * $paisePerPoint,
                'lifetime_earned' => $lifetimeEarned,
                'lifetime_redeemed' => (int) ($st->lifetime_redeemed ?? 0),
                'transactions_count' => (int) ($st->tx_count ?? 0),
                'tier_key' => null,
                'tier_name' => null,
                'tier_multiplier' => 1.0,
                'enrolled' => ! empty($c->loyalty_enrolled_at),
                'loyalty_enrolled_at' => $c->loyalty_enrolled_at ?? null,
                'last_activity_at' => $st?->last_activity_at ? (string) $st->last_activity_at : null,
                'joined_at' => (string) $c->created_at,
            ];
        }

        usort($rows, function ($a, $b) use ($sort) {
            return match ($sort) {
                'lifetime_desc' => $b['lifetime_earned'] <=> $a['lifetime_earned'],
                'redeemed_desc' => $b['lifetime_redeemed'] <=> $a['lifetime_redeemed'],
                'recent' => strcmp((string) ($b['last_activity_at'] ?? ''), (string) ($a['last_activity_at'] ?? '')),
                'name_asc' => strcasecmp($a['name'], $b['name']),
                default => $b['loyalty_points'] <=> $a['loyalty_points'],
            };
        });

        $total = count($rows);
        $offset = ($page - 1) * $perPage;
        $paged = array_slice($rows, $offset, $perPage);

        return ApiResponse::ok([
            'items' => $paged,
            'meta' => [
                'total' => $total,
                'page' => $page,
                'per_page' => $perPage,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
        ]);
    }

    /**
     * GET /api/v1/loyalty/ledger?from=&to=&direction=&customer_id=&page=&per_page=
     */
    public function ledger(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $direction = strtolower(trim((string) $request->query('direction', 'all')));
        $customerId = trim((string) $request->query('customer_id', ''));
        try {
            $from = $request->query('from') ? Carbon::parse((string) $request->query('from'))->startOfDay() : null;
            $to = $request->query('to') ? Carbon::parse((string) $request->query('to'))->endOfDay() : null;
        } catch (\Throwable) {
            return ApiResponse::error('validation.invalid_date', 'Invalid from or to date value.', 422);
        }
        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(100, max(10, (int) $request->query('per_page', 30)));

        $query = DB::table('loyalty_entries as le')
            ->join('customers as c', 'c.id', '=', 'le.customer_id')
            ->where('le.tenant_id', $tenantId);

        if ($direction !== '' && $direction !== 'all') {
            $query->where('le.direction', $direction);
        }
        if ($customerId !== '' && Str::isUuid($customerId)) {
            $query->where('le.customer_id', $customerId);
        }
        if ($from) {
            $query->where('le.created_at', '>=', $from);
        }
        if ($to) {
            $query->where('le.created_at', '<=', $to);
        }

        $total = (clone $query)->count();
        $rows = $query
            ->orderByDesc('le.created_at')
            ->offset(($page - 1) * $perPage)
            ->limit($perPage)
            ->get([
                'le.id',
                'le.customer_id',
                'c.name as customer_name',
                'c.phone_e164 as customer_phone',
                'le.sale_id',
                'le.direction',
                'le.points',
                'le.note',
                'le.channel',
                'le.expires_at',
                'le.created_at',
            ]);

        return ApiResponse::ok([
            'items' => $rows,
            'meta' => [
                'total' => $total,
                'page' => $page,
                'per_page' => $perPage,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
        ]);
    }

    /**
     * POST /api/v1/loyalty/adjust
     * RBAC-gated manual credit / deduct / bonus points with mandatory reason & audit trail.
     */
    public function adjust(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'customer_id' => ['required', 'uuid'],
            'action' => ['required', 'in:credit,deduct,bonus'],
            'points' => ['required', 'integer', 'min:1', 'max:1000000'],
            'reason' => ['required', 'string', 'min:3', 'max:240'],
        ]);

        $program = $this->loyalty->programForTenant($tenantId);
        $dir = match ($data['action']) {
            'bonus' => 'bonus',
            'deduct' => 'adjust_debit',
            default => 'adjust_credit',
        };

        try {
            $newBalance = $this->loyalty->creditPoints(
                $tenantId,
                (string) $data['customer_id'],
                (int) $data['points'],
                $dir,
                null,
                trim((string) $data['reason']),
                $request->user()?->id ? (string) $request->user()->id : null,
                'manual',
                $program,
            );
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'loyalty.short') {
                return ApiResponse::error('loyalty.short', 'Cannot deduct more points than the customer currently holds.', 422);
            }

            return ApiResponse::error('resource.not_found', 'Customer not found.', 404);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'loyalty.manual_adjustment', (string) $data['customer_id'], [
            'action' => $data['action'],
            'points' => (int) $data['points'],
            'reason' => trim((string) $data['reason']),
            'new_balance' => $newBalance,
        ]);

        return ApiResponse::ok([
            'customer_id' => $data['customer_id'],
            'action' => $data['action'],
            'points' => (int) $data['points'],
            'new_balance' => $newBalance,
        ]);
    }

    /**
     * PUT /api/v1/loyalty/program
     * Save unified loyalty program rules to the default (or selected) store's settings.
     */
    public function updateProgram(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'enabled' => ['required', 'boolean'],
            'posEnabled' => ['required', 'boolean'],
            'onlineEnabled' => ['required', 'boolean'],
            'programName' => ['nullable', 'string', 'max:80'],
            'earnRupeesPerPoint' => ['required', 'integer', 'min:1', 'max:100000'],
            'minOrderToEarnRupees' => ['required', 'integer', 'min:0', 'max:1000000'],
            'redeemPaisePerPoint' => ['required', 'integer', 'min:1', 'max:100000'],
            'minRedeemPoints' => ['required', 'integer', 'min:1', 'max:100000'],
            'maxRedeemPercent' => ['required', 'integer', 'min:1', 'max:100'],
            'maxRedeemRupeesCap' => ['required', 'integer', 'min:0', 'max:1000000'],
            'excludeDiscountedItems' => ['required', 'boolean'],
            'welcomeBonusPoints' => ['required', 'integer', 'min:0', 'max:50000'],
            'firstOrderBonusPoints' => ['required', 'integer', 'min:0', 'max:50000'],
            'expiryMonths' => ['required', 'integer', 'min:0', 'max:120'],
            'tiersEnabled' => ['sometimes', 'nullable', 'boolean'],
            'tiers' => ['sometimes', 'nullable', 'array', 'max:6'],
            'tiers.*.key' => ['nullable', 'string', 'max:32'],
            'tiers.*.name' => ['sometimes', 'nullable', 'string', 'max:40'],
            'tiers.*.minLifetimePoints' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:10000000'],
            'tiers.*.multiplier' => ['sometimes', 'nullable', 'numeric', 'min:1', 'max:10'],
        ]);

        $storesQuery = Store::query()->where('tenant_id', $tenantId);
        if (! empty($data['store_id'])) {
            $storesQuery->where('id', $data['store_id']);
        }
        $stores = $storesQuery->get();
        if ($stores->isEmpty()) {
            return ApiResponse::error('resource.not_found', 'No store found for this tenant.', 404);
        }

        $programPayload = [
            'enabled' => (bool) $data['enabled'],
            'posEnabled' => (bool) $data['posEnabled'],
            'onlineEnabled' => (bool) $data['onlineEnabled'],
            'programName' => trim((string) ($data['programName'] ?? 'Store Rewards')) ?: 'Store Rewards',
            'earnRupeesPerPoint' => (int) $data['earnRupeesPerPoint'],
            'minOrderToEarnRupees' => (int) $data['minOrderToEarnRupees'],
            'redeemPaisePerPoint' => (int) $data['redeemPaisePerPoint'],
            'minRedeemPoints' => (int) $data['minRedeemPoints'],
            'maxRedeemPercent' => (int) $data['maxRedeemPercent'],
            'maxRedeemRupeesCap' => (int) $data['maxRedeemRupeesCap'],
            'excludeDiscountedItems' => (bool) $data['excludeDiscountedItems'],
            'welcomeBonusPoints' => (int) $data['welcomeBonusPoints'],
            'firstOrderBonusPoints' => (int) $data['firstOrderBonusPoints'],
            'expiryMonths' => (int) $data['expiryMonths'],
            'tiersEnabled' => false,
            'tiers' => [],
        ];

        // Persist across all tenant retail stores so POS & Online Store stay 100% consistent
        foreach ($stores as $store) {
            $settings = is_array($store->settings) ? $store->settings : [];
            $settings['online_store']['loyalty'] = $programPayload;
            $store->settings = $settings;
            $store->save();
        }

        AuditLog::write($tenantId, $request->user()?->id, 'loyalty.program_updated', null, [
            'enabled' => $programPayload['enabled'],
            'earnRupeesPerPoint' => $programPayload['earnRupeesPerPoint'],
            'redeemPaisePerPoint' => $programPayload['redeemPaisePerPoint'],
        ]);

        return ApiResponse::ok(['program' => $programPayload]);
    }

    /**
     * GET /api/v1/loyalty/reports?from=&to=&store_id=
     * Rich embedded Loyalty Analytics Reports (Trend series, Tier Breakdown, Channel Split, Repeat-Purchase Lift, Top Members).
     */
    public function reports(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        try {
            $from = $request->query('from')
                ? Carbon::parse((string) $request->query('from'))->startOfDay()
                : now()->subDays(29)->startOfDay();
            $to = $request->query('to')
                ? Carbon::parse((string) $request->query('to'))->endOfDay()
                : now()->endOfDay();
        } catch (\Throwable) {
            return ApiResponse::error('validation.invalid_date', 'Invalid from or to date value.', 422);
        }
        if ($from->gt($to)) {
            return ApiResponse::error('validation.invalid_date', 'The from date must be on or before the to date.', 422);
        }
        if ($from->diffInDays($to) > 3660) {
            $from = $to->copy()->subYears(10)->startOfDay();
        }

        $program = $this->loyalty->programForTenant($tenantId, $request->query('store_id') ? (string) $request->query('store_id') : null);
        $paisePerPoint = max(1, (int) ($program['redeemPaisePerPoint'] ?? 100));

        $entries = DB::table('loyalty_entries')
            ->where('tenant_id', $tenantId)
            ->whereBetween('created_at', [$from, $to])
            ->get(['customer_id', 'direction', 'points', 'channel', 'sale_id', 'created_at']);

        // Build daily trend buckets
        $daysDiff = max(1, min(366, (int) $from->diffInDays($to) + 1));
        $useMonthly = $daysDiff > 90;
        $buckets = [];
        $cursor = $from->copy();
        while ($cursor->lte($to)) {
            $key = $useMonthly ? $cursor->format('Y-m') : $cursor->format('Y-m-d');
            if (! isset($buckets[$key])) {
                $buckets[$key] = [
                    'period' => $useMonthly ? $cursor->format('M Y') : $cursor->format('d M'),
                    'issued' => 0,
                    'redeemed' => 0,
                    'expired' => 0,
                    'net_change' => 0,
                ];
            }
            $cursor = $useMonthly ? $cursor->addMonthNoOverflow() : $cursor->addDay();
        }

        $periodIssued = 0;
        $periodRedeemed = 0;
        $periodBonus = 0;
        $periodExpired = 0;
        $periodVoided = 0;
        $channelSplit = ['pos' => ['issued' => 0, 'redeemed' => 0], 'online' => ['issued' => 0, 'redeemed' => 0], 'manual' => ['issued' => 0, 'redeemed' => 0]];

        foreach ($entries as $e) {
            $ts = Carbon::parse((string) $e->created_at);
            $key = $useMonthly ? $ts->format('Y-m') : $ts->format('Y-m-d');
            $pts = (int) $e->points;
            $dir = (string) $e->direction;
            $ch = strtolower((string) ($e->channel ?? ''));
            if ($ch === '') {
                $ch = in_array($dir, ['bonus', 'adjust', 'adjust_credit', 'adjust_debit'], true) ? 'manual' : 'pos';
            }
            if (! isset($channelSplit[$ch])) {
                $ch = $ch === 'system' ? 'manual' : 'pos';
            }

            if (in_array($dir, ['earn', 'bonus', 'adjust_credit'], true) || ($dir === 'adjust' && $pts > 0)) {
                $absPts = abs($pts);
                $periodIssued += $absPts;
                if ($dir === 'bonus' || $dir === 'adjust_credit' || $dir === 'adjust') {
                    $periodBonus += $absPts;
                }
                $channelSplit[$ch]['issued'] += $absPts;
                if (isset($buckets[$key])) {
                    $buckets[$key]['issued'] += $absPts;
                    $buckets[$key]['net_change'] += $absPts;
                }
            } elseif (in_array($dir, ['redeem', 'adjust_debit'], true) || ($dir === 'adjust' && $pts < 0)) {
                $absPts = abs($pts);
                $periodRedeemed += $absPts;
                $channelSplit[$ch]['redeemed'] += $absPts;
                if (isset($buckets[$key])) {
                    $buckets[$key]['redeemed'] += $absPts;
                    $buckets[$key]['net_change'] -= $absPts;
                }
            } elseif ($dir === 'expire') {
                $periodExpired += abs($pts);
                if (isset($buckets[$key])) {
                    $buckets[$key]['expired'] += abs($pts);
                    $buckets[$key]['net_change'] -= abs($pts);
                }
            } elseif ($dir === 'void') {
                $periodVoided += abs($pts);
            }
        }

        // Repeat-Purchase ROI: Compare sales revenue & AOV of Loyalty Members vs Non-Members
        $memberIds = DB::table('loyalty_entries')
            ->where('tenant_id', $tenantId)
            ->distinct()
            ->pluck('customer_id')
            ->all();

        $memberSales = $memberIds === []
            ? (object) ['cnt' => 0, 'rev' => 0]
            : DB::table('sales')
                ->where('tenant_id', $tenantId)
                ->where('status', '!=', 'voided')
                ->whereBetween('created_at', [$from, $to])
                ->whereIn('customer_id', $memberIds)
                ->selectRaw('COUNT(*) as cnt, COALESCE(SUM(total_paise), 0) as rev')
                ->first();

        $nonMemberSales = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'voided')
            ->whereBetween('created_at', [$from, $to])
            ->where(function ($q) use ($memberIds): void {
                $q->whereNull('customer_id');
                if ($memberIds !== []) {
                    $q->orWhereNotIn('customer_id', $memberIds);
                }
            })
            ->selectRaw('COUNT(*) as cnt, COALESCE(SUM(total_paise), 0) as rev')
            ->first();

        $memberAovPaise = (int) $memberSales->cnt > 0 ? intdiv((int) $memberSales->rev, (int) $memberSales->cnt) : 0;
        $nonMemberAovPaise = (int) $nonMemberSales->cnt > 0 ? intdiv((int) $nonMemberSales->rev, (int) $nonMemberSales->cnt) : 0;

        // Top 15 Loyalty Shoppers
        $topMembers = DB::table('customers as c')
            ->leftJoin('loyalty_entries as le', function ($join) use ($tenantId): void {
                $join->on('le.customer_id', '=', 'c.id')->where('le.tenant_id', '=', $tenantId);
            })
            ->where('c.tenant_id', $tenantId)
            ->whereNull('c.deleted_at')
            ->groupBy('c.id', 'c.name', 'c.phone_e164', 'c.loyalty_points')
            ->selectRaw("c.id, c.name, c.phone_e164, c.loyalty_points,
                COALESCE(SUM(CASE WHEN le.direction IN ('earn','bonus','adjust_credit') OR (le.direction = 'adjust' AND le.points > 0) THEN ABS(le.points) ELSE 0 END), 0) as lifetime_earned,
                COALESCE(SUM(CASE WHEN le.direction IN ('redeem','adjust_debit') OR (le.direction = 'adjust' AND le.points < 0) THEN ABS(le.points) ELSE 0 END), 0) as lifetime_redeemed")
            ->havingRaw('c.loyalty_points > 0 OR COUNT(le.id) > 0')
            ->orderByDesc('c.loyalty_points')
            ->limit(15)
            ->get()
            ->map(function ($row) use ($paisePerPoint) {
                $lt = max((int) $row->loyalty_points, (int) $row->lifetime_earned);

                return [
                    'id' => (string) $row->id,
                    'name' => (string) ($row->name ?: 'Customer'),
                    'phone' => $row->phone_e164 ? (string) $row->phone_e164 : null,
                    'balance' => (int) $row->loyalty_points,
                    'cash_value_paise' => (int) $row->loyalty_points * $paisePerPoint,
                    'lifetime_earned' => $lt,
                    'lifetime_redeemed' => (int) $row->lifetime_redeemed,
                    'tier_key' => null,
                    'tier_name' => null,
                ];
            })
            ->values();

        $outstandingPoints = (int) DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->sum('loyalty_points');

        return ApiResponse::ok([
            'range' => ['from' => $from->toDateString(), 'to' => $to->toDateString()],
            'summary' => [
                'points_issued' => $periodIssued,
                'bonus_points_issued' => $periodBonus,
                'points_redeemed' => $periodRedeemed,
                'discount_given_paise' => $periodRedeemed * $paisePerPoint,
                'points_expired' => $periodExpired,
                'points_voided' => $periodVoided,
                'outstanding_points' => $outstandingPoints,
                'outstanding_liability_paise' => $outstandingPoints * $paisePerPoint,
                'redemption_rate_pct' => $periodIssued > 0 ? round(($periodRedeemed / $periodIssued) * 100, 1) : 0.0,
                'member_orders_count' => (int) $memberSales->cnt,
                'member_revenue_paise' => (int) $memberSales->rev,
                'member_aov_paise' => $memberAovPaise,
                'non_member_aov_paise' => $nonMemberAovPaise,
                'aov_lift_pct' => $nonMemberAovPaise > 0
                    ? round((($memberAovPaise - $nonMemberAovPaise) / $nonMemberAovPaise) * 100, 1)
                    : 0.0,
            ],
            'trend' => array_values($buckets),
            'channel_split' => [
                ['channel' => 'POS Counter', 'key' => 'pos', 'issued' => $channelSplit['pos']['issued'], 'redeemed' => $channelSplit['pos']['redeemed']],
                ['channel' => 'Online Store', 'key' => 'online', 'issued' => $channelSplit['online']['issued'], 'redeemed' => $channelSplit['online']['redeemed']],
                ['channel' => 'Manual / Bonus', 'key' => 'manual', 'issued' => $channelSplit['manual']['issued'], 'redeemed' => $channelSplit['manual']['redeemed']],
            ],
            'top_members' => $topMembers,
        ]);
    }
}
