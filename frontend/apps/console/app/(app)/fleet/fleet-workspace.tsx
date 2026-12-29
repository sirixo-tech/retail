"use client";

import { todayDateIST } from "@selfx/types";
import { Chart, ErrorStateBanner, notify } from "@selfx/ui";
import type { EChartsCoreOption } from "echarts";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpDown,
  BarChart3,
  Battery,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  DoorOpen,
  Download,
  Gauge,
  History,
  Map as MapIcon,
  MapPin,
  Navigation,
  Package,
  Pencil,
  Plus,
  Power,
  Radar,
  RefreshCw,
  Route,
  Search,
  Snowflake,
  Timer,
  Truck,
  Users,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useRealtimeTopic } from "../../lib/use-realtime-sse";
import { useSmartPoll } from "../../lib/use-smart-poll";
import type {
  FleetAlertsPayload,
  FleetDispatchPayload,
  FleetDriverRowDto,
  FleetPerformancePayload,
  FleetStopStatus,
  FleetTripDto,
  FleetTripStatus,
  FleetTripStopDto,
  FleetVehicleDto,
  FleetVehicleStatus,
  FleetVehicleType,
} from "@/components/fleet/types";
import { FleetDispatchMap } from "@/components/fleet/fleet-dispatch-map";
import { FleetRouteSparkmap } from "@/components/fleet/fleet-route-sparkmap";
import { getTelemetryBadgeInfo, isColdChainBreached } from "@/components/fleet/telemetry-status";
import { FleetVehicleSvg, VEHICLE_TYPE_META } from "@/components/fleet/vehicle-illustrations";
import {
  CreateTripModal,
  fleetApiRequest,
  formatTimeInZone,
  ReassignDriverModal,
  UpdateTripModal,
  VehicleModal,
  type FleetStoreOption,
} from "./fleet-modals";
import {
  FleetAlertsModal,
  GeofencesModal,
  TripPlaybackModal,
} from "./fleet-telematics-modals";

type FleetTab = "dispatch" | "trips" | "drivers" | "performance";
type DispatchFilter = "all" | "in_transit" | "delayed" | "idle" | "maintenance" | "inactive";
type DispatchSort = "status" | "eta" | "load" | "code";
type TripFilter = "all" | "in_transit" | "delayed" | "planned" | "on_hold" | "completed" | "cancelled";
type DriverFilter = "all" | "in_transit" | "delayed" | "idle" | "unassigned";
type PerfPeriod = "7d" | "14d" | "30d";

const AVATAR_TONES = [
  "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
  "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
  "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
];

function avatarToneFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length]!;
}

function vehicleStatusMeta(status: FleetVehicleStatus | FleetTripStatus): {
  label: string;
  dot: string;
  pill: string;
  bar: string;
  priority: number;
} {
  switch (status) {
    case "in_transit":
      return {
        label: "In transit",
        dot: "bg-emerald-500",
        pill: "border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300",
        bar: "bg-accent",
        priority: 1,
      };
    case "delayed":
      return {
        label: "Delayed",
        dot: "bg-amber-500",
        pill: "border-amber-200/90 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300",
        bar: "bg-amber-500",
        priority: 0,
      };
    case "on_hold":
      return {
        label: "On hold",
        dot: "bg-slate-400",
        pill: "border-line bg-surface-muted text-muted",
        bar: "bg-line",
        priority: 3,
      };
    case "planned":
      return {
        label: "Planned",
        dot: "bg-accent",
        pill: "border-accent/30 bg-accent-soft text-accent",
        bar: "bg-accent/50",
        priority: 2,
      };
    case "completed":
      return {
        label: "Completed",
        dot: "bg-emerald-500",
        pill: "border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300",
        bar: "bg-emerald-500",
        priority: 4,
      };
    case "maintenance":
      return {
        label: "Maintenance",
        dot: "bg-rose-500",
        pill: "border-rose-200/90 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300",
        bar: "bg-rose-500",
        priority: 5,
      };
    case "cancelled":
      return {
        label: "Cancelled",
        dot: "bg-rose-500",
        pill: "border-rose-200/90 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300",
        bar: "bg-rose-400",
        priority: 6,
      };
    case "inactive":
      return {
        label: "Inactive",
        dot: "bg-slate-400",
        pill: "border-line bg-surface-muted text-faint",
        bar: "bg-line",
        priority: 7,
      };
    case "idle":
    default:
      return {
        label: "Idle",
        dot: "bg-slate-400 dark:bg-zinc-500",
        pill: "border-line bg-surface-muted text-muted",
        bar: "bg-line",
        priority: 4,
      };
  }
}

function getNextStop(trip: FleetTripDto | null | undefined): FleetTripStopDto | null {
  if (!trip || !Array.isArray(trip.stops) || trip.stops.length === 0) return null;
  const sorted = [...trip.stops].sort((a, b) => a.sequence - b.sequence);
  return (
    sorted.find((s) => ["en_route", "arrived", "delayed", "pending", "on_hold"].includes(s.status)) ??
    sorted[sorted.length - 1] ??
    null
  );
}

