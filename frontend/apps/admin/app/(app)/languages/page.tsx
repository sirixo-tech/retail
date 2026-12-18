"use client";

import {
  BUILTIN_NAV_TRANSLATIONS,
  ErrorStateBanner,
  HeaderKpiChips,
  UI_LANGUAGES,
  countryCodeToFlagEmoji,
  notify,
  notifyLocalizationChanged,
  type PlatformLanguageConfig,
} from "@selfx/ui";
import {
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronRight,
  Coins,
  Globe,
  Languages,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, extractApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

interface PlatformLanguageRow extends PlatformLanguageConfig {
  id: string;
  sort_order?: number;
  created_at?: string | null;
  updated_at?: string | null;
}

interface CatalogLanguageItem {
  code: string;
  name: string;
  native_name: string;
  flag: string;
  direction: "ltr" | "rtl";
}

interface LanguagesStats {
  total?: number;
  active?: number;
  default_code?: string;
  rtl_count?: number;
}

type RawCatalogItem = {
  code?: string;
  name?: string;
  label?: string;
  native_name?: string;
  nativeLabel?: string;
  flag?: string;
  direction?: string;
  rtl?: boolean;
};

type LanguagesApiResponse = {
  data?:
    | PlatformLanguageRow[]
    | {
        languages?: PlatformLanguageRow[];
        available_catalog?: RawCatalogItem[];
        stats?: LanguagesStats;
      };
  languages?: PlatformLanguageRow[];
  available_catalog?: RawCatalogItem[];
  stats?: LanguagesStats;
};

type TranslationKeyGroup = "Super Admin" | "Billing & Catalog" | "Store Console" | "Sections & UI";

interface TranslationKeyEntry {
  key: string;
  group: TranslationKeyGroup;
}

const TRANSLATION_KEYS: TranslationKeyEntry[] = [
  // Super Admin
  { key: "Dashboard", group: "Super Admin" },
  { key: "Accounts", group: "Super Admin" },
  { key: "Stores", group: "Super Admin" },
  { key: "Organizations", group: "Super Admin" },
  { key: "Staff", group: "Super Admin" },
  { key: "Roles", group: "Super Admin" },
  { key: "Orders", group: "Super Admin" },
  { key: "Monitoring", group: "Super Admin" },
  { key: "Logs & system health", group: "Super Admin" },
  { key: "Impersonation logs", group: "Super Admin" },
  { key: "Database backups & DR", group: "Super Admin" },
  { key: "Queue & workers", group: "Super Admin" },
  { key: "Support Tickets", group: "Super Admin" },
  { key: "How it works", group: "Super Admin" },
  { key: "Settings", group: "Super Admin" },
  { key: "General settings", group: "Super Admin" },
  { key: "Business Modules", group: "Super Admin" },
  { key: "Landing page CMS", group: "Super Admin" },
  { key: "AI Settings", group: "Super Admin" },
  { key: "Push notifications", group: "Super Admin" },
  { key: "Google login", group: "Super Admin" },
  { key: "Legal entity", group: "Super Admin" },
  { key: "Mail settings", group: "Super Admin" },
  { key: "SMS settings", group: "Super Admin" },
  { key: "WhatsApp settings", group: "Super Admin" },
  { key: "System", group: "Super Admin" },
  { key: "Apps & updates", group: "Super Admin" },
  { key: "License & White-Label", group: "Super Admin" },
  { key: "API documentation", group: "Super Admin" },
  { key: "Currencies", group: "Super Admin" },
  { key: "Languages", group: "Super Admin" },
  { key: "Languages & Currency", group: "Super Admin" },

  // Billing & Catalog
  { key: "Billing", group: "Billing & Catalog" },
  { key: "Plans", group: "Billing & Catalog" },
  { key: "Subscriptions", group: "Billing & Catalog" },
  { key: "Payment links", group: "Billing & Catalog" },
  { key: "Payments overview", group: "Billing & Catalog" },
  { key: "Transactions", group: "Billing & Catalog" },
  { key: "Pending payments", group: "Billing & Catalog" },
  { key: "Invoices", group: "Billing & Catalog" },
  { key: "Payment gateways", group: "Billing & Catalog" },
  { key: "Catalog", group: "Billing & Catalog" },
  { key: "Products", group: "Billing & Catalog" },
  { key: "All Products", group: "Billing & Catalog" },
  { key: "Add Product", group: "Billing & Catalog" },
  { key: "SelfX Hardware", group: "Billing & Catalog" },

  // Store Console
  { key: "Online Store", group: "Store Console" },
  { key: "Inventory", group: "Store Console" },
  { key: "Customers", group: "Store Console" },
  { key: "Suppliers", group: "Store Console" },
  { key: "Marketing", group: "Store Console" },
  { key: "Team", group: "Store Console" },
  { key: "POS & Devices", group: "Store Console" },
  { key: "Warehouse", group: "Store Console" },
  { key: "Printers", group: "Store Console" },
  { key: "Reports", group: "Store Console" },
  { key: "Profile", group: "Store Console" },

  // Sections & UI
  { key: "Main", group: "Sections & UI" },
  { key: "Platform", group: "Sections & UI" },
  { key: "Operations", group: "Sections & UI" },
  { key: "Setup", group: "Sections & UI" },
  { key: "Localization", group: "Sections & UI" },
  { key: "Sidebar Layout", group: "Sections & UI" },
  { key: "Primary Color", group: "Sections & UI" },
  { key: "Dark Mode", group: "Sections & UI" },
  { key: "Enable RTL", group: "Sections & UI" },
  { key: "Language", group: "Sections & UI" },
  { key: "Default", group: "Sections & UI" },
  { key: "Large", group: "Sections & UI" },
  { key: "Flat", group: "Sections & UI" },
  { key: "Dark", group: "Sections & UI" },
  { key: "Reset", group: "Sections & UI" },
  { key: "Log out", group: "Sections & UI" },
];

const FALLBACK_COUNTRY_BY_CODE: Record<string, string> = {
  en: "US",
  hi: "IN",
  te: "IN",
  kn: "IN",
  ta: "IN",
  ml: "IN",
  mr: "IN",
  bn: "IN",
  gu: "IN",
  fr: "FR",
  ar: "SA",
  tr: "TR",
  es: "ES",
  de: "DE",
  pt: "PT",
};

function normalizeCatalogItem(raw: RawCatalogItem): CatalogLanguageItem | null {
  const code = (raw.code ?? "").trim().toLowerCase();
  if (!code) return null;
  const name = (raw.name ?? raw.label ?? code.toUpperCase()).trim();
  const nativeName = (raw.native_name ?? raw.nativeLabel ?? name).trim();
  const direction: "ltr" | "rtl" =
    raw.direction === "rtl" || raw.rtl === true ? "rtl" : "ltr";
  const flag = (raw.flag ?? FALLBACK_COUNTRY_BY_CODE[code] ?? "US").trim();
  return {
    code,
    name,
    native_name: nativeName,
    flag,
    direction,
  };
}

function getBuiltinFallback(langCode: string, key: string): string | null {
  const lower = (langCode || "en").toLowerCase();
  if (lower === "en") return null;
  const base = lower.split("-")[0];
  return (
    BUILTIN_NAV_TRANSLATIONS[lower]?.[key] ??
    BUILTIN_NAV_TRANSLATIONS[base]?.[key] ??
    null
  );
}

function normalizeTranslationMap(raw?: Record<string, string> | null): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string" && v.trim() !== "") {
      next[k] = v;
    }
  }
  return next;
}

