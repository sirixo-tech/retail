"use client";

import { useEffect, useRef } from "react";
import { sanitizeReceiptHtml } from "./sanitize-html";
import { normalizePaperWidthMm, paperWidthToPrintCss } from "./shared-receipt-renderer";

export interface CommandPlan {
  format: "escpos" | "html" | "pdf" | "zpl" | "tspl" | string;
  data: string; // Base64 encoded
  metadata?: Record<string, unknown>;
}

export interface PrintJobItem {
  id: string;
  kind: string;
  sale_id?: string | null;
  order_id?: string | null;
  printer_id?: string | null;
  sequence?: number;
  command_plan: CommandPlan | null;
  cut: string;
  drawer: boolean;
  status: string;
  purpose: string;
  created_at?: string;
}

export interface AgentStatusDetails {
  online: boolean;
  version?: string;
  platform?: string;
  arch?: string;
  uptime_seconds?: number;
  fingerprint?: string;
  authorized?: boolean;
  cloud_connected?: boolean;
  cloud_api_url?: string;
  scope?: string;
  base_url?: string;
}

export interface DiscoveredLocalPrinter {
  name: string;
  transport: string;
  status: string;
  connection_params?: Record<string, unknown>;
}

export interface CloudAgentStatusDetails {
  online: boolean;
  source?: string;
  store_id?: string;
  agent_id?: string | null;
  version?: string | null;
  platform?: string | null;
  arch?: string | null;
  fingerprint?: string | null;
  scope?: string | null;
  last_seen_at?: string | null;
  seconds_ago?: number | null;
  paired_printers_online?: number;
  discovered_printers: DiscoveredLocalPrinter[];
}

export type TransportMode = "agent" | "browser_raw" | "browser_dialog";

export type LocalNetworkPermissionState = "granted" | "prompt" | "denied" | "unsupported";

export interface LocalAgentRequestOptions {
  timeoutMs?: number;
  interactive?: boolean;
}

export interface PrintAgentHandoffResult {
  ok: boolean;
  handoff_code?: string;
  cloud_url?: string;
  handoff_url_19100?: string;
  handoff_url_27182?: string;
  error?: string;
}

type LocalNetworkRequestInit = RequestInit & {
  targetAddressSpace?: "loopback" | "local";
};

export const AGENT_URL = "http://127.0.0.1:27182";
export const AGENT_BASE_URLS = ["http://127.0.0.1:27182", "http://localhost:27182"] as const;
export const DEVICE_TOKEN_KEY = "selfx_device_token";
const TAB_AGENT_ID_KEY = "selfx_print_tab_agent_id";

let activeAgentBaseUrl: string = AGENT_URL;

/**
 * Query Chrome 142+/145+ Local Network Access / loopback permission state when supported.
 */
export async function queryLocalNetworkPermission(): Promise<LocalNetworkPermissionState> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) {
    return "unsupported";
  }
  for (const name of ["loopback-network", "local-network-access"] as const) {
    try {
      const status = await navigator.permissions.query({
        name: name as PermissionName,
      });
      if (
        status.state === "granted" ||
        status.state === "prompt" ||
        status.state === "denied"
      ) {
        return status.state;
      }
    } catch {
      // Permission descriptor unsupported in this browser — try next fallback
    }
  }
  return "unsupported";
}

/**
 * Fetch the local Print Agent trying both 127.0.0.1:27182 and localhost:27182.
 * Some browsers (notably Safari and strict HTTPS policies) treat `http://localhost`
 * as a secure loopback context while blocking `http://127.0.0.1` as mixed content.
 *
 * Passes `targetAddressSpace: "loopback"` for Chrome 142+ Local Network Access compliance,
 * and extends the first-attempt timeout to 15s during interactive flows when Chrome's
 * permission prompt is pending so the request is not aborted before the user clicks Allow.
 */
