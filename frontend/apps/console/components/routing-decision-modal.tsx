"use client";

import { Button, Modal, notify } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  History,
  Info,
  MapPin,
  Navigation,
  RefreshCw,
  Route,
  Search,
  Store,
  Warehouse,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

// ============================================================================
// Types
// ============================================================================

export type RoutingCandidate = {
  store_id?: string | null;
  id?: string | null;
  name?: string | null;
  store_name?: string | null;
  code?: string | null;
  location_role?: string | null;
  type?: string | null;
  warehouse_type?: string | null;
  distance_km?: number | string | null;
  distance_source?: string | null;
  active_orders?: number | null;
  active_orders_count?: number | null;
  open_orders?: number | null;
  open_orders_count?: number | null;
  load?: number | null;
  max_concurrent_orders?: number | null;
  capacity?: number | null;
  priority?: number | null;
  online_routing_priority?: number | null;
  service_radius_km?: number | null;
  outcome?: string | null;
  status?: string | null;
  decision?: string | null;
  skip_reason?: string | null;
  reason?: string | null;
  rejection_reason?: string | null;
  missing_items?: string[] | null;
  selected?: boolean;
  is_selected?: boolean;
  eligible?: boolean;
  has_stock?: boolean;
  is_open?: boolean;
  in_radius?: boolean;
  within_capacity?: boolean;
  [key: string]: unknown;
};

export type RoutingManualReassignment = {
  from_store_id?: string | null;
  from_store_name?: string | null;
  to_store_id?: string | null;
  to_store_name?: string | null;
  reason?: string | null;
  by_user_id?: string | null;
  by_user_name?: string | null;
  reassigned_by?: string | null;
  actor_name?: string | null;
  at?: string | null;
  reassigned_at?: string | null;
  created_at?: string | null;
  [key: string]: unknown;
};

export type RoutingDecisionLog = {
  mode?: string | null;
  online_fulfillment_source?: string | null;
  source?: string | null;
  preference?: string | null;
  smart_auto_preference?: string | null;
  online_smart_auto_preference?: string | null;
  selected_store_id?: string | null;
  selected_store_name?: string | null;
  selected_location_role?: string | null;
  selected_distance_km?: number | string | null;
  winner_id?: string | null;
  winner_name?: string | null;
  winner_role?: string | null;
  winner_distance_km?: number | string | null;
  winning_store_id?: string | null;
  winning_store_name?: string | null;
  distance_km?: number | string | null;
  is_scheduled?: boolean | null;
  customer_pincode?: string | null;
  customer_lat?: number | string | null;
  customer_lng?: number | string | null;
  customer?: {
    pincode?: string | null;
    lat?: number | string | null;
    lng?: number | string | null;
    latitude?: number | string | null;
    longitude?: number | string | null;
  } | null;
  decided_at?: string | null;
  evaluated_at?: string | null;
  reason?: string | null;
  fallback_used?: boolean;
  candidates?: RoutingCandidate[] | null;
  evaluated?: RoutingCandidate[] | null;
  evaluated_candidates?: RoutingCandidate[] | null;
  manual_reassignments?: RoutingManualReassignment[] | null;
  [key: string]: unknown;
};

export type RoutingOrderTarget = {
  id: string;
  number: string;
  status?: string | null;
  channel?: string | null;
  store_id?: string | null;
  store_name?: string | null;
  allocated_store_id?: string | null;
  allocated_store_name?: string | null;
  customer_name?: string | null;
  pincode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  routing_decision_log?: RoutingDecisionLog | string | null;
  store?: {
    name?: string | null;
  } | null;
};

type LocationOption = {
  id: string;
  name: string;
  code?: string | null;
  city?: string | null;
  pincode?: string | null;
  status?: string | null;
  location_role?: string | null;
  warehouse_type?: string | null;
  accepts_online_orders?: boolean | null;
  open_orders_count?: number | null;
  max_concurrent_orders?: number | null;
  service_radius_km?: number | null;
  delivery_radius_km?: number | null;
  online_routing_priority?: number | null;
};

