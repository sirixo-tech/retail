"use client";

import { formatInr } from "@selfx/types";
import { Button, confirmAction, notify } from "@selfx/ui";
import {
  Copy,
  FolderTree,
  Gift,
  IndianRupee,
  Layers,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CHANNEL_META,
  getRuleSuggestedItemIds,
  normalizeRuleChannels,
  resolveItemImage,
  resolveItemName,
  resolveStockInfo,
  RULE_KIND_META,
  RulePopup,
  type CategoryOption,
  type RecommendationRule,
  type RecommendationRulePayload,
  type ResolvedStockInfo,
  type RuleKind,
  type StoreItemOption,
} from "./rule-popup";

type FilterTab = "all" | "item" | "category" | "cart_value" | "always" | "paused";

interface ResolvedSuggestedRow {
  id: string;
  name: string;
  sku: string;
  image: string | null;
  selling_price_paise: number;
  stock: ResolvedStockInfo;
}

interface ComputedStockHealth {
  total: number;
  available: number;
  low_stock: number;
  out_of_stock: number;
}

function csrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function friendlyApiError(raw: unknown, fallback: string): string {
  const msg = typeof raw === "string" ? raw.trim() : "";
  if (!msg || /SQLSTATE|Connection:\s*\w+|SELECT\s+|INSERT\s+INTO|UPDATE\s+"/i.test(msg)) {
    return fallback;
  }
  return msg.length > 180 ? `${msg.slice(0, 177)}...` : msg;
}

function extractRuleFromResponse(body: unknown): RecommendationRule | null {
  if (!body || typeof body !== "object") return null;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object") return null;
  if ("id" in data && typeof (data as { id?: unknown }).id === "string") {
    return data as RecommendationRule;
  }
  if (
    "rule" in data &&
    (data as { rule?: unknown }).rule &&
    typeof (data as { rule?: unknown }).rule === "object"
  ) {
    return (data as { rule: RecommendationRule }).rule;
  }
  return null;
}

