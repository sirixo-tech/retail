"use client";

import { HeaderKpiChips, notify } from "@selfx/ui";
import {
  Boxes,
  Package,
  Plus,
  RefreshCw,
  Search,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  centralSupplyFetch,
  formatInr,
  type CentralSupplyOverview,
  type OrgCatalogItem,
} from "../_central-supply/central-supply-api";

function CentralInventoryInner() {
  const params = useSearchParams();
  const initialWh = params.get("warehouse") || "all";

  const [data, setData] = useState<CentralSupplyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [whFilter, setWhFilter] = useState<string>(initialWh);
  const [healthFilter, setHealthFilter] = useState<"all" | "in_stock" | "low" | "out">("all");
  const [search, setSearch] = useState("");

  // Add / Restock Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [skuWhId, setSkuWhId] = useState("");
  const [skuCode, setSkuCode] = useState("");
  const [skuName, setSkuName] = useState("");
  const [skuHsn, setSkuHsn] = useState("");
  const [skuGstPct, setSkuGstPct] = useState("18");
  const [skuCostRs, setSkuCostRs] = useState("");
  const [skuWholesaleRs, setSkuWholesaleRs] = useState("");
  const [skuMrpRs, setSkuMrpRs] = useState("");
  const [skuQty, setSkuQty] = useState("50");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>("/api/v1/organization/central-supply/overview");
      setData(ov);
      if (ov.warehouses.length > 0) {
        setSkuWhId((prev) => prev || (initialWh !== "all" ? initialWh : ov.warehouses[0].id));
      }
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Could not load central inventory.");
    } finally {
      setLoading(false);
    }
  }, [initialWh]);

  useEffect(() => {
    void load();
  }, [load]);

  const whMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const w of data?.warehouses ?? []) map[w.id] = `${w.name} (${w.code})`;
    return map;
  }, [data]);

  const catalog = useMemo(() => data?.catalog ?? [], [data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((item) => {
      if (whFilter !== "all" && item.org_warehouse_id !== whFilter) return false;
      const avail = Math.max(0, Number(item.on_hand) - Number(item.reserved));
      if (healthFilter === "in_stock" && avail <= 10) return false;
      if (healthFilter === "low" && (avail <= 0 || avail > 10)) return false;
      if (healthFilter === "out" && avail > 0) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.canonical_sku.toLowerCase().includes(q) ||
        (item.hsn_code || "").toLowerCase().includes(q)
      );
    });
  }, [catalog, whFilter, healthFilter, search]);

  const metrics = useMemo(() => {
    let onHand = 0;
    let reserved = 0;
    let valuePaise = 0;
    for (const c of filtered) {
      const oh = Number(c.on_hand || 0);
      const res = Number(c.reserved || 0);
      onHand += oh;
      reserved += res;
      valuePaise += Math.round(oh * Number(c.cost_paise || 0));
    }
    return { onHand, reserved, valuePaise };
  }, [filtered]);

  function openAddModal(preset?: OrgCatalogItem) {
    if (preset) {
      setSkuWhId(preset.org_warehouse_id);
      setSkuCode(preset.canonical_sku);
      setSkuName(preset.name);
      setSkuHsn(preset.hsn_code || "");
      setSkuGstPct(String(preset.gst_bps / 100));
      setSkuCostRs(String(preset.cost_paise / 100));
      setSkuWholesaleRs(String(preset.wholesale_price_paise / 100));
      setSkuMrpRs(String(preset.mrp_paise / 100));
      setSkuQty("25");
    } else {
      setSkuWhId(whFilter !== "all" ? whFilter : (data?.warehouses[0]?.id ?? ""));
      setSkuCode("");
      setSkuName("");
      setSkuHsn("");
      setSkuGstPct("18");
      setSkuCostRs("");
      setSkuWholesaleRs("");
      setSkuMrpRs("");
      setSkuQty("100");
    }
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!skuWhId || !skuCode.trim() || !skuName.trim()) return;
    setSaving(true);
    try {
      const costPaise = Math.round(Number(skuCostRs || 0) * 100);
      const wholesalePaise = skuWholesaleRs ? Math.round(Number(skuWholesaleRs) * 100) : costPaise;
      const mrpPaise = skuMrpRs ? Math.round(Number(skuMrpRs) * 100) : Math.max(wholesalePaise, costPaise);
      const ov = await centralSupplyFetch<CentralSupplyOverview>("/api/v1/organization/central-supply/catalog", {
        method: "POST",
        body: JSON.stringify({
          org_warehouse_id: skuWhId,
          sku: skuCode.trim().toUpperCase(),
          name: skuName.trim(),
          hsn_code: skuHsn.trim() || null,
          gst_bps: Math.round(Number(skuGstPct || 0) * 100),
          cost_paise: costPaise,
          wholesale_price_paise: wholesalePaise,
          mrp_paise: mrpPaise,
          opening_qty: Number(skuQty || 0),
        }),
      });
      setData(ov);
      setModalOpen(false);
      notify.success("Central inventory SKU saved & stocked.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not save SKU.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Unified Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Boxes size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
              Central Inventory
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13.5px] text-muted">
              Track central warehouse SKUs, wholesale & transfer pricing, on-hand vs reserved stock, and instant restocking.
            </p>
            <HeaderKpiChips
              chips={[
                { label: "SKUs", value: filtered.length, icon: <Package size={12} />, tone: "neutral" },
                { label: "on hand units", value: metrics.onHand, icon: <Boxes size={12} />, tone: "ok" },
                { label: "reserved", value: metrics.reserved, icon: <Warehouse size={12} />, tone: "warn" },
                { label: "stock value", value: formatInr(metrics.valuePaise), tone: "accent" },
              ]}
            />
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
          <button
            type="button"
            disabled={!data || data.warehouses.length === 0}
            onClick={() => openAddModal()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Plus size={15} />
            Add / Restock SKU
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={whFilter}
            onChange={(e) => setWhFilter(e.target.value)}
            className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-ink outline-none focus:border-accent"
          >
            <option value="all">All Central Warehouses ({data?.warehouses.length ?? 0})</option>
            {(data?.warehouses ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.code})
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-xl border border-line bg-bg p-1">
            {(
              [
                ["all", "All"],
                ["in_stock", "Healthy"],
                ["low", "Low (≤10)"],
                ["out", "Out"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setHealthFilter(k)}
                className={`h-7 rounded-lg px-2.5 text-xs font-semibold transition cursor-pointer ${
                  healthFilter === k ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="relative flex-1 max-w-sm">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, product name, HSN..."
            className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
          />
        </div>
      </div>

      {/* Inventory Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {data && data.warehouses.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-semibold text-ink">Create a Central Warehouse first</p>
            <p className="text-xs text-muted">
              Central SKUs are stocked inside an Organization Central Warehouse.
            </p>
            <Link
              href="/organization/warehouses"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink"
            >
              Go to Central Warehouses
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <th className="px-4 py-3">Product & SKU</th>
                  <th className="px-4 py-3">Central Warehouse</th>
                  <th className="px-4 py-3">HSN / GST</th>
                  <th className="px-4 py-3 text-right">Cost</th>
                  <th className="px-4 py-3 text-right">Wholesale</th>
                  <th className="px-4 py-3 text-right">MRP</th>
                  <th className="px-4 py-3 text-right">Available</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading && filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-xs text-muted">
                      Loading central inventory...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-xs text-muted">
                      No central catalog SKUs match this filter. Click &ldquo;Add / Restock SKU&rdquo; to stock items.
                    </td>
                  </tr>
                ) : (
                  filtered.map((item) => {
                    const avail = Math.max(0, Number(item.on_hand) - Number(item.reserved));
                    const tone =
                      avail <= 0
                        ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                        : avail <= 10
                          ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300";
                    return (
                      <tr key={item.id} className="hover:bg-surface-muted/30 transition">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-ink">{item.name}</div>
                          <div className="font-mono text-[11px] text-muted">{item.canonical_sku}</div>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-ink">
                          {whMap[item.org_warehouse_id] ?? "Central Hub"}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted">
                          {item.hsn_code || "—"} · {(item.gst_bps / 100).toFixed(1)}%
                        </td>
                        <td className="px-4 py-3 text-right font-medium text-ink num">{formatInr(item.cost_paise)}</td>
                        <td className="px-4 py-3 text-right font-medium text-ink num">{formatInr(item.wholesale_price_paise)}</td>
                        <td className="px-4 py-3 text-right text-muted num">{formatInr(item.mrp_paise)}</td>
                        <td className="px-4 py-3 text-right">
                          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold num ${tone}`}>
                            {avail}
                          </span>
                          <div className="mt-0.5 text-[10.5px] text-muted num">
                            On hand {Number(item.on_hand)} · Res {Number(item.reserved)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openAddModal(item)}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                          >
                            <Plus size={12} />
                            Restock
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ADD / RESTOCK MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">Add / Restock Central Inventory SKU</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer text-muted hover:text-ink">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSave} className="mt-4 space-y-3">
              <label className="block text-xs font-semibold text-ink">
                Central Warehouse *
                <select
                  required
                  value={skuWhId}
                  onChange={(e) => setSkuWhId(e.target.value)}
                  className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                >
                  {(data?.warehouses ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code})
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-semibold text-ink">
                  Canonical SKU *
                  <input
                    required
                    value={skuCode}
                    onChange={(e) => setSkuCode(e.target.value.toUpperCase())}
                    placeholder="ORG-RICE-5KG"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Product Name *
                  <input
                    required
                    value={skuName}
                    onChange={(e) => setSkuName(e.target.value)}
                    placeholder="Premium Basmati Rice 5kg"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <label className="block text-xs font-semibold text-ink">
                  HSN Code
                  <input
                    value={skuHsn}
                    onChange={(e) => setSkuHsn(e.target.value)}
                    placeholder="1006"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  GST %
                  <input
                    type="number"
                    min={0}
                    max={28}
                    step={0.5}
                    value={skuGstPct}
                    onChange={(e) => setSkuGstPct(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Stock Qty to Add *
                  <input
                    required
                    type="number"
                    min={0}
                    step={1}
                    value={skuQty}
                    onChange={(e) => setSkuQty(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <label className="block text-xs font-semibold text-ink">
                  Cost (₹) *
                  <input
                    required
                    type="number"
                    min={0}
                    step="0.01"
                    value={skuCostRs}
                    onChange={(e) => setSkuCostRs(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Wholesale (₹)
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={skuWholesaleRs}
                    onChange={(e) => setSkuWholesaleRs(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  MRP (₹)
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={skuMrpRs}
                    onChange={(e) => setSkuMrpRs(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-9 items-center rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? "Saving..." : "Save & Stock"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function OrganizationInventoryPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted">Loading central inventory...</div>}>
      <CentralInventoryInner />
    </Suspense>
  );
}
