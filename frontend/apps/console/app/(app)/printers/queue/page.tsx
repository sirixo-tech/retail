"use client";

import {
  Button,
  ErrorStateBanner,
  Modal,
  PageHeader,
  confirmAction,
  notify,
} from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileText,
  ListOrdered,
  Pause,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Store as StoreIcon,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRealtimeTopic } from "../../../lib/use-realtime-sse";
import { useSmartPoll } from "../../../lib/use-smart-poll";

type StoreLocationRow = {
  id: string;
  name?: string;
  code?: string;
  location_role?: string;
  type?: string;
};

type PrinterSummary = {
  id: string;
  name: string;
  transport?: string;
  driver?: string;
  status?: string;
};

type PrintQueueJob = {
  id: string;
  kind?: string;
  purpose?: string | null;
  status: string;
  printer_id?: string | null;
  printer_name?: string | null;
  sale_id?: string | null;
  order_id?: string | null;
  reference?: string | null;
  order_number?: string | null;
  sequence?: number;
  retry_count?: number;
  attempts?: number;
  max_retries?: number;
  cut?: string | null;
  drawer?: boolean;
  failure_reason?: string | null;
  claimed_by_agent?: string | null;
  claimed_at?: string | null;
  printed_at?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  command_plan?: {
    format?: string;
    data?: string;
    printer_id?: string;
    order_id?: string;
    metadata?: Record<string, unknown>;
  } | null;
};

type QueueTab = "all" | "queued" | "printed" | "expired" | "failed" | "dead_letter";

const POLL_INTERVAL_MS = 8000;

function csrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function isQueuedStatus(status: string): boolean {
  const s = status.toLowerCase();
  return s === "queued" || s === "pending" || s === "claimed";
}

function getJobChannelMeta(job: PrintQueueJob): {
  label: string;
  badgeClass: string;
} {
  const purpose = String(job.purpose ?? "").toLowerCase();
  const kind = String(job.kind ?? "").toLowerCase();
  const metaChannel = String(job.command_plan?.metadata?.channel ?? "").toLowerCase();
  const isTest =
    purpose.includes("test") ||
    kind.includes("test") ||
    Boolean(job.command_plan?.metadata?.test_print);

  if (isTest) {
    return {
      label: "Test Print",
      badgeClass:
        "border-line bg-surface-muted text-muted",
    };
  }
  if (
    purpose.includes("packing") ||
    kind.includes("packing") ||
    kind.includes("kot") ||
    purpose.includes("department") ||
    kind.includes("department")
  ) {
    return {
      label: "Packing Slip",
      badgeClass:
        "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/45 dark:text-indigo-300",
    };
  }
  if (
    purpose.includes("label") ||
    kind.includes("label") ||
    kind.includes("barcode")
  ) {
    return {
      label: "Barcode Label",
      badgeClass:
        "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
    };
  }
  if (
    purpose.includes("online") ||
    metaChannel === "online" ||
    metaChannel === "storefront" ||
    (Boolean(job.order_id) && !job.sale_id)
  ) {
    return {
      label: "Online Invoice",
      badgeClass:
        "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/45 dark:text-sky-300",
    };
  }
  if (
    purpose === "sale" ||
    kind === "receipt" ||
    Boolean(job.sale_id)
  ) {
    return {
      label: "POS Receipt",
      badgeClass:
        "border-accent/25 bg-accent-soft text-accent-strong",
    };
  }
  const fallback = (job.purpose || job.kind || "Print Job")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    label: fallback,
    badgeClass: "border-line bg-surface-muted text-ink",
  };
}

function getJobReference(job: PrintQueueJob): string {
  const meta = job.command_plan?.metadata ?? {};
  const candidates = [
    job.order_number,
    job.reference,
    typeof meta.order_number === "string" ? meta.order_number : null,
    typeof meta.invoice_number === "string" ? meta.invoice_number : null,
    typeof meta.sale_number === "string" ? meta.sale_number : null,
    typeof meta.receipt_number === "string" ? meta.receipt_number : null,
    typeof meta.reference === "string" ? meta.reference : null,
  ];
  for (const val of candidates) {
    if (val && String(val).trim()) return String(val).trim();
  }
  if (job.order_id) return `ORD-${job.order_id.slice(0, 8).toUpperCase()}`;
  if (job.sale_id) return `SALE-${job.sale_id.slice(0, 8).toUpperCase()}`;
  return "—";
}

