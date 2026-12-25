"use client";

import { useBrandConfig } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Box,
  Braces,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Fingerprint,
  Gauge,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Store,
  Sun,
  Unlock,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { resolveConsolePath } from "../lib/api";
import { CodePlayground, OverviewPlayground } from "./code-playground";
import {
  generateUuidV4,
  methodMicroBadgeClasses,
  methodSolidBadgeClasses,
  normalizeSchemaTypes,
  parseOpenApiSpec,
  resolveStatusTone,
  shortMethodLabel,
  type OpenApiSpec,
  type ParsedOpenApiSpec,
  type QuickFilterKind,
  type ResolvedParameter,
  type ServerPreset,
  type StudioAuthState,
  type StudioOperation,
} from "./reference-types";
import { InlineCodeText, SchemaExplorer } from "./schema-explorer";

const QUICK_FILTERS: Array<{ id: QuickFilterKind; label: string }> = [
  { id: "all", label: "All" },
  { id: "public", label: "Public" },
  { id: "protected", label: "Protected" },
  { id: "idempotent", label: "Idempotent" },
];

const FEATURED_MODULE_NAMES = [
  "Authentication",
  "Stores & Warehouses",
  "Public & Storefront",
  "Kiosk App",
  "Catalog",
  "Orders",
  "Customers",
  "Delivery & Drivers",
  "Reports & Analytics",
  "Purchases & Procurement",
  "Suppliers",
  "Super Admin (Tenants)",
];

function scoreOperationMatch(op: StudioOperation, rawQuery: string): number {
  const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 1;

  for (const tok of tokens) {
    if (!op.searchText.includes(tok)) return 0;
  }

  const joined = tokens.join(" ");
  let score = 10;
  const pathLower = op.path.toLowerCase();
  const summaryLower = op.summary.toLowerCase();
  const tagLower = op.tag.toLowerCase();

  if (op.id.toLowerCase() === joined) score += 100;
  if (pathLower === joined) score += 80;
  if (pathLower.includes(joined)) score += 45;
  if (summaryLower.includes(joined)) score += 35;
  if (tagLower.includes(joined)) score += 20;
  if (tokens.includes(op.method.toLowerCase())) score += 25;
  return score;
}

