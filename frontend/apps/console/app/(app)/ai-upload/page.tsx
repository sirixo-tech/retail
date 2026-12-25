"use client";

import { useEffect, useState, useMemo } from "react";
import { Button, notify } from "@selfx/ui";
import Link from "next/link";
import {
  extractApiError,
  formatAiCreditsLabel,
  isUnlimitedAiCredits,
  readXsrfCookie,
  safeParseJson,
} from "@/lib/ai-helpers";
import {
  UploadCloud,
  FileText,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  Trash2,
  Plus,
  RefreshCw,
  Boxes,
  ScanText,
  PackagePlus,
  ShieldAlert,
  Barcode
} from "lucide-react";

interface ExtractedProduct {
  name: string;
  category: string;
  selling_price_rupees: number;
  mrp_rupees: number;
  unit: string;
  is_veg: boolean;
  description: string;
  sku?: string;
}

interface AiStatus {
  ready: boolean;
  provider?: string;
  credits_left?: number | null;
  unlimited?: boolean;
  message?: string;
}

export default function AiUploadPage() {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);

  // Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [catalogText, setCatalogText] = useState<string>("");
  const [extracting, setExtracting] = useState(false);

  // Review state
  const [items, setItems] = useState<ExtractedProduct[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [publishing, setPublishing] = useState(false);
  const [publishedCount, setPublishedCount] = useState(0);

  async function checkAiStatus() {
    setStatusLoading(true);
    try {
      const res = await fetch("/api/v1/ai/status", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const json = await safeParseJson<{ data?: AiStatus; error?: { message?: string }; message?: string }>(res);
      if (res.ok && json?.data) {
        const d = json.data;
        setAiStatus({
          ...d,
          ready: Boolean(d.ready),
          unlimited: isUnlimitedAiCredits(d.credits_left, d.unlimited),
        });
      } else {
        setAiStatus({
          ready: false,
          credits_left: null,
          message: extractApiError(json, res.status, "AI service is currently unavailable."),
        });
      }
    } catch {
      setAiStatus({ ready: false, credits_left: null, message: "Could not connect to AI service." });
    } finally {
      setStatusLoading(false);
    }
  }

  useEffect(() => {
    void checkAiStatus();
  }, []);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSelectedFile(file);
      if (file.type.includes("text") || file.name.endsWith(".csv")) {
        const reader = new FileReader();
        reader.onload = (event) => {
          setCatalogText((event.target?.result as string) || "");
        };
        reader.readAsText(file);
      }
    }
  }

  function loadSampleRetailCatalog() {
    setSelectedFile(null);
    setCatalogText(
      `Basmati Rice Royal Select (5 kg Bag) - ₹450 (MRP ₹520, HSN: 1006, GST: 5%, Category: Staples & Grains)
Cold-Pressed Mustard Oil (1 L Bottle) - ₹210 (MRP ₹240, HSN: 1514, GST: 5%, Category: Edible Oils)
Toor Dal Premium Desi (1 kg Pack) - ₹165 (MRP ₹185, HSN: 0713, GST: 0%, Category: Pulses & Lentils)
Alphonso Mango Jam (500 g Jar) - ₹180 (MRP ₹210, HSN: 2007, GST: 12%, Category: Packaged Goods)
Full Cream Dairy Milk Pouch (1 L) - ₹68 (MRP ₹70, HSN: 0401, GST: 0%, Category: Dairy & Fresh)
Organic Whole Wheat Atta (10 kg Bag) - ₹420 (MRP ₹480, HSN: 1101, GST: 5%, Category: Flour & Grains)`
    );
    notify.info("Sample retail product catalog loaded into prompt.");
  }

  async function handleExtract() {
    if (!selectedFile && !catalogText.trim()) {
      notify.error("Please drop an invoice/catalog file or paste product text.");
      return;
    }

    setExtracting(true);
    setStep(2);

    try {
      const formData = new FormData();
      if (selectedFile) {
        formData.append("file", selectedFile);
      }
      if (catalogText.trim()) {
        formData.append("text", catalogText.trim());
      }

      const xsrf = readXsrfCookie();
      const res = await fetch("/api/v1/ai/extract-products", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}) },
        body: formData,
      });

      const json = await safeParseJson<{
        data?: { items?: ExtractedProduct[]; credits_left?: number | null; unlimited?: boolean };
        error?: { message?: string };
        message?: string;
      }>(res);

      if (!res.ok) {
        throw new Error(extractApiError(json, res.status, "Failed to extract products with AI."));
      }

      const extracted: ExtractedProduct[] = Array.isArray(json?.data?.items) ? json.data.items : [];
      if (extracted.length === 0) {
        throw new Error("No products could be extracted. Please check document format.");
      }

      setItems(extracted);
      setStep(3);
      notify.success(`Extracted ${extracted.length} retail products with AI!`);
      void checkAiStatus();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "AI extraction failed.");
      setStep(1);
    } finally {
      setExtracting(false);
    }
  }

  function updateItem(index: number, field: keyof ExtractedProduct, val: any) {
    setItems((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: val };
      return copy;
    });
  }

  function removeItem(index: number) {
    setItems((prev) => prev.filter((_, i) => i !== index));
  }

  function addItem() {
    setItems((prev) => [
      ...prev,
      {
        name: "New Retail Product",
        category: "General Merchandise",
        selling_price_rupees: 100,
        mrp_rupees: 120,
        unit: "1 Unit",
        is_veg: true,
        description: "Certified retail product.",
      },
    ]);
  }

  async function handlePublish() {
    if (items.length === 0) {
      notify.error("No items to publish.");
      return;
    }

    setPublishing(true);
    try {
      const xsrf = readXsrfCookie();
      const res = await fetch("/api/v1/ai/publish-products", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}),
        },
        body: JSON.stringify({ items }),
      });

      const json = await safeParseJson<{
        data?: { published_count?: number; message?: string };
        error?: { message?: string };
        message?: string;
      }>(res);

      if (!res.ok) {
        throw new Error(extractApiError(json, res.status, "Failed to publish products."));
      }

      const count = json?.data?.published_count ?? items.length;
      setPublishedCount(count);
      setStep(4);
      notify.success(
        json?.data?.message ||
          `Published ${count} products to catalog — receive or set opening stock in Inventory.`,
      );
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to publish products.");
    } finally {
      setPublishing(false);
    }
  }

  const categoriesList = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      if (it.category) set.add(it.category);
    });
    return Array.from(set);
  }, [items]);

  const filteredItems = useMemo(() => {
    if (selectedCategory === "all") return items;
    return items.filter((it) => it.category === selectedCategory);
  }, [items, selectedCategory]);

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-16">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200/80 dark:border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-foreground tracking-tight">AI Product &amp; Catalog Upload</h1>
            <span className="text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-950/40 text-primary px-2.5 py-0.5 rounded-full border border-indigo-200/60 dark:border-indigo-900/40 flex items-center gap-1">
              <ScanText className="h-3 w-3" /> Intelligent Document OCR
            </span>
          </div>
          <p className="text-xs text-muted mt-1">
            Upload supplier invoices, wholesale distributor price sheets, or shelf photos. AI extracts product titles, barcodes, retail margins, and categories ready for immediate selling.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-muted bg-surface border border-slate-200/80 dark:border-slate-800 px-2.5 py-1 rounded-lg">
            Invoice PDF
          </span>
          <span className="text-[11px] font-medium text-muted bg-surface border border-slate-200/80 dark:border-slate-800 px-2.5 py-1 rounded-lg">
            Price Sheet
          </span>
          <span className="text-[11px] font-medium text-muted bg-surface border border-slate-200/80 dark:border-slate-800 px-2.5 py-1 rounded-lg">
            CSV / Excel
          </span>
        </div>
      </div>

      {/* Super Admin AI Gateway Guard Warning */}
      {!statusLoading && aiStatus && !aiStatus.ready && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 dark:border-amber-900/40 dark:bg-amber-950/20 p-5 shadow-xs flex items-start gap-3.5">
          <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-amber-800 dark:text-amber-300">
              AI Service Configuration Required
            </h3>
            <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
              {aiStatus.message ||
                "AI product upload requires an active API key configured by the Platform Super Admin in Super Admin AI Settings. Once enabled, invoice scanning and automated catalog ingestion will unlock immediately."}
            </p>
          </div>
        </div>
      )}

      {/* 4-Step Stepper with delicate styling */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div
          className={`p-3.5 rounded-xl border flex items-center gap-3 transition-all ${
            step === 1
              ? "border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/20 shadow-xs"
              : step > 1
              ? "border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300"
              : "border-slate-200/80 dark:border-slate-800 bg-surface text-muted"
          }`}
        >
          <div
            className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
              step === 1
                ? "bg-primary text-primary-foreground"
                : step > 1
                ? "bg-emerald-500 text-white"
                : "bg-slate-100 dark:bg-slate-800 text-muted"
            }`}
          >
            {step > 1 ? <CheckCircle2 className="h-4 w-4" /> : "1"}
          </div>
          <div>
            <div className="text-xs font-bold text-foreground">Upload</div>
            <div className="text-[10px] text-muted truncate">Invoice, price list, or photo</div>
          </div>
        </div>

        <div
          className={`p-3.5 rounded-xl border flex items-center gap-3 transition-all ${
            step === 2
              ? "border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/20 shadow-xs"
              : step > 2
              ? "border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300"
              : "border-slate-200/80 dark:border-slate-800 bg-surface text-muted"
          }`}
        >
          <div
            className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
              step === 2
                ? "bg-primary text-primary-foreground"
                : step > 2
                ? "bg-emerald-500 text-white"
                : "bg-slate-100 dark:bg-slate-800 text-muted"
            }`}
          >
            {step > 2 ? <CheckCircle2 className="h-4 w-4" /> : "2"}
          </div>
          <div>
            <div className="text-xs font-bold text-foreground">AI Extraction</div>
            <div className="text-[10px] text-muted truncate">OCR &amp; catalog structuring</div>
          </div>
        </div>

        <div
          className={`p-3.5 rounded-xl border flex items-center gap-3 transition-all ${
            step === 3
              ? "border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/20 shadow-xs"
              : step > 3
              ? "border-emerald-200 dark:border-emerald-900/40 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300"
              : "border-slate-200/80 dark:border-slate-800 bg-surface text-muted"
          }`}
        >
          <div
            className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
              step === 3
                ? "bg-primary text-primary-foreground"
                : step > 3
                ? "bg-emerald-500 text-white"
                : "bg-slate-100 dark:bg-slate-800 text-muted"
            }`}
          >
            {step > 3 ? <CheckCircle2 className="h-4 w-4" /> : "3"}
          </div>
          <div>
            <div className="text-xs font-bold text-foreground">Verify &amp; Review</div>
            <div className="text-[10px] text-muted truncate">Prices, margins &amp; HSN</div>
          </div>
        </div>

        <div
          className={`p-3.5 rounded-xl border flex items-center gap-3 transition-all ${
            step === 4
              ? "border-indigo-300 dark:border-indigo-700 bg-indigo-50/40 dark:bg-indigo-950/20 shadow-xs"
              : "border-slate-200/80 dark:border-slate-800 bg-surface text-muted"
          }`}
        >
          <div
            className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
              step === 4 ? "bg-primary text-primary-foreground" : "bg-slate-100 dark:bg-slate-800 text-muted"
            }`}
          >
            4
          </div>
          <div>
            <div className="text-xs font-bold text-foreground">Live in Store</div>
            <div className="text-[10px] text-muted truncate">Publish to POS &amp; Catalog</div>
          </div>
        </div>
      </div>

      {/* STEP 1: Upload */}
      {step === 1 && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)] space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <UploadCloud className="h-4 w-4 text-primary" /> Select or Drop Catalog Document
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Upload supplier invoice PDF, distributor price sheet, product packaging photo, or CSV
                </p>
              </div>
              <span className="text-[11px] font-medium text-muted tabular-nums">
                {formatAiCreditsLabel(aiStatus?.credits_left, aiStatus?.unlimited, {
                  loading: statusLoading,
                  loadingText: "Checking AI credits...",
                  suffix: "credits available this cycle",
                  unavailableText: "AI credits unavailable",
                })}
              </span>
            </div>

            {/* Dropzone with delicate border */}
            <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center bg-slate-50/50 dark:bg-slate-900/20 hover:border-indigo-400 hover:bg-indigo-50/20 transition-all relative">
              <input
                type="file"
                accept="image/*,application/pdf,text/csv,.csv"
                onChange={handleFileChange}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
              <div className="space-y-3 pointer-events-none">
                <div className="h-12 w-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-primary mx-auto flex items-center justify-center">
                  <UploadCloud className="h-6 w-6" />
                </div>
                <div>
                  <div className="text-sm font-bold text-foreground">
                    {selectedFile ? selectedFile.name : "Drop distributor invoice or product sheet here"}
                  </div>
                  <p className="text-xs text-muted mt-0.5">
                    {selectedFile
                      ? `${(selectedFile.size / 1024 / 1024).toFixed(2)} MB · Ready to parse`
                      : "or click to browse from your device"}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <span className="text-[10px] font-medium bg-surface border border-slate-200 dark:border-slate-800 px-2 py-0.5 rounded text-muted">
                    Invoice PDF
                  </span>
                  <span className="text-[10px] font-medium bg-surface border border-slate-200 dark:border-slate-800 px-2 py-0.5 rounded text-muted">
                    Distributor Sheet
                  </span>
                  <span className="text-[10px] font-medium bg-surface border border-slate-200 dark:border-slate-800 px-2 py-0.5 rounded text-muted">
                    Product Photo
                  </span>
                </div>
              </div>
            </div>

            {/* Direct Text Prompt / Sample Retail Products Option */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-foreground">
                  Or paste product list &amp; pricing lines directly:
                </label>
                <button
                  type="button"
                  onClick={loadSampleRetailCatalog}
                  className="text-xs text-primary hover:underline font-semibold"
                >
                  Load sample retail grocery / store inventory
                </button>
              </div>
              <textarea
                value={catalogText}
                onChange={(e) => setCatalogText(e.target.value)}
                placeholder="Example: Basmati Rice (5 kg) - ₹450 (MRP ₹520, Category: Staples), Mustard Oil (1 L) - ₹210..."
                rows={4}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-surface p-3 text-xs font-mono text-foreground outline-none focus:border-primary"
              />
            </div>

            {/* Extract Button */}
            <div className="pt-2">
              <Button
                type="button"
                onClick={handleExtract}
                disabled={extracting || (!statusLoading && Boolean(aiStatus && !aiStatus.ready)) || (!selectedFile && !catalogText.trim())}
                className="w-full sm:w-auto text-xs bg-primary text-primary-foreground hover:bg-primary/90 flex items-center justify-center gap-2 py-2.5 px-6 font-semibold shadow-xs"
              >
                <ScanText className="h-4 w-4" /> Extract Retail Products with AI &rarr;
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: AI Extracting Animated State */}
      {step === 2 && (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-surface p-12 text-center shadow-[0_1px_3px_rgba(15,23,42,0.03)] space-y-5">
          <div className="relative mx-auto h-20 w-20 flex items-center justify-center">
            <div className="absolute inset-0 rounded-full border-4 border-indigo-200 dark:border-indigo-900 animate-ping" />
            <div className="h-16 w-16 rounded-full bg-indigo-50 dark:bg-indigo-950/40 text-primary flex items-center justify-center font-bold">
              <RefreshCw className="h-8 w-8 animate-spin" />
            </div>
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-bold text-foreground">
              Intelligent Document OCR &amp; Catalog Extraction
            </h3>
            <p className="text-xs text-muted leading-relaxed">
              AI Vision is scanning product lines, matching HSN codes, inferring retail categories, and extracting cost and selling prices.
            </p>
          </div>
        </div>
      )}

      {/* STEP 3: Edit & Review Table */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-surface p-4 rounded-xl border border-slate-200/80 dark:border-slate-800">
            <div>
              <div className="text-xs font-bold text-foreground">
                {items.length} retail products ready for review
              </div>
              <p className="text-[11px] text-muted">
                Verify retail selling prices, MRP, categories, and units before publishing directly to store inventory.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-muted">Category:</span>
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-surface px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
                >
                  <option value="all">All categories ({items.length})</option>
                  {categoriesList.map((c) => (
                    <option key={c} value={c}>
                      {c} ({items.filter((i) => i.category === c).length})
                    </option>
                  ))}
                </select>
              </div>

              <Button size="sm" variant="secondary" onClick={addItem} className="text-xs border-slate-200 dark:border-slate-800">
                <Plus className="h-3.5 w-3.5 mr-1" /> Add product
              </Button>
            </div>
          </div>

          {/* Table */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-surface overflow-x-auto shadow-xs">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/30 font-bold text-foreground">
                  <th className="p-3">Product Name</th>
                  <th className="p-3">Category</th>
                  <th className="p-3">Selling Price (₹)</th>
                  <th className="p-3">MRP (₹)</th>
                  <th className="p-3">Unit</th>
                  <th className="p-3">Description</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredItems.map((item, idx) => {
                  const globalIdx = items.indexOf(item);
                  return (
                    <tr key={globalIdx} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/20 transition-colors">
                      <td className="p-2.5 min-w-[200px]">
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => updateItem(globalIdx, "name", e.target.value)}
                          className="w-full rounded border border-slate-200 dark:border-slate-800 bg-surface px-2 py-1 text-xs font-semibold outline-none focus:border-primary"
                        />
                      </td>
                      <td className="p-2.5 min-w-[140px]">
                        <input
                          type="text"
                          value={item.category}
                          onChange={(e) => updateItem(globalIdx, "category", e.target.value)}
                          className="w-full rounded border border-slate-200 dark:border-slate-800 bg-surface px-2 py-1 text-xs outline-none focus:border-primary"
                        />
                      </td>
                      <td className="p-2.5 min-w-[90px]">
                        <input
                          type="number"
                          value={item.selling_price_rupees}
                          onChange={(e) =>
                            updateItem(globalIdx, "selling_price_rupees", parseFloat(e.target.value) || 0)
                          }
                          className="w-full rounded border border-slate-200 dark:border-slate-800 bg-surface px-2 py-1 text-xs font-mono font-bold outline-none focus:border-primary"
                        />
                      </td>
                      <td className="p-2.5 min-w-[90px]">
                        <input
                          type="number"
                          value={item.mrp_rupees}
                          onChange={(e) =>
                            updateItem(globalIdx, "mrp_rupees", parseFloat(e.target.value) || 0)
                          }
                          className="w-full rounded border border-slate-200 dark:border-slate-800 bg-surface px-2 py-1 text-xs font-mono text-muted outline-none focus:border-primary"
                        />
                      </td>
                      <td className="p-2.5 min-w-[100px]">
                        <input
                          type="text"
                          value={item.unit}
                          onChange={(e) => updateItem(globalIdx, "unit", e.target.value)}
                          className="w-full rounded border border-slate-200 dark:border-slate-800 bg-surface px-2 py-1 text-xs outline-none focus:border-primary"
                        />
                      </td>
                      <td className="p-2.5 min-w-[220px]">
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) => updateItem(globalIdx, "description", e.target.value)}
                          className="w-full rounded border border-slate-200 dark:border-slate-800 bg-surface px-2 py-1 text-xs text-muted outline-none focus:border-primary"
                        />
                      </td>
                      <td className="p-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => removeItem(globalIdx)}
                          className="p-1 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Bottom Navigation */}
          <div className="flex items-center justify-between pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setStep(1)}
              className="text-xs border-slate-200 dark:border-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Re-upload / Back
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handlePublish}
              disabled={publishing || items.length === 0}
              className="text-xs bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-1.5 px-6 font-semibold shadow-xs"
            >
              {publishing ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1" /> Publishing to Store...
                </>
              ) : (
                <>
                  Publish to Store Inventory ({items.length} items) <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* STEP 4: Go Live Confirmed Screen */}
      {step === 4 && (
        <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/30 dark:bg-emerald-950/20 p-12 text-center shadow-[0_1px_3px_rgba(15,23,42,0.03)] space-y-5">
          <div className="h-16 w-16 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 mx-auto flex items-center justify-center font-bold">
            <CheckCircle2 className="h-10 w-10" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h3 className="text-lg font-bold text-foreground">
              Products Published to Catalog!
            </h3>
            <p className="text-xs text-muted leading-relaxed">
              Imported {publishedCount} items into your store catalog with barcodes and retail pricing. Products published to catalog — receive or set opening stock in Inventory before selling on POS or Online Store.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-3">
            <Link href="/products">
              <Button size="sm" className="text-xs bg-primary text-primary-foreground shadow-xs">
                View in All Products &rarr;
              </Button>
            </Link>
            <Link href="/products/opening">
              <Button size="sm" variant="secondary" className="text-xs border-slate-200 dark:border-slate-800">
                <PackagePlus className="h-3.5 w-3.5 mr-1" /> Set Opening Stock
              </Button>
            </Link>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setStep(1);
                setItems([]);
                setSelectedFile(null);
                setCatalogText("");
              }}
              className="text-xs border-slate-200 dark:border-slate-800"
            >
              Upload another invoice / sheet
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
