"use client";

import { Ban, Eye, Filter, Heart, Minus, Plus, RefreshCw, Search, ShoppingCart, X } from "lucide-react";
import { useMemo, useState } from "react";
import { AnimatedSearchPlaceholder } from "../../components/animated-search-placeholder";
import { resolveAppearanceClasses } from "../../lib/storefront-appearance";
import { localizeProductName, tStorefront } from "../../lib/storefront-i18n";
import type { CatalogItem, CategoryChip } from "../../theme-layouts";

export interface ThemeShopListingProps {
  themeVariant: "technova" | "littlejoy" | "freshmart";
  items: CatalogItem[];
  categories: CategoryChip[];
  activeCategory: string;
  onSelectCategory: (cat: string) => void;
  query: string;
  onQueryChange: (q: string) => void;
  sortBy: "relevance" | "price_asc" | "price_desc" | "name";
  onSortChange: (s: "relevance" | "price_asc" | "price_desc" | "name") => void;
  qty: Record<string, number>;
  onAdd: (item: CatalogItem) => void;
  onDec: (item: CatalogItem) => void;
  onOpenProduct: (item: CatalogItem) => void;
  formatPrice: (paise: number) => string;
  productImageFor: (item: CatalogItem) => string | null;
  darkMode?: boolean;
  onlineSettings?: any;
  wishlistIds?: string[];
  onToggleWishlist?: (id: string) => void;
  selectedLanguage?: string;
}

