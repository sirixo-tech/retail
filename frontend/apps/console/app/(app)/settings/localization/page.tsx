"use client";

import {
  Button,
  PageHeader,
  StickySettingsSaveBar,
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
  ChevronRight,
  Coins,
  Languages,
  RefreshCw,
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
  const rtlCount = activeLanguages.filter((l) => l.direction === "rtl").length;
  const avgDecimals =
    activeCurrencies.length > 0
      ? Math.round(
          (activeCurrencies.reduce(
            (sum, c) => sum + (Number.isFinite(c.decimals) ? Number(c.decimals) : 2),
            0,
          ) /
            activeCurrencies.length) *
            10,
        ) / 10
      : 2;

  return (
    <div className="min-w-0 max-w-full space-y-5 pb-16">
      {/* PageHeader matching Super Admin Languages & Currencies */}
      <PageHeader
        icon={activeTab === "languages" ? <Languages size={20} /> : <Coins size={20} />}
        title="Languages & Currency"
        description={
          activeTab === "languages"
            ? "Locales available in your Store Console, POS receipts, tax invoices, and Online Storefront."
            : "How money is labeled and formatted across your Store Console, POS receipts, and Online Storefront."
        }
        chips={
          !loading && !loadError
            ? activeTab === "languages"
              ? [
                  {
                    label: `${activeLanguages.length} ${activeLanguages.length === 1 ? "language" : "languages"}`,
                    tone: "neutral",
                  },
                  {
                    label: `Default ${selectedDefaultLang.code.toUpperCase()}`,
                    tone: "ok",
                  },
                  {
                    label: `${rtlCount} RTL`,
                    tone: "warn",
                  },
                ]
              : [
                  {
                    label: `${activeCurrencies.length} ${activeCurrencies.length === 1 ? "currency" : "currencies"}`,
                    tone: "neutral",
                  },
                  {
                    label: `Active ${selectedCurrency.code}`,
                    tone: "ok",
                  },
                  {
                    label: `Avg ${avgDecimals} decimals`,
                    tone: "info",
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
        <div className="overflow-hidden rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          <div className="space-y-3 animate-pulse">
            <div className="h-9 w-72 rounded-xl bg-surface-muted" />
            <div className="h-14 rounded-xl bg-surface-muted/70" />
            <div className="h-14 rounded-xl bg-surface-muted/70" />
            <div className="h-14 rounded-xl bg-surface-muted/70" />
          </div>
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
          {/* Super Admin-Style Cross-Link Strip Card */}
          {activeTab === "languages" ? (
            <button
              type="button"
              onClick={() => {
                setActiveTab("currencies");
                setSearchQuery("");
              }}
              className="group flex w-full cursor-pointer items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-4 py-3.5 text-left shadow-2xs transition hover:border-emerald-300 hover:bg-surface-muted/40 dark:hover:border-emerald-800"
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-emerald-200/80 bg-emerald-50 text-emerald-600 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <Coins size={18} strokeWidth={1.9} />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-ink">Currencies</div>
                  <p className="truncate text-[12.5px] text-muted">
                    Money labels and number formats for your store, POS, and storefront.
                  </p>
                </div>
              </div>
              <ChevronRight
                size={16}
                className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-600 dark:group-hover:text-emerald-300"
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setActiveTab("languages");
                setSearchQuery("");
              }}
              className="group flex w-full cursor-pointer items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-4 py-3.5 text-left shadow-2xs transition hover:border-sky-300 hover:bg-surface-muted/40 dark:hover:border-sky-800"
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-sky-200/80 bg-sky-50 text-sky-600 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300">
                  <Languages size={18} strokeWidth={1.9} />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-ink">Languages</div>
                  <p className="truncate text-[12.5px] text-muted">
                    Locales for your Store Console, POS receipts, and online storefront.
                  </p>
                </div>
              </div>
              <ChevronRight
                size={16}
                className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-sky-600 dark:group-hover:text-sky-300"
              />
            </button>
          )}

          {/* Segmented Top Tabs (Exact Super Admin Style) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Localization views"
              className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-2xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "languages"}
                onClick={() => {
                  setActiveTab("languages");
                  setSearchQuery("");
                }}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition ${
                  activeTab === "languages"
                    ? "bg-accent-soft text-accent-strong shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                <span>Languages</span>
                <span
                  className={`num rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                    activeTab === "languages"
                      ? "bg-surface text-accent-strong"
                      : "bg-bg text-muted"
                  }`}
                >
                  {enabledLanguageObjects.length}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "currencies"}
                onClick={() => {
                  setActiveTab("currencies");
                  setSearchQuery("");
                }}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition ${
                  activeTab === "currencies"
                    ? "bg-accent-soft text-accent-strong shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                <span>Currencies</span>
                <span
                  className={`num rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                    activeTab === "currencies"
                      ? "bg-surface text-accent-strong"
                      : "bg-bg text-muted"
                  }`}
                >
                  {activeCurrencies.length}
                </span>
              </button>
            </div>
          </div>

          {/* ============================================================== */}
          {/* TAB 1 — LANGUAGES (Exact Super Admin Table Card Layout)        */}
          {/* ============================================================== */}
          {activeTab === "languages" ? (
            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              {/* Top Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5">
                <div className="relative min-w-[220px] flex-1 max-w-sm">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    type="text"
                    data-ignore-dirty="true"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name, code, or native name..."
                    className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-8 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted hover:text-ink"
                    >
                      <X size={13} />
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
                    {(
                      [
                        { id: "all" as const, label: "All", count: activeLanguages.length },
                        { id: "enabled" as const, label: "Enabled", count: enabledLanguageObjects.length },
                        { id: "available" as const, label: "Available", count: availableOnlyCount },
                      ] as const
                    ).map((pill) => (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => setLangFilter(pill.id)}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium transition ${
                          langFilter === pill.id
                            ? "bg-surface text-ink shadow-2xs"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        <span>{pill.label}</span>
                        <span className="num rounded-md bg-bg px-1.5 py-0.5 text-[10.5px] font-semibold text-muted tabular-nums">
                          {pill.count}
                        </span>
                      </button>
                    ))}
                  </div>

                  {activeLanguages.length > 1 ? (
                    <div className="flex items-center gap-2 text-[12px]">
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

                  {/* Compact Storefront Header Switcher Toggle */}
                  <div className="flex items-center gap-2.5 rounded-xl border border-line bg-bg/60 px-3 py-1.5">
                    <span className="text-[12px] font-medium text-ink">
                      Storefront header switcher
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        switcherEffectivelyVisible
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : form.show_language_switcher
                            ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                            : "border-line bg-surface-muted text-muted"
                      }`}
                    >
                      {switcherEffectivelyVisible
                        ? "Visible"
                        : form.show_language_switcher
                          ? "Needs 2+ enabled"
                          : "Hidden"}
                    </span>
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
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                        form.show_language_switcher ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform ${
                          form.show_language_switcher ? "translate-x-4.5" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>

              {/* Languages Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/50 text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted">
                      <th className="px-5 py-3">Language</th>
                      <th className="px-5 py-3">Direction</th>
                      <th className="px-5 py-3">Flag</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {displayedLanguages.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-5 py-12 text-center">
                          <div className="mx-auto flex max-w-xs flex-col items-center gap-2">
                            <div className="grid size-10 place-items-center rounded-xl bg-surface-muted text-muted">
                              <Languages size={18} />
                            </div>
                            <p className="text-[13.5px] font-semibold text-ink">No matching languages</p>
                            <p className="text-[12px] text-muted">
                              Adjust your search or filter. Only languages installed by your platform admin appear here.
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      displayedLanguages.map((lang) => {
                        const isDefault = lang.code === form.default_language;
                        const isEnabled = isDefault || form.enabled_languages.includes(lang.code);
                        const isRtl = lang.direction === "rtl";
                        const customCount =
                          lang.translations && typeof lang.translations === "object"
                            ? Object.keys(lang.translations).length
                            : 0;

                        return (
                          <tr
                            key={lang.code}
                            className={`transition hover:bg-surface-muted/40 ${!isEnabled ? "opacity-65" : ""}`}
                          >
                            <td className="px-5 py-3.5">
                              <div className="flex items-center gap-3.5">
                                <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted text-[20px] leading-none">
                                  {countryCodeToFlagEmoji(lang.flag)}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[13.5px] font-semibold text-ink">
                                      {lang.name}
                                    </span>
                                    {lang.native_name && lang.native_name !== lang.name ? (
                                      <span dir={isRtl ? "rtl" : "ltr"} className="text-[12.5px] text-muted">
                                        {lang.native_name}
                                      </span>
                                    ) : null}
                                    {isDefault ? (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                        <Star size={10} className="fill-current" />
                                        Default
                                      </span>
                                    ) : null}
                                    {customCount > 0 ? (
                                      <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                                        {customCount} {customCount === 1 ? "override" : "overrides"}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="mt-0.5 font-mono text-[11.5px] font-medium uppercase tracking-wide text-muted">
                                    {lang.code.toUpperCase()}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="px-5 py-3.5">
                              <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                                  isRtl
                                    ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                                    : "border-line bg-surface-muted text-muted"
                                }`}
                              >
                                {isRtl ? "RTL" : "LTR"}
                              </span>
                            </td>

                            <td className="px-5 py-3.5">
                              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 font-mono text-[11.5px] font-semibold uppercase text-ink">
                                <span>{countryCodeToFlagEmoji(lang.flag)}</span>
                                <span>{(lang.flag || lang.code || "US").toUpperCase()}</span>
                              </span>
                            </td>

                            <td className="px-5 py-3.5">
                              <div className="inline-flex items-center gap-2.5">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={isEnabled}
                                  disabled={isDefault}
                                  onClick={() => handleToggleEnabledLanguage(lang.code)}
                                  title={
                                    isDefault
                                      ? "Default language must remain active"
                                      : isEnabled
                                        ? `Disable ${lang.name}`
                                        : `Enable ${lang.name}`
                                  }
                                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                                    isEnabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                                  }`}
                                >
                                  <span
                                    className={`inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform ${
                                      isEnabled ? "translate-x-4.5" : "translate-x-0.5"
                                    }`}
                                  />
                                </button>
                                <span
                                  className={`text-[12.5px] font-medium ${
                                    isEnabled ? "text-ink" : "text-muted"
                                  }`}
                                >
                                  {isEnabled ? "Active" : "Disabled"}
                                </span>
                              </div>
                            </td>

                            <td className="px-5 py-3.5 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {isDefault ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                    <Star size={11} className="fill-current" />
                                    Default
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleSelectDefaultLanguage(lang.code)}
                                    title={`Set ${lang.name} as default language`}
                                    aria-label={`Set ${lang.name} as default language`}
                                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300"
                                  >
                                    <Star size={13.5} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* ============================================================== */
            /* TAB 2 — CURRENCIES (Exact Super Admin Table Card Layout)       */
            /* ============================================================== */
            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              {/* Top Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5">
                <div className="relative min-w-[220px] flex-1 max-w-sm">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    type="text"
                    data-ignore-dirty="true"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name, code, or symbol..."
                    className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-8 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted hover:text-ink"
                    >
                      <X size={13} />
                    </button>
                  ) : null}
                </div>

                <span className="text-[12px] text-muted">
                  Currencies are curated by your platform admin.
                </span>
              </div>

              {/* Currencies Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/50 text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted">
                      <th className="px-5 py-3">Currency</th>
                      <th className="px-5 py-3">Looks like</th>
                      <th className="px-5 py-3">Format</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {displayedCurrencies.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-5 py-12 text-center">
                          <div className="mx-auto flex max-w-xs flex-col items-center gap-2">
                            <div className="grid size-10 place-items-center rounded-xl bg-surface-muted text-muted">
                              <Coins size={18} />
                            </div>
                            <p className="text-[13.5px] font-semibold text-ink">No matching currencies</p>
                            <p className="text-[12px] text-muted">
                              Try another name, ISO code, or symbol.
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      displayedCurrencies.map((currency) => {
                        const isSelected = currency.code === form.currency_code;
                        const sampleFormatted = formatMajorCurrency(12345.68, currency);
                        const dec = Number.isFinite(currency.decimals) ? Number(currency.decimals) : 2;
                        const posLabel = currency.position === "right" ? "Right" : "Left";

                        return (
                          <tr
                            key={currency.code}
                            className="transition hover:bg-surface-muted/40"
                          >
                            <td className="px-5 py-3.5">
                              <div className="flex items-center gap-3.5">
                                <div
                                  className={`grid size-10 shrink-0 place-items-center rounded-xl border text-[15px] font-semibold ${
                                    isSelected
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                                      : "border-line bg-surface-muted text-ink"
                                  }`}
                                >
                                  {currency.symbol || currency.code}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[13.5px] font-semibold text-ink">
                                      {currency.name}
                                    </span>
                                    {isSelected ? (
                                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                        <Star size={10} className="fill-current" />
                                        Active
                                      </span>
                                    ) : null}
                                    {currency.is_default ? (
                                      <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                                        Platform Default
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="mt-0.5 font-mono text-[11.5px] font-medium uppercase tracking-wide text-muted">
                                    {currency.code}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="px-5 py-3.5">
                              <span className="num inline-flex items-center rounded-lg border border-line bg-bg px-2.5 py-1 text-[13.5px] font-semibold text-ink tabular-nums">
                                {sampleFormatted}
                              </span>
                            </td>

                            <td className="px-5 py-3.5">
                              <div className="text-[13px] font-medium text-ink">
                                {posLabel} · {dec} {dec === 1 ? "decimal" : "decimals"}
                              </div>
                              <div className="mt-0.5 font-mono text-[11.5px] text-muted">
                                {currency.locale || (currency.code === "INR" ? "en-IN" : "en-US")}
                              </div>
                            </td>

                            <td className="px-5 py-3.5 text-right">
                              {isSelected ? (
                                <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-[12px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                  <Check size={12.5} />
                                  Active
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setForm((prev) => ({ ...prev, currency_code: currency.code }))
                                  }
                                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-semibold text-ink transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300"
                                >
                                  Use {currency.code}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <StickySettingsSaveBar
            title={`Languages & Currency${storeName ? ` · ${storeName}` : ""}`}
            icon={<Languages size={16} />}
            badge={
              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 tabular-nums">
                {formatMajorCurrency(1499, selectedCurrency)}
              </span>
            }
            saving={saving}
            isDirty={isDirty}
            savingLabel="Saving localization preferences..."
            cleanLabel={`Synced · ${countryCodeToFlagEmoji(selectedDefaultLang.flag)} ${selectedDefaultLang.native_name || selectedDefaultLang.name}${switcherEffectivelyVisible ? ` (${enabledLanguageObjects.length} active)` : ""}`}
            saveLabel="Save Settings"
            disabled={!storeId || !isDirty}
            onSave={() => void handleSave()}
            onDiscard={handleReset}
          />
        </div>
      )}
    </div>
  );
}
