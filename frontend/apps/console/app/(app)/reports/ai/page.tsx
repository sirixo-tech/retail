"use client";

import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Info,
  Lightbulb,
  Play,
  Printer,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDateTimeIST } from "@selfx/types";
import {
  formatMajorCurrency,
  notify,
  usePlatformLocalization,
  type CurrencyConfig,
} from "@selfx/ui";
import {
  extractApiError,
  formatAiCreditsLabel,
  isUnlimitedAiCredits,
  safeParseJson,
} from "@/lib/ai-helpers";
import {
  exportReportToExcel,
  printFormattedReport,
} from "../report-export";
import {
  getCsrfToken,
  SimpleBarChart,
  SimpleDonutChart,
  useReportContext,
} from "../components/report-shell";

interface AiReportResult {
  status: "ok" | "out_of_scope";
  question: string;
  title?: string;
  subtitle?: string;
  filters?: { question: string; location: string; period: string };
  summary: string;
  recommendations: string[];
  suggestions?: string[];
  kpis: Array<{ label: string; value: string; raw?: number; tone?: string }>;
  chart: {
    type: "comparison_bar" | "bar" | "donut";
    title: string;
    unit?: string;
    format?: string;
    series: Array<Record<string, any>>;
  } | null;
  table: { headers: string[]; rows: string[][] } | null;
  query_definition?: Record<string, any>;
  generated_at: string;
}

interface SavedReport {
  id: string;
  title: string;
  question: string;
  store_id?: string | null;
}

interface AiStatusState {
  ready: boolean;
  credits_left: number | null;
  unlimited: boolean;
  message?: string;
}

const MONETARY_RE =
  /(revenue|sales|profit|cogs|cost|discount|tax|gst|collection|payment|value\s+at\s+risk|valuation|amount|price|spend|expense|earning|turnover|mrp|₹|\$|€|£|\binr\b|\busd\b)/i;
const COUNT_OR_QTY_RE =
  /\b(sku|skus|count|counts|orders|order count|bills|transactions|items|units|qty|quantity|stock health|health distribution|batches|customers|staff|days|headcount)\b/i;
const PERCENT_RE = /(%|\bpercent\b|\bpercentage\b|\bshare\b|\brate\b|\bmargin\s*%\b)/i;

function classifyMetricUnit(
  metric?: string,
  chartTitle?: string,
  explicitUnit?: string,
): "currency" | "percent" | "number" {
  const unit = (explicitUnit ?? "").trim().toLowerCase();
  if (unit === "percent" || unit === "percentage" || unit === "%") return "percent";
  if (unit === "currency" || unit === "money" || unit === "inr" || unit === "amount") return "currency";
  if (unit === "count" || unit === "number" || unit === "units" || unit === "qty" || unit === "integer") {
    return "number";
  }

  const label = (metric ?? "").trim();
  if (label) {
    if (PERCENT_RE.test(label)) return "percent";
    if (MONETARY_RE.test(label)) return "currency";
    if (COUNT_OR_QTY_RE.test(label)) return "number";
  }

  const title = (chartTitle ?? "").trim();
  if (title) {
    if (PERCENT_RE.test(title) && !MONETARY_RE.test(title)) return "percent";
    if (MONETARY_RE.test(title)) return "currency";
    if (COUNT_OR_QTY_RE.test(title)) return "number";
  }

  return "number";
}

function formatAiChartValue(
  value: number,
  currency: CurrencyConfig,
  opts: { metric?: string; chartTitle?: string; explicitUnit?: string },
): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  const kind = classifyMetricUnit(opts.metric, opts.chartTitle, opts.explicitUnit);
  const locale = currency.locale || (currency.code === "INR" ? "en-IN" : "en-US");

  if (kind === "currency") {
    const decimals = Number.isInteger(safeVal) ? 0 : currency.decimals;
    return formatMajorCurrency(safeVal, { ...currency, decimals });
  }
  if (kind === "percent") {
    return `${safeVal.toLocaleString(locale, { maximumFractionDigits: 2 })}%`;
  }
  return safeVal.toLocaleString(locale, { maximumFractionDigits: 2 });
}

