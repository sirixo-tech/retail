"use client";

import { todayDateIST } from "@selfx/types";
import { confirmAction, DatePicker, DateRangePicker, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Ban,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Store,
  Trash2,
  Truck,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRealtimeTopic } from "@/app/lib/use-realtime-sse";
import { InventoryFeatureGuideButton } from "./inventory-feature-guide";
import { IconActionButton } from "./procurement/icon-action-button";

type StoreOption = { id: string; name: string; type?: string };
type SupplierOption = { id: string; name: string };
type BatchOpt = {
  id: string;
  batch_number: string;
  expiry_date?: string | null;
  qty_remaining: number;
};

type ProductOption = {
  id: string;
  name?: string;
  name_override?: string;
  sku?: string;
  on_hand?: number;
  stock?: number;
  cost_paise?: number;
  batches?: BatchOpt[];
};

type PoOption = {
  id: string;
  number: string;
  status: string;
  lifecycle_stage?: string | null;
  supplier_id?: string | null;
  supplier_name?: string | null;
  store_id?: string | null;
  store_name?: string | null;
  created_at: string;
  total_paise?: number;
};

type DeliveredPoSummary = {
  id: string;
  number: string;
  supplier_id?: string | null;
  supplier_name?: string | null;
  store_id?: string | null;
  store_name?: string | null;
  status?: string;
};

type DeliveredPoLine = {
  rowKey: string;
  store_item_id: string;
  product_name: string;
  sku?: string | null;
  batch_id?: string | null;
  batch_number?: string | null;
  expiry_date?: string | null;
  goods_receipt_id?: string | null;
  grn_number?: string | null;
  received_qty: number;
  already_claimed_qty: number;
  claimable_qty: number;
  unit_cost_paise: number;
  damaged_qty: number;
};

type DamageRow = {
  id: string;
  return_number?: string;
  reference_no?: string;
  supplier_name?: string;
  store_name?: string;
  item_name?: string;
  sku?: string;
  request_type?: string;
  resolution_type?: string;
  status: string;
  qty: number;
  unit_cost_paise?: number;
  total_paise?: number;
  debit_note_number?: string | null;
  purchase_order_id?: string | null;
  po_number?: string | null;
  goods_receipt_id?: string | null;
  grn_number?: string | null;
  reason?: string;
  notes?: string;
  created_at: string;
};

const ELIGIBLE_PO_STATUSES = new Set([
  "received",
  "fully_received",
  "partially_received",
  "payment_clearance",
  "delivered",
  "ordered",
  "sent",
  "dispatched",
  "completed",
  "closed",
]);

type DamageDraftLine = {
  store_item_id: string;
  name: string;
  sku: string;
  stock: number;
  qty: number;
  unit_cost_paise: number;
  batch_id?: string;
  batches?: BatchOpt[];
};

type DamageResolutionKind = "return" | "replacement" | "internal_spoilage";

type RetailerReturnStatus =
  | "dispatched_back"
  | "replacement_received"
  | "debit_note_issued"
  | "resolved"
  | "rejected";

const STATUS_LABELS: Record<string, string> = {
  requested: "Requested",
  written_off: "Written Off (Internal Spoilage)",
  supplier_acknowledged: "Supplier Acknowledged",
  pickup_scheduled: "Pickup Scheduled",
  dispatched_back: "Dispatched Back",
  replacement_dispatched: "Replacement Dispatched",
  replacement_received: "Replacement Received",
  debit_note_issued: "Debit Note Issued",
  resolved: "Resolved",
  rejected: "Rejected",
};

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function normalizeRequestType(d: Pick<DamageRow, "request_type" | "resolution_type">): DamageResolutionKind {
  const raw = String(d.request_type || d.resolution_type || "return").toLowerCase();
  if (raw === "internal_spoilage") return "internal_spoilage";
  return raw === "replacement" ? "replacement" : "return";
}

function statusPillClasses(status: string): string {
  switch ((status || "requested").toLowerCase()) {
    case "resolved":
    case "replacement_received":
    case "debit_note_issued":
      return "bg-ok-soft text-ok";
    case "rejected":
    case "written_off":
      return "bg-danger-soft text-danger";
    case "dispatched_back":
    case "replacement_dispatched":
    case "pickup_scheduled":
    case "supplier_acknowledged":
      return "bg-info-soft text-info";
    default:
      return "bg-warn-soft text-warn";
  }
}

