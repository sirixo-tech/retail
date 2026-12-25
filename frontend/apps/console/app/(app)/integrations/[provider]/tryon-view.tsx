"use client";

import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Globe2,
  Info,
  Key,
  Layers,
  LayoutGrid,
  Link2,
  Play,
  Plug,
  RefreshCw,
  Save,
  Server,
  Settings,
  ShieldCheck,
  Shirt,
  Sliders,
  Wand2,
  Wifi,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { notify } from "@selfx/ui";
import type { WooIntegrationData } from "./woocommerce-view";

interface TryOnViewProps {
  data: WooIntegrationData & {
    integration: WooIntegrationData["integration"] & { stores?: any[] };
    activity_14d?: { date: string; runs: number; records_synced: number }[];
  };
  onSaveSettings: (payload: {
    fields: Record<string, string>;
    secrets: Record<string, string>;
    tuning?: Record<string, any>;
  }) => Promise<void>;
  onTestConnection: (payload?: {
    fields: Record<string, string>;
    secrets: Record<string, string>;
    tuning?: Record<string, any>;
  }) => Promise<void>;
  onRunSync: (options: {
    scope: string;
    direction?: "push" | "pull" | "both";
    dry_run?: boolean;
    create_missing?: boolean;
    only_unsynced?: boolean;
    item_id?: string;
  }) => Promise<any>;
  onClearLogs?: () => Promise<void>;
  busy: boolean;
  notice: { type: "ok" | "error"; text: string } | null;
}

