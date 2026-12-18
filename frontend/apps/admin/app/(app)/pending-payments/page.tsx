"use client";

import {
  Button,
  ErrorStateBanner,
  HeaderKpiChips,
  PaginationBar,
  formatCurrency,
  notify,
  usePlatformLocalization,
  type CurrencyConfig,
} from "@selfx/ui";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  Landmark,
  Link2,
  RefreshCw,
  Search,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

type OverviewInvoice = {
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
  tax_paise?: number;
  total_paise: number;
  payment_gateway?: string | null;
  payment_reference?: string | null;
  utr?: string | null;
  issued_at?: string | null;
  due_at?: string | null;
  created_at?: string | null;
};

type UtrRow = {
  id: string;
  tenant_id?: string | null;
  tenant_name?: string | null;
  tenant_slug?: string | null;
  invoice_id?: string | null;
  invoice_number?: string | null;
  utr: string;
  amount_paise: number;
  currency?: string | null;
  status?: string | null;
  review_note?: string | null;
  created_at?: string | null;
};

type PaymentsOverviewPayload = {
  invoices?: OverviewInvoice[];
  utrs?: UtrRow[];
};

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

function UnpaidStatusPill({ status }: { status: string }) {
  const s = status.toLowerCase();
  if (s === "past_due") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-medium text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
        <span className="size-1.5 rounded-full bg-rose-500" />
        Past Due
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11.5px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
      <span className="size-1.5 rounded-full bg-amber-500" />
      Open
    </span>
  );
}

