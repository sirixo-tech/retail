"use client";

import { ErrorStateBanner, HeaderKpiChips, confirmAction, notify } from "@selfx/ui";
import { Edit2, KeyRound, Plus, Search, Shield, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, extractApiError } from "../../lib/api";

interface RoleSummaryRow {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  is_system: boolean;
  permissions_count: number;
  total_permissions: number;
  coverage_pct: number;
  areas_count: number;
  area_breakdown: { group: string; count: number }[];
  staff_count: number;
}

export default function SuperAdminRolesPage() {
  const [roles, setRoles] = useState<RoleSummaryRow[]>([]);
  const [summary, setSummary] = useState({ total_roles: 0, in_use: 0, unused: 0, system: 0, custom: 0, total_staff_assigned: 0 });
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "in_use" | "unused" | "system" | "custom">("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{
        data?: { roles: RoleSummaryRow[]; summary: typeof summary };
        roles?: RoleSummaryRow[];
        summary?: typeof summary;
      }>("/api/v1/platform/roles");
      const payload = res?.data ?? res;
      setRoles(payload?.roles ?? []);
      if (payload?.summary) setSummary(payload.summary);
    } catch (e: unknown) {
      setError(extractApiError(e, "Failed to load platform roles."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roles.filter((r) => {
      if (filter === "in_use" && r.staff_count === 0) return false;
      if (filter === "unused" && r.staff_count > 0) return false;
      if (filter === "system" && !r.is_system) return false;
      if (filter === "custom" && r.is_system) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.description || "").toLowerCase().includes(q) ||
        r.area_breakdown.some((a) => a.group.toLowerCase().includes(q))
      );
    });
  }, [roles, filter, search]);

  async function handleDelete(role: RoleSummaryRow) {
    const confirmed = await confirmAction({
      title: "Delete custom role?",
      message: `Delete custom role "${role.name}"? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      await api(`/api/v1/platform/roles/${role.id}`, { method: "DELETE" });
      notify.success(`Role "${role.name}" deleted.`);
      await load();
    } catch (e: unknown) {
      notify.error(extractApiError(e, "Could not delete role.").message);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      {/* Header matching Image 4 */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-xs">
            <KeyRound size={20} />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-ink">Roles &amp; permissions</h1>
            <p className="mt-0.5 text-xs text-muted">
              Define what platform staff can access. Assign roles on the Staff page.
            </p>
            <HeaderKpiChips
              chips={[
                { label: "roles", value: summary.total_roles, icon: <KeyRound size={12} /> },
                { label: "in use", value: summary.in_use, tone: "ok", icon: <Shield size={12} /> },
                { label: "staff assigned", value: summary.total_staff_assigned, tone: "accent", icon: <Users size={12} /> },
              ]}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/staff"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            <Users size={14} /> Team members
          </Link>
          <Link
            href="/roles/new"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95"
          >
            <Plus size={14} /> Add role
          </Link>
        </div>
      </div>

      {/* Info Banner */}
      <div className="rounded-2xl border border-accent/20 bg-accent-soft/60 px-4 py-3 text-xs text-ink">
        <div className="font-semibold text-accent-strong">How platform roles work</div>
        <p className="mt-0.5 text-muted">
          Roles bundle permissions for tenants, organizations, plans, billing, staff, settings, and system controls. Assign them on the Team members page instead of granting access individually.
        </p>
      </div>

      {error && (
        <ErrorStateBanner
          title="Could not load platform roles"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {/* Search & Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search roles or permissions..."
            className="h-9 w-full rounded-xl border border-line bg-bg pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-bg p-1">
          {(
            [
              { id: "all", label: "All", count: summary.total_roles },
              { id: "in_use", label: "In use", count: summary.in_use },
              { id: "unused", label: "Unused", count: summary.unused },
              { id: "system", label: "System", count: summary.system },
              { id: "custom", label: "Custom", count: summary.custom },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                filter === t.id ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
              }`}
            >
              <span>{t.label}</span>
              <span className="rounded bg-bg px-1.5 py-0.2 text-[10.5px] font-semibold text-muted">{t.count}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Role Cards Grid matching Image 4 */}
      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-10 text-center text-xs text-muted">
          Loading platform roles...
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((role) => {
            const inUse = role.staff_count > 0;
            return (
              <div
                key={role.id}
                className={`flex flex-col justify-between rounded-2xl border bg-surface p-4 transition ${
                  inUse
                    ? "border-emerald-300 dark:border-emerald-700/70"
                    : "border-dashed border-line"
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        inUse
                          ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "bg-bg text-muted"
                      }`}
                    >
                      <Shield size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate text-sm font-semibold text-ink">{role.name}</h3>
                        {role.is_system && (
                          <span className="rounded bg-bg px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                            System
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11.5px] text-muted">
                        {role.description || "No description provided"}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
                    <span>{role.permissions_count} permissions</span>
                    <span>{role.areas_count} areas</span>
                    <span>{role.staff_count} staff</span>
                  </div>

                  {/* Access Coverage Bar */}
                  <div>
                    <div className="mb-1 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                      <span>Access coverage</span>
                      <span>{role.coverage_pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg">
                      <div
                        className={`h-full rounded-full transition-all ${
                          role.coverage_pct >= 80
                            ? "bg-emerald-500"
                            : role.coverage_pct >= 40
                              ? "bg-amber-500"
                              : "bg-sky-500"
                        }`}
                        style={{ width: `${role.coverage_pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Area Breakdown Pills */}
                  <div className="flex flex-wrap gap-1.5">
                    {role.area_breakdown.slice(0, 4).map((a) => (
                      <span
                        key={a.group}
                        className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-ink"
                      >
                        {a.group} <span className="text-muted">{a.count}</span>
                      </span>
                    ))}
                    {role.area_breakdown.length > 4 && (
                      <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] text-muted">
                        +{role.area_breakdown.length - 4}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
                      <span className={`h-1.5 w-1.5 rounded-full ${inUse ? "bg-emerald-500" : "bg-slate-400"}`} />
                      <span className={inUse ? "text-emerald-700 dark:text-emerald-300" : "text-muted"}>
                        {inUse ? "In use" : "Unused"}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-faint">
                      {inUse ? `Assigned to ${role.staff_count} staff.` : "Not assigned to anyone yet."}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Link
                      href={`/roles/${role.id}`}
                      aria-label={`Edit ${role.name}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-bg text-ink hover:border-accent/60"
                    >
                      <Edit2 size={13} />
                    </Link>
                    {!role.is_system && role.staff_count === 0 && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(role)}
                        aria-label={`Delete ${role.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
