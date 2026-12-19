"use client";

import {
  AlertTriangle,
  Apple,
  ArrowLeft,
  ArrowRight,
  Baby,
  Ban,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Cookie,
  CupSoda,
  Eye,
  EyeOff,
  Flame,
  Gem,
  Heart,
  Home,
  LayoutGrid,
  MapPin,
  Mic,
  Minus,
  Moon,
  Package,
  Pill,
  Plus,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  ShoppingCart,
  Smartphone,
  Star,
  Sun,
  Tag,
  Trash2,
  Truck,
  User,
  Utensils,
  Watch,
  X,
  Zap,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveAppearanceClasses } from "../lib/storefront-appearance";
import { resolveCollectionsWithProducts, type StorefrontCollectionInput } from "../lib/storefront-collections";
import {
  countryFlagEmoji,
  formatStorefrontCardPrice,
  localizeProductName,
  normalizeLanguageCode,
  toFallbackLanguageMeta,
  tStorefront,
  type StorefrontCurrencyMeta,
  type StorefrontLanguageMeta,
} from "../lib/storefront-i18n";
import { AnimatedSearchPlaceholder } from "./animated-search-placeholder";
import { InstamartProductPeekModal, isMobileViewport } from "./instamart-product-peek-modal";
import { filterActiveBanners, StorefrontBanners } from "./storefront-banners";
import { StorefrontProductDetailView } from "./storefront-product-detail-view";
import { getTazaCategoryTileStyle, ZeptoCategoryIcon } from "./zepto-category-icons";

const BRAND_ORANGE = "#f26b21";
const BRAND_ORANGE_CTA = "#c84a0a";
const BRAND_ORANGE_TEXT = "#c2410c";
const BRAND_GREEN = "#15803d";

export interface DefaultThemeProduct {
  id: string;
  slug?: string | null;
  sku?: string | null;
  name: string;
  selling_price_paise: number | null;
  mrp_paise?: number | null;
  category?: string | null;
  sub_category?: string | null;
  brand?: string | null;
  unit_short?: string | null;
  sold_by?: "unit" | "weight" | string | null;
  image?: string | null;
  gallery?: string[];
  on_hand?: number;
  available_qty?: number;
  track_stock?: boolean;
  is_available?: boolean;
  in_stock?: boolean;
  is_popular?: boolean;
  description?: string | null;
  details?: Record<string, unknown> | string | null;
  variant_group_id?: string | null;
  variant_label?: string | null;
  variant_parent_name?: string | null;
  variants?: DefaultThemeProduct[];
  fashion_enabled?: boolean;
  combo_components?: Array<{
    store_item_id?: string;
    sku?: string;
    name?: string;
    item_name?: string;
    title?: string;
    qty?: number;
    quantity?: number;
    unit?: string;
  }> | null;
  translations?: Record<string, { name?: string; description?: string }> | null;
  is_returnable?: boolean;
  return_window_days?: number | null;
}

export interface DefaultThemeCategory {
  id?: string;
  name: string;
  image?: string | null;
  description?: string | null;
  count?: number;
}

export interface DefaultThemeSubcategory {
  id?: string;
  parent_id?: string | null;
  parent_name?: string | null;
  name: string;
  image?: string | null;
  description?: string | null;
}

export interface DefaultThemeBanner {
  id: string;
  badge?: string;
  badgeText?: string;
  title: string;
  subtitle?: string;
  ctaLabel?: string;
  ctaText?: string;
  ctaHref?: string;
  ctaLink?: string;
  ctaStyle?: "solid" | "outline" | "pill_light" | "pill_dark";
  placement?: string;
  animation?: "none" | "fade_up" | "slide_left" | "zoom_in" | "ken_burns";
  align?: "left" | "center" | "right";
  overlayOpacity?: number;
  bgColor?: string;
  textColor?: string;
  imageUrl?: string;
  startsAt?: string;
  endsAt?: string;
  enabled?: boolean;
}

export interface DefaultThemeShelf {
  id: string;
  title: string;
  source: "popular" | "all" | "category" | "subcategory";
  filterValue?: string;
  enabled: boolean;
}

export interface DefaultThemeBlock {
  id: string;
  type: string;
  title?: string;
  enabled?: boolean;
  sortOrder?: number;
  order?: number;
  collectionId?: string;
  config?: Record<string, unknown>;
}

export type DefaultSubView =
  | { kind: "home" }
  | { kind: "categories" }
  | { kind: "category_split"; category: string; subcategory: string }
  | { kind: "shelf"; title: string; items: DefaultThemeProduct[] }
  | { kind: "product"; productId: string }
  | { kind: "wishlist" };

export interface DefaultStorefrontThemeProps {
  storeName: string;
  logoUrl?: string | null;
  primaryColor: string;
  darkMode: boolean;
  onlineSettings?: any;
  deliveryAddressLabel: string;
  deliveryEtaLabel?: string;
  storeOpenNow?: boolean;
  storeHoursText?: string;
  minOrderRupees?: number;
  showStoreNameInHeader?: boolean;
  topLeftDisplay?: "logo_only" | "logo_and_name" | "name_only";
  searchPlaceholderTerms?: string;
  searchPlaceholderTransition?: "fade" | "slide" | "typewriter";
  voiceSearchEnabled?: boolean;
  showCategoryImages: boolean;
  showBanners: boolean;
  bannerLayout?: string;
  showCollections?: boolean;
  collections?: StorefrontCollectionInput[];
  blocks?: DefaultThemeBlock[];
  showMrpStrike?: boolean;
  showDiscountBadge?: boolean;
  showQuickViewModal?: boolean;
  showWishlist?: boolean;
  showSearchBar?: boolean;
  showSortDropdown?: boolean;
  showStoreStatusBadge?: boolean;
  enableDarkModeToggle?: boolean;
  onToggleDarkMode?: () => void;
  imageAspectRatio?: "square" | "portrait" | "landscape";
  imageFit?: "cover" | "contain";
  contentWidth?: "compact" | "standard" | "wide" | "full";
  surfaceStyle?: "clean" | "tinted" | "high-contrast";
  topBarStyle?: "light" | "dark" | "branded" | "glass";
  menuCardsStyle?: "flat" | "bordered" | "elevated" | "glass";
  headerShadow?: "none" | "subtle" | "elevated" | boolean;
  hasCustomPageBackground?: boolean;
  stickyHeader?: boolean;
  pageBgMode?: "clean" | "tinted" | "warm";
  cornerStyle?: "sharp" | "rounded" | "soft" | "pill";
  showLanguageSwitcher?: boolean;
  enabledLanguages?: string[];
  availableLanguages?: StorefrontLanguageMeta[];
  currencyMeta?: StorefrontCurrencyMeta | null;
  currentLanguage?: string;
  onChangeLanguage?: (lang: string) => void;
  lowStockThreshold?: number;
  autoHideOutOfStock?: "hide" | "mark" | boolean;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  showFooter?: boolean;
  isSignedIn: boolean;
  customerName?: string;
  products: DefaultThemeProduct[];
  categories: DefaultThemeCategory[];
  subcategories: DefaultThemeSubcategory[];
  banners: DefaultThemeBanner[];
  homeShelves?: DefaultThemeShelf[];
  cart: Record<string, number>;
  wishlistIds: string[];
  subView: DefaultSubView;
  onChangeSubView: (next: DefaultSubView) => void;
  onAddToCart: (item: DefaultThemeProduct) => void;
  onUpdateCartQty: (itemId: string, delta: number) => void;
  onToggleWishlist: (itemId: string) => void;
  onOpenAddressModal: () => void;
  onOpenAuthModal: () => void;
  onOpenOrders?: () => void;
  ordersCount?: number;
  onOpenCart: () => void;
  onOpenVoiceAgent?: () => void;
  tryonEnabled?: boolean;
  onOpenTryOn?: (item: DefaultThemeProduct) => void;
  onSelectFashionSize?: (item: DefaultThemeProduct) => void;
  onOpenVariantPicker?: (group: {
    parentName: string;
    category?: string | null;
    image?: string | null;
    variants: DefaultThemeProduct[];
    selectedVariantId?: string;
  }) => void;
  formatMoney: (paise: number | null | undefined) => string;
}

function getCategoryIcon(name: string) {
  const n = name.toLowerCase();
  if (n === "all") return LayoutGrid;
  if (n.includes("fruit") || n.includes("veg") || n.includes("fresh") || n.includes("produce") || n.includes("organic")) return Apple;
  if (n.includes("grocery") || n.includes("staple") || n.includes("grain") || n.includes("wheat") || n.includes("rice") || n.includes("atta") || n.includes("dal") || n.includes("spice") || n.includes("oil")) return ShoppingBasket;
  if (n.includes("tea") || n.includes("coffee") || n.includes("roast") || n.includes("latte") || n.includes("brew")) return Coffee;
  if (n.includes("drink") || n.includes("drik") || n.includes("juice") || n.includes("beverage") || n.includes("milk") || n.includes("dairy") || n.includes("water") || n.includes("soda")) return CupSoda;
  if (n.includes("snack") || n.includes("biscuit") || n.includes("sweet") || n.includes("chocolate") || n.includes("bakery") || n.includes("cake") || n.includes("cookie")) return Cookie;
  if (n.includes("food") || n.includes("meal") || n.includes("cafe") || n.includes("kitchen") || n.includes("burger")) return Utensils;
  if (n.includes("pharma") || n.includes("health") || n.includes("med") || n.includes("wellness") || n.includes("vitamin")) return Pill;
  if (n.includes("fashion") || n.includes("apparel") || n.includes("cloth") || n.includes("outerwear") || n.includes("wear") || n.includes("shirt") || n.includes("mens") || n.includes("women") || n.includes("denim") || n.includes("garment")) return Shirt;
  if (n.includes("watch") || n.includes("jewel") || n.includes("accessor") || n.includes("eyewear") || n.includes("sunglass")) return Watch;
  if (n.includes("beauty") || n.includes("cosmetic") || n.includes("skin") || n.includes("makeup") || n.includes("groom") || n.includes("perfume") || n.includes("hair")) return Gem;
  if (n.includes("elec") || n.includes("mobile") || n.includes("gadget") || n.includes("phone") || n.includes("audio") || n.includes("tech") || n.includes("laptop")) return Smartphone;
  if (n.includes("book") || n.includes("stationery") || n.includes("office") || n.includes("school") || n.includes("paper")) return BookOpen;
  if (n.includes("kid") || n.includes("toy") || n.includes("baby") || n.includes("diaper")) return Baby;
  if (n.includes("home") || n.includes("clean") || n.includes("care") || n.includes("decor") || n.includes("living") || n.includes("household")) return Home;
  return ShoppingBag;
}

