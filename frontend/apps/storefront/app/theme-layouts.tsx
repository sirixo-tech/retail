"use client";

import type {
  StorefrontCurrencyMeta,
  StorefrontLanguageMeta,
} from "./lib/storefront-i18n";
import type { StorefrontProduct } from "./live-shop";
import { ElectroPulseTheme } from "./themes/electropulse/ElectroPulseTheme";
import { VerdantMartTheme } from "./themes/verdantmart/VerdantMartTheme";
import { WonderKidsTheme } from "./themes/wonderkids/WonderKidsTheme";

export type CatalogItem = StorefrontProduct & {
  variantCount?: number;
  minPricePaise?: number;
  maxPricePaise?: number;
  allVariants?: StorefrontProduct[];
};

export type CategoryChip = { name: string; count: number; image?: string | null };

export interface ThemeLayoutProps {
  themeVariant: "technova" | "littlejoy" | "freshmart";
  displayStoreName: string;
  logoUrl: string;
  brandPrimaryColor: string;
  brandSecondaryColor: string;
  onlineSettings: any;
  storeAddress: string;
  hours: string | null;
  openNow: boolean;
  items: StorefrontProduct[];
  visibleItems: StorefrontProduct[];
  catalogItems?: CatalogItem[];
  categoriesWithCounts: CategoryChip[];
  activeCategory: string;
  setActiveCategory: (cat: string) => void;
  query: string;
  setQuery: (q: string) => void;
  sortBy: "relevance" | "price_asc" | "price_desc" | "name";
  setSortBy: (s: "relevance" | "price_asc" | "price_desc" | "name") => void;
  qty: Record<string, number>;
  updateItemQty: (id: string, nextQty: number) => void;
  onAddProduct?: (item: CatalogItem) => void;
  totalItemsCount: number;
  grandTotalPaise: number;
  formatPrice: (paise: number) => string;
  productImageFor: (item: StorefrontProduct) => string | null;
  onOpenCart: () => void;
  onOpenLogin: () => void;
  onOpenOrders: () => void;
  onOpenQuickView: (item: StorefrontProduct, siblings?: StorefrontProduct[]) => void;
  promotedProduct?: StorefrontProduct | null;
  onPromotedProductHandled?: () => void;
  onOpenTryOn?: (item: StorefrontProduct) => void;
  onSelectFashionSize?: (item: StorefrontProduct) => void;
  tryonEnabled?: boolean;
  onOpenContactModal: () => void;
  onOpenVoiceAgent?: () => void;
  onOpenAddressModal?: () => void;
  selectedAddressLabel?: string;
  deliveryPromiseLabel?: string;
  isSignedIn?: boolean;
  showThemeFooter?: boolean;
  wishlistIds: string[];
  onToggleWishlist: (id: string) => void;
  customerPhone: string;
  customerOrdersCount: number;
  selectedLanguage: string;
  setSelectedLanguage: (lang: string) => void;
  availableLanguages?: StorefrontLanguageMeta[];
  currencyMeta?: StorefrontCurrencyMeta | null;
  showLanguageSwitcher?: boolean;
  darkMode: boolean;
  setDarkMode: (d: boolean) => void;
  newsletterEmail: string;
  setNewsletterEmail: (e: string) => void;
  onSubscribeNewsletter: () => void;
  newsletterSubscribed: boolean;
  pincode: string;
  setPincode: (p: string) => void;
  pincodeStatus: string | null;
  onCheckPincode: () => void;
  popularItems?: CatalogItem[];
  popularItemsSettings?: {
    show_in_storefront?: boolean;
    title?: string;
    subtitle?: string;
  } | null;
}

export function StorefrontThemedCatalog(props: ThemeLayoutProps) {
  if (props.themeVariant === "freshmart") {
    return <VerdantMartTheme {...props} />;
  }
  if (props.themeVariant === "littlejoy") {
    return <WonderKidsTheme {...props} />;
  }
  return <ElectroPulseTheme {...props} />;
}
