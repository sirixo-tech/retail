"use client";

import { PageHeader, confirmAction, notify, promptAction } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Globe,
  Mail,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  UserX,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

type DeletionBlockers = {
  open_orders_count: number;
  open_returns_count: number;
  pending_utrs_count?: number;
  pending_refunds_count?: number;
  khata_balance_paise?: number;
  can_delete: boolean;
  can_approve?: boolean;
};

type DeletionRequestItem = {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  requested_via: string | null;
  reason: string | null;
  status: "pending" | "completed" | "rejected" | "cancelled" | string;
  live_blockers?: DeletionBlockers | null;
  blockers_snapshot?: DeletionBlockers | null;
  blockers?: DeletionBlockers | null;
  can_delete?: boolean;
  requested_at: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
};

type DeletionStats = {
  pending: number;
  completed: number;
  rejected: number;
  cancelled?: number;
  all?: number;
};

type FilterTab = "all" | "pending" | "completed" | "rejected";

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function formatRequestedVia(via: string | null | undefined): string {
  const key = String(via || "customer_portal").toLowerCase();
  if (key === "storefront" || key === "online_store" || key === "online") return "Online Store";
  if (key === "customer_portal" || key === "portal") return "Customer Portal";
  return key.replaceAll("_", " ");
}

function resolveRequestBlockers(req: DeletionRequestItem): DeletionBlockers | null {
  return req.live_blockers ?? req.blockers ?? req.blockers_snapshot ?? null;
}

function normalizeBlockers(req: DeletionRequestItem): {
  open_orders_count: number;
  open_returns_count: number;
  pending_utrs_count: number;
  pending_refunds_count: number;
  khata_balance_paise: number;
  can_delete: boolean;
} {
  const raw = resolveRequestBlockers(req);
  const openOrders = Number(raw?.open_orders_count ?? 0);
  const openReturns = Number(raw?.open_returns_count ?? 0);
  const pendingUtrs = Number(raw?.pending_utrs_count ?? 0);
  const pendingRefunds = Number(raw?.pending_refunds_count ?? 0);
  const khataBalancePaise = Number(raw?.khata_balance_paise ?? 0);
  const computedCanDelete =
    openOrders === 0 &&
    openReturns === 0 &&
    pendingUtrs === 0 &&
    pendingRefunds === 0 &&
    khataBalancePaise === 0;
  const serverFlag =
    typeof raw?.can_delete === "boolean"
      ? raw.can_delete
      : typeof raw?.can_approve === "boolean"
        ? raw.can_approve
        : typeof req.can_delete === "boolean"
          ? req.can_delete
          : computedCanDelete;

  return {
    open_orders_count: openOrders,
    open_returns_count: openReturns,
    pending_utrs_count: pendingUtrs,
    pending_refunds_count: pendingRefunds,
    khata_balance_paise: khataBalancePaise,
    can_delete: serverFlag && computedCanDelete,
  };
}

function blockerTooltip(blockers: ReturnType<typeof normalizeBlockers>): string {
  const reasons: string[] = [];
  if (blockers.open_orders_count > 0) {
    reasons.push(`${blockers.open_orders_count} open order(s) must be completed or cancelled`);
  }
  if (blockers.open_returns_count > 0) {
    reasons.push(`${blockers.open_returns_count} open return(s) must be closed`);
  }
  if (blockers.pending_utrs_count > 0) {
    reasons.push(`${blockers.pending_utrs_count} pending UTR payment(s) must be approved or rejected`);
  }
  if (blockers.pending_refunds_count > 0) {
    reasons.push(`${blockers.pending_refunds_count} pending refund(s) must be settled`);
  }
  if (blockers.khata_balance_paise > 0) {
    reasons.push(`unpaid khata balance of ₹${(blockers.khata_balance_paise / 100).toFixed(2)} must be cleared`);
  }
  if (reasons.length === 0) return "Ready for permanent erasure";
  return `Cannot delete yet: ${reasons.join("; ")}.`;
}

