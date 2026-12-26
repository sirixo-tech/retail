"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  BadgePercent,
  BellOff,
  Bike,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  FileText,
  Gift,
  History,
  Home,
  Info,
  Loader2,
  MapPin,
  Minus,
  Moon,
  Navigation,
  Plus,
  Receipt,
  ReceiptText,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { StorefrontSchedulePanel } from "./storefront-schedule-modal";
import {
  formatPaise,
  lookupStorefrontGiftCard,
  type CartQuote,
  type DeliveryPromiseInfo,
  type GuestDeliveryDetails,
  type StorefrontAddress,
  type StorefrontCoupon,
  type StorefrontCustomer,
  type StorefrontPublicPromotion,
  type ThemePalette,
} from "../../lib/storefront-client";

export interface CartRecommendationItem {
  id: string;
  name: string;
  image_url?: string | null;
  unit?: string | null;
  selling_price_paise: number;
  mrp_paise?: number | null;
}

export interface CartFulfillmentPreview {
  location_id?: string | null;
  location_name?: string | null;
  name?: string | null;
  location_role?: string | null;
  distance_km?: number | null;
  estimated_promise?: string | null;
  all_closed_now?: boolean;
  is_open_now?: boolean;
  matched_via?: string | null;
}

export interface StorefrontCartQuote extends CartQuote {
  fulfillment_preview?: CartFulfillmentPreview | null;
  can_checkout?: boolean;
  stock_warnings?: string[] | null;
  unavailable_reason?: string | null;
  failure_code?: string | null;
}

export interface LiveDeliverySlotOption {
  id: string;
  label: string;
  start_time: string;
  end_time: string;
  date: string;
  remaining_capacity: number;
  available: boolean;
  is_full?: boolean;
  is_cutoff_passed?: boolean;
}

interface StorefrontCartViewProps {
  open: boolean;
  mode: "drawer" | "full_page";
  palette: ThemePalette;
  storeName: string;
  storeSlug?: string;
  currencySymbol?: string;
  cart: Record<string, number>;
  quote: StorefrontCartQuote | null;
  quoteLoading: boolean;
  quoteError?: string | null;
  onRetryQuote?: () => void;
  deliveryPromise?: DeliveryPromiseInfo | null;
  coupons: StorefrontCoupon[];
  promotions?: StorefrontPublicPromotion[];
  appliedCouponCode: string;
  onApplyCoupon: (code: string) => void;
  onRemoveCoupon: () => void;
  giftCardsEnabled?: boolean;
  appliedGiftCardCode?: string;
  appliedGiftCardPin?: string;
  onApplyGiftCard?: (code: string, pin?: string) => void;
  onRemoveGiftCard?: () => void;
  recommendations: CartRecommendationItem[];
  recommendationHeadline?: string;
  showRuleRecommendations?: boolean;
  onAddRecommendation?: (itemId: string) => void;
  hasDeliverySlots: boolean;
  slotDate: string;
  onSlotDateChange: (d: string) => void;
  liveSlots: LiveDeliverySlotOption[];
  selectedSlotId: string | null;
  onSelectSlot: (slot: LiveDeliverySlotOption | null) => void;
  scheduleOpenTrigger?: number;
  specialInstructions: string;
  onSpecialInstructionsChange: (v: string) => void;
  gstin: string;
  onGstinChange: (v: string) => void;
  useLoyaltyPoints: boolean;
  onToggleLoyaltyPoints: (next: boolean) => void;
  customer: StorefrontCustomer | null;
  selectedAddress: StorefrontAddress | null;
  guestDetails: GuestDeliveryDetails | null;
  guestCheckoutEnabled: boolean;
  cancellationPolicyText?: string | null;
  onUpdateQty: (itemId: string, nextQty: number) => void;
  onRemoveUnavailableAll: (ids: string[]) => void;
  onOpenAddressSheet: () => void;
  onOpenAuthGate: (mode?: "login" | "guest") => void;
  onProceedToPay: () => void;
  proceedingToPay?: boolean;
  onClose: () => void;
  onOpenSearch?: () => void;
  storeOpenNow?: boolean;
  storeNextOpenLabel?: string | null;
  storeHoursLabel?: string | null;
  storeClosedMessage?: string | null;
  allowScheduledWhenClosed?: boolean;
}

const DELIVERY_INSTRUCTION_PRESETS = [
  { id: "security", label: "Leave with security", icon: "security" as const },
  { id: "door", label: "Leave at the door", icon: "door" as const },
  { id: "no_bell", label: "Do not ring bell", icon: "no_bell" as const },
  { id: "pets", label: "Beware of pets", icon: "pets" as const },
];

/**
 * Unified Theme-Agnostic Cart View supporting BOTH:
 * - `mode="drawer"` (default slide-over right panel)
 * - `mode="full_page"` (Reference Images 3 & 4 full-page Instamart-inspired layout)
 *
 * Strictly uses server-computed `/cart/quote` totals, shows Coupons ONLY when store has active coupons
 * (zero Invite Codes), shows Delivery Slots ONLY when configured in `/time-slots`,
 * and supports in-cart address selection + direct "Proceed to Pay" into Payment Options (Image 5).
 */
