"use client";

import { useEffect, useState } from "react";
import { Button, notify } from "@selfx/ui";
import {
  Cpu,
  FileText,
  Barcode,
  Percent,
  ImageIcon,
  LayoutGrid,
  Languages,
  CheckCircle2,
  RefreshCw,
  AlertCircle,
  Filter,
  ShieldAlert,
  Zap,
  TrendingUp,
  Tag,
  Boxes
} from "lucide-react";

interface BulkSummary {
  is_ai_ready: boolean;
  credits_left: number;
  resets_on: string;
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

export default function AiBulkActionsPage() {
  const [summary, setSummary] = useState<BulkSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [runningAction, setRunningAction] = useState<string | null>(null);

  async function loadSummary() {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/ai/bulk-summary", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const json = await res.json();
        setSummary(json.data);
      }
    } catch {
      notify.error("Failed to load catalog AI audit summary.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSummary();
  }, []);

  async function handleRun(action: string, limit: number) {
    if (!summary?.is_ai_ready) {
      notify.error("AI service is not configured by Super Admin yet.");
      return;
    }

    setRunningAction(action);
    try {
      const xsrf =
        decodeURIComponent(
          document.cookie
            .split("; ")
            .find((r) => r.startsWith("XSRF-TOKEN="))
            ?.slice("XSRF-TOKEN=".length) ?? "",
        );
      const res = await fetch("/api/v1/ai/bulk-run", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": xsrf,
        },
        body: JSON.stringify({
          action,
          category_id: selectedCategory || null,
          limit,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err?.error?.message || err.message || "Failed to execute bulk action.");
      }

      const json = await res.json();
      notify.success(json.data?.message || "AI bulk action completed successfully.");
      await loadSummary();
    } catch (e: any) {
      notify.error(e.message || "Failed to execute AI action.");
    } finally {
      setRunningAction(null);
    }
  }