function HighlightedPath({ path }: { path: string }) {
  const parts = useMemo(() => path.split(/(\{[^}]+\})/g), [path]);
  return (
    <span className="font-mono break-all">
      {parts.map((part, idx) => {
        if (part.startsWith("{") && part.endsWith("}")) {
          return (
            <span
              key={idx}
              className="mx-0.5 inline-block rounded-md border border-orange-500/25 bg-orange-500/12 px-1.5 py-0.5 font-semibold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300"
            >
              {part}
            </span>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </span>
  );
}

function ParameterGroupTable({
  title,
  params,
}: {
  title: string;
  params: ResolvedParameter[];
}) {
  if (params.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
          {title}
        </h3>
        <span className="rounded-full border border-line bg-bg px-2 py-0.5 font-mono text-[10.5px] font-medium text-faint">
          {params.length}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-bg/60 text-[11px] uppercase tracking-wider text-faint">
            <tr>
              <th className="px-3.5 py-2.5 font-semibold">Parameter</th>
              <th className="px-3.5 py-2.5 font-semibold">Type</th>
              <th className="px-3.5 py-2.5 font-semibold">Description</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {params.map((param) => {
              const { primaryType, nullable } = normalizeSchemaTypes(param.schema);
              return (
                <tr key={`${param.in}:${param.name}`} className="align-top">
                  <td className="px-3.5 py-3 whitespace-nowrap">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <code className="font-mono text-[12.5px] font-semibold text-ink">
                        {param.name}
                      </code>
                      {param.required ? (
                        <span className="rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                          required
                        </span>
                      ) : (
                        <span className="text-[10.5px] text-faint">optional</span>
                      )}
                    </div>
                  </td>
                  <td className="px-3.5 py-3 whitespace-nowrap">
                    <div className="flex items-center gap-1.5 font-mono text-[11.5px] text-muted">
                      <span className="rounded border border-line bg-bg px-1.5 py-0.5 text-ink">
                        {primaryType}
                      </span>
                      {param.schema.format ? (
                        <span className="text-[11px] text-faint">
                          {param.schema.format}
                        </span>
                      ) : null}
                      {nullable ? (
                        <span className="text-[10.5px] text-faint">nullable</span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3.5 py-3 text-[12.5px] leading-relaxed text-muted">
                    {param.description ? (
                      <InlineCodeText text={param.description} />
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function StandaloneApiReferenceStudioPage() {
  const brand = useBrandConfig();

  // Spec loading & auth wall states
  const [parsed, setParsed] = useState<ParsedOpenApiSpec | null>(null);
  const [loading, setLoading] = useState(true);
  const [authBlocked, setAuthBlocked] = useState<401 | 403 | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Navigation & selection states
  const [selectedOpId, setSelectedOpId] = useState<string | null>(null);
  const [expandedTags, setExpandedTags] = useState<Set<string>>(() => new Set());
  const [quickFilter, setQuickFilter] = useState<QuickFilterKind>("all");
  const [railQuery, setRailQuery] = useState("");
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [selectedResponseStatus, setSelectedResponseStatus] = useState("200");
  const [previewDtoName, setPreviewDtoName] = useState<string | null>(null);

  // Topbar states
  const [isDark, setIsDark] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [cmdIndex, setCmdIndex] = useState(0);
  const [serverPopoverOpen, setServerPopoverOpen] = useState(false);
  const [authPopoverOpen, setAuthPopoverOpen] = useState(false);
  const [showBearerToken, setShowBearerToken] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Server selector state
  const defaultOrigin = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.NEXT_PUBLIC_BRAND_DOMAIN
      ? `https://${process.env.NEXT_PUBLIC_BRAND_DOMAIN.replace(/^https?:\/\//i, "").replace(/\/+$/, "")}`
      : "https://retail.sirixo.com")
  ).replace(/\/+$/, "");
  const [serverPreset, setServerPreset] = useState<ServerPreset>("current");
  const [currentOrigin, setCurrentOrigin] = useState(defaultOrigin);
  const [isLocalRuntime, setIsLocalRuntime] = useState(false);
  const [customServerUrl, setCustomServerUrl] = useState(defaultOrigin);

  // Ephemeral in-memory auth state ONLY (never persisted to localStorage)
  const [auth, setAuth] = useState<StudioAuthState>({
    bearerToken: "",
    storeId: "",
    idempotencyKey: "",
    autoIdempotency: true,
  });

  const cmdInputRef = useRef<HTMLInputElement | null>(null);
  const cmdListRef = useRef<HTMLDivElement | null>(null);
  const centerScrollRef = useRef<HTMLDivElement | null>(null);
  const serverPopoverRef = useRef<HTMLDivElement | null>(null);
  const authPopoverRef = useRef<HTMLDivElement | null>(null);

  // Sync theme state & current browser origin on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    setCurrentOrigin(window.location.origin);
    const host = window.location.hostname;
    setIsLocalRuntime(host === "localhost" || host === "127.0.0.1");
    const root = document.documentElement;
    setIsDark(root.classList.contains("dark") || root.dataset.theme === "dark");
  }, []);

  const toggleTheme = useCallback(() => {
    if (typeof document === "undefined") return;
    const nextDark = !isDark;
    const nextVal = nextDark ? "dark" : "light";
    document.documentElement.dataset.theme = nextVal;
    document.documentElement.classList.toggle("dark", nextDark);
    try {
      window.localStorage.setItem("selfx-admin-theme", nextVal);
    } catch {
      // Storage unavailable
    }
    setIsDark(nextDark);
  }, [isDark]);

  // Fetch live OpenAPI 3.1.0 spec (Super Admin authenticated)
  const loadSpec = useCallback(async () => {
    setLoading(true);
    setAuthBlocked(null);
    setLoadError(null);
    try {
      const res = await fetch("/api/v1/platform/docs/openapi.json", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });

      if (res.status === 401 || res.status === 403) {
        setAuthBlocked(res.status);
        setParsed(null);
        return;
      }

      if (!res.ok) {
        let message = `Unable to load OpenAPI specification (HTTP ${res.status}).`;
        try {
          const errJson = (await res.json()) as {
            error?: { message?: string };
            message?: string;
          };
          const extracted = errJson?.error?.message || errJson?.message;
          if (extracted && !extracted.trim().startsWith("<")) {
            message = extracted;
          }
        } catch {
          // ignore non-json error body
        }
        setLoadError(message);
        return;
      }

      const rawSpec = (await res.json()) as OpenApiSpec;
      const built = parseOpenApiSpec(rawSpec);
      setParsed(built);

      // Apply URL deep link (?op=METHOD:/api/v1/... or ?operationId=... or ?tag=...)
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const opParam = params.get("op")?.trim() || "";
        const opIdParam = params.get("operationId")?.trim() || "";
        const tagParam = params.get("tag")?.trim() || "";

        let matched: StudioOperation | undefined;

        if (opParam) {
          matched = built.byId.get(opParam);
          if (!matched) {
            const colonIdx = opParam.indexOf(":");
            if (colonIdx > 0) {
              const normalizedKey = `${opParam.slice(0, colonIdx).toUpperCase()}:${opParam.slice(colonIdx + 1)}`;
              matched = built.byId.get(normalizedKey);
            }
          }
        }
        if (!matched && opIdParam) {
          matched = built.byOperationId.get(opIdParam);
        }

        if (matched) {
          setSelectedOpId(matched.id);
          setExpandedTags(new Set([matched.tag]));
          setSelectedResponseStatus(matched.responses[0]?.status ?? "200");
        } else if (tagParam) {
          const matchedTag = built.tagGroups.find(
            (g) => g.name.toLowerCase() === tagParam.toLowerCase(),
          );
          if (matchedTag) {
            setExpandedTags(new Set([matchedTag.name]));
            if (matchedTag.operations[0]) {
              setSelectedOpId(matchedTag.operations[0].id);
              setSelectedResponseStatus(
                matchedTag.operations[0].responses[0]?.status ?? "200",
              );
            }
          }
        } else {
          // Open first couple of high-signal tags by default on Overview
          const defaultExpanded = new Set<string>();
          for (const g of built.tagGroups.slice(0, 2)) {
            defaultExpanded.add(g.name);
          }
          setExpandedTags(defaultExpanded);
        }
      }
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : "Network error while fetching live OpenAPI specification.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSpec();
  }, [loadSpec]);

  const activeOperation = useMemo<StudioOperation | null>(() => {
    if (!parsed || !selectedOpId) return null;
    return parsed.byId.get(selectedOpId) ?? null;
  }, [parsed, selectedOpId]);

  const activeBaseUrl = useMemo(() => {
    if (serverPreset === "localhost" && isLocalRuntime) return "http://localhost:8000";
    if (serverPreset === "custom") {
      return customServerUrl.trim().replace(/\/+$/, "") || currentOrigin;
    }
    return currentOrigin;
  }, [serverPreset, isLocalRuntime, customServerUrl, currentOrigin]);

  // Select operation & sync URL with replaceState
  const selectOperation = useCallback(
    (op: StudioOperation | null, opts?: { focusTag?: string }) => {
      setSelectedOpId(op ? op.id : null);
      setMobileRailOpen(false);
      if (op) {
        setSelectedResponseStatus(op.responses[0]?.status ?? "200");
        setExpandedTags((prev) => {
          if (prev.has(op.tag)) return prev;
          const next = new Set(prev);
          next.add(op.tag);
          return next;
        });
      }
      if (centerScrollRef.current) {
        centerScrollRef.current.scrollTop = 0;
      }

      if (typeof window !== "undefined") {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete("operationId");
        if (op) {
          nextUrl.searchParams.set("op", op.id);
          nextUrl.searchParams.set("tag", op.tag);
        } else {
          nextUrl.searchParams.delete("op");
          if (opts?.focusTag) nextUrl.searchParams.set("tag", opts.focusTag);
          else nextUrl.searchParams.delete("tag");
        }
        window.history.replaceState(null, "", `${nextUrl.pathname}${nextUrl.search}`);
      }
    },
    [],
  );

  // Sync browser tab title
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (activeOperation) {
      document.title = `${activeOperation.summary} · ${brand.short_name} API`;
    } else {
      document.title = `${brand.short_name} API Reference Studio`;
    }
  }, [activeOperation, brand.short_name]);

  // Global keyboard shortcuts (Cmd/Ctrl+K, /, Escape)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
        setServerPopoverOpen(false);
        setAuthPopoverOpen(false);
        return;
      }
      if (e.key === "Escape") {
        setCmdOpen(false);
        setServerPopoverOpen(false);
        setAuthPopoverOpen(false);
        setMobileRailOpen(false);
        return;
      }
      if (
        e.key === "/" &&
        !cmdOpen &&
        !(
          document.activeElement instanceof HTMLInputElement ||
          document.activeElement instanceof HTMLTextAreaElement ||
          document.activeElement instanceof HTMLSelectElement
        )
      ) {
        e.preventDefault();
        setCmdOpen(true);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cmdOpen]);

  // Close topbar popovers on outside click
  useEffect(() => {
    function handlePointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (
        serverPopoverOpen &&
        serverPopoverRef.current &&
        !serverPopoverRef.current.contains(target)
      ) {
        setServerPopoverOpen(false);
      }
      if (
        authPopoverOpen &&
        authPopoverRef.current &&
        !authPopoverRef.current.contains(target)
      ) {
        setAuthPopoverOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [serverPopoverOpen, authPopoverOpen]);

  // Focus command palette input when opened
  useEffect(() => {
    if (cmdOpen) {
      setCmdIndex(0);
      window.setTimeout(() => cmdInputRef.current?.focus(), 10);
    } else {
      setCmdQuery("");
    }
  }, [cmdOpen]);

  // Filtered tag groups for the left rail
  const filteredTagGroups = useMemo(() => {
    if (!parsed) return [];
    const q = railQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

    return parsed.tagGroups
      .map((group) => {
        const ops = group.operations.filter((op) => {
          if (quickFilter === "public" && !op.isPublic) return false;
          if (quickFilter === "protected" && op.isPublic) return false;
          if (quickFilter === "idempotent" && !op.isIdempotent) return false;
          if (tokens.length === 0) return true;
          return tokens.every((t) => op.searchText.includes(t));
        });
        return { ...group, operations: ops };
      })
      .filter((g) => g.operations.length > 0);
  }, [parsed, quickFilter, railQuery]);

  // Command palette scored matches
  const commandResults = useMemo(() => {
    if (!parsed) return [];
    const q = cmdQuery.trim();
    if (!q) {
      return parsed.operations.slice(0, 35);
    }
    return parsed.operations
      .map((op) => ({ op, score: scoreOperationMatch(op, q) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.op.path.localeCompare(b.op.path))
      .slice(0, 45)
      .map((entry) => entry.op);
  }, [parsed, cmdQuery]);

  useEffect(() => {
    setCmdIndex(0);
  }, [cmdQuery]);

  // Scroll active command palette row into view
  useEffect(() => {
    if (!cmdOpen || !cmdListRef.current) return;
    const item = cmdListRef.current.querySelector<HTMLElement>(
      `[data-cmd-idx="${cmdIndex}"]`,
    );
    item?.scrollIntoView({ block: "nearest" });
  }, [cmdIndex, cmdOpen]);

  const handleCmdKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCmdIndex((prev) =>
        commandResults.length === 0 ? 0 : (prev + 1) % commandResults.length,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCmdIndex((prev) =>
        commandResults.length === 0
          ? 0
          : (prev - 1 + commandResults.length) % commandResults.length,
      );
    } else if (e.key === "Enter" && commandResults[cmdIndex]) {
      e.preventDefault();
      selectOperation(commandResults[cmdIndex]);
      setCmdOpen(false);
    }
  };

  // Previous / Next operation stepper within active tag group
  const siblingNav = useMemo(() => {
    if (!parsed || !activeOperation) return { prev: null, next: null };
    const group = parsed.tagGroups.find((g) => g.name === activeOperation.tag);
    if (!group) return { prev: null, next: null };
    const idx = group.operations.findIndex((o) => o.id === activeOperation.id);
    return {
      prev: idx > 0 ? group.operations[idx - 1] ?? null : null,
      next:
        idx >= 0 && idx < group.operations.length - 1
          ? group.operations[idx + 1] ?? null
          : null,
    };
  }, [parsed, activeOperation]);

  // Overview featured modules matched from live spec tags
  const featuredModules = useMemo(() => {
    if (!parsed) return [];
    const byName = new Map(parsed.tagGroups.map((g) => [g.name, g]));
    const picked: typeof parsed.tagGroups = [];
    for (const name of FEATURED_MODULE_NAMES) {
      const found = byName.get(name);
      if (found) picked.push(found);
    }
    if (picked.length < 12) {
      const used = new Set(picked.map((p) => p.name));
      const extras = [...parsed.tagGroups]
        .filter((g) => !used.has(g.name))
        .sort((a, b) => b.operations.length - a.operations.length);
      for (const extra of extras) {
        if (picked.length >= 12) break;
        picked.push(extra);
      }
    }
    return picked;
  }, [parsed]);

  const overviewSampleOp = useMemo(() => {
    if (!parsed) return null;
    return (
      parsed.byId.get("GET:/api/v1/auth/staff/me") ??
      parsed.byId.get("GET:/api/v1/health") ??
      parsed.operations[0] ??
      null
    );
  }, [parsed]);

  const schemaNames = useMemo(
    () => (parsed ? Object.keys(parsed.schemas).sort((a, b) => a.localeCompare(b)) : []),
    [parsed],
  );

  const authActive = Boolean(
    auth.bearerToken.trim() || auth.storeId.trim() || auth.idempotencyKey.trim(),
  );

  const handleCopy = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Clipboard unavailable
    }
  }, []);

  const handleDownloadSpec = useCallback(() => {
    if (!parsed) return;
    const blob = new Blob([JSON.stringify(parsed.raw, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "openapi-v1.json";
    link.click();
    URL.revokeObjectURL(url);
  }, [parsed]);

  const toggleTagAccordion = useCallback((tagName: string) => {
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tagName)) next.delete(tagName);
      else next.add(tagName);
      return next;
    });
  }, []);

  // =========================================================================
  // AUTHENTICATION WALL (401 / 403 — ZERO public leakage of spec!)
  // =========================================================================
  if (authBlocked) {
    const loginHref = resolveConsolePath("/login");
    return (
      <div className="relative flex min-h-screen flex-col bg-bg text-ink">
        <header className="flex h-14 items-center justify-between border-b border-line bg-surface/85 px-5 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-600 text-white shadow-xs">
              <Code2 className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-ink">
              {brand.short_name} API
            </span>
            <span className="rounded-full border border-line bg-bg px-2 py-0.5 font-mono text-[10.5px] font-medium text-muted">
              v1 · OpenAPI 3.1
            </span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle light or dark theme"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>

        <main className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-8 shadow-sm">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-orange-500/25 bg-orange-500/10 text-orange-600 dark:text-orange-400">
              <Lock className="h-5 w-5" />
            </div>

            <div className="mt-5 text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                <Shield className="h-3 w-3" />
                {authBlocked === 403
                  ? "Super Admin Permission Required"
                  : "Super Admin Sign-In Required"}
              </span>
              <h1 className="mt-3 text-xl font-semibold tracking-tight text-ink">
                Interactive API Reference Studio
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                {authBlocked === 403
                  ? `Your signed-in account does not hold platform API documentation permission (settings.view) for ${brand.short_name}.`
                  : `The live ${brand.short_name} OpenAPI 3.1.0 contract is protected behind Super Admin authentication so internal endpoints and DTO schemas are never exposed publicly.`}
              </p>
            </div>

            <div className="mt-6 space-y-2.5">
              <a
                href={loginHref}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-orange-500"
              >
                <KeyRound className="h-4 w-4" />
                Sign in as Super Admin
              </a>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void loadSpec()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-line bg-bg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-surface-2"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry check
                </button>
                <Link
                  href="/docs/api"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-line bg-bg px-3 py-2 text-xs font-semibold text-ink transition hover:bg-surface-2"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Developer Hub
                </Link>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // =========================================================================
  // LOADING SKELETON
  // =========================================================================
  if (loading && !parsed) {
    return (
      <div className="flex h-screen flex-col bg-bg text-ink">
        <div className="flex h-14 items-center justify-between border-b border-line bg-surface px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-600 text-white">
              <Code2 className="h-4 w-4" />
            </div>
            <div className="h-4 w-36 animate-pulse rounded-md bg-surface-2" />
          </div>
          <div className="hidden h-8 w-72 animate-pulse rounded-xl bg-surface-2 md:block" />
          <div className="h-8 w-44 animate-pulse rounded-xl bg-surface-2" />
        </div>
        <div className="flex flex-1 overflow-hidden">
          <div className="hidden w-[284px] shrink-0 border-r border-line bg-surface p-4 lg:block space-y-3">
            <div className="h-8 animate-pulse rounded-lg bg-surface-2" />
            <div className="h-9 animate-pulse rounded-xl bg-surface-2" />
            {Array.from({ length: 10 }).map((_, idx) => (
              <div key={idx} className="h-7 animate-pulse rounded-lg bg-surface-2/80" />
            ))}
          </div>
          <div className="flex-1 p-8 space-y-5">
            <div className="h-5 w-40 animate-pulse rounded-md bg-surface-2" />
            <div className="h-9 w-80 animate-pulse rounded-lg bg-surface-2" />
            <div className="h-14 animate-pulse rounded-2xl bg-surface-2" />
            <div className="grid grid-cols-3 gap-4">
              <div className="h-24 animate-pulse rounded-2xl bg-surface-2" />
              <div className="h-24 animate-pulse rounded-2xl bg-surface-2" />
              <div className="h-24 animate-pulse rounded-2xl bg-surface-2" />
            </div>
          </div>
          <div className="hidden w-[440px] shrink-0 border-l border-slate-800 bg-slate-950 p-4 xl:block space-y-4">
            <div className="h-10 animate-pulse rounded-xl bg-slate-900" />
            <div className="h-64 animate-pulse rounded-2xl bg-slate-900" />
            <div className="h-64 animate-pulse rounded-2xl bg-slate-900" />
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // TRANSIENT ERROR STATE
  // =========================================================================
  if (loadError || !parsed) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-bg p-6 text-ink">
        <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center shadow-sm">
          <AlertTriangle className="mx-auto h-8 w-8 text-rose-500" />
          <h1 className="mt-3 text-base font-semibold text-ink">
            Failed to load live OpenAPI specification
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {loadError || "The API specification response was empty."}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void loadSpec()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-orange-500"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
            <Link
              href="/docs/api"
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-bg px-4 py-2 text-xs font-semibold text-ink transition hover:bg-surface-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Developer Hub
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const activeResponse =
    activeOperation?.responses.find((r) => r.status === selectedResponseStatus) ??
    activeOperation?.responses[0] ??
    null;

  // Reusable Module Rail Body (for desktop left rail + mobile drawer)
  const renderModuleRail = () => (
    <div className="flex h-full flex-col bg-surface">
      {/* Overview Entry + Filter Controls */}
      <div className="border-b border-line p-3 space-y-2.5">
        <button
          type="button"
          onClick={() => selectOperation(null)}
          className={`relative flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
            selectedOpId === null
              ? "bg-orange-500/10 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
              : "text-ink hover:bg-surface-2"
          }`}
        >
          {selectedOpId === null ? (
            <span
              aria-hidden="true"
              className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-orange-600"
            />
          ) : null}
          <span className="inline-flex items-center gap-2">
            <BookOpen className="h-3.5 w-3.5" />
            API Overview
          </span>
          <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[10px] text-muted">
            {parsed.operationCount.toLocaleString()}
          </span>
        </button>

        {/* Compact Quick-Filter Pills */}
        <div className="grid grid-cols-4 gap-1 rounded-xl border border-line bg-bg p-1">
          {QUICK_FILTERS.map((f) => {
            const active = quickFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setQuickFilter(f.id)}
                className={`rounded-lg px-1.5 py-1 text-[10.5px] font-semibold transition ${
                  active
                    ? "bg-orange-600 text-white shadow-2xs"
                    : "text-muted hover:bg-surface hover:text-ink"
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* Inline Quick Filter Box */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            type="text"
            value={railQuery}
            onChange={(e) => setRailQuery(e.target.value)}
            placeholder="Filter tags, paths, ops..."
            aria-label="Filter modules and operations"
            className="w-full rounded-xl border border-line bg-bg py-1.5 pl-8 pr-7 text-xs text-ink placeholder:text-faint focus:border-orange-500 focus:outline-none"
          />
          {railQuery ? (
            <button
              type="button"
              onClick={() => setRailQuery("")}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Scrollable Tag Accordions */}
      <nav
        aria-label="API Modules and Endpoints"
        className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5"
      >
        {filteredTagGroups.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-xs font-semibold text-ink">No matching endpoints</p>
            <p className="mt-1 text-[11px] text-muted">
              Try resetting the filter pills or search text.
            </p>
          </div>
        ) : (
          filteredTagGroups.map((group, groupIdx) => {
            const autoExpanded =
              railQuery.trim().length > 0 && groupIdx < 12;
            const isOpen = autoExpanded || expandedTags.has(group.name);
            const hasActiveChild =
              activeOperation !== null && activeOperation.tag === group.name;

            return (
              <div key={group.name} className="select-none">
                <button
                  type="button"
                  onClick={() => toggleTagAccordion(group.name)}
                  aria-expanded={isOpen}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                    hasActiveChild
                      ? "text-ink font-semibold"
                      : "text-muted hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-faint" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-faint" />
                    )}
                    <span className="truncate text-[12px] font-semibold">
                      {group.name}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-md bg-bg px-1.5 py-0.5 font-mono text-[10px] font-medium text-faint">
                    {group.operations.length}
                  </span>
                </button>

                {isOpen ? (
                  <div className="mt-0.5 mb-1.5 space-y-0.5 pl-2">
                    {group.operations.map((op) => {
                      const active = op.id === selectedOpId;
                      return (
                        <button
                          key={op.id}
                          type="button"
                          onClick={() => selectOperation(op)}
                          title={`${op.method} ${op.path} — ${op.summary}`}
                          className={`group relative flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
                            active
                              ? "bg-orange-500/10 text-ink dark:bg-orange-500/15"
                              : "text-muted hover:bg-surface-2/80 hover:text-ink"
                          }`}
                        >
                          {active ? (
                            <span
                              aria-hidden="true"
                              className="absolute bottom-1 left-0 top-1 w-[3px] rounded-r-full bg-orange-600"
                            />
                          ) : null}

                          <span
                            className={`mt-0.5 w-[38px] shrink-0 rounded border px-1 py-0.5 text-center font-mono text-[9.5px] font-semibold leading-none ${methodMicroBadgeClasses(op.method)}`}
                          >
                            {shortMethodLabel(op.method)}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div
                              className={`truncate text-[12px] leading-snug ${
                                active
                                  ? "font-semibold text-orange-700 dark:text-orange-300"
                                  : "font-medium text-ink/90 group-hover:text-ink"
                              } ${op.deprecated ? "line-through opacity-70" : ""}`}
                            >
                              {op.summary}
                            </div>
                            <div className="truncate font-mono text-[10px] text-faint">
                              {op.path.replace(/^\/api\/v1/, "")}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </nav>
    </div>
  );

  // =========================================================================
  // MAIN 3-PANE STANDALONE STUDIO
  // =========================================================================
  return (
    <div className="flex min-h-screen flex-col bg-bg text-ink lg:h-screen lg:overflow-hidden">
      {/* STICKY COMMAND TOPBAR (56px, backdrop-blur) */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/85 px-3 backdrop-blur-md sm:px-4">
        {/* Left: Brand Mark + Title + Version Pill + Developer Hub Link */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setMobileRailOpen(true)}
            aria-label="Open endpoint navigation"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-bg text-ink transition hover:bg-surface-2 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => selectOperation(null)}
            className="flex min-w-0 items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-600 text-white shadow-xs">
              <Code2 className="h-4 w-4" />
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-sm font-semibold tracking-tight text-ink">
                {brand.short_name} API
              </span>
              <span className="hidden rounded-full border border-orange-500/25 bg-orange-500/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-orange-700 dark:text-orange-300 sm:inline-flex">
                v1 · OpenAPI {parsed.raw.openapi || "3.1"}
              </span>
            </div>
          </button>

          <span
            aria-hidden="true"
            className="hidden h-4 w-px bg-line md:inline-block"
          />

          <Link
            href="/docs/api"
            className="hidden items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted transition hover:bg-surface-2 hover:text-ink md:inline-flex"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Developer Hub
          </Link>
        </div>

        {/* Center: Command Palette Search Trigger */}
        <div className="flex flex-1 justify-center max-w-md">
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-line bg-bg/90 px-3 py-1.5 text-xs text-muted transition hover:border-orange-500/50 hover:text-ink"
          >
            <span className="flex min-w-0 items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 shrink-0 text-faint" />
              <span className="truncate">
                Search {parsed.operationCount.toLocaleString()} endpoints...
              </span>
            </span>
            <span className="hidden shrink-0 items-center gap-1 sm:inline-flex">
              <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-faint">
                ⌘K
              </kbd>
              <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-faint">
                /
              </kbd>
            </span>
          </button>
        </div>

        {/* Right: Server Selector + Authorize Popover + Download JSON + Theme Toggle */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {/* Server / Environment Selector */}
          <div ref={serverPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setServerPopoverOpen((prev) => !prev);
                setAuthPopoverOpen(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-bg px-2.5 py-1.5 text-xs font-medium text-ink transition hover:bg-surface-2"
            >
              <Server className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
              <span className="hidden max-w-[110px] truncate md:inline">
                {serverPreset === "current"
                  ? "Current Host"
                  : serverPreset === "localhost"
                    ? "Localhost :8000"
                    : "Custom URL"}
              </span>
              <ChevronDown className="h-3 w-3 text-faint" />
            </button>

            {serverPopoverOpen ? (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-line bg-surface p-3.5 shadow-xl z-50 space-y-3">
                <div>
                  <div className="text-xs font-semibold text-ink">Target Server</div>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Applies to all SDK examples and Try It Live requests.
                  </p>
                </div>

                <div className="space-y-1.5">
                  {[
                    {
                      id: "current" as const,
                      label: "Current Host",
                      url: currentOrigin,
                    },
                    ...(isLocalRuntime
                      ? [
                          {
                            id: "localhost" as const,
                            label: "Localhost :8000",
                            url: "http://localhost:8000",
                          },
                        ]
                      : []),
                    {
                      id: "custom" as const,
                      label: "Custom URL",
                      url: customServerUrl,
                    },
                  ].map((opt) => {
                    const selected = serverPreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setServerPreset(opt.id)}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                          selected
                            ? "border-orange-500/40 bg-orange-500/10"
                            : "border-line bg-bg/60 hover:bg-surface-2"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ink">
                            {opt.label}
                          </div>
                          <div className="truncate font-mono text-[10.5px] text-muted">
                            {opt.url}
                          </div>
                        </div>
                        {selected ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-orange-600 dark:text-orange-400" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {serverPreset === "custom" ? (
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-muted">
                      Custom Base URL
                    </label>
                    <input
                      type="url"
                      value={customServerUrl}
                      onChange={(e) => setCustomServerUrl(e.target.value)}
                      placeholder={`https://api.${brand.domain}`}
                      className="w-full rounded-xl border border-line bg-bg px-3 py-1.5 font-mono text-xs text-ink focus:border-orange-500 focus:outline-none"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Authorize Popover (Ephemeral In-Memory React State Only!) */}
          <div ref={authPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setAuthPopoverOpen((prev) => !prev);
                setServerPopoverOpen(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                authActive
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-line bg-bg text-ink hover:bg-surface-2"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  authActive ? "bg-emerald-500" : "bg-faint/40"
                }`}
              />
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Authorize</span>
            </button>

            {authPopoverOpen ? (
              <div className="absolute right-0 mt-2 w-[340px] rounded-2xl border border-line bg-surface p-4 shadow-xl z-50 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-ink">
                      Request Credentials &amp; Headers
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted">
                      Stored in memory only — never written to localStorage.
                    </p>
                  </div>
                  {authActive ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Active
                    </span>
                  ) : null}
                </div>

                {/* Bearer Token */}
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">
                    Bearer Token <span className="font-normal text-faint">(Optional)</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showBearerToken ? "text" : "password"}
                      value={auth.bearerToken}
                      onChange={(e) =>
                        setAuth((prev) => ({ ...prev, bearerToken: e.target.value }))
                      }
                      autoComplete="off"
                      placeholder="Sanctum / Portal / Device token..."
                      className="w-full rounded-xl border border-line bg-bg py-2 pl-3 pr-9 font-mono text-xs text-ink placeholder:text-faint focus:border-orange-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBearerToken((p) => !p)}
                      aria-label={showBearerToken ? "Hide token" : "Reveal token"}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
                    >
                      {showBearerToken ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* X-Store-Id */}
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">
                    X-Store-Id <span className="font-normal text-faint">(Branch UUID)</span>
                  </label>
                  <input
                    type="text"
                    value={auth.storeId}
                    onChange={(e) =>
                      setAuth((prev) => ({ ...prev, storeId: e.target.value }))
                    }
                    placeholder="0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09"
                    className="w-full rounded-xl border border-line bg-bg px-3 py-2 font-mono text-xs text-ink placeholder:text-faint focus:border-orange-500 focus:outline-none"
                  />
                </div>

                {/* Idempotency-Key */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-semibold text-muted">
                      Idempotency-Key
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setAuth((prev) => ({
                          ...prev,
                          idempotencyKey: generateUuidV4(),
                        }))
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-600 transition hover:text-orange-500 dark:text-orange-400"
                    >
                      <Fingerprint className="h-3 w-3" />
                      Generate UUID
                    </button>
                  </div>
                  <input
                    type="text"
                    value={auth.idempotencyKey}
                    onChange={(e) =>
                      setAuth((prev) => ({ ...prev, idempotencyKey: e.target.value }))
                    }
                    placeholder="Optional fixed UUIDv4 deduplication key"
                    className="w-full rounded-xl border border-line bg-bg px-3 py-2 font-mono text-xs text-ink placeholder:text-faint focus:border-orange-500 focus:outline-none"
                  />
                  <label className="flex items-center gap-2 pt-0.5 text-[11px] text-muted">
                    <input
                      type="checkbox"
                      checked={auth.autoIdempotency}
                      onChange={(e) =>
                        setAuth((prev) => ({
                          ...prev,
                          autoIdempotency: e.target.checked,
                        }))
                      }
                      className="rounded border-line accent-orange-600"
                    />
                    Auto-attach fresh UUID on idempotent endpoints when blank
                  </label>
                </div>

                <div className="flex items-center justify-between border-t border-line pt-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      setAuth({
                        bearerToken: "",
                        storeId: "",
                        idempotencyKey: "",
                        autoIdempotency: true,
                      })
                    }
                    className="text-xs font-medium text-muted transition hover:text-rose-600 dark:hover:text-rose-400"
                  >
                    Clear credentials
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthPopoverOpen(false)}
                    className="rounded-xl bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-orange-500"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Download JSON */}
          <button
            type="button"
            onClick={handleDownloadSpec}
            title="Download OpenAPI 3.1.0 JSON"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-bg px-2.5 py-1.5 text-xs font-medium text-ink transition hover:bg-surface-2"
          >
            <Download className="h-3.5 w-3.5 text-muted" />
            <span className="hidden xl:inline">JSON</span>
          </button>

          {/* Light / Dark Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            title={isDark ? "Switch to light mode" : "Switch to dark mode"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-line bg-bg text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* 3-PANE STUDIO WORKSPACE */}
      <div className="flex flex-1 flex-col lg:flex-row lg:min-h-0 lg:overflow-hidden">
        {/* LEFT MODULE RAIL (Desktop 284px, independently scrollable) */}
        <aside className="hidden w-[284px] shrink-0 border-r border-line lg:flex lg:flex-col lg:overflow-hidden">
          {renderModuleRail()}
        </aside>

        {/* MOBILE RAIL DRAWER */}
        {mobileRailOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
              onClick={() => setMobileRailOpen(false)}
            />
            <div className="relative z-10 flex h-full w-[304px] max-w-[85vw] flex-col border-r border-line bg-surface shadow-2xl">
              <div className="flex h-14 items-center justify-between border-b border-line px-4">
                <span className="text-sm font-semibold text-ink">
                  {brand.short_name} Endpoints
                </span>
                <button
                  type="button"
                  onClick={() => setMobileRailOpen(false)}
                  aria-label="Close navigation"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-hidden">{renderModuleRail()}</div>
            </div>
          </div>
        ) : null}

        {/* CENTER + RIGHT PANES */}
        <div className="flex flex-1 flex-col xl:flex-row xl:min-h-0 xl:overflow-hidden">
          {/* CENTER SPECIFICATION CANVAS (Independently scrollable) */}
          <main
            ref={centerScrollRef}
            className="flex-1 min-w-0 overflow-y-auto px-5 py-6 sm:px-8 lg:px-10 lg:py-8"
          >
            {activeOperation === null ? (
              /* OVERVIEW WELCOME CANVAS */
              <div className="mx-auto max-w-3xl space-y-8">
                {/* Hero */}
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/25 bg-orange-500/10 px-3 py-1 text-xs font-semibold text-orange-700 dark:text-orange-300">
                    <Layers className="h-3.5 w-3.5" />
                    Live OpenAPI {parsed.raw.openapi || "3.1.0"} · v
                    {parsed.raw.info?.version || "1.0.0"}
                  </div>
                  <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                    {brand.short_name} API Reference Studio
                  </h1>
                  <p className="text-sm leading-relaxed text-muted">
                    {parsed.raw.info?.description ||
                      "Authoritative live API specification generated directly from registered routes, RBAC middleware permissions, request validators, and strongly-typed DTO schemas."}
                  </p>
                </div>

                {/* Live Spec Telemetry Grid */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-line bg-surface p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                      Paths
                    </div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-ink">
                      {parsed.pathCount.toLocaleString()}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      Registered URI templates
                    </div>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                      Operations
                    </div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-orange-600 dark:text-orange-400">
                      {parsed.operationCount.toLocaleString()}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      {parsed.publicCount} public · {parsed.protectedCount} protected
                    </div>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                      DTO Schemas
                    </div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-ink">
                      {parsed.schemaCount.toLocaleString()}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      Typed models &amp; envelopes
                    </div>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-faint">
                      Modules
                    </div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-ink">
                      {parsed.tagGroups.length.toLocaleString()}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      {parsed.idempotentCount} idempotent routes
                    </div>
                  </div>
                </div>

                {/* Base URL & Authentication Reference */}
                <div className="rounded-2xl border border-line bg-surface p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-ink">
                      Base URL &amp; Authentication Matrix
                    </h2>
                    <button
                      type="button"
                      onClick={() => setAuthPopoverOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/25 bg-orange-500/10 px-2.5 py-1 text-xs font-semibold text-orange-700 transition hover:bg-orange-500/15 dark:text-orange-300"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Configure Credentials
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2 font-mono text-xs">
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                        BASE
                      </span>
                      <span className="truncate text-ink">{activeBaseUrl}/api/v1</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy("base-url", `${activeBaseUrl}/api/v1`)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-muted transition hover:text-ink"
                    >
                      {copiedId === "base-url" ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-line bg-bg/60 p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <KeyRound className="h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
                        Bearer Token (Mobile &amp; Agents)
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        Send{" "}
                        <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px] text-ink">
                          Authorization: Bearer &lt;token&gt;
                        </code>{" "}
                        for POS, Kiosk, Customer, Driver, Supplier, and Print Agent clients.
                      </p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg/60 p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        Session Cookie + CSRF (Web Apps)
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        Same-origin web clients authenticate via HttpOnly session cookie with{" "}
                        <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px] text-ink">
                          X-XSRF-TOKEN
                        </code>{" "}
                        automatically attached in Try It Live.
                      </p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg/60 p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <Store className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                        Multi-Branch Scoping
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        Pass{" "}
                        <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px] text-ink">
                          X-Store-Id: &lt;uuid&gt;
                        </code>{" "}
                        to scope stateless Bearer mobile requests to a specific retail branch.
                      </p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg/60 p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <Fingerprint className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                        Retry Idempotency
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        Attach{" "}
                        <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px] text-ink">
                          Idempotency-Key
                        </code>{" "}
                        (UUIDv4/v7, 24h TTL) on checkout, sale, refund, and stock mutations.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Quick-Jump Retail Modules */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-ink">
                      Quick-Jump Retail Modules
                    </h2>
                    <button
                      type="button"
                      onClick={() => setCmdOpen(true)}
                      className="text-xs font-semibold text-orange-600 transition hover:text-orange-500 dark:text-orange-400"
                    >
                      Search all {parsed.tagGroups.length} modules →
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {featuredModules.map((group) => (
                      <button
                        key={group.name}
                        type="button"
                        onClick={() => {
                          if (group.operations[0]) {
                            selectOperation(group.operations[0]);
                          }
                        }}
                        className="group flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 text-left transition hover:border-orange-500/45 hover:shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[13px] font-semibold text-ink transition group-hover:text-orange-600 dark:group-hover:text-orange-400">
                            {group.name}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-orange-600 dark:group-hover:text-orange-400" />
                        </div>
                        <div className="mt-3 flex items-center justify-between text-[11px] text-muted">
                          <span className="font-mono">
                            {group.operations.length} ops
                          </span>
                          <span className="truncate max-w-[130px] font-mono text-[10.5px] text-faint">
                            {group.operations[0]?.path.replace(/^\/api\/v1/, "")}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Named Component DTO Schema Explorer */}
                {schemaNames.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Box className="h-4 w-4 text-orange-600 dark:text-orange-400" />
                        <h2 className="text-sm font-semibold text-ink">
                          Named Component DTO Schemas ({schemaNames.length})
                        </h2>
                      </div>
                      {previewDtoName ? (
                        <button
                          type="button"
                          onClick={() => setPreviewDtoName(null)}
                          className="text-xs font-medium text-muted hover:text-ink"
                        >
                          Close preview
                        </button>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {schemaNames.map((name) => {
                        const selected = previewDtoName === name;
                        return (
                          <button
                            key={name}
                            type="button"
                            onClick={() =>
                              setPreviewDtoName((prev) => (prev === name ? null : name))
                            }
                            className={`rounded-lg border px-2.5 py-1 font-mono text-[11.5px] font-medium transition ${
                              selected
                                ? "border-orange-500/45 bg-orange-500/12 text-orange-700 dark:text-orange-300"
                                : "border-line bg-surface text-muted hover:border-orange-500/30 hover:text-ink"
                            }`}
                          >
                            {name}
                          </button>
                        );
                      })}
                    </div>

                    {previewDtoName && parsed.schemas[previewDtoName] ? (
                      <SchemaExplorer
                        schema={{ $ref: `#/components/schemas/${previewDtoName}` }}
                        schemas={parsed.schemas}
                        title="Component DTO"
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              /* OPERATION DETAIL CANVAS */
              <div className="mx-auto max-w-3xl space-y-7">
                {/* Breadcrumb & Sibling Stepper */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedTags((prev) => {
                          const next = new Set(prev);
                          next.add(activeOperation.tag);
                          return next;
                        });
                      }}
                      className="rounded-md bg-orange-500/10 px-2 py-0.5 font-semibold text-orange-700 dark:text-orange-300"
                    >
                      {activeOperation.tag}
                    </button>
                    <span className="text-faint">/</span>
                    <code className="truncate font-mono text-[11.5px] text-muted">
                      {activeOperation.operationId || activeOperation.id}
                    </code>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!siblingNav.prev}
                      onClick={() =>
                        siblingNav.prev && selectOperation(siblingNav.prev)
                      }
                      title={siblingNav.prev?.summary || "Previous endpoint"}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] font-medium text-muted transition hover:text-ink disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={!siblingNav.next}
                      onClick={() =>
                        siblingNav.next && selectOperation(siblingNav.next)
                      }
                      title={siblingNav.next?.summary || "Next endpoint"}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] font-medium text-muted transition hover:text-ink disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Deprecated Warning */}
                {activeOperation.deprecated ? (
                  <div className="flex items-start gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div>
                      <div className="font-semibold">Deprecated Endpoint</div>
                      <p className="mt-0.5 leading-relaxed opacity-90">
                        This operation is marked deprecated in the live contract. Migrate clients to the canonical replacement endpoint.
                      </p>
                    </div>
                  </div>
                ) : null}

                {/* Title & Description */}
                <div className="space-y-2">
                  <h1 className="text-2xl font-semibold tracking-tight text-ink">
                    {activeOperation.summary}
                  </h1>
                  {activeOperation.description ? (
                    <p className="text-[13.5px] leading-relaxed text-muted">
                      <InlineCodeText text={activeOperation.description} />
                    </p>
                  ) : null}
                </div>

                {/* Interactive Endpoint URL Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface p-2.5 shadow-2xs">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 pl-1">
                    <span
                      className={`shrink-0 rounded-lg px-2.5 py-1 font-mono text-xs font-semibold tracking-wide ${methodSolidBadgeClasses(activeOperation.method)}`}
                    >
                      {activeOperation.method}
                    </span>
                    <div className="min-w-0 flex-1 text-[13px] leading-relaxed">
                      <button
                        type="button"
                        onClick={() => setServerPopoverOpen(true)}
                        title="Change active target server"
                        className="font-mono text-faint transition hover:text-orange-600 dark:hover:text-orange-400"
                      >
                        {activeBaseUrl}
                      </button>
                      <span className="text-ink">
                        <HighlightedPath path={activeOperation.path} />
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        "endpoint-url",
                        `${activeBaseUrl}${activeOperation.path}`,
                      )
                    }
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-line bg-bg px-3 py-1.5 text-xs font-medium text-ink transition hover:border-orange-500/40 hover:bg-surface-2"
                  >
                    {copiedId === "endpoint-url" ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span className="text-emerald-700 dark:text-emerald-300">
                          Copied
                        </span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-muted" />
                        <span>Copy URL</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Runtime Capability Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeOperation.isPublic ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                      <Unlock className="h-3 w-3" />
                      Public Endpoint
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-ink">
                      <Lock className="h-3 w-3 text-orange-600 dark:text-orange-400" />
                      Protected
                      {activeOperation.securitySchemes.length > 0 ? (
                        <span className="font-normal text-muted">
                          ({activeOperation.securitySchemes.join(" / ")})
                        </span>
                      ) : null}
                    </span>
                  )}

                  {activeOperation.isIdempotent ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-500/25 bg-teal-500/10 px-2.5 py-1 text-[11.5px] font-semibold text-teal-700 dark:text-teal-300">
                      <Fingerprint className="h-3 w-3" />
                      Idempotent
                    </span>
                  ) : null}

                  {activeOperation.supportsStoreId ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-sky-700 dark:text-sky-300">
                      <Store className="h-3 w-3" />
                      X-Store-Id
                    </span>
                  ) : null}

                  {activeOperation.rateLimit ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 font-mono text-[11px] font-medium text-muted">
                      <Gauge className="h-3 w-3 text-faint" />
                      throttle:{activeOperation.rateLimit}
                    </span>
                  ) : null}

                  {activeOperation.permissions.map((perm) => (
                    <span
                      key={`perm:${perm}`}
                      className="inline-flex items-center gap-1 rounded-full border border-orange-500/25 bg-orange-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-orange-700 dark:text-orange-300"
                    >
                      <ShieldCheck className="h-3 w-3" />
                      perm:{perm}
                    </span>
                  ))}

                  {activeOperation.platformPermissions.map((perm) => (
                    <span
                      key={`pperm:${perm}`}
                      className="inline-flex items-center gap-1 rounded-full border border-violet-500/25 bg-violet-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-violet-700 dark:text-violet-300"
                    >
                      <Shield className="h-3 w-3" />
                      platform.perm:{perm}
                    </span>
                  ))}
                </div>

                {/* Parameters Section */}
                {activeOperation.parameters.length > 0 ? (
                  <section className="space-y-4 border-t border-line pt-6">
                    <h2 className="text-sm font-semibold text-ink">Parameters</h2>
                    <ParameterGroupTable
                      title="Path Parameters"
                      params={activeOperation.pathParams}
                    />
                    <ParameterGroupTable
                      title="Query Parameters"
                      params={activeOperation.queryParams}
                    />
                    <ParameterGroupTable
                      title="Header Parameters"
                      params={activeOperation.headerParams}
                    />
                  </section>
                ) : null}

                {/* Request Body Schema Section */}
                {activeOperation.hasRequestBody ? (
                  <section className="space-y-3 border-t border-line pt-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-semibold text-ink">
                          Request Body
                        </h2>
                        {activeOperation.requestBodyRequired ? (
                          <span className="rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                            required
                          </span>
                        ) : (
                          <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10.5px] text-faint">
                            optional
                          </span>
                        )}
                      </div>
                      <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-muted">
                        {activeOperation.requestContentType || "application/json"}
                      </span>
                    </div>

                    {activeOperation.requestBodyDescription ? (
                      <p className="text-xs leading-relaxed text-muted">
                        <InlineCodeText text={activeOperation.requestBodyDescription} />
                      </p>
                    ) : null}

                    <SchemaExplorer
                      schema={activeOperation.requestSchema}
                      schemas={parsed.schemas}
                      title="Payload Schema"
                      emptyMessage="This endpoint accepts an optional JSON payload."
                    />
                  </section>
                ) : null}

                {/* Tabbed Responses Section */}
                <section className="space-y-3.5 border-t border-line pt-6 pb-8">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-ink">Responses</h2>
                    {activeResponse?.contentType ? (
                      <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-muted">
                        {activeResponse.contentType}
                      </span>
                    ) : null}
                  </div>

                  {activeOperation.responses.length > 0 ? (
                    <>
                      <div
                        role="tablist"
                        aria-label="Response status codes"
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        {activeOperation.responses.map((res) => {
                          const tone = resolveStatusTone(res.status);
                          const isSelected = res.status === activeResponse?.status;
                          const toneClasses =
                            tone === "ok"
                              ? isSelected
                                ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                : "border-line bg-surface text-muted hover:border-emerald-500/30 hover:text-emerald-700 dark:hover:text-emerald-300"
                              : tone === "warn"
                                ? isSelected
                                  ? "border-amber-500/45 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                                  : "border-line bg-surface text-muted hover:border-amber-500/30 hover:text-amber-700 dark:hover:text-amber-300"
                                : tone === "danger"
                                  ? isSelected
                                    ? "border-rose-500/45 bg-rose-500/12 text-rose-700 dark:text-rose-300"
                                    : "border-line bg-surface text-muted hover:border-rose-500/30 hover:text-rose-700 dark:hover:text-rose-300"
                                  : isSelected
                                    ? "border-orange-500/45 bg-orange-500/12 text-orange-700 dark:text-orange-300"
                                    : "border-line bg-surface text-muted hover:text-ink";

                          const dotColor =
                            tone === "ok"
                              ? "bg-emerald-500"
                              : tone === "warn"
                                ? "bg-amber-500"
                                : tone === "danger"
                                  ? "bg-rose-500"
                                  : "bg-faint";

                          return (
                            <button
                              key={res.status}
                              type="button"
                              role="tab"
                              aria-selected={isSelected}
                              onClick={() => setSelectedResponseStatus(res.status)}
                              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 font-mono text-xs font-semibold transition ${toneClasses}`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
                              {res.status}
                            </button>
                          );
                        })}
                      </div>

                      {activeResponse ? (
                        <div className="space-y-3">
                          {activeResponse.description ? (
                            <p className="text-[13px] leading-relaxed text-muted">
                              <InlineCodeText text={activeResponse.description} />
                            </p>
                          ) : null}

                          <SchemaExplorer
                            schema={activeResponse.schema}
                            schemas={parsed.schemas}
                            title={`HTTP ${activeResponse.status} Schema`}
                            emptyMessage="No response body schema defined for this status code."
                          />
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <p className="text-xs text-muted">
                      No response definitions listed for this operation.
                    </p>
                  )}
                </section>
              </div>
            )}
          </main>

          {/* RIGHT OBSIDIAN PLAYGROUND & 4-LANGUAGE SDK COLUMN */}
          <aside className="w-full shrink-0 border-t border-slate-800/90 xl:w-[440px] 2xl:w-[460px] xl:border-l xl:border-t-0 xl:overflow-hidden">
            {activeOperation ? (
              <CodePlayground
                operation={activeOperation}
                schemas={parsed.schemas}
                baseUrl={activeBaseUrl}
                brandDomain={brand.domain}
                auth={auth}
                selectedResponseStatus={selectedResponseStatus}
                onSelectResponseStatus={setSelectedResponseStatus}
                onOpenAuthPopover={() => setAuthPopoverOpen(true)}
              />
            ) : (
              <OverviewPlayground
                baseUrl={activeBaseUrl}
                auth={auth}
                sampleOperation={overviewSampleOp}
              />
            )}
          </aside>
        </div>
      </div>

      {/* COMMAND PALETTE SEARCH MODAL (Cmd+K / /) */}
      {cmdOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/60 p-4 pt-[10vh] backdrop-blur-xs"
          onClick={() => setCmdOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search API endpoints"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
          >
            <div className="flex items-center gap-3 border-b border-line px-4 py-3">
              <Search className="h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
              <input
                ref={cmdInputRef}
                type="text"
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                onKeyDown={handleCmdKeyDown}
                placeholder={`Jump to any of ${parsed.operationCount.toLocaleString()} endpoints (e.g. "POST sales", "kiosk", "fleet/dispatch")...`}
                className="flex-1 bg-transparent text-sm text-ink placeholder:text-faint focus:outline-none"
              />
              {cmdQuery ? (
                <button
                  type="button"
                  onClick={() => setCmdQuery("")}
                  className="rounded-md p-1 text-faint hover:bg-surface-2 hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
              <kbd className="rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[10px] text-faint">
                ESC
              </kbd>
            </div>

            <div
              ref={cmdListRef}
              className="max-h-[56vh] overflow-y-auto p-2 space-y-0.5"
            >
              {commandResults.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <Globe className="mx-auto h-6 w-6 text-faint" />
                  <p className="mt-2 text-xs font-semibold text-ink">
                    No matching operations for &ldquo;{cmdQuery}&rdquo;
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Try searching by HTTP method, path segment, module tag, or permission.
                  </p>
                </div>
              ) : (
                commandResults.map((op, idx) => {
                  const highlighted = idx === cmdIndex;
                  return (
                    <button
                      key={op.id}
                      type="button"
                      data-cmd-idx={idx}
                      onMouseEnter={() => setCmdIndex(idx)}
                      onClick={() => {
                        selectOperation(op);
                        setCmdOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                        highlighted
                          ? "bg-orange-500/10 text-ink dark:bg-orange-500/15"
                          : "text-muted hover:bg-surface-2"
                      }`}
                    >
                      <span
                        className={`w-[44px] shrink-0 rounded-md border px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold ${methodMicroBadgeClasses(op.method)}`}
                      >
                        {shortMethodLabel(op.method)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-semibold text-ink">
                            {op.summary}
                          </span>
                          {op.isPublic ? (
                            <span className="shrink-0 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                              Public
                            </span>
                          ) : null}
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted">
                          {op.path}
                        </div>
                      </div>
                      <span className="hidden shrink-0 rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] text-faint sm:inline-flex">
                        {op.tag}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-line bg-bg/60 px-4 py-2 text-[11px] text-faint">
              <div className="flex items-center gap-3">
                <span>
                  <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                    ↑↓
                  </kbd>{" "}
                  navigate
                </span>
                <span>
                  <kbd className="rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                    ↵
                  </kbd>{" "}
                  open
                </span>
              </div>
              <span className="inline-flex items-center gap-1 font-mono">
                <Braces className="h-3 w-3" />
                {commandResults.length} shown
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