async function fetchLocalAgent(
  path: string,
  init: LocalNetworkRequestInit,
  timeoutMs: number,
  options?: { interactive?: boolean },
): Promise<{ response: Response; baseUrl: string }> {
  const candidates = [
    activeAgentBaseUrl,
    ...AGENT_BASE_URLS.filter((u) => u !== activeAgentBaseUrl),
  ];

  let interactivePrompt = false;
  if (options?.interactive) {
    const perm = await queryLocalNetworkPermission();
    interactivePrompt = perm === "prompt";
  }

  let lastError: unknown = null;
  for (let idx = 0; idx < candidates.length; idx++) {
    const baseUrl = candidates[idx];
    const perAttemptMs =
      idx === 0
        ? interactivePrompt
          ? Math.max(15000, timeoutMs)
          : options?.interactive
            ? Math.max(600, timeoutMs)
            : candidates.length > 1
              ? Math.max(600, Math.min(timeoutMs, Math.ceil(timeoutMs * 0.65)))
              : Math.max(600, timeoutMs)
        : Math.max(600, timeoutMs);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), perAttemptMs);
    try {
      const requestInit: LocalNetworkRequestInit = {
        ...init,
        targetAddressSpace: "loopback",
        signal: controller.signal,
      };
      const response = await fetch(`${baseUrl}${path}`, requestInit);
      clearTimeout(timeout);
      activeAgentBaseUrl = baseUrl;
      return { response, baseUrl };
    } catch (err) {
      clearTimeout(timeout);
      lastError = err;
    }
  }

  throw lastError ?? new Error("Local Print Agent unreachable");
}

function getTabAgentId(): string {
  if (typeof window === "undefined") return "web-tab-ssr";
  try {
    let existing = window.sessionStorage.getItem(TAB_AGENT_ID_KEY);
    if (!existing) {
      const uuid =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      existing = `web-tab-${uuid}`;
      window.sessionStorage.setItem(TAB_AGENT_ID_KEY, existing);
    }
    return existing;
  } catch {
    return `web-tab-${Date.now().toString(36)}`;
  }
}

function getStoredDeviceToken(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(DEVICE_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

/**
 * Fetch detailed status from the native local Print Agent on 127.0.0.1:27182 or localhost:27182.
 */
export async function getAgentStatusDetails(
  timeoutOrOptions: number | LocalAgentRequestOptions = 1500,
): Promise<AgentStatusDetails> {
  const timeoutMs =
    typeof timeoutOrOptions === "number"
      ? timeoutOrOptions
      : (timeoutOrOptions.timeoutMs ?? 1500);
  const interactive =
    typeof timeoutOrOptions === "object" ? Boolean(timeoutOrOptions.interactive) : false;
  try {
    const { response: res, baseUrl } = await fetchLocalAgent(
      "/status",
      { method: "GET" },
      timeoutMs,
      { interactive },
    );

    if (!res.ok) return { online: false };
    const body = (await res.json()) as Record<string, unknown>;
    return {
      online: body.status === "online",
      version: typeof body.version === "string" ? body.version : undefined,
      platform: typeof body.platform === "string" ? body.platform : undefined,
      arch: typeof body.arch === "string" ? body.arch : undefined,
      uptime_seconds: typeof body.uptime_seconds === "number" ? body.uptime_seconds : undefined,
      fingerprint: typeof body.fingerprint === "string" ? body.fingerprint : undefined,
      authorized: typeof body.authorized === "boolean" ? body.authorized : undefined,
      cloud_connected: typeof body.cloud_connected === "boolean" ? body.cloud_connected : undefined,
      cloud_api_url: typeof body.cloud_api_url === "string" ? body.cloud_api_url : undefined,
      scope: typeof body.scope === "string" ? body.scope : undefined,
      base_url: baseUrl,
    };
  } catch {
    return { online: false };
  }
}

/**
 * Fetch live cloud heartbeat presence & discovered printers reported by the store's paired Print Agent.
 * Works even when configuring from a different PC or when the browser blocks HTTPS -> localhost.
 */
export async function getCloudAgentStatus(storeId: string): Promise<CloudAgentStatusDetails> {
  if (!storeId) {
    return { online: false, discovered_printers: [] };
  }
  try {
    const res = await fetch(
      `/api/v1/stores/${encodeURIComponent(storeId)}/print-agent/status`,
      {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      },
    );
    if (!res.ok) {
      return { online: false, discovered_printers: [] };
    }
    const body = (await res.json().catch(() => null)) as {
      data?: Partial<CloudAgentStatusDetails>;
    } | null;
    const data = body?.data;
    if (!data) {
      return { online: false, discovered_printers: [] };
    }
    return {
      online: Boolean(data.online),
      source: typeof data.source === "string" ? data.source : undefined,
      store_id: typeof data.store_id === "string" ? data.store_id : storeId,
      agent_id: data.agent_id ?? null,
      version: data.version ?? null,
      platform: data.platform ?? null,
      arch: data.arch ?? null,
      fingerprint: data.fingerprint ?? null,
      scope: data.scope ?? null,
      last_seen_at: data.last_seen_at ?? null,
      seconds_ago: typeof data.seconds_ago === "number" ? data.seconds_ago : null,
      paired_printers_online:
        typeof data.paired_printers_online === "number" ? data.paired_printers_online : 0,
      discovered_printers: Array.isArray(data.discovered_printers)
        ? data.discovered_printers
        : [],
    };
  } catch {
    return { online: false, discovered_printers: [] };
  }
}

/**
 * Push cloud credentials to the local Print Agent (127.0.0.1:27182 or localhost:27182).
 */
export async function authorizeLocalAgent(
  payload: {
    device_token: string;
    cloud_api_url: string;
    agent_scope?: string;
  },
  timeoutOrOptions: number | LocalAgentRequestOptions = 2500,
): Promise<{
  ok: boolean;
  baseUrl?: string;
  status?: number;
  error?: string;
  reason?: "unreachable" | "http_error";
}> {
  const timeoutMs =
    typeof timeoutOrOptions === "number"
      ? timeoutOrOptions
      : (timeoutOrOptions.timeoutMs ?? 2500);
  const interactive =
    typeof timeoutOrOptions === "object" ? Boolean(timeoutOrOptions.interactive) : false;
  try {
    const { response: res, baseUrl } = await fetchLocalAgent(
      "/authorize",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_token: payload.device_token,
          cloud_api_url: payload.cloud_api_url,
          agent_scope: payload.agent_scope || "store",
        }),
      },
      timeoutMs,
      { interactive },
    );
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
      return {
        ok: false,
        baseUrl,
        status: res.status,
        reason: "http_error",
        error: errBody?.error || `Local Print Agent responded with HTTP ${res.status}`,
      };
    }
    return { ok: true, baseUrl, status: res.status };
  } catch (err: unknown) {
    return {
      ok: false,
      reason: "unreachable",
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Local Print Agent timed out."
          : "Local Print Agent is not reachable on this computer.",
    };
  }
}

