"use client";

import {
  ArrowDownUp,
  BadgePercent,
  Check,
  Flame,
  IndianRupee,
  LayoutGrid,
  Layers,
  PackageCheck,
  Tag,
  X,
} from "lucide-react";
import { useState } from "react";

export type StorefrontSortOption =
  | "relevance"
  | "price_asc"
  | "price_desc"
  | "name"
  | "discount_desc";

export type StorefrontPriceBucket = "any" | "under_100" | "100_300" | "300_500" | "over_500";

export interface StorefrontAdvancedFilters {
  sortBy: StorefrontSortOption;
  inStockOnly: boolean;
  popularOnly: boolean;
  variantsOnly: boolean;
  onOfferOnly: boolean;
  minDiscountPct: 0 | 10 | 25 | 50;
  priceBucket: StorefrontPriceBucket;
  selectedBrands: string[];
  selectedCollection: string | null;
}

export const DEFAULT_ADVANCED_FILTERS: StorefrontAdvancedFilters = {
  sortBy: "relevance",
  inStockOnly: false,
  popularOnly: false,
  variantsOnly: false,
  onOfferOnly: false,
  minDiscountPct: 0,
  priceBucket: "any",
  selectedBrands: [],
  selectedCollection: null,
};

export function countActiveAdvancedFilters(
  f: StorefrontAdvancedFilters,
  activeCategory?: string,
): number {
  let count = 0;
  if (f.sortBy !== "relevance") count++;
  if (activeCategory && activeCategory !== "All") count++;
  if (f.inStockOnly) count++;
  if (f.popularOnly) count++;
  if (f.variantsOnly) count++;
  if (f.onOfferOnly) count++;
  if (f.minDiscountPct > 0) count++;
  if (f.priceBucket !== "any") count++;
  if (f.selectedBrands.length > 0) count += f.selectedBrands.length;
  if (f.selectedCollection) count++;
  return count;
}

type FilterTabId =
  | "sort"
  | "category"
  | "availability"
  | "offers"
  | "price"
  | "brands"
  | "collections";