export default function CustomerDeletionRequestsPage() {
  const [statusFilter, setStatusFilter] = useState<FilterTab>("pending");
  const [query, setQuery] = useState("");
  const [requests, setRequests] = useState<DeletionRequestItem[]>([]);
  const [stats, setStats] = useState<DeletionStats>({ pending: 0, completed: 0, rejected: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadRequests = useCallback(async (filter: FilterTab = statusFilter) => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/v1/customers/deletion-requests?status=${encodeURIComponent(filter)}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (res.status === 403) {
        const err = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        setLoadError(
          err?.error?.message ??
            err?.message ??
            "You do not have permission to review customer deletion requests.",
        );
        setRequests([]);
        return;
      }
      const body = (await res.json().catch(() => null)) as {
        data?: {
          requests?: DeletionRequestItem[];
          counts?: Partial<DeletionStats>;
          stats?: Partial<DeletionStats>;
        };
        error?: { message?: string };
        message?: string;
      } | null;

      if (!res.ok) {
        setLoadError(body?.error?.message ?? body?.message ?? "Could not load deletion requests.");
        return;
      }

      const rawCounts = body?.data?.counts ?? body?.data?.stats;
      setRequests(Array.isArray(body?.data?.requests) ? body.data.requests : []);
      setStats({
        pending: Number(rawCounts?.pending ?? 0),
        completed: Number(rawCounts?.completed ?? 0),
        rejected: Number(rawCounts?.rejected ?? 0),
        cancelled: Number(rawCounts?.cancelled ?? 0),
        all: typeof rawCounts?.all === "number" ? rawCounts.all : undefined,
      });
    } catch {
      setLoadError("Network error while loading account deletion requests.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadRequests(statusFilter);
  }, [statusFilter, loadRequests]);

  const filteredRequests = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter((req) => {
      const fields = [
        req.customer_name,
        req.customer_phone,
        req.customer_email,
        req.reason,
        req.review_notes,
        req.requested_via,
        req.status,
      ];
      return fields.some((f) => String(f || "").toLowerCase().includes(q));
    });
  }, [requests, query]);

  async function handleApprove(req: DeletionRequestItem) {
    const blockers = normalizeBlockers(req);
    if (!blockers.can_delete) {
      notify.error(blockerTooltip(blockers));
      return;
    }

    const confirmed = await confirmAction({
      title: "Approve Permanent Account Deletion?",
      message: `Permanently erase all personal data (name, phone, email, saved addresses, and active portal sessions) for ${req.customer_name || req.customer_phone || "this customer"}?\n\nGST tax invoices and accounting ledgers will be safely preserved in anonymized form for statutory compliance. This action cannot be undone.`,
      confirmLabel: "Approve & Delete Permanently",
      tone: "danger",
    });
    if (!confirmed) return;

    setBusyId(req.id);
    try {
      const res = await fetch(`/api/v1/customers/deletion-requests/${req.id}/approve`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          review_notes: "Approved and permanently erased via Store Console.",
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not approve account deletion.");
        return;
      }
      notify.success("Customer personal data permanently erased. Statutory invoices anonymized.");
      await loadRequests(statusFilter);
    } catch {
      notify.error("Network error while approving account deletion.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(req: DeletionRequestItem) {
    const reason = await promptAction({
      title: "Reject Deletion Request",
      message: `Enter the reason for rejecting ${req.customer_name || req.customer_phone || "this customer"}'s account deletion request.`,
      placeholder: "e.g. Pending warranty claim / unresolved return request",
      confirmLabel: "Reject Request",
      required: true,
    });
    if (reason === null) return;

    setBusyId(req.id);
    try {
      const res = await fetch(`/api/v1/customers/deletion-requests/${req.id}/reject`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          review_notes: reason.trim(),
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not reject deletion request.");
        return;
      }
      notify.success("Account deletion request rejected.");
      await loadRequests(statusFilter);
    } catch {
      notify.error("Network error while rejecting deletion request.");
    } finally {
      setBusyId(null);
    }
  }

  const totalCount =
    typeof stats.all === "number"
      ? stats.all
      : stats.pending + stats.completed + stats.rejected + Number(stats.cancelled ?? 0);

  return (
    <div className="space-y-5 pb-16">
      <PageHeader
        icon={<UserX size={21} />}
        title="Account Deletion Requests"
        description="Review customer data erasure requests. GST tax invoices & financial ledgers are safely preserved while all personal data is permanently erased."
        chips={[
          { label: `${stats.pending} Pending`, tone: "warn" },
          { label: `${stats.completed} Completed`, tone: "ok" },
          { label: `${stats.rejected} Rejected`, tone: "bad" },
        ]}
        actions={
          <>
            <Link
              href="/customers"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <ArrowLeft className="size-3.5 text-muted" />
              All Customers
            </Link>
            <button
              type="button"
              onClick={() => void loadRequests(statusFilter)}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`size-3.5 text-muted ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </>
        }
      />

      {/* Statutory Retention Note */}
      <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface p-4 text-[12.5px] text-muted shadow-2xs">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <ShieldCheck className="size-4" />
        </div>
        <div className="space-y-0.5">
          <p className="font-semibold text-ink">Pre-Deletion Safety &amp; GST Compliance Checks</p>
          <p>
            Accounts with open online orders, pending returns, or unverified portal UTR submissions are automatically blocked from erasure until resolved.
          </p>
        </div>
      </div>

      {loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadRequests(statusFilter)}
            className="rounded-lg border border-rose-300 bg-surface px-3 py-1 text-[12px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/60"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Main Card Container */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {/* Filter Tabs + Search Bar */}
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
            {(
              [
                { id: "all", label: "All", count: totalCount },
                { id: "pending", label: "Pending", count: stats.pending },
                { id: "completed", label: "Completed", count: stats.completed },
                { id: "rejected", label: "Rejected", count: stats.rejected },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                    active ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-semibold tabular-nums ${
                      active ? "bg-accent-soft text-accent" : "bg-surface text-muted"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-80">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, phone, email, or reason..."
              className="h-10 w-full rounded-xl border border-line bg-bg/50 pl-9 pr-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
            />
          </div>
        </div>

        {/* Requests List */}
        {loading ? (
          <div className="px-6 py-16 text-center text-muted">
            <RefreshCw className="mx-auto size-5 animate-spin text-muted" />
            <span className="mt-2 block text-[12.5px]">Loading deletion requests...</span>
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-muted">
              <UserX className="size-5" />
            </div>
            <p className="mt-3 text-[14.5px] font-semibold text-ink">No deletion requests found</p>
            <p className="mt-1 text-[12.5px] text-muted">
              {statusFilter === "pending"
                ? "All pending customer account erasure requests have been reviewed."
                : "No customer deletion requests match the selected filter."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-line">
            {filteredRequests.map((req) => {
              const rawBlockers = resolveRequestBlockers(req);
              const blockers = normalizeBlockers(req);
              const isPending = req.status === "pending";
              const isCompleted = req.status === "completed";
              const isRejected = req.status === "rejected";
              const isBusy = busyId === req.id;
              const viaLabel = formatRequestedVia(req.requested_via);
              const isOnlineStore = String(req.requested_via || "").toLowerCase().includes("store");
              const approveDisabled = !blockers.can_delete || isBusy;
              const disabledTip = blockerTooltip(blockers);

              return (
                <div
                  key={req.id}
                  className="p-5 transition-colors hover:bg-surface-muted/25 space-y-4"
                >
                  {/* Top Row: Customer Info + Status + Actions */}
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[15px] font-semibold text-ink">
                          {req.customer_name || "Anonymized Customer"}
                        </h3>

                        {/* Status Badge */}
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                            isPending
                              ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                              : isCompleted
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                                : isRejected
                                  ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                                  : "border-line bg-surface-muted text-muted"
                          }`}
                        >
                          {isPending ? (
                            <Clock className="size-3" />
                          ) : isCompleted ? (
                            <CheckCircle2 className="size-3" />
                          ) : (
                            <XCircle className="size-3" />
                          )}
                          {req.status}
                        </span>

                        {/* Requested Via Badge */}
                        <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted">
                          {isOnlineStore ? <Globe className="size-3" /> : <Store className="size-3" />}
                          {viaLabel}
                        </span>
                      </div>

                      {/* Contact + Requested Date */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted">
                        {req.customer_phone ? (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="size-3.5 text-muted" />
                            {req.customer_phone}
                          </span>
                        ) : null}
                        {req.customer_email ? (
                          <span className="inline-flex items-center gap-1">
                            <Mail className="size-3.5 text-muted" />
                            {req.customer_email}
                          </span>
                        ) : null}
                        {req.requested_at ? (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="size-3.5 text-muted" />
                            Requested {new Date(req.requested_at).toLocaleString("en-IN")}
                          </span>
                        ) : null}
                      </div>

                      {/* Customer Reason */}
                      {req.reason ? (
                        <div className="mt-2 rounded-xl border border-line bg-bg/60 px-3 py-2 text-[12.5px] text-ink">
                          <span className="font-semibold text-muted">Customer reason: </span>
                          {req.reason}
                        </div>
                      ) : null}

                      {/* Review Notes (for completed/rejected) */}
                      {!isPending && (req.review_notes || req.reviewed_at) ? (
                        <div className="mt-2 rounded-xl border border-line bg-surface-muted/40 px-3 py-2 text-[12px] text-muted">
                          {req.reviewed_at ? (
                            <span className="font-medium text-ink">
                              Reviewed {new Date(req.reviewed_at).toLocaleString("en-IN")}
                              {req.review_notes ? " · " : ""}
                            </span>
                          ) : null}
                          {req.review_notes}
                        </div>
                      ) : null}
                    </div>

                    {/* Action Buttons for Pending Requests */}
                    {isPending ? (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <div className="group relative inline-flex">
                          <button
                            type="button"
                            disabled={approveDisabled}
                            onClick={() => void handleApprove(req)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-[12.5px] font-semibold text-white shadow-xs transition hover:bg-rose-700 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Trash2 className="size-3.5" />
                            {isBusy ? "Processing..." : "Approve & Delete Permanently"}
                          </button>
                          {!blockers.can_delete ? (
                            <span
                              role="tooltip"
                              className="pointer-events-none absolute right-0 bottom-full mb-2 z-30 w-72 rounded-lg bg-slate-900 px-3 py-2 text-[11.5px] font-medium leading-snug text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 dark:border dark:border-slate-700 dark:bg-slate-800"
                            >
                              {disabledTip}
                            </span>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReject(req)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle className="size-3.5 text-muted" />
                          Reject
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {/* Live Pre-Deletion Blocker Checklist Pills */}
                  {isPending || rawBlockers ? (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                        Live Pre-Deletion Checklist
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Open Orders */}
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums ${
                            blockers.open_orders_count === 0
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300"
                              : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300"
                          }`}
                        >
                          {blockers.open_orders_count === 0
                            ? "0 Open Orders ✓"
                            : `${blockers.open_orders_count} Open ${blockers.open_orders_count === 1 ? "Order" : "Orders"} ✗`}
                        </span>

                        {/* Open Returns */}
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums ${
                            blockers.open_returns_count === 0
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300"
                              : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300"
                          }`}
                        >
                          {blockers.open_returns_count === 0
                            ? "0 Open Returns ✓"
                            : `${blockers.open_returns_count} Open ${blockers.open_returns_count === 1 ? "Return" : "Returns"} ✗`}
                        </span>

                        {/* Pending UTRs */}
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums ${
                            blockers.pending_utrs_count === 0
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300"
                              : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300"
                          }`}
                        >
                          {blockers.pending_utrs_count === 0
                            ? "0 Pending UTRs ✓"
                            : `${blockers.pending_utrs_count} Pending ${blockers.pending_utrs_count === 1 ? "UTR" : "UTRs"} ✗`}
                        </span>

                        {blockers.pending_refunds_count > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11.5px] font-semibold tabular-nums text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300">
                            {blockers.pending_refunds_count} Pending {blockers.pending_refunds_count === 1 ? "Refund" : "Refunds"} ✗
                          </span>
                        ) : null}

                        {blockers.khata_balance_paise > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11.5px] font-semibold tabular-nums text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300">
                            ₹{(blockers.khata_balance_paise / 100).toFixed(2)} Khata Due ✗
                          </span>
                        ) : null}

                        {isPending && !blockers.can_delete ? (
                          <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="size-3.5 shrink-0" />
                            Resolve highlighted blockers to enable deletion
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
