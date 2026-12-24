"use client";

import { formatInr } from "@selfx/types";
import { notify } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  Barcode,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Filter,
  Loader2,
  Minus,
  Package,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  Sliders,
  Sparkles,
  Tag,
  Trash2,
  Usb,
  Wand2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  GS1_INTERNAL_PREFIXES,
  LABEL_PRESETS,
  LABEL_SETTINGS_STORAGE_KEY,
  detectSymbology,
  isLegacyGs1India890,
  isValidEan13,
  renderCode128Svg,
  type BarcodeSymbology,
  type LabelSizePreset,
} from "../../../lib/barcode-utils";

type CatalogItem = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  hasExplicitBarcode: boolean;
  mrp_paise: number;
  selling_price_paise: number;
  unit: string;
  category: string;
  enable_batch_tracking?: boolean;
  plu_code?: string | null;
  sold_by?: string | null;
  shelf_life_value?: number | null;
  shelf_life_unit?: string | null;
};

type ScaleFormat = "essae" | "tvs" | "cas" | "mettler" | "csv";

const SCALE_BRAND_PRESETS: Array<{
  id: ScaleFormat;
  name: string;
  subtitle: string;
  ext: string;
}> = [
  { id: "essae", name: "Essae", subtitle: "DS-852 / SI-810 / Teraoka PLU format", ext: "csv" },
  { id: "tvs", name: "TVS Electronics", subtitle: "WS-15 / WS-30 Indian retail scale table", ext: "csv" },
  { id: "cas", name: "CAS", subtitle: "CL5200 / CL5000J barcode scale import", ext: "csv" },
  { id: "mettler", name: "Mettler-Toledo", subtitle: "bPlus / FreshWay PLU master export", ext: "csv" },
  { id: "csv", name: "Generic CSV", subtitle: "Universal UTF-8 PLU, name, rate/kg & shelf-life", ext: "csv" },
];

type QueuedLabelItem = CatalogItem & {
  copies: number;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
};

type Legacy890AuditRow = {
  store_item_id: string;
  store_id: string;
  name: string;
  current_code: string;
  suggested_replacement: string;
  warning: string;
};

