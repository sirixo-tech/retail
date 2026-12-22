"use client";

import { AlertTriangle, Check, Compass, GitBranch, Navigation, Route, Store, Warehouse } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge, notify } from "@selfx/ui";

type FulfillmentSourceMode = "stores" | "warehouses" | "smart_auto";
type SmartAutoPreference = "nearest_wins" | "warehouse_first";

interface WarehouseOption {
  id: string;
  name: string;
  code?: string;
  accepts_online_orders?: boolean;
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

/**
 * Online Order Fulfillment Routing panel.
 * 3-Mode Smart Auto Routing Picker:
 *  - stores: Retail Stores Only
 *  - warehouses: Warehouses Only
 *  - smart_auto: Smart Auto — Stores & Warehouses (with nearest_wins / warehouse_first preference)
 */
export function OperatingProfilePanel({
  registerSave,
  showTrackingLiveMap,
  onShowTrackingLiveMapLoaded,
}: {
  registerSave?: (save: () => Promise<boolean>) => void;
  showTrackingLiveMap?: boolean;
  onShowTrackingLiveMapLoaded?: (enabled: boolean) => void;
} = {}) {
  const [source, setSource] = useState<FulfillmentSourceMode>("stores");
  const [smartAutoPreference, setSmartAutoPreference] = useState<SmartAutoPreference>("nearest_wins");
  const [warehouseId, setWarehouseId] = useState<string>("");
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [allowSplitOrderCheckout, setAllowSplitOrderCheckout] = useState(false);
  const [internalShowTrackingLiveMap, setInternalShowTrackingLiveMap] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const saveRoutingRef = useRef<() => Promise<boolean>>(async () => true);
  const onShowTrackingLiveMapLoadedRef = useRef(onShowTrackingLiveMapLoaded);
  onShowTrackingLiveMapLoadedRef.current = onShowTrackingLiveMapLoaded;

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/tenant/operating-profile", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/v1/warehouses?online_only=1", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([profileRes, whRes]) => {
        const p = profileRes?.data ?? {};
        const rawSource = String(p.online_fulfillment_source ?? "stores").trim().toLowerCase();
        const rawPref = String(p.online_smart_auto_preference ?? "").trim().toLowerCase();

        if (rawSource === "warehouse_then_store" || rawSource === "dark_store_then_store") {
          setSource("smart_auto");
          setSmartAutoPreference("warehouse_first");
        } else if (rawSource === "smart_auto") {
          setSource("smart_auto");
          setSmartAutoPreference(
            rawPref === "warehouse_first" || rawPref === "prefer_warehouse_first"
              ? "warehouse_first"
              : "nearest_wins",
          );
        } else if (rawSource === "warehouses" || rawSource === "dark_stores") {
          setSource("warehouses");
          setSmartAutoPreference(
            rawPref === "warehouse_first" || rawPref === "prefer_warehouse_first"
              ? "warehouse_first"
              : "nearest_wins",
          );
        } else {
          setSource("stores");
          setSmartAutoPreference(
            rawPref === "warehouse_first" || rawPref === "prefer_warehouse_first"
              ? "warehouse_first"
              : "nearest_wins",
          );
        }

        setWarehouseId(String(p.default_fulfillment_warehouse_id ?? ""));
        setAllowSplitOrderCheckout(Boolean(p.allow_split_order_checkout));
        const loadedLiveMap = p.show_tracking_live_map !== false;
        setInternalShowTrackingLiveMap(loadedLiveMap);
        onShowTrackingLiveMapLoadedRef.current?.(loadedLiveMap);

        const rawList = whRes?.data?.warehouses ?? whRes?.data ?? [];
        if (Array.isArray(rawList)) {
          setWarehouses(rawList);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const onlineWarehouses = warehouses.filter((w) => w.accepts_online_orders !== false);
  const hasEligibleWarehouse = onlineWarehouses.length > 0;

  async function saveRouting(): Promise<boolean> {
    if (source === "warehouses" && !hasEligibleWarehouse) {
      notify.error(
        'Enable "Accept online orders" on at least one active warehouse before selecting Warehouses Only mode.',
      );
      return false;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/v1/tenant/operating-profile", {
        method: "PATCH",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          online_fulfillment_source: source,
          online_smart_auto_preference: smartAutoPreference,
          default_fulfillment_warehouse_id: source === "stores" ? null : warehouseId || null,
          online_traffic_eta_tiebreaker: true,
          allow_split_order_checkout: allowSplitOrderCheckout,
          show_tracking_live_map:
            typeof showTrackingLiveMap === "boolean"
              ? showTrackingLiveMap
              : internalShowTrackingLiveMap,
        }),
      });
      if (res.ok) {
        return true;
      }
      const body = await res.json().catch(() => ({}));
      notify.error(body?.error?.message ?? body?.message ?? "Could not save fulfillment routing.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  saveRoutingRef.current = saveRouting;

  useEffect(() => {
    if (!registerSave) return;
    registerSave(() => saveRoutingRef.current());
    return () => {
      registerSave(async () => true);
    };
  }, [registerSave]);

  const warehousesDisabled = !loading && !hasEligibleWarehouse;

  return (
    <section
      id="online-routing"
      className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
            <Route size={18} />
          </span>
          <div>
            <h3 className="text-[15.5px] font-semibold text-ink">
              Online Order Fulfillment Routing
            </h3>
            <p className="mt-0.5 text-[13px] text-muted">
              Control how incoming storefront orders are routed across your Retail Stores and online-enabled Warehouses using proximity, operating hours, stock, and capacity. Changes save with the main Save button below.
            </p>
          </div>
        </div>
        {saving ? (
          <span className="rounded-full border border-accent/30 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent">
            Saving...
          </span>
        ) : null}
      </div>

      {/* 3-Card Routing Mode Picker */}
      <div className="grid gap-3.5 lg:grid-cols-3" role="radiogroup" aria-label="Online Order Routing Mode">
        {/* Card 1: Retail Stores Only */}
        <div
          role="radio"
          aria-checked={source === "stores"}
          tabIndex={0}
          onClick={() => setSource("stores")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setSource("stores");
            }
          }}
          className={`flex cursor-pointer flex-col rounded-2xl border p-4 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
            source === "stores"
              ? "border-accent bg-accent-soft/40 ring-1 ring-accent/30"
              : "border-line bg-surface hover:border-accent/40 hover:bg-surface-muted/40"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`grid size-9 place-items-center rounded-xl transition ${
                source === "stores"
                  ? "bg-accent text-accent-ink shadow-2xs"
                  : "border border-line bg-bg text-muted"
              }`}
            >
              <Store size={16} />
            </span>
            <span
              className={`flex size-5 items-center justify-center rounded-full border transition ${
                source === "stores"
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-line bg-surface"
              }`}
            >
              {source === "stores" ? <Check size={12} strokeWidth={2.5} /> : null}
            </span>
          </div>
          <div className="mt-3 text-[13.5px] font-semibold text-ink">Retail Stores Only</div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
            Only Retail Stores (<code className="rounded bg-bg px-1 py-0.5 text-[11px] text-ink">Accepts Online Orders = ON</code>). If multiple stores exist, automatically picks the nearest open in-stock store.
          </p>
        </div>

        {/* Card 2: Warehouses Only */}
        <div
          role="radio"
          aria-checked={source === "warehouses"}
          aria-disabled={warehousesDisabled}
          tabIndex={warehousesDisabled ? -1 : 0}
          onClick={() => {
            if (!warehousesDisabled) setSource("warehouses");
          }}
          onKeyDown={(e) => {
            if (!warehousesDisabled && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              setSource("warehouses");
            }
          }}
          className={`flex flex-col rounded-2xl border p-4 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
            warehousesDisabled
              ? "cursor-not-allowed border-line bg-bg/60 opacity-60"
              : source === "warehouses"
                ? "cursor-pointer border-accent bg-accent-soft/40 ring-1 ring-accent/30"
                : "cursor-pointer border-line bg-surface hover:border-accent/40 hover:bg-surface-muted/40"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`grid size-9 place-items-center rounded-xl transition ${
                source === "warehouses"
                  ? "bg-accent text-accent-ink shadow-2xs"
                  : "border border-line bg-bg text-muted"
              }`}
            >
              <Warehouse size={16} />
            </span>
            <span
              className={`flex size-5 items-center justify-center rounded-full border transition ${
                source === "warehouses"
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-line bg-surface"
              }`}
            >
              {source === "warehouses" ? <Check size={12} strokeWidth={2.5} /> : null}
            </span>
          </div>
          <div className="mt-3 text-[13.5px] font-semibold text-ink">Warehouses Only</div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
            Only Warehouses (<code className="rounded bg-bg px-1 py-0.5 text-[11px] text-ink">Accepts Online Orders = ON</code>). If multiple warehouses exist, automatically picks the nearest open in-stock warehouse.
          </p>
        </div>

        {/* Card 3: Smart Auto — Stores & Warehouses (Recommended) */}
        <div
          role="radio"
          aria-checked={source === "smart_auto"}
          tabIndex={0}
          onClick={() => setSource("smart_auto")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setSource("smart_auto");
            }
          }}
          className={`flex cursor-pointer flex-col rounded-2xl border p-4 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
            source === "smart_auto"
              ? "border-accent bg-accent-soft/40 ring-1 ring-accent/30"
              : "border-line bg-surface hover:border-accent/40 hover:bg-surface-muted/40"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`grid size-9 place-items-center rounded-xl transition ${
                  source === "smart_auto"
                    ? "bg-accent text-accent-ink shadow-2xs"
                    : "border border-line bg-bg text-muted"
                }`}
              >
                <Compass size={16} />
              </span>
              <span className="inline-flex items-center rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                Recommended
              </span>
            </div>
            <span
              className={`flex size-5 items-center justify-center rounded-full border transition ${
                source === "smart_auto"
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-line bg-surface"
              }`}
            >
              {source === "smart_auto" ? <Check size={12} strokeWidth={2.5} /> : null}
            </span>
          </div>

          <div className="mt-3 text-[13.5px] font-semibold text-ink">
            Smart Auto — Stores &amp; Warehouses
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
            Combines all eligible Stores &amp; Warehouses (<code className="rounded bg-bg px-1 py-0.5 text-[11px] text-ink">Accepts Online Orders = ON</code>) and automatically picks the fastest nearest location, skipping storage-only warehouses (<code className="rounded bg-bg px-1 py-0.5 text-[11px] text-ink">OFF</code>).
          </p>
        </div>
      </div>

      {source === "smart_auto" && onlineWarehouses.length > 0 && (
        <div className="rounded-2xl border border-line bg-bg/40">
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                <Warehouse size={16} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13.5px] font-semibold text-ink">
                    Prefer Dark Stores / Warehouses before Retail Stores
                  </span>
                  <Badge tone="neutral">Optional</Badge>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-3">
                  Optional — routes online orders to your Dark Store / Warehouse first even if a Retail Store is slightly closer, falling back to Retail Stores only when closed or out of stock. Leave OFF for fastest nearest-location delivery.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={smartAutoPreference === "warehouse_first"}
              aria-label="Prefer Dark Stores / Warehouses before Retail Stores"
              disabled={loading}
              onClick={() =>
                setSmartAutoPreference((prev) =>
                  prev === "warehouse_first" ? "nearest_wins" : "warehouse_first",
                )
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-40 ${
                smartAutoPreference === "warehouse_first" ? "bg-accent" : "bg-line"
              }`}
            >
              <span
                className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
                  smartAutoPreference === "warehouse_first" ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {!loading && !hasEligibleWarehouse && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            No warehouse currently has &ldquo;Accept online orders&rdquo; enabled. Enable it on a warehouse to unlock Warehouses Only mode or include warehouses in Smart Auto.
          </span>
          <Link href="/warehouse" className="font-semibold underline hover:opacity-80">
            Manage Warehouses →
          </Link>
        </div>
      )}

      {(source === "warehouses" || source === "smart_auto") && hasEligibleWarehouse && (
        <div className="max-w-md">
          <label className="block text-[13px] font-semibold text-ink">
            Default Fulfillment Warehouse{" "}
            <span className="font-normal text-muted">(Tie-break / fallback)</span>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-accent"
            >
              <option value="">Auto-select by proximity, stock &amp; priority</option>
              {onlineWarehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.name} {wh.code ? `(${wh.code})` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* Automatic Google Maps Road-Traffic ETA info callout */}
      <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[12.5px] text-ink-3">
        <Navigation size={14} className="shrink-0 text-accent" />
        <span>
          Live Google Maps road-traffic ETA tie-breaking runs automatically whenever multiple fulfillment locations are equidistant.
        </span>
      </div>

      {/* Multi-Node Split-Order Checkout */}
      <div className="rounded-2xl border border-line bg-bg/40">
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
              <GitBranch size={16} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13.5px] font-semibold text-ink">
                  Allow Multi-Node Split-Order Checkout
                </span>
                <Badge tone="neutral">Up to 2 Locations</Badge>
              </div>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-3">
                When no single store or warehouse holds every item in a customer&apos;s cart, split fulfillment across up to 2 eligible locations under one parent order with per-leg stock reservation and packing slips.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={allowSplitOrderCheckout}
            aria-label="Allow Multi-Node Split-Order Checkout"
            disabled={loading}
            onClick={() => setAllowSplitOrderCheckout((v) => !v)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-40 ${
              allowSplitOrderCheckout ? "bg-accent" : "bg-line"
            }`}
          >
            <span
              className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
                allowSplitOrderCheckout ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>
      </div>
    </section>
  );
}

/** Legacy named export retained as no-op for compatibility. */
export function OrderEventsTable() {
  return null;
}
