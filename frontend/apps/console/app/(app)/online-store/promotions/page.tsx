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
  Check,
  Clock,
  Gift,
  Layers,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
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

interface TargetOption {
  id: string;
  label: string;
  sub?: string;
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

const QUICK_TEMPLATES: Array<{
  key: string;
  title: string;
  subtitle: string;
  icon: typeof Gift;
  accent: string;
  preset: {
    name: string;
    promo_type: PromoType;
    buy_qty: number;
    get_qty: number;
    get_discount_pct: number;
    buy_scope: PromoScope;
    get_scope: PromoScope;
    min_cart_rupees: string;
    days_of_week: number[];
    start_time: string;
    end_time: string;
    slabs: SlabRowDraft[];
  };
}> = [
  {
    key: "bogo",
    title: "Buy 1 Get 1 Free",
    subtitle: "Same-item BOGO · Auto-applied",
    icon: Gift,
    accent: "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200/80 dark:border-emerald-900/60",
    preset: {
      name: "Buy 1 Get 1 Free",
      promo_type: "bogo",
      buy_qty: 1,
      get_qty: 1,
      get_discount_pct: 100,
      buy_scope: "any",
      get_scope: "same",
      min_cart_rupees: "",
      days_of_week: [],
      start_time: "",
      end_time: "",
      slabs: [],
    },
  },
  {
    key: "b2g1_50",
    title: "Buy 2 Get 1 @ 50% Off",
    subtitle: "Multi-buy basket booster",
    icon: Percent,
    accent: "text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-950/40 border-violet-200/80 dark:border-violet-900/60",
    preset: {
      name: "Buy 2 Get 1 at 50% Off",
      promo_type: "buy_x_get_y",
      buy_qty: 2,
      get_qty: 1,
      get_discount_pct: 50,
      buy_scope: "any",
      get_scope: "same",
      min_cart_rupees: "",
      days_of_week: [],
      start_time: "",
      end_time: "",
      slabs: [],
    },
  },
  {
    key: "slab_3_10",
    title: "Quantity Slab 3+ Save 10%",
    subtitle: "Tiered bulk savings (3+ / 6+)",
    icon: Layers,
    accent: "text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/40 border-sky-200/80 dark:border-sky-900/60",
    preset: {
      name: "Buy 3+ Save 10% (6+ Save 15%)",
      promo_type: "slab_discount",
      buy_qty: 3,
      get_qty: 1,
      get_discount_pct: 10,
      buy_scope: "any",
      get_scope: "same",
      min_cart_rupees: "",
      days_of_week: [],
      start_time: "",
      end_time: "",
      slabs: [
        { minQty: "3", minRupees: "", mode: "pct", value: "10" },
        { minQty: "6", minRupees: "", mode: "pct", value: "15" },
      ],
    },
  },
  {
    key: "happy_hour",
    title: "Happy Hour Window",
    subtitle: "Weekday 14:00–17:00 · 15% Off",
    icon: Clock,
    accent: "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200/80 dark:border-amber-900/60",
    preset: {
      name: "Afternoon Happy Hour (15% Off)",
      promo_type: "happy_hour",
      buy_qty: 1,
      get_qty: 1,
      get_discount_pct: 15,
      buy_scope: "any",
      get_scope: "same",
      min_cart_rupees: "",
      days_of_week: [1, 2, 3, 4, 5],
      start_time: "14:00",
      end_time: "17:00",
      slabs: [],
    },
  },
  {
    key: "cart_freebie",
    title: "Cart Threshold Freebie",
    subtitle: "Spend ₹999+ · Unlock 1 Free Gift",
    icon: ShoppingBag,
    accent: "text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border-rose-200/80 dark:border-rose-900/60",
    preset: {
      name: "Free Gift on Orders Above ₹999",
      promo_type: "cart_threshold_freebie",
      buy_qty: 1,
      get_qty: 1,
      get_discount_pct: 100,
      buy_scope: "any",
      get_scope: "any",
      min_cart_rupees: "999",
      days_of_week: [],
      start_time: "",
      end_time: "",
      slabs: [],
    },
  },
];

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
  if (scope === "same") return "Same Pool";
  if (scope === "category") return count > 0 ? `${count} Categor${count === 1 ? "y" : "ies"}` : "Category";
  if (scope === "brand") return count > 0 ? `${count} Brand${count === 1 ? "" : "s"}` : "Brand";
  return count > 0 ? `${count} Product${count === 1 ? "" : "s"}` : "Specific Products";
}

