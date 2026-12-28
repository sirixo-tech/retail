import type { StorefrontCartQuote } from "./components/checkout/storefront-cart-view";
import { isOrderFinished } from "./lib/order-status";
import { authHeaders } from "./lib/storefront-client";
import type { StorefrontProduct } from "./live-shop-types";

export function parseItemDetails(item: StorefrontProduct): Record<string, any> {
  if (!item?.details) return {};
  if (typeof item.details === "string") {
    try {
      return JSON.parse(item.details);
    } catch {
      return {};
    }
  }
  return item.details as Record<string, any>;
}

export function toValidBuyerCoords(
  latVal: number | string | null | undefined,
  lngVal: number | string | null | undefined,
): { lat: number; lng: number } | null {
  if (latVal === null || latVal === undefined || lngVal === null || lngVal === undefined) {
    return null;
  }
  const latNum = typeof latVal === "number" ? latVal : Number(latVal);
  const lngNum = typeof lngVal === "number" ? lngVal : Number(lngVal);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return null;
  if (latNum === 0 && lngNum === 0) return null;
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) return null;
  return { lat: latNum, lng: lngNum };
}

export async function fetchProximityCartQuote(
  slug: string,
  payload: {
    lines: {
      store_item_id: string;
      qty: number;
      size?: string | null;
      color?: string | null;
      note?: string | null;
    }[];
    coupon_code?: string | null;
    gift_card_code?: string | null;
    gift_card_pin?: string | null;
    loyalty_points?: number;
    delivery_slot_date?: string | null;
    delivery_slot_label?: string | null;
    pincode?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    is_scheduled?: boolean;
  },
): Promise<StorefrontCartQuote | null> {
  const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/cart/quote`, {
    method: "POST",
    credentials: "include",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as { data?: StorefrontCartQuote } | null;
  const data = body?.data ?? null;
  if (!data) return null;
  return {
    ...data,
    fulfillment_preview: data.fulfillment_preview ?? null,
    can_checkout: typeof data.can_checkout === "boolean" ? data.can_checkout : undefined,
    stock_warnings: Array.isArray(data.stock_warnings) ? data.stock_warnings : [],
    unavailable_reason: data.unavailable_reason ?? null,
    failure_code: data.failure_code ?? null,
  };
}

export function isFashionProduct(item: StorefrontProduct): boolean {
  const d = parseItemDetails(item);
  return Boolean((item as any).fashion_enabled || d.fashion_enabled || d.is_fashion_item);
}

export function fashionSizesForProduct(item: StorefrontProduct): string[] {
  const d = parseItemDetails(item);
  if (Array.isArray(d.sizes) && d.sizes.length > 0) {
    return d.sizes.map(String);
  }
  return ["S", "M", "L", "XL"];
}

export function fashionColorsForProduct(item: StorefrontProduct): string[] {
  const d = parseItemDetails(item);
  if (Array.isArray(d.colors) && d.colors.length > 0) {
    return d.colors
      .map((c: any) => (typeof c === "string" ? c : String(c?.name || c)))
      .filter(Boolean);
  }
  return [];
}

export function stripEmojis(text?: string | null): string {
  if (!text) return "";
  return text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function computeVerificationCode(orderNumber?: string, id?: string): string {
  const source = `${orderNumber ?? ""} ${id ?? ""}`;
  const digits = source.replace(/\D+/g, "");
  if (!digits) return "2045";
  const lastFour = digits.slice(-4);
  return lastFour.length === 4 ? lastFour : lastFour.padStart(4, "0");
}

export function openTrackingOrder(orders: { status?: string; delivery_status?: string | null }[]) {
  return orders.find((order) => !isOrderFinished(order.status, order.delivery_status)) ?? null;
}

export function productImageFor(item: StorefrontProduct): string | null {
  if (item.image && typeof item.image === "string" && item.image.trim() !== "") {
    return item.image;
  }
  if (item.details && typeof item.details === "object") {
    const detailsObj = item.details as Record<string, unknown>;
    if (typeof detailsObj.image === "string" && detailsObj.image.trim() !== "") {
      return detailsObj.image;
    }
    if (
      Array.isArray(detailsObj.images) &&
      typeof detailsObj.images[0] === "string" &&
      detailsObj.images[0].trim() !== ""
    ) {
      return detailsObj.images[0];
    }
  }
  return null;
}

export function isVegetarianItem(item: StorefrontProduct): boolean {
  const text = `${item.name} ${item.category || ""} ${item.sub_category || ""}`.toLowerCase();
  if (
    text.includes("chicken") ||
    text.includes("mutton") ||
    text.includes("fish") ||
    text.includes("egg") ||
    text.includes("prawn") ||
    text.includes("meat")
  ) {
    return false;
  }
  return true;
}
