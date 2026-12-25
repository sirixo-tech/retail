"use client";

import { confirmAction, DatePicker, ErrorStateBanner, Modal, notify, StatusBadge } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Gauge,
  KeyRound,
  Package,
  PauseCircle,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Search,
  ShieldCheck,
  ShoppingBag,
  SkipForward,
  Snowflake,
  Trash2,
  Truck,
  Unlink,
  UserCheck,
  Warehouse,
  Wifi,
  WifiOff,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  DetectedTracker,
  FleetDispatchableItem,
  FleetDriverRowDto,
  FleetFuelType,
  FleetGpsAuthMode,
  FleetGpsDevice,
  FleetGpsDevicePingStatus,
  FleetGpsDevicesIndexPayload,
  FleetGpsProvider,
  FleetStopStatus,
  FleetStopType,
  FleetTelemetryPriority,
  FleetTripDto,
  FleetTripStatus,
  FleetTripStopDto,
  FleetVehicleDto,
  FleetVehicleStatus,
  FleetVehicleType,
} from "@/components/fleet/types";
import { formatRelativeAge } from "@/components/fleet/telemetry-status";
import {
  FLEET_LIVERY_COLORS,
  FleetVehicleSvg,
  VEHICLE_TYPE_META,
} from "@/components/fleet/vehicle-illustrations";

export interface FleetStoreOption {
  id: string;
  name: string;
  code?: string;
  city?: string | null;
  address?: string | null;
  location_role?: string | null;
}

export const FLEET_VEHICLE_TYPES: FleetVehicleType[] = [
  "two_wheeler",
  "ev_three_wheeler",
  "cargo_van",
  "mini_truck",
  "box_truck",
  "heavy_truck",
  "reefer_truck",
];

export function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export async function fleetApiRequest<T>(
  url: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const { method = "GET", body, signal } = options;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    const xsrf = getCsrfToken();
    if (xsrf) {
      headers["X-XSRF-TOKEN"] = xsrf;
    }
  }

  const res = await fetch(url, {
    method,
    credentials: "include",
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });

  const parsed = (await res.json().catch(() => null)) as
    | {
        data?: T;
        message?: string;
        error?: { message?: string; code?: string };
        errors?: Record<string, string[]>;
      }
    | null;

  if (!res.ok) {
    const firstFieldError = parsed?.errors
      ? Object.values(parsed.errors)
          .flat()
          .find((m) => typeof m === "string" && m.trim().length > 0)
      : null;
    const msg =
      firstFieldError ||
      parsed?.error?.message ||
      parsed?.message ||
      `Request failed (HTTP ${res.status}).`;
    throw new Error(msg);
  }

  return (parsed && "data" in parsed ? parsed.data : parsed) as T;
}

export function formatTimeInZone(iso?: string | null, timeZone = "Asia/Kolkata"): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 5);
  }
}

/* ============================================================================
 * 1. ADD / EDIT VEHICLE MODAL
 * ========================================================================== */

interface VehicleModalProps {
  open: boolean;
  vehicle: FleetVehicleDto | null;
  stores: FleetStoreOption[];
  drivers: FleetDriverRowDto[];
  onClose: () => void;
  onSaved: () => void;
}

const GPS_PROVIDERS: Array<{ value: FleetGpsProvider; label: string }> = [
  { value: "traccar", label: "Traccar Server (JSON)" },
  { value: "osmand", label: "OsmAnd / HTTP Query" },
  { value: "teltonika", label: "Teltonika (FMB/FMC)" },
  { value: "concox_gt06", label: "Concox / GT06N" },
  { value: "ais140", label: "AIS-140 (India IRNSS)" },
  { value: "obd2", label: "OBD-II Plug & Play" },
  { value: "fleetx", label: "Fleetx Bridge" },
  { value: "loconav", label: "LocoNav Bridge" },
  { value: "generic_webhook", label: "Generic JSON Webhook" },
];

const GPS_AUTH_MODES: Array<{ value: FleetGpsAuthMode; label: string }> = [
  { value: "device_token", label: "Per-Device Bearer Token" },
  { value: "hmac_sha256", label: "HMAC-SHA256 Signed Webhook" },
  { value: "tenant_webhook_imei", label: "Tenant Webhook + IMEI" },
];

const TELEMETRY_PRIORITIES: Array<{ value: FleetTelemetryPriority; label: string; hint: string }> = [
  { value: "hardware_primary", label: "Hardware GPS Primary", hint: "Hardware GPS preferred; falls back to Driver App if stale" },
  { value: "driver_primary", label: "Driver App Primary", hint: "Driver PWA preferred; falls back to Hardware GPS if stale" },
  { value: "latest_wins", label: "Latest Signal Wins", hint: "Always use whichever source pinged most recently" },
];

