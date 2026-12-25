"use client";

import { confirmAction } from "@selfx/ui";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Wand2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatBytes,
  generateUuidV4,
  httpStatusReason,
  resolveStatusTone,
  synthesizeExampleFromSchema,
  type GettingStartedDocId,
  type OpenApiSchema,
  type StudioAuthState,
  type StudioOperation,
} from "./reference-types";
import {
  buildFullRequestUrl,
  generateSdkSnippet,
  REQUEST_LANGUAGE_TABS,
  resolveCodeLanguage,
  SHELL_VARIANTS,
  tokenizeCodeLine,
  type CodeLanguage,
  type CodeToken,
  type RequestLanguageTab,
  type ShellVariant,
} from "./sdk-generators";

export interface KeyValueRow {
  id: string;
  key: string;
  value: string;
}

export interface LiveResponseState {
  ok: boolean;
  status: number;
  statusText: string;
  latencyMs: number;
  sizeBytes: number;
  headers: Array<[string, string]>;
  bodyRaw: string;
  bodyFormatted: string;
  isJson: boolean;
  errorMessage: string | null;
  requestedUrl: string;
}

function tokenClass(kind: CodeToken["kind"]): string {
  switch (kind) {
    case "keyword":
      return "text-orange-400";
    case "string":
      return "text-emerald-300";
    case "number":
      return "text-amber-300";
    case "key":
      return "text-sky-300";
    case "flag":
      return "text-violet-300";
    case "type":
      return "text-cyan-300";
    case "comment":
      return "text-slate-500 italic";
    default:
      return "text-slate-200";
  }
}

