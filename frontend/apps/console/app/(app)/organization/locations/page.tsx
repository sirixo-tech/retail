"use client";

import { Button, confirmAction, PageHeader, notify } from "@selfx/ui";
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Grid2x2,
  GripVertical,
  Layers,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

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

type LocationNode = {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  type: "campus" | "building" | "block" | "floor" | "zone";
  sort_order: number;
  address_line?: string | null;
  depth: number;
  path_label: string;
  direct_stores_count: number;
  total_stores_count: number;
  children?: LocationNode[];
};

type LocationsPayload = {
  stats: {
    total: number;
    top_level: number;
    nested: number;
    types_in_use: number;
    types: string[];
  };
  allowed_child_types: Record<string, string[]>;
  tree: LocationNode[];
  locations: LocationNode[];
};

const TYPE_META: Record<
  string,
  { label: string; description: string; badgeClass: string; iconBg: string }
> = {
  campus: {
    label: "Retail Park / Complex",
    description: "Entire retail site, mall complex, or multi-building park.",
    badgeClass: "bg-accent-soft text-accent",
    iconBg: "bg-accent-soft text-accent",
  },
  building: {
    label: "Building",
    description: "A standalone building or tower in your retail hub.",
    badgeClass: "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300",
    iconBg: "bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400",
  },
  block: {
    label: "Block / Wing",
    description: "Wing or block inside a building (e.g. East Wing, Block A).",
    badgeClass: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300",
    iconBg: "bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400",
  },
  floor: {
    label: "Floor",
    description: "Floor level inside a block or building (e.g. Ground Floor).",
    badgeClass: "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
    iconBg: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400",
  },
  zone: {
    label: "Zone / Plaza",
    description: "Named shopping zone, atrium, or arcade section.",
    badgeClass: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
    iconBg: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400",
  },
};