/**
 * Create a short-lived one-click handoff code on the cloud backend so the local
 * Print Agent can pull its pairing credentials over HTTPS via a top-level popup
 * (zero browser localhost-fetch permissions required).
 */
export async function initiatePrintAgentHandoff(
  storeId: string,
  csrfToken: string,
): Promise<PrintAgentHandoffResult> {
  if (!storeId) {
    return { ok: false, error: "Store ID is required to start Print Agent handoff." };
  }
  try {
    const res = await fetch("/api/v1/printers/pair-handoff", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": csrfToken,
      },
      body: JSON.stringify({ store_id: storeId }),
    });
    const body = (await res.json().catch(() => null)) as {
      data?: {
        handoff_code?: string;
        code?: string;
        cloud_url?: string;
        handoff_url_19100?: string;
        handoff_url_27182?: string;
      };
      error?: { message?: string };
      message?: string;
    } | null;

    if (!res.ok) {
      return {
        ok: false,
        error:
          body?.error?.message ||
          body?.message ||
          `Could not initiate Print Agent handoff (${res.status}).`,
      };
    }

    const data = body?.data;
    const handoffCode = data?.handoff_code || data?.code;
    if (!handoffCode) {
      return {
        ok: false,
        error: "Server did not return a handoff code.",
      };
    }

    return {
      ok: true,
      handoff_code: String(handoffCode),
      cloud_url: typeof data?.cloud_url === "string" ? data.cloud_url : undefined,
      handoff_url_19100:
        typeof data?.handoff_url_19100 === "string" ? data.handoff_url_19100 : undefined,
      handoff_url_27182:
        typeof data?.handoff_url_27182 === "string" ? data.handoff_url_27182 : undefined,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Network error while initiating Print Agent handoff.",
    };
  }
}

/**
 * Check if the native local Print Agent is running and healthy.
 */