function getJobAttempts(job: PrintQueueJob): number {
  if (typeof job.attempts === "number" && Number.isFinite(job.attempts)) {
    return job.attempts;
  }
  if (typeof job.retry_count === "number" && Number.isFinite(job.retry_count)) {
    return job.retry_count;
  }
  return job.status === "printed" ? 1 : 0;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatTimeOnly(iso?: string | null): string {
  if (!iso) return "—";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function renderStatusBadge(status: string) {
  const s = status.toLowerCase();
  if (s === "printed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
        <CheckCircle2 size={11} />
        Printed
      </span>
    );
  }
  if (s === "expired") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-200">
        <Clock size={11} />
        Expired
      </span>
    );
  }
  if (s === "dead_letter") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-100/90 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
        <XCircle size={11} />
        Dead Letter
      </span>
    );
  }
  if (s === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
        <AlertTriangle size={11} />
        Failed
      </span>
    );
  }
  if (s === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-muted">
        <Ban size={11} />
        Cancelled
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/45 dark:text-sky-300">
      <span className="size-1.5 rounded-full bg-sky-500 animate-pulse" />
      {s === "claimed" ? "Printing" : s}
    </span>
  );
}

function tryDecodePrintablePayload(format?: string, data?: string): string | null {
  if (!data || typeof window === "undefined") return null;
  const f = String(format ?? "").toLowerCase();
  if (f !== "html" && f !== "zpl" && f !== "tspl" && f !== "text" && f !== "plain") {
    return null;
  }
  try {
    const decoded = window.atob(data);
    if (decoded.length > 16000) return `${decoded.slice(0, 16000)}\n… (truncated)`;
    return decoded;
  } catch {
    return null;
  }
}

