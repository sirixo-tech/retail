"use client";

import {
  ErrorStateBanner,
  PageHeader,
  notify,
  resolveBrandOrigin,
  useBrandConfig,
} from "@selfx/ui";
import {
  ArrowUpRight,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  CreditCard,
  Download,
  FileJson,
  Gauge,
  Globe,
  KeyRound,
  Layers,
  LayoutGrid,
  Link2,
  Lock,
  Monitor,
  Navigation,
  Package,
  Printer,
  RefreshCw,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Smartphone,
  Store,
  Tablet,
  Terminal,
  Truck,
  Tv,
  Webhook,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, extractApiError } from "../../../lib/api";
import type {
  DeveloperApiGroup,
  DeveloperGuide,
  DeveloperGuideStep,
  DeveloperGuidesApiResponse,
  DeveloperGuidesPayload,
  DeveloperHubTab,
  OpenApiDocument,
} from "./developer-hub-types";

const HTTP_METHOD_FILTERS = ["ALL", "GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const ORDERED_HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

const GUIDE_ICON_MAP: Record<string, LucideIcon> = {
  store: Store,
  storefront: Store,
  shoppingbag: Store,
  building2: Building2,
  building: Building2,
  b2b: Building2,
  tablet: Tablet,
  pos: Tablet,
  kiosk: Monitor,
  monitor: Monitor,
  desktop: Monitor,
  layoutgrid: LayoutGrid,
  grid: LayoutGrid,
  console: LayoutGrid,
  tv: Tv,
  display: Tv,
  kds: Tv,
  printer: Printer,
  print: Printer,
  truck: Truck,
  delivery: Truck,
  fleet: Truck,
  navigation: Navigation,
  driver: Navigation,
  package: Package,
  supplier: Package,
  inventory: Package,
  shield: Shield,
  admin: Shield,
  security: Shield,
  smartphone: Smartphone,
  mobile: Smartphone,
  cpu: Cpu,
  hardware: Cpu,
  creditcard: CreditCard,
  payments: CreditCard,
  globe: Globe,
  web: Globe,
  server: Server,
  terminal: Terminal,
  webhook: Webhook,
  key: KeyRound,
  keyround: KeyRound,
  layers: Layers,
  code: Code2,
  code2: Code2,
};

function resolveGuideIcon(iconName?: string): LucideIcon {
  if (!iconName) return Code2;
  const normalized = iconName.toLowerCase().replace(/[^a-z0-9]/g, "");
  return GUIDE_ICON_MAP[normalized] ?? Code2;
}

function unwrapGuidesPayload(
  raw: DeveloperGuidesApiResponse | null | undefined,
): DeveloperGuidesPayload | null {
  if (!raw || typeof raw !== "object") return null;
  if ("data" in raw && raw.data && typeof raw.data === "object" && "guides" in raw.data) {
    return raw.data;
  }
  if ("guides" in raw && Array.isArray(raw.guides)) {
    return raw as DeveloperGuidesPayload;
  }
  return null;
}

function methodBadgeClasses(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
      return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300";
    case "POST":
      return "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/60 dark:bg-blue-950/40 dark:text-blue-300";
    case "PUT":
    case "PATCH":
      return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300";
    case "DELETE":
      return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300";
    default:
      return "border-line bg-bg text-muted";
  }
}

function formatJsonExample(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return trimmed;
    }
  }
  if (raw && typeof raw === "object") {
    try {
      return JSON.stringify(raw, null, 2);
    } catch {
      return "";
    }
  }
  return "";
}

function resolveFullUrl(baseUrl: string, path: string, fullUrl?: string): string {
  if (fullUrl && fullUrl.trim().length > 0) {
    return fullUrl.trim();
  }
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (cleanBase.endsWith("/api/v1") && cleanPath.startsWith("/api/v1/")) {
    return `${cleanBase.slice(0, -"/api/v1".length)}${cleanPath}`;
  }
  return `${cleanBase}${cleanPath}`;
}

function buildReferenceTagHref(tag?: string | null): string {
  if (!tag || !tag.trim()) return "/api-reference";
  return `/api-reference?tag=${encodeURIComponent(tag.trim())}`;
}

function buildReferenceOpHref(method: string, path: string): string {
  return `/api-reference?op=${encodeURIComponent(`${method.toUpperCase()}:${path}`)}`;
}

function stepMatchesQuery(step: DeveloperGuideStep, q: string): boolean {
  if (!q) return false;
  return (
    (step.title ?? "").toLowerCase().includes(q) ||
    (step.description ?? "").toLowerCase().includes(q) ||
    (step.method ?? "").toLowerCase().includes(q) ||
    (step.path ?? "").toLowerCase().includes(q) ||
    (step.full_url ?? "").toLowerCase().includes(q) ||
    (step.tag ?? "").toLowerCase().includes(q) ||
    (step.operation_id ?? "").toLowerCase().includes(q)
  );
}

function guideMatchesQuery(guide: DeveloperGuide, q: string): boolean {
  if (!q) return true;
  if (
    (guide.name ?? "").toLowerCase().includes(q) ||
    (guide.short_description ?? "").toLowerCase().includes(q) ||
    (guide.category ?? "").toLowerCase().includes(q) ||
    (guide.auth_scheme ?? "").toLowerCase().includes(q) ||
    (guide.auth_header ?? "").toLowerCase().includes(q)
  ) {
    return true;
  }
  if (
    (guide.related_groups ?? []).some(
      (g) =>
        (g.tag ?? "").toLowerCase().includes(q) ||
        (g.prefix ?? "").toLowerCase().includes(q),
    )
  ) {
    return true;
  }
  return (guide.steps ?? []).some((step) => stepMatchesQuery(step, q));
}