export async function checkAgentStatus(): Promise<boolean> {
  const details = await getAgentStatusDetails(1200);
  return details.online;
}

/**
 * Ask the local Print Agent to discover OS spooler queues and USB/serial thermal printers.
 */
export async function discoverLocalAgentPrinters(timeoutMs = 4000): Promise<{
  ok: boolean;
  printers: DiscoveredLocalPrinter[];
  baseUrl?: string;
  error?: string;
}> {
  try {
    const { response: res, baseUrl } = await fetchLocalAgent(
      "/discover",
      { method: "GET" },
      timeoutMs,
    );
    if (!res.ok) {
      return { ok: false, printers: [], baseUrl, error: `Print Agent returned HTTP ${res.status}` };
    }
    const body = (await res.json()) as { printers?: DiscoveredLocalPrinter[] };
    return {
      ok: true,
      baseUrl,
      printers: Array.isArray(body.printers) ? body.printers : [],
    };
  } catch {
    return {
      ok: false,
      printers: [],
      error: "Print Agent is not running on this computer (127.0.0.1:27182).",
    };
  }
}

/**
 * Fallback discovery via Laravel backend (returns printers last reported by the store's paired Print Agent).
 */
export async function discoverCloudAgentPrinters(storeId: string): Promise<{
  ok: boolean;
  printers: DiscoveredLocalPrinter[];
  agentOnline: boolean;
}> {
  if (!storeId) return { ok: false, printers: [], agentOnline: false };
  try {
    const res = await fetch(
      `/api/v1/printers/discover?store_id=${encodeURIComponent(storeId)}`,
      {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      },
    );
    if (!res.ok) return { ok: false, printers: [], agentOnline: false };
    const body = (await res.json().catch(() => null)) as {
      data?: { discovered?: DiscoveredLocalPrinter[]; agent_online?: boolean };
    } | null;
    const list = Array.isArray(body?.data?.discovered) ? body.data.discovered : [];
    return {
      ok: list.length > 0 || Boolean(body?.data?.agent_online),
      printers: list,
      agentOnline: Boolean(body?.data?.agent_online),
    };
  } catch {
    return { ok: false, printers: [], agentOnline: false };
  }
}

/**
 * Best-effort non-blocking nudge to wake the local Print Agent's cloud poller immediately.
 */
export async function wakeLocalAgent(): Promise<boolean> {
  try {
    const token = getStoredDeviceToken();
    const { response: res } = await fetchLocalAgent(
      "/wake",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "X-Device-Token": token, Authorization: `Bearer ${token}` } : {}),
        },
        body: "{}",
      },
      900,
    );
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Strip ESC/POS control sequences from a Base64-encoded binary receipt buffer so
 * Browser Dialog fallback renders crisp, readable receipt text instead of a stub.
 */
