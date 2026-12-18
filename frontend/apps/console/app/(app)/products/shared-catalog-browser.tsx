"use client";

import { formatInr } from "@selfx/types";
import { Button, notify } from "@selfx/ui";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  PackagePlus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

function readXsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const xsrf = readXsrfCookie();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init?.body ? { "Content-Type": "application/json" } : {}),
    ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}),
  };
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  if (!res.ok) {
    throw data;
  }
  return data;
}

type MasterCatalogProduct = {
  id: string;
  name: string;
  status: string;
  source?: string;
  licence?: string | null;
  quality_score?: number;
  reference_mrp_paise: number | null;
  updated_at?: string | null;
  imported_store_item_id?: string | null;
  last_synced_at?: string | null;
  update_available?: boolean;
  subscription?: {
    auto_update_name: boolean;
    auto_update_price: boolean;
    auto_update_tax: boolean;
    auto_update_description: boolean;
  } | null;
  category?: { id: string; name: string } | null;
  brand?: { id: string; name: string } | null;
  tax_class?: { id: string; name: string; hsn?: string; gst_bps?: number } | null;
  description?: string | null;
  image_url?: string | null;
  barcodes?: { type?: string; value: string }[];
};

const SOURCE_LABELS: Record<string, string> = {
  open_food_facts: "Open Food Facts",
  open_beauty_facts: "Open Beauty Facts",
  open_products_facts: "Open Products Facts",
  open_pet_food_facts: "Open Pet Food Facts",
  wikidata: "Wikidata",
  upcitemdb: "UPCitemdb",
  gs1: "GS1 Verified",
  paid_barcode: "Barcode Lookup",
  manual: "Platform Master",
};