export function VehicleModal({
  open,
  vehicle,
  stores,
  drivers,
  onClose,
  onSaved,
}: VehicleModalProps) {
  const isEdit = Boolean(vehicle);

  const [vehicleType, setVehicleType] = useState<FleetVehicleType>("box_truck");
  const [colorHex, setColorHex] = useState<string>("#6D28D9");
  const [code, setCode] = useState("");
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [name, setName] = useState("");
  const [maxLoadKg, setMaxLoadKg] = useState("1000");
  const [fuelType, setFuelType] = useState<FleetFuelType>("diesel");
  const [status, setStatus] = useState<FleetVehicleStatus>("idle");
  const [homeStoreId, setHomeStoreId] = useState("");
  const [assignedDriverId, setAssignedDriverId] = useState("");
  const [rcNumber, setRcNumber] = useState("");
  const [insuranceExpiresOn, setInsuranceExpiresOn] = useState("");
  const [notes, setNotes] = useState("");
  const [loadTouched, setLoadTouched] = useState(false);
  const [colorTouched, setColorTouched] = useState(false);

  // Cold-Chain & Safety fields
  const [isColdChain, setIsColdChain] = useState(false);
  const [targetTempMinC, setTargetTempMinC] = useState("");
  const [targetTempMaxC, setTargetTempMaxC] = useState("");
  const [speedLimitKmh, setSpeedLimitKmh] = useState("");
  const [telemetryPriority, setTelemetryPriority] = useState<FleetTelemetryPriority>("hardware_primary");

  // GPS Hardware Tracker state
  const [pairedDevice, setPairedDevice] = useState<FleetGpsDevice | null>(null);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [deviceSaving, setDeviceSaving] = useState(false);
  const [trackerImei, setTrackerImei] = useState("");
  const [trackerModel, setTrackerModel] = useState("");
  const [trackerProvider, setTrackerProvider] = useState<FleetGpsProvider>("traccar");
  const [trackerAuthMode, setTrackerAuthMode] = useState<FleetGpsAuthMode>("device_token");
  const [hasIgnitionSensor, setHasIgnitionSensor] = useState(true);
  const [hasTempSensor, setHasTempSensor] = useState(false);
  const [hasDoorSensor, setHasDoorSensor] = useState(false);
  const [hasFuelSensor, setHasFuelSensor] = useState(false);
  const [hasObd2, setHasObd2] = useState(false);
  const [ingestEndpoints, setIngestEndpoints] = useState<FleetGpsDevicesIndexPayload["ingest_endpoints"] | null>(null);
  const [detectedTrackers, setDetectedTrackers] = useState<DetectedTracker[]>([]);
  const [detectedLoading, setDetectedLoading] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [pingStatus, setPingStatus] = useState<FleetGpsDevicePingStatus | null>(null);
  const [pingLoading, setPingLoading] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [newlySavedVehicleId, setNewlySavedVehicleId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPingStatus = useCallback(async (deviceId: string) => {
    setPingLoading(true);
    try {
      const data = await fleetApiRequest<FleetGpsDevicePingStatus>(
        `/api/v1/fleet/devices/${deviceId}/ping-status`,
      );
      setPingStatus(data);
    } catch {
      // non-fatal
    } finally {
      setPingLoading(false);
    }
  }, []);

  const fetchDetectedTrackers = useCallback(async () => {
    setDetectedLoading(true);
    try {
      const res = await fleetApiRequest<{ detected?: DetectedTracker[] }>("/api/v1/fleet/devices/detected");
      setDetectedTrackers(Array.isArray(res?.detected) ? res.detected : []);
    } catch {
      setDetectedTrackers([]);
    } finally {
      setDetectedLoading(false);
    }
  }, []);

  const loadPairedDevice = useCallback(
    async (vehicleId: string | null) => {
      setDeviceLoading(true);
      try {
        const url = vehicleId
          ? `/api/v1/fleet/devices?vehicle_id=${encodeURIComponent(vehicleId)}`
          : "/api/v1/fleet/devices";
        const res = await fleetApiRequest<FleetGpsDevicesIndexPayload>(url);
        if (res?.ingest_endpoints) {
          setIngestEndpoints(res.ingest_endpoints);
        }
        const dev = vehicleId ? (res?.devices ?? []).find((d) => d.vehicle_id === vehicleId) ?? null : null;
        setPairedDevice(dev);
        if (dev) {
          setTrackerImei(dev.imei);
          setTrackerModel(dev.device_model ?? "");
          setTrackerProvider(dev.provider);
          setTrackerAuthMode(dev.auth_mode);
          setHasIgnitionSensor(Boolean(dev.has_ignition_sensor));
          setHasTempSensor(Boolean(dev.has_temp_sensor));
          setHasDoorSensor(Boolean(dev.has_door_sensor));
          setHasFuelSensor(Boolean(dev.has_fuel_sensor));
          setHasObd2(Boolean(dev.has_obd2));
          void fetchPingStatus(dev.id);
        } else {
          setPingStatus(null);
        }
      } catch {
        setPairedDevice(null);
      } finally {
        setDeviceLoading(false);
      }
    },
    [fetchPingStatus],
  );

  const wasOpenRef = useRef(false);
  const storesRef = useRef(stores);
  useEffect(() => {
    storesRef.current = stores;
  }, [stores]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setError(null);
    setRevealedToken(null);
    setRevealedSecret(null);
    setPingStatus(null);
    setNewlySavedVehicleId(null);
    void fetchDetectedTrackers();

    if (vehicle) {
      setVehicleType(vehicle.vehicle_type);
      setColorHex(vehicle.color_hex || "#6D28D9");
      setCode(vehicle.code);
      setRegistrationNumber(vehicle.registration_number ?? "");
      setName(vehicle.name);
      setMaxLoadKg(String(vehicle.max_load_kg ?? 1000));
      setFuelType(vehicle.fuel_type);
      setStatus(vehicle.status);
      setHomeStoreId(vehicle.home_store_id ?? "");
      setAssignedDriverId(vehicle.assigned_driver_id ?? "");
      setRcNumber(vehicle.rc_number ?? "");
      setInsuranceExpiresOn(vehicle.insurance_expires_on ?? "");
      setNotes(vehicle.notes ?? "");
      setIsColdChain(Boolean(vehicle.is_cold_chain));
      setTargetTempMinC(
        vehicle.target_temp_min_c !== null && vehicle.target_temp_min_c !== undefined
          ? String(vehicle.target_temp_min_c)
          : "",
      );
      setTargetTempMaxC(
        vehicle.target_temp_max_c !== null && vehicle.target_temp_max_c !== undefined
          ? String(vehicle.target_temp_max_c)
          : "",
      );
      setSpeedLimitKmh(
        vehicle.speed_limit_kmh !== null && vehicle.speed_limit_kmh !== undefined
          ? String(vehicle.speed_limit_kmh)
          : "",
      );
      setTelemetryPriority(vehicle.telemetry_priority ?? "hardware_primary");
      setTrackerImei("");
      setTrackerModel("");
      setTrackerProvider("traccar");
      setTrackerAuthMode("device_token");
      setHasIgnitionSensor(true);
      setHasTempSensor(Boolean(vehicle.is_cold_chain));
      setHasDoorSensor(Boolean(vehicle.is_cold_chain));
      setHasFuelSensor(false);
      setHasObd2(false);
      setLoadTouched(true);
      setColorTouched(true);
      void loadPairedDevice(vehicle.id);
    } else {
      const def = VEHICLE_TYPE_META.box_truck;
      setVehicleType("box_truck");
      setColorHex(def?.defaultColor || "#6D28D9");
      setCode("");
      setRegistrationNumber("");
      setName("");
      setMaxLoadKg(String(def?.defaultLoadKg ?? 1000));
      setFuelType("diesel");
      setStatus("idle");
      setHomeStoreId(storesRef.current[0]?.id ?? "");
      setAssignedDriverId("");
      setRcNumber("");
      setInsuranceExpiresOn("");
      setNotes("");
      setIsColdChain(false);
      setTargetTempMinC("");
      setTargetTempMaxC("");
      setSpeedLimitKmh("80");
      setTelemetryPriority("hardware_primary");
      setPairedDevice(null);
      setTrackerImei("");
      setTrackerModel("");
      setTrackerProvider("traccar");
      setTrackerAuthMode("device_token");
      setHasIgnitionSensor(true);
      setHasTempSensor(false);
      setHasDoorSensor(false);
      setHasFuelSensor(false);
      setHasObd2(false);
      setLoadTouched(false);
      setColorTouched(false);
      void loadPairedDevice(null);
    }
  }, [open, vehicle, fetchDetectedTrackers, loadPairedDevice]);

  function handleSelectType(nextType: FleetVehicleType) {
    setVehicleType(nextType);
    const meta = VEHICLE_TYPE_META[nextType];
    if (!isEdit && meta) {
      if (!loadTouched) {
        setMaxLoadKg(String(meta.defaultLoadKg));
      }
      if (!colorTouched && meta.defaultColor) {
        setColorHex(meta.defaultColor);
      }
      if (nextType === "ev_three_wheeler") {
        setFuelType("electric");
      } else if (nextType === "two_wheeler") {
        setFuelType("petrol");
      }
      if (nextType === "reefer_truck") {
        setIsColdChain(true);
        setHasTempSensor(true);
        setHasDoorSensor(true);
        if (!targetTempMinC) setTargetTempMinC("2");
        if (!targetTempMaxC) setTargetTempMaxC("8");
      }
    }
  }

  const webhookUrlForProvider = useMemo(() => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    if (trackerProvider === "traccar") {
      return ingestEndpoints?.traccar || `${origin}/api/v1/telematics/ingest/traccar`;
    }
    if (trackerProvider === "osmand") {
      return ingestEndpoints?.osmand || `${origin}/api/v1/telematics/ingest/osmand`;
    }
    const tpl = ingestEndpoints?.webhook || `${origin}/api/v1/telematics/ingest/webhook/{provider}`;
    return tpl.replace("{provider}", trackerProvider);
  }, [ingestEndpoints, trackerProvider]);

  function copyValue(key: string, val: string) {
    if (!val) return;
    void navigator.clipboard.writeText(val);
    setCopiedField(key);
    notify.success("Copied to clipboard.");
    setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 2000);
  }

  async function saveOrPairTracker(targetVehicleId: string): Promise<{ tokenIssued: boolean }> {
    const cleanImei = trackerImei.trim();
    if (!cleanImei) {
      return { tokenIssued: false };
    }
    const devicePayload = {
      vehicle_id: targetVehicleId,
      device_model: trackerModel.trim() || null,
      provider: trackerProvider,
      auth_mode: trackerAuthMode,
      has_ignition_sensor: hasIgnitionSensor,
      has_temp_sensor: hasTempSensor,
      has_door_sensor: hasDoorSensor,
      has_fuel_sensor: hasFuelSensor,
      has_obd2: hasObd2,
    };

    if (pairedDevice) {
      const updated = await fleetApiRequest<FleetGpsDevice>(`/api/v1/fleet/devices/${pairedDevice.id}`, {
        method: "PUT",
        body: devicePayload,
      });
      setPairedDevice(updated);
      return { tokenIssued: false };
    }

    const created = await fleetApiRequest<FleetGpsDevice>("/api/v1/fleet/devices", {
      method: "POST",
      body: {
        ...devicePayload,
        imei: cleanImei,
      },
    });
    setPairedDevice(created);
    setRevealedToken(created.ingest_token ?? null);
    setRevealedSecret(created.webhook_secret ?? null);
    void fetchPingStatus(created.id);
    void fetchDetectedTrackers();
    return { tokenIssued: Boolean(created.ingest_token) };
  }

  async function handleSaveTrackerOnly() {
    const targetVehicleId = vehicle?.id ?? newlySavedVehicleId;
    if (!targetVehicleId) {
      setError("Save the vehicle first (or enter IMEI and click Add Vehicle to pair automatically).");
      return;
    }
    if (!trackerImei.trim()) {
      setError("Enter a GPS tracker IMEI or pick a detected unpaired tracker.");
      return;
    }
    setDeviceSaving(true);
    setError(null);
    try {
      const { tokenIssued } = await saveOrPairTracker(targetVehicleId);
      notify.success(
        tokenIssued
          ? "GPS hardware tracker paired! Copy the one-time token below."
          : "GPS hardware tracker settings updated.",
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save GPS hardware tracker.");
    } finally {
      setDeviceSaving(false);
    }
  }

  async function handleRotateToken() {
    if (!pairedDevice) return;
    const confirmed = await confirmAction({
      title: "Rotate GPS device token?",
      message:
        "The existing ingest token will immediately stop authenticating pings. Update your hardware tracker config with the new token.",
      confirmLabel: "Rotate Token",
      tone: "warning",
    });
    if (!confirmed) return;
    setRotatingToken(true);
    try {
      const res = await fleetApiRequest<{
        id: string;
        imei: string;
        ingest_token: string;
        webhook_secret?: string | null;
      }>(`/api/v1/fleet/devices/${pairedDevice.id}/rotate-token`, {
        method: "POST",
        body: { rotate_webhook_secret: true },
      });
      setRevealedToken(res.ingest_token ?? null);
      setRevealedSecret(res.webhook_secret ?? null);
      notify.success("Rotated GPS tracker token. Copy and update your device now.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to rotate tracker token.");
    } finally {
      setRotatingToken(false);
    }
  }

  async function handleUnpairTracker() {
    if (!pairedDevice) return;
    const confirmed = await confirmAction({
      title: `Unpair GPS tracker ${pairedDevice.imei}?`,
      message: "This disconnects and disables the hardware tracker from this vehicle.",
      confirmLabel: "Unpair Tracker",
      tone: "danger",
    });
    if (!confirmed) return;
    setDeviceSaving(true);
    try {
      await fleetApiRequest(`/api/v1/fleet/devices/${pairedDevice.id}`, { method: "DELETE" });
      setPairedDevice(null);
      setTrackerImei("");
      setRevealedToken(null);
      setRevealedSecret(null);
      setPingStatus(null);
      notify.success("GPS hardware tracker unpaired.");
      onSaved();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to unpair GPS tracker.");
    } finally {
      setDeviceSaving(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    const cleanName = name.trim();
    const parsedLoad = Number(maxLoadKg);

    if (!cleanCode) {
      setError("Vehicle code is required (e.g., KA-01-284).");
      return;
    }
    if (!cleanName) {
      setError("Vehicle display name is required (e.g., Tata Ace Gold #1).");
      return;
    }
    if (!Number.isFinite(parsedLoad) || parsedLoad <= 0) {
      setError("Max load capacity must be a positive number in kg.");
      return;
    }

    const parsedMinTemp = targetTempMinC.trim() !== "" ? Number(targetTempMinC) : null;
    const parsedMaxTemp = targetTempMaxC.trim() !== "" ? Number(targetTempMaxC) : null;
    if (
      isColdChain &&
      parsedMinTemp !== null &&
      parsedMaxTemp !== null &&
      Number.isFinite(parsedMinTemp) &&
      Number.isFinite(parsedMaxTemp) &&
      parsedMinTemp > parsedMaxTemp
    ) {
      setError("Cold-chain Min °C must be less than or equal to Max °C.");
      return;
    }

    const parsedSpeedLimit = speedLimitKmh.trim() !== "" ? parseInt(speedLimitKmh, 10) : null;
    if (parsedSpeedLimit !== null && (!Number.isFinite(parsedSpeedLimit) || parsedSpeedLimit < 10 || parsedSpeedLimit > 200)) {
      setError("Overspeed limit must be between 10 and 200 km/h.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        code: cleanCode,
        registration_number: registrationNumber.trim() || null,
        name: cleanName,
        vehicle_type: vehicleType,
        color_hex: colorHex,
        max_load_kg: parsedLoad,
        fuel_type: fuelType,
        status,
        home_store_id: homeStoreId || null,
        assigned_driver_id: assignedDriverId || null,
        rc_number: rcNumber.trim() || null,
        insurance_expires_on: insuranceExpiresOn || null,
        notes: notes.trim() || null,
        is_cold_chain: isColdChain,
        target_temp_min_c: isColdChain && parsedMinTemp !== null && Number.isFinite(parsedMinTemp) ? parsedMinTemp : null,
        target_temp_max_c: isColdChain && parsedMaxTemp !== null && Number.isFinite(parsedMaxTemp) ? parsedMaxTemp : null,
        speed_limit_kmh: parsedSpeedLimit,
        telemetry_priority: telemetryPriority,
      };

      let savedVehicleId = vehicle?.id ?? newlySavedVehicleId;
      if (savedVehicleId) {
        await fleetApiRequest<FleetVehicleDto>(`/api/v1/fleet/vehicles/${savedVehicleId}`, {
          method: "PUT",
          body: payload,
        });
      } else {
        const createdVeh = await fleetApiRequest<FleetVehicleDto>("/api/v1/fleet/vehicles", {
          method: "POST",
          body: payload,
        });
        savedVehicleId = createdVeh.id;
        setNewlySavedVehicleId(createdVeh.id);
      }

      let tokenIssued = false;
      if (savedVehicleId && trackerImei.trim()) {
        const res = await saveOrPairTracker(savedVehicleId);
        tokenIssued = res.tokenIssued;
      }

      onSaved();
      if (tokenIssued) {
        notify.success(`Saved ${cleanCode} & paired GPS tracker! Copy your one-time token before closing.`);
      } else {
        notify.success(isEdit ? `Updated vehicle ${cleanCode}.` : `Added vehicle ${cleanCode} to fleet.`);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save vehicle.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!vehicle) return;
    const confirmed = await confirmAction({
      title: `Remove ${vehicle.code}?`,
      message:
        "This removes the vehicle from active dispatch. Historical completed trips remain preserved for reporting.",
      confirmLabel: "Remove vehicle",
      cancelLabel: "Keep vehicle",
      tone: "danger",
    });
    if (!confirmed) return;

    setDeleting(true);
    setError(null);
    try {
      await fleetApiRequest(`/api/v1/fleet/vehicles/${vehicle.id}`, {
        method: "DELETE",
      });
      notify.success(`Removed vehicle ${vehicle.code}.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove vehicle.");
    } finally {
      setDeleting(false);
    }
  }

  const pingBadge = useMemo(() => {
    if (!pairedDevice) return null;
    if (pingLoading && !pingStatus) {
      return {
        text: "Checking GPS signal...",
        cls: "border-line bg-surface-muted text-muted",
        live: false,
      };
    }
    if (pingStatus?.is_live) {
      const satsPart =
        typeof pingStatus.last_satellites === "number" ? ` · ${pingStatus.last_satellites} sats` : "";
      const agePart =
        pingStatus.seconds_since_last_ping !== null
          ? ` · ${formatRelativeAge(pingStatus.seconds_since_last_ping)}`
          : "";
      return {
        text: `Connected${satsPart}${agePart}`,
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300",
        live: true,
      };
    }
    if (pingStatus?.last_seen_at && pingStatus.seconds_since_last_ping !== null) {
      return {
        text: `Last seen ${formatRelativeAge(pingStatus.seconds_since_last_ping)}`,
        cls: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300",
        live: false,
      };
    }
    return {
      text: "Waiting for GPS signal...",
      cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
      live: false,
    };
  }, [pairedDevice, pingStatus, pingLoading]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      tone="brand"
      icon={<Truck className="size-5" />}
      eyebrow="Fleet Telematics & Asset Setup"
      title={isEdit ? `Edit Vehicle · ${vehicle?.code}` : "Add Fleet Vehicle"}
      description="Configure vehicle class, cold-chain safety thresholds, and live hardware GPS tracker pairing."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div>
            {isEdit ? (
              <button
                type="button"
                disabled={deleting || submitting}
                onClick={() => void handleDelete()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer"
              >
                <Trash2 className="size-3.5" />
                <span>{deleting ? "Removing..." : "Delete vehicle"}</span>
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting || deleting}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              {revealedToken ? "Done" : "Cancel"}
            </button>
            <button
              type="submit"
              form="fleet-vehicle-form"
              disabled={submitting || deleting}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Check className="size-3.5" />
              <span>{submitting ? "Saving..." : isEdit || newlySavedVehicleId ? "Save Changes" : "Add Vehicle"}</span>
            </button>
          </div>
        </div>
      }
    >
      <form id="fleet-vehicle-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
        {error ? <ErrorStateBanner title="Could not save vehicle" message={error} /> : null}

        {/* Visual 7-type SVG Selector */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <label className="text-xs font-semibold text-ink">Vehicle Class</label>
            <span className="text-[11px] font-medium text-muted">
              {VEHICLE_TYPE_META[vehicleType]?.label ?? vehicleType}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {FLEET_VEHICLE_TYPES.map((typeKey) => {
              const meta = VEHICLE_TYPE_META[typeKey];
              const selected = vehicleType === typeKey;
              return (
                <button
                  key={typeKey}
                  type="button"
                  onClick={() => handleSelectType(typeKey)}
                  className={`flex flex-col items-center justify-between gap-1.5 rounded-2xl border p-2.5 text-center transition cursor-pointer ${
                    selected
                      ? "border-accent bg-accent-soft/60 ring-1 ring-accent/30"
                      : "border-line bg-surface hover:border-accent/40 hover:bg-surface-muted/60"
                  }`}
                >
                  <FleetVehicleSvg type={typeKey} color={colorHex} size="sm" />
                  <span className={`text-[11px] font-semibold leading-tight ${selected ? "text-accent" : "text-ink"}`}>
                    {meta?.shortLabel ?? typeKey}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Livery Color & Live Preview */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-muted/40 px-4 py-3">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-ink">Livery Accent</p>
            <div className="flex flex-wrap items-center gap-2">
              {FLEET_LIVERY_COLORS.map((swatch) => {
                const active = colorHex.toLowerCase() === swatch.hex.toLowerCase();
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    title={swatch.name}
                    aria-label={swatch.name}
                    onClick={() => {
                      setColorHex(swatch.hex);
                      setColorTouched(true);
                    }}
                    className={`flex size-6 items-center justify-center rounded-full border-2 transition cursor-pointer ${
                      active ? "scale-110 border-ink shadow-xs" : "border-white/70 dark:border-black/50 hover:scale-105"
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  >
                    {active ? <Check className="size-3 text-white" /> : null}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2">
            <FleetVehicleSvg type={vehicleType} color={colorHex} size="md" />
            <div className="text-right">
              <p className="text-xs font-bold text-ink">{code.trim().toUpperCase() || "VH-001"}</p>
              <p className="text-[11px] text-muted">{maxLoadKg || "0"} kg max</p>
            </div>
          </div>
        </div>

        {/* Core Identity */}
        <div className="grid gap-3.5 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">
              Fleet Code <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="KA-01-284"
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">
              Display Name <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Tata Ace Gold #1"
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Registration No.</label>
            <input
              type="text"
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder="KA 01 AB 2840"
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            />
          </div>
        </div>

        {/* Capacity & Powertrain */}
        <div className="grid gap-3.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Max Load (kg)</label>
            <input
              type="number"
              min={1}
              step="1"
              value={maxLoadKg}
              onChange={(e) => {
                setMaxLoadKg(e.target.value);
                setLoadTouched(true);
              }}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Fuel / Powertrain</label>
            <select
              value={fuelType}
              onChange={(e) => setFuelType(e.target.value as FleetFuelType)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="diesel">Diesel</option>
              <option value="petrol">Petrol</option>
              <option value="cng">CNG</option>
              <option value="electric">Electric (EV)</option>
            </select>
          </div>
        </div>

        {/* Home Hub, Driver, Status */}
        <div className="grid gap-3.5 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Home Store / Warehouse</label>
            <select
              value={homeStoreId}
              onChange={(e) => setHomeStoreId(e.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="">Unassigned depot</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.location_role === "warehouse" ? " (Warehouse)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Assigned Driver</label>
            <select
              value={assignedDriverId}
              onChange={(e) => setAssignedDriverId(e.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="">Unassigned</option>
              {drivers.map((d) => (
                <option key={d.driver_id} value={d.driver_id}>
                  {d.name}
                  {d.assigned_vehicle && d.assigned_vehicle.id !== vehicle?.id
                    ? ` (currently ${d.assigned_vehicle.code})`
                    : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Vehicle Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as FleetVehicleStatus)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="idle">Idle / Ready</option>
              <option value="in_transit">In Transit</option>
              <option value="delayed">Delayed</option>
              <option value="maintenance">Maintenance</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        {/* Compliance & Notes */}
        <div className="grid gap-3.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">RC / Permit Number</label>
            <input
              type="text"
              value={rcNumber}
              onChange={(e) => setRcNumber(e.target.value)}
              placeholder="RC-KA01-99812"
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Insurance Expiry</label>
            <DatePicker
              value={insuranceExpiresOn}
              onChange={setInsuranceExpiresOn}
              placeholder="Select expiry date"
              triggerClassName="h-9 w-full rounded-xl border-line text-xs"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-ink">Notes</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Cold-chain capability, service reminders, depot bay..."
            className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-accent"
          />
        </div>

        {/* ================================================================
         * COLD-CHAIN & SAFETY THRESHOLDS
         * ============================================================== */}
        <div className="space-y-3.5 rounded-2xl border border-line bg-surface-muted/35 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                <Snowflake className="size-4" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-ink">Cold-Chain &amp; Safety</h4>
                <p className="text-[11px] text-muted">
                  Configure refrigerated cargo temperature bounds, overspeed alerts, and GPS failover priority.
                </p>
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={isColdChain}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setIsColdChain(checked);
                  if (checked) {
                    setHasTempSensor(true);
                    if (!targetTempMinC) setTargetTempMinC("2");
                    if (!targetTempMaxC) setTargetTempMaxC("8");
                  }
                }}
                className="size-3.5 rounded accent-accent"
              />
              <span>Cold-Chain Refrigerated</span>
            </label>
          </div>

          {isColdChain ? (
            <div className="space-y-2.5 rounded-xl border border-sky-200/80 bg-sky-50/50 p-3 dark:border-sky-900/60 dark:bg-sky-950/25">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                  Target Temperature Envelope (°C)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setTargetTempMinC("2");
                      setTargetTempMaxC("8");
                    }}
                    className="rounded-lg border border-sky-200 bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:text-sky-300 cursor-pointer"
                  >
                    Chilled (2° to 8°C)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetTempMinC("-22");
                      setTargetTempMaxC("-18");
                    }}
                    className="rounded-lg border border-sky-200 bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:text-sky-300 cursor-pointer"
                  >
                    Frozen (-22° to -18°C)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetTempMinC("12");
                      setTargetTempMaxC("18");
                    }}
                    className="rounded-lg border border-sky-200 bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:text-sky-300 cursor-pointer"
                  >
                    Fresh Produce (12° to 18°C)
                  </button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Target Min °C</label>
                  <input
                    type="number"
                    step="0.5"
                    min={-50}
                    max={50}
                    value={targetTempMinC}
                    onChange={(e) => setTargetTempMinC(e.target.value)}
                    placeholder="e.g. 2"
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Target Max °C</label>
                  <input
                    type="number"
                    step="0.5"
                    min={-50}
                    max={50}
                    value={targetTempMaxC}
                    onChange={(e) => setTargetTempMaxC(e.target.value)}
                    placeholder="e.g. 8"
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>
            </div>
          ) : null}

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-ink">
                <Gauge className="size-3.5 text-muted" />
                Overspeed Alert Limit (km/h)
              </label>
              <input
                type="number"
                min={10}
                max={200}
                step={1}
                value={speedLimitKmh}
                onChange={(e) => setSpeedLimitKmh(e.target.value)}
                placeholder="e.g. 80"
                className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-ink">
                <Radio className="size-3.5 text-muted" />
                Telemetry Source Priority
              </label>
              <select
                value={telemetryPriority}
                onChange={(e) => setTelemetryPriority(e.target.value as FleetTelemetryPriority)}
                className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                {TELEMETRY_PRIORITIES.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* ================================================================
         * GPS HARDWARE TRACKER PAIRING & LIVE SIGNAL STATUS
         * ============================================================== */}
        <div className="space-y-3.5 rounded-2xl border border-line bg-surface-muted/35 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                <Cpu className="size-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-xs font-bold text-ink">GPS Hardware Tracker</h4>
                  {pairedDevice ? (
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                      Paired · {pairedDevice.imei}
                    </span>
                  ) : (
                    <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10px] font-semibold text-muted">
                      Optional · Driver App fallback active
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-muted">
                  Bind an AIS-140, Teltonika, Concox, Traccar, OsmAnd, or OBD-II GPS device for real-time telemetry.
                </p>
              </div>
            </div>

            {pairedDevice && pingBadge ? (
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${pingBadge.cls}`}
                >
                  {pingBadge.live ? <Wifi className="size-3" /> : <WifiOff className="size-3" />}
                  <span>{pingBadge.text}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void fetchPingStatus(pairedDevice.id)}
                  disabled={pingLoading}
                  title="Test / Refresh GPS signal status"
                  className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:text-ink cursor-pointer"
                >
                  <RefreshCw className={`size-3.5 ${pingLoading ? "animate-spin" : ""}`} />
                </button>
              </div>
            ) : null}
          </div>

          {/* 1-Click Detected Unpaired Trackers Picker */}
          {!pairedDevice ? (
            <div className="rounded-xl border border-dashed border-line bg-surface/70 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-ink">
                  Detected Unpaired Trackers ({detectedTrackers.length})
                </span>
                <button
                  type="button"
                  onClick={() => void fetchDetectedTrackers()}
                  disabled={detectedLoading}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                >
                  <RefreshCw className={`size-3 ${detectedLoading ? "animate-spin" : ""}`} />
                  Scan Pings
                </button>
              </div>
              {detectedTrackers.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {detectedTrackers.map((t) => (
                    <button
                      key={t.imei}
                      type="button"
                      onClick={() => {
                        setTrackerImei(t.imei);
                        if (GPS_PROVIDERS.some((p) => p.value === t.provider)) {
                          setTrackerProvider(t.provider as FleetGpsProvider);
                        }
                        notify.info(`Selected detected tracker IMEI ${t.imei}`);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer"
                    >
                      <span className="size-1.5 rounded-full bg-emerald-500" />
                      <span className="font-mono">{t.imei}</span>
                      <span className="opacity-75">· {t.provider}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-muted">
                  Point any new tracker at your ingest URL — unpaired IMEIs appear here automatically for 1-click pairing.
                </p>
              )}
            </div>
          ) : null}

          {deviceLoading ? (
            <div className="h-20 animate-pulse rounded-xl bg-surface-muted" />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">
                    Tracker IMEI / Unique ID
                  </label>
                  <input
                    type="text"
                    value={trackerImei}
                    disabled={Boolean(pairedDevice)}
                    onChange={(e) => setTrackerImei(e.target.value)}
                    placeholder="e.g. 865412051234567"
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-semibold text-ink outline-none focus:border-accent disabled:opacity-70"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">
                    Device Model
                  </label>
                  <input
                    type="text"
                    value={trackerModel}
                    onChange={(e) => setTrackerModel(e.target.value)}
                    placeholder="e.g. Teltonika FMB920 / Concox GT06N"
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">
                    Protocol / Provider
                  </label>
                  <select
                    value={trackerProvider}
                    onChange={(e) => setTrackerProvider(e.target.value as FleetGpsProvider)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  >
                    {GPS_PROVIDERS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">
                    Auth Mode
                  </label>
                  <select
                    value={trackerAuthMode}
                    onChange={(e) => setTrackerAuthMode(e.target.value as FleetGpsAuthMode)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  >
                    {GPS_AUTH_MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Hardware Sensor Toggles */}
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-ink">Connected Hardware Sensors</p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { key: "ign", label: "Ignition (ACC)", checked: hasIgnitionSensor, set: setHasIgnitionSensor },
                    { key: "temp", label: "Cold-Chain Temp", checked: hasTempSensor, set: setHasTempSensor },
                    { key: "door", label: "Cargo Door", checked: hasDoorSensor, set: setHasDoorSensor },
                    { key: "fuel", label: "Fuel Level", checked: hasFuelSensor, set: setHasFuelSensor },
                    { key: "obd", label: "OBD-II CAN", checked: hasObd2, set: setHasObd2 },
                  ].map((s) => (
                    <label
                      key={s.key}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                        s.checked
                          ? "border-accent/40 bg-accent-soft/60 text-accent"
                          : "border-line bg-surface text-muted hover:text-ink"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={s.checked}
                        onChange={(e) => s.set(e.target.checked)}
                        className="size-3.5 rounded accent-accent"
                      />
                      <span>{s.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Copyable Webhook URL & One-Time Device Token */}
              <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-muted">Ingest Webhook URL</span>
                  <button
                    type="button"
                    onClick={() => copyValue("webhook_url", webhookUrlForProvider)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                  >
                    {copiedField === "webhook_url" ? <Check className="size-3" /> : <Copy className="size-3" />}
                    {copiedField === "webhook_url" ? "Copied" : "Copy URL"}
                  </button>
                </div>
                <p className="truncate rounded-lg bg-surface-muted px-2.5 py-1.5 font-mono text-[11px] text-ink">
                  {webhookUrlForProvider}
                </p>

                {revealedToken ? (
                  <div className="mt-2 space-y-2 rounded-xl border border-amber-300/80 bg-amber-50/70 p-2.5 dark:border-amber-800/70 dark:bg-amber-950/35">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                        <ShieldCheck className="size-3.5" />
                        One-Time Device Token (save now — shown once)
                      </span>
                      <button
                        type="button"
                        onClick={() => copyValue("device_token", revealedToken)}
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2 py-0.5 text-[10.5px] font-semibold text-white hover:bg-amber-700 cursor-pointer"
                      >
                        {copiedField === "device_token" ? <Check className="size-3" /> : <Copy className="size-3" />}
                        {copiedField === "device_token" ? "Copied" : "Copy Token"}
                      </button>
                    </div>
                    <p className="break-all rounded-lg bg-surface px-2.5 py-1.5 font-mono text-[11px] font-semibold text-ink">
                      {revealedToken}
                    </p>
                    {revealedSecret && trackerAuthMode === "hmac_sha256" ? (
                      <div className="pt-1">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-bold text-amber-800 dark:text-amber-300">
                            HMAC-SHA256 Webhook Secret
                          </span>
                          <button
                            type="button"
                            onClick={() => copyValue("webhook_secret", revealedSecret)}
                            className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-amber-800 hover:underline dark:text-amber-300 cursor-pointer"
                          >
                            {copiedField === "webhook_secret" ? <Check className="size-3" /> : <Copy className="size-3" />}
                            Copy Secret
                          </button>
                        </div>
                        <p className="break-all rounded-lg bg-surface px-2.5 py-1 font-mono text-[11px] text-ink">
                          {revealedSecret}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Live ping metadata strip when paired */}
                {pairedDevice && pingStatus ? (
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-muted">
                    {pingStatus.last_satellites !== null ? (
                      <span>Sats: <strong className="text-ink">{pingStatus.last_satellites}</strong></span>
                    ) : null}
                    {pingStatus.last_battery_v !== null ? (
                      <span>Battery: <strong className="text-ink">{pingStatus.last_battery_v}V</strong></span>
                    ) : null}
                    {pingStatus.last_gsm_signal_pct !== null ? (
                      <span>GSM: <strong className="text-ink">{pingStatus.last_gsm_signal_pct}%</strong></span>
                    ) : null}
                    {pingStatus.last_ip ? (
                      <span className="font-mono">IP: {pingStatus.last_ip}</span>
                    ) : null}
                  </div>
                ) : null}

                {/* Tracker Action Buttons */}
                {isEdit || newlySavedVehicleId ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={deviceSaving || !trackerImei.trim()}
                        onClick={() => void handleSaveTrackerOnly()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-[11.5px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Check className="size-3.5" />
                        <span>{deviceSaving ? "Saving..." : pairedDevice ? "Update Tracker" : "Pair Tracker & Generate Token"}</span>
                      </button>

                      {pairedDevice ? (
                        <button
                          type="button"
                          disabled={rotatingToken}
                          onClick={() => void handleRotateToken()}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
                        >
                          <KeyRound className="size-3.5 text-amber-500" />
                          <span>{rotatingToken ? "Rotating..." : "Rotate Token"}</span>
                        </button>
                      ) : null}
                    </div>

                    {pairedDevice ? (
                      <button
                        type="button"
                        disabled={deviceSaving}
                        onClick={() => void handleUnpairTracker()}
                        className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11.5px] font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Unlink className="size-3.5" />
                        <span>Unpair</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}

/* ============================================================================
 * 2. CREATE MULTI-STOP TRIP MODAL
 * ========================================================================== */

interface DraftStop {
  key: string;
  stop_type: FleetStopType;
  order_id: string | null;
  stock_transfer_id: string | null;
  store_id: string | null;
  label: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  load_kg: number;
  refNumber?: string;
}

interface CreateTripModalProps {
  open: boolean;
  vehicles: FleetVehicleDto[];
  drivers: FleetDriverRowDto[];
  stores: FleetStoreOption[];
  preselectedVehicleId?: string | null;
  onClose: () => void;
  onCreated: () => void;
}

export function CreateTripModal({
  open,
  vehicles,
  drivers,
  stores,
  preselectedVehicleId,
  onClose,
  onCreated,
}: CreateTripModalProps) {
  const [vehicleId, setVehicleId] = useState("");
  const [driverId, setDriverId] = useState("");
  const [originStoreId, setOriginStoreId] = useState("");
  const [includeHubPickup, setIncludeHubPickup] = useState(true);
  const [optimizeRoute, setOptimizeRoute] = useState(true);
  const [startImmediately, setStartImmediately] = useState(true);
  const [notes, setNotes] = useState("");

  const [items, setItems] = useState<FleetDispatchableItem[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [itemKindFilter, setItemKindFilter] = useState<"all" | "customer_order" | "branch_transfer">("all");
  const [itemSearch, setItemSearch] = useState("");

  const [selectedStops, setSelectedStops] = useState<DraftStop[]>([]);
  const [customStopOpen, setCustomStopOpen] = useState(false);
  const [customLabel, setCustomLabel] = useState("");
  const [customAddress, setCustomAddress] = useState("");
  const [customLoadKg, setCustomLoadKg] = useState("25");
  const [customType, setCustomType] = useState<FleetStopType>("customer_order");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const activeControllerRef = useRef<AbortController | null>(null);
  const vehiclesRef = useRef(vehicles);
  const storesRef = useRef(stores);
  useEffect(() => {
    vehiclesRef.current = vehicles;
  }, [vehicles]);
  useEffect(() => {
    storesRef.current = stores;
  }, [stores]);

  const loadDispatchableItems = useCallback(async () => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const { signal } = controller;

    setItemsLoading(true);
    setItemsError(null);
    try {
      const data = await fleetApiRequest<
        | FleetDispatchableItem[]
        | { items?: FleetDispatchableItem[]; orders?: FleetDispatchableItem[]; transfers?: FleetDispatchableItem[] }
      >("/api/v1/fleet/dispatchable-items", { signal });
      if (signal.aborted) return;
      if (Array.isArray(data)) {
        setItems(data);
      } else if (data && typeof data === "object") {
        if (Array.isArray(data.items)) {
          setItems(data.items);
        } else {
          setItems([...(data.orders ?? []), ...(data.transfers ?? [])]);
        }
      } else {
        setItems([]);
      }
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      setItemsError(err instanceof Error ? err.message : "Failed to load unassigned orders & transfers.");
    } finally {
      if (!signal.aborted && activeControllerRef.current === controller) {
        setItemsLoading(false);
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

    setError(null);
    setSelectedStops([]);
    setCustomStopOpen(false);
    setCustomLabel("");
    setCustomAddress("");
    setCustomLoadKg("25");
    setNotes("");
    setItemSearch("");
    setItemKindFilter("all");

    const currentVehicles = vehiclesRef.current;
    const currentStores = storesRef.current;
    const preferred =
      (preselectedVehicleId ? currentVehicles.find((v) => v.id === preselectedVehicleId) : null) ??
      currentVehicles.find((v) => v.status === "idle") ??
      currentVehicles[0] ??
      null;

    setVehicleId(preferred?.id ?? "");
    setDriverId(preferred?.assigned_driver_id ?? "");
    setOriginStoreId(preferred?.home_store_id ?? currentStores[0]?.id ?? "");
    setIncludeHubPickup(true);
    setOptimizeRoute(true);
    setStartImmediately(true);

    void loadDispatchableItems();
  }, [open, preselectedVehicleId, loadDispatchableItems]);

  useEffect(() => {
    return () => {
      activeControllerRef.current?.abort();
    };
  }, []);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === vehicleId) ?? null,
    [vehicles, vehicleId],
  );

  function handleVehicleChange(nextId: string) {
    setVehicleId(nextId);
    const v = vehicles.find((item) => item.id === nextId);
    if (v) {
      if (v.assigned_driver_id) setDriverId(v.assigned_driver_id);
      if (v.home_store_id) setOriginStoreId(v.home_store_id);
    }
  }

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return items.filter((it) => {
      if (itemKindFilter !== "all" && it.kind !== itemKindFilter) return false;
      if (!q) return true;
      return (
        it.number.toLowerCase().includes(q) ||
        it.label.toLowerCase().includes(q) ||
        (it.address ?? "").toLowerCase().includes(q) ||
        (it.store_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [items, itemKindFilter, itemSearch]);

  const selectedKeySet = useMemo(() => new Set(selectedStops.map((s) => s.key)), [selectedStops]);

  function toggleDispatchableItem(item: FleetDispatchableItem) {
    const key = `${item.kind}:${item.id}`;
    setSelectedStops((prev) => {
      if (prev.some((s) => s.key === key)) {
        return prev.filter((s) => s.key !== key);
      }
      return [
        ...prev,
        {
          key,
          stop_type: item.kind === "branch_transfer" ? "branch_transfer" : "customer_order",
          order_id: item.kind === "customer_order" ? item.id : null,
          stock_transfer_id: item.kind === "branch_transfer" ? item.id : null,
          store_id: item.store_id,
          label: item.label,
          address: item.address,
          lat: item.lat,
          lng: item.lng,
          load_kg: Number(item.load_kg || 0),
          refNumber: item.number,
        },
      ];
    });
  }

  function handleAddCustomStop() {
    const lbl = customLabel.trim();
    if (!lbl) return;
    const loadVal = Math.max(0, Number(customLoadKg) || 0);
    setSelectedStops((prev) => [
      ...prev,
      {
        key: `custom:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        stop_type: customType,
        order_id: null,
        stock_transfer_id: null,
        store_id: null,
        label: lbl,
        address: customAddress.trim() || null,
        lat: null,
        lng: null,
        load_kg: loadVal,
      },
    ]);
    setCustomLabel("");
    setCustomAddress("");
    setCustomLoadKg("25");
    setCustomStopOpen(false);
  }

  function moveStop(index: number, delta: -1 | 1) {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= selectedStops.length) return;
    setSelectedStops((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      if (item) copy.splice(nextIdx, 0, item);
      return copy;
    });
  }

  const totalLoadKg = useMemo(
    () => selectedStops.reduce((sum, s) => sum + (Number(s.load_kg) || 0), 0),
    [selectedStops],
  );
  const maxLoad = selectedVehicle?.max_load_kg ?? 0;
  const loadPct = maxLoad > 0 ? Math.round((totalLoadKg / maxLoad) * 100) : 0;
  const isOverweight = maxLoad > 0 && totalLoadKg > maxLoad;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!vehicleId) {
      setError("Please select a vehicle for this trip.");
      return;
    }
    if (selectedStops.length === 0) {
      setError("Select at least one online order, stock transfer, or custom stop.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const hasOrders = selectedStops.some((s) => s.stop_type === "customer_order");
      const hasTransfers = selectedStops.some(
        (s) => s.stop_type === "branch_transfer" || s.stop_type === "org_indent",
      );
      const tripKind =
        hasOrders && hasTransfers
          ? "mixed"
          : hasTransfers
            ? "branch_replenishment"
            : "customer_delivery";

      const orderIds = selectedStops
        .filter((s) => Boolean(s.order_id))
        .map((s) => s.order_id as string);
      const transferIds = selectedStops
        .filter((s) => Boolean(s.stock_transfer_id))
        .map((s) => s.stock_transfer_id as string);
      const customStops = selectedStops
        .filter((s) => !s.order_id && !s.stock_transfer_id)
        .map((s) => ({
          stop_type: s.stop_type,
          store_id: s.store_id,
          label: s.label,
          address: s.address,
          lat: s.lat,
          lng: s.lng,
          load_kg: s.load_kg,
        }));

      await fleetApiRequest("/api/v1/fleet/trips", {
        method: "POST",
        body: {
          vehicle_id: vehicleId,
          driver_id: driverId || null,
          origin_store_id: originStoreId || null,
          trip_kind: tripKind,
          start_now: startImmediately,
          include_hub_pickup: includeHubPickup,
          optimize_route: optimizeRoute,
          notes: notes.trim() || null,
          order_ids: orderIds,
          transfer_ids: transferIds,
          stops: customStops,
        },
      });

      notify.success(`Dispatched trip for ${selectedVehicle?.code ?? "vehicle"} (${selectedStops.length} stops).`);
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create trip.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Route className="size-4" />
          </div>
          <span>Create Multi-Stop Trip</span>
        </div>
      }
      description="Bundle ready online orders and inter-branch stock transfers onto a vehicle route."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-muted">
            <Package className="size-3.5 text-accent" />
            <span>
              <strong className="text-ink">{selectedStops.length}</strong> stops ·{" "}
              <strong className={isOverweight ? "text-rose-600 dark:text-rose-400" : "text-ink"}>
                {Math.round(totalLoadKg).toLocaleString()} kg
              </strong>
              {maxLoad > 0 ? ` / ${Math.round(maxLoad).toLocaleString()} kg` : ""}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="fleet-create-trip-form"
              disabled={submitting || !vehicleId || selectedStops.length === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Play className="size-3.5" />
              <span>{submitting ? "Creating..." : startImmediately ? "Dispatch Trip" : "Save Planned Trip"}</span>
            </button>
          </div>
        </div>
      }
    >
      <form id="fleet-create-trip-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error ? <ErrorStateBanner title="Could not create trip" message={error} /> : null}

        {/* Vehicle, Driver, Origin Hub */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">
              Vehicle <span className="text-rose-500">*</span>
            </label>
            <select
              value={vehicleId}
              onChange={(e) => handleVehicleChange(e.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="">Select vehicle</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.code} · {v.name} ({Math.round(v.max_load_kg)} kg · {v.status.replace("_", " ")})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Driver</label>
            <select
              value={driverId}
              onChange={(e) => setDriverId(e.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="">Unassigned</option>
              {drivers.map((d) => (
                <option key={d.driver_id} value={d.driver_id}>
                  {d.name}
                  {d.assigned_vehicle ? ` (${d.assigned_vehicle.code})` : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Origin Hub / Store</label>
            <select
              value={originStoreId}
              onChange={(e) => setOriginStoreId(e.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="">Select origin depot</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Route options & live load bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-muted/40 px-4 py-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={includeHubPickup}
                onChange={(e) => setIncludeHubPickup(e.target.checked)}
                className="size-3.5 rounded accent-[var(--accent)]"
              />
              <span>Include hub pickup as Stop 1</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={optimizeRoute}
                onChange={(e) => setOptimizeRoute(e.target.checked)}
                className="size-3.5 rounded accent-[var(--accent)]"
              />
              <span>Optimize stop order (Google Maps)</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={startImmediately}
                onChange={(e) => setStartImmediately(e.target.checked)}
                className="size-3.5 rounded accent-[var(--accent)]"
              />
              <span>Start trip immediately</span>
            </label>
          </div>

          {selectedVehicle ? (
            <div className="flex min-w-[200px] flex-col gap-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-muted">Vehicle Load</span>
                <span
                  className={`num font-bold ${
                    isOverweight
                      ? "text-rose-600 dark:text-rose-400"
                      : loadPct >= 85
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-ink"
                  }`}
                >
                  {Math.round(totalLoadKg).toLocaleString()} / {Math.round(maxLoad).toLocaleString()} kg ({loadPct}%)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isOverweight ? "bg-rose-500" : loadPct >= 85 ? "bg-amber-500" : "bg-accent"
                  }`}
                  style={{ width: `${Math.min(100, loadPct)}%` }}
                />
              </div>
            </div>
          ) : null}
        </div>

        {isOverweight ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            <AlertTriangle className="size-4 shrink-0" />
            <span>
              Selected load ({Math.round(totalLoadKg).toLocaleString()} kg) exceeds {selectedVehicle?.code}&apos;s rated capacity ({Math.round(maxLoad).toLocaleString()} kg). Consider a larger truck or splitting stops.
            </span>
          </div>
        ) : null}

        {/* Two-pane Picker + Selected Stops Queue */}
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: Available Orders & Stock Transfers */}
          <div className="flex flex-col rounded-2xl border border-line bg-surface lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
              <div className="flex items-center gap-1">
                {(
                  [
                    ["all", "All ready"],
                    ["customer_order", "Online Orders"],
                    ["branch_transfer", "Stock Transfers"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setItemKindFilter(key)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                      itemKindFilter === key
                        ? "bg-accent text-accent-ink"
                        : "text-muted hover:bg-surface-muted hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setCustomStopOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-accent transition hover:bg-accent-soft/60 cursor-pointer"
              >
                <Plus className="size-3" />
                <span>Custom stop</span>
              </button>
            </div>

            <div className="border-b border-line px-3 py-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
                <input
                  type="text"
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  placeholder="Search order #, transfer #, customer, address..."
                  className="h-8 w-full rounded-lg border border-line bg-surface-muted/40 pr-3 pl-8 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                />
              </div>
            </div>

            {customStopOpen ? (
              <div className="space-y-2.5 border-b border-line bg-accent-soft/25 p-3">
                <p className="text-[11px] font-semibold text-accent">Add Custom Stop</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={customLabel}
                    onChange={(e) => setCustomLabel(e.target.value)}
                    placeholder="Stop name (e.g. Koramangala Hub)"
                    className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                  />
                  <input
                    type="text"
                    value={customAddress}
                    onChange={(e) => setCustomAddress(e.target.value)}
                    placeholder="Street / landmark address"
                    className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={customType}
                    onChange={(e) => setCustomType(e.target.value as FleetStopType)}
                    className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                  >
                    <option value="customer_order">Customer Delivery</option>
                    <option value="branch_transfer">Branch Transfer</option>
                    <option value="org_indent">Org Indent</option>
                    <option value="hub_pickup">Hub Pickup</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    value={customLoadKg}
                    onChange={(e) => setCustomLoadKg(e.target.value)}
                    placeholder="Load kg"
                    className="h-8 w-24 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomStop}
                    disabled={!customLabel.trim()}
                    className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="size-3.5" />
                    Add to route
                  </button>
                </div>
              </div>
            ) : null}

            <div className="max-h-[270px] flex-1 divide-y divide-line/60 overflow-y-auto">
              {itemsLoading ? (
                <div className="space-y-2 p-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-14 animate-pulse rounded-xl bg-surface-muted" />
                  ))}
                </div>
              ) : itemsError ? (
                <div className="p-3">
                  <ErrorStateBanner
                    title="Unable to load dispatchable items"
                    message={itemsError}
                    onRetry={() => void loadDispatchableItems()}
                  />
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
                  <Package className="mb-2 size-7 text-faint" />
                  <p className="text-xs font-semibold text-ink">No unassigned orders or transfers found</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Use <span className="font-semibold text-accent">+ Custom stop</span> above to schedule an ad-hoc delivery or branch run.
                  </p>
                </div>
              ) : (
                filteredItems.map((item) => {
                  const key = `${item.kind}:${item.id}`;
                  const checked = selectedKeySet.has(key);
                  const isTransfer = item.kind === "branch_transfer";
                  return (
                    <label
                      key={key}
                      className={`flex items-start gap-3 px-3.5 py-2.5 transition cursor-pointer ${
                        checked ? "bg-accent-soft/40" : "hover:bg-surface-muted/50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDispatchableItem(item)}
                        className="mt-1 size-4 shrink-0 rounded accent-[var(--accent)]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                              isTransfer
                                ? "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
                                : "bg-accent-soft text-accent"
                            }`}
                          >
                            {isTransfer ? <Warehouse className="size-2.5" /> : <ShoppingBag className="size-2.5" />}
                            {isTransfer ? "Transfer" : "Order"}
                          </span>
                          <span className="truncate text-xs font-semibold text-ink">{item.number}</span>
                          <span className="ml-auto num shrink-0 text-[11px] font-semibold text-muted">
                            {Math.round(item.load_kg || 0)} kg
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-ink">{item.label}</p>
                        {item.address ? (
                          <p className="truncate text-[11px] text-muted">{item.address}</p>
                        ) : null}
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Ordered Stops Preview */}
          <div className="flex flex-col rounded-2xl border border-line bg-surface lg:col-span-5">
            <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
              <span className="text-xs font-semibold text-ink">
                Route Sequence ({selectedStops.length + (includeHubPickup ? 1 : 0)})
              </span>
              {selectedStops.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setSelectedStops([])}
                  className="text-[11px] font-semibold text-muted hover:text-rose-600 cursor-pointer"
                >
                  Clear all
                </button>
              ) : null}
            </div>
            <div className="max-h-[310px] flex-1 space-y-2 overflow-y-auto p-3">
              {includeHubPickup ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-accent/40 bg-accent-soft/30 px-3 py-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-accent-ink">
                    1
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-ink">
                      {stores.find((s) => s.id === originStoreId)?.name ?? "Origin Hub"}
                    </p>
                    <p className="text-[10px] font-medium text-accent">Hub Pickup (Auto Stop 1)</p>
                  </div>
                </div>
              ) : null}

              {selectedStops.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted">
                  Check orders or transfers on the left to build this route.
                </div>
              ) : (
                selectedStops.map((stop, idx) => (
                  <div
                    key={stop.key}
                    className="flex items-center gap-2 rounded-xl border border-line bg-surface-muted/30 px-2.5 py-2"
                  >
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface text-[10px] font-bold text-ink ring-1 ring-line">
                      {idx + (includeHubPickup ? 2 : 1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-ink">{stop.label}</p>
                      <p className="truncate text-[10px] text-muted">
                        {stop.refNumber ? `${stop.refNumber} · ` : ""}
                        {Math.round(stop.load_kg)} kg
                      </p>
                    </div>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveStop(idx, -1)}
                        aria-label="Move stop up"
                        className="flex size-6 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="size-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === selectedStops.length - 1}
                        onClick={() => moveStop(idx, 1)}
                        aria-label="Move stop down"
                        className="flex size-6 items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedStops((prev) => prev.filter((s) => s.key !== stop.key))}
                        aria-label="Remove stop"
                        className="flex size-6 items-center justify-center rounded-lg text-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-ink">Dispatch Notes</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Gate instructions, temperature targets, or delivery window notes..."
            className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
          />
        </div>
      </form>
    </Modal>
  );
}

/* ============================================================================
 * 3. UPDATE TRIP MODAL
 * ========================================================================== */

interface UpdateTripModalProps {
  open: boolean;
  trip: FleetTripDto | null;
  vehicles: FleetVehicleDto[];
  drivers: FleetDriverRowDto[];
  timezone: string;
  onClose: () => void;
  onUpdated: () => void;
}

export function UpdateTripModal({
  open,
  trip,
  vehicles,
  drivers,
  timezone,
  onClose,
  onUpdated,
}: UpdateTripModalProps) {
  const [status, setStatus] = useState<FleetTripStatus>("planned");
  const [vehicleId, setVehicleId] = useState("");
  const [driverId, setDriverId] = useState("");
  const [notes, setNotes] = useState("");
  const [stops, setStops] = useState<FleetTripStopDto[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [addStopOpen, setAddStopOpen] = useState(false);
  const [newStopLabel, setNewStopLabel] = useState("");
  const [newStopAddress, setNewStopAddress] = useState("");
  const [newStopLoad, setNewStopLoad] = useState("20");
  const [newStopType, setNewStopType] = useState<FleetStopType>("customer_order");

  useEffect(() => {
    if (!open || !trip) return;
    setError(null);
    setStatus(trip.status);
    setVehicleId(trip.vehicle_id);
    setDriverId(trip.driver_id ?? "");
    setNotes(trip.notes ?? "");
    setStops([...(trip.stops ?? [])].sort((a, b) => a.sequence - b.sequence));
    setAddStopOpen(false);
    setNewStopLabel("");
    setNewStopAddress("");
    setNewStopLoad("20");
  }, [open, trip]);

  if (!trip) return null;

  async function applyTripAction(
    payload: Record<string, unknown>,
    actionKey: string,
    successMsg: string,
  ): Promise<boolean> {
    if (!trip) return false;
    setBusyAction(actionKey);
    setError(null);
    try {
      const updated = await fleetApiRequest<FleetTripDto>(`/api/v1/fleet/trips/${trip.id}/update`, {
        method: "POST",
        body: payload,
      });
      if (updated && updated.id) {
        setStatus(updated.status);
        setVehicleId(updated.vehicle_id);
        setDriverId(updated.driver_id ?? "");
        setNotes(updated.notes ?? "");
        if (Array.isArray(updated.stops)) {
          setStops([...updated.stops].sort((a, b) => a.sequence - b.sequence));
        }
      }
      notify.success(successMsg);
      onUpdated();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update trip.");
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  async function handleQuickStatus(nextStatus: FleetTripStatus) {
    if (!trip) return;
    if (nextStatus === "cancelled") {
      const ok = await confirmAction({
        title: `Cancel trip ${trip.trip_number}?`,
        message: "The vehicle will return to Idle and unfinished stops will be released.",
        confirmLabel: "Cancel trip",
        tone: "danger",
      });
      if (!ok) return;
    }
    await applyTripAction(
      { action: "set_status", status: nextStatus },
      `status:${nextStatus}`,
      `Trip ${trip.trip_number} marked ${nextStatus.replace("_", " ")}.`,
    );
  }

  async function handleStopStatus(stop: FleetTripStopDto, nextStatus: FleetStopStatus) {
    if (!trip) return;
    await applyTripAction(
      {
        action: "update_stop",
        stop_id: stop.id,
        status: nextStatus,
      },
      `stop:${stop.id}:${nextStatus}`,
      `Stop "${stop.label}" marked ${nextStatus.replace("_", " ")}.`,
    );
  }

  async function handleReorderStop(index: number, delta: -1 | 1) {
    if (!trip) return;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= stops.length) return;
    const reordered = [...stops];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return;
    reordered.splice(nextIdx, 0, moved);
    const normalized = reordered.map((s, idx) => ({ ...s, sequence: idx + 1 }));
    setStops(normalized);

    await applyTripAction(
      { action: "reorder_stops", stop_ids: normalized.map((s) => s.id) },
      `reorder:${moved.id}`,
      "Updated stop order.",
    );
  }

  async function handleRemoveStop(stop: FleetTripStopDto) {
    if (!trip) return;
    const ok = await confirmAction({
      title: `Remove stop "${stop.label}"?`,
      message: "This removes the stop from the active trip route and recalculates ETAs.",
      confirmLabel: "Remove stop",
      tone: "danger",
    });
    if (!ok) return;

    await applyTripAction(
      { action: "remove_stop", stop_id: stop.id },
      `remove:${stop.id}`,
      `Removed stop "${stop.label}".`,
    );
  }

  async function handleAppendStop() {
    if (!trip || !newStopLabel.trim()) return;
    const ok = await applyTripAction(
      {
        action: "add_stop",
        stop_type: newStopType,
        label: newStopLabel.trim(),
        address: newStopAddress.trim() || null,
        load_kg: Math.max(0, Number(newStopLoad) || 0),
      },
      "add-stop",
      "Added stop to trip.",
    );
    if (ok) {
      setNewStopLabel("");
      setNewStopAddress("");
      setNewStopLoad("20");
      setAddStopOpen(false);
    }
  }

  async function handleSaveMeta() {
    await applyTripAction(
      {
        action: "reassign",
        vehicle_id: vehicleId,
        driver_id: driverId || null,
        notes: notes.trim() || null,
      },
      "save-meta",
      `Saved changes to ${trip?.trip_number ?? "trip"}.`,
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Route className="size-4" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span>Update Trip · {trip.trip_number}</span>
            <StatusBadge status={status} />
          </div>
        </div>
      }
      description="Control trip lifecycle, transition stops, reorder sequence, or reassign vehicle and driver."
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-xs text-muted">
            {stops.filter((s) => s.status === "completed").length} of {stops.length} stops completed
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleSaveMeta()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Check className="size-3.5" />
              <span>{busyAction === "save-meta" ? "Saving..." : "Save Assignment & Notes"}</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorStateBanner title="Trip update failed" message={error} /> : null}

        {/* Quick Trip Status Strip */}
        <div>
          <p className="mb-2 text-xs font-semibold text-ink">Quick Status Controls</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null || status === "in_transit"}
              onClick={() => void handleQuickStatus("in_transit")}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-45 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer"
            >
              <Play className="size-3.5" />
              Start / In Transit
            </button>
            <button
              type="button"
              disabled={busyAction !== null || status === "on_hold"}
              onClick={() => void handleQuickStatus("on_hold")}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface-muted px-3 text-xs font-semibold text-ink transition hover:bg-line/60 disabled:opacity-45 cursor-pointer"
            >
              <PauseCircle className="size-3.5" />
              Put On Hold
            </button>
            <button
              type="button"
              disabled={busyAction !== null || status === "delayed"}
              onClick={() => void handleQuickStatus("delayed")}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-700 transition hover:bg-amber-100 disabled:opacity-45 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 cursor-pointer"
            >
              <AlertTriangle className="size-3.5" />
              Flag Delayed
            </button>
            <button
              type="button"
              disabled={busyAction !== null || status === "completed"}
              onClick={() => void handleQuickStatus("completed")}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3 text-xs font-semibold text-accent transition hover:bg-accent hover:text-accent-ink disabled:opacity-45 cursor-pointer"
            >
              <CheckCircle2 className="size-3.5" />
              Complete Trip
            </button>
            <button
              type="button"
              disabled={busyAction !== null || status === "cancelled"}
              onClick={() => void handleQuickStatus("cancelled")}
              className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-45 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer"
            >
              <XCircle className="size-3.5" />
              Cancel Trip
            </button>
          </div>
        </div>

        {/* Vehicle & Driver Reassignment */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Assigned Vehicle</label>
            <select
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.code} · {v.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Assigned Driver</label>
            <select
              value={driverId}
              onChange={(e) => setDriverId(e.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="">Unassigned</option>
              {drivers.map((d) => (
                <option key={d.driver_id} value={d.driver_id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Trip Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Delay reason or dispatch notes..."
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>
        </div>

        {/* Interactive Stops List */}
        <div className="rounded-2xl border border-line bg-surface">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <p className="text-xs font-semibold text-ink">Trip Stops ({stops.length})</p>
            <button
              type="button"
              onClick={() => setAddStopOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink cursor-pointer"
            >
              <Plus className="size-3" />
              Add Stop
            </button>
          </div>

          {addStopOpen ? (
            <div className="space-y-2.5 border-b border-line bg-accent-soft/20 p-3.5">
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={newStopLabel}
                  onChange={(e) => setNewStopLabel(e.target.value)}
                  placeholder="Stop label (customer or store name)"
                  className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                />
                <input
                  type="text"
                  value={newStopAddress}
                  onChange={(e) => setNewStopAddress(e.target.value)}
                  placeholder="Address or landmark"
                  className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={newStopType}
                  onChange={(e) => setNewStopType(e.target.value as FleetStopType)}
                  className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value="customer_order">Customer Delivery</option>
                  <option value="branch_transfer">Branch Transfer</option>
                  <option value="hub_pickup">Hub Pickup</option>
                  <option value="org_indent">Org Indent</option>
                </select>
                <input
                  type="number"
                  min={0}
                  value={newStopLoad}
                  onChange={(e) => setNewStopLoad(e.target.value)}
                  placeholder="Load kg"
                  className="h-8 w-24 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                />
                <button
                  type="button"
                  disabled={!newStopLabel.trim() || busyAction !== null}
                  onClick={() => void handleAppendStop()}
                  className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  {busyAction === "add-stop" ? "Adding..." : "Append Stop"}
                </button>
              </div>
            </div>
          ) : null}

          <div className="divide-y divide-line/60">
            {stops.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted">No stops recorded on this trip yet.</div>
            ) : (
              stops.map((stop, idx) => {
                const isDone = stop.status === "completed";
                const isDelayed = stop.status === "delayed";
                const isSkipped = stop.status === "skipped";
                return (
                  <div
                    key={stop.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span
                        className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                          isDone
                            ? "bg-emerald-500 text-white"
                            : isDelayed
                              ? "bg-amber-500 text-white"
                              : isSkipped
                                ? "bg-surface-muted text-faint"
                                : "bg-accent text-accent-ink"
                        }`}
                      >
                        {isDone ? <Check className="size-3.5" /> : idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-ink">{stop.label}</span>
                          <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold capitalize text-muted">
                            {stop.stop_type.replace("_", " ")}
                          </span>
                          {stop.order_number ? (
                            <span className="font-mono text-[10px] text-accent">{stop.order_number}</span>
                          ) : null}
                          {stop.transfer_number ? (
                            <span className="font-mono text-[10px] text-sky-600 dark:text-sky-400">
                              {stop.transfer_number}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-[11px] text-muted">
                          {stop.address ? <span className="truncate max-w-[280px]">{stop.address}</span> : null}
                          {stop.load_kg > 0 ? <span className="num">{Math.round(stop.load_kg)} kg</span> : null}
                          {stop.eta_at ? (
                            <span className="inline-flex items-center gap-1 num">
                              <Clock className="size-3" />
                              ETA {formatTimeInZone(stop.eta_at, timezone)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* 1-click transitions + reorder */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyAction !== null || stop.status === "arrived"}
                        onClick={() => void handleStopStatus(stop, "arrived")}
                        className="rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink transition hover:border-accent/50 hover:text-accent disabled:opacity-40 cursor-pointer"
                      >
                        Arrived
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null || isDone}
                        onClick={() => void handleStopStatus(stop, "completed")}
                        className="rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-40 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer"
                      >
                        Completed
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null || isDelayed}
                        onClick={() => void handleStopStatus(stop, "delayed")}
                        className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-100 disabled:opacity-40 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 cursor-pointer"
                      >
                        Delayed
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null || isSkipped}
                        onClick={() => void handleStopStatus(stop, "skipped")}
                        title="Skip stop"
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-muted transition hover:bg-surface-muted disabled:opacity-40 cursor-pointer"
                      >
                        <SkipForward className="size-3" />
                        Skip
                      </button>
                      <div className="ml-1 flex items-center gap-0.5 border-l border-line pl-1.5">
                        <button
                          type="button"
                          disabled={busyAction !== null || idx === 0}
                          onClick={() => void handleReorderStop(idx, -1)}
                          aria-label="Move stop up"
                          className="flex size-6 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null || idx === stops.length - 1}
                          onClick={() => void handleReorderStop(idx, 1)}
                          aria-label="Move stop down"
                          className="flex size-6 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleRemoveStop(stop)}
                          title="Remove stop"
                          aria-label="Remove stop"
                          className="flex size-6 items-center justify-center rounded-lg text-muted hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ============================================================================
 * 4. REASSIGN DRIVER MODAL
 * ========================================================================== */

interface ReassignDriverModalProps {
  open: boolean;
  driver: FleetDriverRowDto | null;
  vehicles: FleetVehicleDto[];
  trips: FleetTripDto[];
  onClose: () => void;
  onReassigned: () => void;
}

export function ReassignDriverModal({
  open,
  driver,
  vehicles,
  trips,
  onClose,
  onReassigned,
}: ReassignDriverModalProps) {
  const [vehicleId, setVehicleId] = useState("");
  const [tripId, setTripId] = useState("");
  const [swapVehicles, setSwapVehicles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !driver) return;
    setError(null);
    setVehicleId(driver.assigned_vehicle?.id ?? "");
    setTripId(driver.active_trip_id ?? "");
    setSwapVehicles(true);
  }, [open, driver]);

  if (!driver) return null;

  const activeTrips = trips.filter((t) =>
    ["planned", "in_transit", "delayed", "on_hold"].includes(t.status),
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!driver) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        vehicle_id: vehicleId || null,
        swap: swapVehicles,
      };
      if (tripId && tripId !== driver.active_trip_id) {
        payload.trip_id = tripId;
        payload.target_driver_id = driver.driver_id;
      }

      await fleetApiRequest(`/api/v1/fleet/drivers/${driver.driver_id}/reassign`, {
        method: "POST",
        body: payload,
      });
      notify.success(`Updated assignment for ${driver.name}.`);
      onReassigned();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reassign driver.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <ArrowLeftRight className="size-4" />
          </div>
          <span>Reassign Driver</span>
        </div>
      }
      description="Swap assigned vehicle or active trip without interrupting live telemetry."
      footer={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="fleet-reassign-driver-form"
            disabled={submitting}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
          >
            <UserCheck className="size-3.5" />
            <span>{submitting ? "Updating..." : "Save Assignment"}</span>
          </button>
        </div>
      }
    >
      <form id="fleet-reassign-driver-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error ? <ErrorStateBanner title="Reassignment failed" message={error} /> : null}

        <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface-muted/40 p-3.5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-accent">
            {driver.initials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-ink">{driver.name}</p>
            <p className="truncate text-xs text-muted">
              {driver.phone || "No phone"} · Currently{" "}
              <span className="font-semibold text-ink">
                {driver.assigned_vehicle?.code ?? "Unassigned"}
              </span>
            </p>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-ink">Assigned Vehicle</label>
          <select
            value={vehicleId}
            onChange={(e) => setVehicleId(e.target.value)}
            className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
          >
            <option value="">Unassign vehicle</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.code} · {v.name}
                {v.assigned_driver_name && v.assigned_driver_id !== driver.driver_id
                  ? ` (currently ${v.assigned_driver_name})`
                  : ""}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-ink">Active Trip (Optional)</label>
          <select
            value={tripId}
            onChange={(e) => {
              const nextTripId = e.target.value;
              setTripId(nextTripId);
              const matchedTrip = activeTrips.find((t) => t.id === nextTripId);
              if (matchedTrip?.vehicle_id) {
                setVehicleId(matchedTrip.vehicle_id);
              }
            }}
            className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
          >
            <option value="">No active trip change / None</option>
            {activeTrips.map((t) => (
              <option key={t.id} value={t.id}>
                {t.trip_number} · {t.vehicle_code ?? "Vehicle"} ({t.stops.length} stops ·{" "}
                {t.status.replace("_", " ")})
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 rounded-xl border border-line bg-surface-muted/40 px-3 py-2.5 text-xs font-medium text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={swapVehicles}
            onChange={(e) => setSwapVehicles(e.target.checked)}
            className="size-3.5 rounded accent-[var(--accent)]"
          />
          <span>Swap vehicles if selected vehicle already has another driver assigned</span>
        </label>
      </form>
    </Modal>
  );
}
