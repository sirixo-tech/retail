"use client";

import { ErrorStateBanner } from "@selfx/ui";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  FolderTree,
  Layers,
  LayoutGrid,
  Package,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sun,
  Tag,
  TrendingUp,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ReorderCategoriesModal,
  ReorderProductsModal,
  type CatalogOverviewCategory,
  type CatalogOverviewPreviewItem,
  type CatalogOverviewResponse,
} from "./reorder-modals";

type CategoryFilterTab = "all" | "visible" | "hidden" | "has_unavailable";

const EMPTY_OVERVIEW: CatalogOverviewResponse = {
  stats: {
    categories_count: 0,
    products_count: 0,
    unavailable_count: 0,
    low_stock_count: 0,
    brands_count: 0,
    active_upsell_rules_count: 0,
    time_slots_count: 0,
  },
  categories: [],
  uncategorized: {
    total_items: 0,
    available_items: 0,
    unavailable_items: 0,
    preview_items: [],
  },
};

function normalizeOverviewPayload(raw: unknown): CatalogOverviewResponse {
  const unwrapped =
    raw && typeof raw === "object" && "data" in raw && (raw as { data?: unknown }).data
      ? (raw as { data: unknown }).data
      : raw;

  if (!unwrapped || typeof unwrapped !== "object") {
    return EMPTY_OVERVIEW;
  }

  const obj = unwrapped as Partial<CatalogOverviewResponse>;
  return {
    stats: {
      categories_count: Number(obj.stats?.categories_count ?? 0),
      products_count: Number(obj.stats?.products_count ?? 0),
      unavailable_count: Number(obj.stats?.unavailable_count ?? 0),
      low_stock_count: Number(obj.stats?.low_stock_count ?? 0),
      brands_count: Number(obj.stats?.brands_count ?? 0),
      active_upsell_rules_count: Number(obj.stats?.active_upsell_rules_count ?? 0),
      time_slots_count: Number(obj.stats?.time_slots_count ?? 0),
    },
    categories: Array.isArray(obj.categories) ? obj.categories : [],
    uncategorized: {
      total_items: Number(obj.uncategorized?.total_items ?? 0),
      available_items: Number(obj.uncategorized?.available_items ?? 0),
      unavailable_items: Number(obj.uncategorized?.unavailable_items ?? 0),
      preview_items: Array.isArray(obj.uncategorized?.preview_items)
        ? obj.uncategorized.preview_items
        : [],
    },
  };
}

function ProductAvatarStrip({
  previewItems,
  totalItems,
}: {
  previewItems: CatalogOverviewPreviewItem[];
  totalItems: number;
}) {
  if (previewItems.length === 0) {
    return (
      <div className="flex min-h-[28px] items-center">
        <p className="text-[12px] text-faint">No products in this section yet.</p>
      </div>
    );
  }

  const shownAvatars = previewItems.slice(0, 4);
  const overflowCount = Math.max(0, totalItems - shownAvatars.length);
  const previewNames = previewItems.map((item) => item.name).join(", ");

  return (
    <div className="flex min-h-[28px] items-center gap-2.5">
      <div className="flex shrink-0 items-center -space-x-2">
        {shownAvatars.map((item) =>
          item.image ? (
            <img
              key={item.id}
              src={item.image}
              alt={item.name}
              title={item.name}
              className="size-7 rounded-full border border-line/70 bg-surface object-cover ring-2 ring-surface"
            />
          ) : (
            <span
              key={item.id}
              title={item.name}
              className="grid size-7 place-items-center rounded-full bg-accent-soft text-[10px] font-semibold text-accent ring-2 ring-surface"
            >
              {item.name.slice(0, 2).toUpperCase()}
            </span>
          ),
        )}
        {overflowCount > 0 ? (
          <span
            title={`${overflowCount} more products`}
            className="num grid size-7 place-items-center rounded-full bg-slate-900 text-[10px] font-semibold text-white ring-2 ring-surface dark:bg-slate-700"
          >
            +{overflowCount}
          </span>
        ) : null}
      </div>
      <p className="min-w-0 flex-1 truncate text-[12px] text-muted" title={previewNames}>
        {previewNames}
      </p>
    </div>
  );
}

