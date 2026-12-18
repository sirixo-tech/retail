"use client";

import { formatInr } from "@selfx/types";
import { Button, Modal, notify } from "@selfx/ui";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  FolderTree,
  GripVertical,
  Loader2,
  Package,
  RotateCcw,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export type CatalogOverviewPreviewItem = {
  id: string;
  name: string;
  sku: string;
  image: string | null;
  selling_price_paise: number;
  is_available: boolean;
  sort_order: number;
};

export type CatalogOverviewCategory = {
  id: string;
  name: string;
  slug: string;
  image: string | null;
  status: string;
  is_visible: boolean;
  sort_order: number;
  availability_label: string;
  total_items: number;
  available_items: number;
  unavailable_items: number;
  low_stock_items: number;
  preview_items: CatalogOverviewPreviewItem[];
};

export type CatalogOverviewResponse = {
  stats: {
    categories_count: number;
    products_count: number;
    unavailable_count: number;
    low_stock_count: number;
    brands_count: number;
    active_upsell_rules_count: number;
    time_slots_count: number;
  };
  categories: CatalogOverviewCategory[];
  uncategorized: {
    total_items: number;
    available_items: number;
    unavailable_items: number;
    preview_items: CatalogOverviewPreviewItem[];
  };
};

type ReorderableStoreItem = {
  id: string;
  name: string;
  sku: string;
  image?: string | null;
  selling_price_paise?: number | null;
  is_available?: boolean;
  category_id?: string | null;
  category?: string | null;
  sort_order?: number | null;
};

const UNCATEGORIZED_KEY = "__uncategorized__";

function getXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function moveItem<T>(list: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length
  ) {
    return list;
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  if (moved !== undefined) {
    next.splice(toIndex, 0, moved);
  }
  return next;
}

