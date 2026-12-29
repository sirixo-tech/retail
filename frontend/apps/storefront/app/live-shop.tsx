"use client";

import { formatDateTimeIST, todayDateIST } from "@selfx/types";
import { GoogleOneTapPrompt, GoogleSignInButton } from "@selfx/ui";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Award,
  Ban,
  Bell,
  Bike,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  Copy,
  CreditCard,
  Crown,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Flame,
  Globe,
  Heart,
  HelpCircle,
  Home,
  IndianRupee,
  Info,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  Mic,
  Minus,
  Moon,
  MoreVertical,
  Navigation,
  PackageCheck,
  Phone,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Shirt,
  Star,
  Store,
  Sun,
  Tag,
  Truck,
  User,
  Utensils,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildStorefrontInvoicePdfUrl,
  downloadStorefrontInvoicePdf,
} from "../lib/invoice-actions";
import { useSmartPoll } from "./lib/use-smart-poll";
import {
  sendFirebaseOtp,
  humanizeFirebaseError,
  type FirebaseConfirmationResult,
} from "./lib/firebase-phone";
import { StorefrontAiWidget } from "./storefront-ai-widget";
import { AnalyticsScripts } from "../components/analytics-scripts";
import { StorefrontThemedCatalog } from "./theme-layouts";
import { TryOnStudioModal } from "./components/tryon-studio-modal";
import {
  StorefrontSupportModal,
  type StorefrontHelpFaq,
} from "./components/storefront-support-modal";
import { StorefrontVoiceAgent } from "./components/storefront-voice-agent";
import { DeliveryLocationModal } from "./components/delivery-location-modal";
import { StorefrontNavDock } from "./components/storefront-nav-dock";
import { StorefrontOrdersPage } from "./components/storefront-orders-page";
import { StorefrontFooter } from "./components/storefront-footer";
import {
  formatDriverVehicle,
  getOrderStatusMeta,
  isOrderFinished,
} from "./lib/order-status";
import { resolveContentWidthClass } from "./lib/storefront-appearance";
import {
  countryFlagEmoji,
  formatStorefrontMoney,
  normalizeLanguageCode,
  registerStorefrontCustomTranslations,
  resolveStorefrontCurrency,
  toFallbackLanguageMeta,
  type StorefrontCurrencyMeta,
  type StorefrontLangCode,
  type StorefrontLanguageMeta,
  type StorefrontLocalizationPayload,
} from "./lib/storefront-i18n";
import {
  StorefrontCartView,
  type StorefrontCartQuote,
} from "./components/checkout/storefront-cart-view";
import { StorefrontAddressSheet } from "./components/checkout/storefront-address-sheet";
import { StorefrontAuthGateModal } from "./components/checkout/storefront-auth-gate-modal";
import { StorefrontPaymentOptions } from "./components/checkout/storefront-payment-options";
import { StorefrontPaymentProcessing } from "./components/checkout/storefront-payment-processing";
import { StorefrontPaymentFailed } from "./components/checkout/storefront-payment-failed";
import { CodCountdownModal } from "./components/checkout/cod-countdown-modal";
import {
  authHeaders,
  cancelUnpaidOrderPayment,
  canOrderRequestReturn,
  fetchCustomerLoyalty,
  fetchCustomerMe,
  fetchCustomerReturns,
  fetchPublicCoupons,
  fetchPublicPromotions,
  formatPaise,
  formatReturnReasonLabel,
  getEligibleReturnLinesForOrder,
  getReturnLineStatus,
  getReturnStatusMeta,
  getThemePalette,
  joinCustomerLoyalty,
  logoutStorefrontCustomer,
  makeIdempotencyKey,
  mergeOrderReturns,
  normalizeLoyaltyProfile,
  normalizeReturnPolicy,
  normalizeReturnReasons,
  readCustomerSession,
  readPendingPayment,
  readStoreCart,
  RETURN_REFUND_METHOD_LABELS,
  RETURN_REQUEST_TYPE_LABELS,
  saveActiveStoreSlug,
  submitOrderReturnRequest,
  uploadReturnEvidence,
  writeCustomerSession,
  writePendingPayment,
  writeStoreCart,
  type DeliveryPromiseInfo,
  type GuestDeliveryDetails,
  type PaymentMethodKey,
  type StorefrontAddress,
  type StorefrontCoupon,
  type StorefrontCustomer,
  type StorefrontLoyaltyProfile,
  type StorefrontOrderRecord,
  type StorefrontPublicPromotion,
  type StorefrontReturnPolicy,
  type StorefrontReturnRecord,
} from "./lib/storefront-client";
import {
  DefaultStorefrontTheme,
  type DefaultSubView,
  type DefaultThemeSubcategory,
} from "./components/default-storefront-theme";
import { InstamartProductPeekModal, isMobileViewport } from "./components/instamart-product-peek-modal";
import { OrderCelebrationHero } from "./components/order-celebration-hero";
import {
  AdvancedFiltersModal,
  DEFAULT_ADVANCED_FILTERS,
  countActiveAdvancedFilters,
  type StorefrontAdvancedFilters,
} from "./components/advanced-filters-modal";
import {
  LiveShopCouponsModal,
  LiveShopPaymentModesModal,
  LiveShopProfileEditModal,
  LiveShopReturnsModal,
  LiveShopSavedAddressesModal,
} from "./live-shop-account-modals";
import {
  computeVerificationCode,
  fashionColorsForProduct,
  fashionSizesForProduct,
  fetchProximityCartQuote,
  isFashionProduct,
  isVegetarianItem,
  openTrackingOrder,
  parseItemDetails,
  productImageFor,
  stripEmojis,
  toValidBuyerCoords,
} from "./live-shop-helpers";
import {
  LiveShopFashionPickerModal,
  LiveShopPolicyModal,
  LiveShopSignInModal,
  LiveShopVariantPickerModal,
} from "./live-shop-modals";
import {
  LiveShopDetailedBillModal,
  LiveShopFloatingOverlays,
} from "./live-shop-overlays";
import {
  CART_STORAGE_KEY,
  CUSTOMER_STORAGE_KEY,
  SAVED_ADDRESSES_STORAGE_KEY,
  STORE_STORAGE_KEY,
  type OnlineStoreSettingsPayload,
  type PublicStoreSummary,
  type SavedCustomerAddress,
  type StorefrontProduct,
  type TenantSettingsPayload,
} from "./live-shop-types";

export type { StorefrontProduct, SavedCustomerAddress };
export { computeVerificationCode };

type PublicRecommendationRule = {
  id: string;
  trigger_type: "item" | "category" | "cart_value" | "always";
  trigger_item_id: string | null;
  trigger_category_id: string | null;
  trigger_category_name?: string | null;
  min_cart_paise?: number | null;
  headline?: string | null;
  hide_out_of_stock?: boolean | null;
  rule_kind: "upsell" | "recommended" | "popular";
  suggested_item_ids: string[];
  priority?: number;
  is_active?: boolean;
  channels?: string[] | Record<string, boolean> | null;
};

function isOnlineRuleActive(rule: PublicRecommendationRule): boolean {
  if (rule.is_active === false) return false;
  if (Array.isArray(rule.channels)) {
    return rule.channels.some((c) => String(c).toLowerCase() === "online");
  }
  if (rule.channels && typeof rule.channels === "object") {
    return (rule.channels as Record<string, boolean>).online !== false;
  }
  return true;
}

export function LiveShop({ initialSlug = "" }: { initialSlug?: string } = {}) {
  const [slug, setSlug] = useState(initialSlug);
  const [availableStores, setAvailableStores] = useState<PublicStoreSummary[]>([]);
  const [storeName, setStoreName] = useState("");
  const [storeAddress, setStoreAddress] = useState<string>("");
  const [storeLat, setStoreLat] = useState<number | null>(null);
  const [storeLng, setStoreLng] = useState<number | null>(null);
  const [hours, setHours] = useState<string | null>(null);
  const [openNow, setOpenNow] = useState(true);
  const [availabilityInfo, setAvailabilityInfo] = useState<{
    status_reason?: string;
    closed_message?: string | null;
    next_open_label?: string | null;
    hours_label?: string | null;
    allow_scheduled_orders_when_closed?: boolean;
  } | null>(null);
  const storeNextOpenLabel = availabilityInfo?.next_open_label?.trim() || null;
  const storeHoursLabel = availabilityInfo?.hours_label?.trim() || null;
  const storeClosedMessage = availabilityInfo?.closed_message?.trim() || null;
  const allowScheduledWhenClosed = availabilityInfo?.allow_scheduled_orders_when_closed === true;
  const [onlineSettings, setOnlineSettings] = useState<OnlineStoreSettingsPayload | null>(null);
  const [analyticsConfig, setAnalyticsConfig] = useState<{
    ga4_id?: string | null;
    meta_pixel_id?: string | null;
    gtm_id?: string | null;
  } | null>(null);
  const [popularItemsSettings, setPopularItemsSettings] = useState<{
    show_in_storefront?: boolean;
    show_in_pos?: boolean;
    show_in_kiosk?: boolean;
    title?: string;
    subtitle?: string;
  } | null>(null);
  const [recommendationRules, setRecommendationRules] = useState<PublicRecommendationRule[]>([]);
  const [categoryIdNameMap, setCategoryIdNameMap] = useState<Record<string, string>>({});
  const [tenantSettings, setTenantSettings] = useState<TenantSettingsPayload | null>(null);
  const [storeBrandConfig, setStoreBrandConfig] = useState<{
    powered_by_visible?: boolean | null;
    app_name?: string | null;
  } | null>(null);
  const popularCarouselRef = useRef<HTMLDivElement | null>(null);
  const [items, setItems] = useState<StorefrontProduct[]>([]);
  const [storeCategories, setStoreCategories] = useState<string[]>([]);
  const [categoryCatalog, setCategoryCatalog] = useState<{ name: string; image?: string | null }[]>([]);
  const [subcategoryCatalog, setSubcategoryCatalog] = useState<DefaultThemeSubcategory[]>([]);
  const [defaultSubView, setDefaultSubView] = useState<DefaultSubView>({ kind: "home" });
  const [storeUpiVpa, setStoreUpiVpa] = useState<string>("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [activeCategory, setActiveCategory] = useState("All");
  const [sortBy, setSortBy] = useState<"relevance" | "price_asc" | "price_desc" | "name">("relevance");
  const [query, setQuery] = useState("");
  const [advancedFilters, setAdvancedFilters] = useState<StorefrontAdvancedFilters>(DEFAULT_ADVANCED_FILTERS);
  const [filtersModalOpen, setFiltersModalOpen] = useState(false);
  const [activeBannerIdx, setActiveBannerIdx] = useState(0);
  const [dismissedCartBar, setDismissedCartBar] = useState(false);
  const [message, setMessageState] = useState<string | null>(null);
  const [messageTone, setMessageTone] = useState<"error" | "success" | "info" | null>(null);
  const [loading, setLoading] = useState(true);
  const [darkMode, setDarkMode] = useState(false);

  const setMessage = useCallback(
    (next: string | null, tone: "error" | "success" | "info" | null = null) => {
      setMessageState(next);
      setMessageTone(next ? tone : null);
    },
    [],
  );

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => {
      setMessage(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [message, setMessage]);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("selfx_storefront_dark_mode") === "1") {
        setDarkMode(true);
      }
    } catch {}
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem("selfx_storefront_dark_mode", darkMode ? "1" : "0");
    } catch {}
    document.documentElement.dataset.storefrontTheme = darkMode ? "dark" : "light";
    document.documentElement.classList.toggle("dark", darkMode);
    return () => {
      delete document.documentElement.dataset.storefrontTheme;
      document.documentElement.classList.remove("dark");
    };
  }, [darkMode]);

  // View mode: "catalog" (Image 1) or "checkout" (Image 3)
  const [viewMode, setViewMode] = useState<"catalog" | "checkout">("catalog");

  // Slide-over Cart Drawer (Image 2)
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [quickViewItem, setQuickViewItem] = useState<StorefrontProduct | null>(null);
  const [quickViewSiblings, setQuickViewSiblings] = useState<StorefrontProduct[]>([]);
  const [promotedThemeProduct, setPromotedThemeProduct] = useState<StorefrontProduct | null>(null);
  const [variantModalItem, setVariantModalItem] = useState<{
    parentName: string;
    category?: string | null;
    image?: string | null;
    variants: StorefrontProduct[];
  } | null>(null);
  const [storefrontSelectedVariantId, setStorefrontSelectedVariantId] = useState<string>("");
  const [storefrontVariantQty, setStorefrontVariantQty] = useState<number>(1);
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [voiceDrawerOpen, setVoiceDrawerOpen] = useState(false);
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [aiPublicStatus, setAiPublicStatus] = useState<{
    loaded: boolean;
    storefrontAiReady: boolean;
    voiceAgentReady: boolean;
    supportAiEnabled: boolean;
  }>({
    loaded: false,
    storefrontAiReady: false,
    voiceAgentReady: false,
    supportAiEnabled: false,
  });

  useEffect(() => {
    fetch("/api/v1/public/ai/status", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          body: {
            data?: {
              ready?: boolean;
              ai_ready?: boolean;
              guest_chat_enabled?: boolean;
              storefront_ai_enabled?: boolean;
              voice_agent_enabled?: boolean;
              support_ai_enabled?: boolean;
            };
          } | null,
        ) => {
          const d = body?.data;
          if (!d) {
            setAiPublicStatus((prev) => ({ ...prev, loaded: true }));
            return;
          }
          const ready = Boolean(d.ready ?? d.ai_ready);
          setAiPublicStatus({
            loaded: true,
            storefrontAiReady:
              ready && d.guest_chat_enabled !== false && d.storefront_ai_enabled !== false,
            voiceAgentReady: ready && d.voice_agent_enabled !== false,
            supportAiEnabled: ready && d.support_ai_enabled !== false,
          });
        },
      )
      .catch(() => {
        setAiPublicStatus((prev) => ({ ...prev, loaded: true }));
      });
  }, []);
  const [shopReturnOrder, setShopReturnOrder] = useState<StorefrontOrderRecord | null>(null);
  const [shopReturnRequestType, setShopReturnRequestType] = useState("return_refund");
  const [shopReturnReason, setShopReturnReason] = useState("damaged_item");
  const [shopReturnMethod, setShopReturnMethod] = useState("original_gateway");
  const [shopReturnNotes, setShopReturnNotes] = useState("");
  const [shopReturnQtys, setShopReturnQtys] = useState<Record<string, number>>({});
  const [shopReturnEvidenceUrls, setShopReturnEvidenceUrls] = useState<string[]>([]);
  const [shopUploadingEvidence, setShopUploadingEvidence] = useState(false);
  const [shopSubmittingReturn, setShopSubmittingReturn] = useState(false);
  const [shopReturnFeedback, setShopReturnFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [activePolicyModal, setActivePolicyModal] = useState<"refund" | "privacy" | "terms" | null>(null);
  const [wishlistIds, setWishlistIds] = useState<string[]>([]);
  const [storeLocalization, setStoreLocalization] = useState<StorefrontLocalizationPayload | null>(null);
  const [storeCurrencyRaw, setStoreCurrencyRaw] = useState<StorefrontCurrencyMeta | string | null>(null);
  const [selectedLanguage, setSelectedLanguageState] = useState<StorefrontLangCode>("en");
  const userSelectedLangRef = useRef(false);

  const resolvedCurrency = useMemo<StorefrontCurrencyMeta>(
    () =>
      resolveStorefrontCurrency({
        localization: storeLocalization,
        currency: storeCurrencyRaw,
        online_store_settings: onlineSettings,
        tenant_settings: tenantSettings,
      }),
    [storeLocalization, storeCurrencyRaw, onlineSettings, tenantSettings],
  );

  const availableLanguages = useMemo<StorefrontLanguageMeta[]>(() => {
    if (Array.isArray(storeLocalization?.enabled_languages) && storeLocalization.enabled_languages.length > 0) {
      return storeLocalization.enabled_languages;
    }
    return toFallbackLanguageMeta((onlineSettings?.basics as any)?.enabledLanguages);
  }, [storeLocalization?.enabled_languages, onlineSettings?.basics]);

  const showLanguageSwitcherResolved = useMemo(() => {
    const showPref =
      typeof storeLocalization?.show_language_switcher === "boolean"
        ? storeLocalization.show_language_switcher
        : onlineSettings?.topbarFooter?.showLanguageSwitcher !== false;
    return showPref && availableLanguages.length > 1;
  }, [
    storeLocalization?.show_language_switcher,
    onlineSettings?.topbarFooter?.showLanguageSwitcher,
    availableLanguages.length,
  ]);

  const activeLanguageMeta = useMemo(
    () =>
      availableLanguages.find(
        (l) => normalizeLanguageCode(l.code) === normalizeLanguageCode(selectedLanguage),
      ) ??
      availableLanguages[0] ??
      null,
    [availableLanguages, selectedLanguage],
  );

  const setSelectedLanguage = useCallback((lang: string) => {
    userSelectedLangRef.current = true;
    const code = normalizeLanguageCode(lang);
    setSelectedLanguageState(code);
    try {
      window.localStorage.setItem("selfx_storefront_lang_v1", code);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("selfx_storefront_lang_v1");
      if (saved) {
        userSelectedLangRef.current = true;
        setSelectedLanguageState(normalizeLanguageCode(saved));
      }
    } catch {}
  }, []);

  useEffect(() => {
    const storeDefaultRaw =
      storeLocalization?.default_language ||
      onlineSettings?.basics?.defaultLanguage ||
      availableLanguages.find((l) => l.is_default)?.code ||
      availableLanguages[0]?.code;
    if (!storeDefaultRaw) return;
    const storeDefault = normalizeLanguageCode(storeDefaultRaw);
    const hasStrictEnabled =
      Array.isArray(storeLocalization?.enabled_languages) &&
      storeLocalization.enabled_languages.length > 0;
    const currentIsAllowed = availableLanguages.some(
      (l) => normalizeLanguageCode(l.code) === normalizeLanguageCode(selectedLanguage),
    );
    if (!userSelectedLangRef.current || (hasStrictEnabled && !currentIsAllowed)) {
      setSelectedLanguageState(storeDefault);
    }
  }, [
    storeLocalization?.default_language,
    storeLocalization?.enabled_languages,
    onlineSettings?.basics?.defaultLanguage,
    availableLanguages,
    selectedLanguage,
  ]);

  useEffect(() => {
    if (storeLocalization?.enabled_languages) {
      registerStorefrontCustomTranslations(storeLocalization.enabled_languages);
    }
  }, [storeLocalization?.enabled_languages]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const code = normalizeLanguageCode(activeLanguageMeta?.code || selectedLanguage || "en");
    const dir = activeLanguageMeta?.direction === "rtl" ? "rtl" : "ltr";
    document.documentElement.lang = code;
    document.documentElement.dir = dir;
  }, [activeLanguageMeta, selectedLanguage]);
  const [newsletterEmail, setNewsletterEmail] = useState("");
  const [newsletterSubscribed, setNewsletterSubscribed] = useState(false);
  const [newsletterError, setNewsletterError] = useState<string | null>(null);
  const [newsletterSubmitting, setNewsletterSubmitting] = useState(false);
  const [pincodeStatus, setPincodeStatus] = useState<string | null>(null);
  const [pincodeValid, setPincodeValid] = useState<boolean | null>(null);
  const [pincodeClosedNotice, setPincodeClosedNotice] = useState<string | null>(null);
  const [pincodeChecking, setPincodeChecking] = useState(false);
  const [activePincode, setActivePincode] = useState<string>("");
  const [buyerCoords, setBuyerCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [scheduleOpenTrigger, setScheduleOpenTrigger] = useState<number>(0);
  const [deliveryPopoverOpen, setDeliveryPopoverOpen] = useState(false);
  const [deliverySlot, setDeliverySlot] = useState("");
  const [deliverySlotDate, setDeliverySlotDate] = useState(() => todayDateIST());
  const [selectedLiveSlotId, setSelectedLiveSlotId] = useState<string>("");
  const [liveFulfillmentSlots, setLiveFulfillmentSlots] = useState<
    Array<{
      id: string;
      label: string;
      start_time: string;
      end_time: string;
      max_orders: number;
      remaining_capacity: number;
      is_full: boolean;
      is_cutoff_passed: boolean;
      available: boolean;
    }>
  >([]);
  const [liveSlotClosedReason, setLiveSlotClosedReason] = useState<string | null>(null);
  const [smsOtpEnabled, setSmsOtpEnabled] = useState(false);
  const [activePaymentGateways, setActivePaymentGateways] = useState<string[]>([]);
  const [gatewayStatuses, setGatewayStatuses] = useState<Record<string, string>>({});
  const [gatewayConfigs, setGatewayConfigs] = useState<Record<string, any>>({});
  const [tryOnItem, setTryOnItem] = useState<StorefrontProduct | null>(null);
  const [tryonConfig, setTryonConfig] = useState<{
    enabled: boolean;
    allow_camera_capture?: boolean;
    allow_photo_upload?: boolean;
    allow_avatar_presets?: boolean;
  }>({ enabled: false });
  const [onlineStoreModuleEnabled, setOnlineStoreModuleEnabled] = useState<boolean>(true);
  const [fashionPickerItem, setFashionPickerItem] = useState<StorefrontProduct | null>(null);
  const [pickerSize, setPickerSize] = useState<string>("M");
  const [pickerColor, setPickerColor] = useState<string>("");
  const [pickerQty, setPickerQty] = useState<number>(1);
  const [fashionCartOptions, setFashionCartOptions] = useState<Record<string, { size?: string; color?: string }>>({});
  const [upiUtr, setUpiUtr] = useState<string>("");
  const [upiUtrError, setUpiUtrError] = useState<string | null>(null);
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [paymentTimerSeconds, setPaymentTimerSeconds] = useState(300); // 5 mins countdown (Image 1)
  const [customerAuthMode, setCustomerAuthMode] = useState<"signed_in" | "guest">("guest");
  const [isVerifiedSignIn, setIsVerifiedSignIn] = useState(false);
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpResendCountdown, setOtpResendCountdown] = useState(0);
  const storefrontFirebaseConfirmation = useRef<FirebaseConfirmationResult | null>(null);
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountType: "percentage" | "fixed" | "free_shipping";
    discountValue: number;
  } | null>(null);

  // Checkout form state (Online storefront supports doorstep delivery only)
  const [customerProfileOpen, setCustomerProfileOpen] = useState(false);
  const [profileOrdersSegment, setProfileOrdersSegment] = useState<"all" | "delivery">("all");
  const [orderRatings, setOrderRatings] = useState<Record<string, { food?: number; delivery?: number }>>({});
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  const [profileAddressesOpen, setProfileAddressesOpen] = useState(false);
  const [profileCouponsOpen, setProfileCouponsOpen] = useState(false);
  const [profilePaymentsOpen, setProfilePaymentsOpen] = useState(false);
  const [profileRefundsOpen, setProfileRefundsOpen] = useState(false);
  const [loyaltyProfile, setLoyaltyProfile] = useState<StorefrontLoyaltyProfile | null>(null);
  const [loyaltyExpanded, setLoyaltyExpanded] = useState(false);
  const [joiningLoyalty, setJoiningLoyalty] = useState(false);
  const [customerReturns, setCustomerReturns] = useState<StorefrontReturnRecord[]>([]);
  const [loadingReturns, setLoadingReturns] = useState(false);
  const [returnPolicyFromMe, setReturnPolicyFromMe] = useState<StorefrontReturnPolicy | null>(null);
  const [highlightedReturnId, setHighlightedReturnId] = useState<string | null>(null);
  const fulfillment = "delivery" as const;
  const [payment, setPayment] = useState<string>("cod");
  const [checkoutStep, setCheckoutStep] = useState<"details" | "payment">("details");
  const [savedAddresses, setSavedAddresses] = useState<SavedCustomerAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [isAddressDropdownOpen, setIsAddressDropdownOpen] = useState(false);
  const [isAddingNewAddress, setIsAddingNewAddress] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [newAddressLabel, setNewAddressLabel] = useState<string>("Home");
  const [detailedBillOpen, setDetailedBillOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [locationHydrated, setLocationHydrated] = useState(false);
  const [orderSuccessSummaryOpen, setOrderSuccessSummaryOpen] = useState(false);
  const [orderTrackingStatus, setOrderTrackingStatus] = useState<string>("placed");
  const [refreshingOrderStatus, setRefreshingOrderStatus] = useState(false);

  const activeSavedAddress = useMemo(() => {
    if (savedAddresses.length === 0) return null;
    return savedAddresses.find((a) => a.id === selectedAddressId) || savedAddresses[0];
  }, [savedAddresses, selectedAddressId]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [pincode, setPincode] = useState("");
  const [specialInstructions, setSpecialInstructions] = useState("");
  const [coupon, setCoupon] = useState("");
  const [loyaltyPoints, setLoyaltyPoints] = useState(0);
  const [loyaltyBalance, setLoyaltyBalance] = useState(0);

  // Live Location State (1-Click GPS detection)
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [liveLocationUrl, setLiveLocationUrl] = useState<string | null>(null);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationSuccess, setLocationSuccess] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Confirmed Order & Unified Checkout Flow State
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [desktopPayQr, setDesktopPayQr] = useState<string | null>(null);
  const [storefrontCustomer, setStorefrontCustomer] = useState<StorefrontCustomer | null>(null);
  const [dbAddresses, setDbAddresses] = useState<StorefrontAddress[]>([]);
  const [selectedDbAddressId, setSelectedDbAddressId] = useState<string | null>(null);
  const [guestDetails, setGuestDetails] = useState<GuestDeliveryDetails | null>(null);
  const [publicCoupons, setPublicCoupons] = useState<StorefrontCoupon[]>([]);
  const [publicPromotions, setPublicPromotions] = useState<StorefrontPublicPromotion[]>([]);
  const [appliedCouponCode, setAppliedCouponCode] = useState<string>("");
  const [storeGiftCardsEnabled, setStoreGiftCardsEnabled] = useState<boolean>(true);
  const [appliedGiftCardCode, setAppliedGiftCardCode] = useState<string>("");
  const [appliedGiftCardPin, setAppliedGiftCardPin] = useState<string>("");
  const [cartQuote, setCartQuote] = useState<StorefrontCartQuote | null>(null);
  const [cartQuoteSig, setCartQuoteSig] = useState<string>("");
  const [cartQuoteLoading, setCartQuoteLoading] = useState<boolean>(false);
  const [cartQuoteError, setCartQuoteError] = useState<string | null>(null);
  const [cartQuoteRetryTick, setCartQuoteRetryTick] = useState<number>(0);
  const [useLoyaltyPoints, setUseLoyaltyPoints] = useState<boolean>(false);
  const [gstin, setGstin] = useState<string>("");
  const [cartViewModeSetting, setCartViewModeSetting] = useState<"drawer" | "full_page">("drawer");
  const [hasDeliverySlotsFlag, setHasDeliverySlotsFlag] = useState<boolean>(false);
  const [deliveryPromiseInfo, setDeliveryPromiseInfo] = useState<DeliveryPromiseInfo | null>(null);
  const [addressSheetOpen, setAddressSheetOpen] = useState<boolean>(false);
  const [authGateOpen, setAuthGateOpen] = useState<boolean>(false);
  const [authGateInitialMode, setAuthGateInitialMode] = useState<"login" | "guest">("login");
  const [paymentScreenOpen, setPaymentScreenOpen] = useState<boolean>(false);
  const [openingPaymentScreen, setOpeningPaymentScreen] = useState<boolean>(false);
  const [cartBarBounce, setCartBarBounce] = useState<boolean>(false);
  const [cartDropRipple, setCartDropRipple] = useState<number>(0);

  useEffect(() => {
    const onCartLanded = () => {
      setCartDropRipple((n) => n + 1);
      setCartBarBounce(false);
      window.requestAnimationFrame(() => {
        setCartBarBounce(true);
        window.setTimeout(() => setCartBarBounce(false), 540);
      });
    };
    window.addEventListener("selfx:cart-landed", onCartLanded);
    return () => window.removeEventListener("selfx:cart-landed", onCartLanded);
  }, []);
  const [paymentErrorMsg, setPaymentErrorMsg] = useState<string | null>(null);
  const [codCountdownPending, setCodCountdownPending] = useState<{
    formattedTotal: string;
    addressLabel: string;
    addressPreview: string;
    itemCount: number;
  } | null>(null);
  const [paymentProcessingState, setPaymentProcessingState] = useState<{
    orderId: string;
    orderNumber: string;
    provider: PaymentMethodKey;
    trackingToken: string;
    qrDataUrl?: string | null;
  } | null>(null);
  const [paymentFailedState, setPaymentFailedState] = useState<{
    variant: "failed" | "cancelled";
    reason: string;
    orderNumber?: string | null;
  } | null>(null);
  const [cancellingPayment, setCancellingPayment] = useState<boolean>(false);
  const pendingMapCallbackRef = useRef<
    | ((picked: {
        address: string;
        landmark?: string;
        pincode?: string;
        city?: string;
        latitude?: number | null;
        longitude?: number | null;
      }) => void)
    | null
  >(null);
  const cartLoadedForSlugRef = useRef<string>("");
  const lastCatalogLocationKeyRef = useRef<string>("");

  const activeDbAddress = useMemo(() => {
    if (dbAddresses.length === 0) return null;
    return dbAddresses.find((a) => a.id === selectedDbAddressId) || dbAddresses.find((a) => a.is_default) || dbAddresses[0] || null;
  }, [dbAddresses, selectedDbAddressId]);

  // Hydrate buyerCoords & activePincode whenever the signed-in shopper switches or edits their selected DB address
  useEffect(() => {
    if (!activeDbAddress) return;
    const nextCoords = toValidBuyerCoords(activeDbAddress.latitude, activeDbAddress.longitude);
    setBuyerCoords(nextCoords);
    setLatitude(nextCoords ? nextCoords.lat : null);
    setLongitude(nextCoords ? nextCoords.lng : null);
    const nextPin = (activeDbAddress.pincode || "").trim();
    setActivePincode(nextPin);
    setPincode(nextPin);
  }, [
    activeDbAddress?.id,
    activeDbAddress?.pincode,
    activeDbAddress?.latitude,
    activeDbAddress?.longitude,
  ]);

  // Hydrate buyerCoords & activePincode from guest checkout GPS pin / pincode when not signed in
  useEffect(() => {
    if (storefrontCustomer || !guestDetails) return;
    const nextCoords = toValidBuyerCoords(guestDetails.latitude, guestDetails.longitude);
    setBuyerCoords(nextCoords);
    setLatitude(nextCoords ? nextCoords.lat : null);
    setLongitude(nextCoords ? nextCoords.lng : null);
    const nextPin = (guestDetails.pincode || "").trim();
    setActivePincode(nextPin);
    setPincode(nextPin);
  }, [
    storefrontCustomer,
    guestDetails?.pincode,
    guestDetails?.latitude,
    guestDetails?.longitude,
  ]);

  const resolvedDeliveryPincode = useMemo(() => {
    if (storefrontCustomer && activeDbAddress?.pincode) {
      return activeDbAddress.pincode.trim();
    }
    if (!storefrontCustomer && guestDetails?.pincode) {
      return guestDetails.pincode.trim();
    }
    return activePincode.trim();
  }, [storefrontCustomer, activeDbAddress?.pincode, guestDetails?.pincode, activePincode]);

  const resolvedDeliveryCoords = useMemo(() => {
    if (buyerCoords) return buyerCoords;
    if (storefrontCustomer) {
      return toValidBuyerCoords(activeDbAddress?.latitude, activeDbAddress?.longitude);
    }
    return (
      toValidBuyerCoords(guestDetails?.latitude, guestDetails?.longitude) ??
      toValidBuyerCoords(latitude, longitude)
    );
  }, [
    buyerCoords,
    storefrontCustomer,
    activeDbAddress?.latitude,
    activeDbAddress?.longitude,
    guestDetails?.latitude,
    guestDetails?.longitude,
    latitude,
    longitude,
  ]);

  // Location-Aware Catalog Stock & City Availability Refresh (Batch M6):
  // Re-fetch /items AND /stores/{slug} with ?pincode=...&lat=...&lng=... whenever the shopper sets
  // a pincode, saved address, or GPS pin so stock AND open/closed availability reflect their city.
  useEffect(() => {
    if (!slug) return;
    const pin = activePincode.trim();
    const coords = buyerCoords;
    if (!pin && !coords) return;

    const locationKey = `${slug}::${pin}::${coords ? `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}` : ""}`;
    if (lastCatalogLocationKeyRef.current === locationKey) return;
    lastCatalogLocationKeyRef.current = locationKey;

    const controller = new AbortController();
    const params = new URLSearchParams();
    if (pin) params.set("pincode", pin);
    if (coords) {
      params.set("lat", String(coords.lat));
      params.set("lng", String(coords.lng));
    }

    const qs = params.toString();
    void Promise.all([
      fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/items?${qs}`, {
        cache: "no-store",
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
      fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}?${qs}`, {
        cache: "no-store",
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
      .then(([iData, sData]) => {
        if (controller.signal.aborted) return;
        if (Array.isArray(iData?.data)) {
          setItems(iData.data as StorefrontProduct[]);
        }
        const d = sData?.data;
        if (d) {
          const avail = d.availability ?? null;
          const resolvedOpenNow =
            typeof d.open_now === "boolean"
              ? d.open_now
              : typeof avail?.open_now === "boolean"
                ? avail.open_now
                : true;
          setOpenNow(resolvedOpenNow);
          const resolvedNextOpenLabel =
            (typeof avail?.next_open_label === "string" && avail.next_open_label.trim()) ||
            (typeof d.next_open_label === "string" && d.next_open_label.trim()) ||
            null;
          const resolvedHoursLabel =
            (typeof avail?.hours_label === "string" && avail.hours_label.trim()) ||
            (typeof d.hours_label === "string" && d.hours_label.trim()) ||
            null;
          const resolvedClosedMessage =
            (typeof avail?.closed_message === "string" && avail.closed_message.trim()) ||
            (typeof d.closed_message === "string" && d.closed_message.trim()) ||
            null;
          const resolvedAllowScheduledWhenClosed =
            avail?.allow_scheduled_orders_when_closed === true ||
            d.allow_scheduled_orders_when_closed === true;
          setAvailabilityInfo({
            status_reason: avail?.status_reason,
            closed_message: resolvedClosedMessage,
            next_open_label: resolvedNextOpenLabel,
            hours_label: resolvedHoursLabel,
            allow_scheduled_orders_when_closed: resolvedAllowScheduledWhenClosed,
          });
          if (typeof d.gift_cards_enabled === "boolean") {
            setStoreGiftCardsEnabled(d.gift_cards_enabled);
          }
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && lastCatalogLocationKeyRef.current === locationKey) {
          lastCatalogLocationKeyRef.current = "";
        }
      });

    return () => {
      controller.abort();
    };
  }, [slug, activePincode, buyerCoords]);

  const [downloadingInvoiceKey, setDownloadingInvoiceKey] = useState<string | null>(null);
  const [orderConfirmed, setOrderConfirmed] = useState<{
    id?: string;
    number: string;
    invoiceNumber?: string | null;
    totalPaise: number;
    giftCardDiscountPaise?: number | null;
    payableTotalPaise?: number | null;
    subtotalPaise?: number | null;
    deliveryFeePaise?: number | null;
    packagingFeePaise?: number | null;
    discountPaise?: number | null;
    taxPaise?: number | null;
    cgstPaise?: number | null;
    sgstPaise?: number | null;
    igstPaise?: number | null;
    cgstPct?: number | null;
    sgstPct?: number | null;
    taxInclusive?: boolean | null;
    paymentStatus?: string | null;
    couponCode?: string | null;
    customerName?: string | null;
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerGstin?: string | null;
    fulfillment: string;
    payment: string;
    deliverySlot?: string | null;
    estimatedDeliveryLabel?: string | null;
    estimatedDeliveryDate?: string | null;
    estimatedDeliveryNote?: string | null;
    trackingToken?: string | null;
    pickupQr?: string | null;
    qrDataUrl?: string | null;
    deliveryOtp?: string | null;
    address?: string | null;
    liveLocationUrl?: string | null;
    tokenNumber?: number | string | null;
    itemsCount?: number | null;
    createdAt?: string | null;
    storeName?: string | null;
    items?: Array<{ id: string; name: string; count: number; lineTotalPaise: number; unitPricePaise?: number }>;
  } | null>(null);

  const orderConfirmHistoryPushedRef = useRef(false);

  const exitOrderConfirmation = useCallback(() => {
    orderConfirmHistoryPushedRef.current = false;
    setOrderConfirmed(null);
    setViewMode("catalog");
    if (typeof window !== "undefined") {
      try {
        if ((window.history.state as { selfxOrderConfirmed?: boolean } | null)?.selfxOrderConfirmed) {
          window.history.replaceState({}, document.title, window.location.href);
        }
      } catch {
        // ignore restricted history environments
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (orderConfirmed && !orderConfirmHistoryPushedRef.current) {
      orderConfirmHistoryPushedRef.current = true;
      try {
        window.history.pushState({ selfxOrderConfirmed: true }, "", window.location.href);
      } catch {
        // ignore restricted history environments
      }
    } else if (!orderConfirmed) {
      orderConfirmHistoryPushedRef.current = false;
    }
  }, [orderConfirmed]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOrderConfirmPopState = () => {
      if (orderConfirmed) {
        orderConfirmHistoryPushedRef.current = false;
        setOrderConfirmed(null);
        setViewMode("catalog");
      }
    };
    window.addEventListener("popstate", handleOrderConfirmPopState);
    return () => window.removeEventListener("popstate", handleOrderConfirmPopState);
  }, [orderConfirmed]);

  const buildTrackOrderHref = useCallback(
    (orderRef: { number?: string | null; tracking_token?: string | null; trackingToken?: string | null } | null | undefined) => {
      if (!orderRef?.number) return "/track";
      const token = (orderRef.tracking_token || orderRef.trackingToken || "").trim();
      return token
        ? `/track?number=${encodeURIComponent(orderRef.number)}&token=${encodeURIComponent(token)}`
        : `/track?number=${encodeURIComponent(orderRef.number)}`;
    },
    [],
  );

  const returnPolicy = useMemo(
    () => normalizeReturnPolicy(returnPolicyFromMe ?? onlineSettings?.returns),
    [returnPolicyFromMe, onlineSettings?.returns],
  );
  const returnsEnabled = returnPolicy.enabled === true;

  const openReturnsCount = useMemo(
    () =>
      customerReturns.filter(
        (r) =>
          !["refunded", "closed", "completed", "rejected", "declined", "cancelled"].includes(
            String(r.status || "").toLowerCase(),
          ),
      ).length,
    [customerReturns],
  );

  const effectiveLoyaltyProfile = useMemo<StorefrontLoyaltyProfile | null>(() => {
    if (loyaltyProfile) return loyaltyProfile;
    if (onlineSettings?.loyalty?.enabled === true && onlineSettings?.loyalty?.onlineEnabled !== false) {
      return normalizeLoyaltyProfile(
        { enabled: true, enrolled: loyaltyBalance > 0, points: loyaltyBalance },
        onlineSettings.loyalty,
        onlineSettings?.basics?.storeName || storeName || "Online Store",
      );
    }
    return null;
  }, [loyaltyProfile, onlineSettings?.loyalty, onlineSettings?.basics?.storeName, storeName, loyaltyBalance]);

  const refreshCustomerLoyalty = useCallback(
    async (targetSlug?: string) => {
      const activeSlug = targetSlug || slug;
      if (!activeSlug) return;
      const prof = await fetchCustomerLoyalty(
        activeSlug,
        onlineSettings?.loyalty,
        onlineSettings?.basics?.storeName || storeName || "Online Store",
      );
      if (prof) {
        setLoyaltyProfile(prof);
        setLoyaltyBalance(prof.enrolled ? prof.points : 0);
      }
    },
    [slug, onlineSettings?.loyalty, onlineSettings?.basics?.storeName, storeName],
  );

  const refreshCustomerReturns = useCallback(
    async (targetSlug?: string, custPhone?: string) => {
      const activeSlug = targetSlug || slug;
      if (!activeSlug) return;
      setLoadingReturns(true);
      try {
        const list = await fetchCustomerReturns(activeSlug, custPhone ?? storefrontCustomer?.phone ?? phone);
        setCustomerReturns(list);
      } finally {
        setLoadingReturns(false);
      }
    },
    [slug, storefrontCustomer?.phone, phone],
  );

  const handleJoinLoyalty = useCallback(async () => {
    if (!slug || joiningLoyalty) return;
    setJoiningLoyalty(true);
    try {
      const res = await joinCustomerLoyalty(
        slug,
        onlineSettings?.loyalty,
        onlineSettings?.basics?.storeName || storeName || "Online Store",
      );
      setLoyaltyProfile(res.profile);
      setLoyaltyBalance(res.profile.points);
      setStorefrontCustomer((prev) => (prev ? { ...prev, loyalty_points: res.profile.points } : prev));
      setMessage(res.message, "success");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not join the loyalty program right now.", "error");
    } finally {
      setJoiningLoyalty(false);
    }
  }, [slug, joiningLoyalty, onlineSettings?.loyalty, onlineSettings?.basics?.storeName, storeName, setMessage]);

  const openReturnModalForOrder = useCallback(
    (ord: StorefrontOrderRecord) => {
      const { lineStatusByItemId } = getEligibleReturnLinesForOrder(ord, customerReturns, returnPolicy);
      const initial: Record<string, number> = {};
      for (const l of ord.lines || []) {
        const sid = String(l.store_item_id || l.id || "");
        if (!sid) continue;
        const st = lineStatusByItemId[sid] ?? getReturnLineStatus(l, ord, returnPolicy);
        initial[sid] = st.eligible ? st.remainingQty : 0;
      }
      const isCodOrder = ["cod", "cash", "pay_at_store"].includes(String(ord.payment_method || "").toLowerCase());
      const allowedMethods = returnPolicy.allowedRefundMethods.filter((m) => !(isCodOrder && m === "original_gateway"));
      const reasonOptions = normalizeReturnReasons(returnPolicy.reasons);
      setShopReturnQtys(initial);
      setShopReturnRequestType(returnPolicy.allowedRequestTypes[0] || "return_refund");
      setShopReturnMethod(allowedMethods[0] || "upi");
      setShopReturnReason(reasonOptions[0]?.code || "damaged_item");
      setShopReturnNotes("");
      setShopReturnEvidenceUrls([]);
      setShopReturnFeedback(null);
      setShopReturnOrder(ord);
    },
    [customerReturns, returnPolicy],
  );

  // Hydrate authenticated loyalty profile & returns whenever verified sign-in changes
  useEffect(() => {
    if (!slug || (!isVerifiedSignIn && !storefrontCustomer)) return;
    void refreshCustomerLoyalty(slug);
    void refreshCustomerReturns(slug, storefrontCustomer?.phone || phone);
  }, [slug, isVerifiedSignIn, storefrontCustomer, refreshCustomerLoyalty, refreshCustomerReturns, phone]);

  // Hydrate saved cart & customer session

  useEffect(() => {
    try {
      const savedCart = window.localStorage.getItem(CART_STORAGE_KEY);
      if (savedCart) setQty(JSON.parse(savedCart) as Record<string, number>);

      const savedAddrsRaw = window.localStorage.getItem(SAVED_ADDRESSES_STORAGE_KEY);
      let parsedAddrs: SavedCustomerAddress[] = [];
      if (savedAddrsRaw) {
        try {
          parsedAddrs = JSON.parse(savedAddrsRaw);
          if (Array.isArray(parsedAddrs) && parsedAddrs.length > 0) {
            setSavedAddresses(parsedAddrs);
            const def = parsedAddrs.find((a) => a.isDefault) || parsedAddrs[0];
            setSelectedAddressId(def.id);
            if (def.name) setName(def.name);
            if (def.phone) setPhone(def.phone);
            if (def.address) setAddress(def.address);
            if (def.landmark) setLandmark(def.landmark);
            if (def.pincode) {
              setPincode(def.pincode);
              setActivePincode(def.pincode);
            }
            const defCoords = toValidBuyerCoords(def.latitude, def.longitude);
            if (defCoords) {
              setLatitude(defCoords.lat);
              setLongitude(defCoords.lng);
              setBuyerCoords(defCoords);
              setLiveLocationUrl(`https://www.google.com/maps?q=${defCoords.lat},${defCoords.lng}`);
              setLocationSuccess(true);
            }
          }
        } catch {
          // ignore
        }
      }

      const savedCust = window.localStorage.getItem(CUSTOMER_STORAGE_KEY);
      if (savedCust) {
        const parsed = JSON.parse(savedCust) as {
          name?: string;
          phone?: string;
          email?: string;
          address?: string;
          landmark?: string;
          pincode?: string;
          latitude?: number;
          longitude?: number;
          verifiedSignIn?: boolean;
        };
        if (parsed.name && !name) setName(parsed.name);
        if (parsed.phone && !phone) setPhone(parsed.phone);
        if (parsed.email) setEmail(parsed.email);
        if (parsed.address && !address) setAddress(parsed.address);
        if (parsed.landmark && !landmark) setLandmark(parsed.landmark);
        if (parsed.pincode && !pincode) {
          setPincode(parsed.pincode);
          if (parsedAddrs.length === 0) setActivePincode(parsed.pincode);
        }
        if (parsed.verifiedSignIn && parsed.phone) {
          setIsVerifiedSignIn(true);
          setCustomerAuthMode("signed_in");
          if (parsedAddrs.length === 0 && parsed.address) {
            const initialAddr: SavedCustomerAddress = {
              id: "addr-init-1",
              label: "Home",
              name: parsed.name || "Customer",
              phone: parsed.phone,
              address: parsed.address,
              landmark: parsed.landmark || "",
              pincode: parsed.pincode || "",
              latitude: parsed.latitude || null,
              longitude: parsed.longitude || null,
              isDefault: true,
            };
            setSavedAddresses([initialAddr]);
            setSelectedAddressId(initialAddr.id);
            window.localStorage.setItem(SAVED_ADDRESSES_STORAGE_KEY, JSON.stringify([initialAddr]));
          }
        }
        const parsedCoords = toValidBuyerCoords(parsed.latitude, parsed.longitude);
        if (parsedCoords && !latitude) {
          setLatitude(parsedCoords.lat);
          setLongitude(parsedCoords.lng);
          setBuyerCoords((prev) => prev ?? parsedCoords);
          setLiveLocationUrl(`https://www.google.com/maps?q=${parsedCoords.lat},${parsedCoords.lng}`);
          setLocationSuccess(true);
        }
      }

      // Restore active guest tracking order across refreshes until delivered (guarded against StrictMode double-fire)
      const savedGuestOrderRaw = window.localStorage.getItem("selfx_guest_active_order");
      if (savedGuestOrderRaw && !initialGuestTrackCheckedRef.current) {
        initialGuestTrackCheckedRef.current = true;
        try {
          const parsedGuestOrder = JSON.parse(savedGuestOrderRaw);
          if (parsedGuestOrder?.number) {
            setActiveTrackingOrder(parsedGuestOrder);
            // Verify latest status with backend immediately
            void fetch("/api/v1/public/orders/track", {
              method: "POST",
              headers: { "Content-Type": "application/json", Accept: "application/json" },
              body: JSON.stringify({ number: parsedGuestOrder.number }),
            })
              .then((res) => (res.ok ? res.json() : null))
              .then((body) => {
                if (body?.data) {
                  const nextActive = openTrackingOrder([body.data]);
                  setActiveTrackingOrder(nextActive);
                  if (!nextActive) {
                    try {
                      window.localStorage.removeItem("selfx_guest_active_order");
                    } catch {}
                  } else {
                    try {
                      window.localStorage.setItem("selfx_guest_active_order", JSON.stringify(nextActive));
                    } catch {}
                  }
                }
              })
              .catch(() => {});
          }
        } catch {
          // ignore
        }
      }

    } catch {
      // ignore
    } finally {
      setLocationHydrated(true);
    }
  }, []);

  // Unified prepaid payment return & live bank verification polling (Images 1 & 2)
  useEffect(() => {
    let stopped = false;
    const confirmPaid = async () => {
      const params = new URLSearchParams(window.location.search);
      const paymentOrderId = params.get("payment_order_id");
      const pending = readPendingPayment();
      const orderId = paymentOrderId || pending?.orderId || null;
      if (!orderId) return;

      const provider: PaymentMethodKey = pending?.provider || "razorpay";
      const orderNum = pending?.orderNumber || params.get("order_number") || "";
      const trackTok =
        pending?.trackingToken ||
        params.get("tracking_token") ||
        params.get("token") ||
        "";

      setConfirmingPayment(true);
      setPaymentProcessingState((prev) =>
        prev && prev.orderId === orderId
          ? prev
          : {
              orderId,
              orderNumber: orderNum,
              provider,
              trackingToken: trackTok,
              qrDataUrl: desktopPayQr,
            },
      );

      try {
        // CRIT-14: Pass tracking_token in both header & body so guest prepaid verification succeeds without 403
        const res = await fetch(`/api/v1/public/orders/${encodeURIComponent(orderId)}/verify-payment`, {
          method: "POST",
          credentials: "include",
          headers: authHeaders({
            "Content-Type": "application/json",
            ...(trackTok ? { "X-Order-Tracking-Token": trackTok } : {}),
          }),
          body: JSON.stringify({
            tracking_token: trackTok || undefined,
          }),
        });
        const paidBody = await res.json().catch(() => null);
        if (stopped) return;

        const status = String(paidBody?.data?.status || "").toLowerCase();
        const isPaid = Boolean(paidBody?.data?.paid || status === "captured");
        const isFailed =
          status === "failed" ||
          status === "cancelled" ||
          status === "expired" ||
          status === "declined";

        if (isFailed) {
          writePendingPayment(null);
          setConfirmingPayment(false);
          setPaymentProcessingState(null);
          setDesktopPayQr(null);
          const url = new URL(window.location.href);
          url.searchParams.delete("payment_order_id");
          url.searchParams.delete("order_number");
          window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
          setPaymentFailedState({
            variant: status === "cancelled" ? "cancelled" : "failed",
            reason:
              paidBody?.data?.failure_reason ||
              paidBody?.error?.message ||
              "Your bank or payment provider could not complete this transaction.",
            orderNumber: paidBody?.data?.number || orderNum || null,
          });
          return;
        }

        if (!isPaid) return;

        writePendingPayment(null);
        const clearSlug = pending?.storeSlug || slug;
        if (clearSlug) writeStoreCart(clearSlug, {});
        setQty({});
        const url = new URL(window.location.href);
        url.searchParams.delete("payment_order_id");
        url.searchParams.delete("order_number");
        window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);

        const retNumber = paidBody?.data?.number || orderNum || "";
        const retTokenMatch = String(retNumber).match(/(\d+)$/);
        setOrderTrackingStatus("placed");
        setOrderSuccessSummaryOpen(false);
        setOrderConfirmed({
          id: orderId,
          number: retNumber,
          invoiceNumber: paidBody?.data?.invoice_number ?? null,
          totalPaise: paidBody?.data?.total_paise ?? pending?.totalPaise ?? 0,
          giftCardDiscountPaise: paidBody?.data?.gift_card_discount_paise ?? null,
          payableTotalPaise:
            typeof paidBody?.data?.payable_total_paise === "number"
              ? paidBody.data.payable_total_paise
              : typeof paidBody?.data?.gift_card_discount_paise === "number"
                ? Math.max(0, (paidBody?.data?.total_paise ?? 0) - paidBody.data.gift_card_discount_paise)
                : null,
          subtotalPaise: paidBody?.data?.subtotal_paise ?? null,
          deliveryFeePaise: paidBody?.data?.delivery_fee_paise ?? null,
          packagingFeePaise: paidBody?.data?.packaging_fee_paise ?? null,
          discountPaise: paidBody?.data?.discount_paise ?? null,
          taxPaise: paidBody?.data?.tax_paise ?? null,
          cgstPaise: paidBody?.data?.cgst_paise ?? null,
          sgstPaise: paidBody?.data?.sgst_paise ?? null,
          igstPaise: paidBody?.data?.igst_paise ?? null,
          paymentStatus: paidBody?.data?.payment_status ?? "captured",
          customerName: paidBody?.data?.customer_name || name || guestDetails?.name || null,
          customerPhone: paidBody?.data?.customer_phone || phone || guestDetails?.phone || null,
          customerEmail: email || guestDetails?.email || null,
          customerGstin: paidBody?.data?.customer_gstin || paidBody?.data?.gstin || gstin.trim() || null,
          fulfillment: "delivery",
          payment: paidBody?.data?.method || provider,
          deliverySlot: paidBody?.data?.delivery_slot ?? null,
          estimatedDeliveryLabel: paidBody?.data?.estimated_delivery_label ?? deliveryPromiseInfo?.estimated_delivery_label ?? null,
          estimatedDeliveryDate: paidBody?.data?.estimated_delivery_date ?? deliveryPromiseInfo?.estimated_delivery_date ?? null,
          estimatedDeliveryNote: paidBody?.data?.estimated_delivery_note ?? null,
          trackingToken: trackTok || null,
          deliveryOtp:
            paidBody?.data?.delivery_otp_hint ||
            paidBody?.data?.delivery_otp ||
            null,
          address: paidBody?.data?.address || activeDbAddress?.full_address || guestDetails?.address || address || null,
          tokenNumber:
            paidBody?.data?.token_number ??
            (retTokenMatch ? parseInt(retTokenMatch[1].slice(-4), 10) || 1 : 1),
          itemsCount: null,
          createdAt: new Date().toISOString(),
          storeName: storeName || "Online Store",
        });
        setConfirmingPayment(false);
        setPaymentProcessingState(null);
        setPaymentScreenOpen(false);
        setCartDrawerOpen(false);
        setDesktopPayQr(null);
        setViewMode("catalog");
        setCheckoutStep("details");
      } catch {
        // Keep polling on transient network blip
      }
    };

    const onReturn = () => {
      if (document.visibilityState === "hidden") return;
      void confirmPaid();
    };
    void confirmPaid();
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void confirmPaid();
    }, 3000);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [slug, desktopPayQr, activeDbAddress, guestDetails, address, deliveryPromiseInfo, storeName]);

  useEffect(() => {
    if (!slug || cartLoadedForSlugRef.current !== slug) return;
    writeStoreCart(slug, qty);
  }, [qty, slug]);

  // Customer Recent Orders, Live Tracking, & Blinkit Bottom Status Bar
  const [customerOrders, setCustomerOrders] = useState<any[]>([]);
  const [activeTrackingOrder, setActiveTrackingOrder] = useState<any | null>(null);
  const initialGuestTrackCheckedRef = useRef(false);
  const [trackingPillMini, setTrackingPillMini] = useState(false);
  const [trackingPillClosing, setTrackingPillClosing] = useState(false);
  const trackingPillRef = useRef<HTMLDivElement>(null);
  const [trackingFlight, setTrackingFlight] = useState<null | {
    left: number;
    top: number;
    width: number;
    height: number;
    toLeft: number;
    toTop: number;
    size: number;
    stage: "start" | "go";
  }>(null);
  const [ordersDrawerOpen, setOrdersDrawerOpen] = useState(false);
  const [ordersPageOpen, setOrdersPageOpen] = useState(false);
  const [loadingOrders, setLoadingOrders] = useState(false);

  // Refresh loyalty & returns when Profile Drawer or Orders Page opens
  useEffect(() => {
    if (!slug || (!customerProfileOpen && !ordersDrawerOpen && !ordersPageOpen) || (!isVerifiedSignIn && !storefrontCustomer)) return;
    void refreshCustomerLoyalty(slug);
    void refreshCustomerReturns(slug, storefrontCustomer?.phone || phone);
  }, [slug, customerProfileOpen, ordersDrawerOpen, ordersPageOpen, isVerifiedSignIn, storefrontCustomer, refreshCustomerLoyalty, refreshCustomerReturns, phone]);

  // Load authenticated customer orders from server (works for OTP & Google sessions alike)
  const refreshCustomerOrders = useCallback(
    async (_custPhone?: string, forceVerified?: boolean) => {
      const verified = forceVerified ?? (isVerifiedSignIn || Boolean(storefrontCustomer));
      if (!verified || !slug) {
        setCustomerOrders([]);
        return;
      }
      setLoadingOrders(true);
      try {
        const res = await fetch(
          `/api/v1/public/stores/${encodeURIComponent(slug)}/customer/orders`,
          {
            credentials: "include",
            headers: authHeaders(),
          },
        );
        if (res.ok) {
          const body = await res.json();
          const list = Array.isArray(body?.data?.orders)
            ? body.data.orders
            : Array.isArray(body?.data)
              ? body.data
              : [];
          setCustomerOrders(list);
          setActiveTrackingOrder(openTrackingOrder(list));
        } else if (res.status === 401) {
          setCustomerOrders([]);
        }
      } catch {
        // ignore
      } finally {
        setLoadingOrders(false);
      }
    },
    [slug, isVerifiedSignIn, storefrontCustomer],
  );

  // Load customer orders whenever verified sign-in state changes
  useEffect(() => {
    if (slug && (isVerifiedSignIn || storefrontCustomer)) {
      void refreshCustomerOrders(undefined, true);
    } else if (!isVerifiedSignIn && !storefrontCustomer) {
      setCustomerOrders([]);
    }
  }, [slug, isVerifiedSignIn, storefrontCustomer, refreshCustomerOrders]);

  // Resend OTP countdown interval (Industry-standard 30s cooldown)
  useEffect(() => {
    if (otpResendCountdown <= 0) return;
    const interval = setInterval(() => {
      setOtpResendCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [otpResendCountdown]);

  const handleEditPhone = () => {
    setOtpRequested(false);
    setOtpCode("");
    setOtpError(null);
    if (storefrontFirebaseConfirmation.current) {
      storefrontFirebaseConfirmation.current.clear();
      storefrontFirebaseConfirmation.current = null;
    }
  };

  const handleRequestOtp = async () => {
    const cleanPhone = phone.replace(/\D/g, "").slice(-10);
    if (cleanPhone.length < 10) {
      setOtpError("Please enter a valid 10-digit mobile number.");
      return;
    }
    if (!slug) {
      setOtpError("Store context is missing. Please reload the store page.");
      return;
    }
    setOtpLoading(true);
    setOtpError(null);
    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/otp`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ phone: cleanPhone }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOtpError(
          body?.error?.message ||
            body?.message ||
            "SMS OTP service is not configured by Super Admin yet. Please use Guest Checkout or contact store support.",
        );
        return;
      }

      if (body?.data?.status === "firebase" && body.data.firebase?.active) {
        try {
          storefrontFirebaseConfirmation.current = await sendFirebaseOtp(
            body.data.firebase,
            cleanPhone,
            "storefront-recaptcha"
          );
          setOtpRequested(true);
          setOtpResendCountdown(30);
          return;
        } catch (fbErr: any) {
          setOtpError(humanizeFirebaseError(fbErr));
          return;
        }
      }

      setOtpRequested(true);
      setOtpResendCountdown(30);
    } catch {
      setOtpError("Could not send OTP right now. Please try again.");
    } finally {
      setOtpLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    const cleanPhone = phone.replace(/\D/g, "").slice(-10);
    const cleanOtp = otpCode.replace(/\D/g, "").slice(0, 6);
    if (cleanPhone.length < 10 || cleanOtp.length < 6) {
      setOtpError("Please enter the 6-digit OTP sent to your mobile.");
      return;
    }
    if (!slug) {
      setOtpError("Store context is missing. Please reload the store page.");
      return;
    }
    setOtpLoading(true);
    setOtpError(null);
    try {
      let body: any = null;
      if (storefrontFirebaseConfirmation.current) {
        let idToken = "";
        try {
          const res = await storefrontFirebaseConfirmation.current.confirm(cleanOtp);
          idToken = res.idToken;
        } catch (fbErr: any) {
          setOtpError(humanizeFirebaseError(fbErr));
          return;
        }
        const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/otp/verify`, {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ phone: cleanPhone, id_token: idToken }),
        });
        body = await res.json().catch(() => ({}));
        if (!res.ok) {
          setOtpError(body?.error?.message || body?.message || "Invalid or expired Firebase verification.");
          return;
        }
      } else {
        const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/otp/verify`, {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ phone: cleanPhone, code: cleanOtp, otp: cleanOtp }),
        });
        body = await res.json().catch(() => ({}));
        if (!res.ok) {
          setOtpError(body?.error?.message || body?.message || "Invalid or expired OTP code.");
          return;
        }
      }

      const profile = body?.data || {};
      const resolvedCustomer: StorefrontCustomer = profile.customer || {
        id: profile.customer_id || "",
        name: profile.customer_name || name || "",
        phone: cleanPhone,
        email: profile.email || email || "",
        gstin: profile.gstin || "",
        loyalty_points: Number(profile.loyalty_points ?? 0),
        google_linked: false,
      };
      const serverAddrs: StorefrontAddress[] = Array.isArray(profile.addresses) ? profile.addresses : [];
      const token = String(profile.customer_session_token || "");

      if (token) {
        writeCustomerSession({ token, customer: resolvedCustomer, addresses: serverAddrs, slug });
      }
      setStorefrontCustomer(resolvedCustomer);
      setDbAddresses(serverAddrs);
      const defAddr = serverAddrs.find((a) => a.is_default) || serverAddrs[0] || null;
      if (defAddr) {
        setSelectedDbAddressId(defAddr.id);
        setAddress(defAddr.full_address);
        setLandmark(defAddr.landmark || "");
        setPincode(defAddr.pincode || "");
      } else {
        if (profile.address && !address) setAddress(profile.address);
        if (profile.pincode && !pincode) setPincode(profile.pincode);
        if (profile.pincode && !activePincode) setActivePincode(profile.pincode);
      }
      if (resolvedCustomer.name) setName(resolvedCustomer.name);
      if (resolvedCustomer.phone) setPhone(resolvedCustomer.phone);
      if (resolvedCustomer.email) setEmail(resolvedCustomer.email);
      if (resolvedCustomer.gstin) setGstin(resolvedCustomer.gstin);
      setLoyaltyBalance(Number(resolvedCustomer.loyalty_points ?? 0));

      setIsVerifiedSignIn(true);
      setCustomerAuthMode("signed_in");
      setOtpRequested(false);
      setOtpCode("");
      setOtpResendCountdown(0);
      void refreshCustomerOrders(cleanPhone, true);
      setLoginModalOpen(false);
      setMessage("Signed in with mobile OTP! Your saved addresses and order history are unlocked.");
    } catch {
      setOtpError("Failed to verify OTP. Please try again.");
    } finally {
      setOtpLoading(false);
    }
  };

  const handleGoogleCustomerSuccess = (payload: any) => {
    const resolvedCustomer: StorefrontCustomer = payload?.customer || {
      id: payload?.customer_id || "",
      name: String(payload?.customer_name || payload?.name || name || "Customer").trim(),
      phone: String(payload?.phone || phone || "").trim(),
      email: String(payload?.email || email || "").trim(),
      gstin: String(payload?.gstin || "").trim(),
      loyalty_points: Number(payload?.loyalty_points ?? 0),
      google_linked: true,
    };
    const serverAddrs: StorefrontAddress[] = Array.isArray(payload?.addresses) ? payload.addresses : [];
    const token = String(payload?.customer_session_token || "");
    if (token) {
      writeCustomerSession({ token, customer: resolvedCustomer, addresses: serverAddrs, slug });
    }
    setStorefrontCustomer(resolvedCustomer);
    setDbAddresses(serverAddrs);
    const defAddr = serverAddrs.find((a) => a.is_default) || serverAddrs[0] || null;
    if (defAddr) {
      setSelectedDbAddressId(defAddr.id);
      setAddress(defAddr.full_address);
      setLandmark(defAddr.landmark || "");
      setPincode(defAddr.pincode || "");
    }
    if (resolvedCustomer.name) setName(resolvedCustomer.name);
    if (resolvedCustomer.email) setEmail(resolvedCustomer.email);
    if (resolvedCustomer.phone) setPhone(resolvedCustomer.phone);
    if (resolvedCustomer.gstin) setGstin(resolvedCustomer.gstin);
    setLoyaltyBalance(Number(resolvedCustomer.loyalty_points ?? 0));
    setIsVerifiedSignIn(true);
    setCustomerAuthMode("signed_in");
    setLoginModalOpen(false);
    void refreshCustomerOrders(resolvedCustomer.phone, true);
    setMessage(`Signed in as ${resolvedCustomer.name} with Google!`);
  };

  const handleSignOutCustomer = () => {
    if (slug) void logoutStorefrontCustomer(slug);
    setStorefrontCustomer(null);
    setDbAddresses([]);
    setSelectedDbAddressId(null);
    setActivePincode("");
    setBuyerCoords(null);
    setLatitude(null);
    setLongitude(null);
    setIsVerifiedSignIn(false);
    setCustomerAuthMode("guest");
    setCustomerOrders([]);
    setLoyaltyBalance(0);
    setLoyaltyProfile(null);
    setLoyaltyExpanded(false);
    setCustomerReturns([]);
    setReturnPolicyFromMe(null);
    setProfileRefundsOpen(false);
    setShopReturnOrder(null);
    setUseLoyaltyPoints(false);
    setOtpRequested(false);
    setOtpCode("");
    setIsAddressDropdownOpen(false);
    setIsAddingNewAddress(false);
  };

  const handleRateOrder = async (
    ord: any,
    stars: number,
    type: "food" | "delivery" = "food",
  ) => {
    const orderNumber = String(ord?.number || ord?.id || "");
    const orderRef = String(ord?.id || ord?.number || "");
    if (!slug || !orderRef || stars < 1 || stars > 5) return;

    const prevEntry = orderRatings[orderNumber] || { food: 0, delivery: 0 };
    setOrderRatings((curr) => ({
      ...curr,
      [orderNumber]: { ...(curr[orderNumber] || { food: 0, delivery: 0 }), [type]: stars },
    }));

    try {
      const xsrfCookie =
        typeof document !== "undefined"
          ? document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))
          : undefined;
      const xsrfToken = xsrfCookie ? decodeURIComponent(xsrfCookie.slice("XSRF-TOKEN=".length)) : "";
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderRef)}/feedback`,
        {
          method: "POST",
          credentials: "include",
          headers: authHeaders({
            "Content-Type": "application/json",
            ...(xsrfToken ? { "X-XSRF-TOKEN": xsrfToken } : {}),
          }),
          body: JSON.stringify(
            type === "delivery"
              ? {
                  delivery_rating: stars,
                  ...((prevEntry.food ?? 0) > 0 ? { rating: prevEntry.food } : {}),
                  tags: ["Delivery Rating"],
                }
              : {
                  rating: stars,
                  ...((prevEntry.delivery ?? 0) > 0 ? { delivery_rating: prevEntry.delivery } : {}),
                  tags: ["Order Quality"],
                },
          ),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setOrderRatings((curr) => ({ ...curr, [orderNumber]: prevEntry }));
        setMessage(body?.error?.message || body?.message || "Could not submit your order rating.", "error");
        return;
      }
      const savedFeedback = {
        id: body?.data?.id,
        rating: Number(body?.data?.rating ?? (type === "food" ? stars : prevEntry.food || stars)),
        delivery_rating:
          body?.data?.delivery_rating != null
            ? Number(body.data.delivery_rating)
            : type === "delivery"
              ? stars
              : prevEntry.delivery || null,
        tags: Array.isArray(body?.data?.tags)
          ? body.data.tags
          : [type === "delivery" ? "Delivery Rating" : "Order Quality"],
        comment: typeof body?.data?.comment === "string" ? body.data.comment : null,
        created_at: body?.data?.created_at ?? null,
        updated_at: body?.data?.updated_at ?? null,
      };
      setCustomerOrders((prev) =>
        prev.map((o) =>
          String(o?.id || o?.number || "") === orderRef || String(o?.number || "") === orderNumber
            ? { ...o, delivery_rating: savedFeedback }
            : o,
        ),
      );
      setMessage("Thank you for rating your order!", "success");
    } catch {
      setOrderRatings((curr) => ({ ...curr, [orderNumber]: prevEntry }));
      setMessage("Network error while saving your rating. Please retry.", "error");
    }
  };

  const handleReorder = (ord: any) => {
    if (!ord.lines || !Array.isArray(ord.lines)) return;
    const newQty = { ...qty };
    let addedCount = 0;
    ord.lines.forEach((line: any) => {
      const lineName = (line.name || "").toLowerCase().trim();
      const item = items.find(
        (i) =>
          i.id === line.store_item_id ||
          (i.sku && i.sku.toLowerCase() === lineName) ||
          i.name.toLowerCase().trim() === lineName
      );
      if (item && item.is_available !== false && item.in_stock !== false) {
        const desired = (newQty[item.id] || 0) + (Number(line.qty) || 1);
        const cap = typeof item.on_hand === "number" ? Math.floor(item.on_hand) : desired;
        if (cap > 0) {
          newQty[item.id] = Math.min(desired, cap);
          addedCount++;
        }
      }
    });
    if (addedCount > 0) {
      setQty(newQty);
      setCustomerProfileOpen(false);
      setOrdersDrawerOpen(false);
      setOrdersPageOpen(false);
      setCartDrawerOpen(true);
      setMessage(`Reordered ${addedCount} item(s) from order #${ord.number}!`);
    } else {
      setMessage(`Items from order #${ord.number} could not be found in active inventory.`);
    }
  };

  const handleCancelOrder = useCallback(
    async (ord: any) => {
      if (!slug || !ord) return;
      const orderRef = String(ord.id || ord.number || "");
      if (!orderRef) return;
      await cancelUnpaidOrderPayment(
        slug,
        orderRef,
        String(ord.tracking_token || ""),
        "Order cancelled by customer",
      );
      await refreshCustomerOrders(phone, true);
      setMessage(`Order #${ord.number || orderRef} has been cancelled.`);
    },
    [slug, phone, refreshCustomerOrders],
  );

  const openStandaloneOrdersPage = useCallback(() => {
    setCartDrawerOpen(false);
    setCustomerProfileOpen(false);
    setOrdersDrawerOpen(false);
    setOrderConfirmed(null);
    setViewMode("catalog");
    setOrdersPageOpen(true);
    if (isVerifiedSignIn || storefrontCustomer) {
      void refreshCustomerOrders(phone, true);
      void refreshCustomerReturns(slug, storefrontCustomer?.phone || phone);
    }
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [
    isVerifiedSignIn,
    storefrontCustomer,
    refreshCustomerOrders,
    refreshCustomerReturns,
    phone,
    slug,
  ]);

  const handleSaveProfile = async () => {
    if (slug && storefrontCustomer) {
      try {
        const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/profile`, {
          method: "PUT",
          credentials: "include",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ name: name.trim(), email: email.trim(), gstin: gstin.trim() }),
        });
        if (res.ok) {
          const body = await res.json();
          if (body?.data?.customer) {
            setStorefrontCustomer(body.data.customer);
            const cur = readCustomerSession();
            if (cur) {
              writeCustomerSession({ ...cur, customer: body.data.customer });
            }
          }
        }
      } catch {
        // non-fatal
      }
    }
    setProfileEditOpen(false);
    setMessage("Profile details updated successfully!");
  };

  // Real-time live polling every 30 seconds for active order updates & rider position (backs off cleanly on 429)
  const trackPollCooldownUntilRef = useRef(0);
  useSmartPoll(
    async (signal) => {
      if (!activeTrackingOrder?.number) return;
      if (Date.now() < trackPollCooldownUntilRef.current) return;
      try {
        const res = await fetch("/api/v1/public/orders/track", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ number: activeTrackingOrder.number }),
          signal,
        });
        if (res.status === 429) {
          trackPollCooldownUntilRef.current = Date.now() + 60_000;
          return;
        }
        if (res.ok) {
          const body = await res.json();
          if (body.data) {
            const nextActive = openTrackingOrder([body.data]);
            setActiveTrackingOrder(nextActive);
            if (!nextActive) {
              try {
                window.localStorage.removeItem("selfx_guest_active_order");
              } catch {}
            } else {
              try {
                window.localStorage.setItem("selfx_guest_active_order", JSON.stringify(nextActive));
              } catch {}
            }
            setCustomerOrders((prev) =>
              prev.map((o) => (o.number === body.data.number ? { ...o, ...body.data } : o)),
            );
          }
        }
      } catch {
        // ignore
      }
    },
    30_000,
    { enabled: Boolean(activeTrackingOrder?.number), immediate: false },
  );

  // Load store data
  const loadStoreBySlug = useCallback(async (targetSlug: string, searchQuery = "") => {
    const cleanSlug = targetSlug.trim();
    if (!cleanSlug) return;
    setLoading(true);

    try {
      const queryParam = searchQuery.trim() ? `?search=${encodeURIComponent(searchQuery.trim())}` : "";
      const [itemsRes, storeRes] = await Promise.all([
        fetch(`/api/v1/public/stores/${encodeURIComponent(cleanSlug)}/items${queryParam}`, { cache: "no-store" }),
        fetch(`/api/v1/public/stores/${encodeURIComponent(cleanSlug)}`, { cache: "no-store" }),
      ]);

      if (itemsRes.ok) {
        const iData = (await itemsRes.json()) as { data: StorefrontProduct[] };
        setItems(Array.isArray(iData.data) ? iData.data : []);
      }

      if (!storeRes.ok) {
        setItems([]);
        setStoreName("");
        setMessage(
          "This store link is not valid. Use the Store URL saved in Online Store settings.",
          "error",
        );
        return;
      }

      if (storeRes.ok) {
        const sData = (await storeRes.json()) as {
          data: {
            name: string;
            slug?: string;
            address_line?: string | null;
            city?: string | null;
            pincode?: string | null;
            lat?: number | null;
            lng?: number | null;
            open: string | null;
            close: string | null;
            open_now: boolean;
            next_open_label?: string | null;
            hours_label?: string | null;
            closed_message?: string | null;
            allow_scheduled_orders_when_closed?: boolean;
            availability?: {
              open_now?: boolean;
              status_reason?: string;
              closed_message?: string | null;
              next_open_label?: string | null;
              hours_label?: string | null;
              allow_scheduled_orders_when_closed?: boolean;
            } | null;
            categories?: string[];
            category_catalog?: { id?: string; name: string; image?: string | null }[];
            subcategory_catalog?: DefaultThemeSubcategory[];
            recommendation_rules?: PublicRecommendationRule[];
            sms_otp_enabled?: boolean;
            gift_cards_enabled?: boolean;
            active_payment_gateways?: string[] | { provider: string }[];
            payment_gateways_status?: Record<string, string>;
            gateway_configs?: Record<string, any>;
            localization?: StorefrontLocalizationPayload | null;
            currency?: StorefrontCurrencyMeta | string | null;
            online_store_settings?: OnlineStoreSettingsPayload | null;
            tenant_settings?: TenantSettingsPayload | null;
            canonical_slug?: string | null;
            resolved_via_alias?: boolean;
            analytics?: {
              ga4_id?: string | null;
              meta_pixel_id?: string | null;
              gtm_id?: string | null;
            } | null;
            ga4_id?: string | null;
            meta_pixel_id?: string | null;
            gtm_id?: string | null;
          };
        };

        const resolvedSlug = sData.data.canonical_slug || sData.data.slug || cleanSlug;
        lastCatalogLocationKeyRef.current = `${resolvedSlug}::::`;
        setSlug(resolvedSlug);
        saveActiveStoreSlug(resolvedSlug);
        if (cartLoadedForSlugRef.current !== resolvedSlug) {
          cartLoadedForSlugRef.current = resolvedSlug;
          setQty(readStoreCart(resolvedSlug));
        }
        setStoreName(sData.data.name);
        setStoreAddress(sData.data.address_line || sData.data.city || "");
        if (sData.data.lat) setStoreLat(sData.data.lat);
        if (sData.data.lng) setStoreLng(sData.data.lng);
        const avail = sData.data.availability ?? null;
        const resolvedOpenNow =
          typeof sData.data.open_now === "boolean"
            ? sData.data.open_now
            : typeof avail?.open_now === "boolean"
              ? avail.open_now
              : true;
        setOpenNow(resolvedOpenNow);
        const resolvedNextOpenLabel =
          (typeof avail?.next_open_label === "string" && avail.next_open_label.trim()) ||
          (typeof sData.data.next_open_label === "string" && sData.data.next_open_label.trim()) ||
          null;
        const resolvedHoursLabel =
          (typeof avail?.hours_label === "string" && avail.hours_label.trim()) ||
          (typeof sData.data.hours_label === "string" && sData.data.hours_label.trim()) ||
          null;
        const resolvedClosedMessage =
          (typeof avail?.closed_message === "string" && avail.closed_message.trim()) ||
          (typeof sData.data.closed_message === "string" && sData.data.closed_message.trim()) ||
          null;
        const resolvedAllowScheduledWhenClosed =
          avail?.allow_scheduled_orders_when_closed === true ||
          sData.data.allow_scheduled_orders_when_closed === true;
        setAvailabilityInfo({
          status_reason: avail?.status_reason,
          closed_message: resolvedClosedMessage,
          next_open_label: resolvedNextOpenLabel,
          hours_label: resolvedHoursLabel,
          allow_scheduled_orders_when_closed: resolvedAllowScheduledWhenClosed,
        });
        if (sData.data.open && sData.data.close) {
          setHours(`${sData.data.open} - ${sData.data.close}`);
        } else {
          setHours(null);
        }
        if (Array.isArray(sData.data.categories)) {
          setStoreCategories(sData.data.categories);
        }
        const rawCatCatalog = Array.isArray(sData.data.category_catalog) ? sData.data.category_catalog : [];
        const rawSubCatalog = Array.isArray(sData.data.subcategory_catalog) ? sData.data.subcategory_catalog : [];
        setCategoryCatalog(rawCatCatalog);
        setSubcategoryCatalog(rawSubCatalog);
        const nextCatIdMap: Record<string, string> = {};
        rawCatCatalog.forEach((c) => {
          if (c?.id && c?.name) nextCatIdMap[String(c.id)] = c.name;
        });
        rawSubCatalog.forEach((s) => {
          if (s?.id && s?.name) nextCatIdMap[String(s.id)] = s.name;
        });
        setCategoryIdNameMap(nextCatIdMap);
        setRecommendationRules(
          Array.isArray(sData.data.recommendation_rules) ? sData.data.recommendation_rules : [],
        );
        setSmsOtpEnabled(Boolean(sData.data.sms_otp_enabled));
        setStoreGiftCardsEnabled(sData.data.gift_cards_enabled !== false);
        const rawActive = sData.data.active_payment_gateways;
        const normalizedActive: string[] = Array.isArray(rawActive)
          ? rawActive.map((g: any) => (typeof g === "string" ? g : g?.provider)).filter(Boolean)
          : [];
        setActivePaymentGateways(normalizedActive);
        if (sData.data.payment_gateways_status && typeof sData.data.payment_gateways_status === "object") {
          setGatewayStatuses(sData.data.payment_gateways_status);
        }
        if (sData.data.gateway_configs && typeof sData.data.gateway_configs === "object") {
          setGatewayConfigs(sData.data.gateway_configs);
        }
        if ((sData.data as any).upi_vpa) {
          setStoreUpiVpa((sData.data as any).upi_vpa);
        }
        const loadedSettings = sData.data.online_store_settings ?? null;
        const loadedLocalization = sData.data.localization ?? null;
        if (loadedLocalization?.enabled_languages) {
          registerStorefrontCustomTranslations(loadedLocalization.enabled_languages);
        }
        setStoreLocalization(loadedLocalization);
        setStoreCurrencyRaw(sData.data.currency ?? null);
        setOnlineSettings(loadedSettings);
        setAnalyticsConfig({
          ga4_id:
            sData.data.analytics?.ga4_id ??
            sData.data.ga4_id ??
            loadedSettings?.seo?.googleAnalyticsId ??
            null,
          meta_pixel_id:
            sData.data.analytics?.meta_pixel_id ??
            sData.data.meta_pixel_id ??
            loadedSettings?.seo?.metaPixelId ??
            null,
          gtm_id:
            sData.data.analytics?.gtm_id ??
            sData.data.gtm_id ??
            loadedSettings?.seo?.googleTagManagerId ??
            null,
        });
        setPopularItemsSettings((sData.data as any).popular_items_settings ?? null);
        setTenantSettings(sData.data.tenant_settings ?? null);
        setStoreBrandConfig((sData.data as any).brand_config ?? (sData.data as any).brand ?? null);
        setTryonConfig((sData.data as any).tryon_config ?? { enabled: false });
        setOnlineStoreModuleEnabled((sData.data as any).online_store_module_enabled !== false);

        const rawCartMode =
          (sData.data as any).cart_view_mode ||
          (loadedSettings?.basics as any)?.cartViewMode ||
          "drawer";
        setCartViewModeSetting(rawCartMode === "full_page" ? "full_page" : "drawer");
        setHasDeliverySlotsFlag(Boolean((sData.data as any).has_delivery_slots));
        setDeliveryPromiseInfo(((sData.data as any).delivery_promise as DeliveryPromiseInfo) ?? null);

        if (loadedSettings?.basics?.guestCheckout === false && loadedSettings?.basics?.phoneSignIn !== false) {
          setCustomerAuthMode("signed_in");
        } else if (loadedSettings?.basics?.phoneSignIn === false && loadedSettings?.basics?.guestCheckout !== false) {
          setCustomerAuthMode("guest");
        }

        // Hydrate real store coupons & active promotions
        void fetchPublicCoupons(resolvedSlug).then((cList) => setPublicCoupons(cList));
        void fetchPublicPromotions(resolvedSlug).then((pList) => setPublicPromotions(pList));

        // Hydrate authenticated DB customer session + DB saved addresses (supports OTP + Google users)
        void fetchCustomerMe(resolvedSlug).then((meData) => {
          if (!meData?.customer) return;
          setStorefrontCustomer(meData.customer);
          setDbAddresses(meData.addresses || []);
          const defAddr =
            (meData.addresses || []).find((a) => a.is_default) ||
            (meData.addresses || [])[0] ||
            null;
          if (defAddr) {
            setSelectedDbAddressId(defAddr.id);
            setAddress(defAddr.full_address);
            setLandmark(defAddr.landmark || "");
            setPincode(defAddr.pincode || "");
          }
          if (meData.customer.name) setName(meData.customer.name);
          if (meData.customer.phone) setPhone(meData.customer.phone);
          if (meData.customer.email) setEmail(meData.customer.email);
          if (meData.customer.gstin) setGstin(meData.customer.gstin);
          const normLoyalty = normalizeLoyaltyProfile(
            meData.loyalty,
            loadedSettings?.loyalty,
            loadedSettings?.basics?.storeName || sData.data.name,
          );
          if (normLoyalty) {
            setLoyaltyProfile(normLoyalty);
            setLoyaltyBalance(normLoyalty.enrolled ? normLoyalty.points : 0);
          } else {
            setLoyaltyBalance(Number(meData.loyalty?.points ?? meData.customer.loyalty_points ?? 0));
          }
          if (meData.returns_policy) setReturnPolicyFromMe(meData.returns_policy);
          setIsVerifiedSignIn(true);
          setCustomerAuthMode("signed_in");
        });
      }
    } catch {
      setMessage("Store catalog could not be loaded.", "error");
    } finally {
      setLoading(false);
    }
  }, [setMessage]);

  // Initial load
  useEffect(() => {
    void (async () => {
      const params = new URLSearchParams(window.location.search);
      const parts = window.location.pathname.split("/").filter(Boolean);
      const reserved = new Set(["store", "cart", "track", "account", "org", "p", "api"]);
      const storeIndex = parts.indexOf("store");
      const pathStore = storeIndex >= 0 && parts[storeIndex + 1]
        ? decodeURIComponent(parts[storeIndex + 1])
        : parts.length === 1 && !reserved.has(parts[0])
          ? decodeURIComponent(parts[0])
          : "";
      const urlStore = pathStore || params.get("store")?.trim() || "";
      if (!pathStore && params.get("store") && (window.location.pathname === "/store" || window.location.pathname === "/")) {
        const next = new URL(window.location.href);
        next.pathname = `/store/${encodeURIComponent(params.get("store")!.trim())}`;
        next.searchParams.delete("store");
        window.history.replaceState({}, "", `${next.pathname}${next.search}`);
      }
      let savedStore = "";
      try {
        savedStore = window.localStorage.getItem(STORE_STORAGE_KEY)?.trim() ?? "";
      } catch {
        // ignore
      }

      const activeSlug = initialSlug.trim() || urlStore || (!pathStore ? savedStore : "") || "";
      let listStores: PublicStoreSummary[] = [];
      try {
        const listRes = await fetch("/api/v1/public/stores", { cache: "no-store" }).catch(() => null);
        if (listRes && listRes.ok) {
          const listBody = (await listRes.json()) as { data?: PublicStoreSummary[] };
          listStores = listBody.data ?? [];
          setAvailableStores(listStores);
        }
      } catch {
        // ignore
      }

      const fallbackSlug = activeSlug || listStores[0]?.public_slug || "";
      if (!fallbackSlug) {
        setLoading(false);
        setMessage("No active online storefront is configured yet.", "error");
        return;
      }
      if (!activeSlug && fallbackSlug) {
        window.history.replaceState({}, "", `/store/${encodeURIComponent(fallbackSlug)}`);
      }
      setSlug(fallbackSlug);
      void loadStoreBySlug(fallbackSlug, "");
    })();
  }, [loadStoreBySlug, initialSlug, setMessage]);

  function updateItemQty(itemId: string, nextQty: number) {
    if (nextQty > 0) {
      const target = items.find((it) => it.id === itemId);
      if (target) {
        if (target.is_available === false || target.in_stock === false) {
          setMessage(`"${target.name}" is currently out of stock.`);
          return;
        }
        if (target.track_stock !== false && typeof target.on_hand === "number") {
          if (target.on_hand <= 0) {
            setMessage(`"${target.name}" is currently out of stock.`);
            return;
          }
          if (nextQty > target.on_hand) {
            setMessage(`Only ${target.on_hand} unit(s) of "${target.name}" available in stock.`);
            nextQty = Math.floor(target.on_hand);
            if (nextQty <= 0) return;
          }
        }
      }
    }
    const prevCount = qty[itemId] || 0;
    setQty((current) => {
      const copyQty = { ...current };
      if (nextQty <= 0) {
        delete copyQty[itemId];
      } else {
        copyQty[itemId] = nextQty;
      }
      return copyQty;
    });
    if (nextQty > prevCount) {
      setDismissedCartBar(false);
      setCartBarBounce(false);
      window.requestAnimationFrame(() => {
        setCartBarBounce(true);
        window.setTimeout(() => setCartBarBounce(false), 450);
      });
    }
  }

  function openFashionPicker(item: StorefrontProduct) {
    const sizes = fashionSizesForProduct(item);
    const colors = fashionColorsForProduct(item);
    const existing = fashionCartOptions[item.id];
    setPickerSize(existing?.size && sizes.includes(existing.size) ? existing.size : (sizes[0] || "M"));
    setPickerColor(existing?.color && colors.includes(existing.color) ? existing.color : (colors[0] || ""));
    setPickerQty(1);
    setFashionPickerItem(item);
  }

  function addFashionItemToCart(itemId: string, addQty: number, opts?: { size?: string; color?: string }) {
    if (opts && (opts.size || opts.color)) {
      setFashionCartOptions((prev) => ({
        ...prev,
        [itemId]: { size: opts.size || prev[itemId]?.size, color: opts.color || prev[itemId]?.color },
      }));
    }
    updateItemQty(itemId, (qty[itemId] || 0) + Math.max(1, addQty));
  }

  // Categories with counts & rich images (categoryCatalog image or first product image in category)
  const categoriesWithCounts = useMemo(() => {
    const countsMap: Record<string, number> = {};
    const firstItemImageMap: Record<string, string> = {};
    items.forEach((item) => {
      const cat = (item.category || "").trim();
      if (!cat || cat.toLowerCase() === "general") return;
      countsMap[cat] = (countsMap[cat] || 0) + 1;
      if (!firstItemImageMap[cat]) {
        const img = productImageFor(item);
        if (img) firstItemImageMap[cat] = img;
      }
    });
    const imageFor = (name: string) =>
      categoryCatalog.find((row) => row.name === name)?.image || firstItemImageMap[name] || null;
    const allThumb = items.map((i) => productImageFor(i)).find(Boolean) || null;

    const list = [
      { name: "All", count: items.length, image: allThumb as string | null },
      ...Object.keys(countsMap).map((cat) => ({
        name: cat,
        count: countsMap[cat] ?? 0,
        image: imageFor(cat),
      })),
    ];
    return list;
  }, [items, categoryCatalog]);

  const availableBrands = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => {
      const b = (i.brand ?? "").trim();
      if (b) set.add(b);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const availableCollections = useMemo(
    () =>
      (onlineSettings?.collections ?? [])
        .filter((c) => c.enabled !== false && c.name?.trim())
        .map((c) => ({ id: c.id, name: c.name })),
    [onlineSettings?.collections],
  );

  const effectiveSortBy = advancedFilters.sortBy !== "relevance" ? advancedFilters.sortBy : sortBy;

  // Filtered & sorted items (respecting hideOutOfStock setting + Advanced Filters)
  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hideOos = onlineSettings?.basics?.hideOutOfStock === true;
    const colQ = (advancedFilters.selectedCollection || "").trim().toLowerCase();
    const filtered = items.filter((item) => {
      const isItemOos =
        item.is_available === false ||
        item.in_stock === false ||
        (typeof item.on_hand === "number" && item.on_hand <= 0);
      if ((hideOos || advancedFilters.inStockOnly) && isItemOos) {
        return false;
      }
      if (advancedFilters.popularOnly && !item.is_popular) {
        return false;
      }
      if (advancedFilters.variantsOnly && !item.variant_group_id && !item.variant_label) {
        return false;
      }
      const pricePaise = item.selling_price_paise ?? 0;
      const mrpPaise = item.mrp_paise ?? 0;
      const discountPct = mrpPaise > pricePaise ? Math.round(((mrpPaise - pricePaise) / mrpPaise) * 100) : 0;
      if (advancedFilters.onOfferOnly && discountPct <= 0) {
        return false;
      }
      if (advancedFilters.minDiscountPct > 0 && discountPct < advancedFilters.minDiscountPct) {
        return false;
      }
      if (advancedFilters.priceBucket !== "any") {
        const major = pricePaise / 100;
        if (advancedFilters.priceBucket === "under_100" && major >= 100) return false;
        if (advancedFilters.priceBucket === "100_300" && (major < 100 || major > 300)) return false;
        if (advancedFilters.priceBucket === "300_500" && (major < 300 || major > 500)) return false;
        if (advancedFilters.priceBucket === "over_500" && major <= 500) return false;
      }
      if (
        advancedFilters.selectedBrands.length > 0 &&
        !advancedFilters.selectedBrands.includes((item.brand ?? "").trim())
      ) {
        return false;
      }
      if (colQ) {
        const matchCol =
          item.name.toLowerCase().includes(colQ) ||
          (item.category ?? "").toLowerCase().includes(colQ) ||
          (item.brand ?? "").toLowerCase().includes(colQ);
        if (!matchCol) return false;
      }
      const matchCat = activeCategory === "All" || (item.category || "General") === activeCategory;
      const matchQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        (item.brand ?? "").toLowerCase().includes(q) ||
        (item.category ?? "").toLowerCase().includes(q) ||
        (item.sku ?? "").toLowerCase().includes(q);
      return matchCat && matchQuery;
    });

    const sorted = [...filtered];
    if (effectiveSortBy === "price_asc") {
      sorted.sort((a, b) => (a.selling_price_paise ?? 0) - (b.selling_price_paise ?? 0));
    } else if (effectiveSortBy === "price_desc") {
      sorted.sort((a, b) => (b.selling_price_paise ?? 0) - (a.selling_price_paise ?? 0));
    } else if (effectiveSortBy === "discount_desc") {
      const disc = (x: StorefrontProduct) => {
        const p = x.selling_price_paise ?? 0;
        const m = x.mrp_paise ?? 0;
        return m > p ? (m - p) / m : 0;
      };
      sorted.sort((a, b) => disc(b) - disc(a));
    } else if (effectiveSortBy === "name") {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    }
    return sorted;
  }, [
    items,
    activeCategory,
    query,
    effectiveSortBy,
    advancedFilters,
    onlineSettings?.basics?.hideOutOfStock,
  ]);

  // Group products sharing variant_group_id into a single parent card on the storefront
  const visibleGroupedItems = useMemo(() => {
    const seenGroups = new Set<string>();
    const list: (StorefrontProduct & {
      variantCount?: number;
      minPricePaise?: number;
      maxPricePaise?: number;
      allVariants?: StorefrontProduct[];
    })[] = [];

    for (const item of visibleItems) {
      if (item.variant_group_id) {
        if (seenGroups.has(item.variant_group_id)) continue;
        seenGroups.add(item.variant_group_id);
        const siblings = items.filter((s) => s.variant_group_id === item.variant_group_id);
        const prices = siblings.map((s) => s.selling_price_paise ?? 0);
        list.push({
          ...item,
          name: item.variant_parent_name || item.name.replace(/\s*\([^)]*\)\s*$/, ""),
          variantCount: siblings.length,
          minPricePaise: Math.min(...prices),
          maxPricePaise: Math.max(...prices),
          allVariants: siblings,
        });
      } else {
        list.push(item);
      }
    }
    return list;
  }, [visibleItems, items]);

  // Cart calculations driven by tenant's Online Store Settings
  const cartLines = useMemo(() => {
    return Object.entries(qty)
      .filter(([, count]) => count > 0)
      .map(([id, count]) => {
        const item = items.find((i) => i.id === id);
        const pricePaise = item?.selling_price_paise ?? 0;
        const mrpPaise = item?.mrp_paise && item.mrp_paise > pricePaise ? item.mrp_paise : pricePaise;
        const chosenOpts = fashionCartOptions[id];
        return {
          id,
          item,
          name: item?.name ?? "Store Item",
          unit: item?.unit_short ?? "1 pc",
          selectedSize: chosenOpts?.size,
          selectedColor: chosenOpts?.color,
          image: item ? productImageFor(item) : null,
          isVeg: item ? isVegetarianItem(item) : true,
          pricePaise,
          mrpPaise,
          count,
          lineTotalPaise: pricePaise * count,
        };
      });
  }, [qty, items, fashionCartOptions]);

  const totalItemsCount = useMemo(() => cartLines.reduce((sum, l) => sum + l.count, 0), [cartLines]);
  const grossSubtotalPaise = useMemo(() => cartLines.reduce((sum, l) => sum + l.lineTotalPaise, 0), [cartLines]);

  // Fetch live capacity-enforced delivery slots whenever cart is open & store uses delivery slots
  useEffect(() => {
    if (!slug || (!cartDrawerOpen && !hasDeliverySlotsFlag)) return;
    let active = true;
    void fetch(
      `/api/v1/public/stores/${encodeURIComponent(slug)}/delivery-slots?date=${encodeURIComponent(deliverySlotDate)}&fulfillment=delivery`,
      { cache: "no-store" },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!active || !json?.data) return;
        const slots = Array.isArray(json.data.slots) ? json.data.slots : [];
        setLiveFulfillmentSlots(slots);
        if (json.data.delivery_promise) {
          setDeliveryPromiseInfo(json.data.delivery_promise as DeliveryPromiseInfo);
        }
        setLiveSlotClosedReason(
          json.data.closed_for_date
            ? String(json.data.closed_reason || "Closed for holiday")
            : null,
        );
        const firstAvailable = slots.find((s: { available: boolean }) => s.available);
        if (firstAvailable) {
          setSelectedLiveSlotId((prev) =>
            slots.some((s: { id: string; available: boolean }) => s.id === prev && s.available)
              ? prev
              : firstAvailable.id,
          );
          setDeliverySlot((prev) => prev || firstAvailable.label);
        } else {
          setSelectedLiveSlotId("");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [slug, cartDrawerOpen, hasDeliverySlotsFlag, deliverySlotDate]);

  const cartCoordSig = resolvedDeliveryCoords
    ? `${resolvedDeliveryCoords.lat.toFixed(5)},${resolvedDeliveryCoords.lng.toFixed(5)}`
    : "";

  const resolvedDeliveryState = useMemo(() => {
    const guestState = (guestDetails as (GuestDeliveryDetails & { state?: string; state_code?: string }) | null)?.state;
    return (storefrontCustomer ? activeDbAddress?.state : guestState || "")?.trim() || "";
  }, [storefrontCustomer, activeDbAddress?.state, guestDetails]);

  const resolvedQuoteGstin = useMemo(() => {
    return (gstin.trim() || storefrontCustomer?.gstin || "").trim();
  }, [gstin, storefrontCustomer?.gstin]);

  const cartSignature = useMemo(() => {
    const lineSig = Object.entries(qty)
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, count]) => `${id}:${count}`)
      .join("|");
    return `${slug}::${lineSig}::${appliedCouponCode}::${appliedGiftCardCode}::${appliedGiftCardPin}::${useLoyaltyPoints ? 1 : 0}::${selectedLiveSlotId}::${deliverySlotDate}::${resolvedDeliveryPincode}::${resolvedDeliveryState}::${resolvedQuoteGstin}::${cartCoordSig}`;
  }, [
    slug,
    qty,
    appliedCouponCode,
    appliedGiftCardCode,
    appliedGiftCardPin,
    useLoyaltyPoints,
    selectedLiveSlotId,
    deliverySlotDate,
    resolvedDeliveryPincode,
    resolvedDeliveryState,
    resolvedQuoteGstin,
    cartCoordSig,
  ]);

  // Live server-authoritative /cart/quote calculation (strict stock, proximity single-node, GST with buyer state/GSTIN, delivery, coupons, loyalty, promotions, gift card)
  useEffect(() => {
    if (!slug) return;
    const entries = Object.entries(qty).filter(([, count]) => count > 0);
    if (entries.length === 0) {
      setCartQuote(null);
      setCartQuoteSig("");
      setCartQuoteError(null);
      setCartQuoteLoading(false);
      return;
    }
    let active = true;
    const reqSig = cartSignature;
    const timer = window.setTimeout(() => {
      setCartQuoteLoading(true);
      setCartQuoteError(null);
      void fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/cart/quote`, {
        method: "POST",
        credentials: "include",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          lines: entries.map(([id, count]) => ({
            store_item_id: id,
            qty: count,
            size: fashionCartOptions[id]?.size || null,
            color: fashionCartOptions[id]?.color || null,
          })),
          coupon_code: appliedCouponCode || null,
          gift_card_code: storeGiftCardsEnabled && appliedGiftCardCode ? appliedGiftCardCode : null,
          gift_card_pin:
            storeGiftCardsEnabled && appliedGiftCardCode && appliedGiftCardPin ? appliedGiftCardPin : null,
          loyalty_points:
            useLoyaltyPoints &&
            storefrontCustomer &&
            (!effectiveLoyaltyProfile || (effectiveLoyaltyProfile.enabled && effectiveLoyaltyProfile.enrolled))
              ? loyaltyBalance
              : 0,
          delivery_slot_date: selectedLiveSlotId ? deliverySlotDate : null,
          delivery_slot_label: selectedLiveSlotId ? deliverySlot : null,
          pincode: resolvedDeliveryPincode || null,
          state: resolvedDeliveryState || null,
          gstin: resolvedQuoteGstin || null,
          latitude: resolvedDeliveryCoords?.lat ?? null,
          longitude: resolvedDeliveryCoords?.lng ?? null,
          is_scheduled: Boolean(selectedLiveSlotId),
        }),
      })
        .then(async (res) => {
          if (!res.ok) return null;
          const json = await res.json().catch(() => null);
          return (json?.data ?? null) as StorefrontCartQuote | null;
        })
        .then((q) => {
          if (!active) return;
          if (q) {
            setCartQuote(q);
            setCartQuoteSig(reqSig);
            setCartQuoteError(null);
          } else {
            setCartQuote(null);
            setCartQuoteSig("");
            setCartQuoteError(
              "Unable to verify live cart prices, stock, and discounts right now. Please retry before checking out.",
            );
          }
        })
        .catch(() => {
          if (!active) return;
          setCartQuote(null);
          setCartQuoteSig("");
          setCartQuoteError(
            "Unable to verify live cart prices, stock, and discounts right now. Please retry before checking out.",
          );
        })
        .finally(() => {
          if (active) setCartQuoteLoading(false);
        });
    }, 60);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    slug,
    qty,
    cartSignature,
    cartQuoteRetryTick,
    fashionCartOptions,
    appliedCouponCode,
    appliedGiftCardCode,
    appliedGiftCardPin,
    useLoyaltyPoints,
    storefrontCustomer,
    effectiveLoyaltyProfile,
    loyaltyBalance,
    selectedLiveSlotId,
    deliverySlotDate,
    deliverySlot,
    resolvedDeliveryPincode,
    resolvedDeliveryState,
    resolvedQuoteGstin,
    resolvedDeliveryCoords,
  ]);

  // Shipping / Delivery charges dynamically driven by tenant shipping settings
  const shippingSettings = onlineSettings?.shipping ?? {
    standardDeliveryFee: Number(onlineSettings?.checkout?.deliveryFee ?? 35),
    freeDeliveryAbove: Number(onlineSettings?.checkout?.freeDeliveryAbove ?? 0),
    packagingFee: Number(onlineSettings?.checkout?.packagingFee ?? 10),
    enablePackagingFee: true,
    minOrderAmount: Number(onlineSettings?.basics?.minOrderAmount ?? 0),
  };
  const standardFeePaise = Math.round(Number(shippingSettings.standardDeliveryFee ?? 35) * 100);
  const freeThreshold = Number(shippingSettings.freeDeliveryAbove);
  const isFreeDeliveryConfigured =
    typeof shippingSettings.freeDeliveryAbove === "number" &&
    shippingSettings.freeDeliveryAbove > 0 &&
    (shippingSettings as any).enableFreeDelivery !== false;
  const freeThresholdPaise = isFreeDeliveryConfigured ? Math.round(freeThreshold * 100) : 0;
  const packagingFeePaise =
    shippingSettings.enablePackagingFee === false
      ? 0
      : Math.round(Number(shippingSettings.packagingFee ?? 0) * 100);

  const baseDeliveryChargePaise =
    grossSubtotalPaise > 0
      ? freeThresholdPaise > 0 && grossSubtotalPaise >= freeThresholdPaise
        ? 0
        : standardFeePaise
      : 0;

  const quoteIsFresh = Boolean(cartQuote) && cartQuoteSig === cartSignature;

  // Instant optimistic quote so amounts calculate in 0ms while /cart/quote settles
  const optimisticCartQuote = useMemo<StorefrontCartQuote | null>(() => {
    if (cartLines.length === 0) return null;
    const mrpTotal = cartLines.reduce((sum, l) => sum + l.mrpPaise * l.count, 0);
    const mrpSavings = Math.max(0, mrpTotal - grossSubtotalPaise);
    const pkg = grossSubtotalPaise > 0 ? packagingFeePaise : 0;
    const freeGap =
      freeThresholdPaise > 0 && grossSubtotalPaise < freeThresholdPaise
        ? freeThresholdPaise - grossSubtotalPaise
        : 0;
    const minOrderPaise = Math.max(
      0,
      Math.round(Number(onlineSettings?.basics?.minOrderAmount ?? shippingSettings.minOrderAmount ?? 0) * 100),
    );
    const maxOrderPaise = Math.max(0, Math.round(Number(onlineSettings?.basics?.maxOrderAmount ?? 0) * 100));
    const totalPaise = Math.max(0, grossSubtotalPaise + baseDeliveryChargePaise + pkg);
    return {
      available_lines: cartLines.map((l) => ({
        store_item_id: l.id,
        name: l.name,
        image_url: l.image || undefined,
        unit: l.unit || undefined,
        qty: l.count,
        size: l.selectedSize || null,
        color: l.selectedColor || null,
        note: null,
        unit_price_paise: l.pricePaise,
        mrp_paise: l.mrpPaise,
        line_total_paise: l.lineTotalPaise,
        line_mrp_total_paise: l.mrpPaise * l.count,
        available_qty: typeof l.item?.on_hand === "number" ? l.item.on_hand : null,
      })),
      unavailable_lines: [],
      item_count: totalItemsCount,
      subtotal_paise: grossSubtotalPaise,
      mrp_total_paise: mrpTotal,
      mrp_savings_paise: mrpSavings,
      delivery_fee_paise: baseDeliveryChargePaise,
      standard_delivery_fee_paise: standardFeePaise,
      free_delivery_above_paise: freeThresholdPaise,
      free_delivery_gap_paise: freeGap,
      packaging_fee_paise: pkg,
      cgst_paise: 0,
      sgst_paise: 0,
      igst_paise: 0,
      cess_paise: 0,
      is_interstate: false,
      tax_paise: 0,
      tax_inclusive: true,
      coupon_discount_paise: 0,
      applied_coupon: null,
      coupon_error: null,
      gift_cards_enabled: storeGiftCardsEnabled,
      loyalty_discount_paise: 0,
      loyalty_applied_points: 0,
      loyalty_available_points: loyaltyBalance,
      loyalty_eligible: false,
      discount_paise: 0,
      total_savings_paise: mrpSavings,
      grand_total_paise: totalPaise,
      payable_total_paise: totalPaise,
      min_order_paise: minOrderPaise,
      max_order_paise: maxOrderPaise,
      meets_min_order: minOrderPaise <= 0 || grossSubtotalPaise >= minOrderPaise,
      exceeds_max_order: maxOrderPaise > 0 && grossSubtotalPaise > maxOrderPaise,
      delivery_promise: deliveryPromiseInfo ?? {
        mode: "minutes",
        badge_label: "Doorstep Delivery",
        summary_label: "Fast Delivery",
        estimated_delivery_label: "Fast Delivery",
      },
    };
  }, [
    cartLines,
    grossSubtotalPaise,
    totalItemsCount,
    packagingFeePaise,
    freeThresholdPaise,
    baseDeliveryChargePaise,
    standardFeePaise,
    loyaltyBalance,
    deliveryPromiseInfo,
    onlineSettings?.basics?.minOrderAmount,
    onlineSettings?.basics?.maxOrderAmount,
    shippingSettings.minOrderAmount,
    storeGiftCardsEnabled,
  ]);

  // Stale-while-revalidate: keep the previous server cartQuote visible while a fresh
  // /cart/quote is debouncing or in-flight so applied coupon & loyalty discounts do not
  // flash to 0 on +/- taps; fall back to optimisticCartQuote only before the first quote arrives.
  const hasPreviousServerQuoteForStore = Boolean(cartQuote) && cartQuoteSig.startsWith(`${slug}::`);
  const effectiveCartQuote =
    cartLines.length === 0
      ? null
      : quoteIsFresh || hasPreviousServerQuoteForStore
        ? cartQuote
        : optimisticCartQuote;

  const giftCardsEnabled =
    storeGiftCardsEnabled !== false && effectiveCartQuote?.gift_cards_enabled !== false;

  useEffect(() => {
    if (!giftCardsEnabled && (appliedGiftCardCode || appliedGiftCardPin)) {
      setAppliedGiftCardCode("");
      setAppliedGiftCardPin("");
    }
  }, [giftCardsEnabled, appliedGiftCardCode, appliedGiftCardPin]);

  const deliveryChargePaise = effectiveCartQuote ? effectiveCartQuote.delivery_fee_paise : baseDeliveryChargePaise;
  const packagingChargePaise = effectiveCartQuote ? effectiveCartQuote.packaging_fee_paise : grossSubtotalPaise > 0 ? packagingFeePaise : 0;
  const couponDiscountPaise = effectiveCartQuote ? effectiveCartQuote.coupon_discount_paise : 0;
  const grandTotalPaise = effectiveCartQuote
    ? effectiveCartQuote.grand_total_paise
    : Math.max(0, grossSubtotalPaise + deliveryChargePaise + packagingChargePaise);
  const payableCartTotalPaise = effectiveCartQuote
    ? !giftCardsEnabled
      ? effectiveCartQuote.grand_total_paise
      : typeof effectiveCartQuote.payable_total_paise === "number"
        ? effectiveCartQuote.payable_total_paise
        : Math.max(0, effectiveCartQuote.grand_total_paise - (effectiveCartQuote.gift_card_discount_paise ?? 0))
    : grandTotalPaise;

  // Dynamic Currency Formatter respecting Store Localization currency metadata
  const formatStorePrice = useCallback(
    (paise: number) => formatStorefrontMoney(paise, resolvedCurrency),
    [resolvedCurrency],
  );

  const handleApplyCoupon = () => {
    const code = coupon.trim().toUpperCase();
    if (!code) return;
    setAppliedCouponCode(code);
  };

  const handleSubscribeNewsletter = async () => {
    const cleanEmail = newsletterEmail.trim();
    setNewsletterError(null);
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setNewsletterSubscribed(false);
      setNewsletterError("Please enter a valid email address.");
      return;
    }
    if (newsletterSubmitting) return;
    setNewsletterSubmitting(true);
    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/subscribe`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, phone: phone || undefined, source: "Storefront Newsletter" }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { subscribed?: boolean; message?: string };
        error?: { message?: string };
        message?: string;
      };
      if (!res.ok) {
        setNewsletterSubscribed(false);
        setNewsletterError(
          body?.error?.message || body?.message || "Could not complete newsletter subscription. Please try again.",
        );
        return;
      }
      setNewsletterError(null);
      setNewsletterSubscribed(true);
      setNewsletterEmail("");
    } catch {
      setNewsletterSubscribed(false);
      setNewsletterError("Unable to reach the store right now. Please check your connection and try again.");
    } finally {
      setNewsletterSubmitting(false);
    }
  };

  const handleCheckPincode = async (override?: {
    pincode?: string;
    coords?: { lat: number; lng: number } | null;
  }) => {
    const cleanInput = (override?.pincode ?? pincode).trim();
    const effectiveCoords =
      override && "coords" in override ? override.coords ?? null : resolvedDeliveryCoords;
    if (!cleanInput && !effectiveCoords) {
      setPincodeValid(false);
      setPincodeClosedNotice(null);
      setPincodeStatus("Enter a PIN code or use current location to check delivery availability.");
      return;
    }
    if (!slug) {
      setPincodeValid(false);
      setPincodeClosedNotice(null);
      setPincodeStatus("Store information is still loading. Please try again.");
      return;
    }
    setPincodeChecking(true);
    setPincodeValid(null);
    setPincodeClosedNotice(null);
    setPincodeStatus("Checking delivery availability...");
    try {
      const qs = new URLSearchParams();
      if (cleanInput) qs.set("pincode", cleanInput);
      if (effectiveCoords) {
        qs.set("lat", String(effectiveCoords.lat));
        qs.set("lng", String(effectiveCoords.lng));
      }
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(slug)}/serviceability?${qs.toString()}`,
        { headers: { Accept: "application/json" } },
      );
      type ServiceabilityNode = {
        id?: string | null;
        name?: string | null;
        location_name?: string | null;
        location_role?: string | null;
        distance_km?: number | null;
        is_open_now?: boolean;
      };
      type ServiceabilityData = {
        serviceable?: boolean;
        pincode?: string | null;
        message?: string | null;
        delivery_charge_paise?: number | null;
        delivery_fee_paise?: number | null;
        estimated_promise?: string | null;
        eta_label?: string | null;
        promise_label?: string | null;
        estimated_minutes?: number | null;
        all_closed_now?: boolean;
        out_of_area_nearest_km?: number | null;
        nearest_location_name?: string | null;
        location_name?: string | null;
        distance_km?: number | null;
        nearest_distance_km?: number | null;
        nearest_location?: ServiceabilityNode | null;
        nearest_node?: ServiceabilityNode | null;
        fulfillment_preview?: ServiceabilityNode | null;
      };
      const body = (await res.json().catch(() => ({}))) as ServiceabilityData & {
        data?: ServiceabilityData;
        error?: { message?: string };
      };
      if (!res.ok) {
        setPincodeValid(false);
        setPincodeClosedNotice(null);
        setPincodeStatus(
          body?.error?.message ||
            body?.message ||
            (cleanInput
              ? `Sorry, we don't deliver to ${cleanInput} yet.`
              : "Sorry, we don't deliver to this location yet."),
        );
        return;
      }
      const payload: ServiceabilityData = body?.data ?? body;
      const isServiceable = payload?.serviceable === true;
      setPincodeValid(isServiceable);
      if (isServiceable) {
        const feePaise =
          typeof payload?.delivery_charge_paise === "number"
            ? payload.delivery_charge_paise
            : typeof payload?.delivery_fee_paise === "number"
              ? payload.delivery_fee_paise
              : null;
        const feeLabel =
          feePaise === 0
            ? "Free delivery"
            : feePaise !== null && feePaise > 0
              ? `Delivery ${formatStorePrice(feePaise)}`
              : null;
        const etaLabel =
          payload?.estimated_promise ||
          payload?.promise_label ||
          payload?.eta_label ||
          (payload?.estimated_minutes ? `Est. ${payload.estimated_minutes} mins` : null) ||
          deliveryPromiseInfo?.estimated_delivery_label ||
          deliveryPromiseInfo?.summary_label ||
          null;

        const resolvedPincode = (cleanInput || payload?.pincode || "").trim();
        const details = [feeLabel, etaLabel].filter(Boolean).join(" · ");
        setPincodeStatus(
          resolvedPincode
            ? `Delivering to ${resolvedPincode}${details ? ` · ${details}` : ""}`
            : `Delivery available${details ? ` · ${details}` : ""}`,
        );

        if (payload?.all_closed_now === true) {
          setPincodeClosedNotice(
            allowScheduledWhenClosed
              ? "Store is currently closed — you can still schedule a delivery slot!"
              : storeNextOpenLabel
                ? `Store is currently closed · ${storeNextOpenLabel}`
                : "Store is currently closed for online orders.",
          );
        } else {
          setPincodeClosedNotice(null);
        }

        // Trigger location-aware catalog stock refresh for the verified serviceable location
        if (cleanInput) {
          setActivePincode(cleanInput);
        }
        if (effectiveCoords) {
          setBuyerCoords(effectiveCoords);
        }
      } else {
        setPincodeClosedNotice(null);
        const nearestOutKm =
          typeof payload?.out_of_area_nearest_km === "number" &&
          Number.isFinite(payload.out_of_area_nearest_km)
            ? payload.out_of_area_nearest_km
            : null;
        const baseMsg =
          payload?.message ||
          (cleanInput
            ? `Sorry, we don't deliver to ${cleanInput} yet`
            : "Sorry, we don't deliver to this location yet");
        const nearestOutSuffix =
          nearestOutKm !== null && !baseMsg.toLowerCase().includes("km")
            ? ` · Nearest outlet is ${nearestOutKm.toFixed(1)} km away`
            : "";
        setPincodeStatus(`${baseMsg}${nearestOutSuffix}`);
      }
    } catch {
      setPincodeValid(false);
      setPincodeClosedNotice(null);
      setPincodeStatus("Could not verify delivery availability right now. Please try again.");
    } finally {
      setPincodeChecking(false);
    }
  };

  const wishlistStorageKey = slug ? `selfx_wishlist_v1:${slug}` : "";

  // Hydrate guest wishlist immediately from localStorage on store load
  useEffect(() => {
    if (!wishlistStorageKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(wishlistStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const clean = Array.from(new Set(parsed.filter((v): v is string => typeof v === "string" && v.length > 0)));
          setWishlistIds(clean);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [wishlistStorageKey]);

  // Sync & merge guest wishlist into PostgreSQL whenever customer signs in
  useEffect(() => {
    if (!slug || (!isVerifiedSignIn && !storefrontCustomer)) return;
    let cancelled = false;
    void (async () => {
      try {
        let localIds: string[] = [];
        if (wishlistStorageKey && typeof window !== "undefined") {
          try {
            const raw = window.localStorage.getItem(wishlistStorageKey);
            const parsed = raw ? JSON.parse(raw) : [];
            if (Array.isArray(parsed)) {
              localIds = parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
            }
          } catch {
            // ignore
          }
        }
        const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/favourites/sync`, {
          method: "POST",
          credentials: "include",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ store_item_ids: localIds }),
        });
        if (!cancelled && res.ok) {
          const body = (await res.json()) as { data?: string[] };
          if (Array.isArray(body?.data)) {
            setWishlistIds(body.data);
            if (wishlistStorageKey && typeof window !== "undefined") {
              try {
                window.localStorage.setItem(wishlistStorageKey, JSON.stringify(body.data));
              } catch {
                // ignore
              }
            }
          }
        }
      } catch {
        // non-fatal network failure — local wishlist remains intact
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, isVerifiedSignIn, storefrontCustomer, wishlistStorageKey]);

  const handleToggleWishlist = (itemId: string) => {
    const currentlySaved = wishlistIds.includes(itemId);
    const nextIds = currentlySaved
      ? wishlistIds.filter((id) => id !== itemId)
      : Array.from(new Set([...wishlistIds, itemId]));

    setWishlistIds(nextIds);
    if (wishlistStorageKey && typeof window !== "undefined") {
      try {
        window.localStorage.setItem(wishlistStorageKey, JSON.stringify(nextIds));
      } catch {
        // ignore storage errors
      }
    }

    if (slug && (isVerifiedSignIn || storefrontCustomer)) {
      const url = currentlySaved
        ? `/api/v1/public/stores/${encodeURIComponent(slug)}/favourites/${encodeURIComponent(itemId)}`
        : `/api/v1/public/stores/${encodeURIComponent(slug)}/favourites`;
      void fetch(url, {
        method: currentlySaved ? "DELETE" : "POST",
        credentials: "include",
        headers: authHeaders(currentlySaved ? {} : { "Content-Type": "application/json" }),
        body: currentlySaved ? undefined : JSON.stringify({ store_item_id: itemId }),
      }).catch(() => {
        // non-fatal; will reconcile on next sync
      });
    }
  };

  // Strictly real enabled & configured payment gateways ONLY (cod, razorpay, phonepe, paytm, stripe)
  const gatewayIsActive = useCallback(
    (name: string) => gatewayStatuses[name] === "active" || activePaymentGateways.includes(name),
    [gatewayStatuses, activePaymentGateways],
  );

  const enabledRealGateways = useMemo<PaymentMethodKey[]>(() => {
    const allowed: PaymentMethodKey[] = ["razorpay", "phonepe", "paytm", "stripe", "cod"];
    return allowed.filter((g) => gatewayIsActive(g));
  }, [gatewayIsActive]);

  const isCodEnabled = enabledRealGateways.includes("cod");
  const isRazorpayEnabled = enabledRealGateways.includes("razorpay");
  const isPhonePeEnabled = enabledRealGateways.includes("phonepe");
  const isPaytmEnabled = enabledRealGateways.includes("paytm");
  const isStripeEnabled = enabledRealGateways.includes("stripe");

  // Auto-align selected payment method with strictly enabled real gateways
  useEffect(() => {
    if (enabledRealGateways.length > 0 && !enabledRealGateways.includes(payment as PaymentMethodKey)) {
      setPayment(enabledRealGateways[0]!);
    }
  }, [enabledRealGateways, payment]);

  // Address management for signed-in customer
  const selectAddress = (addr: SavedCustomerAddress) => {
    setSelectedAddressId(addr.id);
    setName(addr.name);
    setPhone(addr.phone);
    setAddress(addr.address);
    setLandmark(addr.landmark || "");
    setPincode(addr.pincode);
    setActivePincode(addr.pincode || "");
    const nextCoords = toValidBuyerCoords(addr.latitude, addr.longitude);
    if (nextCoords) {
      setLatitude(nextCoords.lat);
      setLongitude(nextCoords.lng);
      setBuyerCoords(nextCoords);
      setLiveLocationUrl(`https://www.google.com/maps?q=${nextCoords.lat},${nextCoords.lng}`);
      setLocationSuccess(true);
    } else {
      setLatitude(null);
      setLongitude(null);
      setBuyerCoords(null);
      setLiveLocationUrl(null);
      setLocationSuccess(false);
    }
    setIsAddressDropdownOpen(false);
    setIsAddingNewAddress(false);
    setEditingAddressId(null);
  };

  const handleSaveAddress = () => {
    if (!name.trim()) {
      setMessage("Please enter recipient name for this address.");
      return;
    }
    const cleanPh = phone.replace(/\D/g, "");
    if (cleanPh.length < 10) {
      setMessage("Please enter a valid 10-digit mobile number.");
      return;
    }
    if (!address.trim()) {
      setMessage("Please enter the delivery street address.");
      return;
    }
    const cleanPin = pincode.replace(/\D/g, "");
    if (cleanPin.length < 6) {
      setMessage("Please enter a valid 6-digit PIN code.");
      return;
    }

    let updatedList: SavedCustomerAddress[];
    if (editingAddressId) {
      updatedList = savedAddresses.map((a) =>
        a.id === editingAddressId
          ? {
              ...a,
              label: newAddressLabel,
              name: name.trim(),
              phone: phone.trim(),
              address: address.trim(),
              landmark: landmark.trim(),
              pincode: pincode.trim(),
              latitude,
              longitude,
            }
          : a,
      );
      setSelectedAddressId(editingAddressId);
    } else {
      const newId = `addr-${Date.now()}`;
      const newAddr: SavedCustomerAddress = {
        id: newId,
        label: newAddressLabel,
        name: name.trim(),
        phone: phone.trim(),
        address: address.trim(),
        landmark: landmark.trim(),
        pincode: pincode.trim(),
        latitude,
        longitude,
        isDefault: savedAddresses.length === 0,
      };
      updatedList = [...savedAddresses, newAddr];
      setSelectedAddressId(newId);
    }

    setSavedAddresses(updatedList);
    setIsAddingNewAddress(false);
    setEditingAddressId(null);
    setIsAddressDropdownOpen(false);
    try {
      window.localStorage.setItem(SAVED_ADDRESSES_STORAGE_KEY, JSON.stringify(updatedList));
    } catch {
      // ignore
    }
    setMessage(null);
  };

  const deleteSavedAddress = (addrId: string) => {
    const updatedList = savedAddresses.filter((a) => a.id !== addrId);
    setSavedAddresses(updatedList);
    if (selectedAddressId === addrId) {
      setSelectedAddressId(updatedList[0]?.id ?? null);
    }
    try {
      window.localStorage.setItem(SAVED_ADDRESSES_STORAGE_KEY, JSON.stringify(updatedList));
    } catch {
      // ignore
    }
  };

  const refreshConfirmedOrderStatus = async () => {
    if (!orderConfirmed?.number || refreshingOrderStatus) return;
    setRefreshingOrderStatus(true);
    try {
      const res = await fetch("/api/v1/public/orders/track", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ number: orderConfirmed.number }),
      });
      const json = (await res.json().catch(() => null)) as { data?: { status?: string } } | null;
      if (res.ok && json?.data?.status) {
        setOrderTrackingStatus(json.data.status);
      }
    } finally {
      setRefreshingOrderStatus(false);
    }
  };

  // Transition cleanly from Cart directly into Payment Options (Image 5) with smooth animated loader
  const handleProceedToPayment = () => {
    setMessage(null);
    setPaymentErrorMsg(null);
    if (!openNow) {
      const closedNotice = [
        storeClosedMessage || "This store is currently closed for online orders.",
        storeNextOpenLabel,
      ]
        .filter(Boolean)
        .join(" · ");
      if (!allowScheduledWhenClosed) {
        setMessage(closedNotice);
        setPaymentErrorMsg(closedNotice);
        return;
      }
      if (!selectedLiveSlotId) {
        if (hasDeliverySlotsFlag) {
          setMessage("Store is currently closed — pick a Scheduled Delivery Slot to continue.");
          setScheduleOpenTrigger((t) => t + 1);
        } else {
          setMessage(closedNotice);
          setPaymentErrorMsg(closedNotice);
        }
        return;
      }
    }
    if (cartQuoteLoading) {
      setMessage("Verifying live cart prices and stock. Please wait a moment.");
      return;
    }
    if (cartQuoteError || !quoteIsFresh) {
      const errMsg =
        cartQuoteError ||
        "Unable to verify live cart totals right now. Please retry the price check before checking out.";
      setMessage(errMsg, "error");
      setPaymentErrorMsg(errMsg);
      return;
    }
    if (cartQuote?.can_checkout === false) {
      if (
        cartQuote.failure_code === "delivery.all_locations_closed" &&
        allowScheduledWhenClosed &&
        hasDeliverySlotsFlag &&
        !selectedLiveSlotId
      ) {
        setMessage("All nearby stores are currently closed — please pick a Scheduled Delivery Slot to continue.", "info");
        setScheduleOpenTrigger((t) => t + 1);
        return;
      }
      const errMsg =
        cartQuote.unavailable_reason ||
        cartQuote.stock_warnings?.[0] ||
        "Your cart cannot be fulfilled for this delivery address right now.";
      setMessage(errMsg, "error");
      setPaymentErrorMsg(errMsg);
      return;
    }
    const guestAllowed = onlineSettings?.basics?.guestCheckout !== false;
    if (!storefrontCustomer && !guestDetails) {
      setAuthGateInitialMode(onlineSettings?.basics?.phoneSignIn === false && guestAllowed ? "guest" : "login");
      setAuthGateOpen(true);
      return;
    }
    if (storefrontCustomer && !activeDbAddress) {
      setAddressSheetOpen(true);
      return;
    }
    if (openingPaymentScreen) return;
    setOpeningPaymentScreen(true);
    window.setTimeout(() => {
      setOpeningPaymentScreen(false);
      setPaymentScreenOpen(true);
    }, 450);
  };

  // Cancel in-flight unpaid checkout safely & transition to Payment Cancelled screen (Image 6)
  const handleCancelProcessingPayment = async () => {
    if (!paymentProcessingState || cancellingPayment) return;
    setCancellingPayment(true);
    try {
      if (paymentProcessingState.orderId && paymentProcessingState.provider !== "cod") {
        await cancelUnpaidOrderPayment(
          slug,
          paymentProcessingState.orderId,
          paymentProcessingState.trackingToken,
          "Customer cancelled payment before completion",
        );
      }
    } finally {
      writePendingPayment(null);
      setCancellingPayment(false);
      setConfirmingPayment(false);
      setPaymentProcessingState(null);
      setDesktopPayQr(null);
      setPaymentFailedState({
        variant: "cancelled",
        reason: "Payment was cancelled before completion. No order was confirmed.",
        orderNumber: paymentProcessingState.orderNumber || null,
      });
    }
  };

  // 1-Click Detect Live Location Function (navigator.geolocation)
  const handleDetectLiveLocation = () => {
    if (typeof window === "undefined" || !navigator.geolocation) {
      setMessage("Geolocation is not supported by your browser.");
      return;
    }

    setDetectingLocation(true);
    setMessage(null);

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        setLatitude(lat);
        setLongitude(lng);
        const detectedCoords = toValidBuyerCoords(lat, lng);
        setBuyerCoords(detectedCoords);
        const mapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
        setLiveLocationUrl(mapUrl);
        setLocationSuccess(true);

        let resolvedPin = pincode.trim();
        let resolvedAddr = address.trim();
        try {
          const rev = await fetch(
            `/api/v1/public/maps/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
            { headers: { Accept: "application/json" } },
          );
          if (rev.ok) {
            const json = (await rev.json().catch(() => null)) as {
              data?: {
                provider?: string;
                formatted_address?: string | null;
                area?: string | null;
                pincode?: string | null;
              };
            } | null;
            const d = json?.data;
            if (d && d.provider && d.provider !== "none") {
              if (d.formatted_address && !resolvedAddr) {
                resolvedAddr = d.formatted_address;
                setAddress(d.formatted_address);
              }
              if (d.area && !landmark) {
                setLandmark(d.area);
              }
              if (d.pincode) {
                const digits = String(d.pincode).replace(/\D/g, "").slice(0, 6);
                if (digits) {
                  resolvedPin = digits;
                  setPincode(digits);
                  setActivePincode(digits);
                }
              }
            }
          }
        } catch {
          // Preserve raw GPS coords if reverse-geocode is unavailable
        } finally {
          setDetectingLocation(false);
        }

        if (!resolvedAddr) {
          setAddress(`Live GPS Pinned (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
        }
        if (slug && detectedCoords) {
          void handleCheckPincode({ pincode: resolvedPin, coords: detectedCoords });
        }
      },
      (error) => {
        setDetectingLocation(false);
        setMessage(`Location detection failed: ${error.message}. Please enter address manually.`);
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 0,
      },
    );
  };

  // Unified Secure Checkout Action (Idempotency-Key + DB Address / Guest + Strictly Enabled Real Gateways)
  const handleUnifiedPay = async (
    method: PaymentMethodKey,
    options?: { skipCodCountdown?: boolean },
  ) => {
    if (!openNow) {
      const closedNotice = [
        storeClosedMessage || "This store is currently closed for online orders.",
        storeNextOpenLabel,
      ]
        .filter(Boolean)
        .join(" · ");
      if (!allowScheduledWhenClosed) {
        setPaymentScreenOpen(false);
        setCartDrawerOpen(true);
        setPaymentErrorMsg(closedNotice);
        setMessage(closedNotice);
        return;
      }
      if (!selectedLiveSlotId) {
        if (hasDeliverySlotsFlag) {
          setPaymentScreenOpen(false);
          setCartDrawerOpen(true);
          setMessage("Store is currently closed — please pick a Scheduled Delivery Slot to place your order.");
          setScheduleOpenTrigger((t) => t + 1);
        } else {
          setPaymentErrorMsg(closedNotice);
          setMessage(closedNotice);
        }
        return;
      }
    }
    if (cartQuoteError || !quoteIsFresh) {
      setPaymentErrorMsg(
        cartQuoteError ||
          "Unable to verify live cart prices and stock right now. Please retry before placing your order.",
      );
      return;
    }
    if (cartQuote?.can_checkout === false) {
      const errMsg =
        cartQuote.unavailable_reason ||
        cartQuote.stock_warnings?.[0] ||
        "Your cart cannot be fulfilled for this delivery address right now.";
      setPaymentErrorMsg(errMsg);
      setMessage(errMsg, "error");
      return;
    }
    if (cartQuote?.meets_min_order === false && (cartQuote.min_order_paise ?? 0) > 0) {
      setPaymentErrorMsg(
        `Minimum order amount is ${formatPaise(cartQuote.min_order_paise, currencySymbol)}.`,
      );
      return;
    }
    if (cartQuote?.exceeds_max_order === true && (cartQuote.max_order_paise ?? 0) > 0) {
      setPaymentErrorMsg(
        `Order total exceeds the maximum allowed online order of ${formatPaise(cartQuote.max_order_paise, currencySymbol)}.`,
      );
      return;
    }
    const quoteGiftCardDiscountPaise = giftCardsEnabled
      ? (effectiveCartQuote?.gift_card_discount_paise ?? 0)
      : 0;
    const payableTotalPaise = !giftCardsEnabled
      ? (effectiveCartQuote?.grand_total_paise ?? grandTotalPaise)
      : typeof effectiveCartQuote?.payable_total_paise === "number"
        ? effectiveCartQuote.payable_total_paise
        : Math.max(
            0,
            (effectiveCartQuote?.grand_total_paise ?? grandTotalPaise) -
              quoteGiftCardDiscountPaise,
          );
    const isGiftCardZeroPayable =
      giftCardsEnabled &&
      payableTotalPaise === 0 &&
      (quoteGiftCardDiscountPaise > 0 || Boolean(appliedGiftCardCode));
    if (!isGiftCardZeroPayable && !enabledRealGateways.includes(method)) {
      setPaymentErrorMsg("This payment method is currently unavailable.");
      return;
    }
    if (method === "cod" && !isGiftCardZeroPayable) {
      if (cartQuote?.cod_eligible === false) {
        setPaymentErrorMsg(
          cartQuote.cod_reason ||
            "Cash on Delivery is not available for this order total. Please pay online.",
        );
        return;
      }
      const codCfg = gatewayConfigs?.cod || {};
      const codMinPaise =
        cartQuote?.cod_min_order_paise ??
        Math.max(0, Math.round(Number(codCfg?.min_order_rupees ?? 0) * 100));
      const codMaxPaise =
        cartQuote?.cod_max_order_paise ??
        Math.max(0, Math.round(Number(codCfg?.max_order_rupees ?? 0) * 100));
      const quoteSubtotalPaise = cartQuote?.subtotal_paise ?? grossSubtotalPaise;
      const quoteGrandPaise = cartQuote?.grand_total_paise ?? grandTotalPaise;
      if (codMinPaise > 0 && quoteSubtotalPaise < codMinPaise) {
        setPaymentErrorMsg(
          `Cash on Delivery requires a minimum order of ${formatPaise(codMinPaise, currencySymbol)}.`,
        );
        return;
      }
      if (codMaxPaise > 0 && quoteGrandPaise > codMaxPaise) {
        setPaymentErrorMsg(
          `Cash on Delivery is available only for orders up to ${formatPaise(codMaxPaise, currencySymbol)}. Please pay online.`,
        );
        return;
      }
    }
    const lines = Object.entries(qty)
      .filter(([, count]) => count > 0)
      .map(([id, count]) => ({
        store_item_id: id,
        qty: count,
        size: fashionCartOptions[id]?.size || undefined,
        color: fashionCartOptions[id]?.color || undefined,
      }));
    if (lines.length === 0) {
      setPaymentErrorMsg("Your cart is empty.");
      return;
    }

    const isSignedInOrder = Boolean(storefrontCustomer);
    const chosenName = isSignedInOrder
      ? activeDbAddress?.recipient_name || storefrontCustomer?.name || name || "Customer"
      : guestDetails?.name || name || "";
    const chosenPhone = (
      isSignedInOrder
        ? activeDbAddress?.recipient_phone || storefrontCustomer?.phone || phone || ""
        : guestDetails?.phone || phone || ""
    )
      .replace(/\D/g, "")
      .slice(-10);
    const chosenEmail = isSignedInOrder ? storefrontCustomer?.email || email || null : guestDetails?.email || null;
    const chosenAddress = isSignedInOrder
      ? activeDbAddress?.full_address || address || ""
      : guestDetails?.address || address || "";
    const chosenLandmark = isSignedInOrder ? activeDbAddress?.landmark || "" : guestDetails?.landmark || "";
    const chosenPincode = isSignedInOrder
      ? activeDbAddress?.pincode || (!activeDbAddress ? activePincode : "") || ""
      : guestDetails?.pincode || activePincode || pincode || "";
    const chosenCoords = isSignedInOrder
      ? toValidBuyerCoords(activeDbAddress?.latitude, activeDbAddress?.longitude) ?? resolvedDeliveryCoords
      : toValidBuyerCoords(guestDetails?.latitude, guestDetails?.longitude) ?? resolvedDeliveryCoords;
    const chosenLat = chosenCoords?.lat ?? null;
    const chosenLng = chosenCoords?.lng ?? null;

    if (chosenPhone.length < 10) {
      setPaymentErrorMsg("Please add a valid 10-digit mobile number for delivery updates.");
      return;
    }
    if (!chosenAddress.trim()) {
      setPaymentErrorMsg("Please select or enter a delivery address.");
      return;
    }

    if (method === "cod" && !isGiftCardZeroPayable && !options?.skipCodCountdown) {
      if (submittingOrder || codCountdownPending) return;
      setPaymentErrorMsg(null);
      setMessage(null);
      const addressLabel = isSignedInOrder
        ? activeDbAddress?.label || "Delivery Address"
        : guestDetails?.name || "Guest Delivery";
      const addressPreview = isSignedInOrder
        ? activeDbAddress?.full_address || chosenAddress
        : [guestDetails?.address, guestDetails?.landmark, guestDetails?.city, guestDetails?.pincode]
            .filter(Boolean)
            .join(", ") || chosenAddress;
      setCodCountdownPending({
        formattedTotal: formatPaise(payableTotalPaise, currencySymbol),
        addressLabel,
        addressPreview,
        itemCount: effectiveCartQuote?.item_count ?? totalItemsCount,
      });
      return;
    }

    const isPrepaidMethod = method !== "cod";
    const startedAt = Date.now();

    try {
      setSubmittingOrder(true);
      setPaymentErrorMsg(null);
      setMessage(null);
      // Show animated Payment Processing screen (Image 5) immediately for ALL payment methods (COD & Prepaid)
      setPaymentScreenOpen(false);
      setConfirmingPayment(true);
      setPaymentProcessingState({
        orderId: "",
        orderNumber: "",
        provider: method,
        trackingToken: "",
      });

      const cleanReturnUrl = (() => {
        if (typeof window === "undefined") return undefined;
        const url = new URL(window.location.href);
        url.searchParams.delete("payment_order_id");
        url.searchParams.delete("order_number");
        return url.toString();
      })();

      const payload: Record<string, unknown> = {
        customer_name: chosenName.trim() || "Customer",
        customer_phone: chosenPhone,
        customer_email: chosenEmail || null,
        gstin: gstin.trim() || undefined,
        customer_gstin: gstin.trim() || undefined,
        fulfillment: "delivery",
        payment_method: method,
        customer_auth_mode: isSignedInOrder ? "signed_in" : "guest",
        address_id: isSignedInOrder && activeDbAddress ? activeDbAddress.id : undefined,
        address: chosenAddress.trim(),
        city: isSignedInOrder ? activeDbAddress?.city || undefined : guestDetails?.city || undefined,
        state: resolvedDeliveryState || undefined,
        landmark: chosenLandmark.trim() || undefined,
        pincode: chosenPincode.trim() || undefined,
        latitude: chosenLat ?? undefined,
        longitude: chosenLng ?? undefined,
        delivery_slot: selectedLiveSlotId ? deliverySlot || undefined : undefined,
        delivery_slot_id: selectedLiveSlotId || undefined,
        delivery_slot_date: selectedLiveSlotId ? deliverySlotDate : undefined,
        is_scheduled: Boolean(selectedLiveSlotId),
        special_instructions: specialInstructions.trim() || undefined,
        coupon_code: appliedCouponCode || undefined,
        gift_card_code: giftCardsEnabled && appliedGiftCardCode ? appliedGiftCardCode : undefined,
        gift_card_pin:
          giftCardsEnabled && appliedGiftCardCode && appliedGiftCardPin ? appliedGiftCardPin : undefined,
        loyalty_points:
          isSignedInOrder && useLoyaltyPoints && cartQuote?.loyalty_applied_points
            ? cartQuote.loyalty_applied_points
            : undefined,
        return_url: cleanReturnUrl,
        lines,
      };

      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/checkout`, {
        method: "POST",
        credentials: "include",
        headers: authHeaders({
          "Content-Type": "application/json",
          "Idempotency-Key": makeIdempotencyKey("chk"),
        }),
        body: JSON.stringify(payload),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errCode = String(body?.error?.code || body?.code || "").trim();
        const errText = body?.error?.message || body?.message || "Order placement failed. Please try again.";
        setConfirmingPayment(false);
        setPaymentProcessingState(null);

        if (errCode === "delivery.all_locations_closed") {
          setPaymentScreenOpen(false);
          setCartDrawerOpen(true);
          setCartQuoteRetryTick((n) => n + 1);
          if (allowScheduledWhenClosed && hasDeliverySlotsFlag) {
            setMessage(
              "All nearby stores are currently closed — please pick a Scheduled Delivery Slot to place your order!",
            );
            setScheduleOpenTrigger((t) => t + 1);
          } else {
            setMessage(
              errText ||
                [
                  storeClosedMessage || "This store is currently closed for online orders.",
                  storeNextOpenLabel,
                ]
                  .filter(Boolean)
                  .join(" · "),
            );
          }
          return;
        }

        if (errCode === "delivery.out_of_service_area") {
          const outOfAreaMsg =
            body?.error?.message && /address|zone|area/i.test(String(body.error.message))
              ? String(body.error.message)
              : "Sorry, your selected address is outside our delivery zone. Please choose an address within our serviceable area.";
          setPaymentScreenOpen(false);
          setCartDrawerOpen(true);
          setCartQuoteRetryTick((n) => n + 1);
          setPaymentErrorMsg(outOfAreaMsg);
          setMessage(outOfAreaMsg);
          return;
        }

        if (res.status >= 500 || isPrepaidMethod) {
          setPaymentFailedState({ variant: "failed", reason: errText, orderNumber: null });
        } else {
          setPaymentErrorMsg(errText);
          setPaymentScreenOpen(true);
        }
        return;
      }

      const orderData = body.data;
      const trackingToken = String(orderData.tracking_token || "");
      const paymentUrl = orderData.payment?.redirect_url || orderData.payment?.payment_url;
      const redirectForm = orderData.payment?.redirect_form;
      const canRedirect = typeof paymentUrl === "string" && /^https?:\/\//i.test(paymentUrl);
      const rawQrString = typeof orderData.payment?.qr_string === "string" ? orderData.payment.qr_string : "";
      const isTrueUpiQr = rawQrString.startsWith("upi://") || rawQrString.startsWith("phonepe://");
      const orderTotalPaise = orderData.total_paise ?? grandTotalPaise;
      const orderGiftCardDiscountPaise =
        typeof orderData.gift_card_discount_paise === "number"
          ? orderData.gift_card_discount_paise
          : quoteGiftCardDiscountPaise;
      const orderPayableTotalPaise =
        typeof orderData.payable_total_paise === "number"
          ? orderData.payable_total_paise
          : Math.max(0, orderTotalPaise - orderGiftCardDiscountPaise);
      const paidFullyViaGiftCard =
        (orderPayableTotalPaise === 0 && (orderGiftCardDiscountPaise > 0 || Boolean(appliedGiftCardCode))) ||
        String(orderData.payment_method || "").toLowerCase() === "gift_voucher" ||
        (String(orderData.payment_status || "").toLowerCase() === "captured" && !orderData.payment);

      if (isPrepaidMethod && !paidFullyViaGiftCard) {
        // Persist pending payment BEFORE redirect or form submit (including Paytm!)
        writePendingPayment({
          orderId: orderData.id,
          orderNumber: orderData.number,
          storeSlug: slug,
          provider: method,
          totalPaise: orderPayableTotalPaise,
          trackingToken,
          qrString: isTrueUpiQr ? rawQrString : null,
          appUrl: typeof orderData.payment?.app_url === "string" ? orderData.payment.app_url : null,
          createdAt: Date.now(),
        });

        if (redirectForm?.action && redirectForm?.fields) {
          setPaymentProcessingState({
            orderId: orderData.id,
            orderNumber: orderData.number,
            provider: method,
            trackingToken,
          });
          const form = document.createElement("form");
          form.method = "POST";
          form.action = String(redirectForm.action);
          Object.entries(redirectForm.fields as Record<string, string>).forEach(([k, v]) => {
            const input = document.createElement("input");
            input.type = "hidden";
            input.name = k;
            input.value = String(v);
            form.appendChild(input);
          });
          document.body.appendChild(form);
          form.submit();
          return;
        }

        if (canRedirect) {
          setPaymentProcessingState({
            orderId: orderData.id,
            orderNumber: orderData.number,
            provider: method,
            trackingToken,
          });
          window.location.href = paymentUrl;
          return;
        }

        if (isTrueUpiQr) {
          let qrImg: string | null = null;
          try {
            qrImg = await QRCode.toDataURL(rawQrString, { width: 320, margin: 1, errorCorrectionLevel: "M" });
          } catch {
            qrImg = null;
          }
          setDesktopPayQr(qrImg);
          setPaymentProcessingState({
            orderId: orderData.id,
            orderNumber: orderData.number,
            provider: method,
            trackingToken,
            qrDataUrl: qrImg,
          });
          return;
        }

        writePendingPayment(null);
        await cancelUnpaidOrderPayment(slug, orderData.id, trackingToken, "Gateway did not return payment session");
        setConfirmingPayment(false);
        setPaymentProcessingState(null);
        setPaymentFailedState({
          variant: "failed",
          reason:
            orderData.payment?.error ||
            `Could not start ${method.toUpperCase()} checkout right now. Please try another method.`,
          orderNumber: orderData.number,
        });
        return;
      }

      // Cash on Delivery & 100% Gift Card: instant confirmation (no external gateway redirect)
      const elapsed = Date.now() - startedAt;
      if (elapsed < 950) {
        await new Promise((resolve) => window.setTimeout(resolve, 950 - elapsed));
      }
      setConfirmingPayment(false);
      setPaymentProcessingState(null);
      const deliveryOtp =
        orderData.delivery_otp_hint ||
        orderData.delivery_otp ||
        null;
      const tokenMatch = String(orderData.number || "").match(/(\d+)$/);
      const parsedToken =
        orderData.token_number ?? (tokenMatch ? parseInt(tokenMatch[1].slice(-4), 10) || 1 : 1);

      setOrderTrackingStatus("placed");
      setOrderSuccessSummaryOpen(false);
      setAppliedGiftCardCode("");
      setAppliedGiftCardPin("");
      setOrderConfirmed({
        id: orderData.id,
        number: orderData.number,
        invoiceNumber: orderData.invoice_number ?? null,
        totalPaise: orderTotalPaise,
        giftCardDiscountPaise: orderGiftCardDiscountPaise,
        payableTotalPaise: orderPayableTotalPaise,
        subtotalPaise: orderData.subtotal_paise ?? effectiveCartQuote?.subtotal_paise ?? grossSubtotalPaise,
        deliveryFeePaise: orderData.delivery_fee_paise ?? deliveryChargePaise,
        packagingFeePaise: orderData.packaging_fee_paise ?? packagingChargePaise,
        discountPaise: orderData.discount_paise ?? effectiveCartQuote?.discount_paise ?? couponDiscountPaise,
        taxPaise: orderData.tax_paise ?? effectiveCartQuote?.tax_paise ?? 0,
        cgstPaise: orderData.cgst_paise ?? effectiveCartQuote?.cgst_paise ?? 0,
        sgstPaise: orderData.sgst_paise ?? effectiveCartQuote?.sgst_paise ?? 0,
        igstPaise: orderData.igst_paise ?? effectiveCartQuote?.igst_paise ?? 0,
        cgstPct: effectiveCartQuote?.cgst_pct ?? null,
        sgstPct: effectiveCartQuote?.sgst_pct ?? null,
        taxInclusive: effectiveCartQuote?.tax_inclusive ?? true,
        paymentStatus: orderData.payment_status ?? (paidFullyViaGiftCard ? "paid" : "unpaid"),
        couponCode: appliedCouponCode || null,
        customerName: chosenName || "Customer",
        customerPhone: chosenPhone || null,
        customerEmail: isSignedInOrder ? email || null : guestDetails?.email || null,
        customerGstin: gstin.trim() || null,
        fulfillment: "delivery",
        payment: paidFullyViaGiftCard ? "gift_card" : "cod",
        deliverySlot: orderData.delivery_slot ?? (selectedLiveSlotId ? deliverySlot : null),
        estimatedDeliveryLabel: orderData.estimated_delivery_label ?? deliveryPromiseInfo?.estimated_delivery_label ?? null,
        estimatedDeliveryDate: orderData.estimated_delivery_date ?? deliveryPromiseInfo?.estimated_delivery_date ?? null,
        estimatedDeliveryNote: orderData.estimated_delivery_note ?? null,
        trackingToken,
        pickupQr: null,
        qrDataUrl: null,
        deliveryOtp,
        address: chosenAddress || "Doorstep Delivery",
        liveLocationUrl: chosenLat && chosenLng ? `https://www.google.com/maps?q=${chosenLat},${chosenLng}` : liveLocationUrl,
        tokenNumber: parsedToken,
        itemsCount: totalItemsCount,
        createdAt: new Date().toISOString(),
        storeName: displayStoreName,
        items: cartLines.map((l) => ({
          id: l.id,
          name: l.name,
          count: l.count,
          lineTotalPaise: l.lineTotalPaise,
          unitPricePaise: l.count > 0 ? Math.round(l.lineTotalPaise / l.count) : l.lineTotalPaise,
        })),
      });

      const orderRecord = {
        id: orderData.id,
        number: orderData.number,
        total_paise: orderData.total_paise ?? grandTotalPaise,
        fulfillment: "delivery",
        delivery_slot: orderData.delivery_slot ?? null,
        estimated_delivery_label: orderData.estimated_delivery_label ?? null,
        estimated_delivery_date: orderData.estimated_delivery_date ?? null,
        tracking_token: trackingToken,
        customer_auth_mode: isSignedInOrder ? "signed_in" : "guest",
        status: "placed",
        customer_name: chosenName || "Customer",
        customer_phone: chosenPhone,
        created_at: new Date().toISOString(),
        items_count: totalItemsCount,
        address: chosenAddress,
        latitude: chosenLat,
        longitude: chosenLng,
      };
      setActiveTrackingOrder(orderRecord);
      try {
        window.localStorage.setItem("selfx_guest_active_order", JSON.stringify(orderRecord));
      } catch {
        // ignore
      }
      if (isSignedInOrder) {
        setCustomerOrders((prev) => [orderRecord, ...prev.filter((o) => o.number !== orderData.number)]);
      }

      // Clear cart cleanly after confirmed COD order
      setQty({});
      writeStoreCart(slug, {});
      setAppliedCouponCode("");
      setUseLoyaltyPoints(false);
      setPaymentScreenOpen(false);
      setCartDrawerOpen(false);
      setViewMode("catalog");
    } catch {
      setConfirmingPayment(false);
      setPaymentProcessingState(null);
      setPaymentFailedState({
        variant: "failed",
        reason: "Network error occurred while placing your order. Your cart is safely saved.",
        orderNumber: null,
      });
    } finally {
      setSubmittingOrder(false);
    }
  };

  const displayStoreName =
    onlineSettings?.basics?.storeName?.trim() ||
    tenantSettings?.tradeName?.trim() ||
    tenantSettings?.businessName?.trim() ||
    storeName ||
    "Online Store";

  const logoUrl =
    (darkMode && (onlineSettings?.branding?.darkLogoUrl?.trim() || (tenantSettings as any)?.darkLogoUrl?.trim())) ||
    onlineSettings?.branding?.logoUrl?.trim() ||
    (tenantSettings as any)?.logoUrl?.trim() ||
    "";

  const rawThemeStr =
    onlineSettings?.basics?.storeTheme?.trim() ||
    onlineSettings?.themeConfig?.activeTheme?.trim() ||
    "";

  const activeThemeVariant: "default" | "technova" | "littlejoy" | "freshmart" = useMemo(() => {
    const lower = rawThemeStr.toLowerCase();
    if (
      lower.includes("electropulse") ||
      lower.includes("technova") ||
      lower.includes("electronics") ||
      lower.includes("gadget") ||
      lower.includes("appliances")
    ) {
      return "technova";
    }
    if (
      lower.includes("wonderkids") ||
      lower.includes("littlejoy") ||
      lower.includes("kids") ||
      lower.includes("toy") ||
      lower.includes("gifts")
    ) {
      return "littlejoy";
    }
    if (
      lower.includes("verdantmart") ||
      lower.includes("freshmart") ||
      lower.includes("organic") ||
      lower.includes("daily supermarket") ||
      lower.includes("daily needs")
    ) {
      return "freshmart";
    }
    return "default";
  }, [rawThemeStr]);

  const themePalette =
    activeThemeVariant === "technova"
      ? { primary: "#2563eb", secondary: "#0f172a" }
      : activeThemeVariant === "littlejoy"
        ? { primary: "#7c5cfa", secondary: "#ec4899" }
        : activeThemeVariant === "freshmart"
          ? { primary: "#16a34a", secondary: "#f97316" }
          : { primary: "#f26b21", secondary: "#15803d" };
  const savedPrimary = onlineSettings?.basics?.primaryColor?.trim() || onlineSettings?.branding?.primaryColor?.trim() || "";
  const savedSecondary = onlineSettings?.basics?.secondaryColor?.trim() || onlineSettings?.branding?.secondaryColor?.trim() || "";
  const isValidHex = (c: string) => Boolean(c && /^#[0-9a-f]{3,8}$/i.test(c));
  // Guard against stale preset colors carried over when switching back to the Default (Counter) theme
  const OTHER_THEME_PRESET_PRIMARIES = new Set(["#15803d", "#16a34a", "#0c831f", "#2563eb", "#6d5acd", "#7c5cfa"]);
  const normalizedSavedPrimary = isValidHex(savedPrimary) ? savedPrimary.toLowerCase() : "";
  const effectiveSavedPrimary =
    activeThemeVariant === "default" && OTHER_THEME_PRESET_PRIMARIES.has(normalizedSavedPrimary)
      ? ""
      : isValidHex(savedPrimary)
        ? savedPrimary
        : "";
  const effectiveSavedSecondary =
    activeThemeVariant === "default" && OTHER_THEME_PRESET_PRIMARIES.has(normalizedSavedPrimary)
      ? ""
      : isValidHex(savedSecondary)
        ? savedSecondary
        : "";
  const brandPrimaryColor = effectiveSavedPrimary || themePalette.primary;
  const brandSecondaryColor = effectiveSavedSecondary || themePalette.secondary;

  const actionColor = activeThemeVariant === "default"
    ? "#15803d"
    : brandPrimaryColor;
  const unifiedPalette = useMemo(() => {
    const base = getThemePalette(activeThemeVariant, darkMode);
    if (!brandPrimaryColor || !/^#[0-9a-f]{3,8}$/i.test(brandPrimaryColor)) {
      return base;
    }
    const isThemeCanonical =
      brandPrimaryColor.toLowerCase() === themePalette.primary.toLowerCase();
    if (isThemeCanonical) {
      return base;
    }
    return {
      ...base,
      primary: brandPrimaryColor,
      primaryHover: `color-mix(in srgb, ${brandPrimaryColor} 88%, #000000)`,
      primarySoft: `color-mix(in srgb, ${brandPrimaryColor} ${darkMode ? "22%" : "10%"}, ${base.surface})`,
      accent: brandPrimaryColor,
    };
  }, [activeThemeVariant, darkMode, brandPrimaryColor, themePalette.primary]);

  const handleOpenQuickView = useCallback(
    (item: StorefrontProduct, siblings?: StorefrontProduct[]) => {
      if (isMobileViewport()) {
        setQuickViewItem(item);
        setQuickViewSiblings(
          siblings && siblings.length > 0
            ? siblings
            : visibleItems.length > 0
              ? visibleItems
              : items,
        );
      } else {
        setQuickViewItem(null);
        setQuickViewSiblings([]);
        if (activeThemeVariant === "default") {
          setDefaultSubView({ kind: "product", productId: item.id });
        } else {
          setPromotedThemeProduct(item);
        }
        if (typeof window !== "undefined") {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }
    },
    [activeThemeVariant, visibleItems, items],
  );

  const handlePromotedThemeProductHandled = useCallback(() => {
    setPromotedThemeProduct(null);
  }, []);

  const currencySymbol = useMemo(
    () => resolvedCurrency.symbol || resolvedCurrency.code || "₹",
    [resolvedCurrency],
  );

  const handleDownloadInvoicePdf = useCallback(
    async (
      orderIdOrNumber: string,
      displayNumber: string,
      opts?: { token?: string | null; phone?: string | null },
    ) => {
      if (!slug || !orderIdOrNumber) {
        setMessage("Unable to download tax invoice right now.", "error");
        return;
      }
      const key = `${orderIdOrNumber}`;
      setDownloadingInvoiceKey(key);
      try {
        const url = buildStorefrontInvoicePdfUrl(slug, orderIdOrNumber, {
          token: opts?.token || undefined,
          phone: opts?.phone || phone || undefined,
        });
        const res = await downloadStorefrontInvoicePdf(url, `Tax-Invoice-${displayNumber || orderIdOrNumber}.pdf`);
        if (!res.ok) {
          setMessage(res.error || "Could not download tax invoice PDF.", "error");
        }
      } finally {
        setDownloadingInvoiceKey((prev) => (prev === key ? null : prev));
      }
    },
    [slug, phone, setMessage],
  );

  const cartRecommendationMatch = useMemo(() => {
    const inCartEntries = Object.entries(qty).filter(([, c]) => c > 0);
    const inCart = new Set(inCartEntries.map(([id]) => id));
    const itemMap = new Map(items.map((it) => [it.id, it]));
    let cartSubtotalPaise = 0;
    for (const [id, count] of inCartEntries) {
      const cartItem = itemMap.get(id);
      cartSubtotalPaise += (cartItem?.selling_price_paise ?? 0) * count;
    }

    const isEligible = (it: StorefrontProduct, enforceHideOos: boolean) => {
      if (inCart.has(it.id)) return false;
      if (it.is_available === false) return false;
      if (enforceHideOos) {
        if (it.in_stock === false) return false;
        if (it.track_stock !== false && it.on_hand !== undefined && Number(it.on_hand) <= 0) {
          return false;
        }
      }
      return true;
    };

    const inCartCategoryIds = new Set<string>();
    const inCartCategoryNames = new Set<string>();
    for (const id of inCart) {
      const cartItem = itemMap.get(id) as
        | (StorefrontProduct & { category_id?: string | null; sub_category_id?: string | null })
        | undefined;
      if (!cartItem) continue;
      if (cartItem.category_id) inCartCategoryIds.add(String(cartItem.category_id));
      if (cartItem.sub_category_id) inCartCategoryIds.add(String(cartItem.sub_category_id));
      if (cartItem.category) inCartCategoryNames.add(cartItem.category.trim().toLowerCase());
      if (cartItem.sub_category) inCartCategoryNames.add(cartItem.sub_category.trim().toLowerCase());
    }

    const byPriority = (a: PublicRecommendationRule, b: PublicRecommendationRule) =>
      (a.priority ?? 100) - (b.priority ?? 100);
    const activeOnlineRules = recommendationRules.filter(isOnlineRuleActive);
    const itemRules = activeOnlineRules
      .filter((r) => r.trigger_type === "item" && r.trigger_item_id && inCart.has(r.trigger_item_id))
      .sort(byPriority);
    const categoryRules = activeOnlineRules
      .filter((r) => {
        if (r.trigger_type !== "category" || !r.trigger_category_id) return false;
        if (inCartCategoryIds.has(r.trigger_category_id)) return true;
        const catName = (
          r.trigger_category_name ||
          categoryIdNameMap[r.trigger_category_id] ||
          ""
        )
          .trim()
          .toLowerCase();
        return Boolean(catName) && inCartCategoryNames.has(catName);
      })
      .sort(byPriority);
    const cartValueRules = activeOnlineRules
      .filter((r) => {
        if (r.trigger_type !== "cart_value") return false;
        const thresholdPaise = Number(r.min_cart_paise ?? 0);
        return thresholdPaise > 0 && cartSubtotalPaise >= thresholdPaise;
      })
      .sort((a, b) => {
        const diff = Number(b.min_cart_paise ?? 0) - Number(a.min_cart_paise ?? 0);
        return diff !== 0 ? diff : byPriority(a, b);
      });
    const alwaysRules = activeOnlineRules
      .filter((r) => r.trigger_type === "always")
      .sort(byPriority);

    const picked: StorefrontProduct[] = [];
    const seen = new Set<string>();
    const pushItem = (it: StorefrontProduct | undefined, enforceHideOos: boolean): boolean => {
      if (!it || seen.has(it.id) || !isEligible(it, enforceHideOos)) return false;
      seen.add(it.id);
      picked.push(it);
      return true;
    };

    let matchedHeadline = "";
    let hasMatchedRule = false;
    for (const rule of [...itemRules, ...categoryRules, ...cartValueRules, ...alwaysRules]) {
      const enforceHideOos = rule.hide_out_of_stock !== false;
      let ruleContributed = false;
      for (const suggestedId of rule.suggested_item_ids ?? []) {
        if (pushItem(itemMap.get(String(suggestedId)), enforceHideOos)) {
          ruleContributed = true;
        }
        if (picked.length >= 10) break;
      }
      if (ruleContributed) {
        hasMatchedRule = true;
        if (!matchedHeadline && rule.headline?.trim()) {
          matchedHeadline = rule.headline.trim();
        }
      }
      if (picked.length >= 10) break;
    }

    if (picked.length < 10) {
      const pop = items.filter((it) => it.is_popular === true);
      const fallbackPool = pop.length > 0 ? [...pop, ...items] : items;
      for (const it of fallbackPool) {
        pushItem(it, true);
        if (picked.length >= 10) break;
      }
    }

    return {
      items: picked.slice(0, 10).map((it) => ({
        id: it.id,
        name: it.name,
        image_url: productImageFor(it),
        unit: it.unit_short || null,
        selling_price_paise: it.selling_price_paise ?? 0,
        mrp_paise: it.mrp_paise ?? null,
      })),
      headline: matchedHeadline || "Frequently bought together",
      hasMatchedRule,
    };
  }, [items, qty, recommendationRules, categoryIdNameMap]);
  const cartRecommendations = cartRecommendationMatch.items;
  const cartRecommendationHeadline = cartRecommendationMatch.headline;
  const hasMatchedCartRule = cartRecommendationMatch.hasMatchedRule;

  const showConfiguredHero =
    onlineSettings?.hero?.dismissed === true
      ? false
      : onlineSettings?.hero?.enabled === false
        ? false
        : Boolean(
            onlineSettings?.hero?.enabled === true ||
              onlineSettings?.hero?.bannerImageUrl ||
              (onlineSettings?.banners ?? []).some((banner) => banner.enabled !== false),
          );

  const popularShowcase = useMemo(() => {
    const isPop = (item: StorefrontProduct) => {
      if (item.is_popular === true) return true;
      if (item.details && typeof item.details === "object") {
        const d = item.details as Record<string, unknown>;
        return Boolean(d.is_popular || d.featured);
      }
      return false;
    };

    const itemMap = new Map(items.map((it) => [it.id, it]));
    const byPriority = (a: PublicRecommendationRule, b: PublicRecommendationRule) =>
      (a.priority ?? 100) - (b.priority ?? 100);
    const activeOnlineRules = recommendationRules.filter(isOnlineRuleActive).sort(byPriority);
    const orderedCandidates: StorefrontProduct[] = [];
    const seenItemIds = new Set<string>();
    const rulePopularIds = new Set<string>();
    let matchedPopularHeadline = "";

    const isStockPermitted = (it: StorefrontProduct, enforceHideOos: boolean) => {
      if (it.is_available === false) return false;
      if (enforceHideOos) {
        if (it.in_stock === false) return false;
        if (it.track_stock !== false && it.on_hand !== undefined && Number(it.on_hand) <= 0) {
          return false;
        }
      }
      return true;
    };

    const addCandidate = (it: StorefrontProduct | undefined, enforceHideOos: boolean, fromRule = false): boolean => {
      if (!it || seenItemIds.has(it.id) || !isStockPermitted(it, enforceHideOos)) return false;
      seenItemIds.add(it.id);
      if (fromRule) rulePopularIds.add(it.id);
      orderedCandidates.push(it);
      return true;
    };

    // 1. Active online "popular" rules come first
    for (const rule of activeOnlineRules) {
      if (rule.rule_kind === "popular") {
        const enforceHideOos = rule.hide_out_of_stock !== false;
        let contributed = false;
        for (const sid of rule.suggested_item_ids ?? []) {
          if (addCandidate(itemMap.get(String(sid)), enforceHideOos, true)) {
            contributed = true;
          }
        }
        if (contributed && !matchedPopularHeadline && rule.headline?.trim()) {
          matchedPopularHeadline = rule.headline.trim();
        }
      }
    }

    // 2. Legacy popular / featured items follow
    for (const item of items) {
      if (isPop(item)) {
        addCandidate(item, onlineSettings?.basics?.hideOutOfStock === true, false);
      }
    }

    // 3. If still empty, surface active online "always" rules' picks
    if (orderedCandidates.length === 0) {
      for (const rule of activeOnlineRules) {
        if (rule.trigger_type === "always") {
          const enforceHideOos = rule.hide_out_of_stock !== false;
          let contributed = false;
          for (const sid of rule.suggested_item_ids ?? []) {
            if (addCandidate(itemMap.get(String(sid)), enforceHideOos, true)) {
              contributed = true;
            }
          }
          if (contributed && !matchedPopularHeadline && rule.headline?.trim()) {
            matchedPopularHeadline = rule.headline.trim();
          }
        }
      }
    }

    const seenGroups = new Set<string>();
    const list: (StorefrontProduct & {
      variantCount?: number;
      minPricePaise?: number;
      maxPricePaise?: number;
      allVariants?: StorefrontProduct[];
    })[] = [];
    for (const item of orderedCandidates) {
      if (onlineSettings?.basics?.hideOutOfStock === true && (item.is_available === false || item.in_stock === false)) {
        continue;
      }
      if (item.variant_group_id) {
        if (seenGroups.has(item.variant_group_id)) continue;
        seenGroups.add(item.variant_group_id);
        const siblings = items.filter((s) => s.variant_group_id === item.variant_group_id);
        const prices = siblings.map((s) => s.selling_price_paise ?? 0);
        list.push({
          ...item,
          name: item.variant_parent_name || item.name.replace(/\s*\([^)]*\)\s*$/, ""),
          variantCount: siblings.length,
          minPricePaise: Math.min(...prices),
          maxPricePaise: Math.max(...prices),
          allVariants: siblings,
        });
      } else {
        list.push(item);
      }
    }
    return {
      items: list,
      headline: matchedPopularHeadline || null,
      rulePopularIds,
    };
  }, [items, recommendationRules, onlineSettings?.basics?.hideOutOfStock]);
  const popularGroupedItems = popularShowcase.items;

  const showPopularInStorefront =
    (popularItemsSettings?.show_in_storefront ?? onlineSettings?.popularItems?.showInStorefront ?? true) !== false &&
    popularGroupedItems.length > 0;
  const popularSectionTitle =
    popularShowcase.headline ||
    popularItemsSettings?.title?.trim() ||
    onlineSettings?.popularItems?.title?.trim() ||
    "Popular right now";
  const popularSectionSubtitle =
    popularItemsSettings?.subtitle?.trim() || onlineSettings?.popularItems?.subtitle?.trim() || "Most ordered here this month";

  const effectivePopularItemsSettings = useMemo(
    () => ({
      ...(popularItemsSettings ?? {}),
      title: popularSectionTitle,
      subtitle: popularSectionSubtitle,
    }),
    [popularItemsSettings, popularSectionTitle, popularSectionSubtitle],
  );

  const defaultThemeProducts = useMemo(() => {
    if (popularShowcase.rulePopularIds.size === 0) return items;
    return items.map((it) =>
      popularShowcase.rulePopularIds.has(it.id) ? { ...it, is_popular: true } : it,
    );
  }, [items, popularShowcase.rulePopularIds]);

  const effectiveHomeShelves = useMemo(() => {
    const rawShelves = (onlineSettings?.themeConfig as any)?.homeShelves as
      | Array<{ id: string; title: string; source: "popular" | "category" | "subcategory" | "all"; filterValue?: string; enabled: boolean }>
      | undefined;
    const customHeadline = popularShowcase.headline;
    if (!customHeadline) return rawShelves;
    if (Array.isArray(rawShelves) && rawShelves.length > 0) {
      return rawShelves.map((shelf) =>
        shelf.source === "popular"
          ? { ...shelf, title: customHeadline, enabled: shelf.enabled !== false }
          : { ...shelf, enabled: shelf.enabled !== false },
      );
    }
    return [
      { id: "default-popular", title: customHeadline, source: "popular" as const, enabled: true },
      { id: "default-all", title: "Bestsellers", source: "all" as const, enabled: true },
    ];
  }, [onlineSettings?.themeConfig, popularShowcase.headline]);

  const storefrontBlocks = Array.isArray(onlineSettings?.blocks) ? onlineSettings.blocks : [];
  const isBlockEnabled = (blockType: string, fallback = true) => {
    const match = storefrontBlocks.find((b) => b.type === blockType);
    return match ? match.enabled !== false : fallback;
  };

  useEffect(() => {
    const seo = onlineSettings?.seo;
    const storeDisplay =
      onlineSettings?.basics?.storeName?.trim() ||
      storeName ||
      tenantSettings?.tradeName ||
      tenantSettings?.businessName ||
      "Online Store";
    const metaTitle = seo?.metaTitle?.trim() || `${storeDisplay} — Order Online`;
    document.title = metaTitle;

    const upsertMeta = (attr: "name" | "property", key: string, value?: string) => {
      if (!value || !value.trim()) return;
      let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute(attr, key);
        document.head.appendChild(el);
      }
      el.setAttribute("content", value.trim());
    };

    upsertMeta("name", "description", seo?.metaDescription || onlineSettings?.branding?.brandTagline || "");
    upsertMeta("name", "keywords", seo?.metaKeywords || "");
    upsertMeta("name", "robots", seo?.robotsIndex === false ? "noindex,nofollow" : "index,follow");
    upsertMeta("property", "og:title", metaTitle);
    upsertMeta("property", "og:description", seo?.metaDescription || onlineSettings?.branding?.brandTagline || "");
    upsertMeta("property", "og:image", seo?.ogImageUrl || onlineSettings?.branding?.logoUrl || "");

    const favUrl = onlineSettings?.branding?.faviconUrl?.trim();
    if (favUrl) {
      let linkEl = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
      if (!linkEl) {
        linkEl = document.createElement("link");
        linkEl.rel = "icon";
        document.head.appendChild(linkEl);
      }
      linkEl.href = favUrl;
    }

    const scriptId = "selfx-storefront-jsonld";
    const existingScript = document.getElementById(scriptId);
    if (seo?.structuredDataJsonLd === false) {
      existingScript?.remove();
    } else if (storeDisplay) {
      const ld = {
        "@context": "https://schema.org",
        "@type": "Store",
        name: storeDisplay,
        description: seo?.metaDescription || onlineSettings?.branding?.brandTagline || undefined,
        address: storeAddress || undefined,
      };
      const scriptEl = existingScript || document.createElement("script");
      scriptEl.id = scriptId;
      scriptEl.setAttribute("type", "application/ld+json");
      scriptEl.textContent = JSON.stringify(ld);
      if (!existingScript) document.head.appendChild(scriptEl);
    }
  }, [onlineSettings, storeName, storeAddress, tenantSettings]);
  const topbarBg =
    onlineSettings?.topbarFooter?.topbarBgColor?.trim() ||
    brandPrimaryColor;

  const topbarTextColor =
    onlineSettings?.topbarFooter?.topbarTextColor?.trim() ||
    "#ffffff";

  const rawSavedFont = onlineSettings?.basics?.fontFamily?.trim() || "";
  const isLegacyOrDefaultFont =
    !rawSavedFont ||
    rawSavedFont === "inherit" ||
    /^['"]?(inter|plus jakarta sans|dm sans|system-ui)['"]?(\s*,\s*(sans-serif|ui-sans-serif|system-ui))*$/i.test(
      rawSavedFont,
    );
  const fontFamily = isLegacyOrDefaultFont
    ? activeThemeVariant === "default"
      ? "var(--font-dm-sans), var(--font-jakarta), -apple-system, BlinkMacSystemFont, sans-serif"
      : activeThemeVariant === "littlejoy"
        ? "var(--font-nunito), Nunito, ui-sans-serif, sans-serif"
        : "var(--font-jakarta), 'Plus Jakarta Sans', ui-sans-serif, sans-serif"
    : rawSavedFont;

  const appearance = onlineSettings?.appearance;
  const radiusStyle = appearance?.cornerStyle || onlineSettings?.branding?.borderRadiusStyle || "rounded";
  const cardRadiusClass =
    radiusStyle === "sharp"
      ? "rounded-lg"
      : radiusStyle === "pill"
      ? "rounded-3xl"
      : "rounded-2xl";

  const buttonRadiusClass =
    appearance?.addButtonStyle === "pill"
      ? "rounded-full"
      : radiusStyle === "sharp"
      ? "rounded-md"
      : radiusStyle === "pill"
      ? "rounded-full"
      : "rounded-xl";

  const surfaceToneClass = darkMode
    ? "bg-slate-900 border-slate-800"
    : appearance?.surfaceStyle === "high-contrast"
    ? "bg-white border-slate-300"
    : appearance?.surfaceStyle === "tinted"
    ? "bg-white/95 border-slate-200/80"
    : "bg-white";

  const cardShadowClass = (() => {
    const styleChoice = appearance?.menuCardsStyle;
    if (styleChoice === "flat") {
      return darkMode
        ? "shadow-none border border-slate-800 bg-slate-900"
        : "shadow-none border border-transparent bg-white/90";
    }
    if (styleChoice === "elevated") {
      return darkMode
        ? "shadow-lg border border-slate-800 bg-slate-900"
        : "shadow-lg border border-slate-100 bg-white hover:shadow-xl";
    }
    if (styleChoice === "glass") {
      return darkMode
        ? "shadow-sm border border-slate-800 bg-[#111827]"
        : "shadow-sm border border-slate-200 bg-white";
    }
    if (styleChoice === "bordered") {
      return darkMode
        ? "shadow-2xs border border-slate-800 bg-slate-900"
        : `shadow-2xs border ${appearance?.surfaceStyle === "high-contrast" ? "border-slate-300" : "border-slate-200/90"} ${surfaceToneClass} hover:shadow-md`;
    }
    return onlineSettings?.branding?.cardShadowStyle === "flat" || onlineSettings?.branding?.cardShadowStyle === "none"
      ? "shadow-none border border-slate-200 bg-white"
      : onlineSettings?.branding?.cardShadowStyle === "elevated"
      ? "shadow-lg border border-slate-100 hover:shadow-xl bg-white"
      : "shadow-2xs border border-slate-200/90 hover:shadow-md bg-white";
  })();

  const contentMaxWidthClass = resolveContentWidthClass(appearance?.contentWidth);

  const cardPaddingClass =
    appearance?.cardPadding === "compact"
      ? "p-2.5"
      : appearance?.cardPadding === "spacious"
      ? "p-4 sm:p-5"
      : "p-3 sm:p-3.5";

  const imgFitClass = appearance?.imageFit === "contain" ? "object-contain p-1.5" : "object-cover";

  const imgAspectClass =
    appearance?.imageAspectRatio === "portrait"
      ? "aspect-[4/5]"
      : appearance?.imageAspectRatio === "landscape"
      ? "aspect-[4/3]"
      : "aspect-square";

  const headingSizeClass =
    appearance?.headingScale === "compact"
      ? "text-2xl sm:text-3xl"
      : appearance?.headingScale === "large"
      ? "text-4xl sm:text-5xl"
      : "text-3xl sm:text-4xl";

  const topBarStyleResolved: "light" | "dark" | "branded" | "glass" =
    appearance?.topBarStyle ||
    (onlineSettings?.branding?.headerBackground === "Dark Slate" ? "dark" : "light");

  const headerShadowClass =
    appearance?.headerShadow === "none"
      ? "shadow-none"
      : appearance?.headerShadow === "elevated"
      ? "shadow-md"
      : "";

  const hasCustomPageBg = Boolean(
    !darkMode && appearance?.pageBackground && appearance.pageBackground.trim() !== "",
  );
  const pageBaseColor = appearance?.pageBackground?.trim() || "#ffffff";
  const pageBgStyle: { backgroundColor: string } | undefined = !darkMode
    ? { backgroundColor: pageBaseColor }
    : undefined;

  const floatingWhatsappHref = (() => {
    const rawCandidate =
      onlineSettings?.contact?.whatsappNumber ||
      onlineSettings?.contact?.supportPhone ||
      tenantSettings?.supportPhone ||
      onlineSettings?.social?.whatsappChannel ||
      onlineSettings?.social?.whatsapp ||
      "";
    const trimmed = String(rawCandidate).trim();
    if (!trimmed) return null;
    const prefill =
      onlineSettings?.contact?.whatsappPrefillText?.trim() ||
      `Hi ${displayStoreName}, I would like to place an order from your online store.`;
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length < 7) return null;
    return `https://wa.me/${digits}?text=${encodeURIComponent(prefill)}`;
  })();

  const isStoreOffline =
    !loading &&
    (!onlineStoreModuleEnabled || onlineSettings?.basics?.enabled === false || onlineSettings?.basics?.maintenanceMode === true);

  if (isStoreOffline) {
    return (
      <div
        className="min-h-screen bg-slate-50 flex items-center justify-center p-4"
        style={{ fontFamily: fontFamily !== "inherit" ? fontFamily : undefined }}
      >
        <div className="max-w-md w-full rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl space-y-4">
          <div
            className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl text-white shadow-md"
            style={{ backgroundColor: brandPrimaryColor }}
          >
            <Store size={30} />
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-semibold text-amber-800">
            <Clock size={12} />
            {onlineSettings?.basics?.maintenanceMode ? "Scheduled Maintenance" : "Online Ordering Paused"}
          </span>
          <h1 className="text-xl font-bold text-slate-900">{displayStoreName}</h1>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {onlineSettings?.basics?.maintenanceMessage?.trim() ||
              "We are currently updating our catalog and preparing fresh stock. Online ordering will resume shortly!"}
          </p>
          {(onlineSettings?.contact?.supportPhone || floatingWhatsappHref) && (
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-center gap-2.5">
              {onlineSettings?.contact?.supportPhone && (
                <a
                  href={`tel:${onlineSettings.contact.supportPhone}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  <Phone size={14} />
                  <span>Call Store</span>
                </a>
              )}
              {onlineSettings?.contact?.enableFloatingWhatsapp === true && floatingWhatsappHref && (
                <a
                  href={floatingWhatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:opacity-95 transition"
                >
                  <MessageSquare size={14} />
                  <span>WhatsApp Us</span>
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const useCustomThemeCatalog =
    viewMode === "catalog" && !orderConfirmed && !ordersPageOpen && activeThemeVariant !== "default";
  // Mobile bottom navigation is always fixed cleanly on mobile; desktop rail stays hidden
  const showNavDock = true;
  const navDockActiveTab: "home" | "categories" | "orders" | "cart" | "track" | "account" = cartDrawerOpen
    ? "cart"
    : ordersPageOpen || ordersDrawerOpen
      ? "orders"
      : customerProfileOpen || loginModalOpen
        ? "account"
        : defaultSubView.kind === "categories" || defaultSubView.kind === "category_split"
          ? "categories"
          : "home";

  const isLockedCategorySplit =
    viewMode === "catalog" &&
    !orderConfirmed &&
    !ordersPageOpen &&
    activeThemeVariant === "default" &&
    defaultSubView.kind === "category_split";

  const storeVoiceSearchEnabled =
    (onlineSettings?.basics as any)?.voiceSearchEnabled !== false;
  const canUseVoiceAgent =
    aiPublicStatus.voiceAgentReady && storeVoiceSearchEnabled;

  return (
    <div
      data-sf-theme={activeThemeVariant}
      data-storefront-theme={darkMode ? "dark" : "light"}
      className={`${
        isLockedCategorySplit ? "flex h-[100dvh] flex-col overflow-hidden" : "min-h-screen pb-24 md:pb-0"
      } w-full ${darkMode ? "bg-[#0E1015] text-[#F3F5F8]" : "bg-white text-slate-900"} transition-all duration-300 ease-out ${
        voiceDrawerOpen && canUseVoiceAgent ? "pt-[118px] sm:pt-[126px]" : ""
      }`}
      style={{
        ...(pageBgStyle ?? {}),
        fontFamily: fontFamily !== "inherit" ? fontFamily : undefined,
        ["--brand-primary" as any]: brandPrimaryColor,
        ["--brand-secondary" as any]: brandSecondaryColor,
      }}
    >
      {activeThemeVariant !== "default" && (
        <style>{`
          [data-sf-theme] .bg-orange-600,
          [data-sf-theme] .bg-orange-700,
          [data-sf-theme] .hover\\:bg-orange-700:hover,
          [data-sf-theme] .hover\\:bg-orange-600:hover,
          [data-sf-theme] .bg-\\[\\#f97316\\],
          [data-sf-theme] .bg-\\[\\#16a34a\\],
          [data-sf-theme] .hover\\:bg-green-700:hover {
            background-color: ${brandPrimaryColor} !important;
          }
          [data-sf-theme] .text-orange-600,
          [data-sf-theme] .text-orange-700,
          [data-sf-theme] .text-orange-800,
          [data-sf-theme] .text-orange-500,
          [data-sf-theme] .text-\\[\\#16a34a\\] {
            color: ${brandPrimaryColor} !important;
          }
          [data-sf-theme] .bg-orange-50,
          [data-sf-theme] .bg-orange-50\\/50,
          [data-sf-theme] .bg-orange-50\\/60,
          [data-sf-theme] .bg-orange-50\\/70,
          [data-sf-theme] .bg-orange-100,
          [data-sf-theme] .bg-\\[\\#fffcf7\\] {
            background-color: color-mix(in srgb, ${brandPrimaryColor} 12%, var(--sf-tint-base, #ffffff)) !important;
          }
          [data-sf-theme] .border-orange-100,
          [data-sf-theme] .border-orange-200,
          [data-sf-theme] .border-orange-200\\/80,
          [data-sf-theme] .border-orange-300,
          [data-sf-theme] .border-dashed.border-orange-200,
          [data-sf-theme] .border-dashed.border-orange-300 {
            border-color: color-mix(in srgb, ${brandPrimaryColor} 30%, var(--sf-tint-base, #ffffff)) !important;
          }
        `}</style>
      )}

      {/* 1. STORE HEADER (Shown on Checkout / Order Confirmed screens for Default Theme; Catalog view uses the unified Immersive Glass Hero Header below) */}
      {!useCustomThemeCatalog && !ordersPageOpen && (viewMode !== "catalog" || Boolean(orderConfirmed)) && (
        <header
          className={`${
            onlineSettings?.themeConfig?.stickyHeader !== false ? "sticky top-0 z-30" : "relative z-20"
          } border-b ${headerShadowClass} ${
            darkMode ? "border-slate-800 bg-[#111827] text-white" : "border-slate-200 bg-white text-slate-900"
          }`}
        >
          <div className="mx-auto flex h-14 sm:h-16 max-w-7xl items-center justify-between px-3 sm:px-6 gap-2">
            {/* Left: Back to Store + Brand Logo & Store Name */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              {orderConfirmed ? (
                <button
                  type="button"
                  onClick={exitOrderConfirmation}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 sm:px-3.5 text-xs sm:text-[13px] font-bold shadow-2xs transition cursor-pointer shrink-0 active:scale-95 ${
                    darkMode
                      ? "border-slate-700 bg-slate-800/90 text-slate-100 hover:bg-slate-800"
                      : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                  }`}
                  aria-label="Back to Store"
                >
                  <ArrowLeft size={15} className="shrink-0" />
                  <span>Back to Store</span>
                </button>
              ) : viewMode === "checkout" ? (
                <button
                  type="button"
                  onClick={() => {
                    if (checkoutStep === "payment") {
                      setCheckoutStep("details");
                    } else {
                      setViewMode("catalog");
                    }
                  }}
                  className={`flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg border shadow-2xs transition shrink-0 cursor-pointer ${
                    darkMode
                      ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                  aria-label="Back"
                >
                  <ArrowLeft size={16} />
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  if (orderConfirmed) {
                    exitOrderConfirmation();
                  } else {
                    setViewMode("catalog");
                  }
                }}
                className="flex items-center gap-2 sm:gap-2.5 text-left group min-w-0 cursor-pointer"
              >
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={displayStoreName}
                    className="h-8 sm:h-9 w-auto max-w-[96px] sm:max-w-[150px] object-contain shrink-0"
                  />
                ) : (
                  <div
                    className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl text-white shadow-2xs shrink-0"
                    style={{ backgroundColor: brandPrimaryColor }}
                  >
                    <Utensils size={16} />
                  </div>
                )}
                <div className="min-w-0">
                  <h1
                    className={`text-xs sm:text-base font-semibold tracking-tight group-hover:opacity-85 transition truncate max-w-[125px] xs:max-w-[160px] sm:max-w-none ${
                      darkMode || topBarStyleResolved === "dark" || topBarStyleResolved === "branded"
                        ? "text-white"
                        : "text-slate-900"
                    }`}
                  >
                    {displayStoreName}
                  </h1>
                  <p
                    className={`text-[10px] sm:text-[11px] font-medium truncate max-w-[130px] sm:max-w-xs ${
                      darkMode || topBarStyleResolved === "dark" || topBarStyleResolved === "branded"
                        ? "text-white/75"
                        : "text-slate-500"
                    }`}
                  >
                    {onlineSettings?.basics?.storeTagline?.trim() ||
                      onlineSettings?.branding?.brandTagline?.trim() ||
                      (storeAddress ? `Ordering from ${storeAddress.split(",")[0]}` : "Online Ordering")}
                  </p>
                </div>
              </button>
            </div>

            {/* Right Action Icons: Language, Dark mode, Sign in, Orders, and Checkout Button */}
            <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
              {/* Interactive Language Switcher */}
              {showLanguageSwitcherResolved && (
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50/80 px-2 py-1 text-xs font-medium text-slate-700">
                  <Globe size={13} className="text-slate-500 shrink-0" />
                  <select
                    value={selectedLanguage}
                    onChange={(e) => setSelectedLanguage(e.target.value)}
                    aria-label="Language"
                    className="bg-transparent text-xs font-medium text-slate-700 outline-none cursor-pointer"
                  >
                    {availableLanguages.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {countryFlagEmoji(lang.flag)} {lang.code.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Customer Support / Contact Trigger */}
              <button
                type="button"
                onClick={() => setContactModalOpen(true)}
                className="hidden lg:inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                title="Contact Store Support"
              >
                <MessageSquare size={13} className="text-slate-500" />
                <span>Support</span>
              </button>

              {/* Dark mode toggle */}
              {appearance?.enableDarkModeToggle !== false && (
                <button
                  type="button"
                  onClick={() => setDarkMode(!darkMode)}
                  className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition"
                  aria-label="Toggle theme"
                >
                  {darkMode ? <Sun size={14} /> : <Moon size={14} />}
                </button>
              )}

              {/* Sign in / Customer Profile Button */}
              {onlineSettings?.basics?.phoneSignIn !== false && (
              <button
                type="button"
                onClick={() => {
                  if (isVerifiedSignIn) {
                    setCustomerProfileOpen(true);
                    if (phone) void refreshCustomerOrders(phone, true);
                  } else {
                    setLoginModalOpen(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 sm:px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition cursor-pointer"
                aria-label={isVerifiedSignIn ? "Customer Account" : "Sign in"}
              >
                <User size={14} className={isVerifiedSignIn ? "text-emerald-600" : "text-slate-500"} />
                <span className="hidden sm:inline">
                  {isVerifiedSignIn ? (name ? name.split(" ")[0] : `+91 ${phone ? phone.slice(-4) : "User"}`) : "Sign in"}
                </span>
              </button>
              )}

              {/* Orders Tracker Link */}
              {onlineSettings?.topbarFooter?.showOrderTrackingLink !== false && (
                <button
                  type="button"
                  onClick={openStandaloneOrdersPage}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs transition relative cursor-pointer"
                  aria-label="Orders"
                >
                  <FileText size={14} className="text-slate-500" />
                  <span className="hidden sm:inline">Orders</span>
                  {isVerifiedSignIn && customerOrders.length > 0 && (
                    <span
                      className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                      style={{ backgroundColor: brandPrimaryColor }}
                    >
                      {customerOrders.length}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Floating Top-of-Page Notification Popup (Errors, Stock Limits & Status Alerts) */}
      {message && (() => {
        const lowerMsg = message.toLowerCase();
        const inferredError =
          lowerMsg.includes("not valid") ||
          lowerMsg.includes("invalid") ||
          lowerMsg.includes("not found") ||
          lowerMsg.includes("out of stock") ||
          lowerMsg.includes("only ") ||
          lowerMsg.includes("failed") ||
          lowerMsg.includes("could not") ||
          lowerMsg.includes("unable to") ||
          lowerMsg.includes("cannot") ||
          lowerMsg.includes("please enter") ||
          lowerMsg.includes("error") ||
          lowerMsg.includes("not supported") ||
          lowerMsg.includes("unavailable") ||
          lowerMsg.includes("no active") ||
          lowerMsg.includes("outside") ||
          lowerMsg.includes("don't deliver") ||
          lowerMsg.includes("do not deliver") ||
          lowerMsg.includes("delivery zone");
        const inferredSuccess =
          !inferredError &&
          (lowerMsg.includes("signed in") ||
            lowerMsg.includes("updated successfully") ||
            lowerMsg.includes("reordered") ||
            lowerMsg.includes("detected accurately") ||
            lowerMsg.includes("selected for your cart") ||
            lowerMsg.includes("thank you") ||
            lowerMsg.includes("submitted") ||
            lowerMsg.includes("applied") ||
            lowerMsg.includes("saved successfully"));
        const resolvedTone: "error" | "success" | "info" =
          messageTone ?? (inferredError ? "error" : inferredSuccess ? "success" : "info");
        const isError = resolvedTone === "error";
        const isSuccess = resolvedTone === "success";

        return (
          <div
            role={isError ? "alert" : "status"}
            aria-live={isError ? "assertive" : "polite"}
            className="pointer-events-none fixed inset-x-0 top-4 z-[120] flex justify-center px-4"
          >
            <div
              className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl border border-l-4 px-3.5 py-3 shadow-2xl transition-all duration-200 ${
                darkMode
                  ? "border-slate-800 bg-slate-900 text-slate-50"
                  : "border-slate-200 bg-white text-slate-900"
              } ${
                isError
                  ? "border-l-rose-600 dark:border-l-rose-500"
                  : isSuccess
                    ? "border-l-emerald-700 dark:border-l-emerald-500"
                    : ""
              }`}
              style={
                !isError && !isSuccess
                  ? { borderLeftColor: unifiedPalette.primary }
                  : undefined
              }
            >
              <div
                className={`flex size-8 shrink-0 items-center justify-center rounded-xl ${
                  isError
                    ? darkMode
                      ? "bg-rose-500/15 text-rose-400"
                      : "bg-rose-50 text-rose-600"
                    : isSuccess
                      ? darkMode
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-emerald-50 text-emerald-700"
                      : darkMode
                        ? "bg-orange-500/15 text-orange-400"
                        : "bg-orange-50 text-orange-700"
                }`}
              >
                {isError ? (
                  <AlertCircle size={17} />
                ) : isSuccess ? (
                  <CheckCircle2 size={17} />
                ) : (
                  <Info size={17} />
                )}
              </div>
              <p className="min-w-0 flex-1 text-[13px] font-semibold leading-snug">{message}</p>
              <button
                type="button"
                onClick={() => setMessage(null)}
                aria-label="Dismiss notification"
                className={`grid size-7 shrink-0 cursor-pointer place-items-center rounded-full transition ${
                  darkMode
                    ? "text-slate-400 hover:bg-slate-800 hover:text-white"
                    : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                }`}
              >
                <X size={15} />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Storefront Availability Closed Banner (Non-default themes; default theme renders its own Zepto/Blinkit banner inside DefaultStorefrontTheme) */}
      {!openNow && !orderConfirmed && activeThemeVariant !== "default" && (
        <div className="mx-auto mt-3 max-w-7xl px-3.5 sm:px-6">
          <div
            role="status"
            aria-live="polite"
            className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-[0_6px_20px_-12px_rgba(15,23,42,0.45)] ${
              darkMode
                ? "border-amber-400/25 bg-[#181C26] text-[#F3F5F8]"
                : "border-slate-800/80 bg-[#1C202B] text-white"
            }`}
          >
            <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
              <div className="mt-0.5 sm:mt-0 flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/25">
                <Moon size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[13.5px] font-bold text-white">Currently Closed</span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/30 bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                    <Clock size={11} />
                    <span>{storeNextOpenLabel || "Opens soon"}</span>
                  </span>
                </div>
                <p className="mt-0.5 text-[12.5px] text-slate-300">
                  {storeClosedMessage ||
                    "Browse our catalog and come back during store hours."}
                </p>
              </div>
            </div>
            {storeHoursLabel ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.07] px-3 py-1 text-[11.5px] font-medium text-slate-200">
                <Clock size={12} className="text-amber-300/90" />
                <span>{storeHoursLabel}</span>
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* Order Confirmation Screen (Prepaid processing renders full-screen via StorefrontPaymentProcessing) */}
      {orderConfirmed && (() => {
        const softTint = darkMode
          ? `color-mix(in srgb, ${brandPrimaryColor} 18%, #151923)`
          : `color-mix(in srgb, ${brandPrimaryColor} 11%, #ffffff)`;
        const isGiftCardPaid =
          orderConfirmed.payment === "gift_card" || orderConfirmed.payment === "gift_voucher";
        const payLabel = isGiftCardPaid
          ? "Paid via Gift Card"
          : orderConfirmed.payment === "cod"
            ? "Cash on delivery"
            : orderConfirmed.payment.replace(/_/g, " ");
        const mapHref =
          orderConfirmed.liveLocationUrl ||
          (orderConfirmed.address && orderConfirmed.address !== "Store Counter"
            ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(orderConfirmed.address)}`
            : null);
        const trackHref = buildTrackOrderHref({
          number: orderConfirmed.number,
          trackingToken: orderConfirmed.trackingToken,
        });
        const resolvedOtp = orderConfirmed.deliveryOtp || null;

        return (
          <div className="mx-auto mt-4 sm:mt-8 max-w-lg px-3.5 sm:px-5 pb-14 space-y-4">
            {/* Sleek Celebration Hero Card (Zero duplicate Back button — sticky header renders Back to Store) */}
            <OrderCelebrationHero
              brandPrimaryColor={brandPrimaryColor}
              darkMode={darkMode}
              storeName={orderConfirmed.storeName || displayStoreName}
              storeAddress={storeAddress}
              orderNumber={orderConfirmed.number}
              deliveryOtp={resolvedOtp}
              estimatedDeliveryLabel={orderConfirmed.estimatedDeliveryLabel}
              trackHref={trackHref}
              onContinueShopping={exitOrderConfirmation}
              onBackToStore={exitOrderConfirmation}
              onRefreshStatus={() => void refreshConfirmedOrderStatus()}
              refreshingStatus={refreshingOrderStatus}
              hideTopBackButton
            />

            {/* Collapsible Order Summary Card */}
            <div
              className={`rounded-3xl border p-5 shadow-xs space-y-4 ${
                darkMode
                  ? "border-[#2A303C] bg-[#151923] text-[#F3F5F8]"
                  : "border-slate-200/85 bg-white text-slate-900"
              }`}
            >
              <button
                type="button"
                onClick={() => setOrderSuccessSummaryOpen((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
              >
                <div>
                  <h3
                    className={`text-[15.5px] font-bold ${
                      darkMode ? "text-white" : "text-slate-900"
                    }`}
                  >
                    Order summary
                  </h3>
                  <p
                    className={`text-[12.5px] font-medium ${
                      darkMode ? "text-slate-400" : "text-slate-500"
                    }`}
                  >
                    {orderConfirmed.itemsCount
                      ? `${orderConfirmed.itemsCount} ${orderConfirmed.itemsCount === 1 ? "item" : "items"} · `
                      : ""}
                    {formatStorePrice(orderConfirmed.totalPaise)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-1 text-[11.5px] font-bold ${
                      isGiftCardPaid
                        ? darkMode
                          ? "border-emerald-800/60 bg-emerald-950/50 text-emerald-300"
                          : "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : darkMode
                          ? "border-amber-800/60 bg-amber-950/50 text-amber-300 capitalize"
                          : "border-amber-200 bg-amber-50 text-amber-800 capitalize"
                    }`}
                  >
                    {payLabel}
                  </span>
                  <ChevronDown
                    size={16}
                    className={`transition-transform ${
                      darkMode ? "text-slate-400" : "text-slate-400"
                    } ${orderSuccessSummaryOpen ? "rotate-180" : ""}`}
                  />
                </div>
              </button>

              {orderSuccessSummaryOpen && (
                <div
                  className={`space-y-3 border-t pt-3.5 ${
                    darkMode ? "border-[#2A303C]" : "border-slate-100"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      style={{ backgroundColor: softTint, color: brandPrimaryColor }}
                      className="flex size-9 shrink-0 items-center justify-center rounded-xl"
                    >
                      <Truck size={16} />
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Order Type
                      </p>
                      <p
                        className={`text-[13.5px] font-semibold ${
                          darkMode ? "text-slate-100" : "text-slate-900"
                        }`}
                      >
                        Doorstep Delivery
                        {orderConfirmed.deliverySlot ? ` · ${orderConfirmed.deliverySlot}` : ""}
                      </p>
                      {orderConfirmed.estimatedDeliveryLabel && (
                        <p className="mt-0.5 text-[12.5px] font-semibold text-emerald-600 dark:text-emerald-400">
                          {orderConfirmed.estimatedDeliveryLabel}
                        </p>
                      )}
                      {orderConfirmed.estimatedDeliveryNote && (
                        <p
                          className={`mt-0.5 text-[12px] ${
                            darkMode ? "text-slate-400" : "text-slate-500"
                          }`}
                        >
                          {orderConfirmed.estimatedDeliveryNote}
                        </p>
                      )}
                    </div>
                  </div>

                  {orderConfirmed.address && (
                    <div
                      className={`flex items-start gap-3 border-t pt-3 ${
                        darkMode ? "border-[#2A303C]" : "border-slate-100"
                      }`}
                    >
                      <div
                        style={{ backgroundColor: softTint, color: brandPrimaryColor }}
                        className="flex size-9 shrink-0 items-center justify-center rounded-xl"
                      >
                        <MapPin size={16} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                          Delivering To
                        </p>
                        <p
                          className={`mt-0.5 text-[13px] font-semibold leading-relaxed ${
                            darkMode ? "text-slate-100" : "text-slate-900"
                          }`}
                        >
                          {orderConfirmed.address}
                        </p>
                        {mapHref && (
                          <a
                            href={mapHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: brandPrimaryColor }}
                            className="mt-1 inline-flex items-center gap-1 text-[12.5px] font-bold hover:underline"
                          >
                            <Navigation size={12} />
                            <span>Open in Maps</span>
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {orderConfirmed.items && orderConfirmed.items.length > 0 && (
                    <div
                      className={`space-y-2 border-t pt-3 ${
                        darkMode ? "border-[#2A303C]" : "border-slate-100"
                      }`}
                    >
                      {orderConfirmed.items.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-2 text-[13px]">
                          <span className={darkMode ? "text-slate-300" : "text-slate-600"}>
                            {item.count}×{" "}
                            <span
                              className={`font-semibold ${
                                darkMode ? "text-slate-100" : "text-slate-800"
                              }`}
                            >
                              {item.name}
                            </span>
                          </span>
                          <span
                            className={`font-bold tabular-nums ${
                              darkMode ? "text-white" : "text-slate-900"
                            }`}
                          >
                            {formatStorePrice(item.lineTotalPaise)}
                          </span>
                        </div>
                      ))}
                      {(orderConfirmed.giftCardDiscountPaise ?? 0) > 0 && (
                        <div className="mt-2 pt-2 border-t border-dashed border-slate-200 dark:border-slate-700 space-y-1 text-[12.5px]">
                          <div className="flex items-center justify-between font-semibold text-emerald-600 dark:text-emerald-400">
                            <span>Paid via Gift Card</span>
                            <span className="tabular-nums">
                              -{formatStorePrice(orderConfirmed.giftCardDiscountPaise ?? 0)}
                            </span>
                          </div>
                          {typeof orderConfirmed.payableTotalPaise === "number" &&
                            orderConfirmed.payableTotalPaise > 0 && (
                              <div className="flex items-center justify-between font-semibold">
                                <span className={darkMode ? "text-slate-300" : "text-slate-600"}>
                                  {orderConfirmed.payment === "cod" ? "Payable on Delivery" : "Paid Online"}
                                </span>
                                <span className="tabular-nums">
                                  {formatStorePrice(orderConfirmed.payableTotalPaise)}
                                </span>
                              </div>
                            )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-1.5 pt-1 text-[12px] font-medium text-slate-400">
              <Lock size={12} />
              <span>Secure · Your order &amp; payment details are protected.</span>
            </div>
          </div>
        );
      })()}

      {/* 2A. INDUSTRY THEMED CATALOG VIEWS (ElectroPulse, WonderKids, VerdantMart) */}
      {useCustomThemeCatalog && (
        <StorefrontThemedCatalog
          themeVariant={activeThemeVariant as "technova" | "littlejoy" | "freshmart"}
          displayStoreName={displayStoreName}
          logoUrl={logoUrl}
          brandPrimaryColor={brandPrimaryColor}
          brandSecondaryColor={brandSecondaryColor}
          onlineSettings={onlineSettings}
          storeAddress={storeAddress}
          hours={hours}
          openNow={openNow}
          items={items}
          visibleItems={visibleItems}
          categoriesWithCounts={categoriesWithCounts}
          catalogItems={visibleGroupedItems}
          onAddProduct={(item) => {
            if (item.is_available === false || item.in_stock === false) return;
            if (item.variantCount && item.variantCount > 1 && item.allVariants?.length) {
              setVariantModalItem({
                parentName: item.variant_parent_name || item.name,
                category: item.category,
                image: productImageFor(item),
                variants: item.allVariants,
              });
              setStorefrontSelectedVariantId(item.allVariants[0]?.id || item.id);
              setStorefrontVariantQty(1);
              return;
            }
            updateItemQty(item.id, (qty[item.id] || 0) + 1);
          }}
          activeCategory={activeCategory}
          setActiveCategory={setActiveCategory}
          query={query}
          setQuery={setQuery}
          sortBy={sortBy}
          setSortBy={setSortBy}
          qty={qty}
          updateItemQty={updateItemQty}
          totalItemsCount={totalItemsCount}
          grandTotalPaise={grandTotalPaise}
          formatPrice={formatStorePrice}
          productImageFor={productImageFor}
          onOpenCart={() => setCartDrawerOpen(true)}
          onOpenLogin={() => {
            if (isVerifiedSignIn || storefrontCustomer) {
              setCustomerProfileOpen(true);
              void refreshCustomerOrders(undefined, true);
            } else {
              setLoginModalOpen(true);
            }
          }}
          onOpenOrders={openStandaloneOrdersPage}
          onOpenQuickView={handleOpenQuickView}
          promotedProduct={promotedThemeProduct}
          onPromotedProductHandled={handlePromotedThemeProductHandled}
          onOpenTryOn={(item) => setTryOnItem(item)}
          onSelectFashionSize={(item) => openFashionPicker(item)}
          tryonEnabled={Boolean(tryonConfig.enabled)}
          onOpenContactModal={() => setContactModalOpen(true)}
          onOpenVoiceAgent={canUseVoiceAgent ? () => setVoiceDrawerOpen(true) : undefined}
          onOpenAddressModal={() => {
            if (storefrontCustomer) setAddressSheetOpen(true);
            else setLocationModalOpen(true);
          }}
          selectedAddressLabel={
            activeDbAddress?.label || guestDetails?.address || address || ""
          }
          deliveryPromiseLabel={
            deliveryPromiseInfo?.badge_label || deliveryPromiseInfo?.summary_label || ""
          }
          isSignedIn={Boolean(isVerifiedSignIn || storefrontCustomer)}
          showThemeFooter={false}
          wishlistIds={wishlistIds}
          onToggleWishlist={handleToggleWishlist}
          customerPhone={phone}
          customerOrdersCount={customerOrders.length}
          selectedLanguage={selectedLanguage}
          setSelectedLanguage={setSelectedLanguage}
          availableLanguages={availableLanguages}
          currencyMeta={resolvedCurrency}
          showLanguageSwitcher={showLanguageSwitcherResolved}
          darkMode={darkMode}
          setDarkMode={setDarkMode}
          newsletterEmail={newsletterEmail}
          setNewsletterEmail={(v) => {
            setNewsletterEmail(v);
            if (newsletterError) setNewsletterError(null);
          }}
          onSubscribeNewsletter={() => void handleSubscribeNewsletter()}
          newsletterSubscribed={newsletterSubscribed}
          pincode={pincode}
          setPincode={setPincode}
          pincodeStatus={
            pincodeChecking
              ? "Checking delivery availability..."
              : pincodeClosedNotice && pincodeStatus
                ? `${pincodeStatus} · ${pincodeClosedNotice}`
                : pincodeStatus
          }
          onCheckPincode={() => void handleCheckPincode()}
          popularItems={popularGroupedItems}
          popularItemsSettings={effectivePopularItemsSettings}
        />
      )}

      {/* 2B. DEFAULT THEME CATALOG VIEW (Zepto / Grab2Buy Advanced Quick-Commerce UI) */}
      {viewMode === "catalog" && !orderConfirmed && !ordersPageOpen && activeThemeVariant === "default" && (
        <DefaultStorefrontTheme
          storeName={displayStoreName}
          storeSlug={slug}
          logoUrl={logoUrl}
          primaryColor={brandPrimaryColor}
          darkMode={darkMode}
          onlineSettings={onlineSettings}
          deliveryAddressLabel={
            activeDbAddress?.full_address || guestDetails?.address || address || storeAddress || "Select delivery location"
          }
          deliveryEtaLabel={
            deliveryPromiseInfo?.badge_label || deliveryPromiseInfo?.summary_label || "Fast doorstep delivery"
          }
          storeOpenNow={openNow}
          storeNextOpenLabel={storeNextOpenLabel}
          storeHoursLabel={storeHoursLabel}
          storeClosedMessage={storeClosedMessage}
          allowScheduledWhenClosed={allowScheduledWhenClosed}
          storeHoursText={storeHoursLabel || hours || onlineSettings?.contact?.openingHoursText || "Open today"}
          minOrderRupees={Number(onlineSettings?.basics?.minOrderAmount || 0)}
          showStoreNameInHeader={(onlineSettings?.basics as any)?.showStoreNameInHeader === true}
          topLeftDisplay={(onlineSettings?.basics as any)?.topLeftDisplay || (onlineSettings?.appearance as any)?.topLeftDisplay || "logo_only"}
          searchPlaceholderTerms={
            (onlineSettings?.appearance as any)?.searchPlaceholderTerms ||
            "Milk, Atta, Rice, Snacks, Beverages"
          }
          searchPlaceholderTransition={(onlineSettings?.appearance as any)?.searchPlaceholderTransition || "fade"}
          voiceSearchEnabled={canUseVoiceAgent}
          showCategoryImages={
            (onlineSettings?.basics as any)?.showCategoryImages ??
            onlineSettings?.themeConfig?.showCategoryImages !== false
          }
          showBanners={
            onlineSettings?.themeConfig?.showBanners !== false &&
            Array.isArray(onlineSettings?.banners) &&
            onlineSettings.banners.some((b: any) => b.enabled !== false)
          }
          bannerLayout={(onlineSettings?.themeConfig as any)?.bannerLayout}
          showCollections={onlineSettings?.themeConfig?.showCollections}
          collections={onlineSettings?.collections}
          blocks={onlineSettings?.blocks}
          showMrpStrike={onlineSettings?.themeConfig?.showMrpStrike !== false}
          showDiscountBadge={onlineSettings?.themeConfig?.showDiscountPercentageBadge !== false}
          showQuickViewModal={onlineSettings?.themeConfig?.showQuickViewModal !== false}
          showWishlist={onlineSettings?.themeConfig?.showAddToWishlist !== false}
          showSearchBar={(onlineSettings?.appearance as any)?.showSearchBar !== false}
          showSortDropdown={(onlineSettings?.appearance as any)?.showSortDropdown !== false}
          showStoreStatusBadge={false}
          enableDarkModeToggle={(onlineSettings?.appearance as any)?.enableDarkModeToggle !== false}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          imageAspectRatio={(onlineSettings?.appearance as any)?.imageAspectRatio || "square"}
          imageFit={(onlineSettings?.appearance as any)?.imageFit || "cover"}
          contentWidth={(onlineSettings?.appearance as any)?.contentWidth || "standard"}
          surfaceStyle={appearance?.surfaceStyle}
          topBarStyle={topBarStyleResolved}
          menuCardsStyle={appearance?.menuCardsStyle}
          headerShadow={appearance?.headerShadow ?? "subtle"}
          hasCustomPageBackground={hasCustomPageBg}
          stickyHeader={onlineSettings?.themeConfig?.stickyHeader !== false}
          pageBgMode={(onlineSettings?.appearance as any)?.pageBgMode || "clean"}
          cornerStyle={(onlineSettings?.appearance as any)?.cornerStyle || "rounded"}
          showLanguageSwitcher={showLanguageSwitcherResolved}
          enabledLanguages={availableLanguages.map((l) => l.code)}
          availableLanguages={availableLanguages}
          currencyMeta={resolvedCurrency}
          currentLanguage={selectedLanguage}
          onChangeLanguage={setSelectedLanguage}
          lowStockThreshold={Number((onlineSettings?.basics as any)?.lowStockBadgeThreshold ?? (onlineSettings?.basics as any)?.lowStockThreshold ?? 0)}
          autoHideOutOfStock={
            (onlineSettings?.basics as any)?.outOfStockBehavior ||
            (onlineSettings?.basics?.hideOutOfStock === true ? "hide" : "mark")
          }
          maintenanceMode={(onlineSettings?.basics as any)?.maintenanceMode === true}
          maintenanceMessage={(onlineSettings?.basics as any)?.maintenanceMessage}
          showFooter={false}
          isSignedIn={Boolean(isVerifiedSignIn || storefrontCustomer)}
          customerName={name ? name.split(" ")[0] : undefined}
          customerAddresses={dbAddresses}
          onRatingUpdated={(productId, avgRating, reviewCount) => {
            setItems((prev) =>
              prev.map((it) =>
                it.id === productId
                  ? { ...it, avg_rating: avgRating, review_count: reviewCount }
                  : it,
              ),
            );
          }}
          products={defaultThemeProducts}
          categories={categoriesWithCounts
            .filter((c) => c.name !== "All")
            .map((c) => ({ name: c.name, image: c.image, count: c.count }))}
          subcategories={subcategoryCatalog}
          banners={
            Array.isArray(onlineSettings?.banners)
              ? (onlineSettings.banners as any[])
              : []
          }
          homeShelves={effectiveHomeShelves}
          cart={qty}
          wishlistIds={wishlistIds}
          subView={defaultSubView}
          onChangeSubView={setDefaultSubView}
          onAddToCart={(item) => updateItemQty(item.id, (qty[item.id] || 0) + 1)}
          onUpdateCartQty={(itemId, delta) => updateItemQty(itemId, Math.max(0, (qty[itemId] || 0) + delta))}
          onToggleWishlist={handleToggleWishlist}
          onOpenAddressModal={() => {
            if (storefrontCustomer) setAddressSheetOpen(true);
            else setLocationModalOpen(true);
          }}
          onOpenAuthModal={() => {
            if (isVerifiedSignIn || storefrontCustomer) {
              setCustomerProfileOpen(true);
              void refreshCustomerOrders(undefined, true);
            } else {
              setLoginModalOpen(true);
            }
          }}
          onOpenOrders={openStandaloneOrdersPage}
          ordersCount={isVerifiedSignIn ? customerOrders.length : 0}
          onOpenCart={() => setCartDrawerOpen(true)}
          onOpenVoiceAgent={canUseVoiceAgent ? () => setVoiceDrawerOpen(true) : undefined}
          tryonEnabled={Boolean(tryonConfig.enabled)}
          onOpenTryOn={(item) => setTryOnItem(item as StorefrontProduct)}
          onSelectFashionSize={(item) => openFashionPicker(item as StorefrontProduct)}
          onOpenVariantPicker={(group) => {
            const byId = new Map(items.map((p) => [p.id, p]));
            const resolvedVariants = group.variants
              .map((v) => byId.get(v.id) ?? (v as unknown as StorefrontProduct))
              .filter(Boolean);
            if (resolvedVariants.length === 0) return;
            const firstInStock =
              resolvedVariants.find((v) => v.id === group.selectedVariantId && v.in_stock !== false && v.is_available !== false) ??
              resolvedVariants.find((v) => v.in_stock !== false && v.is_available !== false) ??
              resolvedVariants[0];
            setStorefrontSelectedVariantId(firstInStock.id);
            setStorefrontVariantQty(1);
            setVariantModalItem({
              parentName: group.parentName,
              category: group.category ?? null,
              image: group.image ?? productImageFor(firstInStock),
              variants: resolvedVariants,
            });
          }}
          formatMoney={(p) => formatStorefrontMoney(p ?? 0, resolvedCurrency)}
        />
      )}

      {/* 2C. DEDICATED STANDALONE ORDERS PAGE (Full-Page Experience, Separate from Profile Drawer) */}
      {ordersPageOpen && !orderConfirmed && (
        <StorefrontOrdersPage
          slug={slug}
          storeName={displayStoreName}
          palette={unifiedPalette}
          darkMode={darkMode}
          isSignedIn={Boolean(isVerifiedSignIn || storefrontCustomer)}
          phoneSignInEnabled={onlineSettings?.basics?.phoneSignIn !== false}
          customerPhone={storefrontCustomer?.phone || phone}
          customerName={name}
          customerEmail={email}
          customerGstin={gstin}
          orders={customerOrders}
          loadingOrders={loadingOrders}
          customerReturns={customerReturns}
          returnPolicy={returnPolicy}
          downloadingInvoiceKey={downloadingInvoiceKey}
          formatPrice={formatStorePrice}
          resolveLineImage={(line) => {
            if (line?.image_url) return line.image_url;
            if (line?.image) return line.image;
            const matched = items.find(
              (it) =>
                (line?.store_item_id && it.id === line.store_item_id) ||
                (line?.name && it.name.toLowerCase().trim() === line.name.toLowerCase().trim()),
            );
            return matched ? productImageFor(matched) : null;
          }}
          onBack={() => {
            setOrdersPageOpen(false);
            if (typeof window !== "undefined") {
              window.scrollTo({ top: 0, behavior: "smooth" });
            }
          }}
          onRefresh={() => {
            void refreshCustomerOrders(phone, true);
            void refreshCustomerReturns(slug, storefrontCustomer?.phone || phone);
          }}
          onOpenSignIn={() => {
            setCustomerAuthMode("signed_in");
            setLoginModalOpen(true);
          }}
          onReorder={handleReorder}
          onDownloadInvoicePdf={(orderIdOrNumber, displayNumber, opts) => {
            void handleDownloadInvoicePdf(orderIdOrNumber, displayNumber, opts);
          }}
          onRequestReturn={(ord) => openReturnModalForOrder(ord)}
          onViewReturn={(returnId) => {
            setHighlightedReturnId(returnId);
            setProfileRefundsOpen(true);
            void refreshCustomerReturns(slug, storefrontCustomer?.phone || phone);
          }}
          onCancelOrder={handleCancelOrder}
          onFeedbackSaved={(orderIdOrNumber, feedback) => {
            setCustomerOrders((prev) =>
              prev.map((o) =>
                String(o?.id || o?.number || "") === orderIdOrNumber
                  ? { ...o, delivery_rating: feedback }
                  : o,
              ),
            );
          }}
        />
      )}

      {/* 3. UNIFIED THEME-AGNOSTIC CART, ADDRESS, AUTH & PAYMENT FLOW (Drawer OR Full-Page) */}
      <StorefrontCartView
        open={cartDrawerOpen && !paymentScreenOpen && !paymentProcessingState && !paymentFailedState && !orderConfirmed}
        mode={cartViewModeSetting}
        palette={unifiedPalette}
        storeName={displayStoreName}
        storeSlug={slug}
        currencySymbol={currencySymbol}
        cart={qty}
        quote={effectiveCartQuote}
        quoteLoading={cartQuoteLoading}
        quoteError={cartQuoteError}
        onRetryQuote={() => setCartQuoteRetryTick((n) => n + 1)}
        deliveryPromise={deliveryPromiseInfo}
        coupons={publicCoupons}
        promotions={publicPromotions}
        appliedCouponCode={appliedCouponCode}
        onApplyCoupon={(code) => {
          setAppliedCouponCode(code.trim().toUpperCase());
        }}
        onRemoveCoupon={() => {
          setAppliedCouponCode("");
        }}
        giftCardsEnabled={giftCardsEnabled}
        appliedGiftCardCode={appliedGiftCardCode}
        appliedGiftCardPin={appliedGiftCardPin}
        onApplyGiftCard={(code, pin) => {
          if (!giftCardsEnabled) return;
          setAppliedGiftCardCode(code.trim().toUpperCase());
          setAppliedGiftCardPin((pin || "").trim());
        }}
        onRemoveGiftCard={() => {
          setAppliedGiftCardCode("");
          setAppliedGiftCardPin("");
        }}
        recommendations={cartRecommendations}
        recommendationHeadline={cartRecommendationHeadline}
        showRuleRecommendations={hasMatchedCartRule}
        hasDeliverySlots={hasDeliverySlotsFlag}
        slotDate={deliverySlotDate}
        onSlotDateChange={setDeliverySlotDate}
        liveSlots={liveFulfillmentSlots.map((s) => ({
          ...s,
          date: deliverySlotDate,
        }))}
        selectedSlotId={selectedLiveSlotId || null}
        onSelectSlot={(slot) => {
          setSelectedLiveSlotId(slot?.id || "");
          setDeliverySlot(slot?.label || "");
        }}
        scheduleOpenTrigger={scheduleOpenTrigger}
        specialInstructions={specialInstructions}
        onSpecialInstructionsChange={setSpecialInstructions}
        gstin={gstin}
        onGstinChange={setGstin}
        useLoyaltyPoints={useLoyaltyPoints}
        onToggleLoyaltyPoints={setUseLoyaltyPoints}
        customer={storefrontCustomer}
        selectedAddress={activeDbAddress}
        guestDetails={guestDetails}
        guestCheckoutEnabled={onlineSettings?.basics?.guestCheckout !== false}
        cancellationPolicyText={
          ((onlineSettings as any)?.returns?.policyNotice &&
            String((onlineSettings as any).returns.policyNotice).trim()) ||
          ((onlineSettings as any)?.returns?.policy_notice &&
            String((onlineSettings as any).returns.policy_notice).trim()) ||
          ((onlineSettings as any)?.policies?.refundPolicyText &&
            String((onlineSettings as any).policies.refundPolicyText).trim()) ||
          (onlineSettings?.checkout?.cancellationPolicyText &&
            String(onlineSettings.checkout.cancellationPolicyText).trim()) ||
          null
        }
        onUpdateQty={(itemId, nextQty) => updateItemQty(itemId, nextQty)}
        onRemoveUnavailableAll={(ids) => {
          setQty((prev) => {
            const next = { ...prev };
            for (const id of ids) delete next[id];
            return next;
          });
        }}
        onOpenAddressSheet={() => {
          if (storefrontCustomer) {
            setAddressSheetOpen(true);
          } else {
            setAuthGateInitialMode("guest");
            setAuthGateOpen(true);
          }
        }}
        onOpenAuthGate={(m) => {
          setAuthGateInitialMode(m || "login");
          setAuthGateOpen(true);
        }}
        onProceedToPay={handleProceedToPayment}
        proceedingToPay={openingPaymentScreen}
        onClose={() => setCartDrawerOpen(false)}
        storeOpenNow={openNow}
        storeNextOpenLabel={storeNextOpenLabel}
        storeHoursLabel={storeHoursLabel}
        storeClosedMessage={storeClosedMessage}
        allowScheduledWhenClosed={allowScheduledWhenClosed}
      />

      {/* Smooth Animated Transition Overlay when moving from Cart -> Payment Screen */}
      {openingPaymentScreen && (
        <div
          className="fixed inset-0 z-[120] flex flex-col items-center justify-center px-6 sf-sheet-in"
          style={{ backgroundColor: unifiedPalette.surface, color: unifiedPalette.text }}
          role="status"
          aria-live="polite"
        >
          <div className="relative mb-5 flex size-20 items-center justify-center">
            <span
              className="absolute inset-0 animate-spin rounded-full border-[3px] border-transparent"
              style={{
                borderTopColor: unifiedPalette.primary,
                borderRightColor: unifiedPalette.accent,
                animationDuration: "0.85s",
              }}
            />
            <div
              className="flex size-14 items-center justify-center rounded-full"
              style={{ backgroundColor: unifiedPalette.primarySoft, color: unifiedPalette.primary }}
            >
              <Lock className="size-6" />
            </div>
          </div>
          <p className="text-[16px] font-bold" style={{ color: unifiedPalette.text }}>
            Opening Secure Payment…
          </p>
          <p className="mt-1 text-[12.5px]" style={{ color: unifiedPalette.muted }}>
            Verifying your cart &amp; store payment options
          </p>
        </div>
      )}

      {/* Saved Addresses Sheet (DB-backed CRUD — available in Cart, Header, & Profile) */}
      <StorefrontAddressSheet
        open={addressSheetOpen}
        storeSlug={slug}
        palette={unifiedPalette}
        addresses={dbAddresses}
        selectedAddressId={activeDbAddress?.id || null}
        customerDefaultName={storefrontCustomer?.name || name}
        customerDefaultPhone={storefrontCustomer?.phone || phone}
        onClose={() => setAddressSheetOpen(false)}
        onSelect={(addr) => {
          setSelectedDbAddressId(addr.id);
          setAddress(addr.full_address);
          setLandmark(addr.landmark || "");
          setPincode(addr.pincode || "");
          setActivePincode(addr.pincode || "");
          const nextCoords = toValidBuyerCoords(addr.latitude, addr.longitude);
          setLatitude(nextCoords ? nextCoords.lat : null);
          setLongitude(nextCoords ? nextCoords.lng : null);
          setBuyerCoords(nextCoords);
          setAddressSheetOpen(false);
        }}
        onAddressesChange={(nextAddrs) => {
          setDbAddresses(nextAddrs);
          const sess = readCustomerSession();
          if (sess) {
            writeCustomerSession({ ...sess, addresses: nextAddrs });
          }
          if (nextAddrs.length > 0 && !nextAddrs.some((a) => a.id === selectedDbAddressId)) {
            const def = nextAddrs.find((a) => a.is_default) || nextAddrs[0];
            if (def) {
              setSelectedDbAddressId(def.id);
              setAddress(def.full_address);
              setLandmark(def.landmark || "");
              setPincode(def.pincode || "");
              setActivePincode(def.pincode || "");
              const defCoords = toValidBuyerCoords(def.latitude, def.longitude);
              setLatitude(defCoords ? defCoords.lat : null);
              setLongitude(defCoords ? defCoords.lng : null);
              setBuyerCoords(defCoords);
            }
          }
        }}
        onPickOnMap={(cb) => {
          pendingMapCallbackRef.current = cb;
          setLocationModalOpen(true);
        }}
      />

      {/* Compact Login / Guest Gate opened directly from Cart (Eliminates Image 6 Form) */}
      <StorefrontAuthGateModal
        open={authGateOpen}
        storeSlug={slug}
        storeName={displayStoreName}
        palette={unifiedPalette}
        phoneSignInEnabled={onlineSettings?.basics?.phoneSignIn !== false}
        guestCheckoutEnabled={onlineSettings?.basics?.guestCheckout !== false}
        initialMode={authGateInitialMode}
        initialGuest={
          guestDetails || {
            name,
            phone,
            email,
            address,
            landmark,
            pincode: pincode || activePincode,
            latitude: buyerCoords?.lat ?? latitude,
            longitude: buyerCoords?.lng ?? longitude,
          }
        }
        onClose={() => setAuthGateOpen(false)}
        onAuthenticated={({ customer: authCust, addresses: authAddrs }) => {
          setStorefrontCustomer(authCust);
          setDbAddresses(authAddrs);
          setIsVerifiedSignIn(true);
          setCustomerAuthMode("signed_in");
          if (authCust.name) setName(authCust.name);
          if (authCust.phone) setPhone(authCust.phone);
          if (authCust.email) setEmail(authCust.email);
          if (authCust.gstin) setGstin(authCust.gstin);
          setLoyaltyBalance(Number(authCust.loyalty_points ?? 0));
          const def = authAddrs.find((a) => a.is_default) || authAddrs[0] || null;
          if (def) {
            setSelectedDbAddressId(def.id);
            setAddress(def.full_address);
            setLandmark(def.landmark || "");
            setPincode(def.pincode || "");
          } else {
            setAddressSheetOpen(true);
          }
          setAuthGateOpen(false);
          void refreshCustomerOrders(authCust.phone, true);
        }}
        onGuestReady={(guest) => {
          setGuestDetails(guest);
          setName(guest.name);
          setPhone(guest.phone);
          setEmail(guest.email);
          setAddress(guest.address);
          setLandmark(guest.landmark);
          setPincode(guest.pincode);
          setActivePincode(guest.pincode || "");
          const nextCoords = toValidBuyerCoords(guest.latitude, guest.longitude);
          setLatitude(nextCoords ? nextCoords.lat : null);
          setLongitude(nextCoords ? nextCoords.lng : null);
          setBuyerCoords(nextCoords);
          setAuthGateOpen(false);
        }}
        onPickGuestMap={(cb) => {
          pendingMapCallbackRef.current = cb;
          setLocationModalOpen(true);
        }}
      />

      {/* Payment Options Full Screen (Reference Image 5 — Strictly Enabled Gateways Only) */}
      {paymentScreenOpen && !paymentProcessingState && !paymentFailedState && !orderConfirmed && (
        <StorefrontPaymentOptions
          palette={unifiedPalette}
          storeName={displayStoreName}
          itemCount={effectiveCartQuote?.item_count ?? totalItemsCount}
          totalPaise={
            !giftCardsEnabled
              ? (effectiveCartQuote?.grand_total_paise ?? grandTotalPaise)
              : typeof effectiveCartQuote?.payable_total_paise === "number"
                ? effectiveCartQuote.payable_total_paise
                : Math.max(
                    0,
                    (effectiveCartQuote?.grand_total_paise ?? grandTotalPaise) -
                      (effectiveCartQuote?.gift_card_discount_paise ?? 0),
                  )
          }
          giftCardCode={
            giftCardsEnabled
              ? (effectiveCartQuote?.applied_gift_card?.code ?? (appliedGiftCardCode || null))
              : null
          }
          giftCardDiscountPaise={
            giftCardsEnabled ? (effectiveCartQuote?.gift_card_discount_paise ?? 0) : 0
          }
          currencySymbol={currencySymbol}
          deliveryEtaLabel={
            deliveryPromiseInfo?.estimated_delivery_label ||
            deliveryPromiseInfo?.summary_label ||
            deliveryPromiseInfo?.badge_label ||
            "Doorstep delivery"
          }
          addressLabel={
            storefrontCustomer
              ? activeDbAddress?.label || "Delivery Address"
              : guestDetails?.name || "Guest Delivery"
          }
          addressFull={
            storefrontCustomer
              ? activeDbAddress?.full_address || address
              : [guestDetails?.address, guestDetails?.landmark, guestDetails?.city, guestDetails?.pincode]
                  .filter(Boolean)
                  .join(", ")
          }
          enabledGateways={enabledRealGateways}
          submitting={submittingOrder}
          errorMessage={paymentErrorMsg}
          onBack={() => {
            setCodCountdownPending(null);
            setPaymentScreenOpen(false);
            setPaymentErrorMsg(null);
            setCartDrawerOpen(true);
          }}
          onCancelPayment={() => {
            setCodCountdownPending(null);
            setPaymentScreenOpen(false);
            setPaymentErrorMsg(null);
            setPaymentFailedState({
              variant: "cancelled",
              reason: "You cancelled payment before completing your order.",
              orderNumber: null,
            });
          }}
          onPay={(method) => void handleUnifiedPay(method)}
        />
      )}

      {/* 5-Second Cancelable Cash on Delivery Confirmation Countdown */}
      <CodCountdownModal
        open={Boolean(codCountdownPending)}
        palette={unifiedPalette}
        storeName={displayStoreName}
        formattedTotal={codCountdownPending?.formattedTotal ?? formatPaise(0, currencySymbol)}
        addressLabel={codCountdownPending?.addressLabel}
        addressPreview={codCountdownPending?.addressPreview ?? ""}
        itemCount={codCountdownPending?.itemCount}
        onCancel={() => {
          setCodCountdownPending(null);
          setMessage("COD order cancelled before placing", "info");
        }}
        onComplete={() => {
          setCodCountdownPending(null);
          void handleUnifiedPay("cod", { skipCodCountdown: true });
        }}
      />

      {/* Payment Processing Full-Screen Animated Overlay (Reference Image 5) */}
      {paymentProcessingState && !orderConfirmed && (
        <StorefrontPaymentProcessing
          palette={unifiedPalette}
          storeName={displayStoreName}
          storeLogoUrl={logoUrl || null}
          providerLabel={paymentProcessingState.provider.toUpperCase()}
          qrDataUrl={paymentProcessingState.qrDataUrl || desktopPayQr}
          onCancelPayment={() => void handleCancelProcessingPayment()}
          cancelling={cancellingPayment}
        />
      )}

      {/* Payment Cancelled / Failed Full-Screen Recovery Overlay (Reference Image 6 — Cart Preserved) */}
      {paymentFailedState && !orderConfirmed && (
        <StorefrontPaymentFailed
          palette={unifiedPalette}
          variant={paymentFailedState.variant}
          reason={paymentFailedState.reason}
          orderNumber={paymentFailedState.orderNumber}
          onGoToCart={() => {
            setPaymentFailedState(null);
            setPaymentScreenOpen(false);
            setCartDrawerOpen(true);
          }}
        />
      )}

      {/* DETAILED BILL MODAL + FLOATING CART, MOBILE DOCK, WHATSAPP & PINCODE STATUS */}
      <LiveShopDetailedBillModal
        open={detailedBillOpen}
        onClose={() => setDetailedBillOpen(false)}
        brandPrimaryColor={brandPrimaryColor}
        cartLines={cartLines}
        netSubtotalPaise={effectiveCartQuote?.subtotal_paise ?? grossSubtotalPaise}
        couponDiscountPaise={couponDiscountPaise}
        appliedCouponCode={appliedCoupon?.code}
        taxPaise={effectiveCartQuote?.tax_paise ?? 0}
        cgstPaise={effectiveCartQuote?.cgst_paise ?? 0}
        sgstPaise={effectiveCartQuote?.sgst_paise ?? 0}
        igstPaise={effectiveCartQuote?.igst_paise ?? 0}
        cessPaise={effectiveCartQuote?.cess_paise ?? 0}
        isInterstate={effectiveCartQuote?.is_interstate === true}
        taxInclusive={effectiveCartQuote?.tax_inclusive ?? true}
        giftCardDiscountPaise={
          giftCardsEnabled ? (effectiveCartQuote?.gift_card_discount_paise ?? 0) : 0
        }
        deliveryChargePaise={deliveryChargePaise}
        packagingChargePaise={packagingChargePaise}
        loyaltyPoints={loyaltyPoints}
        grandTotalPaise={grandTotalPaise}
        payableTotalPaise={payableCartTotalPaise}
        formatStorePrice={formatStorePrice}
      />

      <LiveShopFloatingOverlays
        totalItemsCount={totalItemsCount}
        viewMode={viewMode}
        checkoutStep={checkoutStep}
        cartDrawerOpen={cartDrawerOpen}
        dismissedCartBar={dismissedCartBar || ordersPageOpen}
        orderConfirmed={orderConfirmed}
        showNavDock={showNavDock}
        defaultSubViewKind={defaultSubView.kind}
        onlineSettings={onlineSettings}
        cartDropRipple={cartDropRipple}
        cartBarBounce={cartBarBounce}
        cartLines={cartLines}
        brandPrimaryColor={brandPrimaryColor}
        actionColor={actionColor}
        displayStoreName={displayStoreName}
        grandTotalPaise={payableCartTotalPaise}
        activeTrackingOrder={activeTrackingOrder}
        trackingPillMini={trackingPillMini}
        setTrackingPillMini={setTrackingPillMini}
        floatingWhatsappHref={floatingWhatsappHref}
        aiStorefrontReady={aiPublicStatus.storefrontAiReady}
        activeThemeVariant={activeThemeVariant}
        pincodeChecking={pincodeChecking}
        pincodeStatus={pincodeStatus}
        pincodeValid={pincodeValid}
        pincodeClosedNotice={pincodeClosedNotice}
        detectingLocation={detectingLocation}
        hasDeliverySlotsFlag={hasDeliverySlotsFlag && (openNow || allowScheduledWhenClosed)}
        formatStorePrice={formatStorePrice}
        onOpenCartDrawer={() => setCartDrawerOpen(true)}
        onDismissCartBar={() => setDismissedCartBar(true)}
        onDetectLiveLocation={handleDetectLiveLocation}
        onDismissPincodeStatus={() => {
          setPincodeStatus(null);
          setPincodeValid(null);
          setPincodeClosedNotice(null);
        }}
        onOpenScheduleSlot={() => {
          setCartDrawerOpen(true);
          setScheduleOpenTrigger((t) => t + 1);
        }}
      />

      {/* Live Cart-Triggered Cross-Sell Shelf (Item / Category / Basket Value ₹ / Always Rules) */}
      {viewMode === "catalog" &&
        !orderConfirmed &&
        !ordersPageOpen &&
        !cartDrawerOpen &&
        totalItemsCount > 0 &&
        hasMatchedCartRule &&
        cartRecommendations.length > 0 && (
          <section
            aria-label={cartRecommendationHeadline}
            className="mx-auto w-full px-4 py-5"
            style={{ maxWidth: "1280px" }}
          >
            <div
              className="rounded-2xl border p-4 shadow-xs"
              style={{
                backgroundColor: unifiedPalette.surface,
                borderColor: unifiedPalette.border,
              }}
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="grid size-7 shrink-0 place-items-center rounded-lg"
                    style={{
                      backgroundColor: unifiedPalette.primarySoft,
                      color: unifiedPalette.primary,
                    }}
                  >
                    <ShoppingBag size={14} />
                  </span>
                  <h2
                    className="truncate text-[15px] font-bold tracking-tight"
                    style={{ color: unifiedPalette.text }}
                  >
                    {cartRecommendationHeadline}
                  </h2>
                </div>
                <span
                  className="shrink-0 text-[11px] font-semibold"
                  style={{ color: unifiedPalette.muted }}
                >
                  Pairs with your basket
                </span>
              </div>
              <div className="flex gap-3 overflow-x-auto pb-1">
                {cartRecommendations.slice(0, 8).map((rec) => (
                  <div
                    key={rec.id}
                    className="flex w-[156px] shrink-0 flex-col justify-between rounded-xl border p-2.5"
                    style={{
                      borderColor: unifiedPalette.border,
                      backgroundColor: unifiedPalette.canvas,
                    }}
                  >
                    <div>
                      {rec.image_url ? (
                        <img
                          src={rec.image_url}
                          alt={rec.name}
                          className="h-24 w-full rounded-lg object-cover"
                        />
                      ) : (
                        <div
                          className="grid h-24 w-full place-items-center rounded-lg"
                          style={{
                            backgroundColor: unifiedPalette.surface,
                            color: unifiedPalette.muted,
                          }}
                        >
                          <ShoppingBag size={20} className="opacity-45" />
                        </div>
                      )}
                      <div
                        className="mt-2 line-clamp-2 text-[12.5px] font-semibold leading-snug"
                        style={{ color: unifiedPalette.text }}
                      >
                        {rec.name}
                      </div>
                      {rec.unit ? (
                        <div className="mt-0.5 text-[11px]" style={{ color: unifiedPalette.muted }}>
                          {rec.unit}
                        </div>
                      ) : null}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-1.5">
                      <span
                        className="text-[13px] font-bold tabular-nums"
                        style={{ color: unifiedPalette.text }}
                      >
                        {formatStorefrontMoney(rec.selling_price_paise, resolvedCurrency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateItemQty(rec.id, (qty[rec.id] || 0) + 1)}
                        className="inline-flex cursor-pointer items-center gap-0.5 rounded-lg px-2.5 py-1 text-[11.5px] font-bold transition hover:opacity-90"
                        style={{
                          backgroundColor: unifiedPalette.primary,
                          color: unifiedPalette.primaryInk,
                        }}
                      >
                        <Plus size={12} />
                        Add
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

      {/* Unified Storefront Home Footer Across ALL 4 Themes (Completely hidden when showFooter === false or in locked category split) */}
      {viewMode === "catalog" &&
        !orderConfirmed &&
        !ordersPageOpen &&
        !isLockedCategorySplit &&
        onlineSettings?.topbarFooter?.showFooter !== false && (
          <>
            {newsletterError ? (
              <div className="mx-auto max-w-[1280px] px-4 pb-2">
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertCircle size={14} className="shrink-0" />
                    <span>{newsletterError}</span>
                  </span>
                  <button
                    type="button"
                    aria-label="Dismiss newsletter error"
                    onClick={() => setNewsletterError(null)}
                    className="text-rose-500 hover:text-rose-800 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            ) : null}
            <StorefrontFooter
              onlineSettings={onlineSettings}
              brandConfig={storeBrandConfig}
              themeVariant={activeThemeVariant}
              displayStoreName={displayStoreName}
              logoUrl={logoUrl}
              brandPrimaryColor={brandPrimaryColor}
              storeAddress={storeAddress}
              hours={hours}
              darkMode={darkMode}
              containerWidthClass={contentMaxWidthClass}
              selectedLanguage={selectedLanguage}
              newsletterEmail={newsletterEmail}
              setNewsletterEmail={(v) => {
                setNewsletterEmail(v);
                if (newsletterError) setNewsletterError(null);
              }}
              onSubscribeNewsletter={() => void handleSubscribeNewsletter()}
              newsletterSubscribed={newsletterSubscribed}
              onOpenSupport={() => setContactModalOpen(true)}
              onOpenPolicy={(kind) => setActivePolicyModal(kind)}
            />
          </>
        )}

      {/* Storefront Analytics (GA4, Meta Pixel, GTM — strict allowlist validated) */}
      <AnalyticsScripts
        ga4Id={analyticsConfig?.ga4_id ?? onlineSettings?.seo?.googleAnalyticsId ?? null}
        metaPixelId={analyticsConfig?.meta_pixel_id ?? onlineSettings?.seo?.metaPixelId ?? null}
        gtmId={analyticsConfig?.gtm_id ?? onlineSettings?.seo?.googleTagManagerId ?? null}
      />

      {/* Floating AI Assistant Widget (Docked in Bottom Nav Bar on Default Theme) */}
      <StorefrontAiWidget
        storeName={displayStoreName}
        slug={slug}
        theme={activeThemeVariant}
        accent={brandPrimaryColor}
        aiPublicStatus={aiPublicStatus}
        voiceSearchEnabled={storeVoiceSearchEnabled}
        open={aiChatOpen}
        onOpenChange={setAiChatOpen}
        hideLauncher={activeThemeVariant === "default" && showNavDock}
        trackerDocked={trackingPillMini || trackingPillClosing}
        hasBottomBar={
          showNavDock ||
          Boolean(activeTrackingOrder && !trackingPillMini) ||
          (totalItemsCount > 0 &&
            (viewMode === "catalog" || (viewMode === "checkout" && checkoutStep === "details")))
        }
        hidden={viewMode === "checkout" && checkoutStep === "payment"}
        onAddToCart={(itemId) => updateItemQty(itemId, (qty[itemId] || 0) + 1)}
      />

      {/* Top Frosted Dark Voice Shopping Concierge */}
      <StorefrontVoiceAgent
        slug={slug}
        storeName={displayStoreName}
        accent={brandPrimaryColor}
        initialAiStatus={aiPublicStatus}
        voiceSearchEnabled={storeVoiceSearchEnabled}
        open={voiceDrawerOpen}
        onOpenChange={setVoiceDrawerOpen}
        hideLauncher={activeThemeVariant === "default" || !canUseVoiceAgent}
        hasBottomBar={
          showNavDock ||
          Boolean(activeTrackingOrder && !trackingPillMini) ||
          (totalItemsCount > 0 &&
            (viewMode === "catalog" || (viewMode === "checkout" && checkoutStep === "details")))
        }
        hidden={(viewMode === "checkout" && checkoutStep === "payment") || !canUseVoiceAgent}
        onSearch={(q) => {
          setViewMode("catalog");
          setQuery(q);
        }}
        onFilterCategory={(cat) => {
          setViewMode("catalog");
          setActiveCategory(cat);
        }}
        onAddToCart={(itemId, addQty) => updateItemQty(itemId, (qty[itemId] || 0) + (addQty || 1))}
        onOpenCart={() => setCartDrawerOpen(true)}
        onOpenSupport={() => setContactModalOpen(true)}
        onTrackOrder={(ordNum) => {
          if (typeof window !== "undefined") {
            window.location.href = ordNum ? `/track?order=${encodeURIComponent(ordNum)}` : "/track";
          }
        }}
      />

      {/* Mobile/Tablet (<1024px) Instamart-Style Product Detail Overlay, Multi-Variant Picker & Fashion Size Modals */}
      {quickViewItem ? (
        <InstamartProductPeekModal
          product={quickViewItem}
          siblingProducts={quickViewSiblings.length > 0 ? quickViewSiblings : visibleItems}
          allProducts={items}
          storeName={displayStoreName}
          storeSlug={slug}
          brandPrimaryColor={brandPrimaryColor}
          darkMode={darkMode}
          onlineSettings={onlineSettings}
          deliveryEtaLabel={
            deliveryPromiseInfo?.badge_label || deliveryPromiseInfo?.summary_label || ""
          }
          cart={qty}
          totalCartCount={totalItemsCount}
          wishlistIds={wishlistIds}
          showWishlist={onlineSettings?.themeConfig?.showAddToWishlist !== false}
          showMrpStrike={onlineSettings?.themeConfig?.showMrpStrike !== false}
          showDiscountBadge={onlineSettings?.themeConfig?.showDiscountPercentageBadge !== false}
          lowStockThreshold={Number(
            (onlineSettings?.basics as any)?.lowStockBadgeThreshold ??
              (onlineSettings?.basics as any)?.lowStockThreshold ??
              5,
          )}
          selectedLanguage={selectedLanguage}
          tryonEnabled={Boolean(tryonConfig.enabled)}
          formatPrice={formatStorePrice}
          resolveImage={(target) => productImageFor(target as StorefrontProduct)}
          onClose={() => {
            setQuickViewItem(null);
            setQuickViewSiblings([]);
          }}
          onPromoteToDesktop={(currentProduct) => {
            setQuickViewItem(null);
            setQuickViewSiblings([]);
            if (activeThemeVariant === "default") {
              setDefaultSubView({ kind: "product", productId: currentProduct.id });
            } else {
              setPromotedThemeProduct(currentProduct as StorefrontProduct);
            }
            if (typeof window !== "undefined") {
              window.scrollTo({ top: 0, behavior: "smooth" });
            }
          }}
          onUpdateCartQty={(itemId, delta) =>
            updateItemQty(itemId, Math.max(0, (qty[itemId] || 0) + delta))
          }
          onAddQty={(target, addCount) =>
            updateItemQty(target.id, (qty[target.id] || 0) + addCount)
          }
          onBuyNow={(target, addCount) => {
            updateItemQty(target.id, (qty[target.id] || 0) + addCount);
            setCartDrawerOpen(true);
          }}
          onOpenCart={() => setCartDrawerOpen(true)}
          onToggleWishlist={handleToggleWishlist}
          onSelectCategory={(cat) => {
            setActiveCategory(cat);
            setQuickViewItem(null);
            setQuickViewSiblings([]);
          }}
          onOpenTryOn={(target) => setTryOnItem(target as StorefrontProduct)}
          onSelectFashionSize={(target) => openFashionPicker(target as StorefrontProduct)}
          isSignedIn={Boolean(isVerifiedSignIn || storefrontCustomer)}
          customerAddresses={dbAddresses}
          onRequestSignIn={() => setLoginModalOpen(true)}
          onRatingUpdated={(productId, avgRating, reviewCount) => {
            setItems((prev) =>
              prev.map((it) =>
                it.id === productId
                  ? { ...it, avg_rating: avgRating, review_count: reviewCount }
                  : it,
              ),
            );
          }}
        />
      ) : null}

      <LiveShopVariantPickerModal
        group={variantModalItem}
        selectedVariantId={storefrontSelectedVariantId}
        setSelectedVariantId={setStorefrontSelectedVariantId}
        variantQty={storefrontVariantQty}
        setVariantQty={setStorefrontVariantQty}
        qty={qty}
        darkMode={darkMode}
        brandPrimaryColor={brandPrimaryColor}
        formatStorePrice={formatStorePrice}
        onUpdateItemQty={updateItemQty}
        onClose={() => setVariantModalItem(null)}
      />

      <LiveShopFashionPickerModal
        item={fashionPickerItem}
        pickerSize={pickerSize}
        setPickerSize={setPickerSize}
        pickerColor={pickerColor}
        setPickerColor={setPickerColor}
        pickerQty={pickerQty}
        setPickerQty={setPickerQty}
        brandPrimaryColor={brandPrimaryColor}
        tryonEnabled={tryonConfig.enabled}
        formatStorePrice={formatStorePrice}
        onClose={() => setFashionPickerItem(null)}
        onOpenTryOn={(target) => setTryOnItem(target)}
        onAddToCart={(itemId, addQty, opts) => {
          addFashionItemToCart(itemId, addQty, opts);
          setCartDrawerOpen(true);
        }}
      />

      {/* AI Fitting Room Studio Modal */}
      <TryOnStudioModal
        isOpen={Boolean(tryOnItem) && tryonConfig.enabled}
        onClose={() => setTryOnItem(null)}
        product={tryOnItem}
        storeSlug={slug}
        brandPrimaryColor={brandPrimaryColor}
        formatPrice={formatStorePrice}
        allowCameraCapture={tryonConfig.allow_camera_capture !== false}
        allowPhotoUpload={tryonConfig.allow_photo_upload !== false}
        allowAvatarPresets={tryonConfig.allow_avatar_presets !== false}
        onAddToCart={(itemId, addQty, opts) => {
          addFashionItemToCart(itemId, addQty, opts);
          setCartDrawerOpen(true);
        }}
      />

      {/* Unified Storefront Support Center (FAQs, Quick Help AI, Raise Tickets & Track Issues) */}
      <StorefrontSupportModal
        isOpen={contactModalOpen}
        onClose={() => setContactModalOpen(false)}
        slug={slug}
        storeName={displayStoreName}
        primaryColor={brandPrimaryColor}
        palette={unifiedPalette}
        customerName={name}
        customerPhone={phone}
        customerEmail={email}
        recentOrderNumbers={customerOrders.map((o: any) => String(o.number || "")).filter(Boolean)}
        helpFaqs={onlineSettings?.helpFaqs}
        generalInquiries={onlineSettings?.contact?.generalInquiries}
        supportAiEnabled={aiPublicStatus.supportAiEnabled}
      />

      {/* Policy & Sign In Modals */}
      <LiveShopPolicyModal
        activePolicyModal={activePolicyModal}
        onlineSettings={onlineSettings}
        displayStoreName={displayStoreName}
        brandPrimaryColor={brandPrimaryColor}
        onClose={() => setActivePolicyModal(null)}
      />

      <LiveShopSignInModal
        slug={slug}
        open={loginModalOpen}
        isVerifiedSignIn={isVerifiedSignIn}
        logoUrl={logoUrl}
        displayStoreName={displayStoreName}
        brandPrimaryColor={brandPrimaryColor}
        name={name}
        setName={setName}
        phone={phone}
        setPhone={setPhone}
        email={email}
        smsOtpEnabled={smsOtpEnabled}
        otpRequested={otpRequested}
        otpLoading={otpLoading}
        otpCode={otpCode}
        setOtpCode={setOtpCode}
        otpResendCountdown={otpResendCountdown}
        otpError={otpError}
        viewMode={viewMode}
        guestCheckoutEnabled={onlineSettings?.basics?.guestCheckout !== false}
        onClose={() => {
          setLoginModalOpen(false);
          setOtpError(null);
        }}
        onOpenProfile={() => {
          setLoginModalOpen(false);
          setCustomerProfileOpen(true);
          if (phone) void refreshCustomerOrders(phone, true);
        }}
        onSignOut={handleSignOutCustomer}
        onRequestOtp={handleRequestOtp}
        onEditPhone={handleEditPhone}
        onVerifyOtp={handleVerifyOtp}
        onGoogleSuccess={handleGoogleCustomerSuccess}
        onContinueAsGuest={() => {
          setCustomerAuthMode("guest");
          setLoginModalOpen(false);
        }}
      />

      {/* Desktop Floating Active Order Status Bar — hidden while Order Confirmation screen is visible */}
      {activeTrackingOrder && viewMode === "catalog" && !orderConfirmed && trackingPillMini && !trackingFlight && (
        <button
          type="button"
          onClick={() => setTrackingPillMini(false)}
          aria-label="Show order tracking"
          style={{ backgroundColor: brandPrimaryColor }}
          className="hidden md:flex fixed z-40 h-11 w-11 items-center justify-center rounded-full text-white shadow-[0_10px_24px_rgba(15,23,42,0.22)] right-[30px] bottom-3.5 cursor-pointer"
        >
          <Clock size={18} />
        </button>
      )}
      {trackingFlight && !orderConfirmed && (
        <div
          className="hidden md:block fixed z-40 overflow-hidden rounded-full border border-slate-200/90 bg-white shadow-[0_14px_36px_-6px_rgba(0,0,0,0.18)]"
          style={{
            left: trackingFlight.stage === "go" ? trackingFlight.toLeft : trackingFlight.left,
            top: trackingFlight.stage === "go" ? trackingFlight.toTop : trackingFlight.top,
            width: trackingFlight.stage === "go" ? trackingFlight.size : trackingFlight.width,
            height: trackingFlight.stage === "go" ? trackingFlight.size : trackingFlight.height,
            transition: "left 560ms cubic-bezier(0.22, 1, 0.36, 1), top 560ms cubic-bezier(0.22, 1, 0.36, 1), width 560ms cubic-bezier(0.22, 1, 0.36, 1), height 560ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          <div
            className="flex h-full items-center gap-3 px-3"
            style={{ opacity: trackingFlight.stage === "go" ? 0 : 1, transition: "opacity 160ms ease" }}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white" style={{ backgroundColor: brandPrimaryColor }}>
              <Clock size={18} />
            </span>
          </div>
          <div
            className="absolute inset-0 flex items-center justify-center text-white"
            style={{ backgroundColor: brandPrimaryColor, opacity: trackingFlight.stage === "go" ? 1 : 0, transition: "opacity 220ms ease 180ms" }}
          >
            <Clock size={18} />
          </div>
        </div>
      )}
      {activeTrackingOrder && viewMode === "catalog" && !orderConfirmed && !ordersPageOpen && !trackingPillMini && !trackingFlight && (
        <div
          ref={trackingPillRef}
          className={`hidden md:block fixed z-40 left-1/2 -translate-x-1/2 w-auto min-w-[440px] max-w-lg ${
            totalItemsCount > 0 && !dismissedCartBar && !cartDrawerOpen && !orderConfirmed
              ? "bottom-[88px]"
              : "bottom-6"
          }`}
        >
          <div
            onClick={() => {
              window.location.href = buildTrackOrderHref(activeTrackingOrder);
            }}
            className="group flex items-center justify-between gap-3 rounded-full bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-white/15 p-2 pl-2.5 sm:p-2.5 sm:pl-3.5 shadow-[0_14px_36px_-6px_rgba(0,0,0,0.18)] cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              {(() => {
                const trackMeta = getOrderStatusMeta(
                  activeTrackingOrder.status,
                  activeTrackingOrder.delivery_status,
                );
                const driverVehicle = formatDriverVehicle(
                  activeTrackingOrder.delivery_vehicle_type,
                  activeTrackingOrder.delivery_vehicle_number,
                );
                return (
                  <>
                    <div
                      className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-xs transition group-hover:scale-105"
                      style={{ backgroundColor: brandPrimaryColor }}
                    >
                      {trackMeta.isRiderActive ? (
                        <Bike size={18} className="animate-bounce" />
                      ) : trackMeta.key === "delivered" ? (
                        <CheckCircle2 size={18} />
                      ) : (
                        <Clock size={18} />
                      )}
                      {/* Live pulsing radar dot */}
                      <span className="absolute -top-0.5 -right-0.5 flex h-3 w-3">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500 border-2 border-white dark:border-slate-900" />
                      </span>
                    </div>
                    <div className="min-w-0 pr-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs sm:text-[13px] font-bold truncate text-slate-900 dark:text-white leading-tight">
                          {trackMeta.heroTitle}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-semibold">
                        Order #{activeTrackingOrder.number} · {formatStorePrice(activeTrackingOrder.total_paise || 0)}
                        {activeTrackingOrder.delivery_staff_name
                          ? ` · ${activeTrackingOrder.delivery_staff_name}${driverVehicle ? ` (${driverVehicle})` : ""}`
                          : ""}
                      </p>
                    </div>
                  </>
                );
              })()}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Link
                href={buildTrackOrderHref(activeTrackingOrder)}
                onClick={(e) => e.stopPropagation()}
                style={{ backgroundColor: brandPrimaryColor }}
                className="inline-flex items-center gap-1.5 rounded-full px-3.5 sm:px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:opacity-95 active:scale-95 cursor-pointer"
              >
                <Navigation size={13} className="shrink-0 rotate-45 fill-white stroke-none" />
                <span>Track</span>
              </Link>
              <button
                type="button"
                aria-label="Minimize tracking"
                onClick={(event) => {
                  event.stopPropagation();
                  event.preventDefault();
                  const node = trackingPillRef.current;
                  const rect = node?.getBoundingClientRect();
                  const size = 44;
                  const wide = window.innerWidth >= 640;
                  const right = wide ? 30 : 22;
                  const bottom = totalItemsCount > 0 && !wide ? 76 : 14;
                  const toLeft = window.innerWidth - right - size;
                  const toTop = window.innerHeight - bottom - size;
                  setTrackingPillClosing(true);
                  if (!rect) {
                    setTrackingPillMini(true);
                    setTrackingPillClosing(false);
                    return;
                  }
                  setTrackingFlight({
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    height: rect.height,
                    toLeft,
                    toTop,
                    size,
                    stage: "start",
                  });
                  window.requestAnimationFrame(() => {
                    window.requestAnimationFrame(() => {
                      setTrackingFlight((current) => (current ? { ...current, stage: "go" } : current));
                    });
                  });
                  window.setTimeout(() => {
                    setTrackingPillMini(true);
                    setTrackingFlight(null);
                    setTrackingPillClosing(false);
                  }, 580);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              >
                <X size={14} />
              </button>
            </div>
          </div>

        </div>
      )}

      {/* ====================================================================
       * Customer Profile & Account Dashboard Drawer (Theme & Dark-Mode Reactive)
       * ==================================================================== */}
      {(ordersDrawerOpen || customerProfileOpen) && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/55">
          <div
            className="relative flex h-full w-full max-w-lg flex-col shadow-2xl overflow-hidden"
            style={{ backgroundColor: unifiedPalette.canvas, color: unifiedPalette.text }}
          >
            {!isVerifiedSignIn ? (
              <>
                {/* Drawer Header for Guest / Unauthenticated */}
                <div
                  className="flex items-center justify-between border-b px-5 py-4 shrink-0"
                  style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className="flex h-9 w-9 items-center justify-center rounded-xl shadow-xs"
                      style={{ backgroundColor: unifiedPalette.primary, color: unifiedPalette.primaryInk }}
                    >
                      <User size={18} />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
                        Customer Sign In
                      </h3>
                      <p className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                        {displayStoreName} · Sign in with Mobile OTP
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOrdersDrawerOpen(false);
                      setCustomerProfileOpen(false);
                    }}
                    className="rounded-xl p-1.5 cursor-pointer transition hover:opacity-80"
                    style={{ color: unifiedPalette.muted }}
                    aria-label="Close profile drawer"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                  <div
                    className="rounded-2xl border p-6 text-center space-y-3 my-4"
                    style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                  >
                    <div
                      className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl shadow-xs"
                      style={{ backgroundColor: unifiedPalette.primarySoft, color: unifiedPalette.primary }}
                    >
                      <Lock size={24} />
                    </div>
                    <div className="text-base font-bold" style={{ color: unifiedPalette.text }}>
                      Sign In to Access Your Account
                    </div>
                    <p className="text-xs leading-relaxed max-w-xs mx-auto" style={{ color: unifiedPalette.muted }}>
                      Sign in with your mobile number &amp; OTP to view your saved delivery addresses, loyalty rewards, past order tracking, and 1-click reorder.
                    </p>
                    {onlineSettings?.basics?.phoneSignIn !== false && (
                      <button
                        type="button"
                        onClick={() => {
                          setOrdersDrawerOpen(false);
                          setCustomerProfileOpen(false);
                          setCustomerAuthMode("signed_in");
                          setLoginModalOpen(true);
                        }}
                        style={{ backgroundColor: unifiedPalette.primary, color: unifiedPalette.primaryInk }}
                        className={`inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold uppercase tracking-wider shadow-sm transition hover:opacity-95 cursor-pointer ${buttonRadiusClass}`}
                      >
                        <Phone size={14} />
                        <span>Sign In with Mobile OTP</span>
                      </button>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 overflow-y-auto">
                {/* HERO PROFILE THEME-DRIVEN GRADIENT BANNER */}
                <div
                  className="relative overflow-hidden shadow-sm pb-11"
                  style={{
                    background: `linear-gradient(135deg, ${unifiedPalette.primary} 0%, ${unifiedPalette.accent} 100%)`,
                    color: unifiedPalette.primaryInk,
                  }}
                >
                  {/* Crisp subtle geometric accent rings (zero blur / glassmorphism) */}
                  <div
                    className="absolute -top-12 -right-12 h-48 w-48 rounded-full border-2 pointer-events-none"
                    style={{ borderColor: unifiedPalette.primaryInk, opacity: 0.12 }}
                  />
                  <div
                    className="absolute top-1/2 -right-8 h-40 w-40 rounded-full border pointer-events-none"
                    style={{ borderColor: unifiedPalette.primaryInk, opacity: 0.16 }}
                  />

                  {/* Top Navigation Bar */}
                  <div className="relative flex items-center justify-between px-4 sm:px-5 pt-4 pb-2 z-20">
                    <button
                      type="button"
                      onClick={() => {
                        setOrdersDrawerOpen(false);
                        setCustomerProfileOpen(false);
                      }}
                      className="rounded-full p-2 transition hover:bg-black/15 cursor-pointer"
                      style={{ color: unifiedPalette.primaryInk }}
                      aria-label="Back to store"
                    >
                      <ArrowLeft size={20} />
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setContactModalOpen(true)}
                        className="rounded-full border px-3.5 py-1 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-xs hover:opacity-90"
                        style={{
                          backgroundColor: unifiedPalette.isDark ? "#0E1015" : "#111827",
                          borderColor: unifiedPalette.isDark ? "#2A303C" : "#1F2937",
                          color: "#FFFFFF",
                        }}
                      >
                        <span>Help</span>
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setProfileMenuOpen((prev) => !prev)}
                          className="rounded-full p-1.5 transition hover:bg-black/15 cursor-pointer"
                          style={{ color: unifiedPalette.primaryInk }}
                          aria-label="Profile options"
                        >
                          <MoreVertical size={20} />
                        </button>

                        {profileMenuOpen && (
                          <div
                            className="absolute right-0 top-full mt-1.5 w-44 rounded-2xl border p-1.5 shadow-xl z-50 animate-in fade-in zoom-in-95 duration-100"
                            style={{
                              backgroundColor: unifiedPalette.surface,
                              borderColor: unifiedPalette.border,
                              color: unifiedPalette.text,
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setProfileMenuOpen(false);
                                setProfileEditOpen(true);
                              }}
                              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition cursor-pointer hover:opacity-80"
                              style={{ color: unifiedPalette.text }}
                            >
                              <Edit3 size={14} style={{ color: unifiedPalette.muted }} />
                              <span>Edit Profile</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setProfileMenuOpen(false);
                                handleSignOutCustomer();
                                setOrdersDrawerOpen(false);
                                setCustomerProfileOpen(false);
                              }}
                              className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold transition cursor-pointer text-rose-500 hover:opacity-80"
                            >
                              <LogOut size={14} className="text-rose-500" />
                              <span>Sign Out</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Hero Customer Information */}
                  <div className="relative px-5 sm:px-6 pt-2 pb-2 space-y-1">
                    <h2
                      className="text-2xl font-bold tracking-tight leading-snug"
                      style={{ color: unifiedPalette.primaryInk }}
                    >
                      {name || "Customer"}
                    </h2>
                    <p
                      className="text-xs font-semibold flex items-center gap-1.5"
                      style={{ color: unifiedPalette.primaryInk, opacity: 0.92 }}
                    >
                      <span>+91 - {phone}</span>
                    </p>
                    {email ? (
                      <p
                        className="text-xs font-medium truncate"
                        style={{ color: unifiedPalette.primaryInk, opacity: 0.88 }}
                      >
                        {email}
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setProfileEditOpen(true)}
                        className="text-xs underline font-semibold cursor-pointer hover:opacity-100"
                        style={{ color: unifiedPalette.primaryInk, opacity: 0.9 }}
                      >
                        + Add email address
                      </button>
                    )}
                  </div>
                </div>

                {/* Drawer Content Body with Overlapping Card */}
                <div className="px-4 sm:px-5 pb-8 space-y-3.5">
                  {/* LOYALTY PROGRAM CARD (Hidden completely when store disabled Loyalty) */}
                  {effectiveLoyaltyProfile?.enabled ? (
                    !effectiveLoyaltyProfile.enrolled ? (
                      /* Join Loyalty Program Card */
                      <div
                        className="-mt-7 rounded-2xl border p-4 sm:p-5 shadow-lg relative z-20 space-y-3"
                        style={{
                          backgroundColor: unifiedPalette.surface,
                          borderColor: unifiedPalette.primary,
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Crown size={15} style={{ color: unifiedPalette.primary }} />
                              <span
                                className="text-sm font-extrabold tracking-tight"
                                style={{ color: unifiedPalette.primary }}
                              >
                                {effectiveLoyaltyProfile.program.programName}
                              </span>
                              <span
                                className="rounded-full px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider"
                                style={{
                                  backgroundColor: unifiedPalette.primarySoft,
                                  color: unifiedPalette.primary,
                                }}
                              >
                                Free to Join
                              </span>
                            </div>
                            <p className="text-xs mt-1" style={{ color: unifiedPalette.muted }}>
                              Unlock instant savings and member-only rewards on every purchase at {displayStoreName}.
                            </p>
                          </div>
                        </div>

                        {effectiveLoyaltyProfile.program.welcomeBonusPoints > 0 && (
                          <div
                            className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold"
                            style={{
                              backgroundColor: unifiedPalette.successSoft,
                              borderColor: unifiedPalette.success,
                              color: unifiedPalette.success,
                            }}
                          >
                            <Award size={14} />
                            <span>
                              Get +{effectiveLoyaltyProfile.program.welcomeBonusPoints} pts welcome bonus on signup!
                            </span>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div
                            className="rounded-xl border px-2.5 py-2"
                            style={{
                              backgroundColor: unifiedPalette.canvas,
                              borderColor: unifiedPalette.border,
                            }}
                          >
                            <div className="font-bold" style={{ color: unifiedPalette.text }}>
                              Earn 1 pt / {currencySymbol}
                              {effectiveLoyaltyProfile.program.earnRupeesPerPoint}
                            </div>
                            <div style={{ color: unifiedPalette.muted }}>On every qualifying order</div>
                          </div>
                          <div
                            className="rounded-xl border px-2.5 py-2"
                            style={{
                              backgroundColor: unifiedPalette.canvas,
                              borderColor: unifiedPalette.border,
                            }}
                          >
                            <div className="font-bold" style={{ color: unifiedPalette.text }}>
                              1 pt = {formatPaise(effectiveLoyaltyProfile.program.redeemPaisePerPoint, resolvedCurrency)}
                            </div>
                            <div style={{ color: unifiedPalette.muted }}>Instant checkout discount</div>
                          </div>
                          {effectiveLoyaltyProfile.program.firstOrderBonusPoints > 0 && (
                            <div
                              className="rounded-xl border px-2.5 py-2"
                              style={{
                                backgroundColor: unifiedPalette.canvas,
                                borderColor: unifiedPalette.border,
                              }}
                            >
                              <div className="font-bold" style={{ color: unifiedPalette.text }}>
                                +{effectiveLoyaltyProfile.program.firstOrderBonusPoints} pts Bonus
                              </div>
                              <div style={{ color: unifiedPalette.muted }}>On your first member order</div>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={joiningLoyalty}
                          onClick={() => void handleJoinLoyalty()}
                          className="w-full h-10 rounded-xl text-xs font-extrabold tracking-wide shadow-sm transition hover:opacity-95 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
                          style={{
                            backgroundColor: unifiedPalette.primary,
                            color: unifiedPalette.primaryInk,
                          }}
                        >
                          <Award size={14} />
                          <span>
                            {joiningLoyalty
                              ? "Enrolling..."
                              : `Join ${effectiveLoyaltyProfile.program.programName}`}
                          </span>
                        </button>
                      </div>
                    ) : (
                      /* Enrolled Active Loyalty + Expandable Rules & History Card */
                      <div
                        className="-mt-7 rounded-2xl border shadow-lg relative z-20 overflow-hidden"
                        style={{
                          backgroundColor: unifiedPalette.surface,
                          borderColor: unifiedPalette.border,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setLoyaltyExpanded((v) => !v)}
                          className="w-full p-4 sm:p-5 text-left cursor-pointer transition"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span
                                className="text-sm font-extrabold tracking-tight truncate"
                                style={{ color: unifiedPalette.primary }}
                              >
                                {effectiveLoyaltyProfile.program.programName}
                              </span>
                              <span
                                className="rounded-full px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider"
                                style={{
                                  backgroundColor: unifiedPalette.successSoft,
                                  color: unifiedPalette.success,
                                }}
                              >
                                MEMBER
                              </span>
                            </div>
                            <ChevronDown
                              size={16}
                              className={`shrink-0 transition-transform ${loyaltyExpanded ? "rotate-180" : ""}`}
                              style={{ color: unifiedPalette.muted }}
                            />
                          </div>

                          <div className="mt-2.5 flex items-baseline justify-between gap-2 flex-wrap">
                            <div className="flex items-baseline gap-2">
                              <span className="text-xl font-extrabold" style={{ color: unifiedPalette.text }}>
                                {effectiveLoyaltyProfile.points.toLocaleString("en-IN")} pts
                              </span>
                              <span
                                className="rounded-lg px-2 py-0.5 text-xs font-bold"
                                style={{
                                  backgroundColor: unifiedPalette.successSoft,
                                  color: unifiedPalette.success,
                                }}
                              >
                                Worth {formatPaise(effectiveLoyaltyProfile.cash_value_paise, resolvedCurrency)}
                              </span>
                            </div>
                            <span className="text-[11px] font-semibold" style={{ color: unifiedPalette.primary }}>
                              {loyaltyExpanded ? "Hide details" : "Rules & history"}
                            </span>
                          </div>

                          <p className="text-xs mt-1" style={{ color: unifiedPalette.muted }}>
                            Earn 1 pt per {currencySymbol}
                            {effectiveLoyaltyProfile.program.earnRupeesPerPoint} spent · Redeem at checkout.
                          </p>
                        </button>

                        {/* Expanded Rules & Points Activity */}
                        {loyaltyExpanded && (
                          <div
                            className="border-t px-4 sm:px-5 py-4 space-y-4 text-xs"
                            style={{
                              borderColor: unifiedPalette.border,
                              backgroundColor: unifiedPalette.canvas,
                            }}
                          >
                            {/* Program Rules Summary */}
                            <div className="space-y-2">
                              <div
                                className="text-[11px] font-bold uppercase tracking-wider"
                                style={{ color: unifiedPalette.muted }}
                              >
                                Program Rules
                              </div>
                              <div className="grid grid-cols-2 gap-2 text-[11px]">
                                <div
                                  className="rounded-xl border p-2.5"
                                  style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                                >
                                  <div style={{ color: unifiedPalette.muted }}>Earn Rate</div>
                                  <div className="font-bold mt-0.5" style={{ color: unifiedPalette.text }}>
                                    1 pt per {currencySymbol}
                                    {effectiveLoyaltyProfile.program.earnRupeesPerPoint}
                                  </div>
                                </div>
                                <div
                                  className="rounded-xl border p-2.5"
                                  style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                                >
                                  <div style={{ color: unifiedPalette.muted }}>Point Value</div>
                                  <div className="font-bold mt-0.5" style={{ color: unifiedPalette.text }}>
                                    1 pt = {formatPaise(effectiveLoyaltyProfile.program.redeemPaisePerPoint, resolvedCurrency)}
                                  </div>
                                </div>
                                <div
                                  className="rounded-xl border p-2.5"
                                  style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                                >
                                  <div style={{ color: unifiedPalette.muted }}>Min. Order to Earn</div>
                                  <div className="font-bold mt-0.5" style={{ color: unifiedPalette.text }}>
                                    {effectiveLoyaltyProfile.program.minOrderToEarnRupees > 0
                                      ? `${currencySymbol}${effectiveLoyaltyProfile.program.minOrderToEarnRupees}`
                                      : "No minimum"}
                                  </div>
                                </div>
                                <div
                                  className="rounded-xl border p-2.5"
                                  style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                                >
                                  <div style={{ color: unifiedPalette.muted }}>Min. Redeem</div>
                                  <div className="font-bold mt-0.5" style={{ color: unifiedPalette.text }}>
                                    {effectiveLoyaltyProfile.program.minRedeemPoints > 0
                                      ? `${effectiveLoyaltyProfile.program.minRedeemPoints} pts`
                                      : "No minimum"}
                                  </div>
                                </div>
                                <div
                                  className="rounded-xl border p-2.5"
                                  style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                                >
                                  <div style={{ color: unifiedPalette.muted }}>Max Redeem Cap</div>
                                  <div className="font-bold mt-0.5" style={{ color: unifiedPalette.text }}>
                                    Up to {effectiveLoyaltyProfile.program.maxRedeemPercent}%
                                    {effectiveLoyaltyProfile.program.maxRedeemRupeesPerOrder > 0
                                      ? ` (max ${currencySymbol}${effectiveLoyaltyProfile.program.maxRedeemRupeesPerOrder})`
                                      : ""}
                                  </div>
                                </div>
                                <div
                                  className="rounded-xl border p-2.5"
                                  style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                                >
                                  <div style={{ color: unifiedPalette.muted }}>Points Expiry</div>
                                  <div className="font-bold mt-0.5" style={{ color: unifiedPalette.text }}>
                                    {effectiveLoyaltyProfile.program.expiryMonths > 0
                                      ? `${effectiveLoyaltyProfile.program.expiryMonths} months`
                                      : "Never expires"}
                                  </div>
                                </div>
                                {effectiveLoyaltyProfile.program.firstOrderBonusPoints > 0 && (
                                  <div
                                    className="col-span-2 rounded-xl border p-2.5 flex items-center justify-between"
                                    style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                                  >
                                    <span style={{ color: unifiedPalette.muted }}>First-Order Bonus</span>
                                    <span className="font-bold" style={{ color: unifiedPalette.success }}>
                                      +{effectiveLoyaltyProfile.program.firstOrderBonusPoints} pts
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Recent Points Activity */}
                            <div className="space-y-2">
                              <div
                                className="text-[11px] font-bold uppercase tracking-wider"
                                style={{ color: unifiedPalette.muted }}
                              >
                                Recent Points Activity
                              </div>
                              {effectiveLoyaltyProfile.history.length === 0 ? (
                                <div
                                  className="rounded-xl border border-dashed p-3 text-center text-[11px]"
                                  style={{ borderColor: unifiedPalette.border, color: unifiedPalette.muted }}
                                >
                                  No points activity yet. Earn points automatically on your next order!
                                </div>
                              ) : (
                                <div
                                  className="rounded-xl border divide-y overflow-hidden"
                                  style={{
                                    backgroundColor: unifiedPalette.surface,
                                    borderColor: unifiedPalette.border,
                                  }}
                                >
                                  {effectiveLoyaltyProfile.history.slice(0, 10).map((entry) => {
                                    const dir = String(entry.direction || "").toLowerCase();
                                    const isDebit = dir === "redeem" || dir === "expire" || dir === "debit" || entry.points < 0;
                                    const absPts = Math.abs(Number(entry.points || 0));
                                    return (
                                      <div
                                        key={entry.id}
                                        className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]"
                                        style={{ borderColor: unifiedPalette.border }}
                                      >
                                        <div className="min-w-0">
                                          <div className="font-semibold truncate" style={{ color: unifiedPalette.text }}>
                                            {entry.note || (isDebit ? "Points redeemed" : "Points earned")}
                                          </div>
                                          <div className="text-[10px]" style={{ color: unifiedPalette.muted }}>
                                            {formatDateTimeIST(entry.created_at)}
                                            {entry.channel ? ` · ${entry.channel.toUpperCase()}` : ""}
                                          </div>
                                        </div>
                                        <span
                                          className={`font-mono font-extrabold shrink-0 ${
                                            isDebit ? "text-rose-500" : ""
                                          }`}
                                          style={!isDebit ? { color: unifiedPalette.success } : undefined}
                                        >
                                          {isDebit ? `−${absPts}` : `+${absPts}`} pts
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  ) : null}

                  {/* VERIFIED CUSTOMER STATUS BADGE */}
                  <div
                    className={`${
                      effectiveLoyaltyProfile?.enabled ? "" : "-mt-7 relative z-20 shadow-lg"
                    } rounded-2xl border p-3.5 flex items-center justify-between shadow-2xs`}
                    style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className="h-9 w-9 rounded-xl border flex items-center justify-center"
                        style={{
                          backgroundColor: unifiedPalette.surfaceAlt,
                          borderColor: unifiedPalette.border,
                          color: unifiedPalette.primary,
                        }}
                      >
                        <ShieldCheck size={18} />
                      </div>
                      <div>
                        <div className="text-xs font-bold" style={{ color: unifiedPalette.text }}>
                          Verified Customer Profile
                        </div>
                        <div className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                          Secure OTP Authenticated Account
                        </div>
                      </div>
                    </div>
                    <span
                      className="px-2.5 py-1 rounded-full text-[10px] font-bold border"
                      style={{
                        backgroundColor: unifiedPalette.successSoft,
                        borderColor: unifiedPalette.success,
                        color: unifiedPalette.success,
                      }}
                    >
                      Active
                    </span>
                  </div>

                  {/* QUICK ACTION TILES (2 cols when returns OFF, 3 cols when returns ON) */}
                  <div className={`grid gap-2 ${returnsEnabled ? "grid-cols-3" : "grid-cols-2"}`}>
                    {/* Saved Addresses */}
                    <button
                      type="button"
                      onClick={() => {
                        if (storefrontCustomer) setAddressSheetOpen(true);
                        else setProfileAddressesOpen(true);
                      }}
                      className="flex flex-col items-center text-center justify-center rounded-2xl border p-2.5 sm:p-3 shadow-2xs transition group cursor-pointer min-h-[84px] hover:opacity-90"
                      style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                    >
                      <MapPin size={20} style={{ color: unifiedPalette.primary }} className="group-hover:scale-105 transition" />
                      <span className="mt-1.5 text-[11px] font-bold leading-tight" style={{ color: unifiedPalette.text }}>
                        Saved<br />Address
                      </span>
                    </button>

                    {/* Payment Modes */}
                    <button
                      type="button"
                      onClick={() => setProfilePaymentsOpen(true)}
                      className="flex flex-col items-center text-center justify-center rounded-2xl border p-2.5 sm:p-3 shadow-2xs transition group cursor-pointer min-h-[84px] hover:opacity-90"
                      style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                    >
                      <CreditCard size={20} style={{ color: unifiedPalette.primary }} className="group-hover:scale-105 transition" />
                      <span className="mt-1.5 text-[11px] font-bold leading-tight" style={{ color: unifiedPalette.text }}>
                        Payment<br />Modes
                      </span>
                    </button>

                    {/* Returns & Refunds (ONLY shown when returnsEnabled === true) */}
                    {returnsEnabled && (
                      <button
                        type="button"
                        onClick={() => {
                          setHighlightedReturnId(null);
                          setProfileRefundsOpen(true);
                          void refreshCustomerReturns(slug);
                        }}
                        className="relative flex flex-col items-center text-center justify-center rounded-2xl border p-2.5 sm:p-3 shadow-2xs transition group cursor-pointer min-h-[84px] hover:opacity-90"
                        style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                      >
                        {(openReturnsCount > 0 || customerReturns.length > 0) && (
                          <span
                            className="absolute right-1.5 top-1.5 min-w-5 h-5 rounded-full px-1 flex items-center justify-center text-[10px] font-extrabold"
                            style={{
                              backgroundColor:
                                openReturnsCount > 0 ? unifiedPalette.primary : unifiedPalette.surfaceAlt,
                              color:
                                openReturnsCount > 0 ? unifiedPalette.primaryInk : unifiedPalette.text,
                            }}
                          >
                            {openReturnsCount > 0 ? openReturnsCount : customerReturns.length}
                          </span>
                        )}
                        <RotateCcw size={20} style={{ color: unifiedPalette.primary }} className="group-hover:scale-105 transition" />
                        <span className="mt-1.5 text-[11px] font-bold leading-tight" style={{ color: unifiedPalette.text }}>
                          My<br />Refunds
                        </span>
                      </button>
                    )}
                  </div>

                  {/* QUICK ACTION ROWS */}
                  <div
                    className="rounded-2xl border shadow-2xs overflow-hidden divide-y"
                    style={{
                      backgroundColor: unifiedPalette.surface,
                      borderColor: unifiedPalette.border,
                    }}
                  >
                    {/* Coupons & Offers */}
                    <button
                      type="button"
                      onClick={() => setProfileCouponsOpen(true)}
                      className="w-full flex items-center justify-between p-3.5 text-left transition cursor-pointer hover:opacity-85"
                      style={{ borderColor: unifiedPalette.border }}
                    >
                      <div className="flex items-center gap-3">
                        <Tag size={18} style={{ color: unifiedPalette.primary }} />
                        <span className="text-xs font-bold" style={{ color: unifiedPalette.text }}>
                          Available Coupons &amp; Offers
                        </span>
                      </div>
                      <ChevronRight size={16} style={{ color: unifiedPalette.muted }} />
                    </button>

                    {/* Dedicated Account Page Link */}
                    <Link
                      href={`/account?store=${encodeURIComponent(slug)}`}
                      className="w-full flex items-center justify-between p-3.5 text-left transition cursor-pointer hover:opacity-85"
                      style={{ borderColor: unifiedPalette.border }}
                    >
                      <div className="flex items-center gap-3">
                        <ExternalLink size={18} style={{ color: unifiedPalette.primary }} />
                        <span className="text-xs font-bold" style={{ color: unifiedPalette.text }}>
                          Full Account Dashboard Page
                        </span>
                      </div>
                      <ChevronRight size={16} style={{ color: unifiedPalette.muted }} />
                    </Link>

                    {/* Store Help & Support */}
                    <button
                      type="button"
                      onClick={() => setContactModalOpen(true)}
                      className="w-full flex items-center justify-between p-3.5 text-left transition cursor-pointer hover:opacity-85"
                      style={{ borderColor: unifiedPalette.border }}
                    >
                      <div className="flex items-center gap-3">
                        <HelpCircle size={18} style={{ color: unifiedPalette.primary }} />
                        <span className="text-xs font-bold" style={{ color: unifiedPalette.text }}>
                          Store Support &amp; FAQ
                        </span>
                      </div>
                      <ChevronRight size={16} style={{ color: unifiedPalette.muted }} />
                    </button>
                  </div>

                  {/* PAST ORDERS SECTION */}
                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between">
                      <h4
                        className="text-xs font-bold uppercase tracking-wider"
                        style={{ color: unifiedPalette.text }}
                      >
                        PAST ORDERS
                      </h4>
                      <button
                        type="button"
                        onClick={() => {
                          void refreshCustomerOrders(phone, true);
                          void refreshCustomerReturns(slug);
                        }}
                        className="text-[11px] font-bold hover:underline flex items-center gap-1 cursor-pointer"
                        style={{ color: unifiedPalette.primary }}
                      >
                        <RefreshCw size={11} className={loadingOrders ? "animate-spin" : ""} />
                        <span>Refresh</span>
                      </button>
                    </div>

                    {/* Segment Filter Tabs */}
                    <div className="flex items-center gap-2 pt-0.5 overflow-x-auto no-scrollbar">
                      {[
                        { id: "all" as const, label: "All Orders", count: customerOrders.length },
                        {
                          id: "delivery" as const,
                          label: "Delivery",
                          count: customerOrders.filter((o: any) => o.fulfillment === "delivery").length,
                        },
                      ].map((tab) => {
                        const active = profileOrdersSegment === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setProfileOrdersSegment(tab.id)}
                            className="rounded-full px-3.5 py-1.5 text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer"
                            style={
                              active
                                ? {
                                    backgroundColor: unifiedPalette.primary,
                                    color: unifiedPalette.primaryInk,
                                  }
                                : {
                                    backgroundColor: unifiedPalette.surfaceAlt,
                                    color: unifiedPalette.muted,
                                  }
                            }
                          >
                            <span>{tab.label}</span>
                            <span className="ml-1 text-[10px] opacity-80 font-mono">({tab.count})</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Orders List */}
                    {loadingOrders ? (
                      <div className="py-8 text-center text-xs font-semibold" style={{ color: unifiedPalette.muted }}>
                        Loading your verified order history...
                      </div>
                    ) : customerOrders.length === 0 ? (
                      <div
                        className="rounded-2xl border p-8 text-center space-y-2"
                        style={{ backgroundColor: unifiedPalette.surface, borderColor: unifiedPalette.border }}
                      >
                        <ShoppingBag size={32} className="mx-auto opacity-40" style={{ color: unifiedPalette.muted }} />
                        <div className="text-xs font-bold" style={{ color: unifiedPalette.text }}>
                          No orders placed yet
                        </div>
                        <p className="text-[11px] max-w-xs mx-auto" style={{ color: unifiedPalette.muted }}>
                          You haven&apos;t placed any orders with +91 {phone} yet. Browse our store catalog and order today!
                        </p>
                      </div>
                    ) : (
                      customerOrders
                        .filter((ord: any) => {
                          if (profileOrdersSegment === "delivery") return ord.fulfillment === "delivery";
                          return true;
                        })
                        .map((ord: any) => {
                          const isDeliv = ord.fulfillment === "delivery";
                          const ratingData = orderRatings[ord.number] as { food?: number; delivery?: number } | undefined;
                          const persistedOrderRating = Number(ord.delivery_rating?.rating ?? 0);
                          const persistedDeliveryRating = Number(
                            ord.delivery_rating?.delivery_rating ?? persistedOrderRating,
                          );
                          const storeRating = Number(ratingData?.food ?? persistedOrderRating);
                          const deliveryRating = Number(
                            ratingData?.delivery ?? persistedDeliveryRating,
                          );
                          const ordReturns = mergeOrderReturns(ord, customerReturns);
                          const canReturnOrder = canOrderRequestReturn(ord, returnPolicy, customerReturns);

                          const dateStr = formatDateTimeIST(ord.created_at, { fallback: "Recent" });

                          const firstLine = ord.lines?.[0];
                          const matchingCatalogItem = firstLine
                            ? items.find(
                                (i) =>
                                  i.id === firstLine.store_item_id ||
                                  i.name?.toLowerCase() === firstLine.name?.toLowerCase(),
                              )
                            : null;
                          const orderImageUrl =
                            firstLine?.image_url ||
                            firstLine?.image ||
                            ord.image_url ||
                            (matchingCatalogItem ? productImageFor(matchingCatalogItem) : null);

                          return (
                            <div
                              key={ord.number}
                              className="rounded-2xl border p-4 shadow-sm space-y-3 transition"
                              style={{
                                backgroundColor: unifiedPalette.surface,
                                borderColor: unifiedPalette.border,
                              }}
                            >
                              {/* Order Card Header */}
                              <div className="flex items-center gap-3">
                                <div
                                  className="relative h-11 w-11 rounded-xl overflow-hidden border flex items-center justify-center shrink-0 shadow-2xs"
                                  style={{
                                    backgroundColor: unifiedPalette.primarySoft,
                                    borderColor: unifiedPalette.border,
                                  }}
                                >
                                  {orderImageUrl ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={orderImageUrl}
                                      alt={firstLine?.name || displayStoreName}
                                      className="h-full w-full object-cover"
                                      onError={(e) => {
                                        (e.currentTarget as HTMLElement).style.display = "none";
                                        const fallback = e.currentTarget.parentElement?.querySelector(
                                          ".fallback-img",
                                        ) as HTMLElement | null;
                                        if (fallback) fallback.style.display = "flex";
                                      }}
                                    />
                                  ) : null}
                                  <div
                                    className={`fallback-img h-full w-full items-center justify-center ${
                                      orderImageUrl ? "hidden" : "flex"
                                    }`}
                                    style={{
                                      backgroundColor: unifiedPalette.primarySoft,
                                      color: unifiedPalette.primary,
                                    }}
                                  >
                                    <ShoppingBag size={18} />
                                  </div>
                                </div>
                                <div className="min-w-0 flex-1">
                                  {(() => {
                                    const ordMeta = getOrderStatusMeta(ord.status, ord.delivery_status);
                                    const ordVehicle = formatDriverVehicle(
                                      ord.delivery_vehicle_type,
                                      ord.delivery_vehicle_number,
                                    );
                                    return (
                                      <>
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <h5
                                            className="font-bold text-sm truncate"
                                            style={{ color: unifiedPalette.text }}
                                          >
                                            {displayStoreName}
                                          </h5>
                                          <span
                                            className={`font-bold text-[10px] inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border shrink-0 ${ordMeta.badgeClass}`}
                                          >
                                            <span>{ordMeta.shortLabel}</span>
                                            {ordMeta.key === "delivered" ? (
                                              <CheckCircle2 size={10} className="text-emerald-600" />
                                            ) : null}
                                          </span>
                                        </div>
                                        <p className="text-[11px] truncate mt-0.5" style={{ color: unifiedPalette.muted }}>
                                          {isDeliv ? "Doorstep Delivery" : "Store Counter Pickup"} · {dateStr}
                                        </p>
                                        {ord.delivery_staff_name ? (
                                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold">
                                            <span
                                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5"
                                              style={{
                                                backgroundColor: unifiedPalette.surfaceAlt,
                                                color: unifiedPalette.text,
                                              }}
                                            >
                                              <Bike size={11} style={{ color: unifiedPalette.primary }} />
                                              <span>{ord.delivery_staff_name}</span>
                                            </span>
                                            {ordVehicle ? (
                                              <span
                                                className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                                style={{
                                                  backgroundColor: unifiedPalette.primarySoft,
                                                  borderColor: unifiedPalette.primary,
                                                  color: unifiedPalette.primary,
                                                }}
                                              >
                                                {ordVehicle}
                                              </span>
                                            ) : null}
                                          </div>
                                        ) : null}
                                      </>
                                    );
                                  })()}
                                </div>
                              </div>

                              {/* Items Line */}
                              {ord.lines && Array.isArray(ord.lines) && ord.lines.length > 0 && (
                                <div className="flex items-center text-xs">
                                  <span
                                    className="rounded px-1.5 py-0.5 text-[10px] font-bold mr-2 shrink-0"
                                    style={{
                                      backgroundColor: unifiedPalette.surfaceAlt,
                                      color: unifiedPalette.text,
                                    }}
                                  >
                                    {ord.lines[0]?.qty || 1}×
                                  </span>
                                  <span className="font-semibold truncate" style={{ color: unifiedPalette.text }}>
                                    {ord.lines.map((l: any) => l.name).join(", ")}
                                  </span>
                                </div>
                              )}

                              {/* Live RMA Status Pills (clickable to view full details in Refunds modal) */}
                              {returnsEnabled && ordReturns.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {ordReturns.map((r) => {
                                    const meta = getReturnStatusMeta(r.status, unifiedPalette.isDark, r.refund_status);
                                    const code = r.rma_number || r.return_number || "Return";
                                    const isRefunded = ["refunded", "closed", "completed"].includes(
                                      String(r.status || "").toLowerCase(),
                                    );
                                    return (
                                      <button
                                        key={r.id}
                                        type="button"
                                        onClick={() => {
                                          setHighlightedReturnId(r.id);
                                          setProfileRefundsOpen(true);
                                          void refreshCustomerReturns(slug);
                                        }}
                                        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-bold cursor-pointer transition hover:opacity-90"
                                        style={{
                                          backgroundColor: meta.bg,
                                          borderColor: meta.border,
                                          color: meta.text,
                                        }}
                                      >
                                        <RotateCcw size={11} />
                                        <span>
                                          {code} · {meta.label}
                                          {isRefunded && r.refund_amount_paise > 0
                                            ? ` ${formatPaise(r.refund_amount_paise, resolvedCurrency)}`
                                            : ""}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Divider */}
                              <div className="border-t" style={{ borderColor: unifiedPalette.border }} />

                              {/* Dual Star Rating: Store Rating & Delivery Rating */}
                              <div className="grid grid-cols-2 gap-2 text-xs">
                                <div className="space-y-1">
                                  <div className="text-[11px] font-bold" style={{ color: unifiedPalette.muted }}>
                                    Store Rating
                                  </div>
                                  <div className="flex items-center gap-0.5">
                                    {[1, 2, 3, 4, 5].map((star) => (
                                      <button
                                        key={star}
                                        type="button"
                                        onClick={() => void handleRateOrder(ord, star, "food")}
                                        className="p-0.5 text-amber-400 hover:scale-110 transition cursor-pointer"
                                        title={`Rate store ${star} stars`}
                                      >
                                        <Star
                                          size={15}
                                          className={
                                            star <= storeRating
                                              ? "fill-amber-400 text-amber-400"
                                              : unifiedPalette.isDark
                                                ? "text-slate-600"
                                                : "text-slate-300"
                                          }
                                        />
                                      </button>
                                    ))}
                                  </div>
                                </div>

                                <div className="space-y-1">
                                  <div className="text-[11px] font-bold" style={{ color: unifiedPalette.muted }}>
                                    Delivery Rating
                                  </div>
                                  <div className="flex items-center gap-0.5">
                                    {[1, 2, 3, 4, 5].map((star) => (
                                      <button
                                        key={star}
                                        type="button"
                                        onClick={() => void handleRateOrder(ord, star, "delivery")}
                                        className="p-0.5 text-amber-400 hover:scale-110 transition cursor-pointer"
                                        title={`Rate delivery ${star} stars`}
                                      >
                                        <Star
                                          size={15}
                                          className={
                                            star <= deliveryRating
                                              ? "fill-amber-400 text-amber-400"
                                              : unifiedPalette.isDark
                                                ? "text-slate-600"
                                                : "text-slate-300"
                                          }
                                        />
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>

                              {/* Reorder CTA & Strictly Conditional Return / Refund CTA */}
                              <div className="pt-0.5 flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleReorder(ord)}
                                  className="flex-1 py-2.5 rounded-xl font-bold text-xs tracking-wide transition border flex items-center justify-center gap-2 cursor-pointer shadow-2xs hover:opacity-90"
                                  style={{
                                    backgroundColor: unifiedPalette.primarySoft,
                                    borderColor: unifiedPalette.primary,
                                    color: unifiedPalette.primary,
                                  }}
                                >
                                  <RefreshCw size={13} />
                                  <span>Reorder</span>
                                </button>
                                {canReturnOrder && (
                                  <button
                                    type="button"
                                    onClick={() => openReturnModalForOrder(ord)}
                                    className="px-3.5 py-2.5 rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition hover:opacity-90"
                                    style={{
                                      backgroundColor: unifiedPalette.surfaceAlt,
                                      borderColor: unifiedPalette.border,
                                      color: unifiedPalette.text,
                                    }}
                                  >
                                    <RotateCcw size={13} />
                                    <span>Return / Refund</span>
                                  </button>
                                )}
                              </div>

                              {/* Card Footer: Metadata, Track, Tax Invoice PDF & Print */}
                              <div
                                className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs"
                                style={{ borderColor: unifiedPalette.border }}
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[11px] font-medium" style={{ color: unifiedPalette.muted }}>
                                    Order #{ord.number} ·{" "}
                                    <strong className="font-mono" style={{ color: unifiedPalette.text }}>
                                      {formatStorePrice(ord.total_paise || 0)}
                                    </strong>
                                  </span>

                                  {ord.delivery_otp && (
                                    <span
                                      className="rounded-md border px-1.5 py-0.5 text-[10px] font-mono font-bold"
                                      style={{
                                        backgroundColor: unifiedPalette.successSoft,
                                        borderColor: unifiedPalette.success,
                                        color: unifiedPalette.success,
                                      }}
                                    >
                                      OTP: {ord.delivery_otp}
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Link
                                    href={
                                      ord.tracking_token
                                        ? `/track?order=${encodeURIComponent(ord.number)}&token=${encodeURIComponent(ord.tracking_token)}`
                                        : `/track?order=${encodeURIComponent(ord.number)}`
                                    }
                                    onClick={() => {
                                      setOrdersDrawerOpen(false);
                                      setCustomerProfileOpen(false);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition hover:opacity-85"
                                    style={{
                                      borderColor: unifiedPalette.border,
                                      backgroundColor: unifiedPalette.surfaceAlt,
                                      color: unifiedPalette.text,
                                    }}
                                  >
                                    <Clock size={11} />
                                    <span>Track</span>
                                  </Link>

                                  <button
                                    type="button"
                                    disabled={downloadingInvoiceKey === (ord.id || ord.number)}
                                    onClick={() =>
                                      void handleDownloadInvoicePdf(ord.id || ord.number, ord.number, {
                                        token: ord.tracking_token,
                                        phone: ord.customer_phone || phone,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold cursor-pointer transition hover:opacity-85 disabled:opacity-60"
                                    style={{
                                      borderColor: unifiedPalette.primary,
                                      backgroundColor: unifiedPalette.primarySoft,
                                      color: unifiedPalette.primary,
                                    }}
                                  >
                                    <Download size={11} />
                                    <span>
                                      {downloadingInvoiceKey === (ord.id || ord.number)
                                        ? "Downloading…"
                                        : "Tax Invoice (PDF)"}
                                    </span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Order Return / Refund Request Modal */}
      {shopReturnOrder && (() => {
        const isCodOrder = ["cod", "cash", "pay_at_store"].includes(
          String(shopReturnOrder.payment_method || "").toLowerCase(),
        );
        const allowedRefundMethods = returnPolicy.allowedRefundMethods.filter(
          (m) => !(isCodOrder && m === "original_gateway"),
        );
        const effectiveRefundMethods =
          allowedRefundMethods.length > 0 ? allowedRefundMethods : ["upi", "bank_transfer"];
        const reasonOptions = normalizeReturnReasons(returnPolicy.reasons);
        const { lineStatusByItemId } = getEligibleReturnLinesForOrder(
          shopReturnOrder,
          customerReturns,
          returnPolicy,
        );

        const estimatedRefundPaise = Math.min(
          Number(shopReturnOrder.total_paise || 0),
          (shopReturnOrder.lines || []).reduce((sum, ln) => {
            const sid = String(ln.store_item_id || ln.id || "");
            const st = sid ? (lineStatusByItemId[sid] ?? getReturnLineStatus(ln, shopReturnOrder, returnPolicy)) : null;
            if (!sid || !st || !st.eligible) return sum;
            const q = Math.min(st.remainingQty, Math.max(0, Number(shopReturnQtys[sid] ?? 0)));
            return sum + Math.round(q * Number(ln.unit_price_paise || 0));
          }, 0),
        );

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
            <div
              className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
              style={{
                backgroundColor: unifiedPalette.surface,
                borderColor: unifiedPalette.border,
                color: unifiedPalette.text,
              }}
            >
              <div
                className="flex items-center justify-between border-b px-5 py-4 shrink-0"
                style={{ borderColor: unifiedPalette.border }}
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className="grid size-8 place-items-center rounded-xl"
                    style={{ backgroundColor: unifiedPalette.primarySoft, color: unifiedPalette.primary }}
                  >
                    <RotateCcw size={16} />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
                      Request Return / Refund
                    </h3>
                    <p className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                      Order #{shopReturnOrder.number} · {returnPolicy.returnWindowDays}-day return policy
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShopReturnOrder(null)}
                  className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
                  style={{ color: unifiedPalette.muted }}
                >
                  <X size={16} />
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const selectedLines = (shopReturnOrder.lines || [])
                    .map((l) => {
                      const sid = String(l.store_item_id || l.id || "");
                      const st = sid ? (lineStatusByItemId[sid] ?? getReturnLineStatus(l, shopReturnOrder, returnPolicy)) : null;
                      const maxRem = st?.eligible ? st.remainingQty : 0;
                      return {
                        store_item_id: sid,
                        qty: Math.min(maxRem, Math.max(0, Number(shopReturnQtys[sid] ?? 0))),
                      };
                    })
                    .filter((l) => l.store_item_id && l.qty > 0);
                  if (selectedLines.length === 0) {
                    setShopReturnFeedback({ ok: false, text: "Select at least one returnable item quantity." });
                    return;
                  }
                  if (returnPolicy.requireCustomerNote && !shopReturnNotes.trim()) {
                    setShopReturnFeedback({ ok: false, text: "Please provide a brief explanation note for this request." });
                    return;
                  }
                  if (returnPolicy.requirePhotoEvidence && shopReturnEvidenceUrls.length === 0) {
                    setShopReturnFeedback({ ok: false, text: "Please upload at least one photo as evidence." });
                    return;
                  }

                  setShopSubmittingReturn(true);
                  setShopReturnFeedback(null);
                  try {
                    const effectiveMethod =
                      shopReturnRequestType === "replacement"
                        ? undefined
                        : effectiveRefundMethods.includes(shopReturnMethod)
                          ? shopReturnMethod
                          : effectiveRefundMethods[0];
                    const res = await submitOrderReturnRequest(slug, shopReturnOrder.number || shopReturnOrder.id, {
                      phone: (phone || shopReturnOrder.customer_phone || "").trim() || undefined,
                      request_type: shopReturnRequestType,
                      reason_code: shopReturnReason,
                      refund_method: effectiveMethod,
                      customer_notes: shopReturnNotes.trim() || undefined,
                      evidence_urls: shopReturnEvidenceUrls.length > 0 ? shopReturnEvidenceUrls : undefined,
                      lines: selectedLines,
                    });
                    const rmaLabel = res.return.rma_number || res.return.return_number || "request";
                    setShopReturnOrder(null);
                    setMessage(`Return request ${rmaLabel} submitted for store review`);
                    void refreshCustomerOrders(phone, true);
                    void refreshCustomerReturns(slug);
                  } catch (err) {
                    setShopReturnFeedback({
                      ok: false,
                      text: err instanceof Error ? err.message : "Could not submit return request.",
                    });
                  } finally {
                    setShopSubmittingReturn(false);
                  }
                }}
                className="flex-1 overflow-y-auto p-5 space-y-4"
              >
                {/* 1. Select Items & Quantities */}
                <div className="space-y-2">
                  <div className="text-xs font-bold" style={{ color: unifiedPalette.text }}>
                    1. Select Items &amp; Quantities
                  </div>
                  <div className="max-h-44 overflow-y-auto space-y-2 pr-0.5">
                    {(shopReturnOrder.lines || []).map((ln, idx) => {
                      const sid = String(ln.store_item_id || ln.id || `line-${idx}`);
                      const lineStatus = lineStatusByItemId[sid] ?? getReturnLineStatus(ln, shopReturnOrder, returnPolicy);
                      const isReturnable = lineStatus.isReturnable;
                      const isWindowExpired = lineStatus.windowExpired;
                      const maxQty = lineStatus.eligible ? lineStatus.remainingQty : 0;
                      const curQty = lineStatus.eligible ? Math.min(maxQty, Math.max(0, Number(shopReturnQtys[sid] ?? 0))) : 0;
                      const disabled = !lineStatus.eligible || maxQty <= 0;

                      return (
                        <div
                          key={sid}
                          className="flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-xs"
                          style={{
                            backgroundColor: unifiedPalette.canvas,
                            borderColor: curQty > 0 ? unifiedPalette.primary : unifiedPalette.border,
                            opacity: disabled ? 0.72 : 1,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={!disabled && curQty > 0}
                            disabled={disabled}
                            onChange={(e) => {
                              if (disabled) return;
                              setShopReturnQtys((cur) => ({ ...cur, [sid]: e.target.checked ? maxQty : 0 }));
                            }}
                            aria-label={`Select ${ln.name} for return`}
                            className="size-4 shrink-0 rounded disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                            style={{ accentColor: unifiedPalette.primary }}
                          />

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold truncate" style={{ color: unifiedPalette.text }}>
                                {ln.name}
                              </span>
                              {!isReturnable && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                  style={{
                                    backgroundColor: unifiedPalette.isDark ? "#33121B" : "#FFF1F2",
                                    borderColor: unifiedPalette.isDark ? "#7F1D1D" : "#FECDD3",
                                    color: unifiedPalette.isDark ? "#FDA4AF" : "#BE123C",
                                  }}
                                >
                                  <Ban size={10} /> Not eligible for return / refund
                                </span>
                              )}
                              {isReturnable && isWindowExpired && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                  style={{
                                    backgroundColor: unifiedPalette.isDark ? "#2D210B" : "#FEF3C7",
                                    borderColor: unifiedPalette.isDark ? "#5C4212" : "#FDE68A",
                                    color: unifiedPalette.isDark ? "#FCD34D" : "#92400E",
                                  }}
                                >
                                  <Clock size={10} /> Return window expired ({lineStatus.effectiveWindowDays}d)
                                </span>
                              )}
                              {isReturnable && !isWindowExpired && maxQty <= 0 && (
                                <span
                                  className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                                  style={{
                                    backgroundColor: unifiedPalette.surfaceAlt,
                                    color: unifiedPalette.muted,
                                  }}
                                >
                                  Already Requested
                                </span>
                              )}
                              {lineStatus.eligible && lineStatus.hasCustomWindow && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                  style={{
                                    backgroundColor: unifiedPalette.isDark ? "#0F291A" : "#ECFDF5",
                                    borderColor: unifiedPalette.isDark ? "#166534" : "#A7F3D0",
                                    color: unifiedPalette.isDark ? "#4ADE80" : "#047857",
                                  }}
                                >
                                  <RotateCcw size={9.5} /> {lineStatus.effectiveWindowDays}d return window
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] mt-0.5" style={{ color: unifiedPalette.muted }}>
                              {formatPaise(ln.unit_price_paise || 0, resolvedCurrency)} each · Ordered {ln.qty}
                              {curQty > 0 ? ` · Refund ${formatPaise(curQty * (ln.unit_price_paise || 0), resolvedCurrency)}` : ""}
                            </div>
                          </div>

                          <div
                            className="inline-flex items-center rounded-lg border shrink-0"
                            style={{
                              backgroundColor: unifiedPalette.surface,
                              borderColor: unifiedPalette.border,
                            }}
                          >
                            <button
                              type="button"
                              disabled={disabled || curQty <= 0}
                              onClick={() =>
                                setShopReturnQtys((cur) => ({ ...cur, [sid]: Math.max(0, curQty - 1) }))
                              }
                              className="grid size-7 place-items-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              style={{ color: unifiedPalette.text }}
                              aria-label="Decrease return quantity"
                            >
                              <Minus size={12} />
                            </button>
                            <span
                              className="w-7 text-center font-mono text-xs font-bold"
                              style={{ color: unifiedPalette.text }}
                            >
                              {curQty}
                            </span>
                            <button
                              type="button"
                              disabled={disabled || curQty >= maxQty}
                              onClick={() =>
                                setShopReturnQtys((cur) => ({ ...cur, [sid]: Math.min(maxQty, curQty + 1) }))
                              }
                              className="grid size-7 place-items-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              style={{ color: unifiedPalette.text }}
                              aria-label="Increase return quantity"
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Request Type */}
                <div className="space-y-1.5">
                  <div className="text-xs font-bold" style={{ color: unifiedPalette.text }}>
                    2. Request Type
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {returnPolicy.allowedRequestTypes.map((rt) => {
                      const active = shopReturnRequestType === rt;
                      return (
                        <button
                          key={rt}
                          type="button"
                          onClick={() => setShopReturnRequestType(rt)}
                          className="rounded-xl border px-2.5 py-2 text-[11px] font-bold transition cursor-pointer text-center"
                          style={
                            active
                              ? {
                                  backgroundColor: unifiedPalette.primary,
                                  borderColor: unifiedPalette.primary,
                                  color: unifiedPalette.primaryInk,
                                }
                              : {
                                  backgroundColor: unifiedPalette.canvas,
                                  borderColor: unifiedPalette.border,
                                  color: unifiedPalette.text,
                                }
                          }
                        >
                          {RETURN_REQUEST_TYPE_LABELS[rt] || rt.replace(/_/g, " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Reason & Refund Method */}
                <div className={`grid gap-2.5 ${shopReturnRequestType === "replacement" ? "grid-cols-1" : "grid-cols-2"}`}>
                  <label className="text-xs font-bold block" style={{ color: unifiedPalette.text }}>
                    Reason
                    <select
                      value={shopReturnReason}
                      onChange={(e) => setShopReturnReason(e.target.value)}
                      className="mt-1 h-9 w-full rounded-xl border px-2.5 text-xs font-medium outline-none"
                      style={{
                        backgroundColor: unifiedPalette.canvas,
                        borderColor: unifiedPalette.border,
                        color: unifiedPalette.text,
                      }}
                    >
                      {reasonOptions.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  {shopReturnRequestType !== "replacement" && (
                    <label className="text-xs font-bold block" style={{ color: unifiedPalette.text }}>
                      Refund Method
                      <select
                        value={
                          effectiveRefundMethods.includes(shopReturnMethod)
                            ? shopReturnMethod
                            : effectiveRefundMethods[0]
                        }
                        onChange={(e) => setShopReturnMethod(e.target.value)}
                        className="mt-1 h-9 w-full rounded-xl border px-2.5 text-xs font-medium outline-none"
                        style={{
                          backgroundColor: unifiedPalette.canvas,
                          borderColor: unifiedPalette.border,
                          color: unifiedPalette.text,
                        }}
                      >
                        {effectiveRefundMethods.map((m) => (
                          <option key={m} value={m}>
                            {RETURN_REFUND_METHOD_LABELS[m] || m.replace(/_/g, " ")}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {/* 4. Explanation Note */}
                <label className="text-xs font-bold block" style={{ color: unifiedPalette.text }}>
                  <span>Explanation Note </span>
                  <span
                    className="font-semibold text-[10.5px]"
                    style={{ color: returnPolicy.requireCustomerNote ? "#e11d48" : unifiedPalette.muted }}
                  >
                    {returnPolicy.requireCustomerNote ? "(Required)" : "(Optional)"}
                  </span>
                  <textarea
                    rows={2}
                    required={returnPolicy.requireCustomerNote}
                    value={shopReturnNotes}
                    onChange={(e) => setShopReturnNotes(e.target.value)}
                    placeholder="Describe the item condition or issue clearly..."
                    className="mt-1 w-full rounded-xl border p-2.5 text-xs font-normal outline-none"
                    style={{
                      backgroundColor: unifiedPalette.canvas,
                      borderColor: unifiedPalette.border,
                      color: unifiedPalette.text,
                    }}
                  />
                </label>

                {/* 5. Photo Evidence Upload */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span style={{ color: unifiedPalette.text }}>
                      Photo Evidence{" "}
                      <span
                        className="font-semibold text-[10.5px]"
                        style={{ color: returnPolicy.requirePhotoEvidence ? "#e11d48" : unifiedPalette.muted }}
                      >
                        {returnPolicy.requirePhotoEvidence ? "(Required)" : "(Optional, up to 5)"}
                      </span>
                    </span>
                    {shopReturnEvidenceUrls.length < 5 && (
                      <label
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold cursor-pointer transition hover:opacity-90"
                        style={{
                          backgroundColor: unifiedPalette.primarySoft,
                          borderColor: unifiedPalette.primary,
                          color: unifiedPalette.primary,
                        }}
                      >
                        <Camera size={12} />
                        <span>{shopUploadingEvidence ? "Uploading..." : "Upload Photo"}</span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          disabled={shopUploadingEvidence}
                          className="hidden"
                          onChange={async (e) => {
                            const files = Array.from(e.target.files || []).slice(
                              0,
                              Math.max(0, 5 - shopReturnEvidenceUrls.length),
                            );
                            e.target.value = "";
                            if (files.length === 0) return;
                            setShopUploadingEvidence(true);
                            setShopReturnFeedback(null);
                            try {
                              const uploaded: string[] = [];
                              for (const file of files) {
                                const res = await uploadReturnEvidence(slug, file);
                                if (res.url) uploaded.push(res.url);
                              }
                              if (uploaded.length > 0) {
                                setShopReturnEvidenceUrls((prev) => [...prev, ...uploaded].slice(0, 5));
                              }
                            } catch (err) {
                              setShopReturnFeedback({
                                ok: false,
                                text: err instanceof Error ? err.message : "Could not upload photo.",
                              });
                            } finally {
                              setShopUploadingEvidence(false);
                            }
                          }}
                        />
                      </label>
                    )}
                  </div>

                  {shopReturnEvidenceUrls.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {shopReturnEvidenceUrls.map((url, idx) => (
                        <div
                          key={`${url}-${idx}`}
                          className="relative h-16 w-16 rounded-xl border overflow-hidden"
                          style={{ borderColor: unifiedPalette.border, backgroundColor: unifiedPalette.canvas }}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt={`Evidence ${idx + 1}`} className="h-full w-full object-cover" />
                          <button
                            type="button"
                            onClick={() =>
                              setShopReturnEvidenceUrls((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-black/75 text-white cursor-pointer"
                            aria-label="Remove photo"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Live Estimated Refund Box & Explicit Store Review Notice */}
                <div
                  className="rounded-xl border p-3 space-y-1.5"
                  style={{
                    backgroundColor: unifiedPalette.primarySoft,
                    borderColor: unifiedPalette.primary,
                  }}
                >
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span style={{ color: unifiedPalette.text }}>
                      {shopReturnRequestType === "replacement" ? "Request Summary" : "Estimated Refund Amount"}
                    </span>
                    <span className="font-mono text-sm font-extrabold" style={{ color: unifiedPalette.primary }}>
                      {shopReturnRequestType === "replacement"
                        ? "Item Replacement"
                        : formatPaise(estimatedRefundPaise, resolvedCurrency)}
                    </span>
                  </div>
                  <p className="text-[11px] flex items-start gap-1.5" style={{ color: unifiedPalette.muted }}>
                    <Info size={13} className="mt-0.5 shrink-0" style={{ color: unifiedPalette.primary }} />
                    <span>Your request will be reviewed by the store before approval &amp; refund.</span>
                  </p>
                  {returnPolicy.policyNotice && (
                    <p className="text-[10.5px]" style={{ color: unifiedPalette.muted }}>
                      {returnPolicy.policyNotice}
                    </p>
                  )}
                </div>

                {shopReturnFeedback && (
                  <p
                    className="rounded-xl px-3 py-2 text-xs font-semibold border"
                    style={
                      shopReturnFeedback.ok
                        ? {
                            backgroundColor: unifiedPalette.successSoft,
                            borderColor: unifiedPalette.success,
                            color: unifiedPalette.success,
                          }
                        : {
                            backgroundColor: unifiedPalette.isDark ? "#33121B" : "#FFF1F2",
                            borderColor: unifiedPalette.isDark ? "#7F1D1D" : "#FECDD3",
                            color: unifiedPalette.isDark ? "#FDA4AF" : "#BE123C",
                          }
                    }
                  >
                    {shopReturnFeedback.text}
                  </p>
                )}

                <div
                  className="flex justify-end gap-2 border-t pt-3"
                  style={{ borderColor: unifiedPalette.border }}
                >
                  <button
                    type="button"
                    onClick={() => setShopReturnOrder(null)}
                    className="h-9 rounded-xl border px-4 text-xs font-semibold cursor-pointer"
                    style={{
                      borderColor: unifiedPalette.border,
                      backgroundColor: unifiedPalette.canvas,
                      color: unifiedPalette.text,
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={shopSubmittingReturn || shopUploadingEvidence}
                    className="h-9 rounded-xl px-4 text-xs font-bold disabled:opacity-50 cursor-pointer hover:opacity-95"
                    style={{
                      backgroundColor: unifiedPalette.primary,
                      color: unifiedPalette.primaryInk,
                    }}
                  >
                    {shopSubmittingReturn ? "Submitting..." : "Submit for Store Review"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Account Modals (Profile Edit, Saved Addresses, Coupons, Payment Modes, Returns, Wallet) */}
      <LiveShopProfileEditModal
        open={profileEditOpen}
        unifiedPalette={unifiedPalette}
        name={name}
        setName={setName}
        email={email}
        setEmail={setEmail}
        phone={phone}
        onSave={handleSaveProfile}
        onClose={() => setProfileEditOpen(false)}
      />

      <LiveShopSavedAddressesModal
        open={profileAddressesOpen}
        unifiedPalette={unifiedPalette}
        detectingLocation={detectingLocation}
        savedAddresses={savedAddresses}
        onDetectGps={() => {
          setDetectingLocation(true);
          if ("geolocation" in navigator) {
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                const detectedCoords = toValidBuyerCoords(
                  pos.coords.latitude,
                  pos.coords.longitude,
                );
                setLatitude(pos.coords.latitude);
                setLongitude(pos.coords.longitude);
                setBuyerCoords(detectedCoords);
                setLiveLocationUrl(
                  `https://maps.google.com/?q=${pos.coords.latitude},${pos.coords.longitude}`,
                );
                setLocationSuccess(true);
                setDetectingLocation(false);
                setMessage("GPS location detected accurately!");
                if (slug && detectedCoords) {
                  void handleCheckPincode({ pincode: pincode.trim(), coords: detectedCoords });
                }
              },
              () => {
                setDetectingLocation(false);
                setMessage(
                  "Could not access GPS. Please ensure location permissions are allowed.",
                );
              },
              { enableHighAccuracy: true, timeout: 8000 },
            );
          } else {
            setDetectingLocation(false);
          }
        }}
        onClose={() => setProfileAddressesOpen(false)}
      />

      <LiveShopCouponsModal
        open={profileCouponsOpen}
        unifiedPalette={unifiedPalette}
        publicCoupons={publicCoupons}
        currencySymbol={currencySymbol}
        onApplyCoupon={(code) => {
          setAppliedCouponCode(code);
          setProfileCouponsOpen(false);
          setCustomerProfileOpen(false);
          setCartDrawerOpen(true);
          setMessage(`Coupon ${code} selected for your cart!`);
        }}
        onClose={() => setProfileCouponsOpen(false)}
      />

      <LiveShopPaymentModesModal
        open={profilePaymentsOpen}
        unifiedPalette={unifiedPalette}
        enabledRealGateways={enabledRealGateways}
        onClose={() => setProfilePaymentsOpen(false)}
      />

      <LiveShopReturnsModal
        open={profileRefundsOpen}
        unifiedPalette={unifiedPalette}
        displayStoreName={displayStoreName}
        loadingReturns={loadingReturns}
        customerReturns={customerReturns}
        highlightedReturnId={highlightedReturnId}
        resolvedCurrency={resolvedCurrency}
        returnPolicy={returnPolicy}
        onRefresh={() => void refreshCustomerReturns(slug)}
        onClose={() => setProfileRefundsOpen(false)}
      />

      {/* Storefront Delivery Location Picker & Interactive Map Modal */}
      <DeliveryLocationModal
        open={locationModalOpen}
        onClose={() => {
          pendingMapCallbackRef.current = null;
          setLocationModalOpen(false);
        }}
        required={false}
        brandPrimaryColor={brandPrimaryColor}
        googleMapsApiKey={onlineSettings?.contact?.googleMapsApiKey}
        initialAddress={address}
        initialLandmark={landmark}
        initialPincode={pincode}
        initialLat={latitude}
        initialLng={longitude}
        storeLat={storeLat}
        storeLng={storeLng}
        initialLabel={newAddressLabel || "Home"}
        savedAddresses={savedAddresses}
        selectedAddressId={selectedAddressId}
        onSelectSavedAddress={(addr) => {
          selectAddress(addr);
          setNewAddressLabel(addr.label || "Home");
        }}
        onDeleteSavedAddress={deleteSavedAddress}
        onConfirmLocation={(res) => {
          if (pendingMapCallbackRef.current) {
            const cb = pendingMapCallbackRef.current;
            pendingMapCallbackRef.current = null;
            cb({
              address: res.address,
              landmark: res.landmark,
              pincode: res.pincode,
              latitude: res.latitude,
              longitude: res.longitude,
            });
            return;
          }
          setAddress(res.address);
          setLandmark(res.landmark);
          if (res.pincode) {
            setPincode(res.pincode);
            setActivePincode(res.pincode);
          }
          const confirmedCoords = toValidBuyerCoords(res.latitude, res.longitude);
          setLatitude(confirmedCoords ? confirmedCoords.lat : null);
          setLongitude(confirmedCoords ? confirmedCoords.lng : null);
          setBuyerCoords(confirmedCoords);
          setLiveLocationUrl(res.liveLocationUrl);
          setLocationSuccess(Boolean(confirmedCoords));
          setNewAddressLabel(res.label || "Home");
          if (slug && (res.pincode || confirmedCoords)) {
            void handleCheckPincode({
              pincode: (res.pincode || "").trim(),
              coords: confirmedCoords,
            });
          }
          try {
            const rawCust = window.localStorage.getItem(CUSTOMER_STORAGE_KEY);
            const prevCust = rawCust ? (JSON.parse(rawCust) as Record<string, unknown>) : {};
            window.localStorage.setItem(
              CUSTOMER_STORAGE_KEY,
              JSON.stringify({
                ...prevCust,
                address: res.address,
                landmark: res.landmark,
                pincode: res.pincode,
                latitude: res.latitude,
                longitude: res.longitude,
              }),
            );
          } catch {
            // ignore
          }
          if (res.saveToList) {
            const newId = `addr-${Date.now()}`;
            const nextAddr: SavedCustomerAddress = {
              id: newId,
              label: res.label || "Home",
              name: name.trim() || "Customer",
              phone: phone.trim() || "",
              address: res.address,
              landmark: res.landmark,
              pincode: res.pincode,
              latitude: res.latitude,
              longitude: res.longitude,
              isDefault: savedAddresses.length === 0,
            };
            const updatedList = [nextAddr, ...savedAddresses.filter((a) => a.address !== res.address)];
            setSavedAddresses(updatedList);
            setSelectedAddressId(newId);
            try {
              window.localStorage.setItem(SAVED_ADDRESSES_STORAGE_KEY, JSON.stringify(updatedList));
            } catch {
              // ignore
            }
          }
        }}
      />

      {/* Advanced Filters & Sorting Sheet */}
      <AdvancedFiltersModal
        open={filtersModalOpen}
        darkMode={darkMode}
        primaryColor={brandPrimaryColor}
        currencySymbol={currencySymbol}
        filters={advancedFilters}
        activeCategory={activeCategory}
        availableCategories={categoriesWithCounts}
        availableBrands={availableBrands}
        availableCollections={availableCollections}
        matchedCount={visibleGroupedItems.length}
        onSelectCategory={(cat) => setActiveCategory(cat)}
        onChange={(next) => {
          setAdvancedFilters(next);
          if (next.sortBy !== "discount_desc") {
            setSortBy(next.sortBy);
          }
        }}
        onClearAll={() => {
          setAdvancedFilters(DEFAULT_ADVANCED_FILTERS);
          setActiveCategory("All");
          setSortBy("relevance");
        }}
        onClose={() => setFiltersModalOpen(false)}
      />

      {showNavDock ? (
        <StorefrontNavDock
          storeName={displayStoreName}
          logoUrl={logoUrl}
          primaryColor={brandPrimaryColor}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode(!darkMode)}
          activeTab={navDockActiveTab}
          cartCount={totalItemsCount}
          ordersCount={isVerifiedSignIn ? customerOrders.length : 0}
          isSignedIn={isVerifiedSignIn}
          customerShortName={name ? name.split(" ")[0] : undefined}
          phoneSignInEnabled={onlineSettings?.basics?.phoneSignIn !== false}
          hideMobileBar={viewMode === "checkout" || Boolean(orderConfirmed) || defaultSubView.kind === "product"}
          hideDesktopRail={true}
          onAiChat={aiPublicStatus.storefrontAiReady ? () => setAiChatOpen(true) : undefined}
          onHome={() => {
            setCartDrawerOpen(false);
            setOrdersDrawerOpen(false);
            setOrdersPageOpen(false);
            setCustomerProfileOpen(false);
            setOrderConfirmed(null);
            setDefaultSubView({ kind: "home" });
            setViewMode("catalog");
            if (typeof window !== "undefined") {
              window.scrollTo({ top: 0, behavior: "smooth" });
            }
          }}
          onCategories={() => {
            setCartDrawerOpen(false);
            setOrdersDrawerOpen(false);
            setOrdersPageOpen(false);
            setCustomerProfileOpen(false);
            setOrderConfirmed(null);
            setViewMode("catalog");
            setDefaultSubView({ kind: "categories" });
            if (typeof window !== "undefined") {
              window.scrollTo({ top: 0, behavior: "smooth" });
            }
          }}
          onOrders={openStandaloneOrdersPage}
          onCart={() => {
            setOrdersDrawerOpen(false);
            setCustomerProfileOpen(false);
            setCartDrawerOpen(true);
          }}
          onTrack={() => {
            if (typeof window !== "undefined") {
              window.location.href = buildTrackOrderHref(activeTrackingOrder);
            }
          }}
          onAccount={() => {
            setOrdersPageOpen(false);
            if (isVerifiedSignIn) {
              setCustomerProfileOpen(true);
              if (phone) void refreshCustomerOrders(phone, true);
            } else {
              setLoginModalOpen(true);
            }
          }}
        />
      ) : null}
    </div>
  );
}
