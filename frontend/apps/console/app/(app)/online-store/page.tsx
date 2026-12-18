"use client";

import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bell,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  FileText,
  Flame,
  Globe,
  GripVertical,
  HelpCircle,
  Image as ImageIcon,
  Info,
  Languages,
  Layers,
  LayoutGrid,
  Link2,
  List,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Navigation,
  Package,
  Palette,
  Pencil,
  Percent,
  Phone,
  Pin,
  Play,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  UserCheck,
  UserMinus,
  Users,
  Wallet,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { notify } from "@selfx/ui";
import { useSmartPoll } from "../../lib/use-smart-poll";
import {
  BannerStudio,
  type BannerDisplayConfig,
  type BannerDisplayMode,
  type BannerHeightOption,
  type BannerStaticLayout,
  type BannerStudioItem,
} from "./banner-studio";
import { DeliveryDriversSettingsPanel } from "./delivery-driver-settings";
import {
  DEFAULT_STOREFRONT_NOTIFICATIONS,
  mergeNotificationsConfig,
  StorefrontNotificationsPanel,
  type StorefrontNotificationsConfig,
} from "./notifications-settings";
import { ReceiptData, ReceiptModal } from "../../../components/receipt-modal";
import { plainToken } from "../../lib/plain-token";
import { TokenMark } from "../../lib/token-mark";

