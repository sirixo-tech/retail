"use client";

import { useBrandConfig } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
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
  Globe,
  KeyRound,
  Lock,
  Menu,
  Moon,
  Play,
  RefreshCw,
  Search,
  Sun,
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
import {
  EndpointCodeColumn,
  GuideCodeColumn,
  InlineTryItPanel,
  useEndpointPlayground,
} from "./code-playground";
import {
  generateUuidV4,
  httpStatusReason,
  methodEndpointPillClasses,
  methodMicroBadgeClasses,
  methodNavBadgeClasses,
  parseOpenApiSpec,
  resolveStatusTone,
  shortMethodLabel,
  type GettingStartedDocId,
  type OpenApiSpec,
  type ParsedOpenApiSpec,
  type ServerPreset,
  type StudioAuthState,
  type StudioOperation,
} from "./reference-types";
import {
  InlineCodeText,
  ParameterListCard,
  SchemaExplorer,
} from "./schema-explorer";
import { generateOperationMarkdown } from "./sdk-generators";

interface GettingStartedDocMeta {
  id: GettingStartedDocId;
  title: string;
  summary: string;
}

const GETTING_STARTED_DOCS: GettingStartedDocMeta[] = [
  {
    id: "introduction",
    title: "Introduction",
    summary: "Base URL, JSON conventions, and response envelope structure.",
  },
  {
    id: "authentication",
    title: "Authentication",
    summary: "Bearer tokens, session cookies, CSRF headers, and multi-branch scoping.",
  },
  {
    id: "pagination-errors",
    title: "Pagination & Errors",
    summary: "Page-based pagination parameters, error codes, and HTTP status semantics.",
  },
  {
    id: "idempotency-webhooks",
    title: "Idempotency & Webhooks",
    summary: "Safe retries with Idempotency-Key and signed webhook delivery.",
  },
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

function formatHostLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host;
  } catch {
    return url.replace(/^https?:\/\//i, "").replace(/\/.*$/, "") || "api";
  }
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
              className="mx-0.5 inline-block rounded bg-orange-500/12 px-1 py-0.5 text-[12.5px] font-medium text-orange-700 dark:bg-orange-500/20 dark:text-orange-300"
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

function GettingStartedArticle({
  docId,
  brandName,
  baseUrl,
  onSelectAuthPopover,
  onCopyPage,
  copied,
}: {
  docId: GettingStartedDocId;
  brandName: string;
  baseUrl: string;
  onSelectAuthPopover: () => void;
  onCopyPage: (markdown: string) => void;
  copied: boolean;
}) {
  const cleanBase = baseUrl.replace(/\/+$/, "");

  const content = useMemo(() => {
    switch (docId) {
      case "introduction":
        return {
          title: "Introduction",
          description: `The ${brandName} API is a RESTful JSON interface built on OpenAPI 3.1. Every endpoint uses predictable resource URLs, standard HTTP response codes, and a consistent response envelope.`,
          markdown: `# Introduction\n\nBase URL: \`${cleanBase}/api/v1\`\n\nAll requests and responses use \`application/json\` with UTF-8 encoding and return \`{ data, meta, error }\`.`,
          rows: [
            {
              key: "Base URL",
              type: "string",
              required: false,
              desc: `All v1 routes are served under \`${cleanBase}/api/v1\`.`,
            },
            {
              key: "Content-Type",
              type: "header",
              required: true,
              desc: "Send `Accept: application/json` on all requests and `Content-Type: application/json` for POST, PUT, and PATCH payloads.",
            },
            {
              key: "Response Envelope",
              type: "object",
              required: false,
              desc: "Responses return top-level `data`, `meta` (including `request_id` and pagination metadata), and `error`.",
            },
          ],
          sectionTitle: "Core Conventions",
        };
      case "authentication":
        return {
          title: "Authentication",
          description:
            "Protected endpoints accept either a stateless Bearer token (mobile apps, POS terminals, kiosks, integrations) or a same-origin HttpOnly session cookie with CSRF protection (web consoles).",
          markdown: `# Authentication\n\nInclude \`Authorization: Bearer <token>\` on protected endpoints, and \`X-Store-Id: <uuid>\` for branch-scoped operations.`,
          rows: [
            {
              key: "Authorization",
              type: "header",
              required: true,
              desc: "Format as `Bearer <token>` for Sanctum staff, customer, driver, supplier, or device clients.",
            },
            {
              key: "X-XSRF-TOKEN",
              type: "header",
              required: false,
              desc: "Required for state-changing requests authenticated via same-origin session cookies.",
            },
            {
              key: "X-Store-Id",
              type: "uuid",
              required: false,
              desc: "Scopes multi-branch retail operations to a specific store UUID when using stateless tokens.",
            },
          ],
          sectionTitle: "Authentication Headers",
        };
      case "pagination-errors":
        return {
          title: "Pagination & Errors",
          description:
            "Collection endpoints support consistent query pagination and return structured error payloads whenever validation, authentication, or business rules fail.",
          markdown: `# Pagination & Errors\n\nUse \`page\` and \`per_page\` query parameters. Errors return \`{ data: null, meta: { request_id }, error: { code, message, details } }\`.`,
          rows: [
            {
              key: "page",
              type: "integer",
              required: false,
              desc: "1-indexed page number to retrieve (defaults to `1`).",
            },
            {
              key: "per_page",
              type: "integer",
              required: false,
              desc: "Maximum items per page (defaults to `25`, capped per endpoint).",
            },
            {
              key: "401 / 403",
              type: "status",
              required: false,
              desc: "Missing or expired credentials (`401`) or insufficient RBAC permission (`403`).",
            },
            {
              key: "422",
              type: "status",
              required: false,
              desc: "Request validation failed. Field-level errors are listed under `error.details`.",
            },
            {
              key: "429",
              type: "status",
              required: false,
              desc: "Rate limit exceeded. Inspect `Retry-After` before retrying.",
            },
          ],
          sectionTitle: "Parameters & Status Codes",
        };
      case "idempotency-webhooks":
        return {
          title: "Idempotency & Webhooks",
          description:
            "Financial, checkout, refund, and inventory mutation routes support idempotent retries so network timeouts never create duplicate transactions.",
          markdown: `# Idempotency & Webhooks\n\nSend \`Idempotency-Key: <uuid>\` on supported write endpoints to guarantee at-most-once execution over a 24-hour window.`,
          rows: [
            {
              key: "Idempotency-Key",
              type: "uuid",
              required: true,
              desc: "Unique UUIDv4 or UUIDv7 generated per client intent. Replaying the same key returns the original response.",
            },
            {
              key: "Replay Window",
              type: "24h TTL",
              required: false,
              desc: "Keys are scoped per tenant and route for 24 hours. Reusing a key with a different payload returns `409 Conflict`.",
            },
            {
              key: "Webhook Signatures",
              type: "HMAC-SHA256",
              required: false,
              desc: "Verify webhook authenticity by computing an HMAC-SHA256 digest of the raw request body using your endpoint secret.",
            },
          ],
          sectionTitle: "Reliability Specification",
        };
    }
  }, [docId, brandName, cleanBase]);

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-muted">Getting Started</span>
        <button
          type="button"
          onClick={() => onCopyPage(content.markdown)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-muted transition hover:bg-surface-muted hover:text-ink"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy Page</span>
            </>
          )}
        </button>
      </div>

      <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-ink">
        {content.title}
      </h1>

      <p className="mt-4 text-sm leading-relaxed text-muted">
        {content.description}
      </p>

      {docId === "authentication" ? (
        <div className="mt-4">
          <button
            type="button"
            onClick={onSelectAuthPopover}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg/60 px-3 py-1.5 text-xs font-medium text-ink transition hover:bg-surface-muted"
          >
            <KeyRound className="h-3.5 w-3.5 text-muted" />
            Configure session credentials
          </button>
        </div>
      ) : null}

      <section className="mt-8 space-y-3">
        <h2 className="text-base font-semibold text-ink">{content.sectionTitle}</h2>
        <div className="overflow-hidden rounded-xl border border-line bg-surface divide-y divide-line/60">
          {content.rows.map((row) => (
            <div key={row.key} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <code className="font-mono text-[13px] font-medium text-sky-600 dark:text-sky-400">
                    {row.key}
                  </code>
                  <span className="font-mono text-xs text-muted">{row.type}</span>
                </div>
                {row.required ? (
                  <span className="text-xs font-medium text-orange-600 dark:text-orange-400">
                    required
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">
                <InlineCodeText text={row.desc} />
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function ApiReferencePage() {
  const brand = useBrandConfig();

  // Spec loading & auth gate state
  const [parsed, setParsed] = useState<ParsedOpenApiSpec | null>(null);
  const [loading, setLoading] = useState(true);
  const [authBlocked, setAuthBlocked] = useState<401 | 403 | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Navigation & active selection
  const [selectedOpId, setSelectedOpId] = useState<string | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<GettingStartedDocId | null>(null);
  const [gettingStartedOpen, setGettingStartedOpen] = useState(true);
  const [expandedTags, setExpandedTags] = useState<Set<string>>(() => new Set());
  const [sidebarQuery, setSidebarQuery] = useState("");
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [selectedResponseStatus, setSelectedResponseStatus] = useState("200");
  const [tryItOpen, setTryItOpen] = useState(false);

  // Topbar & popover state
  const [isDark, setIsDark] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [cmdIndex, setCmdIndex] = useState(0);
  const [serverPopoverOpen, setServerPopoverOpen] = useState(false);
  const [authPopoverOpen, setAuthPopoverOpen] = useState(false);
  const [showBearerToken, setShowBearerToken] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Env-driven base URL (never hardcoded localhost unless actually running locally)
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

  // Ephemeral in-memory auth credentials (never written to localStorage)
  const [auth, setAuth] = useState<StudioAuthState>({
    bearerToken: "",
    storeId: "",
    idempotencyKey: "",
    autoIdempotency: true,
  });

  const cmdInputRef = useRef<HTMLInputElement | null>(null);
  const cmdListRef = useRef<HTMLDivElement | null>(null);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const sidebarNavRef = useRef<HTMLElement | null>(null);
  const serverPopoverRef = useRef<HTMLDivElement | null>(null);
  const authPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const host = window.location.hostname;
    setIsLocalRuntime(host === "localhost" || host === "127.0.0.1");
    setCurrentOrigin(window.location.origin);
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

  // Fetch live Super Admin OpenAPI 3.1.0 specification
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

      let matchedOp: StudioOperation | undefined;
      let matchedDoc: GettingStartedDocId | null = null;
      const nextExpanded = new Set<string>();

      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const opParam = params.get("op")?.trim() || "";
        const opIdParam = params.get("operationId")?.trim() || "";
        const tagParam = params.get("tag")?.trim() || "";
        const docParam = params.get("doc")?.trim() || "";

        if (opParam) {
          matchedOp = built.byId.get(opParam);
          if (!matchedOp) {
            const colonIdx = opParam.indexOf(":");
            if (colonIdx > 0) {
              const normalizedKey = `${opParam.slice(0, colonIdx).toUpperCase()}:${opParam.slice(colonIdx + 1)}`;
              matchedOp = built.byId.get(normalizedKey);
            }
          }
        }
        if (!matchedOp && opIdParam) {
          matchedOp = built.byOperationId.get(opIdParam);
        }
        if (
          !matchedOp &&
          docParam &&
          GETTING_STARTED_DOCS.some((d) => d.id === docParam)
        ) {
          matchedDoc = docParam as GettingStartedDocId;
        }
        if (!matchedOp && !matchedDoc && tagParam) {
          const matchedTag = built.tagGroups.find(
            (g) => g.name.toLowerCase() === tagParam.toLowerCase(),
          );
          if (matchedTag?.operations[0]) {
            matchedOp = matchedTag.operations[0];
          }
        }
      }

      if (matchedDoc) {
        setSelectedDocId(matchedDoc);
        setSelectedOpId(null);
        for (const g of built.tagGroups.slice(0, 2)) {
          nextExpanded.add(g.name);
        }
        setExpandedTags(nextExpanded);
        return;
      }

      // Default landing: auto-select first real endpoint (preferring Auth / Authentication)
      if (!matchedOp) {
        const authGroup = built.tagGroups.find((g) => /^auth/i.test(g.name));
        matchedOp =
          authGroup?.operations[0] ??
          built.tagGroups[0]?.operations[0] ??
          built.operations[0];
      }

      if (matchedOp) {
        setSelectedOpId(matchedOp.id);
        setSelectedDocId(null);
        setSelectedResponseStatus(matchedOp.responses[0]?.status ?? "200");
        nextExpanded.add(matchedOp.tag);
        // Also open the next adjacent group for effortless sidebar scanning
        const tagIdx = built.tagGroups.findIndex((g) => g.name === matchedOp?.tag);
        const adjacent = built.tagGroups[tagIdx + 1] ?? built.tagGroups[0];
        if (adjacent) nextExpanded.add(adjacent.name);
        setExpandedTags(nextExpanded);
      } else {
        setSelectedDocId("introduction");
        setSelectedOpId(null);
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

  const playground = useEndpointPlayground({
    operation: activeOperation,
    schemas: parsed?.schemas ?? {},
    baseUrl: activeBaseUrl,
    brandDomain: brand.domain,
    auth,
  });

  const selectOperation = useCallback((op: StudioOperation) => {
    setSelectedOpId(op.id);
    setSelectedDocId(null);
    setTryItOpen(false);
    setMobileRailOpen(false);
    setSelectedResponseStatus(op.responses[0]?.status ?? "200");
    setExpandedTags((prev) => {
      if (prev.has(op.tag)) return prev;
      const next = new Set(prev);
      next.add(op.tag);
      return next;
    });
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
    if (typeof window !== "undefined") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete("operationId");
      nextUrl.searchParams.delete("doc");
      nextUrl.searchParams.set("op", op.id);
      nextUrl.searchParams.set("tag", op.tag);
      window.history.replaceState(null, "", `${nextUrl.pathname}${nextUrl.search}`);
    }
  }, []);

  const selectGettingStarted = useCallback((docId: GettingStartedDocId) => {
    setSelectedDocId(docId);
    setSelectedOpId(null);
    setTryItOpen(false);
    setMobileRailOpen(false);
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
    if (typeof window !== "undefined") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.delete("op");
      nextUrl.searchParams.delete("operationId");
      nextUrl.searchParams.delete("tag");
      nextUrl.searchParams.set("doc", docId);
      window.history.replaceState(null, "", `${nextUrl.pathname}${nextUrl.search}`);
    }
  }, []);

  // Keep active sidebar row visible when jumping via Cmd+K or deep links
  useEffect(() => {
    if (!selectedOpId || !sidebarNavRef.current) return;
    const activeBtn = sidebarNavRef.current.querySelector<HTMLElement>(
      '[data-active-op="true"]',
    );
    activeBtn?.scrollIntoView({ block: "nearest" });
  }, [selectedOpId]);

  // Browser tab title sync
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (activeOperation) {
      document.title = `${activeOperation.summary} · ${brand.short_name} API Reference`;
    } else if (selectedDocId) {
      const meta = GETTING_STARTED_DOCS.find((d) => d.id === selectedDocId);
      document.title = `${meta?.title || "Getting Started"} · ${brand.short_name} API Reference`;
    } else {
      document.title = `${brand.short_name} API Reference`;
    }
  }, [activeOperation, selectedDocId, brand.short_name]);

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

  useEffect(() => {
    if (cmdOpen) {
      setCmdIndex(0);
      window.setTimeout(() => cmdInputRef.current?.focus(), 10);
    } else {
      setCmdQuery("");
    }
  }, [cmdOpen]);

  // Filtered Getting Started docs & OpenAPI tag groups
  const filteredGettingStarted = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return GETTING_STARTED_DOCS;
    return GETTING_STARTED_DOCS.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) || doc.summary.toLowerCase().includes(q),
    );
  }, [sidebarQuery]);

  const filteredTagGroups = useMemo(() => {
    if (!parsed) return [];
    const q = sidebarQuery.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    if (tokens.length === 0) return parsed.tagGroups;

    return parsed.tagGroups
      .map((group) => {
        const tagMatches = tokens.every((t) => group.name.toLowerCase().includes(t));
        const ops = tagMatches
          ? group.operations
          : group.operations.filter((op) =>
              tokens.every((t) => op.searchText.includes(t)),
            );
        return { ...group, operations: ops };
      })
      .filter((g) => g.operations.length > 0);
  }, [parsed, sidebarQuery]);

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

  // Previous / Next endpoint navigation within active tag group
  const siblingNav = useMemo(() => {
    if (!parsed || !activeOperation) return { prev: null, next: null };
    const group = parsed.tagGroups.find((g) => g.name === activeOperation.tag);
    if (!group) return { prev: null, next: null };
    const idx = group.operations.findIndex((o) => o.id === activeOperation.id);
    return {
      prev: idx > 0 ? (group.operations[idx - 1] ?? null) : null,
      next:
        idx >= 0 && idx < group.operations.length - 1
          ? (group.operations[idx + 1] ?? null)
          : null,
    };
  }, [parsed, activeOperation]);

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
  // AUTHENTICATION WALL (401 / 403 — Super Admin login gate)
  // =========================================================================
  if (authBlocked) {
    const loginHref = resolveConsolePath("/login");
    return (
      <div className="flex min-h-screen flex-col bg-surface text-ink">
        <header className="flex h-14 items-center justify-between border-b border-line bg-surface px-4 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-ink">
              <Code2 className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-ink">
              {brand.short_name} API Reference
            </span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>

        <main className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-7 shadow-xs">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-bg text-ink">
              <Lock className="h-5 w-5" />
            </div>

            <div className="mt-4 text-center">
              <h1 className="text-lg font-semibold tracking-tight text-ink">
                {authBlocked === 403
                  ? "Super Admin Permission Required"
                  : "Super Admin Sign-In Required"}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                {authBlocked === 403
                  ? `Your account does not hold API documentation permission (settings.view) for ${brand.short_name}.`
                  : `Sign in as a Super Admin to view the live ${brand.short_name} OpenAPI specification.`}
              </p>
            </div>

            <div className="mt-6 space-y-2.5">
              <a
                href={loginHref}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink transition hover:bg-accent-hover"
              >
                <KeyRound className="h-4 w-4" />
                Sign in as Super Admin
              </a>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void loadSpec()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition hover:bg-surface-muted"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </button>
                <Link
                  href="/"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink transition hover:bg-surface-muted"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Admin
                </Link>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // =========================================================================
  // LOADING SKELETON (Matches crisp 3-pane Apidog silhouette)
  // =========================================================================
  if (loading && !parsed) {
    return (
      <div className="flex h-screen flex-col bg-surface text-ink">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-surface px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-ink">
              <Code2 className="h-4 w-4" />
            </div>
            <div className="h-4 w-32 animate-pulse rounded bg-surface-muted" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-24 animate-pulse rounded-lg bg-surface-muted" />
            <div className="h-8 w-8 animate-pulse rounded-lg bg-surface-muted" />
            <div className="h-8 w-8 animate-pulse rounded-lg bg-surface-muted" />
          </div>
        </div>

        <div className="flex flex-1 overflow-hidden">
          <div className="hidden w-[272px] shrink-0 border-r border-line bg-surface p-3.5 lg:block space-y-3">
            <div className="h-8 animate-pulse rounded-lg bg-surface-muted" />
            {Array.from({ length: 12 }).map((_, idx) => (
              <div
                key={idx}
                className="h-6 animate-pulse rounded-md bg-surface-muted/70"
              />
            ))}
          </div>

          <div className="flex flex-1 flex-col gap-8 px-8 py-7 xl:flex-row">
            <div className="flex-1 max-w-[740px] space-y-5">
              <div className="h-4 w-24 animate-pulse rounded bg-surface-muted" />
              <div className="h-8 w-64 animate-pulse rounded-lg bg-surface-muted" />
              <div className="h-12 animate-pulse rounded-xl bg-surface-muted" />
              <div className="h-4 w-full animate-pulse rounded bg-surface-muted" />
              <div className="h-44 animate-pulse rounded-xl bg-surface-muted/70" />
            </div>
            <div className="hidden w-[440px] shrink-0 space-y-4 xl:block">
              <div className="h-52 animate-pulse rounded-2xl bg-slate-950/90" />
              <div className="h-80 animate-pulse rounded-2xl bg-slate-950/90" />
            </div>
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
      <div className="flex min-h-screen flex-col items-center justify-center bg-surface p-6 text-ink">
        <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center shadow-xs">
          <AlertTriangle className="mx-auto h-7 w-7 text-rose-500" />
          <h1 className="mt-3 text-base font-semibold text-ink">
            Failed to load OpenAPI specification
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-muted">
            {loadError || "The API specification response was empty."}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void loadSpec()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-4 py-2 text-xs font-medium text-ink transition hover:bg-surface-muted"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Admin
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

  // Quiet inline metadata items for the active endpoint (zero pill clutter)
  const quietMetaItems: string[] = [];
  if (activeOperation) {
    if (activeOperation.isPublic) {
      quietMetaItems.push("Public endpoint");
    } else if (activeOperation.securitySchemes.length > 0) {
      quietMetaItems.push(`Auth: ${activeOperation.securitySchemes.join(", ")}`);
    }
    if (activeOperation.isIdempotent) quietMetaItems.push("Idempotent");
    if (activeOperation.supportsStoreId) quietMetaItems.push("X-Store-Id");
    if (activeOperation.rateLimit) {
      quietMetaItems.push(`Rate limit: ${activeOperation.rateLimit}`);
    }
    if (activeOperation.permissions.length > 0) {
      quietMetaItems.push(`Permission: ${activeOperation.permissions.join(", ")}`);
    }
    if (activeOperation.platformPermissions.length > 0) {
      quietMetaItems.push(
        `Platform: ${activeOperation.platformPermissions.join(", ")}`,
      );
    }
  }

  // =========================================================================
  // LEFT NAVIGATION SIDEBAR (Apidog clean single-line layout)
  // =========================================================================
  const renderSidebar = (attachDesktopRef: boolean) => (
    <div className="flex h-full flex-col bg-surface">
      {/* Compact Search Input */}
      <div className="shrink-0 p-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            type="text"
            value={sidebarQuery}
            onChange={(e) => setSidebarQuery(e.target.value)}
            placeholder="Search"
            aria-label="Filter endpoints"
            className="w-full rounded-lg border border-line bg-bg/50 py-1.5 pl-8 pr-7 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
          />
          {sidebarQuery ? (
            <button
              type="button"
              onClick={() => setSidebarQuery("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Scrollable Navigation Tree */}
      <nav
        ref={attachDesktopRef ? sidebarNavRef : undefined}
        aria-label="API Reference navigation"
        className="flex-1 overflow-y-auto px-2.5 py-2 space-y-3"
      >
        {/* Getting Started Section */}
        {filteredGettingStarted.length > 0 ? (
          <div className="select-none">
            <button
              type="button"
              onClick={() => setGettingStartedOpen((prev) => !prev)}
              aria-expanded={gettingStartedOpen}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[13px] font-medium text-ink transition hover:bg-surface-muted/60"
            >
              <span>Getting Started</span>
              {gettingStartedOpen || sidebarQuery.trim().length > 0 ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-faint" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-faint" />
              )}
            </button>

            {gettingStartedOpen || sidebarQuery.trim().length > 0 ? (
              <div className="mt-1 space-y-0.5 pl-2">
                {filteredGettingStarted.map((doc) => {
                  const active = selectedDocId === doc.id && selectedOpId === null;
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => selectGettingStarted(doc.id)}
                      className={`flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[13px] transition ${
                        active
                          ? "bg-surface-muted font-medium text-ink"
                          : "text-ink/75 hover:bg-surface-muted/60 hover:text-ink"
                      }`}
                    >
                      <span className="truncate">{doc.title}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* OpenAPI Tag Groups */}
        {filteredTagGroups.length === 0 && filteredGettingStarted.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-xs font-medium text-ink">No matching endpoints</p>
            <p className="mt-1 text-[11.5px] text-muted">
              Try a different keyword or press ⌘K.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredTagGroups.map((group, groupIdx) => {
              const autoExpanded =
                sidebarQuery.trim().length > 0 && groupIdx < 15;
              const isOpen = autoExpanded || expandedTags.has(group.name);

              return (
                <div key={group.name} className="select-none">
                  <button
                    type="button"
                    onClick={() => toggleTagAccordion(group.name)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[13px] font-medium text-ink transition hover:bg-surface-muted/60"
                  >
                    <span className="truncate">{group.name}</span>
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-faint" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-faint" />
                    )}
                  </button>

                  {isOpen ? (
                    <div className="mt-1 space-y-0.5 pl-1.5">
                      {group.operations.map((op) => {
                        const active = op.id === selectedOpId;
                        return (
                          <button
                            key={op.id}
                            type="button"
                            data-active-op={active ? "true" : undefined}
                            onClick={() => selectOperation(op)}
                            title={`${op.method} ${op.path}`}
                            className={`group flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
                              active
                                ? "bg-surface-muted font-medium text-ink"
                                : "text-ink/80 hover:bg-surface-muted/60 hover:text-ink"
                            }`}
                          >
                            <span
                              className={`min-w-0 truncate text-[13px] ${
                                op.deprecated ? "line-through opacity-60" : ""
                              }`}
                            >
                              {op.summary}
                            </span>
                            <span
                              className={`shrink-0 font-mono text-[10px] font-semibold uppercase tracking-wide ${
                                active ? "rounded px-1.5 py-0.5" : ""
                              } ${methodNavBadgeClasses(op.method, active)}`}
                            >
                              {op.method}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </nav>
    </div>
  );

  // =========================================================================
  // MAIN 3-PANE APIDOG-STYLE DOCUMENTATION WORKSPACE
  // =========================================================================
  return (
    <div className="flex min-h-screen flex-col bg-surface text-ink lg:h-screen lg:overflow-hidden">
      {/* MINIMAL CLEAN TOP BAR (56px) */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4">
        {/* Left: Brand Mark + API Reference + Compact Back Link */}
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileRailOpen(true)}
            aria-label="Open navigation"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink transition hover:bg-surface-muted lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-ink">
              <Code2 className="h-4 w-4" />
            </div>
            <span className="truncate text-sm font-semibold tracking-tight text-ink">
              {brand.short_name} API Reference
            </span>
          </div>

          <span
            aria-hidden="true"
            className="hidden h-4 w-px bg-line sm:inline-block"
          />

          <Link
            href="/"
            className="hidden items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted transition hover:bg-surface-muted hover:text-ink sm:inline-flex"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Admin
          </Link>
        </div>

        {/* Right: Quiet Utility Actions Only */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Cmd+K Search Trigger */}
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            title="Search endpoints (⌘K)"
            className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-bg/50 px-2.5 text-xs text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <Search className="h-3.5 w-3.5 text-faint" />
            <span className="hidden md:inline">Search</span>
            <kbd className="hidden rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px] leading-none text-faint sm:inline">
              ⌘K
            </kbd>
          </button>

          {/* Environment / Base URL Popover */}
          <div ref={serverPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setServerPopoverOpen((prev) => !prev);
                setAuthPopoverOpen(false);
              }}
              title={`Base URL: ${activeBaseUrl}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-muted transition hover:bg-surface-muted hover:text-ink"
            >
              <Globe className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden max-w-[140px] truncate font-mono text-[11.5px] sm:inline">
                {formatHostLabel(activeBaseUrl)}
              </span>
              <ChevronDown className="h-3 w-3 shrink-0 text-faint" />
            </button>

            {serverPopoverOpen ? (
              <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-line bg-surface p-3.5 shadow-lg space-y-3">
                <div>
                  <div className="text-xs font-semibold text-ink">Base URL</div>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Applied to code snippets and Try it requests.
                  </p>
                </div>

                <div className="space-y-1.5">
                  {[
                    {
                      id: "current" as const,
                      label: "Current Environment",
                      url: currentOrigin,
                    },
                    ...(isLocalRuntime
                      ? [
                          {
                            id: "localhost" as const,
                            label: "Local API :8000",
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
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition ${
                          selected
                            ? "border-accent/50 bg-accent-soft/50"
                            : "border-line bg-bg/40 hover:bg-surface-muted"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-ink">
                            {opt.label}
                          </div>
                          <div className="truncate font-mono text-[11px] text-muted">
                            {opt.url}
                          </div>
                        </div>
                        {selected ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {serverPreset === "custom" ? (
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted">
                      Custom Base URL
                    </label>
                    <input
                      type="url"
                      value={customServerUrl}
                      onChange={(e) => setCustomServerUrl(e.target.value)}
                      placeholder={defaultOrigin}
                      className="w-full rounded-lg border border-line bg-bg/50 px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Auth Token Popover */}
          <div ref={authPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setAuthPopoverOpen((prev) => !prev);
                setServerPopoverOpen(false);
              }}
              title="Configure API credentials"
              aria-label="Configure API credentials"
              className="relative inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-muted transition hover:bg-surface-muted hover:text-ink"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Auth</span>
              {authActive ? (
                <span
                  aria-label="Credentials active"
                  className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                />
              ) : null}
            </button>

            {authPopoverOpen ? (
              <div className="absolute right-0 z-50 mt-2 w-[330px] rounded-xl border border-line bg-surface p-4 shadow-lg space-y-3">
                <div>
                  <div className="text-xs font-semibold text-ink">
                    API Credentials
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Held in memory for this session only.
                  </p>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted">
                    Bearer Token
                  </label>
                  <div className="relative">
                    <input
                      type={showBearerToken ? "text" : "password"}
                      value={auth.bearerToken}
                      onChange={(e) =>
                        setAuth((prev) => ({ ...prev, bearerToken: e.target.value }))
                      }
                      autoComplete="off"
                      placeholder="Paste bearer token..."
                      className="w-full rounded-lg border border-line bg-bg/50 py-1.5 pl-2.5 pr-8 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowBearerToken((p) => !p)}
                      aria-label={showBearerToken ? "Hide token" : "Show token"}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
                    >
                      {showBearerToken ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted">
                    X-Store-Id
                  </label>
                  <input
                    type="text"
                    value={auth.storeId}
                    onChange={(e) =>
                      setAuth((prev) => ({ ...prev, storeId: e.target.value }))
                    }
                    placeholder="Optional branch UUID"
                    className="w-full rounded-lg border border-line bg-bg/50 px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-muted">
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
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-muted transition hover:text-ink"
                    >
                      <Fingerprint className="h-3 w-3" />
                      Generate
                    </button>
                  </div>
                  <input
                    type="text"
                    value={auth.idempotencyKey}
                    onChange={(e) =>
                      setAuth((prev) => ({ ...prev, idempotencyKey: e.target.value }))
                    }
                    placeholder="Optional UUIDv4"
                    className="w-full rounded-lg border border-line bg-bg/50 px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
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
                      className="rounded border-line"
                    />
                    Auto-generate on idempotent requests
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
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthPopoverOpen(false)}
                    className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Download OpenAPI JSON Icon */}
          <button
            type="button"
            onClick={handleDownloadSpec}
            title="Download OpenAPI JSON"
            aria-label="Download OpenAPI JSON"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <Download className="h-3.5 w-3.5" />
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            title={isDark ? "Switch to light mode" : "Switch to dark mode"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* 3-PANE WORKSPACE */}
      <div className="flex flex-1 min-h-0 lg:overflow-hidden">
        {/* LEFT NAVIGATION SIDEBAR (272px, independently scrollable) */}
        <aside className="hidden w-[272px] shrink-0 border-r border-line bg-surface lg:flex lg:flex-col lg:overflow-hidden">
          {renderSidebar(true)}
        </aside>

        {/* MOBILE SIDEBAR DRAWER */}
        {mobileRailOpen ? (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
              onClick={() => setMobileRailOpen(false)}
            />
            <div className="relative z-10 flex h-full w-[288px] max-w-[85vw] flex-col border-r border-line bg-surface shadow-2xl">
              <div className="flex h-14 items-center justify-between border-b border-line px-4">
                <span className="text-sm font-semibold text-ink">
                  API Reference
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
              <div className="flex-1 overflow-hidden">{renderSidebar(false)}</div>
            </div>
          </div>
        ) : null}

        {/* CENTER DOC + RIGHT STICKY CODE CARDS */}
        <div
          ref={mainScrollRef}
          className="flex-1 min-w-0 overflow-y-auto bg-surface"
        >
          <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-8 px-6 py-7 sm:px-8 xl:flex-row xl:items-start xl:gap-10">
            {/* CENTER DOCUMENTATION COLUMN */}
            <main className="min-w-0 flex-1 max-w-[760px]">
              {activeOperation ? (
                <div>
                  {/* Top Row: Category Label + Copy Page */}
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-muted">
                      {activeOperation.tag}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          "copy-page",
                          generateOperationMarkdown(
                            activeOperation,
                            activeBaseUrl,
                            parsed.schemas,
                            brand.domain,
                          ),
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-muted transition hover:bg-surface-muted hover:text-ink"
                    >
                      {copiedId === "copy-page" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Page</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Endpoint Title */}
                  <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-ink">
                    {activeOperation.summary}
                  </h1>

                  {/* Single-Line Endpoint Bar + Try it CTA */}
                  <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 px-3 py-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide ${methodEndpointPillClasses(activeOperation.method)}`}
                      >
                        {activeOperation.method}
                      </span>
                      <div className="min-w-0 flex-1 text-[13px] text-ink">
                        <HighlightedPath path={activeOperation.path} />
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            "endpoint-path",
                            `${activeBaseUrl}${activeOperation.path}`,
                          )
                        }
                        title="Copy endpoint URL"
                        aria-label="Copy endpoint URL"
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-faint transition hover:bg-surface-muted hover:text-ink"
                      >
                        {copiedId === "endpoint-path" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setTryItOpen((prev) => !prev)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover"
                    >
                      {tryItOpen ? (
                        <>
                          <X className="h-3.5 w-3.5" />
                          Close
                        </>
                      ) : (
                        <>
                          <Play className="h-3 w-3 fill-current" />
                          Try it
                        </>
                      )}
                    </button>
                  </div>

                  {/* Deprecated Notice (only if deprecated) */}
                  {activeOperation.deprecated ? (
                    <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Deprecated endpoint. Migrate clients to the current replacement route.
                      </span>
                    </div>
                  ) : null}

                  {/* Concise Description */}
                  {activeOperation.description ? (
                    <p className="mt-4 text-sm leading-relaxed text-muted">
                      <InlineCodeText text={activeOperation.description} />
                    </p>
                  ) : null}

                  {/* Quiet Technical Footnote (only when applicable) */}
                  {quietMetaItems.length > 0 ? (
                    <p className="mt-2.5 text-xs text-faint">
                      {quietMetaItems.join("  ·  ")}
                    </p>
                  ) : null}

                  {/* Inline Interactive Try-It Panel (ONLY when Try it is toggled ON) */}
                  {tryItOpen ? (
                    <InlineTryItPanel
                      operation={activeOperation}
                      auth={auth}
                      playground={playground}
                      onOpenAuthPopover={() => setAuthPopoverOpen(true)}
                    />
                  ) : null}

                  {/* REQUEST SECTION */}
                  <section className="mt-8 space-y-4">
                    <h2 className="text-base font-semibold text-ink">Request</h2>

                    <ParameterListCard
                      title="Path Params"
                      params={activeOperation.pathParams}
                    />
                    <ParameterListCard
                      title="Query Params"
                      params={activeOperation.queryParams}
                    />
                    <ParameterListCard
                      title="Headers"
                      params={activeOperation.headerParams}
                    />

                    {activeOperation.hasRequestBody ? (
                      <SchemaExplorer
                        schema={activeOperation.requestSchema}
                        schemas={parsed.schemas}
                        title="Body Params"
                        contentType={
                          activeOperation.requestContentType || "application/json"
                        }
                        emptyMessage="Optional JSON request payload."
                      />
                    ) : null}

                    {activeOperation.parameters.length === 0 &&
                    !activeOperation.hasRequestBody ? (
                      <p className="text-xs text-muted">
                        No request parameters required.
                      </p>
                    ) : null}
                  </section>

                  {/* RESPONSES SECTION */}
                  <section className="mt-9 space-y-4 pb-8">
                    <h2 className="text-base font-semibold text-ink">Responses</h2>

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
                            const reason = httpStatusReason(res.status);
                            const dotClass =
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
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs font-medium transition ${
                                  isSelected
                                    ? "border-line bg-surface-muted text-ink"
                                    : "border-transparent text-muted hover:bg-surface-muted/60 hover:text-ink"
                                }`}
                              >
                                <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                                <span>{res.status}</span>
                                {reason ? (
                                  <span className="font-sans text-[11.5px] font-normal text-muted">
                                    {reason}
                                  </span>
                                ) : null}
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
                              contentType={activeResponse.contentType}
                              emptyMessage="No response body schema defined for this status code."
                            />
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <p className="text-xs text-muted">
                        No responses defined for this endpoint.
                      </p>
                    )}
                  </section>

                  {/* Minimal Previous / Next Footer */}
                  {siblingNav.prev || siblingNav.next ? (
                    <div className="flex items-center justify-between gap-4 border-t border-line pt-5 pb-6">
                      {siblingNav.prev ? (
                        <button
                          type="button"
                          onClick={() =>
                            siblingNav.prev && selectOperation(siblingNav.prev)
                          }
                          className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted transition hover:text-ink"
                        >
                          <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{siblingNav.prev.summary}</span>
                        </button>
                      ) : (
                        <span />
                      )}
                      {siblingNav.next ? (
                        <button
                          type="button"
                          onClick={() =>
                            siblingNav.next && selectOperation(siblingNav.next)
                          }
                          className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted transition hover:text-ink"
                        >
                          <span className="truncate">{siblingNav.next.summary}</span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                        </button>
                      ) : (
                        <span />
                      )}
                    </div>
                  ) : null}
                </div>
              ) : (
                <GettingStartedArticle
                  docId={selectedDocId ?? "introduction"}
                  brandName={brand.short_name}
                  baseUrl={activeBaseUrl}
                  onSelectAuthPopover={() => setAuthPopoverOpen(true)}
                  onCopyPage={(md) => void handleCopy("copy-guide", md)}
                  copied={copiedId === "copy-guide"}
                />
              )}
            </main>

            {/* RIGHT STICKY DARK CODE COLUMN (Two Stacked Slate Cards) */}
            <aside className="w-full shrink-0 xl:sticky xl:top-7 xl:w-[420px] 2xl:w-[460px]">
              {activeOperation ? (
                <EndpointCodeColumn
                  operation={activeOperation}
                  schemas={parsed.schemas}
                  baseUrl={activeBaseUrl}
                  brandDomain={brand.domain}
                  auth={auth}
                  selectedResponseStatus={selectedResponseStatus}
                  onSelectResponseStatus={setSelectedResponseStatus}
                  playground={playground}
                />
              ) : (
                <GuideCodeColumn
                  docId={selectedDocId ?? "introduction"}
                  baseUrl={activeBaseUrl}
                  auth={auth}
                />
              )}
            </aside>
          </div>
        </div>
      </div>

      {/* CMD+K SEARCH COMMAND PALETTE */}
      {cmdOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-[10vh] backdrop-blur-xs"
          onClick={() => setCmdOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search API endpoints"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
          >
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <Search className="h-4 w-4 shrink-0 text-faint" />
              <input
                ref={cmdInputRef}
                type="text"
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                onKeyDown={handleCmdKeyDown}
                placeholder={`Search ${parsed.operationCount.toLocaleString()} endpoints...`}
                className="flex-1 bg-transparent text-sm text-ink placeholder:text-faint focus:outline-none"
              />
              {cmdQuery ? (
                <button
                  type="button"
                  onClick={() => setCmdQuery("")}
                  aria-label="Clear search"
                  className="rounded p-1 text-faint hover:bg-surface-muted hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
              <kbd className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[10px] text-faint">
                ESC
              </kbd>
            </div>

            <div
              ref={cmdListRef}
              className="max-h-[55vh] overflow-y-auto p-1.5 space-y-0.5"
            >
              {commandResults.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-xs font-medium text-ink">
                    No matching endpoints for &ldquo;{cmdQuery}&rdquo;
                  </p>
                  <p className="mt-1 text-[11.5px] text-muted">
                    Search by HTTP method, path, title, or tag.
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
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition ${
                        highlighted
                          ? "bg-surface-muted text-ink"
                          : "text-muted hover:bg-surface-muted/60"
                      }`}
                    >
                      <span
                        className={`w-[42px] shrink-0 rounded border px-1 py-0.5 text-center font-mono text-[10px] font-semibold ${methodMicroBadgeClasses(op.method)}`}
                      >
                        {shortMethodLabel(op.method)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-ink">
                          {op.summary}
                        </div>
                        <div className="truncate font-mono text-[11px] text-faint">
                          {op.path}
                        </div>
                      </div>
                      <span className="hidden shrink-0 text-[11px] text-faint sm:inline">
                        {op.tag}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-line bg-bg/50 px-4 py-2 text-[11px] text-faint">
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
                  select
                </span>
              </div>
              <span className="font-mono">{commandResults.length} results</span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
