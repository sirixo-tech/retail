"use client";

import {
  formatDateIST,
  formatDateTimeIST,
  formatInr,
  formatTimeIST,
} from "@selfx/types";
import {
  ErrorStateBanner,
  Modal,
  StatusBadge,
  StatusStrip,
  getStatusStyle,
  notify,
} from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  GitBranch,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Package,
  Phone,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Store,
  Truck,
  User,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, extractApiError } from "../../../lib/api";

interface OrderLine {
  id?: string;
  name: string;
  sku?: string | null;
  hsn_snapshot?: string | null;
  qty: number | string;
  unit_price_paise: number;
  line_total_paise?: number;
  gst_bps?: number;
  cess_bps?: number;
  fulfillment_id?: string | null;
  fulfillment_store_name?: string | null;
}

interface OrderPayment {
  id?: string;
  provider?: string | null;
  mode?: string | null;
  method: string;
  amount_paise: number;
  status?: string;
  provider_reference?: string | null;
  reference?: string | null;
  failure_code?: string | null;
  failure_reason?: string | null;
  created_at?: string | null;
}

interface OrderReturn {
  id: string;
  rma_number?: string | null;
  status: string;
  refund_status?: string | null;
  refund_amount_paise: number;
  reason?: string | null;
  reason_code?: string | null;
  customer_notes?: string | null;
  refunded_at?: string | null;
  created_at?: string | null;
}

interface OrderDelivery {
  fulfillment: string;
  delivery_status: string;
  driver_id?: string | null;
  driver_name?: string | null;
  driver_phone?: string | null;
  otp_required?: boolean;
  otp_attempts?: number;
  proof_photo_url?: string | null;
  proof_note?: string | null;
  delivery_slot_date?: string | null;
  delivery_slot_label?: string | null;
  estimated_delivery_label?: string | null;
  delivered_at?: string | null;
  pickup_qr?: string | null;
  qr_validated_at?: string | null;
}

interface OrderFulfillmentLeg {
  id: string;
  fulfillment_number: string;
  leg_index: number;
  store_id: string;
  store_name: string;
  store_role: string;
  status: string;
  subtotal_paise: number;
  tax_paise: number;
  total_paise: number;
  distance_km?: number | null;
  eta_minutes?: number | null;
  routing_meta?: Record<string, unknown> | null;
  printed_at?: string | null;
  created_at?: string | null;
}

interface OrderFulfillmentRouting {
  store_id: string;
  store_name: string;
  allocated_store_id: string;
  allocated_store_name: string;
  allocated_store_role: string;
  is_split_order: boolean;
  fulfillment_count: number;
  fulfillments: OrderFulfillmentLeg[];
  routing_decision_log?: unknown;
  org_supply_settlement_type?: string | null;
  org_supply_invoice_no?: string | null;
  org_supply_total_paise?: number | null;
}

interface OrderAddress {
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  area?: string | null;
  line1?: string | null;
  line2?: string | null;
  street?: string | null;
  landmark?: string | null;
  phone?: string | null;
  recipient_name?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  live_location_url?: string | null;
  pii_masked?: boolean;
}

interface OrderTimelineEvent {
  id?: string;
  from_status?: string | null;
  to_status: string;
  actor_id?: string | null;
  actor_name?: string | null;
  note?: string | null;
  created_at: string;
}

interface OrderAuditEntry {
  id: string;
  action: string;
  actor_id?: string | null;
  actor_name: string;
  actor_email?: string | null;
  subject_id?: string | null;
  ip_address?: string | null;
  meta?: Record<string, unknown> | null;
  created_at: string;
}

interface OrderDetail {
  id: string;
  record_type: "order" | "sale";
  number: string;
  tenant_id: string;
  tenant_name: string;
  store_id?: string;
  store_name: string;
  source: string;
  status: string;
  sale_id?: string | null;
  invoice_number?: string | null;
  order_notes?: string | null;

  // Pricing, Fees, Discounts & GST
  subtotal_paise: number;
  discount_paise?: number;
  promo_discount_paise?: number;
  commercial_discount_paise?: number;
  coupon_code?: string | null;
  loyalty_points_redeemed?: number;
  loyalty_discount_paise?: number;
  gift_card_discount_paise?: number;
  packaging_fee_paise?: number;
  delivery_fee_paise?: number;
  cod_fee_paise?: number;
  tip_paise?: number;
  tax_paise?: number;
  cgst_paise?: number;
  sgst_paise?: number;
  igst_paise?: number;
  cess_paise?: number;
  is_interstate?: boolean;
  is_tax_inclusive?: boolean;
  round_off_paise?: number;
  total_paise: number;

  // Payment & Refund
  payment_method?: string | null;
  payment_status: string;
  payment_expires_at?: string | null;
  refund_status?: string | null;
  refunded_paise?: number;
  refunded_at?: string | null;

  // Cancellation
  cancel_reason?: string | null;
  cancel_comments?: string | null;
  cancelled_at?: string | null;

  // Customer & Address
  customer_name: string;
  customer_phone: string | null;
  customer_email?: string | null;
  address?: OrderAddress | null;
  address_snapshot?: Record<string, unknown> | null;
  pii_masked: boolean;

  // Nested sections
  lines: OrderLine[];
  payments: OrderPayment[];
  returns?: OrderReturn[];
  delivery?: OrderDelivery | null;
  fulfillment_routing?: OrderFulfillmentRouting | null;
  timeline?: OrderTimelineEvent[];
  events: OrderTimelineEvent[];
  audit_trail?: OrderAuditEntry[];

  delivered_at?: string | null;
  qr_validated_at?: string | null;
  created_at: string;
  updated_at?: string | null;
}

const DELIVERY_STEPS = [
  { key: "placed", label: "Placed" },
  { key: "accepted", label: "Accepted" },
  { key: "packing", label: "Packing" },
  { key: "ready", label: "Ready" },
  { key: "out_for_delivery", label: "Out For Delivery" },
  { key: "delivered", label: "Delivered" },
] as const;

const PICKUP_STEPS = [
  { key: "placed", label: "Placed" },
  { key: "accepted", label: "Accepted" },
  { key: "packing", label: "Packing" },
  { key: "ready_for_pickup", label: "Ready for Pickup" },
  { key: "picked_up", label: "Picked Up" },
] as const;

const SALE_STEPS = [
  { key: "placed", label: "Bill Created" },
  { key: "completed", label: "Completed" },
] as const;

const ALERT_STATUSES = new Set([
  "cancelled",
  "rejected",
  "delivery_failed",
  "voided",
  "refunded",
  "expired",
]);

function isAlertStatus(status?: string | null): boolean {
  return ALERT_STATUSES.has((status || "").toLowerCase().trim());
}