export default function OnlineStorePromotionsPage() {
  const [promotions, setPromotions] = useState<PromotionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | PromoType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "paused">("all");

  // Catalog lookup options for Scope Pickers
  const [categories, setCategories] = useState<TargetOption[]>([]);
  const [brands, setBrands] = useState<TargetOption[]>([]);
  const [products, setProducts] = useState<TargetOption[]>([]);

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
  const [targetSearch, setTargetSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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

  // Load categories, brands & sample store products once for scope pickers
  useEffect(() => {
    let mounted = true;
    void fetchPromotions();
    void Promise.all([
      apiJson<Array<{ id: string; name: string }>>("/api/v1/catalog/own/categories").catch(() => []),
      apiJson<Array<{ id: string; name: string }>>("/api/v1/catalog/own/brands").catch(() => []),
      apiJson<{ stores?: Array<{ id: string }> } | Array<{ id: string }>>("/api/v1/stores").catch(() => []),
    ]).then(async ([cats, brs, stRes]) => {
      if (!mounted) return;
      setCategories(
        (Array.isArray(cats) ? cats : []).map((c) => ({ id: c.id, label: c.name })),
      );
      setBrands(
        (Array.isArray(brs) ? brs : []).map((b) => ({ id: b.id, label: b.name })),
      );
      const storesArr = Array.isArray(stRes)
        ? stRes
        : Array.isArray(stRes?.stores)
          ? stRes.stores
          : [];
      const firstStoreId = storesArr[0]?.id;
      if (firstStoreId) {
        try {
          const itemsRes = await apiJson<
            | Array<{ id: string; sku?: string; name?: string; name_override?: string }>
            | { items?: Array<{ id: string; sku?: string; name?: string; name_override?: string }> }
          >(`/api/v1/stores/${firstStoreId}/items?per_page=100`);
          const list = Array.isArray(itemsRes)
            ? itemsRes
            : Array.isArray(itemsRes?.items)
              ? itemsRes.items
              : [];
          if (mounted) {
            setProducts(
              list.map((it) => ({
                id: it.id,
                label: it.name_override || it.name || it.sku || "Product",
                sub: it.sku,
              })),
            );
          }
        } catch {
          // non-fatal
        }
      }
    });
    return () => {
      mounted = false;
    };
  }, [fetchPromotions]);

  function openNewModal(templateKey?: string) {
    setEditingPromo(null);
    setFormError(null);
    setTargetSearch("");
    const tpl = QUICK_TEMPLATES.find((t) => t.key === templateKey)?.preset;
    if (tpl) {
      setName(tpl.name);
      setCode("");
      setPromoType(tpl.promo_type);
      setChannels(["pos", "online", "kiosk"]);
      setBuyScope(tpl.buy_scope);
      setBuyTargetIds([]);
      setBuyQty(String(tpl.buy_qty));
      setGetScope(tpl.get_scope);
      setGetTargetIds([]);
      setGetQty(String(tpl.get_qty));
      setGetDiscountPct(String(tpl.get_discount_pct));
      setSlabRows(
        tpl.slabs.length > 0
          ? tpl.slabs
          : [{ minQty: "3", minRupees: "", mode: "pct", value: "10" }],
      );
      setBundlePriceRupees("199");
      setMinCartRupees(tpl.min_cart_rupees);
      setMaxDiscountRupees("");
      setDaysOfWeek(tpl.days_of_week);
      setStartTime(tpl.start_time);
      setEndTime(tpl.end_time);
      setStartsAt("");
      setEndsAt("");
      setPriority("10");
      setStackable(false);
      setIsActive(true);
    } else {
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
    }
    setModalOpen(true);
  }

  function openEditModal(p: PromotionRecord) {
    setEditingPromo(p);
    setFormError(null);
    setTargetSearch("");
    setName(p.name);
    setCode(p.code ?? "");
    setPromoType(p.promo_type);
    setChannels(
      Array.isArray(p.channels) && p.channels.length > 0 ? p.channels : ["all"],
    );
    setBuyScope(p.buy_scope || "any");
    setBuyTargetIds(Array.isArray(p.buy_target_ids) ? p.buy_target_ids : []);
    setBuyQty(String(p.buy_qty ?? 1));
    setGetScope(p.get_scope || "same");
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

  function toggleTargetId(
    id: string,
    setter: React.Dispatch<React.SetStateAction<string[]>>,
  ) {
    setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setFormError("Promotion name is required.");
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

    const payload = {
      name: name.trim(),
      code: code.trim() ? code.trim().toUpperCase() : null,
      promo_type: promoType,
      channels,
      buy_scope: buyScope,
      buy_target_ids: buyScope === "any" || buyScope === "same" ? null : buyTargetIds,
      buy_qty: parsedBuyQty,
      get_scope: promoType === "bogo" ? "same" : getScope,
      get_target_ids:
        promoType === "bogo" || getScope === "any" || getScope === "same" ? null : getTargetIds,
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
    setFormError(null);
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

  function optionsForScope(scope: PromoScope): TargetOption[] {
    if (scope === "category") return categories;
    if (scope === "brand") return brands;
    if (scope === "item") return products;
    return [];
  }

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

      {/* 1-Click Quick Templates Strip */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted">
            <Zap className="size-3.5 text-accent" />
            1-Click Quick Templates
          </h2>
          <span className="text-[11px] text-muted">Click any template to pre-configure and launch</span>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {QUICK_TEMPLATES.map((tpl) => {
            const Icon = tpl.icon;
            return (
              <button
                key={tpl.key}
                type="button"
                onClick={() => openNewModal(tpl.key)}
                className="group flex flex-col justify-between rounded-2xl border border-line bg-surface p-3.5 text-left transition hover:border-accent/45 hover:bg-surface-muted/40 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className={`flex size-8 items-center justify-center rounded-xl border ${tpl.accent}`}>
                    <Icon className="size-4" />
                  </div>
                  <span className="rounded-lg bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-muted group-hover:bg-accent group-hover:text-accent-ink">
                    Use →
                  </span>
                </div>
                <div className="mt-3">
                  <p className="text-xs font-bold text-ink">{tpl.title}</p>
                  <p className="mt-0.5 text-[11px] text-muted">{tpl.subtitle}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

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
              Pick a 1-click quick template above or create a custom BOGO, quantity slab, or happy hour offer.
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
                  const chs = Array.isArray(p.channels) && p.channels.length > 0 ? p.channels : (["all"] as PromoChannel[]);
                  const targetCount = Array.isArray(p.buy_target_ids) ? p.buy_target_ids.length : 0;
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

                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-ink">{summarizePromoRule(p)}</p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          Scope: <span className="font-medium text-ink">{formatScopeLabel(p.buy_scope, targetCount)}</span>
                          {p.max_discount_paise ? ` · Max ₹${Math.round(p.max_discount_paise / 100)}` : ""}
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
        description="Configure BOGO, Buy X Get Y, quantity slabs, happy hour windows, and scope targets."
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
                      if (key === "bogo") {
                        setGetScope("same");
                        setGetDiscountPct("100");
                      } else if (key === "happy_hour" && getDiscountPct === "100") {
                        setGetDiscountPct("15");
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

          {/* Scope Picker (All / Category / Brand / Specific Products) */}
          <div className="space-y-3 rounded-2xl border border-line bg-surface-muted/35 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Qualifying Buy Scope</label>
                <select
                  value={buyScope}
                  onChange={(e) => {
                    setBuyScope(e.target.value as PromoScope);
                    setBuyTargetIds([]);
                  }}
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="any">All Products</option>
                  <option value="category">Specific Categories</option>
                  <option value="brand">Specific Brands</option>
                  <option value="item">Specific Products</option>
                </select>
              </div>

              {promoType === "buy_x_get_y" || promoType === "cart_threshold_freebie" ? (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Reward / Get Scope</label>
                  <select
                    value={getScope}
                    onChange={(e) => {
                      setGetScope(e.target.value as PromoScope);
                      setGetTargetIds([]);
                    }}
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  >
                    {promoType === "buy_x_get_y" ? <option value="same">Same Item Pool</option> : null}
                    <option value="any">Any Product</option>
                    <option value="category">Specific Categories</option>
                    <option value="brand">Specific Brands</option>
                    <option value="item">Specific Products</option>
                  </select>
                </div>
              ) : null}
            </div>

            {/* Buy Target Multi-Select Chips */}
            {buyScope !== "any" && buyScope !== "same" ? (
              <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-ink">
                    Select Qualifying {buyScope === "category" ? "Categories" : buyScope === "brand" ? "Brands" : "Products"} ({buyTargetIds.length} selected)
                  </span>
                  <input
                    type="text"
                    value={targetSearch}
                    onChange={(e) => setTargetSearch(e.target.value)}
                    placeholder="Filter list..."
                    className="h-7 w-40 rounded-lg border border-line bg-surface-muted/40 px-2 text-[11px] text-ink outline-none focus:border-accent"
                  />
                </div>
                <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                  {optionsForScope(buyScope)
                    .filter((o) =>
                      !targetSearch.trim() ||
                      o.label.toLowerCase().includes(targetSearch.toLowerCase()) ||
                      (o.sub ?? "").toLowerCase().includes(targetSearch.toLowerCase()),
                    )
                    .map((opt) => {
                      const picked = buyTargetIds.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => toggleTargetId(opt.id, setBuyTargetIds)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                            picked
                              ? "border-accent bg-accent text-accent-ink"
                              : "border-line bg-surface-muted/50 text-ink hover:border-accent/40"
                          }`}
                        >
                          {picked ? <Check className="size-3" /> : null}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  {optionsForScope(buyScope).length === 0 ? (
                    <span className="text-[11px] text-muted">No catalog entries available for this scope yet.</span>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* Get Target Multi-Select Chips */}
            {(promoType === "buy_x_get_y" || promoType === "cart_threshold_freebie") &&
            getScope !== "any" &&
            getScope !== "same" ? (
              <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                <span className="block text-[11px] font-semibold text-ink">
                  Select Reward / Freebie {getScope === "category" ? "Categories" : getScope === "brand" ? "Brands" : "Products"} ({getTargetIds.length} selected)
                </span>
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                  {optionsForScope(getScope).map((opt) => {
                    const picked = getTargetIds.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleTargetId(opt.id, setGetTargetIds)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                          picked
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-line bg-surface-muted/50 text-ink hover:border-accent/40"
                        }`}
                      >
                        {picked ? <Check className="size-3" /> : null}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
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
