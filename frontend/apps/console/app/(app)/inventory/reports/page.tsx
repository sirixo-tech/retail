"use client";

import { formatInr } from "@selfx/types";
import { Button, Chart, DatePicker, PageHeader, StatusBadge, notify } from "@selfx/ui";
import type { EChartsCoreOption } from "echarts";
import {
  Activity,
  AlertTriangle,
  BadgePercent,
  BarChart3,
  Boxes,
  Download,
  PackageX,
  RefreshCw,
  Settings,
  ShoppingBag,
  TrendingUp,
  Wallet,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";

interface LocationOption {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
}

interface InventoryAnalyticsPayload {
  range: {
    from: string;
    to: string;
    days: number;
    store_id: string | null;
    valuation_method?: "fifo" | "weighted_average" | string;
    dead_stock_days?: number;
    inventory_classification?: string;
  };
  stock_value: {
    kpis: {
      valuation_method?: "fifo" | "weighted_average" | string;
      total_stock_value_paise: number;
      weighted_avg_stock_value_paise?: number;
      fifo_stock_value_paise?: number;
      total_skus: number;
      in_stock_skus: number;
      low_stock_skus: number;
      out_of_stock_skus: number;
      total_units_on_hand: number;
    };
    category_distribution: Array<{ category: string; value_paise: number; sku_count: number; units: number; share_pct: number }>;
    top_value_items: Array<{ name: string; sku: string; value_paise: number; on_hand: number }>;
    rows: Array<{
      store_item_id: string;
      name: string;
      sku: string;
      category: string;
      location_name: string;
      location_role: string;
      supplier_name: string | null;
      unit_short: string;
      on_hand: number;
      reorder_point: number;
      cost_paise: number;
      value_paise: number;
      share_pct: number;
      status: "in_stock" | "low_stock" | "out_of_stock";
    }>;
  };
  usage: {
    kpis: { total_units_out: number; total_usage_cost_paise: number; avg_daily_units: number; active_moving_skus: number };
    daily_trend: Array<{ date: string; units_out: number; units_in: number; cost_paise: number }>;
    rows: Array<{
      store_item_id: string;
      name: string;
      sku: string;
      unit_short: string;
      location_name: string;
      sold_qty: number;
      transfer_out_qty: number;
      waste_qty: number;
      total_out_qty: number;
      avg_daily_usage: number;
      usage_cost_paise: number;
    }>;
  };
  turnover: {
    kpis: { avg_turnover_ratio: number; fast_moving_count: number; slow_moving_count: number; dead_stock_count: number; dead_stock_value_paise: number };
    velocity_pie: Array<{ label: string; count: number }>;
    rows: Array<{
      store_item_id: string;
      name: string;
      sku: string;
      location_name: string;
      unit_short: string;
      on_hand: number;
      units_moved: number;
      turnover_ratio: number;
      days_of_cover: number | null;
      value_paise: number;
      velocity: "fast" | "normal" | "slow" | "dead";
    }>;
  };
  forecast: {
    kpis: { needs_reorder_count: number; critical_stockout_count: number; suggested_order_units: number; estimated_restock_cost_paise: number };
    rows: Array<{
      store_item_id: string;
      name: string;
      sku: string;
      location_name: string;
      supplier_name: string | null;
      unit_short: string;
      on_hand: number;
      reorder_point: number;
      avg_daily_usage: number;
      days_until_stockout: number | null;
      suggested_reorder_qty: number;
      estimated_cost_paise: number;
      urgency: "critical" | "warning" | "healthy";
    }>;
  };
  cogs_margin: {
    kpis: { revenue_paise: number; cogs_paise: number; gross_profit_paise: number; gross_margin_pct: number };
    daily_trend: Array<{ date: string; revenue_paise: number; cogs_paise: number; profit_paise: number }>;
    rows: Array<{
      store_item_id: string;
      name: string;
      sku: string;
      category: string;
      qty_sold: number;
      revenue_paise: number;
      cogs_paise: number;
      gross_profit_paise: number;
      margin_pct: number;
    }>;
  };
  waste: {
    kpis: { total_waste_units: number; total_waste_cost_paise: number; waste_events_count: number; shrinkage_pct_of_stock: number };
    by_reason: Array<{ reason: string; units: number; cost_paise: number; events: number }>;
    rows: Array<{
      store_item_id: string;
      name: string;
      sku: string;
      location_name: string;
      unit_short: string;
      reason: string;
      units_lost: number;
      cost_paise: number;
      last_event_at: string;
    }>;
  };
  purchasing: {
    kpis: { total_po_spend_paise: number; total_paid_paise: number; total_due_paise: number; po_count: number; suppliers_engaged: number };
    spend_by_supplier: Array<{
      supplier_id: string;
      supplier_name: string;
      po_count: number;
      received_count: number;
      total_spend_paise: number;
      paid_paise: number;
      due_paise: number;
      share_pct: number;
    }>;
    rows: Array<{
      supplier_id: string;
      supplier_name: string;
      po_count: number;
      received_count: number;
      total_spend_paise: number;
      paid_paise: number;
      due_paise: number;
      share_pct: number;
    }>;
  };
}

type ReportTab = "stock_value" | "usage" | "turnover" | "forecast" | "cogs_margin" | "waste" | "purchasing";

const TABS: Array<{ id: ReportTab; label: string; subtitle: string }> = [
  { id: "stock_value", label: "Stock Value", subtitle: "Live snapshot of what is on the shelf right now and what it is worth at current unit cost. Not affected by date range." },
  { id: "usage", label: "Usage & Velocity", subtitle: "Stock outflow across sales, inter-branch transfers, and shrinkage for the selected period." },
  { id: "turnover", label: "Turnover & Dead Stock", subtitle: "Annualized stock turnover ratios, days of cover, and non-moving dead stock tying up capital." },
  { id: "forecast", label: "Reorder Forecast", subtitle: "Projected days until stockout and suggested replenishment quantities by supplier." },
  { id: "cogs_margin", label: "COGS & Margin", subtitle: "Retail revenue versus cost of goods sold and gross profit margin by product." },
  { id: "waste", label: "Waste & Shrinkage", subtitle: "Expired, damaged, and lost stock write-offs categorized by root cause." },
  { id: "purchasing", label: "Purchasing Spend", subtitle: "Purchase order spend, paid settlements, and outstanding payables grouped by supplier." },
];

const CHART_PALETTE = ["#7c3aed", "#10b981", "#f59e0b", "#0ea5e9", "#f43f5e", "#6366f1", "#14b8a6", "#ec4899"];

type InventoryClassFilter = "" | "company_perishable" | "company_non_food";

function resolveTabParam(raw: string | null): ReportTab {
  if (!raw) return "stock_value";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "dead-stock" || normalized === "dead_stock" || normalized === "turnover") return "turnover";
  if (normalized === "shrinkage" || normalized === "waste") return "waste";
  const match = TABS.find((t) => t.id === normalized);
  return match ? match.id : "stock_value";
}