async function csrfToken() {
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export type OnlineStoreSectionId =
  | "settings"
  | "collections"
  | "banners"
  | "subscribers"
  | "shipping"
  | "taxes";

type SettingsSubTab =
  | "basics"
  | "contact"
  | "branding"
  | "theme"
  | "seo"
  | "topbar-footer"
  | "social"
  | "notifications"
  | "delivery"
  | "returns";

export type OnlineReturnRequestType = "return_refund" | "refund_only" | "replacement";
export type OnlineReturnRefundMethod = "original_gateway" | "store_wallet" | "upi" | "bank_transfer";

export interface OnlineReturnsPolicyConfig {
  enabled: boolean;
  returnWindowDays: number;
  allowedRequestTypes: OnlineReturnRequestType[];
  allowedRefundMethods: OnlineReturnRefundMethod[];
  eligibleOrderStatuses: string[];
  requirePhotoEvidence: boolean;
  requireCustomerNote: boolean;
  autoRestockOnApprove: boolean;
  reasons: string[];
  policyNotice: string;
  nonReturnableNote: string;
}

const DEFAULT_RETURN_REASONS: string[] = [
  "Damaged or defective item",
  "Wrong item delivered",
  "Missing item or accessories",
  "Size or fit mismatch",
  "Quality not as expected",
  "Expired or near-expiry product",
];

const DEFAULT_RETURNS_POLICY: OnlineReturnsPolicyConfig = {
  enabled: false,
  returnWindowDays: 7,
  allowedRequestTypes: ["return_refund", "refund_only"],
  allowedRefundMethods: ["original_gateway", "store_wallet"],
  eligibleOrderStatuses: ["delivered", "completed"],
  requirePhotoEvidence: false,
  requireCustomerNote: true,
  autoRestockOnApprove: true,
  reasons: [...DEFAULT_RETURN_REASONS],
  policyNotice:
    "Return and refund requests can be submitted within the eligible return window after delivery. Every request is reviewed by our store team before approval and refund settlement.",
  nonReturnableNote:
    "Perishable goods, opened personal care items, innerwear, and clearance products marked non-returnable are not eligible unless received damaged or incorrect.",
};

export interface OnlineStoreConfig {
  basics: {
    enabled: boolean;
    storeName: string;
    topLeftDisplay?: "logo_only" | "logo_and_name" | "name_only";
    showStoreNameInHeader?: boolean;
    storeTheme: string;
    cartViewMode?: "drawer" | "full_page";
    currency: string;
    defaultLanguage: string;
    displayCurrency: string;
    enabledLanguages?: string[];
    allWarehouses?: boolean;
    defaultWarehouse?: string;
    fontFamily: string;
    primaryColor: string;
    secondaryColor: string;
    useRootDomain?: boolean;
    storeUrlPath: string;
    customDomain?: string;
    maintenanceMode: boolean;
    maintenanceMessage: string;
    guestCheckout: boolean;
    phoneSignIn: boolean;
    minOrderAmount: number;
    maxOrderAmount: number;
    orderAutoConfirm: boolean;
    showCategoryImages?: boolean;
    voiceSearchEnabled?: boolean;
    outOfStockBehavior?: "mark" | "hide";
    inventorySyncMode?: "realtime" | "scheduled" | "manual";
    hideOutOfStock: boolean;
    allowBackorders?: boolean;
    showStockCount?: boolean;
    lowStockBadgeThreshold: number;
  };
  loyalty: {
    enabled: boolean;
    programName?: string;
    posEnabled?: boolean;
    onlineEnabled?: boolean;
    enableOnlineEarnRedeem?: boolean;
    enablePosEarnRedeem?: boolean;
    allowStackWithCoupons?: boolean;
    earnRupeesPerPoint: number;
    minOrderToEarnRupees?: number;
    minOrderAmountToRedeem?: number;
    welcomeBonusPoints?: number;
    signupBonusPoints?: number;
    birthdayBonusPoints?: number;
    firstOrderBonusPoints?: number;
    excludeDiscountedItems?: boolean;
    redeemPaisePerPoint: number;
    minRedeemPoints: number;
    maxRedeemPercent: number;
    maxRedeemRupeesCap?: number;
    expiryMonths?: number;
    expiryDays?: number;
    tierEnabled?: boolean;
    silverThresholdPoints?: number;
    silverMultiplier?: number;
    goldThresholdPoints?: number;
    goldMultiplier?: number;
    platinumThresholdPoints?: number;
    platinumMultiplier?: number;
    tiers?: {
      id: string;
      name: string;
      minLifetimePoints: number;
      multiplier: number;
      perkDescription: string;
    }[];
  };
  contact: {
    supportEmail: string;
    supportPhone: string;
    whatsappNumber: string;
    enableFloatingWhatsapp: boolean;
    whatsappPrefillText: string;
    storeAddress: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    googleMapsEmbedUrl: string;
    googleMapsApiKey: string;
    storeLatitude: number;
    storeLongitude: number;
    openingHoursText: string;
    supportHoursText: string;
  };
  branding: {
    logoUrl: string;
    darkLogoUrl: string;
    faviconUrl: string;
    appleTouchIconUrl: string;
    brandTagline: string;
    borderRadiusStyle: "sharp" | "rounded" | "pill";
    cardShadowStyle: "flat" | "subtle" | "elevated";
    buttonStyle: "solid" | "gradient" | "outline";
    badgeColor: string;
    headerBackground: string;
  };
  hero: {
    enabled: boolean;
    layout: "split" | "fullbleed" | "carousel" | "minimal";
    eyebrowBadge: string;
    headline: string;
    subheadline: string;
    primaryCtaLabel: string;
    primaryCtaHref: string;
    secondaryCtaLabel: string;
    secondaryCtaHref: string;
    bannerImageUrl: string;
    overlayOpacity: number;
    showTrustPills: boolean;
    trustPill1: string;
    trustPill2: string;
    trustPill3: string;
    promoHighlightText: string;
    dismissed?: boolean;
  };
  themeConfig: {
    activeTheme: string;
    preset?: string;
    productGridColumnsDesktop: 3 | 4 | 5 | 6;
    productGridColumnsMobile: 1 | 2;
    productCardVariant: "modern-supermarket" | "electronics-spec" | "minimal-fashion" | "compact-list";
    showMrpStrike: boolean;
    showDiscountPercentageBadge: boolean;
    showUnitWeightSelector: boolean;
    showQuickViewModal: boolean;
    showAddToWishlist: boolean;
    showBrandOnCard: boolean;
    showSkuOnCard: boolean;
    stickyHeader: boolean;
    stickyCartBarMobile: boolean;
    enablePinCodeChecker?: boolean;
    enableDeliverySlotPicker: boolean;
    enableStorePickupToggle: boolean;
    showBanners: boolean;
    showCollections: boolean;
    showFixedBanner: boolean;
    showCategoryImages: boolean;
    headerLeftMode: "address" | "logo";
    bannerLayout?: BannerDisplayMode | "bento_grid" | "full_carousel" | "split_cards";
    bannerStaticLayout?: BannerStaticLayout;
    bannerScrollCount?: number;
    bannerAutoPlaySeconds?: number;
    bannerHeight?: BannerHeightOption;
    bannerAutoPlay?: boolean;
    bannerShowArrows?: boolean;
    bannerShowDots?: boolean;
    showSubcategoriesBelowBanner?: boolean;
    homeShelves?: {
      id: string;
      title: string;
      source: "popular" | "all" | "collection" | "category" | "subcategory";
      filterValue?: string;
      itemLimit?: number;
      enabled: boolean;
    }[];
  };
  appearance?: {
    pageBackground: string;
    brandColorWash: "none" | "subtle" | "balanced" | "vivid";
    surfaceStyle: "clean" | "tinted" | "high-contrast";
    contentWidth: "compact" | "standard" | "wide";
    topBarStyle: "light" | "dark" | "branded" | "glass";
    cornerStyle: "sharp" | "rounded" | "pill";
    menuCardsStyle: "flat" | "bordered" | "elevated" | "glass";
    headerShadow: "none" | "subtle" | "elevated";
    headingScale: "compact" | "default" | "large";
    imageAspectRatio: "square" | "portrait" | "landscape";
    imageFit: "cover" | "contain";
    cardPadding: "compact" | "comfortable" | "spacious";
    categoryNavStyle: "pills" | "underline" | "cards";
    addButtonStyle: "solid" | "outline" | "soft" | "pill";
    showSearchBar: boolean;
    showSortDropdown: boolean;
    showStoreStatusBadge: boolean;
    enableDarkModeToggle: boolean;
    searchPlaceholderTerms?: string;
    searchPlaceholderTransition?: "fade" | "slide" | "typewriter";
  };
  enableDeliveryAvailability: boolean;
  serviceableLocations: {
    id: string;
    name?: string;
    areaName?: string;
    pincode?: string;
    pinCode?: string;
    deliveryFee: number;
    minOrderAmount: number;
    etaText: string;
    enabled: boolean;
  }[];
  deliverySlots: {
    id: string;
    label: string;
    sublabel?: string;
    feeAmount?: number;
    cutoffInfo?: string;
    enabled: boolean;
  }[];
  seo: {
    metaTitle: string;
    metaDescription: string;
    metaKeywords: string;
    ogImageUrl: string;
    canonicalUrl: string;
    robotsIndex: boolean;
    googleAnalyticsId: string;
    metaPixelId: string;
    googleTagManagerId: string;
    structuredDataJsonLd: boolean;
    autoGenerateSitemap: boolean;
  };
  topbarFooter: {
    showTopbar: boolean;
    topbarText: string;
    topbarLinkLabel: string;
    topbarLinkHref: string;
    topbarBgColor: string;
    topbarTextColor: string;
    showLanguageSwitcher: boolean;
    showStoreLocatorLink: boolean;
    showOrderTrackingLink: boolean;
    showFooter?: boolean;
    footerLayout?: "columns" | "centered" | "minimal";
    footerBgColor?: string;
    footerTextColor?: string;
    footerAboutText: string;
    showStoreTimingsInFooter?: boolean;
    showNewsletterInFooter: boolean;
    newsletterHeadline?: string;
    supportSectionTitle?: string;
    showPhoneInFooter?: boolean;
    showEmailInFooter?: boolean;
    showAddressInFooter?: boolean;
    showInquiryInFooter?: boolean;
    policiesSectionTitle?: string;
    refundPolicyText: string;
    privacyPolicyText: string;
    termsText: string;
    showPaymentIconsInFooter: boolean;
    paymentBadgesText?: string;
    footerCopyrightText: string;
    showPoweredBy?: boolean;
    poweredByText?: string;
    showDownloadAppBadges: boolean;
    playStoreUrl: string;
    appStoreUrl: string;
  };
  social: {
    instagram: string;
    facebook: string;
    twitterX: string;
    youtube: string;
    linkedin: string;
    pinterest: string;
    telegram: string;
    whatsappChannel: string;
    enableSocialShareOnProducts: boolean;
  };
  blocks: {
    id: string;
    title: string;
    subtitle: string;
    type: "hero" | "categories" | "popular_items" | "collections" | "flash_deals" | "featured_grid" | "promo_banners" | "brand_marquee" | "testimonials" | "newsletter" | "trust_strip";
    enabled: boolean;
    itemLimit: number;
  }[];
  collections: {
    id: string;
    name: string;
    slug: string;
    description: string;
    productIds?: string[];
    productCount: number;
    featured: boolean;
    enabled: boolean;
    sortOrder: number;
  }[];
  helpFaqs?: {
    id: string;
    question: string;
    answer: string;
    category: string;
    enabled: boolean;
    sortOrder: number;
  }[];
  banners: {
    id: string;
    title: string;
    subtitle: string;
    ctaText: string;
    ctaLink: string;
    placement: "home_top" | "home_mid" | "category_header" | "popup";
    badgeText: string;
    bgColor: string;
    enabled: boolean;
  }[];
  subscribers: {
    id: string;
    email: string;
    phone: string;
    source: string;
    subscribedAt: string;
    status: "active" | "unsubscribed";
  }[];
  messages: {
    id: string;
    customerName: string;
    email: string;
    phone: string;
    subject: string;
    message: string;
    createdAt: string;
    status: "unread" | "replied" | "resolved";
  }[];
  inviteCodes: {
    id: string;
    code: string;
    discountType: "percentage" | "fixed" | "free_shipping";
    discountValue: number;
    minOrderAmount: number;
    usageCount: number;
    maxUsage: number;
    expiresAt: string;
    enabled: boolean;
  }[];
  shipping: {
    standardDeliveryFee: number;
    freeDeliveryAbove: number;
    packagingFee: number;
    enablePackagingFee: boolean;
    minOrderAmount: number;
  };
  shippingMethods: {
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
  taxSettings: {
    defaultCgstPct: number;
    defaultSgstPct: number;
    defaultIgstPct: number;
    inclusiveInMrp: boolean;
  };
  taxRates: {
    id: string;
    name: string;
    hsnPrefix: string;
    cgstPct: number;
    sgstPct: number;
    igstPct: number;
    cessPct: number;
    inclusiveInMrp: boolean;
    enabled: boolean;
  }[];
  payments: {
    cod: {
      enabled: boolean;
      displayName: string;
      description: string;
    };
    upiQr: {
      enabled: boolean;
      displayName: string;
      vpa: string;
      merchantName: string;
      instructions: string;
    };
    razorpay: {
      enabled: boolean;
      mode: "test" | "live";
      keyId: string;
      keySecret: string;
    };
    phonepe: {
      enabled: boolean;
      mode: "test" | "live";
      merchantId: string;
      saltKey: string;
      saltIndex: string;
    };
    paytm: {
      enabled: boolean;
      mode: "test" | "live";
      merchantId: string;
      merchantKey: string;
    };
    stripe: {
      enabled: boolean;
      mode: "test" | "live";
      publishableKey: string;
      secretKey: string;
    };
  };
  notifications?: StorefrontNotificationsConfig;
  returns: OnlineReturnsPolicyConfig;
  popularItems?: {
    showInStorefront: boolean;
    showInPos: boolean;
    showInKiosk: boolean;
    title: string;
    subtitle: string;
  };
}

type ServiceableLocationItem = OnlineStoreConfig["serviceableLocations"][number];
type DeliverySlotItem = OnlineStoreConfig["deliverySlots"][number];
type AppearanceConfig = NonNullable<OnlineStoreConfig["appearance"]>;

const DEFAULT_APPEARANCE: AppearanceConfig = {
  pageBackground: "",
  brandColorWash: "balanced",
  surfaceStyle: "clean",
  contentWidth: "standard",
  topBarStyle: "light",
  cornerStyle: "rounded",
  menuCardsStyle: "bordered",
  headerShadow: "subtle",
  headingScale: "default",
  imageAspectRatio: "square",
  imageFit: "cover",
  cardPadding: "comfortable",
  categoryNavStyle: "pills",
  addButtonStyle: "solid",
  showSearchBar: true,
  showSortDropdown: true,
  showStoreStatusBadge: false,
  enableDarkModeToggle: true,
};
type CollectionItem = OnlineStoreConfig["collections"][number];
type BannerItem = OnlineStoreConfig["banners"][number];
type SubscriberItem = OnlineStoreConfig["subscribers"][number];
type InviteCodeItem = OnlineStoreConfig["inviteCodes"][number];

const DEFAULT_ONLINE_STORE_CONFIG: OnlineStoreConfig = {
  basics: {
    enabled: true,
    storeName: "",
    topLeftDisplay: "logo_only",
    showStoreNameInHeader: false,
    storeTheme: "Modern Supermarket & Retail Theme",
    currency: "Indian Rupee (₹)",
    defaultLanguage: "English",
    displayCurrency: "Same as base currency",
    enabledLanguages: ["en", "hi", "kn", "ta", "te"],
    allWarehouses: true,
    defaultWarehouse: "Main Store Warehouse",
    fontFamily: "DM Sans, sans-serif",
    primaryColor: "#f26b21",
    secondaryColor: "#15803d",
    useRootDomain: false,
    storeUrlPath: "",
    customDomain: "",
    maintenanceMode: false,
    maintenanceMessage: "",
    guestCheckout: true,
    phoneSignIn: true,
    minOrderAmount: 0,
    maxOrderAmount: 100000,
    orderAutoConfirm: false,
    showCategoryImages: true,
    voiceSearchEnabled: true,
    outOfStockBehavior: "mark",
    inventorySyncMode: "realtime",
    hideOutOfStock: false,
    allowBackorders: false,
    showStockCount: true,
    lowStockBadgeThreshold: 5,
  },
  loyalty: {
    enabled: false,
    posEnabled: true,
    onlineEnabled: true,
    earnRupeesPerPoint: 100,
    minOrderToEarnRupees: 100,
    welcomeBonusPoints: 25,
    firstOrderBonusPoints: 50,
    excludeDiscountedItems: false,
    redeemPaisePerPoint: 100,
    minRedeemPoints: 50,
    maxRedeemPercent: 50,
    maxRedeemRupeesCap: 500,
    expiryMonths: 12,
    tiers: [
      { id: "bronze", name: "Bronze Member", minLifetimePoints: 0, multiplier: 1.0, perkDescription: "Base 1x reward points accrual on all eligible POS & Online bills" },
      { id: "silver", name: "Silver Tier", minLifetimePoints: 250, multiplier: 1.25, perkDescription: "1.25x accelerated point earning + priority festival coupon access" },
      { id: "gold", name: "Gold Tier", minLifetimePoints: 750, multiplier: 1.5, perkDescription: "1.5x point earning + priority doorstep slot reservation" },
      { id: "platinum", name: "Platinum VIP", minLifetimePoints: 2000, multiplier: 2.0, perkDescription: "2x double reward points + dedicated VIP support & free express delivery" },
    ],
  },
  contact: {
    supportEmail: "",
    supportPhone: "",
    whatsappNumber: "",
    enableFloatingWhatsapp: false,
    whatsappPrefillText: "Hello, I would like to inquire about an order.",
    storeAddress: "",
    city: "",
    state: "",
    postalCode: "",
    country: "India",
    googleMapsEmbedUrl: "",
    googleMapsApiKey: "",
    storeLatitude: 12.9716,
    storeLongitude: 77.5946,
    openingHoursText: "08:00 AM – 10:00 PM",
    supportHoursText: "08:00 AM – 10:00 PM",
  },
  branding: {
    logoUrl: "",
    darkLogoUrl: "",
    faviconUrl: "",
    appleTouchIconUrl: "",
    brandTagline: "Stock up on daily essentials",
    borderRadiusStyle: "rounded",
    cardShadowStyle: "subtle",
    buttonStyle: "solid",
    badgeColor: "#15803d",
    headerBackground: "#ffffff",
  },
  hero: {
    enabled: false,
    layout: "split",
    eyebrowBadge: "LIVE STORE INVENTORY",
    headline: "Stock up on daily essentials",
    subheadline: "Get farm-fresh goodness & daily household essentials delivered straight from our store.",
    primaryCtaLabel: "Shop Now",
    primaryCtaHref: "#catalog-grid",
    secondaryCtaLabel: "Browse Categories",
    secondaryCtaHref: "#categories",
    bannerImageUrl: "",
    overlayOpacity: 20,
    showTrustPills: true,
    trustPill1: "100% Quality Checked",
    trustPill2: "Transparent Store Pricing",
    trustPill3: "Express Doorstep Delivery",
    promoHighlightText: "",
  },
  themeConfig: {
    activeTheme: "Modern Supermarket & Retail Theme",
    productGridColumnsDesktop: 6,
    productGridColumnsMobile: 2,
    productCardVariant: "modern-supermarket",
    showMrpStrike: true,
    showDiscountPercentageBadge: true,
    showUnitWeightSelector: true,
    showQuickViewModal: true,
    showAddToWishlist: true,
    showBrandOnCard: true,
    showSkuOnCard: false,
    stickyHeader: true,
    stickyCartBarMobile: true,
    enableDeliverySlotPicker: true,
    enableStorePickupToggle: false,
    showBanners: false,
    showCollections: false,
    showFixedBanner: true,
    showCategoryImages: true,
    headerLeftMode: "address",
    bannerLayout: "carousel",
    bannerStaticLayout: "bento",
    bannerScrollCount: 1,
    bannerAutoPlaySeconds: 5,
    bannerHeight: "medium",
    bannerAutoPlay: true,
    bannerShowArrows: true,
    bannerShowDots: true,
  },
  appearance: { ...DEFAULT_APPEARANCE },
  enableDeliveryAvailability: true,
  serviceableLocations: [],
  deliverySlots: [
    { id: "slot-express", label: "Express (30–45 mins)", sublabel: "Immediate dispatch", enabled: true },
    { id: "slot-morning", label: "Morning (9 AM – 12 PM)", sublabel: "Morning batch", enabled: true },
    { id: "slot-afternoon", label: "Afternoon (12 PM – 4 PM)", sublabel: "Midday batch", enabled: true },
    { id: "slot-evening", label: "Evening (5 PM – 9 PM)", sublabel: "Evening batch", enabled: true },
  ],
  seo: {
    metaTitle: "",
    metaDescription: "",
    metaKeywords: "",
    ogImageUrl: "",
    canonicalUrl: "/store",
    robotsIndex: true,
    googleAnalyticsId: "",
    metaPixelId: "",
    googleTagManagerId: "",
    structuredDataJsonLd: true,
    autoGenerateSitemap: true,
  },
  topbarFooter: {
    showTopbar: true,
    topbarText: "",
    topbarLinkLabel: "",
    topbarLinkHref: "#catalog-grid",
    topbarBgColor: "#0f172a",
    topbarTextColor: "#ffffff",
    showLanguageSwitcher: true,
    showStoreLocatorLink: true,
    showOrderTrackingLink: true,
    showFooter: true,
    footerLayout: "columns",
    footerBgColor: "#ffffff",
    footerTextColor: "#475569",
    footerAboutText: "",
    showStoreTimingsInFooter: true,
    showNewsletterInFooter: true,
    newsletterHeadline: "Subscribe for Exclusive Store Offers",
    supportSectionTitle: "Customer Support",
    showPhoneInFooter: true,
    showEmailInFooter: true,
    showAddressInFooter: true,
    showInquiryInFooter: true,
    policiesSectionTitle: "Policies & Legal",
    refundPolicyText: "Orders cannot be cancelled once packed for delivery. In case of unexpected delays, a refund will be provided, if applicable.",
    privacyPolicyText: "Customer mobile and address data is used strictly for billing and order fulfillment.",
    termsText: "All prices are inclusive of applicable GST unless specified otherwise.",
    showPaymentIconsInFooter: true,
    paymentBadgesText: "UPI, Visa / MasterCard, Razorpay, COD",
    footerCopyrightText: "",
    showPoweredBy: true,
    poweredByText: "Powered by Selfx Retail Enterprise Engine",
    showDownloadAppBadges: false,
    playStoreUrl: "",
    appStoreUrl: "",
  },
  social: {
    instagram: "",
    facebook: "",
    twitterX: "",
    youtube: "",
    linkedin: "",
    pinterest: "",
    telegram: "",
    whatsappChannel: "",
    enableSocialShareOnProducts: true,
  },
  blocks: [
    { id: "blk-1", title: "Hero Promotional Banner", subtitle: "Primary campaign banner at top of storefront", type: "hero", enabled: false, itemLimit: 1 },
    { id: "blk-2", title: "Promotional Category Tiles", subtitle: "Quick category cards below hero banner", type: "promo_banners", enabled: false, itemLimit: 3 },
    { id: "blk-3", title: "Shop by Category Rail", subtitle: "Visual aisle navigation with live store categories", type: "categories", enabled: true, itemLimit: 12 },
    { id: "blk-4", title: "Store Product Catalog Grid", subtitle: "Sidebar category browser + live store items grid", type: "featured_grid", enabled: true, itemLimit: 60 },
  ],
  collections: [],
  banners: [],
  subscribers: [],
  messages: [],
  inviteCodes: [],
  shipping: {
    standardDeliveryFee: 35,
    freeDeliveryAbove: 499,
    packagingFee: 10,
    enablePackagingFee: true,
    minOrderAmount: 0,
  },
  shippingMethods: [],
  taxSettings: {
    defaultCgstPct: 2.5,
    defaultSgstPct: 2.5,
    defaultIgstPct: 5,
    inclusiveInMrp: true,
  },
  taxRates: [],
  payments: {
    cod: {
      enabled: true,
      displayName: "Cash on Delivery (Pay on Delivery)",
      description: "Pay cash or scan rider UPI QR code upon doorstep delivery",
    },
    upiQr: {
      enabled: false,
      displayName: "Instant UPI QR Payment",
      vpa: "",
      merchantName: "",
      instructions: "Scan the UPI QR code using Google Pay, PhonePe, Paytm, or BHIM UPI app",
    },
    razorpay: {
      enabled: false,
      mode: "test",
      keyId: "",
      keySecret: "",
    },
    phonepe: {
      enabled: false,
      mode: "test",
      merchantId: "",
      saltKey: "",
      saltIndex: "1",
    },
    paytm: {
      enabled: false,
      mode: "test",
      merchantId: "",
      merchantKey: "",
    },
    stripe: {
      enabled: false,
      mode: "test",
      publishableKey: "",
      secretKey: "",
    },
  },
  notifications: DEFAULT_STOREFRONT_NOTIFICATIONS,
  returns: DEFAULT_RETURNS_POLICY,
  popularItems: {
    showInStorefront: true,
    showInPos: true,
    showInKiosk: true,
    title: "Popular right now",
    subtitle: "Most ordered here this month",
  },
};

const STORAGE_KEY = "selfx_online_store_config_v2";

interface OnlineOrderRow {
  id: string;
  number?: string;
  order_number?: string;
  customer_name?: string;
  customer_phone?: string | null;
  fulfillment?: string;
  fulfillment_mode?: string;
  payment_method?: string;
  payment_status?: string;
  status: string;
  token_number?: number | null;
  token_display?: string | null;
  display_token?: string | null;
  delivery_status?: string;
  delivery_staff_id?: string | null;
  delivery_staff_name?: string | null;
  delivery_staff_phone?: string | null;
  delivery_slot?: string | null;
  customer_auth_mode?: "signed_in" | "guest" | null;
  subtotal_paise?: number;
  tax_paise?: number;
  discount_paise?: number;
  delivery_fee_paise?: number;
  total_paise: number;
  address?: string | null;
  delivery_address?: string | null;
  city?: string | null;
  pincode?: string | null;
  landmark?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  live_location_url?: string | null;
  order_notes?: string | null;
  pickup_qr?: string | null;
  store_name?: string;
  items_count?: number;
  lines_summary?: string;
  items?: {
    name: string;
    qty: number;
    unit_price_paise: number;
    total_paise?: number;
  }[];
  lines?: {
    name: string;
    qty: number;
    unit_price_paise: number;
    total_paise: number;
  }[];
  created_at?: string;
}

interface CustomerRow {
  id: string;
  name: string;
  phone?: string;
  phone_e164?: string;
  email?: string | null;
  gstin?: string | null;
  loyalty_points?: number;
  khata_balance_paise?: number;
  orders_count?: number;
  total_spend_paise?: number;
  total_spent_paise?: number;
  channels?: string[];
  last_order_at?: string;
}

const STOCK_STORE_HEADLINES = new Set([
  "",
  "Stock up on daily essentials",
  "Upgrade Your Tech Lifestyle",
  "Little Ones' Big Smiles!",
  "Little Ones' Big Smiles",
  "Farm-fresh groceries delivered to your door",
]);

const THEME_PRESETS: Record<string, { primary: string; secondary: string; eyebrow: string; headline: string; sub: string; primaryCta: string; secondaryCta: string }> = {
  "Modern Supermarket & Retail Theme": {
    primary: "#f26b21",
    secondary: "#15803d",
    eyebrow: "Fresh arrivals",
    headline: "Stock up on daily essentials",
    sub: "Discover quality products, everyday favorites, and fast doorstep delivery from our store.",
    primaryCta: "Shop now",
    secondaryCta: "Explore deals",
  },
  "ElectroPulse — Electronics, Gadgets & Appliances": {
    primary: "#2563eb",
    secondary: "#0f172a",
    eyebrow: "New season",
    headline: "Upgrade Your Tech Lifestyle",
    sub: "Discover the latest gadgets, audio, and accessories designed for performance and everyday use.",
    primaryCta: "Shop now",
    secondaryCta: "Explore deals",
  },
  "WonderKids — Kids, Toys & Boutique": {
    primary: "#6d5acd",
    secondary: "#e11d48",
    eyebrow: "Made for little ones",
    headline: "Little Ones' Big Smiles",
    sub: "Soft, safe products for every stage of your child's journey.",
    primaryCta: "Shop now",
    secondaryCta: "Explore deals",
  },
  "VerdantMart — Organic & Daily Supermarket": {
    primary: "#15803d",
    secondary: "#f97316",
    eyebrow: "Delivered today",
    headline: "Farm-fresh groceries delivered to your door",
    sub: "Fruits, vegetables, dairy, and daily essentials packed at our counter and brought to your door.",
    primaryCta: "Shop now",
    secondaryCta: "Weekly deals",
  },
};

function withThemeChoice(prev: OnlineStoreConfig, themeId: string): OnlineStoreConfig {
  const preset = THEME_PRESETS[themeId];
  const headline = prev.hero.headline?.trim() || "";
  const stock = STOCK_STORE_HEADLINES.has(headline);
  return {
    ...prev,
    basics: {
      ...prev.basics,
      storeTheme: themeId,
      primaryColor: preset?.primary || "#f26b21",
      secondaryColor: preset?.secondary || "#15803d",
    },
    themeConfig: { ...prev.themeConfig, activeTheme: themeId },
    hero: preset
      ? {
          ...prev.hero,
          enabled: true,
          dismissed: false,
          ...(stock
            ? {
                eyebrowBadge: preset.eyebrow,
                headline: preset.headline,
                subheadline: preset.sub,
                primaryCtaLabel: preset.primaryCta,
                secondaryCtaLabel: preset.secondaryCta,
              }
            : {}),
        }
      : { ...prev.hero, dismissed: prev.hero.dismissed },
  };
}

function resolveBannerDisplayConfig(tc?: OnlineStoreConfig["themeConfig"]): BannerDisplayConfig {
  const rawLayout = tc?.bannerLayout;
  const bannerLayout: BannerDisplayMode =
    rawLayout === "static" || rawLayout === "bento_grid" || rawLayout === "split_cards"
      ? "static"
      : "carousel";
  const bannerStaticLayout: BannerStaticLayout =
    tc?.bannerStaticLayout === "single" || tc?.bannerStaticLayout === "grid_2" || tc?.bannerStaticLayout === "bento"
      ? tc.bannerStaticLayout
      : rawLayout === "split_cards"
        ? "grid_2"
        : "bento";
  const bannerHeight: BannerHeightOption =
    tc?.bannerHeight === "compact" || tc?.bannerHeight === "tall" || tc?.bannerHeight === "medium"
      ? tc.bannerHeight
      : "medium";
  return {
    showBanners: Boolean(tc?.showBanners),
    bannerLayout,
    bannerStaticLayout,
    bannerScrollCount: Math.max(1, Math.min(3, Number(tc?.bannerScrollCount) || 1)),
    bannerAutoPlaySeconds: Math.max(2, Math.min(15, Number(tc?.bannerAutoPlaySeconds) || 5)),
    bannerHeight,
    bannerAutoPlay: tc?.bannerAutoPlay !== false,
    bannerShowArrows: tc?.bannerShowArrows !== false,
    bannerShowDots: tc?.bannerShowDots !== false,
  };
}

function SearchBarPlaceholderPreview({
  termsRaw,
  transition,
}: {
  termsRaw: string;
  transition: "fade" | "slide" | "typewriter";
}) {
  const words = useMemo(() => {
    const parsed = termsRaw
      .split(",")
      .map((w) => w.trim())
      .filter(Boolean);
    return parsed.length > 0 ? parsed : ["Milk", "Atta", "Rice", "Snacks", "Beverages"];
  }, [termsRaw]);

  const [wordIndex, setWordIndex] = useState(0);
  const [typedChars, setTypedChars] = useState(0);
  const [phase, setPhase] = useState<"in" | "out">("in");

  const currentWord = words[wordIndex % words.length] ?? "Milk";

  useEffect(() => {
    setWordIndex(0);
    setTypedChars(0);
    setPhase("in");
  }, [termsRaw, transition]);

  useEffect(() => {
    if (transition === "typewriter") {
      if (typedChars < currentWord.length) {
        const t = window.setTimeout(() => setTypedChars((c) => c + 1), 85);
        return () => window.clearTimeout(t);
      }
      const hold = window.setTimeout(() => {
        setTypedChars(0);
        setWordIndex((i) => (i + 1) % words.length);
      }, 1500);
      return () => window.clearTimeout(hold);
    }

    setPhase("in");
    const outTimer = window.setTimeout(() => setPhase("out"), 1900);
    const nextTimer = window.setTimeout(() => {
      setWordIndex((i) => (i + 1) % words.length);
      setPhase("in");
    }, 2250);
    return () => {
      window.clearTimeout(outTimer);
      window.clearTimeout(nextTimer);
    };
  }, [currentWord, transition, typedChars, words.length, wordIndex]);

  const displayWord = transition === "typewriter" ? currentWord.slice(0, typedChars) : currentWord;

  return (
    <div className="rounded-xl border border-line bg-surface-muted/40 p-3.5 space-y-2">
      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted">
        <span>Live Search Bar Preview</span>
        <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold capitalize text-accent">
          {transition}
        </span>
      </div>
      <div className="flex h-11 items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 shadow-2xs overflow-hidden">
        <Search className="size-4 shrink-0 text-muted" />
        <div className="flex items-center gap-1 text-[13.5px] text-muted min-w-0 overflow-hidden">
          <span className="shrink-0">Search for</span>
          <span
            className={`inline-flex items-center font-semibold text-ink transition-all duration-300 ${
              transition === "fade"
                ? phase === "out"
                  ? "opacity-0"
                  : "opacity-100"
                : transition === "slide"
                  ? phase === "out"
                    ? "-translate-y-2 opacity-0"
                    : "translate-y-0 opacity-100"
                  : "opacity-100"
            }`}
          >
            &ldquo;{displayWord}
            {transition === "typewriter" ? (
              <span className="ml-0.5 inline-block h-3.5 w-0.5 animate-pulse bg-accent" />
            ) : null}
            &rdquo;
          </span>
        </div>
      </div>
    </div>
  );
}

export function OnlineStoreWorkspace({ initialSection = "settings" }: { initialSection?: OnlineStoreSectionId }) {
  const [activeSection, setActiveSection] = useState<OnlineStoreSectionId>(initialSection);
  const [settingsTab, setSettingsTab] = useState<SettingsSubTab>("basics");
  const [config, setConfig] = useState<OnlineStoreConfig>(DEFAULT_ONLINE_STORE_CONFIG);
  const configRef = useRef<OnlineStoreConfig>(config);
  configRef.current = config;

  const [storeId, setStoreId] = useState<string>("");
  const [storeSlug, setStoreSlug] = useState("");
  const [saving, setSaving] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [navSearch, setNavSearch] = useState("");
  const [copiedPublicLink, setCopiedPublicLink] = useState<string | null>(null);
  const [popularCatalogItems, setPopularCatalogItems] = useState<
    {
      id: string;
      name: string;
      sku: string;
      category?: string | null;
      sub_category?: string | null;
      image?: string | null;
      is_popular?: boolean;
      online_visible?: boolean;
      selling_price_paise?: number | null;
      mrp_paise?: number | null;
    }[]
  >([]);
  const [catalogCategories, setCatalogCategories] = useState<{ id: string; name: string; parent_id?: string | null }[]>([]);
  const [catalogSubcategories, setCatalogSubcategories] = useState<{ id: string; name: string; parent_id?: string | null }[]>([]);
  const [popularSearch, setPopularSearch] = useState("");
  const [togglingPopularId, setTogglingPopularId] = useState<string | null>(null);

  // Collections & Homepage Builder states
  const [collectionsSubTab, setCollectionsSubTab] = useState<"collections" | "layout">("collections");
  const [collectionSearch, setCollectionSearch] = useState("");
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [colFormName, setColFormName] = useState("");
  const [colFormDesc, setColFormDesc] = useState("");
  const [colFormEnabled, setColFormEnabled] = useState(true);
  const [pickerCollectionId, setPickerCollectionId] = useState<string | null>(null);
  const [pickerSelectedIds, setPickerSelectedIds] = useState<string[]>([]);
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerCategoryFilter, setPickerCategoryFilter] = useState("all");
  const [editingCollectionId, setEditingCollectionId] = useState<string | null>(null);
  const [draggedBlockIdx, setDraggedBlockIdx] = useState<number | null>(null);
  const [draggedShelfIdx, setDraggedShelfIdx] = useState<number | null>(null);

  // Live API data for orders & customers
  const [orders, setOrders] = useState<OnlineOrderRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [orderFilter, setOrderFilter] = useState("all");
  const [orderFulfillmentFilter, setOrderFulfillmentFilter] = useState<"all" | "delivery" | "pickup">("all");
  const [orderSlotFilter, setOrderSlotFilter] = useState<string>("all");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderLayout, setOrderLayout] = useState<"cards" | "list">("cards");
  const [selectedOrderReceipt, setSelectedOrderReceipt] = useState<ReceiptData | null>(null);

  // Serviceable location & Delivery Slot add inputs
  const [newLocArea, setNewLocArea] = useState("");
  const [newLocPin, setNewLocPin] = useState("");
  const [newLocFee, setNewLocFee] = useState("35");
  const [newLocMinOrder, setNewLocMinOrder] = useState("0");
  const [newLocEta, setNewLocEta] = useState("30–45 mins");
  const [newSlotLabel, setNewSlotLabel] = useState("");
  const [newSlotSublabel, setNewSlotSublabel] = useState("");

  // Modal states for adding items
  const [newBannerTitle, setNewBannerTitle] = useState("");
  const [newBannerSubtitle, setNewBannerSubtitle] = useState("");
  const [newBannerBadge, setNewBannerBadge] = useState("SPECIAL OFFER");
  const [newBannerPlacement, setNewBannerPlacement] = useState<"home_top" | "home_mid" | "category_header" | "popup">("home_mid");
  const [newBannerColor, setNewBannerColor] = useState("#1d4ed8");
  const [newCode, setNewCode] = useState("");
  const [newCodeType, setNewCodeType] = useState<"percentage" | "fixed" | "free_shipping">("percentage");
  const [newCodeValue, setNewCodeValue] = useState("10");
  const [newCodeMinOrder, setNewCodeMinOrder] = useState("299");
  const [newSubEmail, setNewSubEmail] = useState("");
  const [newSubPhone, setNewSubPhone] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [newShippingName, setNewShippingName] = useState("");
  const [newShippingZone, setNewShippingZone] = useState("");
  const [newShippingFee, setNewShippingFee] = useState("35");
  const [newShippingFreeAbove, setNewShippingFreeAbove] = useState("499");
  const [newShippingEta, setNewShippingEta] = useState("45–60 mins");
  const [newTaxName, setNewTaxName] = useState("");
  const [newTaxHsn, setNewTaxHsn] = useState("");
  const [newTaxCgst, setNewTaxCgst] = useState("2.5");
  const [newTaxSgst, setNewTaxSgst] = useState("2.5");
  const [newTaxInclusive, setNewTaxInclusive] = useState(true);
  const [newReturnReason, setNewReturnReason] = useState("");
  const editedDuringLoad = useRef(false);

  useEffect(() => {
    setActiveSection(initialSection);
    if (typeof window !== "undefined") {
      const tabParam = new URLSearchParams(window.location.search).get("tab") as SettingsSubTab | null;
      const allowedTabs = new Set<SettingsSubTab>([
        "basics",
        "contact",
        "branding",
        "theme",
        "seo",
        "topbar-footer",
        "social",
        "notifications",
        "delivery",
        "returns",
      ]);
      if (tabParam && allowedTabs.has(tabParam)) {
        setSettingsTab(tabParam);
      }
    }
  }, [initialSection]);

  useEffect(() => {
    void (async () => {
      try {
        const [meRes, ordersRes, custRes, couponsRes, catsRes] = await Promise.all([
          fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/orders", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/customers", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/coupons", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/catalog/own/categories", { credentials: "include", headers: { Accept: "application/json" } }),
        ]);

        let currentStoreId = "";
        let resolvedSlug = "";
        let resolvedName = "";
        let resolvedEmail = "";

        if (meRes.ok) {
          const meBody = (await meRes.json()) as {
            data?: {
              email?: string;
              tenant?: { name?: string; slug?: string };
              store?: { id?: string; name?: string; slug?: string };
            };
          };
          currentStoreId = meBody.data?.store?.id ?? "";
          resolvedSlug = meBody.data?.store?.slug ?? meBody.data?.tenant?.slug ?? "";
          resolvedName = meBody.data?.store?.name ?? meBody.data?.tenant?.name ?? "";
          resolvedEmail = meBody.data?.email ?? "";
          if (currentStoreId) setStoreId(currentStoreId);
          if (resolvedSlug) setStoreSlug(resolvedSlug);
        }

        let remoteSettings: Partial<OnlineStoreConfig> | null = null;
        let remotePopularSettings: {
          show_in_storefront?: boolean;
          show_in_pos?: boolean;
          show_in_kiosk?: boolean;
          title?: string;
          subtitle?: string;
        } | null = null;
        let loadedItems: {
          id: string;
          name: string;
          sku: string;
          category?: string | null;
          sub_category?: string | null;
          image?: string | null;
          is_popular?: boolean;
          online_visible?: boolean;
          selling_price_paise?: number | null;
          mrp_paise?: number | null;
        }[] = [];

        if (currentStoreId) {
          const [settingsRes, itemsRes] = await Promise.all([
            fetch(`/api/v1/stores/${currentStoreId}/receipt`, {
              credentials: "include",
              headers: { Accept: "application/json" },
            }),
            fetch(`/api/v1/stores/${currentStoreId}/items`, {
              credentials: "include",
              headers: { Accept: "application/json" },
            }),
          ]);
          if (settingsRes.ok) {
            const sBody = (await settingsRes.json()) as {
              data?: {
                online_store_settings?: Partial<OnlineStoreConfig>;
                popular_items_settings?: {
                  show_in_storefront?: boolean;
                  show_in_pos?: boolean;
                  show_in_kiosk?: boolean;
                  title?: string;
                  subtitle?: string;
                };
              };
            };
            if (sBody.data?.online_store_settings && typeof sBody.data.online_store_settings === "object") {
              remoteSettings = sBody.data.online_store_settings;
            }
            if (sBody.data?.popular_items_settings) {
              remotePopularSettings = sBody.data.popular_items_settings;
            }
          }
          if (itemsRes.ok) {
            const iBody = (await itemsRes.json()) as { data?: typeof loadedItems };
            loadedItems = iBody.data ?? [];
            setPopularCatalogItems(loadedItems);
          }
        }

        const apiCoupons = couponsRes.ok
          ? (((await couponsRes.json()) as { data?: { id: string; code: string; kind?: string; value?: number; discount_paise?: number; min_order_paise?: number }[] }).data ?? [])
          : [];
        void apiCoupons;

        const apiCats = catsRes.ok
          ? (((await catsRes.json()) as {
              data?: { id: string; name: string; slug?: string; parent_id?: string | null; description?: string | null; online_visible?: boolean }[];
            }).data ?? [])
          : [];

        const topLevelCats = apiCats.filter((c) => !c.parent_id);
        const childCats = apiCats.filter((c) => Boolean(c.parent_id));
        const mergedSubcatsMap = new Map<string, { id: string; name: string; parent_id?: string | null }>();
        childCats.forEach((sc) => {
          if (sc.name) mergedSubcatsMap.set(sc.name.toLowerCase(), { id: sc.id, name: sc.name, parent_id: sc.parent_id });
        });
        setCatalogCategories(topLevelCats.length > 0 ? topLevelCats : apiCats);
        setCatalogSubcategories(Array.from(mergedSubcatsMap.values()));

        setConfig((prev) => {
          if (editedDuringLoad.current) return prev;
          const remoteBasics = remoteSettings?.basics;
          const resolvedTopLeft: "logo_only" | "logo_and_name" | "name_only" =
            remoteBasics?.topLeftDisplay === "logo_and_name" ||
            remoteBasics?.topLeftDisplay === "name_only" ||
            remoteBasics?.topLeftDisplay === "logo_only"
              ? remoteBasics.topLeftDisplay
              : remoteBasics?.showStoreNameInHeader === true
                ? "logo_and_name"
                : "logo_only";

          const resolvedMinOrder =
            remoteSettings?.shipping?.minOrderAmount ??
            remoteBasics?.minOrderAmount ??
            prev.shipping.minOrderAmount ??
            0;

          const resolvedBannerDisplay = resolveBannerDisplayConfig(remoteSettings?.themeConfig);

          const normalizedCollections =
            Array.isArray(remoteSettings?.collections) && remoteSettings.collections.length > 0
              ? remoteSettings.collections.map((c) => {
                  const ids = Array.isArray(c.productIds) ? c.productIds : [];
                  return {
                    ...c,
                    productIds: ids,
                    productCount: ids.length > 0 ? ids.length : Number(c.productCount || 0),
                  };
                })
              : (topLevelCats.length > 0 ? topLevelCats : apiCats).map((cat, idx) => {
                  const matchedIds = loadedItems
                    .filter((item) => (item.category || "").toLowerCase() === cat.name.toLowerCase())
                    .map((item) => item.id);
                  return {
                    id: cat.id,
                    name: cat.name,
                    slug: cat.slug || cat.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
                    description: cat.description || "Store category collection",
                    productIds: matchedIds,
                    productCount: matchedIds.length,
                    featured: true,
                    enabled: cat.online_visible !== false,
                    sortOrder: idx + 1,
                  };
                });

          const next: OnlineStoreConfig = {
            ...prev,
            ...(remoteSettings ?? {}),
            loyalty: {
              ...prev.loyalty,
              ...(remoteSettings?.loyalty ?? {}),
            },
            basics: {
              ...prev.basics,
              ...(remoteBasics ?? {}),
              storeName: remoteBasics?.storeName || resolvedName || prev.basics.storeName,
              storeUrlPath: remoteBasics?.storeUrlPath || resolvedSlug || prev.basics.storeUrlPath,
              topLeftDisplay: resolvedTopLeft,
              showStoreNameInHeader: resolvedTopLeft !== "logo_only",
              orderAutoConfirm: remoteBasics?.orderAutoConfirm === true,
              minOrderAmount: resolvedMinOrder,
            },
            contact: {
              ...prev.contact,
              ...(remoteSettings?.contact ?? {}),
              supportEmail: remoteSettings?.contact?.supportEmail || resolvedEmail || prev.contact.supportEmail,
            },
            branding: { ...prev.branding, ...(remoteSettings?.branding ?? {}) },
            hero: { ...prev.hero, ...(remoteSettings?.hero ?? {}) },
            themeConfig: {
              ...prev.themeConfig,
              ...(remoteSettings?.themeConfig ?? {}),
              showBanners: resolvedBannerDisplay.showBanners,
              bannerLayout: resolvedBannerDisplay.bannerLayout,
              bannerStaticLayout: resolvedBannerDisplay.bannerStaticLayout,
              bannerScrollCount: resolvedBannerDisplay.bannerScrollCount,
              bannerAutoPlaySeconds: resolvedBannerDisplay.bannerAutoPlaySeconds,
              bannerHeight: resolvedBannerDisplay.bannerHeight,
              bannerAutoPlay: resolvedBannerDisplay.bannerAutoPlay,
              bannerShowArrows: resolvedBannerDisplay.bannerShowArrows,
              bannerShowDots: resolvedBannerDisplay.bannerShowDots,
              showCollections: remoteSettings?.themeConfig?.showCollections ?? false,
              showFixedBanner: remoteSettings?.themeConfig?.showFixedBanner !== false,
              showCategoryImages: remoteSettings?.themeConfig?.showCategoryImages !== false,
              headerLeftMode:
                remoteSettings?.themeConfig?.headerLeftMode === "logo" ? "logo" : "address",
            },
            appearance: {
              ...DEFAULT_APPEARANCE,
              ...(prev.appearance ?? {}),
              ...(remoteSettings?.appearance ?? {}),
            },
            seo: {
              ...prev.seo,
              ...(remoteSettings?.seo ?? {}),
              metaTitle: remoteSettings?.seo?.metaTitle || (resolvedName ? `${resolvedName} — Online Store` : ""),
            },
            topbarFooter: {
              ...prev.topbarFooter,
              ...(remoteSettings?.topbarFooter ?? {}),
              showFooter: remoteSettings?.topbarFooter?.showFooter !== false,
              footerCopyrightText:
                remoteSettings?.topbarFooter?.footerCopyrightText ||
                (resolvedName ? `© ${new Date().getFullYear()} ${resolvedName}. All rights reserved.` : ""),
            },
            social: { ...prev.social, ...(remoteSettings?.social ?? {}) },
            banners: Array.isArray(remoteSettings?.banners) ? remoteSettings.banners : prev.banners,
            subscribers: Array.isArray(remoteSettings?.subscribers) ? remoteSettings.subscribers : prev.subscribers,
            collections: normalizedCollections,
            // Retired fields (inviteCodes, serviceableLocations, deliverySlots, shippingMethods, payments) are intentionally excluded
            inviteCodes: [],
            enableDeliveryAvailability: false,
            serviceableLocations: [],
            deliverySlots: [],
            shipping: {
              ...prev.shipping,
              ...(remoteSettings?.shipping ?? {}),
              minOrderAmount: resolvedMinOrder,
            },
            shippingMethods: [],
            taxSettings: { ...prev.taxSettings, ...(remoteSettings?.taxSettings ?? {}) },
            taxRates:
              remoteSettings?.taxRates && remoteSettings.taxRates.length > 0
                ? remoteSettings.taxRates
                : prev.taxRates,
            payments: prev.payments,
            notifications: mergeNotificationsConfig(remoteSettings?.notifications),
            returns: (() => {
              const r = remoteSettings?.returns;
              const rawWindow = Number(r?.returnWindowDays ?? DEFAULT_RETURNS_POLICY.returnWindowDays);
              const clampedWindow = Number.isFinite(rawWindow)
                ? Math.min(90, Math.max(1, Math.round(rawWindow)))
                : DEFAULT_RETURNS_POLICY.returnWindowDays;
              return {
                enabled: r?.enabled === true,
                returnWindowDays: clampedWindow,
                allowedRequestTypes:
                  Array.isArray(r?.allowedRequestTypes) && r.allowedRequestTypes.length > 0
                    ? r.allowedRequestTypes
                    : DEFAULT_RETURNS_POLICY.allowedRequestTypes,
                allowedRefundMethods:
                  Array.isArray(r?.allowedRefundMethods) && r.allowedRefundMethods.length > 0
                    ? r.allowedRefundMethods
                    : DEFAULT_RETURNS_POLICY.allowedRefundMethods,
                eligibleOrderStatuses:
                  Array.isArray(r?.eligibleOrderStatuses) && r.eligibleOrderStatuses.length > 0
                    ? r.eligibleOrderStatuses
                    : DEFAULT_RETURNS_POLICY.eligibleOrderStatuses,
                requirePhotoEvidence: r?.requirePhotoEvidence === true,
                requireCustomerNote: r?.requireCustomerNote !== false,
                autoRestockOnApprove: r?.autoRestockOnApprove !== false,
                reasons:
                  Array.isArray(r?.reasons) && r.reasons.length > 0
                    ? r.reasons.map((item) => String(item).trim()).filter(Boolean)
                    : [...DEFAULT_RETURN_REASONS],
                policyNotice:
                  typeof r?.policyNotice === "string"
                    ? r.policyNotice
                    : DEFAULT_RETURNS_POLICY.policyNotice,
                nonReturnableNote:
                  typeof r?.nonReturnableNote === "string"
                    ? r.nonReturnableNote
                    : DEFAULT_RETURNS_POLICY.nonReturnableNote,
              };
            })(),
            popularItems: {
              showInStorefront:
                remoteSettings?.popularItems?.showInStorefront ??
                remotePopularSettings?.show_in_storefront ??
                prev.popularItems?.showInStorefront ??
                true,
              showInPos:
                remoteSettings?.popularItems?.showInPos ??
                remotePopularSettings?.show_in_pos ??
                prev.popularItems?.showInPos ??
                true,
              showInKiosk:
                remoteSettings?.popularItems?.showInKiosk ??
                remotePopularSettings?.show_in_kiosk ??
                prev.popularItems?.showInKiosk ??
                true,
              title:
                remoteSettings?.popularItems?.title ||
                remotePopularSettings?.title ||
                prev.popularItems?.title ||
                "Popular right now",
              subtitle:
                remoteSettings?.popularItems?.subtitle ||
                remotePopularSettings?.subtitle ||
                prev.popularItems?.subtitle ||
                "Most ordered here this month",
            },
          };
          return next;
        });

        if (ordersRes.ok) {
          const oBody = (await ordersRes.json()) as { data?: OnlineOrderRow[] };
          setOrders((oBody.data ?? []).filter((o) => o.fulfillment !== "counter"));
        }

        if (custRes.ok) {
          const cBody = (await custRes.json()) as { data?: CustomerRow[] };
          setCustomers(cBody.data ?? []);
        }
      } catch {
        // ignore network issues
      }
    })();
  }, []);

  const refreshOrders = useCallback(async (signal?: AbortSignal) => {
    const res = await fetch("/api/v1/orders", {
      credentials: "include",
      headers: { Accept: "application/json" },
      signal,
    });
    if (!res.ok) return;
    const body = (await res.json()) as { data?: OnlineOrderRow[] };
    setOrders((body.data ?? []).filter((order) => order.fulfillment !== "counter"));
  }, []);

  useSmartPoll(refreshOrders, 12_000, { immediate: false });

  useEffect(() => {
    const onNew = () => void refreshOrders();
    window.addEventListener("selfx-new-order", onNew);
    return () => {
      window.removeEventListener("selfx-new-order", onNew);
    };
  }, [refreshOrders]);

  const storefrontUrl = useMemo(() => {
    const slug = config.basics.storeUrlPath.trim() || storeSlug;
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : (process.env.NEXT_PUBLIC_BRAND_DOMAIN?.trim()
            ? `https://${process.env.NEXT_PUBLIC_BRAND_DOMAIN.trim()}`
            : "");
    return slug ? `${origin}/store/${encodeURIComponent(slug)}` : `${origin}/store`;
  }, [config.basics.storeUrlPath, storeSlug]);

  const consoleOrigin = typeof window !== "undefined" ? window.location.origin : "";
  const publicLinks = useMemo(
    () => [
      {
        id: "storefront",
        title: "Online storefront",
        description: "Guest shopping catalog for your store",
        url: storefrontUrl,
      },
      {
        id: "customer-display",
        title: "Customer display",
        description: config.basics.storeName ? `Branch: ${config.basics.storeName}` : "POS customer facing display",
        url: consoleOrigin ? `${consoleOrigin}/customer-display` : "/customer-display",
      },
    ],
    [storefrontUrl, consoleOrigin, config.basics.storeName],
  );

  function copyPublicUrl(id: string, url: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(url);
    }
    setCopiedPublicLink(id);
    window.setTimeout(() => setCopiedPublicLink((cur) => (cur === id ? null : cur)), 2000);
  }

  const saveAllSettingsRef = useRef<() => Promise<void> | void>(() => {});
  saveAllSettingsRef.current = saveAllSettings;

  useEffect(() => {
    if (activeSection !== "settings" || settingsTab === "delivery") return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveAllSettingsRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSection, settingsTab]);

  async function persistConfigImmediately(nextConfig: OnlineStoreConfig, customToast?: string) {
    editedDuringLoad.current = true;
    setConfig(nextConfig);
    configRef.current = nextConfig;
    setSaving(true);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextConfig));
      if (!storeId) {
        notify.warning("The store is still loading. Wait a moment, then click the button again.");
        return;
      }
      const token = await csrfToken();
      const response = await fetch(`/api/v1/stores/${storeId}/receipt`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({
          online_store_settings: (() => {
            const { inviteCodes: _ic, serviceableLocations: _sl, deliverySlots: _ds, shippingMethods: _sm, payments: _pm, ...cleanOnline } = nextConfig;
            const {
              currency: _currency,
              defaultLanguage: _defaultLanguage,
              displayCurrency: _displayCurrency,
              enabledLanguages: _enabledLanguages,
              ...cleanBasics
            } = cleanOnline.basics;
            const { showLanguageSwitcher: _showLanguageSwitcher, ...cleanTopbarFooter } = cleanOnline.topbarFooter;
            return {
              ...cleanOnline,
              basics: cleanBasics,
              topbarFooter: cleanTopbarFooter,
            };
          })(),
          popular_items_settings: {
            show_in_storefront: nextConfig.popularItems?.showInStorefront !== false,
            show_in_pos: nextConfig.popularItems?.showInPos !== false,
            show_in_kiosk: nextConfig.popularItems?.showInKiosk !== false,
            title: nextConfig.popularItems?.title || "Popular right now",
            subtitle: nextConfig.popularItems?.subtitle || "Most ordered here this month",
          },
        }),
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        notify.error(errBody?.error?.message ?? errBody?.message ?? "That change was not saved. Try again.");
        return;
      }
      notify.success(customToast || "Online Store configuration saved & synced to live storefront.");
    } catch (err) {
      notify.error(
        err instanceof Error
          ? err.message
          : "Could not save Online Store configuration. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function saveAllSettings() {
    await persistConfigImmediately(configRef.current);
  }

  async function updateOrderStatus(orderId: string, nextStatus: string) {
    try {
      const token = await csrfToken();
      const res = await fetch(`/api/v1/orders/${orderId}/transitions`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
        body: JSON.stringify({ to: nextStatus }),
      });
      if (res.ok) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: nextStatus } : o)));
      } else {
        const errBody = await res.json().catch(() => null);
        notify.error(errBody?.error?.message ?? errBody?.message ?? "Could not update order status.");
      }
    } catch {
      notify.error("Network error while updating order status. Please try again.");
    }
  }

  const topNavPills: { id: OnlineStoreSectionId; label: string; icon: typeof Store }[] = [
    { id: "settings", label: "Settings", icon: Settings },
    { id: "collections", label: "Collections & Homepage Layout", icon: Layers },
    { id: "banners", label: "Banners", icon: ImageIcon },
    { id: "subscribers", label: "Subscribers", icon: Users },
    { id: "shipping", label: "Shipping & Fees", icon: Truck },
    { id: "taxes", label: "Tax Rates", icon: Percent },
  ];

  const settingsMenu: { id: SettingsSubTab; label: string; icon: typeof Store; iconClass: string; activeBg: string }[] = [
    { id: "basics", label: "Store basics", icon: Store, iconClass: "text-violet-600 bg-violet-50", activeBg: "bg-violet-600 text-white" },
    { id: "contact", label: "Contact", icon: Phone, iconClass: "text-emerald-600 bg-emerald-50", activeBg: "bg-emerald-600 text-white" },
    { id: "branding", label: "Branding", icon: Palette, iconClass: "text-amber-600 bg-amber-50", activeBg: "bg-amber-600 text-white" },
    { id: "theme", label: "Store Theme", icon: LayoutGrid, iconClass: "text-purple-600 bg-purple-50", activeBg: "bg-purple-600 text-white" },
    { id: "notifications", label: "Notifications", icon: Bell, iconClass: "text-rose-600 bg-rose-50", activeBg: "bg-rose-500 text-white" },
    { id: "delivery", label: "Delivery & Drivers", icon: Truck, iconClass: "text-indigo-600 bg-indigo-50", activeBg: "bg-indigo-600 text-white" },
    { id: "returns", label: "Returns & Refunds", icon: RotateCcw, iconClass: "text-accent bg-accent-soft", activeBg: "bg-accent text-accent-ink" },
    { id: "seo", label: "SEO", icon: Search, iconClass: "text-sky-600 bg-sky-50", activeBg: "bg-sky-600 text-white" },
    { id: "topbar-footer", label: "Topbar & footer", icon: FileText, iconClass: "text-slate-600 bg-slate-100", activeBg: "bg-slate-700 text-white" },
    { id: "social", label: "Social links", icon: Share2, iconClass: "text-teal-600 bg-teal-50", activeBg: "bg-teal-600 text-white" },
  ];

  const sectionTitle = topNavPills.find((item) => item.id === activeSection)?.label ?? "Settings";
  const activeSettingsTabMeta =
    settingsMenu.find((item) => item.id === settingsTab) ?? settingsMenu[0];
  const ActiveSettingsTabIcon = activeSettingsTabMeta.icon;
  const filteredSettingsMenu = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return settingsMenu;
    return settingsMenu.filter((item) => item.label.toLowerCase().includes(q));
  }, [navSearch, settingsMenu]);

  return (
    <div className="space-y-6 pb-14">
      {/* Header Row matching Images 1–6 */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            {activeSection === "collections" ? (
              <Layers className="size-5" />
            ) : activeSection === "banners" ? (
              <ImageIcon className="size-5" />
            ) : activeSection === "subscribers" ? (
              <Mail className="size-5" />
            ) : activeSection === "shipping" ? (
              <Truck className="size-5" />
            ) : activeSection === "taxes" ? (
              <Percent className="size-5" />
            ) : (
              <Settings className="size-5" />
            )}
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">
              {activeSection === "settings" ? "Online store settings" : sectionTitle}
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13px] text-muted">
              {activeSection === "settings"
                ? "Configure storefront details, public links, branding, notifications, and customer experience."
                : "Manage your live online store workspace and customer experience."}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                <Store className="size-3 text-muted" />
                {config.basics.storeName || "Your Store"}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium shadow-2xs ${
                  config.basics.enabled
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300"
                    : "border-line bg-surface-muted text-muted"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    config.basics.enabled ? "bg-emerald-500" : "bg-slate-400"
                  }`}
                />
                {config.basics.enabled ? "Active (live)" : "Paused"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 shadow-2xs dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                <Check className="size-3" />
                {saving ? "Saving..." : "Up to date"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href={storefrontUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <ExternalLink className="size-3.5 text-muted" />
            Live preview
          </a>
        </div>
      </div>

      {/* SECTION 1: SETTINGS (Vertical Sub-Navigation + Form Canvas) */}
      {activeSection === "settings" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[248px_1fr] items-start">
          {/* Left Sub-Navigation matching Image 1 */}
          <aside className="rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs lg:sticky lg:top-16 space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                placeholder="Find a setting"
                className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-8 pr-3 text-[13px] text-slate-900 placeholder:text-slate-400 outline-none focus:border-accent focus:bg-white"
              />
            </div>

            <div>
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                SECTIONS
              </div>
              <nav className="mt-1 space-y-1">
                {filteredSettingsMenu.map((item) => {
                  const Icon = item.icon;
                  const isActive = settingsTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSettingsTab(item.id)}
                      className={`relative flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13.5px] transition cursor-pointer ${
                        isActive
                          ? "bg-accent-soft font-semibold text-accent"
                          : "font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      <span
                        className={`grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${
                          isActive ? "bg-accent text-accent-ink" : item.iconClass
                        }`}
                      >
                        <Icon className="size-3.5" />
                      </span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
                {filteredSettingsMenu.length === 0 ? (
                  <p className="px-2.5 py-3 text-xs text-slate-400">No matching section</p>
                ) : null}
              </nav>
            </div>

            <div className="border-t border-slate-100 pt-2.5">
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                RELATED SETTINGS
              </div>
              <div className="mt-1 space-y-0.5">
                <Link
                  href="/settings"
                  className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                >
                  <Settings className="size-3.5 text-slate-400" />
                  <span>General settings</span>
                </Link>
                <Link
                  href="/settings?tab=hours"
                  className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                >
                  <Clock className="size-3.5 text-slate-400" />
                  <span>Hours &amp; availability</span>
                </Link>
                <Link
                  href="/settings?tab=receipt"
                  className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                >
                  <Printer className="size-3.5 text-slate-400" />
                  <span>Receipt &amp; printing</span>
                </Link>
              </div>
            </div>
          </aside>

          {/* Right Form Canvas Stack */}
          <div className="min-w-0 space-y-5">
            {/* Public links Card (Image 1) — shown above Store basics without altering Store basics */}
            {settingsTab === "basics" ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs space-y-4">
                <div className="flex items-start gap-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600">
                    <Link2 className="size-4" />
                  </div>
                  <div>
                    <h2 className="text-[15.5px] font-semibold text-slate-900">Public links</h2>
                    <p className="mt-0.5 text-[13px] text-slate-500">
                      Copy or open live links for your online storefront, POS customer display, and kiosk.
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  {publicLinks.map((item) => {
                    const isCopied = copiedPublicLink === item.id;
                    return (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-slate-200 bg-slate-50/40 p-4 transition hover:border-slate-300"
                      >
                        <div className="text-[14px] font-semibold text-slate-900">{item.title}</div>
                        <div className="mt-0.5 text-[12.5px] text-slate-500">{item.description}</div>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <div className="min-w-[200px] flex-1 truncate rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono text-[12.5px] text-slate-700">
                            {item.url}
                          </div>
                          <button
                            type="button"
                            onClick={() => copyPublicUrl(item.id, item.url)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
                          >
                            {isCopied ? (
                              <>
                                <Check className="size-3.5 text-emerald-600" />
                                <span className="text-emerald-700">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3.5 text-slate-500" />
                                <span>Copy link</span>
                              </>
                            )}
                          </button>
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700 transition hover:bg-slate-50"
                          >
                            <ExternalLink className="size-3.5 text-slate-500" />
                            <span>Open</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-1">
                  <Link
                    href="/qr-builder"
                    className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-700 transition hover:bg-slate-50"
                  >
                    <QrCode className="size-4 text-slate-500" />
                    <span>QR code builder</span>
                  </Link>
                </div>
              </div>
            ) : null}

            {/* Active Tab Form Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
            {settingsTab === "basics" ? (
              <div className="space-y-6">
                {/* Header */}
                <div className="border-b border-slate-100 pb-4">
                  <h3 className="text-[16px] font-semibold text-slate-900">Your store basics</h3>
                  <p className="mt-0.5 text-[13.5px] text-slate-500">
                    Store status, regional defaults, storefront URL, checkout policies, delivery areas, and live links.
                  </p>
                </div>

                {/* Group 1: Store Status & Identity */}
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5 space-y-5">
                  <div className="flex items-start gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-2xs">
                      <Store size={16} />
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-slate-900">Store identity &amp; availability</h4>
                      <p className="text-[12.5px] text-slate-500">Control whether your online storefront is open and how products sync.</p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-[13.5px] font-semibold text-slate-900">Online Storefront</div>
                      <p className="mt-0.5 text-[12.5px] text-slate-500">
                        {config.basics.enabled
                          ? "Enabled — shoppers can browse your catalog and place online orders."
                          : "Disabled — storefront pages show an offline notice until turned back on."}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
                          config.basics.enabled
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-slate-100 text-slate-600 border border-slate-200"
                        }`}
                      >
                        {config.basics.enabled ? "Enabled" : "Disabled"}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={config.basics.enabled}
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            basics: { ...prev.basics, enabled: !prev.basics.enabled },
                          }))
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition ${
                          config.basics.enabled ? "bg-accent" : "bg-slate-300"
                        }`}
                      >
                        <span
                          className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition ${
                            config.basics.enabled ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                    <div>
                      <label className="block text-[13px] font-medium text-slate-800">Store name *</label>
                      <input
                        type="text"
                        value={config.basics.storeName}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            basics: { ...prev.basics, storeName: e.target.value },
                          }))
                        }
                        className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                      <p className="mt-1.5 text-[11.5px] text-slate-500">
                        Displayed on your storefront title, invoices, and order confirmations.
                      </p>
                    </div>

                    <div>
                      <label className="block text-[13px] font-medium text-slate-800">Top-Left Header Display</label>
                      <select
                        value={config.basics.topLeftDisplay || "logo_only"}
                        onChange={(e) => {
                          const mode = e.target.value as "logo_only" | "logo_and_name" | "name_only";
                          setConfig((prev) => ({
                            ...prev,
                            basics: {
                              ...prev.basics,
                              topLeftDisplay: mode,
                              showStoreNameInHeader: mode !== "logo_only",
                            },
                          }));
                        }}
                        className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] font-medium text-slate-900 outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      >
                        <option value="logo_only">Logo only</option>
                        <option value="logo_and_name">Logo + Store name</option>
                        <option value="name_only">Store name only</option>
                      </select>
                      <p className="mt-1.5 text-[11.5px] text-slate-500">
                        Controls whether your logo, store name, or both appear in the storefront header.
                      </p>
                    </div>

                    <div className="flex flex-col justify-center rounded-xl border border-slate-200 bg-white px-4 py-3">
                      <div className="text-[12.5px] font-semibold text-slate-900">Online Order Fulfillment Routing</div>
                      <p className="mt-0.5 text-[11.5px] text-slate-500">
                        Store floor vs. warehouse dispatch is configured centrally in Store Settings.
                      </p>
                      <Link href="/settings#online-routing" className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline">
                        Manage Fulfillment Routing <ChevronRight className="size-3.5" />
                      </Link>
                    </div>
                  </div>
                </div>

                {/* Group 2: Languages & Currency Callout (Managed centrally in Settings › Languages & Currency) */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface-muted/40 p-5">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-accent-soft text-accent">
                      <Languages size={18} />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-[14px] font-semibold text-ink">
                        Languages &amp; Currency
                      </h4>
                      <p className="mt-0.5 text-[12.5px] text-muted">
                        Store currency &amp; customer languages are managed centrally under{" "}
                        <span className="font-semibold text-ink">Settings › Languages &amp; Currency</span>.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/settings/localization"
                    className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[12.5px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95"
                  >
                    <span>Configure Languages &amp; Currency</span>
                    <ArrowRight size={14} />
                  </Link>
                </div>

                {/* Group 3: Store URL & Routing */}
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5 space-y-5">
                  <div className="flex items-start gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-2xs">
                      <Link2 size={16} />
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-slate-900">Store URL &amp; domain routing</h4>
                      <p className="text-[12.5px] text-slate-500">Configure your public storefront path and root domain preference.</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                    <div>
                      <label className="block text-[13px] font-medium text-slate-800">Store URL path</label>
                      <div className="mt-1.5 flex h-10 overflow-hidden rounded-xl border border-slate-200 bg-white focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
                        <span className="inline-flex items-center border-r border-slate-200 bg-slate-50 px-3 text-[12.5px] font-mono text-slate-500">
                          /store/
                        </span>
                        <input
                          type="text"
                          value={config.basics.storeUrlPath}
                          onChange={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              basics: { ...prev.basics, storeUrlPath: e.target.value },
                            }))
                          }
                          placeholder="online_store"
                          className="w-full px-3 text-[13.5px] font-mono text-slate-900 outline-none"
                        />
                      </div>
                      <p className="mt-1.5 text-[12px] text-slate-500">
                        Base slug such as &quot;shop&quot; or &quot;retail-store&quot;. Custom domains are configured in White-Label Settings.
                      </p>
                    </div>

                    <div>
                      <label className="block text-[13px] font-medium text-slate-800">Current store URL</label>
                      <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                        <a
                          href={storefrontUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flex-1 truncate text-[12.5px] font-medium text-accent hover:underline"
                        >
                          {storefrontUrl}
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(storefrontUrl);
                            setCopiedUrl(true);
                            window.setTimeout(() => setCopiedUrl(false), 2000);
                          }}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[12px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          {copiedUrl ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                          {copiedUrl ? "Copied" : "Copy"}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[12px] text-slate-500">
                        Share this link directly with customers or connect a custom domain under Settings → White-Label.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Group 4: Checkout & Live Stock Rules */}
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5 space-y-5">
                  <div className="flex items-start gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-2xs">
                      <ShieldCheck size={16} />
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-slate-900">Checkout, ordering &amp; live stock rules</h4>
                      <p className="text-[12.5px] text-slate-500">Minimum limits, customer OTP sign-in, auto-confirmation, and stock badges.</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div>
                      <label className="block text-[13px] font-medium text-slate-800">Max Order Amount (₹)</label>
                      <input
                        type="number"
                        value={config.basics.maxOrderAmount}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            basics: { ...prev.basics, maxOrderAmount: Number(e.target.value) || 0 },
                          }))
                        }
                        className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="block text-[13px] font-medium text-slate-800">Low Stock Badge Threshold</label>
                      <input
                        type="number"
                        value={config.basics.lowStockBadgeThreshold}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            basics: { ...prev.basics, lowStockBadgeThreshold: Number(e.target.value) || 0 },
                          }))
                        }
                        className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                      />
                    </div>
                    <div className="flex flex-col justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold text-slate-900">Min Order Amount</span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-slate-700">
                          ₹{config.shipping.minOrderAmount || 0}
                        </span>
                      </div>
                      <Link
                        href="/online-store/shipping"
                        className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline"
                      >
                        Configure in Shipping &amp; Fees <ChevronRight className="size-3.5" />
                      </Link>
                    </div>
                  </div>

                  {/* Cart Experience: Slide-Over Drawer (Default) vs. Full-Page Cart */}
                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div>
                      <div className="text-[13px] font-semibold text-slate-900">Storefront Cart View Mode</div>
                      <p className="mt-0.5 text-[12px] text-slate-500">
                        Choose how the shopping cart opens across all themes. Address selection, coupons, and Proceed to Pay work identically in both modes.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {([
                        {
                          value: "drawer" as const,
                          title: "Slide-Over Drawer (Default)",
                          desc: "Compact right-hand drawer over the catalog for quick checkouts.",
                        },
                        {
                          value: "full_page" as const,
                          title: "Full-Page Cart View",
                          desc: "Dedicated full-screen cart layout with delivery header, Savings Corner, recommendations, and Bill Details.",
                        },
                      ]).map((opt) => {
                        const active = (config.basics.cartViewMode ?? "drawer") === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              const next: OnlineStoreConfig = {
                                ...config,
                                basics: { ...config.basics, cartViewMode: opt.value },
                              };
                              void persistConfigImmediately(next, `Cart view mode switched to ${opt.title}.`);
                            }}
                            className={`flex items-start justify-between gap-3 rounded-xl border-2 p-3.5 text-left transition cursor-pointer ${
                              active
                                ? "border-accent bg-accent-soft/45"
                                : "border-slate-200 bg-white hover:border-slate-300"
                            }`}
                          >
                            <div>
                              <div className="text-[13px] font-semibold text-slate-900">{opt.title}</div>
                              <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">{opt.desc}</p>
                            </div>
                            <span
                              className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${
                                active ? "border-accent bg-accent text-white" : "border-slate-300 bg-white"
                              }`}
                            >
                              {active ? <Check className="size-3" /> : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 3 Toggle Rows: Customer Sign-In, Auto-confirm, Guest Checkout */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                      <div>
                        <div className="text-[13px] font-semibold text-slate-900">Enable Customer Sign-In (Phone + OTP)</div>
                        <p className="mt-0.5 text-[12px] text-slate-500">
                          Authenticates shoppers via Phone + OTP and unlocks previous order history &amp; loyalty points.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={config.basics.phoneSignIn !== false}
                        onClick={() => {
                          const next = {
                            ...config,
                            basics: { ...config.basics, phoneSignIn: !(config.basics.phoneSignIn !== false) },
                          };
                          void persistConfigImmediately(next, "Customer Sign-In (Phone + OTP) setting updated.");
                        }}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          config.basics.phoneSignIn !== false ? "bg-violet-600" : "bg-slate-200"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                            config.basics.phoneSignIn !== false ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                      <div>
                        <div className="text-[13px] font-semibold text-slate-900">Auto-confirm online orders</div>
                        <p className="mt-0.5 text-[12px] text-slate-500">
                          Auto-confirms PAID online orders immediately. Cash on Delivery (COD) orders always require store admin acceptance before dispatch.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={config.basics.orderAutoConfirm === true}
                        onClick={() => {
                          const nextVal = !(config.basics.orderAutoConfirm === true);
                          const next = {
                            ...config,
                            basics: { ...config.basics, orderAutoConfirm: nextVal },
                          };
                          void persistConfigImmediately(
                            next,
                            nextVal
                              ? "Paid online orders will confirm automatically (COD still requires manual acceptance)."
                              : "All online orders will wait for store admin acceptance.",
                          );
                        }}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          config.basics.orderAutoConfirm === true ? "bg-violet-600" : "bg-slate-200"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                            config.basics.orderAutoConfirm === true ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                      <div>
                        <div className="text-[13px] font-semibold text-slate-900">Enable Guest Checkout (No OTP Required)</div>
                        <p className="mt-0.5 text-[12px] text-slate-500">
                          Allows shoppers to enter contact &amp; delivery details directly without OTP verification.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={config.basics.guestCheckout}
                        onClick={() => {
                          const next = {
                            ...config,
                            basics: { ...config.basics, guestCheckout: !config.basics.guestCheckout },
                          };
                          void persistConfigImmediately(next, "Guest Checkout setting updated.");
                        }}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          config.basics.guestCheckout ? "bg-violet-600" : "bg-slate-200"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                            config.basics.guestCheckout ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                      <div>
                        <div className="text-[13px] font-semibold text-slate-900">Show category images on the storefront</div>
                        <p className="mt-0.5 text-[12px] text-slate-500">
                          When off, clean category icons are shown instead of uploaded category photos.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={config.themeConfig?.showCategoryImages !== false}
                        onClick={() => {
                          const nextVal = !(config.themeConfig?.showCategoryImages !== false);
                          const next: OnlineStoreConfig = {
                            ...config,
                            basics: { ...config.basics, showCategoryImages: nextVal },
                            themeConfig: { ...config.themeConfig, showCategoryImages: nextVal },
                          };
                          void persistConfigImmediately(
                            next,
                            nextVal
                              ? "Category images enabled on the storefront."
                              : "Category images hidden on the storefront.",
                          );
                        }}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          config.themeConfig?.showCategoryImages !== false ? "bg-violet-600" : "bg-slate-200"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                            config.themeConfig?.showCategoryImages !== false ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3.5">
                      <div>
                        <div className="text-[13px] font-semibold text-slate-900">Enable Voice Search Assistant</div>
                        <p className="mt-0.5 text-[12px] text-slate-500">
                          Shows the microphone voice search button in the storefront search bar (when enabled globally).
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={(config.basics as any).voiceSearchEnabled !== false}
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            basics: { ...prev.basics, voiceSearchEnabled: !((prev.basics as any).voiceSearchEnabled !== false) } as any,
                          }))
                        }
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          (config.basics as any).voiceSearchEnabled !== false ? "bg-violet-600" : "bg-slate-200"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                            (config.basics as any).voiceSearchEnabled !== false ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-[13px] font-medium text-slate-800">Out-of-stock item behavior</label>
                      <select
                        value={config.basics.hideOutOfStock ? "hide" : "mark"}
                        onChange={(e) => {
                          const hide = e.target.value === "hide";
                          setConfig((prev) => ({
                            ...prev,
                            basics: { ...prev.basics, hideOutOfStock: hide, outOfStockBehavior: e.target.value } as any,
                          }));
                        }}
                        className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-900 outline-none focus:border-accent"
                      >
                        <option value="mark">Display &amp; mark as Out of Stock</option>
                        <option value="hide">Auto-hide out-of-stock items</option>
                      </select>
                      <p className="mt-1 text-[11.5px] text-slate-500">
                        Zero-stock overselling is always blocked to protect inventory accuracy.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Delivery Promise & Time Slots Shortcut */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5">
                  <div className="flex items-start gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Clock size={16} />
                    </div>
                    <div>
                      <h4 className="text-[14px] font-semibold text-slate-900">
                        Delivery Promise (Minutes vs. Days) &amp; Scheduled Delivery Slots
                      </h4>
                      <p className="mt-0.5 text-[12.5px] text-slate-500">
                        Configure express minute ETAs, multi-day estimated delivery dates, and bookable delivery slots in Online Store → Delivery Slots.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/online-store/delivery-slots"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-[12.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                  >
                    Open Delivery Slots <ChevronRight className="size-3.5" />
                  </Link>
                </div>

                {/* Group 7: Connected Modules & Maintenance */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/40 p-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="text-[13.5px] font-semibold text-slate-900">Loyalty Points &amp; Rewards</h4>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            config.loyalty?.enabled
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {config.loyalty?.enabled ? "Active" : "Disabled"}
                        </span>
                      </div>
                      <p className="mt-1 text-[12px] text-slate-500">
                        Configure point accrual, redemption rules, and reward tiers.
                      </p>
                    </div>
                    <a
                      href="/loyalty"
                      className="shrink-0 rounded-xl bg-accent px-3.5 py-2 text-[12.5px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95"
                    >
                      Open Loyalty →
                    </a>
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/40 p-4">
                    <div>
                      <h4 className="text-[13.5px] font-semibold text-slate-900">Unified Payment Gateways</h4>
                      <p className="mt-1 text-[12px] text-slate-500">
                        Manage Razorpay, PhonePe, Paytm, Stripe, and UPI for POS &amp; Storefront.
                      </p>
                    </div>
                    <a
                      href="/settings/gateways"
                      className="shrink-0 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[12.5px] font-semibold text-slate-700 shadow-2xs hover:bg-slate-50"
                    >
                      Payment Gateways →
                    </a>
                  </div>
                </div>

                <div className="rounded-2xl border border-amber-200/90 bg-amber-50/45 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-white text-amber-600">
                        <Wrench size={16} />
                      </div>
                      <div>
                        <div className="text-[14px] font-semibold text-slate-900">Storefront Maintenance Mode</div>
                        <p className="text-[12.5px] text-slate-600">
                          Show a temporary notice to customers while updating prices or restocking inventory.
                        </p>
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-amber-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.basics.maintenanceMode}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            basics: { ...prev.basics, maintenanceMode: e.target.checked },
                          }))
                        }
                        className="h-4 w-4 rounded accent-amber-600"
                      />
                      {config.basics.maintenanceMode ? "Maintenance Active" : "Enable Maintenance Mode"}
                    </label>
                  </div>
                  {config.basics.maintenanceMode && (
                    <div className="mt-3.5">
                      <input
                        type="text"
                        placeholder="We are restocking fresh inventory and will be back online shortly!"
                        value={config.basics.maintenanceMessage}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            basics: { ...prev.basics, maintenanceMessage: e.target.value },
                          }))
                        }
                        className="h-10 w-full rounded-xl border border-amber-200 bg-white px-3.5 text-[13px] text-slate-900 outline-none focus:border-amber-500"
                      />
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {/* SUB-TAB 2: CONTACT */}
            {settingsTab === "contact" ? (
              <div className="space-y-6">
                <div className="border-b border-slate-100 pb-4">
                  <h3 className="text-[16px] font-semibold text-slate-900">
                    Store contact &amp; customer support
                  </h3>
                  <p className="mt-0.5 text-[13.5px] text-slate-500">
                    Shown in the storefront header, help drawer, order receipts, and footer.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Customer support email
                    </label>
                    <input
                      type="email"
                      value={config.contact.supportEmail}
                      onChange={(e) => setConfig((p) => ({ ...p, contact: { ...p.contact, supportEmail: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Store helpline phone
                    </label>
                    <input
                      type="text"
                      value={config.contact.supportPhone}
                      onChange={(e) => setConfig((p) => ({ ...p, contact: { ...p.contact, supportPhone: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      WhatsApp order &amp; support number
                    </label>
                    <input
                      type="text"
                      value={config.contact.whatsappNumber}
                      onChange={(e) => setConfig((p) => ({ ...p, contact: { ...p.contact, whatsappNumber: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      WhatsApp default prefill message
                    </label>
                    <input
                      type="text"
                      value={config.contact.whatsappPrefillText}
                      onChange={(e) => setConfig((p) => ({ ...p, contact: { ...p.contact, whatsappPrefillText: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Store opening hours
                    </label>
                    <input
                      type="text"
                      value={config.contact.openingHoursText}
                      onChange={(e) => setConfig((p) => ({ ...p, contact: { ...p.contact, openingHoursText: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Customer support hours
                    </label>
                    <input
                      type="text"
                      value={config.contact.supportHoursText}
                      onChange={(e) => setConfig((p) => ({ ...p, contact: { ...p.contact, supportHoursText: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Store dispatch address
                    </label>
                    <input
                      type="text"
                      value={config.contact.storeAddress}
                      onChange={(e) => setConfig((p) => ({ ...p, contact: { ...p.contact, storeAddress: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      City &amp; State
                    </label>
                    <input
                      type="text"
                      value={`${config.contact.city}${config.contact.state ? `, ${config.contact.state}` : ""}`}
                      onChange={(e) => {
                        const [city = "", state = ""] = e.target.value.split(",").map((s) => s.trim());
                        setConfig((p) => ({ ...p, contact: { ...p.contact, city, state } }));
                      }}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      PIN / Postal code
                    </label>
                    <input
                      type="text"
                      value={config.contact.postalCode}
                      onChange={(e) => setConfig((p) => ({ ...p, contact: { ...p.contact, postalCode: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                </div>

                {/* Floating WhatsApp Button (Persists Immediately) */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
                        <MessageSquare className="size-5" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14.5px] font-semibold text-slate-900">
                            Floating WhatsApp button
                          </span>
                          {config.contact.whatsappNumber.trim() ? (
                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                              Direct: {config.contact.whatsappNumber.trim()}
                            </span>
                          ) : (
                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              Fallback to Store Helpline
                            </span>
                          )}
                        </div>
                        <p className="text-[13px] text-slate-500">
                          Show a quick floating WhatsApp order &amp; support button across your live storefront.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={config.contact.enableFloatingWhatsapp}
                      onClick={() => {
                        const nextVal = !config.contact.enableFloatingWhatsapp;
                        const next: OnlineStoreConfig = {
                          ...configRef.current,
                          contact: { ...configRef.current.contact, enableFloatingWhatsapp: nextVal },
                        };
                        void persistConfigImmediately(
                          next,
                          nextVal ? "Floating WhatsApp button enabled." : "Floating WhatsApp button hidden.",
                        );
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        config.contact.enableFloatingWhatsapp ? "bg-accent" : "bg-slate-300"
                      }`}
                    >
                      <span
                        className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          config.contact.enableFloatingWhatsapp ? "translate-x-5" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                  </div>
                  {!config.contact.whatsappNumber.trim() ? (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-[12px] text-amber-900">
                      <Info className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                      <span>
                        Will use your Store Helpline phone if WhatsApp number is left blank — add a dedicated WhatsApp number above for direct order chats.
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* Google Maps API Key & Live Location Tracking */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
                        <MapPin className="size-5" />
                      </div>
                      <div>
                        <h4 className="text-[15px] font-semibold text-slate-900">
                          Google Maps API &amp; live tracking
                        </h4>
                        <p className="text-[13px] text-slate-500">
                          Powers interactive pin selection at checkout and live turn-by-turn tracking for drivers.
                        </p>
                      </div>
                    </div>
                    {config.contact.googleMapsApiKey ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="size-3.5" />
                        Active API Key
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700">
                        Radar Mode (Fallback)
                      </span>
                    )}
                  </div>

                  <p className="text-[13px] text-slate-600">
                    Google Maps credentials are managed globally in Super Admin. Latitude and longitude below configure this branch&apos;s origin pin.
                  </p>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-[13.5px] font-semibold text-slate-700 mb-1.5">
                        Store origin latitude
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={config.contact.storeLatitude ?? 12.9716}
                        onChange={(e) =>
                          setConfig((p) => ({
                            ...p,
                            contact: { ...p.contact, storeLatitude: parseFloat(e.target.value) || 0 },
                          }))
                        }
                        className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 font-mono text-[13.5px] text-slate-800 outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="block text-[13.5px] font-semibold text-slate-700 mb-1.5">
                        Store origin longitude
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={config.contact.storeLongitude ?? 77.5946}
                        onChange={(e) =>
                          setConfig((p) => ({
                            ...p,
                            contact: { ...p.contact, storeLongitude: parseFloat(e.target.value) || 0 },
                          }))
                        }
                        className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 font-mono text-[13.5px] text-slate-800 outline-none focus:border-accent"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (navigator.geolocation) {
                          navigator.geolocation.getCurrentPosition((pos) => {
                            setConfig((p) => ({
                              ...p,
                              contact: {
                                ...p.contact,
                                storeLatitude: pos.coords.latitude,
                                storeLongitude: pos.coords.longitude,
                              },
                            }));
                          });
                        }
                      }}
                      className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-medium text-slate-700 shadow-2xs transition hover:bg-slate-50 cursor-pointer"
                    >
                      <Navigation className="size-4 text-accent" />
                      <span>Detect &amp; pin current store GPS</span>
                    </button>

                    <a
                      href="https://console.cloud.google.com/google/maps-apis/overview"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
                    >
                      <span>Google Cloud Console</span>
                      <ExternalLink className="size-3.5" />
                    </a>
                  </div>
                </div>

                {/* Storefront Help & FAQs Dedicated Studio Shortcut */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/50 px-5 py-4">
                  <div className="flex items-center gap-3">
                    <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                      <HelpCircle className="size-4" />
                    </div>
                    <div>
                      <div className="text-[14px] font-semibold text-slate-900">Storefront Help &amp; FAQs</div>
                      <p className="text-[12.5px] text-slate-500">
                        Manage categorized customer FAQs, drag-to-reorder answers, and live storefront Help Drawer preview.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/online-store/help-faqs"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-[12.5px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95"
                  >
                    <span>Manage Storefront Help &amp; FAQs &rarr;</span>
                  </Link>
                </div>
              </div>
            ) : null}

            {/* SUB-TAB 3: BRANDING */}
            {settingsTab === "branding" ? (
              <div className="space-y-6">
                <div className="border-b border-slate-100 pb-4">
                  <h3 className="text-[16px] font-semibold text-slate-900">
                    Brand identity, logos &amp; visual tokens
                  </h3>
                  <p className="mt-0.5 text-[13.5px] text-slate-500">
                    Customize logos, favicons, button shapes, colors, and card elevation across your online store.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  {/* Light Header Logo Upload + URL */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <label className="block text-[14px] font-semibold text-slate-900">
                          Store logo (Light mode)
                        </label>
                        <p className="mt-0.5 text-[12.5px] text-slate-500">
                          PNG, JPG, WebP, or SVG for light navigation bars.
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-soft px-3 text-[12.5px] font-semibold text-accent transition hover:opacity-90">
                          <span>Choose file</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (!file) return;
                              const form = new FormData();
                              form.append("logo", file);
                              form.append("slot", "storefront_light");
                              const token = await csrfToken();
                              const res = await fetch("/api/v1/auth/logo", {
                                method: "POST",
                                credentials: "include",
                                headers: { Accept: "application/json", "X-XSRF-TOKEN": token },
                                body: form,
                              });
                              const body = await res.json().catch(() => ({}));
                              const url = body?.data?.url;
                              if (res.ok && url) {
                                const next = { ...config, branding: { ...config.branding, logoUrl: url } };
                                void persistConfigImmediately(next, "Online store light logo uploaded & synced.");
                              } else {
                                notify.error(body?.error?.message || "Could not upload light logo.");
                              }
                            }}
                          />
                        </label>
                        {config.branding.logoUrl ? (
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...config, branding: { ...config.branding, logoUrl: "" } };
                              void persistConfigImmediately(next, "Light logo cleared.");
                            }}
                            className="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                          >
                            Clear
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex h-14 w-28 shrink-0 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-2">
                        {config.branding.logoUrl ? (
                          <img src={config.branding.logoUrl} alt="Light logo" className="max-h-10 max-w-full object-contain" />
                        ) : (
                          <ImageIcon className="size-5 text-slate-300" />
                        )}
                      </div>
                      <input
                        type="text"
                        placeholder="https://... or uploaded path"
                        value={config.branding.logoUrl}
                        onChange={(e) => setConfig((p) => ({ ...p, branding: { ...p.branding, logoUrl: e.target.value } }))}
                        className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                      />
                    </div>
                  </div>

                  {/* Dark Mode / Footer Logo Upload + URL */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <label className="block text-[14px] font-semibold text-slate-900">
                          Store logo (Dark theme)
                        </label>
                        <p className="mt-0.5 text-[12.5px] text-slate-500">
                          Shown on dark headers, drawers, and footers.
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-soft px-3 text-[12.5px] font-semibold text-accent transition hover:opacity-90">
                          <span>Choose file</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              e.target.value = "";
                              if (!file) return;
                              const form = new FormData();
                              form.append("logo", file);
                              form.append("slot", "storefront_dark");
                              const token = await csrfToken();
                              const res = await fetch("/api/v1/auth/logo", {
                                method: "POST",
                                credentials: "include",
                                headers: { Accept: "application/json", "X-XSRF-TOKEN": token },
                                body: form,
                              });
                              const body = await res.json().catch(() => ({}));
                              const url = body?.data?.url;
                              if (res.ok && url) {
                                const next = { ...config, branding: { ...config.branding, darkLogoUrl: url } };
                                void persistConfigImmediately(next, "Online store dark logo uploaded & synced.");
                              } else {
                                notify.error(body?.error?.message || "Could not upload dark logo.");
                              }
                            }}
                          />
                        </label>
                        {config.branding.darkLogoUrl ? (
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...config, branding: { ...config.branding, darkLogoUrl: "" } };
                              void persistConfigImmediately(next, "Dark logo cleared.");
                            }}
                            className="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                          >
                            Clear
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex h-14 w-28 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 p-2">
                        {config.branding.darkLogoUrl ? (
                          <img src={config.branding.darkLogoUrl} alt="Dark logo" className="max-h-10 max-w-full object-contain" />
                        ) : (
                          <ImageIcon className="size-5 text-slate-600" />
                        )}
                      </div>
                      <input
                        type="text"
                        placeholder="https://... or uploaded path"
                        value={config.branding.darkLogoUrl}
                        onChange={(e) => setConfig((p) => ({ ...p, branding: { ...p.branding, darkLogoUrl: e.target.value } }))}
                        className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                      />
                    </div>
                  </div>

                  {/* Favicon Upload + URL */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-[14px] font-semibold text-slate-900">
                        Favicon (32×32 PNG/ICO)
                      </label>
                      <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-700 hover:bg-slate-50">
                        <span>Upload Favicon</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,.ico"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file) return;
                            const form = new FormData();
                            form.append("logo", file);
                            form.append("slot", "favicon");
                            const token = await csrfToken();
                            const res = await fetch("/api/v1/auth/logo", {
                              method: "POST",
                              credentials: "include",
                              headers: { Accept: "application/json", "X-XSRF-TOKEN": token },
                              body: form,
                            });
                            const body = await res.json().catch(() => ({}));
                            const url = body?.data?.url;
                            if (res.ok && url) {
                              const next = { ...config, branding: { ...config.branding, faviconUrl: url } };
                              void persistConfigImmediately(next, "Storefront favicon uploaded.");
                            }
                          }}
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-3">
                      {config.branding.faviconUrl ? (
                        <img src={config.branding.faviconUrl} alt="Favicon" className="size-10 rounded-xl border border-slate-200 bg-white object-contain p-1" />
                      ) : null}
                      <input
                        type="text"
                        placeholder="https://..."
                        value={config.branding.faviconUrl}
                        onChange={(e) => setConfig((p) => ({ ...p, branding: { ...p.branding, faviconUrl: e.target.value } }))}
                        className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Store brand tagline
                    </label>
                    <input
                      type="text"
                      value={config.branding.brandTagline}
                      onChange={(e) => setConfig((p) => ({ ...p, branding: { ...p.branding, brandTagline: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {/* SUB-TAB 5: STORE THEME & PRODUCT CARDS */}
            {settingsTab === "theme" ? (() => {
              const app = { ...DEFAULT_APPEARANCE, ...(config.appearance ?? {}) };
              const updateApp = <K extends keyof AppearanceConfig>(key: K, val: AppearanceConfig[K]) => {
                setConfig((prev) => {
                  const mergedApp: AppearanceConfig = { ...DEFAULT_APPEARANCE, ...(prev.appearance ?? {}), [key]: val };
                  let nextBranding = prev.branding;
                  if (key === "cornerStyle") {
                    nextBranding = {
                      ...prev.branding,
                      borderRadiusStyle: val as "sharp" | "rounded" | "pill",
                    };
                  } else if (key === "menuCardsStyle") {
                    nextBranding = {
                      ...prev.branding,
                      cardShadowStyle:
                        val === "flat" ? "flat" : val === "elevated" ? "elevated" : "subtle",
                    };
                  } else if (key === "topBarStyle") {
                    nextBranding = {
                      ...prev.branding,
                      headerBackground: val === "dark" ? "Dark Slate" : "#ffffff",
                    };
                  }
                  return { ...prev, appearance: mergedApp, branding: nextBranding };
                });
              };

              const previewWashBg = (() => {
                const base = app.pageBackground?.trim() || "#fafafa";
                const p = config.basics.primaryColor || "#f26b21";
                const s = config.basics.secondaryColor || "#15803d";
                if (app.brandColorWash === "none") return base;
                const pPct = app.brandColorWash === "subtle" ? "6%" : app.brandColorWash === "vivid" ? "16%" : "10%";
                const sPct = app.brandColorWash === "subtle" ? "4%" : app.brandColorWash === "vivid" ? "11%" : "6%";
                return `radial-gradient(circle at 12% 10%, color-mix(in srgb, ${p} ${pPct}, transparent), transparent 55%), radial-gradient(circle at 90% 85%, color-mix(in srgb, ${s} ${sPct}, transparent), transparent 55%), ${base}`;
              })();

              const previewRadius =
                app.cornerStyle === "sharp" ? "6px" : app.cornerStyle === "pill" ? "20px" : "12px";

              return (
                <div className="space-y-6">
                  {/* Section Heading */}
                  <div className="border-b border-slate-100 pb-4">
                    <h3 className="text-[16px] font-semibold text-slate-900">
                      Storefront Theme, Canvas &amp; Product Cards
                    </h3>
                    <p className="mt-0.5 text-[13.5px] text-slate-500">
                      Choose a base theme and fine-tune canvas backgrounds, top bar chrome, card geometry, typography scale, and storefront controls.
                    </p>
                  </div>

                  {/* Visual Theme Selector Cards */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {[
                      {
                        id: "Modern Supermarket & Retail Theme",
                        badge: "DEFAULT THEME",
                        title: "Counter",
                        categoryFit: "Every store. Colours, blocks, and canvas come from your settings.",
                        desc: "Clean storefront layout with adaptable accent selection and streamlined checkout.",
                        colors: ["#f26b21", "#c84a0a", "#15803d"],
                        previewBg: "from-orange-600 via-orange-700 to-slate-900",
                      },
                      {
                        id: "ElectroPulse — Electronics, Gadgets & Appliances",
                        badge: "ELECTRONICS",
                        title: "ElectroPulse — Electronics, Gadgets & Appliances",
                        categoryFit: "Electronics, mobiles, computers, and appliances",
                        desc: "High-contrast tech layout built for specs, variants, and comparison.",
                        colors: ["#2563eb", "#0f172a", "#38bdf8"],
                        previewBg: "from-blue-700 via-indigo-800 to-slate-900",
                      },
                      {
                        id: "WonderKids — Kids, Toys & Boutique",
                        badge: "KIDS AND GIFTS",
                        title: "WonderKids — Kids, Toys & Boutique",
                        categoryFit: "Kids, toys, baby care, and boutique shops",
                        desc: "Playful boutique layout using your chosen store palette and media.",
                        colors: ["#6d5acd", "#e11d48", "#fde047"],
                        previewBg: "from-indigo-600 via-purple-600 to-pink-500",
                      },
                      {
                        id: "VerdantMart — Organic & Daily Supermarket",
                        badge: "GROCERY",
                        title: "VerdantMart — Organic & Daily Supermarket",
                        categoryFit: "Supermarkets, grocery, and daily essentials",
                        desc: "Fresh organic grocery layout with quick-add quantity controls.",
                        colors: ["#15803d", "#f97316", "#064e3b"],
                        previewBg: "from-emerald-600 via-green-600 to-amber-500",
                      },
                    ].map((themeItem) => {
                      const isSelected =
                        config.basics.storeTheme === themeItem.id || config.themeConfig.activeTheme === themeItem.id;
                      return (
                        <div
                          key={themeItem.id}
                          onClick={() => {
                            const next = withThemeChoice(config, themeItem.id);
                            void persistConfigImmediately(next, `Theme switched to "${themeItem.title}".`);
                          }}
                          className={`group relative cursor-pointer overflow-hidden rounded-2xl border-2 transition-all ${
                            isSelected
                              ? "border-accent bg-accent-soft/20 shadow-md ring-2 ring-accent/15"
                              : "border-slate-200 bg-white hover:border-slate-300 hover:shadow-xs"
                          }`}
                        >
                          <div className={`h-20 w-full bg-gradient-to-r ${themeItem.previewBg} p-4 text-white flex items-start justify-between`}>
                            <div>
                              <span className="inline-block rounded-full bg-white/20 backdrop-blur-xs px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider">
                                {themeItem.badge}
                              </span>
                              <div className="mt-1.5 text-[14px] font-semibold tracking-tight">{themeItem.title}</div>
                            </div>
                            <div className="flex items-center gap-1">
                              {themeItem.colors.map((hex, i) => (
                                <span
                                  key={i}
                                  className="h-4 w-4 rounded-full border border-white/60 shadow-2xs"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </div>
                          </div>
                          <div className="p-4 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-[11.5px] font-medium text-slate-700 truncate">
                                Best for: {themeItem.categoryFit}
                              </span>
                              {isSelected ? (
                                <span className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-accent">
                                  <CheckCircle2 size={14} /> Active
                                </span>
                              ) : (
                                <span className="shrink-0 text-[12px] font-medium text-slate-400 group-hover:text-slate-700">
                                  Select theme
                                </span>
                              )}
                            </div>
                            <p className="text-[12.5px] text-slate-600 leading-relaxed">{themeItem.desc}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* ADVANCED STOREFRONT APPEARANCE & CANVAS STUDIO (Image 4 Reference) */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                      <div className="flex items-start gap-3">
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700">
                          <SlidersHorizontal size={18} />
                        </div>
                        <div>
                          <h4 className="text-[15px] font-semibold text-slate-900">
                            Storefront appearance &amp; canvas
                          </h4>
                          <p className="text-[13px] text-slate-500">
                            Page canvas, header style, product cards, typography scale, and ambient color washes.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setConfig((prev) => ({ ...prev, appearance: { ...DEFAULT_APPEARANCE } }));
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[12px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        Reset defaults
                      </button>
                    </div>

                    {/* CANVAS */}
                    <div className="space-y-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Canvas
                      </div>
                      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Page background</label>
                          <div className="mt-2 flex items-center gap-2.5">
                            <input
                              type="color"
                              value={/^#[0-9a-f]{6}$/i.test(app.pageBackground) ? app.pageBackground : "#fafafa"}
                              onChange={(e) => updateApp("pageBackground", e.target.value)}
                              className="h-10 w-11 shrink-0 cursor-pointer rounded-xl border border-slate-200 bg-white p-1"
                            />
                            <input
                              type="text"
                              value={app.pageBackground}
                              onChange={(e) => updateApp("pageBackground", e.target.value)}
                              placeholder="#fafafa or empty"
                              className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] text-slate-900 outline-none focus:border-accent"
                            />
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => updateApp("pageBackground", "")}
                              className="text-[12.5px] font-medium text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                            >
                              Clear (use default)
                            </button>
                          </div>
                          <p className="mt-1.5 text-[12px] text-slate-500">
                            Optional solid behind gradients. Leave empty for the default light gray.
                          </p>
                        </div>

                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Brand color wash</label>
                          <select
                            value={app.brandColorWash}
                            onChange={(e) =>
                              updateApp("brandColorWash", e.target.value as AppearanceConfig["brandColorWash"])
                            }
                            className="mt-2 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="none">None (Solid background)</option>
                            <option value="subtle">Subtle (Soft ambient tint)</option>
                            <option value="balanced">Balanced (Default)</option>
                            <option value="vivid">Vivid (Bold brand gradients)</option>
                          </select>
                          <p className="mt-2 text-[12px] text-slate-500">
                            How strong the primary/secondary tint is on the page background.
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Content width</label>
                          <select
                            value={app.contentWidth}
                            onChange={(e) =>
                              updateApp("contentWidth", e.target.value as AppearanceConfig["contentWidth"])
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="compact">Compact (960px focused layout)</option>
                            <option value="standard">Standard (1024px balanced)</option>
                            <option value="wide">Wide (1280px catalog grid)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Surface contrast</label>
                          <select
                            value={app.surfaceStyle}
                            onChange={(e) =>
                              updateApp("surfaceStyle", e.target.value as AppearanceConfig["surfaceStyle"])
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="clean">Clean (Crisp white cards)</option>
                            <option value="tinted">Soft tinted surfaces</option>
                            <option value="high-contrast">High-contrast borders</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    {/* CHROME */}
                    <div className="space-y-4 border-t border-slate-100 pt-5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Chrome
                      </div>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Top bar</label>
                          <select
                            value={app.topBarStyle}
                            onChange={(e) =>
                              updateApp("topBarStyle", e.target.value as AppearanceConfig["topBarStyle"])
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="light">Light</option>
                            <option value="dark">Dark</option>
                            <option value="branded">Branded color</option>
                            <option value="glass">Frosted glass</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Corner style</label>
                          <select
                            value={app.cornerStyle}
                            onChange={(e) =>
                              updateApp("cornerStyle", e.target.value as AppearanceConfig["cornerStyle"])
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="sharp">Sharp</option>
                            <option value="rounded">Rounded</option>
                            <option value="pill">Softer / pill</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Menu &amp; product cards</label>
                          <select
                            value={app.menuCardsStyle}
                            onChange={(e) =>
                              updateApp("menuCardsStyle", e.target.value as AppearanceConfig["menuCardsStyle"])
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="flat">Flat</option>
                            <option value="bordered">Bordered</option>
                            <option value="elevated">Elevated shadow</option>
                            <option value="glass">Frosted glass</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Header shadow</label>
                          <select
                            value={app.headerShadow}
                            onChange={(e) =>
                              updateApp("headerShadow", e.target.value as AppearanceConfig["headerShadow"])
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="none">None</option>
                            <option value="subtle">Subtle border</option>
                            <option value="elevated">Soft drop shadow</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    {/* TYPOGRAPHY, MEDIA & CARDS */}
                    <div className="space-y-4 border-t border-slate-100 pt-5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Media &amp; Item Images
                      </div>
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Image aspect ratio</label>
                          <select
                            value={app.imageAspectRatio}
                            onChange={(e) =>
                              updateApp("imageAspectRatio", e.target.value as AppearanceConfig["imageAspectRatio"])
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="square">Square (1:1)</option>
                            <option value="portrait">Portrait (4:5)</option>
                            <option value="landscape">Landscape (4:3)</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[13px] font-medium text-slate-800">Product image fit</label>
                          <select
                            value={app.imageFit}
                            onChange={(e) =>
                              updateApp("imageFit", e.target.value as AppearanceConfig["imageFit"])
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="cover">Cover (fill thumbnail)</option>
                            <option value="contain">Contain (show full bottle/pack)</option>
                          </select>
                        </div>
                      </div>

                      {/* Interface Controls Toggles */}
                      <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-3">
                        {[
                          { key: "showSearchBar" as const, label: "Show search bar" },
                          { key: "showSortDropdown" as const, label: "Show sort control" },
                          { key: "enableDarkModeToggle" as const, label: "Show dark mode button" },
                        ].map((item) => (
                          <label
                            key={item.key}
                            className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/40 px-3.5 py-2.5 text-[13px] font-medium text-slate-800 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={app[item.key]}
                              onChange={(e) => updateApp(item.key, e.target.checked)}
                              className="h-4 w-4 rounded accent-[var(--accent)]"
                            />
                            {item.label}
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Search Bar Placeholder & Animation Card */}
                  <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5 space-y-4">
                    <div className="flex items-start gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-2xs">
                        <Search size={16} />
                      </div>
                      <div>
                        <h4 className="text-[14px] font-semibold text-slate-900">Search Bar Placeholder Animation</h4>
                        <p className="text-[12.5px] text-slate-500">
                          Customize rotating product search terms and transition style in the storefront search bar.
                        </p>
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                        <label className="block text-[13px] font-semibold text-slate-900">
                          Search Box Placeholder Words
                          <input
                            type="text"
                            value={config.appearance?.searchPlaceholderTerms ?? "Milk, Atta, Rice, Snacks, Beverages"}
                            onChange={(e) =>
                              setConfig({
                                ...config,
                                appearance: {
                                  ...(config.appearance ?? DEFAULT_APPEARANCE),
                                  searchPlaceholderTerms: e.target.value,
                                },
                              })
                            }
                            placeholder="Milk, Atta, Rice, Snacks"
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-[13px] font-normal text-slate-900 outline-none focus:border-[var(--accent)] focus:bg-white"
                          />
                        </label>
                        <p className="text-[11.5px] text-slate-500">
                          Comma-separated words rotating inside <code>Search for &quot;...&quot;</code> on the storefront.
                        </p>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                        <label className="block text-[13px] font-semibold text-slate-900">
                          Placeholder Transition Style
                          <select
                            value={config.appearance?.searchPlaceholderTransition || "fade"}
                            onChange={(e) =>
                              setConfig({
                                ...config,
                                appearance: {
                                  ...(config.appearance ?? DEFAULT_APPEARANCE),
                                  searchPlaceholderTransition: e.target.value as "fade" | "slide" | "typewriter",
                                },
                              })
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-[13px] font-medium text-slate-900 outline-none focus:border-[var(--accent)] focus:bg-white"
                          >
                            <option value="fade">Smooth Fade</option>
                            <option value="slide">Vertical Slide</option>
                            <option value="typewriter">Typewriter Swap</option>
                          </select>
                        </label>
                        <p className="text-[11.5px] text-slate-500">
                          Animation style used when cycling through search placeholder terms.
                        </p>
                      </div>
                    </div>

                    <SearchBarPlaceholderPreview
                      termsRaw={config.appearance?.searchPlaceholderTerms ?? "Milk, Atta, Rice, Snacks, Beverages"}
                      transition={config.appearance?.searchPlaceholderTransition || "fade"}
                    />
                  </div>

                  {/* Card Feature Checkboxes */}
                  <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5 space-y-4">
                    <div>
                      <h4 className="text-[14px] font-semibold text-slate-900">Product Card Feature Controls</h4>
                      <p className="text-[12.5px] text-slate-500">
                        Control pricing badges, wishlist, product quick-view modal, and mobile floating cart bar.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                      {[
                        { key: "showMrpStrike", label: "Show Strikethrough MRP" },
                        { key: "showDiscountPercentageBadge", label: "Show % OFF Savings Badge" },
                        { key: "showQuickViewModal", label: "Enable Product Quick-View Modal" },
                        { key: "showAddToWishlist", label: "Enable Wishlist Heart Button" },
                        { key: "stickyCartBarMobile", label: "Floating Bottom Cart Bar on Mobile" },
                      ].map((toggle) => (
                        <label
                          key={toggle.key}
                          className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-[13px] font-medium text-slate-800 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(config.themeConfig[toggle.key as keyof typeof config.themeConfig])}
                            onChange={(e) =>
                              setConfig((p) => ({
                                ...p,
                                themeConfig: { ...p.themeConfig, [toggle.key]: e.target.checked },
                              }))
                            }
                            className="h-4 w-4 rounded accent-[var(--accent)]"
                          />
                          {toggle.label}
                        </label>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200/80 bg-violet-50/50 px-4 py-3 text-[12.5px] text-slate-700">
                      <div className="flex items-start gap-2.5">
                        <Info className="mt-0.5 size-4 shrink-0 text-accent" />
                        <span>
                          Strikethrough MRP &amp; % OFF badges automatically appear on any product where MRP is higher than Selling Price. Set MRP in{" "}
                          <strong className="font-semibold text-slate-900">Products &rarr; Add / Edit Product</strong>.
                        </span>
                      </div>
                      <Link
                        href="/products"
                        className="inline-flex shrink-0 items-center gap-1 font-semibold text-accent hover:underline"
                      >
                        Open Products <ChevronRight className="size-3.5" />
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })() : null}

            {/* SUB-TAB 6: SEO */}
            {settingsTab === "seo" ? (
              <div className="space-y-6">
                <div className="border-b border-slate-100 pb-4">
                  <h3 className="text-[16px] font-semibold text-slate-900">
                    Search engine optimization (SEO) &amp; analytics pixels
                  </h3>
                  <p className="mt-0.5 text-[13.5px] text-slate-500">
                    Control how your store appears on Google Search, social link previews, and ad pixels.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <div className="md:col-span-2">
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Homepage meta title
                    </label>
                    <input
                      type="text"
                      value={config.seo.metaTitle}
                      onChange={(e) => setConfig((p) => ({ ...p, seo: { ...p.seo, metaTitle: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Meta description
                    </label>
                    <textarea
                      rows={2}
                      value={config.seo.metaDescription}
                      onChange={(e) => setConfig((p) => ({ ...p, seo: { ...p.seo, metaDescription: e.target.value } }))}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Meta keywords (comma-separated)
                    </label>
                    <input
                      type="text"
                      placeholder="supermarket, online grocery, express delivery"
                      value={config.seo.metaKeywords}
                      onChange={(e) => setConfig((p) => ({ ...p, seo: { ...p.seo, metaKeywords: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      OpenGraph social share image URL
                    </label>
                    <input
                      type="text"
                      placeholder="https://..."
                      value={config.seo.ogImageUrl}
                      onChange={(e) => setConfig((p) => ({ ...p, seo: { ...p.seo, ogImageUrl: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Google Analytics 4 measurement ID
                    </label>
                    <input
                      type="text"
                      placeholder="G-XXXXXXXXXX"
                      value={config.seo.googleAnalyticsId}
                      onChange={(e) => setConfig((p) => ({ ...p, seo: { ...p.seo, googleAnalyticsId: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-[13.5px] font-semibold text-slate-700">
                      Meta (Facebook) pixel ID
                    </label>
                    <input
                      type="text"
                      placeholder="123456789012345"
                      value={config.seo.metaPixelId}
                      onChange={(e) => setConfig((p) => ({ ...p, seo: { ...p.seo, metaPixelId: e.target.value } }))}
                      className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  {[
                    {
                      key: "robotsIndex" as const,
                      title: "Allow search engine indexing",
                      desc: "Include your storefront pages in Google and Bing search results.",
                    },
                    {
                      key: "structuredDataJsonLd" as const,
                      title: "Emit rich product JSON-LD schema",
                      desc: "Output structured price and availability metadata for search snippets.",
                    },
                    {
                      key: "autoGenerateSitemap" as const,
                      title: "Auto-generate XML sitemap",
                      desc: "Keep product and category URLs synced automatically for crawlers.",
                    },
                  ].map((item) => {
                    const checked = config.seo[item.key];
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4"
                      >
                        <div>
                          <div className="text-[14px] font-semibold text-slate-900">{item.title}</div>
                          <p className="text-[12.5px] text-slate-500">{item.desc}</p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          onClick={() =>
                            setConfig((p) => ({
                              ...p,
                              seo: { ...p.seo, [item.key]: !p.seo[item.key] },
                            }))
                          }
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                            checked ? "bg-accent" : "bg-slate-300"
                          }`}
                        >
                          <span
                            className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                              checked ? "translate-x-5" : "translate-x-0.5"
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* SUB-TAB 7: TOPBAR & FOOTER */}
            {settingsTab === "topbar-footer" ? (
              <div className="space-y-6">
                {/* Language Switcher Note (Managed centrally in Settings › Languages & Currency) */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-muted/40 p-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-accent-soft text-accent">
                      <Languages size={16} />
                    </span>
                    <div className="min-w-0">
                      <span className="text-[13.5px] font-semibold text-ink">
                        Storefront header language switcher
                      </span>
                      <p className="text-[12px] text-muted">
                        Language switcher visibility and enabled customer languages are managed in{" "}
                        <span className="font-semibold text-ink">Settings › Languages &amp; Currency</span>.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/settings/localization"
                    className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-accent transition hover:bg-accent-soft"
                  >
                    <span>Manage Languages</span>
                    <ArrowRight size={13} />
                  </Link>
                </div>

                {/* 2. STOREFRONT HOME FOOTER (Master Toggle & Full Customization) */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div>
                      <h3 className="text-[16px] font-semibold text-slate-900">Storefront home footer</h3>
                      <p className="mt-0.5 text-[13px] text-slate-500">
                        Displayed on the Storefront Home page and hidden automatically during checkout &amp; tracking.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={config.topbarFooter.showFooter !== false}
                      onClick={() =>
                        setConfig((p) => ({
                          ...p,
                          topbarFooter: { ...p.topbarFooter, showFooter: config.topbarFooter.showFooter === false },
                        }))
                      }
                      className="inline-flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-[13px] font-semibold text-slate-700 cursor-pointer"
                    >
                      <span>Enable storefront footer</span>
                      <span
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                          config.topbarFooter.showFooter !== false ? "bg-accent" : "bg-slate-300"
                        }`}
                      >
                        <span
                          className={`inline-block size-4 transform rounded-full bg-white shadow-sm transition-transform ${
                            config.topbarFooter.showFooter !== false ? "translate-x-4" : "translate-x-0.5"
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {config.topbarFooter.showFooter !== false ? (
                    <div className="space-y-6">
                      {/* Footer Layout & Colors */}
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div>
                          <label className="block text-[13.5px] font-semibold text-slate-700">
                            Footer layout style
                          </label>
                          <select
                            value={config.topbarFooter.footerLayout || "columns"}
                            onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, footerLayout: e.target.value as any } }))}
                            className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                          >
                            <option value="columns">4-Column Comprehensive (Standard)</option>
                            <option value="centered">Centered Stack (Clean &amp; Minimal)</option>
                            <option value="minimal">2-Column Compact</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[13.5px] font-semibold text-slate-700">
                            Footer background color
                          </label>
                          <div className="mt-1.5 flex h-11 items-center rounded-xl border border-slate-200 p-1.5">
                            <input
                              type="color"
                              value={config.topbarFooter.footerBgColor || "#ffffff"}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, footerBgColor: e.target.value } }))}
                              className="h-full w-full cursor-pointer border-0 bg-transparent"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[13.5px] font-semibold text-slate-700">
                            Footer text color
                          </label>
                          <div className="mt-1.5 flex h-11 items-center rounded-xl border border-slate-200 p-1.5">
                            <input
                              type="color"
                              value={config.topbarFooter.footerTextColor || "#475569"}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, footerTextColor: e.target.value } }))}
                              className="h-full w-full cursor-pointer border-0 bg-transparent"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Store Bio & Timings */}
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <div className="md:col-span-2">
                          <label className="block text-[13.5px] font-semibold text-slate-700">
                            Footer store tagline / about bio
                          </label>
                          <textarea
                            rows={2}
                            value={config.topbarFooter.footerAboutText}
                            placeholder="Stock up on daily essentials delivered straight to your doorstep."
                            onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, footerAboutText: e.target.value } }))}
                            className="mt-1.5 w-full rounded-xl border border-slate-200 p-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                          />
                        </div>
                        <div>
                          <label className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 px-4 py-3 text-[13.5px] font-medium text-slate-700 cursor-pointer">
                            <span>Show store opening hours in footer</span>
                            <input
                              type="checkbox"
                              checked={config.topbarFooter.showStoreTimingsInFooter !== false}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, showStoreTimingsInFooter: e.target.checked } }))}
                              className="size-4 rounded accent-[var(--accent)]"
                            />
                          </label>
                        </div>
                        <div>
                          <label className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-200 px-4 py-3 text-[13.5px] font-medium text-slate-700 cursor-pointer">
                            <span>Show newsletter email subscription</span>
                            <input
                              type="checkbox"
                              checked={config.topbarFooter.showNewsletterInFooter !== false}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, showNewsletterInFooter: e.target.checked } }))}
                              className="size-4 rounded accent-[var(--accent)]"
                            />
                          </label>
                        </div>
                        {config.topbarFooter.showNewsletterInFooter !== false && (
                          <div className="md:col-span-2">
                            <label className="block text-[13.5px] font-semibold text-slate-700">
                              Newsletter box headline
                            </label>
                            <input
                              type="text"
                              value={config.topbarFooter.newsletterHeadline || "Subscribe for Exclusive Store Offers"}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, newsletterHeadline: e.target.value } }))}
                              className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                            />
                          </div>
                        )}
                      </div>

                      {/* Customer Support Block Settings */}
                      <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="block text-[12px] font-semibold uppercase tracking-wider text-slate-600">
                            Customer support column
                          </label>
                          <input
                            type="text"
                            value={config.topbarFooter.supportSectionTitle || "CUSTOMER SUPPORT"}
                            onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, supportSectionTitle: e.target.value } }))}
                            placeholder="CUSTOMER SUPPORT"
                            className="h-9 w-48 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-800 outline-none focus:border-accent"
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
                          <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.topbarFooter.showPhoneInFooter !== false}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, showPhoneInFooter: e.target.checked } }))}
                              className="size-4 rounded accent-[var(--accent)]"
                            />
                            Show phone number
                          </label>
                          <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.topbarFooter.showEmailInFooter !== false}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, showEmailInFooter: e.target.checked } }))}
                              className="size-4 rounded accent-[var(--accent)]"
                            />
                            Show email address
                          </label>
                          <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.topbarFooter.showAddressInFooter !== false}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, showAddressInFooter: e.target.checked } }))}
                              className="size-4 rounded accent-[var(--accent)]"
                            />
                            Show store address
                          </label>
                          <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.topbarFooter.showInquiryInFooter !== false}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, showInquiryInFooter: e.target.checked } }))}
                              className="size-4 rounded accent-[var(--accent)]"
                            />
                            Show &quot;Send support inquiry&quot;
                          </label>
                          <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[13px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.topbarFooter.showOrderTrackingLink !== false}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, showOrderTrackingLink: e.target.checked } }))}
                              className="size-4 rounded accent-[var(--accent)]"
                            />
                            Show &quot;Track your order →&quot;
                          </label>
                        </div>
                      </div>

                      {/* Policies & Legal Block Settings */}
                      <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="block text-[12px] font-semibold uppercase tracking-wider text-slate-600">
                            Policies &amp; legal column
                          </label>
                          <input
                            type="text"
                            value={config.topbarFooter.policiesSectionTitle || "POLICIES & LEGAL"}
                            onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, policiesSectionTitle: e.target.value } }))}
                            placeholder="POLICIES & LEGAL"
                            className="h-9 w-48 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-800 outline-none focus:border-accent"
                          />
                        </div>

                        <div>
                          <label className="block text-[13.5px] font-semibold text-slate-700">
                            Return &amp; replacement policy text
                          </label>
                          <textarea
                            rows={2}
                            value={config.topbarFooter.refundPolicyText}
                            onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, refundPolicyText: e.target.value } }))}
                            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                          />
                        </div>

                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                          <div>
                            <label className="block text-[13.5px] font-semibold text-slate-700">
                              Privacy policy text
                            </label>
                            <textarea
                              rows={2}
                              value={config.topbarFooter.privacyPolicyText}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, privacyPolicyText: e.target.value } }))}
                              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                            />
                          </div>
                          <div>
                            <label className="block text-[13.5px] font-semibold text-slate-700">
                              Terms &amp; GST note
                            </label>
                            <textarea
                              rows={2}
                              value={config.topbarFooter.termsText}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, termsText: e.target.value } }))}
                              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                            />
                          </div>
                        </div>

                        {/* Payment Badges */}
                        <div className="pt-3 border-t border-slate-200/70 space-y-2.5">
                          <label className="flex items-center gap-2.5 text-[13.5px] font-semibold text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.topbarFooter.showPaymentIconsInFooter !== false}
                              onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, showPaymentIconsInFooter: e.target.checked } }))}
                              className="size-4 rounded accent-[var(--accent)]"
                            />
                            Show payment badges in footer (e.g. UPI, Visa, COD)
                          </label>
                          {config.topbarFooter.showPaymentIconsInFooter !== false && (
                            <div>
                              <label className="block text-[12.5px] font-medium text-slate-500 mb-1.5">
                                Payment badges (comma-separated labels)
                              </label>
                              <input
                                type="text"
                                value={config.topbarFooter.paymentBadgesText ?? "UPI, Visa / MasterCard, Razorpay, COD"}
                                onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, paymentBadgesText: e.target.value } }))}
                                placeholder="UPI, Visa / MasterCard, Razorpay, COD"
                                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-accent"
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Copyright & Powered-By Line */}
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <div>
                          <label className="block text-[13.5px] font-semibold text-slate-700">
                            Copyright line
                          </label>
                          <input
                            type="text"
                            value={config.topbarFooter.footerCopyrightText}
                            placeholder={`© ${new Date().getFullYear()} ${config.basics.storeName || "store"}. All rights reserved.`}
                            onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, footerCopyrightText: e.target.value } }))}
                            className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                          />
                        </div>
                        <div>
                          <label className="block text-[13.5px] font-semibold text-slate-700">
                            Powered-by attribution text
                          </label>
                          <input
                            type="text"
                            value={config.topbarFooter.poweredByText || "Powered by Selfx Retail Enterprise Engine"}
                            onChange={(e) => setConfig((p) => ({ ...p, topbarFooter: { ...p.topbarFooter, poweredByText: e.target.value } }))}
                            className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 text-center text-[13.5px] text-slate-500">
                      The storefront footer is currently disabled. Toggle &quot;Enable storefront footer&quot; above to re-activate it.
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {/* SUB-TAB 8: SOCIAL LINKS */}
            {settingsTab === "social" ? (() => {
              const socialPlatforms = [
                { key: "instagram" as const, label: "Instagram URL", short: "IG", name: "Instagram", placeholder: "https://instagram.com/yourstore", tone: "bg-pink-50 text-pink-600 border-pink-200" },
                { key: "facebook" as const, label: "Facebook Page URL", short: "FB", name: "Facebook", placeholder: "https://facebook.com/yourstore", tone: "bg-blue-50 text-blue-600 border-blue-200" },
                { key: "twitterX" as const, label: "X (Twitter) URL", short: "X", name: "X / Twitter", placeholder: "https://x.com/yourstore", tone: "bg-slate-100 text-slate-800 border-slate-300" },
                { key: "youtube" as const, label: "YouTube Channel URL", short: "YT", name: "YouTube", placeholder: "https://youtube.com/@yourstore", tone: "bg-rose-50 text-rose-600 border-rose-200" },
                { key: "linkedin" as const, label: "LinkedIn Page URL", short: "IN", name: "LinkedIn", placeholder: "https://linkedin.com/company/yourstore", tone: "bg-sky-50 text-sky-700 border-sky-200" },
                { key: "whatsappChannel" as const, label: "WhatsApp Broadcast Channel URL", short: "WA", name: "WhatsApp", placeholder: "https://whatsapp.com/channel/...", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
                { key: "telegram" as const, label: "Telegram Channel URL", short: "TG", name: "Telegram", placeholder: "https://t.me/yourstore", tone: "bg-cyan-50 text-cyan-700 border-cyan-200" },
              ];
              const activeSocials = socialPlatforms.filter((p) =>
                String(config.social[p.key] ?? "").trim().length > 0,
              );
              return (
                <div className="space-y-6">
                  <div className="border-b border-slate-100 pb-4">
                    <h3 className="text-[16px] font-semibold text-slate-900">
                      Social media profiles &amp; sharing
                    </h3>
                    <p className="mt-0.5 text-[13.5px] text-slate-500">
                      Connect your store social accounts to display clickable icons in the Storefront footer and enable 1-click WhatsApp product sharing.
                    </p>
                  </div>

                  {/* Live Storefront Footer Social Icons Preview */}
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                        Live Storefront Footer Icons Preview
                      </span>
                      <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {activeSocials.length} of {socialPlatforms.length} active
                      </span>
                    </div>
                    {activeSocials.length === 0 ? (
                      <p className="text-[12.5px] text-slate-500">
                        Add any social profile URL below — matching icon badges will automatically appear in your Storefront footer.
                      </p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {activeSocials.map((plat) => (
                          <span
                            key={plat.key}
                            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] font-semibold shadow-2xs ${plat.tone}`}
                          >
                            <span className="grid size-5 place-items-center rounded-full bg-white/80 font-mono text-[10px] font-bold">
                              {plat.short}
                            </span>
                            <span>{plat.name}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                    {socialPlatforms.map((field) => (
                      <div key={field.key}>
                        <label className="block text-[13.5px] font-semibold text-slate-700">{field.label}</label>
                        <input
                          type="text"
                          placeholder={field.placeholder}
                          value={String(config.social[field.key] ?? "")}
                          onChange={(e) =>
                            setConfig((p) => ({
                              ...p,
                              social: { ...p.social, [field.key]: e.target.value },
                            }))
                          }
                          className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4">
                    <div>
                      <div className="text-[14.5px] font-semibold text-slate-900">
                        WhatsApp product sharing
                      </div>
                      <p className="text-[13px] text-slate-500">
                        Enable 1-click WhatsApp share button on product cards &amp; quick view modals.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={config.social.enableSocialShareOnProducts}
                      onClick={() => {
                        const nextVal = !config.social.enableSocialShareOnProducts;
                        const next: OnlineStoreConfig = {
                          ...configRef.current,
                          social: {
                            ...configRef.current.social,
                            enableSocialShareOnProducts: nextVal,
                          },
                        };
                        void persistConfigImmediately(
                          next,
                          nextVal ? "WhatsApp product sharing enabled." : "WhatsApp product sharing disabled.",
                        );
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        config.social.enableSocialShareOnProducts ? "bg-accent" : "bg-slate-300"
                      }`}
                    >
                      <span
                        className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                          config.social.enableSocialShareOnProducts ? "translate-x-5" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              );
            })() : null}

            {/* TAB 10: STOREFRONT NOTIFICATIONS & CUSTOMER EMAILS */}
            {settingsTab === "notifications" ? (
              <StorefrontNotificationsPanel
                value={config.notifications}
                storeName={config.basics.storeName || "Your Store"}
                primaryColor={config.basics.primaryColor}
                onChange={(nextNotif) => {
                  editedDuringLoad.current = true;
                  setConfig((prev) => ({
                    ...prev,
                    notifications: nextNotif,
                  }));
                }}
                onPersist={(nextNotif, toastMsg) => {
                  const next: OnlineStoreConfig = {
                    ...configRef.current,
                    notifications: nextNotif,
                  };
                  void persistConfigImmediately(next, toastMsg);
                }}
              />
            ) : null}

            {/* TAB 11: DELIVERY FLEET & DRIVER PWA SETTINGS */}
            {settingsTab === "delivery" ? <DeliveryDriversSettingsPanel /> : null}

            {/* TAB 12: ONLINE RETURNS & REFUNDS POLICY */}
            {settingsTab === "returns" ? (() => {
              const returnsCfg = config.returns ?? DEFAULT_RETURNS_POLICY;
              const updateReturns = (patch: Partial<OnlineReturnsPolicyConfig>) => {
                editedDuringLoad.current = true;
                setConfig((prev) => {
                  const nextReturns: OnlineReturnsPolicyConfig = {
                    ...(prev.returns ?? DEFAULT_RETURNS_POLICY),
                    ...patch,
                  };
                  const nextConfig = { ...prev, returns: nextReturns };
                  configRef.current = nextConfig;
                  return nextConfig;
                });
              };
              const toggleAndPersistReturns = (patch: Partial<OnlineReturnsPolicyConfig>, toastMsg: string) => {
                const nextReturns: OnlineReturnsPolicyConfig = {
                  ...(configRef.current.returns ?? DEFAULT_RETURNS_POLICY),
                  ...patch,
                };
                const nextConfig: OnlineStoreConfig = {
                  ...configRef.current,
                  returns: nextReturns,
                };
                void persistConfigImmediately(nextConfig, toastMsg);
              };
              const toggleListValue = <T extends string>(
                list: T[],
                val: T,
                minOneMessage: string,
              ): T[] | null => {
                if (list.includes(val)) {
                  if (list.length <= 1) {
                    notify.warning(minOneMessage);
                    return null;
                  }
                  return list.filter((item) => item !== val);
                }
                return [...list, val];
              };
              const addCustomReason = () => {
                const trimmed = newReturnReason.trim();
                if (!trimmed) return;
                if (returnsCfg.reasons.some((r) => r.toLowerCase() === trimmed.toLowerCase())) {
                  notify.warning("That return reason is already in your list.");
                  return;
                }
                updateReturns({ reasons: [...returnsCfg.reasons, trimmed] });
                setNewReturnReason("");
              };

              return (
                <div className="space-y-5">
                  {/* Master Switch Card */}
                  <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
                          <RotateCcw className="size-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-[16px] font-semibold text-ink">
                              Enable Online Returns &amp; Refunds
                            </h3>
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                returnsCfg.enabled
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  : "border-line bg-bg text-muted"
                              }`}
                            >
                              {returnsCfg.enabled ? "Active on Storefront" : "Disabled"}
                            </span>
                          </div>
                          <p className="mt-1 text-[13px] leading-relaxed text-muted">
                            When OFF, return/refund controls are hidden from storefront customers and product returnability fields are hidden from your product forms. Customer requests ALWAYS require your approval before a return or refund is accepted.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={returnsCfg.enabled}
                          aria-label="Enable Online Returns & Refunds"
                          onClick={() => {
                            const nextEnabled = !returnsCfg.enabled;
                            toggleAndPersistReturns(
                              { enabled: nextEnabled },
                              nextEnabled
                                ? "Online Returns & Refunds enabled. Product returnability controls are now unlocked."
                                : "Online Returns & Refunds turned OFF for storefront customers.",
                            );
                          }}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                            returnsCfg.enabled ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                              returnsCfg.enabled ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                      <div className="flex items-center gap-2 text-[12.5px] text-muted">
                        <ShieldCheck className="size-4 shrink-0 text-accent" />
                        <span>
                          Review incoming RMAs, inspect returned items, restock inventory, and settle refunds in one workspace.
                        </span>
                      </div>
                      <Link
                        href="/returns"
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3.5 text-[12.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
                      >
                        <span>Open Returns &amp; Refunds Manager</span>
                        <ArrowRight className="size-3.5" />
                      </Link>
                    </div>
                  </div>

                  {returnsCfg.enabled ? (
                    <>
                      {/* Return Window & Eligibility */}
                      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
                        <div className="flex items-center gap-2.5 border-b border-line pb-3">
                          <Clock className="size-4 text-accent" />
                          <div>
                            <h4 className="text-[14.5px] font-semibold text-ink">Return Window &amp; Eligibility</h4>
                            <p className="text-[12px] text-muted">
                              Define how many days after delivery customers can submit a return request and which order statuses qualify.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                          <div>
                            <label htmlFor="returns-window-days" className="block text-[12.5px] font-semibold text-ink">
                              Return Window (days after delivery)
                            </label>
                            <div className="mt-1.5 flex items-center gap-2.5">
                              <input
                                id="returns-window-days"
                                type="number"
                                min={1}
                                max={90}
                                value={returnsCfg.returnWindowDays}
                                onChange={(e) => {
                                  const parsed = Number(e.target.value);
                                  updateReturns({
                                    returnWindowDays: Number.isFinite(parsed)
                                      ? Math.min(90, Math.max(1, Math.round(parsed || 1)))
                                      : 7,
                                  });
                                }}
                                className="num h-10 w-28 rounded-xl border border-line bg-bg px-3 text-[13.5px] font-semibold text-ink outline-none focus:border-accent"
                              />
                              <span className="text-[12.5px] text-muted">days (1–90, overrideable per product)</span>
                            </div>
                          </div>

                          <div>
                            <span className="block text-[12.5px] font-semibold text-ink">
                              Eligible Order Statuses
                            </span>
                            <p className="mt-0.5 text-[12px] text-muted">
                              Only orders in these statuses can initiate a customer return request.
                            </p>
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              {[
                                { id: "delivered", label: "Delivered" },
                                { id: "completed", label: "Completed" },
                              ].map((st) => {
                                const active = returnsCfg.eligibleOrderStatuses.includes(st.id);
                                return (
                                  <button
                                    key={st.id}
                                    type="button"
                                    onClick={() => {
                                      const next = toggleListValue(
                                        returnsCfg.eligibleOrderStatuses,
                                        st.id,
                                        "Keep at least one eligible order status selected.",
                                      );
                                      if (next) updateReturns({ eligibleOrderStatuses: next });
                                    }}
                                    className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-[12.5px] font-semibold transition ${
                                      active
                                        ? "border-accent bg-accent-soft text-accent"
                                        : "border-line bg-bg text-muted hover:text-ink"
                                    }`}
                                  >
                                    <Check className={`size-3.5 ${active ? "opacity-100" : "opacity-30"}`} />
                                    <span>{st.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Allowed Customer Request Types */}
                      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
                        <div className="flex items-center gap-2.5 border-b border-line pb-3">
                          <Package className="size-4 text-accent" />
                          <div>
                            <h4 className="text-[14.5px] font-semibold text-ink">Allowed Customer Request Types</h4>
                            <p className="text-[12px] text-muted">
                              Choose which resolution paths customers can request on eligible delivered orders.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                          {(
                            [
                              {
                                id: "return_refund",
                                title: "Return & Refund",
                                desc: "Customer sends items back for inspection before refund settlement.",
                              },
                              {
                                id: "refund_only",
                                title: "Refund Only",
                                desc: "Refund without physical pickup (ideal for damaged or perishable items).",
                              },
                              {
                                id: "replacement",
                                title: "Replacement",
                                desc: "Exchange eligible defective or wrong items with a fresh unit.",
                              },
                            ] as const
                          ).map((item) => {
                            const active = returnsCfg.allowedRequestTypes.includes(item.id);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                  const next = toggleListValue(
                                    returnsCfg.allowedRequestTypes,
                                    item.id,
                                    "At least one customer request type must stay enabled.",
                                  );
                                  if (next) updateReturns({ allowedRequestTypes: next });
                                }}
                                className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-xl border p-4 text-left transition ${
                                  active
                                    ? "border-accent bg-accent-soft/60"
                                    : "border-line bg-bg/50 hover:border-accent/40"
                                }`}
                              >
                                <div className="flex w-full items-center justify-between gap-2">
                                  <span className="text-[13.5px] font-semibold text-ink">{item.title}</span>
                                  <span
                                    className={`inline-flex size-5 items-center justify-center rounded-full border ${
                                      active
                                        ? "border-accent bg-accent text-accent-ink"
                                        : "border-line bg-surface text-transparent"
                                    }`}
                                  >
                                    <Check className="size-3" />
                                  </span>
                                </div>
                                <p className="text-[12px] leading-snug text-muted">{item.desc}</p>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Refund Settlement Methods */}
                      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
                        <div className="flex items-center gap-2.5 border-b border-line pb-3">
                          <CreditCard className="size-4 text-accent" />
                          <div>
                            <h4 className="text-[14.5px] font-semibold text-ink">Refund Settlement Methods</h4>
                            <p className="text-[12px] text-muted">
                              Control how approved refunds can be offered to customers and settled by staff.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {(
                            [
                              {
                                id: "original_gateway",
                                title: "Original Payment Gateway",
                                desc: "Automatic refund back to the original card/UPI/wallet used on prepaid online orders.",
                                icon: CreditCard,
                              },
                              {
                                id: "store_wallet",
                                title: "Store Credit / Wallet",
                                desc: "Instant credit to the customer's store wallet / khata ledger for future purchases.",
                                icon: Wallet,
                              },
                              {
                                id: "upi",
                                title: "Manual UPI",
                                desc: "Manual UPI transfer recorded with a UTR reference (great for COD orders).",
                                icon: QrCode,
                              },
                              {
                                id: "bank_transfer",
                                title: "Bank Transfer",
                                desc: "NEFT / IMPS payout directly to the customer's bank account with reference ID.",
                                icon: Building2,
                              },
                            ] as const
                          ).map((method) => {
                            const active = returnsCfg.allowedRefundMethods.includes(method.id);
                            const MethodIcon = method.icon;
                            return (
                              <button
                                key={method.id}
                                type="button"
                                onClick={() => {
                                  const next = toggleListValue(
                                    returnsCfg.allowedRefundMethods,
                                    method.id,
                                    "At least one refund settlement method must stay enabled.",
                                  );
                                  if (next) updateReturns({ allowedRefundMethods: next });
                                }}
                                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-left transition ${
                                  active
                                    ? "border-accent bg-accent-soft/60"
                                    : "border-line bg-bg/50 hover:border-accent/40"
                                }`}
                              >
                                <div
                                  className={`grid size-9 shrink-0 place-items-center rounded-xl ${
                                    active ? "bg-accent text-accent-ink" : "bg-surface text-muted border border-line"
                                  }`}
                                >
                                  <MethodIcon className="size-4" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[13.5px] font-semibold text-ink">{method.title}</span>
                                    <span
                                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                                        active
                                          ? "bg-accent/15 text-accent"
                                          : "bg-surface text-muted border border-line"
                                      }`}
                                    >
                                      {active ? "Enabled" : "Off"}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[12px] leading-snug text-muted">{method.desc}</p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Verification & Inventory Rules */}
                      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-3">
                        <div className="flex items-center gap-2.5 border-b border-line pb-3">
                          <Camera className="size-4 text-accent" />
                          <div>
                            <h4 className="text-[14.5px] font-semibold text-ink">Verification &amp; Inventory Rules</h4>
                            <p className="text-[12px] text-muted">
                              Enforce proof standards on customer requests and control default restocking behavior during inspection.
                            </p>
                          </div>
                        </div>

                        {(
                          [
                            {
                              key: "requirePhotoEvidence" as const,
                              title: "Require Photo Evidence",
                              desc: "Ask customers to upload at least one product photo before submitting a return request.",
                              checked: returnsCfg.requirePhotoEvidence,
                            },
                            {
                              key: "requireCustomerNote" as const,
                              title: "Require Customer Reason Note",
                              desc: "Require a short explanation note in addition to selecting a return reason.",
                              checked: returnsCfg.requireCustomerNote,
                            },
                            {
                              key: "autoRestockOnApprove" as const,
                              title: "Auto-Restock Saleable Items on Approval",
                              desc: "Pre-fill approved return quantities as saleable restock during inspection (staff can still split damaged units).",
                              checked: returnsCfg.autoRestockOnApprove,
                            },
                          ] as const
                        ).map((rule) => (
                          <div
                            key={rule.key}
                            className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/40 px-4 py-3.5"
                          >
                            <div>
                              <div className="text-[13px] font-semibold text-ink">{rule.title}</div>
                              <p className="mt-0.5 text-[12px] text-muted">{rule.desc}</p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={rule.checked}
                              aria-label={rule.title}
                              onClick={() => updateReturns({ [rule.key]: !rule.checked })}
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                rule.checked ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition ${
                                  rule.checked ? "translate-x-5" : "translate-x-0"
                                }`}
                              />
                            </button>
                          </div>
                        ))}
                      </div>

                      {/* Customizable Return Reasons */}
                      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                          <div className="flex items-center gap-2.5">
                            <List className="size-4 text-accent" />
                            <div>
                              <h4 className="text-[14.5px] font-semibold text-ink">Customizable Return Reasons</h4>
                              <p className="text-[12px] text-muted">
                                These exact reasons appear in the storefront return request dropdown for your shoppers.
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => updateReturns({ reasons: [...DEFAULT_RETURN_REASONS] })}
                            className="cursor-pointer text-[12px] font-semibold text-accent hover:underline"
                          >
                            Reset defaults
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {returnsCfg.reasons.map((reason) => (
                            <span
                              key={reason}
                              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-3 py-1.5 text-[12.5px] font-medium text-ink"
                            >
                              <span>{reason}</span>
                              <button
                                type="button"
                                aria-label={`Remove reason ${reason}`}
                                onClick={() => {
                                  if (returnsCfg.reasons.length <= 1) {
                                    notify.warning("Keep at least one return reason available for customers.");
                                    return;
                                  }
                                  updateReturns({
                                    reasons: returnsCfg.reasons.filter((item) => item !== reason),
                                  });
                                }}
                                className="inline-flex size-4 cursor-pointer items-center justify-center rounded-full text-muted transition hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-950/60 dark:hover:text-rose-300"
                              >
                                <X className="size-3" />
                              </button>
                            </span>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={newReturnReason}
                            onChange={(e) => setNewReturnReason(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addCustomReason();
                              }
                            }}
                            placeholder="Add a custom reason (e.g. Packaging seal broken)..."
                            className="h-10 min-w-[240px] flex-1 rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
                          />
                          <button
                            type="button"
                            onClick={addCustomReason}
                            disabled={!newReturnReason.trim()}
                            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-45"
                          >
                            <Plus className="size-4" />
                            <span>Add Reason</span>
                          </button>
                        </div>
                      </div>

                      {/* Customer-Facing Policy Text */}
                      <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
                        <div className="flex items-center gap-2.5 border-b border-line pb-3">
                          <FileText className="size-4 text-accent" />
                          <div>
                            <h4 className="text-[14.5px] font-semibold text-ink">Customer-Facing Policy Text</h4>
                            <p className="text-[12px] text-muted">
                              Shown on product pages, checkout notices, and customer return request drawers.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-4">
                          <div>
                            <label htmlFor="returns-policy-notice" className="block text-[12.5px] font-semibold text-ink">
                              Return Policy Notice
                            </label>
                            <textarea
                              id="returns-policy-notice"
                              rows={3}
                              value={returnsCfg.policyNotice}
                              onChange={(e) => updateReturns({ policyNotice: e.target.value })}
                              placeholder="Explain your return eligibility window, inspection, and refund timeline..."
                              className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-[13px] text-ink outline-none focus:border-accent"
                            />
                          </div>

                          <div>
                            <label htmlFor="returns-non-returnable-note" className="block text-[12.5px] font-semibold text-ink">
                              Non-Returnable Item Notice
                            </label>
                            <textarea
                              id="returns-non-returnable-note"
                              rows={2}
                              value={returnsCfg.nonReturnableNote}
                              onChange={(e) => updateReturns({ nonReturnableNote: e.target.value })}
                              placeholder="Explain what happens for products marked non-returnable..."
                              className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-[13px] text-ink outline-none focus:border-accent"
                            />
                          </div>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-line bg-surface p-6 text-center space-y-2">
                      <p className="text-[14px] font-semibold text-ink">
                        Online Returns &amp; Refunds is currently turned OFF
                      </p>
                      <p className="mx-auto max-w-lg text-[12.5px] text-muted">
                        Toggle the switch above to configure return windows, allowed request types, refund settlement methods, and unlock per-product returnability controls across your catalog.
                      </p>
                    </div>
                  )}
                </div>
              );
            })() : null}
            </div>

            {/* Unified Sticky Bottom Save Bar (Images 1–6) */}
            {settingsTab !== "delivery" ? (
              <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 px-5 py-3 shadow-lg backdrop-blur-md">
                <div className="flex items-center gap-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent-soft text-accent">
                    <ActiveSettingsTabIcon className="size-4" />
                  </div>
                  <div>
                    <div className="text-[13.5px] font-semibold text-ink">
                      {activeSettingsTabMeta.label}
                    </div>
                    <div className="flex items-center gap-1.5 text-[12px] text-ok">
                      <CheckCircle2 className="size-3.5" />
                      <span>{saving ? "Saving changes..." : "Ready — click Save Settings to sync live storefront"}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="hidden items-center gap-1.5 text-[12px] text-muted sm:inline-flex">
                    <kbd className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink">
                      ⌘S
                    </kbd>
                    <span>to save</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void saveAllSettings()}
                    disabled={saving}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-sm transition hover:bg-accent-hover disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="size-4" />
                    <span>{saving ? "Saving..." : "Save Settings"}</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* SECTION 4: COLLECTIONS & HOMEPAGE LAYOUT STUDIO */}
      {activeSection === "collections" ? (() => {
        const shelves =
          config.themeConfig.homeShelves && config.themeConfig.homeShelves.length > 0
            ? config.themeConfig.homeShelves
            : [
                { id: "shelf-popular", title: "Trending Near You", source: "popular" as const, itemLimit: 12, enabled: true },
                { id: "shelf-all", title: "Bestsellers", source: "all" as const, itemLimit: 12, enabled: true },
              ];

        const pickerCollection = config.collections.find((c) => c.id === pickerCollectionId) ?? null;
        const catalogCategoryNames = Array.from(
          new Set([
            ...catalogCategories.map((c) => c.name),
            ...popularCatalogItems.map((i) => i.category || "").filter(Boolean),
          ]),
        ).sort((a, b) => a.localeCompare(b));
        const catalogSubcategoryNames = Array.from(
          new Set([
            ...catalogSubcategories.map((sc) => sc.name),
            ...popularCatalogItems.map((i) => i.sub_category || "").filter(Boolean),
          ]),
        ).sort((a, b) => a.localeCompare(b));

        const filteredCollections = config.collections.filter((col) => {
          const q = collectionSearch.trim().toLowerCase();
          if (!q) return true;
          return (
            col.name.toLowerCase().includes(q) ||
            col.slug.toLowerCase().includes(q) ||
            (col.description || "").toLowerCase().includes(q)
          );
        });

        const pickerFilteredItems = popularCatalogItems.filter((item) => {
          if (pickerCategoryFilter !== "all" && (item.category || "") !== pickerCategoryFilter) return false;
          const q = pickerSearch.trim().toLowerCase();
          if (!q) return true;
          return (
            item.name.toLowerCase().includes(q) ||
            item.sku.toLowerCase().includes(q) ||
            (item.category || "").toLowerCase().includes(q)
          );
        });

        const openNewCollectionModal = () => {
          setEditingCollectionId(null);
          setColFormName("");
          setColFormDesc("");
          setColFormEnabled(true);
          setCollectionModalOpen(true);
        };

        const openEditCollectionModal = (col: CollectionItem) => {
          setEditingCollectionId(col.id);
          setColFormName(col.name);
          setColFormDesc(col.description || "");
          setColFormEnabled(col.enabled !== false);
          setCollectionModalOpen(true);
        };

        const saveCollectionModal = () => {
          const cleanName = colFormName.trim();
          if (!cleanName) {
            notify.warning("Enter a collection name before saving.");
            return;
          }
          const cleanDesc = colFormDesc.trim() || "Curated storefront collection";
          const current = Array.isArray(configRef.current.collections) ? configRef.current.collections : [];

          if (editingCollectionId) {
            const next: OnlineStoreConfig = {
              ...configRef.current,
              collections: current.map((c) =>
                c.id === editingCollectionId
                  ? { ...c, name: cleanName, description: cleanDesc, enabled: colFormEnabled }
                  : c,
              ),
            };
            setCollectionModalOpen(false);
            setEditingCollectionId(null);
            void persistConfigImmediately(next, `Updated collection "${cleanName}".`);
            return;
          }

          const slug =
            cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
            `collection-${Date.now()}`;
          const newCol: CollectionItem = {
            id: `col-${Date.now()}`,
            name: cleanName,
            slug,
            description: cleanDesc,
            productIds: [],
            productCount: 0,
            featured: true,
            enabled: colFormEnabled,
            sortOrder: current.length + 1,
          };
          const next: OnlineStoreConfig = {
            ...configRef.current,
            collections: [...current, newCol],
          };
          setCollectionModalOpen(false);
          void persistConfigImmediately(next, `Collection "${cleanName}" created. Assign products anytime.`);
        };

        const openProductPicker = (col: CollectionItem) => {
          setPickerCollectionId(col.id);
          setPickerSelectedIds(Array.isArray(col.productIds) ? [...col.productIds] : []);
          setPickerSearch("");
          setPickerCategoryFilter("all");
        };

        const saveProductPicker = () => {
          if (!pickerCollection) return;
          const uniqueIds = Array.from(new Set(pickerSelectedIds));
          const next: OnlineStoreConfig = {
            ...configRef.current,
            collections: configRef.current.collections.map((c) =>
              c.id === pickerCollection.id
                ? { ...c, productIds: uniqueIds, productCount: uniqueIds.length }
                : c,
            ),
          };
          setPickerCollectionId(null);
          void persistConfigImmediately(
            next,
            `Assigned ${uniqueIds.length} ${uniqueIds.length === 1 ? "product" : "products"} to "${pickerCollection.name}".`,
          );
        };

        const pinCollectionAsShelf = (col: CollectionItem) => {
          const alreadyPinned = shelves.some(
            (s) => s.source === "collection" && s.filterValue === col.id,
          );
          if (alreadyPinned) {
            setCollectionsSubTab("layout");
            return;
          }
          const nextShelves = [
            ...shelves,
            {
              id: `shelf-${Date.now()}`,
              title: col.name,
              source: "collection" as const,
              filterValue: col.id,
              itemLimit: 12,
              enabled: true,
            },
          ];
          const next: OnlineStoreConfig = {
            ...configRef.current,
            themeConfig: {
              ...configRef.current.themeConfig,
              homeShelves: nextShelves,
            },
          };
          void persistConfigImmediately(
            next,
            `Pinned "${col.name}" as a horizontal product shelf on your storefront homepage.`,
          );
        };

        const moveBlock = (from: number, to: number) => {
          if (to < 0 || to >= config.blocks.length || from === to) return;
          setConfig((p) => {
            const next = [...p.blocks];
            const [moved] = next.splice(from, 1);
            next.splice(to, 0, moved);
            return { ...p, blocks: next };
          });
        };

        const moveShelf = (from: number, to: number) => {
          if (to < 0 || to >= shelves.length || from === to) return;
          const next = [...shelves];
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          setConfig((p) => ({ ...p, themeConfig: { ...p.themeConfig, homeShelves: next } }));
        };

        const BLOCK_EXPLANATIONS: Record<string, string> = {
          hero: "Large welcome banner with headline and quick call-to-action buttons near the top of your home page.",
          promo_banners: "Row of featured category and deal cards displayed right below the top hero strip.",
          categories: "Visual aisle bar letting shoppers jump straight into any product category.",
          featured_grid: "Full store product catalog with category filters and sort options.",
          popular_items: "Highlights your best-selling and featured catalog items in one dedicated strip.",
          collections: "Displays visual cards linking to your active custom collections.",
          flash_deals: "Spotlights discounted products with savings tags to drive quick impulse buys.",
          brand_marquee: "Showcases featured brands so shoppers can filter products by brand.",
          trust_strip: "Displays store assurance badges like fast delivery, quality check, and secure payments.",
          testimonials: "Shows customer reviews and feedback cards to build shopper confidence.",
          newsletter: "Sign-up form where shoppers subscribe for store offers via email or WhatsApp.",
        };

        const ITEM_COUNT_BLOCK_TYPES = new Set([
          "popular_items",
          "collections",
          "flash_deals",
          "brand_marquee",
        ]);

        const activeShelvesCount = shelves.filter((s) => s.enabled !== false).length;
        const activeBlocksCount = config.blocks.filter((b) => b.enabled).length;
        const bannersLive = Boolean(config.themeConfig.showBanners);

        return (
          <div className="space-y-5 pb-20">
            {/* 2-TAB SEGMENTED SWITCHER */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-2 shadow-2xs">
              <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-surface-muted p-1">
                <button
                  type="button"
                  onClick={() => setCollectionsSubTab("collections")}
                  className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-[13px] font-semibold transition cursor-pointer ${
                    collectionsSubTab === "collections"
                      ? "bg-accent-btn text-accent-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <Layers className="size-4" />
                  <span>Collections ({config.collections.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCollectionsSubTab("layout")}
                  className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-[13px] font-semibold transition cursor-pointer ${
                    collectionsSubTab === "layout"
                      ? "bg-accent-btn text-accent-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <LayoutGrid className="size-4" />
                  <span>Homepage Layout &amp; Shelves</span>
                </button>
              </div>

              <div className="flex items-center gap-2 px-2 text-[12px] text-muted">
                <span>
                  {collectionsSubTab === "collections"
                    ? "Step 1: Curate product groups"
                    : "Step 2: Arrange rows & sections on home page"}
                </span>
              </div>
            </div>

            {/* =============================================================== */}
            {/* TAB 1: PRODUCT COLLECTIONS                                      */}
            {/* =============================================================== */}
            {collectionsSubTab === "collections" ? (
              <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                {/* Header */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-5 py-4">
                  <div className="flex items-start gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Layers className="size-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[15.5px] font-semibold text-ink">Product Collections</h2>
                        <span className="rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-muted tabular-nums">
                          {config.collections.length} total
                        </span>
                        <span className="rounded-full bg-ok-soft px-2.5 py-0.5 text-[11px] font-semibold text-ok tabular-nums">
                          {config.collections.filter((c) => c.enabled).length} active
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-muted">
                        Group products into festive, seasonal, or curated collections, then pin any collection as a homepage shelf.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface-muted/60 px-3.5 py-2">
                      <span className="text-[12.5px] font-semibold text-ink">
                        Show collections on storefront
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(config.themeConfig.showCollections)}
                        aria-label="Show collections on storefront"
                        onClick={() => {
                          const nextVal = !Boolean(config.themeConfig.showCollections);
                          const next: OnlineStoreConfig = {
                            ...configRef.current,
                            themeConfig: { ...configRef.current.themeConfig, showCollections: nextVal },
                          };
                          void persistConfigImmediately(
                            next,
                            nextVal
                              ? "Collections enabled on storefront."
                              : "Collections hidden on storefront.",
                          );
                        }}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
                          config.themeConfig.showCollections ? "bg-ok" : "bg-line"
                        }`}
                      >
                        <span
                          className={`inline-block size-5 transform rounded-full bg-surface shadow-xs transition-transform ${
                            config.themeConfig.showCollections ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={openNewCollectionModal}
                      className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover cursor-pointer"
                    >
                      <Plus className="size-4" />
                      <span>New collection</span>
                    </button>
                  </div>
                </div>

                {/* Search Toolbar */}
                {config.collections.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-muted/35 px-5 py-3">
                    <div className="relative flex-1 min-w-[220px] max-w-md">
                      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                      <input
                        type="text"
                        value={collectionSearch}
                        onChange={(e) => setCollectionSearch(e.target.value)}
                        placeholder="Search collections by name, slug, or subtitle..."
                        className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <span className="text-[12px] text-muted">
                      Showing {filteredCollections.length} of {config.collections.length}
                    </span>
                  </div>
                ) : null}

                {/* Collections Grid / Empty State */}
                <div className="p-5">
                  {config.collections.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-line bg-surface-muted/35 px-6 py-14 text-center">
                      <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                        <Layers className="size-5" />
                      </div>
                      <h3 className="mt-3.5 text-[15px] font-semibold text-ink">
                        No product collections yet
                      </h3>
                      <p className="mx-auto mt-1 max-w-md text-[12.5px] text-muted">
                        Create your first collection (e.g. Weekend Specials, Festive Combos, New Arrivals) and assign products from your live store catalog.
                      </p>
                      <button
                        type="button"
                        onClick={openNewCollectionModal}
                        className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-2xs hover:bg-accent-hover cursor-pointer"
                      >
                        <Plus className="size-4" />
                        <span>New collection</span>
                      </button>
                    </div>
                  ) : filteredCollections.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-line bg-surface-muted/30 px-6 py-10 text-center text-[13px] text-muted">
                      No collections match &ldquo;{collectionSearch}&rdquo;.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      {filteredCollections.map((col) => {
                        const assignedIds = Array.isArray(col.productIds) ? col.productIds : [];
                        const assignedProducts = popularCatalogItems.filter((item) =>
                          assignedIds.includes(item.id),
                        );
                        const displayCount = assignedIds.length;
                        const isPinned = shelves.some(
                          (s) => s.source === "collection" && s.filterValue === col.id,
                        );

                        return (
                          <div
                            key={col.id}
                            className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                              col.enabled
                                ? "border-line bg-surface hover:border-accent/40 shadow-2xs"
                                : "border-dashed border-line bg-surface-muted/40 opacity-85"
                            }`}
                          >
                            {/* Card Top: Thumbnail Collage + Meta + Toggle */}
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-start gap-3.5 min-w-0">
                                {/* 2x2 Thumbnail Collage */}
                                <div className="grid size-14 shrink-0 grid-cols-2 gap-0.5 overflow-hidden rounded-xl border border-line bg-surface-muted p-0.5">
                                  {assignedProducts.length > 0 ? (
                                    assignedProducts.slice(0, 4).map((prod) => (
                                      <div
                                        key={prod.id}
                                        title={prod.name}
                                        className="flex items-center justify-center overflow-hidden rounded-[5px] bg-surface"
                                      >
                                        {prod.image ? (
                                          // eslint-disable-next-line @next/next/no-img-element
                                          <img
                                            src={prod.image}
                                            alt={prod.name}
                                            className="size-full object-cover"
                                          />
                                        ) : (
                                          <Package className="size-3 text-muted" />
                                        )}
                                      </div>
                                    ))
                                  ) : (
                                    <div className="col-span-2 row-span-2 flex items-center justify-center text-muted">
                                      <Package className="size-5" />
                                    </div>
                                  )}
                                </div>

                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <h3 className="truncate text-[14.5px] font-semibold text-ink">
                                      {col.name}
                                    </h3>
                                    <span className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
                                      /{col.slug}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 line-clamp-1 text-[12px] text-muted">
                                    {col.description || "Curated storefront collection"}
                                  </p>
                                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                                        displayCount > 0
                                          ? "bg-accent-soft text-accent"
                                          : "bg-surface-muted text-muted"
                                      }`}
                                    >
                                      <Package className="size-3" />
                                      {displayCount} {displayCount === 1 ? "product" : "products"}
                                    </span>
                                    {isPinned ? (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2.5 py-0.5 text-[11px] font-semibold text-ok">
                                        <Pin className="size-3" />
                                        Pinned as shelf
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              </div>

                              {/* Inline Active / Paused Switch */}
                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={col.enabled}
                                  aria-label={col.enabled ? "Pause collection" : "Activate collection"}
                                  onClick={() => {
                                    const next: OnlineStoreConfig = {
                                      ...configRef.current,
                                      collections: configRef.current.collections.map((c) =>
                                        c.id === col.id ? { ...c, enabled: !c.enabled } : c,
                                      ),
                                    };
                                    void persistConfigImmediately(
                                      next,
                                      !col.enabled
                                        ? `Collection "${col.name}" is now active.`
                                        : `Collection "${col.name}" paused.`,
                                    );
                                  }}
                                  className={`relative inline-flex h-6 w-11 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
                                    col.enabled ? "bg-ok" : "bg-line"
                                  }`}
                                >
                                  <span
                                    className={`inline-block size-5 transform rounded-full bg-surface shadow-xs transition-transform ${
                                      col.enabled ? "translate-x-5" : "translate-x-0"
                                    }`}
                                  />
                                </button>
                                <span className="text-[10.5px] font-semibold text-muted">
                                  {col.enabled ? "Active" : "Paused"}
                                </span>
                              </div>
                            </div>

                            {/* Card Actions Footer */}
                            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openProductPicker(col)}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                                >
                                  <Package className="size-3.5 text-accent" />
                                  <span>Assign products</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => pinCollectionAsShelf(col)}
                                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[12px] font-semibold transition cursor-pointer ${
                                    isPinned
                                      ? "border-ok/30 bg-ok-soft text-ok hover:opacity-90"
                                      : "border-line bg-surface text-ink hover:bg-surface-muted"
                                  }`}
                                >
                                  <Pin className="size-3.5" />
                                  <span>{isPinned ? "View in layout" : "Pin as shelf"}</span>
                                </button>
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditCollectionModal(col)}
                                  title="Edit collection"
                                  aria-label="Edit collection"
                                  className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                                >
                                  <Pencil className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next: OnlineStoreConfig = {
                                      ...configRef.current,
                                      collections: configRef.current.collections.filter(
                                        (c) => c.id !== col.id,
                                      ),
                                    };
                                    void persistConfigImmediately(next, `Collection "${col.name}" removed.`);
                                  }}
                                  title="Delete collection"
                                  aria-label="Delete collection"
                                  className="inline-flex size-8 items-center justify-center rounded-lg bg-danger-soft text-danger transition hover:opacity-85 cursor-pointer"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            ) : (
              /* =============================================================== */
              /* TAB 2: HOMEPAGE LAYOUT & SHELVES                                */
              /* =============================================================== */
              <div className="space-y-5">
                {/* Tab 2 Header + Single Prominent Save Button */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-5 py-4 shadow-2xs">
                  <div className="flex items-start gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <LayoutGrid className="size-5" />
                    </div>
                    <div>
                      <h2 className="text-[15.5px] font-semibold text-ink">
                        Homepage Layout &amp; Shelves
                      </h2>
                      <p className="mt-0.5 text-[12.5px] text-muted">
                        Arrange horizontal product rows and storefront sections in top-to-bottom shopper order.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void persistConfigImmediately(
                        configRef.current,
                        "Homepage layout & product shelves saved to live storefront.",
                      )
                    }
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent-btn px-5 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Save className="size-4" />
                    <span>{saving ? "Saving..." : "Save layout & shelves"}</span>
                  </button>
                </div>

                {/* Live Page Order Preview Strip */}
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-faint">
                      Storefront homepage flow (top to bottom)
                    </span>
                    <span className="text-[11.5px] text-muted">
                      Shows where your shelves and extra sections appear to shoppers
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center rounded-lg border border-line bg-surface-muted/70 px-2.5 py-1.5 text-[12px] font-semibold text-ink">
                      Header &amp; Search
                    </span>
                    <ArrowRight className="size-3.5 text-faint shrink-0" />
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-muted/70 px-2.5 py-1.5 text-[12px] font-semibold text-ink">
                      <span className={`size-2 rounded-full ${bannersLive ? "bg-ok" : "bg-faint/50"}`} />
                      Promo Banners
                    </span>
                    <ArrowRight className="size-3.5 text-faint shrink-0" />
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent/30 bg-accent-soft px-2.5 py-1.5 text-[12px] font-semibold text-accent">
                      Your Product Shelves
                      <span className="rounded bg-surface px-1.5 py-0.2 font-mono text-[10.5px] text-accent">
                        {activeShelvesCount}
                      </span>
                    </span>
                    <ArrowRight className="size-3.5 text-faint shrink-0" />
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-info/30 bg-info-soft px-2.5 py-1.5 text-[12px] font-semibold text-info">
                      Extra Storefront Sections
                      <span className="rounded bg-surface px-1.5 py-0.2 font-mono text-[10.5px] text-info">
                        {activeBlocksCount}
                      </span>
                    </span>
                    <ArrowRight className="size-3.5 text-faint shrink-0" />
                    <span className="inline-flex items-center rounded-lg border border-line bg-surface-muted/70 px-2.5 py-1.5 text-[12px] font-semibold text-ink">
                      Footer
                    </span>
                  </div>
                </div>

                {/* CARD A: PRODUCT SHELVES (HORIZONTAL PRODUCT ROWS) */}
                <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14.5px] font-semibold text-ink">
                          Product Shelves (Horizontal Product Rows)
                        </h3>
                        <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent tabular-nums">
                          {activeShelvesCount} visible
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] text-muted">
                        Scrollable horizontal rows backed by Popular items, All Products, a Curated Collection, a Category, or a Subcategory.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const defaultCat = catalogCategoryNames[0] ?? "";
                        setConfig((p) => ({
                          ...p,
                          themeConfig: {
                            ...p.themeConfig,
                            homeShelves: [
                              ...shelves,
                              {
                                id: `shelf-${Date.now()}`,
                                title: defaultCat ? `Best of ${defaultCat}` : "Featured Picks",
                                source: defaultCat ? "category" : "popular",
                                filterValue: defaultCat,
                                itemLimit: 12,
                                enabled: true,
                              },
                            ],
                          },
                        }));
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                    >
                      <Plus className="size-3.5 text-accent" />
                      <span>Add product shelf</span>
                    </button>
                  </div>

                  <div className="p-5 space-y-3">
                    {shelves.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-line bg-surface-muted/35 py-10 text-center text-[13px] text-muted">
                        No product shelves configured yet. Click &ldquo;Add product shelf&rdquo; above to add your first row.
                      </div>
                    ) : (
                      shelves.map((shelf, idx) => {
                        const isVisible = shelf.enabled !== false;
                        return (
                          <div
                            key={shelf.id}
                            draggable
                            onDragStart={() => setDraggedShelfIdx(idx)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (draggedShelfIdx !== null) moveShelf(draggedShelfIdx, idx);
                              setDraggedShelfIdx(null);
                            }}
                            onDragEnd={() => setDraggedShelfIdx(null)}
                            className={`rounded-2xl border p-4 transition ${
                              isVisible
                                ? "border-line bg-surface-muted/30 hover:border-accent/40"
                                : "border-dashed border-line bg-surface-muted/20 opacity-75"
                            }`}
                          >
                            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-end">
                              {/* Order Number + Drag + Up/Down */}
                              <div className="flex items-center gap-1.5 lg:col-span-2 lg:pb-1">
                                <GripVertical className="size-4 shrink-0 text-muted cursor-grab" />
                                <span className="inline-flex h-7 min-w-7 items-center justify-center rounded-lg bg-accent-soft px-2 font-mono text-[11.5px] font-bold text-accent">
                                  #{idx + 1}
                                </span>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => moveShelf(idx, idx - 1)}
                                  className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:text-ink disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                                  title="Move shelf up"
                                  aria-label="Move shelf up"
                                >
                                  <ArrowUp className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === shelves.length - 1}
                                  onClick={() => moveShelf(idx, idx + 1)}
                                  className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:text-ink disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                                  title="Move shelf down"
                                  aria-label="Move shelf down"
                                >
                                  <ArrowDown className="size-3.5" />
                                </button>
                              </div>

                              {/* Shelf Heading */}
                              <div className="lg:col-span-3">
                                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-faint">
                                  Shelf heading
                                </label>
                                <input
                                  type="text"
                                  value={shelf.title}
                                  onChange={(e) => {
                                    const next = shelves.map((s, i) =>
                                      i === idx ? { ...s, title: e.target.value } : s,
                                    );
                                    setConfig((p) => ({
                                      ...p,
                                      themeConfig: { ...p.themeConfig, homeShelves: next },
                                    }));
                                  }}
                                  placeholder="e.g. Trending Near You"
                                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink outline-none focus:border-accent"
                                />
                              </div>

                              {/* Source Dropdown */}
                              <div className="lg:col-span-2">
                                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-faint">
                                  Source
                                </label>
                                <select
                                  value={shelf.source}
                                  onChange={(e) => {
                                    const nextSource = e.target.value as
                                      | "popular"
                                      | "all"
                                      | "collection"
                                      | "category"
                                      | "subcategory";
                                    const defaultVal =
                                      nextSource === "collection"
                                        ? config.collections[0]?.id ?? ""
                                        : nextSource === "category"
                                          ? catalogCategoryNames[0] ?? ""
                                          : nextSource === "subcategory"
                                            ? catalogSubcategoryNames[0] ?? ""
                                            : "";
                                    const next = shelves.map((s, i) =>
                                      i === idx ? { ...s, source: nextSource, filterValue: defaultVal } : s,
                                    );
                                    setConfig((p) => ({
                                      ...p,
                                      themeConfig: { ...p.themeConfig, homeShelves: next },
                                    }));
                                  }}
                                  className="h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] font-medium text-ink outline-none focus:border-accent cursor-pointer"
                                >
                                  <option value="popular">Popular</option>
                                  <option value="all">All Products</option>
                                  <option value="collection">Curated Collection</option>
                                  <option value="category">Category</option>
                                  <option value="subcategory">Subcategory</option>
                                </select>
                              </div>

                              {/* Dynamic Target Dropdown (Zero Free Text) */}
                              <div className="lg:col-span-3">
                                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-faint">
                                  Target
                                </label>
                                {shelf.source === "collection" ? (
                                  <select
                                    value={shelf.filterValue ?? ""}
                                    onChange={(e) => {
                                      const next = shelves.map((s, i) =>
                                        i === idx ? { ...s, filterValue: e.target.value } : s,
                                      );
                                      setConfig((p) => ({
                                        ...p,
                                        themeConfig: { ...p.themeConfig, homeShelves: next },
                                      }));
                                    }}
                                    className="h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none focus:border-accent cursor-pointer"
                                  >
                                    <option value="">Select a collection...</option>
                                    {config.collections.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.name} ({Array.isArray(c.productIds) ? c.productIds.length : c.productCount} items)
                                      </option>
                                    ))}
                                  </select>
                                ) : shelf.source === "category" ? (
                                  <select
                                    value={shelf.filterValue ?? ""}
                                    onChange={(e) => {
                                      const next = shelves.map((s, i) =>
                                        i === idx ? { ...s, filterValue: e.target.value } : s,
                                      );
                                      setConfig((p) => ({
                                        ...p,
                                        themeConfig: { ...p.themeConfig, homeShelves: next },
                                      }));
                                    }}
                                    className="h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none focus:border-accent cursor-pointer"
                                  >
                                    <option value="">Select catalog category...</option>
                                    {catalogCategoryNames.map((catName) => (
                                      <option key={catName} value={catName}>
                                        {catName}
                                      </option>
                                    ))}
                                  </select>
                                ) : shelf.source === "subcategory" ? (
                                  <select
                                    value={shelf.filterValue ?? ""}
                                    onChange={(e) => {
                                      const next = shelves.map((s, i) =>
                                        i === idx ? { ...s, filterValue: e.target.value } : s,
                                      );
                                      setConfig((p) => ({
                                        ...p,
                                        themeConfig: { ...p.themeConfig, homeShelves: next },
                                      }));
                                    }}
                                    className="h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none focus:border-accent cursor-pointer"
                                  >
                                    <option value="">
                                      {catalogSubcategoryNames.length > 0
                                        ? "Select catalog subcategory..."
                                        : "No subcategories available"}
                                    </option>
                                    {catalogSubcategoryNames.map((scName) => (
                                      <option key={scName} value={scName}>
                                        {scName}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <div className="flex h-9 items-center rounded-xl border border-line bg-surface-muted/70 px-3 text-[12px] text-muted">
                                    Auto-filled from store catalog
                                  </div>
                                )}
                              </div>

                              {/* Max Items + Show/Hide Switch + Delete */}
                              <div className="flex items-end justify-between gap-2 lg:col-span-2 lg:justify-end">
                                <div>
                                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-faint">
                                    Max
                                  </label>
                                  <input
                                    type="number"
                                    min={4}
                                    max={24}
                                    title="Max products in row (4–24)"
                                    value={shelf.itemLimit ?? 12}
                                    onChange={(e) => {
                                      const clamped = Math.max(4, Math.min(24, Number(e.target.value) || 12));
                                      const next = shelves.map((s, i) =>
                                        i === idx ? { ...s, itemLimit: clamped } : s,
                                      );
                                      setConfig((p) => ({
                                        ...p,
                                        themeConfig: { ...p.themeConfig, homeShelves: next },
                                      }));
                                    }}
                                    className="h-9 w-14 rounded-xl border border-line bg-surface px-1.5 text-center font-mono text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
                                  />
                                </div>

                                <div className="flex items-center gap-2 pb-1">
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={isVisible}
                                    aria-label={isVisible ? "Hide shelf" : "Show shelf"}
                                    onClick={() => {
                                      const next = shelves.map((s, i) =>
                                        i === idx ? { ...s, enabled: !isVisible } : s,
                                      );
                                      setConfig((p) => ({
                                        ...p,
                                        themeConfig: { ...p.themeConfig, homeShelves: next },
                                      }));
                                    }}
                                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
                                      isVisible ? "bg-ok" : "bg-line"
                                    }`}
                                  >
                                    <span
                                      className={`inline-block size-5 transform rounded-full bg-surface shadow-xs transition-transform ${
                                        isVisible ? "translate-x-5" : "translate-x-0"
                                      }`}
                                    />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = shelves.filter((_, i) => i !== idx);
                                      setConfig((p) => ({
                                        ...p,
                                        themeConfig: { ...p.themeConfig, homeShelves: next },
                                      }));
                                    }}
                                    title="Remove product shelf"
                                    aria-label="Remove product shelf"
                                    className="inline-flex size-8 items-center justify-center rounded-lg bg-danger-soft text-danger hover:opacity-85 cursor-pointer"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>

                {/* CARD B: EXTRA HOMEPAGE SECTIONS */}
                <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14.5px] font-semibold text-ink">
                          Extra Homepage Sections
                        </h3>
                        <span className="rounded-full bg-info-soft px-2.5 py-0.5 text-[11px] font-semibold text-info tabular-nums">
                          {activeBlocksCount} visible
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] text-muted">
                        Turn storefront sections on or off, rename their heading, and reorder how they appear below your shelves.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { type: "popular_items", title: "Popular Items Showcase", subtitle: "Top-selling & featured products strip" },
                          { type: "collections", title: "Curated Collections Strip", subtitle: "Showcase your custom product collections" },
                          { type: "flash_deals", title: "Flash Deals & Weekly Offers", subtitle: "Discounted items highlight section" },
                          { type: "trust_strip", title: "Store Guarantee & Trust Strip", subtitle: "Delivery, quality & payment badges" },
                          { type: "testimonials", title: "Customer Reviews", subtitle: "Verified shopper feedback cards" },
                          { type: "newsletter", title: "Deal Subscription Box", subtitle: "Collect customer email & WhatsApp" },
                          { type: "brand_marquee", title: "Shop by Brand Showcase", subtitle: "Featured brand tiles grid" },
                        ] as const
                      ).map((preset) => {
                        const exists = config.blocks.some((b) => b.type === preset.type);
                        if (exists) return null;
                        return (
                          <button
                            key={preset.type}
                            type="button"
                            onClick={() =>
                              setConfig((p) => ({
                                ...p,
                                blocks: [
                                  ...p.blocks,
                                  {
                                    id: `blk-${Date.now()}-${preset.type}`,
                                    title: preset.title,
                                    subtitle: preset.subtitle,
                                    type: preset.type,
                                    enabled: true,
                                    itemLimit: 8,
                                  },
                                ],
                              }))
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-xl border border-line bg-surface-muted/60 px-2.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                          >
                            <Plus className="size-3 text-accent" />
                            <span>{preset.title.split(" ").slice(0, 2).join(" ")}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="p-5 space-y-2.5">
                    {config.blocks.map((block, index) => {
                      const showItemCount = ITEM_COUNT_BLOCK_TYPES.has(block.type);
                      const explanation = BLOCK_EXPLANATIONS[block.type] || block.subtitle;
                      return (
                        <div
                          key={block.id}
                          draggable
                          onDragStart={() => setDraggedBlockIdx(index)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (draggedBlockIdx !== null) moveBlock(draggedBlockIdx, index);
                            setDraggedBlockIdx(null);
                          }}
                          onDragEnd={() => setDraggedBlockIdx(null)}
                          className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border px-4 py-3.5 transition ${
                            block.enabled
                              ? "border-line bg-surface hover:border-accent/40"
                              : "border-dashed border-line bg-surface-muted/30 opacity-80"
                          }`}
                        >
                          <div className="flex items-center gap-3 flex-1 min-w-[240px]">
                            <div className="flex items-center gap-1 shrink-0">
                              <GripVertical className="size-4 text-muted cursor-grab" />
                              <div className="flex flex-col gap-0.5">
                                <button
                                  type="button"
                                  disabled={index === 0}
                                  onClick={() => moveBlock(index, index - 1)}
                                  className="inline-flex size-6 items-center justify-center rounded-md border border-line bg-surface-muted text-muted hover:text-ink disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                                  title="Move section up"
                                  aria-label="Move section up"
                                >
                                  <ArrowUp className="size-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={index === config.blocks.length - 1}
                                  onClick={() => moveBlock(index, index + 1)}
                                  className="inline-flex size-6 items-center justify-center rounded-md border border-line bg-surface-muted text-muted hover:text-ink disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                                  title="Move section down"
                                  aria-label="Move section down"
                                >
                                  <ArrowDown className="size-3" />
                                </button>
                              </div>
                            </div>

                            <div className="flex-1 min-w-0 space-y-0.5">
                              <input
                                type="text"
                                value={block.title}
                                onChange={(e) =>
                                  setConfig((p) => ({
                                    ...p,
                                    blocks: p.blocks.map((b) =>
                                      b.id === block.id ? { ...b, title: e.target.value } : b,
                                    ),
                                  }))
                                }
                                className="h-8 w-full max-w-sm rounded-lg border border-transparent bg-transparent px-2 text-[14px] font-semibold text-ink focus:border-line focus:bg-bg outline-none"
                              />
                              <p className="px-2 text-[12px] text-muted">{explanation}</p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3.5">
                            {showItemCount ? (
                              <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted">
                                <span>Items:</span>
                                <input
                                  type="number"
                                  min={2}
                                  max={48}
                                  value={block.itemLimit}
                                  onChange={(e) => {
                                    const val = Math.max(2, Math.min(48, Number(e.target.value) || 8));
                                    setConfig((p) => ({
                                      ...p,
                                      blocks: p.blocks.map((b) =>
                                        b.id === block.id ? { ...b, itemLimit: val } : b,
                                      ),
                                    }));
                                  }}
                                  className="h-8 w-16 rounded-lg border border-line bg-bg px-2 text-center font-mono text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
                                />
                              </div>
                            ) : null}

                            <div className="flex items-center gap-2">
                              <span className="text-[12px] font-semibold text-muted min-w-[44px] text-right">
                                {block.enabled ? "Visible" : "Hidden"}
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={block.enabled}
                                aria-label={block.enabled ? "Hide section" : "Show section"}
                                onClick={() =>
                                  setConfig((p) => ({
                                    ...p,
                                    blocks: p.blocks.map((b) =>
                                      b.id === block.id ? { ...b, enabled: !b.enabled } : b,
                                    ),
                                  }))
                                }
                                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
                                  block.enabled ? "bg-ok" : "bg-line"
                                }`}
                              >
                                <span
                                  className={`inline-block size-5 transform rounded-full bg-surface shadow-xs transition-transform ${
                                    block.enabled ? "translate-x-5" : "translate-x-0"
                                  }`}
                                />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            )}

            {/* CREATE / EDIT COLLECTION MODAL */}
            {collectionModalOpen ? (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[2px]"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setCollectionModalOpen(false);
                }}
              >
                <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
                  <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
                    <div>
                      <h3 className="text-[16px] font-semibold text-ink">
                        {editingCollectionId ? "Edit collection" : "New collection"}
                      </h3>
                      <p className="mt-0.5 text-[12.5px] text-muted">
                        Give your collection a clear name and subtitle for shoppers.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCollectionModalOpen(false)}
                      aria-label="Close collection modal"
                      className="inline-flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                    >
                      <X className="size-4" />
                    </button>
                  </div>

                  <div className="p-5 space-y-4">
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                        Collection name
                      </label>
                      <input
                        type="text"
                        value={colFormName}
                        onChange={(e) => setColFormName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            saveCollectionModal();
                          }
                        }}
                        placeholder="e.g. Weekend Specials, Monsoon Essentials"
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-[13.5px] text-ink outline-none focus:border-accent focus:bg-surface"
                        autoFocus
                      />
                    </div>

                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                        Subtitle <span className="font-normal text-muted">(optional)</span>
                      </label>
                      <input
                        type="text"
                        value={colFormDesc}
                        onChange={(e) => setColFormDesc(e.target.value)}
                        placeholder="e.g. Curated daily picks for your home"
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-surface-muted/40 px-4 py-3">
                      <div>
                        <div className="text-[13px] font-semibold text-ink">Show on storefront</div>
                        <div className="text-[11.5px] text-muted">
                          Make this collection visible to online shoppers.
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={colFormEnabled}
                        aria-label="Show collection on storefront"
                        onClick={() => setColFormEnabled((v) => !v)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
                          colFormEnabled ? "bg-ok" : "bg-line"
                        }`}
                      >
                        <span
                          className={`inline-block size-5 transform rounded-full bg-surface shadow-xs transition-transform ${
                            colFormEnabled ? "translate-x-5" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2.5 border-t border-line bg-surface-muted/35 px-5 py-3.5">
                    <button
                      type="button"
                      onClick={() => setCollectionModalOpen(false)}
                      className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={saveCollectionModal}
                      className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent-btn px-5 text-[13px] font-semibold text-accent-ink shadow-2xs hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="size-3.5" />
                      <span>{editingCollectionId ? "Save changes" : "Create collection"}</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {/* SEARCHABLE PRODUCT PICKER MODAL FOR COLLECTIONS */}
            {pickerCollection ? (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[2px]">
                <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
                  <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
                    <div>
                      <h3 className="text-[16px] font-semibold text-ink">
                        Assign Products &mdash; {pickerCollection.name}
                      </h3>
                      <p className="mt-0.5 text-[12.5px] text-muted">
                        Select catalog products to feature inside this collection ({pickerSelectedIds.length} selected).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPickerCollectionId(null)}
                      aria-label="Close product picker"
                      className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                    >
                      <X className="size-4" />
                    </button>
                  </div>

                  {/* Search + Category Filter */}
                  <div className="flex flex-wrap items-center gap-2.5 border-b border-line bg-surface-muted/40 px-5 py-3">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                      <input
                        type="text"
                        value={pickerSearch}
                        onChange={(e) => setPickerSearch(e.target.value)}
                        placeholder="Search products by name, SKU, or category..."
                        className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <select
                      value={pickerCategoryFilter}
                      onChange={(e) => setPickerCategoryFilter(e.target.value)}
                      className="h-9 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink outline-none focus:border-accent cursor-pointer"
                    >
                      <option value="all">All categories</option>
                      {catalogCategoryNames.map((cn) => (
                        <option key={cn} value={cn}>
                          {cn}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setPickerSelectedIds((prev) =>
                          Array.from(new Set([...prev, ...pickerFilteredItems.map((i) => i.id)])),
                        )
                      }
                      className="h-9 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                    >
                      Select filtered
                    </button>
                    {pickerSelectedIds.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setPickerSelectedIds([])}
                        className="h-9 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-semibold text-danger hover:bg-danger-soft cursor-pointer"
                      >
                        Clear all
                      </button>
                    ) : null}
                  </div>

                  {/* Product List */}
                  <div className="flex-1 overflow-y-auto divide-y divide-line px-5">
                    {pickerFilteredItems.length === 0 ? (
                      <div className="py-12 text-center text-[13px] text-muted">
                        No catalog products match your search.
                      </div>
                    ) : (
                      pickerFilteredItems.map((item) => {
                        const checked = pickerSelectedIds.includes(item.id);
                        return (
                          <label
                            key={item.id}
                            className="flex cursor-pointer items-center justify-between gap-3 py-3 hover:bg-surface-muted/30 px-2 -mx-2 rounded-xl"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  setPickerSelectedIds((prev) =>
                                    e.target.checked
                                      ? Array.from(new Set([...prev, item.id]))
                                      : prev.filter((id) => id !== item.id),
                                  );
                                }}
                                className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                              />
                              <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-bg">
                                {item.image ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={item.image} alt={item.name} className="size-full object-cover" />
                                ) : (
                                  <Package className="size-4 text-muted" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="truncate text-[13.5px] font-semibold text-ink">{item.name}</div>
                                <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                                  <span className="font-mono">{item.sku}</span>
                                  {item.category ? <span>&middot; {item.category}</span> : null}
                                  {item.online_visible === false ? (
                                    <span className="rounded bg-warn-soft px-1.5 py-0.2 text-[10px] font-semibold text-warn">
                                      Hidden online
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                            <div className="num shrink-0 text-[13px] font-semibold text-ink">
                              {item.selling_price_paise != null
                                ? `₹${(item.selling_price_paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                : "—"}
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>

                  {/* Modal Footer */}
                  <div className="flex items-center justify-between gap-3 border-t border-line bg-surface-muted/30 px-5 py-3.5">
                    <span className="text-[12.5px] font-medium text-muted">
                      {pickerSelectedIds.length} {pickerSelectedIds.length === 1 ? "product" : "products"} selected
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPickerCollectionId(null)}
                        className="h-9 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={saveProductPicker}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                      >
                        <Save className="size-3.5" />
                        <span>Save Products</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        );
      })() : null}

      {activeSection === "banners" ? (
        <div className="space-y-5">
          <BannerStudio
            storeId={storeId}
            banners={config.banners as unknown as BannerStudioItem[]}
            displayConfig={resolveBannerDisplayConfig(config.themeConfig)}
            saving={saving}
            onSaveAll={async (nextBanners, nextDisplay, toastMsg) => {
              const next: OnlineStoreConfig = {
                ...configRef.current,
                banners: nextBanners as unknown as OnlineStoreConfig["banners"],
                themeConfig: {
                  ...configRef.current.themeConfig,
                  showBanners: nextDisplay.showBanners,
                  bannerLayout: nextDisplay.bannerLayout,
                  bannerStaticLayout: nextDisplay.bannerStaticLayout,
                  bannerScrollCount: nextDisplay.bannerScrollCount,
                  bannerAutoPlaySeconds: nextDisplay.bannerAutoPlaySeconds,
                  bannerHeight: nextDisplay.bannerHeight,
                  bannerAutoPlay: nextDisplay.bannerAutoPlay,
                  bannerShowArrows: nextDisplay.bannerShowArrows,
                  bannerShowDots: nextDisplay.bannerShowDots,
                },
              };
              await persistConfigImmediately(next, toastMsg || "Storefront banners saved & synced.");
            }}
          />
        </div>
      ) : null}

      {/* SECTION 6: SUBSCRIBERS */}
      {activeSection === "subscribers" ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line p-5">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Mail className="size-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-semibold text-ink">Newsletter &amp; WhatsApp Deal Subscribers</h2>
                  <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                    {config.subscribers.length} total
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                    {config.subscribers.filter((s) => s.status === "active").length} active
                  </span>
                </div>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Customers who subscribed via the storefront newsletter box or manual console entry.
                </p>
              </div>
            </div>
            {config.subscribers.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  const csv = [
                    "Email,Phone,Source,SubscribedOn,Status",
                    ...config.subscribers.map(
                      (s) => `"${s.email}","${s.phone}","${s.source}","${s.subscribedAt}","${s.status}"`
                    ),
                  ].join("\n");
                  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "storefront-subscribers.csv";
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
              >
                Export CSV
              </button>
            ) : null}
          </div>

          <div className="border-b border-line bg-surface-muted/35 p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="email"
                placeholder="Customer email"
                value={newSubEmail}
                onChange={(e) => setNewSubEmail(e.target.value)}
                className="h-10 flex-1 min-w-[200px] rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
              <input
                type="text"
                placeholder="WhatsApp / Mobile"
                value={newSubPhone}
                onChange={(e) => setNewSubPhone(e.target.value)}
                className="h-10 flex-1 min-w-[180px] rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newSubEmail.trim() && !newSubPhone.trim()) {
                    notify.warning("Enter an email or a mobile number, then click Add Subscriber.");
                    return;
                  }
                  const current = Array.isArray(config.subscribers) ? config.subscribers : [];
                  const newSub: SubscriberItem = {
                    id: `sub-${Date.now()}`,
                    email: newSubEmail.trim() || "—",
                    phone: newSubPhone.trim() || "—",
                    source: "Manual Console Entry",
                    subscribedAt: new Date().toISOString().slice(0, 10),
                    status: "active",
                  };
                  const next: OnlineStoreConfig = {
                    ...config,
                    subscribers: [newSub, ...current],
                  };
                  setNewSubEmail("");
                  setNewSubPhone("");
                  void persistConfigImmediately(next, "Subscriber added & saved.");
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <Plus className="size-4" /> Add Subscriber
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-5 py-3">Email</th>
                  <th className="px-4 py-3">WhatsApp / Phone</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Subscribed On</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {config.subscribers.map((sub) => (
                  <tr key={sub.id} className="transition-colors hover:bg-surface-muted/35">
                    <td className="px-5 py-3.5 font-medium text-ink">{sub.email}</td>
                    <td className="px-4 py-3.5 text-muted">{sub.phone}</td>
                    <td className="px-4 py-3.5 text-muted">{sub.source}</td>
                    <td className="px-4 py-3.5 text-muted">{sub.subscribedAt}</td>
                    <td className="px-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => {
                          const next: OnlineStoreConfig = {
                            ...config,
                            subscribers: config.subscribers.map((s) =>
                              s.id === sub.id ? { ...s, status: s.status === "active" ? "unsubscribed" : "active" } : s
                            ),
                          };
                          void persistConfigImmediately(next, "Subscriber status updated.");
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-[11.5px] font-medium capitalize cursor-pointer transition ${
                          sub.status === "active"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300"
                            : "border-line bg-surface-muted text-muted hover:text-ink"
                        }`}
                      >
                        <span className={`size-1.5 rounded-full ${sub.status === "active" ? "bg-emerald-500" : "bg-slate-400"}`} />
                        {sub.status}
                      </button>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          const next: OnlineStoreConfig = {
                            ...config,
                            subscribers: config.subscribers.filter((s) => s.id !== sub.id),
                          };
                          void persistConfigImmediately(next, "Subscriber removed.");
                        }}
                        className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-700 cursor-pointer dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-950/70"
                        title="Remove subscriber"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {config.subscribers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-12 text-center text-muted">
                      No subscribers yet. Customers subscribing from the storefront footer/newsletter box will appear here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* SECTION 12: SHIPPING METHODS, REGISTERED LOCATIONS & DELIVERY SLOTS */}
      {activeSection === "shipping" ? (
        <div className="space-y-5">
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="flex flex-col gap-4 border-b border-line p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <Truck className="size-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-ink">
                      Delivery Availability, Fees &amp; Free Shipping Rules
                    </h2>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    Configure doorstep delivery availability, standard delivery fee, packaging charges, and free delivery thresholds. Delivery promise windows and slots are managed in Time Slots.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void saveAllSettings()}
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Save className="size-3.5" />
                {saving ? "Saving..." : "Save Delivery Settings"}
              </button>
            </div>

            {/* Storewide Delivery Fee Settings */}
            <div className="space-y-4 border-b border-line p-5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Storewide Delivery Charges (Applied at Checkout)
              </h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                  <label className="block text-[12.5px] font-semibold text-ink">Standard Delivery Fee (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={config.shipping.standardDeliveryFee}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        shipping: { ...p.shipping, standardDeliveryFee: Number(e.target.value) || 0 },
                      }))
                    }
                    className="mt-2 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1.5 text-[11.5px] text-muted">Charged if order is below free delivery threshold</p>
                </div>

                <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                  <label className="block text-[12.5px] font-semibold text-ink">Free Delivery Above (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={config.shipping.freeDeliveryAbove}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        shipping: { ...p.shipping, freeDeliveryAbove: Number(e.target.value) || 0 },
                      }))
                    }
                    className="mt-2 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1.5 text-[11.5px] text-muted">Orders above this amount receive free delivery</p>
                </div>

                <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                  <div className="flex items-center justify-between">
                    <label className="text-[12.5px] font-semibold text-ink">Packaging Fee (₹)</label>
                    <input
                      type="checkbox"
                      checked={config.shipping.enablePackagingFee}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          shipping: { ...p.shipping, enablePackagingFee: e.target.checked },
                        }))
                      }
                      className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                    />
                  </div>
                  <input
                    type="number"
                    min="0"
                    disabled={!config.shipping.enablePackagingFee}
                    value={config.shipping.packagingFee}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        shipping: { ...p.shipping, packagingFee: Number(e.target.value) || 0 },
                      }))
                    }
                    className="mt-2 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:opacity-50"
                  />
                  <p className="mt-1.5 text-[11.5px] text-muted">Bag and safety tamper packaging charge</p>
                </div>

                <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                  <label className="block text-[12.5px] font-semibold text-ink">Minimum Order Amount (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={config.shipping.minOrderAmount}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        shipping: { ...p.shipping, minOrderAmount: Number(e.target.value) || 0 },
                        basics: { ...p.basics, minOrderAmount: Number(e.target.value) || 0 },
                      }))
                    }
                    className="mt-2 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1.5 text-[11.5px] text-muted">Cart must reach this subtotal to checkout (0 = any)</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted/40 p-4">
                <div className="text-xs text-muted">
                  <strong className="block text-[13px] text-ink">Delivery Promise &amp; Scheduled Delivery Slots</strong>
                  <span className="mt-0.5 block">
                    Configure Express (Minutes) vs. Multi-Day Estimated Delivery Dates and bookable delivery slots.
                  </span>
                </div>
                <Link
                  href="/online-store/delivery-slots"
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                >
                  Open Delivery Slots
                  <ChevronRight className="size-3.5" />
                </Link>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted/40 p-4">
                <div className="text-xs text-muted">
                  <strong className="block text-[13px] text-ink">Online Order Fulfillment Routing</strong>
                  <span className="mt-0.5 block">
                    Store POS vs. Warehouse Dispatch routing and delivery fleet are configured in Store Settings.
                  </span>
                </div>
                <Link
                  href="/settings#online-routing"
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                >
                  Open Routing
                  <ChevronRight className="size-3.5" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* SECTION 13: STOREFRONT GST & TAX RATES */}
      {activeSection === "taxes" ? (
        <div className="space-y-5">
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="flex flex-col gap-4 border-b border-line p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <Percent className="size-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-ink">Storefront GST &amp; Tax Configuration</h2>
                    <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                      {config.taxSettings.defaultCgstPct + config.taxSettings.defaultSgstPct}% default GST
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                      {config.taxSettings.inclusiveInMrp ? "Inclusive pricing" : "Exclusive pricing"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    Configure CGST &amp; SGST rates, pricing mode (inclusive vs exclusive), and category HSN slabs applied when customers place orders on your storefront.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void saveAllSettings()}
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Save className="size-3.5" />
                {saving ? "Saving..." : "Save GST Settings"}
              </button>
            </div>

            {/* Default GST Calculation Card */}
            <div className="space-y-5 border-b border-line p-5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Default Storefront GST Rates (Applied to Online Orders)
              </h3>

              {/* Quick Slab Presets */}
              <div>
                <span className="text-[12px] font-medium text-muted">Quick Standard GST Presets</span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[
                    { label: "0% GST (Exempt)", cgst: 0, sgst: 0 },
                    { label: "5% GST (2.5% CGST + 2.5% SGST)", cgst: 2.5, sgst: 2.5 },
                    { label: "12% GST (6% CGST + 6% SGST)", cgst: 6, sgst: 6 },
                    { label: "18% GST (9% CGST + 9% SGST)", cgst: 9, sgst: 9 },
                    { label: "28% GST (14% CGST + 14% SGST)", cgst: 14, sgst: 14 },
                  ].map((preset, idx) => {
                    const isSelected =
                      config.taxSettings.defaultCgstPct === preset.cgst &&
                      config.taxSettings.defaultSgstPct === preset.sgst;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() =>
                          setConfig((p) => ({
                            ...p,
                            taxSettings: {
                              ...p.taxSettings,
                              defaultCgstPct: preset.cgst,
                              defaultSgstPct: preset.sgst,
                              defaultIgstPct: preset.cgst + preset.sgst,
                            },
                          }))
                        }
                        className={`rounded-xl border px-3.5 py-2 text-[12.5px] font-medium transition cursor-pointer ${
                          isSelected
                            ? "border-accent bg-accent-soft text-accent font-semibold"
                            : "border-line bg-surface text-ink hover:bg-surface-muted"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom CGST & SGST Inputs */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                  <label className="block text-[12.5px] font-semibold text-ink">CGST Rate (%)</label>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="50"
                      value={config.taxSettings.defaultCgstPct}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          taxSettings: {
                            ...p.taxSettings,
                            defaultCgstPct: Number(e.target.value) || 0,
                            defaultIgstPct: (Number(e.target.value) || 0) + p.taxSettings.defaultSgstPct,
                          },
                        }))
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                    <span className="text-[12.5px] font-semibold text-muted">%</span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-muted">Central Goods &amp; Services Tax</p>
                </div>

                <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                  <label className="block text-[12.5px] font-semibold text-ink">SGST Rate (%)</label>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="50"
                      value={config.taxSettings.defaultSgstPct}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          taxSettings: {
                            ...p.taxSettings,
                            defaultSgstPct: Number(e.target.value) || 0,
                            defaultIgstPct: p.taxSettings.defaultCgstPct + (Number(e.target.value) || 0),
                          },
                        }))
                      }
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                    <span className="text-[12.5px] font-semibold text-muted">%</span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-muted">State Goods &amp; Services Tax</p>
                </div>

                <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                  <label className="block text-[12.5px] font-semibold text-ink">Total Tax Slab</label>
                  <div className="mt-2 flex h-10 items-center rounded-xl border border-line bg-accent-soft px-3.5 text-[13.5px] font-semibold text-accent tabular-nums">
                    {config.taxSettings.defaultCgstPct + config.taxSettings.defaultSgstPct}% Total GST
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-muted">Combined CGST + SGST applied on online cart</p>
                </div>
              </div>

              {/* Pricing Mode: Inclusive vs Exclusive */}
              <div className="space-y-3">
                <span className="block text-[12.5px] font-semibold text-ink">Tax Pricing Mode on Storefront</span>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label
                    className={`flex items-start gap-3 rounded-2xl border p-4 transition cursor-pointer ${
                      config.taxSettings.inclusiveInMrp
                        ? "border-accent bg-accent-soft/60"
                        : "border-line bg-surface-muted/35 hover:bg-surface-muted/60"
                    }`}
                  >
                    <input
                      type="radio"
                      name="inclusiveInMrp"
                      checked={config.taxSettings.inclusiveInMrp}
                      onChange={() =>
                        setConfig((p) => ({
                          ...p,
                          taxSettings: { ...p.taxSettings, inclusiveInMrp: true },
                        }))
                      }
                      className="mt-0.5 size-4 accent-[var(--accent)]"
                    />
                    <div>
                      <div className="text-[13px] font-semibold text-ink">Inclusive of Tax (MRP includes GST)</div>
                      <p className="mt-0.5 text-[12px] text-muted leading-relaxed">
                        Recommended for retail grocery &amp; supermarket stores. Item prices already include CGST &amp; SGST. Tax breakdown is displayed transparently on invoice &amp; receipt.
                      </p>
                    </div>
                  </label>

                  <label
                    className={`flex items-start gap-3 rounded-2xl border p-4 transition cursor-pointer ${
                      !config.taxSettings.inclusiveInMrp
                        ? "border-accent bg-accent-soft/60"
                        : "border-line bg-surface-muted/35 hover:bg-surface-muted/60"
                    }`}
                  >
                    <input
                      type="radio"
                      name="inclusiveInMrp"
                      checked={!config.taxSettings.inclusiveInMrp}
                      onChange={() =>
                        setConfig((p) => ({
                          ...p,
                          taxSettings: { ...p.taxSettings, inclusiveInMrp: false },
                        }))
                      }
                      className="mt-0.5 size-4 accent-[var(--accent)]"
                    />
                    <div>
                      <div className="text-[13px] font-semibold text-ink">Exclusive of Tax (+GST added at checkout)</div>
                      <p className="mt-0.5 text-[12px] text-muted leading-relaxed">
                        Item prices are net. CGST &amp; SGST are calculated and added as an additional line item to the customer bill during cart checkout.
                      </p>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            {/* Category Tax Slabs */}
            <div className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Tax Slabs by HSN Category
                </h3>
                <span className="text-[12px] text-muted">{config.taxRates.length} slab(s) configured</span>
              </div>

              {/* Add Slab Row */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-6 rounded-xl border border-line bg-surface-muted/35 p-3.5">
                <input
                  type="text"
                  placeholder="Slab Name (e.g. Dairy 5%)"
                  value={newTaxName}
                  onChange={(e) => setNewTaxName(e.target.value)}
                  className="h-10 rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15 sm:col-span-2"
                />
                <input
                  type="text"
                  placeholder="HSN (e.g. 0401)"
                  value={newTaxHsn}
                  onChange={(e) => setNewTaxHsn(e.target.value)}
                  className="h-10 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-mono text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
                <input
                  type="number"
                  placeholder="CGST %"
                  value={newTaxCgst}
                  onChange={(e) => setNewTaxCgst(e.target.value)}
                  className="h-10 rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
                <input
                  type="number"
                  placeholder="SGST %"
                  value={newTaxSgst}
                  onChange={(e) => setNewTaxSgst(e.target.value)}
                  className="h-10 rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newTaxName.trim()) return;
                    const cgst = Number(newTaxCgst) || 0;
                    const sgst = Number(newTaxSgst) || 0;
                    const next: OnlineStoreConfig = {
                      ...config,
                      taxRates: [
                        ...config.taxRates,
                        {
                          id: `tax-${Date.now()}`,
                          name: newTaxName.trim(),
                          hsnPrefix: newTaxHsn.trim() || "0000",
                          cgstPct: cgst,
                          sgstPct: sgst,
                          igstPct: cgst + sgst,
                          cessPct: 0,
                          inclusiveInMrp: newTaxInclusive,
                          enabled: true,
                        },
                      ],
                    };
                    setNewTaxName("");
                    setNewTaxHsn("");
                    void persistConfigImmediately(next, "Tax slab added & saved.");
                  }}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent px-3.5 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
                >
                  <Plus className="size-4" /> Add Slab
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      <th className="px-5 py-3">Tax Slab Name</th>
                      <th className="px-4 py-3">HSN Prefix</th>
                      <th className="px-4 py-3">CGST %</th>
                      <th className="px-4 py-3">SGST %</th>
                      <th className="px-4 py-3">Total GST</th>
                      <th className="px-4 py-3">Mode</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-[13px]">
                    {config.taxRates.map((tax) => (
                      <tr key={tax.id} className="transition-colors hover:bg-surface-muted/35">
                        <td className="px-5 py-3.5 font-semibold text-ink">{tax.name}</td>
                        <td className="px-4 py-3.5 font-mono text-muted">{tax.hsnPrefix}</td>
                        <td className="px-4 py-3.5 text-ink tabular-nums">{tax.cgstPct}%</td>
                        <td className="px-4 py-3.5 text-ink tabular-nums">{tax.sgstPct}%</td>
                        <td className="px-4 py-3.5 font-semibold text-accent tabular-nums">{tax.cgstPct + tax.sgstPct}%</td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 text-[11px] font-medium ${
                              tax.inclusiveInMrp
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300"
                                : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-300"
                            }`}
                          >
                            {tax.inclusiveInMrp ? "Inclusive" : "Exclusive"}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              const next: OnlineStoreConfig = {
                                ...config,
                                taxRates: config.taxRates.filter((t) => t.id !== tax.id),
                              };
                              void persistConfigImmediately(next, "Tax slab removed.");
                            }}
                            className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-700 cursor-pointer dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-950/70"
                            title="Delete tax slab"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export default function OnlineStorePage() {
  return <OnlineStoreWorkspace initialSection="settings" />;
}
