"use client";

import {
  ErrorStateBanner,
  HeaderKpiChips,
  PaginationBar,
  confirmAction,
  notify,
} from "@selfx/ui";
import {
  Ban,
  Check,
  ExternalLink,
  Eye,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  UserCheck,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, extractApiError, resolveConsolePath, warmCsrf, type ApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";
import { EntityCard } from "../components/entity-card";

type Tenant = {
  id: string;
  name: string;
  legal_name?: string;
  email: string;
  slug: string;
  domain: string;
  status: string;
  kind?: string;
  plan: string | null;
  plan_cycle?: string | null;
  stores_count?: number;
  orders_count?: number;
  items_count?: number;
  members_count?: number;
  provision_status?: string;
  phone?: string | null;
  gstin?: string;
  created_at: string;
};

export default function TenantsPage() {
  const [rows, setRows] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setLoadError(null);
    try {
      const body = await api<{ data: Tenant[] }>("/api/v1/platform/tenants");
      setRows(body.data ?? []);
    } catch (err) {
      setLoadError(extractApiError(err, "Failed to load stores."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function toggleStatus(row: Tenant) {
    setActingId(row.id);
    try {
      await warmCsrf();
      await api(
        row.status === "active"
          ? `/api/v1/platform/tenants/${row.id}/suspend`
          : `/api/v1/platform/tenants/${row.id}/reactivate`,
        { method: "POST" },
      );
      notify.success(
        row.status === "active"
          ? "Store account suspended."
          : row.status === "pending_approval"
            ? "Store approved."
            : "Store account reactivated.",
      );
      await load();
    } catch (err) {
      const apiError = err as ApiError;
      notify.error(apiError.error?.message ?? "Could not update the account status.");
    } finally {
      setActingId(null);
    }
  }

  async function retryProvision(row: Tenant) {
    setActingId(row.id);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${row.id}/provision/retry`, { method: "POST" });
      notify.success("Provisioning retry dispatched successfully.");
      await load();
    } catch (err) {
      const apiError = err as ApiError;
      notify.error(apiError.error?.message ?? "Provisioning could not be retried.");
    } finally {
      setActingId(null);
    }
  }

  async function archiveTenant(row: Tenant) {
    const confirmed = await confirmAction({
      title: "Archive store account?",
      message: `Archive ${row.name}? The storefront will stop and the address can be reused.`,
      confirmLabel: "Archive",
      tone: "danger",
    });
    if (!confirmed) return;
    setActingId(row.id);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${row.id}`, { method: "DELETE" });
      notify.success("Store account archived successfully.");
      await load();
    } catch (err) {
      const apiError = err as ApiError;
      notify.error(apiError.error?.message ?? "Could not archive this account.");
    } finally {
      setActingId(null);
    }
  }

  async function viewStore(id: string) {
    try {
      await warmCsrf();
      const body = await api<{ data: { ticket: string } }>(`/api/v1/platform/tenants/${id}/impersonate`, {
        method: "POST",
        body: "{}",
      });
      window.location.href = resolveConsolePath(`/impersonate#ticket=${encodeURIComponent(body.data.ticket)}`);
    } catch (err) {
      const body = err as ApiError;
      notify.error(body.error?.message ?? "Could not open that store.");
    }
  }

  const storeRows = useMemo(() => rows.filter((row) => row.kind !== "organization"), [rows]);

  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "pending" | "suspended" | "removed">("all");
  const [planFilter, setPlanFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const PER_PAGE = 12;

  const uniquePlans = useMemo(() => {
    const set = new Set<string>();
    for (const r of storeRows) {
      if (r.plan) set.add(r.plan);
    }
    return Array.from(set).sort();
  }, [storeRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return storeRows.filter((row) => {
      const norm = (row.status || "").toLowerCase();
      const isRemoved = norm === "removed" || norm === "archived" || norm === "deleted";
      const isPending = norm !== "active" && norm !== "suspended" && !isRemoved;
      if (statusFilter === "active" && norm !== "active") return false;
      if (statusFilter === "suspended" && norm !== "suspended") return false;
      if (statusFilter === "pending" && !isPending) return false;
      if (statusFilter === "removed" && !isRemoved) return false;
      if (planFilter !== "all" && (row.plan || "") !== planFilter) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.email.toLowerCase().includes(q) ||
        row.slug.toLowerCase().includes(q) ||
        row.domain.toLowerCase().includes(q) ||
        (row.legal_name && row.legal_name.toLowerCase().includes(q))
      );
    });
  }, [storeRows, searchQuery, statusFilter, planFilter]);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, statusFilter, planFilter]);

  const paginatedRows = useMemo(
    () => filteredRows.slice((page - 1) * PER_PAGE, page * PER_PAGE),
    [filteredRows, page],
  );

  const stats = useMemo(() => {
    const active = storeRows.filter((row) => row.status === "active").length;
    const suspended = storeRows.filter((row) => row.status === "suspended").length;
    const removed = storeRows.filter((row) =>
      ["removed", "archived", "deleted"].includes((row.status || "").toLowerCase()),
    ).length;
    const pending = storeRows.length - active - suspended - removed;
    return { total: storeRows.length, active, suspended, pending, removed };
  }, [storeRows]);

  return (
    <div className="space-y-5 pb-10">
      <AdminPageHeader
        icon={Store}
        iconClass="bg-emerald-600 text-white"
        title="Stores"
        subtitle="All retail stores on your platform. Open one to change its plan, manage locations, or view billing."
        pills={
          <HeaderKpiChips
            chips={[
              { label: "total", value: stats.total, icon: <Store size={12} /> },
              { label: "active", value: stats.active, tone: "ok", icon: <ShieldCheck size={12} /> },
              { label: "suspended", value: stats.suspended, tone: "danger", icon: <Ban size={12} /> },
              { label: "removed", value: stats.removed, icon: <Trash2 size={12} /> },
            ]}
          />
        }
        actions={
          <>
            <Link
              href="/impersonation-logs"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <UserCheck size={14} className="text-muted" />
              Impersonation logs
            </Link>
            <Link
              href="/tenants/new"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
            >
              <Plus size={15} />
              Add store
            </Link>
          </>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load stores"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {/* Main White Container Card */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-5">
        <div className="flex items-start gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted/60 text-muted">
            <Store size={16} />
          </div>
          <div>
            <h2 className="text-[14.5px] font-semibold text-ink">Stores</h2>
            <p className="text-[12.5px] text-muted">
              Filter by status to review pending sign-ups, open a store to change its plan or trial, and use impersonate to sign in as the owner.
            </p>
          </div>
        </div>

        {/* Search + Segmented Status Tabs + Plan Filter */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-64">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name or slug"
              className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
            {(
              [
                { id: "all", label: "All", count: stats.total },
                { id: "active", label: "Active", count: stats.active },
                { id: "pending", label: "Pending", count: stats.pending },
                { id: "suspended", label: "Suspended", count: stats.suspended },
                { id: "removed", label: "Removed", count: stats.removed },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium transition ${
                  statusFilter === tab.id
                    ? "bg-surface font-semibold text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                <span>{tab.label}</span>
                <span className="rounded-md bg-surface-muted px-1.5 py-0.2 text-[11px] font-semibold text-muted tabular-nums">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <select
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value)}
            aria-label="Filter by plan"
            className="h-9.5 cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="all">All plans</option>
            {uniquePlans.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        {/* 3-Column Card Grid */}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {loading ? (
            <div className="col-span-full py-12 text-center text-sm text-muted">Loading store registry...</div>
          ) : paginatedRows.length === 0 ? (
            <div className="col-span-full py-12 text-center text-sm text-muted">
              No stores match your search or filter.
            </div>
          ) : (
            paginatedRows.map((row) => {
              const active = row.status === "active";
              const busy = actingId === row.id;
              const cycleLabel =
                row.plan_cycle === "annual" || row.plan_cycle === "yearly"
                  ? "yearly"
                  : row.plan_cycle === "quarterly"
                    ? "quarterly"
                    : "monthly";

              return (
                <EntityCard
                  key={row.id}
                  kind={row.kind === "organization" ? "organization" : "tenant"}
                  name={row.name}
                  slug={row.slug}
                  status={row.status}
                  typeLabel={`${row.kind === "organization" ? "Organization" : "Standalone"}${row.legal_name ? ` · ${row.legal_name}` : ""}`}
                  planName={row.plan || "No plan"}
                  planCycle={row.plan ? cycleLabel : undefined}
                  stats={[
                    { label: "Locations", value: row.stores_count ?? 0 },
                    { label: "Items", value: row.items_count ?? 0 },
                    { label: "Orders", value: row.orders_count ?? 0 },
                  ]}
                  ownerEmail={row.email}
                  actions={
                    <>
                      <Link
                        href={row.kind === "organization" ? `/organizations/${row.id}` : `/tenants/${row.id}`}
                        title="View details"
                        aria-label={`View ${row.name}`}
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-indigo-200/70 bg-indigo-50/70 text-indigo-600 transition hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300"
                      >
                        <Eye size={14} />
                      </Link>
                      <a
                        href={row.kind === "organization" ? `/org/${row.slug}` : `/store/${row.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Open storefront"
                        aria-label={`Open ${row.name} storefront`}
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-sky-200/70 bg-sky-50/70 text-sky-600 transition hover:bg-sky-100 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300"
                      >
                        <ExternalLink size={14} />
                      </a>
                      <button
                        type="button"
                        onClick={() => void viewStore(row.id)}
                        title="Impersonate owner"
                        aria-label={`Impersonate ${row.name}`}
                        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-amber-200/70 bg-amber-50/70 text-amber-700 transition hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                      >
                        <UserRound size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void retryProvision(row)}
                        title="Retry provisioning"
                        aria-label={`Retry provisioning for ${row.name}`}
                        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-violet-200/70 bg-violet-50/70 text-violet-600 transition hover:bg-violet-100 disabled:opacity-50 dark:border-violet-900/60 dark:bg-violet-950/40 dark:text-violet-300"
                      >
                        <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void toggleStatus(row)}
                        title={
                          active
                            ? "Suspend store"
                            : row.status === "pending_approval"
                              ? "Approve store"
                              : "Reactivate store"
                        }
                        aria-label={active ? `Suspend ${row.name}` : `Reactivate ${row.name}`}
                        className={`inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border transition disabled:opacity-50 ${
                          active
                            ? "border-rose-200/70 bg-rose-50/70 text-rose-600 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                            : "border-emerald-200/70 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                        }`}
                      >
                        {active ? <Ban size={14} /> : <Check size={14} />}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void archiveTenant(row)}
                        title="Archive store"
                        aria-label={`Archive ${row.name}`}
                        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200/70 bg-rose-50/70 text-rose-600 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  }
                />
              );
            })
          )}
        </div>

        <PaginationBar
          page={page}
          perPage={PER_PAGE}
          total={filteredRows.length}
          onPageChange={setPage}
        />
      </div>
    </div>
  );
}
