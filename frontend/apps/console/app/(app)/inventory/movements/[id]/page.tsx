"use client";

import { ErrorStateBanner, StatusBadge, notify } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  History,
  Layers,
  MapPin,
  Package,
  PackagePlus,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Trash2,
  Truck,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

interface BalanceBlock {
  before?: number | null;
  delta?: number | null;
  after?: number | null;
  current_on_hand?: number | null;
  current_reserved?: number | null;
  current_available?: number | null;
  reorder_point?: number | null;
}

interface LegacyStockSnapshot {
  on_hand?: number | null;
  reserved?: number | null;
  available?: number | null;
  reorder_point?: number | null;
}

interface CostValuation {
  posting_unit_cost_paise?: number | null;
  unit_cost_paise?: number | null;
  total_value_paise?: number | null;
  abs_value_paise?: number | null;
  total_value_impact_paise?: number | null;
  value_impact_paise?: number | null;
  current_cost_paise?: number | null;
  weighted_avg_cost_paise?: number | null;
  selling_price_paise?: number | null;
  mrp_paise?: number | null;
}

interface MovementItem {
  id?: string | null;
  store_item_id?: string | null;
  sku?: string | null;
  name?: string | null;
  hsn_code?: string | null;
  image?: string | null;
  image_url?: string | null;
  category?: string | null;
  category_name?: string | null;
  brand?: string | null;
  brand_name?: string | null;
  unit?: string | null;
  unit_name?: string | null;
  unit_short?: string | null;
  inventory_classification?: string | null;
  enable_batch_tracking?: boolean | null;
  reorder_point?: number | null;
  max_stock?: number | null;
  cost_paise?: number | null;
  mrp_paise?: number | null;
  selling_price_paise?: number | null;
}

interface MovementLocation {
  id?: string | null;
  name?: string | null;
  code?: string | null;
  location_role?: string | null;
  address_line?: string | null;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  warehouse_hub_id?: string | null;
}

interface MovementActor {
  id?: string | null;
  name?: string | null;
  email?: string | null;
  role?: string | null;
}

interface SourceDocBatch {
  batch_number?: string | null;
  expiry_date?: string | null;
  manufacturing_date?: string | null;
  qty?: number | null;
}

interface SourceDocLine {
  store_item_id?: string | null;
  counted_qty?: number | null;
  expected_qty?: number | null;
  system_qty?: number | null;
  variance_qty?: number | null;
  batch_number?: string | null;
  expires_on?: string | null;
  [key: string]: unknown;
}

interface SourceDocument {
  type?: string | null;
  kind?: string | null;
  id?: string | null;
  number?: string | null;
  title?: string | null;
  label?: string | null;
  status?: string | null;
  href?: string | null;
  url?: string | null;
  occurred_at?: string | null;
  created_at?: string | null;
  total_paise?: number | null;
  amount_paise?: number | null;
  refund_amount_paise?: number | null;
  // GRN / PO / Supplier
  grn_number?: string | null;
  po_id?: string | null;
  po_number?: string | null;
  purchase_order_id?: string | null;
  purchase_order_number?: string | null;
  supplier_id?: string | null;
  supplier_name?: string | null;
  supplier?: {
    id?: string | null;
    name?: string | null;
    phone_e164?: string | null;
    email?: string | null;
  } | null;
  // Transfer
  transfer_number?: string | null;
  from_store_id?: string | null;
  from_store_name?: string | null;
  from_store?: { id?: string | null; name?: string | null; code?: string | null } | null;
  to_store_id?: string | null;
  to_store_name?: string | null;
  to_store?: { id?: string | null; name?: string | null; code?: string | null } | null;
  vehicle_number?: string | null;
  driver_name?: string | null;
  driver_phone?: string | null;
  // Order / Sale
  order_id?: string | null;
  order_number?: string | null;
  sale_id?: string | null;
  sale_number?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer?: { id?: string | null; name?: string | null; phone?: string | null } | null;
  channel?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  // Stock count
  count_number?: string | null;
  counted_qty?: number | null;
  expected_qty?: number | null;
  variance_qty?: number | null;
  // Batch / Expiry / Recall
  batch_id?: string | null;
  batch_number?: string | null;
  expiry_date?: string | null;
  manufacturing_date?: string | null;
  mfg_date?: string | null;
  qty_purchased?: number | null;
  qty_remaining?: number | null;
  recall_reason?: string | null;
  batches?: SourceDocBatch[] | null;
  lines?: SourceDocLine[] | null;
  // Import / Misc
  filename?: string | null;
  total_rows?: number | null;
  valid_rows?: number | null;
  rows_count?: number | null;
  provider?: string | null;
  request_type?: string | null;
  reason?: string | null;
  note?: string | null;
  notes?: string | null;
  [key: string]: unknown;
}

interface SiblingMovement {
  id: string;
  store_id?: string | null;
  store_item_id?: string | null;
  item_name?: string | null;
  sku?: string | null;
  unit_short?: string | null;
  qty_delta: number;
  unit_cost_paise?: number | null;
  location_name?: string | null;
  reason?: string | null;
  type_key?: string | null;
  kind?: string | null;
  occurred_at?: string | null;
}

interface ConditionBucket {
  id?: string | null;
  condition?: string | null;
  bucket?: string | null;
  label?: string | null;
  qty?: number | null;
  on_hand?: number | null;
  reason?: string | null;
  notes?: string | null;
  status?: string | null;
}

interface AuditLogEntry {
  id?: string | null;
  action?: string | null;
  event?: string | null;
  entity_id?: string | null;
  actor_id?: string | null;
  actor_name?: string | null;
  user_name?: string | null;
  summary?: string | null;
  description?: string | null;
  meta?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
  occurred_at?: string | null;
}