function decodeEscPosToReadableText(base64Data: string): string {
  try {
    const binary = atob(base64Data.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const out: number[] = [];
    let i = 0;
    while (i < bytes.length) {
      const b = bytes[i];

      // ESC (0x1B) sequences
      if (b === 0x1b) {
        const next = bytes[i + 1];
        if (next === 0x40) {
          i += 2; // ESC @ initialize
          continue;
        }
        if (next === 0x70) {
          i += 5; // ESC p m t1 t2 cash drawer kick
          continue;
        }
        if (next === 0x2a) {
          // ESC * m nL nH data... bit-image
          const nL = bytes[i + 3] ?? 0;
          const nH = bytes[i + 4] ?? 0;
          const cols = nL + nH * 256;
          const m = bytes[i + 2] ?? 0;
          const bytesPerCol = m === 32 || m === 33 ? 3 : 1;
          i += 5 + cols * bytesPerCol;
          continue;
        }
        if (next === 0x64) {
          // ESC d n feed n lines
          const lines = Math.min(3, bytes[i + 2] ?? 1);
          for (let l = 0; l < lines; l++) out.push(0x0a);
          i += 3;
          continue;
        }
        // Standard 3-byte ESC commands (ESC a n, ESC E n, ESC ! n, ESC t n, ESC M n, ESC - n, etc.)
        i += 3;
        continue;
      }

      // GS (0x1D) sequences
      if (b === 0x1d) {
        const next = bytes[i + 1];
        if (next === 0x56) {
          // GS V m [n] cut
          const mode = bytes[i + 2] ?? 0;
          i += mode === 65 || mode === 66 ? 4 : 3;
          continue;
        }
        if (next === 0x28 && bytes[i + 2] === 0x6b) {
          // GS ( k pL pH cn fn ... (QR Code payload)
          const pL = bytes[i + 3] ?? 0;
          const pH = bytes[i + 4] ?? 0;
          const len = pL + pH * 256;
          const fn = bytes[i + 6] ?? 0;
          // fn === 80 (0x50) stores QR data starting at i+8
          if (fn === 0x50 && len > 3) {
            const qrBytes = bytes.slice(i + 8, i + 5 + len);
            const label = new TextEncoder().encode("\n[QR: ");
            label.forEach((c) => out.push(c));
            qrBytes.forEach((c) => {
              if (c >= 0x20 && c <= 0x7e) out.push(c);
            });
            out.push(0x5d, 0x0a);
          }
          i += 5 + len;
          continue;
        }
        if (next === 0x76 && bytes[i + 2] === 0x30) {
          // GS v 0 m xL xH yL yH d1...dk raster bit image
          const xL = bytes[i + 4] ?? 0;
          const xH = bytes[i + 5] ?? 0;
          const yL = bytes[i + 6] ?? 0;
          const yH = bytes[i + 7] ?? 0;
          const dataLen = (xL + xH * 256) * (yL + yH * 256);
          i += 8 + dataLen;
          continue;
        }
        if (next === 0x6b) {
          // GS k m n d1..dn (or NUL terminated)
          const m = bytes[i + 2] ?? 0;
          if (m >= 65) {
            const n = bytes[i + 3] ?? 0;
            i += 4 + n;
          } else {
            i += 3;
            while (i < bytes.length && bytes[i] !== 0x00) i++;
            i += 1;
          }
          continue;
        }
        i += 3;
        continue;
      }

      // Printable ASCII, UTF-8 multibyte bytes, newline, tab
      if (b === 0x0a || b === 0x09 || b >= 0x20) {
        out.push(b);
      }
      i++;
    }

    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(out));
    return decoded
      .replace(/\r/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } catch {
    return "";
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function isHardwarePrinterTarget(job: PrintJobItem): boolean {
  const meta = job.command_plan?.metadata;
  if (!meta) return Boolean(job.printer_id);
  const transport = String(meta.printer_transport ?? meta.transport ?? "").toLowerCase();
  if (transport === "browser_dialog" || transport === "system") return false;
  return Boolean(
    meta.printer_ip ||
      meta.ip ||
      meta.spooler_name ||
      meta.device_path ||
      job.printer_id ||
      (transport !== "" && ["agent", "network", "usb", "spooler", "serial", "bluetooth"].includes(transport)),
  );
}

export interface PushPrintJobsResult {
  pushed: number;
  failed: number;
  offline: boolean;
  error?: string;
}

/**
 * Sub-1s direct POS print push: immediately POSTs each print job returned by
 * `POST /api/v1/stores/{store}/sales` to the local Print Agent (`127.0.0.1:27182/print`)
 * and fires non-blocking acknowledgment on success.
 *
 * Uses an 8s timeout to accommodate slow USB/CUPS thermal heads without aborting
 * mid-print, and returns explicit `{ pushed, failed, offline }` status so callers
 * know whether the local agent actually printed.
 *
 * If the local Print Agent is unreachable, calls `/wake` best-effort and leaves
 * the job cleanly in the cloud queue for the store's autonomous Print Agent —
 * NEVER triggers a browser print dialog popup on failure.
 */
export async function pushPrintJobsDirect(
  jobs: PrintJobItem[],
  csrfToken?: string,
): Promise<PushPrintJobsResult> {
  if (!Array.isArray(jobs) || jobs.length === 0) {
    return { pushed: 0, failed: 0, offline: false };
  }
  if (typeof window === "undefined") {
    return { pushed: 0, failed: 0, offline: false };
  }

  const token = getStoredDeviceToken();
  const sortedJobs = [...jobs]
    .filter((job) => Boolean(job?.id && (job.command_plan?.data || job.drawer)))
    .sort((a, b) => (a.sequence ?? 1) - (b.sequence ?? 1));
  if (sortedJobs.length === 0) {
    return { pushed: 0, failed: 0, offline: false };
  }

  let pushed = 0;
  let offline = false;
  let lastError: string | undefined;

  for (const job of sortedJobs) {
    try {
      const { response: res } = await fetchLocalAgent(
        "/print",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { "X-Device-Token": token, Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            job_id: job.id,
            cut: job.cut,
            drawer: job.drawer,
            command_plan: job.command_plan,
          }),
        },
        8000,
      );

      if (res.ok) {
        pushed += 1;
        void acknowledgePrintJob(job.id, "printed", undefined, csrfToken);
      } else {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        lastError = errBody?.error || `Print Agent returned HTTP ${res.status}`;
        void wakeLocalAgent();
        break;
      }
    } catch (err: unknown) {
      offline = true;
      lastError =
        err instanceof Error && err.name === "AbortError"
          ? "Local Print Agent timed out (8s)"
          : "Local Print Agent unreachable";
      void wakeLocalAgent();
      break;
    }
  }

  const failed = Math.max(0, sortedJobs.length - pushed);
  return { pushed, failed, offline, ...(lastError ? { error: lastError } : {}) };
}

/**
 * Push a locally generated offline ESC/POS provisional receipt directly to the local
 * Print Agent (127.0.0.1:27182/print) without attempting cloud acknowledgment.
 */
export async function pushOfflineEscPosToLocalAgent(options: {
  jobId: string;
  text: string;
  cut?: "partial" | "full" | "none";
  drawer?: boolean;
  targetMetadata?: Record<string, unknown>;
}): Promise<{ ok: boolean; offline: boolean; error?: string }> {
  if (typeof window === "undefined") {
    return { ok: false, offline: true, error: "Not in browser" };
  }

  const token = getStoredDeviceToken();
  let meta: Record<string, unknown> = { ...(options.targetMetadata ?? {}) };
  const hasExplicitTarget = Boolean(
    meta.printer_ip || meta.ip || meta.device_path || meta.spooler_name || meta.printer_name,
  );

  if (!hasExplicitTarget) {
    const discovered = await discoverLocalAgentPrinters(2000);
    if (!discovered.ok) {
      return { ok: false, offline: true, error: discovered.error };
    }
    const physicalPrinters = discovered.printers.filter(
      (p) => p.connection_params?.virtual !== true,
    );
    const pool = physicalPrinters.length > 0 ? physicalPrinters : discovered.printers;
    const candidate = pool.find((p) => p.status !== "offline") ?? pool[0];
    if (candidate?.connection_params) {
      meta = { ...candidate.connection_params, ...meta };
    } else if (candidate?.name) {
      meta.spooler_name = candidate.name;
    }
  }

  const encoder = new TextEncoder();
  const rawBytes = encoder.encode(`\x1b@${options.text}\n\n`);
  let binary = "";
  for (let i = 0; i < rawBytes.length; i++) {
    binary += String.fromCharCode(rawBytes[i]);
  }
  const base64Data = btoa(binary);

  try {
    const { response: res } = await fetchLocalAgent(
      "/print",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "X-Device-Token": token, Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          job_id: options.jobId,
          cut: options.cut ?? "partial",
          drawer: Boolean(options.drawer),
          command_plan: {
            format: "escpos",
            data: base64Data,
            metadata: meta,
          },
        }),
      },
      8000,
    );
    if (res.ok) {
      return { ok: true, offline: false };
    }
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, offline: false, error: errBody?.error || `HTTP ${res.status}` };
  } catch (err: unknown) {
    return {
      ok: false,
      offline: true,
      error: err instanceof Error ? err.message : "Local Print Agent unreachable",
    };
  }
}