/** Crisp 22px Zepto-style geometric category icons for the desktop header category strip */
function ZeptoDesktopCategoryIcon({
  name,
  active,
  darkMode,
  accentColor = BRAND_ORANGE,
}: {
  name: string;
  active: boolean;
  darkMode: boolean;
  accentColor?: string;
}) {
  const n = name.toLowerCase().trim();
  const stroke = active
    ? darkMode
      ? "#fb923c"
      : accentColor
    : darkMode
      ? "#94a3b8"
      : "#4b5563";
  const fillSoft = active
    ? darkMode
      ? "rgba(251,146,60,0.22)"
      : "rgba(242,107,33,0.14)"
    : darkMode
      ? "rgba(148,163,184,0.12)"
      : "rgba(75,85,99,0.08)";
  const iconCls = "hidden md:inline-block size-[22px] shrink-0 transition-transform duration-150 group-hover:scale-105";

  // 1. "All" — Zepto shopping bag with center heart
  if (n === "all") {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M5 8.5A1.75 1.75 0 0 1 6.75 6.75h10.5A1.75 1.75 0 0 1 19 8.5l.75 9.75a2.25 2.25 0 0 1-2.24 2.42H6.49a2.25 2.25 0 0 1-2.24-2.42L5 8.5Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M9 6.75V5.75a3 3 0 0 1 6 0v1" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path
          d="M12 16.4s-2.75-1.6-2.75-3.45a1.55 1.55 0 0 1 2.75-.95 1.55 1.55 0 0 1 2.75.95c0 1.85-2.75 3.45-2.75 3.45Z"
          fill={stroke}
        />
      </svg>
    );
  }

  // 2. Cafe / Coffee / Tea — Zepto takeaway coffee cup with lid & sleeve
  if (n.includes("cafe") || n.includes("coffee") || n.includes("tea") || n.includes("brew")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M6.5 8h11l-1.15 11.2a1.75 1.75 0 0 1-1.74 1.55H9.39a1.75 1.75 0 0 1-1.74-1.55L6.5 8Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M5.25 8h13.5l-.85-2.75a1 1 0 0 0-.95-.7H7.05a1 1 0 0 0-.95.7L5.25 8Z" stroke={stroke} strokeWidth="1.75" strokeLinejoin="round" />
        <path d="M7.2 12.25h9.6M7.65 16h8.7" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="12" cy="14.1" r="1.2" fill={stroke} />
      </svg>
    );
  }

  // 3. Cool Drinks / Cold Drinks / Soda — Chilled soda can with pull tab & fizz
  if (n.includes("cool") || n.includes("cold") || n.includes("drik") || n.includes("soda") || n.includes("cola") || n.includes("fizz")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M8.25 5.5h7.5l1.25 2v11.25a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V7.5l1.25-2Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M9.75 3.5h4.5M12 3.5v2" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path d="M7 9.5h10M7 16.5h10" stroke={stroke} strokeWidth="1.4" />
        <path d="m10 14.5 4-3" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="10.2" cy="11.6" r="0.9" fill={stroke} />
        <circle cx="13.8" cy="14.4" r="0.9" fill={stroke} />
      </svg>
    );
  }

  // 4. Beverages — Iced tumbler with straw & ice cubes
  if (n.includes("beverage") || n.includes("mocktail") || n.includes("shake") || n.includes("smoothie")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path d="M14.75 3 13 8" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path d="M14.75 3H17.5" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path
          d="M6.75 8h10.5l-1.3 11.1a1.75 1.75 0 0 1-1.74 1.55H9.79a1.75 1.75 0 0 1-1.74-1.55L6.75 8Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M5.75 8h12.5" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <rect x="9.25" y="11.5" width="3" height="3" rx="0.6" stroke={stroke} strokeWidth="1.35" />
        <rect x="12.5" y="14.2" width="2.6" height="2.6" rx="0.6" stroke={stroke} strokeWidth="1.35" />
      </svg>
    );
  }

  // 5. Drinks / Juices / Water — Refreshment bottle with droplet
  if (n.includes("drink") || n.includes("juice") || n.includes("water")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path d="M9.75 3.25h4.5v2.25h-4.5V3.25Z" stroke={stroke} strokeWidth="1.65" strokeLinejoin="round" />
        <path
          d="M10.25 5.5v2L7.75 10v8.75a2 2 0 0 0 2 2h4.5a2 2 0 0 0 2-2V10l-2.5-2.5v-2"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M12 11.75c1.1 1.35 1.75 2.2 1.75 3.1a1.75 1.75 0 1 1-3.5 0c0-.9.65-1.75 1.75-3.1Z"
          fill={stroke}
        />
      </svg>
    );
  }

  // 6. Home / Living / Decor / Furniture — Zepto modern table lamp
  if (n.includes("home") || n.includes("living") || n.includes("decor") || n.includes("furniture") || n.includes("clean") || n.includes("household")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M7.5 5.25h9l2.25 7.5H5.25l2.25-7.5Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M12 12.75v6.5" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path d="M8.5 19.25h7" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path d="M15 12.75v2.75" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="15" cy="16" r="0.85" fill={stroke} />
      </svg>
    );
  }

  // 7. Toys / Kids / Baby — Playful cute teddy/toy icon matching Zepto Toys
  if (n.includes("toy") || n.includes("kid") || n.includes("baby")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <circle cx="7.25" cy="7.5" r="2.25" fill={fillSoft} stroke={stroke} strokeWidth="1.7" />
        <circle cx="16.75" cy="7.5" r="2.25" fill={fillSoft} stroke={stroke} strokeWidth="1.7" />
        <circle cx="12" cy="12.75" r="6.5" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
        <circle cx="9.75" cy="11.75" r="0.95" fill={stroke} />
        <circle cx="14.25" cy="11.75" r="0.95" fill={stroke} />
        <path d="M10.25 15c.5.6 1.1.9 1.75.9s1.25-.3 1.75-.9" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  // 8. Fresh / Fruits / Vegetables — Zepto crisp apple with angled leaf
  if (n.includes("fresh") || n.includes("fruit") || n.includes("veg") || n.includes("produce") || n.includes("organic")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M12 7.75c-3.75 0-6.5 2.7-6.5 6.3 0 3.55 2.55 6.2 6.5 6.2s6.5-2.65 6.5-6.2c0-3.6-2.75-6.3-6.5-6.3Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
        />
        <path d="M12 7.75V4.5c0-.95.75-1.5 1.8-1.5" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path d="M12.2 6.6c1.9-1.7 4-1.65 4.8-.45-1.3 1.25-2.9 1.35-4.8.45Z" fill={stroke} />
      </svg>
    );
  }

  // 9. Mobiles / Phones — Zepto smartphone icon
  if (n.includes("mobile") || n.includes("phone") || n.includes("smartphone")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <rect x="7" y="3.25" width="10" height="17.5" rx="2.3" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
        <path d="M10.25 6.25h3.5" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="12" cy="17.75" r="0.95" fill={stroke} />
      </svg>
    );
  }

  // 10. Electronics / Audio / Gadgets — Zepto over-ear headphones icon
  if (n.includes("elec") || n.includes("audio") || n.includes("gadget") || n.includes("tech") || n.includes("appliance")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path d="M4.75 13.5v-1.25a7.25 7.25 0 0 1 14.5 0v1.25" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <rect x="4" y="13" width="3.75" height="6.25" rx="1.6" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
        <rect x="16.25" y="13" width="3.75" height="6.25" rx="1.6" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
      </svg>
    );
  }

  // 11. Beauty / Cosmetics / Personal Care — Zepto lipstick + brush duo
  if (n.includes("beauty") || n.includes("cosmetic") || n.includes("makeup") || n.includes("skin") || n.includes("personal") || n.includes("groom")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <rect x="5.5" y="11.5" width="5.5" height="8.5" rx="1.2" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
        <path d="M6.75 11.5V6.75L9.75 4.75v6.75" stroke={stroke} strokeWidth="1.75" strokeLinejoin="round" />
        <path d="M16.25 5v15" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path d="M14.5 5.25h3.5l-.6 3.5h-2.3l-.6-3.5Z" fill={fillSoft} stroke={stroke} strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    );
  }

  // 12. Fashion / Outerwear / Apparel / Clothing — Zepto collared shirt/jacket
  if (n.includes("outerwear") || n.includes("fashion") || n.includes("apparel") || n.includes("cloth") || n.includes("wear") || n.includes("shirt") || n.includes("jacket") || n.includes("denim")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M8.5 4.5 4.75 7 3 11.25l3.2 1.45 1.05-2.1v9.15h9.5V10.6l1.05 2.1 3.2-1.45L19.25 7 15.5 4.5a3.5 3.5 0 0 1-7 0Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M12 7.75v12" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" />
        <path d="M13.8 11.5h1.8" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  // 13. Pharmacy / Health / Medicine — Zepto medical kit bag with plus cross
  if (n.includes("pharma") || n.includes("health") || n.includes("med") || n.includes("wellness")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path d="M9.25 7V5.5a1.5 1.5 0 0 1 1.5-1.5h2.5a1.5 1.5 0 0 1 1.5 1.5V7" stroke={stroke} strokeWidth="1.75" />
        <rect x="4.25" y="7" width="15.5" height="12.5" rx="2.75" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
        <path d="M12 10.25v6M9 13.25h6" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }

  // 14. Dairy / Milk / Bread / Eggs / Bakery
  if (n.includes("dairy") || n.includes("milk") || n.includes("bread") || n.includes("egg") || n.includes("bakery")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M7.5 9.25 9.5 4.5h5l2 4.75v10a1.5 1.5 0 0 1-1.5 1.5H9a1.5 1.5 0 0 1-1.5-1.5v-10Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M7.5 9.25h9M10 14.25h4" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  // 15. Snacks / Biscuits / Sweets / Chocolates / Food
  if (n.includes("snack") || n.includes("biscuit") || n.includes("sweet") || n.includes("choc") || n.includes("munch") || n.includes("food") || n.includes("ice")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <circle cx="12" cy="12" r="7.75" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
        <circle cx="9.25" cy="10" r="1.05" fill={stroke} />
        <circle cx="14.5" cy="10.25" r="1.05" fill={stroke} />
        <circle cx="11.75" cy="14.75" r="1.15" fill={stroke} />
        <circle cx="15" cy="14.25" r="0.8" fill={stroke} />
      </svg>
    );
  }

  // 16. Groceries / Staples / Atta / Rice / Dal / Masala
  if (n.includes("general") || n.includes("grocer") || n.includes("essential") || n.includes("daily") || n.includes("atta") || n.includes("rice") || n.includes("masala") || n.includes("dal") || n.includes("staple")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M4.25 10h15.5l-1.45 8.2a1.75 1.75 0 0 1-1.72 1.45H7.42a1.75 1.75 0 0 1-1.72-1.45L4.25 10Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M3.25 10h17.5" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path d="M8.5 10 10.5 5.25M15.5 10l-2-4.75" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" />
        <path d="M10 13.5v2.75M14 13.5v2.75" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  // 17. Jewellery / Watches / Accessories
  if (n.includes("jewel") || n.includes("watch") || n.includes("accessor")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M6.5 5.25h11l3 4.5-8.5 9.5-8.5-9.5 3-4.5Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M3.5 9.75h17M9.5 5.25l-1 4.5 3.5 9.5 3.5-9.5-1-4.5" stroke={stroke} strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    );
  }

  // 18. Books / Stationery / Office
  if (n.includes("book") || n.includes("stationery") || n.includes("office")) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M4.5 5.5h5.75A2.25 2.25 0 0 1 12.5 7.75v11.5a1.75 1.75 0 0 0-1.75-1.75H4.5v-12Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M19.5 5.5h-5.75a2.25 2.25 0 0 0-2.25 2.25v11.5a1.75 1.75 0 0 1 1.75-1.75h6.25v-12Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // 19. Distinct deterministic fallback icon for any other category
  const hash = Array.from(n).reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 3;
  if (hash === 0) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M4.5 12.5V5.75A1.25 1.25 0 0 1 5.75 4.5h6.75l7 7-7 7-8-6Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <circle cx="8.75" cy="8.75" r="1.25" fill={stroke} />
      </svg>
    );
  }
  if (hash === 1) {
    return (
      <svg viewBox="0 0 24 24" className={iconCls} fill="none">
        <path
          d="M12 3.5 14.6 9l5.9.85-4.25 4.1 1 5.8L12 17l-5.25 2.75 1-5.8L3.5 9.85 9.4 9 12 3.5Z"
          fill={fillSoft}
          stroke={stroke}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={iconCls} fill="none">
      <rect x="4.25" y="4.25" width="6.75" height="6.75" rx="1.6" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
      <rect x="13" y="4.25" width="6.75" height="6.75" rx="1.6" stroke={stroke} strokeWidth="1.75" />
      <rect x="4.25" y="13" width="6.75" height="6.75" rx="1.6" stroke={stroke} strokeWidth="1.75" />
      <rect x="13" y="13" width="6.75" height="6.75" rx="1.6" fill={fillSoft} stroke={stroke} strokeWidth="1.75" />
    </svg>
  );
}

const ICON_BG_PALETTE = [
  "bg-[#fef1e8] text-[#c2410c]",
  "bg-[#ecfdf5] text-[#15803d]",
  "bg-amber-50 text-amber-700",
  "bg-emerald-50 text-emerald-700",
  "bg-orange-50 text-orange-700",
  "bg-lime-50 text-lime-700",
  "bg-teal-50 text-teal-700",
  "bg-slate-100 text-slate-700",
];

function parseDetails(raw: DefaultThemeProduct["details"]): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" ? raw : {};
}

/** Warm dot-grid category-aware placeholder matching Reference Image 3 (Light & Dark modes) */
function CategoryProductPlaceholder({
  categoryLabel,
  badgeLabel,
  darkMode,
  compact,
}: {
  categoryLabel: string;
  badgeLabel: string;
  darkMode: boolean;
  compact?: boolean;
}) {
  const Icon = getCategoryIcon(categoryLabel);
  const pillText = (badgeLabel || categoryLabel || "RETAIL ITEM").trim();
  return (
    <div
      className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-2"
      style={
        darkMode
          ? {
              backgroundColor: "#1B1714",
              backgroundImage:
                "radial-gradient(circle at 50% 48%, rgba(242,107,33,0.18) 0%, rgba(242,107,33,0.03) 56%, transparent 78%), radial-gradient(rgba(251,146,60,0.18) 1px, transparent 1px)",
              backgroundSize: "100% 100%, 12px 12px",
            }
          : {
              backgroundColor: "#FFF6EC",
              backgroundImage:
                "radial-gradient(circle at 50% 48%, rgba(242,107,33,0.16) 0%, rgba(254,241,232,0.22) 56%, transparent 78%), radial-gradient(rgba(234,88,12,0.16) 1px, transparent 1px)",
              backgroundSize: "100% 100%, 12px 12px",
            }
      }
    >
      <div
        className={`grid place-items-center rounded-2xl shadow-[0_6px_18px_-4px_rgba(242,107,33,0.18)] transition duration-300 group-hover:scale-105 ${
          compact ? "size-11" : "size-13"
        } ${
          darkMode
            ? "bg-[#26201B] border border-orange-500/20 text-[#FB923C]"
            : "bg-white text-[#F26B21]"
        }`}
      >
        <Icon className={compact ? "h-5 w-5 stroke-[1.8]" : "h-6 w-6 stroke-[1.8]"} />
      </div>
      {pillText ? (
        <span
          className={`mt-2 max-w-[90%] truncate rounded-full px-2 py-0.5 text-[8.5px] font-bold uppercase tracking-[0.08em] shadow-2xs ${
            darkMode
              ? "bg-[#26201B]/95 text-[#FDBA74] border border-orange-500/20"
              : "bg-white/95 text-[#7C2D12]"
          }`}
        >
          {pillText}
        </span>
      ) : null}
    </div>
  );
}

