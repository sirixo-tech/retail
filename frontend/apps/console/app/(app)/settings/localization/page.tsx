"use client";

import {
  Button,
  PageHeader,
  countryCodeToFlagEmoji,
  formatMajorCurrency,
  notify,
  notifyLocalizationChanged,
  usePlatformLocalization,
  useUnsavedChanges,
  type CurrencyConfig,
  type PlatformLanguageConfig,
} from "@selfx/ui";
import {
  Check,
  CheckCircle2,
  Coins,
  EyeOff,
  Globe,
  Info,
  Languages,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Star,
  Store,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
    // ignore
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
    throw new Error(json?.error?.message || json?.message || `Request failed (${res.status})`);
  }
  return json as T;
}

type StoreLocalizationState = {
  currency_code: string;
  default_language: string;
  enabled_languages: string[];
  show_language_switcher: boolean;
};

type ReceiptLocalizationPayload = {
  currency_code?: string | null;
  currency?: { code?: string | null } | string | null;
  default_language?: string | { code?: string | null } | null;
  enabled_languages?: Array<string | { code?: string | null }> | null;
  show_language_switcher?: boolean | null;
};

type ReceiptSettingsResponse = {
  data?: {
    localization?: ReceiptLocalizationPayload | null;
    tenant_settings?: {
      currency?: string | null;
    } | null;
    online_store_settings?: {
      basics?: {
        currency?: string | null;
        displayCurrency?: string | null;
        defaultLanguage?: string | null;
        enabledLanguages?: string[] | null;
      } | null;
      topbarFooter?: {
        showLanguageSwitcher?: boolean | null;
      } | null;
    } | null;
    store_profile?: {
      name?: string | null;
    } | null;
  };
};

type AuthMeResponse = {
  data?: {
    store?: {
      id?: string;
      name?: string;
      slug?: string;
    } | null;
    tenant?: {
      name?: string;
      currency?: string | null;
    } | null;
  };
};

function matchCurrencyCode(raw: string | null | undefined, activeCurrencies: CurrencyConfig[]): string | null {
  const value = String(raw ?? "").trim();
  if (!value || activeCurrencies.length === 0) return null;
  const upper = value.toUpperCase();

  const exactCode = activeCurrencies.find((c) => c.code.toUpperCase() === upper);
  if (exactCode) return exactCode.code;

  const parenMatch = upper.match(/\(([A-Z]{3})\)/);
  if (parenMatch) {
    const byParen = activeCurrencies.find((c) => c.code.toUpperCase() === parenMatch[1]);
    if (byParen) return byParen.code;
  }

  const startsWithCode = activeCurrencies.find(
    (c) => upper.startsWith(`${c.code.toUpperCase()} `) || upper.startsWith(`${c.code.toUpperCase()}(`),
  );
  if (startsWithCode) return startsWithCode.code;

  const byName = activeCurrencies.find((c) => upper.includes(c.name.toUpperCase()));
  if (byName) return byName.code;

  const bySymbol = activeCurrencies.find((c) => c.symbol && value.includes(c.symbol));
  if (bySymbol) return bySymbol.code;

  return null;
}

function matchLanguageCode(raw: string | null | undefined, activeLanguages: PlatformLanguageConfig[]): string | null {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!value || activeLanguages.length === 0) return null;

  const exact = activeLanguages.find((l) => l.code.toLowerCase() === value);
  if (exact) return exact.code;

  const base = value.split(/[-_]/)[0];
  const byBase = activeLanguages.find((l) => l.code.toLowerCase() === base);
  if (byBase) return byBase.code;

  const byName = activeLanguages.find(
    (l) =>
      value.includes(l.name.toLowerCase()) ||
      (l.native_name && value.includes(l.native_name.toLowerCase())),
  );
  if (byName) return byName.code;

  return null;
}

function serializeState(s: StoreLocalizationState): string {
  return JSON.stringify({
    currency_code: s.currency_code,
    default_language: s.default_language,
    enabled_languages: [...s.enabled_languages].sort(),
    show_language_switcher: s.show_language_switcher,
  });
}

