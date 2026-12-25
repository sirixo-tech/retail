"use client";

import { ErrorStateBanner, SettingsToggleRow, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Info,
  Layers,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminNoticeBanner, AdminPageHeader, AdminSectionCard, AdminStatTile } from "../admin-ui";
import { TenantModulesEditor } from "./tenant-modules-editor";

type ModuleCatalogItem = {
  key: string;
  label: string;
  category: string;
  description: string;
  default_enabled?: boolean;
  default?: boolean;
  core?: boolean;
  requires?: string[];
};

type FeatureCatalogItem = {
  key: string;
  module: string;
  module_label: string;
  parent_module_enabled: boolean;
  label: string;
  description: string;
  default_enabled: boolean;
  caution?: string | null;
  routes: string[];
};

type FeatureModuleOption = {
  key: string;
  label: string;
  category: string;
  core: boolean;
  global_enabled: boolean;
};

type TenantSummary = {
  id: string;
  name: string;
  slug: string;
  status: string;
  kind: string;
  plan_name: string;
  overrides: Record<string, boolean>;
  effective: Record<string, boolean>;
  custom_overrides_count: number;
  feature_overrides_count?: number;
};

type OverrideCount = { enabled: number; disabled: number; total: number };

type ModulesIndexPayload = {
  data: {
    catalog: ModuleCatalogItem[];
    global_states: Record<string, boolean>;
    override_counts: Record<string, OverrideCount>;
    tenants: TenantSummary[];
  };
};

type FeaturesIndexPayload = {
  data: {
    catalog: FeatureCatalogItem[];
    modules: FeatureModuleOption[];
    global_states: Record<string, boolean>;
    override_counts: Record<string, OverrideCount>;
    tenants: TenantSummary[];
  };
};

