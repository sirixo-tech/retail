"use client";

import {
  BarChart3,
  Boxes,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Laptop,
  Monitor,
  Package,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Tablet,
  Truck,
  X,
} from "lucide-react";
import {
  AppleIcon,
  ErrorStateBanner,
  GooglePlayIcon,
  IosIcon,
  LinuxIcon,
  MicrosoftWindowsBrandIcon,
  notify,
} from "@selfx/ui";
import { useCallback, useEffect, useMemo, useState } from "react";

type PlatformType = "windows" | "android" | "ios" | "macos" | "linux" | "web";

type DownloadLink = {
  platform: PlatformType;
  url?: string | null;
  store_url?: string | null;
  size?: string;
  file_size_bytes?: number | null;
  filename?: string;
  file_name?: string;
  sha256?: string | null;
  enabled?: boolean;
};

type InAppUpdate = {
  platform: PlatformType;
  version: string;
  min_version?: string | null;
  force?: boolean;
  force_update?: boolean;
  rollout_pct?: number;
  enabled?: boolean;
  notes?: string;
  release_notes?: string;
};

type CompanionApp = {
  id: string;
  key: string;
  name: string;
  tag: "System" | "Custom";
  category: string;
  description: string;
  is_active: boolean;
  platforms: PlatformType[];
  download_links: DownloadLink[];
  in_app_updates: InAppUpdate[];
  sort_order: number;
  icon?: string;
  color?: string | null;
  release_notes?: string;
};

const AVAILABLE_ICONS = [
  { id: "smartphone", label: "Phone", icon: Smartphone, color: "#10b981" },
  { id: "tablet", label: "Tablet", icon: Tablet, color: "#6366f1" },
  { id: "printer", label: "Printer", icon: Printer, color: "#06b6d4" },
  { id: "monitor", label: "Desktop", icon: Monitor, color: "#ea580c" },
  { id: "laptop", label: "Laptop", icon: Laptop, color: "#2563eb" },
  { id: "globe", label: "Web", icon: Globe, color: "#8b5cf6" },
  { id: "package", label: "Warehouse", icon: Boxes, color: "#f59e0b" },
  { id: "analytics", label: "Analytics", icon: BarChart3, color: "#ec4899" },
  { id: "shopping-bag", label: "Customer", icon: ShoppingBag, color: "#0ea5e9" },
  { id: "truck", label: "Delivery", icon: Truck, color: "#8b5cf6" },
];

const ALL_PLATFORM_TABS: PlatformType[] = [
  "android",
  "ios",
  "windows",
  "macos",
  "linux",
  "web",
];

function deriveIconFromApp(app: CompanionApp): string {
  const key = app.key.toLowerCase();
  if (key.includes("desktop") || key.includes("windows")) return "monitor";
  if (key.includes("warehouse") || key.includes("scanner")) return "package";
  if (key.includes("manager") || key.includes("analytics")) return "analytics";
  if (key.includes("kiosk")) return "tablet";
  if (key.includes("print")) return "printer";
  return "smartphone";
}

const PLATFORM_META: Record<
  PlatformType,
  {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    color: string;
    storeLabel?: string;
  }
> = {
  windows: {
    label: "Windows",
    icon: MicrosoftWindowsBrandIcon,
    color: "text-sky-500",
    storeLabel: "Windows Desktop",
  },
  android: {
    label: "Android",
    icon: GooglePlayIcon,
    color: "text-emerald-500",
    storeLabel: "Google Play / APK",
  },
  ios: {
    label: "iOS",
    icon: IosIcon,
    color: "text-slate-900 dark:text-slate-100",
    storeLabel: "Apple App Store",
  },
  macos: {
    label: "macOS",
    icon: AppleIcon,
    color: "text-slate-700 dark:text-slate-300",
    storeLabel: "macOS",
  },
  linux: {
    label: "Linux",
    icon: LinuxIcon,
    color: "text-amber-500",
    storeLabel: "Linux",
  },
  web: {
    label: "Web",
    icon: Globe,
    color: "text-indigo-500",
    storeLabel: "Web PWA",
  },
};

