"use client";

import {
  Button,
  ErrorStateBanner,
  StatusBadge,
  formatCurrency,
  notify,
  usePlatformLocalization,
  type CurrencyConfig,
} from "@selfx/ui";
import {
  ArrowRight,
  Ban,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Download,
  FileText,
  Landmark,
  Layers,
  Link2,
  Mail,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Store,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, extractApiError, warmCsrf } from "../../../lib/api";

type InvoiceDetail = {
  id: string;
  tenant_id: string;
  subscription_id?: string | null;
  payment_link_id?: string | null;
  number: string;
  status: string;
  title?: string | null;
  currency?: string | null;
  specimen?: boolean;
  subtotal_paise: number;
  cgst_paise?: number;
  sgst_paise?: number;
  igst_paise?: number;
  tax_paise?: number;
  credit_applied_paise?: number;
  total_paise: number;
  refunded_paise?: number;
  payment_gateway?: string | null;
  gateway?: string | null;
  payment_reference?: string | null;
  gateway_payment_id?: string | null;
  utr?: string | null;
  notes?: string | null;
  issued_at?: string | null;
  due_at?: string | null;
  paid_at?: string | null;
  voided_at?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

type TenantContext = {
  id: string;
  name: string;
  legal_name?: string | null;
  slug: string;
  email?: string | null;
  phone_e164?: string | null;
  kind?: string | null;
  status?: string | null;
  gstin?: string | null;
};

type SubscriptionContext = {
  id: string;
  status: string;
  cycle?: string | null;
  amount_paise?: number | null;
  trial_ends_at?: string | null;
  current_period_start?: string | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean;
};

type PlanContext = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  limits?: { key: string; name: string; value: number }[];
  features?: { key: string; name: string; value: number; enabled: boolean }[];
};

type PaymentLinkContext = {
  id: string;
  code: string;
  title: string;
  description?: string | null;
  recipient_email?: string | null;
  paid_at?: string | null;
  status: string;
  amount_paise: number;
  currency?: string | null;
  public_url?: string | null;
};

type UtrHistoryRow = {
  id: string;
  utr: string;
  amount_paise: number;
  status?: string | null;
  review_note?: string | null;
  reviewed_at?: string | null;
  created_at?: string | null;
};

type InvoiceDetailPayload = {
  invoice?: InvoiceDetail;
  currency_meta?: CurrencyConfig;
  tenant?: TenantContext | null;
  subscription?: SubscriptionContext | null;
  plan?: PlanContext | null;
  payment_link?: PaymentLinkContext | null;
  utrs?: UtrHistoryRow[];
};

const GATEWAY_LABELS: Record<string, string> = {
  razorpay: "Razorpay",
  stripe: "Stripe",
  phonepe: "PhonePe",
  paytm: "Paytm",
  payu: "PayU",
  paypal: "PayPal",
  bank_transfer: "Bank Transfer / UTR",
  manual_bank: "Manual Bank",
  manual: "Manual",
};

