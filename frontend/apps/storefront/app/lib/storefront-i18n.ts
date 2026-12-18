"use client";

export type StorefrontLangCode = string;

export type StorefrontCurrencyMeta = {
  code: string;
  name: string;
  symbol: string;
  position: "left" | "right";
  decimals: number;
  thousands_separator?: string;
  decimal_separator?: string;
  locale?: string;
};

export type StorefrontLanguageMeta = {
  code: string;
  name: string;
  native_name: string;
  flag: string;
  direction: "ltr" | "rtl";
  is_default?: boolean;
  translations?: Record<string, string> | null;
};

export type StorefrontLocalizationPayload = {
  currency?: StorefrontCurrencyMeta | null;
  default_language?: string | null;
  enabled_languages?: StorefrontLanguageMeta[] | null;
  show_language_switcher?: boolean;
};

export interface StorefrontLanguageOption {
  code: StorefrontLangCode;
  label: string;
  shortLabel: string;
  name?: string;
  flag?: string;
  direction?: "ltr" | "rtl";
}

export const DEFAULT_STOREFRONT_CURRENCY: StorefrontCurrencyMeta = {
  code: "INR",
  name: "Indian Rupee",
  symbol: "₹",
  position: "left",
  decimals: 2,
  thousands_separator: ",",
  decimal_separator: ".",
  locale: "en-IN",
};

const KNOWN_CURRENCIES: Record<string, StorefrontCurrencyMeta> = {
  INR: DEFAULT_STOREFRONT_CURRENCY,
  USD: {
    code: "USD",
    name: "US Dollar",
    symbol: "$",
    position: "left",
    decimals: 2,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "en-US",
  },
  EUR: {
    code: "EUR",
    name: "Euro",
    symbol: "€",
    position: "left",
    decimals: 2,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "de-DE",
  },
  GBP: {
    code: "GBP",
    name: "British Pound",
    symbol: "£",
    position: "left",
    decimals: 2,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "en-GB",
  },
  AED: {
    code: "AED",
    name: "UAE Dirham",
    symbol: "AED",
    position: "left",
    decimals: 2,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "en-AE",
  },
  SAR: {
    code: "SAR",
    name: "Saudi Riyal",
    symbol: "SAR",
    position: "left",
    decimals: 2,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "en-SA",
  },
  SGD: {
    code: "SGD",
    name: "Singapore Dollar",
    symbol: "S$",
    position: "left",
    decimals: 2,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "en-SG",
  },
  AUD: {
    code: "AUD",
    name: "Australian Dollar",
    symbol: "A$",
    position: "left",
    decimals: 2,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "en-AU",
  },
  CAD: {
    code: "CAD",
    name: "Canadian Dollar",
    symbol: "C$",
    position: "left",
    decimals: 2,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "en-CA",
  },
  JPY: {
    code: "JPY",
    name: "Japanese Yen",
    symbol: "¥",
    position: "left",
    decimals: 0,
    thousands_separator: ",",
    decimal_separator: ".",
    locale: "ja-JP",
  },
  TRY: {
    code: "TRY",
    name: "Turkish Lira",
    symbol: "₺",
    position: "left",
    decimals: 2,
    thousands_separator: ".",
    decimal_separator: ",",
    locale: "tr-TR",
  },
  BRL: {
    code: "BRL",
    name: "Brazilian Real",
    symbol: "R$",
    position: "left",
    decimals: 2,
    thousands_separator: ".",
    decimal_separator: ",",
    locale: "pt-BR",
  },
};

export const STOREFRONT_LANGUAGES: StorefrontLanguageOption[] = [
  { code: "en", label: "English", shortLabel: "EN", name: "English", flag: "US", direction: "ltr" },
  { code: "hi", label: "हिन्दी", shortLabel: "हिं", name: "Hindi", flag: "IN", direction: "ltr" },
  { code: "kn", label: "ಕನ್ನಡ", shortLabel: "ಕ", name: "Kannada", flag: "IN", direction: "ltr" },
  { code: "ta", label: "தமிழ்", shortLabel: "த", name: "Tamil", flag: "IN", direction: "ltr" },
  { code: "te", label: "తెలుగు", shortLabel: "తె", name: "Telugu", flag: "IN", direction: "ltr" },
];

const KNOWN_LANGUAGE_META: Record<string, StorefrontLanguageMeta> = {
  en: { code: "en", name: "English", native_name: "English", flag: "US", direction: "ltr" },
  hi: { code: "hi", name: "Hindi", native_name: "हिन्दी", flag: "IN", direction: "ltr" },
  kn: { code: "kn", name: "Kannada", native_name: "ಕನ್ನಡ", flag: "IN", direction: "ltr" },
  ta: { code: "ta", name: "Tamil", native_name: "தமிழ்", flag: "IN", direction: "ltr" },
  te: { code: "te", name: "Telugu", native_name: "తెలుగు", flag: "IN", direction: "ltr" },
  ml: { code: "ml", name: "Malayalam", native_name: "മലയാളം", flag: "IN", direction: "ltr" },
  mr: { code: "mr", name: "Marathi", native_name: "मराठी", flag: "IN", direction: "ltr" },
  bn: { code: "bn", name: "Bengali", native_name: "বাংলা", flag: "IN", direction: "ltr" },
  gu: { code: "gu", name: "Gujarati", native_name: "ગુજરાતી", flag: "IN", direction: "ltr" },
  ar: { code: "ar", name: "Arabic", native_name: "العربية", flag: "SA", direction: "rtl" },
  fr: { code: "fr", name: "French", native_name: "Français", flag: "FR", direction: "ltr" },
  es: { code: "es", name: "Spanish", native_name: "Español", flag: "ES", direction: "ltr" },
  de: { code: "de", name: "German", native_name: "Deutsch", flag: "DE", direction: "ltr" },
  pt: { code: "pt", name: "Portuguese", native_name: "Português", flag: "PT", direction: "ltr" },
  tr: { code: "tr", name: "Turkish", native_name: "Türkçe", flag: "TR", direction: "ltr" },
};

