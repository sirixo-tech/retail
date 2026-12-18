"use client";

export type ObservabilityLevel = "fatal" | "error" | "warning" | "info" | "debug";

export interface ObservabilityContext {
  app: string;
  release?: string;
  environment?: string;
  route?: string;
  tenantSlug?: string | null;
}

export interface ObservabilityInitOptions extends Partial<ObservabilityContext> {
  dsn?: string | null;
}

export interface ObservabilityCaptureContext {
  app?: string;
  route?: string;
  tenantSlug?: string | null;
  level?: ObservabilityLevel;
  digest?: string;
  boundary?: string;
  tags?: Record<string, string | number | boolean | null | undefined>;
  extra?: Record<string, unknown>;
}

export interface ObservabilityBreadcrumb {
  category: string;
  message: string;
  level?: ObservabilityLevel;
  data?: Record<string, unknown>;
  timestamp?: string;
}

interface ParsedSentryDsn {
  dsn: string;
  publicKey: string;
  envelopeUrl: string;
}

const REDACT_KEY_RE =
  /(password|passcode|pin|token|secret|authorization|cookie|otp|card|cvv|pan|aadhaar|bank|email|phone|mobile|ssn|gstin)/i;

const MAX_BREADCRUMBS = 30;
const DEDUPE_WINDOW_MS = 3_000;

let activeDsn: string | null = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() || null;
let globalContext: ObservabilityContext = {
  app: "web",
  release: process.env.NEXT_PUBLIC_APP_RELEASE?.trim() || "retail-web",
  environment:
    process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT?.trim() ||
    process.env.NODE_ENV ||
    "production",
  route: undefined,
  tenantSlug: null,
};
const breadcrumbs: ObservabilityBreadcrumb[] = [];
const recentFingerprints = new Map<string, number>();

export function parseSentryDsn(rawDsn: string | null | undefined): ParsedSentryDsn | null {
  const dsn = rawDsn?.trim();
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const segments = url.pathname.split("/").filter(Boolean);
    const projectId = segments.pop();
    if (!publicKey || !projectId || !url.host) return null;
    const pathPrefix = segments.length > 0 ? `/${segments.join("/")}` : "";
    const envelopeUrl = `${url.protocol}//${url.host}${pathPrefix}/api/${projectId}/envelope/?sentry_key=${encodeURIComponent(publicKey)}&sentry_version=7&sentry_client=retail-web/1.0.0`;
    return { dsn, publicKey, envelopeUrl };
  } catch {
    return null;
  }
}

function generateEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  let out = "";
  for (let i = 0; i < 32; i++) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}

function scrubString(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/([?&](?:token|key|secret|password|otp|code|auth|session)=)[^&\s]+/gi, "$1[REDACTED]")
    .slice(0, 2_000);
}

