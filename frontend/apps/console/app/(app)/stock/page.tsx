"use client";

import { formatInr } from "@selfx/types";
import { Button, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  Archive,
  ArrowLeftRight,
  Boxes,
  Download,
  History,
  Package,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Store,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import { UpdateStockModal } from "../inventory/update-stock-modal";

interface LocationOption {
  id: string;
  name: string;
  code?: string;
  location_role?: "store" | "warehouse" | string;
  warehouse_type?: "warehouse" | "dark_store" | "in_store_hub" | string | null;
  linked_stores?: Array<{ id: string; name: string; code?: string }>;
}

interface CategoryOption {
  id: string;
  name: string;
}

interface StockRow {
  id: string;
  sku: string;
  name: string;
  category_id?: string | null;
  category?: string | null;
  unit?: string | null;
  unit_short?: string | null;
  on_hand: string | number;
  reserved?: string | number;
  available?: string | number;
  in_transit_qty?: string | number;
  reorder_point: string | number;
  cost_paise?: number | null;
  selling_price_paise?: number | null;
  stock_value_paise?: number;
  image?: string | null;
  status?: string;
}

interface ServerStockSummary {
  total_skus?: number;
  total_units: number;
  in_stock: number;
  low_stock: number;
  out_of_stock: number;
  negative_count: number;
  total_value_paise: number;
}

type StatusTab = "all" | "in_stock" | "low_stock" | "out_of_stock" | "negative";
type SortKey = "name_asc" | "qty_asc" | "qty_desc" | "value_desc";

const PAGE_SIZE = 50;

function statusTabToQueryParam(tab: StatusTab): string | null {
  switch (tab) {
    case "in_stock":
      return "in_stock";
    case "low_stock":
      return "low";
    case "out_of_stock":
      return "out";
    case "negative":
      return "negative";
    default:
      return null;
  }
}

function StockPageInner() {
  const searchParams = useSearchParams();
  const requestedLoc = searchParams.get("location_id") || searchParams.get("store_id") || "";

  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [selectedLocId, setSelectedLocId] = useState<string>(requestedLoc);
  const [catalogCategories, setCatalogCategories] = useState<CategoryOption[]>([]);
  const [items, setItems] = useState<StockRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [canManualReceive, setCanManualReceive] = useState(false);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusTab, setStatusTab] = useState<StatusTab>("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [sortBy, setSortBy] = useState<SortKey>("name_asc");
  const [page, setPage] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [serverPaginated, setServerPaginated] = useState(false);
  const [serverTotal, setServerTotal] = useState(0);
  const [serverLastPage, setServerLastPage] = useState(1);
  const [serverSummary, setServerSummary] = useState<ServerStockSummary | null>(null);

  const [adjustItem, setAdjustItem] = useState<StockRow | null>(null);

  // Debounce server search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadStock = useCallback(
    async (
      locId: string,
      targetPage: number,
      searchTerm: string,
      status: StatusTab,
      categoryId: string,
      sort: SortKey,
      signal?: AbortSignal,
    ) => {
      if (!locId) return;
      setLoading(true);
      try {
        const params = new URLSearchParams();
        params.set("page", String(targetPage));
        params.set("per_page", String(PAGE_SIZE));
        const trimmed = searchTerm.trim();
        if (trimmed) {
          params.set("search", trimmed);
          params.set("q", trimmed);
        }
        const statusParam = statusTabToQueryParam(status);
        if (statusParam) {
          params.set("status", statusParam);
        }
        if (categoryId && categoryId !== "all") {
          params.set("category_id", categoryId);
        }
        if (sort) {
          params.set("sort", sort);
        }

        const res = await fetch(`/api/v1/stores/${encodeURIComponent(locId)}/items?${params.toString()}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal,
        });
        if (signal?.aborted) return;
        if (!res.ok) {
          setItems([]);
          setServerPaginated(false);
          setServerTotal(0);
          setServerLastPage(1);
          setServerSummary(null);
          notify.error("Could not load stock for this location.");
          return;
        }
        const json = await res.json();
        if (signal?.aborted) return;

        const rows: StockRow[] = Array.isArray(json?.data)
          ? json.data
          : Array.isArray(json?.data?.items)
            ? json.data.items
            : Array.isArray(json?.data?.data)
              ? json.data.data
              : [];
        setItems(rows);

        const pMeta = json?.meta?.pagination ?? json?.meta ?? null;
        if (typeof pMeta?.total === "number") {
          const total = pMeta.total;
          const lastPage =
            typeof pMeta.last_page === "number"
              ? Math.max(1, pMeta.last_page)
              : Math.max(1, Math.ceil(total / PAGE_SIZE));
          setServerPaginated(true);
          setServerTotal(total);
          setServerLastPage(lastPage);
        } else {
          setServerPaginated(false);
          setServerTotal(rows.length);
          setServerLastPage(Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));
        }

        const rawSummary = json?.meta?.summary ?? null;
        if (rawSummary && typeof rawSummary === "object") {
          setServerSummary({
            total_skus: typeof rawSummary.total_skus === "number" ? rawSummary.total_skus : undefined,
            total_units: Number(rawSummary.total_units ?? 0),
            in_stock: Number(rawSummary.in_stock ?? 0),
            low_stock: Number(rawSummary.low_stock ?? 0),
            out_of_stock: Number(rawSummary.out_of_stock ?? 0),
            negative_count: Number(rawSummary.negative_count ?? 0),
            total_value_paise: Number(rawSummary.total_value_paise ?? 0),
          });
        } else {
          setServerSummary(null);
        }
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        notify.error("Network error while loading stock.");
        setItems([]);
        setServerSummary(null);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [],
  );

  // Initialize locations, categories & staff permissions once
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [meRes, storesRes, whRes, catRes] = await Promise.all([
          fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/catalog/own/categories", {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
        ]);

        if (!active) return;

        const meJson = meRes.ok ? await meRes.json() : null;
        const perms: string[] = meJson?.data?.permissions ?? [];
        const isOwner =
          perms.includes("*") ||
          meJson?.data?.is_super_admin === true ||
          String(meJson?.data?.role ?? "").toLowerCase() === "owner";
        setCanManualReceive(isOwner || perms.includes("inventory.manual_receive"));

        const storesJson = storesRes.ok ? await storesRes.json() : null;
        const storesRaw: LocationOption[] = Array.isArray(storesJson?.data?.stores)
          ? storesJson.data.stores
          : Array.isArray(storesJson?.data)
            ? storesJson.data
            : [];
        const whJson = whRes.ok ? await whRes.json() : null;
        const whRaw: LocationOption[] = Array.isArray(whJson?.data?.warehouses)
          ? whJson.data.warehouses
          : Array.isArray(whJson?.data)
            ? whJson.data
            : [];

        const map = new Map<string, LocationOption>();
        for (const s of storesRaw) {
          const rawRole = String(s.location_role || "store");
          const normRole = rawRole === "dark_store" || rawRole === "in_store_hub" ? "warehouse" : rawRole;
          const inferredType =
            s.warehouse_type ||
            (rawRole === "in_store_hub" ? "in_store_hub" : rawRole === "dark_store" ? "dark_store" : null);
          map.set(s.id, {
            ...s,
            location_role: normRole,
            warehouse_type: normRole === "warehouse" ? inferredType || "warehouse" : null,
            linked_stores: Array.isArray(s.linked_stores) ? s.linked_stores : [],
          });
        }
        for (const w of whRaw) {
          const existing = map.get(w.id);
          const linked =
            Array.isArray(w.linked_stores) && w.linked_stores.length > 0
              ? w.linked_stores
              : (existing?.linked_stores ?? []);
          const whType =
            w.warehouse_type ||
            existing?.warehouse_type ||
            (linked.length > 0 ? "in_store_hub" : "warehouse");
          map.set(w.id, {
            ...existing,
            ...w,
            location_role: "warehouse",
            warehouse_type: whType,
            linked_stores: linked,
          });
        }
        const merged = Array.from(map.values());
        setLocations(merged);

        if (catRes?.ok) {
          const catJson = await catRes.json().catch(() => null);
          const rawCats = Array.isArray(catJson?.data)
            ? catJson.data
            : Array.isArray(catJson?.data?.categories)
              ? catJson.data.categories
              : [];
          setCatalogCategories(
            rawCats
              .filter((c: any) => c?.id && c?.name)
              .map((c: any) => ({ id: String(c.id), name: String(c.name) }))
              .sort((a: CategoryOption, b: CategoryOption) => a.name.localeCompare(b.name)),
          );
        }

        const initial =
          (requestedLoc && merged.some((l) => l.id === requestedLoc) ? requestedLoc : "") ||
          merged.find((l) => l.location_role === "warehouse")?.id ||
          meJson?.data?.store?.id ||
          merged[0]?.id ||
          "";

        setSelectedLocId(initial);
        if (!initial) {
          setLoading(false);
        }
      } catch {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [requestedLoc]);

  // Fetch server-paginated, filtered, and sorted stock
  useEffect(() => {
    if (!selectedLocId) return;
    const ctrl = new AbortController();
    void loadStock(selectedLocId, page, debouncedSearch, statusTab, categoryFilter, sortBy, ctrl.signal);
    return () => ctrl.abort();
  }, [selectedLocId, page, debouncedSearch, statusTab, categoryFilter, sortBy, reloadNonce, loadStock]);

  const activeLocation = useMemo(
    () => locations.find((l) => l.id === selectedLocId) ?? null,
    [locations, selectedLocId],
  );

  const groupedLocations = useMemo(() => {
    const retailStores: LocationOption[] = [];
    const warehouses: LocationOption[] = [];
    const backrooms: LocationOption[] = [];
    for (const loc of locations) {
      if (loc.warehouse_type === "in_store_hub") {
        backrooms.push(loc);
      } else if (loc.location_role === "warehouse") {
        warehouses.push(loc);
      } else {
        retailStores.push(loc);
      }
    }
    return [
      {
        key: "stores" as const,
        label: "Retail Stores (POS)",
        items: retailStores,
      },
      {
        key: "warehouses" as const,
        label: "Dark Stores & Warehouses",
        items: warehouses,
      },
      {
        key: "backrooms" as const,
        label: "In-Store Backrooms",
        items: backrooms,
      },
    ].filter((g) => g.items.length > 0);
  }, [locations]);

  // Merge catalog categories with any category seen on loaded items (guarantees real category_id values)
  const categories = useMemo(() => {
    const byId = new Map<string, CategoryOption>();
    for (const c of catalogCategories) {
      byId.set(c.id, c);
    }
    for (const it of items) {
      if (it.category_id && it.category?.trim() && !byId.has(it.category_id)) {
        byId.set(it.category_id, { id: it.category_id, name: it.category.trim() });
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [catalogCategories, items]);

  const stats = useMemo(() => {
    if (serverSummary) {
      const catalogTotal =
        serverSummary.total_skus ??
        serverSummary.in_stock + serverSummary.low_stock + serverSummary.out_of_stock;
      return {
        totalSkus: catalogTotal > 0 ? catalogTotal : serverTotal,
        allTabCount: catalogTotal > 0 ? catalogTotal : serverTotal,
        totalUnits: Math.round(serverSummary.total_units * 100) / 100,
        inStock: serverSummary.in_stock,
        lowStock: serverSummary.low_stock,
        outOfStock: serverSummary.out_of_stock,
        negativeCount: serverSummary.negative_count,
        totalValuePaise: serverSummary.total_value_paise,
      };
    }

    let totalUnits = 0;
    let inStock = 0;
    let lowStock = 0;
    let outOfStock = 0;
    let negativeCount = 0;
    let totalValuePaise = 0;

    for (const it of items) {
      const qty = Number(it.on_hand || 0);
      const reorder = Number(it.reorder_point || 0);
      const unitCost = Number(it.cost_paise || 0);
      totalUnits += qty;
      totalValuePaise += Math.round(qty * unitCost);
      if (qty < 0) {
        negativeCount++;
        outOfStock++;
      } else if (qty <= 0) {
        outOfStock++;
      } else if (reorder > 0 && qty <= reorder) {
        lowStock++;
      } else {
        inStock++;
      }
    }

    return {
      totalSkus: serverPaginated ? serverTotal : items.length,
      allTabCount: serverPaginated ? serverTotal : items.length,
      totalUnits: Math.round(totalUnits * 100) / 100,
      inStock,
      lowStock,
      outOfStock,
      negativeCount,
      totalValuePaise,
    };
  }, [items, serverPaginated, serverTotal, serverSummary]);

  const filtered = useMemo(() => {
    // When server returns meta.summary (S2-A), server already applied status, category_id & sort globally
    if (serverSummary) {
      return items;
    }

    const term = serverPaginated ? "" : search.trim().toLowerCase();
    const list = items.filter((it) => {
      const qty = Number(it.on_hand || 0);
      const reorder = Number(it.reorder_point || 0);
      if (statusTab === "negative" && !(qty < 0)) return false;
      if (statusTab === "out_of_stock" && !(qty <= 0)) return false;
      if (statusTab === "low_stock" && !(qty > 0 && reorder > 0 && qty <= reorder)) return false;
      if (statusTab === "in_stock" && !(qty > 0 && (reorder <= 0 || qty > reorder))) return false;
      if (categoryFilter !== "all") {
        const matchesId = it.category_id === categoryFilter;
        const matchesName = (it.category?.trim() || "") === categoryFilter;
        if (!matchesId && !matchesName) return false;
      }
      if (term) {
        const hay = `${it.name} ${it.sku} ${it.category ?? ""}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const qa = Number(a.on_hand || 0);
      const qb = Number(b.on_hand || 0);
      const va = qa * Number(a.cost_paise || 0);
      const vb = qb * Number(b.cost_paise || 0);
      if (sortBy === "qty_asc") return qa - qb;
      if (sortBy === "qty_desc") return qb - qa;
      if (sortBy === "value_desc") return vb - va;
      return a.name.localeCompare(b.name);
    });

    return list;
  }, [items, search, serverPaginated, serverSummary, statusTab, categoryFilter, sortBy]);

  const totalPages = serverPaginated ? serverLastPage : Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = useMemo(
    () => (serverPaginated ? filtered : filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)),
    [filtered, page, serverPaginated],
  );

  function handleExportCsv() {
    const headers = [
      "SKU",
      "Item",
      "Category",
      "Unit",
      "On Hand",
      "Reserved",
      "Reorder At",
      "Cost (INR)",
      "Stock Value (INR)",
      "Status",
    ];
    const rows = filtered.map((it) => {
      const qty = Number(it.on_hand || 0);
      const reserved = Number(it.reserved || 0);
      const reorder = Number(it.reorder_point || 0);
      const costInr = (Number(it.cost_paise || 0) / 100).toFixed(2);
      const valInr = ((qty * Number(it.cost_paise || 0)) / 100).toFixed(2);
      const st =
        qty < 0
          ? "Negative — reconcile"
          : qty <= 0
            ? "Out of Stock"
            : reorder > 0 && qty <= reorder
              ? "Low Stock"
              : "In Stock";
      return [it.sku, it.name, it.category ?? "", it.unit_short ?? "pcs", qty, reserved, reorder, costInr, valInr, st];
    });
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stock-${(activeLocation?.code || "location").toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const showPagination = serverPaginated ? totalPages > 1 || serverTotal > PAGE_SIZE : filtered.length > PAGE_SIZE;

  const statusTabs: Array<{ id: StatusTab; label: string; count: number }> = [
    { id: "all", label: "All", count: stats.allTabCount },
    { id: "in_stock", label: "In Stock", count: stats.inStock },
    { id: "low_stock", label: "Low", count: stats.lowStock },
    { id: "out_of_stock", label: "Out", count: stats.outOfStock },
    ...(stats.negativeCount > 0 || statusTab === "negative"
      ? [{ id: "negative" as const, label: "Negative", count: stats.negativeCount }]
      : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Boxes className="h-5 w-5" />}
        title="Stock"
        description="Live on-hand balances per warehouse and retail store, reorder alerts, and audited stock adjustments."
        chips={[
          { label: `${stats.totalSkus} SKUs`, tone: "neutral" },
          { label: `${stats.totalUnits} units`, tone: "info" },
          { label: `${stats.inStock} in stock`, tone: "ok" },
          { label: `${stats.lowStock} low stock`, tone: "warn" },
          { label: `${stats.outOfStock} out of stock`, tone: "bad" },
          ...(stats.negativeCount > 0
            ? [{ label: `${stats.negativeCount} negative`, tone: "bad" as const }]
            : []),
          { label: `Value ${formatInr(stats.totalValuePaise)}`, tone: "accent" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey="stock" />
            <Button variant="secondary" onClick={handleExportCsv} disabled={filtered.length === 0}>
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
            <Link
              href="/inventory/transfers"
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
            >
              <ArrowLeftRight className="h-4 w-4" />
              Stock Transfer
            </Link>
          </div>
        }
      />

      {/* Grouped Location Switcher (Retail Stores / Dark Stores & Warehouses / In-Store Backrooms) */}
      <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Active Location
            </span>
            {activeLocation ? (
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                  activeLocation.warehouse_type === "in_store_hub"
                    ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                    : activeLocation.location_role === "warehouse"
                      ? "border-purple-200 bg-purple-50 text-purple-800 dark:border-purple-800/60 dark:bg-purple-950/40 dark:text-purple-300"
                      : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                }`}
              >
                {activeLocation.warehouse_type === "in_store_hub" ? (
                  <Archive className="h-3.5 w-3.5" />
                ) : activeLocation.location_role === "warehouse" ? (
                  <Warehouse className="h-3.5 w-3.5" />
                ) : (
                  <Store className="h-3.5 w-3.5" />
                )}
                <span className="truncate">{activeLocation.name}</span>
                {activeLocation.warehouse_type === "in_store_hub" &&
                activeLocation.linked_stores?.[0]?.name ? (
                  <span className="text-[10.5px] font-medium opacity-80">
                    · {activeLocation.linked_stores[0].name}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {activeLocation?.location_role === "warehouse" ? (
              <Link
                href={`/inventory/warehouses/${activeLocation.id}`}
                className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-ink transition hover:border-accent/40 hover:text-accent"
              >
                <Package className="h-3.5 w-3.5" />
                Open Warehouse Inventory
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-xl border border-line bg-bg text-muted transition hover:text-ink"
              title="Refresh stock balances"
              aria-label="Refresh stock balances"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:flex xl:flex-wrap xl:items-start xl:gap-5">
          {groupedLocations.map((group) => {
            const isStores = group.key === "stores";
            const isWarehouses = group.key === "warehouses";
            return (
              <div key={group.key} className="min-w-0 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  {isStores ? (
                    <Store className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : isWarehouses ? (
                    <Warehouse className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                  ) : (
                    <Archive className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  )}
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {group.label}
                  </span>
                  <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-muted">
                    {group.items.length}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {group.items.map((loc) => {
                    const active = loc.id === selectedLocId;
                    const linkedName = loc.linked_stores?.[0]?.name;
                    const activeClass = isStores
                      ? "border-emerald-500/60 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500/20 dark:border-emerald-500/50 dark:bg-emerald-950/50 dark:text-emerald-200"
                      : isWarehouses
                        ? "border-purple-500/60 bg-purple-50 text-purple-900 ring-1 ring-purple-500/20 dark:border-purple-500/50 dark:bg-purple-950/50 dark:text-purple-200"
                        : "border-amber-500/60 bg-amber-50 text-amber-900 ring-1 ring-amber-500/20 dark:border-amber-500/50 dark:bg-amber-950/50 dark:text-amber-200";
                    return (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() => {
                          setSelectedLocId(loc.id);
                          setPage(1);
                          setCategoryFilter("all");
                          setStatusTab("all");
                        }}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                          active
                            ? `${activeClass} shadow-2xs`
                            : "border-line bg-bg text-muted hover:border-accent/40 hover:text-ink"
                        }`}
                      >
                        {isStores ? (
                          <Store className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : isWarehouses ? (
                          <Warehouse className="h-3.5 w-3.5 shrink-0 text-purple-600 dark:text-purple-400" />
                        ) : (
                          <Archive className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        )}
                        <span className="truncate max-w-[180px]">{loc.name}</span>
                        {group.key === "backrooms" && linkedName ? (
                          <span className="rounded-md bg-surface/80 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                            ↳ {linkedName}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Filters & Table Card */}
      <div className="rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <div className="relative min-w-[240px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item name or SKU across all items..."
              className="h-9.5 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented status filter tabs (server-backed) */}
            <div className="inline-flex flex-wrap rounded-xl border border-line bg-bg p-1">
              {statusTabs.map((tab) => {
                const active = statusTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setStatusTab(tab.id);
                      setPage(1);
                    }}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      active ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    <span className={tab.id === "negative" && !active ? "text-danger" : ""}>{tab.label}</span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10.5px] tabular-nums ${
                        tab.id === "negative"
                          ? "bg-danger-soft text-danger"
                          : "bg-surface-muted text-muted"
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {categories.length > 0 ? (
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by category"
                className="h-9.5 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                <option value="all">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : null}

            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as SortKey);
                setPage(1);
              }}
              aria-label="Sort stock items"
              className="h-9.5 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="name_asc">Sort: Name (A–Z)</option>
              <option value="qty_asc">Sort: Lowest stock first</option>
              <option value="qty_desc">Sort: Highest stock first</option>
              <option value="value_desc">Sort: Highest value first</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-3">Item</th>
                <th className="px-4 py-3 text-right">On Hand</th>
                <th className="px-4 py-3 text-right">Reorder At</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Value</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-muted">
                    Loading live stock balances...
                  </td>
                </tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-14 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <Boxes className="h-8 w-8 text-muted/60" />
                      <p className="text-sm font-semibold text-ink">No stock items match these filters</p>
                      <p className="text-xs text-muted">
                        Add products with opening stock or assign items to{" "}
                        <strong className="text-ink">{activeLocation?.name || "this location"}</strong> to manage stock
                        here.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginated.map((it) => {
                  const qty = Number(it.on_hand || 0);
                  const reservedQty = Math.max(0, Number(it.reserved || 0));
                  const inTransit = Math.max(0, Number(it.in_transit_qty || 0));
                  const reorder = Number(it.reorder_point || 0);
                  const unit = it.unit_short || "pcs";
                  const valuePaise = Math.round(qty * Number(it.cost_paise || 0));
                  const isNegative = qty < 0;
                  const isOos = qty <= 0;
                  const isLow = !isOos && reorder > 0 && qty <= reorder;

                  return (
                    <tr key={it.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {it.image ? (
                            <img
                              src={it.image}
                              alt={it.name}
                              className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover"
                            />
                          ) : (
                            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-surface-muted text-xs font-bold uppercase text-muted">
                              {it.name.slice(0, 2)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-semibold text-ink">{it.name}</p>
                            <p className="flex items-center gap-1.5 text-[11px] text-muted">
                              <span className="font-mono">{it.sku}</span>
                              {it.category ? <span>· {it.category}</span> : null}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span
                          className={`text-[13px] tabular-nums ${
                            isNegative ? "font-semibold text-danger" : "font-bold text-ink"
                          }`}
                        >
                          {qty}{" "}
                          <span className={`text-[11px] font-normal ${isNegative ? "text-danger/80" : "text-muted"}`}>
                            {unit}
                          </span>
                        </span>
                        {isNegative ? (
                          <div className="mt-0.5 text-[10.5px] font-semibold text-danger">
                            Negative — reconcile
                          </div>
                        ) : null}
                        {reservedQty > 0 ? (
                          <div className="mt-0.5 text-[10.5px] font-medium text-muted">
                            {reservedQty} reserved
                          </div>
                        ) : null}
                        {inTransit > 0 ? (
                          <div className="mt-0.5 text-[10.5px] font-semibold text-sky-600 dark:text-sky-400">
                            +{inTransit} in transit
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted">
                        {reorder} {unit}
                      </td>
                      <td className="px-4 py-3">
                        {isNegative ? (
                          <StatusBadge status="out_of_stock" label="Negative" />
                        ) : isOos ? (
                          <StatusBadge status="out_of_stock">Out of Stock</StatusBadge>
                        ) : isLow ? (
                          <StatusBadge status="low_stock">Low Stock</StatusBadge>
                        ) : (
                          <StatusBadge status="in_stock">In Stock</StatusBadge>
                        )}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-semibold tabular-nums ${
                          valuePaise < 0 ? "text-danger" : "text-ink"
                        }`}
                      >
                        {formatInr(valuePaise)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <Link
                            href={`/inventory/movements?item_id=${it.id}&store_id=${selectedLocId}`}
                            title="View stock movement history"
                            aria-label={`View stock movements for ${it.name}`}
                            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-bg text-muted transition hover:border-accent/40 hover:text-accent"
                          >
                            <History className="h-3.5 w-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => setAdjustItem(it)}
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-300 dark:hover:bg-amber-900/50"
                          >
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                            Adjust
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Server-Side Pagination (with seamless client fallback) */}
        {showPagination ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-xs text-muted">
            <span>
              {serverPaginated ? (
                <>
                  Showing {(page - 1) * PAGE_SIZE + (paginated.length > 0 ? 1 : 0)}–
                  {Math.min((page - 1) * PAGE_SIZE + items.length, serverTotal)} of{" "}
                  <strong className="text-ink">{serverTotal}</strong> SKUs (Page {page} of {totalPages})
                </>
              ) : (
                <>
                  Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filtered.length)} of{" "}
                  {filtered.length}
                </>
              )}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 cursor-pointer rounded-lg border border-line bg-bg px-3 font-medium text-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                Previous
              </button>
              <span className="grid h-8 min-w-8 place-items-center rounded-lg bg-accent px-2.5 font-semibold text-accent-ink tabular-nums">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-8 cursor-pointer rounded-lg border border-line bg-bg px-3 font-medium text-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <UpdateStockModal
        open={adjustItem !== null}
        storeId={selectedLocId}
        storeName={activeLocation?.name || "Location"}
        canManualReceive={canManualReceive}
        item={
          adjustItem
            ? {
                id: adjustItem.id,
                name: adjustItem.name,
                sku: adjustItem.sku,
                on_hand: Number(adjustItem.on_hand || 0),
                reserved: Number(adjustItem.reserved || 0),
                available:
                  adjustItem.available !== undefined ? Number(adjustItem.available) : undefined,
                reorder_point: Number(adjustItem.reorder_point || 0),
                unit: adjustItem.unit_short || "pcs",
              }
            : null
        }
        onClose={() => setAdjustItem(null)}
        onSaved={() => setReloadNonce((n) => n + 1)}
      />
    </div>
  );
}

export default function StockPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[320px] items-center justify-center text-xs text-muted">
          Loading stock workspace...
        </div>
      }
    >
      <StockPageInner />
    </Suspense>
  );
}
