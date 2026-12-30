"use client";

import { notify } from "@selfx/ui";
import {
  ArrowLeft,
  Award,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Hash,
  History,
  Mail,
  MapPin,
  MessageSquare,
  PackageCheck,
  Phone,
  Printer,
  QrCode,
  ReceiptText,
  Scale,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRealtimeTopic } from "@/app/lib/use-realtime-sse";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import {
  getPaymentStatusMeta,
  getRetailerStatusMeta,
  resolveRetailerStage,
} from "@/components/procurement/po-status";
import { PoStatusPill } from "@/components/procurement/po-status-pill";
import {
  PoActivityTimeline,
  PoTrackingStepper,
  type StatusLogEntry,
  type TrackingStep,
} from "@/components/procurement/po-tracking-stepper";

type CompareQuotationRow = {
  id: string;
  quotation_number: string;
  quote_number: string;
  supplier_id: string;
  supplier_name: string;
  status: string;
  subtotal_paise: number;
  tax_paise: number;
  total_paise: number;
  is_lowest_landed_cost: boolean;
  valid_until?: string | null;
  lead_time_days?: number | null;
};

type PaymentModeOption = "upi" | "neft" | "rtgs" | "imps" | "bank_transfer" | "cash" | "cheque";

const ELECTRONIC_PAYMENT_MODES: ReadonlySet<PaymentModeOption> = new Set([
  "upi",
  "neft",
  "rtgs",
  "imps",
  "bank_transfer",
]);

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

type PurchaseDetailData = {
  purchase: {
    id: string;
    number: string;
    order_reference?: string | null;
    status: string;
    quotation_status?: string;
    supplier_stage?: string;
    lifecycle_stage?: string;
    payment_status: string;
    created_at: string;
    expected_delivery_date?: string | null;
    supplier_delivery_date?: string | null;
    tracking_number?: string | null;
    vehicle_number?: string | null;
    delivery_qr_token?: string | null;
    order_tax_rate?: number;
    order_tax_paise?: number;
    discount_paise?: number;
    shipping_paise?: number;
    total_paise: number;
    paid_paise: number;
    due_paise: number;
    notes?: string | null;
    supplier_id?: string;
    supplier_name?: string | null;
    supplier_phone?: string | null;
    supplier_email?: string | null;
    supplier_gstin?: string | null;
    supplier_address?: string | null;
    store_name?: string | null;
  };
  lines: Array<{
    id: string;
    store_item_id: string;
    name: string;
    sku?: string | null;
    qty: number;
    cost_paise: number;
    discount_paise: number;
    tax_bps: number;
    subtotal_paise: number;
    batch_number?: string | null;
    expires_on?: string | null;
  }>;
  status_logs?: StatusLogEntry[];
};

type WorkspaceSupplemental = {
  order?: {
    store_address?: string | null;
    tracking_number?: string | null;
    vehicle_number?: string | null;
    supplier_delivery_date?: string | null;
    expected_delivery_date?: string | null;
    delivery_qr_token?: string | null;
  };
  quotations?: Array<{
    id: string;
    quote_number: string;
    status: string;
    total_paise: number;
    created_at?: string;
  }>;
  status_logs?: StatusLogEntry[];
};

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);

const RETAILER_STEPS: TrackingStep[] = [
  { key: "requested", label: "Quote Requested", icon: "requested" },
  { key: "quoted", label: "Quoted", icon: "quoted" },
  { key: "ordered", label: "Ordered", icon: "ordered" },
  { key: "dispatched", label: "Dispatched / Delivered", icon: "dispatched" },
  { key: "received", label: "Received (GRN)", icon: "received" },
];

