"use client";

import { formatInr } from "@selfx/types";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Flame, Plus, ShoppingCart } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GroupedCatalogItem, Item, PosSettings } from "./pos-types";
import { getEffectiveAvailable, isItemOutOfStock } from "./pos-helpers";

const VIRTUALIZE_THRESHOLD = 48;
const ROW_GAP_PX = 10;

export function getPosGridColsClass(gridColumns: 3 | 4 | 5): string {
  return gridColumns === 3
    ? "grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
    : gridColumns === 5
      ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6"
      : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";
}

function resolveResponsiveColumnCount(
  gridColumns: 3 | 4 | 5,
  containerWidth: number,
  viewportWidth: number,
): number {
  // Match Tailwind viewport breakpoints (`sm: 640`, `lg: 1024`, `xl: 1280`) while
  // falling back to measured container widths when viewport is narrower/split.
  const effectiveWidth = viewportWidth > 0 ? viewportWidth : containerWidth;
  if (effectiveWidth >= 1280 || containerWidth >= 820) {
    return gridColumns === 3 ? 4 : gridColumns === 5 ? 6 : 5;
  }
  if (effectiveWidth >= 1024 || containerWidth >= 580) {
    return gridColumns === 3 ? 3 : gridColumns === 5 ? 5 : 4;
  }
  if (effectiveWidth >= 640 || containerWidth >= 560) {
    return gridColumns === 3 ? 2 : 3;
  }
  return 2;
}

export type PosVirtualCatalogGridProps = {
  items: GroupedCatalogItem[];
  lines: Record<string, number>;
  settings: PosSettings;
  isDark: boolean;
  showPopularInPos: boolean;
  count: number;
  totalDuePaise: number;
  resolveProductImage: (item: Item) => string | null;
  onItemClick: (item: GroupedCatalogItem) => void;
  onOpenMobileCart: () => void;
};