function StatusPill({ status }: { status: FleetVehicleStatus | FleetTripStatus }) {
  const meta = vehicleStatusMeta(status);
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-tight ${meta.pill}`}
    >
      <span className={`size-1.5 rounded-full ${meta.dot}`} />
      <span>{meta.label}</span>
    </span>
  );
}

function SegmentedGauge({ pct }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const filledCount = Math.round(clamped / 10);
  const fillClass = clamped < 20 ? "bg-amber-500" : "bg-accent";

  return (
    <div className="flex items-center gap-[3px]" aria-label={`${clamped}%`}>
      {Array.from({ length: 10 }, (_, idx) => (
        <span
          key={idx}
          className={`h-3 w-1.5 rounded-[2px] transition-colors ${
            idx < filledCount ? fillClass : "bg-line/80"
          }`}
        />
      ))}
    </div>
  );
}

function useIsDarkTheme(): boolean {
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const check = () => {
      const root = document.documentElement;
      setIsDark(root.getAttribute("data-theme") === "dark" || root.classList.contains("dark"));
    };
    check();
    const obs = new MutationObserver(check);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => obs.disconnect();
  }, []);

  return isDark;
}

function useLiveClock(timeZone: string): string {
  const [nowText, setNowText] = useState("--:--:--");

  useEffect(() => {
    const update = () => {
      try {
        setNowText(
          new Intl.DateTimeFormat("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
            timeZone,
          }).format(new Date()),
        );
      } catch {
        setNowText(new Date().toTimeString().slice(0, 8));
      }
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [timeZone]);

  return nowText;
}

const LiveTelemetryClock = memo(function LiveTelemetryClock({
  timezone,
}: {
  timezone: string;
}) {
  const nowText = useLiveClock(timezone);
  return (
    <div
      title={`Live telemetry (${timezone})`}
      className="hidden items-center gap-1.5 rounded-xl border border-line bg-surface-muted/60 px-2.5 py-1.5 text-[11.5px] font-semibold text-ink sm:inline-flex"
    >
      <span className="relative flex size-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
      </span>
      <span className="text-emerald-600 dark:text-emerald-400">Live</span>
      <span className="num font-mono text-muted">{nowText}</span>
    </div>
  );
});

/* ============================================================================
 * MAIN FLEET COMMAND CENTER WORKSPACE
 * ========================================================================== */

export function FleetWorkspace() {
  const searchParams = useSearchParams();
  const isDark = useIsDarkTheme();

  const initialTab = (() => {
    const raw = (searchParams.get("tab") ?? "dispatch").toLowerCase();
    if (raw === "trips" || raw === "drivers" || raw === "performance") return raw;
    return "dispatch";
  })();

  const [activeTab, setActiveTab] = useState<FleetTab>(initialTab);

  // Core data states
  const [dispatchData, setDispatchData] = useState<FleetDispatchPayload | null>(null);
  const [dispatchLoading, setDispatchLoading] = useState(true);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  const [trips, setTrips] = useState<FleetTripDto[]>([]);
  const [tripsLoaded, setTripsLoaded] = useState(false);
  const [tripsLoading, setTripsLoading] = useState(false);
  const [tripsError, setTripsError] = useState<string | null>(null);

  const [drivers, setDrivers] = useState<FleetDriverRowDto[]>([]);
  const [driversLoaded, setDriversLoaded] = useState(false);
  const [driversLoading, setDriversLoading] = useState(false);
  const [driversError, setDriversError] = useState<string | null>(null);

  const [perfPeriod, setPerfPeriod] = useState<PerfPeriod>("14d");
  const [perfData, setPerfData] = useState<FleetPerformancePayload | null>(null);
  const [perfLoading, setPerfLoading] = useState(false);
  const [perfError, setPerfError] = useState<string | null>(null);

  const [stores, setStores] = useState<FleetStoreOption[]>([]);

  // Dispatch UI states
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [dispatchFilter, setDispatchFilter] = useState<DispatchFilter>("all");
  const [dispatchSort, setDispatchSort] = useState<DispatchSort>("status");
  const [dispatchSearch, setDispatchSearch] = useState("");
  const [showAllRoutes, setShowAllRoutes] = useState(false);
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const [telemetryCollapsed, setTelemetryCollapsed] = useState(false);

  // Trips UI states
  const [tripFilter, setTripFilter] = useState<TripFilter>("all");
  const [tripSearch, setTripSearch] = useState("");

  // Drivers UI states
  const [driverFilter, setDriverFilter] = useState<DriverFilter>("all");
  const [driverSearch, setDriverSearch] = useState("");

  // Modal states
  const [vehicleModalOpen, setVehicleModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<FleetVehicleDto | null>(null);
  const [createTripOpen, setCreateTripOpen] = useState(false);
  const [createTripVehicleId, setCreateTripVehicleId] = useState<string | null>(null);
  const [editingTrip, setEditingTrip] = useState<FleetTripDto | null>(null);
  const [reassignDriver, setReassignDriver] = useState<FleetDriverRowDto | null>(null);

  // Telematics modals & live alert summary state
  const [geofencesOpen, setGeofencesOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertSummary, setAlertSummary] = useState<{ open: number; critical_open: number }>({
    open: 0,
    critical_open: 0,
  });
  const [playbackTarget, setPlaybackTarget] = useState<{
    trip: FleetTripDto | null;
    vehicle: FleetVehicleDto | null;
  } | null>(null);

  const timezone = dispatchData?.timezone || "Asia/Kolkata";
  const regionLabel = dispatchData?.region_label || "Fleet Operations";

  const defaultCenterLat = dispatchData?.center?.lat ?? 12.9716;
  const defaultCenterLng = dispatchData?.center?.lng ?? 77.5946;
  const defaultCenter = useMemo(
    () => ({ lat: defaultCenterLat, lng: defaultCenterLng }),
    [defaultCenterLat, defaultCenterLng],
  );

  const switchTab = useCallback((next: FleetTab) => {
    setActiveTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  // Load stores + warehouses once for modal dropdowns
  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
    ])
      .then(([stRes, whRes]) => {
        if (!active) return;
        const stList: FleetStoreOption[] = Array.isArray(stRes?.data?.stores)
          ? stRes.data.stores
          : Array.isArray(stRes?.data)
            ? stRes.data
            : [];
        const whList: FleetStoreOption[] = Array.isArray(whRes?.data?.warehouses)
          ? whRes.data.warehouses
          : Array.isArray(whRes?.data)
            ? whRes.data
            : [];
        const map = new Map<string, FleetStoreOption>();
        for (const s of stList) map.set(s.id, { ...s, location_role: s.location_role || "store" });
        for (const w of whList) map.set(w.id, { ...w, location_role: "warehouse" });
        setStores(Array.from(map.values()));
      })
      .catch(() => {
        // non-fatal; dropdown remains optional
      });

    return () => {
      active = false;
    };
  }, []);

  const handleAlertSummaryChange = useCallback(
    (nextSum: FleetAlertsPayload["summary"]) => {
      setAlertSummary((prev) =>
        prev.open === nextSum.open && prev.critical_open === nextSum.critical_open
          ? prev
          : nextSum,
      );
    },
    [],
  );

  const fetchAlertSummary = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fleetApiRequest<FleetAlertsPayload>("/api/v1/fleet/alerts?status=open&limit=1", {
          signal,
        });
        if (res?.summary) {
          handleAlertSummaryChange(res.summary);
        }
      } catch {
        // non-fatal
      }
    },
    [handleAlertSummaryChange],
  );

  // Fetch Dispatch Snapshot
  const fetchDispatch = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const data = await fleetApiRequest<FleetDispatchPayload>("/api/v1/fleet/dispatch", { signal });
        setDispatchData(data);
        setDispatchError(null);
        setSelectedVehicleId((prev) => {
          if (prev && data.vehicles.some((v) => v.id === prev)) return prev;
          return data.vehicles[0]?.id ?? null;
        });
        void fetchAlertSummary(signal);
        return true;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return true;
        setDispatchError(err instanceof Error ? err.message : "Failed to load live fleet dispatch.");
        return false;
      } finally {
        setDispatchLoading(false);
      }
    },
    [fetchAlertSummary],
  );

  // Smart 5-second visibility-aware polling on Dispatch tab
  useSmartPoll(
    async (signal) => fetchDispatch(signal),
    5000,
    { enabled: activeTab === "dispatch", immediate: true },
  );

  // Also ensure dispatch snapshot loads at least once if user starts on another tab
  useEffect(() => {
    if (!dispatchData && activeTab !== "dispatch") {
      void fetchDispatch();
    }
  }, [activeTab, dispatchData, fetchDispatch]);

  // Fetch Trips
  const fetchTrips = useCallback(async () => {
    setTripsLoading(true);
    setTripsError(null);
    try {
      const res = await fleetApiRequest<FleetTripDto[] | { trips?: FleetTripDto[] }>("/api/v1/fleet/trips");
      const list = Array.isArray(res) ? res : Array.isArray(res?.trips) ? res.trips : [];
      setTrips(list);
      setTripsLoaded(true);
    } catch (err) {
      setTripsError(err instanceof Error ? err.message : "Failed to load trip schedule.");
    } finally {
      setTripsLoading(false);
    }
  }, []);

  // Fetch Drivers
  const fetchDrivers = useCallback(async () => {
    setDriversLoading(true);
    setDriversError(null);
    try {
      const res = await fleetApiRequest<FleetDriverRowDto[] | { drivers?: FleetDriverRowDto[] }>(
        "/api/v1/fleet/drivers",
      );
      const list = Array.isArray(res) ? res : Array.isArray(res?.drivers) ? res.drivers : [];
      setDrivers(list);
      setDriversLoaded(true);
    } catch (err) {
      setDriversError(err instanceof Error ? err.message : "Failed to load driver roster.");
    } finally {
      setDriversLoading(false);
    }
  }, []);

  // Fetch Performance
  const fetchPerformance = useCallback(async (period: PerfPeriod) => {
    setPerfLoading(true);
    setPerfError(null);
    try {
      const days = period === "7d" ? 7 : period === "30d" ? 30 : 14;
      const data = await fleetApiRequest<FleetPerformancePayload>(
        `/api/v1/fleet/performance?period=${period}&days=${days}`,
      );
      setPerfData(data);
    } catch (err) {
      setPerfError(err instanceof Error ? err.message : "Failed to load fleet performance metrics.");
    } finally {
      setPerfLoading(false);
    }
  }, []);

  // Lazy load on tab switch
  useEffect(() => {
    if (activeTab === "trips" && !tripsLoaded && !tripsLoading) {
      void fetchTrips();
    }
    if (activeTab === "drivers" && !driversLoaded && !driversLoading) {
      void fetchDrivers();
    }
    if (activeTab === "performance") {
      void fetchPerformance(perfPeriod);
    }
  }, [activeTab, tripsLoaded, tripsLoading, driversLoaded, driversLoading, perfPeriod, fetchTrips, fetchDrivers, fetchPerformance]);

  // Preload drivers when opening modals so driver dropdown is populated
  useEffect(() => {
    if ((vehicleModalOpen || createTripOpen || Boolean(editingTrip)) && !driversLoaded && !driversLoading) {
      void fetchDrivers();
    }
    if (Boolean(reassignDriver) && !tripsLoaded && !tripsLoading) {
      void fetchTrips();
    }
  }, [vehicleModalOpen, createTripOpen, editingTrip, reassignDriver, driversLoaded, driversLoading, tripsLoaded, tripsLoading, fetchDrivers, fetchTrips]);

  const refreshAllVisible = useCallback(() => {
    void fetchDispatch();
    if (tripsLoaded || activeTab === "trips") void fetchTrips();
    if (driversLoaded || activeTab === "drivers") void fetchDrivers();
    if (activeTab === "performance") void fetchPerformance(perfPeriod);
  }, [fetchDispatch, fetchTrips, fetchDrivers, fetchPerformance, tripsLoaded, driversLoaded, activeTab, perfPeriod]);

  useRealtimeTopic(
    ["fleet.alert", "delivery.updated", "transfer.updated"],
    () => {
      refreshAllVisible();
    },
    { debounceMs: 300 },
  );

  // Derived Vehicles for Dispatch Sidebar
  const vehicles = useMemo(() => dispatchData?.vehicles ?? [], [dispatchData?.vehicles]);
  const summary = {
    all: dispatchData?.summary?.all ?? vehicles.length,
    in_transit: dispatchData?.summary?.in_transit ?? vehicles.filter((v) => v.status === "in_transit").length,
    delayed: dispatchData?.summary?.delayed ?? vehicles.filter((v) => v.status === "delayed").length,
    idle: dispatchData?.summary?.idle ?? vehicles.filter((v) => v.status === "idle").length,
    maintenance: dispatchData?.summary?.maintenance ?? vehicles.filter((v) => v.status === "maintenance").length,
    inactive: vehicles.filter((v) => v.status === "inactive").length,
    unassigned_orders_count: dispatchData?.summary?.unassigned_orders_count ?? 0,
    pending_transfers_count: dispatchData?.summary?.pending_transfers_count ?? 0,
  };

  const filteredVehicles = useMemo(() => {
    const q = dispatchSearch.trim().toLowerCase();
    const list = vehicles.filter((v) => {
      if (dispatchFilter !== "all" && v.status !== dispatchFilter) return false;
      if (!q) return true;
      const stopMatch = (v.active_trip?.stops ?? []).some(
        (s) => s.label.toLowerCase().includes(q) || (s.address ?? "").toLowerCase().includes(q),
      );
      return (
        v.code.toLowerCase().includes(q) ||
        v.name.toLowerCase().includes(q) ||
        (v.assigned_driver_name ?? "").toLowerCase().includes(q) ||
        (v.home_store_name ?? "").toLowerCase().includes(q) ||
        stopMatch
      );
    });

    return [...list].sort((a, b) => {
      if (dispatchSort === "code") return a.code.localeCompare(b.code);
      if (dispatchSort === "load") return (b.current_load_kg || 0) - (a.current_load_kg || 0);
      if (dispatchSort === "eta") {
        const aEta = a.active_trip?.eta_at ? new Date(a.active_trip.eta_at).getTime() : Number.MAX_SAFE_INTEGER;
        const bEta = b.active_trip?.eta_at ? new Date(b.active_trip.eta_at).getTime() : Number.MAX_SAFE_INTEGER;
        return aEta - bEta;
      }
      const prioDiff = vehicleStatusMeta(a.status).priority - vehicleStatusMeta(b.status).priority;
      if (prioDiff !== 0) return prioDiff;
      return a.code.localeCompare(b.code);
    });
  }, [vehicles, dispatchFilter, dispatchSearch, dispatchSort]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId) ?? filteredVehicles[0] ?? null,
    [vehicles, selectedVehicleId, filteredVehicles],
  );

  const vehiclesById = useMemo(() => {
    const map = new Map<string, FleetVehicleDto>();
    for (const v of vehicles) map.set(v.id, v);
    return map;
  }, [vehicles]);

  // Derived Trips for Tab 2
  const tripCounts = useMemo(() => {
    const counts = {
      all: trips.length,
      in_transit: 0,
      delayed: 0,
      planned: 0,
      on_hold: 0,
      completed: 0,
      cancelled: 0,
    };
    for (const t of trips) {
      if (t.status === "in_transit") counts.in_transit++;
      else if (t.status === "delayed") counts.delayed++;
      else if (t.status === "planned") counts.planned++;
      else if (t.status === "on_hold") counts.on_hold++;
      else if (t.status === "completed") counts.completed++;
      else if (t.status === "cancelled") counts.cancelled++;
    }
    return counts;
  }, [trips]);

  const filteredTrips = useMemo(() => {
    const q = tripSearch.trim().toLowerCase();
    return trips.filter((t) => {
      if (tripFilter === "in_transit" && t.status !== "in_transit") return false;
      if (tripFilter === "delayed" && t.status !== "delayed") return false;
      if (tripFilter === "planned" && t.status !== "planned") return false;
      if (tripFilter === "on_hold" && t.status !== "on_hold") return false;
      if (tripFilter === "completed" && t.status !== "completed") return false;
      if (tripFilter === "cancelled" && t.status !== "cancelled") return false;
      if (!q) return true;
      const stopMatch = (t.stops ?? []).some((s) => s.label.toLowerCase().includes(q));
      return (
        t.trip_number.toLowerCase().includes(q) ||
        (t.vehicle_code ?? "").toLowerCase().includes(q) ||
        (t.driver_name ?? "").toLowerCase().includes(q) ||
        stopMatch
      );
    });
  }, [trips, tripFilter, tripSearch]);

  // Derived Drivers for Tab 3
  const driverCounts = useMemo(() => {
    const counts = { all: drivers.length, in_transit: 0, delayed: 0, idle: 0, unassigned: 0 };
    for (const d of drivers) {
      if (!d.assigned_vehicle) counts.unassigned++;
      if (d.status === "in_transit") counts.in_transit++;
      else if (d.status === "delayed") counts.delayed++;
      else if (d.status === "idle") counts.idle++;
    }
    return counts;
  }, [drivers]);

  const filteredDrivers = useMemo(() => {
    const q = driverSearch.trim().toLowerCase();
    return drivers.filter((d) => {
      if (driverFilter === "unassigned" && d.assigned_vehicle !== null) return false;
      if (
        driverFilter !== "all" &&
        driverFilter !== "unassigned" &&
        d.status !== driverFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.phone ?? "").toLowerCase().includes(q) ||
        (d.assigned_vehicle?.code ?? "").toLowerCase().includes(q) ||
        (d.assigned_vehicle?.name ?? "").toLowerCase().includes(q)
      );
    });
  }, [drivers, driverFilter, driverSearch]);

  // ECharts Options for Tab 4 (Performance)
  const trendChartOption = useMemo<EChartsCoreOption>(() => {
    const trend = perfData?.daily_trend ?? [];
    const textColor = isDark ? "#a1a1aa" : "#64748b";
    const gridLine = isDark ? "#222222" : "#e6e8ef";
    return {
      tooltip: {
        trigger: "axis",
        backgroundColor: isDark ? "#141414" : "#ffffff",
        borderColor: isDark ? "#27272a" : "#e2e8f0",
        textStyle: { color: isDark ? "#f8fafc" : "#0f172a", fontSize: 12 },
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: textColor, fontSize: 11 },
      },
      grid: { top: 36, right: 44, bottom: 26, left: 38 },
      xAxis: {
        type: "category",
        data: trend.map((d) => d.date.slice(5)),
        axisLine: { lineStyle: { color: gridLine } },
        axisLabel: { color: textColor, fontSize: 11 },
      },
      yAxis: [
        {
          type: "value",
          name: "Trips",
          nameTextStyle: { color: textColor, fontSize: 10 },
          splitLine: { lineStyle: { color: gridLine, type: "dashed" } },
          axisLabel: { color: textColor, fontSize: 11 },
        },
        {
          type: "value",
          name: "km",
          nameTextStyle: { color: textColor, fontSize: 10 },
          splitLine: { show: false },
          axisLabel: { color: textColor, fontSize: 11 },
        },
      ],
      series: [
        {
          name: "On-time trips",
          type: "bar",
          stack: "trips",
          barMaxWidth: 22,
          itemStyle: { color: "#6D28D9", borderRadius: [0, 0, 4, 4] },
          data: trend.map((d) => d.on_time),
        },
        {
          name: "Delayed trips",
          type: "bar",
          stack: "trips",
          barMaxWidth: 22,
          itemStyle: { color: "#F59E0B", borderRadius: [4, 4, 0, 0] },
          data: trend.map((d) => d.delayed),
        },
        {
          name: "Distance (km)",
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 6,
          lineStyle: { width: 2.5, color: "#10B981" },
          itemStyle: { color: "#10B981" },
          data: trend.map((d) => Math.round(d.distance_km)),
        },
      ],
    };
  }, [perfData, isDark]);

  const tripKindChartOption = useMemo<EChartsCoreOption>(() => {
    const split = perfData?.trip_kind_split ?? [];
    const textColor = isDark ? "#a1a1aa" : "#475569";
    const colors = ["#6D28D9", "#0EA5E9", "#10B981"];
    return {
      tooltip: {
        trigger: "item",
        backgroundColor: isDark ? "#141414" : "#ffffff",
        borderColor: isDark ? "#27272a" : "#e2e8f0",
        textStyle: { color: isDark ? "#f8fafc" : "#0f172a", fontSize: 12 },
      },
      legend: {
        bottom: 0,
        textStyle: { color: textColor, fontSize: 11 },
      },
      color: colors,
      series: [
        {
          name: "Trip Split",
          type: "pie",
          radius: ["52%", "76%"],
          center: ["50%", "44%"],
          avoidLabelOverlap: true,
          itemStyle: {
            borderRadius: 6,
            borderColor: isDark ? "#0a0a0a" : "#ffffff",
            borderWidth: 2,
          },
          label: { show: false },
          data:
            split.length > 0
              ? split.map((item) => ({ name: item.label, value: item.count }))
              : [{ name: "No trips yet", value: 0 }],
        },
      ],
    };
  }, [perfData, isDark]);

  const utilizationChartOption = useMemo<EChartsCoreOption>(() => {
    const rows = perfData?.utilization_by_type ?? [];
    const textColor = isDark ? "#a1a1aa" : "#475569";
    const gridLine = isDark ? "#222222" : "#e6e8ef";
    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: isDark ? "#141414" : "#ffffff",
        borderColor: isDark ? "#27272a" : "#e2e8f0",
        textStyle: { color: isDark ? "#f8fafc" : "#0f172a", fontSize: 12 },
        valueFormatter: (v: unknown) => `${v}%`,
      },
      grid: { top: 14, right: 24, bottom: 20, left: 96 },
      xAxis: {
        type: "value",
        max: 100,
        axisLabel: { color: textColor, fontSize: 11, formatter: "{value}%" },
        splitLine: { lineStyle: { color: gridLine, type: "dashed" } },
      },
      yAxis: {
        type: "category",
        data: rows.map((r) => r.label),
        axisLine: { lineStyle: { color: gridLine } },
        axisLabel: { color: textColor, fontSize: 11 },
      },
      series: [
        {
          name: "Utilization",
          type: "bar",
          barMaxWidth: 16,
          showBackground: true,
          backgroundStyle: {
            color: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.05)",
            borderRadius: 6,
          },
          itemStyle: {
            color: "#6D28D9",
            borderRadius: 6,
          },
          data: rows.map((r) => Math.round(r.utilization_pct)),
        },
      ],
    };
  }, [perfData, isDark]);

  function handleExportPerformanceCsv() {
    if (!perfData) {
      notify.info("No performance data loaded to export yet.");
      return;
    }
    const lines: string[] = [];
    lines.push("Section,Metric / Name,Value 1,Value 2,Value 3,Value 4");
    const k = perfData.kpis;
    lines.push(`KPI,On-Time Delivery %,${k.on_time_pct}%,,,`);
    lines.push(`KPI,Fleet Utilization %,${k.active_utilization_pct}%,,,`);
    lines.push(`KPI,Avg Trip Time (min),${k.avg_trip_minutes},,,`);
    lines.push(`KPI,Total Distance (km),${k.total_distance_km},,,`);
    lines.push(`KPI,Delayed Stops,${k.delayed_stops_count},,,`);
    lines.push("");
    lines.push("Daily Trend,Date,On-Time,Delayed,Completed,Distance (km)");
    for (const row of perfData.daily_trend) {
      lines.push(`Trend,${row.date},${row.on_time},${row.delayed},${row.completed},${row.distance_km}`);
    }
    lines.push("");
    lines.push("Driver Leaderboard,Driver,Vehicle,Trips Completed,Stops Completed,On-Time %");
    for (const d of perfData.driver_leaderboard) {
      const safeName = `"${d.name.replace(/"/g, '""')}"`;
      lines.push(
        `Driver,${safeName},${d.vehicle_code ?? "Unassigned"},${d.trips_completed},${d.stops_completed},${d.on_time_pct}%`,
      );
    }

    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fleet-performance-${perfPeriod}-${todayDateIST()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success("Exported fleet performance CSV.");
  }

  function openNewVehicle() {
    setEditingVehicle(null);
    setVehicleModalOpen(true);
  }

  function openEditVehicle(v: FleetVehicleDto) {
    setEditingVehicle(v);
    setVehicleModalOpen(true);
  }

  function openCreateTrip(forVehicleId?: string | null) {
    setCreateTripVehicleId(forVehicleId ?? null);
    setCreateTripOpen(true);
  }

  const jumpToVehicleOnMap = useCallback(
    (vehicleId: string) => {
      setSelectedVehicleId(vehicleId);
      setTelemetryCollapsed(false);
      switchTab("dispatch");
    },
    [switchTab],
  );

  const handleCloseVehicleModal = useCallback(() => {
    setVehicleModalOpen(false);
    setEditingVehicle(null);
  }, []);

  const handleCloseCreateTrip = useCallback(() => {
    setCreateTripOpen(false);
    setCreateTripVehicleId(null);
  }, []);

  const handleCloseGeofences = useCallback(() => {
    setGeofencesOpen(false);
  }, []);

  const handleCloseAlerts = useCallback(() => {
    setAlertsOpen(false);
  }, []);

  const tabs: Array<{ id: FleetTab; label: string; icon: typeof MapIcon; count?: number }> = [
    { id: "dispatch", label: "Dispatch", icon: MapIcon },
    { id: "trips", label: "Trips", icon: Route, count: tripsLoaded ? trips.length : undefined },
    { id: "drivers", label: "Drivers", icon: Users, count: driversLoaded ? drivers.length : undefined },
    { id: "performance", label: "Performance", icon: BarChart3 },
  ];

  const pendingDispatchCount =
    (summary.unassigned_orders_count || 0) + (summary.pending_transfers_count || 0);

  return (
    <div className="space-y-3.5">
      {/* =====================================================================
       * TOP FLEET COMMAND CENTER HEADER BAR
       * =================================================================== */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 shadow-2xs">
        {/* Left: Brand Badge + Fleet Title */}
        <div className="flex items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-xs">
            <Truck className="size-4.5" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-2">
              <h1 className="text-[15px] font-bold tracking-tight text-ink">Fleet</h1>
              <span className="hidden rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold text-muted sm:inline-flex">
                {regionLabel}
              </span>
            </div>
            {pendingDispatchCount > 0 ? (
              <p className="text-[11px] text-muted">
                <span className="font-semibold text-accent">{pendingDispatchCount}</span> ready to dispatch
              </p>
            ) : (
              <p className="text-[11px] text-muted">Live Dispatch &amp; Route Control</p>
            )}
          </div>
        </div>

        {/* Center: 4 Clean Tabs with Animated Underline */}
        <nav
          aria-label="Fleet sections"
          className="order-3 flex w-full items-center gap-1 overflow-x-auto border-t border-line pt-2 md:order-2 md:w-auto md:border-t-0 md:pt-0"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchTab(tab.id)}
                className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  active ? "text-accent" : "text-muted hover:bg-surface-muted/70 hover:text-ink"
                }`}
              >
                <Icon className="size-3.5" />
                <span>{tab.label}</span>
                {typeof tab.count === "number" ? (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                      active ? "bg-accent-soft text-accent" : "bg-surface-muted text-muted"
                    }`}
                  >
                    {tab.count}
                  </span>
                ) : null}
                {active ? (
                  <motion.span
                    layoutId="fleet-active-tab-underline"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className="absolute inset-x-2 -bottom-0.5 h-[2.5px] rounded-full bg-accent"
                  />
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* Right: Live Clock + Telematics Modals + Actions */}
        <div className="order-2 flex flex-wrap items-center gap-2 md:order-3">
          <LiveTelemetryClock timezone={timezone} />

          <button
            type="button"
            onClick={() => setGeofencesOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
          >
            <Radar className="size-3.5 text-sky-600 dark:text-sky-400" />
            <span className="hidden sm:inline">Geofences</span>
          </button>

          <button
            type="button"
            onClick={() => setAlertsOpen(true)}
            className={`relative inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
              alertSummary.open > 0
                ? alertSummary.critical_open > 0
                  ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/45 dark:text-rose-300"
                  : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-300"
                : "border-line bg-surface text-ink hover:bg-surface-muted"
            }`}
          >
            <Bell className="size-3.5" />
            <span className="hidden sm:inline">Live Alerts</span>
            {alertSummary.open > 0 ? (
              <span className="relative flex items-center justify-center">
                <span
                  className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${
                    alertSummary.critical_open > 0 ? "bg-rose-500" : "bg-amber-500"
                  }`}
                />
                <span
                  className={`relative rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none text-white ${
                    alertSummary.critical_open > 0 ? "bg-rose-600" : "bg-amber-600"
                  }`}
                >
                  {alertSummary.open}
                </span>
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={openNewVehicle}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
          >
            <Plus className="size-3.5 text-muted" />
            <span>Vehicle</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateTrip(null)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover cursor-pointer"
          >
            <Plus className="size-3.5" />
            <span>Create Trip</span>
          </button>
        </div>
      </header>

      {/* =====================================================================
       * TAB 1: DISPATCH LIVE MAP WORKSPACE
       * =================================================================== */}
      {activeTab === "dispatch" ? (
        <div className="space-y-3">
          {dispatchError ? (
            <ErrorStateBanner
              title="Live dispatch connection interrupted"
              message={dispatchError}
              onRetry={() => void fetchDispatch()}
              retrying={dispatchLoading}
            />
          ) : null}

          <div className="grid gap-3.5 lg:h-[calc(100vh-188px)] lg:min-h-[620px] lg:grid-cols-[336px_minmax(0,1fr)]">
            {/* LEFT SIDEBAR: Vehicle List */}
            <aside className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs lg:min-h-0">
              {/* Sidebar Header */}
              <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold tracking-tight text-ink">Vehicles</h2>
                  <span className="num rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent">
                    {summary.all}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <ArrowUpDown className="size-3.5 text-faint" />
                  <select
                    aria-label="Sort vehicles"
                    value={dispatchSort}
                    onChange={(e) => setDispatchSort(e.target.value as DispatchSort)}
                    className="h-7 rounded-lg border border-line bg-surface-muted/60 px-2 text-[11px] font-semibold text-ink outline-none focus:border-accent cursor-pointer"
                  >
                    <option value="status">Sort: Status</option>
                    <option value="eta">Sort: ETA</option>
                    <option value="load">Sort: Load</option>
                    <option value="code">Sort: Code</option>
                  </select>
                </div>
              </div>

              {/* Search + Status Filter Pills */}
              <div className="space-y-2.5 border-b border-line px-3 py-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
                  <input
                    type="text"
                    value={dispatchSearch}
                    onChange={(e) => setDispatchSearch(e.target.value)}
                    placeholder="Search vehicle, driver, stop"
                    className="h-8.5 w-full rounded-xl border border-line bg-surface-muted/40 pr-7 pl-8 text-xs text-ink outline-none transition focus:border-accent focus:bg-surface"
                  />
                  {dispatchSearch ? (
                    <button
                      type="button"
                      onClick={() => setDispatchSearch("")}
                      aria-label="Clear search"
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-0.5 text-faint hover:text-ink cursor-pointer"
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      ["all", `All (${summary.all})`],
                      ["in_transit", `In transit (${summary.in_transit})`],
                      ["delayed", `Delayed (${summary.delayed})`],
                      ["idle", `Idle (${summary.idle})`],
                      ["maintenance", `Maintenance (${summary.maintenance})`],
                      ["inactive", `Inactive (${summary.inactive})`],
                    ] as const
                  ).map(([key, label]) => {
                    const active = dispatchFilter === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setDispatchFilter(key)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                          active
                            ? "bg-accent text-accent-ink shadow-2xs"
                            : "bg-surface-muted/70 text-muted hover:bg-surface-muted hover:text-ink"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scrollable Vehicle Cards */}
              <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
                {dispatchLoading && vehicles.length === 0 ? (
                  <div className="space-y-2">
                    {[1, 2, 3, 4].map((i) => (
                      <div key={i} className="h-24 animate-pulse rounded-xl bg-surface-muted" />
                    ))}
                  </div>
                ) : vehicles.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center px-4 py-10 text-center">
                    <div className="mb-3 rounded-2xl bg-accent-soft/50 p-4">
                      <FleetVehicleSvg type="box_truck" color="#6D28D9" size="lg" />
                    </div>
                    <h3 className="text-sm font-bold text-ink">No vehicles in your fleet yet</h3>
                    <p className="mt-1 max-w-[240px] text-xs leading-relaxed text-muted">
                      Add scooters, vans, or trucks to track routes live and dispatch customer orders or stock transfers.
                    </p>
                    <button
                      type="button"
                      onClick={openNewVehicle}
                      className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover cursor-pointer"
                    >
                      <Plus className="size-3.5" />
                      Add Your First Vehicle
                    </button>
                  </div>
                ) : filteredVehicles.length === 0 ? (
                  <div className="py-10 text-center">
                    <p className="text-xs font-semibold text-ink">No vehicles match your filter</p>
                    <button
                      type="button"
                      onClick={() => {
                        setDispatchFilter("all");
                        setDispatchSearch("");
                      }}
                      className="mt-2 text-xs font-semibold text-accent hover:underline cursor-pointer"
                    >
                      Clear filters
                    </button>
                  </div>
                ) : (
                  filteredVehicles.map((v) => {
                    const isSelected = selectedVehicle?.id === v.id;
                    const trip = v.active_trip;
                    const nextStop = getNextStop(trip);
                    const meta = vehicleStatusMeta(v.status);
                    const etaLabel =
                      trip?.status === "on_hold"
                        ? "On hold"
                        : trip?.eta_at
                          ? `ETA ${formatTimeInZone(trip.eta_at, timezone)}`
                          : v.status === "idle"
                            ? "Idle"
                            : v.status === "maintenance"
                              ? "Service"
                              : "Standby";
                    const progressPct = trip
                      ? Math.max(4, Math.min(100, Math.round(trip.progress_pct || 0)))
                      : 0;

                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => {
                          setSelectedVehicleId(v.id);
                          setTelemetryCollapsed(false);
                        }}
                        className={`group w-full rounded-xl border p-3 text-left transition-all cursor-pointer ${
                          isSelected
                            ? "border-accent/45 bg-accent-soft/60 ring-1 ring-accent/20"
                            : "border-line bg-surface hover:border-accent/30 hover:bg-surface-muted/40"
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <div className="shrink-0">
                            <FleetVehicleSvg type={v.vehicle_type} color={v.color_hex} size="sm" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <p className="truncate text-[13px] font-bold tracking-tight text-ink">
                                {v.code}
                              </p>
                              <StatusPill status={v.status} />
                            </div>
                            <p className="mt-0.5 truncate text-[11.5px] font-medium text-muted">
                              {v.assigned_driver_name || "Unassigned"}
                            </p>
                          </div>
                        </div>

                        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex min-w-0 items-center gap-1 text-muted">
                            <MapPin className="size-3 shrink-0 text-faint" />
                            <span className="truncate">
                              {nextStop?.label || v.home_store_name || "Home depot"}
                            </span>
                          </div>
                          <span
                            className={`num shrink-0 font-semibold ${
                              v.status === "delayed"
                                ? "text-amber-600 dark:text-amber-400"
                                : v.status === "in_transit"
                                  ? "text-ink"
                                  : "text-faint"
                            }`}
                          >
                            {etaLabel}
                          </span>
                        </div>

                        {/* Telemetry Source & Freshness + Cold-Chain Micro-Strip */}
                        {(() => {
                          const gpsBadge = getTelemetryBadgeInfo(v);
                          const tempBreached = isColdChainBreached(v);
                          return (
                            <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${gpsBadge.pillClass}`}
                              >
                                <span className={`size-1.5 rounded-full ${gpsBadge.dotClass}`} />
                                <span>{gpsBadge.label}</span>
                              </span>
                              {v.is_cold_chain ? (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                    tempBreached
                                      ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
                                      : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/45 dark:text-sky-300"
                                  }`}
                                >
                                  <Snowflake className="size-2.5" />
                                  {typeof v.last_temp_c === "number" ? `${v.last_temp_c.toFixed(1)}°C` : "Reefer"}
                                </span>
                              ) : null}
                            </div>
                          );
                        })()}

                        {/* Animated Route Progress Bar */}
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${meta.bar}`}
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* RIGHT COLUMN: Live Map + Selected-Vehicle Telemetry Card */}
            <section
              className={
                isMapFullscreen
                  ? "fixed inset-0 z-40 flex flex-col gap-3 bg-bg p-3.5"
                  : "flex min-h-[520px] flex-col gap-3 lg:min-h-0"
              }
            >
              {/* Map Surface */}
              <div className="relative min-h-[340px] flex-1 overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                <FleetDispatchMap
                  googleMapsApiKey={dispatchData?.google_maps_api_key ?? null}
                  regionLabel={regionLabel}
                  center={dispatchData?.center ?? { lat: 12.9716, lng: 77.5946 }}
                  vehicles={vehicles}
                  selectedVehicleId={selectedVehicle?.id ?? null}
                  onSelectVehicle={(id) => {
                    setSelectedVehicleId(id);
                    setTelemetryCollapsed(false);
                  }}
                  showAllRoutes={showAllRoutes}
                  onToggleAllRoutes={() => setShowAllRoutes((prev) => !prev)}
                  isFullscreen={isMapFullscreen}
                  onToggleFullscreen={() => setIsMapFullscreen((prev) => !prev)}
                  darkMode={isDark}
                />
              </div>

              {/* Bottom Selected-Vehicle Telemetry Card */}
              <AnimatePresence mode="wait">
                {selectedVehicle ? (
                  <motion.div
                    key={selectedVehicle.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className="rounded-2xl border border-line bg-surface shadow-2xs"
                  >
                    {/* Telemetry Header Row */}
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <FleetVehicleSvg
                          type={selectedVehicle.vehicle_type}
                          color={selectedVehicle.color_hex}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-bold tracking-tight text-ink">
                              {selectedVehicle.code}
                            </h3>
                            <StatusPill status={selectedVehicle.status} />
                            {(() => {
                              const gpsBadge = getTelemetryBadgeInfo(selectedVehicle);
                              return (
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${gpsBadge.pillClass}`}
                                >
                                  <span className={`size-1.5 rounded-full ${gpsBadge.dotClass}`} />
                                  <span>{gpsBadge.label}</span>
                                </span>
                              );
                            })()}
                            {selectedVehicle.active_trip?.trip_number ? (
                              <span className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[10.5px] font-semibold text-muted">
                                {selectedVehicle.active_trip.trip_number}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-muted">
                            {VEHICLE_TYPE_META[selectedVehicle.vehicle_type]?.label ??
                              selectedVehicle.vehicle_type}{" "}
                            · {selectedVehicle.assigned_driver_name || "Unassigned driver"}
                            {selectedVehicle.registration_number
                              ? ` · ${selectedVehicle.registration_number}`
                              : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setPlaybackTarget({
                              trip: selectedVehicle.active_trip,
                              vehicle: selectedVehicle,
                            })
                          }
                          className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/45 hover:bg-accent-soft/50 hover:text-accent cursor-pointer"
                        >
                          <History className="size-3.5 text-accent" />
                          <span>Route Playback</span>
                        </button>

                        {selectedVehicle.active_trip ? (
                          <button
                            type="button"
                            onClick={() => setEditingTrip(selectedVehicle.active_trip)}
                            className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover cursor-pointer"
                          >
                            <Route className="size-3.5" />
                            <span>Update trip</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openCreateTrip(selectedVehicle.id)}
                            className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover cursor-pointer"
                          >
                            <Plus className="size-3.5" />
                            <span>Assign Trip</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditVehicle(selectedVehicle)}
                          title="Edit vehicle details"
                          aria-label="Edit vehicle details"
                          className="flex size-8.5 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
                        >
                          <Pencil className="size-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setTelemetryCollapsed((c) => !c)}
                          title={telemetryCollapsed ? "Expand telemetry" : "Collapse telemetry"}
                          aria-label={telemetryCollapsed ? "Expand telemetry" : "Collapse telemetry"}
                          className="flex size-8.5 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
                        >
                          {telemetryCollapsed ? (
                            <ChevronUp className="size-4" />
                          ) : (
                            <ChevronDown className="size-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Collapsible Telemetry Metrics + Horizontal Multi-Stop Stepper */}
                    {!telemetryCollapsed ? (
                      <div className="space-y-3.5 border-t border-line px-4 py-3.5">
                        {/* Expanded Hardware Telematics Metrics Grid */}
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
                          <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-surface-muted/35 px-2.5 py-2">
                            <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                              <Clock className="size-3.5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[10px] font-medium text-muted">ETA</p>
                              <p className="num truncate text-xs font-bold text-ink">
                                {selectedVehicle.active_trip?.status === "on_hold"
                                  ? "On hold"
                                  : selectedVehicle.active_trip?.eta_at
                                    ? formatTimeInZone(selectedVehicle.active_trip.eta_at, timezone)
                                    : "Standby"}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-surface-muted/35 px-2.5 py-2">
                            <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                              <Navigation className="size-3.5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[10px] font-medium text-muted">Dist. left</p>
                              <p className="num truncate text-xs font-bold text-ink">
                                {selectedVehicle.active_trip
                                  ? `${Number(selectedVehicle.active_trip.remaining_distance_km || 0).toFixed(1)} km`
                                  : "0.0 km"}
                              </p>
                            </div>
                          </div>

                          {(() => {
                            const overspeed = Boolean(
                              selectedVehicle.speed_limit_kmh &&
                                selectedVehicle.last_speed_kmh > selectedVehicle.speed_limit_kmh,
                            );
                            return (
                              <div
                                className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 ${
                                  overspeed
                                    ? "border-rose-300 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/45"
                                    : "border-line/80 bg-surface-muted/35"
                                }`}
                              >
                                <div
                                  className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${
                                    overspeed
                                      ? "bg-rose-200/80 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300"
                                      : "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                                  }`}
                                >
                                  <Gauge className="size-3.5" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-[10px] font-medium text-muted">Live Speed</p>
                                  <p
                                    className={`num truncate text-xs font-bold ${
                                      overspeed ? "text-rose-700 dark:text-rose-300" : "text-ink"
                                    }`}
                                  >
                                    {Math.round(selectedVehicle.last_speed_kmh || 0)} km/h
                                  </p>
                                </div>
                              </div>
                            );
                          })()}

                          <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-surface-muted/35 px-2.5 py-2">
                            <div
                              className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${
                                selectedVehicle.last_ignition_on === true
                                  ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  : "bg-surface-muted text-muted"
                              }`}
                            >
                              <Power className="size-3.5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[10px] font-medium text-muted">Ignition</p>
                              <p
                                className={`truncate text-xs font-bold ${
                                  selectedVehicle.last_ignition_on === true
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-ink"
                                }`}
                              >
                                {selectedVehicle.last_ignition_on === true
                                  ? "ON"
                                  : selectedVehicle.last_ignition_on === false
                                    ? "OFF"
                                    : "—"}
                              </p>
                            </div>
                          </div>

                          {(() => {
                            const tempBreached = isColdChainBreached(selectedVehicle);
                            const doorOpen = selectedVehicle.last_door_open === true;
                            return (
                              <div
                                className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 ${
                                  tempBreached
                                    ? "border-rose-300 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/45"
                                    : "border-line/80 bg-surface-muted/35"
                                }`}
                              >
                                <div
                                  className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${
                                    tempBreached
                                      ? "bg-rose-200/80 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300"
                                      : "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300"
                                  }`}
                                >
                                  {doorOpen ? <DoorOpen className="size-3.5" /> : <Snowflake className="size-3.5" />}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-[10px] font-medium text-muted">
                                    {doorOpen ? "Temp · Door OPEN" : "Cold-Chain"}
                                  </p>
                                  <p
                                    className={`num truncate text-xs font-bold ${
                                      tempBreached ? "text-rose-700 dark:text-rose-300" : "text-ink"
                                    }`}
                                  >
                                    {typeof selectedVehicle.last_temp_c === "number"
                                      ? `${selectedVehicle.last_temp_c.toFixed(1)}°C`
                                      : selectedVehicle.is_cold_chain
                                        ? "Awaiting"
                                        : "Ambient"}
                                  </p>
                                </div>
                              </div>
                            );
                          })()}

                          <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-surface-muted/35 px-2.5 py-2">
                            <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                              <Package className="size-3.5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[10px] font-medium text-muted">Load / Odo</p>
                              <p className="num truncate text-xs font-bold text-ink">
                                {typeof selectedVehicle.last_odometer_km === "number"
                                  ? `${Math.round(selectedVehicle.last_odometer_km).toLocaleString()} km`
                                  : `${Math.round(selectedVehicle.current_load_kg || 0).toLocaleString()} kg`}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-surface-muted/35 px-2.5 py-2">
                            <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                              <Battery className="size-3.5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[10px] font-medium text-muted">Battery</p>
                              <p className="num truncate text-xs font-bold text-ink">
                                {typeof selectedVehicle.last_battery_v === "number"
                                  ? `${selectedVehicle.last_battery_v.toFixed(1)}V`
                                  : "—"}
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Horizontal Multi-Stop Stepper */}
                        {selectedVehicle.active_trip &&
                        selectedVehicle.active_trip.stops.length > 0 ? (
                          <div className="overflow-x-auto pb-1">
                            <HorizontalStopStepper
                              stops={selectedVehicle.active_trip.stops}
                              timezone={timezone}
                            />
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-line bg-surface-muted/30 px-3.5 py-2.5 text-xs">
                            <div className="flex items-center gap-2 text-muted">
                              <MapPin className="size-3.5 text-accent" />
                              <span>
                                Parked at{" "}
                                <strong className="text-ink">
                                  {selectedVehicle.home_store_name || "Home Depot"}
                                </strong>{" "}
                                ·{" "}
                                <span className="num font-semibold text-ink">
                                  {Math.round(selectedVehicle.free_capacity_kg || 0).toLocaleString()} kg
                                </span>{" "}
                                free capacity
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => openCreateTrip(selectedVehicle.id)}
                              className="text-xs font-semibold text-accent hover:underline cursor-pointer"
                            >
                              Dispatch orders or transfers →
                            </button>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </section>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
       * TAB 2: TRIPS SCHEDULE
       * =================================================================== */}
      {activeTab === "trips" ? (
        <div className="space-y-3.5">
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-4 shadow-2xs">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                {regionLabel}
              </p>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight text-ink">Trip schedule</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => switchTab("dispatch")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
              >
                <MapIcon className="size-3.5 text-muted" />
                <span>Dispatch map</span>
              </button>
              <button
                type="button"
                onClick={() => void fetchTrips()}
                title="Refresh trips"
                className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <RefreshCw className={`size-3.5 ${tripsLoading ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={() => openCreateTrip(null)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover cursor-pointer"
              >
                <Plus className="size-3.5" />
                <span>Create Trip</span>
              </button>
            </div>
          </div>

          {tripsError ? (
            <ErrorStateBanner
              title="Could not load trip schedule"
              message={tripsError}
              onRetry={() => void fetchTrips()}
              retrying={tripsLoading}
            />
          ) : null}

          {/* Filters + Search */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-2xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", `All (${tripCounts.all})`],
                  ["in_transit", `In transit (${tripCounts.in_transit})`],
                  ["delayed", `Delayed (${tripCounts.delayed})`],
                  ["planned", `Planned (${tripCounts.planned})`],
                  ["on_hold", `On hold (${tripCounts.on_hold})`],
                  ["completed", `Completed (${tripCounts.completed})`],
                  ["cancelled", `Cancelled (${tripCounts.cancelled})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTripFilter(key)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    tripFilter === key
                      ? "bg-accent text-accent-ink shadow-2xs"
                      : "bg-surface-muted/70 text-muted hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-faint" />
              <input
                type="text"
                value={tripSearch}
                onChange={(e) => setTripSearch(e.target.value)}
                placeholder="Search trip #, vehicle, stop..."
                className="h-9 w-full rounded-xl border border-line bg-surface-muted/40 pr-3 pl-8.5 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
              />
            </div>
          </div>

          {/* High-Density Schedule Table */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/45 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-4 py-3">Vehicle</th>
                    <th className="px-4 py-3">Route &amp; stops</th>
                    <th className="px-4 py-3">Load</th>
                    <th className="px-4 py-3">ETA</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70 text-xs">
                  {tripsLoading && trips.length === 0 ? (
                    [1, 2, 3, 4].map((i) => (
                      <tr key={i}>
                        <td colSpan={6} className="px-4 py-3">
                          <div className="h-12 animate-pulse rounded-xl bg-surface-muted" />
                        </td>
                      </tr>
                    ))
                  ) : filteredTrips.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-14 text-center">
                        <Route className="mx-auto mb-2.5 size-8 text-faint" />
                        <p className="text-sm font-bold text-ink">No trips found</p>
                        <p className="mt-1 text-xs text-muted">
                          Create a multi-stop route to dispatch online orders and inter-branch stock transfers.
                        </p>
                        <button
                          type="button"
                          onClick={() => openCreateTrip(null)}
                          className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover cursor-pointer"
                        >
                          <Plus className="size-3.5" />
                          Create Trip
                        </button>
                      </td>
                    </tr>
                  ) : (
                    filteredTrips.map((trip) => {
                      const vType: FleetVehicleType = trip.vehicle_type ?? "box_truck";
                      const sortedStops = [...(trip.stops ?? [])].sort((a, b) => a.sequence - b.sequence);
                      const etaText =
                        trip.status === "completed"
                          ? "Completed"
                          : trip.status === "on_hold"
                            ? "On hold"
                            : trip.eta_at
                              ? `ETA ${formatTimeInZone(trip.eta_at, timezone)}`
                              : "Scheduled";

                      return (
                        <tr key={trip.id} className="transition hover:bg-surface-muted/35">
                          {/* Vehicle */}
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-2.5">
                              <FleetVehicleSvg
                                type={vType}
                                color={trip.vehicle_color_hex || "#6D28D9"}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="font-bold text-ink">
                                  {trip.vehicle_code || "Vehicle"}
                                </p>
                                <p className="font-mono text-[11px] text-muted">
                                  {trip.trip_number}
                                </p>
                                {trip.driver_name ? (
                                  <p className="text-[11px] text-faint">{trip.driver_name}</p>
                                ) : null}
                              </div>
                            </div>
                          </td>

                          {/* Route & Stops: Sparkmap + Color-coded Horizontal Stop Timeline */}
                          <td className="px-4 py-3.5">
                            {(() => {
                              const liveVeh = vehiclesById.get(trip.vehicle_id);
                              const vehiclePos =
                                liveVeh &&
                                typeof liveVeh.last_lat === "number" &&
                                typeof liveVeh.last_lng === "number"
                                  ? { lat: liveVeh.last_lat, lng: liveVeh.last_lng }
                                  : null;
                              return (
                                <div className="flex items-center gap-3.5">
                                  <div className="shrink-0">
                                    <FleetRouteSparkmap
                                      stops={sortedStops}
                                      polyline={trip.route_polyline}
                                      status={trip.status}
                                      vehiclePos={vehiclePos}
                                    />
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {sortedStops.length === 0 ? (
                                      <span className="text-muted">No stops</span>
                                    ) : (
                                      sortedStops.map((stop, idx) => (
                                        <div key={stop.id} className="flex items-center gap-1.5">
                                          <TripStopBadge stop={stop} timezone={timezone} />
                                          {idx < sortedStops.length - 1 ? (
                                            <span className="text-faint">→</span>
                                          ) : null}
                                        </div>
                                      ))
                                    )}
                                  </div>
                                </div>
                              );
                            })()}
                          </td>

                          {/* Load */}
                          <td className="px-4 py-3.5">
                            <p className="num font-bold text-ink">
                              {Math.round(trip.total_load_kg || 0).toLocaleString()} kg
                            </p>
                            <div className="mt-1 flex items-center gap-1.5">
                              <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-semibold text-muted">
                                {sortedStops.length} {sortedStops.length === 1 ? "stop" : "stops"}
                              </span>
                              <span className="text-[10.5px] capitalize text-faint">
                                {trip.trip_kind === "branch_replenishment"
                                  ? "Replenish"
                                  : trip.trip_kind === "mixed"
                                    ? "Mixed"
                                    : "Delivery"}
                              </span>
                            </div>
                          </td>

                          {/* ETA */}
                          <td className="px-4 py-3.5">
                            <p
                              className={`num font-semibold ${
                                trip.status === "delayed"
                                  ? "text-amber-600 dark:text-amber-400"
                                  : trip.status === "completed"
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-ink"
                              }`}
                            >
                              {etaText}
                            </p>
                            {trip.remaining_distance_km > 0 && trip.status !== "completed" ? (
                              <p className="num text-[11px] text-muted">
                                {Number(trip.remaining_distance_km).toFixed(1)} km left
                              </p>
                            ) : trip.total_distance_km > 0 ? (
                              <p className="num text-[11px] text-faint">
                                {Number(trip.total_distance_km).toFixed(1)} km total
                              </p>
                            ) : null}
                          </td>

                          {/* Status */}
                          <td className="px-4 py-3.5">
                            <StatusPill status={trip.status} />
                          </td>

                          {/* Action */}
                          <td className="px-4 py-3.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {["in_transit", "delayed", "planned", "on_hold"].includes(trip.status) ? (
                                <button
                                  type="button"
                                  onClick={() => jumpToVehicleOnMap(trip.vehicle_id)}
                                  title="Locate on dispatch map"
                                  aria-label="Locate on dispatch map"
                                  className="inline-flex size-8 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-accent/40 hover:text-accent cursor-pointer"
                                >
                                  <MapPin className="size-3.5" />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() =>
                                  setPlaybackTarget({
                                    trip,
                                    vehicle: vehiclesById.get(trip.vehicle_id) ?? null,
                                  })
                                }
                                title="Route Playback"
                                aria-label={`Route playback for ${trip.trip_number}`}
                                className="inline-flex size-8 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-accent/40 hover:bg-accent-soft/50 hover:text-accent cursor-pointer"
                              >
                                <History className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingTrip(trip)}
                                title="Update trip"
                                aria-label={`Update trip ${trip.trip_number}`}
                                className="inline-flex size-8 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-accent/40 hover:bg-accent-soft/50 hover:text-accent cursor-pointer"
                              >
                                <Pencil className="size-3.5" />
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
          </div>
        </div>
      ) : null}

      {/* =====================================================================
       * TAB 3: DRIVERS ROSTER
       * =================================================================== */}
      {activeTab === "drivers" ? (
        <div className="space-y-3.5">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-4 shadow-2xs">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                {regionLabel}
              </p>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight text-ink">Driver roster</h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void fetchDrivers()}
                title="Refresh drivers"
                className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <RefreshCw className={`size-3.5 ${driversLoading ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={() => switchTab("dispatch")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover cursor-pointer"
              >
                <MapIcon className="size-3.5" />
                <span>Dispatch map</span>
              </button>
            </div>
          </div>

          {driversError ? (
            <ErrorStateBanner
              title="Could not load driver roster"
              message={driversError}
              onRetry={() => void fetchDrivers()}
              retrying={driversLoading}
            />
          ) : null}

          {/* Filters + Search */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-2xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", `All (${driverCounts.all})`],
                  ["in_transit", `In transit (${driverCounts.in_transit})`],
                  ["delayed", `Delayed (${driverCounts.delayed})`],
                  ["idle", `Idle (${driverCounts.idle})`],
                  ["unassigned", `Unassigned (${driverCounts.unassigned})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDriverFilter(key)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    driverFilter === key
                      ? "bg-accent text-accent-ink shadow-2xs"
                      : "bg-surface-muted/70 text-muted hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-faint" />
              <input
                type="text"
                value={driverSearch}
                onChange={(e) => setDriverSearch(e.target.value)}
                placeholder="Search driver, phone, vehicle..."
                className="h-9 w-full rounded-xl border border-line bg-surface-muted/40 pr-3 pl-8.5 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
              />
            </div>
          </div>

          {/* Driver Roster Table */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/45 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-4 py-3">Driver</th>
                    <th className="px-4 py-3">Assigned vehicle</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Speed</th>
                    <th className="px-4 py-3">Free capacity</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70 text-xs">
                  {driversLoading && drivers.length === 0 ? (
                    [1, 2, 3, 4].map((i) => (
                      <tr key={i}>
                        <td colSpan={6} className="px-4 py-3">
                          <div className="h-12 animate-pulse rounded-xl bg-surface-muted" />
                        </td>
                      </tr>
                    ))
                  ) : filteredDrivers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-14 text-center">
                        <Users className="mx-auto mb-2.5 size-8 text-faint" />
                        <p className="text-sm font-bold text-ink">No drivers found</p>
                        <p className="mt-1 text-xs text-muted">
                          Add delivery staff under Team → Staff to assign them to fleet vehicles.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredDrivers.map((row) => {
                      const freePct =
                        row.max_load_kg > 0
                          ? Math.round((row.free_capacity_kg / row.max_load_kg) * 100)
                          : 0;
                      const vehicleClassLabel = row.assigned_vehicle
                        ? VEHICLE_TYPE_META[row.assigned_vehicle.vehicle_type]?.label ??
                          row.assigned_vehicle.vehicle_type
                        : "Available driver";

                      return (
                        <tr key={row.driver_id} className="transition hover:bg-surface-muted/35">
                          {/* Driver */}
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-3">
                              <div
                                className={`flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarToneFor(row.driver_id || row.name)}`}
                              >
                                {row.initials}
                              </div>
                              <div className="min-w-0">
                                <p className="truncate font-bold text-ink">{row.name}</p>
                                <p className="truncate text-[11px] text-muted">
                                  {vehicleClassLabel}
                                  {row.phone ? ` · ${row.phone}` : ""}
                                </p>
                              </div>
                            </div>
                          </td>

                          {/* Assigned Vehicle */}
                          <td className="px-4 py-3.5">
                            {row.assigned_vehicle ? (
                              <div className="flex items-center gap-2.5">
                                <FleetVehicleSvg
                                  type={row.assigned_vehicle.vehicle_type}
                                  color={row.assigned_vehicle.color_hex}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <p className="font-bold text-ink">{row.assigned_vehicle.code}</p>
                                  <p className="truncate text-[11px] text-muted">
                                    {row.assigned_vehicle.name}
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <span className="inline-flex items-center rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-faint">
                                Unassigned
                              </span>
                            )}
                          </td>

                          {/* Status */}
                          <td className="px-4 py-3.5">
                            <StatusPill status={row.status} />
                          </td>

                          {/* Speed */}
                          <td className="px-4 py-3.5">
                            <span className="num font-semibold text-ink">
                              {Math.round(row.speed_kmh || 0)} km/h
                            </span>
                          </td>

                          {/* Free Capacity: kg + 10-segment capacity micro-bar */}
                          <td className="px-4 py-3.5">
                            {row.assigned_vehicle ? (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="num font-semibold text-ink">
                                    {Math.round(row.free_capacity_kg || 0).toLocaleString()} kg
                                  </span>
                                  <span className="num text-[10px] text-faint">
                                    /{Math.round(row.max_load_kg || 0).toLocaleString()}
                                  </span>
                                </div>
                                <SegmentedGauge pct={freePct} />
                              </div>
                            ) : (
                              <span className="text-faint">—</span>
                            )}
                          </td>

                          {/* Action: Reassign */}
                          <td className="px-4 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => setReassignDriver(row)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/45 hover:bg-accent-soft/50 hover:text-accent cursor-pointer"
                            >
                              <ArrowLeftRight className="size-3.5" />
                              <span>Reassign</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
       * TAB 4: PERFORMANCE ANALYTICS (ECharts)
       * =================================================================== */}
      {activeTab === "performance" ? (
        <div className="space-y-4">
          {/* Header + Period Selector + Export CSV */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-4 shadow-2xs">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                {regionLabel}
              </p>
              <h2 className="mt-0.5 text-lg font-bold tracking-tight text-ink">
                Fleet performance
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-xl border border-line bg-surface-muted/50 p-1">
                {(["7d", "14d", "30d"] as const).map((period) => (
                  <button
                    key={period}
                    type="button"
                    onClick={() => setPerfPeriod(period)}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                      perfPeriod === period
                        ? "bg-accent text-accent-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    {period}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleExportPerformanceCsv}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
              >
                <Download className="size-3.5 text-muted" />
                <span>Export CSV</span>
              </button>

              <button
                type="button"
                onClick={() => void fetchPerformance(perfPeriod)}
                title="Refresh performance"
                className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <RefreshCw className={`size-3.5 ${perfLoading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          {perfError ? (
            <ErrorStateBanner
              title="Could not load fleet analytics"
              message={perfError}
              onRetry={() => void fetchPerformance(perfPeriod)}
              retrying={perfLoading}
            />
          ) : null}

          {/* 5 Clean KPI Tiles */}
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            <PerfKpiTile
              label="On-Time Delivery"
              value={`${Math.round(perfData?.kpis.on_time_pct ?? 0)}%`}
              sub={`${perfData?.kpis.completed_trips_count ?? 0} completed trips`}
              icon={CheckCircle2}
              accentClass="bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
              loading={perfLoading && !perfData}
            />
            <PerfKpiTile
              label="Fleet Utilization"
              value={`${Math.round(perfData?.kpis.active_utilization_pct ?? 0)}%`}
              sub={`${perfData?.kpis.avg_load_factor_pct ?? 0}% avg load factor`}
              icon={Gauge}
              accentClass="bg-accent-soft text-accent"
              loading={perfLoading && !perfData}
            />
            <PerfKpiTile
              label="Avg Trip Time"
              value={`${Math.round(perfData?.kpis.avg_trip_minutes ?? 0)} min`}
              sub={`${perfData?.kpis.active_trips_count ?? 0} active now`}
              icon={Timer}
              accentClass="bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"
              loading={perfLoading && !perfData}
            />
            <PerfKpiTile
              label="Total Distance"
              value={`${Math.round(perfData?.kpis.total_distance_km ?? 0).toLocaleString()} km`}
              sub={`Last ${perfPeriod.replace("d", " days")}`}
              icon={Navigation}
              accentClass="bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
              loading={perfLoading && !perfData}
            />
            <PerfKpiTile
              label="Delayed Stops"
              value={String(perfData?.kpis.delayed_stops_count ?? 0)}
              sub="Requires dispatch watch"
              icon={AlertTriangle}
              accentClass="bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
              loading={perfLoading && !perfData}
            />
          </div>

          {/* Row 1 Charts: On-Time vs Delayed Trend + Delivery vs Replenishment Split */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-8">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-ink">On-Time vs Delayed Trips Trend</h3>
                  <p className="text-xs text-muted">
                    Daily completed trips stacked by punctuality alongside total distance
                  </p>
                </div>
              </div>
              {perfLoading && !perfData ? (
                <div className="h-[280px] animate-pulse rounded-xl bg-surface-muted" />
              ) : (
                <Chart option={trendChartOption} height={280} />
              )}
            </div>

            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-4">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-ink">Last-Mile vs Branch Replenishment</h3>
                <p className="text-xs text-muted">
                  Share of customer deliveries, inter-branch transfers, and mixed trips
                </p>
              </div>
              {perfLoading && !perfData ? (
                <div className="h-[280px] animate-pulse rounded-xl bg-surface-muted" />
              ) : (
                <Chart option={tripKindChartOption} height={280} />
              )}
            </div>
          </div>

          {/* Row 2: Utilization by Vehicle Type + Driver On-Time Leaderboard */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-5">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-ink">Fleet Utilization by Vehicle Type</h3>
                <p className="text-xs text-muted">
                  Active deployment percentage across each vehicle class
                </p>
              </div>
              {perfLoading && !perfData ? (
                <div className="h-[260px] animate-pulse rounded-xl bg-surface-muted" />
              ) : (
                <Chart option={utilizationChartOption} height={260} />
              )}
            </div>

            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs lg:col-span-7">
              <div className="border-b border-line px-5 py-4">
                <h3 className="text-sm font-bold text-ink">Driver On-Time Leaderboard</h3>
                <p className="text-xs text-muted">
                  Top-performing drivers ranked by on-time stop completion
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      <th className="px-4 py-2.5">Driver</th>
                      <th className="px-4 py-2.5">Vehicle</th>
                      <th className="px-4 py-2.5 text-right">Trips</th>
                      <th className="px-4 py-2.5 text-right">Stops</th>
                      <th className="px-4 py-2.5 text-right">Distance</th>
                      <th className="px-4 py-2.5 text-right">On-Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {(perfData?.driver_leaderboard ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-muted">
                          Complete trips during this period to populate the driver leaderboard.
                        </td>
                      </tr>
                    ) : (
                      (perfData?.driver_leaderboard ?? []).map((row, idx) => (
                        <tr key={row.driver_id} className="hover:bg-surface-muted/35">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                                  idx === 0
                                    ? "bg-accent text-accent-ink"
                                    : "bg-surface-muted text-muted"
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <span className="font-semibold text-ink">{row.name}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-muted">
                            {row.vehicle_code ?? "Unassigned"}
                          </td>
                          <td className="num px-4 py-3 text-right font-semibold text-ink">
                            {row.trips_completed}
                          </td>
                          <td className="num px-4 py-3 text-right text-muted">
                            {row.stops_completed}
                          </td>
                          <td className="num px-4 py-3 text-right text-muted">
                            {Math.round(row.distance_km)} km
                          </td>
                          <td className="px-4 py-3 text-right">
                            <span
                              className={`num inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                row.on_time_pct >= 90
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                  : row.on_time_pct >= 75
                                    ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                              }`}
                            >
                              {Math.round(row.on_time_pct)}%
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
       * INTERACTIVE MODALS
       * =================================================================== */}
      <VehicleModal
        open={vehicleModalOpen}
        vehicle={editingVehicle}
        stores={stores}
        drivers={drivers}
        onClose={handleCloseVehicleModal}
        onSaved={refreshAllVisible}
      />

      <CreateTripModal
        open={createTripOpen}
        vehicles={vehicles}
        drivers={drivers}
        stores={stores}
        preselectedVehicleId={createTripVehicleId}
        onClose={handleCloseCreateTrip}
        onCreated={refreshAllVisible}
      />

      <UpdateTripModal
        open={Boolean(editingTrip)}
        trip={editingTrip}
        vehicles={vehicles}
        drivers={drivers}
        timezone={timezone}
        onClose={() => setEditingTrip(null)}
        onUpdated={refreshAllVisible}
      />

      <ReassignDriverModal
        open={Boolean(reassignDriver)}
        driver={reassignDriver}
        vehicles={vehicles}
        trips={trips}
        onClose={() => setReassignDriver(null)}
        onReassigned={refreshAllVisible}
      />

      <GeofencesModal
        open={geofencesOpen}
        defaultCenter={defaultCenter}
        stores={stores}
        onClose={handleCloseGeofences}
      />

      <FleetAlertsModal
        open={alertsOpen}
        timezone={timezone}
        initialSummary={alertSummary}
        onClose={handleCloseAlerts}
        onFocusOnMap={jumpToVehicleOnMap}
        onSummaryChange={handleAlertSummaryChange}
      />

      <TripPlaybackModal
        open={Boolean(playbackTarget)}
        trip={playbackTarget?.trip ?? null}
        vehicle={playbackTarget?.vehicle ?? null}
        timezone={timezone}
        onClose={() => setPlaybackTarget(null)}
      />
    </div>
  );
}

/* ============================================================================
 * SUBCOMPONENTS: Horizontal Multi-Stop Stepper, Trip Stop Badge, Perf KPI Tile
 * ========================================================================== */

function HorizontalStopStepper({
  stops,
  timezone,
}: {
  stops: FleetTripStopDto[];
  timezone: string;
}) {
  const sorted = [...stops].sort((a, b) => a.sequence - b.sequence);
  const firstActiveIdx = sorted.findIndex((s) =>
    ["en_route", "arrived", "delayed", "pending", "on_hold"].includes(s.status),
  );

  return (
    <div className="flex min-w-max items-start gap-0 px-1 pt-1">
      {sorted.map((stop, idx) => {
        const isCompleted = stop.status === "completed";
        const isDelayed = stop.status === "delayed";
        const isSkipped = stop.status === "skipped";
        const isNext = idx === firstActiveIdx;
        const isLast = idx === sorted.length - 1;

        const nextLegCompleted = isCompleted && idx < sorted.length - 1;
        const nextLegDelayed = isDelayed && idx < sorted.length - 1;

        const subText = isCompleted
          ? stop.completed_at
            ? `Done · ${formatTimeInZone(stop.completed_at, timezone)}`
            : "Completed"
          : isDelayed
            ? stop.eta_at
              ? `Delayed · ${formatTimeInZone(stop.eta_at, timezone)}`
              : "Delayed"
            : isNext
              ? stop.eta_at
                ? `Next · ${formatTimeInZone(stop.eta_at, timezone)}`
                : stop.status === "arrived"
                  ? "Arrived"
                  : "En route"
              : isSkipped
                ? "Skipped"
                : stop.eta_at
                  ? formatTimeInZone(stop.eta_at, timezone)
                  : "Pending";

        return (
          <div key={stop.id} className="flex items-start">
            <div className="flex w-[140px] flex-col items-start">
              <div className="flex w-full items-center">
                <div className="relative flex items-center justify-center">
                  {isNext ? (
                    <span
                      className={`absolute inline-flex size-7 animate-ping rounded-full opacity-30 ${
                        isDelayed ? "bg-amber-500" : "bg-accent"
                      }`}
                    />
                  ) : null}
                  <span
                    className={`relative flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold transition ${
                      isCompleted
                        ? "bg-accent text-accent-ink"
                        : isDelayed
                          ? "bg-amber-500 text-white"
                          : isNext
                            ? "border-2 border-accent bg-accent-soft text-accent"
                            : isSkipped
                              ? "border border-line bg-surface-muted text-faint line-through"
                              : "border border-line bg-surface text-muted"
                    }`}
                  >
                    {isCompleted ? <Check className="size-3.5" /> : idx + 1}
                  </span>
                </div>

                {!isLast ? (
                  <div className="mx-1.5 h-[2.5px] flex-1 overflow-hidden rounded-full bg-line">
                    <div
                      className={`h-full transition-all duration-500 ${
                        nextLegCompleted
                          ? "w-full bg-accent"
                          : nextLegDelayed
                            ? "w-1/2 bg-amber-500"
                            : isNext
                              ? "w-1/2 bg-accent/60"
                              : "w-0"
                      }`}
                    />
                  </div>
                ) : null}
              </div>

              <div className="mt-1.5 pr-3">
                <p
                  title={stop.label}
                  className={`truncate text-[11.5px] font-semibold max-w-[132px] ${
                    isSkipped ? "text-faint line-through" : "text-ink"
                  }`}
                >
                  {stop.label}
                </p>
                <p
                  className={`num text-[10.5px] font-medium ${
                    isCompleted
                      ? "text-emerald-600 dark:text-emerald-400"
                      : isDelayed
                        ? "text-amber-600 dark:text-amber-400"
                        : isNext
                          ? "text-accent font-semibold"
                          : "text-muted"
                  }`}
                >
                  {subText}
                </p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TripStopBadge({
  stop,
  timezone,
}: {
  stop: FleetTripStopDto;
  timezone: string;
}) {
  const status: FleetStopStatus = stop.status;
  let classes =
    "border-line bg-surface-muted/60 text-muted";
  let suffix = stop.eta_at ? formatTimeInZone(stop.eta_at, timezone) : "";

  if (status === "completed") {
    classes =
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300";
    suffix = "Done";
  } else if (status === "delayed") {
    classes =
      "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-300";
    suffix = stop.eta_at ? formatTimeInZone(stop.eta_at, timezone) : "Delayed";
  } else if (status === "en_route" || status === "arrived") {
    classes = "border-accent/30 bg-accent-soft text-accent";
    suffix = stop.eta_at ? formatTimeInZone(stop.eta_at, timezone) : "Active";
  } else if (status === "on_hold") {
    suffix = "On hold";
  } else if (status === "skipped") {
    suffix = "Skipped";
  }

  return (
    <span
      title={stop.address ? `${stop.label} — ${stop.address}` : stop.label}
      className={`inline-flex max-w-[175px] items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${classes}`}
    >
      {status === "completed" ? <Check className="size-3 shrink-0" /> : null}
      <span className="truncate font-semibold">{stop.label}</span>
      {suffix ? <span className="num shrink-0 opacity-80">· {suffix}</span> : null}
    </span>
  );
}

function PerfKpiTile({
  label,
  value,
  sub,
  icon: Icon,
  accentClass,
  loading,
}: {
  label: string;
  value: string;
  sub: string;
  icon: typeof CheckCircle2;
  accentClass: string;
  loading?: boolean;
}) {
  return (
    <article className="flex items-start justify-between gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted">{label}</p>
        {loading ? (
          <div className="mt-2 h-7 w-20 animate-pulse rounded-lg bg-surface-muted" />
        ) : (
          <p className="num mt-1 text-2xl font-bold tracking-tight text-ink">{value}</p>
        )}
        <p className="mt-1 truncate text-[11px] text-faint">{sub}</p>
      </div>
      <div className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${accentClass}`}>
        <Icon className="size-5" />
      </div>
    </article>
  );
}
