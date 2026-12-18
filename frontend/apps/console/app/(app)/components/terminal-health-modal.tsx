"use client";

import { Button, ErrorStateBanner, useToast } from "@selfx/ui";
import {
  Activity,
  Clock,
  Cpu,
  Globe,
  History,
  Info,
  KeyRound,
  Link2,
  Lock,
  Monitor,
  Printer,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Terminal as TerminalIcon,
  Unlink,
  Unlock,
  User,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

export type TerminalHealthStatus = "online" | "idle" | "offline" | "unpaired";

export type TerminalHealthEvent = {
  id: string;
  event_type: string;
  side: "web" | "app" | "system";
  side_label: string;
  actor_name: string | null;
  device_name: string | null;
  platform: string | null;
  app_version: string | null;
  ip_address: string | null;
  reason: string | null;
  created_at: string | null;
};

export type TerminalHealthSummaryInput = {
  id?: string;
  name?: string;
  code?: string;
  kind?: string;
  status?: string;
  is_paired?: boolean;
  paired?: boolean;
  health_status?: string | null;
  paired_at?: string | null;
  last_seen_at?: string | null;
  last_heartbeat_at?: string | null;
  disconnected_at?: string | null;
  unpaired_at?: string | null;
  disconnected_from?: string | null;
  disconnected_by?: string | null;
  disconnected_side?: string | null;
  disconnected_source?: string | null;
  unpaired_from?: string | null;
  disconnected_by_name?: string | null;
  device_name?: string | null;
  device_platform?: string | null;
  platform?: string | null;
  app_version?: string | null;
  last_ip?: string | null;
  ip_address?: string | null;
  last_ip_address?: string | null;
  printer_online?: boolean | null;
  printer_status?: string | null;
  usb_printer_status?: string | null;
  receipt_printer_status?: string | null;
  printer_name?: string | null;
  last_event_summary?: string | null;
  receipt_printer?: {
    id?: string;
    name?: string | null;
    transport?: string | null;
    status?: string | null;
  } | null;
  has_pin?: boolean;
  pin_set?: boolean;
};

type NormalizedHealthReport = {
  id: string;
  name: string;
  code: string;
  kind: string;
  health_status: TerminalHealthStatus;
  is_paired: boolean;
  device_name: string | null;
  platform: string | null;
  app_version: string | null;
  ip_address: string | null;
  printer_status: "ready" | "disconnected" | "unknown";
  printer_name: string | null;
  has_pin: boolean;
  paired_at: string | null;
  last_seen_at: string | null;
  disconnected_at: string | null;
  disconnected_from: string | null;
  disconnected_by_name: string | null;
  events: TerminalHealthEvent[];
};

export type TerminalHealthModalProps = {
  open: boolean;
  onClose: () => void;
  scope: "store" | "organization";
  storeId?: string | null;
  terminalId: string | null;
  fallback?: TerminalHealthSummaryInput | null;
};

export function resolveHealthStatus(item?: TerminalHealthSummaryInput | null): TerminalHealthStatus {
  if (!item) return "unpaired";
  const raw = (item.health_status ?? "").toString().trim().toLowerCase();
  if (raw === "online" || raw === "idle" || raw === "offline" || raw === "unpaired") {
    return raw;
  }
  if (raw === "stale" || raw === "warning") return "idle";
  if (raw === "disconnected" || raw === "not_paired") return "unpaired";

  const isPaired = Boolean(item.is_paired ?? item.paired ?? item.paired_at);
  if (!isPaired) return "unpaired";

  const lastSeenRaw = item.last_seen_at ?? item.last_heartbeat_at ?? null;
  if (lastSeenRaw) {
    const ms = Date.now() - new Date(lastSeenRaw).getTime();
    if (!Number.isNaN(ms)) {
      if (ms <= 3 * 60 * 1000) return "online";
      if (ms <= 15 * 60 * 1000) return "idle";
      return "offline";
    }
  }

  if (item.paired_at) {
    const pairedMs = Date.now() - new Date(item.paired_at).getTime();
    if (!Number.isNaN(pairedMs) && pairedMs <= 5 * 60 * 1000) {
      return "online";
    }
  }

  return "offline";
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "—";
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "—";
  const diffSec = Math.round((Date.now() - time) / 1000);
  if (diffSec < 0) return "Just now";
  if (diffSec < 45) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "short" }).format(new Date(time));
}