const REASSIGN_REASON_PRESETS = [
  "Out of stock on shelf",
  "Printer offline",
  "Closer rider available",
  "High order load",
];

// ============================================================================
// Helpers
// ============================================================================

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function parseRoutingDecisionLog(raw: unknown): RoutingDecisionLog | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as RoutingDecisionLog;
      }
      return null;
    } catch {
      return null;
    }
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as RoutingDecisionLog;
  }
  return null;
}

export function formatDistanceKm(value: number | string | null | undefined): string | null {
  const num = toFiniteNumber(value);
  if (num === null || num < 0) return null;
  if (num < 0.1) return "0.1 km";
  if (num >= 100) return `${Math.round(num)} km`;
  return `${num.toFixed(1)} km`;
}

export function normalizeRoutingMode(raw?: string | null): "stores" | "warehouses" | "smart_auto" | null {
  const val = (raw || "").trim().toLowerCase();
  if (!val) return null;
  if (val === "warehouses" || val === "dark_stores" || val === "warehouse") return "warehouses";
  if (val === "smart_auto" || val === "warehouse_then_store" || val === "dark_store_then_store") return "smart_auto";
  if (val === "stores" || val === "store") return "stores";
  return null;
}

export function formatRoutingModeLabel(raw?: string | null): string {
  const norm = normalizeRoutingMode(raw);
  if (norm === "smart_auto") return "Smart Auto";
  if (norm === "warehouses") return "Warehouses Only";
  if (norm === "stores") return "Retail Stores Only";
  return raw ? raw.replaceAll("_", " ") : "Standard";
}

export function formatRoutingPreferenceLabel(raw?: string | null, rawMode?: string | null): string | null {
  const pref = (raw || "").trim().toLowerCase();
  const mode = (rawMode || "").trim().toLowerCase();
  if (pref === "warehouse_first" || pref === "prefer_warehouse_first" || mode === "warehouse_then_store" || mode === "dark_store_then_store") {
    return "Prefer nearby Warehouse first";
  }
  if (pref === "nearest_wins" || mode === "smart_auto") {
    return "Nearest location wins";
  }
  return null;
}

function getCandidatesList(log: RoutingDecisionLog | null): RoutingCandidate[] {
  if (!log) return [];
  const raw = log.candidates ?? log.evaluated_candidates ?? log.evaluated;
  return Array.isArray(raw) ? raw : [];
}