export default function OrganizationLocationsPage() {
  const [data, setData] = useState<LocationsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LocationNode | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [parentId, setParentId] = useState<string>("");
  const [type, setType] = useState<LocationNode["type"]>("building");
  const [addressLine, setAddressLine] = useState("");

  const loadLocations = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ data: LocationsPayload }>("/api/v1/organization/locations");
      setData(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load locations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  const parentNode = useMemo(
    () => (data?.locations ?? []).find((l) => l.id === parentId) ?? null,
    [data?.locations, parentId],
  );

  const validTypes = useMemo(() => {
    const allowedMap = data?.allowed_child_types ?? {
      "": ["campus", "building", "block"],
      campus: ["building", "block", "floor", "zone"],
      building: ["block", "floor", "zone"],
      block: ["floor", "zone"],
      floor: ["zone"],
      zone: ["zone"],
    };
    const key = parentNode ? parentNode.type : "";
    return allowedMap[key] ?? ["building", "block", "floor", "zone"];
  }, [data?.allowed_child_types, parentNode]);

  useEffect(() => {
    if (!validTypes.includes(type) && validTypes.length > 0) {
      setType(validTypes[0] as LocationNode["type"]);
    }
  }, [validTypes, type]);

  function openAddModal(preselectParentId = "") {
    setEditing(null);
    setName("");
    setParentId(preselectParentId);
    setAddressLine("");
    const parentObj = (data?.locations ?? []).find((l) => l.id === preselectParentId);
    const allowed = (data?.allowed_child_types ?? {})[parentObj ? parentObj.type : ""] ?? ["building", "block"];
    setType((allowed[0] ?? "building") as LocationNode["type"]);
    setModalOpen(true);
  }

  function openEditModal(node: LocationNode) {
    setEditing(node);
    setName(node.name);
    setParentId(node.parent_id ?? "");
    setType(node.type);
    setAddressLine(node.address_line ?? "");
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      notify.error("Location name is required.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        type,
        parent_id: parentId || null,
        address_line: addressLine.trim() || null,
      };
      const res = editing
        ? await apiFetch<{ data: LocationsPayload }>(`/api/v1/organization/locations/${editing.id}`, {
            method: "PUT",
            body: JSON.stringify(payload),
          })
        : await apiFetch<{ data: LocationsPayload }>("/api/v1/organization/locations", {
            method: "POST",
            body: JSON.stringify(payload),
          });
      setData(res.data);
      setModalOpen(false);
      notify.success(editing ? "Location updated." : "Location added.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not save location.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(node: LocationNode) {
    const confirmed = await confirmAction({
      title: "Delete location?",
      message: `Delete "${node.name}"? Any nested sub-areas will move up one level.`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) {
      return;
    }
    setDeletingId(node.id);
    try {
      const res = await apiFetch<{ data: LocationsPayload }>(`/api/v1/organization/locations/${node.id}`, {
        method: "DELETE",
      });
      setData(res.data);
      notify.success(`Deleted "${node.name}".`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not delete location.");
    } finally {
      setDeletingId(null);
    }
  }

  async function reorderSiblings(parentKey: string | null, orderedIds: string[]) {
    try {
      const res = await apiFetch<{ data: LocationsPayload }>("/api/v1/organization/locations/reorder", {
        method: "POST",
        body: JSON.stringify({ parent_id: parentKey, ordered_ids: orderedIds }),
      });
      setData(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to reorder locations.");
    }
  }

  function moveSibling(siblings: LocationNode[], idx: number, dir: -1 | 1) {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= siblings.length) return;
    const ids = siblings.map((s) => s.id);
    [ids[idx], ids[nextIdx]] = [ids[nextIdx]!, ids[idx]!];
    void reorderSiblings(siblings[0]?.parent_id ?? null, ids);
  }

  function handleDropOnSibling(siblings: LocationNode[], targetId: string) {
    if (!draggingId || draggingId === targetId) return;
    const fromIdx = siblings.findIndex((s) => s.id === draggingId);
    const toIdx = siblings.findIndex((s) => s.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const ids = siblings.map((s) => s.id);
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved!);
    setDraggingId(null);
    void reorderSiblings(siblings[0]?.parent_id ?? null, ids);
  }

  function renderTreeNodes(nodes: LocationNode[]) {
    return nodes.map((node, idx) => {
      const meta = TYPE_META[node.type] ?? TYPE_META.building;
      return (
        <div key={node.id} className="space-y-2">
          <div
            draggable
            onDragStart={() => setDraggingId(node.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDropOnSibling(nodes, node.id)}
            style={{ marginLeft: `${node.depth * 24}px` }}
            className={`group flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-surface px-4 py-3 transition hover:border-accent/40 ${
              draggingId === node.id ? "border-accent opacity-60" : "border-line"
            }`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="cursor-grab text-muted/60 hover:text-ink" title="Drag to reorder siblings">
                <GripVertical className="h-4 w-4" />
              </span>
              <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${meta.iconBg}`}>
                <Building2 className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-semibold text-ink">{node.name}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}>
                    {meta.label}
                  </span>
                  {node.total_stores_count > 0 ? (
                    <span className="rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                      {node.total_stores_count} store{node.total_stores_count === 1 ? "" : "s"}
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 truncate font-mono text-[11px] text-muted">/{node.slug}</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {nodes.length > 1 ? (
                <>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveSibling(nodes, idx, -1)}
                    title="Move up"
                    className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-bg text-muted transition hover:text-ink disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === nodes.length - 1}
                    onClick={() => moveSibling(nodes, idx, 1)}
                    title="Move down"
                    className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-bg text-muted transition hover:text-ink disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : null}
              <button
                type="button"
                onClick={() => openEditModal(node)}
                title="Edit location"
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-sky-200 bg-sky-50 text-sky-600 transition hover:bg-sky-100 dark:border-sky-900/70 dark:bg-sky-950/50 dark:text-sky-300"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => openAddModal(node.id)}
                title="Add sub-area"
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-accent/25 bg-accent-soft text-accent transition hover:bg-accent hover:text-white"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={deletingId === node.id}
                onClick={() => void handleDelete(node)}
                title="Delete location"
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          {node.children && node.children.length > 0 ? renderTreeNodes(node.children) : null}
        </div>
      );
    });
  }

  const stats = data?.stats ?? { total: 0, top_level: 0, nested: 0, types_in_use: 0, types: [] };

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={<MapPin className="h-5 w-5" />}
        title="Locations"
        description="Define retail parks, buildings, blocks, floors, and zones for your organization directory."
        chips={[
          { label: `${stats.total} total` },
          { label: `${stats.top_level} top-level`, tone: "info" },
          { label: `${stats.nested} nested` },
          { label: `${stats.types_in_use} type${stats.types_in_use === 1 ? "" : "s"}`, tone: "success" },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void loadLocations()} disabled={loading} className="cursor-pointer">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="primary" onClick={() => openAddModal("")} className="cursor-pointer">
              <Plus className="h-4 w-4" />
              Add location
            </Button>
          </div>
        }
      />

      {/* 4-Card KPI Strip (Image 5) */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent">
            <MapPin className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Total Locations</p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.total}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400">
            <Building2 className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Top Level</p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.top_level}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400">
            <Layers className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Nested</p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.nested}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
            <Grid2x2 className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Types in Use</p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.types_in_use}</p>
          </div>
        </div>
      </div>

      {/* Location Structure Card (Image 5) */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-bg text-ink">
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-ink">Location structure</h2>
              <p className="text-xs text-muted">{stats.total} location(s) in your hierarchy.</p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => openAddModal("")} className="cursor-pointer">
            <Plus className="h-3.5 w-3.5" />
            Add top-level area
          </Button>
        </div>

        <p className="mb-4 text-xs text-muted">
          Drag the grip handle on a row (or use the arrows) to reorder siblings at the same level. Use Edit to rename or move an area, or + to nest a sub-area.
        </p>

        {loading ? (
          <div className="space-y-2.5 animate-pulse">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 rounded-xl border border-line bg-bg/50" />
            ))}
          </div>
        ) : (data?.tree ?? []).length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line p-10 text-center">
            <MapPin className="mx-auto h-8 w-8 text-muted/60" />
            <p className="mt-2 text-sm font-semibold text-ink">No locations defined yet</p>
            <p className="mt-1 text-xs text-muted">
              Typical layout: Retail Park / Complex → Building → Block → Floor → Zone.
            </p>
            <div className="mt-4">
              <Button variant="primary" onClick={() => openAddModal("")} className="cursor-pointer">
                <Plus className="h-4 w-4" />
                Add first location
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">{renderTreeNodes(data?.tree ?? [])}</div>
        )}
      </section>

      {/* Add / Edit / Add Sub-Area Modal (Images 6 & 7) */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
              <div className="flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent">
                  <MapPin className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-ink">
                    {editing ? "Edit location" : parentId ? "Add sub-area" : "Add location"}
                  </h2>
                  <p className="text-xs text-muted">
                    Choose what you are adding, name it, and nest it under a parent when needed.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="space-y-5 px-6 py-5">
              {/* Name with 0/255 counter */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Details</p>
                <label className="mt-2 mb-1 block text-xs font-semibold text-ink">Name *</label>
                <div className="relative">
                  <input
                    required
                    maxLength={255}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={parentId ? "e.g. Block A or Ground Floor" : "e.g. Saravam Retail Complex"}
                    className="h-10 w-full rounded-xl border border-line bg-bg pl-3 pr-14 text-sm text-ink outline-none focus:border-accent"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] tabular-nums text-muted">
                    {name.length}/255
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-muted">
                  This location name appears on your public directory filter pills and when assigning member stores.
                </p>
              </div>

              {/* Parent-Filtered Type Cards (Images 6 & 7) */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Type</p>
                <p className="mt-0.5 text-[11.5px] text-muted">Only sensible next levels are shown based on the parent you chose.</p>
                <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {validTypes.map((tKey) => {
                    const meta = TYPE_META[tKey] ?? TYPE_META.building;
                    const selected = type === tKey;
                    return (
                      <button
                        key={tKey}
                        type="button"
                        onClick={() => setType(tKey as LocationNode["type"])}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                          selected
                            ? "border-accent bg-accent-soft/40 ring-1 ring-accent/30"
                            : "border-line bg-bg/40 hover:border-accent/40"
                        }`}
                      >
                        <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${meta.iconBg}`}>
                          <Building2 className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-ink">{meta.label}</span>
                            <span
                              className={`grid size-4 shrink-0 place-items-center rounded-full border ${
                                selected ? "border-accent bg-accent" : "border-line bg-surface"
                              }`}
                            >
                              {selected ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-snug text-muted">{meta.description}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Parent Area Selector */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Placement</p>
                <label className="mt-1.5 mb-1 block text-xs font-semibold text-ink">Parent area</label>
                <select
                  value={parentId}
                  onChange={(e) => setParentId(e.target.value)}
                  className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                >
                  <option value="">No parent (top-level area)</option>
                  {(data?.locations ?? [])
                    .filter((l) => l.id !== editing?.id)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.path_label} · {TYPE_META[l.type]?.label ?? l.type}
                      </option>
                    ))}
                </select>
                <p className="mt-1.5 text-[11px] text-muted">
                  Typical layout: Building → Block → Floor → Zone. Example: East Complex → Floor 1 → Electronics Plaza.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)} className="cursor-pointer">
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={saving} className="cursor-pointer">
                  {saving ? "Saving..." : editing ? "Save changes" : "+ Save"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