function humanGateway(gw?: string | null): string {
  if (!gw) return "Not recorded";
  const key = gw.trim().toLowerCase();
  return GATEWAY_LABELS[key] ?? gw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function humanCycle(sub?: SubscriptionContext | null, isLink?: boolean): string {
  if (isLink) return "One-time Link";
  const c = (sub?.cycle ?? "").toLowerCase();
  if (c === "annual" || c === "yearly") return "Yearly";
  if (c === "quarterly") return "Quarterly";
  if (c === "monthly") return "Monthly";
  return c ? c.charAt(0).toUpperCase() + c.slice(1) : "One-time";
}

function fmtDate(val?: string | null): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function fmtDateTime(val?: string | null): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function DetailStatusPill({ status }: { status?: string | null }) {
  const s = (status ?? "").toLowerCase();
  if (s === "paid") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[12px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
        <span className="size-1.5 rounded-full bg-emerald-500" />
        Paid
      </span>
    );
  }
  if (s === "open" || s === "pending") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[12px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
        <span className="size-1.5 rounded-full bg-amber-500" />
        {s === "open" ? "Open" : "Pending"}
      </span>
    );
  }
  if (s === "refunded") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-[12px] font-semibold text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200">
        <span className="size-1.5 rounded-full bg-sky-500" />
        Refunded
      </span>
    );
  }
  if (s === "past_due" || s === "void" || s === "voided" || s === "failed" || s === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-[12px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
        <span className="size-1.5 rounded-full bg-rose-500" />
        {s === "past_due"
          ? "Past Due"
          : s === "failed"
            ? "Failed"
            : s === "cancelled"
              ? "Cancelled"
              : "Void"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-muted px-3 py-1 text-[12px] font-semibold capitalize text-muted">
      <span className="size-1.5 rounded-full bg-slate-400" />
      {s || "Unknown"}
    </span>
  );
}

export default function TransactionDetailPage() {
  const params = useParams();
  const id = String(params?.id ?? "");
  const { default_currency: defaultCurrency, currencies } = usePlatformLocalization();

  const [detail, setDetail] = useState<InvoiceDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  // Mark Paid modal
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [markPaidGateway, setMarkPaidGateway] = useState("bank_transfer");
  const [markPaidRef, setMarkPaidRef] = useState("");

  // Void modal
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");

  // Refund modal
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundMethod, setRefundMethod] = useState<"gateway" | "manual_offline">("manual_offline");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundUtr, setRefundUtr] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [creditAccount, setCreditAccount] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data?: InvoiceDetailPayload }>(`/api/v1/platform/invoices/${id}`);
      setDetail(res?.data ?? null);
    } catch (err) {
      setError(extractApiError(err, "Failed to load payment details."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const invoice = detail?.invoice ?? null;
  const tenant = detail?.tenant ?? null;
  const subscription = detail?.subscription ?? null;
  const plan = detail?.plan ?? null;
  const paymentLink = detail?.payment_link ?? null;
  const utrs = detail?.utrs ?? [];

  const currency: CurrencyConfig = (() => {
    if (detail?.currency_meta) return detail.currency_meta;
    const code = invoice?.currency?.toUpperCase();
    if (code) {
      return currencies.find((c) => c.code.toUpperCase() === code) ?? { ...defaultCurrency, code };
    }
    return defaultCurrency;
  })();

  const statusLower = (invoice?.status ?? "").toLowerCase();
  const canSettle = statusLower === "open" || statusLower === "past_due" || statusLower === "pending";
  const remainingRefundablePaise = invoice
    ? Math.max(0, Number(invoice.total_paise ?? 0) - Number(invoice.refunded_paise ?? 0))
    : 0;
  const canRefund = statusLower === "paid" && remainingRefundablePaise > 0;
  const paymentRef =
    invoice?.gateway_payment_id || invoice?.payment_reference || invoice?.utr || null;

  async function copyRef() {
    if (!paymentRef) return;
    try {
      await navigator.clipboard.writeText(paymentRef);
      setCopied(true);
      notify.success("Payment reference copied to clipboard.");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      notify.error("Could not copy payment reference.");
    }
  }

  function openRefundModal() {
    if (!invoice) return;
    const gw = (invoice.gateway || invoice.payment_gateway || "").toLowerCase();
    const supportsOnlineRefund = gw === "razorpay" || gw === "stripe";
    setRefundMethod(supportsOnlineRefund ? "gateway" : "manual_offline");
    setRefundAmount((remainingRefundablePaise / 100).toFixed(2));
    setRefundUtr("");
    setRefundReason("");
    setCreditAccount(false);
    setRefundOpen(true);
  }

  async function submitMarkPaid(e: FormEvent) {
    e.preventDefault();
    if (!invoice) return;
    setBusy(true);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/invoices/${invoice.id}/mark-paid`, {
        method: "POST",
        body: JSON.stringify({
          gateway: markPaidGateway || "manual",
          reference: markPaidRef.trim() || undefined,
        }),
      });
      notify.success(`Invoice ${invoice.number} marked as paid.`);
      setMarkPaidOpen(false);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to mark invoice as paid.").message);
    } finally {
      setBusy(false);
    }
  }

  async function submitVoid(e: FormEvent) {
    e.preventDefault();
    if (!invoice) return;
    setBusy(true);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/invoices/${invoice.id}/void`, {
        method: "POST",
        body: JSON.stringify({
          reason: voidReason.trim() || "Voided by Super Admin",
        }),
      });
      notify.success(`Invoice ${invoice.number} voided.`);
      setVoidOpen(false);
      setVoidReason("");
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to void invoice.").message);
    } finally {
      setBusy(false);
    }
  }

  async function submitRefund(e: FormEvent) {
    e.preventDefault();
    if (!invoice) return;
    const parsedMinor = Math.round(Number(refundAmount) * 100);
    if (!Number.isFinite(parsedMinor) || parsedMinor <= 0 || parsedMinor > remainingRefundablePaise) {
      notify.error(
        `Enter a refund amount between ${currency.symbol}0.01 and ${formatCurrency(remainingRefundablePaise, currency)}.`,
      );
      return;
    }
    if (refundMethod === "manual_offline" && !refundUtr.trim()) {
      notify.error("Enter the Bank UTR or payout reference for manual offline refunds.");
      return;
    }

    setBusy(true);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/invoices/${invoice.id}/refund`, {
        method: "POST",
        headers: { "Idempotency-Key": `refund-${invoice.id}-${Date.now()}` },
        body: JSON.stringify({
          refund_method: refundMethod,
          amount_paise: parsedMinor,
          bank_utr: refundMethod === "manual_offline" ? refundUtr.trim() : undefined,
          reason: refundReason.trim() || undefined,
          credit_account: subscription ? creditAccount : false,
        }),
      });
      notify.success(`Refund recorded for ${invoice.number}.`);
      setRefundOpen(false);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to process refund.").message);
    } finally {
      setBusy(false);
    }
  }

  const storeHref = tenant
    ? tenant.kind === "organization"
      ? `/organizations/${tenant.id}`
      : `/tenants/${tenant.id}`
    : null;

  const initials = (tenant?.name || "ST")
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();

  const cgst = Number(invoice?.cgst_paise ?? 0);
  const sgst = Number(invoice?.sgst_paise ?? 0);
  const igst = Number(invoice?.igst_paise ?? 0);
  const totalTax = Number(invoice?.tax_paise ?? cgst + sgst + igst);
  const creditApplied = Number(invoice?.credit_applied_paise ?? 0);
  const refundedPaise = Number(invoice?.refunded_paise ?? 0);

  return (
    <div className="space-y-5 pb-12">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] text-muted">
        <Link href="/transactions" className="font-medium transition hover:text-ink">
          Transactions
        </Link>
        <ChevronRight className="size-3.5 text-faint" />
        <span className="font-mono font-semibold text-ink">{invoice?.number ?? id}</span>
      </nav>

      {error ? (
        <ErrorStateBanner
          title="Could not load payment"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {loading && !invoice ? (
        <div className="rounded-2xl border border-line bg-surface p-14 text-center text-[13.5px] text-muted">
          Loading payment details...
        </div>
      ) : invoice ? (
        <>
          {/* Header Row */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
                  Payment <span className="font-mono">{invoice.number}</span>
                </h1>
                <DetailStatusPill status={invoice.status} />
              </div>
              <p className="text-[13px] text-muted">
                Created {fmtDateTime(invoice.created_at || invoice.issued_at)}
                {invoice.title ? ` · ${invoice.title}` : ""}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`/api/v1/platform/invoices/${invoice.id}/pdf`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
              >
                <Download className="size-3.5" />
                Download PDF
              </a>

              {canSettle ? (
                <>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setMarkPaidGateway(invoice.gateway || invoice.payment_gateway || "bank_transfer");
                      setMarkPaidRef(invoice.utr || invoice.payment_reference || "");
                      setMarkPaidOpen(true);
                    }}
                  >
                    <CheckCircle2 className="size-3.5" />
                    Mark Paid
                  </Button>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                      setVoidReason("");
                      setVoidOpen(true);
                    }}
                  >
                    <Ban className="size-3.5" />
                    Void
                  </Button>
                </>
              ) : null}

              {canRefund ? (
                <Button variant="danger" disabled={busy} onClick={openRefundModal}>
                  <RotateCcw className="size-3.5" />
                  Refund
                </Button>
              ) : null}

              <Button variant="secondary" onClick={() => void load()} disabled={loading}>
                <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </div>
          </div>

          {/* 2-Column Layout */}
          <div className="grid gap-6 items-start lg:grid-cols-[minmax(0,1fr)_340px]">
            {/* Left — Payment Information Card */}
            <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-6">
              <div className="flex items-center gap-2.5 border-b border-line pb-4">
                <div className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent-strong">
                  <Receipt className="size-4" />
                </div>
                <div>
                  <h2 className="text-[15.5px] font-semibold text-ink">Payment Information</h2>
                  <p className="text-[12.5px] text-muted">
                    Settlement ledger, tax breakdown, and gateway audit metadata
                  </p>
                </div>
              </div>

              {/* Tinted Amount Hero Box */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-accent/20 bg-accent-soft/60 p-5">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-strong">
                    AMOUNT
                  </p>
                  <p className="num mt-1 text-[28px] sm:text-[32px] font-semibold leading-none tracking-tight text-ink">
                    {formatCurrency(invoice.total_paise, currency)}
                  </p>
                </div>
                <div className="text-left sm:text-right">
                  <p className="font-mono text-[14px] font-semibold text-accent">
                    {invoice.number}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 sm:justify-end">
                    <span className="inline-flex items-center rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11.5px] font-medium text-ink">
                      {paymentLink
                        ? "Payment Link"
                        : humanCycle(subscription, Boolean(invoice.payment_link_id))}
                    </span>
                    {invoice.specimen ? (
                      <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
                        Specimen
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Tax & Credit Breakdown Strip */}
              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-line bg-bg/70 p-4 sm:grid-cols-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Subtotal
                  </p>
                  <p className="num mt-1 text-[14px] font-semibold text-ink">
                    {formatCurrency(invoice.subtotal_paise, currency)}
                  </p>
                </div>

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    {igst > 0 ? "IGST Tax" : cgst > 0 || sgst > 0 ? "CGST + SGST" : "GST Tax"}
                  </p>
                  <p className="num mt-1 text-[14px] font-semibold text-ink">
                    {formatCurrency(totalTax, currency)}
                  </p>
                  {cgst > 0 && sgst > 0 ? (
                    <p className="num text-[11px] text-muted">
                      {formatCurrency(cgst, currency)} + {formatCurrency(sgst, currency)}
                    </p>
                  ) : null}
                </div>

                {creditApplied > 0 ? (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Credit Applied
                    </p>
                    <p className="num mt-1 text-[14px] font-semibold text-emerald-700 dark:text-emerald-300">
                      -{formatCurrency(creditApplied, currency)}
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Currency
                    </p>
                    <p className="mt-1 font-mono text-[14px] font-semibold text-ink">
                      {currency.code}
                    </p>
                  </div>
                )}

                {refundedPaise > 0 ? (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Refunded
                    </p>
                    <p className="num mt-1 text-[14px] font-semibold text-sky-700 dark:text-sky-300">
                      {formatCurrency(refundedPaise, currency)}
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Net Total
                    </p>
                    <p className="num mt-1 text-[14px] font-semibold text-ink">
                      {formatCurrency(invoice.total_paise, currency)}
                    </p>
                  </div>
                )}
              </div>

              {/* 2-Col Metadata Row: Gateway & Billing Cycle */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-surface p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Gateway
                  </p>
                  <div className="mt-2 flex items-center gap-2.5">
                    <span className="grid size-8 place-items-center rounded-lg bg-surface-muted text-ink">
                      <CreditCard className="size-4" />
                    </span>
                    <span className="text-[14px] font-semibold text-ink">
                      {humanGateway(invoice.gateway || invoice.payment_gateway)}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-line bg-surface p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Billing Cycle
                  </p>
                  <div className="mt-2 flex items-center gap-2.5">
                    <span className="grid size-8 place-items-center rounded-lg bg-surface-muted text-ink">
                      <Calendar className="size-4" />
                    </span>
                    <span className="text-[14px] font-semibold text-ink">
                      {humanCycle(subscription, Boolean(invoice.payment_link_id))}
                    </span>
                  </div>
                </div>
              </div>

              {/* Gateway Payment ID / UTR */}
              <div className="space-y-2">
                <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                  Gateway Payment ID / UTR
                </p>
                {paymentRef ? (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg px-3.5 py-2.5">
                    <code className="truncate font-mono text-[13px] font-medium text-ink">
                      {paymentRef}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyRef()}
                      className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink transition hover:bg-surface-muted"
                    >
                      {copied ? (
                        <>
                          <Check className="size-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-line bg-bg/50 px-3.5 py-2.5 text-[13px] text-muted">
                    No gateway reference or UTR recorded yet.
                  </p>
                )}
              </div>

              {/* Timestamps */}
              <div className="grid gap-4 border-t border-line pt-5 sm:grid-cols-3">
                <div>
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <Clock className="size-3.5" />
                    Created
                  </p>
                  <p className="num mt-1 text-[13px] font-medium text-ink">
                    {fmtDateTime(invoice.created_at || invoice.issued_at)}
                  </p>
                </div>
                <div>
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <Clock className="size-3.5" />
                    Updated
                  </p>
                  <p className="num mt-1 text-[13px] font-medium text-ink">
                    {fmtDateTime(invoice.updated_at)}
                  </p>
                </div>
                <div>
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <CheckCircle2 className="size-3.5 text-emerald-600" />
                    {invoice.voided_at ? "Voided At" : "Paid At"}
                  </p>
                  <p className="num mt-1 text-[13px] font-medium text-ink">
                    {invoice.voided_at
                      ? fmtDateTime(invoice.voided_at)
                      : fmtDateTime(invoice.paid_at)}
                  </p>
                </div>
              </div>

              {/* Notes */}
              {invoice.notes ? (
                <div className="border-t border-line pt-5 space-y-2">
                  <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                    Notes
                  </p>
                  <div className="rounded-xl border border-line bg-bg/70 p-3.5 text-[13px] leading-relaxed text-ink whitespace-pre-wrap">
                    {invoice.notes}
                  </div>
                </div>
              ) : null}

              {/* Linked UTR History */}
              {utrs.length > 0 ? (
                <div className="border-t border-line pt-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <Landmark className="size-4 text-accent" />
                    <h3 className="text-[13.5px] font-semibold text-ink">
                      Bank Transfer / UTR History
                    </h3>
                  </div>
                  <div className="divide-y divide-line rounded-xl border border-line">
                    {utrs.map((u) => (
                      <div
                        key={u.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[12.5px]"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-ink">{u.utr}</span>
                            <StatusBadge status={u.status || "pending"} />
                          </div>
                          {u.review_note ? (
                            <p className="text-[12px] text-muted">{u.review_note}</p>
                          ) : null}
                        </div>
                        <div className="text-right">
                          <p className="num font-semibold text-ink">
                            {formatCurrency(u.amount_paise, currency)}
                          </p>
                          <p className="num text-[11px] text-muted">
                            {fmtDateTime(u.reviewed_at || u.created_at)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>

            {/* Right — Context Sidebar Cards */}
            <aside className="space-y-4">
              {/* Store Card */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-[14px] font-semibold text-ink">
                    {tenant?.kind === "organization" ? "Organization" : "Store"}
                  </h2>
                  {tenant?.status ? <StatusBadge status={tenant.status} /> : null}
                </div>

                {tenant ? (
                  <>
                    <div className="flex items-center gap-3">
                      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-[14px] font-semibold text-accent-ink shadow-xs">
                        {initials}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[14.5px] font-semibold text-ink">
                          {tenant.name}
                        </p>
                        <p className="truncate font-mono text-[11.5px] text-muted">{tenant.slug}</p>
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-line pt-3 text-[12.5px]">
                      {tenant.email ? (
                        <div className="flex items-center gap-2 text-muted">
                          <Mail className="size-3.5 shrink-0 text-faint" />
                          <span className="truncate">{tenant.email}</span>
                        </div>
                      ) : null}
                      {tenant.gstin ? (
                        <div className="flex items-center gap-2 text-muted">
                          <FileText className="size-3.5 shrink-0 text-faint" />
                          <span className="font-mono text-[12px]">GSTIN: {tenant.gstin}</span>
                        </div>
                      ) : null}
                    </div>

                    {storeHref ? (
                      <Link
                        href={storeHref}
                        className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-bg text-[13px] font-semibold text-ink transition hover:border-accent/40 hover:bg-surface-muted"
                      >
                        {tenant.kind === "organization" ? (
                          <Building2 className="size-3.5 text-accent" />
                        ) : (
                          <Store className="size-3.5 text-accent" />
                        )}
                        <span>
                          View {tenant.kind === "organization" ? "Organization" : "Store"}
                        </span>
                        <ArrowRight className="size-3.5" />
                      </Link>
                    ) : null}
                  </>
                ) : (
                  <p className="text-[12.5px] text-muted">Store account details unavailable.</p>
                )}
              </section>

              {/* Subscription Card (when subscription exists) */}
              {subscription ? (
                <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[14px] font-semibold text-ink">Subscription</h2>
                    <StatusBadge
                      status={subscription.status === "trialing" ? "trial" : subscription.status}
                    />
                  </div>

                  <dl className="space-y-2 text-[12.5px]">
                    {plan ? (
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-muted">Plan</dt>
                        <dd className="font-semibold text-ink">{plan.name}</dd>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted">Billing Cycle</dt>
                      <dd className="font-medium capitalize text-ink">
                        {humanCycle(subscription, false)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted">Renewal / Ends</dt>
                      <dd className="num font-medium text-ink">
                        {fmtDate(subscription.current_period_end)}
                      </dd>
                    </div>
                  </dl>

                  <Link
                    href={`/subscriptions/${subscription.id}`}
                    className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-bg text-[13px] font-semibold text-ink transition hover:border-accent/40 hover:bg-surface-muted"
                  >
                    <span>View Subscription</span>
                    <ArrowRight className="size-3.5" />
                  </Link>
                </section>
              ) : null}

              {/* Payment Link Card (when payment_link exists) */}
              {paymentLink ? (
                <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Link2 className="size-4 text-accent" />
                      <h2 className="text-[14px] font-semibold text-ink">Payment Link</h2>
                    </div>
                    <span className="font-mono text-[11.5px] font-semibold text-accent">
                      {paymentLink.code}
                    </span>
                  </div>

                  <div className="space-y-1.5 text-[12.5px]">
                    <p className="font-semibold text-ink">{paymentLink.title}</p>
                    {paymentLink.description ? (
                      <p className="text-muted leading-relaxed">{paymentLink.description}</p>
                    ) : null}
                    {paymentLink.recipient_email ? (
                      <p className="flex items-center gap-1.5 pt-1 text-[12px] text-muted">
                        <Mail className="size-3.5 shrink-0 text-faint" />
                        <span className="truncate">{paymentLink.recipient_email}</span>
                      </p>
                    ) : null}
                  </div>

                  <Link
                    href="/payment-links"
                    className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-bg text-[13px] font-semibold text-ink transition hover:border-accent/40 hover:bg-surface-muted"
                  >
                    <span>View Payment Links</span>
                    <ArrowRight className="size-3.5" />
                  </Link>
                </section>
              ) : null}

              {/* Plan Card (when plan exists) */}
              {plan ? (
                <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Layers className="size-4 text-accent" />
                      <h2 className="text-[14px] font-semibold text-ink">{plan.name}</h2>
                    </div>
                    <span className="rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[11px] font-medium text-muted">
                      {plan.code}
                    </span>
                  </div>

                  {plan.description ? (
                    <p className="text-[12.5px] text-muted leading-relaxed">{plan.description}</p>
                  ) : null}

                  {(plan.limits ?? []).length > 0 ? (
                    <div className="space-y-1.5 border-t border-line pt-3">
                      {(plan.limits ?? []).slice(0, 4).map((lim) => (
                        <div
                          key={lim.key}
                          className="flex items-center justify-between text-[12px]"
                        >
                          <span className="text-muted">{lim.name}</span>
                          <span className="num font-semibold text-ink">
                            {lim.value < 0 ? "Unlimited" : lim.value.toLocaleString("en-IN")}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {(plan.features ?? []).filter((f) => f.enabled).length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
                      {(plan.features ?? [])
                        .filter((f) => f.enabled)
                        .slice(0, 6)
                        .map((feat) => (
                          <span
                            key={feat.key}
                            className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-medium text-ink"
                          >
                            <ShieldCheck className="size-3 text-emerald-600" />
                            {feat.name}
                          </span>
                        ))}
                    </div>
                  ) : null}
                </section>
              ) : null}
            </aside>
          </div>
        </>
      ) : null}

      {/* Mark Paid Modal */}
      {markPaidOpen && invoice ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setMarkPaidOpen(false)}
        >
          <form
            onSubmit={(e) => void submitMarkPaid(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-3xl border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-ink">Mark Invoice as Paid</h3>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  {invoice.number} · {formatCurrency(invoice.total_paise, currency)}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setMarkPaidOpen(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-xl text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Payment Method
                </label>
                <select
                  value={markPaidGateway}
                  onChange={(e) => setMarkPaidGateway(e.target.value)}
                  className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                >
                  <option value="bank_transfer">Bank Transfer / NEFT / UPI</option>
                  <option value="manual">Manual / Offline</option>
                  <option value="razorpay">Razorpay</option>
                  <option value="stripe">Stripe</option>
                  <option value="phonepe">PhonePe</option>
                  <option value="paytm">Paytm</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  UTR / Payment Reference
                </label>
                <input
                  type="text"
                  value={markPaidRef}
                  onChange={(e) => setMarkPaidRef(e.target.value)}
                  placeholder="Optional payment reference"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setMarkPaidOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                <CheckCircle2 className="size-4" />
                {busy ? "Saving..." : "Confirm Paid"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Void Modal */}
      {voidOpen && invoice ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setVoidOpen(false)}
        >
          <form
            onSubmit={(e) => void submitVoid(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-3xl border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-ink">Void Invoice</h3>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Voiding {invoice.number} marks it uncollectible and cannot be undone.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setVoidOpen(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-xl text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            <div>
              <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">Reason</label>
              <textarea
                rows={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Reason for voiding this invoice..."
                className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setVoidOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={busy}>
                {busy ? "Voiding..." : "Void Invoice"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Refund Modal */}
      {refundOpen && invoice ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setRefundOpen(false)}
        >
          <form
            onSubmit={(e) => void submitRefund(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-3xl border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-ink">Issue Payment Refund</h3>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  {invoice.number} · Remaining refundable:{" "}
                  <strong className="text-ink">
                    {formatCurrency(remainingRefundablePaise, currency)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setRefundOpen(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-xl text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Refund Method Toggle */}
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-bg p-1">
              <button
                type="button"
                onClick={() => setRefundMethod("gateway")}
                className={`h-9 cursor-pointer rounded-lg text-[12.5px] font-semibold transition ${
                  refundMethod === "gateway"
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                Gateway Refund
              </button>
              <button
                type="button"
                onClick={() => setRefundMethod("manual_offline")}
                className={`h-9 cursor-pointer rounded-lg text-[12.5px] font-semibold transition ${
                  refundMethod === "manual_offline"
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                Manual / Bank UTR
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Refund Amount ({currency.code}) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[13.5px] font-semibold text-muted">
                    {currency.symbol}
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    max={(remainingRefundablePaise / 100).toFixed(2)}
                    required
                    value={refundAmount}
                    onChange={(e) => setRefundAmount(e.target.value)}
                    className="num h-10 w-full rounded-xl border border-line bg-bg pr-3 pl-9 text-[13.5px] font-medium text-ink outline-none focus:border-accent focus:bg-surface"
                  />
                </div>
              </div>

              {refundMethod === "manual_offline" ? (
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Bank UTR / Payout Reference <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={refundUtr}
                    onChange={(e) => setRefundUtr(e.target.value)}
                    placeholder="e.g. NEFT240519001234"
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
                  />
                </div>
              ) : (
                <p className="rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-[12px] text-sky-900 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-200">
                  Initiates an automatic refund through{" "}
                  <strong>{humanGateway(invoice.gateway || invoice.payment_gateway)}</strong> using
                  the original transaction reference.
                </p>
              )}

              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">Reason</label>
                <textarea
                  rows={2}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Optional reason for the audit log..."
                  className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
                />
              </div>

              {subscription ? (
                <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5 text-[12.5px] text-ink">
                  <input
                    type="checkbox"
                    checked={creditAccount}
                    onChange={(e) => setCreditAccount(e.target.checked)}
                  />
                  <span>Also apply refunded amount as subscription credit balance</span>
                </label>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setRefundOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={busy}>
                <RotateCcw className="size-3.5" />
                {busy ? "Processing..." : "Confirm Refund"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