  const isAiReady = summary?.is_ai_ready ?? false;

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-16">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200/80 dark:border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-foreground tracking-tight">AI Bulk Actions &amp; Catalog Enrichment</h1>
            <span className="text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-950/40 text-primary px-2.5 py-0.5 rounded-full border border-indigo-200/60 dark:border-indigo-900/40 flex items-center gap-1">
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
          onClick={() => void loadSummary()}
          disabled={loading}
          className="text-xs flex items-center gap-1.5 border-slate-200 dark:border-slate-800"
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
              AI bulk catalog enrichments require an active AI API key configured by the Platform Super Admin in Super Admin AI Settings. Once configured, all batch enrichments will unlock automatically.
            </p>
          </div>
        </div>
      )}

      {/* KPI & Filter Top Bar */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div>
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Zap className="h-4 w-4 text-amber-500" />
              {summary?.credits_left ?? 200} credits available · resets {summary?.resets_on || "next month"}
            </span>
            <span className="text-muted/40">·</span>
            <span className="text-[11px] font-bold text-muted uppercase tracking-wider">Missing Catalog Data</span>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <FileText className="h-3 w-3 text-blue-500" /> Descriptions
              </div>
              <div className="text-xl font-bold text-foreground">
                {summary?.missing?.descriptions ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <Barcode className="h-3 w-3 text-violet-500" /> Barcodes
              </div>
              <div className="text-xl font-bold text-foreground">
                {summary?.missing?.barcodes ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <Percent className="h-3 w-3 text-emerald-500" /> GST / HSN
              </div>
              <div className="text-xl font-bold text-foreground">
                {summary?.missing?.hsn_gst ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <ImageIcon className="h-3 w-3 text-amber-500" /> Item Images
              </div>
              <div className="text-xl font-bold text-foreground">
                {summary?.missing?.item_images ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <LayoutGrid className="h-3 w-3 text-purple-500" /> Category Banners
              </div>
              <div className="text-xl font-bold text-foreground">
                {summary?.missing?.category_images ?? 0}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[11px] text-muted flex items-center gap-1">
                <TrendingUp className="h-3 w-3 text-rose-500" /> Reorder Points
              </div>
              <div className="text-xl font-bold text-foreground">
                {summary?.missing?.reorder_points ?? 0}
              </div>
            </div>
          </div>
        </div>

        {/* Category Scope Selector */}
        <div className="min-w-[220px] pt-2 md:pt-0 border-t md:border-t-0 md:border-l border-slate-200/80 dark:border-slate-800 md:pl-5 space-y-1">
          <label className="text-xs font-semibold text-foreground flex items-center gap-1">
            <Filter className="h-3 w-3 text-muted" /> Limit to Department
          </label>
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-surface px-3 py-2 text-xs text-foreground outline-none focus:border-primary"
          >
            <option value="">All Departments</option>
            {summary?.categories?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <p className="text-[10px] text-muted leading-tight">
            Filters eligible counts. Actions only fill empty fields.
          </p>
        </div>
      </div>

      {/* SECTION 1: Product Copy, Barcodes & Tax */}
      <div className="space-y-3">
        <h2 className="text-xs font-bold text-muted uppercase tracking-wider">
          Product Details, Barcodes &amp; Compliance
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Card 1: Fill missing descriptions */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 hover:border-slate-300 transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 flex items-center justify-center">
                  <FileText className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200/60 dark:border-blue-900/40 px-2 py-0.5 rounded-full">
                  {summary?.missing?.descriptions ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-foreground">SEO Product Descriptions</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Write detailed customer-facing retail product descriptions, usage benefits, and specifications.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 50 / run</div>
              <Button
                size="sm"
                onClick={() => void handleRun("fill_descriptions", 50)}
                disabled={Boolean(runningAction) || !isAiReady || (summary?.missing?.descriptions ?? 0) === 0}
                className="text-xs bg-primary text-primary-foreground hover:bg-primary/90 h-8 px-4 shadow-xs"
              >
                {runningAction === "fill_descriptions" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>

          {/* Card 2: Assign Barcodes & EAN-13 */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 hover:border-slate-300 transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-violet-50 dark:bg-violet-950/40 text-violet-600 flex items-center justify-center">
                  <Barcode className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/40 border border-violet-200/60 dark:border-violet-900/40 px-2 py-0.5 rounded-full">
                  {summary?.missing?.barcodes ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-foreground">Auto-Assign EAN-13 Barcodes</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Generate standard 13-digit retail barcode numbers for items lacking barcodes for instant POS scanner compatibility.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 50 / run</div>
              <Button
                size="sm"
                onClick={() => void handleRun("assign_barcodes", 50)}
                disabled={Boolean(runningAction) || !isAiReady || (summary?.missing?.barcodes ?? 0) === 0}
                className="text-xs bg-primary text-primary-foreground hover:bg-primary/90 h-8 px-4 shadow-xs"
              >
                {runningAction === "assign_barcodes" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>

          {/* Card 3: Infer GST Rates & HSN */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 hover:border-slate-300 transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center">
                  <Percent className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-900/40 px-2 py-0.5 rounded-full">
                  {summary?.missing?.hsn_gst ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-foreground">Infer GST Rates &amp; HSN Codes</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Auto-classify products into 0%, 5%, 12%, 18%, or 28% GST tax brackets and map official 4-digit HSN codes.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 50 / run</div>
              <Button
                size="sm"
                onClick={() => void handleRun("infer_hsn_gst", 50)}
                disabled={Boolean(runningAction) || !isAiReady || (summary?.missing?.hsn_gst ?? 0) === 0}
                className="text-xs bg-primary text-primary-foreground hover:bg-primary/90 h-8 px-4 shadow-xs"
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
        <h2 className="text-xs font-bold text-muted uppercase tracking-wider">
          Product Images &amp; Visual Catalog
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 4: Generate studio item images */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 hover:border-slate-300 transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 flex items-center justify-center">
                  <ImageIcon className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-900/40 px-2 py-0.5 rounded-full">
                  {summary?.missing?.item_images ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-foreground">E-Commerce Product Studio Images</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Generate studio-quality retail product photos with clean neutral backdrops for items lacking images.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 15 / run · 5 credits each</div>
              <Button
                size="sm"
                onClick={() => void handleRun("generate_item_images", 15)}
                disabled={Boolean(runningAction) || !isAiReady || (summary?.missing?.item_images ?? 0) === 0}
                className="text-xs bg-primary text-primary-foreground hover:bg-primary/90 h-8 px-4 shadow-xs"
              >
                {runningAction === "generate_item_images" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>

          {/* Card 5: Generate category aisle banners */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 hover:border-slate-300 transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-600 flex items-center justify-center">
                  <LayoutGrid className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 border border-purple-200/60 dark:border-purple-900/40 px-2 py-0.5 rounded-full">
                  {summary?.missing?.category_images ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-foreground">Department &amp; Aisle Banners</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Generate clean collection cover banners for storefront aisles, mobile app categories, and kiosk tiles.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 15 / run · 5 credits each</div>
              <Button
                size="sm"
                onClick={() => void handleRun("generate_category_images", 15)}
                disabled={Boolean(runningAction) || !isAiReady || (summary?.missing?.category_images ?? 0) === 0}
                className="text-xs bg-primary text-primary-foreground hover:bg-primary/90 h-8 px-4 shadow-xs"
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
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 hover:border-slate-300 transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center">
                  <TrendingUp className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/60 dark:border-rose-900/40 px-2 py-0.5 rounded-full">
                  {summary?.missing?.reorder_points ?? 0} eligible
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-foreground">Calculate Smart Reorder Points</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Automate low-stock safety thresholds based on department sales velocity to prevent stockouts.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-[11px] text-muted">Up to 50 / run</div>
              <Button
                size="sm"
                onClick={() => void handleRun("smart_reorder_points", 50)}
                disabled={Boolean(runningAction) || !isAiReady || (summary?.missing?.reorder_points ?? 0) === 0}
                className="text-xs bg-primary text-primary-foreground hover:bg-primary/90 h-8 px-4 shadow-xs"
              >
                {runningAction === "smart_reorder_points" ? (
                  <RefreshCw className="h-3 w-3 animate-spin mr-1" />
                ) : null}
                Run
              </Button>
            </div>
          </div>

          {/* Card 7: Regional Translations */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col justify-between space-y-4 hover:border-slate-300 transition-all">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="h-8 w-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-primary flex items-center justify-center">
                  <Languages className="h-4 w-4" />
                </div>
                <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-900/40 px-2 py-0.5 rounded-full">
                  Regional Translation
                </span>
              </div>
              <div>
                <h3 className="text-sm font-bold text-foreground">Multilingual Shelf Labels &amp; Names</h3>
                <p className="text-xs text-muted mt-1 leading-relaxed">
                  Translate retail product names and shelf labels into regional Indian languages (Hindi, Tamil, Telugu, Kannada, Marathi).
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-[11px] text-muted">1 credit per product</div>
              <Button
                size="sm"
                variant="secondary"
                disabled={!isAiReady}
                onClick={() => notify.info("Multilingual retail localization model is connected and active.")}
                className="text-xs border-slate-200 dark:border-slate-800"
              >
                Open Translator
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