export default function InventoryReportsPage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-2xl border border-line bg-surface p-16 text-center text-xs text-muted">
          Loading inventory reports...
        </div>
      }
    >
      <InventoryReportsContent />
    </Suspense>
  );
}

function InventoryReportsContent() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");

  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [storeId, setStoreId] = useState("ALL");
  const [classification, setClassification] = useState<InventoryClassFilter>("");
  const [preset, setPreset] = useState("30d");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [activeTab, setActiveTab] = useState<ReportTab>(() => resolveTabParam(tabParam));
  const [data, setData] = useState<InventoryAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (tabParam) {
      setActiveTab(resolveTabParam(tabParam));
    }
  }, [tabParam]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (storeId && storeId !== "ALL") qs.set("store_id", storeId);
      if (classification) qs.set("inventory_classification", classification);
      if (fromDate) qs.set("from", fromDate);
      if (toDate) qs.set("to", toDate);
      if (!fromDate && !toDate) qs.set("preset", preset);

      const res = await fetch(`/api/v1/reports/v2/inventory-analytics?${qs.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        notify.error("Could not load inventory analytics.");
        return;
      }
      const json = (await res.json()) as { data?: InventoryAnalyticsPayload };
      setData(json.data ?? null);
    } catch {
      notify.error("Network error while loading inventory reports.");
    } finally {
      setLoading(false);
    }
  }, [storeId, classification, preset, fromDate, toDate]);

  useEffect(() => {
    void Promise.all([
      fetch("/api/v1/stores", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/v1/warehouses", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([st, wh]) => {
        const stList: LocationOption[] = Array.isArray(st?.data?.stores) ? st.data.stores : Array.isArray(st?.data) ? st.data : [];
        const whList: LocationOption[] = Array.isArray(wh?.data?.warehouses) ? wh.data.warehouses : Array.isArray(wh?.data) ? wh.data : [];
        const map = new Map<string, LocationOption>();
        for (const w of whList) map.set(w.id, { ...w, location_role: "warehouse" });
        for (const s of stList) if (!map.has(s.id)) map.set(s.id, { ...s, location_role: s.location_role || "store" });
        setLocations(Array.from(map.values()));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const activeLocationName = useMemo(() => {
    if (storeId === "ALL") return "All Locations";
    return locations.find((l) => l.id === storeId)?.name || "Selected Location";
  }, [locations, storeId]);

  const tabMeta = TABS.find((t) => t.id === activeTab)!;

  // Chart Options
  const categoryDonutOption: EChartsCoreOption = useMemo(() => {
    const items = data?.stock_value.category_distribution ?? [];
    return {
      color: CHART_PALETTE,
      tooltip: {
        trigger: "item",
        formatter: (p: any) =>
          `<strong>${p.name}</strong><br/>Value: ₹${Number(p.value || 0).toLocaleString("en-IN")}<br/>Share: ${p.percent}%`,
      },
      legend: { bottom: 0, icon: "circle", itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11, color: "#64748b" } },
      series: [
        {
          name: "Category Value",
          type: "pie",
          radius: ["52%", "78%"],
          center: ["50%", "43%"],
          itemStyle: { borderRadius: 8, borderColor: "#ffffff", borderWidth: 2 },
          label: { show: false },
          data: items.slice(0, 8).map((c) => ({
            name: c.category,
            value: Math.round(c.value_paise / 100),
          })),
        },
      ],
    };
  }, [data]);

  const topSkusBarOption: EChartsCoreOption = useMemo(() => {
    const items = data?.stock_value.top_value_items ?? [];
    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (v: unknown) => `₹${Number(v ?? 0).toLocaleString("en-IN")}`,
      },
      grid: { left: 12, right: 16, top: 16, bottom: 28, containLabel: true },
      xAxis: {
        type: "category",
        data: items.map((i) => (i.name.length > 14 ? `${i.name.slice(0, 12)}…` : i.name)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748b", fontSize: 11 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: "#e2e8f0", type: "dashed" } },
        axisLabel: { color: "#64748b", fontSize: 11, formatter: (v: number) => (v >= 1000 ? `₹${(v / 1000).toFixed(0)}k` : `₹${v}`) },
      },
      series: [
        {
          name: "Stock Value",
          type: "bar",
          barMaxWidth: 32,
          itemStyle: { color: "#7c3aed", borderRadius: [8, 8, 0, 0] },
          data: items.map((i) => Math.round(i.value_paise / 100)),
        },
      ],
    };
  }, [data]);

  const usageTrendOption: EChartsCoreOption = useMemo(() => {
    const trend = data?.usage.daily_trend ?? [];
    return {
      color: ["#7c3aed", "#10b981"],
      tooltip: { trigger: "axis" },
      legend: { bottom: 0, textStyle: { fontSize: 11, color: "#64748b" } },
      grid: { left: 12, right: 16, top: 18, bottom: 36, containLabel: true },
      xAxis: {
        type: "category",
        data: trend.map((d) => d.date.slice(5)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748b", fontSize: 11 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: "#e2e8f0", type: "dashed" } },
        axisLabel: { color: "#64748b", fontSize: 11 },
      },
      series: [
        {
          name: "Units Out",
          type: "line",
          smooth: true,
          areaStyle: { opacity: 0.16 },
          data: trend.map((d) => d.units_out),
        },
        {
          name: "Units In",
          type: "line",
          smooth: true,
          areaStyle: { opacity: 0.12 },
          data: trend.map((d) => d.units_in),
        },
      ],
    };
  }, [data]);

  const velocityPieOption: EChartsCoreOption = useMemo(() => {
    const pie = data?.turnover.velocity_pie ?? [];
    return {
      color: ["#10b981", "#0ea5e9", "#f59e0b", "#ef4444"],
      tooltip: { trigger: "item", formatter: "{b}: <strong>{c} SKUs</strong> ({d}%)" },
      legend: { bottom: 0, icon: "circle", textStyle: { fontSize: 11, color: "#64748b" } },
      series: [
        {
          name: "Stock Velocity",
          type: "pie",
          radius: ["54%", "78%"],
          center: ["50%", "44%"],
          itemStyle: { borderRadius: 8, borderColor: "#ffffff", borderWidth: 2 },
          label: { show: false },
          data: pie.map((p) => ({ name: p.label, value: p.count })),
        },
      ],
    };
  }, [data]);

  const cogsTrendOption: EChartsCoreOption = useMemo(() => {
    const trend = data?.cogs_margin.daily_trend ?? [];
    return {
      color: ["#7c3aed", "#f59e0b", "#10b981"],
      tooltip: {
        trigger: "axis",
        valueFormatter: (v: unknown) => `₹${Number(v ?? 0).toLocaleString("en-IN")}`,
      },
      legend: { bottom: 0, textStyle: { fontSize: 11, color: "#64748b" } },
      grid: { left: 12, right: 16, top: 18, bottom: 36, containLabel: true },
      xAxis: {
        type: "category",
        data: trend.map((d) => d.date.slice(5)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748b", fontSize: 11 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: "#e2e8f0", type: "dashed" } },
        axisLabel: { color: "#64748b", fontSize: 11, formatter: (v: number) => (v >= 1000 ? `₹${(v / 1000).toFixed(0)}k` : `₹${v}`) },
      },
      series: [
        { name: "Revenue", type: "bar", barMaxWidth: 20, itemStyle: { borderRadius: [6, 6, 0, 0] }, data: trend.map((d) => Math.round(d.revenue_paise / 100)) },
        { name: "COGS", type: "bar", barMaxWidth: 20, itemStyle: { borderRadius: [6, 6, 0, 0] }, data: trend.map((d) => Math.round(d.cogs_paise / 100)) },
        { name: "Gross Profit", type: "line", smooth: true, data: trend.map((d) => Math.round(d.profit_paise / 100)) },
      ],
    };
  }, [data]);

  const wastePieOption: EChartsCoreOption = useMemo(() => {
    const items = data?.waste.by_reason ?? [];
    return {
      color: ["#ef4444", "#f59e0b", "#6366f1", "#ec4899"],
      tooltip: {
        trigger: "item",
        formatter: (p: any) => `<strong>${p.name}</strong><br/>Cost: ₹${Number(p.value || 0).toLocaleString("en-IN")} (${p.percent}%)`,
      },
      legend: { bottom: 0, icon: "circle", textStyle: { fontSize: 11, color: "#64748b" } },
      series: [
        {
          name: "Shrinkage Cause",
          type: "pie",
          radius: ["52%", "78%"],
          center: ["50%", "44%"],
          itemStyle: { borderRadius: 8, borderColor: "#ffffff", borderWidth: 2 },
          label: { show: false },
          data: items.map((r) => ({ name: r.reason, value: Math.round(r.cost_paise / 100) })),
        },
      ],
    };
  }, [data]);

  const purchasingBarOption: EChartsCoreOption = useMemo(() => {
    const items = data?.purchasing.spend_by_supplier ?? [];
    return {
      color: ["#7c3aed", "#10b981"],
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (v: unknown) => `₹${Number(v ?? 0).toLocaleString("en-IN")}`,
      },
      legend: { bottom: 0, textStyle: { fontSize: 11, color: "#64748b" } },
      grid: { left: 12, right: 16, top: 18, bottom: 36, containLabel: true },
      xAxis: {
        type: "category",
        data: items.map((s) => (s.supplier_name.length > 14 ? `${s.supplier_name.slice(0, 12)}…` : s.supplier_name)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748b", fontSize: 11 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: "#e2e8f0", type: "dashed" } },
        axisLabel: { color: "#64748b", fontSize: 11, formatter: (v: number) => (v >= 1000 ? `₹${(v / 1000).toFixed(0)}k` : `₹${v}`) },
      },
      series: [
        { name: "Total PO Spend", type: "bar", barMaxWidth: 26, itemStyle: { borderRadius: [6, 6, 0, 0] }, data: items.map((s) => Math.round(s.total_spend_paise / 100)) },
        { name: "Paid", type: "bar", barMaxWidth: 26, itemStyle: { borderRadius: [6, 6, 0, 0] }, data: items.map((s) => Math.round(s.paid_paise / 100)) },
      ],
    };
  }, [data]);

  function handleExportCsv() {
    if (!data) return;
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];

    if (activeTab === "stock_value") {
      headers = ["Item", "SKU", "Location", "Supplier", "On Hand", "Reorder At", "Cost (INR)", "Value (INR)", "Share %", "Status"];
      rows = data.stock_value.rows.map((r) => [r.name, r.sku, r.location_name, r.supplier_name ?? "", r.on_hand, r.reorder_point, (r.cost_paise / 100).toFixed(2), (r.value_paise / 100).toFixed(2), r.share_pct, r.status]);
    } else if (activeTab === "usage") {
      headers = ["Item", "SKU", "Location", "Sold Qty", "Transfers Out", "Waste Qty", "Total Out", "Avg Daily", "Usage Cost (INR)"];
      rows = data.usage.rows.map((r) => [r.name, r.sku, r.location_name, r.sold_qty, r.transfer_out_qty, r.waste_qty, r.total_out_qty, r.avg_daily_usage, (r.usage_cost_paise / 100).toFixed(2)]);
    } else if (activeTab === "turnover") {
      headers = ["Item", "SKU", "Location", "On Hand", "Units Moved", "Turnover Ratio", "Days of Cover", "Value (INR)", "Velocity"];
      rows = data.turnover.rows.map((r) => [r.name, r.sku, r.location_name, r.on_hand, r.units_moved, r.turnover_ratio, r.days_of_cover ?? "∞", (r.value_paise / 100).toFixed(2), r.velocity]);
    } else if (activeTab === "forecast") {
      headers = ["Item", "SKU", "Location", "Supplier", "On Hand", "Reorder At", "Daily Usage", "Days to Stockout", "Suggested Reorder", "Est. Cost (INR)", "Urgency"];
      rows = data.forecast.rows.map((r) => [r.name, r.sku, r.location_name, r.supplier_name ?? "", r.on_hand, r.reorder_point, r.avg_daily_usage, r.days_until_stockout ?? "∞", r.suggested_reorder_qty, (r.estimated_cost_paise / 100).toFixed(2), r.urgency]);
    } else if (activeTab === "cogs_margin") {
      headers = ["Product", "SKU", "Category", "Qty Sold", "Revenue (INR)", "COGS (INR)", "Gross Profit (INR)", "Margin %"];
      rows = data.cogs_margin.rows.map((r) => [r.name, r.sku, r.category, r.qty_sold, (r.revenue_paise / 100).toFixed(2), (r.cogs_paise / 100).toFixed(2), (r.gross_profit_paise / 100).toFixed(2), r.margin_pct]);
    } else if (activeTab === "waste") {
      headers = ["Item", "SKU", "Location", "Reason", "Units Lost", "Cost Value (INR)", "Last Event"];
      rows = data.waste.rows.map((r) => [r.name, r.sku, r.location_name, r.reason, r.units_lost, (r.cost_paise / 100).toFixed(2), r.last_event_at]);
    } else {
      headers = ["Supplier", "PO Count", "Received POs", "Total Spend (INR)", "Paid (INR)", "Due (INR)", "Share %"];
      rows = data.purchasing.rows.map((r) => [r.supplier_name, r.po_count, r.received_count, (r.total_spend_paise / 100).toFixed(2), (r.paid_paise / 100).toFixed(2), (r.due_paise / 100).toFixed(2), r.share_pct]);
    }

    const escCsv = (v: string | number | null | undefined) => {
      const raw = String(v ?? "");
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const csv = [headers, ...rows]
      .map((line) => line.map(escCsv).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `inventory-report-${activeTab}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const valuationMethod =
    data?.stock_value?.kpis?.valuation_method ?? data?.range?.valuation_method ?? "weighted_average";
  const valuationLabel =
    valuationMethod === "fifo" ? "True FIFO (Batch Layers)" : "Weighted Average";

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<BarChart3 className="h-5 w-5" />}
        title="Inventory Reports"
        description="Stock valuation, consumption velocity, dead stock turnover, reorder forecast, COGS & margin, shrinkage, and supplier purchasing spend."
        chips={[
          { label: activeTab === "stock_value" ? "Live snapshot" : `${data?.range.days ?? 30}d window`, tone: "ok" },
          { label: `Valuation: ${valuationLabel}`, tone: valuationMethod === "fifo" ? "ok" : "neutral" },
          { label: activeLocationName, tone: "neutral" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey="reports" />
            <Link
              href="/reports/settings"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-bg"
            >
              <Settings className="h-3.5 w-3.5 text-muted" />
              Valuation Basis
            </Link>
            <Button variant="secondary" onClick={() => void loadReport()}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button variant="secondary" onClick={handleExportCsv} disabled={!data}>
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
          </div>
        }
      />

      {/* Tabs + Location, Classification & Date Filters Bar */}
      <div className="space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-bg p-1">
            {TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    active ? "bg-accent text-accent-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter by inventory classification"
              className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1"
            >
              {(
                [
                  { id: "", label: "All Classes" },
                  { id: "company_perishable", label: "Perishable (Class 1)" },
                  { id: "company_non_food", label: "Non-Food (Class 2)" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id || "all"}
                  type="button"
                  onClick={() => setClassification(opt.id)}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    classification === opt.id
                      ? "bg-accent text-accent-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              value={storeId}
              onChange={(e) => setStoreId(e.target.value)}
              aria-label="Filter report by location"
              className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="ALL">All Warehouses &amp; Stores</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name} ({loc.location_role === "warehouse" ? "Warehouse" : "Store"})
                </option>
              ))}
            </select>

            {activeTab !== "stock_value" ? (
              <>
                <select
                  value={preset}
                  onChange={(e) => {
                    setPreset(e.target.value);
                    setFromDate("");
                    setToDate("");
                  }}
                  aria-label="Date preset"
                  className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="90d">Last 90 days</option>
                  <option value="this_month">This month</option>
                </select>
                <div className="w-[140px]">
                  <DatePicker value={fromDate} onChange={setFromDate} placeholder="From" />
                </div>
                <div className="w-[140px]">
                  <DatePicker value={toDate} onChange={setToDate} placeholder="To" />
                </div>
              </>
            ) : null}
          </div>
        </div>
        <p className="text-xs text-muted">{tabMeta.subtitle}</p>
      </div>

      {loading && !data ? (
        <div className="rounded-2xl border border-line bg-surface p-16 text-center text-xs text-muted">
          Calculating real-time inventory analytics...
        </div>
      ) : !data ? (
        <div className="rounded-2xl border border-line bg-surface p-16 text-center text-xs text-muted">
          No analytics data available.
        </div>
      ) : (
        <>
          {/* TAB 1: STOCK VALUE */}
          {activeTab === "stock_value" ? (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard
                  icon={Wallet}
                  tone="emerald"
                  label={`Stock Value (${valuationMethod === "fifo" ? "FIFO" : "WAC"})`}
                  value={formatInr(data.stock_value.kpis.total_stock_value_paise)}
                  sub={
                    valuationMethod === "fifo" && typeof data.stock_value.kpis.weighted_avg_stock_value_paise === "number"
                      ? `Weighted Avg basis: ${formatInr(data.stock_value.kpis.weighted_avg_stock_value_paise)}`
                      : typeof data.stock_value.kpis.fifo_stock_value_paise === "number"
                        ? `True FIFO basis: ${formatInr(data.stock_value.kpis.fifo_stock_value_paise)}`
                        : valuationLabel
                  }
                />
                <KpiCard icon={Boxes} tone="accent" label="Total SKUs" value={`${data.stock_value.kpis.total_skus}`} sub={`${data.stock_value.kpis.total_units_on_hand} units`} />
                <KpiCard icon={AlertTriangle} tone="amber" label="Low Stock" value={`${data.stock_value.kpis.low_stock_skus}`} />
                <KpiCard icon={PackageX} tone="rose" label="Out of Stock" value={`${data.stock_value.kpis.out_of_stock_skus}`} />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                  <h3 className="text-sm font-semibold text-ink">Valuation by Category</h3>
                  <p className="text-xs text-muted">Share of total on-hand inventory value across retail categories.</p>
                  <div className="mt-3">
                    {data.stock_value.category_distribution.length > 0 ? (
                      <Chart option={categoryDonutOption} height={260} />
                    ) : (
                      <EmptyChart label="No valued inventory yet." />
                    )}
                  </div>
                </div>
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                  <h3 className="text-sm font-semibold text-ink">Top 10 Highest-Value SKUs</h3>
                  <p className="text-xs text-muted">Products carrying the highest stock capital right now.</p>
                  <div className="mt-3">
                    {data.stock_value.top_value_items.length > 0 ? (
                      <Chart option={topSkusBarOption} height={260} />
                    ) : (
                      <EmptyChart label="No stock items to chart." />
                    )}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-surface shadow-2xs">
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                  <h3 className="text-sm font-semibold text-ink">Stock Value Breakdown</h3>
                  <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                    {data.stock_value.rows.length} rows
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                        <th className="px-4 py-3">Item</th>
                        <th className="px-4 py-3">Location</th>
                        <th className="px-4 py-3">Supplier</th>
                        <th className="px-4 py-3 text-right">On Hand</th>
                        <th className="px-4 py-3 text-right">Reorder At</th>
                        <th className="px-4 py-3 text-right">Cost / Unit</th>
                        <th className="px-4 py-3 text-right">Value</th>
                        <th className="px-4 py-3 text-right">Share</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {data.stock_value.rows.map((r) => (
                        <tr key={r.store_item_id} className="hover:bg-surface-muted/35">
                          <td className="px-4 py-2.5">
                            <p className="font-semibold text-ink">{r.name}</p>
                            <p className="font-mono text-[11px] text-muted">{r.sku}</p>
                          </td>
                          <td className="px-4 py-2.5 text-muted">{r.location_name}</td>
                          <td className="px-4 py-2.5 text-muted">{r.supplier_name || "—"}</td>
                          <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">{r.on_hand} {r.unit_short}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.reorder_point} {r.unit_short}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-ink">{formatInr(r.cost_paise)}</td>
                          <td className="px-4 py-2.5 text-right font-bold tabular-nums text-ink">{formatInr(r.value_paise)}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.share_pct}%</td>
                          <td className="px-4 py-2.5">
                            {r.status === "out_of_stock" ? (
                              <StatusBadge status="out_of_stock">Out of Stock</StatusBadge>
                            ) : r.status === "low_stock" ? (
                              <StatusBadge status="low_stock">Low Stock</StatusBadge>
                            ) : (
                              <StatusBadge status="in_stock">In Stock</StatusBadge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB 2: USAGE & VELOCITY */}
          {activeTab === "usage" ? (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard icon={Activity} tone="accent" label="Total Units Out" value={`${data.usage.kpis.total_units_out}`} />
                <KpiCard icon={Wallet} tone="emerald" label="Usage Cost" value={formatInr(data.usage.kpis.total_usage_cost_paise)} />
                <KpiCard icon={TrendingUp} tone="sky" label="Avg Daily Usage" value={`${data.usage.kpis.avg_daily_units}/day`} />
                <KpiCard icon={Boxes} tone="amber" label="Active Moving SKUs" value={`${data.usage.kpis.active_moving_skus}`} />
              </div>

              <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                <h3 className="text-sm font-semibold text-ink">Daily Stock Movement Flow (In vs Out)</h3>
                <div className="mt-3">
                  {data.usage.daily_trend.length > 0 ? (
                    <Chart option={usageTrendOption} height={260} />
                  ) : (
                    <EmptyChart label="No stock movements recorded in this date window." />
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-surface shadow-2xs overflow-x-auto">
                <table className="w-full min-w-[740px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      <th className="px-4 py-3">Item</th>
                      <th className="px-4 py-3">Location</th>
                      <th className="px-4 py-3 text-right">Sold</th>
                      <th className="px-4 py-3 text-right">Transfer Out</th>
                      <th className="px-4 py-3 text-right">Waste</th>
                      <th className="px-4 py-3 text-right">Total Out</th>
                      <th className="px-4 py-3 text-right">Avg / Day</th>
                      <th className="px-4 py-3 text-right">Cost Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.usage.rows.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-10 text-center text-muted">No outflow recorded in this period.</td></tr>
                    ) : data.usage.rows.map((r) => (
                      <tr key={r.store_item_id} className="hover:bg-surface-muted/35">
                        <td className="px-4 py-2.5"><p className="font-semibold text-ink">{r.name}</p><p className="font-mono text-[11px] text-muted">{r.sku}</p></td>
                        <td className="px-4 py-2.5 text-muted">{r.location_name}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-ink">{r.sold_qty}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.transfer_out_qty}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-rose-600 dark:text-rose-400">{r.waste_qty}</td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums text-ink">{r.total_out_qty} {r.unit_short}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.avg_daily_usage}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">{formatInr(r.usage_cost_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* TAB 3: TURNOVER & DEAD STOCK */}
          {activeTab === "turnover" ? (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard icon={TrendingUp} tone="accent" label="Avg Turnover Ratio" value={`${data.turnover.kpis.avg_turnover_ratio}×/yr`} />
                <KpiCard icon={Zap} tone="emerald" label="Fast Moving SKUs" value={`${data.turnover.kpis.fast_moving_count}`} />
                <KpiCard icon={AlertTriangle} tone="amber" label="Slow Moving SKUs" value={`${data.turnover.kpis.slow_moving_count}`} />
                <KpiCard icon={PackageX} tone="rose" label="Dead Stock Capital" value={formatInr(data.turnover.kpis.dead_stock_value_paise)} sub={`${data.turnover.kpis.dead_stock_count} zero-sale SKUs`} />
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                  <h3 className="text-sm font-semibold text-ink">SKU Velocity Mix</h3>
                  <div className="mt-3"><Chart option={velocityPieOption} height={240} /></div>
                </div>
                <div className="lg:col-span-2 rounded-2xl border border-line bg-surface shadow-2xs overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                        <th className="px-4 py-3">Item</th>
                        <th className="px-4 py-3 text-right">On Hand</th>
                        <th className="px-4 py-3 text-right">Moved</th>
                        <th className="px-4 py-3 text-right">Turnover</th>
                        <th className="px-4 py-3 text-right">Cover</th>
                        <th className="px-4 py-3 text-right">Capital</th>
                        <th className="px-4 py-3">Class</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {data.turnover.rows.slice(0, 30).map((r) => (
                        <tr key={r.store_item_id} className="hover:bg-surface-muted/35">
                          <td className="px-4 py-2.5"><p className="font-semibold text-ink">{r.name}</p><p className="font-mono text-[11px] text-muted">{r.sku} · {r.location_name}</p></td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-ink">{r.on_hand} {r.unit_short}</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.units_moved}</td>
                          <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">{r.turnover_ratio}×</td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.days_of_cover !== null ? `${r.days_of_cover}d` : "∞"}</td>
                          <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">{formatInr(r.value_paise)}</td>
                          <td className="px-4 py-2.5">
                            <StatusBadge status={r.velocity === "fast" ? "active" : r.velocity === "dead" ? "failed" : r.velocity === "slow" ? "pending" : "in_transit"}>
                              {r.velocity === "dead" ? "Dead Stock" : r.velocity.charAt(0).toUpperCase() + r.velocity.slice(1)}
                            </StatusBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB 4: REORDER FORECAST */}
          {activeTab === "forecast" ? (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard icon={AlertTriangle} tone="amber" label="Needs Reorder" value={`${data.forecast.kpis.needs_reorder_count}`} />
                <KpiCard icon={PackageX} tone="rose" label="Critical (≤ 3d / OOS)" value={`${data.forecast.kpis.critical_stockout_count}`} />
                <KpiCard icon={Boxes} tone="accent" label="Suggested Units" value={`${data.forecast.kpis.suggested_order_units}`} />
                <KpiCard icon={Wallet} tone="emerald" label="Est. Restock Budget" value={formatInr(data.forecast.kpis.estimated_restock_cost_paise)} />
              </div>

              <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                  <h3 className="text-sm font-semibold text-ink">Replenishment Priority Queue</h3>
                  <Link href="/inventory/purchase-orders" className="cursor-pointer text-xs font-semibold text-accent hover:underline">
                    Open Purchase Orders →
                  </Link>
                </div>
                <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      <th className="px-4 py-3">Item</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3 text-right">On Hand</th>
                      <th className="px-4 py-3 text-right">Reorder At</th>
                      <th className="px-4 py-3 text-right">Days Left</th>
                      <th className="px-4 py-3 text-right">Suggested Order</th>
                      <th className="px-4 py-3 text-right">Est. Cost</th>
                      <th className="px-4 py-3">Urgency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.forecast.rows.map((r) => (
                      <tr key={r.store_item_id} className="hover:bg-surface-muted/35">
                        <td className="px-4 py-2.5"><p className="font-semibold text-ink">{r.name}</p><p className="font-mono text-[11px] text-muted">{r.sku} · {r.location_name}</p></td>
                        <td className="px-4 py-2.5 text-muted">{r.supplier_name || "Unassigned"}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">{r.on_hand} {r.unit_short}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.reorder_point}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.days_until_stockout !== null ? `${r.days_until_stockout}d` : "—"}</td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums text-accent">{r.suggested_reorder_qty} {r.unit_short}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">{formatInr(r.estimated_cost_paise)}</td>
                        <td className="px-4 py-2.5">
                          <StatusBadge status={r.urgency === "critical" ? "failed" : r.urgency === "warning" ? "pending" : "active"}>
                            {r.urgency === "critical" ? "Critical" : r.urgency === "warning" ? "Reorder Soon" : "Healthy"}
                          </StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB 5: COGS & MARGIN */}
          {activeTab === "cogs_margin" ? (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard icon={Wallet} tone="accent" label="Sales Revenue" value={formatInr(data.cogs_margin.kpis.revenue_paise)} />
                <KpiCard icon={ShoppingBag} tone="amber" label="Total COGS" value={formatInr(data.cogs_margin.kpis.cogs_paise)} />
                <KpiCard icon={TrendingUp} tone="emerald" label="Gross Profit" value={formatInr(data.cogs_margin.kpis.gross_profit_paise)} />
                <KpiCard icon={BadgePercent} tone="sky" label="Gross Margin" value={`${data.cogs_margin.kpis.gross_margin_pct}%`} />
              </div>

              <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                <h3 className="text-sm font-semibold text-ink">Revenue vs COGS &amp; Gross Profit Trend</h3>
                <div className="mt-3">
                  {data.cogs_margin.daily_trend.length > 0 ? (
                    <Chart option={cogsTrendOption} height={260} />
                  ) : (
                    <EmptyChart label="No sales recorded in this date window." />
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-surface shadow-2xs overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3 text-right">Qty Sold</th>
                      <th className="px-4 py-3 text-right">Revenue</th>
                      <th className="px-4 py-3 text-right">COGS</th>
                      <th className="px-4 py-3 text-right">Gross Profit</th>
                      <th className="px-4 py-3 text-right">Margin %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.cogs_margin.rows.length === 0 ? (
                      <tr><td colSpan={7} className="px-4 py-10 text-center text-muted">No product sales in this period.</td></tr>
                    ) : data.cogs_margin.rows.map((r, i) => (
                      <tr key={`${r.sku}-${i}`} className="hover:bg-surface-muted/35">
                        <td className="px-4 py-2.5"><p className="font-semibold text-ink">{r.name}</p><p className="font-mono text-[11px] text-muted">{r.sku}</p></td>
                        <td className="px-4 py-2.5 text-muted">{r.category}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-ink">{r.qty_sold}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-ink">{formatInr(r.revenue_paise)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-muted">{formatInr(r.cogs_paise)}</td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{formatInr(r.gross_profit_paise)}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">{r.margin_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* TAB 6: WASTE & SHRINKAGE */}
          {activeTab === "waste" ? (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard icon={PackageX} tone="rose" label="Shrinkage Value" value={formatInr(data.waste.kpis.total_waste_cost_paise)} />
                <KpiCard icon={AlertTriangle} tone="amber" label="Units Lost" value={`${data.waste.kpis.total_waste_units}`} />
                <KpiCard icon={Activity} tone="accent" label="Write-Off Events" value={`${data.waste.kpis.waste_events_count}`} />
                <KpiCard icon={BarChart3} tone="sky" label="% of Stock Value" value={`${data.waste.kpis.shrinkage_pct_of_stock}%`} />
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                  <h3 className="text-sm font-semibold text-ink">Loss by Cause</h3>
                  <div className="mt-3">
                    {data.waste.by_reason.length > 0 ? <Chart option={wastePieOption} height={240} /> : <EmptyChart label="Zero waste recorded — great job!" />}
                  </div>
                </div>
                <div className="lg:col-span-2 rounded-2xl border border-line bg-surface shadow-2xs overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                        <th className="px-4 py-3">Item</th>
                        <th className="px-4 py-3">Location</th>
                        <th className="px-4 py-3">Cause</th>
                        <th className="px-4 py-3 text-right">Units Lost</th>
                        <th className="px-4 py-3 text-right">Cost Impact</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {data.waste.rows.length === 0 ? (
                        <tr><td colSpan={5} className="px-4 py-10 text-center text-muted">No damaged, expired, or lost stock in this period.</td></tr>
                      ) : data.waste.rows.map((r, idx) => (
                        <tr key={`${r.store_item_id}-${idx}`} className="hover:bg-surface-muted/35">
                          <td className="px-4 py-2.5"><p className="font-semibold text-ink">{r.name}</p><p className="font-mono text-[11px] text-muted">{r.sku}</p></td>
                          <td className="px-4 py-2.5 text-muted">{r.location_name}</td>
                          <td className="px-4 py-2.5"><StatusBadge status="expired">{r.reason}</StatusBadge></td>
                          <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">-{r.units_lost} {r.unit_short}</td>
                          <td className="px-4 py-2.5 text-right font-bold tabular-nums text-ink">{formatInr(r.cost_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB 7: PURCHASING SPEND */}
          {activeTab === "purchasing" ? (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard icon={ShoppingBag} tone="accent" label="Total PO Spend" value={formatInr(data.purchasing.kpis.total_po_spend_paise)} sub={`${data.purchasing.kpis.po_count} purchase orders`} />
                <KpiCard icon={Wallet} tone="emerald" label="Paid to Suppliers" value={formatInr(data.purchasing.kpis.total_paid_paise)} />
                <KpiCard icon={AlertTriangle} tone="amber" label="Outstanding Payable" value={formatInr(data.purchasing.kpis.total_due_paise)} />
                <KpiCard icon={Boxes} tone="sky" label="Active Suppliers" value={`${data.purchasing.kpis.suppliers_engaged}`} />
              </div>

              <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                <h3 className="text-sm font-semibold text-ink">Procurement Spend vs Paid by Supplier</h3>
                <div className="mt-3">
                  {data.purchasing.spend_by_supplier.length > 0 ? (
                    <Chart option={purchasingBarOption} height={260} />
                  ) : (
                    <EmptyChart label="No purchase orders issued in this date window." />
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-surface shadow-2xs overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3 text-right">PO Count</th>
                      <th className="px-4 py-3 text-right">Received</th>
                      <th className="px-4 py-3 text-right">Total Spend</th>
                      <th className="px-4 py-3 text-right">Paid</th>
                      <th className="px-4 py-3 text-right">Due</th>
                      <th className="px-4 py-3 text-right">Spend Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.purchasing.rows.length === 0 ? (
                      <tr><td colSpan={7} className="px-4 py-10 text-center text-muted">No supplier spend recorded in this period.</td></tr>
                    ) : data.purchasing.rows.map((r) => (
                      <tr key={r.supplier_id} className="hover:bg-surface-muted/35">
                        <td className="px-4 py-2.5 font-semibold text-ink">{r.supplier_name}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-ink">{r.po_count}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.received_count}</td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums text-ink">{formatInr(r.total_spend_paise)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{formatInr(r.paid_paise)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-amber-600 dark:text-amber-400">{formatInr(r.due_paise)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-muted">{r.share_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function KpiCard({
  icon: Icon,
  tone,
  label,
  value,
  sub,
}: {
  icon: typeof Wallet;
  tone: "emerald" | "accent" | "amber" | "rose" | "sky";
  label: string;
  value: string;
  sub?: string;
}) {
  const toneCls = {
    emerald: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300",
    accent: "bg-accent-soft text-accent",
    amber: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300",
    rose: "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300",
    sky: "bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300",
  }[tone];

  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
      <div className="flex items-center gap-2.5">
        <span className={`grid size-8 shrink-0 place-items-center rounded-xl ${toneCls}`}>
          <Icon className="h-4 w-4" />
        </span>
        <span className="text-xs font-semibold text-muted">{label}</span>
      </div>
      <p className="mt-2.5 text-xl font-bold tracking-tight tabular-nums text-ink">{value}</p>
      {sub ? <p className="mt-0.5 text-[11px] text-muted">{sub}</p> : null}
    </div>
  );
}

function EmptyChart({ label }: { label: string }) {
  return (
    <div className="flex h-[240px] items-center justify-center rounded-xl border border-dashed border-line bg-bg text-xs text-muted">
      {label}
    </div>
  );
}