function mapStatusToStepIndex(
  status: string,
  mode: "delivery" | "pickup" | "sale",
): number {
  const s = (status || "").toLowerCase().trim();
  if (mode === "sale") {
    return ["completed", "delivered", "paid"].includes(s) ? 1 : 0;
  }
  if (mode === "pickup") {
    if (["picked_up", "delivered", "completed"].includes(s)) return 4;
    if (["ready", "ready_for_pickup"].includes(s)) return 3;
    if (["packing", "preparing"].includes(s)) return 2;
    if (["accepted", "confirmed"].includes(s)) return 1;
    return 0;
  }
  if (["delivered", "completed", "picked_up"].includes(s)) return 5;
  if (["out_for_delivery", "arrived"].includes(s)) return 4;
  if (["ready", "partner_assigned", "assigned", "ready_for_pickup"].includes(s)) return 3;
  if (["packing", "preparing"].includes(s)) return 2;
  if (["accepted", "confirmed"].includes(s)) return 1;
  return 0;
}

function resolveTrackerProgress(
  detail: OrderDetail,
  mode: "delivery" | "pickup" | "sale",
): { activeIdx: number; halted: boolean } {
  const current = (detail.status || "").toLowerCase().trim();
  if (!isAlertStatus(current)) {
    return { activeIdx: mapStatusToStepIndex(current, mode), halted: false };
  }
  const events = detail.timeline ?? detail.events ?? [];
  for (let i = events.length - 1; i >= 0; i--) {
    const candidate = (events[i]?.to_status || "").toLowerCase().trim();
    if (candidate && !isAlertStatus(candidate)) {
      return { activeIdx: mapStatusToStepIndex(candidate, mode), halted: true };
    }
    const prev = (events[i]?.from_status || "").toLowerCase().trim();
    if (prev && !isAlertStatus(prev)) {
      return { activeIdx: mapStatusToStepIndex(prev, mode), halted: true };
    }
  }
  if (current === "delivery_failed" && mode === "delivery") {
    return { activeIdx: 4, halted: true };
  }
  return { activeIdx: 0, halted: true };
}

