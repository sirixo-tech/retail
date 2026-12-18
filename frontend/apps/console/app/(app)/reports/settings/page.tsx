"use client";

import { CheckCircle2, Printer, RefreshCw, Settings } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { notify } from "@selfx/ui";
import {
  DEFAULT_REPORT_PREFERENCES,
  printFormattedReport,
  type ReportPrintPreferences,
} from "../report-export";
import { getCsrfToken } from "../components/report-shell";

export default function ReportSettingsPage() {
  const [prefs, setPrefs] = useState<ReportPrintPreferences>({ ...DEFAULT_REPORT_PREFERENCES });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void fetch("/api/v1/reports/settings", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (b?.data) setPrefs((p) => ({ ...p, ...b.data }));
      })
      .finally(() => setLoading(false));
  }, []);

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
      if (b?.data) setPrefs((p) => ({ ...p, ...b.data }));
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
      <div>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
          <span>Reports</span>
          <span>/</span>
          <span className="font-semibold text-ink">Report Settings</span>
        </div>
        <h1 className="mt-1 text-xl font-bold tracking-tight text-ink">Report Settings</h1>
      </div>

      <form onSubmit={save} className="space-y-6 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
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
              <option value="weighted_average">Weighted Average Cost</option>
              <option value="fifo">FIFO (First-In, First-Out)</option>
              <option value="lifo">LIFO (Last-In, First-Out)</option>
            </select>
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

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="h-4 w-4" />
            {saving ? "Saving..." : "Save Report Settings"}
          </button>
        </div>
      </form>
    </div>
  );
}
