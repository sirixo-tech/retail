"use client";

import { formatInr } from "@selfx/types";
import { Percent, Receipt, ShoppingBag, Tag, TrendingUp } from "lucide-react";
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

export default function CompleteSalesReportPage() {
  const ctx = useReportContext();
  const [channel, setChannel] = useState("all");
  const [groupBy, setGroupBy] = useState("date");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams(ctx.queryString);
      if (channel !== "all") qs.set("channel", channel);
      qs.set("group_by", groupBy);
      const res = await fetch(`/api/v1/reports/v2/sales?${qs.toString()}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load Sales Report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading Sales Report.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString, channel, groupBy]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis ?? {};

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const sections: ReportExportPayload["sections"] = [
      {
        heading: `Grouped Breakdown (by ${groupBy})`,
        headers: [groupBy.toUpperCase(), "Bills", "Discounts", "GST", "Total Billed"],
        rows: (data.breakdown ?? []).map((r: any) => [
          String(r.group ?? "—"),
          String(r.bills ?? 0),
          formatInr(r.discount_paise ?? 0),
          formatInr(r.tax_paise ?? 0),
          formatInr(r.total_paise ?? 0),
        ]),
      },
      {
        heading: "Invoices Drill-Down",
        headers: ["Date", "Invoice #", "Channel", "Location", "Customer", "Cashier", "Total"],
        rows: (data.invoices ?? []).map((r: any) => [
          r.created_at ? new Date(r.created_at).toLocaleString("en-IN") : "—",
          String(r.number ?? "—"),
          String(r.channel ?? "—").toUpperCase(),
          String(r.location_name ?? "—"),
          String(r.customer_name ?? "—"),
          String(r.cashier_name ?? "—"),
          formatInr(r.total_paise ?? 0),
        ]),
      },
    ];
    return {
      filterSummary: [`Channel: ${channel}`, `Group by: ${groupBy}`],
      kpis: [
        { label: "Total Billed", value: formatInr(k.total_billed_paise ?? 0) },
        { label: "Net Taxable", value: formatInr(k.net_taxable_paise ?? 0) },
        { label: "GST Collected", value: formatInr(k.total_tax_paise ?? 0) },
        { label: "Discounts", value: formatInr(k.total_discount_paise ?? 0) },
        { label: "Avg Basket", value: `${formatInr(k.avg_basket_paise ?? 0)} (${k.bills ?? 0} bills)` },
      ],
      sections,
    };
  }, [data, k, channel, groupBy]);

  return (
    <ReportShell
      title="Sales Report"
      breadcrumb="Sales Report"
      slug="sales-report"
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      exportPayload={exportPayload}
      extraFilters={
        <div className="flex items-center gap-2">
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
          >
            <option value="all">All Channels</option>
            <option value="pos">POS Counter</option>
            <option value="online">Online Store</option>
            <option value="kiosk">Self-Checkout Kiosk</option>
          </select>
          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value)}
            className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
          >
            <option value="date">Group by Date</option>
            <option value="location">Group by Location</option>
            <option value="customer">Group by Customer</option>
            <option value="cashier">Group by Cashier</option>
            <option value="channel">Group by Channel</option>
          </select>
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiTile label="Total Billed" value={formatInr(k.total_billed_paise ?? 0)} deltaPct={k.delta_pct} icon={<TrendingUp className="h-5 w-5" />} tone="violet" />
        <KpiTile label="Net Taxable" value={formatInr(k.net_taxable_paise ?? 0)} icon={<Receipt className="h-5 w-5" />} tone="emerald" />
        <KpiTile label="GST Collected" value={formatInr(k.total_tax_paise ?? 0)} icon={<Percent className="h-5 w-5" />} tone="blue" />
        <KpiTile label="Discounts" value={formatInr(k.total_discount_paise ?? 0)} icon={<Tag className="h-5 w-5" />} tone="amber" />
        <KpiTile label="Avg Basket" value={formatInr(k.avg_basket_paise ?? 0)} sub={`${k.bills ?? 0} bills`} icon={<ShoppingBag className="h-5 w-5" />} tone="rose" />
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <SimpleBarChart
            title="Daily Sales Revenue"
            items={(data?.trend ?? []).map((t: any) => ({ label: t.date, value: Number(t.total_paise ?? 0) }))}
          />
        </div>
        <div className="lg:col-span-5">
          <SimpleDonutChart
            title="Sales by Channel"
            items={(data?.by_channel ?? []).map((c: any) => ({ label: c.channel, value: Number(c.total_paise ?? 0) }))}
          />
        </div>
      </div>

      <ReportDataTable
        title={`Grouped Breakdown (by ${groupBy})`}
        columns={[
          { key: "group", label: groupBy.toUpperCase(), render: (r) => <span className="font-semibold capitalize">{r.group}</span> },
          { key: "bills", label: "Bills", align: "right" },
          { key: "discount_paise", label: "Discounts", align: "right", render: (r) => formatInr(r.discount_paise) },
          { key: "tax_paise", label: "GST", align: "right", render: (r) => formatInr(r.tax_paise) },
          { key: "total_paise", label: "Total Billed", align: "right", render: (r) => <span className="font-bold">{formatInr(r.total_paise)}</span> },
        ]}
        rows={data?.breakdown ?? []}
      />

      <ReportDataTable
        title="Invoices Drill-Down"
        columns={[
          { key: "created_at", label: "Date", render: (r) => new Date(r.created_at).toLocaleString("en-IN") },
          { key: "number", label: "Invoice #", render: (r) => <span className="font-mono font-semibold text-accent">{r.number}</span> },
          { key: "channel", label: "Channel", render: (r) => <span className="rounded bg-bg px-2 py-0.5 text-[11px] font-semibold uppercase">{r.channel}</span> },
          { key: "location_name", label: "Location" },
          { key: "customer_name", label: "Customer" },
          { key: "cashier_name", label: "Cashier" },
          { key: "total_paise", label: "Total", align: "right", render: (r) => <span className="font-bold">{formatInr(r.total_paise)}</span> },
        ]}
        rows={data?.invoices ?? []}
      />
    </ReportShell>
  );
}