function AvailabilityBar({
  totalItems,
  availableItems,
  unavailableItems,
}: {
  totalItems: number;
  availableItems: number;
  unavailableItems: number;
}) {
  const safeTotal = Math.max(0, totalItems);
  const availPct =
    safeTotal > 0 ? Math.min(100, Math.max(0, (availableItems / safeTotal) * 100)) : 0;
  const unavailPct =
    safeTotal > 0 ? Math.min(100 - availPct, Math.max(0, (unavailableItems / safeTotal) * 100)) : 0;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className="num font-semibold text-ink">
          {safeTotal} {safeTotal === 1 ? "product" : "products"}
        </span>
        {safeTotal === 0 ? (
          <span className="text-faint">Empty</span>
        ) : unavailableItems === 0 ? (
          <span className="font-medium text-emerald-600 dark:text-emerald-400">
            All available
          </span>
        ) : (
          <span className="num font-medium text-amber-600 dark:text-amber-400">
            {unavailableItems} unavailable
          </span>
        )}
      </div>
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
        {availPct > 0 ? (
          <div
            className="h-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${availPct}%` }}
          />
        ) : null}
        {unavailPct > 0 ? (
          <div
            className="h-full bg-amber-400 transition-all duration-300 dark:bg-amber-500"
            style={{ width: `${unavailPct}%` }}
          />
        ) : null}
      </div>
    </div>
  );
}

