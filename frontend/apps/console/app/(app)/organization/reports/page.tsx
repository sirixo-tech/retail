"use client";

import { Button, Chart, DatePicker, PageHeader, StatusBadge, notify } from "@selfx/ui";
import { formatInr, todayDateIST } from "@selfx/types";
import type { EChartsCoreOption } from "echarts";
import {
  BarChart3,
  CreditCard,
  Download,
  Lock,
  MapPin,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  Store,
  TrendingUp,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

type ReportSection = "overview" | "stores" | "locations" | "channels" | "catalog" | "tax-billing";

type FilterMeta = {
  locations: { id: string; name: string; type: string; parent_id: string | null }[];
  members: { id: string; name: string; slug: string }[];
};

const TABS: { id: ReportSection; label: string; icon: typeof BarChart3 }[] = [
  { id: "overview", label: "Executive Overview", icon: TrendingUp },
  { id: "stores", label: "Store Leaderboard", icon: Store },
  { id: "locations", label: "Area & Locations", icon: MapPin },
  { id: "channels", label: "Channels & Payments", icon: CreditCard },
  { id: "catalog", label: "Catalog & Products", icon: Package },
  { id: "tax-billing", label: "Tax, GST & Billing", icon: Receipt },
];

function isoDate(d: Date): string {
  return todayDateIST(d);
}

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const raw = String(v ?? "");
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function OrganizationReportsPage() {
  const [section, setSection] = useState<ReportSection>("overview");
  const [preset, setPreset] = useState<"7d" | "30d" | "90d" | "month" | "custom">("30d");
  const [from, setFrom] = useState(() => isoDate(new Date(Date.now() - 29 * 86400_000)));
  const [to, setTo] = useState(() => isoDate(new Date()));
  const [locationId, setLocationId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<any | null>(null);
  const [filtersMeta, setFiltersMeta] = useState<FilterMeta>({ locations: [], members: [] });

  function applyPreset(next: "7d" | "30d" | "90d" | "month") {
    setPreset(next);
    const now = new Date();
    setTo(isoDate(now));
    if (next === "7d") setFrom(isoDate(new Date(Date.now() - 6 * 86400_000)));
    else if (next === "30d") setFrom(isoDate(new Date(Date.now() - 29 * 86400_000)));
    else if (next === "90d") setFrom(isoDate(new Date(Date.now() - 89 * 86400_000)));
    else setFrom(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)));
  }

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ from, to });
      if (locationId) params.set("location_id", locationId);
      if (memberId) params.set("member_tenant_id", memberId);
      const res = await fetch(`/api/v1/organization/reports/${section}?${params.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || "Failed to load organization report.");
      setPayload(json.data);
      if (json.data?.filters) {
        setFiltersMeta({
          locations: json.data.filters.locations ?? [],
          members: json.data.filters.members ?? [],
        });
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load report.");
    } finally {
      setLoading(false);
    }
  }, [section, from, to, locationId, memberId]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  // ECharts options per tab
  const overviewTrendOption = useMemo<EChartsCoreOption>(() => {
    const rows = (payload?.daily_trend ?? []) as { date: string; revenue_paise: number; orders: number }[];
    return {
      color: ["#7C3AED", "#10B981"],
      tooltip: { trigger: "axis", backgroundColor: "#0F172A", borderWidth: 0, textStyle: { color: "#F8FAFC", fontSize: 12 } },
      legend: { bottom: 0, icon: "circle", textStyle: { color: "#64748B", fontSize: 12 } },
      grid: { left: 58, right: 44, top: 20, bottom: 40 },
      xAxis: {
        type: "category",
        data: rows.map((r) => new Date(`${r.date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748B", fontSize: 11 },
      },
      yAxis: [
        { type: "value", axisLabel: { color: "#64748B", fontSize: 11 }, splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } } },
        { type: "value", axisLabel: { color: "#64748B", fontSize: 11 }, splitLine: { show: false } },
      ],
      series: [
        {
          name: "Revenue (₹)",
          type: "bar",
          barMaxWidth: 22,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => Number((r.revenue_paise / 100).toFixed(2))),
        },
        {
          name: "Orders",
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 6,
          lineStyle: { width: 2.5 },
          data: rows.map((r) => r.orders),
        },
      ],
    };
  }, [payload?.daily_trend]);

  const storeShareDonut = useMemo<EChartsCoreOption>(() => {
    const rows = ((payload?.store_share ?? []) as { name: string; revenue_paise: number }[]).filter((r) => r.revenue_paise > 0);
    return {
      color: ["#7C3AED", "#0EA5E9", "#10B981", "#F59E0B", "#EC4899", "#6366F1", "#14B8A6"],
      tooltip: { trigger: "item", backgroundColor: "#0F172A", borderWidth: 0, textStyle: { color: "#F8FAFC", fontSize: 12 }, formatter: "{b}: ₹{c} ({d}%)" },
      legend: { bottom: 0, icon: "circle", textStyle: { color: "#64748B", fontSize: 11 } },
      series: [
        {
          type: "pie",
          radius: ["50%", "76%"],
          center: ["50%", "43%"],
          itemStyle: { borderRadius: 6, borderColor: "#FFFFFF", borderWidth: 2 },
          label: { show: false },
          data: rows.slice(0, 8).map((r) => ({ name: r.name, value: Number((r.revenue_paise / 100).toFixed(2)) })),
        },
      ],
    };
  }, [payload?.store_share]);

  const topStoresBar = useMemo<EChartsCoreOption>(() => {
    const rows = ((payload?.top_stores ?? []) as { name: string; revenue_paise: number }[]).slice(0, 10).reverse();
    return {
      color: ["#7C3AED"],
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, backgroundColor: "#0F172A", borderWidth: 0, textStyle: { color: "#F8FAFC", fontSize: 12 } },
      grid: { left: 140, right: 24, top: 12, bottom: 28 },
      xAxis: { type: "value", axisLabel: { color: "#64748B", fontSize: 11 }, splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } } },
      yAxis: { type: "category", data: rows.map((r) => r.name), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: "#475569", fontSize: 11 } },
      series: [{ name: "Revenue (₹)", type: "bar", barMaxWidth: 20, itemStyle: { borderRadius: [0, 6, 6, 0] }, data: rows.map((r) => Number((r.revenue_paise / 100).toFixed(2))) }],
    };
  }, [payload?.top_stores]);

  const areasBarOption = useMemo<EChartsCoreOption>(() => {
    const rows = (payload?.areas ?? []) as { area: string; revenue_paise: number; orders: number }[];
    return {
      color: ["#0EA5E9", "#7C3AED"],
      tooltip: { trigger: "axis", backgroundColor: "#0F172A", borderWidth: 0, textStyle: { color: "#F8FAFC", fontSize: 12 } },
      legend: { bottom: 0, textStyle: { color: "#64748B", fontSize: 12 } },
      grid: { left: 56, right: 40, top: 18, bottom: 38 },
      xAxis: { type: "category", data: rows.map((r) => r.area), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: "#64748B", fontSize: 11 } },
      yAxis: [
        { type: "value", axisLabel: { color: "#64748B", fontSize: 11 }, splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } } },
        { type: "value", axisLabel: { color: "#64748B", fontSize: 11 }, splitLine: { show: false } },
      ],
      series: [
        { name: "Revenue (₹)", type: "bar", barMaxWidth: 28, itemStyle: { borderRadius: [6, 6, 0, 0] }, data: rows.map((r) => Number((r.revenue_paise / 100).toFixed(2))) },
        { name: "Orders", type: "line", yAxisIndex: 1, smooth: true, data: rows.map((r) => r.orders) },
      ],
    };
  }, [payload?.areas]);

  const channelDonut = useMemo<EChartsCoreOption>(() => {
    const rows = (payload?.channels ?? []) as { channel: string; revenue_paise: number }[];
    return {
      color: ["#7C3AED", "#10B981"],
      tooltip: { trigger: "item", backgroundColor: "#0F172A", borderWidth: 0, textStyle: { color: "#F8FAFC", fontSize: 12 }, formatter: "{b}: ₹{c} ({d}%)" },
      legend: { bottom: 0, icon: "circle", textStyle: { color: "#64748B", fontSize: 12 } },
      series: [
        {
          type: "pie",
          radius: ["52%", "76%"],
          center: ["50%", "44%"],
          itemStyle: { borderRadius: 6, borderColor: "#FFFFFF", borderWidth: 2 },
          label: { show: false },
          data: rows.map((r) => ({ name: r.channel, value: Number((r.revenue_paise / 100).toFixed(2)) })),
        },
      ],
    };
  }, [payload?.channels]);

  const paymentsBar = useMemo<EChartsCoreOption>(() => {
    const rows = (payload?.payment_methods ?? []) as { method: string; amount_paise: number }[];
    return {
      color: ["#10B981"],
      tooltip: { trigger: "axis", backgroundColor: "#0F172A", borderWidth: 0, textStyle: { color: "#F8FAFC", fontSize: 12 } },
      grid: { left: 56, right: 20, top: 18, bottom: 28 },
      xAxis: { type: "category", data: rows.map((r) => r.method), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: "#64748B", fontSize: 11 } },
      yAxis: { type: "value", axisLabel: { color: "#64748B", fontSize: 11 }, splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } } },
      series: [{ name: "Collected (₹)", type: "bar", barMaxWidth: 32, itemStyle: { borderRadius: [6, 6, 0, 0] }, data: rows.map((r) => Number((r.amount_paise / 100).toFixed(2))) }],
    };
  }, [payload?.payment_methods]);

  const categoryDonut = useMemo<EChartsCoreOption>(() => {
    const rows = (payload?.category_mix ?? []) as { category: string; revenue_paise: number }[];
    return {
      color: ["#7C3AED", "#0EA5E9", "#10B981", "#F59E0B", "#EC4899", "#6366F1"],
      tooltip: { trigger: "item", backgroundColor: "#0F172A", borderWidth: 0, textStyle: { color: "#F8FAFC", fontSize: 12 }, formatter: "{b}: ₹{c} ({d}%)" },
      legend: { bottom: 0, icon: "circle", textStyle: { color: "#64748B", fontSize: 11 } },
      series: [
        {
          type: "pie",
          radius: ["50%", "76%"],
          center: ["50%", "43%"],
          itemStyle: { borderRadius: 6, borderColor: "#FFFFFF", borderWidth: 2 },
          label: { show: false },
          data: rows.map((r) => ({ name: r.category, value: Number((r.revenue_paise / 100).toFixed(2)) })),
        },
      ],
    };
  }, [payload?.category_mix]);

  function handleExportCsv() {
    if (!payload) return;
    if (section === "stores") {
      const rows = (payload.leaderboard ?? []).map((r: any) => [
        r.name,
        r.area,
        r.orders,
        r.pos_orders,
        r.online_orders,
        (r.revenue_paise / 100).toFixed(2),
        (r.aov_paise / 100).toFixed(2),
        `${r.growth_pct}%`,
      ]);
      downloadCsv(`org-stores-${from}-to-${to}.csv`, ["Store", "Area", "Orders", "POS Orders", "Online Orders", "Revenue (INR)", "AOV (INR)", "Growth %"], rows);
    } else if (section === "locations") {
      const rows = (payload.areas ?? []).map((r: any) => [r.area, r.stores_count, r.orders, (r.revenue_paise / 100).toFixed(2), `${r.revenue_share_pct}%`]);
      downloadCsv(`org-areas-${from}-to-${to}.csv`, ["Area", "Stores", "Orders", "Revenue (INR)", "Share %"], rows);
    } else if (section === "catalog") {
      const rows = (payload.top_products ?? []).map((r: any) => [r.product_name, r.sku, r.store_name, r.qty_sold, (r.revenue_paise / 100).toFixed(2)]);
      downloadCsv(`org-catalog-${from}-to-${to}.csv`, ["Product", "SKU", "Store", "Qty Sold", "Revenue (INR)"], rows);
    } else if (section === "tax-billing") {
      const rows = (payload.store_tax_summary ?? []).map((r: any) => [
        r.store_name,
        r.gstin,
        r.invoices_count,
        (r.taxable_paise / 100).toFixed(2),
        (r.cgst_paise / 100).toFixed(2),
        (r.sgst_paise / 100).toFixed(2),
        (r.igst_paise / 100).toFixed(2),
        (r.total_paise / 100).toFixed(2),
      ]);
      downloadCsv(`org-gst-${from}-to-${to}.csv`, ["Store", "GSTIN", "Invoices", "Taxable", "CGST", "SGST", "IGST", "Gross Total"], rows);
    } else {
      const rows = (payload.daily_trend ?? payload.daily_channels ?? []).map((r: any) => [
        r.date,
        r.orders ?? (r.pos_orders || 0) + (r.online_orders || 0),
        ((r.revenue_paise ?? (r.pos_paise || 0) + (r.online_paise || 0)) / 100).toFixed(2),
      ]);
      downloadCsv(`org-${section}-${from}-to-${to}.csv`, ["Date", "Orders", "Revenue (INR)"], rows);
    }
    notify.success("Report CSV exported.");
  }

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={<BarChart3 className="h-5 w-5" />}
        title="Organization reports"
        description="Cross-store revenue, area performance, payment channels, merchandising compliance, and GST rollups."
        chips={[
          { label: `${from} → ${to}` },
          { label: `${filtersMeta.members.length} stores`, tone: "info" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Button variant="secondary" size="sm" onClick={() => void loadReport()} disabled={loading} className="cursor-pointer">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="secondary" size="sm" onClick={handleExportCsv} disabled={!payload} className="cursor-pointer">
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={() => window.print()} className="cursor-pointer">
              <Printer className="h-3.5 w-3.5" />
              Print
            </Button>
          </div>
        }
      />

      {/* Filter Bar */}
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs print:hidden">
        <div className="inline-flex rounded-xl border border-line bg-bg p-0.5">
          {(
            [
              ["7d", "7D"],
              ["30d", "30D"],
              ["90d", "90D"],
              ["month", "This Month"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => applyPreset(k)}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                preset === k ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="w-40">
          <DatePicker
            value={from}
            onChange={(v) => {
              setPreset("custom");
              setFrom(v);
            }}
            placeholder="From date"
          />
        </div>
        <div className="w-40">
          <DatePicker
            value={to}
            onChange={(v) => {
              setPreset("custom");
              setTo(v);
            }}
            placeholder="To date"
          />
        </div>

        <select
          value={locationId}
          onChange={(e) => setLocationId(e.target.value)}
          className="h-10 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
        >
          <option value="">All locations / areas</option>
          {filtersMeta.locations.map((loc) => (
            <option key={loc.id} value={loc.id}>
              {loc.name} ({loc.type})
            </option>
          ))}
        </select>

        <select
          value={memberId}
          onChange={(e) => setMemberId(e.target.value)}
          className="h-10 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
        >
          <option value="">All member stores</option>
          {filtersMeta.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>

      {/* 6 Report Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-line bg-surface p-1.5 shadow-2xs print:hidden">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              section === t.id ? "bg-accent text-white shadow-2xs" : "text-muted hover:bg-bg hover:text-ink"
            }`}
          >
            <t.icon className="h-3.5 w-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {loading && !payload ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4 animate-pulse">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-2xl border border-line bg-surface" />
          ))}
        </div>
      ) : null}

      {/* TAB 1: EXECUTIVE OVERVIEW */}
      {section === "overview" && payload?.kpis ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Gross Revenue</p>
              <p className="mt-2 text-2xl font-bold tabular-nums text-ink">{formatInr(payload.kpis.gross_revenue_paise)}</p>
              <p className="mt-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                {payload.kpis.revenue_growth_pct >= 0 ? "+" : ""}
                {payload.kpis.revenue_growth_pct}% vs prior period
              </p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Total Orders</p>
              <p className="mt-2 text-2xl font-bold tabular-nums text-ink">{payload.kpis.total_orders.toLocaleString("en-IN")}</p>
              <p className="mt-1 text-xs text-muted">
                {payload.kpis.orders_growth_pct >= 0 ? "+" : ""}
                {payload.kpis.orders_growth_pct}% vs prior period
              </p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Average Order Value</p>
              <p className="mt-2 text-2xl font-bold tabular-nums text-ink">{formatInr(payload.kpis.aov_paise)}</p>
              <p className="mt-1 text-xs text-muted">Net ex-GST: {formatInr(payload.kpis.net_revenue_paise)}</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Transacting Stores</p>
              <p className="mt-2 text-2xl font-bold tabular-nums text-ink">
                {payload.kpis.active_stores} <span className="text-sm font-medium text-muted">/ {payload.kpis.total_stores}</span>
              </p>
              <p className="mt-1 text-xs text-muted">{payload.kpis.customers_count.toLocaleString("en-IN")} total customers</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
              <h3 className="mb-3 text-sm font-bold text-ink">Daily Revenue & Orders Trend</h3>
              <Chart option={overviewTrendOption} height={290} />
            </div>
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <h3 className="mb-3 text-sm font-bold text-ink">Revenue Share by Store</h3>
              {(payload.store_share ?? []).some((s: any) => s.revenue_paise > 0) ? (
                <Chart option={storeShareDonut} height={290} />
              ) : (
                <div className="grid h-[290px] place-items-center text-xs text-muted">No sales recorded in this period.</div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 2: STORE LEADERBOARD */}
      {section === "stores" && payload ? (
        <div className="space-y-5">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h3 className="mb-3 text-sm font-bold text-ink">Top Performing Member Stores (Revenue ₹)</h3>
            <Chart option={topStoresBar} height={Math.max(220, Math.min(360, (payload.top_stores?.length || 4) * 36))} />
          </div>
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-bg text-[11px] uppercase text-muted">
                  <tr>
                    <th className="px-4 py-3">Store</th>
                    <th className="px-4 py-3">Area</th>
                    <th className="px-4 py-3 text-right">SKUs</th>
                    <th className="px-4 py-3 text-right">POS / Online</th>
                    <th className="px-4 py-3 text-right">Orders</th>
                    <th className="px-4 py-3 text-right">AOV</th>
                    <th className="px-4 py-3 text-right">Revenue</th>
                    <th className="px-4 py-3 text-right">Growth</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(payload.leaderboard ?? []).map((row: any) => (
                    <tr key={row.tenant_id} className="hover:bg-bg/50">
                      <td className="px-4 py-3 font-semibold text-ink">{row.name}</td>
                      <td className="px-4 py-3 text-muted">{row.area}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted">{row.active_skus}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted">
                        {row.pos_orders} / {row.online_orders}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink">{row.orders}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted">{formatInr(row.aov_paise)}</td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums text-ink">{formatInr(row.revenue_paise)}</td>
                      <td className={`px-4 py-3 text-right font-semibold tabular-nums ${row.growth_pct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                        {row.growth_pct >= 0 ? "+" : ""}
                        {row.growth_pct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 3: AREA & LOCATIONS ROLLUP */}
      {section === "locations" && payload ? (
        <div className="space-y-5">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h3 className="mb-3 text-sm font-bold text-ink">Revenue & Orders by Area / Complex</h3>
            <Chart option={areasBarOption} height={280} />
          </div>
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-2xs">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="border-b border-line bg-bg text-[11px] uppercase text-muted">
                <tr>
                  <th className="px-4 py-3">Area / Complex</th>
                  <th className="px-4 py-3 text-right">Stores</th>
                  <th className="px-4 py-3 text-right">Active</th>
                  <th className="px-4 py-3 text-right">Orders</th>
                  <th className="px-4 py-3 text-right">AOV</th>
                  <th className="px-4 py-3 text-right">Revenue</th>
                  <th className="px-4 py-3 text-right">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(payload.areas ?? []).map((a: any) => (
                  <tr key={a.area} className="hover:bg-bg/50">
                    <td className="px-4 py-3 font-semibold text-ink">{a.area}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{a.stores_count}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted">{a.active_stores}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">{a.orders}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted">{formatInr(a.aov_paise)}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-ink">{formatInr(a.revenue_paise)}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-accent">{a.revenue_share_pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* TAB 4: CHANNELS & PAYMENTS */}
      {section === "channels" && payload ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h3 className="mb-3 text-sm font-bold text-ink">POS Counter vs Online Store Split</h3>
            <Chart option={channelDonut} height={270} />
          </div>
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h3 className="mb-3 text-sm font-bold text-ink">Collections by Payment Method</h3>
            {(payload.payment_methods ?? []).length > 0 ? (
              <Chart option={paymentsBar} height={270} />
            ) : (
              <div className="grid h-[270px] place-items-center text-xs text-muted">No payments captured in this range.</div>
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 5: CATALOG & TOP PRODUCTS */}
      {section === "catalog" && payload ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
              <h3 className="mb-3 text-sm font-bold text-ink">Top Selling Products Across All Stores</h3>
              {(payload.top_products ?? []).length === 0 ? (
                <p className="py-10 text-center text-xs text-muted">No product sales in this period.</p>
              ) : (
                <div className="max-h-80 overflow-x-auto overflow-y-auto">
                  <table className="w-full min-w-[460px] text-left text-xs">
                    <thead className="sticky top-0 border-b border-line bg-surface text-[11px] uppercase text-muted">
                      <tr>
                        <th className="py-2">Product</th>
                        <th className="py-2">Store</th>
                        <th className="py-2 text-right">Qty</th>
                        <th className="py-2 text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(payload.top_products ?? []).map((p: any) => (
                        <tr key={`${p.tenant_id}-${p.store_item_id}`}>
                          <td className="py-2.5 font-semibold text-ink">{p.product_name}</td>
                          <td className="py-2.5 text-muted">{p.store_name}</td>
                          <td className="py-2.5 text-right tabular-nums">{p.qty_sold}</td>
                          <td className="py-2.5 text-right font-bold tabular-nums text-ink">{formatInr(p.revenue_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <h3 className="mb-3 text-sm font-bold text-ink">Category Revenue Mix</h3>
              {(payload.category_mix ?? []).length > 0 ? (
                <Chart option={categoryDonut} height={270} />
              ) : (
                <div className="grid h-[270px] place-items-center text-xs text-muted">No category data yet.</div>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-ink">
              <Lock className="h-4 w-4 text-accent" />
              Price-Lock & Governance Compliance
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-bg text-[11px] uppercase text-muted">
                  <tr>
                    <th className="px-4 py-2.5">Store</th>
                    <th className="px-4 py-2.5 text-right">Total SKUs</th>
                    <th className="px-4 py-2.5 text-right">Locked Categories</th>
                    <th className="px-4 py-2.5 text-right">Locked SKUs</th>
                    <th className="px-4 py-2.5">Permissions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(payload.price_lock_summary ?? []).map((row: any) => (
                    <tr key={row.tenant_id}>
                      <td className="px-4 py-2.5 font-semibold text-ink">{row.store_name}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{row.total_skus}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{row.locked_categories}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{row.locked_items}</td>
                      <td className="px-4 py-2.5">
                        <StatusBadge status={row.allow_all_permissions ? "active" : "pending"} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 6: TAX, GST & BILLING */}
      {section === "tax-billing" && payload ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <p className="text-[11px] font-semibold uppercase text-muted">Taxable Sales</p>
              <p className="mt-1.5 text-xl font-bold tabular-nums text-ink">{formatInr(payload.totals?.taxable_paise ?? 0)}</p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <p className="text-[11px] font-semibold uppercase text-muted">CGST + SGST</p>
              <p className="mt-1.5 text-xl font-bold tabular-nums text-ink">
                {formatInr((payload.totals?.cgst_paise ?? 0) + (payload.totals?.sgst_paise ?? 0))}
              </p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <p className="text-[11px] font-semibold uppercase text-muted">IGST + Cess</p>
              <p className="mt-1.5 text-xl font-bold tabular-nums text-ink">
                {formatInr((payload.totals?.igst_paise ?? 0) + (payload.totals?.cess_paise ?? 0))}
              </p>
            </div>
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <p className="text-[11px] font-semibold uppercase text-muted">Gross Billed</p>
              <p className="mt-1.5 text-xl font-bold tabular-nums text-ink">{formatInr(payload.totals?.total_paise ?? 0)}</p>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-bg text-[11px] uppercase text-muted">
                  <tr>
                    <th className="px-4 py-3">Store</th>
                    <th className="px-4 py-3">GSTIN</th>
                    <th className="px-4 py-3 text-right">Bills</th>
                    <th className="px-4 py-3 text-right">Taxable</th>
                    <th className="px-4 py-3 text-right">Total GST</th>
                    <th className="px-4 py-3 text-right">Gross</th>
                    <th className="px-4 py-3">Billing Coverage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(payload.store_tax_summary ?? []).map((r: any) => (
                    <tr key={r.tenant_id} className="hover:bg-bg/40">
                      <td className="px-4 py-3 font-semibold text-ink">{r.store_name}</td>
                      <td className="px-4 py-3 font-mono text-muted">{r.gstin}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.invoices_count}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatInr(r.taxable_paise)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted">{formatInr(r.total_tax_paise)}</td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums text-ink">{formatInr(r.total_paise)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${r.billing_covered ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" : "bg-bg text-muted"}`}>
                          {r.plan_name}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