function isWarehouseRole(role?: string | null): boolean {
  const r = (role || "").trim().toLowerCase();
  return r === "warehouse" || r === "dark_store" || r === "in_store_hub";
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function getRoutingSummary(order: RoutingOrderTarget) {
  const log = parseRoutingDecisionLog(order.routing_decision_log);
  const candidates = getCandidatesList(log);
  const selectedCandidate =
    candidates.find((c) => {
      const outcome = String(c.outcome ?? c.status ?? c.decision ?? "").toLowerCase();
      return c.selected === true || c.is_selected === true || outcome === "selected" || outcome === "winner";
    }) ?? null;

  const rawMode = log?.mode ?? log?.online_fulfillment_source ?? log?.source ?? null;
  const rawPref = log?.preference ?? log?.smart_auto_preference ?? log?.online_smart_auto_preference ?? null;
  const modeNorm = normalizeRoutingMode(rawMode);

  const distanceKm =
    toFiniteNumber(log?.winner_distance_km) ??
    toFiniteNumber(log?.selected_distance_km) ??
    toFiniteNumber(log?.distance_km) ??
    toFiniteNumber(selectedCandidate?.distance_km);

  const locationName =
    order.allocated_store_name ||
    log?.winner_name ||
    log?.selected_store_name ||
    log?.winning_store_name ||
    selectedCandidate?.name ||
    selectedCandidate?.store_name ||
    order.store_name ||
    order.store?.name ||
    null;

  const rawRole =
    log?.winner_role ??
    log?.selected_location_role ??
    selectedCandidate?.location_role ??
    selectedCandidate?.type ??
    null;
  const locationRole: "store" | "warehouse" | null = rawRole
    ? isWarehouseRole(rawRole)
      ? "warehouse"
      : "store"
    : null;

  const reassignments = Array.isArray(log?.manual_reassignments) ? log.manual_reassignments : [];

  return {
    log,
    locationName,
    locationRole,
    distanceKm,
    distanceLabel: formatDistanceKm(distanceKm),
    mode: modeNorm,
    modeLabel: rawMode ? formatRoutingModeLabel(rawMode) : null,
    preferenceLabel: modeNorm === "smart_auto" ? formatRoutingPreferenceLabel(rawPref, rawMode) : null,
    hasLog: Boolean(log && (candidates.length > 0 || rawMode || distanceKm !== null || reassignments.length > 0)),
    reassignments,
    candidateCount: candidates.length,
  };
}

function resolveOutcomeBadge(candidate: RoutingCandidate): { label: string; cls: string; detail?: string | null } {
  const rawOutcome = String(candidate.outcome ?? candidate.status ?? candidate.decision ?? "")
    .trim()
    .toLowerCase();
  const rawReason = String(candidate.skip_reason ?? candidate.reason ?? candidate.rejection_reason ?? "")
    .trim()
    .toLowerCase();
  const combined = `${rawOutcome} ${rawReason}`.trim();

  const isSelected =
    candidate.selected === true ||
    candidate.is_selected === true ||
    rawOutcome === "selected" ||
    rawOutcome === "winner" ||
    rawOutcome === "chosen";

  if (isSelected) {
    return {
      label: "Selected",
      cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300",
    };
  }

  if (
    combined.includes("out_of_stock") ||
    combined.includes("out of stock") ||
    combined.includes("insufficient_stock") ||
    combined.includes("no_stock") ||
    combined.includes("oos") ||
    candidate.has_stock === false
  ) {
    return {
      label: "Skipped: Out of stock",
      cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    };
  }

  if (
    combined.includes("closed") ||
    combined.includes("outside_hours") ||
    combined.includes("operating_hours") ||
    candidate.is_open === false
  ) {
    return {
      label: "Skipped: Closed",
      cls: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300",
    };
  }

  if (
    combined.includes("out_of_service_area") ||
    combined.includes("out_of_radius") ||
    combined.includes("out of radius") ||
    combined.includes("outside_radius") ||
    combined.includes("radius") ||
    combined.includes("distance") ||
    combined.includes("pincode") ||
    candidate.in_radius === false
  ) {
    return {
      label:
        combined.includes("pincode") && !combined.includes("radius") && !combined.includes("service_area")
          ? "Skipped: Pincode excluded"
          : "Skipped: Out of radius",
      cls: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300",
    };
  }

  if (
    combined.includes("capacity") ||
    combined.includes("at_capacity") ||
    combined.includes("max_orders") ||
    combined.includes("overloaded") ||
    candidate.within_capacity === false
  ) {
    return {
      label: "Skipped: At capacity",
      cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300",
    };
  }

  if (combined.includes("online_disabled") || combined.includes("not_accepting") || combined.includes("storage_only")) {
    return {
      label: "Skipped: Online OFF",
      cls: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300",
    };
  }

  if (rawOutcome === "eligible" || rawOutcome === "runner_up" || rawOutcome === "backup" || candidate.eligible === true) {
    return {
      label: "Eligible",
      cls: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/35 dark:bg-sky-500/15 dark:text-sky-300",
    };
  }

  const fallbackText = (candidate.skip_reason || candidate.reason || candidate.outcome || "Evaluated")
    .replaceAll("_", " ");
  return {
    label: rawOutcome.startsWith("skip") ? `Skipped: ${fallbackText}` : fallbackText,
    cls: "border-line bg-surface-muted text-muted",
  };
}

// ============================================================================
// Component 1: RoutingDecisionModal ("Why This Location?")
// ============================================================================

export interface RoutingDecisionModalProps {
  open: boolean;
  onClose: () => void;
  order: RoutingOrderTarget | null;
  canReassign?: boolean;
  onRequestReassign?: () => void;
}

export function RoutingDecisionModal({
  open,
  onClose,
  order,
  canReassign = false,
  onRequestReassign,
}: RoutingDecisionModalProps) {
  const summary = useMemo(() => (order ? getRoutingSummary(order) : null), [order]);
  const log = summary?.log ?? null;
  const candidates = useMemo(() => getCandidatesList(log), [log]);
  const reassignments = summary?.reassignments ?? [];

  const customerPincode =
    log?.customer_pincode ?? log?.customer?.pincode ?? order?.pincode ?? null;
  const customerLat =
    toFiniteNumber(log?.customer_lat) ??
    toFiniteNumber(log?.customer?.lat) ??
    toFiniteNumber(log?.customer?.latitude) ??
    toFiniteNumber(order?.latitude);
  const customerLng =
    toFiniteNumber(log?.customer_lng) ??
    toFiniteNumber(log?.customer?.lng) ??
    toFiniteNumber(log?.customer?.longitude) ??
    toFiniteNumber(order?.longitude);
  const decidedAt = log?.decided_at ?? log?.evaluated_at ?? null;

  return (
    <Modal
      open={open && Boolean(order)}
      onClose={onClose}
      size="lg"
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Route size={17} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span>Why This Location?</span>
              {order?.number ? (
                <span className="rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[11px] font-semibold text-muted">
                  {order.number}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      }
      description="Transparent proximity, stock, hours, and capacity evaluation log for this order."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="text-[11.5px] text-muted">
            {decidedAt ? `Evaluated ${formatTimestamp(decidedAt)}` : "Online fulfillment routing audit"}
          </div>
          <div className="flex items-center gap-2">
            {canReassign && onRequestReassign ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  onClose();
                  onRequestReassign();
                }}
              >
                <ArrowLeftRight size={13.5} />
                <span>Reassign Location</span>
              </Button>
            ) : null}
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      }
    >
      {!order ? null : !summary?.hasLog ? (
        <div className="space-y-4 py-4">
          <div className="rounded-2xl border border-dashed border-line bg-bg/50 px-6 py-8 text-center">
            <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-muted">
              <Compass size={22} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-ink">
              No smart routing decision log recorded
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted">
              This order was either placed before Proximity &amp; Smart Auto routing logs were enabled,
              created from POS / Kiosk, or assigned directly to its default storefront location.
            </p>
            {summary?.locationName ? (
              <div className="mt-4 inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2 text-xs">
                <Store size={13.5} className="text-accent" />
                <span className="text-muted">Fulfilling location:</span>
                <strong className="font-semibold text-ink">{summary.locationName}</strong>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Header Summary Cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {/* Winning Location */}
            <div className="rounded-2xl border border-accent/30 bg-accent-soft/45 p-3.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-accent">
                Selected Location
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                {summary.locationRole === "warehouse" ? (
                  <Warehouse size={15} className="shrink-0 text-accent" />
                ) : (
                  <Store size={15} className="shrink-0 text-accent" />
                )}
                <span className="truncate text-[13.5px] font-semibold text-ink">
                  {summary.locationName || "Assigned Location"}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {summary.distanceLabel ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <Navigation size={10} />
                    {summary.distanceLabel}
                  </span>
                ) : null}
                {summary.locationRole ? (
                  <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                    {summary.locationRole === "warehouse" ? "Warehouse" : "Retail Store"}
                  </span>
                ) : null}
                {log?.is_scheduled ? (
                  <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:border-sky-500/35 dark:bg-sky-500/15 dark:text-sky-300">
                    Scheduled
                  </span>
                ) : null}
                {log?.fallback_used ? (
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300">
                    Fallback
                  </span>
                ) : null}
              </div>
            </div>

            {/* Routing Mode & Preference */}
            <div className="rounded-2xl border border-line bg-bg/60 p-3.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                Routing Mode
              </div>
              <div className="mt-1.5 text-[13.5px] font-semibold text-ink">
                {summary.modeLabel || "Smart Auto"}
              </div>
              {summary.preferenceLabel ? (
                <p className="mt-1 text-[11.5px] text-muted">{summary.preferenceLabel}</p>
              ) : log?.reason ? (
                <p className="mt-1 text-[11.5px] text-muted">{log.reason}</p>
              ) : (
                <p className="mt-1 text-[11.5px] text-muted">
                  Nearest open in-stock location
                </p>
              )}
            </div>

            {/* Customer Destination */}
            <div className="rounded-2xl border border-line bg-bg/60 p-3.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                Customer Location
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                <MapPin size={14} className="shrink-0 text-muted" />
                <span className="font-mono">
                  {customerPincode ? `PIN ${customerPincode}` : "No pincode"}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] text-muted">
                {customerLat !== null && customerLng !== null
                  ? `GPS ${customerLat.toFixed(4)}, ${customerLng.toFixed(4)}`
                  : "No GPS coordinates supplied"}
              </p>
            </div>
          </div>

          {/* Manual Reassignments Timeline */}
          {reassignments.length > 0 ? (
            <section className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-4 dark:border-indigo-500/30 dark:bg-indigo-950/25">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <History size={14} className="text-accent" />
                <span>Manual Reassignment History ({reassignments.length})</span>
              </div>
              <ol className="mt-3 space-y-2.5">
                {reassignments.map((entry, idx) => {
                  const actor = entry.by_user_name || entry.reassigned_by || entry.actor_name;
                  const ts = entry.at || entry.reassigned_at || entry.created_at;
                  return (
                    <li
                      key={`${entry.to_store_id || idx}-${ts || idx}`}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
                          <span className="text-muted">
                            {entry.from_store_name || "Previous location"}
                          </span>
                          <ArrowRight size={12} className="shrink-0 text-accent" />
                          <span>{entry.to_store_name || "New location"}</span>
                        </div>
                        {entry.reason ? (
                          <p className="text-[11.5px] text-muted">
                            Reason: <span className="text-ink">{entry.reason}</span>
                          </p>
                        ) : null}
                      </div>
                      <div className="shrink-0 text-right text-[11px] text-muted">
                        {actor ? <div className="font-medium text-ink">{actor}</div> : null}
                        {ts ? <div>{formatTimestamp(ts)}</div> : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ) : null}

          {/* Candidate Evaluation Table */}
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Candidate Evaluation ({candidates.length})
              </h3>
              <span className="text-[11px] text-muted">
                Evaluated for stock, operating hours, radius, capacity &amp; priority
              </span>
            </div>

            {candidates.length === 0 ? (
              <div className="rounded-xl border border-line bg-bg/40 p-4 text-center text-xs text-muted">
                No per-candidate breakdown was recorded for this routing event.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/50 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                      <th className="px-3.5 py-2.5">Location</th>
                      <th className="px-3 py-2.5">Type</th>
                      <th className="px-3 py-2.5">Distance</th>
                      <th className="px-3 py-2.5">Load</th>
                      <th className="px-3.5 py-2.5 text-right">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {candidates.map((cand, idx) => {
                      const locName = cand.name || cand.store_name || `Location #${idx + 1}`;
                      const isWh = isWarehouseRole(cand.location_role || cand.type);
                      const distLabel = formatDistanceKm(cand.distance_km);
                      const activeLoad =
                        cand.active_orders ??
                        cand.active_orders_count ??
                        cand.open_orders ??
                        cand.open_orders_count ??
                        cand.load ??
                        null;
                      const maxCap = cand.max_concurrent_orders ?? cand.capacity ?? null;
                      const priority = cand.priority ?? cand.online_routing_priority ?? null;
                      const outcome = resolveOutcomeBadge(cand);
                      const isSelected = outcome.label === "Selected";

                      return (
                        <tr
                          key={cand.store_id || cand.id || `${locName}-${idx}`}
                          className={
                            isSelected
                              ? "bg-emerald-50/40 dark:bg-emerald-950/15"
                              : "hover:bg-surface-muted/30"
                          }
                        >
                          <td className="px-3.5 py-2.5">
                            <div className="font-semibold text-ink">{locName}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted">
                              {cand.code ? <span className="font-mono">{cand.code}</span> : null}
                              {priority != null ? <span>Priority {priority}</span> : null}
                              {cand.service_radius_km != null ? (
                                <span>Radius {cand.service_radius_km} km</span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                                isWh
                                  ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                                  : "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300"
                              }`}
                            >
                              {isWh ? <Warehouse size={10.5} /> : <Store size={10.5} />}
                              <span>
                                {isWh
                                  ? cand.warehouse_type === "in_store_hub"
                                    ? "Backroom"
                                    : "Warehouse"
                                  : "Store"}
                              </span>
                            </span>
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-ink">
                            {distLabel ?? (
                              <span className="font-sans text-muted">
                                {cand.distance_source === "pincode" ? "PIN match" : "—"}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-ink">
                            {activeLoad != null ? (
                              maxCap != null ? (
                                <span>
                                  {activeLoad} / {maxCap}
                                </span>
                              ) : (
                                <span>{activeLoad} active</span>
                              )
                            ) : maxCap != null ? (
                              <span className="text-muted">Cap {maxCap}</span>
                            ) : (
                              <span className="font-sans text-muted">—</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <div className="flex flex-col items-end gap-1">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${outcome.cls}`}
                              >
                                {isSelected ? <CheckCircle2 size={10.5} /> : null}
                                <span>{outcome.label}</span>
                              </span>
                              {Array.isArray(cand.missing_items) && cand.missing_items.length > 0 ? (
                                <span
                                  title={cand.missing_items.join(", ")}
                                  className="max-w-[220px] truncate text-[10px] text-muted"
                                >
                                  {cand.missing_items.slice(0, 2).join(", ")}
                                  {cand.missing_items.length > 2
                                    ? ` +${cand.missing_items.length - 2} more`
                                    : ""}
                                </span>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}

// ============================================================================
// Component 2: ReassignLocationModal ("Reassign Fulfillment Location")
// ============================================================================

export interface ReassignLocationModalProps {
  open: boolean;
  onClose: () => void;
  order: RoutingOrderTarget | null;
  onReassigned?: (result?: { allocated_store_id?: string; allocated_store_name?: string }) => void | Promise<void>;
}

export function ReassignLocationModal({
  open,
  onClose,
  order,
  onReassigned,
}: ReassignLocationModalProps) {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [loadingLocations, setLoadingLocations] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const currentStoreId = order?.allocated_store_id || order?.store_id || "";

  const fetchLocations = useCallback(async () => {
    setLoadingLocations(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/v1/stores", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        setLoadError("Could not load active stores & warehouses.");
        return;
      }
      const body = (await res.json()) as {
        data?: { stores?: LocationOption[] } | LocationOption[];
      };
      const rawList = Array.isArray(body?.data)
        ? body.data
        : Array.isArray(body?.data?.stores)
          ? body.data.stores
          : [];
      const activeOnly = rawList.filter((loc) => (loc.status || "active").toLowerCase() === "active");
      setLocations(activeOnly);
    } catch {
      setLoadError("Network error while loading locations.");
    } finally {
      setLoadingLocations(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !order) return;
    setSelectedStoreId("");
    setReason("");
    setSearch("");
    setSubmitError(null);
    void fetchLocations();
  }, [open, order, fetchLocations]);

  const filteredLocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return locations.filter((loc) => {
      if (!q) return true;
      return (
        loc.name.toLowerCase().includes(q) ||
        (loc.code || "").toLowerCase().includes(q) ||
        (loc.city || "").toLowerCase().includes(q) ||
        (loc.pincode || "").toLowerCase().includes(q)
      );
    });
  }, [locations, search]);

  const currentLocationName = useMemo(() => {
    const matched = locations.find((l) => l.id === currentStoreId);
    return (
      matched?.name ||
      order?.allocated_store_name ||
      order?.store_name ||
      order?.store?.name ||
      "Current location"
    );
  }, [locations, currentStoreId, order]);

  const selectedLocation = useMemo(
    () => locations.find((l) => l.id === selectedStoreId) ?? null,
    [locations, selectedStoreId],
  );

  async function handleConfirmReassign() {
    if (!order || !selectedStoreId || selectedStoreId === currentStoreId || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/v1/orders/${encodeURIComponent(order.id)}/allocate`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          store_id: selectedStoreId,
          reason: reason.trim() || undefined,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { allocated_store_id?: string; allocated_store_name?: string; store_name?: string };
        error?: { message?: string };
        message?: string;
      } | null;

      if (!res.ok) {
        const msg =
          body?.error?.message ||
          body?.message ||
          "Could not reassign this order to the selected location.";
        setSubmitError(msg);
        notify.error(msg);
        return;
      }

      const targetName =
        body?.data?.allocated_store_name ||
        body?.data?.store_name ||
        selectedLocation?.name ||
        "new location";
      notify.success(`Order ${order.number} reassigned to ${targetName}.`);
      await onReassigned?.({
        allocated_store_id: body?.data?.allocated_store_id || selectedStoreId,
        allocated_store_name: targetName,
      });
      onClose();
    } catch {
      const msg = "Network error while reassigning fulfillment location.";
      setSubmitError(msg);
      notify.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open && Boolean(order)}
      onClose={() => {
        if (!submitting) onClose();
      }}
      size="md"
      title={
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <ArrowLeftRight size={17} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span>Reassign Fulfillment Location</span>
              {order?.number ? (
                <span className="rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[11px] font-semibold text-muted">
                  {order.number}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      }
      description="Move this active order to another Retail Store or Warehouse with available stock."
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={submitting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={submitting || !selectedStoreId || selectedStoreId === currentStoreId}
            onClick={() => void handleConfirmReassign()}
          >
            {submitting ? (
              <>
                <RefreshCw size={13.5} className="animate-spin" />
                <span>Reassigning...</span>
              </>
            ) : (
              <>
                <ArrowLeftRight size={13.5} />
                <span>
                  {selectedLocation ? `Move to ${selectedLocation.name}` : "Confirm Reassign"}
                </span>
              </>
            )}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Current Fulfillment Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-muted">
            <MapPin size={13.5} className="text-accent" />
            <span>Currently assigned to:</span>
          </div>
          <span className="font-semibold text-ink">{currentLocationName}</span>
        </div>

        {/* Inline Error */}
        {submitError || loadError ? (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{submitError || loadError}</span>
          </div>
        ) : null}

        {/* Search Locations */}
        {locations.length > 4 ? (
          <div className="relative">
            <Search size={13.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search retail store or warehouse by name, code, city..."
              className="h-9.5 w-full rounded-xl border border-line bg-bg pl-8.5 pr-3 text-xs text-ink placeholder:text-faint outline-none focus:border-accent"
            />
          </div>
        ) : null}

        {/* Active Stores & Warehouses List */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted">
            <span>Select Target Location</span>
            <span>{locations.length} active</span>
          </div>

          <div className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
            {loadingLocations ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-line bg-bg/40 py-8 text-xs text-muted">
                <RefreshCw size={14} className="animate-spin text-accent" />
                <span>Loading active stores &amp; warehouses...</span>
              </div>
            ) : filteredLocations.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-bg/40 py-8 text-center text-xs text-muted">
                No matching active stores or warehouses found.
              </div>
            ) : (
              filteredLocations.map((loc) => {
                const isCurrent = loc.id === currentStoreId;
                const isSelected = loc.id === selectedStoreId;
                const isWh = isWarehouseRole(loc.location_role);
                const radius = loc.service_radius_km ?? loc.delivery_radius_km ?? null;

                return (
                  <button
                    key={loc.id}
                    type="button"
                    disabled={isCurrent || submitting}
                    onClick={() => {
                      setSelectedStoreId(loc.id);
                      setSubmitError(null);
                    }}
                    className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-left transition ${
                      isCurrent
                        ? "cursor-not-allowed border-line bg-surface-muted/60 opacity-75"
                        : isSelected
                          ? "cursor-pointer border-accent bg-accent-soft/50 ring-1 ring-accent/40"
                          : "cursor-pointer border-line bg-surface hover:border-accent/50 hover:bg-surface-muted/40"
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border ${
                          isSelected
                            ? "border-accent bg-accent text-accent-ink"
                            : isWh
                              ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                              : "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300"
                        }`}
                      >
                        {isSelected ? (
                          <Check size={14} />
                        ) : isWh ? (
                          <Warehouse size={14} />
                        ) : (
                          <Store size={14} />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-ink">
                            {loc.name}
                          </span>
                          {loc.code ? (
                            <span className="rounded bg-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted">
                              {loc.code}
                            </span>
                          ) : null}
                          <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                            {isWh
                              ? loc.warehouse_type === "in_store_hub"
                                ? "Backroom Hub"
                                : "Warehouse"
                              : "Retail Store"}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                          {loc.city || loc.pincode ? (
                            <span>{[loc.city, loc.pincode].filter(Boolean).join(" · ")}</span>
                          ) : null}
                          {loc.open_orders_count != null ? (
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                              <Clock size={10} />
                              {loc.max_concurrent_orders != null
                                ? `${loc.open_orders_count}/${loc.max_concurrent_orders} active`
                                : `${loc.open_orders_count} active`}
                            </span>
                          ) : null}
                          {radius != null && radius > 0 ? (
                            <span className="font-mono">{radius} km radius</span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {isCurrent ? (
                        <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
                          Current
                        </span>
                      ) : loc.accepts_online_orders === false ? (
                        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          Online OFF
                        </span>
                      ) : isSelected ? (
                        <span className="inline-flex items-center rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold text-accent-ink">
                          Selected
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Reason Presets + Optional Input */}
        <div className="space-y-2">
          <label htmlFor="reassign-reason-input" className="block text-xs font-semibold text-ink">
            Reassignment Reason <span className="font-normal text-muted">(Optional)</span>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {REASSIGN_REASON_PRESETS.map((preset) => {
              const active = reason === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(active ? "" : preset)}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? "border-accent bg-accent-soft text-accent"
                      : "border-line bg-bg text-muted hover:text-ink"
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>
          <input
            id="reassign-reason-input"
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={240}
            placeholder="e.g. Out of stock on shelf, printer offline, closer rider available..."
            className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink placeholder:text-faint outline-none focus:border-accent"
          />
        </div>

        {/* Confirmation Note */}
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/35 dark:text-amber-200">
          <Info size={14} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            Moving this order will release stock from the current location, reserve stock at the
            new location, and auto-print a Packing Slip there.
          </span>
        </div>
      </div>
    </Modal>
  );
}
