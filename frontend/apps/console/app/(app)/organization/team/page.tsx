"use client";

import { Button, confirmAction, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  Mail,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Shield,
  Store,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function apiFetch<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": xsrfToken(),
      ...(init?.headers ?? {}),
    },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error?.message || json?.message || `Request failed (${res.status})`);
  }
  return json as T;
}

type TeamMember = {
  id: string;
  user_id: string;
  name: string;
  email: string;
  phone: string | null;
  role_key: string;
  role_label: string;
  role_description: string;
  is_owner: boolean;
  status: string;
  created_at: string | null;
};

type StoreOwnerRow = {
  tenant_id: string;
  store_name: string;
  store_slug: string;
  status: string;
  owner_name: string;
  owner_email: string;
  owner_phone: string | null;
};

type OrgRoleDef = {
  key: string;
  label: string;
  description: string;
  permissions: string[];
};

type TeamPayload = {
  stats: { hq_members: number; active_members: number; store_owners: number; roles_count: number };
  team: TeamMember[];
  store_owners: StoreOwnerRow[];
  roles: OrgRoleDef[];
};

export default function OrganizationTeamPage() {
  const [data, setData] = useState<TeamPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"hq" | "store_owners" | "roles">("hq");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState("operations_manager");
  const [status, setStatus] = useState("active");
  const [password, setPassword] = useState("");

  const loadTeam = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ data: TeamPayload }>("/api/v1/organization/team");
      setData(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load organization team.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  function openAdd() {
    setEditing(null);
    setName("");
    setEmail("");
    setPhone("");
    setRole("operations_manager");
    setStatus("active");
    setPassword("");
    setModalOpen(true);
  }

  function openEdit(m: TeamMember) {
    setEditing(m);
    setName(m.name);
    setEmail(m.email);
    setPhone(m.phone || "");
    setRole(m.role_key);
    setStatus(m.status);
    setPassword("");
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || (!editing && (!email.trim() || password.length < 8))) {
      notify.error(editing ? "Name is required." : "Name, email, and an 8+ character password are required.");
      return;
    }
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        name: name.trim(),
        phone: phone.trim() || null,
        role,
        status,
      };
      if (!editing) {
        body.email = email.trim();
        body.password = password;
      } else if (password.trim()) {
        body.password = password.trim();
      }
      const res = editing
        ? await apiFetch<{ data: TeamPayload }>(`/api/v1/organization/team/${editing.id}`, {
            method: "PUT",
            body: JSON.stringify(body),
          })
        : await apiFetch<{ data: TeamPayload }>("/api/v1/organization/team", {
            method: "POST",
            body: JSON.stringify(body),
          });
      setData(res.data);
      setModalOpen(false);
      notify.success(editing ? "HQ team member updated." : "HQ team member added.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save team member.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(m: TeamMember) {
    const confirmed = await confirmAction({
      title: "Remove HQ team member?",
      message: `Remove ${m.name} from the organization HQ team?`,
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      const res = await apiFetch<{ data: TeamPayload }>(`/api/v1/organization/team/${m.id}`, {
        method: "DELETE",
      });
      setData(res.data);
      notify.success(`Removed ${m.name}.`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not remove team member.");
    }
  }

  const stats = data?.stats ?? { hq_members: 0, active_members: 0, store_owners: 0, roles_count: 5 };

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={<Users className="h-5 w-5" />}
        title="Organization team"
        description="Manage headquarters governance staff, role scopes, and view your member store owners directory."
        chips={[
          { label: `${stats.hq_members} HQ members` },
          { label: `${stats.active_members} active`, tone: "success" },
          { label: `${stats.store_owners} store owners`, tone: "info" },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void loadTeam()} disabled={loading} className="cursor-pointer">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="primary" onClick={openAdd} className="cursor-pointer">
              <Plus className="h-4 w-4" />
              Add HQ member
            </Button>
          </div>
        }
      />

      {/* Tabs */}
      <div className="inline-flex rounded-xl border border-line bg-surface p-1">
        {(
          [
            ["hq", `HQ Team (${stats.hq_members})`, Users],
            ["store_owners", `Member Store Owners (${stats.store_owners})`, Store],
            ["roles", `Governance Roles (${stats.roles_count})`, Shield],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === key ? "bg-accent text-white shadow-2xs" : "text-muted hover:text-ink"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === "hq" ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-bg text-[11px] uppercase text-muted">
                <tr>
                  <th className="px-5 py-3">Member</th>
                  <th className="px-5 py-3">Governance Role</th>
                  <th className="px-5 py-3">Contact</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(data?.team ?? []).map((m) => (
                  <tr key={m.id} className="hover:bg-bg/40">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-xs font-bold text-accent">
                          {m.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div>
                          <p className="font-semibold text-ink">{m.name}</p>
                          <p className="text-[11px] text-muted">{m.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                        <Shield className="h-3 w-3" />
                        {m.role_label}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-muted">{m.phone || "—"}</td>
                    <td className="px-5 py-3.5">
                      <StatusBadge status={m.status || "active"} />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(m)}
                          className="grid size-8 cursor-pointer place-items-center rounded-lg border border-accent/25 bg-accent-soft text-accent hover:bg-accent hover:text-white"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        {!m.is_owner ? (
                          <button
                            type="button"
                            onClick={() => void handleRemove(m)}
                            className="grid size-8 cursor-pointer place-items-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === "store_owners" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(data?.store_owners ?? []).map((ow) => (
            <div key={ow.tenant_id} className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-ink">{ow.store_name}</h3>
                  <p className="font-mono text-[11px] text-muted">/{ow.store_slug}</p>
                </div>
                <StatusBadge status={ow.status} />
              </div>
              <div className="mt-3.5 space-y-1.5 border-t border-line pt-3 text-xs text-muted">
                <p className="flex items-center gap-2 font-semibold text-ink">
                  <UserCheck className="h-3.5 w-3.5 text-accent" />
                  {ow.owner_name}
                </p>
                <p className="flex items-center gap-2">
                  <Mail className="h-3.5 w-3.5" />
                  {ow.owner_email}
                </p>
                {ow.owner_phone ? (
                  <p className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5" />
                    {ow.owner_phone}
                  </p>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {tab === "roles" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(data?.roles ?? []).map((r) => (
            <div key={r.key} className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <div className="flex items-center gap-2.5">
                <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Shield className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-ink">{r.label}</h3>
                  <p className="text-xs text-muted">{r.description}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Add / Edit HQ Member Modal */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-ink">{editing ? "Edit HQ member" : "Add HQ member"}</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4 px-6 py-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Full name *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              {!editing ? (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Email *</label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                </div>
              ) : null}
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Phone (optional)</label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              {!editing?.is_owner ? (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Governance role *</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                  >
                    {(data?.roles ?? [])
                      .filter((r) => r.key !== "owner")
                      .map((r) => (
                        <option key={r.key} value={r.key}>
                          {r.label}
                        </option>
                      ))}
                  </select>
                </div>
              ) : null}
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  {editing ? "New password (leave blank to keep)" : "Password *"}
                </label>
                <input
                  required={!editing}
                  type="password"
                  minLength={editing ? undefined : 8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-4">
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)} className="cursor-pointer">
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={saving} className="cursor-pointer">
                  {saving ? "Saving..." : editing ? "Save changes" : "Add member"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
