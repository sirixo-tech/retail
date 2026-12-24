"use client";

import {
  formatStorefrontCardPrice,
  type StorefrontCurrencyMeta,
} from "./storefront-i18n";

export type PaymentMethodKey = "cod" | "razorpay" | "phonepe" | "paytm" | "stripe" | "wallet";
export type StorefrontThemeVariant = "default" | "technova" | "littlejoy" | "freshmart";

export interface StorefrontCustomer {
  id: string;
  name: string;
  phone: string;
  phone_e164?: string;
  email: string;
  gstin?: string;
  loyalty_points: number;
  google_linked?: boolean;
}

export interface StorefrontAddress {
  id: string;
  label: string;
  recipient_name?: string;
  recipient_phone?: string;
  line1: string;
  line2?: string;
  landmark?: string;
  city?: string;
  state?: string;
  pincode?: string;
  latitude?: number | null;
  longitude?: number | null;
  is_default: boolean;
  full_address: string;
}

export interface StorefrontCoupon {
  id: string;
  code: string;
  kind: "percent" | "fixed";
  value: number; // Whole rupees for fixed; % for percent
  description?: string;
  min_order_paise: number;
  min_order_rupees: number;
  max_discount_paise: number;
  max_discount_rupees: number;
  per_customer_limit?: number | null;
  expires_at?: string | null;
}

export interface DeliveryPromiseInfo {
  mode: "minutes" | "days" | "slot";
  min_minutes?: number;
  max_minutes?: number;
  min_days?: number;
  max_days?: number;
  cutoff_hour?: number;
  exclude_weekends?: boolean;
  badge_label: string;
  summary_label: string;
  delivery_promise_mode?: string;
  estimated_delivery_start_date?: string;
  estimated_delivery_date?: string;
  estimated_delivery_label?: string;
}

export interface CartQuoteLine {
  store_item_id: string;
  name: string;
  image_url?: string;
  unit?: string;
  qty: number;
  size?: string | null;
  color?: string | null;
  note?: string | null;
  unit_price_paise: number;
  mrp_paise: number;
  line_total_paise: number;
  line_mrp_total_paise: number;
  available_qty?: number | null;
}

export interface CartUnavailableLine {
  store_item_id: string;
  name: string;
  image_url?: string;
  unit?: string;
  qty: number;
  reason: string;
  available_qty: number;
}

export interface AppliedPromotionInfo {
  id: string;
  name: string;
  code: string | null;
  promo_type: string;
  discount_paise: number;
  auto_applied: boolean;
}

export interface PromotionFreeItem {
  store_item_id: string;
  name: string;
  qty: number;
  promotion_id: string;
  promotion_name: string;
}

export interface AppliedGiftCardInfo {
  code: string;
  balance_paise: number;
  applied_paise: number;
  remaining_balance_paise: number;
}

export interface StorefrontPublicPromotion {
  id: string;
  name: string;
  code?: string | null;
  promo_type: string;
  auto_applied: boolean;
  buy_scope?: string;
  buy_target_ids?: string[] | null;
  buy_qty?: number;
  get_scope?: string;
  get_target_ids?: string[] | null;
  get_qty?: number;
  get_discount_bps?: number;
  slab_tiers_json?: Array<Record<string, unknown>> | null;
  min_cart_paise?: number;
  max_discount_paise?: number | null;
  days_of_week?: number[] | null;
  start_time?: string | null;
  end_time?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
}

export interface CartQuote {
  available_lines: CartQuoteLine[];
  unavailable_lines: CartUnavailableLine[];
  item_count: number;
  subtotal_paise: number;
  mrp_total_paise: number;
  mrp_savings_paise: number;
  delivery_fee_paise: number;
  standard_delivery_fee_paise: number;
  free_delivery_above_paise: number;
  free_delivery_gap_paise: number;
  packaging_fee_paise: number;
  cgst_pct: number;
  sgst_pct: number;
  cgst_paise: number;
  sgst_paise: number;
  tax_paise: number;
  tax_inclusive: boolean;
  promo_discount_paise?: number;
  applied_promotions?: AppliedPromotionInfo[];
  free_items?: PromotionFreeItem[];
  line_discounts?: Record<string, number>;
  coupon_discount_paise: number;
  applied_coupon: {
    id: string;
    code: string;
    kind: string;
    value: number;
    description?: string;
    discount_paise: number;
  } | null;
  coupon_error: string | null;
  gift_card_discount_paise?: number;
  applied_gift_card?: AppliedGiftCardInfo | null;
  gift_card_error?: string | null;
  loyalty_discount_paise: number;
  loyalty_applied_points: number;
  loyalty_available_points: number;
  loyalty_eligible: boolean;
  discount_paise: number;
  total_savings_paise: number;
  grand_total_paise: number;
  payable_total_paise?: number;
  min_order_paise: number;
  max_order_paise: number;
  meets_min_order: boolean;
  exceeds_max_order: boolean;
  delivery_promise: DeliveryPromiseInfo;
}

export interface StorefrontLoyaltyTier {
  id: string;
  name: string;
  minLifetimePoints: number;
  multiplier: number;
  points_needed?: number;
  progress_pct?: number;
}

export interface StorefrontLoyaltyEntry {
  id: string;
  direction: string;
  points: number;
  note?: string | null;
  channel?: string | null;
  sale_id?: string | null;
  expires_at?: string | null;
  created_at: string;
}

export interface StorefrontLoyaltyProgram {
  enabled?: boolean;
  programName: string;
  earnRupeesPerPoint: number;
  redeemPaisePerPoint: number;
  minOrderToEarnRupees: number;
  minRedeemPoints: number;
  maxRedeemPercent: number;
  maxRedeemRupeesPerOrder: number;
  expiryMonths: number;
  welcomeBonusPoints: number;
  firstOrderBonusPoints: number;
  tiersEnabled: boolean;
  tiers: StorefrontLoyaltyTier[];
  onlineEnabled?: boolean;
  posEnabled?: boolean;
  kioskEnabled?: boolean;
}

export interface StorefrontLoyaltyProfile {
  enabled: boolean;
  enrolled: boolean;
  enrolled_at?: string | null;
  points: number;
  cash_value_paise: number;
  lifetime_earned: number;
  tier: StorefrontLoyaltyTier | null;
  next_tier: StorefrontLoyaltyTier | null;
  program: StorefrontLoyaltyProgram;
  history: StorefrontLoyaltyEntry[];
  wallet_balance_paise: number;
}

export interface StorefrontReturnReasonOption {
  code: string;
  label: string;
}

export interface StorefrontReturnPolicy {
  enabled: boolean;
  returnWindowDays: number;
  allowedRequestTypes: string[];
  allowedRefundMethods: string[];
  eligibleOrderStatuses: string[];
  requirePhotoEvidence: boolean;
  requireCustomerNote: boolean;
  reasons: Array<StorefrontReturnReasonOption | string>;
  policyNotice?: string | null;
  nonReturnableNote?: string | null;
}

export interface StorefrontReturnLine {
  id: string;
  store_item_id: string;
  name_snapshot: string;
  qty_requested: number;
  qty_approved: number;
  unit_price_paise: number;
  line_refund_paise: number;
}

export interface StorefrontReturnRecord {
  id: string;
  rma_number?: string | null;
  return_number?: string | null;
  order_id?: string | null;
  order_number?: string | null;
  request_type?: string | null;
  status: string;
  reason_code?: string | null;
  reason?: string | null;
  customer_notes?: string | null;
  evidence_urls?: string[] | null;
  refund_method?: string | null;
  refund_status?: string | null;
  refund_amount_paise: number;
  refund_reference?: string | null;
  review_notes?: string | null;
  inspected_at?: string | null;
  refunded_at?: string | null;
  created_at: string;
  lines?: StorefrontReturnLine[];
}

export interface StorefrontWalletTransaction {
  id: string;
  direction: string;
  amount_paise: number;
  balance_after_paise: number;
  source?: string | null;
  reference?: string | null;
  note?: string | null;
  created_at: string;
}

