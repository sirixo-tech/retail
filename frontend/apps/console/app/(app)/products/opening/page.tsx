"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, PageHeader, notify } from "@selfx/ui";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import {
  AlertCircle,
  ArrowLeft,
  Boxes,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Info,
  RotateCcw,
  ShieldAlert,
  Upload,
  Warehouse,
} from "lucide-react";

type LocationOption = {
  id: string;
  name: string;
  code: string;
  location_role: string | null;
  warehouse_type?: string | null;
  is_default?: boolean;
};

type ImportRowPreview = {
  id: string;
  row_number: number;
  product_code: string | null;
  variant_code: string | null;
  qty: number;
  unit_cost_paise: number | null;
  batch_number: string | null;
  expiry_date: string | null;
  bin_code: string | null;
  status: string;
  error_code: string | null;
  error_message: string | null;
};

type PreviewResult = {
  import_id: string;
  status: string;
  store_id: string;
  store_name: string;
  import_type: "single" | "variant";
  policy: "all_or_nothing" | "skip_invalid";
  filename: string;
  total_rows: number;
  valid_rows: number;
  failed_rows: number;
  total_qty: number;
  total_value_paise: number;
  can_commit: boolean;
  rows: ImportRowPreview[];
};

type ImportHistoryRow = {
  id: string;
  store_id: string;
  store_name: string | null;
  store_code: string | null;
  import_type: string;
  policy: string;
  filename: string;
  status: string;
  total_rows: number;
  valid_rows: number;
  imported_rows: number;
  failed_rows: number;
  total_qty: string | number;
  actor_name: string | null;
  committed_at: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
  created_at: string;
};

function getXsrfToken(): string {
  if (typeof document === "undefined") return "";
  const row = document.cookie.split("; ").find((r) => r.startsWith("XSRF-TOKEN="));
  return decodeURIComponent(row?.slice("XSRF-TOKEN=".length) ?? "");
}

function formatRoleLabel(loc: LocationOption): string {
  if (loc.warehouse_type === "in_store_hub") return "In-store hub";
  if (loc.location_role === "warehouse" || loc.warehouse_type === "warehouse") return "Warehouse";
  return loc.is_default ? "Default Store" : "Store Branch";
}

