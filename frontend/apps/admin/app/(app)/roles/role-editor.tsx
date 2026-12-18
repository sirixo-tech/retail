"use client";

import { ErrorStateBanner, notify } from "@selfx/ui";
import { ArrowLeft, CheckCircle2, KeyRound, Save, Search, Shield } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, extractApiError } from "../../lib/api";

interface PermItem {
  key: string;
  label: string;
  description: string;
}

interface PermGroup {
  group: string;
  key: string;
  permissions: PermItem[];
}

interface RolePreset {
  id: string;
  name: string;
  description: string;
  permissions: string[];
}

export function RoleEditorView({ roleId }: { roleId?: string }) {
  const router = useRouter();
  const isEdit = Boolean(roleId);

  const [groups, setGroups] = useState<PermGroup[]>([]);
  const [presets, setPresets] = useState<RolePreset[]>([]);
  const [allKeys, setAllKeys] = useState<string[]>([]);

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const loadRole = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    Promise.all([
      api<{
        data?: { groups: PermGroup[]; presets: RolePreset[]; all_keys: string[] };
        groups?: PermGroup[];
        presets?: RolePreset[];
        all_keys?: string[];
      }>("/api/v1/platform/permissions"),
      roleId
        ? api<{
            data?: { name: string; slug: string; description?: string; permissions: string[] };
            name?: string;
            slug?: string;
            description?: string;
            permissions?: string[];
          }>(`/api/v1/platform/roles/${roleId}`)
        : Promise.resolve(null),
    ])
      .then(([catRes, existingRes]) => {
        const cat = catRes?.data ?? catRes;
        const existing = existingRes ? (existingRes.data ?? existingRes) : null;
        setGroups(cat?.groups ?? []);
        setPresets(cat?.presets ?? []);
        setAllKeys(cat?.all_keys ?? []);
        if (existing) {
          setName(existing.name || "");
          setSlug(existing.slug || "");
          setDescription(existing.description || "");
          setSelected(existing.permissions ?? []);
        }
      })
      .catch((e: unknown) => setLoadError(extractApiError(e, "Failed to load permission catalog.")))
      .finally(() => setLoading(false));
  }, [roleId]);

  useEffect(() => {
    loadRole();
  }, [loadRole]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const pct = allKeys.length > 0 ? Math.round((selected.length / allKeys.length) * 100) : 0;

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        permissions: g.permissions.filter(
          (p) =>
            p.label.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q) ||
            g.group.toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.permissions.length > 0);
  }, [groups, search]);

  function togglePerm(key: string) {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }

  function toggleGroup(g: PermGroup) {
    const gKeys = g.permissions.map((p) => p.key);
    const allSelected = gKeys.every((k) => selectedSet.has(k));
    if (allSelected) {
      setSelected((prev) => prev.filter((k) => !gKeys.includes(k)));
    } else {
      setSelected((prev) => Array.from(new Set([...prev, ...gKeys])));
    }
  }

  async function handleSave() {
    if (!name.trim()) {
      notify.error("Role name is required.");
      return;
    }
    setSaving(true);
    try {
      if (isEdit && roleId) {
        await api(`/api/v1/platform/roles/${roleId}`, {
          method: "PUT",
          body: JSON.stringify({ name: name.trim(), description: description.trim() || null, permissions: selected }),
        });
        notify.success("Role updated.");
      } else {
        await api("/api/v1/platform/roles", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            slug: slug.trim() || undefined,
            description: description.trim() || null,
            permissions: selected,
          }),
        });
        notify.success("Role created.");
      }
      router.push("/roles");
    } catch (e: unknown) {
      notify.error(extractApiError(e, "Could not save role.").message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-10 text-center text-xs text-muted">
        Loading role editor...
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-24">
      <div>
        <Link href="/roles" className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink">
          <ArrowLeft size={14} /> Back to roles
        </Link>
        <div className="mt-2 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-xs">
            <KeyRound size={20} />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-ink">
              {isEdit ? `Edit role: ${name || "Role"}` : "Add role"}
            </h1>
            <p className="text-xs text-muted">
              Create a role for Super Admin staff and choose exactly what they can access across the platform.
            </p>
          </div>
        </div>
      </div>

      {loadError && (
        <ErrorStateBanner
          title="Could not load permission catalog"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={loadRole}
          retrying={loading}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_300px] items-start">
        <div className="space-y-5">
          {/* Role details card */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-ink">Role details</h2>
              <p className="text-xs text-muted">Name, slug, and optional description shown when assigning staff.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-ink">
                Role name *
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Support, Billing admin"
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>
              <label className="block text-xs font-medium text-ink">
                Slug (optional)
                <input
                  type="text"
                  value={slug}
                  disabled={isEdit}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="auto-generated"
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink disabled:opacity-60 focus:border-accent focus:outline-none"
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-ink">
              Description (optional)
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is this role for?"
                className="mt-1 w-full rounded-xl border border-line bg-bg p-3 text-xs text-ink focus:border-accent focus:outline-none"
              />
            </label>
          </section>

          {/* Permissions Card matching Image 3 */}
          <section className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-ink">Permissions</h2>
              <p className="text-xs text-muted">Choose what this role can view and change across the platform.</p>
            </div>

            {/* Quick Presets */}
            <div>
              <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted">
                <span>Quick presets</span>
                <span className="font-normal normal-case">Start from a common platform role, then fine-tune below</span>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelected(p.permissions)}
                    className="rounded-xl border border-line bg-bg p-3 text-left transition hover:border-accent/60 hover:bg-accent-soft/30 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-ink">{p.name}</div>
                    <p className="mt-1 text-[11px] leading-snug text-muted">{p.description}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Selection Progress & Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <div className="flex items-center gap-3 text-xs font-medium text-ink">
                <span>
                  {selected.length} of {allKeys.length} selected
                </span>
                <span className="rounded-md bg-bg px-2 py-0.5 text-[11px] text-muted">{pct}%</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setSelected([...allKeys])}
                  className="font-semibold text-accent hover:underline cursor-pointer"
                >
                  Select all
                </button>
                <span className="text-line">|</span>
                <button
                  type="button"
                  onClick={() => setSelected([])}
                  className="font-medium text-muted hover:text-ink cursor-pointer"
                >
                  Clear all
                </button>
              </div>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search permissions..."
                className="h-9 w-full rounded-xl border border-line bg-bg pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </div>

            {/* Grouped Permissions */}
            <div className="space-y-3">
              {filteredGroups.map((g) => {
                const gCount = g.permissions.filter((p) => selectedSet.has(p.key)).length;
                const allInGroup = gCount === g.permissions.length && g.permissions.length > 0;
                return (
                  <div key={g.key} className="rounded-xl border border-line bg-bg/40 p-3.5">
                    <div className="mb-2.5 flex items-center justify-between">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                        <input
                          type="checkbox"
                          checked={allInGroup}
                          onChange={() => toggleGroup(g)}
                        />
                        <span>{g.group}</span>
                      </label>
                      <span className="rounded-md border border-line bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                        {gCount}/{g.permissions.length}
                      </span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {g.permissions.map((p) => {
                        const checked = selectedSet.has(p.key);
                        return (
                          <label
                            key={p.key}
                            className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                              checked
                                ? "border-accent/60 bg-accent-soft/30"
                                : "border-line bg-surface hover:border-accent/30"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePerm(p.key)}
                              className="mt-0.5"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-ink">{p.label}</div>
                              <div className="text-[11px] text-muted leading-snug">{p.description}</div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* Live Summary Sidebar matching Image 3 */}
        <aside className="sticky top-6 rounded-2xl border border-line bg-surface p-4 space-y-3">
          <div>
            <div className="text-xs font-semibold text-ink">Summary</div>
            <p className="text-[11px] text-muted">Live preview of this permission set</p>
          </div>
          <div className="rounded-xl border border-line bg-bg p-3">
            <div className="flex items-center gap-2">
              <Shield size={16} className="text-accent" />
              <div className="font-semibold text-xs text-ink truncate">{name.trim() || "Untitled role"}</div>
            </div>
            <p className="mt-1 text-[11px] text-muted">{description.trim() || "No description yet"}</p>
            <div className="mt-2 inline-flex rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
              {selected.length} permissions ({pct}%)
            </div>
          </div>

          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {groups.map((g) => {
              const matched = g.permissions.filter((p) => selectedSet.has(p.key));
              if (matched.length === 0) return null;
              return (
                <div key={g.key} className="flex items-center justify-between text-[11.5px] py-1 border-b border-line/60 last:border-0">
                  <span className="text-ink font-medium">{g.group}</span>
                  <span className="text-muted">{matched.length}</span>
                </div>
              );
            })}
            {selected.length === 0 && (
              <p className="py-4 text-center text-[11px] text-muted">
                Select permissions to see them grouped here
              </p>
            )}
          </div>
        </aside>
      </div>

      {/* Sticky Save Bar matching Image 3 */}
      <div className="fixed bottom-4 left-1/2 z-40 flex w-[min(92vw,720px)] -translate-x-1/2 items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 shadow-2xl">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-accent-ink">
            <KeyRound size={15} />
          </div>
          <div>
            <div className="text-xs font-semibold text-ink">{name.trim() || (isEdit ? "Edit role" : "Add role")}</div>
            <div className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 size={11} /> {selected.length} permissions selected
            </div>
          </div>
        </div>
        <button
          type="button"
          disabled={saving || !name.trim()}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-5 py-2 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
        >
          <Save size={14} /> {saving ? "Saving..." : isEdit ? "Save changes" : "Create role"}
        </button>
      </div>
    </div>
  );
}
