"use client";

import { formatInr } from "@selfx/types";
import { DateTimeRangePicker, type DateTimeRangePreset, type DateTimeRangeValue } from "@selfx/ui";
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_REPORT_PREFERENCES,
  exportReportToCsv,
  exportReportToExcel,
  extractReportFromDom,
  printFormattedReport,
  type ReportExportPayload,
  type ReportPrintPreferences,
} from "../report-export";

export interface ReportStoreOption {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
}

export function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function useReportContext() {
  const [preset, setPreset] = useState<string>("30d");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [storeId, setStoreId] = useState<string>("ALL");
  const [locationType, setLocationType] = useState<"all" | "store" | "warehouse">("all");
  const [stores, setStores] = useState<ReportStoreOption[]>([]);
  const [prefs, setPrefs] = useState<ReportPrintPreferences>({ ...DEFAULT_REPORT_PREFERENCES });
  const [brand, setBrand] = useState<{ name?: string; gstin?: string; logoUrl?: string }>({});

  useEffect(() => {
    void Promise.all([
      fetch("/api/v1/stores", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/v1/warehouses", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([stRes, whRes]) => {
        const stList: ReportStoreOption[] = Array.isArray(stRes?.data?.stores)
          ? stRes.data.stores
          : Array.isArray(stRes?.data)
            ? stRes.data
            : [];
        const whList: ReportStoreOption[] = Array.isArray(whRes?.data?.warehouses)
          ? whRes.data.warehouses
          : Array.isArray(whRes?.data)
            ? whRes.data
            : [];
        const map = new Map<string, ReportStoreOption>();
        for (const s of stList) map.set(s.id, { ...s, location_role: s.location_role || "store" });
        for (const w of whList) map.set(w.id, { ...w, location_role: "warehouse" });
        setStores(Array.from(map.values()));
      })
      .catch(() => {});

    void fetch("/api/v1/reports/settings", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (b?.data) setPrefs((p) => ({ ...p, ...b.data }));
      })
      .catch(() => {});

    void fetch("/api/v1/auth/staff/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (b?.data && typeof b.data === "object") {
          const d = b.data as Record<string, any>;
          const tenant = (d.tenant && typeof d.tenant === "object" ? d.tenant : {}) as Record<string, any>;
          const brandInfo = (d.brand && typeof d.brand === "object" ? d.brand : {}) as Record<string, any>;
          const store = (d.store && typeof d.store === "object" ? d.store : {}) as Record<string, any>;
          setBrand({
            name: d.legal_name || d.business_name || d.name || tenant.legal_name || tenant.business_name || tenant.name || store.name,
            gstin: d.gstin || tenant.gstin || store.gstin,
            logoUrl: d.logo_url || d.logo || brandInfo.logo_url || tenant.logo_url || store.logo_url,
          });
        }
      })
      .catch(() => {});
  }, []);

  const queryString = useMemo(() => {
    const qs = new URLSearchParams();
    if (fromDate) qs.set("from", fromDate);
    if (toDate) qs.set("to", toDate);
    if (!fromDate && !toDate && preset) qs.set("preset", preset);
    if (storeId && storeId !== "ALL") qs.set("store_id", storeId);
    if (locationType !== "all") qs.set("location_type", locationType);
    return qs.toString();
  }, [preset, fromDate, toDate, storeId, locationType]);

  return {
    preset,
    setPreset,
    fromDate,
    setFromDate,
    toDate,
    setToDate,
    storeId,
    setStoreId,
    locationType,
    setLocationType,
    stores,
    prefs,
    brand,
    queryString,
  };
}