/**
 * 3-Tier Progressive Fallback Printing Executor:
 * 1. Print Agent (127.0.0.1:27182) ->
 * 2. WebUSB browser raw ->
 * 3. Browser Print Dialog (window.print) — ONLY for HTML/PDF or explicit browser_dialog mode
 */
export type PrintExecutionResult = {
  success: boolean;
  transport: TransportMode;
  error?: string;
  fallbackReason?: string;
  skippedForCloudAgent?: boolean;
};

export async function executePrintJob(
  job: PrintJobItem,
  options: {
    deviceToken?: string;
    preferredTransport?: TransportMode;
  } = {},
): Promise<PrintExecutionResult> {
  const token = options.deviceToken || getStoredDeviceToken();
  let agentFailed = false;

  // Tier 1: Print Agent Transport (127.0.0.1:27182 or localhost:27182)
  if (options.preferredTransport !== "browser_dialog") {
    try {
      const payload: Record<string, unknown> = {
        job_id: job.id,
        cut: job.cut,
        drawer: job.drawer,
        command_plan: job.command_plan,
      };

      const { response: agentRes } = await fetchLocalAgent(
        "/print",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { "X-Device-Token": token, Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(payload),
        },
        8000,
      );

      if (agentRes.ok) {
        return { success: true, transport: "agent" };
      }
      agentFailed = true;
    } catch {
      agentFailed = true;
    }
  }

  // Tier 2: WebUSB Browser Raw (if supported and previously granted USB device available)
  if (
    options.preferredTransport !== "browser_dialog" &&
    typeof navigator !== "undefined" &&
    "usb" in navigator &&
    job.command_plan?.format === "escpos" &&
    job.command_plan.data
  ) {
    try {
      const devices = await (navigator as any).usb.getDevices();
      if (devices.length > 0) {
        const device = devices[0];
        await device.open();
        if (device.configuration === null) await device.selectConfiguration(1);
        await device.claimInterface(0);

        const binaryString = atob(job.command_plan.data);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }

        const endpoint =
          device.configuration?.interfaces?.[0]?.alternate?.endpoints?.find(
            (ep: any) => ep.direction === "out",
          )?.endpointNumber || 1;

        await device.transferOut(endpoint, bytes);
        return { success: true, transport: "browser_raw" };
      }
    } catch {
      // Fall through below
    }
  }

  // Never open a browser popup or print a stub when a cloud Print Agent is expected for ESC/POS hardware
  if (
    options.preferredTransport !== "browser_dialog" &&
    (job.command_plan?.format === "escpos" ||
      job.command_plan?.format === "zpl" ||
      job.command_plan?.format === "tspl") &&
    isHardwarePrinterTarget(job)
  ) {
    void wakeLocalAgent();
    return {
      success: false,
      transport: "agent",
      skippedForCloudAgent: true,
      fallbackReason: "Local Print Agent unreachable; job left queued for store Print Agent.",
    };
  }

  // Tier 3: Browser Dialog Fallback (window.print)
  try {
    const rawFormat = String(job.command_plan?.format || "").toLowerCase();
    const paperMm = normalizePaperWidthMm(
      (job.command_plan?.metadata?.paper_width_mm as number | string | undefined) ?? 80,
    );
    const { pageSize, contentWidth } = paperWidthToPrintCss(paperMm);

    let htmlContent = "";
    if (rawFormat === "html" && job.command_plan?.data) {
      let decodedHtml = "";
      try {
        decodedHtml = atob(job.command_plan.data);
      } catch {
        decodedHtml = job.command_plan.data;
      }
      const safeBody = sanitizeReceiptHtml(decodedHtml);
      htmlContent = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Receipt #${escapeHtml(job.id.slice(0, 8))}</title>
  <style>
    @page { size: ${pageSize}; margin: 3mm; }
    body { margin: 0 auto; width: ${contentWidth}; padding: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; line-height: 1.38; color: #111; background: #fff; }
    table { width: 100%; border-collapse: collapse; }
    img { max-width: 100%; height: auto; }
  </style>
</head>
<body>${safeBody}</body>
</html>`;
    } else if (rawFormat === "escpos" && job.command_plan?.data) {
      const readableText = decodeEscPosToReadableText(job.command_plan.data);
      if (!readableText) {
        return {
          success: false,
          transport: "browser_dialog",
          error: "Could not decode ESC/POS receipt content for browser fallback.",
          fallbackReason: agentFailed ? "Print Agent unavailable." : undefined,
        };
      }
      htmlContent = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Receipt #${escapeHtml(job.id.slice(0, 8))}</title>
  <style>
    @page { size: ${pageSize}; margin: 3mm; }
    body { margin: 0 auto; width: ${contentWidth}; padding: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; line-height: 1.38; color: #111; background: #fff; }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: inherit; }
  </style>
</head>
<body>
  <pre>${escapeHtml(readableText)}</pre>
</body>
</html>`;
    } else {
      return {
        success: false,
        transport: "browser_dialog",
        error: `Unsupported browser fallback format: ${rawFormat || "empty"}`,
      };
    }

    if (typeof window !== "undefined") {
      const popup = window.open("", "_blank", "width=460,height=680");
      if (popup) {
        popup.document.write(htmlContent);
        popup.document.close();
        popup.focus();
        popup.print();
      }
    }

    return {
      success: true,
      transport: "browser_dialog",
      fallbackReason: agentFailed ? "Print Agent unavailable. Printed via browser dialog." : undefined,
    };
  } catch (err: unknown) {
    return {
      success: false,
      transport: "browser_dialog",
      error: err instanceof Error ? err.message : "Browser print failed",
      fallbackReason: agentFailed ? "Print Agent unavailable. Use browser print dialog." : undefined,
    };
  }
}