export function SyntaxCodeBlock({
  code,
  language,
  maxHeightClass = "max-h-[360px]",
}: {
  code: string;
  language: CodeLanguage;
  maxHeightClass?: string;
}) {
  const lines = useMemo(() => code.split("\n"), [code]);
  return (
    <div
      className={`overflow-auto ${maxHeightClass} font-mono text-[12px] leading-[1.65]`}
    >
      <pre className="px-4 py-3.5 text-slate-200">
        <code>
          {lines.map((line, lineIdx) => {
            const tokens = tokenizeCodeLine(line, language);
            return (
              <div key={lineIdx} className="whitespace-pre">
                {tokens.length === 0
                  ? " "
                  : tokens.map((tok, tokIdx) => (
                      <span key={tokIdx} className={tokenClass(tok.kind)}>
                        {tok.value}
                      </span>
                    ))}
              </div>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

function readXsrfCookie(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("XSRF-TOKEN="));
  return match ? decodeURIComponent(match.slice("XSRF-TOKEN=".length)) : "";
}

function isSameOriginUrl(targetUrl: string): boolean {
  if (typeof window === "undefined") return true;
  try {
    const parsed = new URL(targetUrl, window.location.origin);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

export interface EndpointPlaygroundController {
  pathValues: Record<string, string>;
  setPathValue: (name: string, value: string) => void;
  queryValues: Record<string, string>;
  setQueryValue: (name: string, value: string) => void;
  customQueries: KeyValueRow[];
  addCustomQuery: () => void;
  updateCustomQuery: (id: string, field: "key" | "value", value: string) => void;
  removeCustomQuery: (id: string) => void;
  customHeaders: KeyValueRow[];
  addCustomHeader: () => void;
  updateCustomHeader: (id: string, field: "key" | "value", value: string) => void;
  removeCustomHeader: (id: string) => void;
  bodyJson: string;
  setBodyJson: (value: string) => void;
  defaultBodyExample: string;
  mergedQueryValues: Record<string, string>;
  mergedCustomHeaders: Record<string, string>;
  resolvedUrl: string;
  jsonValidation: { valid: boolean; message: string | null };
  sending: boolean;
  validationError: string | null;
  liveResponse: LiveResponseState | null;
  clearLiveResponse: () => void;
  handleFormatJson: () => void;
  handleResetBody: () => void;
  handleSendRequest: () => Promise<void>;
  handleAbortRequest: () => void;
}

export function useEndpointPlayground(params: {
  operation: StudioOperation | null;
  schemas: Record<string, OpenApiSchema>;
  baseUrl: string;
  brandDomain: string;
  auth: StudioAuthState;
}): EndpointPlaygroundController {
  const { operation, schemas, baseUrl, brandDomain, auth } = params;

  const [pathValues, setPathValues] = useState<Record<string, string>>({});
  const [queryValues, setQueryValues] = useState<Record<string, string>>({});
  const [customQueries, setCustomQueries] = useState<KeyValueRow[]>([]);
  const [customHeaders, setCustomHeaders] = useState<KeyValueRow[]>([]);
  const [bodyJson, setBodyJson] = useState<string>("");
  const [sending, setSending] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [liveResponse, setLiveResponse] = useState<LiveResponseState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const defaultBodyExample = useMemo(() => {
    if (!operation || !operation.hasRequestBody) return "";
    if (!operation.requestSchema) return "{\n  \n}";
    const sample = synthesizeExampleFromSchema(operation.requestSchema, schemas, {
      brandDomain,
      maxDepth: 5,
    });
    return JSON.stringify(sample ?? {}, null, 2);
  }, [operation, schemas, brandDomain]);

  useEffect(() => {
    abortRef.current?.abort();
    setSending(false);
    setValidationError(null);
    setLiveResponse(null);

    if (!operation) {
      setPathValues({});
      setQueryValues({});
      setCustomQueries([]);
      setCustomHeaders([]);
      setBodyJson("");
      return;
    }

    const initPath: Record<string, string> = {};
    for (const p of operation.pathParams) {
      initPath[p.name] = "";
    }
    setPathValues(initPath);

    const initQuery: Record<string, string> = {};
    for (const q of operation.queryParams) {
      initQuery[q.name] = "";
    }
    setQueryValues(initQuery);
    setCustomQueries([]);
    setCustomHeaders([]);
    setBodyJson(defaultBodyExample);
  }, [operation?.id, operation, defaultBodyExample]);

  const mergedQueryValues = useMemo(() => {
    const combined: Record<string, string> = { ...queryValues };
    for (const row of customQueries) {
      if (row.key.trim()) {
        combined[row.key.trim()] = row.value;
      }
    }
    return combined;
  }, [queryValues, customQueries]);

  const mergedCustomHeaders = useMemo(() => {
    const combined: Record<string, string> = {};
    for (const row of customHeaders) {
      if (row.key.trim() && row.value.trim()) {
        combined[row.key.trim()] = row.value.trim();
      }
    }
    return combined;
  }, [customHeaders]);

  const resolvedUrl = useMemo(() => {
    if (!operation) return baseUrl;
    return buildFullRequestUrl(baseUrl, operation.path, pathValues, mergedQueryValues);
  }, [baseUrl, operation, pathValues, mergedQueryValues]);

  const jsonValidation = useMemo(() => {
    if (!operation?.hasRequestBody || !bodyJson.trim()) {
      return { valid: true, message: null as string | null };
    }
    try {
      JSON.parse(bodyJson);
      return { valid: true, message: null as string | null };
    } catch (err) {
      return {
        valid: false,
        message: err instanceof Error ? err.message : "Invalid JSON",
      };
    }
  }, [operation?.hasRequestBody, bodyJson]);

  const handleFormatJson = useCallback(() => {
    if (!bodyJson.trim()) return;
    try {
      const parsed = JSON.parse(bodyJson);
      setBodyJson(JSON.stringify(parsed, null, 2));
      setValidationError(null);
    } catch (err) {
      setValidationError(
        err instanceof Error ? `Cannot format JSON: ${err.message}` : "Invalid JSON syntax.",
      );
    }
  }, [bodyJson]);

  const handleResetBody = useCallback(() => {
    setBodyJson(defaultBodyExample);
    setValidationError(null);
  }, [defaultBodyExample]);

  const handleAbortRequest = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleSendRequest = useCallback(async () => {
    if (!operation) return;
    setValidationError(null);

    const missingPaths = operation.pathParams
      .filter((p) => p.required && !(pathValues[p.name] ?? "").trim())
      .map((p) => `{${p.name}}`);

    if (missingPaths.length > 0) {
      setValidationError(`Fill required path parameters first: ${missingPaths.join(", ")}`);
      return;
    }

    const shouldSendBody =
      operation.method === "POST" ||
      operation.method === "PUT" ||
      operation.method === "PATCH";

    if (shouldSendBody && bodyJson.trim()) {
      try {
        JSON.parse(bodyJson);
      } catch (err) {
        setValidationError(
          err instanceof Error ? `Invalid JSON payload: ${err.message}` : "Invalid JSON payload.",
        );
        return;
      }
    }

    if (operation.method === "DELETE") {
      const confirmed = await confirmAction({
        title: "Confirm DELETE request",
        message: `You are about to send a live DELETE request to:\n${resolvedUrl}\n\nThis may permanently remove or revoke live records on the target server.`,
        confirmLabel: "Send DELETE",
        cancelLabel: "Cancel",
        tone: "danger",
      });
      if (!confirmed) return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSending(true);

    const sameOrigin = isSameOriginUrl(resolvedUrl);
    const headers: Record<string, string> = {
      Accept: "application/json",
    };

    if (shouldSendBody && bodyJson.trim()) {
      headers["Content-Type"] = operation.requestContentType || "application/json";
    }

    if (auth.bearerToken.trim()) {
      headers["Authorization"] = `Bearer ${auth.bearerToken.trim()}`;
    }

    if (auth.storeId.trim()) {
      headers["X-Store-Id"] = auth.storeId.trim();
    }

    if (auth.idempotencyKey.trim()) {
      headers["Idempotency-Key"] = auth.idempotencyKey.trim();
    } else if (operation.isIdempotent && auth.autoIdempotency) {
      headers["Idempotency-Key"] = generateUuidV4();
    }

    for (const [k, v] of Object.entries(mergedCustomHeaders)) {
      headers[k] = v;
    }

    if (sameOrigin) {
      const xsrf = readXsrfCookie();
      if (xsrf) {
        headers["X-XSRF-TOKEN"] = xsrf;
      }
    }

    const started = performance.now();
    try {
      const response = await fetch(resolvedUrl, {
        method: operation.method,
        credentials: sameOrigin ? "include" : "omit",
        headers,
        body: shouldSendBody && bodyJson.trim() ? bodyJson : undefined,
        signal: controller.signal,
      });

      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const rawText = await response.text();
      const sizeBytes = new TextEncoder().encode(rawText).length;

      const respHeaders: Array<[string, string]> = [];
      response.headers.forEach((v, k) => respHeaders.push([k, v]));
      respHeaders.sort((a, b) => a[0].localeCompare(b[0]));

      let isJson = false;
      let bodyFormatted = rawText;
      if (rawText.trim()) {
        try {
          const parsed = JSON.parse(rawText);
          bodyFormatted = JSON.stringify(parsed, null, 2);
          isJson = true;
        } catch {
          isJson = false;
        }
      }

      setLiveResponse({
        ok: response.ok,
        status: response.status,
        statusText: response.statusText || httpStatusReason(String(response.status)) || (response.ok ? "OK" : "Error"),
        latencyMs,
        sizeBytes,
        headers: respHeaders,
        bodyRaw: rawText,
        bodyFormatted,
        isJson,
        errorMessage: null,
        requestedUrl: resolvedUrl,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") {
        setSending(false);
        return;
      }
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const message =
        err instanceof Error
          ? err.message
          : "Network request failed (check CORS or server availability).";
      setLiveResponse({
        ok: false,
        status: 0,
        statusText: "Network Error",
        latencyMs,
        sizeBytes: 0,
        headers: [],
        bodyRaw: "",
        bodyFormatted: "",
        isJson: false,
        errorMessage: message,
        requestedUrl: resolvedUrl,
      });
    } finally {
      setSending(false);
    }
  }, [operation, pathValues, bodyJson, resolvedUrl, auth, mergedCustomHeaders]);

  return {
    pathValues,
    setPathValue: (name, value) =>
      setPathValues((prev) => ({ ...prev, [name]: value })),
    queryValues,
    setQueryValue: (name, value) =>
      setQueryValues((prev) => ({ ...prev, [name]: value })),
    customQueries,
    addCustomQuery: () =>
      setCustomQueries((prev) => [...prev, { id: generateUuidV4(), key: "", value: "" }]),
    updateCustomQuery: (id, field, value) =>
      setCustomQueries((prev) =>
        prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
      ),
    removeCustomQuery: (id) =>
      setCustomQueries((prev) => prev.filter((row) => row.id !== id)),
    customHeaders,
    addCustomHeader: () =>
      setCustomHeaders((prev) => [...prev, { id: generateUuidV4(), key: "", value: "" }]),
    updateCustomHeader: (id, field, value) =>
      setCustomHeaders((prev) =>
        prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
      ),
    removeCustomHeader: (id) =>
      setCustomHeaders((prev) => prev.filter((row) => row.id !== id)),
    bodyJson,
    setBodyJson,
    defaultBodyExample,
    mergedQueryValues,
    mergedCustomHeaders,
    resolvedUrl,
    jsonValidation,
    sending,
    validationError,
    liveResponse,
    clearLiveResponse: () => setLiveResponse(null),
    handleFormatJson,
    handleResetBody,
    handleSendRequest,
    handleAbortRequest,
  };
}

/**
 * Compact inline interactive request builder rendered inside the center column
 * ONLY when the user toggles "Try it" ON.
 */
export function InlineTryItPanel({
  operation,
  auth,
  playground,
  onOpenAuthPopover,
}: {
  operation: StudioOperation;
  auth: StudioAuthState;
  playground: EndpointPlaygroundController;
  onOpenAuthPopover: () => void;
}) {
  const activeHeaders = useMemo(() => {
    const items: Array<{ key: string; value: string }> = [];
    const sameOrigin = isSameOriginUrl(playground.resolvedUrl);
    if (auth.bearerToken.trim()) {
      const t = auth.bearerToken.trim();
      const masked = t.length > 10 ? `${t.slice(0, 5)}••••${t.slice(-4)}` : "••••••••";
      items.push({ key: "Authorization", value: `Bearer ${masked}` });
    } else if (sameOrigin && !operation.isPublic) {
      items.push({ key: "Cookie", value: "Session cookie + X-XSRF-TOKEN" });
    }
    if (auth.storeId.trim()) {
      items.push({ key: "X-Store-Id", value: auth.storeId.trim() });
    }
    if (auth.idempotencyKey.trim()) {
      items.push({ key: "Idempotency-Key", value: auth.idempotencyKey.trim() });
    } else if (operation.isIdempotent && auth.autoIdempotency) {
      items.push({ key: "Idempotency-Key", value: "Auto UUIDv4" });
    }
    return items;
  }, [auth, operation.isIdempotent, operation.isPublic, playground.resolvedUrl]);

  return (
    <div className="mt-5 rounded-xl border border-line bg-bg/40 p-4 space-y-4">
      {/* Path Parameters */}
      {operation.pathParams.length > 0 ? (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-ink">Path Params</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {operation.pathParams.map((param) => (
              <label key={param.name} className="block space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-medium text-sky-600 dark:text-sky-400">
                    {param.name}
                  </span>
                  <span className="text-[11px] font-medium text-orange-600 dark:text-orange-400">
                    required
                  </span>
                </div>
                <input
                  type="text"
                  value={playground.pathValues[param.name] ?? ""}
                  onChange={(e) => playground.setPathValue(param.name, e.target.value)}
                  placeholder={
                    param.schema.format === "uuid"
                      ? "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09"
                      : `Enter ${param.name}`
                  }
                  className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </label>
            ))}
          </div>
        </div>
      ) : null}

      {/* Query Parameters */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-ink">Query Params</span>
          <button
            type="button"
            onClick={playground.addCustomQuery}
            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted transition hover:text-ink"
          >
            <Plus className="h-3 w-3" />
            Add param
          </button>
        </div>

        {operation.queryParams.map((param) => (
          <div key={param.name} className="grid grid-cols-5 gap-2">
            <div className="col-span-2 flex items-center rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-sky-600 dark:text-sky-400 truncate">
              {param.name}
            </div>
            <input
              type="text"
              value={playground.queryValues[param.name] ?? ""}
              onChange={(e) => playground.setQueryValue(param.name, e.target.value)}
              placeholder={param.schema.format || "value"}
              className="col-span-3 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
            />
          </div>
        ))}

        {playground.customQueries.map((row) => (
          <div key={row.id} className="flex items-center gap-1.5">
            <input
              type="text"
              value={row.key}
              onChange={(e) => playground.updateCustomQuery(row.id, "key", e.target.value)}
              placeholder="key"
              className="w-2/5 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
            />
            <input
              type="text"
              value={row.value}
              onChange={(e) => playground.updateCustomQuery(row.id, "value", e.target.value)}
              placeholder="value"
              className="flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => playground.removeCustomQuery(row.id)}
              aria-label="Remove query param"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:text-rose-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* Headers */}
      <div className="space-y-2 border-t border-line/70 pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">Headers</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenAuthPopover}
              className="text-[11.5px] font-medium text-muted transition hover:text-ink"
            >
              Auth settings
            </button>
            <button
              type="button"
              onClick={playground.addCustomHeader}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted transition hover:text-ink"
            >
              <Plus className="h-3 w-3" />
              Add header
            </button>
          </div>
        </div>

        {activeHeaders.length > 0 ? (
          <div className="space-y-1">
            {activeHeaders.map((h) => (
              <div
                key={h.key}
                className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-surface px-2.5 py-1.5 font-mono text-[11.5px]"
              >
                <span className="text-sky-600 dark:text-sky-400">{h.key}</span>
                <span className="truncate text-muted">{h.value}</span>
              </div>
            ))}
          </div>
        ) : null}

        {playground.customHeaders.map((row) => (
          <div key={row.id} className="flex items-center gap-1.5">
            <input
              type="text"
              value={row.key}
              onChange={(e) => playground.updateCustomHeader(row.id, "key", e.target.value)}
              placeholder="Header-Name"
              className="w-2/5 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
            />
            <input
              type="text"
              value={row.value}
              onChange={(e) => playground.updateCustomHeader(row.id, "value", e.target.value)}
              placeholder="value"
              className="flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => playground.removeCustomHeader(row.id)}
              aria-label="Remove header"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:text-rose-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* JSON Request Body Editor */}
      {operation.hasRequestBody ? (
        <div className="space-y-1.5 border-t border-line/70 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-ink">Body</span>
              {playground.bodyJson.trim() ? (
                playground.jsonValidation.valid ? (
                  <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    Valid JSON
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Invalid JSON
                  </span>
                )
              ) : null}
            </div>
            <div className="flex items-center gap-2 text-[11.5px] text-muted">
              <button
                type="button"
                onClick={playground.handleFormatJson}
                className="inline-flex items-center gap-1 transition hover:text-ink"
              >
                <Wand2 className="h-3 w-3" />
                Format
              </button>
              <button
                type="button"
                onClick={playground.handleResetBody}
                className="inline-flex items-center gap-1 transition hover:text-ink"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            </div>
          </div>
          <textarea
            value={playground.bodyJson}
            onChange={(e) => playground.setBodyJson(e.target.value)}
            spellCheck={false}
            rows={7}
            placeholder="{}"
            className="w-full resize-y rounded-lg border border-line bg-surface p-3 font-mono text-xs leading-relaxed text-ink placeholder:text-faint focus:border-accent focus:outline-none"
          />
          {!playground.jsonValidation.valid && playground.jsonValidation.message ? (
            <p className="text-[11.5px] text-rose-600 dark:text-rose-400">
              {playground.jsonValidation.message}
            </p>
          ) : null}
        </div>
      ) : null}

      {playground.validationError ? (
        <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{playground.validationError}</span>
        </div>
      ) : null}

      {/* Execution Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-3">
        <span
          className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-faint"
          title={playground.resolvedUrl}
        >
          {playground.resolvedUrl}
        </span>
        <div className="flex items-center gap-2">
          {playground.sending ? (
            <button
              type="button"
              onClick={playground.handleAbortRequest}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition hover:bg-surface-muted"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void playground.handleSendRequest()}
            disabled={playground.sending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover disabled:opacity-60"
          >
            {playground.sending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Sending...
              </>
            ) : (
              <>
                <Send className="h-3.5 w-3.5" />
                Send Request
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Right sticky dark code cards ("Request" + "Response") matching the Apidog 3-pane aesthetic.
 */
export function EndpointCodeColumn({
  operation,
  schemas,
  baseUrl,
  brandDomain,
  auth,
  selectedResponseStatus,
  onSelectResponseStatus,
  playground,
}: {
  operation: StudioOperation;
  schemas: Record<string, OpenApiSchema>;
  baseUrl: string;
  brandDomain: string;
  auth: StudioAuthState;
  selectedResponseStatus: string;
  onSelectResponseStatus: (status: string) => void;
  playground: EndpointPlaygroundController;
}) {
  const [langTab, setLangTab] = useState<RequestLanguageTab>("shell");
  const [shellVariant, setShellVariant] = useState<ShellVariant>("curl");
  const [responseDropdownOpen, setResponseDropdownOpen] = useState(false);
  const [liveTab, setLiveTab] = useState<"body" | "headers">("body");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setResponseDropdownOpen(false);
    setLiveTab("body");
  }, [operation.id]);

  useEffect(() => {
    if (!responseDropdownOpen) return;
    function onOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setResponseDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [responseDropdownOpen]);

  const activeCodeLang = resolveCodeLanguage(langTab, shellVariant);

  const sdkSnippet = useMemo(
    () =>
      generateSdkSnippet(activeCodeLang, {
        operation,
        baseUrl,
        pathValues: playground.pathValues,
        queryValues: playground.mergedQueryValues,
        customHeaders: playground.mergedCustomHeaders,
        auth,
        bodyJson: playground.bodyJson,
      }),
    [
      activeCodeLang,
      operation,
      baseUrl,
      playground.pathValues,
      playground.mergedQueryValues,
      playground.mergedCustomHeaders,
      auth,
      playground.bodyJson,
    ],
  );

  const activeResponseDef = useMemo(() => {
    return (
      operation.responses.find((r) => r.status === selectedResponseStatus) ??
      operation.responses[0] ??
      null
    );
  }, [operation.responses, selectedResponseStatus]);

  const synthesizedResponseJson = useMemo(() => {
    if (!activeResponseDef?.schema) {
      return JSON.stringify(
        {
          data: null,
          meta: { request_id: "req_01j9x7m2k4p8" },
          error: null,
        },
        null,
        2,
      );
    }
    const sample = synthesizeExampleFromSchema(activeResponseDef.schema, schemas, {
      brandDomain,
      maxDepth: 5,
    });
    return JSON.stringify(sample, null, 2);
  }, [activeResponseDef, schemas, brandDomain]);

  const copyText = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Clipboard unavailable
    }
  }, []);

  const live = playground.liveResponse;
  const activeStatusLabel = activeResponseDef?.status ?? "200";
  const activeCopyResponseText = live ? live.bodyFormatted || live.bodyRaw : synthesizedResponseJson;

  return (
    <div className="space-y-4">
      {/* CARD 1: REQUEST */}
      <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-950 text-slate-100 shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5">
          <span className="shrink-0 text-xs font-semibold text-slate-100">Request</span>

          <div className="flex min-w-0 items-center gap-0.5">
            <div className="flex items-center gap-0.5 overflow-x-auto">
              {REQUEST_LANGUAGE_TABS.map((tab) => {
                const active = langTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLangTab(tab.id)}
                    className={`shrink-0 rounded-md px-2 py-1 text-[11.5px] font-medium transition ${
                      active
                        ? "bg-slate-800/90 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void copyText("req-code", sdkSnippet)}
              aria-label="Copy request code"
              title="Copy request code"
              className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              {copiedKey === "req-code" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Shell Sub-Pill Strip (cURL / HTTPie / PowerShell) */}
        {langTab === "shell" ? (
          <div className="flex items-center gap-1 border-b border-slate-800/60 bg-slate-900/50 px-3.5 py-1.5">
            {SHELL_VARIANTS.map((variant) => {
              const active = shellVariant === variant.id;
              return (
                <button
                  key={variant.id}
                  type="button"
                  onClick={() => setShellVariant(variant.id)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? "bg-slate-800 text-slate-100"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {variant.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <SyntaxCodeBlock
          code={sdkSnippet}
          language={activeCodeLang}
          maxHeightClass="max-h-[260px]"
        />
      </div>

      {/* CARD 2: RESPONSE */}
      <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-950 text-slate-100 shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-100">Response</span>
            {live ? (
              <span
                className={`inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                  live.status >= 200 && live.status < 300
                    ? "bg-emerald-500/15 text-emerald-300"
                    : live.status >= 400 && live.status < 500
                      ? "bg-amber-500/15 text-amber-300"
                      : "bg-rose-500/15 text-rose-300"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    live.status >= 200 && live.status < 300
                      ? "bg-emerald-400"
                      : live.status >= 400 && live.status < 500
                        ? "bg-amber-400"
                        : "bg-rose-400"
                  }`}
                />
                {live.status > 0 ? `${live.status} ${live.statusText}` : "ERR"} ·{" "}
                {live.latencyMs}ms
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {live ? (
              <>
                <span className="hidden font-mono text-[10.5px] text-slate-500 sm:inline">
                  {formatBytes(live.sizeBytes)}
                </span>
                <button
                  type="button"
                  onClick={playground.clearLiveResponse}
                  className="rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
                >
                  Example
                </button>
              </>
            ) : (
              <div ref={dropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => setResponseDropdownOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                >
                  <span>{activeStatusLabel} - Example</span>
                  {operation.responses.length > 1 ? (
                    <ChevronDown className="h-3 w-3 text-slate-400" />
                  ) : null}
                </button>

                {responseDropdownOpen && operation.responses.length > 1 ? (
                  <div className="absolute right-0 z-30 mt-1.5 w-48 overflow-hidden rounded-xl border border-slate-800 bg-slate-900 py-1 shadow-xl">
                    {operation.responses.map((res) => {
                      const tone = resolveStatusTone(res.status);
                      const dotClass =
                        tone === "ok"
                          ? "bg-emerald-400"
                          : tone === "warn"
                            ? "bg-amber-400"
                            : tone === "danger"
                              ? "bg-rose-400"
                              : "bg-slate-400";
                      const reason = httpStatusReason(res.status);
                      const isSelected = res.status === activeStatusLabel;
                      return (
                        <button
                          key={res.status}
                          type="button"
                          onClick={() => {
                            onSelectResponseStatus(res.status);
                            setResponseDropdownOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                            isSelected
                              ? "bg-slate-800 text-white"
                              : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
                          }`}
                        >
                          <span className="flex items-center gap-2 font-mono">
                            <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} />
                            {res.status}
                            {reason ? (
                              <span className="font-sans text-[11px] text-slate-400">
                                {reason}
                              </span>
                            ) : null}
                          </span>
                          {isSelected ? <Check className="h-3 w-3 text-emerald-400" /> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            )}

            <button
              type="button"
              onClick={() => void copyText("res-code", activeCopyResponseText)}
              aria-label="Copy response JSON"
              title="Copy response JSON"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              {copiedKey === "res-code" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Live response Body/Headers tabs */}
        {live ? (
          <div className="flex items-center gap-1 border-b border-slate-800/60 bg-slate-900/50 px-3.5 py-1.5">
            <button
              type="button"
              onClick={() => setLiveTab("body")}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                liveTab === "body"
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Body
            </button>
            <button
              type="button"
              onClick={() => setLiveTab("headers")}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                liveTab === "headers"
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Headers ({live.headers.length})
            </button>
          </div>
        ) : null}

        {live ? (
          live.errorMessage ? (
            <div className="p-4 text-xs text-rose-300">
              <p className="font-semibold">Request failed</p>
              <p className="mt-1 font-mono text-[11.5px] text-rose-200/80">
                {live.errorMessage}
              </p>
            </div>
          ) : liveTab === "body" ? (
            live.isJson ? (
              <SyntaxCodeBlock
                code={live.bodyFormatted}
                language="json"
                maxHeightClass="max-h-[420px]"
              />
            ) : (
              <pre className="max-h-[420px] overflow-auto px-4 py-3.5 font-mono text-[12px] text-slate-300 whitespace-pre-wrap break-all">
                {live.bodyRaw || "(Empty response body)"}
              </pre>
            )
          ) : (
            <div className="max-h-[360px] overflow-auto divide-y divide-slate-800/70">
              {live.headers.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">
                  No exposed response headers.
                </div>
              ) : (
                live.headers.map(([k, v]) => (
                  <div
                    key={k}
                    className="grid grid-cols-5 gap-2 px-4 py-2 font-mono text-[11px]"
                  >
                    <span className="col-span-2 truncate text-sky-300">{k}</span>
                    <span className="col-span-3 break-all text-slate-300">{v}</span>
                  </div>
                ))
              )}
            </div>
          )
        ) : (
          <SyntaxCodeBlock
            code={synthesizedResponseJson}
            language="json"
            maxHeightClass="max-h-[420px]"
          />
        )}
      </div>
    </div>
  );
}

/**
 * Right sticky dark code column when a "Getting Started" doc is selected.
 */
export function GuideCodeColumn({
  docId,
  baseUrl,
  auth,
}: {
  docId: GettingStartedDocId;
  baseUrl: string;
  auth: StudioAuthState;
}) {
  const [langTab, setLangTab] = useState<RequestLanguageTab>("shell");
  const [shellVariant, setShellVariant] = useState<ShellVariant>("curl");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activeCodeLang = resolveCodeLanguage(langTab, shellVariant);

  const syntheticOp = useMemo<StudioOperation>(() => {
    if (docId === "idempotency-webhooks") {
      return {
        id: "POST:/api/v1/sales",
        method: "POST",
        path: "/api/v1/sales",
        tag: "Sales",
        tags: ["Sales"],
        summary: "Create Sale",
        description: "",
        operationId: "sales.store",
        parameters: [],
        pathParams: [],
        queryParams: [],
        headerParams: [],
        hasRequestBody: true,
        requestBodyRequired: true,
        requestBodyDescription: "",
        requestContentType: "application/json",
        requestSchema: null,
        responses: [],
        isPublic: false,
        securitySchemes: ["bearerAuth"],
        permissions: [],
        platformPermissions: [],
        rateLimit: null,
        isIdempotent: true,
        supportsStoreId: true,
        deprecated: false,
        searchText: "",
      };
    }

    const path =
      docId === "pagination-errors"
        ? "/api/v1/products"
        : docId === "authentication"
          ? "/api/v1/auth/staff/me"
          : "/api/v1/health";

    return {
      id: `GET:${path}`,
      method: "GET",
      path,
      tag: "Core",
      tags: ["Core"],
      summary: "Sample Request",
      description: "",
      operationId: "sample",
      parameters: [],
      pathParams: [],
      queryParams: [],
      headerParams: [],
      hasRequestBody: false,
      requestBodyRequired: false,
      requestBodyDescription: "",
      requestContentType: null,
      requestSchema: null,
      responses: [],
      isPublic: docId === "introduction",
      securitySchemes: docId === "introduction" ? [] : ["bearerAuth"],
      permissions: [],
      platformPermissions: [],
      rateLimit: null,
      isIdempotent: false,
      supportsStoreId: false,
      deprecated: false,
      searchText: "",
    };
  }, [docId]);

  const requestCode = useMemo(
    () =>
      generateSdkSnippet(activeCodeLang, {
        operation: syntheticOp,
        baseUrl,
        pathValues: {},
        queryValues: docId === "pagination-errors" ? { page: "1", per_page: "25" } : {},
        auth,
        bodyJson:
          docId === "idempotency-webhooks"
            ? JSON.stringify(
                {
                  store_id: "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09",
                  lines: [{ sku: "SKU-1042", qty: 2 }],
                },
                null,
                2,
              )
            : "",
      }),
    [activeCodeLang, syntheticOp, baseUrl, docId, auth],
  );

  const responsePayload = useMemo(() => {
    if (docId === "pagination-errors") {
      return {
        label: "422 - Error",
        json: JSON.stringify(
          {
            data: null,
            meta: {
              request_id: "req_01j9x7m2k4p8",
            },
            error: {
              code: "VALIDATION_FAILED",
              message: "One or more request fields failed validation.",
              details: {
                per_page: ["The per_page field must not be greater than 100."],
              },
            },
          },
          null,
          2,
        ),
      };
    }

    if (docId === "idempotency-webhooks") {
      return {
        label: "201 - Created",
        json: JSON.stringify(
          {
            data: {
              id: "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09",
              status: "completed",
              idempotency_replayed: false,
            },
            meta: {
              request_id: "req_01j9x7m2k4p8",
            },
            error: null,
          },
          null,
          2,
        ),
      };
    }

    if (docId === "authentication") {
      return {
        label: "200 - Example",
        json: JSON.stringify(
          {
            data: {
              id: "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09",
              name: "Operations Lead",
              role: "store_manager",
              store_id: "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09",
            },
            meta: {
              request_id: "req_01j9x7m2k4p8",
            },
            error: null,
          },
          null,
          2,
        ),
      };
    }

    return {
      label: "200 - Example",
      json: JSON.stringify(
        {
          data: {
            status: "ok",
            version: "v1",
          },
          meta: {
            request_id: "req_01j9x7m2k4p8",
          },
          error: null,
        },
        null,
        2,
      ),
    };
  }, [docId]);

  const copyText = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Clipboard unavailable
    }
  }, []);

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-950 text-slate-100 shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5">
          <span className="shrink-0 text-xs font-semibold text-slate-100">Request</span>
          <div className="flex min-w-0 items-center gap-0.5">
            <div className="flex items-center gap-0.5 overflow-x-auto">
              {REQUEST_LANGUAGE_TABS.map((tab) => {
                const active = langTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLangTab(tab.id)}
                    className={`shrink-0 rounded-md px-2 py-1 text-[11.5px] font-medium transition ${
                      active
                        ? "bg-slate-800/90 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => void copyText("guide-req", requestCode)}
              aria-label="Copy request snippet"
              className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              {copiedKey === "guide-req" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {langTab === "shell" ? (
          <div className="flex items-center gap-1 border-b border-slate-800/60 bg-slate-900/50 px-3.5 py-1.5">
            {SHELL_VARIANTS.map((variant) => {
              const active = shellVariant === variant.id;
              return (
                <button
                  key={variant.id}
                  type="button"
                  onClick={() => setShellVariant(variant.id)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                    active
                      ? "bg-slate-800 text-slate-100"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {variant.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <SyntaxCodeBlock
          code={requestCode}
          language={activeCodeLang}
          maxHeightClass="max-h-[260px]"
        />
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-950 text-slate-100 shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5">
          <span className="text-xs font-semibold text-slate-100">Response</span>
          <div className="flex items-center gap-1.5">
            <span className="text-[11.5px] font-medium text-slate-400">
              {responsePayload.label}
            </span>
            <button
              type="button"
              onClick={() => void copyText("guide-res", responsePayload.json)}
              aria-label="Copy response JSON"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              {copiedKey === "guide-res" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
        <SyntaxCodeBlock
          code={responsePayload.json}
          language="json"
          maxHeightClass="max-h-[380px]"
        />
      </div>
    </div>
  );
}
