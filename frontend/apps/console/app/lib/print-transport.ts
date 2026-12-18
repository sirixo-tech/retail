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
  scope?: string;
}

export interface DiscoveredLocalPrinter {
  name: string;
  transport: string;
  status: string;
  connection_params?: Record<string, unknown>;
}

export type TransportMode = "agent" | "browser_raw" | "browser_dialog";

export const AGENT_URL = "http://127.0.0.1:27182";
export const DEVICE_TOKEN_KEY = "selfx_device_token";
const TAB_AGENT_ID_KEY = "selfx_print_tab_agent_id";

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
 * Fetch detailed status from the native local Print Agent on 127.0.0.1:27182.
 */
export async function getAgentStatusDetails(timeoutMs = 1200): Promise<AgentStatusDetails> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const res = await fetch(`${AGENT_URL}/status`, {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timeout);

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
      scope: typeof body.scope === "string" ? body.scope : undefined,
    };
  } catch {
    return { online: false };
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
  error?: string;
}> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${AGENT_URL}/discover`, {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) {
      return { ok: false, printers: [], error: `Print Agent returned HTTP ${res.status}` };
    }
    const body = (await res.json()) as { printers?: DiscoveredLocalPrinter[] };
    return {
      ok: true,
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
 * Best-effort non-blocking nudge to wake the local Print Agent's cloud poller immediately.
 */
export async function wakeLocalAgent(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 800);
    const token = getStoredDeviceToken();
    const res = await fetch(`${AGENT_URL}/wake`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { "X-Device-Token": token, Authorization: `Bearer ${token}` } : {}),
      },
      body: "{}",
      signal: controller.signal,
    });
    clearTimeout(timeout);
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
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${AGENT_URL}/print`, {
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
        signal: controller.signal,
      });
      clearTimeout(timeout);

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
      clearTimeout(timeout);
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
    const candidate =
      discovered.printers.find((p) => p.status !== "offline") ?? discovered.printers[0];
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

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${AGENT_URL}/print`, {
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
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      return { ok: true, offline: false };
    }
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    return { ok: false, offline: false, error: errBody?.error || `HTTP ${res.status}` };
  } catch (err: unknown) {
    clearTimeout(timeout);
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

  // Tier 1: Print Agent Transport (127.0.0.1:27182/print)
  if (options.preferredTransport !== "browser_dialog") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const payload: Record<string, unknown> = {
        job_id: job.id,
        cut: job.cut,
        drawer: job.drawer,
        command_plan: job.command_plan,
      };

      const agentRes = await fetch(`${AGENT_URL}/print`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "X-Device-Token": token, Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (agentRes.ok) {
        return { success: true, transport: "agent" };
      }
      agentFailed = true;
    } catch {
      clearTimeout(timeout);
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