export default function LanguagesPage() {
  const [languages, setLanguages] = useState<PlatformLanguageRow[]>([]);
  const [availableCatalog, setAvailableCatalog] = useState<CatalogLanguageItem[]>([]);
  const [stats, setStats] = useState<LanguagesStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [activeTab, setActiveTab] = useState<"installed" | "available">("installed");
  const [search, setSearch] = useState("");
  const [dirFilter, setDirFilter] = useState<"all" | "ltr" | "rtl">("all");
  const [availableSearch, setAvailableSearch] = useState("");
  const [availableDirFilter, setAvailableDirFilter] = useState<"all" | "ltr" | "rtl">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [installingCode, setInstallingCode] = useState<string | null>(null);

  // Add / Edit Custom Language modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PlatformLanguageRow | null>(null);
  const [name, setName] = useState("");
  const [nativeName, setNativeName] = useState("");
  const [code, setCode] = useState("");
  const [flag, setFlag] = useState("IN");
  const [direction, setDirection] = useState<"ltr" | "rtl">("ltr");
  const [isActive, setIsActive] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  const [saving, setSaving] = useState(false);

  // Edit Translations modal state
  const [translatingLang, setTranslatingLang] = useState<PlatformLanguageRow | null>(null);
  const [draftTranslations, setDraftTranslations] = useState<Record<string, string>>({});
  const [translationSearch, setTranslationSearch] = useState("");
  const [translationGroup, setTranslationGroup] = useState<"All" | TranslationKeyGroup | "Customized">("All");
  const [savingTranslations, setSavingTranslations] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<PlatformLanguageRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<LanguagesApiResponse>("/api/v1/platform/languages");
      const payload = res?.data ?? res;
      const installedList: PlatformLanguageRow[] = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.languages)
          ? payload.languages
          : [];
      setLanguages(installedList);

      const installedCodes = new Set(installedList.map((l) => l.code.toLowerCase()));
      const rawCatalog = !Array.isArray(payload) ? payload?.available_catalog : undefined;

      if (Array.isArray(rawCatalog)) {
        const normalized = rawCatalog
          .map(normalizeCatalogItem)
          .filter((item): item is CatalogLanguageItem => item !== null && !installedCodes.has(item.code));
        setAvailableCatalog(normalized);
      } else {
        const fallbackCatalog = UI_LANGUAGES
          .filter((u) => !installedCodes.has(u.code.toLowerCase()))
          .map((u) => ({
            code: u.code.toLowerCase(),
            name: u.label,
            native_name: u.nativeLabel,
            flag: FALLBACK_COUNTRY_BY_CODE[u.code.toLowerCase()] ?? "US",
            direction: (u.rtl ? "rtl" : "ltr") as "ltr" | "rtl",
          }));
        setAvailableCatalog(fallbackCatalog);
      }

      setStats(!Array.isArray(payload) ? (payload?.stats ?? null) : null);
    } catch (e: unknown) {
      setLoadError(extractApiError(e, "Failed to load platform languages."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (deleteTarget && !deleting) setDeleteTarget(null);
      else if (translatingLang && !savingTranslations) setTranslatingLang(null);
      else if (modalOpen && !saving) setModalOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, deleting, translatingLang, savingTranslations, modalOpen, saving]);

  const totalCount = stats?.total ?? languages.length;
  const defaultCode = (
    stats?.default_code ??
    languages.find((l) => l.is_default)?.code ??
    languages[0]?.code ??
    "en"
  ).toUpperCase();
  const rtlCount = useMemo(
    () => stats?.rtl_count ?? languages.filter((l) => l.direction === "rtl").length,
    [stats, languages],
  );
  const ltrCount = useMemo(
    () => languages.filter((l) => l.direction !== "rtl").length,
    [languages],
  );

  const filteredInstalled = useMemo(() => {
    const q = search.trim().toLowerCase();
    return languages.filter((row) => {
      if (dirFilter === "ltr" && row.direction === "rtl") return false;
      if (dirFilter === "rtl" && row.direction !== "rtl") return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.native_name.toLowerCase().includes(q) ||
        row.code.toLowerCase().includes(q) ||
        (row.flag ?? "").toLowerCase().includes(q)
      );
    });
  }, [languages, search, dirFilter]);

  const filteredAvailable = useMemo(() => {
    const q = availableSearch.trim().toLowerCase();
    return availableCatalog.filter((item) => {
      if (availableDirFilter === "ltr" && item.direction === "rtl") return false;
      if (availableDirFilter === "rtl" && item.direction !== "rtl") return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.native_name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.flag.toLowerCase().includes(q)
      );
    });
  }, [availableCatalog, availableSearch, availableDirFilter]);

  function openCreate() {
    setEditing(null);
    setName("");
    setNativeName("");
    setCode("");
    setFlag("IN");
    setDirection("ltr");
    setIsActive(true);
    setIsDefault(false);
    setModalOpen(true);
  }

  function openEdit(row: PlatformLanguageRow) {
    setEditing(row);
    setName(row.name);
    setNativeName(row.native_name);
    setCode(row.code);
    setFlag((row.flag || "US").toUpperCase());
    setDirection(row.direction === "rtl" ? "rtl" : "ltr");
    setIsActive(row.is_active !== false);
    setIsDefault(Boolean(row.is_default));
    setModalOpen(true);
  }

  function openTranslationsModal(row: PlatformLanguageRow) {
    setTranslatingLang(row);
    setDraftTranslations(normalizeTranslationMap(row.translations));
    setTranslationSearch("");
    setTranslationGroup("All");
  }

  async function handleSaveLanguage(e: FormEvent) {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanNative = nativeName.trim() || cleanName;
    const rawParts = code.trim().split("-").filter(Boolean);
    const cleanCode =
      rawParts.length >= 2
        ? `${rawParts[0].toLowerCase()}-${rawParts[1].toUpperCase()}`
        : (rawParts[0] ?? "").toLowerCase();
    const cleanFlag = flag.trim().toUpperCase() || "US";

    if (!cleanName || !cleanCode) {
      notify.error("Language name and locale code are required.");
      return;
    }

    setSaving(true);
    try {
      const existingTranslations = editing ? normalizeTranslationMap(editing.translations) : {};
      const payload = {
        name: cleanName,
        native_name: cleanNative,
        code: cleanCode,
        flag: cleanFlag,
        direction,
        is_active: isDefault ? true : isActive,
        is_default: isDefault,
      };

      if (editing) {
        await api(`/api/v1/platform/languages/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify({
            ...payload,
            translations: Object.keys(existingTranslations).length > 0 ? existingTranslations : null,
          }),
        });
        notify.success(`Updated ${cleanName}.`);
      } else {
        await api("/api/v1/platform/languages", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        notify.success(`Added ${cleanName} (${cleanCode.toUpperCase()}).`);
      }

      setModalOpen(false);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not save language.").message);
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(row: PlatformLanguageRow) {
    if (row.is_default) return;
    const nextActive = row.is_active === false;
    setBusyId(row.id);
    try {
      const existingTranslations = normalizeTranslationMap(row.translations);
      await api(`/api/v1/platform/languages/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({
          code: row.code,
          name: row.name,
          native_name: row.native_name,
          flag: row.flag,
          direction: row.direction,
          is_default: Boolean(row.is_default),
          is_active: nextActive,
          translations: Object.keys(existingTranslations).length > 0 ? existingTranslations : null,
        }),
      });
      notify.success(`${row.name} ${nextActive ? "enabled" : "disabled"}.`);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not update language status.").message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleSetDefault(row: PlatformLanguageRow) {
    if (row.is_default) return;
    setBusyId(row.id);
    try {
      const existingTranslations = normalizeTranslationMap(row.translations);
      await api(`/api/v1/platform/languages/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({
          code: row.code,
          name: row.name,
          native_name: row.native_name,
          flag: row.flag,
          direction: row.direction,
          is_default: true,
          is_active: true,
          translations: Object.keys(existingTranslations).length > 0 ? existingTranslations : null,
        }),
      });
      notify.success(`${row.name} is now the default platform language.`);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not set default language.").message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleInstallFromCatalog(item: CatalogLanguageItem) {
    setInstallingCode(item.code);
    try {
      await api("/api/v1/platform/languages", {
        method: "POST",
        body: JSON.stringify({
          code: item.code,
          name: item.name,
          native_name: item.native_name,
          flag: item.flag,
          direction: item.direction,
          is_active: true,
          is_default: false,
        }),
      });
      notify.success(`Installed ${item.name} (${item.native_name}). Now live in the language switcher.`);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, `Could not install ${item.name}.`).message);
    } finally {
      setInstallingCode(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/api/v1/platform/languages/${deleteTarget.id}`, {
        method: "DELETE",
      });
      notify.success(`Removed ${deleteTarget.name}.`);
      setDeleteTarget(null);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not delete language.").message);
    } finally {
      setDeleting(false);
    }
  }

  async function handleSaveTranslations(e: FormEvent) {
    e.preventDefault();
    if (!translatingLang) return;
    setSavingTranslations(true);
    try {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(draftTranslations)) {
        const trimmed = v.trim();
        if (trimmed !== "") {
          cleaned[k] = trimmed;
        }
      }

      await api(`/api/v1/platform/languages/${translatingLang.id}`, {
        method: "PUT",
        body: JSON.stringify({
          code: translatingLang.code,
          name: translatingLang.name,
          native_name: translatingLang.native_name,
          flag: translatingLang.flag,
          direction: translatingLang.direction,
          is_active: translatingLang.is_active !== false,
          is_default: Boolean(translatingLang.is_default),
          translations: Object.keys(cleaned).length > 0 ? cleaned : null,
        }),
      });
      notify.success(`Saved translations for ${translatingLang.name}. Sidebar labels updated.`);
      setTranslatingLang(null);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not save translations.").message);
    } finally {
      setSavingTranslations(false);
    }
  }

  // Merge standard translation keys with any extra custom keys stored on the language
  const allTranslationKeys = useMemo<TranslationKeyEntry[]>(() => {
    const known = new Set(TRANSLATION_KEYS.map((entry) => entry.key));
    const extras: TranslationKeyEntry[] = [];
    for (const k of Object.keys(draftTranslations)) {
      if (!known.has(k)) {
        extras.push({ key: k, group: "Sections & UI" });
      }
    }
    return [...TRANSLATION_KEYS, ...extras];
  }, [draftTranslations]);

  const overrideCount = useMemo(
    () => Object.values(draftTranslations).filter((v) => v.trim() !== "").length,
    [draftTranslations],
  );

  const filteredTranslationKeys = useMemo(() => {
    const q = translationSearch.trim().toLowerCase();
    const langCode = translatingLang?.code ?? "en";
    return allTranslationKeys.filter((entry) => {
      if (translationGroup === "Customized") {
        if (!(draftTranslations[entry.key] ?? "").trim()) return false;
      } else if (translationGroup !== "All" && entry.group !== translationGroup) {
        return false;
      }
      if (!q) return true;
      const builtin = getBuiltinFallback(langCode, entry.key) ?? "";
      const override = draftTranslations[entry.key] ?? "";
      return (
        entry.key.toLowerCase().includes(q) ||
        entry.group.toLowerCase().includes(q) ||
        builtin.toLowerCase().includes(q) ||
        override.toLowerCase().includes(q)
      );
    });
  }, [allTranslationKeys, translationGroup, translationSearch, translatingLang, draftTranslations]);

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        icon={Languages}
        iconClass="bg-sky-600 text-white"
        title="Languages"
        subtitle="Locales available in Super Admin, Store Console, POS, Kiosk, and Online Storefront."
        pills={
          <HeaderKpiChips
            className="mt-0"
            chips={[
              {
                value: totalCount,
                label: totalCount === 1 ? "language" : "languages",
                icon: <Globe size={12} />,
              },
              {
                label: `Default ${defaultCode}`,
                tone: "ok",
                icon: <Star size={12} />,
              },
              {
                value: rtlCount,
                label: "RTL",
                tone: "warn",
                icon: <ArrowLeftRight size={12} />,
              },
            ]}
          />
        }
        actions={
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
          >
            <Plus size={15} strokeWidth={2.2} />
            <span>Add language</span>
          </button>
        }
      />

      {/* Cross-Link Strip Card to Currencies */}
      <Link
        href="/currencies"
        className="group flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-2xs transition hover:border-emerald-300 hover:bg-surface-muted/40 dark:hover:border-emerald-800"
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-emerald-200/80 bg-emerald-50 text-emerald-600 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300">
            <Coins size={18} strokeWidth={1.9} />
          </div>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-ink">Currencies</div>
            <p className="truncate text-[12.5px] text-muted">
              Money labels and number formats for the platform.
            </p>
          </div>
        </div>
        <ChevronRight
          size={16}
          className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-600 dark:group-hover:text-emerald-300"
        />
      </Link>

      {loadError ? (
        <ErrorStateBanner
          title="Could not load languages"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {/* Segmented Top Tabs: Installed / Available */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Language views"
          className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-2xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "installed"}
            onClick={() => setActiveTab("installed")}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition ${
              activeTab === "installed"
                ? "bg-accent-soft text-accent-strong shadow-2xs"
                : "text-muted hover:text-ink"
            }`}
          >
            <span>Installed</span>
            <span
              className={`num rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                activeTab === "installed"
                  ? "bg-surface text-accent-strong"
                  : "bg-bg text-muted"
              }`}
            >
              {languages.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "available"}
            onClick={() => setActiveTab("available")}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition ${
              activeTab === "available"
                ? "bg-accent-soft text-accent-strong shadow-2xs"
                : "text-muted hover:text-ink"
            }`}
          >
            <span>Available</span>
            <span
              className={`num rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                activeTab === "available"
                  ? "bg-surface text-accent-strong"
                  : "bg-bg text-muted"
              }`}
            >
              {availableCatalog.length}
            </span>
          </button>
        </div>
      </div>

      {/* INSTALLED TAB */}
      {activeTab === "installed" ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, code, or native name..."
                className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-8 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted hover:text-ink"
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
              {(
                [
                  { id: "all", label: "All", count: languages.length },
                  { id: "ltr", label: "LTR", count: ltrCount },
                  { id: "rtl", label: "RTL", count: rtlCount },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setDirFilter(pill.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium transition ${
                    dirFilter === pill.id
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="num rounded-md bg-bg px-1.5 py-0.5 text-[10.5px] font-semibold text-muted">
                    {pill.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Installed Languages Table */}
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
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-12 text-center text-[13px] text-muted">
                      Loading installed languages...
                    </td>
                  </tr>
                ) : filteredInstalled.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-12 text-center">
                      <div className="mx-auto flex max-w-xs flex-col items-center gap-2">
                        <div className="grid size-10 place-items-center rounded-xl bg-surface-muted text-muted">
                          <Languages size={18} />
                        </div>
                        <p className="text-[13.5px] font-semibold text-ink">No matching languages</p>
                        <p className="text-[12px] text-muted">
                          Adjust your search or install additional locales from the Available tab.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredInstalled.map((row) => {
                    const isRowDefault = Boolean(row.is_default);
                    const isRowActive = row.is_active !== false;
                    const isRtl = row.direction === "rtl";
                    const isBusy = busyId === row.id;
                    const customCount = Object.keys(normalizeTranslationMap(row.translations)).length;

                    return (
                      <tr
                        key={row.id}
                        className={`transition hover:bg-surface-muted/40 ${!isRowActive ? "opacity-65" : ""}`}
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3.5">
                            <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted text-[20px] leading-none">
                              {countryCodeToFlagEmoji(row.flag)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[13.5px] font-semibold text-ink">{row.name}</span>
                                {row.native_name && row.native_name !== row.name ? (
                                  <span className="text-[12.5px] text-muted">{row.native_name}</span>
                                ) : null}
                                {isRowDefault ? (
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
                                {row.code.toUpperCase()}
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
                            <span>{countryCodeToFlagEmoji(row.flag)}</span>
                            <span>{(row.flag || "US").toUpperCase()}</span>
                          </span>
                        </td>

                        <td className="px-5 py-3.5">
                          <div className="inline-flex items-center gap-2.5">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isRowActive}
                              disabled={isRowDefault || isBusy}
                              onClick={() => void handleToggleActive(row)}
                              title={
                                isRowDefault
                                  ? "Default language must remain active"
                                  : isRowActive
                                    ? `Disable ${row.name}`
                                    : `Enable ${row.name}`
                              }
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                                isRowActive ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                              }`}
                            >
                              <span
                                className={`inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform ${
                                  isRowActive ? "translate-x-4.5" : "translate-x-0.5"
                                }`}
                              />
                            </button>
                            <span
                              className={`text-[12.5px] font-medium ${
                                isRowActive ? "text-ink" : "text-muted"
                              }`}
                            >
                              {isRowActive ? "Active" : "Disabled"}
                            </span>
                          </div>
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openTranslationsModal(row)}
                              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink transition hover:border-sky-300 hover:bg-sky-50/70 hover:text-sky-700 dark:hover:border-sky-800 dark:hover:bg-sky-950/40 dark:hover:text-sky-300"
                            >
                              <BookOpen size={13} />
                              <span>Edit translations</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => openEdit(row)}
                              title={`Edit ${row.name}`}
                              aria-label={`Edit ${row.name}`}
                              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/50 hover:text-ink"
                            >
                              <Pencil size={13.5} />
                            </button>

                            {!isRowDefault ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSetDefault(row)}
                                title={`Set ${row.name} as default language`}
                                aria-label={`Set ${row.name} as default language`}
                                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 disabled:cursor-not-allowed disabled:opacity-45 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300"
                              >
                                <Star size={13.5} />
                              </button>
                            ) : null}

                            <button
                              type="button"
                              disabled={isRowDefault || isBusy}
                              onClick={() => setDeleteTarget(row)}
                              title={
                                isRowDefault
                                  ? "Default language cannot be deleted. Set another default first."
                                  : `Delete ${row.name}`
                              }
                              aria-label={`Delete ${row.name}`}
                              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                            >
                              <Trash2 size={13.5} />
                            </button>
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
        /* AVAILABLE TAB */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-2xs">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={availableSearch}
                onChange={(e) => setAvailableSearch(e.target.value)}
                placeholder="Search available languages..."
                className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-8 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
              />
              {availableSearch ? (
                <button
                  type="button"
                  onClick={() => setAvailableSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted hover:text-ink"
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
              {(["all", "ltr", "rtl"] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setAvailableDirFilter(dir)}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 text-[12px] font-medium uppercase transition ${
                    availableDirFilter === dir
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {dir === "all" ? "All" : dir}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-line bg-surface p-12 text-center text-[13px] text-muted">
              Loading language catalog...
            </div>
          ) : filteredAvailable.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-12 text-center">
              <div className="mx-auto flex max-w-sm flex-col items-center gap-2.5">
                <div className="grid size-11 place-items-center rounded-2xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
                  <Check size={20} />
                </div>
                <p className="text-[14px] font-semibold text-ink">
                  {availableCatalog.length === 0
                    ? "All catalog languages are installed"
                    : "No matching languages in catalog"}
                </p>
                <p className="text-[12.5px] text-muted">
                  {availableCatalog.length === 0
                    ? "Need another regional locale? Add a custom language code and translations anytime."
                    : "Try a different search keyword or add a custom locale manually."}
                </p>
                <button
                  type="button"
                  onClick={openCreate}
                  className="mt-1 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink transition hover:bg-accent-hover"
                >
                  <Plus size={14} />
                  <span>Add custom language</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredAvailable.map((item) => {
                const isInstalling = installingCode === item.code;
                const isRtl = item.direction === "rtl";
                return (
                  <div
                    key={item.code}
                    className="flex flex-col justify-between gap-4 rounded-2xl border border-line bg-surface p-4 shadow-2xs transition hover:border-sky-300 dark:hover:border-sky-800"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted text-[20px] leading-none">
                          {countryCodeToFlagEmoji(item.flag)}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-semibold text-ink">
                            {item.native_name}
                          </div>
                          <div className="truncate text-[12px] text-muted">{item.name}</div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase ${
                          isRtl
                            ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                            : "border-line bg-surface-muted text-muted"
                        }`}
                      >
                        {isRtl ? "RTL" : "LTR"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-ink">
                          {item.code}
                        </span>
                        <span className="font-mono text-[11px] uppercase text-faint">
                          {item.flag}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isInstalling}
                        onClick={() => void handleInstallFromCatalog(item)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl bg-accent-btn px-3 text-[12px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <Plus size={13} strokeWidth={2.4} />
                        <span>{isInstalling ? "Installing..." : "Install"}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Custom Language Modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!saving) setModalOpen(false);
          }}
        >
          <form
            onSubmit={(e) => void handleSaveLanguage(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-600 text-white shadow-2xs">
                  <Languages size={18} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">
                    {editing ? `Edit ${editing.name}` : "Add language"}
                  </h2>
                  <p className="text-[12px] text-muted">
                    {editing
                      ? "Update display labels, flag code, text direction, or default status."
                      : "Register a custom locale for portals, POS terminals, and storefronts."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <label className="block text-[12.5px] font-medium text-ink">
                Language name *
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Hindi"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block text-[12.5px] font-medium text-ink">
                Native name *
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={nativeName}
                  onChange={(e) => setNativeName(e.target.value)}
                  placeholder="e.g. हिन्दी"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block text-[12.5px] font-medium text-ink">
                Locale code *
                <input
                  type="text"
                  required
                  maxLength={16}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z-]/g, ""))}
                  placeholder="hi, kn, fr, ar, pt-BR"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block text-[12.5px] font-medium text-ink">
                Flag country code *
                <div className="mt-1 flex items-center gap-2">
                  <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted text-[20px] leading-none">
                    {countryCodeToFlagEmoji(flag)}
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={16}
                    value={flag}
                    onChange={(e) => setFlag(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
                    placeholder="IN, US, SA, FR"
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[13px] uppercase text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                </div>
              </label>

              <div className="sm:col-span-2">
                <div className="mb-1 text-[12.5px] font-medium text-ink">Text direction</div>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1">
                  {(
                    [
                      { id: "ltr", label: "LTR — Left to right" },
                      { id: "rtl", label: "RTL — Right to left" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDirection(opt.id)}
                      className={`h-8 cursor-pointer rounded-lg text-[12.5px] font-semibold transition ${
                        direction === opt.id
                          ? "bg-surface text-ink shadow-2xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5">
                <div>
                  <div className="text-[13px] font-semibold text-ink">Active</div>
                  <p className="text-[11.5px] text-muted">
                    Visible in the header language switcher and storefront selector.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isDefault ? true : isActive}
                  disabled={isDefault}
                  onClick={() => setIsActive((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    isDefault || isActive ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      isDefault || isActive ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5">
                <div>
                  <div className="text-[13px] font-semibold text-ink">Set as platform default</div>
                  <p className="text-[11.5px] text-muted">
                    Default locale for new stores and unauthenticated visitors.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isDefault}
                  disabled={Boolean(editing?.is_default)}
                  onClick={() => {
                    const next = !isDefault;
                    setIsDefault(next);
                    if (next) setIsActive(true);
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    isDefault ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      isDefault ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-line pt-3.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-60"
              >
                <span>{saving ? "Saving..." : editing ? "Save changes" : "Add language"}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Edit Translations Modal */}
      {translatingLang ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!savingTranslations) setTranslatingLang(null);
          }}
        >
          <form
            onSubmit={(e) => void handleSaveTranslations(e)}
            onClick={(e) => e.stopPropagation()}
            className="flex w-full max-w-3xl max-h-[88vh] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted text-[20px] leading-none">
                  {countryCodeToFlagEmoji(translatingLang.flag)}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-[16px] font-semibold text-ink">
                      Edit translations — {translatingLang.name}
                    </h2>
                    <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-muted">
                      {translatingLang.code}
                    </span>
                    {translatingLang.direction === "rtl" ? (
                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300">
                        RTL
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Customize navigation and UI labels. Leave any field empty to use the built-in fallback.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTranslatingLang(null)}
                aria-label="Close translations modal"
                className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            {/* Search & Group Filter Toolbar */}
            <div className="space-y-3 border-b border-line bg-bg/50 px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative min-w-[200px] flex-1">
                  <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input
                    type="text"
                    value={translationSearch}
                    onChange={(e) => setTranslationSearch(e.target.value)}
                    placeholder="Search English key, built-in fallback, or custom translation..."
                    className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-[12.5px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                  {translationSearch ? (
                    <button
                      type="button"
                      onClick={() => setTranslationSearch("")}
                      aria-label="Clear filter"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted hover:text-ink"
                    >
                      <X size={13} />
                    </button>
                  ) : null}
                </div>

                {overrideCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setDraftTranslations({})}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-medium text-muted transition hover:border-rose-300 hover:text-rose-600"
                  >
                    <RotateCcw size={13} />
                    <span>Clear all ({overrideCount})</span>
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    "All",
                    "Super Admin",
                    "Billing & Catalog",
                    "Store Console",
                    "Sections & UI",
                    "Customized",
                  ] as const
                ).map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setTranslationGroup(grp)}
                    className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition ${
                      translationGroup === grp
                        ? "bg-accent text-accent-ink shadow-2xs"
                        : "border border-line bg-surface text-muted hover:text-ink"
                    }`}
                  >
                    {grp === "Customized" ? `Customized (${overrideCount})` : grp}
                  </button>
                ))}
              </div>
            </div>

            {/* Translation Keys List */}
            <div className="flex-1 overflow-y-auto divide-y divide-line px-5">
              {filteredTranslationKeys.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-muted">
                  No translation keys match your filter.
                </div>
              ) : (
                filteredTranslationKeys.map((entry) => {
                  const builtin = getBuiltinFallback(translatingLang.code, entry.key);
                  const currentValue = draftTranslations[entry.key] ?? "";
                  const hasOverride = currentValue.trim() !== "";

                  return (
                    <div
                      key={entry.key}
                      className="grid items-center gap-3 py-3 sm:grid-cols-12"
                    >
                      <div className="min-w-0 sm:col-span-5">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-semibold text-ink">
                            {entry.key}
                          </span>
                          {hasOverride ? (
                            <span className="size-1.5 shrink-0 rounded-full bg-accent" title="Custom override active" />
                          ) : null}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                          <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium">
                            {entry.group}
                          </span>
                          {builtin ? (
                            <span className="truncate">
                              Built-in: <span className="font-medium text-ink">{builtin}</span>
                            </span>
                          ) : (
                            <span>Fallback: {entry.key}</span>
                          )}
                        </div>
                      </div>

                      <div className="relative sm:col-span-7">
                        <input
                          type="text"
                          dir={translatingLang.direction === "rtl" ? "rtl" : "ltr"}
                          value={currentValue}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraftTranslations((prev) => {
                              if (val === "") {
                                const copy = { ...prev };
                                delete copy[entry.key];
                                return copy;
                              }
                              return { ...prev, [entry.key]: val };
                            });
                          }}
                          placeholder={builtin ?? entry.key}
                          className={`h-9 w-full rounded-xl border bg-bg px-3 pr-8 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none ${
                            hasOverride ? "border-accent/50 bg-accent-soft/20" : "border-line"
                          }`}
                        />
                        {hasOverride ? (
                          <button
                            type="button"
                            onClick={() => {
                              setDraftTranslations((prev) => {
                                const copy = { ...prev };
                                delete copy[entry.key];
                                return copy;
                              });
                            }}
                            title="Reset to built-in fallback"
                            aria-label={`Reset ${entry.key}`}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted hover:text-ink"
                          >
                            <X size={13} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-bg/40 px-5 py-3.5">
              <span className="text-[12px] text-muted">
                <span className="num font-semibold text-ink">{overrideCount}</span> custom{" "}
                {overrideCount === 1 ? "override" : "overrides"} · changes apply live across sidebars
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingTranslations}
                  onClick={() => setTranslatingLang(null)}
                  className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTranslations}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:opacity-60"
                >
                  <Save size={14} />
                  <span>{savingTranslations ? "Saving..." : "Save translations"}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      ) : null}

      {/* Delete Confirmation Modal */}
      {deleteTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                <Trash2 size={18} />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold text-ink">
                  Delete {deleteTarget.name}?
                </h3>
                <p className="mt-1 text-[12.5px] text-muted">
                  Removing <span className="font-mono font-semibold text-ink">{deleteTarget.code.toUpperCase()}</span> will remove it from the language switcher and revert users to the default language ({defaultCode}).
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="inline-flex h-9 cursor-pointer items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex h-9 cursor-pointer items-center rounded-xl bg-danger px-4 text-[13px] font-semibold text-white transition hover:opacity-95 disabled:opacity-60"
              >
                {deleting ? "Deleting..." : "Delete language"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
