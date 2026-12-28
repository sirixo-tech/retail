<?php

namespace App\Modules\Reporting\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Reporting\Support\ReportingContext;
use App\Services\InventoryReportService;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\TenantSettings;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class ReportsV2Controller
{
    /**
     * B2: Payment Reports — purchases | sales | sales-return | purchases-return
     */
    public function payments(Request $request, string $type): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $modeFilter = strtolower(trim((string) $request->query('payment_mode', '')));
        $search = strtolower(trim((string) $request->query('search', '')));
        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        $rows = collect();
        $pendingDuePaise = 0;
        $sqlTotalAmount = null;
        $sqlCount = null;
        $sqlByMode = null;

        if ($type === 'purchases') {
            $q = DB::table('supplier_payments as sp')
                ->leftJoin('purchase_orders as po', 'po.id', '=', 'sp.purchase_order_id')
                ->leftJoin('suppliers as s', 's.id', '=', 'sp.supplier_id')
                ->leftJoin('users as u', 'u.id', '=', 'sp.created_by')
                ->where('sp.tenant_id', $ctx->tenantId)
                ->whereBetween(DB::raw('COALESCE(sp.paid_at, sp.created_at)'), [$ctx->from, $ctx->to]);

            if ($storeFilter !== null) {
                $q->whereIn('po.store_id', $storeFilter);
            }
            if ($modeFilter !== '') {
                $q->whereRaw('LOWER(sp.payment_mode) = ?', [$modeFilter]);
            }
            if ($search !== '') {
                $needle = '%'.$search.'%';
                $q->where(function ($sub) use ($needle): void {
                    $sub->whereRaw("LOWER(COALESCE(sp.utr_reference, '')) LIKE ?", [$needle])
                        ->orWhereRaw("LOWER(COALESCE(po.number, 'Direct Settlement')) LIKE ?", [$needle])
                        ->orWhereRaw("LOWER(COALESCE(s.name, 'Unknown Supplier')) LIKE ?", [$needle])
                        ->orWhereRaw("LOWER(COALESCE(sp.payment_mode, '')) LIKE ?", [$needle]);
                });
            }

            $agg = (clone $q)->selectRaw('COUNT(*) as cnt, COALESCE(SUM(sp.amount_paise), 0) as total_amount')->first();
            $sqlCount = (int) ($agg->cnt ?? 0);
            $sqlTotalAmount = (int) ($agg->total_amount ?? 0);
            $sqlByMode = (clone $q)
                ->groupBy(DB::raw("LOWER(COALESCE(sp.payment_mode, 'other'))"))
                ->selectRaw("LOWER(COALESCE(sp.payment_mode, 'other')) as mode, COUNT(*) as count, COALESCE(SUM(sp.amount_paise), 0) as amount_paise")
                ->orderByDesc('amount_paise')
                ->get()
                ->map(fn ($r) => ['mode' => (string) $r->mode, 'count' => (int) $r->count, 'amount_paise' => (int) $r->amount_paise])
                ->values();

            $rows = (clone $q)->orderByDesc(DB::raw('COALESCE(sp.paid_at, sp.created_at)'))
                ->limit(500)
                ->get([
                    'sp.id',
                    DB::raw('COALESCE(sp.paid_at, sp.created_at) as paid_date'),
                    DB::raw("COALESCE(sp.utr_reference, 'PAY-' || SUBSTR(CAST(sp.id AS TEXT), 1, 8)) as reference"),
                    'po.id as document_id',
                    DB::raw("COALESCE(po.number, 'Direct Settlement') as document_number"),
                    DB::raw("COALESCE(s.name, 'Unknown Supplier') as party_name"),
                    'sp.payment_mode as paid_by',
                    DB::raw("COALESCE(sp.paid_from_account, '—') as account"),
                    'sp.amount_paise',
                    DB::raw("COALESCE(u.name, 'System') as added_by"),
                ]);

            $pendingDuePaise = (int) DB::table('purchase_orders')
                ->where('tenant_id', $ctx->tenantId)
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('store_id', $storeFilter))
                ->where('due_paise', '>', 0)
                ->sum('due_paise');
        } elseif ($type === 'sales') {
            $q = DB::table('sale_payments as sp')
                ->join('sales as s', 's.id', '=', 'sp.sale_id')
                ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                ->leftJoin('shifts as sh', 'sh.id', '=', 's.shift_id')
                ->leftJoin('users as u', 'u.id', '=', DB::raw('COALESCE(s.cashier_id, sh.user_id)'))
                ->where('s.tenant_id', $ctx->tenantId)
                ->where('s.status', '!=', 'voided')
                ->whereBetween('s.created_at', [$ctx->from, $ctx->to]);

            if ($storeFilter !== null) {
                $q->whereIn('s.store_id', $storeFilter);
            }
            if ($modeFilter !== '') {
                $q->whereRaw('LOWER(sp.method) = ?', [$modeFilter]);
            }
            if ($search !== '') {
                $needle = '%'.$search.'%';
                $q->where(function ($sub) use ($needle): void {
                    $sub->whereRaw("LOWER(COALESCE(sp.reference, s.number, '')) LIKE ?", [$needle])
                        ->orWhereRaw("LOWER(COALESCE(s.number, '')) LIKE ?", [$needle])
                        ->orWhereRaw("LOWER(COALESCE(c.name, 'Walk-in Customer')) LIKE ?", [$needle])
                        ->orWhereRaw("LOWER(COALESCE(sp.method, '')) LIKE ?", [$needle]);
                });
            }

            $netExpr = 'CASE WHEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) > 0 THEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) ELSE 0 END';
            $agg = (clone $q)->selectRaw("COUNT(*) as cnt, COALESCE(SUM({$netExpr}), 0) as total_amount")->first();
            $sqlCount = (int) ($agg->cnt ?? 0);
            $sqlTotalAmount = (int) ($agg->total_amount ?? 0);
            $sqlByMode = (clone $q)
                ->groupBy(DB::raw("LOWER(COALESCE(sp.method, 'other'))"))
                ->selectRaw("LOWER(COALESCE(sp.method, 'other')) as mode, COUNT(*) as count, COALESCE(SUM({$netExpr}), 0) as amount_paise")
                ->orderByDesc('amount_paise')
                ->get()
                ->map(fn ($r) => ['mode' => (string) $r->mode, 'count' => (int) $r->count, 'amount_paise' => (int) $r->amount_paise])
                ->values();

            $rows = (clone $q)->orderByDesc('s.created_at')
                ->limit(500)
                ->get([
                    'sp.id',
                    's.created_at as paid_date',
                    DB::raw('COALESCE(sp.reference, s.number) as reference'),
                    's.id as document_id',
                    's.number as document_number',
                    DB::raw("COALESCE(c.name, 'Walk-in Customer') as party_name"),
                    'sp.method as paid_by',
                    DB::raw("'POS / Store' as account"),
                    DB::raw("{$netExpr} as amount_paise"),
                    DB::raw("COALESCE(u.name, 'Store Staff') as added_by"),
                ]);

            $pendingDuePaise = 0;
        } elseif ($type === 'sales-return') {
            $cnRows = DB::table('sale_credit_notes as cn')
                ->join('sales as s', 's.id', '=', 'cn.sale_id')
                ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                ->where('cn.tenant_id', $ctx->tenantId)
                ->whereBetween('cn.created_at', [$ctx->from, $ctx->to])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
                ->get([
                    'cn.id',
                    'cn.created_at as paid_date',
                    'cn.number as reference',
                    's.id as document_id',
                    's.number as document_number',
                    DB::raw("COALESCE(c.name, 'Walk-in Customer') as party_name"),
                    DB::raw("'credit_note' as paid_by"),
                    DB::raw("'Credit Note / Refund' as account"),
                    'cn.total_paise as amount_paise',
                    DB::raw("'Store Staff' as added_by"),
                ]);

            $rmaRows = Schema::hasTable('order_returns')
                ? DB::table('order_returns as r')
                    ->leftJoin('orders as o', 'o.id', '=', 'r.order_id')
                    ->leftJoin('customers as c', 'c.id', '=', 'r.customer_id')
                    ->where('r.tenant_id', $ctx->tenantId)
                    ->whereNull('r.credit_note_id')
                    ->where('r.refund_amount_paise', '>', 0)
                    ->whereBetween('r.created_at', [$ctx->from, $ctx->to])
                    ->when($storeFilter !== null, fn ($q) => $q->whereIn('o.store_id', $storeFilter))
                    ->get([
                        'r.id',
                        'r.created_at as paid_date',
                        'r.rma_number as reference',
                        'r.order_id as document_id',
                        DB::raw('COALESCE(o.number, r.rma_number) as document_number'),
                        DB::raw("COALESCE(c.name, o.customer_name, 'Online Customer') as party_name"),
                        DB::raw("COALESCE(r.refund_method, 'original_mode') as paid_by"),
                        DB::raw("'Online RMA' as account"),
                        'r.refund_amount_paise as amount_paise',
                        DB::raw("'Store Staff' as added_by"),
                    ])
                : collect();

            $rows = $cnRows->concat($rmaRows)->sortByDesc('paid_date')->values();
            if ($modeFilter !== '') {
                $rows = $rows->filter(fn ($r) => strtolower((string) $r->paid_by) === $modeFilter)->values();
            }
            if ($search !== '') {
                $rows = $rows->filter(function ($r) use ($search) {
                    return str_contains(strtolower((string) $r->reference), $search)
                        || str_contains(strtolower((string) $r->document_number), $search)
                        || str_contains(strtolower((string) $r->party_name), $search)
                        || str_contains(strtolower((string) $r->paid_by), $search);
                })->values();
            }
        } elseif ($type === 'purchases-return') {
            $q = DB::table('purchase_returns as pr')
                ->leftJoin('purchase_orders as po', 'po.id', '=', 'pr.purchase_order_id')
                ->leftJoin('suppliers as s', 's.id', '=', 'pr.supplier_id')
                ->leftJoin('users as u', 'u.id', '=', 'pr.created_by')
                ->where('pr.tenant_id', $ctx->tenantId)
                ->whereBetween('pr.created_at', [$ctx->from, $ctx->to]);

            if ($storeFilter !== null) {
                $q->whereIn('pr.store_id', $storeFilter);
            }
            if ($search !== '') {
                $needle = '%'.$search.'%';
                $q->where(function ($sub) use ($needle): void {
                    $sub->whereRaw("LOWER(COALESCE(pr.debit_note_number, '')) LIKE ?", [$needle])
                        ->orWhereRaw("LOWER(COALESCE(po.number, 'Direct Return')) LIKE ?", [$needle])
                        ->orWhereRaw("LOWER(COALESCE(s.name, 'Unknown Supplier')) LIKE ?", [$needle]);
                });
            }

            $agg = (clone $q)->selectRaw('COUNT(*) as cnt, COALESCE(SUM(COALESCE(pr.amount_paise, 0) + COALESCE(pr.tax_paise, 0)), 0) as total_amount')->first();
            $sqlCount = (int) ($agg->cnt ?? 0);
            $sqlTotalAmount = (int) ($agg->total_amount ?? 0);
            $sqlByMode = $sqlCount > 0
                ? collect([['mode' => 'debit_note', 'count' => $sqlCount, 'amount_paise' => $sqlTotalAmount]])
                : collect();

            $rows = (clone $q)->orderByDesc('pr.created_at')
                ->limit(500)
                ->get([
                    'pr.id',
                    'pr.created_at as paid_date',
                    DB::raw("COALESCE(pr.debit_note_number, 'DN-' || SUBSTR(CAST(pr.id AS TEXT), 1, 8)) as reference"),
                    'po.id as document_id',
                    DB::raw("COALESCE(po.number, 'Direct Return') as document_number"),
                    DB::raw("COALESCE(s.name, 'Unknown Supplier') as party_name"),
                    DB::raw("'debit_note' as paid_by"),
                    DB::raw("'Supplier Debit Note' as account"),
                    DB::raw('(COALESCE(pr.amount_paise, 0) + COALESCE(pr.tax_paise, 0)) as amount_paise'),
                    DB::raw("COALESCE(u.name, 'Store Staff') as added_by"),
                ]);
        } else {
            return ApiResponse::error('validation.failed', 'Invalid payment report type.', 422);
        }

        $totalAmount = $sqlTotalAmount !== null ? $sqlTotalAmount : (int) $rows->sum('amount_paise');
        $count = $sqlCount !== null ? $sqlCount : $rows->count();
        $avgPaise = $count > 0 ? (int) round($totalAmount / $count) : 0;

        $byMode = $sqlByMode !== null
            ? $sqlByMode
            : $rows->groupBy(fn ($r) => strtolower((string) ($r->paid_by ?: 'other')))
                ->map(fn ($g, $mode) => [
                    'mode' => $mode,
                    'count' => $g->count(),
                    'amount_paise' => (int) $g->sum('amount_paise'),
                ])
                ->sortByDesc('amount_paise')
                ->values();

        $topMode = $byMode->first()['mode'] ?? '—';

        $overTime = $rows->groupBy(fn ($r) => Carbon::parse($r->paid_date)->setTimezone($ctx->timezone)->toDateString())
            ->map(fn ($g, $date) => [
                'date' => $date,
                'amount_paise' => (int) $g->sum('amount_paise'),
                'count' => $g->count(),
            ])
            ->sortBy('date')
            ->values();

        $paginated = $this->paginateIfRequested($request, $rows->values()->all());
        $payload = [
            'meta' => $ctx->meta() + ['type' => $type],
            'kpis' => [
                'payments_count' => $count,
                'total_amount_paise' => $totalAmount,
                'avg_payment_paise' => $avgPaise,
                'top_paid_by' => $topMode,
                'pending_due_paise' => $pendingDuePaise,
            ],
            'by_mode' => $byMode,
            'over_time' => $overTime,
            'rows' => $paginated['rows'],
        ];
        if ($paginated['pagination'] !== null) {
            $payload['pagination'] = $paginated['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * B3: Cash Flow Report — Inflows, Outflows, Payment Modes, Trend & Shift Reconciliation
     */
    public function cashFlow(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        // 1. Inflows: Sale payments net of change (FLOW-32: exclude non-cash tenders khata/wallet/gift_voucher & cancelled sales)
        $salePayments = DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->where('s.tenant_id', $ctx->tenantId)
            ->whereNotIn('s.status', ['voided', 'cancelled'])
            ->whereNotIn(DB::raw('LOWER(sp.method)'), ['khata', 'wallet', 'gift_voucher'])
            ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
            ->get([
                'sp.method',
                's.created_at',
                DB::raw('CASE WHEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) > 0 THEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) ELSE 0 END as net_paise'),
            ]);

        $salesInflowPaise = (int) $salePayments->sum('net_paise');

        // Shift cash-in / cash-out
        $shiftInPaise = (int) DB::table('shift_cash_movements as m')
            ->join('shifts as sh', 'sh.id', '=', 'm.shift_id')
            ->where('m.tenant_id', $ctx->tenantId)
            ->where('m.direction', 'in')
            ->whereBetween('m.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('sh.store_id', $storeFilter))
            ->sum('m.amount_paise');

        $shiftOutPaise = (int) DB::table('shift_cash_movements as m')
            ->join('shifts as sh', 'sh.id', '=', 'm.shift_id')
            ->where('m.tenant_id', $ctx->tenantId)
            ->where('m.direction', 'out')
            ->whereBetween('m.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('sh.store_id', $storeFilter))
            ->sum('m.amount_paise');

        // 2. Outflows: Supplier payments, Operating Expenses, Payroll, Sale Refunds
        $supplierPayments = DB::table('supplier_payments as sp')
            ->leftJoin('purchase_orders as po', 'po.id', '=', 'sp.purchase_order_id')
            ->where('sp.tenant_id', $ctx->tenantId)
            ->whereBetween(DB::raw('COALESCE(sp.paid_at, sp.created_at)'), [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('po.store_id', $storeFilter))
            ->get(['sp.payment_mode', 'sp.amount_paise', DB::raw('COALESCE(sp.paid_at, sp.created_at) as dt')]);

        $supplierOutflowPaise = (int) $supplierPayments->sum('amount_paise');

        $expenses = Schema::hasTable('expenses')
            ? DB::table('expenses as e')
                ->leftJoin('expense_categories as ec', 'ec.id', '=', 'e.expense_category_id')
                ->where('e.tenant_id', $ctx->tenantId)
                ->whereBetween('e.expense_date', [
                    $ctx->from->copy()->setTimezone($ctx->timezone)->toDateString(),
                    $ctx->to->copy()->setTimezone($ctx->timezone)->toDateString(),
                ])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('e.store_id', $storeFilter))
                ->get(['e.amount_paise', 'e.payment_mode', 'e.expense_date as dt', DB::raw("COALESCE(ec.name, 'General') as category")])
            : collect();

        $expensesOutflowPaise = (int) $expenses->sum('amount_paise');

        $payrollOutflowPaise = Schema::hasTable('hrm_payrolls')
            ? (int) DB::table('hrm_payrolls as hp')
                ->leftJoin('hrm_employees as he', 'he.id', '=', 'hp.employee_id')
                ->where('hp.tenant_id', $ctx->tenantId)
                ->where('hp.status', 'paid')
                ->whereBetween(DB::raw('COALESCE(hp.paid_at, hp.created_at)'), [$ctx->from, $ctx->to])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('he.store_id', $storeFilter))
                ->sum('hp.net_pay_paise')
            : 0;

        $refundsOutflowPaise = (int) DB::table('sale_credit_notes as cn')
            ->join('sales as s', 's.id', '=', 'cn.sale_id')
            ->where('cn.tenant_id', $ctx->tenantId)
            ->whereBetween('cn.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
            ->sum('cn.total_paise');

        $totalInflows = $salesInflowPaise + $shiftInPaise;
        $totalOutflows = $supplierOutflowPaise + $expensesOutflowPaise + $payrollOutflowPaise + $refundsOutflowPaise + $shiftOutPaise;
        $netCashFlow = $totalInflows - $totalOutflows;

        // Shift / Till Reconciliation
        $shifts = DB::table('shifts as sh')
            ->leftJoin('stores as st', 'st.id', '=', 'sh.store_id')
            ->leftJoin('users as u', 'u.id', '=', 'sh.user_id')
            ->where('sh.tenant_id', $ctx->tenantId)
            ->whereBetween('sh.opened_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('sh.store_id', $storeFilter))
            ->orderByDesc('sh.opened_at')
            ->limit(100)
            ->get([
                'sh.id',
                'st.name as store_name',
                'u.name as cashier_name',
                'sh.opened_at',
                'sh.closed_at',
                'sh.opening_cash_paise',
                'sh.expected_cash_paise',
                'sh.actual_cash_paise',
                'sh.status',
            ]);

        // HIGH-11: Compute opening cash float strictly from the earliest shift per (store_id, counter_id)
        // in the reporting window instead of summing carried-over opening floats across consecutive shifts.
        $earliestShiftRows = DB::table('shifts as sh')
            ->where('sh.tenant_id', $ctx->tenantId)
            ->whereBetween('sh.opened_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('sh.store_id', $storeFilter))
            ->orderBy('sh.opened_at')
            ->orderBy('sh.id')
            ->get(['sh.store_id', 'sh.counter_id', 'sh.opening_cash_paise']);

        $seenRegisters = [];
        $openingCashPaise = 0;
        foreach ($earliestShiftRows as $shRow) {
            $registerKey = ((string) ($shRow->store_id ?? '')).'|'.((string) ($shRow->counter_id ?? ''));
            if (isset($seenRegisters[$registerKey])) {
                continue;
            }
            $seenRegisters[$registerKey] = true;
            $openingCashPaise += (int) ($shRow->opening_cash_paise ?? 0);
        }
        $closingCashPaise = $openingCashPaise + $netCashFlow;

        // Payment mode breakdown (inflows vs outflows)
        $modeMap = [];
        foreach ($salePayments as $p) {
            $m = strtolower((string) ($p->method ?: 'cash'));
            $modeMap[$m] = ($modeMap[$m] ?? ['mode' => $m, 'inflow_paise' => 0, 'outflow_paise' => 0]);
            $modeMap[$m]['inflow_paise'] += (int) $p->net_paise;
        }
        foreach ($supplierPayments as $p) {
            $m = strtolower((string) ($p->payment_mode ?: 'bank_transfer'));
            $modeMap[$m] = ($modeMap[$m] ?? ['mode' => $m, 'inflow_paise' => 0, 'outflow_paise' => 0]);
            $modeMap[$m]['outflow_paise'] += (int) $p->amount_paise;
        }
        foreach ($expenses as $e) {
            $m = strtolower((string) ($e->payment_mode ?: 'cash'));
            $modeMap[$m] = ($modeMap[$m] ?? ['mode' => $m, 'inflow_paise' => 0, 'outflow_paise' => 0]);
            $modeMap[$m]['outflow_paise'] += (int) $e->amount_paise;
        }
        $byMode = collect($modeMap)->map(fn ($r) => $r + ['net_paise' => $r['inflow_paise'] - $r['outflow_paise']])->values();

        // Daily trend
        $daily = [];
        foreach ($salePayments as $p) {
            $d = Carbon::parse($p->created_at)->setTimezone($ctx->timezone)->toDateString();
            $daily[$d] = ($daily[$d] ?? ['date' => $d, 'inflow_paise' => 0, 'outflow_paise' => 0]);
            $daily[$d]['inflow_paise'] += (int) $p->net_paise;
        }
        foreach ($supplierPayments as $p) {
            $d = Carbon::parse($p->dt)->setTimezone($ctx->timezone)->toDateString();
            $daily[$d] = ($daily[$d] ?? ['date' => $d, 'inflow_paise' => 0, 'outflow_paise' => 0]);
            $daily[$d]['outflow_paise'] += (int) $p->amount_paise;
        }
        foreach ($expenses as $e) {
            $d = (string) $e->dt;
            $daily[$d] = ($daily[$d] ?? ['date' => $d, 'inflow_paise' => 0, 'outflow_paise' => 0]);
            $daily[$d]['outflow_paise'] += (int) $e->amount_paise;
        }
        ksort($daily);
        $trend = collect($daily)->map(fn ($r) => $r + ['net_paise' => $r['inflow_paise'] - $r['outflow_paise']])->values();

        $shiftRows = $shifts->map(function ($s) {
            $variance = ($s->actual_cash_paise !== null && $s->expected_cash_paise !== null)
                ? (int) $s->actual_cash_paise - (int) $s->expected_cash_paise
                : null;

            return [
                'id' => $s->id,
                'store_name' => $s->store_name ?? 'Main Store',
                'cashier_name' => $s->cashier_name ?? 'Staff',
                'opened_at' => $s->opened_at,
                'closed_at' => $s->closed_at,
                'opening_cash_paise' => (int) ($s->opening_cash_paise ?? 0),
                'expected_cash_paise' => $s->expected_cash_paise !== null ? (int) $s->expected_cash_paise : null,
                'actual_cash_paise' => $s->actual_cash_paise !== null ? (int) $s->actual_cash_paise : null,
                'variance_paise' => $variance,
                'status' => $s->status,
            ];
        })->values()->all();
        $paginatedShifts = $this->paginateIfRequested($request, $shiftRows);

        $payload = [
            'meta' => $ctx->meta(),
            'kpis' => [
                'opening_balance_paise' => $openingCashPaise,
                'total_inflows_paise' => $totalInflows,
                'total_outflows_paise' => $totalOutflows,
                'net_cash_flow_paise' => $netCashFlow,
                'closing_balance_paise' => $closingCashPaise,
            ],
            'categories' => [
                'inflows' => [
                    ['label' => 'Sales Receipts', 'amount_paise' => $salesInflowPaise],
                    ['label' => 'Shift Drawer Cash-In', 'amount_paise' => $shiftInPaise],
                ],
                'outflows' => [
                    ['label' => 'Supplier Payments', 'amount_paise' => $supplierOutflowPaise],
                    ['label' => 'Operating Expenses', 'amount_paise' => $expensesOutflowPaise],
                    ['label' => 'Payroll Disbursed', 'amount_paise' => $payrollOutflowPaise],
                    ['label' => 'Customer Refunds', 'amount_paise' => $refundsOutflowPaise],
                    ['label' => 'Shift Drawer Cash-Out', 'amount_paise' => $shiftOutPaise],
                ],
            ],
            'by_mode' => $byMode,
            'trend' => $trend,
            'shifts' => $paginatedShifts['rows'],
        ];
        if ($paginatedShifts['pagination'] !== null) {
            $payload['pagination'] = $paginatedShifts['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * B4: Attendance Summary Report (Image 7)
     */
    public function attendance(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $departmentId = trim((string) $request->query('department_id', ''));
        $storeFilter = $this->resolveStoreFilter($request, $ctx);
        $fromDate = $ctx->from->copy()->setTimezone($ctx->timezone)->toDateString();
        $toDate = $ctx->to->copy()->setTimezone($ctx->timezone)->toDateString();
        $fromCarbon = Carbon::parse($fromDate, $ctx->timezone)->startOfDay();
        $toCarbon = Carbon::parse($toDate, $ctx->timezone)->startOfDay();
        $workingDaysInRange = max(1, (int) round($fromCarbon->diffInDays($toCarbon, false)) + 1);

        $employees = DB::table('hrm_employees as e')
            ->leftJoin('hrm_departments as d', 'd.id', '=', 'e.department_id')
            ->leftJoin('stores as st', 'st.id', '=', 'e.store_id')
            ->leftJoin('hrm_office_shifts as os', 'os.id', '=', 'e.office_shift_id')
            ->where('e.tenant_id', $ctx->tenantId)
            ->where('e.status', '!=', 'terminated')
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('e.store_id', $storeFilter))
            ->when($departmentId !== '', fn ($q) => $q->where('e.department_id', $departmentId))
            ->get([
                'e.id',
                'e.user_id',
                'e.employee_code',
                'e.first_name',
                'e.last_name',
                'e.department_id',
                DB::raw("COALESCE(d.name, 'General') as department_name"),
                DB::raw("COALESCE(st.name, 'Head Office') as branch_name"),
                'os.start_time as shift_start',
                'os.end_time as shift_end',
                'os.grace_minutes as grace_minutes',
            ]);

        $punches = DB::table('attendance_punches')
            ->where('tenant_id', $ctx->tenantId)
            ->where(function ($q) use ($fromDate, $toDate, $ctx): void {
                $q->whereBetween('work_date', [$fromDate, $toDate])
                    ->orWhere(function ($sub) use ($ctx): void {
                        $sub->whereNull('work_date')
                            ->whereBetween('punched_in_at', [$ctx->from, $ctx->to]);
                    });
            })
            ->get();

        $leaves = Schema::hasTable('hrm_leave_requests')
            ? DB::table('hrm_leave_requests')
                ->where('tenant_id', $ctx->tenantId)
                ->where('status', 'approved')
                ->where('start_date', '<=', $toDate)
                ->where('end_date', '>=', $fromDate)
                ->get()
            : collect();

        $rows = [];
        $heatmap = [];
        $totalPresent = 0;
        $totalLate = 0;
        $totalLeave = 0.0;
        $totalWorkedMinutes = 0;
        $totalOvertimeMinutes = 0;

        foreach ($employees as $emp) {
            $empPunches = $punches->filter(fn ($p) => ($p->employee_id && $p->employee_id === $emp->id) || ($p->user_id && $p->user_id === $emp->user_id));
            $presentDates = [];
            $workedMins = 0;
            $overtimeMins = 0;
            $lateCount = 0;

            $shiftStart = $emp->shift_start ?: '09:00';
            $shiftEnd = $emp->shift_end ?: '18:00';
            $grace = (int) ($emp->grace_minutes ?? 15);

            // Night-shift safe expected shift duration (wrap end <= start by adding 1 day so Carbon 3 never returns negative minutes)
            $shiftStartRef = Carbon::parse("2026-01-01 {$shiftStart}", $ctx->timezone);
            $shiftEndRef = Carbon::parse("2026-01-01 {$shiftEnd}", $ctx->timezone);
            if ($shiftEndRef->lessThanOrEqualTo($shiftStartRef)) {
                $shiftEndRef->addDay();
            }
            $expectedShiftMins = max(60, (int) round($shiftStartRef->diffInMinutes($shiftEndRef, false)));

            foreach ($empPunches as $p) {
                $inAt = Carbon::parse((string) $p->punched_in_at, 'UTC')->setTimezone($ctx->timezone);
                $wDate = $p->work_date ?: $inAt->toDateString();
                if ($wDate < $fromDate || $wDate > $toDate) {
                    continue;
                }
                $presentDates[$wDate] = true;
                $heatmap[$wDate] = ($heatmap[$wDate] ?? 0) + 1;

                $shiftStartAt = Carbon::parse("{$wDate} {$shiftStart}", $ctx->timezone)->addMinutes($grace);
                if ((string) ($p->status ?? '') === 'late' || $inAt->gt($shiftStartAt)) {
                    $lateCount++;
                }

                if ($p->punched_out_at) {
                    $outAt = Carbon::parse((string) $p->punched_out_at, 'UTC')->setTimezone($ctx->timezone);
                    $mins = isset($p->worked_minutes) && $p->worked_minutes !== null
                        ? max(0, (int) $p->worked_minutes)
                        : max(0, (int) round($inAt->diffInMinutes($outAt, false)));
                    $workedMins += $mins;

                    if (! empty($p->auto_checked_out)) {
                        $overtimeMins += isset($p->overtime_minutes) && $p->overtime_minutes !== null
                            ? max(0, (int) $p->overtime_minutes)
                            : 0;
                    } elseif ($mins > $expectedShiftMins) {
                        $overtimeMins += ($mins - $expectedShiftMins);
                    }
                }
            }

            $leaveDays = 0.0;
            foreach ($leaves->where('employee_id', $emp->id) as $lv) {
                $lvStart = Carbon::parse((string) $lv->start_date, $ctx->timezone)->startOfDay();
                $lvEnd = Carbon::parse((string) $lv->end_date, $ctx->timezone)->startOfDay();
                if ($lvEnd->lt($fromCarbon) || $lvStart->gt($toCarbon)) {
                    continue;
                }
                if (! empty($lv->is_half_day)) {
                    $leaveDays += 0.5;
                } else {
                    $cStart = $lvStart->max($fromCarbon);
                    $cEnd = $lvEnd->min($toCarbon);
                    $leaveDays += (float) (round($cStart->diffInDays($cEnd, false)) + 1);
                }
            }
            $leaveDays = round($leaveDays, 1);

            $presentDays = count($presentDates);
            $absentDays = max(0, $workingDaysInRange - $presentDays - (int) round($leaveDays));

            $totalPresent += $presentDays;
            $totalLate += $lateCount;
            $totalLeave += $leaveDays;
            $totalWorkedMinutes += $workedMins;
            $totalOvertimeMinutes += $overtimeMins;

            $hrs = intdiv($workedMins, 60);
            $remMins = $workedMins % 60;

            $rows[] = [
                'employee_id' => $emp->id,
                'employee_code' => $emp->employee_code,
                'employee_name' => trim($emp->first_name.' '.($emp->last_name ?? '')),
                'branch_name' => $emp->branch_name,
                'department_name' => $emp->department_name,
                'present_days' => $presentDays,
                'absent_days' => $absentDays,
                'late_days' => $lateCount,
                'leave_days' => $leaveDays,
                'worked_minutes' => $workedMins,
                'work_duration_formatted' => sprintf('%02d:%02d:00', $hrs, $remMins),
                'overtime_minutes' => $overtimeMins,
                'overtime_formatted' => sprintf('%02dh %02dm', intdiv($overtimeMins, 60), $overtimeMins % 60),
            ];
        }

        ksort($heatmap);
        $departments = DB::table('hrm_departments')->where('tenant_id', $ctx->tenantId)->orderBy('name')->get(['id', 'name']);
        $paginated = $this->paginateIfRequested($request, $rows);

        $payload = [
            'meta' => $ctx->meta(),
            'kpis' => [
                'employees_count' => count($rows),
                'total_present_days' => $totalPresent,
                'total_late_days' => $totalLate,
                'total_leave_days' => round($totalLeave, 1),
                'total_worked_hours' => round($totalWorkedMinutes / 60, 1),
                'total_overtime_hours' => round($totalOvertimeMinutes / 60, 1),
            ],
            'departments' => $departments,
            'heatmap' => collect($heatmap)->map(fn ($cnt, $date) => ['date' => $date, 'present_count' => $cnt])->values(),
            'rows' => $paginated['rows'],
        ];
        if ($paginated['pagination'] !== null) {
            $payload['pagination'] = $paginated['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * B5: Profit & Loss Report (Images 8–12)
     */
    public function profitLoss(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        $curr = $this->computePnlWindow($ctx->tenantId, $ctx->from, $ctx->to, $ctx->timezone, $storeFilter);
        $prev = $this->computePnlWindow($ctx->tenantId, $ctx->prevFrom, $ctx->prevTo, $ctx->timezone, $storeFilter);

        return ApiResponse::ok([
            'meta' => $ctx->meta(),
            'summary' => [
                'gross_sales_paise' => $curr['gross_sales_paise'],
                'sales_count' => $curr['sales_count'],
                'sales_return_paise' => $curr['sales_return_paise'],
                'sales_return_count' => $curr['sales_return_count'],
                'net_revenue_paise' => $curr['net_revenue_paise'],
                'cogs_fifo_paise' => $curr['cogs_fifo_paise'],
                'cogs_avg_paise' => $curr['cogs_avg_paise'],
                'gross_profit_fifo_paise' => $curr['gross_profit_fifo_paise'],
                'gross_profit_avg_paise' => $curr['gross_profit_avg_paise'],
                'gross_margin_fifo_pct' => $curr['gross_margin_fifo_pct'],
                'gross_margin_avg_pct' => $curr['gross_margin_avg_pct'],
                'expenses_paise' => $curr['expenses_paise'],
                'payroll_paise' => $curr['payroll_paise'],
                'net_profit_fifo_paise' => $curr['net_profit_fifo_paise'],
                'net_profit_avg_paise' => $curr['net_profit_avg_paise'],
                'net_margin_fifo_pct' => $curr['net_margin_fifo_pct'],
                'net_margin_avg_pct' => $curr['net_margin_avg_pct'],
                'revenue_delta_pct' => ReportingContext::deltaPct($curr['net_revenue_paise'], $prev['net_revenue_paise']),
                'net_profit_delta_pct' => ReportingContext::deltaPct($curr['net_profit_avg_paise'], $prev['net_profit_avg_paise']),
            ],
            'additional_info' => $curr['additional_info'],
            'documents' => $curr['documents'],
            'cash_flow_summary' => $curr['cash_flow_summary'],
            'expenses_by_category' => $curr['expenses_by_category'],
            'daily_trend' => $curr['daily_trend'],
            'previous' => [
                'net_revenue_paise' => $prev['net_revenue_paise'],
                'net_profit_avg_paise' => $prev['net_profit_avg_paise'],
                'expenses_paise' => $prev['expenses_paise'],
            ],
        ]);
    }

    /**
     * B6: Stock Report (Image 13)
     */
    public function stock(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $categoryId = trim((string) $request->query('category_id', ''));
        $brandId = trim((string) $request->query('brand_id', ''));
        $statusFilter = strtolower(trim((string) $request->query('stock_status', 'all')));
        $classFilter = strtolower(trim((string) $request->query('inventory_classification', '')));
        $valuationMethod = InventoryReportService::resolveValuationMethod(
            $ctx->tenantId,
            $request->query('valuation_method') ? (string) $request->query('valuation_method') : null,
        );
        $hasInvClassCol = Schema::hasColumn('store_items', 'inventory_classification');

        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        $selectCols = [
            'si.id',
            'si.sku',
            DB::raw('COALESCE(si.name_override, si.sku) as name'),
            'si.cost_paise',
            'si.reorder_point',
            'si.store_id',
            DB::raw("COALESCE(st.name, 'Main Store') as location_name"),
            DB::raw("COALESCE(st.location_role, 'store') as location_role"),
            DB::raw("COALESCE(tc.name, 'Uncategorized') as category_name"),
            DB::raw("COALESCE(tb.name, 'Unbranded') as brand_name"),
            DB::raw("COALESCE(tu.short_name, 'pc') as unit_short"),
            DB::raw('COALESCE(sb.on_hand, 0) as on_hand'),
        ];
        if ($hasInvClassCol) {
            $selectCols[] = DB::raw("COALESCE(si.inventory_classification, 'company_non_food') as inventory_classification");
        }

        $items = DB::table('store_items as si')
            ->leftJoin('stock_balances as sb', function ($j) {
                $j->on('sb.store_item_id', '=', 'si.id')
                    ->on('sb.store_id', '=', 'si.store_id');
            })
            ->leftJoin('stores as st', 'st.id', '=', 'si.store_id')
            ->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id')
            ->leftJoin('tenant_brands as tb', 'tb.id', '=', 'si.brand_id')
            ->leftJoin('tenant_units as tu', 'tu.id', '=', 'si.unit_id')
            ->where('si.tenant_id', $ctx->tenantId)
            ->whereNull('si.deleted_at')
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('si.store_id', $storeFilter))
            ->when($categoryId !== '', fn ($q) => $q->where('si.category_id', $categoryId))
            ->when($brandId !== '', fn ($q) => $q->where('si.brand_id', $brandId))
            ->when($hasInvClassCol && in_array($classFilter, ['company_perishable', 'company_non_food'], true), fn ($q) => $q->where('si.inventory_classification', $classFilter))
            ->get($selectCols);

        // Active selling prices via ActiveItemPrice::forItems() (not MAX!) & period movements (chunked by 1,000, DB-36)
        $itemIds = $items->pluck('id')->all();
        $activePrices = ActiveItemPrice::forItems($itemIds);
        $fifoValues = InventoryReportService::computeFifoValues($ctx->tenantId, $items);
        $hasReasonCode = Schema::hasColumn('stock_ledger_entries', 'reason_code');
        $adjCondition = $hasReasonCode
            ? "reason IN ('adjustment','damage','damaged','shrinkage','stock_count','batch_expired','batch_recall','write_off') OR reason_code IN ('damaged','expired','lost','theft','shrinkage','wastage','write_off','adjustment')"
            : "reason IN ('adjustment','damage','damaged','shrinkage','stock_count','batch_expired','batch_recall','write_off')";
        $movements = collect();
        foreach (array_chunk($itemIds, 1000) as $chunkIds) {
            $chunkMovements = DB::table('stock_ledger_entries')
                ->where('tenant_id', $ctx->tenantId)
                ->whereIn('store_item_id', $chunkIds)
                ->whereBetween('occurred_at', [$ctx->from, $ctx->to])
                ->groupBy('store_item_id')
                ->selectRaw("store_item_id, SUM(CASE WHEN reason IN ('receipt','opening','purchase_receive','grn','opening_stock') AND qty_delta > 0 THEN qty_delta ELSE 0 END) as received_qty, SUM(CASE WHEN reason IN ('sale','pos_sale','order') AND qty_delta < 0 THEN ABS(qty_delta) ELSE 0 END) as sold_qty, SUM(CASE WHEN reason LIKE '%transfer%' THEN qty_delta ELSE 0 END) as transfer_net_qty, SUM(CASE WHEN ({$adjCondition}) THEN qty_delta ELSE 0 END) as adjusted_qty")
                ->get()
                ->keyBy('store_item_id');
            foreach ($chunkMovements as $iid => $mv) {
                $movements->put($iid, $mv);
            }
        }

        $healthy = 0;
        $low = 0;
        $out = 0;
        $negative = 0;
        $totalUnits = 0.0;
        $totalCostVal = 0;
        $totalWeightedAvgVal = 0;
        $totalFifoVal = 0;
        $totalRetailVal = 0;
        $byCategory = [];
        $watchlist = [];
        $rows = [];

        foreach ($items as $it) {
            $qty = (float) $it->on_hand;
            $reorder = (float) ($it->reorder_point ?? 0);
            $cost = (int) ($it->cost_paise ?? 0);
            $activePriceRow = $activePrices[(string) $it->id] ?? null;
            $retail = $activePriceRow ? (int) $activePriceRow->selling_price_paise : $cost;
            $weightedAvgVal = (int) round(max(0, $qty) * $cost);
            $fifoVal = (int) ($fifoValues[(string) $it->id] ?? $weightedAvgVal);
            $costVal = $valuationMethod === 'fifo' ? $fifoVal : $weightedAvgVal;
            $retailVal = (int) round(max(0, $qty) * $retail);
            $invClass = (string) ($it->inventory_classification ?? 'company_non_food');

            $flag = 'healthy';
            if ($qty < 0) {
                $flag = 'negative';
                $negative++;
            } elseif ($qty == 0.0) {
                $flag = 'out_of_stock';
                $out++;
            } elseif ($reorder > 0 && $qty <= $reorder) {
                $flag = 'low_stock';
                $low++;
            } else {
                $healthy++;
            }

            if ($flag === 'low_stock' || $flag === 'out_of_stock' || $flag === 'negative') {
                if (count($watchlist) < 20) {
                    $watchlist[] = [
                        'id' => $it->id,
                        'sku' => $it->sku,
                        'name' => $it->name,
                        'location_name' => $it->location_name,
                        'inventory_classification' => $invClass,
                        'on_hand' => $qty,
                        'reorder_point' => $reorder,
                        'flag' => $flag,
                    ];
                }
            }

            $totalUnits += $qty;
            $totalCostVal += $costVal;
            $totalWeightedAvgVal += $weightedAvgVal;
            $totalFifoVal += $fifoVal;
            $totalRetailVal += $retailVal;

            $cat = (string) $it->category_name;
            $byCategory[$cat] = ($byCategory[$cat] ?? 0.0) + max(0.0, $qty);

            if ($statusFilter !== 'all' && $statusFilter !== $flag) {
                continue;
            }

            $mv = $movements[$it->id] ?? null;
            $received = (float) ($mv->received_qty ?? 0);
            $sold = (float) ($mv->sold_qty ?? 0);
            $transferNet = (float) ($mv->transfer_net_qty ?? 0);
            $adjusted = (float) ($mv->adjusted_qty ?? 0);
            $opening = $qty - $received + $sold - $transferNet - $adjusted;

            $rows[] = [
                'id' => $it->id,
                'sku' => $it->sku,
                'name' => $it->name,
                'inventory_classification' => $invClass,
                'category_name' => $cat,
                'brand_name' => $it->brand_name,
                'location_name' => $it->location_name,
                'location_role' => $it->location_role,
                'unit' => $it->unit_short,
                'opening_qty' => round($opening, 2),
                'received_qty' => round($received, 2),
                'sold_qty' => round($sold, 2),
                'transfer_net_qty' => round($transferNet, 2),
                'adjusted_qty' => round($adjusted, 2),
                'on_hand' => round($qty, 2),
                'reorder_point' => $reorder,
                'cost_valuation_paise' => $costVal,
                'weighted_avg_valuation_paise' => $weightedAvgVal,
                'fifo_valuation_paise' => $fifoVal,
                'retail_valuation_paise' => $retailVal,
                'flag' => $flag,
            ];
        }

        arsort($byCategory);

        $paginated = $this->paginateIfRequested($request, $rows);
        $payload = [
            'meta' => $ctx->meta() + [
                'valuation_method' => $valuationMethod,
                'inventory_classification' => $classFilter !== '' ? $classFilter : 'all',
            ],
            'kpis' => [
                'total_units' => round($totalUnits, 2),
                'total_products' => $items->count(),
                'valuation_method' => $valuationMethod,
                'cost_valuation_paise' => $totalCostVal,
                'weighted_avg_valuation_paise' => $totalWeightedAvgVal,
                'fifo_valuation_paise' => $totalFifoVal,
                'retail_valuation_paise' => $totalRetailVal,
                'healthy_count' => $healthy,
                'low_stock_count' => $low,
                'out_of_stock_count' => $out,
                'negative_count' => $negative,
            ],
            'watchlist' => $watchlist,
            'units_by_category' => collect($byCategory)->map(fn ($u, $c) => ['category' => $c, 'units' => round($u, 2)])->values(),
            'rows' => $paginated['rows'],
        ];
        if ($paginated['pagination'] !== null) {
            $payload['pagination'] = $paginated['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * B7: Products Report (Image 14)
     */
    public function products(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $categoryId = trim((string) $request->query('category_id', ''));
        $brandId = trim((string) $request->query('brand_id', ''));
        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        $catalog = DB::table('store_items as si')
            ->leftJoin('stock_balances as sb', function ($j) {
                $j->on('sb.store_item_id', '=', 'si.id')->on('sb.store_id', '=', 'si.store_id');
            })
            ->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id')
            ->leftJoin('tenant_brands as tb', 'tb.id', '=', 'si.brand_id')
            ->where('si.tenant_id', $ctx->tenantId)
            ->whereNull('si.deleted_at')
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('si.store_id', $storeFilter))
            ->when($categoryId !== '', fn ($q) => $q->where('si.category_id', $categoryId))
            ->when($brandId !== '', fn ($q) => $q->where('si.brand_id', $brandId))
            ->get([
                'si.id',
                'si.sku',
                DB::raw('COALESCE(si.name_override, si.sku) as name'),
                'si.cost_paise',
                DB::raw("COALESCE(tc.name, 'Uncategorized') as category_name"),
                DB::raw("COALESCE(tb.name, 'Unbranded') as brand_name"),
                DB::raw('COALESCE(sb.on_hand, 0) as on_hand'),
            ]);

        $salesByItem = DB::table('sale_lines as sl')
            ->join('sales as s', 's.id', '=', 'sl.sale_id')
            ->where('s.tenant_id', $ctx->tenantId)
            ->where('s.status', '!=', 'voided')
            ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
            ->groupBy('sl.store_item_id')
            ->selectRaw('sl.store_item_id, SUM(sl.qty) as qty_sold, SUM(sl.taxable_paise) as revenue_paise, SUM(sl.line_total_paise) as gross_paise, SUM(sl.qty * COALESCE(sl.unit_cost_paise, 0)) as cogs_paise')
            ->get()
            ->keyBy('store_item_id');

        $totalRevenue = 0;
        $totalUnitsSold = 0.0;
        $productsSoldCount = 0;
        $rows = [];

        foreach ($catalog as $item) {
            $st = $salesByItem[$item->id] ?? null;
            $qtySold = (float) ($st->qty_sold ?? 0);
            $rev = (int) ($st->revenue_paise ?? 0);
            $cogs = $st && (int) $st->cogs_paise > 0
                ? (int) $st->cogs_paise
                : (int) round($qtySold * (int) ($item->cost_paise ?? 0));
            $profit = $rev - $cogs;
            $marginPct = $rev > 0 ? round(($profit / $rev) * 100, 1) : 0.0;
            $onHand = (float) $item->on_hand;
            $sellThrough = ($qtySold + max(0, $onHand)) > 0
                ? round(($qtySold / ($qtySold + max(0, $onHand))) * 100, 1)
                : 0.0;

            if ($qtySold > 0) {
                $productsSoldCount++;
            }
            $totalRevenue += $rev;
            $totalUnitsSold += $qtySold;

            $rows[] = [
                'id' => $item->id,
                'sku' => $item->sku,
                'name' => $item->name,
                'category_name' => $item->category_name,
                'brand_name' => $item->brand_name,
                'qty_sold' => round($qtySold, 2),
                'revenue_paise' => $rev,
                'cogs_paise' => $cogs,
                'profit_paise' => $profit,
                'margin_pct' => $marginPct,
                'on_hand' => round($onHand, 2),
                'sell_through_pct' => $sellThrough,
                'share_pct' => 0.0,
            ];
        }

        foreach ($rows as &$r) {
            $r['share_pct'] = $totalRevenue > 0 ? round(($r['revenue_paise'] / $totalRevenue) * 100, 1) : 0.0;
        }
        unset($r);

        usort($rows, fn ($a, $b) => $b['revenue_paise'] <=> $a['revenue_paise']);
        $top10 = array_slice(array_filter($rows, fn ($r) => $r['revenue_paise'] > 0), 0, 10);

        $paginated = $this->paginateIfRequested($request, $rows);
        $payload = [
            'meta' => $ctx->meta(),
            'kpis' => [
                'total_products' => $catalog->count(),
                'products_sold' => $productsSoldCount,
                'units_sold' => round($totalUnitsSold, 2),
                'revenue_paise' => $totalRevenue,
            ],
            'top_10' => array_values($top10),
            'rows' => $paginated['rows'],
        ];
        if ($paginated['pagination'] !== null) {
            $payload['pagination'] = $paginated['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * B8a: Expiry Report (Batch-level expiring & expired stock by bucket)
     */
    public function expiry(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $bucketFilter = strtolower(trim((string) $request->query('bucket', 'all')));
        $classFilter = strtolower(trim((string) $request->query('inventory_classification', '')));
        $hasInvClassCol = Schema::hasColumn('store_items', 'inventory_classification');
        $hasMarkdownCols = Schema::hasColumn('stock_batches', 'markdown_price_paise');
        $hasRecallCols = Schema::hasColumn('stock_batches', 'recalled_at');
        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        $batchSelect = [
            'b.id',
            'b.store_item_id',
            'si.store_id',
            'b.batch_number',
            'b.manufacturing_date',
            'b.expiry_date',
            'b.qty_remaining',
            'b.cost_paise',
            'b.status',
            'si.sku',
            DB::raw('COALESCE(si.name_override, si.sku) as product_name'),
            DB::raw("COALESCE(st.name, 'Main Store') as location_name"),
            'st.timezone as store_timezone',
            DB::raw("COALESCE(sup.name, '—') as supplier_name"),
        ];
        if ($hasInvClassCol) {
            $batchSelect[] = DB::raw("COALESCE(si.inventory_classification, 'company_non_food') as inventory_classification");
        }
        if ($hasMarkdownCols) {
            $batchSelect[] = 'b.markdown_price_paise';
            $batchSelect[] = 'b.markdown_pct';
            $batchSelect[] = 'b.markdown_applied_at';
        }
        if ($hasRecallCols) {
            $batchSelect[] = 'b.recalled_at';
            $batchSelect[] = 'b.recall_reason';
        }

        $batches = DB::table('stock_batches as b')
            ->join('store_items as si', 'si.id', '=', 'b.store_item_id')
            ->leftJoin('stores as st', 'st.id', '=', 'si.store_id')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'b.supplier_id')
            ->where('b.tenant_id', $ctx->tenantId)
            ->whereIn('b.status', ['active', 'recalled'])
            ->where(function ($q): void {
                $q->where('b.qty_remaining', '>', 0)
                    ->orWhere('b.status', 'recalled');
            })
            ->whereNull('si.deleted_at')
            ->where(function ($q): void {
                $q->whereNotNull('b.expiry_date')
                    ->orWhere('b.status', 'recalled');
            })
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('si.store_id', $storeFilter))
            ->when($hasInvClassCol && in_array($classFilter, ['company_perishable', 'company_non_food'], true), fn ($q) => $q->where('si.inventory_classification', $classFilter))
            ->orderByRaw('b.expiry_date ASC NULLS LAST')
            ->get($batchSelect);

        $buckets = [
            'recalled' => ['label' => 'Recalled', 'count' => 0, 'qty' => 0.0, 'value_paise' => 0],
            'expired' => ['label' => 'Expired', 'count' => 0, 'qty' => 0.0, 'value_paise' => 0],
            '0_7' => ['label' => '0–7 Days', 'count' => 0, 'qty' => 0.0, 'value_paise' => 0],
            '8_30' => ['label' => '8–30 Days', 'count' => 0, 'qty' => 0.0, 'value_paise' => 0],
            '31_60' => ['label' => '31–60 Days', 'count' => 0, 'qty' => 0.0, 'value_paise' => 0],
            '61_90' => ['label' => '61–90 Days', 'count' => 0, 'qty' => 0.0, 'value_paise' => 0],
            '90_plus' => ['label' => '90+ Days', 'count' => 0, 'qty' => 0.0, 'value_paise' => 0],
        ];

        $rows = [];
        $recalledRows = [];
        $includeRecalledInRows = $request->boolean('include_recalled') || $bucketFilter === 'recalled';
        $valueAtRiskPaise = 0;

        foreach ($batches as $b) {
            $storeTz = OrderNumberGenerator::sanitizeTimezone((string) ($b->store_timezone ?? '')) ?? $ctx->timezone;
            $todayDate = Carbon::now($storeTz)->startOfDay()->toDateString();
            $daysLeft = null;
            if (! empty($b->expiry_date)) {
                $expDate = Carbon::parse((string) $b->expiry_date, $storeTz)->startOfDay()->toDateString();
                $daysLeft = (int) round(
                    Carbon::createFromFormat('!Y-m-d', $todayDate, 'UTC')
                        ->diffInDays(Carbon::createFromFormat('!Y-m-d', $expDate, 'UTC'), false)
                );
            }
            $qty = (float) $b->qty_remaining;
            $val = (int) round($qty * (int) ($b->cost_paise ?? 0));
            $isRecalled = (string) ($b->status ?? 'active') === 'recalled';

            $bk = $isRecalled
                ? 'recalled'
                : match (true) {
                    $daysLeft !== null && $daysLeft < 0 => 'expired',
                    $daysLeft !== null && $daysLeft <= 7 => '0_7',
                    $daysLeft !== null && $daysLeft <= 30 => '8_30',
                    $daysLeft !== null && $daysLeft <= 60 => '31_60',
                    $daysLeft !== null && $daysLeft <= 90 => '61_90',
                    default => '90_plus',
                };

            $expiryBucket = $isRecalled
                ? 'recalled'
                : match (true) {
                    $daysLeft !== null && $daysLeft < 0 => 'expired',
                    $daysLeft !== null && $daysLeft <= 7 => 'critical_7d',
                    $daysLeft !== null && $daysLeft <= 30 => 'warning_30d',
                    $daysLeft !== null && $daysLeft <= 90 => 'upcoming_90d',
                    default => 'healthy',
                };

            $buckets[$bk]['count']++;
            $buckets[$bk]['qty'] += $qty;
            $buckets[$bk]['value_paise'] += $val;
            if ($isRecalled || ($daysLeft !== null && $daysLeft <= 30)) {
                $valueAtRiskPaise += $val;
            }

            $entry = [
                'id' => $b->id,
                'store_item_id' => $b->store_item_id,
                'store_id' => $b->store_id,
                'sku' => $b->sku,
                'product_name' => $b->product_name,
                'inventory_classification' => $b->inventory_classification ?? 'company_non_food',
                'batch_number' => $b->batch_number,
                'status' => (string) ($b->status ?? 'active'),
                'location_name' => $b->location_name,
                'supplier_name' => $b->supplier_name,
                'manufacturing_date' => $b->manufacturing_date ?? null,
                'expiry_date' => $b->expiry_date,
                'recalled_at' => $b->recalled_at ?? null,
                'recall_reason' => $b->recall_reason ?? null,
                'markdown_price_paise' => isset($b->markdown_price_paise) ? (int) $b->markdown_price_paise : null,
                'markdown_pct' => isset($b->markdown_pct) ? (float) $b->markdown_pct : null,
                'markdown_applied_at' => $b->markdown_applied_at ?? null,
                'days_left' => $daysLeft,
                'days_to_expiry' => $daysLeft,
                'bucket' => $bk,
                'expiry_bucket' => $expiryBucket,
                'qty_remaining' => round($qty, 2),
                'value_paise' => $val,
            ];

            if ($isRecalled) {
                $recalledRows[] = $entry;
                if (! $includeRecalledInRows) {
                    continue;
                }
            }

            if ($bucketFilter !== 'all' && $bucketFilter !== $bk && $bucketFilter !== $expiryBucket) {
                continue;
            }

            $rows[] = $entry;
        }

        $paginated = $this->paginateIfRequested($request, $rows);
        $payload = [
            'meta' => $ctx->meta() + ['inventory_classification' => $classFilter !== '' ? $classFilter : 'all'],
            'kpis' => [
                'total_batches' => count($rows),
                'recalled_count' => $buckets['recalled']['count'],
                'expired_count' => $buckets['expired']['count'],
                'expiring_30d_count' => $buckets['0_7']['count'] + $buckets['8_30']['count'],
                'value_at_risk_paise' => $valueAtRiskPaise,
            ],
            'buckets' => $buckets,
            'rows' => $paginated['rows'],
            'recalled_batches' => $recalledRows,
        ];
        if ($paginated['pagination'] !== null) {
            $payload['pagination'] = $paginated['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * B8b: POS Sale Report (Image 15) — by Cashier, Terminal, Shift, Payment Mode, Hour + Offline Synced
     */
    public function posSales(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $cashierId = trim((string) $request->query('cashier_id', ''));
        $paymentMode = strtolower(trim((string) $request->query('payment_mode', '')));
        $offlineOnly = filter_var($request->query('offline_only', false), FILTER_VALIDATE_BOOLEAN);
        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        $q = DB::table('sales as s')
            ->leftJoin('shifts as sh', 'sh.id', '=', 's.shift_id')
            ->leftJoin('users as u', 'u.id', '=', DB::raw('COALESCE(s.cashier_id, sh.user_id)'))
            ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
            ->leftJoin('stores as st', 'st.id', '=', 's.store_id')
            ->leftJoin('counters as cnt', 'cnt.id', '=', 's.counter_id')
            ->leftJoin('offline_sales as os', 'os.sale_id', '=', 's.id')
            ->where('s.tenant_id', $ctx->tenantId)
            ->whereNotIn('s.status', ['voided', 'cancelled'])
            ->whereNull('s.order_id')
            ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
            ->when($cashierId !== '', fn ($q) => $q->whereRaw('COALESCE(s.cashier_id, sh.user_id) = ?', [$cashierId]))
            ->when($offlineOnly, fn ($q) => $q->whereNotNull('os.id'))
            ->when($paymentMode !== '', function ($sub) use ($paymentMode): void {
                $sub->whereExists(function ($ex) use ($paymentMode): void {
                    $ex->select(DB::raw(1))
                        ->from('sale_payments as sp_f')
                        ->whereColumn('sp_f.sale_id', 's.id')
                        ->whereRaw('LOWER(sp_f.method) = ?', [$paymentMode]);
                });
            });

        // DB-37: Compute full-window KPIs via SQL aggregates BEFORE applying limit(500) to detail rows!
        $kpiAgg = (clone $q)->selectRaw('
            COUNT(DISTINCT s.id) as sales_count,
            COALESCE(SUM(s.total_paise), 0) as total_sales_paise,
            COUNT(DISTINCT COALESCE(CAST(s.cashier_id AS TEXT), CAST(sh.user_id AS TEXT))) as sellers_count,
            SUM(CASE WHEN os.id IS NOT NULL THEN 1 ELSE 0 END) as offline_synced_count
        ')->first();

        $paidAggQuery = DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->leftJoin('shifts as sh', 'sh.id', '=', 's.shift_id')
            ->leftJoin('offline_sales as os', 'os.sale_id', '=', 's.id')
            ->where('s.tenant_id', $ctx->tenantId)
            ->whereNotIn('s.status', ['voided', 'cancelled'])
            ->whereNull('s.order_id')
            ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q2) => $q2->whereIn('s.store_id', $storeFilter))
            ->when($cashierId !== '', fn ($q2) => $q2->whereRaw('COALESCE(s.cashier_id, sh.user_id) = ?', [$cashierId]))
            ->when($offlineOnly, fn ($q2) => $q2->whereNotNull('os.id'))
            ->when($paymentMode !== '', fn ($q2) => $q2->whereRaw('LOWER(sp.method) = ?', [$paymentMode]));

        $totalPaidPaiseFull = (int) (clone $paidAggQuery)
            ->selectRaw('COALESCE(SUM(CASE WHEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) > 0 THEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) ELSE 0 END), 0) as total')
            ->value('total');

        $sales = (clone $q)->orderByDesc('s.created_at')
            ->limit(500)
            ->get([
                's.id',
                's.number',
                's.created_at',
                's.total_paise',
                's.shift_id',
                DB::raw('COALESCE(s.cashier_id, sh.user_id) as cashier_id'),
                DB::raw("COALESCE(u.name, 'Store Staff') as cashier_name"),
                DB::raw("COALESCE(c.name, 'Walk-in Customer') as customer_name"),
                DB::raw("COALESCE(st.name, 'Main Store') as warehouse_name"),
                DB::raw("COALESCE(cnt.name, 'Counter 1') as terminal_name"),
                DB::raw('CASE WHEN os.id IS NOT NULL THEN 1 ELSE 0 END as is_offline_synced'),
            ]);

        $saleIds = $sales->pluck('id')->all();
        $paymentsBySale = collect();
        foreach (array_chunk($saleIds, 1000) as $chunkIds) {
            $chunkPayments = DB::table('sale_payments')
                ->whereIn('sale_id', $chunkIds)
                ->get(['sale_id', 'method', DB::raw('CASE WHEN (amount_paise - COALESCE(change_paise, 0)) > 0 THEN (amount_paise - COALESCE(change_paise, 0)) ELSE 0 END as net_paise')])
                ->groupBy('sale_id');
            foreach ($chunkPayments as $sid => $grp) {
                $paymentsBySale->put($sid, $grp);
            }
        }

        $bySeller = [];
        $byMode = [];
        $byHour = array_fill(0, 24, ['hour' => 0, 'label' => '', 'sales_count' => 0, 'total_paise' => 0]);
        for ($h = 0; $h < 24; $h++) {
            $byHour[$h]['hour'] = $h;
            $byHour[$h]['label'] = sprintf('%02d:00', $h);
        }

        $rows = [];
        foreach ($sales as $sale) {
            $pays = $paymentsBySale[$sale->id] ?? collect();
            $paid = (int) $pays->sum('net_paise');
            $total = (int) $sale->total_paise;
            $due = max(0, $total - $paid);

            $cKey = (string) ($sale->cashier_id ?: $sale->cashier_name);
            if (! isset($bySeller[$cKey])) {
                $bySeller[$cKey] = [
                    'cashier_id' => $sale->cashier_id,
                    'cashier_name' => $sale->cashier_name,
                    'sales_count' => 0,
                    'total_paise' => 0,
                    'paid_paise' => 0,
                    'due_paise' => 0,
                ];
            }
            $bySeller[$cKey]['sales_count']++;
            $bySeller[$cKey]['total_paise'] += $total;
            $bySeller[$cKey]['paid_paise'] += $paid;
            $bySeller[$cKey]['due_paise'] += $due;

            foreach ($pays as $p) {
                $m = strtolower((string) ($p->method ?: 'cash'));
                $byMode[$m] = ($byMode[$m] ?? 0) + (int) $p->net_paise;
            }

            $hr = (int) Carbon::parse($sale->created_at)->setTimezone($ctx->timezone)->format('G');
            $byHour[$hr]['sales_count']++;
            $byHour[$hr]['total_paise'] += $total;

            $rows[] = [
                'id' => $sale->id,
                'date' => Carbon::parse($sale->created_at)->setTimezone($ctx->timezone)->toDateString(),
                'created_at' => $sale->created_at,
                'reference' => $sale->number,
                'cashier_name' => $sale->cashier_name,
                'terminal_name' => $sale->terminal_name,
                'customer_name' => $sale->customer_name,
                'warehouse_name' => $sale->warehouse_name,
                'total_paise' => $total,
                'paid_paise' => $paid,
                'due_paise' => $due,
                'is_offline_synced' => (bool) $sale->is_offline_synced,
                'payments' => $pays->map(fn ($p) => ['method' => $p->method, 'amount_paise' => (int) $p->net_paise])->values(),
            ];
        }

        $fullSalesCount = (int) ($kpiAgg->sales_count ?? 0);
        $fullTotalSalesPaise = (int) ($kpiAgg->total_sales_paise ?? 0);
        $fullSellersCount = max((int) ($kpiAgg->sellers_count ?? 0), count($bySeller));
        $fullOfflineCount = (int) ($kpiAgg->offline_synced_count ?? 0);

        $paginated = $this->paginateIfRequested($request, $rows);
        $payload = [
            'meta' => $ctx->meta(),
            'kpis' => [
                'sales_count' => $fullSalesCount,
                'total_sales_paise' => $fullTotalSalesPaise,
                'total_paid_paise' => $totalPaidPaiseFull,
                'sellers_count' => $fullSellersCount,
                'offline_synced_count' => $fullOfflineCount,
            ],
            'by_seller' => collect($bySeller)->sortByDesc('total_paise')->values(),
            'by_mode' => collect($byMode)->map(fn ($amt, $mode) => ['mode' => $mode, 'amount_paise' => $amt])->sortByDesc('amount_paise')->values(),
            'by_hour' => array_values($byHour),
            'rows' => $paginated['rows'],
        ];
        if ($paginated['pagination'] !== null) {
            $payload['pagination'] = $paginated['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * B9: Complete Sales Report with flexible grouping & invoice drill-down
     */
    public function sales(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $channelFilter = strtolower(trim((string) $request->query('channel', 'all')));
        $groupBy = strtolower(trim((string) $request->query('group_by', 'date')));
        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        $baseQuery = DB::table('sales as s')
            ->leftJoin('orders as o', 'o.id', '=', 's.order_id')
            ->leftJoin('stores as st', 'st.id', '=', 's.store_id')
            ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
            ->leftJoin('shifts as sh', 'sh.id', '=', 's.shift_id')
            ->leftJoin('users as u', 'u.id', '=', DB::raw('COALESCE(s.cashier_id, sh.user_id)'))
            ->where('s.tenant_id', $ctx->tenantId)
            ->whereNotIn('s.status', ['voided', 'cancelled'])
            ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
            ->when($channelFilter !== 'all' && $channelFilter !== '', function ($q) use ($channelFilter) {
                if ($channelFilter === 'pos') {
                    $q->whereNull('s.order_id');
                } else {
                    $q->whereRaw("LOWER(COALESCE(o.channel, s.channel, 'pos')) = ?", [$channelFilter]);
                }
            });

        // DB-37: Compute summary KPIs via SQL aggregate over the FULL date range BEFORE applying limit(500)!
        $kpiAgg = (clone $baseQuery)->selectRaw('
            COUNT(s.id) as bills,
            COALESCE(SUM(s.total_paise), 0) as total_billed_paise,
            COALESCE(SUM(s.discount_paise), 0) as total_discount_paise,
            COALESCE(SUM(COALESCE(s.cgst_paise, 0) + COALESCE(s.sgst_paise, 0) + COALESCE(s.igst_paise, 0) + COALESCE(s.cess_paise, 0)), 0) as total_tax_paise
        ')->first();

        $totalBilled = (int) ($kpiAgg->total_billed_paise ?? 0);
        $totalDiscount = (int) ($kpiAgg->total_discount_paise ?? 0);
        $totalTax = (int) ($kpiAgg->total_tax_paise ?? 0);
        $netTaxable = max(0, $totalBilled - $totalTax);
        $bills = (int) ($kpiAgg->bills ?? 0);
        $avgBasket = $bills > 0 ? (int) round($totalBilled / $bills) : 0;

        $prevTotal = (int) DB::table('sales as s')
            ->leftJoin('orders as o', 'o.id', '=', 's.order_id')
            ->where('s.tenant_id', $ctx->tenantId)
            ->whereNotIn('s.status', ['voided', 'cancelled'])
            ->whereBetween('s.created_at', [$ctx->prevFrom, $ctx->prevTo])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
            ->when($channelFilter !== 'all' && $channelFilter !== '', function ($q) use ($channelFilter) {
                if ($channelFilter === 'pos') {
                    $q->whereNull('s.order_id');
                } else {
                    $q->whereRaw("LOWER(COALESCE(o.channel, s.channel, 'pos')) = ?", [$channelFilter]);
                }
            })
            ->sum('s.total_paise');

        $sales = (clone $baseQuery)
            ->orderByDesc('s.created_at')
            ->limit(500)
            ->get([
                's.id',
                's.number',
                's.created_at',
                's.subtotal_paise',
                's.discount_paise',
                's.cgst_paise',
                's.sgst_paise',
                's.igst_paise',
                's.cess_paise',
                's.total_paise',
                DB::raw("COALESCE(o.channel, s.channel, 'pos') as channel"),
                DB::raw("COALESCE(st.name, 'Main Store') as location_name"),
                DB::raw("COALESCE(c.name, 'Walk-in Customer') as customer_name"),
                DB::raw("COALESCE(u.name, 'Store Staff') as cashier_name"),
            ]);

        $trend = $sales->groupBy(fn ($s) => Carbon::parse($s->created_at)->setTimezone($ctx->timezone)->toDateString())
            ->map(fn ($g, $date) => [
                'date' => $date,
                'bills' => $g->count(),
                'total_paise' => (int) $g->sum('total_paise'),
            ])
            ->sortBy('date')
            ->values();

        $byChannel = $sales->groupBy('channel')
            ->map(fn ($g, $ch) => ['channel' => $ch, 'bills' => $g->count(), 'total_paise' => (int) $g->sum('total_paise')])
            ->values();

        $grouped = match ($groupBy) {
            'location' => $sales->groupBy('location_name'),
            'customer' => $sales->groupBy('customer_name'),
            'cashier' => $sales->groupBy('cashier_name'),
            'channel' => $sales->groupBy('channel'),
            default => $sales->groupBy(fn ($s) => Carbon::parse($s->created_at)->setTimezone($ctx->timezone)->toDateString()),
        };

        $breakdown = $grouped->map(fn ($g, $key) => [
            'group' => $key,
            'bills' => $g->count(),
            'discount_paise' => (int) $g->sum('discount_paise'),
            'tax_paise' => (int) $g->sum(fn ($s) => (int) $s->cgst_paise + (int) $s->sgst_paise + (int) $s->igst_paise),
            'total_paise' => (int) $g->sum('total_paise'),
        ])->sortByDesc('total_paise')->values();

        $paginated = $this->paginateIfRequested($request, $sales->values()->all());
        $payload = [
            'meta' => $ctx->meta() + ['group_by' => $groupBy, 'channel' => $channelFilter],
            'kpis' => [
                'bills' => $bills,
                'total_billed_paise' => $totalBilled,
                'net_taxable_paise' => $netTaxable,
                'total_tax_paise' => $totalTax,
                'total_discount_paise' => $totalDiscount,
                'avg_basket_paise' => $avgBasket,
                'delta_pct' => ReportingContext::deltaPct($totalBilled, $prevTotal),
            ],
            'trend' => $trend,
            'by_channel' => $byChannel,
            'breakdown' => $breakdown,
            'invoices' => $paginated['rows'],
        ];
        if ($paginated['pagination'] !== null) {
            $payload['pagination'] = $paginated['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * B10: Three Separate Profit Reports — category | product | unit
     */
    public function profitBy(Request $request, string $dimension): JsonResponse
    {
        if (! in_array($dimension, ['category', 'product', 'unit'], true)) {
            return ApiResponse::error('validation.failed', 'Invalid profit dimension.', 422);
        }

        $ctx = ReportingContext::fromRequest($request);
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $storeFilter = $this->resolveStoreFilter($request, $ctx);

        $q = DB::table('sale_lines as sl')
            ->join('sales as s', 's.id', '=', 'sl.sale_id')
            ->leftJoin('store_items as si', 'si.id', '=', 'sl.store_item_id')
            ->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id')
            ->leftJoin('tenant_units as tu', 'tu.id', '=', 'si.unit_id')
            ->where('s.tenant_id', $ctx->tenantId)
            ->where('s.status', '!=', 'voided')
            ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter));

        $groupExpr = match ($dimension) {
            'category' => "COALESCE(tc.name, 'Uncategorized')",
            'unit' => "COALESCE(tu.name, 'Pieces')",
            default => "COALESCE(si.name_override, sl.description_snapshot, 'Unnamed Item')",
        };

        $raw = $q->groupBy(DB::raw($groupExpr))
            ->selectRaw("{$groupExpr} as label, SUM(sl.qty) as qty_sold, SUM(sl.taxable_paise) as revenue_paise, SUM(sl.qty * COALESCE(sl.unit_cost_paise, si.cost_paise, 0)) as cost_paise")
            ->get();

        $totalRev = 0;
        $totalCost = 0;
        $totalQty = 0.0;
        $rows = [];

        foreach ($raw as $r) {
            $rev = (int) $r->revenue_paise;
            $cost = (int) round((float) $r->cost_paise);
            $profit = $rev - $cost;
            $margin = $rev > 0 ? round(($profit / $rev) * 100, 1) : 0.0;
            $totalRev += $rev;
            $totalCost += $cost;
            $totalQty += (float) $r->qty_sold;

            $rows[] = [
                'label' => $r->label,
                'qty_sold' => round((float) $r->qty_sold, 2),
                'revenue_paise' => $rev,
                'cost_paise' => $cost,
                'profit_paise' => $profit,
                'margin_pct' => $margin,
                'share_pct' => 0.0,
            ];
        }

        foreach ($rows as &$r) {
            $r['share_pct'] = $totalRev > 0 ? round(($r['revenue_paise'] / $totalRev) * 100, 1) : 0.0;
        }
        unset($r);

        usort($rows, fn ($a, $b) => $b['profit_paise'] <=> $a['profit_paise']);
        $totalProfit = $totalRev - $totalCost;

        $paginated = $this->paginateIfRequested($request, $rows);
        $payload = [
            'meta' => $ctx->meta() + ['dimension' => $dimension],
            'kpis' => [
                'groups_count' => count($rows),
                'qty_sold' => round($totalQty, 2),
                'revenue_paise' => $totalRev,
                'cost_paise' => $totalCost,
                'profit_paise' => $totalProfit,
                'margin_pct' => $totalRev > 0 ? round(($totalProfit / $totalRev) * 100, 1) : 0.0,
            ],
            'top_10' => array_slice($rows, 0, 10),
            'bottom_10' => array_slice(array_reverse($rows), 0, 10),
            'rows' => $paginated['rows'],
        ];
        if ($paginated['pagination'] !== null) {
            $payload['pagination'] = $paginated['pagination'];
        }

        return ApiResponse::ok($payload);
    }

    /**
     * Internal reconciled P&L window computation (FIFO + Weighted Avg COGS + Expenses + Payroll).
     *
     * @param  list<string>|null  $storeFilter
     * @return array<string, mixed>
     */
    private function computePnlWindow(string $tenantId, Carbon $from, Carbon $to, string $tz, ?array $storeFilter): array
    {
        // FLOW-32 / DB-36 / DB-37: Stream rows via cursor() instead of holding unbounded collections in RAM,
        // exclude cancelled & voided sales, and include cess_paise in tax.
        $daily = [];
        $salesCount = 0;
        $salesTotalPaise = 0;
        $salesTaxPaise = 0;
        $salesDiscountsPaise = 0;

        $salesCursor = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['voided', 'cancelled'])
            ->whereBetween('created_at', [$from, $to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('store_id', $storeFilter))
            ->select(['total_paise', 'discount_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'created_at'])
            ->cursor();

        foreach ($salesCursor as $s) {
            $salesCount++;
            $tot = (int) $s->total_paise;
            $salesTotalPaise += $tot;
            $salesTaxPaise += (int) $s->cgst_paise + (int) $s->sgst_paise + (int) $s->igst_paise + (int) ($s->cess_paise ?? 0);
            $salesDiscountsPaise += (int) $s->discount_paise;
            $d = Carbon::parse($s->created_at)->setTimezone($tz)->toDateString();
            $daily[$d] = $daily[$d] ?? ['date' => $d, 'sales_paise' => 0, 'purchases_paise' => 0, 'returns_paise' => 0, 'expenses_paise' => 0];
            $daily[$d]['sales_paise'] += $tot;
        }
        $grossSalesPaise = max(0, $salesTotalPaise - $salesTaxPaise);

        // Sales returns — tax-exclusive credit note lines matching FinancialReportService::profitAndLoss()
        $salesReturnPaise = 0;
        $salesReturnCount = 0;
        $returnedCogsAvgPaise = 0;
        $returnedCogsFifoPaise = 0;
        if (Schema::hasTable('sale_credit_notes')) {
            $cnHeaders = DB::table('sale_credit_notes as cn')
                ->join('sales as s', 's.id', '=', 'cn.sale_id')
                ->where('cn.tenant_id', $tenantId)
                ->whereBetween('cn.created_at', [$from, $to])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
                ->select(['cn.id', 'cn.total_paise', 'cn.created_at'])
                ->get();

            $salesReturnCount = $cnHeaders->count();
            $cnIds = $cnHeaders->pluck('id')->all();

            if ($cnIds !== [] && Schema::hasTable('sale_credit_note_lines')) {
                $hasUnitCostCol = Schema::hasColumn('sale_lines', 'unit_cost_paise');
                $costExpr = $hasUnitCostCol
                    ? 'COALESCE(sl.unit_cost_paise, si.cost_paise, 0)'
                    : 'COALESCE(si.cost_paise, 0)';

                $exTaxByCn = [];
                foreach (array_chunk($cnIds, 1000) as $chunkCnIds) {
                    $lineAggs = DB::table('sale_credit_note_lines as cnl')
                        ->join('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
                        ->leftJoin('store_items as si', 'si.id', '=', 'sl.store_item_id')
                        ->whereIn('cnl.credit_note_id', $chunkCnIds)
                        ->groupBy('cnl.credit_note_id')
                        ->selectRaw("cnl.credit_note_id, COALESCE(SUM(CASE WHEN sl.qty > 0 THEN ROUND(sl.taxable_paise * cnl.qty / sl.qty) ELSE cnl.total_paise END), 0) as ex_tax_paise, COALESCE(SUM(cnl.qty * {$costExpr}), 0) as ret_cogs_paise")
                        ->get();
                    foreach ($lineAggs as $la) {
                        $exTaxByCn[(string) $la->credit_note_id] = (int) round((float) $la->ex_tax_paise);
                        $retCogs = (int) round((float) $la->ret_cogs_paise);
                        $returnedCogsAvgPaise += $retCogs;
                        $returnedCogsFifoPaise += $retCogs;
                    }
                }

                foreach ($cnHeaders as $cn) {
                    $amt = $exTaxByCn[(string) $cn->id] ?? (int) $cn->total_paise;
                    $salesReturnPaise += $amt;
                    $d = Carbon::parse($cn->created_at)->setTimezone($tz)->toDateString();
                    $daily[$d] = $daily[$d] ?? ['date' => $d, 'sales_paise' => 0, 'purchases_paise' => 0, 'returns_paise' => 0, 'expenses_paise' => 0];
                    $daily[$d]['returns_paise'] += $amt;
                }
            } else {
                foreach ($cnHeaders as $cn) {
                    $amt = (int) $cn->total_paise;
                    $salesReturnPaise += $amt;
                    $d = Carbon::parse($cn->created_at)->setTimezone($tz)->toDateString();
                    $daily[$d] = $daily[$d] ?? ['date' => $d, 'sales_paise' => 0, 'purchases_paise' => 0, 'returns_paise' => 0, 'expenses_paise' => 0];
                    $daily[$d]['returns_paise'] += $amt;
                }
            }
        }
        $netRevenuePaise = max(0, $grossSalesPaise - $salesReturnPaise);

        // COGS (Weighted Avg & FIFO via SQL JOIN + cursor — net of returned COGS matching FinancialReportService)
        $cogsAvgPaise = 0;
        $cogsFifoPaise = 0;
        if ($salesCount > 0) {
            $batchCosts = Schema::hasTable('sale_line_batches')
                ? DB::table('sale_line_batches as slb')
                    ->join('stock_batches as sb', 'sb.id', '=', 'slb.batch_id')
                    ->join('sale_lines as sl', 'sl.id', '=', 'slb.sale_line_id')
                    ->join('sales as s', 's.id', '=', 'sl.sale_id')
                    ->where('s.tenant_id', $tenantId)
                    ->whereNotIn('s.status', ['voided', 'cancelled'])
                    ->whereBetween('s.created_at', [$from, $to])
                    ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
                    ->groupBy('slb.sale_line_id')
                    ->selectRaw('slb.sale_line_id, SUM(slb.qty * COALESCE(sb.cost_paise, 0)) as fifo_cost_paise')
                    ->pluck('fifo_cost_paise', 'slb.sale_line_id')
                : collect();

            $linesCursor = DB::table('sale_lines as sl')
                ->join('sales as s', 's.id', '=', 'sl.sale_id')
                ->leftJoin('store_items as si', 'si.id', '=', 'sl.store_item_id')
                ->where('s.tenant_id', $tenantId)
                ->whereNotIn('s.status', ['voided', 'cancelled'])
                ->whereBetween('s.created_at', [$from, $to])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
                ->select(['sl.id', 'sl.qty', DB::raw('COALESCE(sl.unit_cost_paise, si.cost_paise, 0) as unit_cost_paise')])
                ->cursor();

            foreach ($linesCursor as $l) {
                $avgLine = (int) round((float) $l->qty * (int) $l->unit_cost_paise);
                $cogsAvgPaise += $avgLine;
                $cogsFifoPaise += isset($batchCosts[$l->id]) ? (int) round((float) $batchCosts[$l->id]) : $avgLine;
            }
        }
        $cogsAvgPaise = max(0, $cogsAvgPaise - $returnedCogsAvgPaise);
        $cogsFifoPaise = max(0, $cogsFifoPaise - $returnedCogsFifoPaise);

        // Operating Expenses (streamed via cursor)
        $fromStr = $from->copy()->setTimezone($tz)->toDateString();
        $toStr = $to->copy()->setTimezone($tz)->toDateString();
        $expensesPaise = 0;
        $expCatTotals = [];
        if (Schema::hasTable('expenses')) {
            $expenseCursor = DB::table('expenses as e')
                ->leftJoin('expense_categories as ec', 'ec.id', '=', 'e.expense_category_id')
                ->where('e.tenant_id', $tenantId)
                ->whereBetween('e.expense_date', [$fromStr, $toStr])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('e.store_id', $storeFilter))
                ->select(['e.amount_paise', 'e.expense_date', DB::raw("COALESCE(ec.name, 'General') as category")])
                ->cursor();

            foreach ($expenseCursor as $e) {
                $amt = (int) $e->amount_paise;
                $expensesPaise += $amt;
                $cat = (string) $e->category;
                $expCatTotals[$cat] = ($expCatTotals[$cat] ?? 0) + $amt;
                $d = (string) $e->expense_date;
                $daily[$d] = $daily[$d] ?? ['date' => $d, 'sales_paise' => 0, 'purchases_paise' => 0, 'returns_paise' => 0, 'expenses_paise' => 0];
                $daily[$d]['expenses_paise'] += $amt;
            }
        }
        $expensesByCat = collect($expCatTotals)
            ->map(fn (int $amt, string $cat) => ['category' => $cat, 'amount_paise' => $amt])
            ->sortByDesc('amount_paise')
            ->values();

        // Payroll (DB-37 / FLOW-32: apply $storeFilter via hrm_employees.store_id)
        $payrollPaise = Schema::hasTable('hrm_payrolls')
            ? (int) DB::table('hrm_payrolls as hp')
                ->leftJoin('hrm_employees as he', 'he.id', '=', 'hp.employee_id')
                ->where('hp.tenant_id', $tenantId)
                ->where('hp.status', 'paid')
                ->whereBetween(DB::raw('COALESCE(hp.paid_at, hp.created_at)'), [$from, $to])
                ->when($storeFilter !== null, fn ($q) => $q->whereIn('he.store_id', $storeFilter))
                ->sum('hp.net_pay_paise')
            : 0;

        // Purchases & Purchase Returns (exclude cancelled POs, streamed via cursor)
        $purchasesCount = 0;
        $purchasesTotalPaise = 0;
        $purchasesTaxPaise = 0;
        $purchasesDiscountPaise = 0;
        $purchasesShippingPaise = 0;
        $purchasesCursor = DB::table('purchase_orders')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'cancelled')
            ->whereBetween('created_at', [$from, $to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('store_id', $storeFilter))
            ->select(['total_paise', 'order_tax_paise', 'discount_paise', 'shipping_paise', 'created_at'])
            ->cursor();

        foreach ($purchasesCursor as $p) {
            $purchasesCount++;
            $tot = (int) $p->total_paise;
            $purchasesTotalPaise += $tot;
            $purchasesTaxPaise += (int) $p->order_tax_paise;
            $purchasesDiscountPaise += (int) $p->discount_paise;
            $purchasesShippingPaise += (int) $p->shipping_paise;
            $d = Carbon::parse($p->created_at)->setTimezone($tz)->toDateString();
            $daily[$d] = $daily[$d] ?? ['date' => $d, 'sales_paise' => 0, 'purchases_paise' => 0, 'returns_paise' => 0, 'expenses_paise' => 0];
            $daily[$d]['purchases_paise'] += $tot;
        }

        $prAgg = DB::table('purchase_returns')
            ->where('tenant_id', $tenantId)
            ->whereBetween('created_at', [$from, $to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('store_id', $storeFilter))
            ->selectRaw('COUNT(*) as cnt, COALESCE(SUM(amount_paise + tax_paise), 0) as total')
            ->first();
        $purchaseReturnCount = (int) ($prAgg->cnt ?? 0);
        $purchaseReturnPaise = (int) ($prAgg->total ?? 0);

        // Payments received vs sent (using JOIN + $storeFilter consistently, DB-36/DB-37; HIGH-11 excludes non-cash tenders)
        $paymentsReceivedPaise = (int) DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->where('s.tenant_id', $tenantId)
            ->whereNotIn('s.status', ['voided', 'cancelled'])
            ->whereNotIn(DB::raw('LOWER(sp.method)'), ['khata', 'wallet', 'gift_voucher'])
            ->whereBetween('s.created_at', [$from, $to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('s.store_id', $storeFilter))
            ->selectRaw('COALESCE(SUM(CASE WHEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) > 0 THEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) ELSE 0 END), 0) as total')
            ->value('total');

        $paymentsSentPaise = (int) DB::table('supplier_payments as sp')
            ->leftJoin('purchase_orders as po', 'po.id', '=', 'sp.purchase_order_id')
            ->where('sp.tenant_id', $tenantId)
            ->whereBetween(DB::raw('COALESCE(sp.paid_at, sp.created_at)'), [$from, $to])
            ->when($storeFilter !== null, fn ($q) => $q->whereIn('po.store_id', $storeFilter))
            ->sum('sp.amount_paise') + $expensesPaise + $payrollPaise;

        $grossProfitFifo = $netRevenuePaise - $cogsFifoPaise;
        $grossProfitAvg = $netRevenuePaise - $cogsAvgPaise;
        $netProfitFifo = $grossProfitFifo - $expensesPaise - $payrollPaise;
        $netProfitAvg = $grossProfitAvg - $expensesPaise - $payrollPaise;

        ksort($daily);

        return [
            'gross_sales_paise' => $grossSalesPaise,
            'sales_count' => $salesCount,
            'sales_return_paise' => $salesReturnPaise,
            'sales_return_count' => $salesReturnCount,
            'net_revenue_paise' => $netRevenuePaise,
            'cogs_fifo_paise' => $cogsFifoPaise,
            'cogs_avg_paise' => $cogsAvgPaise,
            'gross_profit_fifo_paise' => $grossProfitFifo,
            'gross_profit_avg_paise' => $grossProfitAvg,
            'gross_margin_fifo_pct' => $netRevenuePaise > 0 ? round(($grossProfitFifo / $netRevenuePaise) * 100, 1) : 0.0,
            'gross_margin_avg_pct' => $netRevenuePaise > 0 ? round(($grossProfitAvg / $netRevenuePaise) * 100, 1) : 0.0,
            'expenses_paise' => $expensesPaise,
            'payroll_paise' => $payrollPaise,
            'net_profit_fifo_paise' => $netProfitFifo,
            'net_profit_avg_paise' => $netProfitAvg,
            'net_margin_fifo_pct' => $netRevenuePaise > 0 ? round(($netProfitFifo / $netRevenuePaise) * 100, 1) : 0.0,
            'net_margin_avg_pct' => $netRevenuePaise > 0 ? round(($netProfitAvg / $netRevenuePaise) * 100, 1) : 0.0,
            'additional_info' => [
                'taxes_collected_paise' => $salesTaxPaise,
                'taxes_paid_purchases_paise' => $purchasesTaxPaise,
                'discounts_given_paise' => $salesDiscountsPaise,
                'discounts_received_paise' => $purchasesDiscountPaise,
                'shipping_paid_paise' => $purchasesShippingPaise,
                'purchases_return_paise' => $purchaseReturnPaise,
            ],
            'documents' => [
                ['label' => 'Sales', 'count' => $salesCount, 'amount_paise' => $salesTotalPaise],
                ['label' => 'Purchases', 'count' => $purchasesCount, 'amount_paise' => $purchasesTotalPaise],
                ['label' => 'Sales Return', 'count' => $salesReturnCount, 'amount_paise' => $salesReturnPaise],
                ['label' => 'Purchases Return', 'count' => $purchaseReturnCount, 'amount_paise' => $purchaseReturnPaise],
            ],
            'cash_flow_summary' => [
                'revenue_paise' => $netRevenuePaise,
                'payments_received_paise' => $paymentsReceivedPaise,
                'payments_sent_paise' => $paymentsSentPaise,
                'expenses_paise' => $expensesPaise,
                'payroll_paise' => $payrollPaise,
            ],
            'expenses_by_category' => $expensesByCat,
            'daily_trend' => array_values($daily),
        ];
    }

    /**
     * GET /api/v1/reports/v2/inventory-analytics
     * Comprehensive 7-tab Retail Inventory Analytics (Stock Value, Usage & Velocity,
     * Turnover & Dead Stock, Reorder Forecast, COGS & Margin, Waste & Shrinkage, Purchasing Spend).
     */
    public function inventoryAnalytics(Request $request): JsonResponse
    {
        $ctx = ReportingContext::fromRequest($request, '30d');
        if ($ctx->tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $tenantId = $ctx->tenantId;
        $tz = $ctx->timezone;
        $daysInRange = max(1, (int) $ctx->from->diffInDays($ctx->to) + 1);
        $classFilter = strtolower(trim((string) $request->query('inventory_classification', '')));
        $valuationMethod = InventoryReportService::resolveValuationMethod(
            $tenantId,
            $request->query('valuation_method') ? (string) $request->query('valuation_method') : null,
        );
        $reportPrefs = TenantSettings::forTenant($tenantId)['report_preferences'] ?? [];
        $deadStockDays = max(7, min(730, (int) ($request->query('dead_stock_days') ?: ($reportPrefs['dead_stock_days'] ?? 90))));
        $hasInvClassCol = Schema::hasColumn('store_items', 'inventory_classification');
        $hasMaxStockCol = Schema::hasColumn('store_items', 'max_stock');
        $hasReorderQtyCol = Schema::hasColumn('store_items', 'reorder_qty');
        $hasShelfLifeCols = Schema::hasColumn('store_items', 'shelf_life_value');

        $storesMap = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get(['id', 'name', 'code', 'location_role'])
            ->keyBy('id');

        $storeFilter = $this->resolveStoreFilter($request, $ctx);
        $targetStoreIds = $storeFilter !== null
            ? $storeFilter
            : $storesMap->keys()->map(fn ($id) => (string) $id)->all();

        $categoriesMap = DB::table('tenant_categories')->where('tenant_id', $tenantId)->pluck('name', 'id');
        $unitsMap = DB::table('tenant_units')->where('tenant_id', $tenantId)->pluck('short_name', 'id');
        $suppliersMap = DB::table('suppliers')->where('tenant_id', $tenantId)->whereNull('deleted_at')->pluck('name', 'id');

        $itemSelect = [
            'si.id',
            'si.store_id',
            'si.sku',
            'si.name_override',
            'si.master_product_id',
            'si.category_id',
            'si.unit_id',
            'si.cost_paise',
            'si.reorder_point',
            'si.status',
            'si.details',
            DB::raw('COALESCE(sb.on_hand, 0) as on_hand'),
            DB::raw('COALESCE(sb.reserved, 0) as reserved'),
        ];
        if ($hasInvClassCol) {
            $itemSelect[] = DB::raw("COALESCE(si.inventory_classification, 'company_non_food') as inventory_classification");
        }
        if ($hasMaxStockCol) {
            $itemSelect[] = 'si.max_stock';
        }
        if ($hasReorderQtyCol) {
            $itemSelect[] = 'si.reorder_qty';
        }
        if ($hasShelfLifeCols) {
            $itemSelect[] = 'si.shelf_life_value';
            $itemSelect[] = 'si.shelf_life_unit';
        }

        // 1. Live Stock Items & Balances (Tab 1: Stock Value)
        $items = DB::table('store_items as si')
            ->leftJoin('stock_balances as sb', function ($j): void {
                $j->on('sb.store_item_id', '=', 'si.id')->on('sb.store_id', '=', 'si.store_id');
            })
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at')
            ->when($storeFilter !== null || ! empty($targetStoreIds), fn ($q) => $q->whereIn('si.store_id', $storeFilter !== null ? $storeFilter : $targetStoreIds))
            ->when($hasInvClassCol && in_array($classFilter, ['company_perishable', 'company_non_food'], true), fn ($q) => $q->where('si.inventory_classification', $classFilter))
            ->get($itemSelect);

        $masterIds = $items->pluck('master_product_id')->filter()->unique()->values()->all();
        $masterNames = collect();
        foreach (array_chunk($masterIds, 1000) as $chunkMasterIds) {
            foreach (Product::query()->whereIn('id', $chunkMasterIds)->pluck('name', 'id') as $mid => $mname) {
                $masterNames->put($mid, $mname);
            }
        }

        $itemIds = $items->pluck('id')->all();
        $fifoValuesByItem = InventoryReportService::computeFifoValues($tenantId, $items);
        $supplierLinkByItem = collect();
        foreach (array_chunk($itemIds, 1000) as $chunkItemIds) {
            $chunkLinks = DB::table('supplier_products')
                ->where('tenant_id', $tenantId)
                ->whereIn('store_item_id', $chunkItemIds)
                ->orderByDesc('is_preferred')
                ->get(['store_item_id', 'supplier_id'])
                ->groupBy('store_item_id')
                ->map(fn ($g) => (string) $g->first()->supplier_id);
            foreach ($chunkLinks as $iid => $sid) {
                $supplierLinkByItem->put($iid, $sid);
            }
        }

        // Items with any sale within the configured dead_stock_days threshold
        $deadStockCutoff = now()->subDays($deadStockDays);
        $recentlySoldItemIds = [];
        foreach (array_chunk($itemIds, 1000) as $chunkItemIds) {
            $soldIds = DB::table('sale_lines as sl')
                ->join('sales as s', 's.id', '=', 'sl.sale_id')
                ->where('s.tenant_id', $tenantId)
                ->whereNotIn('s.status', ['voided', 'cancelled'])
                ->where('s.created_at', '>=', $deadStockCutoff)
                ->whereIn('sl.store_item_id', $chunkItemIds)
                ->distinct()
                ->pluck('sl.store_item_id');
            foreach ($soldIds as $sid) {
                $recentlySoldItemIds[(string) $sid] = true;
            }
        }

        $itemIndex = [];
        $totalStockValuePaise = 0;
        $totalWeightedAvgValuePaise = 0;
        $totalFifoValuePaise = 0;
        $totalUnitsOnHand = 0.0;
        $inStockCount = 0;
        $lowStockCount = 0;
        $outOfStockCount = 0;
        $catTotals = [];

        foreach ($items as $it) {
            $onHand = max(0.0, (float) $it->on_hand - (float) $it->reserved);
            $reorder = (float) ($it->reorder_point ?? 0);
            $maxStock = isset($it->max_stock) && $it->max_stock !== null ? (float) $it->max_stock : null;
            $reorderQty = isset($it->reorder_qty) && $it->reorder_qty !== null ? (float) $it->reorder_qty : null;
            $invClass = (string) ($it->inventory_classification ?? 'company_non_food');
            $shelfLifeDays = InventoryReportService::shelfLifeInDays(
                isset($it->shelf_life_value) && $it->shelf_life_value !== null ? (int) $it->shelf_life_value : null,
                $it->shelf_life_unit ?? null,
            );
            $costPaise = (int) ($it->cost_paise ?? 0);
            $weightedAvgVal = (int) round($onHand * $costPaise);
            $fifoVal = (int) ($fifoValuesByItem[(string) $it->id] ?? $weightedAvgVal);
            $valuePaise = $valuationMethod === 'fifo' ? $fifoVal : $weightedAvgVal;
            $details = is_string($it->details) ? (json_decode($it->details, true) ?: []) : (is_array($it->details) ? $it->details : []);
            $prefSupId = $details['preferred_supplier_id'] ?? ($supplierLinkByItem[$it->id] ?? null);
            $supName = $prefSupId ? ($suppliersMap[$prefSupId] ?? null) : null;
            $catName = $it->category_id ? ($categoriesMap[$it->category_id] ?? 'Uncategorized') : 'Uncategorized';
            $unitShort = $it->unit_id ? ($unitsMap[$it->unit_id] ?? 'pcs') : 'pcs';
            $loc = $storesMap->get($it->store_id);
            $name = (string) ($it->name_override ?: ($it->master_product_id ? ($masterNames[$it->master_product_id] ?? $it->sku) : $it->sku));

            if ($onHand <= 0.0001) {
                $stockStatus = 'out_of_stock';
                $outOfStockCount++;
            } elseif ($reorder > 0 && $onHand <= $reorder) {
                $stockStatus = 'low_stock';
                $lowStockCount++;
            } else {
                $stockStatus = 'in_stock';
                $inStockCount++;
            }

            $totalStockValuePaise += $valuePaise;
            $totalWeightedAvgValuePaise += $weightedAvgVal;
            $totalFifoValuePaise += $fifoVal;
            $totalUnitsOnHand += $onHand;

            $catTotals[$catName] = $catTotals[$catName] ?? ['category' => $catName, 'value_paise' => 0, 'sku_count' => 0, 'units' => 0.0];
            $catTotals[$catName]['value_paise'] += $valuePaise;
            $catTotals[$catName]['sku_count']++;
            $catTotals[$catName]['units'] += $onHand;

            $itemIndex[(string) $it->id] = [
                'store_item_id' => (string) $it->id,
                'store_id' => (string) $it->store_id,
                'location_name' => (string) ($loc->name ?? 'Store'),
                'location_role' => (string) ($loc->location_role ?? 'store'),
                'name' => $name,
                'sku' => (string) $it->sku,
                'inventory_classification' => $invClass,
                'category' => (string) $catName,
                'supplier_name' => $supName ? (string) $supName : null,
                'unit_short' => (string) $unitShort,
                'on_hand' => round($onHand, 3),
                'reorder_point' => round($reorder, 3),
                'max_stock' => $maxStock !== null ? round($maxStock, 3) : null,
                'reorder_qty' => $reorderQty !== null ? round($reorderQty, 3) : null,
                'shelf_life_days' => $shelfLifeDays,
                'cost_paise' => $costPaise,
                'value_paise' => $valuePaise,
                'weighted_avg_value_paise' => $weightedAvgVal,
                'fifo_value_paise' => $fifoVal,
                'status' => $stockStatus,
            ];
        }

        $stockValueRows = collect(array_values($itemIndex))
            ->map(function (array $row) use ($totalStockValuePaise): array {
                $row['share_pct'] = $totalStockValuePaise > 0
                    ? round(($row['value_paise'] / $totalStockValuePaise) * 100, 1)
                    : 0.0;

                return $row;
            })
            ->sortByDesc('value_paise')
            ->values();

        $categoryDistribution = collect(array_values($catTotals))
            ->map(fn (array $c) => [
                'category' => $c['category'],
                'value_paise' => $c['value_paise'],
                'sku_count' => $c['sku_count'],
                'units' => round($c['units'], 2),
                'share_pct' => $totalStockValuePaise > 0 ? round(($c['value_paise'] / $totalStockValuePaise) * 100, 1) : 0.0,
            ])
            ->sortByDesc('value_paise')
            ->values();

        $topValueItems = $stockValueRows->take(10)->map(fn (array $r) => [
            'name' => $r['name'],
            'sku' => $r['sku'],
            'value_paise' => $r['value_paise'],
            'on_hand' => $r['on_hand'],
        ])->values();

        // 2. Ledger Movements in Date Range (Tabs 2, 3, 4, 6 — streamed via cursor to prevent OOM, DB-36)
        $ledgerRows = DB::table('stock_ledger_entries as sle')
            ->where('sle.tenant_id', $tenantId)
            ->whereBetween('sle.occurred_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null || ! empty($targetStoreIds), fn ($q) => $q->whereIn('sle.store_id', $storeFilter !== null ? $storeFilter : $targetStoreIds))
            ->select([
                'sle.store_item_id',
                'sle.store_id',
                'sle.qty_delta',
                'sle.unit_cost_paise',
                'sle.reason',
                'sle.reason_code',
                'sle.reference_type',
                'sle.occurred_at',
            ])
            ->cursor();

        $usageByItem = [];
        $dailyUsage = [];
        $wasteByReason = [];
        $wasteByItem = [];
        $totalWasteUnits = 0.0;
        $totalWasteCostPaise = 0;
        $wasteEventsCount = 0;
        $totalUnitsOut = 0.0;
        $totalUsageCostPaise = 0;

        foreach ($ledgerRows as $le) {
            $itemId = (string) $le->store_item_id;
            $delta = (float) $le->qty_delta;
            $meta = $itemIndex[$itemId] ?? null;
            $unitCost = $le->unit_cost_paise !== null ? (int) $le->unit_cost_paise : (int) ($meta['cost_paise'] ?? 0);
            $day = Carbon::parse($le->occurred_at)->setTimezone($tz)->toDateString();

            $dailyUsage[$day] = $dailyUsage[$day] ?? ['date' => $day, 'units_out' => 0.0, 'units_in' => 0.0, 'cost_paise' => 0];
            if ($delta > 0) {
                $dailyUsage[$day]['units_in'] = round($dailyUsage[$day]['units_in'] + $delta, 3);

                continue;
            }
            if ($delta >= 0) {
                continue;
            }

            $outQty = abs($delta);
            $outCost = (int) round($outQty * $unitCost);
            $r = strtolower((string) ($le->reason ?? ''));
            $rc = strtolower((string) ($le->reason_code ?? ''));
            $rt = strtolower((string) ($le->reference_type ?? ''));

            $isTransfer = $rt === 'stock_transfer' || str_contains($r, 'transfer');
            $isWaste = in_array($rc, ['damaged', 'expired', 'lost', 'theft'], true)
                || $rt === 'batch_write_off'
                || str_contains($r, 'waste')
                || str_contains($r, 'damage')
                || str_contains($r, 'expir');
            $isSale = $rt === 'sale' || $rt === 'pos_sale' || $rt === 'order' || $rt === 'online_order' || str_contains($r, 'sale') || str_contains($r, 'order');

            $totalUnitsOut += $outQty;
            $totalUsageCostPaise += $outCost;
            $dailyUsage[$day]['units_out'] = round($dailyUsage[$day]['units_out'] + $outQty, 3);
            $dailyUsage[$day]['cost_paise'] += $outCost;

            if (! isset($usageByItem[$itemId])) {
                $usageByItem[$itemId] = [
                    'store_item_id' => $itemId,
                    'name' => $meta['name'] ?? 'Item',
                    'sku' => $meta['sku'] ?? '',
                    'unit_short' => $meta['unit_short'] ?? 'pcs',
                    'location_name' => $meta['location_name'] ?? 'Store',
                    'sold_qty' => 0.0,
                    'transfer_out_qty' => 0.0,
                    'waste_qty' => 0.0,
                    'other_out_qty' => 0.0,
                    'total_out_qty' => 0.0,
                    'usage_cost_paise' => 0,
                ];
            }
            if ($isSale) {
                $usageByItem[$itemId]['sold_qty'] += $outQty;
            } elseif ($isTransfer) {
                $usageByItem[$itemId]['transfer_out_qty'] += $outQty;
            } elseif ($isWaste) {
                $usageByItem[$itemId]['waste_qty'] += $outQty;
            } else {
                $usageByItem[$itemId]['other_out_qty'] += $outQty;
            }
            $usageByItem[$itemId]['total_out_qty'] += $outQty;
            $usageByItem[$itemId]['usage_cost_paise'] += $outCost;

            if ($isWaste) {
                $reasonLabel = match (true) {
                    $rc === 'expired' || str_contains($r, 'expir') => 'Expired',
                    $rc === 'damaged' || str_contains($r, 'damage') => 'Damaged',
                    $rc === 'lost' || $rc === 'theft' => 'Lost / Shrinkage',
                    default => 'Waste / Spoilage',
                };
                $totalWasteUnits += $outQty;
                $totalWasteCostPaise += $outCost;
                $wasteEventsCount++;

                $wasteByReason[$reasonLabel] = $wasteByReason[$reasonLabel] ?? ['reason' => $reasonLabel, 'units' => 0.0, 'cost_paise' => 0, 'events' => 0];
                $wasteByReason[$reasonLabel]['units'] = round($wasteByReason[$reasonLabel]['units'] + $outQty, 3);
                $wasteByReason[$reasonLabel]['cost_paise'] += $outCost;
                $wasteByReason[$reasonLabel]['events']++;

                $wKey = $itemId.'|'.$reasonLabel;
                $wasteByItem[$wKey] = $wasteByItem[$wKey] ?? [
                    'store_item_id' => $itemId,
                    'name' => $meta['name'] ?? 'Item',
                    'sku' => $meta['sku'] ?? '',
                    'location_name' => $meta['location_name'] ?? 'Store',
                    'unit_short' => $meta['unit_short'] ?? 'pcs',
                    'reason' => $reasonLabel,
                    'units_lost' => 0.0,
                    'cost_paise' => 0,
                    'last_event_at' => (string) $le->occurred_at,
                ];
                $wasteByItem[$wKey]['units_lost'] = round($wasteByItem[$wKey]['units_lost'] + $outQty, 3);
                $wasteByItem[$wKey]['cost_paise'] += $outCost;
                if ((string) $le->occurred_at > $wasteByItem[$wKey]['last_event_at']) {
                    $wasteByItem[$wKey]['last_event_at'] = (string) $le->occurred_at;
                }
            }
        }
        ksort($dailyUsage);

        $usageRows = collect(array_values($usageByItem))
            ->map(function (array $u) use ($daysInRange): array {
                $u['sold_qty'] = round($u['sold_qty'], 3);
                $u['transfer_out_qty'] = round($u['transfer_out_qty'], 3);
                $u['waste_qty'] = round($u['waste_qty'], 3);
                $u['total_out_qty'] = round($u['total_out_qty'], 3);
                $u['avg_daily_usage'] = round($u['total_out_qty'] / $daysInRange, 2);

                return $u;
            })
            ->sortByDesc('total_out_qty')
            ->values();

        // 3. Turnover & Dead Stock + 4. Reorder Forecast
        $turnoverRows = [];
        $forecastRows = [];
        $fastCount = 0;
        $normalCount = 0;
        $slowCount = 0;
        $deadCount = 0;
        $deadValuePaise = 0;
        $turnoverSum = 0.0;
        $turnoverActiveCount = 0;
        $needsReorderCount = 0;
        $criticalCount = 0;
        $suggestedOrderUnits = 0.0;
        $estimatedRestockCostPaise = 0;

        foreach ($itemIndex as $itemId => $meta) {
            $u = $usageByItem[$itemId] ?? null;
            $movedQty = (float) ($u['total_out_qty'] ?? 0.0);
            $avgDaily = $movedQty / $daysInRange;
            $onHand = (float) $meta['on_hand'];
            $reorder = (float) $meta['reorder_point'];

            $avgStock = max(0.5, $onHand + ($movedQty / 2.0));
            $turnoverRatio = $movedQty > 0 ? round(($movedQty / $avgStock) * (365.0 / $daysInRange), 2) : 0.0;
            $daysOfCover = $avgDaily > 0.0001 ? round($onHand / $avgDaily, 1) : null;
            $soldWithinDeadWindow = isset($recentlySoldItemIds[$itemId]) || $movedQty > 0.0001;

            if (! $soldWithinDeadWindow && $onHand > 0) {
                $velocity = 'dead';
                $deadCount++;
                $deadValuePaise += (int) $meta['value_paise'];
            } elseif ($turnoverRatio >= 6.0) {
                $velocity = 'fast';
                $fastCount++;
            } elseif ($turnoverRatio >= 2.0) {
                $velocity = 'normal';
                $normalCount++;
            } else {
                $velocity = 'slow';
                $slowCount++;
            }
            if ($turnoverRatio > 0) {
                $turnoverSum += $turnoverRatio;
                $turnoverActiveCount++;
            }

            $turnoverRows[] = [
                'store_item_id' => $itemId,
                'name' => $meta['name'],
                'sku' => $meta['sku'],
                'inventory_classification' => $meta['inventory_classification'],
                'location_name' => $meta['location_name'],
                'unit_short' => $meta['unit_short'],
                'on_hand' => $onHand,
                'units_moved' => round($movedQty, 3),
                'turnover_ratio' => $turnoverRatio,
                'days_of_cover' => $daysOfCover,
                'value_paise' => $meta['value_paise'],
                'velocity' => $velocity,
            ];

            // Reorder Forecast: 14-day target cover or 2x reorder point, respecting max_stock and Class #1 Perishable shelf-life cap (65% x shelf_life x velocity)
            $maxStock = $meta['max_stock'];
            $reorderQtyCfg = $meta['reorder_qty'];
            $shelfLifeDays = $meta['shelf_life_days'];
            $isPerishable = ($meta['inventory_classification'] ?? 'company_non_food') === 'company_perishable';

            $targetStock = max($reorder * 2.0, $avgDaily * 14.0);
            if ($maxStock !== null && $maxStock > 0) {
                $targetStock = min($targetStock, $maxStock);
            }
            $suggestedQty = max(0.0, ceil($targetStock - $onHand));
            if ($reorderQtyCfg !== null && $reorderQtyCfg > 0 && ($onHand <= $reorder || $onHand <= 0.0001)) {
                $suggestedQty = max($suggestedQty, ceil($reorderQtyCfg));
            }
            if ($maxStock !== null && $maxStock > 0) {
                $suggestedQty = min($suggestedQty, max(0.0, floor($maxStock - $onHand)));
            }

            $shelfLifeCapped = false;
            if ($isPerishable && $shelfLifeDays !== null && $shelfLifeDays > 0 && $avgDaily > 0.0001) {
                $maxSafeOrder = floor($shelfLifeDays * 0.65 * $avgDaily);
                $maxSafeAdditional = max(0.0, $maxSafeOrder - $onHand);
                if ($suggestedQty > $maxSafeAdditional) {
                    $suggestedQty = $maxSafeAdditional;
                    $shelfLifeCapped = true;
                }
            }

            $isCritical = $onHand <= 0.0001 || ($daysOfCover !== null && $daysOfCover <= 3.0);
            $isWarning = ! $isCritical && (($reorder > 0 && $onHand <= $reorder) || ($daysOfCover !== null && $daysOfCover <= 10.0));
            $urgency = $isCritical ? 'critical' : ($isWarning ? 'warning' : 'healthy');

            if ($isCritical || $isWarning) {
                $needsReorderCount++;
                if ($isCritical) {
                    $criticalCount++;
                }
                if ($suggestedQty <= 0 && $reorder > 0 && ! $shelfLifeCapped && ($maxStock === null || $onHand < $maxStock)) {
                    $suggestedQty = max(1.0, ceil($reorder));
                    if ($maxStock !== null && $maxStock > 0) {
                        $suggestedQty = min($suggestedQty, max(0.0, floor($maxStock - $onHand)));
                    }
                }
                $estCost = (int) round($suggestedQty * (int) $meta['cost_paise']);
                $suggestedOrderUnits += $suggestedQty;
                $estimatedRestockCostPaise += $estCost;
            } else {
                $estCost = (int) round($suggestedQty * (int) $meta['cost_paise']);
            }

            $forecastRows[] = [
                'store_item_id' => $itemId,
                'name' => $meta['name'],
                'sku' => $meta['sku'],
                'inventory_classification' => $meta['inventory_classification'],
                'location_name' => $meta['location_name'],
                'supplier_name' => $meta['supplier_name'],
                'unit_short' => $meta['unit_short'],
                'on_hand' => $onHand,
                'reorder_point' => $reorder,
                'max_stock' => $maxStock,
                'shelf_life_days' => $shelfLifeDays,
                'shelf_life_capped' => $shelfLifeCapped,
                'avg_daily_usage' => round($avgDaily, 2),
                'days_until_stockout' => $daysOfCover,
                'suggested_reorder_qty' => $suggestedQty,
                'estimated_cost_paise' => $estCost,
                'urgency' => $urgency,
            ];
        }

        usort($turnoverRows, fn (array $a, array $b) => $b['value_paise'] <=> $a['value_paise']);
        usort($forecastRows, function (array $a, array $b): int {
            $rank = ['critical' => 0, 'warning' => 1, 'healthy' => 2];
            $cmp = ($rank[$a['urgency']] ?? 2) <=> ($rank[$b['urgency']] ?? 2);

            return $cmp !== 0 ? $cmp : ($b['estimated_cost_paise'] <=> $a['estimated_cost_paise']);
        });

        // 5. COGS & Retail Margin (from non-voided sales + sale_lines — streamed via cursor, DB-36)
        $saleLines = DB::table('sale_lines as sl')
            ->join('sales as s', 's.id', '=', 'sl.sale_id')
            ->where('s.tenant_id', $tenantId)
            ->whereNotIn('s.status', ['voided', 'cancelled'])
            ->whereBetween('s.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null || ! empty($targetStoreIds), fn ($q) => $q->whereIn('s.store_id', $storeFilter !== null ? $storeFilter : $targetStoreIds))
            ->select([
                'sl.store_item_id',
                'sl.description_snapshot',
                'sl.qty',
                'sl.line_total_paise',
                'sl.unit_cost_paise',
                's.created_at',
            ])
            ->cursor();

        $cogsByItem = [];
        $cogsDaily = [];
        $totalRevPaise = 0;
        $totalCogsPaise = 0;

        foreach ($saleLines as $sl) {
            $itemId = (string) ($sl->store_item_id ?? '');
            $meta = $itemId !== '' ? ($itemIndex[$itemId] ?? null) : null;
            $qty = (float) $sl->qty;
            $rev = (int) $sl->line_total_paise;
            $unitCost = $sl->unit_cost_paise !== null ? (int) $sl->unit_cost_paise : (int) ($meta['cost_paise'] ?? 0);
            $cogs = (int) round($qty * $unitCost);
            $profit = $rev - $cogs;

            $totalRevPaise += $rev;
            $totalCogsPaise += $cogs;

            $day = Carbon::parse($sl->created_at)->setTimezone($tz)->toDateString();
            $cogsDaily[$day] = $cogsDaily[$day] ?? ['date' => $day, 'revenue_paise' => 0, 'cogs_paise' => 0, 'profit_paise' => 0];
            $cogsDaily[$day]['revenue_paise'] += $rev;
            $cogsDaily[$day]['cogs_paise'] += $cogs;
            $cogsDaily[$day]['profit_paise'] += $profit;

            $key = $itemId !== '' ? $itemId : ('snap:'.(string) $sl->description_snapshot);
            if (! isset($cogsByItem[$key])) {
                $cogsByItem[$key] = [
                    'store_item_id' => $itemId,
                    'name' => $meta['name'] ?? ((string) $sl->description_snapshot ?: 'Item'),
                    'sku' => $meta['sku'] ?? '—',
                    'category' => $meta['category'] ?? 'Uncategorized',
                    'qty_sold' => 0.0,
                    'revenue_paise' => 0,
                    'cogs_paise' => 0,
                    'gross_profit_paise' => 0,
                    'margin_pct' => 0.0,
                ];
            }
            $cogsByItem[$key]['qty_sold'] += $qty;
            $cogsByItem[$key]['revenue_paise'] += $rev;
            $cogsByItem[$key]['cogs_paise'] += $cogs;
            $cogsByItem[$key]['gross_profit_paise'] += $profit;
        }
        ksort($cogsDaily);

        $cogsRows = collect(array_values($cogsByItem))
            ->map(function (array $r): array {
                $r['qty_sold'] = round($r['qty_sold'], 3);
                $r['margin_pct'] = $r['revenue_paise'] > 0 ? round(($r['gross_profit_paise'] / $r['revenue_paise']) * 100, 1) : 0.0;

                return $r;
            })
            ->sortByDesc('revenue_paise')
            ->values();

        $totalGrossProfitPaise = $totalRevPaise - $totalCogsPaise;

        // 7. Purchasing Spend (from purchase_orders in range — streamed via cursor, DB-36)
        $pos = DB::table('purchase_orders as po')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'po.supplier_id')
            ->where('po.tenant_id', $tenantId)
            ->where('po.status', '!=', 'cancelled')
            ->whereBetween('po.created_at', [$ctx->from, $ctx->to])
            ->when($storeFilter !== null || ! empty($targetStoreIds), fn ($q) => $q->whereIn('po.store_id', $storeFilter !== null ? $storeFilter : $targetStoreIds))
            ->select([
                'po.id',
                'po.supplier_id',
                'po.status',
                'po.total_paise',
                'po.paid_paise',
                'po.due_paise',
                'po.created_at',
                DB::raw("COALESCE(sup.name, 'Unknown Supplier') as supplier_name"),
            ])
            ->cursor();

        $totalPoSpend = 0;
        $totalPoPaid = 0;
        $totalPoDue = 0;
        $purchBySupplier = [];
        foreach ($pos as $po) {
            $poTotal = (int) ($po->total_paise ?? 0);
            $poPaid = (int) ($po->paid_paise ?? 0);
            $poDue = (int) ($po->due_paise ?? 0);
            $totalPoSpend += $poTotal;
            $totalPoPaid += $poPaid;
            $totalPoDue += $poDue;
            $sid = (string) ($po->supplier_id ?? 'unknown');
            if (! isset($purchBySupplier[$sid])) {
                $purchBySupplier[$sid] = [
                    'supplier_id' => $sid,
                    'supplier_name' => (string) $po->supplier_name,
                    'po_count' => 0,
                    'received_count' => 0,
                    'total_spend_paise' => 0,
                    'paid_paise' => 0,
                    'due_paise' => 0,
                    'share_pct' => 0.0,
                ];
            }
            $purchBySupplier[$sid]['po_count']++;
            if (in_array((string) $po->status, ['received', 'fully_received', 'closed'], true)) {
                $purchBySupplier[$sid]['received_count']++;
            }
            $purchBySupplier[$sid]['total_spend_paise'] += $poTotal;
            $purchBySupplier[$sid]['paid_paise'] += $poPaid;
            $purchBySupplier[$sid]['due_paise'] += $poDue;
        }
        $purchasingRows = collect(array_values($purchBySupplier))
            ->map(function (array $p) use ($totalPoSpend): array {
                $p['share_pct'] = $totalPoSpend > 0 ? round(($p['total_spend_paise'] / $totalPoSpend) * 100, 1) : 0.0;

                return $p;
            })
            ->sortByDesc('total_spend_paise')
            ->values();

        $wasteRows = collect(array_values($wasteByItem))->sortByDesc('cost_paise')->values()->all();
        $pStockValue = $this->paginateIfRequested($request, $stockValueRows->all());
        $pUsage = $this->paginateIfRequested($request, $usageRows->all());
        $pTurnover = $this->paginateIfRequested($request, $turnoverRows);
        $pForecast = $this->paginateIfRequested($request, $forecastRows);
        $pCogs = $this->paginateIfRequested($request, $cogsRows->all());
        $pWaste = $this->paginateIfRequested($request, $wasteRows);
        $pPurchasing = $this->paginateIfRequested($request, $purchasingRows->all());

        $withPag = static function (array $section, array $paginated): array {
            $section['rows'] = $paginated['rows'];
            if ($paginated['pagination'] !== null) {
                $section['pagination'] = $paginated['pagination'];
            }

            return $section;
        };

        return ApiResponse::ok([
            'range' => [
                'from' => $ctx->from->copy()->setTimezone($ctx->timezone)->toDateString(),
                'to' => $ctx->to->copy()->setTimezone($ctx->timezone)->toDateString(),
                'days' => $daysInRange,
                'store_id' => $ctx->storeId,
                'valuation_method' => $valuationMethod,
                'dead_stock_days' => $deadStockDays,
                'inventory_classification' => $classFilter !== '' ? $classFilter : 'all',
            ],
            'stock_value' => $withPag([
                'kpis' => [
                    'valuation_method' => $valuationMethod,
                    'total_stock_value_paise' => $totalStockValuePaise,
                    'weighted_avg_stock_value_paise' => $totalWeightedAvgValuePaise,
                    'fifo_stock_value_paise' => $totalFifoValuePaise,
                    'total_skus' => count($itemIndex),
                    'in_stock_skus' => $inStockCount,
                    'low_stock_skus' => $lowStockCount,
                    'out_of_stock_skus' => $outOfStockCount,
                    'total_units_on_hand' => round($totalUnitsOnHand, 2),
                ],
                'category_distribution' => $categoryDistribution,
                'top_value_items' => $topValueItems,
            ], $pStockValue),
            'usage' => $withPag([
                'kpis' => [
                    'total_units_out' => round($totalUnitsOut, 2),
                    'total_usage_cost_paise' => $totalUsageCostPaise,
                    'avg_daily_units' => round($totalUnitsOut / $daysInRange, 2),
                    'active_moving_skus' => $usageRows->count(),
                ],
                'daily_trend' => array_values($dailyUsage),
            ], $pUsage),
            'turnover' => $withPag([
                'kpis' => [
                    'avg_turnover_ratio' => $turnoverActiveCount > 0 ? round($turnoverSum / $turnoverActiveCount, 2) : 0.0,
                    'fast_moving_count' => $fastCount,
                    'slow_moving_count' => $slowCount,
                    'dead_stock_count' => $deadCount,
                    'dead_stock_value_paise' => $deadValuePaise,
                ],
                'velocity_pie' => [
                    ['label' => 'Fast Moving', 'count' => $fastCount],
                    ['label' => 'Normal', 'count' => $normalCount],
                    ['label' => 'Slow Moving', 'count' => $slowCount],
                    ['label' => 'Dead Stock', 'count' => $deadCount],
                ],
            ], $pTurnover),
            'forecast' => $withPag([
                'kpis' => [
                    'needs_reorder_count' => $needsReorderCount,
                    'critical_stockout_count' => $criticalCount,
                    'suggested_order_units' => round($suggestedOrderUnits, 0),
                    'estimated_restock_cost_paise' => $estimatedRestockCostPaise,
                ],
            ], $pForecast),
            'cogs_margin' => $withPag([
                'kpis' => [
                    'revenue_paise' => $totalRevPaise,
                    'cogs_paise' => $totalCogsPaise,
                    'gross_profit_paise' => $totalGrossProfitPaise,
                    'gross_margin_pct' => $totalRevPaise > 0 ? round(($totalGrossProfitPaise / $totalRevPaise) * 100, 1) : 0.0,
                ],
                'daily_trend' => array_values($cogsDaily),
            ], $pCogs),
            'waste' => $withPag([
                'kpis' => [
                    'total_waste_units' => round($totalWasteUnits, 2),
                    'total_waste_cost_paise' => $totalWasteCostPaise,
                    'waste_events_count' => $wasteEventsCount,
                    'shrinkage_pct_of_stock' => $totalStockValuePaise > 0 ? round(($totalWasteCostPaise / $totalStockValuePaise) * 100, 2) : 0.0,
                ],
                'by_reason' => array_values($wasteByReason),
            ], $pWaste),
            'purchasing' => $withPag([
                'kpis' => [
                    'total_po_spend_paise' => $totalPoSpend,
                    'total_paid_paise' => $totalPoPaid,
                    'total_due_paise' => $totalPoDue,
                    'po_count' => $pos->count(),
                    'suppliers_engaged' => $purchasingRows->count(),
                ],
                'spend_by_supplier' => $purchasingRows->take(10)->values(),
            ], $pPurchasing),
        ]);
    }

    /**
     * Optional backward-compatible pagination for report row lists.
     * When neither `page` nor `per_page` is provided, returns the full array and `pagination => null`
     * so existing Web Console consumers remain unchanged; when supplied (e.g. by pos_app), slices
     * cleanly and attaches standard pagination metadata.
     *
     * @param  list<mixed>  $items
     * @return array{rows: list<mixed>, pagination: array{page: int, per_page: int, total: int, last_page: int, has_more: bool}|null}
     */
    private function paginateIfRequested(Request $request, array $items): array
    {
        $hasPage = $request->query->has('page') && trim((string) $request->query('page', '')) !== '';
        $hasPerPage = $request->query->has('per_page') && trim((string) $request->query('per_page', '')) !== '';
        if (! $hasPage && ! $hasPerPage) {
            return ['rows' => array_values($items), 'pagination' => null];
        }

        $total = count($items);
        $perPage = max(1, min(200, (int) $request->query('per_page', 50)));
        $page = max(1, (int) $request->query('page', 1));
        $lastPage = max(1, (int) ceil($total / $perPage));
        $offset = ($page - 1) * $perPage;

        return [
            'rows' => array_slice(array_values($items), $offset, $perPage),
            'pagination' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => $lastPage,
                'has_more' => $page < $lastPage,
            ],
        ];
    }

    /**
     * Resolve effective store IDs for the current actor and report filters (CRIT-08).
     * Returns `null` ONLY for unrestricted (tenant-wide) actors with no explicit location filter.
     * Returns a `list<string>` (including `[]` for 0-role fail-closed staff) for branch-scoped actors.
     *
     * @return list<string>|null
     */
    private function resolveStoreFilter(Request $request, ReportingContext $ctx): ?array
    {
        $assignedStoreIds = $request->user()
            ? app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $ctx->tenantId)
            : null;

        if ($assignedStoreIds !== null) {
            if ($ctx->storeId !== null || $ctx->locationType !== 'all') {
                return array_values(array_intersect($ctx->storeIds, $assignedStoreIds));
            }

            return array_values($assignedStoreIds);
        }

        if ($ctx->storeId !== null || $ctx->locationType !== 'all') {
            return array_values($ctx->storeIds);
        }

        return null;
    }
}
