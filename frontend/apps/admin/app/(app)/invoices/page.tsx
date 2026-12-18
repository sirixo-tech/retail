"use client";

import {
  Button,
  DatePicker,
  ErrorStateBanner,
  HeaderKpiChips,
  PaginationBar,
  formatCurrency,
  notify,
  usePlatformLocalization,
  type CurrencyConfig,
} from "@selfx/ui";
import {
  CheckCircle2,
  Download,
  Eye,
  FileDown,
  FileText,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

type InvoiceRow = {
  id: string;
  number: string;
  tenant_id?: string | null;
  tenant_name?: string | null;
  tenant_slug?: string | null;
  plan_name?: string | null;
  title?: string | null;
  payment_link_id?: string | null;
  subscription_id?: string | null;
  status: string;
  currency?: string | null;
  subtotal_paise: number;
  cgst_paise?: number;
  sgst_paise?: number;
  igst_paise?: number;
  tax_paise?: number;
  total_paise: number;
  refunded_paise?: number;
  payment_gateway?: string | null;
  gateway?: string | null;
  payment_reference?: string | null;
  gateway_payment_id?: string | null;
  utr?: string | null;
  issued_at?: string | null;
  due_at?: string | null;
  paid_at?: string | null;
  created_at?: string | null;
};

type PaymentsOverviewResponse = {
  invoices?: InvoiceRow[];
};

const GATEWAY_LABELS: Record<string, string> = {
  razorpay: "Razorpay",
  stripe: "Stripe",
  phonepe: "PhonePe",
  paytm: "Paytm",
  bank_transfer: "Bank Transfer",
  upi: "UPI",
  manual: "Manual",
  offline: "Manual",
};

function humanGateway(gw?: string | null): string {
  if (!gw) return "—";
  const key = gw.trim().toLowerCase();
  return GATEWAY_LABELS[key] ?? gw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtDate(val?: string | null): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function toIsoDateOnly(val?: string | null): string {
  if (!val) return "";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function InvoiceStatusPill({ status }: { status?: string | null }) {
  const s = (status ?? "").toLowerCase();
  if (s === "paid") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
        <span className="size-1.5 rounded-full bg-emerald-500" />
        Paid
      </span>
    );
  }
  if (s === "open" || s === "pending") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11.5px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
        <span className="size-1.5 rounded-full bg-amber-500" />
        {s === "open" ? "Open" : "Pending"}
      </span>
    );
  }
  if (s === "past_due") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-medium text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
        <span className="size-1.5 rounded-full bg-rose-500" />
        Past Due
      </span>
    );
  }
  if (s === "refunded") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11.5px] font-medium text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200">
        <span className="size-1.5 rounded-full bg-sky-500" />
        Refunded
      </span>
    );
  }
  if (s === "void" || s === "voided" || s === "failed" || s === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-medium text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
        <span className="size-1.5 rounded-full bg-rose-500" />
        {s === "failed" ? "Failed" : s === "cancelled" ? "Cancelled" : "Void"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11.5px] font-medium capitalize text-muted">
      <span className="size-1.5 rounded-full bg-slate-400" />
      {s || "Unknown"}
    </span>
  );
}

