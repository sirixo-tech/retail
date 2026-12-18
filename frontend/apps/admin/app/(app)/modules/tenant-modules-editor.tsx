"use client";

import { ErrorStateBanner, notify } from "@selfx/ui";
import { Layers, RefreshCw, RotateCcw, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";

export type TenantModuleItem = {
  key: string;
  label: string;
  category: string;
  description: string;
  global_enabled: boolean;
  override: "inherit" | "enabled" | "disabled";
  effective_enabled: boolean;
};

type TenantModulesPayload = {
  data: {
    tenant: { id: string; name: string; slug: string; status: string };
    modules: TenantModuleItem[];
    effective_map: Record<string, boolean>;
  };
};

export function TenantModulesEditor({
  tenantId,
  compact = false,
  onSaved,
}: {
  tenantId: string;
  compact?: boolean;
  onSaved?: (payload: {
    effective_map: Record<string, boolean>;
    overrides: Record<string, boolean>;
    customCount: number;
  }) => void;
}) {
  const [modules, setModules] = useState<TenantModuleItem[]>([]);
  const [draftOverrides, setDraftOverrides] = useState<Record<string, "inherit" | "enabled" | "disabled">>({});
  const [tenantMeta, setTenantMeta] = useState<{ name: string; slug: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>("All");

  async function loadModules() {
    if (!tenantId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<TenantModulesPayload>(`/api/v1/platform/tenants/${tenantId}/modules`);
      const items = res.data?.modules ?? [];
      setModules(items);
      setTenantMeta(res.data?.tenant ? { name: res.data.tenant.name, slug: res.data.tenant.slug } : null);
      const map: Record<string, "inherit" | "enabled" | "disabled"> = {};
      for (const m of items) map[m.key] = m.override;
      setDraftOverrides(map);
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Could not load tenant business module overrides."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadModules();
  }, [tenantId]);

  const categories = useMemo(
    () => ["All", ...Array.from(new Set(modules.map((m) => m.category)))],
    [modules],
  );

  const visibleModules = useMemo(
    () => (filterCategory === "All" ? modules : modules.filter((m) => m.category === filterCategory)),
    [modules, filterCategory],
  );

  const hasDirty = useMemo(
    () => modules.some((m) => (draftOverrides[m.key] ?? m.override) !== m.override),
    [modules, draftOverrides],
  );

  const customCount = useMemo(
    () => Object.values(draftOverrides).filter((v) => v !== "inherit").length,
    [draftOverrides],
  );

  async function persistOverrides(nextOverrides: Record<string, "inherit" | "enabled" | "disabled">, msg: string) {
    setSaving(true);
    try {
      await warmCsrf();
      const res = await api<TenantModulesPayload>(`/api/v1/platform/tenants/${tenantId}/modules`, {
        method: "PUT",
        body: JSON.stringify({ overrides: nextOverrides }),
      });
      const updated = res.data?.modules ?? [];
      setModules(updated);
      const map: Record<string, "inherit" | "enabled" | "disabled"> = {};
      const boolOverrides: Record<string, boolean> = {};
      let cCount = 0;
      for (const m of updated) {
        map[m.key] = m.override;
        if (m.override !== "inherit") {
          boolOverrides[m.key] = m.override === "enabled";
          cCount++;
        }
      }
      setDraftOverrides(map);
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
      setSaving(false);
    }
  }

  function setMode(key: string, mode: "inherit" | "enabled" | "disabled") {
    setDraftOverrides((prev) => ({ ...prev, [key]: mode }));
  }

  function resetAllToInherit() {
    const next: Record<string, "inherit" | "enabled" | "disabled"> = {};
    for (const m of modules) next[m.key] = "inherit";
    setDraftOverrides(next);
    void persistOverrides(next, "All module overrides reset to Inherit Global defaults.");
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6 text-center text-[13px] text-slate-500">
        Loading business module matrix...
      </div>
    );
  }

  return (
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
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-slate-600">
            {customCount} custom {customCount === 1 ? "override" : "overrides"}
            {tenantMeta ? ` · ${tenantMeta.slug}` : ""}
          </span>
          {customCount > 0 ? (
            <button
              type="button"
              disabled={saving}
              onClick={resetAllToInherit}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RotateCcw className="size-3.5" />
              Inherit all
            </button>
          ) : null}
          <button
            type="button"
            disabled={saving}
            onClick={() => void loadModules()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`size-3.5 ${saving ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            disabled={saving || !hasDirty}
            onClick={() => void persistOverrides(draftOverrides, "Saved tenant business module overrides.")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#ea580c] px-3.5 text-[12px] font-semibold text-white shadow-2xs transition hover:bg-[#c2410c] disabled:opacity-45"
          >
            <Save className="size-3.5" />
            {saving ? "Saving..." : "Save overrides"}
          </button>
        </div>
      </div>

      {loadError ? (
        <ErrorStateBanner
          title="Could not load tenant business modules"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadModules()}
          retrying={loading}
        />
      ) : null}

      <div className={`grid gap-3 ${compact ? "md:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-2"}`}>
        {visibleModules.map((mod) => {
          const mode = draftOverrides[mod.key] ?? mod.override;
          const effective = mode === "inherit" ? mod.global_enabled : mode === "enabled";

          return (
            <div
              key={mod.key}
              className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition ${
                mode !== "inherit"
                  ? "border-indigo-200 bg-indigo-50/35"
                  : "border-slate-200/90 bg-white"
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="size-3.5 text-slate-400" />
                    <span className="text-[13.5px] font-semibold text-slate-900">{mod.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        mod.global_enabled
                          ? "bg-slate-100 text-slate-700"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      Global: {mod.global_enabled ? "ON" : "OFF"}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        effective
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      Effective: {effective ? "ON" : "OFF"}
                    </span>
                  </div>
                </div>
                <p className="text-[12px] text-slate-500 leading-relaxed">{mod.description}</p>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                  {mod.category}
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 text-[11.5px] font-medium">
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
                        disabled={saving}
                        onClick={() => setMode(mod.key, opt.val)}
                        className={`rounded-md px-2.5 py-1 transition ${
                          active
                            ? opt.val === "disabled"
                              ? "bg-rose-600 text-white shadow-2xs"
                              : opt.val === "enabled"
                                ? "bg-emerald-600 text-white shadow-2xs"
                                : "bg-white text-slate-900 shadow-2xs"
                            : "text-slate-600 hover:text-slate-900"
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
  );
}