export interface StorefrontOrderRecord {
  id: string;
  number: string;
  invoice_number?: string | null;
  token_number?: number | null;
  token_display?: string | null;
  status: string;
  payment_method: string;
  payment_status: string;
  fulfillment: string;
  subtotal_paise: number;
  delivery_fee_paise: number;
  packaging_fee_paise?: number | null;
  discount_paise: number;
  tax_paise?: number | null;
  cgst_paise?: number | null;
  sgst_paise?: number | null;
  igst_paise?: number | null;
  cgst_pct?: number | null;
  sgst_pct?: number | null;
  igst_pct?: number | null;
  tax_inclusive?: boolean | null;
  total_paise: number;
  coupon_code?: string | null;
  address?: string;
  landmark?: string;
  pincode?: string;
  delivery_slot?: string;
  delivery_promise_mode?: string;
  estimated_delivery_start_date?: string | null;
  estimated_delivery_date?: string | null;
  estimated_delivery_label?: string | null;
  estimated_delivery_note?: string | null;
  delivered_at?: string | null;
  updated_at?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_email?: string | null;
  customer_gstin?: string | null;
  buyer_gstin?: string | null;
  gstin?: string | null;
  delivery_otp?: string | null;
  tracking_token?: string;
  delivery_staff_name?: string | null;
  delivery_staff_phone?: string | null;
  delivery_vehicle_type?: string | null;
  delivery_vehicle_number?: string | null;
  driver_lat?: number | null;
  driver_lng?: number | null;
  return_eligibility?: {
    eligible: boolean;
    reason?: string | null;
    expires_at?: string | null;
    days_remaining?: number | null;
  } | null;
  lines: {
    id: string;
    store_item_id: string;
    name: string;
    qty: number;
    unit_price_paise: number;
    line_total_paise: number;
    is_returnable?: boolean;
    return_window_days?: number | null;
    image_url?: string | null;
  }[];
  returns?: StorefrontReturnRecord[];
  created_at: string;
}

export interface GuestDeliveryDetails {
  name: string;
  phone: string;
  email: string;
  address: string;
  landmark: string;
  city: string;
  pincode: string;
  latitude: number | null;
  longitude: number | null;
}

export interface ThemePalette {
  primary: string;
  primaryHover: string;
  primarySoft: string;
  primaryInk: string;
  accent: string;
  success: string;
  successSoft: string;
  surface: string;
  surfaceAlt: string;
  canvas: string;
  border: string;
  text: string;
  muted: string;
  isDark: boolean;
}

export function getThemePalette(variant: StorefrontThemeVariant, darkMode = false): ThemePalette {
  // Blinkit / Instamart-grade dark surface hierarchy: obsidian canvas -> charcoal card -> elevated nested tile
  const base = darkMode
    ? {
        surface: "#171A21",
        surfaceAlt: "#1F242E",
        canvas: "#0E1015",
        border: "#2A303C",
        text: "#F3F5F8",
        muted: "#9BA4B5",
        isDark: true,
      }
    : {
        surface: "#FFFFFF",
        surfaceAlt: "#F3F5F8",
        canvas: "#F5F6F8",
        border: "#E5E7EB",
        text: "#111827",
        muted: "#6B7280",
        isDark: false,
      };

  if (variant === "technova") {
    return {
      ...base,
      primary: darkMode ? "#3B82F6" : "#2563EB",
      primaryHover: darkMode ? "#60A5FA" : "#1D4ED8",
      primarySoft: darkMode ? "#142240" : "#EFF6FF",
      primaryInk: "#FFFFFF",
      accent: darkMode ? "#60A5FA" : "#3B82F6",
      success: darkMode ? "#22C55E" : "#15803D",
      successSoft: darkMode ? "#0F291A" : "#DCFCE7",
    };
  }
  if (variant === "littlejoy") {
    return {
      ...base,
      primary: darkMode ? "#8B5CF6" : "#6D4AFF",
      primaryHover: darkMode ? "#A78BFA" : "#5B38F0",
      primarySoft: darkMode ? "#231942" : "#F3F0FF",
      primaryInk: "#FFFFFF",
      accent: darkMode ? "#A78BFA" : "#7C5CFA",
      success: darkMode ? "#22C55E" : "#15803D",
      successSoft: darkMode ? "#0F291A" : "#DCFCE7",
    };
  }
  if (variant === "freshmart") {
    return {
      ...base,
      primary: darkMode ? "#22C55E" : "#15803D",
      primaryHover: darkMode ? "#4ADE80" : "#166534",
      primarySoft: darkMode ? "#0F291A" : "#ECFDF5",
      primaryInk: darkMode ? "#06150C" : "#FFFFFF",
      accent: darkMode ? "#4ADE80" : "#16A34A",
      success: darkMode ? "#22C55E" : "#15803D",
      successSoft: darkMode ? "#0F291A" : "#DCFCE7",
    };
  }
  // Default theme: Super Admin accessible Orange + Crisp Retail Green
  return {
    ...base,
    primary: darkMode ? "#F26B21" : "#C84A0A",
    primaryHover: darkMode ? "#FF7E38" : "#B13F06",
    primarySoft: darkMode ? "#2C190E" : "#FEF1E8",
    primaryInk: "#FFFFFF",
    accent: darkMode ? "#FF8B47" : "#F26B21",
    success: darkMode ? "#22C55E" : "#15803D",
    successSoft: darkMode ? "#0F291A" : "#DCFCE7",
  };
}