function detectDevicePlatform(): PlatformType | "other" {
  if (typeof navigator === "undefined") return "other";
  const uaDataPlat =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform
      ?.toLowerCase?.() ?? "";
  const ua = (navigator.userAgent || "").toLowerCase();
  const navPlatform = (navigator.platform || "").toLowerCase();

  // Check Android BEFORE Linux because Android UAs contain "Linux"
  if (uaDataPlat.includes("android") || ua.includes("android")) return "android";

  // Check iOS (including iPadOS desktop-mode reporting MacIntel with touch points) BEFORE macOS
  if (
    uaDataPlat.includes("ios") ||
    /iphone|ipad|ipod/.test(ua) ||
    (navPlatform === "macintel" &&
      typeof navigator.maxTouchPoints === "number" &&
      navigator.maxTouchPoints > 1)
  ) {
    return "ios";
  }

  if (uaDataPlat.includes("win") || ua.includes("windows") || navPlatform.includes("win")) {
    return "windows";
  }

  if (
    uaDataPlat.includes("mac") ||
    ua.includes("macintosh") ||
    ua.includes("mac os x") ||
    navPlatform.includes("mac")
  ) {
    return "macos";
  }

  if (
    uaDataPlat.includes("linux") ||
    ua.includes("linux") ||
    ua.includes("x11") ||
    navPlatform.includes("linux")
  ) {
    return "linux";
  }

  return "other";
}

/**
 * Strictly sanitize external & relative download URLs.
 * Allows only https://, http://localhost / http://127.0.0.1, or single-leading-slash relative paths.
 * Rejects javascript:, data:, vbscript:, protocol-relative //, and insecure non-localhost http://.
 */
function sanitizeDownloadUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) return null;
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") {
      return parsed.toString();
    }
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatSizeLabel(link: DownloadLink): string | null {
  if (link.size && link.size.trim()) return link.size.trim();
  if (typeof link.file_size_bytes === "number" && link.file_size_bytes > 0) {
    if (link.file_size_bytes >= 1024 * 1024) {
      return `${(link.file_size_bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (link.file_size_bytes >= 1024) {
      return `${(link.file_size_bytes / 1024).toFixed(1)} KB`;
    }
    return `${link.file_size_bytes} B`;
  }
  return null;
}

export default function TenantAppsPage() {
  const [apps, setApps] = useState<CompanionApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detectedPlatform, setDetectedPlatform] = useState<PlatformType | "other">("other");
  const [showOtherPlatforms, setShowOtherPlatforms] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<"all" | PlatformType>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [copiedShaKey, setCopiedShaKey] = useState<string | null>(null);

  useEffect(() => {
    const detected = detectDevicePlatform();
    setDetectedPlatform(detected);
    if (detected !== "other") {
      setSelectedPlatform(detected);
      setShowOtherPlatforms(false);
    } else {
      setSelectedPlatform("all");
      setShowOtherPlatforms(true);
    }
  }, []);

  const loadApps = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/public/apps", {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        let message = `Unable to load applications (HTTP ${res.status}).`;
        try {
          const errBody = await res.json();
          if (errBody?.error?.message) message = errBody.error.message;
          else if (errBody?.message) message = errBody.message;
        } catch {
          // keep fallback message
        }
        setError(message);
        return;
      }
      const body = await res.json();
      const activeApps = (body.data?.apps || []).filter((a: CompanionApp) => a.is_active);
      setApps(activeApps);
    } catch {
      setError("Could not reach the server to load applications. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadApps();
  }, [loadApps]);

  async function handleCopyChecksum(key: string, sha256: string) {
    try {
      await navigator.clipboard.writeText(sha256);
      setCopiedShaKey(key);
      notify.success("SHA-256 checksum copied");
      setTimeout(() => {
        setCopiedShaKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      notify.error("Could not copy checksum to clipboard");
    }
  }

  const filteredApps = useMemo(() => {
    return apps.filter((app) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        q === "" ||
        app.name.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.category.toLowerCase().includes(q) ||
        app.platforms.some((p) => p.toLowerCase().includes(q));

      const matchesPlatform =
        selectedPlatform === "all" || app.platforms.includes(selectedPlatform);

      return matchesSearch && matchesPlatform;
    });
  }, [apps, searchQuery, selectedPlatform]);

  function getAppBadgeIcon(app: CompanionApp) {
    const iconId = app.icon || deriveIconFromApp(app);
    const meta = AVAILABLE_ICONS.find((i) => i.id === iconId) || AVAILABLE_ICONS[3];
    const Icon = meta.icon;
    const bgColor = app.color || meta.color;

    return (
      <div
        className="flex size-12 shrink-0 items-center justify-center rounded-[14px] text-white shadow-sm transition-all"
        style={{ backgroundColor: bgColor }}
      >
        <Icon className="size-6 text-white" strokeWidth={2} />
      </div>
    );
  }

  const preferredPlatform: PlatformType | null =
    selectedPlatform !== "all"
      ? selectedPlatform
      : detectedPlatform !== "other"
        ? detectedPlatform
        : null;

  return (
    <div className="space-y-6 pb-12 animate-in fade-in duration-200">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-line pb-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            Apps &amp; Downloads
          </h1>
          <p className="mt-1 text-xs text-muted">
            Download certified desktop checkout terminals, mobile POS companions, and warehouse scanners provisioned for your store workspace.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadApps()}
          disabled={loading}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 self-start rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-2xs transition hover:bg-bg disabled:opacity-50 sm:self-auto"
        >
          <RefreshCw
            className={`size-3.5 ${loading ? "animate-spin text-accent" : "text-muted"}`}
          />
          <span>Refresh List</span>
        </button>
      </div>

      {/* Inline Error Banner + Retry */}
      {error && (
        <ErrorStateBanner
          title="Could not load applications"
          message={error}
          onRetry={() => void loadApps()}
          retrying={loading}
        />
      )}

      {/* Device-Aware Banner */}
      {detectedPlatform !== "other" && !showOtherPlatforms && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/60 px-4 py-3 text-xs dark:border-emerald-900/60 dark:bg-emerald-950/35">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
              <ShieldCheck size={12} />
              Recommended for your device
            </span>
            <span className="font-medium text-ink">
              Showing {PLATFORM_META[detectedPlatform].label} downloads for this device.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowOtherPlatforms(true);
              setSelectedPlatform("all");
            }}
            className="cursor-pointer font-semibold text-accent hover:underline"
          >
            Show other platforms →
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        {/* Segmented Platform Pills */}
        {showOtherPlatforms ? (
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setSelectedPlatform("all")}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                selectedPlatform === "all"
                  ? "bg-accent text-accent-ink shadow-xs"
                  : "text-muted hover:bg-bg hover:text-ink"
              }`}
            >
              All Platforms
            </button>
            {ALL_PLATFORM_TABS.map((p) => {
              const meta = PLATFORM_META[p];
              const Icon = meta.icon;
              const count = apps.filter((a) => a.platforms.includes(p)).length;
              const isSelected = selectedPlatform === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setSelectedPlatform(p)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                    isSelected
                      ? "bg-accent text-accent-ink shadow-xs"
                      : "text-muted hover:bg-bg hover:text-ink"
                  }`}
                >
                  <Icon className={`size-3.5 ${isSelected ? "text-accent-ink" : meta.color}`} />
                  <span>{meta.label}</span>
                  {count > 0 && (
                    <span
                      className={`num rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        isSelected
                          ? "bg-white/20 text-white"
                          : "border border-line bg-bg text-muted"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div />
        )}

        {/* Search Input */}
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search apps by name, purpose..."
            className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-xs font-medium text-ink transition-colors placeholder:text-muted focus:border-accent focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Applications Grid */}
      {loading && apps.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-12 text-center text-xs text-muted">
          <RefreshCw className="mx-auto mb-2 size-5 animate-spin text-accent" />
          Loading store applications...
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="space-y-3 rounded-2xl border border-dashed border-line bg-surface p-12 text-center text-xs text-muted">
          <Package className="mx-auto size-6 text-muted opacity-60" />
          <p>
            {selectedPlatform !== "all"
              ? `No applications are currently published for ${PLATFORM_META[selectedPlatform].label}.`
              : "No applications match the selected filter."}
          </p>
          {(selectedPlatform !== "all" || !showOtherPlatforms || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setShowOtherPlatforms(true);
                setSelectedPlatform("all");
                setSearchQuery("");
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-bg px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-accent hover:text-accent"
            >
              Show all platforms
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filteredApps.map((app) => {
            // Strictly hide platforms where enabled === false or omitted from app.platforms
            const enabledPlatformSet = new Set(app.platforms);
            const activeDownloadLinks = (app.download_links || [])
              .filter(
                (l) =>
                  enabledPlatformSet.has(l.platform) &&
                  l.enabled !== false,
              )
              .map((l) => ({
                raw: l,
                directUrl: sanitizeDownloadUrl(l.url),
                storeUrl: sanitizeDownloadUrl(l.store_url),
                sizeLabel: formatSizeLabel(l),
                sha256: l.sha256?.trim() || null,
              }))
              .filter((entry) => Boolean(entry.directUrl || entry.storeUrl))
              .sort((a, b) => {
                if (preferredPlatform) {
                  if (a.raw.platform === preferredPlatform && b.raw.platform !== preferredPlatform) {
                    return -1;
                  }
                  if (b.raw.platform === preferredPlatform && a.raw.platform !== preferredPlatform) {
                    return 1;
                  }
                }
                return 0;
              });

            const hasDownloadLinks = activeDownloadLinks.length > 0;

            // Match release notes to selected/detected platform (ignoring disabled platforms), falling back to global release_notes
            const enabledUpdates = (app.in_app_updates || []).filter(
              (u) =>
                enabledPlatformSet.has(u.platform) &&
                u.enabled !== false &&
                Boolean(u.version?.trim()),
            );
            const matchedUpdate =
              (preferredPlatform
                ? enabledUpdates.find((u) => u.platform === preferredPlatform)
                : undefined) ??
              enabledUpdates[0] ??
              null;
            const releaseNotesText =
              matchedUpdate?.notes?.trim() ||
              matchedUpdate?.release_notes?.trim() ||
              app.release_notes?.trim() ||
              "";

            return (
              <div
                key={app.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-xs transition hover:border-accent/40 hover:shadow-md"
              >
                <div className="space-y-4">
                  {/* Header: Colorful Icon + Name + Category + Verified Badge */}
                  <div className="flex items-start gap-3.5">
                    {getAppBadgeIcon(app)}
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-[14.5px] font-semibold text-ink">
                        {app.name}
                      </h3>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                          {app.category}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="size-3" />
                          <span>Verified Build</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Description */}
                  <p className="line-clamp-3 text-xs leading-relaxed text-muted">
                    {app.description}
                  </p>

                  {/* Supported Systems */}
                  <div className="space-y-2 border-t border-line/60 pt-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Supported Systems
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {app.platforms.map((p) => {
                        const meta = PLATFORM_META[p] || PLATFORM_META.web;
                        const PlatformIcon = meta.icon;
                        return (
                          <span
                            key={p}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2 py-1 text-[11px] font-medium capitalize text-ink"
                          >
                            <PlatformIcon className={`size-3.5 ${meta.color}`} />
                            <span>{meta.label}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {/* Matched Release Notes Banner */}
                  {(matchedUpdate || releaseNotesText) && (
                    <div className="space-y-1 rounded-xl border border-line/70 bg-bg/60 p-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-ink">
                          {matchedUpdate ? `Version ${matchedUpdate.version}` : "Release Notes"}
                        </span>
                        {matchedUpdate && (
                          <div className="flex items-center gap-1.5">
                            {(matchedUpdate.force || matchedUpdate.force_update) && (
                              <span className="rounded-md bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                                Required
                              </span>
                            )}
                            <span className="font-mono text-[10.5px] capitalize text-muted">
                              {PLATFORM_META[matchedUpdate.platform]?.label || matchedUpdate.platform}
                            </span>
                          </div>
                        )}
                      </div>
                      {releaseNotesText && (
                        <p className="line-clamp-2 text-[11.5px] leading-relaxed text-muted">
                          {releaseNotesText}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Download Buttons Strip (Direct Binary + Optional Store Listing + Copyable SHA-256) */}
                <div className="mt-5 space-y-2.5 border-t border-line pt-3.5">
                  {hasDownloadLinks ? (
                    activeDownloadLinks.map((entry) => {
                      const meta = PLATFORM_META[entry.raw.platform] || PLATFORM_META.web;
                      const shaKey = `${app.id}:${entry.raw.platform}`;
                      const isCopied = copiedShaKey === shaKey;

                      return (
                        <div key={entry.raw.platform} className="space-y-1.5">
                          {entry.directUrl && (
                            <a
                              href={entry.directUrl}
                              download
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group inline-flex h-9 w-full cursor-pointer items-center justify-between rounded-xl border border-accent/30 bg-accent-soft px-3.5 text-xs font-semibold text-accent shadow-2xs transition-all hover:bg-accent hover:text-accent-ink"
                            >
                              <div className="flex items-center gap-2">
                                <Download className="size-3.5 transition-transform group-hover:translate-y-0.5" />
                                <span>Download for {meta.label}</span>
                              </div>
                              {entry.sizeLabel && (
                                <span className="font-mono text-[11px] opacity-80">
                                  {entry.sizeLabel}
                                </span>
                              )}
                            </a>
                          )}

                          {entry.storeUrl && (
                            <a
                              href={entry.storeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`inline-flex h-9 w-full cursor-pointer items-center justify-between rounded-xl px-3.5 text-xs font-semibold transition-all ${
                                entry.directUrl
                                  ? "border border-line bg-bg text-ink hover:border-accent/40 hover:text-accent"
                                  : "border border-accent/30 bg-accent-soft text-accent shadow-2xs hover:bg-accent hover:text-accent-ink"
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <ExternalLink className="size-3.5" />
                                <span>
                                  Open Store Listing
                                  {!entry.directUrl ? ` (${meta.label})` : ""}
                                </span>
                              </div>
                              <span className="text-[10.5px] opacity-75">
                                {meta.storeLabel || meta.label}
                              </span>
                            </a>
                          )}

                          {entry.sha256 && (
                            <div className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-bg/70 px-2.5 py-1.5">
                              <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-muted">
                                <ShieldCheck className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                <span className="truncate font-mono" title={entry.sha256}>
                                  SHA-256: {entry.sha256.slice(0, 12)}…{entry.sha256.slice(-6)}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleCopyChecksum(shaKey, entry.sha256!)}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[10px] font-semibold text-ink transition hover:border-accent/40 hover:text-accent"
                              >
                                {isCopied ? (
                                  <>
                                    <Check className="size-2.5 text-emerald-600" />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="size-2.5" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <div className="flex items-center gap-2 rounded-xl border border-dashed border-line bg-bg/50 p-3 text-[11.5px] text-muted">
                      <Clock className="size-4 shrink-0 text-amber-500" />
                      <span>
                        Binary installer awaiting publication by platform administrator.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
