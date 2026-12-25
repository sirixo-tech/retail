"use client";

import { confirmAction, ErrorStateBanner, Modal, notify, StatusBadge } from "@selfx/ui";
import {
  Activity,
  AlertTriangle,
  Battery,
  Bell,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Crosshair,
  DoorOpen,
  Flame,
  Gauge,
  Hexagon,
  History,
  MapPin,
  Pause,
  Pencil,
  Play,
  Plus,
  Power,
  Radar,
  RefreshCw,
  RotateCcw,
  Route,
  Satellite,
  ShieldAlert,
  SkipBack,
  SkipForward,
  Snowflake,
  Thermometer,
  Trash2,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { decodePolyline } from "@/components/fleet/fleet-dispatch-map";
import type {
  FleetAlert,
  FleetAlertSeverity,
  FleetAlertsPayload,
  FleetAlertStatus,
  FleetAlertType,
  FleetGeofence,
  FleetGeofenceShape,
  FleetGeofenceZoneType,
  FleetTripDto,
  FleetVehicleDto,
  TripPlaybackPayload,
  TripPlaybackPoint,
  TripPlaybackStats,
  VehicleHistoryPayload,
} from "@/components/fleet/types";
import { fleetApiRequest, formatTimeInZone, type FleetStoreOption } from "./fleet-modals";

/* ============================================================================
 * 1. GEOFENCES MANAGER MODAL (Gradient Modal tone="info")
 * ========================================================================== */

const ZONE_TYPES: Array<{ value: FleetGeofenceZoneType; label: string; badge: string }> = [
  { value: "depot", label: "Depot", badge: "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/45 dark:text-indigo-300" },
  { value: "warehouse", label: "Warehouse", badge: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900/60 dark:bg-violet-950/45 dark:text-violet-300" },
  { value: "delivery_zone", label: "Delivery Zone", badge: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300" },
  { value: "restricted", label: "Restricted", badge: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/45 dark:text-rose-300" },
  { value: "customer_hub", label: "Customer Hub", badge: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/45 dark:text-sky-300" },
];

type PolygonPointRow = { lat: string; lng: string };

function normalizePolygonCoords(
  coords: FleetGeofence["polygon_coords"],
): PolygonPointRow[] {
  if (!Array.isArray(coords) || coords.length === 0) return [];
  return coords
    .map((pt) => {
      if (Array.isArray(pt) && pt.length >= 2) {
        return { lat: String(pt[0]), lng: String(pt[1]) };
      }
      if (pt && typeof pt === "object" && "lat" in pt && "lng" in pt) {
        return { lat: String(pt.lat), lng: String(pt.lng) };
      }
      return null;
    })
    .filter((v): v is PolygonPointRow => v !== null);
}

interface GeofencesModalProps {
  open: boolean;
  defaultCenter: { lat: number; lng: number };
  stores: FleetStoreOption[];
  onClose: () => void;
}

export function GeofencesModal({
  open,
  defaultCenter,
  stores,
  onClose,
}: GeofencesModalProps) {
  const [geofences, setGeofences] = useState<FleetGeofence[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [zoneType, setZoneType] = useState<FleetGeofenceZoneType>("delivery_zone");
  const [shape, setShape] = useState<FleetGeofenceShape>("circle");
  const [storeId, setStoreId] = useState("");
  const [centerLat, setCenterLat] = useState(String(defaultCenter.lat.toFixed(6)));
  const [centerLng, setCenterLng] = useState(String(defaultCenter.lng.toFixed(6)));
  const [radiusM, setRadiusM] = useState("500");
  const [polygonRows, setPolygonRows] = useState<PolygonPointRow[]>([
    { lat: String((defaultCenter.lat + 0.006).toFixed(6)), lng: String((defaultCenter.lng - 0.006).toFixed(6)) },
    { lat: String((defaultCenter.lat + 0.006).toFixed(6)), lng: String((defaultCenter.lng + 0.006).toFixed(6)) },
    { lat: String((defaultCenter.lat - 0.006).toFixed(6)), lng: String((defaultCenter.lng + 0.006).toFixed(6)) },
    { lat: String((defaultCenter.lat - 0.006).toFixed(6)), lng: String((defaultCenter.lng - 0.006).toFixed(6)) },
  ]);
  const [alertOnEnter, setAlertOnEnter] = useState(true);
  const [alertOnExit, setAlertOnExit] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const defaultLat = defaultCenter.lat;
  const defaultLng = defaultCenter.lng;
  const defaultCenterRef = useRef({ lat: defaultLat, lng: defaultLng });
  useEffect(() => {
    defaultCenterRef.current = { lat: defaultLat, lng: defaultLng };
  }, [defaultLat, defaultLng]);

  const wasOpenRef = useRef(false);
  const activeControllerRef = useRef<AbortController | null>(null);

  const resetForm = useCallback(() => {
    const { lat, lng } = defaultCenterRef.current;
    setEditingId(null);
    setName("");
    setZoneType("delivery_zone");
    setShape("circle");
    setStoreId("");
    setCenterLat(String(lat.toFixed(6)));
    setCenterLng(String(lng.toFixed(6)));
    setRadiusM("500");
    setPolygonRows([
      { lat: String((lat + 0.006).toFixed(6)), lng: String((lng - 0.006).toFixed(6)) },
      { lat: String((lat + 0.006).toFixed(6)), lng: String((lng + 0.006).toFixed(6)) },
      { lat: String((lat - 0.006).toFixed(6)), lng: String((lng + 0.006).toFixed(6)) },
      { lat: String((lat - 0.006).toFixed(6)), lng: String((lng - 0.006).toFixed(6)) },
    ]);
    setAlertOnEnter(true);
    setAlertOnExit(true);
    setIsActive(true);
  }, []);

  const fetchGeofences = useCallback(async () => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const { signal } = controller;

    setLoading(true);
    setError(null);
    try {
      const rows = await fleetApiRequest<FleetGeofence[]>("/api/v1/fleet/geofences", { signal });
      if (signal.aborted) return;
      setGeofences(Array.isArray(rows) ? rows : []);
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      setError(err instanceof Error ? err.message : "Failed to load geofences.");
    } finally {
      if (!signal.aborted && activeControllerRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    resetForm();
    void fetchGeofences();
  }, [open, resetForm, fetchGeofences]);

  useEffect(() => {
    return () => {
      activeControllerRef.current?.abort();
    };
  }, []);

  function startEdit(g: FleetGeofence) {
    setEditingId(g.id);
    setName(g.name);
    setZoneType(g.zone_type);
    setShape(g.shape);
    setStoreId(g.store_id ?? "");
    setCenterLat(g.center_lat !== null && g.center_lat !== undefined ? String(g.center_lat) : String(defaultCenter.lat.toFixed(6)));
    setCenterLng(g.center_lng !== null && g.center_lng !== undefined ? String(g.center_lng) : String(defaultCenter.lng.toFixed(6)));
    setRadiusM(g.radius_m !== null && g.radius_m !== undefined ? String(g.radius_m) : "500");
    const norm = normalizePolygonCoords(g.polygon_coords);
    if (norm.length >= 3) {
      setPolygonRows(norm);
    }
    setAlertOnEnter(Boolean(g.alert_on_enter));
    setAlertOnExit(Boolean(g.alert_on_exit));
    setIsActive(Boolean(g.is_active));
    setError(null);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Geofence zone name is required.");
      return;
    }

    const payload: Record<string, unknown> = {
      name: cleanName,
      zone_type: zoneType,
      shape,
      store_id: storeId || null,
      alert_on_enter: alertOnEnter,
      alert_on_exit: alertOnExit,
      is_active: isActive,
    };

    if (shape === "circle") {
      const lat = Number(centerLat);
      const lng = Number(centerLng);
      const rad = parseInt(radiusM, 10);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        setError("Enter valid center latitude (-90..90) and longitude (-180..180).");
        return;
      }
      if (!Number.isFinite(rad) || rad < 20 || rad > 200000) {
        setError("Circle radius must be between 20 m and 200,000 m.");
        return;
      }
      payload.center_lat = lat;
      payload.center_lng = lng;
      payload.radius_m = rad;
      payload.polygon_coords = null;
    } else {
      const parsedPts = polygonRows
        .map((r) => ({ lat: Number(r.lat), lng: Number(r.lng) }))
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      if (parsedPts.length < 3) {
        setError("A polygon geofence requires at least 3 valid coordinate vertices.");
        return;
      }
      payload.polygon_coords = parsedPts;
      payload.center_lat = null;
      payload.center_lng = null;
      payload.radius_m = null;
    }

    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await fleetApiRequest<FleetGeofence>(`/api/v1/fleet/geofences/${editingId}`, {
          method: "PUT",
          body: payload,
        });
        notify.success(`Updated geofence "${cleanName}".`);
      } else {
        await fleetApiRequest<FleetGeofence>("/api/v1/fleet/geofences", {
          method: "POST",
          body: payload,
        });
        notify.success(`Created geofence "${cleanName}".`);
      }
      resetForm();
      await fetchGeofences();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save geofence.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(g: FleetGeofence) {
    const confirmed = await confirmAction({
      title: `Delete geofence "${g.name}"?`,
      message: "Vehicles will no longer trigger enter/exit alerts for this zone.",
      confirmLabel: "Delete Zone",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      await fleetApiRequest(`/api/v1/fleet/geofences/${g.id}`, { method: "DELETE" });
      notify.success(`Deleted geofence "${g.name}".`);
      if (editingId === g.id) resetForm();
      await fetchGeofences();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to delete geofence.");
    }
  }

  // Mini SVG polygon preview
  const polygonPreviewPoints = useMemo(() => {
    const pts = polygonRows
      .map((r) => ({ lat: Number(r.lat), lng: Number(r.lng) }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    if (pts.length < 3) return "";
    const minLat = Math.min(...pts.map((p) => p.lat));
    const maxLat = Math.max(...pts.map((p) => p.lat));
    const minLng = Math.min(...pts.map((p) => p.lng));
    const maxLng = Math.max(...pts.map((p) => p.lng));
    const spanLat = Math.max(0.0005, maxLat - minLat);
    const spanLng = Math.max(0.0005, maxLng - minLng);
    return pts
      .map((p) => {
        const x = 18 + ((p.lng - minLng) / spanLng) * 164;
        const y = 78 - ((p.lat - minLat) / spanLat) * 62;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [polygonRows]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      tone="info"
      icon={<Radar className="size-5" />}
      eyebrow="Fleet Spatial Boundaries"
      title="Geofences Manager"
      description="Define circular or polygonal depots, warehouses, delivery zones, and restricted corridors with real-time enter/exit alerts."
      headerAction={
        <button
          type="button"
          onClick={() => void fetchGeofences()}
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/15 px-3 text-xs font-semibold text-white transition hover:bg-white/25 cursor-pointer"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      }
      footer={
        <button
          type="button"
          onClick={onClose}
          className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
        >
          Close
        </button>
      }
    >
      <div className="space-y-4">
        {error ? <ErrorStateBanner title="Geofence error" message={error} /> : null}

        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left: Existing Geofences List */}
          <div className="space-y-2.5 lg:col-span-6">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
                Active &amp; Saved Zones ({geofences.length})
              </h3>
              {editingId ? (
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  New Zone
                </button>
              ) : null}
            </div>

            {loading && geofences.length === 0 ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-xl bg-surface-muted" />
                ))}
              </div>
            ) : geofences.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface-muted/30 px-4 py-10 text-center">
                <Radar className="size-7 text-muted" />
                <p className="mt-2 text-xs font-bold text-ink">No geofences configured yet</p>
                <p className="mt-1 max-w-xs text-[11.5px] text-muted">
                  Create your first depot or delivery zone on the right to get instant alerts when trucks enter or leave.
                </p>
              </div>
            ) : (
              <div className="max-h-[430px] space-y-2 overflow-y-auto pr-1">
                {geofences.map((g) => {
                  const zMeta = ZONE_TYPES.find((z) => z.value === g.zone_type);
                  const isEditingThis = editingId === g.id;
                  const polyCount = Array.isArray(g.polygon_coords) ? g.polygon_coords.length : 0;
                  return (
                    <div
                      key={g.id}
                      className={`rounded-2xl border p-3.5 transition ${
                        isEditingThis
                          ? "border-accent bg-accent-soft/45 ring-1 ring-accent/20"
                          : "border-line bg-surface hover:border-accent/35"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-xs font-bold text-ink">{g.name}</p>
                            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${zMeta?.badge ?? "border-line bg-surface-muted text-muted"}`}>
                              {zMeta?.label ?? g.zone_type}
                            </span>
                            <StatusBadge status={g.is_active ? "active" : "inactive"} className="text-[10px] py-0" />
                          </div>
                          <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                            <span className="inline-flex items-center gap-1 font-medium text-ink">
                              {g.shape === "circle" ? <Circle className="size-3 text-sky-500" /> : <Hexagon className="size-3 text-violet-500" />}
                              {g.shape === "circle"
                                ? `Circle · ${g.radius_m ?? 0} m`
                                : `Polygon · ${polyCount} vertices`}
                            </span>
                            {g.shape === "circle" && g.center_lat !== null && g.center_lng !== null ? (
                              <span className="font-mono text-[10.5px]">
                                ({Number(g.center_lat).toFixed(4)}, {Number(g.center_lng).toFixed(4)})
                              </span>
                            ) : null}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                            <span
                              className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                                g.alert_on_enter
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                                  : "border-line bg-surface-muted text-faint"
                              }`}
                            >
                              Enter alert: {g.alert_on_enter ? "ON" : "OFF"}
                            </span>
                            <span
                              className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                                g.alert_on_exit
                                  ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                                  : "border-line bg-surface-muted text-faint"
                              }`}
                            >
                              Exit alert: {g.alert_on_exit ? "ON" : "OFF"}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEdit(g)}
                            title="Edit geofence"
                            className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/40 hover:text-accent cursor-pointer"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(g)}
                            title="Delete geofence"
                            className="inline-flex size-7 items-center justify-center rounded-lg bg-rose-50 text-rose-600 transition hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Create / Edit Geofence Form */}
          <form
            onSubmit={(e) => void handleSave(e)}
            className="space-y-3.5 rounded-2xl border border-line bg-surface-muted/35 p-4 lg:col-span-6"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-ink">
                {editingId ? "Edit Geofence Zone" : "Create Geofence Zone"}
              </h3>
              {editingId ? (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-[11px] font-semibold text-muted hover:text-ink cursor-pointer"
                >
                  Cancel edit
                </button>
              ) : null}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-ink">
                  Zone Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Central Cold Storage Depot"
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink">Zone Type</label>
                <select
                  value={zoneType}
                  onChange={(e) => setZoneType(e.target.value as FleetGeofenceZoneType)}
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  {ZONE_TYPES.map((z) => (
                    <option key={z.value} value={z.value}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink">Linked Store / Hub</label>
                <select
                  value={storeId}
                  onChange={(e) => setStoreId(e.target.value)}
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="">All Branches</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Shape Toggle */}
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-ink">Boundary Shape</label>
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1">
                <button
                  type="button"
                  onClick={() => setShape("circle")}
                  className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    shape === "circle" ? "bg-accent text-accent-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  <Circle className="size-3.5" />
                  Circle Radius
                </button>
                <button
                  type="button"
                  onClick={() => setShape("polygon")}
                  className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    shape === "polygon" ? "bg-accent text-accent-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  <Hexagon className="size-3.5" />
                  Custom Polygon
                </button>
              </div>
            </div>

            {shape === "circle" ? (
              <div className="space-y-3 rounded-xl border border-line bg-surface p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-muted">Center Coordinates &amp; Radius</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCenterLat(String(defaultCenter.lat.toFixed(6)));
                      setCenterLng(String(defaultCenter.lng.toFixed(6)));
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                  >
                    <Crosshair className="size-3" />
                    Use Map Center
                  </button>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold text-muted">Center Lat</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={centerLat}
                      onChange={(e) => setCenterLat(e.target.value)}
                      className="h-8.5 w-full rounded-lg border border-line bg-surface-muted/40 px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold text-muted">Center Lng</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={centerLng}
                      onChange={(e) => setCenterLng(e.target.value)}
                      className="h-8.5 w-full rounded-lg border border-line bg-surface-muted/40 px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[10.5px] font-semibold text-muted">Radius (meters)</label>
                    <div className="flex items-center gap-1">
                      {[200, 500, 1000, 3000].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setRadiusM(String(r))}
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer ${
                            radiusM === String(r)
                              ? "bg-accent text-accent-ink"
                              : "bg-surface-muted text-muted hover:text-ink"
                          }`}
                        >
                          {r >= 1000 ? `${r / 1000}km` : `${r}m`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    min={20}
                    max={200000}
                    step={10}
                    value={radiusM}
                    onChange={(e) => setRadiusM(e.target.value)}
                    className="h-8.5 w-full rounded-lg border border-line bg-surface-muted/40 px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-muted">
                    Polygon Vertices ({polygonRows.length} pts)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPolygonRows((prev) => [
                        ...prev,
                        {
                          lat: String(defaultCenter.lat.toFixed(6)),
                          lng: String(defaultCenter.lng.toFixed(6)),
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                  >
                    <Plus className="size-3" />
                    Add Vertex
                  </button>
                </div>

                {polygonPreviewPoints ? (
                  <svg
                    viewBox="0 0 200 94"
                    className="h-20 w-full rounded-lg border border-line/70 bg-surface-muted/40"
                  >
                    <polygon
                      points={polygonPreviewPoints}
                      fill="rgba(99,102,241,0.18)"
                      stroke="#6366F1"
                      strokeWidth="2"
                    />
                  </svg>
                ) : null}

                <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                  {polygonRows.map((row, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <span className="w-5 text-center font-mono text-[10px] font-bold text-muted">
                        {idx + 1}
                      </span>
                      <input
                        type="number"
                        step="0.000001"
                        placeholder="Lat"
                        value={row.lat}
                        onChange={(e) =>
                          setPolygonRows((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, lat: e.target.value } : item)),
                          )
                        }
                        className="h-7.5 flex-1 rounded-lg border border-line bg-surface-muted/40 px-2 font-mono text-[11px] text-ink outline-none focus:border-accent"
                      />
                      <input
                        type="number"
                        step="0.000001"
                        placeholder="Lng"
                        value={row.lng}
                        onChange={(e) =>
                          setPolygonRows((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, lng: e.target.value } : item)),
                          )
                        }
                        className="h-7.5 flex-1 rounded-lg border border-line bg-surface-muted/40 px-2 font-mono text-[11px] text-ink outline-none focus:border-accent"
                      />
                      {polygonRows.length > 3 ? (
                        <button
                          type="button"
                          onClick={() => setPolygonRows((prev) => prev.filter((_, i) => i !== idx))}
                          className="inline-flex size-7 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Alert Toggles */}
            <div className="flex flex-wrap gap-2">
              {[
                { label: "Alert on Enter", checked: alertOnEnter, set: setAlertOnEnter },
                { label: "Alert on Exit", checked: alertOnExit, set: setAlertOnExit },
                { label: "Active", checked: isActive, set: setIsActive },
              ].map((t) => (
                <label
                  key={t.label}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    t.checked
                      ? "border-accent/40 bg-accent-soft/60 text-accent"
                      : "border-line bg-surface text-muted"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={t.checked}
                    onChange={(e) => t.set(e.target.checked)}
                    className="size-3.5 rounded accent-accent"
                  />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Check className="size-3.5" />
              <span>{saving ? "Saving..." : editingId ? "Update Geofence" : "Create Geofence"}</span>
            </button>
          </form>
        </div>
      </div>
    </Modal>
  );
}

/* ============================================================================
 * 2. LIVE FLEET ALERTS MODAL (Gradient Modal tone="danger" | "warning")
 * ========================================================================== */

function alertSeverityStyle(severity: FleetAlertSeverity): {
  pill: string;
  label: string;
} {
  switch (severity) {
    case "critical":
      return {
        pill: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/55 dark:text-rose-300",
        label: "Critical",
      };
    case "warning":
      return {
        pill: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/55 dark:text-amber-300",
        label: "Warning",
      };
    case "info":
    default:
      return {
        pill: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/55 dark:text-blue-300",
        label: "Info",
      };
  }
}

function alertIcon(type: FleetAlertType) {
  switch (type) {
    case "temp_breach_high":
    case "temp_breach_low":
      return Thermometer;
    case "overspeed":
    case "harsh_braking":
      return Gauge;
    case "door_open_breach":
      return DoorOpen;
    case "gps_offline":
      return WifiOff;
    case "geofence_enter":
    case "geofence_exit":
      return Radar;
    case "power_cut_tamper":
    case "sos_panic":
    case "unauthorized_movement":
      return ShieldAlert;
    default:
      return AlertTriangle;
  }
}

type FleetAlertSummary = FleetAlertsPayload["summary"];

interface FleetAlertsModalProps {
  open: boolean;
  timezone: string;
  initialSummary?: FleetAlertSummary;
  onClose: () => void;
  onFocusOnMap: (vehicleId: string, lat?: number | null, lng?: number | null) => void;
  onSummaryChange?: (summary: FleetAlertSummary) => void;
}

export function FleetAlertsModal({
  open,
  timezone,
  initialSummary,
  onClose,
  onFocusOnMap,
  onSummaryChange,
}: FleetAlertsModalProps) {
  const initialOpen = initialSummary?.open ?? 0;
  const initialCriticalOpen = initialSummary?.critical_open ?? 0;

  const [alerts, setAlerts] = useState<FleetAlert[]>([]);
  const [summary, setSummary] = useState<FleetAlertSummary>(() => ({
    open: initialOpen,
    critical_open: initialCriticalOpen,
  }));
  const [statusFilter, setStatusFilter] = useState<"all" | FleetAlertStatus>("open");
  const [severityFilter, setSeverityFilter] = useState<"all" | FleetAlertSeverity>("all");
  const [loading, setLoading] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onSummaryChangeRef = useRef(onSummaryChange);
  useEffect(() => {
    onSummaryChangeRef.current = onSummaryChange;
  }, [onSummaryChange]);

  const activeControllerRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);

  // Keep local summary synced with parent alertSummary while closed so opening paints accurate tone/badges immediately.
  useEffect(() => {
    if (open) return;
    setSummary((prev) =>
      prev.open === initialOpen && prev.critical_open === initialCriticalOpen
        ? prev
        : { open: initialOpen, critical_open: initialCriticalOpen },
    );
  }, [open, initialOpen, initialCriticalOpen]);

  const fetchAlerts = useCallback(async () => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const { signal } = controller;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (severityFilter !== "all") params.set("severity", severityFilter);
      params.set("limit", "120");
      const res = await fleetApiRequest<FleetAlertsPayload>(
        `/api/v1/fleet/alerts?${params.toString()}`,
        { signal },
      );
      if (signal.aborted) return;
      setAlerts(Array.isArray(res?.alerts) ? res.alerts : []);
      const nextSum: FleetAlertSummary = res?.summary ?? { open: 0, critical_open: 0 };
      setSummary((prev) =>
        prev.open === nextSum.open && prev.critical_open === nextSum.critical_open
          ? prev
          : nextSum,
      );
      onSummaryChangeRef.current?.(nextSum);
      if (!hasLoadedOnceRef.current) {
        hasLoadedOnceRef.current = true;
        setHasLoadedOnce(true);
      }
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      setError(err instanceof Error ? err.message : "Failed to load live fleet alerts.");
    } finally {
      if (!signal.aborted && activeControllerRef.current === controller) {
        setLoading(false);
      }
    }
  }, [statusFilter, severityFilter]);

  useEffect(() => {
    if (!open) {
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
      hasLoadedOnceRef.current = false;
      setHasLoadedOnce(false);
      setLoading(false);
      return;
    }
    void fetchAlerts();
    return () => {
      activeControllerRef.current?.abort();
    };
  }, [open, fetchAlerts]);

  async function handleAcknowledge(alertId: string) {
    setBusyId(alertId);
    try {
      await fleetApiRequest(`/api/v1/fleet/alerts/${alertId}/acknowledge`, {
        method: "POST",
        body: {},
      });
      notify.success("Alert acknowledged.");
      await fetchAlerts();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to acknowledge alert.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleResolve(alertId: string) {
    setBusyId(alertId);
    try {
      await fleetApiRequest(`/api/v1/fleet/alerts/${alertId}/resolve`, {
        method: "POST",
        body: {},
      });
      notify.success("Alert resolved.");
      await fetchAlerts();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to resolve alert.");
    } finally {
      setBusyId(null);
    }
  }

  const modalTone = summary.critical_open > 0 ? "danger" : "warning";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      tone={modalTone}
      icon={<Bell className="size-5" />}
      eyebrow="Real-Time Telematics Watch"
      title="Live Fleet Alerts"
      headerBadge={
        <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-bold text-white">
          {summary.open} open{summary.critical_open > 0 ? ` · ${summary.critical_open} critical` : ""}
        </span>
      }
      description="Monitor overspeeding, cold-chain temperature breaches, geofence crossings, tamper events, and GPS offline flags."
      headerAction={
        <button
          type="button"
          onClick={() => void fetchAlerts()}
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/15 px-3 text-xs font-semibold text-white transition hover:bg-white/25 cursor-pointer"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      }
      footer={
        <button
          type="button"
          onClick={onClose}
          className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
        >
          Close
        </button>
      }
    >
      <div className="space-y-4">
        {error ? <ErrorStateBanner title="Could not load fleet alerts" message={error} /> : null}

        {/* Filter Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-muted/40 p-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["open", "Open"],
                ["acknowledged", "Acknowledged"],
                ["resolved", "Resolved"],
                ["all", "All"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  statusFilter === key
                    ? "bg-accent text-accent-ink shadow-2xs"
                    : "text-muted hover:bg-surface hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", "All Severities", "border-line bg-surface text-muted"],
                ["critical", "Critical", "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"],
                ["warning", "Warning", "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300"],
                ["info", "Info", "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300"],
              ] as const
            ).map(([key, label, activeStyle]) => {
              const selected = severityFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSeverityFilter(key)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    selected
                      ? `${activeStyle} ring-2 ring-accent/30`
                      : "border-line bg-surface text-muted opacity-75 hover:opacity-100"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Alerts Feed */}
        {loading && !hasLoadedOnce && alerts.length === 0 ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-surface-muted" />
            ))}
          </div>
        ) : alerts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface-muted/25 px-4 py-12 text-center">
            <CheckCircle2 className="size-8 text-emerald-500" />
            <p className="mt-2.5 text-sm font-bold text-ink">All clear — no alerts match this filter</p>
            <p className="mt-1 max-w-sm text-xs text-muted">
              Live hardware GPS trackers and driver apps are continuously monitored for safety and cold-chain compliance.
            </p>
          </div>
        ) : (
          <div className="max-h-[450px] space-y-2.5 overflow-y-auto pr-1">
            {alerts.map((alert) => {
              const sev = alertSeverityStyle(alert.severity);
              const Icon = alertIcon(alert.alert_type);
              const isBusy = busyId === alert.id;
              return (
                <div
                  key={alert.id}
                  className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 transition hover:border-accent/35 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <div
                      className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border ${sev.pill}`}
                    >
                      <Icon className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${sev.pill}`}>
                          {sev.label}
                        </span>
                        <span className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-bold text-ink">
                          {alert.vehicle_code || "Vehicle"}
                        </span>
                        <StatusBadge
                          status={
                            alert.status === "open"
                              ? "critical"
                              : alert.status === "acknowledged"
                                ? "pending"
                                : "completed"
                          }
                          label={alert.status}
                          className="text-[10.5px] py-0"
                        />
                        {alert.created_at ? (
                          <span className="text-[11px] text-faint">
                            {new Date(alert.created_at).toLocaleDateString("en-IN", {
                              day: "2-digit",
                              month: "short",
                            })}{" "}
                            · {formatTimeInZone(alert.created_at, timezone)}
                          </span>
                        ) : null}
                      </div>
                      <h4 className="mt-1 text-xs font-bold text-ink">{alert.title}</h4>
                      {alert.message ? (
                        <p className="mt-0.5 text-[11.5px] text-muted">{alert.message}</p>
                      ) : null}
                      {alert.metric_value !== null || alert.threshold_value !== null ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                          {alert.metric_value !== null ? (
                            <span className="rounded-md bg-surface-muted px-2 py-0.5 font-semibold text-ink">
                              Recorded: {alert.metric_value}
                            </span>
                          ) : null}
                          {alert.threshold_value !== null ? (
                            <span className="rounded-md bg-surface-muted px-2 py-0.5 text-muted">
                              Threshold: {alert.threshold_value}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Quick Actions */}
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        onFocusOnMap(alert.vehicle_id, alert.lat, alert.lng);
                        onClose();
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:border-accent/45 hover:text-accent cursor-pointer"
                    >
                      <MapPin className="size-3.5 text-accent" />
                      <span>Focus on Map</span>
                    </button>

                    {alert.status === "open" ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAcknowledge(alert.id)}
                        className="inline-flex h-8 items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-2.5 text-[11.5px] font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-300 cursor-pointer"
                      >
                        <Check className="size-3.5" />
                        <span>Acknowledge</span>
                      </button>
                    ) : null}

                    {alert.status !== "resolved" ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResolve(alert.id)}
                        className="inline-flex h-8 items-center gap-1 rounded-xl bg-emerald-600 px-2.5 text-[11.5px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="size-3.5" />
                        <span>Resolve</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ============================================================================
 * 3. TRIP ROUTE PLAYBACK & VEHICLE HISTORY MODAL (Gradient Modal tone="brand")
 * ========================================================================== */

interface TripPlaybackModalProps {
  open: boolean;
  trip: FleetTripDto | null;
  vehicle: FleetVehicleDto | null;
  timezone: string;
  onClose: () => void;
}

type PlaybackSourceMode = "trip" | "history";
type HistoryWindowHours = 6 | 24 | 72 | 168;

export function TripPlaybackModal({
  open,
  trip,
  vehicle,
  timezone,
  onClose,
}: TripPlaybackModalProps) {
  const [sourceMode, setSourceMode] = useState<PlaybackSourceMode>(trip ? "trip" : "history");
  const [windowHours, setWindowHours] = useState<HistoryWindowHours>(24);
  const [points, setPoints] = useState<TripPlaybackPoint[]>([]);
  const [alerts, setAlerts] = useState<FleetAlert[]>([]);
  const [stats, setStats] = useState<TripPlaybackStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Scrubber & Playback state
  const [currentIndex, setCurrentIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2 | 5 | 10>(2);

  useEffect(() => {
    if (!open) {
      setPlaying(false);
      return;
    }
    setSourceMode(trip ? "trip" : "history");
    setCurrentIndex(0);
    setPlaying(false);
  }, [open, trip, vehicle]);

  const fetchPlaybackData = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setError(null);
    setPlaying(false);
    try {
      if (sourceMode === "trip" && trip) {
        const res = await fleetApiRequest<TripPlaybackPayload>(
          `/api/v1/fleet/trips/${trip.id}/playback`,
        );
        setPoints(Array.isArray(res?.points) ? res.points : []);
        setAlerts(Array.isArray(res?.alerts) ? res.alerts : []);
        setStats(res?.stats ?? null);
        setCurrentIndex(0);
      } else if (vehicle) {
        const to = new Date();
        const from = new Date(to.getTime() - windowHours * 3600 * 1000);
        const params = new URLSearchParams({
          from: from.toISOString(),
          to: to.toISOString(),
          limit: "1000",
        });
        const res = await fleetApiRequest<VehicleHistoryPayload>(
          `/api/v1/fleet/vehicles/${vehicle.id}/history?${params.toString()}`,
        );
        setPoints(Array.isArray(res?.points) ? res.points : []);
        setAlerts([]);
        setStats(res?.stats ?? null);
        setCurrentIndex(0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load GPS route breadcrumbs.");
      setPoints([]);
      setAlerts([]);
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, [open, sourceMode, trip, vehicle, windowHours]);

  useEffect(() => {
    void fetchPlaybackData();
  }, [fetchPlaybackData]);

  // Playback timer
  useEffect(() => {
    if (!playing || points.length <= 1) return;
    const intervalMs = Math.max(80, Math.round(700 / speedMultiplier));
    const timer = window.setInterval(() => {
      setCurrentIndex((prev) => {
        if (prev >= points.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, speedMultiplier, points.length]);

  const activePoint: TripPlaybackPoint | null =
    points.length > 0 ? points[Math.min(currentIndex, points.length - 1)] ?? null : null;

  // Planned route coordinates (from trip polyline or stops)
  const plannedPath = useMemo(() => {
    if (!trip) return [];
    if (trip.route_polyline) {
      const dec = decodePolyline(trip.route_polyline);
      if (dec.length >= 2) return dec;
    }
    return [...(trip.stops ?? [])]
      .sort((a, b) => a.sequence - b.sequence)
      .filter((s) => typeof s.lat === "number" && typeof s.lng === "number")
      .map((s) => ({ lat: s.lat as number, lng: s.lng as number }));
  }, [trip]);

  // Projection for SVG Map Preview (VW 760 x VH 320)
  const projection = useMemo(() => {
    const VW = 760;
    const VH = 320;
    const padX = 52;
    const padY = 40;
    const allCoords: Array<{ lat: number; lng: number }> = [];

    for (const p of plannedPath) allCoords.push(p);
    for (const p of points) allCoords.push({ lat: p.lat, lng: p.lng });
    for (const s of trip?.stops ?? []) {
      if (typeof s.lat === "number" && typeof s.lng === "number") {
        allCoords.push({ lat: s.lat, lng: s.lng });
      }
    }
    for (const a of alerts) {
      if (typeof a.lat === "number" && typeof a.lng === "number") {
        allCoords.push({ lat: a.lat, lng: a.lng });
      }
    }

    if (allCoords.length === 0) {
      return {
        VW,
        VH,
        project: () => ({ x: VW / 2, y: VH / 2 }),
        hasCoords: false,
      };
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const c of allCoords) {
      if (c.lat < minLat) minLat = c.lat;
      if (c.lat > maxLat) maxLat = c.lat;
      if (c.lng < minLng) minLng = c.lng;
      if (c.lng > maxLng) maxLng = c.lng;
    }

    const midLat = (minLat + maxLat) / 2;
    const midLng = (minLng + maxLng) / 2;
    const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180));
    const spanLat = Math.max(0.004, maxLat - minLat);
    const spanLng = Math.max(0.004, (maxLng - minLng) * cosLat);
    const scale = Math.min((VW - padX * 2) / spanLng, (VH - padY * 2) / spanLat);

    return {
      VW,
      VH,
      hasCoords: true,
      project: (lat: number, lng: number) => ({
        x: VW / 2 + (lng - midLng) * cosLat * scale,
        y: VH / 2 - (lat - midLat) * scale,
      }),
    };
  }, [plannedPath, points, trip, alerts]);

  const toPolylineAttr = useCallback(
    (list: Array<{ lat: number; lng: number }>) =>
      list
        .map((p) => {
          const { x, y } = projection.project(p.lat, p.lng);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" "),
    [projection],
  );

  const traversedPoints = useMemo(
    () => points.slice(0, Math.min(currentIndex + 1, points.length)),
    [points, currentIndex],
  );

  const hasTempData = useMemo(
    () => points.some((p) => p.temp_c !== null && p.temp_c !== undefined),
    [points],
  );

  // Speed & Temp Sparkline paths (680 x 76)
  const sparkline = useMemo(() => {
    const W = 680;
    const H = 74;
    if (points.length === 0) return { W, H, speedPath: "", tempPath: "", cursorX: 0 };
    const maxSpeed = Math.max(40, ...points.map((p) => p.speed_kmh || 0), vehicle?.speed_limit_kmh ?? 0);
    const xFor = (i: number) =>
      points.length === 1 ? W / 2 : (i / (points.length - 1)) * W;

    const speedPath = points
      .map((p, i) => {
        const x = xFor(i);
        const y = H - 8 - ((p.speed_kmh || 0) / maxSpeed) * (H - 18);
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

    const validTemps = points
      .map((p) => p.temp_c)
      .filter((t): t is number => t !== null && t !== undefined);
    let tempPath = "";
    if (validTemps.length > 0) {
      const minT = Math.min(...validTemps, vehicle?.target_temp_min_c ?? Infinity) - 2;
      const maxT = Math.max(...validTemps, vehicle?.target_temp_max_c ?? -Infinity) + 2;
      const spanT = Math.max(4, maxT - minT);
      let started = false;
      tempPath = points
        .map((p, i) => {
          if (p.temp_c === null || p.temp_c === undefined) return "";
          const x = xFor(i);
          const y = H - 8 - ((p.temp_c - minT) / spanT) * (H - 18);
          const cmd = started ? "L" : "M";
          started = true;
          return `${cmd}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .filter(Boolean)
        .join(" ");
    }

    return {
      W,
      H,
      speedPath,
      tempPath,
      cursorX: xFor(Math.min(currentIndex, points.length - 1)),
    };
  }, [points, currentIndex, vehicle]);

  const activeTempBreached = useMemo(() => {
    if (!vehicle?.is_cold_chain || activePoint?.temp_c === null || activePoint?.temp_c === undefined) {
      return false;
    }
    if (vehicle.target_temp_min_c !== null && vehicle.target_temp_min_c !== undefined && activePoint.temp_c < vehicle.target_temp_min_c) {
      return true;
    }
    if (vehicle.target_temp_max_c !== null && vehicle.target_temp_max_c !== undefined && activePoint.temp_c > vehicle.target_temp_max_c) {
      return true;
    }
    return false;
  }, [vehicle, activePoint]);

  const activeSpeedBreached = Boolean(
    vehicle?.speed_limit_kmh && activePoint && activePoint.speed_kmh > vehicle.speed_limit_kmh,
  );

  const headingTitle = trip
    ? `Route Playback · ${trip.trip_number}`
    : vehicle
      ? `GPS History Playback · ${vehicle.code}`
      : "Route Playback";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      tone="brand"
      icon={<History className="size-5" />}
      eyebrow="Hardware GPS Breadcrumbs & Cold-Chain Audit"
      title={headingTitle}
      description={
        vehicle
          ? `${vehicle.code} (${vehicle.name}) — Compare planned polyline vs actual GPS trail with synced speed & cold-chain telemetry.`
          : "Compare planned route against actual recorded GPS breadcrumbs, alerts, and stop timestamps."
      }
      headerAction={
        <div className="flex items-center gap-1.5">
          {trip && vehicle ? (
            <div className="inline-flex rounded-full bg-white/15 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setSourceMode("trip")}
                className={`rounded-full px-2.5 py-1 transition cursor-pointer ${
                  sourceMode === "trip" ? "bg-white text-slate-900" : "text-white/85 hover:text-white"
                }`}
              >
                Trip Trail
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("history")}
                className={`rounded-full px-2.5 py-1 transition cursor-pointer ${
                  sourceMode === "history" ? "bg-white text-slate-900" : "text-white/85 hover:text-white"
                }`}
              >
                Vehicle History
              </button>
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => void fetchPlaybackData()}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-white/15 px-2.5 text-xs font-semibold text-white hover:bg-white/25 cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      }
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 border-t-2 border-dashed border-violet-500" />
              Planned Route
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-1 w-4 rounded-full bg-emerald-500" />
              Actual GPS Trail
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-rose-500" />
              Alert Pin ({alerts.length})
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
          >
            Close Playback
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? <ErrorStateBanner title="Playback unavailable" message={error} /> : null}

        {/* History timeframe bar when viewing Vehicle History */}
        {sourceMode === "history" && vehicle ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted/40 px-3 py-2">
            <span className="text-xs font-semibold text-ink">History Timeframe</span>
            <div className="flex items-center gap-1">
              {([6, 24, 72, 168] as const).map((hrs) => (
                <button
                  key={hrs}
                  type="button"
                  onClick={() => setWindowHours(hrs)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    windowHours === hrs
                      ? "bg-accent text-accent-ink"
                      : "bg-surface text-muted hover:text-ink"
                  }`}
                >
                  {hrs === 168 ? "7 days" : `Last ${hrs}h`}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Summary Stats Strip */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          <div className="rounded-xl border border-line bg-surface-muted/35 px-3 py-2">
            <p className="text-[10.5px] font-medium text-muted">Breadcrumbs</p>
            <p className="num mt-0.5 text-sm font-bold text-ink">{stats?.point_count ?? points.length}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface-muted/35 px-3 py-2">
            <p className="text-[10.5px] font-medium text-muted">GPS Distance</p>
            <p className="num mt-0.5 text-sm font-bold text-ink">{(stats?.distance_km ?? 0).toFixed(2)} km</p>
          </div>
          <div className="rounded-xl border border-line bg-surface-muted/35 px-3 py-2">
            <p className="text-[10.5px] font-medium text-muted">Max / Avg Speed</p>
            <p className="num mt-0.5 text-sm font-bold text-ink">
              {Math.round(stats?.max_speed_kmh ?? 0)} / {Math.round(stats?.avg_speed_kmh ?? 0)} km/h
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface-muted/35 px-3 py-2">
            <p className="text-[10.5px] font-medium text-muted">Temp Range</p>
            <p className="num mt-0.5 text-sm font-bold text-ink">
              {stats?.min_temp_c !== null && stats?.min_temp_c !== undefined
                ? `${stats.min_temp_c}° – ${stats.max_temp_c}°C`
                : "No sensor"}
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface-muted/35 px-3 py-2">
            <p className="text-[10.5px] font-medium text-muted">Trip Alerts</p>
            <p className={`num mt-0.5 text-sm font-bold ${alerts.length > 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
              {alerts.length} {alerts.length === 1 ? "event" : "events"}
            </p>
          </div>
        </div>

        {/* Interactive SVG Route Map Preview */}
        <div className="relative overflow-hidden rounded-2xl border border-line bg-slate-950/95">
          {loading ? (
            <div className="flex h-[280px] items-center justify-center text-xs text-slate-300">
              <RefreshCw className="mr-2 size-4 animate-spin" />
              Loading GPS breadcrumbs...
            </div>
          ) : !projection.hasCoords ? (
            <div className="flex h-[240px] flex-col items-center justify-center px-4 text-center text-slate-300">
              <Route className="size-8 text-slate-500" />
              <p className="mt-2 text-xs font-bold text-white">No GPS breadcrumbs recorded yet</p>
              <p className="mt-1 max-w-sm text-[11.5px] text-slate-400">
                Once the hardware GPS tracker or driver app sends location pings for this {sourceMode === "trip" ? "trip" : "timeframe"}, the full route playback will render here.
              </p>
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${projection.VW} ${projection.VH}`}
              className="h-[280px] w-full"
            >
              <defs>
                <pattern id="playback-grid" width="38" height="38" patternUnits="userSpaceOnUse">
                  <path d="M 38 0 L 0 0 0 38" fill="none" stroke="#1e293b" strokeWidth="0.8" />
                </pattern>
              </defs>
              <rect width={projection.VW} height={projection.VH} fill="#0b1120" />
              <rect width={projection.VW} height={projection.VH} fill="url(#playback-grid)" />

              {/* Planned Polyline */}
              {plannedPath.length >= 2 ? (
                <polyline
                  points={toPolylineAttr(plannedPath)}
                  fill="none"
                  stroke="#8B5CF6"
                  strokeWidth="3"
                  strokeDasharray="7 6"
                  strokeOpacity="0.65"
                />
              ) : null}

              {/* Full Actual GPS Breadcrumbs (Dim) */}
              {points.length >= 2 ? (
                <polyline
                  points={toPolylineAttr(points)}
                  fill="none"
                  stroke="#10B981"
                  strokeWidth="2.5"
                  strokeOpacity="0.28"
                />
              ) : null}

              {/* Traversed GPS Breadcrumbs (Bright) */}
              {traversedPoints.length >= 2 ? (
                <polyline
                  points={toPolylineAttr(traversedPoints)}
                  fill="none"
                  stroke="#34D399"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {/* Trip Stop Markers */}
              {(trip?.stops ?? []).map((stop) => {
                if (typeof stop.lat !== "number" || typeof stop.lng !== "number") return null;
                const { x, y } = projection.project(stop.lat, stop.lng);
                const done = stop.status === "completed";
                return (
                  <g key={stop.id} transform={`translate(${x}, ${y})`}>
                    <title>{`Stop #${stop.sequence}: ${stop.label}`}</title>
                    <circle
                      r="10"
                      fill={done ? "#10B981" : "#1E293B"}
                      stroke={done ? "#FFFFFF" : "#A78BFA"}
                      strokeWidth="2"
                    />
                    <text
                      y="3.5"
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill="#FFFFFF"
                    >
                      {stop.sequence}
                    </text>
                  </g>
                );
              })}

              {/* Alert Pins */}
              {alerts.map((a) => {
                if (typeof a.lat !== "number" || typeof a.lng !== "number") return null;
                const { x, y } = projection.project(a.lat, a.lng);
                const fill = a.severity === "critical" ? "#F43F5E" : "#F59E0B";
                return (
                  <g key={a.id} transform={`translate(${x}, ${y})`}>
                    <title>{`${a.severity.toUpperCase()}: ${a.title}`}</title>
                    <circle r="11" fill={fill} fillOpacity="0.25" />
                    <path d="M0 -8 L7 6 L-7 6 Z" fill={fill} stroke="#FFFFFF" strokeWidth="1.4" />
                  </g>
                );
              })}

              {/* Animated Active Vehicle Position */}
              {activePoint ? (() => {
                const { x, y } = projection.project(activePoint.lat, activePoint.lng);
                const deg = activePoint.heading_deg ?? 0;
                return (
                  <g transform={`translate(${x}, ${y})`}>
                    <circle r="18" fill="#34D399" fillOpacity="0.22">
                      <animate attributeName="r" values="12;24" dur="1.4s" repeatCount="indefinite" />
                      <animate attributeName="opacity" values="0.55;0" dur="1.4s" repeatCount="indefinite" />
                    </circle>
                    <circle r="10.5" fill="#10B981" stroke="#FFFFFF" strokeWidth="2.5" />
                    <g transform={`rotate(${Math.round(deg)})`}>
                      <path d="M0 -5.5 L4 4.2 L0 2 L-4 4.2 Z" fill="#FFFFFF" />
                    </g>
                  </g>
                );
              })() : null}
            </svg>
          )}

          {/* Top-left floating timestamp overlay */}
          {activePoint ? (
            <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-[11px] text-slate-100 backdrop-blur-md">
              <Clock className="size-3.5 text-emerald-400" />
              <span className="font-mono font-semibold">
                {activePoint.recorded_at
                  ? `${new Date(activePoint.recorded_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })} ${formatTimeInZone(activePoint.recorded_at, timezone)}`
                  : `Point #${currentIndex + 1}`}
              </span>
              <span className="text-slate-400">·</span>
              <span className="capitalize text-emerald-300">
                {activePoint.source === "hardware_gps" ? "Hardware GPS" : "Driver App"}
              </span>
            </div>
          ) : null}
        </div>

        {/* Interactive Scrubber & Playback Controls */}
        <div className="space-y-3 rounded-2xl border border-line bg-surface-muted/35 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={points.length === 0}
                onClick={() => {
                  setPlaying(false);
                  setCurrentIndex(0);
                }}
                title="Restart"
                className="inline-flex size-8 items-center justify-center rounded-xl border border-line bg-surface text-muted hover:text-ink disabled:opacity-40 cursor-pointer"
              >
                <RotateCcw className="size-3.5" />
              </button>
              <button
                type="button"
                disabled={points.length === 0 || currentIndex <= 0}
                onClick={() => {
                  setPlaying(false);
                  setCurrentIndex((i) => Math.max(0, i - 1));
                }}
                title="Previous point"
                className="inline-flex size-8 items-center justify-center rounded-xl border border-line bg-surface text-muted hover:text-ink disabled:opacity-40 cursor-pointer"
              >
                <SkipBack className="size-3.5" />
              </button>
              <button
                type="button"
                disabled={points.length <= 1}
                onClick={() => {
                  if (currentIndex >= points.length - 1) setCurrentIndex(0);
                  setPlaying((p) => !p);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-40 cursor-pointer"
              >
                {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                <span>{playing ? "Pause" : "Play"}</span>
              </button>
              <button
                type="button"
                disabled={points.length === 0 || currentIndex >= points.length - 1}
                onClick={() => {
                  setPlaying(false);
                  setCurrentIndex((i) => Math.min(points.length - 1, i + 1));
                }}
                title="Next point"
                className="inline-flex size-8 items-center justify-center rounded-xl border border-line bg-surface text-muted hover:text-ink disabled:opacity-40 cursor-pointer"
              >
                <SkipForward className="size-3.5" />
              </button>
            </div>

            {/* Playback Speed Multipliers */}
            <div className="flex items-center gap-1 rounded-xl border border-line bg-surface p-0.5">
              {([1, 2, 5, 10] as const).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setSpeedMultiplier(spd)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold transition cursor-pointer ${
                    speedMultiplier === spd
                      ? "bg-accent text-accent-ink"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={Math.max(0, points.length - 1)}
              value={Math.min(currentIndex, Math.max(0, points.length - 1))}
              disabled={points.length <= 1}
              onChange={(e) => {
                setPlaying(false);
                setCurrentIndex(Number(e.target.value));
              }}
              className="h-2 flex-1 cursor-pointer accent-accent"
            />
            <span className="num min-w-[74px] text-right font-mono text-[11px] font-semibold text-muted">
              {points.length > 0 ? `${currentIndex + 1} / ${points.length}` : "0 / 0"}
            </span>
          </div>

          {/* Synced Telemetry Readout at Active Scrubber Point */}
          {activePoint ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
              <div
                className={`rounded-xl border px-2.5 py-2 ${
                  activeSpeedBreached
                    ? "border-rose-300 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/40"
                    : "border-line bg-surface"
                }`}
              >
                <p className="flex items-center gap-1 text-[10px] font-medium text-muted">
                  <Gauge className="size-3" /> Speed
                </p>
                <p className={`num mt-0.5 text-xs font-bold ${activeSpeedBreached ? "text-rose-700 dark:text-rose-300" : "text-ink"}`}>
                  {Math.round(activePoint.speed_kmh)} km/h
                </p>
              </div>

              <div
                className={`rounded-xl border px-2.5 py-2 ${
                  activeTempBreached
                    ? "border-rose-300 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/40"
                    : "border-line bg-surface"
                }`}
              >
                <p className="flex items-center gap-1 text-[10px] font-medium text-muted">
                  <Snowflake className="size-3" /> Cold-Chain
                </p>
                <p className={`num mt-0.5 text-xs font-bold ${activeTempBreached ? "text-rose-700 dark:text-rose-300" : "text-ink"}`}>
                  {activePoint.temp_c !== null && activePoint.temp_c !== undefined
                    ? `${activePoint.temp_c.toFixed(1)}°C`
                    : "—"}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                <p className="flex items-center gap-1 text-[10px] font-medium text-muted">
                  <Power className="size-3" /> Ignition
                </p>
                <p className="mt-0.5 text-xs font-bold text-ink">
                  {activePoint.ignition_on === true
                    ? "ON"
                    : activePoint.ignition_on === false
                      ? "OFF"
                      : "—"}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                <p className="flex items-center gap-1 text-[10px] font-medium text-muted">
                  <DoorOpen className="size-3" /> Door
                </p>
                <p className={`mt-0.5 text-xs font-bold ${activePoint.door_open ? "text-amber-600 dark:text-amber-400" : "text-ink"}`}>
                  {activePoint.door_open === true
                    ? "OPEN"
                    : activePoint.door_open === false
                      ? "Closed"
                      : "—"}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                <p className="flex items-center gap-1 text-[10px] font-medium text-muted">
                  <Satellite className="size-3" /> Sats
                </p>
                <p className="num mt-0.5 text-xs font-bold text-ink">
                  {activePoint.satellites ?? "—"}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-surface px-2.5 py-2">
                <p className="flex items-center gap-1 text-[10px] font-medium text-muted">
                  <Battery className="size-3" /> Battery
                </p>
                <p className="num mt-0.5 text-xs font-bold text-ink">
                  {activePoint.battery_v !== null && activePoint.battery_v !== undefined
                    ? `${activePoint.battery_v}V`
                    : "—"}
                </p>
              </div>
            </div>
          ) : null}

          {/* Synced Speed & Cold-Chain Temp Sparkline */}
          {points.length > 1 ? (
            <div className="rounded-xl border border-line bg-surface p-2.5">
              <div className="mb-1 flex items-center justify-between text-[10.5px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                  <Activity className="size-3 text-accent" />
                  Speed (km/h){hasTempData ? " & Cold-Chain Temp (°C)" : ""} Timeline
                </span>
                <div className="flex items-center gap-3 text-muted">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-3 rounded-full bg-indigo-500" />
                    Speed
                  </span>
                  {hasTempData ? (
                    <span className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-3 rounded-full bg-sky-500" />
                      Temp °C
                    </span>
                  ) : null}
                </div>
              </div>
              <svg
                viewBox={`0 0 ${sparkline.W} ${sparkline.H}`}
                className="h-16 w-full cursor-pointer"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  setPlaying(false);
                  setCurrentIndex(Math.round(ratio * (points.length - 1)));
                }}
              >
                <path d={sparkline.speedPath} fill="none" stroke="#6366F1" strokeWidth="2.2" />
                {sparkline.tempPath ? (
                  <path d={sparkline.tempPath} fill="none" stroke="#0EA5E9" strokeWidth="2" strokeDasharray="4 2" />
                ) : null}
                <line
                  x1={sparkline.cursorX}
                  x2={sparkline.cursorX}
                  y1={2}
                  y2={sparkline.H - 2}
                  stroke="#F43F5E"
                  strokeWidth="2"
                />
              </svg>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