export default function StoreLocalizationSettingsPage() {
  const {
    currencies: rawPlatformCurrencies,
    languages: rawPlatformLanguages,
    default_currency: platformDefaultCurrency,
    default_language: platformDefaultLanguage,
    loaded: platformLoaded,
    refresh: refreshPlatformLocalization,
  } = usePlatformLocalization();

  const activeCurrencies = useMemo(
    () => rawPlatformCurrencies.filter((c) => c.is_active !== false),
    [rawPlatformCurrencies],
  );
  const activeLanguages = useMemo(
    () => rawPlatformLanguages.filter((l) => l.is_active !== false),
    [rawPlatformLanguages],
  );

  const [activeTab, setActiveTab] = useState<"languages" | "currencies">("languages");
  const [searchQuery, setSearchQuery] = useState("");
  const [langFilter, setLangFilter] = useState<"all" | "enabled" | "available">("all");

  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeName, setStoreName] = useState<string>("");
  const [storeSlug, setStoreSlug] = useState<string>("");
  const [loadingStore, setLoadingStore] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [rawStoreData, setRawStoreData] = useState<{
    receipt: ReceiptSettingsResponse["data"] | null;
    tenantCurrency: string | null;
  }>({ receipt: null, tenantCurrency: null });

  const [form, setForm] = useState<StoreLocalizationState>({
    currency_code: "INR",
    default_language: "en",
    enabled_languages: ["en"],
    show_language_switcher: true,
  });
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const hydratedRef = useRef(false);

  const loadStoreSettings = useCallback(async () => {
    setLoadingStore(true);
    setLoadError(null);
    try {
      const me = await apiJson<AuthMeResponse>("/api/v1/auth/me");
      let resolvedStoreId = me.data?.store?.id ?? null;
      let resolvedStoreName = me.data?.store?.name ?? me.data?.tenant?.name ?? "";
      let resolvedStoreSlug = me.data?.store?.slug ?? "";
      const tenantCurrency = me.data?.tenant?.currency ?? null;

      if (!resolvedStoreId) {
        const storesRes = await apiJson<{ data?: Array<{ id: string; name?: string; slug?: string }> }>(
          "/api/v1/stores",
        ).catch(() => null);
        const firstStore = storesRes?.data?.[0];
        if (firstStore?.id) {
          resolvedStoreId = firstStore.id;
          resolvedStoreName = firstStore.name ?? resolvedStoreName;
          resolvedStoreSlug = firstStore.slug ?? resolvedStoreSlug;
        }
      }

      if (!resolvedStoreId) {
        setLoadError("No active store branch was found for your account.");
        return;
      }

      setStoreId(resolvedStoreId);
      setStoreName(resolvedStoreName);
      setStoreSlug(resolvedStoreSlug);

      const receiptRes = await apiJson<ReceiptSettingsResponse>(`/api/v1/stores/${resolvedStoreId}/receipt`);
      if (receiptRes.data?.store_profile?.name) {
        setStoreName(receiptRes.data.store_profile.name);
      }
      hydratedRef.current = false;
      setRawStoreData({
        receipt: receiptRes.data ?? null,
        tenantCurrency,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not load store localization settings.";
      setLoadError(msg);
      notify.error(msg);
    } finally {
      setLoadingStore(false);
    }
  }, []);

  useEffect(() => {
    void loadStoreSettings();
  }, [loadStoreSettings]);

  useEffect(() => {
    if (loadingStore || !platformLoaded || hydratedRef.current) return;
    if (activeCurrencies.length === 0 || activeLanguages.length === 0) return;

    const receipt = rawStoreData.receipt;
    const loc = receipt?.localization ?? null;
    const online = receipt?.online_store_settings ?? null;

    const rawCurrencyCandidates = [
      loc?.currency_code,
      typeof loc?.currency === "string" ? loc.currency : loc?.currency?.code,
      receipt?.tenant_settings?.currency,
      online?.basics?.currency,
      rawStoreData.tenantCurrency,
    ];
    let resolvedCurrencyCode: string | null = null;
    for (const candidate of rawCurrencyCandidates) {
      const matched = matchCurrencyCode(candidate, activeCurrencies);
      if (matched) {
        resolvedCurrencyCode = matched;
        break;
      }
    }
    if (!resolvedCurrencyCode) {
      resolvedCurrencyCode =
        activeCurrencies.find((c) => c.code === platformDefaultCurrency?.code)?.code ??
        activeCurrencies[0].code;
    }

    const rawDefaultLang =
      typeof loc?.default_language === "string"
        ? loc.default_language
        : loc?.default_language?.code ?? online?.basics?.defaultLanguage ?? null;
    const resolvedDefaultLang =
      matchLanguageCode(rawDefaultLang, activeLanguages) ??
      activeLanguages.find((l) => l.code === platformDefaultLanguage?.code)?.code ??
      activeLanguages[0].code;

    const rawEnabledSource: Array<string | { code?: string | null }> | null =
      Array.isArray(loc?.enabled_languages) && loc.enabled_languages.length > 0
        ? loc.enabled_languages
        : Array.isArray(online?.basics?.enabledLanguages) && online.basics.enabledLanguages.length > 0
          ? online.basics.enabledLanguages
          : null;

    const enabledSet = new Set<string>();
    if (rawEnabledSource) {
      for (const entry of rawEnabledSource) {
        const rawCode = typeof entry === "string" ? entry : entry?.code;
        const matched = matchLanguageCode(rawCode, activeLanguages);
        if (matched) enabledSet.add(matched);
      }
    } else {
      for (const lang of activeLanguages) {
        enabledSet.add(lang.code);
      }
    }
    enabledSet.add(resolvedDefaultLang);

    const orderedEnabled = activeLanguages
      .map((l) => l.code)
      .filter((code) => enabledSet.has(code));

    const showSwitcher =
      typeof loc?.show_language_switcher === "boolean"
        ? loc.show_language_switcher
        : online?.topbarFooter?.showLanguageSwitcher !== false;

    const initial: StoreLocalizationState = {
      currency_code: resolvedCurrencyCode,
      default_language: resolvedDefaultLang,
      enabled_languages: orderedEnabled.length > 0 ? orderedEnabled : [resolvedDefaultLang],
      show_language_switcher: showSwitcher,
    };

    setForm(initial);
    setSavedSnapshot(serializeState(initial));
    hydratedRef.current = true;
  }, [
    loadingStore,
    platformLoaded,
    activeCurrencies,
    activeLanguages,
    platformDefaultCurrency?.code,
    platformDefaultLanguage?.code,
    rawStoreData,
  ]);

  const isDirty = useMemo(() => {
    if (!savedSnapshot) return false;
    return serializeState(form) !== savedSnapshot;
  }, [form, savedSnapshot]);

  const { markClean } = useUnsavedChanges(isDirty, "Languages & Currency");

  const selectedCurrency = useMemo(
    () =>
      activeCurrencies.find((c) => c.code === form.currency_code) ??
      activeCurrencies[0] ??
      platformDefaultCurrency,
    [activeCurrencies, form.currency_code, platformDefaultCurrency],
  );

  const selectedDefaultLang = useMemo(
    () =>
      activeLanguages.find((l) => l.code === form.default_language) ??
      activeLanguages[0] ??
      platformDefaultLanguage,
    [activeLanguages, form.default_language, platformDefaultLanguage],
  );

  const enabledLanguageObjects = useMemo(
    () => activeLanguages.filter((l) => form.enabled_languages.includes(l.code)),
    [activeLanguages, form.enabled_languages],
  );

  const availableOnlyCount = Math.max(0, activeLanguages.length - enabledLanguageObjects.length);

  // Ordered & filtered languages for the 3-column card grid
  const displayedLanguages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...activeLanguages]
      .filter((lang) => {
        const isEnabled = lang.code === form.default_language || form.enabled_languages.includes(lang.code);
        if (langFilter === "enabled" && !isEnabled) return false;
        if (langFilter === "available" && isEnabled) return false;
        if (!q) return true;
        return (
          lang.name.toLowerCase().includes(q) ||
          (lang.native_name || "").toLowerCase().includes(q) ||
          lang.code.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aDef = a.code === form.default_language ? 0 : 1;
        const bDef = b.code === form.default_language ? 0 : 1;
        if (aDef !== bDef) return aDef - bDef;
        const aOn = form.enabled_languages.includes(a.code) ? 0 : 1;
        const bOn = form.enabled_languages.includes(b.code) ? 0 : 1;
        if (aOn !== bOn) return aOn - bOn;
        return a.name.localeCompare(b.name);
      });
  }, [activeLanguages, form.default_language, form.enabled_languages, langFilter, searchQuery]);

  // Ordered & filtered currencies for the 3-column card grid
  const displayedCurrencies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...activeCurrencies]
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q) ||
          (c.symbol || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aSel = a.code === form.currency_code ? 0 : 1;
        const bSel = b.code === form.currency_code ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
        if (a.is_default && !b.is_default) return -1;
        if (!a.is_default && b.is_default) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [activeCurrencies, form.currency_code, searchQuery]);

  function handleSelectDefaultLanguage(nextCode: string) {
    setForm((prev) => {
      const nextEnabled = prev.enabled_languages.includes(nextCode)
        ? prev.enabled_languages
        : activeLanguages
            .map((l) => l.code)
            .filter((code) => code === nextCode || prev.enabled_languages.includes(code));
      return {
        ...prev,
        default_language: nextCode,
        enabled_languages: nextEnabled,
      };
    });
  }

  function handleToggleEnabledLanguage(code: string) {
    if (code === form.default_language) return;
    setForm((prev) => {
      const exists = prev.enabled_languages.includes(code);
      const nextSet = new Set(prev.enabled_languages);
      if (exists) {
        nextSet.delete(code);
      } else {
        nextSet.add(code);
      }
      nextSet.add(prev.default_language);
      const ordered = activeLanguages.map((l) => l.code).filter((c) => nextSet.has(c));
      return {
        ...prev,
        enabled_languages: ordered,
      };
    });
  }

  function handleSelectAllLanguages() {
    setForm((prev) => ({
      ...prev,
      enabled_languages: activeLanguages.map((l) => l.code),
    }));
  }

  function handleDefaultOnlyLanguages() {
    setForm((prev) => ({
      ...prev,
      enabled_languages: [prev.default_language],
    }));
  }

  function handleReset() {
    if (!savedSnapshot) return;
    try {
      const parsed = JSON.parse(savedSnapshot) as StoreLocalizationState;
      setForm(parsed);
      markClean();
    } catch {
      // ignore
    }
  }

  async function handleSave() {
    if (!storeId) {
      notify.error("Active store could not be identified. Reload and try again.");
      return;
    }
    setSaving(true);
    try {
      const ensuredEnabled = activeLanguages
        .map((l) => l.code)
        .filter((code) => code === form.default_language || form.enabled_languages.includes(code));

      const payload: StoreLocalizationState = {
        currency_code: form.currency_code,
        default_language: form.default_language,
        enabled_languages: ensuredEnabled.length > 0 ? ensuredEnabled : [form.default_language],
        show_language_switcher: form.show_language_switcher,
      };

      await apiJson(`/api/v1/stores/${storeId}/receipt`, {
        method: "PUT",
        body: JSON.stringify({ localization: payload }),
      });

      setForm(payload);
      setSavedSnapshot(serializeState(payload));
      markClean();
      notifyLocalizationChanged();
      notify.success("Store currency and language preferences saved.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not save localization preferences.");
    } finally {
      setSaving(false);
    }
  }

  const loading = loadingStore || !platformLoaded;
  const switcherEffectivelyVisible = form.show_language_switcher && enabledLanguageObjects.length > 1;

  return (
    <div className="min-w-0 max-w-full space-y-6 pb-16">
      {/* Executive PageHeader */}
      <PageHeader
        icon={<Languages size={20} />}
        title="Languages & Currency"
        description="Manage languages and display currency for your Store Console, POS receipts, tax invoices, and Online Storefront."
        chips={
          !loading && !loadError
            ? [
                {
                  label: `Currency: ${selectedCurrency.code} (${selectedCurrency.symbol})`,
                  tone: "accent",
                },
                {
                  label: `Default: ${selectedDefaultLang.native_name || selectedDefaultLang.name}`,
                  tone: "neutral",
                },
                {
                  label: `${enabledLanguageObjects.length} of ${activeLanguages.length} languages active`,
                  tone: "success",
                },
              ]
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {storeSlug ? (
              <Link
                href={`/store/${encodeURIComponent(storeSlug)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
              >
                <Store size={14} className="text-muted" />
                <span>Preview Storefront</span>
              </Link>
            ) : null}
            <Button
              variant="secondary"
              onClick={() => {
                void refreshPlatformLocalization(true);
                void loadStoreSettings();
              }}
              disabled={loading || saving}
              className="cursor-pointer"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </Button>
          </div>
        }
      />

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className="h-48 animate-pulse rounded-2xl border border-line bg-surface p-5 shadow-2xs"
            />
          ))}
        </div>
      ) : loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          <div>
            <p className="text-sm font-semibold text-ink">Unable to load store localization settings</p>
            <p className="mt-1 text-xs text-muted">{loadError}</p>
          </div>
          <Button variant="secondary" onClick={() => void loadStoreSettings()} className="cursor-pointer">
            <RefreshCw size={14} />
            Retry
          </Button>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Clean Reference-Style Underline Navigation Tabs + Inline Search */}
          <div className="flex flex-col gap-3 border-b border-line sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-center gap-6" role="tablist" aria-label="Localization tabs">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "languages"}
                onClick={() => {
                  setActiveTab("languages");
                  setSearchQuery("");
                }}
                className={`relative inline-flex cursor-pointer items-center gap-2 pb-3 text-[13.5px] font-semibold transition ${
                  activeTab === "languages"
                    ? "text-accent"
                    : "text-muted hover:text-ink"
                }`}
              >
                <Globe size={15} />
                <span>Languages</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    activeTab === "languages"
                      ? "bg-accent-soft text-accent"
                      : "bg-surface-muted text-muted"
                  }`}
                >
                  {enabledLanguageObjects.length}
                </span>
                {activeTab === "languages" ? (
                  <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent" />
                ) : null}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "currencies"}
                onClick={() => {
                  setActiveTab("currencies");
                  setSearchQuery("");
                }}
                className={`relative inline-flex cursor-pointer items-center gap-2 pb-3 text-[13.5px] font-semibold transition ${
                  activeTab === "currencies"
                    ? "text-accent"
                    : "text-muted hover:text-ink"
                }`}
              >
                <Coins size={15} />
                <span>Currencies</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    activeTab === "currencies"
                      ? "bg-accent-soft text-accent"
                      : "bg-surface-muted text-muted"
                  }`}
                >
                  {activeCurrencies.length}
                </span>
                {activeTab === "currencies" ? (
                  <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent" />
                ) : null}
              </button>
            </div>

            <div className="relative w-full pb-2.5 sm:w-64">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-[13px] text-faint"
              />
              <input
                type="text"
                data-ignore-dirty="true"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activeTab === "languages"
                    ? "Search languages..."
                    : "Search currencies..."
                }
                className="h-9 w-full rounded-xl border border-line bg-surface pl-8.5 pr-8 text-[12.5px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
              {searchQuery ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-[13px] cursor-pointer text-faint hover:text-ink"
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>
          </div>

          {/* ============================================================== */}
          {/* TAB 1 — LANGUAGES (3-Column Card Grid Matching Reference)      */}
          {/* ============================================================== */}
          {activeTab === "languages" ? (
            <div className="space-y-5">
              {/* Compact Controls Bar: Filter pills + Storefront Header Switcher Toggle */}
              <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
                    {(
                      [
                        { id: "all" as const, label: "All", count: activeLanguages.length },
                        { id: "enabled" as const, label: "Enabled", count: enabledLanguageObjects.length },
                        { id: "available" as const, label: "Available", count: availableOnlyCount },
                      ] as const
                    ).map((f) => {
                      const active = langFilter === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setLangFilter(f.id)}
                          className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-semibold transition ${
                            active
                              ? "bg-surface text-ink shadow-2xs"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          <span>{f.label}</span>
                          <span className="rounded-md bg-surface-muted px-1.5 py-0.2 text-[10.5px] font-semibold text-muted tabular-nums">
                            {f.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {activeLanguages.length > 1 ? (
                    <div className="flex items-center gap-2 pl-1 text-[12px]">
                      <button
                        type="button"
                        onClick={handleSelectAllLanguages}
                        className="cursor-pointer font-semibold text-accent hover:underline"
                      >
                        Enable all
                      </button>
                      <span className="text-line">·</span>
                      <button
                        type="button"
                        onClick={handleDefaultOnlyLanguages}
                        className="cursor-pointer font-medium text-muted hover:text-ink hover:underline"
                      >
                        Default only
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Storefront Header Switcher Toggle */}
                <div className="flex items-center justify-between gap-3 border-t border-line/70 pt-3 lg:border-t-0 lg:pt-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-semibold text-ink">
                      Storefront header switcher
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        switcherEffectivelyVisible
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70"
                          : form.show_language_switcher
                            ? "bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70"
                            : "bg-surface-muted text-muted border border-line"
                      }`}
                    >
                      {switcherEffectivelyVisible
                        ? "Visible"
                        : form.show_language_switcher
                          ? "Needs 2+ enabled"
                          : "Hidden"}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.show_language_switcher}
                    aria-label="Show language switcher in Online Storefront header"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        show_language_switcher: !prev.show_language_switcher,
                      }))
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      form.show_language_switcher ? "bg-accent" : "bg-surface-muted border border-line"
                    }`}
                  >
                    <span
                      className={`inline-block size-4.5 rounded-full bg-surface shadow-xs transition-transform ${
                        form.show_language_switcher ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* 3-Column Language Cards Grid (Exact Clean Card Anatomy from Reference Image) */}
              {displayedLanguages.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-surface px-6 py-14 text-center">
                  <div className="mx-auto grid size-11 place-items-center rounded-2xl bg-surface-muted text-muted">
                    <Languages size={20} />
                  </div>
                  <p className="mt-3 text-[14px] font-semibold text-ink">No matching languages</p>
                  <p className="mt-1 text-[12.5px] text-muted">
                    Try clearing your search or switching the filter above. Only languages installed by your platform admin appear here.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {displayedLanguages.map((lang) => {
                    const isDefault = lang.code === form.default_language;
                    const isEnabled = isDefault || form.enabled_languages.includes(lang.code);
                    const isRtl = lang.direction === "rtl";
                    const nativeTitle = lang.native_name || lang.name;
                    const customCount =
                      lang.translations && typeof lang.translations === "object"
                        ? Object.keys(lang.translations).length
                        : 0;

                    return (
                      <article
                        key={lang.code}
                        className={`flex flex-col justify-between rounded-2xl border bg-surface p-5 shadow-2xs transition ${
                          isDefault
                            ? "border-accent/55 ring-1 ring-accent/15"
                            : isEnabled
                              ? "border-line hover:border-accent/40"
                              : "border-line/80 bg-surface/75 hover:border-line"
                        }`}
                      >
                        {/* Top Header: Circular Flag + Native/English Name + Code Pill */}
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3.5">
                              <span
                                aria-hidden="true"
                                className="grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface-muted/60 text-[24px] leading-none shadow-2xs"
                              >
                                {countryCodeToFlagEmoji(lang.flag)}
                              </span>
                              <div className="min-w-0">
                                <h3
                                  dir={isRtl ? "rtl" : "ltr"}
                                  className="truncate text-[15px] font-semibold leading-tight text-ink"
                                >
                                  {nativeTitle}
                                </h3>
                                <p className="mt-0.5 truncate text-[12.5px] text-muted">
                                  {lang.name}
                                </p>
                              </div>
                            </div>

                            <span className="shrink-0 rounded-lg border border-line bg-surface-muted/70 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-muted">
                              {lang.code}
                            </span>
                          </div>

                          {/* Badges Row (Consistent vertical rhythm across cards) */}
                          <div className="mt-3 flex min-h-[24px] flex-wrap items-center gap-1.5">
                            {isDefault ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                <Star size={11} className="fill-current" />
                                Default
                              </span>
                            ) : isEnabled ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                                <CheckCircle2 size={11} />
                                Storefront Active
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-lg border border-line bg-surface-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted">
                                Disabled on storefront
                              </span>
                            )}
                            {isRtl ? (
                              <span className="inline-flex items-center rounded-lg border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                                RTL
                              </span>
                            ) : null}
                            {customCount > 0 ? (
                              <span className="inline-flex items-center rounded-lg border border-line bg-surface-muted/50 px-2 py-0.5 text-[10.5px] font-medium text-muted tabular-nums">
                                {customCount} custom
                              </span>
                            ) : null}
                          </div>

                          {/* Progress / Status Bar Strip matching Reference */}
                          <div className="mt-4 space-y-1.5">
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="text-muted">Storefront availability</span>
                              <span className="font-semibold text-ink">
                                {isDefault ? "Default · Live" : isEnabled ? "Live in switcher" : "Off"}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  isDefault
                                    ? "w-full bg-emerald-500"
                                    : isEnabled
                                      ? "w-full bg-accent"
                                      : "w-0 bg-line"
                                }`}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Action Footer Row (1 Primary Button + Secondary Icon Controls) */}
                        <div className="mt-4 flex items-center gap-2 pt-1">
                          {isDefault ? (
                            <div className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/75 px-3 text-[13px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                              <CheckCircle2 size={15} />
                              <span>Default Language</span>
                            </div>
                          ) : isEnabled ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleSelectDefaultLanguage(lang.code)}
                                className="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent-btn px-3 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95"
                              >
                                <Star size={14} />
                                <span>Set as Default</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleEnabledLanguage(lang.code)}
                                title={`Hide ${lang.name} from storefront`}
                                aria-label={`Hide ${lang.name} from storefront`}
                                className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:hover:border-rose-900/60 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                              >
                                <EyeOff size={15} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleEnabledLanguage(lang.code)}
                                className="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink transition hover:border-accent/50 hover:bg-accent-soft/50 hover:text-accent"
                              >
                                <Plus size={14} />
                                <span>Enable on Storefront</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSelectDefaultLanguage(lang.code)}
                                title={`Make ${lang.name} default storefront language`}
                                aria-label={`Make ${lang.name} default storefront language`}
                                className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-accent/40 hover:bg-accent-soft/50 hover:text-accent"
                              >
                                <Star size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* ============================================================== */
            /* TAB 2 — CURRENCIES (Matching 3-Column Reference Card Grid)     */
            /* ============================================================== */
            <div className="space-y-5">
              {/* Info Strip */}
              <div className="flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 text-[12.5px] text-muted shadow-2xs">
                <Info size={15} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
                <p>
                  Only currencies enabled by your platform administrator appear here. Your selected currency formats prices across{" "}
                  <strong className="font-semibold text-ink">Store Console</strong>,{" "}
                  <strong className="font-semibold text-ink">POS receipts</strong>, and your{" "}
                  <strong className="font-semibold text-ink">Online Storefront</strong>.
                </p>
              </div>

              {displayedCurrencies.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-surface px-6 py-14 text-center">
                  <div className="mx-auto grid size-11 place-items-center rounded-2xl bg-surface-muted text-muted">
                    <Coins size={20} />
                  </div>
                  <p className="mt-3 text-[14px] font-semibold text-ink">No matching currencies</p>
                  <p className="mt-1 text-[12.5px] text-muted">
                    Try clearing your search filter above.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {displayedCurrencies.map((currency) => {
                    const isSelected = currency.code === form.currency_code;
                    const sampleFormatted = formatMajorCurrency(12345.68, currency);
                    return (
                      <article
                        key={currency.code}
                        className={`flex flex-col justify-between rounded-2xl border bg-surface p-5 shadow-2xs transition ${
                          isSelected
                            ? "border-accent/55 ring-1 ring-accent/15"
                            : "border-line hover:border-accent/40"
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3.5">
                              <span
                                className={`grid size-11 shrink-0 place-items-center rounded-full border text-[17px] font-bold shadow-2xs transition ${
                                  isSelected
                                    ? "border-accent bg-accent text-accent-ink"
                                    : "border-line bg-surface-muted/70 text-ink"
                                }`}
                              >
                                {currency.symbol || currency.code}
                              </span>
                              <div className="min-w-0">
                                <h3 className="truncate text-[15px] font-semibold leading-tight text-ink">
                                  {currency.name}
                                </h3>
                                <p className="mt-0.5 truncate text-[12.5px] text-muted">
                                  {currency.position === "right" ? "Right symbol" : "Left symbol"} ·{" "}
                                  {currency.decimals} decimal{currency.decimals === 1 ? "" : "s"}
                                </p>
                              </div>
                            </div>

                            <span className="shrink-0 rounded-lg border border-line bg-surface-muted/70 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-muted">
                              {currency.code}
                            </span>
                          </div>

                          {/* Badges Row */}
                          <div className="mt-3 flex min-h-[24px] flex-wrap items-center gap-1.5">
                            {isSelected ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                <Star size={11} className="fill-current" />
                                Active Store Currency
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-lg border border-line bg-surface-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted">
                                Available
                              </span>
                            )}
                            {currency.is_default ? (
                              <span className="inline-flex items-center rounded-lg border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                                Platform Default
                              </span>
                            ) : null}
                          </div>

                          {/* Formatted Preview Strip */}
                          <div className="mt-4 space-y-1.5">
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="text-muted">Looks like</span>
                              <span className="font-mono text-[13.5px] font-semibold text-ink tabular-nums">
                                {sampleFormatted}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  isSelected ? "w-full bg-emerald-500" : "w-0 bg-line"
                                }`}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Action Button */}
                        <div className="mt-4 pt-1">
                          {isSelected ? (
                            <div className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/75 px-3 text-[13px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                              <CheckCircle2 size={15} />
                              <span>Active Currency</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setForm((prev) => ({ ...prev, currency_code: currency.code }))
                              }
                              className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent-btn px-3 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95"
                            >
                              <Check size={14} />
                              <span>Use {currency.code} ({currency.symbol})</span>
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Sticky Bottom Save Action Bar (100% Light & Dark Mode Safe) */}
          <div className="sticky bottom-4 z-20 mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface/95 px-5 py-3.5 shadow-lg backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
                <Languages size={16} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13.5px] font-semibold text-ink">
                    Languages &amp; Currency{storeName ? ` · ${storeName}` : ""}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 tabular-nums">
                    {formatMajorCurrency(1499, selectedCurrency)}
                  </span>
                </div>
                <div
                  className={`mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] ${
                    isDirty
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  <CheckCircle2 size={13} className="shrink-0" />
                  <span>
                    {saving
                      ? "Saving localization preferences..."
                      : isDirty
                        ? "You have unsaved changes"
                        : "Saves changes across your store workspace"}
                  </span>
                  <span className="text-ink-3">
                    · {countryCodeToFlagEmoji(selectedDefaultLang.flag)}{" "}
                    {selectedDefaultLang.native_name || selectedDefaultLang.name}
                    {switcherEffectivelyVisible
                      ? ` (${enabledLanguageObjects.length} active)`
                      : ""}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              {isDirty ? (
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={saving}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink-2 transition hover:bg-bg hover:text-ink disabled:opacity-50"
                >
                  <RotateCcw size={14} />
                  <span>Discard</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !storeId || !isDirty}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-white shadow-xs transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                <span>{saving ? "Saving..." : "Save Settings"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