const RTL_LANG_CODES = new Set(["ar", "he", "fa", "ur", "ps", "sd", "yi", "dv", "ku"]);

/**
 * Converts a 2-letter ISO country code (e.g. "IN", "US", "SA") into a flag emoji.
 * If already an emoji or non-ISO string, returns it safely.
 */
export function countryFlagEmoji(flagOrCode?: string | null): string {
  const raw = String(flagOrCode ?? "").trim();
  if (!raw) return "🌐";
  if (/^[A-Za-z]{2}$/.test(raw)) {
    const upper = raw.toUpperCase();
    return String.fromCodePoint(
      0x1f1e6 + upper.charCodeAt(0) - 65,
      0x1f1e6 + upper.charCodeAt(1) - 65,
    );
  }
  return raw;
}

export function normalizeLanguageCode(raw?: string | null): StorefrontLangCode {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "en";
  if (s === "en" || s.startsWith("en-") || s.startsWith("en_") || s === "english") return "en";
  if (s === "hi" || s.startsWith("hi-") || s.includes("hindi") || s.includes("हिन्दी")) return "hi";
  if (s === "kn" || s.startsWith("kn-") || s.includes("kannada") || s.includes("ಕನ್ನಡ")) return "kn";
  if (s === "ta" || s.startsWith("ta-") || s.includes("tamil") || s.includes("தமிழ்")) return "ta";
  if (s === "te" || s.startsWith("te-") || s.includes("telugu") || s.includes("తెలుగు")) return "te";
  if (s === "ml" || s.startsWith("ml-") || s.includes("malayalam") || s.includes("മലയാളം")) return "ml";
  if (s === "mr" || s.startsWith("mr-") || s.includes("marathi") || s.includes("मराठी")) return "mr";
  if (s === "bn" || s.startsWith("bn-") || s.includes("bengali") || s.includes("বাংলা")) return "bn";
  if (s === "gu" || s.startsWith("gu-") || s.includes("gujarati") || s.includes("ગુજરાતી")) return "gu";
  if (s === "ar" || s.startsWith("ar-") || s.includes("arabic") || s.includes("العربية")) return "ar";
  if (s === "fr" || s.startsWith("fr-") || s.includes("french") || s.includes("français")) return "fr";
  if (s === "es" || s.startsWith("es-") || s.includes("spanish") || s.includes("español")) return "es";
  if (s === "de" || s.startsWith("de-") || s.includes("german") || s.includes("deutsch")) return "de";
  if (s === "pt" || s.startsWith("pt-") || s.includes("portuguese") || s.includes("português")) return "pt";
  if (s === "tr" || s.startsWith("tr-") || s.includes("turkish") || s.includes("türkçe")) return "tr";
  const base = s.split(/[-_\s(]/)[0];
  if (/^[a-z]{2,8}$/.test(base)) return base;
  return "en";
}

export function toFallbackLanguageMeta(codes?: string[] | null): StorefrontLanguageMeta[] {
  const sourceCodes =
    Array.isArray(codes) && codes.length > 0
      ? codes.map((c) => normalizeLanguageCode(c))
      : STOREFRONT_LANGUAGES.map((l) => l.code);
  const unique = Array.from(new Set(sourceCodes));
  return unique.map((code, index) => {
    const known = KNOWN_LANGUAGE_META[code];
    if (known) return { ...known, is_default: index === 0 };
    return {
      code,
      name: code.toUpperCase(),
      native_name: code.toUpperCase(),
      flag: "",
      direction: RTL_LANG_CODES.has(code) ? "rtl" : "ltr",
      is_default: index === 0,
    };
  });
}

function formatNumberWithSeparators(
  absMajor: number,
  decimals: number,
  locale: string,
  thousandsSeparator?: string,
  decimalSeparator?: string,
): string {
  let formattedNumber: string;
  try {
    formattedNumber = new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(absMajor);
  } catch {
    formattedNumber = absMajor.toFixed(decimals);
  }

  // Only rewrite standard Intl grouping/decimal characters when custom separators are explicitly provided
  if (thousandsSeparator || decimalSeparator) {
    try {
      const parts = new Intl.NumberFormat(locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).formatToParts(absMajor);
      formattedNumber = parts
        .map((part) => {
          if (part.type === "group" && thousandsSeparator !== undefined) return thousandsSeparator;
          if (part.type === "decimal" && decimalSeparator !== undefined) return decimalSeparator;
          return part.value;
        })
        .join("");
    } catch {
      if (thousandsSeparator && thousandsSeparator !== ",") {
        formattedNumber = formattedNumber.replace(/,/g, "__THOU__");
      }
      if (decimalSeparator && decimalSeparator !== ".") {
        formattedNumber = formattedNumber.replace(/\./g, decimalSeparator);
      }
      if (thousandsSeparator && thousandsSeparator !== ",") {
        formattedNumber = formattedNumber.replace(/__THOU__/g, thousandsSeparator);
      }
    }
  }

  return formattedNumber;
}

export function formatStorefrontMoney(
  paise: number | null | undefined,
  currency?: Partial<StorefrontCurrencyMeta> | null,
): string {
  const cfg = { ...DEFAULT_STOREFRONT_CURRENCY, ...(currency ?? {}) };
  const safeMinor = typeof paise === "number" && Number.isFinite(paise) ? paise : 0;
  const majorAmount = safeMinor / 100;
  const decimals = Math.max(0, Math.min(4, Number.isFinite(cfg.decimals) ? Number(cfg.decimals) : 2));
  const negative = majorAmount < 0;
  const abs = Math.abs(majorAmount);
  const locale = cfg.locale || (cfg.code === "INR" ? "en-IN" : "en-US");

  const formattedNumber = formatNumberWithSeparators(
    abs,
    decimals,
    locale,
    cfg.thousands_separator,
    cfg.decimal_separator,
  );

  const symbol = cfg.symbol || cfg.code || "₹";
  const needsSpace = symbol.length > 1 && !symbol.endsWith(" ");
  const body =
    cfg.position === "right"
      ? `${formattedNumber} ${symbol}`
      : `${symbol}${needsSpace ? " " : ""}${formattedNumber}`;

  return negative ? `-${body}` : body;
}

/**
 * Compact card price formatter: omits trailing ".00" on whole amounts,
 * otherwise renders with the store currency's configured decimals, symbol & position.
 */
export function formatStorefrontCardPrice(
  paise: number | null | undefined,
  currency?: Partial<StorefrontCurrencyMeta> | null,
): string {
  const cfg = { ...DEFAULT_STOREFRONT_CURRENCY, ...(currency ?? {}) };
  const safeMinor = typeof paise === "number" && Number.isFinite(paise) ? paise : 0;
  const isWhole = Math.abs(safeMinor % 100) < 0.5;
  const configuredDecimals = Math.max(0, Math.min(4, Number.isFinite(cfg.decimals) ? Number(cfg.decimals) : 2));
  const decimals = isWhole ? 0 : configuredDecimals;
  return formatStorefrontMoney(safeMinor, { ...cfg, decimals });
}

function currencyFromLegacyString(raw?: string | null): StorefrontCurrencyMeta | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const lower = value.toLowerCase();
  if (lower === "same as base currency") return null;

  const upper = value.toUpperCase();
  for (const [code, meta] of Object.entries(KNOWN_CURRENCIES)) {
    if (
      upper === code ||
      upper.startsWith(`${code} `) ||
      upper.startsWith(`${code}(`) ||
      upper.includes(`(${code})`) ||
      upper.includes(meta.name.toUpperCase())
    ) {
      return meta;
    }
  }
  if (value.includes("₹")) return KNOWN_CURRENCIES.INR;
  if (value.includes("$") && !value.includes("S$") && !value.includes("A$") && !value.includes("C$") && !value.includes("R$")) {
    return KNOWN_CURRENCIES.USD;
  }
  if (value.includes("€")) return KNOWN_CURRENCIES.EUR;
  if (value.includes("£")) return KNOWN_CURRENCIES.GBP;
  if (value.includes("د.إ")) return KNOWN_CURRENCIES.AED;
  if (value.includes("₺")) return KNOWN_CURRENCIES.TRY;
  if (value.includes("¥")) return KNOWN_CURRENCIES.JPY;

  return null;
}