export function PosVirtualCatalogGrid({
  items,
  lines,
  settings,
  isDark,
  showPopularInPos,
  count,
  totalDuePaise,
  resolveProductImage,
  onItemClick,
  onOpenMobileCart,
}: PosVirtualCatalogGridProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [columnCount, setColumnCount] = useState<number>(() =>
    resolveResponsiveColumnCount(
      settings.gridColumns,
      0,
      typeof window !== "undefined" ? window.innerWidth : 1280,
    ),
  );

  const shouldVirtualize = items.length > VIRTUALIZE_THRESHOLD;
  const gridColsClass = getPosGridColsClass(settings.gridColumns);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateColumns = (measuredWidth: number) => {
      const vw = typeof window !== "undefined" ? window.innerWidth : measuredWidth;
      const next = resolveResponsiveColumnCount(settings.gridColumns, measuredWidth, vw);
      setColumnCount((prev) => (prev === next ? prev : next));
    };

    updateColumns(el.clientWidth);

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth;
      updateColumns(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [settings.gridColumns]);

  const rows = useMemo(() => {
    if (!shouldVirtualize) return [];
    const safeCols = Math.max(1, columnCount);
    const grouped: GroupedCatalogItem[][] = [];
    for (let i = 0; i < items.length; i += safeCols) {
      grouped.push(items.slice(i, i + safeCols));
    }
    return grouped;
  }, [items, columnCount, shouldVirtualize]);

  const rowVirtualizer = useVirtualizer({
    count: shouldVirtualize ? rows.length : 0,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 182,
    overscan: 4,
    gap: ROW_GAP_PX,
  });

  const renderCard = (item: GroupedCatalogItem) => {
    const isGrouped = Boolean(item.variantCount && item.variantCount > 1);
    const siblings = item.allVariants ?? [];
    const effectiveAvailable = isGrouped && siblings.length > 0
      ? siblings.reduce((sum, v) => {
          if (isItemOutOfStock(v)) return sum;
          return sum + Math.max(0, getEffectiveAvailable(v));
        }, 0)
      : getEffectiveAvailable(item);
    const isOutOfStock =
      isGrouped && siblings.length > 0
        ? siblings.every(isItemOutOfStock)
        : isItemOutOfStock(item);
    const tracksStock = isGrouped && siblings.length > 0
      ? siblings.some((v) => v.trackStock !== false)
      : item.trackStock !== false;
    const stockLabel = isOutOfStock
      ? "Out of Stock"
      : !tracksStock
        ? "In Stock"
        : `${Number.isInteger(effectiveAvailable) ? effectiveAvailable : Number(effectiveAvailable.toFixed(2))} in stock`;
    const inCartQty = isGrouped
      ? siblings.reduce((sum, v) => sum + (lines[v.id] ?? 0), 0)
      : (lines[item.id] ?? 0);
    const imgUrl = resolveProductImage(item);
    const displayPrice =
      isGrouped && item.minPaise !== undefined && item.maxPaise !== undefined
        ? item.minPaise === item.maxPaise
          ? formatInr(item.paise)
          : `${formatInr(item.minPaise)} – ${formatInr(item.maxPaise)}`
        : formatInr(item.paise);

    return (
      <article
        key={item.id}
        role="button"
        tabIndex={isOutOfStock ? -1 : 0}
        aria-disabled={isOutOfStock}
        onClick={() => {
          if (!isOutOfStock && settings.tapCardToAdd) onItemClick(item);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (!isOutOfStock) onItemClick(item);
          }
        }}
        className={`group relative flex flex-col justify-between rounded-[12px] border p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 ${
          isOutOfStock
            ? "opacity-65 cursor-not-allowed"
            : "hover:-translate-y-0.5 hover:border-[#6366f1] hover:shadow-md active:scale-[0.99] cursor-pointer"
        } ${
          isDark
            ? "bg-[#1e293b] border-slate-700/80 text-slate-100"
            : "bg-white border-[#e9ecf2] text-slate-800"
        } ${
          !isOutOfStock && inCartQty > 0
            ? "border-[#6366f1] ring-2 ring-[#6366f1]/20"
            : ""
        }`}
      >
        {isOutOfStock ? (
          <span className="absolute top-1.5 left-1.5 z-10 rounded-full bg-rose-600 px-2 py-0.5 text-[9.5px] font-bold text-white shadow-sm">
            Out of Stock
          </span>
        ) : showPopularInPos && item.isPopular ? (
          <span className="absolute top-1.5 left-1.5 z-10 inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50/95 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700 shadow-2xs">
            <Flame size={9} /> Popular
          </span>
        ) : null}
        {inCartQty > 0 ? (
          <span className="num absolute top-1.5 right-1.5 z-10 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#6366f1] px-1 text-[10px] font-semibold text-white shadow-sm">
            {inCartQty}
          </span>
        ) : null}

        <div>
          <div
            className={`flex h-20 w-full items-center justify-center overflow-hidden rounded-[8px] ${
              isOutOfStock ? "blur-[0.5px] grayscale-[25%]" : ""
            } ${
              isDark ? "bg-slate-800" : "bg-[#f8fafc]"
            }`}
          >
            {settings.showImages && imgUrl ? (
              <img
                src={imgUrl}
                alt={item.name}
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
            ) : (
              <div
                className={`flex h-full w-full flex-col items-center justify-center ${
                  isDark
                    ? "bg-slate-800 text-indigo-400"
                    : "bg-gradient-to-br from-[#eef2ff] to-[#f5f3ff] text-[#6366f1]"
                }`}
              >
                <span className="text-lg font-semibold">
                  {item.name.slice(0, 2).toUpperCase()}
                </span>
                <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-wider opacity-80">
                  {item.category ?? "Retail"}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 flex-wrap">
            <h2
              className={`mt-2 truncate text-[12.5px] font-semibold leading-snug ${
                isDark ? "text-slate-100" : "text-slate-800"
              }`}
            >
              {item.name}
            </h2>
            {isGrouped ? (
              <span className="mt-1.5 inline-block rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.2 text-[9px] font-bold text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
                {item.variantCount} Options
              </span>
            ) : item.variant_label ? (
              <span className="mt-1.5 inline-block rounded border border-purple-200 bg-purple-50 px-1.5 py-0.2 text-[9px] font-semibold text-purple-700">
                {item.variant_label}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
            {settings.showSku ? `SKU ${item.sku}` : ""}
            {settings.showStock ? (
              <>
                {settings.showSku ? " · " : ""}
                <span className={isOutOfStock ? "font-sans font-semibold text-rose-500" : ""}>
                  {stockLabel}
                </span>
              </>
            ) : null}
          </p>
        </div>

        <div className="mt-2 flex items-center justify-between pt-0.5">
          <span className="num text-[13px] font-bold text-[#6366f1]">
            {displayPrice}
          </span>
          <button
            type="button"
            disabled={isOutOfStock}
            onClick={(event) => {
              event.stopPropagation();
              if (!isOutOfStock) onItemClick(item);
            }}
            aria-label={
              isOutOfStock ? `${item.name} out of stock` : `Add ${item.name}`
            }
            className={`grid size-7 place-items-center rounded-[7px] transition-colors ${
              isOutOfStock
                ? "cursor-not-allowed bg-slate-200 text-slate-400 dark:bg-slate-800 dark:text-slate-500"
                : `cursor-pointer group-hover:bg-[#6366f1] group-hover:text-white ${
                    isDark
                      ? "bg-[#312e81] text-indigo-200"
                      : "bg-[#ede9fe] text-[#6366f1]"
                  }`
            }`}
            title={
              isOutOfStock
                ? "Out of Stock"
                : isGrouped
                  ? "Select Pack Size / Variant"
                  : `Add ${item.name}`
            }
          >
            <Plus size={13} strokeWidth={2.5} />
          </button>
        </div>
      </article>
    );
  };

  return (
    <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto p-3.5">
      {shouldVirtualize ? (
        <div
          style={{
            height: `${rowVirtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const rowItems = rows[virtualRow.index] ?? [];
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                ref={rowVirtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${virtualRow.start}px)`,
                  display: "grid",
                  gridTemplateColumns: `repeat(${Math.max(1, columnCount)}, minmax(0, 1fr))`,
                  gap: `${ROW_GAP_PX}px`,
                }}
              >
                {rowItems.map(renderCard)}
              </div>
            );
          })}
        </div>
      ) : (
        <div className={`grid gap-2.5 ${gridColsClass}`}>
          {items.map(renderCard)}
        </div>
      )}

      {/* Mobile / Portrait Tablet Floating View Cart Pill (< 1024px) */}
      {count > 0 ? (
        <div className="pointer-events-none sticky bottom-3 z-20 mt-4 flex justify-center lg:hidden">
          <button
            type="button"
            onClick={onOpenMobileCart}
            className="pointer-events-auto inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] px-5 py-2.5 text-[13px] font-semibold text-white shadow-lg ring-2 ring-white/80 transition hover:opacity-95 active:scale-[0.98] cursor-pointer dark:ring-slate-900/80"
          >
            <ShoppingCart size={15} />
            <span>View Cart &middot; {formatInr(totalDuePaise)}</span>
            <span className="num rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold">
              {Number.isInteger(count) ? count : count.toFixed(2)}
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
