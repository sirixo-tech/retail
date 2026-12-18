"use client";

import { formatInr } from "@selfx/types";
import {
  Ban,
  Boxes,
  Briefcase,
  Eye,
  Globe,
  Layers,
  Package,
  RotateCcw,
  Scale,
  Star,
  Store,
} from "lucide-react";
import type { RetailProductType } from "./products-types";

export interface ProductLivePreviewProps {
  name: string;
  sku: string;
  productType: RetailProductType;
  categoryName?: string;
  brandName?: string;
  unitLabel?: string;
  image?: string;
  sellingPrice: number;
  mrp: number;
  cost: number;
  hasCostInput: boolean;
  isReturnable: boolean;
  returnWindowDays?: number | null;
  storeReturnWindowDays: number;
  onlineVisible: boolean;
  kioskVisible: boolean;
  isPopular: boolean;
  statusActive: boolean;
  comboCount?: number;
  variantCount?: number;
  pluCode?: string;
}

export function ProductLivePreview({
  name,
  sku,
  productType,
  categoryName,
  brandName,
  unitLabel,
  image,
  sellingPrice,
  mrp,
  cost,
  hasCostInput,
  isReturnable,
  returnWindowDays,
  storeReturnWindowDays,
  onlineVisible,
  kioskVisible,
  isPopular,
  statusActive,
  comboCount = 0,
  variantCount = 0,
  pluCode,
}: ProductLivePreviewProps) {
  const validPrice = Number.isFinite(sellingPrice) && sellingPrice > 0 ? sellingPrice : 0;
  const validMrp = Number.isFinite(mrp) && mrp > 0 ? mrp : 0;
  const validCost = Number.isFinite(cost) && cost >= 0 ? cost : 0;

  const hasDiscount = validPrice > 0 && validMrp > validPrice;
  const discountPct = hasDiscount
    ? Math.round(((validMrp - validPrice) / validMrp) * 100)
    : 0;
  const profit = validPrice > 0 && hasCostInput ? validPrice - validCost : null;
  const marginPct =
    validPrice > 0 && hasCostInput ? ((validPrice - validCost) / validPrice) * 100 : null;

  const effectiveReturnDays =
    returnWindowDays != null && returnWindowDays > 0
      ? Math.round(returnWindowDays)
      : storeReturnWindowDays;

  const TypeIcon =
    productType === "Variable"
      ? Layers
      : productType === "Weighted"
        ? Scale
        : productType === "Combo"
          ? Boxes
          : productType === "Service"
            ? Briefcase
            : Package;

  const typeBadge =
    productType === "Combo"
      ? comboCount > 0
        ? `Bundle · ${comboCount} ${comboCount === 1 ? "item" : "items"}`
        : "Combo / Bundle"
      : productType === "Weighted"
        ? pluCode
          ? `Weighted · PLU ${pluCode}`
          : "Weighted / Loose"
        : productType === "Variable"
          ? variantCount > 0
            ? `${variantCount} ${variantCount === 1 ? "Variant" : "Variants"}`
            : "Variable"
          : productType === "Service"
            ? "Service"
            : null;

  const subtitleParts = [
    brandName?.trim(),
    categoryName?.trim(),
    unitLabel?.trim(),
  ].filter(Boolean);

  return (
    <section
      aria-label="Live Shopper Card Preview"
      className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs"
    >
      {/* Top Studio Preview Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-line bg-bg/70 px-3.5 py-2">
        <div className="flex items-center gap-1.5">
          <Eye size={13} className="text-accent" />
          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
            Shopper Preview
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[10px] font-semibold">
          {!statusActive ? (
            <span className="rounded-full border border-line bg-surface-muted px-2 py-0.5 text-ink-3">
              Inactive
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                <Store size={9} />
                POS
              </span>
              {onlineVisible ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-1.5 py-0.5 text-accent">
                  <Globe size={9} />
                  Online
                </span>
              ) : null}
              {kioskVisible ? (
                <span className="rounded-full border border-line bg-surface px-1.5 py-0.5 text-ink-2">
                  Kiosk
                </span>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* Compact Visual Stage */}
      <div className="relative h-36 w-full overflow-hidden border-b border-line bg-gradient-to-br from-accent-soft/65 via-bg to-surface-muted">
        {image ? (
          <img
            src={image}
            alt={name.trim() || "Product preview"}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-ink-3">
            <span className="grid size-11 place-items-center rounded-2xl border border-line bg-surface/90 text-accent shadow-2xs">
              <TypeIcon size={20} />
            </span>
            <span className="text-[11px] font-medium">Cover photo appears here</span>
          </div>
        )}

        {/* Top-left Promo & Popular Badges */}
        <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
          {hasDiscount && discountPct > 0 ? (
            <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white shadow-xs tabular-nums">
              {discountPct}% OFF
            </span>
          ) : null}
          {isPopular ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-white shadow-xs">
              <Star size={9} className="fill-current" />
              Popular
            </span>
          ) : null}
        </div>

        {/* Bottom-left Non-Standard Type Pill */}
        {typeBadge ? (
          <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-lg border border-white/20 bg-slate-950/75 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-xs">
            <TypeIcon size={10} />
            {typeBadge}
          </span>
        ) : null}
      </div>

      {/* Product Card Content */}
      <div className="space-y-2.5 p-3.5">
        <div className="space-y-0.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-ink-3">
            <span className="truncate">
              {subtitleParts.length > 0 ? subtitleParts.join(" · ") : "Category · Brand · Unit"}
            </span>
            {sku.trim() ? (
              <span className="shrink-0 font-mono text-[10px] text-ink-3">
                {sku.trim().slice(0, 14)}
              </span>
            ) : null}
          </div>

          <p
            className={`line-clamp-2 text-[14px] font-semibold leading-snug ${
              name.trim() ? "text-ink" : "text-ink-3"
            }`}
          >
            {name.trim() || "Untitled product"}
          </p>
        </div>

        {/* Live Price Row */}
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[18px] font-semibold tracking-tight text-ink tabular-nums">
            {validPrice > 0 ? formatInr(Math.round(validPrice * 100)) : "₹0.00"}
            {productType === "Weighted" ? (
              <span className="ml-0.5 text-[11.5px] font-normal text-ink-3">/kg</span>
            ) : null}
          </span>

          {hasDiscount ? (
            <>
              <span className="text-xs text-ink-3 line-through tabular-nums">
                {formatInr(Math.round(validMrp * 100))}
              </span>
              <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 tabular-nums dark:bg-emerald-950/60 dark:text-emerald-300">
                Save ₹{(validMrp - validPrice).toFixed(0)}
              </span>
            </>
          ) : null}
        </div>

        {/* Bottom Margin & Policy Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-[11px]">
          {marginPct !== null && profit !== null ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold tabular-nums ${
                profit >= 0
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                  : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
              }`}
            >
              Margin {marginPct.toFixed(1)}% · {profit >= 0 ? `+₹${profit.toFixed(0)}` : `-₹${Math.abs(profit).toFixed(0)}`}
            </span>
          ) : (
            <span className="text-ink-3">Add cost &amp; price for margin</span>
          )}

          {!isReturnable ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
              <Ban size={10} />
              Non-Returnable
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-ink-2">
              <RotateCcw size={10} className="text-ink-3" />
              {effectiveReturnDays}d return
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
