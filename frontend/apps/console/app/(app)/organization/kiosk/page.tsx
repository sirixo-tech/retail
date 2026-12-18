"use client";

import { Button, PageHeader, resolveBrandOrigin, useBrandConfig, useToast } from "@selfx/ui";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Film,
  KeyRound,
  Link2,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Store,
  Tablet,
  Trash2,
  Unlink,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  TerminalHealthBadge,
  TerminalHealthInspectorButton,
  TerminalHealthModal,
  formatCardConnectionSubtext,
  resolveHealthStatus,
  type TerminalHealthStatus,
} from "../../components/terminal-health-modal";

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function apiFetch<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": xsrfToken(),
      ...(init?.headers ?? {}),
    },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error?.message || json?.message || `Request failed (${res.status})`);
  }
  return json as T;
}

type KioskDevice = {
  id: string;
  name: string;
  code: string;
  status: string;
  location_id: string | null;
  location_name: string | null;
  has_pin: boolean;
  paired: boolean;
  health_status?: TerminalHealthStatus | null;
  paired_at: string | null;
  last_seen_at: string | null;
  disconnected_at?: string | null;
  disconnected_from?: string | null;
  disconnected_by?: string | null;
  disconnected_by_name?: string | null;
  device_name: string | null;
  device_platform?: string | null;
  platform?: string | null;
  app_version?: string | null;
  last_ip?: string | null;
  ip_address?: string | null;
  printer_online?: boolean | null;
  printer_status?: string | null;
  pairing_code: string | null;
  pairing_expires_at: string | null;
};

type KioskSlide = {
  id: string;
  media_url: string;
  media_type: "image" | "video";
  title: string | null;
  duration_seconds: number;
  sort_order: number;
};

type StorePreview = {
  id: string;
  name: string;
  slug: string;
  area_label: string;
  logo_url: string | null;
  open_now: boolean;
  next_open_label: string | null;
};

type KioskPayload = {
  server_address: string;
  stats: {
    devices: number;
    paired: number;
    stores_on_kiosk: number;
    open_now: number;
  };
  devices: KioskDevice[];
  theme?: {
    primary_color?: string | null;
    secondary_color?: string | null;
  };
  primary_color?: string | null;
  secondary_color?: string | null;
  slideshow: {
    seconds_per_image: number;
    max_slides: number;
    primary_color?: string | null;
    secondary_color?: string | null;
    slides: KioskSlide[];
  };
  locations: { id: string; name: string; type: string }[];
  stores_preview: StorePreview[];
};

type ThemePreset = {
  id: string;
  name: string;
  primary: string;
  secondary: string;
};

const DEFAULT_PRIMARY_COLOR = "#EA580C";
const DEFAULT_SECONDARY_COLOR = "#16A34A";
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

const HUB_THEME_PRESETS: ThemePreset[] = [
  {
    id: "burnt-orange",
    name: "Default Burnt Orange + Emerald",
    primary: "#EA580C",
    secondary: "#16A34A",
  },
  {
    id: "royal-indigo",
    name: "Royal Indigo + Emerald",
    primary: "#4F46E5",
    secondary: "#10B981",
  },
  {
    id: "ocean-blue",
    name: "Ocean Blue + Teal",
    primary: "#0284C7",
    secondary: "#0D9488",
  },
  {
    id: "crimson-red",
    name: "Crimson Red + Amber",
    primary: "#DC2626",
    secondary: "#D97706",
  },
  {
    id: "forest-green",
    name: "Forest Green + Gold",
    primary: "#15803D",
    secondary: "#CA8A04",
  },
];

function normalizeHex(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  return HEX_COLOR_RE.test(withHash) ? withHash.toUpperCase() : fallback;
}

