"use client";

import { Modal, notify } from "@selfx/ui";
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
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { ProductWorkspace } from "../product-workspace";

type CategorySkippedRow = {
  row: number;
  name: string;
  reason: string;
};

type CategoryImportResult = {
  added: number;
  updated: number;
  skipped_count: number;
  skipped: CategorySkippedRow[];
  warnings: string[];
  total: number;
  error_message?: string | null;
};

const SAMPLE_CATEGORIES_CSV = [
  "name,parent_category,description,sort_order,is_active",
  "Dairy,,Fresh milk and chilled dairy essentials,1,true",
  "Milk,Dairy,Toned and full cream milk packs,1,true",
  "Butter & Cheese,Dairy,Table butter paneer and cheese,2,true",
  "Grocery,,Daily staples grains and pulses,2,true",
  "Salt & Sugar,Grocery,Iodised salt and refined sugar,1,true",
  "Beverages,,Juices tea coffee and soft drinks,3,true",
].join("\n");

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function escapeCsvCell(value: unknown): string {
  let text = value == null ? "" : String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function downloadFailedCategoryRowsCsv(rows: CategorySkippedRow[]) {
  const header = ["row", "name", "reason"].join(",");
  const lines = rows.map((r) =>
    [r.row, r.name, r.reason].map(escapeCsvCell).join(","),
  );
  const blob = new Blob([`\uFEFF${[header, ...lines].join("\n")}\n`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "failed-category-import-rows.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export default function Page() {
  const [importOpen, setImportOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  const [inputMode, setInputMode] = useState<"file" | "paste">("file");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState("");
  const [duplicateMode, setDuplicateMode] = useState<"skip_existing" | "update_all">(
    "skip_existing",
  );
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CategoryImportResult | null>(null);
  const [errorQuery, setErrorQuery] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function resetModalState() {
    setSelectedFile(null);
    setCsvText("");
    setDuplicateMode("skip_existing");
    setResult(null);
    setErrorQuery("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleOpen() {
    resetModalState();
    setImportOpen(true);
  }

  function handleClose() {
    if (submitting) return;
    setImportOpen(false);
  }

  function handleDownloadSampleCsv() {
    const blob = new Blob([`\uFEFF${SAMPLE_CATEGORIES_CSV}\n`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "selfx-categories-sample.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    if (inputMode === "file" && !selectedFile) {
      notify("Select an Excel (.xlsx) or CSV (.csv) file to upload.", "error");
      return;
    }
    if (inputMode === "paste" && csvText.trim() === "") {
      notify("Paste category CSV rows before importing.", "error");
      return;
    }

    setSubmitting(true);
    setResult(null);
    setErrorQuery("");

    try {
      const formData = new FormData();
      formData.append("duplicate_mode", duplicateMode);
      if (inputMode === "file" && selectedFile) {
        formData.append("file", selectedFile);
      } else {
        formData.append("csv", csvText);
      }

      const response = await fetch("/api/v1/catalog/own/categories/import", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: formData,
      });

      const payload = (await response.json().catch(() => ({}))) as {
        data?: {
          added?: number;
          updated?: number;
          skipped_count?: number;
          skipped?: CategorySkippedRow[];
          warnings?: string[];
          total?: number;
        };
        error?: { message?: string };
        message?: string;
      };

      if (!response.ok) {
        const msg =
          payload.error?.message ??
          payload.message ??
          "Could not import categories.";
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

      const d = payload.data ?? {};
      const skippedRows = Array.isArray(d.skipped) ? d.skipped : [];
      const nextResult: CategoryImportResult = {
        added: Number(d.added ?? 0),
        updated: Number(d.updated ?? 0),
        skipped_count: Number(d.skipped_count ?? skippedRows.length),
        skipped: skippedRows,
        warnings: Array.isArray(d.warnings) ? d.warnings : [],
        total: Number(d.total ?? 0),
      };
      setResult(nextResult);

      const changed = nextResult.added + nextResult.updated;
      if (changed === 0 && nextResult.skipped_count > 0) {
        notify(
          `0 categories imported, ${nextResult.skipped_count} row${nextResult.skipped_count === 1 ? "" : "s"} skipped.`,
          "error",
        );
      } else if (changed === 0) {
        notify("No category rows were found to import.", "error");
      } else {
        notify(
          `Categories imported: ${nextResult.added} added, ${nextResult.updated} updated${
            nextResult.skipped_count > 0
              ? ` (${nextResult.skipped_count} skipped)`
              : ""
          }.`,
          "ok",
        );
        setRefreshToken((n) => n + 1);
      }
    } catch {
      notify("Network error while importing categories.", "error");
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
        (r.name || "").toLowerCase().includes(q) ||
        (r.reason || "").toLowerCase().includes(q),
    );
  }, [result, errorQuery]);

  return (
    <>
      <ProductWorkspace
        view="categories"
        onOpenCategoryImport={handleOpen}
        refreshToken={refreshToken}
      />

      <Modal
        open={importOpen}
        onClose={handleClose}
        title="Bulk Import Categories"
        description="Upload an Excel (.xlsx) or CSV (.csv) spreadsheet. Parent categories are created first and sub-categories are linked automatically."
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-60"
            >
              Close
            </button>
            <button
              type="submit"
              form="bulk-category-import-form"
              disabled={submitting}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Upload size={14} />
              )}
              {submitting ? "Importing..." : "Import Categories"}
            </button>
          </>
        }
      >
        <form
          id="bulk-category-import-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted/40 px-3.5 py-2.5">
            <div className="text-[12px] text-muted">
              Columns:{" "}
              <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink">
                name, parent_category, description, sort_order, is_active
              </code>
            </div>
            <button
              type="button"
              onClick={handleDownloadSampleCsv}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-semibold text-ink transition hover:bg-surface-muted"
            >
              <Download size={13} className="text-muted" />
              Sample CSV
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] font-semibold text-ink">
              Duplicate Mode
              <select
                value={duplicateMode}
                onChange={(e) =>
                  setDuplicateMode(
                    e.target.value as "skip_existing" | "update_all",
                  )
                }
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink outline-none focus:border-accent"
              >
                <option value="skip_existing">Skip Existing Categories (Default)</option>
                <option value="update_all">Update Existing Categories</option>
              </select>
            </label>

            <div>
              <span className="block text-[12px] font-semibold text-ink">
                Input Source
              </span>
              <div className="mt-1 inline-flex w-full rounded-xl border border-line bg-surface-muted/50 p-1">
                <button
                  type="button"
                  onClick={() => setInputMode("file")}
                  className={`flex-1 cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold transition ${
                    inputMode === "file"
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  Upload .xlsx / .csv
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode("paste")}
                  className={`flex-1 cursor-pointer rounded-lg px-3 py-1.5 text-[12px] font-semibold transition ${
                    inputMode === "paste"
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  Paste CSV
                </button>
              </div>
            </div>
          </div>

          {inputMode === "file" ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line bg-surface-muted/30 px-5 py-6 text-center">
              <FileSpreadsheet size={22} className="text-accent" />
              {selectedFile ? (
                <div className="mt-2 space-y-1">
                  <p className="text-[13px] font-semibold text-ink">
                    {selectedFile.name}
                  </p>
                  <p className="text-[11.5px] text-muted">
                    {(selectedFile.size / 1024).toFixed(1)} KB
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-surface-muted"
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
                <div className="mt-2 space-y-2">
                  <p className="text-[12.5px] font-medium text-ink">
                    Upload an Excel (.xlsx / .xls) or UTF-8 CSV file (max 10 MB)
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12px] font-semibold text-ink shadow-2xs hover:bg-surface-muted"
                  >
                    <Upload size={13} className="text-muted" />
                    Choose File
                  </button>
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.txt"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  setSelectedFile(e.target.files?.[0] ?? null);
                  setResult(null);
                }}
                className="sr-only"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-semibold text-ink">
                  Category CSV Rows
                </label>
                <button
                  type="button"
                  onClick={() => setCsvText(SAMPLE_CATEGORIES_CSV)}
                  className="cursor-pointer text-[11.5px] font-semibold text-accent hover:underline"
                >
                  Load Sample CSV
                </button>
              </div>
              <textarea
                rows={6}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={SAMPLE_CATEGORIES_CSV}
                className="w-full rounded-xl border border-line bg-surface-muted/30 p-3 font-mono text-[12px] text-ink outline-none focus:border-accent focus:bg-surface"
              />
            </div>
          )}

          {result ? (
            <div className="space-y-3 border-t border-line pt-4">
              {(() => {
                const changed = result.added + result.updated;
                const isFailure = Boolean(result.error_message) || changed === 0;
                const isPartial = !isFailure && result.skipped_count > 0;
                return (
                  <div
                    className={`rounded-xl border p-3.5 ${
                      isFailure
                        ? "border-rose-200 bg-rose-50/80 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200"
                        : isPartial
                          ? "border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
                          : "border-emerald-200 bg-emerald-50/80 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[13px] font-semibold">
                        {isFailure ? (
                          <AlertCircle size={17} className="shrink-0 text-rose-600" />
                        ) : isPartial ? (
                          <AlertTriangle size={17} className="shrink-0 text-amber-600" />
                        ) : (
                          <CheckCircle2 size={17} className="shrink-0 text-emerald-600" />
                        )}
                        <span>
                          {result.error_message
                            ? result.error_message
                            : isFailure
                              ? "0 Categories Imported"
                              : isPartial
                                ? "Imported with Skipped Rows"
                                : "Categories Imported Successfully"}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-semibold">
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-700">
                          Added: {result.added}
                        </span>
                        <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-blue-700">
                          Updated: {result.updated}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 ${
                            result.skipped_count > 0
                              ? "border-rose-200 bg-rose-50 text-rose-700"
                              : "border-line bg-surface text-muted"
                          }`}
                        >
                          Skipped: {result.skipped_count}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {result.warnings.length > 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-[11.5px] text-amber-900">
                  <p className="font-semibold">Warnings ({result.warnings.length})</p>
                  <ul className="mt-1 list-disc pl-4">
                    {result.warnings.slice(0, 5).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {result.skipped.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 min-w-[180px]">
                      <Search
                        size={13}
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
                      />
                      <input
                        type="text"
                        value={errorQuery}
                        onChange={(e) => setErrorQuery(e.target.value)}
                        placeholder="Filter row errors..."
                        className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-2.5 text-[12px] text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadFailedCategoryRowsCsv(result.skipped)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11.5px] font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <Download size={12} />
                      Download Failed Rows (.csv)
                    </button>
                  </div>

                  <div className="max-h-56 overflow-auto rounded-xl border border-line">
                    <table className="w-full text-left text-[12px]">
                      <thead className="sticky top-0 border-b border-line bg-surface-muted text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                        <tr>
                          <th className="px-3 py-2 w-16">Row #</th>
                          <th className="px-3 py-2 w-40">Category</th>
                          <th className="px-3 py-2">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {filteredErrors.map((err, i) => (
                          <tr key={`${err.row}-${i}`}>
                            <td className="num px-3 py-1.5 font-mono font-semibold text-ink">
                              {err.row}
                            </td>
                            <td className="px-3 py-1.5 font-medium text-ink">
                              {err.name || "—"}
                            </td>
                            <td className="px-3 py-1.5 text-rose-700 dark:text-rose-400">
                              {err.reason}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </form>
      </Modal>
    </>
  );
}
