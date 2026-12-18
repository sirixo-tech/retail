"use client";

import {
  Button,
  DatePicker,
  ErrorStateBanner,
  PaginationBar,
  formatCurrency,
  notify,
  usePlatformLocalization,
  type CurrencyConfig,
} from "@selfx/ui";
import {
  Activity,
  Download,
  Eye,
  FileDown,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

type TransactionRow = {
  id: string;
  number: string;
  tenant_id?: string | null;
  tenant_name?: string | null;
  tenant_slug?: string | null;
  tenant_email?: string | null;
  plan_name?: string | null;
  plan_code?: string | null;
  plan_cycle?: string | null;
  title?: string | null;
  payment_link_id?: string | null;
  payment_link_code?: string | null;
  subscription_id?: string | null;
  status: string;
  currency?: string | null;
  subtotal_paise: number;
  tax_paise?: number;
  total_paise: number;
  refunded_paise?: number;
  gateway?: string | null;
  payment_gateway?: string | null;
  gateway_payment_id?: string | null;
  payment_reference?: string | null;
  utr?: string | null;
  issued_at?: string | null;
  paid_at?: string | null;
  created_at?: string | null;
};

type StoreOption = {
  id: string;
  name: string;
  slug?: string | null;
  email?: string | null;
  kind?: string | null;
  plan?: string | null;
  plan_cycle?: string | null;
  status?: string | null;
};

const KNOWN_GATEWAYS: { value: string; label: string }[] = [
  { value: "razorpay", label: "Razorpay" },
  { value: "stripe", label: "Stripe" },
  { value: "phonepe", label: "PhonePe" },
  { value: "paytm", label: "Paytm" },
  { value: "bank_transfer", label: "Bank Transfer / UTR" },
  { value: "manual_bank", label: "Manual Bank" },
  { value: "manual", label: "Manual" },
];

const GATEWAY_LABELS: Record<string, string> = Object.fromEntries(
  KNOWN_GATEWAYS.map((g) => [g.value, g.label]),
);

function humanGateway(gw?: string | null): string {
  if (!gw) return "—";
  const key = gw.trim().toLowerCase();
  return GATEWAY_LABELS[key] ?? gw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function humanCycle(inv: TransactionRow): string {
  if (inv.payment_link_id) return "One-time Link";
  const c = (inv.plan_cycle ?? "").toLowerCase();
  if (c === "annual" || c === "yearly") return "Yearly";
  if (c === "quarterly") return "Quarterly";
  if (c === "monthly") return "Monthly";
  return c ? c.charAt(0).toUpperCase() + c.slice(1) : "—";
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

function csvEscape(val: unknown): string {
  const s = String(val ?? "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function TxnStatusPill({ status }: { status?: string | null }) {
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

function normalizeInitialStatus(raw?: string | null): string {
  const s = (raw ?? "").trim().toLowerCase();
  if (s === "paid") return "paid";
  if (s === "pending" || s === "open") return "pending";
  if (s === "past_due") return "past_due";
  if (s === "void" || s === "failed" || s === "voided") return "void";
  if (s === "refunded") return "refunded";
  return "all";
}

function TransactionsInner() {
  const searchParams = useSearchParams();
  const initialStatus = normalizeInitialStatus(searchParams.get("status"));
  const { default_currency: defaultCurrency, currencies } = usePlatformLocalization();

  const [rows, setRows] = useState<TransactionRow[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [gatewayFilter, setGatewayFilter] = useState("all");
  const [planFilter, setPlanFilter] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const perPage = 20;

  // Record Payment modal
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordTenantId, setRecordTenantId] = useState("");
  const [recordUtr, setRecordUtr] = useState("");
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    setStatusFilter(normalizeInitialStatus(searchParams.get("status")));
  }, [searchParams]);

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
      const [overviewRes, tenantsRes] = await Promise.allSettled([
        api<{ data?: { invoices?: TransactionRow[] } }>("/api/v1/platform/payments-overview"),
        api<{ data?: StoreOption[] }>("/api/v1/platform/tenants"),
      ]);

      if (overviewRes.status === "rejected") {
        throw overviewRes.reason;
      }
      setRows(overviewRes.value?.data?.invoices ?? []);

      if (tenantsRes.status === "fulfilled") {
        setStores((tenantsRes.value?.data ?? []).filter((s) => s.status !== "removed"));
      }
    } catch (err) {
      setError(extractApiError(err, "Failed to load transactions."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const gatewayOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of KNOWN_GATEWAYS) map.set(g.value, g.label);
    for (const row of rows) {
      const gw = (row.gateway || row.payment_gateway || "").trim().toLowerCase();
      if (gw && !map.has(gw)) {
        map.set(gw, humanGateway(gw));
      }
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [rows]);

  const planOptions = useMemo(() => {
    const names = new Set<string>();
    for (const row of rows) {
      if (row.plan_name) names.add(row.plan_name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((inv) => {
      const s = (inv.status ?? "").toLowerCase();
      if (statusFilter !== "all") {
        if (statusFilter === "pending" && s !== "open" && s !== "pending") return false;
        else if (
          statusFilter === "void" &&
          s !== "void" &&
          s !== "voided" &&
          s !== "failed" &&
          s !== "cancelled"
        )
          return false;
        else if (!["pending", "void"].includes(statusFilter) && s !== statusFilter) return false;
      }

      if (gatewayFilter !== "all") {
        const gw = (inv.gateway || inv.payment_gateway || "").trim().toLowerCase();
        if (gw !== gatewayFilter) return false;
      }

      if (planFilter !== "all") {
        if (planFilter === "__payment_link__") {
          if (!inv.payment_link_id) return false;
        } else if ((inv.plan_name ?? "") !== planFilter) {
          return false;
        }
      }

      const iso = toIsoDateOnly(inv.paid_at || inv.issued_at || inv.created_at);
      if ((startDate || endDate) && !iso) return false;
      if (startDate && iso < startDate) return false;
      if (endDate && iso > endDate) return false;

      if (!q) return true;
      return (
        (inv.number ?? "").toLowerCase().includes(q) ||
        (inv.tenant_name ?? "").toLowerCase().includes(q) ||
        (inv.tenant_slug ?? "").toLowerCase().includes(q) ||
        (inv.gateway_payment_id ?? "").toLowerCase().includes(q) ||
        (inv.payment_reference ?? "").toLowerCase().includes(q) ||
        (inv.utr ?? "").toLowerCase().includes(q) ||
        (inv.plan_name ?? "").toLowerCase().includes(q) ||
        (inv.title ?? "").toLowerCase().includes(q) ||
        (inv.payment_link_code ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter, gatewayFilter, planFilter, startDate, endDate]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, gatewayFilter, planFilter, startDate, endDate]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filtered.slice((safePage - 1) * perPage, safePage * perPage),
    [filtered, safePage],
  );

  const hasFilters = Boolean(
    search.trim() ||
      statusFilter !== "all" ||
      gatewayFilter !== "all" ||
      planFilter !== "all" ||
      startDate ||
      endDate,
  );

  function clearFilters() {
    setSearch("");
    setStatusFilter("all");
    setGatewayFilter("all");
    setPlanFilter("all");
    setStartDate("");
    setEndDate("");
  }

  function exportCsv() {
    if (filtered.length === 0) {
      notify.warn("No transactions to export for the current filters.");
      return;
    }
    const headers = [
      "Invoice",
      "Store",
      "Store Slug",
      "Plan / Purpose",
      "Gateway",
      "Gateway Ref / UTR",
      "Currency",
      "Amount",
      "Cycle",
      "Status",
      "Date",
    ];
    const lines = filtered.map((inv) =>
      [
        inv.number,
        inv.tenant_name || "Store",
        inv.tenant_slug || "",
        inv.plan_name || inv.title || (inv.payment_link_id ? "Payment Link" : "Subscription"),
        humanGateway(inv.gateway || inv.payment_gateway),
        inv.gateway_payment_id || inv.utr || inv.payment_reference || "",
        (inv.currency || defaultCurrency.code).toUpperCase(),
        (Number(inv.total_paise ?? 0) / 100).toFixed(2),
        humanCycle(inv),
        inv.status,
        toIsoDateOnly(inv.paid_at || inv.issued_at || inv.created_at),
      ]
        .map(csvEscape)
        .join(","),
    );
    const csv = [headers.map(csvEscape).join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `selfx-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success(`Exported ${filtered.length} transaction(s) to CSV.`);
  }

  async function submitRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!recordTenantId) {
      notify.error("Select a store to record payment for.");
      return;
    }
    setRecording(true);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${recordTenantId}/record-payment`, {
        method: "POST",
        body: JSON.stringify({
          utr: recordUtr.trim() || undefined,
        }),
      });
      const chosen = stores.find((s) => s.id === recordTenantId);
      notify.success(`Payment recorded for ${chosen?.name ?? "store"}.`);
      setRecordOpen(false);
      setRecordTenantId("");
      setRecordUtr("");
      await load();
    } catch (err) {
      notify.error(extractApiError(err, "Could not record manual payment.").message);
    } finally {
      setRecording(false);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        icon={Activity}
        iconClass="bg-accent text-accent-ink"
        title="Transactions"
        subtitle="All subscription and payment link transactions."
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
            <Button
              onClick={() => {
                setRecordTenantId("");
                setRecordUtr("");
                setRecordOpen(true);
              }}
            >
              <Plus className="size-4" />
              Record Payment
            </Button>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load transactions"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {/* Filter Card */}
      <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice, store, gateway ref, UTR..."
              className="h-9 w-full rounded-xl border border-line bg-bg pr-3 pl-9 text-[13px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
            />
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Filter status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
            >
              <option value="all">All statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending / Open</option>
              <option value="past_due">Past Due</option>
              <option value="void">Void / Failed</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="Filter gateway"
              value={gatewayFilter}
              onChange={(e) => setGatewayFilter(e.target.value)}
              className="h-9 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
            >
              <option value="all">All gateways</option>
              {gatewayOptions.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="Filter plan"
              value={planFilter}
              onChange={(e) => setPlanFilter(e.target.value)}
              className="h-9 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent"
            >
              <option value="all">All plans &amp; links</option>
              <option value="__payment_link__">Payment Link</option>
              {planOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="w-[175px]">
              <DatePicker value={startDate} onChange={setStartDate} placeholder="Start date" />
            </div>
            <span className="text-[12px] text-faint">to</span>
            <div className="w-[175px]">
              <DatePicker value={endDate} onChange={setEndDate} placeholder="End date" />
            </div>
          </div>

          <div className="flex items-center gap-3">
            {hasFilters ? (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                Clear
              </Button>
            ) : null}
            <span className="text-[12.5px] font-medium tabular-nums text-muted">
              {filtered.length} {filtered.length === 1 ? "record" : "records"}
            </span>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Store</th>
                <th className="px-4 py-3">Plan / Purpose</th>
                <th className="px-4 py-3">Gateway</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Cycle</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-[13px] text-muted">
                    Loading transactions...
                  </td>
                </tr>
              ) : pageRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-14 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <div className="grid size-11 place-items-center rounded-2xl bg-surface-muted text-muted">
                        <Activity className="size-5" />
                      </div>
                      <p className="text-[14px] font-semibold text-ink">No transactions found</p>
                      <p className="text-[12.5px] text-muted">
                        {hasFilters
                          ? "Try clearing or relaxing your active filters."
                          : "Subscription billings and settled payment links will appear here."}
                      </p>
                      {hasFilters ? (
                        <Button variant="secondary" size="sm" className="mt-2" onClick={clearFilters}>
                          Clear Filters
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ) : (
                pageRows.map((inv) => {
                  const rowCurrency = resolveCurrency(inv.currency);
                  const purpose =
                    inv.plan_name ||
                    inv.title ||
                    (inv.payment_link_id ? "Payment Link" : "Subscription");
                  const refCode = inv.gateway_payment_id || inv.utr || inv.payment_reference;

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
                        <div className="flex items-center gap-1.5">
                          <span className="max-w-[200px] truncate text-ink" title={purpose}>
                            {purpose}
                          </span>
                          {inv.payment_link_id ? (
                            <span className="inline-flex shrink-0 items-center rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200">
                              Link
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-[12.5px] font-medium text-ink">
                          {humanGateway(inv.gateway || inv.payment_gateway)}
                        </div>
                        {refCode ? (
                          <div
                            className="max-w-[140px] truncate font-mono text-[11px] text-muted"
                            title={refCode}
                          >
                            {refCode}
                          </div>
                        ) : null}
                      </td>
                      <td className="num px-4 py-3 text-right font-semibold text-ink">
                        {formatCurrency(inv.total_paise, rowCurrency)}
                      </td>
                      <td className="px-4 py-3 text-[12.5px] text-muted">{humanCycle(inv)}</td>
                      <td className="px-4 py-3">
                        <TxnStatusPill status={inv.status} />
                      </td>
                      <td className="num px-4 py-3 text-[12px] text-muted">
                        {fmtDate(inv.paid_at || inv.issued_at || inv.created_at)}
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

      {/* Record Payment Modal */}
      {recordOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setRecordOpen(false)}
        >
          <form
            onSubmit={(e) => void submitRecordPayment(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-3xl border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-ink">Record Subscription Payment</h3>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Settle a store&apos;s current subscription billing period and record its offline
                  bank UTR or receipt reference.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setRecordOpen(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-xl text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label htmlFor="rp-store" className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Store <span className="text-rose-500">*</span>
                </label>
                <select
                  id="rp-store"
                  required
                  value={recordTenantId}
                  onChange={(e) => setRecordTenantId(e.target.value)}
                  className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                >
                  <option value="">Select a store or organization...</option>
                  {stores.map((s) => {
                    const meta = [s.plan || "No plan", s.plan_cycle].filter(Boolean).join(" · ");
                    return (
                      <option key={s.id} value={s.id}>
                        {s.name} ({meta})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label htmlFor="rp-utr" className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  UTR / Bank Reference
                </label>
                <input
                  id="rp-utr"
                  type="text"
                  maxLength={40}
                  value={recordUtr}
                  onChange={(e) => setRecordUtr(e.target.value)}
                  placeholder="Optional — e.g. UTR24051988123"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
                />
                <p className="mt-1 text-[11.5px] text-muted">
                  Need to request a custom one-off charge instead?{" "}
                  <Link href="/payment-links/new" className="font-semibold text-accent hover:underline">
                    Create a Payment Link
                  </Link>
                  .
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setRecordOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={recording || !recordTenantId}>
                {recording ? "Recording..." : "Record Payment"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

export default function TransactionsPage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-2xl border border-line bg-surface p-12 text-center text-[13px] text-muted">
          Loading transactions...
        </div>
      }
    >
      <TransactionsInner />
    </Suspense>
  );
}
