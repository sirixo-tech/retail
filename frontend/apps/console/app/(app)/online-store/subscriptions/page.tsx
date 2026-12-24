"use client";

import {
  DatePicker,
  ErrorStateBanner,
  Modal,
  notify,
  PageHeader,
  StatusBadge,
  StatusStrip,
} from "@selfx/ui";
import {
  AlertTriangle,
  ArrowRight,
  BellOff,
  CalendarClock,
  CheckCircle2,
  Clock,
  Milk,
  Package,
  RefreshCw,
  Search,
  Sun,
  Truck,
  Users,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

interface MorningForecastSku {
  store_item_id: string;
  store_id: string;
  sku: string;
  name: string;
  total_qty_needed: number;
  subscription_count: number;
  on_hand_qty: number;
  shortfall_qty: number;
}

interface MorningForecastPayload {
  date: string;
  due_subscriptions_count: number;
  unique_customers_count: number;
  low_wallet_count?: number;
  skus: MorningForecastSku[];
}

interface SubscriptionRow {
  id: string;
  store_id: string;
  store_name: string | null;
  customer_id: string;
  customer_name: string | null;
  customer_phone: string | null;
  store_item_id: string;
  item_sku: string | null;
  item_name: string | null;
  qty: number;
  frequency: string;
  custom_days: number[] | null;
  delivery_slot: string;
  no_ring_doorstep_drop: boolean;
  status: string;
  start_date: string | null;
  end_date: string | null;
  paused_from: string | null;
  paused_until: string | null;
  next_delivery_date: string | null;
  unit_price_snapshot_paise: number | null;
  discount_bps: number;
  wallet_balance_paise?: number | null;
  created_at: string;
}

interface StoreOption {
  id: string;
  name: string;
}

interface VehicleOption {
  id: string;
  code: string;
  name: string;
  status: string;
  home_store_id?: string | null;
  assigned_driver_id?: string | null;
  assigned_driver_name?: string | null;
}

interface DispatchMorningRunResult {
  trip: {
    id: string;
    trip_number: string;
    trip_kind: string;
    status: string;
    vehicle_id: string;
    stops_count: number;
  };
  generation_summary?: {
    date: string;
    orders_created: number;
    subscriptions_fulfilled: number;
    insufficient_wallet: number;
    skipped: number;
  } | null;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function getTomorrowIsoDate(): string {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function formatInr(paise: number): string {
  const rs = (paise || 0) / 100;
  return `₹${rs.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatFrequency(freq: string, customDays?: number[] | null): string {
  switch (freq) {
    case "daily":
      return "Daily";
    case "alternate_days":
      return "Alternate Days";
    case "weekdays":
      return "Mon–Fri (Weekdays)";
    case "weekends":
      return "Sat–Sun (Weekends)";
    case "weekly":
      return "Weekly";
    case "custom_days":
      return Array.isArray(customDays) && customDays.length > 0
        ? customDays.map((d) => DAY_NAMES[d] ?? String(d)).join(", ")
        : "Custom Days";
    default:
      return freq.replace(/_/g, " ");
  }
}

async function apiJson<T>(
  url: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const { method = "GET", body } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    const xsrf = getCsrfToken();
    if (xsrf) headers["X-XSRF-TOKEN"] = xsrf;
  }
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.href = "/login";
    throw new Error("Session expired.");
  }
  const parsed = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string };
    message?: string;
    errors?: Record<string, string[]>;
  } | null;
  if (!res.ok) {
    const firstErr = parsed?.errors
      ? Object.values(parsed.errors).flat().find(Boolean)
      : null;
    throw new Error(firstErr || parsed?.error?.message || parsed?.message || `HTTP ${res.status}`);
  }
  return (parsed && "data" in parsed ? parsed.data : parsed) as T;
}

export default function OnlineStoreSubscriptionsPage() {
  const [forecastDate, setForecastDate] = useState<string>(getTomorrowIsoDate);
  const [storeFilter, setStoreFilter] = useState<string>("");
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [vehicles, setVehicles] = useState<VehicleOption[]>([]);

  const [forecast, setForecast] = useState<MorningForecastPayload | null>(null);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Table Filters
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  // Dispatch Morning Run Modal
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchStoreId, setDispatchStoreId] = useState("");
  const [dispatchVehicleId, setDispatchVehicleId] = useState("");
  const [generateMissing, setGenerateMissing] = useState(true);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [dispatchResult, setDispatchResult] = useState<DispatchMorningRunResult | null>(null);

  // Load stores & fleet vehicles once
  useEffect(() => {
    let active = true;
    void Promise.all([
      apiJson<{ stores?: StoreOption[] } | StoreOption[]>("/api/v1/stores").catch(() => []),
      apiJson<VehicleOption[]>("/api/v1/fleet/vehicles").catch(() => []),
    ]).then(([stRes, vehRes]) => {
      if (!active) return;
      const stList = Array.isArray(stRes)
        ? stRes
        : Array.isArray(stRes?.stores)
          ? stRes.stores
          : [];
      setStores(stList);
      if (stList[0]?.id) {
        setDispatchStoreId((prev) => prev || stList[0]!.id);
      }
      const vehList = Array.isArray(vehRes) ? vehRes : [];
      setVehicles(vehList);
      if (vehList[0]?.id) {
        setDispatchVehicleId((prev) => prev || vehList[0]!.id);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const forecastParams = new URLSearchParams();
      if (forecastDate) forecastParams.set("date", forecastDate);
      if (storeFilter) forecastParams.set("store_id", storeFilter);

      const subParams = new URLSearchParams();
      if (storeFilter) subParams.set("store_id", storeFilter);

      const [fcRes, subsRes] = await Promise.all([
        apiJson<MorningForecastPayload>(
          `/api/v1/subscriptions/morning-forecast?${forecastParams.toString()}`,
        ),
        apiJson<SubscriptionRow[]>(`/api/v1/subscriptions?${subParams.toString()}`),
      ]);

      setForecast(fcRes);
      setSubscriptions(Array.isArray(subsRes) ? subsRes : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load subscriptions & morning forecast.");
    } finally {
      setLoading(false);
    }
  }, [forecastDate, storeFilter]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  function openDispatchModal() {
    setDispatchError(null);
    setDispatchResult(null);
    if (storeFilter) {
      setDispatchStoreId(storeFilter);
    } else if (!dispatchStoreId && stores[0]?.id) {
      setDispatchStoreId(stores[0].id);
    }
    if (!dispatchVehicleId && vehicles[0]?.id) {
      setDispatchVehicleId(vehicles[0].id);
    }
    setDispatchOpen(true);
  }

  async function handleDispatchMorningRun(e: FormEvent) {
    e.preventDefault();
    if (!dispatchStoreId) {
      setDispatchError("Select a store branch for the morning run.");
      return;
    }
    if (!dispatchVehicleId) {
      setDispatchError("Select a Fleet vehicle to assign the morning delivery stops.");
      return;
    }
    setDispatching(true);
    setDispatchError(null);
    try {
      const res = await apiJson<DispatchMorningRunResult>(
        "/api/v1/subscriptions/dispatch-morning-run",
        {
          method: "POST",
          body: {
            date: forecastDate || getTomorrowIsoDate(),
            store_id: dispatchStoreId,
            vehicle_id: dispatchVehicleId,
            generate_missing_orders: generateMissing,
          },
        },
      );
      setDispatchResult(res);
      notify.success(`Dispatched Morning Run ${res.trip.trip_number} (${res.trip.stops_count} drops)!`);
      await fetchData();
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : "Failed to dispatch morning run trip.");
    } finally {
      setDispatching(false);
    }
  }

  const isLowWalletSub = useCallback((sub: SubscriptionRow): boolean => {
    if (sub.status === "low_wallet" || sub.status === "insufficient_wallet") return true;
    if (typeof sub.wallet_balance_paise === "number" && sub.unit_price_snapshot_paise) {
      const disc = Math.max(0, Math.min(9000, sub.discount_bps || 0));
      const unitAfterDisc = Math.round((sub.unit_price_snapshot_paise * (10000 - disc)) / 10000);
      const dropCost = Math.round(unitAfterDisc * (sub.qty || 1));
      return sub.wallet_balance_paise < dropCost;
    }
    return false;
  }, []);

  const counts = useMemo(() => {
    const active = subscriptions.filter((s) => s.status === "active").length;
    const paused = subscriptions.filter((s) => s.status === "paused").length;
    const lowWallet = subscriptions.filter(isLowWalletSub).length;
    const cancelled = subscriptions.filter((s) => s.status === "cancelled").length;
    return { all: subscriptions.length, active, paused, lowWallet, cancelled };
  }, [subscriptions, isLowWalletSub]);

  const filteredSubs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subscriptions.filter((s) => {
      if (statusFilter === "active" && s.status !== "active") return false;
      if (statusFilter === "paused" && s.status !== "paused") return false;
      if (statusFilter === "cancelled" && s.status !== "cancelled") return false;
      if (statusFilter === "low_wallet" && !isLowWalletSub(s)) return false;
      if (!q) return true;
      return (
        (s.customer_name ?? "").toLowerCase().includes(q) ||
        (s.customer_phone ?? "").toLowerCase().includes(q) ||
        (s.item_name ?? "").toLowerCase().includes(q) ||
        (s.item_sku ?? "").toLowerCase().includes(q) ||
        (s.store_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [subscriptions, statusFilter, search, isLowWalletSub]);

  const skuShortfallCount = useMemo(
    () => (forecast?.skus ?? []).filter((s) => s.shortfall_qty > 0).length,
    [forecast],
  );
  const lowWalletWarningCount = forecast?.low_wallet_count ?? counts.lowWallet;

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Milk className="size-5" />}
        title="Daily Essentials & Milk Subscriptions"
        description="Forecast exact morning SKU quantities before 5 AM, monitor prepaid subscriber wallets, and dispatch No-Ring doorstep delivery runs to Fleet."
        chips={[
          { label: `${counts.active} active subscribers`, tone: "success" },
          { label: `${counts.paused} paused`, tone: "warn" },
          {
            label: `${lowWalletWarningCount} low wallet`,
            tone: lowWalletWarningCount > 0 ? "danger" : "neutral",
          },
        ]}
        actions={
          <>
            {stores.length > 1 ? (
              <select
                value={storeFilter}
                onChange={(e) => setStoreFilter(e.target.value)}
                className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-accent"
              >
                <option value="">All Branches</option>
                {stores.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            ) : null}

            <div className="w-40">
              <DatePicker
                value={forecastDate}
                onChange={(v) => setForecastDate(v || getTomorrowIsoDate())}
                placeholder="Run date"
                triggerClassName="h-9 w-full rounded-xl border-line text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() => void fetchData()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              <RefreshCw className={`size-3.5 text-muted ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load subscription data"
          message={error}
          onRetry={() => void fetchData()}
          retrying={loading}
        />
      ) : null}

      {/* TOMORROW'S MORNING RUN FORECAST HERO PANEL */}
      <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
        <div className="bg-gradient-to-r from-indigo-600 via-violet-600 to-sky-600 px-5 py-5 text-white">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white">
                <Sun className="size-3.5 text-amber-300" />
                Tomorrow&apos;s Morning Run Forecast · Before 5:00 AM
              </div>
              <h2 className="text-lg font-bold tracking-tight">
                Procurement &amp; Dispatch Readiness for {forecast?.date || forecastDate}
              </h2>
              <p className="max-w-2xl text-xs text-white/85">
                Exact SKU totals computed from active subscriptions minus customer skip dates. Dispatch directly into Fleet as a No-Ring Doorstep Drop trip.
              </p>
            </div>

            <button
              type="button"
              onClick={openDispatchModal}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-2xl bg-white px-5 text-xs font-bold text-indigo-700 shadow-md transition hover:bg-indigo-50 cursor-pointer"
            >
              <Truck className="size-4" />
              <span>Dispatch Morning Run Trip</span>
              <ArrowRight className="size-3.5" />
            </button>
          </div>

          {/* 4 Hero Metrics */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2.5 backdrop-blur-xs">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-white/80">
                <CalendarClock className="size-3.5" />
                Due Subscriptions
              </p>
              <p className="num mt-1 text-2xl font-extrabold">
                {forecast?.due_subscriptions_count ?? 0}
              </p>
            </div>

            <div className="rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2.5 backdrop-blur-xs">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-white/80">
                <Users className="size-3.5" />
                Morning Orders / Drops
              </p>
              <p className="num mt-1 text-2xl font-extrabold">
                {forecast?.unique_customers_count ?? 0}
              </p>
            </div>

            <div className="rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2.5 backdrop-blur-xs">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-white/80">
                <Package className="size-3.5" />
                SKUs Needed (5 AM)
              </p>
              <p className="num mt-1 text-2xl font-extrabold">
                {forecast?.skus?.length ?? 0}
                {skuShortfallCount > 0 ? (
                  <span className="ml-2 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold">
                    {skuShortfallCount} short
                  </span>
                ) : null}
              </p>
            </div>

            <div className="rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2.5 backdrop-blur-xs">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-white/80">
                <Wallet className="size-3.5" />
                Low-Wallet Warnings
              </p>
              <p className="num mt-1 flex items-center gap-2 text-2xl font-extrabold">
                <span>{lowWalletWarningCount}</span>
                {lowWalletWarningCount > 0 ? (
                  <AlertTriangle className="size-4 text-amber-300" />
                ) : (
                  <CheckCircle2 className="size-4 text-emerald-300" />
                )}
              </p>
            </div>
          </div>
        </div>

        {/* Exact SKU Procurement Table */}
        <div className="p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
              Exact SKU Totals Needed Before 5:00 AM
            </h3>
            <span className="text-[11px] text-muted">
              Compared live against current branch on-hand stock
            </span>
          </div>

          {loading && !forecast ? (
            <div className="h-24 animate-pulse rounded-xl bg-surface-muted" />
          ) : (forecast?.skus ?? []).length === 0 ? (
            <div className="flex items-center justify-center rounded-2xl border border-dashed border-line bg-surface-muted/30 px-4 py-8 text-center">
              <p className="text-xs text-muted">
                No subscription deliveries scheduled for <strong>{forecast?.date || forecastDate}</strong>.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-line">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-4 py-2.5">SKU / Product</th>
                    <th className="px-4 py-2.5 text-right">Active Drops</th>
                    <th className="px-4 py-2.5 text-right">Qty Needed (5 AM)</th>
                    <th className="px-4 py-2.5 text-right">On-Hand Stock</th>
                    <th className="px-4 py-2.5 text-right">Readiness</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(forecast?.skus ?? []).map((sku) => {
                    const isShort = sku.shortfall_qty > 0;
                    return (
                      <tr key={sku.store_item_id} className="hover:bg-surface-muted/30">
                        <td className="px-4 py-3">
                          <p className="font-bold text-ink">{sku.name}</p>
                          <p className="font-mono text-[11px] text-muted">{sku.sku || sku.store_item_id.slice(0, 8)}</p>
                        </td>
                        <td className="num px-4 py-3 text-right font-semibold text-muted">
                          {sku.subscription_count}
                        </td>
                        <td className="num px-4 py-3 text-right text-sm font-extrabold text-accent">
                          {sku.total_qty_needed}
                        </td>
                        <td className="num px-4 py-3 text-right font-semibold text-ink">
                          {sku.on_hand_qty}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isShort ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300">
                              <AlertTriangle className="size-3" />
                              Short by {sku.shortfall_qty}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                              <CheckCircle2 className="size-3" />
                              Stock Ready
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* ACTIVE / PAUSED / LOW-WALLET SUBSCRIBERS TABLE */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <StatusStrip status={counts.active > 0 ? "active" : "draft"} />

        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer, phone, milk/essentials SKU..."
              className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-xs text-ink outline-none focus:border-accent"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
            {(
              [
                ["all", `All (${counts.all})`],
                ["active", `Active (${counts.active})`],
                ["paused", `Paused (${counts.paused})`],
                ["low_wallet", `Low Wallet (${counts.lowWallet})`],
                ["cancelled", `Cancelled (${counts.cancelled})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                  statusFilter === key
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading && subscriptions.length === 0 ? (
          <div className="space-y-2 p-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : filteredSubs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-muted">
              <Milk className="size-5" />
            </div>
            <p className="mt-3 text-sm font-bold text-ink">No subscribers match this filter</p>
            <p className="mt-1 max-w-md text-xs text-muted">
              Enable &ldquo;Subscribable&rdquo; on milk, curd, bread, eggs, or daily essentials products so shoppers can subscribe from your storefront.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-4 py-3">Product &amp; Qty</th>
                  <th className="px-4 py-3">Frequency &amp; Next Drop</th>
                  <th className="px-4 py-3">Morning Slot &amp; Drop</th>
                  <th className="px-4 py-3">Wallet / Billing</th>
                  <th className="px-5 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {filteredSubs.map((sub) => {
                  const lowWallet = isLowWalletSub(sub);
                  const unitPaise = sub.unit_price_snapshot_paise ?? 0;
                  const discPct = sub.discount_bps ? Math.round(sub.discount_bps / 100) : 0;
                  return (
                    <tr key={sub.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-5 py-3.5">
                        <p className="font-bold text-ink">{sub.customer_name || "Subscriber"}</p>
                        <p className="text-[11px] text-muted">
                          {sub.customer_phone || "—"}
                          {sub.store_name ? ` · ${sub.store_name}` : ""}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center rounded-lg bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-bold text-accent">
                            {sub.qty}×
                          </span>
                          <div>
                            <p className="font-semibold text-ink">
                              {sub.item_name || sub.item_sku || "Subscribed Item"}
                            </p>
                            <p className="text-[11px] text-muted">
                              {sub.item_sku ? `${sub.item_sku} · ` : ""}
                              {unitPaise > 0 ? formatInr(unitPaise) : "Live price"}
                              {discPct > 0 ? ` (${discPct}% sub off)` : ""}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-ink">
                          {formatFrequency(sub.frequency, sub.custom_days)}
                        </p>
                        <p className="text-[11px] text-muted">
                          {sub.status === "paused" && sub.paused_until
                            ? `Paused until ${sub.paused_until}`
                            : sub.next_delivery_date
                              ? `Next: ${sub.next_delivery_date}`
                              : "Schedule active"}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted/60 px-2 py-0.5 text-[11px] font-semibold text-ink">
                            <Clock className="size-3 text-muted" />
                            {sub.delivery_slot || "06:00-08:00"}
                          </span>
                          {sub.no_ring_doorstep_drop ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300">
                              <BellOff className="size-3" />
                              No-Ring Drop
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        {typeof sub.wallet_balance_paise === "number" ? (
                          <div className="flex items-center gap-1.5">
                            <Wallet
                              className={`size-3.5 ${lowWallet ? "text-rose-500" : "text-emerald-600"}`}
                            />
                            <span
                              className={`num font-bold ${
                                lowWallet ? "text-rose-600 dark:text-rose-400" : "text-ink"
                              }`}
                            >
                              {formatInr(sub.wallet_balance_paise)}
                            </span>
                          </div>
                        ) : lowWallet ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/45 dark:text-rose-300">
                            <AlertTriangle className="size-3" />
                            Low Wallet
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
                            <Wallet className="size-3.5 text-emerald-600" />
                            Prepaid Wallet Auto-Debit
                          </span>
                        )}
                      </td>

                      <td className="px-5 py-3.5 text-right">
                        <StatusBadge
                          status={
                            sub.status === "active"
                              ? "active"
                              : sub.status === "paused"
                                ? "pending"
                                : sub.status === "cancelled"
                                  ? "cancelled"
                                  : "critical"
                          }
                          label={sub.status.replace(/_/g, " ")}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* DISPATCH MORNING RUN TRIP GRADIENT MODAL */}
      <Modal
        open={dispatchOpen}
        onClose={() => setDispatchOpen(false)}
        size="md"
        tone="success"
        icon={<Truck className="size-5" />}
        eyebrow="Fleet Morning Essentials Run"
        title="Dispatch Morning Run Trip"
        description={`Generate due subscription orders for ${forecastDate} and bundle all No-Ring Doorstep Drops into a Fleet morning trip.`}
        footer={
          dispatchResult ? (
            <div className="flex w-full items-center justify-between gap-2">
              <Link
                href="/fleet?tab=trips"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95"
              >
                <Truck className="size-3.5" />
                Open in Fleet Trips
                <ArrowRight className="size-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => setDispatchOpen(false)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Done
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setDispatchOpen(false)}
                disabled={dispatching}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="dispatch-morning-run-form"
                disabled={dispatching}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <Truck className="size-3.5" />
                {dispatching ? "Dispatching..." : "Create Fleet Morning Run"}
              </button>
            </>
          )
        }
      >
        {dispatchResult ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/35">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="size-5" />
                <h3 className="text-sm font-bold">Morning Run Dispatched!</h3>
              </div>
              <p className="mt-1.5 text-xs text-ink">
                Fleet Trip{" "}
                <span className="rounded-md bg-surface px-2 py-0.5 font-mono font-bold text-accent">
                  {dispatchResult.trip.trip_number}
                </span>{" "}
                created with <strong>{dispatchResult.trip.stops_count}</strong> doorstep drop stops.
              </p>
              {dispatchResult.generation_summary ? (
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-surface p-2">
                    <p className="text-[10.5px] text-muted">Orders Created</p>
                    <p className="num text-sm font-bold text-emerald-600">
                      {dispatchResult.generation_summary.orders_created}
                    </p>
                  </div>
                  <div className="rounded-xl bg-surface p-2">
                    <p className="text-[10.5px] text-muted">Low Wallet</p>
                    <p className="num text-sm font-bold text-amber-600">
                      {dispatchResult.generation_summary.insufficient_wallet}
                    </p>
                  </div>
                  <div className="rounded-xl bg-surface p-2">
                    <p className="text-[10.5px] text-muted">Skipped</p>
                    <p className="num text-sm font-bold text-muted">
                      {dispatchResult.generation_summary.skipped}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <form
            id="dispatch-morning-run-form"
            onSubmit={(e) => void handleDispatchMorningRun(e)}
            className="space-y-4"
          >
            {dispatchError ? (
              <ErrorStateBanner title="Could not dispatch morning run" message={dispatchError} />
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Run Date</label>
                <DatePicker
                  value={forecastDate}
                  onChange={(v) => setForecastDate(v || getTomorrowIsoDate())}
                  triggerClassName="h-9.5 w-full rounded-xl border-line text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Origin Store Branch <span className="text-rose-500">*</span>
                </label>
                <select
                  required
                  value={dispatchStoreId}
                  onChange={(e) => setDispatchStoreId(e.target.value)}
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="">Select branch...</option>
                  {stores.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">
                Assign Fleet Vehicle <span className="text-rose-500">*</span>
              </label>
              <select
                required
                value={dispatchVehicleId}
                onChange={(e) => setDispatchVehicleId(e.target.value)}
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                <option value="">Select fleet vehicle...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.code} · {v.name}
                    {v.assigned_driver_name ? ` (${v.assigned_driver_name})` : ""}
                  </option>
                ))}
              </select>
              {vehicles.length === 0 ? (
                <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                  No fleet vehicles found. Add a vehicle in{" "}
                  <Link href="/fleet" className="underline">
                    Fleet Dispatch
                  </Link>{" "}
                  first.
                </p>
              ) : null}
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-muted/35 p-3">
              <input
                type="checkbox"
                checked={generateMissing}
                onChange={(e) => setGenerateMissing(e.target.checked)}
                className="mt-0.5 size-4 rounded accent-accent"
              />
              <div>
                <p className="text-xs font-semibold text-ink">
                  Auto-generate missing morning orders &amp; debit prepaid wallets
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Automatically runs the scheduler for {forecastDate} before grouping stops into the Fleet trip.
                </p>
              </div>
            </label>
          </form>
        )}
      </Modal>
    </div>
  );
}
