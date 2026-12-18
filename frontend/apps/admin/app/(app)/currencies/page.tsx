"use client";

import {
  ErrorStateBanner,
  HeaderKpiChips,
  formatMajorCurrency,
  notify,
  notifyLocalizationChanged,
  type CurrencyConfig,
} from "@selfx/ui";
import {
  Check,
  ChevronRight,
  Coins,
  Hash,
  Languages,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, extractApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

interface PlatformCurrencyRow extends CurrencyConfig {
  id: string;
  sort_order?: number;
  created_at?: string | null;
  updated_at?: string | null;
}

interface CurrencyPreset {
  code: string;
  name: string;
  symbol: string;
  position: "left" | "right";
  decimals: number;
  locale: string;
  thousands_separator: string;
  decimal_separator: string;
}

const CURRENCY_PRESETS: CurrencyPreset[] = [
  { code: "INR", name: "Indian Rupee", symbol: "₹", position: "left", decimals: 2, locale: "en-IN", thousands_separator: ",", decimal_separator: "." },
  { code: "USD", name: "US Dollar", symbol: "$", position: "left", decimals: 2, locale: "en-US", thousands_separator: ",", decimal_separator: "." },
  { code: "EUR", name: "Euro", symbol: "€", position: "left", decimals: 2, locale: "en-US", thousands_separator: ",", decimal_separator: "." },
  { code: "GBP", name: "British Pound", symbol: "£", position: "left", decimals: 2, locale: "en-GB", thousands_separator: ",", decimal_separator: "." },
  { code: "AED", name: "UAE Dirham", symbol: "د.إ", position: "left", decimals: 2, locale: "ar-AE", thousands_separator: ",", decimal_separator: "." },
  { code: "SAR", name: "Saudi Riyal", symbol: "﷼", position: "left", decimals: 2, locale: "ar-SA", thousands_separator: ",", decimal_separator: "." },
  { code: "SGD", name: "Singapore Dollar", symbol: "S$", position: "left", decimals: 2, locale: "en-SG", thousands_separator: ",", decimal_separator: "." },
  { code: "AUD", name: "Australian Dollar", symbol: "A$", position: "left", decimals: 2, locale: "en-AU", thousands_separator: ",", decimal_separator: "." },
  { code: "CAD", name: "Canadian Dollar", symbol: "C$", position: "left", decimals: 2, locale: "en-CA", thousands_separator: ",", decimal_separator: "." },
  { code: "JPY", name: "Japanese Yen", symbol: "¥", position: "left", decimals: 0, locale: "ja-JP", thousands_separator: ",", decimal_separator: "." },
];

const LOCALE_OPTIONS = [
  { value: "en-IN", label: "en-IN — Indian (12,345.68 / 1,23,456.78)" },
  { value: "en-US", label: "en-US — International / US (12,345.68)" },
  { value: "en-GB", label: "en-GB — United Kingdom (12,345.68)" },
  { value: "de-DE", label: "de-DE — European / German (12.345,68)" },
  { value: "ar-AE", label: "ar-AE — UAE / Gulf (12,345.68)" },
  { value: "ar-SA", label: "ar-SA — Saudi Arabia (12,345.68)" },
  { value: "en-SG", label: "en-SG — Singapore (12,345.68)" },
  { value: "en-AU", label: "en-AU — Australia (12,345.68)" },
  { value: "en-CA", label: "en-CA — Canada (12,345.68)" },
  { value: "ja-JP", label: "ja-JP — Japan (12,346)" },
];

type CurrenciesApiResponse = {
  data?:
    | PlatformCurrencyRow[]
    | {
        currencies?: PlatformCurrencyRow[];
        items?: PlatformCurrencyRow[];
      };
  currencies?: PlatformCurrencyRow[];
  items?: PlatformCurrencyRow[];
};

export default function CurrenciesPage() {
  const [currencies, setCurrencies] = useState<PlatformCurrencyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active">("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PlatformCurrencyRow | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [symbol, setSymbol] = useState("");
  const [position, setPosition] = useState<"left" | "right">("left");
  const [decimals, setDecimals] = useState<number>(2);
  const [locale, setLocale] = useState("en-IN");
  const [isActive, setIsActive] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  const [saving, setSaving] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<PlatformCurrencyRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<CurrenciesApiResponse>("/api/v1/platform/currencies");
      const payload = res?.data ?? res;
      const list = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.currencies)
          ? payload.currencies
          : Array.isArray(payload?.items)
            ? payload.items
            : [];
      setCurrencies(list);
    } catch (e: unknown) {
      setLoadError(extractApiError(e, "Failed to load platform currencies."));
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
      else if (modalOpen && !saving) setModalOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, deleting, modalOpen, saving]);

  const existingCodes = useMemo(
    () => new Set(currencies.map((c) => c.code.toUpperCase())),
    [currencies],
  );

  const activeCount = useMemo(
    () => currencies.filter((c) => c.is_active !== false).length,
    [currencies],
  );

  const defaultCode = useMemo(
    () => (currencies.find((c) => c.is_default)?.code ?? currencies[0]?.code ?? "INR").toUpperCase(),
    [currencies],
  );

  const avgDecimals = useMemo(() => {
    if (currencies.length === 0) return "2";
    const total = currencies.reduce((sum, c) => sum + (Number.isFinite(c.decimals) ? Number(c.decimals) : 2), 0);
    const avg = total / currencies.length;
    return Number.isInteger(avg) ? String(avg) : avg.toFixed(1);
  }, [currencies]);

  const filteredCurrencies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return currencies.filter((row) => {
      if (statusFilter === "active" && row.is_active === false) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.code.toLowerCase().includes(q) ||
        row.symbol.toLowerCase().includes(q) ||
        (row.locale ?? "").toLowerCase().includes(q)
      );
    });
  }, [currencies, search, statusFilter]);

  function openCreate() {
    setEditing(null);
    setName("");
    setCode("");
    setSymbol("");
    setPosition("left");
    setDecimals(2);
    setLocale("en-US");
    setIsActive(true);
    setIsDefault(false);
    setModalOpen(true);
  }

  function openEdit(row: PlatformCurrencyRow) {
    setEditing(row);
    setName(row.name);
    setCode(row.code.toUpperCase());
    setSymbol(row.symbol);
    setPosition(row.position === "right" ? "right" : "left");
    setDecimals(Math.max(0, Math.min(4, Number.isFinite(row.decimals) ? Number(row.decimals) : 2)));
    setLocale(row.locale || "en-IN");
    setIsActive(row.is_active !== false);
    setIsDefault(Boolean(row.is_default));
    setModalOpen(true);
  }

  function applyPreset(preset: CurrencyPreset) {
    setName(preset.name);
    setCode(preset.code);
    setSymbol(preset.symbol);
    setPosition(preset.position);
    setDecimals(preset.decimals);
    setLocale(preset.locale);
  }

  const previewCurrency: CurrencyConfig = useMemo(
    () => ({
      code: code.trim().toUpperCase() || "USD",
      name: name.trim() || "Sample Currency",
      symbol: symbol.trim() || code.trim().toUpperCase() || "$",
      position,
      decimals,
      locale: locale || "en-US",
      thousands_separator: ",",
      decimal_separator: ".",
      is_active: isActive,
      is_default: isDefault,
    }),
    [code, name, symbol, position, decimals, locale, isActive, isDefault],
  );

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanCode = code.trim().toUpperCase();
    const cleanSymbol = symbol.trim();

    if (!cleanName || !cleanCode || !cleanSymbol) {
      notify.error("Currency name, ISO code, and symbol are required.");
      return;
    }

    setSaving(true);
    try {
      const body = {
        name: cleanName,
        code: cleanCode,
        symbol: cleanSymbol,
        position,
        decimals,
        locale: locale.trim() || "en-US",
        thousands_separator: editing?.thousands_separator || ",",
        decimal_separator: editing?.decimal_separator || ".",
        is_active: isDefault ? true : isActive,
        is_default: isDefault,
      };

      if (editing) {
        await api(`/api/v1/platform/currencies/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
        notify.success(`Updated ${cleanName} (${cleanCode}).`);
      } else {
        await api("/api/v1/platform/currencies", {
          method: "POST",
          body: JSON.stringify(body),
        });
        notify.success(`Added ${cleanName} (${cleanCode}).`);
      }

      setModalOpen(false);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not save currency.").message);
    } finally {
      setSaving(false);
    }
  }

  async function handleSetDefault(row: PlatformCurrencyRow) {
    if (row.is_default) return;
    setBusyId(row.id);
    try {
      await api(`/api/v1/platform/currencies/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: row.name,
          code: row.code,
          symbol: row.symbol,
          position: row.position === "right" ? "right" : "left",
          decimals: row.decimals ?? 2,
          locale: row.locale || "en-IN",
          thousands_separator: row.thousands_separator || ",",
          decimal_separator: row.decimal_separator || ".",
          is_active: true,
          is_default: true,
        }),
      });
      notify.success(`${row.name} (${row.code}) is now the platform default currency.`);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not set default currency.").message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/api/v1/platform/currencies/${deleteTarget.id}`, {
        method: "DELETE",
      });
      notify.success(`Deleted ${deleteTarget.name} (${deleteTarget.code}).`);
      setDeleteTarget(null);
      notifyLocalizationChanged();
      await load();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Could not delete currency.").message);
    } finally {
      setDeleting(false);
    }
  }

  const localeOptionsWithCurrent = useMemo(() => {
    if (LOCALE_OPTIONS.some((o) => o.value === locale)) return LOCALE_OPTIONS;
    return [{ value: locale, label: locale }, ...LOCALE_OPTIONS];
  }, [locale]);

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        icon={Coins}
        iconClass="bg-emerald-600 text-white"
        title="Currencies"
        subtitle="How money is labeled and formatted across stores, orders, and billing."
        pills={
          <HeaderKpiChips
            className="mt-0"
            chips={[
              {
                value: currencies.length,
                label: currencies.length === 1 ? "currency" : "currencies",
                icon: <Coins size={12} />,
              },
              {
                label: `Default ${defaultCode}`,
                tone: "ok",
                icon: <Star size={12} />,
              },
              {
                label: `Avg ${avgDecimals} decimals`,
                tone: "info",
                icon: <Hash size={12} />,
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
            <span>Add currency</span>
          </button>
        }
      />

      {/* Cross-Link Strip Card to Languages */}
      <Link
        href="/languages"
        className="group flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-2xs transition hover:border-sky-300 hover:bg-surface-muted/40 dark:hover:border-sky-800"
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-sky-200/80 bg-sky-50 text-sky-600 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300">
            <Languages size={18} strokeWidth={1.9} />
          </div>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-ink">Languages</div>
            <p className="truncate text-[12.5px] text-muted">
              Locales for admin, console, POS, and online storefront pages.
            </p>
          </div>
        </div>
        <ChevronRight
          size={16}
          className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-sky-600 dark:group-hover:text-sky-300"
        />
      </Link>

      {loadError ? (
        <ErrorStateBanner
          title="Could not load currencies"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {/* Main Currencies Card */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {/* Search & Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, code, or symbol..."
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
                { id: "all", label: "All", count: currencies.length },
                { id: "active", label: "Active", count: activeCount },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 text-[12px] font-medium transition ${
                  statusFilter === tab.id
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                <span>{tab.label}</span>
                <span className="num rounded-md bg-bg px-1.5 py-0.5 text-[10.5px] font-semibold text-muted">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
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
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-5 py-12 text-center text-[13px] text-muted">
                    Loading platform currencies...
                  </td>
                </tr>
              ) : filteredCurrencies.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-12 text-center">
                    <div className="mx-auto flex max-w-xs flex-col items-center gap-2">
                      <div className="grid size-10 place-items-center rounded-xl bg-surface-muted text-muted">
                        <Coins size={18} />
                      </div>
                      <p className="text-[13.5px] font-semibold text-ink">No matching currencies</p>
                      <p className="text-[12px] text-muted">
                        {search
                          ? "Try another name, ISO code, or symbol."
                          : "Add your first currency to configure formatting across stores and billing."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredCurrencies.map((row) => {
                  const isRowDefault = Boolean(row.is_default);
                  const isRowInactive = row.is_active === false;
                  const sampleFormatted = formatMajorCurrency(12345.68, row);
                  const dec = Number.isFinite(row.decimals) ? Number(row.decimals) : 2;
                  const posLabel = row.position === "right" ? "Right" : "Left";
                  const isBusy = busyId === row.id;

                  return (
                    <tr
                      key={row.id}
                      className={`transition hover:bg-surface-muted/40 ${isRowInactive ? "opacity-65" : ""}`}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3.5">
                          <div
                            className={`grid size-10 shrink-0 place-items-center rounded-xl border text-[15px] font-semibold ${
                              isRowDefault
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                                : "border-line bg-surface-muted text-ink"
                            }`}
                          >
                            {row.symbol}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[13.5px] font-semibold text-ink">{row.name}</span>
                              {isRowDefault ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                  <Star size={10} className="fill-current" />
                                  Default
                                </span>
                              ) : null}
                              {isRowInactive ? (
                                <span className="inline-flex items-center rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                                  Inactive
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 font-mono text-[11.5px] font-medium uppercase tracking-wide text-muted">
                              {row.code}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-5 py-3.5">
                        <span className="num inline-flex items-center rounded-lg border border-line bg-bg px-2.5 py-1 text-[13.5px] font-semibold text-ink">
                          {sampleFormatted}
                        </span>
                      </td>

                      <td className="px-5 py-3.5">
                        <div className="text-[13px] font-medium text-ink">
                          {posLabel} · {dec} {dec === 1 ? "decimal" : "decimals"}
                        </div>
                        <div className="mt-0.5 font-mono text-[11.5px] text-muted">
                          {row.locale || (row.code === "INR" ? "en-IN" : "en-US")}
                        </div>
                      </td>

                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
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
                              title={`Set ${row.name} as platform default`}
                              aria-label={`Set ${row.name} as platform default`}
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
                                ? "Default currency cannot be deleted. Set another default first."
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

      {/* Add / Edit Currency Modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!saving) setModalOpen(false);
          }}
        >
          <form
            onSubmit={(e) => void handleSave(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white shadow-2xs">
                  <Coins size={18} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">
                    {editing ? `Edit ${editing.name}` : "Add currency"}
                  </h2>
                  <p className="text-[12px] text-muted">
                    {editing
                      ? "Update display symbol, decimal precision, and locale formatting."
                      : "Configure a currency for stores, orders, subscriptions, and invoices."}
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

            {/* Quick Presets when creating */}
            {!editing ? (
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                  Quick presets
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {CURRENCY_PRESETS.map((preset) => {
                    const alreadyExists = existingCodes.has(preset.code);
                    const isSelected = code.trim().toUpperCase() === preset.code;
                    return (
                      <button
                        key={preset.code}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition ${
                          isSelected
                            ? "border-accent bg-accent-soft text-accent-strong"
                            : alreadyExists
                              ? "border-line bg-surface-muted/60 text-muted hover:border-accent/40 hover:text-ink"
                              : "border-line bg-bg text-ink hover:border-accent/40 hover:bg-surface-muted"
                        }`}
                      >
                        <span className="font-mono font-semibold">{preset.code}</span>
                        <span>{preset.symbol}</span>
                        {alreadyExists ? <Check size={11} className="text-emerald-600" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Live Looks-Like Preview Box */}
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-4 py-3 dark:border-emerald-900/60 dark:bg-emerald-950/35">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-300">
                    Looks like
                  </div>
                  <div className="num mt-0.5 text-[22px] font-bold leading-tight text-ink">
                    {formatMajorCurrency(12345.68, previewCurrency)}
                  </div>
                </div>
                <div className="text-right text-[11.5px] text-muted">
                  <div className="num font-medium text-ink">
                    {formatMajorCurrency(-450.5, previewCurrency)}
                  </div>
                  <div>
                    {position === "right" ? "Right" : "Left"} · {decimals}{" "}
                    {decimals === 1 ? "decimal" : "decimals"} · {locale}
                  </div>
                </div>
              </div>
            </div>

            {/* Form Fields */}
            <div className="grid gap-3.5 sm:grid-cols-2">
              <label className="block text-[12.5px] font-medium text-ink sm:col-span-2">
                Currency name *
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. US Dollar"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block text-[12.5px] font-medium text-ink">
                ISO code *
                <input
                  type="text"
                  required
                  maxLength={10}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
                  placeholder="USD"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[13px] uppercase text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </label>

              <label className="block text-[12.5px] font-medium text-ink">
                Symbol *
                <input
                  type="text"
                  required
                  maxLength={16}
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                  placeholder="$"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </label>

              <div>
                <div className="mb-1 text-[12.5px] font-medium text-ink">Symbol position</div>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1">
                  {(["left", "right"] as const).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => setPosition(pos)}
                      className={`h-8 cursor-pointer rounded-lg text-[12.5px] font-semibold capitalize transition ${
                        position === pos
                          ? "bg-surface text-ink shadow-2xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      {pos === "left" ? "Left ($100)" : "Right (100 $)"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 text-[12.5px] font-medium text-ink">Decimal places</div>
                <div className="grid grid-cols-5 gap-1 rounded-xl border border-line bg-bg p-1">
                  {[0, 1, 2, 3, 4].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDecimals(d)}
                      className={`num h-8 cursor-pointer rounded-lg text-[12.5px] font-semibold transition ${
                        decimals === d
                          ? "bg-surface text-ink shadow-2xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block text-[12.5px] font-medium text-ink sm:col-span-2">
                Number format locale
                <select
                  value={locale}
                  onChange={(e) => setLocale(e.target.value)}
                  className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
                >
                  {localeOptionsWithCurrent.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Active & Default Toggles */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5">
                <div>
                  <div className="text-[13px] font-semibold text-ink">Active</div>
                  <p className="text-[11.5px] text-muted">
                    Available for stores, subscriptions, and payment links.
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
                    Used as the fallback currency for new stores and platform billing.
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
                <span>{saving ? "Saving..." : editing ? "Save changes" : "Add currency"}</span>
              </button>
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
                  Stores currently using <span className="font-mono font-semibold text-ink">{deleteTarget.code}</span> will fall back to the platform default currency ({defaultCode}).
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
                {deleting ? "Deleting..." : "Delete currency"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