export function formatPaise(
  paise: number,
  currencyOrSymbol: string | Partial<StorefrontCurrencyMeta> = "₹",
): string {
  if (currencyOrSymbol && typeof currencyOrSymbol === "object") {
    return formatStorefrontCardPrice(paise, currencyOrSymbol);
  }
  const symbol = currencyOrSymbol || "₹";
  const rupees = (paise || 0) / 100;
  const isWhole = Math.abs(rupees - Math.round(rupees)) < 0.005;
  const locale = symbol.includes("₹") ? "en-IN" : "en-US";
  const needsSpace = symbol.length > 1 && !symbol.endsWith(" ");
  return `${symbol}${needsSpace ? " " : ""}${rupees.toLocaleString(locale, {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export const ACTIVE_STORE_SLUG_KEY = "selfx_active_store_slug_v1";
export const CUSTOMER_SESSION_STORAGE_KEY = "selfx_customer_session_v3";
export const PENDING_PAYMENT_KEY = "selfx_pending_payment_order_v3";

export function cartKeyForStore(slug: string): string {
  const clean = (slug || "default").trim().toLowerCase();
  return `selfx_storefront_cart_${clean}_v3`;
}

export function saveActiveStoreSlug(slug: string): void {
  if (typeof window === "undefined" || !slug.trim()) return;
  try {
    window.localStorage.setItem(ACTIVE_STORE_SLUG_KEY, slug.trim());
  } catch {
    // ignore
  }
}

export function readActiveStoreSlug(fallback = ""): string {
  if (typeof window === "undefined") return fallback;
  try {
    const stored = window.localStorage.getItem(ACTIVE_STORE_SLUG_KEY);
    if (stored) return stored;
    const cookieMatch = document.cookie
      .split("; ")
      .find((row) => row.startsWith("selfx_host_store_slug="));
    if (cookieMatch) {
      const val = decodeURIComponent(cookieMatch.slice("selfx_host_store_slug=".length)).trim();
      if (val) return val;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function readStoreCart(slug: string): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(cartKeyForStore(slug));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const clean: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          const n = typeof v === "number" ? v : (typeof v === "object" && v && "qty" in v ? Number((v as { qty: unknown }).qty) : 0);
          if (n > 0) clean[k] = n;
        }
        return clean;
      }
    }
    // One-time migration fallback from legacy v2 global cart
    const legacy = window.localStorage.getItem("selfx_storefront_cart_v2");
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (parsed && typeof parsed === "object") {
        const clean: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "number" && v > 0) clean[k] = v;
        }
        return clean;
      }
    }
  } catch {
    // ignore
  }
  return {};
}

export function writeStoreCart(slug: string, cart: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(cart)) {
      if (v > 0) clean[k] = v;
    }
    window.localStorage.setItem(cartKeyForStore(slug), JSON.stringify(clean));
    window.localStorage.setItem("selfx_storefront_cart_v2", JSON.stringify(clean));
  } catch {
    // ignore
  }
}

export interface StoredCustomerSession {
  token: string;
  customer: StorefrontCustomer;
  addresses: StorefrontAddress[];
  slug: string;
}

let memoryCustomerSession: StoredCustomerSession | null = null;

export function readCustomerSession(): StoredCustomerSession | null {
  if (memoryCustomerSession?.token && memoryCustomerSession?.customer) {
    return memoryCustomerSession;
  }
  if (typeof window === "undefined") return null;
  try {
    const rawSession = window.sessionStorage.getItem(CUSTOMER_SESSION_STORAGE_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession) as StoredCustomerSession;
      if (parsed?.token && parsed?.customer) {
        memoryCustomerSession = parsed;
        return parsed;
      }
    }
    // One-time migration from legacy persistent localStorage to tab-scoped sessionStorage
    const legacyRaw = window.localStorage.getItem(CUSTOMER_SESSION_STORAGE_KEY);
    if (!legacyRaw) return null;
    const parsed = JSON.parse(legacyRaw) as StoredCustomerSession;
    window.localStorage.removeItem(CUSTOMER_SESSION_STORAGE_KEY);
    if (!parsed?.token || !parsed?.customer) return null;
    memoryCustomerSession = parsed;
    window.sessionStorage.setItem(CUSTOMER_SESSION_STORAGE_KEY, JSON.stringify(parsed));
    return parsed;
  } catch {
    return null;
  }
}

export function writeCustomerSession(session: StoredCustomerSession | null): void {
  memoryCustomerSession = session;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CUSTOMER_SESSION_STORAGE_KEY);
    if (!session) {
      window.sessionStorage.removeItem(CUSTOMER_SESSION_STORAGE_KEY);
      window.localStorage.removeItem("selfx_storefront_customer_v2");
      window.localStorage.removeItem("selfx_storefront_saved_addresses_v2");
      return;
    }
    window.sessionStorage.setItem(CUSTOMER_SESSION_STORAGE_KEY, JSON.stringify(session));
    // Keep non-sensitive profile metadata hydrated for components without persisting bearer tokens in localStorage
    window.localStorage.setItem(
      "selfx_storefront_customer_v2",
      JSON.stringify({
        name: session.customer.name,
        phone: session.customer.phone,
        email: session.customer.email,
        verifiedSignIn: true,
        googleLinked: Boolean(session.customer.google_linked),
      }),
    );
  } catch {
    // ignore
  }
}

export interface PendingPaymentRecord {
  orderId: string;
  orderNumber: string;
  storeSlug: string;
  provider: PaymentMethodKey;
  totalPaise: number;
  trackingToken: string;
  qrString?: string | null;
  appUrl?: string | null;
  createdAt: number;
}

export function readPendingPayment(): PendingPaymentRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PENDING_PAYMENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingPaymentRecord;
    // Expire client cache after 20 minutes
    if (!parsed?.orderId || Date.now() - (parsed.createdAt || 0) > 20 * 60 * 1000) {
      window.localStorage.removeItem(PENDING_PAYMENT_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writePendingPayment(rec: PendingPaymentRecord | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!rec) {
      window.localStorage.removeItem(PENDING_PAYMENT_KEY);
      window.localStorage.removeItem("selfx_pending_payment_order");
      return;
    }
    window.localStorage.setItem(PENDING_PAYMENT_KEY, JSON.stringify(rec));
  } catch {
    // ignore
  }
}

export function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  try {
    const row = document.cookie
      .split("; ")
      .find((entry) => entry.startsWith("XSRF-TOKEN="));
    return row ? decodeURIComponent(row.slice("XSRF-TOKEN=".length)) : "";
  } catch {
    return "";
  }
}

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(extra ?? {}),
  };
  const session = readCustomerSession();
  if (session?.token) {
    headers["Authorization"] = `Bearer ${session.token}`;
    headers["X-Customer-Session-Token"] = session.token;
  }
  const xsrf = readXsrfToken();
  if (xsrf && !headers["X-XSRF-TOKEN"]) {
    headers["X-XSRF-TOKEN"] = xsrf;
  }
  return headers;
}

export function makeIdempotencyKey(prefix = "chk"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function fetchCustomerMe(slug: string): Promise<{
  customer: StorefrontCustomer;
  addresses: StorefrontAddress[];
  loyalty?: Partial<StorefrontLoyaltyProfile> & {
    enabled: boolean;
    points: number;
    earn_rupees_per_point?: number;
    redeem_paise_per_point?: number;
    min_redeem_points?: number;
    max_redeem_percent?: number;
  };
  returns_policy?: StorefrontReturnPolicy | null;
  wallet_balance_paise?: number;
} | null> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/me`, {
    credentials: "include",
    headers: authHeaders(),
  });
  if (res.status === 401) {
    writeCustomerSession(null);
    return null;
  }
  if (!res.ok) return null;
  const body = await res.json();
  return body?.data ?? null;
}

export async function fetchPublicCoupons(slug: string): Promise<StorefrontCoupon[]> {
  try {
    const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/coupons`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const body = await res.json();
    return Array.isArray(body?.data?.coupons) ? body.data.coupons : [];
  } catch {
    return [];
  }
}

export async function fetchCartQuote(
  slug: string,
  payload: {
    lines: { store_item_id: string; qty: number; size?: string | null; color?: string | null; note?: string | null }[];
    coupon_code?: string | null;
    gift_card_code?: string | null;
    gift_card_pin?: string | null;
    loyalty_points?: number;
    delivery_slot_date?: string | null;
    delivery_slot_label?: string | null;
  },
): Promise<CartQuote | null> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/cart/quote`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  const body = await res.json();
  return body?.data ?? null;
}

export async function createSavedAddress(
  slug: string,
  payload: Partial<StorefrontAddress> & { line1: string },
): Promise<{ address: StorefrontAddress; addresses: StorefrontAddress[] }> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/addresses`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || "Failed to save address.");
  }
  return body.data;
}

export async function updateSavedAddress(
  slug: string,
  id: string,
  payload: Partial<StorefrontAddress>,
): Promise<{ address: StorefrontAddress; addresses: StorefrontAddress[] }> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/addresses/${encodeURIComponent(id)}`, {
    method: "PUT",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || "Failed to update address.");
  }
  return body.data;
}

export async function deleteSavedAddress(
  slug: string,
  id: string,
): Promise<{ deleted: boolean; addresses: StorefrontAddress[] }> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/addresses/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
    headers: authHeaders(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || "Failed to delete address.");
  }
  return body.data;
}

export async function cancelUnpaidOrderPayment(
  slug: string,
  orderId: string,
  trackingToken: string,
  reason = "Payment cancelled by customer",
): Promise<void> {
  try {
    await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}/cancel-payment`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders({
        "Content-Type": "application/json",
        ...(trackingToken ? { "X-Order-Tracking-Token": trackingToken } : {}),
      }),
      body: JSON.stringify({ tracking_token: trackingToken, reason }),
    });
  } catch {
    // non-blocking cleanup
  }
}

export async function logoutStorefrontCustomer(slug: string, all = false): Promise<void> {
  try {
    await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/logout`, {
      method: "POST",
      credentials: "include",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ all }),
    });
  } catch {
    // ignore
  } finally {
    writeCustomerSession(null);
  }
}

export const DEFAULT_RETURN_REASONS: StorefrontReturnReasonOption[] = [
  { code: "damaged_item", label: "Damaged / Defective Item" },
  { code: "wrong_item", label: "Wrong Item Delivered" },
  { code: "expired_or_stale", label: "Expired or Quality Issue" },
  { code: "size_fit_issue", label: "Size / Fit Issue" },
  { code: "missing_parts", label: "Missing Item or Accessories" },
  { code: "other", label: "Other Reason" },
];

export const RETURN_REQUEST_TYPE_LABELS: Record<string, string> = {
  return_refund: "Return & Refund",
  refund_only: "Refund Only",
  replacement: "Replacement",
};

