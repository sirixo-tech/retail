"use client";

import {
  confirmAction,
  DatePicker,
  ErrorStateBanner,
  Modal,
  notify,
  PageHeader,
  StatusBadge,
  StatusStrip,
} from "@selfx/ui";
import {
  AlertCircle,
  Check,
  FolderTree,
  Gift,
  Layers,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Sparkles,
  Tag,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type PromoType =
  | "bogo"
  | "buy_x_get_y"
  | "slab_discount"
  | "bundle_price"
  | "happy_hour"
  | "cart_threshold_freebie";

type PromoScope = "any" | "same" | "item" | "category" | "brand";
type PromoChannel = "all" | "pos" | "online" | "kiosk";

interface SlabTier {
  min_qty?: number;
  min_paise?: number;
  discount_pct?: number;
  discount_paise?: number;
}

interface PromotionRecord {
  id: string;
  name: string;
  code: string | null;
  promo_type: PromoType;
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
  max_discount_paise: number | null;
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

interface RawCategory {
  id: string;
  name: string;
  parent_id?: string | null;
  products_count?: number;
  sort_order?: number;
  image?: string | null;
}

interface RawBrand {
  id: string;
  name: string;
  products_count?: number;
  image?: string | null;
}

interface RawStoreItem {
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

interface TargetOption {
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

interface SlabRowDraft {
  minQty: string;
  minRupees: string;
  mode: "pct" | "flat";
  value: string;
}

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

async function apiJson<T>(
  url: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const { method = "GET", body } = options;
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
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.href = "/login";
    throw new Error("Session expired.");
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
    throw new Error(firstErr || parsed?.error?.message || parsed?.message || `HTTP ${res.status}`);
  }
  return (parsed && "data" in parsed ? parsed.data : parsed) as T;
}

const PROMO_TYPE_META: Record<
  PromoType,
  { label: string; short: string; badge: string; desc: string }
> = {
  bogo: {
    label: "Buy 1 Get 1 (BOGO)",
    short: "BOGO",
    badge:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300",
    desc: "Classic Buy X Get Y free or discounted from the same eligible pool.",
  },
  buy_x_get_y: {
    label: "Buy X Get Y",
    short: "Buy X Get Y",
    badge:
      "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900/60 dark:bg-violet-950/45 dark:text-violet-300",
    desc: "Cross-category or same-pool multi-buy with configurable % off on Y.",
  },
  slab_discount: {
    label: "Quantity / Spend Slab",
    short: "Slab",
    badge:
      "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/45 dark:text-sky-300",
    desc: "Tiered bulk savings (e.g. Buy 3+ save 10%, Buy 6+ save 15%).",
  },
  bundle_price: {
    label: "Combo / Bundle Price",
    short: "Bundle",
    badge:
      "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/45 dark:text-indigo-300",
    desc: "Fixed combo price when buying N qualifying items (e.g. Any 3 for ₹199).",
  },
  happy_hour: {
    label: "Happy Hour Window",
    short: "Happy Hour",
    badge:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-300",
    desc: "Scheduled time-of-day & weekday percentage flash discount.",
  },
  cart_threshold_freebie: {
    label: "Cart Threshold Freebie",
    short: "Freebie",
    badge:
      "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/45 dark:text-rose-300",
    desc: "Unlock a free or discounted gift item when cart total meets threshold.",
  },
};

const DAY_LABELS = [
  { id: 0, short: "Sun" },
  { id: 1, short: "Mon" },
  { id: 2, short: "Tue" },
  { id: 3, short: "Wed" },
  { id: 4, short: "Thu" },
  { id: 5, short: "Fri" },
  { id: 6, short: "Sat" },
];

function formatRupeesFromPaise(paise: number | null | undefined): string | null {
  if (paise == null || !Number.isFinite(paise) || paise <= 0) return null;
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function buildCategoryOptions(rows: RawCategory[]): TargetOption[] {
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

function summarizePromoRule(p: PromotionRecord): string {
  const pct = Math.round((p.get_discount_bps || 0) / 100);
  if (p.promo_type === "bogo") {
    return `Buy ${p.buy_qty} Get ${p.get_qty} ${pct === 100 ? "FREE" : `@ ${pct}% off`}`;
  }
  if (p.promo_type === "buy_x_get_y") {
    return `Buy ${p.buy_qty} Get ${p.get_qty} ${pct === 100 ? "FREE" : `@ ${pct}% off`}`;
  }
  if (p.promo_type === "slab_discount") {
    const tiers = Array.isArray(p.slab_tiers_json) ? p.slab_tiers_json : [];
    if (tiers.length === 0) return "Tiered slab discount";
    return tiers
      .slice(0, 2)
      .map((t) => {
        const cond = t.min_qty ? `${t.min_qty}+ qty` : t.min_paise ? `₹${Math.round(t.min_paise / 100)}+` : "Slab";
        const disc = t.discount_pct
          ? `${t.discount_pct}% off`
          : t.discount_paise
            ? `₹${Math.round(t.discount_paise / 100)} off`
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
    return `Any ${p.buy_qty} for ₹${(bp / 100).toLocaleString("en-IN")}`;
  }
  if (p.promo_type === "happy_hour") {
    const windowStr =
      p.start_time && p.end_time ? `${p.start_time.slice(0, 5)}–${p.end_time.slice(0, 5)}` : "Scheduled";
    return `${pct}% off · ${windowStr}`;
  }
  if (p.promo_type === "cart_threshold_freebie") {
    const minRs = Math.round((p.min_cart_paise || 0) / 100);
    return `Min ₹${minRs.toLocaleString("en-IN")} → ${p.get_qty} ${pct === 100 ? "Freebie" : `@ ${pct}% off`}`;
  }
  return "Promotion";
}

function formatChannelLabel(ch: PromoChannel): string {
  if (ch === "pos") return "POS";
  if (ch === "online") return "Online Store";
  if (ch === "kiosk") return "Kiosk";
  return "All Channels";
}

function formatScopeLabel(scope: PromoScope, count: number): string {
  if (scope === "any") return "All Products";
  if (scope === "same") return "Same items";
  if (scope === "category") return count > 0 ? `${count} Categor${count === 1 ? "y" : "ies"}` : "Category";
  if (scope === "brand") return count > 0 ? `${count} Brand${count === 1 ? "" : "s"}` : "Brand";
  return count > 0 ? `${count} Product${count === 1 ? "" : "s"}` : "Specific Products";
}

function scopeNounSingular(scope: PromoScope): string {
  if (scope === "category") return "category";
  if (scope === "brand") return "brand";
  return "product";
}

function resolveScopeTargetsSummary(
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

interface ScopeTargetPickerProps {
  scope: PromoScope;
  onScopeChange: (next: PromoScope) => void;
  selectedIds: string[];
  onSelectedIdsChange: (next: string[]) => void;
  includeSameOption?: boolean;
  sameOptionLabel?: string;
  sameOptionHint?: string;
  anyOptionHint?: string;
  tone?: "accent" | "emerald";
  categories: TargetOption[];
  brands: TargetOption[];
  products: TargetOption[];
  catalogLoading: boolean;
  errorMessage?: string | null;
}

function ScopeTargetPicker({
  scope,
  onScopeChange,
  selectedIds,
  onSelectedIdsChange,
  includeSameOption = false,
  sameOptionLabel = "Same items as Step 1",
  sameOptionHint = "Reward applies to the exact same qualifying items selected in Step 1 (cheapest eligible unit discounted).",
  anyOptionHint = "Applies to every active product across your entire catalog.",
  tone = "accent",
  categories,
  brands,
  products,
  catalogLoading,
  errorMessage,
}: ScopeTargetPickerProps) {
  const [query, setQuery] = useState("");
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setQuery("");
  }, [scope]);

  const options = useMemo<TargetOption[]>(() => {
    if (scope === "category") return categories;
    if (scope === "brand") return brands;
    if (scope === "item") return products;
    return [];
  }, [scope, categories, brands, products]);

  const optionsById = useMemo(() => {
    const map = new Map<string, TargetOption>();
    for (const o of options) map.set(o.id, o);
    return map;
  }, [options]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.fullLabel.toLowerCase().includes(q) ||
        (o.sub ?? "").toLowerCase().includes(q) ||
        (o.categoryName ?? "").toLowerCase().includes(q),
    );
  }, [options, query]);

  const scopeTabs = useMemo(() => {
    const base: Array<{ value: PromoScope; label: string; icon: typeof Layers }> = [
      { value: "any", label: "All Products", icon: Layers },
      { value: "item", label: "Specific Products", icon: Package },
      { value: "category", label: "Categories", icon: FolderTree },
      { value: "brand", label: "Brands", icon: Tag },
    ];
    if (includeSameOption) {
      return [{ value: "same" as PromoScope, label: sameOptionLabel, icon: Repeat }, ...base];
    }
    return base;
  }, [includeSameOption, sameOptionLabel]);

  const toggleId = (id: string) => {
    if (selectedIds.includes(id)) {
      onSelectedIdsChange(selectedIds.filter((x) => x !== id));
    } else {
      onSelectedIdsChange([...selectedIds, id]);
    }
  };

  const isEmerald = tone === "emerald";
  const activeTabClass = isEmerald
    ? "border-emerald-600 bg-emerald-600 text-white shadow-2xs"
    : "border-accent bg-accent text-accent-ink shadow-2xs";
  const countBadgeClass = isEmerald
    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
    : "bg-accent-soft text-accent";
  const chipClass = isEmerald
    ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200"
    : "border-accent/30 bg-accent-soft/80 text-accent";
  const checkboxCheckedClass = isEmerald
    ? "border-emerald-600 bg-emerald-600 text-white"
    : "border-accent bg-accent text-accent-ink";
  const rowSelectedClass = isEmerald
    ? "bg-emerald-50/55 dark:bg-emerald-950/25"
    : "bg-accent-soft/40";

  const searchPlaceholder =
    scope === "item"
      ? "Search products by name, SKU, or category..."
      : scope === "category"
        ? "Search categories or subcategories..."
        : "Search brands...";

  return (
    <div className="space-y-3">
      {/* Visual Segmented Scope Tabs */}
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Target scope">
        {scopeTabs.map((tab) => {
          const Icon = tab.icon;
          const active = scope === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => {
                if (scope !== tab.value) {
                  onScopeChange(tab.value);
                  onSelectedIdsChange([]);
                }
              }}
              className={`inline-flex h-8.5 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                active
                  ? activeTabClass
                  : "border-line bg-surface text-muted hover:border-accent/40 hover:text-ink"
              }`}
            >
              <Icon className="size-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Confirmation Banner for All Products / Same Items */}
      {scope === "any" || scope === "same" ? (
        <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-surface px-3 py-2 text-[11.5px] text-muted">
          {scope === "same" ? (
            <Repeat className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Layers className="size-3.5 shrink-0 text-accent" />
          )}
          <span>{scope === "same" ? sameOptionHint : anyOptionHint}</span>
        </div>
      ) : (
        /* Searchable Visual Multi-Select Picker */
        <div
          className={`overflow-hidden rounded-xl border bg-surface ${
            errorMessage
              ? "border-rose-400 ring-1 ring-rose-400/30 dark:border-rose-700"
              : "border-line"
          }`}
        >
          {/* Selected Strip on Top */}
          <div className="border-b border-line/80 bg-surface-muted/35 px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11.5px] font-semibold text-ink">
                  Selected{" "}
                  {scope === "item" ? "Products" : scope === "category" ? "Categories" : "Brands"}
                </span>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums ${countBadgeClass}`}
                >
                  {selectedIds.length} selected
                </span>
              </div>
              {selectedIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onSelectedIdsChange([])}
                  className="text-[11px] font-semibold text-muted transition hover:text-rose-600 cursor-pointer"
                >
                  Clear all
                </button>
              ) : (
                <span className="text-[11px] text-muted">Pick 1 or more below</span>
              )}
            </div>

            {selectedIds.length > 0 ? (
              <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
                {selectedIds.map((id) => {
                  const opt = optionsById.get(id);
                  const chipLabel = opt?.fullLabel ?? opt?.label ?? `Item ${id.slice(0, 8)}`;
                  return (
                    <span
                      key={id}
                      className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${chipClass}`}
                    >
                      <span className="truncate max-w-[220px]" title={chipLabel}>
                        {chipLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleId(id)}
                        aria-label={`Remove ${chipLabel}`}
                        className="rounded p-0.5 opacity-75 transition hover:opacity-100 cursor-pointer"
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Dedicated Full-Width Search Input */}
          <div className="relative border-b border-line/80 bg-surface px-3 py-2">
            <Search className="pointer-events-none absolute top-1/2 left-5.5 size-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="h-8.5 w-full rounded-lg border border-line bg-surface-muted/40 pl-8 pr-8 text-xs text-ink outline-none transition focus:border-accent focus:bg-surface"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute top-1/2 right-5.5 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          {/* Structured Scrollable Row List */}
          <div className="max-h-52 overflow-y-auto divide-y divide-line/60">
            {catalogLoading && options.length === 0 ? (
              <div className="space-y-2 p-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-10 animate-pulse rounded-lg bg-surface-muted/70" />
                ))}
              </div>
            ) : options.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-muted">
                No {scope === "item" ? "products" : scope === "category" ? "categories" : "brands"}{" "}
                found in your active catalog yet.
              </div>
            ) : filteredOptions.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-6 text-center text-xs text-muted">
                <span>No matches for &ldquo;{query.trim()}&rdquo;</span>
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="font-semibold text-accent hover:underline cursor-pointer"
                >
                  Clear search
                </button>
              </div>
            ) : (
              filteredOptions.map((opt) => {
                const picked = selectedIds.includes(opt.id);
                const priceText = scope === "item" ? formatRupeesFromPaise(opt.pricePaise) : null;
                const hasValidThumb = Boolean(opt.imageUrl && !brokenImages[opt.id]);

                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleId(opt.id)}
                    className={`flex w-full items-center gap-3 px-3 py-2 text-left transition cursor-pointer ${
                      picked ? rowSelectedClass : "hover:bg-surface-muted/45"
                    }`}
                  >
                    {/* Crisp Custom Checkbox */}
                    <span
                      className={`flex size-4.5 shrink-0 items-center justify-center rounded-md border transition ${
                        picked
                          ? checkboxCheckedClass
                          : "border-line bg-surface"
                      }`}
                    >
                      {picked ? <Check className="size-3 stroke-[2.75]" /> : null}
                    </span>

                    {scope === "item" ? (
                      <>
                        {/* 32x32 Product Thumbnail or Fallback Icon */}
                        <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line/70 bg-surface-muted/60">
                          {hasValidThumb ? (
                            <img
                              src={opt.imageUrl ?? ""}
                              alt={opt.label}
                              className="size-8 object-cover"
                              onError={() =>
                                setBrokenImages((prev) => ({ ...prev, [opt.id]: true }))
                              }
                            />
                          ) : (
                            <Package className="size-4 text-muted" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-ink">{opt.label}</p>
                          <p className="truncate text-[11px] text-muted">
                            {opt.sub ? <span className="font-mono">{opt.sub}</span> : null}
                            {opt.sub && opt.categoryName ? " · " : null}
                            {opt.categoryName ? <span>{opt.categoryName}</span> : null}
                            {!opt.sub && !opt.categoryName ? "Store item" : null}
                          </p>
                        </div>
                        {priceText ? (
                          <span className="shrink-0 text-xs font-semibold tabular-nums text-ink">
                            {priceText}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <>
                        {/* Category or Brand Icon Badge */}
                        <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-line/70 bg-surface-muted/60 text-muted">
                          {scope === "category" ? (
                            <FolderTree className="size-3.5" />
                          ) : (
                            <Tag className="size-3.5" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-xs text-ink">
                              {opt.isSubcategory && opt.parentLabel ? (
                                <>
                                  <span className="font-medium text-muted">
                                    {opt.parentLabel} ›{" "}
                                  </span>
                                  <span className="font-semibold text-ink">{opt.label}</span>
                                </>
                              ) : (
                                <span className="font-semibold text-ink">{opt.label}</span>
                              )}
                            </p>
                            {opt.isSubcategory ? (
                              <span className="shrink-0 rounded-md border border-line bg-surface-muted/70 px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                                Subcategory
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-muted">
                          {opt.count ?? 0} {opt.count === 1 ? "item" : "items"}
                        </span>
                      </>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Inline Validation Error */}
      {errorMessage ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] font-medium text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-300"
        >
          <AlertCircle className="size-3.5 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      ) : null}
    </div>
  );
}

export default function OnlineStorePromotionsPage() {
  const [promotions, setPromotions] = useState<PromotionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | PromoType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "paused">("all");

  // Catalog lookup options for Scope Pickers & Table Name Resolution
  const [categories, setCategories] = useState<TargetOption[]>([]);
  const [brands, setBrands] = useState<TargetOption[]>([]);
  const [products, setProducts] = useState<TargetOption[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);

  // Modal & Form State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState<PromotionRecord | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [promoType, setPromoType] = useState<PromoType>("bogo");
  const [channels, setChannels] = useState<PromoChannel[]>(["all"]);
  const [buyScope, setBuyScope] = useState<PromoScope>("any");
  const [buyTargetIds, setBuyTargetIds] = useState<string[]>([]);
  const [buyQty, setBuyQty] = useState("1");
  const [getScope, setGetScope] = useState<PromoScope>("same");
  const [getTargetIds, setGetTargetIds] = useState<string[]>([]);
  const [getQty, setGetQty] = useState("1");
  const [getDiscountPct, setGetDiscountPct] = useState("100");
  const [slabRows, setSlabRows] = useState<SlabRowDraft[]>([
    { minQty: "3", minRupees: "", mode: "pct", value: "10" },
  ]);
  const [bundlePriceRupees, setBundlePriceRupees] = useState("199");
  const [minCartRupees, setMinCartRupees] = useState("");
  const [maxDiscountRupees, setMaxDiscountRupees] = useState("");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([]);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [priority, setPriority] = useState("10");
  const [stackable, setStackable] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [buyScopeError, setBuyScopeError] = useState<string | null>(null);
  const [getScopeError, setGetScopeError] = useState<string | null>(null);

  const fetchPromotions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await apiJson<PromotionRecord[]>("/api/v1/promotions");
      setPromotions(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load promotions.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Load categories (with parent › subcategory tree), brands & active store products
  useEffect(() => {
    let mounted = true;
    setCatalogLoading(true);
    void fetchPromotions();
    void Promise.all([
      apiJson<RawCategory[]>("/api/v1/catalog/own/categories").catch(() => []),
      apiJson<RawBrand[]>("/api/v1/catalog/own/brands").catch(() => []),
      apiJson<{
        active_store_id?: string | null;
        store?: { id?: string } | null;
        stores?: Array<{ id: string }>;
      } | null>("/api/v1/auth/me").catch(() => null),
      apiJson<{ stores?: Array<{ id: string }> } | Array<{ id: string }>>("/api/v1/stores").catch(
        () => [],
      ),
    ]).then(async ([cats, brs, meRes, stRes]) => {
      if (!mounted) return;
      setCategories(buildCategoryOptions(Array.isArray(cats) ? cats : []));
      setBrands(
        (Array.isArray(brs) ? brs : []).map((b) => ({
          id: b.id,
          label: b.name,
          fullLabel: b.name,
          count: Number(b.products_count ?? 0),
          imageUrl: b.image || null,
        })),
      );
      const storesArr = Array.isArray(stRes)
        ? stRes
        : Array.isArray(stRes?.stores)
          ? stRes.stores
          : [];
      const activeStoreId =
        meRes?.active_store_id ||
        meRes?.store?.id ||
        meRes?.stores?.[0]?.id ||
        storesArr[0]?.id ||
        "";
      if (activeStoreId) {
        try {
          const itemsRes = await apiJson<RawStoreItem[] | { items?: RawStoreItem[] }>(
            `/api/v1/stores/${activeStoreId}/items?per_page=250`,
          );
          const list = Array.isArray(itemsRes)
            ? itemsRes
            : Array.isArray(itemsRes?.items)
              ? itemsRes.items
              : [];
          if (mounted) {
            setProducts(
              list.map((it) => {
                const label = (it.name || it.name_override || it.sku || "Product").trim();
                const catParts = [it.category, it.sub_category].filter(
                  (v): v is string => Boolean(v && v.trim()),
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
              }),
            );
          }
        } catch {
          // non-fatal
        }
      }
      if (mounted) {
        setCatalogLoading(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, [fetchPromotions]);

  const targetLookups = useMemo(() => {
    const categoriesById = new Map<string, TargetOption>();
    for (const c of categories) categoriesById.set(c.id, c);
    const brandsById = new Map<string, TargetOption>();
    for (const b of brands) brandsById.set(b.id, b);
    const productsById = new Map<string, TargetOption>();
    for (const p of products) productsById.set(p.id, p);
    return { categoriesById, brandsById, productsById };
  }, [categories, brands, products]);

  function openNewModal() {
    setEditingPromo(null);
    setFormError(null);
    setBuyScopeError(null);
    setGetScopeError(null);
    setName("");
    setCode("");
    setPromoType("bogo");
    setChannels(["all"]);
    setBuyScope("any");
    setBuyTargetIds([]);
    setBuyQty("1");
    setGetScope("same");
    setGetTargetIds([]);
    setGetQty("1");
    setGetDiscountPct("100");
    setSlabRows([{ minQty: "3", minRupees: "", mode: "pct", value: "10" }]);
    setBundlePriceRupees("199");
    setMinCartRupees("");
    setMaxDiscountRupees("");
    setDaysOfWeek([]);
    setStartTime("");
    setEndTime("");
    setStartsAt("");
    setEndsAt("");
    setPriority("10");
    setStackable(false);
    setIsActive(true);
    setModalOpen(true);
  }

  function openEditModal(p: PromotionRecord) {
    setEditingPromo(p);
    setFormError(null);
    setBuyScopeError(null);
    setGetScopeError(null);
    setName(p.name);
    setCode(p.code ?? "");
    setPromoType(p.promo_type);
    setChannels(
      Array.isArray(p.channels) && p.channels.length > 0 ? p.channels : ["all"],
    );
    setBuyScope(p.buy_scope || "any");
    setBuyTargetIds(Array.isArray(p.buy_target_ids) ? p.buy_target_ids : []);
    setBuyQty(String(p.buy_qty ?? 1));
    const normalizedGetScope: PromoScope =
      p.promo_type === "cart_threshold_freebie" && (!p.get_scope || p.get_scope === "same")
        ? "any"
        : p.get_scope || "same";
    setGetScope(normalizedGetScope);
    setGetTargetIds(Array.isArray(p.get_target_ids) ? p.get_target_ids : []);
    setGetQty(String(p.get_qty ?? 1));
    setGetDiscountPct(String(Math.round((p.get_discount_bps ?? 10000) / 100)));

    if (p.promo_type === "slab_discount" && Array.isArray(p.slab_tiers_json)) {
      setSlabRows(
        p.slab_tiers_json.map((t) => ({
          minQty: t.min_qty ? String(t.min_qty) : "",
          minRupees: t.min_paise ? String(Math.round(t.min_paise / 100)) : "",
          mode: t.discount_paise ? "flat" : "pct",
          value: t.discount_paise
            ? String(Math.round(t.discount_paise / 100))
            : String(t.discount_pct ?? 10),
        })),
      );
    } else {
      setSlabRows([{ minQty: "3", minRupees: "", mode: "pct", value: "10" }]);
    }

    if (
      p.promo_type === "bundle_price" &&
      p.slab_tiers_json &&
      !Array.isArray(p.slab_tiers_json) &&
      p.slab_tiers_json.bundle_price_paise
    ) {
      setBundlePriceRupees(String(Math.round(p.slab_tiers_json.bundle_price_paise / 100)));
    } else {
      setBundlePriceRupees("199");
    }

    setMinCartRupees(p.min_cart_paise > 0 ? String(Math.round(p.min_cart_paise / 100)) : "");
    setMaxDiscountRupees(
      p.max_discount_paise && p.max_discount_paise > 0
        ? String(Math.round(p.max_discount_paise / 100))
        : "",
    );
    setDaysOfWeek(Array.isArray(p.days_of_week) ? p.days_of_week : []);
    setStartTime(p.start_time ? p.start_time.slice(0, 5) : "");
    setEndTime(p.end_time ? p.end_time.slice(0, 5) : "");
    setStartsAt(p.starts_at ? p.starts_at.slice(0, 10) : "");
    setEndsAt(p.ends_at ? p.ends_at.slice(0, 10) : "");
    setPriority(String(p.priority ?? 10));
    setStackable(Boolean(p.stackable));
    setIsActive(Boolean(p.is_active));
    setModalOpen(true);
  }

  function toggleChannel(ch: PromoChannel) {
    if (ch === "all") {
      setChannels(["all"]);
      return;
    }
    setChannels((prev) => {
      const withoutAll = prev.filter((c) => c !== "all");
      const exists = withoutAll.includes(ch);
      const next = exists ? withoutAll.filter((c) => c !== ch) : [...withoutAll, ch];
      return next.length === 0 ? ["all"] : next;
    });
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    setBuyScopeError(null);
    setGetScopeError(null);

    if (!name.trim()) {
      setFormError("Promotion name is required.");
      return;
    }

    // Validate selected targets when a specific scope (item/category/brand) is active
    const usesBuyTargetPicker = promoType !== "cart_threshold_freebie";
    const usesGetTargetPicker =
      promoType === "buy_x_get_y" || promoType === "cart_threshold_freebie";

    let hasScopeErr = false;
    let firstScopeErr: string | null = null;

    if (
      usesBuyTargetPicker &&
      (buyScope === "item" || buyScope === "category" || buyScope === "brand") &&
      buyTargetIds.length === 0
    ) {
      const msg = `Please select at least one ${scopeNounSingular(buyScope)}, or switch to 'All Products'.`;
      setBuyScopeError(msg);
      firstScopeErr = msg;
      hasScopeErr = true;
    }

    if (
      usesGetTargetPicker &&
      (getScope === "item" || getScope === "category" || getScope === "brand") &&
      getTargetIds.length === 0
    ) {
      const msg = `Please select at least one ${scopeNounSingular(getScope)}, or switch to 'All Products'.`;
      setGetScopeError(msg);
      if (!firstScopeErr) firstScopeErr = msg;
      hasScopeErr = true;
    }

    if (hasScopeErr) {
      setFormError(firstScopeErr);
      return;
    }

    const parsedBuyQty = Math.max(1, Number(buyQty) || 1);
    const parsedGetQty = Math.max(1, Number(getQty) || 1);
    const parsedPct = Math.max(0, Math.min(100, Number(getDiscountPct) || 0));

    let slabPayload: unknown = null;
    if (promoType === "slab_discount") {
      const built = slabRows
        .map((r) => {
          const tier: Record<string, number> = {};
          const mq = Number(r.minQty);
          const mr = Number(r.minRupees);
          const v = Number(r.value);
          if (Number.isFinite(mq) && mq > 0) tier.min_qty = mq;
          if (Number.isFinite(mr) && mr > 0) tier.min_paise = Math.round(mr * 100);
          if (r.mode === "flat" && Number.isFinite(v) && v > 0) {
            tier.discount_paise = Math.round(v * 100);
          } else if (Number.isFinite(v) && v > 0) {
            tier.discount_pct = Math.min(100, v);
          }
          return tier;
        })
        .filter((t) => (t.min_qty || t.min_paise) && (t.discount_pct || t.discount_paise));
      if (built.length === 0) {
        setFormError("Add at least one valid slab tier (min qty/spend + discount).");
        return;
      }
      slabPayload = built;
    } else if (promoType === "bundle_price") {
      const bp = Number(bundlePriceRupees);
      if (!Number.isFinite(bp) || bp <= 0) {
        setFormError("Enter a positive combo bundle price in ₹.");
        return;
      }
      slabPayload = { bundle_price_paise: Math.round(bp * 100) };
    }

    const effectiveBuyScope: PromoScope =
      promoType === "cart_threshold_freebie" ? "any" : buyScope;
    const effectiveBuyTargets =
      effectiveBuyScope === "any" || effectiveBuyScope === "same" ? null : buyTargetIds;

    const effectiveGetScope: PromoScope =
      promoType === "buy_x_get_y"
        ? getScope
        : promoType === "cart_threshold_freebie"
          ? getScope === "same"
            ? "any"
            : getScope
          : "same";
    const effectiveGetTargets =
      effectiveGetScope === "any" || effectiveGetScope === "same" ? null : getTargetIds;

    const payload = {
      name: name.trim(),
      code: code.trim() ? code.trim().toUpperCase() : null,
      promo_type: promoType,
      channels,
      buy_scope: effectiveBuyScope,
      buy_target_ids: effectiveBuyTargets,
      buy_qty: parsedBuyQty,
      get_scope: effectiveGetScope,
      get_target_ids: effectiveGetTargets,
      get_qty: parsedGetQty,
      get_discount_bps: Math.round(parsedPct * 100),
      slab_tiers_json: slabPayload,
      min_cart_paise: minCartRupees.trim() ? Math.round((Number(minCartRupees) || 0) * 100) : 0,
      max_discount_paise: maxDiscountRupees.trim()
        ? Math.round((Number(maxDiscountRupees) || 0) * 100)
        : null,
      days_of_week: daysOfWeek.length > 0 ? daysOfWeek : null,
      start_time: startTime.trim() || null,
      end_time: endTime.trim() || null,
      starts_at: startsAt.trim() || null,
      ends_at: endsAt.trim() || null,
      priority: Math.max(1, Math.min(1000, parseInt(priority, 10) || 10)),
      stackable,
      is_active: isActive,
    };

    setSaving(true);
    try {
      if (editingPromo) {
        await apiJson(`/api/v1/promotions/${editingPromo.id}`, {
          method: "PUT",
          body: payload,
        });
        notify.success(`Updated promotion "${name.trim()}".`);
      } else {
        await apiJson("/api/v1/promotions", {
          method: "POST",
          body: payload,
        });
        notify.success(`Created promotion "${name.trim()}".`);
      }
      setModalOpen(false);
      await fetchPromotions();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save promotion.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(p: PromotionRecord) {
    try {
      const res = await apiJson<{ id: string; is_active: boolean }>(
        `/api/v1/promotions/${p.id}/toggle`,
        { method: "POST", body: {} },
      );
      setPromotions((prev) =>
        prev.map((row) => (row.id === p.id ? { ...row, is_active: res.is_active } : row)),
      );
      notify.success(`Promotion ${res.is_active ? "activated" : "paused"}.`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to toggle promotion.");
    }
  }

  async function handleDelete(p: PromotionRecord) {
    const ok = await confirmAction({
      title: `Delete "${p.name}"?`,
      message: "This promotion will immediately stop applying at POS, Online Store, and Kiosk checkouts.",
      confirmLabel: "Delete Promotion",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await apiJson(`/api/v1/promotions/${p.id}`, { method: "DELETE" });
      setPromotions((prev) => prev.filter((row) => row.id !== p.id));
      notify.success(`Deleted "${p.name}".`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to delete promotion.");
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return promotions.filter((p) => {
      if (typeFilter !== "all" && p.promo_type !== typeFilter) return false;
      if (statusFilter === "active" && !p.is_active) return false;
      if (statusFilter === "paused" && p.is_active) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.code ?? "").toLowerCase().includes(q) ||
        p.promo_type.toLowerCase().includes(q)
      );
    });
  }, [promotions, typeFilter, statusFilter, search]);

  const activeCount = promotions.filter((p) => p.is_active).length;
  const autoAppliedCount = promotions.filter((p) => !p.code && p.is_active).length;
  const totalRedemptions = promotions.reduce((acc, p) => acc + (p.redemption_count || 0), 0);

  // Live plain-English rule preview inside the modal
  const liveRulePreview = useMemo(() => {
    const buyN = Math.max(1, Number(buyQty) || 1);
    const getN = Math.max(1, Number(getQty) || 1);
    const pct = Math.max(0, Math.min(100, Number(getDiscountPct) || 0));
    const rewardText = pct === 100 ? "FREE" : `at ${pct}% off`;
    const channelText = channels.includes("all")
      ? "All Channels"
      : channels.map(formatChannelLabel).join(", ");
    const triggerText = code.trim()
      ? `with code ${code.trim().toUpperCase()} on ${channelText}`
      : `auto-applied on ${channelText}`;

    const describePool = (sc: PromoScope, ids: string[]) => {
      if (sc === "any") return "All Products";
      if (sc === "same") return "same item";
      if (ids.length === 0) {
        return `selected ${sc === "item" ? "products" : sc === "category" ? "categories" : "brands"} (none picked yet)`;
      }
      return resolveScopeTargetsSummary(sc, ids, targetLookups).text;
    };

    const buyDesc = describePool(buyScope, buyTargetIds);
    const getDesc = describePool(getScope, getTargetIds);

    if (promoType === "bogo") {
      return `When a customer buys ${buyN}× from ${buyDesc}, they get ${getN}× same item ${rewardText} — ${triggerText}.`;
    }
    if (promoType === "buy_x_get_y") {
      const targetPart = getScope === "same" ? "same item" : `from ${getDesc}`;
      return `When a customer buys ${buyN}× from ${buyDesc}, they get ${getN}× ${targetPart} ${rewardText} — ${triggerText}.`;
    }
    if (promoType === "slab_discount") {
      const validTiers = slabRows
        .map((r) => {
          const cond = r.minQty ? `${r.minQty}+ qty` : r.minRupees ? `₹${r.minRupees}+` : "";
          const disc = r.value ? (r.mode === "flat" ? `₹${r.value} off` : `${r.value}% off`) : "";
          return cond && disc ? `${cond} → ${disc}` : null;
        })
        .filter((v): v is string => Boolean(v));
      const tierStr = validTiers.length > 0 ? validTiers.join(" · ") : "tiered discount";
      return `On ${buyDesc}: ${tierStr} — ${triggerText}.`;
    }
    if (promoType === "bundle_price") {
      const priceVal = Number(bundlePriceRupees) || 0;
      return `Buy any ${buyN}× from ${buyDesc} for ₹${priceVal.toLocaleString("en-IN")} — ${triggerText}.`;
    }
    if (promoType === "happy_hour") {
      const windowPart =
        startTime && endTime ? ` between ${startTime}–${endTime}` : "";
      const daysPart =
        daysOfWeek.length > 0
          ? ` (${DAY_LABELS.filter((d) => daysOfWeek.includes(d.id))
              .map((d) => d.short)
              .join(", ")})`
          : "";
      return `${pct}% off on ${buyDesc}${windowPart}${daysPart} — ${triggerText}.`;
    }
    const minSpend = Number(minCartRupees) || 0;
    const spendPart = minSpend > 0 ? `₹${minSpend.toLocaleString("en-IN")}+` : "any order";
    return `Spend ${spendPart} to unlock ${getN}× from ${getDesc} ${rewardText} — ${triggerText}.`;
  }, [
    promoType,
    buyQty,
    getQty,
    getDiscountPct,
    channels,
    code,
    buyScope,
    buyTargetIds,
    getScope,
    getTargetIds,
    slabRows,
    bundlePriceRupees,
    startTime,
    endTime,
    daysOfWeek,
    minCartRupees,
    targetLookups,
  ]);

  const singleCardSubtitle =
    promoType === "bogo"
      ? "Choose whether this BOGO offer applies across your entire catalog or only selected items."
      : promoType === "slab_discount"
        ? "Quantity and spend slabs will be calculated across these eligible items."
        : promoType === "bundle_price"
          ? "Customers can mix & match any qualifying items here to unlock the combo price."
          : "Happy Hour percentage discount applies automatically to these items during the active window.";

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Sparkles className="size-5" />}
        title="Promotions Engine"
        description="Run BOGO, Buy X Get Y, quantity slabs, happy hour windows, and cart threshold freebies automatically across POS, Online Store, and Kiosk."
        chips={[
          { label: `${promotions.length} total`, tone: "neutral" },
          { label: `${activeCount} active`, tone: "success" },
          { label: `${autoAppliedCount} auto-applied`, tone: "info" },
          { label: `${totalRedemptions} redemptions`, tone: "accent" },
        ]}
        actions={
          <>
            <button
              type="button"
              onClick={() => void fetchPromotions()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              <RefreshCw className={`size-3.5 text-muted ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => openNewModal()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
            >
              <Plus className="size-4" />
              Create Promotion
            </button>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load promotions"
          message={error}
          onRetry={() => void fetchPromotions()}
          retrying={loading}
        />
      ) : null}

      {/* Main Card: Search, Filters & Promotions Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <StatusStrip status={activeCount > 0 ? "active" : "draft"} />

        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search promotion name or code..."
              className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-xs text-ink outline-none focus:border-accent"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as "all" | PromoType)}
              className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-accent"
            >
              <option value="all">All Rule Types</option>
              {(Object.keys(PROMO_TYPE_META) as PromoType[]).map((k) => (
                <option key={k} value={k}>
                  {PROMO_TYPE_META[k].label}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
              {(
                [
                  ["all", `All (${promotions.length})`],
                  ["active", `Active (${activeCount})`],
                  ["paused", `Paused (${promotions.length - activeCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                    statusFilter === key
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading && promotions.length === 0 ? (
          <div className="space-y-2 p-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-muted">
              <Sparkles className="size-5" />
            </div>
            <p className="mt-3 text-sm font-bold text-ink">No promotions found</p>
            <p className="mt-1 max-w-md text-xs text-muted">
              Create your first BOGO, Buy X Get Y, quantity slab, or happy hour offer to automatically apply savings at POS and Online Checkout.
            </p>
            <button
              type="button"
              onClick={() => openNewModal()}
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink cursor-pointer"
            >
              <Plus className="size-4" />
              Create Promotion
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-5 py-3">Promotion &amp; Trigger</th>
                  <th className="px-4 py-3">Rule &amp; Scope</th>
                  <th className="px-4 py-3">Channels</th>
                  <th className="px-4 py-3">Schedule &amp; Uses</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {filtered.map((p) => {
                  const typeMeta = PROMO_TYPE_META[p.promo_type];
                  const chs =
                    Array.isArray(p.channels) && p.channels.length > 0
                      ? p.channels
                      : (["all"] as PromoChannel[]);
                  const buySummary = resolveScopeTargetsSummary(
                    p.buy_scope || "any",
                    p.buy_target_ids,
                    targetLookups,
                  );
                  const getSummary = resolveScopeTargetsSummary(
                    p.get_scope || "same",
                    p.get_target_ids,
                    targetLookups,
                  );
                  const isThresholdFreebie = p.promo_type === "cart_threshold_freebie";
                  const isCrossBuyGet =
                    p.promo_type === "buy_x_get_y" && p.get_scope && p.get_scope !== "same";

                  return (
                    <tr key={p.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-5 py-3.5">
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-ink">{p.name}</span>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${typeMeta?.badge ?? "border-line bg-surface-muted text-muted"}`}
                            >
                              {typeMeta?.short ?? p.promo_type}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            {p.code ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-line bg-accent-soft px-2 py-0.5 font-mono font-semibold text-accent">
                                <Tag className="size-3" />
                                {p.code}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                                <Zap className="size-3" />
                                Auto-Applied
                              </span>
                            )}
                            {p.stackable ? (
                              <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
                                Stackable
                              </span>
                            ) : null}
                            <span className="text-faint">Priority #{p.priority}</span>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 max-w-[280px]">
                        <p className="font-semibold text-ink">{summarizePromoRule(p)}</p>
                        <p
                          className="mt-0.5 truncate text-[11px] text-muted"
                          title={
                            isThresholdFreebie
                              ? `Gift: ${getSummary.tooltip}`
                              : isCrossBuyGet
                                ? `Buy: ${buySummary.tooltip} → Get: ${getSummary.tooltip}`
                                : buySummary.tooltip
                          }
                        >
                          {isThresholdFreebie ? (
                            <>
                              Gift:{" "}
                              <span className="font-medium text-ink">{getSummary.text}</span>
                            </>
                          ) : isCrossBuyGet ? (
                            <>
                              Buy: <span className="font-medium text-ink">{buySummary.text}</span>
                              {" → "}Get:{" "}
                              <span className="font-medium text-ink">{getSummary.text}</span>
                            </>
                          ) : (
                            <>
                              Applies to:{" "}
                              <span className="font-medium text-ink">{buySummary.text}</span>
                            </>
                          )}
                          {p.max_discount_paise
                            ? ` · Max ₹${Math.round(p.max_discount_paise / 100)}`
                            : ""}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {chs.map((ch) => (
                            <span
                              key={ch}
                              className="inline-flex items-center rounded-lg border border-line bg-surface-muted/70 px-2 py-0.5 text-[10.5px] font-semibold text-ink"
                            >
                              {formatChannelLabel(ch)}
                            </span>
                          ))}
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <p className="num font-semibold text-ink">
                          {p.redemption_count.toLocaleString()} redemptions
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {p.starts_at || p.ends_at
                            ? `${p.starts_at ? p.starts_at.slice(0, 10) : "Now"} → ${p.ends_at ? p.ends_at.slice(0, 10) : "∞"}`
                            : "Always valid"}
                        </p>
                      </td>

                      <td className="px-4 py-3.5">
                        <StatusBadge
                          status={p.is_active ? "active" : "inactive"}
                          label={p.is_active ? "Active" : "Paused"}
                        />
                      </td>

                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggle(p)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
                          >
                            {p.is_active ? (
                              <>
                                <ToggleRight className="size-4 text-emerald-600" />
                                Pause
                              </>
                            ) : (
                              <>
                                <ToggleLeft className="size-4 text-muted" />
                                Activate
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            title="Edit promotion"
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/40 hover:text-accent cursor-pointer"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(p)}
                            title="Delete promotion"
                            className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600 transition hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Promotion Gradient Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        size="lg"
        tone="brand"
        icon={<Sparkles className="size-5" />}
        eyebrow="Omnichannel Promotions Engine"
        title={editingPromo ? `Edit Promotion · ${editingPromo.name}` : "Create Promotion Rule"}
        description="Configure BOGO, Buy X Get Y, quantity slabs, happy hour windows, and eligible items."
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              disabled={saving}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="promotion-editor-form"
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              <Check className="size-3.5" />
              {saving ? "Saving..." : editingPromo ? "Save Promotion" : "Publish Promotion"}
            </button>
          </>
        }
      >
        <form id="promotion-editor-form" onSubmit={(e) => void handleSave(e)} className="space-y-4">
          {formError ? <ErrorStateBanner title="Validation error" message={formError} /> : null}

          <div className="grid gap-3.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-ink">
                Promotion Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Weekend Buy 2 Get 1 Free on Dairy"
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">
                Promo Code <span className="font-normal text-muted">(Blank = Auto)</span>
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="Auto-apply"
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-semibold uppercase text-ink outline-none focus:border-accent"
              />
            </div>
          </div>

          {/* Promo Type Selector */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-ink">Promotion Mechanics</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(Object.keys(PROMO_TYPE_META) as PromoType[]).map((key) => {
                const selected = promoType === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setPromoType(key);
                      setFormError(null);
                      setBuyScopeError(null);
                      setGetScopeError(null);
                      if (key === "bogo") {
                        setGetScope("same");
                        setGetTargetIds([]);
                        setGetDiscountPct("100");
                      } else if (
                        key === "slab_discount" ||
                        key === "bundle_price" ||
                        key === "happy_hour"
                      ) {
                        setGetScope("same");
                        setGetTargetIds([]);
                        if (key === "happy_hour" && getDiscountPct === "100") {
                          setGetDiscountPct("15");
                        }
                      } else if (key === "cart_threshold_freebie") {
                        if (getScope === "same") {
                          setGetScope("any");
                          setGetTargetIds([]);
                        }
                      }
                    }}
                    className={`rounded-xl border p-2.5 text-left transition cursor-pointer ${
                      selected
                        ? "border-accent bg-accent-soft/65 ring-1 ring-accent/30"
                        : "border-line bg-surface hover:border-accent/40"
                    }`}
                  >
                    <p className={`text-xs font-bold ${selected ? "text-accent" : "text-ink"}`}>
                      {PROMO_TYPE_META[key].short}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-muted">
                      {PROMO_TYPE_META[key].desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Channel Pills */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-ink">Eligible Channels</label>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", "All Channels"],
                  ["pos", "POS"],
                  ["online", "Online Store"],
                  ["kiosk", "Kiosk"],
                ] as const
              ).map(([ch, label]) => {
                const active = channels.includes(ch);
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => toggleChannel(ch)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                      active
                        ? "border-accent bg-accent text-accent-ink"
                        : "border-line bg-surface text-muted hover:text-ink"
                    }`}
                  >
                    {active ? <Check className="size-3.5" /> : null}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dynamic Rule Configuration */}
          <div className="space-y-3 rounded-2xl border border-line bg-surface-muted/35 p-4">
            {promoType === "bogo" || promoType === "buy_x_get_y" ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Buy Qty (X)</label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={buyQty}
                    onChange={(e) => setBuyQty(e.target.value)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Get Qty (Y)</label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={getQty}
                    onChange={(e) => setGetQty(e.target.value)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">
                    Discount on Y (%) <span className="font-normal text-muted">(100 = Free)</span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={getDiscountPct}
                    onChange={(e) => setGetDiscountPct(e.target.value)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>
            ) : null}

            {promoType === "slab_discount" ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-ink">Quantity / Spend Slab Tiers</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSlabRows((prev) => [
                        ...prev,
                        { minQty: "", minRupees: "", mode: "pct", value: "15" },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline cursor-pointer"
                  >
                    <Plus className="size-3.5" />
                    Add Tier
                  </button>
                </div>
                {slabRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      placeholder="Min Qty (e.g. 3)"
                      value={row.minQty}
                      onChange={(e) =>
                        setSlabRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, minQty: e.target.value } : r)),
                        )
                      }
                      className="col-span-3 h-8.5 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                    />
                    <input
                      type="number"
                      min={0}
                      placeholder="Or Min ₹"
                      value={row.minRupees}
                      onChange={(e) =>
                        setSlabRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, minRupees: e.target.value } : r)),
                        )
                      }
                      className="col-span-3 h-8.5 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                    />
                    <select
                      value={row.mode}
                      onChange={(e) =>
                        setSlabRows((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, mode: e.target.value as "pct" | "flat" } : r,
                          ),
                        )
                      }
                      className="col-span-3 h-8.5 rounded-lg border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent"
                    >
                      <option value="pct">% Off</option>
                      <option value="flat">Flat ₹ Off</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      placeholder="Value"
                      value={row.value}
                      onChange={(e) =>
                        setSlabRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                        )
                      }
                      className="col-span-2 h-8.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-bold text-ink outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      disabled={slabRows.length <= 1}
                      onClick={() => setSlabRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 inline-flex size-8 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 disabled:opacity-30 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {promoType === "bundle_price" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Bundle Item Count</label>
                  <input
                    type="number"
                    min={2}
                    value={buyQty}
                    onChange={(e) => setBuyQty(e.target.value)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Fixed Bundle Price (₹)</label>
                  <input
                    type="number"
                    min={1}
                    value={bundlePriceRupees}
                    onChange={(e) => setBundlePriceRupees(e.target.value)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>
            ) : null}

            {promoType === "happy_hour" ? (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-ink">Discount (%)</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={getDiscountPct}
                      onChange={(e) => setGetDiscountPct(e.target.value)}
                      className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-ink">Start Time (24h)</label>
                    <input
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-ink">End Time (24h)</label>
                    <input
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-ink">
                    Active Days of Week <span className="font-normal text-muted">(None = Every day)</span>
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {DAY_LABELS.map((d) => {
                      const on = daysOfWeek.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() =>
                            setDaysOfWeek((prev) =>
                              prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                            on
                              ? "border-accent bg-accent text-accent-ink"
                              : "border-line bg-surface text-muted hover:text-ink"
                          }`}
                        >
                          {d.short}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}

            {promoType === "cart_threshold_freebie" ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Min Cart Spend (₹)</label>
                  <input
                    type="number"
                    min={1}
                    value={minCartRupees}
                    onChange={(e) => setMinCartRupees(e.target.value)}
                    placeholder="999"
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Freebie Qty</label>
                  <input
                    type="number"
                    min={1}
                    value={getQty}
                    onChange={(e) => setGetQty(e.target.value)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink">Discount on Freebie (%)</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={getDiscountPct}
                    onChange={(e) => setGetDiscountPct(e.target.value)}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>
            ) : null}
          </div>

          {/* Crystal-Clear Item / Category / Brand Target Selection */}
          <div className="space-y-3">
            {promoType === "buy_x_get_y" ? (
              <>
                {/* Step 1: Qualifying Buy Items */}
                <div className="space-y-3 rounded-2xl border border-accent/30 bg-surface-muted/30 p-4">
                  <div className="flex items-start gap-2.5">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-accent text-xs font-bold text-accent-ink">
                      1
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-ink">
                        Step 1 · Customer Buys (Qualifying Items)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Choose which items count toward the Buy {Math.max(1, Number(buyQty) || 1)}× requirement.
                      </p>
                    </div>
                  </div>
                  <ScopeTargetPicker
                    scope={buyScope}
                    onScopeChange={(next) => {
                      setBuyScope(next);
                      setBuyScopeError(null);
                    }}
                    selectedIds={buyTargetIds}
                    onSelectedIdsChange={(next) => {
                      setBuyTargetIds(next);
                      if (next.length > 0) setBuyScopeError(null);
                    }}
                    tone="accent"
                    anyOptionHint="Any product in your catalog counts toward the qualifying quantity."
                    categories={categories}
                    brands={brands}
                    products={products}
                    catalogLoading={catalogLoading}
                    errorMessage={buyScopeError}
                  />
                </div>

                {/* Step 2: Reward / Discounted Get Items */}
                <div className="space-y-3 rounded-2xl border border-emerald-500/35 bg-emerald-50/25 p-4 dark:border-emerald-800/60 dark:bg-emerald-950/15">
                  <div className="flex items-start gap-2.5">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-xs font-bold text-white">
                      2
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-ink">
                        Step 2 · Customer Gets (Reward / Discounted Items)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Choose which {Math.max(1, Number(getQty) || 1)}× item(s) get{" "}
                        {Number(getDiscountPct) === 100
                          ? "FREE"
                          : `${Math.max(0, Math.min(100, Number(getDiscountPct) || 0))}% off`}
                        .
                      </p>
                    </div>
                  </div>
                  <ScopeTargetPicker
                    scope={getScope}
                    onScopeChange={(next) => {
                      setGetScope(next);
                      setGetScopeError(null);
                    }}
                    selectedIds={getTargetIds}
                    onSelectedIdsChange={(next) => {
                      setGetTargetIds(next);
                      if (next.length > 0) setGetScopeError(null);
                    }}
                    includeSameOption
                    sameOptionLabel="Same items as Step 1"
                    sameOptionHint="Customer gets the discount on the exact same qualifying items selected in Step 1."
                    anyOptionHint="Customer can receive the reward on any product across the entire store."
                    tone="emerald"
                    categories={categories}
                    brands={brands}
                    products={products}
                    catalogLoading={catalogLoading}
                    errorMessage={getScopeError}
                  />
                </div>
              </>
            ) : promoType === "cart_threshold_freebie" ? (
              <>
                {/* Step 1 Summary Strip: Minimum Cart Spend */}
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-accent/25 bg-accent-soft/35 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-accent text-xs font-bold text-accent-ink">
                      1
                    </span>
                    <div>
                      <p className="text-xs font-bold text-ink">Step 1 · Minimum Cart Spend</p>
                      <p className="text-[11px] text-muted">
                        {Number(minCartRupees) > 0
                          ? `Triggered automatically when cart total reaches ₹${Number(minCartRupees).toLocaleString("en-IN")}+`
                          : "Configured in Min Cart Spend (₹) above"}
                      </p>
                    </div>
                  </div>
                  {Number(minCartRupees) > 0 ? (
                    <span className="shrink-0 rounded-lg border border-accent/30 bg-surface px-2.5 py-1 text-xs font-bold tabular-nums text-accent">
                      ₹{Number(minCartRupees).toLocaleString("en-IN")}+
                    </span>
                  ) : null}
                </div>

                {/* Step 2: Free / Discounted Gift Item(s) */}
                <div className="space-y-3 rounded-2xl border border-emerald-500/35 bg-emerald-50/25 p-4 dark:border-emerald-800/60 dark:bg-emerald-950/15">
                  <div className="flex items-start gap-2.5">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-xs font-bold text-white">
                      2
                    </span>
                    <div className="min-w-0">
                      <h3 className="flex items-center gap-1.5 text-xs font-bold text-ink">
                        <Gift className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                        Step 2 · Free / Discounted Gift Item(s)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Which gift item(s) get unlocked once the cart meets the threshold?
                      </p>
                    </div>
                  </div>
                  <ScopeTargetPicker
                    scope={getScope === "same" ? "any" : getScope}
                    onScopeChange={(next) => {
                      setGetScope(next);
                      setGetScopeError(null);
                    }}
                    selectedIds={getTargetIds}
                    onSelectedIdsChange={(next) => {
                      setGetTargetIds(next);
                      if (next.length > 0) setGetScopeError(null);
                    }}
                    tone="emerald"
                    anyOptionHint="The cheapest eligible item in the customer's cart gets unlocked as the gift."
                    categories={categories}
                    brands={brands}
                    products={products}
                    catalogLoading={catalogLoading}
                    errorMessage={getScopeError}
                  />
                </div>
              </>
            ) : (
              /* Single Unified Target Card for BOGO, Slab, Bundle, Happy Hour */
              <div className="space-y-3 rounded-2xl border border-line bg-surface-muted/35 p-4">
                <div>
                  <h3 className="text-xs font-bold text-ink">
                    Which items does this offer apply to?
                  </h3>
                  <p className="mt-0.5 text-[11px] text-muted">{singleCardSubtitle}</p>
                </div>
                <ScopeTargetPicker
                  scope={buyScope}
                  onScopeChange={(next) => {
                    setBuyScope(next);
                    setBuyScopeError(null);
                  }}
                  selectedIds={buyTargetIds}
                  onSelectedIdsChange={(next) => {
                    setBuyTargetIds(next);
                    if (next.length > 0) setBuyScopeError(null);
                  }}
                  tone="accent"
                  categories={categories}
                  brands={brands}
                  products={products}
                  catalogLoading={catalogLoading}
                  errorMessage={buyScopeError}
                />
              </div>
            )}

            {/* Live Plain-English Offer Preview Pill */}
            <div className="flex items-start gap-2 rounded-xl border border-accent/25 bg-accent-soft/45 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink">
              <Zap className="mt-0.5 size-3.5 shrink-0 text-accent" />
              <p>
                <strong className="font-bold text-accent">Live rule:</strong>{" "}
                <span>{liveRulePreview}</span>
              </p>
            </div>
          </div>

          {/* Caps, Validity & Flags */}
          <div className="grid gap-3 sm:grid-cols-4">
            {promoType !== "cart_threshold_freebie" ? (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink">Min Cart (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={minCartRupees}
                  onChange={(e) => setMinCartRupees(e.target.value)}
                  placeholder="0"
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
            ) : null}
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-ink">Max Discount Cap (₹)</label>
              <input
                type="number"
                min={0}
                value={maxDiscountRupees}
                onChange={(e) => setMaxDiscountRupees(e.target.value)}
                placeholder="No cap"
                className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-ink">Starts On</label>
              <DatePicker
                value={startsAt}
                onChange={setStartsAt}
                placeholder="Immediate"
                triggerClassName="h-9 w-full rounded-xl border-line text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-ink">Ends On</label>
              <DatePicker
                value={endsAt}
                onChange={setEndsAt}
                placeholder="No expiry"
                triggerClassName="h-9 w-full rounded-xl border-line text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted/35 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="size-3.5 rounded accent-accent"
                />
                <span>Active immediately</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={stackable}
                  onChange={(e) => setStackable(e.target.checked)}
                  className="size-3.5 rounded accent-accent"
                />
                <span>Stackable with other offers</span>
              </label>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-[11px] font-semibold text-muted">Priority</label>
              <input
                type="number"
                min={1}
                max={1000}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="h-8 w-16 rounded-lg border border-line bg-surface px-2 text-center text-xs font-bold text-ink outline-none focus:border-accent"
              />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
