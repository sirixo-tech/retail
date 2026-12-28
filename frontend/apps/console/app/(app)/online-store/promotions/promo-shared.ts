"use client";

import { formatDateIST, parseServerDate } from "@selfx/types";

export type PromoType =
  | "discount"
  | "bogo"
  | "buy_x_get_y"
  | "slab_discount"
  | "bundle_price"
  | "happy_hour"
  | "cart_threshold_freebie";

export type RetailPromoType = Exclude<PromoType, "discount">;
export type PromoStatus = "active" | "draft" | "paused";
export type EffectivePromoStatus =
  | "active"
  | "scheduled"
  | "draft"
  | "paused"
  | "expired"
  | "cap_reached";
export type DiscountType = "percent" | "fixed";
export type PromoScope = "any" | "same" | "item" | "category" | "brand";
export type PromoChannel = "all" | "pos" | "online" | "kiosk";

export interface SlabTier {
  min_qty?: number;
  min_paise?: number;
  discount_pct?: number;
  discount_paise?: number;
}

export interface PromotionRecord {
  id: string;
  name: string;
  description?: string | null;
  code: string | null;
  promo_type: PromoType;
  status?: PromoStatus | null;
  effective_status?: EffectivePromoStatus | string | null;
  discount_type?: DiscountType | null;
  discount_amount_paise?: number | null;
  channels: PromoChannel[] | null;
  store_ids: string[] | null;
  buy_scope: PromoScope;
  buy_target_ids: string[] | null;
  buy_qty: number;
  get_scope: PromoScope;
  get_target_ids: string[] | null;
  get_qty: number;
  get_discount_bps: number;
  slab_tiers_json: SlabTier[] | { bundle_price_paise?: number } | null;
  min_cart_paise: number;
  min_item_count?: number | null;
  max_discount_paise: number | null;
  max_redemptions?: number | null;
  per_customer_limit?: number | null;
  days_of_week: number[] | null;
  start_time: string | null;
  end_time: string | null;
  starts_at: string | null;
  ends_at: string | null;
  priority: number;
  stackable: boolean;
  is_active: boolean;
  redemption_count: number;
  created_at?: string;
}

export interface StoreLocation {
  id: string;
  name: string;
  code?: string | null;
  city?: string | null;
  state_code?: string | null;
  address_line?: string | null;
  location_role?: string | null;
  warehouse_type?: string | null;
  is_default?: boolean;
  status?: string | null;
}

export interface RawCategory {
  id: string;
  name: string;
  parent_id?: string | null;
  products_count?: number;
  sort_order?: number;
  image?: string | null;
}

export interface RawBrand {
  id: string;
  name: string;
  products_count?: number;
  image?: string | null;
}

export interface RawStoreItem {
  id: string;
  sku?: string | null;
  name?: string | null;
  name_override?: string | null;
  selling_price_paise?: number | null;
  price_paise?: number | null;
  category?: string | null;
  sub_category?: string | null;
  brand?: string | null;
  image_url?: string | null;
  image?: string | null;
}

export interface TargetOption {
  id: string;
  label: string;
  fullLabel: string;
  sub?: string;
  parentLabel?: string;
  isSubcategory?: boolean;
  categoryName?: string;
  pricePaise?: number | null;
  imageUrl?: string | null;
  count?: number;
}

export interface SlabRowDraft {
  minQty: string;
  minRupees: string;
  mode: "pct" | "flat";
  value: string;
}

export function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiJson<T>(
  url: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const { method = "GET", body, signal } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    const xsrf = getCsrfToken();
    if (xsrf) headers["X-XSRF-TOKEN"] = xsrf;
  }
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers,
    signal,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.href = "/login";
    throw new ApiError("Session expired.", 401);
  }
  const parsed = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string };
    message?: string;
    errors?: Record<string, string[]>;
  } | null;
  if (!res.ok) {
    const firstErr = parsed?.errors
      ? Object.values(parsed.errors).flat().find(Boolean)
      : null;
    throw new ApiError(
      firstErr || parsed?.error?.message || parsed?.message || `HTTP ${res.status}`,
      res.status,
    );
  }
  return (parsed && "data" in parsed ? parsed.data : parsed) as T;
}

export const RETAIL_PROMO_TYPES: RetailPromoType[] = [
  "bogo",
  "buy_x_get_y",
  "slab_discount",
  "bundle_price",
  "happy_hour",
  "cart_threshold_freebie",
];

export const PROMO_TYPE_META: Record<
  PromoType,
  { label: string; short: string; previewTag: string; badge: string; desc: string }
