"use client";

import { Button, ErrorStateBanner, StatusBadge, notify } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  History,
  IndianRupee,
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
  UserRound,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

interface StockSnapshot {
  on_hand?: number | null;
  reserved?: number | null;
  available?: number | null;
  reorder_point?: number | null;
}

interface CostValuation {
  unit_cost_paise?: number | null;
  posting_unit_cost_paise?: number | null;
  total_value_impact_paise?: number | null;
  value_impact_paise?: number | null;
  weighted_avg_cost_paise?: number | null;
  current_cost_paise?: number | null;
  mrp_paise?: number | null;
  selling_price_paise?: number | null;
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
  // GRN / PO / Supplier
  grn_number?: string | null;
  po_id?: string | null;
  po_number?: string | null;
  purchase_order_id?: string | null;
  purchase_order_number?: string | null;
  supplier_id?: string | null;
  supplier_name?: string | null;
  invoice_number?: string | null;
  // Transfer
  transfer_number?: string | null;
  from_store_id?: string | null;
  from_store_name?: string | null;
  to_store_id?: string | null;
  to_store_name?: string | null;
  vehicle_number?: string | null;
  driver_name?: string | null;
  // Order / Sale
  order_id?: string | null;
  order_number?: string | null;
  sale_id?: string | null;
  sale_number?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  channel?: string | null;
  payment_method?: string | null;
  // Stock count
  count_number?: string | null;
  counted_qty?: number | null;
  expected_qty?: number | null;
  variance_qty?: number | null;
  // Batch / Expiry / Recall
  batch_id?: string | null;
  batch_number?: string | null;
  expiry_date?: string | null;
  mfg_date?: string | null;
  recall_reason?: string | null;
  // Purchase Return / Claim / Indent / Import
  return_number?: string | null;
  claim_number?: string | null;
  indent_number?: string | null;
  import_id?: string | null;
  filename?: string | null;
  rows_count?: number | null;
  notes?: string | null;
  meta?: Record<string, unknown> | null;
  [key: string]: unknown;
}

interface SiblingMovement {
  id: string;
  store_item_id?: string | null;
  item_name?: string | null;
  sku?: string | null;
  unit_short?: string | null;
  qty_delta: number;
  unit_cost_paise?: number | null;
  location_name?: string | null;
  type_key?: string | null;
  kind?: string | null;
  occurred_at?: string | null;
}

interface ConditionBucket {
  condition?: string | null;
  bucket?: string | null;
  label?: string | null;
  qty?: number | null;
  on_hand?: number | null;
  reserved?: number | null;
  notes?: string | null;
}

interface AuditTrailEntry {
  id?: string | null;
  action?: string | null;
  event?: string | null;
  actor_name?: string | null;
  user_name?: string | null;
  summary?: string | null;
  description?: string | null;
  ip_address?: string | null;
  created_at?: string | null;
  occurred_at?: string | null;
  metadata?: Record<string, unknown> | null;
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
  immutable_hash?: string | null;
  // Waterfall
  balance_before?: number | null;
  balance_after?: number | null;
  current_stock?: StockSnapshot | null;
  stock_snapshot?: StockSnapshot | null;
  // Valuation
  valuation?: CostValuation | null;
  cost_valuation?: CostValuation | null;
  // Context entities
  product?: {
    id?: string | null;
    store_item_id?: string | null;
    name?: string | null;
    sku?: string | null;
    barcode?: string | null;
    category_name?: string | null;
    brand_name?: string | null;
    unit_name?: string | null;
    unit_short?: string | null;
    status?: string | null;
    track_stock?: boolean | null;
    mrp_paise?: number | null;
    selling_price_paise?: number | null;
    cost_paise?: number | null;
  } | null;
  item_name?: string | null;
  sku?: string | null;
  location?: {
    id?: string | null;
    name?: string | null;
    code?: string | null;
    location_role?: string | null;
    city?: string | null;
    address?: string | null;
  } | null;
  location_name?: string | null;
  location_code?: string | null;
  location_role?: string | null;
  actor?: {
    id?: string | null;
    name?: string | null;
    email?: string | null;
    role?: string | null;
  } | null;
  actor_name?: string | null;
  // Linked records
  source_document?: SourceDocument | null;
  sibling_movements?: SiblingMovement[] | null;
  condition_buckets?: ConditionBucket[] | null;
  audit_trail?: AuditTrailEntry[] | null;
  navigation?: {
    prev_id?: string | null;
    previous_id?: string | null;
    next_id?: string | null;
    prev_occurred_at?: string | null;
    next_occurred_at?: string | null;
  } | null;
  prev_movement_id?: string | null;
  next_movement_id?: string | null;
}

