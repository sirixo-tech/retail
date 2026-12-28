"use client";

import { formatDateTimeIST, formatTimeIST } from "@selfx/types";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  RefreshCw,
  Search,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, warmCsrf } from "../../lib/api";
import { AdminPageHeader, AdminStatTile } from "../admin-ui";

type HealthCheck = { ok: boolean };
type HealthResponse = { status: string; checks: Record<string, HealthCheck> };

type LogEntry = {
  id: string;
  level: string;
  source: string;
  action: string;
  message: string;
  actor_kind: string;
  actor_id: string | null;
  ip: string | null;
  status: string;
  created_at: string;
  response_excerpt?: string | null;
  status_code?: number;
  duration_ms?: number;
};

type LogStats = {
  total: number;
  unresolved: number;
  critical: number;
  last_24h: number;
  resolved: number;
};

export default function HealthPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [stats, setStats] = useState<LogStats>({
    total: 0,
    unresolved: 0,
    critical: 0,
    last_24h: 0,
    resolved: 0,
  });
  const [lastChecked, setLastChecked] = useState<string>("");
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [levelFilter, setLevelFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  async function loadAll() {
    setLoading(true);
    try {
      await warmCsrf();
      const [healthRes, logsRes] = await Promise.all([
        fetch("/api/v1/platform/health", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        api<{ data: { stats: LogStats; logs: LogEntry[] } }>("/api/v1/platform/logs"),
      ]);

      if (healthRes.status === 401 || healthRes.status === 403) {
        return;
      }

      const healthBody = (await healthRes.json()) as { data?: HealthResponse };
      if (healthBody.data) setHealth(healthBody.data);

      if (logsRes.data) {
        setStats(logsRes.data.stats);
        setLogs(logsRes.data.logs);
      }

      setLastChecked(
        formatTimeIST(new Date(), {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          showTzSuffix: true,
        }),
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      if (levelFilter !== "all" && log.level !== levelFilter) return false;
      if (sourceFilter !== "all" && log.source !== sourceFilter) return false;
      if (statusFilter !== "all" && log.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          log.message.toLowerCase().includes(q) ||
          log.action.toLowerCase().includes(q) ||
          log.source.toLowerCase().includes(q) ||
          (log.ip ?? "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [logs, levelFilter, sourceFilter, statusFilter, search]);

  const allHealthy = !health || health.status === "ok" || health.checks?.database?.ok !== false;

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <AdminPageHeader
        icon={Activity}
        iconClass="bg-indigo-600 text-white"
        title="Logs & system health"
        subtitle="Monitor platform errors, system uptime checks, and audit activity across all tenants."
        pills={
          <>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                allHealthy
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              <span className={`size-1.5 rounded-full ${allHealthy ? "bg-emerald-500" : "bg-amber-500"}`} />
              {allHealthy ? "All systems operational" : "Degraded subsystem"}
            </span>
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
              {stats.total} logged events
            </span>
          </>
        }
        actions={
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-medium text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin text-accent" : ""}`} />
            Refresh
          </button>
        }
      />

      {/* System Health Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border px-5 py-3.5 ${
          allHealthy
            ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
            : "border-amber-200 bg-amber-50/70 text-amber-900"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              allHealthy ? "bg-emerald-500" : "bg-amber-500"
            }`}
          />
          <span className="text-[13.5px] font-semibold">
            {allHealthy ? "All subsystems healthy" : "Degraded subsystem detected"}
          </span>
          {health?.checks ? (
            <div className="ml-3 hidden flex-wrap items-center gap-2 sm:flex">
              {Object.entries(health.checks).map(([key, check]) => (
                <span
                  key={key}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-white/90 px-2.5 py-0.5 text-xs font-medium capitalize text-slate-700"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      check.ok ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {key}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <span className="text-[12.5px] font-medium text-emerald-700">
          Last checked: {lastChecked || "Just now"}
        </span>
      </div>

      {/* 5 Summary KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <AdminStatTile
          icon={FileText}
          iconClass="bg-slate-100 text-slate-600"
          label="Total logs"
          value={stats.total}
          hint="All time"
        />
        <AdminStatTile
          icon={AlertTriangle}
          iconClass="bg-amber-50 text-amber-600"
          label="Unresolved"
          value={stats.unresolved}
          hint="Needs attention"
        />
        <AdminStatTile
          icon={AlertOctagon}
          iconClass="bg-rose-50 text-rose-600"
          label="Critical"
          value={stats.critical}
          hint="High priority"
        />
        <AdminStatTile
          icon={Clock}
          iconClass="bg-sky-50 text-sky-600"
          label="Last 24 hours"
          value={stats.last_24h}
          hint="Recent activity"
        />
        <AdminStatTile
          icon={CheckCircle2}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Resolved"
          value={stats.resolved}
          hint="Fixed issues"
        />
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search logs by message, action, source, or IP..."
            className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pr-3 pl-9 text-[13.5px] text-slate-900 outline-none focus:border-accent focus:bg-white"
          />
        </div>

        <select
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value)}
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700 outline-none focus:border-accent"
        >
          <option value="all">All Levels</option>
          <option value="info">Info</option>
          <option value="warning">Warning</option>
          <option value="critical">Critical</option>
        </select>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700 outline-none focus:border-accent"
        >
          <option value="all">All Sources</option>
          <option value="auth">auth</option>
          <option value="platform">platform</option>
          <option value="billing">billing</option>
          <option value="pos">pos</option>
          <option value="catalog">catalog</option>
          <option value="api">api</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700 outline-none focus:border-accent"
        >
          <option value="all">All Status</option>
          <option value="resolved">Resolved</option>
          <option value="unresolved">Unresolved</option>
        </select>

        <button
          type="button"
          onClick={() => void loadAll()}
          className="h-10 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
        >
          Apply
        </button>
      </div>

      {/* Logs Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3.5">Level</th>
                <th className="px-5 py-3.5">Source</th>
                <th className="px-5 py-3.5">Message</th>
                <th className="px-5 py-3.5">Actor / IP</th>
                <th className="px-5 py-3.5">Time</th>
                <th className="px-5 py-3.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/70">
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold uppercase ${
                        log.level === "critical"
                          ? "bg-rose-50 text-rose-700"
                          : log.level === "warning"
                            ? "bg-amber-50 text-amber-700"
                            : "bg-indigo-50 text-indigo-700"
                      }`}
                    >
                      {log.level}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-[12.5px] font-medium text-slate-600">
                    {log.source}
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="font-semibold text-slate-900">{log.message}</div>
                    <div className="text-[12px] text-slate-500">{log.action}</div>
                  </td>
                  <td className="px-5 py-3.5 text-slate-600">
                    <span className="font-medium capitalize">{log.actor_kind}</span>
                    {log.ip ? <span className="block text-[12px] text-slate-400">{log.ip}</span> : null}
                  </td>
                  <td className="num px-5 py-3.5 text-slate-500">
                    {formatDateTimeIST(log.created_at, { showTzSuffix: true })}
                  </td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
                        log.status === "resolved"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {log.status === "resolved" ? "Resolved" : "Unresolved"}
                    </span>
                  </td>
                </tr>
              ))}
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div className="mt-3 text-[14.5px] font-semibold text-slate-900">No logs found</div>
                    <p className="mt-1 text-[13px] text-slate-500">No events match this filter.</p>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
      <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xs">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-[15.5px] font-semibold text-slate-900">API responses</h2>
          <p className="mt-0.5 text-[12.5px] text-slate-500">The latest responses from this platform, with secrets removed.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5">Request</th>
                <th className="px-5 py-3.5">Time</th>
                <th className="px-5 py-3.5">Response</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.filter((log) => log.source === "api").map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/60">
                  <td className="num px-5 py-3.5 font-semibold text-slate-800">{log.status_code ?? log.message.split(" ")[0]}</td>
                  <td className="px-5 py-3.5 font-mono text-[12.5px] text-slate-700">{log.action}</td>
                  <td className="num px-5 py-3.5 text-slate-500">{log.duration_ms != null ? `${log.duration_ms} ms` : "—"}</td>
                  <td className="max-w-[420px] px-5 py-3.5">
                    <pre className="whitespace-pre-wrap break-all font-mono text-[11.5px] text-slate-600">{log.response_excerpt || log.message}</pre>
                  </td>
                </tr>
              ))}
              {logs.filter((log) => log.source === "api").length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-[13px] text-slate-500">No API responses recorded yet.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
