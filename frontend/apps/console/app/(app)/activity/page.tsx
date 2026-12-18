"use client";

import { DateRangePicker, notify } from "@selfx/ui";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

type ActivityItem = {
  id: string;
  actor_id?: string | null;
  actor_name: string;
  actor_email?: string | null;
  module: string;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  entity_label?: string | null;
  before_values?: Record<string, unknown> | null;
  after_values?: Record<string, unknown> | null;
  status: string;
  severity: string;
  ip_address?: string | null;
  user_agent?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
};

type ApprovalRequest = {
  id: string;
  subject_id: string;
  status: string;
  reason?: string | null;
  requested_by_name?: string | null;
  payload?: { store_name?: string; location_role?: string } | null;
  created_at: string;
};

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function statusPillClass(status: string): string {
  switch (status) {
    case "pending_approval":
      return "bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/60 dark:text-amber-200";
    case "rejected":
    case "failed":
      return "bg-[#FFE4E6] text-[#9F1239] dark:bg-rose-950/60 dark:text-rose-200";
    case "approved":
    case "success":
    default:
      return "bg-[#D1FAE5] text-[#065F46] dark:bg-emerald-950/60 dark:text-emerald-200";
  }
}

function severityPillClass(severity: string): string {
  switch (severity) {
    case "critical":
      return "bg-[#FFE4E6] text-[#9F1239] dark:bg-rose-950/60 dark:text-rose-200";
    case "warning":
      return "bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/60 dark:text-amber-200";
    default:
      return "bg-[#F1EAFE] text-[#5B21B6] dark:bg-violet-950/60 dark:text-violet-200";
  }
}