function CategoryOverviewCard({
  category,
  position,
}: {
  category: CatalogOverviewCategory;
  position: number;
}) {
  const viewProductsHref = `/products?category=${encodeURIComponent(category.name)}&category_id=${encodeURIComponent(category.id)}`;
  const addProductHref = `/products/create?category_id=${encodeURIComponent(category.id)}`;
  const editCategoryHref = `/products/categories/${encodeURIComponent(category.id)}/edit`;

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs transition-all duration-150 hover:border-accent/40 hover:shadow-md">
      {/* Cover Header */}
      <div className="relative h-28 w-full overflow-hidden">
        {category.image ? (
          <>
            <img
              src={category.image}
              alt={category.name}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-black/5" />
            <span className="num absolute top-2.5 left-3 rounded-full bg-black/45 px-2 py-0.5 text-[10.5px] font-semibold text-white/95 backdrop-blur-xs">
              #{position}
            </span>
            <Link
              href={editCategoryHref}
              title={`Edit ${category.name}`}
              aria-label={`Edit ${category.name}`}
              className="absolute top-2.5 right-3 flex size-8 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow-xs backdrop-blur-xs transition hover:bg-white hover:text-accent dark:bg-slate-900/80 dark:text-slate-100 dark:hover:bg-slate-900"
            >
              <Pencil size={13.5} />
            </Link>
            <h3 className="absolute right-3 bottom-2.5 left-3 truncate text-[16px] font-semibold tracking-tight text-white drop-shadow-xs">
              {category.name}
            </h3>
          </>
        ) : (
          <div className="relative flex h-full w-full items-center justify-center bg-gradient-to-br from-accent-soft/80 via-surface-2/85 to-surface-2 dark:from-accent-soft/35 dark:via-surface-2 dark:to-surface">
            <Layers
              size={30}
              className="text-accent/35 transition-transform duration-300 group-hover:scale-105 dark:text-accent/45"
            />
            <span className="num absolute top-2.5 left-3 rounded-full border border-line/80 bg-surface/85 px-2 py-0.5 text-[10.5px] font-semibold text-muted backdrop-blur-xs">
              #{position}
            </span>
            <Link
              href={editCategoryHref}
              title={`Edit ${category.name}`}
              aria-label={`Edit ${category.name}`}
              className="absolute top-2.5 right-3 flex size-8 items-center justify-center rounded-full border border-line/80 bg-surface/90 text-muted shadow-2xs transition hover:border-accent/40 hover:bg-surface hover:text-accent"
            >
              <Pencil size={13.5} />
            </Link>
            <h3 className="absolute right-3 bottom-2.5 left-3 truncate text-[16px] font-semibold tracking-tight text-ink">
              {category.name}
            </h3>
          </div>
        )}
      </div>

      {/* Card Body */}
      <div className="flex flex-1 flex-col space-y-3 p-4">
        {/* Badge Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          {category.is_visible ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300">
              <Eye size={11} />
              Visible
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-muted">
              <EyeOff size={11} />
              Hidden
            </span>
          )}

          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-medium text-muted">
            <Sun size={11} className="text-amber-500" />
            {category.availability_label || "All day"}
          </span>

          {category.low_stock_items > 0 ? (
            <span className="num inline-flex items-center gap-1 rounded-full border border-rose-200/80 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300">
              <AlertTriangle size={10.5} />
              {category.low_stock_items} low stock
            </span>
          ) : null}
        </div>

        {/* Availability Progress */}
        <AvailabilityBar
          totalItems={category.total_items}
          availableItems={category.available_items}
          unavailableItems={category.unavailable_items}
        />

        {/* Stacked Product Avatars */}
        <ProductAvatarStrip
          previewItems={category.preview_items}
          totalItems={category.total_items}
        />

        {/* Footer */}
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-line/60 pt-3">
          <Link
            href={viewProductsHref}
            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-ink transition hover:text-accent"
          >
            <span>View products</span>
            <ArrowRight size={13.5} className="transition-transform group-hover:translate-x-0.5" />
          </Link>

          <Link
            href={addProductHref}
            className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft/65 px-2.5 text-[11.5px] font-semibold text-accent transition hover:border-accent/60 hover:bg-accent-soft"
          >
            <Plus size={12.5} />
            <span>Add product</span>
          </Link>
        </div>
      </div>
    </article>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6 pb-12" aria-busy="true" aria-label="Loading catalog overview">
      <div className="rounded-2xl border border-line bg-surface p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className="size-12 animate-pulse rounded-2xl bg-surface-muted" />
            <div className="space-y-2.5">
              <div className="h-6 w-48 animate-pulse rounded-lg bg-surface-muted" />
              <div className="h-4 w-80 max-w-full animate-pulse rounded-lg bg-surface-muted" />
              <div className="flex gap-2 pt-1">
                <div className="h-7 w-24 animate-pulse rounded-lg bg-surface-muted" />
                <div className="h-7 w-24 animate-pulse rounded-lg bg-surface-muted" />
                <div className="h-7 w-28 animate-pulse rounded-lg bg-surface-muted" />
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <div className="h-9.5 w-32 animate-pulse rounded-xl bg-surface-muted" />
            <div className="h-9.5 w-32 animate-pulse rounded-xl bg-surface-muted" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div
            key={i}
            className="h-28 animate-pulse rounded-2xl border border-line bg-surface p-4"
          >
            <div className="size-9 rounded-xl bg-surface-muted" />
            <div className="mt-3 h-4 w-24 rounded bg-surface-muted" />
            <div className="mt-2 h-3 w-full rounded bg-surface-muted" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="overflow-hidden rounded-2xl border border-line bg-surface"
          >
            <div className="h-28 animate-pulse bg-surface-muted" />
            <div className="space-y-3 p-4">
              <div className="flex gap-2">
                <div className="h-5 w-16 animate-pulse rounded-full bg-surface-muted" />
                <div className="h-5 w-20 animate-pulse rounded-full bg-surface-muted" />
              </div>
              <div className="h-2 w-full animate-pulse rounded-full bg-surface-muted" />
              <div className="h-7 w-40 animate-pulse rounded-full bg-surface-muted" />
              <div className="flex justify-between border-t border-line pt-3">
                <div className="h-5 w-24 animate-pulse rounded bg-surface-muted" />
                <div className="h-7 w-24 animate-pulse rounded-lg bg-surface-muted" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function CatalogOverviewPage() {
  const [storeId, setStoreId] = useState<string | null>(null);
  const [overview, setOverview] = useState<CatalogOverviewResponse>(EMPTY_OVERVIEW);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<CategoryFilterTab>("all");

  const [reorderCategoriesOpen, setReorderCategoriesOpen] = useState(false);
  const [reorderProductsOpen, setReorderProductsOpen] = useState(false);

  const fetchOverview = useCallback(async (activeStoreId: string, silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/stores/${activeStoreId}/catalog-overview`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
          message?: string;
        };
        throw new Error(
          body.error?.message ??
            body.message ??
            `Unable to load catalog overview (HTTP ${response.status}).`,
        );
      }
      const json = (await response.json()) as unknown;
      setOverview(normalizeOverviewPayload(json));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not load catalog overview. Please retry.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const me = await fetch("/api/v1/auth/staff/me", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!active) return;
        if (me.status === 401) {
          window.location.href = "/login";
          return;
        }
        if (me.status === 403) {
          const errBody = (await me.json().catch(() => null)) as {
            error?: { message?: string };
            message?: string;
          } | null;
          setError(
            errBody?.error?.message ??
              errBody?.message ??
              "You don't have permission to view catalog overview. Contact your store owner if you need access.",
          );
          setLoading(false);
          return;
        }
        if (!me.ok) {
          setError("Could not resolve active store session.");
          setLoading(false);
          return;
        }
        const meRes = (await me.json()) as {
          data?: {
            store?: { id: string };
            stores?: Array<{ id: string; is_default?: boolean }>;
          };
        };
        const resolvedStoreId =
          meRes.data?.store?.id ??
          meRes.data?.stores?.find((s) => s.is_default)?.id ??
          meRes.data?.stores?.[0]?.id ??
          null;
        if (!resolvedStoreId) {
          setError("No active store found for your account.");
          setLoading(false);
          return;
        }
        setStoreId(resolvedStoreId);
        await fetchOverview(resolvedStoreId);
      } catch {
        if (active) {
          setError("Network error while connecting to catalog service.");
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchOverview]);

  const { stats, categories, uncategorized } = overview;

  const tabCounts = useMemo(() => {
    const visible = categories.filter((c) => c.is_visible).length;
    const hidden = categories.filter((c) => !c.is_visible).length;
    const hasUnavailable =
      categories.filter((c) => c.unavailable_items > 0).length +
      (uncategorized.total_items > 0 && uncategorized.unavailable_items > 0 ? 1 : 0);
    return {
      all: categories.length + (uncategorized.total_items > 0 ? 1 : 0),
      visible,
      hidden,
      hasUnavailable,
    };
  }, [categories, uncategorized]);

  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return categories
      .map((cat, idx) => ({ cat, position: idx + 1 }))
      .filter(({ cat }) => {
        if (filterTab === "visible" && !cat.is_visible) return false;
        if (filterTab === "hidden" && cat.is_visible) return false;
        if (filterTab === "has_unavailable" && cat.unavailable_items <= 0) return false;
        if (!q) return true;
        const matchName = cat.name.toLowerCase().includes(q);
        const matchItems = cat.preview_items.some((item) =>
          item.name.toLowerCase().includes(q),
        );
        return matchName || matchItems;
      });
  }, [categories, searchQuery, filterTab]);

  const showUncategorizedCard = useMemo(() => {
    if (uncategorized.total_items <= 0) return false;
    if (filterTab === "visible" || filterTab === "hidden") return false;
    if (filterTab === "has_unavailable" && uncategorized.unavailable_items <= 0) {
      return false;
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      "uncategorized".includes(q) ||
      uncategorized.preview_items.some((item) => item.name.toLowerCase().includes(q))
    );
  }, [uncategorized, filterTab, searchQuery]);

  const hasActiveFilters = Boolean(searchQuery.trim() || filterTab !== "all");
  const hasAnyCatalogContent = categories.length > 0 || uncategorized.total_items > 0;

  const quickNavCards = useMemo(
    () => [
      {
        href: "/products/categories",
        title: "Categories",
        description: "Organize sections & storefront order.",
        icon: FolderTree,
        count: stats.categories_count,
        tintClass: "bg-accent-soft text-accent",
      },
      {
        href: "/products",
        title: "All Products",
        description: "SKUs, prices, stock & variants customers buy.",
        icon: Package,
        count: stats.products_count,
        tintClass:
          "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
      },
      {
        href: "/products/brands",
        title: "Brands",
        description: "Manage product brands & labels.",
        icon: Tag,
        count: stats.brands_count,
        tintClass: "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300",
      },
      {
        href: "/popular-items",
        title: "Upselling",
        description: "Checkout add-ons & popular rules.",
        icon: TrendingUp,
        count: stats.active_upsell_rules_count,
        tintClass:
          "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
      },
      {
        href: "/time-slots",
        title: "Time Slots",
        description: "Availability windows across channels.",
        icon: Clock,
        count: stats.time_slots_count,
        tintClass:
          "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300",
      },
    ],
    [stats],
  );

  if (loading) {
    return <OverviewSkeleton />;
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Header Row */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-3.5 sm:gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-xs">
              <LayoutGrid size={22} />
            </div>
            <div className="min-w-0">
              <h1 className="text-[22px] font-semibold tracking-tight text-ink">
                Catalog overview
              </h1>
              <p className="mt-0.5 max-w-2xl text-[13px] text-muted">
                See how your product catalog is organized across categories, products, brands, and availability.
              </p>

              {/* Compact Stat Pills */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="num inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                  <FolderTree size={12.5} className="text-muted" />
                  {stats.categories_count}{" "}
                  {stats.categories_count === 1 ? "category" : "categories"}
                </span>

                <span className="num inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                  <Package size={12.5} className="text-muted" />
                  {stats.products_count}{" "}
                  {stats.products_count === 1 ? "product" : "products"}
                </span>

                {stats.unavailable_count > 0 ? (
                  <span className="num inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[12px] font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/45 dark:text-amber-300">
                    <AlertCircle size={12.5} />
                    {stats.unavailable_count} unavailable
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/45 dark:text-emerald-300">
                    <CheckCircle2 size={12.5} />
                    All available
                  </span>
                )}

                <span className="num inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                  <Tag size={12.5} className="text-muted" />
                  {stats.brands_count}{" "}
                  {stats.brands_count === 1 ? "brand" : "brands"}
                </span>

                {stats.low_stock_count > 0 ? (
                  <span className="num inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[12px] font-medium text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/45 dark:text-rose-300">
                    <AlertTriangle size={12.5} />
                    {stats.low_stock_count} low stock
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/products/import"
              className="inline-flex h-9.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <Upload size={14} className="text-muted" />
              Import / Bulk
            </Link>
            <Link
              href="/products/create"
              className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
            >
              <Plus size={15} />
              Add product
            </Link>
          </div>
        </div>
      </section>

      {error ? (
        <ErrorStateBanner
          title="Could not load catalog overview"
          message={error}
          onRetry={storeId ? () => void fetchOverview(storeId) : undefined}
        />
      ) : null}

      {/* 5 Quick-Navigation Feature Cards */}
      <section aria-label="Catalog workspaces">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
          {quickNavCards.map((card) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.href}
                href={card.href}
                className="group flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs transition-all duration-150 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${card.tintClass}`}
                  >
                    <Icon size={18} />
                  </span>
                  <div className="flex items-center gap-1">
                    <span className="num rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-muted">
                      {card.count}
                    </span>
                    <ChevronRight
                      size={14}
                      className="text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                    />
                  </div>
                </div>
                <div className="mt-3">
                  <h2 className="text-[14px] font-semibold text-ink transition-colors group-hover:text-accent">
                    {card.title}
                  </h2>
                  <p className="mt-0.5 text-[12px] leading-snug text-muted">
                    {card.description}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Catalog Structure Section */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">
              Catalog structure
            </h2>
            <p className="mt-0.5 text-[12.5px] text-muted">
              Categories in customer storefront order. Open a category to manage its products.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={categories.length === 0}
              onClick={() => setReorderCategoriesOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink shadow-2xs transition hover:border-accent/40 hover:bg-surface-muted disabled:opacity-50"
            >
              <ArrowUpDown size={13.5} className="text-accent" />
              Reorder categories
            </button>
            <button
              type="button"
              disabled={stats.products_count === 0}
              onClick={() => setReorderProductsOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink shadow-2xs transition hover:border-accent/40 hover:bg-surface-muted disabled:opacity-50"
            >
              <ArrowUpDown size={13.5} className="text-accent" />
              Reorder products
            </button>
            <Link
              href="/products/categories"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <SlidersHorizontal size={13.5} className="text-muted" />
              Manage categories
            </Link>
          </div>
        </div>

        {/* Search & Filter Strip */}
        {hasAnyCatalogContent ? (
          <div className="flex flex-col gap-2.5 rounded-2xl border border-line bg-surface p-3 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-sm">
              <Search
                size={14}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter categories..."
                aria-label="Filter categories"
                className="h-9 w-full rounded-xl border border-line bg-bg/70 pr-8 pl-8.5 text-[13px] text-ink outline-none placeholder:text-faint focus:border-accent focus:bg-surface"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear category filter"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-muted hover:bg-surface-muted hover:text-ink"
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter categories by status">
              {(
                [
                  { id: "all", label: "All", count: tabCounts.all },
                  { id: "visible", label: "Visible", count: tabCounts.visible },
                  { id: "hidden", label: "Hidden", count: tabCounts.hidden },
                  {
                    id: "has_unavailable",
                    label: "Has unavailable",
                    count: tabCounts.hasUnavailable,
                  },
                ] as Array<{ id: CategoryFilterTab; label: string; count: number }>
              ).map((tab) => {
                const active = filterTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilterTab(tab.id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold transition ${
                      active
                        ? "bg-accent text-accent-ink shadow-2xs"
                        : "border border-line bg-bg/60 text-muted hover:border-accent/35 hover:text-ink"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`num rounded-full px-1.5 py-0.2 text-[10.5px] ${
                        active
                          ? "bg-white/20 text-accent-ink"
                          : "bg-surface text-muted"
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Category Cards Grid / Empty States */}
        {!hasAnyCatalogContent ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface px-6 py-14 text-center shadow-2xs">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              <FolderTree size={26} />
            </span>
            <h3 className="mt-4 text-[16px] font-semibold text-ink">
              Build your storefront catalog
            </h3>
            <p className="mt-1 max-w-md text-[13px] text-muted">
              Create your first category to organize products across Online Store, Counter POS, and Self-Order Kiosks.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Link
                href="/products/categories/new"
                className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
              >
                <Plus size={15} />
                Create first category
              </Link>
              <Link
                href="/products/create"
                className="inline-flex h-9.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
              >
                <Package size={14} className="text-muted" />
                Add product
              </Link>
            </div>
          </div>
        ) : filteredCategories.length === 0 && !showUncategorizedCard ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-line bg-surface px-6 py-12 text-center shadow-2xs">
            <Search size={24} className="text-muted/70" />
            <h3 className="mt-3 text-[15px] font-semibold text-ink">
              No matching categories
            </h3>
            <p className="mt-1 text-[13px] text-muted">
              Try a different search term or reset your status filter.
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setFilterTab("all");
                }}
                className="mt-4 inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
              >
                Clear filters
              </button>
            ) : null}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredCategories.map(({ cat, position }) => (
              <CategoryOverviewCard
                key={cat.id}
                category={cat}
                position={position}
              />
            ))}

            {/* Uncategorized Card */}
            {showUncategorizedCard ? (
              <article className="group flex flex-col overflow-hidden rounded-2xl border border-dashed border-line bg-surface shadow-2xs transition-all duration-150 hover:border-accent/40 hover:shadow-md">
                <div className="relative flex h-28 w-full items-center justify-center bg-surface-2/80 dark:bg-surface-2">
                  <Package size={28} className="text-muted/50" />
                  <span className="absolute top-2.5 left-3 rounded-full border border-line bg-surface/90 px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                    Unassigned
                  </span>
                  <h3 className="absolute right-3 bottom-2.5 left-3 truncate text-[16px] font-semibold tracking-tight text-ink">
                    Uncategorized
                  </h3>
                </div>

                <div className="flex flex-1 flex-col space-y-3 p-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-200/80 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300">
                      <AlertCircle size={11} />
                      Needs category
                    </span>
                  </div>

                  <AvailabilityBar
                    totalItems={uncategorized.total_items}
                    availableItems={uncategorized.available_items}
                    unavailableItems={uncategorized.unavailable_items}
                  />

                  <ProductAvatarStrip
                    previewItems={uncategorized.preview_items}
                    totalItems={uncategorized.total_items}
                  />

                  <div className="mt-auto flex items-center justify-between gap-2 border-t border-line/60 pt-3">
                    <Link
                      href="/products?category=__uncategorized__"
                      className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-ink transition hover:text-accent"
                    >
                      <span>View products</span>
                      <ArrowRight
                        size={13.5}
                        className="transition-transform group-hover:translate-x-0.5"
                      />
                    </Link>

                    <Link
                      href="/products/create"
                      className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft/65 px-2.5 text-[11.5px] font-semibold text-accent transition hover:border-accent/60 hover:bg-accent-soft"
                    >
                      <Plus size={12.5} />
                      <span>Add product</span>
                    </Link>
                  </div>
                </div>
              </article>
            ) : null}
          </div>
        )}
      </section>

      {/* Reorder Modals */}
      <ReorderCategoriesModal
        open={reorderCategoriesOpen}
        onClose={() => setReorderCategoriesOpen(false)}
        categories={categories}
        onSaved={async () => {
          if (storeId) await fetchOverview(storeId, true);
        }}
      />

      <ReorderProductsModal
        open={reorderProductsOpen}
        onClose={() => setReorderProductsOpen(false)}
        storeId={storeId}
        categories={categories}
        hasUncategorized={uncategorized.total_items > 0}
        onSaved={async () => {
          if (storeId) await fetchOverview(storeId, true);
        }}
      />
    </div>
  );
}