export const RETURN_REFUND_METHOD_LABELS: Record<string, string> = {
  original_gateway: "Original Payment Gateway",
  store_credit_khata: "Store Wallet Credit",
  store_wallet: "Store Wallet Credit",
  wallet: "Store Wallet Credit",
  upi: "UPI Refund",
  bank_transfer: "Bank Transfer",
  cash: "Cash Refund",
};

function normalizeLoyaltyTier(raw: any): StorefrontLoyaltyTier | null {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name || "").trim();
  if (!name) return null;
  return {
    id: String(raw.id || name.toLowerCase().replace(/\s+/g, "_")),
    name,
    minLifetimePoints: Number(raw.minLifetimePoints ?? raw.min_lifetime_points ?? 0),
    multiplier: Number(raw.multiplier ?? 1),
    points_needed:
      raw.points_needed !== undefined
        ? Number(raw.points_needed)
        : raw.pointsNeeded !== undefined
          ? Number(raw.pointsNeeded)
          : undefined,
    progress_pct:
      raw.progress_pct !== undefined
        ? Number(raw.progress_pct)
        : raw.progressPct !== undefined
          ? Number(raw.progressPct)
          : undefined,
  };
}

export function normalizeLoyaltyProfile(
  raw: any,
  fallbackProgram?: any,
  storeName?: string,
): StorefrontLoyaltyProfile | null {
  if (!raw && !fallbackProgram) return null;
  const p = {
    ...(fallbackProgram && typeof fallbackProgram === "object" ? fallbackProgram : {}),
    ...(raw?.program && typeof raw.program === "object" ? raw.program : {}),
  };
  const enabled =
    raw?.enabled !== undefined
      ? Boolean(raw.enabled)
      : Boolean(p.enabled === true && p.onlineEnabled !== false);
  const earnRupeesPerPoint = Math.max(
    1,
    Number(p.earnRupeesPerPoint ?? p.earn_rupees_per_point ?? raw?.earn_rupees_per_point ?? 100),
  );
  const redeemPaisePerPoint = Math.max(
    1,
    Number(p.redeemPaisePerPoint ?? p.redeem_paise_per_point ?? raw?.redeem_paise_per_point ?? 100),
  );
  const points = Math.max(0, Number(raw?.points ?? 0));
  const rawTiers = Array.isArray(p.tiers) ? p.tiers : [];
  const tiers = rawTiers
    .map((t: any) => normalizeLoyaltyTier(t))
    .filter((t: StorefrontLoyaltyTier | null): t is StorefrontLoyaltyTier => Boolean(t))
    .sort((a: StorefrontLoyaltyTier, b: StorefrontLoyaltyTier) => a.minLifetimePoints - b.minLifetimePoints);

  const historyRaw = Array.isArray(raw?.history) ? raw.history : [];
  const history: StorefrontLoyaltyEntry[] = historyRaw.map((h: any, idx: number) => ({
    id: String(h?.id || `le-${idx}`),
    direction: String(h?.direction || "earn"),
    points: Number(h?.points ?? 0),
    note: h?.note ?? null,
    channel: h?.channel ?? null,
    sale_id: h?.sale_id ?? null,
    expires_at: h?.expires_at ?? null,
    created_at: String(h?.created_at || new Date().toISOString()),
  }));

  return {
    enabled,
    enrolled: Boolean(raw?.enrolled ?? false),
    enrolled_at: raw?.enrolled_at ?? null,
    points,
    cash_value_paise:
      raw?.cash_value_paise !== undefined
        ? Number(raw.cash_value_paise)
        : Math.round(points * redeemPaisePerPoint),
    lifetime_earned: Math.max(0, Number(raw?.lifetime_earned ?? 0)),
    tier: normalizeLoyaltyTier(raw?.tier),
    next_tier: normalizeLoyaltyTier(raw?.next_tier),
    program: {
      enabled,
      programName: String(
        p.programName || p.program_name || (storeName ? `${storeName} Rewards` : "Store Rewards"),
      ).trim(),
      earnRupeesPerPoint,
      redeemPaisePerPoint,
      minOrderToEarnRupees: Math.max(0, Number(p.minOrderToEarnRupees ?? p.min_order_to_earn_rupees ?? 0)),
      minRedeemPoints: Math.max(0, Number(p.minRedeemPoints ?? p.min_redeem_points ?? raw?.min_redeem_points ?? 0)),
      maxRedeemPercent: Math.max(
        0,
        Number(p.maxRedeemPercent ?? p.max_redeem_percent ?? raw?.max_redeem_percent ?? 25),
      ),
      maxRedeemRupeesPerOrder: Math.max(
        0,
        Number(p.maxRedeemRupeesPerOrder ?? p.max_redeem_rupees_per_order ?? 0),
      ),
      expiryMonths: Math.max(0, Number(p.expiryMonths ?? p.expiry_months ?? 0)),
      welcomeBonusPoints: Math.max(0, Number(p.welcomeBonusPoints ?? p.welcome_bonus_points ?? 0)),
      firstOrderBonusPoints: Math.max(0, Number(p.firstOrderBonusPoints ?? p.first_order_bonus_points ?? 0)),
      tiersEnabled: Boolean(p.tiersEnabled ?? p.tiers_enabled ?? tiers.length > 0),
      tiers,
      onlineEnabled: p.onlineEnabled ?? true,
      posEnabled: p.posEnabled ?? true,
      kioskEnabled: p.kioskEnabled ?? true,
    },
    history,
    wallet_balance_paise: Math.max(0, Number(raw?.wallet_balance_paise ?? 0)),
  };
}

export function normalizeReturnPolicy(raw: any): StorefrontReturnPolicy {
  const src = raw && typeof raw === "object" ? raw : {};
  const enabled = src.enabled === true;
  const rawTypes = Array.isArray(src.allowedRequestTypes ?? src.allowed_request_types)
    ? (src.allowedRequestTypes ?? src.allowed_request_types).map(String).filter(Boolean)
    : ["return_refund", "refund_only", "replacement"];
  const rawMethods: string[] = Array.isArray(src.allowedRefundMethods ?? src.allowed_refund_methods)
    ? Array.from(
        new Set<string>(
          (src.allowedRefundMethods ?? src.allowed_refund_methods)
            .map((m: unknown) => {
              const s = String(m || "").trim();
              return s === "store_credit_khata" ? "store_wallet" : s;
            })
            .filter((s: string) => Boolean(s)),
        ),
      )
    : ["original_gateway", "store_wallet", "upi"];
  const rawStatuses = Array.isArray(src.eligibleOrderStatuses ?? src.eligible_order_statuses)
    ? (src.eligibleOrderStatuses ?? src.eligible_order_statuses)
        .map((s: any) => String(s || "").toLowerCase())
        .filter((s: string) => Boolean(s) && s !== "ready")
    : ["delivered", "picked_up", "completed"];

  return {
    enabled,
    returnWindowDays: Math.max(1, Number(src.returnWindowDays ?? src.return_window_days ?? 7)),
    allowedRequestTypes: rawTypes.length > 0 ? rawTypes : ["return_refund"],
    allowedRefundMethods: rawMethods.length > 0 ? rawMethods : ["store_wallet", "upi"],
    eligibleOrderStatuses: rawStatuses.length > 0 ? rawStatuses : ["delivered", "picked_up", "completed"],
    requirePhotoEvidence: Boolean(src.requirePhotoEvidence ?? src.require_photo_evidence ?? false),
    requireCustomerNote: Boolean(src.requireCustomerNote ?? src.require_customer_note ?? false),
    reasons: Array.isArray(src.reasons) && src.reasons.length > 0 ? src.reasons : DEFAULT_RETURN_REASONS,
    policyNotice: src.policyNotice ?? src.policy_notice ?? null,
    nonReturnableNote: src.nonReturnableNote ?? src.non_returnable_note ?? null,
  };
}

