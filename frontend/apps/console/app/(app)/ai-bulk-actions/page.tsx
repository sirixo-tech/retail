"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal, SettingsToggleRow, notify } from "@selfx/ui";
import {
  AlertCircle,
  Barcode,
  Check,
  CheckCircle2,
  Cpu,
  FileText,
  Filter,
  ImageIcon,
  Languages,
  LayoutGrid,
  Loader2,
  Percent,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import {
  extractApiError,
  formatAiCreditsLabel,
  isUnlimitedAiCredits,
  readXsrfCookie,
  safeParseJson,
} from "@/lib/ai-helpers";

interface BulkSummary {
  is_ai_ready: boolean;
  image_ai_ready?: boolean;
  credits_left: number | null;
  unlimited?: boolean;
  resets_on?: string;
  total_items: number;
  total_categories: number;
  missing: {
    descriptions?: number;
    item_images?: number;
    barcodes?: number;
    hsn_gst?: number;
    category_images?: number;
    reorder_points?: number;
  };
  categories: Array<{ id: string; name: string }>;
}

interface BulkJobErrorEntry {
  entity_id?: string;
  name?: string;
  error?: string;
}

interface BulkJobState {
  id: string;
  action: string;
  label: string;
  status: string;
  total_items: number;
  completed_items: number;
  failed_items: number;
  errors: BulkJobErrorEntry[];
}

interface TranslationRunEntry {
  code: string;
  label: string;
  status: "pending" | "running" | "done" | "error";
  translated_count: number;
  skipped_count: number;
  total_count: number;
  provider?: string | null;
  error?: string;
}

const TRANSLATOR_LANGUAGES = [
  { code: "hi", label: "Hindi", native: "हिन्दी" },
  { code: "kn", label: "Kannada", native: "ಕನ್ನಡ" },
  { code: "ta", label: "Tamil", native: "தமிழ்" },
  { code: "te", label: "Telugu", native: "తెలుగు" },
  { code: "mr", label: "Marathi", native: "मराठी" },
  { code: "bn", label: "Bengali", native: "বাংলা" },
  { code: "gu", label: "Gujarati", native: "ગુજરાતી" },
  { code: "ml", label: "Malayalam", native: "മലയാളം" },
  { code: "pa", label: "Punjabi", native: "ਪੰਜਾਬੀ" },
  { code: "ar", label: "Arabic", native: "العربية" },
  { code: "es", label: "Spanish", native: "Español" },
  { code: "fr", label: "French", native: "Français" },
] as const;

const BULK_ACTION_LABELS: Record<string, string> = {
  fill_descriptions: "SEO Product Descriptions",
  assign_barcodes: "Auto-Assign EAN-13 Barcodes",
  infer_hsn_gst: "Infer GST Rates & HSN Codes",
  generate_item_images: "E-Commerce Product Studio Images",
  generate_category_images: "Department & Aisle Banners",
  smart_reorder_points: "Smart Reorder Points",
};

function parseJobErrors(raw: unknown): BulkJobErrorEntry[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is BulkJobErrorEntry => Boolean(item && typeof item === "object"));
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is BulkJobErrorEntry => Boolean(item && typeof item === "object"));
      }
    } catch {
      return [{ error: raw }];
    }
  }
  return [];
}