function normalizeCurrencyObject(raw: unknown): StorefrontCurrencyMeta | null {
  if (!raw) return null;
  if (typeof raw === "string") return currencyFromLegacyString(raw);
  if (typeof raw !== "object") return null;
  const obj = raw as Partial<StorefrontCurrencyMeta>;
  const code = String(obj.code || "").trim().toUpperCase();
  const known = code ? KNOWN_CURRENCIES[code] : undefined;
  const symbol = String(obj.symbol || known?.symbol || code || "").trim();
  if (!code && !symbol) return null;
  return {
    code: code || known?.code || "INR",
    name: String(obj.name || known?.name || code || "Indian Rupee"),
    symbol: symbol || "₹",
    position: obj.position === "right" ? "right" : "left",
    decimals:
      typeof obj.decimals === "number" && Number.isFinite(obj.decimals)
        ? obj.decimals
        : (known?.decimals ?? 2),
    thousands_separator: obj.thousands_separator ?? known?.thousands_separator ?? ",",
    decimal_separator: obj.decimal_separator ?? known?.decimal_separator ?? ".",
    locale: obj.locale ?? known?.locale ?? (code === "INR" ? "en-IN" : "en-US"),
  };
}

/**
 * Resolves the authoritative currency metadata from GET /api/v1/public/stores/{slug},
 * prioritizing `data.localization.currency`, then `data.currency`, then legacy settings
 * (explicitly ignoring the legacy `"Same as base currency"` placeholder).
 */
export function resolveStorefrontCurrency(
  storePayload:
    | {
        localization?: StorefrontLocalizationPayload | null;
        currency?: StorefrontCurrencyMeta | string | null;
        online_store_settings?: {
          basics?: {
            currency?: string | null;
            displayCurrency?: string | null;
          } | null;
        } | null;
        tenant_settings?: {
          currency?: string | null;
        } | null;
      }
    | null
    | undefined,
): StorefrontCurrencyMeta {
  if (!storePayload) return DEFAULT_STOREFRONT_CURRENCY;

  const fromLocalization = normalizeCurrencyObject(storePayload.localization?.currency);
  if (fromLocalization) return fromLocalization;

  const fromDirect = normalizeCurrencyObject(storePayload.currency);
  if (fromDirect) return fromDirect;

  const fromDisplay = currencyFromLegacyString(storePayload.online_store_settings?.basics?.displayCurrency);
  if (fromDisplay) return fromDisplay;

  const fromBasics = currencyFromLegacyString(storePayload.online_store_settings?.basics?.currency);
  if (fromBasics) return fromBasics;

  const fromTenant = currencyFromLegacyString(storePayload.tenant_settings?.currency);
  if (fromTenant) return fromTenant;

  return DEFAULT_STOREFRONT_CURRENCY;
}