export function ReorderCategoriesModal({
  open,
  onClose,
  categories,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  categories: CatalogOverviewCategory[];
  onSaved: () => Promise<void> | void;
}) {
  const [draft, setDraft] = useState<CatalogOverviewCategory[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(categories);
      setDragIndex(null);
      setOverIndex(null);
    }
  }, [open, categories]);

  const isDirty = useMemo(() => {
    if (draft.length !== categories.length) return true;
    return draft.some((cat, idx) => cat.id !== categories[idx]?.id);
  }, [draft, categories]);

  async function handleSave() {
    if (draft.length === 0) return;
    setSaving(true);
    try {
      const response = await fetch("/api/v1/tenant/categories/reorder", {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
        },
        body: JSON.stringify({
          category_ids: draft.map((c) => c.id),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
        message?: string;
      };
      if (!response.ok) {
        notify.error(
          payload.error?.message ??
            payload.message ??
            "Could not save category display order.",
        );
        return;
      }
      notify.success("Category storefront order saved.");
      await onSaved();
      onClose();
    } catch {
      notify.error("Network error while saving category order.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title="Reorder categories"
      description="Drag categories or use the arrow buttons to set their customer storefront order."
      size="md"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {isDirty ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => setDraft(categories)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted transition hover:bg-surface hover:text-ink disabled:opacity-50"
              >
                <RotateCcw size={13} />
                Reset
              </button>
            ) : (
              <span className="text-xs text-muted">
                {draft.length} {draft.length === 1 ? "category" : "categories"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleSave()}
              disabled={saving || draft.length === 0 || !isDirty}
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : null}
              {saving ? "Saving..." : "Save order"}
            </Button>
          </div>
        </div>
      }
    >
      {draft.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-bg/50 px-6 py-10 text-center">
          <FolderTree size={28} className="text-muted/60" />
          <p className="mt-2.5 text-sm font-semibold text-ink">No categories to reorder</p>
          <p className="mt-1 text-xs text-muted">
            Create categories first to organize how sections appear on your storefront.
          </p>
        </div>
      ) : (
        <ul className="space-y-2" aria-label="Category storefront order">
          {draft.map((cat, idx) => {
            const isDragging = dragIndex === idx;
            const isDropTarget = overIndex === idx && dragIndex !== null && dragIndex !== idx;
            return (
              <li
                key={cat.id}
                draggable={!saving}
                onDragStart={(e) => {
                  setDragIndex(idx);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", cat.id);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (overIndex !== idx) setOverIndex(idx);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null && dragIndex !== idx) {
                    setDraft((prev) => moveItem(prev, dragIndex, idx));
                  }
                  setDragIndex(null);
                  setOverIndex(null);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setOverIndex(null);
                }}
                className={`flex items-center gap-3 rounded-xl border p-2.5 transition-all ${
                  isDragging
                    ? "border-accent/50 bg-accent-soft/40 opacity-60"
                    : isDropTarget
                      ? "border-accent bg-accent-soft/25 ring-2 ring-accent/30"
                      : "border-line bg-surface hover:border-accent/35 hover:bg-bg/40"
                }`}
              >
                <span
                  className="flex size-7 shrink-0 cursor-grab items-center justify-center rounded-lg text-faint hover:bg-surface-muted hover:text-ink active:cursor-grabbing"
                  aria-hidden="true"
                >
                  <GripVertical size={15} />
                </span>

                <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[11px] font-semibold text-muted">
                  {idx + 1}
                </span>

                {cat.image ? (
                  <img
                    src={cat.image}
                    alt={cat.name}
                    className="size-9 shrink-0 rounded-lg border border-line object-cover"
                  />
                ) : (
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                    <FolderTree size={15} />
                  </span>
                )}

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-semibold text-ink">{cat.name}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                    <span className="num">
                      {cat.total_items} {cat.total_items === 1 ? "product" : "products"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        cat.is_visible
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-muted"
                      }`}
                    >
                      {cat.is_visible ? <Eye size={11} /> : <EyeOff size={11} />}
                      {cat.is_visible ? "Visible" : "Hidden"}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={saving || idx === 0}
                    onClick={() => setDraft((prev) => moveItem(prev, idx, idx - 1))}
                    aria-label={`Move ${cat.name} up`}
                    title="Move up"
                    className="flex size-7.5 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent disabled:opacity-35"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={saving || idx === draft.length - 1}
                    onClick={() => setDraft((prev) => moveItem(prev, idx, idx + 1))}
                    aria-label={`Move ${cat.name} down`}
                    title="Move down"
                    className="flex size-7.5 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent disabled:opacity-35"
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

export function ReorderProductsModal({
  open,
  onClose,
  storeId,
  categories,
  hasUncategorized,
  initialCategoryId,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  storeId: string | null;
  categories: CatalogOverviewCategory[];
  hasUncategorized: boolean;
  initialCategoryId?: string | null;
  onSaved: () => Promise<void> | void;
}) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [originalItems, setOriginalItems] = useState<ReorderableStoreItem[]>([]);
  const [draftItems, setDraftItems] = useState<ReorderableStoreItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const defaultCat =
      initialCategoryId ??
      categories[0]?.id ??
      (hasUncategorized ? UNCATEGORIZED_KEY : "");
    setSelectedCategoryId(defaultCat);
    setDragIndex(null);
    setOverIndex(null);
  }, [open, initialCategoryId, categories, hasUncategorized]);

  useEffect(() => {
    if (!open || !storeId || !selectedCategoryId) {
      setOriginalItems([]);
      setDraftItems([]);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    async function fetchCategoryItems() {
      setLoadingItems(true);
      setLoadError(null);
      try {
        const isUncat = selectedCategoryId === UNCATEGORIZED_KEY;
        const url = isUncat
          ? `/api/v1/stores/${storeId}/items?per_page=500`
          : `/api/v1/stores/${storeId}/items?category_id=${encodeURIComponent(selectedCategoryId)}&per_page=500`;
        const response = await fetch(url, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const json = (await response.json().catch(() => ({}))) as {
          data?: ReorderableStoreItem[];
        };
        const raw = Array.isArray(json.data) ? json.data : [];

        const selectedCatObj = categories.find((c) => c.id === selectedCategoryId);
        const filtered = raw.filter((item) => {
          if (isUncat) {
            return !item.category_id && !item.category;
          }
          if (item.category_id) {
            return item.category_id === selectedCategoryId;
          }
          return selectedCatObj
            ? (item.category ?? "").toLowerCase() === selectedCatObj.name.toLowerCase()
            : false;
        });

        const sorted = filtered
          .map((item, idx) => ({ item, idx }))
          .sort((a, b) => {
            const orderA =
              typeof a.item.sort_order === "number"
                ? a.item.sort_order
                : Number.MAX_SAFE_INTEGER;
            const orderB =
              typeof b.item.sort_order === "number"
                ? b.item.sort_order
                : Number.MAX_SAFE_INTEGER;
            if (orderA !== orderB) return orderA - orderB;
            return a.idx - b.idx;
          })
          .map((entry) => entry.item);

        if (!cancelled) {
          setOriginalItems(sorted);
          setDraftItems(sorted);
          setDragIndex(null);
          setOverIndex(null);
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setLoadError("Could not load products for this category.");
        setOriginalItems([]);
        setDraftItems([]);
      } finally {
        if (!cancelled) {
          setLoadingItems(false);
        }
      }
    }

    void fetchCategoryItems();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, storeId, selectedCategoryId, categories]);

  const isDirty = useMemo(() => {
    if (draftItems.length !== originalItems.length) return true;
    return draftItems.some((item, idx) => item.id !== originalItems[idx]?.id);
  }, [draftItems, originalItems]);

  async function handleSave() {
    if (!storeId || draftItems.length === 0) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/v1/stores/${storeId}/items/reorder`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
        },
        body: JSON.stringify({
          item_ids: draftItems.map((i) => i.id),
          category_id:
            selectedCategoryId === UNCATEGORIZED_KEY ? null : selectedCategoryId,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
        message?: string;
      };
      if (!response.ok) {
        notify.error(
          payload.error?.message ??
            payload.message ??
            "Could not save product display order.",
        );
        return;
      }
      notify.success("Product display order saved.");
      await onSaved();
      onClose();
    } catch {
      notify.error("Network error while saving product order.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title="Reorder products"
      description="Select a category and drag products or use arrow buttons to customize their storefront order."
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {isDirty ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => setDraftItems(originalItems)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted transition hover:bg-surface hover:text-ink disabled:opacity-50"
              >
                <RotateCcw size={13} />
                Reset
              </button>
            ) : (
              <span className="num text-xs text-muted">
                {draftItems.length} {draftItems.length === 1 ? "product" : "products"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleSave()}
              disabled={saving || loadingItems || draftItems.length === 0 || !isDirty}
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : null}
              {saving ? "Saving..." : "Save order"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Category
          </span>
          <select
            value={selectedCategoryId}
            disabled={saving}
            onChange={(e) => setSelectedCategoryId(e.target.value)}
            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink outline-none focus:border-accent"
          >
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name} ({cat.total_items})
              </option>
            ))}
            {hasUncategorized ? (
              <option value={UNCATEGORIZED_KEY}>Uncategorized</option>
            ) : null}
          </select>
        </label>

        {loadingItems ? (
          <div className="flex items-center justify-center gap-2.5 rounded-2xl border border-line bg-bg/40 py-12 text-sm text-muted">
            <Loader2 size={16} className="animate-spin text-accent" />
            <span>Loading products...</span>
          </div>
        ) : loadError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-6 text-center text-sm text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
            {loadError}
          </div>
        ) : draftItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-bg/50 px-6 py-10 text-center">
            <Package size={28} className="text-muted/60" />
            <p className="mt-2.5 text-sm font-semibold text-ink">
              No products in this category
            </p>
            <p className="mt-1 text-xs text-muted">
              Choose another category above or add products to this section first.
            </p>
          </div>
        ) : (
          <ul className="space-y-2" aria-label="Product storefront order">
            {draftItems.map((item, idx) => {
              const isDragging = dragIndex === idx;
              const isDropTarget =
                overIndex === idx && dragIndex !== null && dragIndex !== idx;
              const isAvail = item.is_available !== false;
              return (
                <li
                  key={item.id}
                  draggable={!saving}
                  onDragStart={(e) => {
                    setDragIndex(idx);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", item.id);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (overIndex !== idx) setOverIndex(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null && dragIndex !== idx) {
                      setDraftItems((prev) => moveItem(prev, dragIndex, idx));
                    }
                    setDragIndex(null);
                    setOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setOverIndex(null);
                  }}
                  className={`flex items-center gap-3 rounded-xl border p-2.5 transition-all ${
                    isDragging
                      ? "border-accent/50 bg-accent-soft/40 opacity-60"
                      : isDropTarget
                        ? "border-accent bg-accent-soft/25 ring-2 ring-accent/30"
                        : "border-line bg-surface hover:border-accent/35 hover:bg-bg/40"
                  }`}
                >
                  <span
                    className="flex size-7 shrink-0 cursor-grab items-center justify-center rounded-lg text-faint hover:bg-surface-muted hover:text-ink active:cursor-grabbing"
                    aria-hidden="true"
                  >
                    <GripVertical size={15} />
                  </span>

                  <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[11px] font-semibold text-muted">
                    {idx + 1}
                  </span>

                  {item.image ? (
                    <img
                      src={item.image}
                      alt={item.name}
                      className="size-9 shrink-0 rounded-lg border border-line object-cover"
                    />
                  ) : (
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-xs font-semibold text-accent">
                      {item.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-[13.5px] font-semibold text-ink">
                        {item.name}
                      </p>
                      <span
                        className={`inline-block size-2 shrink-0 rounded-full ${
                          isAvail ? "bg-emerald-500" : "bg-amber-500"
                        }`}
                        title={isAvail ? "Available" : "Unavailable"}
                      />
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-muted">
                      {item.sku}
                    </p>
                  </div>

                  <div className="num shrink-0 text-right text-[12.5px] font-semibold text-ink">
                    {item.selling_price_paise != null
                      ? formatInr(item.selling_price_paise)
                      : "—"}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={saving || idx === 0}
                      onClick={() =>
                        setDraftItems((prev) => moveItem(prev, idx, idx - 1))
                      }
                      aria-label={`Move ${item.name} up`}
                      title="Move up"
                      className="flex size-7.5 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent disabled:opacity-35"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={saving || idx === draftItems.length - 1}
                      onClick={() =>
                        setDraftItems((prev) => moveItem(prev, idx, idx + 1))
                      }
                      aria-label={`Move ${item.name} down`}
                      title="Move down"
                      className="flex size-7.5 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent disabled:opacity-35"
                    >
                      <ArrowDown size={13} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
