"use client";

import { Button, DatePicker, PageHeader, notify } from "@selfx/ui";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ClipboardCheck,
  Download,
  Eye,
  History,
  PackagePlus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Store,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";

interface LocationOption {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
}

interface MovementEntry {
  id: string;
  store_id: string;
  location_name: string;
  location_code: string;
  location_role: string;
  store_item_id: string;
  item_name: string;
  sku: string;
  unit_short: string;
  type_key: string;
  kind: string;
  qty_delta: number;
  unit_cost_paise: number | null;
  reason: string;
  note: string;
  source_label: string;
  source_href: string | null;
  reference_type?: string | null;
  reference_id?: string | null;
  purchase_order_id?: string | null;
  actor_name: string;
  occurred_at: string;
}

function resolveMovementSourceHref(r: MovementEntry): string | null {
  const rawHref = (r.source_href || "").trim();
  const isSpecificHref =
    Boolean(rawHref) &&
    rawHref !== "/inventory/purchase-orders" &&
    rawHref !== "/inventory/transfers" &&
    rawHref !== "/purchases";

  if (isSpecificHref) return rawHref;

  const refType = (r.reference_type || "").toLowerCase();
  const refId = (r.reference_id || "").trim();
  if (refId) {
    if (refType === "purchase_order" || refType === "goods_receipt") {
      return `/purchases/${encodeURIComponent((r.purchase_order_id || refId).trim())}`;
    }
    if (refType === "transfer" || refType === "stock_transfer") {
      return `/warehouse/transfers/${encodeURIComponent(refId)}`;
    }
    if (refType === "order" || refType === "online_order") {
      return `/orders/${encodeURIComponent(refId)}`;
    }
  }

  return rawHref || null;
}

interface MovementsPayload {
  items: MovementEntry[];
  total: number;
  page: number;
  per_page: number;
  last_page: number;
  counts: {
    all: number;
    opening: number;
    purchase: number;
    sale: number;
    transfer: number;
    waste: number;
    count: number;
    adjustment: number;
  };
  item_filter: { id: string; name: string; sku: string } | null;
}

const TYPE_TABS = [
  { id: "all", label: "All" },
  { id: "opening", label: "Opening" },
  { id: "purchase", label: "Purchase" },
  { id: "sale", label: "Sale" },
  { id: "transfer", label: "Transfer" },
  { id: "waste", label: "Waste" },
  { id: "count", label: "Count" },
  { id: "adjustment", label: "Adjustment" },
] as const;

function typeBadgeStyle(typeKey: string): { cls: string; Icon: typeof History } {
  switch (typeKey) {
    case "sale":
      return {
        cls: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-300",
        Icon: ArrowUpRight,
      };
    case "purchase":
      return {
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300",
        Icon: ArrowDownLeft,
      };
    case "opening":
      return {
        cls: "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300",
        Icon: PackagePlus,
      };
    case "transfer":
      return {
        cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300",
        Icon: ArrowLeftRight,
      };
    case "waste":
      return {
        cls: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300",
        Icon: Trash2,
      };
    case "count":
      return {
        cls: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/60 dark:bg-violet-950/40 dark:text-violet-300",
        Icon: ClipboardCheck,
      };
    default:
      return {
        cls: "border-accent/25 bg-accent-soft text-accent",
        Icon: SlidersHorizontal,
      };
  }
}

