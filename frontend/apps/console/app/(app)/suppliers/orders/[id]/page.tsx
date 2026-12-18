"use client";

import { DatePicker, notify } from "@selfx/ui";
import {
  ArrowLeft,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Download,
  FilePlus2,
  FileText,
  Mail,
  MapPin,
  PackageCheck,
  Phone,
  Printer,
  QrCode,
  ReceiptText,
  Truck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  getPaymentStatusMeta,
  getSupplierStageMeta,
  isQuotationAccepted,
  resolveSupplierColumn,
} from "@/components/procurement/po-status";
import { PoStatusPill } from "@/components/procurement/po-status-pill";
import {
  PoActivityTimeline,
  PoTrackingStepper,
  type StatusLogEntry,
  type TrackingStep,
} from "@/components/procurement/po-tracking-stepper";
import { DeliveryQrModal } from "../delivery-qr-modal";

type SupplierOrderDetailResponse = {
  order: {
    id: string;
    number: string;
    order_reference?: string | null;
    status: string;
    quotation_status?: string | null;
    supplier_stage?: string | null;
    lifecycle_stage?: string | null;
    payment_status?: string | null;
    created_at: string;
    expected_delivery_date?: string | null;
    supplier_delivery_date?: string | null;
    tracking_number?: string | null;
    vehicle_number?: string | null;
    delivery_qr_token?: string | null;
    order_tax_paise?: number;
    discount_paise?: number;
    shipping_paise?: number;
    total_paise: number;
    paid_paise: number;
    due_paise: number;
    notes?: string | null;
    store_name?: string | null;
    store_address?: string | null;
    supplier_name?: string | null;
    supplier_phone?: string | null;
    supplier_email?: string | null;
  };
  retailer_status_label?: string;
  supplier_status_label?: string;
  lines: Array<{
    id: string;
    store_item_id: string;
    product_name?: string;
    sku?: string | null;
    qty: number;
    cost_paise: number;
    discount_paise?: number;
    tax_bps?: number;
    subtotal_paise: number;
    batch_number?: string | null;
    expires_on?: string | null;
  }>;
  quotations: Array<{
    id: string;
    quote_number: string;
    status: string;
    total_paise: number;
    created_at?: string;
  }>;
  status_logs: StatusLogEntry[];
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

const SUPPLIER_STEPS: TrackingStep[] = [
  { key: "new", label: "New Order", icon: "new" },
  { key: "quoted", label: "Quoted", icon: "quoted" },
  { key: "confirmed", label: "Confirmed & Scheduled", icon: "confirmed" },
  { key: "delivered", label: "Delivered", icon: "delivered" },
];

export default function SupplierOrderDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";

  const [data, setData] = useState<SupplierOrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Delivery date modal state
  const [deliveryModalOpen, setDeliveryModalOpen] = useState(false);
  const [deliveryDate, setDeliveryDate] = useState("");
  const [trackingNo, setTrackingNo] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");

  // QR modal
  const [qrModal, setQrModal] = useState<{ poNumber: string; token: string } | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/supplier-workspace/orders/${id}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const j = await res.json();
        setData(j?.data ?? null);
      } else {
        setData(null);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function advanceStage(stage: string) {
    if (!data?.order) return;
    setBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/supplier-workspace/orders/${data.order.id}/stage`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({ stage }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`Order updated to ${stage.replace(/_/g, " ")}.`);
        if (body?.data?.delivery_qr_token && (stage === "delivered" || stage === "order_delivered")) {
          setQrModal({
            poNumber: data.order.number,
            token: String(body.data.delivery_qr_token),
          });
        }
        await load();
      } else {
        notify.error(body?.error?.message || body?.message || "Could not update order stage.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitDeliveryDate(e: FormEvent) {
    e.preventDefault();
    if (!data?.order) return;
    if (!deliveryDate) {
      notify.error("Please select a delivery date.");
      return;
    }
    setBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/supplier-workspace/orders/${data.order.id}/delivery-date`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({
          delivery_date: deliveryDate,
          tracking_number: trackingNo.trim() || undefined,
          vehicle_number: vehicleNo.trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`Delivery date updated to ${deliveryDate}. Retailer notified.`);
        setDeliveryModalOpen(false);
        await load();
      } else {
        notify.error(body?.error?.message || body?.message || "Could not update delivery date.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-5 pb-12 animate-pulse">
        <div className="h-10 w-64 rounded-xl bg-surface-muted dark:bg-slate-800" />
        <div className="h-44 w-full rounded-[20px] bg-surface-muted dark:bg-slate-800" />
        <div className="grid gap-4 md:grid-cols-2">
          <div className="h-44 rounded-[18px] bg-surface-muted dark:bg-slate-800" />
          <div className="h-44 rounded-[18px] bg-surface-muted dark:bg-slate-800" />
        </div>
        <div className="h-64 rounded-[18px] bg-surface-muted dark:bg-slate-800" />
      </div>
    );
  }

  if (!data?.order) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-6">
        <Link
          href="/suppliers/orders"
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Purchase Orders
        </Link>
        <div className="rounded-[18px] border border-line bg-surface p-10 text-center text-muted">
          Purchase order not found or you do not have access to it.
        </div>
      </div>
    );
  }

  const po = data.order;
  const lines = data.lines ?? [];
  const quotations = data.quotations ?? [];
  const statusLogs = data.status_logs ?? [];

  const poLike = { ...po, quotations };
  const col = resolveSupplierColumn(poLike);
  const stageMeta = getSupplierStageMeta(poLike);
  const paymentMeta = getPaymentStatusMeta(po.payment_status);
  const accepted = isQuotationAccepted(poLike);
  const linesSubtotal = lines.reduce((sum, l) => sum + (l.subtotal_paise || 0), 0);

  const etaRaw = po.supplier_delivery_date || po.expected_delivery_date || null;
  const etaFormatted = etaRaw
    ? new Date(etaRaw + (etaRaw.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : null;

  const stepperIndex =
    col === "delivered" ? 4 : col === "confirmed" ? 2 : col === "quoted" ? 1 : 0;

  const headline =
    col === "delivered"
      ? "Order Delivered — Hand-off Complete"
      : col === "confirmed"
        ? "Order Confirmed — Prepare & Dispatch Shipment"
        : col === "quoted"
          ? accepted
            ? "Quotation Accepted — Ready to Confirm Order"
            : "Quotation Sent — Waiting for Retailer Acceptance"
          : "New Purchase Order — Quotation Requested";

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-14">
      {/* Header & Contextual Action Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[12px] font-medium text-muted">
            <Link href="/suppliers/orders" className="hover:text-[#6D28D9] hover:underline">
              Suppliers / Purchase Orders
            </Link>{" "}
            / <span className="text-ink">{po.number}</span>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="text-[26px] font-bold tracking-tight text-ink">
              Purchase Order Detail
            </h1>
            <span className="inline-flex items-center rounded-full bg-[#6D28D9] px-3 py-1 text-[12.5px] font-bold text-white shadow-2xs">
              {po.number}
            </span>
            <PoStatusPill label={stageMeta.label} tone={stageMeta.tone} />
            <PoStatusPill label={paymentMeta.label} tone={paymentMeta.tone} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/suppliers/orders"
            className="inline-flex h-10 items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            <ArrowLeft className="h-4 w-4 text-muted" />
            Back
          </Link>

          {col === "new" ? (
            <Link
              href={`/suppliers/quotations/new?po_id=${po.id}`}
              className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-[#6D28D9] px-4 text-[13px] font-semibold text-white shadow-[0_4px_12px_rgba(109,40,217,0.25)] transition hover:bg-[#5B21B6]"
            >
              <FilePlus2 className="h-4 w-4" />
              Create Quotation
            </Link>
          ) : null}

          {col === "quoted" && accepted ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void advanceStage("order_confirmed")}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#6D28D9] px-4 text-[13px] font-semibold text-white shadow-[0_4px_12px_rgba(109,40,217,0.25)] transition hover:bg-[#5B21B6] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              Confirm Order
            </button>
          ) : null}

          {col === "confirmed" ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDeliveryDate(po.supplier_delivery_date || "");
                  setTrackingNo(po.tracking_number || "");
                  setVehicleNo(po.vehicle_number || "");
                  setDeliveryModalOpen(true);
                }}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#F1EAFE] px-4 text-[13px] font-semibold text-[#5B21B6] transition hover:bg-[#E5D5FC] dark:bg-violet-950/60 dark:text-violet-200"
              >
                <CalendarClock className="h-4 w-4" />
                Set Delivery Date
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void advanceStage("delivered")}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#6D28D9] px-4 text-[13px] font-semibold text-white shadow-[0_4px_12px_rgba(109,40,217,0.25)] transition hover:bg-[#5B21B6] disabled:opacity-50"
              >
                <PackageCheck className="h-4 w-4" />
                Mark Delivered
              </button>
            </>
          ) : null}

          {po.delivery_qr_token ? (
            <button
              type="button"
              onClick={() => setQrModal({ poNumber: po.number, token: po.delivery_qr_token! })}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#F1EAFE] px-4 text-[13px] font-semibold text-[#5B21B6] transition hover:bg-[#E5D5FC] dark:bg-violet-950/60 dark:text-violet-200"
            >
              <QrCode className="h-4 w-4" />
              Show Delivery QR
            </button>
          ) : null}

          <a
            href={`/api/v1/purchases/${po.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            <Download className="h-4 w-4 text-muted" />
            PDF
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            <Printer className="h-4 w-4 text-muted" />
            Print
          </button>
        </div>
      </div>

      {/* Animated 4-Stage Fulfillment Tracker */}
      <PoTrackingStepper
        steps={SUPPLIER_STEPS}
        currentStepIndex={stepperIndex}
        headline={headline}
        subheadline={
          stageMeta.note ||
          data.supplier_status_label ||
          `Received on ${new Date(po.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`
        }
        etaLabel={etaFormatted}
        trackingRef={po.tracking_number}
        vehicleNo={po.vehicle_number}
      />

      {/* Delivery Address, Supplier & Shipment Cards */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* Prominent Delivery Destination & Address */}
        <div className="rounded-[18px] border border-[#6D28D9]/20 bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] space-y-2.5 md:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-[#6D28D9] dark:text-violet-400">
              Delivery Destination &amp; Address
            </p>
            {etaFormatted ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F1EAFE] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#5B21B6] dark:bg-violet-950/60 dark:text-violet-200">
                <Calendar className="h-3 w-3" />
                ETA: {etaFormatted}
              </span>
            ) : null}
          </div>

          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-[#F1EAFE] text-[#6D28D9] dark:bg-violet-950/60 dark:text-violet-300">
              <MapPin className="h-5 w-5" />
            </span>
            <div className="space-y-1">
              <p className="flex items-center gap-2 text-[16px] font-bold text-ink">
                <Building2 className="h-4 w-4 text-muted" />
                <span>{po.store_name || "Default Warehouse"}</span>
              </p>
              <p className="text-[13.5px] leading-relaxed text-muted">
                {po.store_address || "Delivery address not specified on store profile — coordinate with retailer store contact."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t border-line/70 pt-3 text-[12.5px] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Truck className="h-3.5 w-3.5 text-[#6D28D9] dark:text-violet-400" />
              Tracking:{" "}
              <strong className="font-mono text-ink">{po.tracking_number || "Not assigned"}</strong>
            </span>
            {po.vehicle_number ? (
              <span className="inline-flex items-center gap-1.5">
                Vehicle: <strong className="font-mono text-ink">{po.vehicle_number}</strong>
              </span>
            ) : null}
            {po.order_reference ? (
              <span className="inline-flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5" />
                Ref: <strong className="font-mono text-ink">{po.order_reference}</strong>
              </span>
            ) : null}
          </div>
        </div>

        {/* Supplier & Order Summary Info */}
        <div className="rounded-[18px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted">
            Supplier Account
          </p>
          <p className="text-[16px] font-bold text-ink">{po.supplier_name || "Assigned Supplier"}</p>
          <div className="space-y-1.5 text-[13px] text-muted">
            {po.supplier_phone ? (
              <p className="flex items-center gap-2">
                <Phone className="h-3.5 w-3.5 text-[#6D28D9] dark:text-violet-400" />
                <span>{po.supplier_phone}</span>
              </p>
            ) : null}
            {po.supplier_email ? (
              <p className="flex items-center gap-2">
                <Mail className="h-3.5 w-3.5 text-[#6D28D9] dark:text-violet-400" />
                <span className="truncate">{po.supplier_email}</span>
              </p>
            ) : null}
            <p className="flex items-center gap-2 pt-1 text-[12.5px]">
              <Calendar className="h-3.5 w-3.5 text-muted" />
              <span>
                Ordered{" "}
                <strong className="text-ink">
                  {new Date(po.created_at).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}
                </strong>
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* Main Split: Line Items + Totals & Timeline + Quotations */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="overflow-hidden rounded-[18px] border border-line bg-surface shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <h2 className="text-[15px] font-bold text-ink">
                Purchase Order Items ({lines.length})
              </h2>
              <span className="num text-[13px] font-semibold text-muted">
                {lines.reduce((acc, l) => acc + Number(l.qty || 0), 0)} total units
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/70 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                    <th className="px-5 py-3">Product</th>
                    <th className="px-4 py-3 text-right">Unit Cost</th>
                    <th className="px-4 py-3 text-right">Qty</th>
                    <th className="px-4 py-3 text-right">Discount</th>
                    <th className="px-4 py-3 text-right">Tax %</th>
                    <th className="px-5 py-3 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {lines.map((l) => (
                    <tr key={l.id} className="hover:bg-surface-muted/40 transition">
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-ink">{l.product_name || l.sku || "Item"}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                          {l.sku ? <span className="font-mono">{l.sku}</span> : null}
                          {l.batch_number ? (
                            <span className="rounded bg-surface-muted px-1.5 py-0.5">
                              Batch: {l.batch_number}
                            </span>
                          ) : null}
                          {l.expires_on ? (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                              Exp: {l.expires_on}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="num px-4 py-3.5 text-right text-ink">{inr(l.cost_paise)}</td>
                      <td className="num px-4 py-3.5 text-right font-medium text-ink">{l.qty} pc</td>
                      <td className="num px-4 py-3.5 text-right text-muted">
                        {inr(l.discount_paise || 0)}
                      </td>
                      <td className="num px-4 py-3.5 text-right text-muted">
                        {((l.tax_bps || 0) / 100).toFixed(2)}%
                      </td>
                      <td className="num px-5 py-3.5 text-right font-bold text-ink">
                        {inr(l.subtotal_paise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Financial Summary */}
            <div className="flex flex-wrap items-end justify-between gap-6 border-t border-line bg-surface-muted/30 p-5">
              <div className="max-w-sm text-[13px] text-muted">
                {po.notes ? (
                  <div className="rounded-[12px] border border-line bg-surface p-3.5">
                    <p className="mb-1 text-[11.5px] font-bold uppercase tracking-wider text-muted">
                      Retailer Note
                    </p>
                    <p className="text-ink">{po.notes}</p>
                  </div>
                ) : null}
              </div>

              <div className="w-full max-w-xs space-y-2 text-[13px]">
                <div className="flex items-center justify-between text-muted">
                  <span>Subtotal</span>
                  <span className="num font-medium text-ink">{inr(linesSubtotal)}</span>
                </div>
                <div className="flex items-center justify-between text-muted">
                  <span>Order Tax</span>
                  <span className="num font-medium text-ink">{inr(po.order_tax_paise || 0)}</span>
                </div>
                <div className="flex items-center justify-between text-muted">
                  <span>Discount</span>
                  <span className="num font-medium text-[#9F1239] dark:text-rose-400">
                    - {inr(po.discount_paise || 0)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-muted">
                  <span>Shipping</span>
                  <span className="num font-medium text-ink">{inr(po.shipping_paise || 0)}</span>
                </div>
                <div className="flex items-center justify-between border-t border-line pt-2.5 text-[16px] font-bold text-ink">
                  <span>Order Total</span>
                  <span className="num">{inr(po.total_paise)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Paid</span>
                  <span className="num font-semibold text-[#065F46] dark:text-emerald-400">
                    {inr(po.paid_paise)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Due</span>
                  <span className="num font-semibold text-[#9F1239] dark:text-rose-400">
                    {inr(po.due_paise)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Sidebar: Activity Timeline & Quotations */}
        <div className="space-y-5">
          <PoActivityTimeline logs={statusLogs} />

          <div className="rounded-[18px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
            <div className="flex items-center justify-between pb-3">
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink">
                <ReceiptText className="h-4 w-4 text-[#6D28D9] dark:text-violet-400" />
                Quotations
              </h3>
              <span className="text-[12px] font-semibold text-muted">{quotations.length}</span>
            </div>
            {quotations.length === 0 ? (
              <p className="text-[13px] text-muted">No quotation submitted yet for this order.</p>
            ) : (
              <div className="space-y-2.5">
                {quotations.map((q) => {
                  const qStatus = (q.status || "sent").toLowerCase();
                  const tone =
                    qStatus === "accepted" || qStatus === "selected"
                      ? "green"
                      : qStatus === "rejected"
                        ? "red"
                        : "purple";
                  return (
                    <Link
                      key={q.id}
                      href={`/suppliers/quotations/${q.id}`}
                      className="flex items-center justify-between rounded-[12px] border border-line bg-surface-muted/40 px-3.5 py-2.5 transition hover:border-[#6D28D9]/40 hover:bg-[#F1EAFE]/40 dark:hover:bg-violet-950/30"
                    >
                      <div>
                        <p className="text-[13.5px] font-bold text-[#6D28D9] dark:text-violet-400">
                          {q.quote_number}
                        </p>
                        <p className="num text-[12px] font-semibold text-ink">{inr(q.total_paise)}</p>
                      </div>
                      <PoStatusPill label={q.status || "Sent"} tone={tone} />
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Set / Update Delivery Date Modal */}
      {deliveryModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={() => setDeliveryModalOpen(false)}
        >
          <form
            onSubmit={submitDeliveryDate}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-[18px] border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-[16px] font-bold text-ink">
                Set Delivery Date — {po.number}
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setDeliveryModalOpen(false)}
                className="inline-flex size-9 cursor-pointer items-center justify-center rounded-[10px] text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="block text-[12.5px] font-semibold text-ink">
              Expected Delivery Date
              <div className="mt-1.5">
                <DatePicker
                  value={deliveryDate}
                  onChange={(v) => setDeliveryDate(v)}
                  placeholder="Select delivery date"
                />
              </div>
            </div>
            <label className="block text-[12.5px] font-semibold text-ink">
              Tracking / Waybill Reference
              <input
                value={trackingNo}
                onChange={(e) => setTrackingNo(e.target.value)}
                placeholder="TRK-00981"
                className="mt-1.5 h-10 w-full rounded-[12px] border border-line bg-surface px-3 text-[13.5px] text-ink outline-none focus:border-[#6D28D9]"
              />
            </label>
            <label className="block text-[12.5px] font-semibold text-ink">
              Vehicle Number (Optional)
              <input
                value={vehicleNo}
                onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                placeholder="KA-01-AB-1234"
                className="mt-1.5 h-10 w-full rounded-[12px] border border-line bg-surface px-3 font-mono text-[13.5px] text-ink outline-none focus:border-[#6D28D9]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeliveryModalOpen(false)}
                className="inline-flex h-10 cursor-pointer items-center rounded-[12px] border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-10 cursor-pointer items-center rounded-[12px] bg-[#6D28D9] px-5 text-[13px] font-semibold text-white hover:bg-[#5B21B6] disabled:opacity-50"
              >
                {busy ? "Updating..." : "Save Delivery Date"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Delivery QR Modal */}
      <DeliveryQrModal
        poNumber={qrModal?.poNumber ?? ""}
        token={qrModal?.token ?? null}
        onClose={() => setQrModal(null)}
      />
    </div>
  );
}