export function ReportShell({
  title,
  breadcrumb,
  slug,
  loading,
  error,
  onRefresh,
  ctx,
  showDateFilter = true,
  showLocationType = false,
  extraActions,
  extraFilters,
  exportPayload,
  children,
}: {
  title: string;
  breadcrumb: string;
  slug: string;
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  ctx: ReturnType<typeof useReportContext>;
  showDateFilter?: boolean;
  showLocationType?: boolean;
  extraActions?: ReactNode;
  extraFilters?: ReactNode;
  exportPayload?: Partial<ReportExportPayload> | null;
  children: ReactNode;
}) {
  const printableRef = useRef<HTMLDivElement | null>(null);

  function buildPayload(): ReportExportPayload {
    const rangeLabel =
      ctx.fromDate || ctx.toDate
        ? `${ctx.fromDate || "Start"} to ${ctx.toDate || "Today"}`
        : `Preset: ${ctx.preset.toUpperCase()}`;
    const storeName =
      ctx.storeId === "ALL"
        ? "All Locations"
        : ctx.stores.find((s) => s.id === ctx.storeId)?.name || ctx.storeId;
    const baseFilters = [`Location: ${storeName}`];
    if (exportPayload && ((exportPayload.sections && exportPayload.sections.length > 0) || (exportPayload.kpis && exportPayload.kpis.length > 0))) {
      return {
        title: exportPayload.title ?? title,
        subtitle: exportPayload.subtitle ?? `Reports / ${breadcrumb}`,
        slug: exportPayload.slug ?? slug,
        dateRangeLabel: exportPayload.dateRangeLabel ?? rangeLabel,
        filterSummary: exportPayload.filterSummary
          ? [...baseFilters, ...exportPayload.filterSummary]
          : baseFilters,
        tenantName: exportPayload.tenantName ?? ctx.brand.name,
        storeName: exportPayload.storeName ?? (ctx.storeId !== "ALL" ? storeName : undefined),
        gstin: exportPayload.gstin ?? ctx.brand.gstin,
        logoUrl: exportPayload.logoUrl ?? ctx.brand.logoUrl,
        kpis: exportPayload.kpis ?? [],
        sections: exportPayload.sections ?? [],
        prefs: exportPayload.prefs ?? ctx.prefs,
      };
    }
    const extracted = extractReportFromDom(printableRef.current);
    return {
      title,
      subtitle: `Reports / ${breadcrumb}`,
      slug,
      dateRangeLabel: rangeLabel,
      filterSummary: baseFilters,
      tenantName: ctx.brand.name,
      storeName: ctx.storeId !== "ALL" ? storeName : undefined,
      gstin: ctx.brand.gstin,
      logoUrl: ctx.brand.logoUrl,
      kpis: extracted.kpis,
      sections: extracted.sections,
      prefs: ctx.prefs,
    };
  }

  return (
    <div className="space-y-5">
      {/* Header & Export Bar */}
      <div
        data-print-hide="true"
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs print:hidden"
      >
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <span>Reports</span>
            <span>/</span>
            <span className="text-ink font-semibold">{breadcrumb}</span>
          </div>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-ink">{title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {extraActions}
          {slug !== "gst-compliance" ? (
            <Link
              href="/reports/gst"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3 text-xs font-semibold text-accent transition hover:bg-accent/15"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              GST &amp; Tally Hub
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => exportReportToExcel(buildPayload())}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100/80 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300 cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => exportReportToCsv(buildPayload())}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-bg cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-muted" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => printFormattedReport(buildPayload())}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-100/80 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / Save PDF
          </button>
          {onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              title="Refresh"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-bg cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Filter Bar */}
      {showDateFilter || extraFilters ? (
        <div
          data-print-hide="true"
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs print:hidden"
        >
          {showDateFilter ? (
            <DateTimeRangePicker
              value={{
                preset: (ctx.fromDate || ctx.toDate
                  ? "custom"
                  : ctx.preset === "mtd"
                    ? "this_month"
                    : (ctx.preset as DateTimeRangePreset)) || "30d",
                fromDate: ctx.fromDate ? ctx.fromDate.slice(0, 10) : "",
                fromTime: ctx.fromDate && ctx.fromDate.includes("T") ? ctx.fromDate.slice(11, 16) : "00:00",
                toDate: ctx.toDate ? ctx.toDate.slice(0, 10) : "",
                toTime: ctx.toDate && ctx.toDate.includes("T") ? ctx.toDate.slice(11, 16) : "23:59",
              }}
              onChange={(next: DateTimeRangeValue) => {
                if (next.preset === "custom") {
                  ctx.setFromDate(next.fromDate ? `${next.fromDate}T${next.fromTime || "00:00"}` : "");
                  ctx.setToDate(next.toDate ? `${next.toDate}T${next.toTime || "23:59"}` : "");
                } else {
                  ctx.setFromDate("");
                  ctx.setToDate("");
                  ctx.setPreset(next.preset === "this_month" ? "mtd" : next.preset);
                }
              }}
            />
          ) : null}

          <div className="flex items-center gap-1.5">
            <Store className="h-3.5 w-3.5 text-muted" />
            <select
              value={ctx.storeId}
              onChange={(e) => ctx.setStoreId(e.target.value)}
              className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="ALL">All Warehouses &amp; Stores</option>
              {ctx.stores.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </div>

          {showLocationType ? (
            <select
              value={ctx.locationType}
              onChange={(e) => ctx.setLocationType(e.target.value as "all" | "store" | "warehouse")}
              className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="all">Stores + Warehouses</option>
              <option value="store">Retail Stores Only</option>
              <option value="warehouse">Warehouses Only</option>
            </select>
          ) : null}

          {extraFilters}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* Printable Active Report Body */}
      <div ref={printableRef} data-report-printable="true" className="space-y-5">
        {loading ? (
          <div className="rounded-2xl border border-line bg-surface p-12 text-center shadow-2xs">
            <RefreshCw className="mx-auto h-6 w-6 animate-spin text-accent" />
            <p className="mt-2.5 text-xs font-medium text-muted">Loading reconciled report data...</p>
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

export function KpiTile({
  label,
  value,
  sub,
  deltaPct,
  icon,
  tone = "violet",
}: {
  label: string;
  value: string;
  sub?: string;
  deltaPct?: number | null;
  icon: ReactNode;
  tone?: "violet" | "emerald" | "blue" | "amber" | "rose";
}) {
  const toneCls = {
    violet: "bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300",
    emerald: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300",
    blue: "bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300",
    amber: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300",
    rose: "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300",
  }[tone];

  return (
    <div
      data-report-kpi="true"
      data-kpi-label={label}
      data-kpi-value={value}
      className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs"
    >
      <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${toneCls}`}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-muted">{label}</p>
        <div className="mt-0.5 flex items-baseline gap-2">
          <p className="num truncate text-lg font-bold tracking-tight text-ink">{value}</p>
          {typeof deltaPct === "number" ? (
            <span
              className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${
                deltaPct >= 0 ? "text-emerald-600" : "text-rose-600"
              }`}
            >
              {deltaPct >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
              {Math.abs(deltaPct)}%
            </span>
          ) : null}
        </div>
        {sub ? <p className="mt-0.5 truncate text-[11px] text-muted">{sub}</p> : null}
      </div>
    </div>
  );
}

const CHART_COLORS = ["#6D28D9", "#06B6D4", "#F59E0B", "#EC4899", "#10B981", "#3B82F6", "#8B5CF6", "#F97316"];

export function SimpleDonutChart({
  title,
  items,
  formatVal = (v) => formatInr(Math.round(v)),
}: {
  title: string;
  items: Array<{ label: string; value: number }>;
  formatVal?: (v: number) => string;
}) {
  const total = items.reduce((s, i) => s + Math.max(0, i.value), 0);
  const r = 56;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      {total <= 0 ? (
        <p className="py-12 text-center text-xs text-muted">No data for selected period.</p>
      ) : (
        <div className="mt-4 flex flex-col items-center gap-4 sm:flex-row">
          <svg viewBox="0 0 160 160" className="h-44 w-44 shrink-0 -rotate-90">
            {items.map((it, idx) => {
              const frac = Math.max(0, it.value) / total;
              const dash = frac * circ;
              const seg = (
                <circle
                  key={it.label}
                  cx="80"
                  cy="80"
                  r={r}
                  fill="none"
                  stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                  strokeWidth="22"
                  strokeDasharray={`${dash} ${circ - dash}`}
                  strokeDashoffset={-offset}
                />
              );
              offset += dash;
              return seg;
            })}
          </svg>
          <div className="w-full space-y-2">
            {items.map((it, idx) => {
              const pct = total > 0 ? Math.round((it.value / total) * 100) : 0;
              return (
                <div key={it.label} className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                    />
                    <span className="truncate font-medium capitalize text-ink">{it.label}</span>
                  </span>
                  <span className="num shrink-0 font-semibold text-ink">
                    {formatVal(it.value)} <span className="text-muted font-normal">({pct}%)</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function SimpleBarChart({
  title,
  items,
  formatVal = (v) => formatInr(Math.round(v)),
  horizontal = false,
}: {
  title: string;
  items: Array<{ label: string; value: number }>;
  formatVal?: (v: number) => string;
  horizontal?: boolean;
}) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.value)));

  return (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      {items.length === 0 ? (
        <p className="py-12 text-center text-xs text-muted">No data for selected period.</p>
      ) : horizontal ? (
        <div className="mt-4 space-y-3">
          {items.map((it) => {
            const pct = Math.max(3, Math.round((Math.abs(it.value) / max) * 100));
            return (
              <div key={it.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate font-medium text-ink">{it.label}</span>
                  <span className="num font-semibold text-ink">{formatVal(it.value)}</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-5 flex h-52 items-end gap-2 overflow-x-auto pb-6 pt-4">
          {items.map((it) => {
            const hPct = Math.max(4, Math.round((Math.abs(it.value) / max) * 100));
            return (
              <div key={it.label} className="flex min-w-[46px] flex-1 flex-col items-center gap-1.5 h-full justify-end">
                <span className="num text-[10px] font-semibold text-muted truncate max-w-full">
                  {formatVal(it.value)}
                </span>
                <div
                  className="w-full max-w-[44px] rounded-t-lg bg-accent transition-all hover:opacity-85"
                  style={{ height: `${hPct}%` }}
                  title={`${it.label}: ${formatVal(it.value)}`}
                />
                <span className="w-full truncate text-center text-[10px] font-medium text-muted" title={it.label}>
                  {it.label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ReportDataTable<T extends Record<string, any>>({
  title,
  columns,
  rows,
  searchKeys,
  footerRow,
  emptyText = "No records found for the selected filters.",
}: {
  title?: string;
  columns: Array<{
    key: string;
    label: string;
    align?: "left" | "right";
    render?: (row: T) => ReactNode;
  }>;
  rows: T[];
  searchKeys?: string[];
  footerRow?: ReactNode;
  emptyText?: string;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const keys = searchKeys ?? Object.keys(r);
      return keys.some((k) => String(r[k] ?? "").toLowerCase().includes(q));
    });
  }, [rows, search, searchKeys]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="rounded-2xl border border-line bg-surface shadow-2xs overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        {title ? <h3 className="text-sm font-bold text-ink">{title}</h3> : <div />}
        <div className="relative w-full max-w-xs" data-print-hide="true">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search this table..."
            className="h-9 w-full rounded-xl border border-line bg-bg/50 pr-3 pl-8.5 text-xs text-ink outline-none focus:border-accent"
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={`px-4 py-3 ${c.align === "right" ? "text-right" : "text-left"}`}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {pageRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-10 text-center text-xs text-muted">
                  {emptyText}
                </td>
              </tr>
            ) : (
              pageRows.map((row, idx) => (
                <tr key={(row.id as string) ?? idx} className="transition hover:bg-bg/40">
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={`px-4 py-3 ${c.align === "right" ? "num text-right" : "text-left"} text-ink`}
                    >
                      {c.render ? c.render(row) : String(row[c.key] ?? "—")}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
          {footerRow ? <tfoot className="border-t-2 border-line bg-bg/60 font-bold">{footerRow}</tfoot> : null}
        </table>
      </div>

      {filtered.length > pageSize ? (
        <div
          data-print-hide="true"
          className="flex items-center justify-between border-t border-line px-5 py-3 text-xs text-muted print:hidden"
        >
          <span>
            Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} of{" "}
            {filtered.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-7 rounded-lg border border-line px-2.5 text-xs font-semibold text-ink hover:bg-bg disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span className="px-2 font-semibold text-ink">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="h-7 rounded-lg border border-line px-2.5 text-xs font-semibold text-ink hover:bg-bg disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