export function ThemeShopListing({
  themeVariant,
  items,
  categories,
  activeCategory,
  onSelectCategory,
  query,
  onQueryChange,
  sortBy,
  onSortChange,
  qty,
  onAdd,
  onDec,
  onOpenProduct,
  formatPrice,
  productImageFor,
  darkMode = false,
  onlineSettings,
  wishlistIds = [],
  onToggleWishlist,
  selectedLanguage = "en",
}: ThemeShopListingProps) {
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [collectionFilter, setCollectionFilter] = useState("all");
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);

  const appearance = resolveAppearanceClasses(onlineSettings?.appearance, onlineSettings?.branding, darkMode);
  const themeCfg = onlineSettings?.themeConfig ?? {};
  const showMrpStrike = themeCfg.showMrpStrike !== false;
  const showDiscountBadge = themeCfg.showDiscountPercentageBadge !== false;
  const showQuickViewModal = themeCfg.showQuickViewModal !== false;
  const showWishlist = themeCfg.showAddToWishlist !== false && Boolean(onToggleWishlist);
  const searchTerms = onlineSettings?.appearance?.searchPlaceholderTerms;
  const searchTransition = onlineSettings?.appearance?.searchPlaceholderTransition || "fade";

  function triggerAdd(item: CatalogItem) {
    setRecentlyAddedId(item.id);
    window.setTimeout(() => {
      setRecentlyAddedId((prev) => (prev === item.id ? null : prev));
    }, 600);
    onAdd(item);
  }

  const tokens =
    themeVariant === "littlejoy"
      ? {
          eyebrow: darkMode ? "text-[#A78BFA]" : "text-[#7c5cfa]",
          updateBtn: "bg-[#7c5cfa] hover:bg-[#6d4aff] text-white rounded-full",
          chipBg: darkMode
            ? "bg-[#231942] text-[#A78BFA] border-[#3D2C73]"
            : "bg-[#f3efff] text-[#6d4aff] border-[#ddd6fe]",
          addBtn: darkMode
            ? "bg-[#231942] text-[#A78BFA] border-[#3D2C73] hover:bg-[#7c5cfa] hover:text-white rounded-full"
            : "bg-[#f3efff] text-[#6d4aff] border-[#ddd6fe] hover:bg-[#7c5cfa] hover:text-white rounded-full",
          stepperBg: "bg-[#7c5cfa] text-white rounded-full",
          applyBtn: "bg-[#7c5cfa] hover:bg-[#6d4aff] text-white rounded-full",
          pageBg: darkMode ? "bg-[#0E1015] text-[#F3F5F8]" : "bg-[#fffaf6]",
          cardRadius: "rounded-2xl",
        }
      : themeVariant === "freshmart"
        ? {
            eyebrow: darkMode ? "text-[#4ADE80]" : "text-[#16a34a]",
            updateBtn: "bg-[#16a34a] hover:bg-[#15803d] text-white rounded-xl",
            chipBg: darkMode
              ? "bg-[#0F291A] text-[#4ADE80] border-[#1F4A2F]"
              : "bg-[#ecfdf5] text-[#15803d] border-[#bbf7d0]",
            addBtn: darkMode
              ? "bg-[#0F291A] text-[#4ADE80] border-[#1F4A2F] hover:bg-[#16a34a] hover:text-white rounded-xl"
              : "bg-[#ecfdf5] text-[#15803d] border-[#bbf7d0] hover:bg-[#16a34a] hover:text-white rounded-xl",
            stepperBg: "bg-[#16a34a] text-white rounded-xl",
            applyBtn: "bg-[#16a34a] hover:bg-[#15803d] text-white rounded-xl",
            pageBg: darkMode ? "bg-[#0E1015] text-[#F3F5F8]" : "bg-[#f8fafc]",
            cardRadius: "rounded-2xl",
          }
        : {
            eyebrow: darkMode ? "text-[#60A5FA]" : "text-[#2563eb]",
            updateBtn: "bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded-xl",
            chipBg: darkMode
              ? "bg-[#142240] text-[#60A5FA] border-[#1E3A8A]"
              : "bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]",
            addBtn: darkMode
              ? "bg-[#142240] text-[#60A5FA] border-[#1E3A8A] hover:bg-[#2563eb] hover:text-white rounded-xl"
              : "bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe] hover:bg-[#2563eb] hover:text-white rounded-xl",
            stepperBg: "bg-[#2563eb] text-white rounded-xl",
            applyBtn: "bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded-xl",
            pageBg: darkMode ? "bg-[#0E1015] text-[#F3F5F8]" : "bg-[#f8fafc]",
            cardRadius: "rounded-xl",
          };

  const filtered = useMemo(() => {
    const minP = minPrice.trim() ? Number(minPrice) * 100 : null;
    const maxP = maxPrice.trim() ? Number(maxPrice) * 100 : null;
    return items.filter((item) => {
      const p = item.selling_price_paise ?? 0;
      if (minP !== null && !Number.isNaN(minP) && p < minP) return false;
      if (maxP !== null && !Number.isNaN(maxP) && p > maxP) return false;
      if (collectionFilter === "deals" && !((item.mrp_paise ?? 0) > p)) return false;
      if (collectionFilter === "in_stock" && (item.in_stock === false || item.is_available === false)) return false;
      return true;
    });
  }, [items, minPrice, maxPrice, collectionFilter]);

  const hasFilters = activeCategory !== "All" || query.trim() !== "" || minPrice !== "" || maxPrice !== "" || collectionFilter !== "all";

  function resetAll() {
    onSelectCategory("All");
    onQueryChange("");
    setMinPrice("");
    setMaxPrice("");
    setCollectionFilter("all");
    onSortChange("relevance");
  }

  return (
    <div className={`${appearance.hasCustomPageBackground ? "bg-transparent" : tokens.pageBg} min-h-[70vh] pb-16`}>
      {/* Top Shop Header Strip */}
      <div className={`border-b ${darkMode ? "border-[#2A303C] bg-[#171A21]" : "border-slate-200/80 bg-white"}`}>
        <div className={`mx-auto flex ${appearance.containerWidthClass} flex-wrap items-end justify-between gap-4 px-4 py-6 sm:px-6`}>
          <div>
            <div className={`text-[11px] font-bold uppercase tracking-[0.12em] ${tokens.eyebrow}`}>SHOP</div>
            <h1 className={`mt-0.5 text-[28px] font-extrabold tracking-tight leading-tight ${darkMode ? "text-white" : "text-slate-900"}`}>
              Shop
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              {filtered.length} product{filtered.length === 1 ? "" : "s"}
              {hasFilters ? <span className={`ml-1 font-medium ${tokens.eyebrow}`}>· filters applied</span> : null}
            </p>
          </div>
          {appearance.showSortDropdown ? (
            <div className="flex items-end gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  {tStorefront(selectedLanguage, "sort")}
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => onSortChange(e.target.value as ThemeShopListingProps["sortBy"])}
                  className={`h-10 border px-3.5 text-xs font-semibold outline-none ${appearance.inputRadiusClass} ${
                    darkMode ? "border-slate-700 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-800"
                  }`}
                >
                  <option value="relevance">Latest</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                  <option value="name">Name (A–Z)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => onSortChange(sortBy)}
                className={`inline-flex h-10 items-center gap-1.5 px-4 text-xs font-bold shadow-xs transition cursor-pointer ${tokens.updateBtn}`}
              >
                <RefreshCw size={13} />
                Update
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Main 2-Column Body: Left Filter Card + Right 4-Column Product Grid */}
      <div className={`mx-auto ${appearance.containerWidthClass} px-4 pt-6 sm:px-6`}>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_1fr] items-start">
          {/* Left Filter Sidebar Card */}
          <aside className={`${appearance.cardRadiusClass} border p-5 space-y-4 ${darkMode ? "border-[#2A303C] bg-[#171A21]" : "border-slate-200/80 bg-white shadow-2xs"}`}>
            <div className="flex items-center justify-between">
              <h2 className={`text-sm font-bold ${darkMode ? "text-white" : "text-slate-900"}`}>Filters</h2>
              <button type="button" onClick={resetAll} className="text-xs font-medium text-slate-400 hover:text-slate-700 cursor-pointer">
                Reset
              </button>
            </div>

            {appearance.showSearchBar ? (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {tStorefront(selectedLanguage, "search")}
                </label>
                <div className="relative">
                  <Search size={13} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400 z-10" />
                  <input
                    value={query}
                    onChange={(e) => onQueryChange(e.target.value)}
                    aria-label={tStorefront(selectedLanguage, "search")}
                    className={`h-9.5 w-full border pl-8 pr-3 text-xs outline-none ${appearance.inputRadiusClass} ${
                      darkMode ? "border-slate-700 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-800"
                    }`}
                  />
                  <AnimatedSearchPlaceholder
                    visible={!query}
                    terms={searchTerms}
                    transition={searchTransition}
                    prefix={tStorefront(selectedLanguage, "searchFor")}
                    darkMode={darkMode}
                    className="pl-8 pr-3 text-xs"
                  />
                </div>
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">Category</label>
              <select
                value={activeCategory}
                onChange={(e) => onSelectCategory(e.target.value)}
                className={`h-9.5 w-full rounded-xl border px-3 text-xs outline-none ${
                  darkMode ? "border-slate-700 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-800"
                }`}
              >
                <option value="All">All categories</option>
                {categories
                  .filter((c) => c.name !== "All")
                  .map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} ({c.count})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">Collection</label>
              <select
                value={collectionFilter}
                onChange={(e) => setCollectionFilter(e.target.value)}
                className={`h-9.5 w-full rounded-xl border px-3 text-xs outline-none ${
                  darkMode ? "border-slate-700 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-800"
                }`}
              >
                <option value="all">All collections</option>
                <option value="deals">On Sale / Deals</option>
                <option value="in_stock">In Stock Only</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">Min Price</label>
                <input
                  type="number"
                  min="0"
                  value={minPrice}
                  onChange={(e) => setMinPrice(e.target.value)}
                  placeholder="0"
                  className={`h-9.5 w-full rounded-xl border px-3 text-xs outline-none ${
                    darkMode ? "border-slate-700 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-800"
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">Max Price</label>
                <input
                  type="number"
                  min="0"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  placeholder="9999"
                  className={`h-9.5 w-full rounded-xl border px-3 text-xs outline-none ${
                    darkMode ? "border-slate-700 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-800"
                  }`}
                />
              </div>
            </div>

            {appearance.showSortDropdown ? (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {tStorefront(selectedLanguage, "sort")}
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => onSortChange(e.target.value as ThemeShopListingProps["sortBy"])}
                  className={`h-9.5 w-full border px-3 text-xs outline-none ${appearance.inputRadiusClass} ${
                    darkMode ? "border-slate-700 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-800"
                  }`}
                >
                  <option value="relevance">Latest</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                  <option value="name">Name</option>
                </select>
              </div>
            ) : null}

            {themeVariant === "freshmart" ? (
              <button
                type="button"
                className={`inline-flex h-10 w-full items-center justify-center gap-1.5 text-xs font-bold shadow-xs transition cursor-pointer ${tokens.applyBtn}`}
              >
                <Filter size={13} />
                Apply Filters
              </button>
            ) : null}
          </aside>

          {/* Right: Active Filter Chips + 4-Column Product Grid */}
          <div className="space-y-4">
            {hasFilters ? (
              <div className="flex flex-wrap items-center gap-2">
                {activeCategory !== "All" ? (
                  <button
                    type="button"
                    onClick={() => onSelectCategory("All")}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer ${tokens.chipBg}`}
                  >
                    <span>{activeCategory}</span>
                    <X size={12} />
                  </button>
                ) : null}
                {query.trim() ? (
                  <button
                    type="button"
                    onClick={() => onQueryChange("")}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold cursor-pointer ${tokens.chipBg}`}
                  >
                    <span>“{query.trim()}”</span>
                    <X size={12} />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={resetAll}
                  className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100 cursor-pointer"
                >
                  <X size={12} />
                  Reset all
                </button>
              </div>
            ) : null}

            {filtered.length === 0 ? (
              <div className={`rounded-2xl border border-dashed p-12 text-center ${darkMode ? "border-slate-700 bg-slate-900" : "border-slate-300 bg-white"}`}>
                <p className="text-sm font-semibold text-slate-600">No products match your current filters.</p>
                <button
                  type="button"
                  onClick={resetAll}
                  className={`mt-3 inline-flex h-9 items-center px-4 text-xs font-bold cursor-pointer ${tokens.updateBtn}`}
                >
                  Clear Filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {filtered.map((item) => {
                  const img = productImageFor(item);
                  const count = qty[item.id] ?? 0;
                  const price = item.selling_price_paise ?? 0;
                  const mrp = item.mrp_paise ?? 0;
                  const hasDiscount = mrp > price && price > 0;
                  const discountPct = hasDiscount ? Math.round(((mrp - price) / mrp) * 100) : 0;
                  const outOfStock = item.in_stock === false || item.is_available === false;
                  const stockCount = typeof item.on_hand === "number" ? item.on_hand : null;
                  const isFav = wishlistIds.includes(item.id);
                  const displayName = localizeProductName(item, selectedLanguage);

                  return (
                    <div
                      key={item.id}
                      className={`group flex flex-col justify-between overflow-hidden transition ${appearance.cardRadiusClass} ${appearance.cardStyleClass}`}
                    >
                      <div>
                        {/* Product Photo + Discount Badge + Wishlist + Hover Eye */}
                        <div className={`relative ${appearance.imageAspectClass} w-full overflow-hidden ${darkMode ? "bg-[#1F242E]" : "bg-slate-100"}`}>
                          <button
                            type="button"
                            onClick={() => {
                              if (showQuickViewModal) onOpenProduct(item);
                            }}
                            className={`block h-full w-full transition duration-200 ${showQuickViewModal ? "cursor-pointer" : "cursor-default"} ${
                              outOfStock ? "grayscale opacity-50" : ""
                            }`}
                          >
                            {img ? (
                              <img
                                src={img}
                                alt={displayName}
                                className={`h-full w-full ${appearance.imageFitClass} transition duration-300 ${outOfStock ? "" : "group-hover:scale-105"}`}
                              />
                            ) : (
                              <div className="grid h-full w-full place-items-center text-xs font-medium text-slate-400">
                                No image
                              </div>
                            )}
                          </button>

                          {outOfStock ? (
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-slate-900/78 dark:bg-black/82 py-1 sm:py-1.5 px-2 text-center backdrop-blur-[4px]">
                              <span className="text-[9.5px] sm:text-[10px] font-semibold uppercase tracking-[0.04em] text-white">
                                {tStorefront(selectedLanguage, "outOfStock")}
                              </span>
                            </div>
                          ) : showDiscountBadge && discountPct >= 1 ? (
                            <span className="absolute left-2.5 top-2.5 rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-extrabold text-white shadow-xs">
                              {discountPct}% OFF
                            </span>
                          ) : null}

                          <div className="absolute right-2.5 top-2.5 flex flex-col gap-1.5">
                            {showWishlist && onToggleWishlist ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleWishlist(item.id);
                                }}
                                aria-label={isFav ? `Remove ${displayName} from wishlist` : `Save ${displayName} to wishlist`}
                                className="grid size-8 place-items-center rounded-full bg-white/95 text-slate-700 shadow-md transition hover:scale-105 cursor-pointer"
                              >
                                <Heart size={13} className={isFav ? "fill-rose-500 text-rose-500" : ""} />
                              </button>
                            ) : null}
                            {showQuickViewModal ? (
                              <button
                                type="button"
                                onClick={() => onOpenProduct(item)}
                                aria-label={`Quick view ${displayName}`}
                                className="grid size-8 place-items-center rounded-full bg-white/95 text-slate-700 shadow-md opacity-0 transition group-hover:opacity-100 cursor-pointer"
                              >
                                <Eye size={14} />
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {/* Metadata */}
                        <div
                          className={`p-2 pb-1.5 sm:p-4 sm:pb-2 space-y-1 sm:space-y-1.5 transition duration-200 ${
                            outOfStock ? "opacity-60" : ""
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (showQuickViewModal) onOpenProduct(item);
                            }}
                            className={`block w-full text-left text-[11.5px] sm:text-[13.5px] font-bold leading-snug line-clamp-2 ${
                              showQuickViewModal ? "hover:underline cursor-pointer" : "cursor-default"
                            } ${darkMode ? "text-white" : "text-slate-900"}`}
                          >
                            {displayName}
                          </button>

                          <div className="flex flex-wrap items-baseline gap-1 sm:gap-2">
                            <span className={`num text-[12.5px] sm:text-[15px] font-extrabold ${darkMode ? "text-white" : "text-slate-900"}`}>
                              {formatPrice(price)}
                            </span>
                            {showMrpStrike && hasDiscount ? (
                              <span className="num text-[10px] sm:text-xs text-slate-400 line-through">{formatPrice(mrp)}</span>
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 text-[9px] sm:text-[10.5px] font-bold uppercase tracking-wide">
                            <span className={`size-1.5 rounded-full ${outOfStock ? "bg-rose-500" : "bg-emerald-500"}`} />
                            <span className={outOfStock ? "text-rose-500" : "text-slate-500"}>
                              {outOfStock
                                ? tStorefront(selectedLanguage, "outOfStock")
                                : stockCount !== null && stockCount > 0
                                  ? `${stockCount} ${tStorefront(selectedLanguage, "inStock")}`
                                  : tStorefront(selectedLanguage, "inStock")}
                            </span>
                            {item.is_returnable === false ? (
                              <span
                                title="Not eligible for return or refund"
                                className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[9px] font-bold normal-case tracking-normal ${
                                  darkMode
                                    ? "border-rose-900/60 bg-rose-950/50 text-rose-300"
                                    : "border-rose-200 bg-rose-50 text-rose-700"
                                }`}
                              >
                                <Ban size={9} className="shrink-0" />
                                <span>Non-Returnable</span>
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      {/* Full-Width Soft-Tinted Add to Cart Button */}
                      <div className="relative p-2 pt-1.5 sm:p-4 sm:pt-2">
                        {recentlyAddedId === item.id ? (
                          <span
                            className={`sf-fly-plus pointer-events-none absolute -top-2 right-5 z-20 rounded-full px-2 py-0.5 text-[10px] font-extrabold shadow-md ${tokens.stepperBg}`}
                          >
                            +1
                          </span>
                        ) : null}
                        {outOfStock ? (
                          <button
                            type="button"
                            disabled
                            className="h-8 sm:h-9.5 w-full rounded-xl border border-slate-200 bg-slate-100 px-1 text-[10.5px] sm:text-xs font-semibold text-slate-400 truncate cursor-not-allowed"
                          >
                            {tStorefront(selectedLanguage, "soldOut")}
                          </button>
                        ) : count > 0 ? (
                          <div className={`flex h-8 sm:h-9.5 w-full items-center justify-between px-1 sm:px-3 font-bold text-[11px] sm:text-xs ${tokens.stepperBg} ${recentlyAddedId === item.id ? "sf-cart-pop" : ""}`}>
                            <button
                              type="button"
                              onClick={() => onDec(item)}
                              aria-label="Decrease quantity"
                              className="grid size-6 sm:size-7 place-items-center rounded-full hover:bg-black/15 cursor-pointer"
                            >
                              <Minus size={12} className="sm:size-3.5" />
                            </button>
                            <span className="num">{count}</span>
                            <button
                              type="button"
                              onClick={() => triggerAdd(item)}
                              aria-label="Increase quantity"
                              className="grid size-6 sm:size-7 place-items-center rounded-full hover:bg-black/15 cursor-pointer"
                            >
                              <Plus size={12} className="sm:size-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => triggerAdd(item)}
                            className={`inline-flex h-8 sm:h-9.5 w-full items-center justify-center gap-1 sm:gap-1.5 border px-1.5 sm:px-3 text-[10px] sm:text-xs font-bold transition cursor-pointer active:scale-95 overflow-hidden ${tokens.addBtn}`}
                          >
                            <ShoppingCart size={12} className="shrink-0 sm:size-3.5" />
                            <span className="truncate">{tStorefront(selectedLanguage, "addToCart")}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