function csvEscape(val: unknown): string {
  const s = String(val ?? "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function InvoicesPage() {
  const { default_currency: defaultCurrency, currencies } = usePlatformLocalization();

  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const perPage = 20;

  const [busyId, setBusyId] = useState<string | null>(null);
  const [markPaidTarget, setMarkPaidTarget] = useState<InvoiceRow | null>(null);
  const [markPaidGateway, setMarkPaidGateway] = useState("bank_transfer");
  const [markPaidRef, setMarkPaidRef] = useState("");
  const [voidTarget, setVoidTarget] = useState<InvoiceRow | null>(null);
  const [voidReason, setVoidReason] = useState("");

  const resolveCurrency = useCallback(
    (code?: string | null): CurrencyConfig => {
      if (!code) return defaultCurrency;
      const upper = code.toUpperCase();
      return currencies.find((c) => c.code.toUpperCase() === upper) ?? { ...defaultCurrency, code: upper };
    },
    [currencies, defaultCurrency],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data?: PaymentsOverviewResponse }>("/api/v1/platform/payments-overview");
      setInvoices(res?.data?.invoices ?? []);
    } catch (err) {
      setError(extractApiError(err, "Failed to load platform invoices."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(() => {
    const paid = invoices.filter((i) => i.status?.toLowerCase() === "paid");
    const unpaid = invoices.filter((i) => ["open", "pending", "past_due"].includes((i.status ?? "").toLowerCase()));
    const totalTaxPaise = paid.reduce(
      (sum, i) =>
        sum +
        Number(
          i.tax_paise ??
            (Number(i.cgst_paise ?? 0) + Number(i.sgst_paise ?? 0) + Number(i.igst_paise ?? 0)),
        ),
      0,
    );
    return {
      totalCount: invoices.length,
      paidCount: paid.length,
      paidPaise: paid.reduce((sum, i) => sum + Number(i.total_paise ?? 0), 0),
      unpaidCount: unpaid.length,
      totalTaxPaise,
    };
  }, [invoices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      const s = (inv.status ?? "").toLowerCase();
      if (statusFilter !== "all") {
        if (statusFilter === "pending" && s !== "open" && s !== "pending") return false;
        else if (statusFilter === "void" && s !== "void" && s !== "voided" && s !== "failed" && s !== "cancelled")
          return false;
        else if (!["pending", "void"].includes(statusFilter) && s !== statusFilter) return false;
      }

      const iso = toIsoDateOnly(inv.issued_at || inv.created_at);
      if (startDate && iso && iso < startDate) return false;
      if (endDate && iso && iso > endDate) return false;

      if (!q) return true;
      return (
        (inv.number ?? "").toLowerCase().includes(q) ||
        (inv.tenant_name ?? "").toLowerCase().includes(q) ||
        (inv.tenant_slug ?? "").toLowerCase().includes(q) ||
        (inv.utr ?? "").toLowerCase().includes(q) ||
        (inv.gateway_payment_id ?? "").toLowerCase().includes(q) ||
        (inv.payment_reference ?? "").toLowerCase().includes(q) ||
        (inv.plan_name ?? "").toLowerCase().includes(q) ||
        (inv.title ?? "").toLowerCase().includes(q)
      );
    });
  }, [invoices, search, statusFilter, startDate, endDate]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, startDate, endDate]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filtered.slice((safePage - 1) * perPage, safePage * perPage),
    [filtered, safePage],
  );

  const hasFilters = Boolean(search || statusFilter !== "all" || startDate || endDate);

  function exportCsv() {
    if (filtered.length === 0) {
      notify.warn("No invoices to export for the current filters.");
      return;
    }
    const headers = [
      "Invoice #",
      "Store",
      "Store Slug",
      "Purpose",
      "Currency",
      "Subtotal",
      "GST Tax",
      "Total",
      "Gateway",
      "Reference / UTR",
      "Status",
      "Issued Date",
      "Paid Date",
    ];
    const rows = filtered.map((inv) => {
      const taxPaise = Number(
        inv.tax_paise ??
          (Number(inv.cgst_paise ?? 0) + Number(inv.sgst_paise ?? 0) + Number(inv.igst_paise ?? 0)),
      );
      return [
        inv.number,
        inv.tenant_name || "Store",
        inv.tenant_slug || "",
        inv.plan_name || inv.title || (inv.payment_link_id ? "Payment Link" : "Subscription"),
        (inv.currency || defaultCurrency.code).toUpperCase(),
        (Number(inv.subtotal_paise ?? 0) / 100).toFixed(2),
        (taxPaise / 100).toFixed(2),
        (Number(inv.total_paise ?? 0) / 100).toFixed(2),
        humanGateway(inv.gateway || inv.payment_gateway),
        inv.gateway_payment_id || inv.utr || inv.payment_reference || "",
        inv.status,
        toIsoDateOnly(inv.issued_at || inv.created_at),
        toIsoDateOnly(inv.paid_at),
      ]
        .map(csvEscape)
        .join(",");
    });
    const csv = [headers.map(csvEscape).join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `selfx-invoices-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success(`Exported ${filtered.length} invoice(s) to CSV.`);
  }

  function openMarkPaid(inv: InvoiceRow) {
    setMarkPaidTarget(inv);
    setMarkPaidGateway(inv.gateway || inv.payment_gateway || "bank_transfer");
    setMarkPaidRef(inv.gateway_payment_id || inv.utr || inv.payment_reference || "");
  }

  async function submitMarkPaid(e: FormEvent) {
    e.preventDefault();
    if (!markPaidTarget) return;
    setBusyId(markPaidTarget.id);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/invoices/${markPaidTarget.id}/mark-paid`, {
        method: "POST",
        body: JSON.stringify({
          gateway: markPaidGateway || "manual",
          reference: markPaidRef.trim() || undefined,
        }),
      });
      notify.success(`Invoice ${markPaidTarget.number} marked as paid.`);
      setMarkPaidTarget(null);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to mark invoice as paid.").message);
    } finally {
      setBusyId(null);
    }
  }

  async function submitVoid(e: FormEvent) {
    e.preventDefault();
    if (!voidTarget) return;
    setBusyId(voidTarget.id);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/invoices/${voidTarget.id}/void`, {
        method: "POST",
        body: JSON.stringify({
          reason: voidReason.trim() || "Voided by Super Admin",
        }),
      });
      notify.success(`Invoice ${voidTarget.number} voided.`);
      setVoidTarget(null);
      setVoidReason("");
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to void invoice.").message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        icon={FileText}
        iconClass="bg-accent text-accent-ink"
        title="Invoices"
        subtitle="GST-compliant platform tax invoices across subscriptions and payment links."
        pills={
          <HeaderKpiChips
            className="mt-0"
            chips={[
              { label: "invoices", value: metrics.totalCount, tone: "neutral" },
              {
                label: `paid (${metrics.paidCount})`,
                value: formatCurrency(metrics.paidPaise, defaultCurrency),
                tone: "ok",
              },
              {
                label: "GST collected",
                value: formatCurrency(metrics.totalTaxPaise, defaultCurrency),
                tone: "info",
              },
              {
                label: "open / past due",
                value: metrics.unpaidCount,
                tone: metrics.unpaidCount > 0 ? "warn" : "neutral",
              },
            ]}
          />
        }
        actions={
          <>
            <Button variant="secondary" onClick={exportCsv}>
              <FileDown className="size-3.5" />
              Export CSV
            </Button>
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load invoices"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {/* Filter Bar */}
      <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice #, store, or UTR..."
              className="h-9 w-full rounded-xl border border-line bg-bg pr-3 pl-9 text-[13px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
            />
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Filter invoice status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
            >
              <option value="all">All statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Open / Pending</option>
              <option value="past_due">Past Due</option>
              <option value="void">Void / Failed</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <DatePicker value={startDate} onChange={setStartDate} placeholder="From date" />
          </div>

          <div className="md:col-span-2">
            <DatePicker value={endDate} onChange={setEndDate} placeholder="To date" />
          </div>

          <div className="flex items-center justify-between gap-2 md:col-span-2 md:justify-end">
            {hasFilters ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                  setStartDate("");
                  setEndDate("");
                }}
              >
                Clear
              </Button>
            ) : null}
            <span className="text-[12px] font-medium tabular-nums text-muted">
              {filtered.length} {filtered.length === 1 ? "invoice" : "invoices"}
            </span>
          </div>
        </div>
      </div>

      {/* Invoices Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-3">Invoice #</th>
                <th className="px-4 py-3">Store</th>
                <th className="px-4 py-3 text-right">Subtotal</th>
                <th className="px-4 py-3 text-right">GST Tax</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3">Gateway / Ref</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Issued</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading && invoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-[13px] text-muted">
                    Loading platform invoices...
                  </td>
                </tr>
              ) : pageRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-14 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <div className="grid size-11 place-items-center rounded-2xl bg-surface-muted text-muted">
                        <FileText className="size-5" />
                      </div>
                      <p className="text-[14px] font-semibold text-ink">No invoices found</p>
                      <p className="text-[12.5px] text-muted">
                        {hasFilters
                          ? "Try clearing or adjusting your active search and date filters."
                          : "Tax invoices will appear here automatically as subscriptions and payment links are billed."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                pageRows.map((inv) => {
                  const rowCurrency = resolveCurrency(inv.currency);
                  const taxPaise = Number(
                    inv.tax_paise ??
                      (Number(inv.cgst_paise ?? 0) +
                        Number(inv.sgst_paise ?? 0) +
                        Number(inv.igst_paise ?? 0)),
                  );
                  const s = (inv.status ?? "").toLowerCase();
                  const canSettle = s === "open" || s === "pending" || s === "past_due";
                  const refCode = inv.gateway_payment_id || inv.utr || inv.payment_reference;
                  const isBusy = busyId === inv.id;

                  return (
                    <tr key={inv.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-4 py-3">
                        <Link
                          href={`/transactions/${inv.id}`}
                          className="font-mono text-[12.5px] font-semibold text-accent hover:underline"
                        >
                          {inv.number}
                        </Link>
                        {inv.payment_link_id ? (
                          <div className="mt-0.5 text-[11px] text-sky-600 dark:text-sky-300">
                            Payment Link
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink">{inv.tenant_name || "Store"}</div>
                        {inv.tenant_slug ? (
                          <div className="text-[11.5px] text-muted">{inv.tenant_slug}</div>
                        ) : null}
                      </td>
                      <td className="num px-4 py-3 text-right text-muted">
                        {formatCurrency(inv.subtotal_paise, rowCurrency)}
                      </td>
                      <td className="num px-4 py-3 text-right text-muted">
                        {formatCurrency(taxPaise, rowCurrency)}
                      </td>
                      <td className="num px-4 py-3 text-right font-semibold text-ink">
                        {formatCurrency(inv.total_paise, rowCurrency)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-[12.5px] font-medium text-ink">
                          {humanGateway(inv.gateway || inv.payment_gateway)}
                        </div>
                        {refCode ? (
                          <div className="max-w-[160px] truncate font-mono text-[11px] text-muted" title={refCode}>
                            {refCode}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <InvoiceStatusPill status={inv.status} />
                      </td>
                      <td className="num px-4 py-3 text-[12px] text-muted">
                        {fmtDate(inv.issued_at || inv.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={`/transactions/${inv.id}`}
                            title="View invoice detail"
                            aria-label={`View invoice ${inv.number}`}
                            className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
                          >
                            <Eye className="size-3.5" />
                          </Link>
                          <a
                            href={`/api/v1/platform/invoices/${inv.id}/pdf`}
                            target="_blank"
                            rel="noreferrer"
                            title="Download GST PDF"
                            aria-label={`Download PDF for ${inv.number}`}
                            className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
                          >
                            <Download className="size-3.5" />
                          </a>
                          {canSettle ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openMarkPaid(inv)}
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11.5px] font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <CheckCircle2 className="size-3.5" />
                                Mark Paid
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setVoidTarget(inv);
                                  setVoidReason("");
                                }}
                                className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-rose-950/50 dark:hover:text-rose-200"
                              >
                                Void
                              </button>
                            </>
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

        {filtered.length > perPage ? (
          <div className="px-5 pb-4">
            <PaginationBar
              page={safePage}
              perPage={perPage}
              total={filtered.length}
              onPageChange={setPage}
            />
          </div>
        ) : null}
      </div>

      {/* Mark Paid Modal */}
      {markPaidTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setMarkPaidTarget(null)}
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
                  {markPaidTarget.number} · {markPaidTarget.tenant_name || "Store"} (
                  {formatCurrency(markPaidTarget.total_paise, resolveCurrency(markPaidTarget.currency))})
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setMarkPaidTarget(null)}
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
                  placeholder="Optional reference number"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setMarkPaidTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busyId === markPaidTarget.id}>
                <CheckCircle2 className="size-4" />
                {busyId === markPaidTarget.id ? "Saving..." : "Confirm Paid"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Void Modal */}
      {voidTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setVoidTarget(null)}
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
                  Voiding {voidTarget.number} marks it uncollectible and excludes it from revenue totals.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setVoidTarget(null)}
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
              <Button variant="secondary" onClick={() => setVoidTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={busyId === voidTarget.id}>
                {busyId === voidTarget.id ? "Voiding..." : "Void Invoice"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
