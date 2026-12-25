"use client";

import { ErrorStateBanner, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Layers,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";

export type OverrideMode = "inherit" | "enabled" | "disabled";

export type TenantModuleItem = {
  key: string;
  label: string;
  category: string;
  description: string;
  core?: boolean;
  global_enabled: boolean;
  override: OverrideMode;
  effective_enabled: boolean;
};

export type TenantFeatureItem = {
  key: string;
  module: string;
  module_label: string;
  label: string;
  description: string;
  caution?: string | null;
  global_enabled: boolean;
  parent_module_enabled: boolean;
  override: OverrideMode;
  source: "parent_module_disabled" | "tenant_override" | "global_default";
  effective_enabled: boolean;
};

type TenantModulesPayload = {
  data: {
    tenant: { id: string; name: string; slug: string; status: string };
    modules: TenantModuleItem[];
    effective_map: Record<string, boolean>;
  };
};

type TenantFeaturesPayload = {
  data: {
    tenant: { id: string; name: string; slug: string; status: string };
    modules: { key: string; label: string; effective_enabled: boolean }[];
    features: TenantFeatureItem[];
    effective_map: Record<string, boolean>;
  };
};

export function TenantModulesEditor({
  tenantId,
  compact = false,
  onSaved,
  onFeaturesSaved,
}: {
  tenantId: string;
  compact?: boolean;
  onSaved?: (payload: {
    effective_map: Record<string, boolean>;
    overrides: Record<string, boolean>;
    customCount: number;
  }) => void;
  onFeaturesSaved?: (payload: {
    effective_map: Record<string, boolean>;
    overrides: Record<string, boolean>;
    customCount: number;
  }) => void;
}) {
  const [section, setSection] = useState<"modules" | "features">("modules");

  // Modules state
  const [modules, setModules] = useState<TenantModuleItem[]>([]);
  const [draftModuleOverrides, setDraftModuleOverrides] = useState<Record<string, OverrideMode>>({});
  const [tenantMeta, setTenantMeta] = useState<{ name: string; slug: string } | null>(null);
  const [loadingModules, setLoadingModules] = useState(true);
  const [savingModules, setSavingModules] = useState(false);
  const [modulesError, setModulesError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>("All");

  // Features state
  const [features, setFeatures] = useState<TenantFeatureItem[]>([]);
  const [featureModules, setFeatureModules] = useState<
    { key: string; label: string; effective_enabled: boolean }[]
  >([]);
  const [draftFeatureOverrides, setDraftFeatureOverrides] = useState<Record<string, OverrideMode>>({});
  const [loadingFeatures, setLoadingFeatures] = useState(true);
  const [savingFeatures, setSavingFeatures] = useState(false);
  const [featuresError, setFeaturesError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);
  const [featureSearch, setFeatureSearch] = useState("");
  const [featureModuleFilter, setFeatureModuleFilter] = useState<string>("all");

  async function loadModules() {
    if (!tenantId) return;
    setLoadingModules(true);
    setModulesError(null);
    try {
      const res = await api<TenantModulesPayload>(`/api/v1/platform/tenants/${tenantId}/modules`);
      const items = res.data?.modules ?? [];
      setModules(items);
      setTenantMeta(
        res.data?.tenant ? { name: res.data.tenant.name, slug: res.data.tenant.slug } : null,
      );
      const map: Record<string, OverrideMode> = {};
      for (const m of items) map[m.key] = m.override;
      setDraftModuleOverrides(map);
    } catch (err: unknown) {
      setModulesError(extractApiError(err, "Could not load tenant business module overrides."));
    } finally {
      setLoadingModules(false);
    }
  }

  async function loadFeatures() {
    if (!tenantId) return;
    setLoadingFeatures(true);
    setFeaturesError(null);
    try {
      const res = await api<TenantFeaturesPayload>(`/api/v1/platform/tenants/${tenantId}/business-features`);
      const items = res.data?.features ?? [];
      setFeatures(items);
      setFeatureModules(res.data?.modules ?? []);
      const map: Record<string, OverrideMode> = {};
      for (const f of items) map[f.key] = f.override;
      setDraftFeatureOverrides(map);
    } catch (err: unknown) {
      setFeaturesError(extractApiError(err, "Could not load tenant feature overrides."));
    } finally {
      setLoadingFeatures(false);
    }
  }

  useEffect(() => {
    void loadModules();
    void loadFeatures();
  }, [tenantId]);

  const categories = useMemo(
    () => ["All", ...Array.from(new Set(modules.map((m) => m.category)))],
    [modules],
  );

  const visibleModules = useMemo(
    () => (filterCategory === "All" ? modules : modules.filter((m) => m.category === filterCategory)),
    [modules, filterCategory],
  );

  const hasDirtyModules = useMemo(
    () => modules.some((m) => !m.core && (draftModuleOverrides[m.key] ?? m.override) !== m.override),
    [modules, draftModuleOverrides],
  );

  const customModuleCount = useMemo(
    () => Object.values(draftModuleOverrides).filter((v) => v !== "inherit").length,
    [draftModuleOverrides],
  );

  const featureModulesWithFeatures = useMemo(() => {
    const present = new Set(features.map((f) => f.module));
    return featureModules.filter((m) => present.has(m.key));
  }, [features, featureModules]);

  const visibleFeatures = useMemo(() => {
    const q = featureSearch.trim().toLowerCase();
    return features.filter((item) => {
      if (featureModuleFilter !== "all" && item.module !== featureModuleFilter) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.module_label.toLowerCase().includes(q)
      );
    });
  }, [features, featureSearch, featureModuleFilter]);

  const hasDirtyFeatures = useMemo(
    () => features.some((f) => (draftFeatureOverrides[f.key] ?? f.override) !== f.override),
    [features, draftFeatureOverrides],
  );

  const customFeatureCount = useMemo(
    () => Object.values(draftFeatureOverrides).filter((v) => v !== "inherit").length,
    [draftFeatureOverrides],
  );

  async function persistModuleOverrides(
    nextOverrides: Record<string, OverrideMode>,
    msg: string,
  ) {
    setSavingModules(true);
    try {
      await warmCsrf();
      const res = await api<TenantModulesPayload>(`/api/v1/platform/tenants/${tenantId}/modules`, {
        method: "PUT",
        body: JSON.stringify({ overrides: nextOverrides }),
      });
      const updated = res.data?.modules ?? [];
      setModules(updated);
      const map: Record<string, OverrideMode> = {};
      const boolOverrides: Record<string, boolean> = {};
      let cCount = 0;
      for (const m of updated) {
        map[m.key] = m.override;
        if (m.override !== "inherit") {
          boolOverrides[m.key] = m.override === "enabled";
          cCount++;
        }
      }
      setDraftModuleOverrides(map);
      // Reload features so parent_module_enabled badges reflect updated module state
      void loadFeatures();
      notify.success(msg);
      onSaved?.({
        effective_map: res.data?.effective_map ?? {},
        overrides: boolOverrides,
        customCount: cCount,
      });
    } catch (err: unknown) {
      const eMsg = (err as { error?: { message?: string } })?.error?.message;
      notify.error(eMsg ?? "Failed to update tenant business modules.");
    } finally {
      setSavingModules(false);
    }
  }

  async function persistFeatureOverrides(
    nextOverrides: Record<string, OverrideMode>,
    msg: string,
  ) {
    setSavingFeatures(true);
    try {
      await warmCsrf();
      const res = await api<TenantFeaturesPayload>(
        `/api/v1/platform/tenants/${tenantId}/business-features`,
        {
          method: "PUT",
          body: JSON.stringify({ overrides: nextOverrides }),
        },
      );
      const updated = res.data?.features ?? [];
      setFeatures(updated);
      setFeatureModules(res.data?.modules ?? []);
      const map: Record<string, OverrideMode> = {};
      const boolOverrides: Record<string, boolean> = {};
      let cCount = 0;
      for (const f of updated) {
        map[f.key] = f.override;
        if (f.override !== "inherit") {
          boolOverrides[f.key] = f.override === "enabled";
          cCount++;
        }
      }
      setDraftFeatureOverrides(map);
      notify.success(msg);
      onFeaturesSaved?.({
        effective_map: res.data?.effective_map ?? {},
        overrides: boolOverrides,
        customCount: cCount,
      });
    } catch (err: unknown) {
      const eMsg = (err as { error?: { message?: string } })?.error?.message;
      notify.error(eMsg ?? "Failed to update tenant feature overrides.");
    } finally {
      setSavingFeatures(false);
    }
  }

  function resetAllModulesToInherit() {
    const next: Record<string, OverrideMode> = {};
    for (const m of modules) {
      if (!m.core) next[m.key] = "inherit";
    }
    setDraftModuleOverrides(next);
    void persistModuleOverrides(next, "All module overrides reset to Inherit Global defaults.");
  }

  function resetAllFeaturesToInherit() {
    const next: Record<string, OverrideMode> = {};
    for (const f of features) next[f.key] = "inherit";
    setDraftFeatureOverrides(next);
    void persistFeatureOverrides(next, "All feature overrides reset to Inherit Global defaults.");
  }

  return (
    <div className="space-y-4">
      {/* Inner Segmented Switch: Modules | Features */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div
          role="tablist"
          aria-label="Tenant override scope"
          className="inline-flex rounded-xl border border-line bg-surface-muted/80 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={section === "modules"}
            onClick={() => setSection("modules")}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
              section === "modules"
                ? "bg-surface text-ink shadow-2xs"
                : "text-muted hover:text-ink"
            }`}
          >
            <Layers className="size-3.5" />
            <span>Modules</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold ${
                customModuleCount > 0
                  ? "bg-accent-soft text-accent"
                  : "bg-surface-muted text-muted"
              }`}
            >
              {customModuleCount > 0 ? `${customModuleCount} custom` : modules.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === "features"}
            onClick={() => setSection("features")}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
              section === "features"
                ? "bg-surface text-ink shadow-2xs"
                : "text-muted hover:text-ink"
            }`}
          >
            <SlidersHorizontal className="size-3.5" />
            <span>Features</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold ${
                customFeatureCount > 0
                  ? "bg-accent-soft text-accent"
                  : "bg-surface-muted text-muted"
              }`}
            >
              {customFeatureCount > 0 ? `${customFeatureCount} custom` : features.length}
            </span>
          </button>
        </div>

        {tenantMeta ? (
          <span className="rounded-full border border-line bg-surface-muted/60 px-2.5 py-1 font-mono text-[11px] font-medium text-muted">
            {tenantMeta.slug}
          </span>
        ) : null}
      </div>

      {section === "modules" ? (
        loadingModules ? (
          <div className="rounded-2xl border border-line bg-surface-muted/50 p-6 text-center text-[13px] text-muted">
            Loading business module matrix...
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFilterCategory(cat)}
                    className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition ${
                      filterCategory === cat
                        ? "bg-ink text-surface"
                        : "border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {customModuleCount > 0 ? (
                  <button
                    type="button"
                    disabled={savingModules}
                    onClick={resetAllModulesToInherit}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-surface-muted disabled:opacity-50"
                  >
                    <RotateCcw className="size-3.5" />
                    Inherit all
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={savingModules}
                  onClick={() => void loadModules()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-surface-muted disabled:opacity-50"
                >
                  <RefreshCw className={`size-3.5 ${savingModules ? "animate-spin" : ""}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  disabled={savingModules || !hasDirtyModules}
                  onClick={() =>
                    void persistModuleOverrides(
                      draftModuleOverrides,
                      "Saved tenant business module overrides.",
                    )
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[12px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover disabled:opacity-45"
                >
                  <Save className="size-3.5" />
                  {savingModules ? "Saving..." : "Save overrides"}
                </button>
              </div>
            </div>

            {modulesError ? (
              <ErrorStateBanner
                title="Could not load tenant business modules"
                message={modulesError.message}
                code={modulesError.code}
                requestId={modulesError.requestId}
                onRetry={() => void loadModules()}
                retrying={loadingModules}
              />
            ) : null}

            <div className={`grid gap-3 ${compact ? "md:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-2"}`}>
              {visibleModules.map((mod) => {
                const mode = mod.core ? "inherit" : (draftModuleOverrides[mod.key] ?? mod.override);
                const effective = mod.core
                  ? true
                  : mode === "inherit"
                    ? mod.global_enabled
                    : mode === "enabled";

                return (
                  <div
                    key={mod.key}
                    className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition ${
                      mode !== "inherit"
                        ? "border-accent/35 bg-accent-soft/35"
                        : "border-line bg-surface"
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Layers className="size-3.5 text-faint" />
                          <span className="text-[13.5px] font-semibold text-ink">{mod.label}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              mod.global_enabled
                                ? "bg-surface-muted text-muted"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                            }`}
                          >
                            Global: {mod.global_enabled ? "ON" : "OFF"}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              effective
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                            }`}
                          >
                            {mod.core ? "Core · Always ON" : `Effective: ${effective ? "ON" : "OFF"}`}
                          </span>
                        </div>
                      </div>
                      <p className="text-[12px] leading-relaxed text-muted">{mod.description}</p>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-line pt-2.5">
                      <span className="text-[11px] font-medium uppercase tracking-wide text-faint">
                        {mod.category}
                      </span>
                      <div className="inline-flex rounded-lg border border-line bg-surface-muted/80 p-0.5 text-[11.5px] font-medium">
                        {(
                          [
                            { val: "inherit", label: "Inherit" },
                            { val: "enabled", label: "Force ON" },
                            { val: "disabled", label: "Force OFF" },
                          ] as const
                        ).map((opt) => {
                          const active = mode === opt.val;
                          return (
                            <button
                              key={opt.val}
                              type="button"
                              disabled={savingModules || Boolean(mod.core)}
                              onClick={() =>
                                setDraftModuleOverrides((prev) => ({ ...prev, [mod.key]: opt.val }))
                              }
                              className={`rounded-md px-2.5 py-1 transition disabled:opacity-50 ${
                                active
                                  ? opt.val === "disabled"
                                    ? "bg-rose-600 text-white shadow-2xs"
                                    : opt.val === "enabled"
                                      ? "bg-emerald-600 text-white shadow-2xs"
                                      : "bg-surface text-ink shadow-2xs"
                                  : "text-muted hover:text-ink"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )
      ) : loadingFeatures ? (
        <div className="rounded-2xl border border-line bg-surface-muted/50 p-6 text-center text-[13px] text-muted">
          Loading granular feature overrides...
        </div>
      ) : (
        <div className="space-y-4">
          {/* Features Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-1 flex-wrap items-center gap-2 min-w-[240px]">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
                <input
                  type="text"
                  value={featureSearch}
                  onChange={(e) => setFeatureSearch(e.target.value)}
                  placeholder="Search features..."
                  className="h-9 w-full rounded-xl border border-line bg-surface pl-8.5 pr-8 text-[12.5px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
                {featureSearch ? (
                  <button
                    type="button"
                    aria-label="Clear feature search"
                    onClick={() => setFeatureSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>

              <select
                aria-label="Filter features by module"
                value={featureModuleFilter}
                onChange={(e) => setFeatureModuleFilter(e.target.value)}
                className="h-9 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink focus:border-accent focus:outline-none"
              >
                <option value="all">All Modules ({features.length})</option>
                {featureModulesWithFeatures.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                    {!m.effective_enabled ? " (OFF)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {customFeatureCount > 0 ? (
                <button
                  type="button"
                  disabled={savingFeatures}
                  onClick={resetAllFeaturesToInherit}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-surface-muted disabled:opacity-50"
                >
                  <RotateCcw className="size-3.5" />
                  Inherit all
                </button>
              ) : null}
              <button
                type="button"
                disabled={savingFeatures}
                onClick={() => void loadFeatures()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-surface-muted disabled:opacity-50"
              >
                <RefreshCw className={`size-3.5 ${savingFeatures ? "animate-spin" : ""}`} />
                Refresh
              </button>
              <button
                type="button"
                disabled={savingFeatures || !hasDirtyFeatures}
                onClick={() =>
                  void persistFeatureOverrides(
                    draftFeatureOverrides,
                    "Saved tenant feature overrides.",
                  )
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[12px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover disabled:opacity-45"
              >
                <Save className="size-3.5" />
                {savingFeatures ? "Saving..." : "Save feature overrides"}
              </button>
            </div>
          </div>

          {featuresError ? (
            <ErrorStateBanner
              title="Could not load tenant features"
              message={featuresError.message}
              code={featuresError.code}
              requestId={featuresError.requestId}
              onRetry={() => void loadFeatures()}
              retrying={loadingFeatures}
            />
          ) : null}

          {visibleFeatures.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface-muted/40 py-10 text-center text-[13px] text-muted">
              No features match your filter.
            </div>
          ) : (
            <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
              {visibleFeatures.map((feat) => {
                const mode = draftFeatureOverrides[feat.key] ?? feat.override;
                const rawEffective = mode === "inherit" ? feat.global_enabled : mode === "enabled";
                const effective = feat.parent_module_enabled ? rawEffective : false;

                return (
                  <div
                    key={feat.key}
                    className={`flex flex-col gap-3 px-4 py-3.5 transition-colors sm:flex-row sm:items-start sm:justify-between ${
                      mode !== "inherit" ? "bg-accent-soft/25" : "hover:bg-surface-muted/35"
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13.5px] font-semibold text-ink">{feat.label}</span>
                        <span className="rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-muted">
                          {feat.module_label}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                            feat.global_enabled
                              ? "bg-surface-muted text-muted"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                          }`}
                        >
                          Global: {feat.global_enabled ? "ON" : "OFF"}
                        </span>
                        {!feat.parent_module_enabled ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            Parent module OFF
                          </span>
                        ) : (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              effective
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                            }`}
                          >
                            Effective: {effective ? "ON" : "OFF"}
                          </span>
                        )}
                      </div>
                      <p className="text-[12.5px] leading-relaxed text-muted">{feat.description}</p>
                      {feat.caution ? (
                        <div className="mt-1.5 flex items-start gap-2 rounded-lg border border-amber-200/90 bg-amber-50/80 px-3 py-2 text-[12px] leading-relaxed text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                          <span>{feat.caution}</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="shrink-0 sm:pt-0.5">
                      <div className="inline-flex rounded-lg border border-line bg-surface-muted/80 p-0.5 text-[11.5px] font-medium">
                        {(
                          [
                            { val: "inherit", label: "Inherit" },
                            { val: "enabled", label: "Force ON" },
                            { val: "disabled", label: "Force OFF" },
                          ] as const
                        ).map((opt) => {
                          const active = mode === opt.val;
                          return (
                            <button
                              key={opt.val}
                              type="button"
                              disabled={savingFeatures}
                              onClick={() =>
                                setDraftFeatureOverrides((prev) => ({
                                  ...prev,
                                  [feat.key]: opt.val,
                                }))
                              }
                              className={`rounded-md px-2.5 py-1 transition disabled:opacity-50 ${
                                active
                                  ? opt.val === "disabled"
                                    ? "bg-rose-600 text-white shadow-2xs"
                                    : opt.val === "enabled"
                                      ? "bg-emerald-600 text-white shadow-2xs"
                                      : "bg-surface text-ink shadow-2xs"
                                  : "text-muted hover:text-ink"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
