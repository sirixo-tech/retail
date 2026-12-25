<?php

declare(strict_types=1);

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Plans\Models\Subscription;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\Tenancy\OrganizationScope;
use App\Support\Tenancy\TenantScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * 6-Tab Cross-Store Organization Retail Analytics Suite (RLS-safe via OrganizationScope::run).
 *
 * Sections:
 *  - overview     : Executive KPIs + previous-period growth + daily revenue/orders trend + top store share
 *  - stores       : Side-by-side Member Store Leaderboard & Comparison
 *  - locations    : Area / Complex / Floor performance rollup
 *  - channels     : POS vs Online Store channel split + payment method breakdown + daily channel trend
 *  - catalog      : Cross-store Top Products + Category Revenue Mix + Price-Lock governance compliance
 *  - tax-billing  : Cross-store GST (CGST/SGST/IGST/Cess) summary + Member Billing & Coverage reconciliation
 */
class OrganizationReportController
{
    /** @var list<string> */
    private const EXCLUDED_SALE_STATUSES = ['voided', 'void', 'cancelled', 'failed', 'draft', 'abandoned'];

    public function show(Request $request, string $section): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $validSections = ['overview', 'stores', 'locations', 'channels', 'catalog', 'tax-billing'];
        if (! in_array($section, $validSections, true)) {
            return ApiResponse::error('resource.not_found', 'Unknown organization report section.', 404);
        }

        $to = $request->query('to')
            ? Carbon::parse((string) $request->query('to'))->endOfDay()
            : now()->endOfDay();
        $from = $request->query('from')
            ? Carbon::parse((string) $request->query('from'))->startOfDay()
            : $to->copy()->subDays(29)->startOfDay();
        if ($from->gt($to)) {
            [$from, $to] = [$to->copy()->startOfDay(), $from->copy()->endOfDay()];
        }

        $locationFilter = trim((string) $request->query('location_id', ''));
        $memberFilter = trim((string) $request->query('member_tenant_id', ''));

        $daysSpan = max(1, (int) $from->diffInDays($to) + 1);
        $prevTo = $from->copy()->subSecond();
        $prevFrom = $prevTo->copy()->subDays($daysSpan - 1)->startOfDay();