export default function BusinessModulesPage() {
  const [tab, setTab] = useState<"modules" | "features" | "tenant">("modules");

  // Modules state
  const [catalog, setCatalog] = useState<ModuleCatalogItem[]>([]);
  const [globalStates, setGlobalStates] = useState<Record<string, boolean>>({});
  const [draftGlobal, setDraftGlobal] = useState<Record<string, boolean>>({});
  const [overrideCounts, setOverrideCounts] = useState<Record<string, OverrideCount>>({});
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState<string>("");
  const [tenantSearch, setTenantSearch] = useState("");
  const [clearOverridesOnSave, setClearOverridesOnSave] = useState(false);

  // Features state
  const [featureCatalog, setFeatureCatalog] = useState<FeatureCatalogItem[]>([]);
  const [featureModules, setFeatureModules] = useState<FeatureModuleOption[]>([]);
  const [globalFeatureStates, setGlobalFeatureStates] = useState<Record<string, boolean>>({});
  const [draftFeatureStates, setDraftFeatureStates] = useState<Record<string, boolean>>({});
  const [featureOverrideCounts, setFeatureOverrideCounts] = useState<
    Record<string, OverrideCount>
  >({});
  const [featureSearch, setFeatureSearch] = useState("");
  const [featureModuleFilter, setFeatureModuleFilter] = useState<string>("all");
  const [clearFeatureOverridesOnSave, setClearFeatureOverridesOnSave] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [savingFeatures, setSavingFeatures] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  async function loadAll(preserveTenant = true) {
    setLoading(true);
    setLoadError(null);
    try {
      const [modulesRes, featuresRes] = await Promise.all([
        api<ModulesIndexPayload>("/api/v1/platform/modules"),
        api<FeaturesIndexPayload>("/api/v1/platform/features"),
      ]);

      const md = modulesRes.data;
      setCatalog(md.catalog ?? []);
      setGlobalStates(md.global_states ?? {});
      setDraftGlobal(md.global_states ?? {});
      setOverrideCounts(md.override_counts ?? {});
      const list = md.tenants ?? [];
      setTenants(list);
      setSelectedTenantId((prev) => {
        if (preserveTenant && prev && list.some((t) => t.id === prev)) return prev;
        return list[0]?.id ?? "";
      });

      const fd = featuresRes.data;
      setFeatureCatalog(fd.catalog ?? []);
      setFeatureModules(fd.modules ?? []);
      setGlobalFeatureStates(fd.global_states ?? {});
      setDraftFeatureStates(fd.global_states ?? {});
      setFeatureOverrideCounts(fd.override_counts ?? {});
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Could not load platform business modules and features."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(false);
  }, []);

  const groupedCatalog = useMemo(() => {
    const groups: Record<string, ModuleCatalogItem[]> = {};
    for (const item of catalog) {
      if (!groups[item.category]) groups[item.category] = [];
      groups[item.category].push(item);
    }
    return Object.entries(groups);
  }, [catalog]);

  const dirtyGlobal = useMemo(
    () => catalog.some((c) => !c.core && (draftGlobal[c.key] ?? true) !== (globalStates[c.key] ?? true)),
    [catalog, draftGlobal, globalStates],
  );

  const dirtyFeatureCount = useMemo(
    () =>
      featureCatalog.filter(
        (f) => (draftFeatureStates[f.key] ?? true) !== (globalFeatureStates[f.key] ?? true),
      ).length,
    [featureCatalog, draftFeatureStates, globalFeatureStates],
  );

  const dirtyFeatures = dirtyFeatureCount > 0;

  const featureFilterModules = useMemo(() => {
    const countByModule: Record<string, number> = {};
    for (const item of featureCatalog) {
      countByModule[item.module] = (countByModule[item.module] ?? 0) + 1;
    }
    return featureModules
      .filter((m) => (countByModule[m.key] ?? 0) > 0)
      .map((m) => ({ ...m, count: countByModule[m.key] ?? 0 }));
  }, [featureCatalog, featureModules]);

  const visibleFeatures = useMemo(() => {
    const q = featureSearch.trim().toLowerCase();
    return featureCatalog.filter((item) => {
      if (featureModuleFilter !== "all" && item.module !== featureModuleFilter) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.module_label.toLowerCase().includes(q)
      );
    });
  }, [featureCatalog, featureSearch, featureModuleFilter]);

  const stats = useMemo(() => {
    const totalModules = catalog.length;
    const enabledModules = catalog.filter((c) => (c.core ? true : (draftGlobal[c.key] ?? true))).length;
    const totalFeatures = featureCatalog.length;
    const enabledFeatures = featureCatalog.filter((f) => draftFeatureStates[f.key] ?? true).length;
    const overriddenTenants = tenants.filter(
      (t) => t.custom_overrides_count > 0 || (t.feature_overrides_count ?? 0) > 0,
    ).length;
    return {
      totalModules,
      enabledModules,
      disabledModules: totalModules - enabledModules,
      totalFeatures,
      enabledFeatures,
      disabledFeatures: totalFeatures - enabledFeatures,
      overriddenTenants,
    };
  }, [catalog, draftGlobal, featureCatalog, draftFeatureStates, tenants]);

  const filteredTenants = useMemo(() => {
    const q = tenantSearch.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.plan_name.toLowerCase().includes(q),
    );
  }, [tenants, tenantSearch]);

  const selectedTenant = useMemo(
    () => tenants.find((t) => t.id === selectedTenantId) ?? null,
    [tenants, selectedTenantId],
  );

  async function saveGlobalModules() {
    setSavingGlobal(true);
    try {
      await warmCsrf();
      const res = await api<ModulesIndexPayload>("/api/v1/platform/modules/global", {
        method: "PUT",
        body: JSON.stringify({
          modules: draftGlobal,
          clear_overrides: clearOverridesOnSave,
        }),
      });
      const d = res.data;
      setGlobalStates(d.global_states ?? draftGlobal);
      setDraftGlobal(d.global_states ?? draftGlobal);
      setOverrideCounts(d.override_counts ?? {});
      setTenants(d.tenants ?? []);
      const cleared = clearOverridesOnSave;
      setClearOverridesOnSave(false);
      // Sync parent module status badges on the Features tab too
      try {
        const fRes = await api<FeaturesIndexPayload>("/api/v1/platform/features");
        setFeatureCatalog(fRes.data.catalog ?? []);
        setFeatureModules(fRes.data.modules ?? []);
      } catch {
        // non-blocking
      }
      notify.success(
        cleared
          ? "Global module defaults updated and matching tenant overrides cleared."
          : "Global module defaults saved for all tenants inheriting platform defaults.",
      );
    } catch (err: unknown) {
      const msg = (err as { error?: { message?: string } })?.error?.message;
      notify.error(msg ?? "Failed to update global module states.");
    } finally {
      setSavingGlobal(false);
    }
  }

  async function saveGlobalFeatures() {
    setSavingFeatures(true);
    try {
      await warmCsrf();
      const res = await api<FeaturesIndexPayload>("/api/v1/platform/features/global", {
        method: "PUT",
        body: JSON.stringify({
          features: draftFeatureStates,
          clear_overrides: clearFeatureOverridesOnSave,
        }),
      });
      const d = res.data;
      setFeatureCatalog(d.catalog ?? []);
      setFeatureModules(d.modules ?? []);
      setGlobalFeatureStates(d.global_states ?? draftFeatureStates);
      setDraftFeatureStates(d.global_states ?? draftFeatureStates);
      setFeatureOverrideCounts(d.override_counts ?? {});
      const cleared = clearFeatureOverridesOnSave;
      setClearFeatureOverridesOnSave(false);
      if (cleared) {
        void loadAll(true);
      }
      notify.success(
        cleared
          ? "Platform feature switches updated and matching per-tenant overrides cleared."
          : "Platform feature switches saved across all inheriting tenants.",
      );
    } catch (err: unknown) {
      const msg = (err as { error?: { message?: string } })?.error?.message;
      notify.error(msg ?? "Failed to update platform feature switches.");
    } finally {
      setSavingFeatures(false);
    }
  }

  function setAllGlobalModules(value: boolean) {
    const next: Record<string, boolean> = {};
    for (const item of catalog) next[item.key] = item.core ? true : value;
    setDraftGlobal(next);
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        icon={SlidersHorizontal}
        iconClass="bg-accent text-accent-ink"
        title="Modules & Features"
        subtitle="Control platform-wide business modules, granular optional features, and per-tenant overrides from one governance console."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll(true)}
              disabled={loading}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted disabled:opacity-50"
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        }
      />

      {/* Compact KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <AdminStatTile
          icon={Layers}
          iconClass="bg-accent-soft text-accent"
          label="Modules Enabled"
          value={`${stats.enabledModules} / ${stats.totalModules}`}
          hint={`${stats.disabledModules} disabled globally`}
        />
        <AdminStatTile
          icon={CheckCircle2}
          iconClass="bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300"
          label="Features Enabled"
          value={`${stats.enabledFeatures} / ${stats.totalFeatures}`}
          hint={`${stats.disabledFeatures} disabled globally`}
        />
        <AdminStatTile
          icon={Building2}
          iconClass="bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300"
          label="Managed Tenants"
          value={tenants.length}
          hint="Active non-platform accounts"
        />
        <AdminStatTile
          icon={ShieldCheck}
          iconClass="bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300"
          label="Custom Overrides"
          value={stats.overriddenTenants}
          hint="Tenants with module or feature overrides"
        />
      </div>

      {/* Sleek Underline Tab Bar (Image 3 Reference) */}
      <div className="border-b border-line">
        <nav
          role="tablist"
          aria-label="Modules and features sections"
          className="-mb-px flex flex-wrap items-center gap-6"
        >
          {(
            [
              { id: "modules", label: "Modules", count: stats.totalModules, dirty: dirtyGlobal },
              { id: "features", label: "Features", count: stats.totalFeatures, dirty: dirtyFeatures },
              {
                id: "tenant",
                label: "Per-Tenant Overrides",
                count: tenants.length,
                dirty: false,
              },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`relative inline-flex items-center gap-2 border-b-2 pb-3 pt-1 text-[13.5px] font-semibold transition-colors ${
                  active
                    ? "border-accent text-accent"
                    : "border-transparent text-muted hover:border-line hover:text-ink"
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    active
                      ? "bg-accent-soft text-accent"
                      : "bg-surface-muted text-muted"
                  }`}
                >
                  {item.count}
                </span>
                {item.dirty ? (
                  <span
                    aria-label="Unsaved changes"
                    className="size-1.5 rounded-full bg-amber-500"
                  />
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      {loadError ? (
        <ErrorStateBanner
          title="Could not load platform modules and features"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadAll(true)}
          retrying={loading}
        />
      ) : null}

      {/* TAB 1: MODULES */}
      {tab === "modules" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AdminNoticeBanner
              tone="indigo"
              title="Live Module Enforcement"
              description="Toggling a module OFF globally hides its sidebar group and child features, and blocks direct URL/API access across all inheriting tenants."
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAllGlobalModules(true)}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink hover:bg-surface-muted"
                  >
                    Enable all
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraftGlobal(globalStates)}
                    disabled={!dirtyGlobal}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink hover:bg-surface-muted disabled:opacity-40"
                  >
                    <RotateCcw className="size-3.5" />
                    Revert
                  </button>
                  <button
                    type="button"
                    disabled={savingGlobal || !dirtyGlobal}
                    onClick={() => void saveGlobalModules()}
                    className="inline-flex h-9 items-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-45"
                  >
                    <Save className="size-4" />
                    {savingGlobal ? "Saving..." : "Apply Global Changes"}
                  </button>
                </div>
              }
            />
          </div>

          <SettingsToggleRow
            compact
            title="Reset per-tenant overrides for changed modules"
            description="When applying global module changes, clear conflicting per-tenant overrides on any module you modified."
            checked={clearOverridesOnSave}
            onChange={setClearOverridesOnSave}
          />

          {groupedCatalog.map(([category, items]) => (
            <AdminSectionCard
              key={category}
              icon={Power}
              title={category}
              subtitle={`${items.filter((i) => (i.core ? true : (draftGlobal[i.key] ?? true))).length} of ${items.length} enabled globally`}
            >
              <div className="grid gap-3.5 md:grid-cols-2">
                {items.map((item) => {
                  const enabled = item.core ? true : (draftGlobal[item.key] ?? true);
                  const counts = overrideCounts[item.key] ?? { enabled: 0, disabled: 0, total: 0 };

                  return (
                    <div
                      key={item.key}
                      className={`flex items-start justify-between gap-4 rounded-xl border p-4 transition ${
                        enabled
                          ? "border-line bg-surface"
                          : "border-rose-200/80 bg-rose-50/35 dark:border-rose-900/50 dark:bg-rose-950/20"
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-ink">
                            {item.label}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              item.core
                                ? "bg-surface-muted text-muted"
                                : enabled
                                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                            }`}
                          >
                            {item.core ? "Core · Always ON" : enabled ? "Global ON" : "Global OFF"}
                          </span>
                          {item.requires && item.requires.length > 0 ? (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                              Requires: {item.requires.join(", ")}
                            </span>
                          ) : null}
                          {counts.total > 0 ? (
                            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                              {counts.total} tenant {counts.total === 1 ? "override" : "overrides"}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[12.5px] leading-relaxed text-muted">
                          {item.description}
                        </p>
                        <div className="pt-0.5 font-mono text-[11px] text-faint">
                          key: {item.key}
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-label={`Toggle ${item.label} module`}
                        disabled={Boolean(item.core)}
                        aria-checked={enabled}
                        onClick={() => {
                          if (item.core) return;
                          setDraftGlobal((prev) => ({ ...prev, [item.key]: !enabled }));
                        }}
                        className={`relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${
                          item.core
                            ? "cursor-not-allowed bg-slate-300 opacity-70 dark:bg-slate-700"
                            : enabled
                              ? "cursor-pointer bg-accent"
                              : "cursor-pointer bg-slate-300 dark:bg-slate-700"
                        }`}
                      >
                        <span
                          className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                            enabled ? "translate-x-5" : "translate-x-0.5"
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </AdminSectionCard>
          ))}
        </div>
      ) : null}

      {/* TAB 2: FEATURES (Image 3 Reference Layout) */}
      {tab === "features" ? (
        <div className="space-y-4">
          {/* Soft Sky Info Banner (Image 3 Reference) */}
          <div className="flex items-start gap-3 rounded-2xl border border-sky-200/90 bg-sky-50/75 px-5 py-3.5 dark:border-sky-900/50 dark:bg-sky-950/30">
            <Info className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" />
            <div>
              <p className="text-[13.5px] font-semibold text-sky-950 dark:text-sky-100">
                Features
              </p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-sky-900/80 dark:text-sky-200/85">
                Turn optional features on or off across the platform to control visibility and
                access for tenants. Disabling a parent module automatically disables its features.
              </p>
            </div>
          </div>

          {/* Search + Module Filter + Save Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-2.5 min-w-[260px]">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
                <input
                  type="text"
                  value={featureSearch}
                  onChange={(e) => setFeatureSearch(e.target.value)}
                  placeholder="Search features..."
                  className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-9 text-[13px] text-ink placeholder:text-faint shadow-2xs focus:border-accent focus:outline-none"
                />
                {featureSearch ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setFeatureSearch("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>

              <select
                aria-label="Filter features by parent module"
                value={featureModuleFilter}
                onChange={(e) => setFeatureModuleFilter(e.target.value)}
                className="h-10 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs focus:border-accent focus:outline-none"
              >
                <option value="all">All Modules ({featureCatalog.length})</option>
                {featureFilterModules.map((mod) => (
                  <option key={mod.key} value={mod.key}>
                    {mod.label} ({mod.count}){!mod.global_enabled ? " · OFF" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {dirtyFeatures ? (
                <button
                  type="button"
                  onClick={() => setDraftFeatureStates(globalFeatureStates)}
                  disabled={savingFeatures}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink hover:bg-surface-muted disabled:opacity-45"
                >
                  <RotateCcw className="size-3.5" />
                  Reset unsaved
                </button>
              ) : null}
              <button
                type="button"
                disabled={savingFeatures || !dirtyFeatures}
                onClick={() => void saveGlobalFeatures()}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-45"
              >
                <Save className="size-4" />
                {savingFeatures
                  ? "Saving..."
                  : dirtyFeatures
                    ? `Save Features (${dirtyFeatureCount})`
                    : "Save Features"}
              </button>
            </div>
          </div>

          {/* Clean Hairline-Divided Full-Width Feature Toggle List (Image 3 Rhythm) */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            {loading && featureCatalog.length === 0 ? (
              <div className="py-12 text-center text-[13px] text-muted">
                Loading platform features...
              </div>
            ) : visibleFeatures.length === 0 ? (
              <div className="py-12 text-center text-[13px] text-muted">
                No features match your search or module filter.
              </div>
            ) : (
              <div className="divide-y divide-line">
                {visibleFeatures.map((item) => {
                  const enabled = draftFeatureStates[item.key] ?? true;
                  const parentOff = !item.parent_module_enabled;
                  const counts = featureOverrideCounts[item.key] ?? {
                    enabled: 0,
                    disabled: 0,
                    total: 0,
                  };
                  const changed =
                    (draftFeatureStates[item.key] ?? true) !==
                    (globalFeatureStates[item.key] ?? true);

                  return (
                    <div
                      key={item.key}
                      className={`flex items-start justify-between gap-6 px-5 py-4 transition-colors ${
                        changed ? "bg-accent-soft/20" : "hover:bg-surface-muted/35"
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-ink">{item.label}</span>
                          <span className="rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                            {item.module_label}
                          </span>
                          {parentOff ? (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                              Parent module OFF
                            </span>
                          ) : null}
                          {counts.total > 0 ? (
                            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                              {counts.total} tenant {counts.total === 1 ? "override" : "overrides"}
                            </span>
                          ) : null}
                        </div>

                        <p className="max-w-3xl text-[13px] leading-relaxed text-muted">
                          {item.description}
                        </p>

                        {item.caution ? (
                          <div className="mt-2.5 flex max-w-2xl items-start gap-2.5 rounded-xl border border-amber-200/90 bg-amber-50/80 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                            <span>{item.caution}</span>
                          </div>
                        ) : null}
                      </div>

                      <div className="shrink-0 pt-0.5">
                        <button
                          type="button"
                          role="switch"
                          aria-label={`Toggle ${item.label}`}
                          aria-checked={enabled}
                          onClick={() =>
                            setDraftFeatureStates((prev) => ({
                              ...prev,
                              [item.key]: !enabled,
                            }))
                          }
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${
                            enabled
                              ? "bg-accent"
                              : "bg-slate-300 dark:bg-slate-700"
                          }`}
                        >
                          <span
                            className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                              enabled ? "translate-x-5" : "translate-x-0.5"
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Quiet Table Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-muted/35 px-5 py-3 text-[12px] text-muted">
              <span>
                Showing <strong className="font-semibold text-ink">{visibleFeatures.length}</strong>{" "}
                of <strong className="font-semibold text-ink">{featureCatalog.length}</strong>{" "}
                features
              </span>
              <span>
                {stats.enabledFeatures} enabled globally · {stats.disabledFeatures} disabled
              </span>
            </div>
          </div>

          {/* Footer Override Reset Switch */}
          <SettingsToggleRow
            compact
            title="Reset per-tenant overrides for changed features"
            description="When saving platform feature switches, clear custom per-tenant overrides on any feature you modified."
            checked={clearFeatureOverridesOnSave}
            onChange={setClearFeatureOverridesOnSave}
          />
        </div>
      ) : null}

      {/* TAB 3: PER-TENANT OVERRIDES */}
      {tab === "tenant" ? (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Tenant Directory */}
          <div className="h-fit space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs lg:col-span-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <input
                type="text"
                value={tenantSearch}
                onChange={(e) => setTenantSearch(e.target.value)}
                placeholder="Search tenant name, slug, plan..."
                className="h-10 w-full rounded-xl border border-line bg-surface-muted/50 pl-9 pr-3 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:bg-surface focus:outline-none"
              />
            </div>

            <div className="max-h-[600px] space-y-1.5 overflow-y-auto pr-1">
              {filteredTenants.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-muted">
                  No tenants match &ldquo;{tenantSearch}&rdquo;.
                </div>
              ) : (
                filteredTenants.map((t) => {
                  const active = t.id === selectedTenantId;
                  const totalCustom = t.custom_overrides_count + (t.feature_overrides_count ?? 0);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTenantId(t.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition ${
                        active
                          ? "border-accent/40 bg-accent-soft/45 text-ink"
                          : "border-transparent text-muted hover:border-line hover:bg-surface-muted/60 hover:text-ink"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-semibold text-ink">
                          {t.name}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
                          <span className="truncate font-mono">{t.slug}</span>
                          <span>·</span>
                          <span>{t.plan_name}</span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        {totalCustom > 0 ? (
                          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                            {totalCustom} custom
                          </span>
                        ) : (
                          <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                            Inherit
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Per-Tenant Modules & Features Editor */}
          <div className="lg:col-span-8">
            {selectedTenant ? (
              <AdminSectionCard
                icon={Store}
                iconClass="bg-accent-soft text-accent"
                title={selectedTenant.name}
                subtitle={`Slug: ${selectedTenant.slug} · Plan: ${selectedTenant.plan_name} · Status: ${selectedTenant.status}`}
                action={
                  <Link
                    href={`/tenants/${selectedTenant.id}`}
                    className="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-3 text-[12px] font-semibold text-ink hover:bg-surface-muted"
                  >
                    Open Store Profile &rarr;
                  </Link>
                }
              >
                <TenantModulesEditor
                  tenantId={selectedTenant.id}
                  onSaved={({ effective_map, overrides, customCount }) => {
                    setTenants((prev) =>
                      prev.map((item) =>
                        item.id === selectedTenant.id
                          ? {
                              ...item,
                              effective: effective_map,
                              overrides,
                              custom_overrides_count: customCount,
                            }
                          : item,
                      ),
                    );
                    void loadAll(true);
                  }}
                  onFeaturesSaved={({ customCount }) => {
                    setTenants((prev) =>
                      prev.map((item) =>
                        item.id === selectedTenant.id
                          ? { ...item, feature_overrides_count: customCount }
                          : item,
                      ),
                    );
                    void loadAll(true);
                  }}
                />
              </AdminSectionCard>
            ) : (
              <AdminSectionCard
                title="Select a tenant"
                subtitle="Choose a merchant on the left to configure per-tenant module and feature overrides."
              >
                <div className="py-10 text-center text-[13px] text-muted">
                  No tenant selected.
                </div>
              </AdminSectionCard>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