export default function ActivityLogPage() {
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [modules, setModules] = useState<string[]>([]);
  const [actors, setActors] = useState<Array<{ id: string; name: string; email?: string }>>([]);
  const [meta, setMeta] = useState({ total: 0, page: 1, per_page: 25, last_page: 1 });
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ActivityItem | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  // Filters
  const [q, setQ] = useState("");
  const [moduleFilter, setModuleFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set("page", String(page));
      qs.set("per_page", "25");
      if (q.trim()) qs.set("q", q.trim());
      if (moduleFilter) qs.set("module", moduleFilter);
      if (actorFilter) qs.set("user_id", actorFilter);
      if (statusFilter) qs.set("status", statusFilter);
      if (severityFilter) qs.set("severity", severityFilter);
      if (dateFrom) qs.set("from", dateFrom);
      if (dateTo) qs.set("to", dateTo);

      const [actRes, appRes] = await Promise.all([
        fetch(`/api/v1/activity?${qs.toString()}`, { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/approvals/location-deletions", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
      ]);

      if (actRes.ok) {
        const j = await actRes.json();
        setItems(j?.data?.items ?? []);
        setMeta(j?.data?.meta ?? { total: 0, page: 1, per_page: 25, last_page: 1 });
        setModules(j?.data?.filters?.modules ?? []);
        setActors(j?.data?.filters?.actors ?? []);
      }
      if (appRes && appRes.ok) {
        const a = await appRes.json();
        setApprovals((a?.data?.items ?? []).filter((x: ApprovalRequest) => x.status === "pending"));
      }
    } finally {
      setLoading(false);
    }
  }, [page, q, moduleFilter, actorFilter, statusFilter, severityFilter, dateFrom, dateTo]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [q, moduleFilter, actorFilter, statusFilter, severityFilter, dateFrom, dateTo]);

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
    const qs = new URLSearchParams();
    if (q.trim()) qs.set("q", q.trim());
    if (moduleFilter) qs.set("module", moduleFilter);
    if (actorFilter) qs.set("user_id", actorFilter);
    if (statusFilter) qs.set("status", statusFilter);
    if (severityFilter) qs.set("severity", severityFilter);
    if (dateFrom) qs.set("from", dateFrom);
    if (dateTo) qs.set("to", dateTo);
    window.open(`/api/v1/activity/export?${qs.toString()}`, "_blank", "noopener,noreferrer");
  }

  const hasFilters = Boolean(q || moduleFilter || actorFilter || statusFilter || severityFilter || dateFrom || dateTo);

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-[#F1EAFE] text-[#6D28D9] dark:bg-violet-950/60 dark:text-violet-300">
            <Activity className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-[28px] font-bold leading-tight tracking-tight text-ink">Activity Log</h1>
            <p className="mt-0.5 text-[14px] text-muted">
              Append-only audit trail across warehouses, approvals, GRNs, transfers, POS offline sync, and settings.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-surface-muted"
          >
            <RefreshCw className={`h-4 w-4 text-muted ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#6D28D9] px-4 text-[13px] font-semibold text-white shadow-[0_4px_12px_rgba(109,40,217,0.25)] hover:bg-[#5B21B6]"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Pending Owner Deletion Approvals Banner */}
      {approvals.length > 0 ? (
        <section className="rounded-[18px] border border-amber-300/70 bg-[#FEF3C7]/60 p-5 dark:border-amber-800/60 dark:bg-amber-950/35">
          <div className="flex items-center gap-2 text-[14px] font-bold text-[#92400E] dark:text-amber-300">
            <ShieldAlert className="h-4 w-4" />
            Pending Owner Approvals ({approvals.length})
          </div>
          <div className="mt-3 space-y-2.5">
            {approvals.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-surface p-3.5"
              >
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold text-ink">
                    Delete Location: {req.payload?.store_name || req.subject_id}
                  </p>
                  <p className="text-[12px] text-muted">
                    Requested by {req.requested_by_name || "Staff"} &middot; {req.reason || "Warehouse deletion"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={decidingId === req.id}
                    onClick={() => void decideApproval(req.id, "rejected")}
                    className="inline-flex h-9 cursor-pointer items-center rounded-[10px] border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={decidingId === req.id}
                    onClick={() => void decideApproval(req.id, "approved")}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] bg-rose-600 px-3.5 text-[12.5px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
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

      {/* Filter Bar */}
      <div className="rounded-[18px] border border-line bg-surface p-4 shadow-2xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search action, actor, entity..."
              aria-label="Search activity log"
              className="h-10 w-full rounded-[12px] border border-line bg-surface pr-3 pl-10 text-[13.5px] text-ink outline-none focus:border-[#6D28D9]"
            />
          </div>

          <select
            aria-label="Filter by module"
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#6D28D9]"
          >
            <option value="">All Modules</option>
            {modules.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by user"
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#6D28D9]"
          >
            <option value="">All Users</option>
            {actors.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#6D28D9]"
          >
            <option value="">All Statuses</option>
            <option value="success">Success</option>
            <option value="pending_approval">Pending Approval</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="failed">Failed</option>
          </select>

          <DateRangePicker
            from={dateFrom}
            to={dateTo}
            onChange={({ from, to }) => {
              setDateFrom(from);
              setDateTo(to);
            }}
            placeholder="Date range"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
          <div className="flex items-center gap-2">
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="h-9 rounded-[10px] border border-line bg-surface px-3 text-[12.5px] text-ink outline-none focus:border-[#6D28D9]"
            >
              <option value="">All Severities</option>
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </select>
            {hasFilters ? (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setModuleFilter("");
                  setActorFilter("");
                  setStatusFilter("");
                  setSeverityFilter("");
                  setDateFrom("");
                  setDateTo("");
                }}
                className="h-9 cursor-pointer rounded-[10px] border border-line px-3 text-[12.5px] font-semibold text-muted hover:text-ink"
              >
                Reset
              </button>
            ) : null}
          </div>
          <span className="text-[12.5px] text-muted">
            <strong className="text-ink">{meta.total}</strong> total events
          </span>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-[18px] border border-line bg-surface shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-[13px]">
            <thead className="border-b border-line bg-surface-muted/70 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
              <tr>
                <th className="px-4 py-3.5">When</th>
                <th className="px-4 py-3.5">Actor</th>
                <th className="px-4 py-3.5">Module</th>
                <th className="px-4 py-3.5">Action</th>
                <th className="px-4 py-3.5">Entity</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5">IP</th>
                <th className="px-4 py-3.5 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center text-muted">
                    Loading activity log...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center text-muted">
                    No activity entries match your filters.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.id} className="transition hover:bg-surface-muted/40">
                    <td className="whitespace-nowrap px-4 py-3.5 text-[12.5px] text-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5" />
                        {new Date(row.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-ink">{row.actor_name}</div>
                      {row.actor_email ? <div className="text-[11.5px] text-muted">{row.actor_email}</div> : null}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${severityPillClass(row.severity)}`}>
                        {row.module}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[12px] font-semibold text-ink">{row.action}</td>
                    <td className="px-4 py-3.5 text-ink">
                      {row.entity_label || row.entity_id || "—"}
                    </td>
                    <td className="px-4 py-3.5">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${statusPillClass(row.status)}`}>
                        {row.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 font-mono text-[11.5px] text-muted">
                      {row.ip_address || "—"}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(row)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[10px] border border-line bg-surface px-3 text-[12px] font-semibold text-[#6D28D9] hover:bg-[#F1EAFE] dark:text-violet-300"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {meta.last_page > 1 ? (
          <div className="flex items-center justify-between border-t border-line px-4 py-3 text-[13px] text-muted">
            <span>
              Page <strong className="text-ink">{meta.page}</strong> of <strong className="text-ink">{meta.last_page}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-[10px] border border-line px-3 font-semibold text-ink disabled:opacity-45"
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </button>
              <button
                type="button"
                disabled={meta.page >= meta.last_page}
                onClick={() => setPage((p) => Math.min(meta.last_page, p + 1))}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-[10px] border border-line px-3 font-semibold text-ink disabled:opacity-45"
              >
                Next <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Detail Slide-Over Drawer */}
      {selected ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-xs"
          onClick={() => setSelected(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-xl flex-col overflow-y-auto border-l border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between border-b border-line pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted">{selected.module}</p>
                <h2 className="mt-0.5 font-mono text-[17px] font-bold text-ink">{selected.action}</h2>
                <p className="mt-1 text-[12.5px] text-muted">
                  {selected.actor_name} &middot; {new Date(selected.created_at).toLocaleString("en-IN")}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close detail drawer"
                onClick={() => setSelected(null)}
                className="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border border-line text-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-4 text-[13px]">
              <dl className="grid grid-cols-2 gap-3 rounded-[14px] border border-line bg-surface-muted/40 p-4">
                <div>
                  <dt className="text-[11px] font-bold uppercase text-muted">Entity</dt>
                  <dd className="mt-0.5 font-semibold text-ink">{selected.entity_label || selected.entity_id || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase text-muted">Status</dt>
                  <dd className="mt-0.5 font-semibold capitalize text-ink">{selected.status.replace(/_/g, " ")}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase text-muted">IP Address</dt>
                  <dd className="mt-0.5 font-mono text-[12px] text-ink">{selected.ip_address || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase text-muted">Severity</dt>
                  <dd className="mt-0.5 font-semibold capitalize text-ink">{selected.severity}</dd>
                </div>
              </dl>

              {selected.user_agent ? (
                <div>
                  <p className="text-[11px] font-bold uppercase text-muted">Device / User Agent</p>
                  <p className="mt-1 rounded-[10px] border border-line bg-surface-muted/30 p-2.5 font-mono text-[11.5px] text-muted break-all">
                    {selected.user_agent}
                  </p>
                </div>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-[11px] font-bold uppercase text-muted">Before Values</p>
                  <pre className="mt-1.5 max-h-64 overflow-auto rounded-[12px] border border-line bg-surface-muted/50 p-3 font-mono text-[11.5px] text-ink">
                    {selected.before_values ? JSON.stringify(selected.before_values, null, 2) : "—"}
                  </pre>
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase text-muted">After Values</p>
                  <pre className="mt-1.5 max-h-64 overflow-auto rounded-[12px] border border-line bg-surface-muted/50 p-3 font-mono text-[11.5px] text-ink">
                    {selected.after_values ? JSON.stringify(selected.after_values, null, 2) : "—"}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