export default function PrinterQueuePage() {
  const [stores, setStores] = useState<StoreLocationRow[]>([]);
  const [storeId, setStoreId] = useState<string>("");
  const [printers, setPrinters] = useState<PrinterSummary[]>([]);
  const [jobs, setJobs] = useState<PrintQueueJob[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  const [pollPaused, setPollPaused] = useState(false);
  const [activeTab, setActiveTab] = useState<QueueTab>("all");
  const [printerFilter, setPrinterFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [purging, setPurging] = useState(false);
  const [inspectJob, setInspectJob] = useState<PrintQueueJob | null>(null);
  const [copiedPayload, setCopiedPayload] = useState(false);

  const selectedStore = useMemo(
    () => stores.find((s) => s.id === storeId) ?? null,
    [stores, storeId],
  );
  const locationRole =
    selectedStore?.location_role === "warehouse" || selectedStore?.type === "warehouse"
      ? "warehouse"
      : "store";

  const printerNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of printers) {
      map.set(p.id, p.name);
    }
    return map;
  }, [printers]);

  const resolvePrinterName = useCallback(
    (job: PrintQueueJob): string => {
      if (job.printer_name) return job.printer_name;
      if (job.printer_id && printerNameById.has(job.printer_id)) {
        return printerNameById.get(job.printer_id)!;
      }
      const metaName = job.command_plan?.metadata?.printer_name;
      if (typeof metaName === "string" && metaName.trim()) {
        return metaName.trim();
      }
      return "Default printer";
    },
    [printerNameById],
  );

  // Load stores once on mount
  useEffect(() => {
    let active = true;
    const requestedStoreId =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("store_id")
        : null;

    fetch("/api/v1/stores", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) {
          window.location.href = "/login";
          return;
        }
        if (!res.ok) {
          const err = (await res.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          setError(err?.error?.message || "Could not load store locations.");
          setInitialLoading(false);
          return;
        }
        const body = (await res.json()) as {
          data?: {
            stores?: StoreLocationRow[];
            stats?: { active_location_id?: string };
          };
        };
        const list = body.data?.stores ?? [];
        setStores(list);
        const picked =
          (requestedStoreId ? list.find((s) => s.id === requestedStoreId) : null) ??
          list.find((s) => s.id === body.data?.stats?.active_location_id) ??
          list[0];
        if (picked?.id) {
          setStoreId(picked.id);
        } else {
          setInitialLoading(false);
        }
      })
      .catch(() => {
        if (!active) return;
        setError("Unable to reach the print queue service.");
        setInitialLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Load printers whenever storeId changes
  useEffect(() => {
    if (!storeId) return;
    let active = true;
    fetch(`/api/v1/printers?store_id=${encodeURIComponent(storeId)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { data?: PrinterSummary[] } | null) => {
        if (!active) return;
        setPrinters(Array.isArray(body?.data) ? body.data : []);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [storeId]);

  const fetchQueue = useCallback(
    async (targetStoreId: string, signal?: AbortSignal, silent = false): Promise<boolean> => {
      if (!targetStoreId) return true;
      if (!silent) {
        setRefreshing(true);
      }
      try {
        const encoded = encodeURIComponent(targetStoreId);
        const statuses = [
          "queued",
          "pending",
          "claimed",
          "printed",
          "expired",
          "failed",
          "dead_letter",
          "cancelled",
        ] as const;

        const responses = await Promise.all(
          statuses.map((st) =>
            fetch(`/api/v1/print-jobs?store_id=${encoded}&status=${st}&limit=50`, {
              credentials: "include",
              headers: { Accept: "application/json" },
              signal,
            }).catch((err) => {
              if (err instanceof DOMException && err.name === "AbortError") {
                throw err;
              }
              return null;
            }),
          ),
        );

        let anyOk = false;
        let authError: string | null = null;
        const merged = new Map<string, PrintQueueJob>();

        for (const res of responses) {
          if (!res) continue;
          if (res.status === 401) {
            window.location.href = "/login";
            return false;
          }
          if (res.status === 403) {
            const errJson = (await res.json().catch(() => null)) as {
              error?: { message?: string };
            } | null;
            authError =
              errJson?.error?.message ||
              "You do not have permission to view the print queue for this branch.";
            continue;
          }
          if (!res.ok) continue;
          anyOk = true;
          const body = (await res.json().catch(() => null)) as { data?: PrintQueueJob[] } | null;
          for (const job of body?.data ?? []) {
            if (job?.id) {
              merged.set(job.id, job);
            }
          }
        }

        if (authError && !anyOk) {
          setError(authError);
          return false;
        }
        if (!anyOk) {
          setError("Could not load print jobs. Check your connection and try again.");
          return false;
        }

        const sorted = Array.from(merged.values()).sort((a, b) => {
          const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
          const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
          return tb - ta;
        });

        setJobs(sorted);
        setError(null);
        setLastUpdatedAt(new Date());
        return true;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return true;
        }
        setError("Unable to reach the print queue service.");
        return false;
      } finally {
        setInitialLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  // Live auto-polling every 8s (automatically pauses on hidden tab or when user clicks Pause)
  useSmartPoll(
    (signal) => fetchQueue(storeId, signal, !initialLoading),
    POLL_INTERVAL_MS,
    { enabled: Boolean(storeId) && !pollPaused, immediate: true },
  );

  useRealtimeTopic(
    ["print.updated"],
    () => {
      if (storeId && !pollPaused) {
        void fetchQueue(storeId, undefined, true);
      }
    },
    { enabled: Boolean(storeId) && !pollPaused, debounceMs: 200 },
  );

  // Immediate refresh whenever storeId changes while polling is paused
  useEffect(() => {
    if (!storeId) return;
    if (pollPaused) {
      void fetchQueue(storeId);
    }
  }, [storeId, pollPaused, fetchQueue]);

  function handleStoreChange(nextStoreId: string) {
    setStoreId(nextStoreId);
    setPrinterFilter("all");
    setInitialLoading(true);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (nextStoreId) {
        url.searchParams.set("store_id", nextStoreId);
      } else {
        url.searchParams.delete("store_id");
      }
      window.history.replaceState({}, "", url.toString());
    }
  }

  const counts = useMemo(() => {
    let queued = 0;
    let printed = 0;
    let expired = 0;
    let failed = 0;
    let deadLetter = 0;
    for (const j of jobs) {
      const s = j.status.toLowerCase();
      if (isQueuedStatus(s)) queued++;
      else if (s === "printed") printed++;
      else if (s === "expired") expired++;
      else if (s === "failed") failed++;
      else if (s === "dead_letter") deadLetter++;
    }
    return {
      all: jobs.length,
      queued,
      printed,
      expired,
      failed,
      deadLetter,
      failedAndDead: failed + deadLetter,
      purgeable: printed + expired + jobs.filter((j) => j.status === "cancelled").length,
    };
  }, [jobs]);

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((job) => {
      const st = job.status.toLowerCase();
      if (activeTab === "queued" && !isQueuedStatus(st)) return false;
      if (activeTab === "printed" && st !== "printed") return false;
      if (activeTab === "expired" && st !== "expired") return false;
      if (activeTab === "failed" && st !== "failed") return false;
      if (activeTab === "dead_letter" && st !== "dead_letter") return false;

      if (printerFilter === "__default__") {
        if (job.printer_id) return false;
      } else if (printerFilter !== "all") {
        if (job.printer_id !== printerFilter) return false;
      }

      if (q) {
        const printerName = resolvePrinterName(job).toLowerCase();
        const ref = getJobReference(job).toLowerCase();
        const channel = getJobChannelMeta(job).label.toLowerCase();
        const hay = [
          job.id,
          job.kind ?? "",
          job.purpose ?? "",
          job.status,
          printerName,
          ref,
          channel,
          job.failure_reason ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, activeTab, printerFilter, search, resolvePrinterName]);

  async function handleRetryJob(job: PrintQueueJob) {
    setBusyJobId(job.id);
    try {
      const res = await fetch(`/api/v1/print-jobs/${encodeURIComponent(job.id)}/retry`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
      });
      const body = (await res.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      if (!res.ok) {
        notify.error(body?.error?.message || body?.message || "Could not retry print job.");
        return;
      }
      notify.success(`Job #${job.id.slice(0, 8)} requeued for printing.`);
      if (storeId) await fetchQueue(storeId);
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleCancelJob(job: PrintQueueJob) {
    const confirmed = await confirmAction({
      title: `Cancel print job #${job.id.slice(0, 8)}?`,
      message: `This removes the queued ${getJobChannelMeta(job).label.toLowerCase()} for ${resolvePrinterName(job)} from the active queue so it will not print.`,
      confirmLabel: "Cancel job",
      cancelLabel: "Keep queued",
      tone: "danger",
    });
    if (!confirmed) return;

    setBusyJobId(job.id);
    try {
      const res = await fetch(`/api/v1/print-jobs/${encodeURIComponent(job.id)}/cancel`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
      });
      const body = (await res.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      if (!res.ok) {
        notify.error(body?.error?.message || body?.message || "Could not cancel print job.");
        return;
      }
      notify.success(`Print job #${job.id.slice(0, 8)} cancelled.`);
      if (storeId) await fetchQueue(storeId);
    } finally {
      setBusyJobId(null);
    }
  }

  async function handlePurgeCompleted() {
    if (!storeId) return;
    const confirmed = await confirmAction({
      title: "Clear completed & old print jobs?",
      message:
        "This permanently removes printed, expired, and cancelled jobs from this location's print queue history. Active queued jobs are untouched.",
      confirmLabel: "Clear completed",
      cancelLabel: "Cancel",
      tone: "warning",
    });
    if (!confirmed) return;

    setPurging(true);
    try {
      const res = await fetch("/api/v1/print-jobs/purge", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({
          store_id: storeId,
          statuses: ["printed", "expired", "cancelled"],
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { purged?: number; deleted?: number };
        error?: { message?: string };
        message?: string;
      } | null;
      if (!res.ok) {
        notify.error(
          body?.error?.message || body?.message || "Could not clear completed print jobs.",
        );
        return;
      }
      const deletedCount = body?.data?.purged ?? body?.data?.deleted;
      notify.success(
        typeof deletedCount === "number"
          ? `Cleared ${deletedCount} completed/old print job${deletedCount === 1 ? "" : "s"}.`
          : "Completed and old print jobs cleared.",
      );
      await fetchQueue(storeId);
    } finally {
      setPurging(false);
    }
  }

  function copyPayloadJson(job: PrintQueueJob) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(JSON.stringify(job, null, 2));
    setCopiedPayload(true);
    notify.success("Print job payload JSON copied.");
    setTimeout(() => setCopiedPayload(false), 2000);
  }

  const backToPrintersHref = storeId
    ? `/printers?store_id=${encodeURIComponent(storeId)}`
    : "/printers";

  const inspectDecodedText = inspectJob
    ? tryDecodePrintablePayload(inspectJob.command_plan?.format, inspectJob.command_plan?.data)
    : null;

  return (
    <div className="space-y-5 pb-12">
      {/* Breadcrumb + Back to Printers */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <ol className="flex items-center gap-1.5 text-xs text-muted">
          <li>
            <Link href="/printers" className="transition hover:text-ink">
              Devices
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li>
            <Link href={backToPrintersHref} className="transition hover:text-ink">
              Printers
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li className="font-semibold text-ink">Printer Queue</li>
        </ol>

        <Link
          href={backToPrintersHref}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
        >
          <ArrowLeft size={13} />
          Back to Printers
        </Link>
      </nav>

      {/* Canonical PageHeader with KPI Chips & Live Controls */}
      <PageHeader
        icon={<ListOrdered className="h-5 w-5" />}
        title="Printer Queue"
        description="Inspect live print jobs, retry failed or expired receipts, cancel stuck jobs, and purge completed queue history."
        chips={[
          {
            label: `${counts.queued} Queued`,
            tone: counts.queued > 0 ? "info" : "neutral",
          },
          {
            label: `${counts.printed} Printed`,
            tone: counts.printed > 0 ? "ok" : "neutral",
          },
          {
            label: `${counts.expired} Expired`,
            tone: counts.expired > 0 ? "warn" : "neutral",
          },
          {
            label: `${counts.failedAndDead} Failed / Dead Letter`,
            tone: counts.failedAndDead > 0 ? "danger" : "neutral",
          },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* Store / Location Selector */}
            {stores.length > 0 ? (
              <div className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 text-xs text-ink shadow-2xs">
                {locationRole === "warehouse" ? (
                  <Building2 size={13} className="shrink-0 text-info" />
                ) : (
                  <StoreIcon size={13} className="shrink-0 text-accent" />
                )}
                <select
                  aria-label="Select store or warehouse"
                  value={storeId}
                  onChange={(e) => handleStoreChange(e.target.value)}
                  className="max-w-[190px] cursor-pointer bg-transparent pr-1 text-xs font-semibold text-ink outline-none"
                >
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name || s.code || s.id}
                      {s.location_role === "warehouse" || s.type === "warehouse"
                        ? " (Warehouse)"
                        : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {/* Live Polling Pause / Resume Toggle */}
            <button
              type="button"
              onClick={() => setPollPaused((p) => !p)}
              title={
                pollPaused
                  ? "Resume automatic 8-second live queue updates"
                  : "Pause automatic 8-second live queue updates"
              }
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold shadow-2xs transition ${
                pollPaused
                  ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-200"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
              }`}
            >
              {pollPaused ? (
                <>
                  <Play size={12} />
                  <span>Paused</span>
                </>
              ) : (
                <>
                  <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <Pause size={12} />
                  <span>Live (8s)</span>
                </>
              )}
            </button>

            {/* Manual Refresh */}
            <Button
              variant="secondary"
              size="sm"
              disabled={refreshing || !storeId}
              onClick={() => storeId && void fetchQueue(storeId)}
              title="Refresh print queue now"
              aria-label="Refresh print queue"
            >
              <RefreshCw size={13} className={refreshing ? "animate-spin text-accent" : ""} />
              <span>Refresh</span>
            </Button>

            {/* Clear Completed / Old */}
            <Button
              variant="secondary"
              size="sm"
              disabled={purging || !storeId || counts.purgeable === 0}
              onClick={() => void handlePurgeCompleted()}
              title="Remove printed, expired, and cancelled jobs from queue history"
            >
              <Trash2 size={13} className="text-muted" />
              <span>{purging ? "Clearing..." : "Clear Completed / Old"}</span>
            </Button>
          </div>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load print queue"
          message={error}
          onRetry={() => storeId && void fetchQueue(storeId)}
          retrying={refreshing}
        />
      ) : null}

      {/* Filter Tabs + Printer Dropdown + Search Input */}
      <section className="space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Filter print jobs by status"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                { id: "all", label: "All", count: counts.all },
                { id: "queued", label: "Queued", count: counts.queued },
                { id: "printed", label: "Printed", count: counts.printed },
                { id: "expired", label: "Expired", count: counts.expired },
                { id: "failed", label: "Failed", count: counts.failed },
                { id: "dead_letter", label: "Dead Letter", count: counts.deadLetter },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              const isWarn = tab.id === "expired" && tab.count > 0;
              const isDanger =
                (tab.id === "failed" || tab.id === "dead_letter") && tab.count > 0;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "border-accent bg-accent-soft text-accent-strong"
                      : isDanger
                        ? "border-rose-200 bg-rose-50/70 text-rose-700 hover:bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300"
                        : isWarn
                          ? "border-amber-300/80 bg-amber-50/70 text-amber-900 hover:bg-amber-50 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200"
                          : "border-line bg-bg text-muted hover:text-ink"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="num rounded-md bg-surface/80 px-1.5 py-0.5 text-[10.5px] font-bold text-ink">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="text-[11px] text-muted">
            Showing <span className="font-semibold text-ink">{filteredJobs.length}</span> of{" "}
            <span className="font-semibold text-ink">{jobs.length}</span> jobs
            {lastUpdatedAt ? (
              <span> · Updated {lastUpdatedAt.toLocaleTimeString()}</span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order #, job ID, printer, channel, or error..."
              aria-label="Search print queue"
              className="h-9.5 w-full rounded-xl border border-line bg-bg pr-8 pl-9 text-xs text-ink outline-none transition placeholder:text-muted focus:border-accent"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted hover:text-ink"
              >
                <X size={13} />
              </button>
            ) : null}
          </div>

          {/* Printer Filter Dropdown */}
          <div className="inline-flex h-9.5 items-center gap-2 rounded-xl border border-line bg-bg px-3 text-xs text-ink sm:w-[230px]">
            <Printer size={13} className="shrink-0 text-muted" />
            <select
              aria-label="Filter by printer"
              value={printerFilter}
              onChange={(e) => setPrinterFilter(e.target.value)}
              className="w-full cursor-pointer bg-transparent text-xs font-medium text-ink outline-none"
            >
              <option value="all">All Printers</option>
              {printers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="__default__">Default / Unassigned</option>
            </select>
          </div>
        </div>
      </section>

      {/* Queue Table (Desktop) & Responsive Cards (Mobile) */}
      <section className="rounded-2xl border border-line bg-surface shadow-2xs">
        {initialLoading ? (
          <div className="p-12 text-center text-xs text-muted">
            <RefreshCw size={18} className="mx-auto animate-spin text-accent" />
            <p className="mt-2">Loading print queue...</p>
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <Printer size={26} className="mx-auto text-muted/60" />
            <p className="mt-2.5 text-sm font-semibold text-ink">
              {jobs.length === 0 ? "Print queue is empty" : "No print jobs match your filters"}
            </p>
            <p className="mt-1 text-xs text-muted">
              {jobs.length === 0
                ? "POS receipts, online order invoices, packing slips, and test prints for this location will appear here in real time."
                : "Try switching status tabs, selecting All Printers, or clearing your search query."}
            </p>
            {(activeTab !== "all" || printerFilter !== "all" || search) ? (
              <div className="mt-4">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setActiveTab("all");
                    setPrinterFilter("all");
                    setSearch("");
                  }}
                >
                  Reset filters
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[960px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-bg/60 text-[10.5px] font-bold uppercase tracking-wider text-muted">
                    <th className="px-4 py-3">Job ID</th>
                    <th className="px-4 py-3">Type / Channel</th>
                    <th className="px-4 py-3">Printer</th>
                    <th className="px-4 py-3">Reference / Order #</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-center">Attempts</th>
                    <th className="px-4 py-3">Created / Expires</th>
                    <th className="px-4 py-3">Failure Reason</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredJobs.map((job) => {
                    const channel = getJobChannelMeta(job);
                    const printerLabel = resolvePrinterName(job);
                    const refLabel = getJobReference(job);
                    const attempts = getJobAttempts(job);
                    const queued = isQueuedStatus(job.status);
                    const canRetry = !queued;
                    const isBusy = busyJobId === job.id;
                    const formatTag = job.command_plan?.format
                      ? String(job.command_plan.format).toUpperCase()
                      : null;

                    return (
                      <tr key={job.id} className="transition hover:bg-bg/45">
                        <td className="px-4 py-3">
                          <div
                            className="font-mono text-[11.5px] font-semibold text-ink"
                            title={job.id}
                          >
                            #{job.id.slice(0, 8)}
                          </div>
                          {typeof job.sequence === "number" && job.sequence > 1 ? (
                            <span className="text-[10px] text-muted">Seq #{job.sequence}</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${channel.badgeClass}`}
                            >
                              {channel.label}
                            </span>
                            {formatTag ? (
                              <span className="rounded bg-bg px-1.5 py-0.5 font-mono text-[10px] text-muted">
                                {formatTag}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-medium text-ink">{printerLabel}</td>
                        <td className="px-4 py-3 font-mono text-[11.5px] text-ink">
                          {refLabel}
                        </td>
                        <td className="px-4 py-3">{renderStatusBadge(job.status)}</td>
                        <td className="num px-4 py-3 text-center font-semibold text-ink">
                          {attempts}
                          {typeof job.max_retries === "number" ? (
                            <span className="text-muted">/{job.max_retries}</span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[11px]">
                          <div className="text-ink">{formatDateTime(job.created_at)}</div>
                          {queued && job.expires_at ? (
                            <div className="mt-0.5 text-[10.5px] text-amber-700 dark:text-amber-300">
                              Expires {formatTimeOnly(job.expires_at)}
                            </div>
                          ) : job.printed_at ? (
                            <div className="mt-0.5 text-[10.5px] text-emerald-700 dark:text-emerald-400">
                              Printed {formatTimeOnly(job.printed_at)}
                            </div>
                          ) : null}
                        </td>
                        <td className="max-w-[230px] px-4 py-3 text-[11px]">
                          {job.failure_reason ? (
                            <span
                              title={job.failure_reason}
                              className={`line-clamp-2 ${
                                job.status === "expired"
                                  ? "text-amber-800 dark:text-amber-300"
                                  : "text-rose-600 dark:text-rose-300"
                              }`}
                            >
                              {job.failure_reason}
                            </span>
                          ) : (
                            <span className="text-faint">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setInspectJob(job)}
                              title="Inspect job payload & metadata"
                              aria-label={`Inspect payload for job ${job.id.slice(0, 8)}`}
                              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/50 hover:bg-surface-muted hover:text-ink"
                            >
                              <Eye size={14} />
                            </button>
                            {canRetry ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRetryJob(job)}
                                title={
                                  job.status === "printed"
                                    ? "Reprint job"
                                    : "Retry / Reprint job with fresh expiry"
                                }
                                aria-label={`Retry or reprint job ${job.id.slice(0, 8)}`}
                                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-ink transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <RotateCcw
                                  size={14}
                                  className={isBusy ? "animate-spin" : ""}
                                />
                              </button>
                            ) : null}
                            {queued ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleCancelJob(job)}
                                title="Cancel queued print job"
                                aria-label={`Cancel queued job ${job.id.slice(0, 8)}`}
                                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/60"
                              >
                                <Ban size={14} />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile / Tablet Responsive Cards */}
            <div className="divide-y divide-line lg:hidden">
              {filteredJobs.map((job) => {
                const channel = getJobChannelMeta(job);
                const printerLabel = resolvePrinterName(job);
                const refLabel = getJobReference(job);
                const attempts = getJobAttempts(job);
                const queued = isQueuedStatus(job.status);
                const isBusy = busyJobId === job.id;

                return (
                  <article key={job.id} className="space-y-3 p-4 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-semibold text-ink">
                            #{job.id.slice(0, 8)}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${channel.badgeClass}`}
                          >
                            {channel.label}
                          </span>
                        </div>
                        <div className="mt-1 text-muted">
                          {printerLabel} · Ref <span className="font-mono text-ink">{refLabel}</span>
                        </div>
                      </div>
                      {renderStatusBadge(job.status)}
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-bg/50 p-2.5 text-[11px]">
                      <div>
                        <div className="text-muted">Created</div>
                        <div className="font-medium text-ink">
                          {formatDateTime(job.created_at)}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted">Attempts / Expiry</div>
                        <div className="font-medium text-ink">
                          {attempts} attempt{attempts === 1 ? "" : "s"}
                          {queued && job.expires_at
                            ? ` · Exp ${formatTimeOnly(job.expires_at)}`
                            : ""}
                        </div>
                      </div>
                    </div>

                    {job.failure_reason ? (
                      <div className="rounded-xl border border-rose-200/80 bg-rose-50/70 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300">
                        {job.failure_reason}
                      </div>
                    ) : null}

                    <div className="flex items-center justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setInspectJob(job)}
                      >
                        <Eye size={12} />
                        Inspect
                      </Button>
                      {!queued ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleRetryJob(job)}
                        >
                          <RotateCcw size={12} className={isBusy ? "animate-spin" : ""} />
                          Retry / Reprint
                        </Button>
                      ) : (
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleCancelJob(job)}
                        >
                          <Ban size={12} />
                          Cancel
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Inspect Payload Modal */}
      <Modal
        open={Boolean(inspectJob)}
        onClose={() => {
          setInspectJob(null);
          setCopiedPayload(false);
        }}
        size="lg"
        title={
          inspectJob ? (
            <span className="flex items-center gap-2">
              <FileText size={16} className="text-accent" />
              <span>Print Job #{inspectJob.id.slice(0, 8)}</span>
            </span>
          ) : (
            "Print Job Payload"
          )
        }
        description={
          inspectJob
            ? `${getJobChannelMeta(inspectJob).label} · ${resolvePrinterName(inspectJob)} · Ref ${getJobReference(inspectJob)}`
            : undefined
        }
        footer={
          inspectJob ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => copyPayloadJson(inspectJob)}
              >
                {copiedPayload ? (
                  <>
                    <Check size={13} className="text-emerald-600" />
                    Copied JSON
                  </>
                ) : (
                  <>
                    <Copy size={13} />
                    Copy full JSON
                  </>
                )}
              </Button>
              <div className="flex items-center gap-2">
                {!isQueuedStatus(inspectJob.status) ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyJobId === inspectJob.id}
                    onClick={() => void handleRetryJob(inspectJob)}
                  >
                    <RotateCcw
                      size={13}
                      className={busyJobId === inspectJob.id ? "animate-spin" : ""}
                    />
                    Retry / Reprint
                  </Button>
                ) : null}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setInspectJob(null);
                    setCopiedPayload(false);
                  }}
                >
                  Close
                </Button>
              </div>
            </div>
          ) : null
        }
      >
        {inspectJob ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-bg/50 p-3.5 sm:grid-cols-3">
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Status
                </div>
                <div className="mt-1">{renderStatusBadge(inspectJob.status)}</div>
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Format / Cut
                </div>
                <div className="mt-1 font-mono font-semibold text-ink">
                  {(inspectJob.command_plan?.format || "raw").toUpperCase()}
                  {inspectJob.cut ? ` · cut:${inspectJob.cut}` : ""}
                  {inspectJob.drawer ? " · drawer" : ""}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Attempts
                </div>
                <div className="num mt-1 font-semibold text-ink">
                  {getJobAttempts(inspectJob)}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Full Job ID
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-ink">
                  {inspectJob.id}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Created
                </div>
                <div className="mt-1 text-ink">{formatDateTime(inspectJob.created_at)}</div>
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Expires
                </div>
                <div className="mt-1 text-ink">{formatDateTime(inspectJob.expires_at)}</div>
              </div>
            </div>

            {inspectJob.failure_reason ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                <div className="font-semibold">Failure Reason</div>
                <p className="mt-0.5 leading-relaxed">{inspectJob.failure_reason}</p>
              </div>
            ) : null}

            {inspectDecodedText ? (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Decoded Payload Preview ({inspectJob.command_plan?.format?.toUpperCase()})
                </div>
                <pre className="max-h-48 overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11px] leading-relaxed text-ink">
                  {inspectDecodedText}
                </pre>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Command Plan &amp; Job Metadata (JSON)
              </div>
              <pre className="max-h-72 overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11px] leading-relaxed text-ink">
                {JSON.stringify(
                  {
                    id: inspectJob.id,
                    kind: inspectJob.kind,
                    purpose: inspectJob.purpose,
                    status: inspectJob.status,
                    printer_id: inspectJob.printer_id,
                    sale_id: inspectJob.sale_id,
                    order_id: inspectJob.order_id,
                    claimed_by_agent: inspectJob.claimed_by_agent,
                    command_plan: inspectJob.command_plan
                      ? {
                          ...inspectJob.command_plan,
                          data: inspectJob.command_plan.data
                            ? `${inspectJob.command_plan.data.slice(0, 120)}${
                                inspectJob.command_plan.data.length > 120
                                  ? `… (${inspectJob.command_plan.data.length} base64 chars)`
                                  : ""
                              }`
                            : undefined,
                        }
                      : null,
                  },
                  null,
                  2,
                )}
              </pre>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