const TYPE_META: Record<
  string,
  {
    strip: string;
    pill: string;
    label: string;
    Icon: typeof History;
  }
> = {
  opening: {
    strip: "bg-indigo-600",
    pill: "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/35 dark:bg-indigo-950/50 dark:text-indigo-300",
    label: "Opening Stock",
    Icon: PackagePlus,
  },
  purchase: {
    strip: "bg-emerald-600",
    pill: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/50 dark:text-emerald-300",
    label: "Purchase Receipt",
    Icon: ArrowDownLeft,
  },
  sale: {
    strip: "bg-sky-500",
    pill: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/35 dark:bg-sky-950/50 dark:text-sky-300",
    label: "Sale / Order",
    Icon: ArrowUpRight,
  },
  transfer: {
    strip: "bg-amber-500",
    pill: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-950/50 dark:text-amber-300",
    label: "Stock Transfer",
    Icon: ArrowLeftRight,
  },
  waste: {
    strip: "bg-rose-600",
    pill: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-300",
    label: "Waste / Write-off",
    Icon: Trash2,
  },
  count: {
    strip: "bg-violet-600",
    pill: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/35 dark:bg-violet-950/50 dark:text-violet-300",
    label: "Physical Count",
    Icon: ClipboardCheck,
  },
  adjustment: {
    strip: "bg-blue-600",
    pill: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/35 dark:bg-blue-950/50 dark:text-blue-300",
    label: "Adjustment",
    Icon: SlidersHorizontal,
  },
};