export function normalizeReturnReasons(
  reasons: StorefrontReturnPolicy["reasons"] | undefined,
): StorefrontReturnReasonOption[] {
  if (!Array.isArray(reasons) || reasons.length === 0) return DEFAULT_RETURN_REASONS;
  return reasons
    .map((r) => {
      if (typeof r === "string") {
        const clean = r.trim();
        if (!clean) return null;
        const matched = DEFAULT_RETURN_REASONS.find((d) => d.code === clean);
        if (matched) return matched;
        const code = clean.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "other";
        return { code, label: clean };
      }
      if (r && typeof r === "object" && (r.code || r.label)) {
        const label = String(r.label || r.code).trim();
        const code = String(r.code || label.toLowerCase().replace(/[^a-z0-9]+/g, "_")).trim();
        return { code, label };
      }
      return null;
    })
    .filter((x): x is StorefrontReturnReasonOption => Boolean(x));
}

export function normalizeReturnRecord(raw: any): StorefrontReturnRecord {
  let evidence: string[] = [];
  if (Array.isArray(raw?.evidence_urls)) {
    evidence = raw.evidence_urls.map(String).filter(Boolean);
  } else if (typeof raw?.evidence_urls === "string" && raw.evidence_urls.trim()) {
    try {
      const parsed = JSON.parse(raw.evidence_urls);
      if (Array.isArray(parsed)) evidence = parsed.map(String).filter(Boolean);
    } catch {
      // ignore
    }
  }
  const lines: StorefrontReturnLine[] = Array.isArray(raw?.lines)
    ? raw.lines.map((l: any, idx: number) => ({
        id: String(l?.id || `rl-${idx}`),
        store_item_id: String(l?.store_item_id || ""),
        name_snapshot: String(l?.name_snapshot || l?.name || "Item"),
        qty_requested: Number(l?.qty_requested ?? l?.qty ?? 0),
        qty_approved: Number(l?.qty_approved ?? l?.qty_requested ?? l?.qty ?? 0),
        unit_price_paise: Number(l?.unit_price_paise ?? 0),
        line_refund_paise: Number(l?.line_refund_paise ?? 0),
      }))
    : [];

  return {
    id: String(raw?.id || ""),
    rma_number: raw?.rma_number ?? raw?.return_number ?? null,
    return_number: raw?.return_number ?? raw?.rma_number ?? null,
    order_id: raw?.order_id ?? null,
    order_number: raw?.order_number ?? null,
    request_type: raw?.request_type ?? "return_refund",
    status: String(raw?.status || "requested"),
    reason_code: raw?.reason_code ?? raw?.reason ?? null,
    reason: raw?.reason ?? raw?.reason_code ?? null,
    customer_notes: raw?.customer_notes ?? null,
    evidence_urls: evidence,
    refund_method: raw?.refund_method ?? null,
    refund_status: raw?.refund_status ?? null,
    refund_amount_paise: Number(raw?.refund_amount_paise ?? 0),
    refund_reference: raw?.refund_reference ?? null,
    review_notes: raw?.review_notes ?? null,
    inspected_at: raw?.inspected_at ?? null,
    refunded_at: raw?.refunded_at ?? null,
    created_at: String(raw?.created_at || new Date().toISOString()),
    lines,
  };
}

export function getReturnStatusMeta(
  status: string,
  isDark = false,
): {
  label: string;
  sublabel: string;
  bg: string;
  text: string;
  border: string;
} {
  const s = String(status || "requested").toLowerCase();
  if (s === "requested" || s === "pending") {
    return {
      label: "Pending Store Review",
      sublabel: "Waiting for store approval",
      bg: isDark ? "#2D210B" : "#FEF3C7",
      text: isDark ? "#FCD34D" : "#92400E",
      border: isDark ? "#5C4212" : "#FDE68A",
    };
  }
  if (s === "approved") {
    return {
      label: "Approved by Store",
      sublabel: "Return approved · awaiting inspection/pickup",
      bg: isDark ? "#1E1B4B" : "#E0E7FF",
      text: isDark ? "#A5B4FC" : "#3730A3",
      border: isDark ? "#3730A3" : "#C7D2FE",
    };
  }
  if (s === "inspected") {
    return {
      label: "Inspected · Refund Processing",
      sublabel: "Items verified · refund in progress",
      bg: isDark ? "#102340" : "#DBEAFE",
      text: isDark ? "#93C5FD" : "#1D4ED8",
      border: isDark ? "#1E40AF" : "#BFDBFE",
    };
  }
  if (s === "refunded") {
    return {
      label: "Refunded",
      sublabel: "Refund completed",
      bg: isDark ? "#0F291A" : "#DCFCE7",
      text: isDark ? "#4ADE80" : "#15803D",
      border: isDark ? "#166534" : "#BBF7D0",
    };
  }
  if (s === "closed" || s === "completed") {
    return {
      label: "Completed",
      sublabel: "Return request completed",
      bg: isDark ? "#0F291A" : "#DCFCE7",
      text: isDark ? "#4ADE80" : "#15803D",
      border: isDark ? "#166534" : "#BBF7D0",
    };
  }
  if (s === "rejected" || s === "declined") {
    return {
      label: "Request Declined",
      sublabel: "Declined by store",
      bg: isDark ? "#33121B" : "#FFE4E6",
      text: isDark ? "#FDA4AF" : "#BE123C",
      border: isDark ? "#7F1D1D" : "#FECDD3",
    };
  }
  return {
    label: s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    sublabel: "",
    bg: isDark ? "#1F242E" : "#F3F4F6",
    text: isDark ? "#CBD5E1" : "#374151",
    border: isDark ? "#2A303C" : "#E5E7EB",
  };
}