export type StorefrontTextKey =
  | "search"
  | "searchFor"
  | "cart"
  | "viewCart"
  | "categories"
  | "allCategories"
  | "all"
  | "popular"
  | "viewAll"
  | "seeAll"
  | "add"
  | "addToCart"
  | "checkout"
  | "outOfStock"
  | "soldOut"
  | "inStock"
  | "wishlist"
  | "profile"
  | "signIn"
  | "account"
  | "orders"
  | "trackOrder"
  | "helpCenter"
  | "home"
  | "deals"
  | "support"
  | "openNow"
  | "closed"
  | "subscribe"
  | "subscribed"
  | "clearSearch"
  | "noProductsFound"
  | "sort"
  | "shopByCategory"
  | "featuredProducts"
  | "shopNow"
  | "buyNow"
  | "relatedProducts"
  | "collections";

const TRANSLATIONS: Record<string, Record<StorefrontTextKey, string>> = {
  en: {
    search: "Search",
    searchFor: "Search for",
    cart: "Cart",
    viewCart: "View Cart",
    categories: "Categories",
    allCategories: "All categories",
    all: "All",
    popular: "Popular",
    viewAll: "View All",
    seeAll: "See All",
    add: "Add",
    addToCart: "Add to Cart",
    checkout: "Checkout",
    outOfStock: "Out of Stock",
    soldOut: "Sold out",
    inStock: "In Stock",
    wishlist: "Wishlist",
    profile: "Profile",
    signIn: "Sign in",
    account: "Account",
    orders: "Orders",
    trackOrder: "Track Order",
    helpCenter: "Help Center",
    home: "Home",
    deals: "Deals",
    support: "Support",
    openNow: "Open Now",
    closed: "Closed",
    subscribe: "Subscribe",
    subscribed: "Subscribed!",
    clearSearch: "Clear search",
    noProductsFound: "No matching products found. Try another keyword.",
    sort: "Sort",
    shopByCategory: "Shop by Category",
    featuredProducts: "Featured Products",
    shopNow: "Shop Now",
    buyNow: "Buy Now",
    relatedProducts: "You may also like",
    collections: "Collections",
  },
  hi: {
    search: "खोजें",
    searchFor: "खोजें",
    cart: "कार्ट",
    viewCart: "कार्ट देखें",
    categories: "श्रेणियाँ",
    allCategories: "सभी श्रेणियाँ",
    all: "सभी",
    popular: "लोकप्रिय",
    viewAll: "सभी देखें",
    seeAll: "सभी देखें",
    add: "जोड़ें",
    addToCart: "कार्ट में जोड़ें",
    checkout: "चेकआउट",
    outOfStock: "स्टॉक समाप्त",
    soldOut: "बिक गया",
    inStock: "उपलब्ध",
    wishlist: "पसंदीदा",
    profile: "प्रोफ़ाइल",
    signIn: "साइन इन",
    account: "खाता",
    orders: "ऑर्डर",
    trackOrder: "ऑर्डर ट्रैक करें",
    helpCenter: "सहायता केंद्र",
    home: "होम",
    deals: "ऑफ़र",
    support: "सहायता",
    openNow: "अभी खुला है",
    closed: "बंद है",
    subscribe: "सदस्यता लें",
    subscribed: "जुड़ गए!",
    clearSearch: "खोज साफ़ करें",
    noProductsFound: "कोई उत्पाद नहीं मिला। दूसरा शब्द आज़माएँ।",
    sort: "क्रमबद्ध करें",
    shopByCategory: "श्रेणी के अनुसार खरीदें",
    featuredProducts: "प्रमुख उत्पाद",
    shopNow: "अभी खरीदें",
    buyNow: "तुरंत खरीदें",
    relatedProducts: "आपको ये भी पसंद आ सकते हैं",
    collections: "कलेक्शन",
  },
  kn: {
    search: "ಹುಡುಕಿ",
    searchFor: "ಹುಡುಕಿ",
    cart: "ಕಾರ್ಟ್",
    viewCart: "ಕಾರ್ಟ್ ನೋಡಿ",
    categories: "ವರ್ಗಗಳು",
    allCategories: "ಎಲ್ಲಾ ವರ್ಗಗಳು",
    all: "ಎಲ್ಲಾ",
    popular: "ಜನಪ್ರಿಯ",
    viewAll: "ಎಲ್ಲಾ ನೋಡಿ",
    seeAll: "ಎಲ್ಲಾ ನೋಡಿ",
    add: "ಸೇರಿಸಿ",
    addToCart: "ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಿ",
    checkout: "ಚೆಕ್‌ಔಟ್",
    outOfStock: "ಸ್ಟಾಕ್ ಇಲ್ಲ",
    soldOut: "ಮಾರಾಟವಾಗಿದೆ",
    inStock: "ಲಭ್ಯವಿದೆ",
    wishlist: "ಇಷ್ಟಪಟ್ಟಿ",
    profile: "ಪ್ರೊಫೈಲ್",
    signIn: "ಸೈನ್ ಇನ್",
    account: "ಖಾತೆ",
    orders: "ಆರ್ಡರ್‌ಗಳು",
    trackOrder: "ಆರ್ಡರ್ ಟ್ರ್ಯಾಕ್ ಮಾಡಿ",
    helpCenter: "ಸಹಾಯ ಕೇಂದ್ರ",
    home: "ಮುಖಪುಟ",
    deals: "ಆಫರ್‌ಗಳು",
    support: "ಸಹಾಯ",
    openNow: "ಈಗ ತೆರೆದಿದೆ",
    closed: "ಮುಚ್ಚಿದೆ",
    subscribe: "ಚಂದಾದಾರರಾಗಿ",
    subscribed: "ಚಂದಾದಾರರಾಗಿದ್ದೀರಿ!",
    clearSearch: "ಹುಡುಕಾಟ ಅಳಿಸಿ",
    noProductsFound: "ಯಾವುದೇ ಉತ್ಪನ್ನಗಳು ಕಂಡುಬಂದಿಲ್ಲ.",
    sort: "ವಿಂಗಡಿಸಿ",
    shopByCategory: "ವರ್ಗದ ಪ್ರಕಾರ ಖರೀದಿಸಿ",
    featuredProducts: "ವಿಶೇಷ ಉತ್ಪನ್ನಗಳು",
    shopNow: "ಈಗ ಖರೀದಿಸಿ",
    buyNow: "ತಕ್ಷಣ ಖರೀದಿಸಿ",
    relatedProducts: "ನಿಮಗೆ ಇವು ಕೂಡ ಇಷ್ಟವಾಗಬಹುದು",
    collections: "ಸಂಗ್ರಹಗಳು",
  },
  ta: {
    search: "தேடு",
    searchFor: "தேடுங்கள்",
    cart: "கூடை",
    viewCart: "கூடையைப் பார்",
    categories: "வகைகள்",
    allCategories: "அனைத்து வகைகள்",
    all: "அனைத்தும்",
    popular: "பிரபலமானவை",
    viewAll: "அனைத்தும் பார்",
    seeAll: "அனைத்தும் பார்",
    add: "சேர்",
    addToCart: "கூடையில் சேர்",
    checkout: "செக்அவுட்",
    outOfStock: "கையிருப்பில் இல்லை",
    soldOut: "விற்றுத் தீர்ந்தது",
    inStock: "கையிருப்பில் உள்ளது",
    wishlist: "விருப்பப்பட்டியல்",
    profile: "சுயவிவரம்",
    signIn: "உள்நுழை",
    account: "கணக்கு",
    orders: "ஆர்டர்கள்",
    trackOrder: "ஆர்டர் கண்காணி",
    helpCenter: "உதவி மையம்",
    home: "முகப்பு",
    deals: "சலுகைகள்",
    support: "உதவி",
    openNow: "இப்போது திறந்துள்ளது",
    closed: "மூடப்பட்டுள்ளது",
    subscribe: "சந்தா",
    subscribed: "சந்தா சேர்ந்தீர்கள்!",
    clearSearch: "தேடலை அழி",
    noProductsFound: "பொருட்கள் எதுவும் கிடைக்கவில்லை.",
    sort: "வரிசைப்படுத்து",
    shopByCategory: "வகை வாரியாக வாங்குக",
    featuredProducts: "சிறப்பு பொருட்கள்",
    shopNow: "இப்போது வாங்குக",
    buyNow: "உடனே வாங்குக",
    relatedProducts: "இவையும் உங்களுக்குப் பிடிக்கலாம்",
    collections: "தொகுப்புகள்",
  },
  te: {
    search: "వెతకండి",
    searchFor: "వెతకండి",
    cart: "కార్ట్",
    viewCart: "కార్ట్ చూడండి",
    categories: "వర్గాలు",
    allCategories: "అన్ని వర్గాలు",
    all: "అన్నీ",
    popular: "ప్రసిద్ధమైనవి",
    viewAll: "అన్నీ చూడండి",
    seeAll: "అన్నీ చూడండి",
    add: "జోడించు",
    addToCart: "కార్ట్‌లో జోడించు",
    checkout: "చెకౌట్",
    outOfStock: "స్టాక్ లేదు",
    soldOut: "అమ్ముడైంది",
    inStock: "అందుబాటులో ఉంది",
    wishlist: "విష్‌లిస్ట్",
    profile: "ప్రొఫైల్",
    signIn: "సైన్ ఇన్",
    account: "ఖాతా",
    orders: "ఆర్డర్లు",
    trackOrder: "ఆర్డర్ ట్రాక్ చేయండి",
    helpCenter: "సహాయ కేంద్రం",
    home: "హోమ్",
    deals: "ఆఫర్లు",
    support: "సహాయం",
    openNow: "ఇప్పుడు తెరిచి ఉంది",
    closed: "మూసివేయబడింది",
    subscribe: "సబ్‌స్క్రైబ్",
    subscribed: "సబ్‌స్క్రైబ్ అయ్యారు!",
    clearSearch: "శోధన క్లియర్ చేయండి",
    noProductsFound: "ఉత్పత్తులు ఏవీ కనుగొనబడలేదు.",
    sort: "క్రమబద్ధీకరించు",
    shopByCategory: "వర్గం వారీగా కొనండి",
    featuredProducts: "ప్రత్యేక ఉత్పత్తులు",
    shopNow: "ఇప్పుడే కొనండి",
    buyNow: "వెంటనే కొనండి",
    relatedProducts: "మీకు ఇవి కూడా నచ్చవచ్చు",
    collections: "కలెక్షన్లు",
  },
  ml: {
    search: "തിരയുക",
    searchFor: "തിരയുക",
    cart: "കാർട്ട്",
    viewCart: "കാർട്ട് കാണുക",
    categories: "വിഭാഗങ്ങൾ",
    allCategories: "എല്ലാ വിഭാഗങ്ങളും",
    all: "എല്ലാം",
    popular: "ജനപ്രിയം",
    viewAll: "എല്ലാം കാണുക",
    seeAll: "എല്ലാം കാണുക",
    add: "ചേർക്കുക",
    addToCart: "കാർട്ടിലേക്ക് ചേർക്കുക",
    checkout: "ചെക്ക്ഔട്ട്",
    outOfStock: "സ്റ്റോക്കില്ല",
    soldOut: "വിറ്റുതീർന്നു",
    inStock: "ലഭ്യമാണ്",
    wishlist: "വിഷ്‌ലിസ്റ്റ്",
    profile: "പ്രൊഫൈൽ",
    signIn: "സൈൻ ഇൻ",
    account: "അക്കൗണ്ട്",
    orders: "ഓർഡറുകൾ",
    trackOrder: "ഓർഡർ ട്രാക്ക് ചെയ്യുക",
    helpCenter: "സഹായ കേന്ദ്രം",
    home: "ഹോം",
    deals: "ഓഫറുകൾ",
    support: "സഹായം",
    openNow: "ഇപ്പോൾ തുറന്നിരിക്കുന്നു",
    closed: "അടച്ചിരിക്കുന്നു",
    subscribe: "സബ്സ്ക്രൈബ്",
    subscribed: "സബ്സ്ക്രൈബ് ചെയ്തു!",
    clearSearch: "തിരയൽ മായ്ക്കുക",
    noProductsFound: "അനുയോജ്യമായ ഉൽപ്പന്നങ്ങൾ കണ്ടെത്തിയില്ല.",
    sort: "ക്രമീകരിക്കുക",
    shopByCategory: "വിഭാഗം അനുസരിച്ച് വാങ്ങുക",
    featuredProducts: "പ്രത്യേക ഉൽപ്പന്നങ്ങൾ",
    shopNow: "ഇപ്പോൾ വാങ്ങുക",
    buyNow: "ഉടൻ വാങ്ങുക",
    relatedProducts: "നിങ്ങൾക്ക് ഇവയും ഇഷ്ടപ്പെട്ടേക്കാം",
    collections: "ശേഖരങ്ങൾ",
  },
  mr: {
    search: "शोधा",
    searchFor: "शोधा",
    cart: "कार्ट",
    viewCart: "कार्ट पहा",
    categories: "श्रेण्या",
    allCategories: "सर्व श्रेण्या",
    all: "सर्व",
    popular: "लोकप्रिय",
    viewAll: "सर्व पहा",
    seeAll: "सर्व पहा",
    add: "जोडा",
    addToCart: "कार्टमध्ये जोडा",
    checkout: "चेकआउट",
    outOfStock: "स्टॉक संपला",
    soldOut: "विकले गेले",
    inStock: "उपलब्ध",
    wishlist: "आवडते",
    profile: "प्रोफाइल",
    signIn: "साइन इन",
    account: "खाते",
    orders: "ऑर्डर",
    trackOrder: "ऑर्डर ट्रॅक करा",
    helpCenter: "मदत केंद्र",
    home: "मुख्यपृष्ठ",
    deals: "ऑफर्स",
    support: "मदत",
    openNow: "आता सुरू आहे",
    closed: "बंद आहे",
    subscribe: "सदस्यता घ्या",
    subscribed: "सदस्य झालात!",
    clearSearch: "शोध साफ करा",
    noProductsFound: "कोणतेही उत्पादन सापडले नाही. दुसरा शब्द वापरून पहा.",
    sort: "क्रमवारी लावा",
    shopByCategory: "श्रेणीनुसार खरेदी करा",
    featuredProducts: "विशेष उत्पादने",
    shopNow: "आता खरेदी करा",
    buyNow: "त्वरित खरेदी करा",
    relatedProducts: "तुम्हाला हे देखील आवडू शकते",
    collections: "संग्रह",
  },
  bn: {
    search: "অনুসন্ধান",
    searchFor: "খুঁজুন",
    cart: "কার্ট",
    viewCart: "কার্ট দেখুন",
    categories: "বিভাগসমূহ",
    allCategories: "সব বিভাগ",
    all: "সব",
    popular: "জনপ্রিয়",
    viewAll: "সব দেখুন",
    seeAll: "সব দেখুন",
    add: "যোগ করুন",
    addToCart: "কার্টে যোগ করুন",
    checkout: "চেকআউট",
    outOfStock: "স্টক শেষ",
    soldOut: "বিক্রি হয়ে গেছে",
    inStock: "স্টকে আছে",
    wishlist: "পছন্দের তালিকা",
    profile: "প্রোফাইল",
    signIn: "সাইন ইন",
    account: "অ্যাকাউন্ট",
    orders: "অর্ডারসমূহ",
    trackOrder: "অর্ডার ট্র্যাক করুন",
    helpCenter: "সহায়তা কেন্দ্র",
    home: "হোম",
    deals: "অফার",
    support: "সহায়তা",
    openNow: "এখন খোলা",
    closed: "বন্ধ",
    subscribe: "সাবস্ক্রাইব",
    subscribed: "সাবস্ক্রাইব হয়েছে!",
    clearSearch: "খোঁজ মুছুন",
    noProductsFound: "কোনো পণ্য পাওয়া যায়নি। অন্য শব্দ দিয়ে চেষ্টা করুন।",
    sort: "সাজান",
    shopByCategory: "বিভাগ অনুযায়ী কিনুন",
    featuredProducts: "বিশেষ পণ্য",
    shopNow: "এখনই কিনুন",
    buyNow: "তাত্ক্ষণিক কিনুন",
    relatedProducts: "আপনার এগুলোও পছন্দ হতে পারে",
    collections: "কালেকশন",
  },
  gu: {
    search: "શોધો",
    searchFor: "શોધો",
    cart: "કાર્ટ",
    viewCart: "કાર્ટ જુઓ",
    categories: "શ્રેણીઓ",
    allCategories: "બધી શ્રેણીઓ",
    all: "બધું",
    popular: "લોકપ્રિય",
    viewAll: "બધું જુઓ",
    seeAll: "બધું જુઓ",
    add: "ઉમેરો",
    addToCart: "કાર્ટમાં ઉમેરો",
    checkout: "ચેકઆઉટ",
    outOfStock: "સ્ટોકમાં નથી",
    soldOut: "વેચાઈ ગયું",
    inStock: "ઉપલબ્ધ",
    wishlist: "પસંદગી",
    profile: "પ્રોફાઇલ",
    signIn: "સાઇન ઇન",
    account: "ખાતું",
    orders: "ઓર્ડર",
    trackOrder: "ઓર્ડર ટ્રેક કરો",
    helpCenter: "મદદ કેન્દ્ર",
    home: "હોમ",
    deals: "ઓફર્સ",
    support: "મદદ",
    openNow: "હમણાં ખુલ્લું છે",
    closed: "બંધ છે",
    subscribe: "સબ્સ્ક્રાઇબ કરો",
    subscribed: "સબ્સ્ક્રાઇબ થયું!",
    clearSearch: "શોધ સાફ કરો",
    noProductsFound: "કોઈ ઉત્પાદન મળ્યું નથી. બીજો શબ્દ અજમાવો.",
    sort: "ક્રમમાં ગોઠવો",
    shopByCategory: "શ્રેણી મુજબ ખરીદો",
    featuredProducts: "ખાસ ઉત્પાદનો",
    shopNow: "હમણાં ખરીદો",
    buyNow: "તરત ખરીદો",
    relatedProducts: "તમને આ પણ પસંદ આવી શકે",
    collections: "કલેક્શન",
  },
  ar: {
    search: "بحث",
    searchFor: "ابحث عن",
    cart: "السلة",
    viewCart: "عرض السلة",
    categories: "الفئات",
    allCategories: "جميع الفئات",
    all: "الكل",
    popular: "الأكثر رواجاً",
    viewAll: "عرض الكل",
    seeAll: "عرض الكل",
    add: "إضافة",
    addToCart: "أضف إلى السلة",
    checkout: "إتمام الطلب",
    outOfStock: "نفد المخزون",
    soldOut: "تم البيع",
    inStock: "متوفر",
    wishlist: "المفضلة",
    profile: "الملف الشخصي",
    signIn: "تسجيل الدخول",
    account: "الحساب",
    orders: "الطلبات",
    trackOrder: "تتبع الطلب",
    helpCenter: "مركز المساعدة",
    home: "الرئيسية",
    deals: "العروض",
    support: "الدعم",
    openNow: "مفتوح الآن",
    closed: "مغلق",
    subscribe: "اشترك",
    subscribed: "تم الاشتراك!",
    clearSearch: "مسح البحث",
    noProductsFound: "لم يتم العثور على منتجات مطابقة. جرب كلمة أخرى.",
    sort: "ترتيب",
    shopByCategory: "تسوّق حسب الفئة",
    featuredProducts: "منتجات مميزة",
    shopNow: "تسوّق الآن",
    buyNow: "اشترِ الآن",
    relatedProducts: "قد يعجبك أيضاً",
    collections: "المجموعات",
  },
  fr: {
    search: "Rechercher",
    searchFor: "Rechercher",
    cart: "Panier",
    viewCart: "Voir le panier",
    categories: "Catégories",
    allCategories: "Toutes les catégories",
    all: "Tout",
    popular: "Populaire",
    viewAll: "Tout voir",
    seeAll: "Tout voir",
    add: "Ajouter",
    addToCart: "Ajouter au panier",
    checkout: "Commander",
    outOfStock: "Rupture de stock",
    soldOut: "Épuisé",
    inStock: "En stock",
    wishlist: "Favoris",
    profile: "Profil",
    signIn: "Connexion",
    account: "Compte",
    orders: "Commandes",
    trackOrder: "Suivre la commande",
    helpCenter: "Centre d'aide",
    home: "Accueil",
    deals: "Offres",
    support: "Support",
    openNow: "Ouvert",
    closed: "Fermé",
    subscribe: "S'abonner",
    subscribed: "Abonné !",
    clearSearch: "Effacer la recherche",
    noProductsFound: "Aucun produit correspondant. Essayez un autre mot-clé.",
    sort: "Trier",
    shopByCategory: "Parcourir par catégorie",
    featuredProducts: "Produits vedettes",
    shopNow: "Acheter",
    buyNow: "Acheter maintenant",
    relatedProducts: "Vous aimerez aussi",
    collections: "Collections",
  },
  es: {
    search: "Buscar",
    searchFor: "Buscar",
    cart: "Carrito",
    viewCart: "Ver carrito",
    categories: "Categorías",
    allCategories: "Todas las categorías",
    all: "Todo",
    popular: "Popular",
    viewAll: "Ver todo",
    seeAll: "Ver todo",
    add: "Añadir",
    addToCart: "Añadir al carrito",
    checkout: "Finalizar compra",
    outOfStock: "Agotado",
    soldOut: "Agotado",
    inStock: "En stock",
    wishlist: "Favoritos",
    profile: "Perfil",
    signIn: "Iniciar sesión",
    account: "Cuenta",
    orders: "Pedidos",
    trackOrder: "Rastrear pedido",
    helpCenter: "Centro de ayuda",
    home: "Inicio",
    deals: "Ofertas",
    support: "Soporte",
    openNow: "Abierto ahora",
    closed: "Cerrado",
    subscribe: "Suscribirse",
    subscribed: "¡Suscrito!",
    clearSearch: "Limpiar búsqueda",
    noProductsFound: "No se encontraron productos. Prueba otra palabra.",
    sort: "Ordenar",
    shopByCategory: "Comprar por categoría",
    featuredProducts: "Productos destacados",
    shopNow: "Comprar ahora",
    buyNow: "Comprar ya",
    relatedProducts: "También te puede gustar",
    collections: "Colecciones",
  },
  de: {
    search: "Suchen",
    searchFor: "Suchen nach",
    cart: "Warenkorb",
    viewCart: "Warenkorb ansehen",
    categories: "Kategorien",
    allCategories: "Alle Kategorien",
    all: "Alle",
    popular: "Beliebt",
    viewAll: "Alle anzeigen",
    seeAll: "Alle anzeigen",
    add: "Hinzufügen",
    addToCart: "In den Warenkorb",
    checkout: "Zur Kasse",
    outOfStock: "Nicht auf Lager",
    soldOut: "Ausverkauft",
    inStock: "Auf Lager",
    wishlist: "Wunschliste",
    profile: "Profil",
    signIn: "Anmelden",
    account: "Konto",
    orders: "Bestellungen",
    trackOrder: "Bestellung verfolgen",
    helpCenter: "Hilfecenter",
    home: "Startseite",
    deals: "Angebote",
    support: "Support",
    openNow: "Jetzt geöffnet",
    closed: "Geschlossen",
    subscribe: "Abonnieren",
    subscribed: "Abonniert!",
    clearSearch: "Suche löschen",
    noProductsFound: "Keine passenden Produkte gefunden. Versuche ein anderes Wort.",
    sort: "Sortieren",
    shopByCategory: "Nach Kategorie einkaufen",
    featuredProducts: "Empfohlene Produkte",
    shopNow: "Jetzt einkaufen",
    buyNow: "Sofort kaufen",
    relatedProducts: "Das könnte dir auch gefallen",
    collections: "Kollektionen",
  },
  pt: {
    search: "Pesquisar",
    searchFor: "Pesquisar por",
    cart: "Carrinho",
    viewCart: "Ver carrinho",
    categories: "Categorias",
    allCategories: "Todas as categorias",
    all: "Todos",
    popular: "Populares",
    viewAll: "Ver tudo",
    seeAll: "Ver tudo",
    add: "Adicionar",
    addToCart: "Adicionar ao carrinho",
    checkout: "Finalizar",
    outOfStock: "Sem estoque",
    soldOut: "Esgotado",
    inStock: "Em estoque",
    wishlist: "Favoritos",
    profile: "Perfil",
    signIn: "Entrar",
    account: "Conta",
    orders: "Pedidos",
    trackOrder: "Rastrear pedido",
    helpCenter: "Central de ajuda",
    home: "Início",
    deals: "Ofertas",
    support: "Suporte",
    openNow: "Aberto agora",
    closed: "Fechado",
    subscribe: "Inscrever-se",
    subscribed: "Inscrito!",
    clearSearch: "Limpar pesquisa",
    noProductsFound: "Nenhum produto encontrado. Tente outra palavra.",
    sort: "Ordenar",
    shopByCategory: "Comprar por categoria",
    featuredProducts: "Produtos em destaque",
    shopNow: "Comprar agora",
    buyNow: "Comprar já",
    relatedProducts: "Você também pode gostar",
    collections: "Coleções",
  },
  tr: {
    search: "Ara",
    searchFor: "Ara",
    cart: "Sepet",
    viewCart: "Sepeti Gör",
    categories: "Kategoriler",
    allCategories: "Tüm kategoriler",
    all: "Tümü",
    popular: "Popüler",
    viewAll: "Tümünü Gör",
    seeAll: "Tümünü Gör",
    add: "Ekle",
    addToCart: "Sepete Ekle",
    checkout: "Ödeme",
    outOfStock: "Stokta Yok",
    soldOut: "Tükendi",
    inStock: "Stokta Var",
    wishlist: "Favoriler",
    profile: "Profil",
    signIn: "Giriş Yap",
    account: "Hesap",
    orders: "Siparişler",
    trackOrder: "Sipariş Takibi",
    helpCenter: "Yardım Merkezi",
    home: "Ana Sayfa",
    deals: "Fırsatlar",
    support: "Destek",
    openNow: "Şimdi Açık",
    closed: "Kapalı",
    subscribe: "Abone Ol",
    subscribed: "Abone Olundu!",
    clearSearch: "Aramayı temizle",
    noProductsFound: "Eşleşen ürün bulunamadı. Başka bir kelime deneyin.",
    sort: "Sırala",
    shopByCategory: "Kategoriye Göre Alışveriş",
    featuredProducts: "Öne Çıkan Ürünler",
    shopNow: "Alışverişe Başla",
    buyNow: "Hemen Al",
    relatedProducts: "Bunları da beğenebilirsiniz",
    collections: "Koleksiyonlar",
  },
};