> = {
  discount: {
    label: "% / ₹ Discount",
    short: "Discount",
    previewTag: "DISCOUNT",
    badge:
      "border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-900/60 dark:bg-teal-950/45 dark:text-teal-300",
    desc: "Direct percentage or flat ₹ reduction on the cart or selected items.",
  },
  bogo: {
    label: "Buy 1 Get 1 (BOGO)",
    short: "BOGO",
    previewTag: "BOGO",
    badge:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300",
    desc: "Classic Buy X Get Y free or discounted from the same eligible pool.",
  },
  buy_x_get_y: {
    label: "Buy X Get Y",
    short: "Buy X Get Y",
    previewTag: "BUY X GET Y",
    badge:
      "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900/60 dark:bg-violet-950/45 dark:text-violet-300",
    desc: "Cross-category or same-pool multi-buy with configurable % off on Y.",
  },
  slab_discount: {
    label: "Quantity / Spend Slab",
    short: "Slab",
    previewTag: "SLAB",
    badge:
      "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/45 dark:text-sky-300",
    desc: "Tiered bulk savings (e.g. Buy 3+ save 10%, Buy 6+ save 15%).",
  },
  bundle_price: {
    label: "Combo / Bundle Price",
    short: "Bundle",
    previewTag: "BUNDLE",
    badge:
      "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/45 dark:text-indigo-300",
    desc: "Fixed combo price when buying N qualifying items (e.g. Any 3 for ₹199).",
  },
  happy_hour: {
    label: "Happy Hour Window",
    short: "Happy Hour",
    previewTag: "HAPPY HOUR",
    badge:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-300",
    desc: "Scheduled time-of-day & weekday flash discount.",
  },
  cart_threshold_freebie: {
    label: "Cart Threshold Freebie",
    short: "Freebie",
    previewTag: "FREEBIE",
    badge:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/45 dark:text-rose-300",
    desc: "Unlock a free or discounted gift item when cart total meets threshold.",
  },
};

export const DAY_LABELS = [
  { id: 0, short: "Sun" },
  { id: 1, short: "Mon" },
  { id: 2, short: "Tue" },
  { id: 3, short: "Wed" },
  { id: 4, short: "Thu" },
  { id: 5, short: "Fri" },
  { id: 6, short: "Sat" },
];

export function resolvePromoStatus(p: Pick<PromotionRecord, "status" | "is_active">): PromoStatus {
  if (p.status === "draft") return "draft";
  if (p.status === "paused") return "paused";
  if (p.status === "active") return p.is_active === false ? "paused" : "active";
  return p.is_active ? "active" : "paused";
}

export function resolveEffectivePromoStatus(
  p: Pick<
    PromotionRecord,
    "status" | "is_active" | "effective_status" | "starts_at" | "ends_at" | "max_redemptions" | "redemption_count"
  >,
): EffectivePromoStatus {
  const rawEff = (p.effective_status || "").toLowerCase();
  if (
    rawEff === "active" ||
    rawEff === "scheduled" ||
    rawEff === "draft" ||
    rawEff === "paused" ||
    rawEff === "expired" ||
    rawEff === "cap_reached"
  ) {
    return rawEff;
  }
  const base = resolvePromoStatus(p);
  if (base === "draft") return "draft";
  if (base === "paused") return "paused";
  const nowMs = Date.now();
  if (p.ends_at) {
    const endDt = parseServerDate(p.ends_at);
    if (endDt && endDt.getTime() < nowMs) return "expired";
  }
  if (p.max_redemptions && p.max_redemptions > 0 && (p.redemption_count ?? 0) >= p.max_redemptions) {
    return "cap_reached";
  }
  if (p.starts_at) {
    const startDt = parseServerDate(p.starts_at);
    if (startDt && startDt.getTime() > nowMs) return "scheduled";
  }
  return "active";
}

