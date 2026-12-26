"use client";

import { formatInr } from "@selfx/types";
import { Button, Modal, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Building2,
  Calculator,
  Globe,
  Layers,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Store,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  formatSignedPct,
  getChannelMeta,
  readXsrf,
  type CustomerOpt,
  type PriceListRow,
  type SimulateResult,
  type StoreItemOpt,
  type StoreOpt,
} from "./price-lists-types";
import { ProductCombobox } from "./product-combobox";

interface PriceSimulatorModalProps {
  open: boolean;
  onClose: () => void;
  stores: StoreOpt[];
  activeStoreId: string;
  catalogItems: StoreItemOpt[];
  customers: CustomerOpt[];
  priceLists: PriceListRow[];
}

function matchedOnLabel(matchedOn: string): { label: string; badgeClass: string } {
  const key = (matchedOn || "").toLowerCase();
  if (key.includes("customer") || key.includes("b2b")) {
    return {
      label: "B2B Customer Rate Card",
      badgeClass:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300",
    };
  }
  if (key.includes("explicit") || key.includes("selected") || key.includes("override")) {
    return {
      label: "Selected Rate Card",
      badgeClass:
        "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/60 dark:text-violet-300",
    };
  }
  if (key.includes("channel") || key.includes("online") || key.includes("pos")) {
    return {
      label: "Channel Rate Card",
      badgeClass:
        "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300",
    };
  }
  if (key.includes("default") || key.includes("base")) {
    return {
      label: "Base Store Price",
      badgeClass: "border-line bg-surface-muted text-ink-2",
    };
  }
  return {
    label: matchedOn ? matchedOn.replace(/[_-]+/g, " ") : "Resolved Rate",
    badgeClass: "border-accent/30 bg-accent-soft text-accent",
  };
}

