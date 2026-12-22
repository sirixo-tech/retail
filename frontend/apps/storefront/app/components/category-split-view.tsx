"use client";

import {
  Check,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { StorefrontBanners } from "./storefront-banners";
import { getTazaCategoryTileStyle, ZeptoCategoryIcon } from "./zepto-category-icons";
import type {
  DefaultSubView,
  DefaultThemeBanner,
  DefaultThemeProduct,
  DefaultThemeSubcategory,
} from "./default-storefront-theme";

type SortKey = "relevance" | "price_asc" | "price_desc" | "discount";
type PriceBucket = "any" | "under_100" | "100_300" | "300_500" | "over_500";
type FilterTabKey = "type" | "brand" | "price" | "discount" | "availability" | "sort";

interface CategorySplitViewProps {
  category: string;
  subcategory: string;
  subcategories: DefaultThemeSubcategory[];
  products: DefaultThemeProduct[];
  banners: DefaultThemeBanner[];
  showBanners: boolean;
  bannerLayout?: string;
  showCategoryImages: boolean;
  showSortDropdown: boolean;
  darkMode: boolean;
  effectivePrimary: string;
  effectiveCtaColor: string;
  containerWidthClass: string;
  cardRadiusClass: string;
  onlineSettings?: any;
  onChangeSubView: (next: DefaultSubView) => void;
  renderProductCard: (
    item: DefaultThemeProduct,
    compact?: boolean,
    siblingList?: DefaultThemeProduct[],
  ) => ReactNode;
}

const PRICE_OPTIONS: Array<{ id: PriceBucket; label: string }> = [
  { id: "any", label: "All Prices" },
  { id: "under_100", label: "Under ₹100" },
  { id: "100_300", label: "₹100 – ₹300" },
  { id: "300_500", label: "₹300 – ₹500" },
  { id: "over_500", label: "Over ₹500" },
];

const DISCOUNT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: "All Discounts" },
  { value: 10, label: "10% OFF or more" },
  { value: 20, label: "20% OFF or more" },
  { value: 30, label: "30% OFF or more" },
  { value: 50, label: "50% OFF or more" },
];

const SORT_OPTIONS: Array<{ id: SortKey; label: string }> = [
  { id: "relevance", label: "Relevance" },
  { id: "price_asc", label: "Price: Low to High" },
  { id: "price_desc", label: "Price: High to Low" },
  { id: "discount", label: "Biggest Savings" },
];

function getDiscountPct(p: DefaultThemeProduct): number {
  const price = p.selling_price_paise ?? 0;
  const mrp = p.mrp_paise ?? 0;
  if (mrp > price && mrp > 0) {
    return Math.round(((mrp - price) / mrp) * 100);
  }
  return 0;
}

function isProductOutOfStock(p: DefaultThemeProduct): boolean {
  if (p.is_available === false || p.in_stock === false) return true;
  if (p.track_stock === false) return false;
  if (typeof p.available_qty === "number") return p.available_qty <= 0;
  if (typeof p.on_hand === "number") return p.on_hand <= 0;
  return false;
}

function matchesPriceBucket(p: DefaultThemeProduct, bucket: PriceBucket): boolean {
  if (bucket === "any") return true;
  const rupees = (p.selling_price_paise ?? 0) / 100;
  if (bucket === "under_100") return rupees < 100;
  if (bucket === "100_300") return rupees >= 100 && rupees <= 300;
  if (bucket === "300_500") return rupees > 300 && rupees <= 500;
  if (bucket === "over_500") return rupees > 500;
  return true;
}