export default function AiBulkActionsPage() {
  const [summary, setSummary] = useState<BulkSummary | null>(null);
  const [allCategories, setAllCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [runningAction, setRunningAction] = useState<string | null>(null);

  // Queued bulk media job polling state
  const [activeJob, setActiveJob] = useState<BulkJobState | null>(null);
  const pollFailCountRef = useRef(0);

  // Bulk Multilingual Translator modal state
  const [translatorOpen, setTranslatorOpen] = useState(false);
  const [selectedLangs, setSelectedLangs] = useState<string[]>(["hi"]);
  const [translatorCategory, setTranslatorCategory] = useState<string>("");
  const [translatorLimit, setTranslatorLimit] = useState<string>("50");
  const [translatorOverwrite, setTranslatorOverwrite] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translationResults, setTranslationResults] = useState<TranslationRunEntry[]>([]);

  const loadSummary = useCallback(async (categoryId: string) => {
    setLoading(true);
    setSummaryError(null);
    try {
      const qs = categoryId ? `?category_id=${encodeURIComponent(categoryId)}` : "";
      const res = await fetch(`/api/v1/ai/bulk-summary${qs}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const json = await safeParseJson<{
        data?: BulkSummary;
        error?: { message?: string };
        message?: string;
      }>(res);

      if (res.ok && json?.data) {
        const d = json.data;
        setSummary({
          ...d,
          credits_left: typeof d.credits_left === "number" ? d.credits_left : null,
          unlimited: isUnlimitedAiCredits(d.credits_left, d.unlimited),
        });
        if (Array.isArray(d.categories) && d.categories.length > 0) {
          setAllCategories((prev) => (prev.length === 0 || !categoryId ? d.categories : prev));
        }
      } else {
        const msg = extractApiError(json, res.status, "Failed to load catalog AI audit summary.");
        setSummaryError(msg);
        notify.error(msg);
      }
    } catch {
      const msg = "Failed to load catalog AI audit summary.";
      setSummaryError(msg);
      notify.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(selectedCategory);
  }, [selectedCategory, loadSummary]);

  // Poll queued bulk job every 2s until completed or failed
  const activeJobId = activeJob?.id ?? null;
  const activeJobTerminal =
    activeJob?.status === "completed" || activeJob?.status === "failed";

  useEffect(() => {
    if (!activeJobId || activeJobTerminal) return;
    let alive = true;
    let timerId: number | null = null;

    const pollOnce = async () => {
      try {
        const res = await fetch(`/api/v1/ai/bulk-jobs/${encodeURIComponent(activeJobId)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        const json = await safeParseJson<{
          data?: {
            id?: string;
            status?: string;
            total_items?: number;
            completed_items?: number;
            processed_items?: number;
            failed_items?: number;
            errors?: unknown;
            errors_json?: unknown;
          };
          error?: { message?: string };
          message?: string;
        }>(res);

        if (!alive) return;

        if (!res.ok || !json?.data) {
          pollFailCountRef.current += 1;
          if (res.status === 404 || pollFailCountRef.current >= 5) {
            const errMsg = extractApiError(json, res.status, "Unable to read background job status.");
            setActiveJob((prev) =>
              prev
                ? {
                    ...prev,
                    status: "failed",
                    errors: [...prev.errors, { error: errMsg }],
                  }
                : null,
            );
            notify.error(errMsg);
            return;
          }
          timerId = window.setTimeout(() => void pollOnce(), 2000);
          return;
        }

        pollFailCountRef.current = 0;
        const d = json.data;
        const nextStatus = String(d.status || "running").toLowerCase();
        const completed = Number(d.completed_items ?? d.processed_items ?? 0);
        const failed = Number(d.failed_items ?? 0);
        const total = Math.max(Number(d.total_items ?? 0), completed + failed);
        const parsedErrors = parseJobErrors(d.errors ?? d.errors_json);

        setActiveJob((prev) =>
          prev
            ? {
                ...prev,
                status: nextStatus,
                total_items: total,
                completed_items: completed,
                failed_items: failed,
                errors: parsedErrors,
              }
            : null,
        );

        if (nextStatus === "completed" || nextStatus === "failed") {
          if (nextStatus === "completed") {
            notify.success(
              failed > 0
                ? `Bulk job completed: ${completed} succeeded, ${failed} failed.`
                : `Bulk job completed: ${completed} item(s) updated.`,
            );
          } else {
            notify.error(
              parsedErrors[0]?.error || `Bulk job failed (${failed} of ${total} failed).`,
            );
          }
          void loadSummary(selectedCategory);
          return;
        }

        timerId = window.setTimeout(() => void pollOnce(), 2000);
      } catch {
        if (!alive) return;
        pollFailCountRef.current += 1;
        if (pollFailCountRef.current >= 5) {
          notify.error("Lost connection while polling bulk job progress.");
          return;
        }
        timerId = window.setTimeout(() => void pollOnce(), 2000);
      }
    };

    timerId = window.setTimeout(() => void pollOnce(), 2000);

    return () => {
      alive = false;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activeJobId, activeJobTerminal, loadSummary, selectedCategory]);

  async function handleRun(action: string, limit: number) {
    if (!summary?.is_ai_ready) {
      notify.error("AI service is not configured by Super Admin yet.");
      return;
    }

    setRunningAction(action);
    try {
      const xsrf = readXsrfCookie();
      const res = await fetch("/api/v1/ai/bulk-run", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}),
        },
        body: JSON.stringify({
          action,
          category_id: selectedCategory || null,
          limit,
        }),
      });

      const json = await safeParseJson<{
        data?: {
          queued?: boolean;
          job_id?: string;
          total_items?: number;
          updated_count?: number;
          message?: string;
        };
        queued?: boolean;
        job_id?: string;
        error?: { message?: string };
        message?: string;
      }>(res);

      if (!res.ok) {
        throw new Error(extractApiError(json, res.status, "Failed to execute bulk action."));
      }

      const queued = Boolean(json?.data?.queued ?? json?.queued);
      const jobId = json?.data?.job_id ?? json?.job_id;
      if (queued && jobId) {
        pollFailCountRef.current = 0;
        setActiveJob({
          id: String(jobId),
          action,
          label: BULK_ACTION_LABELS[action] ?? action,
          status: "queued",
          total_items: Number(json?.data?.total_items ?? limit),
          completed_items: 0,
          failed_items: 0,
          errors: [],
        });
        notify.info(
          json?.data?.message ||
            "Bulk AI image job queued. Tracking live progress below...",
        );
        return;
      }

      notify.success(json?.data?.message || "AI bulk action completed successfully.");
      await loadSummary(selectedCategory);
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to execute AI action.");
    } finally {
      setRunningAction(null);
    }
  }

  function openTranslatorModal() {
    setTranslatorCategory(selectedCategory);
    setTranslationResults([]);
    setTranslatorOpen(true);
  }

  function toggleTranslatorLanguage(code: string) {
    setSelectedLangs((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  }

  async function handleRunBulkTranslator() {
    if (!summary?.is_ai_ready) {
      notify.error("AI service is not configured by Super Admin yet.");
      return;
    }
    if (selectedLangs.length === 0) {
      notify.error("Select at least one target language.");
      return;
    }

    const targets = TRANSLATOR_LANGUAGES.filter((lang) => selectedLangs.includes(lang.code));
    setTranslating(true);
    setTranslationResults(
      targets.map((lang) => ({
        code: lang.code,
        label: lang.label,
        status: "pending",
        translated_count: 0,
        skipped_count: 0,
        total_count: 0,
      })),
    );

    const xsrf = readXsrfCookie();
    const parsedLimit = Number(translatorLimit);
    let grandTranslated = 0;
    let errorCount = 0;

    try {
      for (const lang of targets) {
        setTranslationResults((prev) =>
          prev.map((row) => (row.code === lang.code ? { ...row, status: "running" } : row)),
        );

        try {
          const res = await fetch("/api/v1/ai/translate-all-products", {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}),
            },
            body: JSON.stringify({
              target_language: lang.label,
              language_code: lang.code,
              overwrite: translatorOverwrite,
              category_id: translatorCategory || null,
              ...(Number.isFinite(parsedLimit) && parsedLimit > 0 ? { limit: parsedLimit } : {}),
            }),
          });

          const json = await safeParseJson<{
            data?: {
              translated_count?: number;
              skipped_count?: number;
              total_count?: number;
              provider?: string | null;
            };
            error?: { message?: string };
            message?: string;
          }>(res);

          if (!res.ok || !json?.data) {
            errorCount += 1;
            const errMsg = extractApiError(
              json,
              res.status,
              `Failed to translate catalog into ${lang.label}.`,
            );
            setTranslationResults((prev) =>
              prev.map((row) =>
                row.code === lang.code ? { ...row, status: "error", error: errMsg } : row,
              ),
            );
            continue;
          }

          const translatedCount = Number(json.data.translated_count ?? 0);
          grandTranslated += translatedCount;
          setTranslationResults((prev) =>
            prev.map((row) =>
              row.code === lang.code
                ? {
                    ...row,
                    status: "done",
                    translated_count: translatedCount,
                    skipped_count: Number(json.data?.skipped_count ?? 0),
                    total_count: Number(json.data?.total_count ?? 0),
                    provider: json.data?.provider ?? null,
                  }
                : row,
            ),
          );
        } catch {
          errorCount += 1;
          setTranslationResults((prev) =>
            prev.map((row) =>
              row.code === lang.code
                ? { ...row, status: "error", error: "Network error while translating." }
                : row,
            ),
          );
        }
      }

      if (errorCount === 0) {
        notify.success(
          `Translated ${grandTranslated} product entr${grandTranslated === 1 ? "y" : "ies"} across ${targets.length} language${targets.length === 1 ? "" : "s"}.`,
        );
      } else if (grandTranslated > 0) {
        notify.warning(
          `Translated ${grandTranslated} entries with ${errorCount} language error(s). Review details below.`,
        );
      } else {
        notify.error("Bulk translation failed. Verify AI settings and credit balance.");
      }

      await loadSummary(selectedCategory);
    } finally {
      setTranslating(false);
    }
  }

  const isAiReady = summary?.is_ai_ready ?? false;
  const isImageAiReady = summary?.image_ai_ready !== false;
  const isJobRunning = Boolean(activeJob && !activeJobTerminal);
  const categoryOptions = allCategories.length > 0 ? allCategories : (summary?.categories ?? []);

  const creditsSummaryText = (() => {
    if (loading && !summary) return "Checking AI credits...";
    if (isUnlimitedAiCredits(summary?.credits_left, summary?.unlimited)) {
      return "Unlimited AI credits";
    }
    if (typeof summary?.credits_left === "number") {
      return `${formatAiCreditsLabel(summary.credits_left, summary.unlimited, {
        suffix: "credits available",
      })} · resets ${summary.resets_on || "next month"}`;
    }
    return "AI credits unavailable";
  })();

  const jobProcessed = activeJob ? activeJob.completed_items + activeJob.failed_items : 0;
  const jobTotal = activeJob ? Math.max(1, activeJob.total_items) : 1;
  const jobPct = activeJob ? Math.min(100, Math.round((jobProcessed / jobTotal) * 100)) : 0;

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-16">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-ink tracking-tight">AI Bulk Actions &amp; Catalog Enrichment</h1>
            <span className="text-[10px] font-semibold bg-accent-soft text-accent px-2.5 py-0.5 rounded-full border border-accent/25 flex items-center gap-1">
              <Cpu className="h-3 w-3" /> Retail Catalog Automation
            </span>
          </div>
          <p className="text-xs text-muted mt-1">
            Fill missing catalog attributes, auto-assign barcodes, map GST tax brackets, and generate high-converting e-commerce copy. Existing values are never overwritten.
          </p>
        </div>

        <Button
          size="sm"
          variant="secondary"
          onClick={() => void loadSummary(selectedCategory)}
          disabled={loading}
          className="text-xs flex items-center gap-1.5 border-line"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      {/* Super Admin AI Guard Warning */}
      {!loading && !isAiReady && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 dark:border-amber-900/40 dark:bg-amber-950/20 p-5 shadow-xs flex items-start gap-3.5">
          <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-amber-800 dark:text-amber-300">
              AI Bulk Enrichment Inactive
            </h3>
            <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
              {summaryError ||
                "AI bulk catalog enrichments require an active AI API key configured by the Platform Super Admin in Super Admin AI Settings. Once configured, all batch enrichments will unlock automatically."}
            </p>
          </div>
        </div>
      )}

      {/* KPI & Filter Top Bar */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="text-xs font-semibold text-ink flex items-center gap-1.5 tabular-nums">
              <Zap className="h-4 w-4 text-amber-500" />
              {creditsSummaryText}
            </span>
            <span className="text-muted/40">·</span>
            <span className="text-[11px] font-bold text-muted uppercase tracking-wider">Missing Catalog Data</span>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <FileText className="h-3 w-3 text-blue-500" /> Descriptions
              </div>
              <div className="text-xl font-bold text-ink tabular-nums">
                {summary?.missing?.descriptions ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <Barcode className="h-3 w-3 text-violet-500" /> Barcodes
              </div>
              <div className="text-xl font-bold text-ink tabular-nums">
                {summary?.missing?.barcodes ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <Percent className="h-3 w-3 text-emerald-500" /> GST / HSN
              </div>
              <div className="text-xl font-bold text-ink tabular-nums">
                {summary?.missing?.hsn_gst ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <ImageIcon className="h-3 w-3 text-amber-500" /> Item Images
              </div>
              <div className="text-xl font-bold text-ink tabular-nums">
                {summary?.missing?.item_images ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <LayoutGrid className="h-3 w-3 text-purple-500" /> Category Banners
              </div>
              <div className="text-xl font-bold text-ink tabular-nums">
                {summary?.missing?.category_images ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <TrendingUp className="h-3 w-3 text-rose-500" /> Reorder Points
              </div>
              <div className="text-xl font-bold text-ink tabular-nums">
                {summary?.missing?.reorder_points ?? 0}
              </div>
            </div>
          </div>
        </div>

        {/* Category Scope Selector */}
        <div className="min-w-[220px] pt-2 md:pt-0 border-t md:border-t-0 md:border-l border-line md:pl-5 space-y-1">
          <label htmlFor="bulk-department-filter" className="text-xs font-semibold text-ink flex items-center gap-1">
            <Filter className="h-3 w-3 text-muted" /> Limit to Department
          </label>
          <select
            id="bulk-department-filter"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            disabled={loading || Boolean(runningAction) || isJobRunning}
            className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-accent disabled:opacity-60"
          >
            <option value="">All Departments</option>
            {categoryOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <p className="text-[10px] text-muted leading-tight">
            Filters eligible counts live. Actions only fill empty fields.
          </p>
        </div>
      </div>

      {/* Live Background Bulk Job Progress Card */}
      {activeJob ? (
        <div
          className={`rounded-2xl border p-5 shadow-2xs space-y-3 ${
            activeJob.status === "completed"
              ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20"
              : activeJob.status === "failed"
                ? "border-rose-200 bg-rose-50/50 dark:border-rose-900/50 dark:bg-rose-950/20"
                : "border-accent/30 bg-accent-soft/25"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {activeJob.status === "completed" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : activeJob.status === "failed" ? (
                <AlertCircle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0" />
              ) : (
                <Loader2 className="h-5 w-5 animate-spin text-accent shrink-0" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-ink">{activeJob.label}</h3>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ${
                      activeJob.status === "completed"
                        ? "border-emerald-200 bg-emerald-100/70 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                        : activeJob.status === "failed"
                          ? "border-rose-200 bg-rose-100/70 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-300"
                          : "border-accent/30 bg-surface text-accent"
                    }`}
                  >
                    {activeJob.status}
                  </span>
                </div>
                <p className="text-xs text-muted mt-0.5 tabular-nums">
                  {jobProcessed} of {activeJob.total_items} processed · {activeJob.completed_items} succeeded
                  {activeJob.failed_items > 0 ? ` · ${activeJob.failed_items} failed` : ""}
                </p>
              </div>
            </div>

            {activeJobTerminal ? (
              <button
                type="button"
                onClick={() => setActiveJob(null)}
                aria-label="Dismiss job status"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-muted hover:text-ink cursor-pointer"
              >
                <X className="h-3.5 w-3.5" /> Dismiss
              </button>
            ) : (
              <span className="text-[11px] font-medium text-muted tabular-nums">
                {jobPct}% · polling every 2s
              </span>
            )}
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-muted border border-line/60">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                activeJob.status === "completed"
                  ? "bg-emerald-500"
                  : activeJob.status === "failed"
                    ? "bg-rose-500"
                    : "bg-accent"
              }`}
              style={{ width: `${Math.max(activeJobTerminal ? jobPct : 6, jobPct)}%` }}
            />
          </div>

          {activeJob.errors.length > 0 ? (
            <div className="rounded-xl border border-rose-200 bg-surface/90 p-3 text-xs text-rose-700 dark:border-rose-900/50 dark:text-rose-300 space-y-1">
              <p className="font-semibold">
                {activeJob.errors.length} error{activeJob.errors.length === 1 ? "" : "s"} reported:
              </p>
              <ul className="list-disc pl-4 space-y-0.5">
                {activeJob.errors.slice(0, 5).map((err, idx) => (
                  <li key={`${err.entity_id ?? idx}`}>
                    {err.name ? <strong>{err.name}: </strong> : null}
                    {err.error || "Item generation failed."}
                  </li>
                ))}
                {activeJob.errors.length > 5 ? (
                  <li className="text-muted">...and {activeJob.errors.length - 5} more error(s)</li>
                ) : null}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* SECTION 1: Product Copy, Barcodes & Tax */}
      <div className="space-y-3">
        <h2 className="text-xs font-bold text-muted uppercase tracking-wider">
          Product Details, Barcodes &amp; Compliance
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Card 1: Fill missing descriptions */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col justify-between space-y-4 hover:border-line-strong transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 flex items-center justify-center">
                  <FileText className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200/60 dark:border-blue-900/40 px-2 py-0.5 rounded-full tabular-nums">
                  {summary?.missing?.descriptions ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-ink">SEO Product Descriptions</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Write detailed customer-facing retail product descriptions, usage benefits, and specifications.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-line flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 50 / run</div>
              <Button
                size="sm"
                onClick={() => void handleRun("fill_descriptions", 50)}
                disabled={Boolean(runningAction) || isJobRunning || !isAiReady || (summary?.missing?.descriptions ?? 0) === 0}
                className="text-xs bg-accent text-accent-ink hover:opacity-95 h-8 px-4 shadow-xs"
              >
                {runningAction === "fill_descriptions" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>

          {/* Card 2: Assign Barcodes & EAN-13 */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col justify-between space-y-4 hover:border-line-strong transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-violet-50 dark:bg-violet-950/40 text-violet-600 flex items-center justify-center">
                  <Barcode className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/40 border border-violet-200/60 dark:border-violet-900/40 px-2 py-0.5 rounded-full tabular-nums">
                  {summary?.missing?.barcodes ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-ink">Auto-Assign EAN-13 Barcodes</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Generate standard 13-digit retail barcode numbers for items lacking barcodes for instant POS scanner compatibility.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-line flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 50 / run</div>
              <Button
                size="sm"
                onClick={() => void handleRun("assign_barcodes", 50)}
                disabled={Boolean(runningAction) || isJobRunning || !isAiReady || (summary?.missing?.barcodes ?? 0) === 0}
                className="text-xs bg-accent text-accent-ink hover:opacity-95 h-8 px-4 shadow-xs"
              >
                {runningAction === "assign_barcodes" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>

          {/* Card 3: Infer GST Rates & HSN */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col justify-between space-y-4 hover:border-line-strong transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center">
                  <Percent className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-900/40 px-2 py-0.5 rounded-full tabular-nums">
                  {summary?.missing?.hsn_gst ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-ink">Infer GST Rates &amp; HSN Codes</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Auto-classify products into 0%, 5%, 12%, 18%, or 28% GST tax brackets and map official 4-digit HSN codes.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-line flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 50 / run</div>
              <Button
                size="sm"
                onClick={() => void handleRun("infer_hsn_gst", 50)}
                disabled={Boolean(runningAction) || isJobRunning || !isAiReady || (summary?.missing?.hsn_gst ?? 0) === 0}
                className="text-xs bg-accent text-accent-ink hover:opacity-95 h-8 px-4 shadow-xs"
              >
                {runningAction === "infer_hsn_gst" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: Studio Photography & Category Banners */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold text-muted uppercase tracking-wider">
            Product Images &amp; Visual Catalog
          </h2>
          {isAiReady && !isImageAiReady ? (
            <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
              Image AI provider (Gemini/OpenAI) is not configured in Super Admin AI Settings.
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 4: Generate studio item images */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col justify-between space-y-4 hover:border-line-strong transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 flex items-center justify-center">
                  <ImageIcon className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-900/40 px-2 py-0.5 rounded-full tabular-nums">
                  {summary?.missing?.item_images ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-ink">E-Commerce Product Studio Images</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Generate studio-quality retail product photos with clean neutral backdrops for items lacking images.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-line flex items-center justify-between">
              <div className="text-[11px] text-muted">
                {summary?.unlimited ? "Up to 15 / run · Unlimited" : "Up to 15 / run · 5 credits each"}
              </div>
              <Button
                size="sm"
                onClick={() => void handleRun("generate_item_images", 15)}
                disabled={
                  Boolean(runningAction) ||
                  isJobRunning ||
                  !isAiReady ||
                  !isImageAiReady ||
                  (summary?.missing?.item_images ?? 0) === 0
                }
                className="text-xs bg-accent text-accent-ink hover:opacity-95 h-8 px-4 shadow-xs"
              >
                {runningAction === "generate_item_images" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>

          {/* Card 5: Generate category aisle banners */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col justify-between space-y-4 hover:border-line-strong transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-600 flex items-center justify-center">
                  <LayoutGrid className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 border border-purple-200/60 dark:border-purple-900/40 px-2 py-0.5 rounded-full tabular-nums">
                  {summary?.missing?.category_images ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-ink">Department &amp; Aisle Banners</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Generate clean collection cover banners for storefront aisles, mobile app categories, and kiosk tiles.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-line flex items-center justify-between">
              <div className="text-[11px] text-muted">
                {summary?.unlimited ? "Up to 15 / run · Unlimited" : "Up to 15 / run · 5 credits each"}
              </div>
              <Button
                size="sm"
                onClick={() => void handleRun("generate_category_images", 15)}
                disabled={
                  Boolean(runningAction) ||
                  isJobRunning ||
                  !isAiReady ||
                  !isImageAiReady ||
                  (summary?.missing?.category_images ?? 0) === 0
                }
                className="text-xs bg-accent text-accent-ink hover:opacity-95 h-8 px-4 shadow-xs"
              >
                {runningAction === "generate_category_images" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 3: Smart Inventory & Localization */}
      <div className="space-y-3">
        <h2 className="text-xs font-bold text-muted uppercase tracking-wider">
          Stock Alerts &amp; Regional Localization
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 6: Smart Reorder Points */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col justify-between space-y-4 hover:border-line-strong transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center">
                  <TrendingUp className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/60 dark:border-rose-900/40 px-2 py-0.5 rounded-full tabular-nums">
                  {summary?.missing?.reorder_points ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-ink">Calculate Smart Reorder Points</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Automate low-stock safety thresholds based on department sales velocity to prevent stockouts.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-line flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 50 / run</div>
              <Button
                size="sm"
                onClick={() => void handleRun("smart_reorder_points", 50)}
                disabled={Boolean(runningAction) || isJobRunning || !isAiReady || (summary?.missing?.reorder_points ?? 0) === 0}
                className="text-xs bg-accent text-accent-ink hover:opacity-95 h-8 px-4 shadow-xs"
              >
                {runningAction === "smart_reorder_points" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>

          {/* Card 7: Regional Translations */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs flex flex-col justify-between space-y-4 hover:border-line-strong transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-accent-soft text-accent flex items-center justify-center">
                  <Languages className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-accent bg-accent-soft border border-accent/25 px-2 py-0.5 rounded-full">
                  Regional Translation
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-ink">Multilingual Shelf Labels &amp; Names</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Translate retail product names and descriptions into regional Indian and global languages (Hindi, Kannada, Tamil, Telugu, Marathi, Bengali, Gujarati, Malayalam &amp; more).
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-line flex items-center justify-between">
              <div className="text-[11px] text-muted">
                {summary?.unlimited ? "Unlimited credits" : "1 credit per product"}
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={!isAiReady}
                onClick={openTranslatorModal}
                className="text-xs border-line"
              >
                Open Translator
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Bulk Multilingual Translator Modal */}
      <Modal
        open={translatorOpen}
        onClose={() => {
          if (!translating) setTranslatorOpen(false);
        }}
        title="Bulk Multilingual Catalog Translator"
        eyebrow="AI LOCALIZATION"
        description="Select one or more languages to translate product names and storefront descriptions across your store catalog."
        icon={<Languages className="h-4 w-4" />}
        tone="brand"
        size="lg"
      >
        <div className="space-y-4">
          {/* Language Multi-Select Grid */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">
                Target Languages ({selectedLangs.length} selected)
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  disabled={translating}
                  onClick={() => setSelectedLangs(["hi", "kn", "ta", "te", "mr"])}
                  className="font-semibold text-accent hover:underline cursor-pointer disabled:opacity-50"
                >
                  Top Indian (5)
                </button>
                <span className="text-muted">·</span>
                <button
                  type="button"
                  disabled={translating}
                  onClick={() => setSelectedLangs([])}
                  className="font-medium text-muted hover:text-ink cursor-pointer disabled:opacity-50"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TRANSLATOR_LANGUAGES.map((lang) => {
                const checked = selectedLangs.includes(lang.code);
                return (
                  <button
                    key={lang.code}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    disabled={translating}
                    onClick={() => toggleTranslatorLanguage(lang.code)}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition cursor-pointer disabled:opacity-60 ${
                      checked
                        ? "border-accent bg-accent-soft/60 text-ink"
                        : "border-line bg-bg/50 text-ink hover:border-accent/40"
                    }`}
                  >
                    <span
                      className={`grid size-4 shrink-0 place-items-center rounded border transition ${
                        checked
                          ? "border-accent bg-accent text-accent-ink"
                          : "border-line-strong bg-surface"
                      }`}
                    >
                      {checked ? <Check className="h-3 w-3" /> : null}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold">{lang.label}</p>
                      <p className="truncate text-[10.5px] text-muted">{lang.native}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Department & Limit Scope */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="translator-dept" className="mb-1 block text-xs font-semibold text-ink">
                Department Scope
              </label>
              <select
                id="translator-dept"
                value={translatorCategory}
                disabled={translating}
                onChange={(e) => setTranslatorCategory(e.target.value)}
                className="h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent disabled:opacity-60"
              >
                <option value="">All Departments ({summary?.total_items ?? 0} items)</option>
                {categoryOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="translator-limit" className="mb-1 block text-xs font-semibold text-ink">
                Batch Limit per Language
              </label>
              <select
                id="translator-limit"
                value={translatorLimit}
                disabled={translating}
                onChange={(e) => setTranslatorLimit(e.target.value)}
                className="h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent disabled:opacity-60"
              >
                <option value="25">Up to 25 items</option>
                <option value="50">Up to 50 items</option>
                <option value="100">Up to 100 items</option>
                <option value="0">All eligible items</option>
              </select>
            </div>
          </div>

          <SettingsToggleRow
            compact
            title="Overwrite existing translations"
            description="Off by default — preserves any manual or prior translations for the selected languages."
            checked={translatorOverwrite}
            disabled={translating}
            onChange={setTranslatorOverwrite}
          />

          {/* Live Translation Progress & Results */}
          {translationResults.length > 0 ? (
            <div className="rounded-xl border border-line bg-bg/60 p-3.5 space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                Translation Progress
              </p>
              <div className="space-y-1.5">
                {translationResults.map((row) => (
                  <div
                    key={row.code}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      {row.status === "running" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                      ) : row.status === "done" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      ) : row.status === "error" ? (
                        <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
                      ) : (
                        <span className="size-2 rounded-full bg-muted/40" />
                      )}
                      <span className="font-semibold text-ink">{row.label}</span>
                    </div>
                    <div className="text-[11px] tabular-nums">
                      {row.status === "running" ? (
                        <span className="text-accent font-medium">Translating...</span>
                      ) : row.status === "done" ? (
                        <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                          {row.translated_count} translated · {row.skipped_count} skipped
                          {row.provider ? ` (${row.provider})` : ""}
                        </span>
                      ) : row.status === "error" ? (
                        <span className="text-rose-600 dark:text-rose-300 font-medium">
                          {row.error || "Failed"}
                        </span>
                      ) : (
                        <span className="text-muted">Queued</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={translating}
              onClick={() => setTranslatorOpen(false)}
            >
              Close
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={translating || selectedLangs.length === 0 || !isAiReady}
              onClick={() => void handleRunBulkTranslator()}
              className="bg-accent text-accent-ink hover:opacity-95"
            >
              {translating ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Translating...
                </>
              ) : (
                <>
                  <Wand2 className="h-3.5 w-3.5 mr-1.5" /> Translate {selectedLangs.length} Language
                  {selectedLangs.length === 1 ? "" : "s"}
                </>
              )}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
