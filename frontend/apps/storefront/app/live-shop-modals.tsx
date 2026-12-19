"use client";

import { GoogleOneTapPrompt, GoogleSignInButton } from "@selfx/ui";
import {
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  Heart,
  KeyRound,
  Minus,
  Package,
  Phone,
  Plus,
  Receipt,
  RotateCcw,
  Share2,
  ShieldCheck,
  Shirt,
  Utensils,
  X,
  Zap,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { StorefrontReturnPolicy } from "./lib/storefront-client";
import {
  fashionColorsForProduct,
  fashionSizesForProduct,
  isFashionProduct,
  parseItemDetails,
  productImageFor,
} from "./live-shop-helpers";
import type {
  OnlineStoreSettingsPayload,
  StorefrontProduct,
  StorefrontVariantModalGroup,
} from "./live-shop-types";

export type LiveShopQuickViewModalProps = {
  item: StorefrontProduct | null;
  quickViewAddons: string[];
  setQuickViewAddons: Dispatch<SetStateAction<string[]>>;
  qty: Record<string, number>;
  returnPolicy: StorefrontReturnPolicy;
  tryonEnabled: boolean;
  brandPrimaryColor: string;
  displayStoreName: string;
  enableSocialShare: boolean;
  formatStorePrice: (paise: number) => string;
  onClose: () => void;
  onOpenTryOn: (item: StorefrontProduct) => void;
  onOpenFashionPicker: (item: StorefrontProduct) => void;
  onUpdateItemQty: (id: string, nextQty: number) => void;
};

export function LiveShopQuickViewModal({
  item,
  quickViewAddons,
  setQuickViewAddons,
  qty,
  returnPolicy,
  tryonEnabled,
  brandPrimaryColor,
  displayStoreName,
  enableSocialShare,
  formatStorePrice,
  onClose,
  onOpenTryOn,
  onOpenFashionPicker,
  onUpdateItemQty,
}: LiveShopQuickViewModalProps) {
  if (!item) return null;

  const qvReturnable = item.is_returnable !== false;
  const qvReturnWindowDays = Math.max(
    1,
    Math.min(
      90,
      Math.round(Number(item.return_window_days ?? returnPolicy.returnWindowDays ?? 7)),
    ),
  );
  const qvNonReturnableNote = String(returnPolicy.nonReturnableNote ?? "").trim();
  const modifiers = Array.isArray(
    (item.details as { modifiers?: { name?: string; price_paise?: number; store_item_id?: string | null }[] } | null)
      ?.modifiers,
  )
    ? (
        item.details as {
          modifiers: { name?: string; price_paise?: number; store_item_id?: string | null }[];
        }
      ).modifiers
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="relative w-full max-w-md rounded-[24px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 shadow-2xl space-y-4">
        <button
          type="button"
          onClick={() => {
            setQuickViewAddons([]);
            onClose();
          }}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X size={18} />
        </button>

        <div className="flex items-start gap-4">
          <div className="h-24 w-24 sm:h-28 sm:w-28 shrink-0 rounded-2xl overflow-hidden bg-slate-100 border border-slate-200">
            {productImageFor(item) ? (
              <img
                src={productImageFor(item)!}
                alt={item.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-slate-400">
                <Utensils size={28} />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 pr-6">
            {item.category && (
              <span className="inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                {item.category}
              </span>
            )}
            <h3 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
              {item.name}
            </h3>
            {item.brand && (
              <p className="text-xs font-medium text-slate-500 mt-0.5">Brand: {item.brand}</p>
            )}
            {item.sku && (
              <p className="text-[11px] font-mono text-slate-400 mt-0.5">SKU: {item.sku}</p>
            )}
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-lg font-extrabold" style={{ color: brandPrimaryColor }}>
                {formatStorePrice(item.selling_price_paise ?? 0)}
              </span>
              {item.mrp_paise && item.mrp_paise > (item.selling_price_paise ?? 0) && (
                <span className="text-xs text-slate-400 line-through">
                  {formatStorePrice(item.mrp_paise)}
                </span>
              )}
            </div>
          </div>
        </div>

        {!qvReturnable ? (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <Ban size={14} className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="font-bold">Non-Returnable · Final Sale</div>
              <div className="mt-0.5 text-[11px] opacity-90">
                {qvNonReturnableNote || "Not eligible for return or refund once delivered."}
              </div>
            </div>
          </div>
        ) : returnPolicy.enabled ? (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <RotateCcw size={12} className="shrink-0" />
            <span>{qvReturnWindowDays}-Day Return</span>
          </div>
        ) : null}

        {tryonEnabled && isFashionProduct(item) && (
          <button
            type="button"
            onClick={() => {
              onOpenTryOn(item);
              onClose();
            }}
            className="w-full py-2.5 rounded-full bg-stone-900 hover:bg-stone-800 text-white font-bold text-xs shadow-sm active:scale-95 transition flex items-center justify-center gap-2 cursor-pointer"
          >
            <Shirt size={14} className="text-orange-400" />
            <span>Try On in AI Fitting Room</span>
          </button>
        )}

        {modifiers.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">Add-ons</p>
            {modifiers.map((modifier) => {
              const id = modifier.store_item_id || "";
              const checked = id !== "" && quickViewAddons.includes(id);
              return (
                <label
                  key={`${modifier.name}-${id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-slate-800">{modifier.name}</span>
                  <span className="flex items-center gap-2 text-slate-500">
                    {modifier.price_paise ? formatStorePrice(modifier.price_paise) : "Included"}
                    {id ? (
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setQuickViewAddons((current) =>
                            checked ? current.filter((x) => x !== id) : [...current, id],
                          )
                        }
                      />
                    ) : null}
                  </span>
                </label>
              );
            })}
          </div>
        ) : null}

        <div className="flex items-center justify-between border-t border-slate-100 pt-4 gap-3">
          {enableSocialShare && (
            <a
              href={`https://wa.me/?text=${encodeURIComponent(
                `Check out ${item.name} (${formatStorePrice(
                  item.selling_price_paise ?? 0,
                )}) at ${displayStoreName}!`,
              )}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Share2 size={13} />
              <span>Share</span>
            </a>
          )}
          {item.is_available === false || item.in_stock === false ? (
            <button
              type="button"
              disabled
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-200 py-2.5 px-4 text-xs font-bold text-slate-500 cursor-not-allowed"
            >
              Out of Stock
            </button>
          ) : isFashionProduct(item) ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFashionPicker(item);
              }}
              style={{ backgroundColor: brandPrimaryColor }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-4 text-xs font-bold text-white shadow-sm hover:opacity-95 cursor-pointer"
            >
              <span>Select Size &amp; Add</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onUpdateItemQty(item.id, (qty[item.id] || 0) + 1);
                for (const addonId of quickViewAddons) {
                  onUpdateItemQty(addonId, (qty[addonId] || 0) + 1);
                }
                setQuickViewAddons([]);
                onClose();
              }}
              style={{ backgroundColor: brandPrimaryColor }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-4 text-xs font-bold text-white shadow-sm hover:opacity-95"
            >
              <Plus size={14} />
              <span>Add to Cart</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export type LiveShopVariantPickerModalProps = {
  group: StorefrontVariantModalGroup | null;
  selectedVariantId: string;
  setSelectedVariantId: (id: string) => void;
  variantQty: number;
  setVariantQty: Dispatch<SetStateAction<number>>;
  qty: Record<string, number>;
  darkMode?: boolean;
  brandPrimaryColor: string;
  formatStorePrice: (paise: number) => string;
  onUpdateItemQty: (id: string, nextQty: number) => void;
  onClose: () => void;
};

export function LiveShopVariantPickerModal({
  group,
  selectedVariantId,
  setSelectedVariantId,
  qty,
  darkMode = false,
  brandPrimaryColor,
  formatStorePrice,
  onUpdateItemQty,
  onClose,
}: LiveShopVariantPickerModalProps) {
  if (!group) return null;

  const primary = brandPrimaryColor?.trim() || "#C84B1F";
  const softPrimaryBg = darkMode
    ? `color-mix(in srgb, ${primary} 18%, #151923)`
    : `color-mix(in srgb, ${primary} 9%, #ffffff)`;

  const totalGroupUnits = group.variants.reduce((sum, v) => sum + (qty[v.id] || 0), 0);
  const totalGroupPaise = group.variants.reduce(
    (sum, v) => sum + (qty[v.id] || 0) * (v.selling_price_paise ?? 0),
    0,
  );
  const headerVariant =
    group.variants.find((v) => v.id === selectedVariantId) || group.variants[0];
  const headerImg = productImageFor(headerVariant) || group.image;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`relative w-full max-w-md rounded-t-[24px] sm:rounded-[24px] border shadow-2xl overflow-hidden ${
          darkMode
            ? "border-[#2A303C] bg-[#151923] text-slate-100"
            : "border-slate-200/90 bg-white text-slate-900"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between gap-3 px-5 py-4 border-b ${
            darkMode ? "border-[#262C3A] bg-[#1B202C]/70" : "border-slate-100 bg-slate-50/70"
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`size-14 shrink-0 overflow-hidden rounded-xl flex items-center justify-center p-1.5 ${
                darkMode ? "bg-[#232836]" : "bg-[#EAE6DF]"
              }`}
            >
              {headerImg ? (
                <img
                  src={headerImg}
                  alt={group.parentName}
                  className={`size-full object-contain ${darkMode ? "rounded-md" : "mix-blend-multiply"}`}
                />
              ) : (
                <Package size={22} className="text-slate-400" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className={`font-bold text-[15px] leading-snug line-clamp-1 ${darkMode ? "text-white" : "text-slate-900"}`}>
                {group.parentName}
              </h3>
              <p className={`text-xs mt-0.5 truncate ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
                Select pack size · {group.variants.length} options
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close variant selector"
            className={`grid size-8 shrink-0 place-items-center rounded-full transition cursor-pointer ${
              darkMode
                ? "bg-[#232836] text-slate-300 hover:bg-[#2E3547] hover:text-white"
                : "bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
            }`}
          >
            <X size={16} />
          </button>
        </div>

        {/* Variant Option Rows with Live Per-Variant Add / Stepper */}
        <div className="p-4 space-y-2.5 max-h-[62vh] overflow-y-auto">
          {group.variants.map((v) => {
            const vImg = productImageFor(v) || group.image;
            const inCart = qty[v.id] || 0;
            const vPrice = v.selling_price_paise ?? 0;
            const vMrp = v.mrp_paise ?? 0;
            const hasDisc = vMrp > vPrice && vPrice > 0;
            const discPct = hasDisc ? Math.round(((vMrp - vPrice) / vMrp) * 100) : 0;
            const vOut =
              v.in_stock === false ||
              v.is_available === false ||
              (v.track_stock !== false && typeof v.on_hand === "number" && v.on_hand <= 0);
            const maxCap =
              v.track_stock !== false && typeof v.on_hand === "number" && v.on_hand > 0
                ? v.on_hand
                : null;
            const atCap = maxCap !== null && inCart >= maxCap;
            const isHighlighted = inCart > 0 || selectedVariantId === v.id;

            return (
              <div
                key={v.id}
                onClick={() => {
                  if (!vOut) setSelectedVariantId(v.id);
                }}
                style={
                  isHighlighted && !vOut
                    ? { borderColor: primary, backgroundColor: softPrimaryBg }
                    : undefined
                }
                className={`flex items-center justify-between gap-3 rounded-2xl border p-3 transition ${
                  vOut
                    ? darkMode
                      ? "border-[#262C3A] bg-[#191E29]/60 opacity-60"
                      : "border-slate-200/80 bg-slate-50/80 opacity-65"
                    : isHighlighted
                      ? "cursor-pointer shadow-2xs"
                      : darkMode
                        ? "border-[#2A303C] bg-[#1B202C] hover:border-slate-600 cursor-pointer"
                        : "border-slate-200 bg-white hover:border-slate-300 cursor-pointer"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`size-11 shrink-0 overflow-hidden rounded-xl flex items-center justify-center p-1 ${
                      darkMode ? "bg-[#232836]" : "bg-[#EAE6DF]"
                    }`}
                  >
                    {vImg ? (
                      <img
                        src={vImg}
                        alt={v.variant_label || v.name}
                        className={`size-full object-contain ${darkMode ? "rounded-sm" : "mix-blend-multiply"} ${
                          vOut ? "grayscale opacity-55" : ""
                        }`}
                      />
                    ) : (
                      <Package size={16} className="text-slate-400" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[13.5px] font-bold leading-tight truncate ${
                          darkMode ? "text-white" : "text-slate-900"
                        }`}
                      >
                        {v.variant_label || v.unit_short || v.name}
                      </span>
                      {hasDisc && discPct >= 1 && !vOut ? (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[9.5px] font-extrabold tabular-nums leading-none ${
                            darkMode
                              ? "border-[#2F9E66] bg-[#102B1E] text-[#7AE2A8]"
                              : "border-[#2F9E66] bg-[#EBF9F1] text-[#146C43]"
                          }`}
                        >
                          {discPct}% OFF
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
                      <span
                        className={`text-[14px] font-extrabold tabular-nums ${
                          vOut
                            ? "text-slate-400"
                            : darkMode
                              ? "text-white"
                              : "text-slate-900"
                        }`}
                      >
                        {formatStorePrice(vPrice)}
                      </span>
                      {hasDisc ? (
                        <span className="text-[11.5px] text-slate-400 line-through tabular-nums">
                          {formatStorePrice(vMrp)}
                        </span>
                      ) : null}
                      {vOut ? (
                        <span className="text-[10.5px] font-semibold text-rose-500">
                          · Out of Stock
                        </span>
                      ) : typeof v.on_hand === "number" && v.on_hand > 0 && v.on_hand <= 5 ? (
                        <span className="text-[10.5px] font-semibold text-amber-600 dark:text-amber-400">
                          · Only {v.on_hand} left
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Right: Live Add / Stepper */}
                <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  {vOut ? (
                    <span
                      className={`inline-flex h-8 items-center rounded-xl border px-2.5 text-[11px] font-semibold ${
                        darkMode
                          ? "border-[#2F3645] bg-[#151923] text-slate-500"
                          : "border-slate-200 bg-slate-100 text-slate-400"
                      }`}
                    >
                      Sold out
                    </span>
                  ) : inCart > 0 ? (
                    <div
                      style={{ backgroundColor: primary }}
                      className="inline-flex h-8.5 items-center gap-1 rounded-xl px-1.5 text-white shadow-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onUpdateItemQty(v.id, Math.max(0, inCart - 1))}
                        aria-label="Decrease variant quantity"
                        className="grid size-6 place-items-center rounded-lg hover:bg-white/20 active:scale-90 cursor-pointer"
                      >
                        <Minus size={13} strokeWidth={2.6} />
                      </button>
                      <span className="min-w-[18px] text-center text-[12.5px] font-extrabold tabular-nums">
                        {inCart}
                      </span>
                      <button
                        type="button"
                        disabled={atCap}
                        onClick={() => {
                          if (!atCap) onUpdateItemQty(v.id, inCart + 1);
                        }}
                        aria-label="Increase variant quantity"
                        className="grid size-6 place-items-center rounded-lg hover:bg-white/20 active:scale-90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <Plus size={13} strokeWidth={2.6} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedVariantId(v.id);
                        onUpdateItemQty(v.id, 1);
                      }}
                      style={{ borderColor: primary, color: primary }}
                      className={`inline-flex h-8.5 items-center gap-1 rounded-xl border-[1.5px] px-3.5 text-[12px] font-extrabold transition active:scale-95 cursor-pointer ${
                        darkMode ? "bg-[#151923] hover:bg-white/5" : "bg-white hover:bg-slate-50"
                      }`}
                    >
                      <Plus size={13} strokeWidth={2.6} />
                      <span>Add</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer Summary */}
        <div
          className={`flex items-center justify-between gap-3 px-5 py-3.5 border-t ${
            darkMode ? "border-[#262C3A] bg-[#1B202C]/80" : "border-slate-100 bg-slate-50/90"
          }`}
        >
          <div className="min-w-0">
            <span className={`text-[11px] font-semibold block ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
              {totalGroupUnits > 0
                ? `${totalGroupUnits} ${totalGroupUnits === 1 ? "item" : "items"} in cart`
                : "Choose an option to add"}
            </span>
            <span className={`text-[16px] font-extrabold tabular-nums ${darkMode ? "text-white" : "text-slate-900"}`}>
              {formatStorePrice(totalGroupUnits > 0 ? totalGroupPaise : (headerVariant?.selling_price_paise ?? 0))}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{ backgroundColor: primary }}
            className="rounded-xl px-5 py-2.5 text-[13px] font-bold text-white shadow-sm hover:opacity-95 active:scale-[0.98] transition cursor-pointer"
          >
            {totalGroupUnits > 0 ? "Done" : "Close"}
          </button>
        </div>
      </div>
    </div>
  );
}

export type LiveShopFashionPickerModalProps = {
  item: StorefrontProduct | null;
  pickerSize: string;
  setPickerSize: (val: string) => void;
  pickerColor: string;
  setPickerColor: (val: string) => void;
  pickerQty: number;
  setPickerQty: Dispatch<SetStateAction<number>>;
  brandPrimaryColor: string;
  tryonEnabled: boolean;
  formatStorePrice: (paise: number) => string;
  onClose: () => void;
  onOpenTryOn: (item: StorefrontProduct) => void;
  onAddToCart: (itemId: string, addQty: number, opts: { size?: string; color?: string }) => void;
};

export function LiveShopFashionPickerModal({
  item,
  pickerSize,
  setPickerSize,
  pickerColor,
  setPickerColor,
  pickerQty,
  setPickerQty,
  brandPrimaryColor,
  tryonEnabled,
  formatStorePrice,
  onClose,
  onOpenTryOn,
  onAddToCart,
}: LiveShopFashionPickerModalProps) {
  if (!item) return null;

  const det = parseItemDetails(item);
  const sizes = fashionSizesForProduct(item);
  const colors = fashionColorsForProduct(item);
  const img = productImageFor(item);
  const isOut = item.is_available === false || item.in_stock === false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-lg overflow-hidden rounded-[26px] border border-stone-200 bg-white p-5 sm:p-6 text-slate-900 shadow-2xl space-y-4">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
        >
          <X size={18} />
        </button>

        <div className="flex items-start gap-4">
          <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-2xl border border-stone-200 bg-[#f7f7f8]">
            {img ? (
              <img src={img} alt={item.name} className="h-full w-full object-contain p-1.5" />
            ) : (
              <span className="text-xl font-bold text-stone-400">
                {item.name.slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 pr-6 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-stone-400">
              <span>{String(det.fashion_category || item.category || "Apparel")}</span>
              {det.gender && <span>· {String(det.gender)}</span>}
            </div>
            <h3 className="text-base font-bold text-slate-900 leading-snug">{item.name}</h3>
            <div className="flex items-baseline gap-2">
              <span className="num text-lg font-bold" style={{ color: brandPrimaryColor }}>
                {formatStorePrice(item.selling_price_paise ?? 0)}
              </span>
              {item.mrp_paise && item.mrp_paise > (item.selling_price_paise ?? 0) && (
                <span className="num text-xs text-slate-400 line-through">
                  {formatStorePrice(item.mrp_paise)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-800">Select Available Size *</span>
            <span className="font-semibold text-orange-600">{pickerSize}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {sizes.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setPickerSize(sz)}
                className={`h-9 min-w-[44px] rounded-full border px-3.5 text-xs font-bold transition cursor-pointer ${
                  pickerSize === sz
                    ? "border-stone-900 bg-stone-900 text-white shadow-2xs"
                    : "border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400"
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
          {det.size_guide_note && (
            <p className="text-[11px] text-slate-500">{String(det.size_guide_note)}</p>
          )}
        </div>

        {colors.length > 0 && (
          <div className="space-y-1.5">
            <span className="block text-xs font-bold text-slate-800">Colorway</span>
            <div className="flex flex-wrap gap-2">
              {colors.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setPickerColor(c)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                    pickerColor === c
                      ? "border-[#ea580c] bg-orange-50 text-[#ea580c]"
                      : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        )}

        {(det.fabric ||
          det.fit_type ||
          det.pattern ||
          det.sleeve_neckline ||
          det.care_instructions ||
          det.season_occasion) && (
          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-100 bg-slate-50 p-3 text-[11px]">
            {det.fabric && (
              <div>
                <span className="text-slate-400">Fabric: </span>
                <strong className="text-slate-800">{String(det.fabric)}</strong>
              </div>
            )}
            {det.fit_type && (
              <div>
                <span className="text-slate-400">Fit: </span>
                <strong className="text-slate-800">{String(det.fit_type)}</strong>
              </div>
            )}
            {det.pattern && (
              <div>
                <span className="text-slate-400">Pattern: </span>
                <strong className="text-slate-800">{String(det.pattern)}</strong>
              </div>
            )}
            {det.sleeve_neckline && (
              <div>
                <span className="text-slate-400">Cut / Sleeve: </span>
                <strong className="text-slate-800">{String(det.sleeve_neckline)}</strong>
              </div>
            )}
            {det.care_instructions && (
              <div className="col-span-2">
                <span className="text-slate-400">Care: </span>
                <strong className="text-slate-800">{String(det.care_instructions)}</strong>
              </div>
            )}
          </div>
        )}

        <div className="space-y-2.5 pt-1">
          {tryonEnabled && !isOut && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenTryOn(item);
              }}
              className="w-full inline-flex h-10 items-center justify-center gap-2 rounded-full border border-stone-900 bg-white text-xs font-bold text-stone-900 hover:bg-stone-50 cursor-pointer"
            >
              <Shirt size={14} className="text-stone-900" />
              <span>Try On with AI Virtual Fit</span>
            </button>
          )}

          <div className="flex items-center gap-3">
            <div className="inline-flex h-11 items-center gap-3 rounded-full border border-slate-200 px-3">
              <button
                type="button"
                onClick={() => setPickerQty((q) => Math.max(1, q - 1))}
                className="text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <Minus size={14} />
              </button>
              <span className="num w-4 text-center text-xs font-bold">{pickerQty}</span>
              <button
                type="button"
                onClick={() => setPickerQty((q) => q + 1)}
                className="text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <Plus size={14} />
              </button>
            </div>

            <button
              type="button"
              disabled={isOut}
              onClick={() => {
                onAddToCart(item.id, pickerQty, {
                  size: pickerSize,
                  color: pickerColor || undefined,
                });
                onClose();
              }}
              style={{ backgroundColor: brandPrimaryColor }}
              className="flex-1 h-11 rounded-full text-xs font-bold text-white shadow-sm hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {isOut ? "Out of Stock" : `Add to Cart — Size ${pickerSize}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export type LiveShopPolicyModalProps = {
  activePolicyModal: "refund" | "privacy" | "terms" | null;
  onlineSettings: OnlineStoreSettingsPayload | null;
  displayStoreName: string;
  brandPrimaryColor: string;
  onClose: () => void;
};

export function LiveShopPolicyModal({
  activePolicyModal,
  onlineSettings,
  displayStoreName,
  brandPrimaryColor,
  onClose,
}: LiveShopPolicyModalProps) {
  if (!activePolicyModal) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl space-y-4">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X size={18} />
        </button>
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck size={18} style={{ color: brandPrimaryColor }} />
            <h3 className="text-base font-bold text-slate-900">
              {activePolicyModal === "refund" &&
                (onlineSettings?.topbarFooter?.refundPolicyText
                  ? "Refund & Cancellation Policy"
                  : "Refund Policy")}
              {activePolicyModal === "privacy" && "Privacy Policy"}
              {activePolicyModal === "terms" && "Terms & Conditions"}
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-1">{displayStoreName}</p>
        </div>
        <div className="max-h-[60vh] overflow-y-auto rounded-xl border border-slate-100 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700 whitespace-pre-line">
          {activePolicyModal === "refund" &&
            (onlineSettings?.topbarFooter?.refundPolicyText ||
              "Orders once placed can be tracked in real-time. For refunds or order alterations, please contact customer support immediately. Returns and cancellations are subject to store policies and inspection.")}
          {activePolicyModal === "privacy" &&
            (onlineSettings?.topbarFooter?.privacyPolicyText ||
              "We respect your privacy and protect your personal information. Customer details such as contact numbers and addresses are strictly used for order processing, customer support, and delivery fulfillment.")}
          {activePolicyModal === "terms" &&
            (onlineSettings?.topbarFooter?.termsText ||
              "By placing an order on our store, you agree to our standard terms and conditions. Prices and availability are subject to change. Delivery timelines depend on location, traffic, and order volume.")}
        </div>
        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={onClose}
            style={{ backgroundColor: brandPrimaryColor }}
            className="rounded-xl px-4 py-2 text-xs font-semibold text-white hover:opacity-95 transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export type LiveShopSignInModalProps = {
  slug: string;
  open: boolean;
  isVerifiedSignIn: boolean;
  logoUrl: string;
  displayStoreName: string;
  brandPrimaryColor: string;
  name: string;
  setName: (val: string) => void;
  phone: string;
  setPhone: (val: string) => void;
  email: string;
  smsOtpEnabled: boolean;
  otpRequested: boolean;
  otpLoading: boolean;
  otpCode: string;
  setOtpCode: (val: string) => void;
  otpResendCountdown: number;
  otpError: string | null;
  viewMode: string;
  guestCheckoutEnabled: boolean;
  onClose: () => void;
  onOpenProfile: () => void;
  onSignOut: () => void;
  onRequestOtp: () => void;
  onEditPhone: () => void;
  onVerifyOtp: () => void;
  onGoogleSuccess: (payload: any) => void;
  onContinueAsGuest: () => void;
};

export function LiveShopSignInModal({
  slug,
  open,
  isVerifiedSignIn,
  logoUrl,
  displayStoreName,
  brandPrimaryColor,
  name,
  setName,
  phone,
  setPhone,
  email,
  smsOtpEnabled,
  otpRequested,
  otpLoading,
  otpCode,
  setOtpCode,
  otpResendCountdown,
  otpError,
  viewMode,
  guestCheckoutEnabled,
  onClose,
  onOpenProfile,
  onSignOut,
  onRequestOtp,
  onEditPhone,
  onVerifyOtp,
  onGoogleSuccess,
  onContinueAsGuest,
}: LiveShopSignInModalProps) {
  return (
    <>
      <GoogleOneTapPrompt
        storeSlug={slug}
        isSignedIn={isVerifiedSignIn}
        onSuccess={onGoogleSuccess}
      />
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/55 p-4">
          <div className="my-auto w-full max-w-[396px] space-y-4">
            <div className="relative overflow-hidden rounded-3xl border border-slate-200/85 bg-white shadow-2xl">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sign in"
                className="absolute right-4 top-4 z-10 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-slate-100 text-slate-500 shadow-2xs transition hover:bg-slate-200 hover:text-slate-800"
              >
                <X size={16} />
              </button>

              <div className="px-6 pt-7 pb-6">
                <div className="flex justify-center mb-3">
                  {logoUrl ? (
                    <div className="flex h-12 max-w-[170px] items-center justify-center rounded-xl bg-slate-50/80 p-2 border border-slate-100">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={logoUrl}
                        alt={displayStoreName}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                  ) : (
                    <div
                      style={{ backgroundColor: brandPrimaryColor }}
                      className="flex size-13 items-center justify-center rounded-2xl text-xl font-bold text-white shadow-xs"
                    >
                      {(displayStoreName || "S").slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </div>

                <div className="text-center space-y-1">
                  <p className="text-[11.5px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                    {displayStoreName}
                  </p>
                  <h3 className="text-[22px] font-semibold tracking-tight text-slate-900">
                    {isVerifiedSignIn ? "Your account" : "Sign in to continue"}
                  </h3>
                  <p className="mx-auto max-w-[260px] text-[13.5px] leading-relaxed text-slate-500">
                    {isVerifiedSignIn
                      ? "Manage your past orders, saved addresses, and rewards."
                      : "Verify your mobile number to place an order."}
                  </p>
                </div>

                {isVerifiedSignIn ? (
                  <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50/75 p-5 text-center space-y-3.5">
                    <div
                      style={{ backgroundColor: brandPrimaryColor }}
                      className="mx-auto flex size-14 items-center justify-center rounded-2xl text-xl font-semibold text-white shadow-xs"
                    >
                      {name ? name.charAt(0).toUpperCase() : "U"}
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-[15px] font-semibold text-slate-900">
                        {name || "Customer Account"}
                      </div>
                      <div className="font-mono text-[13px] font-semibold text-emerald-700">
                        +91 {phone}
                      </div>
                      {email && <div className="text-[12.5px] text-slate-500">{email}</div>}
                    </div>
                    <div className="flex flex-col gap-2 pt-1">
                      <button
                        type="button"
                        onClick={onOpenProfile}
                        style={{ backgroundColor: brandPrimaryColor }}
                        className="h-11 w-full cursor-pointer rounded-full text-[13.5px] font-semibold text-white shadow-xs transition hover:opacity-95"
                      >
                        Open Profile &amp; Dashboard &rarr;
                      </button>
                      <button
                        type="button"
                        onClick={onSignOut}
                        className="h-10 w-full cursor-pointer rounded-full border border-rose-200 bg-white text-[13px] font-semibold text-rose-600 transition hover:bg-rose-50"
                      >
                        Sign Out
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    <div className="flex items-center justify-between px-1">
                      <div
                        style={
                          !otpRequested
                            ? {
                                backgroundColor: `color-mix(in srgb, ${brandPrimaryColor} 12%, var(--sf-tint-base, #ffffff))`,
                                color: brandPrimaryColor,
                              }
                            : undefined
                        }
                        className={`inline-flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5 text-[13px] font-semibold transition ${
                          otpRequested ? "text-emerald-700 bg-emerald-50" : ""
                        }`}
                      >
                        <span
                          style={
                            !otpRequested ? { backgroundColor: brandPrimaryColor } : undefined
                          }
                          className={`flex size-6 items-center justify-center rounded-full text-white ${
                            otpRequested ? "bg-emerald-600" : ""
                          }`}
                        >
                          {otpRequested ? <Check size={13} /> : <Phone size={12} />}
                        </span>
                        <span>Phone</span>
                      </div>

                      <div className="mx-3 h-[2px] flex-1 bg-slate-200" />

                      <div
                        style={
                          otpRequested
                            ? {
                                backgroundColor: `color-mix(in srgb, ${brandPrimaryColor} 12%, var(--sf-tint-base, #ffffff))`,
                                color: brandPrimaryColor,
                              }
                            : undefined
                        }
                        className={`inline-flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5 text-[13px] font-semibold transition ${
                          !otpRequested ? "text-slate-400" : ""
                        }`}
                      >
                        <span
                          style={
                            otpRequested ? { backgroundColor: brandPrimaryColor } : undefined
                          }
                          className={`flex size-6 items-center justify-center rounded-full ${
                            otpRequested ? "text-white" : "bg-slate-100 text-slate-400"
                          }`}
                        >
                          <KeyRound size={12} />
                        </span>
                        <span>Verify</span>
                      </div>
                    </div>

                    {!otpRequested ? (
                      <div className="space-y-3.5">
                        <div>
                          <div className="mb-1.5 flex items-center justify-between">
                            <label className="text-[13.5px] font-semibold text-slate-900">
                              Mobile number
                            </label>
                            {!smsOtpEnabled && (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200">
                                SMS setup required
                              </span>
                            )}
                          </div>
                          <div className="flex h-12 items-center rounded-2xl border border-slate-200 bg-white px-3.5 focus-within:border-slate-400 transition">
                            <span className="inline-flex shrink-0 items-center gap-1.5 border-r border-slate-200 pr-2.5 mr-2.5 text-[14px] font-semibold text-slate-800">
                              <span>🇮🇳</span>
                              <span>+91</span>
                              <ChevronDown size={13} className="text-slate-400" />
                            </span>
                            <input
                              type="tel"
                              maxLength={10}
                              value={phone}
                              onChange={(e) =>
                                setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                              }
                              placeholder="Mobile number"
                              className="w-full bg-transparent text-[14.5px] font-medium text-slate-900 placeholder:text-slate-400 outline-none"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="mb-1.5 block text-[13px] font-medium text-slate-600">
                            Your name <span className="text-slate-400">(Optional)</span>
                          </label>
                          <input
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="Enter your full name"
                            className="h-11 w-full rounded-2xl border border-slate-200 bg-white px-3.5 text-[14px] font-medium text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400 transition"
                          />
                        </div>

                        {viewMode !== "checkout" ? (
                          <div id="storefront-recaptcha" className="my-1" />
                        ) : null}

                        <button
                          type="button"
                          onClick={onRequestOtp}
                          disabled={otpLoading || phone.replace(/\D/g, "").length < 10}
                          style={{ backgroundColor: brandPrimaryColor }}
                          className="h-12 w-full cursor-pointer rounded-full text-[15px] font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-45"
                        >
                          {otpLoading ? "Sending code..." : "Send code"}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3.5 pt-1">
                        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px]">
                          <span className="truncate text-slate-600">
                            Code sent to{" "}
                            <strong className="font-semibold text-slate-900">+91 {phone}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={onEditPhone}
                            style={{ color: brandPrimaryColor }}
                            className="ml-2 shrink-0 cursor-pointer font-semibold hover:underline"
                          >
                            Edit
                          </button>
                        </div>

                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={6}
                          value={otpCode}
                          onChange={(e) =>
                            setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                          }
                          placeholder="• • • • • •"
                          autoFocus
                          className="h-12 w-full rounded-2xl border border-slate-300 bg-white text-center font-mono text-xl font-semibold tracking-[0.45em] text-slate-900 outline-none focus:border-slate-500"
                        />

                        <div className="text-center text-[13px] text-slate-500">
                          {otpResendCountdown > 0 ? (
                            <span>
                              Resend in{" "}
                              <strong className="font-mono font-semibold text-slate-700">
                                00:
                                {otpResendCountdown < 10
                                  ? `0${otpResendCountdown}`
                                  : otpResendCountdown}
                              </strong>
                            </span>
                          ) : (
                            <span>
                              Didn&apos;t receive code?{" "}
                              <button
                                type="button"
                                onClick={onRequestOtp}
                                disabled={otpLoading}
                                className="cursor-pointer font-semibold hover:underline"
                                style={{ color: brandPrimaryColor }}
                              >
                                Resend code
                              </button>
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={onVerifyOtp}
                          disabled={otpLoading || otpCode.length < 6}
                          style={{ backgroundColor: brandPrimaryColor }}
                          className="flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-[15px] font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-45"
                        >
                          {otpLoading ? (
                            <>
                              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                              <span>Verifying...</span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 size={16} />
                              <span>Verify &amp; sign in</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    {otpError && (
                      <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-medium text-rose-700">
                        {otpError}
                      </div>
                    )}

                    <GoogleSignInButton
                      scope="customer"
                      storeSlug={slug}
                      enableOneTap={false}
                      onSuccess={onGoogleSuccess}
                    />

                    {guestCheckoutEnabled && (
                      <div className="border-t border-slate-100 pt-3 text-center">
                        <button
                          type="button"
                          onClick={onContinueAsGuest}
                          className="cursor-pointer text-[12.5px] font-medium text-slate-500 hover:text-slate-900 hover:underline"
                        >
                          Or continue as Guest without OTP
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-slate-700 shadow-2xs">
                <Receipt size={13} className="text-emerald-600" />
                <span>Live order tracking</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-slate-700 shadow-2xs">
                <Zap size={13} className="text-emerald-600" />
                <span>Faster checkout</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-slate-700 shadow-2xs">
                <Heart size={13} className="text-emerald-600" />
                <span>Saved details</span>
              </span>
            </div>

            <div className="flex items-start justify-center gap-2 px-4 text-center text-[12px] leading-relaxed text-slate-500">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-slate-400" />
              <span>We use your details only to verify your identity and link your orders.</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
