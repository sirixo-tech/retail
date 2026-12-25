"use client";

import { formatInr } from "@selfx/types";
import { DatePicker } from "@selfx/ui";
import {
  Plus,
  RotateCcw,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  getCsrfToken,
  ReportShell,
  SimpleBarChart,
  SimpleDonutChart,
  useReportContext,
} from "../components/report-shell";
import type { ReportExportPayload } from "../report-export";

interface CustomBuilder {
  grossSales: boolean;
  cogs: boolean;
  cogsMethod: "fifo" | "avg";
  expenses: boolean;
  payroll: boolean;
  salesReturn: boolean;
  purchasesReturn: boolean;
  taxesCollected: boolean;
}

const DEFAULT_BUILDER: CustomBuilder = {
  grossSales: true,
  cogs: true,
  cogsMethod: "avg",
  expenses: true,
  payroll: true,
  salesReturn: true,
  purchasesReturn: false,
  taxesCollected: false,
};

export default function ProfitLossPage() {
  const ctx = useReportContext();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);
  const [builder, setBuilder] = useState<CustomBuilder>(DEFAULT_BUILDER);

  // Add Expense Modal state
  const [expOpen, setExpOpen] = useState(false);
  const [expCats, setExpCats] = useState<Array<{ id: string; name: string }>>([]);
  const [expForm, setExpForm] = useState({
    expense_category_id: "",
    amount_rupees: "",
    payment_mode: "cash",
    expense_date: new Date().toISOString().slice(0, 10),
    notes: "",
  });
  const [savingExp, setSavingExp] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("selfx_pnl_custom_builder");
      if (saved) setBuilder({ ...DEFAULT_BUILDER, ...JSON.parse(saved) });
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("selfx_pnl_custom_builder", JSON.stringify(builder));
    } catch {}
  }, [builder]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/reports/v2/profit-loss?${ctx.queryString}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load Profit & Loss report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading Profit & Loss.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openExpenseModal() {
    setExpOpen(true);
    const res = await fetch("/api/v1/expense-categories", { credentials: "include" }).catch(() => null);
    if (res?.ok) {
      const b = await res.json();
      const list = Array.isArray(b?.data) ? b.data : [];
      setExpCats(list);
      if (list[0] && !expForm.expense_category_id) {
        setExpForm((f) => ({ ...f, expense_category_id: list[0].id }));
      }
    }
  }

  async function submitExpense(e: FormEvent) {
    e.preventDefault();
    const paise = Math.round(Number(expForm.amount_rupees || 0) * 100);
    if (paise <= 0 || !expForm.expense_category_id || !expForm.expense_date) return;
    setSavingExp(true);
    try {
      const res = await fetch("/api/v1/expenses", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          expense_category_id: expForm.expense_category_id,
          store_id: ctx.storeId === "ALL" ? null : ctx.storeId,
          amount_paise: paise,
          payment_mode: expForm.payment_mode,
          expense_date: expForm.expense_date,
          notes: expForm.notes,
        }),
      });
      if (res.ok) {
        setExpOpen(false);
        setExpForm((f) => ({ ...f, amount_rupees: "", notes: "" }));
        void load();
      }
    } finally {
      setSavingExp(false);
    }
  }

  const s = data?.summary ?? {};
  const add = data?.additional_info ?? {};
  const cf = data?.cash_flow_summary ?? {};
  const cogsVal = builder.cogsMethod === "fifo" ? (s.cogs_fifo_paise ?? 0) : (s.cogs_avg_paise ?? 0);
  const activeNetProfitPaise =
    builder.cogsMethod === "fifo" ? (s.net_profit_fifo_paise ?? 0) : (s.net_profit_avg_paise ?? 0);
  const activeNetMarginPct =
    builder.cogsMethod === "fifo" ? (s.net_margin_fifo_pct ?? 0) : (s.net_margin_avg_pct ?? 0);

  // s.gross_sales_paise is already ex-GST (tax-exclusive) from ReportsV2Controller::computePnlWindow.
  // Toggling taxesCollected adds collected GST back for a tax-inclusive view instead of double-subtracting it.
  const customProfitPaise = useMemo(() => {
    let total = 0;
    if (builder.grossSales) total += s.gross_sales_paise ?? 0;
    if (builder.cogs) total -= cogsVal;
    if (builder.expenses) total -= s.expenses_paise ?? 0;
    if (builder.payroll) total -= s.payroll_paise ?? 0;
    if (builder.salesReturn) total -= s.sales_return_paise ?? 0;
    if (builder.purchasesReturn) total += add.purchases_return_paise ?? 0;
    if (builder.taxesCollected) total += add.taxes_collected_paise ?? 0;
    return total;
  }, [builder, s, add, cogsVal]);

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const methodLabel = builder.cogsMethod === "fifo" ? "FIFO" : "Average Cost";
    const expenseRows: string[][] = (data.expenses_by_category ?? []).map((e: any) => [
      `Expense — ${String(e.category ?? "Uncategorized")}`,
      formatInr(-(Number(e.amount_paise) || 0)),
    ]);
    const incomeStatementRows: string[][] = [
      [`Gross Sales (excl. GST, ${s.sales_count ?? 0} bills)`, formatInr(s.gross_sales_paise ?? 0)],
      [`Sales Return (${s.sales_return_count ?? 0})`, formatInr(-(s.sales_return_paise ?? 0))],
      ["Net Revenue", formatInr(s.net_revenue_paise ?? 0)],
      [`Cost of Goods Sold (${methodLabel})`, formatInr(-cogsVal)],
      [
        `Gross Profit (${builder.cogsMethod === "fifo" ? (s.gross_margin_fifo_pct ?? 0) : (s.gross_margin_avg_pct ?? 0)}%)`,
        formatInr((s.net_revenue_paise ?? 0) - cogsVal),
      ],
      ...expenseRows,
      ["Total Operating Expenses", formatInr(-(s.expenses_paise ?? 0))],
      ["Payroll", formatInr(-(s.payroll_paise ?? 0))],
      [`Net Profit (${methodLabel} · ${activeNetMarginPct}%)`, formatInr(activeNetProfitPaise)],
      [`Net Profit (FIFO · ${s.net_margin_fifo_pct ?? 0}%)`, formatInr(s.net_profit_fifo_paise ?? 0)],
      [`Net Profit (Average Cost · ${s.net_margin_avg_pct ?? 0}%)`, formatInr(s.net_profit_avg_paise ?? 0)],
      [`Custom Profit (${methodLabel})`, formatInr(customProfitPaise)],
    ];

    const sections: ReportExportPayload["sections"] = [
      {
        heading: "Income Statement",
        headers: ["Line Item", "Amount"],
        rows: incomeStatementRows,
      },
      {
        heading: "Additional Tax & Commercial Information",
        headers: ["Metric", "Amount"],
        rows: [
          ["Taxes Collected (Sales)", formatInr(add.taxes_collected_paise ?? 0)],
          ["Taxes Paid (Purchases)", formatInr(add.taxes_paid_purchases_paise ?? 0)],
          ["Discounts Given (Sales)", formatInr(add.discounts_given_paise ?? 0)],
          ["Discounts Received (Purchases)", formatInr(add.discounts_received_paise ?? 0)],
          ["Shipping Paid (Purchases)", formatInr(add.shipping_paid_paise ?? 0)],
          ["Purchases Return", formatInr(add.purchases_return_paise ?? 0)],
        ],
      },
      {
        heading: "Documents Summary",
        headers: ["Document Type", "Count", "Amount"],
        rows: (data.documents ?? []).map((doc: any) => [
          String(doc.label ?? ""),
          String(doc.count ?? 0),
          formatInr(doc.amount_paise ?? 0),
        ]),
      },
      {
        heading: "Cash Flow Snapshot",
        headers: ["Metric", "Amount"],
        rows: [
          ["Net Revenue", formatInr(cf.revenue_paise ?? 0)],
          ["Payments Received", formatInr(cf.payments_received_paise ?? 0)],
          ["Payments Sent", formatInr(cf.payments_sent_paise ?? 0)],
          ["Operating Expenses", formatInr(cf.expenses_paise ?? 0)],
          ["Payroll", formatInr(cf.payroll_paise ?? 0)],
        ],
      },
    ];

    if (Array.isArray(data.daily_trend) && data.daily_trend.length > 0) {
      sections.push({
        heading: "Daily P&L Trend",
        headers: ["Date", "Sales", "Purchases", "Returns", "Expenses"],
        rows: data.daily_trend.map((d: any) => [
          String(d.date ?? ""),
          formatInr(d.sales_paise ?? 0),
          formatInr(d.purchases_paise ?? 0),
          formatInr(d.returns_paise ?? 0),
          formatInr(d.expenses_paise ?? 0),
        ]),
      });
    }

    return {
      filterSummary: [`COGS Valuation: ${methodLabel}`],
      kpis: [
        { label: `Custom Profit (${methodLabel})`, value: formatInr(customProfitPaise) },
        { label: `Net Profit (FIFO · ${s.net_margin_fifo_pct ?? 0}%)`, value: formatInr(s.net_profit_fifo_paise ?? 0) },
        { label: `Net Profit (Average Cost · ${s.net_margin_avg_pct ?? 0}%)`, value: formatInr(s.net_profit_avg_paise ?? 0) },
        { label: "Net Revenue", value: formatInr(s.net_revenue_paise ?? 0) },
      ],
      sections,
    };
  }, [data, builder.cogsMethod, s, add, cf, cogsVal, activeNetProfitPaise, activeNetMarginPct, customProfitPaise]);

  return (
    <ReportShell
      title="Profit and Loss"
      breadcrumb="Profit and Loss"
      slug="profit-and-loss"
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      exportPayload={exportPayload}
      extraActions={
        <button
          type="button"
          onClick={() => void openExpenseModal()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          Record Expense
        </button>
      }
    >
      {/* 3 Hero Gradient Cards (Image 8) */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex items-center gap-4 rounded-2xl bg-gradient-to-r from-violet-800 to-violet-600 p-5 text-white shadow-sm">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-white/15">
            <SlidersHorizontal className="h-6 w-6" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-white/80">Custom Profit</p>
            <p className="num mt-0.5 text-2xl font-bold">{formatInr(customProfitPaise)}</p>
            <p className="mt-1 truncate text-[11px] text-white/75">
              Live customizable formula ({builder.cogsMethod === "fifo" ? "FIFO" : "Average Cost"})
            </p>
          </div>
        </div>

        <div
          className={`flex items-center gap-4 rounded-2xl p-5 text-white shadow-sm ${
            (s.net_profit_fifo_paise ?? 0) >= 0
              ? "bg-gradient-to-r from-emerald-600 to-teal-500"
              : "bg-gradient-to-r from-rose-600 to-orange-500"
          }`}
        >
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-white/15">
            {(s.net_profit_fifo_paise ?? 0) >= 0 ? <TrendingUp className="h-6 w-6" /> : <TrendingDown className="h-6 w-6" />}
          </span>
          <div>
            <p className="text-xs font-medium text-white/85">Net Profit</p>
            <p className="num mt-0.5 text-2xl font-bold">{formatInr(s.net_profit_fifo_paise ?? 0)}</p>
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-white/80">
              FIFO · Margin {s.net_margin_fifo_pct ?? 0}%
            </p>
          </div>
        </div>

        <div
          className={`flex items-center gap-4 rounded-2xl p-5 text-white shadow-sm ${
            (s.net_profit_avg_paise ?? 0) >= 0
              ? "bg-gradient-to-r from-indigo-600 to-blue-500"
              : "bg-gradient-to-r from-orange-600 to-red-500"
          }`}
        >
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-white/15">
            {(s.net_profit_avg_paise ?? 0) >= 0 ? <TrendingUp className="h-6 w-6" /> : <TrendingDown className="h-6 w-6" />}
          </span>
          <div>
            <p className="text-xs font-medium text-white/85">Net Profit</p>
            <p className="num mt-0.5 text-2xl font-bold">{formatInr(s.net_profit_avg_paise ?? 0)}</p>
            <p className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-white/80">
              AVERAGE COST · Margin {s.net_margin_avg_pct ?? 0}%
            </p>
          </div>
        </div>
      </div>

      {/* Customize Profit Interactive Builder (Image 8) */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-ink">Customize Profit</h2>
            <p className="text-xs text-muted">Choose which components are added or subtracted to build your profit figure.</p>
          </div>
          <button
            type="button"
            onClick={() => setBuilder(DEFAULT_BUILDER)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset to default
          </button>
        </div>

        <div className="mt-4 grid gap-5 lg:grid-cols-12">
          <div className="space-y-2.5 lg:col-span-7">
            {(
              [
                ["grossSales", "+", "Gross Sales (excl. GST)", s.gross_sales_paise ?? 0],
                ["cogs", "−", "Cost of Goods Sold", cogsVal],
                ["expenses", "−", "Operating Expenses", s.expenses_paise ?? 0],
                ["payroll", "−", "Payroll", s.payroll_paise ?? 0],
                ["salesReturn", "−", "Sales Return", s.sales_return_paise ?? 0],
                ["purchasesReturn", "+", "Purchases Return", add.purchases_return_paise ?? 0],
                ["taxesCollected", "+", "Taxes Collected (add back for tax-incl.)", add.taxes_collected_paise ?? 0],
              ] as const
            ).map(([key, sign, label, val]) => (
              <div key={key} className="flex items-center justify-between gap-3 rounded-xl px-2 py-1.5 hover:bg-bg/50">
                <label className="flex items-center gap-2.5 text-xs font-medium text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(builder[key])}
                    onChange={() => setBuilder((b) => ({ ...b, [key]: !b[key] }))}
                  />
                  <span className={`inline-flex size-5 items-center justify-center rounded-md text-xs font-bold ${sign === "+" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
                    {sign}
                  </span>
                  <span>{label}</span>
                  {key === "cogs" ? (
                    <span className="ml-2 inline-flex rounded-lg border border-line bg-bg p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={(e) => { e.preventDefault(); setBuilder((b) => ({ ...b, cogsMethod: "fifo" })); }}
                        className={`rounded-md px-2 py-0.5 font-semibold cursor-pointer ${builder.cogsMethod === "fifo" ? "bg-accent text-white" : "text-muted"}`}
                      >
                        FIFO
                      </button>
                      <button
                        type="button"
                        onClick={(e) => { e.preventDefault(); setBuilder((b) => ({ ...b, cogsMethod: "avg" })); }}
                        className={`rounded-md px-2 py-0.5 font-semibold cursor-pointer ${builder.cogsMethod === "avg" ? "bg-accent text-white" : "text-muted"}`}
                      >
                        Average Cost
                      </button>
                    </span>
                  ) : null}
                </label>
                <span className="num text-xs font-bold text-ink">{formatInr(val)}</span>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-dashed border-line bg-bg/40 p-4 lg:col-span-5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Profit Formula</p>
            <div className="mt-3 space-y-2 text-xs">
              {builder.grossSales ? <div className="flex justify-between"><span>Gross Sales (excl. GST)</span><span className="num font-semibold text-emerald-600">+ {formatInr(s.gross_sales_paise ?? 0)}</span></div> : null}
              {builder.cogs ? <div className="flex justify-between"><span>Cost of Goods Sold</span><span className="num font-semibold text-rose-600">− {formatInr(cogsVal)}</span></div> : null}
              {builder.expenses ? <div className="flex justify-between"><span>Operating Expenses</span><span className="num font-semibold text-rose-600">− {formatInr(s.expenses_paise ?? 0)}</span></div> : null}
              {builder.payroll ? <div className="flex justify-between"><span>Payroll</span><span className="num font-semibold text-rose-600">− {formatInr(s.payroll_paise ?? 0)}</span></div> : null}
              {builder.salesReturn ? <div className="flex justify-between"><span>Sales Return</span><span className="num font-semibold text-rose-600">− {formatInr(s.sales_return_paise ?? 0)}</span></div> : null}
              {builder.purchasesReturn ? <div className="flex justify-between"><span>Purchases Return</span><span className="num font-semibold text-emerald-600">+ {formatInr(add.purchases_return_paise ?? 0)}</span></div> : null}
              {builder.taxesCollected ? <div className="flex justify-between"><span>Taxes Collected (incl.)</span><span className="num font-semibold text-emerald-600">+ {formatInr(add.taxes_collected_paise ?? 0)}</span></div> : null}
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-sm font-bold">
              <span className="text-ink">Custom Profit</span>
              <span className={`num ${customProfitPaise >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                {formatInr(customProfitPaise)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Income Statement (Image 9) */}
      <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted">Income Statement</h2>
        <div className="space-y-2 text-xs">
          <div className="flex justify-between py-1"><span>Gross Sales ({s.sales_count ?? 0})</span><span className="num font-semibold">{formatInr(s.gross_sales_paise ?? 0)}</span></div>
          <div className="flex justify-between py-1"><span>Sales Return ({s.sales_return_count ?? 0})</span><span className="num font-semibold text-rose-600">− {formatInr(s.sales_return_paise ?? 0)}</span></div>
          <div className="flex justify-between border-t border-line py-2 text-sm font-bold"><span>Net Revenue</span><span className="num">{formatInr(s.net_revenue_paise ?? 0)}</span></div>

          <div className="flex justify-between pt-3 py-1"><span>Cost of Goods Sold ({builder.cogsMethod === "fifo" ? "FIFO" : "Average Cost"})</span><span className="num font-semibold text-rose-600">− {formatInr(cogsVal)}</span></div>
          <div className="flex justify-between border-t border-line py-2 text-sm font-bold">
            <span>Gross Profit <span className="ml-1 text-xs font-medium text-muted">{builder.cogsMethod === "fifo" ? s.gross_margin_fifo_pct : s.gross_margin_avg_pct}%</span></span>
            <span className="num text-emerald-600">{formatInr((s.net_revenue_paise ?? 0) - cogsVal)}</span>
          </div>

          <div className="pt-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Operating Expenses</p>
            {(data?.expenses_by_category ?? []).map((e: any) => (
              <div key={e.category} className="flex justify-between py-1 pl-3">
                <span className="text-muted">{e.category}</span>
                <span className="num text-rose-600">− {formatInr(e.amount_paise)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-line py-1.5 font-bold"><span>Total Expenses</span><span className="num text-rose-600">− {formatInr(s.expenses_paise ?? 0)}</span></div>
            <div className="flex justify-between py-1.5 font-bold"><span>Payroll</span><span className="num text-rose-600">− {formatInr(s.payroll_paise ?? 0)}</span></div>
          </div>

          <div className={`mt-2 flex items-center justify-between rounded-xl px-4 py-3 text-sm font-bold ${activeNetProfitPaise >= 0 ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200" : "bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200"}`}>
            <span>
              Net Profit ({builder.cogsMethod === "fifo" ? "FIFO" : "Average Cost"} · {activeNetMarginPct}%)
            </span>
            <span className="num">{formatInr(activeNetProfitPaise)}</span>
          </div>
        </div>

        {/* Additional Information (Image 10) */}
        <div className="grid gap-3 border-t border-line pt-4 text-xs sm:grid-cols-2">
          <div className="flex justify-between"><span>Taxes Collected (Sales)</span><span className="num font-semibold">{formatInr(add.taxes_collected_paise ?? 0)}</span></div>
          <div className="flex justify-between"><span>Taxes Paid (Purchases)</span><span className="num font-semibold">{formatInr(add.taxes_paid_purchases_paise ?? 0)}</span></div>
          <div className="flex justify-between"><span>Discounts Given (Sales)</span><span className="num font-semibold">{formatInr(add.discounts_given_paise ?? 0)}</span></div>
          <div className="flex justify-between"><span>Discounts Received (Purchases)</span><span className="num font-semibold">{formatInr(add.discounts_received_paise ?? 0)}</span></div>
          <div className="flex justify-between"><span>Shipping Paid (Purchases)</span><span className="num font-semibold">{formatInr(add.shipping_paid_paise ?? 0)}</span></div>
          <div className="flex justify-between"><span>Purchases Return</span><span className="num font-semibold">{formatInr(add.purchases_return_paise ?? 0)}</span></div>
        </div>
      </div>

      {/* Documents & Cash Flow Summary Cards (Image 10) */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {(data?.documents ?? []).map((doc: any) => (
          <div key={doc.label} className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <p className="text-xs font-medium text-muted">{doc.label} <span className="ml-1 rounded bg-bg px-1.5 py-0.5 text-[10px] font-bold text-ink">{doc.count}</span></p>
            <p className="num mt-1 text-lg font-bold text-ink">{formatInr(doc.amount_paise)}</p>
          </div>
        ))}
      </div>

      {/* Charts: Documents Donut + Expenses by Category Horizontal Bar (Images 11–12) */}
      <div className="grid gap-4 lg:grid-cols-2">
        <SimpleDonutChart
          title="Documents Mix"
          items={(data?.documents ?? []).map((d: any) => ({ label: d.label, value: Number(d.amount_paise ?? 0) }))}
        />
        <SimpleBarChart
          title="Expenses by Category"
          horizontal
          items={(data?.expenses_by_category ?? []).map((e: any) => ({ label: e.category, value: Number(e.amount_paise ?? 0) }))}
        />
      </div>

      {/* Cash Flow Snapshot */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Net Revenue</p><p className="num mt-1 text-base font-bold text-ink">{formatInr(cf.revenue_paise ?? 0)}</p></div>
        <div className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Payments Received</p><p className="num mt-1 text-base font-bold text-emerald-600">{formatInr(cf.payments_received_paise ?? 0)}</p></div>
        <div className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Payments Sent</p><p className="num mt-1 text-base font-bold text-rose-600">{formatInr(cf.payments_sent_paise ?? 0)}</p></div>
        <div className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Operating Expenses</p><p className="num mt-1 text-base font-bold text-rose-600">{formatInr(cf.expenses_paise ?? 0)}</p></div>
        <div className="rounded-2xl border border-line bg-surface p-4"><p className="text-xs text-muted">Payroll</p><p className="num mt-1 text-base font-bold text-rose-600">{formatInr(cf.payroll_paise ?? 0)}</p></div>
      </div>

      {/* Record Operating Expense Modal */}
      {expOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form onSubmit={submitExpense} className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">Record Operating Expense</h3>
              <button type="button" onClick={() => setExpOpen(false)} className="text-muted hover:text-ink cursor-pointer"><X className="h-4 w-4" /></button>
            </div>
            <label className="block text-xs font-semibold text-ink">
              Category
              <select
                required
                value={expForm.expense_category_id}
                onChange={(e) => setExpForm({ ...expForm, expense_category_id: e.target.value })}
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
              >
                {expCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-semibold text-ink">
                Amount (₹)
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={expForm.amount_rupees}
                  onChange={(e) => setExpForm({ ...expForm, amount_rupees: e.target.value })}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Payment Mode
                <select
                  value={expForm.payment_mode}
                  onChange={(e) => setExpForm({ ...expForm, payment_mode: e.target.value })}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="card">Card</option>
                  <option value="cheque">Cheque</option>
                </select>
              </label>
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink">Date</label>
              <DatePicker
                value={expForm.expense_date}
                onChange={(iso) => setExpForm({ ...expForm, expense_date: iso })}
                placeholder="Select expense date"
                allowClear={false}
                className="mt-1"
                triggerClassName="h-10 text-xs"
              />
            </div>
            <label className="block text-xs font-semibold text-ink">
              Notes
              <input
                type="text"
                value={expForm.notes}
                onChange={(e) => setExpForm({ ...expForm, notes: e.target.value })}
                placeholder="Rent for December, electricity bill..."
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setExpOpen(false)} className="h-9 rounded-xl border border-line px-4 text-xs font-semibold text-ink cursor-pointer">Cancel</button>
              <button type="submit" disabled={savingExp} className="h-9 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink cursor-pointer">{savingExp ? "Saving..." : "Save Expense"}</button>
            </div>
          </form>
        </div>
      ) : null}
    </ReportShell>
  );
}