function getMethodCount(group: DeveloperApiGroup, method: string): number {
  const methods = group.methods ?? {};
  return methods[method] ?? methods[method.toLowerCase()] ?? 0;
}

export default function AdminDeveloperHubPage() {
  const brand = useBrandConfig();
  const [payload, setPayload] = useState<DeveloperGuidesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<DeveloperHubTab>("guides");
  const [guideQuery, setGuideQuery] = useState("");
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);

  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogMethod, setCatalogMethod] = useState<string>("ALL");

  const [downloadingSpec, setDownloadingSpec] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadGuides = useCallback(async () => {
    setLoading(true);
    setErrorState(null);
    try {
      const raw = await api<DeveloperGuidesApiResponse>("/api/v1/platform/docs/guides");
      const unwrapped = unwrapGuidesPayload(raw);
      if (!unwrapped) {
        throw new Error("Unexpected Developer Hub response format.");
      }
      setPayload(unwrapped);
      setSelectedGuideId((prev) => {
        if (prev && unwrapped.guides.some((g) => g.id === prev)) return prev;
        return unwrapped.guides[0]?.id ?? null;
      });
    } catch (err) {
      const parsed = extractApiError(err, "Unable to load Developer Hub documentation.");
      setErrorState(parsed);
      notify.error(parsed.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGuides();
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, [loadGuides]);

  const handleCopy = useCallback(async (key: string, value: string, successLabel: string) => {
    if (!value) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== "undefined") {
      try {
        const el = document.createElement("textarea");
        el.value = value;
        el.setAttribute("readonly", "");
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        copied = document.execCommand("copy");
        document.body.removeChild(el);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1600);
      notify.success(successLabel);
    } else {
      notify.error("Clipboard access was blocked by the browser.");
    }
  }, []);

  const handleDownloadOpenApi = useCallback(async () => {
    if (downloadingSpec) return;
    setDownloadingSpec(true);
    try {
      const spec = await api<OpenApiDocument>("/api/v1/platform/docs/openapi.json");
      const blob = new Blob([JSON.stringify(spec, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "openapi-v1.json";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      notify.success("Downloaded openapi-v1.json");
    } catch (err) {
      const parsed = extractApiError(err, "Failed to download OpenAPI specification.");
      notify.error(parsed.message);
    } finally {
      setDownloadingSpec(false);
    }
  }, [downloadingSpec]);

  const resolvedBaseUrl = useMemo(() => {
    if (payload?.base_url?.trim()) {
      return payload.base_url.trim().replace(/\/+$/, "");
    }
    const origin = resolveBrandOrigin(brand);
    return origin ? `${origin}/api/v1` : "/api/v1";
  }, [payload?.base_url, brand]);

  const resolvedOpenApiUrl = useMemo(() => {
    const raw = payload?.openapi_url?.trim() || "/api/v1/platform/docs/openapi.json";
    if (/^https?:\/\//i.test(raw)) return raw;
    const origin = resolveBrandOrigin(brand);
    if (!origin) return raw;
    return `${origin}${raw.startsWith("/") ? raw : `/${raw}`}`;
  }, [payload?.openapi_url, brand]);

  const normalizedGuideQuery = guideQuery.trim().toLowerCase();

  const filteredGuides = useMemo(() => {
    const guides = payload?.guides ?? [];
    if (!normalizedGuideQuery) return guides;
    return guides.filter((guide) => guideMatchesQuery(guide, normalizedGuideQuery));
  }, [payload?.guides, normalizedGuideQuery]);

  const groupedGuides = useMemo(() => {
    const categories = payload?.categories ?? [];
    const seenIds = new Set<string>();
    const sections: Array<{ id: string; label: string; guides: DeveloperGuide[] }> = [];

    for (const category of categories) {
      const items = filteredGuides.filter((g) => g.category === category.id);
      if (items.length > 0) {
        items.forEach((g) => seenIds.add(g.id));
        sections.push({ id: category.id, label: category.label, guides: items });
      }
    }

    const uncategorized = filteredGuides.filter((g) => !seenIds.has(g.id));
    if (uncategorized.length > 0) {
      sections.push({ id: "other", label: "OTHER INTEGRATIONS", guides: uncategorized });
    }

    return sections;
  }, [payload?.categories, filteredGuides]);

  const activeGuide = useMemo<DeveloperGuide | null>(() => {
    if (filteredGuides.length === 0) return null;
    if (selectedGuideId) {
      const found = filteredGuides.find((g) => g.id === selectedGuideId);
      if (found) return found;
    }
    return filteredGuides[0] ?? null;
  }, [filteredGuides, selectedGuideId]);

  const activeGuideMatchingStepCount = useMemo(() => {
    if (!activeGuide || !normalizedGuideQuery) return 0;
    return (activeGuide.steps ?? []).filter((step) => stepMatchesQuery(step, normalizedGuideQuery))
      .length;
  }, [activeGuide, normalizedGuideQuery]);

  const activeGuidePrimaryTag = useMemo(() => {
    if (!activeGuide) return undefined;
    return activeGuide.related_groups?.[0]?.tag || activeGuide.steps?.[0]?.tag;
  }, [activeGuide]);

  const filteredApiGroups = useMemo(() => {
    const groups = payload?.api_groups ?? [];
    const q = catalogQuery.trim().toLowerCase();
    return groups.filter((group) => {
      if (catalogMethod !== "ALL" && getMethodCount(group, catalogMethod) === 0) {
        return false;
      }
      if (!q) return true;
      return (
        group.tag.toLowerCase().includes(q) ||
        group.prefix.toLowerCase().includes(q)
      );
    });
  }, [payload?.api_groups, catalogQuery, catalogMethod]);

  const catalogTotalEndpoints = useMemo(
    () => filteredApiGroups.reduce((acc, g) => acc + g.endpoint_count, 0),
    [filteredApiGroups],
  );

  const formattedSuccessEnvelope = useMemo(
    () => formatJsonExample(payload?.conventions?.response_envelope?.success_example),
    [payload?.conventions?.response_envelope?.success_example],
  );

  const formattedErrorEnvelope = useMemo(
    () => formatJsonExample(payload?.conventions?.response_envelope?.error_example),
    [payload?.conventions?.response_envelope?.error_example],
  );

  const brandDisplayName = brand.short_name || brand.app_name;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Developer hub"
        description="Integration guides for every retail app and hardware agent. Open the interactive API Reference in a new tab when you need full request/response schemas and live testing."
        actions={
          <button
            type="button"
            onClick={() => void loadGuides()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        }
      />

      {errorState ? (
        <ErrorStateBanner
          title="Unable to load Developer hub"
          message={errorState.message}
          code={errorState.code}
          requestId={errorState.requestId}
          onRetry={() => void loadGuides()}
          retrying={loading}
        />
      ) : null}

      {/* Top API Reference Hero Card */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-xl bg-accent text-accent-ink shadow-xs">
              <Code2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[16px] font-semibold tracking-tight text-ink">
                  API reference
                </h2>
                <span className="inline-flex items-center rounded-full border border-line bg-bg px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted">
                  OpenAPI 3.1.0
                </span>
              </div>
              <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-muted">
                Live OpenAPI 3.1.0 docs generated directly from registered Laravel routes and
                validation schemas. Opens in a standalone tab so you can keep guides open beside it.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            <Link
              href="/api-reference"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition"
            >
              <span>Open API reference</span>
              <ArrowUpRight className="h-4 w-4" />
            </Link>

            <button
              type="button"
              onClick={() => void handleDownloadOpenApi()}
              disabled={downloadingSpec}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted disabled:opacity-50"
            >
              {downloadingSpec ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>OpenAPI JSON</span>
            </button>

            <button
              type="button"
              onClick={() =>
                void handleCopy("openapi-url", resolvedOpenApiUrl, "OpenAPI spec URL copied")
              }
              title={resolvedOpenApiUrl}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-[12px] font-medium text-muted transition hover:border-accent/35 hover:text-ink"
            >
              {copiedKey === "openapi-url" ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
              <span>{copiedKey === "openapi-url" ? "URL copied" : "Copy URL"}</span>
            </button>
          </div>
        </div>

        {/* Base URL Copy Bar */}
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-line bg-bg/80 p-1.5 pl-3">
          <span className="shrink-0 text-[10.5px] font-semibold uppercase tracking-wider text-faint">
            Base URL
          </span>
          <span className="h-4 w-px shrink-0 bg-line" aria-hidden="true" />
          <input
            type="text"
            readOnly
            aria-label="Platform API base URL"
            data-unstyled-input=""
            value={loading && !payload ? "Loading..." : resolvedBaseUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 truncate bg-transparent font-mono text-xs text-ink outline-none sm:text-[13px]"
          />
          <button
            type="button"
            disabled={loading && !payload}
            onClick={() => void handleCopy("base-url", resolvedBaseUrl, "Base URL copied")}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs transition hover:border-accent/40 hover:bg-surface-muted disabled:opacity-50"
          >
            {copiedKey === "base-url" ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-muted" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>

        {/* 3 Clean Metric Tiles */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-line bg-bg/60 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">
              Applications
            </p>
            <p className="num mt-1 text-2xl font-semibold tracking-tight text-ink">
              {loading && !payload ? "—" : payload?.stats.applications.toLocaleString() ?? "0"}
            </p>
            <p className="mt-0.5 text-xs text-muted">Retail apps & hardware agents</p>
          </div>

          <div className="rounded-xl border border-line bg-bg/60 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">
              API groups
            </p>
            <p className="num mt-1 text-2xl font-semibold tracking-tight text-ink">
              {loading && !payload ? "—" : payload?.stats.api_groups.toLocaleString() ?? "0"}
            </p>
            <p className="mt-0.5 text-xs text-muted">Versioned /api/v1 domain modules</p>
          </div>

          <div className="rounded-xl border border-line bg-bg/60 px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">
              Documented endpoints
            </p>
            <p className="num mt-1 text-2xl font-semibold tracking-tight text-ink">
              {loading && !payload
                ? "—"
                : payload?.stats.documented_endpoints.toLocaleString() ?? "0"}
            </p>
            <p className="mt-0.5 text-xs text-muted">
              {loading && !payload
                ? "Inspecting component schemas..."
                : `${(payload?.stats.named_schemas ?? 0).toLocaleString()} named DTO schemas`}
            </p>
          </div>
        </div>
      </section>

      {/* 3 Clean Top Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div
          role="tablist"
          aria-label="Developer hub sections"
          className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-2xs"
        >
          {(
            [
              {
                id: "guides" as const,
                label: "Integration guides",
                icon: BookOpen,
                count: payload?.guides.length,
              },
              {
                id: "catalog" as const,
                label: "API catalog",
                icon: Layers,
                count: payload?.api_groups.length,
              },
              {
                id: "conventions" as const,
                label: "Conventions",
                icon: ShieldCheck,
                count: undefined,
              },
            ] satisfies Array<{
              id: DeveloperHubTab;
              label: string;
              icon: LucideIcon;
              count?: number;
            }>
          ).map((tab) => {
            const TabIcon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-[13px] font-medium transition ${
                  isActive
                    ? "border-accent/25 bg-accent-soft font-semibold text-accent-strong shadow-2xs"
                    : "border-transparent text-muted hover:bg-surface-muted/70 hover:text-ink"
                }`}
              >
                <TabIcon className={`h-3.5 w-3.5 ${isActive ? "text-accent" : "text-muted"}`} />
                <span>{tab.label}</span>
                {typeof tab.count === "number" ? (
                  <span
                    className={`num inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold ${
                      isActive
                        ? "bg-accent/15 text-accent-strong"
                        : "bg-bg text-muted"
                    }`}
                  >
                    {tab.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <p className="hidden text-xs text-muted md:block">
          Live contract for <span className="font-medium text-ink">{brandDisplayName}</span>
        </p>
      </div>

      {/* Loading Skeleton */}
      {loading && !payload ? (
        <div className="space-y-4">
          <div className="h-11 animate-pulse rounded-xl border border-line bg-surface" />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[270px_minmax(0,1fr)]">
            <div className="h-[420px] animate-pulse rounded-2xl border border-line bg-surface" />
            <div className="space-y-4">
              <div className="h-32 animate-pulse rounded-2xl border border-line bg-surface" />
              <div className="h-72 animate-pulse rounded-2xl border border-line bg-surface" />
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 1: Integration Guides */}
      {payload && activeTab === "guides" ? (
        <div className="space-y-4">
          {/* Full-width Search Bar */}
          <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2 shadow-2xs transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
            <Search className="h-4 w-4 shrink-0 text-faint" />
            <input
              type="text"
              data-unstyled-input=""
              value={guideQuery}
              onChange={(e) => setGuideQuery(e.target.value)}
              placeholder="Search guides, endpoints, or workflows..."
              aria-label="Search integration guides, endpoints, or workflows"
              className="h-7 w-full bg-transparent text-sm text-ink outline-none placeholder:text-faint"
            />
            {normalizedGuideQuery ? (
              <div className="flex shrink-0 items-center gap-2">
                <span className="hidden rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent-strong sm:inline-flex">
                  {filteredGuides.length} {filteredGuides.length === 1 ? "guide" : "guides"}
                </span>
                <button
                  type="button"
                  onClick={() => setGuideQuery("")}
                  aria-label="Clear guide search"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted transition hover:bg-surface-muted hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}
          </div>

          {filteredGuides.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-10 text-center shadow-xs">
              <p className="text-sm font-semibold text-ink">No matching integration guides</p>
              <p className="mt-1 text-xs text-muted">
                No application guide or workflow step matched &ldquo;{guideQuery.trim()}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setGuideQuery("")}
                className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-bg px-3.5 text-xs font-semibold text-ink transition hover:border-accent/40 hover:bg-surface-muted"
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[270px_minmax(0,1fr)]">
              {/* Left Sticky Applications Rail */}
              <aside
                aria-label="Application integration guides"
                className="rounded-2xl border border-line bg-surface p-3 shadow-xs lg:sticky lg:top-6"
              >
                <div className="space-y-4">
                  {groupedGuides.map((section) => (
                    <div key={section.id} className="space-y-1">
                      <h3 className="px-2.5 pt-1 text-[10.5px] font-semibold uppercase tracking-wider text-faint">
                        {section.label}
                      </h3>
                      <div className="space-y-1">
                        {section.guides.map((guide) => {
                          const Icon = resolveGuideIcon(guide.icon);
                          const isSelected = activeGuide?.id === guide.id;
                          const matchedSteps = normalizedGuideQuery
                            ? guide.steps.filter((s) => stepMatchesQuery(s, normalizedGuideQuery))
                                .length
                            : 0;

                          return (
                            <button
                              key={guide.id}
                              type="button"
                              onClick={() => setSelectedGuideId(guide.id)}
                              className={`flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition ${
                                isSelected
                                  ? "border-accent/25 bg-accent-soft text-accent-strong"
                                  : "border-transparent text-ink hover:bg-surface-muted/70"
                              }`}
                            >
                              <span
                                className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${
                                  isSelected
                                    ? "bg-accent/15 text-accent"
                                    : "bg-bg text-muted"
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                                {guide.name}
                              </span>
                              <span
                                className={`num shrink-0 rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold ${
                                  matchedSteps > 0
                                    ? "bg-accent text-accent-ink"
                                    : isSelected
                                      ? "bg-accent/15 text-accent-strong"
                                      : "bg-bg text-faint"
                                }`}
                                title={
                                  matchedSteps > 0
                                    ? `${matchedSteps} matching workflow steps`
                                    : `${guide.steps.length} workflow steps`
                                }
                              >
                                {matchedSteps > 0 ? `${matchedSteps}` : guide.steps.length}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </aside>

              {/* Right Selected Guide Canvas */}
              {activeGuide ? (
                <div className="min-w-0 space-y-5">
                  {/* App Overview Header Card */}
                  <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex min-w-0 items-start gap-3.5">
                        {(() => {
                          const ActiveIcon = resolveGuideIcon(activeGuide.icon);
                          return (
                            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent-soft text-accent">
                              <ActiveIcon className="h-5 w-5" />
                            </div>
                          );
                        })()}
                        <div className="min-w-0">
                          <h2 className="text-[18px] font-semibold tracking-tight text-ink">
                            {activeGuide.name}
                          </h2>
                          <p className="mt-1 text-[13.5px] leading-relaxed text-muted">
                            {activeGuide.short_description}
                          </p>
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 font-mono text-[11.5px] font-medium text-ink">
                              <Lock className="h-3 w-3 text-accent" />
                              <span className="break-all">{activeGuide.auth_header}</span>
                            </span>
                            <span className="inline-flex items-center rounded-full border border-accent/20 bg-accent-soft px-2.5 py-0.5 text-[11.5px] font-semibold text-accent-strong">
                              {activeGuide.steps.length}{" "}
                              {activeGuide.steps.length === 1 ? "step" : "steps"}
                            </span>
                            {activeGuide.auth_scheme ? (
                              <span className="inline-flex items-center rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11.5px] font-medium text-muted">
                                {activeGuide.auth_scheme}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <Link
                        href={buildReferenceTagHref(activeGuidePrimaryTag)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3.5 text-[13px] font-semibold text-accent-strong transition hover:bg-accent/20"
                      >
                        <span>Open API</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </section>

                  {/* Integration Workflow Card */}
                  <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
                      <div>
                        <h3 className="text-[15px] font-semibold text-ink">Integration workflow</h3>
                        <p className="mt-0.5 text-xs text-muted">
                          Execute these endpoints in order to complete the{" "}
                          {activeGuide.name.toLowerCase()} flow.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {normalizedGuideQuery && activeGuideMatchingStepCount > 0 ? (
                          <span className="inline-flex items-center rounded-full border border-accent/30 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent-strong">
                            {activeGuideMatchingStepCount} matching{" "}
                            {activeGuideMatchingStepCount === 1 ? "step" : "steps"}
                          </span>
                        ) : null}
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          <span className="num">
                            {activeGuide.steps.filter((s) => s.verified).length}/
                            {activeGuide.steps.length} verified
                          </span>
                        </span>
                      </div>
                    </div>

                    <ol className="space-y-3">
                      {activeGuide.steps.map((step) => {
                        const isMatched =
                          normalizedGuideQuery.length > 0 &&
                          stepMatchesQuery(step, normalizedGuideQuery);
                        const stepUrl = resolveFullUrl(resolvedBaseUrl, step.path, step.full_url);
                        const stepCopyId = `step-${activeGuide.id}-${step.step}-${step.method}-${step.path}`;
                        const isCopied = copiedKey === stepCopyId;

                        return (
                          <li
                            key={`${step.step}-${step.method}-${step.path}`}
                            className={`rounded-xl border p-4 transition ${
                              isMatched
                                ? "border-accent/50 bg-accent-soft/35 ring-1 ring-accent/20"
                                : "border-line bg-bg/45"
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <span className="num flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-ink shadow-2xs">
                                {step.step}
                              </span>

                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h4 className="text-[14px] font-semibold text-ink">
                                      {step.title}
                                    </h4>
                                    {step.verified ? (
                                      <span
                                        title="Route verified against live OpenAPI specification"
                                        className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                      >
                                        <CheckCircle2 className="h-3 w-3" />
                                        Live
                                      </span>
                                    ) : null}
                                    {isMatched ? (
                                      <span className="inline-flex items-center rounded-full bg-accent px-2 py-0.5 text-[10.5px] font-semibold text-accent-ink">
                                        Match
                                      </span>
                                    ) : null}
                                  </div>

                                  {step.tag ? (
                                    <Link
                                      href={buildReferenceTagHref(step.tag)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted transition hover:border-accent/40 hover:text-ink"
                                    >
                                      <span>{step.tag}</span>
                                    </Link>
                                  ) : null}
                                </div>

                                <p className="mt-1 text-[13px] leading-relaxed text-muted">
                                  {step.description}
                                </p>

                                {/* Request URL Bar */}
                                <div className="mt-3 flex flex-col gap-2 rounded-xl border border-line bg-surface p-2 sm:flex-row sm:items-center">
                                  <div className="flex min-w-0 flex-1 items-center gap-2">
                                    <span
                                      className={`inline-flex w-16 shrink-0 items-center justify-center rounded-lg border px-2 py-0.5 font-mono text-[11px] font-semibold ${methodBadgeClasses(
                                        step.method,
                                      )}`}
                                    >
                                      {step.method.toUpperCase()}
                                    </span>
                                    <code
                                      title={stepUrl}
                                      className="min-w-0 flex-1 truncate font-mono text-xs text-ink"
                                    >
                                      {stepUrl}
                                    </code>
                                  </div>

                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopy(
                                          stepCopyId,
                                          stepUrl,
                                          `Copied ${step.method.toUpperCase()} endpoint URL`,
                                        )
                                      }
                                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-[11.5px] font-medium text-ink transition hover:border-accent/40 hover:bg-surface-muted"
                                    >
                                      {isCopied ? (
                                        <>
                                          <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                          <span>Copied</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="h-3 w-3 text-muted" />
                                          <span>Copy</span>
                                        </>
                                      )}
                                    </button>

                                    <Link
                                      href={buildReferenceOpHref(step.method, step.path)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft px-2.5 text-[11.5px] font-semibold text-accent-strong transition hover:bg-accent/20"
                                    >
                                      <span>Try in Reference</span>
                                      <ArrowUpRight className="h-3 w-3" />
                                    </Link>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ol>

                    {/* Bottom CTA Bar */}
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                      <p className="text-xs text-muted">
                        Inspect complete request body schemas, validation rules, and live response
                        envelopes in the interactive reference.
                      </p>
                      <Link
                        href={buildReferenceTagHref(activeGuidePrimaryTag)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition"
                      >
                        <span>Open API reference</span>
                        <ArrowUpRight className="h-4 w-4" />
                      </Link>
                    </div>
                  </section>

                  {/* Related API Groups Card */}
                  {(activeGuide.related_groups ?? []).length > 0 ? (
                    <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
                      <div className="mb-3.5 flex items-center justify-between gap-2">
                        <h3 className="text-[15px] font-semibold text-ink">Related API groups</h3>
                        <span className="num rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                          {(activeGuide.related_groups ?? []).length}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {(activeGuide.related_groups ?? []).map((group) => (
                          <div
                            key={`${group.tag}-${group.prefix}`}
                            className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-bg/50 p-3.5 transition hover:border-accent/35"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-[13.5px] font-semibold text-ink">
                                  {group.tag}
                                </span>
                                <span className="num shrink-0 rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                                  {group.endpoint_count}{" "}
                                  {group.endpoint_count === 1 ? "endpoint" : "endpoints"}
                                </span>
                              </div>
                              <p className="mt-1 break-all font-mono text-xs text-muted">
                                {group.prefix}
                              </p>
                            </div>

                            <div className="flex items-center justify-end">
                              <Link
                                href={buildReferenceTagHref(group.tag)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-semibold text-accent-strong transition hover:underline"
                              >
                                <span>Open in reference</span>
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </Link>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {/* Authentication & Required Headers Card */}
                  <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
                    <div className="mb-3.5 flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-accent" />
                      <h3 className="text-[15px] font-semibold text-ink">
                        Authentication & required headers
                      </h3>
                    </div>

                    <div className="rounded-xl border border-line bg-bg/55 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-ink">
                          {activeGuide.auth_scheme}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopy(
                              `auth-header-${activeGuide.id}`,
                              activeGuide.auth_header,
                              "Auth header template copied",
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 font-mono text-xs font-medium text-accent-strong transition hover:bg-accent/20"
                        >
                          <span className="break-all">{activeGuide.auth_header}</span>
                          {copiedKey === `auth-header-${activeGuide.id}` ? (
                            <Check className="h-3 w-3 shrink-0" />
                          ) : (
                            <Copy className="h-3 w-3 shrink-0" />
                          )}
                        </button>
                      </div>
                      {activeGuide.auth_notes ? (
                        <p className="mt-2 text-xs leading-relaxed text-muted">
                          {activeGuide.auth_notes}
                        </p>
                      ) : null}
                    </div>

                    {(activeGuide.required_headers ?? []).length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-line">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-line bg-bg/70 text-[11px] uppercase tracking-wider text-faint">
                            <tr>
                              <th className="px-3.5 py-2.5 font-semibold">Header</th>
                              <th className="px-3.5 py-2.5 font-semibold">Required</th>
                              <th className="px-3.5 py-2.5 font-semibold">Example</th>
                              <th className="px-3.5 py-2.5 font-semibold">Description</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line bg-surface">
                            {(activeGuide.required_headers ?? []).map((header) => {
                              const headerCopyId = `hdr-${activeGuide.id}-${header.name}`;
                              return (
                                <tr key={header.name} className="align-top">
                                  <td className="whitespace-nowrap px-3.5 py-2.5 font-mono font-semibold text-ink">
                                    {header.name}
                                  </td>
                                  <td className="whitespace-nowrap px-3.5 py-2.5">
                                    {header.required ? (
                                      <span className="inline-flex rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent-strong">
                                        Required
                                      </span>
                                    ) : (
                                      <span className="inline-flex rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted">
                                        Optional
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3.5 py-2.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopy(
                                          headerCopyId,
                                          `${header.name}: ${header.example}`,
                                          `Copied ${header.name} header`,
                                        )
                                      }
                                      title="Copy header example"
                                      className="inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-line bg-bg px-2 py-1 font-mono text-[11px] text-ink transition hover:border-accent/40 hover:bg-surface-muted"
                                    >
                                      <span className="truncate">{header.example}</span>
                                      {copiedKey === headerCopyId ? (
                                        <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                      ) : (
                                        <Copy className="h-3 w-3 shrink-0 text-muted" />
                                      )}
                                    </button>
                                  </td>
                                  <td className="px-3.5 py-2.5 leading-relaxed text-muted">
                                    {header.description}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </section>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 2: API Catalog */}
      {payload && activeTab === "catalog" ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-bg/70 px-3 py-1.5 transition focus-within:border-accent focus-within:bg-surface focus-within:ring-2 focus-within:ring-accent/15">
              <Search className="h-4 w-4 shrink-0 text-faint" />
              <input
                type="text"
                data-unstyled-input=""
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
                placeholder="Filter API groups by tag or route prefix..."
                aria-label="Filter API groups by tag or route prefix"
                className="h-7 w-full bg-transparent text-sm text-ink outline-none placeholder:text-faint"
              />
              {catalogQuery ? (
                <button
                  type="button"
                  onClick={() => setCatalogQuery("")}
                  aria-label="Clear catalog search"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-surface-muted hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-bg p-1">
              {HTTP_METHOD_FILTERS.map((method) => {
                const active = catalogMethod === method;
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setCatalogMethod(method)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? "bg-accent text-accent-ink shadow-2xs"
                        : "text-muted hover:bg-surface hover:text-ink"
                    }`}
                  >
                    {method}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
            <span>
              Showing{" "}
              <strong className="num font-semibold text-ink">
                {filteredApiGroups.length.toLocaleString()}
              </strong>{" "}
              of{" "}
              <strong className="num font-semibold text-ink">
                {payload.api_groups.length.toLocaleString()}
              </strong>{" "}
              API groups ·{" "}
              <strong className="num font-semibold text-ink">
                {catalogTotalEndpoints.toLocaleString()}
              </strong>{" "}
              endpoints
            </span>
            {catalogQuery || catalogMethod !== "ALL" ? (
              <button
                type="button"
                onClick={() => {
                  setCatalogQuery("");
                  setCatalogMethod("ALL");
                }}
                className="font-semibold text-accent-strong hover:underline"
              >
                Reset filters
              </button>
            ) : null}
          </div>

          {filteredApiGroups.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-10 text-center shadow-xs">
              <p className="text-sm font-semibold text-ink">No matching API groups</p>
              <p className="mt-1 text-xs text-muted">
                Try clearing your search query or switching the HTTP method filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setCatalogQuery("");
                  setCatalogMethod("ALL");
                }}
                className="mt-4 inline-flex h-8 items-center rounded-xl border border-line bg-bg px-3.5 text-xs font-semibold text-ink hover:border-accent/40"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredApiGroups.map((group) => {
                const prefixCopyKey = `catalog-prefix-${group.tag}`;
                return (
                  <article
                    key={group.tag}
                    className="flex flex-col justify-between gap-4 rounded-2xl border border-line bg-surface p-4 shadow-xs transition hover:border-accent/40"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="truncate text-[15px] font-semibold text-ink">
                            {group.tag}
                          </h3>
                          <p className="mt-0.5 break-all font-mono text-xs text-muted">
                            {group.prefix}
                          </p>
                        </div>
                        <span className="num shrink-0 rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent-strong">
                          {group.endpoint_count}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <Globe className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span className="num font-medium text-ink">{group.public_count}</span>{" "}
                          public
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                          <span className="num font-medium text-ink">{group.protected_count}</span>{" "}
                          protected
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {ORDERED_HTTP_METHODS.map((method) => {
                          const count = getMethodCount(group, method);
                          if (count <= 0) return null;
                          const isFilteredMethod = catalogMethod === method;
                          return (
                            <span
                              key={method}
                              className={`num inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-semibold ${methodBadgeClasses(
                                method,
                              )} ${isFilteredMethod ? "ring-1 ring-accent" : ""}`}
                            >
                              <span>{method}</span>
                              <span className="opacity-80">{count}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(prefixCopyKey, group.prefix, `Copied ${group.prefix}`)
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-muted transition hover:text-ink"
                      >
                        {copiedKey === prefixCopyKey ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>Copied prefix</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy prefix</span>
                          </>
                        )}
                      </button>

                      <Link
                        href={buildReferenceTagHref(group.tag)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent-strong transition hover:bg-accent/20"
                      >
                        <span>Open in reference</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 3: Conventions */}
      {payload && activeTab === "conventions" ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Authentication Schemes */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
            <div className="mb-4 flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-accent" />
              <h3 className="text-[15px] font-semibold text-ink">Authentication schemes</h3>
            </div>

            <div className="space-y-3">
              {(payload.conventions?.auth_schemes ?? []).map((scheme) => {
                const key = `conv-auth-${scheme.name}`;
                return (
                  <div
                    key={scheme.name}
                    className="rounded-xl border border-line bg-bg/50 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13.5px] font-semibold text-ink">{scheme.name}</span>
                      <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
                        {scheme.audience}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(key, scheme.header, `Copied ${scheme.name} header`)
                      }
                      className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 font-mono text-xs font-medium text-accent-strong transition hover:bg-accent/20"
                    >
                      <span className="truncate">{scheme.header}</span>
                      {copiedKey === key ? (
                        <Check className="h-3 w-3 shrink-0" />
                      ) : (
                        <Copy className="h-3 w-3 shrink-0" />
                      )}
                    </button>

                    <p className="text-xs leading-relaxed text-muted">{scheme.notes}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Standard Headers */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
            <div className="mb-4 flex items-center gap-2">
              <Terminal className="h-4 w-4 text-accent" />
              <h3 className="text-[15px] font-semibold text-ink">Standard headers</h3>
            </div>

            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-bg/70 text-[11px] uppercase tracking-wider text-faint">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Header</th>
                    <th className="px-3.5 py-2.5 font-semibold">Scope</th>
                    <th className="px-3.5 py-2.5 font-semibold">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line bg-surface">
                  {(payload.conventions?.headers ?? []).map((header) => {
                    const key = `conv-hdr-${header.name}`;
                    return (
                      <tr key={header.name} className="align-top">
                        <td className="whitespace-nowrap px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(key, header.name, `Copied ${header.name}`)
                            }
                            className="inline-flex items-center gap-1.5 font-mono font-semibold text-ink hover:text-accent-strong"
                          >
                            <span>{header.name}</span>
                            {copiedKey === key ? (
                              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3 text-faint" />
                            )}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5">
                          <span className="inline-flex rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted">
                            {header.required}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 leading-relaxed text-muted">
                          {header.description}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Success Response Envelope */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileJson className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-[15px] font-semibold text-ink">Success response envelope</h3>
              </div>
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    "conv-success-json",
                    formattedSuccessEnvelope,
                    "Success JSON envelope copied",
                  )
                }
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-ink transition hover:border-accent/40 hover:bg-surface-muted"
              >
                {copiedKey === "conv-success-json" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-muted" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-72 overflow-auto rounded-xl border border-line bg-bg/80 p-4 font-mono text-xs leading-relaxed text-ink">
              <code>{formattedSuccessEnvelope}</code>
            </pre>
          </section>

          {/* Error Response Envelope */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileJson className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                <h3 className="text-[15px] font-semibold text-ink">Error response envelope</h3>
              </div>
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    "conv-error-json",
                    formattedErrorEnvelope,
                    "Error JSON envelope copied",
                  )
                }
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-ink transition hover:border-accent/40 hover:bg-surface-muted"
              >
                {copiedKey === "conv-error-json" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-muted" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-72 overflow-auto rounded-xl border border-line bg-bg/80 p-4 font-mono text-xs leading-relaxed text-ink">
              <code>{formattedErrorEnvelope}</code>
            </pre>
          </section>

          {/* Rate Limits */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
            <div className="mb-4 flex items-center gap-2">
              <Gauge className="h-4 w-4 text-accent" />
              <h3 className="text-[15px] font-semibold text-ink">Rate limits</h3>
            </div>

            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-bg/70 text-[11px] uppercase tracking-wider text-faint">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">Scope</th>
                    <th className="px-3.5 py-2.5 text-right font-semibold">Limit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line bg-surface">
                  {(payload.conventions?.rate_limits ?? []).map((rl) => (
                    <tr key={rl.scope}>
                      <td className="px-3.5 py-2.5 font-medium text-ink">{rl.scope}</td>
                      <td className="px-3.5 py-2.5 text-right">
                        <span className="num inline-flex rounded-lg border border-line bg-bg px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
                          {rl.limit}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Webhook HMAC Verification */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
            <div className="mb-4 flex items-center gap-2">
              <Webhook className="h-4 w-4 text-accent" />
              <h3 className="text-[15px] font-semibold text-ink">Webhook HMAC verification</h3>
            </div>

            {payload.conventions?.webhooks ? (
              <div className="space-y-3 rounded-xl border border-line bg-bg/50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted">Signature header</span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        "conv-webhook-header",
                        payload.conventions.webhooks.signature_header,
                        "Webhook signature header copied",
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 font-mono text-xs font-semibold text-accent-strong transition hover:bg-accent/20"
                  >
                    <span>{payload.conventions.webhooks.signature_header}</span>
                    {copiedKey === "conv-webhook-header" ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                  <span className="text-xs font-medium text-muted">Signing algorithm</span>
                  <span className="rounded-lg border border-line bg-surface px-2.5 py-1 font-mono text-xs font-semibold text-ink">
                    {payload.conventions.webhooks.algorithm}
                  </span>
                </div>

                {payload.conventions.webhooks.notes ? (
                  <p className="border-t border-line pt-3 text-xs leading-relaxed text-muted">
                    {payload.conventions.webhooks.notes}
                  </p>
                ) : null}

                {(payload.conventions.webhooks.verification_steps ?? []).length > 0 ? (
                  <ol className="space-y-1.5 border-t border-line pt-3 text-xs text-muted list-decimal pl-4">
                    {(payload.conventions.webhooks.verification_steps ?? []).map((stepText, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {stepText}
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>
            ) : null}
          </section>

          {/* Pagination & Delta Sync */}
          {(() => {
            const rawSync = payload.conventions?.pagination_and_sync;
            const syncItems = Array.isArray(rawSync)
              ? rawSync
              : Array.isArray(rawSync?.params)
                ? rawSync.params
                : rawSync
                  ? [
                      ...(rawSync.page_param
                        ? [{ param: rawSync.page_param, description: "Page index query parameter for paginated endpoints." }]
                        : []),
                      ...(rawSync.per_page_param
                        ? [{ param: rawSync.per_page_param, description: "Page size limit for collection endpoints." }]
                        : []),
                      ...(rawSync.updated_since_param
                        ? [{ param: rawSync.updated_since_param, description: "Incremental delta-sync timestamp filter." }]
                        : []),
                      ...(rawSync.delta_sync_endpoint
                        ? [{ param: rawSync.delta_sync_endpoint, description: "Store catalog incremental delta-sync endpoint." }]
                        : []),
                    ]
                  : [];
            const syncNotes = !Array.isArray(rawSync) ? rawSync?.notes : undefined;
            if (syncItems.length === 0) return null;
            return (
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs lg:col-span-2">
                <div className="mb-4 flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-accent" />
                  <h3 className="text-[15px] font-semibold text-ink">Pagination &amp; delta sync</h3>
                </div>

                {syncNotes ? (
                  <p className="mb-3.5 text-xs leading-relaxed text-muted">{syncNotes}</p>
                ) : null}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {syncItems.map((item) => {
                    const key = `conv-sync-${item.param}`;
                    return (
                      <div
                        key={item.param}
                        className="flex flex-col gap-1.5 rounded-xl border border-line bg-bg/50 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <code className="rounded-md border border-accent/25 bg-accent-soft px-2 py-0.5 font-mono text-xs font-semibold text-accent-strong">
                            {item.param}
                          </code>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(key, item.param, `Copied ${item.param}`)
                            }
                            aria-label={`Copy ${item.param}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted transition hover:bg-surface hover:text-ink"
                          >
                            {copiedKey === key ? (
                              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                        <p className="text-xs leading-relaxed text-muted">{item.description}</p>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })()}
        </div>
      ) : null}
    </div>
  );
}