export interface AdvancedFiltersModalProps {
  open: boolean;
  darkMode: boolean;
  primaryColor: string;
  currencySymbol: string;
  filters: StorefrontAdvancedFilters;
  activeCategory: string;
  availableCategories: { name: string; count: number }[];
  availableBrands: string[];
  availableCollections: { id: string; name: string }[];
  matchedCount: number;
  onSelectCategory: (category: string) => void;
  onChange: (next: StorefrontAdvancedFilters) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export function AdvancedFiltersModal({
  open,
  darkMode,
  primaryColor,
  currencySymbol,
  filters,
  activeCategory,
  availableCategories,
  availableBrands,
  availableCollections,
  matchedCount,
  onSelectCategory,
  onChange,
  onClearAll,
  onClose,
}: AdvancedFiltersModalProps) {
  const [activeTab, setActiveTab] = useState<FilterTabId>("sort");

  if (!open) return null;

  const hasCategories = availableCategories.length > 1;
  const activeCount = countActiveAdvancedFilters(filters, activeCategory);

  const tabs: { id: FilterTabId; label: string; icon: typeof ArrowDownUp; activeDot: boolean }[] = [
    {
      id: "sort",
      label: "Sort By",
      icon: ArrowDownUp,
      activeDot: filters.sortBy !== "relevance",
    },
    ...(hasCategories
      ? [
          {
            id: "category" as FilterTabId,
            label: "Category",
            icon: LayoutGrid,
            activeDot: activeCategory !== "All",
          },
        ]
      : []),
    {
      id: "availability",
      label: "Stock",
      icon: PackageCheck,
      activeDot: filters.inStockOnly || filters.popularOnly || filters.variantsOnly,
    },
    {
      id: "offers",
      label: "Offers",
      icon: BadgePercent,
      activeDot: filters.onOfferOnly || filters.minDiscountPct > 0,
    },
    {
      id: "price",
      label: "Price",
      icon: IndianRupee,
      activeDot: filters.priceBucket !== "any",
    },
    ...(availableBrands.length > 0
      ? [
          {
            id: "brands" as FilterTabId,
            label: "Brands",
            icon: Tag,
            activeDot: filters.selectedBrands.length > 0,
          },
        ]
      : []),
    ...(availableCollections.length > 0
      ? [
          {
            id: "collections" as FilterTabId,
            label: "Collections",
            icon: Layers,
            activeDot: Boolean(filters.selectedCollection),
          },
        ]
      : []),
  ];

  const sheetBg = darkMode ? "#11131a" : "#f8fafc";
  const headerBg = darkMode ? "#151822" : "#ffffff";
  const railBg = darkMode ? "#141720" : "#ffffff";
  const cardBg = darkMode ? "#181c28" : "#ffffff";
  const borderColor = darkMode ? "rgba(255,255,255,0.09)" : "#e2e8f0";
  const textPrimary = darkMode ? "#f8fafc" : "#0f172a";
  const textMuted = darkMode ? "#94a3b8" : "#64748b";

  const optionStyle = (selected: boolean) => ({
    backgroundColor: selected
      ? `color-mix(in srgb, ${primaryColor} ${darkMode ? "20%" : "10%"}, ${cardBg})`
      : darkMode
      ? "#1f2433"
      : "#f8fafc",
    borderColor: selected ? primaryColor : borderColor,
    color: selected ? (darkMode ? "#ffffff" : "#0f172a") : textPrimary,
  });

  const sortOptions: { value: StorefrontSortOption; label: string; sub: string }[] = [
    { value: "relevance", label: "Relevance", sub: "Recommended default order" },
    { value: "price_asc", label: "Price: Low to High", sub: "Lowest price first" },
    { value: "price_desc", label: "Price: High to Low", sub: "Highest price first" },
    { value: "discount_desc", label: "Biggest Savings", sub: "Highest discount first" },
    { value: "name", label: "Name: A to Z", sub: "Alphabetical catalog order" },
  ];

  const scrollToSection = (id: FilterTabId) => {
    setActiveTab(id);
    const el = document.getElementById(`sf-filter-sec-${id}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const toggleBrand = (brand: string) => {
    const exists = filters.selectedBrands.includes(brand);
    onChange({
      ...filters,
      selectedBrands: exists
        ? filters.selectedBrands.filter((b) => b !== brand)
        : [...filters.selectedBrands, brand],
    });
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[560px] flex flex-col items-center"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Floating circular close button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close filters"
          className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-white shadow-xl hover:bg-slate-800 active:scale-95 transition cursor-pointer"
        >
          <X size={18} />
        </button>

        {/* Main Responsive Two-Column Filter Sheet */}
        <div
          style={{ backgroundColor: sheetBg, borderColor, color: textPrimary }}
          className="flex h-[82vh] max-h-[680px] w-full flex-col overflow-hidden rounded-t-[26px] sm:rounded-[26px] border shadow-2xl"
        >
          {/* Header */}
          <div
            style={{ backgroundColor: headerBg, borderColor }}
            className="flex items-center justify-between border-b px-4 sm:px-5 py-3.5 sm:py-4"
          >
            <div className="flex items-center gap-2">
              <h2 className="text-[17px] font-bold tracking-tight">Filters &amp; Sorting</h2>
              {activeCount > 0 && (
                <span
                  style={{ backgroundColor: primaryColor }}
                  className="inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold text-white"
                >
                  {activeCount}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClearAll}
              style={{ color: activeCount > 0 ? primaryColor : textMuted }}
              className="text-xs font-semibold hover:opacity-80 transition cursor-pointer"
            >
              Clear All
            </button>
          </div>

          {/* Body: Left Rail + Right Scrollable Sections */}
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Left Vertical Rail */}
            <aside
              style={{ backgroundColor: railBg, borderColor }}
              className="w-[84px] sm:w-[108px] shrink-0 overflow-y-auto border-r py-1.5 scrollbar-none"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => scrollToSection(tab.id)}
                    style={{
                      backgroundColor: isActive
                        ? darkMode
                          ? "rgba(255,255,255,0.06)"
                          : "#f1f5f9"
                        : "transparent",
                      color: isActive ? textPrimary : textMuted,
                    }}
                    className="relative flex w-full flex-col items-center gap-1.5 px-1.5 py-3.5 text-center transition cursor-pointer hover:opacity-90"
                  >
                    {isActive && (
                      <span
                        className="absolute right-0 top-2 bottom-2 w-[3px] rounded-l-full"
                        style={{ backgroundColor: primaryColor }}
                      />
                    )}
                    <div className="relative">
                      <Icon
                        size={18}
                        style={isActive ? { color: primaryColor } : undefined}
                      />
                      {tab.activeDot && (
                        <span
                          className="absolute -right-1.5 -top-1 h-2 w-2 rounded-full"
                          style={{ backgroundColor: primaryColor }}
                        />
                      )}
                    </div>
                    <span className="text-[10.5px] sm:text-[11px] font-semibold leading-tight">
                      {tab.label}
                    </span>
                  </button>
                );
              })}
            </aside>

            {/* Right Panels */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
              {/* 1. Sort By */}
              <section
                id="sf-filter-sec-sort"
                style={{ backgroundColor: cardBg, borderColor }}
                className="rounded-2xl border p-3.5 sm:p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-bold">Sort by</h3>
                  <span className="text-[11.5px] font-semibold" style={{ color: primaryColor }}>
                    {sortOptions.find((o) => o.value === filters.sortBy)?.label || "Relevance"}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {sortOptions.map((opt) => {
                    const selected = filters.sortBy === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onChange({ ...filters, sortBy: opt.value })}
                        style={optionStyle(selected)}
                        className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold">{opt.label}</div>
                          <div style={{ color: textMuted }} className="text-[10.5px] truncate">
                            {opt.sub}
                          </div>
                        </div>
                        <span
                          style={
                            selected
                              ? { backgroundColor: primaryColor, borderColor: primaryColor }
                              : { borderColor }
                          }
                          className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border text-white"
                        >
                          {selected && <Check size={11} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 2. Category (Store Catalog Categories) */}
              {hasCategories && (
                <section
                  id="sf-filter-sec-category"
                  style={{ backgroundColor: cardBg, borderColor }}
                  className="rounded-2xl border p-3.5 sm:p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[13px] font-bold">Category</h3>
                    <span className="text-[11.5px] font-semibold" style={{ color: primaryColor }}>
                      {activeCategory}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {availableCategories.map((cat) => {
                      const selected = activeCategory === cat.name;
                      return (
                        <button
                          key={cat.name}
                          type="button"
                          onClick={() => onSelectCategory(cat.name)}
                          style={optionStyle(selected)}
                          className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer"
                        >
                          <span>{cat.name}</span>
                          <span
                            style={{ color: selected ? primaryColor : textMuted }}
                            className="text-[10.5px] font-bold"
                          >
                            {cat.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* 3. Availability & Stock */}
              <section
                id="sf-filter-sec-availability"
                style={{ backgroundColor: cardBg, borderColor }}
                className="rounded-2xl border p-3.5 sm:p-4 space-y-3"
              >
                <h3 className="text-[13px] font-bold">Availability &amp; Highlights</h3>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onChange({ ...filters, inStockOnly: !filters.inStockOnly })}
                    style={optionStyle(filters.inStockOnly)}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-xl border px-2.5 py-3 text-center transition cursor-pointer"
                  >
                    <PackageCheck size={17} style={{ color: filters.inStockOnly ? primaryColor : "#10b981" }} />
                    <span className="text-xs font-semibold">In Stock Only</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onChange({ ...filters, popularOnly: !filters.popularOnly })}
                    style={optionStyle(filters.popularOnly)}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-xl border px-2.5 py-3 text-center transition cursor-pointer"
                  >
                    <Flame size={17} style={{ color: filters.popularOnly ? primaryColor : "#f59e0b" }} />
                    <span className="text-xs font-semibold">Popular Picks</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onChange({ ...filters, variantsOnly: !filters.variantsOnly })}
                    style={optionStyle(filters.variantsOnly)}
                    className="col-span-2 flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-center transition cursor-pointer"
                  >
                    <Layers size={14} style={filters.variantsOnly ? { color: primaryColor } : undefined} />
                    <span className="text-xs font-semibold">Multi-Pack &amp; Variant Options</span>
                  </button>
                </div>
              </section>

              {/* 4. Offers & Discounts */}
              <section
                id="sf-filter-sec-offers"
                style={{ backgroundColor: cardBg, borderColor }}
                className="rounded-2xl border p-3.5 sm:p-4 space-y-3"
              >
                <h3 className="text-[13px] font-bold">Offers &amp; Savings</h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onChange({ ...filters, onOfferOnly: !filters.onOfferOnly })}
                    style={optionStyle(filters.onOfferOnly)}
                    className="rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer"
                  >
                    On Sale
                  </button>
                  {([10, 25, 50] as const).map((pct) => {
                    const selected = filters.minDiscountPct === pct;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() =>
                          onChange({
                            ...filters,
                            minDiscountPct: selected ? 0 : pct,
                            onOfferOnly: !selected ? true : filters.onOfferOnly,
                          })
                        }
                        style={optionStyle(selected)}
                        className="rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer"
                      >
                        {pct}%+ Off
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 5. Price Range */}
              <section
                id="sf-filter-sec-price"
                style={{ backgroundColor: cardBg, borderColor }}
                className="rounded-2xl border p-3.5 sm:p-4 space-y-3"
              >
                <h3 className="text-[13px] font-bold">Price Range</h3>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "under_100", label: `Under ${currencySymbol}100` },
                      { id: "100_300", label: `${currencySymbol}100 – ${currencySymbol}300` },
                      { id: "300_500", label: `${currencySymbol}300 – ${currencySymbol}500` },
                      { id: "over_500", label: `${currencySymbol}500+` },
                    ] as const
                  ).map((bucket) => {
                    const selected = filters.priceBucket === bucket.id;
                    return (
                      <button
                        key={bucket.id}
                        type="button"
                        onClick={() =>
                          onChange({
                            ...filters,
                            priceBucket: selected ? "any" : bucket.id,
                          })
                        }
                        style={optionStyle(selected)}
                        className="rounded-xl border px-2.5 py-2.5 text-xs font-semibold transition cursor-pointer"
                      >
                        {bucket.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 6. Brands */}
              {availableBrands.length > 0 && (
                <section
                  id="sf-filter-sec-brands"
                  style={{ backgroundColor: cardBg, borderColor }}
                  className="rounded-2xl border p-3.5 sm:p-4 space-y-3"
                >
                  <h3 className="text-[13px] font-bold">Brands</h3>
                  <div className="flex flex-wrap gap-2">
                    {availableBrands.map((brand) => {
                      const selected = filters.selectedBrands.includes(brand);
                      return (
                        <button
                          key={brand}
                          type="button"
                          onClick={() => toggleBrand(brand)}
                          style={optionStyle(selected)}
                          className="rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer"
                        >
                          {brand}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* 7. Collections */}
              {availableCollections.length > 0 && (
                <section
                  id="sf-filter-sec-collections"
                  style={{ backgroundColor: cardBg, borderColor }}
                  className="rounded-2xl border p-3.5 sm:p-4 space-y-3"
                >
                  <h3 className="text-[13px] font-bold">Collections</h3>
                  <div className="flex flex-wrap gap-2">
                    {availableCollections.map((col) => {
                      const selected = filters.selectedCollection === col.name;
                      return (
                        <button
                          key={col.id}
                          type="button"
                          onClick={() =>
                            onChange({
                              ...filters,
                              selectedCollection: selected ? null : col.name,
                            })
                          }
                          style={optionStyle(selected)}
                          className="rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer"
                        >
                          {col.name}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          </div>

          {/* Sticky Footer */}
          <div
            style={{ backgroundColor: headerBg, borderColor }}
            className="flex items-center gap-3 border-t px-4 py-3.5"
          >
            <button
              type="button"
              onClick={onClose}
              style={{ color: textMuted }}
              className="h-11 w-1/3 rounded-xl text-sm font-semibold hover:opacity-80 transition cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{ backgroundColor: primaryColor }}
              className="h-11 flex-1 rounded-xl text-sm font-bold text-white shadow-md hover:opacity-95 active:scale-[0.99] transition cursor-pointer"
            >
              Show results ({matchedCount})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
