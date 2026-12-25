"use client";

import { formatInr } from "@selfx/types";
import { ArrowDownLeft, ArrowUpRight, Landmark, Scale, Wallet } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KpiTile,
  ReportDataTable,
  ReportShell,
  SimpleBarChart,
  useReportContext,
} from "../components/report-shell";
import type { ReportExportPayload } from "../report-export";

export default function CashFlowReportPage() {
  const ctx = useReportContext();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/reports/v2/cash-flow?${ctx.queryString}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load cash flow report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading cash flow report.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis ?? {};

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const categoryRows: string[][] = [
      ...(data.categories?.inflows ?? []).map((c: any) => [
        "Inflow",
        String(c.label ?? ""),
        formatInr(c.amount_paise ?? 0),
      ]),
      ...(data.categories?.outflows ?? []).map((c: any) => [
        "Outflow",
        String(c.label ?? ""),
        formatInr(c.amount_paise ?? 0),
      ]),
    ];
    return {
      kpis: [
        { label: "Opening Balance", value: formatInr(k.opening_balance_paise ?? 0) },
        { label: "Total Inflows", value: formatInr(k.total_inflows_paise ?? 0) },
        { label: "Total Outflows", value: formatInr(k.total_outflows_paise ?? 0) },
        { label: "Net Cash Flow", value: formatInr(k.net_cash_flow_paise ?? 0) },
        { label: "Closing Balance", value: formatInr(k.closing_balance_paise ?? 0) },
      ],
      sections: [
        {
          heading: "Inflows vs Outflows by Category",
          headers: ["Type", "Category", "Amount"],
          rows: categoryRows,
        },
        {
          heading: "Payment Mode Breakdown",
          headers: ["Payment Mode", "Inflows", "Outflows", "Net Movement"],
          rows: (data.by_mode ?? []).map((r: any) => [
            String(r.mode ?? "—").replace(/_/g, " ").toUpperCase(),
            formatInr(r.inflow_paise ?? 0),
            formatInr(r.outflow_paise ?? 0),
            formatInr(r.net_paise ?? 0),
          ]),
        },
        {
          heading: "Shift & Till Cash Reconciliation",
          headers: ["Branch", "Cashier", "Opened", "Opening", "Expected", "Actual", "Variance", "Status"],
          rows: (data.shifts ?? []).map((r: any) => [
            String(r.store_name ?? "—"),
            String(r.cashier_name ?? "—"),
            r.opened_at ? new Date(r.opened_at).toLocaleString("en-IN") : "—",
            formatInr(r.opening_cash_paise ?? 0),
            r.expected_cash_paise !== null ? formatInr(r.expected_cash_paise) : "—",
            r.actual_cash_paise !== null ? formatInr(r.actual_cash_paise) : "—",
            r.variance_paise !== null ? formatInr(r.variance_paise) : "—",
            String(r.status ?? "—"),
          ]),
        },
      ],
    };
  }, [data, k]);

  return (
    <ReportShell
      title="Cash Flow Report"
      breadcrumb="Cash Flow Report"
      slug="cash-flow-report"
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      exportPayload={exportPayload}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiTile label="Opening Balance" value={formatInr(k.opening_balance_paise ?? 0)} icon={<Landmark className="h-5 w-5" />} tone="blue" />
        <KpiTile label="Total Inflows" value={formatInr(k.total_inflows_paise ?? 0)} icon={<ArrowDownLeft className="h-5 w-5" />} tone="emerald" />
        <KpiTile label="Total Outflows" value={formatInr(k.total_outflows_paise ?? 0)} icon={<ArrowUpRight className="h-5 w-5" />} tone="rose" />
        <KpiTile label="Net Cash Flow" value={formatInr(k.net_cash_flow_paise ?? 0)} icon={<Scale className="h-5 w-5" />} tone={(k.net_cash_flow_paise ?? 0) >= 0 ? "violet" : "rose"} />
        <KpiTile label="Closing Balance" value={formatInr(k.closing_balance_paise ?? 0)} icon={<Wallet className="h-5 w-5" />} tone="amber" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <h3 className="text-sm font-bold text-ink">Inflows vs Outflows by Category</h3>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/20">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Inflows</p>
              {(data?.categories?.inflows ?? []).map((c: any) => (
                <div key={c.label} className="flex items-center justify-between text-xs">
                  <span className="text-ink">{c.label}</span>
                  <span className="num font-bold text-emerald-700 dark:text-emerald-300">{formatInr(c.amount_paise)}</span>
                </div>
              ))}
            </div>
            <div className="space-y-2 rounded-xl border border-rose-200/70 bg-rose-50/40 p-3.5 dark:border-rose-900/60 dark:bg-rose-950/20">
              <p className="text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">Outflows</p>
              {(data?.categories?.outflows ?? []).map((c: any) => (
                <div key={c.label} className="flex items-center justify-between text-xs">
                  <span className="text-ink">{c.label}</span>
                  <span className="num font-bold text-rose-700 dark:text-rose-300">{formatInr(c.amount_paise)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <SimpleBarChart
          title="Daily Net Cash Movement"
          items={(data?.trend ?? []).map((t: any) => ({
            label: String(t.date),
            value: Number(t.net_paise ?? 0),
          }))}
        />
      </div>

      <ReportDataTable
        title="Payment Mode Breakdown"
        columns={[
          { key: "mode", label: "Payment Mode", render: (r) => <span className="font-semibold uppercase">{String(r.mode).replace(/_/g, " ")}</span> },
          { key: "inflow_paise", label: "Inflows", align: "right", render: (r) => <span className="text-emerald-600 font-semibold">{formatInr(r.inflow_paise)}</span> },
          { key: "outflow_paise", label: "Outflows", align: "right", render: (r) => <span className="text-rose-600 font-semibold">{formatInr(r.outflow_paise)}</span> },
          { key: "net_paise", label: "Net Movement", align: "right", render: (r) => <span className="font-bold">{formatInr(r.net_paise)}</span> },
        ]}
        rows={data?.by_mode ?? []}
      />

      <ReportDataTable
        title="Shift & Till Cash Reconciliation"
        columns={[
          { key: "store_name", label: "Branch" },
          { key: "cashier_name", label: "Cashier" },
          { key: "opened_at", label: "Opened", render: (r) => new Date(r.opened_at).toLocaleString("en-IN") },
          { key: "opening_cash_paise", label: "Opening", align: "right", render: (r) => formatInr(r.opening_cash_paise) },
          { key: "expected_cash_paise", label: "Expected", align: "right", render: (r) => r.expected_cash_paise !== null ? formatInr(r.expected_cash_paise) : "—" },
          { key: "actual_cash_paise", label: "Actual", align: "right", render: (r) => r.actual_cash_paise !== null ? formatInr(r.actual_cash_paise) : "—" },
          {
            key: "variance_paise",
            label: "Variance",
            align: "right",
            render: (r) =>
              r.variance_paise !== null ? (
                <span className={r.variance_paise === 0 ? "text-emerald-600 font-semibold" : "text-rose-600 font-bold"}>
                  {formatInr(r.variance_paise)}
                </span>
              ) : "—",
          },
          { key: "status", label: "Status", render: (r) => <span className="capitalize">{r.status}</span> },
        ]}
        rows={data?.shifts ?? []}
      />
    </ReportShell>
  );
}
