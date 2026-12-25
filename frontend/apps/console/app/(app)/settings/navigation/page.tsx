"use client";

import {
  ErrorStateBanner,
  SettingsToggleRow,
  StickySettingsSaveBar,
  cn,
  confirmAction,
  notify,
} from "@selfx/ui";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  PanelLeft,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Store,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  CORE_LOCKED_SIDEBAR_SET,
  DEFAULT_SIDEBAR_LAYOUT,
  MAX_GROUP_LABEL_LENGTH,
  MAX_SIDEBAR_GROUPS,
  SIDEBAR_ITEM_META_BY_HREF,
  SIDEBAR_LAYOUT_UPDATED_EVENT,
  cloneSidebarLayout,
  normalizeClientSidebarLayout,
  sanitizeSectionLabel,
  slugifySectionId,
  type CanonicalSidebarItemMeta,
  type SidebarLayoutConfig,
  type SidebarLayoutGroup,
} from "@/lib/sidebar-layout";

function readXsrfCookie(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

async function ensureXsrfToken(): Promise<string> {
  const existing = readXsrfCookie();
  if (existing) return existing;
  try {
    await fetch("/sanctum/csrf-cookie", { credentials: "include" });
  } catch {
    // ignore csrf bootstrap failures and let the API call report any auth issue
  }
  return readXsrfCookie();
}

async function apiJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(method !== "GET" && method !== "HEAD" ? { "Content-Type": "application/json" } : {}),
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (method !== "GET" && method !== "HEAD") {
    headers["X-XSRF-TOKEN"] = await ensureXsrfToken();
  }
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const firstFieldError =
      json?.errors && typeof json.errors === "object"
        ? Object.values(json.errors as Record<string, string[]>).flat()[0]
        : null;
    throw new Error(
      firstFieldError ||
        json?.error?.message ||
        json?.message ||
        `Request failed (${res.status})`,
    );
  }
  return json as T;
}

interface NavigationLayoutApiPayload {
  show_headings?: boolean;
  groups?: SidebarLayoutGroup[];
  hidden_items?: string[];
  layout?: Partial<SidebarLayoutConfig>;
  is_customized?: boolean;
  default_layout?: Partial<SidebarLayoutConfig>;
  locked_items?: string[];
}

interface StaffMePayload {
  data?: {
    tenant?: { name?: string };
    store?: { name?: string };
    business_modules?: Record<string, boolean>;
    business_features?: Record<string, boolean>;
    enabled_features?: Record<string, boolean>;
  };
}

interface DragState {
  href: string;
  fromGroupId: string;
}

interface DropIndicator {
  groupId: string;
  targetHref: string | null;
  position: "before" | "after" | "append";
}

function serializeLayout(layout: SidebarLayoutConfig): string {
  return JSON.stringify({
    show_headings: Boolean(layout.show_headings),
    groups: layout.groups.map((g) => ({
      id: g.id,
      label: sanitizeSectionLabel(g.label),
      items: g.items,
    })),
    hidden_items: [...layout.hidden_items].sort(),
  });
}

function extractLayout(data: NavigationLayoutApiPayload | null | undefined): SidebarLayoutConfig {
  if (!data) return cloneSidebarLayout(DEFAULT_SIDEBAR_LAYOUT);
  if (data.layout && typeof data.layout === "object") {
    return normalizeClientSidebarLayout(data.layout);
  }
  return normalizeClientSidebarLayout(data);
}

