"use client";

import { Chart, StatusBadge, notify } from "@selfx/ui";
import { formatInr } from "@selfx/types";
import type { EChartsCoreOption } from "echarts";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  History,
  LayoutDashboard,
  Leaf,
  Loader2,
  MapPin,
  Package,
  PackageX,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Store,
  Wallet,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";

interface LocationOption {
  id: string;
  name: string;
  code?: string;
  location_role?: "store" | "warehouse" | string;
}

interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category?: string | null;
  unit?: string | null;
  unit_short?: string | null;
  on_hand: string | number;
  reorder_point: string | number;
  cost_paise?: number | null;
  selling_price_paise?: number | null;
}

interface MovementRow {
  id: string;
  store_item_id: string;
  item_name: string;
  sku: string;
  kind: string;
  qty_delta: number;
  reason: string;
  actor_name: string;
  occurred_at: string;
}

interface ReorderSuggestionRow {
  store_item_id: string;
  store_id: string;
  sku: string;
  name: string;
  inventory_classification: "company_perishable" | "company_non_food" | string;
  shelf_life_days?: number | null;
  daily_sales_velocity?: number;
  shelf_life_cap_applied?: boolean;
  shelf_life_cap_qty?: number | null;
  max_stock?: number | null;
  on_hand: number;
  available: number;
  reorder_point: number;
  suggested_qty: number;
  estimated_unit_cost_paise: number;
  estimated_total_paise: number;
  supplier_id?: string | null;
  supplier_name?: string;
}

interface SupplierOpt {
  id: string;
  name: string;
}

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

interface ChartThemeTokens {
  ink: string;
  muted: string;
  surface: string;
  line: string;
  accent: string;
}

const DEFAULT_CHART_TOKENS: ChartThemeTokens = {
  ink: "#0f172a",
  muted: "#64748b",
  surface: "#ffffff",
  line: "#e2e8f0",
  accent: "#6d28d9",
};

function readChartTokens(): ChartThemeTokens {
  if (typeof window === "undefined") return DEFAULT_CHART_TOKENS;
  const styles = window.getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  return {
    ink: pick("--ink", DEFAULT_CHART_TOKENS.ink),
    muted: pick("--muted", DEFAULT_CHART_TOKENS.muted),
    surface: pick("--surface", DEFAULT_CHART_TOKENS.surface),
    line: pick("--line", DEFAULT_CHART_TOKENS.line),
    accent: pick("--accent", DEFAULT_CHART_TOKENS.accent),
  };
}

function extractItemRows(json: any): InventoryItem[] {
  if (Array.isArray(json?.data)) return json.data;
  if (Array.isArray(json?.data?.items)) return json.data.items;
  if (Array.isArray(json?.data?.data)) return json.data.data;
  return [];
}

const ITEMS_PAGE_SIZE = 100;
const MAX_ITEM_PAGES = 50; // Safely supports up to 5,000 SKUs per location

