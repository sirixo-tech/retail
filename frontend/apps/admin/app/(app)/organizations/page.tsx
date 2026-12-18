"use client";

import {
  Badge,
  Button,
  ErrorStateBanner,
  HeaderKpiChips,
  PaginationBar,
  notify,
  useBrandConfig,
} from "@selfx/ui";
import {
  Ban,
  Building2,
  Check,
  ExternalLink,
  Eye,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, extractApiError, resolveConsolePath, warmCsrf, type ApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";
import { EntityCard } from "../components/entity-card";

type Organization = {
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
  billing_mode?: "organization_pays" | "vendor_pays" | "hybrid" | string;
  stores_count?: number;
  orders_count?: number;
  items_count?: number;
  members_count?: number;
  gstin?: string;
  created_at: string;
  stores?: {
    id: string;
    name: string;
    code: string;
    city?: string;
    is_active?: boolean;
  }[];
};

export default function OrganizationsPage() {
  const brand = useBrandConfig();
  const [rows, setRows] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "provisioning" | "suspended">("all");
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  // Manage Outlets Drawer
  const [selectedOrg, setSelectedOrg] = useState<Organization | null>(null);
  const [outletDetail, setOutletDetail] = useState<{
    stores: { id: string; name: string; code: string; city?: string; status?: string }[];
    member_tenants: { id: string; name: string; slug: string; status: string; stores_count: number }[];
  } | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setLoadError(null);
    try {
      const body = await api<{ data: Organization[] }>("/api/v1/platform/tenants?kind=organization");
      setRows(body.data || []);
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Failed to load organizations."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function openOutlets(row: Organization) {
    setSelectedOrg(row);
    setOutletDetail(null);
    try {
      const body = await api<{
        data: {
          stores: { id: string; name: string; code: string; city?: string; status?: string }[];
          member_tenants: { id: string; name: string; slug: string; status: string; stores_count: number }[];
        };
      }>(`/api/v1/platform/tenants/${row.id}`);
      setOutletDetail({ stores: body.data.stores ?? [], member_tenants: body.data.member_tenants ?? [] });
    } catch (err) {
      const apiError = err as ApiError;
      notify.error(apiError.error?.message ?? "Could not load outlets.");
    }
  }

  async function toggleStatus(row: Organization) {
    setActingId(row.id);
    try {
      await warmCsrf();
      await api(
        row.status === "active"
          ? `/api/v1/platform/tenants/${row.id}/suspend`
          : `/api/v1/platform/tenants/${row.id}/reactivate`,
        { method: "POST" },
      );
      notify.success(row.status === "active" ? "Organization suspended." : "Organization reactivated.");
      await load();
    } catch (err) {
      const apiError = err as ApiError;
      notify.error(apiError.error?.message ?? "Could not update the organization status.");
    } finally {
      setActingId(null);
    }
  }

  async function retryProvision(row: Organization) {
    setActingId(row.id);
    try {
      await warmCsrf();
      await api(`/api/v1/platform/tenants/${row.id}/provision/retry`, { method: "POST" });
      notify.success("Organization provisioning retry dispatched.");
      await load();
    } catch (err) {
      const apiError = err as ApiError;
      notify.error(apiError.error?.message ?? "Provisioning could not be retried.");
    } finally {
      setActingId(null);
    }
  }

  async function handleImpersonate(org: Organization) {
    try {
      await warmCsrf();
      const body = await api<{ data: { ticket: string } }>(`/api/v1/platform/tenants/${org.id}/impersonate`, {
        method: "POST",
        body: "{}",
      });
      window.location.href = resolveConsolePath(`/impersonate?ticket=${encodeURIComponent(body.data.ticket)}`);
    } catch (err: unknown) {
      const apiError = err as ApiError;
      notify.error(apiError.error?.message ?? "Could not initiate impersonation session for organization");
    }
  }

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      const matchesSearch =
        q === "" ||
        r.name.toLowerCase().includes(q) ||
        r.slug.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        Boolean(r.gstin && r.gstin.toLowerCase().includes(q));

      const matchesStatus = statusFilter === "all" || r.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [rows, searchQuery, statusFilter]);

  const [page, setPage] = useState(1);
  const PER_PAGE = 12;

  useEffect(() => {
    setPage(1);
  }, [searchQuery, statusFilter]);

  const paginatedRows = useMemo(
    () => filteredRows.slice((page - 1) * PER_PAGE, page * PER_PAGE),
    [filteredRows, page],
  );

  const stats = useMemo(() => {
    const total = rows.length;
    const active = rows.filter((r) => r.status === "active").length;
    const suspended = rows.filter((r) => r.status === "suspended").length;
    const removed = rows.filter((r) =>
      ["removed", "archived", "deleted"].includes((r.status || "").toLowerCase()),
    ).length;
    const pending = total - active - suspended - removed;
    return { total, active, suspended, pending, removed };
  }, [rows]);

  return (
    <div className="space-y-5 pb-10">
      <AdminPageHeader
        icon={Building2}
        iconClass="bg-sky-600 text-white"
        title="Organizations"
        subtitle="Corporate groups, multi-branch brand networks, and centralized franchise billing. Open one to manage members, billing, and impersonate the owner."
        pills={
          <HeaderKpiChips
            chips={[
              { label: "total", value: stats.total, icon: <Building2 size={12} /> },
              { label: "active", value: stats.active, tone: "ok", icon: <ShieldCheck size={12} /> },
              { label: "suspended", value: stats.suspended, tone: "danger", icon: <Ban size={12} /> },
              { label: "removed", value: stats.removed, icon: <Trash2 size={12} /> },
            ]}
          />
        }
        actions={
          <Link
            href="/organizations/new"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
          >
            <Plus size={15} />
            Add organization
          </Link>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load organizations"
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
            <Building2 size={16} />
          </div>
          <div>
            <h2 className="text-[14.5px] font-semibold text-ink">Organizations</h2>
            <p className="text-[12.5px] text-muted">
              Approve pending organizations, link retail branches, suspend access, or impersonate the owner to troubleshoot their dashboard.
            </p>
          </div>
        </div>

        {/* Search + Segmented Status Tabs */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-72">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name, slug, GSTIN, email..."
              className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
              {(
                [
                  { id: "all", label: "All", count: stats.total },
                  { id: "active", label: "Active", count: stats.active },
                  { id: "provisioning", label: "Pending", count: stats.pending },
                  { id: "suspended", label: "Suspended", count: stats.suspended },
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
            <Button size="sm" variant="secondary" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            </Button>
          </div>
        </div>

        {/* 3-Column Card Grid */}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {loading ? (
            <div className="col-span-full py-12 text-center text-sm text-muted">Loading organizations...</div>
          ) : paginatedRows.length === 0 ? (
            <div className="col-span-full py-12 text-center text-sm text-muted">
              No organizations found matching your search.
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
              const billingBadge =
                row.billing_mode === "vendor_pays"
                  ? "Stores pay"
                  : row.billing_mode === "hybrid"
                    ? "Hybrid"
                    : "Org pays";

              return (
                <EntityCard
                  key={row.id}
                  kind="organization"
                  name={row.name}
                  slug={row.slug}
                  status={row.status}
                  typeLabel={`Organization${row.legal_name ? ` · ${row.legal_name}` : ""}`}
                  planName={row.plan || "No plan"}
                  planCycle={row.plan ? cycleLabel : undefined}
                  planBadge={billingBadge}
                  stats={[
                    { label: "Branches", value: row.stores_count ?? 0 },
                    { label: "Orders", value: row.orders_count ?? 0 },
                    { label: "Members", value: row.members_count ?? 0 },
                  ]}
                  ownerEmail={row.email}
                  actions={
                    <>
                      <Link
                        href={`/organizations/${row.id}`}
                        title="View organization"
                        aria-label={`View ${row.name}`}
                        className="inline-flex size-8 items-center justify-center rounded-lg border border-indigo-200/70 bg-indigo-50/70 text-indigo-600 transition hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300"
                      >
                        <Eye size={14} />
                      </Link>
                      <a
                        href={`/org/${row.slug}`}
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
                        onClick={() => void handleImpersonate(row)}
                        title="Impersonate owner"
                        aria-label={`Impersonate ${row.name}`}
                        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-amber-200/70 bg-amber-50/70 text-amber-700 transition hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                      >
                        <UserRound size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void openOutlets(row)}
                        title="Inspect outlets"
                        aria-label={`Inspect ${row.name} outlets`}
                        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-violet-200/70 bg-violet-50/70 text-violet-600 transition hover:bg-violet-100 dark:border-violet-900/60 dark:bg-violet-950/40 dark:text-violet-300"
                      >
                        <Layers size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void retryProvision(row)}
                        title="Retry provisioning"
                        aria-label={`Retry provisioning for ${row.name}`}
                        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface-muted text-muted transition hover:text-ink disabled:opacity-50"
                      >
                        <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void toggleStatus(row)}
                        title={active ? "Suspend organization" : "Reactivate organization"}
                        aria-label={active ? `Suspend ${row.name}` : `Reactivate ${row.name}`}
                        className={`inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border transition disabled:opacity-50 ${
                          active
                            ? "border-rose-200/70 bg-rose-50/70 text-rose-600 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                            : "border-emerald-200/70 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                        }`}
                      >
                        {active ? <Ban size={14} /> : <Check size={14} />}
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

      {/* Outlets Drawer */}
      {selectedOrg ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
          <div className="fixed inset-0" onClick={() => setSelectedOrg(null)} />
          <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-line bg-surface shadow-2xl animate-in slide-in-from-right duration-200">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2.5">
                <Building2 size={18} className="text-accent" />
                <div>
                  <h3 className="text-sm font-semibold text-ink">{selectedOrg.name} Outlets</h3>
                  <p className="text-xs text-muted">Retail branches, POS counters, and warehouse hubs</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrg(null)}
                aria-label="Close outlets drawer"
                className="cursor-pointer rounded-lg p-1 text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="rounded-xl border border-line bg-surface-muted p-4 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-muted">Corporate Name:</span>
                  <span className="font-semibold text-ink text-right">{selectedOrg.legal_name || selectedOrg.name}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted">GSTIN Registration:</span>
                  <span className="font-mono text-ink">{selectedOrg.gstin || "Unregistered"}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted">Directory Hub:</span>
                  <span className="font-mono font-semibold text-accent">
                    {brand.storefront_domain}/org/{selectedOrg.slug}
                  </span>
                </div>
              </div>

              <div>
                <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted">
                  Linked outlets and member stores
                </h4>
                {!outletDetail ? (
                  <p className="text-xs text-muted">Loading outlets...</p>
                ) : outletDetail.stores.length === 0 && outletDetail.member_tenants.length === 0 ? (
                  <p className="text-xs text-muted">No branches or member stores yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {outletDetail.stores.map((store) => (
                      <div key={store.id} className="rounded-xl border border-line bg-surface p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-ink">{store.name}</span>
                          <Badge tone={store.status === "active" ? "ok" : "neutral"}>{store.status || "store"}</Badge>
                        </div>
                        <p className="mt-1 text-[11px] text-muted">
                          Code: {store.code}
                          {store.city ? ` · ${store.city}` : ""}
                        </p>
                      </div>
                    ))}
                    {outletDetail.member_tenants.map((member) => (
                      <Link
                        key={member.id}
                        href={`/tenants/${member.id}`}
                        className="block rounded-xl border border-line bg-surface p-3.5 transition hover:border-accent/40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-ink">{member.name}</span>
                          <Badge tone={member.status === "active" ? "ok" : "neutral"}>{member.status}</Badge>
                        </div>
                        <p className="mt-1 text-[11px] text-muted">
                          {member.slug} · {member.stores_count} locations
                        </p>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-line bg-surface-muted/40 p-4">
              <Button
                className="w-full justify-center gap-1.5"
                onClick={() => {
                  const target = selectedOrg;
                  setSelectedOrg(null);
                  void handleImpersonate(target);
                }}
              >
                <ShieldCheck size={14} />
                Impersonate to Configure Branches
              </Button>
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