        return OrganizationScope::run($org, function (array $allMemberIds) use (
            $org,
            $section,
            $from,
            $to,
            $prevFrom,
            $prevTo,
            $locationFilter,
            $memberFilter
        ) {
            $orgSettings = is_array($org->settings) ? $org->settings : [];
            $placements = is_array($orgSettings['member_placements'] ?? null) ? $orgSettings['member_placements'] : [];

            $locations = DB::table('organization_locations')
                ->where('tenant_id', $org->id)
                ->orderBy('sort_order')
                ->orderBy('name')
                ->get(['id', 'parent_id', 'name', 'type']);
            $locById = $locations->keyBy('id');

            $members = ! empty($allMemberIds)
                ? Tenant::query()->whereIn('id', $allMemberIds)->orderBy('name')->get()
                : collect();

            $storesByTenant = ! empty($allMemberIds)
                ? Store::withoutGlobalScope(TenantScope::class)
                    ->whereIn('tenant_id', $allMemberIds)
                    ->whereNull('deleted_at')
                    ->get()
                    ->groupBy('tenant_id')
                : collect();

            // Resolve each member's top-level area label & location_id
            $memberAreaInfo = [];
            foreach ($members as $m) {
                $pl = is_array($placements[$m->id] ?? null) ? $placements[$m->id] : [];
                $locId = trim((string) ($pl['location_id'] ?? ''));
                $areaName = '';
                $rootLocId = '';

                if ($locId !== '' && $locById->has($locId)) {
                    $node = $locById->get($locId);
                    $areaName = (string) $node->name;
                    // Walk up to top-level ancestor for area grouping
                    $cursor = $node;
                    $guard = 0;
                    while ($cursor && $cursor->parent_id && $locById->has($cursor->parent_id) && $guard < 10) {
                        $cursor = $locById->get($cursor->parent_id);
                        $guard++;
                    }
                    $rootLocId = (string) ($cursor?->id ?? $locId);
                    $areaName = (string) ($cursor?->name ?? $areaName);
                } else {
                    $defStore = $storesByTenant->get($m->id, collect())->firstWhere('is_default', true)
                        ?? $storesByTenant->get($m->id, collect())->first();
                    $areaName = trim((string) (($pl['venue_area'] ?? '') ?: ($pl['block'] ?? '') ?: ($defStore?->city ?? ''))) ?: 'Unplaced';
                    $matched = $locations->first(fn ($l) => strcasecmp((string) $l->name, $areaName) === 0);
                    $rootLocId = $matched ? (string) $matched->id : '';
                }

                $memberAreaInfo[$m->id] = [
                    'location_id' => $locId ?: $rootLocId,
                    'root_location_id' => $rootLocId,
                    'area_name' => $areaName,
                ];
            }

            // Apply location & member filters
            $filteredMembers = $members->filter(function (Tenant $m) use ($locationFilter, $memberFilter, $memberAreaInfo) {
                if ($memberFilter !== '' && $m->id !== $memberFilter) {
                    return false;
                }
                if ($locationFilter !== '') {
                    $info = $memberAreaInfo[$m->id] ?? [];
                    if (($info['location_id'] ?? '') !== $locationFilter && ($info['root_location_id'] ?? '') !== $locationFilter) {
                        return false;
                    }
                }

                return true;
            })->values();

            $scopeMemberIds = $filteredMembers->pluck('id')->all();

            $meta = [
                'section' => $section,
                'from' => $from->toDateString(),
                'to' => $to->toDateString(),
                'filters' => [
                    'location_id' => $locationFilter ?: null,
                    'member_tenant_id' => $memberFilter ?: null,
                    'locations' => $locations->map(fn ($l) => [
                        'id' => (string) $l->id,
                        'name' => (string) $l->name,
                        'type' => (string) $l->type,
                        'parent_id' => $l->parent_id ? (string) $l->parent_id : null,
                    ])->values(),
                    'members' => $members->map(fn (Tenant $m) => [
                        'id' => (string) $m->id,
                        'name' => (string) $m->name,
                        'slug' => (string) $m->slug,
                    ])->values(),
                ],
            ];

            $payload = match ($section) {
                'overview' => $this->buildOverview($scopeMemberIds, $filteredMembers, $memberAreaInfo, $from, $to, $prevFrom, $prevTo),
                'stores' => $this->buildStoresLeaderboard($scopeMemberIds, $filteredMembers, $storesByTenant, $memberAreaInfo, $from, $to, $prevFrom, $prevTo),
                'locations' => $this->buildLocationsRollup($scopeMemberIds, $filteredMembers, $memberAreaInfo, $from, $to),
                'channels' => $this->buildChannels($scopeMemberIds, $from, $to),
                'catalog' => $this->buildCatalog($scopeMemberIds, $filteredMembers, $storesByTenant, $from, $to),
                'tax-billing' => $this->buildTaxAndBilling($org, $scopeMemberIds, $filteredMembers, $from, $to),
            };

            return ApiResponse::ok(array_merge($meta, $payload));
        });
    }

    /**
     * @param  list<string>  $memberIds
     * @param  Collection<int, Tenant>  $members
     * @param  array<string, array<string, string>>  $memberAreaInfo
     * @return array<string, mixed>
     */
    private function buildOverview(array $memberIds, $members, array $memberAreaInfo, Carbon $from, Carbon $to, Carbon $prevFrom, Carbon $prevTo): array
    {
        if (empty($memberIds)) {
            return [
                'kpis' => $this->emptyOverviewKpis($members->count()),
                'daily_trend' => [],
                'store_share' => [],
                'area_share' => [],
            ];
        }

        $sales = DB::table('sales')
            ->whereIn('tenant_id', $memberIds)
            ->whereBetween('created_at', [$from, $to])
            ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
            ->get(['id', 'tenant_id', 'order_id', 'subtotal_paise', 'discount_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'total_paise', 'created_at']);

        $prevAgg = DB::table('sales')
            ->whereIn('tenant_id', $memberIds)
            ->whereBetween('created_at', [$prevFrom, $prevTo])
            ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
            ->selectRaw('count(*) as orders_count, coalesce(sum(total_paise), 0) as revenue_paise')
            ->first();

        $totalOrders = $sales->count();
        $grossRevenue = (int) $sales->sum('total_paise');
        $totalDiscount = (int) $sales->sum('discount_paise');
        $totalTax = (int) $sales->sum(fn ($s) => (int) $s->cgst_paise + (int) $s->sgst_paise + (int) $s->igst_paise + (int) $s->cess_paise);
        $netRevenue = max(0, $grossRevenue - $totalTax);
        $aov = $totalOrders > 0 ? (int) round($grossRevenue / $totalOrders) : 0;
        $activeTransacting = $sales->pluck('tenant_id')->unique()->count();
        $customersCount = DB::table('customers')->whereIn('tenant_id', $memberIds)->count();

        $prevRevenue = (int) ($prevAgg->revenue_paise ?? 0);
        $prevOrders = (int) ($prevAgg->orders_count ?? 0);
        $revenueGrowthPct = $prevRevenue > 0 ? round((($grossRevenue - $prevRevenue) / $prevRevenue) * 100, 1) : ($grossRevenue > 0 ? 100.0 : 0.0);
        $ordersGrowthPct = $prevOrders > 0 ? round((($totalOrders - $prevOrders) / $prevOrders) * 100, 1) : ($totalOrders > 0 ? 100.0 : 0.0);

        // Daily series (zero-filled across date range)
        $byDate = [];
        $cursor = $from->copy()->startOfDay();
        $endDay = $to->copy()->startOfDay();
        while ($cursor->lte($endDay)) {
            $k = $cursor->toDateString();
            $byDate[$k] = ['date' => $k, 'revenue_paise' => 0, 'orders' => 0, 'pos_paise' => 0, 'online_paise' => 0];
            $cursor->addDay();
        }
        foreach ($sales as $s) {
            $d = substr((string) $s->created_at, 0, 10);
            if (isset($byDate[$d])) {
                $byDate[$d]['revenue_paise'] += (int) $s->total_paise;
                $byDate[$d]['orders']++;
                if ($s->order_id) {
                    $byDate[$d]['online_paise'] += (int) $s->total_paise;
                } else {
                    $byDate[$d]['pos_paise'] += (int) $s->total_paise;
                }
            }
        }

        // Revenue share by store & area
        $byMember = $sales->groupBy('tenant_id');
        $storeShare = $members->map(function (Tenant $m) use ($byMember) {
            $rows = $byMember->get($m->id, collect());

            return [
                'tenant_id' => (string) $m->id,
                'name' => (string) $m->name,
                'revenue_paise' => (int) $rows->sum('total_paise'),
                'orders' => $rows->count(),
            ];
        })->sortByDesc('revenue_paise')->values();

        $areaTotals = [];
        foreach ($storeShare as $row) {
            $area = $memberAreaInfo[$row['tenant_id']]['area_name'] ?? 'Unplaced';
            if (! isset($areaTotals[$area])) {
                $areaTotals[$area] = ['area' => $area, 'revenue_paise' => 0, 'orders' => 0];
            }
            $areaTotals[$area]['revenue_paise'] += $row['revenue_paise'];
            $areaTotals[$area]['orders'] += $row['orders'];
        }
        usort($areaTotals, fn ($a, $b) => $b['revenue_paise'] <=> $a['revenue_paise']);

        return [
            'kpis' => [
                'gross_revenue_paise' => $grossRevenue,
                'net_revenue_paise' => $netRevenue,
                'total_tax_paise' => $totalTax,
                'total_discount_paise' => $totalDiscount,
                'total_orders' => $totalOrders,
                'aov_paise' => $aov,
                'active_stores' => $activeTransacting,
                'total_stores' => $members->count(),
                'customers_count' => $customersCount,
                'revenue_growth_pct' => $revenueGrowthPct,
                'orders_growth_pct' => $ordersGrowthPct,
            ],
            'daily_trend' => array_values($byDate),
            'store_share' => $storeShare->all(),
            'area_share' => array_values($areaTotals),
        ];
    }

    /**
     * @param  list<string>  $memberIds
     * @param  Collection<int, Tenant>  $members
     * @param  Collection<string, Collection<int, Store>>  $storesByTenant
     * @param  array<string, array<string, string>>  $memberAreaInfo
     * @return array<string, mixed>
     */
    private function buildStoresLeaderboard(array $memberIds, $members, $storesByTenant, array $memberAreaInfo, Carbon $from, Carbon $to, Carbon $prevFrom, Carbon $prevTo): array
    {
        $curr = ! empty($memberIds)
            ? DB::table('sales')
                ->whereIn('tenant_id', $memberIds)
                ->whereBetween('created_at', [$from, $to])
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->selectRaw('tenant_id, count(*) as orders_count, coalesce(sum(total_paise), 0) as revenue_paise, sum(case when order_id is null then 1 else 0 end) as pos_orders, sum(case when order_id is not null then 1 else 0 end) as online_orders, coalesce(sum(case when order_id is null then total_paise else 0 end), 0) as pos_revenue_paise, coalesce(sum(case when order_id is not null then total_paise else 0 end), 0) as online_revenue_paise')
                ->groupBy('tenant_id')
                ->get()
                ->keyBy('tenant_id')
            : collect();

        $prev = ! empty($memberIds)
            ? DB::table('sales')
                ->whereIn('tenant_id', $memberIds)
                ->whereBetween('created_at', [$prevFrom, $prevTo])
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->selectRaw('tenant_id, coalesce(sum(total_paise), 0) as revenue_paise')
                ->groupBy('tenant_id')
                ->pluck('revenue_paise', 'tenant_id')
            : collect();

        $itemsCount = ! empty($memberIds)
            ? DB::table('store_items as si')
                ->join('stores as s', 's.id', '=', 'si.store_id')
                ->whereIn('s.tenant_id', $memberIds)
                ->whereNull('si.deleted_at')
                ->selectRaw('s.tenant_id, count(*) as active_skus')
                ->groupBy('s.tenant_id')
                ->pluck('active_skus', 'tenant_id')
            : collect();

        $rows = $members->map(function (Tenant $m) use ($curr, $prev, $itemsCount, $storesByTenant, $memberAreaInfo) {
            $c = $curr->get($m->id);
            $rev = (int) ($c->revenue_paise ?? 0);
            $orders = (int) ($c->orders_count ?? 0);
            $prevRev = (int) ($prev[$m->id] ?? 0);
            $growth = $prevRev > 0 ? round((($rev - $prevRev) / $prevRev) * 100, 1) : ($rev > 0 ? 100.0 : 0.0);

            return [
                'tenant_id' => (string) $m->id,
                'name' => (string) $m->name,
                'slug' => (string) $m->slug,
                'status' => (string) $m->status,
                'area' => $memberAreaInfo[$m->id]['area_name'] ?? 'Unplaced',
                'branches_count' => $storesByTenant->get($m->id, collect())->count(),
                'active_skus' => (int) ($itemsCount[$m->id] ?? 0),
                'orders' => $orders,
                'pos_orders' => (int) ($c->pos_orders ?? 0),
                'online_orders' => (int) ($c->online_orders ?? 0),
                'revenue_paise' => $rev,
                'pos_revenue_paise' => (int) ($c->pos_revenue_paise ?? 0),
                'online_revenue_paise' => (int) ($c->online_revenue_paise ?? 0),
                'aov_paise' => $orders > 0 ? (int) round($rev / $orders) : 0,
                'growth_pct' => $growth,
            ];
        })->sortByDesc('revenue_paise')->values();

        return [
            'leaderboard' => $rows->all(),
            'top_stores' => $rows->take(10)->all(),
        ];
    }

    /**
     * @param  list<string>  $memberIds
     * @param  Collection<int, Tenant>  $members
     * @param  array<string, array<string, string>>  $memberAreaInfo
     * @return array<string, mixed>
     */
    private function buildLocationsRollup(array $memberIds, $members, array $memberAreaInfo, Carbon $from, Carbon $to): array
    {
        $salesByMember = ! empty($memberIds)
            ? DB::table('sales')
                ->whereIn('tenant_id', $memberIds)
                ->whereBetween('created_at', [$from, $to])
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->selectRaw('tenant_id, count(*) as orders_count, coalesce(sum(total_paise), 0) as revenue_paise')
                ->groupBy('tenant_id')
                ->get()
                ->keyBy('tenant_id')
            : collect();

        $groups = [];
        foreach ($members as $m) {
            $area = $memberAreaInfo[$m->id]['area_name'] ?? 'Unplaced';
            $locId = $memberAreaInfo[$m->id]['root_location_id'] ?? '';
            if (! isset($groups[$area])) {
                $groups[$area] = [
                    'location_id' => $locId ?: null,
                    'area' => $area,
                    'stores_count' => 0,
                    'active_stores' => 0,
                    'orders' => 0,
                    'revenue_paise' => 0,
                    'store_names' => [],
                ];
            }
            $s = $salesByMember->get($m->id);
            $rev = (int) ($s->revenue_paise ?? 0);
            $ord = (int) ($s->orders_count ?? 0);
            $groups[$area]['stores_count']++;
            if ($ord > 0) {
                $groups[$area]['active_stores']++;
            }
            $groups[$area]['orders'] += $ord;
            $groups[$area]['revenue_paise'] += $rev;
            $groups[$area]['store_names'][] = (string) $m->name;
        }

        $totalRev = array_sum(array_column($groups, 'revenue_paise'));
        $rows = array_values(array_map(function (array $g) use ($totalRev) {
            $g['aov_paise'] = $g['orders'] > 0 ? (int) round($g['revenue_paise'] / $g['orders']) : 0;
            $g['revenue_share_pct'] = $totalRev > 0 ? round(($g['revenue_paise'] / $totalRev) * 100, 1) : 0.0;

            return $g;
        }, $groups));
        usort($rows, fn ($a, $b) => $b['revenue_paise'] <=> $a['revenue_paise']);

        return [
            'areas' => $rows,
            'total_revenue_paise' => $totalRev,
        ];
    }

    /**
     * @param  list<string>  $memberIds
     * @return array<string, mixed>
     */
    private function buildChannels(array $memberIds, Carbon $from, Carbon $to): array
    {
        if (empty($memberIds)) {
            return ['channels' => [], 'payment_methods' => [], 'daily_channels' => []];
        }

        $sales = DB::table('sales')
            ->whereIn('tenant_id', $memberIds)
            ->whereBetween('created_at', [$from, $to])
            ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
            ->get(['id', 'order_id', 'total_paise', 'created_at']);

        $posOrders = 0;
        $posRev = 0;
        $onlineOrders = 0;
        $onlineRev = 0;
        $daily = [];
        $cursor = $from->copy()->startOfDay();
        while ($cursor->lte($to->copy()->startOfDay())) {
            $k = $cursor->toDateString();
            $daily[$k] = ['date' => $k, 'pos_paise' => 0, 'online_paise' => 0, 'pos_orders' => 0, 'online_orders' => 0];
            $cursor->addDay();
        }

        foreach ($sales as $s) {
            $d = substr((string) $s->created_at, 0, 10);
            if ($s->order_id) {
                $onlineOrders++;
                $onlineRev += (int) $s->total_paise;
                if (isset($daily[$d])) {
                    $daily[$d]['online_paise'] += (int) $s->total_paise;
                    $daily[$d]['online_orders']++;
                }
            } else {
                $posOrders++;
                $posRev += (int) $s->total_paise;
                if (isset($daily[$d])) {
                    $daily[$d]['pos_paise'] += (int) $s->total_paise;
                    $daily[$d]['pos_orders']++;
                }
            }
        }

        $paymentRows = $sales->isNotEmpty()
            ? DB::table('sale_payments as sp')
                ->join('sales as s', 's.id', '=', 'sp.sale_id')
                ->whereIn('s.tenant_id', $memberIds)
                ->whereBetween('s.created_at', [$from, $to])
                ->whereNotIn('s.status', self::EXCLUDED_SALE_STATUSES)
                ->selectRaw('sp.method, count(*) as tx_count, coalesce(sum(sp.amount_paise - coalesce(sp.change_paise, 0)), 0) as collected_paise')
                ->groupBy('sp.method')
                ->orderByDesc('collected_paise')
                ->get()
                ->map(fn ($r) => [
                    'method' => strtoupper((string) $r->method),
                    'transactions' => (int) $r->tx_count,
                    'amount_paise' => (int) $r->collected_paise,
                ])->values()->all()
            : [];

        return [
            'channels' => [
                ['channel' => 'POS Counter', 'key' => 'pos', 'orders' => $posOrders, 'revenue_paise' => $posRev],
                ['channel' => 'Online Store', 'key' => 'online', 'orders' => $onlineOrders, 'revenue_paise' => $onlineRev],
            ],
            'payment_methods' => $paymentRows,
            'daily_channels' => array_values($daily),
        ];
    }

    /**
     * @param  list<string>  $memberIds
     * @param  Collection<int, Tenant>  $members
     * @param  Collection<string, Collection<int, Store>>  $storesByTenant
     * @return array<string, mixed>
     */
    private function buildCatalog(array $memberIds, $members, $storesByTenant, Carbon $from, Carbon $to): array
    {
        if (empty($memberIds)) {
            return ['top_products' => [], 'category_mix' => [], 'price_lock_summary' => []];
        }

        $topProducts = DB::table('sale_lines as sl')
            ->join('sales as s', 's.id', '=', 'sl.sale_id')
            ->join('tenants as t', 't.id', '=', 's.tenant_id')
            ->leftJoin('store_items as si', 'si.id', '=', 'sl.store_item_id')
            ->whereIn('s.tenant_id', $memberIds)
            ->whereBetween('s.created_at', [$from, $to])
            ->whereNotIn('s.status', self::EXCLUDED_SALE_STATUSES)
            ->selectRaw('sl.store_item_id, max(sl.description_snapshot) as product_name, max(si.sku) as sku, s.tenant_id, max(t.name) as store_name, sum(sl.qty) as qty_sold, coalesce(sum(sl.line_total_paise), 0) as revenue_paise')
            ->groupBy('sl.store_item_id', 's.tenant_id')
            ->orderByDesc('revenue_paise')
            ->limit(25)
            ->get()
            ->map(fn ($r) => [
                'store_item_id' => (string) $r->store_item_id,
                'product_name' => (string) $r->product_name,
                'sku' => (string) ($r->sku ?? ''),
                'tenant_id' => (string) $r->tenant_id,
                'store_name' => (string) $r->store_name,
                'qty_sold' => round((float) $r->qty_sold, 2),
                'revenue_paise' => (int) $r->revenue_paise,
            ])->values()->all();

        $categoryMix = DB::table('sale_lines as sl')
            ->join('sales as s', 's.id', '=', 'sl.sale_id')
            ->leftJoin('store_items as si', 'si.id', '=', 'sl.store_item_id')
            ->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id')
            ->whereIn('s.tenant_id', $memberIds)
            ->whereBetween('s.created_at', [$from, $to])
            ->whereNotIn('s.status', self::EXCLUDED_SALE_STATUSES)
            ->selectRaw("coalesce(tc.name, 'Uncategorized') as category_name, sum(sl.qty) as qty_sold, coalesce(sum(sl.line_total_paise), 0) as revenue_paise")
            ->groupBy(DB::raw("coalesce(tc.name, 'Uncategorized')"))
            ->orderByDesc('revenue_paise')
            ->limit(12)
            ->get()
            ->map(fn ($r) => [
                'category' => (string) $r->category_name,
                'qty_sold' => round((float) $r->qty_sold, 2),
                'revenue_paise' => (int) $r->revenue_paise,
            ])->values()->all();

        $priceLocks = $members->map(function (Tenant $m) use ($storesByTenant) {
            $mtSettings = is_array($m->settings) ? $m->settings : [];
            $gov = is_array($mtSettings['org_governance'] ?? null) ? $mtSettings['org_governance'] : [];
            $locks = is_array($gov['price_locks'] ?? null) ? $gov['price_locks'] : [];
            $branchIds = $storesByTenant->get($m->id, collect())->pluck('id')->all();
            $totalSkus = ! empty($branchIds)
                ? DB::table('store_items')->whereIn('store_id', $branchIds)->whereNull('deleted_at')->count()
                : 0;

            return [
                'tenant_id' => (string) $m->id,
                'store_name' => (string) $m->name,
                'total_skus' => $totalSkus,
                'locked_categories' => count((array) ($locks['category_ids'] ?? [])),
                'locked_items' => count((array) ($locks['item_ids'] ?? [])),
                'allow_all_permissions' => (bool) ($gov['allow_all_permissions'] ?? true),
            ];
        })->values()->all();

        return [
            'top_products' => $topProducts,
            'category_mix' => $categoryMix,
            'price_lock_summary' => $priceLocks,
        ];
    }

    /**
     * @param  list<string>  $memberIds
     * @param  Collection<int, Tenant>  $members
     * @return array<string, mixed>
     */
    private function buildTaxAndBilling(Tenant $org, array $memberIds, $members, Carbon $from, Carbon $to): array
    {
        $taxByMember = ! empty($memberIds)
            ? DB::table('sales')
                ->whereIn('tenant_id', $memberIds)
                ->whereBetween('created_at', [$from, $to])
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->selectRaw('tenant_id, count(*) as invoices_count, coalesce(sum(subtotal_paise), 0) as taxable_paise, coalesce(sum(cgst_paise), 0) as cgst_paise, coalesce(sum(sgst_paise), 0) as sgst_paise, coalesce(sum(igst_paise), 0) as igst_paise, coalesce(sum(cess_paise), 0) as cess_paise, coalesce(sum(total_paise), 0) as total_paise')
                ->groupBy('tenant_id')
                ->get()
                ->keyBy('tenant_id')
            : collect();

        $subsByTenant = ! empty($memberIds)
            ? Subscription::withoutGlobalScope(TenantScope::class)
                ->with(['plan', 'planPrice'])
                ->whereIn('tenant_id', $memberIds)
                ->get()
                ->keyBy('tenant_id')
            : collect();

        $orgSettings = is_array($org->settings) ? $org->settings : [];
        $billingMode = $org->billing_mode ?? ($orgSettings['billing']['mode'] ?? 'organization_pays');
        $coveredIds = is_array($orgSettings['billing']['covered_tenant_ids'] ?? null) ? $orgSettings['billing']['covered_tenant_ids'] : [];

        $totals = ['taxable_paise' => 0, 'cgst_paise' => 0, 'sgst_paise' => 0, 'igst_paise' => 0, 'cess_paise' => 0, 'total_paise' => 0];

        $rows = $members->map(function (Tenant $m) use ($taxByMember, $subsByTenant, $billingMode, $coveredIds, &$totals) {
            $t = $taxByMember->get($m->id);
            $sub = $subsByTenant->get($m->id);
            $taxable = (int) ($t->taxable_paise ?? 0);
            $cgst = (int) ($t->cgst_paise ?? 0);
            $sgst = (int) ($t->sgst_paise ?? 0);
            $igst = (int) ($t->igst_paise ?? 0);
            $cess = (int) ($t->cess_paise ?? 0);
            $gross = (int) ($t->total_paise ?? 0);

            $totals['taxable_paise'] += $taxable;
            $totals['cgst_paise'] += $cgst;
            $totals['sgst_paise'] += $sgst;
            $totals['igst_paise'] += $igst;
            $totals['cess_paise'] += $cess;
            $totals['total_paise'] += $gross;

            $isCovered = match ($billingMode) {
                'organization_pays' => true,
                'vendor_pays' => false,
                'hybrid' => empty($coveredIds) || in_array($m->id, $coveredIds, true),
                default => true,
            };

            return [
                'tenant_id' => (string) $m->id,
                'store_name' => (string) $m->name,
                'gstin' => $m->gstin ?: 'Unregistered',
                'invoices_count' => (int) ($t->invoices_count ?? 0),
                'taxable_paise' => $taxable,
                'cgst_paise' => $cgst,
                'sgst_paise' => $sgst,
                'igst_paise' => $igst,
                'cess_paise' => $cess,
                'total_tax_paise' => $cgst + $sgst + $igst + $cess,
                'total_paise' => $gross,
                'billing_covered' => $isCovered,
                'plan_name' => $isCovered ? 'Covered by Org' : ($sub?->plan?->name ?? 'Starter'),
                'subscription_status' => $sub?->status ?? 'active',
            ];
        })->values()->all();

        $orgInvoices = DB::table('billing_invoices')
            ->where('tenant_id', $org->id)
            ->orderByDesc('created_at')
            ->limit(10)
            ->get(['id', 'number', 'status', 'subtotal_paise', 'cgst_paise', 'sgst_paise', 'total_paise', 'period_start', 'period_end', 'created_at']);

        return [
            'billing_mode' => $billingMode,
            'totals' => $totals,
            'store_tax_summary' => $rows,
            'org_invoices' => $orgInvoices,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function emptyOverviewKpis(int $totalStores): array
    {
        return [
            'gross_revenue_paise' => 0,
            'net_revenue_paise' => 0,
            'total_tax_paise' => 0,
            'total_discount_paise' => 0,
            'total_orders' => 0,
            'aov_paise' => 0,
            'active_stores' => 0,
            'total_stores' => $totalStores,
            'customers_count' => 0,
            'revenue_growth_pct' => 0.0,
            'orders_growth_pct' => 0.0,
        ];
    }

    private function resolveOrg(Request $request): Tenant|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active organization found.', 401);
        }
        $org = Tenant::query()->find($tenantId);
        if (! $org || $org->kind !== 'organization') {
            return ApiResponse::error('auth.forbidden', 'This endpoint is only available inside an organization workspace.', 403);
        }

        return $org;
    }
}
