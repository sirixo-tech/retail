"use client";

import { ErrorStateBanner, notify } from "@selfx/ui";
import {
  Building2,
  CheckCircle2,
  Globe,
  Layers,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Store,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminNoticeBanner, AdminPageHeader, AdminSectionCard, AdminStatTile } from "../admin-ui";
import { TenantModulesEditor } from "./tenant-modules-editor";

type CatalogItem = {
  key: string;
  label: string;
  category: string;
  description: string;
  default: boolean;
  core?: boolean;
  requires?: string[];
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
};

type ModulesIndexPayload = {
  data: {
    catalog: CatalogItem[];
    global_states: Record<string, boolean>;
    override_counts: Record<string, { enabled: number; disabled: number; total: number }>;
    tenants: TenantSummary[];
  };
};

export default function BusinessModulesPage() {
  const [tab, setTab] = useState<"global" | "tenant">("global");
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [globalStates, setGlobalStates] = useState<Record<string, boolean>>({});
  const [draftGlobal, setDraftGlobal] = useState<Record<string, boolean>>({});
  const [overrideCounts, setOverrideCounts] = useState<
    Record<string, { enabled: number; disabled: number; total: number }>
  >({});
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState<string>("");
  const [tenantSearch, setTenantSearch] = useState("");
  const [clearOverridesOnSave, setClearOverridesOnSave] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  async function loadAll(preserveTenant = true) {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<ModulesIndexPayload>("/api/v1/platform/modules");
      const d = res.data;
      setCatalog(d.catalog ?? []);
      setGlobalStates(d.global_states ?? {});
      setDraftGlobal(d.global_states ?? {});
      setOverrideCounts(d.override_counts ?? {});
      const list = d.tenants ?? [];
      setTenants(list);
      setSelectedTenantId((prev) => {
        if (preserveTenant && prev && list.some((t) => t.id === prev)) return prev;
        return list[0]?.id ?? "";
      });
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Could not load platform business modules."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(false);
  }, []);

  const groupedCatalog = useMemo(() => {
    const groups: Record<string, CatalogItem[]> = {};
    for (const item of catalog) {
      if (!groups[item.category]) groups[item.category] = [];
      groups[item.category].push(item);
    }
    return Object.entries(groups);
  }, [catalog]);

  const dirtyGlobal = useMemo(
    () => catalog.some((c) => (draftGlobal[c.key] ?? true) !== (globalStates[c.key] ?? true)),
    [catalog, draftGlobal, globalStates],
  );

  const stats = useMemo(() => {
    const total = catalog.length;
    const enabledCount = catalog.filter((c) => draftGlobal[c.key] ?? true).length;
    const overriddenTenants = tenants.filter((t) => t.custom_overrides_count > 0).length;
    return { total, enabledCount, disabledCount: total - enabledCount, overriddenTenants };
  }, [catalog, draftGlobal, tenants]);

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

  function setAllGlobal(value: boolean) {
    const next: Record<string, boolean> = {};
    for (const item of catalog) next[item.key] = value;
    setDraftGlobal(next);
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        icon={SlidersHorizontal}
        iconClass="bg-indigo-600 text-white"
        title="Business Modules Control"
        subtitle="Turn retail, commerce, operations, and AI capabilities on or off globally across all tenants or override them per merchant account."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll(true)}
              disabled={loading}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        }
      />

      {/* KPI Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AdminStatTile
          icon={Layers}
          iconClass="bg-indigo-50 text-indigo-600"
          label="Platform Business Modules"
          value={stats.total}
          hint="Live console & storefront gates"
        />
        <AdminStatTile
          icon={CheckCircle2}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Globally Enabled"
          value={`${stats.enabledCount} / ${stats.total}`}
          hint={`${stats.disabledCount} disabled globally`}
        />
        <AdminStatTile
          icon={Building2}
          iconClass="bg-amber-50 text-amber-600"
          label="Managed Stores"
          value={tenants.length}
          hint="Active non-platform accounts"
        />
        <AdminStatTile
          icon={ShieldCheck}
          iconClass="bg-violet-50 text-violet-600"
          label="Custom Store Overrides"
          value={stats.overriddenTenants}
          hint="Stores differing from global"
        />
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-2 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab("global")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-semibold transition ${
              tab === "global"
                ? "bg-slate-900 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Globe className="size-4" />
            Global Modules (All Stores)
          </button>
          <button
            type="button"
            onClick={() => setTab("tenant")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-semibold transition ${
              tab === "tenant"
                ? "bg-slate-900 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Store className="size-4" />
            Per-Store Overrides ({tenants.length})
          </button>
        </div>

        {tab === "global" ? (
          <div className="flex flex-wrap items-center gap-2 px-2">
            <button
              type="button"
              onClick={() => setAllGlobal(true)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Enable all
            </button>
            <button
              type="button"
              onClick={() => setDraftGlobal(globalStates)}
              disabled={!dirtyGlobal}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <RotateCcw className="size-3.5" />
              Revert
            </button>
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[12px] font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={clearOverridesOnSave}
                onChange={(e) => setClearOverridesOnSave(e.target.checked)}
                className="rounded border-slate-300 text-[#ea580c] focus:ring-[#ea580c]"
              />
              Reset changed module overrides
            </label>
            <button
              type="button"
              disabled={savingGlobal || !dirtyGlobal}
              onClick={() => void saveGlobalModules()}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#ea580c] px-4 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#c2410c] disabled:opacity-45"
            >
              <Save className="size-4" />
              {savingGlobal ? "Saving..." : "Apply Global Changes"}
            </button>
          </div>
        ) : null}
      </div>

      {loadError ? (
        <ErrorStateBanner
          title="Could not load platform business modules"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadAll(true)}
          retrying={loading}
        />
      ) : null}

      {tab === "global" ? (
        <div className="space-y-6">
          <AdminNoticeBanner
            tone="indigo"
            title="Live Module Enforcement"
            description="Toggling a module OFF globally hides its sidebar links and blocks direct URL access across all inheriting tenants, as well as gating storefront capabilities like Online Store and AI Assistant."
          />

          {groupedCatalog.map(([category, items]) => (
            <AdminSectionCard
              key={category}
              icon={Power}
              title={category}
              subtitle={`${items.filter((i) => draftGlobal[i.key] ?? true).length} of ${items.length} enabled globally`}
            >
              <div className="grid gap-3.5 md:grid-cols-2">
                {items.map((item) => {
                  const enabled = draftGlobal[item.key] ?? true;
                  const counts = overrideCounts[item.key] ?? { enabled: 0, disabled: 0, total: 0 };

                  return (
                    <div
                      key={item.key}
                      className={`flex items-start justify-between gap-4 rounded-xl border p-4 transition ${
                        enabled
                          ? "border-slate-200/90 bg-white"
                          : "border-rose-200/80 bg-rose-50/35"
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-slate-900">
                            {item.label}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              item.core
                                ? "bg-slate-100 text-slate-700"
                                : enabled
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {item.core ? "Core · Always ON" : enabled ? "Global ON" : "Global OFF"}
                          </span>
                          {item.requires && item.requires.length > 0 ? (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                              Requires: {item.requires.join(", ")}
                            </span>
                          ) : null}
                          {counts.total > 0 ? (
                            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700">
                              {counts.total} tenant {counts.total === 1 ? "override" : "overrides"}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[12.5px] text-slate-500 leading-relaxed">
                          {item.description}
                        </p>
                        <div className="pt-0.5 font-mono text-[11px] text-slate-400">
                          key: {item.key}
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        disabled={Boolean(item.core)}
                        aria-checked={item.core ? true : enabled}
                        onClick={() => {
                          if (item.core) return;
                          setDraftGlobal((prev) => ({ ...prev, [item.key]: !enabled }));
                        }}
                        className={`relative mt-1 inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                          item.core
                            ? "cursor-not-allowed bg-slate-300 opacity-70"
                            : enabled
                              ? "cursor-pointer bg-[#ea580c]"
                              : "cursor-pointer bg-slate-300"
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                            item.core || enabled ? "translate-x-5" : "translate-x-0"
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
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Store Directory */}
          <div className="lg:col-span-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs space-y-3 h-fit">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={tenantSearch}
                onChange={(e) => setTenantSearch(e.target.value)}
                placeholder="Search tenant name, slug, plan..."
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="max-h-[600px] space-y-1.5 overflow-y-auto pr-1">
              {filteredTenants.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-slate-500">
                  No tenants match &ldquo;{tenantSearch}&rdquo;.
                </div>
              ) : (
                filteredTenants.map((t) => {
                  const active = t.id === selectedTenantId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTenantId(t.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition ${
                        active
                          ? "border-indigo-300 bg-indigo-50/70 text-slate-900"
                          : "border-transparent hover:border-slate-200 hover:bg-slate-50 text-slate-700"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-semibold text-slate-900">
                          {t.name}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11.5px] text-slate-500">
                          <span className="truncate font-mono">{t.slug}</span>
                          <span>·</span>
                          <span>{t.plan_name}</span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        {t.custom_overrides_count > 0 ? (
                          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                            {t.custom_overrides_count} custom
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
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

          {/* Right: Per-Store Overrides Panel */}
          <div className="lg:col-span-8">
            {selectedTenant ? (
              <AdminSectionCard
                icon={Store}
                iconClass="bg-indigo-50 text-indigo-600"
                title={selectedTenant.name}
                subtitle={`Slug: ${selectedTenant.slug} · Plan: ${selectedTenant.plan_name} · Status: ${selectedTenant.status}`}
                action={
                  <Link
                    href={`/tenants/${selectedTenant.id}`}
                    className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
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
                />
              </AdminSectionCard>
            ) : (
              <AdminSectionCard title="Select a tenant" subtitle="Choose a merchant on the left to configure per-store module overrides.">
                <div className="py-10 text-center text-[13px] text-slate-500">
                  No tenant selected.
                </div>
              </AdminSectionCard>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
