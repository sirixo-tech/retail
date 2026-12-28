"use client";

import { formatDateTimeIST, parseServerDate } from "@selfx/types";
import { DateRangePicker, StatusBadge, notify } from "@selfx/ui";
import {
  Activity,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Download,
  FileDiff,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  activityStatusBadgeProps,
  humanizeAction,
  humanizeChannel,
  humanizeModule,
  severityBadgeProps,
  type ActivityRow,
} from "./activity-helpers";

type ApprovalRequest = {
  id: string;
  subject_id: string;
  status: string;
  reason?: string | null;
  requested_by_name?: string | null;
  payload?: { store_name?: string; location_role?: string } | null;
  created_at: string;
};

type ActivitySummary = {
  total: number;
  settings_changes: number;
  financial_events: number;
  critical_events: number;
};

type StoreOption = {
  id: string;
  name: string;
  code?: string | null;
};

const QUICK_MODULE_CHIPS: Array<{ key: string; label: string }> = [
  { key: "", label: "All" },
  { key: "settings", label: "Settings" },
  { key: "orders", label: "Orders" },
  { key: "pos", label: "POS" },
  { key: "inventory", label: "Inventory" },
  { key: "staff_hrm", label: "Staff & HRM" },
  { key: "payments", label: "Payments" },
];

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export default function SettingsActivityLogPage() {
  const router = useRouter();
  const [items, setItems] = useState<ActivityRow[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [modules, setModules] = useState<string[]>([]);
  const [actors, setActors] = useState<Array<{ id: string; name: string; email?: string }>>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [channels, setChannels] = useState<string[]>([]);
  const [summary, setSummary] = useState<ActivitySummary>({
    total: 0,
    settings_changes: 0,
    financial_events: 0,
    critical_events: 0,
  });
  const [meta, setMeta] = useState({ total: 0, page: 1, per_page: 25, last_page: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  // Filters
  const [q, setQ] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [storeFilter, setStoreFilter] = useState("");
  const [channelFilter, setChannelFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const buildBaseQuery = useCallback(
    (overrideModule?: string, pageNum?: number, perPageNum?: number) => {
      const qs = new URLSearchParams();
      if (pageNum !== undefined) qs.set("page", String(pageNum));
      if (perPageNum !== undefined) qs.set("per_page", String(perPageNum));
      if (q.trim()) qs.set("q", q.trim());
      const mod = overrideModule !== undefined ? overrideModule : moduleFilter;
      if (mod && mod !== "staff_hrm") qs.set("module", mod);
      if (actorFilter) qs.set("user_id", actorFilter);
      if (storeFilter) qs.set("store_id", storeFilter);
      if (channelFilter) qs.set("channel", channelFilter);
      if (statusFilter) qs.set("status", statusFilter);
      if (severityFilter) qs.set("severity", severityFilter);
      if (dateFrom) qs.set("from", dateFrom);
      if (dateTo) qs.set("to", dateTo);
      return qs;
    },
    [q, moduleFilter, actorFilter, storeFilter, channelFilter, statusFilter, severityFilter, dateFrom, dateTo],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const approvalsPromise = fetch("/api/v1/approvals/location-deletions", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }).catch(() => null);

      if (moduleFilter === "staff_hrm") {
        // Combine both `staff` and `hrm` modules seamlessly into one chronological stream.
        const qsStaff = buildBaseQuery("staff", 1, Math.min(100, page * 25));
        const qsHrm = buildBaseQuery("hrm", 1, Math.min(100, page * 25));
        const [staffRes, hrmRes, appRes] = await Promise.all([
          fetch(`/api/v1/activity?${qsStaff.toString()}`, { credentials: "include", headers: { Accept: "application/json" } }),
          fetch(`/api/v1/activity?${qsHrm.toString()}`, { credentials: "include", headers: { Accept: "application/json" } }),
          approvalsPromise,
        ]);

        if (!staffRes.ok && !hrmRes.ok) {
          const errBody = await staffRes.json().catch(() => null);
          setError(errBody?.error?.message || "Could not load activity log.");
          setItems([]);
          return;
        }

        const staffJson = staffRes.ok ? await staffRes.json() : null;
        const hrmJson = hrmRes.ok ? await hrmRes.json() : null;
        const combined: ActivityRow[] = [
          ...(staffJson?.data?.items ?? []),
          ...(hrmJson?.data?.items ?? []),
        ].sort((a, b) => {
          const ta = parseServerDate(a.created_at)?.getTime() ?? 0;
          const tb = parseServerDate(b.created_at)?.getTime() ?? 0;
          return tb - ta;
        });

        const totalCombined =
          Number(staffJson?.data?.meta?.total ?? 0) + Number(hrmJson?.data?.meta?.total ?? 0);
        const start = (page - 1) * 25;
        setItems(combined.slice(start, start + 25));
        setMeta({
          total: totalCombined,
          page,
          per_page: 25,
          last_page: Math.max(1, Math.ceil(totalCombined / 25)),
        });

        const s1 = staffJson?.data?.summary ?? {};
        const s2 = hrmJson?.data?.summary ?? {};
        setSummary({
          total: totalCombined,
          settings_changes: Number(s1.settings_changes ?? 0) + Number(s2.settings_changes ?? 0),
          financial_events: Number(s1.financial_events ?? 0) + Number(s2.financial_events ?? 0),
          critical_events: Number(s1.critical_events ?? 0) + Number(s2.critical_events ?? 0),
        });

        const filtersSrc = staffJson?.data?.filters ?? hrmJson?.data?.filters;
        if (filtersSrc) {
          setModules(filtersSrc.modules ?? []);
          setActors(filtersSrc.actors ?? []);
          setStores(filtersSrc.stores ?? []);
          setChannels(filtersSrc.channels ?? []);
        }

        if (appRes && appRes.ok) {
          const a = await appRes.json();
          setApprovals((a?.data?.items ?? []).filter((x: ApprovalRequest) => x.status === "pending"));
        }
        return;
      }

      const qs = buildBaseQuery(undefined, page, 25);
      const [actRes, appRes] = await Promise.all([
        fetch(`/api/v1/activity?${qs.toString()}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        approvalsPromise,
      ]);

      if (actRes.ok) {
        const j = await actRes.json();
        setItems(j?.data?.items ?? []);
        setMeta(j?.data?.meta ?? { total: 0, page: 1, per_page: 25, last_page: 1 });
        setSummary(
          j?.data?.summary ?? {
            total: j?.data?.meta?.total ?? 0,
            settings_changes: 0,
            financial_events: 0,
            critical_events: 0,
          },
        );
        setModules(j?.data?.filters?.modules ?? []);
        setActors(j?.data?.filters?.actors ?? []);
        setStores(j?.data?.filters?.stores ?? []);
        setChannels(j?.data?.filters?.channels ?? []);
      } else {
        const errBody = await actRes.json().catch(() => null);
        setError(errBody?.error?.message || "Failed to load activity log.");
      }

      if (appRes && appRes.ok) {
        const a = await appRes.json();
        setApprovals((a?.data?.items ?? []).filter((x: ApprovalRequest) => x.status === "pending"));
      }
    } catch {
      setError("Network error while loading activity log.");
    } finally {
      setLoading(false);
    }
  }, [buildBaseQuery, moduleFilter, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [q, moduleFilter, actorFilter, storeFilter, channelFilter, statusFilter, severityFilter, dateFrom, dateTo]);

  async function decideApproval(approvalId: string, decision: "approved" | "rejected") {
    setDecidingId(approvalId);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/approvals/location-deletions/${approvalId}/decide`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({ decision }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`Deletion request ${decision}.`);
        await load();
      } else {
        notify.error(body?.error?.message || "Could not process approval decision.");
      }
    } finally {
      setDecidingId(null);
    }
  }

  function exportCsv() {
    const qs = buildBaseQuery(moduleFilter === "staff_hrm" ? "" : undefined);
    window.open(`/api/v1/activity/export?${qs.toString()}`, "_blank", "noopener,noreferrer");
  }

  const hasFilters = Boolean(
    q || moduleFilter || actorFilter || storeFilter || channelFilter || statusFilter || severityFilter || dateFrom || dateTo,
  );

  function resetFilters() {
    setQ("");
    setModuleFilter("");
    setActorFilter("");
    setStoreFilter("");
    setChannelFilter("");
    setStatusFilter("");
    setSeverityFilter("");
    setDateFrom("");
    setDateTo("");
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Breadcrumb + Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent">
            <Activity className="h-5 w-5" />
          </span>
          <div>
            <nav aria-label="Breadcrumb" className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted">
              <Link href="/settings" className="transition hover:text-ink">
                Settings
              </Link>
              <span>/</span>
              <span className="font-semibold text-ink">Activity Log</span>
            </nav>
            <h1 className="text-2xl font-bold leading-tight tracking-tight text-ink">Activity Log</h1>
            <p className="mt-0.5 text-sm text-muted">
              Append-only audit trail across settings, orders, POS registers, inventory, staff, and security events (IST).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            <RefreshCw className={`h-4 w-4 text-muted ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Activity className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">Total Events</p>
            <p className="num mt-0.5 text-xl font-bold tracking-tight text-ink">
              {new Intl.NumberFormat("en-IN").format(summary.total)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setModuleFilter(moduleFilter === "settings" ? "" : "settings")}
          className={`flex cursor-pointer items-center gap-3.5 rounded-2xl border p-4 text-left shadow-2xs transition ${
            moduleFilter === "settings"
              ? "border-accent bg-accent-soft/40"
              : "border-line bg-surface hover:border-accent/40"
          }`}
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
            <Settings className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">Settings Changes</p>
            <p className="num mt-0.5 text-xl font-bold tracking-tight text-ink">
              {new Intl.NumberFormat("en-IN").format(summary.settings_changes)}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
            <CreditCard className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">Financial &amp; POS</p>
            <p className="num mt-0.5 text-xl font-bold tracking-tight text-ink">
              {new Intl.NumberFormat("en-IN").format(summary.financial_events)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSeverityFilter(severityFilter === "critical" ? "" : "critical")}
          className={`flex cursor-pointer items-center gap-3.5 rounded-2xl border p-4 text-left shadow-2xs transition ${
            severityFilter === "critical"
              ? "border-rose-400 bg-rose-50/60 dark:border-rose-700 dark:bg-rose-950/40"
              : "border-line bg-surface hover:border-rose-300 dark:hover:border-rose-800"
          }`}
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300">
            <ShieldAlert className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">Critical / Security</p>
            <p className="num mt-0.5 text-xl font-bold tracking-tight text-ink">
              {new Intl.NumberFormat("en-IN").format(summary.critical_events)}
            </p>
          </div>
        </button>
      </div>

      {/* Pending Owner Deletion Approvals Banner */}
      {approvals.length > 0 ? (
        <section className="rounded-2xl border border-amber-300/70 bg-amber-50/70 p-5 dark:border-amber-800/60 dark:bg-amber-950/35">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-900 dark:text-amber-300">
            <ShieldAlert className="h-4 w-4" />
            Pending Owner Approvals ({approvals.length})
          </div>
          <div className="mt-3 space-y-2.5">
            {approvals.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3.5"
              >
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold text-ink">
                    Delete Location: {req.payload?.store_name || req.subject_id}
                  </p>
                  <p className="text-xs text-muted">
                    Requested by {req.requested_by_name || "Staff"} &middot; {req.reason || "Warehouse deletion"} &middot;{" "}
                    {formatDateTimeIST(req.created_at)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={decidingId === req.id}
                    onClick={() => void decideApproval(req.id, "rejected")}
                    className="inline-flex h-9 cursor-pointer items-center rounded-lg border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={decidingId === req.id}
                    onClick={() => void decideApproval(req.id, "approved")}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Quick Module Chips + Filter Bar */}
      <div className="space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_MODULE_CHIPS.map((chip) => {
            const active =
              moduleFilter === chip.key ||
              (chip.key === "staff_hrm" && (moduleFilter === "staff" || moduleFilter === "hrm"));
            return (
              <button
                key={chip.key || "all"}
                type="button"
                onClick={() => setModuleFilter(chip.key)}
                className={`inline-flex h-8 cursor-pointer items-center rounded-full border px-3.5 text-xs font-semibold transition ${
                  active
                    ? "border-accent bg-accent text-accent-ink shadow-2xs"
                    : "border-line bg-surface text-ink-2 hover:bg-surface-muted hover:text-ink"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-line/70 pt-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search action, actor, entity, request ID..."
              aria-label="Search activity log"
              className="h-10 w-full rounded-xl border border-line bg-surface pr-3 pl-10 text-[13px] text-ink outline-none focus:border-accent"
            />
          </div>

          <select
            aria-label="Filter by module"
            value={moduleFilter === "staff_hrm" ? "" : moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="h-10 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="">All Modules</option>
            {modules.map((m) => (
              <option key={m} value={m}>
                {humanizeModule(m)}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by branch or store"
            value={storeFilter}
            onChange={(e) => setStoreFilter(e.target.value)}
            className="h-10 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="">All Branches / Stores</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="h-10 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="">All Severities</option>
            <option value="info">Info</option>
            <option value="warning">Warning</option>
            <option value="critical">Critical</option>
          </select>

          <DateRangePicker
            from={dateFrom}
            to={dateTo}
            onChange={({ from, to }) => {
              setDateFrom(from);
              setDateTo(to);
            }}
            placeholder="IST Date range"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <SlidersHorizontal className="h-3.5 w-3.5 text-muted" />
            <select
              aria-label="Filter by actor"
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              className="h-8.5 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">All Actors</option>
              {actors.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by channel"
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="h-8.5 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">All Channels</option>
              {channels.map((ch) => (
                <option key={ch} value={ch}>
                  {humanizeChannel(ch)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8.5 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">All Statuses</option>
              <option value="success">Success</option>
              <option value="pending_approval">Pending Approval</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="failed">Failed</option>
            </select>

            {hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="h-8.5 cursor-pointer rounded-lg border border-line px-3 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                Reset filters
              </button>
            ) : null}
          </div>

          <span className="text-xs text-muted">
            Showing <strong className="text-ink">{items.length}</strong> of{" "}
            <strong className="text-ink">{new Intl.NumberFormat("en-IN").format(meta.total)}</strong> events
          </span>
        </div>
      </div>

      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-[13px]">
            <thead className="border-b border-line bg-surface-muted/70 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
              <tr>
                <th className="px-4 py-3.5">Timestamp (IST)</th>
                <th className="px-4 py-3.5">Actor</th>
                <th className="px-4 py-3.5">Action &amp; Entity</th>
                <th className="px-4 py-3.5">Store / Channel</th>
                <th className="px-4 py-3.5">Changes</th>
                <th className="px-4 py-3.5">Severity / Status</th>
                <th className="px-4 py-3.5 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center text-muted">
                    Loading activity log...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center text-muted">
                    No activity entries match your filters.
                  </td>
                </tr>
              ) : (
                items.map((row) => {
                  const sev = severityBadgeProps(row.severity);
                  const st = activityStatusBadgeProps(row.status);
                  const diffCount = Number(row.changed_fields_count ?? 0);
                  return (
                    <tr
                      key={row.id}
                      onClick={() => router.push(`/settings/activity/${row.id}`)}
                      className="cursor-pointer transition hover:bg-surface-muted/50"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted">
                        <span className="inline-flex items-center gap-1.5 font-medium text-ink-2">
                          <Clock className="h-3.5 w-3.5 shrink-0 text-muted" />
                          {formatDateTimeIST(row.created_at)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-ink">{row.actor_name || "System"}</span>
                          {row.actor_role ? (
                            <span className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-semibold capitalize text-ink-2">
                              {row.actor_role.replace(/_/g, " ")}
                            </span>
                          ) : null}
                        </div>
                        {row.actor_email ? (
                          <div className="mt-0.5 text-[11.5px] text-muted">{row.actor_email}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{humanizeAction(row.action)}</span>
                          <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                            {humanizeModule(row.module)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                          <span className="font-mono">{row.action}</span>
                          {row.entity_label || row.entity_id ? (
                            <>
                              <span>&middot;</span>
                              <span className="max-w-[260px] truncate text-ink-2">
                                {row.entity_label || row.entity_id}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-col gap-1">
                          {row.store_name ? (
                            <span className="inline-flex w-fit items-center gap-1 rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-medium text-ink-2">
                              <Building2 className="h-3 w-3 text-muted" />
                              {row.store_name}
                            </span>
                          ) : (
                            <span className="text-xs text-muted">Tenant-wide</span>
                          )}
                          {row.channel ? (
                            <span className="text-[11px] text-muted">{humanizeChannel(row.channel)}</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        {diffCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
                            <FileDiff className="h-3 w-3" />
                            {diffCount} {diffCount === 1 ? "field changed" : "fields changed"}
                          </span>
                        ) : (
                          <span className="text-xs text-muted">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={sev.status} label={sev.label} />
                          {row.status && row.status !== "success" ? (
                            <StatusBadge status={st.status} label={st.label} />
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right">
                        <Link
                          href={`/settings/activity/${row.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-accent transition hover:border-accent/40 hover:bg-accent-soft"
                        >
                          Inspect
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {meta.last_page > 1 ? (
          <div className="flex items-center justify-between border-t border-line px-4 py-3 text-[13px] text-muted">
            <span>
              Page <strong className="text-ink">{meta.page}</strong> of{" "}
              <strong className="text-ink">{meta.last_page}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg border border-line px-3 font-semibold text-ink hover:bg-surface-muted disabled:opacity-45"
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </button>
              <button
                type="button"
                disabled={meta.page >= meta.last_page}
                onClick={() => setPage((p) => Math.min(meta.last_page, p + 1))}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg border border-line px-3 font-semibold text-ink hover:bg-surface-muted disabled:opacity-45"
              >
                Next <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
