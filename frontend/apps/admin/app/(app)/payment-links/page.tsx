"use client";

import {
  Button,
  ErrorStateBanner,
  PaginationBar,
  formatCurrency,
  notify,
  usePlatformLocalization,
  type CurrencyConfig,
} from "@selfx/ui";
import {
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Link2,
  Mail,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  Send,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, extractApiError, resolveConsolePath, warmCsrf } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

type PaymentLinkRow = {
  id: string;
  token: string;
  code: string;
  tenant_id: string;
  tenant_name?: string | null;
  tenant_slug?: string | null;
  tenant_email?: string | null;
  tenant_phone?: string | null;
  title: string;
  description?: string | null;
  amount_paise: number;
  currency?: string | null;
  status: "active" | "paid" | "expired" | "cancelled" | string;
  expires_at?: string | null;
  recipient_email?: string | null;
  email_sent_at?: string | null;
  email_send_count?: number;
  paid_at?: string | null;
  payment_gateway?: string | null;
  payment_reference?: string | null;
  invoice_id?: string | null;
  invoice_number?: string | null;
  public_url?: string | null;
  created_at?: string | null;
};

type PaymentLinkStats = {
  active_count: number;
  outstanding_paise: number;
  paid_count: number;
  collected_paise: number;
  total_count: number;
};

type PaymentLinksResponse = {
  links: PaymentLinkRow[];
  stats: PaymentLinkStats;
  currency?: CurrencyConfig;
};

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

