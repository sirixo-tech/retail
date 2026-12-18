"use client";

import { confirmAction } from "@selfx/ui";
import {
  AlertCircle,
  Check,
  Clock,
  Code2,
  Copy,
  FileJson,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  Wand2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  extractRefName,
  formatBytes,
  generateUuidV4,
  methodMicroBadgeClasses,
  resolveStatusTone,
  synthesizeExampleFromSchema,
  type OpenApiSchema,
  type StudioAuthState,
  type StudioOperation,
} from "./reference-types";
import {
  buildFullRequestUrl,
  generateSdkSnippet,
  SDK_LANGUAGES,
  tokenizeCodeLine,
  type CodeToken,
  type SdkLanguage,
} from "./sdk-generators";

interface CustomQueryRow {
  id: string;
  key: string;
  value: string;
}

interface LiveResponseState {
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
  language: SdkLanguage | "json";
  maxHeightClass?: string;
}) {
  const lines = useMemo(() => code.split("\n"), [code]);
  return (
    <div
      className={`overflow-auto ${maxHeightClass} font-mono text-[12px] leading-[1.65]`}
    >
      <pre className="p-3.5 text-slate-200">
        <code>
          {lines.map((line, lineIdx) => {
            const tokens = tokenizeCodeLine(line, language);
            return (
              <div key={lineIdx} className="flex">
                <span
                  aria-hidden="true"
                  className="mr-3.5 inline-block w-6 shrink-0 select-none text-right text-[11px] text-slate-600"
                >
                  {lineIdx + 1}
                </span>
                <span className="whitespace-pre">
                  {tokens.length === 0
                    ? " "
                    : tokens.map((tok, tokIdx) => (
                        <span key={tokIdx} className={tokenClass(tok.kind)}>
                          {tok.value}
                        </span>
                      ))}
                </span>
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

export interface CodePlaygroundProps {
  operation: StudioOperation;
  schemas: Record<string, OpenApiSchema>;
  baseUrl: string;
  brandDomain: string;
  auth: StudioAuthState;
  selectedResponseStatus: string;
  onSelectResponseStatus: (status: string) => void;
  onOpenAuthPopover: () => void;
}

export function CodePlayground({
  operation,
  schemas,
  baseUrl,
  brandDomain,
  auth,
  selectedResponseStatus,
  onSelectResponseStatus,
  onOpenAuthPopover,
}: CodePlaygroundProps) {
  const [paneMode, setPaneMode] = useState<"sdk" | "try">("sdk");
  const [language, setLanguage] = useState<SdkLanguage>("curl");

  // Interactive request state (reset when switching operations)
  const [pathValues, setPathValues] = useState<Record<string, string>>({});
  const [queryValues, setQueryValues] = useState<Record<string, string>>({});
  const [customQueries, setCustomQueries] = useState<CustomQueryRow[]>([]);
  const [bodyJson, setBodyJson] = useState<string>("");

  // Execution & copy states
  const [sending, setSending] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [liveResponse, setLiveResponse] = useState<LiveResponseState | null>(null);
  const [responseTab, setResponseTab] = useState<"body" | "headers">("body");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const defaultBodyExample = useMemo(() => {
    if (!operation.hasRequestBody) return "";
    if (!operation.requestSchema) return "{\n  \n}";
    const sample = synthesizeExampleFromSchema(operation.requestSchema, schemas, {
      brandDomain,
      maxDepth: 5,
    });
    return JSON.stringify(sample ?? {}, null, 2);
  }, [operation, schemas, brandDomain]);

  // Reset per-operation inputs when operation changes
  useEffect(() => {
    abortRef.current?.abort();
    setSending(false);
    setValidationError(null);
    setLiveResponse(null);
    setResponseTab("body");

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
    setBodyJson(defaultBodyExample);
  }, [operation.id, operation.pathParams, operation.queryParams, defaultBodyExample]);

  // Merge documented + ad-hoc query params
  const mergedQueryValues = useMemo(() => {
    const combined: Record<string, string> = { ...queryValues };
    for (const row of customQueries) {
      if (row.key.trim()) {
        combined[row.key.trim()] = row.value;
      }
    }
    return combined;
  }, [queryValues, customQueries]);

  const jsonValidation = useMemo(() => {
    if (!operation.hasRequestBody || !bodyJson.trim()) {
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
  }, [operation.hasRequestBody, bodyJson]);

  const sdkSnippet = useMemo(
    () =>
      generateSdkSnippet(language, {
        operation,
        baseUrl,
        pathValues,
        queryValues: mergedQueryValues,
        auth,
        bodyJson,
      }),
    [language, operation, baseUrl, pathValues, mergedQueryValues, auth, bodyJson],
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

  const resolvedUrl = useMemo(
    () => buildFullRequestUrl(baseUrl, operation.path, pathValues, mergedQueryValues),
    [baseUrl, operation.path, pathValues, mergedQueryValues],
  );

  const copyText = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      // Clipboard blocked in restricted context
    }
  }, []);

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

  const handleSendRequest = useCallback(async () => {
    setValidationError(null);

    // Ensure all required path parameters are provided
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

    // Confirm destructive DELETE requests via themed confirmAction dialog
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
    setLiveResponse(null);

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
        statusText: response.statusText || (response.ok ? "OK" : "Error"),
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
  }, [operation, pathValues, bodyJson, resolvedUrl, auth]);

  const activeHeaderPreview = useMemo(() => {
    const items: Array<{ key: string; value: string; active: boolean }> = [];
    const sameOrigin = isSameOriginUrl(resolvedUrl);
    if (auth.bearerToken.trim()) {
      const t = auth.bearerToken.trim();
      const masked =
        t.length > 10 ? `${t.slice(0, 5)}••••${t.slice(-4)}` : "••••••••";
      items.push({ key: "Authorization", value: `Bearer ${masked}`, active: true });
    } else if (sameOrigin && !operation.isPublic) {
      items.push({
        key: "Session Cookie",
        value: "Same-origin cookie + X-XSRF-TOKEN",
        active: true,
      });
    }
    if (auth.storeId.trim()) {
      items.push({ key: "X-Store-Id", value: auth.storeId.trim(), active: true });
    }
    if (auth.idempotencyKey.trim()) {
      items.push({
        key: "Idempotency-Key",
        value: auth.idempotencyKey.trim(),
        active: true,
      });
    } else if (operation.isIdempotent && auth.autoIdempotency) {
      items.push({
        key: "Idempotency-Key",
        value: "Auto-generated UUIDv4 per request",
        active: true,
      });
    }
    return items;
  }, [auth, operation.isIdempotent, operation.isPublic, resolvedUrl]);

  const activeResponseRefName = extractRefName(activeResponseDef?.schema?.$ref);

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100">
      {/* Studio Mode Switcher */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/95 px-4 py-3">
        <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900/90 p-1">
          <button
            type="button"
            onClick={() => setPaneMode("sdk")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              paneMode === "sdk"
                ? "bg-orange-600 text-white shadow-xs"
                : "text-slate-400 hover:text-slate-100"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            SDK &amp; Examples
          </button>
          <button
            type="button"
            onClick={() => setPaneMode("try")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              paneMode === "try"
                ? "bg-orange-600 text-white shadow-xs"
                : "text-slate-400 hover:text-slate-100"
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            Try It Live
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenAuthPopover}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              auth.bearerToken.trim() || auth.storeId.trim()
                ? "bg-emerald-400"
                : "bg-slate-600"
            }`}
          />
          <KeyRound className="h-3 w-3" />
          Auth
        </button>
      </div>

      {/* Scrollable Obsidian Studio Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {paneMode === "sdk" ? (
          <>
            {/* 4-Language Request Client Card */}
            <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/70 shadow-sm">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-900 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1">
                  {SDK_LANGUAGES.map((lang) => {
                    const active = language === lang.id;
                    return (
                      <button
                        key={lang.id}
                        type="button"
                        onClick={() => setLanguage(lang.id)}
                        className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition ${
                          active
                            ? "bg-orange-500/15 text-orange-300 ring-1 ring-orange-500/35"
                            : "text-slate-400 hover:bg-slate-800/80 hover:text-slate-200"
                        }`}
                      >
                        {lang.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => void copyText("sdk", sdkSnippet)}
                  aria-label="Copy code snippet"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
                >
                  {copiedKey === "sdk" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              <SyntaxCodeBlock
                code={sdkSnippet}
                language={language}
                maxHeightClass="max-h-[340px]"
              />

              <div className="flex items-center justify-between border-t border-slate-800/80 bg-slate-950/50 px-3.5 py-2 text-[11px] text-slate-400">
                <span className="truncate font-mono">
                  {operation.method} {operation.path}
                </span>
                <button
                  type="button"
                  onClick={() => setPaneMode("try")}
                  className="inline-flex shrink-0 items-center gap-1 font-semibold text-orange-400 transition hover:text-orange-300"
                >
                  <Play className="h-3 w-3" />
                  Run live
                </button>
              </div>
            </div>

            {/* Synthesized Response Example Card */}
            <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/70 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-900 px-3 py-2">
                <div className="flex items-center gap-1.5">
                  <FileJson className="h-3.5 w-3.5 text-orange-400" />
                  <span className="text-[11.5px] font-semibold text-slate-200">
                    Response Example
                  </span>
                  {activeResponseRefName ? (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-300">
                      {activeResponseRefName}
                    </span>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={() => void copyText("response-example", synthesizedResponseJson)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
                >
                  {copiedKey === "response-example" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              {operation.responses.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1 border-b border-slate-800/70 bg-slate-950/40 px-3 py-2">
                  {operation.responses.map((res) => {
                    const tone = resolveStatusTone(res.status);
                    const active = res.status === activeResponseDef?.status;
                    const toneDot =
                      tone === "ok"
                        ? "bg-emerald-400"
                        : tone === "warn"
                          ? "bg-amber-400"
                          : tone === "danger"
                            ? "bg-rose-400"
                            : "bg-slate-400";
                    return (
                      <button
                        key={res.status}
                        type="button"
                        onClick={() => onSelectResponseStatus(res.status)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-mono text-[11px] font-semibold transition ${
                          active
                            ? "bg-slate-800 text-white ring-1 ring-slate-700"
                            : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${toneDot}`} />
                        {res.status}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <SyntaxCodeBlock
                code={synthesizedResponseJson}
                language="json"
                maxHeightClass="max-h-[340px]"
              />
            </div>
          </>
        ) : (
          /* TRY IT LIVE INTERACTIVE RUNNER */
          <>
            {/* Live Resolved Target Preview */}
            <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-3.5 space-y-3">
              <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-2 font-mono text-[11.5px]">
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold ${methodMicroBadgeClasses(operation.method)}`}
                >
                  {operation.method}
                </span>
                <span className="min-w-0 flex-1 truncate text-slate-200" title={resolvedUrl}>
                  {resolvedUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void copyText("resolved-url", resolvedUrl)}
                  aria-label="Copy request URL"
                  className="shrink-0 text-slate-400 transition hover:text-white"
                >
                  {copiedKey === "resolved-url" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {/* Path Parameters */}
              {operation.pathParams.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Path Parameters
                  </div>
                  <div className="space-y-2">
                    {operation.pathParams.map((param) => (
                      <label key={param.name} className="block space-y-1">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <span className="font-mono font-semibold text-orange-300">
                            {`{${param.name}}`}
                          </span>
                          <span className="text-[10.5px] text-amber-400">required</span>
                        </div>
                        <input
                          type="text"
                          value={pathValues[param.name] ?? ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPathValues((prev) => ({ ...prev, [param.name]: val }));
                          }}
                          placeholder={
                            param.schema.format === "uuid"
                              ? "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09"
                              : `Enter ${param.name}...`
                          }
                          className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-orange-500/70 focus:outline-none"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Query Parameters */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Query Parameters
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCustomQueries((prev) => [
                        ...prev,
                        { id: generateUuidV4(), key: "", value: "" },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-orange-400 transition hover:bg-slate-800 hover:text-orange-300"
                  >
                    <Plus className="h-3 w-3" />
                    Add param
                  </button>
                </div>

                {operation.queryParams.map((param) => (
                  <div key={param.name} className="grid grid-cols-5 gap-2">
                    <div className="col-span-2 flex items-center rounded-xl border border-slate-800/80 bg-slate-950/60 px-2.5 py-1.5 font-mono text-[11.5px] text-slate-300 truncate">
                      {param.name}
                    </div>
                    <input
                      type="text"
                      value={queryValues[param.name] ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQueryValues((prev) => ({ ...prev, [param.name]: val }));
                      }}
                      placeholder={param.schema.format || "value"}
                      className="col-span-3 rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-orange-500/70 focus:outline-none"
                    />
                  </div>
                ))}

                {customQueries.map((row) => (
                  <div key={row.id} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={row.key}
                      onChange={(e) =>
                        setCustomQueries((prev) =>
                          prev.map((r) =>
                            r.id === row.id ? { ...r, key: e.target.value } : r,
                          ),
                        )
                      }
                      placeholder="key"
                      className="w-2/5 rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-orange-500/70 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={row.value}
                      onChange={(e) =>
                        setCustomQueries((prev) =>
                          prev.map((r) =>
                            r.id === row.id ? { ...r, value: e.target.value } : r,
                          ),
                        )
                      }
                      placeholder="value"
                      className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-orange-500/70 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setCustomQueries((prev) => prev.filter((r) => r.id !== row.id))
                      }
                      aria-label="Remove query parameter"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-800 text-slate-400 transition hover:border-rose-500/40 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}

                {operation.queryParams.length === 0 && customQueries.length === 0 ? (
                  <p className="text-[11.5px] text-slate-500">
                    No query parameters configured. Click &ldquo;Add param&rdquo; for pagination or filters.
                  </p>
                ) : null}
              </div>

              {/* Active Auth & Context Headers */}
              <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Active Headers
                  </span>
                  <button
                    type="button"
                    onClick={onOpenAuthPopover}
                    className="text-[11px] font-medium text-orange-400 transition hover:text-orange-300"
                  >
                    Edit credentials
                  </button>
                </div>
                {activeHeaderPreview.length > 0 ? (
                  <div className="space-y-1">
                    {activeHeaderPreview.map((h) => (
                      <div
                        key={h.key}
                        className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-2.5 py-1 font-mono text-[11px]"
                      >
                        <span className="text-sky-300">{h.key}</span>
                        <span className="truncate text-slate-400">{h.value}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11.5px] text-slate-500">
                    {operation.isPublic
                      ? "Public endpoint — no authentication headers required."
                      : "Configure a Bearer token in Auth to test cross-origin or mobile endpoints."}
                  </p>
                )}
              </div>

              {/* Request Body Editor */}
              {operation.hasRequestBody ? (
                <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        JSON Body
                      </span>
                      {bodyJson.trim() ? (
                        jsonValidation.valid ? (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                            Valid JSON
                          </span>
                        ) : (
                          <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
                            Invalid JSON
                          </span>
                        )
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleFormatJson}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-0.5 text-[10.5px] font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
                      >
                        <Wand2 className="h-3 w-3" />
                        Format
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBodyJson(defaultBodyExample);
                          setValidationError(null);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-0.5 text-[10.5px] font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Reset
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={bodyJson}
                    onChange={(e) => setBodyJson(e.target.value)}
                    spellCheck={false}
                    rows={9}
                    className="w-full resize-y rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[12px] leading-relaxed text-slate-100 placeholder:text-slate-600 focus:border-orange-500/70 focus:outline-none"
                    placeholder="{}"
                  />
                  {!jsonValidation.valid && jsonValidation.message ? (
                    <p className="text-[11px] text-rose-400">{jsonValidation.message}</p>
                  ) : null}
                </div>
              ) : null}

              {validationError ? (
                <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{validationError}</span>
                </div>
              ) : null}

              {operation.method === "DELETE" ? (
                <div className="flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-300">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Destructive endpoint — confirmation dialog required before dispatch.
                  </span>
                </div>
              ) : null}

              {/* Send / Cancel CTA */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSendRequest()}
                  disabled={sending}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-orange-500 disabled:opacity-60"
                >
                  {sending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Executing {operation.method}...
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      Send Request
                    </>
                  )}
                </button>
                {sending ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-800"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                ) : null}
              </div>
            </div>

            {/* Live Response Console */}
            {liveResponse ? (
              <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/75 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-900 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 font-mono text-[11.5px] font-semibold ${
                        liveResponse.status >= 200 && liveResponse.status < 300
                          ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                          : liveResponse.status >= 400 && liveResponse.status < 500
                            ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                            : "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30"
                      }`}
                    >
                      {liveResponse.status > 0
                        ? `${liveResponse.status} ${liveResponse.statusText}`
                        : "ERR"}
                    </span>

                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400">
                      <Clock className="h-3 w-3" />
                      {liveResponse.latencyMs} ms
                    </span>

                    <span className="font-mono text-[11px] text-slate-400">
                      {formatBytes(liveResponse.sizeBytes)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    {liveResponse.bodyFormatted ? (
                      <button
                        type="button"
                        onClick={() =>
                          void copyText("live-body", liveResponse.bodyFormatted)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:text-white"
                      >
                        {copiedKey === "live-body" ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        Copy
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setLiveResponse(null)}
                      className="rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {/* Body / Headers tabs */}
                <div className="flex items-center gap-1 border-b border-slate-800/80 bg-slate-950/50 px-3 py-1.5">
                  <button
                    type="button"
                    onClick={() => setResponseTab("body")}
                    className={`rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition ${
                      responseTab === "body"
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Body
                  </button>
                  <button
                    type="button"
                    onClick={() => setResponseTab("headers")}
                    className={`rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition ${
                      responseTab === "headers"
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Headers ({liveResponse.headers.length})
                  </button>
                </div>

                {liveResponse.errorMessage ? (
                  <div className="p-4 text-xs text-rose-300">
                    <p className="font-semibold">Request failed to reach server</p>
                    <p className="mt-1 font-mono text-[11.5px] text-rose-200/80">
                      {liveResponse.errorMessage}
                    </p>
                  </div>
                ) : responseTab === "body" ? (
                  liveResponse.isJson ? (
                    <SyntaxCodeBlock
                      code={liveResponse.bodyFormatted}
                      language="json"
                      maxHeightClass="max-h-[380px]"
                    />
                  ) : (
                    <pre className="max-h-[360px] overflow-auto p-3.5 font-mono text-[11.5px] text-slate-300 whitespace-pre-wrap break-all">
                      {liveResponse.bodyRaw || "(Empty response body)"}
                    </pre>
                  )
                ) : (
                  <div className="max-h-[320px] overflow-auto divide-y divide-slate-800/70">
                    {liveResponse.headers.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500">
                        No exposed response headers.
                      </div>
                    ) : (
                      liveResponse.headers.map(([k, v]) => (
                        <div
                          key={k}
                          className="grid grid-cols-5 gap-2 px-3.5 py-2 font-mono text-[11px]"
                        >
                          <span className="col-span-2 truncate text-sky-300">{k}</span>
                          <span className="col-span-3 break-all text-slate-300">{v}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Right-pane Obsidian Quickstart preview displayed when the Overview screen is active.
 */
export function OverviewPlayground({
  baseUrl,
  auth,
  sampleOperation,
}: {
  baseUrl: string;
  auth: StudioAuthState;
  sampleOperation: StudioOperation | null;
}) {
  const [language, setLanguage] = useState<SdkLanguage>("curl");
  const [envelopeTab, setEnvelopeTab] = useState<"success" | "error">("success");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const quickstartCode = useMemo(() => {
    if (sampleOperation) {
      return generateSdkSnippet(language, {
        operation: sampleOperation,
        baseUrl,
        pathValues: {},
        queryValues: {},
        auth,
        bodyJson: "",
      });
    }
    const cleanBase = baseUrl.replace(/\/+$/, "");
    return `curl --request GET \\\n  --url '${cleanBase}/api/v1/health' \\\n  --header 'Accept: application/json'`;
  }, [sampleOperation, language, baseUrl, auth]);

  const envelopeJson = useMemo(() => {
    if (envelopeTab === "success") {
      return JSON.stringify(
        {
          data: {
            id: "0195a3c0-7e4b-7b2e-9a10-3f4c8e2a1b09",
            status: "active",
          },
          meta: {
            request_id: "req_01j9x7m2k4p8",
            page: 1,
            per_page: 25,
            total: 42,
          },
          error: null,
        },
        null,
        2,
      );
    }
    return JSON.stringify(
      {
        data: null,
        meta: {
          request_id: "req_01j9x7m2k4p8",
        },
        error: {
          code: "VALIDATION_FAILED",
          message: "One or more request fields failed validation.",
          details: {
            "lines.0.qty": ["The qty field must be greater than 0."],
          },
        },
      },
      null,
      2,
    );
  }, [envelopeTab]);

  const copyText = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((p) => (p === key ? null : p)), 1500);
    } catch {
      // ignore
    }
  }, []);

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-800/90 px-4 py-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-orange-400" />
          <span className="text-xs font-semibold tracking-wide text-slate-200">
            Quickstart &amp; Envelope Reference
          </span>
        </div>
        <span className="rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 font-mono text-[10.5px] text-slate-400">
          JSON · UTF-8
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/70">
          <div className="flex items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-900 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1">
              {SDK_LANGUAGES.map((lang) => (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => setLanguage(lang.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition ${
                    language === lang.id
                      ? "bg-orange-500/15 text-orange-300 ring-1 ring-orange-500/35"
                      : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  }`}
                >
                  {lang.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void copyText("qs", quickstartCode)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:text-white"
            >
              {copiedKey === "qs" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              Copy
            </button>
          </div>

          <SyntaxCodeBlock
            code={quickstartCode}
            language={language}
            maxHeightClass="max-h-[300px]"
          />
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/70">
          <div className="flex items-center justify-between border-b border-slate-800/90 bg-slate-900 px-3 py-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setEnvelopeTab("success")}
                className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition ${
                  envelopeTab === "success"
                    ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Success Envelope
              </button>
              <button
                type="button"
                onClick={() => setEnvelopeTab("error")}
                className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition ${
                  envelopeTab === "error"
                    ? "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Error Envelope
              </button>
            </div>
            <button
              type="button"
              onClick={() => void copyText("env", envelopeJson)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:text-white"
            >
              {copiedKey === "env" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              Copy
            </button>
          </div>
          <SyntaxCodeBlock
            code={envelopeJson}
            language="json"
            maxHeightClass="max-h-[320px]"
          />
        </div>
      </div>
    </div>
  );
}