function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => scrubValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (REDACT_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = scrubValue(val, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function resolveSafeRoute(explicitRoute?: string): string | undefined {
  const candidate =
    explicitRoute ||
    globalContext.route ||
    (typeof window !== "undefined" ? window.location.pathname : undefined);
  if (!candidate) return undefined;
  return candidate.split("?")[0]?.split("#")[0]?.slice(0, 256);
}

function parseStackFrames(stack?: string): Array<{ filename: string; function: string; lineno?: number; colno?: number }> {
  if (!stack) return [];
  const lines = stack.split("\n").slice(1, 25);
  const frames: Array<{ filename: string; function: string; lineno?: number; colno?: number }> = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const chromeMatch = line.match(/^at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?$/);
    if (chromeMatch) {
      frames.push({
        function: chromeMatch[1] || "<anonymous>",
        filename: scrubString(chromeMatch[2].split("?")[0] || "<unknown>"),
        lineno: Number(chromeMatch[3]),
        colno: Number(chromeMatch[4]),
      });
      continue;
    }
    const firefoxMatch = line.match(/^(.*)@(.+?):(\d+):(\d+)$/);
    if (firefoxMatch) {
      frames.push({
        function: firefoxMatch[1] || "<anonymous>",
        filename: scrubString(firefoxMatch[2].split("?")[0] || "<unknown>"),
        lineno: Number(firefoxMatch[3]),
        colno: Number(firefoxMatch[4]),
      });
    }
  }
  return frames.reverse();
}

function isDuplicate(fingerprint: string): boolean {
  const now = Date.now();
  const prev = recentFingerprints.get(fingerprint);
  if (prev && now - prev < DEDUPE_WINDOW_MS) {
    return true;
  }
  recentFingerprints.set(fingerprint, now);
  if (recentFingerprints.size > 64) {
    for (const [key, ts] of recentFingerprints) {
      if (now - ts >= DEDUPE_WINDOW_MS) {
        recentFingerprints.delete(key);
      }
    }
  }
  return false;
}

function dispatchEnvelope(parsed: ParsedSentryDsn, eventPayload: Record<string, unknown>, eventId: string): void {
  if (typeof fetch !== "function") return;
  const header = JSON.stringify({
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn: parsed.dsn,
    sdk: { name: "retail.web", version: "1.0.0" },
  });
  const itemHeader = JSON.stringify({
    type: "event",
    content_type: "application/json",
  });
  const body = `${header}\n${itemHeader}\n${JSON.stringify(eventPayload)}`;

  void fetch(parsed.envelopeUrl, {
    method: "POST",
    mode: "cors",
    credentials: "omit",
    keepalive: true,
    headers: {
      "Content-Type": "text/plain;charset=UTF-8",
    },
    body,
  }).catch(() => {
    // Telemetry failures must never impact application UX.
  });
}

function buildBaseEvent(
  eventId: string,
  level: ObservabilityLevel,
  context?: ObservabilityCaptureContext,
): Record<string, unknown> {
  const app = context?.app || globalContext.app || "web";
  const route = resolveSafeRoute(context?.route);
  const tenantSlug =
    context?.tenantSlug !== undefined ? context.tenantSlug : globalContext.tenantSlug;

  const tags: Record<string, string> = {
    app,
  };
  if (route) tags.route = route;
  if (tenantSlug) tags.tenantSlug = tenantSlug;
  if (context?.boundary) tags.boundary = context.boundary;
  if (context?.digest) tags.errorDigest = context.digest;
  if (context?.tags) {
    for (const [k, v] of Object.entries(context.tags)) {
      if (v !== null && v !== undefined && !REDACT_KEY_RE.test(k)) {
        tags[k] = scrubString(String(v)).slice(0, 200);
      }
    }
  }

  const extra = context?.extra ? (scrubValue(context.extra) as Record<string, unknown>) : undefined;

  return {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level,
    environment: globalContext.environment || "production",
    release: globalContext.release || "retail-web",
    tags,
    ...(extra && Object.keys(extra).length > 0 ? { extra } : {}),
    ...(route ? { request: { url: route } } : {}),
    ...(breadcrumbs.length > 0 ? { breadcrumbs: { values: [...breadcrumbs] } } : {}),
  };
}

export function initObservability(options: ObservabilityInitOptions = {}): void {
  if (options.dsn !== undefined) {
    activeDsn = options.dsn?.trim() || null;
  } else if (!activeDsn && process.env.NEXT_PUBLIC_SENTRY_DSN) {
    activeDsn = process.env.NEXT_PUBLIC_SENTRY_DSN.trim() || null;
  }
  setObservabilityContext({
    app: options.app ?? globalContext.app,
    release: options.release ?? globalContext.release,
    environment: options.environment ?? globalContext.environment,
    route: options.route ?? globalContext.route,
    tenantSlug: options.tenantSlug ?? globalContext.tenantSlug,
  });
}

export function setObservabilityContext(context: Partial<ObservabilityContext>): void {
  globalContext = {
    ...globalContext,
    ...context,
  };
}

export function addObservabilityBreadcrumb(breadcrumb: ObservabilityBreadcrumb): void {
  breadcrumbs.push({
    category: breadcrumb.category.slice(0, 64),
    message: scrubString(breadcrumb.message).slice(0, 512),
    level: breadcrumb.level ?? "info",
    ...(breadcrumb.data ? { data: scrubValue(breadcrumb.data) as Record<string, unknown> } : {}),
    timestamp: breadcrumb.timestamp ?? new Date().toISOString(),
  });
  if (breadcrumbs.length > MAX_BREADCRUMBS) {
    breadcrumbs.splice(0, breadcrumbs.length - MAX_BREADCRUMBS);
  }
}

export function captureException(
  error: unknown,
  context?: ObservabilityCaptureContext,
): string | null {
  const errObj =
    error instanceof Error
      ? error
      : new Error(typeof error === "string" ? error : "Unknown runtime error");
  const typeName = errObj.name || "Error";
  const message = scrubString(errObj.message || "Unhandled error");
  const digest =
    context?.digest ||
    (typeof (error as { digest?: unknown })?.digest === "string"
      ? (error as { digest: string }).digest
      : undefined);

  const fingerprint = `exc:${typeName}:${message}:${digest ?? ""}:${resolveSafeRoute(context?.route) ?? ""}`;
  if (isDuplicate(fingerprint)) {
    return null;
  }

  const parsed = parseSentryDsn(activeDsn);
  if (!parsed) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[observability] captureException (DSN unset)", {
        app: context?.app || globalContext.app,
        route: resolveSafeRoute(context?.route),
        tenantSlug:
          context?.tenantSlug !== undefined ? context.tenantSlug : globalContext.tenantSlug,
        type: typeName,
        message,
        digest,
      });
    }
    return null;
  }

  const eventId = generateEventId();
  const frames = parseStackFrames(errObj.stack);
  const payload = {
    ...buildBaseEvent(eventId, context?.level ?? "error", { ...context, digest }),
    exception: {
      values: [
        {
          type: typeName,
          value: message,
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  };

  dispatchEnvelope(parsed, payload, eventId);
  return eventId;
}

export function captureMessage(
  message: string,
  level: ObservabilityLevel = "info",
  context?: ObservabilityCaptureContext,
): string | null {
  const cleanMessage = scrubString(message);
  const fingerprint = `msg:${level}:${cleanMessage}:${resolveSafeRoute(context?.route) ?? ""}`;
  if (isDuplicate(fingerprint)) {
    return null;
  }

  const parsed = parseSentryDsn(activeDsn);
  if (!parsed) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[observability] captureMessage (DSN unset)", {
        app: context?.app || globalContext.app,
        route: resolveSafeRoute(context?.route),
        level,
        message: cleanMessage,
      });
    }
    return null;
  }

  const eventId = generateEventId();
  const payload = {
    ...buildBaseEvent(eventId, level, context),
    message: { formatted: cleanMessage },
  };

  dispatchEnvelope(parsed, payload, eventId);
  return eventId;
}
