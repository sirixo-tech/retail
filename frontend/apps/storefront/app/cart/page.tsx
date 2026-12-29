"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { todayDateIST } from "@selfx/types";
import Link from "next/link";
import QRCode from "qrcode";
import { Check, CheckCircle2, ChevronDown, ChevronUp, Clock, Home, Lock, MapPin, Plus, ShoppingBag, Truck, X } from "lucide-react";
import type { PrintableStorefrontOrderLine } from "../../lib/invoice-actions";
import { StorefrontCartView, type LiveDeliverySlotOption } from "../components/checkout/storefront-cart-view";
import { StorefrontAddressSheet } from "../components/checkout/storefront-address-sheet";
import { StorefrontAuthGateModal } from "../components/checkout/storefront-auth-gate-modal";
import { StorefrontPaymentOptions } from "../components/checkout/storefront-payment-options";
import { StorefrontPaymentProcessing } from "../components/checkout/storefront-payment-processing";
import { StorefrontPaymentFailed } from "../components/checkout/storefront-payment-failed";
import { CodCountdownModal } from "../components/checkout/cod-countdown-modal";
import { DeliveryLocationModal } from "../components/delivery-location-modal";
import { OrderCelebrationHero } from "../components/order-celebration-hero";
import {
  authHeaders,
  cancelUnpaidOrderPayment,
  fetchCartQuote,
  fetchCustomerMe,
  fetchPublicCoupons,
  fetchPublicPromotions,
  formatPaise,
  getThemePalette,
  makeIdempotencyKey,
  readActiveStoreSlug,
  readCustomerSession,
  readPendingPayment,
  readStoreCart,
  saveActiveStoreSlug,
  writeCustomerSession,
  writePendingPayment,
  writeStoreCart,
  type CartQuote,
  type DeliveryPromiseInfo,
  type GuestDeliveryDetails,
  type PaymentMethodKey,
  type StorefrontAddress,
  type StorefrontCoupon,
  type StorefrontCustomer,
  type StorefrontPublicPromotion,
  type StorefrontThemeVariant,
} from "../lib/storefront-client";
import {
  DEFAULT_STOREFRONT_CURRENCY,
  formatStorefrontMoney,
  resolveStorefrontCurrency,
  type StorefrontCurrencyMeta,
} from "../lib/storefront-i18n";

interface StoreItemMini {
  id: string;
  name: string;
  selling_price_paise: number | null;
  mrp_paise?: number | null;
  unit_short?: string | null;
  category?: string | null;
  category_id?: string | null;
  sub_category?: string | null;
  sub_category_id?: string | null;
  image?: string | null;
  image_url?: string | null;
  is_available?: boolean;
  in_stock?: boolean;
  track_stock?: boolean;
  on_hand?: number;
  is_popular?: boolean;
}

interface PublicRecommendationRule {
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
}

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

function resolveThemeVariant(raw?: string | null): StorefrontThemeVariant {
  const lower = String(raw || "").toLowerCase();
  if (lower.includes("electropulse") || lower.includes("technova") || lower.includes("electronics")) return "technova";
  if (lower.includes("wonderkids") || lower.includes("littlejoy") || lower.includes("kids")) return "littlejoy";
  if (lower.includes("verdantmart") || lower.includes("freshmart") || lower.includes("organic")) return "freshmart";
  return "default";
}

