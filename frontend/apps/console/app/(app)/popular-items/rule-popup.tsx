"use client";

import { formatInr } from "@selfx/types";
import { Button, Modal } from "@selfx/ui";
import {
  Check,
  Globe,
  Monitor,
  Package,
  Search,
  Smartphone,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export type TriggerType = "item" | "category" | "cart_value" | "always";
export type RuleKind = "upsell" | "recommended" | "popular";
export type RuleChannel = "online" | "pos" | "kiosk";

export const ALL_CHANNELS: RuleChannel[] = ["online", "pos", "kiosk"];

export interface StoreItemOption {
  id: string;
  sku: string;
  name?: string | null;
  name_override?: string | null;
  category?: string | null;
  category_name?: string | null;
  category_id?: string | null;
  sub_category?: string | null;
  sub_category_id?: string | null;
  selling_price_paise: number | null;
  is_available?: boolean;
  online_visible?: boolean;
  image?: string | null;
  image_url?: string | null;
  on_hand?: string | number | null;
  available?: string | number | null;
  available_qty?: string | number | null;
  track_stock?: boolean | null;
  stock_status?: string | null;
  reorder_point?: string | number | null;
}

export interface CategoryOption {
  id: string;
  name: string;
  parent_id?: string | null;
  products_count?: number;
}

export interface RuleSuggestedItemSummary {
  id: string;
  name?: string | null;
  sku?: string | null;
  selling_price_paise?: number | null;
  image?: string | null;
  image_url?: string | null;
  category?: string | null;
  is_available?: boolean;
  on_hand?: string | number | null;
  available?: string | number | null;
  available_qty?: string | number | null;
  track_stock?: boolean | null;
  stock_status?: string | null;
  reorder_point?: string | number | null;
}

export interface RuleStockHealth {
  total: number;
  in_stock: number;
  low_stock: number;
  out_of_stock: number;
}

export interface RecommendationRule {
  id: string;
  store_id?: string;
  title?: string | null;
  headline?: string | null;
  trigger_type: TriggerType;
  trigger_item_id: string | null;
  trigger_category_id: string | null;
  trigger_item?: RuleSuggestedItemSummary | null;
  trigger_item_name?: string | null;
  trigger_category?: { id: string; name: string } | null;
  trigger_category_name?: string | null;
  min_cart_paise?: number | null;
  rule_kind?: RuleKind | null;
  hide_out_of_stock?: boolean | null;
  channels?: RuleChannel[] | Partial<Record<RuleChannel, boolean>> | null;
  show_online?: boolean;
  show_pos?: boolean;
  show_kiosk?: boolean;
  show_in_online?: boolean;
  show_in_pos?: boolean;
  show_in_kiosk?: boolean;
  suggested_item_ids?: string[];
  suggested_items?: RuleSuggestedItemSummary[];
  stock_health?: RuleStockHealth | null;
  priority?: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface RecommendationRulePayload {
  trigger_type: TriggerType;
  trigger_item_id: string | null;
  trigger_category_id: string | null;
  min_cart_paise: number | null;
  headline: string | null;
  rule_kind: RuleKind;
  hide_out_of_stock: boolean;
  channels: Record<RuleChannel, boolean>;
  suggested_item_ids: string[];
  is_active: boolean;
  priority: number;
}

export type StockLevel = "in_stock" | "low_stock" | "out_of_stock";

export interface ResolvedStockInfo {
  status: StockLevel;
  qty: number | null;
  shortLabel: string;
  fullLabel: string;
  dotClass: string;
  badgeClass: string;
}

export interface StockInput {
  is_available?: boolean | null;
  track_stock?: boolean | null;
  stock_status?: string | null;
  available_qty?: string | number | null;
  available?: string | number | null;
  on_hand?: string | number | null;
  reorder_point?: string | number | null;
}

function parseOptionalNumber(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatPositiveQty(qty: number): string | null {
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (Number.isInteger(qty)) return String(qty);
  const rounded1 = qty.toFixed(1).replace(/\.0$/, "");
  if (rounded1 !== "0") return rounded1;
  const rounded2 = qty.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return rounded2 !== "0" && rounded2 !== "" ? rounded2 : null;
}

export function resolveStockInfo(item: StockInput): ResolvedStockInfo {
  const qty =
    parseOptionalNumber(item.available_qty) ??
    parseOptionalNumber(item.available) ??
    parseOptionalNumber(item.on_hand);
  const reorderPoint = parseOptionalNumber(item.reorder_point) ?? 0;
  const lowThreshold = reorderPoint > 0 ? reorderPoint : 5;

  if (item.is_available === false) {
    return {
      status: "out_of_stock",
      qty: 0,
      shortLabel: "Unavailable",
      fullLabel: "Unavailable",
      dotClass: "bg-rose-500",
      badgeClass:
        "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300",
    };
  }

  if (item.track_stock === false) {
    return {
      status: "in_stock",
      qty: null,
      shortLabel: "In stock",
      fullLabel: "In stock",
      dotClass: "bg-emerald-500",
      badgeClass:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
    };
  }

  if (item.stock_status === "out_of_stock" || (qty !== null && qty <= 0)) {
    return {
      status: "out_of_stock",
      qty: 0,
      shortLabel: "OOS",
      fullLabel: "Out of stock",
      dotClass: "bg-rose-500",
      badgeClass:
        "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300",
    };
  }

  if (item.stock_status === "low_stock" || (qty !== null && qty > 0 && qty <= lowThreshold)) {
    const numStr = qty !== null ? formatPositiveQty(qty) : null;
    return {
      status: "low_stock",
      qty,
      shortLabel: numStr !== null ? `${numStr} low` : "Low",
      fullLabel: numStr !== null ? `${numStr} low` : "Low stock",
      dotClass: "bg-amber-500",
      badgeClass:
        "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300",
    };
  }

  const numStr = qty !== null && qty > lowThreshold ? formatPositiveQty(qty) : null;
  return {
    status: "in_stock",
    qty: numStr !== null ? qty : null,
    shortLabel: numStr !== null ? numStr : "In stock",
    fullLabel: numStr !== null ? `${numStr} in stock` : "In stock",
    dotClass: "bg-emerald-500",
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
  };
}

export function resolveItemName(item: {
  name?: string | null;
  name_override?: string | null;
  sku?: string | null;
}): string {
  return (item.name || item.name_override || item.sku || "Unnamed product").trim();
}

export function resolveItemImage(item: {
  image_url?: string | null;
  image?: string | null;
}): string | null {
  const src = item.image_url || item.image || "";
  return src.trim() ? src.trim() : null;
}

export function resolveItemCategory(item: {
  category?: string | null;
  category_name?: string | null;
}): string {
  return (item.category || item.category_name || "Uncategorized").trim();
}

export function normalizeRuleChannels(rule: RecommendationRule): RuleChannel[] {
  if (Array.isArray(rule.channels)) {
    const normalized = rule.channels
      .map((c) => String(c).toLowerCase())
      .filter((c): c is RuleChannel => c === "online" || c === "pos" || c === "kiosk");
    return ALL_CHANNELS.filter((c) => normalized.includes(c));
  }
  if (rule.channels && typeof rule.channels === "object") {
    const map = rule.channels as Partial<Record<RuleChannel, boolean>>;
    return ALL_CHANNELS.filter((c) => map[c] !== false);
  }
  const hasExplicitBooleans =
    typeof rule.show_online === "boolean" ||
    typeof rule.show_pos === "boolean" ||
    typeof rule.show_kiosk === "boolean" ||
    typeof rule.show_in_online === "boolean" ||
    typeof rule.show_in_pos === "boolean" ||
    typeof rule.show_in_kiosk === "boolean";
  if (hasExplicitBooleans) {
    const out: RuleChannel[] = [];
    if ((rule.show_online ?? rule.show_in_online) !== false) out.push("online");
    if ((rule.show_pos ?? rule.show_in_pos) !== false) out.push("pos");
    if ((rule.show_kiosk ?? rule.show_in_kiosk) !== false) out.push("kiosk");
    return out;
  }
  return [...ALL_CHANNELS];
}

export function getRuleSuggestedItemIds(rule: RecommendationRule): string[] {
  if (Array.isArray(rule.suggested_item_ids) && rule.suggested_item_ids.length > 0) {
    return Array.from(new Set(rule.suggested_item_ids.map(String)));
  }
  if (Array.isArray(rule.suggested_items) && rule.suggested_items.length > 0) {
    return Array.from(new Set(rule.suggested_items.map((item) => String(item.id))));
  }
  return [];
}

export const RULE_KIND_META: Record<
  RuleKind,
  {
    label: string;
    optionLabel: string;
    railClass: string;
    badgeClass: string;
  }
> = {
  upsell: {
    label: "Cross-Sell",
    optionLabel: "Cross-Sell (Bought Together)",
    railClass: "bg-accent",
    badgeClass: "border-accent/25 bg-accent-soft text-accent",
  },
  recommended: {
    label: "Recommended",
    optionLabel: "Recommended Add-On",
    railClass: "bg-sky-500",
    badgeClass:
      "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-300",
  },
  popular: {
    label: "Popular",
    optionLabel: "Popular / Bestseller",
    railClass: "bg-amber-500",
    badgeClass:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300",
  },
};

export const CHANNEL_META: Record<RuleChannel, { label: string }> = {
  online: { label: "Online" },
  pos: { label: "POS" },
  kiosk: { label: "Kiosk" },
};

const TRIGGER_OPTIONS: Array<{ id: TriggerType; label: string }> = [
  { id: "item", label: "Product" },
  { id: "category", label: "Category" },
  { id: "cart_value", label: "Min Cart ₹" },
  { id: "always", label: "Every Checkout" },
];

function ChannelPillIcon({ channel }: { channel: RuleChannel }) {
  if (channel === "pos") return <Monitor className="h-3 w-3" />;
  if (channel === "kiosk") return <Smartphone className="h-3 w-3" />;
  return <Globe className="h-3 w-3" />;
}

interface RulePopupProps {
  open: boolean;
  onClose: () => void;
  initialRule: RecommendationRule | null;
  items: StoreItemOption[];
  categories: CategoryOption[];
  saving: boolean;
  onSave: (payload: RecommendationRulePayload, ruleId?: string) => Promise<void>;
}

export function RulePopup({
  open,
  onClose,
  initialRule,
  items,
  categories,
  saving,
  onSave,
}: RulePopupProps) {
  const isEditing = Boolean(initialRule);

  const [triggerType, setTriggerType] = useState<TriggerType>("item");
  const [triggerItemId, setTriggerItemId] = useState<string>("");
  const [triggerCategoryId, setTriggerCategoryId] = useState<string>("");
  const [minCartRupees, setMinCartRupees] = useState<string>("500");
  const [triggerSearch, setTriggerSearch] = useState<string>("");
  const [triggerPickerOpen, setTriggerPickerOpen] = useState<boolean>(true);

  const [ruleKind, setRuleKind] = useState<RuleKind>("upsell");
  const [headline, setHeadline] = useState<string>("");
  const [channels, setChannels] = useState<RuleChannel[]>([...ALL_CHANNELS]);
  const [hideOutOfStock, setHideOutOfStock] = useState<boolean>(true);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [productSearch, setProductSearch] = useState<string>("");
  const [productCategoryFilter, setProductCategoryFilter] = useState<string>("all");

  useEffect(() => {
    if (!open) return;
    if (initialRule) {
      const normalizedTrigger: TriggerType =
        initialRule.trigger_type === "item" ||
        initialRule.trigger_type === "category" ||
        initialRule.trigger_type === "cart_value" ||
        initialRule.trigger_type === "always"
          ? initialRule.trigger_type
          : "always";
      setTriggerType(normalizedTrigger);
      setTriggerItemId(initialRule.trigger_item_id || "");
      setTriggerCategoryId(initialRule.trigger_category_id || "");
      const existingPaise = Number(initialRule.min_cart_paise ?? 0);
      setMinCartRupees(
        existingPaise >= 100
          ? String(
              existingPaise % 100 === 0
                ? existingPaise / 100
                : Number((existingPaise / 100).toFixed(2)),
            )
          : "500",
      );
      setRuleKind(
        initialRule.rule_kind === "recommended" || initialRule.rule_kind === "popular"
          ? initialRule.rule_kind
          : "upsell",
      );
      setHeadline(initialRule.headline || "");
      setHideOutOfStock(initialRule.hide_out_of_stock !== false);
      const normChannels = normalizeRuleChannels(initialRule);
      setChannels(normChannels.length > 0 ? normChannels : [...ALL_CHANNELS]);
      setSelectedIds(getRuleSuggestedItemIds(initialRule));
      setTriggerPickerOpen(!initialRule.trigger_item_id);
    } else {
      setTriggerType("item");
      setTriggerItemId("");
      setTriggerCategoryId("");
      setMinCartRupees("500");
      setRuleKind("upsell");
      setHeadline("");
      setChannels([...ALL_CHANNELS]);
      setHideOutOfStock(true);
      setSelectedIds([]);
      setTriggerPickerOpen(true);
    }
    setTriggerSearch("");
    setProductSearch("");
    setProductCategoryFilter("all");
  }, [open, initialRule]);

  const itemMap = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);

  const categoryOptions = useMemo(() => {
    const map = new Map(categories.map((c) => [c.id, c]));
    if (
      initialRule?.trigger_category?.id &&
      initialRule.trigger_category.name &&
      !map.has(initialRule.trigger_category.id)
    ) {
      map.set(initialRule.trigger_category.id, {
        id: initialRule.trigger_category.id,
        name: initialRule.trigger_category.name,
      });
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, initialRule]);

  const selectedTriggerItem = useMemo<StoreItemOption | null>(() => {
    if (!triggerItemId) return null;
    const fromCatalog = itemMap.get(triggerItemId);
    if (fromCatalog) return fromCatalog;
    if (initialRule?.trigger_item && initialRule.trigger_item.id === triggerItemId) {
      return {
        id: initialRule.trigger_item.id,
        sku: initialRule.trigger_item.sku || "",
        name: initialRule.trigger_item.name || "Selected product",
        category: initialRule.trigger_item.category || null,
        selling_price_paise: initialRule.trigger_item.selling_price_paise ?? 0,
        image: initialRule.trigger_item.image ?? null,
        image_url: initialRule.trigger_item.image_url ?? null,
        is_available: initialRule.trigger_item.is_available,
        track_stock: initialRule.trigger_item.track_stock ?? null,
        stock_status: initialRule.trigger_item.stock_status ?? null,
        on_hand: initialRule.trigger_item.on_hand ?? null,
        available: initialRule.trigger_item.available ?? null,
        available_qty: initialRule.trigger_item.available_qty ?? null,
        reorder_point: initialRule.trigger_item.reorder_point ?? null,
      };
    }
    return null;
  }, [triggerItemId, itemMap, initialRule]);

  const productFilterCategories = useMemo(() => {
    const names = new Set<string>();
    items.forEach((it) => {
      const cat = (it.category || it.category_name || "").trim();
      if (cat) names.add(cat);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredTriggerItems = useMemo(() => {
    const q = triggerSearch.trim().toLowerCase();
    return items
      .filter((it) => {
        if (!q) return true;
        return (
          resolveItemName(it).toLowerCase().includes(q) ||
          (it.sku || "").toLowerCase().includes(q) ||
          resolveItemCategory(it).toLowerCase().includes(q)
        );
      })
      .slice(0, 60);
  }, [items, triggerSearch]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return items.filter((it) => {
      if (productCategoryFilter !== "all" && resolveItemCategory(it) !== productCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        resolveItemName(it).toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q) ||
        resolveItemCategory(it).toLowerCase().includes(q)
      );
    });
  }, [items, productSearch, productCategoryFilter]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const initialSuggestedMap = useMemo(
    () =>
      new Map(
        (initialRule?.suggested_items ?? []).map((item) => [String(item.id), item]),
      ),
    [initialRule],
  );

  const resolvedSelectedItems = useMemo(
    () =>
      selectedIds.map((id) => {
        const source = itemMap.get(id) ?? initialSuggestedMap.get(id);
        return {
          id,
          name: source ? resolveItemName(source) : "Product",
          image: source ? resolveItemImage(source) : null,
        };
      }),
    [selectedIds, itemMap, initialSuggestedMap],
  );

  const parsedMinCartPaise = useMemo(() => {
    const num = Number(minCartRupees);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100);
  }, [minCartRupees]);

  function handleSelectTriggerItem(itemId: string) {
    setTriggerItemId(itemId);
    setTriggerPickerOpen(false);
    setTriggerSearch("");
    setSelectedIds((prev) => prev.filter((id) => id !== itemId));
  }

  function toggleSuggested(id: string) {
    if (triggerType === "item" && id === triggerItemId) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleChannel(channel: RuleChannel) {
    setChannels((prev) => {
      if (prev.includes(channel)) {
        return prev.filter((c) => c !== channel);
      }
      return ALL_CHANNELS.filter((c) => prev.includes(c) || c === channel);
    });
  }

  const triggerReady =
    triggerType === "always" ||
    (triggerType === "item" && Boolean(triggerItemId)) ||
    (triggerType === "category" && Boolean(triggerCategoryId)) ||
    (triggerType === "cart_value" &&
      parsedMinCartPaise >= 100 &&
      parsedMinCartPaise <= 100000000);

  const canSubmit = !saving && triggerReady && selectedIds.length > 0 && channels.length > 0;

  async function handleSubmit() {
    if (!canSubmit) return;
    const payload: RecommendationRulePayload = {
      trigger_type: triggerType,
      trigger_item_id: triggerType === "item" ? triggerItemId : null,
      trigger_category_id: triggerType === "category" ? triggerCategoryId : null,
      min_cart_paise: triggerType === "cart_value" ? parsedMinCartPaise : null,
      headline: headline.trim() || null,
      rule_kind: ruleKind,
      hide_out_of_stock: hideOutOfStock,
      channels: {
        online: channels.includes("online"),
        pos: channels.includes("pos"),
        kiosk: channels.includes("kiosk"),
      },
      suggested_item_ids: selectedIds,
      is_active: initialRule ? initialRule.is_active : true,
      priority: initialRule?.priority ?? 100,
    };
    await onSave(payload, initialRule?.id);
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={isEditing ? "Edit rule" : "New rule"}
      size="lg"
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      className="max-w-[560px] rounded-2xl"
      footer={
        <div className="grid w-full grid-cols-2 gap-3">
          <Button
            variant="secondary"
            size="md"
            className="w-full"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="md"
            className="w-full"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
          >
            {saving
              ? isEditing
                ? "Saving..."
                : "Creating..."
              : isEditing
                ? "Save changes"
                : "Create rule"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Section 1 — Trigger */}
        <section className="space-y-2.5">
          <span
            id="rule-popup-trigger-label"
            className="block text-xs font-semibold text-ink"
          >
            When to show
          </span>

          <div
            role="radiogroup"
            aria-labelledby="rule-popup-trigger-label"
            className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1 sm:grid-cols-4"
          >
            {TRIGGER_OPTIONS.map((opt) => {
              const active = triggerType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setTriggerType(opt.id)}
                  className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-center text-xs transition ${
                    active
                      ? "bg-surface font-semibold text-accent shadow-2xs ring-1 ring-accent/25"
                      : "font-medium text-muted hover:text-ink"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {triggerType === "item" ? (
            selectedTriggerItem && !triggerPickerOpen ? (
              <div className="flex items-center justify-between gap-2.5 rounded-xl border border-accent/30 bg-accent-soft/25 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  {resolveItemImage(selectedTriggerItem) ? (
                    <img
                      src={resolveItemImage(selectedTriggerItem)!}
                      alt={resolveItemName(selectedTriggerItem)}
                      className="size-8 shrink-0 rounded-lg border border-line/70 bg-surface object-cover"
                    />
                  ) : (
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-accent/25 bg-surface text-accent">
                      <Package className="h-4 w-4" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-ink">
                      {resolveItemName(selectedTriggerItem)}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-muted">
                      {selectedTriggerItem.sku ? (
                        <span className="font-mono">{selectedTriggerItem.sku}</span>
                      ) : null}
                      <span className="font-semibold text-ink tabular-nums">
                        {formatInr(selectedTriggerItem.selling_price_paise ?? 0)}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTriggerPickerOpen(true);
                    setTriggerSearch("");
                  }}
                  className="shrink-0 cursor-pointer rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-accent transition hover:border-accent/40 hover:bg-accent-soft/30"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="relative flex items-center rounded-xl border border-line bg-bg/50 transition focus-within:border-accent focus-within:bg-surface focus-within:ring-2 focus-within:ring-accent/15">
                  <Search className="pointer-events-none ms-3 h-3.5 w-3.5 shrink-0 text-muted" />
                  <input
                    type="text"
                    value={triggerSearch}
                    onChange={(e) => setTriggerSearch(e.target.value)}
                    placeholder="Search trigger product..."
                    className="h-9 w-full bg-transparent px-2.5 text-[13px] text-ink outline-none placeholder:text-muted"
                  />
                  {triggerSearch ? (
                    <button
                      type="button"
                      onClick={() => setTriggerSearch("")}
                      aria-label="Clear trigger search"
                      className="me-2 grid size-5 cursor-pointer place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>

                <div className="max-h-[140px] divide-y divide-line/50 overflow-y-auto rounded-xl border border-line bg-surface">
                  {filteredTriggerItems.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-muted">
                      No matching products found.
                    </div>
                  ) : (
                    filteredTriggerItems.map((it) => {
                      const img = resolveItemImage(it);
                      const name = resolveItemName(it);
                      const stock = resolveStockInfo(it);
                      const selected = it.id === triggerItemId;
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => handleSelectTriggerItem(it.id)}
                          className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition hover:bg-surface-muted/60 ${
                            selected ? "bg-accent-soft/30" : ""
                          }`}
                        >
                          {img ? (
                            <img
                              src={img}
                              alt={name}
                              className="size-7 shrink-0 rounded-md border border-line/70 bg-bg object-cover"
                            />
                          ) : (
                            <span className="grid size-7 shrink-0 place-items-center rounded-md border border-line/70 bg-bg text-muted">
                              <Package className="h-3.5 w-3.5" />
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12.5px] font-medium text-ink">
                              {name}
                            </div>
                            {it.sku ? (
                              <div className="truncate font-mono text-[10.5px] text-muted">
                                {it.sku}
                              </div>
                            ) : null}
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${stock.badgeClass}`}
                          >
                            <span className={`size-1.5 rounded-full ${stock.dotClass}`} />
                            {stock.fullLabel}
                          </span>
                          <span className="shrink-0 text-xs font-semibold text-ink tabular-nums">
                            {formatInr(it.selling_price_paise ?? 0)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )
          ) : triggerType === "category" ? (
            <select
              aria-label="Trigger category"
              value={triggerCategoryId}
              onChange={(e) => setTriggerCategoryId(e.target.value)}
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
            >
              <option value="">Select a category...</option>
              {categoryOptions.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          ) : triggerType === "cart_value" ? (
            <div className="space-y-1">
              <div className="flex items-center rounded-xl border border-line bg-surface transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
                <span className="ps-3 text-sm font-semibold text-muted">₹</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={1000000}
                  step="1"
                  value={minCartRupees}
                  onChange={(e) => setMinCartRupees(e.target.value)}
                  placeholder="e.g. 500"
                  aria-label="Minimum cart amount in rupees"
                  className="h-9.5 w-full bg-transparent px-2 text-sm font-medium text-ink outline-none tabular-nums placeholder:font-normal placeholder:text-muted"
                />
              </div>
              {minCartRupees !== "" && parsedMinCartPaise < 100 ? (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  Enter a cart threshold of at least ₹1.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="rounded-xl border border-line/70 bg-bg/50 px-3 py-2 text-xs text-muted">
              Shows on every checkout across selected channels.
            </p>
          )}
        </section>

        {/* Section 2 — Compact Rule Settings */}
        <section className="space-y-2.5 rounded-xl border border-line/80 bg-bg/45 p-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="rule-popup-kind"
                className="mb-1 block text-[11.5px] font-semibold text-muted"
              >
                Rule type
              </label>
              <select
                id="rule-popup-kind"
                value={ruleKind}
                onChange={(e) => setRuleKind(e.target.value as RuleKind)}
                className="h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              >
                <option value="upsell">{RULE_KIND_META.upsell.optionLabel}</option>
                <option value="recommended">{RULE_KIND_META.recommended.optionLabel}</option>
                <option value="popular">{RULE_KIND_META.popular.optionLabel}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="rule-popup-headline"
                className="mb-1 block text-[11.5px] font-semibold text-muted"
              >
                Shelf title (optional)
              </label>
              <input
                id="rule-popup-headline"
                type="text"
                maxLength={120}
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder="e.g. Frequently bought together"
                className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none transition placeholder:text-muted/75 focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Sales channels">
              {ALL_CHANNELS.map((ch) => {
                const active = channels.includes(ch);
                return (
                  <button
                    key={ch}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleChannel(ch)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition ${
                      active
                        ? "border-accent/35 bg-accent-soft font-semibold text-accent"
                        : "border-line bg-surface font-medium text-muted hover:border-line hover:text-ink"
                    }`}
                  >
                    <ChannelPillIcon channel={ch} />
                    <span>{CHANNEL_META[ch].label}</span>
                  </button>
                );
              })}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-ink select-none">
              <input
                type="checkbox"
                checked={hideOutOfStock}
                onChange={(e) => setHideOutOfStock(e.target.checked)}
                className="size-4 cursor-pointer rounded border-line accent-accent"
              />
              <span>Hide out-of-stock</span>
            </label>
          </div>

          {channels.length === 0 ? (
            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
              Select at least one channel.
            </p>
          ) : null}
        </section>

        {/* Section 3 — Products to suggest */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">Products to suggest</span>
            <span className="inline-flex items-center rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent tabular-nums">
              {selectedIds.length} selected
            </span>
          </div>

          {resolvedSelectedItems.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {resolvedSelectedItems.map((sel) => (
                <span
                  key={sel.id}
                  className="inline-flex max-w-[190px] items-center gap-1.5 rounded-full border border-accent/25 bg-accent-soft/35 py-0.5 ps-1 pe-1.5 text-[11.5px] font-medium text-ink"
                >
                  {sel.image ? (
                    <img
                      src={sel.image}
                      alt={sel.name}
                      className="size-5 shrink-0 rounded-full border border-line/60 bg-surface object-cover"
                    />
                  ) : (
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-surface text-muted">
                      <Package className="h-3 w-3" />
                    </span>
                  )}
                  <span className="truncate">{sel.name}</span>
                  <button
                    type="button"
                    onClick={() => toggleSuggested(sel.id)}
                    aria-label={`Remove ${sel.name}`}
                    className="grid size-4 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition hover:bg-accent/15 hover:text-ink"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="cursor-pointer px-1.5 py-0.5 text-[11.5px] font-semibold text-muted transition hover:text-rose-600 dark:hover:text-rose-400"
              >
                Clear
              </button>
            </div>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex min-w-0 flex-1 items-center rounded-xl border border-line bg-bg/50 transition focus-within:border-accent focus-within:bg-surface focus-within:ring-2 focus-within:ring-accent/15">
              <Search className="pointer-events-none ms-3 h-3.5 w-3.5 shrink-0 text-muted" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Search by name or SKU..."
                className="h-9 w-full bg-transparent px-2.5 text-[13px] text-ink outline-none placeholder:text-muted"
              />
              {productSearch ? (
                <button
                  type="button"
                  onClick={() => setProductSearch("")}
                  aria-label="Clear product search"
                  className="me-2 grid size-5 cursor-pointer place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>

            <select
              aria-label="Filter products by category"
              value={productCategoryFilter}
              onChange={(e) => setProductCategoryFilter(e.target.value)}
              className="h-9 rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15 sm:w-[164px]"
            >
              <option value="all">All categories</option>
              {productFilterCategories.map((catName) => (
                <option key={catName} value={catName}>
                  {catName}
                </option>
              ))}
            </select>
          </div>

          <div className="max-h-[220px] divide-y divide-line/50 overflow-y-auto rounded-xl border border-line bg-surface">
            {filteredProducts.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-muted">
                No products match your search.
              </div>
            ) : (
              filteredProducts.map((it) => {
                const img = resolveItemImage(it);
                const name = resolveItemName(it);
                const stock = resolveStockInfo(it);
                const isSelected = selectedSet.has(it.id);
                const isTriggerSelf = triggerType === "item" && triggerItemId === it.id;

                return (
                  <button
                    key={it.id}
                    type="button"
                    disabled={isTriggerSelf}
                    onClick={() => toggleSuggested(it.id)}
                    className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition ${
                      isTriggerSelf
                        ? "cursor-not-allowed bg-bg/40 opacity-55"
                        : isSelected
                          ? "cursor-pointer bg-accent-soft/25 hover:bg-accent-soft/35"
                          : "cursor-pointer hover:bg-surface-muted/55"
                    }`}
                  >
                    {img ? (
                      <img
                        src={img}
                        alt={name}
                        className="size-[34px] shrink-0 rounded-lg border border-line/70 bg-bg object-cover"
                      />
                    ) : (
                      <span className="grid size-[34px] shrink-0 place-items-center rounded-lg border border-line/70 bg-bg text-muted">
                        <Package className="h-4 w-4" />
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-ink">{name}</div>
                      {it.sku ? (
                        <div className="truncate font-mono text-[11px] text-muted">{it.sku}</div>
                      ) : null}
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${stock.badgeClass}`}
                    >
                      <span className={`size-1.5 rounded-full ${stock.dotClass}`} />
                      {stock.fullLabel}
                    </span>

                    <span className="min-w-[56px] shrink-0 text-right text-[12.5px] font-semibold text-ink tabular-nums">
                      {formatInr(it.selling_price_paise ?? 0)}
                    </span>

                    {isTriggerSelf ? (
                      <span className="shrink-0 rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                        Trigger
                      </span>
                    ) : (
                      <span
                        className={`grid size-5 shrink-0 place-items-center rounded-md border transition ${
                          isSelected
                            ? "border-accent bg-accent text-accent-ink"
                            : "border-line bg-surface"
                        }`}
                      >
                        {isSelected ? <Check className="h-3.5 w-3.5" /> : null}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}