interface MovementDetailPayload {
  id: string;
  store_id?: string | null;
  store_item_id?: string | null;
  type_key?: string | null;
  kind?: string | null;
  qty_delta: number;
  unit_short?: string | null;
  unit_cost_paise?: number | null;
  reason?: string | null;
  reason_code?: string | null;
  note?: string | null;
  notes?: string | null;
  reference_type?: string | null;
  reference_id?: string | null;
  source_label?: string | null;
  source_href?: string | null;
  occurred_at?: string | null;
  created_at?: string | null;
  // Balance
  balance_before?: number | null;
  balance_after?: number | null;
  balance?: BalanceBlock | null;
  current_stock?: LegacyStockSnapshot | null;
  stock_snapshot?: LegacyStockSnapshot | null;
  // Valuation
  posting_unit_cost_paise?: number | null;
  total_value_paise?: number | null;
  current_cost_paise?: number | null;
  selling_price_paise?: number | null;
  mrp_paise?: number | null;
  valuation?: CostValuation | null;
  cost_valuation?: CostValuation | null;
  // Entities
  item?: MovementItem | null;
  product?: MovementItem | null;
  item_name?: string | null;
  sku?: string | null;
  location?: MovementLocation | null;
  location_name?: string | null;
  location_code?: string | null;
  location_role?: string | null;
  actor?: MovementActor | null;
  actor_name?: string | null;
  // Linked & Audit
  source_document?: SourceDocument | null;
  sibling_movements?: SiblingMovement[] | null;
  condition_buckets?: ConditionBucket[] | null;
  audit_logs?: AuditLogEntry[] | null;
  audit_trail?: AuditLogEntry[] | null;
  prev_movement_id?: string | null;
  next_movement_id?: string | null;
  navigation?: {
    prev_id?: string | null;
    previous_id?: string | null;
    next_id?: string | null;
  } | null;
}

const TYPE_META: Record<
  string,
  {
    strip: string;
    pill: string;
    iconBox: string;
    label: string;
    Icon: typeof History;
  }
> = {
  opening: {
    strip: "bg-indigo-500",
    pill: "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/35 dark:bg-indigo-950/50 dark:text-indigo-300",
    iconBox: "bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300",
    label: "Opening Stock",
    Icon: PackagePlus,
  },
  purchase: {
    strip: "bg-emerald-500",
    pill: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/50 dark:text-emerald-300",
    iconBox: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300",
    label: "Purchase Receipt",
    Icon: ArrowDownLeft,
  },
  sale: {
    strip: "bg-sky-500",
    pill: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/35 dark:bg-sky-950/50 dark:text-sky-300",
    iconBox: "bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300",
    label: "Sale / Order",
    Icon: ArrowUpRight,
  },
  transfer: {
    strip: "bg-amber-500",
    pill: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-950/50 dark:text-amber-300",
    iconBox: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300",
    label: "Stock Transfer",
    Icon: ArrowLeftRight,
  },
  waste: {
    strip: "bg-rose-500",
    pill: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-300",
    iconBox: "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300",
    label: "Waste / Write-off",
    Icon: Trash2,
  },
  count: {
    strip: "bg-violet-500",
    pill: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/35 dark:bg-violet-950/50 dark:text-violet-300",
    iconBox: "bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300",
    label: "Physical Count",
    Icon: ClipboardCheck,
  },
  adjustment: {
    strip: "bg-blue-500",
    pill: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/35 dark:bg-blue-950/50 dark:text-blue-300",
    iconBox: "bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300",
    label: "Adjustment",
    Icon: SlidersHorizontal,
  },
};

function formatQty(value?: number | null, signed = false): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const num = Number(value);
  const rounded =
    Math.abs(num - Math.round(num)) < 0.0001
      ? String(Math.round(num))
      : num.toFixed(3).replace(/\.?0+$/, "");
  if (signed) {
    return num > 0 ? `+${rounded}` : rounded;
  }
  return rounded;
}