function humanizeToken(raw?: string | null, fallback = "—"): string {
  if (!raw) return fallback;
  const s = String(raw).trim();
  if (!s) return fallback;
  return s
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatPaymentMethod(raw?: string | null): string {
  if (!raw) return "—";
  const key = raw.trim().toLowerCase();
  const map: Record<string, string> = {
    cod: "Cash on Delivery",
    cash: "Cash",
    upi: "UPI",
    card: "Card",
    netbanking: "Net Banking",
    wallet: "Wallet",
    razorpay: "Razorpay",
    stripe: "Stripe",
    phonepe: "PhonePe",
    paytm: "Paytm",
    pos: "Counter POS",
    online: "Online",
    split: "Split Payment",
    bank_transfer: "Bank Transfer",
    credit: "Store Credit",
  };
  return map[key] ?? humanizeToken(raw);
}

function formatFulfillmentMode(raw?: string | null): string {
  const key = (raw || "").trim().toLowerCase();
  if (key === "delivery") return "Home Delivery";
  if (key === "pickup" || key === "self_pickup") return "Store Pickup";
  if (key === "counter") return "Counter POS";
  return humanizeToken(raw, "Delivery");
}

function formatStoreRole(raw?: string | null): string {
  const key = (raw || "").trim().toLowerCase();
  const map: Record<string, string> = {
    darkstore: "Dark Store",
    dark_store: "Dark Store",
    warehouse: "Warehouse",
    hub: "Fulfillment Hub",
    store: "Retail Store",
    retail: "Retail Store",
    flagship: "Flagship Store",
  };
  return map[key] ?? humanizeToken(raw, "Store");
}

function formatAuditAction(action: string): { label: string; tone: "amber" | "sky" | "emerald" | "slate" } {
  const key = (action || "").trim().toLowerCase();
  if (key === "platform.orders.pii_revealed") {
    return { label: "Customer PII Revealed", tone: "amber" };
  }
  if (key === "platform.orders.detail_viewed") {
    return { label: "Order Detail Viewed", tone: "sky" };
  }
  if (key === "platform.orders.exported") {
    return { label: "Order Exported", tone: "sky" };
  }
  if (key.includes("status") || key.includes("delivered") || key.includes("completed")) {
    return { label: humanizeToken(key.replace(/^platform\.orders\./, "")), tone: "emerald" };
  }
  return { label: humanizeToken(key.replace(/^platform\./, "")), tone: "slate" };
}

function formatGstRate(bps?: number): string {
  if (!bps || bps <= 0) return "0%";
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

export default function SuperAdminOrderDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = String(params?.id ?? "");
  const recordType = (searchParams.get("type") === "sale" ? "sale" : "order") as "order" | "sale";
  const backQuery = searchParams.get("back") || "";
  const backHref = backQuery ? `/orders?${backQuery}` : "/orders";

  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [routingLogOpen, setRoutingLogOpen] = useState(false);
  const [proofLightboxOpen, setProofLightboxOpen] = useState(false);
  const [copiedRef, setCopiedRef] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data?: OrderDetail }>(`/api/v1/platform/orders/${recordType}/${id}`);
      if (res?.data) setDetail(res.data);
    } catch (e: unknown) {
      setError(extractApiError(e, "Failed to load order details."));
    } finally {
      setLoading(false);
    }
  }, [id, recordType]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRevealPii() {
    if (!detail) return;
    setRevealing(true);
    try {
      const res = await api<{
        data?: {
          customer_name: string;
          customer_phone: string | null;
          customer_email?: string | null;
          address?: OrderAddress | null;
          address_snapshot?: Record<string, unknown> | null;
          delivery?: OrderDelivery | null;
          pii_masked: boolean;
        };
      }>(`/api/v1/platform/orders/${detail.record_type}/${detail.id}/reveal-pii`, {
        method: "POST",
      });
      if (res?.data) {
        const revealed = res.data;
        setDetail((prev) => {
          if (!prev) return null;
          const nextAudit: OrderAuditEntry = {
            id: `local-reveal-${Date.now()}`,
            action: "platform.orders.pii_revealed",
            actor_name: "You (Current Session)",
            created_at: new Date().toISOString(),
          };
          return {
            ...prev,
            customer_name: revealed.customer_name,
            customer_phone: revealed.customer_phone,
            customer_email: revealed.customer_email ?? prev.customer_email,
            address: revealed.address !== undefined ? revealed.address : prev.address,
            address_snapshot: revealed.address_snapshot ?? prev.address_snapshot,
            delivery: revealed.delivery !== undefined ? revealed.delivery : prev.delivery,
            pii_masked: false,
            audit_trail: [nextAudit, ...(prev.audit_trail ?? [])],
          };
        });
        notify.info("Customer PII revealed and recorded in the platform audit log.");
      }
    } catch (e: unknown) {
      notify.error(extractApiError(e, "You do not have permission to reveal customer PII.").message);
    } finally {
      setRevealing(false);
    }
  }

  function handleCopy(value: string) {
    void navigator.clipboard.writeText(value);
    setCopiedRef(value);
    setTimeout(() => setCopiedRef(null), 1800);
  }

  const trackerMode: "delivery" | "pickup" | "sale" = detail
    ? detail.record_type === "sale"
      ? "sale"
      : (detail.delivery?.fulfillment || "").toLowerCase() === "pickup"
        ? "pickup"
        : "delivery"
    : "delivery";

  const steps =
    trackerMode === "sale"
      ? SALE_STEPS
      : trackerMode === "pickup"
        ? PICKUP_STEPS
        : DELIVERY_STEPS;

  const progress = detail ? resolveTrackerProgress(detail, trackerMode) : { activeIdx: 0, halted: false };
  const statusDef = detail ? getStatusStyle(detail.status) : getStatusStyle("placed");
  const alertActive = detail ? isAlertStatus(detail.status) : false;
  const isAmberAlert = detail ? ["expired", "awaiting_payment"].includes(detail.status.toLowerCase()) : false;

  const timelineEvents = detail?.timeline ?? detail?.events ?? [];
  const auditEntries = detail?.audit_trail ?? [];
  const returnsList = detail?.returns ?? [];
  const routing = detail?.fulfillment_routing ?? null;

  const totalQty = detail
    ? detail.lines.reduce((acc, l) => acc + (Number.isFinite(Number(l.qty)) ? Number(l.qty) : 0), 0)
    : 0;

  // Financial breakdown calculations
  const promoDiscount = detail?.promo_discount_paise ?? 0;
  const loyaltyDiscount = detail?.loyalty_discount_paise ?? 0;
  const loyaltyPoints = detail?.loyalty_points_redeemed ?? 0;
  const giftCardDiscount = detail?.gift_card_discount_paise ?? 0;
  const commercialDiscount = detail?.commercial_discount_paise ?? 0;
  const fallbackDiscount =
    promoDiscount === 0 &&
    loyaltyDiscount === 0 &&
    giftCardDiscount === 0 &&
    commercialDiscount === 0
      ? (detail?.discount_paise ?? 0)
      : 0;
  const packagingFee = detail?.packaging_fee_paise ?? 0;
  const deliveryFee = detail?.delivery_fee_paise ?? 0;
  const codFee = detail?.cod_fee_paise ?? 0;
  const tipAmount = detail?.tip_paise ?? 0;
  const cgst = detail?.cgst_paise ?? 0;
  const sgst = detail?.sgst_paise ?? 0;
  const igst = detail?.igst_paise ?? 0;
  const cess = detail?.cess_paise ?? 0;
  const taxTotal = detail?.tax_paise ?? (cgst + sgst + igst + cess);
  const hasGst = taxTotal > 0 || cgst > 0 || sgst > 0 || igst > 0 || cess > 0;
  const roundOff = detail?.round_off_paise ?? 0;

  const primaryPaymentMethod =
    detail?.payment_method ||
    detail?.payments?.[0]?.mode ||
    detail?.payments?.[0]?.method ||
    null;

  const address = detail?.address ?? null;
  const areaParts = address
    ? [address.area, address.city, address.state].filter((v): v is string => Boolean(v && v.trim()))
    : [];
  const streetLines = address
    ? [address.line1 || address.street, address.line2].filter((v): v is string => Boolean(v && v.trim()))
    : [];
  const hasRoutingLog =
    routing?.routing_decision_log !== null &&
    routing?.routing_decision_log !== undefined &&
    (typeof routing.routing_decision_log !== "object" ||
      Object.keys(routing.routing_decision_log as Record<string, unknown>).length > 0);

  return (
    <div className="space-y-5 pb-14 print:pb-0 print:space-y-4">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition hover:text-ink"
        >
          <ArrowLeft size={14} />
          <span>Back to orders</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11.5px] font-medium text-muted">
            <Lock size={11.5} />
            Read-only Super Admin view (audited)
          </span>
          {detail ? (
            <>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <Printer size={13.5} />
                <span>Print Summary / Invoice</span>
              </button>
            </>
          ) : null}
        </div>
      </div>

      {error && (
        <ErrorStateBanner
          title="Could not load order"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {loading && !detail ? (
        <div className="rounded-2xl border border-line bg-surface p-12 text-center text-sm text-muted">
          Loading order details...
        </div>
      ) : detail ? (
        <>
          {/* Hero Summary & Progress Card */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs print:shadow-none">
            <StatusStrip status={detail.status} />
            <div className="p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className="flex size-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-xs">
                    <span className="text-[9.5px] font-semibold uppercase tracking-wider opacity-85">
                      {detail.source}
                    </span>
                    <Package size={20} className="mt-0.5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="font-mono text-[20px] font-semibold tracking-tight text-ink">
                        {detail.number}
                      </h1>
                      <StatusBadge status={detail.status} />
                      <StatusBadge status={detail.payment_status} />
                      {detail.invoice_number && detail.invoice_number !== detail.number ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted">
                          <Receipt size={11} />
                          Invoice {detail.invoice_number}
                        </span>
                      ) : null}
                      {routing?.is_split_order ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-200">
                          <GitBranch size={11} />
                          Split Order · {routing.fulfillment_count} legs
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12.5px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={13} />
                        {formatDateTimeIST(detail.created_at, { showTzSuffix: true })}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Store size={13} />
                        {detail.tenant_name}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={13} />
                        {detail.store_name}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4-Column Summary Strip */}
              <div className="grid grid-cols-2 gap-4 border-y border-line py-4 lg:grid-cols-4 lg:divide-x lg:divide-line">
                <div className="lg:pr-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Grand Total</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                    {formatInr(detail.total_paise)}
                  </p>
                  <p className="text-[11.5px] text-muted">
                    {getStatusStyle(detail.payment_status).label}
                    {primaryPaymentMethod ? ` · ${formatPaymentMethod(primaryPaymentMethod)}` : ""}
                  </p>
                </div>
                <div className="lg:px-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Items</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-ink">{detail.lines.length}</p>
                  <p className="text-[11.5px] text-muted">
                    {totalQty} total unit{totalQty === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="lg:px-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Customer</p>
                  <p className="mt-1 truncate text-sm font-semibold text-ink">{detail.customer_name}</p>
                  <p className="font-mono text-[11.5px] text-muted">{detail.customer_phone || "—"}</p>
                </div>
                <div className="lg:pl-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Merchant &amp; Node</p>
                  <Link
                    href={`/tenants/${detail.tenant_id}`}
                    className="mt-1 block truncate text-sm font-semibold text-accent-strong hover:underline"
                  >
                    {detail.tenant_name}
                  </Link>
                  <p className="truncate text-[11.5px] text-muted">
                    {routing && routing.allocated_store_id !== routing.store_id
                      ? `${detail.store_name} → ${routing.allocated_store_name}`
                      : detail.store_name}
                  </p>
                </div>
              </div>

              {/* Dynamic Progress Stepper (6-Step Delivery / 5-Step Pickup / 2-Step POS Sale) */}
              <div
                className={`grid gap-2 pt-1 ${
                  steps.length === 6
                    ? "grid-cols-3 sm:grid-cols-6"
                    : steps.length === 5
                      ? "grid-cols-2 sm:grid-cols-5"
                      : "grid-cols-2 max-w-md"
                }`}
              >
                {steps.map((st, idx) => {
                  const isHaltedHere = progress.halted && idx === progress.activeIdx;
                  const done = !progress.halted ? idx <= progress.activeIdx : idx < progress.activeIdx;
                  return (
                    <div key={st.key} className="relative flex flex-col items-center text-center">
                      <div
                        className={`flex size-8 items-center justify-center rounded-full border-2 text-xs font-semibold transition ${
                          isHaltedHere
                            ? isAmberAlert
                              ? "border-amber-500 bg-amber-500 text-white"
                              : "border-rose-600 bg-rose-600 text-white"
                            : done
                              ? "border-accent bg-accent text-accent-ink"
                              : "border-line bg-surface text-muted"
                        }`}
                      >
                        {isHaltedHere ? (
                          <XCircle size={15} />
                        ) : done ? (
                          <Check size={14} />
                        ) : (
                          idx + 1
                        )}
                      </div>
                      <span
                        className={`mt-1.5 text-[11.5px] leading-tight ${
                          isHaltedHere
                            ? isAmberAlert
                              ? "font-semibold text-amber-700 dark:text-amber-300"
                              : "font-semibold text-rose-700 dark:text-rose-300"
                            : done
                              ? "font-semibold text-ink"
                              : "text-muted"
                        }`}
                      >
                        {st.label}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Semantic Exception / Failure / Expiry Banner */}
              {alertActive ? (
                <div
                  className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-xs ${
                    isAmberAlert
                      ? "border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-200"
                      : "border-rose-200 bg-rose-50/80 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/45 dark:text-rose-200"
                  }`}
                >
                  <AlertTriangle
                    size={16}
                    className={`mt-0.5 shrink-0 ${
                      isAmberAlert
                        ? "text-amber-600 dark:text-amber-300"
                        : "text-rose-600 dark:text-rose-300"
                    }`}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      <span>Order {statusDef.label}</span>
                      {detail.cancelled_at ? (
                        <span className="font-normal opacity-80">
                          · {formatDateTimeIST(detail.cancelled_at, { showTzSuffix: true })}
                        </span>
                      ) : null}
                      {detail.refunded_at ? (
                        <span className="font-normal opacity-80">
                          · Refunded {formatDateTimeIST(detail.refunded_at, { showTzSuffix: true })}
                        </span>
                      ) : null}
                    </div>
                    {detail.cancel_reason ? (
                      <p>
                        <span className="font-medium">Reason:</span> {humanizeToken(detail.cancel_reason)}
                      </p>
                    ) : null}
                    {detail.cancel_comments ? <p className="opacity-90">{detail.cancel_comments}</p> : null}
                    {detail.status.toLowerCase() === "delivery_failed" && detail.delivery?.proof_note ? (
                      <p>
                        <span className="font-medium">Rider note:</span> {detail.delivery.proof_note}
                      </p>
                    ) : null}
                    {!detail.cancel_reason &&
                    !detail.cancel_comments &&
                    !(detail.status.toLowerCase() === "delivery_failed" && detail.delivery?.proof_note) ? (
                      <p className="opacity-85">
                        This order exited the standard fulfillment pipeline with status &ldquo;{statusDef.label}&rdquo;.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : detail.status.toLowerCase() === "awaiting_payment" && detail.payment_expires_at ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-200">
                  <Clock size={14} className="shrink-0 text-amber-600 dark:text-amber-300" />
                  <span>
                    Awaiting customer payment completion — reservation expires at{" "}
                    <strong className="font-semibold">
                      {formatDateTimeIST(detail.payment_expires_at, { showTzSuffix: true })}
                    </strong>
                    .
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          {/* 2-Column Detailed Inspection Body */}
          <div className="grid gap-5 lg:grid-cols-3">
            {/* LEFT 2 COLUMNS: Itemized Bill, Payments & Refunds, Fulfillment & Smart Routing */}
            <div className="space-y-5 lg:col-span-2">
              {/* Complete Itemized Bill & Full Reconciliation Card */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4 print:shadow-none">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Receipt size={15} className="text-accent" />
                    <h2 className="text-[15px] font-semibold text-ink">
                      Itemized Bill &amp; Financial Reconciliation
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    {hasGst ? (
                      <span className="rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11px] font-medium text-muted">
                        GST {detail.is_tax_inclusive === false ? "Exclusive" : "Inclusive"}
                        {detail.is_interstate ? " · Interstate" : " · Intrastate"}
                      </span>
                    ) : null}
                    <span className="rounded-md bg-surface-muted px-2 py-0.5 text-xs font-semibold text-muted">
                      {detail.lines.length} item{detail.lines.length === 1 ? "" : "s"}
                    </span>
                  </div>
                </div>

                {detail.lines.length === 0 ? (
                  <p className="text-xs text-muted">No line items recorded.</p>
                ) : (
                  <div className="divide-y divide-line">
                    {detail.lines.map((line, i) => {
                      const lineTotal =
                        line.line_total_paise ?? Math.round(Number(line.qty) * line.unit_price_paise);
                      return (
                        <div key={line.id ?? i} className="flex items-start justify-between gap-3 py-3 text-[13px]">
                          <div className="min-w-0 space-y-1">
                            <p className="font-semibold text-ink">{line.name}</p>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                              <span className="font-medium tabular-nums text-ink">
                                {Number(line.qty)} × {formatInr(line.unit_price_paise)}
                              </span>
                              {line.sku ? (
                                <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
                                  SKU {line.sku}
                                </span>
                              ) : null}
                              {line.hsn_snapshot ? (
                                <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
                                  HSN {line.hsn_snapshot}
                                </span>
                              ) : null}
                              {(line.gst_bps ?? 0) > 0 ? (
                                <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-700 dark:bg-sky-950/60 dark:text-sky-200">
                                  GST {formatGstRate(line.gst_bps)}
                                  {(line.cess_bps ?? 0) > 0 ? ` + ${formatGstRate(line.cess_bps)} Cess` : ""}
                                </span>
                              ) : null}
                              <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-medium text-accent-strong">
                                {line.fulfillment_store_name || detail.store_name}
                              </span>
                            </div>
                          </div>
                          <span className="shrink-0 font-semibold tabular-nums text-ink">
                            {formatInr(lineTotal)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {detail.order_notes ? (
                  <div className="rounded-xl border border-line bg-surface-muted/50 px-3.5 py-2.5 text-xs text-muted">
                    <span className="font-semibold text-ink">Order Notes: </span>
                    {detail.order_notes}
                  </div>
                ) : null}

                {/* Full Financial Reconciliation Rows */}
                <div className="space-y-1.5 border-t border-line pt-3.5 text-[13px]">
                  <div className="flex justify-between text-muted">
                    <span>Items Subtotal</span>
                    <span className="tabular-nums font-medium text-ink">{formatInr(detail.subtotal_paise)}</span>
                  </div>

                  {promoDiscount > 0 ? (
                    <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-300">
                      <span className="inline-flex items-center gap-1.5">
                        <span>Promo / Coupon Discount</span>
                        {detail.coupon_code ? (
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
                            {detail.coupon_code}
                          </span>
                        ) : null}
                      </span>
                      <span className="tabular-nums">−{formatInr(promoDiscount)}</span>
                    </div>
                  ) : null}

                  {commercialDiscount > 0 ? (
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-300">
                      <span>Discount</span>
                      <span className="tabular-nums">−{formatInr(commercialDiscount)}</span>
                    </div>
                  ) : null}

                  {fallbackDiscount > 0 ? (
                    <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-300">
                      <span className="inline-flex items-center gap-1.5">
                        <span>Discount</span>
                        {detail.coupon_code ? (
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
                            {detail.coupon_code}
                          </span>
                        ) : null}
                      </span>
                      <span className="tabular-nums">−{formatInr(fallbackDiscount)}</span>
                    </div>
                  ) : null}

                  {loyaltyDiscount > 0 || loyaltyPoints > 0 ? (
                    <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-300">
                      <span className="inline-flex items-center gap-1.5">
                        <span>Loyalty Redemption</span>
                        {loyaltyPoints > 0 ? (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                            {loyaltyPoints.toLocaleString("en-IN")} pts
                          </span>
                        ) : null}
                      </span>
                      <span className="tabular-nums">
                        {loyaltyDiscount > 0 ? `−${formatInr(loyaltyDiscount)}` : `${loyaltyPoints} pts`}
                      </span>
                    </div>
                  ) : null}

                  {giftCardDiscount > 0 ? (
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-300">
                      <span>Gift Card Discount</span>
                      <span className="tabular-nums">−{formatInr(giftCardDiscount)}</span>
                    </div>
                  ) : null}

                  {packagingFee > 0 ? (
                    <div className="flex justify-between text-muted">
                      <span>Packaging / Handling Fee</span>
                      <span className="tabular-nums">{formatInr(packagingFee)}</span>
                    </div>
                  ) : null}

                  {deliveryFee > 0 ? (
                    <div className="flex justify-between text-muted">
                      <span>Delivery Fee</span>
                      <span className="tabular-nums">{formatInr(deliveryFee)}</span>
                    </div>
                  ) : null}

                  {codFee > 0 ? (
                    <div className="flex justify-between text-muted">
                      <span>COD Fee</span>
                      <span className="tabular-nums">{formatInr(codFee)}</span>
                    </div>
                  ) : null}

                  {tipAmount > 0 ? (
                    <div className="flex justify-between text-muted">
                      <span>Rider Tip</span>
                      <span className="tabular-nums">{formatInr(tipAmount)}</span>
                    </div>
                  ) : null}

                  {/* GST Tax Breakup */}
                  {hasGst ? (
                    <div className="my-2 rounded-xl border border-line/80 bg-surface-muted/40 px-3 py-2 space-y-1 text-xs">
                      <div className="flex items-center justify-between font-semibold text-ink">
                        <span>
                          GST Breakup ({detail.is_tax_inclusive === false ? "Tax Exclusive" : "Tax Inclusive"})
                        </span>
                        <span className="tabular-nums">{formatInr(taxTotal)}</span>
                      </div>
                      {detail.is_interstate || igst > 0 ? (
                        <div className="flex justify-between text-muted">
                          <span>IGST</span>
                          <span className="tabular-nums">{formatInr(igst)}</span>
                        </div>
                      ) : (
                        <>
                          {cgst > 0 ? (
                            <div className="flex justify-between text-muted">
                              <span>CGST</span>
                              <span className="tabular-nums">{formatInr(cgst)}</span>
                            </div>
                          ) : null}
                          {sgst > 0 ? (
                            <div className="flex justify-between text-muted">
                              <span>SGST</span>
                              <span className="tabular-nums">{formatInr(sgst)}</span>
                            </div>
                          ) : null}
                        </>
                      )}
                      {cess > 0 ? (
                        <div className="flex justify-between text-muted">
                          <span>GST Cess</span>
                          <span className="tabular-nums">{formatInr(cess)}</span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {roundOff !== 0 ? (
                    <div className="flex justify-between text-muted">
                      <span>Round-Off</span>
                      <span className="tabular-nums">
                        {roundOff > 0 ? `+${formatInr(roundOff)}` : `−${formatInr(Math.abs(roundOff))}`}
                      </span>
                    </div>
                  ) : null}

                  <div className="flex items-center justify-between border-t border-line pt-2.5 text-[15.5px] font-bold text-ink">
                    <span>Grand Total</span>
                    <span className="tabular-nums">{formatInr(detail.total_paise)}</span>
                  </div>
                </div>
              </section>

              {/* Payments, Refunds & Returns (RMAs) Card */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4 print:shadow-none">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CreditCard size={15} className="text-accent" />
                    <h2 className="text-[15px] font-semibold text-ink">Payments &amp; Refunds</h2>
                  </div>
                  <div className="flex items-center gap-2">
                    {primaryPaymentMethod ? (
                      <span className="rounded-md border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-ink">
                        {formatPaymentMethod(primaryPaymentMethod)}
                      </span>
                    ) : null}
                    <StatusBadge status={detail.payment_status} />
                  </div>
                </div>

                {detail.payments.length > 0 ? (
                  <div className="divide-y divide-line text-[13px]">
                    {detail.payments.map((pm, idx) => {
                      const ref = pm.provider_reference || pm.reference;
                      return (
                        <div key={pm.id ?? idx} className="flex flex-wrap items-start justify-between gap-3 py-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-ink">
                                {formatPaymentMethod(pm.mode || pm.method)}
                              </span>
                              {pm.provider ? (
                                <span className="rounded border border-line bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-medium uppercase text-muted">
                                  {pm.provider}
                                </span>
                              ) : null}
                              {pm.status ? <StatusBadge status={pm.status} /> : null}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                              {ref ? (
                                <button
                                  type="button"
                                  onClick={() => handleCopy(ref)}
                                  title="Copy payment reference"
                                  className="inline-flex items-center gap-1 rounded border border-line bg-surface-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-ink hover:border-accent/50 cursor-pointer"
                                >
                                  <span>{ref}</span>
                                  {copiedRef === ref ? (
                                    <Check size={11} className="text-emerald-600" />
                                  ) : (
                                    <Copy size={11} className="text-muted" />
                                  )}
                                </button>
                              ) : null}
                              {pm.created_at ? (
                                <span>{formatDateTimeIST(pm.created_at, { showTzSuffix: true })}</span>
                              ) : null}
                            </div>
                            {pm.failure_reason || pm.failure_code ? (
                              <p className="text-xs text-rose-600 dark:text-rose-300">
                                {pm.failure_code ? `[${pm.failure_code}] ` : ""}
                                {pm.failure_reason || "Payment attempt failed"}
                              </p>
                            ) : null}
                          </div>
                          <span className="shrink-0 font-semibold tabular-nums text-ink">
                            {formatInr(pm.amount_paise)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl border border-line/80 bg-surface-muted/40 px-3.5 py-3 text-xs text-muted">
                    No captured gateway payment records yet. Method:{" "}
                    <span className="font-semibold text-ink">{formatPaymentMethod(primaryPaymentMethod)}</span> ·
                    Status: <span className="font-semibold text-ink">{getStatusStyle(detail.payment_status).label}</span>.
                  </div>
                )}

                {/* Refund Status Strip */}
                {detail.refund_status || (detail.refunded_paise ?? 0) > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200/80 bg-rose-50/60 px-3.5 py-2.5 text-xs dark:border-rose-800/60 dark:bg-rose-950/35">
                    <div className="flex flex-wrap items-center gap-2">
                      <RotateCcw size={13.5} className="text-rose-600 dark:text-rose-300" />
                      <span className="font-semibold text-ink">Refund</span>
                      <StatusBadge status={detail.refund_status || "refunded"} />
                      {detail.refunded_at ? (
                        <span className="text-muted">
                          {formatDateTimeIST(detail.refunded_at, { showTzSuffix: true })}
                        </span>
                      ) : null}
                    </div>
                    <span className="font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                      {formatInr(detail.refunded_paise ?? 0)}
                    </span>
                  </div>
                ) : null}

                {/* Returns / RMAs */}
                {returnsList.length > 0 ? (
                  <div className="space-y-2 border-t border-line pt-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                        Returns &amp; RMAs ({returnsList.length})
                      </h3>
                    </div>
                    <div className="space-y-2">
                      {returnsList.map((ret) => (
                        <div
                          key={ret.id}
                          className="rounded-xl border border-line bg-surface-muted/35 p-3 text-xs space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-ink">
                                {ret.rma_number || `RMA-${ret.id.slice(0, 8)}`}
                              </span>
                              <StatusBadge status={ret.status} />
                              {ret.refund_status ? <StatusBadge status={ret.refund_status} /> : null}
                            </div>
                            <span className="font-semibold tabular-nums text-ink">
                              {formatInr(ret.refund_amount_paise)}
                            </span>
                          </div>
                          {ret.reason ? (
                            <p className="text-muted">
                              <span className="font-medium text-ink">Reason:</span> {humanizeToken(ret.reason)}
                            </p>
                          ) : null}
                          {ret.customer_notes && ret.customer_notes !== ret.reason ? (
                            <p className="text-muted">{ret.customer_notes}</p>
                          ) : null}
                          <div className="flex flex-wrap gap-3 text-[11px] text-faint">
                            {ret.created_at ? (
                              <span>Requested: {formatDateTimeIST(ret.created_at, { showTzSuffix: true })}</span>
                            ) : null}
                            {ret.refunded_at ? (
                              <span>Refunded: {formatDateTimeIST(ret.refunded_at, { showTzSuffix: true })}</span>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </section>

              {/* Fulfillment & Smart Routing Card */}
              {routing ? (
                <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4 print:shadow-none">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <GitBranch size={15} className="text-accent" />
                      <h2 className="text-[15px] font-semibold text-ink">Fulfillment &amp; Smart Routing</h2>
                    </div>
                    <span className="rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                      {routing.is_split_order
                        ? `Split across ${routing.fulfillment_count} nodes`
                        : "Single-node fulfillment"}
                    </span>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-line bg-surface-muted/40 p-3.5 text-xs space-y-1">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                        Selling Storefront
                      </span>
                      <p className="text-sm font-semibold text-ink">{routing.store_name}</p>
                      <p className="text-muted">Order originated here</p>
                    </div>
                    <div className="rounded-xl border border-line bg-surface-muted/40 p-3.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                          Allocated Fulfilling Node
                        </span>
                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-accent-strong">
                          {formatStoreRole(routing.allocated_store_role)}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-ink">{routing.allocated_store_name}</p>
                      <p className="text-muted">
                        {routing.allocated_store_id !== routing.store_id
                          ? "Smart-routed to alternate stock node"
                          : "Fulfilled directly by selling store"}
                      </p>
                    </div>
                  </div>

                  {/* Split-Order Fulfillment Legs */}
                  {routing.fulfillments.length > 0 ? (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                        Fulfillment Legs ({routing.fulfillments.length})
                      </h3>
                      <div className="divide-y divide-line rounded-xl border border-line">
                        {routing.fulfillments.map((leg) => (
                          <div key={leg.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-semibold text-ink">
                                  Leg #{leg.leg_index} · {leg.fulfillment_number || leg.id.slice(0, 8)}
                                </span>
                                <StatusBadge status={leg.status} />
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-muted">
                                <span className="font-medium text-ink">{leg.store_name}</span>
                                <span>({formatStoreRole(leg.store_role)})</span>
                                {leg.distance_km != null ? <span>· {leg.distance_km.toFixed(1)} km</span> : null}
                                {leg.eta_minutes != null ? <span>· ETA {leg.eta_minutes} min</span> : null}
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="font-semibold tabular-nums text-ink">{formatInr(leg.total_paise)}</p>
                              {leg.printed_at ? (
                                <p className="text-[10.5px] text-faint">
                                  Printed {formatTimeIST(leg.printed_at, { showTzSuffix: true })}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Org Supply Settlement */}
                  {routing.org_supply_settlement_type ||
                  routing.org_supply_invoice_no ||
                  routing.org_supply_total_paise != null ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/55 px-3.5 py-2.5 text-xs dark:border-indigo-800/60 dark:bg-indigo-950/35">
                      <div className="space-y-0.5">
                        <p className="font-semibold text-ink">Org Supply Settlement</p>
                        <p className="text-muted">
                          {routing.org_supply_settlement_type
                            ? humanizeToken(routing.org_supply_settlement_type)
                            : "Inter-node supply"}
                          {routing.org_supply_invoice_no ? ` · Invoice ${routing.org_supply_invoice_no}` : ""}
                        </p>
                      </div>
                      {routing.org_supply_total_paise != null ? (
                        <span className="font-semibold tabular-nums text-ink">
                          {formatInr(routing.org_supply_total_paise)}
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Expandable Routing Decision Log */}
                  {hasRoutingLog ? (
                    <div className="rounded-xl border border-line">
                      <button
                        type="button"
                        onClick={() => setRoutingLogOpen((v) => !v)}
                        className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-ink hover:bg-surface-muted/50 cursor-pointer"
                      >
                        <span>Smart Routing Decision Log</span>
                        {routingLogOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                      {routingLogOpen ? (
                        <pre className="max-h-64 overflow-auto border-t border-line bg-surface-muted/40 p-3 font-mono text-[11px] text-muted">
                          {JSON.stringify(routing.routing_decision_log, null, 2)}
                        </pre>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              ) : null}
            </div>

            {/* RIGHT COLUMN: Order Progress, Delivery & POD, Customer & Address, Timeline, Audit Trail */}
            <div className="space-y-5">
              {/* Order Progress Semantic Callout Card */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3 print:shadow-none">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[14.5px] font-semibold text-ink">Order progress</h2>
                  <StatusBadge status={detail.status} />
                </div>
                <div
                  className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${statusDef.pill}`}
                >
                  {alertActive ? (
                    <AlertTriangle size={14} className="shrink-0" />
                  ) : (
                    <CheckCircle2 size={14} className="shrink-0" />
                  )}
                  <span>Current status: {statusDef.label}</span>
                </div>
                {detail.updated_at ? (
                  <p className="text-[11px] text-faint">
                    Last updated: {formatDateTimeIST(detail.updated_at, { showTzSuffix: true })}
                  </p>
                ) : null}
              </section>

              {/* Delivery Partner & Proof of Delivery Card */}
              {detail.delivery ? (
                <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3.5 print:shadow-none">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Truck size={14} className="text-accent" />
                      <h2 className="text-[14.5px] font-semibold text-ink">Delivery &amp; Proof</h2>
                    </div>
                    <StatusBadge status={detail.delivery.delivery_status} />
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted">Fulfillment Mode</span>
                      <span className="font-semibold text-ink">
                        {formatFulfillmentMode(detail.delivery.fulfillment)}
                      </span>
                    </div>

                    {detail.delivery.driver_name || detail.delivery.driver_phone ? (
                      <div className="rounded-xl border border-line bg-surface-muted/40 p-3 space-y-1">
                        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                          Assigned Rider
                        </p>
                        <p className="font-semibold text-ink">
                          {detail.delivery.driver_name || "Assigned Delivery Partner"}
                        </p>
                        {detail.delivery.driver_phone ? (
                          <p className="inline-flex items-center gap-1.5 font-mono text-muted">
                            <Phone size={11.5} />
                            {detail.delivery.driver_phone}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Assigned Rider</span>
                        <span className="text-faint">Unassigned</span>
                      </div>
                    )}

                    {detail.delivery.delivery_slot_date || detail.delivery.delivery_slot_label ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Delivery Slot</span>
                        <span className="text-right font-medium text-ink">
                          {detail.delivery.delivery_slot_date
                            ? formatDateIST(detail.delivery.delivery_slot_date)
                            : ""}
                          {detail.delivery.delivery_slot_date && detail.delivery.delivery_slot_label ? " · " : ""}
                          {detail.delivery.delivery_slot_label || ""}
                        </span>
                      </div>
                    ) : null}

                    {detail.delivery.estimated_delivery_label ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Estimated ETA</span>
                        <span className="font-medium text-ink">{detail.delivery.estimated_delivery_label}</span>
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-muted">
                        <KeyRound size={12} />
                        OTP Verification
                      </span>
                      <span className="font-medium text-ink">
                        {detail.delivery.otp_required ? "Required" : "Not required"}
                        {(detail.delivery.otp_attempts ?? 0) > 0
                          ? ` (${detail.delivery.otp_attempts} attempt${detail.delivery.otp_attempts === 1 ? "" : "s"})`
                          : ""}
                      </span>
                    </div>

                    {detail.delivery.pickup_qr ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-muted">
                          <QrCode size={12} />
                          Pickup QR
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-ink">
                          {detail.delivery.qr_validated_at
                            ? `Verified · ${formatTimeIST(detail.delivery.qr_validated_at, { showTzSuffix: true })}`
                            : "Issued (Pending scan)"}
                        </span>
                      </div>
                    ) : null}

                    {detail.delivery.delivered_at ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted">Delivered At</span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                          {formatDateTimeIST(detail.delivery.delivered_at, { showTzSuffix: true })}
                        </span>
                      </div>
                    ) : null}

                    {detail.delivery.proof_note ? (
                      <div
                        className={`rounded-xl border px-3 py-2 text-xs ${
                          detail.status.toLowerCase() === "delivery_failed" ||
                          detail.delivery.delivery_status.toLowerCase() === "failed"
                            ? "border-rose-200 bg-rose-50/70 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-200"
                            : "border-line bg-surface-muted/50 text-ink"
                        }`}
                      >
                        <span className="block text-[10.5px] font-semibold uppercase tracking-wider opacity-75">
                          Delivery / Proof Note
                        </span>
                        <p className="mt-0.5">{detail.delivery.proof_note}</p>
                      </div>
                    ) : null}

                    {detail.delivery.proof_photo_url ? (
                      <div className="space-y-1.5 pt-1">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted">
                          <ImageIcon size={12} />
                          Proof of Delivery Photo
                        </span>
                        <button
                          type="button"
                          onClick={() => setProofLightboxOpen(true)}
                          className="group relative block w-full overflow-hidden rounded-xl border border-line bg-surface-muted/50 cursor-pointer"
                        >
                          <img
                            src={detail.delivery.proof_photo_url}
                            alt="Proof of delivery"
                            className="h-36 w-full object-cover transition group-hover:scale-[1.02]"
                          />
                          <span className="absolute bottom-2 right-2 rounded-lg bg-slate-900/75 px-2 py-1 text-[10.5px] font-semibold text-white">
                            Click to enlarge
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {/* Customer & Clean Structured Address Card */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3 print:shadow-none">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <User size={14} className="text-accent" />
                    <h2 className="text-[14.5px] font-semibold text-ink">Customer &amp; Address</h2>
                  </div>
                  {detail.pii_masked ? (
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                      PII Masked
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                      <ShieldCheck size={11} />
                      Revealed
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 text-xs">
                  <p className="text-sm font-semibold text-ink">{detail.customer_name}</p>
                  <p className="inline-flex items-center gap-1.5 font-mono text-muted">
                    <Phone size={12} />
                    {detail.customer_phone || "No phone recorded"}
                  </p>
                  {detail.customer_email ? (
                    <p className="flex items-center gap-1.5 text-muted">
                      <Mail size={12} className="shrink-0" />
                      <span className="truncate">{detail.customer_email}</span>
                    </p>
                  ) : null}
                </div>

                {/* Clean Structured Address (NEVER raw JSON.stringify) */}
                {address ? (
                  <div className="rounded-xl border border-line bg-surface-muted/40 p-3 text-xs space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                      <MapPin size={11.5} />
                      <span>Delivery Address</span>
                    </div>

                    {!detail.pii_masked && address.recipient_name ? (
                      <p className="font-semibold text-ink">{address.recipient_name}</p>
                    ) : null}

                    {!detail.pii_masked && streetLines.length > 0 ? (
                      <div className="space-y-0.5 text-ink">
                        {streetLines.map((ln, idx) => (
                          <p key={idx}>{ln}</p>
                        ))}
                      </div>
                    ) : null}

                    {!detail.pii_masked && address.landmark ? (
                      <p className="text-muted">Landmark: {address.landmark}</p>
                    ) : null}

                    {areaParts.length > 0 || address.pincode ? (
                      <p className="font-medium text-ink">
                        {areaParts.join(", ")}
                        {address.pincode ? (areaParts.length > 0 ? ` — ${address.pincode}` : address.pincode) : ""}
                      </p>
                    ) : null}

                    {!detail.pii_masked && address.phone && address.phone !== detail.customer_phone ? (
                      <p className="font-mono text-muted">Contact: {address.phone}</p>
                    ) : null}

                    {!detail.pii_masked && (address.live_location_url || (address.latitude != null && address.longitude != null)) ? (
                      <a
                        href={
                          address.live_location_url ||
                          `https://maps.google.com/?q=${address.latitude},${address.longitude}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 pt-0.5 font-semibold text-accent hover:underline"
                      >
                        <ExternalLink size={11.5} />
                        <span>Open delivery pin on Map</span>
                      </a>
                    ) : null}

                    {detail.pii_masked ? (
                      <p className="text-[11px] text-faint">
                        Street address, landmark, and contact phone are redacted until audited PII reveal.
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {detail.pii_masked && (
                  <button
                    type="button"
                    disabled={revealing}
                    onClick={() => void handleRevealPii()}
                    className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-muted/70 text-xs font-semibold text-ink hover:border-accent/50 disabled:opacity-50 cursor-pointer print:hidden"
                  >
                    <ShieldAlert size={13.5} className="text-accent" />
                    {revealing ? "Revealing..." : "Reveal customer PII (audited)"}
                  </button>
                )}
              </section>

              {/* Status Timeline Card */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3 print:shadow-none">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[14.5px] font-semibold text-ink">Status Timeline</h2>
                  <span className="text-[11px] font-medium text-muted">{timelineEvents.length} events</span>
                </div>
                {timelineEvents.length === 0 ? (
                  <p className="text-xs text-muted">No status transitions recorded yet.</p>
                ) : (
                  <div className="space-y-3 text-xs">
                    {timelineEvents.map((ev, idx) => {
                      const toDef = getStatusStyle(ev.to_status);
                      const fromLabel = ev.from_status ? getStatusStyle(ev.from_status).label : null;
                      return (
                        <div
                          key={ev.id ?? idx}
                          className="flex items-start justify-between gap-2 border-l-2 border-accent/40 pl-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-semibold text-ink">
                              {fromLabel ? `${fromLabel} → ` : ""}
                              {toDef.label}
                            </p>
                            {ev.actor_name ? (
                              <p className="text-[11px] text-muted">By {ev.actor_name}</p>
                            ) : null}
                            {ev.note ? <p className="text-muted">{ev.note}</p> : null}
                          </div>
                          <span
                            title={formatDateTimeIST(ev.created_at, { showTzSuffix: true })}
                            className="shrink-0 text-right text-[11px] text-faint"
                          >
                            {formatDateTimeIST(ev.created_at, { showTzSuffix: true })}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Order Audit Trail Card */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3 print:shadow-none">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <FileText size={14} className="text-accent" />
                    <h2 className="text-[14.5px] font-semibold text-ink">Order Audit Trail</h2>
                  </div>
                  <span className="text-[11px] font-medium text-muted">{auditEntries.length}</span>
                </div>
                {auditEntries.length === 0 ? (
                  <p className="text-xs text-muted">No audit log events recorded for this order yet.</p>
                ) : (
                  <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1 text-xs">
                    {auditEntries.map((entry) => {
                      const badge = formatAuditAction(entry.action);
                      const pillCls =
                        badge.tone === "amber"
                          ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200"
                          : badge.tone === "sky"
                            ? "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-200"
                            : badge.tone === "emerald"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-200"
                              : "border-line bg-surface-muted text-muted";
                      return (
                        <div
                          key={entry.id}
                          className="rounded-xl border border-line/80 bg-surface-muted/35 p-2.5 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${pillCls}`}>
                              {badge.label}
                            </span>
                            <span className="text-[10.5px] text-faint">
                              {formatDateTimeIST(entry.created_at, { showTzSuffix: true })}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted">
                            <span className="font-medium text-ink">
                              {entry.actor_name}
                              {entry.actor_email ? ` (${entry.actor_email})` : ""}
                            </span>
                            {entry.ip_address ? (
                              <span className="font-mono text-[10.5px] text-faint">{entry.ip_address}</span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>

          {/* Proof of Delivery Photo Lightbox Modal */}
          <Modal
            open={proofLightboxOpen && Boolean(detail.delivery?.proof_photo_url)}
            onClose={() => setProofLightboxOpen(false)}
            title="Proof of Delivery Photo"
            description={
              detail.delivery?.delivered_at
                ? `Captured ${formatDateTimeIST(detail.delivery.delivered_at, { showTzSuffix: true })}`
                : `Order ${detail.number}`
            }
            icon={<ImageIcon size={18} />}
            size="lg"
          >
            {detail.delivery?.proof_photo_url ? (
              <div className="space-y-3">
                <img
                  src={detail.delivery.proof_photo_url}
                  alt={`Proof of delivery for ${detail.number}`}
                  className="max-h-[70vh] w-full rounded-xl border border-line object-contain bg-surface-muted"
                />
                {detail.delivery.proof_note ? (
                  <p className="rounded-xl border border-line bg-surface-muted/50 px-3 py-2 text-xs text-ink">
                    {detail.delivery.proof_note}
                  </p>
                ) : null}
              </div>
            ) : null}
          </Modal>
        </>
      ) : null}
    </div>
  );
}