/**
 * Send acknowledgment back to Laravel backend.
 */
export async function acknowledgePrintJob(
  jobId: string,
  status: "printed" | "failed",
  failureReason?: string,
  csrfToken?: string,
): Promise<boolean> {
  try {
    const res = await fetch(`/api/v1/print-jobs/${jobId}/ack`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(csrfToken ? { "X-XSRF-TOKEN": csrfToken } : {}),
      },
      body: JSON.stringify({
        status,
        failure_reason: failureReason,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Hook for POS to continuously poll queued print jobs every 3 seconds.
 */
export function usePrintJobPoller({
  storeId,
  enabled = true,
  intervalMs = 3000,
  csrfToken = "",
  onJobStarted,
  onJobProcessed,
  onFallbackPrompt,
}: {
  storeId: string | null;
  enabled?: boolean;
  intervalMs?: number;
  csrfToken?: string;
  onJobStarted?: (job: PrintJobItem) => void;
  onJobProcessed?: (job: PrintJobItem, transport: TransportMode) => void;
  onFallbackPrompt?: (job: PrintJobItem, reason: string) => void;
}) {
  const isPollingRef = useRef(false);
  const csrfTokenRef = useRef(csrfToken);
  const onJobStartedRef = useRef(onJobStarted);
  const onJobProcessedRef = useRef(onJobProcessed);
  const onFallbackPromptRef = useRef(onFallbackPrompt);

  useEffect(() => {
    csrfTokenRef.current = csrfToken;
    onJobStartedRef.current = onJobStarted;
    onJobProcessedRef.current = onJobProcessed;
    onFallbackPromptRef.current = onFallbackPrompt;
  });

  useEffect(() => {
    if (!enabled || !storeId) return;

    const timer = setInterval(async () => {
      if (isPollingRef.current) return;
      isPollingRef.current = true;

      try {
        const tabAgentId = getTabAgentId();
        const res = await fetch(
          `/api/v1/print-jobs?store_id=${encodeURIComponent(storeId)}&status=queued&limit=3&claim=1&agent_id=${encodeURIComponent(tabAgentId)}&exclude_agent_handled=1`,
          {
            credentials: "include",
            headers: { Accept: "application/json" },
          },
        );

        if (!res.ok) return;
        const body = (await res.json()) as { data?: PrintJobItem[] };
        const jobs = body.data || [];

        for (const job of jobs) {
          onJobStartedRef.current?.(job);
          const result = await executePrintJob(job);
          if (result.skippedForCloudAgent) {
            if (result.fallbackReason) {
              onFallbackPromptRef.current?.(job, result.fallbackReason);
            }
            continue;
          }
          await acknowledgePrintJob(
            job.id,
            result.success ? "printed" : "failed",
            result.error,
            csrfTokenRef.current,
          );
          if (result.fallbackReason) {
            onFallbackPromptRef.current?.(job, result.fallbackReason);
          }
          if (result.success) {
            onJobProcessedRef.current?.(job, result.transport);
          }
        }
      } catch {
        // Silently handle transient network errors
      } finally {
        isPollingRef.current = false;
      }
    }, intervalMs);

    return () => clearInterval(timer);
  }, [storeId, enabled, intervalMs]);
}