export function StorefrontCartView({
  open,
  mode,
  palette,
  storeName,
  storeSlug = "",
  currencySymbol = "₹",
  cart,
  quote,
  quoteLoading,
  quoteError = null,
  onRetryQuote,
  deliveryPromise,
  coupons,
  promotions = [],
  appliedCouponCode,
  onApplyCoupon,
  onRemoveCoupon,
  giftCardsEnabled = true,
  appliedGiftCardCode = "",
  appliedGiftCardPin = "",
  onApplyGiftCard,
  onRemoveGiftCard,
  recommendations,
  recommendationHeadline,
  showRuleRecommendations = false,
  onAddRecommendation,
  hasDeliverySlots,
  slotDate,
  onSlotDateChange,
  liveSlots,
  selectedSlotId,
  onSelectSlot,
  scheduleOpenTrigger = 0,
  specialInstructions,
  onSpecialInstructionsChange,
  gstin,
  onGstinChange,
  useLoyaltyPoints,
  onToggleLoyaltyPoints,
  customer,
  selectedAddress,
  guestDetails,
  guestCheckoutEnabled,
  cancellationPolicyText,
  onUpdateQty,
  onRemoveUnavailableAll,
  onOpenAddressSheet,
  onOpenAuthGate,
  onProceedToPay,
  proceedingToPay = false,
  onClose,
  onOpenSearch,
  storeOpenNow = true,
  storeNextOpenLabel = null,
  storeHoursLabel = null,
  storeClosedMessage = null,
  allowScheduledWhenClosed = false,
}: StorefrontCartViewProps) {
  const [couponsModalOpen, setCouponsModalOpen] = useState(false);
  const [manualCouponInput, setManualCouponInput] = useState("");
  const [giftCardExpanded, setGiftCardExpanded] = useState(Boolean(appliedGiftCardCode));
  const [giftCardCodeInput, setGiftCardCodeInput] = useState(appliedGiftCardCode);
  const [giftCardPinInput, setGiftCardPinInput] = useState(appliedGiftCardPin);
  const [giftCardChecking, setGiftCardChecking] = useState(false);
  const [giftCardLookupError, setGiftCardLookupError] = useState<string | null>(null);
  const [giftCardRequiresPin, setGiftCardRequiresPin] = useState(false);
  const [giftCardLookupInfo, setGiftCardLookupInfo] = useState<{
    code: string;
    balance_paise: number;
    expires_at: string | null;
  } | null>(null);
  const [gstExpanded, setGstExpanded] = useState(Boolean(gstin));
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [activeBillTip, setActiveBillTip] = useState<string | null>(null);
  const [poppedLineId, setPoppedLineId] = useState<string | null>(null);
  const billRef = useRef<HTMLDivElement | null>(null);
  const lastScheduleTriggerRef = useRef<number>(0);

  const selectedPresets = useMemo(() => {
    const parts = specialInstructions
      .split("·")
      .map((s) => s.trim())
      .filter(Boolean);
    return new Set(
      DELIVERY_INSTRUCTION_PRESETS.filter((p) =>
        parts.some((pt) => pt.toLowerCase() === p.label.toLowerCase()),
      ).map((p) => p.label),
    );
  }, [specialInstructions]);

  const customNoteText = useMemo(() => {
    const presetLabels = new Set(DELIVERY_INSTRUCTION_PRESETS.map((p) => p.label.toLowerCase()));
    return specialInstructions
      .split("·")
      .map((s) => s.trim())
      .filter((s) => s && !presetLabels.has(s.toLowerCase()))
      .join(" · ");
  }, [specialInstructions]);

  const toggleInstructionPreset = (label: string) => {
    const next = new Set(selectedPresets);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    const combined = [...Array.from(next), customNoteText.trim()].filter(Boolean).join(" · ");
    onSpecialInstructionsChange(combined);
  };

  const handleCustomNoteChange = (val: string) => {
    const combined = [...Array.from(selectedPresets), val.trim()].filter(Boolean).join(" · ");
    onSpecialInstructionsChange(combined);
  };

  const triggerLineQty = (itemId: string, nextQty: number) => {
    setPoppedLineId(itemId);
    onUpdateQty(itemId, nextQty);
    window.setTimeout(() => {
      setPoppedLineId((cur) => (cur === itemId ? null : cur));
    }, 360);
  };

  useEffect(() => {
    if (gstin) setGstExpanded(true);
  }, [gstin]);

  useEffect(() => {
    if (!open) setScheduleModalOpen(false);
  }, [open]);

  useEffect(() => {
    if (
      open &&
      hasDeliverySlots &&
      (storeOpenNow || allowScheduledWhenClosed) &&
      scheduleOpenTrigger > lastScheduleTriggerRef.current
    ) {
      lastScheduleTriggerRef.current = scheduleOpenTrigger;
      setScheduleModalOpen(true);
    }
  }, [open, hasDeliverySlots, storeOpenNow, allowScheduledWhenClosed, scheduleOpenTrigger]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (couponsModalOpen) {
        setCouponsModalOpen(false);
      } else if (scheduleModalOpen) {
        setScheduleModalOpen(false);
      } else {
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, couponsModalOpen, scheduleModalOpen, onClose]);

  const totalCartEntries = useMemo(
    () => Object.values(cart).reduce((acc, q) => acc + (q > 0 ? q : 0), 0),
    [cart],
  );

  const selectedSlotObj = useMemo(
    () => (selectedSlotId ? liveSlots.find((s) => s.id === selectedSlotId) ?? null : null),
    [selectedSlotId, liveSlots],
  );

  const selectedSlotDisplay = useMemo(() => {
    if (!selectedSlotId) return null;
    if (selectedSlotObj) {
      const toPart = (raw: string) => {
        const [hh, mm] = (raw || "00:00").split(":").map((x) => parseInt(x, 10) || 0);
        const period = hh >= 12 ? "PM" : "AM";
        const h12 = hh % 12 === 0 ? 12 : hh % 12;
        return mm === 0 ? `${h12} ${period}` : `${h12}:${String(mm).padStart(2, "0")} ${period}`;
      };
      return `${toPart(selectedSlotObj.start_time)} – ${toPart(selectedSlotObj.end_time)}`;
    }
    return "Scheduled slot";
  }, [selectedSlotId, selectedSlotObj]);

  const visibleRecommendations = useMemo(
    () => recommendations.filter((item) => !(cart[item.id] > 0)).slice(0, 8),
    [recommendations, cart],
  );

  useEffect(() => {
    if (!giftCardsEnabled) {
      setGiftCardExpanded(false);
      setGiftCardCodeInput("");
      setGiftCardPinInput("");
      setGiftCardLookupInfo(null);
      setGiftCardLookupError(null);
      setGiftCardRequiresPin(false);
      if (appliedGiftCardCode && onRemoveGiftCard) {
        onRemoveGiftCard();
      }
      return;
    }
    if (!appliedGiftCardCode) {
      setGiftCardLookupInfo(null);
      setGiftCardLookupError(null);
      setGiftCardRequiresPin(false);
    } else {
      setGiftCardCodeInput(appliedGiftCardCode);
      setGiftCardExpanded(true);
    }
  }, [giftCardsEnabled, appliedGiftCardCode, onRemoveGiftCard]);

  const handleLookupAndApplyGiftCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!giftCardsEnabled) return;
    const cleanCode = giftCardCodeInput.trim().toUpperCase();
    const cleanPin = giftCardPinInput.trim();
    if (!cleanCode) {
      setGiftCardLookupError("Enter your gift card code.");
      return;
    }
    if (!storeSlug.trim() || !onApplyGiftCard) return;
    setGiftCardChecking(true);
    setGiftCardLookupError(null);
    try {
      const res = await lookupStorefrontGiftCard(storeSlug, cleanCode, cleanPin || undefined);
      if (!res.valid) {
        setGiftCardLookupInfo(null);
        setGiftCardRequiresPin(Boolean(res.requires_pin));
        setGiftCardLookupError(res.error);
        return;
      }
      setGiftCardRequiresPin(false);
      setGiftCardLookupInfo({
        code: res.code,
        balance_paise: res.balance_paise,
        expires_at: res.expires_at,
      });
      onApplyGiftCard(res.code, cleanPin || undefined);
    } finally {
      setGiftCardChecking(false);
    }
  };

  if (!open) return null;

  const isLoggedIn = Boolean(customer);
  const hasAddress = isLoggedIn ? Boolean(selectedAddress) : Boolean(guestDetails?.address);
  const activeAddressLabel = isLoggedIn
    ? selectedAddress?.label || "Home"
    : guestDetails?.name
      ? `Guest · ${guestDetails.name}`
      : "";
  const activeAddressLine = isLoggedIn
    ? selectedAddress?.full_address || selectedAddress?.line1 || ""
    : guestDetails?.address || "";

  const availableLines = quote?.available_lines ?? [];
  const unavailableLines = quote?.unavailable_lines ?? [];
  const hasUnavailable = unavailableLines.length > 0;
  const grandTotalPaise = quote?.grand_total_paise ?? 0;
  const promoDiscountPaise = quote?.promo_discount_paise ?? 0;
  const appliedPromotions = Array.isArray(quote?.applied_promotions) ? quote.applied_promotions : [];
  const freeItems = Array.isArray(quote?.free_items) ? quote.free_items : [];
  const lineDiscounts = (quote?.line_discounts && typeof quote.line_discounts === "object"
    ? quote.line_discounts
    : {}) as Record<string, number>;
  const giftCardDiscountPaise = giftCardsEnabled ? (quote?.gift_card_discount_paise ?? 0) : 0;
  const appliedGiftCard = giftCardsEnabled ? (quote?.applied_gift_card ?? null) : null;
  const payableTotalPaise = giftCardsEnabled
    ? typeof quote?.payable_total_paise === "number"
      ? quote.payable_total_paise
      : Math.max(0, grandTotalPaise - giftCardDiscountPaise)
    : grandTotalPaise;
  const totalSavingsPaise = quote?.total_savings_paise ?? 0;
  const freeQtyByItemId = new Map<string, { qty: number; promoName: string }>();
  for (const fi of freeItems) {
    if (!fi?.store_item_id) continue;
    const prev = freeQtyByItemId.get(fi.store_item_id);
    freeQtyByItemId.set(fi.store_item_id, {
      qty: (prev?.qty ?? 0) + Math.max(1, Number(fi.qty || 1)),
      promoName: fi.promotion_name || prev?.promoName || "Offer",
    });
  }
  const availableItemIdSet = new Set(availableLines.map((l) => l.store_item_id));
  const standaloneFreeItems = freeItems.filter(
    (fi) => fi?.store_item_id && !availableItemIdSet.has(fi.store_item_id),
  );
  const mintBadgeStyle = palette.isDark
    ? {
        backgroundColor: "#102B1E",
        borderColor: "#2F9E66",
        color: "#7AE2A8",
      }
    : {
        backgroundColor: "#EBF9F1",
        borderColor: "#2F9E66",
        color: "#146C43",
      };
  const etaLabel =
    quote?.delivery_promise?.estimated_delivery_label ||
    deliveryPromise?.estimated_delivery_label ||
    deliveryPromise?.summary_label ||
    "Fast Delivery";
  const etaBadge =
    quote?.delivery_promise?.badge_label || deliveryPromise?.badge_label || "Doorstep Delivery";

  const bestCoupon = coupons[0] ?? null;
  const meetsMinOrder = quote ? quote.meets_min_order : true;
  const exceedsMaxOrder = quote ? quote.exceeds_max_order : false;

  const fulfillmentPreview = quote?.fulfillment_preview ?? null;

  const quoteCannotCheckout = quote?.can_checkout === false;
  const stockWarnings = Array.isArray(quote?.stock_warnings)
    ? quote.stock_warnings.map((w) => String(w || "").trim()).filter(Boolean)
    : [];
  const unavailableReason = quote?.unavailable_reason?.trim() || "";
  const failureCode = quote?.failure_code?.trim() || "";

  const isClosedFailure =
    failureCode === "delivery.all_locations_closed" ||
    fulfillmentPreview?.all_closed_now === true ||
    /currently closed|locations? closed|closed right now/i.test(unavailableReason);
  const isOutOfAreaFailure =
    failureCode === "delivery.out_of_service_area" ||
    /outside|out of.*service|don't deliver|do not deliver|delivery zone|not serviceable/i.test(
      unavailableReason,
    );
  const isSplitStockFailure =
    failureCode === "inventory.split_stock" ||
    failureCode === "cart.split_stock" ||
    /different.*location|different.*warehouse|single order|split/i.test(
      `${unavailableReason} ${stockWarnings.join(" ")}`,
    );

  const checkoutAlertMessages: string[] = [];
  {
    const seen = new Set<string>();
    const pushAlert = (msg: string) => {
      const clean = msg.trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      checkoutAlertMessages.push(clean);
    };
    if (unavailableReason) pushAlert(unavailableReason);
    for (const warning of stockWarnings) pushAlert(warning);
    if (
      checkoutAlertMessages.length === 0 &&
      quoteCannotCheckout &&
      !hasUnavailable &&
      meetsMinOrder &&
      !exceedsMaxOrder
    ) {
      pushAlert("Your cart cannot be fulfilled for the selected delivery location right now.");
    }
  }

  const canCheckoutWhileClosed = Boolean(allowScheduledWhenClosed && hasDeliverySlots);
  const isStoreHardClosed = !storeOpenNow && !canCheckoutWhileClosed;
  const needsScheduledSlotWhileClosed = !storeOpenNow && canCheckoutWhileClosed && !selectedSlotId;
  const canShowScheduleSlots = hasDeliverySlots && (storeOpenNow || allowScheduledWhenClosed);
  const canScheduleForClosedFailure = hasDeliverySlots && allowScheduledWhenClosed;
  const resolvedNextOpenLabel = storeNextOpenLabel?.trim() || null;
  const resolvedHoursLabel = storeHoursLabel?.trim() || null;
  const resolvedClosedMessage =
    storeClosedMessage?.trim() ||
    "Online ordering is paused outside store hours. Your basket is saved — come back when we reopen.";
  const closedCtaLabel = `Store Closed · ${resolvedNextOpenLabel || "Opens Soon"}`;

  const suppressRedundantClosedAlert =
    isStoreHardClosed && isClosedFailure && !isOutOfAreaFailure && !isSplitStockFailure;

  const showProximityAlertBanner =
    !suppressRedundantClosedAlert &&
    (checkoutAlertMessages.length > 0 ||
      (quoteCannotCheckout && !hasUnavailable && meetsMinOrder && !exceedsMaxOrder));
  const useAmberAlertTone = isClosedFailure || (!quoteCannotCheckout && !isOutOfAreaFailure);
  const proximityAlertHeading = isClosedFailure
    ? "Store is currently closed"
    : isOutOfAreaFailure
      ? "Outside delivery service area"
      : isSplitStockFailure
        ? "Items stocked at different locations"
        : quoteCannotCheckout
          ? "Cannot proceed to checkout"
          : "Stock & fulfillment notice";

  const canProceed =
    availableLines.length > 0 &&
    !hasUnavailable &&
    !isStoreHardClosed &&
    !quoteCannotCheckout &&
    meetsMinOrder &&
    !exceedsMaxOrder &&
    !quoteLoading &&
    !quoteError;

  const canTriggerScheduleFromCta =
    availableLines.length > 0 &&
    !hasUnavailable &&
    !isStoreHardClosed &&
    (needsScheduledSlotWhileClosed || (isClosedFailure && canScheduleForClosedFailure && !selectedSlotId)) &&
    (!quoteCannotCheckout || isClosedFailure) &&
    meetsMinOrder &&
    !exceedsMaxOrder &&
    !quoteLoading &&
    !quoteError;

  const canSelectAddressOrSignIn =
    availableLines.length > 0 &&
    !hasUnavailable &&
    !isStoreHardClosed &&
    (!quoteCannotCheckout || isOutOfAreaFailure) &&
    meetsMinOrder &&
    !exceedsMaxOrder &&
    !quoteLoading &&
    !quoteError;

  const scrollToBill = () => {
    billRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const instructionsCount = selectedPresets.size + (customNoteText.trim() ? 1 : 0);
  const instructionsPreview =
    instructionsCount > 0
      ? [...Array.from(selectedPresets), customNoteText.trim()].filter(Boolean).join(" · ")
      : "Leave with security, at door, no bell or custom note";

  const cartBody = (
    <div className="space-y-2.5 sm:space-y-4">
      {/* Green Savings Banner (Reference Image 3 & 4) */}
      {totalSavingsPaise > 0 ? (
        <div
          className="flex items-center gap-2 rounded-xl px-3 py-2 text-[11.5px] sm:px-4 sm:py-2.5 sm:text-[13px] font-semibold"
          style={{ backgroundColor: palette.successSoft, color: palette.success }}
        >
          <Gift className="size-3.5 sm:size-4 shrink-0" />
          <span>
            {formatPaise(totalSavingsPaise, currencySymbol)} saved on this order!
          </span>
        </div>
      ) : null}

      {/* Unavailable Items Card (Reference Image 3) */}
      {hasUnavailable ? (
        <div
          className="rounded-2xl border p-3 sm:p-4 shadow-2xs"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <div className="mb-2.5 sm:mb-3 flex items-center justify-between gap-2">
            <span className="text-[12px] sm:text-[13.5px] font-bold text-rose-600">
              {unavailableLines.length} {unavailableLines.length === 1 ? "item" : "items"} unavailable
            </span>
            <button
              type="button"
              onClick={() => onRemoveUnavailableAll(unavailableLines.map((u) => u.store_item_id))}
              className="inline-flex items-center gap-1 text-[11px] sm:text-[12px] font-semibold transition hover:opacity-80 cursor-pointer"
              style={{ color: palette.muted }}
            >
              Remove all <X className="size-3.5" />
            </button>
          </div>
          <div className="space-y-2 sm:space-y-2.5">
            {unavailableLines.map((u) => (
              <div
                key={u.store_item_id}
                className="flex items-center justify-between gap-2.5 sm:gap-3 rounded-xl border p-2 sm:p-2.5 opacity-75"
                style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
              >
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div
                    className="flex size-10 sm:size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border"
                    style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                  >
                    {u.image_url ? (
                      <img src={u.image_url} alt={u.name} className="size-full object-cover grayscale" />
                    ) : (
                      <ShoppingBag className="size-4 opacity-40" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[12px] sm:text-[13px] font-semibold" style={{ color: palette.text }}>
                      {u.name}
                    </div>
                    <div className="text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
                      {u.reason}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <span
                    className="rounded-lg border px-2 py-0.5 sm:px-2.5 sm:py-1 text-[10px] sm:text-[11px] font-semibold"
                    style={{ borderColor: palette.border, color: palette.muted, backgroundColor: palette.surface }}
                  >
                    Unavailable
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateQty(u.store_item_id, 0)}
                    className="p-1.5 text-rose-500 hover:opacity-80 cursor-pointer"
                    aria-label={`Remove ${u.name}`}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Main Cart Items Card (Reference Image 3) */}
      <div
        className="overflow-hidden rounded-2xl border shadow-2xs"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        {/* Image 3 Header: Square Clock Icon Tile + Delivering in X mins / N items + Outlined Schedule Button */}
        <div
          className="flex items-center justify-between gap-2 sm:gap-3 border-b px-3 py-2.5 sm:px-4 sm:py-3.5"
          style={{ borderColor: palette.border }}
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div
              className="flex size-9 sm:size-11 shrink-0 items-center justify-center rounded-xl border"
              style={{ borderColor: palette.border, backgroundColor: palette.surfaceAlt, color: palette.text }}
            >
              {!storeOpenNow && !selectedSlotId ? (
                <Moon className="size-4 sm:size-5 stroke-[2]" />
              ) : (
                <History className="size-4 sm:size-5 stroke-[2]" />
              )}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[13.5px] sm:text-[15.5px] font-extrabold leading-tight tracking-tight" style={{ color: palette.text }}>
                {selectedSlotId
                  ? `Scheduled · ${selectedSlotDisplay}`
                  : !storeOpenNow
                    ? isStoreHardClosed
                      ? "Currently Closed"
                      : "Closed now · Schedule delivery"
                    : etaLabel}
              </div>
              <div className="mt-0.5 text-[11px] sm:text-[12.5px] font-medium" style={{ color: palette.muted }}>
                {quote?.item_count ?? totalCartEntries}{" "}
                {(quote?.item_count ?? totalCartEntries) === 1 ? "item" : "items"}
                {selectedSlotId && slotDate
                  ? ` · ${slotDate}`
                  : !storeOpenNow && resolvedNextOpenLabel
                    ? ` · ${resolvedNextOpenLabel}`
                    : ""}
              </div>
            </div>
          </div>

          {canShowScheduleSlots ? (
            <button
              type="button"
              onClick={() => setScheduleModalOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 sm:gap-2 rounded-xl border-[1.5px] px-2.5 py-1.5 text-[11.5px] sm:px-3.5 sm:py-2 sm:text-[13px] font-extrabold transition hover:opacity-90 active:scale-[0.98] cursor-pointer"
              style={{
                borderColor: selectedSlotId
                  ? palette.primary
                  : `color-mix(in srgb, ${palette.primary} 38%, ${palette.border})`,
                backgroundColor: selectedSlotId ? palette.primarySoft : palette.surface,
                color: palette.text,
              }}
            >
              <CalendarPlus className="size-3.5 sm:size-4.5 shrink-0" style={{ color: palette.primary }} />
              <span>{selectedSlotId ? "Scheduled" : "Schedule"}</span>
            </button>
          ) : null}
        </div>

        {/* Auto-Applied BOGO / Buy X Get Y / Slab Promotions Banner Strip (Mint Green) */}
        {appliedPromotions.length > 0 ? (
          <div
            className="border-b px-3 py-2.5 sm:px-4 sm:py-3 space-y-1.5"
            style={{
              borderColor: palette.border,
              backgroundColor: palette.isDark ? "#0D2318" : "#F0FDF4",
            }}
          >
            {appliedPromotions.map((ap) => (
              <div
                key={`${ap.id}-${ap.name}`}
                className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11.5px] sm:text-[12.5px] font-bold"
                style={mintBadgeStyle}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="size-3.5 shrink-0" />
                  <span className="truncate">
                    {ap.name}
                    {ap.discount_paise > 0
                      ? ` — Saved ${formatPaise(ap.discount_paise, currencySymbol)}`
                      : " Applied"}
                  </span>
                </div>
                <span className="shrink-0 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide text-white">
                  {ap.auto_applied ? "Auto" : ap.code || "Offer"}
                </span>
              </div>
            ))}
          </div>
        ) : promotions.length > 0 ? (
          <div
            className="border-b px-3 py-2 sm:px-4 sm:py-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar"
            style={{
              borderColor: palette.border,
              backgroundColor: palette.isDark ? "#131C18" : "#F7FEF9",
            }}
          >
            <span
              className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-extrabold uppercase tracking-wide"
              style={{ color: palette.success }}
            >
              <Sparkles className="size-3" />
              <span>Offers:</span>
            </span>
            {promotions.slice(0, 4).map((p) => (
              <span
                key={p.id}
                className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap"
                style={mintBadgeStyle}
              >
                {p.name}
              </span>
            ))}
          </div>
        ) : null}

        {/* Image 3 Item Rows */}
        {quoteLoading && availableLines.length === 0 ? (
          <div className="px-3 py-6 sm:px-4 sm:py-8 text-center text-[12px] sm:text-[13px]" style={{ color: palette.muted }}>
            Calculating live availability &amp; prices...
          </div>
        ) : (
          <div className="divide-y px-3 sm:px-4" style={{ borderColor: palette.border }}>
            {availableLines.map((line) => {
              const isPopping = poppedLineId === line.store_item_id;
              const freeInfo = freeQtyByItemId.get(line.store_item_id);
              const linePromoDiscPaise = Math.max(0, Number(lineDiscounts[line.store_item_id] ?? 0));
              const effectiveLinePaise = Math.max(0, line.line_total_paise - linePromoDiscPaise);
              return (
                <div
                  key={line.store_item_id}
                  className="flex items-start justify-between gap-2.5 sm:gap-3 py-2.5 sm:py-4"
                  style={{ borderColor: palette.border }}
                >
                  <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                    <div
                      className="flex size-11 sm:size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border p-1"
                      style={{
                        borderColor: palette.border,
                        backgroundColor: palette.isDark ? palette.surfaceAlt : palette.surface,
                      }}
                    >
                      {line.image_url ? (
                        <img src={line.image_url} alt={line.name} className="size-full rounded-lg object-cover" />
                      ) : (
                        <ShoppingBag className="size-4 sm:size-5 opacity-35" style={{ color: palette.muted }} />
                      )}
                    </div>
                    <div className="min-w-0 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="line-clamp-2 text-[12px] sm:text-[13.5px] font-semibold leading-snug"
                          style={{ color: palette.text }}
                        >
                          {line.name}
                        </span>
                        {freeInfo ? (
                          <span
                            className="inline-flex items-center rounded-md border px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide"
                            style={mintBadgeStyle}
                          >
                            {freeInfo.qty > 1 ? `${freeInfo.qty} FREE` : "FREE"}
                          </span>
                        ) : null}
                      </div>
                      {(line.unit || line.size || line.color) ? (
                        <div className="mt-0.5 sm:mt-1 flex flex-wrap items-center gap-1 sm:gap-1.5 text-[10.5px] sm:text-[12px] font-medium" style={{ color: palette.muted }}>
                          {line.unit ? <span>{line.unit}</span> : null}
                          {line.size ? <span>· Size: {line.size}</span> : null}
                          {line.color ? <span>· {line.color}</span> : null}
                        </div>
                      ) : null}
                      {linePromoDiscPaise > 0 ? (
                        <div className="mt-1 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold" style={mintBadgeStyle}>
                          <Sparkles className="size-2.5" />
                          <span>Offer saved {formatPaise(linePromoDiscPaise, currencySymbol)}</span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Right Side: Soft Theme-Tinted Stepper Pill + Strike MRP & Bold Green Price (Image 3) */}
                  <div className="flex flex-col items-end gap-1 sm:gap-1.5 shrink-0">
                    <div
                      className={`inline-flex h-7.5 min-w-[76px] sm:h-9 sm:min-w-[92px] items-center justify-between rounded-xl border px-1 transition ${
                        isPopping ? "sf-cart-pop" : ""
                      }`}
                      style={{
                        borderColor: `color-mix(in srgb, ${palette.primary} 28%, ${palette.border})`,
                        backgroundColor: palette.primarySoft,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => triggerLineQty(line.store_item_id, Math.max(0, line.qty - 1))}
                        className="flex h-full w-6 sm:w-7 items-center justify-center transition active:scale-90 cursor-pointer"
                        style={{ color: palette.primary }}
                        aria-label="Decrease quantity"
                      >
                        <Minus className="size-3 sm:size-3.5 stroke-[2.5]" />
                      </button>
                      <span
                        className="min-w-[18px] sm:min-w-[22px] text-center text-[12px] sm:text-[13.5px] font-bold tabular-nums"
                        style={{ color: palette.text }}
                      >
                        {line.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const cap = line.available_qty ?? 999;
                          if (line.qty < cap) triggerLineQty(line.store_item_id, line.qty + 1);
                        }}
                        className="flex h-full w-6 sm:w-7 items-center justify-center transition active:scale-90 cursor-pointer"
                        style={{ color: palette.primary }}
                        aria-label="Increase quantity"
                      >
                        <Plus className="size-3 sm:size-3.5 stroke-[2.5]" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1 sm:gap-1.5 text-[12.5px] sm:text-[13.5px] tabular-nums">
                      {line.line_mrp_total_paise > effectiveLinePaise ? (
                        <span className="text-[10.5px] sm:text-[12px] line-through" style={{ color: palette.muted }}>
                          {formatPaise(
                            Math.max(line.line_mrp_total_paise, line.line_total_paise),
                            currencySymbol,
                          )}
                        </span>
                      ) : null}
                      <span className="font-extrabold" style={{ color: palette.success }}>
                        {effectiveLinePaise === 0
                          ? "FREE"
                          : formatPaise(effectiveLinePaise, currencySymbol)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Standalone Qualifying Free Items (from Cart Threshold / Cross-Item Freebies) */}
            {standaloneFreeItems.map((fi, idx) => (
              <div
                key={`free-${fi.store_item_id}-${idx}`}
                className="flex items-center justify-between gap-3 py-2.5 sm:py-3.5"
                style={{ borderColor: palette.border }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="flex size-10 sm:size-12 shrink-0 items-center justify-center rounded-xl border"
                    style={mintBadgeStyle}
                  >
                    <Gift className="size-4 sm:size-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[12.5px] sm:text-[13.5px] font-bold truncate" style={{ color: palette.text }}>
                        {fi.qty}× {fi.name}
                      </span>
                      <span
                        className="rounded-md border px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide"
                        style={mintBadgeStyle}
                      >
                        FREE
                      </span>
                    </div>
                    <div className="text-[10.5px] font-medium" style={{ color: palette.success }}>
                      {fi.promotion_name}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 text-[13px] font-extrabold" style={{ color: palette.success }}>
                  FREE
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Image 3 Footer: Centered Forgot something? Add More Items */}
        <div
          className="flex items-center justify-center border-t px-3 py-2.5 text-[12px] sm:px-4 sm:py-3.5 sm:text-[13px]"
          style={{ borderColor: palette.border, color: palette.text }}
        >
          <span className="font-bold">Forgot something?</span>
          <button
            type="button"
            onClick={onClose}
            className="ml-1.5 font-extrabold hover:underline cursor-pointer"
            style={{ color: palette.primary }}
          >
            Add More Items
          </button>
        </div>
      </div>

      {/* Rule-Triggered Cross-Sell Strip (ONLY renders when an active merchant rule matches) */}
      {showRuleRecommendations && visibleRecommendations.length > 0 ? (
        <section
          aria-label={recommendationHeadline?.trim() || "Frequently bought together"}
          className="rounded-2xl border p-3 sm:p-4 shadow-2xs space-y-2.5 sm:space-y-3"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="flex size-7 sm:size-8 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
              >
                <ShoppingBag className="size-3.5 sm:size-4" />
              </span>
              <h3
                className="truncate text-[13px] sm:text-[14.5px] font-extrabold tracking-tight"
                style={{ color: palette.text }}
              >
                {recommendationHeadline?.trim() || "Frequently bought together"}
              </h3>
            </div>
            <span
              className="shrink-0 text-[10.5px] sm:text-[11px] font-semibold"
              style={{ color: palette.muted }}
            >
              {visibleRecommendations.length}{" "}
              {visibleRecommendations.length === 1 ? "pick" : "picks"}
            </span>
          </div>

          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {visibleRecommendations.map((rec) => (
              <div
                key={rec.id}
                className="flex w-[136px] shrink-0 flex-col justify-between rounded-xl border p-2 transition"
                style={{
                  borderColor: palette.border,
                  backgroundColor: palette.isDark ? palette.surfaceAlt : palette.canvas,
                }}
              >
                <div>
                  <div
                    className="flex h-20 w-full items-center justify-center overflow-hidden rounded-lg border"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.surface,
                    }}
                  >
                    {rec.image_url ? (
                      <img
                        src={rec.image_url}
                        alt={rec.name}
                        className="size-full object-cover"
                      />
                    ) : (
                      <ShoppingBag
                        className="size-5 opacity-40"
                        style={{ color: palette.muted }}
                      />
                    )}
                  </div>
                  <div
                    className="mt-2 truncate text-[12px] font-bold leading-snug"
                    style={{ color: palette.text }}
                    title={rec.name}
                  >
                    {rec.name}
                  </div>
                  {rec.unit ? (
                    <div
                      className="mt-0.5 truncate text-[10.5px] font-medium"
                      style={{ color: palette.muted }}
                    >
                      {rec.unit}
                    </div>
                  ) : null}
                </div>

                <div className="mt-2 flex items-center justify-between gap-1.5">
                  <div className="min-w-0">
                    <div
                      className="truncate text-[12px] font-extrabold tabular-nums"
                      style={{ color: palette.text }}
                    >
                      {formatPaise(rec.selling_price_paise, currencySymbol)}
                    </div>
                    {rec.mrp_paise && rec.mrp_paise > rec.selling_price_paise ? (
                      <div
                        className="truncate text-[10px] line-through tabular-nums"
                        style={{ color: palette.muted }}
                      >
                        {formatPaise(rec.mrp_paise, currencySymbol)}
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (onAddRecommendation) {
                        onAddRecommendation(rec.id);
                      } else {
                        triggerLineQty(rec.id, (cart[rec.id] || 0) + 1);
                      }
                    }}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-extrabold shadow-2xs transition hover:opacity-90 active:scale-95 cursor-pointer"
                    style={{
                      backgroundColor: palette.primary,
                      color: palette.primaryInk,
                    }}
                    aria-label={`Add ${rec.name} to cart`}
                  >
                    <Plus className="size-3 stroke-[2.5]" />
                    <span>Add</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* COUPONS & OFFERS Card (Reference Image 2 — Strictly when store has ≥1 active coupon!) */}
      {coupons.length > 0 ? (() => {
        const subtotalPaise = quote?.subtotal_paise ?? 0;
        const featured = bestCoupon!;
        const isFeaturedApplied =
          Boolean(quote?.applied_coupon) &&
          quote!.applied_coupon!.code.toUpperCase() === featured.code.toUpperCase();
        const gapPaise = Math.max(0, (featured.min_order_paise || 0) - subtotalPaise);
        const isLocked = !quote?.applied_coupon && gapPaise > 0;
        const headline = quote?.applied_coupon
          ? `Saved ${formatPaise(quote.applied_coupon.discount_paise, currencySymbol)} with ${quote.applied_coupon.code}`
          : featured.kind === "percent"
            ? `Save ${featured.value}% with ${featured.code}`
            : `Save ${currencySymbol}${featured.value} with ${featured.code}`;

        return (
          <div
            className="rounded-2xl border p-3 sm:p-4 shadow-2xs space-y-2 sm:space-y-3"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <h3 className="text-[13.5px] sm:text-[15.5px] font-extrabold tracking-tight" style={{ color: palette.text }}>
              Coupons &amp; offers
            </h3>

            <div className="flex items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                {/* Green starburst % icon inside crisp rounded-xl border box (Image 2) */}
                <div
                  className="flex size-8 sm:size-10 shrink-0 items-center justify-center rounded-xl border"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <BadgePercent
                    className="size-5 sm:size-6 text-white"
                    style={{ fill: palette.success }}
                    strokeWidth={2.2}
                  />
                </div>

                <div className="min-w-0 space-y-0.5">
                  <div className="truncate text-[12.5px] sm:text-[14px] font-bold leading-snug" style={{ color: palette.text }}>
                    {headline}
                  </div>
                  {quote?.applied_coupon ? (
                    <div className="text-[11px] sm:text-[12.5px] font-semibold" style={{ color: palette.success }}>
                      Coupon applied successfully
                    </div>
                  ) : isLocked ? (
                    <div className="text-[11px] sm:text-[12.5px] font-semibold" style={{ color: palette.primary }}>
                      Shop for {formatPaise(gapPaise, currencySymbol)} more to apply
                    </div>
                  ) : (
                    <div className="text-[11px] sm:text-[12.5px] font-semibold" style={{ color: palette.success }}>
                      Eligible on your cart
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setCouponsModalOpen(true)}
                    className="inline-flex items-center gap-0.5 pt-0.5 text-[11px] sm:text-[12.5px] font-semibold hover:underline cursor-pointer"
                    style={{ color: palette.muted }}
                  >
                    <span>View all coupons</span>
                    <ChevronRight className="size-3 sm:size-3.5" />
                  </button>
                </div>
              </div>

              {/* Right action button: Locked / Apply / Remove (Image 2) */}
              {quote?.applied_coupon ? (
                <button
                  type="button"
                  onClick={onRemoveCoupon}
                  className="shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11.5px] sm:px-3.5 sm:py-2 sm:text-[12.5px] font-bold text-rose-600 hover:bg-rose-100 cursor-pointer"
                >
                  Remove
                </button>
              ) : isLocked ? (
                <button
                  type="button"
                  disabled
                  className="shrink-0 rounded-xl border px-3 py-1.5 text-[11.5px] sm:px-3.5 sm:py-2 sm:text-[12.5px] font-bold opacity-70 cursor-not-allowed"
                  style={{ borderColor: palette.border, color: palette.muted, backgroundColor: palette.surface }}
                >
                  Locked
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onApplyCoupon(featured.code)}
                  className="shrink-0 rounded-xl border px-3 py-1.5 text-[11.5px] sm:px-4 sm:py-2 sm:text-[12.5px] font-bold transition hover:opacity-90 cursor-pointer"
                  style={{
                    borderColor: palette.primary,
                    backgroundColor: palette.primarySoft,
                    color: palette.primary,
                  }}
                >
                  {isFeaturedApplied ? "Applied" : "Apply"}
                </button>
              )}
            </div>

            {quote?.coupon_error ? (
              <p className="text-[11px] sm:text-[12px] font-medium text-rose-600">{quote.coupon_error}</p>
            ) : null}
          </div>
        );
      })() : null}

      {/* Loyalty Points Redemption (Authenticated & eligible only) */}
      {isLoggedIn && quote?.loyalty_eligible ? (
        <div
          className="flex items-center justify-between gap-2.5 sm:gap-3 rounded-2xl border p-3 sm:p-4 shadow-2xs"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <div>
            <div className="text-[12px] sm:text-[13px] font-bold" style={{ color: palette.text }}>
              Use Loyalty Points ({quote.loyalty_available_points} pts available)
            </div>
            <p className="mt-0.5 text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
              {useLoyaltyPoints && quote.loyalty_discount_paise > 0
                ? `Saving ${formatPaise(quote.loyalty_discount_paise, currencySymbol)} using ${quote.loyalty_applied_points} pts`
                : "Redeem your earned points on this order"}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={useLoyaltyPoints}
            onClick={() => onToggleLoyaltyPoints(!useLoyaltyPoints)}
            className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition"
            style={{ backgroundColor: useLoyaltyPoints ? palette.primary : palette.border }}
          >
            <span
              className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition ${
                useLoyaltyPoints ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      ) : null}

      {/* Have a Gift Card? Collapsible Redemption Card (Pack 3) */}
      {giftCardsEnabled && onApplyGiftCard ? (
        <div
          className="overflow-hidden rounded-2xl border p-3 sm:p-3.5 shadow-2xs"
          style={{
            backgroundColor: palette.surface,
            borderColor: appliedGiftCard ? palette.success : palette.border,
          }}
        >
          <div className="flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => setGiftCardExpanded((p) => !p)}
              className="flex flex-1 items-center gap-2.5 text-left min-w-0 cursor-pointer"
            >
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-xl border"
                style={
                  appliedGiftCard
                    ? mintBadgeStyle
                    : {
                        borderColor: palette.border,
                        backgroundColor: palette.primarySoft,
                        color: palette.primary,
                      }
                }
              >
                <Gift className="size-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[12.5px] sm:text-[13.5px] font-extrabold" style={{ color: palette.text }}>
                    {appliedGiftCard ? `Gift Card (${appliedGiftCard.code})` : "Have a Gift Card?"}
                  </span>
                  {appliedGiftCard && giftCardDiscountPaise > 0 ? (
                    <span
                      className="rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums"
                      style={mintBadgeStyle}
                    >
                      -{formatPaise(giftCardDiscountPaise, currencySymbol)}
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-[10.5px] sm:text-[11.5px]" style={{ color: appliedGiftCard ? palette.success : palette.muted }}>
                  {appliedGiftCard
                    ? `Balance: ${formatPaise(appliedGiftCard.balance_paise, currencySymbol)} · Remaining after order: ${formatPaise(appliedGiftCard.remaining_balance_paise, currencySymbol)}`
                    : "Enter gift card code & optional 4-digit PIN to redeem"}
                </div>
              </div>
            </button>

            {appliedGiftCardCode && onRemoveGiftCard ? (
              <button
                type="button"
                onClick={() => {
                  setGiftCardCodeInput("");
                  setGiftCardPinInput("");
                  setGiftCardLookupInfo(null);
                  setGiftCardLookupError(null);
                  setGiftCardRequiresPin(false);
                  onRemoveGiftCard();
                }}
                className="shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-600 hover:bg-rose-100 cursor-pointer"
              >
                Remove
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setGiftCardExpanded((p) => !p)}
                aria-label="Toggle gift card input"
                className="p-1 cursor-pointer"
                style={{ color: palette.muted }}
              >
                <ChevronDown
                  className={`size-4 transition-transform ${giftCardExpanded ? "rotate-180" : ""}`}
                />
              </button>
            )}
          </div>

          {giftCardExpanded ? (
            <form onSubmit={(e) => void handleLookupAndApplyGiftCard(e)} className="mt-3 space-y-2">
              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <input
                  type="text"
                  maxLength={32}
                  value={giftCardCodeInput}
                  onChange={(e) => {
                    setGiftCardCodeInput(e.target.value.toUpperCase());
                    setGiftCardLookupError(null);
                  }}
                  placeholder="Gift Card Code (e.g. GC-XXXX)"
                  className="h-9.5 min-w-[150px] flex-1 rounded-xl border px-3 font-mono text-[12px] font-bold uppercase outline-none"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                />
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={12}
                  value={giftCardPinInput}
                  onChange={(e) => {
                    setGiftCardPinInput(e.target.value.replace(/\s/g, ""));
                    setGiftCardLookupError(null);
                  }}
                  placeholder={giftCardRequiresPin ? "PIN (Required)" : "4-digit PIN"}
                  className="h-9.5 w-28 shrink-0 rounded-xl border px-2.5 font-mono text-[12px] outline-none"
                  style={{
                    borderColor: giftCardRequiresPin ? palette.primary : palette.border,
                    backgroundColor: palette.canvas,
                    color: palette.text,
                  }}
                />
                <button
                  type="submit"
                  disabled={giftCardChecking || !giftCardCodeInput.trim()}
                  className="h-9.5 shrink-0 rounded-xl px-4 text-[12px] font-extrabold shadow-2xs transition hover:opacity-95 disabled:opacity-55 cursor-pointer"
                  style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                >
                  {giftCardChecking ? "Checking..." : "Apply"}
                </button>
              </div>

              {giftCardLookupInfo ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] font-semibold"
                  style={mintBadgeStyle}
                >
                  <span>
                    Available balance: <strong>{formatPaise(giftCardLookupInfo.balance_paise, currencySymbol)}</strong>
                  </span>
                  {giftCardLookupInfo.expires_at ? (
                    <span>
                      Expires{" "}
                      {new Date(giftCardLookupInfo.expires_at).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {(giftCardLookupError || quote?.gift_card_error) ? (
                <p className="text-[11px] font-semibold text-rose-600">
                  {giftCardLookupError || quote?.gift_card_error}
                </p>
              ) : null}
            </form>
          ) : null}
        </div>
      ) : null}

      {/* Delivery Instructions — Collapsible Dropdown Only (Item 1 & Reference Image 1) */}
      <div
        className="overflow-hidden rounded-2xl border shadow-2xs"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <button
          type="button"
          onClick={() => setInstructionsOpen((prev) => !prev)}
          aria-expanded={instructionsOpen}
          className="flex w-full items-center justify-between gap-2.5 sm:gap-3 px-3 py-2.5 sm:px-4 sm:py-3.5 text-left transition hover:opacity-95 cursor-pointer"
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <span
              className="flex size-8 sm:size-9 shrink-0 items-center justify-center rounded-xl border"
              style={{
                borderColor: instructionsCount > 0 ? palette.primary : palette.border,
                backgroundColor: instructionsCount > 0 ? palette.primarySoft : palette.surfaceAlt,
                color: instructionsCount > 0 ? palette.primary : palette.text,
              }}
            >
              <ClipboardList className="size-4 sm:size-4.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[12.5px] sm:text-[14px] font-extrabold tracking-tight" style={{ color: palette.text }}>
                  Delivery Instructions
                </span>
                {instructionsCount > 0 ? (
                  <span
                    className="rounded-full px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[10.5px] font-bold"
                    style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
                  >
                    {instructionsCount}
                  </span>
                ) : null}
              </div>
              <div className="truncate text-[11px] sm:text-[12px] font-medium" style={{ color: palette.muted }}>
                {instructionsPreview}
              </div>
            </div>
          </div>
          <ChevronDown
            className={`size-4 sm:size-4.5 shrink-0 transition-transform duration-200 ${instructionsOpen ? "rotate-180" : ""}`}
            style={{ color: palette.muted }}
          />
        </button>

        {instructionsOpen ? (
          <div className="border-t px-3 pb-3 pt-2.5 space-y-2.5 sm:px-4 sm:pb-4 sm:pt-3.5 sm:space-y-3" style={{ borderColor: palette.border }}>
            {/* 4 Quick Preset Tiles */}
            <div className="grid grid-cols-2 gap-2 sm:gap-2.5 sm:grid-cols-4">
              {DELIVERY_INSTRUCTION_PRESETS.map((preset) => {
                const active = selectedPresets.has(preset.label);
                const Icon =
                  preset.icon === "security"
                    ? ShieldCheck
                    : preset.icon === "door"
                      ? Home
                      : preset.icon === "no_bell"
                        ? BellOff
                        : AlertTriangle;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => toggleInstructionPreset(preset.label)}
                    className="relative flex min-h-[68px] sm:min-h-[84px] flex-col items-start justify-between rounded-xl sm:rounded-2xl border p-2 sm:p-3 text-left transition hover:opacity-95 active:scale-[0.98] cursor-pointer"
                    style={{
                      borderColor: active ? palette.primary : palette.border,
                      backgroundColor: active ? palette.primarySoft : palette.surfaceAlt,
                    }}
                  >
                    <div className="flex w-full items-center justify-between">
                      <Icon
                        className="size-4 sm:size-5 stroke-[1.9]"
                        style={{ color: active ? palette.primary : palette.muted }}
                      />
                      {active ? (
                        <span
                          className="flex size-4 sm:size-4.5 items-center justify-center rounded-full"
                          style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                        >
                          <Check className="size-2.5 stroke-[3]" />
                        </span>
                      ) : null}
                    </div>
                    <span
                      className="mt-1.5 sm:mt-2 text-[11px] sm:text-[12px] font-bold leading-snug"
                      style={{ color: active ? palette.primary : palette.text }}
                    >
                      {preset.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Optional Custom Rider Note inside dropdown */}
            <div className="space-y-1 sm:space-y-1.5 pt-0.5 sm:pt-1">
              <label className="flex items-center gap-1.5 text-[10.5px] sm:text-[11.5px] font-semibold" style={{ color: palette.muted }}>
                <FileText className="size-3.5" />
                <span>Custom instruction for delivery partner (optional)</span>
              </label>
              <input
                type="text"
                maxLength={240}
                value={customNoteText}
                onChange={(e) => handleCustomNoteChange(e.target.value)}
                placeholder="e.g. Call upon arrival at main gate..."
                className="h-9 sm:h-10 w-full rounded-xl border px-3 sm:px-3.5 text-[12px] sm:text-[13px] outline-none"
                style={{ borderColor: palette.border, backgroundColor: palette.surfaceAlt, color: palette.text }}
              />
            </div>
          </div>
        ) : null}
      </div>

      {/* Add GSTIN Collapsible Row */}
      <div
        className="overflow-hidden rounded-2xl border p-3 sm:p-3.5 shadow-2xs"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <button
          type="button"
          onClick={() => setGstExpanded((p) => !p)}
          className="flex w-full items-center justify-between gap-2.5 sm:gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <span
              className="flex size-7 sm:size-8 items-center justify-center rounded-lg"
              style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
            >
              <Receipt className="size-3.5 sm:size-4" />
            </span>
            <div>
              <div className="text-[12px] sm:text-[13px] font-bold" style={{ color: palette.text }}>
                Add GSTIN
              </div>
              <div className="text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
                {gstin ? `GSTIN: ${gstin}` : "Claim GST input tax credit on your invoice"}
              </div>
            </div>
          </div>
          <ChevronDown
            className={`size-4 transition-transform ${gstExpanded ? "rotate-180" : ""}`}
            style={{ color: palette.muted }}
          />
        </button>
        {gstExpanded ? (
          <div className="mt-2.5 sm:mt-3">
            <input
              type="text"
              maxLength={15}
              value={gstin}
              onChange={(e) => onGstinChange(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ""))}
              placeholder="e.g. 29AABCU9603R1ZM"
              className="h-9 sm:h-10 w-full rounded-xl border px-3 sm:px-3.5 font-mono text-[12px] sm:text-[13px] uppercase outline-none"
              style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
            />
          </div>
        ) : null}
      </div>

      {/* Split-Stock / Out-of-Area / Closed-Hours Alert Banner right above Bill Details */}
      {showProximityAlertBanner ? (
        <div
          role="alert"
          className="rounded-2xl border p-3 sm:p-4 shadow-2xs space-y-2.5"
          style={
            useAmberAlertTone
              ? {
                  borderColor: palette.isDark ? "#78350F" : "#FCD34D",
                  backgroundColor: palette.isDark ? "#2E1C07" : "#FFFBEB",
                  color: palette.isDark ? "#FDE68A" : "#92400E",
                }
              : {
                  borderColor: palette.isDark ? "#7F1D1D" : "#FECDD3",
                  backgroundColor: palette.isDark ? "#2A1014" : "#FFF1F2",
                  color: palette.isDark ? "#FDA4AF" : "#BE123C",
                }
          }
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 sm:size-4.5 shrink-0" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-[12.5px] sm:text-[13.5px] font-extrabold leading-snug">
                {proximityAlertHeading}
              </div>
              {checkoutAlertMessages.map((msg, idx) => (
                <p key={`${idx}-${msg.slice(0, 24)}`} className="text-[11.5px] sm:text-[12.5px] font-medium leading-snug opacity-95">
                  {msg}
                </p>
              ))}
            </div>
          </div>
          {(isClosedFailure && canScheduleForClosedFailure && !selectedSlotId) || isOutOfAreaFailure ? (
            <div className="flex flex-wrap items-center gap-2 pl-6.5 sm:pl-7">
              {isClosedFailure && canScheduleForClosedFailure && !selectedSlotId ? (
                <button
                  type="button"
                  onClick={() => setScheduleModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] sm:text-[12px] font-bold shadow-2xs transition hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                >
                  <CalendarPlus className="size-3.5 shrink-0" />
                  <span>Schedule a Slot</span>
                </button>
              ) : null}
              {isOutOfAreaFailure ? (
                <button
                  type="button"
                  onClick={isLoggedIn ? onOpenAddressSheet : () => onOpenAuthGate("guest")}
                  className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11.5px] sm:text-[12px] font-bold transition hover:opacity-90 cursor-pointer"
                  style={{
                    borderColor: palette.isDark ? "#9F1239" : "#FDA4AF",
                    backgroundColor: palette.surface,
                    color: palette.isDark ? "#FDA4AF" : "#BE123C",
                  }}
                >
                  <MapPin className="size-3.5 shrink-0" />
                  <span>Change Address</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* BILL DETAILS Card (Reference Image 2 — Scalloped Receipt Footer, Icons & Info Tooltips) */}
      <div
        ref={billRef}
        id="cart-bill-details"
        className="overflow-hidden rounded-2xl border shadow-2xs"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <div className="p-3 space-y-2 sm:p-4 sm:space-y-3">
          <h3 className="text-[13.5px] sm:text-[16px] font-extrabold tracking-tight" style={{ color: palette.text }}>
            Bill details
          </h3>

          <div className="space-y-2 sm:space-y-2.5 text-[12px] sm:text-[13.5px]">
            {/* Items Total Row */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <ReceiptText className="size-3.5 sm:size-4 shrink-0" style={{ color: palette.text }} />
                <span className="font-medium" style={{ color: palette.text }}>
                  Items total
                </span>
                {(quote?.mrp_savings_paise ?? 0) > 0 ? (
                  <span
                    className="rounded-md px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] font-extrabold whitespace-nowrap"
                    style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
                  >
                    Saved {formatPaise(quote?.mrp_savings_paise ?? 0, currencySymbol)}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                {(quote?.mrp_total_paise ?? 0) > (quote?.subtotal_paise ?? 0) ? (
                  <span className="text-[11px] sm:text-[12.5px] line-through" style={{ color: palette.muted }}>
                    {formatPaise(quote?.mrp_total_paise ?? 0, currencySymbol)}
                  </span>
                ) : null}
                <span className="font-bold" style={{ color: palette.text }}>
                  {formatPaise(quote?.subtotal_paise ?? 0, currencySymbol)}
                </span>
              </div>
            </div>

            {/* Delivery Charge Row */}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <Bike className="size-3.5 sm:size-4 shrink-0" style={{ color: palette.text }} />
                  <span className="font-medium" style={{ color: palette.text }}>
                    Delivery charge
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveBillTip((cur) => (cur === "delivery" ? null : "delivery"))}
                    aria-label="Delivery charge details"
                    className="inline-flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
                    style={{ color: palette.muted }}
                  >
                    <Info className="size-3 sm:size-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                  {(quote?.delivery_fee_paise ?? 0) === 0 ? (
                    <>
                      {(quote?.standard_delivery_fee_paise ?? 0) > 0 ? (
                        <span className="text-[11px] sm:text-[12.5px] line-through" style={{ color: palette.muted }}>
                          {formatPaise(quote?.standard_delivery_fee_paise ?? 0, currencySymbol)}
                        </span>
                      ) : null}
                      <span className="font-extrabold tracking-wide" style={{ color: palette.primary }}>
                        FREE
                      </span>
                    </>
                  ) : (
                    <span className="font-bold" style={{ color: palette.text }}>
                      {formatPaise(quote?.delivery_fee_paise ?? 0, currencySymbol)}
                    </span>
                  )}
                </div>
              </div>
              {activeBillTip === "delivery" ? (
                <p className="pl-5 sm:pl-6 text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
                  {(quote?.free_delivery_above_paise ?? 0) > 0
                    ? `Free doorstep delivery on orders above ${formatPaise(quote?.free_delivery_above_paise ?? 0, currencySymbol)}.`
                    : "Standard doorstep delivery charge applied by the store."}
                </p>
              ) : null}
              {(quote?.free_delivery_gap_paise ?? 0) > 0 ? (
                <div className="pl-5 sm:pl-6 text-[10.5px] sm:text-[11.5px] font-semibold" style={{ color: palette.primary }}>
                  Add items worth {formatPaise(quote?.free_delivery_gap_paise ?? 0, currencySymbol)} for FREE delivery
                </div>
              ) : null}
            </div>

            {/* Handling / Packaging Charge Row (only if configured > 0) */}
            {(quote?.packaging_fee_paise ?? 0) > 0 ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    <ShoppingBag className="size-3.5 sm:size-4 shrink-0" style={{ color: palette.text }} />
                    <span className="font-medium" style={{ color: palette.text }}>
                      Handling charge
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveBillTip((cur) => (cur === "handling" ? null : "handling"))}
                      aria-label="Handling charge details"
                      className="inline-flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
                      style={{ color: palette.muted }}
                    >
                      <Info className="size-3 sm:size-3.5" />
                    </button>
                  </div>
                  <span className="font-bold tabular-nums" style={{ color: palette.text }}>
                    {formatPaise(quote?.packaging_fee_paise ?? 0, currencySymbol)}
                  </span>
                </div>
                {activeBillTip === "handling" ? (
                  <p className="pl-5 sm:pl-6 text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
                    Covers careful packing &amp; safe handling of your order items.
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* GST / Tax Row (only if > 0 — driven strictly by server quote without hardcoded flat %) */}
            {(quote?.tax_paise ?? 0) > 0 ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    <FileText className="size-3.5 sm:size-4 shrink-0" style={{ color: palette.text }} />
                    <span className="font-medium" style={{ color: palette.text }}>
                      {quote?.tax_inclusive ? "Taxes & GST (incl. in MRP)" : "Taxes & GST"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveBillTip((cur) => (cur === "tax" ? null : "tax"))}
                      aria-label="GST breakdown"
                      className="inline-flex items-center justify-center opacity-65 hover:opacity-100 cursor-pointer"
                      style={{ color: palette.muted }}
                    >
                      <Info className="size-3 sm:size-3.5" />
                    </button>
                  </div>
                  <span className="font-bold tabular-nums" style={{ color: palette.text }}>
                    {formatPaise(quote?.tax_paise ?? 0, currencySymbol)}
                  </span>
                </div>
                {activeBillTip === "tax" ? (
                  <p className="pl-5 sm:pl-6 text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
                    {quote?.is_interstate === true || ((quote?.igst_paise ?? 0) > 0 && (quote?.cgst_paise ?? 0) === 0)
                      ? `IGST: ${formatPaise(quote?.igst_paise ?? quote?.tax_paise ?? 0, currencySymbol)}`
                      : `CGST: ${formatPaise(quote?.cgst_paise ?? 0, currencySymbol)} · SGST: ${formatPaise(quote?.sgst_paise ?? 0, currencySymbol)}`}
                    {(quote?.cess_paise ?? 0) > 0
                      ? ` · Cess: ${formatPaise(quote?.cess_paise ?? 0, currencySymbol)}`
                      : ""}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Auto-Applied Promotions Row (BOGO / Buy X Get Y / Slab) */}
            {promoDiscountPaise > 0 ? (
              <div className="flex items-center justify-between gap-2 font-semibold" style={{ color: palette.success }}>
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <Sparkles className="size-3.5 sm:size-4 shrink-0" />
                  <span className="truncate">
                    {appliedPromotions.length === 1
                      ? appliedPromotions[0].name
                      : `Auto-applied offers (${appliedPromotions.length})`}
                  </span>
                </div>
                <span className="tabular-nums">-{formatPaise(promoDiscountPaise, currencySymbol)}</span>
              </div>
            ) : null}

            {/* Coupon Discount Row */}
            {(quote?.coupon_discount_paise ?? 0) > 0 ? (
              <div className="flex items-center justify-between gap-2 font-semibold" style={{ color: palette.success }}>
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <Tag className="size-3.5 sm:size-4 shrink-0" />
                  <span className="truncate">Coupon ({quote?.applied_coupon?.code})</span>
                </div>
                <span className="tabular-nums">-{formatPaise(quote?.coupon_discount_paise ?? 0, currencySymbol)}</span>
              </div>
            ) : null}

            {/* Loyalty Points Row */}
            {(quote?.loyalty_discount_paise ?? 0) > 0 ? (
              <div className="flex items-center justify-between gap-2 font-semibold" style={{ color: palette.success }}>
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <Award className="size-3.5 sm:size-4 shrink-0" />
                  <span>Loyalty points</span>
                </div>
                <span className="tabular-nums">-{formatPaise(quote?.loyalty_discount_paise ?? 0, currencySymbol)}</span>
              </div>
            ) : null}

            {/* Gift Card Deduction Row */}
            {giftCardDiscountPaise > 0 ? (
              <div className="flex items-center justify-between gap-2 font-semibold" style={{ color: palette.success }}>
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <Gift className="size-3.5 sm:size-4 shrink-0" />
                  <span className="truncate">
                    Gift Card{appliedGiftCard?.code ? ` (${appliedGiftCard.code})` : ""}
                  </span>
                </div>
                <span className="tabular-nums">-{formatPaise(giftCardDiscountPaise, currencySymbol)}</span>
              </div>
            ) : null}
          </div>

          {/* Grand Total / Net Payable Row (Image 2) */}
          <div className="flex items-center justify-between pt-1 sm:pt-1.5 text-[13.5px] sm:text-[15.5px] font-extrabold" style={{ color: palette.text }}>
            <div className="flex items-center gap-1.5">
              <span>{giftCardDiscountPaise > 0 ? "To pay" : "Grand total"}</span>
              <button
                type="button"
                onClick={() => setActiveBillTip((cur) => (cur === "grand" ? null : "grand"))}
                aria-label="Grand total info"
                className="inline-flex items-center justify-center opacity-70 hover:opacity-100 cursor-pointer"
                style={{ color: palette.muted }}
              >
                <Info className="size-3 sm:size-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-2 tabular-nums">
              {giftCardDiscountPaise > 0 && grandTotalPaise > payableTotalPaise ? (
                <span className="text-[12px] font-semibold line-through" style={{ color: palette.muted }}>
                  {formatPaise(grandTotalPaise, currencySymbol)}
                </span>
              ) : null}
              <span className="text-[14px] sm:text-[16px]">{formatPaise(payableTotalPaise, currencySymbol)}</span>
            </div>
          </div>
          {activeBillTip === "grand" ? (
            <p className="text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
              Final payable amount including all applicable taxes, fees &amp; discounts.
            </p>
          ) : null}

          {!meetsMinOrder && quote?.min_order_paise ? (
            <div
              className="mt-2 flex items-center gap-2 rounded-xl border px-2.5 py-1.5 sm:px-3 sm:py-2 text-[11px] sm:text-[12px] font-semibold"
              style={{
                borderColor: palette.isDark ? "#78350F" : "#FDE68A",
                backgroundColor: palette.isDark ? "#2E1C07" : "#FFFBEB",
                color: palette.isDark ? "#FCD34D" : "#92400E",
              }}
            >
              <AlertTriangle className="size-3.5 sm:size-4 shrink-0" />
              <span>
                Add {formatPaise(Math.max(0, quote.min_order_paise - quote.subtotal_paise), currencySymbol)} more to reach the minimum order of{" "}
                {formatPaise(quote.min_order_paise, currencySymbol)}.
              </span>
            </div>
          ) : null}

          {exceedsMaxOrder && quote?.max_order_paise ? (
            <div
              className="mt-2 flex items-center gap-2 rounded-xl border px-2.5 py-1.5 sm:px-3 sm:py-2 text-[11px] sm:text-[12px] font-semibold"
              style={{
                borderColor: palette.isDark ? "#7F1D1D" : "#FECDD3",
                backgroundColor: palette.isDark ? "#2A1014" : "#FFF1F2",
                color: palette.isDark ? "#FDA4AF" : "#BE123C",
              }}
            >
              <AlertTriangle className="size-3.5 sm:size-4 shrink-0" />
              <span>
                Order total exceeds maximum allowed online order of {formatPaise(quote.max_order_paise, currencySymbol)}.
              </span>
            </div>
          ) : null}
        </div>

        {/* Signature Wavy Scalloped Savings Footer (Reference Image 2 — Theme Tinted) */}
        {totalSavingsPaise > 0 ? (
          <div className="relative">
            <svg
              viewBox="0 0 360 12"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="block h-[10px] w-full"
            >
              <path
                d="M0,12 L0,6 Q9,0 18,6 T36,6 T54,6 T72,6 T90,6 T108,6 T126,6 T144,6 T162,6 T180,6 T198,6 T216,6 T234,6 T252,6 T270,6 T288,6 T306,6 T324,6 T342,6 T360,6 L360,12 Z"
                fill={palette.primarySoft}
              />
            </svg>
            <div
              className="flex items-center justify-between px-3 pb-2.5 pt-1.5 text-[12.5px] sm:px-4 sm:pb-3.5 sm:pt-2 sm:text-[14.5px] font-extrabold"
              style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
            >
              <span>Your total savings</span>
              <span className="tabular-nums">{formatPaise(totalSavingsPaise, currencySymbol)}</span>
            </div>
          </div>
        ) : null}
      </div>

      {/* Cancellation / Policy Note (Reference Image 3) */}
      <div
        className="rounded-2xl border p-3 text-[11px] sm:p-4 sm:text-[12px] leading-relaxed"
        style={{ backgroundColor: palette.surface, borderColor: palette.border, color: palette.muted }}
      >
        <strong className="text-rose-600">NOTE:</strong>{" "}
        {cancellationPolicyText?.trim() ||
          "Orders cannot be cancelled and are non-refundable once packed for delivery."}
      </div>
    </div>
  );

  // Sticky Bottom Bar (Reference Images 3 & 4)
  const bottomBar =
    totalCartEntries === 0 ? null : (
      <div
        className="border-t px-3 py-2.5 sm:px-4 sm:py-3.5 shadow-lg"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <div className={mode === "full_page" ? "mx-auto max-w-2xl" : ""}>
          {quoteError ? (
            <div
              role="alert"
              className="mb-2.5 flex items-start justify-between gap-2.5 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2.5 text-[12px] text-danger"
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span className="font-medium leading-snug">{quoteError}</span>
              </div>
              {onRetryQuote ? (
                <button
                  type="button"
                  onClick={onRetryQuote}
                  className="shrink-0 cursor-pointer rounded-lg border border-danger/30 bg-surface px-2.5 py-1 text-[11px] font-bold text-danger transition hover:bg-surface-muted"
                >
                  Retry
                </button>
              ) : null}
            </div>
          ) : null}
          {isStoreHardClosed ? (
            <div
              role="status"
              aria-live="polite"
              className="mb-2.5 rounded-2xl border p-3 sm:p-3.5"
              style={
                palette.isDark
                  ? {
                      borderColor: "rgba(251, 191, 36, 0.25)",
                      backgroundColor: "#181C26",
                      color: "#F3F5F8",
                    }
                  : {
                      borderColor: "rgba(15, 23, 42, 0.16)",
                      backgroundColor: "#1C202B",
                      color: "#FFFFFF",
                    }
              }
            >
              <div className="flex items-start gap-2.5">
                <div
                  className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/25"
                  aria-hidden="true"
                >
                  <Moon className="size-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[12.5px] sm:text-[13px] font-bold tracking-tight text-white">
                      Currently Closed
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/30 bg-amber-400/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-200">
                      <Clock className="size-3 shrink-0" />
                      <span>{resolvedNextOpenLabel || "Opens soon"}</span>
                    </span>
                  </div>
                  <p className="text-[11.5px] sm:text-[12px] leading-snug text-slate-300">
                    {resolvedClosedMessage}
                  </p>
                  {resolvedHoursLabel ? (
                    <div className="pt-0.5">
                      <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.07] px-2 py-0.5 text-[10.5px] font-medium text-slate-200">
                        <Clock className="size-2.5 shrink-0 text-amber-300/90" />
                        <span>{resolvedHoursLabel}</span>
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
          {!isStoreHardClosed && !quoteError && !showProximityAlertBanner && needsScheduledSlotWhileClosed ? (
            <div
              role="status"
              className="mb-2.5 flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-[11.5px] sm:text-[12px]"
              style={{
                borderColor: palette.isDark ? "#78350F" : "#FCD34D",
                backgroundColor: palette.isDark ? "#2E1C07" : "#FFFBEB",
                color: palette.isDark ? "#FDE68A" : "#92400E",
              }}
            >
              <div className="flex items-start gap-2 min-w-0">
                <Clock className="mt-0.5 size-3.5 sm:size-4 shrink-0" />
                <span className="font-semibold leading-snug">
                  Store is closed right now — choose a scheduled delivery slot to place your order.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setScheduleModalOpen(true)}
                className="shrink-0 inline-flex items-center gap-1 cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-bold transition hover:opacity-90"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                <CalendarPlus className="size-3 shrink-0" />
                <span>Schedule a Slot</span>
              </button>
            </div>
          ) : null}
          {!quoteError && showProximityAlertBanner ? (
            <div
              role="alert"
              className="mb-2.5 flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-[11.5px] sm:text-[12px]"
              style={
                useAmberAlertTone
                  ? {
                      borderColor: palette.isDark ? "#78350F" : "#FCD34D",
                      backgroundColor: palette.isDark ? "#2E1C07" : "#FFFBEB",
                      color: palette.isDark ? "#FDE68A" : "#92400E",
                    }
                  : {
                      borderColor: palette.isDark ? "#7F1D1D" : "#FECDD3",
                      backgroundColor: palette.isDark ? "#2A1014" : "#FFF1F2",
                      color: palette.isDark ? "#FDA4AF" : "#BE123C",
                    }
              }
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="mt-0.5 size-3.5 sm:size-4 shrink-0" />
                <span className="font-semibold leading-snug line-clamp-2">
                  {checkoutAlertMessages[0] || proximityAlertHeading}
                </span>
              </div>
              {isClosedFailure && canScheduleForClosedFailure && !selectedSlotId ? (
                <button
                  type="button"
                  onClick={() => setScheduleModalOpen(true)}
                  className="shrink-0 inline-flex items-center gap-1 cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-bold transition hover:opacity-90"
                  style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                >
                  <CalendarPlus className="size-3 shrink-0" />
                  <span>Schedule a Slot</span>
                </button>
              ) : isOutOfAreaFailure ? (
                <button
                  type="button"
                  onClick={isLoggedIn ? onOpenAddressSheet : () => onOpenAuthGate("guest")}
                  className="shrink-0 inline-flex items-center gap-1 cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-bold transition hover:opacity-90"
                  style={{
                    borderColor: palette.isDark ? "#9F1239" : "#FDA4AF",
                    backgroundColor: palette.surface,
                    color: palette.isDark ? "#FDA4AF" : "#BE123C",
                  }}
                >
                  <span>Change Address</span>
                </button>
              ) : null}
            </div>
          ) : null}
          {isStoreHardClosed ? (
            <div className="flex items-center justify-between gap-3 sm:gap-4">
              <div className="shrink-0">
                <div className="text-[15.5px] sm:text-[18px] font-extrabold leading-tight tabular-nums" style={{ color: palette.text }}>
                  {formatPaise(payableTotalPaise, currencySymbol)}
                </div>
                <button
                  type="button"
                  onClick={scrollToBill}
                  className="mt-0.5 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wide hover:underline cursor-pointer"
                  style={{ color: palette.primary }}
                >
                  View Detailed Bill
                </button>
              </div>
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="flex h-10.5 sm:h-12 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-xl px-3.5 sm:px-5 text-[12.5px] sm:text-[14px] font-bold opacity-80 cursor-not-allowed"
                style={{
                  backgroundColor: palette.isDark ? "#2A303C" : "#E2E8F0",
                  color: palette.isDark ? "#CBD5E1" : "#475569",
                }}
              >
                <Clock className="size-3.5 sm:size-4 shrink-0" />
                <span className="truncate">{closedCtaLabel}</span>
              </button>
            </div>
          ) : !isLoggedIn && !hasAddress ? (
            <div className="space-y-2 sm:space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11.5px] sm:text-[12.5px] font-semibold" style={{ color: palette.text }}>
                <Navigation className="size-3.5 shrink-0" style={{ color: palette.primary }} />
                <span>
                  {guestCheckoutEnabled
                    ? "Sign in for saved addresses, or continue as guest"
                    : "Sign in to select your delivery address & pay"}
                </span>
              </div>
              <button
                type="button"
                disabled={!canSelectAddressOrSignIn}
                onClick={() => onOpenAuthGate("login")}
                className="flex h-10.5 sm:h-12 w-full items-center justify-center rounded-xl text-[13.5px] sm:text-[14.5px] font-bold shadow-xs transition hover:opacity-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                {guestCheckoutEnabled ? "Login or Continue as Guest" : "Sign In to Checkout"}
              </button>
            </div>
          ) : isLoggedIn && !hasAddress ? (
            /* Reference Image 3 Bottom Bar: Logged in, no address chosen yet */
            <div className="space-y-2 sm:space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11.5px] sm:text-[12.5px] font-semibold" style={{ color: palette.text }}>
                <Navigation className="size-3.5 shrink-0" style={{ color: palette.primary }} />
                <span>Where would you like us to deliver this order?</span>
              </div>
              <button
                type="button"
                disabled={!canSelectAddressOrSignIn}
                onClick={onOpenAddressSheet}
                className="flex h-10.5 sm:h-12 w-full items-center justify-center rounded-xl text-[13.5px] sm:text-[14.5px] font-bold shadow-xs transition hover:opacity-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                Select Address
              </button>
            </div>
          ) : (
            /* Reference Image 4 Bottom Bar: Address selected -> Total + VIEW DETAILED BILL | Proceed to Pay */
            <div className="flex items-center justify-between gap-3 sm:gap-4">
              <div className="shrink-0">
                <div className="text-[15.5px] sm:text-[18px] font-extrabold leading-tight tabular-nums" style={{ color: palette.text }}>
                  {formatPaise(payableTotalPaise, currencySymbol)}
                </div>
                <button
                  type="button"
                  onClick={scrollToBill}
                  className="mt-0.5 text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wide hover:underline cursor-pointer"
                  style={{ color: palette.primary }}
                >
                  View Detailed Bill
                </button>
              </div>
              <button
                type="button"
                disabled={(!canProceed && !canTriggerScheduleFromCta) || proceedingToPay}
                onClick={canTriggerScheduleFromCta ? () => setScheduleModalOpen(true) : onProceedToPay}
                className="flex h-10.5 sm:h-12 flex-1 items-center justify-center gap-2 rounded-xl px-4 sm:px-6 text-[13.5px] sm:text-[15px] font-bold shadow-xs transition hover:opacity-95 active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                {proceedingToPay ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    <span>Opening Payment…</span>
                  </>
                ) : quoteError ? (
                  "Price Check Failed"
                ) : quoteLoading ? (
                  "Verifying Cart…"
                ) : hasUnavailable ? (
                  "Remove Unavailable Items"
                ) : needsScheduledSlotWhileClosed ? (
                  "Schedule a Delivery Slot"
                ) : quoteCannotCheckout ? (
                  isClosedFailure
                    ? canScheduleForClosedFailure && !selectedSlotId
                      ? "Schedule a Delivery Slot"
                      : closedCtaLabel
                    : isOutOfAreaFailure
                      ? "Outside Delivery Area"
                      : isSplitStockFailure
                        ? "Split-Stock Cart"
                        : "Checkout Unavailable"
                ) : payableTotalPaise === 0 && giftCardDiscountPaise > 0 ? (
                  "Complete Order (Gift Card)"
                ) : (
                  "Proceed to Pay"
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    );

  // Header Bar (Image 3 -> Image 4 address-aware header in BOTH Drawer & Full-Page modes!)
  const headerBar = (
    <header
      className="sticky top-0 z-20 border-b"
      style={{ backgroundColor: palette.surface, borderColor: palette.border }}
    >
      <div
        className={`flex items-center justify-between gap-2.5 sm:gap-3 px-3 py-2 sm:px-4 sm:py-3 ${
          mode === "full_page" ? "mx-auto max-w-2xl" : ""
        }`}
      >
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-8 sm:size-9 shrink-0 items-center justify-center rounded-xl transition hover:opacity-80 cursor-pointer"
            style={{ backgroundColor: palette.canvas, color: palette.text }}
            aria-label="Back to store"
          >
            <ArrowLeft className="size-4 sm:size-5" />
          </button>

          {hasAddress ? (
            /* Reference Image 4 Header: Selected Address Switcher */
            <button
              type="button"
              onClick={isLoggedIn ? onOpenAddressSheet : () => onOpenAuthGate("guest")}
              className="min-w-0 flex-1 text-left cursor-pointer"
            >
              <div className="flex items-center gap-1 text-[12.5px] sm:text-[14.5px] font-bold leading-tight" style={{ color: palette.text }}>
                <MapPin className="size-3 sm:size-3.5 shrink-0" style={{ color: palette.primary }} />
                <span className="truncate">{activeAddressLabel}</span>
                <ChevronDown className="size-3 sm:size-3.5 shrink-0" style={{ color: palette.muted }} />
              </div>
              <p className="mt-0.5 truncate text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
                {activeAddressLine}
              </p>
            </button>
          ) : (
            /* Reference Image 3 Header: Your Cart */
            <div className="min-w-0 flex-1">
              <h1 className="text-[14px] sm:text-[16px] font-bold leading-tight" style={{ color: palette.text }}>
                Your Cart
              </h1>
              <p className="text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
                {storeName}
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenSearch ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSearch();
              }}
              className="inline-flex size-8 sm:size-9 items-center justify-center rounded-xl transition hover:opacity-80 cursor-pointer"
              style={{ backgroundColor: palette.canvas, color: palette.text }}
              aria-label="Search products"
            >
              <Search className="size-3.5 sm:size-4" />
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );

  // Coupons Modal (Only reachable when coupons.length > 0)
  const couponsModal = couponsModalOpen ? (
    <div className="fixed inset-0 z-[125] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div
        className="flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border shadow-2xl"
        style={{ backgroundColor: palette.surface, borderColor: palette.border, color: palette.text }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: palette.border }}
        >
          <h3 className="text-[15.5px] font-bold">Coupons &amp; Offers</h3>
          <button
            type="button"
            onClick={() => setCouponsModalOpen(false)}
            className="inline-flex size-8 items-center justify-center rounded-xl cursor-pointer"
            style={{ backgroundColor: palette.canvas }}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualCouponInput.trim()) return;
              onApplyCoupon(manualCouponInput.trim().toUpperCase());
              setManualCouponInput("");
              setCouponsModalOpen(false);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={manualCouponInput}
              onChange={(e) => setManualCouponInput(e.target.value.toUpperCase())}
              placeholder="Enter coupon code"
              className="h-10 flex-1 rounded-xl border px-3.5 font-mono text-[13px] font-bold uppercase outline-none"
              style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
            />
            <button
              type="submit"
              className="h-10 rounded-xl px-4 text-[13px] font-bold cursor-pointer"
              style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
            >
              Apply
            </button>
          </form>

          <div className="space-y-3">
            {coupons.map((c) => {
              const isApplied = appliedCouponCode.toUpperCase() === c.code.toUpperCase();
              const subtotal = quote?.subtotal_paise ?? 0;
              const eligible = c.min_order_paise <= 0 || subtotal >= c.min_order_paise;
              return (
                <div
                  key={c.id}
                  className="rounded-2xl border p-3.5 space-y-2"
                  style={{
                    borderColor: isApplied ? palette.success : palette.border,
                    backgroundColor: isApplied ? palette.successSoft : palette.canvas,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1 rounded-lg border border-dashed px-2.5 py-1 font-mono text-[12.5px] font-extrabold"
                      style={{ borderColor: palette.primary, color: palette.primary, backgroundColor: palette.surface }}
                    >
                      <Tag className="size-3.5" /> {c.code}
                    </span>
                    <button
                      type="button"
                      disabled={!eligible}
                      onClick={() => {
                        onApplyCoupon(c.code);
                        setCouponsModalOpen(false);
                      }}
                      className="rounded-lg px-3 py-1.5 text-[12px] font-bold disabled:opacity-45 cursor-pointer"
                      style={{
                        backgroundColor: isApplied ? palette.success : palette.primary,
                        color: palette.primaryInk,
                      }}
                    >
                      {isApplied ? "Applied" : "Apply"}
                    </button>
                  </div>
                  <div className="text-[13px] font-bold" style={{ color: palette.text }}>
                    {c.kind === "percent"
                      ? `${c.value}% OFF${c.max_discount_rupees > 0 ? ` (up to ${currencySymbol}${c.max_discount_rupees})` : ""}`
                      : `Flat ${currencySymbol}${c.value} OFF`}
                  </div>
                  {c.description ? (
                    <p className="text-[12px]" style={{ color: palette.muted }}>
                      {c.description}
                    </p>
                  ) : null}
                  {c.min_order_rupees > 0 ? (
                    <p className="text-[11.5px] font-medium" style={{ color: eligible ? palette.success : palette.primary }}>
                      {eligible
                        ? `Eligible · Min. order ${currencySymbol}${c.min_order_rupees}`
                        : `Add ${formatPaise(Math.max(0, c.min_order_paise - subtotal), currencySymbol)} more (min. order ${currencySymbol}${c.min_order_rupees})`}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  ) : null;

  const emptyState = (
    <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
      <div
        className="mb-4 flex size-16 items-center justify-center rounded-2xl"
        style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
      >
        <ShoppingBag className="size-8" />
      </div>
      <h2 className="text-[17px] font-bold" style={{ color: palette.text }}>
        Your cart is empty
      </h2>
      <p className="mt-1 max-w-xs text-[13px]" style={{ color: palette.muted }}>
        Add items from {storeName} to get started with doorstep delivery.
      </p>
      <button
        type="button"
        onClick={onClose}
        className="mt-5 inline-flex h-11 items-center justify-center rounded-xl px-6 text-[13.5px] font-bold cursor-pointer"
        style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
      >
        Browse Products
      </button>
    </div>
  );

  const schedulePanel = (
    <StorefrontSchedulePanel
      mode={mode}
      palette={palette}
      storeSlug={storeSlug}
      etaLabel={etaLabel}
      items={availableLines}
      totalItemCount={quote?.item_count ?? totalCartEntries}
      initialDate={slotDate}
      initialSlotId={selectedSlotId}
      fallbackSlots={liveSlots}
      onBack={() => setScheduleModalOpen(false)}
      onConfirm={({ mode: chosenMode, date, slot }) => {
        if (date && date !== slotDate) {
          onSlotDateChange(date);
        }
        onSelectSlot(chosenMode === "schedule" ? slot : null);
      }}
    />
  );

  // Full-Page Cart Mode (Reference Images 3 & 4 — Schedule switches cleanly in-place!)
  if (mode === "full_page") {
    return (
      <>
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Shopping cart"
          className="fixed inset-0 z-[100] flex flex-col"
          style={{ backgroundColor: palette.canvas, color: palette.text }}
        >
          {scheduleModalOpen ? (
            schedulePanel
          ) : (
            <>
              {headerBar}
              <div className="flex-1 overflow-y-auto">
                <div className="mx-auto max-w-2xl px-3 py-3 pb-6 sm:px-4 sm:py-4 sm:pb-8">
                  {totalCartEntries === 0 ? emptyState : cartBody}
                </div>
              </div>
              {bottomBar}
            </>
          )}
        </div>
        {couponsModal}
      </>
    );
  }

  // Default Slide-Over Drawer Mode (Schedule opens right inside the Cart Drawer panel!)
  return (
    <>
      <div className="fixed inset-0 z-[100] flex justify-end bg-black/55">
        <div
          className="flex-1"
          onClick={() => {
            if (scheduleModalOpen) setScheduleModalOpen(false);
            else onClose();
          }}
        />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Shopping cart"
          className="flex h-full w-full max-w-[484px] flex-col overflow-hidden shadow-2xl"
          style={{ backgroundColor: palette.canvas, color: palette.text }}
        >
          {scheduleModalOpen ? (
            schedulePanel
          ) : (
            <>
              {headerBar}
              <div className="flex-1 overflow-y-auto px-3 py-3 sm:p-4">
                {totalCartEntries === 0 ? emptyState : cartBody}
              </div>
              {bottomBar}
            </>
          )}
        </aside>
      </div>
      {couponsModal}
    </>
  );
}
