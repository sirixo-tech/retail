"use client";

import { formatDateTimeIST } from "@selfx/types";
import { ErrorStateBanner, HeaderKpiChips, confirmAction, notify } from "@selfx/ui";
import {
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, extractApiError } from "../../lib/api";

interface StaffRow {
  id: string;
  name: string;
  email: string;
  status: string;
  platform_role_id?: string | null;
  role_name?: string;
  role_slug?: string;
  two_factor_enabled?: boolean;
  last_login_at?: string | null;
  created_at: string;
}

interface RoleOpt {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  is_system?: boolean;
  is_wildcard?: boolean;
  permissions?: string[];
  permissions_count?: number;
  total_permissions?: number;
  staff_count?: number;
}

function getInitials(name: string, email: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  if (parts.length === 1 && parts[0].length >= 2) return parts[0].slice(0, 2).toUpperCase();
  return (email || "PA").slice(0, 2).toUpperCase();
}

function roleBadgeStyle(slug?: string): { cls: string; Icon: typeof Shield } {
  const s = (slug || "platform-admin").toLowerCase();
  if (s === "platform-admin" || s === "super-admin") {
    return {
      cls: "border-accent/25 bg-accent-soft text-accent-strong",
      Icon: Crown,
    };
  }
  if (s.includes("billing") || s.includes("finance")) {
    return {
      cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300",
      Icon: ShieldCheck,
    };
  }
  if (s.includes("support")) {
    return {
      cls: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-300",
      Icon: UserCheck,
    };
  }
  return {
    cls: "border-line bg-surface-muted text-ink",
    Icon: Shield,
  };
}