export default function UnifiedStorefrontCartPage() {
  const [slug, setSlug] = useState<string>("");
  const [storeName, setStoreName] = useState<string>("Online Store");
  const [storeLegalName, setStoreLegalName] = useState<string>("");
  const [storeAddress, setStoreAddress] = useState<string>("");
  const [storeCity, setStoreCity] = useState<string>("");
  const [storePincode, setStorePincode] = useState<string>("");
  const [storePhone, setStorePhone] = useState<string>("");
  const [storeEmail, setStoreEmail] = useState<string>("");
  const [storeGstin, setStoreGstin] = useState<string>("");
  const [logoUrl, setLogoUrl] = useState<string>("");
  const [storeLat, setStoreLat] = useState<number | null>(null);
  const [storeLng, setStoreLng] = useState<number | null>(null);
  const [openNow, setOpenNow] = useState<boolean>(true);
  const [closedMessage, setClosedMessage] = useState<string>("");
  const [nextOpenLabel, setNextOpenLabel] = useState<string | null>(null);
  const [hoursLabel, setHoursLabel] = useState<string | null>(null);
  const [allowScheduledWhenClosed, setAllowScheduledWhenClosed] = useState<boolean>(false);
  const [scheduleOpenTrigger, setScheduleOpenTrigger] = useState<number>(0);
  const [themeVariant, setThemeVariant] = useState<StorefrontThemeVariant>("default");
  const [customPrimary, setCustomPrimary] = useState<string>("");
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [currencyMeta, setCurrencyMeta] = useState<StorefrontCurrencyMeta>(DEFAULT_STOREFRONT_CURRENCY);
  const [currencySymbol, setCurrencySymbol] = useState<string>("₹");
  const [guestCheckoutEnabled, setGuestCheckoutEnabled] = useState<boolean>(true);
  const [phoneSignInEnabled, setPhoneSignInEnabled] = useState<boolean>(true);
  const [storeGiftCardsEnabled, setStoreGiftCardsEnabled] = useState<boolean>(true);
  const [cancellationPolicyText, setCancellationPolicyText] = useState<string | null>(null);
  const [googleMapsApiKey, setGoogleMapsApiKey] = useState<string | null>(null);

  const [items, setItems] = useState<StoreItemMini[]>([]);
  const [recommendationRules, setRecommendationRules] = useState<PublicRecommendationRule[]>([]);
  const [recommendationsExpanded, setRecommendationsExpanded] = useState<boolean>(false);
  const [recommendationsDismissed, setRecommendationsDismissed] = useState<boolean>(false);
  const [categoryIdNameMap, setCategoryIdNameMap] = useState<Record<string, string>>({});
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartReady, setCartReady] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  const [customer, setCustomer] = useState<StorefrontCustomer | null>(null);
  const [addresses, setAddresses] = useState<StorefrontAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [guestDetails, setGuestDetails] = useState<GuestDeliveryDetails | null>(null);

  const [coupons, setCoupons] = useState<StorefrontCoupon[]>([]);
  const [promotions, setPromotions] = useState<StorefrontPublicPromotion[]>([]);
  const [appliedCouponCode, setAppliedCouponCode] = useState<string>("");
  const [appliedGiftCardCode, setAppliedGiftCardCode] = useState<string>("");
  const [appliedGiftCardPin, setAppliedGiftCardPin] = useState<string>("");
  const [quote, setQuote] = useState<CartQuote | null>(null);
  const [quoteSig, setQuoteSig] = useState<string>("");
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteRetryTick, setQuoteRetryTick] = useState<number>(0);

  const [deliveryPromise, setDeliveryPromise] = useState<DeliveryPromiseInfo | null>(null);
  const [hasDeliverySlots, setHasDeliverySlots] = useState<boolean>(false);
  const [slotDate, setSlotDate] = useState<string>(() => todayDateIST());
  const [liveSlots, setLiveSlots] = useState<LiveDeliverySlotOption[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [selectedSlotLabel, setSelectedSlotLabel] = useState<string>("");

  const [specialInstructions, setSpecialInstructions] = useState<string>("");
  const [gstin, setGstin] = useState<string>("");
  const [useLoyaltyPoints, setUseLoyaltyPoints] = useState<boolean>(false);
  const [enabledGateways, setEnabledGateways] = useState<PaymentMethodKey[]>([]);

  const [addressSheetOpen, setAddressSheetOpen] = useState<boolean>(false);
  const [authGateOpen, setAuthGateOpen] = useState<boolean>(false);
  const [authGateMode, setAuthGateMode] = useState<"login" | "guest">("login");
  const [mapModalOpen, setMapModalOpen] = useState<boolean>(false);
  const pendingMapCbRef = useRef<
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

  const [paymentScreenOpen, setPaymentScreenOpen] = useState<boolean>(false);
  const [openingPaymentScreen, setOpeningPaymentScreen] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [codCountdownPending, setCodCountdownPending] = useState<{
    formattedTotal: string;
    addressLabel: string;
    addressPreview: string;
    itemCount: number;
  } | null>(null);
  const [codCancelNotice, setCodCancelNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!codCancelNotice) return;
    const timer = window.setTimeout(() => {
      setCodCancelNotice(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [codCancelNotice]);
  const [processingState, setProcessingState] = useState<{
    orderId: string;
    orderNumber: string;
    provider: PaymentMethodKey;
    trackingToken: string;
    qrDataUrl?: string | null;
  } | null>(null);
  const [cancelling, setCancelling] = useState<boolean>(false);
  const [failedState, setFailedState] = useState<{
    variant: "failed" | "cancelled";
    reason: string;
    orderNumber?: string | null;
  } | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    id: string;
    number: string;
    invoiceNumber?: string | null;
    tokenNumber?: number | string | null;
    deliveryOtp?: string | null;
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
    couponCode?: string | null;
    deliverySlot?: string | null;
    payment: string;
    paymentStatus?: string | null;
    address: string;
    customerName?: string | null;
    customerPhone?: string | null;
    customerEmail?: string | null;
    customerGstin?: string | null;
    createdAt?: string | null;
    lines?: PrintableStorefrontOrderLine[];
    estimatedDeliveryLabel?: string | null;
    estimatedDeliveryNote?: string | null;
    trackingToken?: string;
  } | null>(null);

  useEffect(() => {
    try {
      setDarkMode(window.localStorage.getItem("selfx_storefront_dark_mode") === "1");
    } catch {
      // ignore
    }
  }, []);

  const palette = useMemo(() => {
    const base = getThemePalette(themeVariant, darkMode);
    if (customPrimary && /^#[0-9a-f]{3,8}$/i.test(customPrimary)) {
      return { ...base, primary: customPrimary };
    }
    return base;
  }, [themeVariant, darkMode, customPrimary]);

  const activeAddress = useMemo(() => {
    if (addresses.length === 0) return null;
    return addresses.find((a) => a.id === selectedAddressId) || addresses.find((a) => a.is_default) || addresses[0] || null;
  }, [addresses, selectedAddressId]);

  const bootstrap = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams(window.location.search);
      let targetSlug = params.get("store")?.trim() || readActiveStoreSlug("");
      if (!targetSlug) {
        const listRes = await fetch("/api/v1/public/stores", { cache: "no-store" }).catch(() => null);
        if (listRes?.ok) {
          const listBody = await listRes.json();
          targetSlug = listBody?.data?.[0]?.public_slug || "";
        }
      }
      if (!targetSlug) {
        setLoading(false);
        return;
      }

      saveActiveStoreSlug(targetSlug);
      setSlug(targetSlug);
      setCart(readStoreCart(targetSlug));
      setCartReady(true);

      const [storeRes, itemsRes] = await Promise.all([
        fetch(`/api/v1/public/stores/${encodeURIComponent(targetSlug)}`, { cache: "no-store" }),
        fetch(`/api/v1/public/stores/${encodeURIComponent(targetSlug)}/items`, { cache: "no-store" }),
      ]);

      if (itemsRes.ok) {
        const iBody = await itemsRes.json();
        setItems(Array.isArray(iBody?.data) ? iBody.data : []);
      }

      if (storeRes.ok) {
        const sBody = await storeRes.json();
        const d = sBody?.data || {};
        const os = d.online_store_settings || {};
        const ts = d.tenant_settings || {};
        setStoreName(os?.basics?.storeName || d.name || "Online Store");
        setStoreLegalName(String(ts?.legalName || ts?.tradeName || ""));
        setStoreAddress(String(d.address_line || ts?.registeredAddress || os?.contact?.storeAddress || ""));
        setStoreCity(String(d.city || os?.contact?.city || ""));
        setStorePincode(String(d.pincode || os?.contact?.pincode || os?.contact?.postalCode || ""));
        setStorePhone(String(os?.contact?.supportPhone || ts?.supportPhone || d.phone || ""));
        setStoreEmail(String(os?.contact?.supportEmail || ts?.supportEmail || ""));
        setStoreGstin(String(ts?.gstin || ""));
        setLogoUrl(os?.branding?.logoUrl || "");
        setStoreLat(d.lat ?? null);
        setStoreLng(d.lng ?? null);
        const avail = d.availability || {};
        const resolvedOpenNow =
          typeof d.open_now === "boolean"
            ? d.open_now
            : typeof avail.open_now === "boolean"
              ? avail.open_now
              : true;
        setOpenNow(resolvedOpenNow);
        setClosedMessage(
          (typeof avail.closed_message === "string" && avail.closed_message.trim()) ||
            (typeof d.closed_message === "string" && d.closed_message.trim()) ||
            "",
        );
        setNextOpenLabel(
          (typeof avail.next_open_label === "string" && avail.next_open_label.trim()) ||
            (typeof d.next_open_label === "string" && d.next_open_label.trim()) ||
            null,
        );
        setHoursLabel(
          (typeof avail.hours_label === "string" && avail.hours_label.trim()) ||
            (typeof d.hours_label === "string" && d.hours_label.trim()) ||
            null,
        );
        setAllowScheduledWhenClosed(
          avail.allow_scheduled_orders_when_closed === true ||
            d.allow_scheduled_orders_when_closed === true,
        );
        const resolvedVariant = resolveThemeVariant(os?.basics?.storeTheme || os?.themeConfig?.activeTheme);
        setThemeVariant(resolvedVariant);
        const savedColor = String(os?.basics?.primaryColor || os?.branding?.primaryColor || "").trim();
        if (resolvedVariant !== "default" && /^#[0-9a-f]{3,8}$/i.test(savedColor)) {
          setCustomPrimary(savedColor);
        }
        const resolvedCurrency = resolveStorefrontCurrency(d);
        setCurrencyMeta(resolvedCurrency);
        setCurrencySymbol(resolvedCurrency.symbol || resolvedCurrency.code || "₹");
        setGuestCheckoutEnabled(os?.basics?.guestCheckout !== false);
        setPhoneSignInEnabled(os?.basics?.phoneSignIn !== false);
        setStoreGiftCardsEnabled(d.gift_cards_enabled !== false);
        const canonicalPolicyNotice =
          (typeof os?.returns?.policyNotice === "string" && os.returns.policyNotice.trim()) ||
          (typeof os?.returns?.policy_notice === "string" && os.returns.policy_notice.trim()) ||
          (typeof os?.policies?.refundPolicyText === "string" && os.policies.refundPolicyText.trim()) ||
          (typeof os?.checkout?.cancellationPolicyText === "string" && os.checkout.cancellationPolicyText.trim()) ||
          null;
        setCancellationPolicyText(canonicalPolicyNotice);
        setGoogleMapsApiKey(os?.contact?.googleMapsApiKey || null);
        setHasDeliverySlots(Boolean(d.has_delivery_slots));
        setDeliveryPromise((d.delivery_promise as DeliveryPromiseInfo) || null);
        setRecommendationRules(
          Array.isArray(d.recommendation_rules) ? (d.recommendation_rules as PublicRecommendationRule[]) : [],
        );
        const catMap: Record<string, string> = {};
        if (Array.isArray(d.category_catalog)) {
          d.category_catalog.forEach((c: { id?: string; name?: string }) => {
            if (c?.id && c?.name) catMap[String(c.id)] = c.name;
          });
        }
        if (Array.isArray(d.subcategory_catalog)) {
          d.subcategory_catalog.forEach((s: { id?: string; name?: string }) => {
            if (s?.id && s?.name) catMap[String(s.id)] = s.name;
          });
        }
        setCategoryIdNameMap(catMap);

        const rawActive: string[] = Array.isArray(d.active_payment_gateways)
          ? d.active_payment_gateways.map((g: any) => (typeof g === "string" ? g : g?.provider)).filter(Boolean)
          : [];
        const allowed: PaymentMethodKey[] = ["razorpay", "phonepe", "paytm", "stripe", "cod"];
        const gwStatuses = d.payment_gateways_status || {};
        setEnabledGateways(allowed.filter((g) => gwStatuses[g] === "active" || rawActive.includes(g)));
      }

      const [meData, couponList, promoList] = await Promise.all([
        fetchCustomerMe(targetSlug),
        fetchPublicCoupons(targetSlug),
        fetchPublicPromotions(targetSlug),
      ]);
      setCoupons(couponList);
      setPromotions(promoList);
      if (meData?.customer) {
        setCustomer(meData.customer);
        setAddresses(meData.addresses || []);
        const def = (meData.addresses || []).find((a) => a.is_default) || (meData.addresses || [])[0] || null;
        if (def) setSelectedAddressId(def.id);
        if (meData.customer.gstin) setGstin(meData.customer.gstin);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Persist cart changes
  useEffect(() => {
    if (!slug || !cartReady) return;
    writeStoreCart(slug, cart);
  }, [slug, cart, cartReady]);

  // Live delivery slots
  useEffect(() => {
    if (!slug || !hasDeliverySlots) return;
    let active = true;
    void fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/delivery-slots?date=${encodeURIComponent(slotDate)}&fulfillment=delivery`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!active || !json?.data) return;
        const list = Array.isArray(json.data.slots)
          ? json.data.slots.map((s: any) => ({ ...s, date: slotDate }))
          : [];
        setLiveSlots(list);
        if (json.data.delivery_promise) {
          setDeliveryPromise(json.data.delivery_promise as DeliveryPromiseInfo);
        }
        const firstAvail = list.find((s: LiveDeliverySlotOption) => s.available);
        if (firstAvail) {
          setSelectedSlotId((prev) => (list.some((s: LiveDeliverySlotOption) => s.id === prev && s.available) ? prev : firstAvail.id));
          setSelectedSlotLabel((prev) => prev || firstAvail.label);
        } else {
          setSelectedSlotId(null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [slug, hasDeliverySlots, slotDate]);

  const resolvedDeliveryState = useMemo(() => {
    const guestState = (guestDetails as (GuestDeliveryDetails & { state?: string; state_code?: string }) | null)?.state;
    return (customer ? activeAddress?.state : guestState || "")?.trim() || "";
  }, [customer, activeAddress?.state, guestDetails]);

  const resolvedDeliveryPincode = useMemo(() => {
    return (customer ? activeAddress?.pincode : guestDetails?.pincode || "")?.trim() || "";
  }, [customer, activeAddress?.pincode, guestDetails?.pincode]);

  const resolvedQuoteGstin = useMemo(() => {
    return (gstin.trim() || customer?.gstin || "").trim();
  }, [gstin, customer?.gstin]);

  const resolvedQuoteLat = customer ? activeAddress?.latitude ?? null : guestDetails?.latitude ?? null;
  const resolvedQuoteLng = customer ? activeAddress?.longitude ?? null : guestDetails?.longitude ?? null;
  const resolvedQuoteCoordSig =
    typeof resolvedQuoteLat === "number" &&
    Number.isFinite(resolvedQuoteLat) &&
    typeof resolvedQuoteLng === "number" &&
    Number.isFinite(resolvedQuoteLng)
      ? `${resolvedQuoteLat.toFixed(5)},${resolvedQuoteLng.toFixed(5)}`
      : "";

  const cartSig = useMemo(() => {
    const ls = Object.entries(cart)
      .filter(([, c]) => c > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, c]) => `${id}:${c}`)
      .join("|");
    return `${slug}::${ls}::${appliedCouponCode}::${appliedGiftCardCode}::${appliedGiftCardPin}::${useLoyaltyPoints ? 1 : 0}::${selectedSlotId || ""}::${slotDate}::${resolvedDeliveryState}::${resolvedDeliveryPincode}::${resolvedQuoteGstin}::${resolvedQuoteCoordSig}`;
  }, [
    slug,
    cart,
    appliedCouponCode,
    appliedGiftCardCode,
    appliedGiftCardPin,
    useLoyaltyPoints,
    selectedSlotId,
    slotDate,
    resolvedDeliveryState,
    resolvedDeliveryPincode,
    resolvedQuoteGstin,
    resolvedQuoteCoordSig,
  ]);

  // Live server /cart/quote (CRIT-19: passes buyer state, gstin & pincode so inter-state IGST matches checkout 1:1)
  useEffect(() => {
    if (!slug) return;
    const entries = Object.entries(cart).filter(([, c]) => c > 0);
    if (entries.length === 0) {
      setQuote(null);
      setQuoteSig("");
      setQuoteError(null);
      return;
    }
    let active = true;
    const reqSig = cartSig;
    const t = window.setTimeout(() => {
      setQuoteLoading(true);
      setQuoteError(null);
      const quoteLat = customer ? activeAddress?.latitude ?? null : guestDetails?.latitude ?? null;
      const quoteLng = customer ? activeAddress?.longitude ?? null : guestDetails?.longitude ?? null;
      void fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/cart/quote`, {
        method: "POST",
        credentials: "include",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          lines: entries.map(([id, qty]) => ({ store_item_id: id, qty })),
          coupon_code: appliedCouponCode || null,
          gift_card_code: storeGiftCardsEnabled && appliedGiftCardCode ? appliedGiftCardCode : null,
          gift_card_pin:
            storeGiftCardsEnabled && appliedGiftCardCode && appliedGiftCardPin ? appliedGiftCardPin : null,
          loyalty_points: useLoyaltyPoints && customer ? customer.loyalty_points : 0,
          delivery_slot_date: selectedSlotId ? slotDate : null,
          delivery_slot_label: selectedSlotId ? selectedSlotLabel : null,
          is_scheduled: Boolean(selectedSlotId),
          pincode: resolvedDeliveryPincode || null,
          state: resolvedDeliveryState || null,
          gstin: resolvedQuoteGstin || null,
          latitude: quoteLat,
          longitude: quoteLng,
        }),
      })
        .then(async (res) => {
          if (!res.ok) return null;
          const json = await res.json().catch(() => null);
          return (json?.data ?? null) as CartQuote | null;
        })
        .then((q) => {
          if (!active) return;
          if (q) {
            setQuote(q);
            setQuoteSig(reqSig);
            setQuoteError(null);
          } else {
            setQuote(null);
            setQuoteSig("");
            setQuoteError(
              "Unable to verify live cart prices, stock, and discounts right now. Please retry before checking out.",
            );
          }
        })
        .catch(() => {
          if (!active) return;
          setQuote(null);
          setQuoteSig("");
          setQuoteError(
            "Unable to verify live cart prices, stock, and discounts right now. Please retry before checking out.",
          );
        })
        .finally(() => {
          if (active) setQuoteLoading(false);
        });
    }, 60);
    return () => {
      active = false;
      window.clearTimeout(t);
    };
  }, [
    slug,
    cart,
    cartSig,
    quoteRetryTick,
    appliedCouponCode,
    appliedGiftCardCode,
    appliedGiftCardPin,
    useLoyaltyPoints,
    customer,
    selectedSlotId,
    slotDate,
    selectedSlotLabel,
    resolvedDeliveryState,
    resolvedDeliveryPincode,
    resolvedQuoteGstin,
    activeAddress?.latitude,
    activeAddress?.longitude,
    guestDetails?.latitude,
    guestDetails?.longitude,
  ]);

  const effectiveQuote = useMemo<CartQuote | null>(() => {
    if (quote && quoteSig === cartSig) return quote;
    const entries = Object.entries(cart).filter(([, c]) => c > 0);
    if (entries.length === 0) return null;
    const lines = entries.map(([id, c]) => {
      const it = items.find((x) => x.id === id);
      const unit = it?.selling_price_paise ?? 0;
      const mrp = Math.max(unit, it?.mrp_paise ?? unit);
      return {
        store_item_id: id,
        name: it?.name || "Item",
        image_url: it?.image || it?.image_url || undefined,
        unit: it?.unit_short || undefined,
        qty: c,
        size: null,
        color: null,
        note: null,
        unit_price_paise: unit,
        mrp_paise: mrp,
        line_total_paise: unit * c,
        line_mrp_total_paise: mrp * c,
        available_qty: typeof it?.on_hand === "number" ? it.on_hand : null,
      };
    });
    const subtotal = lines.reduce((s, l) => s + l.line_total_paise, 0);
    const mrpTotal = lines.reduce((s, l) => s + l.line_mrp_total_paise, 0);
    return {
      available_lines: lines,
      unavailable_lines: [],
      item_count: lines.reduce((s, l) => s + l.qty, 0),
      subtotal_paise: subtotal,
      mrp_total_paise: mrpTotal,
      mrp_savings_paise: Math.max(0, mrpTotal - subtotal),
      delivery_fee_paise: quote?.delivery_fee_paise ?? 0,
      standard_delivery_fee_paise: quote?.standard_delivery_fee_paise ?? 0,
      free_delivery_above_paise: quote?.free_delivery_above_paise ?? 0,
      free_delivery_gap_paise: quote?.free_delivery_gap_paise ?? 0,
      packaging_fee_paise: quote?.packaging_fee_paise ?? 0,
      cgst_paise: quote?.cgst_paise ?? 0,
      sgst_paise: quote?.sgst_paise ?? 0,
      igst_paise: quote?.igst_paise ?? 0,
      cess_paise: quote?.cess_paise ?? 0,
      is_interstate: quote?.is_interstate ?? false,
      tax_paise: quote?.tax_paise ?? 0,
      tax_inclusive: quote?.tax_inclusive ?? true,
      coupon_discount_paise: 0,
      applied_coupon: null,
      coupon_error: null,
      gift_cards_enabled: storeGiftCardsEnabled,
      loyalty_discount_paise: 0,
      loyalty_applied_points: 0,
      loyalty_available_points: customer?.loyalty_points ?? 0,
      loyalty_eligible: false,
      discount_paise: 0,
      total_savings_paise: Math.max(0, mrpTotal - subtotal),
      grand_total_paise: subtotal + (quote?.delivery_fee_paise ?? 0) + (quote?.packaging_fee_paise ?? 0),
      min_order_paise: quote?.min_order_paise ?? 0,
      max_order_paise: quote?.max_order_paise ?? 0,
      meets_min_order: true,
      exceeds_max_order: false,
      delivery_promise: deliveryPromise ?? {
        mode: "minutes",
        badge_label: "Doorstep Delivery",
        summary_label: "Fast Delivery",
        estimated_delivery_label: "Fast Delivery",
      },
    };
  }, [quote, quoteSig, cartSig, cart, items, customer?.loyalty_points, deliveryPromise, storeGiftCardsEnabled]);

  const giftCardsEnabled =
    storeGiftCardsEnabled !== false &&
    quote?.gift_cards_enabled !== false &&
    effectiveQuote?.gift_cards_enabled !== false;

  useEffect(() => {
    if (!giftCardsEnabled && (appliedGiftCardCode || appliedGiftCardPin)) {
      setAppliedGiftCardCode("");
      setAppliedGiftCardPin("");
    }
  }, [giftCardsEnabled, appliedGiftCardCode, appliedGiftCardPin]);

  // Prepaid payment return & polling
  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      const params = new URLSearchParams(window.location.search);
      const pending = readPendingPayment();
      const orderId = params.get("payment_order_id") || pending?.orderId || null;
      if (!orderId) return;

      const trackTok =
        pending?.trackingToken ||
        params.get("tracking_token") ||
        params.get("token") ||
        "";

      setProcessingState((prev) =>
        prev && prev.orderId === orderId
          ? prev
          : {
              orderId,
              orderNumber: pending?.orderNumber || params.get("order_number") || "",
              provider: pending?.provider || "razorpay",
              trackingToken: trackTok,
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
        const body = await res.json().catch(() => null);
        if (stopped) return;
        const status = String(body?.data?.status || "").toLowerCase();
        if (["failed", "cancelled", "expired", "declined"].includes(status)) {
          writePendingPayment(null);
          setProcessingState(null);
          const url = new URL(window.location.href);
          url.searchParams.delete("payment_order_id");
          url.searchParams.delete("order_number");
          window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
          setFailedState({
            variant: status === "cancelled" ? "cancelled" : "failed",
            reason: body?.data?.failure_reason || "Payment could not be completed by your bank.",
            orderNumber: body?.data?.number || pending?.orderNumber || null,
          });
          return;
        }
        if (body?.data?.paid || status === "captured") {
          writePendingPayment(null);
          const clearSlug = pending?.storeSlug || slug;
          if (clearSlug) writeStoreCart(clearSlug, {});
          setCart({});
          setProcessingState(null);
          setPaymentScreenOpen(false);
          const url = new URL(window.location.href);
          url.searchParams.delete("payment_order_id");
          url.searchParams.delete("order_number");
          window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
          setConfirmedOrder({
            id: orderId,
            number: body?.data?.number || pending?.orderNumber || "",
            invoiceNumber: body?.data?.invoice_number ?? null,
            tokenNumber: body?.data?.token_number ?? null,
            deliveryOtp:
              body?.data?.delivery_otp_hint ||
              body?.data?.delivery_otp ||
              null,
            totalPaise: body?.data?.total_paise ?? pending?.totalPaise ?? 0,
            giftCardDiscountPaise: body?.data?.gift_card_discount_paise ?? null,
            payableTotalPaise:
              typeof body?.data?.payable_total_paise === "number"
                ? body.data.payable_total_paise
                : typeof body?.data?.gift_card_discount_paise === "number"
                  ? Math.max(0, (body?.data?.total_paise ?? 0) - body.data.gift_card_discount_paise)
                  : null,
            subtotalPaise: body?.data?.subtotal_paise ?? null,
            deliveryFeePaise: body?.data?.delivery_fee_paise ?? null,
            packagingFeePaise: body?.data?.packaging_fee_paise ?? null,
            discountPaise: body?.data?.discount_paise ?? null,
            taxPaise: body?.data?.tax_paise ?? null,
            cgstPaise: body?.data?.cgst_paise ?? null,
            sgstPaise: body?.data?.sgst_paise ?? null,
            igstPaise: body?.data?.igst_paise ?? null,
            payment: body?.data?.method || pending?.provider || "online",
            paymentStatus: body?.data?.payment_status || "captured",
            address: body?.data?.address || activeAddress?.full_address || guestDetails?.address || "Doorstep Delivery",
            customerName: body?.data?.customer_name || activeAddress?.recipient_name || customer?.name || guestDetails?.name || "Customer",
            customerPhone: body?.data?.customer_phone || activeAddress?.recipient_phone || customer?.phone || guestDetails?.phone || null,
            customerEmail: customer?.email || guestDetails?.email || null,
            customerGstin: body?.data?.customer_gstin || body?.data?.gstin || gstin.trim() || customer?.gstin || null,
            createdAt: body?.data?.created_at || new Date().toISOString(),
            lines: Array.isArray(body?.data?.lines) ? body.data.lines : undefined,
            estimatedDeliveryLabel: body?.data?.estimated_delivery_label || deliveryPromise?.estimated_delivery_label || null,
            estimatedDeliveryNote: body?.data?.estimated_delivery_note || null,
            trackingToken: pending?.trackingToken || "",
          });
        }
      } catch {
        // retry on next tick
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      if (!document.hidden) void poll();
    }, 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [slug, activeAddress, guestDetails, deliveryPromise]);

  const recommendationMatch = useMemo(() => {
    const inCartEntries = Object.entries(cart).filter(([, c]) => c > 0);
    const inCart = new Set(inCartEntries.map(([id]) => id));
    const itemMap = new Map(items.map((i) => [i.id, i]));
    let computedSubtotalPaise = 0;
    for (const [id, count] of inCartEntries) {
      const cartItem = itemMap.get(id);
      computedSubtotalPaise += (cartItem?.selling_price_paise ?? 0) * count;
    }
    const cartSubtotalPaise = effectiveQuote?.subtotal_paise ?? computedSubtotalPaise;

    const isEligible = (i: StoreItemMini, enforceHideOos: boolean) => {
      if (inCart.has(i.id)) return false;
      if (i.is_available === false) return false;
      if (enforceHideOos) {
        if (i.in_stock === false) return false;
        if (i.track_stock !== false && i.on_hand !== undefined && Number(i.on_hand) <= 0) {
          return false;
        }
      }
      return true;
    };

    const inCartCategoryIds = new Set<string>();
    const inCartCategoryNames = new Set<string>();
    for (const id of inCart) {
      const cartItem = itemMap.get(id);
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

    const picked: StoreItemMini[] = [];
    const seen = new Set<string>();
    const pushItem = (it: StoreItemMini | undefined, enforceHideOos: boolean): boolean => {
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
      const popular = items.filter((i) => i.is_popular);
      const fallbackPool = popular.length > 0 ? [...popular, ...items] : items;
      for (const it of fallbackPool) {
        pushItem(it, true);
        if (picked.length >= 10) break;
      }
    }

    return {
      items: picked.slice(0, 10).map((i) => ({
        id: i.id,
        name: i.name,
        image_url: i.image || i.image_url || null,
        unit: i.unit_short || null,
        selling_price_paise: i.selling_price_paise ?? 0,
        mrp_paise: i.mrp_paise ?? null,
      })),
      headline: matchedHeadline || "Frequently bought together",
      hasMatchedRule,
    };
  }, [items, cart, effectiveQuote?.subtotal_paise, recommendationRules, categoryIdNameMap]);
  const recommendations = recommendationMatch.items;
  const recommendationHeadline = recommendationMatch.headline;
  const hasMatchedRecommendationRule = recommendationMatch.hasMatchedRule;

  const handleUpdateQty = (itemId: string, nextQty: number) => {
    setCart((prev) => {
      const next = { ...prev };
      if (nextQty <= 0) {
        delete next[itemId];
      } else {
        const target = items.find((i) => i.id === itemId);
        const cap = typeof target?.on_hand === "number" ? Math.floor(target.on_hand) : nextQty;
        if (cap <= 0) return prev;
        next[itemId] = Math.min(nextQty, cap);
      }
      return next;
    });
  };

  const handlePay = async (
    method: PaymentMethodKey,
    options?: { skipCodCountdown?: boolean },
  ) => {
    setCodCancelNotice(null);
    if (!openNow && !(allowScheduledWhenClosed && Boolean(selectedSlotId))) {
      const closedNotice = [
        closedMessage || "Store is currently closed for online orders.",
        nextOpenLabel,
      ]
        .filter(Boolean)
        .join(" · ");
      setPaymentError(closedNotice);
      return;
    }
    if (quoteError || !quote || quoteSig !== cartSig) {
      setPaymentError(
        quoteError ||
          "Unable to verify live cart prices and stock right now. Please retry before placing your order.",
      );
      return;
    }
    if (quote.meets_min_order === false && quote.min_order_paise > 0) {
      setPaymentError(
        `Minimum order amount is ${formatPaise(quote.min_order_paise, currencySymbol)}.`,
      );
      return;
    }
    if (quote.exceeds_max_order === true && quote.max_order_paise > 0) {
      setPaymentError(
        `Order total exceeds the maximum allowed online order of ${formatPaise(quote.max_order_paise, currencySymbol)}.`,
      );
      return;
    }
    const quoteGiftCardDiscountPaise = giftCardsEnabled
      ? (quote.gift_card_discount_paise ?? 0)
      : 0;
    const payablePaise = !giftCardsEnabled
      ? (quote.grand_total_paise ?? 0)
      : typeof quote.payable_total_paise === "number"
        ? quote.payable_total_paise
        : Math.max(0, (quote.grand_total_paise ?? 0) - quoteGiftCardDiscountPaise);
    const isGiftCardZeroPayable =
      giftCardsEnabled &&
      payablePaise === 0 &&
      (quoteGiftCardDiscountPaise > 0 || Boolean(appliedGiftCardCode));
    if (!isGiftCardZeroPayable && !enabledGateways.includes(method)) {
      setPaymentError("This payment method is currently unavailable.");
      return;
    }
    if (method === "cod" && !isGiftCardZeroPayable) {
      if (quote.cod_eligible === false) {
        setPaymentError(
          quote.cod_reason ||
            "Cash on Delivery is not available for this order total. Please pay online.",
        );
        return;
      }
      const codMinPaise = quote.cod_min_order_paise ?? 0;
      const codMaxPaise = quote.cod_max_order_paise ?? 0;
      if (codMinPaise > 0 && quote.subtotal_paise < codMinPaise) {
        setPaymentError(
          `Cash on Delivery requires a minimum order of ${formatPaise(codMinPaise, currencySymbol)}.`,
        );
        return;
      }
      if (codMaxPaise > 0 && quote.grand_total_paise > codMaxPaise) {
        setPaymentError(
          `Cash on Delivery is available only for orders up to ${formatPaise(codMaxPaise, currencySymbol)}. Please pay online.`,
        );
        return;
      }
    }
    const lines = Object.entries(cart)
      .filter(([, c]) => c > 0)
      .map(([id, qty]) => ({ store_item_id: id, qty }));
    if (lines.length === 0) return;

    const isSignedIn = Boolean(customer);
    const chosenName = isSignedIn
      ? activeAddress?.recipient_name || customer?.name || "Customer"
      : guestDetails?.name || "";
    const chosenPhone = (
      isSignedIn
        ? activeAddress?.recipient_phone || customer?.phone || ""
        : guestDetails?.phone || ""
    )
      .replace(/\D/g, "")
      .slice(-10);
    const chosenAddress = isSignedIn ? activeAddress?.full_address || "" : guestDetails?.address || "";

    if (chosenPhone.length < 10 || !chosenAddress.trim()) {
      setPaymentError("Please ensure a valid phone number and delivery address are set.");
      return;
    }

    if (method === "cod" && !isGiftCardZeroPayable && !options?.skipCodCountdown) {
      if (submitting || codCountdownPending) return;
      setPaymentError(null);
      const addressLabel = isSignedIn
        ? activeAddress?.label || "Delivery Address"
        : guestDetails?.name || "Guest Delivery";
      const addressPreview = isSignedIn
        ? activeAddress?.full_address || chosenAddress
        : [guestDetails?.address, guestDetails?.landmark, guestDetails?.city, guestDetails?.pincode]
            .filter(Boolean)
            .join(", ") || chosenAddress;
      setCodCountdownPending({
        formattedTotal: formatPaise(payablePaise, currencySymbol),
        addressLabel,
        addressPreview,
        itemCount: effectiveQuote?.item_count ?? Object.values(cart).reduce((a, b) => a + b, 0),
      });
      return;
    }

    const startedAt = Date.now();
    setSubmitting(true);
    setPaymentError(null);
    // Immediately display animated Payment Processing screen (Image 5) for ALL payment types (COD & Prepaid)
    setPaymentScreenOpen(false);
    setProcessingState({
      orderId: "",
      orderNumber: "",
      provider: method,
      trackingToken: "",
    });
    try {
      const returnUrl = (() => {
        const u = new URL(window.location.href);
        u.searchParams.delete("payment_order_id");
        u.searchParams.delete("order_number");
        return u.toString();
      })();

      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/checkout`, {
        method: "POST",
        credentials: "include",
        headers: authHeaders({
          "Content-Type": "application/json",
          "Idempotency-Key": makeIdempotencyKey("chk"),
        }),
        body: JSON.stringify({
          customer_name: chosenName,
          customer_phone: chosenPhone,
          customer_email: isSignedIn ? customer?.email || null : guestDetails?.email || null,
          gstin: gstin.trim() || undefined,
          customer_gstin: gstin.trim() || undefined,
          fulfillment: "delivery",
          payment_method: method,
          customer_auth_mode: isSignedIn ? "signed_in" : "guest",
          address_id: isSignedIn && activeAddress ? activeAddress.id : undefined,
          address: chosenAddress,
          city: isSignedIn ? activeAddress?.city || undefined : guestDetails?.city || undefined,
          state: resolvedDeliveryState || undefined,
          landmark: isSignedIn ? activeAddress?.landmark || undefined : guestDetails?.landmark || undefined,
          pincode: isSignedIn ? activeAddress?.pincode || undefined : guestDetails?.pincode || undefined,
          latitude: isSignedIn ? activeAddress?.latitude ?? undefined : guestDetails?.latitude ?? undefined,
          longitude: isSignedIn ? activeAddress?.longitude ?? undefined : guestDetails?.longitude ?? undefined,
          delivery_slot: selectedSlotId ? selectedSlotLabel || undefined : undefined,
          delivery_slot_id: selectedSlotId || undefined,
          delivery_slot_date: selectedSlotId ? slotDate : undefined,
          special_instructions: specialInstructions.trim() || undefined,
          coupon_code: appliedCouponCode || undefined,
          gift_card_code: giftCardsEnabled && appliedGiftCardCode ? appliedGiftCardCode : undefined,
          gift_card_pin:
            giftCardsEnabled && appliedGiftCardCode && appliedGiftCardPin ? appliedGiftCardPin : undefined,
          loyalty_points:
            isSignedIn && useLoyaltyPoints && quote?.loyalty_applied_points ? quote.loyalty_applied_points : undefined,
          return_url: returnUrl,
          lines,
        }),
      });
      const body = await res.json().catch(() => ({}));
      const isExternalGateway = method !== "cod";
      if (!res.ok) {
        const errText = body?.error?.message || body?.message || "Order could not be placed. Please try again.";
        setProcessingState(null);
        if (res.status >= 500 || isExternalGateway) {
          setFailedState({ variant: "failed", reason: errText, orderNumber: null });
        } else {
          setPaymentError(errText);
          setPaymentScreenOpen(true);
        }
        return;
      }

      const orderData = body.data;
      const trackingToken = String(orderData.tracking_token || "");
      const paymentUrl = orderData.payment?.redirect_url || orderData.payment?.payment_url;
      const redirectForm = orderData.payment?.redirect_form;
      const canRedirect = typeof paymentUrl === "string" && /^https?:\/\//i.test(paymentUrl);
      const rawQr = typeof orderData.payment?.qr_string === "string" ? orderData.payment.qr_string : "";
      const isTrueUpiQr = rawQr.startsWith("upi://") || rawQr.startsWith("phonepe://");
      const orderTotalPaise = orderData.total_paise ?? quote?.grand_total_paise ?? 0;
      const orderGiftCardDiscountPaise =
        typeof orderData.gift_card_discount_paise === "number"
          ? orderData.gift_card_discount_paise
          : quote?.gift_card_discount_paise ?? 0;
      const orderPayableTotalPaise =
        typeof orderData.payable_total_paise === "number"
          ? orderData.payable_total_paise
          : typeof quote?.payable_total_paise === "number"
            ? quote.payable_total_paise
            : Math.max(0, orderTotalPaise - orderGiftCardDiscountPaise);
      const paidFullyViaGiftCard =
        (orderPayableTotalPaise === 0 && (orderGiftCardDiscountPaise > 0 || Boolean(appliedGiftCardCode))) ||
        String(orderData.payment_method || "").toLowerCase() === "gift_voucher" ||
        (String(orderData.payment_status || "").toLowerCase() === "captured" && !orderData.payment);

      if (isExternalGateway && !paidFullyViaGiftCard) {
        writePendingPayment({
          orderId: orderData.id,
          orderNumber: orderData.number,
          storeSlug: slug,
          provider: method,
          totalPaise: orderPayableTotalPaise,
          trackingToken,
          qrString: isTrueUpiQr ? rawQr : null,
          createdAt: Date.now(),
        });

        if (redirectForm?.action && redirectForm?.fields) {
          setProcessingState({ orderId: orderData.id, orderNumber: orderData.number, provider: method, trackingToken });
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
          setProcessingState({ orderId: orderData.id, orderNumber: orderData.number, provider: method, trackingToken });
          window.location.href = paymentUrl;
          return;
        }

        if (isTrueUpiQr) {
          const qrDataUrl = await QRCode.toDataURL(rawQr, { width: 320, margin: 1 }).catch(() => null);
          setProcessingState({
            orderId: orderData.id,
            orderNumber: orderData.number,
            provider: method,
            trackingToken,
            qrDataUrl,
          });
          return;
        }

        writePendingPayment(null);
        await cancelUnpaidOrderPayment(slug, orderData.id, trackingToken, "Gateway did not return payment session");
        setProcessingState(null);
        setFailedState({
          variant: "failed",
          reason: orderData.payment?.error || `Could not start ${method.toUpperCase()} checkout.`,
          orderNumber: orderData.number,
        });
        return;
      }

      // COD & 100% Gift Card: hold Payment Processing animation briefly for smooth confirmation transition
      const elapsed = Date.now() - startedAt;
      if (elapsed < 950) {
        await new Promise((resolve) => window.setTimeout(resolve, 950 - elapsed));
      }
      writeStoreCart(slug, {});
      setCart({});
      setAppliedGiftCardCode("");
      setAppliedGiftCardPin("");
      setProcessingState(null);
      setPaymentScreenOpen(false);
      const quoteSnapshot = effectiveQuote;
      setConfirmedOrder({
        id: orderData.id,
        number: orderData.number,
        invoiceNumber: orderData.invoice_number ?? null,
        tokenNumber: orderData.token_number ?? null,
        deliveryOtp:
          orderData.delivery_otp_hint ||
          orderData.delivery_otp ||
          null,
        totalPaise: orderTotalPaise,
        giftCardDiscountPaise: orderGiftCardDiscountPaise,
        payableTotalPaise: orderPayableTotalPaise,
        subtotalPaise: orderData.subtotal_paise ?? quoteSnapshot?.subtotal_paise ?? null,
        deliveryFeePaise: orderData.delivery_fee_paise ?? quoteSnapshot?.delivery_fee_paise ?? 0,
        packagingFeePaise: orderData.packaging_fee_paise ?? quoteSnapshot?.packaging_fee_paise ?? 0,
        discountPaise: orderData.discount_paise ?? quoteSnapshot?.discount_paise ?? 0,
        taxPaise: orderData.tax_paise ?? quoteSnapshot?.tax_paise ?? 0,
        cgstPaise: orderData.cgst_paise ?? quoteSnapshot?.cgst_paise ?? 0,
        sgstPaise: orderData.sgst_paise ?? quoteSnapshot?.sgst_paise ?? 0,
        igstPaise: orderData.igst_paise ?? quoteSnapshot?.igst_paise ?? 0,
        cgstPct: quoteSnapshot?.cgst_pct ?? null,
        sgstPct: quoteSnapshot?.sgst_pct ?? null,
        taxInclusive: quoteSnapshot?.tax_inclusive ?? true,
        couponCode: appliedCouponCode || null,
        deliverySlot: selectedSlotId ? selectedSlotLabel || null : null,
        payment: paidFullyViaGiftCard ? "gift_card" : "cod",
        paymentStatus: orderData.payment_status ?? (paidFullyViaGiftCard ? "paid" : "unpaid"),
        address: chosenAddress,
        customerName: chosenName || "Customer",
        customerPhone: chosenPhone || null,
        customerEmail: isSignedIn ? customer?.email || null : guestDetails?.email || null,
        customerGstin: gstin.trim() || null,
        createdAt: orderData.created_at || new Date().toISOString(),
        lines: (quoteSnapshot?.available_lines || []).map((ln) => ({
          store_item_id: ln.store_item_id,
          name: ln.name,
          qty: ln.qty,
          unit_price_paise: ln.unit_price_paise,
          line_total_paise: ln.line_total_paise,
        })),
        estimatedDeliveryLabel: orderData.estimated_delivery_label || deliveryPromise?.estimated_delivery_label || null,
        estimatedDeliveryNote: orderData.estimated_delivery_note || null,
        trackingToken,
      });
    } catch {
      setProcessingState(null);
      setFailedState({
        variant: "failed",
        reason: "Network error while placing your order. Your cart is safely saved.",
        orderNumber: null,
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div
        className="flex min-h-screen items-center justify-center"
        style={{ backgroundColor: palette.canvas, color: palette.muted }}
      >
        <div className="text-sm font-medium">Loading your cart…</div>
      </div>
    );
  }

  if (processingState && !confirmedOrder) {
    return (
      <StorefrontPaymentProcessing
        palette={palette}
        storeName={storeName}
        storeLogoUrl={logoUrl || null}
        providerLabel={processingState.provider.toUpperCase()}
        qrDataUrl={processingState.qrDataUrl || null}
        cancelling={cancelling}
        onCancelPayment={async () => {
          setCancelling(true);
          try {
            if (processingState.orderId && processingState.provider !== "cod") {
              await cancelUnpaidOrderPayment(slug, processingState.orderId, processingState.trackingToken);
            }
          } finally {
            writePendingPayment(null);
            setCancelling(false);
            setProcessingState(null);
            setFailedState({
              variant: "cancelled",
              reason: "Payment cancelled before confirmation.",
              orderNumber: processingState.orderNumber || null,
            });
          }
        }}
      />
    );
  }

  if (failedState && !confirmedOrder) {
    return (
      <StorefrontPaymentFailed
        palette={palette}
        variant={failedState.variant}
        reason={failedState.reason}
        orderNumber={failedState.orderNumber}
        onGoToCart={() => {
          setFailedState(null);
          setPaymentScreenOpen(false);
        }}
      />
    );
  }

  if (confirmedOrder) {
    const storeHref = slug ? `/store/${encodeURIComponent(slug)}` : "/";
    const trackHref = confirmedOrder.trackingToken
      ? `/track?number=${encodeURIComponent(confirmedOrder.number)}&token=${encodeURIComponent(confirmedOrder.trackingToken)}`
      : `/track?number=${encodeURIComponent(confirmedOrder.number)}`;
    const navigateToStore = () => {
      if (typeof window !== "undefined") {
        window.location.href = storeHref;
      }
    };

    return (
      <div className="min-h-screen px-4 py-8 sm:py-10" style={{ backgroundColor: palette.canvas, color: palette.text }}>
        <div className="mx-auto max-w-lg space-y-4">
          <OrderCelebrationHero
            brandPrimaryColor={palette.primary}
            darkMode={darkMode}
            storeName={storeName}
            storeAddress={storeAddress}
            orderNumber={confirmedOrder.number}
            deliveryOtp={confirmedOrder.deliveryOtp || null}
            estimatedDeliveryLabel={confirmedOrder.estimatedDeliveryLabel}
            trackHref={trackHref}
            onContinueShopping={navigateToStore}
            onBackToStore={navigateToStore}
          />

          <div
            className="rounded-3xl border p-5 space-y-3 text-sm shadow-2xs"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <div className="flex items-center justify-between">
              <span style={{ color: palette.muted }}>Order Total</span>
              <span className="font-bold tabular-nums">{formatStorefrontMoney(confirmedOrder.totalPaise, currencyMeta)}</span>
            </div>
            {(confirmedOrder.giftCardDiscountPaise ?? 0) > 0 && (
              <>
                <div className="flex items-center justify-between" style={{ color: palette.success }}>
                  <span>Paid via Gift Card</span>
                  <span className="font-bold tabular-nums">
                    -{formatStorefrontMoney(confirmedOrder.giftCardDiscountPaise ?? 0, currencyMeta)}
                  </span>
                </div>
                {typeof confirmedOrder.payableTotalPaise === "number" && confirmedOrder.payableTotalPaise > 0 && (
                  <div className="flex items-center justify-between">
                    <span style={{ color: palette.muted }}>
                      {confirmedOrder.payment === "cod" ? "Balance Payable on Delivery" : "Paid Online"}
                    </span>
                    <span className="font-bold tabular-nums">
                      {formatStorefrontMoney(confirmedOrder.payableTotalPaise, currencyMeta)}
                    </span>
                  </div>
                )}
              </>
            )}
            <div className="flex items-center justify-between">
              <span style={{ color: palette.muted }}>Payment Mode</span>
              <span className="font-semibold">
                {confirmedOrder.payment === "gift_card" || confirmedOrder.payment === "gift_voucher"
                  ? "Paid via Gift Card"
                  : confirmedOrder.payment === "cod"
                    ? "Cash on Delivery"
                    : confirmedOrder.payment.replace(/_/g, " ").toUpperCase()}
              </span>
            </div>
            {confirmedOrder.estimatedDeliveryLabel && (
              <div className="flex items-start gap-2 border-t pt-3" style={{ borderColor: palette.border }}>
                <Truck className="mt-0.5 size-4 shrink-0" style={{ color: palette.success }} />
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                    Delivery Estimate
                  </div>
                  <div className="font-semibold" style={{ color: palette.success }}>
                    {confirmedOrder.estimatedDeliveryLabel}
                  </div>
                </div>
              </div>
            )}
            <div className="flex items-start gap-2 border-t pt-3" style={{ borderColor: palette.border }}>
              <MapPin className="mt-0.5 size-4 shrink-0" style={{ color: palette.primary }} />
              <div className="text-xs leading-relaxed" style={{ color: palette.text }}>
                {confirmedOrder.address}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {paymentScreenOpen ? (
        <StorefrontPaymentOptions
          palette={palette}
          storeName={storeName}
          itemCount={effectiveQuote?.item_count ?? Object.values(cart).reduce((a, b) => a + b, 0)}
          totalPaise={
            !giftCardsEnabled
              ? (effectiveQuote?.grand_total_paise ?? 0)
              : typeof effectiveQuote?.payable_total_paise === "number"
                ? effectiveQuote.payable_total_paise
                : Math.max(
                    0,
                    (effectiveQuote?.grand_total_paise ?? 0) -
                      (effectiveQuote?.gift_card_discount_paise ?? 0),
                  )
          }
          giftCardCode={
            giftCardsEnabled
              ? (effectiveQuote?.applied_gift_card?.code ?? (appliedGiftCardCode || null))
              : null
          }
          giftCardDiscountPaise={
            giftCardsEnabled ? (effectiveQuote?.gift_card_discount_paise ?? 0) : 0
          }
          currencySymbol={currencySymbol}
          deliveryEtaLabel={
            deliveryPromise?.estimated_delivery_label ||
            deliveryPromise?.summary_label ||
            deliveryPromise?.badge_label ||
            "Doorstep delivery"
          }
          addressLabel={customer ? activeAddress?.label || "Delivery Address" : guestDetails?.name || "Guest Delivery"}
          addressFull={
            customer
              ? activeAddress?.full_address || ""
              : [guestDetails?.address, guestDetails?.landmark, guestDetails?.city, guestDetails?.pincode]
                  .filter(Boolean)
                  .join(", ")
          }
          enabledGateways={enabledGateways}
          submitting={submitting}
          errorMessage={paymentError}
          onBack={() => {
            setCodCountdownPending(null);
            setPaymentScreenOpen(false);
            setPaymentError(null);
          }}
          onCancelPayment={() => {
            setCodCountdownPending(null);
            setPaymentScreenOpen(false);
            setPaymentError(null);
            setFailedState({
              variant: "cancelled",
              reason: "You cancelled payment before completing your order.",
              orderNumber: null,
            });
          }}
          onPay={(method) => void handlePay(method)}
        />
      ) : (
        <StorefrontCartView
          open={true}
          mode="full_page"
          palette={palette}
          storeName={storeName}
          storeSlug={slug}
          currencySymbol={currencySymbol}
          cart={cart}
          quote={effectiveQuote}
          quoteLoading={quoteLoading}
          quoteError={quoteError}
          onRetryQuote={() => setQuoteRetryTick((n) => n + 1)}
          deliveryPromise={deliveryPromise}
          coupons={coupons}
          promotions={promotions}
          appliedCouponCode={appliedCouponCode}
          onApplyCoupon={(code) => setAppliedCouponCode(code.trim().toUpperCase())}
          onRemoveCoupon={() => setAppliedCouponCode("")}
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
          recommendations={recommendations}
          recommendationHeadline={recommendationHeadline}
          showRuleRecommendations={hasMatchedRecommendationRule}
          hasDeliverySlots={hasDeliverySlots}
          slotDate={slotDate}
          onSlotDateChange={setSlotDate}
          liveSlots={liveSlots}
          selectedSlotId={selectedSlotId}
          onSelectSlot={(slot) => {
            setSelectedSlotId(slot?.id || null);
            setSelectedSlotLabel(slot?.label || "");
          }}
          scheduleOpenTrigger={scheduleOpenTrigger}
          specialInstructions={specialInstructions}
          onSpecialInstructionsChange={setSpecialInstructions}
          gstin={gstin}
          onGstinChange={setGstin}
          useLoyaltyPoints={useLoyaltyPoints}
          onToggleLoyaltyPoints={setUseLoyaltyPoints}
          customer={customer}
          selectedAddress={activeAddress}
          guestDetails={guestDetails}
          guestCheckoutEnabled={guestCheckoutEnabled}
          cancellationPolicyText={cancellationPolicyText}
          onUpdateQty={handleUpdateQty}
          onRemoveUnavailableAll={(ids) => {
            setCart((prev) => {
              const next = { ...prev };
              ids.forEach((id) => delete next[id]);
              return next;
            });
          }}
          onOpenAddressSheet={() => {
            if (customer) setAddressSheetOpen(true);
            else {
              setAuthGateMode("guest");
              setAuthGateOpen(true);
            }
          }}
          onOpenAuthGate={(m) => {
            setAuthGateMode(m || "login");
            setAuthGateOpen(true);
          }}
          storeOpenNow={openNow}
          storeNextOpenLabel={nextOpenLabel}
          storeHoursLabel={hoursLabel}
          storeClosedMessage={closedMessage || null}
          allowScheduledWhenClosed={allowScheduledWhenClosed}
          onProceedToPay={() => {
            if (!openNow) {
              if (!allowScheduledWhenClosed) {
                return;
              }
              if (!selectedSlotId) {
                if (hasDeliverySlots) {
                  setScheduleOpenTrigger((t) => t + 1);
                }
                return;
              }
            }
            if (!customer && !guestDetails) {
              setAuthGateMode(!phoneSignInEnabled && guestCheckoutEnabled ? "guest" : "login");
              setAuthGateOpen(true);
              return;
            }
            if (customer && !activeAddress) {
              setAddressSheetOpen(true);
              return;
            }
            if (openingPaymentScreen) return;
            setOpeningPaymentScreen(true);
            window.setTimeout(() => {
              setOpeningPaymentScreen(false);
              setPaymentScreenOpen(true);
            }, 450);
          }}
          proceedingToPay={openingPaymentScreen}
          onClose={() => {
            if (typeof window !== "undefined") {
              window.location.href = slug ? `/store/${encodeURIComponent(slug)}` : "/";
            }
          }}
        />
      )}

      {/* Matched Cross-Sell Quick-Add Dock displaying winning rule headline */}
      {!paymentScreenOpen &&
        !openingPaymentScreen &&
        !recommendationsDismissed &&
        hasMatchedRecommendationRule &&
        recommendations.length > 0 &&
        Object.values(cart).some((c) => c > 0) && (
          <aside
            aria-label={recommendationHeadline}
            className="fixed bottom-28 right-4 z-[104] w-[min(340px,calc(100vw-2rem))]"
          >
            <div
              className="overflow-hidden rounded-2xl border shadow-lg"
              style={{
                backgroundColor: palette.surface,
                borderColor: palette.border,
                color: palette.text,
              }}
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setRecommendationsExpanded((prev) => !prev)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                >
                  <span
                    className="grid size-7 shrink-0 place-items-center rounded-lg"
                    style={{
                      backgroundColor: palette.primarySoft,
                      color: palette.primary,
                    }}
                  >
                    <ShoppingBag className="size-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-bold leading-tight">
                      {recommendationHeadline}
                    </div>
                    <div className="text-[10.5px]" style={{ color: palette.muted }}>
                      {recommendations.length} quick add-on{recommendations.length === 1 ? "" : "s"}
                    </div>
                  </div>
                  {recommendationsExpanded ? (
                    <ChevronDown className="size-4 shrink-0" style={{ color: palette.muted }} />
                  ) : (
                    <ChevronUp className="size-4 shrink-0" style={{ color: palette.muted }} />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setRecommendationsDismissed(true)}
                  aria-label="Dismiss suggestions"
                  className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg transition hover:opacity-80"
                  style={{ color: palette.muted }}
                >
                  <X className="size-3.5" />
                </button>
              </div>

              {recommendationsExpanded ? (
                <div
                  className="max-h-60 space-y-2 overflow-y-auto border-t p-2.5"
                  style={{ borderColor: palette.border }}
                >
                  {recommendations.slice(0, 6).map((rec) => (
                    <div
                      key={rec.id}
                      className="flex items-center justify-between gap-2.5 rounded-xl border p-2"
                      style={{
                        borderColor: palette.border,
                        backgroundColor: palette.canvas,
                      }}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {rec.image_url ? (
                          <img
                            src={rec.image_url}
                            alt={rec.name}
                            className="size-10 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <span
                            className="grid size-10 shrink-0 place-items-center rounded-lg"
                            style={{
                              backgroundColor: palette.surface,
                              color: palette.muted,
                            }}
                          >
                            <ShoppingBag className="size-4 opacity-50" />
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-[12px] font-semibold">{rec.name}</div>
                          <div className="text-[11.5px] font-bold tabular-nums" style={{ color: palette.primary }}>
                            {formatStorefrontMoney(rec.selling_price_paise, currencyMeta)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleUpdateQty(rec.id, (cart[rec.id] || 0) + 1)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition hover:opacity-90"
                        style={{
                          backgroundColor: palette.primary,
                          color: palette.primaryInk,
                        }}
                      >
                        <Plus className="size-3" />
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </aside>
        )}

      {codCancelNotice ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-4 z-[120] flex justify-center px-4"
        >
          <div
            className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl border border-l-4 px-4 py-3 shadow-xl sf-sheet-in"
            style={{
              backgroundColor: palette.surface,
              borderTopColor: palette.border,
              borderRightColor: palette.border,
              borderBottomColor: palette.border,
              borderLeftColor: palette.primary,
              color: palette.text,
            }}
          >
            <span
              className="flex size-8 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
            >
              <Clock className="size-4" />
            </span>
            <p className="min-w-0 flex-1 text-[13px] font-semibold leading-snug">
              {codCancelNotice}
            </p>
            <button
              type="button"
              onClick={() => setCodCancelNotice(null)}
              aria-label="Dismiss notice"
              className="flex size-7 shrink-0 items-center justify-center rounded-lg transition hover:opacity-75 cursor-pointer"
              style={{ color: palette.muted }}
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
      ) : null}

      <CodCountdownModal
        open={Boolean(codCountdownPending)}
        palette={palette}
        storeName={storeName}
        formattedTotal={codCountdownPending?.formattedTotal ?? formatPaise(0, currencySymbol)}
        addressLabel={codCountdownPending?.addressLabel}
        addressPreview={codCountdownPending?.addressPreview ?? ""}
        itemCount={codCountdownPending?.itemCount}
        onCancel={() => {
          setCodCountdownPending(null);
          setCodCancelNotice("COD order cancelled before placing");
        }}
        onComplete={() => {
          setCodCountdownPending(null);
          void handlePay("cod", { skipCodCountdown: true });
        }}
      />

      {openingPaymentScreen && (
        <div
          className="fixed inset-0 z-[120] flex flex-col items-center justify-center px-6 sf-sheet-in"
          style={{ backgroundColor: palette.surface, color: palette.text }}
          role="status"
          aria-live="polite"
        >
          <div className="relative mb-5 flex size-20 items-center justify-center">
            <span
              className="absolute inset-0 animate-spin rounded-full border-[3px] border-transparent"
              style={{
                borderTopColor: palette.primary,
                borderRightColor: palette.accent,
                animationDuration: "0.85s",
              }}
            />
            <div
              className="flex size-14 items-center justify-center rounded-full"
              style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
            >
              <Lock className="size-6" />
            </div>
          </div>
          <p className="text-[16px] font-bold" style={{ color: palette.text }}>
            Opening Secure Payment…
          </p>
          <p className="mt-1 text-[12.5px]" style={{ color: palette.muted }}>
            Verifying your cart &amp; store payment options
          </p>
        </div>
      )}

      <StorefrontAddressSheet
        open={addressSheetOpen}
        storeSlug={slug}
        palette={palette}
        addresses={addresses}
        selectedAddressId={activeAddress?.id || null}
        customerDefaultName={customer?.name || ""}
        customerDefaultPhone={customer?.phone || ""}
        onClose={() => setAddressSheetOpen(false)}
        onSelect={(addr) => {
          setSelectedAddressId(addr.id);
          setAddressSheetOpen(false);
        }}
        onAddressesChange={(nextAddrs) => {
          setAddresses(nextAddrs);
          const cur = readCustomerSession();
          if (cur) writeCustomerSession({ ...cur, addresses: nextAddrs });
          if (nextAddrs.length > 0 && !nextAddrs.some((a) => a.id === selectedAddressId)) {
            setSelectedAddressId((nextAddrs.find((a) => a.is_default) || nextAddrs[0])?.id || null);
          }
        }}
        onPickOnMap={(cb) => {
          pendingMapCbRef.current = cb;
          setMapModalOpen(true);
        }}
      />

      <StorefrontAuthGateModal
        open={authGateOpen}
        storeSlug={slug}
        storeName={storeName}
        palette={palette}
        phoneSignInEnabled={phoneSignInEnabled}
        guestCheckoutEnabled={guestCheckoutEnabled}
        initialMode={authGateMode}
        initialGuest={guestDetails || undefined}
        onClose={() => setAuthGateOpen(false)}
        onAuthenticated={({ customer: authCust, addresses: authAddrs }) => {
          setCustomer(authCust);
          setAddresses(authAddrs);
          if (authCust.gstin) setGstin(authCust.gstin);
          const def = authAddrs.find((a) => a.is_default) || authAddrs[0] || null;
          if (def) setSelectedAddressId(def.id);
          else setAddressSheetOpen(true);
          setAuthGateOpen(false);
        }}
        onGuestReady={(guest) => {
          setGuestDetails(guest);
          setAuthGateOpen(false);
        }}
        onPickGuestMap={(cb) => {
          pendingMapCbRef.current = cb;
          setMapModalOpen(true);
        }}
      />

      <DeliveryLocationModal
        open={mapModalOpen}
        onClose={() => {
          pendingMapCbRef.current = null;
          setMapModalOpen(false);
        }}
        brandPrimaryColor={palette.primary}
        googleMapsApiKey={googleMapsApiKey}
        initialAddress=""
        initialLandmark=""
        initialPincode=""
        initialLat={storeLat}
        initialLng={storeLng}
        storeLat={storeLat}
        storeLng={storeLng}
        initialLabel="Home"
        savedAddresses={[]}
        selectedAddressId={null}
        onSelectSavedAddress={() => {}}
        onConfirmLocation={(res) => {
          if (pendingMapCbRef.current) {
            const cb = pendingMapCbRef.current;
            pendingMapCbRef.current = null;
            cb({
              address: res.address,
              landmark: res.landmark,
              pincode: res.pincode,
              latitude: res.latitude,
              longitude: res.longitude,
            });
          }
        }}
      />
    </>
  );
}