type PairedPrinter = {
  id: string;
  name: string;
  driver?: string;
  transport?: string;
  status?: string;
  is_active?: boolean;
};

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("XSRF-TOKEN="));
  return match ? decodeURIComponent(match.slice("XSRF-TOKEN=".length)) : "";
}

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatShortDate(iso: string): string {
  if (!iso) return "";
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}`;
}

export default function BarcodesAndLabelsStudioPage() {
  const [storeId, setStoreId] = useState<string>("");
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [selectedItems, setSelectedItems] = useState<QueuedLabelItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("__all__");
  const [loading, setLoading] = useState(true);

  // Label Configuration (synced with selfx-label-settings-v1)
  const [labelSize, setLabelSize] = useState<LabelSizePreset>("50x25");
  const [storeName, setStoreName] = useState("");
  const [showStoreName, setShowStoreName] = useState(true);
  const [showMrp, setShowMrp] = useState(true);
  const [showDiscount, setShowDiscount] = useState(true);
  const [showPackedDate, setShowPackedDate] = useState(false);
  const [packedDate, setPackedDate] = useState<string>(() => todayIsoDate());
  const [showBatchExpiry, setShowBatchExpiry] = useState(false);
  const [defaultBatchNumber, setDefaultBatchNumber] = useState("");
  const [defaultMfgDate, setDefaultMfgDate] = useState("");
  const [defaultExpiryDate, setDefaultExpiryDate] = useState("");
  const [showFssai, setShowFssai] = useState(false);
  const [fssaiNo, setFssaiNo] = useState("");
  const [defaultCopies, setDefaultCopies] = useState(1);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  // Server-side GS1 Barcode Generator settings
  const [symbology, setSymbology] = useState<BarcodeSymbology>("EAN13");
  const [gs1Prefix, setGs1Prefix] = useState<string>("");
  const [generatingItemId, setGeneratingItemId] = useState<string | null>(null);
  const [bulkGenerating, setBulkGenerating] = useState(false);

  // Collapsible Legacy 890 Audit panel
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditRows, setAuditRows] = useState<Legacy890AuditRow[]>([]);
  const [fixingAuditId, setFixingAuditId] = useState<string | null>(null);
  const [fixingAllAudit, setFixingAllAudit] = useState(false);

  // Print modes: Browser Print, Direct WebUSB, Paired Thermal Print Agent
  const [printers, setPrinters] = useState<PairedPrinter[]>([]);
  const [selectedPrinterId, setSelectedPrinterId] = useState<string>("");
  const [agentQueueing, setAgentQueueing] = useState(false);
  const [directPrinting, setDirectPrinting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [studioTab, setStudioTab] = useState<"labels" | "scale_plu">("labels");
  const [scaleFormat, setScaleFormat] = useState<ScaleFormat>("essae");
  const [downloadingPlu, setDownloadingPlu] = useState(false);
  const [pluSearch, setPluSearch] = useState("");

  // Hydrate saved preferences from localStorage
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(LABEL_SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          labelSize?: LabelSizePreset;
          showStoreName?: boolean;
          showPrice?: boolean;
          showDiscount?: boolean;
          showPackedDate?: boolean;
          showBatchExpiry?: boolean;
          showFssai?: boolean;
          copies?: number;
        };
        if (parsed.labelSize && ["50x25", "38x25", "100x50", "a4_24"].includes(parsed.labelSize)) {
          setLabelSize(parsed.labelSize);
        }
        if (typeof parsed.showStoreName === "boolean") setShowStoreName(parsed.showStoreName);
        if (typeof parsed.showPrice === "boolean") setShowMrp(parsed.showPrice);
        if (typeof parsed.showDiscount === "boolean") setShowDiscount(parsed.showDiscount);
        if (typeof parsed.showPackedDate === "boolean") setShowPackedDate(parsed.showPackedDate);
        if (typeof parsed.showBatchExpiry === "boolean") setShowBatchExpiry(parsed.showBatchExpiry);
        if (typeof parsed.showFssai === "boolean") setShowFssai(parsed.showFssai);
        if (typeof parsed.copies === "number" && parsed.copies >= 1) {
          setDefaultCopies(Math.min(99, Math.max(1, Math.round(parsed.copies))));
        }
      }
    } catch {
      // ignore localStorage read errors
    }
    setSettingsLoaded(true);
  }, []);

  // Persist preferences to localStorage
  useEffect(() => {
    if (!settingsLoaded) return;
    try {
      const prevRaw = window.localStorage.getItem(LABEL_SETTINGS_STORAGE_KEY);
      const prev = prevRaw ? (JSON.parse(prevRaw) as Record<string, unknown>) : {};
      window.localStorage.setItem(
        LABEL_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          ...prev,
          labelSize,
          showStoreName,
          showPrice: showMrp,
          showDiscount,
          showPackedDate,
          showBatchExpiry,
          showFssai,
          copies: defaultCopies,
        }),
      );
    } catch {
      // ignore localStorage write errors
    }
  }, [settingsLoaded, labelSize, showStoreName, showMrp, showDiscount, showPackedDate, showBatchExpiry, showFssai, defaultCopies]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      let resolvedStoreId = "";
      let resolvedStoreName = "";

      try {
        const meRes = await fetch("/api/v1/auth/staff/me", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (meRes.ok) {
          const meJson = (await meRes.json()) as {
            data?: {
              store?: { id: string; name?: string };
              tenant?: { name?: string };
            };
          };
          resolvedStoreId = meJson.data?.store?.id || "";
          resolvedStoreName = meJson.data?.store?.name || meJson.data?.tenant?.name || "";
          if (resolvedStoreId) setStoreId(resolvedStoreId);
          if (resolvedStoreName) {
            setStoreName((prev) => prev || resolvedStoreName);
          }
        }
      } catch {
        // continue
      }

      let loadedItems: CatalogItem[] = [];

      if (resolvedStoreId) {
        const [itemsRes, receiptRes, printersRes] = await Promise.all([
          fetch(`/api/v1/stores/${resolvedStoreId}/items`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
          fetch(`/api/v1/stores/${resolvedStoreId}/receipt`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
          fetch(`/api/v1/printers?store_id=${encodeURIComponent(resolvedStoreId)}`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
        ]);

        if (receiptRes?.ok) {
          const rBody = (await receiptRes.json().catch(() => null)) as {
            data?: {
              fssai_number?: string;
              printer_settings?: { headerFssai?: string };
              tenant_settings?: { fssai?: string };
            };
          } | null;
          const foundFssai =
            rBody?.data?.printer_settings?.headerFssai ||
            rBody?.data?.tenant_settings?.fssai ||
            rBody?.data?.fssai_number ||
            "";
          if (foundFssai) {
            setFssaiNo((prev) => prev || String(foundFssai));
          }
        }

        if (printersRes?.ok) {
          const pBody = (await printersRes.json().catch(() => null)) as {
            data?: PairedPrinter[];
          } | null;
          const list = Array.isArray(pBody?.data) ? pBody.data.filter((p) => p.is_active !== false) : [];
          setPrinters(list);
          const preferred =
            list.find((p) => ["tspl", "zpl"].includes(String(p.driver ?? "").toLowerCase())) ||
            list[0];
          if (preferred) setSelectedPrinterId(preferred.id);
        }

        if (itemsRes?.ok) {
          const body = (await itemsRes.json().catch(() => null)) as {
            data?: Array<{
              id: string;
              name?: string;
              sku?: string;
              barcode?: string | null;
              selling_price_paise?: number | null;
              mrp_paise?: number | null;
              unit?: string | null;
              unit_short?: string | null;
              category?: string | null;
              enable_batch_tracking?: boolean;
              plu_code?: string | null;
              sold_by?: string | null;
              shelf_life_value?: number | null;
              shelf_life_unit?: string | null;
              details?: Record<string, unknown> | null;
            }>;
          } | null;
          const raw = Array.isArray(body?.data) ? body.data : [];
          loadedItems = raw.map((it) => {
            const rawBarcode = (it.barcode ?? "").trim();
            const rawSku = String(it.sku || `SKU-${it.id.slice(0, 6)}`);
            const sell = Number(it.selling_price_paise ?? 0);
            const mrp = Number(it.mrp_paise ?? 0);
            const det = (it.details ?? {}) as Record<string, unknown>;
            return {
              id: String(it.id),
              name: String(it.name || "Product"),
              sku: rawSku,
              barcode: rawBarcode || rawSku,
              hasExplicitBarcode: rawBarcode.length > 0,
              mrp_paise: mrp > 0 ? mrp : sell,
              selling_price_paise: sell,
              unit: String(it.unit_short || it.unit || "1 Pc"),
              category: String(it.category || "Uncategorized"),
              enable_batch_tracking: Boolean(it.enable_batch_tracking),
              plu_code: it.plu_code ? String(it.plu_code) : det.plu ? String(det.plu) : null,
              sold_by: it.sold_by ?? (typeof det.sold_by === "string" ? det.sold_by : null),
              shelf_life_value: it.shelf_life_value ?? null,
              shelf_life_unit: it.shelf_life_unit ?? null,
            };
          });
        }
      }

      if (loadedItems.length === 0) {
        try {
          const catRes = await fetch("/api/v1/catalog/products", {
            credentials: "include",
            headers: { Accept: "application/json" },
          });
          if (catRes.ok) {
            const body = (await catRes.json().catch(() => null)) as {
              data?: Array<{
                id: string;
                name?: string;
                sku?: string;
                barcode?: string | null;
                selling_price_paise?: number | null;
                mrp_paise?: number | null;
                category?: string | null;
              }>;
            } | null;
            const raw = Array.isArray(body?.data) ? body.data : [];
            loadedItems = raw.map((it) => {
              const rawBarcode = (it.barcode ?? "").trim();
              const rawSku = String(it.sku || `SKU-${it.id.slice(0, 6)}`);
              const sell = Number(it.selling_price_paise ?? 0);
              const mrp = Number(it.mrp_paise ?? 0);
              return {
                id: String(it.id),
                name: String(it.name || "Catalog Product"),
                sku: rawSku,
                barcode: rawBarcode || rawSku,
                hasExplicitBarcode: rawBarcode.length > 0,
                mrp_paise: mrp > 0 ? mrp : sell,
                selling_price_paise: sell,
                unit: "1 Pc",
                category: String(it.category || "Uncategorized"),
              };
            });
          }
        } catch {
          // ignore
        }
      }

      setItems(loadedItems);
      setSelectedItems((prev) =>
        prev.length > 0
          ? prev
          : loadedItems.slice(0, 4).map((it) => ({
              ...it,
              copies: 1,
              batchNumber: "",
              mfgDate: "",
              expiryDate: "",
            })),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  // Categories with counts
  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) {
      map.set(it.category, (map.get(it.category) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (categoryFilter !== "__all__" && it.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.sku.toLowerCase().includes(q) ||
        it.barcode.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, categoryFilter]);

  const totalLabels = useMemo(
    () => selectedItems.reduce((sum, it) => sum + it.copies, 0),
    [selectedItems],
  );

  // Queue helpers
  function addItemToQueue(item: CatalogItem) {
    setSelectedItems((prev) => {
      const idx = prev.findIndex((p) => p.id === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx]!, copies: Math.min(99, next[idx]!.copies + 1) };
        return next;
      }
      return [
        ...prev,
        {
          ...item,
          copies: defaultCopies,
          batchNumber: defaultBatchNumber,
          mfgDate: defaultMfgDate,
          expiryDate: defaultExpiryDate,
        },
      ];
    });
  }

  function addManyToQueue(list: CatalogItem[], label: string) {
    if (list.length === 0) return;
    setSelectedItems((prev) => {
      const existing = new Set(prev.map((p) => p.id));
      const toAdd: QueuedLabelItem[] = [];
      for (const it of list) {
        if (!existing.has(it.id)) {
          toAdd.push({
            ...it,
            copies: defaultCopies,
            batchNumber: defaultBatchNumber,
            mfgDate: defaultMfgDate,
            expiryDate: defaultExpiryDate,
          });
        }
      }
      if (toAdd.length === 0) {
        notify.info(`All items in ${label} are already in the print queue.`);
        return prev;
      }
      notify.success(`Added ${toAdd.length} item${toAdd.length === 1 ? "" : "s"} from ${label} to print queue.`);
      return [...prev, ...toAdd];
    });
  }

  function updateItemCopies(id: string, copies: number) {
    const clamped = Math.min(99, Math.max(1, Math.round(Number.isFinite(copies) ? copies : 1)));
    setSelectedItems((prev) => prev.map((it) => (it.id === id ? { ...it, copies: clamped } : it)));
  }

  function updateItemMeta(id: string, patch: Partial<Pick<QueuedLabelItem, "batchNumber" | "mfgDate" | "expiryDate">>) {
    setSelectedItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  function applyGlobalCopiesToQueue() {
    const clamped = Math.min(99, Math.max(1, Math.round(defaultCopies)));
    setSelectedItems((prev) => prev.map((it) => ({ ...it, copies: clamped })));
    notify.success(`Set all ${selectedItems.length} queued items to ${clamped} ${clamped === 1 ? "copy" : "copies"}.`);
  }

  function removeItemFromQueue(id: string) {
    setSelectedItems((prev) => prev.filter((it) => it.id !== id));
  }

  // Server-side collision-checked barcode generator + assigner (Single Item)
  async function generateAndAssignSingle(itemId: string) {
    const target = selectedItems.find((it) => it.id === itemId) || items.find((it) => it.id === itemId);
    if (!target) return;
    setGeneratingItemId(itemId);
    try {
      const genRes = await fetch("/api/v1/catalog/barcodes/generate", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          symbology,
          prefix: symbology === "EAN13" && gs1Prefix ? gs1Prefix : null,
          count: 1,
        }),
      });
      const genBody = (await genRes.json().catch(() => null)) as {
        data?: { code?: string; codes?: string[]; symbology?: string };
        error?: { message?: string };
      } | null;
      if (!genRes.ok || !genBody?.data?.code) {
        notify.error(genBody?.error?.message || "Failed to generate server-side barcode.");
        return;
      }
      const nextCode = genBody.data.code;

      const assignRes = await fetch("/api/v1/catalog/barcodes/assign-bulk", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          assignments: [
            {
              store_item_id: itemId,
              barcode: nextCode,
              symbology,
              pack_qty: 1,
            },
          ],
        }),
      });
      const assignBody = (await assignRes.json().catch(() => null)) as {
        data?: { applied?: number; failed?: number; errors?: Array<{ error?: string }> };
        error?: { message?: string };
      } | null;
      if (!assignRes.ok || (assignBody?.data?.applied ?? 0) < 1) {
        const reason =
          assignBody?.data?.errors?.[0]?.error ||
          assignBody?.error?.message ||
          "Could not assign barcode to product.";
        notify.error(reason);
        return;
      }

      setSelectedItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, barcode: nextCode, hasExplicitBarcode: true } : it)),
      );
      setItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, barcode: nextCode, hasExplicitBarcode: true } : it)),
      );
      notify.success(`Assigned collision-checked ${symbology} ${nextCode} to "${target.name}".`);
    } catch {
      notify.error("Network error while generating barcode.");
    } finally {
      setGeneratingItemId(null);
    }
  }

  // Server-side Bulk Generate & Assign for queued items lacking valid barcodes (or all queued if requested)
  async function bulkGenerateAndAssign(mode: "missing" | "all") {
    const targets =
      mode === "missing"
        ? selectedItems.filter((it) => !it.hasExplicitBarcode || (symbology === "EAN13" && !isValidEan13(it.barcode)))
        : selectedItems;
    if (targets.length === 0) {
      notify.info("All queued items already have valid assigned barcodes.");
      return;
    }
    const batch = targets.slice(0, 100);
    setBulkGenerating(true);
    try {
      const genRes = await fetch("/api/v1/catalog/barcodes/generate", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          symbology,
          prefix: symbology === "EAN13" && gs1Prefix ? gs1Prefix : null,
          count: batch.length,
        }),
      });
      const genBody = (await genRes.json().catch(() => null)) as {
        data?: { codes?: string[] };
        error?: { message?: string };
      } | null;
      const codes = genBody?.data?.codes ?? [];
      if (!genRes.ok || codes.length < batch.length) {
        notify.error(genBody?.error?.message || "Could not generate enough unique barcodes.");
        return;
      }

      const assignments = batch.map((it, i) => ({
        store_item_id: it.id,
        barcode: codes[i]!,
        symbology,
        pack_qty: 1,
      }));

      const assignRes = await fetch("/api/v1/catalog/barcodes/assign-bulk", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({ assignments }),
      });
      const assignBody = (await assignRes.json().catch(() => null)) as {
        data?: { applied?: number; failed?: number; errors?: Array<{ store_item_id?: string; error?: string }> };
        error?: { message?: string };
      } | null;
      if (!assignRes.ok) {
        notify.error(assignBody?.error?.message || "Bulk barcode assignment failed.");
        return;
      }

      const failedIds = new Set((assignBody?.data?.errors ?? []).map((e) => e.store_item_id));
      const codeById = new Map<string, string>();
      for (const a of assignments) {
        if (!failedIds.has(a.store_item_id)) {
          codeById.set(a.store_item_id, a.barcode);
        }
      }

      setSelectedItems((prev) =>
        prev.map((it) => {
          const next = codeById.get(it.id);
          return next ? { ...it, barcode: next, hasExplicitBarcode: true } : it;
        }),
      );
      setItems((prev) =>
        prev.map((it) => {
          const next = codeById.get(it.id);
          return next ? { ...it, barcode: next, hasExplicitBarcode: true } : it;
        }),
      );

      const applied = assignBody?.data?.applied ?? codeById.size;
      const failed = assignBody?.data?.failed ?? 0;
      if (failed > 0) {
        notify.warning(`Assigned ${applied} barcodes; ${failed} could not be updated.`);
      } else {
        notify.success(`Generated & assigned ${applied} collision-checked ${symbology} barcode${applied === 1 ? "" : "s"}.`);
      }
    } catch {
      notify.error("Network error during bulk barcode assignment.");
    } finally {
      setBulkGenerating(false);
    }
  }

  // Legacy 890 Audit loader & replacer
  const loadLegacy890Audit = useCallback(async () => {
    setAuditLoading(true);
    try {
      const res = await fetch("/api/v1/catalog/barcodes/audit-890", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { count?: number; items?: Legacy890AuditRow[] };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        notify.error(body?.error?.message || "Could not run legacy 890 barcode audit.");
        return;
      }
      setAuditRows(Array.isArray(body?.data?.items) ? body.data.items : []);
      setAuditLoaded(true);
    } catch {
      notify.error("Network error scanning legacy 890 barcodes.");
    } finally {
      setAuditLoading(false);
    }
  }, []);

  async function replaceAuditRows(rows: Legacy890AuditRow[]) {
    if (rows.length === 0) return;
    if (rows.length === 1) setFixingAuditId(rows[0]!.store_item_id);
    else setFixingAllAudit(true);

    try {
      const res = await fetch("/api/v1/catalog/barcodes/assign-bulk", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          assignments: rows.map((r) => ({
            store_item_id: r.store_item_id,
            barcode: r.suggested_replacement,
            symbology: "EAN13",
            pack_qty: 1,
          })),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { applied?: number; failed?: number; errors?: Array<{ store_item_id?: string; error?: string }> };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        notify.error(body?.error?.message || "Could not replace legacy 890 barcodes.");
        return;
      }

      const failedIds = new Set((body?.data?.errors ?? []).map((e) => e.store_item_id));
      const replacedMap = new Map<string, string>();
      for (const r of rows) {
        if (!failedIds.has(r.store_item_id)) {
          replacedMap.set(r.store_item_id, r.suggested_replacement);
        }
      }

      setAuditRows((prev) => prev.filter((r) => !replacedMap.has(r.store_item_id)));
      setItems((prev) =>
        prev.map((it) => {
          const next = replacedMap.get(it.id);
          return next ? { ...it, barcode: next, hasExplicitBarcode: true } : it;
        }),
      );
      setSelectedItems((prev) =>
        prev.map((it) => {
          const next = replacedMap.get(it.id);
          return next ? { ...it, barcode: next, hasExplicitBarcode: true } : it;
        }),
      );

      const applied = body?.data?.applied ?? replacedMap.size;
      notify.success(`Replaced ${applied} legacy 890 barcode${applied === 1 ? "" : "s"} with GS1 25–29 internal EAN-13.`);
    } catch {
      notify.error("Network error replacing legacy 890 barcodes.");
    } finally {
      setFixingAuditId(null);
      setFixingAllAudit(false);
    }
  }

  // Print Mode 1: Browser Print (@page)
  function handleBrowserPrint() {
    window.print();
  }

  // Print Mode 2: Direct Thermal WebUSB ESC/POS
  async function handleDirectUsbPrint() {
    if (typeof navigator === "undefined" || !("usb" in navigator)) {
      const msg = "WebUSB is not supported in this browser. Use Chrome/Edge, Paired Thermal Agent, or Browser Print.";
      setStatusBanner(msg);
      notify.warning(msg);
      return;
    }
    setDirectPrinting(true);
    setStatusBanner("Searching for connected USB thermal printer...");
    try {
      const usbNav = navigator as unknown as {
        usb: {
          requestDevice: (opts: { filters: unknown[] }) => Promise<{
            open: () => Promise<void>;
            configuration: {
              interfaces?: Array<{
                alternate?: {
                  endpoints?: Array<{ direction: string; endpointNumber: number }>;
                };
              }>;
            } | null;
            selectConfiguration: (n: number) => Promise<void>;
            claimInterface: (n: number) => Promise<void>;
            transferOut: (ep: number, data: Uint8Array) => Promise<void>;
            close: () => Promise<void>;
          }>;
        };
      };
      const device = await usbNav.usb.requestDevice({ filters: [] });
      await device.open();
      if (device.configuration === null) {
        await device.selectConfiguration(1);
      }
      await device.claimInterface(0);

      const outEndpoint =
        device.configuration?.interfaces?.[0]?.alternate?.endpoints?.find(
          (ep) => ep.direction === "out",
        )?.endpointNumber || 1;

      const encoder = new TextEncoder();
      const chunks: Uint8Array[] = [];
      const pushBytes = (...bytes: number[]) => chunks.push(new Uint8Array(bytes));
      const pushText = (str: string) => chunks.push(encoder.encode(str));

      for (const item of selectedItems) {
        const barcodeVal = String(item.barcode || item.sku || "000000")
          .replace(/[^\x20-\x7e]/g, "")
          .slice(0, 32);
        const barcodeData = encoder.encode(barcodeVal);
        const hasMrpDiscount = item.mrp_paise > item.selling_price_paise;
        const batchNo = (item.batchNumber || defaultBatchNumber).trim();
        const mfg = item.mfgDate || defaultMfgDate;
        const exp = item.expiryDate || defaultExpiryDate;

        for (let i = 0; i < item.copies; i++) {
          // ESC @ (Initialize) + ESC a 1 (Center align)
          pushBytes(0x1b, 0x40, 0x1b, 0x61, 0x01);

          if (showStoreName && storeName.trim()) {
            pushBytes(0x1b, 0x45, 0x01);
            pushText(`${storeName.trim().toUpperCase()}\n`);
            pushBytes(0x1b, 0x45, 0x00);
          }

          pushBytes(0x1b, 0x45, 0x01);
          pushText(`${item.name.slice(0, 32)}\n`);
          pushBytes(0x1b, 0x45, 0x00);

          // ESC/POS Code-128 barcode: GS h 56, GS w 2, GS H 2 (HRI below), GS k 73 n {B <data>
          pushBytes(0x1d, 0x68, 56);
          pushBytes(0x1d, 0x77, 2);
          pushBytes(0x1d, 0x48, 2);
          pushBytes(0x1d, 0x6b, 73, barcodeData.length + 2, 0x7b, 0x42);
          chunks.push(barcodeData);
          pushText("\n");

          const priceParts: string[] = [];
          if (showMrp && hasMrpDiscount) {
            priceParts.push(`MRP Rs.${(item.mrp_paise / 100).toFixed(2)}`);
          }
          if (showMrp) {
            priceParts.push(`OUR Rs.${(item.selling_price_paise / 100).toFixed(2)}`);
          }
          if (showDiscount && hasMrpDiscount) {
            priceParts.push(`SAVE Rs.${((item.mrp_paise - item.selling_price_paise) / 100).toFixed(2)}`);
          }
          if (priceParts.length > 0) {
            pushBytes(0x1b, 0x45, 0x01);
            pushText(`${priceParts.join(" | ")}\n`);
            pushBytes(0x1b, 0x45, 0x00);
          }

          if (showBatchExpiry) {
            const batchParts: string[] = [];
            if (batchNo) batchParts.push(`B:${batchNo}`);
            if (mfg) batchParts.push(`MFG:${formatShortDate(mfg)}`);
            if (exp) batchParts.push(`EXP:${formatShortDate(exp)}`);
            if (batchParts.length > 0) {
              pushText(`${batchParts.join("  ")}\n`);
            }
          }

          const footerParts: string[] = [];
          if (showPackedDate && packedDate) footerParts.push(`PKD:${formatShortDate(packedDate)}`);
          if (showFssai && fssaiNo.trim()) footerParts.push(`FSSAI:${fssaiNo.trim()}`);
          if (footerParts.length > 0) {
            pushText(`${footerParts.join(" | ")}\n`);
          }

          pushText("\n\n");
          pushBytes(0x1d, 0x56, 66, 3);
        }
      }

      const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
      const stream = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        stream.set(chunk, offset);
        offset += chunk.length;
      }

      await device.transferOut(outEndpoint, stream);
      await device.close();
      const doneMsg = `Sent ${totalLabels} ESC/POS Code-128 label${totalLabels === 1 ? "" : "s"} directly to USB thermal printer.`;
      setStatusBanner(doneMsg);
      notify.success(doneMsg);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusBanner(`WebUSB notice: ${msg}`);
    } finally {
      setDirectPrinting(false);
    }
  }

  // Print Mode 3: Paired Thermal Print Agent Queue (POST /api/v1/print-jobs with kind: "label")
  async function handlePairedAgentQueue() {
    if (selectedItems.length === 0) return;
    setAgentQueueing(true);
    let queuedJobs = 0;
    let queuedLabels = 0;
    let firstError = "";

    try {
      const xsrf = readXsrfToken();
      for (const item of selectedItems) {
        const batchNo = (item.batchNumber || defaultBatchNumber).trim();
        const mfg = item.mfgDate || defaultMfgDate;
        const exp = item.expiryDate || defaultExpiryDate;
        const res = await fetch("/api/v1/print-jobs", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrf,
          },
          body: JSON.stringify({
            kind: "label",
            purpose: "label",
            store_id: storeId || undefined,
            store_item_id: item.id,
            printer_id: selectedPrinterId || undefined,
            copies: item.copies,
            payload: {
              store_name: showStoreName ? storeName.trim() : "",
              name: item.name,
              barcode: item.barcode || item.sku,
              symbology: detectSymbology(item.barcode || item.sku),
              mrp_paise: showMrp ? item.mrp_paise : null,
              selling_price_paise: showMrp ? item.selling_price_paise : 0,
              net_weight: item.unit || null,
              packed_date: showPackedDate && packedDate ? formatShortDate(packedDate) : null,
              batch_number: showBatchExpiry && batchNo ? batchNo : null,
              mfg_date: showBatchExpiry && mfg ? formatShortDate(mfg) : null,
              expiry_date: showBatchExpiry && exp ? formatShortDate(exp) : null,
              fssai: showFssai && fssaiNo.trim() ? fssaiNo.trim() : null,
              label_size: labelSize,
            },
          }),
        });
        if (res.ok) {
          queuedJobs++;
          queuedLabels += item.copies;
        } else if (!firstError) {
          const errBody = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
          firstError = errBody?.error?.message || errBody?.message || `HTTP ${res.status}`;
        }
      }

      if (queuedJobs > 0) {
        const msg = `Queued ${queuedJobs} print job${queuedJobs === 1 ? "" : "s"} (${queuedLabels} thermal label${queuedLabels === 1 ? "" : "s"}) to Paired Print Agent.`;
        setStatusBanner(msg);
        notify.success(msg);
      } else {
        const errMsg = firstError || "Could not queue labels to Print Agent. Check Printer Setup.";
        setStatusBanner(errMsg);
        notify.error(errMsg);
      }
    } catch {
      notify.error("Network error dispatching jobs to Paired Print Agent.");
    } finally {
      setAgentQueueing(false);
    }
  }

  const missingBarcodeCount = useMemo(
    () =>
      selectedItems.filter(
        (it) => !it.hasExplicitBarcode || (symbology === "EAN13" && !isValidEan13(it.barcode)),
      ).length,
    [selectedItems, symbology],
  );

  const activePreset = LABEL_PRESETS.find((p) => p.id === labelSize) ?? LABEL_PRESETS[0]!;

  const pluItems = useMemo(() => {
    const weighted = items.filter((it) => {
      const unitLow = (it.unit || "").trim().toLowerCase();
      return (
        Boolean(it.plu_code && it.plu_code.trim() !== "") ||
        it.sold_by === "weight" ||
        ["kg", "g", "gm", "gms", "gram", "grams", "kgs"].includes(unitLow)
      );
    });
    const q = pluSearch.trim().toLowerCase();
    if (!q) return weighted;
    return weighted.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        it.sku.toLowerCase().includes(q) ||
        (it.plu_code ?? "").toLowerCase().includes(q),
    );
  }, [items, pluSearch]);

  async function handleDownloadScalePlu(fmt: ScaleFormat = scaleFormat) {
    if (!storeId) {
      notify.error("Active store not loaded yet.");
      return;
    }
    setDownloadingPlu(true);
    try {
      const res = await fetch(
        `/api/v1/stores/${encodeURIComponent(storeId)}/scale/plu-export?format=${encodeURIComponent(fmt)}`,
        { credentials: "include" },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        notify.error(body.error?.message || "Could not export Weighing Scale PLU file.");
        return;
      }
      const blob = await res.blob();
      const disp = res.headers.get("Content-Disposition") ?? "";
      const fileMatch = /filename="?([^";]+)"?/i.exec(disp);
      const filename = fileMatch?.[1] || `scale-plu-${fmt}.csv`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      notify(`Downloaded ${fmt.toUpperCase()} Weighing Scale PLU table (${filename}).`, "ok");
    } catch {
      notify.error("Network error while exporting scale PLU file.");
    } finally {
      setDownloadingPlu(false);
    }
  }

  return (
    <div className="space-y-6 pb-8">
      {/* Dynamic @page CSS for both continuous thermal rolls AND fixed A4 24-up (3×8) sheet stickers */}
      <style jsx global>{`
        @media print {
          @page {
            size: ${labelSize === "50x25"
              ? "50mm 25mm"
              : labelSize === "38x25"
                ? "38mm 25mm"
                : labelSize === "100x50"
                  ? "100mm 50mm"
                  : "A4 portrait"};
            margin: ${labelSize === "a4_24" ? "10mm" : "0"};
          }
          body,
          main {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
          }
          nav,
          header,
          aside,
          button,
          .no-print {
            display: none !important;
          }
          .print-label-container {
            display: ${labelSize === "a4_24" ? "grid" : "block"} !important;
            ${labelSize === "a4_24"
              ? "grid-template-columns: repeat(3, 1fr) !important; grid-auto-rows: 34.2mm !important; gap: 1.5mm 3mm !important;"
              : ""}
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .thermal-label-page {
            ${labelSize === "a4_24"
              ? "width: 100% !important; height: 34.2mm !important; page-break-after: auto !important; break-after: auto !important; page-break-inside: avoid !important; break-inside: avoid !important; border: 0.25pt dashed #cbd5e1 !important;"
              : `width: ${labelSize === "38x25" ? "38mm" : labelSize === "100x50" ? "100mm" : "50mm"} !important; height: ${labelSize === "100x50" ? "50mm" : "25mm"} !important; page-break-after: always !important; break-after: page !important;`}
            box-sizing: border-box !important;
            margin: 0 !important;
            overflow: hidden !important;
            background: #ffffff !important;
          }
          .thermal-label-page:last-child {
            page-break-after: auto !important;
            break-after: auto !important;
          }
        }
      `}</style>

      {/* Page Header */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between no-print">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <QrCode size={21} />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">
              Barcodes &amp; Labels Studio
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13px] text-muted">
              Generate collision-checked GS1 EAN-13 &amp; Code-128 barcodes, configure batch/expiry &amp; FSSAI stickers, and print via Browser, Direct WebUSB, or Paired Thermal Print Agent.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                <Package size={12} className="text-muted" />
                {selectedItems.length} in queue
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                <Printer size={12} />
                {totalLabels} {totalLabels === 1 ? "label" : "labels"} ready
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 text-[12px] font-medium text-accent-strong">
                <Sliders size={12} />
                {activePreset.name}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-muted shadow-2xs">
                <Tag size={12} />
                {items.length} catalog items
              </span>
            </div>
          </div>
        </div>

        {/* 3 Print Mode Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/products"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <ArrowLeft size={14} className="text-muted" />
            Products
          </Link>

          <button
            type="button"
            onClick={() => void handlePairedAgentQueue()}
            disabled={agentQueueing || totalLabels === 0}
            title="Dispatch TSPL/ZPL/ESC-POS label jobs to your paired Store Print Agent"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink shadow-2xs transition hover:border-accent/40 hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
          >
            {agentQueueing ? <Loader2 className="size-3.5 animate-spin text-accent" /> : <Cpu className="size-3.5 text-emerald-600 dark:text-emerald-400" />}
            {agentQueueing ? "Queueing..." : "Print Agent Queue"}
          </button>

          <button
            type="button"
            onClick={() => void handleDirectUsbPrint()}
            disabled={directPrinting || totalLabels === 0}
            title="Send ESC/POS Code-128 directly over Chrome/Edge WebUSB"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
          >
            {directPrinting ? <Loader2 className="size-3.5 animate-spin text-accent" /> : <Usb className="size-3.5 text-accent" />}
            Direct WebUSB
          </button>

          <button
            type="button"
            disabled={totalLabels === 0}
            onClick={handleBrowserPrint}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Printer size={15} />
            Print {totalLabels} {totalLabels === 1 ? "Label" : "Labels"}
          </button>
        </div>
      </div>

      {statusBanner ? (
        <div className="no-print flex items-center justify-between gap-3 rounded-2xl border border-accent/25 bg-accent-soft px-4 py-2.5 text-[13px] font-medium text-accent-strong">
          <span>{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="cursor-pointer rounded-md p-1 opacity-75 hover:opacity-100"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : null}

      {/* Unified Studio Mode Tabs: Barcode & Batch Labels vs Weighing Scale PLU Export */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
        <div className="inline-flex rounded-xl border border-line bg-surface p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setStudioTab("labels")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-semibold transition ${
              studioTab === "labels"
                ? "bg-accent text-accent-ink shadow-2xs"
                : "text-ink-2 hover:text-ink"
            }`}
          >
            <QrCode size={14} />
            Barcode &amp; Batch Labels
          </button>
          <button
            type="button"
            onClick={() => setStudioTab("scale_plu")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-semibold transition ${
              studioTab === "scale_plu"
                ? "bg-accent text-accent-ink shadow-2xs"
                : "text-ink-2 hover:text-ink"
            }`}
          >
            <Scale size={14} />
            Weighing Scale PLU Export
            <span
              className={`ml-1 rounded-full px-1.5 py-0.2 text-[10.5px] tabular-nums ${
                studioTab === "scale_plu"
                  ? "bg-white/20 text-accent-ink"
                  : "bg-surface-muted text-ink-2"
              }`}
            >
              {pluItems.length}
            </span>
          </button>
        </div>
      </div>

      {studioTab === "scale_plu" ? (
        <section className="no-print space-y-5">
          {/* Scale Brand Preset Cards */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div>
                <h2 className="text-[16px] font-semibold text-ink">
                  Weighing Scale PLU Master Export
                </h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Export your active weighted &amp; PLU-coded catalog directly to Essae, TVS, CAS, Mettler-Toledo, or any barcode weighing scale.
                </p>
              </div>
              <button
                type="button"
                disabled={downloadingPlu || !storeId}
                onClick={() => void handleDownloadScalePlu(scaleFormat)}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-60"
              >
                {downloadingPlu ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Download size={15} />
                )}
                Download {SCALE_BRAND_PRESETS.find((p) => p.id === scaleFormat)?.name} PLU File
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {SCALE_BRAND_PRESETS.map((preset) => {
                const active = scaleFormat === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setScaleFormat(preset.id)}
                    className={`cursor-pointer rounded-xl border p-3.5 text-left transition ${
                      active
                        ? "border-accent bg-accent-soft/50 ring-2 ring-accent/20"
                        : "border-line bg-bg/50 hover:border-accent/40 hover:bg-surface"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-ink">{preset.name}</span>
                      {active ? <Check size={14} className="text-accent" /> : null}
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-ink-2">{preset.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Inline PLU Item Roster */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[14.5px] font-semibold text-ink">
                  Store Weighted &amp; PLU Items ({pluItems.length})
                </h3>
                <p className="text-xs text-muted">
                  Items configured as Weighted/Loose or sold in kg/g are included automatically in scale exports.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  value={pluSearch}
                  onChange={(e) => setPluSearch(e.target.value)}
                  placeholder="Search PLU code, SKU, or item..."
                  className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                />
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface-muted/70 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                  <tr>
                    <th className="px-3.5 py-2.5">PLU Code</th>
                    <th className="px-3.5 py-2.5">Product Name</th>
                    <th className="px-3.5 py-2.5">SKU</th>
                    <th className="px-3.5 py-2.5">Unit</th>
                    <th className="px-3.5 py-2.5 text-right">Rate / Unit</th>
                    <th className="px-3.5 py-2.5">Shelf Life</th>
                    <th className="px-3.5 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pluItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-muted">
                        No weighted or PLU-coded items found yet. Create or edit a product as{" "}
                        <strong>Weighted / Loose</strong> to assign a 3–6 digit Scale PLU code.
                      </td>
                    </tr>
                  ) : (
                    pluItems.map((it, idx) => (
                      <tr key={it.id} className="hover:bg-bg/50">
                        <td className="px-3.5 py-2.5">
                          <span className="inline-flex rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                            {it.plu_code ? it.plu_code : `AUTO-${String(idx + 1).padStart(4, "0")}`}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 font-semibold text-ink">{it.name}</td>
                        <td className="px-3.5 py-2.5 font-mono text-muted">{it.sku}</td>
                        <td className="px-3.5 py-2.5 text-ink-2">{it.unit}</td>
                        <td className="num px-3.5 py-2.5 text-right font-semibold text-ink">
                          {formatInr(it.selling_price_paise)}
                        </td>
                        <td className="px-3.5 py-2.5 text-ink-2">
                          {it.shelf_life_value
                            ? `${it.shelf_life_value} ${it.shelf_life_unit || "days"}`
                            : "—"}
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <Link
                            href={`/products?edit=${encodeURIComponent(it.id)}`}
                            className="text-xs font-semibold text-accent hover:underline"
                          >
                            Edit PLU →
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : (
      <>
      {/* Server-Side GS1 Generator Bar + Collapsible Legacy 890 Audit */}
      <div className="no-print rounded-2xl border border-line bg-surface shadow-2xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-muted">
              <Sparkles className="size-4 text-accent" />
              <span>GS1 Server Generator</span>
            </div>

            <select
              value={symbology}
              onChange={(e) => setSymbology(e.target.value as BarcodeSymbology)}
              className="h-9 rounded-xl border border-line bg-bg px-3 text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
            >
              <option value="EAN13">EAN-13 (GS1 25–29 Internal)</option>
              <option value="CODE128">CODE-128 (INT-XXXXXXXX)</option>
            </select>

            {symbology === "EAN13" ? (
              <select
                value={gs1Prefix}
                onChange={(e) => setGs1Prefix(e.target.value)}
                className="h-9 rounded-xl border border-line bg-bg px-3 text-[12.5px] font-medium text-ink outline-none focus:border-accent"
              >
                <option value="">Prefix: Auto (25–29)</option>
                {GS1_INTERNAL_PREFIXES.map((p) => (
                  <option key={p} value={p}>
                    Prefix {p}xxx (GS1 Internal)
                  </option>
                ))}
              </select>
            ) : null}

            <button
              type="button"
              disabled={bulkGenerating || selectedItems.length === 0}
              onClick={() => void bulkGenerateAndAssign("missing")}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-soft px-3.5 text-[12.5px] font-semibold text-accent transition hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {bulkGenerating ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
              Assign Missing ({missingBarcodeCount})
            </button>

            <button
              type="button"
              disabled={bulkGenerating || selectedItems.length === 0}
              onClick={() => void bulkGenerateAndAssign("all")}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className="size-3.5 text-muted" />
              Regenerate All Queued
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {printers.length > 0 ? (
              <select
                value={selectedPrinterId}
                onChange={(e) => setSelectedPrinterId(e.target.value)}
                title="Target printer for Print Agent Queue"
                className="h-9 max-w-[210px] rounded-xl border border-line bg-bg px-2.5 text-[12px] font-medium text-ink outline-none focus:border-accent"
              >
                <option value="">Auto-select Label Printer</option>
                {printers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({String(p.driver || "escpos").toUpperCase()})
                  </option>
                ))}
              </select>
            ) : (
              <Link
                href="/printer-setup"
                className="text-[12px] font-semibold text-muted hover:text-accent hover:underline"
              >
                Pair Thermal Printer &rarr;
              </Link>
            )}

            <button
              type="button"
              onClick={() => {
                const next = !auditOpen;
                setAuditOpen(next);
                if (next && !auditLoaded) {
                  void loadLegacy890Audit();
                }
              }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer ${
                auditRows.length > 0
                  ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
                  : "border-line bg-surface text-ink hover:bg-surface-muted"
              }`}
            >
              <ShieldAlert className="size-3.5" />
              <span>Legacy 890 Audit</span>
              {auditLoaded ? (
                <span className="rounded-full bg-black/10 dark:bg-white/15 px-1.5 py-0.2 text-[10.5px]">
                  {auditRows.length}
                </span>
              ) : null}
              {auditOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            </button>
          </div>
        </div>

        {/* Collapsible Legacy 890 Audit Drawer */}
        {auditOpen ? (
          <div className="border-t border-line bg-bg/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <p className="text-[13px] font-semibold text-ink">
                    Legacy GS1 India (890) Internal Barcode Audit
                  </p>
                  <p className="text-[12px] text-muted">
                    Prefix <code className="font-mono font-semibold">890</code> belongs to GS1 India registered brands. Unbranded in-house items should use GS1 restricted-circulation prefixes <code className="font-mono font-semibold">25–29</code> to avoid collisions.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={auditLoading}
                  onClick={() => void loadLegacy890Audit()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
                >
                  <RefreshCw className={`size-3.5 ${auditLoading ? "animate-spin" : ""}`} />
                  Rescan
                </button>
                {auditRows.length > 0 ? (
                  <button
                    type="button"
                    disabled={fixingAllAudit}
                    onClick={() => void replaceAuditRows(auditRows)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-[12px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    {fixingAllAudit ? <Loader2 className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
                    Replace All ({auditRows.length}) with GS1 25–29
                  </button>
                ) : null}
              </div>
            </div>

            {auditLoading ? (
              <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted">
                <Loader2 className="size-4 animate-spin text-accent" />
                Scanning custom store items for legacy 890 prefixes...
              </div>
            ) : auditRows.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-[12.5px] font-medium text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
                <Check className="size-4 shrink-0" />
                No unbranded internal items are using legacy 890 prefixes. Your barcode catalog is GS1-clean!
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-line bg-surface">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="border-b border-line bg-surface-muted/60 text-[11px] uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-3.5 py-2">Product</th>
                      <th className="px-3.5 py-2">Legacy 890 Code</th>
                      <th className="px-3.5 py-2">Suggested GS1 25–29</th>
                      <th className="px-3.5 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {auditRows.map((row) => (
                      <tr key={row.store_item_id}>
                        <td className="px-3.5 py-2 font-semibold text-ink">{row.name}</td>
                        <td className="px-3.5 py-2 font-mono text-rose-600 dark:text-rose-400">
                          {row.current_code}
                        </td>
                        <td className="px-3.5 py-2 font-mono text-emerald-700 dark:text-emerald-400">
                          {row.suggested_replacement}
                        </td>
                        <td className="px-3.5 py-2 text-right">
                          <button
                            type="button"
                            disabled={fixingAuditId === row.store_item_id || fixingAllAudit}
                            onClick={() => void replaceAuditRows([row])}
                            className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent-soft px-2.5 text-[11.5px] font-semibold text-accent hover:opacity-85 disabled:opacity-50 cursor-pointer"
                          >
                            {fixingAuditId === row.store_item_id ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : (
                              <Check className="size-3" />
                            )}
                            Replace
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Main Studio Workspace: Left Controls & Queue (5 cols) + Right Live WYSIWYG Preview (7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 no-print">
        {/* LEFT COLUMN */}
        <div className="lg:col-span-5 space-y-5">
          {/* Card 1: Format Presets & Content Toggles */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-wider text-muted">
              <Sliders className="size-4 text-accent" />
              <span>Label Format &amp; Content</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {LABEL_PRESETS.map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setLabelSize(fmt.id)}
                  className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                    labelSize === fmt.id
                      ? "border-accent bg-accent-soft/70 ring-1 ring-accent"
                      : "border-line bg-surface hover:bg-surface-muted/60"
                  }`}
                >
                  <p className="text-[12.5px] font-semibold text-ink">{fmt.name}</p>
                  <p className="text-[11px] text-muted mt-0.5">{fmt.note}</p>
                </button>
              ))}
            </div>

            {/* Global Copies Override */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5 text-[12.5px]">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-ink">Global Copies</span>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={defaultCopies}
                  onChange={(e) =>
                    setDefaultCopies(Math.min(99, Math.max(1, Number(e.target.value || 1))))
                  }
                  className="num h-8 w-16 rounded-lg border border-line bg-surface px-2 text-center font-semibold text-ink outline-none focus:border-accent"
                />
              </div>
              <button
                type="button"
                disabled={selectedItems.length === 0}
                onClick={applyGlobalCopiesToQueue}
                className="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-3 text-[11.5px] font-semibold text-accent hover:bg-accent-soft disabled:opacity-45 cursor-pointer"
              >
                Apply to All ({selectedItems.length})
              </button>
            </div>

            {/* Content Toggles */}
            <div className="border-t border-line pt-3.5 space-y-3 text-[12.5px]">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">Store Name Header</span>
                <input
                  type="checkbox"
                  checked={showStoreName}
                  onChange={(e) => setShowStoreName(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>
              {showStoreName ? (
                <input
                  type="text"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder="Editable store header text"
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
                />
              ) : null}

              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">MRP &amp; Selling Price</span>
                <input
                  type="checkbox"
                  checked={showMrp}
                  onChange={(e) => setShowMrp(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">&ldquo;SAVE ₹X&rdquo; Savings Badge</span>
                <input
                  type="checkbox"
                  checked={showDiscount}
                  onChange={(e) => setShowDiscount(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">Packed Date (PKD)</span>
                <input
                  type="checkbox"
                  checked={showPackedDate}
                  onChange={(e) => setShowPackedDate(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>
              {showPackedDate ? (
                <input
                  type="date"
                  value={packedDate}
                  onChange={(e) => setPackedDate(e.target.value)}
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none focus:border-accent"
                />
              ) : null}

              <label className="flex items-center justify-between cursor-pointer">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                  <Calendar className="size-3.5 text-muted" />
                  Batch # / Mfg / Expiry Date
                </span>
                <input
                  type="checkbox"
                  checked={showBatchExpiry}
                  onChange={(e) => setShowBatchExpiry(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>
              {showBatchExpiry ? (
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-bg/50 p-2.5">
                  <label className="space-y-1">
                    <span className="text-[10.5px] font-semibold uppercase text-muted">Batch #</span>
                    <input
                      type="text"
                      value={defaultBatchNumber}
                      onChange={(e) => setDefaultBatchNumber(e.target.value)}
                      placeholder="B-2026A"
                      className="h-8 w-full rounded-lg border border-line bg-surface px-2 font-mono text-[11.5px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10.5px] font-semibold uppercase text-muted">Mfg Date</span>
                    <input
                      type="date"
                      value={defaultMfgDate}
                      onChange={(e) => setDefaultMfgDate(e.target.value)}
                      className="h-8 w-full rounded-lg border border-line bg-surface px-1.5 text-[11px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10.5px] font-semibold uppercase text-muted">Expiry</span>
                    <input
                      type="date"
                      value={defaultExpiryDate}
                      onChange={(e) => setDefaultExpiryDate(e.target.value)}
                      className="h-8 w-full rounded-lg border border-line bg-surface px-1.5 text-[11px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>
              ) : null}

              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">FSSAI License Number</span>
                <input
                  type="checkbox"
                  checked={showFssai}
                  onChange={(e) => setShowFssai(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>
              {showFssai ? (
                <input
                  type="text"
                  value={fssaiNo}
                  onChange={(e) => setFssaiNo(e.target.value)}
                  placeholder="Auto-loaded from Store Receipt Settings"
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[12px] text-ink outline-none focus:border-accent"
                />
              ) : null}
            </div>
          </div>

          {/* Card 2: Interactive Print Queue + Catalog Browser */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                <Package className="size-4 text-emerald-600 dark:text-emerald-400" />
                <span>Print Queue ({selectedItems.length})</span>
              </div>
              {selectedItems.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setSelectedItems([])}
                  className="text-[12px] font-semibold text-rose-600 hover:underline cursor-pointer dark:text-rose-400"
                >
                  Clear All
                </button>
              ) : null}
            </div>

            {/* Active Queue Items */}
            <div className="max-h-72 overflow-y-auto divide-y divide-line pr-1">
              {selectedItems.map((item) => {
                const is890 = isLegacyGs1India890(item.barcode);
                return (
                  <div key={item.id} className="py-2.5 space-y-2 text-[12.5px]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-ink truncate">{item.name}</p>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted">
                          <span>{item.barcode}</span>
                          <span>·</span>
                          <span>{formatInr(item.selling_price_paise)}</span>
                          {is890 ? (
                            <span className="rounded bg-amber-100 px-1 text-[10px] font-sans font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              890
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={generatingItemId === item.id}
                          onClick={() => void generateAndAssignSingle(item.id)}
                          title={`Generate collision-checked ${symbology} on server & assign to product`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-accent-soft px-2 text-[11px] font-semibold text-accent hover:opacity-85 disabled:opacity-50 cursor-pointer"
                        >
                          {generatingItemId === item.id ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Barcode className="size-3" />
                          )}
                          <span>New</span>
                        </button>

                        <div className="inline-flex items-center rounded-lg border border-line bg-surface">
                          <button
                            type="button"
                            onClick={() => updateItemCopies(item.id, item.copies - 1)}
                            className="grid size-7 place-items-center text-muted hover:text-ink cursor-pointer"
                            aria-label="Decrease copies"
                          >
                            <Minus className="size-3" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={99}
                            value={item.copies}
                            onChange={(e) => updateItemCopies(item.id, Number(e.target.value))}
                            className="num h-7 w-10 bg-transparent text-center text-[12px] font-semibold text-ink outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => updateItemCopies(item.id, item.copies + 1)}
                            className="grid size-7 place-items-center text-muted hover:text-ink cursor-pointer"
                            aria-label="Increase copies"
                          >
                            <Plus className="size-3" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeItemFromQueue(item.id)}
                          className="inline-flex size-7 items-center justify-center rounded-lg bg-rose-50 text-rose-600 transition hover:bg-rose-100 cursor-pointer dark:bg-rose-950/40 dark:text-rose-400"
                          aria-label="Remove from queue"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Per-item Batch / Mfg / Expiry overrides when toggle enabled */}
                    {showBatchExpiry ? (
                      <div className="grid grid-cols-3 gap-1.5">
                        <input
                          type="text"
                          value={item.batchNumber}
                          onChange={(e) => updateItemMeta(item.id, { batchNumber: e.target.value })}
                          placeholder={defaultBatchNumber || "Batch #"}
                          className="h-7 rounded-lg border border-line bg-bg px-2 font-mono text-[11px] text-ink outline-none focus:border-accent"
                        />
                        <input
                          type="date"
                          value={item.mfgDate}
                          onChange={(e) => updateItemMeta(item.id, { mfgDate: e.target.value })}
                          title="Manufacturing Date override"
                          className="h-7 rounded-lg border border-line bg-bg px-1.5 text-[10.5px] text-ink outline-none focus:border-accent"
                        />
                        <input
                          type="date"
                          value={item.expiryDate}
                          onChange={(e) => updateItemMeta(item.id, { expiryDate: e.target.value })}
                          title="Expiry Date override"
                          className="h-7 rounded-lg border border-line bg-bg px-1.5 text-[10.5px] text-ink outline-none focus:border-accent"
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {selectedItems.length === 0 ? (
                <div className="py-6 text-center text-[12.5px] text-muted space-y-2">
                  <p>Your print queue is empty. Search or filter products below to add labels.</p>
                  {items.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => addManyToQueue(items.slice(0, 4), "catalog")}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface-muted px-3 text-[12px] font-medium text-ink hover:bg-surface cursor-pointer"
                    >
                      <Plus className="size-3.5 text-accent" />
                      Load first 4 store products
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Catalog Search, Category Filter & Quick Bulk Add */}
            <div className="border-t border-line pt-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="font-semibold text-muted">
                  Catalog ({filteredItems.length} of {items.length})
                </span>
                <div className="flex items-center gap-2">
                  {categoryFilter !== "__all__" && filteredItems.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => addManyToQueue(filteredItems, categoryFilter)}
                      className="font-semibold text-emerald-700 hover:underline cursor-pointer dark:text-emerald-400"
                    >
                      + Add Category ({filteredItems.length})
                    </button>
                  ) : null}
                  {items.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => addManyToQueue(filteredItems, categoryFilter === "__all__" ? "catalog" : categoryFilter)}
                      className="font-semibold text-accent hover:underline cursor-pointer"
                    >
                      + Add All ({filteredItems.length})
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Name, SKU, or barcode..."
                    className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[12.5px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <div className="relative">
                  <Filter className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted" />
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="h-9 w-full rounded-xl border border-line bg-surface pl-8 pr-3 text-[12.5px] text-ink outline-none focus:border-accent"
                  >
                    <option value="__all__">All Categories ({items.length})</option>
                    {categories.map(([cat, count]) => (
                      <option key={cat} value={cat}>
                        {cat} ({count})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto divide-y divide-line rounded-xl border border-line bg-surface-muted/35">
                {loading ? (
                  <p className="p-4 text-center text-[12.5px] text-muted">Loading store products...</p>
                ) : filteredItems.length === 0 ? (
                  <div className="p-4 text-center text-[12.5px] text-muted space-y-1.5">
                    <p>{items.length === 0 ? "No products in this store yet." : "No matching products found."}</p>
                    {items.length === 0 ? (
                      <Link href="/products/create" className="inline-block font-semibold text-accent hover:underline">
                        + Add your first product
                      </Link>
                    ) : null}
                  </div>
                ) : (
                  filteredItems.slice(0, 40).map((it) => {
                    const inQueue = selectedItems.some((p) => p.id === it.id);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => addItemToQueue(it)}
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-[12.5px] transition hover:bg-surface-muted cursor-pointer"
                      >
                        <div className="min-w-0 pr-2">
                          <span className="block truncate font-semibold text-ink">{it.name}</span>
                          <span className="block font-mono text-[11px] text-muted truncate">
                            {it.barcode} · {formatInr(it.selling_price_paise)} · {it.category}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 shrink-0 rounded-lg border border-line bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                          {inQueue ? "+1 copy" : "+ Add"}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Live WYSIWYG Sticker Preview */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-muted uppercase tracking-wider">
              <QrCode className="size-4 text-accent" />
              <span>Live Label Preview ({totalLabels} {totalLabels === 1 ? "Sticker" : "Stickers"})</span>
            </div>
            <span className="rounded-lg border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted shadow-2xs">
              {activePreset.name} · {activePreset.note}
            </span>
          </div>

          <div className="rounded-2xl border border-line bg-surface-muted/50 p-5 shadow-2xs min-h-[540px] max-h-[820px] overflow-y-auto">
            {selectedItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-center">
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm mb-3 text-accent">
                  <QrCode className="size-8" />
                </div>
                <h3 className="text-[15px] font-semibold text-ink">No labels queued yet</h3>
                <p className="text-[12.5px] text-muted max-w-sm mt-1">
                  Pick products from the catalog on the left, assign server-generated GS1 barcodes, and preview exact thermal or A4 24-up sheets live.
                </p>
                {items.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => addManyToQueue(items.slice(0, 4), "catalog")}
                    className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 transition cursor-pointer"
                  >
                    <Plus className="size-4" />
                    Load Sample Products
                  </button>
                ) : null}
              </div>
            ) : (
              <div
                className={`grid gap-3.5 ${
                  labelSize === "a4_24"
                    ? "grid-cols-3 max-w-2xl mx-auto bg-white p-5 shadow-md rounded-xl border border-slate-200"
                    : labelSize === "100x50"
                      ? "grid-cols-1 sm:grid-cols-2 max-w-2xl mx-auto"
                      : "grid-cols-1 sm:grid-cols-2 md:grid-cols-3"
                }`}
              >
                {selectedItems.flatMap((item) => {
                  const hasDiscount = item.mrp_paise > item.selling_price_paise;
                  const batchNo = (item.batchNumber || defaultBatchNumber).trim();
                  const mfg = item.mfgDate || defaultMfgDate;
                  const exp = item.expiryDate || defaultExpiryDate;
                  const hasBatchInfo = showBatchExpiry && Boolean(batchNo || mfg || exp);

                  return Array.from({ length: item.copies }).map((_, idx) => (
                    <div
                      key={`${item.id}-${idx}`}
                      className="flex flex-col items-center justify-between rounded-xl border border-slate-300 bg-white p-2.5 text-center shadow-xs select-none"
                      style={{
                        minHeight: labelSize === "100x50" ? "175px" : labelSize === "a4_24" ? "122px" : "134px",
                      }}
                    >
                      {showStoreName && storeName.trim() ? (
                        <p className="text-[9.5px] font-bold uppercase tracking-widest text-slate-700 truncate max-w-full">
                          {storeName}
                        </p>
                      ) : null}

                      <p className="mt-0.5 line-clamp-2 text-[11.5px] font-semibold text-slate-900 leading-tight">
                        {item.name}
                      </p>

                      <div className="my-1 w-full max-w-[155px] h-8 flex items-center justify-center">
                        {renderCode128Svg(item.barcode || item.sku, 155, 34)}
                      </div>

                      <p className="font-mono text-[9.5px] font-semibold tracking-[0.22em] text-slate-700 leading-none">
                        {item.barcode || item.sku}
                      </p>

                      {showMrp || (showDiscount && hasDiscount) ? (
                        <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
                          {showMrp && hasDiscount ? (
                            <span className="text-[10.5px] text-slate-400 line-through">
                              MRP {formatInr(item.mrp_paise)}
                            </span>
                          ) : null}
                          {showMrp ? (
                            <span className="text-[11.5px] font-bold text-slate-900">
                              {hasDiscount ? "OUR " : "MRP "}
                              {formatInr(item.selling_price_paise)}
                            </span>
                          ) : null}
                          {showDiscount && hasDiscount ? (
                            <span className="rounded bg-emerald-50 px-1 py-0.2 text-[8.5px] font-bold text-emerald-700 border border-emerald-200">
                              SAVE {formatInr(item.mrp_paise - item.selling_price_paise)}
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      {hasBatchInfo ? (
                        <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1.5 text-[8.5px] font-mono text-slate-600">
                          {batchNo ? <span>B:{batchNo}</span> : null}
                          {mfg ? <span>MFG:{formatShortDate(mfg)}</span> : null}
                          {exp ? <span>EXP:{formatShortDate(exp)}</span> : null}
                        </div>
                      ) : null}

                      {(showPackedDate && packedDate) || (showFssai && fssaiNo.trim()) ? (
                        <div className="mt-0.5 flex flex-wrap items-center justify-center gap-2 text-[8.5px] text-slate-500">
                          {showPackedDate && packedDate ? <span>Pkd: {formatShortDate(packedDate)}</span> : null}
                          {showFssai && fssaiNo.trim() ? <span>FSSAI: {fssaiNo.trim()}</span> : null}
                        </div>
                      ) : null}
                    </div>
                  ));
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* PRINT-ONLY DOM CONTAINER (Exact thermal roll dimensions OR A4 24-up 3×8 grid) */}
      <div className="hidden print-label-container">
        {selectedItems.flatMap((item) => {
          const hasDiscount = item.mrp_paise > item.selling_price_paise;
          const batchNo = (item.batchNumber || defaultBatchNumber).trim();
          const mfg = item.mfgDate || defaultMfgDate;
          const exp = item.expiryDate || defaultExpiryDate;
          const hasBatchInfo = showBatchExpiry && Boolean(batchNo || mfg || exp);

          return Array.from({ length: item.copies }).map((_, idx) => (
            <div
              key={`print-${item.id}-${idx}`}
              className="thermal-label-page flex flex-col items-center justify-between p-1.5 text-center"
              style={{
                fontFamily: "monospace, sans-serif",
                color: "#000000",
              }}
            >
              {showStoreName && storeName.trim() ? (
                <div style={{ fontSize: "8.5px", fontWeight: "bold", textTransform: "uppercase", lineHeight: 1.1 }}>
                  {storeName}
                </div>
              ) : null}

              <div
                style={{
                  fontSize: labelSize === "38x25" ? "8.5px" : "9.5px",
                  fontWeight: "bold",
                  lineHeight: 1.1,
                  margin: "1px 0",
                  maxHeight: "2.2em",
                  overflow: "hidden",
                }}
              >
                {item.name}
              </div>

              <div style={{ width: "92%", height: labelSize === "100x50" ? "44px" : "22px", margin: "1px 0" }}>
                {renderCode128Svg(item.barcode || item.sku, 145, labelSize === "100x50" ? 44 : 22)}
              </div>

              <div style={{ fontSize: "8.5px", letterSpacing: "1.6px", fontWeight: "bold", lineHeight: 1 }}>
                {item.barcode || item.sku}
              </div>

              {showMrp || (showDiscount && hasDiscount) ? (
                <div
                  style={{
                    fontSize: labelSize === "38x25" ? "8.5px" : "9.5px",
                    fontWeight: "bold",
                    marginTop: "1px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "4px",
                    flexWrap: "wrap",
                  }}
                >
                  {showMrp && hasDiscount ? (
                    <span style={{ textDecoration: "line-through", fontWeight: "normal", fontSize: "8px" }}>
                      MRP {formatInr(item.mrp_paise)}
                    </span>
                  ) : null}
                  {showMrp ? (
                    <span>
                      {hasDiscount ? "OUR " : "MRP "}
                      {formatInr(item.selling_price_paise)}
                    </span>
                  ) : null}
                  {showDiscount && hasDiscount ? (
                    <span style={{ fontSize: "7.5px", border: "1px solid #000", padding: "0 2px" }}>
                      SAVE {formatInr(item.mrp_paise - item.selling_price_paise)}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {hasBatchInfo ? (
                <div style={{ fontSize: "7px", display: "flex", gap: "4px", justifyContent: "center", flexWrap: "wrap" }}>
                  {batchNo ? <span>B:{batchNo}</span> : null}
                  {mfg ? <span>MFG:{formatShortDate(mfg)}</span> : null}
                  {exp ? <span>EXP:{formatShortDate(exp)}</span> : null}
                </div>
              ) : null}

              {(showPackedDate && packedDate) || (showFssai && fssaiNo.trim()) ? (
                <div style={{ fontSize: "7px", display: "flex", gap: "5px", justifyContent: "center", flexWrap: "wrap" }}>
                  {showPackedDate && packedDate ? <span>Pkd:{formatShortDate(packedDate)}</span> : null}
                  {showFssai && fssaiNo.trim() ? <span>FSSAI:{fssaiNo.trim()}</span> : null}
                </div>
              ) : null}
            </div>
          ));
        })}
      </div>
      </>
      )}
    </div>
  );
}