export default function OrganizationHubKioskPage() {
  const brand = useBrandConfig();
  const { showToast } = useToast();
  const [data, setData] = useState<KioskPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  // Add/Edit device modal
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<KioskDevice | null>(null);
  const [devName, setDevName] = useState("");
  const [devLocationId, setDevLocationId] = useState("");
  const [devPin, setDevPin] = useState("");
  const [devSaving, setDevSaving] = useState(false);
  const [clearingPin, setClearingPin] = useState(false);

  // Reversed pairing modal — Org Admin enters the 6-digit code displayed on the lobby kiosk screen
  const [pairingTarget, setPairingTarget] = useState<KioskDevice | null>(null);
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [pairingSubmitting, setPairingSubmitting] = useState(false);

  // Unpair / Delete confirmation modals & Health Inspector modal
  const [unpairTarget, setUnpairTarget] = useState<KioskDevice | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<KioskDevice | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [healthTarget, setHealthTarget] = useState<KioskDevice | null>(null);

  // Slideshow & Theme Colors
  const [secondsPerImage, setSecondsPerImage] = useState(8);
  const [savingSeconds, setSavingSeconds] = useState(false);
  const [uploadingSlide, setUploadingSlide] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [primaryColor, setPrimaryColor] = useState(DEFAULT_PRIMARY_COLOR);
  const [secondaryColor, setSecondaryColor] = useState(DEFAULT_SECONDARY_COLOR);
  const [primaryHexInput, setPrimaryHexInput] = useState(DEFAULT_PRIMARY_COLOR);
  const [secondaryHexInput, setSecondaryHexInput] = useState(DEFAULT_SECONDARY_COLOR);
  const [savingTheme, setSavingTheme] = useState(false);

  const hydrateThemeFromPayload = useCallback((payload: KioskPayload) => {
    const resolvedPrimary = normalizeHex(
      payload.theme?.primary_color ??
        payload.slideshow?.primary_color ??
        payload.primary_color,
      DEFAULT_PRIMARY_COLOR,
    );
    const resolvedSecondary = normalizeHex(
      payload.theme?.secondary_color ??
        payload.slideshow?.secondary_color ??
        payload.secondary_color,
      DEFAULT_SECONDARY_COLOR,
    );
    setPrimaryColor(resolvedPrimary);
    setSecondaryColor(resolvedSecondary);
    setPrimaryHexInput(resolvedPrimary);
    setSecondaryHexInput(resolvedSecondary);
  }, []);

  const loadKiosks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ data: KioskPayload }>("/api/v1/organization/kiosks");
      setData(res.data);
      setSecondsPerImage(res.data.slideshow.seconds_per_image || 8);
      hydrateThemeFromPayload(res.data);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to load Hub Kiosk settings.",
        "error",
      );
    } finally {
      setLoading(false);
    }
  }, [hydrateThemeFromPayload, showToast]);

  useEffect(() => {
    void loadKiosks();
  }, [loadKiosks]);

  function openAddDevice() {
    setEditingDevice(null);
    setDevName("");
    setDevLocationId("");
    setDevPin("");
    setDeviceModalOpen(true);
  }

  function openEditDevice(dev: KioskDevice) {
    setEditingDevice(dev);
    setDevName(dev.name);
    setDevLocationId(dev.location_id || "");
    setDevPin("");
    setDeviceModalOpen(true);
  }

  async function handleSaveDevice(e: FormEvent) {
    e.preventDefault();
    if (!devName.trim()) {
      showToast("Device name is required.", "error");
      return;
    }
    if (devPin.length > 0 && devPin.length !== 4) {
      showToast("Admin PIN must be exactly 4 digits.", "error");
      return;
    }
    setDevSaving(true);
    try {
      const body: Record<string, unknown> = {
        name: devName.trim(),
        location_id: devLocationId || null,
      };
      if (devPin.length === 4) {
        body.pin = devPin;
      }
      const res = editingDevice
        ? await apiFetch<{ data: KioskPayload }>(
            `/api/v1/organization/kiosks/${editingDevice.id}`,
            {
              method: "PUT",
              body: JSON.stringify(body),
            },
          )
        : await apiFetch<{ data: KioskPayload }>("/api/v1/organization/kiosks", {
            method: "POST",
            body: JSON.stringify(body),
          });
      setData(res.data);
      setDeviceModalOpen(false);
      setDevPin("");
      showToast(
        editingDevice ? "Hub kiosk device updated." : "Hub kiosk device added.",
        "ok",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to save device.", "error");
    } finally {
      setDevSaving(false);
    }
  }

  async function handleClearDevicePin() {
    if (!editingDevice) return;
    setClearingPin(true);
    try {
      const res = await apiFetch<{ data: KioskPayload }>(
        `/api/v1/organization/kiosks/${editingDevice.id}`,
        {
          method: "PUT",
          body: JSON.stringify({ clear_pin: true }),
        },
      );
      setData(res.data);
      const updated = res.data.devices.find((d) => d.id === editingDevice.id) ?? {
        ...editingDevice,
        has_pin: false,
      };
      setEditingDevice(updated);
      setDevPin("");
      showToast(`4-digit Admin PIN cleared for "${editingDevice.name}".`, "ok");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not clear PIN.", "error");
    } finally {
      setClearingPin(false);
    }
  }

  async function handleConfirmDeleteDevice() {
    if (!deleteTarget) return;
    setConfirmBusy(true);
    try {
      const res = await apiFetch<{ data: KioskPayload }>(
        `/api/v1/organization/kiosks/${deleteTarget.id}`,
        { method: "DELETE" },
      );
      setData(res.data);
      showToast(`Removed "${deleteTarget.name}".`, "ok");
      setDeleteTarget(null);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not delete kiosk device.",
        "error",
      );
    } finally {
      setConfirmBusy(false);
    }
  }

  function openPairingModal(dev: KioskDevice) {
    setPairingTarget(dev);
    setPairCodeInput("");
  }

  async function handleSubmitPairCode(e: FormEvent) {
    e.preventDefault();
    if (!pairingTarget) return;
    const digits = pairCodeInput.replace(/\D/g, "");
    if (digits.length !== 6) {
      showToast("Enter the 6-digit pairing code displayed on the kiosk screen.", "error");
      return;
    }
    setPairingSubmitting(true);
    try {
      const res = await apiFetch<{ data: KioskPayload }>(
        `/api/v1/organization/kiosks/${pairingTarget.id}/pair`,
        {
          method: "POST",
          body: JSON.stringify({ code: digits }),
        },
      );
      setData(res.data);
      showToast(
        `"${pairingTarget.name}" paired successfully! The kiosk screen will activate momentarily.`,
        "ok",
      );
      setPairingTarget(null);
      setPairCodeInput("");
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not pair kiosk with that code.",
        "error",
      );
    } finally {
      setPairingSubmitting(false);
    }
  }

  async function handleConfirmUnpairDevice() {
    if (!unpairTarget) return;
    setConfirmBusy(true);
    try {
      const res = await apiFetch<{ data: KioskPayload }>(
        `/api/v1/organization/kiosks/${unpairTarget.id}/unpair`,
        { method: "POST" },
      );
      setData(res.data);
      showToast(`Disconnected "${unpairTarget.name}".`, "ok");
      setUnpairTarget(null);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to unpair kiosk device.",
        "error",
      );
    } finally {
      setConfirmBusy(false);
    }
  }

  async function handleUploadSlides(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploadingSlide(true);
    try {
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("kind", "kiosk_slide");
        const uploadRes = await fetch("/api/v1/organization/media", {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "X-XSRF-TOKEN": xsrfToken() },
          body: fd,
        });
        const uploadJson = await uploadRes.json().catch(() => null);
        if (!uploadRes.ok || !uploadJson?.data?.url) {
          throw new Error(uploadJson?.error?.message || `Failed to upload ${file.name}`);
        }
        const addRes = await apiFetch<{ data: KioskPayload }>(
          "/api/v1/organization/kiosks/slides",
          {
            method: "POST",
            body: JSON.stringify({
              media_url: uploadJson.data.url,
              media_type: uploadJson.data.media_type === "video" ? "video" : "image",
              title: file.name.replace(/\.[^.]+$/, ""),
              duration_seconds: secondsPerImage,
            }),
          },
        );
        setData(addRes.data);
      }
      showToast("Slideshow media uploaded.", "ok");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Slide upload failed.", "error");
    } finally {
      setUploadingSlide(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleDeleteSlide(slideId: string) {
    try {
      const res = await apiFetch<{ data: KioskPayload }>(
        `/api/v1/organization/kiosks/slides/${slideId}`,
        { method: "DELETE" },
      );
      setData(res.data);
      showToast("Slide removed.", "ok");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to remove slide.", "error");
    }
  }

  async function handleSaveSlideshowAndTheme(mode: "timing" | "theme") {
    if (mode === "theme") setSavingTheme(true);
    else setSavingSeconds(true);
    try {
      const cleanPrimary = normalizeHex(primaryColor, DEFAULT_PRIMARY_COLOR);
      const cleanSecondary = normalizeHex(secondaryColor, DEFAULT_SECONDARY_COLOR);
      const res = await apiFetch<{ data: KioskPayload }>(
        "/api/v1/organization/kiosks/slideshow",
        {
          method: "PUT",
          body: JSON.stringify({
            seconds_per_image: Math.max(2, Math.min(120, Number(secondsPerImage) || 8)),
            primary_color: cleanPrimary,
            secondary_color: cleanSecondary,
          }),
        },
      );
      setData(res.data);
      setPrimaryColor(cleanPrimary);
      setSecondaryColor(cleanSecondary);
      setPrimaryHexInput(cleanPrimary);
      setSecondaryHexInput(cleanSecondary);
      showToast(
        mode === "theme" ? "Hub kiosk theme colors saved." : "Slideshow timing saved.",
        "ok",
      );
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : mode === "theme"
            ? "Failed to save theme colors."
            : "Failed to save slideshow timing.",
        "error",
      );
    } finally {
      if (mode === "theme") setSavingTheme(false);
      else setSavingSeconds(false);
    }
  }

  function applyThemeColors(primary: string, secondary: string) {
    const cleanP = normalizeHex(primary, DEFAULT_PRIMARY_COLOR);
    const cleanS = normalizeHex(secondary, DEFAULT_SECONDARY_COLOR);
    setPrimaryColor(cleanP);
    setSecondaryColor(cleanS);
    setPrimaryHexInput(cleanP);
    setSecondaryHexInput(cleanS);
  }

  async function copyServerUrl() {
    const url = data?.server_address || window.location.origin;
    await navigator.clipboard.writeText(url);
    setCopiedUrl(true);
    showToast("Server URL copied.", "ok");
    setTimeout(() => setCopiedUrl(false), 1800);
  }

  const devices = data?.devices ?? [];
  const onlineCount = devices.filter((d) => resolveHealthStatus(d) === "online").length;
  const stats = data?.stats ?? { devices: 0, paired: 0, stores_on_kiosk: 0, open_now: 0 };
  const slides = data?.slideshow.slides ?? [];
  const maxSlides = data?.slideshow.max_slides ?? 20;

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={<Tablet className="h-5 w-5" />}
        title="Hub Kiosk"
        description="Shared self-order kiosks for your entire retail hub. Shoppers pick a store on the screen, then browse and pay that store directly."
        chips={[
          { label: `${stats.devices} device${stats.devices === 1 ? "" : "s"}` },
          {
            label: `${onlineCount} online`,
            tone: onlineCount > 0 ? "success" : "neutral",
          },
          {
            label: `${stats.paired} of ${stats.devices} paired`,
            tone: stats.paired > 0 ? "info" : "neutral",
          },
          { label: `${stats.stores_on_kiosk} stores`, tone: "accent" },
          { label: `${stats.open_now} open now`, tone: "success" },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadKiosks()}
              disabled={loading}
              title="Refresh hub kiosks"
              aria-label="Refresh hub kiosks"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="primary" onClick={openAddDevice}>
              <Plus className="h-4 w-4" />
              Add kiosk device
            </Button>
          </div>
        }
      />

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent">
            <Tablet className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Kiosk Devices
            </p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.devices}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
            <Link2 className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Online / Paired
            </p>
            <p className="text-xl font-bold tabular-nums text-ink">
              {onlineCount} <span className="text-xs font-medium text-muted">/ {stats.paired}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400">
            <Store className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Stores on Kiosk
            </p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.stores_on_kiosk}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
            <CheckCircle2 className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Open Now
            </p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.open_now}</p>
          </div>
        </div>
      </div>

      {/* Server Address Card */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-bg text-ink">
            <Server className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-ink">Server address</h2>
            <p className="text-xs text-muted">
              In the {brand.short_name} Hub Kiosk app, enter this server address:
            </p>
          </div>
        </div>
        <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
          <div className="flex-1 rounded-xl border border-line bg-bg px-4 py-2.5 font-mono text-sm text-ink">
            {data?.server_address || resolveBrandOrigin(brand)}
          </div>
          <Button variant="secondary" onClick={() => void copyServerUrl()}>
            {copiedUrl ? (
              <Check className="h-4 w-4 text-emerald-600" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
            {copiedUrl ? "Copied" : "Copy URL"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted">
          Add a device below, then tap Pair device and enter the 6-digit code shown on the kiosk
          screen.
        </p>
      </section>

      {/* Kiosk Devices Card */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-bg text-ink">
              <Tablet className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Kiosk devices</h2>
              <p className="text-xs text-muted">
                Add a device record, open the kiosk app on the lobby tablet, pair via 6-digit code,
                and inspect live heartbeat health via the Info button.
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={openAddDevice}>
            <Plus className="h-3.5 w-3.5" />
            Add kiosk device
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {devices.map((dev) => {
            const healthStatus = resolveHealthStatus(dev);
            const connectionSubtext = formatCardConnectionSubtext(dev);
            const borderClass =
              healthStatus === "online"
                ? "border-emerald-300 bg-emerald-50/25 dark:border-emerald-900/70 dark:bg-emerald-950/20"
                : healthStatus === "idle"
                  ? "border-amber-300/80 bg-amber-50/20 dark:border-amber-900/70 dark:bg-amber-950/15"
                  : healthStatus === "offline"
                    ? "border-rose-300/80 bg-rose-50/20 dark:border-rose-900/70 dark:bg-rose-950/15"
                    : "border-line bg-bg/40";
            return (
              <div
                key={dev.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition ${borderClass}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className={`grid size-10 shrink-0 place-items-center rounded-xl ${
                        healthStatus === "online"
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300"
                          : "bg-surface text-muted border border-line"
                      }`}
                    >
                      <Tablet className="h-4.5 w-4.5" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-bold text-ink">{dev.name}</h3>
                      <p className="truncate font-mono text-[11px] text-muted">{dev.code}</p>
                      <p className="mt-0.5 truncate text-[10.5px] text-faint">
                        {connectionSubtext}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {dev.has_pin ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent-strong">
                            <KeyRound className="h-2.5 w-2.5" />
                            4-Digit PIN
                          </span>
                        ) : null}
                        {dev.location_name ? (
                          <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted">
                            {dev.location_name}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <TerminalHealthInspectorButton onClick={() => setHealthTarget(dev)} />
                    {dev.paired ? (
                      <button
                        type="button"
                        onClick={() => setUnpairTarget(dev)}
                        title="Unpair kiosk device"
                        aria-label={`Unpair ${dev.name}`}
                        className="grid size-8 cursor-pointer place-items-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700 transition hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300"
                      >
                        <Unlink className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => openPairingModal(dev)}
                      title={
                        dev.paired
                          ? "Re-pair kiosk with code from device screen"
                          : "Enter 6-digit code shown on kiosk screen"
                      }
                      aria-label={`Pair ${dev.name}`}
                      className="grid size-8 cursor-pointer place-items-center rounded-lg border border-sky-200 bg-sky-50 text-sky-600 transition hover:bg-sky-100 dark:border-sky-900/70 dark:bg-sky-950/50 dark:text-sky-300"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditDevice(dev)}
                      title="Edit kiosk"
                      aria-label={`Edit ${dev.name}`}
                      className="grid size-8 cursor-pointer place-items-center rounded-lg border border-accent/25 bg-accent-soft text-accent transition hover:bg-accent hover:text-white"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(dev)}
                      title="Remove kiosk"
                      aria-label={`Remove ${dev.name}`}
                      className="grid size-8 cursor-pointer place-items-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/70 pt-3 text-xs">
                  <TerminalHealthBadge status={healthStatus} compact />
                  <span className="truncate text-[11px] text-muted">
                    {dev.paired
                      ? dev.device_name || "Paired Hub Kiosk"
                      : "Click Pair & enter screen code"}
                  </span>
                </div>
              </div>
            );
          })}

          {/* Add another kiosk dashed tile */}
          <button
            type="button"
            onClick={openAddDevice}
            className="flex min-h-[146px] cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line bg-bg/30 p-5 text-xs font-semibold text-muted transition hover:border-accent/50 hover:text-accent"
          >
            <span className="grid size-9 place-items-center rounded-full bg-surface text-ink shadow-2xs">
              <Plus className="h-4 w-4" />
            </span>
            Add another kiosk
          </button>
        </div>

        {/* Collapsible Pairing in 3 Steps */}
        <div className="rounded-xl border border-line bg-bg/50">
          <button
            type="button"
            onClick={() => setGuideOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-xs font-semibold text-ink"
          >
            <span className="inline-flex items-center gap-2">
              <Link2 className="h-3.5 w-3.5 text-accent" />
              Pairing in 3 steps
            </span>
            {guideOpen ? (
              <ChevronUp className="h-4 w-4 text-muted" />
            ) : (
              <ChevronDown className="h-4 w-4 text-muted" />
            )}
          </button>
          {guideOpen ? (
            <ol className="list-decimal space-y-1.5 border-t border-line px-6 py-3 text-xs text-muted">
              <li>
                Open the {brand.short_name} Hub Kiosk app on your lobby Android or iPad tablet and enter the
                Server address above.
              </li>
              <li>
                The kiosk screen automatically displays a fresh 6-digit pairing code (valid for 15
                minutes).
              </li>
              <li>
                Click the Pair icon on a kiosk card here and enter that 6-digit code. The kiosk
                activates immediately and syncs all listed member stores, theme colors, and your idle
                slideshow.
              </li>
            </ol>
          ) : null}
        </div>
      </section>

      {/* Hub Kiosk Theme & Branding Colors Card */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
              <Palette className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Hub Kiosk Theme &amp; Branding Colors</h2>
              <p className="text-xs text-muted">
                Customize Primary action buttons and Secondary status/price highlights shown on
                shared organization kiosks.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                applyThemeColors(DEFAULT_PRIMARY_COLOR, DEFAULT_SECONDARY_COLOR);
                showToast("Reset to default Burnt Orange + Emerald colors.", "info");
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Defaults
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={savingTheme}
              onClick={() => void handleSaveSlideshowAndTheme("theme")}
            >
              <Save className="h-3.5 w-3.5" />
              {savingTheme ? "Saving..." : "Save Theme"}
            </Button>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-line bg-bg/50 p-3.5">
                <label className="block text-xs font-bold text-ink">Primary Color</label>
                <p className="mt-0.5 text-[11px] text-muted">
                  Store selection buttons and primary checkout actions.
                </p>
                <div className="mt-2.5 flex items-center gap-2.5">
                  <input
                    type="color"
                    aria-label="Hub Kiosk Primary Color Picker"
                    value={primaryColor}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setPrimaryColor(val);
                      setPrimaryHexInput(val);
                    }}
                    className="h-10 w-12 cursor-pointer rounded-xl border border-line bg-surface p-1"
                  />
                  <input
                    type="text"
                    value={primaryHexInput}
                    maxLength={7}
                    aria-label="Hub Kiosk Primary Color Hex"
                    onChange={(e) => {
                      const raw = e.target.value;
                      const formatted = (raw.startsWith("#") ? raw : `#${raw}`)
                        .slice(0, 7)
                        .toUpperCase();
                      setPrimaryHexInput(formatted);
                      if (HEX_COLOR_RE.test(formatted)) setPrimaryColor(formatted);
                    }}
                    onBlur={() => setPrimaryHexInput(primaryColor)}
                    className="h-10 flex-1 rounded-xl border border-line bg-surface px-3 font-mono text-xs font-semibold uppercase text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-line bg-bg/50 p-3.5">
                <label className="block text-xs font-bold text-ink">Secondary Color</label>
                <p className="mt-0.5 text-[11px] text-muted">
                  Open badges, prices, and stock availability accents.
                </p>
                <div className="mt-2.5 flex items-center gap-2.5">
                  <input
                    type="color"
                    aria-label="Hub Kiosk Secondary Color Picker"
                    value={secondaryColor}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setSecondaryColor(val);
                      setSecondaryHexInput(val);
                    }}
                    className="h-10 w-12 cursor-pointer rounded-xl border border-line bg-surface p-1"
                  />
                  <input
                    type="text"
                    value={secondaryHexInput}
                    maxLength={7}
                    aria-label="Hub Kiosk Secondary Color Hex"
                    onChange={(e) => {
                      const raw = e.target.value;
                      const formatted = (raw.startsWith("#") ? raw : `#${raw}`)
                        .slice(0, 7)
                        .toUpperCase();
                      setSecondaryHexInput(formatted);
                      if (HEX_COLOR_RE.test(formatted)) setSecondaryColor(formatted);
                    }}
                    onBlur={() => setSecondaryHexInput(secondaryColor)}
                    className="h-10 flex-1 rounded-xl border border-line bg-surface px-3 font-mono text-xs font-semibold uppercase text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {HUB_THEME_PRESETS.map((preset) => {
                const isSelected =
                  primaryColor.toUpperCase() === preset.primary.toUpperCase() &&
                  secondaryColor.toUpperCase() === preset.secondary.toUpperCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyThemeColors(preset.primary, preset.secondary)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                      isSelected
                        ? "border-accent bg-accent-soft/50 ring-1 ring-accent/30"
                        : "border-line bg-bg/40 hover:border-accent/40"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex shrink-0 -space-x-1.5">
                        <span
                          className="size-4.5 rounded-full border-2 border-surface"
                          style={{ backgroundColor: preset.primary }}
                        />
                        <span
                          className="size-4.5 rounded-full border-2 border-surface"
                          style={{ backgroundColor: preset.secondary }}
                        />
                      </span>
                      <span className="truncate text-[11px] font-semibold text-ink">
                        {preset.name}
                      </span>
                    </div>
                    {isSelected ? <Check className="h-3.5 w-3.5 shrink-0 text-accent" /> : null}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact Live Hub Preview */}
          <div className="lg:col-span-4">
            <div className="rounded-2xl border border-line bg-bg/60 p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted">
                  Live Lobby Preview
                </span>
                <span className="font-mono text-[10px] text-muted">
                  {primaryColor} · {secondaryColor}
                </span>
              </div>
              <div className="space-y-3 rounded-xl border border-line bg-surface p-3.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="grid size-9 place-items-center rounded-xl text-white"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Store className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-xs font-bold text-ink">Fresh Mart Flagship</p>
                      <p className="text-[10.5px] text-muted">Ground Floor · East Wing</p>
                    </div>
                  </div>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                    style={{ backgroundColor: secondaryColor }}
                  >
                    Open
                  </span>
                </div>
                <div
                  className="flex h-8 w-full items-center justify-center rounded-xl text-[11px] font-bold text-white"
                  style={{ backgroundColor: primaryColor }}
                >
                  Browse Store Catalog &rarr;
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Idle Promo Slideshow Card */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-ink">Idle promo slideshow</h2>
            <p className="text-xs text-muted">
              Up to {maxSlides} slides · images up to 5 MB · videos (MP4, WebM, MOV) up to 50 MB.
            </p>
          </div>
          <span className="rounded-full border border-line bg-bg px-2.5 py-1 text-xs font-semibold tabular-nums text-muted">
            {slides.length} / {maxSlides}
          </span>
        </div>

        {/* Upload Dropzone */}
        <div
          onClick={() => fileInputRef.current?.click()}
          className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border-2 border-dashed border-line bg-bg/40 px-5 py-5 transition hover:border-accent/50 hover:bg-accent-soft/20"
        >
          <div className="flex items-center gap-3.5">
            <span className="grid size-10 place-items-center rounded-xl bg-surface text-accent shadow-2xs">
              <Upload className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="text-sm font-semibold text-ink">
                {uploadingSlide ? "Uploading media..." : "Add images or videos"}
              </p>
              <p className="text-xs text-muted">
                Click to browse · PNG, JPG, WebP up to 5 MB · MP4, WebM, MOV up to 50 MB
              </p>
            </div>
          </div>
          <span className="text-xs font-semibold tabular-nums text-muted">
            {slides.length}/{maxSlides}
          </span>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime"
            onChange={(e) => void handleUploadSlides(e.target.files)}
            className="hidden"
          />
        </div>

        {/* Slides Grid */}
        {slides.length > 0 ? (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {slides.map((sl, index) => (
              <div
                key={sl.id}
                className="group relative aspect-video overflow-hidden rounded-2xl border border-line bg-bg"
              >
                {sl.media_type === "video" ? (
                  <video
                    src={sl.media_url}
                    className="h-full w-full object-cover"
                    muted
                    loop
                    playsInline
                  />
                ) : (
                  <img
                    src={sl.media_url}
                    alt={sl.title || `Slide ${index + 1}`}
                    className="h-full w-full object-cover"
                  />
                )}
                <span className="absolute left-2.5 top-2.5 grid size-6 place-items-center rounded-full bg-black/70 text-[11px] font-bold text-white">
                  {index + 1}
                </span>
                {sl.media_type === "video" ? (
                  <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">
                    <Film className="h-3 w-3" />
                    Video
                  </span>
                ) : null}
                <div className="absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-black/70 to-transparent p-3 opacity-0 transition group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={() => void handleDeleteSlide(sl.id)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-rose-600 shadow transition hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {/* Seconds per image */}
        <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
          <div className="w-44">
            <label className="mb-1 block text-xs font-semibold text-ink">Seconds per image</label>
            <input
              type="number"
              min={2}
              max={120}
              value={secondsPerImage}
              onChange={(e) => setSecondsPerImage(Number(e.target.value) || 8)}
              className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
            />
          </div>
          <Button
            variant="primary"
            onClick={() => void handleSaveSlideshowAndTheme("timing")}
            disabled={savingSeconds}
          >
            {savingSeconds ? "Saving..." : "Save"}
          </Button>
          <p className="w-full text-[11.5px] text-muted">
            Videos always play to the end before transitioning to the next slide.
          </p>
        </div>
      </section>

      {/* Live Preview: Stores Shoppers Can Choose */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="mb-4 flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-bg text-ink">
            <Store className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-ink">Stores shoppers can choose</h2>
            <p className="text-xs text-muted">
              Live preview of the participating member store list shown on shared kiosks.
            </p>
          </div>
        </div>
        {(data?.stores_preview ?? []).length === 0 ? (
          <p className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-muted">
            No listed member stores available yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(data?.stores_preview ?? []).map((st) => (
              <div
                key={st.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 px-3.5 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-accent-soft text-xs font-bold text-accent">
                    {st.logo_url ? (
                      <img src={st.logo_url} alt={st.name} className="h-full w-full object-cover" />
                    ) : (
                      <Store className="h-4.5 w-4.5" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-ink">{st.name}</p>
                    <p className="truncate text-[11px] text-muted">{st.area_label}</p>
                  </div>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    st.open_now
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : "bg-bg text-muted"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      st.open_now ? "bg-emerald-500" : "bg-muted"
                    }`}
                  />
                  {st.open_now ? "Open" : "Closed"}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Shared Terminal Health & Connection History Inspector Modal */}
      <TerminalHealthModal
        open={Boolean(healthTarget)}
        onClose={() => setHealthTarget(null)}
        scope="organization"
        terminalId={healthTarget?.id ?? null}
        fallback={healthTarget ? { ...healthTarget, kind: "hub_kiosk" } : null}
      />

      {/* Add/Edit Kiosk Device Modal (Strict 4-Digit Admin PIN + Clear PIN) */}
      {deviceModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-3xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-ink">
                {editingDevice ? "Edit kiosk device" : "Add kiosk device"}
              </h2>
              <button
                type="button"
                onClick={() => setDeviceModalOpen(false)}
                aria-label="Close device modal"
                title="Close"
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveDevice(e)} className="space-y-4 px-6 py-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Kiosk name *</label>
                <input
                  required
                  value={devName}
                  onChange={(e) => setDevName(e.target.value)}
                  placeholder="e.g. Main Atrium Kiosk 1"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Placed at location (optional)
                </label>
                <select
                  value={devLocationId}
                  onChange={(e) => setDevLocationId(e.target.value)}
                  className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                >
                  <option value="">Hub-wide / Entrance Lobby</option>
                  {(data?.locations ?? []).map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} ({loc.type})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-ink">
                    4-Digit Admin PIN (Optional)
                  </label>
                  {editingDevice?.has_pin ? (
                    <button
                      type="button"
                      disabled={clearingPin || devSaving}
                      onClick={() => void handleClearDevicePin()}
                      className="cursor-pointer text-xs font-semibold text-rose-600 hover:underline disabled:opacity-50 dark:text-rose-400"
                    >
                      {clearingPin ? "Clearing..." : "Clear PIN"}
                    </button>
                  ) : null}
                </div>
                <input
                  type="password"
                  inputMode="numeric"
                  minLength={4}
                  maxLength={4}
                  pattern="[0-9]{4}"
                  value={devPin}
                  onChange={(e) => setDevPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder={
                    editingDevice?.has_pin
                      ? "Leave blank to keep existing 4-digit PIN"
                      : "4 digits (e.g. 2580)"
                  }
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm tracking-widest text-ink outline-none focus:border-accent"
                />
                {devPin.length > 0 && devPin.length !== 4 ? (
                  <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Admin PIN must be exactly 4 digits.
                  </p>
                ) : null}
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setDeviceModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={devSaving || clearingPin || (devPin.length > 0 && devPin.length !== 4)}
                >
                  {devSaving ? "Saving..." : editingDevice ? "Save changes" : "Add device"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Reversed Pairing Modal */}
      {pairingTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-3xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <div className="flex items-center gap-2.5">
                <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Link2 className="h-4.5 w-4.5" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-ink">
                    Pair &ldquo;{pairingTarget.name}&rdquo;
                  </h2>
                  <p className="text-xs text-muted">
                    Enter the 6-digit code shown on the kiosk screen
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPairingTarget(null)}
                aria-label="Close pairing dialog"
                title="Close"
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSubmitPairCode(e)} className="space-y-5 px-6 py-5">
              <div>
                <label className="mb-2 block text-xs font-semibold text-ink">
                  6-digit code from kiosk display *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoFocus
                  maxLength={7}
                  value={
                    pairCodeInput.length > 3
                      ? `${pairCodeInput.slice(0, 3)} ${pairCodeInput.slice(3, 6)}`
                      : pairCodeInput
                  }
                  onChange={(e) => setPairCodeInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="482 917"
                  className="h-14 w-full rounded-2xl border border-accent/40 bg-bg px-4 text-center font-mono text-2xl font-extrabold tracking-[0.3em] text-ink outline-none focus:border-accent"
                />
                <p className="mt-2 text-xs text-muted">
                  Open the {brand.short_name} Hub Kiosk app on the tablet first. It displays a 6-digit pairing
                  code valid for 15 minutes.
                </p>
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setPairingTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={pairingSubmitting || pairCodeInput.length !== 6}
                >
                  {pairingSubmitting ? "Pairing..." : "Pair kiosk"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Confirm Unpair Hub Kiosk Modal */}
      {unpairTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                <Unlink className="h-4.5 w-4.5" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">
                  Disconnect &ldquo;{unpairTarget.name}&rdquo;?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  The paired lobby kiosk screen will immediately lose access and stop displaying
                  member stores until paired again.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setUnpairTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={confirmBusy}
                onClick={() => void handleConfirmUnpairDevice()}
              >
                {confirmBusy ? "Disconnecting..." : "Disconnect Kiosk"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Confirm Delete Hub Kiosk Modal */}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
                <Trash2 className="h-4.5 w-4.5" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">
                  Remove &ldquo;{deleteTarget.name}&rdquo;?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  This permanently deletes the hub kiosk record and disconnects any active paired
                  device session.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={confirmBusy}
                onClick={() => void handleConfirmDeleteDevice()}
              >
                {confirmBusy ? "Removing..." : "Remove Kiosk"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