function formatMoney(paise?: number | null, signed = false): string {
  if (paise === null || paise === undefined || Number.isNaN(Number(paise))) return "—";
  const num = Number(paise);
  const sign = signed && num > 0 ? "+" : num < 0 ? "-" : "";
  const rupees = Math.abs(num) / 100;
  return `${sign}₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatSlugLabel(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replaceAll("_", " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getInitials(name?: string | null): string {
  const clean = (name ?? "").trim();
  if (!clean) return "SY";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function normalizeSourceDocType(doc: SourceDocument | null | undefined, refType?: string | null): string {
  const raw = String(doc?.type || doc?.kind || refType || "")
    .toLowerCase()
    .trim();
  if (raw.includes("goods_receipt") || raw === "grn" || raw.includes("purchase_order")) return "grn_po";
  if (raw.includes("purchase_return") || raw.includes("return_replacement")) return "purchase_return";
  if (raw.includes("transfer")) return "transfer";
  if (raw.includes("indent")) return "org_indent";
  if (raw.includes("order") || raw.includes("sale")) return "order_sale";
  if (raw.includes("count")) return "stock_count";
  if (raw.includes("batch") || raw.includes("expir") || raw.includes("recall")) return "batch_expiry";
  if (raw.includes("opening") && (raw.includes("import") || raw.includes("revers"))) return "opening_import";
  if (raw.includes("bulk") || raw.includes("import")) return "bulk_import";
  return raw || "generic";
}

function resolveDocTitle(doc: SourceDocument | null | undefined, refType?: string | null): string {
  if (doc?.title) return doc.title;
  if (doc?.label) return doc.label;
  const raw = String(doc?.type || doc?.kind || refType || "").toLowerCase();
  const map: Record<string, string> = {
    opening_stock: "Opening Stock Entry",
    goods_receipt: "Goods Receipt Note (GRN)",
    purchase_order: "Purchase Order",
    stock_transfer: "Stock Transfer",
    transfer: "Stock Transfer",
    order: "Online Order",
    online_order: "Online Order",
    sale: "POS Sale Invoice",
    pos_sale: "POS Sale Invoice",
    sale_credit_note: "Sale Credit Note",
    order_return: "Order Return (RMA)",
    stock_count: "Physical Stock Count",
    stock_batch: "Stock Batch Entry",
    batch_write_off: "Batch Expiry Write-off",
    purchase_return: "Purchase Return (Debit Note)",
    supplier_return_replacement: "Supplier Replacement Claim",
    org_stock_indent: "Central Supply Indent",
    opening_stock_import: "Opening Stock Import",
    opening_stock_import_reversal: "Opening Stock Reversal",
    bulk_import: "Bulk Product Import",
    manual_segregation: "Condition Segregation",
    integration_sync: "External Channel Sync",
    franchise_adjustment: "Franchise Adjustment",
  };
  return map[raw] || (raw ? formatSlugLabel(raw) : "Source Reference");
}

function resolveDocHref(doc: SourceDocument | null | undefined, fallbackHref?: string | null): string | null {
  if (doc?.href) return doc.href;
  if (doc?.url) return doc.url;
  if (doc?.purchase_order_id || doc?.po_id) {
    return `/purchases/${encodeURIComponent(String(doc.purchase_order_id || doc.po_id))}`;
  }
  if (doc?.order_id) return `/orders/${encodeURIComponent(String(doc.order_id))}`;
  if (doc?.sale_id) return `/orders/${encodeURIComponent(String(doc.sale_id))}`;
  const kind = normalizeSourceDocType(doc);
  if (kind === "transfer" && doc?.id) return `/warehouse/transfers/${encodeURIComponent(String(doc.id))}`;
  if (kind === "org_indent") return "/organization/central-supply";
  if (kind === "stock_count") return "/inventory/counts";
  if (kind === "batch_expiry") return "/inventory/expiry";
  if (kind === "purchase_return") return "/inventory/purchase-returns";
  if (kind === "opening_import") return "/inventory/opening-stock";
  return fallbackHref || null;
}

function summarizeAuditMeta(meta?: Record<string, unknown> | null): string | null {
  if (!meta || typeof meta !== "object") return null;
  const pairs: string[] = [];
  for (const [k, v] of Object.entries(meta)) {
    if (v === null || v === undefined || v === "") continue;
    if (typeof v === "object") continue;
    pairs.push(`${k.replaceAll("_", " ")}: ${String(v)}`);
    if (pairs.length >= 3) break;
  }
  return pairs.length > 0 ? pairs.join(" · ") : null;
}

export default function StockMovementDetailPage() {
  const params = useParams<{ id: string }>();
  const movementId = typeof params?.id === "string" ? params.id : "";

  const [detail, setDetail] = useState<MovementDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!movementId) return;
    setLoading(true);
    setError(null);
    setImgFailed(false);
    try {
      const res = await fetch(`/api/v1/inventory/movements/${encodeURIComponent(movementId)}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.status === 401 && typeof window !== "undefined") {
        window.location.href = "/login";
        return;
      }
      const json = (await res.json().catch(() => null)) as {
        data?: MovementDetailPayload & { entry?: MovementDetailPayload; movement?: MovementDetailPayload };
        error?: { message?: string };
        message?: string;
      } | null;

      if (!res.ok) {
        setError(json?.error?.message || json?.message || "Could not load stock movement entry.");
        setDetail(null);
        return;
      }

      const raw = json?.data;
      if (!raw) {
        setError("Movement entry not found.");
        setDetail(null);
        return;
      }
      const merged: MovementDetailPayload = raw.movement
        ? { ...raw, ...raw.movement }
        : raw.entry
          ? { ...raw, ...raw.entry }
          : raw;
      setDetail(merged);
    } catch {
      setError("Network error while loading stock movement details.");
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [movementId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  function handleCopyId() {
    if (!detail?.id) return;
    void navigator.clipboard?.writeText(detail.id).then(() => {
      setCopiedId(true);
      notify.success("Ledger Entry ID copied.");
      window.setTimeout(() => setCopiedId(false), 1800);
    });
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-5 pb-10">
        <div className="flex items-center justify-between gap-3">
          <div className="h-8 w-56 animate-pulse rounded-xl bg-surface-muted" />
          <div className="h-8 w-64 animate-pulse rounded-xl bg-surface-muted" />
        </div>
        <div className="h-44 animate-pulse rounded-2xl border border-line bg-surface" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="h-72 animate-pulse rounded-2xl border border-line bg-surface lg:col-span-2" />
          <div className="h-72 animate-pulse rounded-2xl border border-line bg-surface" />
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 pb-10">
        <Link
          href="/inventory/movements"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-ink"
        >
          <ArrowLeft className="size-3.5" />
          <span>Back to Stock Movements</span>
        </Link>
        <ErrorStateBanner
          title="Unable to load stock movement"
          message={error || "This stock movement entry could not be found."}
          onRetry={() => void loadDetail()}
        />
      </div>
    );
  }

  const typeKey = (detail.type_key || "adjustment").toLowerCase();
  const typeMeta = TYPE_META[typeKey] ?? TYPE_META.adjustment!;
  const TypeIcon = typeMeta.Icon;

  // Bind directly to `detail.item` with safe fallback to legacy `detail.product` / flat fields
  const item = detail.item ?? detail.product ?? null;
  const itemId = item?.id ?? item?.store_item_id ?? detail.store_item_id ?? null;
  const itemName = item?.name || detail.item_name || item?.sku || detail.sku || "Inventory Item";
  const itemSku = item?.sku || detail.sku || null;
  const itemImage = !imgFailed ? (item?.image_url || item?.image || null) : null;
  const itemCategory = item?.category || item?.category_name || null;
  const itemBrand = item?.brand || item?.brand_name || null;
  const unitShort = item?.unit_short || detail.unit_short || "pcs";
  const hsnCode = item?.hsn_code || null;
  const inventoryClassification = item?.inventory_classification || null;
  const batchTracked = Boolean(item?.enable_batch_tracking);

  // Bind directly to `detail.balance` with safe fallbacks
  const bal = detail.balance ?? null;
  const legacyStock = detail.current_stock ?? detail.stock_snapshot ?? null;
  const qtyDelta = Number(bal?.delta ?? detail.qty_delta ?? 0);
  const balanceBefore = bal?.before ?? detail.balance_before ?? null;
  const balanceAfter =
    bal?.after ??
    detail.balance_after ??
    (balanceBefore !== null ? balanceBefore + qtyDelta : null);
  const currentOnHand = bal?.current_on_hand ?? legacyStock?.on_hand ?? null;
  const currentReserved = bal?.current_reserved ?? legacyStock?.reserved ?? null;
  const currentAvailable =
    bal?.current_available ??
    legacyStock?.available ??
    (currentOnHand !== null ? Math.max(0, currentOnHand - (currentReserved ?? 0)) : null);
  const reorderPoint =
    bal?.reorder_point ?? item?.reorder_point ?? legacyStock?.reorder_point ?? null;

  // Valuation
  const valuation = detail.valuation ?? detail.cost_valuation ?? null;
  const postingUnitCost =
    valuation?.posting_unit_cost_paise ??
    valuation?.unit_cost_paise ??
    detail.posting_unit_cost_paise ??
    detail.unit_cost_paise ??
    null;
  const totalValueImpact =
    valuation?.total_value_paise ??
    valuation?.total_value_impact_paise ??
    valuation?.value_impact_paise ??
    detail.total_value_paise ??
    (postingUnitCost !== null ? Math.round(qtyDelta * postingUnitCost) : null);
  const weightedAvgCost =
    valuation?.current_cost_paise ??
    valuation?.weighted_avg_cost_paise ??
    detail.current_cost_paise ??
    item?.cost_paise ??
    null;
  const sellingPrice =
    valuation?.selling_price_paise ?? detail.selling_price_paise ?? item?.selling_price_paise ?? null;
  const mrpPrice = valuation?.mrp_paise ?? detail.mrp_paise ?? item?.mrp_paise ?? null;

  // Location & Actor
  const locationId = detail.location?.id || detail.store_id || null;
  const locationName = detail.location?.name || detail.location_name || "Location";
  const locationCode = detail.location?.code || detail.location_code || null;
  const locationRole = (detail.location?.location_role || detail.location_role || "store").toLowerCase();
  const locationAddress = detail.location?.address_line || detail.location?.address || null;
  const locationCity = detail.location?.city || null;
  const locationPincode = detail.location?.pincode || null;

  const actorName = detail.actor?.name || detail.actor_name || "System";
  const actorEmail = detail.actor?.email || null;

  // Notes / Reason
  const rawNote = (detail.note || detail.notes || "").trim();
  const rawReason = (detail.reason || "").trim();
  const displayNote =
    rawNote && rawReason && rawNote.toLowerCase() !== rawReason.toLowerCase()
      ? `${rawNote} — ${rawReason}`
      : rawNote || rawReason || "";

  // Navigation
  const prevId =
    detail.prev_movement_id ?? detail.navigation?.prev_id ?? detail.navigation?.previous_id ?? null;
  const nextId = detail.next_movement_id ?? detail.navigation?.next_id ?? null;

  // Source Document & Nested Fields
  const sourceDoc = detail.source_document ?? null;
  const sourceDocKind = normalizeSourceDocType(sourceDoc, detail.reference_type);
  const sourceDocTitle = resolveDocTitle(sourceDoc, detail.reference_type);
  const sourceDocHref = resolveDocHref(sourceDoc, detail.source_href);

  const docNumber =
    sourceDoc?.number ||
    sourceDoc?.grn_number ||
    sourceDoc?.po_number ||
    sourceDoc?.purchase_order_number ||
    sourceDoc?.transfer_number ||
    sourceDoc?.order_number ||
    sourceDoc?.sale_number ||
    sourceDoc?.count_number ||
    null;
  const supplierName = sourceDoc?.supplier?.name || sourceDoc?.supplier_name || null;
  const supplierId = sourceDoc?.supplier?.id || sourceDoc?.supplier_id || null;
  const fromStoreName = sourceDoc?.from_store?.name || sourceDoc?.from_store_name || null;
  const toStoreName = sourceDoc?.to_store?.name || sourceDoc?.to_store_name || null;
  const customerName = sourceDoc?.customer?.name || sourceDoc?.customer_name || null;
  const customerPhone = sourceDoc?.customer?.phone || sourceDoc?.customer_phone || null;
  const docTotalPaise =
    sourceDoc?.total_paise ?? sourceDoc?.amount_paise ?? sourceDoc?.refund_amount_paise ?? null;

  const firstBatch = Array.isArray(sourceDoc?.batches) && sourceDoc.batches.length > 0 ? sourceDoc.batches[0] : null;
  const matchedLine =
    Array.isArray(sourceDoc?.lines) && itemId
      ? sourceDoc.lines.find((ln) => String(ln.store_item_id ?? "") === String(itemId)) ?? null
      : null;

  const batchNumber =
    sourceDoc?.batch_number ||
    (sourceDoc?.type === "stock_batch" || sourceDoc?.type === "batch_write_off" ? sourceDoc.number : null) ||
    firstBatch?.batch_number ||
    matchedLine?.batch_number ||
    null;
  const expiryDate =
    sourceDoc?.expiry_date || firstBatch?.expiry_date || matchedLine?.expires_on || null;
  const mfgDate =
    sourceDoc?.manufacturing_date || sourceDoc?.mfg_date || firstBatch?.manufacturing_date || null;

  const countedQty = sourceDoc?.counted_qty ?? matchedLine?.counted_qty ?? null;
  const expectedQty =
    sourceDoc?.expected_qty ?? matchedLine?.expected_qty ?? matchedLine?.system_qty ?? null;
  const varianceQty =
    sourceDoc?.variance_qty ??
    matchedLine?.variance_qty ??
    (countedQty !== null && expectedQty !== null ? Number(countedQty) - Number(expectedQty) : null);

  const importRows = sourceDoc?.total_rows ?? sourceDoc?.rows_count ?? null;

  // Collections
  const siblings = Array.isArray(detail.sibling_movements) ? detail.sibling_movements : [];
  const buckets = Array.isArray(detail.condition_buckets) ? detail.condition_buckets : [];
  const auditLogs = Array.isArray(detail.audit_logs)
    ? detail.audit_logs
    : Array.isArray(detail.audit_trail)
      ? detail.audit_trail
      : [];

  // Stock health dot for Live Stock Now
  const isOutOfStock = currentAvailable !== null && currentAvailable <= 0;
  const isLowStock =
    !isOutOfStock &&
    currentAvailable !== null &&
    reorderPoint !== null &&
    reorderPoint > 0 &&
    currentAvailable <= reorderPoint;

  const occurredDisplay = formatDateTime(detail.occurred_at || detail.created_at);
  const shortEntryId = detail.id.slice(0, 8);
  const classificationLabel =
    inventoryClassification && inventoryClassification !== "company_non_food"
      ? formatSlugLabel(inventoryClassification)
      : null;

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-10 print:max-w-none print:space-y-4 print:pb-0">
      {/* Print-Only Formal Voucher Banner */}
      <div className="hidden items-center justify-between border-b border-line pb-3 print:flex">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">
            Stock Movement Voucher
          </p>
          <p className="font-mono text-xs font-semibold text-ink">Entry #{detail.id}</p>
        </div>
        <div className="text-right text-[11px] text-muted">
          <div>Posted: {occurredDisplay}</div>
          <div>Location: {locationName}</div>
        </div>
      </div>

      {/* Crisp Single-Line Header Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/inventory/movements"
            aria-label="Back to Stock Movements"
            className="grid size-8 shrink-0 place-items-center rounded-xl border border-line bg-surface text-muted shadow-2xs transition hover:bg-surface-muted hover:text-ink"
          >
            <ArrowLeft className="size-4" />
          </Link>

          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
            <Link
              href="/inventory/movements"
              className="font-medium text-muted transition hover:text-ink"
            >
              Stock Movements
            </Link>
            <ChevronRight className="size-3.5 shrink-0 text-faint" />
            <span className="truncate rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11.5px] font-semibold text-ink">
              #{shortEntryId}
            </span>
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Grouped Prev / Next Stepper */}
          <div className="inline-flex items-center rounded-xl border border-line bg-surface p-0.5 shadow-2xs">
            {prevId ? (
              <Link
                href={`/inventory/movements/${encodeURIComponent(prevId)}`}
                title="Previous movement for this item"
                aria-label="Previous movement"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink transition hover:bg-surface-muted"
              >
                <ChevronLeft className="size-4" />
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted opacity-35"
              >
                <ChevronLeft className="size-4" />
              </span>
            )}
            <span className="h-4 w-px bg-line" />
            {nextId ? (
              <Link
                href={`/inventory/movements/${encodeURIComponent(nextId)}`}
                title="Next movement for this item"
                aria-label="Next movement"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink transition hover:bg-surface-muted"
              >
                <ChevronRight className="size-4" />
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted opacity-35"
              >
                <ChevronRight className="size-4" />
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleCopyId}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            {copiedId ? (
              <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="size-3.5 text-muted" />
            )}
            <span>{copiedId ? "Copied" : "Copy ID"}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <Printer className="size-3.5 text-muted" />
            <span>Print Voucher</span>
          </button>

          <button
            type="button"
            onClick={() => void loadDetail()}
            title="Refresh movement entry"
            aria-label="Refresh movement entry"
            className="grid size-8 place-items-center rounded-xl border border-line bg-surface text-muted shadow-2xs transition hover:bg-surface-muted hover:text-ink"
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      </header>

      {/* SURFACE 1 — Unified Hero Voucher Card */}
      <section className="print-avoid-break overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs print:shadow-none">
        {/* Clean 3px Movement-Type Accent Strip */}
        <div className={`h-[3px] w-full ${typeMeta.strip}`} aria-hidden="true" />

        {/* Upper Band: Identity + Signed Qty & Value Impact */}
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex min-w-0 items-start gap-4">
            {/* 48x48 Product Thumbnail or Tinted Package Icon */}
            <div className="relative size-12 shrink-0 overflow-hidden rounded-xl border border-line bg-surface-muted">
              {itemImage ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={itemImage}
                  alt={itemName}
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className={`grid h-full w-full place-items-center ${typeMeta.iconBox}`}>
                  <Package className="size-5" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {itemId ? (
                  <Link
                    href={`/products/${encodeURIComponent(itemId)}`}
                    className="group inline-flex items-center gap-1.5 text-lg font-semibold tracking-tight text-ink transition hover:text-accent sm:text-xl"
                  >
                    <span className="truncate">{itemName}</span>
                    <ExternalLink className="size-3.5 shrink-0 text-faint transition group-hover:text-accent print:hidden" />
                  </Link>
                ) : (
                  <h1 className="truncate text-lg font-semibold tracking-tight text-ink sm:text-xl">
                    {itemName}
                  </h1>
                )}
              </div>

              {/* Inline Metadata Pills */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${typeMeta.pill}`}
                >
                  <TypeIcon className="size-3" />
                  <span>{detail.kind || typeMeta.label}</span>
                </span>

                {itemSku ? (
                  <span className="inline-flex items-center rounded-md border border-line bg-surface-muted/70 px-2 py-0.5 font-mono text-[11px] font-medium text-ink">
                    {itemSku}
                  </span>
                ) : null}

                {itemCategory ? (
                  <span className="inline-flex items-center rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                    {itemCategory}
                  </span>
                ) : null}

                {itemBrand ? (
                  <span className="inline-flex items-center rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                    {itemBrand}
                  </span>
                ) : null}

                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="size-3.5" />
                  <span>Immutable Ledger</span>
                </span>

                <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                  <Clock className="size-3 text-faint" />
                  <span>{occurredDisplay}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Right: Bold Signed Quantity & Signed Value Impact */}
          <div className="flex shrink-0 flex-row items-baseline justify-between gap-4 border-t border-line pt-4 sm:flex-col sm:items-end sm:justify-center sm:gap-1 sm:border-t-0 sm:pt-0">
            <div className="flex items-baseline gap-1.5">
              <span
                className={`text-2xl font-semibold tracking-tight tabular-nums sm:text-[28px] sm:leading-none ${
                  qtyDelta >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {formatQty(qtyDelta, true)}
              </span>
              <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                {unitShort}
              </span>
            </div>

            {totalValueImpact !== null ? (
              <div className="text-right">
                <span
                  className={`text-sm font-semibold tabular-nums ${
                    totalValueImpact >= 0
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  {formatMoney(totalValueImpact, true)}
                </span>
                <span className="ml-1.5 text-[11px] text-muted">
                  {qtyDelta >= 0 ? "inflow" : "outflow"}
                </span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Integrated Stock Progression Strip (Single Cohesive Band — Zero Floating Boxes) */}
        <div className="flex flex-col gap-3.5 border-t border-line bg-surface-muted/35 px-5 py-3.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          {/* Equation Flow: Before -> Change -> After */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-5">
            <div className="flex items-baseline gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                Before
              </span>
              <span className="text-sm font-semibold tabular-nums text-ink">
                {formatQty(balanceBefore)}{" "}
                <span className="text-xs font-normal text-muted">{unitShort}</span>
              </span>
            </div>

            <ArrowRight className="size-3.5 shrink-0 text-faint" aria-hidden="true" />

            <div className="flex items-baseline gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                Change
              </span>
              <span
                className={`text-sm font-semibold tabular-nums ${
                  qtyDelta >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {formatQty(qtyDelta, true)}{" "}
                <span className="text-xs font-normal opacity-80">{unitShort}</span>
              </span>
            </div>

            <ArrowRight className="size-3.5 shrink-0 text-faint" aria-hidden="true" />

            <div className="flex items-baseline gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                After
              </span>
              <span className="text-sm font-semibold tabular-nums text-ink">
                {formatQty(balanceAfter)}{" "}
                <span className="text-xs font-normal text-muted">{unitShort}</span>
              </span>
            </div>
          </div>

          {/* Right: Live Stock Now */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line/80 pt-2.5 lg:border-t-0 lg:border-l lg:border-line lg:pt-0 lg:pl-6">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs font-semibold tabular-nums text-ink shadow-2xs">
              <span
                className={`size-1.5 rounded-full ${
                  isOutOfStock
                    ? "bg-rose-500"
                    : isLowStock
                      ? "bg-amber-500"
                      : "bg-emerald-500"
                }`}
              />
              <span>
                {formatQty(currentAvailable)} {unitShort} available
              </span>
            </span>

            <span className="text-[11.5px] tabular-nums text-muted">
              {formatQty(currentOnHand)} on hand
              {currentReserved !== null ? ` · ${formatQty(currentReserved)} reserved` : ""}
              {reorderPoint !== null ? ` · ROP ${formatQty(reorderPoint)}` : ""}
            </span>
          </div>
        </div>
      </section>

      {/* Balanced 2-Column Body */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
        {/* LEFT COLUMN (2/3) — Surface 2: Ledger Valuation & Posting Details */}
        <div className="space-y-5 lg:col-span-2">
          <section className="print-avoid-break overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs print:shadow-none">
            {/* 4-Column Financial Strip with Crisp Hairline Dividers */}
            <div className="grid grid-cols-2 divide-y divide-line border-b border-line sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
              <div className="p-4 sm:p-5">
                <p className="text-[11px] font-medium text-muted">Posting Unit Cost</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-ink sm:text-lg">
                  {formatMoney(postingUnitCost)}
                </p>
                <p className="mt-0.5 text-[11px] text-faint">per {unitShort}</p>
              </div>

              <div className="border-l border-line p-4 sm:border-l-0 sm:p-5">
                <p className="text-[11px] font-medium text-muted">Total Value Impact</p>
                <p
                  className={`mt-1 text-base font-semibold tabular-nums sm:text-lg ${
                    totalValueImpact === null
                      ? "text-ink"
                      : totalValueImpact >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  {formatMoney(totalValueImpact, true)}
                </p>
                <p className="mt-0.5 text-[11px] text-faint">delta × unit cost</p>
              </div>

              <div className="p-4 sm:p-5">
                <p className="text-[11px] font-medium text-muted">Weighted Avg Cost</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-ink sm:text-lg">
                  {formatMoney(weightedAvgCost)}
                </p>
                <p className="mt-0.5 text-[11px] text-faint">current item cost</p>
              </div>

              <div className="border-l border-line p-4 sm:border-l-0 sm:p-5">
                <p className="text-[11px] font-medium text-muted">Active Selling / MRP</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-ink sm:text-lg">
                  {formatMoney(sellingPrice)}
                </p>
                <p className="mt-0.5 text-[11px] tabular-nums text-faint">
                  {mrpPrice !== null ? `MRP ${formatMoney(mrpPrice)}` : "catalog rate"}
                </p>
              </div>
            </div>

            {/* Structured Key-Value Ledger Details (Populated Fields Only) */}
            <dl className="divide-y divide-line/60 px-5 py-1 sm:px-6">
              {displayNote ? (
                <div className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-3 sm:gap-4">
                  <dt className="text-xs font-medium text-muted">Posting Note / Reason</dt>
                  <dd className="text-[13px] leading-relaxed text-ink sm:col-span-2">
                    {displayNote}
                  </dd>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="text-xs font-medium text-muted">Movement Type</dt>
                <dd className="flex flex-wrap items-center gap-2 text-[13px] text-ink sm:col-span-2">
                  <span className="font-semibold">{detail.kind || typeMeta.label}</span>
                  {detail.reason_code ? (
                    <span className="rounded-md border border-line bg-surface-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-muted">
                      {detail.reason_code}
                    </span>
                  ) : detail.reference_type ? (
                    <span className="rounded-md border border-line bg-surface-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-muted">
                      {detail.reference_type}
                    </span>
                  ) : null}
                </dd>
              </div>

              <div className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-3 sm:gap-4">
                <dt className="text-xs font-medium text-muted">Ledger Entry ID</dt>
                <dd className="flex flex-wrap items-center gap-2 sm:col-span-2">
                  <code className="break-all font-mono text-xs text-ink">{detail.id}</code>
                  <button
                    type="button"
                    onClick={handleCopyId}
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted transition hover:text-ink print:hidden"
                  >
                    {copiedId ? (
                      <>
                        <Check className="size-3 text-emerald-600 dark:text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </dd>
              </div>

              {detail.reference_type || detail.reference_id ? (
                <div className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-3 sm:gap-4">
                  <dt className="text-xs font-medium text-muted">Reference</dt>
                  <dd className="flex flex-wrap items-center gap-2 text-xs text-ink sm:col-span-2">
                    {detail.reference_type ? (
                      <span className="font-medium capitalize">
                        {detail.reference_type.replaceAll("_", " ")}
                      </span>
                    ) : null}
                    {detail.reference_id ? (
                      <code className="break-all rounded-md border border-line bg-surface-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-muted">
                        {detail.reference_id}
                      </code>
                    ) : null}
                  </dd>
                </div>
              ) : null}

              {batchNumber || expiryDate || mfgDate ? (
                <div className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-3 sm:gap-4">
                  <dt className="text-xs font-medium text-muted">Batch &amp; Expiry</dt>
                  <dd className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink sm:col-span-2">
                    {batchNumber ? (
                      <span className="font-mono font-semibold">{batchNumber}</span>
                    ) : null}
                    {mfgDate ? (
                      <span className="text-muted">Mfg: {formatShortDate(mfgDate)}</span>
                    ) : null}
                    {expiryDate ? (
                      <span className="text-muted">Exp: {formatShortDate(expiryDate)}</span>
                    ) : null}
                  </dd>
                </div>
              ) : null}

              {hsnCode || classificationLabel || batchTracked ? (
                <div className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-3 sm:gap-4">
                  <dt className="text-xs font-medium text-muted">HSN &amp; Classification</dt>
                  <dd className="flex flex-wrap items-center gap-2 text-xs text-ink sm:col-span-2">
                    {hsnCode ? (
                      <span className="rounded-md border border-line bg-surface-muted/70 px-2 py-0.5 font-mono text-[11px]">
                        HSN {hsnCode}
                      </span>
                    ) : null}
                    {classificationLabel ? (
                      <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] text-muted">
                        {classificationLabel}
                      </span>
                    ) : null}
                    {batchTracked ? (
                      <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/35 dark:bg-indigo-950/45 dark:text-indigo-300">
                        Batch Tracked
                      </span>
                    ) : null}
                  </dd>
                </div>
              ) : null}
            </dl>

            {/* Compact Audit Trail OR Subtle 1-Line Immutable Verified Footer */}
            {auditLogs.length > 0 ? (
              <div className="border-t border-line bg-surface-muted/25 px-5 py-4 sm:px-6">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Audit Trail ({auditLogs.length})
                  </h2>
                  {itemId ? (
                    <Link
                      href={`/inventory/movements?item_id=${encodeURIComponent(itemId)}`}
                      className="text-xs font-semibold text-accent hover:underline print:hidden"
                    >
                      All SKU movements →
                    </Link>
                  ) : null}
                </div>
                <ol className="space-y-2.5">
                  {auditLogs.map((entry, idx) => {
                    const summary =
                      entry.summary ||
                      entry.description ||
                      summarizeAuditMeta(entry.meta ?? entry.metadata);
                    return (
                      <li
                        key={entry.id || `${entry.action || "audit"}-${idx}`}
                        className="flex items-start gap-2.5 text-xs"
                      >
                        <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono font-semibold text-ink">
                              {entry.action || entry.event || "inventory.post"}
                            </span>
                            <span className="text-muted">
                              by {entry.actor_name || entry.user_name || "System"}
                            </span>
                            <span className="text-[11px] text-faint">
                              {formatDateTime(entry.created_at || entry.occurred_at)}
                            </span>
                          </div>
                          {summary ? (
                            <p className="mt-0.5 text-[11.5px] text-muted">{summary}</p>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-muted/25 px-5 py-3 text-xs text-muted sm:px-6">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Immutable ledger entry — no post-posting amendments</span>
                </span>
                {itemId ? (
                  <Link
                    href={`/inventory/movements?item_id=${encodeURIComponent(itemId)}`}
                    className="inline-flex items-center gap-1 font-semibold text-accent hover:underline print:hidden"
                  >
                    <History className="size-3" />
                    <span>All SKU movements</span>
                  </Link>
                ) : null}
              </div>
            )}
          </section>

          {/* Conditional Sibling Movements on Same Document */}
          {siblings.length > 0 ? (
            <section className="print-avoid-break overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs print:shadow-none">
              <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Related Document Lines ({siblings.length})
                </h2>
                <span className="text-[11px] text-faint">Posted under the same reference</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-medium text-muted">
                      <th className="px-5 py-2.5">Item</th>
                      <th className="px-4 py-2.5">Location</th>
                      <th className="px-4 py-2.5 text-right">Qty Delta</th>
                      <th className="px-4 py-2.5 text-right">Unit Cost</th>
                      <th className="px-5 py-2.5 text-right print:hidden">Entry</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {siblings.map((sib) => (
                      <tr key={sib.id} className="transition hover:bg-surface-muted/30">
                        <td className="px-5 py-2.5">
                          <div className="font-semibold text-ink">
                            {sib.item_name || sib.sku || "Item"}
                          </div>
                          {sib.sku ? (
                            <div className="font-mono text-[10.5px] text-muted">{sib.sku}</div>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 text-muted">{sib.location_name || "—"}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                          <span
                            className={
                              sib.qty_delta >= 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-600 dark:text-rose-400"
                            }
                          >
                            {formatQty(sib.qty_delta, true)} {sib.unit_short || unitShort}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-ink">
                          {formatMoney(sib.unit_cost_paise)}
                        </td>
                        <td className="px-5 py-2.5 text-right print:hidden">
                          <Link
                            href={`/inventory/movements/${encodeURIComponent(sib.id)}`}
                            className="font-semibold text-accent hover:underline"
                          >
                            Inspect →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {/* Conditional Condition Buckets */}
          {buckets.length > 0 ? (
            <section className="print-avoid-break overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs print:shadow-none">
              <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
                <Layers className="size-3.5 text-muted" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Condition Buckets ({buckets.length})
                </h2>
              </div>
              <div className="divide-y divide-line">
                {buckets.map((b, idx) => (
                  <div
                    key={b.id || `${b.condition || b.bucket || "bucket"}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <StatusBadge status={b.condition || b.bucket || b.status || "active"} />
                      <span className="font-semibold capitalize text-ink">
                        {(b.label || b.condition || b.bucket || "Bucket").replaceAll("_", " ")}
                      </span>
                      {b.reason || b.notes ? (
                        <span className="text-muted">· {b.reason || b.notes}</span>
                      ) : null}
                    </div>
                    <span className="font-semibold tabular-nums text-ink">
                      {formatQty(b.qty ?? b.on_hand)}{" "}
                      <span className="font-normal text-muted">{unitShort}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        {/* RIGHT COLUMN (1/3) — Surface 3: Unified Context & Source Card */}
        <aside className="print-avoid-break overflow-hidden rounded-2xl border border-line bg-surface divide-y divide-line shadow-2xs print:shadow-none">
          {/* Section A — Location */}
          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Location
              </span>
              <span className="rounded-full border border-line bg-surface-muted/70 px-2 py-0.5 text-[10.5px] font-medium text-muted">
                {locationRole === "warehouse" ? "Warehouse" : "Retail Store"}
              </span>
            </div>

            <div className="mt-3 flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted/60 text-ink">
                {locationRole === "warehouse" ? (
                  <Warehouse className="size-4 text-amber-600 dark:text-amber-400" />
                ) : (
                  <Store className="size-4 text-sky-600 dark:text-sky-400" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">{locationName}</p>
                {locationCode || locationCity || locationPincode ? (
                  <p className="mt-0.5 text-xs text-muted">
                    {[locationCode, locationCity, locationPincode].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
                {locationAddress ? (
                  <p className="mt-1 flex items-start gap-1 text-[11.5px] leading-snug text-faint">
                    <MapPin className="mt-0.5 size-3 shrink-0" />
                    <span>{locationAddress}</span>
                  </p>
                ) : null}
              </div>
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-4 text-xs print:hidden">
              {locationId ? (
                <Link
                  href={`/inventory/movements?store_id=${encodeURIComponent(locationId)}`}
                  className="font-semibold text-accent hover:underline"
                >
                  Branch Ledger →
                </Link>
              ) : null}
              <Link
                href={locationRole === "warehouse" ? "/warehouse" : "/inventory"}
                className="font-medium text-muted transition hover:text-ink"
              >
                Open Inventory →
              </Link>
            </div>
          </div>

          {/* Section B — Recorded By */}
          <div className="p-5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Recorded By
            </span>

            <div className="mt-3 flex items-center gap-3">
              <div
                aria-hidden="true"
                className="grid size-9 shrink-0 place-items-center rounded-full border border-accent/20 bg-accent-soft text-xs font-semibold text-accent"
              >
                {getInitials(actorName)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">{actorName}</p>
                {actorEmail ? (
                  <p className="truncate text-xs text-muted">{actorEmail}</p>
                ) : null}
              </div>
            </div>

            <p className="mt-3 flex items-center gap-1.5 text-[11.5px] text-muted">
              <Clock className="size-3 text-faint" />
              <span>{occurredDisplay}</span>
            </p>
          </div>

          {/* Section C — Linked Source Document */}
          {sourceDoc || detail.reference_type || detail.reference_id ? (
            <div className="p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Source Document
                </span>
                {sourceDoc?.status ? <StatusBadge status={sourceDoc.status} /> : null}
              </div>

              <div className="mt-3 flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-accent-soft/60 text-accent">
                  {sourceDocKind === "transfer" ? (
                    <Truck className="size-4" />
                  ) : sourceDocKind === "order_sale" ? (
                    <ShoppingBag className="size-4" />
                  ) : sourceDocKind === "stock_count" ? (
                    <ClipboardCheck className="size-4" />
                  ) : sourceDocKind === "batch_expiry" ? (
                    <AlertTriangle className="size-4" />
                  ) : sourceDocKind === "opening_import" || sourceDocKind === "bulk_import" ? (
                    <FileSpreadsheet className="size-4" />
                  ) : sourceDocKind === "purchase_return" ? (
                    <RotateCcw className="size-4" />
                  ) : (
                    <FileText className="size-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{sourceDocTitle}</p>
                  {docNumber ? (
                    <p className="mt-0.5 font-mono text-xs text-muted">{docNumber}</p>
                  ) : null}
                </div>
              </div>

              {/* Contextual Metadata Rows (Populated Only) */}
              <dl className="mt-3.5 space-y-2 text-xs">
                {sourceDoc?.purchase_order_number || sourceDoc?.po_number ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Purchase Order</dt>
                    <dd className="font-mono font-semibold text-ink">
                      {sourceDoc.purchase_order_id || sourceDoc.po_id ? (
                        <Link
                          href={`/purchases/${encodeURIComponent(String(sourceDoc.purchase_order_id || sourceDoc.po_id))}`}
                          className="text-accent hover:underline"
                        >
                          {sourceDoc.purchase_order_number || sourceDoc.po_number}
                        </Link>
                      ) : (
                        sourceDoc.purchase_order_number || sourceDoc.po_number
                      )}
                    </dd>
                  </div>
                ) : null}

                {supplierName ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Supplier</dt>
                    <dd className="truncate font-semibold text-ink">
                      {supplierId ? (
                        <Link
                          href={`/suppliers/${encodeURIComponent(String(supplierId))}`}
                          className="text-accent hover:underline"
                        >
                          {supplierName}
                        </Link>
                      ) : (
                        supplierName
                      )}
                    </dd>
                  </div>
                ) : null}

                {customerName ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Customer</dt>
                    <dd className="truncate text-right font-semibold text-ink">
                      {customerName}
                      {customerPhone ? (
                        <span className="ml-1 font-mono text-[11px] font-normal text-muted">
                          ({customerPhone})
                        </span>
                      ) : null}
                    </dd>
                  </div>
                ) : null}

                {fromStoreName || toStoreName ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="shrink-0 text-muted">Route</dt>
                    <dd className="flex items-center gap-1 truncate font-semibold text-ink">
                      <span className="truncate">{fromStoreName || "Origin"}</span>
                      <ArrowRight className="size-3 shrink-0 text-accent" />
                      <span className="truncate">{toStoreName || "Destination"}</span>
                    </dd>
                  </div>
                ) : null}

                {sourceDoc?.vehicle_number || sourceDoc?.driver_name ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Vehicle / Driver</dt>
                    <dd className="truncate font-medium text-ink">
                      {[sourceDoc.vehicle_number, sourceDoc.driver_name].filter(Boolean).join(" · ")}
                    </dd>
                  </div>
                ) : null}

                {sourceDoc?.channel || sourceDoc?.payment_method ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Channel</dt>
                    <dd className="font-medium capitalize text-ink">
                      {[sourceDoc.channel, sourceDoc.payment_method, sourceDoc.payment_status]
                        .filter(Boolean)
                        .join(" · ")}
                    </dd>
                  </div>
                ) : null}

                {countedQty !== null ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Count Variance</dt>
                    <dd className="font-semibold tabular-nums text-ink">
                      {formatQty(countedQty)} / {formatQty(expectedQty)}
                      {varianceQty !== null ? (
                        <span
                          className={`ml-1.5 ${
                            Number(varianceQty) >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          ({formatQty(Number(varianceQty), true)})
                        </span>
                      ) : null}
                    </dd>
                  </div>
                ) : null}

                {sourceDoc?.filename ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Import File</dt>
                    <dd className="truncate font-medium text-ink" title={sourceDoc.filename}>
                      {sourceDoc.filename}
                      {importRows !== null ? ` (${importRows} rows)` : ""}
                    </dd>
                  </div>
                ) : null}

                {sourceDoc?.provider ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Provider</dt>
                    <dd className="font-medium capitalize text-ink">{sourceDoc.provider}</dd>
                  </div>
                ) : null}

                {docTotalPaise !== null ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted">Document Total</dt>
                    <dd className="font-semibold tabular-nums text-ink">
                      {formatMoney(docTotalPaise)}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {sourceDoc?.recall_reason ? (
                <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/35 dark:bg-rose-950/40 dark:text-rose-200">
                  <span className="font-semibold">Write-off Reason:</span> {sourceDoc.recall_reason}
                </div>
              ) : null}

              {sourceDocHref ? (
                <Link
                  href={sourceDocHref}
                  className="mt-4 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover print:hidden"
                >
                  <span>Open Document</span>
                  <ExternalLink className="size-3.5" />
                </Link>
              ) : null}
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