export default function SuperAdminStaffPage() {
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [roles, setRoles] = useState<RoleOpt[]>([]);
  const [meEmail, setMeEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("all");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [status, setStatus] = useState<"active" | "suspended">("active");
  const [roleId, setRoleId] = useState("");
  const [saving, setSaving] = useState(false);
  const [viewingRole, setViewingRole] = useState<RoleOpt | null>(null);

  async function load() {
    setLoading(true);
    setLoadError(null);
    try {
      const [sRes, rRes, meRes] = await Promise.all([
        api<{ data?: StaffRow[] } | StaffRow[]>("/api/v1/platform/admins"),
        api<{ data?: { roles?: RoleOpt[] }; roles?: RoleOpt[] }>("/api/v1/platform/roles"),
        api<{ data?: { email?: string } }>("/api/v1/auth/platform/me").catch(() => null),
      ]);
      const staffList = Array.isArray(sRes) ? sRes : (sRes?.data ?? []);
      const rolesList = rRes?.data?.roles ?? rRes?.roles ?? [];
      setStaff(staffList);
      setRoles(rolesList);
      if (meRes?.data?.email) setMeEmail(meRes.data.email.toLowerCase());
    } catch (e: unknown) {
      setLoadError(extractApiError(e, "Failed to load platform staff."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const rolesById = useMemo(() => {
    const map = new Map<string, RoleOpt>();
    for (const r of roles) map.set(r.id, r);
    return map;
  }, [roles]);

  const activeStaffCount = useMemo(
    () => staff.filter((s) => s.status === "active").length,
    [staff],
  );

  const roleCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of staff) {
      const key = s.platform_role_id || s.role_slug || "platform-admin";
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [staff]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff.filter((row) => {
      if (roleFilter !== "all") {
        const matchesId = row.platform_role_id === roleFilter;
        const matchesSlug = row.role_slug === roleFilter;
        if (!matchesId && !matchesSlug) return false;
      }
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.email.toLowerCase().includes(q) ||
        (row.role_name || "").toLowerCase().includes(q)
      );
    });
  }, [staff, search, roleFilter]);

  function openCreate() {
    setEditing(null);
    setName("");
    setEmail("");
    setPassword("");
    setShowPassword(false);
    setStatus("active");
    setRoleId(roles[0]?.id ?? "");
    setModalOpen(true);
  }

  function openEdit(row: StaffRow) {
    setEditing(row);
    setName(row.name);
    setEmail(row.email);
    setPassword("");
    setShowPassword(false);
    setStatus(row.status === "suspended" ? "suspended" : "active");
    setRoleId(row.platform_role_id ?? roles[0]?.id ?? "");
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim()) {
      notify.error("Full name and email are required.");
      return;
    }
    if (!editing && password.trim().length < 8) {
      notify.error("Password must be at least 8 characters.");
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api(`/api/v1/platform/admins/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            status,
            platform_role_id: roleId || null,
            ...(password.trim() ? { password } : {}),
          }),
        });
        notify.success(`Updated ${name.trim()}.`);
      } else {
        await api("/api/v1/platform/admins", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            password,
            status,
            platform_role_id: roleId || null,
          }),
        });
        notify.success(`Added ${name.trim()} to platform staff.`);
      }
      setModalOpen(false);
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not save staff member.").message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(row: StaffRow) {
    const confirmed = await confirmAction({
      title: "Remove team member?",
      message: `Remove platform team member "${row.name}"?`,
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      await api(`/api/v1/platform/admins/${row.id}`, { method: "DELETE" });
      notify.success(`Removed ${row.name}.`);
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not remove team member.").message);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      {/* Header matching Store Team Members (console/app/(app)/staff/page.tsx) in Super Admin orange tokens */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Users size={21} />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">Team members</h1>
            <p className="mt-0.5 text-[13px] text-muted">
              Invite platform staff and assign role-based permissions across tenants, billing, and system settings.
            </p>
            <HeaderKpiChips
              chips={[
                { label: staff.length === 1 ? "member" : "members", value: staff.length, icon: <Users size={12} /> },
                { label: "active", value: activeStaffCount, tone: "ok", icon: <UserCheck size={12} /> },
                { label: roles.length === 1 ? "role" : "roles", value: roles.length, tone: "accent", icon: <Shield size={12} /> },
              ]}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/roles"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <Shield size={14} className="text-muted" />
            Manage roles
          </Link>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
          >
            <Plus size={15} />
            Add team member
          </button>
        </div>
      </div>

      {loadError && (
        <ErrorStateBanner
          title="Could not load platform staff"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {/* Main Card matching Store Staff table layout */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-80">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or email..."
              className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
            <button
              type="button"
              onClick={() => setRoleFilter("all")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                roleFilter === "all" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
              }`}
            >
              All
              <span className="rounded-md bg-surface-muted px-1.5 py-0.2 text-[11px] font-semibold text-muted">
                {staff.length}
              </span>
            </button>
            {roles.map((r) => {
              const count = roleCounts.get(r.id) ?? roleCounts.get(r.slug) ?? 0;
              const active = roleFilter === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRoleFilter(r.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                    active ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  {r.name}
                  <span className="rounded-md bg-surface-muted px-1.5 py-0.2 text-[11px] font-semibold text-muted">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-5 py-3">Member</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status &amp; 2FA</th>
                <th className="px-4 py-3">Permissions</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13px]">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-muted">
                    Loading platform team members...
                  </td>
                </tr>
              ) : filteredStaff.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-muted">
                    {staff.length === 0
                      ? "No platform team members found."
                      : "No team members match your search or role filter."}
                  </td>
                </tr>
              ) : (
                filteredStaff.map((member) => {
                  const roleObj =
                    (member.platform_role_id ? rolesById.get(member.platform_role_id) : undefined) ??
                    roles.find((r) => r.slug === member.role_slug);
                  const badge = roleBadgeStyle(roleObj?.slug ?? member.role_slug);
                  const RoleIcon = badge.Icon;
                  const isSelf = Boolean(meEmail && member.email.toLowerCase() === meEmail);
                  const isFull =
                    Boolean(roleObj?.is_wildcard) ||
                    (roleObj?.permissions_count !== undefined &&
                      roleObj?.total_permissions !== undefined &&
                      roleObj.total_permissions > 0 &&
                      roleObj.permissions_count >= roleObj.total_permissions) ||
                    (!member.platform_role_id && (member.role_slug === "platform-admin" || !member.role_slug));

                  return (
                    <tr key={member.id} className="transition-colors hover:bg-surface-muted/35">
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-[13px] font-semibold text-accent-ink shadow-2xs">
                            {getInitials(member.name, member.email)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-semibold text-[14px] text-ink">
                                {member.name}
                              </span>
                              {isSelf && (
                                <span className="inline-flex items-center rounded-md border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                                  You
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[12.5px] text-muted">{member.email}</div>
                            {member.last_login_at && (
                              <div className="mt-0.5 text-[11px] text-faint">
                                Last login · {formatDateTimeIST(member.last_login_at, { showTzSuffix: true })}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-semibold ${badge.cls}`}
                        >
                          <RoleIcon size={12} />
                          {roleObj?.name ?? member.role_name ?? "Platform Admin"}
                        </span>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {member.status === "suspended" ? (
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300">
                              <span className="size-1.5 rounded-full bg-rose-500" />
                              Suspended
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                              <span className="size-1.5 rounded-full bg-emerald-500" />
                              Active
                            </span>
                          )}
                          {member.two_factor_enabled && (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                              <Lock size={10} />
                              2FA on
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        {roleObj ? (
                          <button
                            type="button"
                            onClick={() => setViewingRole(roleObj)}
                            className={`text-[13px] font-medium transition hover:underline cursor-pointer ${
                              isFull ? "text-accent-strong" : "text-ink"
                            }`}
                          >
                            {isFull
                              ? "Full access"
                              : `${roleObj.permissions_count ?? roleObj.permissions?.length ?? 0} permissions`}
                          </button>
                        ) : (
                          <span className="text-[13px] text-accent-strong font-medium">Full access</span>
                        )}
                      </td>

                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(member)}
                            title={`Edit ${member.name}`}
                            aria-label={`Edit ${member.name}`}
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/50 hover:text-ink cursor-pointer"
                          >
                            <Pencil size={13.5} />
                          </button>
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => void handleDelete(member)}
                            title={isSelf ? "You cannot remove your own account" : `Remove ${member.name}`}
                            aria-label={`Remove ${member.name}`}
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:opacity-40 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Trash2 size={13.5} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Permission Preview Modal */}
      {viewingRole && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-strong">
                  <KeyRound size={18} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-ink">{viewingRole.name}</h2>
                  <p className="text-xs text-muted">
                    {viewingRole.description || "Platform role permission set"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingRole(null)}
                className="rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto rounded-xl border border-line bg-bg/60 p-3">
              {(viewingRole.permissions ?? []).length === 0 ? (
                <p className="text-xs text-muted">No permissions assigned.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {(viewingRole.permissions ?? []).map((p) => (
                    <span
                      key={p}
                      className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-ink"
                    >
                      {p}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-1">
              <Link
                href={`/roles/${viewingRole.id}`}
                className="text-xs font-semibold text-accent-strong hover:underline"
              >
                Edit role permissions →
              </Link>
              <button
                type="button"
                onClick={() => setViewingRole(null)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Staff Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  {editing ? "Edit team member" : "Add team member"}
                </h2>
                <p className="text-xs text-muted">
                  {editing
                    ? "Update role assignment, credentials, or account status."
                    : "Create a Super Admin account and assign a platform role."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block text-xs font-medium text-ink">
                Full name *
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Priya Sharma"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </label>

              <label className="block text-xs font-medium text-ink">
                Email address *
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="priya@company.com"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </label>

              <label className="block text-xs font-medium text-ink">
                Role *
                <select
                  value={roleId}
                  onChange={(e) => setRoleId(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-medium text-ink">
                {editing ? "New password (leave blank to keep current)" : "Password *"}
                <div className="relative mt-1">
                  <input
                    type={showPassword ? "text" : "password"}
                    required={!editing}
                    minLength={editing ? undefined : 8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={editing ? "••••••••" : "Minimum 8 characters"}
                    className="h-10 w-full rounded-xl border border-line bg-bg pl-3 pr-10 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </label>

              <label className="block text-xs font-medium text-ink">
                Status
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as "active" | "suspended")}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                >
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </select>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-accent px-5 py-2 text-xs font-semibold text-accent-ink disabled:opacity-50 cursor-pointer"
              >
                {saving ? "Saving..." : editing ? "Save changes" : "Create team member"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