export function mergeOrderReturns(
  ord: StorefrontOrderRecord,
  allCustomerReturns: StorefrontReturnRecord[] = [],
): StorefrontReturnRecord[] {
  const byId = new Map<string, StorefrontReturnRecord>();
  for (const r of ord.returns || []) {
    const norm = normalizeReturnRecord(r);
    if (norm.id) byId.set(norm.id, norm);
  }
  for (const r of allCustomerReturns) {
    if (
      (r.order_id && r.order_id === ord.id) ||
      (r.order_number && r.order_number === ord.number)
    ) {
      const norm = normalizeReturnRecord(r);
      if (norm.id) byId.set(norm.id, norm);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
}

export type StorefrontOrderLine = StorefrontOrderRecord["lines"][number];

export interface ReturnLineStatus {
  storeItemId: string;
  eligible: boolean;
  isReturnable: boolean;
  windowExpired: boolean;
  alreadyRequested: boolean;
  effectiveWindowDays: number;
  hasCustomWindow: boolean;
  expiresAtMs: number | null;
  orderedQty: number;
  alreadyRequestedQty: number;
  remainingQty: number;
  reason: string | null;
}

export function getReturnLineStatus(
  line: StorefrontOrderLine,
  order: StorefrontOrderRecord,
  policy?: StorefrontReturnPolicy | null,
  alreadyRequestedQty = 0,
): ReturnLineStatus {
  const storeItemId = String(line.store_item_id || line.id || "");
  const storeWindow =
    policy && Number.isFinite(Number(policy.returnWindowDays)) && Number(policy.returnWindowDays) > 0
      ? Math.max(1, Math.min(90, Math.round(Number(policy.returnWindowDays))))
      : null;
  const rawCustomWindow =
    line.return_window_days !== null &&
    line.return_window_days !== undefined &&
    Number.isFinite(Number(line.return_window_days)) &&
    Number(line.return_window_days) > 0
      ? Math.max(1, Math.min(90, Math.round(Number(line.return_window_days))))
      : null;
  const effectiveWindowDays = rawCustomWindow ?? storeWindow ?? 7;
  const hasCustomWindow =
    rawCustomWindow !== null && storeWindow !== null && rawCustomWindow !== storeWindow;

  const orderedQty = Math.max(0, Number(line.qty || 0));
  const usedQty = Math.max(0, Number(alreadyRequestedQty || 0));
  const rawRemainingQty = Math.max(0, orderedQty - usedQty);

  const refStr = order.delivered_at || order.updated_at || order.created_at;
  const refMs = refStr ? new Date(refStr).getTime() : NaN;
  const expiresAtMs = Number.isFinite(refMs)
    ? refMs + effectiveWindowDays * 24 * 60 * 60 * 1000
    : null;

  if (line.is_returnable === false) {
    return {
      storeItemId,
      eligible: false,
      isReturnable: false,
      windowExpired: false,
      alreadyRequested: false,
      effectiveWindowDays,
      hasCustomWindow: false,
      expiresAtMs: null,
      orderedQty,
      alreadyRequestedQty: usedQty,
      remainingQty: 0,
      reason: "Not eligible for return or refund",
    };
  }

  const shouldCheckWindow = rawCustomWindow !== null || storeWindow !== null;
  const windowExpired = shouldCheckWindow && expiresAtMs !== null && Date.now() > expiresAtMs;
  if (windowExpired) {
    return {
      storeItemId,
      eligible: false,
      isReturnable: true,
      windowExpired: true,
      alreadyRequested: usedQty >= orderedQty && orderedQty > 0,
      effectiveWindowDays,
      hasCustomWindow,
      expiresAtMs,
      orderedQty,
      alreadyRequestedQty: usedQty,
      remainingQty: 0,
      reason: `Return window expired (${effectiveWindowDays}d)`,
    };
  }

  if (rawRemainingQty <= 0) {
    return {
      storeItemId,
      eligible: false,
      isReturnable: true,
      windowExpired: false,
      alreadyRequested: usedQty > 0,
      effectiveWindowDays,
      hasCustomWindow,
      expiresAtMs,
      orderedQty,
      alreadyRequestedQty: usedQty,
      remainingQty: 0,
      reason: usedQty > 0 ? "Already requested" : "No quantity remaining",
    };
  }

  return {
    storeItemId,
    eligible: true,
    isReturnable: true,
    windowExpired: false,
    alreadyRequested: false,
    effectiveWindowDays,
    hasCustomWindow,
    expiresAtMs,
    orderedQty,
    alreadyRequestedQty: usedQty,
    remainingQty: rawRemainingQty,
    reason: null,
  };
}

export function getEligibleReturnLinesForOrder(
  ord: StorefrontOrderRecord,
  allCustomerReturns: StorefrontReturnRecord[] = [],
  policy?: StorefrontReturnPolicy | null,
): {
  hasReturnableQty: boolean;
  remainingByItemId: Record<string, number>;
  alreadyRequestedByItemId: Record<string, number>;
  lineStatusByItemId: Record<string, ReturnLineStatus>;
} {
  const mergedReturns = mergeOrderReturns(ord, allCustomerReturns);
  const activeReturns = mergedReturns.filter(
    (r) => !["rejected", "declined", "cancelled"].includes(String(r.status || "").toLowerCase()),
  );
  const alreadyRequestedByItemId: Record<string, number> = {};
  let hasActiveRmaWithoutLineDetails = false;

  for (const r of activeReturns) {
    if (Array.isArray(r.lines) && r.lines.length > 0) {
      for (const ln of r.lines) {
        const sid = String(ln.store_item_id || "");
        if (!sid) continue;
        alreadyRequestedByItemId[sid] = (alreadyRequestedByItemId[sid] || 0) + Number(ln.qty_requested || 0);
      }
    } else {
      hasActiveRmaWithoutLineDetails = true;
    }
  }

  const remainingByItemId: Record<string, number> = {};
  const lineStatusByItemId: Record<string, ReturnLineStatus> = {};
  let hasReturnableQty = false;
  for (const ln of ord.lines || []) {
    const sid = String(ln.store_item_id || ln.id || "");
    if (!sid) continue;
    const used = Math.max(0, Number(alreadyRequestedByItemId[sid] || 0));
    const status = getReturnLineStatus(ln, ord, policy, used);
    lineStatusByItemId[sid] = status;
    remainingByItemId[sid] = status.remainingQty;
    if (status.eligible && status.remainingQty > 0) hasReturnableQty = true;
  }

  // If order has an active RMA with no line breakdown and full order total requested, avoid duplicate button
  if (hasActiveRmaWithoutLineDetails && activeReturns.some((r) => r.refund_amount_paise >= (ord.total_paise || 0) && (ord.total_paise || 0) > 0)) {
    hasReturnableQty = false;
  }

  return { hasReturnableQty, remainingByItemId, alreadyRequestedByItemId, lineStatusByItemId };
}

export function canOrderRequestReturn(
  ord: StorefrontOrderRecord,
  policy: StorefrontReturnPolicy,
  allCustomerReturns: StorefrontReturnRecord[] = [],
): boolean {
  if (!policy.enabled) return false;
  if (ord.return_eligibility?.eligible === false) return false;
  const statusLower = String(ord.status || "").toLowerCase();
  const allowedStatuses = policy.eligibleOrderStatuses
    .map((s) => s.toLowerCase())
    .filter((s) => s !== "ready");
  if (!allowedStatuses.includes(statusLower)) return false;
  if (!Array.isArray(ord.lines) || ord.lines.length === 0) return false;

  const { hasReturnableQty } = getEligibleReturnLinesForOrder(ord, allCustomerReturns, policy);
  return hasReturnableQty;
}

export function formatReturnReasonLabel(
  reasonCode: string | null | undefined,
  policyReasons?: StorefrontReturnPolicy["reasons"],
): string {
  const raw = String(reasonCode || "").trim();
  if (!raw) return "Return Request";
  const all = [...normalizeReturnReasons(policyReasons), ...DEFAULT_RETURN_REASONS];
  const hit = all.find((r) => r.code === raw || r.label.toLowerCase() === raw.toLowerCase());
  if (hit) return hit.label;
  return raw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function fetchCustomerLoyalty(
  slug: string,
  fallbackProgram?: any,
  storeName?: string,
): Promise<StorefrontLoyaltyProfile | null> {
  try {
    const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/loyalty`, {
      credentials: "include",
      headers: authHeaders(),
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const data = body?.data?.loyalty ?? body?.data ?? null;
    return normalizeLoyaltyProfile(data, fallbackProgram, storeName);
  } catch {
    return null;
  }
}

export async function joinCustomerLoyalty(
  slug: string,
  fallbackProgram?: any,
  storeName?: string,
): Promise<{ profile: StorefrontLoyaltyProfile; bonus_awarded: number; message: string }> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/loyalty/join`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not join the loyalty program.");
  }
  const rawProfile = body?.data?.loyalty ?? body?.data ?? {};
  const profile = normalizeLoyaltyProfile({ ...rawProfile, enrolled: true }, fallbackProgram, storeName);
  if (!profile) {
    throw new Error("Unexpected response from loyalty enrollment.");
  }
  const bonusAwarded = Number(
    body?.data?.welcome_bonus_awarded ??
      body?.data?.bonus_points ??
      body?.data?.bonus_awarded ??
      profile.program.welcomeBonusPoints ??
      0,
  );
  const message =
    String(body?.data?.message || "").trim() ||
    (bonusAwarded > 0
      ? `Welcome to ${profile.program.programName}! +${bonusAwarded} bonus points added.`
      : `Welcome to ${profile.program.programName}! You're now enrolled.`);
  return { profile, bonus_awarded: bonusAwarded, message };
}

export async function fetchCustomerWallet(slug: string): Promise<{
  wallet_balance_paise: number;
  transactions: StorefrontWalletTransaction[];
} | null> {
  try {
    const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/wallet`, {
      credentials: "include",
      headers: authHeaders(),
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const data = body?.data ?? {};
    const rawTxns = Array.isArray(data.transactions)
      ? data.transactions
      : Array.isArray(data.wallet_transactions)
        ? data.wallet_transactions
        : Array.isArray(data.entries)
          ? data.entries
          : [];
    const transactions: StorefrontWalletTransaction[] = rawTxns.map((t: any, idx: number) => ({
      id: String(t?.id || `wt-${idx}`),
      direction: String(t?.direction || "credit"),
      amount_paise: Math.abs(Number(t?.amount_paise ?? 0)),
      balance_after_paise: Number(t?.balance_after_paise ?? 0),
      source: t?.source ?? null,
      reference: t?.reference ?? null,
      note: t?.note ?? null,
      created_at: String(t?.created_at || new Date().toISOString()),
    }));
    return {
      wallet_balance_paise: Math.max(0, Number(data.wallet_balance_paise ?? data.balance_paise ?? 0)),
      transactions,
    };
  } catch {
    return null;
  }
}

export async function fetchCustomerReturns(
  slug: string,
  phone?: string,
): Promise<StorefrontReturnRecord[]> {
  try {
    const cleanPhone = (phone || "").replace(/\D/g, "").slice(-10);
    const qs = cleanPhone.length >= 6 ? `?phone=${encodeURIComponent(cleanPhone)}` : "";
    const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/returns${qs}`, {
      credentials: "include",
      headers: authHeaders(),
    });
    if (!res.ok) return [];
    const body = await res.json().catch(() => null);
    const rows = Array.isArray(body?.data?.returns)
      ? body.data.returns
      : Array.isArray(body?.data)
        ? body.data
        : [];
    return rows.map((r: any) => normalizeReturnRecord(r));
  } catch {
    return [];
  }
}

export async function uploadReturnEvidence(
  slug: string,
  file: File,
): Promise<{ url: string; path?: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/returns/evidence`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders(),
    body: form,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Failed to upload photo evidence.");
  }
  const url = String(body?.data?.url || body?.data?.evidence_url || body?.data?.path || "").trim();
  if (!url) {
    throw new Error("Server did not return an uploaded photo URL.");
  }
  return { url, path: body?.data?.path };
}

export interface SubmitOrderReturnPayload {
  phone?: string;
  request_type?: string;
  reason_code: string;
  refund_method?: string;
  customer_notes?: string;
  evidence_urls?: string[];
  lines: { store_item_id: string; qty: number }[];
}

export async function submitOrderReturnRequest(
  slug: string,
  orderIdentifier: string,
  payload: SubmitOrderReturnPayload,
): Promise<{ return: StorefrontReturnRecord; lines: StorefrontReturnLine[] }> {
  const res = await fetch(
    `/api/v1/public/stores/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderIdentifier)}/returns`,
    {
      method: "POST",
      credentials: "include",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not submit return request.");
  }
  const rawReturn = body?.data?.return ?? body?.data ?? {};
  const rawLines = Array.isArray(body?.data?.lines) ? body.data.lines : rawReturn?.lines ?? [];
  const normalized = normalizeReturnRecord({ ...rawReturn, lines: rawLines });
  return {
    return: normalized,
    lines: normalized.lines ?? [],
  };
}


// ============================================================================
// Wave 3-B: Product Master Specs, Promotions, Gift Cards, Reviews, Subscriptions & Wallet Top-Up
// ============================================================================

export interface ProductMasterSpecRow {
  key: string;
  label: string;
  value: string;
}

function formatMasterSpecText(raw: unknown, humanizeSlug = false): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : "";
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (!humanizeSlug) return trimmed;
  if (/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(trimmed)) {
    return trimmed
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return trimmed;
}

export function extractProductMasterSpecs(
  product: Record<string, any> | null | undefined,
  details?: Record<string, any> | null,
): ProductMasterSpecRow[] {
  if (!product) return [];
  const d = details && typeof details === "object" ? details : {};
  const rows: ProductMasterSpecRow[] = [];
  const seen = new Set<string>();

  const push = (key: string, label: string, value: string) => {
    const clean = value.trim();
    if (!clean || seen.has(key)) return;
    seen.add(key);
    rows.push({ key, label, value: clean });
  };

  const packSize = formatMasterSpecText(
    product.pack_size ?? d.pack_size ?? d.net_weight ?? d.weight,
  );
  push("pack_size", "Pack Size", packSize);

  const packConfigUnits = formatMasterSpecText(
    product.pack_config_units ?? d.pack_config_units,
  );
  push("pack_config_units", "Pack Configuration", packConfigUnits);

  const packagingType = formatMasterSpecText(
    product.packaging_type ?? d.packaging_type,
    true,
  );
  push("packaging_type", "Packaging Type", packagingType);

  const productForm = formatMasterSpecText(
    product.product_form ?? d.product_form,
    true,
  );
  push("product_form", "Product Form", productForm);

  const sellingFormat = formatMasterSpecText(
    product.selling_format ?? d.selling_format,
    true,
  );
  push("selling_format", "Selling Format", sellingFormat);

  const slVal = product.shelf_life_value ?? d.shelf_life_value;
  const slUnit = formatMasterSpecText(product.shelf_life_unit ?? d.shelf_life_unit, true);
  const slNum = typeof slVal === "number" ? slVal : Number(slVal);
  const shelfLife =
    formatMasterSpecText(product.shelf_life ?? d.shelf_life) ||
    (Number.isFinite(slNum) && slNum > 0 && slUnit ? `${slNum} ${slUnit}` : "") ||
    formatMasterSpecText(d.best_before ?? d.expiry_info);
  push("shelf_life", "Shelf Life", shelfLife);

  const storageType = formatMasterSpecText(
    product.storage_type ?? d.storage_type ?? d.storage_instructions ?? d.storage,
    true,
  );
  push("storage_type", "Storage", storageType);

  const fssai = formatMasterSpecText(
    product.fssai_license_no ?? d.fssai_license_no ?? d.fssai ?? d.fssai_license,
  );
  push("fssai_license_no", "FSSAI License", fssai);

  const manufacturer = formatMasterSpecText(
    product.manufacturer ?? d.manufacturer,
  );
  push("manufacturer", "Manufacturer", manufacturer);

  return rows;
}

export async function fetchPublicPromotions(slug: string): Promise<StorefrontPublicPromotion[]> {
  if (!slug.trim()) return [];
  try {
    const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/promotions`, {
      credentials: "include",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return [];
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.data?.promotions) ? body.data.promotions : [];
  } catch {
    return [];
  }
}