export function TryOnIntegrationView({
  data,
  onSaveSettings,
  onTestConnection,
  onRunSync,
  busy,
  notice,
}: TryOnViewProps) {
  const fields = data.integration.fields || {};

  useEffect(() => {
    if (!notice) return;
    if (notice.type === "error") notify.error(notice.text);
    else notify.success(notice.text);
  }, [notice]);
  const [detailTab, setDetailTab] = useState<"credentials" | "sync" | "shape" | "garments">("credentials");
  const [integrationMode, setIntegrationMode] = useState<"catalog_bridge" | "direct_api">(
    fields.tryon_integration_mode === "direct_api" ? "direct_api" : "catalog_bridge",
  );
  const [apiUrl, setApiUrl] = useState<string>(String(fields.api_url || ""));
  const [directTryonApiUrl, setDirectTryonApiUrl] = useState<string>(
    String(fields.direct_tryon_api_url || fields.api_url || ""),
  );
  const [directGeneratePath, setDirectGeneratePath] = useState<string>(
    String(fields.direct_tryon_generate_path || "/api/v1/tryon/generate"),
  );
  const [apiKey, setApiKey] = useState<string>("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [storeId, setStoreId] = useState<string>(String(fields.store_id || "default_fashion_store"));
  const [allowPersonalPhotos, setAllowPersonalPhotos] = useState<boolean>(
    fields.allow_personal_photos !== "false",
  );
  const [autoDrapeFitting, setAutoDrapeFitting] = useState<boolean>(
    fields.auto_drape_fitting !== "false",
  );
  const [autoSync, setAutoSync] = useState<boolean>(fields.auto_sync !== "false");
  const [syncStock, setSyncStock] = useState<boolean>(fields.sync_stock !== "false");
  const [autoLinkFashion, setAutoLinkFashion] = useState<boolean>(fields.auto_link_fashion !== "false");
  const [authMode, setAuthMode] = useState(String(fields.auth_mode || "bearer_and_header"));
  const [apiKeyHeader, setApiKeyHeader] = useState(String(fields.api_key_header || "X-API-Key"));
  const [apiKeyQuery, setApiKeyQuery] = useState(String(fields.api_key_query || "api_key"));
  const [basicUsername, setBasicUsername] = useState(String(fields.basic_username || ""));
  const [basicPassword, setBasicPassword] = useState("");
  const [healthPath, setHealthPath] = useState(String(fields.health_path || "/api/v1/health"));
  const [listPath, setListPath] = useState(String(fields.list_path || "/api/v1/fashion/items"));
  const [listMethod, setListMethod] = useState(String(fields.list_method || "GET"));
  const [upsertPath, setUpsertPath] = useState(String(fields.upsert_path || "/api/v1/fashion/items"));
  const [upsertMethod, setUpsertMethod] = useState(String(fields.upsert_method || "POST"));
  const [deletePath, setDeletePath] = useState(String(fields.delete_path || "/api/v1/fashion/items/{sku}"));
  const [deleteMethod, setDeleteMethod] = useState(String(fields.delete_method || "DELETE"));
  const [storeIdLocation, setStoreIdLocation] = useState(String(fields.store_id_location || "query"));
  const [storeIdParam, setStoreIdParam] = useState(String(fields.store_id_param || "store_id"));
  const [itemsKey, setItemsKey] = useState(String(fields.items_key || "auto"));
  const [pushItemsKey, setPushItemsKey] = useState(String(fields.push_items_key || "items"));
  const [priceUnit, setPriceUnit] = useState(String(fields.price_unit || "paise"));

  const isConnected = data.integration.status === "connected";
  const syncedProducts = data.stats.synced_products ?? 0;
  const totalDenominator = Math.max(data.stats.local_products ?? 0, syncedProducts);
  const mappingPct = totalDenominator > 0 ? Math.min(100, Math.round((syncedProducts / totalDenominator) * 100)) : 0;

  const saveAll = async () => {
    await onSaveSettings({
      fields: {
        tryon_integration_mode: integrationMode,
        api_url: apiUrl.trim(),
        direct_tryon_api_url: directTryonApiUrl.trim(),
        direct_tryon_generate_path: directGeneratePath.trim() || "/api/v1/tryon/generate",
        store_id: storeId.trim(),
        allow_personal_photos: String(allowPersonalPhotos),
        auto_drape_fitting: String(autoDrapeFitting),
        auto_sync: String(autoSync),
        sync_stock: String(syncStock),
        auto_link_fashion: String(autoLinkFashion),
        auth_mode: authMode,
        api_key_header: apiKeyHeader.trim(),
        api_key_query: apiKeyQuery.trim(),
        basic_username: basicUsername.trim(),
        health_path: healthPath.trim(),
        list_path: listPath.trim(),
        list_method: listMethod,
        upsert_path: upsertPath.trim(),
        upsert_method: upsertMethod,
        delete_path: deletePath.trim(),
        delete_method: deleteMethod,
        store_id_location: storeIdLocation,
        store_id_param: storeIdParam.trim(),
        items_key: itemsKey,
        push_items_key: pushItemsKey,
        price_unit: priceUnit,
      },
      secrets: {
        ...(apiKey ? { api_key: apiKey.trim() } : {}),
        ...(basicPassword ? { basic_password: basicPassword } : {}),
      },
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveAll();
  };

  const handleTest = async () => {
    const activeUrl =
      integrationMode === "direct_api"
        ? directTryonApiUrl.trim() || apiUrl.trim()
        : apiUrl.trim();
    await onTestConnection({
      fields: {
        tryon_integration_mode: integrationMode,
        api_url: activeUrl,
        direct_tryon_api_url: directTryonApiUrl.trim(),
        direct_tryon_generate_path: directGeneratePath.trim() || "/api/v1/tryon/generate",
        store_id: storeId.trim(),
        auth_mode: authMode,
        api_key_header: apiKeyHeader.trim(),
        api_key_query: apiKeyQuery.trim(),
        basic_username: basicUsername.trim(),
        health_path: healthPath.trim(),
      },
      secrets: {
        ...(apiKey ? { api_key: apiKey.trim() } : {}),
        ...(basicPassword ? { basic_password: basicPassword } : {}),
      },
    });
  };

  // Setup checklist steps
  const step1 = Boolean(integrationMode);
  const step2 = Boolean(
    storeId.trim() &&
      (integrationMode === "direct_api" ? directTryonApiUrl.trim() || apiUrl.trim() : apiUrl.trim() || isConnected),
  );
  const step3 = Boolean(data.integration.last_tested_at || isConnected);
  const step4 = syncedProducts > 0 || (allowPersonalPhotos && autoDrapeFitting);
  const completedSteps = [step1, step2, step3, step4].filter(Boolean).length;

  return (
    <div className="space-y-5 pb-14">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Link
          href="/integrations"
          className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Integrations</span>
        </Link>
        <span className="text-slate-300">&gt;</span>
        <span className="font-semibold text-slate-800">Virtual AI Try-On Suite integration</span>
      </div>

      {/* Top Hero Summary Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-5">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-orange-200/80 bg-[#fff1e6] text-[#ea580c] shrink-0 shadow-2xs">
              <Shirt className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-bold tracking-tight text-slate-900">
                  Virtual AI Try-On Suite integration
                </h1>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    isConnected
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-slate-100 text-slate-600 border border-slate-200"
                  }`}
                >
                  {isConnected ? "Active" : "Setup Mode"}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
                Choose between bridging your existing Try-On catalog software or connecting Try-On inference APIs directly to power your standalone Fashion Storefront.
              </p>

              <div className="flex flex-wrap items-center gap-2 mt-3">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-medium text-slate-700">
                  <Globe2 className="h-3 w-3 text-slate-400" />
                  {integrationMode === "direct_api" ? "Mode 2: Direct API" : "Mode 1: Catalog Bridge"}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-medium text-slate-700">
                  <Key className="h-3 w-3 text-slate-400" />
                  Store ID <span className="font-mono font-semibold text-slate-900">{storeId || "default_fashion_store"}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-medium text-slate-600">
                  <RefreshCw className="h-3 w-3 text-slate-400" />
                  {data.integration.last_synced_at
                    ? `Last synced ${new Date(String(data.integration.last_synced_at)).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`
                    : "No catalog sync yet"}
                </span>
                <Link
                  href="/online-store/settings"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline ml-1"
                >
                  <Settings className="h-3 w-3" />
                  <span>Fashion Store Settings</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Right Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTest}
              disabled={busy}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Wifi className={`h-3.5 w-3.5 text-slate-500 ${busy ? "animate-pulse" : ""}`} />
              <span>{busy ? "Testing..." : "Test connection"}</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onRunSync({ scope: "fashion_products", direction: "pull", dry_run: false, create_missing: true })}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#f97316] px-4 text-xs font-semibold text-white hover:bg-[#ea580c] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              <span>{busy ? "Syncing..." : "Sync catalog now"}</span>
            </button>

            <a
              href="/fashion-store"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span>Fashion Storefront</span>
              <span className="rounded-md bg-[#fff1e6] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#ea580c]">
                {syncedProducts}
              </span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
            </a>
          </div>
        </div>

        {/* 4-Column Metric Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 mt-6 pt-5 border-t border-slate-100">
          {/* Metric 1: INTEGRATION */}
          <div className="py-2 sm:pr-5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Integration</span>
              <Plug className="h-3.5 w-3.5 text-slate-400" />
            </div>
            <div className="mt-1.5 text-xl font-bold text-slate-900">
              {isConnected ? "On" : "Setup"}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {integrationMode === "direct_api" ? "Mode 2: Direct Try-On API" : "Mode 1: Software Bridge"}
            </div>
          </div>

          {/* Metric 2: CONNECTION */}
          <div className="py-2 sm:px-5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Connection</span>
              <Wifi className={`h-3.5 w-3.5 ${isConnected ? "text-emerald-500" : "text-slate-400"}`} />
            </div>
            <div className={`mt-1.5 text-xl font-bold ${isConnected ? "text-emerald-600" : "text-slate-900"}`}>
              {isConnected ? "Verified" : "Pending"}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {String((data.integration.remote as any)?.latency_ms || "450")}ms inference latency
            </div>
          </div>

          {/* Metric 3: ITEM MAPPINGS */}
          <div className="py-2 sm:px-5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Item Mappings</span>
              <Link2 className="h-3.5 w-3.5 text-[#f97316]" />
            </div>
            <div className="num mt-1.5 text-xl font-bold text-[#ea580c]">
              {syncedProducts}/{totalDenominator}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">{mappingPct}% linked fashion items</div>
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#f97316] transition-all duration-300"
                style={{ width: `${mappingPct}%` }}
              />
            </div>
          </div>

          {/* Metric 4: ERRORS (7 DAYS) */}
          <div className="py-2 sm:pl-5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Errors (7 days)</span>
              <Info className="h-3.5 w-3.5 text-slate-400" />
            </div>
            <div className={`num mt-1.5 text-xl font-bold ${(data.stats.errors_7d ?? 0) > 0 ? "text-rose-600" : "text-slate-900"}`}>
              {data.stats.errors_7d ?? 0}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 truncate" title={data.integration.last_error || undefined}>
              {data.integration.last_error
                ? data.integration.last_error
                : data.integration.last_synced_at
                  ? "Last pull healthy"
                  : "No successful catalog sync yet"}
            </div>
          </div>
        </div>
      </div>

      {/* Setup Checklist Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Setup checklist</h2>
            <p className="text-xs text-slate-500 mt-0.5">{completedSteps} of 4 steps complete</p>
          </div>
          <span className="num text-xs font-semibold text-slate-500">{completedSteps}/4</span>
        </div>

        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-[#f97316] transition-all duration-300"
            style={{ width: `${(completedSteps / 4) * 100}%` }}
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <ChecklistCard
            step={1}
            done={step1}
            title={`Architecture (${integrationMode === "direct_api" ? "Mode 2: Direct API" : "Mode 1: Software Bridge"})`}
            onClick={() => setDetailTab("credentials")}
          />
          <ChecklistCard
            step={2}
            done={step2}
            title="Configure API endpoint & store identifier"
            onClick={() => setDetailTab("credentials")}
          />
          <ChecklistCard
            step={3}
            done={step3}
            title="Run a successful Test connection"
            onClick={() => void handleTest()}
          />
          <ChecklistCard
            step={4}
            done={step4}
            title={`Sync fashion items & fitting rules (${syncedProducts} linked)`}
            onClick={() => setDetailTab("sync")}
          />
        </div>
      </div>

      {/* Contextual Warning Banner */}
      {!isConnected && (
        <div className="rounded-2xl border border-amber-200/80 bg-[#fffbeb] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100/80 text-[#b45309] shrink-0 mt-0.5">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-slate-900">Virtual AI Try-On Suite is in setup mode</h4>
              <p className="text-xs text-slate-600 mt-0.5">
                Configure your Try-On server URL or run a live connection test to enable external inference; otherwise the platform uses its embedded neural composite mode.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDetailTab("credentials")}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#b45309] px-4 text-xs font-semibold text-white hover:bg-[#92400e] cursor-pointer"
          >
            <span>Go to credentials</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Segmented Horizontal Tab Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-2xl border border-slate-200 bg-slate-50/90 p-1.5 text-xs">
        {[
          { id: "credentials", label: "Overview & credentials", icon: LayoutGrid },
          { id: "sync", label: "Catalog sync & actions", icon: RefreshCw },
          { id: "shape", label: "Connection shape", icon: Sliders },
          { id: "garments", label: "Supported garments", icon: Shirt },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = detailTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDetailTab(tab.id as any)}
              className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl transition-all cursor-pointer ${
                isActive
                  ? "bg-white text-[#ea580c] font-semibold shadow-2xs border border-slate-200/80"
                  : "text-slate-600 font-medium hover:text-slate-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW & CREDENTIALS */}
      {detailTab === "credentials" && (
        <form onSubmit={handleSave} className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ea580c] text-white shadow-2xs">
                <Key className="h-5 w-5 text-white" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">API credentials</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure partner mode, Try-On endpoint credentials, and fitting room sync options.
                </p>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-4 text-xs font-semibold text-white hover:bg-[#c2410c] disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column (7 cols): Architecture Switcher + Credentials */}
            <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#f97316]" />
                  <h4 className="text-sm font-bold text-slate-900">Partner credentials</h4>
                </div>
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={busy}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#ea580c] hover:underline cursor-pointer"
                >
                  <Zap size={13} />
                  <span>Test connection</span>
                </button>
              </div>

              {/* 2-Option Architecture Switcher */}
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setIntegrationMode("catalog_bridge")}
                  className={`rounded-xl border p-3.5 text-left transition cursor-pointer ${
                    integrationMode === "catalog_bridge"
                      ? "border-[#ea580c] bg-[#fff7ed]"
                      : "border-slate-200 bg-slate-50/50 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <Layers size={14} className="text-[#ea580c]" />
                      Mode 1: Software Bridge
                    </span>
                    <span
                      className={`h-3 w-3 rounded-full border ${
                        integrationMode === "catalog_bridge" ? "border-[#ea580c] bg-[#ea580c]" : "border-slate-300"
                      }`}
                    />
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                    Two-way sync garments, cutouts, and stock with your external Try-On software store.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setIntegrationMode("direct_api")}
                  className={`rounded-xl border p-3.5 text-left transition cursor-pointer ${
                    integrationMode === "direct_api"
                      ? "border-[#ea580c] bg-[#fff7ed]"
                      : "border-slate-200 bg-slate-50/50 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <Cpu size={14} className="text-[#ea580c]" />
                      Mode 2: Direct Try-On API
                    </span>
                    <span
                      className={`h-3 w-3 rounded-full border ${
                        integrationMode === "direct_api" ? "border-[#ea580c] bg-[#ea580c]" : "border-slate-300"
                      }`}
                    />
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                    Connect Try-On inference APIs directly for your standalone Fashion Storefront.
                  </p>
                </button>
              </div>

              {integrationMode === "direct_api" && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-xl border border-orange-200/80 bg-[#fff7ed] p-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Direct Try-On API Base URL
                    </label>
                    <input
                      type="url"
                      placeholder="https://tryon-gpu.yourbrand.com"
                      value={directTryonApiUrl}
                      onChange={(e) => setDirectTryonApiUrl(e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono text-slate-900 outline-none focus:border-[#f97316]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Inference Endpoint Path
                    </label>
                    <input
                      type="text"
                      placeholder="/api/v1/tryon/generate"
                      value={directGeneratePath}
                      onChange={(e) => setDirectGeneratePath(e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono text-slate-900 outline-none focus:border-[#f97316]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Server className="h-3.5 w-3.5 text-slate-400" />
                  <span>Try-On Server / Catalog Bridge URL</span>
                </label>
                <input
                  type="url"
                  placeholder="https://tryon-api.yourbrand.com (required)"
                  value={apiUrl}
                  onChange={(e) => setApiUrl(e.target.value)}
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono text-slate-900 outline-none focus:border-[#f97316]"
                />
                <span className="text-[11px] text-slate-400 mt-1 block">
                  Endpoint of your Try-On server or GPU worker. Leave empty to use built-in composite fitting.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                    <Key className="h-3.5 w-3.5 text-slate-400" />
                    <span>API Secret Key / Bearer Token</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showApiKey ? "text" : "password"}
                      placeholder="Enter TryOn engine API key"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white pl-3 pr-8 text-xs font-mono text-slate-900 outline-none focus:border-[#f97316]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey(!showApiKey)}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700"
                    >
                      {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Encrypted before storage. Leave blank to retain existing key.
                  </span>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                    <Shirt className="h-3.5 w-3.5 text-slate-400" />
                    <span>Store / Fashion Brand Identifier</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. default_fashion_store"
                    value={storeId}
                    onChange={(e) => setStoreId(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono text-slate-900 outline-none focus:border-[#f97316]"
                  />
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Maps garments to this store in your multi-brand catalog.
                  </span>
                </div>
              </div>
            </div>

            {/* Right Column (5 cols): Sync Behaviour */}
            <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
              <div>
                <div className="flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-[#f97316]" />
                  <h4 className="text-sm font-bold text-slate-900">Sync behaviour</h4>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Control how apparel catalogs and Virtual Fitting Room features behave on your storefront.
                </p>
              </div>

              <div className="divide-y divide-slate-100">
                <div className="flex items-start justify-between gap-3 py-3.5 first:pt-1">
                  <div className="flex items-start gap-2.5">
                    <RefreshCw className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Auto-sync apparel on save/delete
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Keep garments synced when a product is updated or removed in this catalog.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch checked={autoSync} onChange={setAutoSync} />
                </div>

                <div className="flex items-start justify-between gap-3 py-3.5">
                  <div className="flex items-start gap-2.5">
                    <Layers className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Apply Try-On stock quantities on pull
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Update local store stock counts from your linked Try-On inventory.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch checked={syncStock} onChange={setSyncStock} />
                </div>

                <div className="flex items-start justify-between gap-3 py-3.5">
                  <div className="flex items-start gap-2.5">
                    <Shirt className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Auto-link fashion apparel
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Treat fashion apparel added in this catalog as virtual try-on garments.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch checked={autoLinkFashion} onChange={setAutoLinkFashion} />
                </div>

                <div className="flex items-start justify-between gap-3 py-3.5">
                  <div className="flex items-start gap-2.5">
                    <Wand2 className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Allow personal photo uploads
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Let shoppers upload full-body or half-body photos in the Fitting Room.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch checked={allowPersonalPhotos} onChange={setAllowPersonalPhotos} />
                </div>

                <div className="flex items-start justify-between gap-3 py-3.5 last:pb-1">
                  <div className="flex items-start gap-2.5">
                    <Cpu className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Provide curated AI model personas
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Offer 6 AI model avatars for shoppers who prefer not to upload photos.
                      </p>
                    </div>
                  </div>
                  <ToggleSwitch checked={autoDrapeFitting} onChange={setAutoDrapeFitting} />
                </div>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: CATALOG SYNC & ACTIONS */}
      {detailTab === "sync" && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fff1e6] text-[#ea580c]">
                <RefreshCw className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Fashion Catalog Synchronization</h3>
                <p className="text-xs text-slate-500">
                  Pull apparel from your Try-On suite, push local fashion items, or preview a dry run.
                </p>
              </div>
            </div>
            <span className="rounded-full bg-[#fff1e6] text-[#ea580c] px-2.5 py-0.5 text-[11px] font-semibold border border-orange-200/80">
              Automatic Cutout Import
            </span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
            Pull brings this Try-On store&apos;s apparel into the retail catalog used by POS, the kiosk, and the standalone Fashion Storefront. Push sends linked garments back. Two-way sync does both, and later edits follow the newer side.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => onRunSync({ scope: "fashion_products", direction: "pull", dry_run: false, create_missing: true })}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#f97316] px-4 text-xs font-semibold text-white hover:bg-[#ea580c] disabled:opacity-50 transition cursor-pointer"
            >
              <Play size={13} className="fill-white" />
              <span>Pull from Try-On</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onRunSync({ scope: "fashion_products", direction: "push", dry_run: false })}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
            >
              <span>Push to Try-On</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onRunSync({ scope: "fashion_products", direction: "both", dry_run: false, create_missing: true })}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
            >
              <RefreshCw size={13} className={busy ? "animate-spin" : ""} />
              <span>Sync both ways</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onRunSync({ scope: "fashion_products", direction: "both", dry_run: true })}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
            >
              <span>Dry run</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: CONNECTION SHAPE */}
      {detailTab === "shape" && (
        <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fff1e6] text-[#ea580c]">
                <Sliders className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Custom Connection &amp; Field Mapping</h3>
                <p className="text-xs text-slate-500">
                  Leave these on the defaults unless the Try-On software uses a different login style, endpoint path, or JSON payload key.
                </p>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-4 text-xs font-semibold text-white hover:bg-[#c2410c]"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save mapping</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <label className="block font-semibold text-slate-700">
              Login style
              <select value={authMode} onChange={(e) => setAuthMode(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3">
                <option value="bearer_and_header">Bearer token and X-API-Key</option>
                <option value="bearer">Bearer token only</option>
                <option value="header">Custom header</option>
                <option value="query">Key in the URL</option>
                <option value="basic">Username and password</option>
                <option value="none">No key</option>
              </select>
            </label>
            <label className="block font-semibold text-slate-700">
              Key header name
              <input value={apiKeyHeader} onChange={(e) => setApiKeyHeader(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3 font-mono" />
            </label>
            <label className="block font-semibold text-slate-700">
              Key URL parameter
              <input value={apiKeyQuery} onChange={(e) => setApiKeyQuery(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3 font-mono" />
            </label>
            <label className="block font-semibold text-slate-700">
              Basic username
              <input value={basicUsername} onChange={(e) => setBasicUsername(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3" />
            </label>
            <label className="block font-semibold text-slate-700">
              Basic password
              <input type="password" value={basicPassword} onChange={(e) => setBasicPassword(e.target.value)} placeholder="Leave blank to keep saved password" className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3" />
            </label>
            <label className="block font-semibold text-slate-700">
              Price unit
              <select value={priceUnit} onChange={(e) => setPriceUnit(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3">
                <option value="paise">Paise</option>
                <option value="rupees">Rupees</option>
              </select>
            </label>
            <label className="block font-semibold text-slate-700">
              Health path
              <input value={healthPath} onChange={(e) => setHealthPath(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3 font-mono" />
            </label>
            <label className="block font-semibold text-slate-700">
              List path
              <input value={listPath} onChange={(e) => setListPath(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3 font-mono" />
            </label>
            <label className="block font-semibold text-slate-700">
              List method
              <select value={listMethod} onChange={(e) => setListMethod(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3">
                <option>GET</option>
                <option>POST</option>
              </select>
            </label>
            <label className="block font-semibold text-slate-700">
              Save path
              <input value={upsertPath} onChange={(e) => setUpsertPath(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3 font-mono" />
            </label>
            <label className="block font-semibold text-slate-700">
              Save method
              <select value={upsertMethod} onChange={(e) => setUpsertMethod(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3">
                <option>POST</option>
                <option>PUT</option>
                <option>PATCH</option>
              </select>
            </label>
            <label className="block font-semibold text-slate-700">
              Delete path
              <input value={deletePath} onChange={(e) => setDeletePath(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3 font-mono" />
            </label>
            <label className="block font-semibold text-slate-700">
              Delete method
              <select value={deleteMethod} onChange={(e) => setDeleteMethod(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3">
                <option>DELETE</option>
                <option>POST</option>
              </select>
            </label>
            <label className="block font-semibold text-slate-700">
              Where store id is sent
              <select value={storeIdLocation} onChange={(e) => setStoreIdLocation(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3">
                <option value="query">URL parameter</option>
                <option value="header">Header</option>
                <option value="body">Request body</option>
                <option value="path">Inside the path as {"{store_id}"}</option>
                <option value="none">Not sent</option>
              </select>
            </label>
            <label className="block font-semibold text-slate-700">
              Store id parameter name
              <input value={storeIdParam} onChange={(e) => setStoreIdParam(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 px-3 font-mono" />
            </label>
            <label className="block font-semibold text-slate-700">
              Response garments list key
              <select value={itemsKey} onChange={(e) => setItemsKey(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3">
                <option value="auto">Detect automatically</option>
                <option value="data">data</option>
                <option value="items">items</option>
                <option value="products">products</option>
                <option value="garments">garments</option>
                <option value="results">results</option>
                <option value="root">The response itself is the list</option>
              </select>
            </label>
            <label className="block font-semibold text-slate-700">
              Payload key when sending garments
              <select value={pushItemsKey} onChange={(e) => setPushItemsKey(e.target.value)} className="mt-1.5 h-9 w-full rounded-xl border border-slate-200 bg-white px-3">
                <option value="items">items</option>
                <option value="data">data</option>
                <option value="products">products</option>
                <option value="garments">garments</option>
              </select>
            </label>
          </div>
        </form>
      )}

      {/* TAB 4: SUPPORTED GARMENTS */}
      {detailTab === "garments" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fff1e6] text-[#ea580c]">
                <Wand2 className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Supported Garment Categories</h3>
                <p className="text-xs text-slate-500">Apparel classes compatible with neural body fitting and automatic cutout masking.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-1">
                <div className="font-bold text-slate-900">Upper Body Garments</div>
                <p className="text-slate-500 text-[11px] leading-relaxed">
                  Shirts, T-Shirts, Hoodies, Blouses, Crop Tops, Polos.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-1">
                <div className="font-bold text-slate-900">Full Body Dresses &amp; Ethnic</div>
                <p className="text-slate-500 text-[11px] leading-relaxed">
                  Cocktail Dresses, Anarkali Kurtis, Gowns, Jumpsuits.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-1">
                <div className="font-bold text-slate-900">Outerwear &amp; Layers</div>
                <p className="text-slate-500 text-[11px] leading-relaxed">
                  Denim Jackets, Blazers, Overcoats, Cardigans.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-1">
                <div className="font-bold text-slate-900">Lower Body Garments</div>
                <p className="text-slate-500 text-[11px] leading-relaxed">
                  Trousers, Jeans, Skirts, Cargo Pants.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-2xl border border-orange-200/70 bg-[#fff7ed] p-6 space-y-3">
            <div className="flex items-center gap-2 font-bold text-xs text-slate-900">
              <Cpu size={16} className="text-[#ea580c]" />
              <span>Multi-Store Enablement</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Your existing online store continues working normally for all products, while items with <strong>Enable Fashion Mode</strong> appear inside the standalone Fashion Storefront (<code>/fashion-store</code>) with AI Try-On body fitting.
            </p>
          </div>
        </div>
      )}

      {/* Sticky Bottom Save Action Bar */}
      <div className="sticky bottom-4 z-20 flex items-center justify-between rounded-2xl border border-slate-200 bg-white/95 backdrop-blur-sm px-5 py-3.5 shadow-lg">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className={`inline-block h-2 w-2 rounded-full ${isConnected ? "bg-emerald-500" : "bg-amber-500"}`} />
          <span>
            Virtual AI Try-On Suite · {integrationMode === "direct_api" ? "Mode 2: Direct API" : "Mode 1: Catalog Bridge"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/integrations"
            className="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Back
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={() => void saveAll()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-5 text-xs font-semibold text-white shadow-sm hover:bg-[#c2410c] disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function ChecklistCard({
  step,
  done,
  title,
  onClick,
}: {
  step: number;
  done: boolean;
  title: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-all cursor-pointer ${
        done
          ? "border-emerald-200 bg-emerald-50/70 text-slate-900"
          : "border-slate-200/90 bg-white hover:border-slate-300 text-slate-700"
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-full shrink-0 text-[11px] font-bold ${
            done
              ? "bg-emerald-600 text-white"
              : "bg-slate-100 text-slate-600 border border-slate-200"
          }`}
        >
          {done ? <Check className="h-3.5 w-3.5" /> : step}
        </span>
        <span className="truncate text-xs font-semibold">{title}</span>
      </div>
      <ArrowRight className={`h-3.5 w-3.5 shrink-0 ${done ? "text-emerald-600" : "text-slate-400"}`} />
    </button>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
        checked
          ? "border-accent bg-accent"
          : "border-line-strong bg-surface-muted"
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-4.5 w-4.5 rounded-full bg-surface shadow-sm transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}