export function DamagesWorkspace({
  breadcrumb = "Inventory / Damages & Returns",
  defaultStoreId,
}: {
  breadcrumb?: string;
  defaultStoreId?: string;
}) {
  const [tab, setTab] = useState<"create" | "list">("list");
  const [studioMode, setStudioMode] = useState<"po_return" | "in_store_spoilage">("po_return");
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PoOption[]>([]);
  const [damages, setDamages] = useState<DamageRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Mode 1: PO-Driven Return / Replacement state
  const [selectedPoId, setSelectedPoId] = useState("");
  const [poSearchQuery, setPoSearchQuery] = useState("");
  const [loadingDeliveredLines, setLoadingDeliveredLines] = useState(false);
  const [selectedPoInfo, setSelectedPoInfo] = useState<DeliveredPoSummary | null>(null);
  const [deliveredLines, setDeliveredLines] = useState<DeliveredPoLine[]>([]);
  const [poResolution, setPoResolution] = useState<"return" | "replacement">("return");
  const [showNonPoFallback, setShowNonPoFallback] = useState(false);

  // Shared & Mode 2 (In-Store Spoilage / Non-PO) form state
  const [date, setDate] = useState(() => todayDateIST());
  const [storeId, setStoreId] = useState(defaultStoreId || "");
  const [segregateFromSellable, setSegregateFromSellable] = useState(true);
  const [note, setNote] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [productResults, setProductResults] = useState<ProductOption[]>([]);
  const [lines, setLines] = useState<DamageDraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // List filters
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [filterStore, setFilterStore] = useState("");
  const [filterSupplier, setFilterSupplier] = useState("");
  const [filterResolution, setFilterResolution] = useState<"" | DamageResolutionKind>("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterSearch, setFilterSearch] = useState("");

  const resolutionCounts = useMemo(() => {
    let returns = 0;
    let replacements = 0;
    let spoilage = 0;
    for (const d of damages) {
      const k = normalizeRequestType(d);
      if (k === "replacement") replacements++;
      else if (k === "internal_spoilage") spoilage++;
      else returns++;
    }
    return { all: damages.length, returns, replacements, spoilage };
  }, [damages]);

  const filteredDamages = useMemo(() => {
    return damages.filter((d) => {
      const day = String(d.created_at || "").slice(0, 10);
      if (filterFrom && day < filterFrom) return false;
      if (filterTo && day > filterTo) return false;
      if (filterStore && (d.store_name || "") !== filterStore) return false;
      if (filterSupplier && (d.supplier_name || "") !== filterSupplier) return false;
      if (filterResolution && normalizeRequestType(d) !== filterResolution) return false;
      if (filterStatus && (d.status || "requested") !== filterStatus) return false;
      if (filterSearch.trim()) {
        const q = filterSearch.toLowerCase();
        return (
          (d.return_number || "").toLowerCase().includes(q) ||
          (d.reference_no || "").toLowerCase().includes(q) ||
          (d.debit_note_number || "").toLowerCase().includes(q) ||
          (d.po_number || "").toLowerCase().includes(q) ||
          (d.grn_number || "").toLowerCase().includes(q) ||
          (d.item_name || "").toLowerCase().includes(q) ||
          (d.sku || "").toLowerCase().includes(q) ||
          (d.supplier_name || "").toLowerCase().includes(q) ||
          (d.reason || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [
    damages,
    filterFrom,
    filterTo,
    filterStore,
    filterSupplier,
    filterResolution,
    filterStatus,
    filterSearch,
  ]);

  const filteredPurchaseOrders = useMemo(() => {
    const q = poSearchQuery.trim().toLowerCase();
    return purchaseOrders.filter((po) => {
      if (selectedPoId && po.id === selectedPoId) return true;
      if (!q) return true;
      return `${po.number} ${po.supplier_name ?? ""} ${po.store_name ?? ""} ${po.status ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [purchaseOrders, poSearchQuery, selectedPoId]);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [whRes, stRes, supRes, dmgRes, poRes] = await Promise.all([
          fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/suppliers", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/procurement/return-replacements", {
            credentials: "include",
            headers: { Accept: "application/json" },
          }),
          fetch("/api/v1/purchases?per_page=100", {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
        ]);
        const whJson = whRes.ok ? await whRes.json() : null;
        const stJson = stRes.ok ? await stRes.json() : null;
        const whList: StoreOption[] = Array.isArray(whJson?.data?.warehouses)
          ? whJson.data.warehouses
          : Array.isArray(whJson?.data)
            ? whJson.data
            : [];
        const stList: StoreOption[] = Array.isArray(stJson?.data?.stores)
          ? stJson.data.stores
          : Array.isArray(stJson?.data)
            ? stJson.data
            : [];
        const locMap = new Map<string, StoreOption>();
        for (const w of whList) locMap.set(w.id, { ...w, type: "warehouse" });
        for (const s of stList) if (!locMap.has(s.id)) locMap.set(s.id, { ...s, type: "store" });
        const mergedLocs = Array.from(locMap.values());
        setStores(mergedLocs);
        if (mergedLocs.length > 0) {
          setStoreId((prev) => prev || defaultStoreId || mergedLocs[0].id);
        }
        if (supRes.ok) {
          const j = await supRes.json();
          const list: SupplierOption[] = Array.isArray(j?.data) ? j.data : j?.data?.suppliers ?? [];
          setSuppliers(list);
        }
        if (dmgRes.ok) {
          const j = await dmgRes.json();
          const list: DamageRow[] = Array.isArray(j?.data) ? j.data : j?.data?.items ?? [];
          setDamages(list);
        } else if (!silent) {
          const j = await dmgRes.json().catch(() => null);
          notify.error(j?.error?.message || j?.message || "Could not load damage & return claims.");
        }
        if (poRes && poRes.ok) {
          const pj = await poRes.json().catch(() => null);
          const rawPos: PoOption[] = Array.isArray(pj?.data?.purchases)
            ? pj.data.purchases
            : Array.isArray(pj?.data)
              ? pj.data
              : [];
          const eligible = rawPos.filter((p) => {
            const st = String(p.status || "").toLowerCase();
            const ls = String(p.lifecycle_stage || "").toLowerCase();
            if (st === "cancelled" || ls === "cancelled") return false;
            return (
              ELIGIBLE_PO_STATUSES.has(st) ||
              ls === "payment_clearance" ||
              ls === "order_delivered" ||
              ls === "order_confirmed" ||
              ls === "delivery_date_set"
            );
          });
          setPurchaseOrders(eligible);
        }
      } catch {
        if (!silent) notify.error("Network error while loading damage & return records.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [defaultStoreId],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useRealtimeTopic(
    ["damage.updated"],
    () => {
      void loadData(true);
    },
    { debounceMs: 250 },
  );

  const loadDeliveredLinesForPo = useCallback(async (poId: string) => {
    if (!poId) {
      setSelectedPoInfo(null);
      setDeliveredLines([]);
      return;
    }
    setLoadingDeliveredLines(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/purchases/${encodeURIComponent(poId)}/delivered-lines`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const json = await res.json();
        const d = json?.data;
        const poMeta: DeliveredPoSummary | null = d?.purchase_order ?? null;
        setSelectedPoInfo(poMeta);
        if (poMeta?.store_id) setStoreId(String(poMeta.store_id));
        if (poMeta?.number) {
          setNote((prev) => (prev.trim() ? prev : `Damaged items reported against ${poMeta.number}`));
        }
        const rawLines: any[] = Array.isArray(d?.lines) ? d.lines : [];
        setDeliveredLines(
          rawLines.map((l, idx) => ({
            rowKey: `${l.store_item_id}:${l.batch_id ?? "nb"}:${l.goods_receipt_id ?? "ng"}:${idx}`,
            store_item_id: String(l.store_item_id),
            product_name: String(l.product_name || l.sku || "Item"),
            sku: l.sku ? String(l.sku) : null,
            batch_id: l.batch_id ? String(l.batch_id) : null,
            batch_number: l.batch_number ? String(l.batch_number) : null,
            expiry_date: l.expiry_date ? String(l.expiry_date) : null,
            goods_receipt_id: l.goods_receipt_id ? String(l.goods_receipt_id) : null,
            grn_number: l.grn_number ? String(l.grn_number) : null,
            received_qty: Number(l.received_qty ?? 0),
            already_claimed_qty: Number(l.already_claimed_qty ?? 0),
            claimable_qty: Math.max(0, Number(l.claimable_qty ?? 0)),
            unit_cost_paise: Math.max(0, Number(l.unit_cost_paise ?? 0)),
            damaged_qty: 0,
          })),
        );
      } else {
        // Fallback to PO detail so warehouse & supplier badges still populate cleanly
        const fallback = await fetch(`/api/v1/purchases/${encodeURIComponent(poId)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null);
        const fj = fallback?.ok ? await fallback.json().catch(() => null) : null;
        const po = fj?.data?.purchase ?? fj?.data ?? null;
        if (po) {
          setSelectedPoInfo({
            id: String(po.id),
            number: String(po.number || ""),
            supplier_id: po.supplier_id ? String(po.supplier_id) : null,
            supplier_name: po.supplier_name ? String(po.supplier_name) : null,
            store_id: po.store_id ? String(po.store_id) : null,
            store_name: po.store_name ? String(po.store_name) : null,
            status: po.status ? String(po.status) : "",
          });
          if (po.store_id) setStoreId(String(po.store_id));
        }
        setDeliveredLines([]);
      }
    } catch {
      notify.error("Could not load delivered items for the selected purchase order.");
      setDeliveredLines([]);
    } finally {
      setLoadingDeliveredLines(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedPoId) {
      setSelectedPoInfo(null);
      setDeliveredLines([]);
      return;
    }
    void loadDeliveredLinesForPo(selectedPoId);
  }, [selectedPoId, loadDeliveredLinesForPo]);

  // Support deep link ?po_id=... from Purchase Orders list
  useEffect(() => {
    if (typeof window === "undefined") return;
    const poParam = new URLSearchParams(window.location.search).get("po_id");
    if (!poParam) return;
    setTab("create");
    setStudioMode("po_return");
    setSelectedPoId(poParam);
  }, []);

  const effectiveSearchStoreId =
    studioMode === "po_return" ? selectedPoInfo?.store_id || storeId : storeId;

  useEffect(() => {
    if (!effectiveSearchStoreId || productQuery.trim().length < 1) {
      setProductResults([]);
      return;
    }
    const ctrl = new AbortController();
    const term = encodeURIComponent(productQuery.trim());
    const timer = window.setTimeout(() => {
      fetch(`/api/v1/stores/${effectiveSearchStoreId}/items?q=${term}&search=${term}&per_page=20`, {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const items: ProductOption[] = Array.isArray(j?.data) ? j.data : j?.data?.data ?? j?.data?.items ?? [];
          setProductResults(items);
        })
        .catch(() => {});
    }, 200);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [effectiveSearchStoreId, productQuery]);

  function addProduct(p: ProductOption) {
    if (lines.some((l) => l.store_item_id === p.id)) {
      setLines((prev) => prev.map((l) => (l.store_item_id === p.id ? { ...l, qty: l.qty + 1 } : l)));
    } else {
      const initialBatches = Array.isArray(p.batches) ? p.batches : [];
      setLines((prev) => [
        ...prev,
        {
          store_item_id: p.id,
          name: p.name_override || p.name || p.sku || "Product",
          sku: p.sku || "",
          stock: Number(p.on_hand ?? p.stock ?? 0),
          qty: 1,
          unit_cost_paise: Number(p.cost_paise ?? 0),
          batch_id: "",
          batches: initialBatches,
        },
      ]);
      if (initialBatches.length === 0) {
        fetch(`/api/v1/inventory/items/${encodeURIComponent(p.id)}/batches`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((body) => {
            const rows = Array.isArray(body?.data) ? body.data : [];
            const active: BatchOpt[] = rows
              .filter(
                (b: any) =>
                  String(b.status ?? "active").toLowerCase() === "active" &&
                  Number(b.qty_remaining ?? 0) > 0,
              )
              .map((b: any) => ({
                id: String(b.id),
                batch_number: String(b.batch_number || "BATCH"),
                expiry_date: b.expiry_date ?? null,
                qty_remaining: Number(b.qty_remaining ?? 0),
              }));
            if (active.length > 0) {
              setLines((prev) =>
                prev.map((l) =>
                  l.store_item_id === p.id ? { ...l, batches: active } : l,
                ),
              );
            }
          })
          .catch(() => {});
      }
    }
    setProductQuery("");
    setProductResults([]);
  }

  function updateDeliveredLineQty(rowKey: string, rawVal: string) {
    setDeliveredLines((prev) =>
      prev.map((row) => {
        if (row.rowKey !== rowKey) return row;
        const parsed = Number(rawVal);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          return { ...row, damaged_qty: 0 };
        }
        const clamped = Math.min(row.claimable_qty, Math.max(0, parsed));
        return { ...row, damaged_qty: clamped };
      }),
    );
  }

  const poSelectedClaimSummary = useMemo(() => {
    const activeRows = deliveredLines.filter((l) => l.damaged_qty > 0);
    const totalQty = activeRows.reduce((acc, l) => acc + l.damaged_qty, 0);
    const totalPaise = activeRows.reduce((acc, l) => acc + Math.round(l.damaged_qty * l.unit_cost_paise), 0);
    return { count: activeRows.length, totalQty, totalPaise };
  }, [deliveredLines]);

  async function onCreateDamage(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    type SubmissionItem = {
      label: string;
      payload: Record<string, unknown>;
    };

    const queue: SubmissionItem[] = [];

    if (studioMode === "po_return") {
      if (!selectedPoId) {
        const msg = "Select a delivered Purchase Order before submitting a supplier return/replacement claim.";
        setError(msg);
        notify.error(msg);
        return;
      }
      const poFallbackOpt = purchaseOrders.find((p) => p.id === selectedPoId);
      const poStoreId = selectedPoInfo?.store_id || poFallbackOpt?.store_id || storeId;
      const poSupplierId = selectedPoInfo?.supplier_id || poFallbackOpt?.supplier_id || "";
      const poNum = selectedPoInfo?.number || poFallbackOpt?.number || "PO";

      if (!poStoreId || !poSupplierId) {
        const msg = "Selected Purchase Order is missing a delivery location or supplier.";
        setError(msg);
        notify.error(msg);
        return;
      }

      const defaultReason = note.trim() || `Damaged items reported against ${poNum} on ${date}`;

      for (const dl of deliveredLines) {
        if (dl.damaged_qty <= 0) continue;
        queue.push({
          label: dl.product_name,
          payload: {
            store_id: poStoreId,
            supplier_id: poSupplierId,
            purchase_order_id: selectedPoId,
            goods_receipt_id: dl.goods_receipt_id || null,
            store_item_id: dl.store_item_id,
            batch_id: dl.batch_id || null,
            request_type: poResolution,
            qty: dl.damaged_qty,
            unit_cost_paise: dl.unit_cost_paise,
            reason: defaultReason,
            segregate_from_sellable: segregateFromSellable,
          },
        });
      }

      if (showNonPoFallback) {
        for (const ml of lines) {
          if (ml.qty <= 0) continue;
          queue.push({
            label: ml.name,
            payload: {
              store_id: poStoreId,
              supplier_id: poSupplierId,
              purchase_order_id: selectedPoId,
              goods_receipt_id: null,
              store_item_id: ml.store_item_id,
              batch_id: ml.batch_id || null,
              request_type: poResolution,
              qty: ml.qty,
              unit_cost_paise: ml.unit_cost_paise,
              reason: defaultReason,
              segregate_from_sellable: segregateFromSellable,
            },
          });
        }
      }

      if (queue.length === 0) {
        const msg = "Enter a Damaged Qty (> 0) for at least one delivered item from the PO.";
        setError(msg);
        notify.error(msg);
        return;
      }
    } else {
      if (!storeId) {
        const msg = "Select a warehouse or store location.";
        setError(msg);
        notify.error(msg);
        return;
      }
      if (!lines.length) {
        const msg = "Add at least one spoiled or damaged product.";
        setError(msg);
        notify.error(msg);
        return;
      }
      const defaultReason = note.trim() || `Internal store spoilage reported on ${date}`;
      for (const line of lines) {
        queue.push({
          label: line.name,
          payload: {
            store_id: storeId,
            supplier_id: null,
            purchase_order_id: null,
            goods_receipt_id: null,
            store_item_id: line.store_item_id,
            batch_id: line.batch_id || null,
            request_type: "internal_spoilage",
            qty: line.qty,
            unit_cost_paise: line.unit_cost_paise,
            reason: defaultReason,
            segregate_from_sellable: segregateFromSellable,
          },
        });
      }
    }

    setSaving(true);
    let submittedCount = 0;
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      for (const item of queue) {
        const res = await fetch("/api/v1/procurement/return-replacements", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": getCsrf(),
          },
          body: JSON.stringify(item.payload),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok) {
          const detail =
            j?.error?.message ||
            j?.message ||
            `Could not record damage for "${item.label}" (HTTP ${res.status}).`;
          const fullMsg =
            submittedCount > 0
              ? `Recorded ${submittedCount} of ${queue.length} item(s), then failed on "${item.label}": ${detail}`
              : detail;
          if (submittedCount > 0) {
            await loadData(true);
            if (studioMode === "po_return" && selectedPoId) {
              await loadDeliveredLinesForPo(selectedPoId);
            }
          }
          setError(fullMsg);
          notify.error(fullMsg);
          return;
        }
        submittedCount++;
      }

      const okMsg =
        studioMode === "in_store_spoilage"
          ? queue.length === 1
            ? "In-store spoilage write-off recorded."
            : `${queue.length} in-store spoilage write-offs recorded.`
          : queue.length === 1
            ? "PO damage claim saved and routed to supplier."
            : `${queue.length} PO damage claims saved and routed to supplier.`;

      setLines([]);
      setDeliveredLines((prev) => prev.map((r) => ({ ...r, damaged_qty: 0 })));
      setNote("");
      setShowNonPoFallback(false);
      setSuccess(okMsg);
      notify.success(okMsg);
      setTab("list");
      await loadData(false);
    } catch {
      const msg =
        submittedCount > 0
          ? `Network error after recording ${submittedCount} of ${queue.length} item(s).`
          : "Network error while recording damage. Please try again.";
      if (submittedCount > 0) {
        await loadData(true);
      }
      setError(msg);
      notify.error(msg);
    } finally {
      setSaving(false);
    }
  }

  async function updateDamageStatus(row: DamageRow, nextStatus: RetailerReturnStatus) {
    if (nextStatus === "rejected") {
      const ref = row.return_number || row.reference_no || row.id.slice(0, 8).toUpperCase();
      const confirmed = await confirmAction({
        title: "Reject damage claim?",
        message: `Reject claim ${ref} for ${row.item_name || "this item"}? This cannot be undone.`,
        confirmLabel: "Reject Claim",
        tone: "danger",
      });
      if (!confirmed) return;
    }

    setBusyId(row.id);
    setError(null);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/procurement/return-replacements/${row.id}/status`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        const ref = row.return_number || row.reference_no || row.id.slice(0, 8).toUpperCase();
        const label = STATUS_LABELS[nextStatus] || nextStatus.replace(/_/g, " ");
        notify.success(`Claim ${ref} updated to "${label}".`);
        await loadData();
      } else {
        const msg =
          body?.error?.message ||
          body?.message ||
          `Could not update claim status to "${nextStatus.replace(/_/g, " ")}" (HTTP ${res.status}).`;
        setError(msg);
        notify.error(msg);
      }
    } catch {
      const msg = "Network error while updating claim status. Please try again.";
      setError(msg);
      notify.error(msg);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[12px] font-medium text-ink-2">{breadcrumb}</p>
          <h1 className="text-[22px] font-bold tracking-tight text-ink">
            {tab === "create" ? "Create Damage Claim" : "Damages & Returns"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <InventoryFeatureGuideButton pageKey="damages" />
          <div className="inline-flex rounded-xl border border-line bg-surface p-1">
            <button
              type="button"
              onClick={() => setTab("list")}
              className={`rounded-lg px-3 py-1.5 text-[12.5px] font-semibold cursor-pointer ${
                tab === "list" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
              }`}
            >
              All Damages ({damages.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("create")}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold cursor-pointer ${
                tab === "create" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              Create Damage
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            aria-label="Refresh damage claims"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-[13px] font-medium text-danger">
          {error}
        </div>
      ) : null}
      {success ? (
        <div className="rounded-xl border border-ok/30 bg-ok-soft px-4 py-3 text-[13px] font-medium text-ok">
          {success}
        </div>
      ) : null}

      {tab === "create" ? (
        <form onSubmit={onCreateDamage} className="space-y-5" noValidate>
          {/* 2-Mode Studio Switcher */}
          <div className="rounded-2xl border border-line bg-surface p-2 shadow-2xs">
            <div role="tablist" aria-label="Damage claim mode" className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                role="tab"
                aria-selected={studioMode === "po_return"}
                onClick={() => {
                  setStudioMode("po_return");
                  setError(null);
                }}
                className={`flex cursor-pointer items-center gap-3 rounded-xl px-4 py-3 text-left transition ${
                  studioMode === "po_return"
                    ? "bg-accent text-accent-ink shadow-xs"
                    : "bg-bg/60 text-ink hover:bg-surface-muted"
                }`}
              >
                <span
                  className={`grid size-9 shrink-0 place-items-center rounded-xl ${
                    studioMode === "po_return" ? "bg-white/15 text-accent-ink" : "bg-accent-soft text-accent"
                  }`}
                >
                  <FileText className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold">Supplier PO Return / Replacement</p>
                  <p
                    className={`text-[11.5px] ${
                      studioMode === "po_return" ? "text-accent-ink/85" : "text-ink-2"
                    }`}
                  >
                    Select a delivered Purchase Order and enter damaged qty directly on GRN lines.
                  </p>
                </div>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={studioMode === "in_store_spoilage"}
                onClick={() => {
                  setStudioMode("in_store_spoilage");
                  setError(null);
                }}
                className={`flex cursor-pointer items-center gap-3 rounded-xl px-4 py-3 text-left transition ${
                  studioMode === "in_store_spoilage"
                    ? "bg-accent text-accent-ink shadow-xs"
                    : "bg-bg/60 text-ink hover:bg-surface-muted"
                }`}
              >
                <span
                  className={`grid size-9 shrink-0 place-items-center rounded-xl ${
                    studioMode === "in_store_spoilage" ? "bg-white/15 text-accent-ink" : "bg-warn-soft text-warn"
                  }`}
                >
                  <Store className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold">In-Store Spoilage / Non-PO Damage</p>
                  <p
                    className={`text-[11.5px] ${
                      studioMode === "in_store_spoilage" ? "text-accent-ink/85" : "text-ink-2"
                    }`}
                  >
                    Log shop-floor breakage, expiry, or internal spoilage write-offs without a supplier PO.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {studioMode === "po_return" ? (
            <>
              {/* PO Picker & Resolution Card */}
              <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="grid gap-4 lg:grid-cols-12">
                  <div className="lg:col-span-6 space-y-1.5">
                    <label htmlFor="damage-po-select" className="block text-[12px] font-semibold text-ink">
                      <span className="text-danger">*</span> Select Delivered Purchase Order
                    </label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-2" />
                      <input
                        value={poSearchQuery}
                        onChange={(e) => setPoSearchQuery(e.target.value)}
                        placeholder="Filter POs by PO #, supplier, or warehouse..."
                        className="h-9 w-full rounded-xl border border-line bg-bg pl-8.5 pr-3 text-[12.5px] text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <select
                      id="damage-po-select"
                      required
                      value={selectedPoId}
                      onChange={(e) => setSelectedPoId(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
                    >
                      <option value="">Choose Delivered Purchase Order...</option>
                      {filteredPurchaseOrders.map((po) => (
                        <option key={po.id} value={po.id}>
                          {po.number} · {po.supplier_name || "Supplier"} · {po.store_name || "Warehouse"} (
                          {po.status.replace(/_/g, " ")})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lg:col-span-3 block text-[12px] font-semibold text-ink">
                    <span className="text-danger">*</span> Date
                    <div className="mt-1.5">
                      <DatePicker value={date} onChange={(v) => setDate(v)} placeholder="Select date" />
                    </div>
                  </div>

                  <div className="lg:col-span-3 block text-[12px] font-semibold text-ink">
                    Resolution
                    <div className="mt-1.5 grid grid-cols-1 gap-2">
                      <label
                        className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold transition ${
                          poResolution === "return"
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-line bg-bg text-ink hover:bg-surface-muted"
                        }`}
                      >
                        <input
                          type="radio"
                          name="po_resolution"
                          checked={poResolution === "return"}
                          onChange={() => setPoResolution("return")}
                          className="accent-accent"
                        />
                        <span>Return to Supplier — Debit Note</span>
                      </label>
                      <label
                        className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold transition ${
                          poResolution === "replacement"
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-line bg-bg text-ink hover:bg-surface-muted"
                        }`}
                      >
                        <input
                          type="radio"
                          name="po_resolution"
                          checked={poResolution === "replacement"}
                          onChange={() => setPoResolution("replacement")}
                          className="accent-accent"
                        />
                        <span>Request Replacement</span>
                      </label>
                    </div>
                  </div>
                </div>

                {/* Auto-filled Read-Only Warehouse & Supplier Badges */}
                {selectedPoId ? (
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-bg px-4 py-3 text-[12.5px]">
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 font-semibold text-accent">
                      <FileText className="h-3.5 w-3.5" />
                      {selectedPoInfo?.number ||
                        purchaseOrders.find((p) => p.id === selectedPoId)?.number ||
                        "Selected PO"}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 font-medium text-ink">
                      <Building2 className="h-3.5 w-3.5 text-ink-2" />
                      <span className="text-ink-2">Warehouse:</span>
                      <strong>
                        {selectedPoInfo?.store_name ||
                          purchaseOrders.find((p) => p.id === selectedPoId)?.store_name ||
                          "—"}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 font-medium text-ink">
                      <Truck className="h-3.5 w-3.5 text-ink-2" />
                      <span className="text-ink-2">Supplier:</span>
                      <strong>
                        {selectedPoInfo?.supplier_name ||
                          purchaseOrders.find((p) => p.id === selectedPoId)?.supplier_name ||
                          "—"}
                      </strong>
                    </span>
                  </div>
                ) : null}
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-warn/30 bg-warn-soft/70 px-4 py-3 text-xs text-ink">
                <input
                  type="checkbox"
                  checked={segregateFromSellable}
                  onChange={(e) => setSegregateFromSellable(e.target.checked)}
                  className="mt-0.5 cursor-pointer accent-amber-600"
                />
                <span>
                  <strong className="font-semibold">Segregate damaged stock now</strong> — automatically move damaged units
                  out of sellable stock into the damaged condition bucket when creating this claim (recommended when stock
                  wasn&apos;t already flagged damaged at GRN).
                </span>
              </label>

              {/* Delivered Items from PO Table */}
              <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
                  <div>
                    <h2 className="text-[14px] font-bold text-ink">Delivered Items from PO</h2>
                    <p className="text-[12px] text-ink-2">
                      Enter the damaged quantity next to any affected GRN batch line. Quantities are clamped to claimable stock.
                    </p>
                  </div>
                  {poSelectedClaimSummary.count > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-xl bg-accent-soft px-3 py-1.5 text-[12px] font-bold text-accent tabular-nums">
                      {poSelectedClaimSummary.count} line{poSelectedClaimSummary.count === 1 ? "" : "s"} ·{" "}
                      {poSelectedClaimSummary.totalQty} unit{poSelectedClaimSummary.totalQty === 1 ? "" : "s"} ·{" "}
                      {inr(poSelectedClaimSummary.totalPaise)}
                    </span>
                  ) : null}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-line bg-surface-muted/60 text-[11.5px] font-semibold uppercase text-ink-2">
                        <th className="px-4 py-3">Product &amp; SKU</th>
                        <th className="px-4 py-3">Batch # / GRN #</th>
                        <th className="px-4 py-3 text-right">Delivered Qty</th>
                        <th className="px-4 py-3 text-right">Already Claimed</th>
                        <th className="px-4 py-3 text-right">Claimable</th>
                        <th className="px-4 py-3 text-right">Unit Cost</th>
                        <th className="w-36 px-4 py-3 text-right">Damaged Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {!selectedPoId ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-12 text-center text-ink-2">
                            <Package className="mx-auto mb-2 h-8 w-8 text-ink-3" />
                            Select a delivered Purchase Order above to load its received GRN items.
                          </td>
                        </tr>
                      ) : loadingDeliveredLines ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-12 text-center text-ink-2">
                            Loading delivered items &amp; GRN batches...
                          </td>
                        </tr>
                      ) : deliveredLines.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-12 text-center text-ink-2">
                            <AlertTriangle className="mx-auto mb-2 h-7 w-7 text-warn" />
                            <p className="font-semibold text-ink">No GRN delivered lines found for this PO</p>
                            <p className="mt-1 text-xs text-ink-2">
                              Receive stock via GRN first, or use &ldquo;Add item not in PO&rdquo; below if needed.
                            </p>
                          </td>
                        </tr>
                      ) : (
                        deliveredLines.map((row) => {
                          const depleted = row.claimable_qty <= 0;
                          const isSelected = row.damaged_qty > 0;
                          return (
                            <tr
                              key={row.rowKey}
                              className={
                                isSelected ? "bg-accent-soft/35" : "transition-colors hover:bg-surface-muted/35"
                              }
                            >
                              <td className="px-4 py-3">
                                <p className="font-semibold text-ink">{row.product_name}</p>
                                {row.sku ? <p className="font-mono text-[11px] text-ink-2">{row.sku}</p> : null}
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {row.grn_number ? (
                                    <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300">
                                      {row.grn_number}
                                    </span>
                                  ) : null}
                                  {row.batch_number ? (
                                    <span className="rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[11px] font-medium text-ink">
                                      Batch: {row.batch_number}
                                    </span>
                                  ) : null}
                                  {!row.grn_number && !row.batch_number ? (
                                    <span className="text-xs text-ink-3">—</span>
                                  ) : null}
                                </div>
                                {row.expiry_date ? (
                                  <p className="mt-0.5 text-[11px] text-ink-2">
                                    Exp: {row.expiry_date.slice(0, 10)}
                                  </p>
                                ) : null}
                              </td>
                              <td className="px-4 py-3 text-right font-medium tabular-nums text-ink">
                                {row.received_qty}
                              </td>
                              <td className="px-4 py-3 text-right tabular-nums text-ink-2">
                                {row.already_claimed_qty}
                              </td>
                              <td
                                className={`px-4 py-3 text-right font-bold tabular-nums ${
                                  depleted ? "text-ink-3" : "text-ok"
                                }`}
                              >
                                {row.claimable_qty}
                              </td>
                              <td className="px-4 py-3 text-right tabular-nums text-ink-2">
                                {inr(row.unit_cost_paise)}
                              </td>
                              <td className="px-4 py-3 text-right">
                                {depleted ? (
                                  <span className="inline-flex rounded-lg bg-surface-muted px-2.5 py-1 text-[11px] font-semibold text-ink-2">
                                    Fully claimed
                                  </span>
                                ) : (
                                  <input
                                    type="number"
                                    min={0}
                                    max={row.claimable_qty}
                                    step="any"
                                    aria-label={`Damaged quantity for ${row.product_name}`}
                                    value={row.damaged_qty === 0 ? "" : row.damaged_qty}
                                    placeholder="0"
                                    onChange={(e) => updateDeliveredLineQty(row.rowKey, e.target.value)}
                                    className={`h-9 w-24 rounded-lg border bg-bg px-2.5 text-right text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-accent ${
                                      isSelected ? "border-accent ring-1 ring-accent/25" : "border-line"
                                    }`}
                                  />
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Optional Toggle: Add item not in PO */}
                <div className="border-t border-line bg-surface-muted/30 px-5 py-3">
                  <button
                    type="button"
                    onClick={() => setShowNonPoFallback((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-semibold text-accent hover:underline"
                  >
                    {showNonPoFallback ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    Add item not in PO (optional fallback)
                  </button>
                </div>
              </div>

              {showNonPoFallback ? (
                <div className="space-y-4 rounded-2xl border border-dashed border-line bg-surface p-5 shadow-2xs">
                  <p className="text-[12px] font-semibold text-ink">
                    Additional Items Not Listed in PO GRN
                  </p>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
                    <input
                      value={productQuery}
                      onChange={(e) => setProductQuery(e.target.value)}
                      placeholder="Scan/Search Product by Code Or Name"
                      className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent focus:bg-surface"
                    />
                    {productResults.length > 0 ? (
                      <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-line bg-surface shadow-lg">
                        {productResults.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => addProduct(p)}
                            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[13px] hover:bg-accent-soft cursor-pointer"
                          >
                            <span>
                              <span className="font-semibold text-ink">{p.name_override || p.name}</span>
                              {p.sku ? <span className="ml-2 text-[11.5px] text-ink-2">{p.sku}</span> : null}
                            </span>
                            <span className="text-[12px] font-medium text-ink-2">
                              Stock: {p.on_hand ?? p.stock ?? 0}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  {lines.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[13px]">
                        <thead>
                          <tr className="border-b border-line bg-surface-muted/60 text-[12px] font-semibold text-ink">
                            <th className="px-3 py-2.5">Product Name</th>
                            <th className="w-48 px-3 py-2.5">Batch # (Optional)</th>
                            <th className="w-28 px-3 py-2.5">Stock</th>
                            <th className="w-32 px-3 py-2.5">Quantity</th>
                            <th className="w-20 px-3 py-2.5 text-center">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {lines.map((l) => (
                            <tr key={l.store_item_id}>
                              <td className="px-3 py-2.5 font-medium text-ink">
                                {l.name}
                                {l.sku ? <div className="text-[11px] text-ink-2">{l.sku}</div> : null}
                              </td>
                              <td className="px-3 py-2.5">
                                {l.batches && l.batches.length > 0 ? (
                                  <select
                                    value={l.batch_id || ""}
                                    onChange={(e) =>
                                      setLines((prev) =>
                                        prev.map((x) =>
                                          x.store_item_id === l.store_item_id
                                            ? { ...x, batch_id: e.target.value }
                                            : x,
                                        ),
                                      )
                                    }
                                    className="h-9 w-full rounded-lg border border-line bg-bg px-2 text-xs text-ink outline-none focus:border-accent"
                                  >
                                    <option value="">Auto / None</option>
                                    {l.batches.map((b) => (
                                      <option key={b.id} value={b.id}>
                                        {b.batch_number} ({b.qty_remaining}
                                        {b.expiry_date ? ` · ${b.expiry_date.slice(0, 10)}` : ""})
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="text-xs text-ink-3">—</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-ink-2">{l.stock}</td>
                              <td className="px-3 py-2.5">
                                <input
                                  type="number"
                                  min="1"
                                  step="any"
                                  value={l.qty}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((x) =>
                                        x.store_item_id === l.store_item_id
                                          ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) }
                                          : x,
                                      ),
                                    )
                                  }
                                  className="h-9 w-24 rounded-lg border border-line bg-bg px-2 text-[13px] text-ink outline-none focus:border-accent"
                                />
                              </td>
                              <td className="px-3 py-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLines((prev) => prev.filter((x) => x.store_item_id !== l.store_item_id))
                                  }
                                  aria-label={`Remove ${l.name}`}
                                  className="rounded-lg p-1.5 text-danger hover:bg-danger-soft cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            /* Mode 2: In-Store Spoilage / Non-PO Damage */
            <>
              <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs sm:grid-cols-2">
                <div className="block text-[12px] font-semibold text-ink">
                  <span className="text-danger">*</span> Date
                  <div className="mt-1">
                    <DatePicker value={date} onChange={(v) => setDate(v)} placeholder="Select date" />
                  </div>
                </div>
                <label className="block text-[12px] font-semibold text-ink">
                  <span className="text-danger">*</span> Warehouse / Store
                  <select
                    required
                    value={storeId}
                    onChange={(e) => setStoreId(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
                  >
                    <option value="">Choose Warehouse / Store</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-warn/30 bg-warn-soft/70 px-4 py-3 text-xs text-ink">
                <input
                  type="checkbox"
                  checked={segregateFromSellable}
                  onChange={(e) => setSegregateFromSellable(e.target.checked)}
                  className="mt-0.5 cursor-pointer accent-amber-600"
                />
                <span>
                  <strong className="font-semibold">Deduct from sellable stock immediately</strong> — posts an internal
                  spoilage write-off against sellable on-hand stock (no supplier payable or debit note affected).
                </span>
              </label>

              {/* Product Search + Table */}
              <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
                  <input
                    value={productQuery}
                    onChange={(e) => setProductQuery(e.target.value)}
                    placeholder="Scan/Search Product by Code Or Name"
                    className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent focus:bg-surface"
                  />
                  {productResults.length > 0 ? (
                    <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-line bg-surface shadow-lg">
                      {productResults.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => addProduct(p)}
                          className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[13px] hover:bg-accent-soft cursor-pointer"
                        >
                          <span>
                            <span className="font-semibold text-ink">{p.name_override || p.name}</span>
                            {p.sku ? <span className="ml-2 text-[11.5px] text-ink-2">{p.sku}</span> : null}
                          </span>
                          <span className="text-[12px] font-medium text-ink-2">
                            Stock: {p.on_hand ?? p.stock ?? 0}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-line bg-surface-muted/60 text-[12px] font-semibold text-ink">
                        <th className="px-3 py-2.5">Product Name</th>
                        <th className="w-48 px-3 py-2.5">Batch # (Optional)</th>
                        <th className="w-28 px-3 py-2.5">Stock</th>
                        <th className="w-32 px-3 py-2.5">Quantity</th>
                        <th className="w-20 px-3 py-2.5 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {!lines.length ? (
                        <tr>
                          <td colSpan={5} className="py-12 text-center text-ink-2">
                            <Package className="mx-auto mb-2 h-8 w-8 text-ink-3" />
                            Search and add spoiled or broken items above
                          </td>
                        </tr>
                      ) : (
                        lines.map((l) => (
                          <tr key={l.store_item_id}>
                            <td className="px-3 py-2.5 font-medium text-ink">
                              {l.name}
                              {l.sku ? <div className="text-[11px] text-ink-2">{l.sku}</div> : null}
                            </td>
                            <td className="px-3 py-2.5">
                              {l.batches && l.batches.length > 0 ? (
                                <select
                                  value={l.batch_id || ""}
                                  onChange={(e) =>
                                    setLines((prev) =>
                                      prev.map((x) =>
                                        x.store_item_id === l.store_item_id
                                          ? { ...x, batch_id: e.target.value }
                                          : x,
                                      ),
                                    )
                                  }
                                  className="h-9 w-full rounded-lg border border-line bg-bg px-2 text-xs text-ink outline-none focus:border-accent"
                                >
                                  <option value="">Auto / None</option>
                                  {l.batches.map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {b.batch_number} ({b.qty_remaining}
                                      {b.expiry_date ? ` · ${b.expiry_date.slice(0, 10)}` : ""})
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-xs text-ink-3">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-ink-2">{l.stock}</td>
                            <td className="px-3 py-2.5">
                              <input
                                type="number"
                                min="1"
                                step="any"
                                value={l.qty}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((x) =>
                                      x.store_item_id === l.store_item_id
                                        ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) }
                                        : x,
                                    ),
                                  )
                                }
                                className="h-9 w-24 rounded-lg border border-line bg-bg px-2 text-[13px] text-ink outline-none focus:border-accent"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => setLines((prev) => prev.filter((x) => x.store_item_id !== l.store_item_id))}
                                aria-label={`Remove ${l.name}`}
                                className="rounded-lg p-1.5 text-danger hover:bg-danger-soft cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* Note + Submit/Cancel */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <label className="block text-[12px] font-semibold text-ink">
              Reason / Note
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  studioMode === "po_return"
                    ? "Describe transit breakage, short shelf life, or packaging defects for supplier claim..."
                    : "Describe shop-floor breakage, leakage, or spoilage reason..."
                }
                className="mt-1 w-full rounded-xl border border-line bg-bg p-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-6 text-[13px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              {saving
                ? "Submitting..."
                : studioMode === "po_return"
                  ? "Submit PO Damage Claim"
                  : "Record In-Store Spoilage"}
            </button>
            <button
              type="button"
              onClick={() => setTab("list")}
              className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-5 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {/* Resolution Quick Filter Tabs (backed by request_type) */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "", label: "All Claims", count: resolutionCounts.all },
                { id: "return", label: "Return (Debit Note)", count: resolutionCounts.returns },
                { id: "replacement", label: "Replacement", count: resolutionCounts.replacements },
                { id: "internal_spoilage", label: "Internal Spoilage", count: resolutionCounts.spoilage },
              ] as const
            ).map((chip) => {
              const active = filterResolution === chip.id;
              return (
                <button
                  key={chip.id || "all"}
                  type="button"
                  onClick={() => setFilterResolution(chip.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? "border-accent bg-accent text-accent-ink"
                      : "border-line bg-surface text-ink-2 hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10.5px] tabular-nums ${
                      active ? "bg-white/20 text-accent-ink" : "bg-surface-muted text-ink-2"
                    }`}
                  >
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Platform Filter Bar */}
          <div className="grid gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-5">
            <div className="block text-[11.5px] font-medium text-ink-2">
              Date Range
              <DateRangePicker
                from={filterFrom}
                to={filterTo}
                onChange={({ from, to }) => {
                  setFilterFrom(from);
                  setFilterTo(to);
                }}
                placeholder="Select date range"
                className="mt-1"
              />
            </div>
            <label className="block text-[11.5px] font-medium text-ink-2">
              Warehouse / Store
              <select
                value={filterStore}
                onChange={(e) => setFilterStore(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              >
                <option value="">All Locations</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11.5px] font-medium text-ink-2">
              Supplier
              <select
                value={filterSupplier}
                onChange={(e) => setFilterSupplier(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              >
                <option value="">All Suppliers</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11.5px] font-medium text-ink-2">
              Resolution
              <select
                value={filterResolution}
                onChange={(e) => setFilterResolution(e.target.value as "" | DamageResolutionKind)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              >
                <option value="">All Resolutions</option>
                <option value="return">Return (Debit Note)</option>
                <option value="replacement">Replacement</option>
                <option value="internal_spoilage">Internal Store Spoilage</option>
              </select>
            </label>
            <label className="block text-[11.5px] font-medium text-ink-2">
              Status
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              >
                <option value="">All Statuses</option>
                <option value="requested">Requested</option>
                <option value="written_off">Written Off (Internal Spoilage)</option>
                <option value="supplier_acknowledged">Supplier Acknowledged</option>
                <option value="pickup_scheduled">Pickup Scheduled</option>
                <option value="dispatched_back">Dispatched Back</option>
                <option value="replacement_dispatched">Replacement Dispatched</option>
                <option value="replacement_received">Replacement Received</option>
                <option value="debit_note_issued">Debit Note Issued</option>
                <option value="resolved">Resolved</option>
                <option value="rejected">Rejected</option>
              </select>
            </label>
          </div>

          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
                <input
                  value={filterSearch}
                  onChange={(e) => setFilterSearch(e.target.value)}
                  placeholder="Search claim #, product, SKU, supplier..."
                  className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent"
                />
              </div>
              {filterFrom ||
              filterTo ||
              filterStore ||
              filterSupplier ||
              filterResolution ||
              filterStatus ||
              filterSearch ? (
                <button
                  type="button"
                  onClick={() => {
                    setFilterFrom("");
                    setFilterTo("");
                    setFilterStore("");
                    setFilterSupplier("");
                    setFilterResolution("");
                    setFilterStatus("");
                    setFilterSearch("");
                  }}
                  className="h-9 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-ink-2 hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  Reset
                </button>
              ) : null}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/60 text-[11.5px] font-semibold uppercase text-ink-2">
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Claim #</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Supplier</th>
                    <th className="px-4 py-3">Qty</th>
                    <th className="px-4 py-3">Resolution</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Value</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {!filteredDamages.length ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-12 text-center text-ink-2">
                        <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-ink-3" />
                        {loading ? "Loading damage records..." : "No damaged purchase items recorded."}
                      </td>
                    </tr>
                  ) : (
                    filteredDamages.map((d) => {
                      const reqType = normalizeRequestType(d);
                      const status = (d.status || "requested").toLowerCase();
                      const claimNumber = d.return_number || d.reference_no || d.id.slice(0, 8).toUpperCase();
                      const canDispatchBack =
                        status === "requested" || status === "supplier_acknowledged" || status === "pickup_scheduled";
                      const canSettle =
                        canDispatchBack || status === "dispatched_back" || status === "replacement_dispatched";
                      const canResolve = status === "replacement_received" || status === "debit_note_issued";

                      return (
                        <tr key={d.id} className="transition-colors hover:bg-surface-muted/40">
                          <td className="px-4 py-3 text-ink-2 whitespace-nowrap">
                            {new Date(d.created_at).toLocaleDateString("en-IN")}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="font-semibold text-accent">{claimNumber}</span>
                            {d.debit_note_number ? (
                              <div className="text-[11px] font-mono text-ink-2">{d.debit_note_number}</div>
                            ) : null}
                            {d.po_number || d.grn_number ? (
                              <div className="mt-1 flex flex-wrap items-center gap-1">
                                {d.po_number ? (
                                  d.purchase_order_id ? (
                                    <Link
                                      href={`/purchases/${d.purchase_order_id}`}
                                      className="inline-flex items-center rounded-md border border-accent/25 bg-accent-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-accent hover:underline"
                                    >
                                      {d.po_number}
                                    </Link>
                                  ) : (
                                    <span className="inline-flex items-center rounded-md border border-accent/25 bg-accent-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-accent">
                                      {d.po_number}
                                    </span>
                                  )
                                ) : null}
                                {d.grn_number ? (
                                  <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300">
                                    {d.grn_number}
                                  </span>
                                ) : null}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 font-medium text-ink">
                            {d.item_name || d.sku || "Item"}
                            {d.reason ? (
                              <div className="max-w-[200px] truncate text-[11px] text-ink-2">{d.reason}</div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-ink">
                            {reqType === "internal_spoilage" ? (
                              <span className="text-xs italic text-ink-2">Internal Store Write-Off</span>
                            ) : (
                              d.supplier_name || "—"
                            )}
                          </td>
                          <td className="px-4 py-3 font-semibold text-ink tabular-nums">{d.qty}</td>
                          <td className="px-4 py-3 text-ink-2 whitespace-nowrap">
                            {reqType === "replacement"
                              ? "Replacement"
                              : reqType === "internal_spoilage"
                                ? "Internal Spoilage"
                                : "Return (Debit Note)"}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusPillClasses(status)}`}
                            >
                              {STATUS_LABELS[status] || status.replace(/_/g, " ")}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-ink tabular-nums whitespace-nowrap">
                            {inr(d.total_paise || 0)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {canDispatchBack ? (
                                <IconActionButton
                                  label="Dispatch Back"
                                  tone="indigo"
                                  disabled={busyId === d.id}
                                  icon={<Truck className="h-3.5 w-3.5" />}
                                  onClick={() => void updateDamageStatus(d, "dispatched_back")}
                                />
                              ) : null}

                              {canSettle ? (
                                <>
                                  <IconActionButton
                                    label={reqType === "replacement" ? "Replacement Received" : "Issue Debit Note"}
                                    tone="emerald"
                                    disabled={busyId === d.id}
                                    icon={
                                      reqType === "replacement" ? (
                                        <RefreshCw className="h-3.5 w-3.5" />
                                      ) : (
                                        <Receipt className="h-3.5 w-3.5" />
                                      )
                                    }
                                    onClick={() =>
                                      void updateDamageStatus(
                                        d,
                                        reqType === "replacement" ? "replacement_received" : "debit_note_issued",
                                      )
                                    }
                                  />
                                  <IconActionButton
                                    label={`Reject ${claimNumber}`}
                                    tone="rose"
                                    disabled={busyId === d.id}
                                    icon={<Ban className="h-3.5 w-3.5" />}
                                    onClick={() => void updateDamageStatus(d, "rejected")}
                                  />
                                </>
                              ) : canResolve ? (
                                <IconActionButton
                                  label="Resolve Claim"
                                  tone="accent"
                                  disabled={busyId === d.id}
                                  icon={<Check className="h-3.5 w-3.5" />}
                                  onClick={() => void updateDamageStatus(d, "resolved")}
                                />
                              ) : status === "resolved" ? (
                                <span className="text-[11.5px] font-semibold text-ok">Resolved</span>
                              ) : status === "written_off" ? (
                                <span className="text-[11.5px] font-semibold text-danger">Written Off</span>
                              ) : status === "rejected" ? (
                                <span className="text-[11.5px] font-semibold text-danger">Rejected</span>
                              ) : null}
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
        </div>
      )}
    </div>
  );
}