function StockMovementsInner() {
  const searchParams = useSearchParams();
  const initialItemId = searchParams.get("item_id") || "";
  const initialStoreId = searchParams.get("store_id") || "all";

  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [storeId, setStoreId] = useState<string>(initialStoreId);
  const [itemId, setItemId] = useState<string>(initialItemId);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<MovementsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const loadMovements = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (storeId && storeId !== "all") qs.set("store_id", storeId);
      if (itemId) qs.set("store_item_id", itemId);
      if (typeFilter && typeFilter !== "all") qs.set("type", typeFilter);
      if (search.trim()) qs.set("q", search.trim());
      if (fromDate) qs.set("from_date", fromDate);
      if (toDate) qs.set("to_date", toDate);
      qs.set("page", String(page));
      qs.set("per_page", "25");

      const res = await fetch(`/api/v1/inventory/movements?${qs.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        notify.error("Could not load stock movements.");
        return;
      }
      const json = (await res.json()) as { data?: MovementsPayload };
      setData(json.data ?? null);
    } catch {
      notify.error("Network error while loading stock movements.");
    } finally {
      setLoading(false);
    }
  }, [storeId, itemId, typeFilter, search, fromDate, toDate, page]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [storesRes, whRes] = await Promise.all([
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }),
        ]);
        if (!active) return;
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
        for (const w of whRaw) map.set(w.id, { ...w, location_role: "warehouse" });
        for (const s of storesRaw) {
          if (!map.has(s.id)) map.set(s.id, { ...s, location_role: s.location_role || "store" });
        }
        setLocations(Array.from(map.values()));
      } catch {
        // ignore
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadMovements();
    }, 120);
    return () => clearTimeout(t);
  }, [loadMovements]);

  const rows = data?.items ?? [];
  const counts = data?.counts ?? {
    all: 0,
    opening: 0,
    purchase: 0,
    sale: 0,
    transfer: 0,
    waste: 0,
    count: 0,
    adjustment: 0,
  };
  const hasFilters = Boolean(search.trim() || fromDate || toDate || itemId || typeFilter !== "all" || storeId !== "all");

  function clearFilters() {
    setSearch("");
    setFromDate("");
    setToDate("");
    setItemId("");
    setTypeFilter("all");
    setStoreId("all");
    setPage(1);
  }

  function handleExportCsv() {
    const headers = ["When", "Item", "SKU", "Location", "Type", "Qty Delta", "Unit", "Source", "Note"];
    const csvRows = rows.map((r) => [
      r.occurred_at,
      r.item_name,
      r.sku,
      r.location_name,
      r.kind,
      r.qty_delta,
      r.unit_short,
      r.source_label,
      r.note,
    ]);
    const csv = [headers, ...csvRows]
      .map((line) => line.map((v) => `"${String(v ?? "").replaceAll('"', '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "stock-movements.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<History className="h-5 w-5" />}
        title="Stock Movements"
        description={
          data?.item_filter
            ? `Immutable stock ledger entries for ${data.item_filter.name} (${data.item_filter.sku}).`
            : "Immutable audit trail of every stock change across warehouses and retail stores — opening stock, GRN receipts, transfers, sales, and adjustments."
        }
        chips={[{ label: `${data?.total ?? 0} entries`, tone: "neutral" }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey="movements" />
            <Button variant="secondary" onClick={handleExportCsv} disabled={rows.length === 0}>
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
            <Button variant="secondary" onClick={() => void loadMovements()}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        }
      />

      <div className="rounded-2xl border border-line bg-surface shadow-2xs">
        {/* Top Filter Controls matching Image 7 */}
        <div className="space-y-3 border-b border-line p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[240px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search item, SKU, or note..."
                className="h-9.5 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={storeId}
                onChange={(e) => {
                  setStoreId(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by location"
                className="h-9.5 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                <option value="all">All locations</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.location_role === "warehouse" ? "Warehouse" : "Store"})
                  </option>
                ))}
              </select>

              <div className="w-[155px]">
                <DatePicker
                  value={fromDate}
                  onChange={(v) => {
                    setFromDate(v);
                    setPage(1);
                  }}
                  placeholder="From date"
                />
              </div>
              <div className="w-[155px]">
                <DatePicker
                  value={toDate}
                  onChange={(v) => {
                    setToDate(v);
                    setPage(1);
                  }}
                  placeholder="To date"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center rounded-xl border border-line bg-bg p-1">
              {TYPE_TABS.map((t) => {
                const count = counts[t.id];
                const active = typeFilter === t.id;
                if (t.id !== "all" && count === 0 && !active) return null;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setTypeFilter(t.id);
                      setPage(1);
                    }}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      active ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    <span>{t.label}</span>
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10.5px] tabular-nums text-muted">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {data?.item_filter ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">
                <span>{data.item_filter.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setItemId("");
                    setPage(1);
                  }}
                  aria-label="Clear item filter"
                  className="cursor-pointer rounded-full p-0.5 hover:bg-accent/15"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ) : null}

            {hasFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="cursor-pointer text-xs font-semibold text-muted hover:text-ink"
              >
                Clear filters
              </button>
            ) : null}
          </div>
        </div>

        {/* Ledger Table matching Image 7 */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[840px] text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Item</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3 text-right">Qty</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Note</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-muted">
                    Loading stock movements...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <History className="h-8 w-8 text-muted/60" />
                      <p className="text-sm font-semibold text-ink">No stock movements found</p>
                      <p className="text-xs text-muted">
                        Every opening stock entry, purchase receipt, transfer, sale, and stock count automatically creates an immutable row here.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const { cls, Icon } = typeBadgeStyle(r.type_key);
                  const d = new Date(r.occurred_at);
                  const datePart = Number.isNaN(d.getTime())
                    ? r.occurred_at
                    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
                  const timePart = Number.isNaN(d.getTime())
                    ? ""
                    : d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

                  return (
                    <tr key={r.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="font-semibold text-ink">{datePart}</p>
                        <p className="text-[11px] text-muted">{timePart}</p>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => {
                            setItemId(r.store_item_id);
                            setPage(1);
                          }}
                          className="cursor-pointer text-left font-semibold text-ink hover:text-accent"
                        >
                          {r.item_name}
                        </button>
                        <p className="font-mono text-[11px] text-muted">{r.sku}</p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                          {r.location_role === "warehouse" ? (
                            <Warehouse className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                          ) : (
                            <Store className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                          )}
                          {r.location_name}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}
                        >
                          <Icon className="h-3 w-3" />
                          {r.kind}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <span
                          className={`text-[13px] font-bold tabular-nums ${
                            r.qty_delta >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {r.qty_delta >= 0 ? `+${r.qty_delta}` : r.qty_delta}{" "}
                          <span className="text-[11px] font-normal text-muted">{r.unit_short}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {(() => {
                          const resolvedHref = resolveMovementSourceHref(r);
                          return resolvedHref ? (
                            <Link
                              href={resolvedHref}
                              className="cursor-pointer font-semibold text-accent hover:underline"
                            >
                              {r.source_label}
                            </Link>
                          ) : (
                            <span className="text-ink">{r.source_label}</span>
                          );
                        })()}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 text-muted" title={r.note}>
                        {r.note || "—"}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <Link
                          href={`/inventory/movements/${encodeURIComponent(r.id)}`}
                          title="View movement details"
                          aria-label={`View movement details for ${r.item_name}`}
                          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-600 transition hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400 dark:hover:bg-amber-500/20"
                        >
                          <Eye className="size-4" />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer matching Image 7 */}
        {data && data.total > 0 ? (
          <div className="flex items-center justify-between border-t border-line px-4 py-3 text-xs text-muted">
            <span>
              Showing {(data.page - 1) * data.per_page + 1} to{" "}
              {Math.min(data.page * data.per_page, data.total)} of {data.total}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={data.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 cursor-pointer rounded-lg border border-line bg-bg px-3 font-medium text-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                Previous
              </button>
              <span className="grid h-8 min-w-8 place-items-center rounded-lg bg-accent px-2.5 font-semibold text-accent-ink tabular-nums">
                {data.page}
              </span>
              <button
                type="button"
                disabled={data.page >= data.last_page}
                onClick={() => setPage((p) => Math.min(data.last_page, p + 1))}
                className="h-8 cursor-pointer rounded-lg border border-line bg-bg px-3 font-medium text-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function StockMovementsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[320px] items-center justify-center text-xs text-muted">
          Loading stock movements ledger...
        </div>
      }
    >
      <StockMovementsInner />
    </Suspense>
  );
}