export default function InventoryDashboardPage() {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [selectedLocId, setSelectedLocId] = useState<string>("");
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [totalSkusCount, setTotalSkusCount] = useState<number>(0);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [reorderSuggestions, setReorderSuggestions] = useState<ReorderSuggestionRow[]>([]);
  const [reorderClassFilter, setReorderClassFilter] = useState<"" | "company_perishable" | "company_non_food">("");
  const [suppliers, setSuppliers] = useState<SupplierOpt[]>([]);
  const [fallbackSupplierId, setFallbackSupplierId] = useState("");
  const [creatingPoId, setCreatingPoId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartTokens, setChartTokens] = useState<ChartThemeTokens>(DEFAULT_CHART_TOKENS);

  useEffect(() => {
    const syncTokens = () => setChartTokens(readChartTokens());
    syncTokens();
    const observer = new MutationObserver(syncTokens);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent", "class"],
    });
    return () => observer.disconnect();
  }, []);

  const loadForLocation = useCallback(async (locId: string) => {
    if (!locId) return;
    setLoading(true);
    try {
      const [firstPageRes, movRes, reorderRes, supRes] = await Promise.all([
        fetch(`/api/v1/stores/${encodeURIComponent(locId)}/items?page=1&per_page=${ITEMS_PAGE_SIZE}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/stores/${encodeURIComponent(locId)}/stock/movements?limit=12`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/purchases/reorder-suggestions?store_id=${encodeURIComponent(locId)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
        fetch("/api/v1/suppliers", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);

      if (firstPageRes.ok) {
        const firstJson = await firstPageRes.json();
        const combined: InventoryItem[] = [...extractItemRows(firstJson)];
        const pMeta = firstJson?.meta?.pagination ?? firstJson?.meta ?? null;
        const reportedTotal = typeof pMeta?.total === "number" ? pMeta.total : combined.length;
        const lastPage =
          typeof pMeta?.last_page === "number"
            ? Math.min(MAX_ITEM_PAGES, Math.max(1, pMeta.last_page))
            : Math.min(MAX_ITEM_PAGES, Math.max(1, Math.ceil(reportedTotal / ITEMS_PAGE_SIZE)));

        // Fetch remaining pages in small parallel batches so stores with >500 SKUs never break valuation
        if (lastPage > 1) {
          const remainingPages: number[] = [];
          for (let p = 2; p <= lastPage; p++) remainingPages.push(p);
          const batchSize = 5;
          for (let i = 0; i < remainingPages.length; i += batchSize) {
            const slice = remainingPages.slice(i, i + batchSize);
            const batchResults = await Promise.all(
              slice.map((pageNum) =>
                fetch(
                  `/api/v1/stores/${encodeURIComponent(locId)}/items?page=${pageNum}&per_page=${ITEMS_PAGE_SIZE}`,
                  {
                    credentials: "include",
                    headers: { Accept: "application/json" },
                  },
                )
                  .then((r) => (r.ok ? r.json() : null))
                  .catch(() => null),
              ),
            );
            for (const pageJson of batchResults) {
              if (pageJson) {
                combined.push(...extractItemRows(pageJson));
              }
            }
          }
        }

        setItems(combined);
        setTotalSkusCount(Math.max(reportedTotal, combined.length));
      } else {
        setItems([]);
        setTotalSkusCount(0);
      }

      if (movRes.ok) {
        const b = (await movRes.json()) as { data?: MovementRow[] };
        setMovements(Array.isArray(b.data) ? b.data : []);
      } else {
        setMovements([]);
      }

      if (reorderRes && reorderRes.ok) {
        const rb = (await reorderRes.json().catch(() => null)) as {
          data?: { suggestions?: ReorderSuggestionRow[] };
        } | null;
        setReorderSuggestions(Array.isArray(rb?.data?.suggestions) ? rb.data.suggestions : []);
      } else {
        setReorderSuggestions([]);
      }

      if (supRes && supRes.ok) {
        const sb = (await supRes.json().catch(() => null)) as {
          data?: SupplierOpt[] | { data?: SupplierOpt[] };
        } | null;
        const supList = Array.isArray(sb?.data)
          ? sb.data
          : Array.isArray(sb?.data?.data)
            ? sb.data.data
            : [];
        setSuppliers(supList);
        if (supList.length > 0) {
          setFallbackSupplierId((prev) => prev || supList[0].id);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [meRes, storesRes, whRes] = await Promise.all([
          fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }),
        ]);

        const meData = meRes.ok ? ((await meRes.json()) as { data?: { store?: { id: string } } }).data : null;
        const storesJson = storesRes.ok ? await storesRes.json() : null;
        const storesRaw: LocationOption[] = Array.isArray(storesJson?.data?.stores)
          ? storesJson.data.stores
          : Array.isArray(storesJson?.data)
            ? storesJson.data
            : [];
        const storeList: LocationOption[] = storesRaw.map((s) => ({
          ...s,
          location_role: s.location_role || "store",
        }));
        const whJson = whRes.ok ? await whRes.json() : null;
        const whRaw: LocationOption[] = Array.isArray(whJson?.data?.warehouses)
          ? whJson.data.warehouses
          : Array.isArray(whJson?.data)
            ? whJson.data
            : [];

        const map = new Map<string, LocationOption>();
        for (const s of storeList) map.set(s.id, s);
        for (const w of whRaw) {
          map.set(w.id, { ...w, location_role: "warehouse" });
        }
        const merged = Array.from(map.values());
        setLocations(merged);

        const initial = meData?.store?.id || merged[0]?.id || "";
        setSelectedLocId(initial);
        if (initial) {
          await loadForLocation(initial);
        } else {
          setLoading(false);
        }
      } catch {
        setLoading(false);
      }
    })();
  }, [loadForLocation]);

  async function handleCreateDraftPoFromSuggestion(s: ReorderSuggestionRow) {
    const resolvedSupplier = s.supplier_id || fallbackSupplierId;
    if (!resolvedSupplier) {
      notify.error("Assign a preferred supplier or create a supplier first to generate a Draft PO.");
      return;
    }
    if (s.suggested_qty <= 0) {
      notify.error("Suggested quantity is 0 (already at max stock cap).");
      return;
    }
    setCreatingPoId(s.store_item_id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch("/api/v1/purchases", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          store_id: s.store_id || selectedLocId,
          supplier_id: resolvedSupplier,
          status: "draft",
          notes: `Auto-generated from Smart Reorder Suggestion (${
            s.inventory_classification === "company_perishable" ? "Perishable Shelf-Life Capped" : "Min/Max Non-Food"
          })`,
          lines: [
            {
              store_item_id: s.store_item_id,
              qty: s.suggested_qty,
              cost_paise: Math.max(0, s.estimated_unit_cost_paise || 0),
            },
          ],
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { number?: string };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        notify.error(body?.error?.message || "Could not create Draft Purchase Order.");
        return;
      }
      notify.success(
        `Draft PO ${body?.data?.number ? `${body.data.number} ` : ""}created for ${s.name} (${s.suggested_qty} units).`,
      );
    } finally {
      setCreatingPoId(null);
    }
  }

  const filteredSuggestions = useMemo(() => {
    if (!reorderClassFilter) return reorderSuggestions;
    return reorderSuggestions.filter(
      (s) => s.inventory_classification === reorderClassFilter,
    );
  }, [reorderSuggestions, reorderClassFilter]);

  const activeLocation = locations.find((l) => l.id === selectedLocId);

  const metrics = useMemo(() => {
    let healthy = 0;
    let low = 0;
    let oos = 0;
    let negative = 0;
    let zeroCostCount = 0;
    let stockValuePaise = 0;
    const categoryValue = new Map<string, number>();

    for (const item of items) {
      const onHand = Number(item.on_hand || 0);
      const reorder = Number(item.reorder_point || 0);
      // Strictly value stock at cost_paise (never fall back to selling_price_paise)
      const unitPaise = Number(item.cost_paise || 0);
      if (unitPaise <= 0) zeroCostCount++;

      // Do not clamp negative stock to 0 so discrepancies remain visible
      const linePaise = Math.round(onHand * unitPaise);
      stockValuePaise += linePaise;

      if (onHand < 0) {
        negative++;
        oos++;
      } else if (onHand <= 0) {
        oos++;
      } else if (reorder > 0 && onHand <= reorder) {
        low++;
      } else {
        healthy++;
      }

      const cat = item.category?.trim() || "Uncategorized";
      categoryValue.set(cat, (categoryValue.get(cat) ?? 0) + linePaise);
    }

    const topCategories = Array.from(categoryValue.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7);

    const restockItems = items
      .filter((i) => {
        const qty = Number(i.on_hand || 0);
        const rp = Number(i.reorder_point || 0);
        return qty <= 0 || (rp > 0 && qty <= rp);
      })
      .sort((a, b) => Number(a.on_hand || 0) - Number(b.on_hand || 0))
      .slice(0, 6);

    return { healthy, low, oos, negative, zeroCostCount, stockValuePaise, topCategories, restockItems };
  }, [items]);

  const healthDonutOption: EChartsCoreOption = useMemo(
    () => ({
      tooltip: {
        trigger: "item",
        formatter: "{b}: <strong>{c} SKUs</strong> ({d}%)",
      },
      legend: {
        bottom: 0,
        icon: "circle",
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { fontSize: 12, color: chartTokens.muted },
      },
      series: [
        {
          name: "Stock Health",
          type: "pie",
          radius: ["54%", "78%"],
          center: ["50%", "44%"],
          avoidLabelOverlap: false,
          itemStyle: { borderRadius: 8, borderColor: chartTokens.surface, borderWidth: 3 },
          label: {
            show: true,
            position: "center",
            formatter: () => `{total|${totalSkusCount || items.length}}\n{sub|Total SKUs}`,
            rich: {
              total: { fontSize: 22, fontWeight: 700, color: chartTokens.ink, lineHeight: 28 },
              sub: { fontSize: 11, fontWeight: 500, color: chartTokens.muted },
            },
          },
          data: [
            { value: metrics.healthy, name: "In Stock", itemStyle: { color: "#10b981" } },
            { value: metrics.low, name: "Low Stock", itemStyle: { color: "#f59e0b" } },
            { value: metrics.oos, name: "Out of Stock", itemStyle: { color: "#ef4444" } },
          ],
        },
      ],
    }),
    [chartTokens, totalSkusCount, items.length, metrics.healthy, metrics.low, metrics.oos],
  );

  const categoryBarOption: EChartsCoreOption = useMemo(
    () => ({
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (val: unknown) => `₹${Number(val ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`,
      },
      grid: { left: 16, right: 18, top: 18, bottom: 26, containLabel: true },
      xAxis: {
        type: "category",
        data: metrics.topCategories.map(([cat]) => (cat.length > 14 ? `${cat.slice(0, 12)}…` : cat)),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: chartTokens.muted, fontSize: 11 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: chartTokens.line, type: "dashed" } },
        axisLabel: {
          color: chartTokens.muted,
          fontSize: 11,
          formatter: (v: number) => (Math.abs(v) >= 1000 ? `₹${(v / 1000).toFixed(0)}k` : `₹${v}`),
        },
      },
      series: [
        {
          name: "Stock Valuation (Cost)",
          type: "bar",
          barMaxWidth: 36,
          data: metrics.topCategories.map(([, paise]) => Math.round(paise / 100)),
          itemStyle: {
            borderRadius: [8, 8, 0, 0],
            color: chartTokens.accent,
          },
        },
      ],
    }),
    [chartTokens, metrics.topCategories],
  );

  const valuationNote =
    metrics.zeroCostCount > 0
      ? `Based on cost price; ${metrics.zeroCostCount} ${metrics.zeroCostCount === 1 ? "item has" : "items have"} ₹0 unit cost`
      : "Based on unit cost price";

  return (
    <div className="space-y-6 pb-12">
      {/* Unified Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <LayoutDashboard size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
              Inventory
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13.5px] text-ink-2">
              Stock health, cost-based valuation analytics, restock alerts, and real-time movements per store or
              warehouse.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                {activeLocation?.location_role === "warehouse" ? (
                  <Warehouse size={13} className="text-accent" />
                ) : (
                  <Store size={13} className="text-accent" />
                )}
                <select
                  aria-label="Filter inventory dashboard by warehouse or store"
                  value={selectedLocId}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSelectedLocId(next);
                    void loadForLocation(next);
                  }}
                  className="bg-transparent text-[12px] font-semibold text-ink outline-none cursor-pointer"
                >
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} {loc.location_role === "warehouse" ? "(Warehouse)" : "(Store)"}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          <InventoryFeatureGuideButton pageKey="dashboard" />
          <button
            type="button"
            onClick={() => void loadForLocation(selectedLocId)}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin text-accent" : "text-ink-2"} />
            Refresh
          </button>
          <Link
            href="/stock"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-white shadow-xs transition hover:opacity-95"
          >
            <Boxes size={14} />
            Manage Stock
          </Link>
        </div>
      </div>

      {/* 5 KPI Summary Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-info-soft text-info">
            <Package size={18} />
          </span>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">Items (SKUs)</p>
            <p className="num mt-0.5 text-xl font-semibold text-ink">{totalSkusCount || items.length}</p>
          </div>
        </div>

        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-warn-soft text-warn">
            <AlertTriangle size={18} />
          </span>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">Low Stock</p>
            <p className="num mt-0.5 text-xl font-semibold text-ink">{metrics.low}</p>
          </div>
        </div>

        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-danger-soft text-danger">
            <PackageX size={18} />
          </span>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">Out of Stock</p>
            <p className="num mt-0.5 text-xl font-semibold text-ink">{metrics.oos}</p>
            {metrics.negative > 0 ? (
              <p className="mt-0.5 text-[10.5px] font-semibold text-danger">
                {metrics.negative} negative — reconcile
              </p>
            ) : null}
          </div>
        </div>

        <div
          title={valuationNote}
          className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ok-soft text-ok">
            <Wallet size={18} />
          </span>
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">Stock Value</p>
            <p
              className={`num mt-0.5 text-xl font-semibold ${
                metrics.stockValuePaise < 0 ? "text-danger" : "text-ink"
              }`}
            >
              {formatInr(metrics.stockValuePaise)}
            </p>
            {metrics.zeroCostCount > 0 ? (
              <p className="mt-0.5 text-[10.5px] leading-snug text-ink-2">{valuationNote}</p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-strong">
            <Warehouse size={18} />
          </span>
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">Locations</p>
            <p className="num mt-0.5 text-xl font-semibold text-ink">{locations.length}</p>
          </div>
        </div>
      </section>

      {/* Analytics Row: Stock Health Donut + Cost Valuation by Category Bar */}
      <section className="grid gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Stock Health Distribution</h2>
              <p className="text-[12px] text-ink-2">Live breakdown of healthy, low-stock, and out-of-stock SKUs</p>
            </div>
          </div>
          <div className="h-[260px]">
            <Chart option={healthDonutOption} height={260} />
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Stock Valuation by Category</h2>
              <p className="text-[12px] text-ink-2">
                Top retail categories ranked by cost-price inventory value (₹)
              </p>
            </div>
          </div>
          {metrics.topCategories.length > 0 ? (
            <div className="h-[260px]">
              <Chart option={categoryBarOption} height={260} />
            </div>
          ) : (
            <div className="grid h-[260px] place-items-center text-xs text-ink-2">
              Add opening stock or receive a purchase order to visualize category valuation.
            </div>
          )}
        </div>
      </section>

      {/* Needs Restocking + Recent Movements */}
      <section className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle size={16} className="text-warn" />
              <h2 className="text-[14.5px] font-semibold text-ink">Needs restocking</h2>
            </div>
            <Link
              href="/stock"
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent-strong hover:underline"
            >
              View all <ArrowRight size={12} />
            </Link>
          </div>

          {metrics.restockItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <CheckCircle2 size={24} className="text-ok" />
              <p className="mt-2 text-[13px] font-medium text-ink">Everything is above its reorder level.</p>
            </div>
          ) : (
            <div className="divide-y divide-line">
              {metrics.restockItems.map((it) => {
                const onHand = Number(it.on_hand || 0);
                const isNegative = onHand < 0;
                return (
                  <div key={it.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-ink">{it.name}</p>
                      <p className="text-[11px] text-ink-2">
                        SKU: {it.sku} · Reorder at {it.reorder_point} {it.unit_short || it.unit || "pcs"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        <span
                          className={`num text-[12.5px] font-semibold ${
                            isNegative ? "text-danger" : "text-ink"
                          }`}
                        >
                          {onHand} {it.unit_short || it.unit || "pcs"}
                        </span>
                        {isNegative ? (
                          <div className="text-[10px] font-semibold text-danger">Negative — reconcile</div>
                        ) : null}
                      </div>
                      <StatusBadge
                        status={onHand <= 0 ? "out_of_stock" : "low_stock"}
                        label={isNegative ? "Negative" : undefined}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History size={16} className="text-ink-2" />
              <h2 className="text-[14.5px] font-semibold text-ink">Recent movements</h2>
            </div>
            <Link
              href="/inventory/movements"
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent-strong hover:underline"
            >
              View all <ArrowRight size={12} />
            </Link>
          </div>

          {movements.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-ink-2">
              No stock movements recorded yet for this location.
            </div>
          ) : (
            <div className="divide-y divide-line">
              {movements.slice(0, 6).map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold text-ink">{m.item_name}</p>
                    <p className="truncate text-[11.5px] text-ink-2">
                      {m.kind} {m.reason ? `· ${m.reason}` : ""}
                    </p>
                  </div>
                  <span
                    className={`num shrink-0 text-[12.5px] font-semibold ${
                      m.qty_delta >= 0 ? "text-ok" : "text-danger"
                    }`}
                  >
                    {m.qty_delta >= 0 ? `+${m.qty_delta}` : m.qty_delta}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Smart Reorder Suggestions (Shelf-Life Capped Class 1 Perishable & Min/Max Class 2 Non-Food) */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent">
              <Sparkles size={15} />
            </span>
            <div>
              <h2 className="text-[14.5px] font-semibold text-ink">
                Smart Reorder Suggestions ({filteredSuggestions.length})
              </h2>
              <p className="text-[11.5px] text-ink-2">
                Shelf-life safety-capped for Perishables (Class 1) and Min/Max stock-capped for Non-Food (Class 2).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "", label: "All" },
                { id: "company_perishable", label: "Perishable (Class 1)" },
                { id: "company_non_food", label: "Non-Food (Class 2)" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id || "all"}
                type="button"
                onClick={() => setReorderClassFilter(opt.id)}
                className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition ${
                  reorderClassFilter === opt.id
                    ? "bg-accent text-accent-ink"
                    : "bg-bg text-ink-2 hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
            {suppliers.length > 0 ? (
              <select
                value={fallbackSupplierId}
                onChange={(e) => setFallbackSupplierId(e.target.value)}
                title="Fallback supplier for unassigned items"
                className="h-8 rounded-lg border border-line bg-bg px-2 text-[11.5px] text-ink outline-none focus:border-accent"
              >
                {suppliers.map((sup) => (
                  <option key={sup.id} value={sup.id}>
                    Default Vendor: {sup.name}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        </div>

        {filteredSuggestions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-8 text-center text-xs text-ink-2">
            No items currently below their Min / Reorder level in this view.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                <tr>
                  <th className="px-3.5 py-2.5">Item &amp; Classification</th>
                  <th className="px-3.5 py-2.5 text-right">Available / Min</th>
                  <th className="px-3.5 py-2.5 text-right">Suggested Qty</th>
                  <th className="px-3.5 py-2.5">Preferred Vendor</th>
                  <th className="px-3.5 py-2.5 text-right">Est. PO Value</th>
                  <th className="px-3.5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredSuggestions.slice(0, 12).map((s) => {
                  const isPerishable = s.inventory_classification === "company_perishable";
                  return (
                    <tr key={s.store_item_id} className="hover:bg-bg/40">
                      <td className="px-3.5 py-2.5">
                        <div className="font-semibold text-ink">{s.name}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                          <span className="font-mono text-ink-3">{s.sku}</span>
                          <span
                            className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.2 font-semibold ${
                              isPerishable
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                : "bg-surface-muted text-ink-2"
                            }`}
                          >
                            {isPerishable ? <Leaf size={9} /> : null}
                            {isPerishable ? "Perishable" : "Non-Food"}
                          </span>
                          {s.shelf_life_cap_applied ? (
                            <span className="rounded-full bg-amber-50 px-1.5 py-0.2 font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              Shelf-life capped ({s.shelf_life_days}d)
                            </span>
                          ) : s.max_stock ? (
                            <span className="text-ink-3">Max {s.max_stock}</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="num px-3.5 py-2.5 text-right text-ink-2">
                        <strong className="text-danger">{s.available}</strong> / {s.reorder_point}
                      </td>
                      <td className="num px-3.5 py-2.5 text-right font-bold text-ink">
                        {s.suggested_qty}
                      </td>
                      <td className="px-3.5 py-2.5 text-ink-2">
                        {s.supplier_name || "Unassigned"}
                      </td>
                      <td className="num px-3.5 py-2.5 text-right font-semibold text-ink">
                        {formatInr(s.estimated_total_paise)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={creatingPoId === s.store_item_id || s.suggested_qty <= 0}
                          onClick={() => void handleCreateDraftPoFromSuggestion(s)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-accent px-2.5 text-[11px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
                        >
                          {creatingPoId === s.store_item_id ? (
                            <Loader2 size={12} className="animate-spin" />
                          ) : (
                            <ShoppingBag size={12} />
                          )}
                          Create Draft PO
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Bottom Quick Navigation Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          {
            href: "/inventory/warehouses",
            title: "Warehouses & Inventory",
            desc: "Manage warehouse hubs, browse per-warehouse inventory items, and view item activity.",
            icon: Warehouse,
            tone: "bg-accent-soft text-accent-strong",
          },
          {
            href: "/inventory/counts",
            title: "Cycle Counts & Variance",
            desc: "Barcode-assisted physical stock audits, variance inspection, and atomic approval.",
            icon: ClipboardCheck,
            tone: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
          },
          {
            href: "/inventory/bins",
            title: "Warehouse Bins & Putaway",
            desc: "Organize storage zones, racks, shelves, guided putaway, and pick-path order.",
            icon: MapPin,
            tone: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
          },
          {
            href: "/stock",
            title: "Stock",
            desc: "Adjust quantities, record waste or physical counts, and manage reorder points.",
            icon: ClipboardList,
            tone: "bg-info-soft text-info",
          },
          {
            href: "/inventory/movements",
            title: "Stock Movements",
            desc: "Audit every opening stock, GRN receipt, sale, transfer, and adjustment in real time.",
            icon: History,
            tone: "bg-warn-soft text-warn",
          },
          {
            href: "/inventory/purchase-orders",
            title: "Purchase Orders",
            desc: "Draft, issue, and receive stock against registered suppliers via verified GRN.",
            icon: ShoppingBag,
            tone: "bg-ok-soft text-ok",
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.href}
              href={card.href}
              className="group flex items-start gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs transition hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-md"
            >
              <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${card.tone}`}>
                <Icon size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13.5px] font-semibold text-ink">{card.title}</h3>
                  <ArrowRight
                    size={13}
                    className="text-ink-2 transition group-hover:translate-x-0.5 group-hover:text-accent"
                  />
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-ink-2">{card.desc}</p>
              </div>
            </Link>
          );
        })}
      </section>
    </div>
  );
}