export function PriceSimulatorModal({
  open,
  onClose,
  stores,
  activeStoreId,
  catalogItems,
  customers,
  priceLists,
}: PriceSimulatorModalProps) {
  const [simStoreId, setSimStoreId] = useState("");
  const [storeCatalog, setStoreCatalog] = useState<StoreItemOpt[]>(catalogItems);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  const [selectedItemId, setSelectedItemId] = useState("");
  const [channel, setChannel] = useState<"pos" | "online">("pos");
  const [customerId, setCustomerId] = useState("");
  const [overridePriceListId, setOverridePriceListId] = useState("");
  const [qty, setQty] = useState("1");

  const [simulating, setSimulating] = useState(false);
  const [result, setResult] = useState<SimulateResult | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const resolved =
      activeStoreId && activeStoreId !== "all" ? activeStoreId : stores[0]?.id ?? "";
    setSimStoreId(resolved);
    if (resolved && resolved === activeStoreId) {
      setStoreCatalog(catalogItems);
    }
  }, [open, activeStoreId, stores, catalogItems]);

  useEffect(() => {
    if (!open || !simStoreId) {
      setLoadingCatalog(false);
      return;
    }
    if (simStoreId === activeStoreId && catalogItems.length > 0) {
      setStoreCatalog(catalogItems);
      setLoadingCatalog(false);
      return;
    }
    let cancelled = false;
    async function loadForStore() {
      setLoadingCatalog(true);
      try {
        const res = await fetch(`/api/v1/stores/${simStoreId}/items`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!res.ok || cancelled) return;
        const body = (await res.json().catch(() => ({}))) as { data?: StoreItemOpt[] };
        if (!cancelled) {
          setStoreCatalog(Array.isArray(body.data) ? body.data : []);
        }
      } finally {
        if (!cancelled) setLoadingCatalog(false);
      }
    }
    void loadForStore();
    return () => {
      cancelled = true;
    };
  }, [open, simStoreId, activeStoreId, catalogItems]);

  const runSimulation = useCallback(async () => {
    if (!simStoreId || !selectedItemId) {
      setResult(null);
      setSimError(null);
      return;
    }
    const qtyNum = Math.max(0.001, Number(qty || 1) || 1);
    setSimulating(true);
    setSimError(null);
    try {
      const res = await fetch("/api/v1/price-lists/simulate", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          store_id: simStoreId,
          store_item_id: selectedItemId,
          channel,
          qty: qtyNum,
          ...(customerId ? { customer_id: customerId } : {}),
          ...(overridePriceListId ? { price_list_id: overridePriceListId } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: SimulateResult;
        error?: { message?: string };
      };
      if (!res.ok) {
        const msg = body.error?.message || "Could not simulate effective price.";
        setSimError(msg);
        notify.error(msg);
        return;
      }
      setResult(body.data ?? null);
    } finally {
      setSimulating(false);
    }
  }, [simStoreId, selectedItemId, channel, qty, customerId, overridePriceListId]);

  useEffect(() => {
    if (!open || !simStoreId || !selectedItemId) return;
    const t = setTimeout(() => {
      void runSimulation();
    }, 180);
    return () => clearTimeout(t);
  }, [open, simStoreId, selectedItemId, channel, qty, customerId, overridePriceListId, runSimulation]);

  const qtyNumber = Math.max(0.001, Number(qty || 1) || 1);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Live Price Simulator"
      description="Test exactly which rate card, bulk quantity slab, and profit margin will apply for any SKU, channel, or B2B customer."
      icon={<Calculator size={18} />}
      tone="brand"
      size="lg"
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-ink-3">
            Precedence: B2B Customer Rate Card → Channel Rate Card → Base Store Price
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button
              size="sm"
              disabled={!selectedItemId || simulating}
              onClick={() => void runSimulation()}
            >
              {simulating ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Recalculate
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Input Controls */}
        <div className="grid gap-3 rounded-xl border border-line bg-bg/50 p-3.5 sm:grid-cols-12">
          {stores.length > 1 ? (
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-semibold text-ink">
                Store
                <select
                  value={simStoreId}
                  onChange={(e) => {
                    setSimStoreId(e.target.value);
                    setSelectedItemId("");
                    setResult(null);
                  }}
                  className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}

          <div className={stores.length > 1 ? "sm:col-span-8" : "sm:col-span-12"}>
            <span className="mb-1 block text-[11px] font-semibold text-ink">
              Product SKU {loadingCatalog ? "(loading...)" : ""}
            </span>
            <ProductCombobox
              id="sim-product"
              items={storeCatalog}
              value={selectedItemId}
              onChange={(it) => setSelectedItemId(it?.id ?? "")}
              placeholder="Pick a product to simulate..."
            />
          </div>

          <div className="sm:col-span-5">
            <span className="mb-1 block text-[11px] font-semibold text-ink">Sales Channel</span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setChannel("pos")}
                className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                  channel === "pos"
                    ? "border-accent bg-accent-soft text-accent ring-1 ring-accent/25"
                    : "border-line bg-surface text-ink-2 hover:text-ink"
                }`}
              >
                <Store size={13} />
                Counter POS
              </button>
              <button
                type="button"
                onClick={() => setChannel("online")}
                className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                  channel === "online"
                    ? "border-accent bg-accent-soft text-accent ring-1 ring-accent/25"
                    : "border-line bg-surface text-ink-2 hover:text-ink"
                }`}
              >
                <Globe size={13} />
                Online Store
              </button>
            </div>
          </div>

          <div className="sm:col-span-7">
            <span className="mb-1 block text-[11px] font-semibold text-ink">Quantity</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex h-9 items-center rounded-xl border border-line bg-surface">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  onClick={() => setQty(String(Math.max(1, Math.floor(qtyNumber) - 1)))}
                  className="grid h-full w-8 place-items-center text-ink-2 hover:text-ink"
                >
                  <Minus size={13} />
                </button>
                <input
                  type="number"
                  step="any"
                  min="0.001"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="num h-full w-16 border-x border-line bg-transparent px-2 text-center text-xs font-semibold text-ink outline-none"
                />
                <button
                  type="button"
                  aria-label="Increase quantity"
                  onClick={() => setQty(String(Math.floor(qtyNumber) + 1))}
                  className="grid h-full w-8 place-items-center text-ink-2 hover:text-ink"
                >
                  <Plus size={13} />
                </button>
              </div>
              {["1", "6", "12", "24", "50"].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setQty(q)}
                  className={`h-8 rounded-lg border px-2.5 text-[11px] font-semibold tabular-nums transition ${
                    qty === q
                      ? "border-accent bg-accent text-accent-ink"
                      : "border-line bg-surface text-ink-2 hover:border-accent/40 hover:text-ink"
                  }`}
                >
                  ×{q}
                </button>
              ))}
            </div>
          </div>

          <div className="sm:col-span-6">
            <label className="block text-[11px] font-semibold text-ink">
              Customer (Optional — tests B2B Rate Card)
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
              >
                <option value="">Walk-in / Guest Customer</option>
                {customers.map((c) => {
                  const plName = c.price_list_id
                    ? priceLists.find((p) => p.id === c.price_list_id)?.name
                    : null;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.phone_e164 ? ` (${c.phone_e164})` : ""}
                      {plName ? ` — ${plName}` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          <div className="sm:col-span-6">
            <label className="block text-[11px] font-semibold text-ink">
              Rate Card Override (Optional)
              <select
                value={overridePriceListId}
                onChange={(e) => setOverridePriceListId(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
              >
                <option value="">Auto-resolve by precedence (Recommended)</option>
                {priceLists.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name} ({getChannelMeta(pl.channel).shortLabel})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Live Price Output Card */}
        {!selectedItemId ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-bg/40 px-6 py-10 text-center">
            <Calculator size={24} className="mb-2 text-accent/70" />
            <p className="text-sm font-semibold text-ink">Select a product above to preview live pricing</p>
            <p className="mt-1 max-w-md text-xs text-ink-3">
              We&apos;ll resolve the exact effective unit rate, bulk quantity slab, customer B2B override, and estimated profit margin.
            </p>
          </div>
        ) : simulating && !result ? (
          <div className="flex items-center justify-center rounded-2xl border border-line bg-bg/40 py-12 text-xs text-ink-2">
            <Loader2 size={16} className="mr-2 animate-spin text-accent" />
            Resolving live price...
          </div>
        ) : simError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300">
            {simError}
          </div>
        ) : result ? (
          <div className="overflow-hidden rounded-2xl border border-accent/30 bg-surface shadow-xs">
            {/* Resolution Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-accent-soft/35 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    matchedOnLabel(result.matched_on).badgeClass
                  }`}
                >
                  {result.matched_on.toLowerCase().includes("customer") ? (
                    <Building2 size={11} />
                  ) : (
                    <Layers size={11} />
                  )}
                  {matchedOnLabel(result.matched_on).label}
                </span>
                <span className="text-xs font-semibold text-ink">
                  {result.resolved_price_list_name || "Base Store Catalog"}
                </span>
                {result.resolved_price_list_channel ? (
                  <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10.5px] font-medium text-ink-2">
                    {getChannelMeta(result.resolved_price_list_channel).shortLabel}
                  </span>
                ) : null}
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-ink-2">
                {simulating ? <Loader2 size={11} className="animate-spin text-accent" /> : null}
                Qty Slab: Min ≥ {result.min_qty}
              </span>
            </div>

            {/* Key Numbers */}
            <div className="grid gap-3 p-4 sm:grid-cols-4">
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[11px] font-medium text-ink-3">Final Unit Price</div>
                <div className="mt-1 text-xl font-semibold tabular-nums text-accent">
                  {formatInr(result.selling_price_paise)}
                </div>
                {result.mrp_paise > result.selling_price_paise ? (
                  <div className="mt-0.5 text-[11px] tabular-nums text-ink-3 line-through">
                    MRP {formatInr(result.mrp_paise)}
                  </div>
                ) : (
                  <div className="mt-0.5 text-[11px] tabular-nums text-ink-3">
                    MRP {formatInr(result.mrp_paise)}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[11px] font-medium text-ink-3">
                  Line Total (×{qtyNumber})
                </div>
                <div className="mt-1 text-xl font-semibold tabular-nums text-ink">
                  {formatInr(result.line_total_paise)}
                </div>
                <div className="mt-0.5 text-[11px] tabular-nums text-ink-3">
                  Base: {formatInr(Math.round(result.base_selling_price_paise * qtyNumber))}
                </div>
              </div>

              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[11px] font-medium text-ink-3">Diff vs Base</div>
                <div
                  className={`mt-1 flex items-center gap-1 text-lg font-semibold tabular-nums ${
                    result.savings_paise > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : result.savings_paise < 0
                        ? "text-violet-600 dark:text-violet-400"
                        : "text-ink-2"
                  }`}
                >
                  {result.savings_paise > 0 ? (
                    <TrendingDown size={15} />
                  ) : result.savings_paise < 0 ? (
                    <TrendingUp size={15} />
                  ) : null}
                  {formatSignedPct(result.delta_pct)}
                </div>
                <div className="mt-0.5 text-[11px] tabular-nums text-ink-3">
                  {result.savings_paise > 0
                    ? `Saves ${formatInr(result.savings_paise)}`
                    : result.savings_paise < 0
                      ? `+${formatInr(Math.abs(result.savings_paise))} markup`
                      : "Same as base price"}
                </div>
              </div>

              <div
                className={`rounded-xl border p-3 ${
                  result.below_cost
                    ? "border-rose-300 bg-rose-50/70 dark:border-rose-800/80 dark:bg-rose-950/45"
                    : "border-line bg-bg/50"
                }`}
              >
                <div className="text-[11px] font-medium text-ink-3">Est. Profit Margin</div>
                {result.below_cost ? (
                  <>
                    <div className="mt-1 flex items-center gap-1 text-base font-semibold text-rose-600 dark:text-rose-300">
                      <AlertTriangle size={15} />
                      Below Cost!
                    </div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-rose-600/90 dark:text-rose-300/90">
                      Cost {formatInr(result.cost_paise)}
                    </div>
                  </>
                ) : result.margin_pct != null ? (
                  <>
                    <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {result.margin_pct.toFixed(1)}%
                    </div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-ink-3">
                      Cost {formatInr(result.cost_paise)}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="mt-1 text-base font-semibold text-ink-3">—</div>
                    <div className="mt-0.5 text-[11px] text-ink-3">Cost price not set</div>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