export default function AiReportsPage() {
  const ctx = useReportContext();
  const { default_currency: defaultCurrency } = usePlatformLocalization();
  const [question, setQuestion] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [saved, setSaved] = useState<SavedReport[]>([]);
  const [running, setRunning] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusState | null>(null);
  const [aiStatusLoading, setAiStatusLoading] = useState(true);
  const [result, setResult] = useState<AiReportResult | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [history, setHistory] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const comboRef = useRef<HTMLDivElement | null>(null);

  const loadAiStatus = useCallback(async () => {
    setAiStatusLoading(true);
    try {
      const res = await fetch("/api/v1/ai/status", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const b = await safeParseJson<{
        data?: {
          ready?: boolean;
          ai_ready?: boolean;
          credits_left?: number | null;
          unlimited?: boolean;
          message?: string;
        };
        error?: { message?: string };
        message?: string;
      }>(res);
      if (res.ok && b?.data) {
        const d = b.data;
        setAiStatus({
          ready: Boolean(d.ready ?? d.ai_ready),
          credits_left: typeof d.credits_left === "number" ? d.credits_left : null,
          unlimited: isUnlimitedAiCredits(d.credits_left, d.unlimited),
          message: d.message,
        });
      } else {
        setAiStatus({
          ready: false,
          credits_left: null,
          unlimited: false,
          message: extractApiError(b, res.status, "AI service is currently unavailable."),
        });
      }
    } catch {
      setAiStatus({
        ready: false,
        credits_left: null,
        unlimited: false,
        message: "Could not connect to AI service.",
      });
    } finally {
      setAiStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetch("/api/v1/reports/ai/suggestions", { credentials: "include" })
      .then((r) => (r.ok ? safeParseJson<{ data?: string[] }>(r) : null))
      .then((b) => {
        if (Array.isArray(b?.data)) setSuggestions(b.data);
      })
      .catch(() => {});

    void loadSaved();
    void loadAiStatus();
  }, [loadAiStatus]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (comboRef.current && !comboRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, []);

  async function loadSaved() {
    try {
      const res = await fetch("/api/v1/reports/ai/saved", { credentials: "include" });
      if (res.ok) {
        const b = await safeParseJson<{ data?: SavedReport[] }>(res);
        if (Array.isArray(b?.data)) setSaved(b.data);
      }
    } catch {
      // Ignore transient saved list load failure
    }
  }

  async function runReport(qOverride?: string) {
    const q = (qOverride ?? question).trim();
    if (!q || running) return;
    setRunning(true);
    setDropdownOpen(false);
    try {
      const res = await fetch("/api/v1/reports/ai/run", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          question: q,
          store_id: ctx.storeId === "ALL" ? null : ctx.storeId,
          history: history.slice(-6),
        }),
      });
      const b = await safeParseJson<{ data?: AiReportResult; error?: { message?: string }; message?: string }>(res);
      if (!res.ok || !b?.data) {
        notify.error(extractApiError(b, res.status, "Failed to run AI report."));
        return;
      }
      const data = b.data;
      setResult(data);
      setHistory((prev) => [
        ...prev.slice(-6),
        { role: "user", content: q },
        { role: "assistant", content: data.summary },
      ]);
      void loadAiStatus();
    } catch {
      notify.error("Network error while running AI report.");
    } finally {
      setRunning(false);
    }
  }

  async function handleSaveReport() {
    if (!result || savingReport) return;
    setSavingReport(true);
    try {
      const res = await fetch("/api/v1/reports/ai/saved", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          title: result.title || result.question.slice(0, 80),
          question: result.question,
          store_id: ctx.storeId === "ALL" ? null : ctx.storeId,
        }),
      });
      const b = await safeParseJson<{ error?: { message?: string }; message?: string }>(res);
      if (res.ok) {
        notify.success("AI report saved.");
        void loadSaved();
      } else {
        notify.error(extractApiError(b, res.status, "Could not save report."));
      }
    } catch {
      notify.error("Network error while saving AI report.");
    } finally {
      setSavingReport(false);
    }
  }

  async function handleDeleteSaved(id: string) {
    if (deletingId) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/v1/reports/ai/saved/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
      });
      const b = await safeParseJson<{ error?: { message?: string }; message?: string }>(res);
      if (res.ok) {
        setSaved((prev) => prev.filter((s) => s.id !== id));
        notify.success("Saved report removed.");
      } else {
        notify.error(extractApiError(b, res.status, "Could not remove saved report."));
      }
    } catch {
      notify.error("Network error while removing saved report.");
    } finally {
      setDeletingId(null);
    }
  }

  function buildExportPayload() {
    return {
      title: result?.title || "AI Report",
      subtitle: result?.subtitle,
      slug: "ai-report",
      dateRangeLabel: result?.filters?.period,
      filterSummary: [
        `Question: ${result?.question ?? ""}`,
        `Location: ${result?.filters?.location ?? "All"}`,
      ],
      tenantName: ctx.brand.name,
      gstin: ctx.brand.gstin,
      logoUrl: ctx.brand.logoUrl,
      kpis: (result?.kpis ?? []).map((k) => ({ label: k.label, value: k.value })),
      sections: result?.table
        ? [{ heading: result.title, headers: result.table.headers, rows: result.table.rows }]
        : [],
      prefs: ctx.prefs,
    };
  }

  const filteredSuggestions = suggestions.filter(
    (s) => !question.trim() || s.toLowerCase().includes(question.trim().toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <span>Reports</span>
            <span>/</span>
            <span className="font-semibold text-ink">AI Reports</span>
          </div>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-ink">AI Reports</h1>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-ink tabular-nums shadow-2xs">
          <Zap className="h-3.5 w-3.5 text-amber-500" />
          {formatAiCreditsLabel(aiStatus?.credits_left, aiStatus?.unlimited, {
            loading: aiStatusLoading,
            loadingText: "Checking AI credits...",
            suffix: "AI credits left",
            unavailableText: "AI unavailable",
          })}
        </span>
      </div>

      {!aiStatusLoading && aiStatus && !aiStatus.ready ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/75 p-4 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/25 dark:text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-bold">AI Reporting Currently Unavailable</p>
            <p className="mt-0.5 text-amber-800 dark:text-amber-300/90">
              {aiStatus.message ||
                "Super Admin must configure an active AI provider in Super Admin → AI Settings before AI Reports can run."}
            </p>
          </div>
        </div>
      ) : null}

      {/* Question + Location + Run Card (Matches Images 1 & 2) */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="grid gap-3 md:grid-cols-12 md:items-end">
          <div ref={comboRef} className="relative md:col-span-6">
            <label className="mb-1.5 block text-xs font-semibold text-muted">Question</label>
            <div className="relative">
              <input
                value={question}
                onFocus={() => setDropdownOpen(true)}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  setDropdownOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void runReport();
                  }
                }}
                placeholder="Select a question or ask about your sales, profit, stock..."
                className="h-11 w-full rounded-xl border border-line bg-surface pr-9 pl-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
              <button
                type="button"
                onClick={() => setDropdownOpen((o) => !o)}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>

            {dropdownOpen ? (
              <div className="absolute left-0 right-0 top-full z-40 mt-1.5 max-h-72 overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 shadow-xl">
                {filteredSuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setQuestion(s);
                      setDropdownOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium text-ink transition hover:bg-accent-soft hover:text-accent cursor-pointer"
                  >
                    <span>{s}</span>
                  </button>
                ))}
                {filteredSuggestions.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted">Press Run to ask your custom question.</p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="md:col-span-4">
            <label className="mb-1.5 block text-xs font-semibold text-muted">Warehouse / Store</label>
            <select
              value={ctx.storeId}
              onChange={(e) => ctx.setStoreId(e.target.value)}
              className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none focus:border-accent"
            >
              <option value="ALL">All Warehouses &amp; Stores</option>
              {ctx.stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              type="button"
              disabled={running || !question.trim()}
              onClick={() => void runReport()}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-45 cursor-pointer"
            >
              {running ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {running ? "Running..." : "Run"}
            </button>
          </div>
        </div>

        {/* Saved Questions Quick Chips */}
        {saved.length > 0 ? (
          <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Saved:</span>
            {saved.map((s) => (
              <span
                key={s.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-3 py-1 text-xs font-medium text-ink"
              >
                <button
                  type="button"
                  onClick={() => {
                    setQuestion(s.question);
                    void runReport(s.question);
                  }}
                  className="hover:text-accent cursor-pointer"
                >
                  {s.title}
                </button>
                <button
                  type="button"
                  disabled={deletingId === s.id}
                  onClick={() => void handleDeleteSaved(s.id)}
                  aria-label={`Delete saved report ${s.title}`}
                  className="text-muted hover:text-rose-600 disabled:opacity-45 cursor-pointer"
                >
                  {deletingId === s.id ? (
                    <RefreshCw className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {/* Empty State (Image 1) */}
      {!result && !running ? (
        <div className="rounded-2xl border border-line bg-surface py-16 text-center shadow-2xs">
          <Lightbulb className="mx-auto h-10 w-10 text-muted/60" />
          <h2 className="mt-3 text-base font-bold text-ink">No Report Selected</h2>
          <p className="mt-1 text-xs text-muted">
            Select a question from above or type your own and click Run to generate your report from live store data.
          </p>
        </div>
      ) : null}

      {/* Generated Report View (Image 2) */}
      {result ? (
        <div className="space-y-4">
          {result.status === "ok" ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-5 py-3.5 dark:border-emerald-900 dark:bg-emerald-950/40">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                    Report Generated Successfully
                  </p>
                  <p className="text-xs text-emerald-700 dark:text-emerald-300/80">
                    Your governed AI insights are ready · {formatDateTimeIST(result.generated_at, { showTzSuffix: true })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={savingReport}
                onClick={() => void handleSaveReport()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-300 bg-surface px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-emerald-950/60 cursor-pointer"
              >
                {savingReport ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Bookmark className="h-3.5 w-3.5" />
                )}
                {savingReport ? "Saving..." : "Save Report"}
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-5 text-amber-900">
              <p className="text-sm font-bold">Out of Scope</p>
              <p className="mt-1 text-xs">{result.summary}</p>
            </div>
          )}

          {result.filters ? (
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <p className="text-xs font-bold text-ink">Report Filters</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <span className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-800">
                  Question: {result.filters.question}
                </span>
                <span className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-800">
                  Location: {result.filters.location}
                </span>
                <span className="rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-800">
                  Period: {result.filters.period}
                </span>
              </div>
            </div>
          ) : null}

          {/* AI Analysis & Insights Banner */}
          <div className="rounded-2xl border border-sky-200 bg-sky-50/75 p-5 dark:border-sky-900 dark:bg-sky-950/40">
            <div className="flex items-start gap-3">
              <Info className="mt-0.5 h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400" />
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-ink">AI Analysis &amp; Insights</h3>
                <p className="text-xs leading-relaxed text-ink">{result.summary}</p>
                {result.recommendations.length > 0 ? (
                  <div className="pt-1">
                    <p className="text-xs font-bold text-ink">Key Recommendations:</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted">
                      {result.recommendations.map((rec, i) => (
                        <li key={i}>{rec}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {result.status === "ok" ? (
            <>
              {/* Report Title + Export Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div>
                  <h2 className="text-base font-bold text-ink">{result.title}</h2>
                  {result.subtitle ? <p className="mt-0.5 text-xs text-muted">{result.subtitle}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printFormattedReport(buildExportPayload())}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => exportReportToExcel(buildExportPayload())}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => printFormattedReport(buildExportPayload())}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5" /> Print
                  </button>
                </div>
              </div>

              {/* Key Performance Indicators */}
              {result.kpis.length > 0 ? (
                <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-muted">
                    Key Performance Indicators
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    {result.kpis.map((k) => (
                      <div key={k.label} className="rounded-xl border border-line bg-bg/50 p-3.5">
                        <p className="text-xs font-medium text-muted">{k.label}</p>
                        <p className="num mt-1 text-lg font-bold text-ink">{k.value}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Visualization */}
              {result.chart ? (
                result.chart.type === "comparison_bar" ? (
                  <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-ink">{result.chart.title}</h3>
                      <div className="flex items-center gap-3 text-xs">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="size-2.5 rounded-sm bg-accent" /> Current
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="size-2.5 rounded-sm bg-teal-500" /> Previous
                        </span>
                      </div>
                    </div>
                    <div className="mt-5 grid gap-5 sm:grid-cols-3">
                      {result.chart.series.map((s) => {
                        const currVal = Number(s.current || 0);
                        const prevVal = Number(s.previous || 0);
                        const maxVal = Math.max(1, Math.abs(currVal), Math.abs(prevVal));
                        const cPct = Math.max(6, Math.round((Math.abs(currVal) / maxVal) * 100));
                        const pPct = Math.max(6, Math.round((Math.abs(prevVal) / maxVal) * 100));
                        const metricFmtOpts = {
                          metric: String(s.metric ?? ""),
                          chartTitle: result.chart?.title,
                          explicitUnit: typeof s.unit === "string" ? s.unit : result.chart?.unit ?? result.chart?.format,
                        };
                        return (
                          <div key={s.metric} className="rounded-xl border border-line bg-bg/40 p-4">
                            <p className="text-xs font-semibold text-ink">{s.metric}</p>
                            <div className="mt-4 flex h-36 items-end justify-center gap-4">
                              <div className="flex flex-col items-center gap-1 h-full justify-end">
                                <span className="num text-[11px] font-bold text-accent">
                                  {formatAiChartValue(currVal, defaultCurrency, metricFmtOpts)}
                                </span>
                                <div className="w-12 rounded-t-lg bg-accent" style={{ height: `${cPct}%` }} />
                              </div>
                              <div className="flex flex-col items-center gap-1 h-full justify-end">
                                <span className="num text-[11px] font-bold text-teal-600 dark:text-teal-400">
                                  {formatAiChartValue(prevVal, defaultCurrency, metricFmtOpts)}
                                </span>
                                <div className="w-12 rounded-t-lg bg-teal-500" style={{ height: `${pPct}%` }} />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : result.chart.type === "donut" ? (
                  <SimpleDonutChart
                    title={result.chart.title}
                    items={result.chart.series.map((s) => ({ label: String(s.label), value: Number(s.value || 0) }))}
                    formatVal={(v) =>
                      formatAiChartValue(v, defaultCurrency, {
                        chartTitle: result.chart?.title,
                        explicitUnit: result.chart?.unit ?? result.chart?.format,
                      })
                    }
                  />
                ) : (
                  <SimpleBarChart
                    title={result.chart.title}
                    items={result.chart.series.map((s) => ({ label: String(s.label), value: Number(s.value || 0) }))}
                    formatVal={(v) =>
                      formatAiChartValue(v, defaultCurrency, {
                        chartTitle: result.chart?.title,
                        explicitUnit: result.chart?.unit ?? result.chart?.format,
                      })
                    }
                  />
                )
              ) : null}

              {/* Exact Underlying Data Table */}
              {result.table ? (
                <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                  <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                    <h3 className="text-sm font-bold text-ink">Underlying Data</h3>
                    <button
                      type="button"
                      onClick={() => setShowAudit((v) => !v)}
                      className="text-xs font-semibold text-accent hover:underline cursor-pointer"
                    >
                      {showAudit ? "Hide Query Definition" : "View Query & Formula Definition"}
                    </button>
                  </div>
                  {showAudit && result.query_definition ? (
                    <div className="border-b border-line bg-bg/60 px-5 py-3 text-xs text-muted space-y-1">
                      <p><strong>Semantic Intent:</strong> <code>{result.query_definition.intent}</code></p>
                      <p><strong>Formula:</strong> {result.query_definition.formula}</p>
                      <p><strong>Execution:</strong> {result.query_definition.row_count} row(s) in {result.query_definition.latency_ms}ms (store-isolated read-only query)</p>
                    </div>
                  ) : null}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                          {result.table.headers.map((h) => (
                            <th key={h} className="px-4 py-3">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {result.table.rows.map((row, rIdx) => (
                          <tr key={rIdx}>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-4 py-3 text-ink">{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