export function CategorySplitView({
  category,
  subcategory,
  subcategories,
  products,
  banners,
  showBanners,
  bannerLayout,
  showCategoryImages,
  showSortDropdown,
  darkMode,
  effectivePrimary,
  effectiveCtaColor,
  containerWidthClass,
  cardRadiusClass,
  onlineSettings,
  onChangeSubView,
  renderProductCard,
}: CategorySplitViewProps) {
  const [sortOrder, setSortOrder] = useState<SortKey>("relevance");
  const [selectedBrands, setSelectedBrands] = useState<string[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [priceBucket, setPriceBucket] = useState<PriceBucket>("any");
  const [minDiscountPct, setMinDiscountPct] = useState<number>(0);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [onOfferOnly, setOnOfferOnly] = useState(false);
  const [popularOnly, setPopularOnly] = useState(false);
  const [variantsOnly, setVariantsOnly] = useState(false);

  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [activeFilterTab, setActiveFilterTab] = useState<FilterTabKey>("type");
  const [openPopover, setOpenPopover] = useState<"type" | "brand" | "price" | "sort" | null>(null);

  const rightScrollRef = useRef<HTMLDivElement | null>(null);
  const popoverRootRef = useRef<HTMLDivElement | null>(null);

  // Reset filters whenever the main category changes
  useEffect(() => {
    setSelectedBrands([]);
    setSelectedTypes([]);
    setPriceBucket("any");
    setMinDiscountPct(0);
    setInStockOnly(false);
    setOnOfferOnly(false);
    setPopularOnly(false);
    setVariantsOnly(false);
    setSortOrder("relevance");
    setOpenPopover(null);
    rightScrollRef.current?.scrollTo({ top: 0 });
  }, [category]);

  // Reset scroll + type multi-select when clicking a subcategory on the left rail
  useEffect(() => {
    setSelectedTypes([]);
    setOpenPopover(null);
    rightScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [subcategory]);

  // Close inline dropdown popovers on outside click or Escape
  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRootRef.current && !popoverRootRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPopover(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openPopover]);

  // Lock Escape key for filter modal/sheet
  useEffect(() => {
    if (!filterSheetOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFilterSheetOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [filterSheetOpen]);

  const catSubs = useMemo(
    () =>
      subcategories.filter(
        (s) => (s.parent_name || "").toLowerCase() === category.toLowerCase(),
      ),
    [subcategories, category],
  );

  const categoryProducts = useMemo(
    () =>
      products.filter(
        (p) => (p.category || "").toLowerCase() === category.toLowerCase(),
      ),
    [products, category],
  );

  // Base products for the selected left-rail subcategory ("ALL" or specific subcat)
  const railScopedProducts = useMemo(() => {
    if (subcategory === "ALL") return categoryProducts;
    return categoryProducts.filter(
      (p) => (p.sub_category || "").toLowerCase() === subcategory.toLowerCase(),
    );
  }, [categoryProducts, subcategory]);

  // Available brands inside current selection (with product counts)
  const availableBrands = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of railScopedProducts) {
      const b = (p.brand || "").trim();
      if (!b) continue;
      counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [railScopedProducts]);

  // Sub-category product counts & fallback image from first product in that sub-category
  const subMetaMap = useMemo(() => {
    const map = new Map<string, { count: number; fallbackImage: string | null }>();
    for (const p of categoryProducts) {
      const key = (p.sub_category || "").trim().toLowerCase();
      if (!key) continue;
      const cur = map.get(key) ?? { count: 0, fallbackImage: null };
      cur.count += 1;
      if (!cur.fallbackImage && p.image) cur.fallbackImage = p.image;
      map.set(key, cur);
    }
    return map;
  }, [categoryProducts]);

  // Filtered & sorted products
  const filteredProducts = useMemo(() => {
    const filtered = railScopedProducts.filter((p) => {
      if (selectedTypes.length > 0) {
        const sub = (p.sub_category || "").trim().toLowerCase();
        if (!selectedTypes.some((t) => t.toLowerCase() === sub)) return false;
      }
      if (selectedBrands.length > 0) {
        const b = (p.brand || "").trim().toLowerCase();
        if (!selectedBrands.some((sb) => sb.toLowerCase() === b)) return false;
      }
      if (!matchesPriceBucket(p, priceBucket)) return false;
      const disc = getDiscountPct(p);
      if (onOfferOnly && disc <= 0) return false;
      if (minDiscountPct > 0 && disc < minDiscountPct) return false;
      if (inStockOnly && isProductOutOfStock(p)) return false;
      if (popularOnly && !p.is_popular) return false;
      if (
        variantsOnly &&
        !p.variant_group_id &&
        !p.variant_label &&
        !(Array.isArray(p.variants) && p.variants.length > 1)
      ) {
        return false;
      }
      return true;
    });

    if (sortOrder === "relevance") return filtered;
    return [...filtered].sort((a, b) => {
      if (sortOrder === "price_asc") {
        return (a.selling_price_paise ?? 0) - (b.selling_price_paise ?? 0);
      }
      if (sortOrder === "price_desc") {
        return (b.selling_price_paise ?? 0) - (a.selling_price_paise ?? 0);
      }
      if (sortOrder === "discount") {
        return getDiscountPct(b) - getDiscountPct(a);
      }
      return 0;
    });
  }, [
    railScopedProducts,
    selectedTypes,
    selectedBrands,
    priceBucket,
    onOfferOnly,
    minDiscountPct,
    inStockOnly,
    popularOnly,
    variantsOnly,
    sortOrder,
  ]);

  const activeFilterCount =
    selectedBrands.length +
    selectedTypes.length +
    (priceBucket !== "any" ? 1 : 0) +
    (minDiscountPct > 0 ? 1 : 0) +
    (inStockOnly ? 1 : 0) +
    (onOfferOnly ? 1 : 0) +
    (popularOnly ? 1 : 0) +
    (variantsOnly ? 1 : 0) +
    (sortOrder !== "relevance" ? 1 : 0);

  function clearAllFilters() {
    setSelectedBrands([]);
    setSelectedTypes([]);
    setPriceBucket("any");
    setMinDiscountPct(0);
    setInStockOnly(false);
    setOnOfferOnly(false);
    setPopularOnly(false);
    setVariantsOnly(false);
    setSortOrder("relevance");
  }

  function toggleBrand(brandName: string) {
    setSelectedBrands((prev) =>
      prev.includes(brandName)
        ? prev.filter((b) => b !== brandName)
        : [...prev, brandName],
    );
  }

  function toggleType(typeName: string) {
    setSelectedTypes((prev) =>
      prev.includes(typeName)
        ? prev.filter((t) => t !== typeName)
        : [...prev, typeName],
    );
  }

  function openSheetOnTab(tab: FilterTabKey) {
    setOpenPopover(null);
    setActiveFilterTab(tab);
    setFilterSheetOpen(true);
  }

  const activeTitle = subcategory === "ALL" ? category : subcategory;

  const chipBase = darkMode
    ? "border-[#2A303C] bg-[#171A21] text-slate-200 hover:border-slate-500"
    : "border-slate-200/90 bg-white text-slate-700 hover:border-slate-300";

  const allFilterTabs: Array<{ key: FilterTabKey; label: string; count: number; hidden?: boolean }> = [
    {
      key: "type",
      label: "Type",
      count: selectedTypes.length,
      hidden: subcategory !== "ALL" || catSubs.length === 0,
    },
    {
      key: "brand",
      label: "Brand",
      count: selectedBrands.length,
      hidden: availableBrands.length === 0,
    },
    { key: "price", label: "Price", count: priceBucket !== "any" ? 1 : 0 },
    { key: "discount", label: "Discount", count: minDiscountPct > 0 ? 1 : 0 },
    {
      key: "availability",
      label: "More",
      count:
        (inStockOnly ? 1 : 0) +
        (onOfferOnly ? 1 : 0) +
        (popularOnly ? 1 : 0) +
        (variantsOnly ? 1 : 0),
    },
    { key: "sort", label: "Sort By", count: sortOrder !== "relevance" ? 1 : 0 },
  ];
  const filterTabs = allFilterTabs.filter((t) => !t.hidden);

  // Ensure activeFilterTab is always a visible tab
  const effectiveFilterTab: FilterTabKey = filterTabs.some((t) => t.key === activeFilterTab)
    ? activeFilterTab
    : (filterTabs[0]?.key ?? "price");

  const activeWashBg = darkMode
    ? `color-mix(in srgb, ${effectivePrimary} 18%, #171A21)`
    : `color-mix(in srgb, ${effectivePrimary} 11%, #ffffff)`;

  return (
    <div
      className={`flex h-full min-h-0 flex-1 flex-col overflow-hidden ${
        darkMode ? "bg-[#0E1015] text-[#F3F5F8]" : "bg-white text-slate-900"
      }`}
    >
      {/* DESKTOP BREADCRUMB BAR (Fixed above the split, matching Reference Image 2) */}
      <div
        className={`hidden md:block shrink-0 border-b ${
          darkMode ? "border-[#232836] bg-[#0E1015]" : "border-slate-100 bg-white"
        }`}
      >
        <div className={`mx-auto ${containerWidthClass} flex items-center gap-1.5 px-5 py-2.5 text-[12.5px]`}>
          <button
            type="button"
            onClick={() => onChangeSubView({ kind: "home" })}
            className={`transition cursor-pointer ${
              darkMode ? "text-slate-400 hover:text-white" : "text-slate-500 hover:text-slate-900"
            }`}
          >
            Home
          </button>
          <ChevronRight size={12} className="text-slate-400 shrink-0" />
          <button
            type="button"
            onClick={() =>
              onChangeSubView({ kind: "category_split", category, subcategory: "ALL" })
            }
            className={`transition cursor-pointer ${
              subcategory === "ALL"
                ? darkMode
                  ? "font-semibold text-white"
                  : "font-semibold text-slate-900"
                : darkMode
                  ? "text-slate-400 hover:text-white"
                  : "text-slate-500 hover:text-slate-900"
            }`}
          >
            {category}
          </button>
          {subcategory !== "ALL" ? (
            <>
              <ChevronRight size={12} className="text-slate-400 shrink-0" />
              <span className={`truncate font-semibold ${darkMode ? "text-white" : "text-slate-900"}`}>
                {subcategory}
              </span>
            </>
          ) : null}
        </div>
      </div>

      {/* LOCKED SPLIT BODY: Left Sub-Categories Fixed + Right Products Independently Scrollable */}
      <div
        className={`mx-auto flex min-h-0 w-full flex-1 overflow-hidden ${containerWidthClass} md:px-5`}
      >
        {/* LEFT FIXED SUB-CATEGORY RAIL */}
        <aside
          aria-label="Subcategories"
          className={`h-full w-[78px] sm:w-[94px] md:w-[220px] lg:w-[236px] shrink-0 overflow-y-auto no-scrollbar border-r pb-28 md:pb-8 pt-1.5 md:pt-3 ${
            darkMode
              ? "border-[#232836] bg-[#0E1015]"
              : "border-slate-200/80 bg-white"
          }`}
        >
          {/* "All" Row */}
          <button
            type="button"
            onClick={() =>
              onChangeSubView({ kind: "category_split", category, subcategory: "ALL" })
            }
            style={subcategory === "ALL" ? { backgroundColor: activeWashBg } : undefined}
            className={`relative flex w-full flex-col md:flex-row items-center md:justify-start gap-1 md:gap-3 px-1.5 py-2.5 md:px-4 md:py-3 text-center md:text-left transition cursor-pointer focus:outline-none ${
              subcategory === "ALL"
                ? darkMode
                  ? "text-white"
                  : "text-slate-950"
                : darkMode
                  ? "text-slate-400 hover:bg-white/[0.04]"
                  : "text-slate-700 hover:bg-slate-50/90"
            }`}
          >
            {subcategory === "ALL" ? (
              <span
                className="absolute left-0 top-1.5 bottom-1.5 w-[3.5px] rounded-r-full"
                style={{ backgroundColor: effectivePrimary }}
              />
            ) : null}
            <span
              className="grid size-11 md:size-10 shrink-0 place-items-center rounded-xl text-white shadow-2xs"
              style={{ backgroundColor: effectiveCtaColor }}
            >
              <Tag size={17} />
            </span>
            <span
              className={`text-[10.5px] md:text-[13.5px] leading-tight line-clamp-2 ${
                subcategory === "ALL" ? "font-bold" : "font-medium"
              }`}
              style={
                subcategory === "ALL" && !darkMode
                  ? { color: effectiveCtaColor }
                  : undefined
              }
            >
              All
            </span>
          </button>

          {/* Sub-Category Rows */}
          {catSubs.map((sub) => {
            const active = subcategory.toLowerCase() === sub.name.toLowerCase();
            const meta = subMetaMap.get(sub.name.toLowerCase());
            const thumbUrl = (showCategoryImages && sub.image) || meta?.fallbackImage || null;
            return (
              <button
                key={sub.id ?? sub.name}
                type="button"
                onClick={() =>
                  onChangeSubView({
                    kind: "category_split",
                    category,
                    subcategory: sub.name,
                  })
                }
                style={active ? { backgroundColor: activeWashBg } : undefined}
                className={`relative flex w-full flex-col md:flex-row items-center md:justify-start gap-1 md:gap-3 px-1.5 py-2.5 md:px-4 md:py-3 text-center md:text-left transition cursor-pointer focus:outline-none ${
                  active
                    ? darkMode
                      ? "text-white"
                      : "text-slate-950"
                    : darkMode
                      ? "text-slate-400 hover:bg-white/[0.04]"
                      : "text-slate-700 hover:bg-slate-50/90"
                }`}
              >
                {active ? (
                  <span
                    className="absolute left-0 top-1.5 bottom-1.5 w-[3.5px] rounded-r-full"
                    style={{ backgroundColor: effectivePrimary }}
                  />
                ) : null}
                <div
                  style={
                    thumbUrl
                      ? undefined
                      : getTazaCategoryTileStyle(sub.name, darkMode)
                  }
                  className={`flex size-11 md:size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border transition ${
                    thumbUrl
                      ? darkMode
                        ? "border-white/10 bg-[#1B1F2A]"
                        : "border-slate-200/70 bg-slate-50"
                      : ""
                  }`}
                >
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={sub.name}
                      className={`h-full w-full object-contain p-1 ${darkMode ? "" : "mix-blend-multiply"}`}
                    />
                  ) : (
                    <ZeptoCategoryIcon name={sub.name} size={21} darkMode={darkMode} />
                  )}
                </div>
                <span
                  className={`text-[10.5px] md:text-[13.5px] leading-tight line-clamp-2 ${
                    active ? "font-bold" : "font-medium"
                  }`}
                  style={
                    active && !darkMode
                      ? { color: effectiveCtaColor }
                      : undefined
                  }
                >
                  {sub.name}
                </span>
              </button>
            );
          })}
        </aside>

        {/* RIGHT COLUMN: Fixed Title + Filter Bar on Top, Independently Scrollable Products Below */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* PINNED TOP BAR: Title + Horizontal Filter Pills (Zepto Image 2 & 3 Style) */}
          <div
            ref={popoverRootRef}
            className={`relative z-20 shrink-0 border-b px-2.5 sm:px-4 md:px-6 pt-2.5 md:pt-4 pb-2.5 md:pb-3 ${
              darkMode
                ? "border-[#232836] bg-[#0E1015]"
                : "border-slate-100 bg-white"
            }`}
          >
            {/* Title + Count Row (Desktop prominent like Image 2, compact on mobile) */}
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2 min-w-0">
                <h1 className="truncate text-[16px] sm:text-[18px] md:text-[22px] font-extrabold tracking-tight">
                  {activeTitle}
                </h1>
                <span className="shrink-0 text-[11.5px] md:text-[12.5px] font-medium text-slate-400 tabular-nums">
                  ({filteredProducts.length})
                </span>
              </div>
              {activeFilterCount > 0 ? (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition cursor-pointer hover:opacity-80"
                  style={{ color: effectiveCtaColor }}
                >
                  <RotateCcw size={12} />
                  <span>Clear ({activeFilterCount})</span>
                </button>
              ) : null}
            </div>

            {/* FILTER PILLS STRIP (Horizontal Scrollable, Matching Image 2 & Image 3) */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {/* 1. All Filters Modal/Sheet Trigger */}
              <button
                type="button"
                onClick={() => openSheetOnTab(filterTabs[0]?.key ?? "price")}
                aria-label="Open all filters"
                style={
                  activeFilterCount > 0
                    ? {
                        borderColor: effectivePrimary,
                        backgroundColor: activeWashBg,
                        color: darkMode ? "#ffffff" : effectiveCtaColor,
                      }
                    : undefined
                }
                className={`relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer ${
                  activeFilterCount > 0 ? "" : chipBase
                }`}
              >
                <SlidersHorizontal size={15} />
                {activeFilterCount > 0 ? (
                  <span
                    className="grid size-4.5 place-items-center rounded-full text-[10px] font-bold text-white"
                    style={{ backgroundColor: effectivePrimary }}
                  >
                    {activeFilterCount}
                  </span>
                ) : null}
              </button>

              {/* 2. Type Dropdown Chip (only when viewing ALL subcategories and subcats exist) */}
              {subcategory === "ALL" && catSubs.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (typeof window !== "undefined" && window.innerWidth < 768) {
                      openSheetOnTab("type");
                    } else {
                      setOpenPopover((p) => (p === "type" ? null : "type"));
                    }
                  }}
                  style={
                    selectedTypes.length > 0
                      ? {
                          borderColor: effectivePrimary,
                          backgroundColor: activeWashBg,
                          color: darkMode ? "#ffffff" : effectiveCtaColor,
                        }
                      : undefined
                  }
                  className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer ${
                    selectedTypes.length > 0 ? "" : chipBase
                  }`}
                >
                  <span>
                    Type{selectedTypes.length > 0 ? ` (${selectedTypes.length})` : ""}
                  </span>
                  <ChevronDown size={14} className="opacity-70" />
                </button>
              ) : null}

              {/* 3. Brand Dropdown Chip (when brands exist in this category/subcat) */}
              {availableBrands.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (typeof window !== "undefined" && window.innerWidth < 768) {
                      openSheetOnTab("brand");
                    } else {
                      setOpenPopover((p) => (p === "brand" ? null : "brand"));
                    }
                  }}
                  style={
                    selectedBrands.length > 0
                      ? {
                          borderColor: effectivePrimary,
                          backgroundColor: activeWashBg,
                          color: darkMode ? "#ffffff" : effectiveCtaColor,
                        }
                      : undefined
                  }
                  className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer ${
                    selectedBrands.length > 0 ? "" : chipBase
                  }`}
                >
                  <span>
                    Brand{selectedBrands.length > 0 ? ` (${selectedBrands.length})` : ""}
                  </span>
                  <ChevronDown size={14} className="opacity-70" />
                </button>
              ) : null}

              {/* 4. Quick Visual Sub-Category Chips (Image 2 style with mini icons!) */}
              {subcategory === "ALL" &&
                catSubs.slice(0, 6).map((sub) => {
                  const active = selectedTypes.includes(sub.name);
                  const meta = subMetaMap.get(sub.name.toLowerCase());
                  const thumb = (showCategoryImages && sub.image) || meta?.fallbackImage || null;
                  return (
                    <button
                      key={`chip-${sub.id ?? sub.name}`}
                      type="button"
                      onClick={() => toggleType(sub.name)}
                      style={
                        active
                          ? {
                              borderColor: effectivePrimary,
                              backgroundColor: activeWashBg,
                              color: darkMode ? "#ffffff" : effectiveCtaColor,
                            }
                          : undefined
                      }
                      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border pl-1.5 pr-3 text-[12.5px] font-semibold transition cursor-pointer ${
                        active ? "" : chipBase
                      }`}
                    >
                      <span
                        className={`flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-lg ${
                          darkMode ? "bg-[#232836]" : "bg-slate-100/90"
                        }`}
                      >
                        {thumb ? (
                          <img src={thumb} alt="" className="h-full w-full object-contain p-0.5" />
                        ) : (
                          <ZeptoCategoryIcon name={sub.name} size={14} darkMode={darkMode} />
                        )}
                      </span>
                      <span className="whitespace-nowrap">{sub.name}</span>
                    </button>
                  );
                })}

              {/* 5. Quick Brand Chips when inside a specific Sub-Category */}
              {subcategory !== "ALL" &&
                availableBrands.slice(0, 5).map((b) => {
                  const active = selectedBrands.includes(b.name);
                  return (
                    <button
                      key={`brand-chip-${b.name}`}
                      type="button"
                      onClick={() => toggleBrand(b.name)}
                      style={
                        active
                          ? {
                              borderColor: effectivePrimary,
                              backgroundColor: activeWashBg,
                              color: darkMode ? "#ffffff" : effectiveCtaColor,
                            }
                          : undefined
                      }
                      className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer ${
                        active ? "" : chipBase
                      }`}
                    >
                      <span className="whitespace-nowrap">{b.name}</span>
                    </button>
                  );
                })}

              {/* 6. Price Dropdown Chip */}
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== "undefined" && window.innerWidth < 768) {
                    openSheetOnTab("price");
                  } else {
                    setOpenPopover((p) => (p === "price" ? null : "price"));
                  }
                }}
                style={
                  priceBucket !== "any"
                    ? {
                        borderColor: effectivePrimary,
                        backgroundColor: activeWashBg,
                        color: darkMode ? "#ffffff" : effectiveCtaColor,
                      }
                    : undefined
                }
                className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer ${
                  priceBucket !== "any" ? "" : chipBase
                }`}
              >
                <span>
                  {priceBucket === "any"
                    ? "Price"
                    : PRICE_OPTIONS.find((p) => p.id === priceBucket)?.label ?? "Price"}
                </span>
                <ChevronDown size={14} className="opacity-70" />
              </button>

              {/* 7. Quick On Offer Toggle Chip */}
              <button
                type="button"
                onClick={() => setOnOfferOnly((v) => !v)}
                style={
                  onOfferOnly
                    ? {
                        borderColor: effectivePrimary,
                        backgroundColor: activeWashBg,
                        color: darkMode ? "#ffffff" : effectiveCtaColor,
                      }
                    : undefined
                }
                className={`inline-flex h-9 shrink-0 items-center rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer whitespace-nowrap ${
                  onOfferOnly ? "" : chipBase
                }`}
              >
                On Offer
              </button>

              {/* 8. Quick In Stock Toggle Chip */}
              <button
                type="button"
                onClick={() => setInStockOnly((v) => !v)}
                style={
                  inStockOnly
                    ? {
                        borderColor: effectivePrimary,
                        backgroundColor: activeWashBg,
                        color: darkMode ? "#ffffff" : effectiveCtaColor,
                      }
                    : undefined
                }
                className={`inline-flex h-9 shrink-0 items-center rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer whitespace-nowrap ${
                  inStockOnly ? "" : chipBase
                }`}
              >
                In Stock
              </button>

              {/* 9. Sort Dropdown Chip */}
              {showSortDropdown ? (
                <button
                  type="button"
                  onClick={() => {
                    if (typeof window !== "undefined" && window.innerWidth < 768) {
                      openSheetOnTab("sort");
                    } else {
                      setOpenPopover((p) => (p === "sort" ? null : "sort"));
                    }
                  }}
                  style={
                    sortOrder !== "relevance"
                      ? {
                          borderColor: effectivePrimary,
                          backgroundColor: activeWashBg,
                          color: darkMode ? "#ffffff" : effectiveCtaColor,
                        }
                      : undefined
                  }
                  className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border px-3 text-[12.5px] font-semibold transition cursor-pointer whitespace-nowrap ${
                    sortOrder !== "relevance" ? "" : chipBase
                  }`}
                >
                  <span>
                    {sortOrder === "relevance"
                      ? "Sort"
                      : SORT_OPTIONS.find((s) => s.id === sortOrder)?.label ?? "Sort"}
                  </span>
                  <ChevronDown size={14} className="opacity-70" />
                </button>
              ) : null}
            </div>

            {/* DESKTOP INLINE FILTER POPOVER */}
            {openPopover ? (
              <div
                className={`hidden md:block absolute left-6 top-full mt-1.5 w-[280px] rounded-2xl border p-2.5 shadow-xl z-30 ${
                  darkMode
                    ? "border-[#2A303C] bg-[#171A21] text-slate-100"
                    : "border-slate-200 bg-white text-slate-800"
                }`}
              >
                {openPopover === "type" ? (
                  <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
                    {catSubs.map((sub) => {
                      const checked = selectedTypes.includes(sub.name);
                      const cnt = subMetaMap.get(sub.name.toLowerCase())?.count ?? 0;
                      return (
                        <button
                          key={sub.id ?? sub.name}
                          type="button"
                          onClick={() => toggleType(sub.name)}
                          className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition cursor-pointer ${
                            darkMode ? "hover:bg-white/5" : "hover:bg-slate-50"
                          }`}
                        >
                          <span className={checked ? "font-semibold" : "font-medium"}>
                            {sub.name}{" "}
                            <span className="text-[11px] text-slate-400">({cnt})</span>
                          </span>
                          <span
                            className={`grid size-5 place-items-center rounded-full border transition ${
                              checked
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={checked ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {checked ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {openPopover === "brand" ? (
                  <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
                    {availableBrands.map((b) => {
                      const checked = selectedBrands.includes(b.name);
                      return (
                        <button
                          key={b.name}
                          type="button"
                          onClick={() => toggleBrand(b.name)}
                          className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition cursor-pointer ${
                            darkMode ? "hover:bg-white/5" : "hover:bg-slate-50"
                          }`}
                        >
                          <span className={checked ? "font-semibold" : "font-medium"}>
                            {b.name}{" "}
                            <span className="text-[11px] text-slate-400">({b.count})</span>
                          </span>
                          <span
                            className={`grid size-5 place-items-center rounded-full border transition ${
                              checked
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={checked ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {checked ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {openPopover === "price" ? (
                  <div className="space-y-1">
                    {PRICE_OPTIONS.map((opt) => {
                      const active = priceBucket === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setPriceBucket(opt.id);
                            setOpenPopover(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition cursor-pointer ${
                            darkMode ? "hover:bg-white/5" : "hover:bg-slate-50"
                          }`}
                        >
                          <span className={active ? "font-semibold" : "font-medium"}>
                            {opt.label}
                          </span>
                          <span
                            className={`grid size-5 place-items-center rounded-full border ${
                              active
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={active ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {active ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {openPopover === "sort" ? (
                  <div className="space-y-1">
                    {SORT_OPTIONS.map((opt) => {
                      const active = sortOrder === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setSortOrder(opt.id);
                            setOpenPopover(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition cursor-pointer ${
                            darkMode ? "hover:bg-white/5" : "hover:bg-slate-50"
                          }`}
                        >
                          <span className={active ? "font-semibold" : "font-medium"}>
                            {opt.label}
                          </span>
                          <span
                            className={`grid size-5 place-items-center rounded-full border ${
                              active
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={active ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {active ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* RIGHT INDEPENDENTLY SCROLLABLE PRODUCTS AREA */}
          <div
            ref={rightScrollRef}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 sm:px-4 md:px-6 pt-3 md:pt-4 pb-36 md:pb-12"
          >
            <div className="space-y-4">
              {showBanners && banners.length > 0 ? (
                <div className="hidden sm:block">
                  <StorefrontBanners
                    onlineSettings={onlineSettings}
                    banners={banners.slice(0, 3)}
                    showBanners={showBanners}
                    bannerLayout={bannerLayout}
                    themeVariant="default"
                    brandPrimaryColor={effectivePrimary}
                    cornerRadiusClass={cardRadiusClass}
                  />
                </div>
              ) : null}

              {filteredProducts.length === 0 ? (
                <div
                  className={`flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-14 text-center ${
                    darkMode
                      ? "border-[#2A303C] bg-[#14171F] text-slate-400"
                      : "border-slate-200 bg-slate-50/60 text-slate-500"
                  }`}
                >
                  <p className="text-[14.5px] font-semibold">
                    {activeFilterCount > 0
                      ? "No products match your selected filters."
                      : "No products in this selection yet."}
                  </p>
                  {activeFilterCount > 0 ? (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      style={{ backgroundColor: effectiveCtaColor }}
                      className="mt-3.5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-bold text-white shadow-xs transition hover:opacity-95 cursor-pointer"
                    >
                      <RotateCcw size={13} />
                      <span>Clear all filters</span>
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-x-2.5 gap-y-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 sm:gap-x-4 sm:gap-y-6">
                  {filteredProducts.map((item) =>
                    renderProductCard(item, false, filteredProducts),
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* 2-PANE FILTERS BOTTOM SHEET (MOBILE) / MODAL (DESKTOP) — Reference Image 4 */}
      {filterSheetOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-slate-950/55 backdrop-blur-[1px]"
          onClick={() => setFilterSheetOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Filter products"
            onClick={(e) => e.stopPropagation()}
            className={`flex w-full md:max-w-[540px] max-h-[82dvh] md:max-h-[76vh] flex-col overflow-hidden rounded-t-3xl md:rounded-2xl shadow-2xl ${
              darkMode ? "bg-[#151923] text-white" : "bg-white text-slate-900"
            }`}
          >
            {/* Mobile Drag Handle */}
            <div className="flex justify-center pt-2.5 pb-1 md:hidden">
              <span className="h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
            </div>

            {/* Sheet Header */}
            <div
              className={`flex items-center justify-between border-b px-5 py-3.5 ${
                darkMode ? "border-[#232836]" : "border-slate-100"
              }`}
            >
              <h2 className="text-[18px] font-extrabold tracking-tight">Filters</h2>
              <button
                type="button"
                onClick={() => setFilterSheetOpen(false)}
                aria-label="Close filters"
                className={`grid size-8 place-items-center rounded-full transition cursor-pointer ${
                  darkMode ? "hover:bg-white/10 text-slate-300" : "hover:bg-slate-100 text-slate-700"
                }`}
              >
                <X size={19} />
              </button>
            </div>

            {/* 2-Pane Split Body (Left Category Tabs + Right Options List) */}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Left Tabs Rail */}
              <div
                className={`w-[126px] sm:w-[146px] shrink-0 overflow-y-auto border-r ${
                  darkMode
                    ? "border-[#232836] bg-[#10131B]"
                    : "border-slate-100 bg-slate-50/70"
                }`}
              >
                {filterTabs.map((tab) => {
                  const isActive = effectiveFilterTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setActiveFilterTab(tab.key)}
                      style={isActive ? { backgroundColor: activeWashBg } : undefined}
                      className={`relative flex w-full items-center justify-between px-4 py-3.5 text-left text-[13.5px] transition cursor-pointer ${
                        isActive
                          ? darkMode
                            ? "font-bold text-white"
                            : "font-bold text-slate-950"
                          : darkMode
                            ? "font-medium text-slate-400 hover:text-slate-200"
                            : "font-medium text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {isActive ? (
                        <span
                          className="absolute left-0 top-0 bottom-0 w-[3.5px]"
                          style={{ backgroundColor: effectivePrimary }}
                        />
                      ) : null}
                      <span>{tab.label}</span>
                      {tab.count > 0 ? (
                        <span
                          className="grid size-5 place-items-center rounded-full text-[10px] font-bold text-white"
                          style={{ backgroundColor: effectivePrimary }}
                        >
                          {tab.count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {/* Right Options Panel */}
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
                {effectiveFilterTab === "type" ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {catSubs.map((sub) => {
                      const checked = selectedTypes.includes(sub.name);
                      const cnt = subMetaMap.get(sub.name.toLowerCase())?.count ?? 0;
                      return (
                        <button
                          key={sub.id ?? sub.name}
                          type="button"
                          onClick={() => toggleType(sub.name)}
                          className="flex w-full items-center justify-between py-3.5 text-left cursor-pointer"
                        >
                          <span className={`text-[14px] ${checked ? "font-bold" : "font-medium"}`}>
                            {sub.name}{" "}
                            <span className="text-[12px] font-normal text-slate-400">({cnt})</span>
                          </span>
                          <span
                            className={`grid size-5.5 shrink-0 place-items-center rounded-full border-2 transition ${
                              checked
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={checked ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {checked ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {effectiveFilterTab === "brand" ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {availableBrands.map((b) => {
                      const checked = selectedBrands.includes(b.name);
                      return (
                        <button
                          key={b.name}
                          type="button"
                          onClick={() => toggleBrand(b.name)}
                          className="flex w-full items-center justify-between py-3.5 text-left cursor-pointer"
                        >
                          <span className={`text-[14px] ${checked ? "font-bold" : "font-medium"}`}>
                            {b.name}{" "}
                            <span className="text-[12px] font-normal text-slate-400">
                              ({b.count})
                            </span>
                          </span>
                          <span
                            className={`grid size-5.5 shrink-0 place-items-center rounded-full border-2 transition ${
                              checked
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={checked ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {checked ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {effectiveFilterTab === "price" ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {PRICE_OPTIONS.map((opt) => {
                      const active = priceBucket === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPriceBucket(opt.id)}
                          className="flex w-full items-center justify-between py-3.5 text-left cursor-pointer"
                        >
                          <span className={`text-[14px] ${active ? "font-bold" : "font-medium"}`}>
                            {opt.label}
                          </span>
                          <span
                            className={`grid size-5.5 shrink-0 place-items-center rounded-full border-2 transition ${
                              active
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={active ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {active ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {effectiveFilterTab === "discount" ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {DISCOUNT_OPTIONS.map((opt) => {
                      const active = minDiscountPct === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setMinDiscountPct(opt.value)}
                          className="flex w-full items-center justify-between py-3.5 text-left cursor-pointer"
                        >
                          <span className={`text-[14px] ${active ? "font-bold" : "font-medium"}`}>
                            {opt.label}
                          </span>
                          <span
                            className={`grid size-5.5 shrink-0 place-items-center rounded-full border-2 transition ${
                              active
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={active ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {active ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {effectiveFilterTab === "availability" ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {[
                      {
                        label: "In Stock Only",
                        checked: inStockOnly,
                        toggle: () => setInStockOnly((v) => !v),
                      },
                      {
                        label: "On Offer / Discounted",
                        checked: onOfferOnly,
                        toggle: () => setOnOfferOnly((v) => !v),
                      },
                      {
                        label: "Popular Picks",
                        checked: popularOnly,
                        toggle: () => setPopularOnly((v) => !v),
                      },
                      {
                        label: "Multiple Pack Variants",
                        checked: variantsOnly,
                        toggle: () => setVariantsOnly((v) => !v),
                      },
                    ].map((row) => (
                      <button
                        key={row.label}
                        type="button"
                        onClick={row.toggle}
                        className="flex w-full items-center justify-between py-3.5 text-left cursor-pointer"
                      >
                        <span className={`text-[14px] ${row.checked ? "font-bold" : "font-medium"}`}>
                          {row.label}
                        </span>
                        <span
                          className={`grid size-5.5 shrink-0 place-items-center rounded-full border-2 transition ${
                            row.checked
                              ? "border-transparent text-white"
                              : darkMode
                                ? "border-slate-600"
                                : "border-slate-300"
                          }`}
                          style={row.checked ? { backgroundColor: effectivePrimary } : undefined}
                        >
                          {row.checked ? <Check size={12} strokeWidth={3} /> : null}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}

                {effectiveFilterTab === "sort" ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {SORT_OPTIONS.map((opt) => {
                      const active = sortOrder === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSortOrder(opt.id)}
                          className="flex w-full items-center justify-between py-3.5 text-left cursor-pointer"
                        >
                          <span className={`text-[14px] ${active ? "font-bold" : "font-medium"}`}>
                            {opt.label}
                          </span>
                          <span
                            className={`grid size-5.5 shrink-0 place-items-center rounded-full border-2 transition ${
                              active
                                ? "border-transparent text-white"
                                : darkMode
                                  ? "border-slate-600"
                                  : "border-slate-300"
                            }`}
                            style={active ? { backgroundColor: effectivePrimary } : undefined}
                          >
                            {active ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Sheet Footer: Clear all + Show X products (Reference Image 4) */}
            <div
              className={`flex items-center gap-3 border-t px-4 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] ${
                darkMode ? "border-[#232836] bg-[#151923]" : "border-slate-100 bg-white"
              }`}
            >
              <button
                type="button"
                onClick={clearAllFilters}
                disabled={activeFilterCount === 0}
                style={
                  activeFilterCount > 0
                    ? { color: darkMode ? "#ffffff" : effectiveCtaColor }
                    : undefined
                }
                className={`h-11 flex-1 rounded-xl border text-[13.5px] font-bold transition ${
                  activeFilterCount > 0
                    ? darkMode
                      ? "border-slate-600 hover:bg-white/5 cursor-pointer"
                      : "border-slate-200 hover:bg-slate-50 cursor-pointer"
                    : darkMode
                      ? "border-[#232836] text-slate-600 cursor-not-allowed"
                      : "border-slate-100 text-slate-300 cursor-not-allowed"
                }`}
              >
                Clear all
              </button>
              <button
                type="button"
                onClick={() => setFilterSheetOpen(false)}
                style={{ backgroundColor: effectiveCtaColor }}
                className="h-11 flex-[1.6] rounded-xl text-[13.5px] font-bold text-white shadow-sm transition hover:opacity-95 cursor-pointer tabular-nums"
              >
                Show {filteredProducts.length}{" "}
                {filteredProducts.length === 1 ? "product" : "products"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
