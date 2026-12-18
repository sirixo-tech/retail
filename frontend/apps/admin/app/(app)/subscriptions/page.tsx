"use client";

import { formatInr } from "@selfx/types";
import {
  ErrorStateBanner,
  HeaderKpiChips,
  PaginationBar,
  StatusBadge,
} from "@selfx/ui";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  Eye,
  Pencil,
  Receipt,
  RefreshCw,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, extractApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

type SubscriptionRow = {
  id: string;
  tenant_id?: string;
  tenant: string;
  tenant_email?: string;
  tenant_slug?: string;
  plan: string;
  plan_code?: string;
  cycle?: string;
  status: string;
  amount_paise: number;
  current_period_start?: string | null;
  current_period_end?: string | null;
  trial_ends_at?: string | null;
  latest_payment_paise?: number | null;
  latest_payment_method?: string | null;
};

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default function SubscriptionsPage() {
  const [rows, setRows] = useState<SubscriptionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const PER_PAGE = 20;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const body = await api<{ data?: SubscriptionRow[] }>("/api/v1/platform/subscriptions");
      setRows(body?.data ?? []);
    } catch (e: unknown) {
      setError(extractApiError(e, "Failed to load subscriptions."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const active = rows.filter((r) => r.status === "active").length;
    const trial = rows.filter((r) => r.status === "trialing" || r.status === "trial").length;
    const pending = rows.filter((r) => r.status === "pending" || r.status === "past_due").length;
    const suspended = rows.filter((r) => r.status === "suspended").length;
    const cancelled = rows.filter((r) => r.status === "cancelled" || r.status === "canceled").length;
    return { active, trial, pending, suspended, cancelled };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter !== "all") {
        if (statusFilter === "trial" && row.status !== "trialing" && row.status !== "trial") return false;
        else if (statusFilter === "pending" && row.status !== "pending" && row.status !== "past_due") return false;
        else if (statusFilter === "cancelled" && row.status !== "cancelled" && row.status !== "canceled") return false;
        else if (!["trial", "pending", "cancelled"].includes(statusFilter) && row.status !== statusFilter) return false;
      }
      if (!q) return true;
      return (
        (row.tenant ?? "").toLowerCase().includes(q) ||
        (row.tenant_email ?? "").toLowerCase().includes(q) ||
        (row.plan ?? "").toLowerCase().includes(q) ||
        (row.tenant_slug ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  const pageRows = useMemo(
    () => filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE),
    [filtered, page],
  );

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        icon={Receipt}
        iconClass="bg-accent text-accent-ink"
        title="Subscriptions"
        subtitle="Monitor and manage all tenant subscriptions, trials, renewals, and billing status."
        pills={
          <HeaderKpiChips
            chips={[
              { label: "active", value: counts.active, tone: "ok", icon: <CheckCircle2 size={12} /> },
              { label: "trial", value: counts.trial, tone: "accent", icon: <Clock size={12} /> },
              { label: "pending", value: counts.pending, tone: "warn", icon: <AlertCircle size={12} /> },
              { label: "suspended", value: counts.suspended, tone: "danger", icon: <Ban size={12} /> },
              { label: "cancelled", value: counts.cancelled, icon: <Ban size={12} /> },
            ]}
          />
        }
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        }
      />

      {error && (
        <ErrorStateBanner
          title="Could not load subscriptions"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {/* Unified Staff-style List Card (Image 6 content) */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-72">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by tenant..."
                className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
              className="h-9.5 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="trial">Trial</option>
              <option value="pending">Pending / Past due</option>
              <option value="suspended">Suspended</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          <span className="text-xs font-medium text-muted tabular-nums">
            {filtered.length} {filtered.length === 1 ? "subscription" : "subscriptions"}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-5 py-3">Store</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Trial ends</th>
                <th className="px-4 py-3">Ends at</th>
                <th className="px-4 py-3">Latest payment</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13px]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-muted">
                    Loading subscriptions...
                  </td>
                </tr>
              ) : pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-muted">
                    No subscriptions match your filter.
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => (
                  <tr key={row.id} className="transition-colors hover:bg-surface-muted/35">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-xs font-semibold text-accent-strong">
                          {(row.tenant || "T").slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">{row.tenant}</p>
                          <p className="truncate text-[11.5px] text-muted">
                            {row.tenant_email || row.tenant_slug || row.id.slice(0, 8)}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <p className="font-semibold text-ink">{row.plan}</p>
                      <p className="text-[11.5px] tabular-nums text-muted">
                        {formatInr(row.amount_paise)} / {row.cycle || "monthly"}
                      </p>
                    </td>

                    <td className="px-4 py-3.5">
                      <StatusBadge status={row.status === "trialing" ? "trial" : row.status} />
                    </td>

                    <td className="px-4 py-3.5 text-muted">{formatDate(row.trial_ends_at)}</td>

                    <td className="px-4 py-3.5 font-medium text-ink">{formatDate(row.current_period_end)}</td>

                    <td className="px-4 py-3.5 tabular-nums text-muted">
                      {row.latest_payment_paise != null
                        ? `${formatInr(row.latest_payment_paise)}${row.latest_payment_method ? ` · ${row.latest_payment_method}` : ""}`
                        : `${formatInr(row.amount_paise)} · ${row.cycle || "monthly"}`}
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          href={`/subscriptions/${row.id}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink transition hover:bg-surface-muted"
                        >
                          <Eye size={13} />
                          <span>View</span>
                        </Link>
                        {row.tenant_id && (
                          <Link
                            href={`/tenants/${row.tenant_id}`}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink transition hover:bg-surface-muted"
                          >
                            <Pencil size={13} />
                            <span>Edit</span>
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-5 pb-4">
          <PaginationBar page={page} perPage={PER_PAGE} total={filtered.length} onPageChange={setPage} />
        </div>
      </div>
    </div>
  );
}