const runtimeCustomTranslations: Record<string, Record<string, string>> = {};

export function registerStorefrontCustomTranslations(
  languages?: StorefrontLanguageMeta[] | null,
): void {
  if (!Array.isArray(languages)) return;
  for (const lang of languages) {
    if (!lang?.code || !lang.translations || typeof lang.translations !== "object") continue;
    const code = normalizeLanguageCode(lang.code);
    runtimeCustomTranslations[code] = { ...lang.translations };
  }
}

export function tStorefront(
  lang: string | undefined,
  key: StorefrontTextKey,
  customTranslations?: Record<string, string> | null,
): string {
  const code = normalizeLanguageCode(lang);
  const englishLabel = TRANSLATIONS.en[key];
  const mergedCustom = customTranslations ?? runtimeCustomTranslations[code];
  if (mergedCustom && typeof mergedCustom === "object") {
    const byKey = mergedCustom[key];
    if (typeof byKey === "string" && byKey.trim()) return byKey.trim();
    const byLabel = mergedCustom[englishLabel];
    if (typeof byLabel === "string" && byLabel.trim()) return byLabel.trim();
  }
  return TRANSLATIONS[code]?.[key] ?? englishLabel;
}

export function localizeProductName(
  item: {
    name: string;
    variant_parent_name?: string | null;
    translations?: Record<string, { name?: string; description?: string }> | null;
    details?: unknown;
  },
  lang?: string,
  preferParentName = false,
): string {
  const code = normalizeLanguageCode(lang);
  const fallback = (preferParentName && item.variant_parent_name) || item.name;
  if (code === "en") return fallback;

  const direct = item.translations?.[code]?.name;
  if (typeof direct === "string" && direct.trim()) return direct.trim();

  if (item.details) {
    let detailsObj: Record<string, unknown> | null = null;
    if (typeof item.details === "string") {
      try {
        const parsed = JSON.parse(item.details);
        if (parsed && typeof parsed === "object") detailsObj = parsed as Record<string, unknown>;
      } catch {
        detailsObj = null;
      }
    } else if (typeof item.details === "object") {
      detailsObj = item.details as Record<string, unknown>;
    }
    const translations = detailsObj?.translations as Record<string, { name?: string }> | undefined;
    const nested = translations?.[code]?.name;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }

  return fallback;
}