export type GiftCardLookupResult =
  | {
      valid: true;
      code: string;
      status: string;
      balance_paise: number;
      expires_at: string | null;
    }
  | {
      valid: false;
      error: string;
      requires_pin?: boolean;
    };

export async function lookupStorefrontGiftCard(
  slug: string,
  code: string,
  pin?: string,
): Promise<GiftCardLookupResult> {
  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) {
    return { valid: false, error: "Please enter a gift card code." };
  }
  const cleanPin = pin?.trim() || undefined;
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/gift-cards/lookup`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ code: cleanCode, ...(cleanPin ? { pin: cleanPin } : {}) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      valid: false,
      error: body?.error?.message || body?.message || "Invalid or expired gift card.",
      requires_pin: Boolean(
        body?.error?.details?.requires_pin ??
          body?.details?.requires_pin ??
          body?.requires_pin,
      ),
    };
  }
  const d = body?.data ?? {};
  return {
    valid: true,
    code: String(d.code || cleanCode),
    status: String(d.status || "active"),
    balance_paise: Math.max(0, Number(d.balance_paise ?? 0)),
    expires_at: d.expires_at ?? null,
  };
}

export interface StorefrontProductReview {
  id: string;
  store_item_id: string;
  reviewer_name: string;
  is_verified_purchase: boolean;
  rating: number;
  title: string | null;
  body: string | null;
  photo_urls: string[];
  merchant_reply: string | null;
  merchant_replied_at: string | null;
  helpful_count: number;
  created_at: string;
}

export interface StorefrontProductReviewsResponse {
  avg_rating: number;
  review_count: number;
  histogram: Record<string, number>;
  reviews: StorefrontProductReview[];
  pagination: {
    page: number;
    per_page: number;
    total: number;
    last_page: number;
  };
}

export async function fetchProductReviews(
  slug: string,
  itemId: string,
  page = 1,
  perPage = 10,
): Promise<StorefrontProductReviewsResponse | null> {
  if (!slug.trim() || !itemId.trim()) return null;
  try {
    const res = await fetch(
      `/api/v1/public/stores/${encodeURIComponent(slug)}/products/${encodeURIComponent(itemId)}/reviews?page=${page}&per_page=${perPage}`,
      {
        credentials: "include",
        headers: authHeaders(),
        cache: "no-store",
      },
    );
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const d = body?.data;
    if (!d) return null;
    return {
      avg_rating: Number(d.avg_rating ?? 0),
      review_count: Number(d.review_count ?? 0),
      histogram: (d.histogram && typeof d.histogram === "object" ? d.histogram : {}) as Record<string, number>,
      reviews: Array.isArray(d.reviews) ? d.reviews : [],
      pagination: d.pagination ?? { page, per_page: perPage, total: 0, last_page: 1 },
    };
  } catch {
    return null;
  }
}

export async function submitProductReview(
  slug: string,
  itemId: string,
  payload: { rating: number; title?: string; body?: string },
): Promise<{ ok: true; review: unknown } | { ok: false; status: number; message: string }> {
  const res = await fetch(
    `/api/v1/public/stores/${encodeURIComponent(slug)}/products/${encodeURIComponent(itemId)}/reviews`,
    {
      method: "POST",
      credentials: "include",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        rating: Math.max(1, Math.min(5, Math.round(payload.rating))),
        title: payload.title?.trim() || undefined,
        body: payload.body?.trim() || undefined,
      }),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      message: body?.error?.message || body?.message || "Could not submit your review.",
    };
  }
  return { ok: true, review: body?.data };
}

export type SubscriptionFrequency =
  | "daily"
  | "alternate_days"
  | "weekdays"
  | "weekends"
  | "custom_days"
  | "weekly";

export const SUBSCRIPTION_FREQUENCY_LABELS: Record<SubscriptionFrequency, string> = {
  daily: "Daily",
  alternate_days: "Alternate Days",
  weekdays: "Weekdays (Mon–Fri)",
  weekends: "Weekends (Sat–Sun)",
  custom_days: "Custom Days",
  weekly: "Weekly",
};

export const SUBSCRIPTION_MORNING_SLOTS: string[] = [
  "05:30-07:00",
  "06:00-08:00",
  "07:00-09:00",
  "08:00-10:00",
];

export interface StorefrontSubscriptionSkip {
  subscription_id?: string;
  skip_date: string;
  reason?: string | null;
}

export interface StorefrontSubscription {
  id: string;
  store_id: string;
  store_name?: string | null;
  store_slug?: string | null;
  customer_id: string;
  store_item_id: string;
  item_sku?: string | null;
  item_name?: string | null;
  qty: number;
  frequency: SubscriptionFrequency | string;
  custom_days?: number[] | null;
  delivery_slot: string;
  no_ring_doorstep_drop: boolean;
  status: "active" | "paused" | "cancelled" | string;
  start_date: string;
  end_date?: string | null;
  paused_from?: string | null;
  paused_until?: string | null;
  next_delivery_date?: string | null;
  unit_price_snapshot_paise?: number | null;
  discount_bps: number;
  upcoming_skips?: StorefrontSubscriptionSkip[];
  created_at: string;
}

export async function fetchStoreSubscriptions(slug: string): Promise<{
  wallet_balance_paise: number;
  subscriptions: StorefrontSubscription[];
} | null> {
  if (!slug.trim()) return null;
  try {
    const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/subscriptions`, {
      credentials: "include",
      headers: authHeaders(),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const d = body?.data;
    if (!d) return null;
    return {
      wallet_balance_paise: Math.max(0, Number(d.wallet_balance_paise ?? 0)),
      subscriptions: Array.isArray(d.subscriptions) ? d.subscriptions : [],
    };
  } catch {
    return null;
  }
}

