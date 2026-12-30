"use client";

import { formatInr } from "@selfx/types";
import { DatePicker, HeaderKpiChips, Modal, PageHeader, StatusBadge, confirmAction, notify } from "@selfx/ui";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClockAlert,
  Download,
  PackageX,
  Pencil,
  Percent,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";

interface WarehouseOption {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
}

interface StoreCatalogItem {
  id: string;
  name: string;
  sku: string;
  cost_paise?: number;
  selling_price_paise?: number | null;
  shelf_life_value?: number | null;
  shelf_life_unit?: string | null;
}

interface BatchRow {
  id: string;
  store_item_id: string;
  product_name: string;
  sku: string;
  batch_number: string;
  status: string;
  mfg_date?: string | null;
  expiry_date?: string | null;
  recalled_at?: string | null;
  recall_reason?: string | null;
  markdown_price_paise?: number | null;
  markdown_pct?: number | null;
  qty_remaining: number;
  unit_cost_paise?: number;
  days_to_expiry: number | null;
  bucket: "expired" | "critical_7d" | "warning_30d" | "upcoming_90d" | "healthy" | "recalled";
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function parseCalendarDay(raw: string): Date | null {
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (isoDay) {
    return new Date(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3]));
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return null;
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

function computeExpiryIso(
  mfgIso: string,
  val: number | null | undefined,
  unit: string | null | undefined,
): string {
  if (!mfgIso || !/^\d{4}-\d{2}-\d{2}/.test(mfgIso) || !val || val <= 0) return "";
  const [y, m, d] = mfgIso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return "";
  const u = (unit || "days").toLowerCase();
  if (u === "years" || u === "year") dt.setUTCFullYear(dt.getUTCFullYear() + Math.round(val));
  else if (u === "months" || u === "month") dt.setUTCMonth(dt.getUTCMonth() + Math.round(val));
  else if (u === "weeks" || u === "week") dt.setUTCDate(dt.getUTCDate() + Math.round(val) * 7);
  else dt.setUTCDate(dt.getUTCDate() + Math.round(val));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function bucketFromDays(days: number | null): Exclude<BatchRow["bucket"], "recalled"> {
  if (days === null) return "healthy";
  if (days < 0) return "expired";
  if (days <= 7) return "critical_7d";
  if (days <= 30) return "warning_30d";
  if (days <= 90) return "upcoming_90d";
  return "healthy";
}

function computeBucket(
  expiryDate?: string | null,
  backendDays?: unknown,
): { days: number | null; bucket: Exclude<BatchRow["bucket"], "recalled"> } {
  if (typeof backendDays === "number" && Number.isFinite(backendDays)) {
    const days = Math.round(backendDays);
    return { days, bucket: bucketFromDays(days) };
  }
  if (!expiryDate) return { days: null, bucket: "healthy" };
  const expDay = parseCalendarDay(expiryDate);
  if (!expDay) return { days: null, bucket: "healthy" };
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((expDay.getTime() - today.getTime()) / 86400000);
  return { days: diff, bucket: bucketFromDays(diff) };
}

export default function BatchExpiryControlPage() {
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [selectedWh, setSelectedWh] = useState("");
  const [storeItems, setStoreItems] = useState<StoreCatalogItem[]>([]);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [recalledBatches, setRecalledBatches] = useState<BatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [bucket, setBucket] = useState<"all" | BatchRow["bucket"]>("all");
  const [search, setSearch] = useState("");

  // Write-off modal
  const [writeOffTarget, setWriteOffTarget] = useState<BatchRow | null>(null);
  const [writeOffQty, setWriteOffQty] = useState("");
  const [writeOffReason, setWriteOffReason] = useState("Expired stock write-off");
  const [writingOff, setWritingOff] = useState(false);

  // Recall modal
  const [recallTarget, setRecallTarget] = useState<BatchRow | null>(null);
  const [recallReason, setRecallReason] = useState("Manufacturer safety recall");
  const [recalling, setRecalling] = useState(false);

  // Near-expiry Markdown modal
  const [markdownTarget, setMarkdownTarget] = useState<BatchRow | null>(null);
  const [markdownMode, setMarkdownMode] = useState<"pct" | "price">("pct");
  const [markdownPct, setMarkdownPct] = useState("25");
  const [markdownPriceRs, setMarkdownPriceRs] = useState("");
  const [applyingMarkdown, setApplyingMarkdown] = useState(false);

  // Add Batch modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addItemId, setAddItemId] = useState("");
  const [addBatchNo, setAddBatchNo] = useState("");
  const [addMfgDate, setAddMfgDate] = useState("");
  const [addExpDate, setAddExpDate] = useState("");
  const [addQty, setAddQty] = useState("");
  const [addCostRs, setAddCostRs] = useState("");
  const [addingBatch, setAddingBatch] = useState(false);

  // Edit Batch modal (PATCH /api/v1/inventory/batches/{batch})
  const [editTarget, setEditTarget] = useState<BatchRow | null>(null);
  const [editBatchNo, setEditBatchNo] = useState("");
  const [editMfgDate, setEditMfgDate] = useState("");
  const [editExpDate, setEditExpDate] = useState("");
  const [editCostRs, setEditCostRs] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Release Quarantine modal (POST /api/v1/inventory/batches/{batch}/unrecall)
  const [releaseTarget, setReleaseTarget] = useState<BatchRow | null>(null);
  const [releaseReason, setReleaseReason] = useState("");
  const [releasing, setReleasing] = useState(false);

  // Mark Expired busy state
  const [expiringBatchId, setExpiringBatchId] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
    ])
      .then(([whBody, stBody]) => {
        const whList: WarehouseOption[] = Array.isArray(whBody?.data?.warehouses)
          ? whBody.data.warehouses
          : Array.isArray(whBody?.data)
            ? whBody.data
            : [];
        const stList: WarehouseOption[] = Array.isArray(stBody?.data?.stores)
          ? stBody.data.stores
          : Array.isArray(stBody?.data)
            ? stBody.data
            : [];
        const merged = new Map<string, WarehouseOption>();
        for (const s of stList) {
          merged.set(s.id, { ...s, location_role: s.location_role || "store" });
        }
        for (const w of whList) {
          if (!merged.has(w.id)) merged.set(w.id, { ...w, location_role: "warehouse" });
        }
        const list = Array.from(merged.values());
        if (list.length > 0) {
          setWarehouses(list);
          setSelectedWh(list[0].id);
        } else {
          setLoading(false);
        }
      })
      .catch(() => {
        notify.error("Could not load warehouses and stores.");
        setLoading(false);
      });
  }, []);

  async function loadLocationItems(whId: string) {
    if (!whId) return;
    try {
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(whId)}/items`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      const body = (await res.json().catch(() => null)) as { data?: StoreCatalogItem[] } | null;
      setStoreItems(Array.isArray(body?.data) ? body.data : []);
    } catch {
      // non-fatal
    }
  }

  function mapBatchRow(r: any, forceRecalled = false): BatchRow {
    const exp = r.expiry_date ?? r.expires_at ?? null;
    const rawDays =
      typeof r.days_to_expiry === "number"
        ? r.days_to_expiry
        : typeof r.days_left === "number"
          ? r.days_left
          : undefined;
    const { days, bucket: computed } = computeBucket(exp, rawDays);
    const st = String(r.status ?? (forceRecalled ? "recalled" : "active")).toLowerCase();
    const isRecalled = forceRecalled || st === "recalled";
    return {
      id: String(r.id ?? `${r.store_item_id}-${r.batch_number}`),
      store_item_id: String(r.store_item_id ?? r.item_id ?? ""),
      product_name: String(r.product_name ?? r.item_name ?? r.name ?? "Product"),
      sku: String(r.sku ?? ""),
      batch_number: String(r.batch_number ?? r.batch_code ?? "BATCH"),
      status: st,
      mfg_date: r.manufacturing_date ?? r.mfg_date ?? null,
      expiry_date: exp,
      recalled_at: r.recalled_at ?? null,
      recall_reason: r.recall_reason ?? null,
      markdown_price_paise:
        r.markdown_price_paise != null ? Number(r.markdown_price_paise) : null,
      markdown_pct: r.markdown_pct != null ? Number(r.markdown_pct) : null,
      qty_remaining: Number(r.qty_remaining ?? r.on_hand ?? r.qty ?? 0),
      unit_cost_paise: Number(r.unit_cost_paise ?? r.cost_paise ?? 0),
      days_to_expiry: days,
      bucket: isRecalled ? "recalled" : computed,
    };
  }

  async function loadBatches(whId: string) {
    if (!whId) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/reports/v2/expiry?store_id=${encodeURIComponent(whId)}&include_recalled=1`,
        {
          credentials: "include",
          headers: { Accept: "application/json" },
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not load batch & expiry ledger.");
        setBatches([]);
        setRecalledBatches([]);
        return;
      }
      const rows = body?.data?.rows ?? body?.data?.batches ?? body?.data ?? [];
      const rawRecalled = Array.isArray(body?.data?.recalled_batches)
        ? body.data.recalled_batches
        : [];

      const activeMapped: BatchRow[] = [];
      const recalledById = new Map<string, BatchRow>();

      for (const rec of rawRecalled) {
        const mapped = mapBatchRow(rec, true);
        recalledById.set(mapped.id, mapped);
      }

      if (Array.isArray(rows)) {
        const inactiveStatuses = new Set(["quarantined", "depleted", "written_off"]);
        for (const r of rows) {
          const st = String(r.status ?? "active").toLowerCase();
          if (st === "recalled") {
            const mapped = mapBatchRow(r, true);
            recalledById.set(mapped.id, mapped);
            continue;
          }
          if (inactiveStatuses.has(st)) continue;
          const qtyRem = Number(r.qty_remaining ?? r.on_hand ?? r.qty ?? 0);
          if (qtyRem <= 0) continue;
          activeMapped.push(mapBatchRow(r, false));
        }
      }

      // Sort FEFO (First Expired, First Out)
      activeMapped.sort((a, b) => (a.days_to_expiry ?? 99999) - (b.days_to_expiry ?? 99999));
      const recalledList = Array.from(recalledById.values()).sort((a, b) =>
        String(b.recalled_at || "").localeCompare(String(a.recalled_at || "")),
      );
      setBatches(activeMapped);
      setRecalledBatches(recalledList);
    } catch {
      notify.error("Network error while loading batch & expiry ledger.");
      setBatches([]);
      setRecalledBatches([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (selectedWh) {
      void loadBatches(selectedWh);
      void loadLocationItems(selectedWh);
    }
  }, [selectedWh]);

  const counts = useMemo(
    () => ({
      expired: batches.filter((b) => b.bucket === "expired").length,
      critical7: batches.filter((b) => b.bucket === "critical_7d").length,
      warn30: batches.filter((b) => b.bucket === "warning_30d").length,
      healthy: batches.filter((b) => b.bucket === "healthy" || b.bucket === "upcoming_90d").length,
      recalled: recalledBatches.length,
    }),
    [batches, recalledBatches],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const source = bucket === "recalled" ? recalledBatches : batches;
    return source.filter((b) => {
      if (bucket !== "all" && bucket !== "recalled" && b.bucket !== bucket) return false;
      if (!q) return true;
      return (
        b.product_name.toLowerCase().includes(q) ||
        b.sku.toLowerCase().includes(q) ||
        b.batch_number.toLowerCase().includes(q) ||
        (b.recall_reason ?? "").toLowerCase().includes(q)
      );
    });
  }, [batches, recalledBatches, bucket, search]);

  async function handleAddBatch(e: FormEvent) {
    e.preventDefault();
    if (!addItemId || !addBatchNo.trim() || addingBatch) {
      notify.error("Select a product and enter a Batch #.");
      return;
    }
    const qtyNum = Number(addQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      notify.error("Enter a valid positive quantity.");
      return;
    }
    setAddingBatch(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/inventory/items/${encodeURIComponent(addItemId)}/batches`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          batch_number: addBatchNo.trim(),
          manufacturing_date: addMfgDate || null,
          expiry_date: addExpDate || null,
          qty: qtyNum,
          cost_paise: addCostRs.trim() ? Math.round(Number(addCostRs) * 100) : null,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not add batch.");
        return;
      }
      notify.success(`Batch ${addBatchNo.trim()} created & stock synced.`);
      setAddModalOpen(false);
      setAddItemId("");
      setAddBatchNo("");
      setAddMfgDate("");
      setAddExpDate("");
      setAddQty("");
      setAddCostRs("");
      if (selectedWh) await loadBatches(selectedWh);
    } catch {
      notify.error("Network error while creating batch.");
    } finally {
      setAddingBatch(false);
    }
  }

  async function handleWriteOff() {
    if (!writeOffTarget || !selectedWh || writingOff) return;
    if (!writeOffTarget.store_item_id) {
      notify.error("Batch is missing a linked store item ID. Refresh the page and try again.");
      return;
    }
    const qty = Number(writeOffQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      notify.error("Enter a positive quantity to write off.");
      return;
    }
    if (qty > writeOffTarget.qty_remaining + 0.0001) {
      notify.error(`Quantity cannot exceed remaining batch stock (${writeOffTarget.qty_remaining}).`);
      return;
    }
    setWritingOff(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/stores/${selectedWh}/adjustments`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          store_item_id: writeOffTarget.store_item_id,
          batch_id: writeOffTarget.id,
          qty_delta: -Math.abs(qty),
          adjustment_type: "waste",
          reason_code: "expired",
          notes: writeOffReason.trim() || "Expired stock write-off",
          reason: `Expiry write-off (${writeOffTarget.batch_number}): ${writeOffReason.trim() || "Expired stock write-off"}`,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        const targetId = writeOffTarget.id;
        const targetBatchNo = writeOffTarget.batch_number;
        const nextRemaining = Math.max(0, Number((writeOffTarget.qty_remaining - qty).toFixed(3)));
        setBatches((prev) =>
          nextRemaining <= 0.0001
            ? prev.filter((item) => item.id !== targetId)
            : prev.map((item) => (item.id === targetId ? { ...item, qty_remaining: nextRemaining } : item)),
        );
        setWriteOffTarget(null);
        notify.success(`Wrote off ${qty} units from batch ${targetBatchNo}.`);
        await loadBatches(selectedWh);
      } else {
        notify.error(body?.error?.message ?? body?.message ?? "Could not post batch write-off.");
      }
    } catch {
      notify.error("Network error while posting batch write-off. Please try again.");
    } finally {
      setWritingOff(false);
    }
  }

  async function handleRecall() {
    if (!recallTarget || recalling || !recallReason.trim()) return;
    setRecalling(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/inventory/batches/${recallTarget.id}/recall`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({ reason: recallReason.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        const targetId = recallTarget.id;
        const targetBatchNo = recallTarget.batch_number;
        setRecallTarget(null);
        setBatches((prev) => prev.filter((item) => item.id !== targetId));
        notify.success(`Batch ${targetBatchNo} recalled & quarantined from sale.`);
        if (selectedWh) {
          await loadBatches(selectedWh);
        }
      } else {
        notify.error(body?.error?.message ?? body?.message ?? "Could not recall batch.");
      }
    } catch {
      notify.error("Network error while recalling batch. Please try again.");
    } finally {
      setRecalling(false);
    }
  }

  async function handleApplyMarkdown(clear = false) {
    if (!markdownTarget || applyingMarkdown) return;
    const payload: Record<string, unknown> = clear
      ? { clear: true }
      : markdownMode === "pct"
        ? { markdown_pct: Number(markdownPct) }
        : { markdown_price_paise: Math.round(Number(markdownPriceRs) * 100) };

    if (!clear) {
      if (markdownMode === "pct" && (!Number.isFinite(Number(markdownPct)) || Number(markdownPct) <= 0 || Number(markdownPct) >= 100)) {
        notify.error("Enter a clearance discount between 1% and 99%.");
        return;
      }
      if (markdownMode === "price" && (!Number.isFinite(Number(markdownPriceRs)) || Number(markdownPriceRs) <= 0)) {
        notify.error("Enter a positive clearance price (₹).");
        return;
      }
    }

    setApplyingMarkdown(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/inventory/batches/${markdownTarget.id}/markdown`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not update batch clearance markdown.");
        return;
      }
      notify.success(
        clear
          ? `Cleared markdown on batch ${markdownTarget.batch_number}.`
          : `Applied near-expiry clearance markdown on batch ${markdownTarget.batch_number}.`,
      );
      setMarkdownTarget(null);
      if (selectedWh) await loadBatches(selectedWh);
    } catch {
      notify.error("Network error while applying markdown.");
    } finally {
      setApplyingMarkdown(false);
    }
  }

  const selectedAddItem = useMemo(
    () => storeItems.find((i) => i.id === addItemId) ?? null,
    [storeItems, addItemId],
  );

  function openEditModal(b: BatchRow) {
    setEditTarget(b);
    setEditBatchNo(b.batch_number || "");
    setEditMfgDate(b.mfg_date ? String(b.mfg_date).slice(0, 10) : "");
    setEditExpDate(b.expiry_date ? String(b.expiry_date).slice(0, 10) : "");
    setEditCostRs(b.unit_cost_paise ? (b.unit_cost_paise / 100).toFixed(2) : "");
  }

  async function handleMarkExpired(b: BatchRow) {
    if (expiringBatchId) return;
    const confirmed = await confirmAction({
      title: `Mark batch ${b.batch_number} as expired?`,
      message: `This marks ${b.product_name} (${b.batch_number}, ${b.qty_remaining} remaining) as expired and blocks it from POS & Online FEFO allocation.`,
      confirmLabel: "Mark Expired",
      tone: "danger",
    });
    if (!confirmed) return;

    setExpiringBatchId(b.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/inventory/batches/${encodeURIComponent(b.id)}/mark-expired`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not mark batch expired.");
        return;
      }
      notify.success(`Batch ${b.batch_number} marked as expired.`);
      if (selectedWh) await loadBatches(selectedWh);
    } catch {
      notify.error("Network error while marking batch expired.");
    } finally {
      setExpiringBatchId(null);
    }
  }

  async function handleSaveEditBatch(e: FormEvent) {
    e.preventDefault();
    if (!editTarget || savingEdit || !editBatchNo.trim()) return;
    setSavingEdit(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/inventory/batches/${encodeURIComponent(editTarget.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          batch_number: editBatchNo.trim(),
          manufacturing_date: editMfgDate || null,
          expiry_date: editExpDate || null,
          cost_paise: editCostRs.trim() ? Math.max(0, Math.round(Number(editCostRs) * 100)) : null,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not update batch details.");
        return;
      }
      notify.success(`Updated batch ${editBatchNo.trim()}.`);
      setEditTarget(null);
      if (selectedWh) await loadBatches(selectedWh);
    } catch {
      notify.error("Network error while updating batch.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleReleaseQuarantine(e: FormEvent) {
    e.preventDefault();
    if (!releaseTarget || releasing || !releaseReason.trim()) return;
    setReleasing(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(
        `/api/v1/inventory/batches/${encodeURIComponent(releaseTarget.id)}/unrecall`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({ reason: releaseReason.trim() }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not release batch from quarantine.");
        return;
      }
      notify.success(`Batch ${releaseTarget.batch_number} released from quarantine and restored to active stock.`);
      setReleaseTarget(null);
      setReleaseReason("");
      if (selectedWh) await loadBatches(selectedWh);
    } catch {
      notify.error("Network error while releasing quarantine.");
    } finally {
      setReleasing(false);
    }
  }

  function handleExportCsv() {
    if (filtered.length === 0) return;
    const activeWh = warehouses.find((w) => w.id === selectedWh);
    const headers =
      bucket === "recalled"
        ? ["Product", "SKU", "Batch #", "Mfg Date", "Expiry Date", "Recall Reason", "Recalled At"]
        : [
            "FEFO Rank",
            "Product",
            "SKU",
            "Batch #",
            "Mfg Date",
            "Expiry Date",
            "Days to Expiry",
            "Qty Remaining",
            "Unit Cost (INR)",
            "Clearance Price (INR)",
            "Status",
          ];

    const rows = filtered.map((b, idx) =>
      bucket === "recalled"
        ? [
            b.product_name,
            b.sku,
            b.batch_number,
            b.mfg_date ? String(b.mfg_date).slice(0, 10) : "",
            b.expiry_date ? String(b.expiry_date).slice(0, 10) : "",
            b.recall_reason ?? "",
            b.recalled_at ?? "",
          ]
        : [
            idx + 1,
            b.product_name,
            b.sku,
            b.batch_number,
            b.mfg_date ? String(b.mfg_date).slice(0, 10) : "",
            b.expiry_date ? String(b.expiry_date).slice(0, 10) : "",
            b.days_to_expiry ?? "",
            b.qty_remaining,
            b.unit_cost_paise ? (b.unit_cost_paise / 100).toFixed(2) : "0.00",
            b.markdown_price_paise != null ? (b.markdown_price_paise / 100).toFixed(2) : "",
            b.bucket,
          ],
    );

    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `expiry-batches-${(activeWh?.code || "location").toLowerCase()}-${bucket}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Batch & Expiry Control"
        description="Track batch Mfg & Expiry dates, enforce FEFO pick order, apply 1-click near-expiry clearance markdowns, and audit quarantined recalls."
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey="expiry" />
            <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5">
              <Warehouse size={14} className="text-ink-2" />
              <select
                value={selectedWh}
                onChange={(e) => setSelectedWh(e.target.value)}
                className="bg-transparent text-xs font-medium text-ink focus:outline-none"
              >
                {warehouses.length === 0 && <option value="">No locations</option>}
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} {w.location_role === "warehouse" ? "(Warehouse)" : "(Store)"}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted disabled:opacity-45 cursor-pointer"
            >
              <Download size={14} />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
            >
              <Plus size={14} />
              Add Batch
            </button>
            <button
              type="button"
              onClick={() => void loadBatches(selectedWh)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        }
      />

      <HeaderKpiChips
        chips={[
          { label: "expired", value: counts.expired, tone: counts.expired > 0 ? "danger" : "neutral", icon: <PackageX size={13} /> },
          { label: "expiring ≤ 7 days", value: counts.critical7, tone: counts.critical7 > 0 ? "warn" : "neutral", icon: <AlertTriangle size={13} /> },
          { label: "expiring ≤ 30 days", value: counts.warn30, tone: counts.warn30 > 0 ? "info" : "neutral", icon: <CalendarClock size={13} /> },
          { label: "quarantined / recalled", value: counts.recalled, tone: counts.recalled > 0 ? "danger" : "neutral", icon: <ShieldAlert size={13} /> },
          { label: "healthy batches", value: counts.healthy, tone: "ok", icon: <CheckCircle2 size={13} /> },
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: `All Active (${batches.length})` },
              { id: "expired", label: `Expired (${counts.expired})` },
              { id: "critical_7d", label: `≤ 7 Days (${counts.critical7})` },
              { id: "warning_30d", label: `≤ 30 Days (${counts.warn30})` },
              { id: "upcoming_90d", label: "≤ 90 Days" },
              { id: "healthy", label: "Healthy" },
              { id: "recalled", label: `Quarantined / Recalled (${counts.recalled})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setBucket(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                bucket === t.id
                  ? t.id === "recalled"
                    ? "bg-rose-600 text-white"
                    : "bg-accent text-accent-ink"
                  : "bg-bg text-ink-2 hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search product, SKU, batch..."
            className="h-9 w-56 rounded-xl border border-line bg-bg pl-8 pr-3 text-xs text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
          />
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-10 text-center text-sm text-ink-2">
          Loading batch &amp; expiry ledger...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <CalendarClock className="mx-auto h-9 w-9 text-ink-3" />
          <h3 className="mt-3 text-sm font-semibold text-ink">
            {bucket === "recalled" ? "No recalled or quarantined batches" : "No batches in this bucket"}
          </h3>
          <p className="mt-1 text-xs text-ink-2">
            {bucket === "recalled"
              ? "Recalled batches are quarantined here with full recall audit metadata and blocked from POS & Online allocation."
              : "Batches received via GRN or added manually appear here sorted by FEFO priority."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-surface-muted/60 text-[11px] uppercase tracking-wider text-ink-2">
              <tr>
                <th className="px-4 py-3 font-semibold">{bucket === "recalled" ? "#" : "FEFO Rank"}</th>
                <th className="px-4 py-3 font-semibold">Product &amp; SKU</th>
                <th className="px-4 py-3 font-semibold">Batch #</th>
                <th className="px-4 py-3 font-semibold">Mfg Date</th>
                <th className="px-4 py-3 font-semibold">Expiry Date</th>
                {bucket === "recalled" ? (
                  <>
                    <th className="px-4 py-3 font-semibold">Recall Reason</th>
                    <th className="px-4 py-3 font-semibold">Recalled At</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </>
                ) : (
                  <>
                    <th className="px-4 py-3 font-semibold">Qty &amp; Clearance</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.map((b, idx) => (
                <tr key={b.id} className="hover:bg-surface-muted/40">
                  <td className="px-4 py-3 font-mono text-[11px] text-ink-2">#{idx + 1}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-ink">{b.product_name}</div>
                    <div className="text-[11px] text-ink-2">{b.sku}</div>
                  </td>
                  <td className="px-4 py-3 font-mono font-medium text-ink">{b.batch_number}</td>
                  <td className="px-4 py-3 text-ink-2">
                    {b.mfg_date ? new Date(b.mfg_date).toLocaleDateString("en-IN") : "—"}
                  </td>
                  <td className="px-4 py-3 text-ink">
                    {b.expiry_date ? new Date(b.expiry_date).toLocaleDateString("en-IN") : "—"}
                    {bucket !== "recalled" && b.days_to_expiry !== null && (
                      <span
                        className={`ml-1.5 text-[11px] ${
                          b.days_to_expiry < 0
                            ? "font-semibold text-danger"
                            : b.days_to_expiry === 0
                              ? "font-semibold text-warn"
                              : "text-ink-2"
                        }`}
                      >
                        (
                        {b.days_to_expiry < 0
                          ? `${Math.abs(b.days_to_expiry)}d ago`
                          : b.days_to_expiry === 0
                            ? "Expires today"
                            : `in ${b.days_to_expiry}d`}
                        )
                      </span>
                    )}
                  </td>
                  {bucket === "recalled" ? (
                    <>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                          <ShieldAlert size={11} />
                          {b.recall_reason || "Quarantined / Recalled"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-ink-2">
                        {b.recalled_at ? new Date(b.recalled_at).toLocaleString("en-IN") : "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setReleaseTarget(b);
                            setReleaseReason("");
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer dark:border-emerald-700/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                        >
                          <ShieldCheck size={12} /> Release Quarantine
                        </button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink tabular-nums">{b.qty_remaining}</div>
                        {b.markdown_price_paise != null ? (
                          <div className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            <Percent size={10} />
                            Clearance {formatInr(b.markdown_price_paise)}
                            {b.markdown_pct ? ` (${b.markdown_pct}% off)` : ""}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          status={
                            b.bucket === "expired"
                              ? "expired"
                              : b.bucket === "critical_7d"
                                ? "expiring_soon"
                                : b.bucket === "warning_30d"
                                  ? "in_transit"
                                  : "active"
                          }
                          label={
                            b.bucket === "expired"
                              ? "Expired"
                              : b.bucket === "critical_7d"
                                ? b.days_to_expiry === 0
                                  ? "Expires Today"
                                  : "FEFO Urgent"
                                : b.bucket === "warning_30d"
                                  ? "Near Expiry"
                                  : b.bucket === "upcoming_90d"
                                    ? "≤ 90 Days"
                                    : "Healthy"
                          }
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(b)}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg px-2.5 py-1 text-[11px] font-medium text-ink hover:border-accent/40 hover:text-accent cursor-pointer"
                          >
                            <Pencil size={11} /> Edit
                          </button>
                          {(b.bucket === "expired" || (b.days_to_expiry !== null && b.days_to_expiry <= 0)) &&
                          b.status !== "expired" ? (
                            <button
                              type="button"
                              disabled={expiringBatchId === b.id}
                              onClick={() => void handleMarkExpired(b)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer dark:border-rose-700/60 dark:bg-rose-950/50 dark:text-rose-300"
                            >
                              <ClockAlert size={11} /> Mark Expired
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => {
                              setMarkdownTarget(b);
                              setMarkdownMode(b.markdown_price_paise ? "price" : "pct");
                              setMarkdownPct(b.markdown_pct ? String(b.markdown_pct) : "25");
                              setMarkdownPriceRs(
                                b.markdown_price_paise
                                  ? (b.markdown_price_paise / 100).toFixed(2)
                                  : "",
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent-soft/60 px-2.5 py-1 text-[11px] font-semibold text-accent hover:opacity-90 cursor-pointer"
                          >
                            <Percent size={11} /> Markdown
                          </button>
                          <Link
                            href={`/inventory/damages?store_id=${encodeURIComponent(selectedWh)}&item_id=${encodeURIComponent(b.store_item_id)}&batch_id=${encodeURIComponent(b.id)}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300"
                          >
                            <RotateCcw size={11} /> Return to Supplier
                          </Link>
                          <button
                            type="button"
                            onClick={() => {
                              setRecallTarget(b);
                              setRecallReason("Manufacturer safety recall");
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-warn/40 bg-warn-soft/50 px-2.5 py-1 text-[11px] font-medium text-warn hover:opacity-90 cursor-pointer"
                          >
                            <AlertTriangle size={12} /> Recall
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setWriteOffTarget(b);
                              setWriteOffQty(String(b.qty_remaining));
                              setWriteOffReason("Expired stock write-off");
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-danger/40 bg-danger-soft/50 px-2.5 py-1 text-[11px] font-medium text-danger hover:opacity-90 cursor-pointer"
                          >
                            <Trash2 size={12} /> Write Off
                          </button>
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* + Add Batch Modal */}
      <Modal
        open={addModalOpen}
        onClose={() => {
          if (!addingBatch) setAddModalOpen(false);
        }}
        title="Add Stock Batch"
        eyebrow="MANUAL BATCH RECEIPT"
        description="Creates a tracked batch and atomically posts its stock layer into the store ledger."
        icon={<Plus size={16} />}
        tone="brand"
        size="md"
      >
        <form onSubmit={(e) => void handleAddBatch(e)} className="space-y-4">
          <label className="block text-xs font-semibold text-ink">
            Product *
            <select
              required
              value={addItemId}
              onChange={(e) => {
                const id = e.target.value;
                setAddItemId(id);
                const matched = storeItems.find((x) => x.id === id);
                if (matched) {
                  if (matched.cost_paise) setAddCostRs((matched.cost_paise / 100).toFixed(2));
                  if (addMfgDate && matched.shelf_life_value) {
                    const exp = computeExpiryIso(addMfgDate, matched.shelf_life_value, matched.shelf_life_unit);
                    if (exp) setAddExpDate(exp);
                  }
                }
              }}
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            >
              <option value="">Select product in this location...</option>
              {storeItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.sku})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Batch # *
              <input
                required
                value={addBatchNo}
                onChange={(e) => setAddBatchNo(e.target.value)}
                placeholder="e.g. BT-2026-09"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
              />
            </label>

            <label className="block text-xs font-semibold text-ink">
              Quantity *
              <input
                required
                type="number"
                step="any"
                min="0.001"
                value={addQty}
                onChange={(e) => setAddQty(e.target.value)}
                placeholder="e.g. 50"
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="text-xs font-semibold text-ink">
              <span className="mb-1 block">Mfg Date</span>
              <DatePicker
                value={addMfgDate}
                onChange={(iso) => {
                  setAddMfgDate(iso);
                  if (selectedAddItem?.shelf_life_value) {
                    const exp = computeExpiryIso(
                      iso,
                      selectedAddItem.shelf_life_value,
                      selectedAddItem.shelf_life_unit,
                    );
                    if (exp) setAddExpDate(exp);
                  }
                }}
                placeholder="Select Mfg Date"
              />
            </div>

            <div className="text-xs font-semibold text-ink">
              <span className="mb-1 flex items-center justify-between">
                <span>Expiry Date</span>
                {selectedAddItem?.shelf_life_value ? (
                  <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                    Shelf life: {selectedAddItem.shelf_life_value} {selectedAddItem.shelf_life_unit || "days"}
                  </span>
                ) : null}
              </span>
              <DatePicker
                value={addExpDate}
                onChange={setAddExpDate}
                placeholder="Select Expiry Date"
              />
            </div>
          </div>

          <label className="block text-xs font-semibold text-ink">
            Unit Cost (₹) — powers FIFO Valuation
            <input
              type="number"
              step="0.01"
              min="0"
              value={addCostRs}
              onChange={(e) => setAddCostRs(e.target.value)}
              placeholder="Optional — defaults to item purchase cost"
              className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent"
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <button
              type="button"
              disabled={addingBatch}
              onClick={() => setAddModalOpen(false)}
              className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={addingBatch}
              className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer disabled:opacity-50"
            >
              {addingBatch ? "Saving Batch..." : "Create Batch"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Near-Expiry Clearance Markdown Modal */}
      <Modal
        open={Boolean(markdownTarget)}
        onClose={() => {
          if (!applyingMarkdown) setMarkdownTarget(null);
        }}
        title={markdownTarget ? `Near-Expiry Markdown — ${markdownTarget.batch_number}` : "Batch Markdown"}
        eyebrow="CLEARANCE PRICING"
        description={
          markdownTarget
            ? `Apply an immediate clearance discount on ${markdownTarget.product_name} (${markdownTarget.qty_remaining} units remaining) to recover value before expiry.`
            : undefined
        }
        icon={<Percent size={16} />}
        headerBadge={markdownTarget?.batch_number}
        tone="info"
        size="sm"
      >
        {markdownTarget ? (
          <div className="space-y-4">
            <div className="inline-flex w-full rounded-xl border border-line bg-bg p-1">
              <button
                type="button"
                onClick={() => setMarkdownMode("pct")}
                className={`flex-1 cursor-pointer rounded-lg py-1.5 text-xs font-semibold transition ${
                  markdownMode === "pct" ? "bg-surface text-ink shadow-2xs" : "text-ink-2"
                }`}
              >
                % Discount Off
              </button>
              <button
                type="button"
                onClick={() => setMarkdownMode("price")}
                className={`flex-1 cursor-pointer rounded-lg py-1.5 text-xs font-semibold transition ${
                  markdownMode === "price" ? "bg-surface text-ink shadow-2xs" : "text-ink-2"
                }`}
              >
                Fixed Clearance ₹
              </button>
            </div>

            {markdownMode === "pct" ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {["15", "25", "35", "50"].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setMarkdownPct(pct)}
                      className={`h-8 cursor-pointer rounded-lg border px-3 text-xs font-semibold transition ${
                        markdownPct === pct
                          ? "border-accent bg-accent text-accent-ink"
                          : "border-line bg-bg text-ink hover:border-accent/40"
                      }`}
                    >
                      {pct}% Off
                    </button>
                  ))}
                </div>
                <label className="block text-xs font-semibold text-ink">
                  Custom Discount %
                  <input
                    type="number"
                    min="1"
                    max="99"
                    step="0.5"
                    value={markdownPct}
                    onChange={(e) => setMarkdownPct(e.target.value)}
                    className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
            ) : (
              <label className="block text-xs font-semibold text-ink">
                Clearance Selling Price (₹)
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={markdownPriceRs}
                  onChange={(e) => setMarkdownPriceRs(e.target.value)}
                  placeholder="e.g. 49.00"
                  className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            )}

            <div className="flex items-center justify-between rounded-xl border border-line bg-bg/60 px-3 py-2.5 text-xs">
              <span className="text-ink-2">Need clearance shelf stickers?</span>
              <Link
                href="/products/labels"
                className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
              >
                <Printer size={12} /> Print Clearance Label →
              </Link>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              {markdownTarget.markdown_price_paise != null ? (
                <button
                  type="button"
                  disabled={applyingMarkdown}
                  onClick={() => void handleApplyMarkdown(true)}
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
                >
                  Clear Markdown
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={applyingMarkdown}
                  onClick={() => setMarkdownTarget(null)}
                  className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={applyingMarkdown}
                  onClick={() => void handleApplyMarkdown(false)}
                  className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer disabled:opacity-50"
                >
                  {applyingMarkdown ? "Applying..." : "Apply Markdown"}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Write-off Modal */}
      <Modal
        open={Boolean(writeOffTarget)}
        onClose={() => {
          if (!writingOff) setWriteOffTarget(null);
        }}
        closeOnBackdrop={!writingOff}
        closeOnEscape={!writingOff}
        title={writeOffTarget ? `Write Off Batch ${writeOffTarget.batch_number}` : "Write Off Batch"}
        eyebrow="EXPIRY WRITE-OFF"
        description={
          writeOffTarget
            ? `Deducts expired or unsellable stock for ${writeOffTarget.product_name} from the warehouse ledger.`
            : undefined
        }
        icon={<Trash2 size={16} />}
        headerBadge={writeOffTarget?.batch_number}
        tone="danger"
        size="sm"
      >
        {writeOffTarget ? (
          <div className="space-y-4">
            <label className="block text-xs font-medium text-ink">
              Quantity to Write Off (max {writeOffTarget.qty_remaining})
              <input
                type="number"
                min="0.001"
                step="any"
                max={writeOffTarget.qty_remaining}
                value={writeOffQty}
                onChange={(e) => setWriteOffQty(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-medium text-ink">
              Reason
              <input
                type="text"
                value={writeOffReason}
                onChange={(e) => setWriteOffReason(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                disabled={writingOff}
                onClick={() => setWriteOffTarget(null)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={writingOff}
                onClick={() => void handleWriteOff()}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {writingOff ? "Writing off..." : "Confirm Write-Off"}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Recall Modal */}
      <Modal
        open={Boolean(recallTarget)}
        onClose={() => {
          if (!recalling) setRecallTarget(null);
        }}
        closeOnBackdrop={!recalling}
        closeOnEscape={!recalling}
        title={recallTarget ? `Recall Batch ${recallTarget.batch_number}` : "Recall Batch"}
        eyebrow="BATCH QUARANTINE"
        description={
          recallTarget
            ? `Quarantines batch ${recallTarget.batch_number} (${recallTarget.product_name}) and immediately blocks it from POS billing, online store allocation, and FEFO picking.`
            : undefined
        }
        icon={<AlertTriangle size={16} />}
        headerBadge={recallTarget?.batch_number}
        tone="warning"
        size="sm"
      >
        {recallTarget ? (
          <div className="space-y-4">
            <label className="block text-xs font-medium text-ink">
              Recall Reason *
              <input
                type="text"
                value={recallReason}
                onChange={(e) => setRecallReason(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                disabled={recalling}
                onClick={() => setRecallTarget(null)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={recalling || !recallReason.trim()}
                onClick={() => void handleRecall()}
                className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                {recalling ? "Recalling..." : "Confirm Batch Recall"}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Edit Batch Modal (PATCH /api/v1/inventory/batches/{batch}) */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => {
          if (!savingEdit) setEditTarget(null);
        }}
        closeOnBackdrop={!savingEdit}
        closeOnEscape={!savingEdit}
        title={editTarget ? `Edit Batch ${editTarget.batch_number}` : "Edit Batch"}
        eyebrow="BATCH CORRECTION"
        description={
          editTarget
            ? `Update Batch #, manufacturing/expiry dates, or unit cost for ${editTarget.product_name} (${editTarget.sku}).`
            : undefined
        }
        icon={<Pencil size={16} />}
        headerBadge={editTarget?.batch_number}
        tone="brand"
        size="md"
      >
        {editTarget ? (
          <form onSubmit={(e) => void handleSaveEditBatch(e)} className="space-y-4">
            <label className="block text-xs font-semibold text-ink">
              Batch # *
              <input
                required
                value={editBatchNo}
                onChange={(e) => setEditBatchNo(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="text-xs font-semibold text-ink">
                <span className="mb-1 block">Mfg Date</span>
                <DatePicker
                  value={editMfgDate}
                  onChange={setEditMfgDate}
                  placeholder="Select Mfg Date"
                />
              </div>
              <div className="text-xs font-semibold text-ink">
                <span className="mb-1 block">Expiry Date</span>
                <DatePicker
                  value={editExpDate}
                  onChange={setEditExpDate}
                  placeholder="Select Expiry Date"
                />
              </div>
            </div>

            <label className="block text-xs font-semibold text-ink">
              Unit Cost (₹)
              <input
                type="number"
                step="0.01"
                min="0"
                value={editCostRs}
                onChange={(e) => setEditCostRs(e.target.value)}
                placeholder="e.g. 120.00"
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent"
              />
            </label>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditTarget(null)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit || !editBatchNo.trim()}
                className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer disabled:opacity-50"
              >
                {savingEdit ? "Saving..." : "Save Batch Changes"}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Release Quarantine Modal (POST /api/v1/inventory/batches/{batch}/unrecall) */}
      <Modal
        open={Boolean(releaseTarget)}
        onClose={() => {
          if (!releasing) setReleaseTarget(null);
        }}
        closeOnBackdrop={!releasing}
        closeOnEscape={!releasing}
        title={releaseTarget ? `Release Quarantine — ${releaseTarget.batch_number}` : "Release Quarantine"}
        eyebrow="QA RELEASE & UNRECALL"
        description={
          releaseTarget
            ? `Restores batch ${releaseTarget.batch_number} (${releaseTarget.product_name}) back to active sellable inventory and logs an audit reason.`
            : undefined
        }
        icon={<ShieldCheck size={16} />}
        headerBadge={releaseTarget?.batch_number}
        tone="success"
        size="sm"
      >
        {releaseTarget ? (
          <form onSubmit={(e) => void handleReleaseQuarantine(e)} className="space-y-4">
            <label className="block text-xs font-medium text-ink">
              Release Reason *
              <textarea
                required
                rows={3}
                value={releaseReason}
                onChange={(e) => setReleaseReason(e.target.value)}
                placeholder="e.g. QA lab re-inspection passed; recall lifted by supplier notice #QA-2026-44"
                className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                disabled={releasing}
                onClick={() => setReleaseTarget(null)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={releasing || !releaseReason.trim()}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {releasing ? "Releasing..." : "Confirm Release"}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