export default function OpeningStockImportPage() {
  const [tab, setTab] = useState<"single" | "variant">("single");
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [history, setHistory] = useState<ImportHistoryRow[]>([]);
  const [batchEnabled, setBatchEnabled] = useState(false);
  const [loading, setLoading] = useState(true);

  const [storeId, setStoreId] = useState("");
  const [policy, setPolicy] = useState<"all_or_nothing" | "skip_invalid">("all_or_nothing");
  const [isOwner, setIsOwner] = useState(false);
  const [allowOverride, setAllowOverride] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);

  const [reverseTarget, setReverseTarget] = useState<ImportHistoryRow | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reversing, setReversing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const [res, meRes] = await Promise.all([
        fetch("/api/v1/opening-stock/imports", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/auth/staff/me", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);
      if (meRes && meRes.ok) {
        const meJson = (await meRes.json().catch(() => null)) as {
          data?: { role?: string };
        } | null;
        setIsOwner(String(meJson?.data?.role ?? "").toLowerCase() === "owner");
      }
      if (res.ok) {
        const json = await res.json();
        const locs: LocationOption[] = json.data?.locations ?? [];
        setLocations(locs);
        setHistory(json.data?.imports ?? []);
        setBatchEnabled(Boolean(json.data?.batch_tracking_enabled));
        if (locs.length > 0) {
          setStoreId((prev) => prev || locs[0].id);
        }
      }
    } catch {
      notify.error("Could not load Opening Stock workspace.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  function handleReset() {
    setSelectedFile(null);
    setPreview(null);
    setPolicy("all_or_nothing");
    setAllowOverride(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handlePickFile(file: File | null) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      notify.error("File exceeds the 20 MB maximum upload size.");
      return;
    }
    setSelectedFile(file);
    setPreview(null);
  }

  async function handlePreview() {
    if (!storeId) {
      notify.error("Select a target warehouse or store location first.");
      return;
    }
    if (!selectedFile) {
      notify.error("Upload an .xlsx or .csv spreadsheet first.");
      return;
    }

    setPreviewing(true);
    try {
      const fd = new FormData();
      fd.append("store_id", storeId);
      fd.append("import_type", tab);
      fd.append("policy", policy);
      if (isOwner && allowOverride) {
        fd.append("allow_override_existing", "1");
      }
      fd.append("file", selectedFile);

      const res = await fetch("/api/v1/opening-stock/imports/preview", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
        },
        body: fd,
      });

      const json = await res.json();
      if (!res.ok) {
        notify.error(json?.error?.message ?? "Failed to validate spreadsheet.");
        return;
      }

      const data: PreviewResult = json.data;
      setPreview(data);
      if (data.failed_rows > 0) {
        notify.warning(
          `Dry-run complete: ${data.valid_rows} valid, ${data.failed_rows} invalid row(s). Review errors before committing.`,
        );
      } else {
        notify.success(`All ${data.valid_rows} row(s) validated cleanly. Ready to import.`);
      }
    } catch {
      notify.error("Network error while validating opening stock spreadsheet.");
    } finally {
      setPreviewing(false);
    }
  }

  async function handleCommit() {
    if (!preview) return;
    setCommitting(true);
    try {
      const res = await fetch(`/api/v1/opening-stock/imports/${preview.import_id}/commit`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
          "Idempotency-Key": `opening-commit-${preview.import_id}`,
        },
        body: JSON.stringify({ policy }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error(json?.error?.message ?? "Opening stock import failed.");
        return;
      }

      if (res.status === 202 || json?.data?.queued) {
        notify.info("Opening stock import queued — processing in the background");
      } else {
        notify.success(
          `Posted opening stock for ${json.data?.imported_rows ?? 0} item(s) (${json.data?.total_qty ?? 0} total units).`,
        );
      }
      handleReset();
      await loadWorkspace();
    } catch {
      notify.error("Network error while committing opening stock import.");
    } finally {
      setCommitting(false);
    }
  }

  async function handleReverse() {
    if (!reverseTarget) return;
    if (reverseReason.trim().length < 3) {
      notify.error("Enter a clear reversal reason (minimum 3 characters).");
      return;
    }
    setReversing(true);
    try {
      const res = await fetch(`/api/v1/opening-stock/imports/${reverseTarget.id}/reverse`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
          "Idempotency-Key": `opening-reverse-${reverseTarget.id}`,
        },
        body: JSON.stringify({ reason: reverseReason.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error(json?.error?.message ?? "Failed to reverse import.");
        return;
      }
      notify.success(`Reversed ${json.data?.reversed_rows ?? 0} row(s) with compensating ledger entries.`);
      setReverseTarget(null);
      setReverseReason("");
      await loadWorkspace();
    } catch {
      notify.error("Network error while reversing opening stock import.");
    } finally {
      setReversing(false);
    }
  }

  const completedImports = history.filter((h) => h.status === "completed").length;

  return (
    <div className="space-y-6 pb-10">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Link href="/products" className="inline-flex items-center gap-1.5 font-medium text-muted hover:text-ink transition-colors">
          <ArrowLeft size={14} />
          Products
        </Link>
        <span>/</span>
        <span className="font-medium text-ink">Opening Stock</span>
      </div>

      <PageHeader
        icon={<Boxes size={20} />}
        title="Opening Stock"
        description="Import initial opening stock quantities for existing products into a chosen warehouse or store via Excel."
        chips={[
          { label: `${locations.length} stock locations`, tone: "neutral" },
          { label: `${completedImports} completed imports`, tone: "success" },
          ...(batchEnabled ? [{ label: "Batch & Expiry columns enabled", tone: "info" as const }] : []),
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey="opening-stock" />
            <Link
              href="/products"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink shadow-2xs hover:bg-surface-muted transition-colors"
            >
              <ArrowLeft size={14} />
              Back to Products
            </Link>
            <a
              href={`/api/v1/opening-stock/imports/example?type=${tab}&format=xlsx`}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink shadow-2xs hover:bg-surface-muted transition-colors"
            >
              <Download size={14} />
              Download example (.xlsx)
            </a>
          </div>
        }
      />

      {/* Info Banner */}
      <div className="flex items-start gap-3 rounded-2xl border border-accent/25 bg-accent-soft/50 p-4 text-[13px] text-ink">
        <Info size={18} className="mt-0.5 shrink-0 text-accent" />
        <div className="space-y-1">
          <p className="font-semibold">Codes must match products already in the system</p>
          <p className="text-muted text-[12.5px]">
            Opening stock for brand-new items can be entered directly on the Add Product page. Use this Excel importer
            to load initial balances in bulk into any warehouse or in-store hub. Every row writes an immutable{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11.5px]">opening</code> stock-ledger entry
            and can be reversed with compensating entries if needed.
          </p>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="inline-flex rounded-xl border border-line bg-surface-muted p-1">
        <button
          type="button"
          onClick={() => {
            setTab("single");
            setPreview(null);
          }}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition-all cursor-pointer ${
            tab === "single"
              ? "bg-surface text-accent shadow-2xs"
              : "text-muted hover:text-ink"
          }`}
        >
          Single Products
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("variant");
            setPreview(null);
          }}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition-all cursor-pointer ${
            tab === "variant"
              ? "bg-surface text-accent shadow-2xs"
              : "text-muted hover:text-ink"
          }`}
        >
          Variant Products
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Warehouse Selector + Upload Zone + Actions */}
        <section className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs lg:col-span-7">
          <div>
            <label htmlFor="opening-warehouse" className="block text-xs font-semibold text-ink">
              Target Warehouse / Location <span className="text-danger">*</span>
            </label>
            <div className="relative mt-1.5">
              <Warehouse size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <select
                id="opening-warehouse"
                value={storeId}
                onChange={(e) => {
                  setStoreId(e.target.value);
                  setPreview(null);
                }}
                disabled={loading}
                className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
              >
                <option value="">Select warehouse or store...</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.code}) — {formatRoleLabel(loc)}
                  </option>
                ))}
              </select>
            </div>
            <p className="mt-1.5 text-[12px] text-muted">Stock will be added to this warehouse.</p>
          </div>

          {/* Validation policy controls */}
          <div className={isOwner ? "grid gap-3 sm:grid-cols-2" : "grid gap-3"}>
            <div className="rounded-xl border border-line bg-surface-muted/40 p-3">
              <label className="block text-[11.5px] font-semibold uppercase tracking-wide text-muted">
                Error Policy
              </label>
              <select
                value={policy}
                onChange={(e) => setPolicy(e.target.value as "all_or_nothing" | "skip_invalid")}
                className="mt-1.5 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                <option value="all_or_nothing">All-or-nothing (strict — recommended)</option>
                <option value="skip_invalid">Skip invalid rows &amp; download error sheet</option>
              </select>
            </div>
            {isOwner ? (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-muted/40 p-3">
                <input
                  type="checkbox"
                  checked={allowOverride}
                  onChange={(e) => {
                    setAllowOverride(e.target.checked);
                    setPreview(null);
                  }}
                  className="mt-0.5 size-4 rounded border-line accent-accent"
                />
                <div>
                  <p className="text-xs font-semibold text-ink">Allow Owner override</p>
                  <p className="text-[11.5px] text-muted">
                    Permit adding opening stock to SKUs that already have opening entries at this warehouse.
                  </p>
                </div>
              </label>
            ) : null}
          </div>

          {/* Drag & Drop Upload Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files?.[0] ?? null;
              handlePickFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
              dragActive
                ? "border-accent bg-accent-soft/40"
                : selectedFile
                  ? "border-success/50 bg-success-soft/30"
                  : "border-line bg-surface-muted/30 hover:border-accent/60"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => handlePickFile(e.target.files?.[0] ?? null)}
            />
            <div className="flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              {selectedFile ? <FileSpreadsheet size={22} /> : <Upload size={22} />}
            </div>
            {selectedFile ? (
              <>
                <p className="mt-3 text-sm font-semibold text-ink">{selectedFile.name}</p>
                <p className="mt-1 text-xs text-muted">
                  {(selectedFile.size / 1024).toFixed(1)} KB · Click or drag another file to replace
                </p>
              </>
            ) : (
              <>
                <p className="mt-3 text-sm font-semibold text-ink">
                  Drag &amp; drop your Excel or CSV spreadsheet here, or click to browse
                </p>
                <p className="mt-1 text-xs text-muted">
                  Supports <span className="font-mono">.xlsx / .csv</span> · Max 20 MB · Up to 10,000 rows
                </p>
              </>
            )}
          </div>

          {/* Primary Action Bar */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Button
              type="button"
              variant="secondary"
              disabled={!selectedFile || !storeId || previewing}
              onClick={() => void handlePreview()}
            >
              {previewing ? "Validating..." : "Preview & Validate"}
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={
                !preview ||
                committing ||
                preview.valid_rows === 0 ||
                (policy === "all_or_nothing" && preview.failed_rows > 0)
              }
              onClick={() => void handleCommit()}
            >
              {committing ? "Importing..." : "Import now"}
            </Button>
            <Button type="button" variant="secondary" onClick={handleReset}>
              <RotateCcw size={14} />
              Reset
            </Button>
          </div>
        </section>

        {/* Right: Expected File Format Card */}
        <section className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink">Expected file format</h2>
              <p className="mt-0.5 text-xs text-muted">
                {tab === "single"
                  ? "Standard SKU rows for single products"
                  : "Variant SKU rows for size/color matrix items"}
              </p>
            </div>
            <span className="rounded-lg border border-line bg-surface-muted px-2.5 py-1 text-[11px] font-semibold text-muted">
              Required marked *
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface-muted/70 text-[11px] font-semibold uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">{tab === "single" ? "product_code*" : "variant_code*"}</th>
                  <th className="px-3 py-2">qty*</th>
                  <th className="px-3 py-2">unit_cost</th>
                  {batchEnabled ? <th className="px-3 py-2">batch_number</th> : null}
                  {batchEnabled ? <th className="px-3 py-2">expiry_date</th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-line font-mono text-[11.5px] text-ink">
                <tr>
                  <td className="px-3 py-2">{tab === "single" ? "SKU-1001" : "TEE-BLK-M"}</td>
                  <td className="px-3 py-2">25</td>
                  <td className="px-3 py-2">140.00</td>
                  {batchEnabled ? <td className="px-3 py-2">B-2026-01</td> : null}
                  {batchEnabled ? <td className="px-3 py-2">2027-06-30</td> : null}
                </tr>
                <tr>
                  <td className="px-3 py-2">{tab === "single" ? "SKU-1002" : "TEE-BLK-L"}</td>
                  <td className="px-3 py-2">40</td>
                  <td className="px-3 py-2">145.50</td>
                  {batchEnabled ? <td className="px-3 py-2">B-2026-02</td> : null}
                  {batchEnabled ? <td className="px-3 py-2">2027-09-15</td> : null}
                </tr>
              </tbody>
            </table>
          </div>

          <ul className="space-y-1.5 text-xs text-muted">
            <li className="flex items-start gap-2">
              <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />
              <span>Duplicate product codes inside the same sheet are automatically flagged and rejected.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />
              <span>Products that already have opening stock in the chosen warehouse are protected against double-import.</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />
              <span>Optional columns supported: <code className="font-mono">unit_cost</code>, <code className="font-mono">batch_number</code>, <code className="font-mono">expiry_date</code> (YYYY-MM-DD), <code className="font-mono">bin_code</code>.</span>
            </li>
          </ul>
        </section>
      </div>

      {/* Dry-Run Preview Results */}
      {preview ? (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-5">
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Dry-run Validation Preview — {preview.filename}
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Target: <span className="font-semibold text-ink">{preview.store_name}</span> · Total rows:{" "}
                {preview.total_rows} · Valid:{" "}
                <span className="font-semibold text-success">{preview.valid_rows}</span> · Invalid:{" "}
                <span className="font-semibold text-danger">{preview.failed_rows}</span> · Total qty:{" "}
                <span className="font-semibold text-ink">{preview.total_qty}</span>
              </p>
            </div>
            {preview.failed_rows > 0 ? (
              <a
                href={`/api/v1/opening-stock/imports/${preview.import_id}/errors.xlsx`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-soft/40 px-3.5 text-xs font-semibold text-danger hover:bg-danger-soft transition-colors"
              >
                <Download size={14} />
                Download Error Report (.xlsx)
              </a>
            ) : null}
          </div>

          <div className="max-h-96 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 border-b border-line bg-surface-muted text-[11px] font-semibold uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2.5">Row</th>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Qty</th>
                  <th className="px-4 py-2.5">Batch / Expiry</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {preview.rows.map((r) => (
                  <tr key={r.id} className={r.status === "invalid" ? "bg-danger-soft/20" : ""}>
                    <td className="px-4 py-2.5 font-mono text-muted">#{r.row_number}</td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-ink">
                      {r.product_code || r.variant_code || "—"}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-ink">{r.qty}</td>
                    <td className="px-4 py-2.5 text-muted">
                      {r.batch_number ? `${r.batch_number}${r.expiry_date ? ` (${r.expiry_date})` : ""}` : "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      {r.status === "valid" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success">
                          <CheckCircle2 size={12} /> Valid
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger">
                          <AlertCircle size={12} /> Invalid
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-muted">{r.error_message || "Ready to post"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Import History */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex items-center justify-between border-b border-line p-5">
          <div className="flex items-center gap-2.5">
            <History size={18} className="text-accent" />
            <div>
              <h2 className="text-sm font-semibold text-ink">Import History &amp; Ledger Reversals</h2>
              <p className="text-xs text-muted">Audit trail of Excel opening stock batches posted to warehouses.</p>
            </div>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted">
            No Excel opening stock imports recorded yet. Upload a sheet above to begin.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface-muted/60 text-[11px] font-semibold uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3">File &amp; Type</th>
                  <th className="px-4 py-3">Warehouse</th>
                  <th className="px-4 py-3">Rows</th>
                  <th className="px-4 py-3">Total Qty</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Uploaded By</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {history.map((h) => (
                  <tr key={h.id} className="hover:bg-surface-muted/30">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-ink">{h.filename}</p>
                      <p className="text-[11px] text-muted capitalize">{h.import_type} · {h.policy.replace("_", " ")}</p>
                    </td>
                    <td className="px-4 py-3 text-ink">{h.store_name || "—"}</td>
                    <td className="px-4 py-3 font-mono text-ink">
                      {h.imported_rows}/{h.total_rows}
                      {h.failed_rows > 0 ? <span className="ml-1 text-danger">({h.failed_rows} err)</span> : null}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-ink">{Number(h.total_qty).toFixed(2)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                          h.status === "completed"
                            ? "bg-success-soft text-success"
                            : h.status === "reversed"
                              ? "bg-warning-soft text-warning"
                              : h.status === "queued" || h.status === "processing"
                                ? "bg-info-soft text-info"
                                : "bg-surface-muted text-muted"
                        }`}
                      >
                        {h.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted">
                      <p className="text-ink">{h.actor_name || "System"}</p>
                      <p className="text-[11px]">{new Date(h.created_at).toLocaleString()}</p>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {h.failed_rows > 0 ? (
                          <a
                            href={`/api/v1/opening-stock/imports/${h.id}/errors.xlsx`}
                            className="rounded-lg border border-line px-2.5 py-1 text-[11px] font-semibold text-muted hover:text-ink"
                          >
                            Errors
                          </a>
                        ) : null}
                        {h.status === "completed" ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReverseTarget(h);
                              setReverseReason("");
                            }}
                            className="rounded-lg border border-danger/30 bg-danger-soft/30 px-2.5 py-1 text-[11px] font-semibold text-danger hover:bg-danger-soft cursor-pointer"
                          >
                            Reverse
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Compensating Reversal Modal */}
      {reverseTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-danger-soft text-danger">
                <ShieldAlert size={20} />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-ink">Reverse Opening Stock Import</h3>
                <p className="mt-1 text-xs text-muted">
                  This posts compensating negative <code className="font-mono">opening_reversal</code> ledger entries for
                  all {reverseTarget.imported_rows} row(s) in <strong>{reverseTarget.filename}</strong>. Existing ledger
                  entries remain immutable.
                </p>
              </div>
            </div>
            <div className="mt-4">
              <label className="block text-xs font-semibold text-ink">
                Reversal Reason <span className="text-danger">*</span>
              </label>
              <textarea
                rows={3}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="e.g., Uploaded wrong warehouse sheet"
                className="mt-1.5 w-full rounded-xl border border-line bg-surface p-2.5 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReverseTarget(null)}>
                Cancel
              </Button>
              <Button type="button" variant="danger" disabled={reversing} onClick={() => void handleReverse()}>
                {reversing ? "Reversing..." : "Confirm Reversal"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
