import type { StorefrontHelpFaq } from "./components/storefront-support-modal";
import type { StorefrontReturnPolicy } from "./lib/storefront-client";

export interface StorefrontProduct {
  id: string;
  slug?: string | null;
  sku?: string;
  name: string;
  selling_price_paise: number | null;
  mrp_paise?: number | null;
  category?: string | null;
  sub_category?: string | null;
  brand?: string | null;
  unit_short?: string | null;
  sold_by?: "unit" | "weight" | string | null;
  image?: string | null;
  image_url?: string | null;
  gallery?: string[];
  on_hand?: number;
  available_qty?: number;
  track_stock?: boolean;
  is_available?: boolean;
  in_stock?: boolean;
  is_popular?: boolean;
  description?: string | null;
  variant_group_id?: string | null;
  variant_label?: string | null;
  variant_parent_name?: string | null;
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
  details?: Record<string, unknown> | string | null;
  translations?: Record<string, { name?: string; description?: string }> | null;
  is_returnable?: boolean;
  return_window_days?: number | null;
  pack_size?: string | null;
  pack_config_units?: string | null;
  packaging_type?: string | null;
  product_form?: string | null;
  selling_format?: string | null;
  shelf_life?: string | null;
  shelf_life_value?: number | null;
  shelf_life_unit?: string | null;
  storage_type?: string | null;
  fssai_license_no?: string | null;
  manufacturer?: string | null;
  inventory_classification?: string | null;
  avg_rating?: number | null;
  review_count?: number | null;
  is_subscribable?: boolean;
  subscription_discount_bps?: number | null;
  subscription_frequencies?: string[] | null;
}