export default function TenantNavigationSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [storeName, setStoreName] = useState("Your Store");
  const [businessModules, setBusinessModules] = useState<Record<string, boolean>>({});
  const [businessFeatures, setBusinessFeatures] = useState<Record<string, boolean>>({});
  const [lockedItems, setLockedItems] = useState<ReadonlySet<string>>(CORE_LOCKED_SIDEBAR_SET);

  const [layout, setLayout] = useState<SidebarLayoutConfig>(() =>
    cloneSidebarLayout(DEFAULT_SIDEBAR_LAYOUT),
  );
  const [savedLayout, setSavedLayout] = useState<SidebarLayoutConfig>(() =>
    cloneSidebarLayout(DEFAULT_SIDEBAR_LAYOUT),
  );
  const [isCustomized, setIsCustomized] = useState(false);

  const [addingSection, setAddingSection] = useState(false);
  const [newSectionLabel, setNewSectionLabel] = useState("");
  const [newSectionError, setNewSectionError] = useState<string | null>(null);
  const newSectionInputRef = useRef<HTMLInputElement | null>(null);

  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [navRes, meRes] = await Promise.all([
        apiJson<{ data?: NavigationLayoutApiPayload }>("/api/v1/tenant/navigation-layout"),
        apiJson<StaffMePayload>("/api/v1/auth/staff/me").catch(() => null),
      ]);

      const normalized = extractLayout(navRes.data);
      setLayout(cloneSidebarLayout(normalized));
      setSavedLayout(cloneSidebarLayout(normalized));
      setIsCustomized(Boolean(navRes.data?.is_customized));

      if (Array.isArray(navRes.data?.locked_items) && navRes.data.locked_items.length > 0) {
        setLockedItems(new Set([...CORE_LOCKED_SIDEBAR_SET, ...navRes.data.locked_items]));
      }

      if (meRes?.data) {
        setStoreName(meRes.data.tenant?.name || meRes.data.store?.name || "Your Store");
        if (meRes.data.business_modules && typeof meRes.data.business_modules === "object") {
          setBusinessModules(meRes.data.business_modules);
        }
        const rawFeatures = meRes.data.business_features ?? meRes.data.enabled_features;
        if (rawFeatures && typeof rawFeatures === "object") {
          setBusinessFeatures(rawFeatures);
        }
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not load sidebar navigation layout.";
      setLoadError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (addingSection) {
      newSectionInputRef.current?.focus();
    }
  }, [addingSection]);

  const isPlatformDisabled = useCallback(
    (meta: CanonicalSidebarItemMeta): boolean => {
      if (meta.isCore) return false;
      if (meta.moduleKey && businessModules[meta.moduleKey] === false) return true;
      if (meta.leafFeatureKey && businessFeatures[meta.leafFeatureKey] === false) return true;
      return false;
    },
    [businessModules, businessFeatures],
  );

  const hiddenSet = useMemo(() => new Set(layout.hidden_items), [layout.hidden_items]);

  const isDirty = useMemo(
    () => serializeLayout(layout) !== serializeLayout(savedLayout),
    [layout, savedLayout],
  );

  const emptyHeadingGroupIds = useMemo(() => {
    const ids = new Set<string>();
    for (const group of layout.groups) {
      if (sanitizeSectionLabel(group.label).length === 0) {
        ids.add(group.id);
      }
    }
    return ids;
  }, [layout.groups]);

  const hasValidationErrors = emptyHeadingGroupIds.size > 0;

  const stats = useMemo(() => {
    let visible = 0;
    let hidden = 0;
    let platformDisabled = 0;

    for (const group of layout.groups) {
      for (const href of group.items) {
        const meta = SIDEBAR_ITEM_META_BY_HREF[href];
        if (!meta) continue;
        if (isPlatformDisabled(meta)) {
          platformDisabled += 1;
        } else if (!lockedItems.has(href) && hiddenSet.has(href)) {
          hidden += 1;
        } else {
          visible += 1;
        }
      }
    }

    return { visible, hidden, platformDisabled };
  }, [layout.groups, hiddenSet, lockedItems, isPlatformDisabled]);

  const previewGroups = useMemo(() => {
    return layout.groups
      .map((group) => {
        const visibleItems = group.items
          .map((href) => SIDEBAR_ITEM_META_BY_HREF[href])
          .filter((meta): meta is CanonicalSidebarItemMeta => {
            if (!meta) return false;
            if (isPlatformDisabled(meta)) return false;
            if (!lockedItems.has(meta.href) && hiddenSet.has(meta.href)) return false;
            return true;
          });
        return {
          id: group.id,
          label: sanitizeSectionLabel(group.label) || "Untitled Section",
          items: visibleItems,
        };
      })
      .filter((group) => group.items.length > 0);
  }, [layout.groups, hiddenSet, lockedItems, isPlatformDisabled]);

  const handleToggleHeadings = (checked: boolean) => {
    setLayout((prev) => ({ ...prev, show_headings: checked }));
  };

  const handleAddSection = () => {
    const cleaned = sanitizeSectionLabel(newSectionLabel);
    if (!cleaned) {
      setNewSectionError("Enter a section name (ampersands are automatically removed).");
      return;
    }
    if (layout.groups.length >= MAX_SIDEBAR_GROUPS) {
      setNewSectionError(`You can create up to ${MAX_SIDEBAR_GROUPS} sidebar sections.`);
      return;
    }
    const existingIds = new Set(layout.groups.map((g) => g.id));
    const nextId = slugifySectionId(cleaned, existingIds);

    setLayout((prev) => ({
      ...prev,
      groups: [...prev.groups, { id: nextId, label: cleaned, items: [] }],
    }));
    setNewSectionLabel("");
    setNewSectionError(null);
    setAddingSection(false);
  };

  const handleRenameSection = (groupId: string, nextValue: string) => {
    setLayout((prev) => ({
      ...prev,
      groups: prev.groups.map((g) =>
        g.id === groupId ? { ...g, label: nextValue.slice(0, MAX_GROUP_LABEL_LENGTH) } : g,
      ),
    }));
  };

  const handleBlurSectionLabel = (groupId: string) => {
    setLayout((prev) => ({
      ...prev,
      groups: prev.groups.map((g) => {
        if (g.id !== groupId) return g;
        const cleaned = sanitizeSectionLabel(g.label);
        return { ...g, label: cleaned };
      }),
    }));
  };

  const handleMoveSection = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= layout.groups.length) return;
    setLayout((prev) => {
      const next = [...prev.groups];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return { ...prev, groups: next };
    });
  };

  const handleDeleteSection = (groupId: string) => {
    if (layout.groups.length <= 1) return;
    setLayout((prev) => {
      const target = prev.groups.find((g) => g.id === groupId);
      if (!target) return prev;
      const remaining = prev.groups
        .filter((g) => g.id !== groupId)
        .map((g) => ({ ...g, items: [...g.items] }));
      if (remaining.length === 0) return prev;
      if (target.items.length > 0) {
        remaining[0].items.push(...target.items);
      }
      return { ...prev, groups: remaining };
    });
  };

  const handleMoveItemWithinGroup = (groupId: string, itemIdx: number, direction: -1 | 1) => {
    setLayout((prev) => ({
      ...prev,
      groups: prev.groups.map((group) => {
        if (group.id !== groupId) return group;
        const nextIdx = itemIdx + direction;
        if (nextIdx < 0 || nextIdx >= group.items.length) return group;
        const items = [...group.items];
        const [moved] = items.splice(itemIdx, 1);
        items.splice(nextIdx, 0, moved);
        return { ...group, items };
      }),
    }));
  };

  const handleMoveItemToSection = (href: string, fromGroupId: string, toGroupId: string) => {
    if (fromGroupId === toGroupId) return;
    setLayout((prev) => ({
      ...prev,
      groups: prev.groups.map((group) => {
        if (group.id === fromGroupId) {
          return { ...group, items: group.items.filter((h) => h !== href) };
        }
        if (group.id === toGroupId) {
          return { ...group, items: [...group.items.filter((h) => h !== href), href] };
        }
        return group;
      }),
    }));
  };

  const handleToggleItemVisibility = (href: string, visible: boolean) => {
    if (lockedItems.has(href)) return;
    setLayout((prev) => {
      const nextHidden = new Set(prev.hidden_items);
      if (visible) {
        nextHidden.delete(href);
      } else {
        nextHidden.add(href);
      }
      return { ...prev, hidden_items: Array.from(nextHidden) };
    });
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, href: string, fromGroupId: string) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", href);
    setDragState({ href, fromGroupId });
  };

  const handleItemDragOver = (
    event: DragEvent<HTMLDivElement>,
    groupId: string,
    targetHref: string,
  ) => {
    if (!dragState) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";

    const rect = event.currentTarget.getBoundingClientRect();
    const midpoint = rect.top + rect.height / 2;
    const position: "before" | "after" = event.clientY < midpoint ? "before" : "after";

    setDropIndicator((prev) =>
      prev &&
      prev.groupId === groupId &&
      prev.targetHref === targetHref &&
      prev.position === position
        ? prev
        : { groupId, targetHref, position },
    );
  };

  const handleGroupDragOver = (event: DragEvent<HTMLDivElement>, groupId: string) => {
    if (!dragState) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropIndicator((prev) =>
      prev && prev.groupId === groupId && prev.targetHref === null
        ? prev
        : { groupId, targetHref: null, position: "append" },
    );
  };

  const commitDrop = (
    draggedHref: string,
    targetGroupId: string,
    targetHref: string | null,
    position: "before" | "after" | "append",
  ) => {
    setLayout((prev) => {
      const cleanedGroups = prev.groups.map((group) => ({
        ...group,
        items: group.items.filter((h) => h !== draggedHref),
      }));

      const nextGroups = cleanedGroups.map((group) => {
        if (group.id !== targetGroupId) return group;
        const items = [...group.items];
        if (targetHref && position !== "append") {
          const idx = items.indexOf(targetHref);
          if (idx >= 0) {
            items.splice(position === "after" ? idx + 1 : idx, 0, draggedHref);
            return { ...group, items };
          }
        }
        items.push(draggedHref);
        return { ...group, items };
      });

      return { ...prev, groups: nextGroups };
    });
  };

  const handleDropOnItem = (
    event: DragEvent<HTMLDivElement>,
    groupId: string,
    targetHref: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const activeHref = dragState?.href || event.dataTransfer.getData("text/plain");
    if (!activeHref || activeHref === targetHref) {
      setDragState(null);
      setDropIndicator(null);
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const position: "before" | "after" =
      event.clientY < rect.top + rect.height / 2 ? "before" : "after";

    commitDrop(activeHref, groupId, targetHref, position);
    setDragState(null);
    setDropIndicator(null);
  };

  const handleDropOnGroup = (event: DragEvent<HTMLDivElement>, groupId: string) => {
    event.preventDefault();
    const activeHref = dragState?.href || event.dataTransfer.getData("text/plain");
    if (!activeHref) {
      setDragState(null);
      setDropIndicator(null);
      return;
    }
    commitDrop(activeHref, groupId, null, "append");
    setDragState(null);
    setDropIndicator(null);
  };

  const handleDragEnd = () => {
    setDragState(null);
    setDropIndicator(null);
  };

  const handleDiscard = () => {
    setLayout(cloneSidebarLayout(savedLayout));
    setAddingSection(false);
    setNewSectionLabel("");
    setNewSectionError(null);
  };

  const handleSave = async () => {
    if (hasValidationErrors) {
      notify.error("Please enter a valid heading for every sidebar section.");
      return;
    }
    setSaving(true);
    try {
      const seenIds = new Set<string>();
      const payload: SidebarLayoutConfig = {
        show_headings: Boolean(layout.show_headings),
        groups: layout.groups.map((g, idx) => {
          const cleanLabel = sanitizeSectionLabel(g.label) || `Section ${idx + 1}`;
          const id = slugifySectionId(g.id || cleanLabel, seenIds);
          seenIds.add(id);
          return {
            id,
            label: cleanLabel,
            items: g.items,
          };
        }),
        hidden_items: layout.hidden_items.filter((href) => !lockedItems.has(href)),
      };

      const res = await apiJson<{ data?: NavigationLayoutApiPayload }>(
        "/api/v1/tenant/navigation-layout",
        {
          method: "PUT",
          body: JSON.stringify(payload),
        },
      );

      const saved = extractLayout(res.data ?? payload);
      setLayout(cloneSidebarLayout(saved));
      setSavedLayout(cloneSidebarLayout(saved));
      setIsCustomized(true);

      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent(SIDEBAR_LAYOUT_UPDATED_EVENT, {
            detail: saved,
          }),
        );
      }

      notify.success("Sidebar navigation layout saved.");
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : "Could not save sidebar navigation layout.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    const confirmed = await confirmAction({
      title: "Reset sidebar navigation to default?",
      message:
        "This restores all 6 default sections (Main, Sales, Catalog, Growth, Team, System), turns section headings back on, and un-hides all hidden menu items.",
      confirmLabel: "Reset to Default",
      cancelLabel: "Cancel",
      tone: "warning",
    });
    if (!confirmed) return;

    setResetting(true);
    try {
      const res = await apiJson<{ data?: NavigationLayoutApiPayload }>(
        "/api/v1/tenant/navigation-layout/reset",
        {
          method: "POST",
        },
      );
      const restored = extractLayout(res.data ?? DEFAULT_SIDEBAR_LAYOUT);
      setLayout(cloneSidebarLayout(restored));
      setSavedLayout(cloneSidebarLayout(restored));
      setIsCustomized(false);
      setAddingSection(false);
      setNewSectionLabel("");
      setNewSectionError(null);

      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent(SIDEBAR_LAYOUT_UPDATED_EVENT, {
            detail: restored,
          }),
        );
      }

      notify.success("Sidebar navigation restored to default.");
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : "Could not reset sidebar navigation layout.",
      );
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1360px] pb-10">
      {/* Breadcrumb + Header */}
      <div className="mb-6">
        <nav
          aria-label="Breadcrumb"
          className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted"
        >
          <Link href="/settings" className="transition-colors hover:text-ink">
            Settings
          </Link>
          <ChevronRight size={13} className="text-faint" />
          <span className="text-ink">Navigation</span>
        </nav>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-xs">
              <PanelLeft size={20} strokeWidth={1.75} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[22px] font-semibold tracking-tight text-ink sm:text-[24px]">
                  Sidebar Navigation
                </h1>
                <span
                  className={cn(
                    "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                    isCustomized
                      ? "border-accent/25 bg-accent-soft text-accent"
                      : "border-line bg-surface-muted text-muted",
                  )}
                >
                  {isCustomized ? "Custom layout" : "Default layout"}
                </span>
              </div>
              <p className="mt-0.5 text-sm text-muted">
                Organize your workspace menu sections, reorder navigation items, and choose whether
                section headings are shown.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void handleReset()}
              disabled={loading || resetting || saving}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink shadow-2xs transition hover:border-accent/35 hover:bg-surface-muted disabled:pointer-events-none disabled:opacity-50"
            >
              <RotateCcw size={14} className={resetting ? "animate-spin" : ""} />
              <span>{resetting ? "Resetting..." : "Reset to Default"}</span>
            </button>
          </div>
        </div>
      </div>

      {loadError ? (
        <ErrorStateBanner
          title="Could not load sidebar navigation settings"
          message={loadError}
          onRetry={() => void loadData()}
          className="mb-6"
        />
      ) : null}

      {loading ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="space-y-5 xl:col-span-8">
            <div className="h-28 animate-pulse rounded-2xl border border-line bg-surface-muted/60" />
            <div className="h-64 animate-pulse rounded-2xl border border-line bg-surface-muted/60" />
            <div className="h-64 animate-pulse rounded-2xl border border-line bg-surface-muted/60" />
          </div>
          <div className="xl:col-span-4">
            <div className="h-[460px] animate-pulse rounded-2xl border border-line bg-surface-muted/60" />
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
            {/* Left Column: Display Options + Sections & Items Studio */}
            <div className="space-y-5 xl:col-span-8">
              {/* Card 1: Display Options */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="mb-3.5">
                  <h2 className="text-[15px] font-semibold text-ink">Display Options</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Control how menu sections are visually labeled across your workspace sidebar.
                  </p>
                </div>

                <SettingsToggleRow
                  id="toggle-show-sidebar-headings"
                  title="Show sidebar section headings"
                  description="Display uppercase section labels (Main, Sales, Catalog, etc.) above grouped navigation items."
                  checked={layout.show_headings}
                  onChange={handleToggleHeadings}
                />
              </section>

              {/* Card 2: Sections & Menu Items */}
              <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-ink">Sections &amp; Menu Items</h2>
                      <span className="rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                        {layout.groups.length} / {MAX_SIDEBAR_GROUPS} sections
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      Drag items to reorder or move between sections, rename headings inline, or
                      hide unused sections from the sidebar.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setAddingSection((prev) => !prev);
                      setNewSectionError(null);
                    }}
                    disabled={layout.groups.length >= MAX_SIDEBAR_GROUPS}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-2xs transition hover:border-accent/40 hover:bg-accent-soft/50 hover:text-accent disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Plus size={14} strokeWidth={2} />
                    <span>Add Section</span>
                  </button>
                </div>

                {/* Inline Add Section Composer */}
                {addingSection ? (
                  <div className="mb-4 rounded-xl border border-accent/30 bg-accent-soft/25 p-3.5">
                    <label
                      htmlFor="new-section-heading-input"
                      className="block text-xs font-semibold text-ink"
                    >
                      New section heading
                    </label>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input
                        ref={newSectionInputRef}
                        id="new-section-heading-input"
                        type="text"
                        maxLength={MAX_GROUP_LABEL_LENGTH}
                        value={newSectionLabel}
                        onChange={(e) => {
                          setNewSectionLabel(e.target.value);
                          if (newSectionError) setNewSectionError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddSection();
                          } else if (e.key === "Escape") {
                            setAddingSection(false);
                            setNewSectionLabel("");
                            setNewSectionError(null);
                          }
                        }}
                        placeholder="e.g. Daily Ops, Back Office, Quick Access"
                        className="h-9 min-w-[220px] flex-1 rounded-xl border border-line bg-surface px-3 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                      />
                      <button
                        type="button"
                        onClick={handleAddSection}
                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover"
                      >
                        <Plus size={14} />
                        <span>Create Section</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingSection(false);
                          setNewSectionLabel("");
                          setNewSectionError(null);
                        }}
                        aria-label="Cancel adding section"
                        className="inline-flex size-9 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
                      >
                        <X size={15} />
                      </button>
                    </div>
                    {newSectionError ? (
                      <p className="mt-1.5 text-xs font-medium text-danger">{newSectionError}</p>
                    ) : (
                      <p className="mt-1.5 text-[11px] text-muted">
                        Up to {MAX_GROUP_LABEL_LENGTH} characters. Move items into this section
                        using drag-and-drop or the &ldquo;Move to&rdquo; selector.
                      </p>
                    )}
                  </div>
                ) : null}

                {/* Section Cards */}
                <div className="space-y-4">
                  {layout.groups.map((group, groupIdx) => {
                    const isGroupDropTarget =
                      dropIndicator?.groupId === group.id && dropIndicator.targetHref === null;
                    const hasEmptyHeading = emptyHeadingGroupIds.has(group.id);
                    const canDeleteGroup = layout.groups.length > 1;

                    return (
                      <div
                        key={group.id}
                        onDragOver={(e) => handleGroupDragOver(e, group.id)}
                        onDrop={(e) => handleDropOnGroup(e, group.id)}
                        className={cn(
                          "rounded-2xl border bg-bg/35 transition-all",
                          isGroupDropTarget
                            ? "border-accent/60 bg-accent-soft/20 ring-2 ring-accent/30"
                            : "border-line",
                        )}
                      >
                        {/* Section Header */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 px-3.5 py-2.5">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-[11px] font-semibold tabular-nums text-muted">
                              {groupIdx + 1}
                            </span>

                            <div className="group/input relative flex min-w-0 max-w-[260px] flex-1 items-center">
                              <input
                                type="text"
                                value={group.label}
                                maxLength={MAX_GROUP_LABEL_LENGTH}
                                onChange={(e) => handleRenameSection(group.id, e.target.value)}
                                onBlur={() => handleBlurSectionLabel(group.id)}
                                aria-label={`Section ${groupIdx + 1} heading`}
                                placeholder="Section heading..."
                                className={cn(
                                  "h-8 w-full rounded-lg border px-2.5 pr-7 text-[13px] font-semibold text-ink transition focus:bg-surface focus:outline-none focus:ring-2",
                                  hasEmptyHeading
                                    ? "border-danger bg-surface focus:border-danger focus:ring-danger/20"
                                    : "border-transparent bg-transparent hover:border-line hover:bg-surface focus:border-accent focus:ring-accent/20",
                                )}
                              />
                              <Pencil
                                size={12}
                                className="pointer-events-none absolute right-2 text-faint opacity-0 transition-opacity group-hover/input:opacity-100"
                              />
                            </div>

                            <span className="shrink-0 rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                              {group.items.length}{" "}
                              {group.items.length === 1 ? "item" : "items"}
                            </span>

                            {!layout.show_headings ? (
                              <span className="hidden shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-faint sm:inline-flex">
                                Heading hidden
                              </span>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleMoveSection(groupIdx, -1)}
                              disabled={groupIdx === 0}
                              title="Move section up"
                              aria-label={`Move section ${group.label || groupIdx + 1} up`}
                              className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-lg border border-transparent text-muted transition hover:border-line hover:bg-surface hover:text-ink disabled:pointer-events-none disabled:opacity-35"
                            >
                              <ArrowUp size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveSection(groupIdx, 1)}
                              disabled={groupIdx === layout.groups.length - 1}
                              title="Move section down"
                              aria-label={`Move section ${group.label || groupIdx + 1} down`}
                              className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-lg border border-transparent text-muted transition hover:border-line hover:bg-surface hover:text-ink disabled:pointer-events-none disabled:opacity-35"
                            >
                              <ArrowDown size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSection(group.id)}
                              disabled={!canDeleteGroup}
                              title={
                                canDeleteGroup
                                  ? group.items.length > 0
                                    ? "Delete section (moves items to the first remaining section)"
                                    : "Delete empty section"
                                  : "At least one section is required"
                              }
                              aria-label={`Delete section ${group.label || groupIdx + 1}`}
                              className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-lg border border-transparent text-muted transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:hover:border-rose-900/60 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 disabled:pointer-events-none disabled:opacity-30"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        {hasEmptyHeading ? (
                          <div className="border-b border-danger/20 bg-danger-soft/50 px-4 py-1.5 text-[11.5px] font-medium text-danger">
                            Section heading cannot be empty. Enter a short name before saving.
                          </div>
                        ) : null}

                        {/* Items inside this Section */}
                        <div className="space-y-1.5 p-2.5">
                          {group.items.length === 0 ? (
                            <div
                              onDragOver={(e) => handleGroupDragOver(e, group.id)}
                              onDrop={(e) => handleDropOnGroup(e, group.id)}
                              className={cn(
                                "flex items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center text-xs transition-colors",
                                isGroupDropTarget
                                  ? "border-accent bg-accent-soft/30 font-medium text-accent"
                                  : "border-line text-faint",
                              )}
                            >
                              Drop menu items here or move an item from another section
                            </div>
                          ) : (
                            group.items.map((href, itemIdx) => {
                              const meta = SIDEBAR_ITEM_META_BY_HREF[href];
                              if (!meta) return null;
                              const Icon = meta.icon;
                              const isCore = lockedItems.has(href) || meta.isCore;
                              const platformOff = isPlatformDisabled(meta);
                              const isHidden = !isCore && !platformOff && hiddenSet.has(href);
                              const isDragging = dragState?.href === href;
                              const isDropBefore =
                                dropIndicator?.groupId === group.id &&
                                dropIndicator.targetHref === href &&
                                dropIndicator.position === "before";
                              const isDropAfter =
                                dropIndicator?.groupId === group.id &&
                                dropIndicator.targetHref === href &&
                                dropIndicator.position === "after";

                              return (
                                <div
                                  key={href}
                                  draggable
                                  onDragStart={(e) => handleDragStart(e, href, group.id)}
                                  onDragOver={(e) => handleItemDragOver(e, group.id, href)}
                                  onDrop={(e) => handleDropOnItem(e, group.id, href)}
                                  onDragEnd={handleDragEnd}
                                  className={cn(
                                    "group/row relative flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-surface px-3 py-2.5 transition-all",
                                    isDragging
                                      ? "scale-[0.99] border-accent/50 opacity-50 shadow-sm"
                                      : "border-line hover:border-accent/35",
                                    platformOff ? "bg-surface-muted/45 opacity-70" : "",
                                    isHidden ? "bg-surface-muted/35" : "",
                                    isDropBefore ? "border-t-2 border-t-accent" : "",
                                    isDropAfter ? "border-b-2 border-b-accent" : "",
                                  )}
                                >
                                  {/* Left: Drag Handle + Icon + Label & Meta */}
                                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                    <span
                                      aria-hidden="true"
                                      title="Drag to reorder or move to another section"
                                      className="cursor-grab text-faint transition-colors group-hover/row:text-muted active:cursor-grabbing"
                                    >
                                      <GripVertical size={15} />
                                    </span>

                                    <span
                                      className={cn(
                                        "grid size-8 shrink-0 place-items-center rounded-lg border transition-colors",
                                        isHidden || platformOff
                                          ? "border-line bg-surface-muted text-faint"
                                          : "border-line bg-surface-muted/70 text-ink",
                                      )}
                                    >
                                      <Icon size={15} strokeWidth={1.75} />
                                    </span>

                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span
                                          className={cn(
                                            "truncate text-[13.5px] font-medium",
                                            isHidden || platformOff
                                              ? "text-muted line-through decoration-faint/60"
                                              : "text-ink",
                                          )}
                                        >
                                          {meta.label}
                                        </span>

                                        {meta.childCount > 0 ? (
                                          <span className="inline-flex items-center rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-muted">
                                            {meta.childCount} sub-items
                                          </span>
                                        ) : null}

                                        {platformOff ? (
                                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                                            <ShieldAlert size={11} />
                                            Managed by Platform Admin
                                          </span>
                                        ) : isHidden ? (
                                          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-muted">
                                            <EyeOff size={10.5} />
                                            Hidden
                                          </span>
                                        ) : null}
                                      </div>

                                      <p className="truncate text-[11.5px] text-muted">
                                        {meta.description}
                                      </p>
                                    </div>
                                  </div>

                                  {/* Right: Keyboard Up/Down + Move-to Dropdown + Core Lock / Switch */}
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <div className="flex items-center rounded-lg border border-line bg-bg/60 p-0.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleMoveItemWithinGroup(group.id, itemIdx, -1)
                                        }
                                        disabled={itemIdx === 0}
                                        title={`Move ${meta.label} up`}
                                        aria-label={`Move ${meta.label} up`}
                                        className="inline-flex size-6.5 cursor-pointer items-center justify-center rounded-md text-muted transition hover:bg-surface hover:text-ink disabled:pointer-events-none disabled:opacity-30"
                                      >
                                        <ChevronUp size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleMoveItemWithinGroup(group.id, itemIdx, 1)
                                        }
                                        disabled={itemIdx === group.items.length - 1}
                                        title={`Move ${meta.label} down`}
                                        aria-label={`Move ${meta.label} down`}
                                        className="inline-flex size-6.5 cursor-pointer items-center justify-center rounded-md text-muted transition hover:bg-surface hover:text-ink disabled:pointer-events-none disabled:opacity-30"
                                      >
                                        <ChevronDown size={14} />
                                      </button>
                                    </div>

                                    {layout.groups.length > 1 ? (
                                      <select
                                        value={group.id}
                                        onChange={(e) =>
                                          handleMoveItemToSection(href, group.id, e.target.value)
                                        }
                                        aria-label={`Move ${meta.label} to section`}
                                        title={`Move ${meta.label} to another section`}
                                        className="h-8 max-w-[132px] cursor-pointer rounded-lg border border-line bg-surface px-2 text-xs font-medium text-ink transition hover:border-accent/35 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                                      >
                                        {layout.groups.map((targetGroup, tIdx) => (
                                          <option key={targetGroup.id} value={targetGroup.id}>
                                            {targetGroup.id === group.id
                                              ? sanitizeSectionLabel(targetGroup.label) ||
                                                `Section ${tIdx + 1}`
                                              : `Move to ${sanitizeSectionLabel(targetGroup.label) || `Section ${tIdx + 1}`}`}
                                          </option>
                                        ))}
                                      </select>
                                    ) : null}

                                    <div className="flex w-[74px] justify-end">
                                      {isCore ? (
                                        <span
                                          title="Core navigation item — always visible so you cannot lock yourself out"
                                          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2.5 py-1 text-[11px] font-medium text-muted"
                                        >
                                          <Lock size={11} />
                                          Core
                                        </span>
                                      ) : platformOff ? (
                                        <span
                                          title="Disabled by Platform Admin — cannot be enabled here"
                                          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2 py-1 text-[11px] font-medium text-faint"
                                        >
                                          <Lock size={11} />
                                          Off
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          role="switch"
                                          aria-checked={!isHidden}
                                          aria-label={`${isHidden ? "Show" : "Hide"} ${meta.label} in sidebar`}
                                          title={
                                            isHidden
                                              ? `Show ${meta.label} in sidebar`
                                              : `Hide ${meta.label} from sidebar`
                                          }
                                          onClick={() =>
                                            handleToggleItemVisibility(href, isHidden)
                                          }
                                          className={cn(
                                            "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
                                            !isHidden
                                              ? "border-accent bg-accent"
                                              : "border-muted/30 bg-surface-muted",
                                          )}
                                        >
                                          <span
                                            aria-hidden="true"
                                            className={cn(
                                              "pointer-events-none inline-block size-4.5 rounded-full bg-surface shadow-sm transition-transform",
                                              !isHidden ? "translate-x-5" : "translate-x-0.5",
                                            )}
                                          />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* Right Sticky Column: Live Sidebar Preview + Governance Note */}
            <aside className="space-y-4 xl:sticky xl:top-20 xl:col-span-4">
              {/* Live Sidebar Preview Card */}
              <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Eye size={15} className="text-accent" />
                    <h2 className="text-[13.5px] font-semibold text-ink">Live Sidebar Preview</h2>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
                        layout.show_headings
                          ? "border-accent/25 bg-accent-soft text-accent"
                          : "border-line bg-surface-muted text-muted",
                      )}
                    >
                      {layout.show_headings ? "Headings ON" : "Headings OFF"}
                    </span>
                    <span className="rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-muted">
                      {stats.visible} visible
                    </span>
                  </div>
                </div>

                {/* Miniature Flush Sidebar Replica */}
                <div className="bg-bg/55 p-3.5">
                  <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
                    {/* Mini Brand Top */}
                    <div className="flex items-center gap-2.5 border-b border-line/80 px-3 py-2.5">
                      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink">
                        <Store size={14} strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink">{storeName}</p>
                        <p className="text-[10px] text-faint">Store Console</p>
                      </div>
                    </div>

                    {/* Mini Nav List */}
                    <div className="max-h-[460px] overflow-y-auto px-2 py-2">
                      {previewGroups.map((group, groupIdx) => (
                        <div key={group.id} className="last:mb-0">
                          {layout.show_headings ? (
                            <p
                              className={cn(
                                "px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted/80",
                                groupIdx > 0 ? "pt-3" : "pt-1",
                              )}
                            >
                              {group.label}
                            </p>
                          ) : groupIdx > 0 ? (
                            <div className="my-1.5 border-t border-line/60" />
                          ) : null}

                          <ul className="space-y-0.5">
                            {group.items.map((item) => {
                              const Icon = item.icon;
                              const isHighlighted = item.href === "/settings";
                              return (
                                <li
                                  key={item.href}
                                  className={cn(
                                    "flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[12px] transition-colors",
                                    isHighlighted
                                      ? "bg-accent-soft font-semibold text-accent"
                                      : "font-normal text-ink/85",
                                  )}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <Icon
                                      size={14}
                                      strokeWidth={1.75}
                                      className={cn(
                                        "shrink-0",
                                        isHighlighted ? "text-accent" : "text-muted",
                                      )}
                                    />
                                    <span className="truncate">{item.label}</span>
                                  </span>
                                  {item.childCount > 0 ? (
                                    <ChevronDown
                                      size={12}
                                      className={cn(
                                        "shrink-0",
                                        isHighlighted ? "text-accent/70" : "text-faint",
                                      )}
                                    />
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Concise Governance Note */}
              <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-surface text-accent">
                    <ShieldCheck size={14} strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0 space-y-1.5">
                    <h3 className="text-xs font-semibold text-ink">Visibility &amp; Governance</h3>
                    <p className="text-xs leading-relaxed text-muted">
                      Hidden items stay accessible by direct link. Module &amp; staff permission
                      restrictions always apply.
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted">
                        Core locked: Dashboard, Settings
                      </span>
                      {stats.hidden > 0 ? (
                        <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-muted">
                          {stats.hidden} hidden by workspace
                        </span>
                      ) : null}
                      {stats.platformDisabled > 0 ? (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                          {stats.platformDisabled} platform-managed
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </aside>
          </div>

          {/* Sticky Bottom Save Bar */}
          <StickySettingsSaveBar
            title="Sidebar Navigation"
            icon={<PanelLeft size={17} strokeWidth={1.75} />}
            saving={saving}
            isDirty={isDirty}
            saveLabel="Save Layout"
            discardLabel="Discard"
            dirtyLabel="Unsaved sidebar layout changes"
            cleanLabel="Sidebar layout is up to date"
            onSave={() => void handleSave()}
            onDiscard={handleDiscard}
            disabled={!isDirty || hasValidationErrors || resetting}
            unsavedGuardLabel="sidebar navigation layout"
          />
        </>
      )}
    </div>
  );
}
