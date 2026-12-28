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

const GLOBAL_CURRENCY_KEY = "__selfxActiveCurrency";

export function setActiveCurrencyConfig(currency?: Partial<CurrencyConfig> | null): void {
  const resolved: CurrencyConfig = currency
    ? { ...DEFAULT_CURRENCY_CONFIG, ...currency }
    : DEFAULT_CURRENCY_CONFIG;
  (globalThis as Record<string, unknown>)[GLOBAL_CURRENCY_KEY] = resolved;
}

export function getActiveCurrencyConfig(): CurrencyConfig {
  const stored = (globalThis as Record<string, unknown>)[GLOBAL_CURRENCY_KEY];
  if (stored && typeof stored === "object" && "code" in stored) {
    return stored as CurrencyConfig;
  }
  return DEFAULT_CURRENCY_CONFIG;
}

export function formatCurrency(
  minorUnits: number,
  currency?: Partial<CurrencyConfig> | null,
): string {
  const safeMinor = Number.isFinite(minorUnits) ? minorUnits : 0;
  return formatMajorCurrency(safeMinor / 100, currency ?? getActiveCurrencyConfig());
}

/**
 * Formats minor currency units (paise/cents) using the active platform/store currency
 * synchronized by PlatformLocalization (defaults to INR when unconfigured).
 */
export function formatInr(paise: number, currency?: Partial<CurrencyConfig> | null): string {
  return formatCurrency(paise, currency ?? getActiveCurrencyConfig());
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat("en-IN").format(value);
}

export type ApiErrorPayload = {
  code: string;
  message: string;
  details?: Record<string, string[]>;
  request_id?: string;
};

export type PaginatedMeta = {
  request_id?: string;
  page?: number;
  per_page?: number;
  total?: number;
  last_page?: number;
};

export type ApiEnvelope<T> = {
  data: T;
  meta?: PaginatedMeta & Record<string, unknown>;
  error: ApiErrorPayload | null;
};

export type StockBalanceDto = {
  store_item_id: string;
  store_id: string;
  on_hand: number;
  reserved: number;
  available: number;
  reorder_point?: number | null;
};

export type SupplierQuotationDto = {
  id: string;
  quotation_number: string;
  purchase_order_id: string;
  supplier_id: string;
  status: string;
  subtotal_paise: number;
  tax_paise: number;
  total_paise: number;
  valid_until?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type LicenseStatusDto = {
  valid: boolean;
  status: "valid" | "grace" | "expired" | "invalid" | "missing";
  reason: string | null;
  expires_at: string | null;
  grace_ends_at: string | null;
};

export * from "./date-ist";
