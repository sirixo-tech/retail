"use client";

import { DateTimePicker, notify, useBrandConfig } from "@selfx/ui";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  Upload,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  downloadFailedProductRowsCsv,
  parseCsvTextRfc4180,
  token,
} from "./products-helpers";
import {
  SAMPLE_PRODUCTS_CSV,
  type ProductImportJobProgress,
  type ProductImportResult,
  type ProductImportSkippedRow,
  type View,
} from "./products-types";

export function BulkProductImportPanel({
  storeId,
  onImported,
}: {
  storeId: string | null;
  onImported: () => void;
}) {
  const brandConfig = useBrandConfig();
  const brandSlug = useMemo(
    () =>
      (brandConfig.short_name || "store")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "store",
    [brandConfig.short_name],
  );
  const [inputMode, setInputMode] = useState<"file" | "paste">("file");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [duplicateMode, setDuplicateMode] = useState<
    "skip_existing" | "update_all" | "update_price_stock"
  >("skip_existing");
  const [submitting, setSubmitting] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [activeJob, setActiveJob] = useState<ProductImportJobProgress | null>(null);
  const [result, setResult] = useState<ProductImportResult | null>(null);
  const [errorQuery, setErrorQuery] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const announceResult = useCallback((res: ProductImportResult) => {
    const changed = res.added + res.updated;
    if (res.error_message) {
      notify(res.error_message, "error");
      return;
    }
    if (changed === 0 && res.skipped_count > 0) {
      notify(
        `Import finished: 0 products imported, ${res.skipped_count} row${res.skipped_count === 1 ? "" : "s"} failed.`,
        "error",
      );
      return;
    }
    if (changed === 0) {
      notify("No products were imported from the uploaded file.", "error");
      return;
    }
    if (res.skipped_count > 0) {
      notify(
        `Imported ${res.added} added, ${res.updated} updated (${res.skipped_count} row${res.skipped_count === 1 ? "" : "s"} skipped).`,
        "ok",
      );
    } else {
      notify(
        `Import complete: ${res.added} added, ${res.updated} updated.`,
        "ok",
      );
    }
  }, []);

  // Poll background import status every 1.5s while queued/processing
  useEffect(() => {
    if (
      !activeJob ||
      (activeJob.status !== "queued" && activeJob.status !== "processing")
    ) {
      return;
    }

    let cancelled = false;
    const jobId = activeJob.job_id;

    const poll = async () => {
      try {
        const res = await fetch(
          `/api/v1/catalog/own/imports/${encodeURIComponent(jobId)}/status`,
          {
            credentials: "include",
            headers: { Accept: "application/json" },
          },
        );
        if (!res.ok || cancelled) return;
        const payload = (await res.json().catch(() => ({}))) as {
          data?: {
            job_id?: string;
            status?: string;
            total_rows?: number;
            processed_rows?: number;
            progress_pct?: number;
            added?: number;
            updated?: number;
            skipped_count?: number;
            skipped?: ProductImportSkippedRow[];
            warnings?: string[];
            error_message?: string | null;
          };
        };
        const d = payload.data;
        if (!d || cancelled) return;

        const nextStatus = d.status ?? "processing";
        if (nextStatus === "completed" || nextStatus === "failed") {
          const finalRes: ProductImportResult = {
            added: Number(d.added ?? 0),
            updated: Number(d.updated ?? 0),
            skipped_count: Number(d.skipped_count ?? d.skipped?.length ?? 0),
            skipped: Array.isArray(d.skipped) ? d.skipped : [],
            warnings: Array.isArray(d.warnings) ? d.warnings : [],
            total: Number(d.total_rows ?? 0),
            error_message:
              nextStatus === "failed"
                ? d.error_message || "Background import job failed."
                : null,
          };
          setActiveJob(null);
          setResult(finalRes);
          announceResult(finalRes);
          if (finalRes.added > 0 || finalRes.updated > 0) {
            onImported();
          }
          return;
        }

        setActiveJob({
          job_id: jobId,
          status: nextStatus,
          total_rows: Number(d.total_rows ?? 0),
          processed_rows: Number(d.processed_rows ?? 0),
          progress_pct: Number(d.progress_pct ?? 0),
          added: Number(d.added ?? 0),
          updated: Number(d.updated ?? 0),
          skipped_count: Number(d.skipped_count ?? 0),
          error_message: d.error_message ?? null,
        });
      } catch {
        // transient network hiccup — next poll interval will retry
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJob?.job_id, activeJob?.status, announceResult, onImported]);

  async function handleDownloadTemplate() {
    setDownloadingTemplate(true);
    try {
      const res = await fetch("/api/v1/catalog/own/products/import-template", {
        credentials: "include",
      });
      if (!res.ok) {
        notify("Could not download Excel template.", "error");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${brandSlug}-products-import-template.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      notify("Could not download Excel template.", "error");
    } finally {
      setDownloadingTemplate(false);
    }
  }

  function handleDownloadSampleCsv() {
    const blob = new Blob([`\uFEFF${SAMPLE_PRODUCTS_CSV}\n`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${brandSlug}-products-sample.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || activeJob) return;

    if (inputMode === "file" && !selectedFile) {
      notify("Select an Excel (.xlsx / .xls) or CSV file to upload.", "error");
      return;
    }
    if (inputMode === "paste" && csvText.trim() === "") {
      notify("Paste CSV rows with a header line before importing.", "error");
      return;
    }

    setSubmitting(true);
    setResult(null);
    setErrorQuery("");

    try {
      const formData = new FormData();
      formData.append("duplicate_mode", duplicateMode);
      if (storeId) {
        formData.append("store_id", storeId);
      }
      if (inputMode === "file" && selectedFile) {
        formData.append("file", selectedFile);
      } else {
        formData.append("csv", csvText);
      }

      const endpoint = storeId
        ? `/api/v1/catalog/own/products/import?store_id=${encodeURIComponent(storeId)}`
        : "/api/v1/catalog/own/products/import";

      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: formData,
      });

      const payload = (await response.json().catch(() => ({}))) as {
        data?: {
          async?: boolean;
          job_id?: string | null;
          status?: string;
          total_rows?: number;
          total?: number;
          added?: number;
          updated?: number;
          skipped_count?: number;
          skipped?: ProductImportSkippedRow[];
          warnings?: string[];
        };
        error?: { message?: string };
        message?: string;
      };

      if (!response.ok) {
        const msg =
          payload.error?.message ??
          payload.message ??
          "Could not process bulk product import.";
        notify(msg, "error");
        setResult({
          added: 0,
          updated: 0,
          skipped_count: 0,
          skipped: [],
          warnings: [],
          total: 0,
          error_message: msg,
        });
        return;
      }

      const data = payload.data ?? {};
      if (data.async && data.job_id) {
        setActiveJob({
          job_id: data.job_id,
          status: data.status ?? "queued",
          total_rows: Number(data.total_rows ?? 0),
          processed_rows: 0,
          progress_pct: 0,
          added: 0,
          updated: 0,
          skipped_count: 0,
        });
        notify(
          `Large file (${data.total_rows ?? 0} rows) queued for background import.`,
          "ok",
        );
        return;
      }

      const skippedRows = Array.isArray(data.skipped) ? data.skipped : [];
      const syncResult: ProductImportResult = {
        added: Number(data.added ?? 0),
        updated: Number(data.updated ?? 0),
        skipped_count: Number(data.skipped_count ?? skippedRows.length),
        skipped: skippedRows,
        warnings: Array.isArray(data.warnings) ? data.warnings : [],
        total: Number(data.total ?? 0),
      };
      setResult(syncResult);
      announceResult(syncResult);
      if (syncResult.added > 0 || syncResult.updated > 0) {
        onImported();
      }
    } catch {
      notify("Network error while uploading bulk product import.", "error");
    } finally {
      setSubmitting(false);
    }
  }

  const filteredErrors = useMemo(() => {
    if (!result?.skipped.length) return [];
    const q = errorQuery.trim().toLowerCase();
    if (!q) return result.skipped;
    return result.skipped.filter(
      (r) =>
        String(r.row).includes(q) ||
        (r.sku || "").toLowerCase().includes(q) ||
        (r.name || "").toLowerCase().includes(q) ||
        (r.reason || "").toLowerCase().includes(q),
    );
  }, [result, errorQuery]);

  return (
    <div className="space-y-5">
      <form
        className="rounded-2xl border border-line bg-surface p-6 shadow-2xs"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
          <div>
            <h2 className="text-[16px] font-semibold text-ink">
              Bulk Product Import (Excel / CSV)
            </h2>
            <p className="mt-1 text-[12.5px] text-muted">
              Upload `.xlsx`, `.xls`, or UTF-8 `.csv` files up to 10 MB. Files over 500 rows run
              automatically in the background with live progress.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={downloadingTemplate}
              onClick={() => void handleDownloadTemplate()}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-soft px-3.5 text-[12.5px] font-semibold text-accent transition hover:opacity-90 disabled:opacity-60"
            >
              {downloadingTemplate ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FileSpreadsheet size={14} />
              )}
              Download Excel Template (.xlsx)
            </button>
            <button
              type="button"
              onClick={handleDownloadSampleCsv}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <Download size={13} className="text-muted" />
              Sample CSV
            </button>
          </div>
        </div>

        {/* Mode selector + Duplicate Strategy */}
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div>
            <label className="block text-[12px] font-semibold text-ink">
              Duplicate SKU Handling
            </label>
            <select
              value={duplicateMode}
              onChange={(e) =>
                setDuplicateMode(
                  e.target.value as
                    | "skip_existing"
                    | "update_all"
                    | "update_price_stock",
                )
              }
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
            >
              <option value="skip_existing">Skip Existing SKUs (Default)</option>
              <option value="update_all">Update All Fields</option>
              <option value="update_price_stock">Update Price &amp; Stock Only</option>
            </select>
            <p className="mt-1 text-[11.5px] text-muted">
              {duplicateMode === "skip_existing"
                ? "Adds new SKUs and skips any SKU already in this store."
                : duplicateMode === "update_all"
                  ? "Updates name, category, sub-category, brand, unit, GST, price, MRP, cost, HSN, reorder level, and barcode for matching SKUs."
                  : "Updates selling price, MRP, and posts an atomic stock adjustment delta for matching SKUs."}
            </p>
          </div>

          <div>
            <span className="block text-[12px] font-semibold text-ink">Import Source</span>
            <div className="mt-1.5 inline-flex rounded-xl border border-line bg-surface-muted/50 p-1">
              <button
                type="button"
                onClick={() => setInputMode("file")}
                className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                  inputMode === "file"
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                Upload File (.xlsx / .csv)
              </button>
              <button
                type="button"
                onClick={() => setInputMode("paste")}
                className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                  inputMode === "paste"
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                Paste CSV Text
              </button>
            </div>
            <p className="mt-1 text-[11.5px] text-muted">
              Supports Excel UTF-8 BOM, comma / semicolon / tab delimiters, quoted commas, and
              sparse blank Excel cells.
            </p>
          </div>
        </div>

        {/* File Dropzone OR CSV Paste */}
        {inputMode === "file" ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) {
                setSelectedFile(dropped);
                setResult(null);
              }
            }}
            className={`mt-5 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition ${
              dragActive
                ? "border-accent bg-accent-soft/40"
                : "border-line bg-surface-muted/30 hover:border-accent/50"
            }`}
          >
            <div className="flex size-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              <FileSpreadsheet size={20} />
            </div>
            {selectedFile ? (
              <div className="mt-3 space-y-1">
                <p className="text-[13.5px] font-semibold text-ink">{selectedFile.name}</p>
                <p className="text-[12px] text-muted">
                  {(selectedFile.size / 1024).toFixed(1)} KB — ready to upload
                </p>
                <div className="pt-2 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-surface-muted"
                  >
                    Change File
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <X size={13} />
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-1.5">
                <p className="text-[13.5px] font-semibold text-ink">
                  Drag &amp; drop your Excel or CSV file here
                </p>
                <p className="text-[12px] text-muted">
                  Accepted formats: <span className="font-mono">.xlsx</span>,{" "}
                  <span className="font-mono">.xls</span>,{" "}
                  <span className="font-mono">.csv</span> (max 10 MB)
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[12.5px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
                  >
                    <Upload size={14} className="text-muted" />
                    Choose Spreadsheet File
                  </button>
                </div>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.txt"
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                const f = e.target.files?.[0] ?? null;
                setSelectedFile(f);
                setResult(null);
              }}
              className="sr-only"
            />
          </div>
        ) : (
          <div className="mt-5 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[12px] font-semibold text-ink">
                Paste CSV Data (with header row)
              </label>
              <button
                type="button"
                onClick={() => setCsvText(SAMPLE_PRODUCTS_CSV)}
                className="cursor-pointer text-[12px] font-semibold text-accent hover:underline"
              >
                Load Indian Retail Sample
              </button>
            </div>
            <textarea
              rows={7}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={SAMPLE_PRODUCTS_CSV}
              className="w-full rounded-xl border border-line bg-surface-muted/30 p-3.5 font-mono text-[12px] text-ink outline-none focus:border-accent focus:bg-surface"
            />
          </div>
        )}

        <div className="mt-4 space-y-3 border-t border-line pt-4">
          <div className="rounded-xl border border-line bg-surface-muted/40 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-ink">
                Supported 34-Field Product Master Columns
              </span>
              <span className="text-[11px] text-muted">
                All optional columns degrade gracefully; GST supports 0–40% (CGST + SGST auto-sum) plus optional cess_rate (0–100%)
              </span>
            </div>
            <div className="grid gap-2 text-[11px] sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-line/70 bg-surface p-2">
                <p className="font-semibold text-ink">Identity &amp; Classification</p>
                <p className="mt-1 font-mono leading-relaxed text-muted">
                  name, sku, barcode, inventory_classification, inventory_type, category, sub_category, brand, manufacturer, fssai_license_no, description
                </p>
              </div>
              <div className="rounded-lg border border-line/70 bg-surface p-2">
                <p className="font-semibold text-ink">Packaging &amp; Shelf Life</p>
                <p className="mt-1 font-mono leading-relaxed text-muted">
                  unit, pack_size, pack_config_units, packaging_type, product_form, selling_format, storage_type, shelf_life_value, shelf_life_unit
                </p>
              </div>
              <div className="rounded-lg border border-line/70 bg-surface p-2">
                <p className="font-semibold text-ink">Pricing &amp; GST (0–40%)</p>
                <p className="mt-1 font-mono leading-relaxed text-muted">
                  selling_price, mrp, cost, gst_rate, cess_rate (optional), cgst_rate, sgst_rate, hsn
                </p>
              </div>
              <div className="rounded-lg border border-line/70 bg-surface p-2">
                <p className="font-semibold text-ink">Stock, Batch &amp; Vendor</p>
                <p className="mt-1 font-mono leading-relaxed text-muted">
                  opening_stock, reorder_level, max_stock, reorder_qty, batch_number, manufacturing_date, expiry_date, supplier
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="submit"
              disabled={submitting || Boolean(activeJob)}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
              {submitting ? "Uploading & Importing..." : "Start Bulk Import"}
            </button>
          </div>
        </div>
      </form>

      {/* Live Async Background Progress Bar */}
      {activeJob ? (
        <section className="rounded-2xl border border-accent/30 bg-surface p-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex size-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Loader2 size={18} className="animate-spin" />
              </div>
              <div>
                <h3 className="text-[14px] font-semibold text-ink">
                  Background Import <span className="capitalize">({activeJob.status})</span>
                </h3>
                <p className="text-[12px] text-muted">
                  Processed {activeJob.processed_rows.toLocaleString()} of{" "}
                  {activeJob.total_rows.toLocaleString()} rows ({activeJob.progress_pct}%)
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold">
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700">
                Added: {activeJob.added}
              </span>
              <span className="rounded-full bg-blue-50 px-2.5 py-1 text-blue-700">
                Updated: {activeJob.updated}
              </span>
              <span className="rounded-full bg-rose-50 px-2.5 py-1 text-rose-700">
                Skipped: {activeJob.skipped_count}
              </span>
            </div>
          </div>
          <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full rounded-full bg-accent transition-all duration-300"
              style={{ width: `${Math.max(4, Math.min(100, activeJob.progress_pct))}%` }}
            />
          </div>
        </section>
      ) : null}

      {/* Honest Import Result Panel */}
      {result ? (
        <section className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          {(() => {
            const changed = result.added + result.updated;
            const isFailure = Boolean(result.error_message) || changed === 0;
            const isPartial = !isFailure && result.skipped_count > 0;
            return (
              <div
                className={`flex flex-wrap items-start justify-between gap-4 rounded-xl border p-4 ${
                  isFailure
                    ? "border-rose-200 bg-rose-50/80 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200"
                    : isPartial
                      ? "border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
                      : "border-emerald-200 bg-emerald-50/80 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200"
                }`}
              >
                <div className="flex items-start gap-3">
                  {isFailure ? (
                    <AlertCircle size={20} className="mt-0.5 shrink-0 text-rose-600" />
                  ) : isPartial ? (
                    <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-600" />
                  ) : (
                    <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-600" />
                  )}
                  <div>
                    <h3 className="text-[14px] font-semibold">
                      {result.error_message
                        ? "Import Failed"
                        : isFailure
                          ? "0 Products Imported — Action Required"
                          : isPartial
                            ? "Import Completed with Skipped Rows"
                            : "Import Completed Successfully"}
                    </h3>
                    <p className="mt-0.5 text-[12.5px] opacity-90">
                      {result.error_message
                        ? result.error_message
                        : isFailure
                          ? result.skipped_count > 0
                            ? `All ${result.skipped_count} row${result.skipped_count === 1 ? "" : "s"} failed validation or were skipped. Review the row error table below or download the failed rows CSV.`
                            : "No data rows were found in the submitted spreadsheet."
                          : `Processed ${result.total} row${result.total === 1 ? "" : "s"}: ${result.added} added, ${result.updated} updated, ${result.skipped_count} failed/skipped.`}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[12px] font-semibold text-emerald-700">
                    Added: {result.added}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-[12px] font-semibold text-blue-700">
                    Updated: {result.updated}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-semibold ${
                      result.skipped_count > 0
                        ? "border-rose-200 bg-rose-50 text-rose-700"
                        : "border-line bg-surface text-muted"
                    }`}
                  >
                    Failed / Skipped: {result.skipped_count}
                  </span>
                </div>
              </div>
            );
          })()}

          {result.warnings.length > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 text-[12px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200">
              <p className="font-semibold">
                Security &amp; Data Warnings ({result.warnings.length})
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {result.warnings.slice(0, 10).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
                {result.warnings.length > 10 ? (
                  <li>...and {result.warnings.length - 10} more warning(s)</li>
                ) : null}
              </ul>
            </div>
          ) : null}

          {result.skipped.length > 0 ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    type="text"
                    value={errorQuery}
                    onChange={(e) => setErrorQuery(e.target.value)}
                    placeholder="Search row #, SKU, name, or error reason..."
                    className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[12.5px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => downloadFailedProductRowsCsv(result.skipped)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-[12.5px] font-semibold text-rose-700 transition hover:bg-rose-100"
                >
                  <Download size={14} />
                  Download Failed Rows (.csv)
                </button>
              </div>

              <div className="max-h-96 overflow-auto rounded-xl border border-line">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="sticky top-0 border-b border-line bg-surface-muted text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-3.5 py-2.5 w-20">Row #</th>
                      <th className="px-3.5 py-2.5 w-44">SKU</th>
                      <th className="px-3.5 py-2.5">Product Name</th>
                      <th className="px-3.5 py-2.5">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {filteredErrors.map((err, idx) => (
                      <tr key={`${err.row}-${idx}`} className="hover:bg-bg/60">
                        <td className="num px-3.5 py-2 font-mono font-semibold text-ink">
                          {err.row}
                        </td>
                        <td className="px-3.5 py-2 font-mono text-muted">{err.sku || "—"}</td>
                        <td className="px-3.5 py-2 text-ink">{err.name || "—"}</td>
                        <td className="px-3.5 py-2 font-medium text-rose-700 dark:text-rose-400">
                          {err.reason}
                        </td>
                      </tr>
                    ))}
                    {filteredErrors.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-8 text-center text-muted">
                          No error rows match &ldquo;{errorQuery}&rdquo;.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export function CsvBox({
  mode,
  title,
  hint,
  example,
  onSubmit,
}: {
  mode?: View;
  title: string;
  hint: string;
  example: string;
  onSubmit: (payload: Record<string, unknown>) => void;
}) {
  const [csvContent, setCsvContent] = useState(example);
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);

  const parsedRows = useMemo(() => parseCsvTextRfc4180(csvContent), [csvContent]);

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvContent(text);
    setFileName(file.name);
  }

  return (
    <form
      className="rounded-2xl border border-line bg-surface p-6 shadow-2xs"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (mode === "prices") {
          onSubmit({
            rows: parsedRows.map((row) => ({ ...row, effective_from: effectiveFrom })),
          });
          return;
        }
        onSubmit({ csv: csvContent });
      }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            Supported Columns:{" "}
            <code className="rounded-md border border-line bg-surface-muted px-2 py-0.5 font-mono text-accent">
              {hint}
            </code>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink shadow-2xs hover:bg-surface-muted cursor-pointer transition">
            <Upload size={13} className="text-muted" />
            {fileName ? `Loaded: ${fileName}` : "Upload CSV"}
            <input
              type="file"
              accept=".csv,.txt"
              onChange={(e) => void handleFileUpload(e)}
              className="sr-only"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              const blob = new Blob([example], { type: "text/csv" });
              const link = document.createElement("a");
              link.href = URL.createObjectURL(blob);
              link.download = "sample-prices-template.csv";
              link.click();
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink shadow-2xs hover:bg-surface-muted cursor-pointer transition"
          >
            <Download size={13} className="text-muted" />
            Sample CSV
          </button>
        </div>
      </div>

      {mode === "prices" ? (
        <div className="mt-4 block text-[13px] font-semibold text-ink">
          <span className="mb-1.5 block">Effective from</span>
          <DateTimePicker
            value={effectiveFrom}
            onChange={setEffectiveFrom}
            placeholder="Select effective date & time"
          />
        </div>
      ) : null}

      <textarea
        name="csv"
        required
        rows={7}
        value={csvContent}
        onChange={(e) => setCsvContent(e.target.value)}
        className="mt-3 w-full rounded-xl border border-dashed border-line bg-surface-muted/40 p-3.5 font-mono text-[12.5px] text-ink outline-none focus:border-accent focus:bg-surface"
      />

      <div className="mt-4 flex justify-end">
        <button
          type="submit"
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
        >
          <Upload size={15} />
          Update Prices ({parsedRows.length || 1} row{parsedRows.length === 1 ? "" : "s"})
        </button>
      </div>
    </form>
  );
}