function CardProductImage({
  src,
  alt,
  darkMode,
  imageFit,
  categoryLabel,
  badgeLabel,
  compact,
  onFallbackChange,
}: {
  src?: string | null;
  alt: string;
  darkMode: boolean;
  imageFit: "cover" | "contain";
  categoryLabel: string;
  badgeLabel: string;
  compact?: boolean;
  onFallbackChange?: (isFallback: boolean) => void;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const onFallbackRef = useRef(onFallbackChange);
  onFallbackRef.current = onFallbackChange;

  const cleanSrc = typeof src === "string" && src.trim() ? src.trim() : null;
  const isFailed = !cleanSrc || failedSrc === cleanSrc;

  useEffect(() => {
    onFallbackRef.current?.(!cleanSrc);
  }, [cleanSrc]);

  if (isFailed) {
    return (
      <CategoryProductPlaceholder
        categoryLabel={categoryLabel}
        badgeLabel={badgeLabel}
        darkMode={darkMode}
        compact={compact}
      />
    );
  }

  return (
    <div className="relative h-full w-full">
      <img
        src={cleanSrc}
        alt={alt}
        loading="eager"
        decoding="async"
        onLoad={() => {
          onFallbackRef.current?.(false);
        }}
        onError={() => {
          setFailedSrc(cleanSrc);
          onFallbackRef.current?.(true);
        }}
        className={`h-full w-full transition-transform duration-300 group-hover:scale-105 ${
          imageFit === "cover"
            ? "object-cover"
            : `object-contain p-2 ${darkMode ? "" : "mix-blend-multiply"}`
        }`}
      />
    </div>
  );
}

interface FlyingItemData {
  id: number;
  image?: string | null;
  categoryLabel: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  accentColor: string;
}

/** Smooth parabolic Bezier flying orb that arcs from the product card and drops into the bottom Cart Pill */
function FlyingCartOrb({
  item,
  onComplete,
}: {
  item: FlyingItemData;
  onComplete: (id: number) => void;
}) {
  const orbRef = useRef<HTMLDivElement | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const el = orbRef.current;
    if (!el) return;

    const duration = 560;
    const startTime = performance.now();
    const { startX, startY, endX, endY } = item;
    // Parabolic arc control point: lifts slightly above the higher point so it visibly arcs & drops in!
    const ctrlX = startX + (endX - startX) * 0.45;
    const ctrlY = Math.min(startY, endY) - 96;

    let rafId = 0;
    const tick = (now: number) => {
      const rawT = Math.min(1, (now - startTime) / duration);
      // Cubic ease-in-out with brisk drop into the cart pill
      const t = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
      const inv = 1 - t;
      const x = inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX;
      const y = inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY;
      // Pop slightly larger at apex, then shrink smoothly as it drops inside the cart pill
      const scale = rawT < 0.25 ? 1 + rawT * 0.65 : 1.16 - ((rawT - 0.25) / 0.75) * 0.86;
      const rotate = rawT * 18;
      const opacity = rawT > 0.84 ? Math.max(0, 1 - (rawT - 0.84) / 0.16) : 1;

      el.style.transform = `translate3d(${x - 24}px, ${y - 24}px, 0) scale(${scale.toFixed(3)}) rotate(${rotate.toFixed(1)}deg)`;
      el.style.opacity = opacity.toFixed(3);

      if (rawT < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        window.dispatchEvent(new CustomEvent("selfx:cart-landed"));
        onCompleteRef.current(item.id);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [item]);

  const FallbackIcon = getCategoryIcon(item.categoryLabel);

  return (
    <div
      ref={orbRef}
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 z-[90] size-12 overflow-hidden rounded-full bg-white shadow-[0_12px_28px_rgba(242,107,33,0.45)] ring-2 ring-[#F26B21] will-change-transform"
      style={{
        transform: `translate3d(${item.startX - 24}px, ${item.startY - 24}px, 0)`,
      }}
    >
      {item.image ? (
        <img src={item.image} alt="" className="h-full w-full object-cover" />
      ) : (
        <div
          className="grid h-full w-full place-items-center text-white"
          style={{ backgroundColor: item.accentColor }}
        >
          <FallbackIcon size={20} strokeWidth={2.2} />
        </div>
      )}
    </div>
  );
}

export function DefaultStorefrontTheme(props: DefaultStorefrontThemeProps) {
  const {
    storeName,
    logoUrl,
    primaryColor,
    darkMode,
    onlineSettings,
    deliveryAddressLabel,
    storeOpenNow = true,
    showStoreNameInHeader = false,
    topLeftDisplay = "logo_only",
    searchPlaceholderTerms = "Milk, Atta, Rice, Snacks, Beverages",
    searchPlaceholderTransition = "fade",
    voiceSearchEnabled = true,
    showCategoryImages,
    showBanners,
    bannerLayout,
    showCollections,
    collections,
    blocks,
    showMrpStrike = true,
    showDiscountBadge = true,
    showQuickViewModal = true,
    showWishlist = true,
    showSearchBar = true,
    showSortDropdown = true,
    showStoreStatusBadge = false,
    enableDarkModeToggle = true,
    onToggleDarkMode,
    imageAspectRatio = "square",
    imageFit = "contain",
    contentWidth = "standard",
    surfaceStyle,
    topBarStyle,
    menuCardsStyle,
    headerShadow = "subtle",
    hasCustomPageBackground,
    stickyHeader = true,
    pageBgMode = "clean",
    cornerStyle = "rounded",
    showLanguageSwitcher = true,
    enabledLanguages = ["en", "hi", "kn", "ta", "te"],
    availableLanguages,
    currencyMeta,
    currentLanguage = "en",
    onChangeLanguage,
    lowStockThreshold = 0,
    autoHideOutOfStock = "mark",
    maintenanceMode = false,
    maintenanceMessage = "Our online store is currently undergoing scheduled maintenance. Please check back shortly.",
    isSignedIn,
    customerName,
    products,
    categories,
    subcategories,
    banners,
    homeShelves,
    cart,
    wishlistIds,
    subView,
    onChangeSubView,
    onAddToCart,
    onUpdateCartQty,
    onToggleWishlist,
    onOpenAddressModal,
    onOpenAuthModal,
    onOpenOrders,
    ordersCount = 0,
    onOpenCart,
    onOpenVoiceAgent,
    tryonEnabled = false,
    onOpenTryOn,
    onSelectFashionSize,
    onOpenVariantPicker,
    deliveryEtaLabel,
    formatMoney,
  } = props;

  const formatCardPrice = useCallback(
    (paise: number | null | undefined) =>
      currencyMeta ? formatStorefrontCardPrice(paise, currencyMeta) : formatMoney(paise ?? 0),
    [currencyMeta, formatMoney],
  );

  const langCode = normalizeLanguageCode(currentLanguage);
  const effectivePrimary = primaryColor?.trim() || BRAND_ORANGE;
  const effectiveCtaColor =
    !primaryColor?.trim() || primaryColor.trim().toLowerCase() === BRAND_ORANGE.toLowerCase()
      ? BRAND_ORANGE_CTA
      : `color-mix(in srgb, ${primaryColor.trim()} 84%, #000000)`;
  const addAccentColor = BRAND_GREEN;

  const appearance = resolveAppearanceClasses(
    {
      ...(onlineSettings?.appearance ?? {}),
      contentWidth: contentWidth ?? onlineSettings?.appearance?.contentWidth,
      surfaceStyle: surfaceStyle ?? onlineSettings?.appearance?.surfaceStyle,
      topBarStyle: topBarStyle ?? onlineSettings?.appearance?.topBarStyle,
      cornerStyle:
        cornerStyle === "soft"
          ? "rounded"
          : (cornerStyle ?? onlineSettings?.appearance?.cornerStyle),
      menuCardsStyle: menuCardsStyle ?? onlineSettings?.appearance?.menuCardsStyle,
      headerShadow: headerShadow ?? onlineSettings?.appearance?.headerShadow,
      imageAspectRatio: imageAspectRatio ?? onlineSettings?.appearance?.imageAspectRatio,
      imageFit: imageFit ?? onlineSettings?.appearance?.imageFit,
      showSearchBar,
      showSortDropdown,
      showStoreStatusBadge,
      enableDarkModeToggle,
    },
    onlineSettings?.branding,
    darkMode,
  );
  const hasCustomBg = hasCustomPageBackground ?? appearance.hasCustomPageBackground;

  const [searchQuery, setSearchQuery] = useState("");
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);
  const [cartBadgePop, setCartBadgePop] = useState(false);
  const [sortOrder, setSortOrder] = useState<"relevance" | "price_asc" | "price_desc" | "discount">("relevance");
  const [selectedVariantByGroup, setSelectedVariantByGroup] = useState<Record<string, string>>({});
  const [fallbackImageIds, setFallbackImageIds] = useState<Record<string, boolean>>({});
  const [flyingItems, setFlyingItems] = useState<FlyingItemData[]>([]);
  const [peekState, setPeekState] = useState<{
    product: DefaultThemeProduct;
    siblings: DefaultThemeProduct[];
  } | null>(null);
  const flySeqRef = useRef(0);
  const catRailRef = useRef<HTMLDivElement | null>(null);
  const cartPopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Customer product ratings persisted locally per store
  type ProductRatingEntry = { sum: number; count: number; userRating?: number };
  const ratingsStorageKey = useMemo(
    () => `selfx_product_ratings_${(storeName || "store").toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
    [storeName],
  );
  const [productRatings, setProductRatings] = useState<Record<string, ProductRatingEntry>>({});

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(ratingsStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, ProductRatingEntry>;
        if (parsed && typeof parsed === "object") setProductRatings(parsed);
      }
    } catch {
      // ignore storage errors
    }
  }, [ratingsStorageKey]);

  const handleRateProduct = (productId: string, stars: number) => {
    const clamped = Math.max(1, Math.min(5, Math.round(stars)));
    setProductRatings((prev) => {
      const cur = prev[productId] ?? { sum: 0, count: 0 };
      const nextEntry: ProductRatingEntry =
        typeof cur.userRating === "number"
          ? { sum: cur.sum - cur.userRating + clamped, count: Math.max(1, cur.count), userRating: clamped }
          : { sum: cur.sum + clamped, count: cur.count + 1, userRating: clamped };
      const next = { ...prev, [productId]: nextEntry };
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(ratingsStorageKey, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      return next;
    });
  };

  const getProductRating = (item: DefaultThemeProduct) => {
    const entry = productRatings[item.id];
    const details = parseDetails(item.details);
    const baseRating = typeof details.rating === "number" && Number.isFinite(details.rating) ? details.rating : 0;
    const baseCount =
      typeof details.rating_count === "number" && Number.isFinite(details.rating_count)
        ? details.rating_count
        : baseRating > 0
          ? 1
          : 0;
    const entrySum = typeof entry?.sum === "number" && Number.isFinite(entry.sum) ? entry.sum : 0;
    const entryCount = typeof entry?.count === "number" && Number.isFinite(entry.count) ? entry.count : 0;
    const totalSum = baseRating * baseCount + entrySum;
    const totalCount = baseCount + entryCount;
    const avg = totalCount > 0 ? totalSum / totalCount : 0;
    return { avg, count: totalCount, userRating: entry?.userRating ?? 0 };
  };

  const activeBanners = useMemo(
    () => filterActiveBanners(banners),
    [banners],
  );

  const totalCartCount = useMemo(
    () => Object.values(cart).reduce((sum, q) => sum + (q > 0 ? q : 0), 0),
    [cart],
  );

  const cartItemsList = useMemo(() => {
    const byId = new Map(products.map((p) => [p.id, p]));
    return Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => {
        const item = byId.get(id);
        return item ? { item, qty } : null;
      })
      .filter(Boolean) as { item: DefaultThemeProduct; qty: number }[];
  }, [cart, products]);

  function triggerAddAnimation(itemId: string) {
    setRecentlyAddedId(itemId);
    setCartBadgePop(true);
    if (cartPopTimerRef.current) clearTimeout(cartPopTimerRef.current);
    cartPopTimerRef.current = setTimeout(() => {
      setRecentlyAddedId(null);
      setCartBadgePop(false);
    }, 650);
  }

  function launchFlyToCart(
    sourceEl: HTMLElement | null | undefined,
    item: DefaultThemeProduct,
  ) {
    if (typeof window === "undefined") return;
    const cardMedia = sourceEl?.closest("[data-product-card-media]") as HTMLElement | null;
    const startRect = (cardMedia ?? sourceEl)?.getBoundingClientRect();
    const startX = startRect ? startRect.left + startRect.width / 2 : window.innerWidth / 2;
    const startY = startRect ? startRect.top + startRect.height / 2 : window.innerHeight / 2;

    const pillEl = Array.from(document.querySelectorAll('[data-cart-pill="true"]')).find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }) as HTMLElement | undefined;
    const pillRect = pillEl?.getBoundingClientRect();
    const isMobileViewport = window.innerWidth < 768;
    const endX = pillRect
      ? pillRect.left + pillRect.width * (isMobileViewport ? 0.5 : 0.62)
      : isMobileViewport
        ? window.innerWidth - 72
        : window.innerWidth / 2;
    const endY = pillRect
      ? pillRect.top + pillRect.height / 2
      : isMobileViewport
        ? window.innerHeight - 102
        : window.innerHeight - 46;

    const nextId = ++flySeqRef.current;
    const categoryLabel = (item.category || item.sub_category || item.brand || item.name || "").trim();
    const hasValidImg = Boolean(item.image && !fallbackImageIds[item.id]);
    setFlyingItems((prev) => [
      ...prev.slice(-5),
      {
        id: nextId,
        image: hasValidImg ? item.image : null,
        categoryLabel,
        startX,
        startY,
        endX,
        endY,
        accentColor: effectivePrimary,
      },
    ]);
  }

  function handleAddWithPreview(item: DefaultThemeProduct, sourceEl?: HTMLElement | null) {
    onAddToCart(item);
    triggerAddAnimation(item.id);
    launchFlyToCart(sourceEl, item);
  }

  const shouldHideOutOfStock = autoHideOutOfStock === "hide" || autoHideOutOfStock === true;

  const visibleProducts = useMemo(() => {
    const filtered = shouldHideOutOfStock
      ? products.filter((p) => p.in_stock !== false && p.is_available !== false)
      : products;
    const seenGroups = new Set<string>();
    const grouped: DefaultThemeProduct[] = [];

    for (const item of filtered) {
      const groupId = item.variant_group_id?.trim();
      if (groupId) {
        if (seenGroups.has(groupId)) continue;
        seenGroups.add(groupId);
        const siblings = filtered.filter((p) => p.variant_group_id?.trim() === groupId);
        grouped.push({
          ...item,
          name: item.variant_parent_name || item.name.replace(/\s*\([^)]*\)\s*$/, ""),
          variants: siblings.length > 1 ? siblings : undefined,
        });
      } else {
        grouped.push(item);
      }
    }
    return grouped;
  }, [products, shouldHideOutOfStock]);

  // Resolve configured shelves (or sensible defaults)
  const resolvedShelves = useMemo(() => {
    const base: DefaultThemeShelf[] =
      homeShelves && homeShelves.length > 0
        ? homeShelves.filter((s) => s.enabled !== false)
        : [
            { id: "default-popular", title: "Trending Near You", source: "popular", enabled: true },
            { id: "default-all", title: "Bestsellers", source: "all", enabled: true },
          ];

    return base
      .map((shelf) => {
        let items: DefaultThemeProduct[] = [];
        if (shelf.source === "popular") {
          const pop = visibleProducts.filter((p) => p.is_popular);
          items = pop.length > 0 ? pop : visibleProducts.slice(0, 12);
        } else if (shelf.source === "category" && shelf.filterValue) {
          const needle = shelf.filterValue.trim().toLowerCase();
          items = visibleProducts.filter((p) => (p.category || "").toLowerCase().includes(needle));
        } else if (shelf.source === "subcategory" && shelf.filterValue) {
          const needle = shelf.filterValue.trim().toLowerCase();
          items = visibleProducts.filter((p) => (p.sub_category || "").toLowerCase().includes(needle));
        } else {
          items = visibleProducts;
        }
        return { ...shelf, items };
      })
      .filter((s) => s.items.length > 0);
  }, [homeShelves, visibleProducts]);

  const rawBlocks = useMemo<DefaultThemeBlock[]>(() => {
    const list = blocks ?? onlineSettings?.blocks;
    return Array.isArray(list) ? list : [];
  }, [blocks, onlineSettings?.blocks]);

  const hasEnabledCollectionsBlock = useMemo(
    () =>
      rawBlocks.some(
        (b) =>
          b &&
          b.enabled !== false &&
          (b.type === "collections" || b.type === "collection"),
      ),
    [rawBlocks],
  );

  const resolvedCollections = useMemo(
    () =>
      resolveCollectionsWithProducts(
        collections ?? onlineSettings?.collections,
        visibleProducts,
        {
          showCollections:
            showCollections ?? onlineSettings?.themeConfig?.showCollections,
          hasEnabledCollectionsBlock,
        },
      ),
    [
      collections,
      onlineSettings?.collections,
      onlineSettings?.themeConfig?.showCollections,
      showCollections,
      visibleProducts,
      hasEnabledCollectionsBlock,
    ],
  );

  // Search results
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return visibleProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.category || "").toLowerCase().includes(q) ||
        (p.sub_category || "").toLowerCase().includes(q) ||
        (p.brand || "").toLowerCase().includes(q) ||
        (p.sku || "").toLowerCase().includes(q),
    );
  }, [visibleProducts, searchQuery]);

  // Must remain strictly above any conditional early return to satisfy React Rules of Hooks
  const visibleLanguages = useMemo<StorefrontLanguageMeta[]>(() => {
    if (Array.isArray(availableLanguages) && availableLanguages.length > 0) {
      return availableLanguages;
    }
    return toFallbackLanguageMeta(enabledLanguages);
  }, [availableLanguages, enabledLanguages]);

  // Default Theme Product Card — Images 1, 2 & 3 Visual Spec (Exact Present Card Size Preserved)
  function renderProductCard(
    item: DefaultThemeProduct,
    compact = false,
    siblingPool?: DefaultThemeProduct[],
  ) {
    const variants = item.variants && item.variants.length > 1 ? item.variants : null;
    const groupKey = item.variant_group_id || item.id;
    const activeVariant = variants
      ? variants.find((v) => v.id === selectedVariantByGroup[groupKey]) ??
        variants.find((v) => (cart[v.id] ?? 0) > 0) ??
        variants.find((v) => v.in_stock !== false && v.is_available !== false) ??
        variants[0]
      : item;

    const baseDisplayName = item.variant_parent_name || item.name;
    const displayName = localizeProductName(
      { ...activeVariant, name: baseDisplayName },
      langCode,
    );
    const qty = variants
      ? variants.reduce((sum, v) => sum + (cart[v.id] ?? 0), 0)
      : cart[activeVariant.id] ?? 0;
    const price = activeVariant.selling_price_paise ?? 0;
    const mrp = activeVariant.mrp_paise ?? 0;
    const hasDiscount = mrp > price && price > 0;
    const discountPct = hasDiscount ? Math.round(((mrp - price) / mrp) * 100) : 0;
    const outOfStock = variants
      ? variants.every((v) => v.in_stock === false || v.is_available === false)
      : activeVariant.in_stock === false || activeVariant.is_available === false;
    const isTracked = activeVariant.track_stock !== false;
    const maxStock = isTracked && typeof activeVariant.on_hand === "number" && activeVariant.on_hand > 0 ? activeVariant.on_hand : null;
    const atStockCap = !variants && isTracked && maxStock !== null && qty >= maxStock;
    const openVariantSheet = () => {
      if (!variants) return;
      if (onOpenVariantPicker) {
        onOpenVariantPicker({
          parentName: displayName,
          category: activeVariant.category || activeVariant.sub_category || null,
          image: activeVariant.image || item.image || null,
          variants,
          selectedVariantId: activeVariant.id,
        });
      } else {
        handleOpenProduct();
      }
    };
    const isLowStock =
      !outOfStock &&
      lowStockThreshold > 0 &&
      typeof activeVariant.on_hand === "number" &&
      activeVariant.on_hand > 0 &&
      activeVariant.on_hand <= lowStockThreshold;
    const isFav = wishlistIds.includes(activeVariant.id);
    const isJustAdded = recentlyAddedId === activeVariant.id;
    const isUsingPlaceholder = !activeVariant.image || Boolean(fallbackImageIds[activeVariant.id]);

    const categoryHint = (activeVariant.category || activeVariant.sub_category || activeVariant.brand || displayName).trim();
    const brandPillLabel = (activeVariant.brand || activeVariant.sub_category || activeVariant.category || "").trim();
    const unitLabel = (activeVariant.variant_label || activeVariant.unit_short || "pc").trim();

    const handleOpenProduct = () => {
      if (!showQuickViewModal) return;
      if (isMobileViewport()) {
        const pool = siblingPool && siblingPool.length > 0 ? siblingPool : visibleProducts;
        setPeekState({ product: activeVariant, siblings: pool });
      } else {
        onChangeSubView({ kind: "product", productId: activeVariant.id });
        if (typeof window !== "undefined") {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }
    };

    const inBag = !outOfStock && qty > 0;
    const useCardSurfaceFrame =
      menuCardsStyle === "elevated" ||
      menuCardsStyle === "glass" ||
      surfaceStyle === "tinted" ||
      surfaceStyle === "high-contrast" ||
      onlineSettings?.appearance?.menuCardsStyle === "elevated" ||
      onlineSettings?.appearance?.menuCardsStyle === "glass" ||
      onlineSettings?.appearance?.surfaceStyle === "tinted" ||
      onlineSettings?.appearance?.surfaceStyle === "high-contrast";

    return (
      <div
        key={groupKey}
        className={`group relative flex flex-col justify-start transition duration-200 ${
          compact ? "w-[calc((100%-16px)/3)] min-w-[104px] sm:w-[144px] sm:min-w-0 lg:w-[148px] shrink-0" : "w-full"
        } ${useCardSurfaceFrame ? `p-1.5 ${appearance.cardRadiusClass} ${appearance.cardStyleClass}` : ""}`}
      >
        <div>
          {/* 1. Image Tile honoring imageAspectRatio, imageFit & cornerStyle */}
          <div
            data-product-card-media="true"
            className={`relative ${appearance.imageAspectClass} w-full overflow-hidden ${appearance.mediaRadiusClass} transition duration-200 ${
              inBag
                ? darkMode
                  ? "border border-[#F26B21]/60 ring-1 ring-[#F26B21]/25 bg-[#1B1714]"
                  : "border border-[#F26B21]/50 ring-1 ring-[#F26B21]/15 bg-[#FFF9F4]"
                : darkMode
                  ? "border border-white/10 bg-[#1B1714]"
                  : "border border-slate-200/65 bg-[#FFF9F4]"
            }`}
          >
            <button
              type="button"
              onClick={handleOpenProduct}
              className={`block h-full w-full text-left transition duration-200 ${showQuickViewModal ? "cursor-pointer" : "cursor-default"} ${
                outOfStock ? "grayscale opacity-50" : ""
              }`}
            >
              <CardProductImage
                src={activeVariant.image}
                alt={displayName}
                darkMode={darkMode}
                imageFit={imageFit === "contain" ? "contain" : "cover"}
                categoryLabel={categoryHint}
                badgeLabel={brandPillLabel || categoryHint}
                compact={compact}
                onFallbackChange={(fb) => {
                  setFallbackImageIds((prev) =>
                    prev[activeVariant.id] === fb ? prev : { ...prev, [activeVariant.id]: fb },
                  );
                }}
              />
            </button>

            {/* 2. Sleek Bottom Frosted Out-of-Stock Ribbon OR Top-Left Low Stock / Popular Pill */}
            {outOfStock ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-slate-900/78 dark:bg-black/82 py-1 sm:py-1.5 px-2 text-center backdrop-blur-[4px]">
                <span className="text-[9.5px] sm:text-[10px] font-semibold uppercase tracking-[0.04em] text-white">
                  {tStorefront(langCode, "outOfStock")}
                </span>
              </div>
            ) : isLowStock ? (
              <span
                className={`pointer-events-none absolute left-2 top-2 z-10 rounded-full px-2 py-0.5 text-[9.5px] font-bold shadow-xs ${
                  darkMode ? "bg-[#2E1E08]/95 text-[#FCD34D] border border-[#52350D]" : "bg-amber-100 text-amber-900"
                }`}
              >
                Only {activeVariant.on_hand} left
              </span>
            ) : activeVariant.is_popular ? (
              <span
                className={`pointer-events-none absolute left-2 top-2 z-10 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-bold shadow-xs ${
                  isUsingPlaceholder
                    ? darkMode
                      ? "bg-[#26201B] border border-orange-500/30 text-[#FB923C]"
                      : "bg-white text-[#C2410C]"
                    : "bg-black/60 backdrop-blur-[2px] border border-white/25 text-white"
                }`}
              >
                <Flame size={10} className="fill-[#F97316] text-[#F97316] shrink-0" />
                {tStorefront(langCode, "popular")}
              </span>
            ) : null}

            {/* 2b. Bottom-Left: Taza Mint % OFF Savings Badge */}
            {!outOfStock && showDiscountBadge && hasDiscount && discountPct >= 1 ? (
              <span
                className={`pointer-events-none absolute bottom-1.5 left-1.5 sm:bottom-2 sm:left-2 z-10 rounded-md border px-1 sm:px-1.5 py-0.5 text-[8.5px] sm:text-[9.5px] font-extrabold tracking-tight tabular-nums shadow-2xs ${
                  darkMode
                    ? "bg-[#102B1E] border-[#2F9E66] text-[#7AE2A8]"
                    : "bg-[#EBF9F1] border-[#2F9E66] text-[#146C43]"
                }`}
              >
                {discountPct}% OFF
              </span>
            ) : null}

            {/* 3. Top-Right: Persistent Circular Wishlist Heart Button (Always Accessible — Images 1, 2 & 3) */}
            {showWishlist ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleWishlist(activeVariant.id);
                }}
                aria-label={isFav ? `Remove ${displayName} from wishlist` : `Save ${displayName} to wishlist`}
                aria-pressed={isFav}
                className={`absolute right-2 top-2 z-20 grid size-7 place-items-center rounded-full shadow-sm transition hover:scale-105 active:scale-95 cursor-pointer ${
                  isUsingPlaceholder && !isFav
                    ? darkMode
                      ? "bg-[#26201B]/90 border border-white/15 text-slate-300 hover:text-rose-400"
                      : "bg-black/35 text-white hover:bg-black/50"
                    : darkMode
                      ? "bg-[#171A21]/95 border border-[#2F3645] text-[#CBD5E1] hover:text-rose-400"
                      : "bg-white/95 text-slate-700 hover:text-rose-500"
                }`}
              >
                <Heart
                  size={13}
                  strokeWidth={2.2}
                  className={isFav ? "fill-rose-500 text-rose-500" : ""}
                />
              </button>
            ) : null}

            {/* 4. Bottom-Right: Tactile 3D "+ Add" Pill OR "− qty +" Stepper (hidden cleanly when Out of Stock) */}
            {!outOfStock ? (
              <div className="absolute bottom-1.5 right-1.5 sm:bottom-2.5 sm:right-2 z-20">
                {qty > 0 ? (
                  <div
                    style={{ "--btn-cta": effectiveCtaColor } as CSSProperties}
                    className={`sf-stepper-3d inline-flex h-6 sm:h-7 items-center gap-0.5 sm:gap-1 rounded-full px-1 sm:px-1.5 text-white ${
                      isJustAdded ? "sf-cart-pop" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (variants) {
                          const targetInCart =
                            (cart[activeVariant.id] ?? 0) > 0
                              ? activeVariant
                              : variants.find((v) => (cart[v.id] ?? 0) > 0) ?? activeVariant;
                          onUpdateCartQty(targetInCart.id, -1);
                        } else {
                          onUpdateCartQty(activeVariant.id, -1);
                        }
                      }}
                      aria-label="Decrease quantity"
                      className="grid size-4.5 sm:size-5 place-items-center rounded-full text-white/95 transition hover:bg-white/20 active:scale-90 cursor-pointer"
                    >
                      <Minus size={11.5} strokeWidth={2.8} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (variants) openVariantSheet();
                      }}
                      className={`num tabular-nums min-w-[12px] sm:min-w-[14px] text-center text-[10.5px] sm:text-[11.5px] font-extrabold text-white ${
                        variants ? "cursor-pointer" : "cursor-default"
                      }`}
                    >
                      {qty}
                    </button>
                    <button
                      type="button"
                      disabled={atStockCap}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (variants) {
                          openVariantSheet();
                          return;
                        }
                        if (atStockCap) return;
                        onUpdateCartQty(activeVariant.id, 1);
                        triggerAddAnimation(activeVariant.id);
                        launchFlyToCart(e.currentTarget, activeVariant);
                      }}
                      aria-label="Increase quantity"
                      className="grid size-4.5 sm:size-5 place-items-center rounded-full text-white/95 transition hover:bg-white/20 active:scale-90 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Plus size={11.5} strokeWidth={2.8} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (variants) {
                        openVariantSheet();
                        return;
                      }
                      handleAddWithPreview(activeVariant, e.currentTarget);
                    }}
                    aria-label={variants ? `Select ${displayName} options` : `Add ${displayName} to cart`}
                    style={{ "--btn-cta": effectiveCtaColor } as CSSProperties}
                    className="sf-add-3d inline-flex h-6 sm:h-7 items-center gap-0.5 sm:gap-1 rounded-full px-2 sm:px-2.5 text-[10px] sm:text-[11px] font-bold text-white cursor-pointer"
                  >
                    <Plus size={11} strokeWidth={2.6} className="sm:size-3" />
                    <span>{tStorefront(langCode, "add")}</span>
                    {variants ? (
                      <span className="ml-0.5 rounded-full bg-white/22 px-1 py-0.2 text-[8.5px] font-extrabold leading-none tabular-nums">
                        {variants.length}
                      </span>
                    ) : null}
                  </button>
                )}
              </div>
            ) : null}
          </div>

          {/* 6. Below Image — Row 1: Crisp Sharp Price & Title (NEVER blurred — subtly muted when Out of Stock) */}
          <div className="mt-2 px-0.5 space-y-1">
            <div className={`space-y-1 transition duration-200 ${outOfStock ? "opacity-60" : ""}`}>
              <div className="flex items-center justify-between gap-1 sm:gap-1.5 min-w-0 overflow-hidden">
                <div className="flex items-baseline gap-0.5 sm:gap-1 min-w-0 overflow-hidden">
                  <span
                    className={`num tabular-nums shrink-0 text-[12.5px] sm:text-[14.5px] font-bold leading-tight tracking-[-0.02em] ${
                      outOfStock
                        ? darkMode
                          ? "text-slate-400"
                          : "text-slate-500"
                        : darkMode
                          ? "text-[#4ADE80]"
                          : "text-[#15803D]"
                    }`}
                  >
                    {formatCardPrice(price)}
                  </span>
                  {unitLabel ? (
                    <span
                      className={`truncate text-[10px] sm:text-[11px] font-normal ${
                        darkMode ? "text-[#8B95A8]" : "text-slate-500"
                      }`}
                    >
                      / {unitLabel}
                    </span>
                  ) : null}
                  {showMrpStrike && hasDiscount ? (
                    <span
                      className={`num tabular-nums truncate text-[10px] sm:text-[11px] font-normal line-through ${
                        darkMode ? "text-[#6E778A]" : "text-slate-400"
                      }`}
                    >
                      {formatCardPrice(mrp)}
                    </span>
                  ) : null}
                </div>

                {brandPillLabel ? (
                  <span
                    title={brandPillLabel}
                    className={`shrink-0 max-w-[40%] sm:max-w-[46%] truncate rounded-[5px] px-1 sm:px-1.5 py-0.5 text-[8.5px] sm:text-[9px] font-bold uppercase tracking-[0.04em] leading-tight ${
                      darkMode
                        ? "bg-[#2C190E] text-[#FB923C]"
                        : "bg-[#FFF1E6] text-[#C2410C]"
                    }`}
                  >
                    {brandPillLabel}
                  </span>
                ) : null}
              </div>

              {/* 7. Row 2: Crisp Semibold Product Title (Zepto Norms typography style) */}
              <button
                type="button"
                onClick={handleOpenProduct}
                title={displayName}
                className={`block w-full text-left text-[13px] font-semibold leading-[1.35] tracking-[-0.01em] line-clamp-2 ${
                  showQuickViewModal ? "cursor-pointer hover:text-[#c2410c] dark:hover:text-orange-300" : "cursor-default"
                } ${darkMode ? "text-[#F3F5F8]" : "text-[#111827]"}`}
              >
                {displayName}
              </button>

              {activeVariant.is_returnable === false ? (
                <div className="pt-0.5">
                  <span
                    title="Not eligible for return or refund"
                    className={`inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[9px] font-bold leading-tight ${
                      darkMode
                        ? "border-rose-900/60 bg-rose-950/50 text-rose-300"
                        : "border-rose-200/90 bg-rose-50 text-rose-700"
                    }`}
                  >
                    <Ban size={9} className="shrink-0" />
                    <span>Non-Returnable</span>
                  </span>
                </div>
              ) : null}
            </div>

            {/* 8. Row 3: Interactive Variant / Pack Chips when product has multiple variants (Image 2) */}
            {variants ? (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                {variants.slice(0, 4).map((v) => {
                  const vLabel = (v.variant_label || v.unit_short || v.sku || "Option").trim();
                  const isSelected = v.id === activeVariant.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedVariantByGroup((prev) => ({ ...prev, [groupKey]: v.id }));
                      }}
                      className={`rounded-[6px] px-1.5 py-0.5 text-[9.5px] font-bold leading-tight transition cursor-pointer ${
                        isSelected
                          ? darkMode
                            ? "bg-white text-slate-950"
                            : "bg-slate-900 text-white"
                          : darkMode
                            ? "bg-[#232834] text-[#CBD5E1] hover:bg-[#2F3645]"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {vLabel}
                    </button>
                  );
                })}
                {variants.length > 4 ? (
                  <button
                    type="button"
                    onClick={handleOpenProduct}
                    className={`rounded-[6px] px-1.5 py-0.5 text-[9.5px] font-semibold cursor-pointer ${
                      darkMode ? "text-slate-400 hover:text-white" : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    +{variants.length - 4}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  // Horizontal Shelf Renderer
  function renderHorizontalShelf(
    keyId: string,
    title: string,
    items: DefaultThemeProduct[],
    onViewAll: () => void,
    subtitle?: string,
  ) {
    return (
      <section key={keyId} className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className={`text-[19px] sm:text-[21px] font-bold tracking-[-0.025em] ${darkMode ? "text-white" : "text-[#111827]"}`}>
              {title}
            </h2>
            {subtitle ? (
              <p className={`text-[12.5px] font-normal ${darkMode ? "text-slate-400" : "text-slate-500"}`}>{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onViewAll}
            className="inline-flex shrink-0 items-center gap-0.5 text-[14px] font-semibold tracking-[-0.01em] text-[#c2410c] dark:text-orange-400 transition hover:text-[#9a3412] cursor-pointer"
          >
            {tStorefront(langCode, "seeAll")}
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="flex gap-2 sm:gap-4 overflow-x-auto pb-2 no-scrollbar scroll-smooth">
          {items.slice(0, 14).map((item) => renderProductCard(item, true, items))}
        </div>
      </section>
    );
  }

  // Dedicated Full Product View (Image 3 Aesthetic — Theme-Aware, Light & Dark Safe)
  if (subView.kind === "product") {
    const safeProducts = Array.isArray(products) ? products : [];
    const safeWishlistIds = Array.isArray(wishlistIds) ? wishlistIds : [];
    const item = safeProducts.find((p) => p.id === subView.productId);
    if (!item) {
      return (
        <div className="mx-auto max-w-2xl px-4 py-16 text-center">
          <p className="text-sm text-slate-500">Product not found.</p>
          <button
            type="button"
            onClick={() => onChangeSubView({ kind: "home" })}
            className="mt-4 rounded-xl px-4 py-2 text-sm font-semibold text-white cursor-pointer"
            style={{ backgroundColor: effectivePrimary }}
          >
            Back to Store
          </button>
        </div>
      );
    }

    return (
      <StorefrontProductDetailView
        product={item}
        allProducts={safeProducts}
        storeName={storeName}
        brandPrimaryColor={effectivePrimary}
        darkMode={darkMode}
        hasCustomPageBackground={hasCustomBg}
        onlineSettings={onlineSettings}
        deliveryEtaLabel={deliveryEtaLabel}
        qtyInCart={cart?.[item.id] ?? 0}
        totalCartCount={totalCartCount}
        wishlistIds={safeWishlistIds}
        showWishlist={showWishlist}
        showMrpStrike={showMrpStrike}
        showDiscountBadge={showDiscountBadge}
        lowStockThreshold={lowStockThreshold}
        selectedLanguage={langCode}
        tryonEnabled={tryonEnabled}
        enableDarkModeToggle={enableDarkModeToggle}
        onToggleDarkMode={onToggleDarkMode}
        formatPrice={(p) => formatMoney(p)}
        onBack={() => onChangeSubView({ kind: "home" })}
        onAddQty={(target, addCount) => {
          onUpdateCartQty(target.id, addCount);
          triggerAddAnimation(target.id);
        }}
        onBuyNow={(target, addCount) => {
          onUpdateCartQty(target.id, addCount);
          onOpenCart();
        }}
        onOpenCart={onOpenCart}
        onToggleWishlist={onToggleWishlist}
        onSelectProduct={(nextItem) =>
          onChangeSubView({ kind: "product", productId: nextItem.id })
        }
        onSelectCategory={(cat) =>
          onChangeSubView({ kind: "category_split", category: cat, subcategory: "All" })
        }
        onSelectBrand={(brand) => {
          const brandItems = safeProducts.filter((p) => p.brand === brand);
          onChangeSubView({ kind: "shelf", title: `${brand} Products`, items: brandItems });
        }}
        onOpenTryOn={
          onOpenTryOn ? (target) => onOpenTryOn(target as DefaultThemeProduct) : undefined
        }
        onSelectFashionSize={
          onSelectFashionSize
            ? (target) => onSelectFashionSize(target as DefaultThemeProduct)
            : undefined
        }
        ratingInfo={getProductRating(item)}
        onRateProduct={handleRateProduct}
      />
    );
  }

  const showLogo = Boolean(logoUrl) && topLeftDisplay !== "name_only";
  const showName = !logoUrl || showStoreNameInHeader || topLeftDisplay === "logo_and_name" || topLeftDisplay === "name_only";

  const pageBgClass = darkMode
    ? "bg-[#0E1015] text-[#F3F5F8]"
    : hasCustomBg
      ? "bg-transparent text-slate-900"
      : pageBgMode === "warm"
        ? "bg-[#fcfaf7] text-slate-900"
        : "bg-[#f8f9fc] text-slate-900";
  const containerWidthClass = appearance.containerWidthClass;

  const isBrandedHeader = !darkMode && appearance.topBarStyle === "branded";
  const isDarkHeader = darkMode || appearance.topBarStyle === "dark";
  const isGlassHeader = !darkMode && appearance.topBarStyle === "glass";
  const isInvertedHeader = isBrandedHeader || isDarkHeader;

  const headerChromeClass = isBrandedHeader
    ? "border-b border-black/10 text-white sf-default-mobile-header-grad-branded"
    : isDarkHeader
      ? "border-b border-[#2A303C] md:bg-[#171A21] text-white sf-default-mobile-header-grad-dark"
      : isGlassHeader
        ? "border-b border-slate-200/75 md:bg-white/80 md:backdrop-blur-md text-slate-900 sf-default-mobile-header-grad-light"
        : "border-b border-slate-200/80 md:bg-white text-slate-900 sf-default-mobile-header-grad-light";

  const storeStatusBadgeEl = null;

  return (
    <div className={`relative min-h-screen pb-36 md:pb-14 ${pageBgClass}`}>
      {/* MAINTENANCE MODE OVERLAY */}
      {maintenanceMode ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="w-full max-w-md rounded-3xl border border-amber-200 bg-white p-7 text-center shadow-2xl dark:border-amber-800/60 dark:bg-slate-900">
            <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
              <AlertTriangle size={28} />
            </div>
            <h2 className="mt-4 text-[20px] font-extrabold tracking-tight text-slate-900 dark:text-white">
              Currently Under Maintenance
            </h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-slate-600 dark:text-slate-300">
              {maintenanceMessage}
            </p>
          </div>
        </div>
      ) : null}

      <div className={maintenanceMode ? "pointer-events-none select-none blur-md" : ""}>
      {/* ================================================================= */}
      {/* ZEPTO-STYLE HEADER + FIXED CATEGORY TABS                          */}
      {/* ================================================================= */}
      <header
        className={`${stickyHeader ? "sticky top-0" : "relative"} z-30 transition-colors duration-300 ${headerChromeClass} ${appearance.headerShadowClass}`}
        style={
          {
            "--sf-hdr-primary": effectivePrimary,
            ...(isBrandedHeader ? { backgroundColor: effectivePrimary } : {}),
          } as CSSProperties
        }
      >
        <div className={`mx-auto ${containerWidthClass} px-3.5 sm:px-6 pt-3 pb-0`}>
          {/* MOBILE HEADER */}
          <div className="flex flex-col gap-2.5 md:hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {showLogo ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      onChangeSubView({ kind: "home" });
                    }}
                    className="shrink-0 cursor-pointer"
                  >
                    <img src={logoUrl!} alt={storeName} className="h-8 w-auto object-contain" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onOpenAddressModal}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {showName ? (
                      <span
                        className="truncate text-[14px] font-extrabold tracking-tight"
                        style={{ color: isInvertedHeader ? "#ffffff" : effectivePrimary }}
                      >
                        {storeName}
                      </span>
                    ) : null}
                    {storeStatusBadgeEl}
                  </div>
                  <div
                    className={`flex items-center gap-1 text-[12.5px] font-semibold ${
                      isInvertedHeader ? "text-white/90" : "text-slate-800"
                    }`}
                  >
                    <MapPin
                      size={13}
                      className="shrink-0"
                      style={{ color: isBrandedHeader ? "#ffffff" : effectivePrimary }}
                    />
                    <span className="truncate">{deliveryAddressLabel}</span>
                    <ChevronDown size={13} className="shrink-0 opacity-70" />
                  </div>
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {showLanguageSwitcher && onChangeLanguage && visibleLanguages.length > 1 ? (
                  <select
                    value={langCode}
                    onChange={(e) => onChangeLanguage(e.target.value)}
                    aria-label="Language"
                    className={`h-8 rounded-full border px-2 text-[11px] font-bold outline-none cursor-pointer ${
                      isBrandedHeader
                        ? "border-white/30 bg-white/15 text-white"
                        : isDarkHeader
                          ? "border-slate-700 bg-slate-800 text-white"
                          : "border-slate-200 bg-white text-slate-800 shadow-2xs"
                    }`}
                  >
                    {visibleLanguages.map((lang) => (
                      <option key={lang.code} value={lang.code} className="text-slate-900">
                        {countryFlagEmoji(lang.flag)} {lang.code.toUpperCase()}
                      </option>
                    ))}
                  </select>
                ) : null}
                {enableDarkModeToggle && onToggleDarkMode ? (
                  <button
                    type="button"
                    onClick={onToggleDarkMode}
                    aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                    className={`grid size-8 place-items-center rounded-full border transition cursor-pointer ${
                      isBrandedHeader
                        ? "border-white/30 bg-white/15 text-white"
                        : isDarkHeader
                          ? "border-slate-700 bg-slate-800 text-amber-300"
                          : "border-slate-200 bg-white text-slate-800 shadow-2xs"
                    }`}
                  >
                    {darkMode ? <Sun size={15} /> : <Moon size={15} />}
                  </button>
                ) : null}
                {showWishlist ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      onChangeSubView({ kind: "wishlist" });
                    }}
                    aria-label={tStorefront(langCode, "wishlist")}
                    className={`relative grid size-8 place-items-center rounded-full border transition cursor-pointer ${
                      subView.kind === "wishlist"
                        ? "border-rose-300 bg-rose-50 text-rose-600"
                        : isBrandedHeader
                          ? "border-white/30 bg-white/15 text-white"
                          : isDarkHeader
                            ? "border-slate-700 bg-slate-800 text-white"
                            : "border-slate-200 bg-white text-slate-800 shadow-2xs"
                    }`}
                  >
                    <Heart size={15} className={wishlistIds.length > 0 ? "fill-rose-500 text-rose-500" : ""} />
                    {wishlistIds.length > 0 ? (
                      <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9.5px] font-extrabold text-white shadow-2xs">
                        {wishlistIds.length}
                      </span>
                    ) : null}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  aria-label={isSignedIn ? customerName || tStorefront(langCode, "account") : tStorefront(langCode, "signIn")}
                  className={`grid size-8 place-items-center rounded-full border transition cursor-pointer ${
                    isBrandedHeader
                      ? "border-white/30 bg-white/15 text-white"
                      : isDarkHeader
                        ? "border-slate-700 bg-slate-800 text-white"
                        : "border-slate-200 bg-white text-slate-900 shadow-2xs"
                  }`}
                >
                  <User size={15} />
                </button>
              </div>
            </div>

            {/* Mobile Search Bar + Animated 5-Bar Voice Assistant Button (matches user_app) */}
            {showSearchBar ? (
              <div className="flex items-center gap-2">
                <div
                  className={`relative flex h-10.5 min-w-0 flex-1 items-center ${appearance.inputRadiusClass} border shadow-[0_2px_8px_rgba(15,23,42,0.04)] ${
                    isDarkHeader
                      ? "border-slate-700 bg-slate-900/95 text-white"
                      : "border-white/90 bg-white/95 text-slate-900"
                  }`}
                >
                  <Search size={16} className="ml-3.5 shrink-0 text-slate-400" />
                  <div className="relative flex-1 h-full min-w-0">
                    <AnimatedSearchPlaceholder
                      visible={!searchQuery}
                      terms={searchPlaceholderTerms}
                      transition={searchPlaceholderTransition}
                      prefix={tStorefront(langCode, "searchFor")}
                      darkMode={isDarkHeader}
                      className="px-2.5 text-[13.5px] font-medium"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      aria-label={tStorefront(langCode, "search")}
                      className="relative z-10 h-full w-full bg-transparent px-2.5 text-[13.5px] font-medium outline-none"
                    />
                  </div>
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label={tStorefront(langCode, "clearSearch")}
                      className="mr-1.5 grid size-7 place-items-center rounded-full text-slate-400 hover:bg-slate-100 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </div>

                {voiceSearchEnabled && onOpenVoiceAgent ? (
                  <button
                    type="button"
                    onClick={onOpenVoiceAgent}
                    aria-label="Voice Shopping Assistant"
                    title="Voice Shopping Assistant"
                    className={`flex size-10.5 shrink-0 items-center justify-center rounded-full border transition active:scale-95 cursor-pointer ${
                      isDarkHeader
                        ? "border-slate-700 bg-slate-900/95 text-white shadow-[0_3px_10px_rgba(0,0,0,0.24)]"
                        : "border-white/90 bg-white/95 text-slate-900 shadow-[0_3px_10px_rgba(15,23,42,0.08)]"
                    }`}
                  >
                    <span className="flex h-[18px] items-center justify-center gap-[2.5px]" aria-hidden="true">
                      {[
                        { min: 0.28, max: 0.62, delay: "0s" },
                        { min: 0.46, max: 0.92, delay: "0.18s" },
                        { min: 0.62, max: 1.0, delay: "0.34s" },
                        { min: 0.46, max: 0.92, delay: "0.52s" },
                        { min: 0.28, max: 0.62, delay: "0.68s" },
                      ].map((bar, idx) => (
                        <span
                          key={idx}
                          className="sf-voice-bar block h-full w-[2.2px] rounded-full bg-current"
                          style={
                            {
                              "--sf-bar-min": bar.min,
                              "--sf-bar-max": bar.max,
                              animationDelay: bar.delay,
                            } as CSSProperties
                          }
                        />
                      ))}
                    </span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* DESKTOP HEADER */}
          <div className="hidden md:flex items-center justify-between gap-4 pb-2.5">
            {/* Left: Logo + Status Badge + Address */}
            <div className="flex items-center gap-4 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  onChangeSubView({ kind: "home" });
                }}
                className="flex items-center gap-2 shrink-0 cursor-pointer"
              >
                {showLogo ? (
                  <img src={logoUrl!} alt={storeName} className="h-9 w-auto object-contain" />
                ) : null}
                {showName ? (
                  <span
                    className="text-[22px] font-extrabold tracking-[-0.03em] lowercase"
                    style={{ color: isInvertedHeader ? "#ffffff" : effectivePrimary }}
                  >
                    {storeName}
                  </span>
                ) : null}
              </button>

              {storeStatusBadgeEl}

              <button
                type="button"
                onClick={onOpenAddressModal}
                className="min-w-0 max-w-[270px] text-left transition hover:opacity-80 cursor-pointer"
              >
                <div
                  className={`flex items-center gap-1.5 text-[13.5px] font-semibold tracking-[-0.01em] ${
                    isInvertedHeader ? "text-white/90" : "text-[#1f2937]"
                  }`}
                >
                  <MapPin
                    size={15}
                    className="shrink-0"
                    style={{ color: isBrandedHeader ? "#ffffff" : effectivePrimary }}
                  />
                  <span className="truncate">{deliveryAddressLabel}</span>
                  <ChevronDown size={14} className="shrink-0 opacity-70" />
                </div>
              </button>
            </div>

            {/* Center: Clean Search Bar with Real Animated Placeholder */}
            {showSearchBar ? (
              <div className="flex-1 max-w-xl">
                <div
                  className={`relative flex h-11 items-center ${appearance.inputRadiusClass} border shadow-2xs transition ${
                    isDarkHeader
                      ? "border-[#2A303C] bg-[#1F242E] text-[#F3F5F8] focus-within:border-[#f26b21]"
                      : "border-slate-200/90 bg-white text-slate-900 focus-within:border-[#f26b21]"
                  }`}
                >
                  <Search size={17} className="ml-3.5 shrink-0 text-slate-500" />
                  <div className="relative flex-1 h-full">
                    <AnimatedSearchPlaceholder
                      visible={!searchQuery}
                      terms={searchPlaceholderTerms}
                      transition={searchPlaceholderTransition}
                      prefix={tStorefront(langCode, "searchFor")}
                      darkMode={isDarkHeader}
                      className="px-3 text-[14px] font-normal tracking-[-0.01em]"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      aria-label={tStorefront(langCode, "search")}
                      className="relative z-10 h-full w-full bg-transparent px-3 text-[14px] font-medium tracking-[-0.01em] outline-none"
                    />
                  </div>
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label={tStorefront(langCode, "clearSearch")}
                      className="mr-1.5 grid size-7 place-items-center rounded-full text-slate-400 hover:bg-slate-100 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                  {voiceSearchEnabled && onOpenVoiceAgent ? (
                    <button
                      type="button"
                      onClick={onOpenVoiceAgent}
                      title="Voice Shopping Assistant"
                      className="mr-1.5 grid size-7.5 shrink-0 place-items-center rounded-lg text-white transition hover:opacity-90 cursor-pointer"
                      style={{ backgroundColor: effectiveCtaColor }}
                    >
                      <Mic size={14} />
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="flex-1" />
            )}

            {/* Right: Language, Dark Mode, Wishlist, Profile, Cart */}
            <div className="flex items-center gap-3 shrink-0">
              {showLanguageSwitcher && onChangeLanguage && visibleLanguages.length > 1 ? (
                <select
                  value={langCode}
                  onChange={(e) => onChangeLanguage(e.target.value)}
                  aria-label="Language"
                  className={`h-9 rounded-lg border px-2.5 text-[12px] font-semibold outline-none cursor-pointer ${
                    isBrandedHeader
                      ? "border-white/30 bg-white/15 text-white"
                      : isDarkHeader
                        ? "border-slate-700 bg-slate-800 text-white"
                        : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  {visibleLanguages.map((lang) => (
                    <option key={lang.code} value={lang.code} className="text-slate-900">
                      {countryFlagEmoji(lang.flag)} {lang.code.toUpperCase()}
                    </option>
                  ))}
                </select>
              ) : null}

              {enableDarkModeToggle && onToggleDarkMode ? (
                <button
                  type="button"
                  onClick={onToggleDarkMode}
                  aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
                  className={`inline-flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[12px] font-medium tracking-[-0.01em] transition hover:opacity-80 cursor-pointer ${
                    isBrandedHeader
                      ? "text-white"
                      : isDarkHeader
                        ? "text-amber-300"
                        : "text-[#374151]"
                  }`}
                >
                  {darkMode ? <Sun size={19} strokeWidth={1.75} /> : <Moon size={19} strokeWidth={1.75} />}
                  <span>{darkMode ? "Light" : "Dark"}</span>
                </button>
              ) : null}

              {showWishlist ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    onChangeSubView({ kind: "wishlist" });
                  }}
                  aria-label={tStorefront(langCode, "wishlist")}
                  className={`relative inline-flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[12px] font-medium tracking-[-0.01em] transition hover:opacity-80 cursor-pointer ${
                    subView.kind === "wishlist"
                      ? isBrandedHeader
                        ? "text-white underline"
                        : "text-rose-600"
                      : isInvertedHeader
                        ? "text-white/90"
                        : "text-[#1f2937]"
                  }`}
                >
                  <span className="relative">
                    <Heart
                      size={20}
                      strokeWidth={1.75}
                      className={wishlistIds.length > 0 ? "fill-rose-500 text-rose-500" : ""}
                    />
                    {wishlistIds.length > 0 ? (
                      <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white shadow-2xs">
                        {wishlistIds.length}
                      </span>
                    ) : null}
                  </span>
                  <span>{tStorefront(langCode, "wishlist")}</span>
                </button>
              ) : null}

              {onOpenOrders ? (
                <button
                  type="button"
                  onClick={onOpenOrders}
                  className={`relative inline-flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[12px] font-medium tracking-[-0.01em] transition hover:opacity-80 active:scale-[0.97] cursor-pointer ${
                    isInvertedHeader ? "text-white/90" : "text-[#1f2937]"
                  }`}
                >
                  <span className="relative">
                    <ShoppingBag size={20} strokeWidth={1.75} />
                    {isSignedIn && ordersCount > 0 ? (
                      <span
                        className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shadow-2xs"
                        style={{ backgroundColor: isBrandedHeader ? "#0f172a" : effectivePrimary }}
                      >
                        {ordersCount > 99 ? "99+" : ordersCount}
                      </span>
                    ) : null}
                  </span>
                  <span>Orders</span>
                </button>
              ) : null}

              <button
                type="button"
                onClick={onOpenAuthModal}
                className={`inline-flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[12px] font-medium tracking-[-0.01em] transition hover:opacity-80 cursor-pointer ${
                  isInvertedHeader ? "text-white/90" : "text-[#1f2937]"
                }`}
              >
                <User size={20} strokeWidth={1.75} />
                <span className="max-w-[84px] truncate">
                  {isSignedIn
                    ? customerName || tStorefront(langCode, "account")
                    : tStorefront(langCode, "profile")}
                </span>
              </button>

              {/* Desktop Top-Right Cart Button */}
              <div className="relative">
                <button
                  type="button"
                  onClick={onOpenCart}
                  className={`relative inline-flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[12px] font-medium tracking-[-0.01em] transition hover:opacity-80 cursor-pointer ${
                    isInvertedHeader ? "text-white/90" : "text-[#1f2937]"
                  }`}
                >
                  <span className={`relative ${cartBadgePop ? "sf-cart-pop" : ""}`}>
                    <ShoppingCart size={20} strokeWidth={1.75} />
                    {totalCartCount > 0 ? (
                      <span
                        className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shadow-2xs"
                        style={{ backgroundColor: isBrandedHeader ? "#0f172a" : effectiveCtaColor }}
                      >
                        {totalCartCount}
                      </span>
                    ) : null}
                  </span>
                  <span>{tStorefront(langCode, "cart")}</span>
                </button>
              </div>
            </div>
          </div>

          {/* FIXED HEADER CATEGORY TABS (Zepto-sized 22px icons & crisp 15.5px DM Sans labels) */}
          <nav
            aria-label="Storefront categories"
            ref={catRailRef}
            className="mt-1.5 md:mt-1 flex items-center gap-6 sm:gap-7 md:gap-8 overflow-x-auto no-scrollbar scroll-smooth"
          >
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                onChangeSubView({ kind: "home" });
              }}
              className={`group relative inline-flex shrink-0 flex-col md:flex-row items-center gap-1.5 md:gap-2 border-b-[3px] py-2.5 md:py-3.5 text-[12.5px] md:text-[15.5px] leading-none tracking-[-0.015em] transition cursor-pointer ${
                subView.kind === "home"
                  ? isBrandedHeader
                    ? "font-semibold border-white text-white"
                    : isDarkHeader
                      ? "font-semibold border-[#f26b21] text-orange-300"
                      : "font-semibold border-[#f26b21] text-[#c2410c]"
                  : isBrandedHeader
                    ? "border-transparent font-medium text-white/80 hover:text-white"
                    : isDarkHeader
                      ? "border-transparent font-medium text-slate-300 hover:text-white"
                      : "border-transparent font-medium text-[#4b5563] hover:text-[#111827]"
              }`}
              style={
                subView.kind === "home" && !isBrandedHeader && !isDarkHeader
                  ? { borderBottomColor: effectivePrimary, color: effectivePrimary === BRAND_ORANGE ? BRAND_ORANGE_TEXT : effectivePrimary }
                  : undefined
              }
            >
              <span
                className="md:hidden flex size-9 items-center justify-center overflow-hidden rounded-xl border transition"
                style={getTazaCategoryTileStyle("All", isInvertedHeader)}
              >
                <ZeptoCategoryIcon name="All" size={20} darkMode={isInvertedHeader} />
              </span>
              <ZeptoDesktopCategoryIcon
                name="All"
                active={subView.kind === "home"}
                darkMode={isInvertedHeader}
                accentColor={effectivePrimary}
              />
              <span className="whitespace-nowrap">{tStorefront(langCode, "all")}</span>
            </button>

            {categories.map((cat) => {
              const isSelected = subView.kind === "category_split" && subView.category === cat.name;
              const hasCatImage = Boolean(showCategoryImages && cat.image);
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    onChangeSubView({ kind: "category_split", category: cat.name, subcategory: "ALL" });
                  }}
                  className={`group relative inline-flex shrink-0 flex-col md:flex-row items-center gap-1.5 md:gap-2 border-b-[3px] py-2.5 md:py-3.5 text-[12.5px] md:text-[15.5px] leading-none tracking-[-0.015em] transition cursor-pointer ${
                    isSelected
                      ? isBrandedHeader
                        ? "font-semibold border-white text-white"
                        : isDarkHeader
                          ? "font-semibold border-[#f26b21] text-orange-300"
                          : "font-semibold border-[#f26b21] text-[#c2410c]"
                      : isBrandedHeader
                        ? "border-transparent font-medium text-white/80 hover:text-white"
                        : isDarkHeader
                          ? "border-transparent font-medium text-slate-300 hover:text-white"
                          : "border-transparent font-medium text-[#4b5563] hover:text-[#111827]"
                  }`}
                  style={
                    isSelected && !isBrandedHeader && !isDarkHeader
                      ? { borderBottomColor: effectivePrimary, color: effectivePrimary === BRAND_ORANGE ? BRAND_ORANGE_TEXT : effectivePrimary }
                      : undefined
                  }
                >
                  <span
                    className={`md:hidden flex size-9 items-center justify-center overflow-hidden rounded-xl border transition ${
                      hasCatImage
                        ? isInvertedHeader
                          ? "border-white/15 bg-[#232836]"
                          : "border-[rgba(31,23,18,0.06)] bg-[#EAE6DF]"
                        : ""
                    }`}
                    style={hasCatImage ? undefined : getTazaCategoryTileStyle(cat.name, isInvertedHeader)}
                  >
                    {hasCatImage ? (
                      <img
                        src={cat.image!}
                        alt={cat.name}
                        className={`h-full w-full object-cover ${isInvertedHeader ? "" : "mix-blend-multiply"}`}
                      />
                    ) : (
                      <ZeptoCategoryIcon name={cat.name} size={20} darkMode={isInvertedHeader} />
                    )}
                  </span>
                  <ZeptoDesktopCategoryIcon
                    name={cat.name}
                    active={isSelected}
                    darkMode={isInvertedHeader}
                    accentColor={effectivePrimary}
                  />
                  <span className="whitespace-nowrap">{cat.name}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* ================================================================= */}
      {/* MAIN CONTENT AREA                                                 */}
      {/* ================================================================= */}
      <main className={`mx-auto ${containerWidthClass} px-3 sm:px-5 pt-4 sm:pt-6`}>
        {/* LIVE SEARCH RESULTS VIEW */}
        {searchQuery.trim() ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[18px] font-bold">
                  Search results for &ldquo;{searchQuery}&rdquo;
                </h2>
                <p className="text-[12.5px] text-slate-500">{searchResults.length} products found</p>
              </div>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className={`rounded-xl border px-3 py-1.5 text-[12.5px] font-semibold cursor-pointer ${
                  darkMode
                    ? "border-[#2A303C] bg-[#171A21] text-[#F3F5F8] hover:bg-[#1F242E]"
                    : "border-slate-200 bg-white text-slate-700"
                }`}
              >
                {tStorefront(langCode, "clearSearch")}
              </button>
            </div>
            {searchResults.length === 0 ? (
              <div
                className={`rounded-2xl border border-dashed p-12 text-center ${
                  darkMode
                    ? "border-[#2A303C] bg-[#171A21] text-[#9BA4B5]"
                    : "border-slate-300 bg-white text-slate-500"
                }`}
              >
                {tStorefront(langCode, "noProductsFound")}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-7 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8">
                {searchResults.map((item) => renderProductCard(item, false, searchResults))}
              </div>
            )}
          </div>
        ) : subView.kind === "wishlist" ? (
          /* FULL WISHLIST VIEW */
          (() => {
            const wishlistedProducts = products.filter((p) => wishlistIds.includes(p.id));
            return (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onChangeSubView({ kind: "home" })}
                      className={`grid size-9 place-items-center rounded-full border shadow-2xs transition cursor-pointer ${
                        darkMode
                          ? "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                          : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                      }`}
                      aria-label="Back to home"
                    >
                      <ArrowLeft size={16} />
                    </button>
                    <div>
                      <h1 className="text-[20px] sm:text-[22px] font-extrabold tracking-tight flex items-center gap-2">
                        <Heart size={20} className="fill-rose-500 text-rose-500" />
                        My Wishlist
                      </h1>
                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                        {wishlistedProducts.length} saved item{wishlistedProducts.length === 1 ? "" : "s"}
                      </p>
                    </div>
                  </div>

                  {wishlistedProducts.length > 0 ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          wishlistedProducts.forEach((p) => {
                            if ((cart[p.id] ?? 0) === 0) onAddToCart(p);
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-bold text-white shadow-xs transition hover:opacity-90 cursor-pointer"
                        style={{ backgroundColor: effectivePrimary }}
                      >
                        <ShoppingCart size={14} />
                        Add All to Cart
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          wishlistedProducts.forEach((p) => onToggleWishlist(p.id));
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[12.5px] font-semibold transition cursor-pointer ${
                          darkMode
                            ? "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <Trash2 size={14} />
                        Clear All
                      </button>
                    </div>
                  ) : null}
                </div>

                {wishlistedProducts.length === 0 ? (
                  <div
                    className={`rounded-3xl border border-dashed p-12 text-center ${
                      darkMode ? "border-slate-800 bg-slate-900/60" : "border-slate-300 bg-white"
                    }`}
                  >
                    <div className="mx-auto grid size-14 place-items-center rounded-full bg-rose-50 text-rose-500 dark:bg-rose-950/50">
                      <Heart size={26} />
                    </div>
                    <h2 className="mt-4 text-[17px] font-bold">Your wishlist is empty</h2>
                    <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400">
                      Tap the heart icon on any product to save it here for quick reordering.
                    </p>
                    <button
                      type="button"
                      onClick={() => onChangeSubView({ kind: "home" })}
                      className="mt-5 inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-[13px] font-bold text-white shadow-xs transition hover:opacity-90 cursor-pointer"
                      style={{ backgroundColor: effectiveCtaColor }}
                    >
                      Explore Products
                      <ArrowRight size={14} />
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-4 sm:gap-x-4 sm:gap-y-7 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8">
                    {wishlistedProducts.map((item) => renderProductCard(item, false, wishlistedProducts))}
                  </div>
                )}
              </div>
            );
          })()
        ) : subView.kind === "categories" ? (
          /* ALL CATEGORIES VISUAL GRID (Zepto Style) */
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-[20px] sm:text-[22px] font-extrabold tracking-tight">Shop by Category</h1>
                <p className="text-[12.5px] text-slate-500">Tap any category to explore its subcategories &amp; products</p>
              </div>
              <button
                type="button"
                onClick={() => onChangeSubView({ kind: "home" })}
                className="inline-flex items-center gap-1 text-[13px] font-bold cursor-pointer"
                style={{ color: effectivePrimary }}
              >
                <ArrowLeft size={14} /> Home
              </button>
            </div>

            <div className="flex flex-wrap gap-3 sm:gap-4">
              {categories.map((cat) => {
                const hasCatImage = Boolean(showCategoryImages && cat.image);
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => onChangeSubView({ kind: "category_split", category: cat.name, subcategory: "ALL" })}
                    className="group flex w-[76px] sm:w-[86px] flex-col items-center text-center transition cursor-pointer"
                  >
                    <div
                      style={hasCatImage ? undefined : getTazaCategoryTileStyle(cat.name, darkMode)}
                      className={`flex size-[68px] sm:size-[76px] items-center justify-center overflow-hidden rounded-2xl border transition ${
                        hasCatImage
                          ? darkMode
                            ? "border-white/10 bg-[#232836]"
                            : "border-[rgba(31,23,18,0.06)] bg-[#EAE6DF]"
                          : "group-hover:brightness-[0.98]"
                      }`}
                    >
                      {hasCatImage ? (
                        <img
                          src={cat.image!}
                          alt={cat.name}
                          className={`h-full w-full object-cover transition duration-300 group-hover:scale-105 ${
                            darkMode ? "" : "mix-blend-multiply"
                          }`}
                        />
                      ) : (
                        <ZeptoCategoryIcon
                          name={cat.name}
                          size={30}
                          darkMode={darkMode}
                          className="transition duration-300 group-hover:scale-110"
                        />
                      )}
                    </div>
                    <span className="mt-1.5 text-[11px] sm:text-[11.5px] font-semibold leading-tight line-clamp-2 text-slate-800 dark:text-slate-200">
                      {cat.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : subView.kind === "category_split" ? (
          /* LEFT SUBCATEGORY RAIL + RIGHT ITEMS GRID (Reference Image 2) */
          (() => {
            const catSubs = subcategories.filter(
              (s) => (s.parent_name || "").toLowerCase() === subView.category.toLowerCase(),
            );
            const categoryProducts = visibleProducts.filter(
              (p) => (p.category || "").toLowerCase() === subView.category.toLowerCase(),
            );
            const visibleItems =
              subView.subcategory === "ALL"
                ? categoryProducts
                : categoryProducts.filter(
                    (p) => (p.sub_category || "").toLowerCase() === subView.subcategory.toLowerCase(),
                  );

            const sortedItems = [...visibleItems].sort((a, b) => {
              if (sortOrder === "price_asc") return (a.selling_price_paise ?? 0) - (b.selling_price_paise ?? 0);
              if (sortOrder === "price_desc") return (b.selling_price_paise ?? 0) - (a.selling_price_paise ?? 0);
              if (sortOrder === "discount") {
                const da = (a.mrp_paise ?? 0) - (a.selling_price_paise ?? 0);
                const db = (b.mrp_paise ?? 0) - (b.selling_price_paise ?? 0);
                return db - da;
              }
              return 0;
            });

            return (
              <div className="space-y-3">
                {/* Category Header + Breadcrumb & Sort Bar (Reference Image 4) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => onChangeSubView({ kind: "home" })}
                      className="grid size-8 shrink-0 place-items-center rounded-full border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      aria-label="Back to Home"
                    >
                      <ArrowLeft size={15} />
                    </button>
                    <div className="min-w-0">
                      <h1 className="truncate text-[16px] sm:text-[18px] font-bold tracking-tight text-slate-950 dark:text-white">
                        {subView.subcategory === "ALL" ? subView.category : subView.subcategory}
                      </h1>
                      <div className="flex items-center gap-1 text-[11.5px] text-slate-500">
                        <button
                          type="button"
                          onClick={() => onChangeSubView({ kind: "home" })}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          Home
                        </button>
                        <ChevronRight size={11} />
                        <button
                          type="button"
                          onClick={() => onChangeSubView({ kind: "category_split", category: subView.category, subcategory: "ALL" })}
                          className={subView.subcategory === "ALL" ? "font-semibold text-slate-900 dark:text-white" : "hover:text-slate-900 cursor-pointer"}
                        >
                          {subView.category}
                        </button>
                        {subView.subcategory !== "ALL" ? (
                          <>
                            <ChevronRight size={11} />
                            <span className="font-semibold text-slate-900 dark:text-white truncate">{subView.subcategory}</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="hidden sm:inline text-[11.5px] font-medium text-slate-400">
                      {sortedItems.length} items
                    </span>
                    {showSortDropdown ? (
                      <select
                        value={sortOrder}
                        onChange={(e) => setSortOrder(e.target.value as typeof sortOrder)}
                        className={`h-8 rounded-xl border px-2.5 text-[11.5px] font-semibold outline-none cursor-pointer ${
                          darkMode ? "border-slate-700 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        <option value="relevance">Sort: Relevance</option>
                        <option value="price_asc">Price: Low to High</option>
                        <option value="price_desc">Price: High to Low</option>
                        <option value="discount">Biggest Savings</option>
                      </select>
                    ) : null}
                  </div>
                </div>

                {/* Split Layout: Left Vertical Subcategories + Right Products Grid (Image 2) */}
                <div className="flex gap-1.5 sm:gap-4 md:gap-5 items-start">
                  <aside
                    className={`sticky top-[120px] w-[62px] sm:w-[92px] md:w-[196px] shrink-0 space-y-1 border-r pr-1.5 md:pr-2.5 max-h-[calc(100vh-140px)] overflow-y-auto no-scrollbar ${
                      darkMode ? "border-[#2A303C] bg-[#0E1015]" : "border-slate-100 bg-white"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onChangeSubView({ kind: "category_split", category: subView.category, subcategory: "ALL" })
                      }
                      className={`relative flex w-full flex-col md:flex-row items-center md:justify-start md:gap-2.5 rounded-xl p-1.5 md:px-2.5 md:py-2 text-center md:text-left transition cursor-pointer ${
                        subView.subcategory === "ALL"
                          ? "bg-[#fef1e8] text-[#c2410c] dark:bg-orange-950/40 dark:text-orange-300"
                          : "text-slate-600 hover:bg-slate-50 dark:text-slate-400"
                      }`}
                    >
                      {subView.subcategory === "ALL" ? (
                        <span
                          className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full"
                          style={{ backgroundColor: effectivePrimary }}
                        />
                      ) : null}
                      <span
                        className="grid size-10 md:size-9 shrink-0 place-items-center rounded-xl text-white shadow-2xs"
                        style={{
                          backgroundColor: effectiveCtaColor,
                        }}
                      >
                        <Tag size={16} />
                      </span>
                      <span className="mt-1 md:mt-0 text-[10px] md:text-[13px] font-bold leading-tight">
                        All
                      </span>
                    </button>

                    {catSubs.map((sub) => {
                      const active = subView.subcategory.toLowerCase() === sub.name.toLowerCase();
                      return (
                        <button
                          key={sub.id ?? sub.name}
                          type="button"
                          onClick={() =>
                            onChangeSubView({
                              kind: "category_split",
                              category: subView.category,
                              subcategory: sub.name,
                            })
                          }
                          className={`relative flex w-full flex-col md:flex-row items-center md:justify-start md:gap-2.5 rounded-xl p-1.5 md:px-2.5 md:py-2 text-center md:text-left transition cursor-pointer ${
                            active
                              ? "bg-[#fef1e8] text-[#c2410c] dark:bg-orange-950/40 dark:text-orange-300"
                              : "text-slate-600 hover:bg-slate-50 dark:text-slate-400"
                          }`}
                        >
                          {active ? (
                            <span
                              className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full"
                              style={{ backgroundColor: effectivePrimary }}
                            />
                          ) : null}
                          <div
                            style={
                              showCategoryImages && sub.image
                                ? undefined
                                : getTazaCategoryTileStyle(sub.name, darkMode)
                            }
                            className={`flex size-10 md:size-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border ${
                              showCategoryImages && sub.image
                                ? darkMode
                                  ? "border-white/10 bg-[#232836]"
                                  : "border-[rgba(31,23,18,0.06)] bg-[#EAE6DF]"
                                : ""
                            }`}
                          >
                            {showCategoryImages && sub.image ? (
                              <img
                                src={sub.image}
                                alt={sub.name}
                                className={`h-full w-full object-contain p-1 ${darkMode ? "" : "mix-blend-multiply"}`}
                              />
                            ) : (
                              <ZeptoCategoryIcon name={sub.name} size={20} darkMode={darkMode} />
                            )}
                          </div>
                          <span className={`mt-1 md:mt-0 text-[10px] md:text-[12.5px] leading-tight line-clamp-2 ${active ? "font-bold" : "font-medium"}`}>
                            {sub.name}
                          </span>
                        </button>
                      );
                    })}
                  </aside>

                  <div className="min-w-0 flex-1 space-y-4">
                    {showBanners && activeBanners.length > 0 ? (
                      <div className="hidden sm:block">
                        <StorefrontBanners
                          onlineSettings={onlineSettings}
                          banners={banners.slice(0, 3)}
                          showBanners={showBanners}
                          bannerLayout={bannerLayout}
                          themeVariant="default"
                          brandPrimaryColor={effectivePrimary}
                          cornerRadiusClass={appearance.cardRadiusClass}
                        />
                      </div>
                    ) : null}

                    {sortedItems.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                        No products in this selection yet.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-x-2.5 gap-y-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 sm:gap-x-4 sm:gap-y-7">
                        {sortedItems.map((item) => renderProductCard(item, false, sortedItems))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()
        ) : subView.kind === "shelf" ? (
          /* VIEW ALL DEDICATED SHELF PAGE */
          (() => {
            const sortedItems = [...subView.items].sort((a, b) => {
              if (sortOrder === "price_asc") return (a.selling_price_paise ?? 0) - (b.selling_price_paise ?? 0);
              if (sortOrder === "price_desc") return (b.selling_price_paise ?? 0) - (a.selling_price_paise ?? 0);
              if (sortOrder === "discount") {
                return ((b.mrp_paise ?? 0) - (b.selling_price_paise ?? 0)) - ((a.mrp_paise ?? 0) - (a.selling_price_paise ?? 0));
              }
              return 0;
            });
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500">
                      <button
                        type="button"
                        onClick={() => onChangeSubView({ kind: "home" })}
                        className="hover:text-slate-900 cursor-pointer"
                      >
                        Home
                      </button>
                      <ChevronRight size={13} />
                      <span className="font-semibold text-slate-900 dark:text-white">{subView.title}</span>
                    </div>
                    <h1 className="mt-1 text-[22px] font-extrabold tracking-tight">{subView.title}</h1>
                    <p className="text-[12.5px] text-slate-500">
                      Browse all products from <strong style={{ color: effectivePrimary }}>{sortedItems.length} Products</strong>
                    </p>
                  </div>

                  {showSortDropdown ? (
                    <select
                      value={sortOrder}
                      onChange={(e) => setSortOrder(e.target.value as typeof sortOrder)}
                      className={`h-9 rounded-xl border px-3 text-[12.5px] font-semibold outline-none ${
                        darkMode ? "border-slate-700 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      <option value="relevance">Sort: Relevance</option>
                      <option value="price_asc">Price: Low to High</option>
                      <option value="price_desc">Price: High to Low</option>
                      <option value="discount">Biggest Savings</option>
                    </select>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-x-2.5 gap-y-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 sm:gap-x-4 sm:gap-y-7">
                  {sortedItems.map((item) => renderProductCard(item, false, sortedItems))}
                </div>
              </div>
            );
          })()
        ) : (
          /* ============================================================= */
          /* HOME PAGE VIEW: DYNAMIC BLOCKS, BANNERS, CATEGORIES, SHELVES  */
          /* ============================================================= */
          (() => {
            const bannersNode =
              showBanners && activeBanners.length > 0 ? (
                <StorefrontBanners
                  key="home-banners"
                  onlineSettings={onlineSettings}
                  banners={banners}
                  showBanners={showBanners}
                  bannerLayout={bannerLayout}
                  themeVariant="default"
                  brandPrimaryColor={effectivePrimary}
                  cornerRadiusClass={appearance.cardRadiusClass}
                  onCtaClick={(href) => {
                    if (href.startsWith("#category=")) {
                      const cat = decodeURIComponent(href.slice("#category=".length));
                      onChangeSubView({ kind: "category_split", category: cat, subcategory: "ALL" });
                    } else if (href === "#categories") {
                      onChangeSubView({ kind: "categories" });
                    } else if (href === "#catalog" && typeof document !== "undefined") {
                      document.getElementById("sf-default-catalog")?.scrollIntoView({ behavior: "smooth" });
                    }
                  }}
                />
              ) : null;

            const categoriesNode =
              categories.length > 0 ? (
                <section key="home-categories" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className={`text-[19px] sm:text-[21px] font-bold tracking-[-0.025em] ${darkMode ? "text-white" : "text-[#111827]"}`}>
                      {tStorefront(langCode, "shopByCategory")}
                    </h2>
                    <button
                      type="button"
                      onClick={() => onChangeSubView({ kind: "categories" })}
                      className="inline-flex items-center gap-0.5 text-[14px] font-semibold tracking-[-0.01em] text-[#c2410c] dark:text-orange-400 hover:text-[#9a3412] cursor-pointer"
                    >
                      {tStorefront(langCode, "seeAll")} <ChevronRight size={16} />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-3 sm:gap-3.5">
                    {categories.slice(0, 12).map((cat) => {
                      const hasCatImage = Boolean(showCategoryImages && cat.image);
                      return (
                        <button
                          key={cat.name}
                          type="button"
                          onClick={() =>
                            onChangeSubView({ kind: "category_split", category: cat.name, subcategory: "ALL" })
                          }
                          className="group flex w-[74px] sm:w-[82px] flex-col items-center text-center cursor-pointer"
                        >
                          <div
                            style={hasCatImage ? undefined : getTazaCategoryTileStyle(cat.name, darkMode)}
                            className={`flex size-[66px] sm:size-[74px] items-center justify-center overflow-hidden ${appearance.mediaRadiusClass} border transition ${
                              hasCatImage
                                ? darkMode
                                  ? "border-white/10 bg-[#232836]"
                                  : "border-[rgba(31,23,18,0.06)] bg-[#EAE6DF]"
                                : "group-hover:brightness-[0.98]"
                            }`}
                          >
                            {hasCatImage ? (
                              <img
                                src={cat.image!}
                                alt={cat.name}
                                className={`h-full w-full object-cover transition duration-300 group-hover:scale-105 ${
                                  darkMode ? "" : "mix-blend-multiply"
                                }`}
                              />
                            ) : (
                              <ZeptoCategoryIcon
                                name={cat.name}
                                size={28}
                                darkMode={darkMode}
                                className="transition duration-300 group-hover:scale-110"
                              />
                            )}
                          </div>
                          <span className="mt-2 text-[12px] sm:text-[13px] font-semibold leading-[1.3] tracking-[-0.01em] line-clamp-2 text-[#111827] dark:text-slate-200">
                            {cat.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null;

            const renderedSections: ReactNode[] = [];
            let renderedBanners = false;
            let renderedCategories = false;
            let renderedPopular = false;
            const renderedCollectionIds = new Set<string>();
            const renderedShelfIds = new Set<string>();

            const renderCollectionShelf = (col: (typeof resolvedCollections)[number]) => {
              if (renderedCollectionIds.has(col.id)) return null;
              renderedCollectionIds.add(col.id);
              return renderHorizontalShelf(
                `collection-${col.id}`,
                col.name,
                col.items,
                () => onChangeSubView({ kind: "shelf", title: col.name, items: col.items }),
                col.description,
              );
            };

            const renderRemainingShelves = () => {
              const nodes: ReactNode[] = [];
              for (const shelf of resolvedShelves) {
                if (renderedShelfIds.has(shelf.id)) continue;
                renderedShelfIds.add(shelf.id);
                nodes.push(
                  renderHorizontalShelf(shelf.id, shelf.title, shelf.items, () =>
                    onChangeSubView({ kind: "shelf", title: shelf.title, items: shelf.items }),
                  ),
                );
              }
              return nodes;
            };

            if (rawBlocks.length > 0) {
              const sortedBlocks = [...rawBlocks]
                .map((b, idx) => ({ block: b, idx }))
                .sort(
                  (a, b) =>
                    (a.block.sortOrder ?? a.block.order ?? a.idx) -
                    (b.block.sortOrder ?? b.block.order ?? b.idx),
                );

              for (const { block } of sortedBlocks) {
                if (!block || block.enabled === false) continue;
                const t = String(block.type || "").toLowerCase();
                if (t === "banners" || t === "hero" || t === "promo_banners") {
                  if (!renderedBanners && bannersNode) {
                    renderedSections.push(bannersNode);
                    renderedBanners = true;
                  }
                } else if (t === "categories") {
                  if (!renderedCategories && categoriesNode) {
                    renderedSections.push(categoriesNode);
                    renderedCategories = true;
                  }
                } else if (t === "popular" || t === "flash_deals") {
                  if (!renderedPopular) {
                    const popShelf = resolvedShelves.find((s) => s.source === "popular");
                    const popItems =
                      popShelf?.items ?? visibleProducts.filter((p) => p.is_popular);
                    if (popItems.length > 0) {
                      if (popShelf) renderedShelfIds.add(popShelf.id);
                      const popTitle =
                        block.title?.trim() ||
                        popShelf?.title ||
                        tStorefront(langCode, "popular");
                      renderedSections.push(
                        renderHorizontalShelf(`block-${block.id}`, popTitle, popItems, () =>
                          onChangeSubView({ kind: "shelf", title: popTitle, items: popItems }),
                        ),
                      );
                      renderedPopular = true;
                    }
                  }
                } else if (t === "collection" && block.collectionId) {
                  const col = resolvedCollections.find((c) => c.id === block.collectionId);
                  if (col) {
                    const node = renderCollectionShelf(col);
                    if (node) renderedSections.push(node);
                  }
                } else if (t === "collections") {
                  for (const col of resolvedCollections) {
                    const node = renderCollectionShelf(col);
                    if (node) renderedSections.push(node);
                  }
                } else if (
                  t === "featured_grid" ||
                  t === "shelves" ||
                  t === "category_shelves" ||
                  t === "catalog"
                ) {
                  renderedSections.push(...renderRemainingShelves());
                }
              }

              // Safety nets for enabled features not explicitly listed in blocks[]
              const categoriesExplicitlyDisabled = rawBlocks.some(
                (b) => b && b.type === "categories" && b.enabled === false,
              );
              const collectionsExplicitlyDisabled = rawBlocks.some(
                (b) => b && b.type === "collections" && b.enabled === false,
              );
              const shelvesExplicitlyDisabled = rawBlocks.some(
                (b) =>
                  b &&
                  (b.type === "featured_grid" || b.type === "shelves" || b.type === "category_shelves") &&
                  b.enabled === false,
              );

              if (!renderedBanners && bannersNode) {
                renderedSections.unshift(bannersNode);
                renderedBanners = true;
              }
              if (!renderedCategories && !categoriesExplicitlyDisabled && categoriesNode) {
                const insertIdx = renderedBanners ? 1 : 0;
                renderedSections.splice(insertIdx, 0, categoriesNode);
                renderedCategories = true;
              }
              if (!collectionsExplicitlyDisabled) {
                for (const col of resolvedCollections) {
                  const node = renderCollectionShelf(col);
                  if (node) renderedSections.push(node);
                }
              }
              if (!shelvesExplicitlyDisabled) {
                renderedSections.push(...renderRemainingShelves());
              }
            } else {
              if (bannersNode) renderedSections.push(bannersNode);
              if (categoriesNode) renderedSections.push(categoriesNode);
              for (const col of resolvedCollections) {
                const node = renderCollectionShelf(col);
                if (node) renderedSections.push(node);
              }
              renderedSections.push(...renderRemainingShelves());
            }

            return (
              <div id="sf-default-catalog" className="space-y-7">
                {renderedSections}
              </div>
            );
          })()
        )}
      </main>

      {/* Mobile/Tablet (<1024px) Instamart-Style Immersive Product Detail Overlay */}
      {peekState ? (
        <InstamartProductPeekModal
          product={peekState.product}
          siblingProducts={peekState.siblings}
          allProducts={products}
          storeName={storeName}
          brandPrimaryColor={effectivePrimary}
          ctaColor={effectiveCtaColor}
          darkMode={darkMode}
          hasCustomPageBackground={hasCustomBg}
          onlineSettings={onlineSettings}
          deliveryEtaLabel={deliveryEtaLabel}
          cart={cart}
          totalCartCount={totalCartCount}
          wishlistIds={wishlistIds}
          showWishlist={showWishlist}
          showMrpStrike={showMrpStrike}
          showDiscountBadge={showDiscountBadge}
          lowStockThreshold={lowStockThreshold}
          selectedLanguage={langCode}
          tryonEnabled={tryonEnabled}
          enableDarkModeToggle={enableDarkModeToggle}
          onToggleDarkMode={onToggleDarkMode}
          formatPrice={(p) => formatMoney(p)}
          onClose={() => setPeekState(null)}
          onPromoteToDesktop={(currentProduct) => {
            setPeekState(null);
            onChangeSubView({ kind: "product", productId: currentProduct.id });
            if (typeof window !== "undefined") {
              window.scrollTo({ top: 0, behavior: "smooth" });
            }
          }}
          onUpdateCartQty={(itemId, delta) => {
            onUpdateCartQty(itemId, delta);
            if (delta > 0) triggerAddAnimation(itemId);
          }}
          onAddQty={(target, addCount) => {
            onUpdateCartQty(target.id, addCount);
            triggerAddAnimation(target.id);
          }}
          onBuyNow={(target, addCount) => {
            onUpdateCartQty(target.id, addCount);
            onOpenCart();
          }}
          onOpenCart={onOpenCart}
          onToggleWishlist={onToggleWishlist}
          onSelectCategory={(cat) =>
            onChangeSubView({ kind: "category_split", category: cat, subcategory: "ALL" })
          }
          onSelectBrand={(brand) => {
            const brandItems = products.filter((p) => p.brand === brand);
            onChangeSubView({ kind: "shelf", title: `${brand} Products`, items: brandItems });
          }}
          onOpenTryOn={
            onOpenTryOn ? (target) => onOpenTryOn(target as DefaultThemeProduct) : undefined
          }
          onSelectFashionSize={
            onSelectFashionSize
              ? (target) => onSelectFashionSize(target as DefaultThemeProduct)
              : undefined
          }
          getRatingInfo={(target) => getProductRating(target as DefaultThemeProduct)}
          onRateProduct={handleRateProduct}
        />
      ) : null}

      {/* Parabolic Fly-to-Cart Drop Orbs */}
      {flyingItems.map((fi) => (
        <FlyingCartOrb
          key={fi.id}
          item={fi}
          onComplete={(id) =>
            setFlyingItems((prev) => prev.filter((item) => item.id !== id))
          }
        />
      ))}
      </div>
    </div>
  );
}