export function formatLocalDateTime(iso?: string | null, includeSeconds = false): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" } : {}),
  }).format(date);
}

export function normalizePlatformName(raw?: string | null): string {
  const value = (raw ?? "").trim();
  if (!value) return "—";
  const lower = value.toLowerCase();
  if (lower.includes("android")) return "Android";
  if (lower.includes("win")) return "Windows";
  if (lower.includes("mac") || lower.includes("darwin")) return "macOS";
  if (lower.includes("ios") || lower.includes("ipad") || lower.includes("iphone")) return "iOS";
  if (lower.includes("linux")) return "Linux";
  if (lower.includes("web") || lower.includes("browser") || lower.includes("chrome")) return "Web";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function formatDisconnectOrigin(
  from?: string | null,
  byName?: string | null,
): { label: string; shortLabel: string; side: "web" | "app" | "unknown" } {
  const source = (from ?? "").trim().toLowerCase();
  const actor = (byName ?? "").trim();

  if (
    source === "web" ||
    source === "web_admin" ||
    source === "web_console" ||
    source === "console" ||
    source === "admin" ||
    source === "portal" ||
    source.includes("web") ||
    source.includes("admin") ||
    source.includes("console")
  ) {
    return {
      label: actor ? `Unpaired from Web Admin (by ${actor})` : "Unpaired from Web Admin",
      shortLabel: actor ? `Web Admin (${actor})` : "Web Admin",
      side: "web",
    };
  }

  if (
    source === "app" ||
    source === "device" ||
    source === "device_app" ||
    source === "kiosk_app" ||
    source === "pos_app" ||
    source === "tablet" ||
    source === "client" ||
    source.includes("device") ||
    source.includes("app") ||
    source.includes("kiosk") ||
    source.includes("pos")
  ) {
    return {
      label: actor ? `Unpaired from Device App (${actor})` : "Unpaired from Device App",
      shortLabel: "Device App",
      side: "app",
    };
  }

  if (actor) {
    return {
      label: `Unpaired from Web Admin (by ${actor})`,
      shortLabel: `Web Admin (${actor})`,
      side: "web",
    };
  }

  if (source) {
    const pretty = source.replace(/_/g, " ");
    return {
      label: `Unpaired (${pretty})`,
      shortLabel: pretty,
      side: "unknown",
    };
  }

  return {
    label: "Disconnected",
    shortLabel: "Disconnected",
    side: "unknown",
  };
}

export function formatCardConnectionSubtext(item: TerminalHealthSummaryInput): string {
  const isPaired = Boolean(item.is_paired ?? item.paired ?? item.paired_at);
  const lastSeen = item.last_seen_at ?? item.last_heartbeat_at ?? null;

  if (isPaired) {
    const parts: string[] = [];
    if (item.paired_at) {
      parts.push(`Paired ${formatRelativeTime(item.paired_at)}`);
    } else {
      parts.push("Paired");
    }
    if (lastSeen) {
      parts.push(`Ping ${formatRelativeTime(lastSeen)}`);
    } else {
      parts.push("Awaiting heartbeat");
    }
    return parts.join(" · ");
  }

  const disconnectedAt = item.disconnected_at ?? item.unpaired_at ?? null;
  if (disconnectedAt) {
    const origin = formatDisconnectOrigin(
      item.disconnected_from ??
        item.disconnected_by ??
        item.disconnected_side ??
        item.disconnected_source ??
        item.unpaired_from,
      item.disconnected_by_name,
    );
    return `Disconnected from ${origin.shortLabel} · ${formatRelativeTime(disconnectedAt)}`;
  }

  return "Awaiting device pairing";
}

export function TerminalHealthBadge({
  status,
  compact = false,
}: {
  status: TerminalHealthStatus;
  compact?: boolean;
}) {
  const config: Record<
    TerminalHealthStatus,
    { label: string; badgeClass: string; dotClass: string; pulse?: boolean }
  > = {
    online: {
      label: "Online",
      badgeClass:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300",
      dotClass: "bg-emerald-500",
      pulse: true,
    },
    idle: {
      label: "Idle",
      badgeClass:
        "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300",
      dotClass: "bg-amber-500",
    },
    offline: {
      label: "Offline",
      badgeClass:
        "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300",
      dotClass: "bg-rose-500",
    },
    unpaired: {
      label: "Unpaired",
      badgeClass: "border-line bg-surface-muted text-muted",
      dotClass: "bg-faint",
    },
  };

  const c = config[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold ${
        compact ? "px-2 py-0.5 text-[10.5px]" : "px-2.5 py-0.5 text-[11px]"
      } ${c.badgeClass}`}
    >
      <span className="relative flex size-2 shrink-0 items-center justify-center">
        {c.pulse ? (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        ) : null}
        <span className={`relative inline-flex size-1.5 rounded-full ${c.dotClass}`} />
      </span>
      <span>{c.label}</span>
    </span>
  );
}

export function TerminalHealthInspectorButton({
  onClick,
  className = "",
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="View Terminal Health & Connection History"
      aria-label="View Terminal Health & Connection History"
      className={`grid size-8 shrink-0 cursor-pointer place-items-center rounded-full border border-line bg-surface text-muted shadow-2xs transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 ${className}`}
    >
      <Info className="h-3.5 w-3.5" />
    </button>
  );
}

function normalizePrinterStatus(
  printerOnline?: boolean | null,
  rawStatus?: string | null,
  printerObj?: TerminalHealthSummaryInput["receipt_printer"],
): { status: "ready" | "disconnected" | "unknown"; name: string | null } {
  const name = printerObj?.name ?? null;
  if (printerOnline === true) {
    return { status: "ready", name };
  }
  if (printerOnline === false) {
    return { status: "disconnected", name };
  }
  const candidate = (rawStatus ?? printerObj?.status ?? "").toString().trim().toLowerCase();
  if (
    candidate === "ready" ||
    candidate === "online" ||
    candidate === "connected" ||
    candidate === "active" ||
    candidate === "ok" ||
    candidate === "healthy"
  ) {
    return { status: "ready", name };
  }
  if (
    candidate === "disconnected" ||
    candidate === "offline" ||
    candidate === "error" ||
    candidate === "paper_out" ||
    candidate === "unreachable" ||
    candidate === "none"
  ) {
    return { status: "disconnected", name };
  }
  return { status: "unknown", name };
}

function normalizeEvent(raw: Record<string, unknown>, index: number): TerminalHealthEvent {
  const eventType = String(
    raw.event_type ?? raw.event ?? raw.type ?? raw.action ?? "event",
  )
    .trim()
    .toLowerCase();

  const rawSide = String(
    raw.initiated_by ??
      raw.side ??
      raw.source ??
      raw.initiated_from ??
      raw.origin ??
      raw.channel ??
      "",
  )
    .trim()
    .toLowerCase();

  let side: "web" | "app" | "system" = "system";
  let sideLabel = "System";
  if (
    rawSide.includes("web") ||
    rawSide.includes("console") ||
    rawSide.includes("admin") ||
    rawSide.includes("portal")
  ) {
    side = "web";
    sideLabel = "Web Console";
  } else if (
    rawSide.includes("app") ||
    rawSide.includes("device") ||
    rawSide.includes("kiosk") ||
    rawSide.includes("pos") ||
    rawSide.includes("tablet") ||
    rawSide.includes("client")
  ) {
    side = "app";
    sideLabel = "Device App";
  } else if (rawSide === "" && (raw.actor_name || raw.user_name || raw.performed_by)) {
    side = "web";
    sideLabel = "Web Console";
  }

  const meta =
    raw.metadata && typeof raw.metadata === "object"
      ? (raw.metadata as Record<string, unknown>)
      : {};

  return {
    id: String(raw.id ?? `${eventType}-${index}-${raw.created_at ?? ""}`),
    event_type: eventType,
    side,
    side_label: sideLabel,
    actor_name:
      (raw.actor_name ?? raw.performed_by ?? raw.user_name ?? meta.actor_name ?? null) as
        | string
        | null,
    device_name: (raw.device_name ?? meta.device_name ?? null) as string | null,
    platform: (raw.platform ?? raw.device_platform ?? meta.platform ?? meta.device_platform ?? null) as
      | string
      | null,
    app_version: (raw.app_version ?? meta.app_version ?? null) as string | null,
    ip_address: (raw.ip_address ?? raw.ip ?? raw.last_ip ?? meta.ip_address ?? null) as
      | string
      | null,
    reason: (raw.reason ?? raw.note ?? raw.message ?? meta.reason ?? null) as string | null,
    created_at: (raw.created_at ?? raw.occurred_at ?? raw.timestamp ?? null) as string | null,
  };
}

function normalizeHealthPayload(
  rawBody: Record<string, unknown> | null,
  fallback?: TerminalHealthSummaryInput | null,
  scope: "store" | "organization" = "store",
): NormalizedHealthReport {
  const data =
    rawBody && typeof rawBody.data === "object" && rawBody.data !== null
      ? (rawBody.data as Record<string, unknown>)
      : (rawBody ?? {});

  const nestedTerminal =
    (data.terminal && typeof data.terminal === "object"
      ? (data.terminal as Record<string, unknown>)
      : null) ??
    (data.kiosk && typeof data.kiosk === "object"
      ? (data.kiosk as Record<string, unknown>)
      : null) ??
    (data.device && typeof data.device === "object"
      ? (data.device as Record<string, unknown>)
      : null) ??
    {};

  const nestedHealth =
    data.health && typeof data.health === "object"
      ? (data.health as Record<string, unknown>)
      : {};

  const merged: Record<string, unknown> = {
    ...(fallback ?? {}),
    ...nestedTerminal,
    ...nestedHealth,
    ...data,
  };

  const rawEvents =
    (Array.isArray(data.events) ? data.events : null) ??
    (Array.isArray(data.history) ? data.history : null) ??
    (Array.isArray(data.connection_events) ? data.connection_events : null) ??
    (Array.isArray(data.audit_events) ? data.audit_events : null) ??
    (Array.isArray(nestedHealth.events) ? nestedHealth.events : null) ??
    [];

  const events: TerminalHealthEvent[] = rawEvents
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item, idx) => normalizeEvent(item, idx));

  const summaryInput: TerminalHealthSummaryInput = {
    is_paired: (merged.is_paired ?? merged.paired) as boolean | undefined,
    paired: (merged.paired ?? merged.is_paired) as boolean | undefined,
    health_status: (merged.health_status ?? merged.connection_status ?? null) as string | null,
    paired_at: (merged.paired_at ?? merged.connected_at ?? null) as string | null,
    last_seen_at: (merged.last_seen_at ?? merged.last_heartbeat_at ?? null) as string | null,
    disconnected_at: (merged.disconnected_at ?? merged.unpaired_at ?? null) as string | null,
    disconnected_from: (merged.disconnected_from ??
      merged.disconnected_by ??
      merged.disconnected_side ??
      merged.disconnected_source ??
      merged.unpaired_from ??
      null) as string | null,
    disconnected_by_name: (merged.disconnected_by_name ?? null) as string | null,
  };

  const healthStatus = resolveHealthStatus(summaryInput);
  const isPaired = Boolean(
    merged.is_paired ?? merged.paired ?? (healthStatus !== "unpaired" && merged.paired_at),
  );

  const printerInfo = normalizePrinterStatus(
    typeof merged.printer_online === "boolean"
      ? merged.printer_online
      : typeof fallback?.printer_online === "boolean"
        ? fallback.printer_online
        : null,
    (merged.printer_status ??
      merged.usb_printer_status ??
      merged.receipt_printer_status ??
      null) as string | null,
    (merged.receipt_printer as TerminalHealthSummaryInput["receipt_printer"]) ??
      fallback?.receipt_printer ??
      null,
  );

  return {
    id: String(merged.id ?? merged.terminal_id ?? fallback?.id ?? ""),
    name: String(merged.name ?? fallback?.name ?? "Terminal"),
    code: String(merged.code ?? fallback?.code ?? "—"),
    kind: String(
      merged.kind ?? fallback?.kind ?? (scope === "organization" ? "hub_kiosk" : "pos"),
    ),
    health_status: healthStatus,
    is_paired: isPaired,
    device_name: (merged.device_name ?? fallback?.device_name ?? null) as string | null,
    platform: (merged.platform ??
      merged.device_platform ??
      merged.os ??
      fallback?.device_platform ??
      fallback?.platform ??
      null) as string | null,
    app_version: (merged.app_version ?? fallback?.app_version ?? null) as string | null,
    ip_address: (merged.ip_address ??
      merged.last_ip ??
      merged.last_ip_address ??
      fallback?.last_ip ??
      fallback?.ip_address ??
      null) as string | null,
    printer_status: printerInfo.status,
    printer_name:
      (merged.printer_name as string | null | undefined) ?? printerInfo.name ?? null,
    has_pin: Boolean(merged.has_pin ?? merged.pin_set ?? fallback?.has_pin ?? false),
    paired_at: summaryInput.paired_at ?? null,
    last_seen_at: summaryInput.last_seen_at ?? null,
    disconnected_at: summaryInput.disconnected_at ?? null,
    disconnected_from: summaryInput.disconnected_from ?? null,
    disconnected_by_name: summaryInput.disconnected_by_name ?? null,
    events,
  };
}

function getEventPresentation(eventType: string): {
  title: string;
  badgeClass: string;
  iconBg: string;
  Icon: typeof Link2;
} {
  switch (eventType) {
    case "paired":
      return {
        title: "Device Paired",
        badgeClass:
          "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300",
        iconBg:
          "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300",
        Icon: Link2,
      };
    case "repaired":
    case "re_paired":
      return {
        title: "Device Re-Paired",
        badgeClass:
          "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300",
        iconBg:
          "border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300",
        Icon: RefreshCw,
      };
    case "unpaired":
    case "disconnected":
      return {
        title: "Device Unpaired",
        badgeClass:
          "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300",
        iconBg:
          "border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300",
        Icon: Unlink,
      };
    case "pin_updated":
    case "pin_set":
      return {
        title: "4-Digit PIN Updated",
        badgeClass: "border-accent/30 bg-accent-soft text-accent-strong",
        iconBg: "border-accent/30 bg-accent-soft text-accent",
        Icon: KeyRound,
      };
    case "pin_cleared":
    case "pin_removed":
      return {
        title: "4-Digit PIN Cleared",
        badgeClass:
          "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300",
        iconBg:
          "border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300",
        Icon: Unlock,
      };
    case "heartbeat_online":
      return {
        title: "Heartbeat Online",
        badgeClass:
          "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300",
        iconBg:
          "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300",
        Icon: Wifi,
      };
    default:
      return {
        title: eventType
          .split("_")
          .filter(Boolean)
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
          .join(" "),
        badgeClass: "border-line bg-surface-muted text-muted",
        iconBg: "border-line bg-surface-muted text-muted",
        Icon: Activity,
      };
  }
}

export function TerminalHealthModal({
  open,
  onClose,
  scope,
  storeId,
  terminalId,
  fallback,
}: TerminalHealthModalProps) {
  const { showToast } = useToast();
  const [report, setReport] = useState<NormalizedHealthReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  const fetchHealth = useCallback(
    async (manual = false) => {
      if (!terminalId) return;
      if (scope === "store" && !storeId) return;

      if (manual) setRefreshing(true);
      else setLoading(true);
      setError(null);

      const endpoint =
        scope === "organization"
          ? `/api/v1/organization/kiosks/${terminalId}/health`
          : `/api/v1/stores/${storeId}/terminals/${terminalId}/health`;

      try {
        const res = await fetch(endpoint, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok) {
          const msg =
            (body?.error as { message?: string } | undefined)?.message ||
            (typeof body?.message === "string" ? body.message : null) ||
            `Could not load terminal health (${res.status}).`;
          setError(msg);
          setReport((prev) => prev ?? normalizeHealthPayload(null, fallback, scope));
          if (manual) showToast(msg, "error");
          return;
        }
        setReport(normalizeHealthPayload(body, fallback, scope));
        setCheckedAt(new Date().toISOString());
        if (manual) showToast("Terminal health refreshed.", "ok");
      } catch {
        const msg = "Network error while checking terminal health.";
        setError(msg);
        setReport((prev) => prev ?? normalizeHealthPayload(null, fallback, scope));
        if (manual) showToast(msg, "error");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [fallback, scope, showToast, storeId, terminalId],
  );

  useEffect(() => {
    if (!open || !terminalId) return;
    setReport(normalizeHealthPayload(null, fallback, scope));
    void fetchHealth(false);
  }, [open, terminalId, storeId, scope, fallback, fetchHealth]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !terminalId) return null;

  const data = report ?? normalizeHealthPayload(null, fallback, scope);
  const disconnectInfo = formatDisconnectOrigin(data.disconnected_from, data.disconnected_by_name);

  const bannerConfig: Record<
    TerminalHealthStatus,
    {
      headline: string;
      subtext: string;
      containerClass: string;
      dotClass: string;
      pulse?: boolean;
      Icon: typeof Wifi;
    }
  > = {
    online: {
      headline: "Online · Live Heartbeat",
      subtext: data.last_seen_at
        ? `Last heartbeat received ${formatRelativeTime(data.last_seen_at)} (${formatLocalDateTime(data.last_seen_at, true)})`
        : "Connected and actively communicating with the platform server.",
      containerClass:
        "border-emerald-200 bg-emerald-50/80 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200",
      dotClass: "bg-emerald-500",
      pulse: true,
      Icon: Wifi,
    },
    idle: {
      headline: "Idle · Heartbeat Stale",
      subtext: data.last_seen_at
        ? `No ping for ${formatRelativeTime(data.last_seen_at)} · Device may be asleep or on a slow link.`
        : "Paired, waiting for the next periodic heartbeat ping.",
      containerClass:
        "border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200",
      dotClass: "bg-amber-500",
      Icon: Clock,
    },
    offline: {
      headline: "Offline · No Recent Heartbeat",
      subtext: data.last_seen_at
        ? `Last heard ${formatRelativeTime(data.last_seen_at)} (${formatLocalDateTime(data.last_seen_at)}) · Check device power or network.`
        : "Paired terminal has not sent a recent heartbeat. Check power and Wi-Fi/LAN.",
      containerClass:
        "border-rose-200 bg-rose-50/80 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200",
      dotClass: "bg-rose-500",
      Icon: WifiOff,
    },
    unpaired: {
      headline: "Unpaired / Disconnected",
      subtext: data.disconnected_at
        ? `${disconnectInfo.label} · ${formatRelativeTime(data.disconnected_at)}`
        : "No hardware device is currently paired to this terminal.",
      containerClass: "border-line bg-surface-muted/80 text-ink",
      dotClass: "bg-faint",
      Icon: Unlink,
    },
  };

  const banner = bannerConfig[data.health_status];
  const BannerIcon = banner.Icon;
  const kindLabel =
    scope === "organization" || data.kind === "hub_kiosk"
      ? "Hub Kiosk"
      : data.kind === "kiosk"
        ? "Store Kiosk"
        : "POS Register";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Terminal Health — ${data.name}`}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-line bg-surface text-ink shadow-2xl"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line bg-accent px-6 py-4 text-accent-ink">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/25 bg-white/15">
              <Activity className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-white/80">
                TERMINAL HEALTH &amp; CONNECTION INSPECTOR
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-bold text-white">{data.name}</h2>
                <span className="rounded-md border border-white/25 bg-white/15 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                  {data.code}
                </span>
                <span className="rounded-full border border-white/20 bg-white/10 px-2 py-0.5 text-[10.5px] font-semibold text-white/95">
                  {kindLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void fetchHealth(true)}
              disabled={loading || refreshing}
              title="Refresh Health"
              aria-label="Refresh Health"
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-3 text-xs font-semibold text-white transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading || refreshing ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh Health</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close inspector"
              aria-label="Close inspector"
              className="grid size-8 cursor-pointer place-items-center rounded-full border border-white/25 bg-white/15 text-white transition hover:bg-white/25"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {error ? (
            <ErrorStateBanner
              title="Live health telemetry unavailable"
              message={error}
              onRetry={() => void fetchHealth(true)}
            />
          ) : null}

          {/* 1. Live Health Status Banner */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 ${banner.containerClass}`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="relative flex size-3 shrink-0 items-center justify-center">
                {banner.pulse ? (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                ) : null}
                <span className={`relative inline-flex size-2.5 rounded-full ${banner.dotClass}`} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <BannerIcon className="h-4 w-4 shrink-0" />
                  <span>{banner.headline}</span>
                </div>
                <p className="mt-0.5 text-xs opacity-85">{banner.subtext}</p>
              </div>
            </div>
            <TerminalHealthBadge status={data.health_status} />
          </div>

          {/* 2. Device & Connection Telemetry Grid */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                Device &amp; Connection Telemetry
              </h3>
              {loading ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                  <RefreshCw className="h-3 w-3 animate-spin" />
                  Syncing telemetry...
                </span>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border border-line bg-bg/60 p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  <Monitor className="h-3.5 w-3.5 text-accent" />
                  Device Name
                </div>
                <p className="mt-1 truncate text-xs font-semibold text-ink" title={data.device_name || "Not paired"}>
                  {data.device_name || "Not paired"}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-bg/60 p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  <TerminalIcon className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  Terminal Code
                </div>
                <p className="mt-1 font-mono text-xs font-bold text-ink">{data.code}</p>
              </div>

              <div className="rounded-xl border border-line bg-bg/60 p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  <Smartphone className="h-3.5 w-3.5 text-accent" />
                  Platform
                </div>
                <p className="mt-1 text-xs font-semibold text-ink">
                  {normalizePlatformName(data.platform)}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-bg/60 p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  <Cpu className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  App Version
                </div>
                <p className="mt-1 font-mono text-xs font-semibold text-ink">
                  {data.app_version ? (data.app_version.startsWith("v") ? data.app_version : `v${data.app_version}`) : "—"}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-bg/60 p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  <Globe className="h-3.5 w-3.5 text-accent" />
                  IP Address
                </div>
                <p className="mt-1 truncate font-mono text-xs font-semibold text-ink">
                  {data.ip_address || "—"}
                </p>
              </div>

              <div className="rounded-xl border border-line bg-bg/60 p-3">
                <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  <Printer className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  USB / Receipt Printer
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                      data.printer_status === "ready"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : data.printer_status === "disconnected"
                          ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
                          : "border-line bg-surface text-muted"
                    }`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${
                        data.printer_status === "ready"
                          ? "bg-emerald-500"
                          : data.printer_status === "disconnected"
                            ? "bg-rose-500"
                            : "bg-faint"
                      }`}
                    />
                    {data.printer_status === "ready"
                      ? "Ready"
                      : data.printer_status === "disconnected"
                        ? "Disconnected"
                        : "Disconnected"}
                  </span>
                </div>
                {data.printer_name ? (
                  <p className="mt-1 truncate text-[10.5px] text-muted" title={data.printer_name}>
                    {data.printer_name}
                  </p>
                ) : null}
              </div>

              <div className="col-span-2 rounded-xl border border-line bg-bg/60 p-3 sm:col-span-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {data.has_pin ? (
                      <Lock className="h-3.5 w-3.5 text-accent" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5 text-muted" />
                    )}
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      4-Digit Terminal PIN Status
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      data.has_pin
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                    }`}
                  >
                    {data.has_pin ? "Set" : "Not Set"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Exact Connection Lifecycle Timestamps Card */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3">
            <div className="flex items-center gap-2 border-b border-line/70 pb-2.5">
              <Clock className="h-4 w-4 text-accent" />
              <h3 className="text-xs font-bold text-ink">Connection Lifecycle Timestamps</h3>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-line/80 bg-bg/50 px-3.5 py-2.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  Connected At
                </span>
                <p className="mt-1 text-xs font-semibold tabular-nums text-ink">
                  {data.paired_at ? formatLocalDateTime(data.paired_at, true) : "Not connected"}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {data.paired_at ? formatRelativeTime(data.paired_at) : "Never paired or currently unpaired"}
                </p>
              </div>

              <div className="rounded-xl border border-line/80 bg-bg/50 px-3.5 py-2.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  Last Health Ping
                </span>
                <p className="mt-1 text-xs font-semibold tabular-nums text-ink">
                  {data.last_seen_at ? formatLocalDateTime(data.last_seen_at, true) : "No ping yet"}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {data.last_seen_at ? formatRelativeTime(data.last_seen_at) : "Waiting for first heartbeat"}
                </p>
              </div>

              <div className="rounded-xl border border-line/80 bg-bg/50 px-3.5 py-2.5 sm:col-span-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                      Last Disconnected At
                    </span>
                    <p className="mt-1 text-xs font-semibold tabular-nums text-ink">
                      {data.disconnected_at
                        ? `${formatLocalDateTime(data.disconnected_at, true)} (${formatRelativeTime(data.disconnected_at)})`
                        : "No disconnect recorded"}
                    </p>
                  </div>
                  {data.disconnected_at || data.disconnected_from ? (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                        disconnectInfo.side === "web"
                          ? "border-accent/30 bg-accent-soft text-accent-strong"
                          : disconnectInfo.side === "app"
                            ? "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
                            : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
                      }`}
                    >
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      <span>{disconnectInfo.label}</span>
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          {/* 4. Chronological Connection Audit Timeline */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-accent" />
                <h3 className="text-xs font-bold text-ink">Connection &amp; Security Audit Timeline</h3>
              </div>
              <span className="rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-muted">
                {data.events.length} {data.events.length === 1 ? "event" : "events"}
              </span>
            </div>

            {data.events.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-bg/40 px-4 py-7 text-center">
                <History className="mx-auto h-6 w-6 text-faint" />
                <p className="mt-2 text-xs font-semibold text-ink">No connection events recorded yet</p>
                <p className="mt-0.5 text-[11.5px] text-muted">
                  Pairings, re-pairings, unpair actions, and 4-digit PIN changes will appear here chronologically.
                </p>
              </div>
            ) : (
              <ol className="relative ml-3 space-y-3 border-l-2 border-line pl-5">
                {data.events.map((ev) => {
                  const pres = getEventPresentation(ev.event_type);
                  const EvIcon = pres.Icon;
                  return (
                    <li key={ev.id} className="relative">
                      <span
                        className={`absolute -left-[31px] top-2 grid size-6 place-items-center rounded-full border shadow-2xs ${pres.iconBg}`}
                      >
                        <EvIcon className="h-3 w-3" />
                      </span>
                      <div className="rounded-xl border border-line bg-surface p-3 shadow-2xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${pres.badgeClass}`}
                            >
                              {pres.title}
                            </span>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                                ev.side === "web"
                                  ? "border-accent/25 bg-accent-soft text-accent-strong"
                                  : ev.side === "app"
                                    ? "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
                                    : "border-line bg-surface-muted text-muted"
                              }`}
                            >
                              {ev.side_label}
                            </span>
                          </div>
                          <span className="text-[11px] tabular-nums text-muted">
                            {ev.created_at
                              ? `${formatLocalDateTime(ev.created_at, true)} · ${formatRelativeTime(ev.created_at)}`
                              : "—"}
                          </span>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
                          {ev.actor_name ? (
                            <span className="inline-flex items-center gap-1 font-medium text-ink">
                              <User className="h-3 w-3 text-muted" />
                              {ev.actor_name}
                            </span>
                          ) : null}
                          {ev.device_name ? (
                            <span className="inline-flex items-center gap-1">
                              <Monitor className="h-3 w-3 text-faint" />
                              {ev.device_name}
                            </span>
                          ) : null}
                          {ev.platform || ev.app_version ? (
                            <span className="inline-flex items-center gap-1">
                              <Smartphone className="h-3 w-3 text-faint" />
                              {[
                                ev.platform ? normalizePlatformName(ev.platform) : null,
                                ev.app_version
                                  ? ev.app_version.startsWith("v")
                                    ? ev.app_version
                                    : `v${ev.app_version}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" ")}
                            </span>
                          ) : null}
                          {ev.ip_address ? (
                            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                              <Globe className="h-3 w-3 text-faint" />
                              {ev.ip_address}
                            </span>
                          ) : null}
                        </div>

                        {ev.reason ? (
                          <p className="mt-2 rounded-lg border border-line/70 bg-bg/60 px-2.5 py-1.5 text-[11.5px] text-ink">
                            {ev.reason}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-bg/50 px-6 py-3.5">
          <span className="text-[11px] text-muted">
            {checkedAt ? `Checked ${formatLocalDateTime(checkedAt, true)}` : "Live diagnostic snapshot"}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void fetchHealth(true)}
              disabled={loading || refreshing}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading || refreshing ? "animate-spin" : ""}`} />
              Refresh Health
            </Button>
            <Button variant="primary" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