function formatQty(value?: number | null, signed = false): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const num = Number(value);
  const rounded = Math.abs(num - Math.round(num)) < 0.0001 ? String(Math.round(num)) : num.toFixed(3).replace(/\.?0+$/, "");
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
  return `${sign}₹${rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
    second: "2-digit",
  });
}

function normalizeSourceDocType(doc: SourceDocument | null | undefined, refType?: string | null): string {
  const raw = String(doc?.type || doc?.kind || refType || "").toLowerCase().trim();
  if (raw.includes("goods_receipt") || raw === "grn" || raw.includes("purchase_order")) return "grn_po";
  if (raw.includes("purchase_return")) return "purchase_return";
  if (raw.includes("supplier_claim") || raw.includes("claim")) return "supplier_claim";
  if (raw.includes("transfer")) return "transfer";
  if (raw.includes("indent")) return "org_indent";
  if (raw.includes("order") || raw.includes("sale")) return "order_sale";
  if (raw.includes("count")) return "stock_count";
  if (raw.includes("batch") || raw.includes("expir") || raw.includes("recall")) return "batch_expiry";
  if (raw.includes("opening") && (raw.includes("import") || raw.includes("revers"))) return "opening_import";
  if (raw.includes("bulk") || raw.includes("import")) return "bulk_import";
  return raw || "generic";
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
  if (kind === "org_indent") return "/organization/indents";
  if (kind === "stock_count") return "/inventory/counts";
  if (kind === "batch_expiry") return "/inventory/expiry";
  if (kind === "purchase_return" || kind === "supplier_claim") return "/purchases";
  if (kind === "opening_import") return "/products/opening";
  return fallbackHref || null;
}

export default function StockMovementDetailPage() {
  const params = useParams<{ id: string }>();
  const movementId = typeof params?.id === "string" ? params.id : "";

  const [detail, setDetail] = useState<MovementDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!movementId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/inventory/movements/${encodeURIComponent(movementId)}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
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
      // Support both flat `data` and nested `data.movement` / `data.entry`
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
      setCopied(true);
      notify.success("Movement Entry ID copied to clipboard.");
      window.setTimeout(() => setCopied(false), 1800);
    });
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded-xl bg-surface-muted" />
        <div className="h-44 animate-pulse rounded-2xl border border-line bg-surface" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="h-28 animate-pulse rounded-2xl border border-line bg-surface" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="space-y-4">
        <Link
          href="/inventory/movements"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft className="size-3.5" />
          Back to Stock Movements
        </Link>
        <ErrorStateBanner
          title="Unable to load movement entry"
          message={error || "This stock movement entry could not be found."}
          onRetry={() => void loadDetail()}
        />
      </div>
    );
  }

  const typeKey = (detail.type_key || "adjustment").toLowerCase();
  const typeMeta = TYPE_META[typeKey] ?? TYPE_META.adjustment!;
  const TypeIcon = typeMeta.Icon;

  const qtyDelta = Number(detail.qty_delta ?? 0);
  const unitShort = detail.product?.unit_short || detail.unit_short || "pcs";
  const itemName = detail.product?.name || detail.item_name || detail.sku || "Inventory Item";
  const itemSku = detail.product?.sku || detail.sku || "—";
  const storeItemId = detail.product?.store_item_id || detail.product?.id || detail.store_item_id || null;

  const locationId = detail.location?.id || detail.store_id || null;
  const locationName = detail.location?.name || detail.location_name || "Location";
  const locationCode = detail.location?.code || detail.location_code || null;
  const locationRole = (detail.location?.location_role || detail.location_role || "store").toLowerCase();

  const actorName = detail.actor?.name || detail.actor_name || "System";
  const actorEmail = detail.actor?.email || null;
  const actorRole = detail.actor?.role || null;
  const noteText = detail.note || detail.notes || detail.reason || "";

  const currentStock = detail.current_stock ?? detail.stock_snapshot ?? null;
  const balanceBefore = detail.balance_before ?? null;
  const balanceAfter =
    detail.balance_after !== undefined && detail.balance_after !== null
      ? detail.balance_after
      : balanceBefore !== null
        ? balanceBefore + qtyDelta
        : null;

  const valuation = detail.valuation ?? detail.cost_valuation ?? null;
  const postingUnitCost =
    valuation?.posting_unit_cost_paise ?? valuation?.unit_cost_paise ?? detail.unit_cost_paise ?? null;
  const totalValueImpact =
    valuation?.total_value_impact_paise ??
    valuation?.value_impact_paise ??
    (postingUnitCost !== null ? Math.round(qtyDelta * postingUnitCost) : null);
  const weightedAvgCost =
    valuation?.weighted_avg_cost_paise ?? valuation?.current_cost_paise ?? detail.product?.cost_paise ?? null;
  const activeMrp = valuation?.mrp_paise ?? detail.product?.mrp_paise ?? null;
  const activeSellPrice = valuation?.selling_price_paise ?? detail.product?.selling_price_paise ?? null;

  const prevId = detail.navigation?.prev_id ?? detail.navigation?.previous_id ?? detail.prev_movement_id ?? null;
  const nextId = detail.navigation?.next_id ?? detail.next_movement_id ?? null;

  const sourceDoc = detail.source_document ?? null;
  const sourceDocKind = normalizeSourceDocType(sourceDoc, detail.reference_type);
  const sourceDocHref = resolveDocHref(sourceDoc, detail.source_href);

  const siblings = Array.isArray(detail.sibling_movements) ? detail.sibling_movements : [];
  const buckets = Array.isArray(detail.condition_buckets) ? detail.condition_buckets : [];
  const auditTrail = Array.isArray(detail.audit_trail) ? detail.audit_trail : [];

  return (
    <div className="space-y-5 pb-10">
      {/* Breadcrumb & Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <Link href="/inventory" className="font-medium hover:text-ink">
            Inventory
          </Link>
          <ChevronRight className="size-3.5 text-faint" />
          <Link href="/inventory/movements" className="font-medium hover:text-ink">
            Stock Movements
          </Link>
          <ChevronRight className="size-3.5 text-faint" />
          <span className="font-semibold text-ink font-mono">
            Entry {detail.id.slice(0, 8)}
          </span>
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-line bg-surface p-0.5 shadow-2xs">
            {prevId ? (
              <Link
                href={`/inventory/movements/${encodeURIComponent(prevId)}`}
                title="Previous movement for this SKU"
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
              >
                <ChevronLeft className="size-3.5" />
                <span>Previous</span>
              </Link>
            ) : (
              <span className="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted opacity-45">
                <ChevronLeft className="size-3.5" />
                <span>Previous</span>
              </span>
            )}
            <span className="h-4 w-px bg-line" />
            {nextId ? (
              <Link
                href={`/inventory/movements/${encodeURIComponent(nextId)}`}
                title="Next movement for this SKU"
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
              >
                <span>Next</span>
                <ChevronRight className="size-3.5" />
              </Link>
            ) : (
              <span className="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted opacity-45">
                <span>Next</span>
                <ChevronRight className="size-3.5" />
              </span>
            )}
          </div>

          <Button type="button" variant="secondary" size="sm" onClick={handleCopyId}>
            {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
            <span>{copied ? "Copied ID" : "Copy Entry ID"}</span>
          </Button>

          <Button type="button" variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="size-3.5" />
            <span>Print Movement Voucher</span>
          </Button>

          <Button type="button" variant="secondary" size="sm" onClick={() => void loadDetail()}>
            <RefreshCw className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Hero Card with Dynamic StatusStrip matching type_key */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-xs">
        <div className={`h-2 w-full ${typeMeta.strip}`} aria-hidden="true" />
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${typeMeta.pill}`}
                >
                  <TypeIcon className="size-3.5" />
                  <span>{detail.kind || typeMeta.label}</span>
                </span>

                {detail.reason_code ? (
                  <span className="inline-flex items-center rounded-md border border-line bg-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted">
                    {detail.reason_code}
                  </span>
                ) : null}

                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/45 dark:text-emerald-300">
                  <ShieldCheck className="size-3.5" />
                  <span>Immutable Ledger</span>
                </span>
              </div>

              <div>
                <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">{itemName}</h1>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span className="font-mono font-semibold text-ink/80">SKU: {itemSku}</span>
                  <span>·</span>
                  <span>Recorded {formatDateTime(detail.occurred_at || detail.created_at)}</span>
                  <span>·</span>
                  <span className="font-mono text-[11px]">ID: {detail.id}</span>
                </div>
              </div>
            </div>

            {/* Signed Qty Delta Pill */}
            <div className="flex flex-col items-end gap-1.5">
              <div
                className={`inline-flex items-baseline gap-2 rounded-2xl border px-4 py-2.5 shadow-2xs ${
                  qtyDelta >= 0
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-950/50 dark:text-rose-300"
                }`}
              >
                <span className="text-2xl font-extrabold tracking-tight tabular-nums">
                  {formatQty(qtyDelta, true)}
                </span>
                <span className="text-xs font-semibold uppercase tracking-wide opacity-80">
                  {unitShort}
                </span>
              </div>
              <span className="text-[11px] font-medium text-muted">
                {qtyDelta >= 0 ? "Stock Inflow" : "Stock Outflow"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 4-Card Stock Balance Waterfall */}
      <section aria-label="Stock Balance Waterfall">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted">
            Stock Balance Waterfall
          </h2>
          <span className="text-[11px] text-muted">Location ledger progression</span>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {/* Card 1: Balance Before */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted">
              <span>Balance Before</span>
              <History className="size-3.5 text-muted" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tabular-nums text-ink">
                {formatQty(balanceBefore)}
              </span>
              <span className="text-xs text-muted">{unitShort}</span>
            </div>
            <p className="mt-1 text-[11px] text-muted">Prior to this ledger posting</p>
          </div>

          {/* Card 2: Signed Delta */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted">
              <span>Signed Delta</span>
              {qtyDelta >= 0 ? (
                <ArrowDownLeft className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ArrowUpRight className="size-3.5 text-rose-600 dark:text-rose-400" />
              )}
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span
                className={`text-2xl font-bold tabular-nums ${
                  qtyDelta >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {formatQty(qtyDelta, true)}
              </span>
              <span className="text-xs text-muted">{unitShort}</span>
            </div>
            <p className="mt-1 text-[11px] text-muted">
              {detail.kind || typeMeta.label} posting
            </p>
          </div>

          {/* Card 3: Balance After */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted">
              <span>Balance After</span>
              <ArrowRight className="size-3.5 text-accent" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tabular-nums text-ink">
                {formatQty(balanceAfter)}
              </span>
              <span className="text-xs text-muted">{unitShort}</span>
            </div>
            <p className="mt-1 text-[11px] text-muted">Closing balance immediately after</p>
          </div>

          {/* Card 4: Live Current Stock */}
          <div className="rounded-2xl border border-accent/25 bg-accent-soft/30 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-accent">
              <span>Live Current Stock</span>
              <Boxes className="size-3.5 text-accent" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold tabular-nums text-ink">
                {formatQty(currentStock?.available ?? currentStock?.on_hand)}
              </span>
              <span className="text-xs text-muted">{unitShort} avail</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted tabular-nums">
              <span>On Hand: <strong className="text-ink">{formatQty(currentStock?.on_hand)}</strong></span>
              <span>Res: <strong className="text-ink">{formatQty(currentStock?.reserved)}</strong></span>
              <span>ROP: <strong className="text-ink">{formatQty(currentStock?.reorder_point)}</strong></span>
            </div>
          </div>
        </div>
      </section>

      {/* Cost Valuation Impact Card */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <IndianRupee className="size-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Cost Valuation Impact</h2>
              <p className="text-[11.5px] text-muted">
                Unit cost posted on this entry, total ledger value delta, and active item pricing
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-line bg-bg/50 p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Posting Unit Cost
            </div>
            <div className="mt-1.5 text-lg font-bold tabular-nums text-ink">
              {formatMoney(postingUnitCost)}
            </div>
            <div className="mt-0.5 text-[11px] text-muted">per {unitShort}</div>
          </div>

          <div className="rounded-xl border border-line bg-bg/50 p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Total Value Impact
            </div>
            <div
              className={`mt-1.5 text-lg font-bold tabular-nums ${
                totalValueImpact === null
                  ? "text-ink"
                  : totalValueImpact >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {formatMoney(totalValueImpact, true)}
            </div>
            <div className="mt-0.5 text-[11px] text-muted">qty_delta × unit_cost</div>
          </div>

          <div className="rounded-xl border border-line bg-bg/50 p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Weighted Avg Cost
            </div>
            <div className="mt-1.5 text-lg font-bold tabular-nums text-ink">
              {formatMoney(weightedAvgCost)}
            </div>
            <div className="mt-0.5 text-[11px] text-muted">Current inventory cost</div>
          </div>

          <div className="rounded-xl border border-line bg-bg/50 p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Active MRP &amp; Selling
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
              <span className="text-lg font-bold tabular-nums text-ink">
                {formatMoney(activeSellPrice)}
              </span>
              {activeMrp !== null ? (
                <span className="text-xs font-medium text-muted tabular-nums">
                  MRP {formatMoney(activeMrp)}
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 text-[11px] text-muted">Current catalog price</div>
          </div>
        </div>
      </section>

      {/* 3-Column Context Cards: Product · Location · Recorded By & Note */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Product */}
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
                <Package className="size-4 text-accent" />
                <span>Product</span>
              </div>
              {detail.product?.status ? <StatusBadge status={detail.product.status} /> : null}
            </div>
            <div className="mt-3 text-base font-bold text-ink">{itemName}</div>
            <div className="mt-2 space-y-1 text-xs text-muted">
              <div className="flex items-center justify-between gap-2">
                <span>SKU</span>
                <span className="font-mono font-semibold text-ink">{itemSku}</span>
              </div>
              {detail.product?.barcode ? (
                <div className="flex items-center justify-between gap-2">
                  <span>Barcode</span>
                  <span className="font-mono text-ink">{detail.product.barcode}</span>
                </div>
              ) : null}
              {detail.product?.category_name ? (
                <div className="flex items-center justify-between gap-2">
                  <span>Category</span>
                  <span className="text-ink">{detail.product.category_name}</span>
                </div>
              ) : null}
              {detail.product?.brand_name ? (
                <div className="flex items-center justify-between gap-2">
                  <span>Brand</span>
                  <span className="text-ink">{detail.product.brand_name}</span>
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-3 text-xs">
            {storeItemId ? (
              <Link
                href={`/products/${encodeURIComponent(storeItemId)}`}
                className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
              >
                <span>Open Product</span>
                <ExternalLink className="size-3" />
              </Link>
            ) : null}
            {storeItemId ? (
              <Link
                href={`/inventory/movements?item_id=${encodeURIComponent(storeItemId)}`}
                className="inline-flex items-center gap-1 font-semibold text-muted hover:text-ink"
              >
                <History className="size-3" />
                <span>All SKU Movements</span>
              </Link>
            ) : null}
          </div>
        </div>

        {/* Location */}
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
                {locationRole === "warehouse" ? (
                  <Warehouse className="size-4 text-amber-600 dark:text-amber-400" />
                ) : (
                  <Store className="size-4 text-sky-600 dark:text-sky-400" />
                )}
                <span>Location</span>
              </div>
              <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-[10.5px] font-semibold capitalize text-muted">
                {locationRole === "warehouse" ? "Warehouse Hub" : "Retail Store"}
              </span>
            </div>
            <div className="mt-3 text-base font-bold text-ink">{locationName}</div>
            <div className="mt-2 space-y-1 text-xs text-muted">
              {locationCode ? (
                <div className="flex items-center justify-between gap-2">
                  <span>Code</span>
                  <span className="font-mono font-semibold text-ink">{locationCode}</span>
                </div>
              ) : null}
              {detail.location?.city ? (
                <div className="flex items-center justify-between gap-2">
                  <span>City</span>
                  <span className="text-ink">{detail.location.city}</span>
                </div>
              ) : null}
              {detail.location?.address ? (
                <p className="pt-1 text-[11.5px] leading-relaxed text-muted">
                  <MapPin className="mr-1 inline size-3 align-text-top" />
                  {detail.location.address}
                </p>
              ) : null}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-3 text-xs">
            {locationId ? (
              <Link
                href={`/inventory/movements?store_id=${encodeURIComponent(locationId)}`}
                className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
              >
                <span>Location Ledger</span>
                <ExternalLink className="size-3" />
              </Link>
            ) : null}
            <Link
              href={locationRole === "warehouse" ? "/warehouse" : "/inventory"}
              className="inline-flex items-center gap-1 font-semibold text-muted hover:text-ink"
            >
              <span>Open Inventory</span>
            </Link>
          </div>
        </div>

        {/* Recorded By & Note */}
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              <UserRound className="size-4 text-violet-600 dark:text-violet-400" />
              <span>Recorded By &amp; Note</span>
            </div>
            <div className="mt-3 text-base font-bold text-ink">{actorName}</div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
              {actorRole ? (
                <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-medium capitalize text-ink">
                  {actorRole.replaceAll("_", " ")}
                </span>
              ) : null}
              {actorEmail ? <span>{actorEmail}</span> : null}
            </div>

            <div className="mt-3 rounded-xl border border-line bg-bg/60 p-3">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                Posting Note / Reason
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink">
                {noteText || "No additional note recorded for this ledger posting."}
              </p>
            </div>
          </div>

          <div className="mt-4 border-t border-line pt-3 text-[11px] text-muted">
            Timestamp: <span className="font-mono text-ink">{formatDateTime(detail.occurred_at || detail.created_at)}</span>
          </div>
        </div>
      </div>

      {/* Smart Linked Source Document Card */}
      {sourceDoc || detail.reference_id || detail.source_label ? (
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent">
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
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-ink">
                    Linked Source Document
                  </h2>
                  {sourceDoc?.status ? <StatusBadge status={sourceDoc.status} /> : null}
                </div>
                <p className="text-[11.5px] text-muted">
                  {sourceDoc?.title ||
                    sourceDoc?.label ||
                    detail.source_label ||
                    (detail.reference_type ? detail.reference_type.replaceAll("_", " ") : "Reference document")}
                </p>
              </div>
            </div>

            {sourceDocHref ? (
              <Link
                href={sourceDocHref}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover"
              >
                <span>Open Document</span>
                <ExternalLink className="size-3.5" />
              </Link>
            ) : null}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* Document Number */}
            {(sourceDoc?.number ||
              sourceDoc?.grn_number ||
              sourceDoc?.po_number ||
              sourceDoc?.purchase_order_number ||
              sourceDoc?.transfer_number ||
              sourceDoc?.order_number ||
              sourceDoc?.sale_number ||
              sourceDoc?.count_number ||
              sourceDoc?.return_number ||
              sourceDoc?.claim_number ||
              sourceDoc?.indent_number) ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Document Reference
                </div>
                <div className="mt-1 font-mono text-xs font-bold text-ink">
                  {sourceDoc?.number ||
                    sourceDoc?.grn_number ||
                    sourceDoc?.po_number ||
                    sourceDoc?.purchase_order_number ||
                    sourceDoc?.transfer_number ||
                    sourceDoc?.order_number ||
                    sourceDoc?.sale_number ||
                    sourceDoc?.count_number ||
                    sourceDoc?.return_number ||
                    sourceDoc?.claim_number ||
                    sourceDoc?.indent_number}
                </div>
              </div>
            ) : null}

            {/* GRN / PO / Supplier details */}
            {(sourceDoc?.po_number || sourceDoc?.purchase_order_number) && sourceDoc?.grn_number ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Purchase Order
                </div>
                <div className="mt-1 text-xs font-bold text-ink">
                  {sourceDoc.purchase_order_id || sourceDoc.po_id ? (
                    <Link
                      href={`/purchases/${encodeURIComponent(String(sourceDoc.purchase_order_id || sourceDoc.po_id))}`}
                      className="font-mono text-accent hover:underline"
                    >
                      {sourceDoc.po_number || sourceDoc.purchase_order_number}
                    </Link>
                  ) : (
                    <span className="font-mono">{sourceDoc.po_number || sourceDoc.purchase_order_number}</span>
                  )}
                </div>
              </div>
            ) : null}

            {sourceDoc?.supplier_name ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Supplier
                </div>
                <div className="mt-1 text-xs font-bold text-ink">
                  {sourceDoc.supplier_id ? (
                    <Link
                      href={`/suppliers/${encodeURIComponent(String(sourceDoc.supplier_id))}`}
                      className="text-accent hover:underline"
                    >
                      {sourceDoc.supplier_name}
                    </Link>
                  ) : (
                    sourceDoc.supplier_name
                  )}
                </div>
              </div>
            ) : null}

            {/* Transfer Route & Vehicle */}
            {sourceDoc?.from_store_name || sourceDoc?.to_store_name ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3 sm:col-span-2">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Transfer Route
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-bold text-ink">
                  <span>{sourceDoc.from_store_name || "Origin"}</span>
                  <ArrowRight className="size-3.5 text-accent" />
                  <span>{sourceDoc.to_store_name || "Destination"}</span>
                </div>
              </div>
            ) : null}

            {sourceDoc?.vehicle_number || sourceDoc?.driver_name ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Vehicle / Driver
                </div>
                <div className="mt-1 text-xs font-bold text-ink">
                  {[sourceDoc.vehicle_number, sourceDoc.driver_name].filter(Boolean).join(" · ")}
                </div>
              </div>
            ) : null}

            {/* Order / Sale Customer */}
            {sourceDoc?.customer_name ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Customer
                </div>
                <div className="mt-1 text-xs font-bold text-ink">{sourceDoc.customer_name}</div>
                {sourceDoc.customer_phone ? (
                  <div className="text-[11px] text-muted font-mono">{sourceDoc.customer_phone}</div>
                ) : null}
              </div>
            ) : null}

            {sourceDoc?.channel || sourceDoc?.payment_method ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Channel &amp; Tender
                </div>
                <div className="mt-1 text-xs font-bold capitalize text-ink">
                  {[sourceDoc.channel, sourceDoc.payment_method].filter(Boolean).join(" · ")}
                </div>
              </div>
            ) : null}

            {/* Stock Count */}
            {sourceDoc?.counted_qty !== undefined && sourceDoc?.counted_qty !== null ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Counted vs Expected
                </div>
                <div className="mt-1 text-xs font-bold tabular-nums text-ink">
                  {formatQty(sourceDoc.counted_qty)} counted / {formatQty(sourceDoc.expected_qty)} expected
                </div>
              </div>
            ) : null}

            {/* Batch / Expiry / Recall */}
            {sourceDoc?.batch_number ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Batch #
                </div>
                <div className="mt-1 font-mono text-xs font-bold text-ink">
                  {sourceDoc.batch_number}
                </div>
                {sourceDoc.expiry_date ? (
                  <div className="text-[11px] text-muted">Exp: {sourceDoc.expiry_date}</div>
                ) : null}
              </div>
            ) : null}

            {sourceDoc?.recall_reason ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 dark:border-rose-500/35 dark:bg-rose-950/35">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                  Recall / Write-off Reason
                </div>
                <div className="mt-1 text-xs font-semibold text-rose-800 dark:text-rose-200">
                  {sourceDoc.recall_reason}
                </div>
              </div>
            ) : null}

            {/* Import metadata */}
            {sourceDoc?.filename ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Import File
                </div>
                <div className="mt-1 truncate text-xs font-bold text-ink" title={sourceDoc.filename}>
                  {sourceDoc.filename}
                </div>
                {sourceDoc.rows_count != null ? (
                  <div className="text-[11px] text-muted">{sourceDoc.rows_count} rows</div>
                ) : null}
              </div>
            ) : null}

            {/* Document Total */}
            {sourceDoc?.total_paise !== undefined && sourceDoc?.total_paise !== null ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Document Total
                </div>
                <div className="mt-1 text-xs font-bold tabular-nums text-ink">
                  {formatMoney(sourceDoc.total_paise)}
                </div>
              </div>
            ) : null}

            {/* Reference fallback when minimal metadata exists */}
            {detail.reference_type ? (
              <div className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Reference Type
                </div>
                <div className="mt-1 font-mono text-xs font-semibold text-ink">
                  {detail.reference_type}
                </div>
                {detail.reference_id ? (
                  <div className="truncate font-mono text-[10.5px] text-muted" title={detail.reference_id}>
                    {detail.reference_id}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Condition Buckets (if any) */}
      {buckets.length > 0 ? (
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center gap-2 border-b border-line pb-3">
            <Layers className="size-4 text-accent" />
            <h2 className="text-sm font-bold text-ink">Condition Buckets</h2>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {buckets.map((b, idx) => (
              <div key={`${b.condition || b.bucket || idx}`} className="rounded-xl border border-line bg-bg/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold capitalize text-ink">
                    {(b.label || b.condition || b.bucket || "Bucket").replaceAll("_", " ")}
                  </span>
                  <StatusBadge status={b.condition || b.bucket || "active"} />
                </div>
                <div className="mt-2 text-lg font-bold tabular-nums text-ink">
                  {formatQty(b.qty ?? b.on_hand)}{" "}
                  <span className="text-xs font-normal text-muted">{unitShort}</span>
                </div>
                {b.notes ? <p className="mt-1 text-[11px] text-muted">{b.notes}</p> : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Sibling Movements on Same Document */}
      {siblings.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3.5">
            <div>
              <h2 className="text-sm font-bold text-ink">
                Sibling Movements on Same Document ({siblings.length})
              </h2>
              <p className="text-[11.5px] text-muted">
                Other stock lines posted under the same source document
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-4 py-2.5">Item</th>
                  <th className="px-4 py-2.5">Location</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">Qty Delta</th>
                  <th className="px-4 py-2.5 text-right">Unit Cost</th>
                  <th className="px-4 py-2.5 text-right">Entry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {siblings.map((s) => {
                  const isCurrent = s.id === detail.id;
                  return (
                    <tr
                      key={s.id}
                      className={isCurrent ? "bg-accent-soft/35" : "hover:bg-surface-muted/35"}
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-ink">{s.item_name || s.sku || "Item"}</div>
                        {s.sku ? <div className="font-mono text-[11px] text-muted">{s.sku}</div> : null}
                      </td>
                      <td className="px-4 py-2.5 text-ink">{s.location_name || "—"}</td>
                      <td className="px-4 py-2.5 text-muted">{s.kind || s.type_key || "—"}</td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                        <span
                          className={
                            s.qty_delta >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }
                        >
                          {formatQty(s.qty_delta, true)} {s.unit_short || unitShort}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-ink">
                        {formatMoney(s.unit_cost_paise)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {isCurrent ? (
                          <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10.5px] font-bold text-accent">
                            Viewing
                          </span>
                        ) : (
                          <Link
                            href={`/inventory/movements/${encodeURIComponent(s.id)}`}
                            className="font-semibold text-accent hover:underline"
                          >
                            View →
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Correlated Audit Trail */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3.5">
          <div>
            <h2 className="text-sm font-bold text-ink">
              Correlated Audit Trail {auditTrail.length > 0 ? `(${auditTrail.length})` : ""}
            </h2>
            <p className="text-[11.5px] text-muted">
              System and user activity events correlated with this ledger posting
            </p>
          </div>
        </div>
        {auditTrail.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-muted">
            No additional correlated audit log entries recorded for this movement.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-4 py-2.5">When</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Actor</th>
                  <th className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {auditTrail.map((a, idx) => (
                  <tr key={a.id || `${a.action || "audit"}-${idx}`} className="hover:bg-surface-muted/35">
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted">
                      {formatDateTime(a.occurred_at || a.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono font-semibold text-ink">
                      {a.action || a.event || "inventory.post"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-ink">
                      {a.actor_name || a.user_name || "System"}
                    </td>
                    <td className="px-4 py-2.5 text-muted">
                      {a.summary || a.description || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