export function SharedCatalogBrowser({
  storeId,
  onImported,
}: {
  storeId: string | null;
  onImported?: () => void;
}) {
  const [items, setItems] = useState<MasterCatalogProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [sort, setSort] = useState("name:asc");
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState({ current_page: 1, last_page: 1, total: 0 });

  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [customMrpRupees, setCustomMrpRupees] = useState<Record<string, string>>({});
  const [marginPct, setMarginPct] = useState("10");
  const [openingQty, setOpeningQty] = useState("0");
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<MasterCatalogProduct | null>(null);
  const [subSaving, setSubSaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set("page", String(page));
      qs.set("per_page", "24");
      qs.set("sort", sort);
      if (debouncedSearch) qs.set("q", debouncedSearch);
      if (sourceFilter) qs.set("source", sourceFilter);
      if (storeId) qs.set("store_id", storeId);

      const res = await api<{
        data: MasterCatalogProduct[];
        meta?: { current_page: number; last_page: number; total: number };
      }>(`/api/v1/catalog/products?${qs.toString()}`);

      setItems(res.data ?? []);
      setMeta({
        current_page: res.meta?.current_page ?? page,
        last_page: res.meta?.last_page ?? 1,
        total: res.meta?.total ?? (res.data?.length ?? 0),
      });
    } catch {
      notify.error("Could not load shared master catalog.");
    } finally {
      setLoading(false);
    }
  }, [page, sort, debouncedSearch, sourceFilter, storeId]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  async function importProducts(targets: MasterCatalogProduct[]) {
    if (!storeId) {
      notify.error("Select an active branch/store before importing.");
      return;
    }
    if (targets.length === 0) {
      notify.error("Select at least one master product to import.");
      return;
    }

    setBusy(true);
    try {
      const marginBps = Math.max(0, Math.round(Number(marginPct || 0) * 100));
      const qty = Math.max(0, Number(openingQty || 0));
      const payloadItems = targets.map((m) => {
        const overrideStr = customMrpRupees[m.id];
        const overridePaise =
          overrideStr && Number(overrideStr) > 0 ? Math.round(Number(overrideStr) * 100) : undefined;
        return {
          master_product_id: m.id,
          opening_qty: qty,
          ...(overridePaise ? { mrp_paise: overridePaise } : {}),
        };
      });

      const res = await api<{
        data?: { added?: unknown[]; skipped?: { id: string; name?: string; reason: string }[] };
      }>(`/api/v1/stores/${storeId}/items/from-catalog`, {
        method: "POST",
        body: JSON.stringify({
          margin_bps: marginBps,
          items: payloadItems,
        }),
      });

      const addedCount = res.data?.added?.length ?? 0;
      const skipped = res.data?.skipped ?? [];
      if (skipped.length > 0) {
        const firstReason = skipped[0]?.reason ?? "Missing MRP";
        const msg = `Imported ${addedCount} item(s). Skipped ${skipped.length}: ${firstReason}`;
        if (addedCount === 0) notify.error(msg);
        else notify.warning(msg);
      } else {
        notify.success(`Imported ${addedCount} product(s) into your store catalog.`);
      }
      setPicked({});
      await loadCatalog();
      onImported?.();
    } catch {
      notify.error("Failed to import selected products.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSubscription(
    product: MasterCatalogProduct,
    patch: Partial<NonNullable<MasterCatalogProduct["subscription"]>>,
  ) {
    if (!product.imported_store_item_id) return;
    setSubSaving(true);
    try {
      const current = product.subscription ?? {
        auto_update_name: true,
        auto_update_price: false,
        auto_update_tax: true,
        auto_update_description: true,
      };
      const next = { ...current, ...patch };
      await api(`/api/v1/catalog/own/products/${product.imported_store_item_id}/subscription`, {
        method: "POST",
        body: JSON.stringify(next),
      });
      setDetail((prev) => (prev && prev.id === product.id ? { ...prev, subscription: next } : prev));
      setItems((prev) => prev.map((it) => (it.id === product.id ? { ...it, subscription: next } : it)));
      notify.success("Auto-sync preferences saved.");
    } catch {
      notify.error("Failed to update sync preferences.");
    } finally {
      setSubSaving(false);
    }
  }

  const selectedItems = items.filter((m) => picked[m.id]);

  return (
    <div className="space-y-4">
      <div className="rounded-[16px] border border-line bg-surface p-5 shadow-[0_2px_8px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Shared Global Master Catalog</h2>
            <p className="text-[12px] text-muted">
              Browse {meta.total.toLocaleString("en-IN")} verified products with provider provenance, custom MRP overrides, and auto-sync controls.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-[11px] font-semibold text-ink">
              Retail Margin (%)
              <input
                value={marginPct}
                onChange={(e) => setMarginPct(e.target.value)}
                className="num mt-1 block h-9 w-24 rounded-[8px] border border-line bg-bg px-2.5 text-xs"
              />
            </label>
            <label className="text-[11px] font-semibold text-ink">
              Opening Qty
              <input
                value={openingQty}
                onChange={(e) => setOpeningQty(e.target.value)}
                className="num mt-1 block h-9 w-24 rounded-[8px] border border-line bg-bg px-2.5 text-xs"
              />
            </label>
            <Button
              type="button"
              variant="primary"
              disabled={busy || selectedItems.length === 0 || !storeId}
              onClick={() => void importProducts(selectedItems)}
            >
              <PackagePlus size={15} className="mr-1.5" />
              Import Selected ({selectedItems.length})
            </Button>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by product name, description, or barcode (GTIN)..."
              className="h-9 w-full rounded-[10px] border border-line bg-bg pr-3 pl-9 text-xs text-ink outline-none focus:border-primary"
            />
          </div>
          <select
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-[10px] border border-line bg-bg px-3 text-xs text-ink"
          >
            <option value="">All Providers</option>
            {Object.entries(SOURCE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-[10px] border border-line bg-bg px-3 text-xs text-ink"
          >
            <option value="name:asc">Name (A–Z)</option>
            <option value="name:desc">Name (Z–A)</option>
            <option value="price:asc">MRP: Low to High</option>
            <option value="price:desc">MRP: High to Low</option>
            <option value="updated_at:desc">Recently Updated</option>
          </select>
        </div>

        {/* Product Grid */}
        {loading ? (
          <div className="py-12 text-center text-xs text-muted">Loading master catalog...</div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted">
            No published master catalog products match your filters.
          </div>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((master) => {
              const isImported = Boolean(master.imported_store_item_id);
              const needsCustomMrp = master.reference_mrp_paise == null || master.reference_mrp_paise <= 0;
              return (
                <div
                  key={master.id}
                  className={`flex flex-col justify-between gap-3 rounded-[12px] border p-3.5 transition ${
                    picked[master.id]
                      ? "border-indigo-500 bg-indigo-50/40"
                      : "border-line bg-bg/50 hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      disabled={isImported}
                      checked={picked[master.id] ?? false}
                      onChange={(e) => setPicked((prev) => ({ ...prev, [master.id]: e.target.checked }))}
                      className="mt-1 h-4 w-4 rounded accent-[#6366f1] shrink-0"
                    />
                    {master.image_url ? (
                      <img
                        src={master.image_url}
                        alt={master.name}
                        className="h-12 w-12 shrink-0 rounded-lg border border-line object-cover bg-white"
                      />
                    ) : (
                      <div className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-line bg-surface text-muted">
                        <Database size={16} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetail(master)}
                          className="truncate text-left text-xs font-semibold text-ink hover:text-primary"
                        >
                          {master.name}
                        </button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted">
                        {master.brand?.name ? (
                          <span className="rounded bg-surface px-1.5 py-0.5 border border-line">{master.brand.name}</span>
                        ) : null}
                        {master.category?.name ? (
                          <span className="rounded bg-surface px-1.5 py-0.5 border border-line">{master.category.name}</span>
                        ) : null}
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                          {SOURCE_LABELS[master.source ?? "manual"] ?? master.source ?? "Master"}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted">
                        {master.barcodes?.[0]?.value ? (
                          <span className="font-mono text-[10.5px]">{master.barcodes[0].value}</span>
                        ) : null}
                        {master.reference_mrp_paise != null && master.reference_mrp_paise > 0 ? (
                          <span className="font-semibold text-ink">MRP {formatInr(master.reference_mrp_paise)}</span>
                        ) : (
                          <span className="text-amber-600 font-medium">No ref MRP</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {!isImported && needsCustomMrp ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        placeholder="Enter MRP (₹) to import"
                        value={customMrpRupees[master.id] ?? ""}
                        onChange={(e) =>
                          setCustomMrpRupees((prev) => ({ ...prev, [master.id]: e.target.value }))
                        }
                        className="h-8 flex-1 rounded-lg border border-amber-300 bg-white px-2.5 text-xs outline-none focus:border-primary"
                      />
                    </div>
                  ) : null}

                  <div className="flex items-center justify-between gap-2 border-t border-line/60 pt-2.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDetail(master)}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] font-medium text-ink hover:bg-bg"
                      >
                        <Eye size={12} />
                        Details
                      </button>
                      {master.update_available ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-200">
                          <RefreshCw size={10} />
                          Update available
                        </span>
                      ) : null}
                    </div>
                    {isImported ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                        <CheckCircle2 size={12} />
                        Imported
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy || !storeId}
                        onClick={() => void importProducts([master])}
                        className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-indigo-600 hover:bg-indigo-600 hover:text-white transition"
                      >
                        + 1-Click Add
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {meta.last_page > 1 ? (
          <div className="mt-5 flex items-center justify-between border-t border-line pt-4 text-xs text-muted">
            <span>
              Page {meta.current_page} of {meta.last_page} ({meta.total} products)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 font-medium text-ink disabled:opacity-40"
              >
                <ChevronLeft size={14} /> Prev
              </button>
              <button
                type="button"
                disabled={page >= meta.last_page}
                onClick={() => setPage((p) => Math.min(meta.last_page, p + 1))}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 font-medium text-ink disabled:opacity-40"
              >
                Next <ChevronRight size={14} />
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Product Detail & Subscription Modal */}
      {detail ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
              <div>
                <h3 className="text-base font-semibold text-ink">{detail.name}</h3>
                <p className="mt-0.5 text-xs text-muted">
                  Supplied by{" "}
                  <span className="font-semibold text-indigo-700">
                    {SOURCE_LABELS[detail.source ?? "manual"] ?? detail.source ?? "Platform Master"}
                  </span>
                  {detail.licence ? ` · ${detail.licence}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-lg p-1 text-muted hover:bg-bg hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              {detail.image_url ? (
                <img
                  src={detail.image_url}
                  alt={detail.name}
                  className="h-40 w-full rounded-xl border border-line object-contain bg-white p-2"
                />
              ) : null}

              <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-bg/60 p-3">
                <div>
                  <span className="text-[10.5px] uppercase text-muted">Category</span>
                  <div className="font-semibold text-ink">{detail.category?.name ?? "—"}</div>
                </div>
                <div>
                  <span className="text-[10.5px] uppercase text-muted">Brand</span>
                  <div className="font-semibold text-ink">{detail.brand?.name ?? "—"}</div>
                </div>
                <div>
                  <span className="text-[10.5px] uppercase text-muted">HSN / GST</span>
                  <div className="font-semibold text-ink">
                    {detail.tax_class
                      ? `${detail.tax_class.hsn ?? "—"} (${((detail.tax_class.gst_bps ?? 0) / 100).toFixed(1)}%)`
                      : "—"}
                  </div>
                </div>
                <div>
                  <span className="text-[10.5px] uppercase text-muted">Reference MRP</span>
                  <div className="font-semibold text-ink">
                    {detail.reference_mrp_paise ? formatInr(detail.reference_mrp_paise) : "Not provided"}
                  </div>
                </div>
              </div>

              {detail.description ? (
                <div>
                  <div className="text-[11px] font-semibold text-ink">Description & Specifications</div>
                  <p className="mt-1 leading-relaxed text-muted">{detail.description}</p>
                </div>
              ) : null}

              {detail.imported_store_item_id ? (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-900">
                    <SlidersHorizontal size={14} />
                    Master Catalog Auto-Sync Preferences
                  </div>
                  <p className="text-[11px] text-indigo-800/80">
                    Choose which fields automatically stay synced when the Global Master Catalog updates this SKU.
                  </p>
                  {(
                    [
                      ["auto_update_name", "Auto-update Product Name"],
                      ["auto_update_description", "Auto-update Description"],
                      ["auto_update_tax", "Auto-update GST Tax Class"],
                      ["auto_update_price", "Auto-update Reference MRP"],
                    ] as const
                  ).map(([field, label]) => (
                    <label key={field} className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="text-xs font-medium text-ink">{label}</span>
                      <input
                        type="checkbox"
                        disabled={subSaving}
                        checked={Boolean(detail.subscription?.[field])}
                        onChange={(e) => void saveSubscription(detail, { [field]: e.target.checked })}
                        className="h-4 w-4 rounded accent-indigo-600"
                      />
                    </label>
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
                  <Button type="button" variant="secondary" onClick={() => setDetail(null)}>
                    Close
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={busy || !storeId}
                    onClick={() => {
                      void importProducts([detail]);
                      setDetail(null);
                    }}
                  >
                    Import to Store
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