export default function PopularItemsPage() {
  const [storeId, setStoreId] = useState("");
  const [rules, setRules] = useState<RecommendationRule[]>([]);
  const [items, setItems] = useState<StoreItemOption[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<FilterTab>("all");

  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});
  const [duplicatingIds, setDuplicatingIds] = useState<Record<string, boolean>>({});
  const [deletingIds, setDeletingIds] = useState<Record<string, boolean>>({});

  const [popupOpen, setPopupOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RecommendationRule | null>(null);
  const [savingRule, setSavingRule] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await fetch("/api/v1/auth/staff/me", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const meBody = await meRes.json().catch(() => null);
      const sId = String(
        meBody?.data?.active_store_id ||
          meBody?.data?.store?.id ||
          meBody?.data?.stores?.[0]?.id ||
          "",
      );
      if (!sId) {
        setLoading(false);
        return;
      }
      setStoreId(sId);

      const [rulesRes, itemsRes, catResPrimary] = await Promise.all([
        fetch(`/api/v1/stores/${sId}/recommendation-rules`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
        fetch(`/api/v1/stores/${sId}/items`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
        fetch("/api/v1/catalog/own/categories", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);

      let loadedItems: StoreItemOption[] = [];
      if (itemsRes?.ok) {
        const ib = await itemsRes.json().catch(() => null);
        loadedItems = (Array.isArray(ib?.data) ? ib.data : []) as StoreItemOption[];
        setItems(loadedItems);
      }

      const categoryMap = new Map<string, CategoryOption>();
      if (catResPrimary?.ok) {
        const cb = await catResPrimary.json().catch(() => null);
        const rows = (Array.isArray(cb?.data) ? cb.data : []) as CategoryOption[];
        rows.forEach((cat) => {
          if (cat?.id && cat?.name) {
            categoryMap.set(String(cat.id), {
              id: String(cat.id),
              name: String(cat.name),
              parent_id: cat.parent_id ?? null,
              products_count:
                typeof cat.products_count === "number" ? cat.products_count : undefined,
            });
          }
        });
      }
      loadedItems.forEach((it) => {
        const cid = it.category_id ? String(it.category_id) : "";
        const cname = (it.category || it.category_name || "").trim();
        if (cid && cname && !categoryMap.has(cid)) {
          categoryMap.set(cid, { id: cid, name: cname });
        }
      });
      setCategories(
        Array.from(categoryMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
      );

      if (rulesRes?.ok) {
        const rb = await rulesRes.json().catch(() => null);
        const rawData = rb?.data;
        if (Array.isArray(rawData)) {
          setRules(rawData as RecommendationRule[]);
        } else if (rawData && Array.isArray(rawData.rules)) {
          setRules(rawData.rules as RecommendationRule[]);
        } else {
          setRules([]);
        }
      } else if (rulesRes && rulesRes.status !== 404) {
        const errBody = await rulesRes.json().catch(() => null);
        notify.error(
          friendlyApiError(
            errBody?.error?.message || errBody?.message,
            "Could not load cross-sell rules. Please try again.",
          ),
        );
      }
    } catch {
      notify.error("Could not load cross-sell rules.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const itemMap = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const categoryMap = useMemo(() => new Map(categories.map((cat) => [cat.id, cat])), [categories]);

  const resolveTriggerItem = useCallback(
    (rule: RecommendationRule) => {
      const fromCatalog = rule.trigger_item_id ? itemMap.get(rule.trigger_item_id) : undefined;
      const fromRule = rule.trigger_item ?? undefined;
      if (!fromCatalog && !fromRule) return null;
      return {
        name:
          fromRule?.name ||
          (fromCatalog ? resolveItemName(fromCatalog) : rule.trigger_item_name || "Selected product"),
        sku: fromRule?.sku || fromCatalog?.sku || "",
        image:
          (fromRule ? resolveItemImage(fromRule) : null) ||
          (fromCatalog ? resolveItemImage(fromCatalog) : null),
      };
    },
    [itemMap],
  );

  const resolveTriggerMeta = useCallback(
    (rule: RecommendationRule): { eyebrow: string; title: string } => {
      if (rule.trigger_type === "item") {
        const trig = resolveTriggerItem(rule);
        const name = trig?.name || rule.trigger_item_name || "Selected product";
        return { eyebrow: "WHEN IN CART", title: name };
      }
      if (rule.trigger_type === "category") {
        const catName =
          rule.trigger_category?.name ||
          rule.trigger_category_name ||
          (rule.trigger_category_id ? categoryMap.get(rule.trigger_category_id)?.name : undefined) ||
          "Selected category";
        return { eyebrow: "WHEN CATEGORY IN CART", title: catName };
      }
      if (rule.trigger_type === "cart_value") {
        const formatted = formatInr(Number(rule.min_cart_paise ?? 0));
        return { eyebrow: "MIN CART THRESHOLD", title: `Cart ≥ ${formatted}` };
      }
      return { eyebrow: "AT EVERY CHECKOUT", title: "Every checkout" };
    },
    [resolveTriggerItem, categoryMap],
  );

  const resolveSuggestedRows = useCallback(
    (rule: RecommendationRule): ResolvedSuggestedRow[] => {
      if (Array.isArray(rule.suggested_items) && rule.suggested_items.length > 0) {
        return rule.suggested_items.map((row) => {
          const catalogMatch = itemMap.get(String(row.id));
          return {
            id: String(row.id),
            name:
              row.name ||
              (catalogMatch ? resolveItemName(catalogMatch) : row.sku || "Product"),
            sku: row.sku || catalogMatch?.sku || "",
            image:
              resolveItemImage(row) ||
              (catalogMatch ? resolveItemImage(catalogMatch) : null),
            selling_price_paise:
              typeof row.selling_price_paise === "number"
                ? row.selling_price_paise
                : (catalogMatch?.selling_price_paise ?? 0),
            stock: resolveStockInfo({
              is_available:
                typeof row.is_available === "boolean"
                  ? row.is_available
                  : catalogMatch?.is_available,
              track_stock:
                typeof row.track_stock === "boolean"
                  ? row.track_stock
                  : catalogMatch?.track_stock,
              stock_status: row.stock_status ?? catalogMatch?.stock_status,
              available_qty: row.available_qty ?? catalogMatch?.available_qty,
              available: row.available ?? catalogMatch?.available,
              on_hand: row.on_hand ?? catalogMatch?.on_hand,
              reorder_point: row.reorder_point ?? catalogMatch?.reorder_point,
            }),
          };
        });
      }
      const ids = getRuleSuggestedItemIds(rule);
      return ids.map((id) => {
        const found = itemMap.get(id);
        return {
          id,
          name: found ? resolveItemName(found) : "Product",
          sku: found?.sku || "",
          image: found ? resolveItemImage(found) : null,
          selling_price_paise: found?.selling_price_paise ?? 0,
          stock: found
            ? resolveStockInfo(found)
            : resolveStockInfo({ is_available: true, track_stock: false }),
        };
      });
    },
    [itemMap],
  );

  const computeStockHealth = useCallback(
    (suggestedRows: ResolvedSuggestedRow[]): ComputedStockHealth => {
      let available = 0;
      let low_stock = 0;
      let out_of_stock = 0;
      for (const row of suggestedRows) {
        if (row.stock.status === "out_of_stock") {
          out_of_stock += 1;
        } else {
          available += 1;
          if (row.stock.status === "low_stock") {
            low_stock += 1;
          }
        }
      }
      return {
        total: suggestedRows.length,
        available,
        low_stock,
        out_of_stock,
      };
    },
    [],
  );

  const tabCounts = useMemo(() => {
    let item = 0;
    let category = 0;
    let cart_value = 0;
    let always = 0;
    let paused = 0;
    for (const r of rules) {
      if (r.trigger_type === "item") item += 1;
      else if (r.trigger_type === "category") category += 1;
      else if (r.trigger_type === "cart_value") cart_value += 1;
      else always += 1;
      if (!r.is_active) paused += 1;
    }
    return {
      all: rules.length,
      item,
      category,
      cart_value,
      always,
      paused,
    };
  }, [rules]);

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter((rule) => {
      if (activeTab === "paused" && rule.is_active) return false;
      if (
        activeTab !== "all" &&
        activeTab !== "paused" &&
        rule.trigger_type !== activeTab
      ) {
        return false;
      }
      if (!q) return true;
      const { title } = resolveTriggerMeta(rule);
      if (title.toLowerCase().includes(q)) return true;
      if (rule.headline && rule.headline.toLowerCase().includes(q)) return true;
      const suggested = resolveSuggestedRows(rule);
      return suggested.some(
        (row) => row.name.toLowerCase().includes(q) || row.sku.toLowerCase().includes(q),
      );
    });
  }, [rules, activeTab, search, resolveTriggerMeta, resolveSuggestedRows]);

  function openCreatePopup() {
    setEditingRule(null);
    setPopupOpen(true);
  }

  function openEditPopup(rule: RecommendationRule) {
    setEditingRule(rule);
    setPopupOpen(true);
  }

  async function handleSaveRule(payload: RecommendationRulePayload, ruleId?: string) {
    if (!storeId) return;
    setSavingRule(true);
    try {
      const isEdit = Boolean(ruleId);
      const url = isEdit
        ? `/api/v1/stores/${storeId}/recommendation-rules/${ruleId}`
        : `/api/v1/stores/${storeId}/recommendation-rules`;
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify(payload),
      });

      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          friendlyApiError(
            body?.error?.message || body?.message,
            isEdit ? "Could not update rule." : "Could not create rule.",
          ),
        );
      }

      const saved = extractRuleFromResponse(body);
      if (saved) {
        setRules((prev) =>
          isEdit ? prev.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...prev],
        );
      } else {
        await loadAll();
      }

      setPopupOpen(false);
      setEditingRule(null);
      notify.success(isEdit ? "Rule updated." : "Rule created.");
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : "Could not save rule.");
    } finally {
      setSavingRule(false);
    }
  }

  async function handleDuplicateRule(rule: RecommendationRule) {
    if (!storeId || duplicatingIds[rule.id]) return;
    setDuplicatingIds((prev) => ({ ...prev, [rule.id]: true }));
    try {
      const res = await fetch(
        `/api/v1/stores/${storeId}/recommendation-rules/${rule.id}/duplicate`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "X-XSRF-TOKEN": csrf(),
          },
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          friendlyApiError(
            body?.error?.message || body?.message,
            "Could not duplicate rule.",
          ),
        );
      }

      const cloned = extractRuleFromResponse(body);
      if (cloned) {
        setRules((prev) => [cloned, ...prev]);
      } else {
        await loadAll();
      }
      notify.success("Rule duplicated as a paused copy.");
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : "Could not duplicate rule.");
    } finally {
      setDuplicatingIds((prev) => {
        const copy = { ...prev };
        delete copy[rule.id];
        return copy;
      });
    }
  }

  async function handleToggleRule(rule: RecommendationRule) {
    if (!storeId || togglingIds[rule.id]) return;
    const previousState = rule.is_active;
    const nextState = !previousState;

    setTogglingIds((prev) => ({ ...prev, [rule.id]: true }));
    setRules((prev) =>
      prev.map((r) => (r.id === rule.id ? { ...r, is_active: nextState } : r)),
    );

    try {
      const res = await fetch(
        `/api/v1/stores/${storeId}/recommendation-rules/${rule.id}/toggle`,
        {
          method: "PATCH",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrf(),
          },
          body: JSON.stringify({ is_active: nextState }),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          friendlyApiError(
            body?.error?.message || body?.message,
            "Could not update rule status.",
          ),
        );
      }

      const updated = extractRuleFromResponse(body);
      if (updated) {
        setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
      }
      notify.success(nextState ? "Rule activated." : "Rule paused.");
    } catch (err: unknown) {
      setRules((prev) =>
        prev.map((r) => (r.id === rule.id ? { ...r, is_active: previousState } : r)),
      );
      notify.error(err instanceof Error ? err.message : "Could not update rule status.");
    } finally {
      setTogglingIds((prev) => {
        const copy = { ...prev };
        delete copy[rule.id];
        return copy;
      });
    }
  }

  async function handleDeleteRule(rule: RecommendationRule) {
    if (!storeId || deletingIds[rule.id]) return;
    const { title } = resolveTriggerMeta(rule);
    const confirmed = await confirmAction({
      title: "Delete rule?",
      message: `Remove "${title}"? Online Store, POS, and Kiosk will immediately stop showing its suggestions.`,
      confirmLabel: "Delete rule",
      cancelLabel: "Cancel",
      tone: "danger",
    });
    if (!confirmed) return;

    setDeletingIds((prev) => ({ ...prev, [rule.id]: true }));
    try {
      const res = await fetch(
        `/api/v1/stores/${storeId}/recommendation-rules/${rule.id}`,
        {
          method: "DELETE",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "X-XSRF-TOKEN": csrf(),
          },
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          friendlyApiError(
            body?.error?.message || body?.message,
            "Could not delete rule.",
          ),
        );
      }
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      notify.success("Rule deleted.");
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : "Could not delete rule.");
    } finally {
      setDeletingIds((prev) => {
        const copy = { ...prev };
        delete copy[rule.id];
        return copy;
      });
    }
  }

  const filterTabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: "all", label: "All", count: tabCounts.all },
    { id: "item", label: "Product", count: tabCounts.item },
    { id: "category", label: "Category", count: tabCounts.category },
    { id: "cart_value", label: "Min Cart", count: tabCounts.cart_value },
    { id: "always", label: "Always", count: tabCounts.always },
    { id: "paused", label: "Paused", count: tabCounts.paused },
  ];

  return (
    <div className="min-w-0 max-w-full space-y-5 pb-16">
      {/* Crisp Compact Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div
            className="grid size-11 shrink-0 place-items-center rounded-2xl text-white shadow-sm"
            style={{
              background:
                "linear-gradient(135deg, color-mix(in srgb, var(--accent) 82%, #a78bfa), var(--accent))",
            }}
          >
            <Layers className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] font-semibold tracking-tight text-ink sm:text-[24px]">
              Cross-Sell &amp; Popular
            </h1>
            <p className="mt-0.5 text-sm text-muted">
              Pair complementary products, basket thresholds, and popular picks across Online
              Store, POS, and Kiosk.
            </p>
          </div>
        </div>

        <Button variant="primary" size="md" onClick={openCreatePopup} disabled={!storeId}>
          <Plus className="h-4 w-4" />
          New rule
        </Button>
      </header>

      {/* Normal Search & Filter Tabs Bar (No 3-channel card filters) */}
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex flex-1 items-center rounded-xl border border-line bg-bg/60 transition focus-within:border-accent focus-within:bg-surface focus-within:ring-2 focus-within:ring-accent/15">
          <Search className="pointer-events-none ms-3 h-4 w-4 shrink-0 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by trigger or suggested product..."
            className="h-9.5 w-full bg-transparent px-2.5 text-[13px] text-ink outline-none placeholder:text-muted"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="me-2 inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-muted hover:bg-surface-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-line/80 bg-surface-muted/50 p-1">
          {filterTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-surface text-ink shadow-xs ring-1 ring-line/80"
                    : "text-muted hover:text-ink"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`inline-flex min-w-[20px] items-center justify-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                    active
                      ? "bg-accent-soft text-accent"
                      : "bg-surface-muted text-muted"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Rule Cards Grid (Image 2 Clean Vertical Card Style in Console Purple) */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="animate-pulse rounded-2xl border border-line bg-surface p-5 shadow-2xs"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="size-10 rounded-xl bg-surface-muted" />
                  <div className="space-y-1.5">
                    <div className="h-2.5 w-24 rounded-full bg-surface-muted" />
                    <div className="h-4 w-32 rounded-full bg-surface-muted" />
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <div className="size-8 rounded-lg bg-surface-muted" />
                  <div className="size-8 rounded-lg bg-surface-muted" />
                </div>
              </div>
              <div className="mt-5 space-y-3">
                {[0, 1, 2].map((rowIdx) => (
                  <div key={rowIdx} className="flex items-center gap-3">
                    <div className="size-9 rounded-lg bg-surface-muted" />
                    <div className="h-3.5 flex-1 rounded-full bg-surface-muted" />
                    <div className="h-3.5 w-14 rounded-full bg-surface-muted" />
                  </div>
                ))}
              </div>
              <div className="mt-5 flex items-center justify-between border-t border-line/60 pt-3.5">
                <div className="h-6 w-20 rounded-full bg-surface-muted" />
                <div className="h-6 w-11 rounded-full bg-surface-muted" />
              </div>
            </div>
          ))}
        </div>
      ) : rules.length === 0 ? (
        <section className="rounded-2xl border-2 border-dashed border-line bg-surface px-6 py-14 text-center">
          <div className="mx-auto mb-3.5 grid size-12 place-items-center rounded-2xl border border-accent/20 bg-accent-soft text-accent">
            <Layers className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-ink">No rules yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted">
            Create a cross-sell, basket threshold, or popular shelf rule to start surfacing smart
            product picks across Online Store, POS, and Kiosk.
          </p>
          <div className="mt-5 flex justify-center">
            <Button variant="primary" size="md" onClick={openCreatePopup} disabled={!storeId}>
              <Plus className="h-4 w-4" />
              Create first rule
            </Button>
          </div>
        </section>
      ) : filteredRules.length === 0 ? (
        <section className="rounded-2xl border border-line bg-surface px-6 py-12 text-center">
          <p className="text-sm font-semibold text-ink">No matching rules</p>
          <p className="mt-1 text-xs text-muted">
            Try clearing your search or switching filter tabs.
          </p>
          <div className="mt-4 flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setSearch("");
                setActiveTab("all");
              }}
            >
              Reset filters
            </Button>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredRules.map((rule) => {
            const { eyebrow, title } = resolveTriggerMeta(rule);
            const triggerItem = rule.trigger_type === "item" ? resolveTriggerItem(rule) : null;
            const suggestedRows = resolveSuggestedRows(rule);
            const stockHealth = computeStockHealth(suggestedRows);
            const isExpanded = Boolean(expandedCards[rule.id]);
            const visibleRows = isExpanded ? suggestedRows : suggestedRows.slice(0, 4);
            const hiddenCount = Math.max(0, suggestedRows.length - 4);
            const channels = normalizeRuleChannels(rule);

            const kindKey: RuleKind =
              rule.rule_kind === "recommended" || rule.rule_kind === "popular"
                ? rule.rule_kind
                : "upsell";
            const kindMeta = RULE_KIND_META[kindKey];
            const toggling = Boolean(togglingIds[rule.id]);
            const duplicating = Boolean(duplicatingIds[rule.id]);
            const deleting = Boolean(deletingIds[rule.id]);

            return (
              <article
                key={rule.id}
                className={`flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/35 ${
                  rule.is_active ? "" : "opacity-80"
                }`}
              >
                {/* Card Header (Image 2 Clean Style in Console Purple) */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    {rule.trigger_type === "item" && triggerItem?.image ? (
                      <img
                        src={triggerItem.image}
                        alt={title}
                        className="size-10 shrink-0 rounded-xl border border-line/80 bg-surface object-cover"
                      />
                    ) : (
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                        {rule.trigger_type === "item" ? (
                          <Package className="h-[18px] w-[18px]" />
                        ) : rule.trigger_type === "category" ? (
                          <FolderTree className="h-[18px] w-[18px]" />
                        ) : rule.trigger_type === "cart_value" ? (
                          <IndianRupee className="h-[18px] w-[18px]" />
                        ) : (
                          <Gift className="h-[18px] w-[18px]" />
                        )}
                      </span>
                    )}

                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                        {eyebrow}
                      </div>
                      <h2
                        className="truncate text-[15px] font-semibold leading-snug text-ink"
                        title={title}
                      >
                        {title}
                      </h2>
                    </div>
                  </div>

                  {/* Top-Right Compact Icon Actions */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={duplicating}
                      onClick={() => void handleDuplicateRule(rule)}
                      aria-label={`Duplicate rule ${title}`}
                      title="Duplicate rule"
                      className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-bg/60 text-muted transition hover:border-accent/35 hover:bg-accent-soft/50 hover:text-accent disabled:opacity-45"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditPopup(rule)}
                      aria-label={`Edit rule ${title}`}
                      title="Edit rule"
                      className="grid size-8 cursor-pointer place-items-center rounded-lg border border-accent/25 bg-accent-soft/60 text-accent transition hover:border-accent hover:bg-accent-soft"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDeleteRule(rule)}
                      aria-label={`Delete rule ${title}`}
                      title="Delete rule"
                      className="grid size-8 cursor-pointer place-items-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 transition hover:border-rose-300 hover:bg-rose-100/80 disabled:opacity-45 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Compact Retail Sub-Meta Line */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="font-medium text-muted tabular-nums">
                      Suggest {suggestedRows.length}
                    </span>
                    <span className="text-line">·</span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${kindMeta.badgeClass}`}
                    >
                      {kindMeta.label}
                    </span>
                    {stockHealth.out_of_stock > 0 ? (
                      <span
                        title={`${stockHealth.available}/${stockHealth.total} in stock · ${stockHealth.out_of_stock} out of stock`}
                        className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                      >
                        <span className="size-1.5 rounded-full bg-amber-500" />
                        {stockHealth.out_of_stock} OOS
                      </span>
                    ) : null}
                  </div>
                  <span className="truncate text-[11px] text-muted">
                    {channels.map((c) => CHANNEL_META[c].label).join(" · ")}
                  </span>
                </div>

                {rule.headline?.trim() ? (
                  <div className="mt-2 truncate text-xs italic text-muted">
                    &ldquo;{rule.headline.trim()}&rdquo;
                  </div>
                ) : null}

                {/* Vertical Suggested Products List (Image 2 Style) */}
                <div className="mt-3 flex-1">
                  {suggestedRows.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
                      No suggested products attached.
                    </div>
                  ) : (
                    <div className="divide-y divide-line/55">
                      {visibleRows.map((row) => (
                        <div
                          key={row.id}
                          className="flex items-center gap-3 py-2.5 first:pt-1 last:pb-1"
                        >
                          {row.image ? (
                            <img
                              src={row.image}
                              alt={row.name}
                              className="size-9 shrink-0 rounded-lg border border-line/70 bg-surface object-cover"
                            />
                          ) : (
                            <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line/70 bg-surface-muted/70 text-muted">
                              <Package className="h-4 w-4" />
                            </span>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="truncate text-[13px] font-medium text-ink"
                                title={row.name}
                              >
                                {row.name}
                              </span>
                              {row.stock.status === "out_of_stock" ? (
                                <span
                                  title={row.stock.fullLabel}
                                  className="size-1.5 shrink-0 rounded-full bg-rose-500"
                                />
                              ) : null}
                            </div>
                          </div>

                          <span className="shrink-0 text-[13px] font-medium text-muted tabular-nums">
                            {formatInr(row.selling_price_paise)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {hiddenCount > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCards((prev) => ({
                          ...prev,
                          [rule.id]: !prev[rule.id],
                        }))
                      }
                      className="mt-2 cursor-pointer text-xs font-semibold text-accent hover:underline"
                    >
                      {isExpanded ? "Show less" : `+${hiddenCount} more`}
                    </button>
                  ) : null}
                </div>

                {/* Card Footer (Active Pill + Console Purple Switch) */}
                <div className="mt-4 flex items-center justify-between border-t border-line/60 pt-3.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                      rule.is_active
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : "bg-surface-muted text-muted"
                    }`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${
                        rule.is_active ? "bg-emerald-500" : "bg-slate-400"
                      }`}
                    />
                    {rule.is_active ? "Active" : "Paused"}
                  </span>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={rule.is_active}
                    aria-label={
                      rule.is_active ? `Pause rule ${title}` : `Activate rule ${title}`
                    }
                    disabled={toggling}
                    onClick={() => void handleToggleRule(rule)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-60 ${
                      rule.is_active ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform ${
                        rule.is_active ? "translate-x-[22px]" : "translate-x-[3px]"
                      }`}
                    />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Centered Lightweight Rule Popup */}
      <RulePopup
        open={popupOpen}
        onClose={() => {
          if (savingRule) return;
          setPopupOpen(false);
          setEditingRule(null);
        }}
        initialRule={editingRule}
        items={items}
        categories={categories}
        saving={savingRule}
        onSave={handleSaveRule}
      />
    </div>
  );
}