export default function PurchaseDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";

  const [data, setData] = useState<PurchaseDetailData | null>(null);
  const [extra, setExtra] = useState<WorkspaceSupplemental | null>(null);
  const [compareQuotes, setCompareQuotes] = useState<CompareQuotationRow[]>([]);
  const [priceLockedAt, setPriceLockedAt] = useState<string | null>(null);
  const [compareDrawerOpen, setCompareDrawerOpen] = useState(false);
  const [awardingQuoteId, setAwardingQuoteId] = useState<string | null>(null);
  const [tenantName, setTenantName] = useState("Retail Store");
  const [tenantEmail, setTenantEmail] = useState("");
  const [tenantPhone, setTenantPhone] = useState("");
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  // Record Payment modal state
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payAmountRupees, setPayAmountRupees] = useState("");
  const [payMode, setPayMode] = useState<PaymentModeOption>("upi");
  const [payUtr, setPayUtr] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [payUtrError, setPayUtrError] = useState<string | null>(null);
  const [recordingPayment, setRecordingPayment] = useState(false);

  const load = useCallback(
    async (silent = false) => {
      if (!id) return;
      if (!silent) setLoading(true);
      try {
        const [poRes, wsRes, cmpRes, meRes] = await Promise.all([
          fetch(`/api/v1/purchases/${id}`, { credentials: "include", headers: { Accept: "application/json" } }),
          fetch(`/api/v1/supplier-workspace/orders/${id}`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
          fetch(`/api/v1/purchases/${id}/quotations/compare`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
          fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }),
        ]);
        if (poRes.ok) {
          const j = await poRes.json();
          setData(j?.data ?? null);
        }
        if (wsRes && wsRes.ok) {
          const w = await wsRes.json();
          setExtra(w?.data ?? null);
        }
        if (cmpRes && cmpRes.ok) {
          const c = await cmpRes.json();
          setCompareQuotes(Array.isArray(c?.data?.quotations) ? c.data.quotations : []);
          setPriceLockedAt(c?.data?.price_locked_at ?? null);
        }
        if (meRes.ok) {
          const m = await meRes.json();
          if (m?.data?.tenant_name) setTenantName(m.data.tenant_name);
          if (m?.data?.email) setTenantEmail(m.data.email);
          if (m?.data?.phone) setTenantPhone(m.data.phone);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [id],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useRealtimeTopic(
    ["po.updated", "quotation.updated"],
    () => {
      void load(true);
    },
    { debounceMs: 250 },
  );

  async function acceptCompareQuotation(quote: CompareQuotationRow) {
    setAwardingQuoteId(quote.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/supplier-workspace/quotations/${encodeURIComponent(quote.id)}/accept`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({ note: "Awarded via PO quotation comparison" }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`Quotation ${quote.quote_number || quote.quotation_number} accepted & PO updated.`);
        setCompareDrawerOpen(false);
        await load(true);
      } else {
        notify.error(json?.error?.message || json?.message || "Could not accept quotation.");
      }
    } catch {
      notify.error("Network error while accepting quotation.");
    } finally {
      setAwardingQuoteId(null);
    }
  }

  function openPaymentModal(duePaise: number) {
    setPayAmountRupees(((duePaise || 0) / 100).toFixed(2));
    setPayMode("upi");
    setPayUtr("");
    setPayNotes("");
    setPayUtrError(null);
    setPayModalOpen(true);
  }

  async function submitPoPayment(e: FormEvent) {
    e.preventDefault();
    const currentPo = data?.purchase;
    if (!currentPo) return;

    const amountPaise = Math.round((Number(payAmountRupees) || 0) * 100);
    if (amountPaise < 1) {
      notify.error("Enter a valid payment amount greater than ₹0.");
      return;
    }
    if (amountPaise > currentPo.due_paise) {
      notify.error(`Payment exceeds current due amount of ${inr(currentPo.due_paise)}.`);
      return;
    }

    const isElectronic = ELECTRONIC_PAYMENT_MODES.has(payMode);
    if (isElectronic && !payUtr.trim()) {
      const msg = "UTR / Transaction Reference is mandatory for UPI and bank transfer payments.";
      setPayUtrError(msg);
      notify.error(msg);
      return;
    }
    setPayUtrError(null);

    const railPrefix =
      payMode === "neft" || payMode === "rtgs" || payMode === "imps" ? payMode.toUpperCase() : "";
    const combinedNote = [railPrefix, payUtr.trim() ? `UTR: ${payUtr.trim()}` : "", payNotes.trim()]
      .filter(Boolean)
      .join(" · ");

    setRecordingPayment(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const apiPaymentMethod =
        payMode === "neft" || payMode === "rtgs" || payMode === "imps" ? "bank_transfer" : payMode;
      const res = await fetch(`/api/v1/purchases/${encodeURIComponent(currentPo.id)}/payment`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({
          amount_paise: amountPaise,
          payment_method: apiPaymentMethod,
          payment_mode: apiPaymentMethod,
          reference: payUtr.trim() || undefined,
          note: combinedNote || undefined,
        }),
      });

      const json = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`Payment of ${inr(amountPaise)} recorded for ${currentPo.number}.`);
        setPayModalOpen(false);
        await load(true);
      } else {
        notify.error(json?.error?.message || json?.message || "Could not record payment.");
      }
    } catch {
      notify.error("Network error while recording payment.");
    } finally {
      setRecordingPayment(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-5 pb-12 animate-pulse">
        <div className="h-10 w-64 rounded-xl bg-surface-muted dark:bg-slate-800" />
        <div className="h-44 w-full rounded-[20px] bg-surface-muted dark:bg-slate-800" />
        <div className="grid gap-4 md:grid-cols-2">
          <div className="h-40 rounded-[18px] bg-surface-muted dark:bg-slate-800" />
          <div className="h-40 rounded-[18px] bg-surface-muted dark:bg-slate-800" />
        </div>
        <div className="h-64 rounded-[18px] bg-surface-muted dark:bg-slate-800" />
      </div>
    );
  }

  if (!data?.purchase) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-6">
        <Link
          href="/purchases"
          className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" /> Back to All Purchases
        </Link>
        <div className="rounded-[18px] border border-line bg-surface p-10 text-center text-muted">
          Purchase order not found.
        </div>
      </div>
    );
  }

  const po = data.purchase;
  const lines = data.lines ?? [];
  const quotations = extra?.quotations ?? [];
  const statusLogs = (data.status_logs && data.status_logs.length > 0 ? data.status_logs : extra?.status_logs) ?? [];
  const storeAddress = extra?.order?.store_address ?? null;
  const trackingRef = po.tracking_number || extra?.order?.tracking_number || null;
  const vehicleNo = po.vehicle_number || extra?.order?.vehicle_number || null;
  const etaRaw =
    po.supplier_delivery_date ||
    extra?.order?.supplier_delivery_date ||
    po.expected_delivery_date ||
    extra?.order?.expected_delivery_date ||
    null;
  const etaFormatted = etaRaw
    ? new Date(etaRaw + (etaRaw.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : null;

  const statusMeta = getRetailerStatusMeta({
    ...po,
    quotations,
    latest_quotation_number: quotations[0]?.quote_number ?? null,
    supplier_delivery_date: etaRaw,
  });
  const paymentMeta = getPaymentStatusMeta(po.payment_status);
  const stageKey = resolveRetailerStage(po);
  const linesSubtotal = lines.reduce((sum, l) => sum + (l.subtotal_paise || 0), 0);
  const paidPct =
    po.total_paise > 0 ? Math.min(100, Math.round(((po.paid_paise || 0) / po.total_paise) * 100)) : 0;

  // Map 5-stage stepper index (0..5, where 5 = all completed)
  const stepperIndex =
    stageKey === "cancelled"
      ? 0
      : stageKey === "received"
        ? 5
        : Math.max(0, statusMeta.progressCount - 1);

  const trackingHeadline =
    stageKey === "cancelled"
      ? "Order Cancelled"
      : stageKey === "received"
        ? "Order Received & Stock Updated"
        : stageKey === "delivered_grn"
          ? "Shipment Delivered — Ready for GRN"
          : stageKey === "dispatched"
            ? "Shipment In Transit"
            : stageKey === "ordered"
              ? "Order Confirmed with Supplier"
              : stageKey === "quote_received"
                ? "Supplier Quotation Received"
                : "Awaiting Supplier Quotation";

  const canAwardAnyQuote =
    !priceLockedAt &&
    stageKey !== "cancelled" &&
    stageKey !== "received" &&
    stageKey !== "delivered_grn";

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-14">
      {/* Top Breadcrumb + Action Toolbar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[12px] font-medium text-muted">
            <Link href="/purchases" className="hover:text-accent hover:underline">
              All Purchases
            </Link>{" "}
            / <span className="text-ink">{po.number}</span>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="text-[26px] font-bold tracking-tight text-ink">
              Purchase Detail &amp; Tracking
            </h1>
            <span className="inline-flex items-center rounded-full bg-accent-btn px-3 py-1 text-[12.5px] font-bold text-white shadow-2xs">
              {po.number}
            </span>
            <PoStatusPill label={statusMeta.label} tone={statusMeta.tone} />
            <PoStatusPill label={paymentMeta.label} tone={paymentMeta.tone} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <InventoryFeatureGuideButton pageKey="purchase-orders" />
          <Link
            href="/purchases"
            className="inline-flex h-10 items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            <ArrowLeft className="h-4 w-4 text-muted" />
            Back
          </Link>
          {po.due_paise > 0 && stageKey !== "cancelled" ? (
            <button
              type="button"
              onClick={() => openPaymentModal(po.due_paise)}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] bg-emerald-600 px-4 text-[13px] font-semibold text-white shadow-sm transition hover:bg-emerald-700"
            >
              <Wallet className="h-4 w-4" />
              Record Payment ({inr(po.due_paise)})
            </button>
          ) : null}
          {stageKey !== "cancelled" && stageKey !== "quote_requested" && stageKey !== "received" ? (
            <Link
              href={`/purchases/${po.id}/receive`}
              className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-accent-btn px-4 text-[13px] font-semibold text-white shadow-sm transition hover:opacity-95"
            >
              <PackageCheck className="h-4 w-4" />
              Review GRN &amp; Receive
            </Link>
          ) : null}
          {compareQuotes.length > 0 ? (
            <button
              type="button"
              onClick={() => setCompareDrawerOpen(true)}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] border border-accent/30 bg-accent-soft px-3.5 text-[13px] font-semibold text-accent transition hover:opacity-90"
            >
              <Scale className="h-4 w-4" />
              Compare Quotations ({compareQuotes.length})
            </button>
          ) : null}
          <Link
            href={`/suppliers/quotations?po_id=${po.id}`}
            className="inline-flex h-10 items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            <History className="h-4 w-4 text-muted" />
            Quotations
          </Link>
          <button
            type="button"
            onClick={async () => {
              const xsrf = getCsrf();
              const res = await fetch(`/api/v1/purchases/${po.id}/notify`, {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json", Accept: "application/json", ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}) },
                body: JSON.stringify({ channel: "email" }),
              });
              setToast(res.ok ? `Email sent to ${po.supplier_email || po.supplier_name || "supplier"}.` : "Failed to send email notification.");
            }}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] border border-blue-200 bg-blue-50 px-3.5 text-[13px] font-semibold text-blue-700 transition hover:bg-blue-100 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-200"
          >
            <Mail className="h-4 w-4" />
            Email
          </button>
          <button
            type="button"
            onClick={async () => {
              const xsrf = getCsrf();
              const res = await fetch(`/api/v1/purchases/${po.id}/notify`, {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json", Accept: "application/json", ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}) },
                body: JSON.stringify({ channel: "sms" }),
              });
              setToast(res.ok ? `SMS notification sent to ${po.supplier_phone || po.supplier_name || "supplier"}.` : "Failed to send SMS notification.");
            }}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] border border-amber-200 bg-amber-50 px-3.5 text-[13px] font-semibold text-amber-800 transition hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200"
          >
            <MessageSquare className="h-4 w-4" />
            SMS
          </button>
          <a
            href={`/api/v1/purchases/${po.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-[12px] border border-emerald-200 bg-emerald-50 px-3.5 text-[13px] font-semibold text-emerald-800 transition hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200"
          >
            <Download className="h-4 w-4" />
            PDF
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] border border-indigo-200 bg-indigo-50 px-3.5 text-[13px] font-semibold text-indigo-800 transition hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-200"
          >
            <Printer className="h-4 w-4" />
            Print
          </button>
        </div>
      </div>

      {toast ? (
        <div
          role="status"
          className="flex items-center justify-between rounded-[14px] border border-accent/25 bg-accent-soft px-4 py-3 text-[13px] font-medium text-accent-strong dark:border-accent/40 dark:bg-accent-soft/30"
        >
          <span>{toast}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
            className="cursor-pointer rounded-lg p-1 hover:bg-accent/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* Animated Live Order Tracking Stepper */}
      <PoTrackingStepper
        steps={RETAILER_STEPS}
        currentStepIndex={stepperIndex}
        cancelled={stageKey === "cancelled"}
        headline={trackingHeadline}
        subheadline={
          statusMeta.banner ||
          `Created on ${new Date(po.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`
        }
        etaLabel={etaFormatted}
        trackingRef={trackingRef}
        vehicleNo={vehicleNo}
      />

      {/* Info Grid: Supplier, Delivery Destination & Order Metadata */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* Supplier Details */}
        <div className="rounded-[18px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted">Supplier</p>
          <p className="text-[16px] font-bold text-ink">{po.supplier_name || "Supplier"}</p>
          <div className="space-y-1.5 text-[13px] text-muted">
            {po.supplier_phone ? (
              <p className="flex items-center gap-2">
                <Phone className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span>{po.supplier_phone}</span>
              </p>
            ) : null}
            {po.supplier_email ? (
              <p className="flex items-center gap-2">
                <Mail className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="truncate">{po.supplier_email}</span>
              </p>
            ) : null}
            {po.supplier_gstin ? (
              <p className="flex items-center gap-2">
                <Hash className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="font-mono text-[12px]">GSTIN: {po.supplier_gstin}</span>
              </p>
            ) : null}
            {po.supplier_address ? (
              <p className="flex items-start gap-2 pt-0.5">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
                <span>{po.supplier_address}</span>
              </p>
            ) : null}
          </div>
        </div>

        {/* Delivery Destination */}
        <div className="rounded-[18px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted">
            Delivery Location &amp; Address
          </p>
          <p className="flex items-center gap-2 text-[16px] font-bold text-ink">
            <Building2 className="h-4 w-4 shrink-0 text-accent" />
            <span>
              {tenantName} — {po.store_name || "Default Warehouse"}
            </span>
          </p>
          <div className="space-y-1.5 text-[13px] text-muted">
            {storeAddress ? (
              <p className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="text-ink/90">{storeAddress}</span>
              </p>
            ) : null}
            {tenantPhone ? (
              <p className="flex items-center gap-2">
                <Phone className="h-3.5 w-3.5 shrink-0 text-muted" />
                <span>{tenantPhone}</span>
              </p>
            ) : null}
            {tenantEmail ? (
              <p className="flex items-center gap-2">
                <Mail className="h-3.5 w-3.5 shrink-0 text-muted" />
                <span className="truncate">{tenantEmail}</span>
              </p>
            ) : null}
          </div>
        </div>

        {/* Shipment & Reference Metadata */}
        <div className="rounded-[18px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted">
            Order &amp; Shipment Info
          </p>
          <dl className="space-y-2 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-muted">
                <Calendar className="h-3.5 w-3.5" /> Ordered On
              </dt>
              <dd className="font-semibold text-ink">
                {new Date(po.created_at).toLocaleDateString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-muted">
                <Truck className="h-3.5 w-3.5" /> Expected Delivery
              </dt>
              <dd className="font-semibold text-ink">{etaFormatted || "Not scheduled"}</dd>
            </div>
            {po.order_reference ? (
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-muted">
                  <FileText className="h-3.5 w-3.5" /> Order Ref
                </dt>
                <dd className="font-mono text-[12px] font-semibold text-ink">{po.order_reference}</dd>
              </div>
            ) : null}
            {po.delivery_qr_token || extra?.order?.delivery_qr_token ? (
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-muted">
                  <QrCode className="h-3.5 w-3.5 text-emerald-600" /> Delivery QR
                </dt>
                <dd className="font-mono text-[12px] font-semibold text-emerald-700 dark:text-emerald-400">
                  Ready to scan
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      </div>

      {/* Inline Side-by-Side Quotation Comparison Panel whenever 2+ quotes exist */}
      {compareQuotes.length >= 2 ? (
        <div className="overflow-hidden rounded-[18px] border border-accent/25 bg-surface shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-accent-soft/40 px-5 py-3.5">
            <div>
              <h2 className="flex items-center gap-2 text-[15px] font-bold text-ink">
                <Scale className="h-4 w-4 text-accent" />
                Compare Quotations ({compareQuotes.length} Quotes)
              </h2>
              <p className="text-[12px] text-muted">
                Side-by-side landed cost, lead time, and quote validity comparison.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCompareDrawerOpen(true)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-accent/30 bg-surface px-3 text-[12px] font-semibold text-accent hover:bg-accent-soft"
            >
              Open Full Matrix
            </button>
          </div>
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {compareQuotes.map((cq) => {
              const st = (cq.status || "sent").toLowerCase();
              const isAccepted = st === "accepted" || st === "selected";
              const isRejected = st === "rejected";
              const canAward = canAwardAnyQuote && !isAccepted && !isRejected;
              return (
                <div
                  key={cq.id}
                  className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                    cq.is_lowest_landed_cost
                      ? "border-emerald-300 bg-emerald-50/50 dark:border-emerald-800/70 dark:bg-emerald-950/25"
                      : "border-line bg-bg/60"
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[14px] font-bold text-ink">{cq.supplier_name}</p>
                        <Link
                          href={`/suppliers/quotations/${cq.id}`}
                          className="text-[12px] font-semibold text-accent hover:underline"
                        >
                          {cq.quote_number || cq.quotation_number}
                        </Link>
                      </div>
                      <PoStatusPill
                        label={cq.status || "Sent"}
                        tone={isAccepted ? "green" : isRejected ? "red" : "purple"}
                      />
                    </div>

                    {cq.is_lowest_landed_cost ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                        <Award className="h-3 w-3" />
                        Lowest Landed Cost
                      </span>
                    ) : null}

                    <div className="rounded-xl border border-line bg-surface p-3 space-y-1 text-[12px]">
                      <div className="flex justify-between text-muted">
                        <span>Subtotal</span>
                        <span className="num text-ink">{inr(cq.subtotal_paise)}</span>
                      </div>
                      <div className="flex justify-between text-muted">
                        <span>Tax</span>
                        <span className="num text-ink">{inr(cq.tax_paise)}</span>
                      </div>
                      <div className="flex justify-between border-t border-line pt-1.5 text-[14px] font-bold text-ink">
                        <span>Landed Cost</span>
                        <span className="num">{inr(cq.total_paise)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        Lead time:{" "}
                        <strong className="text-ink">
                          {cq.lead_time_days !== null && cq.lead_time_days !== undefined
                            ? `${cq.lead_time_days}d`
                            : "—"}
                        </strong>
                      </span>
                      <span>
                        Valid until:{" "}
                        <strong className="text-ink">
                          {cq.valid_until ? cq.valid_until.slice(0, 10) : "—"}
                        </strong>
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-line/60">
                    {canAward ? (
                      <button
                        type="button"
                        disabled={awardingQuoteId === cq.id}
                        onClick={() => void acceptCompareQuotation(cq)}
                        className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[12.5px] font-semibold text-accent-ink transition hover:bg-accent-hover disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {awardingQuoteId === cq.id ? "Awarding..." : "Accept / Award Quotation"}
                      </button>
                    ) : isAccepted ? (
                      <div className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-ok-soft text-[12px] font-semibold text-ok">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Awarded Quotation
                      </div>
                    ) : (
                      <Link
                        href={`/suppliers/quotations/${cq.id}`}
                        className="flex h-9 w-full items-center justify-center rounded-xl border border-line bg-surface text-[12px] font-semibold text-ink hover:bg-surface-muted"
                      >
                        View Details
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Main Content Split: Line Items + Totals (Left/Top) & Timeline + Quotations (Right/Bottom) */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Line Items Table */}
          <div className="overflow-hidden rounded-[18px] border border-line bg-surface shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <h2 className="text-[15px] font-bold text-ink">
                Ordered Items ({lines.length})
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
                        <p className="font-semibold text-ink">{l.name}</p>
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
                      <td className="num px-4 py-3.5 text-right text-muted">{inr(l.discount_paise)}</td>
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

            {/* Bottom Summary Breakdown */}
            <div className="flex flex-wrap items-end justify-between gap-6 border-t border-line bg-surface-muted/30 p-5">
              <div className="max-w-sm text-[13px] text-muted">
                {po.notes ? (
                  <div className="rounded-[12px] border border-line bg-surface p-3.5">
                    <p className="mb-1 text-[11.5px] font-bold uppercase tracking-wider text-muted">
                      Order Note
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
                  <span className="num font-medium text-danger">
                    - {inr(po.discount_paise || 0)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-muted">
                  <span>Shipping</span>
                  <span className="num font-medium text-ink">{inr(po.shipping_paise || 0)}</span>
                </div>
                <div className="flex items-center justify-between border-t border-line pt-2.5 text-[16px] font-bold text-ink">
                  <span>Grand Total</span>
                  <span className="num">{inr(po.total_paise)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Paid</span>
                  <span className="num font-semibold text-ok">
                    {inr(po.paid_paise)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Due</span>
                  <span className="num font-semibold text-danger">
                    {inr(po.due_paise)}
                  </span>
                </div>
                {/* Visual Payment Progress Bar */}
                {po.total_paise > 0 ? (
                  <div className="pt-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-700"
                        style={{ width: `${paidPct}%` }}
                      />
                    </div>
                    <p className="mt-1 text-right text-[11px] font-medium text-muted">
                      {paidPct}% paid
                    </p>
                  </div>
                ) : null}
                {po.due_paise > 0 && stageKey !== "cancelled" ? (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => openPaymentModal(po.due_paise)}
                      className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-[12.5px] font-semibold text-white transition hover:bg-emerald-700"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      Record Payment
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Right Sidebar: Activity Timeline + Linked Quotations */}
        <div className="space-y-5">
          <PoActivityTimeline logs={statusLogs} />

          {quotations.length > 0 || compareQuotes.length > 0 ? (
            <div className="rounded-[18px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
              <div className="flex items-center justify-between pb-3">
                <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink">
                  <ReceiptText className="h-4 w-4 text-accent" />
                  Linked Quotations
                </h3>
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-semibold text-muted">
                    {Math.max(quotations.length, compareQuotes.length)}
                  </span>
                  {compareQuotes.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setCompareDrawerOpen(true)}
                      className="cursor-pointer rounded-lg border border-accent/30 bg-accent-soft px-2 py-1 text-[11px] font-semibold text-accent hover:opacity-90"
                    >
                      Compare
                    </button>
                  ) : null}
                </div>
              </div>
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
                      className="flex items-center justify-between rounded-[12px] border border-line bg-surface-muted/40 px-3.5 py-2.5 transition hover:border-accent/40 hover:bg-accent-soft/40"
                    >
                      <div>
                        <p className="text-[13.5px] font-bold text-accent">
                          {q.quote_number}
                        </p>
                        <p className="num text-[12px] font-semibold text-ink">{inr(q.total_paise)}</p>
                      </div>
                      <PoStatusPill label={q.status || "Sent"} tone={tone} />
                    </Link>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Compare Quotations Side-by-Side Drawer */}
      {compareDrawerOpen ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setCompareDrawerOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-3xl flex-col border-l border-line bg-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <div>
                <h2 className="flex items-center gap-2 text-[17px] font-bold text-ink">
                  <Scale className="h-4.5 w-4.5 text-accent" />
                  Compare Quotations — {po.number}
                </h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Compare supplier landed costs, lead times, and validity before awarding the PO.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close quotation comparison"
                onClick={() => setCompareDrawerOpen(false)}
                className="inline-flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {compareQuotes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-bg p-10 text-center text-sm text-muted">
                  No linked quotations available to compare for this purchase order.
                </div>
              ) : (
                <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-line bg-surface-muted/70 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                          <th className="px-4 py-3">Supplier / Quote</th>
                          <th className="px-4 py-3 text-right">Subtotal</th>
                          <th className="px-4 py-3 text-right">Tax</th>
                          <th className="px-4 py-3 text-right">Landed Cost</th>
                          <th className="px-4 py-3">Lead Time</th>
                          <th className="px-4 py-3">Validity</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Award</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {compareQuotes.map((cq) => {
                          const st = (cq.status || "sent").toLowerCase();
                          const isAccepted = st === "accepted" || st === "selected";
                          const isRejected = st === "rejected";
                          const canAward = canAwardAnyQuote && !isAccepted && !isRejected;
                          return (
                            <tr
                              key={cq.id}
                              className={
                                cq.is_lowest_landed_cost
                                  ? "bg-emerald-50/50 dark:bg-emerald-950/20"
                                  : "hover:bg-surface-muted/35"
                              }
                            >
                              <td className="px-4 py-3.5">
                                <p className="font-semibold text-ink">{cq.supplier_name}</p>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <Link
                                    href={`/suppliers/quotations/${cq.id}`}
                                    className="text-[11.5px] font-semibold text-accent hover:underline"
                                  >
                                    {cq.quote_number || cq.quotation_number}
                                  </Link>
                                  {cq.is_lowest_landed_cost ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                      <Award className="h-2.5 w-2.5" />
                                      Lowest Landed Cost
                                    </span>
                                  ) : null}
                                </div>
                              </td>
                              <td className="num px-4 py-3.5 text-right text-muted">
                                {inr(cq.subtotal_paise)}
                              </td>
                              <td className="num px-4 py-3.5 text-right text-muted">
                                {inr(cq.tax_paise)}
                              </td>
                              <td className="num px-4 py-3.5 text-right font-bold text-ink">
                                {inr(cq.total_paise)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-ink">
                                {cq.lead_time_days !== null && cq.lead_time_days !== undefined
                                  ? `${cq.lead_time_days} days`
                                  : "—"}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-muted">
                                {cq.valid_until ? cq.valid_until.slice(0, 10) : "—"}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5">
                                <PoStatusPill
                                  label={cq.status || "Sent"}
                                  tone={isAccepted ? "green" : isRejected ? "red" : "purple"}
                                />
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5 text-right">
                                {canAward ? (
                                  <button
                                    type="button"
                                    disabled={awardingQuoteId === cq.id}
                                    onClick={() => void acceptCompareQuotation(cq)}
                                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-accent px-3 text-[12px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    {awardingQuoteId === cq.id ? "Awarding..." : "Accept / Award"}
                                  </button>
                                ) : isAccepted ? (
                                  <span className="text-[12px] font-semibold text-ok">Awarded</span>
                                ) : (
                                  <span className="text-[12px] text-muted">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Record Payment Modal */}
      {payModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={() => setPayModalOpen(false)}
        >
          <form
            onSubmit={submitPoPayment}
            onClick={(e) => e.stopPropagation()}
            noValidate
            className="w-full max-w-md space-y-4 rounded-[18px] border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-line pb-3.5">
              <div>
                <h2 className="text-[16px] font-bold text-ink">Record Supplier Payment</h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  {po.number} · {po.supplier_name || "Supplier"} · Due:{" "}
                  <strong className="text-danger">{inr(po.due_paise)}</strong>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close payment modal"
                onClick={() => setPayModalOpen(false)}
                className="cursor-pointer rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="block text-[12.5px] font-semibold text-ink">
              Amount (₹) <span className="text-danger">*</span>
              <input
                type="number"
                required
                min="0.01"
                max={(po.due_paise / 100).toFixed(2)}
                step="0.01"
                value={payAmountRupees}
                onChange={(e) => setPayAmountRupees(e.target.value)}
                className="num mt-1.5 h-10 w-full rounded-[12px] border border-line bg-bg px-3 text-[14px] font-semibold text-ink outline-none focus:border-accent"
              />
            </label>

            <label className="block text-[12.5px] font-semibold text-ink">
              Payment Mode <span className="text-danger">*</span>
              <select
                value={payMode}
                onChange={(e) => {
                  const next = e.target.value as PaymentModeOption;
                  setPayMode(next);
                  if (!ELECTRONIC_PAYMENT_MODES.has(next)) setPayUtrError(null);
                }}
                className="mt-1.5 h-10 w-full rounded-[12px] border border-line bg-bg px-3 text-[13.5px] text-ink outline-none focus:border-accent"
              >
                <option value="upi">UPI</option>
                <option value="neft">NEFT</option>
                <option value="rtgs">RTGS</option>
                <option value="imps">IMPS</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="cash">Cash</option>
                <option value="cheque">Cheque</option>
              </select>
            </label>

            <label className="block text-[12.5px] font-semibold text-ink">
              UTR / Reference{" "}
              {ELECTRONIC_PAYMENT_MODES.has(payMode) ? (
                <span className="text-danger">* (Required)</span>
              ) : (
                <span className="font-normal text-muted">(Optional)</span>
              )}
              <input
                value={payUtr}
                required={ELECTRONIC_PAYMENT_MODES.has(payMode)}
                aria-invalid={Boolean(payUtrError)}
                onChange={(e) => {
                  setPayUtr(e.target.value);
                  if (e.target.value.trim()) setPayUtrError(null);
                }}
                placeholder={
                  ELECTRONIC_PAYMENT_MODES.has(payMode)
                    ? "Enter UTR / UPI / Bank reference number"
                    : "Cheque # or receipt ref"
                }
                className={`mt-1.5 h-10 w-full rounded-[12px] border bg-bg px-3 font-mono text-[13px] text-ink outline-none focus:border-accent ${
                  payUtrError ? "border-danger" : "border-line"
                }`}
              />
              {payUtrError ? (
                <span className="mt-1 block text-[11.5px] font-medium text-danger">{payUtrError}</span>
              ) : null}
            </label>

            <label className="block text-[12.5px] font-semibold text-ink">
              Notes (Optional)
              <textarea
                rows={2}
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Settlement remarks or invoice reference..."
                className="mt-1.5 w-full rounded-[12px] border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-accent"
              />
            </label>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setPayModalOpen(false)}
                className="h-10 cursor-pointer rounded-[12px] border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={recordingPayment}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] bg-emerald-600 px-5 text-[13px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Wallet className="h-4 w-4" />
                {recordingPayment ? "Recording..." : "Confirm Payment"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
