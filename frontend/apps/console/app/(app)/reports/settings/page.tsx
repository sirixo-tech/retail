"use client";

import { BellRing, Loader2, Plus, Printer, RefreshCw, Send, Settings, ShieldCheck, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { StickySettingsSaveBar, notify } from "@selfx/ui";
import {
  DEFAULT_REPORT_PREFERENCES,
  printFormattedReport,
  type ReportPrintPreferences,
} from "../report-export";
import { getCsrfToken } from "../components/report-shell";

interface ReportScheduleRow {
  id: string;
  email: string;
  frequency?: string;
  report_type?: string;
  next_run_at?: string | null;
  created_at?: string | null;
}

const REPORT_SCHEDULE_TYPES = [
  { value: "sales_summary", label: "Daily / Weekly Closing Sales Summary" },
  { value: "low_stock", label: "Low-Stock & Reorder Alert Digest" },
  { value: "near_expiry", label: "Near-Expiry & FEFO Risk Digest" },
  { value: "gst_summary", label: "GST Outward & ITC Summary" },
] as const;

export default function ReportSettingsPage() {
  const [prefs, setPrefs] = useState<ReportPrintPreferences>({ ...DEFAULT_REPORT_PREFERENCES });
  const [initialPrefs, setInitialPrefs] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Scheduled Email / WhatsApp Reports state
  const [schedules, setSchedules] = useState<ReportScheduleRow[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [schedEmail, setSchedEmail] = useState("");
  const [schedFreq, setSchedFreq] = useState<"daily" | "weekly" | "monthly">("daily");
  const [schedType, setSchedType] = useState<string>("sales_summary");
  const [addingSched, setAddingSched] = useState(false);
  const [busySchedId, setBusySchedId] = useState<string | null>(null);

  const loadSchedules = useCallback(async () => {
    setLoadingSchedules(true);
    try {
      const res = await fetch("/api/v1/reports/schedules", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      const body = (await res.json().catch(() => null)) as {
        data?: ReportScheduleRow[] | { data?: ReportScheduleRow[] };
      } | null;
      const list = Array.isArray(body?.data)
        ? body.data
        : Array.isArray(body?.data?.data)
          ? body.data.data
          : [];
      setSchedules(list);
    } finally {
      setLoadingSchedules(false);
    }
  }, []);

  useEffect(() => {
    void loadSchedules();
    void fetch("/api/v1/reports/settings", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (b?.data) {
          const rawMethod = String(b.data.cost_valuation_method ?? "weighted_average");
          const normalizedMethod: ReportPrintPreferences["cost_valuation_method"] =
            rawMethod === "fifo" ? "fifo" : "weighted_average";
          const merged: ReportPrintPreferences = {
            ...DEFAULT_REPORT_PREFERENCES,
            ...b.data,
            cost_valuation_method: normalizedMethod,
          };
          setPrefs(merged);
          setInitialPrefs(JSON.stringify(merged));
        } else {
          setInitialPrefs(JSON.stringify(DEFAULT_REPORT_PREFERENCES));
        }
      })
      .finally(() => setLoading(false));
  }, [loadSchedules]);

  async function handleAddSchedule(e: FormEvent) {
    e.preventDefault();
    if (!schedEmail.trim() || addingSched) return;
    setAddingSched(true);
    try {
      const res = await fetch("/api/v1/reports/schedules", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          email: schedEmail.trim(),
          frequency: schedFreq,
          report_type: schedType,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        notify.error(body?.error?.message || "Could not create report schedule.");
        return;
      }
      notify.success("Scheduled digest added.");
      setSchedEmail("");
      await loadSchedules();
    } finally {
      setAddingSched(false);
    }
  }

  async function handleTestSchedule(id: string) {
    setBusySchedId(id);
    try {
      const res = await fetch(`/api/v1/reports/schedules/${encodeURIComponent(id)}/test`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { detail?: string };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        notify.error(body?.error?.message || "Test dispatch failed.");
        return;
      }
      notify.success(body?.data?.detail || "Test digest dispatched.");
    } finally {
      setBusySchedId(null);
    }
  }

  async function handleDeleteSchedule(id: string) {
    setBusySchedId(id);
    try {
      const res = await fetch(`/api/v1/reports/schedules/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
      });
      if (!res.ok) {
        notify.error("Could not delete report schedule.");
        return;
      }
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      notify.success("Scheduled report removed.");
    } finally {
      setBusySchedId(null);
    }
  }

  const isDirty = initialPrefs !== "" && JSON.stringify(prefs) !== initialPrefs;

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/reports/settings", {
        method: "PATCH",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          ...prefs,
          dead_stock_days: Number(prefs.dead_stock_days) || 90,
          scheduled_digest_email: (prefs.scheduled_digest_email ?? "").trim() || null,
          print_footer_note: (prefs.print_footer_note ?? "").trim(),
        }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(b?.error?.message ?? "Could not save report settings.");
        return;
      }
      if (b?.data) {
        const merged = { ...prefs, ...b.data };
        setPrefs(merged);
        setInitialPrefs(JSON.stringify(merged));
      } else {
        setInitialPrefs(JSON.stringify(prefs));
      }
      notify.success("Report settings saved and applied across all reports.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-12 text-center shadow-2xs">
        <RefreshCw className="mx-auto h-6 w-6 animate-spin text-accent" />
        <p className="mt-2 text-xs text-muted">Loading report preferences...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <span>Reports</span>
            <span>/</span>
            <span className="font-semibold text-ink">Report Settings</span>
          </div>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-ink">Report Settings</h1>
        </div>
        <Link
          href="/reports/gst"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3.5 text-xs font-semibold text-accent transition hover:bg-accent/15"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          GST &amp; Tally Prime Hub
        </Link>
      </div>

      <form id="report-settings-form" onSubmit={save} className="space-y-6 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Settings className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Analytics &amp; Reporting Preferences</h2>
              <p className="text-xs text-muted">
                Default date window, export format, COGS valuation basis, stock thresholds, and scheduled digests.
              </p>
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block text-xs font-semibold text-ink">
            Default Reporting Window
            <select
              value={prefs.default_range}
              onChange={(e) => setPrefs({ ...prefs, default_range: e.target.value as ReportPrintPreferences["default_range"] })}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            >
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="mtd">Month to Date</option>
              <option value="ytd">Year to Date</option>
            </select>
          </label>

          <label className="block text-xs font-semibold text-ink">
            Default Export Format
            <select
              value={prefs.default_export_format}
              onChange={(e) => setPrefs({ ...prefs, default_export_format: e.target.value as ReportPrintPreferences["default_export_format"] })}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            >
              <option value="csv">CSV Spreadsheet (.csv)</option>
              <option value="xlsx">Excel Workbook (.xls)</option>
              <option value="pdf">PDF Document (.pdf)</option>
              <option value="json">JSON Data (.json)</option>
            </select>
          </label>

          <label className="block text-xs font-semibold text-ink">
            Inventory Cost Valuation Basis
            <select
              value={prefs.cost_valuation_method}
              onChange={(e) => setPrefs({ ...prefs, cost_valuation_method: e.target.value as ReportPrintPreferences["cost_valuation_method"] })}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            >
              <option value="weighted_average">Weighted Average</option>
              <option value="fifo">True FIFO (Batch Layers)</option>
            </select>
            <span className="mt-1 block text-[11px] font-normal text-muted">
              Indian AS-2 / Ind AS 2 compliant methods (LIFO is prohibited).
            </span>
          </label>

          <label className="block text-xs font-semibold text-ink">
            Dead-Stock Threshold (Days)
            <input
              type="number"
              min={7}
              max={730}
              value={prefs.dead_stock_days}
              onChange={(e) => setPrefs({ ...prefs, dead_stock_days: Number(e.target.value) || 90 })}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            />
          </label>

          <label className="block text-xs font-semibold text-ink">
            Stock Aging Buckets (Days)
            <input
              type="text"
              value={prefs.aging_buckets}
              onChange={(e) => setPrefs({ ...prefs, aging_buckets: e.target.value })}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            />
          </label>

          <label className="block text-xs font-semibold text-ink">
            Scheduled Digest Cadence
            <select
              value={prefs.scheduled_digest_frequency}
              onChange={(e) => setPrefs({ ...prefs, scheduled_digest_frequency: e.target.value as ReportPrintPreferences["scheduled_digest_frequency"] })}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            >
              <option value="off">Disabled</option>
              <option value="daily">Daily Close Summary</option>
              <option value="weekly">Weekly Summary</option>
              <option value="monthly">Monthly CA Digest</option>
            </select>
          </label>
        </div>

        <label className="block max-w-md text-xs font-semibold text-ink">
          Scheduled Digest Recipient Email
          <input
            type="email"
            value={prefs.scheduled_digest_email ?? ""}
            onChange={(e) => setPrefs({ ...prefs, scheduled_digest_email: e.target.value })}
            placeholder="finance@yourstore.com"
            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
          />
        </label>

        <div className="divide-y divide-line rounded-xl border border-line bg-bg/50 px-4">
          {(
            [
              ["include_tax_breakdown", "Include CGST / SGST / IGST breakdown columns in exports"],
              ["include_cancelled_orders", "Include voided & cancelled orders in operational metrics"],
              ["include_zero_stock", "Show zero-stock SKUs in inventory valuation reports"],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="flex items-center justify-between py-3">
              <span className="text-xs font-medium text-ink">{label}</span>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(prefs[key])}
                onClick={() => setPrefs({ ...prefs, [key]: !prefs[key] })}
                className={`relative inline-flex h-5.5 w-10 items-center rounded-full border transition cursor-pointer ${
                  prefs[key] ? "border-accent bg-accent" : "border-line bg-surface-muted"
                }`}
              >
                <span className={`inline-block size-4 rounded-full bg-white shadow-xs transition-transform ${prefs[key] ? "translate-x-5" : "translate-x-0.5"}`} />
              </button>
            </div>
          ))}
        </div>

        {/* Print & PDF Layout */}
        <div className="space-y-4 border-t border-line pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Printer className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">Print &amp; PDF Layout</h3>
                <p className="text-xs text-muted">Paper size, orientation, margins, headers, and signatory blocks.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                printFormattedReport({
                  title: "Sample Report Print Preview",
                  subtitle: "Previewing your Print & PDF Layout preferences",
                  slug: "print-preview",
                  dateRangeLabel: "Last 30 Days",
                  kpis: [
                    { label: "Total Sales", value: "₹1,48,250.00" },
                    { label: "Gross Profit", value: "₹42,600.00" },
                  ],
                  sections: [
                    {
                      heading: "Sample Summary",
                      headers: ["Invoice", "Date", "Customer", "Mode", "Total"],
                      rows: [["INV-001", "04 Dec 2026", "Walk-in", "UPI", "₹2,950.00"]],
                    },
                  ],
                  prefs,
                })
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5 text-accent" /> Test Print Preview
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs font-semibold text-ink">
              Paper Size
              <select
                value={prefs.print_paper_size}
                onChange={(e) => setPrefs({ ...prefs, print_paper_size: e.target.value as ReportPrintPreferences["print_paper_size"] })}
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink"
              >
                <option value="A4">A4</option>
                <option value="Letter">US Letter</option>
                <option value="Legal">Legal</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Orientation
              <select
                value={prefs.print_orientation}
                onChange={(e) => setPrefs({ ...prefs, print_orientation: e.target.value as ReportPrintPreferences["print_orientation"] })}
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink"
              >
                <option value="auto">Auto</option>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Margins
              <select
                value={prefs.print_margins}
                onChange={(e) => setPrefs({ ...prefs, print_margins: e.target.value as ReportPrintPreferences["print_margins"] })}
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink"
              >
                <option value="compact">Compact (8mm)</option>
                <option value="normal">Normal (12mm)</option>
                <option value="wide">Wide (18mm)</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Table Density
              <select
                value={prefs.print_density}
                onChange={(e) => setPrefs({ ...prefs, print_density: e.target.value as ReportPrintPreferences["print_density"] })}
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink"
              >
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </select>
            </label>
          </div>

          <label className="block max-w-xl text-xs font-semibold text-ink">
            Custom Print Footer Note
            <input
              type="text"
              maxLength={200}
              value={prefs.print_footer_note ?? ""}
              onChange={(e) => setPrefs({ ...prefs, print_footer_note: e.target.value })}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink"
            />
          </label>

          <div className="divide-y divide-line rounded-xl border border-line bg-bg/50 px-4">
            {(
              [
                ["print_show_logo", "Show business logo on printed report header"],
                ["print_show_gstin", "Show GSTIN & legal entity details in print header"],
                ["print_show_filters", "Show active date range & filter badges on printout"],
                ["print_repeat_headers", "Repeat table column headers on every printed page"],
                ["print_show_signatory", "Include Prepared By / Verified By / Authorized Signatory block"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between py-3">
                <span className="text-xs font-medium text-ink">{label}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(prefs[key])}
                  onClick={() => setPrefs({ ...prefs, [key]: !prefs[key] })}
                  className={`relative inline-flex h-5.5 w-10 items-center rounded-full border transition cursor-pointer ${
                    prefs[key] ? "border-accent bg-accent" : "border-line bg-surface-muted"
                  }`}
                >
                  <span className={`inline-block size-4 rounded-full bg-white shadow-xs transition-transform ${prefs[key] ? "translate-x-5" : "translate-x-0.5"}`} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </form>

      {/* Scheduled Email / WhatsApp Reports */}
      <div className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <BellRing className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Scheduled Email &amp; WhatsApp Reports</h2>
              <p className="text-xs text-muted">
                Automate daily/weekly closing sales, low-stock reorder alerts, near-expiry FEFO digests, and GST summaries.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadSchedules()}
            disabled={loadingSchedules}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingSchedules ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <form onSubmit={handleAddSchedule} className="grid gap-3 sm:grid-cols-12 sm:items-end">
          <label className="block text-xs font-semibold text-ink sm:col-span-4">
            Recipient Email
            <input
              type="email"
              required
              value={schedEmail}
              onChange={(e) => setSchedEmail(e.target.value)}
              placeholder="owner@yourstore.com"
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            />
          </label>
          <label className="block text-xs font-semibold text-ink sm:col-span-4">
            Report Digest
            <select
              value={schedType}
              onChange={(e) => setSchedType(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            >
              {REPORT_SCHEDULE_TYPES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold text-ink sm:col-span-2">
            Frequency
            <select
              value={schedFreq}
              onChange={(e) => setSchedFreq(e.target.value as "daily" | "weekly" | "monthly")}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={addingSched || !schedEmail.trim()}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-xs font-semibold text-accent-ink shadow-xs transition hover:brightness-110 disabled:opacity-50 cursor-pointer"
            >
              {addingSched ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Add
            </button>
          </div>
        </form>

        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-2.5">Recipient</th>
                <th className="px-4 py-2.5">Digest Type</th>
                <th className="px-4 py-2.5">Cadence</th>
                <th className="px-4 py-2.5">Next Dispatch</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loadingSchedules && schedules.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted">
                    Loading scheduled digests...
                  </td>
                </tr>
              ) : schedules.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted">
                    No scheduled digests yet. Add an email above to receive automated closing sales, low-stock, or near-expiry alerts.
                  </td>
                </tr>
              ) : (
                schedules.map((s) => {
                  const typeLabel =
                    REPORT_SCHEDULE_TYPES.find((t) => t.value === s.report_type)?.label ??
                    s.report_type ??
                    "Closing Sales Summary";
                  const busy = busySchedId === s.id;
                  return (
                    <tr key={s.id} className="hover:bg-bg/40">
                      <td className="px-4 py-2.5 font-semibold text-ink">{s.email}</td>
                      <td className="px-4 py-2.5 text-ink">{typeLabel}</td>
                      <td className="px-4 py-2.5">
                        <span className="inline-flex rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-semibold capitalize text-ink">
                          {s.frequency || "daily"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-muted">
                        {s.next_run_at ? new Date(s.next_run_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "Scheduled"}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleTestSchedule(s.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink hover:bg-bg disabled:opacity-50 cursor-pointer"
                          >
                            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3 text-accent" />}
                            Test Send
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteSchedule(s.id)}
                            title="Delete schedule"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <StickySettingsSaveBar
        saving={saving}
        isDirty={isDirty}
        dirtyLabel="You have unsaved report & print preferences"
        cleanLabel="Applied across all reports and print exports"
        saveLabel="Save Report Settings"
        formId="report-settings-form"
        onDiscard={
          isDirty
            ? () => {
                try {
                  setPrefs(JSON.parse(initialPrefs) as ReportPrintPreferences);
                } catch {}
              }
            : undefined
        }
        unsavedGuardLabel="Report Settings"
      />
    </div>
  );
}