export async function fetchGlobalShopperSubscriptions(): Promise<StorefrontSubscription[]> {
  try {
    const res = await fetch("/api/v1/public/shopper/subscriptions", {
      credentials: "include",
      headers: authHeaders(),
      cache: "no-store",
    });
    if (!res.ok) return [];
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.data?.subscriptions) ? body.data.subscriptions : [];
  } catch {
    return [];
  }
}

export interface CreateStoreSubscriptionPayload {
  store_item_id: string;
  qty: number;
  frequency: SubscriptionFrequency;
  custom_days?: number[];
  delivery_slot?: string;
  no_ring_doorstep_drop?: boolean;
  start_date?: string;
  end_date?: string | null;
  address_id?: string | null;
  address_snapshot?: Record<string, unknown> | null;
  notes?: string | null;
}

export async function createStoreSubscription(
  slug: string,
  payload: CreateStoreSubscriptionPayload,
): Promise<StorefrontSubscription> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/subscriptions`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not create subscription.");
  }
  return body.data as StorefrontSubscription;
}

export async function updateStoreSubscription(
  slug: string,
  subscriptionId: string,
  payload: Partial<{
    qty: number;
    frequency: SubscriptionFrequency;
    custom_days: number[] | null;
    delivery_slot: string;
    no_ring_doorstep_drop: boolean;
    end_date: string | null;
    address_id: string | null;
    notes: string | null;
  }>,
): Promise<StorefrontSubscription> {
  const res = await fetch(
    `/api/v1/public/stores/${encodeURIComponent(slug)}/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      method: "PUT",
      credentials: "include",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not update subscription.");
  }
  return body.data as StorefrontSubscription;
}

export async function cancelStoreSubscription(
  slug: string,
  subscriptionId: string,
): Promise<{ id: string; status: string }> {
  const res = await fetch(
    `/api/v1/public/stores/${encodeURIComponent(slug)}/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      method: "DELETE",
      credentials: "include",
      headers: authHeaders(),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not cancel subscription.");
  }
  return body.data as { id: string; status: string };
}

export async function skipStoreSubscriptionDate(
  slug: string,
  subscriptionId: string,
  skipDate: string,
  reason?: string,
): Promise<{ subscription_id: string; skip_date: string; skipped: boolean }> {
  const res = await fetch(
    `/api/v1/public/stores/${encodeURIComponent(slug)}/subscriptions/${encodeURIComponent(subscriptionId)}/skip`,
    {
      method: "POST",
      credentials: "include",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ skip_date: skipDate, ...(reason ? { reason } : {}) }),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not skip delivery date.");
  }
  return body.data as { subscription_id: string; skip_date: string; skipped: boolean };
}

export async function pauseStoreSubscription(
  slug: string,
  subscriptionId: string,
  payload: { paused_from?: string; paused_until?: string } = {},
): Promise<StorefrontSubscription> {
  const res = await fetch(
    `/api/v1/public/stores/${encodeURIComponent(slug)}/subscriptions/${encodeURIComponent(subscriptionId)}/pause`,
    {
      method: "POST",
      credentials: "include",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not pause subscription.");
  }
  return body.data as StorefrontSubscription;
}

export async function resumeStoreSubscription(
  slug: string,
  subscriptionId: string,
  startDate?: string,
): Promise<StorefrontSubscription> {
  const res = await fetch(
    `/api/v1/public/stores/${encodeURIComponent(slug)}/subscriptions/${encodeURIComponent(subscriptionId)}/resume`,
    {
      method: "POST",
      credentials: "include",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(startDate ? { start_date: startDate } : {}),
    },
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not resume subscription.");
  }
  return body.data as StorefrontSubscription;
}

export interface WalletTopupIntent {
  intent_id: string;
  gateway_order_id: string;
  provider: string;
  amount_paise: number;
  status: string;
}

export async function initiateWalletTopup(
  slug: string,
  amountPaise: number,
  provider: "razorpay" | "phonepe" | "paytm" | "stripe" | "upi" = "upi",
): Promise<WalletTopupIntent> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/wallet/topup/initiate`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ amount_paise: Math.round(amountPaise), provider }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not initiate wallet top-up.");
  }
  return body.data as WalletTopupIntent;
}

export async function verifyWalletTopup(
  slug: string,
  payload: { intent_id: string; gateway_payment_id: string; signature?: string },
): Promise<{
  ok: boolean;
  already_verified: boolean;
  intent_id: string;
  credited_paise?: number;
  balance_paise: number;
}> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/wallet/topup/verify`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || body?.message || "Could not verify wallet top-up.");
  }
  return body.data as {
    ok: boolean;
    already_verified: boolean;
    intent_id: string;
    credited_paise?: number;
    balance_paise: number;
  };
}