export default function PendingPaymentsPage() {
  const { default_currency: defaultCurrency, currencies } = usePlatformLocalization();

  const [data, setData] = useState<PaymentsOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "past_due">("all");
  const [page, setPage] = useState(1);
  const perPage = 20;

  const [busyId, setBusyId] = useState<string | null>(null);
  const [utrNotes, setUtrNotes] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Mark Paid modal
  const [markPaidTarget, setMarkPaidTarget] = useState<OverviewInvoice | null>(null);
  const [markPaidGateway, setMarkPaidGateway] = useState("bank_transfer");
  const [markPaidRef, setMarkPaidRef] = useState("");

  // Void modal
  const [voidTarget, setVoidTarget] = useState<OverviewInvoice | null>(null);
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
      const res = await api<{ data?: PaymentsOverviewPayload }>("/api/v1/platform/payments-overview");
      setData(res?.data ?? { invoices: [], utrs: [] });
    } catch (err) {
      setError(extractApiError(err, "Failed to load pending payments."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const allPendingUtrs = useMemo(
    () => (data?.utrs ?? []).filter((u) => (u.status ?? "pending").toLowerCase() === "pending"),
    [data?.utrs],
  );

  // STRICTLY unpaid & past-due invoices only — NEVER show void, refunded, cancelled, or paid
  const allUnpaidInvoices = useMemo(
    () =>
      (data?.invoices ?? []).filter((inv) => {
        const s = (inv.status ?? "").toLowerCase();
        return s === "open" || s === "past_due";
      }),
    [data?.invoices],
  );

  const filteredUtrs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allPendingUtrs;
    return allPendingUtrs.filter(
      (u) =>
        (u.tenant_name ?? "").toLowerCase().includes(q) ||
        (u.tenant_slug ?? "").toLowerCase().includes(q) ||
        (u.utr ?? "").toLowerCase().includes(q) ||
        (u.invoice_number ?? "").toLowerCase().includes(q),
    );
  }, [allPendingUtrs, search]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allUnpaidInvoices.filter((inv) => {
      const s = (inv.status ?? "").toLowerCase();
      if (statusFilter !== "all" && s !== statusFilter) return false;
      if (!q) return true;
      return (
        (inv.number ?? "").toLowerCase().includes(q) ||
        (inv.tenant_name ?? "").toLowerCase().includes(q) ||
        (inv.tenant_slug ?? "").toLowerCase().includes(q) ||
        (inv.plan_name ?? "").toLowerCase().includes(q) ||
        (inv.title ?? "").toLowerCase().includes(q) ||
        (inv.utr ?? "").toLowerCase().includes(q)
      );
    });
  }, [allUnpaidInvoices, search, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredInvoices.length / perPage));
  const safePage = Math.min(page, totalPages);
  const pageInvoices = useMemo(
    () => filteredInvoices.slice((safePage - 1) * perPage, safePage * perPage),
    [filteredInvoices, safePage],
  );

  const pendingUtrTotal = useMemo(
    () => allPendingUtrs.reduce((acc, u) => acc + (Number(u.amount_paise) || 0), 0),
    [allPendingUtrs],
  );

  const unpaidInvoiceTotal = useMemo(
    () => allUnpaidInvoices.reduce((acc, inv) => acc + (Number(inv.total_paise) || 0), 0),
    [allUnpaidInvoices],
  );

  async function copyText(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      notify.success("UTR reference copied to clipboard.");
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      notify.error("Could not copy to clipboard.");
    }
  }

  async function handleUtrAction(utr: UtrRow, action: "approve" | "reject") {
    setBusyId(utr.id);
    try {
      await warmCsrf();
      const note = (utrNotes[utr.id] ?? "").trim();
      await api(`/api/v1/platform/utrs/${utr.id}/${action}`, {
        method: "POST",
        body: JSON.stringify({ note: note || undefined }),
      });
      notify.success(
        action === "approve"
          ? `UTR ${utr.utr} approved and payment settled.`
          : `UTR ${utr.utr} rejected.`,
      );
      setUtrNotes((prev) => {
        const next = { ...prev };
        delete next[utr.id];
        return next;
      });
      await load();
    } catch (err) {
      notify.error(extractApiError(err, `Failed to ${action} UTR submission.`).message);
    } finally {
      setBusyId(null);
    }
  }

  function openMarkPaidModal(inv: OverviewInvoice) {
    setMarkPaidTarget(inv);
    setMarkPaidGateway(inv.payment_gateway || "bank_transfer");
    setMarkPaidRef(inv.utr || inv.payment_reference || "");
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
        icon={AlertCircle}
        iconClass="bg-accent text-accent-ink"
        title="Pending Payments"
        subtitle="Bank UTR submissions awaiting verification and unpaid invoices requiring follow-up."
        pills={
          <HeaderKpiChips
            className="mt-0"
            chips={[
              {
                label: `UTR queue (${allPendingUtrs.length})`,
                value: formatCurrency(pendingUtrTotal, defaultCurrency),
                tone: allPendingUtrs.length > 0 ? "warn" : "ok",
              },
              {
                label: `unpaid invoices (${allUnpaidInvoices.length})`,
                value: formatCurrency(unpaidInvoiceTotal, defaultCurrency),
                tone: allUnpaidInvoices.length > 0 ? "warn" : "neutral",
              },
            ]}
          />
        }
        actions={
          <>
            <Link
              href="/transactions"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              All Transactions
            </Link>
            <Link
              href="/payment-links/new"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-3.5 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
            >
              <Link2 className="size-3.5" />
              New Payment Link
            </Link>
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load pending payments"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by invoice #, store, or UTR reference..."
            className="h-9 w-full rounded-xl border border-line bg-bg pr-3 pl-9 text-[13px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
          />
        </div>
        <select
          aria-label="Filter unpaid invoice status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "all" | "open" | "past_due")}
          className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
        >
          <option value="all">All unpaid ({allUnpaidInvoices.length})</option>
          <option value="open">
            Open ({allUnpaidInvoices.filter((i) => i.status.toLowerCase() === "open").length})
          </option>
          <option value="past_due">
            Past Due ({allUnpaidInvoices.filter((i) => i.status.toLowerCase() === "past_due").length})
          </option>
        </select>
        {(search || statusFilter !== "all") ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
            }}
          >
            Clear
          </Button>
        ) : null}
      </div>

      {/* Section 1: Bank UTR Verification Queue */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-amber-50/60 px-5 py-3.5 dark:bg-amber-950/25">
          <div className="flex items-center gap-2.5">
            <div className="grid size-8 place-items-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
              <Landmark className="size-4" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">
                Bank UTR Verification Queue
              </h2>
              <p className="text-[12px] text-muted">
                Verify offline NEFT / IMPS / UPI transfer references before settling store invoices.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center rounded-full border border-amber-200 bg-surface px-2.5 py-0.5 text-[12px] font-semibold tabular-nums text-amber-800 dark:border-amber-800/70 dark:text-amber-200">
            {filteredUtrs.length} pending
          </span>
        </div>

        {loading && !data ? (
          <div className="p-8 text-center text-[13px] text-muted">Loading UTR submissions...</div>
        ) : filteredUtrs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <div className="grid size-10 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
              <CheckCircle2 className="size-5" />
            </div>
            <p className="text-[13.5px] font-semibold text-ink">No pending bank UTR submissions</p>
            <p className="max-w-md text-[12.5px] text-muted">
              {search
                ? "No pending UTR references match your search."
                : "All submitted bank transfer and UPI references have been reviewed."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-4 py-3">Store</th>
                  <th className="px-4 py-3">UTR Reference</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Review Note</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredUtrs.map((u) => {
                  const isBusy = busyId === u.id;
                  const rowCurrency = resolveCurrency(u.currency);
                  return (
                    <tr key={u.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink">{u.tenant_name || "Store"}</div>
                        <div className="flex items-center gap-2 text-[11.5px] text-muted">
                          {u.tenant_slug ? <span>{u.tenant_slug}</span> : null}
                          {u.invoice_id ? (
                            <Link
                              href={`/transactions/${u.invoice_id}`}
                              className="font-mono text-accent hover:underline"
                            >
                              {u.invoice_number || "View invoice"}
                            </Link>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 font-mono text-[12px] font-medium text-ink">
                          <span>{u.utr}</span>
                          <button
                            type="button"
                            title="Copy UTR reference"
                            aria-label="Copy UTR reference"
                            onClick={() => void copyText(u.id, u.utr)}
                            className="cursor-pointer rounded p-0.5 text-muted transition hover:text-ink"
                          >
                            {copiedId === u.id ? (
                              <Check className="size-3 text-emerald-600" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="num px-4 py-3 font-semibold text-ink">
                        {formatCurrency(u.amount_paise, rowCurrency)}
                      </td>
                      <td className="num px-4 py-3 text-[12px] text-muted">
                        {fmtDateTime(u.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <input
                          type="text"
                          value={utrNotes[u.id] ?? ""}
                          onChange={(e) =>
                            setUtrNotes((prev) => ({ ...prev, [u.id]: e.target.value }))
                          }
                          placeholder="Optional verification note..."
                          className="h-8 w-full min-w-[180px] rounded-lg border border-line bg-bg px-2.5 text-[12px] text-ink placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUtrAction(u, "approve")}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-3 text-[12px] font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <CheckCircle2 className="size-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUtrAction(u, "reject")}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-[12px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
                          >
                            <XCircle className="size-3.5" />
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Section 2: Unpaid & Past-Due Invoices */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Unpaid &amp; Past-Due Invoices</h2>
            <p className="text-[12px] text-muted">
              Open and past-due store invoices awaiting collection (voided and refunded records excluded).
            </p>
          </div>
          <span className="text-[12px] font-medium tabular-nums text-muted">
            {filteredInvoices.length} {filteredInvoices.length === 1 ? "invoice" : "invoices"}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-3">Invoice #</th>
                <th className="px-4 py-3">Store</th>
                <th className="px-4 py-3">Plan / Purpose</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Issued</th>
                <th className="px-4 py-3">Due</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading && !data ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-[13px] text-muted">
                    Loading unpaid invoices...
                  </td>
                </tr>
              ) : pageInvoices.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <div className="grid size-10 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <CheckCircle2 className="size-5" />
                      </div>
                      <p className="text-[13.5px] font-semibold text-ink">
                        All clear — no unpaid invoices
                      </p>
                      <p className="text-[12.5px] text-muted">
                        {search || statusFilter !== "all"
                          ? "Try adjusting your search or status filter."
                          : "Every active subscription and payment link invoice is settled."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                pageInvoices.map((inv) => {
                  const rowCurrency = resolveCurrency(inv.currency);
                  const isBusy = busyId === inv.id;
                  const purpose =
                    inv.plan_name ||
                    inv.title ||
                    (inv.payment_link_id ? "Payment Link" : "Subscription");

                  return (
                    <tr key={inv.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-4 py-3">
                        <Link
                          href={`/transactions/${inv.id}`}
                          className="font-mono text-[12.5px] font-semibold text-accent hover:underline"
                        >
                          {inv.number}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink">{inv.tenant_name || "Store"}</div>
                        {inv.tenant_slug ? (
                          <div className="text-[11.5px] text-muted">{inv.tenant_slug}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-ink">{purpose}</span>
                        {inv.payment_link_id ? (
                          <span className="ml-2 inline-flex items-center rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200">
                            Link
                          </span>
                        ) : null}
                      </td>
                      <td className="num px-4 py-3 font-semibold text-ink">
                        {formatCurrency(inv.total_paise, rowCurrency)}
                      </td>
                      <td className="px-4 py-3">
                        <UnpaidStatusPill status={inv.status} />
                      </td>
                      <td className="num px-4 py-3 text-[12px] text-muted">
                        {fmtDate(inv.issued_at || inv.created_at)}
                      </td>
                      <td className="num px-4 py-3 text-[12px] text-muted">
                        {fmtDate(inv.due_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={`/transactions/${inv.id}`}
                            title="View payment details"
                            aria-label={`View payment ${inv.number}`}
                            className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
                          >
                            <Eye className="size-3.5" />
                          </Link>
                          <a
                            href={`/api/v1/platform/invoices/${inv.id}/pdf`}
                            target="_blank"
                            rel="noreferrer"
                            title="Download invoice PDF"
                            aria-label={`Download PDF for ${inv.number}`}
                            className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
                          >
                            <Download className="size-3.5" />
                          </a>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openMarkPaidModal(inv)}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[12px] font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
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
                            className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-line bg-surface px-2.5 text-[12px] font-semibold text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-rose-950/50 dark:hover:text-rose-200"
                          >
                            Void
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredInvoices.length > perPage ? (
          <div className="px-5 pb-4">
            <PaginationBar
              page={safePage}
              perPage={perPage}
              total={filteredInvoices.length}
              onPageChange={setPage}
            />
          </div>
        ) : null}
      </section>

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
                  {formatCurrency(markPaidTarget.total_paise, resolveCurrency(markPaidTarget.currency))}
                  )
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
                  <option value="manual">Manual / Cash / Cheque</option>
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
                  placeholder="Optional — e.g. UTR123456789 or receipt ref"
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
                {busyId === markPaidTarget.id ? "Recording..." : "Confirm Paid"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Void Invoice Modal */}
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
                <h3 className="text-[16px] font-semibold text-ink">Void Unpaid Invoice</h3>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Voiding {voidTarget.number} cancels collection and removes it from Pending Payments.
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
              <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                Reason for voiding
              </label>
              <textarea
                rows={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Duplicate invoice or store switched billing cycle"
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
