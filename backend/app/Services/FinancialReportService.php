<?php

namespace App\Services;

use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class FinancialReportService
{
    /**
     * Generate Profit and Loss statement for the tenant within the given period.
     */
    public function profitAndLoss(string $tenantId, Carbon $start, Carbon $end): array
    {
        // 1. Revenue (FLOW-32: single SQL aggregate, exclude cancelled/voided, net tax-exclusive revenue minus returns)
        $salesAgg = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['voided', 'cancelled'])
            ->whereBetween('created_at', [$start, $end])
            ->selectRaw('
                COUNT(*) as sales_count,
                COALESCE(SUM(total_paise), 0) as gross_billed_paise,
                COALESCE(SUM(discount_paise), 0) as total_discount_paise,
                COALESCE(SUM(COALESCE(cgst_paise, 0) + COALESCE(sgst_paise, 0) + COALESCE(igst_paise, 0) + COALESCE(cess_paise, 0)), 0) as total_tax_paise
            ')
            ->first();

        $salesCount = (int) ($salesAgg->sales_count ?? 0);
        $grossBilled = (int) ($salesAgg->gross_billed_paise ?? 0);
        $totalDiscount = (int) ($salesAgg->total_discount_paise ?? 0);
        $totalTax = (int) ($salesAgg->total_tax_paise ?? 0);

        $returnsExTax = 0;
        if (Schema::hasTable('sale_credit_notes')) {
            if (Schema::hasTable('sale_credit_note_lines')) {
                $returnsExTax = (int) DB::table('sale_credit_note_lines as cnl')
                    ->join('sale_credit_notes as cn', 'cn.id', '=', 'cnl.credit_note_id')
                    ->join('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
                    ->where('cn.tenant_id', $tenantId)
                    ->whereBetween('cn.created_at', [$start, $end])
                    ->selectRaw('COALESCE(SUM(CASE WHEN sl.qty > 0 THEN ROUND(sl.taxable_paise * cnl.qty / sl.qty) ELSE cnl.total_paise END), 0) as total')
                    ->value('total');
            } else {
                $returnsExTax = (int) DB::table('sale_credit_notes')
                    ->where('tenant_id', $tenantId)
                    ->whereBetween('created_at', [$start, $end])
                    ->sum('total_paise');
            }
        }

        $revenue = max(0, max(0, $grossBilled - $totalTax) - $returnsExTax);

        // 2. Cost of Goods Sold (COGS) — prefer immutable sale_lines.unit_cost_paise over mutable store_items.cost_paise, net of returns
        $hasUnitCostCol = Schema::hasColumn('sale_lines', 'unit_cost_paise');
        $costExpr = $hasUnitCostCol
            ? 'COALESCE(sale_lines.unit_cost_paise, store_items.cost_paise, 0)'
            : 'COALESCE(store_items.cost_paise, 0)';

        $grossCogs = (int) DB::table('sale_lines')
            ->join('sales', 'sale_lines.sale_id', '=', 'sales.id')
            ->leftJoin('store_items', 'sale_lines.store_item_id', '=', 'store_items.id')
            ->where('sales.tenant_id', $tenantId)
            ->whereNotIn('sales.status', ['voided', 'cancelled'])
            ->whereBetween('sales.created_at', [$start, $end])
            ->selectRaw("COALESCE(SUM(sale_lines.qty * {$costExpr}), 0) as total")
            ->value('total');

        $returnedCogs = 0;
        if (Schema::hasTable('sale_credit_note_lines') && Schema::hasTable('sale_credit_notes')) {
            $returnedCogs = (int) DB::table('sale_credit_note_lines as cnl')
                ->join('sale_credit_notes as cn', 'cn.id', '=', 'cnl.credit_note_id')
                ->join('sale_lines', 'sale_lines.id', '=', 'cnl.sale_line_id')
                ->leftJoin('store_items', 'sale_lines.store_item_id', '=', 'store_items.id')
                ->where('cn.tenant_id', $tenantId)
                ->whereBetween('cn.created_at', [$start, $end])
                ->selectRaw("COALESCE(SUM(cnl.qty * {$costExpr}), 0) as total")
                ->value('total');
        }
        $cogs = max(0, $grossCogs - $returnedCogs);

        // 3. Operating Expenses
        $expenses = 0;
        if (Schema::hasTable('expenses')) {
            $expenses = (int) DB::table('expenses')
                ->where('tenant_id', $tenantId)
                ->whereBetween('expense_date', [$start, $end])
                ->sum('amount_paise');
        }

        // 4. Staff Salaries / Payroll
        $salaries = 0;
        if (Schema::hasTable('staff_salaries')) {
            $salaries = (int) DB::table('staff_salaries')
                ->where('tenant_id', $tenantId)
                ->whereBetween('salary_month', [$start, $end])
                ->sum('amount_paise');
        } elseif (Schema::hasTable('hrm_payrolls')) {
            $salaries = (int) DB::table('hrm_payrolls')
                ->where('tenant_id', $tenantId)
                ->where('status', 'paid')
                ->whereBetween(DB::raw('COALESCE(paid_at, created_at)'), [$start, $end])
                ->sum('net_pay_paise');
        }

        $grossProfit = $revenue - $cogs;
        $netProfit = $grossProfit - $expenses - $salaries;

        $grossMarginPercent = $revenue > 0 ? round(($grossProfit / $revenue) * 100, 2) : 0.0;
        $netMarginPercent = $revenue > 0 ? round(($netProfit / $revenue) * 100, 2) : 0.0;

        return [
            'period' => [
                'start' => $start->toIso8601String(),
                'end' => $end->toIso8601String(),
            ],
            'sales_count' => $salesCount,
            'revenue_paise' => $revenue,
            'returns_paise' => $returnsExTax,
            'total_discount_paise' => $totalDiscount,
            'total_tax_paise' => $totalTax,
            'cogs_paise' => $cogs,
            'gross_profit_paise' => $grossProfit,
            'gross_margin_percent' => $grossMarginPercent,
            'operating_expenses_paise' => $expenses,
            'staff_costs_paise' => $salaries,
            'net_profit_paise' => $netProfit,
            'net_margin_percent' => $netMarginPercent,
        ];
    }

    /**
     * Generate Cash Flow statement.
     */
    public function cashFlow(string $tenantId, Carbon $start, Carbon $end): array
    {
        // 1. Inflows from sales payments (exclude khata credit; khata cash/UPI repayments are added separately below)
        $cashInflow = 0;
        $digitalInflow = 0;

        if (Schema::hasTable('sale_payments')) {
            $cashPayments = DB::table('sale_payments')
                ->join('sales', 'sale_payments.sale_id', '=', 'sales.id')
                ->where('sales.tenant_id', $tenantId)
                ->whereNotIn('sales.status', ['voided', 'cancelled'])
                ->whereBetween('sale_payments.created_at', [$start, $end])
                ->where('sale_payments.method', 'cash')
                ->selectRaw('COALESCE(SUM(CASE WHEN (sale_payments.amount_paise - COALESCE(sale_payments.change_paise, 0)) > 0 THEN (sale_payments.amount_paise - COALESCE(sale_payments.change_paise, 0)) ELSE 0 END), 0) as total')
                ->value('total');

            $cashInflow = (int) $cashPayments;

            $digitalPayments = DB::table('sale_payments')
                ->join('sales', 'sale_payments.sale_id', '=', 'sales.id')
                ->where('sales.tenant_id', $tenantId)
                ->whereNotIn('sales.status', ['voided', 'cancelled'])
                ->whereBetween('sale_payments.created_at', [$start, $end])
                ->whereNotIn(DB::raw('LOWER(sale_payments.method)'), ['cash', 'khata', 'wallet', 'gift_voucher'])
                ->selectRaw('COALESCE(SUM(sale_payments.amount_paise), 0) as total')
                ->value('total');

            $digitalInflow = (int) $digitalPayments;
        }

        $khataCashIn = 0;
        $khataDigitalIn = 0;
        if (Schema::hasTable('khata_entries')) {
            $khataQ = DB::table('khata_entries')
                ->where('tenant_id', $tenantId)
                ->where('direction', 'collect')
                ->whereBetween('created_at', [$start, $end]);
            if (Schema::hasColumn('khata_entries', 'source')) {
                $khataQ->where('source', '!=', 'return_reversal');
            }
            if (Schema::hasColumn('khata_entries', 'payment_method')) {
                $rows = $khataQ->get(['amount_paise', 'payment_method']);
                foreach ($rows as $kr) {
                    if (strtolower((string) ($kr->payment_method ?? 'cash')) === 'cash') {
                        $khataCashIn += (int) $kr->amount_paise;
                    } else {
                        $khataDigitalIn += (int) $kr->amount_paise;
                    }
                }
            } else {
                $khataCashIn = (int) $khataQ->sum('amount_paise');
            }
            $cashInflow += $khataCashIn;
            $digitalInflow += $khataDigitalIn;
        }

        $franchiseInflow = 0;
        if (Schema::hasTable('franchise_payments')) {
            $franchiseInflow = (int) DB::table('franchise_payments')
                ->where('tenant_id', $tenantId)
                ->where('status', 'paid')
                ->whereBetween('paid_at', [$start, $end])
                ->sum('amount_paise');
            $digitalInflow += $franchiseInflow;
        }

        $totalInflows = $cashInflow + $digitalInflow;

        // 2. Outflows (actual supplier cash settlements, expenses, payrolls)
        $purchasesOutflow = 0;
        if (Schema::hasTable('supplier_payments')) {
            $purchasesOutflow += (int) DB::table('supplier_payments')
                ->where('tenant_id', $tenantId)
                ->whereBetween('created_at', [$start, $end])
                ->sum('amount_paise');
        }
        if ($purchasesOutflow === 0 && Schema::hasTable('supplier_ledger_entries')) {
            $purchasesOutflow = (int) DB::table('supplier_ledger_entries')
                ->where('tenant_id', $tenantId)
                ->where('direction', 'debit')
                ->whereBetween('created_at', [$start, $end])
                ->sum('amount_paise');
        }

        $expenses = 0;
        if (Schema::hasTable('expenses')) {
            $expenses = (int) DB::table('expenses')
                ->where('tenant_id', $tenantId)
                ->whereBetween('expense_date', [$start, $end])
                ->sum('amount_paise');
        }

        $salaries = 0;
        if (Schema::hasTable('staff_salaries')) {
            $salaries = (int) DB::table('staff_salaries')
                ->where('tenant_id', $tenantId)
                ->whereBetween('salary_month', [$start, $end])
                ->sum('amount_paise');
        } elseif (Schema::hasTable('hrm_payrolls')) {
            $salaries = (int) DB::table('hrm_payrolls')
                ->where('tenant_id', $tenantId)
                ->where('status', 'paid')
                ->whereBetween(DB::raw('COALESCE(paid_at, created_at)'), [$start, $end])
                ->sum('net_pay_paise');
        }

        $totalOutflows = $purchasesOutflow + $expenses + $salaries;
        $netCashFlow = $totalInflows - $totalOutflows;

        return [
            'period' => [
                'start' => $start->toIso8601String(),
                'end' => $end->toIso8601String(),
            ],
            'inflows' => [
                'cash_sales_paise' => $cashInflow,
                'digital_sales_paise' => $digitalInflow,
                'khata_collections_paise' => $khataCashIn + $khataDigitalIn,
                'franchise_receipts_paise' => $franchiseInflow,
                'total_paise' => $totalInflows,
            ],
            'outflows' => [
                'purchases_paise' => $purchasesOutflow,
                'operating_expenses_paise' => $expenses,
                'staff_salaries_paise' => $salaries,
                'total_paise' => $totalOutflows,
            ],
            'net_cash_flow_paise' => $netCashFlow,
        ];
    }

    /**
     * Generate Balance Sheet snapshot.
     */
    public function balanceSheet(string $tenantId, Carbon $asOfDate): array
    {
        // 1. Assets: Inventory Value
        $inventoryValue = 0;
        if (Schema::hasTable('stock_balances')) {
            $inventoryValue = (int) DB::table('stock_balances')
                ->join('store_items', 'stock_balances.store_item_id', '=', 'store_items.id')
                ->where('store_items.tenant_id', $tenantId)
                ->whereNull('store_items.deleted_at')
                ->where('stock_balances.on_hand', '>', 0)
                ->selectRaw('COALESCE(SUM(stock_balances.on_hand * store_items.cost_paise), 0) as total')
                ->value('total');
        }

        // 2. Accounts Receivable (Khata outstanding + unpaid franchise dues)
        $receivables = 0;
        if (Schema::hasTable('khata_entries')) {
            $charges = (int) DB::table('khata_entries')
                ->where('tenant_id', $tenantId)
                ->where('created_at', '<=', $asOfDate)
                ->where('direction', 'charge')
                ->sum('amount_paise');
            $collects = (int) DB::table('khata_entries')
                ->where('tenant_id', $tenantId)
                ->where('created_at', '<=', $asOfDate)
                ->where('direction', 'collect')
                ->sum('amount_paise');
            $receivables = max(0, $charges - $collects);
        } elseif (Schema::hasTable('customers')) {
            $receivables = (int) DB::table('customers')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->sum('khata_balance_paise');
        }
        if (Schema::hasTable('franchise_payments')) {
            $receivables += (int) DB::table('franchise_payments')
                ->where('tenant_id', $tenantId)
                ->whereIn('status', ['pending', 'overdue', 'pending_verification'])
                ->where('created_at', '<=', $asOfDate)
                ->sum('amount_paise');
        }

        // 3. Accounts Payable (Suppliers)
        $payables = 0;
        if (Schema::hasTable('supplier_ledger_entries')) {
            $credits = (int) DB::table('supplier_ledger_entries')
                ->where('tenant_id', $tenantId)
                ->where('created_at', '<=', $asOfDate)
                ->where('direction', 'credit')
                ->sum('amount_paise');
            $debits = (int) DB::table('supplier_ledger_entries')
                ->where('tenant_id', $tenantId)
                ->where('created_at', '<=', $asOfDate)
                ->where('direction', 'debit')
                ->sum('amount_paise');
            $payables = max(0, $credits - $debits);
        }

        $totalAssets = $inventoryValue + $receivables;
        $totalLiabilities = $payables;
        $equity = $totalAssets - $totalLiabilities;

        return [
            'as_of_date' => $asOfDate->toIso8601String(),
            'assets' => [
                'inventory_value_paise' => $inventoryValue,
                'accounts_receivable_paise' => $receivables,
                'total_assets_paise' => $totalAssets,
            ],
            'liabilities' => [
                'accounts_payable_paise' => $payables,
                'total_liabilities_paise' => $totalLiabilities,
            ],
            'equity_paise' => $equity,
        ];
    }
}
