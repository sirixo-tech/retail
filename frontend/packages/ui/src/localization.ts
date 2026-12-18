"use client";

import { useCallback, useEffect, useState } from "react";
import { countryCodeToFlagEmoji, type UiLanguageOption } from "./nav-i18n";

export type CurrencyConfig = {
  id?: string;
  code: string;
  name: string;
  symbol: string;
  position: "left" | "right";
  decimals: number;
  thousands_separator?: string;
  decimal_separator?: string;
  locale?: string;
  is_default?: boolean;
  is_active?: boolean;
};

export type PlatformLanguageConfig = {
  id?: string;
  code: string;
  name: string;
  native_name: string;
  flag: string;
  direction: "ltr" | "rtl";
  is_default?: boolean;
  is_active?: boolean;
  translations?: Record<string, string> | null;
};

export const DEFAULT_CURRENCY_CONFIG: CurrencyConfig = {
  code: "INR",
  name: "Indian Rupee",
  symbol: "₹",
  position: "left",
  decimals: 2,
  thousands_separator: ",",
  decimal_separator: ".",
  locale: "en-IN",
  is_default: true,
  is_active: true,
};

export function formatMajorCurrency(
  majorAmount: number,
  currency?: Partial<CurrencyConfig> | null,
): string {
  const cfg = { ...DEFAULT_CURRENCY_CONFIG, ...(currency ?? {}) };
  const decimals = Math.max(0, Math.min(4, Number.isFinite(cfg.decimals) ? Number(cfg.decimals) : 2));
  const negative = majorAmount < 0;
  const abs = Math.abs(Number.isFinite(majorAmount) ? majorAmount : 0);
  const locale = cfg.locale || (cfg.code === "INR" ? "en-IN" : "en-US");

  let formattedNumber: string;
  try {
    formattedNumber = new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(abs);
  } catch {
    formattedNumber = abs.toFixed(decimals);
  }

  if (cfg.thousands_separator && cfg.thousands_separator !== ",") {
    formattedNumber = formattedNumber.replace(/,/g, "__THOU__");
  }
  if (cfg.decimal_separator && cfg.decimal_separator !== ".") {
    formattedNumber = formattedNumber.replace(/\./g, cfg.decimal_separator);
  }
  if (cfg.thousands_separator && cfg.thousands_separator !== ",") {
    formattedNumber = formattedNumber.replace(/__THOU__/g, cfg.thousands_separator);
  }

  const symbol = cfg.symbol || cfg.code || "₹";
  const needsSpace = symbol.length > 1 && !symbol.endsWith(" ");
  const body =
    cfg.position === "right"
      ? `${formattedNumber} ${symbol}`
      : `${symbol}${needsSpace ? " " : ""}${formattedNumber}`;

  return negative ? `-${body}` : body;
}

export function formatCurrency(
  minorUnits: number,
  currency?: Partial<CurrencyConfig> | null,
): string {
  const safeMinor = Number.isFinite(minorUnits) ? minorUnits : 0;
  return formatMajorCurrency(safeMinor / 100, currency);
}

export type PlatformLocalizationPayload = {
  currencies: CurrencyConfig[];
  default_currency: CurrencyConfig;
  languages: PlatformLanguageConfig[];
  default_language: PlatformLanguageConfig;
};

const FALLBACK_LANGUAGES: PlatformLanguageConfig[] = [
  {
    code: "en",
    name: "English",
    native_name: "English",
    flag: "US",
    direction: "ltr",
    is_default: true,
    is_active: true,
    translations: {},
  },
];

const FALLBACK_LOCALIZATION: PlatformLocalizationPayload = {
  currencies: [DEFAULT_CURRENCY_CONFIG],
  default_currency: DEFAULT_CURRENCY_CONFIG,
  languages: FALLBACK_LANGUAGES,
  default_language: FALLBACK_LANGUAGES[0],
};

let cachedLocalization: PlatformLocalizationPayload | null = null;

export function notifyLocalizationChanged(): void {
  cachedLocalization = null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("selfx-localization-changed"));
  }
}

export function toUiLanguageOptions(languages: PlatformLanguageConfig[]): UiLanguageOption[] {
  return languages.map((lang) => ({
    code: lang.code,
    label: lang.name,
    nativeLabel: lang.native_name || lang.name,
    flag: countryCodeToFlagEmoji(lang.flag),
    rtl: lang.direction === "rtl",
    translations: lang.translations ?? null,
  }));
}

export async function fetchPlatformLocalization(
  apiBase = "/api/v1",
  force = false,
): Promise<PlatformLocalizationPayload> {
  if (cachedLocalization && !force) return cachedLocalization;
  try {
    const res = await fetch(`${apiBase.replace(/\/$/, "")}/public/localization`, {
      credentials: "omit",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return cachedLocalization ?? FALLBACK_LOCALIZATION;
    const json = (await res.json()) as { data?: Partial<PlatformLocalizationPayload> };
    const data = json.data ?? {};
    const currencies =
      Array.isArray(data.currencies) && data.currencies.length > 0
        ? data.currencies
        : FALLBACK_LOCALIZATION.currencies;
    const languages =
      Array.isArray(data.languages) && data.languages.length > 0
        ? data.languages
        : FALLBACK_LOCALIZATION.languages;
    const resolved: PlatformLocalizationPayload = {
      currencies,
      default_currency: data.default_currency ?? currencies.find((c) => c.is_default) ?? currencies[0],
      languages,
      default_language: data.default_language ?? languages.find((l) => l.is_default) ?? languages[0],
    };
    cachedLocalization = resolved;
    (globalThis as Record<string, unknown>).__selfxActiveCurrency = resolved.default_currency;
    return resolved;
  } catch {
    return cachedLocalization ?? FALLBACK_LOCALIZATION;
  }
}

export function usePlatformLocalization(apiBase = "/api/v1") {
  const [data, setData] = useState<PlatformLocalizationPayload>(
    cachedLocalization ?? FALLBACK_LOCALIZATION,
  );
  const [loaded, setLoaded] = useState<boolean>(cachedLocalization !== null);

  const refresh = useCallback(
    async (force = true) => {
      const next = await fetchPlatformLocalization(apiBase, force);
      setData(next);
      setLoaded(true);
    },
    [apiBase],
  );

  useEffect(() => {
    let active = true;
    fetchPlatformLocalization(apiBase, false).then((resolved) => {
      if (active) {
        setData(resolved);
        setLoaded(true);
      }
    });
    function onChanged() {
      void fetchPlatformLocalization(apiBase, true).then((resolved) => {
        if (active) {
          setData(resolved);
          setLoaded(true);
        }
      });
    }
    window.addEventListener("selfx-localization-changed", onChanged);
    return () => {
      active = false;
      window.removeEventListener("selfx-localization-changed", onChanged);
    };
  }, [apiBase]);

  return {
    ...data,
    loaded,
    refresh,
  };
}
