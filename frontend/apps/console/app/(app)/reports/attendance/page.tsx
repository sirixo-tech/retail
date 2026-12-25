"use client";

import { CalendarDays, Clock, Timer, UserCheck, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KpiTile,
  ReportDataTable,
  ReportShell,
  useReportContext,
} from "../components/report-shell";
import type { ReportExportPayload } from "../report-export";

export default function AttendanceSummaryPage() {
  const ctx = useReportContext();
  const [departmentId, setDepartmentId] = useState("");
  const [viewMode, setViewMode] = useState<"table" | "heatmap">("table");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams(ctx.queryString);
      if (departmentId) qs.set("department_id", departmentId);
      const res = await fetch(`/api/v1/reports/v2/attendance?${qs.toString()}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load attendance summary.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading attendance summary.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString, departmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis ?? {};
  const heatmap: Array<{ date: string; present_count: number }> = data?.heatmap ?? [];
  const maxPresent = Math.max(1, ...heatmap.map((h) => h.present_count));

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const deptName = departmentId
      ? (data.departments ?? []).find((d: any) => d.id === departmentId)?.name ?? departmentId
      : null;
    return {
      filterSummary: deptName ? [`Department: ${deptName}`] : undefined,
      kpis: [
        { label: "Employees", value: String(k.employees_count ?? 0) },
        { label: "Present Days", value: String(k.total_present_days ?? 0) },
        { label: "Late Punches", value: String(k.total_late_days ?? 0) },
        { label: "Hours Worked", value: `${k.total_worked_hours ?? 0}h` },
        { label: "Overtime", value: `${k.total_overtime_hours ?? 0}h` },
      ],
      sections: [
        {
          heading: "Employee Attendance Summary",
          headers: [
            "Employee",
            "Branch",
            "Department",
            "Present",
            "Absent",
            "Late",
            "Leave",
            "Work Duration",
            "Overtime",
          ],
          rows: (data.rows ?? []).map((r: any) => [
            String(r.employee_name ?? "—"),
            String(r.branch_name ?? "—"),
            String(r.department_name ?? "—"),
            String(r.present_days ?? 0),
            String(r.absent_days ?? 0),
            String(r.late_days ?? 0),
            String(r.leave_days ?? 0),
            String(r.work_duration_formatted ?? "—"),
            String(r.overtime_formatted ?? "—"),
          ]),
        },
      ],
    };
  }, [data, k, departmentId]);

  return (
    <ReportShell
      title="Attendance Summary"
      breadcrumb="Attendance Summary"
      slug="attendance-summary"
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      exportPayload={exportPayload}
      extraFilters={
        <div className="flex items-center gap-2">
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
          >
            <option value="">All Departments</option>
            {(data?.departments ?? []).map((d: any) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <div className="flex rounded-xl border border-line bg-bg/60 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`h-8 rounded-lg px-3 text-xs font-semibold cursor-pointer ${viewMode === "table" ? "bg-accent text-accent-ink" : "text-muted"}`}
            >
              Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode("heatmap")}
              className={`h-8 rounded-lg px-3 text-xs font-semibold cursor-pointer ${viewMode === "heatmap" ? "bg-accent text-accent-ink" : "text-muted"}`}
            >
              Heat-Map
            </button>
          </div>
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiTile label="Employees" value={String(k.employees_count ?? 0)} icon={<Users className="h-5 w-5" />} tone="violet" />
        <KpiTile label="Present Days" value={String(k.total_present_days ?? 0)} icon={<UserCheck className="h-5 w-5" />} tone="emerald" />
        <KpiTile label="Late Punches" value={String(k.total_late_days ?? 0)} icon={<Clock className="h-5 w-5" />} tone="amber" />
        <KpiTile label="Hours Worked" value={`${k.total_worked_hours ?? 0}h`} icon={<Timer className="h-5 w-5" />} tone="blue" />
        <KpiTile label="Overtime" value={`${k.total_overtime_hours ?? 0}h`} icon={<CalendarDays className="h-5 w-5" />} tone="rose" />
      </div>

      {viewMode === "heatmap" ? (
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <h3 className="text-sm font-bold text-ink">Daily Attendance Heat-Map</h3>
          {heatmap.length === 0 ? (
            <p className="py-10 text-center text-xs text-muted">No punch records found for the selected period.</p>
          ) : (
            <div className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-7 lg:grid-cols-10">
              {heatmap.map((h) => {
                const intensity = h.present_count / maxPresent;
                const bg =
                  intensity >= 0.75
                    ? "bg-emerald-600 text-white"
                    : intensity >= 0.4
                      ? "bg-emerald-400 text-emerald-950"
                      : "bg-emerald-100 text-emerald-900";
                return (
                  <div key={h.date} className={`rounded-xl p-2.5 text-center ${bg}`}>
                    <p className="text-[10px] font-medium opacity-85">{h.date.slice(5)}</p>
                    <p className="num mt-0.5 text-sm font-bold">{h.present_count}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      <ReportDataTable
        columns={[
          { key: "employee_name", label: "Employee", render: (r) => <span className="font-semibold">{r.employee_name}</span> },
          { key: "branch_name", label: "Branch" },
          { key: "department_name", label: "Department" },
          { key: "present_days", label: "Present", align: "right" },
          { key: "absent_days", label: "Absent", align: "right" },
          { key: "late_days", label: "Late", align: "right" },
          { key: "leave_days", label: "Leave", align: "right" },
          { key: "work_duration_formatted", label: "Work Duration", align: "right", render: (r) => <span className="font-mono font-semibold">{r.work_duration_formatted}</span> },
          { key: "overtime_formatted", label: "Overtime", align: "right" },
        ]}
        rows={data?.rows ?? []}
      />
    </ReportShell>
  );
}
