"use client";

import { formatInr } from "@selfx/types";
import { CloudOff, DollarSign, Info, ShoppingCart, Users, Wallet } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KpiTile,
  ReportDataTable,
  ReportShell,
  SimpleBarChart,
  SimpleDonutChart,
  useReportContext,
} from "../components/report-shell";
import type { ReportExportPayload } from "../report-export";

export default function PosSalesReportPage() {
  const ctx = useReportContext();
  const [subTab, setSubTab] = useState<"seller" | "hourly" | "offline">("seller");
  const [selectedCashier, setSelectedCashier] = useState<string>("");
  const [paymentMode, setPaymentMode] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams(ctx.queryString);
      if (selectedCashier) qs.set("cashier_id", selectedCashier);
      if (paymentMode) qs.set("payment_mode", paymentMode);
      if (subTab === "offline") qs.set("offline_only", "true");
      const res = await fetch(`/api/v1/reports/v2/pos-sales?${qs.toString()}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load POS Sales Report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading POS Sales Report.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString, selectedCashier, paymentMode, subTab]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis ?? {};

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const sections: ReportExportPayload["sections"] = [
      {
        heading: "Totals by Seller",
        headers: ["Seller", "Sales", "Total", "Paid", "Due"],
        rows: (data.by_seller ?? []).map((s: any) => [
          String(s.cashier_name ?? "—"),
          String(s.sales_count ?? 0),
          formatInr(s.total_paise ?? 0),
          formatInr(s.paid_paise ?? 0),
          formatInr(s.due_paise ?? 0),
        ]),
      },
      {
        heading: "POS Sales Transactions",
        headers: [
          "Date",
          "Reference",
          "Offline Synced",
          "Cashier",
          "Terminal",
          "Customer",
          "Location",
          "Total",
          "Paid",
          "Due",
          "Payments",
        ],
        rows: (data.rows ?? []).map((r: any) => [
          String(r.date ?? "—"),
          String(r.reference ?? "—"),
          r.is_offline_synced ? "Yes" : "No",
          String(r.cashier_name ?? "—"),
          String(r.terminal_name ?? "—"),
          String(r.customer_name ?? "—"),
          String(r.warehouse_name ?? "—"),
          formatInr(r.total_paise ?? 0),
          formatInr(r.paid_paise ?? 0),
          formatInr(r.due_paise ?? 0),
          (r.payments ?? [])
            .map((p: any) => `${String(p.method ?? "").toUpperCase()} ${formatInr(p.amount_paise ?? 0)}`)
            .join("; "),
        ]),
      },
    ];
    if (subTab === "hourly" && Array.isArray(data.by_hour) && data.by_hour.length > 0) {
      sections.unshift({
        heading: "POS Sales by Hour",
        headers: ["Hour", "Sales Count", "Total"],
        rows: data.by_hour.map((h: any) => [
          String(h.label ?? `${h.hour}:00`),
          String(h.sales_count ?? 0),
          formatInr(h.total_paise ?? 0),
        ]),
      });
    }
    const filterSummary = [`Tab: ${subTab}`];
    if (paymentMode) filterSummary.push(`Payment Mode: ${paymentMode}`);
    if (selectedCashier) filterSummary.push(`Cashier: ${selectedCashier}`);
    return {
      filterSummary,
      kpis: [
        { label: "Sales", value: String(k.sales_count ?? 0) },
        { label: "Total Sales", value: formatInr(k.total_sales_paise ?? 0) },
        { label: "Total Paid", value: formatInr(k.total_paid_paise ?? 0) },
        { label: "Sellers", value: `${k.sellers_count ?? 0} (${k.offline_synced_count ?? 0} offline synced)` },
      ],
      sections,
    };
  }, [data, k, subTab, paymentMode, selectedCashier]);

  return (
    <ReportShell
      title="POS Sales Report"
      breadcrumb="POS Sales Report"
      slug="pos-sales-report"
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      exportPayload={exportPayload}
      extraFilters={
        <select
          value={paymentMode}
          onChange={(e) => setPaymentMode(e.target.value)}
          className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
        >
          <option value="">All Payment Modes</option>
          <option value="cash">Cash</option>
          <option value="upi">UPI</option>
          <option value="card">Card</option>
        </select>
      }
    >
      {/* Sub-tabs (Image 15) */}
      <div className="flex items-center gap-4 border-b border-line text-xs font-semibold">
        {(
          [
            ["seller", "By Seller / Cashier"],
            ["hourly", "By Hour"],
            ["offline", `Offline Synced (${k.offline_synced_count ?? 0})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`border-b-2 pb-2.5 transition cursor-pointer ${
              subTab === id ? "border-accent text-accent" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Info Banner (Image 15) */}
      <div className="flex items-center gap-2.5 rounded-xl border border-sky-200 bg-sky-50/75 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
        <Info className="h-4 w-4 shrink-0 text-sky-600" />
        <span>
          Sales credited to each cashier from POS shifts. Click a cashier row to filter their transactions.
          {selectedCashier ? (
            <button
              type="button"
              onClick={() => setSelectedCashier("")}
              className="ml-2 font-bold underline cursor-pointer"
            >
              Clear cashier filter
            </button>
          ) : null}
        </span>
      </div>

      {/* 4 KPI Tiles (Image 15) */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="Sales" value={String(k.sales_count ?? 0)} icon={<ShoppingCart className="h-5 w-5" />} tone="blue" />
        <KpiTile label="Total Sales" value={formatInr(k.total_sales_paise ?? 0)} icon={<DollarSign className="h-5 w-5" />} tone="violet" />
        <KpiTile label="Total Paid" value={formatInr(k.total_paid_paise ?? 0)} icon={<Wallet className="h-5 w-5" />} tone="emerald" />
        <KpiTile label="Sellers" value={String(k.sellers_count ?? 0)} sub={`${k.offline_synced_count ?? 0} offline synced`} icon={<Users className="h-5 w-5" />} tone="amber" />
      </div>

      {subTab === "hourly" ? (
        <SimpleBarChart
          title="POS Sales by Hour of Day"
          items={(data?.by_hour ?? []).filter((h: any) => h.sales_count > 0 || (h.hour >= 9 && h.hour <= 21)).map((h: any) => ({
            label: h.label,
            value: Number(h.total_paise ?? 0),
          }))}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-7">
            <h3 className="text-sm font-bold text-ink">Totals by seller</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[11px] font-semibold uppercase text-muted">
                    <th className="py-2">Seller</th>
                    <th className="py-2 text-right">Sales</th>
                    <th className="py-2 text-right">Total</th>
                    <th className="py-2 text-right">Paid</th>
                    <th className="py-2 text-right">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(data?.by_seller ?? []).map((s: any) => (
                    <tr
                      key={s.cashier_name}
                      onClick={() => s.cashier_id && setSelectedCashier(s.cashier_id)}
                      className="cursor-pointer transition hover:bg-bg/50"
                    >
                      <td className="py-2.5 font-semibold text-ink">{s.cashier_name}</td>
                      <td className="num py-2.5 text-right">{s.sales_count}</td>
                      <td className="num py-2.5 text-right font-semibold">{formatInr(s.total_paise)}</td>
                      <td className="num py-2.5 text-right text-emerald-600">{formatInr(s.paid_paise)}</td>
                      <td className="num py-2.5 text-right">{formatInr(s.due_paise)}</td>
                    </tr>
                  ))}
                  {(data?.by_seller ?? []).length === 0 ? (
                    <tr><td colSpan={5} className="py-6 text-center text-muted">No POS sales found.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-5">
            <SimpleDonutChart
              title="Paid by"
              items={(data?.by_mode ?? []).map((m: any) => ({
                label: String(m.mode).replace(/_/g, " "),
                value: Number(m.amount_paise ?? 0),
              }))}
            />
          </div>
        </div>
      )}

      <ReportDataTable
        columns={[
          { key: "date", label: "Date" },
          {
            key: "reference",
            label: "Reference",
            render: (r) => (
              <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-accent">
                {r.reference}
                {r.is_offline_synced ? (
                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 font-sans text-[10px] font-bold text-amber-800">
                    <CloudOff className="h-2.5 w-2.5" /> Offline
                  </span>
                ) : null}
              </span>
            ),
          },
          { key: "cashier_name", label: "Cashier" },
          { key: "terminal_name", label: "Terminal" },
          { key: "customer_name", label: "Customer" },
          { key: "warehouse_name", label: "Location" },
          { key: "total_paise", label: "Total", align: "right", render: (r) => <span className="font-bold">{formatInr(r.total_paise)}</span> },
          { key: "paid_paise", label: "Paid", align: "right", render: (r) => formatInr(r.paid_paise) },
          {
            key: "due_paise",
            label: "Due",
            align: "right",
            render: (r) => (
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${r.due_paise === 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                {formatInr(r.due_paise)}
              </span>
            ),
          },
          {
            key: "payments",
            label: "Payments",
            render: (r) => (
              <div className="flex flex-wrap gap-1">
                {(r.payments ?? []).map((p: any, i: number) => (
                  <span key={i} className="rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                    {p.method} {formatInr(p.amount_paise)}
                  </span>
                ))}
              </div>
            ),
          },
        ]}
        rows={data?.rows ?? []}
      />
    </ReportShell>
  );
}
