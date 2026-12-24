import type { FleetVehicleDto } from "./types";

export type TelemetryBadgeTone = "emerald" | "sky" | "rose" | "muted";

export type TelemetryBadgeInfo = {
  kind: "hardware_live" | "driver_fallback" | "offline" | "none";
  label: string;
  shortLabel: string;
  tone: TelemetryBadgeTone;
  ageSeconds: number | null;
  pillClass: string;
  dotClass: string;
  dotHex: string;
};

const OFFLINE_THRESHOLD_SECONDS = 300; // 5 minutes without a GPS heartbeat

export function formatRelativeAge(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "";
  const clamped = Math.max(0, Math.round(seconds));
  if (clamped < 60) return `${clamped}s ago`;
  const mins = Math.floor(clamped / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function getTelemetryBadgeInfo(
  vehicle: FleetVehicleDto,
  nowMs: number = Date.now(),
): TelemetryBadgeInfo {
  const source = vehicle.last_telemetry_source ?? "none";
  const latestIso =
    vehicle.last_telemetry_at ??
    vehicle.last_hardware_gps_at ??
    vehicle.last_driver_gps_at ??
    null;

  if (!latestIso || source === "none") {
    return {
      kind: "none",
      label: "No GPS Yet",
      shortLabel: "No GPS",
      tone: "muted",
      ageSeconds: null,
      pillClass:
        "border-line bg-surface-muted/80 text-muted dark:border-zinc-700/80 dark:bg-zinc-900/70 dark:text-zinc-400",
      dotClass: "bg-slate-400 dark:bg-zinc-500",
      dotHex: "#94A3B8",
    };
  }

  const parsedMs = new Date(latestIso).getTime();
  const ageSeconds = Number.isFinite(parsedMs) ? Math.max(0, Math.round((nowMs - parsedMs) / 1000)) : null;
  const ageStr = formatRelativeAge(ageSeconds);

  if (ageSeconds !== null && ageSeconds > OFFLINE_THRESHOLD_SECONDS) {
    return {
      kind: "offline",
      label: ageStr ? `GPS Offline · ${ageStr}` : "GPS Offline",
      shortLabel: "GPS Offline",
      tone: "rose",
      ageSeconds,
      pillClass:
        "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300",
      dotClass: "bg-rose-500",
      dotHex: "#F43F5E",
    };
  }

  if (source === "hardware_gps") {
    return {
      kind: "hardware_live",
      label: ageStr ? `Hardware GPS · ${ageStr}` : "Hardware GPS",
      shortLabel: ageStr ? `HW GPS · ${ageStr}` : "HW GPS",
      tone: "emerald",
      ageSeconds,
      pillClass:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300",
      dotClass: "bg-emerald-500",
      dotHex: "#10B981",
    };
  }

  return {
    kind: "driver_fallback",
    label: ageStr ? `Driver App Fallback · ${ageStr}` : "Driver App Fallback",
    shortLabel: ageStr ? `Driver GPS · ${ageStr}` : "Driver GPS",
    tone: "sky",
    ageSeconds,
    pillClass:
      "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/50 dark:text-sky-300",
    dotClass: "bg-sky-500",
    dotHex: "#0EA5E9",
  };
}

export function isColdChainBreached(vehicle: FleetVehicleDto): boolean {
  if (!vehicle.is_cold_chain || vehicle.last_temp_c === null || vehicle.last_temp_c === undefined) {
    return false;
  }
  const t = Number(vehicle.last_temp_c);
  if (!Number.isFinite(t)) return false;
  if (
    vehicle.target_temp_min_c !== null &&
    vehicle.target_temp_min_c !== undefined &&
    t < Number(vehicle.target_temp_min_c)
  ) {
    return true;
  }
  if (
    vehicle.target_temp_max_c !== null &&
    vehicle.target_temp_max_c !== undefined &&
    t > Number(vehicle.target_temp_max_c)
  ) {
    return true;
  }
  return false;
}