export interface PublicStoreSummary {
  id: string;
  name: string;
  public_slug: string;
  address_line?: string | null;
  city?: string | null;
  pincode?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export interface OnlineStoreSettingsPayload {
  basics?: {
    enabled?: boolean;
    storeName?: string;
    storeTheme?: string;
    storeTagline?: string;
    storeUrlPath?: string;
    currency?: string;
    defaultLanguage?: string;
    displayCurrency?: string;
    primaryColor?: string;
    secondaryColor?: string;
    fontFamily?: string;
    maintenanceMode?: boolean;
    maintenanceMessage?: string;
    guestCheckout?: boolean;
    phoneSignIn?: boolean;
    minOrderAmount?: number;
    maxOrderAmount?: number;
    hideOutOfStock?: boolean;
    allowBackorders?: boolean;
    showStockCount?: boolean;
    lowStockBadgeThreshold?: number;
  };
  loyalty?: {
    enabled?: boolean;
    programName?: string;
    earnRupeesPerPoint?: number;
    redeemPaisePerPoint?: number;
    minOrderToEarnRupees?: number;
    minRedeemPoints?: number;
    maxRedeemPercent?: number;
    maxRedeemRupeesPerOrder?: number;
    expiryMonths?: number;
    welcomeBonusPoints?: number;
    firstOrderBonusPoints?: number;
    tiersEnabled?: boolean;
    tiers?: Array<{ id?: string; name: string; minLifetimePoints: number; multiplier: number }>;
    onlineEnabled?: boolean;
    posEnabled?: boolean;
    kioskEnabled?: boolean;
  };
  returns?: Partial<StorefrontReturnPolicy>;
  contact?: {
    supportEmail?: string;
    supportPhone?: string;
    whatsappNumber?: string;
    storeAddress?: string;
    city?: string;
    state?: string;
    pincode?: string;
    postalCode?: string;
    openingTime?: string;
    closingTime?: string;
    enableFloatingWhatsapp?: boolean;
    whatsappPrefillText?: string;
    openingHoursText?: string;
    supportHoursText?: string;
    googleMapsApiKey?: string;
    storeLatitude?: number;
    storeLongitude?: number;
    generalInquiries?: Array<{ question?: string; answer?: string; category?: string }>;
  };
  helpFaqs?: StorefrontHelpFaq[];
  branding?: {
    logoUrl?: string;
    darkLogoUrl?: string;
    faviconUrl?: string;
    primaryColor?: string;
    secondaryColor?: string;
    brandTagline?: string;
    borderRadiusStyle?: "sharp" | "rounded" | "pill" | string;
    cardShadowStyle?: "none" | "soft" | "elevated" | "flat" | "subtle" | string;
    buttonStyle?: "solid" | "gradient" | "outline" | string;
    badgeColor?: string;
    headerBackground?: string;
  };
  hero?: {
    enabled?: boolean;
    showHero?: boolean;
    dismissed?: boolean;
    layout?: string;
    headline?: string;
    subheadline?: string;
    eyebrowBadge?: string;
    primaryCtaLabel?: string;
    primaryCtaHref?: string;
    secondaryCtaLabel?: string;
    secondaryCtaHref?: string;
    ctaText?: string;
    bannerImageUrl?: string;
    overlayOpacity?: number;
    deliveryTimeText?: string;
    promoHighlightText?: string;
    showTrustPills?: boolean;
    trustPill1?: string;
    trustPill2?: string;
    trustPill3?: string;
  };
  seo?: {
    metaTitle?: string;
    metaDescription?: string;
    metaKeywords?: string;
    ogImageUrl?: string;
    canonicalUrl?: string;
    robotsIndex?: boolean;
    googleAnalyticsId?: string;
    metaPixelId?: string;
    googleTagManagerId?: string;
    structuredDataJsonLd?: boolean;
  };
  popularItems?: {
    showInStorefront?: boolean;
    showInPos?: boolean;
    showInKiosk?: boolean;
    title?: string;
    subtitle?: string;
  };
  topbarFooter?: {
    showTopbar?: boolean;
    topbarText?: string;
    topbarBgColor?: string;
    topbarTextColor?: string;
    topbarLinkLabel?: string;
    topbarLinkHref?: string;
    showLanguageSwitcher?: boolean;
    showStoreLocatorLink?: boolean;
    showOrderTrackingLink?: boolean;
    showNavDock?: boolean;
    showFooter?: boolean;
    footerLayout?: "columns" | "centered" | "minimal";
    footerBgColor?: string;
    footerTextColor?: string;
    footerAboutText?: string;
    showStoreTimingsInFooter?: boolean;
    showNewsletterInFooter?: boolean;
    newsletterHeadline?: string;
    supportSectionTitle?: string;
    showPhoneInFooter?: boolean;
    showEmailInFooter?: boolean;
    showAddressInFooter?: boolean;
    showInquiryInFooter?: boolean;
    policiesSectionTitle?: string;
    refundPolicyText?: string;
    privacyPolicyText?: string;
    termsText?: string;
    showPaymentIconsInFooter?: boolean;
    paymentBadgesText?: string;
    footerCopyrightText?: string;
    showPoweredBy?: boolean;
    poweredByText?: string;
    showDownloadAppBadges?: boolean;
    playStoreUrl?: string;
    appStoreUrl?: string;
  };
  themeConfig?: {
    activeTheme?: string;
    showBanners?: boolean;
    showCollections?: boolean;
    showMrpStrike?: boolean;
    showDiscountPercentageBadge?: boolean;
    showBrandOnCard?: boolean;
    showSkuOnCard?: boolean;
    showQuickViewModal?: boolean;
    showAddToWishlist?: boolean;
    productGridColumnsDesktop?: number;
    productGridColumnsMobile?: number;
    productCardVariant?: string;
    stickyHeader?: boolean;
    stickyCartBarMobile?: boolean;
    enablePinCodeChecker?: boolean;
    enableDeliverySlotPicker?: boolean;
    enableStorePickupToggle?: boolean;
    showCategoryImages?: boolean;
    headerLeftMode?: "address" | "logo";
  };
  appearance?: {
    pageBackground?: string;
    brandColorWash?: "none" | "subtle" | "balanced" | "vivid";
    surfaceStyle?: "clean" | "tinted" | "high-contrast";
    contentWidth?: "compact" | "standard" | "wide";
    topBarStyle?: "light" | "dark" | "branded" | "glass";
    cornerStyle?: "sharp" | "rounded" | "pill";
    menuCardsStyle?: "flat" | "bordered" | "elevated" | "glass";
    headerShadow?: "none" | "subtle" | "elevated";
    headingScale?: "compact" | "default" | "large";
    imageAspectRatio?: "square" | "portrait" | "landscape";
    imageFit?: "cover" | "contain";
    cardPadding?: "compact" | "comfortable" | "spacious";
    categoryNavStyle?: "pills" | "underline" | "cards";
    addButtonStyle?: "solid" | "outline" | "soft" | "pill";
    showSearchBar?: boolean;
    showSortDropdown?: boolean;
    showStoreStatusBadge?: boolean;
    enableDarkModeToggle?: boolean;
  };
  enableDeliveryAvailability?: boolean;
  social?: {
    instagram?: string;
    facebook?: string;
    twitterX?: string;
    twitter?: string;
    youtube?: string;
    linkedin?: string;
    pinterest?: string;
    whatsappChannel?: string;
    telegram?: string;
    whatsapp?: string;
    enableSocialShareOnProducts?: boolean;
  };
  blocks?: {
    id: string;
    title: string;
    subtitle?: string;
    type: string;
    enabled: boolean;
    itemLimit?: number;
    sortOrder?: number;
    order?: number;
    collectionId?: string;
  }[];
  collections?: {
    id: string;
    name: string;
    slug?: string;
    description?: string;
    productIds?: string[];
    sortOrder?: number;
    enabled?: boolean;
  }[];
  banners?: {
    id: string;
    title: string;
    subtitle?: string;
    ctaText?: string;
    ctaLabel?: string;
    ctaLink?: string;
    ctaHref?: string;
    ctaStyle?: "solid" | "outline" | "pill_light" | "pill_dark";
    placement?: string;
    animation?: "none" | "fade_up" | "slide_left" | "zoom_in" | "ken_burns";
    align?: "left" | "center" | "right";
    overlayOpacity?: number;
    badge?: string;
    badgeText?: string;
    bgColor?: string;
    textColor?: string;
    imageUrl?: string;
    startsAt?: string;
    endsAt?: string;
    enabled?: boolean;
  }[];
  checkout?: {
    enableDelivery?: boolean;
    enablePickup?: boolean;
    freeDeliveryAbove?: number;
    deliveryFee?: number;
    packagingFee?: number;
    cancellationPolicyText?: string;
  };
  shipping?: {
    standardDeliveryFee?: number;
    freeDeliveryAbove?: number;
    packagingFee?: number;
    enablePackagingFee?: boolean;
    minOrderAmount?: number;
  };
  shippingMethods?: {
    id: string;
    name: string;
    zone: string;
    pinCodes: string;
    etaText: string;
    feeAmount: number;
    freeAboveAmount: number;
    codAvailable: boolean;
    enabled: boolean;
  }[];
  taxSettings?: {
    defaultCgstPct?: number;
    defaultSgstPct?: number;
    defaultIgstPct?: number;
    inclusiveInMrp?: boolean;
  };
  taxRates?: {
    id: string;
    name: string;
    hsnPrefix?: string;
    cgstPct?: number;
    sgstPct?: number;
    igstPct?: number;
    inclusiveInMrp?: boolean;
    enabled?: boolean;
  }[];
  payments?: {
    cod?: { enabled?: boolean; displayName?: string; description?: string };
    payAtStore?: { enabled?: boolean; displayName?: string; description?: string };
    upiQr?: {
      enabled?: boolean;
      displayName?: string;
      vpa?: string;
      merchantName?: string;
      instructions?: string;
    };
    razorpay?: { enabled?: boolean; mode?: "test" | "live"; keyId?: string; keySecret?: string };
    phonepe?: {
      enabled?: boolean;
      mode?: "test" | "live";
      merchantId?: string;
      saltKey?: string;
      saltIndex?: string;
    };
  };
}

export interface TenantSettingsPayload {
  businessName?: string;
  tradeName?: string;
  legalName?: string;
  gstin?: string;
  fssai?: string;
  supportEmail?: string;
  supportPhone?: string;
  registeredAddress?: string;
  currency?: string | null;
  wallet_tender_enabled?: boolean;
}

export const CART_STORAGE_KEY = "selfx_storefront_cart_v2";
export const CUSTOMER_STORAGE_KEY = "selfx_storefront_customer_v2";
export const STORE_STORAGE_KEY = "selfx_active_store_slug_v1";
export const SAVED_ADDRESSES_STORAGE_KEY = "selfx_storefront_saved_addresses_v2";

export type SavedCustomerAddress = {
  id: string;
  label: string; // "Home" | "Work" | "Other"
  name: string;
  phone: string;
  address: string;
  landmark?: string;
  pincode: string;
  latitude?: number | null;
  longitude?: number | null;
  isDefault?: boolean;
};

export type StorefrontVariantModalGroup = {
  parentName: string;
  category?: string | null;
  image?: string | null;
  variants: StorefrontProduct[];
};

export type LiveShopCartLineSummary = {
  id: string;
  name: string;
  count: number;
  lineTotalPaise: number;
  image?: string | null;
};