function fmtDate(val?: string | null): string {
  if (!val) return "No expiry";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "No expiry";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function PaymentLinkStatusPill({ status }: { status: string }) {
  const s = (status || "").toLowerCase();
  if (s === "active") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11.5px] font-medium text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200">
        <span className="size-1.5 rounded-full bg-sky-500" />
        Active
      </span>
    );
  }
  if (s === "paid") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
        <span className="size-1.5 rounded-full bg-emerald-500" />
        Paid
      </span>
    );
  }
  if (s === "expired") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11.5px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
        <span className="size-1.5 rounded-full bg-amber-500" />
        Expired
      </span>
    );
  }
  if (s === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-medium text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
        <span className="size-1.5 rounded-full bg-rose-500" />
        Cancelled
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

export default function PaymentLinksPage() {
  const { default_currency: defaultCurrency, currencies } = usePlatformLocalization();

  const [links, setLinks] = useState<PaymentLinkRow[]>([]);
  const [stats, setStats] = useState<PaymentLinkStats>({
    active_count: 0,
    outstanding_paise: 0,
    paid_count: 0,
    collected_paise: 0,
    total_count: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const perPage = 20;

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Mark Paid modal
  const [markPaidTarget, setMarkPaidTarget] = useState<PaymentLinkRow | null>(null);
  const [markPaidGateway, setMarkPaidGateway] = useState("bank_transfer");
  const [markPaidReference, setMarkPaidReference] = useState("");
  const [markPaidNotes, setMarkPaidNotes] = useState("");

  // Cancel confirmation modal
  const [cancelTarget, setCancelTarget] = useState<PaymentLinkRow | null>(null);

  const resolveCurrency = useCallback(
    (code?: string | null): CurrencyConfig => {
      if (!code) return defaultCurrency;
      const upper = code.toUpperCase();
      return currencies.find((c) => c.code.toUpperCase() === upper) ?? { ...defaultCurrency, code: upper };
    },
    [currencies, defaultCurrency],
  );

  const buildPublicUrl = useCallback((token: string): string => {
    const resolved = resolveConsolePath(`/pay/${token}`);
    if (resolved.startsWith("http://") || resolved.startsWith("https://")) {
      return resolved;
    }
    if (typeof window !== "undefined") {
      return `${window.location.origin}${resolved}`;
    }
    return resolved;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data?: PaymentLinksResponse }>("/api/v1/platform/payment-links");
      const payload = res?.data;
      setLinks(payload?.links ?? []);
      if (payload?.stats) {
        setStats(payload.stats);
      } else {
        const list = payload?.links ?? [];
        const active = list.filter((l) => l.status === "active");
        const paid = list.filter((l) => l.status === "paid");
        setStats({
          active_count: active.length,
          outstanding_paise: active.reduce((s, l) => s + Number(l.amount_paise ?? 0), 0),
          paid_count: paid.length,
          collected_paise: paid.reduce((s, l) => s + Number(l.amount_paise ?? 0), 0),
          total_count: list.length,
        });
      }
    } catch (err) {
      setError(extractApiError(err, "Failed to load payment links."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return links.filter((row) => {
      if (statusFilter !== "all" && row.status.toLowerCase() !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        row.code.toLowerCase().includes(q) ||
        (row.tenant_name ?? "").toLowerCase().includes(q) ||
        (row.tenant_slug ?? "").toLowerCase().includes(q) ||
        (row.recipient_email ?? "").toLowerCase().includes(q) ||
        (row.tenant_email ?? "").toLowerCase().includes(q)
      );
    });
  }, [links, search, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filtered.slice((safePage - 1) * perPage, safePage * perPage),
    [filtered, safePage],
  );

  const hasFilters = Boolean(search.trim() || statusFilter !== "all");

  async function copyLink(row: PaymentLinkRow) {
    const url = buildPublicUrl(row.token);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(row.id);
      notify.success(`Payment link ${row.code} copied to clipboard.`);
      setTimeout(() => setCopiedId((curr) => (curr === row.id ? null : curr)), 2000);
    } catch {
      notify.error("Could not copy payment link URL.");
    }
  }

  function buildWhatsAppUrl(row: PaymentLinkRow): string {
    const url = buildPublicUrl(row.token);
    const formatted = formatCurrency(row.amount_paise, resolveCurrency(row.currency));
    const storeLabel = row.tenant_name ? ` ${row.tenant_name}` : "";
    const msg = [
      `Hello${storeLabel},`,
      `Please complete your payment for "${row.title}" (${row.code}).`,
      `Amount: ${formatted}`,
      `Pay securely here: ${url}`,
    ].join("\n");
    const digits = (row.tenant_phone ?? "").replace(/[^\d]/g, "");
    const base = digits.length >= 8 ? `https://wa.me/${digits}` : "https://wa.me/";
    return `${base}?text=${encodeURIComponent(msg)}`;
  }

  async function handleResendEmail(row: PaymentLinkRow) {
    setBusyId(row.id);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/payment-links/${row.id}/send-email`, {
        method: "POST",
        body: JSON.stringify({
          recipient_email: row.recipient_email || row.tenant_email || undefined,
        }),
      });
      notify.success(
        `Payment link emailed to ${row.recipient_email || row.tenant_email || "store owner"}.`,
      );
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to send payment link email.").message);
    } finally {
      setBusyId(null);
    }
  }

  function openMarkPaidModal(row: PaymentLinkRow) {
    setMarkPaidTarget(row);
    setMarkPaidGateway("bank_transfer");
    setMarkPaidReference("");
    setMarkPaidNotes("");
  }

  async function submitMarkPaid(e: FormEvent) {
    e.preventDefault();
    if (!markPaidTarget) return;
    setBusyId(markPaidTarget.id);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/payment-links/${markPaidTarget.id}/mark-paid`, {
        method: "POST",
        body: JSON.stringify({
          gateway: markPaidGateway || "manual_bank",
          reference: markPaidReference.trim() || undefined,
          notes: markPaidNotes.trim() || undefined,
        }),
      });
      notify.success(`Payment link ${markPaidTarget.code} marked as paid and invoice generated.`);
      setMarkPaidTarget(null);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to mark payment link as paid.").message);
    } finally {
      setBusyId(null);
    }
  }

  async function confirmCancel() {
    if (!cancelTarget) return;
    setBusyId(cancelTarget.id);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/payment-links/${cancelTarget.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      notify.success(`Payment link ${cancelTarget.code} cancelled.`);
      setCancelTarget(null);
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Failed to cancel payment link.").message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        icon={Link2}
        iconClass="bg-accent text-accent-ink"
        title="Payment Links"
        subtitle="Request a custom amount from a store and share the link by email or WhatsApp."
        actions={
          <Link
            href="/payment-links/new"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
          >
            <Plus className="size-4" />
            New Payment Link
          </Link>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load payment links"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {/* 4 Clean KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Active Links
            </span>
            <span className="grid size-8 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
              <Link2 className="size-4" />
            </span>
          </div>
          <p className="num mt-2.5 text-[24px] font-semibold tracking-tight text-ink">
            {stats.active_count}
          </p>
          <p className="mt-1 text-[12px] text-muted">Open and awaiting store payment</p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Outstanding
            </span>
            <span className="grid size-8 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
              <Clock className="size-4" />
            </span>
          </div>
          <p className="num mt-2.5 text-[24px] font-semibold tracking-tight text-ink">
            {formatCurrency(stats.outstanding_paise, defaultCurrency)}
          </p>
          <p className="mt-1 text-[12px] text-muted">Unpaid active link volume</p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Paid Links
            </span>
            <span className="grid size-8 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="size-4" />
            </span>
          </div>
          <p className="num mt-2.5 text-[24px] font-semibold tracking-tight text-ink">
            {stats.paid_count}
          </p>
          <p className="mt-1 text-[12px] text-muted">Completed with invoice issued</p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Collected
            </span>
            <span className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent-strong">
              <Wallet className="size-4" />
            </span>
          </div>
          <p className="num mt-2.5 text-[24px] font-semibold tracking-tight text-ink">
            {formatCurrency(stats.collected_paise, defaultCurrency)}
          </p>
          <p className="mt-1 text-[12px] text-muted">Total collected via payment links</p>
        </article>
      </div>

      {/* Filter Bar Card */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title, code, or store..."
            className="h-9 w-full rounded-xl border border-line bg-bg pr-3 pl-9 text-[13px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
          />
        </div>

        <select
          aria-label="Filter payment link status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="paid">Paid</option>
          <option value="expired">Expired</option>
          <option value="cancelled">Cancelled</option>
        </select>

        {hasFilters ? (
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

        <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {/* Table / Empty State */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {loading && links.length === 0 ? (
          <div className="px-6 py-16 text-center text-[13px] text-muted">
            Loading payment links...
          </div>
        ) : links.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent">
              <Link2 className="size-6" />
            </div>
            <h2 className="mt-4 text-[16px] font-semibold text-ink">No payment links yet</h2>
            <p className="mt-1.5 max-w-md text-[13px] text-muted">
              Create a hosted payment link for custom setup fees, hardware charges, or one-off store
              billing and share it directly by email or WhatsApp.
            </p>
            <Link
              href="/payment-links/new"
              className="mt-5 inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent-btn px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
            >
              <Plus className="size-4" />
              New Payment Link
            </Link>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <p className="text-[14px] font-semibold text-ink">No matching payment links</p>
            <p className="mt-1 text-[13px] text-muted">
              Try clearing your search query or switching the status filter.
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-4"
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
              }}
            >
              Clear Filters
            </Button>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-4 py-3">Link</th>
                    <th className="px-4 py-3">Store</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pageRows.map((row) => {
                    const rowCurrency = resolveCurrency(row.currency);
                    const s = row.status.toLowerCase();
                    const isActive = s === "active";
                    const isPaid = s === "paid";
                    const canSettle = s === "active" || s === "expired";
                    const emailCount = Number(row.email_send_count ?? 0);
                    const isBusy = busyId === row.id;
                    const hostedUrl = buildPublicUrl(row.token);

                    return (
                      <tr key={row.id} className="transition hover:bg-surface-muted/35">
                        <td className="px-4 py-3">
                          <div className="font-mono text-[12px] font-semibold text-accent">
                            {row.code}
                          </div>
                          <div
                            className="mt-0.5 max-w-[240px] truncate font-semibold text-ink"
                            title={row.description ? `${row.title} — ${row.description}` : row.title}
                          >
                            {row.title}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-ink">{row.tenant_name || "Store"}</div>
                          <div className="max-w-[210px] truncate text-[11.5px] text-muted">
                            {row.recipient_email || row.tenant_email || row.tenant_slug || "—"}
                          </div>
                        </td>
                        <td className="num px-4 py-3 text-right font-semibold text-ink">
                          {formatCurrency(row.amount_paise, rowCurrency)}
                        </td>
                        <td className="px-4 py-3">
                          <PaymentLinkStatusPill status={row.status} />
                        </td>
                        <td className="num px-4 py-3 text-[12px] text-muted">
                          {row.expires_at ? fmtDate(row.expires_at) : "No expiry"}
                        </td>
                        <td className="px-4 py-3">
                          {emailCount > 0 ? (
                            <span
                              title={
                                row.email_sent_at
                                  ? `Last sent ${fmtDateTime(row.email_sent_at)}`
                                  : undefined
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200"
                            >
                              <Mail className="size-3" />
                              Sent ×{emailCount}
                            </span>
                          ) : (
                            <span className="text-[12px] text-faint">Not sent</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              title="Copy payment link URL"
                              aria-label={`Copy link for ${row.code}`}
                              onClick={() => void copyLink(row)}
                              className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
                            >
                              {copiedId === row.id ? (
                                <Check className="size-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="size-3.5" />
                              )}
                            </button>

                            <a
                              href={buildWhatsAppUrl(row)}
                              target="_blank"
                              rel="noreferrer"
                              title="Share via WhatsApp"
                              aria-label={`Share ${row.code} via WhatsApp`}
                              className="grid size-8 cursor-pointer place-items-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                            >
                              <MessageCircle className="size-3.5" />
                            </a>

                            <a
                              href={hostedUrl}
                              target="_blank"
                              rel="noreferrer"
                              title="Open hosted payment page"
                              aria-label={`Open payment page for ${row.code}`}
                              className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
                            >
                              <ExternalLink className="size-3.5" />
                            </a>

                            {isActive ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                title="Resend payment link email"
                                aria-label={`Resend email for ${row.code}`}
                                onClick={() => void handleResendEmail(row)}
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Send className="size-3" />
                                Email
                              </button>
                            ) : null}

                            {canSettle ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openMarkPaidModal(row)}
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11.5px] font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <CheckCircle2 className="size-3.5" />
                                Mark Paid
                              </button>
                            ) : null}

                            {canSettle ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                title="Cancel payment link"
                                aria-label={`Cancel ${row.code}`}
                                onClick={() => setCancelTarget(row)}
                                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-surface text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-rose-950/50 dark:hover:text-rose-200"
                              >
                                <Ban className="size-3.5" />
                              </button>
                            ) : null}

                            {isPaid && row.invoice_id ? (
                              <Link
                                href={`/transactions/${row.invoice_id}`}
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft px-2.5 text-[11.5px] font-semibold text-accent-strong transition hover:opacity-90"
                              >
                                <FileText className="size-3.5" />
                                View Invoice
                              </Link>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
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
          </>
        )}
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
                <h3 className="text-[16px] font-semibold text-ink">Mark Payment Link as Paid</h3>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  {markPaidTarget.code} · {markPaidTarget.tenant_name || "Store"} (
                  {formatCurrency(
                    markPaidTarget.amount_paise,
                    resolveCurrency(markPaidTarget.currency),
                  )}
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
                  <option value="manual_bank">Manual / Offline Settlement</option>
                  <option value="razorpay">Razorpay</option>
                  <option value="stripe">Stripe</option>
                  <option value="phonepe">PhonePe</option>
                  <option value="paytm">Paytm</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Payment Reference / UTR
                </label>
                <input
                  type="text"
                  value={markPaidReference}
                  onChange={(e) => setMarkPaidReference(e.target.value)}
                  placeholder="Optional — auto-generated if left blank"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">Notes</label>
                <textarea
                  rows={2}
                  value={markPaidNotes}
                  onChange={(e) => setMarkPaidNotes(e.target.value)}
                  placeholder="Optional internal settlement note..."
                  className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setMarkPaidTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busyId === markPaidTarget.id}>
                <CheckCircle2 className="size-4" />
                {busyId === markPaidTarget.id ? "Settling..." : "Mark Paid & Issue Invoice"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Cancel Confirmation Modal */}
      {cancelTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setCancelTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-3xl border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-ink">Cancel Payment Link</h3>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Cancel <span className="font-mono font-semibold text-ink">{cancelTarget.code}</span>{" "}
                  for {cancelTarget.tenant_name || "Store"}? The hosted checkout page will immediately
                  stop accepting payments.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setCancelTarget(null)}
                className="grid size-8 cursor-pointer place-items-center rounded-xl text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setCancelTarget(null)}>
                Keep Active
              </Button>
              <Button
                variant="danger"
                disabled={busyId === cancelTarget.id}
                onClick={() => void confirmCancel()}
              >
                {busyId === cancelTarget.id ? "Cancelling..." : "Cancel Link"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