export function formatRupeesFromPaise(paise: number | null | undefined): string | null {
  if (paise == null || !Number.isFinite(paise) || paise <= 0) return null;
  const rupees = paise / 100;
  const hasFraction = Math.abs(rupees - Math.round(rupees)) > 0.001;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function formatRupeesNumber(val: number): string {
  if (!Number.isFinite(val)) return "0";
  const hasFraction = Math.abs(val - Math.round(val)) > 0.001;
  return val.toLocaleString("en-IN", {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

export function formatPercentNumber(val: number): string {
  if (!Number.isFinite(val)) return "0";
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, "");
}

export function formatIsoDatePretty(iso?: string | null): string {
  if (!iso) return "";
  const formatted = formatDateIST(iso);
  return formatted === "—" ? iso.slice(0, 10) : formatted;
}

export function isWarehouseLocation(loc: StoreLocation): boolean {
  const role = (loc.location_role ?? "").toLowerCase();
  return role === "warehouse" || role === "dark_store";
}

export function mapRawItemToOption(it: RawStoreItem): TargetOption {
  const label = (it.name || it.name_override || it.sku || "Product").trim();
  const catParts = [it.category, it.sub_category].filter((v): v is string =>
    Boolean(v && v.trim()),
  );
  return {
    id: it.id,
    label,
    fullLabel: label,
    sub: it.sku || undefined,
    categoryName: catParts.length > 0 ? catParts.join(" › ") : undefined,
    pricePaise: it.selling_price_paise ?? it.price_paise ?? null,
    imageUrl: it.image_url || it.image || null,
  };
}

export function buildCategoryOptions(rows: RawCategory[]): TargetOption[] {
  const byId = new Map<string, RawCategory>();
  for (const r of rows) {
    byId.set(r.id, r);
  }

  const resolveParentChain = (cat: RawCategory): string | undefined => {
    const ancestors: string[] = [];
    let cur = cat.parent_id ? byId.get(cat.parent_id) : undefined;
    let guard = 0;
    while (cur && guard < 4) {
      ancestors.unshift(cur.name);
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      guard += 1;
    }
    return ancestors.length > 0 ? ancestors.join(" › ") : undefined;
  };

  const sortRows = (a: RawCategory, b: RawCategory) => {
    const so = (a.sort_order ?? 0) - (b.sort_order ?? 0);
    return so !== 0 ? so : a.name.localeCompare(b.name);
  };

  const parents = rows.filter((r) => !r.parent_id || !byId.has(r.parent_id)).sort(sortRows);
  const childrenByParent = new Map<string, RawCategory[]>();
  for (const r of rows) {
    if (r.parent_id && byId.has(r.parent_id)) {
      const list = childrenByParent.get(r.parent_id) ?? [];
      list.push(r);
      childrenByParent.set(r.parent_id, list);
    }
  }

  const ordered: TargetOption[] = [];
  const visited = new Set<string>();

  const pushTree = (cat: RawCategory) => {
    if (visited.has(cat.id)) return;
    visited.add(cat.id);
    const parentLabel = resolveParentChain(cat);
    const isSub = Boolean(parentLabel);
    ordered.push({
      id: cat.id,
      label: cat.name,
      fullLabel: parentLabel ? `${parentLabel} › ${cat.name}` : cat.name,
      parentLabel,
      isSubcategory: isSub,
      count: Number(cat.products_count ?? 0),
      imageUrl: cat.image || null,
    });
    const kids = (childrenByParent.get(cat.id) ?? []).sort(sortRows);
    for (const child of kids) {
      pushTree(child);
    }
  };

  for (const p of parents) {
    pushTree(p);
  }
  for (const r of rows) {
    if (!visited.has(r.id)) pushTree(r);
  }

  return ordered;
}

export function summarizePromoRule(p: PromotionRecord): string {
  const pct = (p.get_discount_bps || 0) / 100;
  const pctStr = formatPercentNumber(pct);
  const isFixed =
    p.discount_type === "fixed" ||
    (!p.discount_type && (p.discount_amount_paise ?? 0) > 0 && !(p.get_discount_bps > 0));

  if (p.promo_type === "discount") {
    if (isFixed) {
      const amt = formatRupeesFromPaise(p.discount_amount_paise) ?? "₹0";
      return `${amt} flat off`;
    }
    return `${pctStr}% off`;
  }
  if (p.promo_type === "bogo") {
    return `Buy ${p.buy_qty} Get ${p.get_qty} ${pct === 100 ? "FREE" : `@ ${pctStr}% off`}`;
  }
  if (p.promo_type === "buy_x_get_y") {
    return `Buy ${p.buy_qty} Get ${p.get_qty} ${pct === 100 ? "FREE" : `@ ${pctStr}% off`}`;
  }
  if (p.promo_type === "slab_discount") {
    const tiers = Array.isArray(p.slab_tiers_json) ? p.slab_tiers_json : [];
    if (tiers.length === 0) return "Tiered slab discount";
    return tiers
      .slice(0, 2)
      .map((t) => {
        const cond = t.min_qty
          ? `${t.min_qty}+ qty`
          : t.min_paise
            ? `₹${formatRupeesNumber(t.min_paise / 100)}+`
            : "Slab";
        const disc = t.discount_pct
          ? `${formatPercentNumber(t.discount_pct)}% off`
          : t.discount_paise
            ? `₹${formatRupeesNumber(t.discount_paise / 100)} off`
            : "";
        return `${cond} → ${disc}`;
      })
      .join(" · ");
  }
  if (p.promo_type === "bundle_price") {
    const bp =
      p.slab_tiers_json && !Array.isArray(p.slab_tiers_json)
        ? Number(p.slab_tiers_json.bundle_price_paise ?? 0)
        : 0;
    return `Any ${p.buy_qty} for ₹${formatRupeesNumber(bp / 100)}`;
  }
  if (p.promo_type === "happy_hour") {
    const windowStr =
      p.start_time && p.end_time
        ? `${p.start_time.slice(0, 5)}–${p.end_time.slice(0, 5)}`
        : "Scheduled";
    const discLabel = isFixed
      ? `${formatRupeesFromPaise(p.discount_amount_paise) ?? "₹0"} off`
      : `${pctStr}% off`;
    return `${discLabel} · ${windowStr}`;
  }
  if (p.promo_type === "cart_threshold_freebie") {
    const minRs = Math.round((p.min_cart_paise || 0) / 100);
    return `Min ₹${minRs.toLocaleString("en-IN")} → ${p.get_qty} ${pct === 100 ? "Freebie" : `@ ${pctStr}% off`}`;
  }
  return "Promotion";
}

export function formatChannelLabel(ch: PromoChannel): string {
  if (ch === "pos") return "POS";
  if (ch === "online") return "Online Store";
  if (ch === "kiosk") return "Kiosk";
  return "All Channels";
}

export function formatScopeLabel(scope: PromoScope, count: number): string {
  if (scope === "any") return "All Products";
  if (scope === "same") return "Same items";
  if (scope === "category") return count > 0 ? `${count} Categor${count === 1 ? "y" : "ies"}` : "Category";
  if (scope === "brand") return count > 0 ? `${count} Brand${count === 1 ? "" : "s"}` : "Brand";
  return count > 0 ? `${count} Product${count === 1 ? "" : "s"}` : "Specific Products";
}

export function scopeNounSingular(scope: PromoScope): string {
  if (scope === "category") return "category";
  if (scope === "brand") return "brand";
  return "product";
}

export function resolveScopeTargetsSummary(
  scope: PromoScope,
  targetIds: string[] | null | undefined,
  lookups: {
    categoriesById: Map<string, TargetOption>;
    brandsById: Map<string, TargetOption>;
    productsById: Map<string, TargetOption>;
  },
): { text: string; tooltip: string } {
  if (scope === "any") return { text: "All Products", tooltip: "Applies to all products" };
  if (scope === "same") return { text: "Same items", tooltip: "Same qualifying items" };

  const ids = Array.isArray(targetIds) ? targetIds : [];
  if (ids.length === 0) {
    const fallback = formatScopeLabel(scope, 0);
    return { text: fallback, tooltip: fallback };
  }

  const map =
    scope === "category"
      ? lookups.categoriesById
      : scope === "brand"
        ? lookups.brandsById
        : lookups.productsById;

  const resolvedNames = ids
    .map((id) => map.get(id)?.fullLabel ?? map.get(id)?.label)
    .filter((v): v is string => Boolean(v));

  if (resolvedNames.length === 0) {
    const fallback = formatScopeLabel(scope, ids.length);
    return { text: fallback, tooltip: fallback };
  }

  const tooltip = resolvedNames.join(", ");
  if (ids.length === 1) {
    return { text: resolvedNames[0], tooltip };
  }
  if (ids.length === 2 && resolvedNames.length === 2) {
    const joined = `${resolvedNames[0]}, ${resolvedNames[1]}`;
    if (joined.length <= 42) {
      return { text: joined, tooltip };
    }
    return { text: `${resolvedNames[0]} + 1 more`, tooltip };
  }
  if (scope !== "item" && resolvedNames.length >= 2) {
    const pair = `${resolvedNames[0]}, ${resolvedNames[1]}`;
    if (pair.length <= 36) {
      return { text: `${pair} + ${ids.length - 2} more`, tooltip };
    }
  }
  return { text: `${resolvedNames[0]} + ${ids.length - 1} more`, tooltip };
}

export function resolveLocationSummary(
  storeIds: string[] | null | undefined,
  locationsById: Map<string, StoreLocation>,
): { short: string; tooltip: string; isAll: boolean } {
  const ids = Array.isArray(storeIds) ? storeIds.filter(Boolean) : [];
  if (ids.length === 0) {
    return {
      short: "All locations",
      tooltip: "Applies across all stores & warehouses",
      isAll: true,
    };
  }
  const names = ids
    .map((id) => locationsById.get(id)?.name)
    .filter((n): n is string => Boolean(n));
  if (names.length === 0) {
    const label = `${ids.length} location${ids.length === 1 ? "" : "s"}`;
    return { short: label, tooltip: label, isAll: false };
  }
  const tooltip = names.join(", ");
  if (ids.length === 1) {
    return { short: names[0], tooltip, isAll: false };
  }
  return {
    short: `${ids.length} locations`,
    tooltip,
    isAll: false,
  };
}
