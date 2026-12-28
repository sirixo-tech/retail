"use client";

import {
  AlertCircle,
  Bike,
  CheckCircle2,
  ChevronRight,
  Clock,
  Compass,
  Receipt,
  RefreshCw,
  ShoppingBag,
  ShoppingCart,
  X,
} from "lucide-react";
import { getOrderStatusMeta } from "./lib/order-status";
import type {
  LiveShopCartLineSummary,
  OnlineStoreSettingsPayload,
} from "./live-shop-types";

export type LiveShopDetailedBillModalProps = {
  open: boolean;
  onClose: () => void;
  brandPrimaryColor: string;
  cartLines: LiveShopCartLineSummary[];
  netSubtotalPaise: number;
  couponDiscountPaise: number;
  appliedCouponCode?: string;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise?: number;
  cessPaise?: number;
  isInterstate?: boolean;
  taxInclusive?: boolean;
  giftCardDiscountPaise?: number;
  deliveryChargePaise: number;
  packagingChargePaise: number;
  loyaltyPoints: number;
  grandTotalPaise: number;
  payableTotalPaise?: number;
  formatStorePrice: (paise: number) => string;
};

export function LiveShopDetailedBillModal({
  open,
  onClose,
  brandPrimaryColor,
  cartLines,
  netSubtotalPaise,
  couponDiscountPaise,
  appliedCouponCode,
  taxPaise,
  cgstPaise,
  sgstPaise,
  igstPaise = 0,
  cessPaise = 0,
  isInterstate = false,
  taxInclusive = true,
  giftCardDiscountPaise = 0,
  deliveryChargePaise,
  packagingChargePaise,
  loyaltyPoints,
  grandTotalPaise,
  payableTotalPaise,
  formatStorePrice,
}: LiveShopDetailedBillModalProps) {
  if (!open) return null;
  const resolvedPayablePaise =
    typeof payableTotalPaise === "number"
      ? payableTotalPaise
      : Math.max(0, grandTotalPaise - giftCardDiscountPaise);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4 animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white p-5 sm:p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto animate-in slide-in-from-bottom-6 duration-200">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Receipt size={18} style={{ color: brandPrimaryColor }} />
            <h3 className="text-base font-bold text-slate-900">Detailed Bill Breakdown</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Items Ordered
          </div>
          <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto pr-1">
            {cartLines.map((line) => (
              <div key={line.id} className="py-2 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-slate-700">x{line.count}</span>
                  <span className="font-medium text-slate-900 truncate max-w-[200px]">
                    {line.name}
                  </span>
                </div>
                <span className="font-semibold text-slate-900">
                  {formatStorePrice(line.lineTotalPaise)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="border-t border-slate-100 pt-3 space-y-2 text-xs text-slate-600">
          <div className="flex justify-between">
            <span>Items Subtotal</span>
            <span className="font-semibold text-slate-900">
              {formatStorePrice(netSubtotalPaise)}
            </span>
          </div>
          {couponDiscountPaise > 0 && (
            <div className="flex justify-between text-emerald-700 font-semibold">
              <span>Coupon Discount ({appliedCouponCode})</span>
              <span>-{formatStorePrice(couponDiscountPaise)}</span>
            </div>
          )}
          {taxPaise > 0 && (
            <>
              <div className="flex justify-between text-slate-600 text-[11.5px] font-medium">
                <span>{taxInclusive ? "Taxes & GST (incl. in MRP)" : "Taxes & GST"}</span>
                <span>{formatStorePrice(taxPaise)}</span>
              </div>
              {isInterstate || (igstPaise > 0 && cgstPaise === 0) ? (
                <div className="flex justify-between text-slate-500 text-[11px] pl-2">
                  <span>IGST</span>
                  <span>{formatStorePrice(igstPaise > 0 ? igstPaise : taxPaise)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-slate-500 text-[11px] pl-2">
                    <span>CGST</span>
                    <span>{formatStorePrice(cgstPaise)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500 text-[11px] pl-2">
                    <span>SGST</span>
                    <span>{formatStorePrice(sgstPaise)}</span>
                  </div>
                </>
              )}
              {cessPaise > 0 && (
                <div className="flex justify-between text-slate-500 text-[11px] pl-2">
                  <span>Cess</span>
                  <span>{formatStorePrice(cessPaise)}</span>
                </div>
              )}
            </>
          )}
          {deliveryChargePaise > 0 ? (
            <div className="flex justify-between">
              <span>Delivery Fee</span>
              <span className="font-semibold text-slate-900">
                {formatStorePrice(deliveryChargePaise)}
              </span>
            </div>
          ) : (
            <div className="flex justify-between text-emerald-700 font-semibold">
              <span>Delivery Fee</span>
              <span>FREE</span>
            </div>
          )}
          {packagingChargePaise > 0 && (
            <div className="flex justify-between">
              <span>Packaging Charges</span>
              <span>{formatStorePrice(packagingChargePaise)}</span>
            </div>
          )}
          {loyaltyPoints > 0 && (
            <div className="flex justify-between text-orange-700 font-semibold">
              <span>Loyalty Discount ({loyaltyPoints} pts)</span>
              <span>-{formatStorePrice(loyaltyPoints * 100)}</span>
            </div>
          )}
          {giftCardDiscountPaise > 0 && (
            <div className="flex justify-between text-emerald-700 font-semibold">
              <span>Gift Card Applied</span>
              <span>-{formatStorePrice(giftCardDiscountPaise)}</span>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 pt-3 flex items-baseline justify-between">
          <span className="text-sm font-bold text-slate-900">Final Amount to Pay</span>
          <span className="text-xl font-black text-slate-900">
            {formatStorePrice(resolvedPayablePaise)}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full h-11 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition cursor-pointer"
        >
          Close Breakdown
        </button>
      </div>
    </div>
  );
}

export type LiveShopFloatingOverlaysProps = {
  totalItemsCount: number;
  viewMode: string;
  checkoutStep: string;
  cartDrawerOpen: boolean;
  dismissedCartBar: boolean;
  orderConfirmed: unknown;
  showNavDock: boolean;
  defaultSubViewKind: string;
  onlineSettings: OnlineStoreSettingsPayload | null;
  cartDropRipple: number;
  cartBarBounce: boolean;
  cartLines: LiveShopCartLineSummary[];
  brandPrimaryColor: string;
  actionColor: string;
  displayStoreName: string;
  grandTotalPaise: number;
  activeTrackingOrder: any | null;
  trackingPillMini: boolean;
  setTrackingPillMini: (val: boolean) => void;
  floatingWhatsappHref: string | null;
  aiStorefrontReady: boolean;
  activeThemeVariant: string;
  pincodeChecking: boolean;
  pincodeStatus: string | null;
  pincodeValid: boolean | null;
  pincodeClosedNotice: string | null;
  detectingLocation: boolean;
  hasDeliverySlotsFlag: boolean;
  formatStorePrice: (paise: number) => string;
  onOpenCartDrawer: () => void;
  onDismissCartBar: () => void;
  onDetectLiveLocation: () => void;
  onDismissPincodeStatus: () => void;
  onOpenScheduleSlot: () => void;
};

export function LiveShopFloatingOverlays({
  totalItemsCount,
  viewMode,
  checkoutStep,
  cartDrawerOpen,
  dismissedCartBar,
  orderConfirmed,
  showNavDock,
  defaultSubViewKind,
  onlineSettings,
  cartDropRipple,
  cartBarBounce,
  cartLines,
  brandPrimaryColor,
  actionColor,
  displayStoreName,
  grandTotalPaise,
  activeTrackingOrder,
  trackingPillMini,
  setTrackingPillMini,
  floatingWhatsappHref,
  aiStorefrontReady,
  activeThemeVariant,
  pincodeChecking,
  pincodeStatus,
  pincodeValid,
  pincodeClosedNotice,
  detectingLocation,
  hasDeliverySlotsFlag,
  formatStorePrice,
  onOpenCartDrawer,
  onDismissCartBar,
  onDetectLiveLocation,
  onDismissPincodeStatus,
  onOpenScheduleSlot,
}: LiveShopFloatingOverlaysProps) {
  const mobileShowCartBtn =
    totalItemsCount > 0 &&
    viewMode === "catalog" &&
    !cartDrawerOpen &&
    !orderConfirmed &&
    onlineSettings?.themeConfig?.stickyCartBarMobile !== false;
  const mobileShowTrack = Boolean(
    activeTrackingOrder && viewMode === "catalog" && !orderConfirmed,
  );
  const mobileNavVisible =
    showNavDock &&
    !(viewMode === "checkout" || Boolean(orderConfirmed) || defaultSubViewKind === "product");

  const trackMeta = activeTrackingOrder
    ? getOrderStatusMeta(activeTrackingOrder.status, activeTrackingOrder.delivery_status)
    : null;
  const stageProgress = !trackMeta
    ? 0.3
    : trackMeta.key === "delivered"
      ? 1
      : trackMeta.isRiderActive
        ? 0.82
        : trackMeta.key === "ready" ||
            trackMeta.key === "preparing" ||
            trackMeta.key === "packing"
          ? 0.56
          : 0.3;
  const ringR = 16;
  const ringCirc = 2 * Math.PI * ringR;
  const ringOffset = ringCirc * (1 - stageProgress);

  const showWhatsapp =
    onlineSettings?.contact?.enableFloatingWhatsapp === true &&
    Boolean(floatingWhatsappHref) &&
    !(viewMode === "checkout" && checkoutStep === "payment");
  const aiLauncherOnRight =
    aiStorefrontReady && !(activeThemeVariant === "default" && showNavDock);
  const hasCartBar =
    totalItemsCount > 0 &&
    viewMode === "catalog" &&
    !cartDrawerOpen &&
    !dismissedCartBar &&
    !orderConfirmed &&
    onlineSettings?.themeConfig?.stickyCartBarMobile !== false;
  const hasTrackBar = Boolean(
    activeTrackingOrder && viewMode === "catalog" && !orderConfirmed && !trackingPillMini,
  );
  const mobileTrackHref = activeTrackingOrder?.number
    ? (() => {
        const tok = activeTrackingOrder.tracking_token || activeTrackingOrder.trackingToken || "";
        return tok
          ? `/track?number=${encodeURIComponent(activeTrackingOrder.number)}&token=${encodeURIComponent(tok)}`
          : `/track?number=${encodeURIComponent(activeTrackingOrder.number)}`;
      })()
    : "/track";
  const displayPincodeStatus = (() => {
    const raw = (pincodeStatus || "").trim();
    if (!raw) return "";
    if (/^(delivering|fulfilling)\s+from\s+/i.test(raw)) {
      const sepIdx = raw.indexOf("·");
      const tail = sepIdx >= 0 ? raw.slice(sepIdx).trim() : "";
      return tail ? `Delivery available ${tail}` : "Delivery available";
    }
    return raw;
  })();
  const whatsappPositionClass = aiLauncherOnRight
    ? hasCartBar || hasTrackBar
      ? "bottom-[152px] md:bottom-[154px]"
      : "bottom-[82px] md:bottom-[154px]"
    : hasCartBar || hasTrackBar
      ? "bottom-[152px] md:bottom-24"
      : "bottom-[82px] md:bottom-6";

  return (
    <>
      {/* Desktop Floating Bottom Cart Pill */}
      {totalItemsCount > 0 &&
        viewMode === "catalog" &&
        !cartDrawerOpen &&
        !dismissedCartBar &&
        !orderConfirmed &&
        onlineSettings?.themeConfig?.stickyCartBarMobile !== false && (
          <div
            data-cart-pill="true"
            className="hidden md:block fixed left-1/2 -translate-x-1/2 z-40 mx-auto w-[420px] max-w-[460px] animate-in fade-in slide-in-from-bottom-2 duration-200 bottom-5"
          >
            {cartDropRipple > 0 ? (
              <span
                key={cartDropRipple}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full border-2 border-[#F26B21]/75 sf-cart-ripple-ring"
              />
            ) : null}
            <div
              data-cart-pill-inner="true"
              className={`relative flex items-center justify-between gap-2.5 rounded-full border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-2 shadow-xl transition-transform ${
                cartBarBounce ? "sf-cart-drop-catch" : ""
              }`}
            >
              <button
                type="button"
                onClick={onOpenCartDrawer}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-white/30 bg-slate-200 dark:bg-slate-800 shadow-xs">
                  {cartLines[0]?.image ? (
                    <img
                      src={cartLines[0].image}
                      alt={cartLines[0].name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div
                      className="grid h-full w-full place-items-center"
                      style={{ color: brandPrimaryColor }}
                    >
                      <ShoppingBag size={16} />
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-bold leading-tight">
                    {displayStoreName}
                  </div>
                  <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-300">
                    <span>{formatStorePrice(grandTotalPaise)}</span>
                    <ChevronRight size={11} />
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={onOpenCartDrawer}
                style={{ backgroundColor: actionColor }}
                className="flex flex-col items-center justify-center rounded-full px-4 py-1.5 text-white shadow-md hover:opacity-95 active:scale-95 transition cursor-pointer shrink-0 leading-tight"
              >
                <span className="text-[12px] font-extrabold">View Cart</span>
                <span className="text-[10px] font-semibold text-white/90">
                  {totalItemsCount} {totalItemsCount === 1 ? "item" : "items"}
                </span>
              </button>

              <button
                type="button"
                onClick={onDismissCartBar}
                aria-label="Hide cart bar"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-black/10 dark:text-slate-300 dark:hover:bg-white/10 transition cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}

      {/* Mobile Floating Dock Row ABOVE Bottom Nav Bar */}
      {(mobileShowCartBtn || mobileShowTrack) && (
        <div
          className={`fixed inset-x-3 z-40 flex items-end gap-2.5 md:hidden pointer-events-none ${
            mobileNavVisible ? "bottom-[72px]" : "bottom-3.5"
          }`}
        >
          {mobileShowTrack && activeTrackingOrder && trackMeta ? (
            trackingPillMini ? (
              <button
                type="button"
                onClick={() => setTrackingPillMini(false)}
                aria-label="Show live order tracking"
                className="pointer-events-auto relative flex size-[54px] shrink-0 items-center justify-center rounded-[18px] border border-white/12 bg-[#21252E] text-white shadow-[0_12px_26px_-6px_rgba(0,0,0,0.45)] transition active:scale-95 cursor-pointer"
              >
                {trackMeta.isRiderActive ? (
                  <Bike size={20} />
                ) : trackMeta.key === "delivered" ? (
                  <CheckCircle2 size={20} />
                ) : (
                  <Clock size={20} />
                )}
                <span className="absolute -right-0.5 -top-0.5 flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500 border-2 border-[#21252E]" />
                </span>
              </button>
            ) : (
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  try {
                    window.sessionStorage.setItem(
                      "selfx_track_prefetch",
                      JSON.stringify(activeTrackingOrder),
                    );
                  } catch {}
                  window.location.href = mobileTrackHref;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    try {
                      window.sessionStorage.setItem(
                        "selfx_track_prefetch",
                        JSON.stringify(activeTrackingOrder),
                      );
                    } catch {}
                    window.location.href = mobileTrackHref;
                  }
                }}
                className="pointer-events-auto relative flex min-w-0 flex-1 items-center gap-2.5 rounded-[20px] border border-white/12 bg-[#21252E] px-3 py-2.5 text-white shadow-[0_14px_30px_-8px_rgba(0,0,0,0.45)] transition active:scale-[0.98] cursor-pointer"
              >
                <span
                  className="pointer-events-none absolute -top-2.5 left-4 inline-flex items-center gap-1 rounded-full border border-slate-200/90 bg-white px-2.5 py-0.5 text-[10px] font-bold leading-none shadow-sm whitespace-nowrap"
                  style={{ color: brandPrimaryColor }}
                >
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  </span>
                  <span>Live Order</span>
                  <ChevronRight size={10} strokeWidth={2.8} />
                </span>

                <div className="relative grid size-10 shrink-0 place-items-center">
                  <svg
                    viewBox="0 0 40 40"
                    className="absolute inset-0 size-10 -rotate-90"
                    fill="none"
                  >
                    <circle
                      cx="20"
                      cy="20"
                      r={ringR}
                      stroke="rgba(255,255,255,0.16)"
                      strokeWidth="3"
                    />
                    <circle
                      cx="20"
                      cy="20"
                      r={ringR}
                      stroke="#ffffff"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeDasharray={ringCirc}
                      strokeDashoffset={ringOffset}
                    />
                  </svg>
                  <span className="relative z-10 text-white">
                    {trackMeta.isRiderActive ? (
                      <Bike size={15} />
                    ) : trackMeta.key === "delivered" ? (
                      <CheckCircle2 size={15} className="text-emerald-400" />
                    ) : (
                      <Clock size={15} />
                    )}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-bold leading-tight text-white">
                    {trackMeta.heroTitle}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] font-medium text-slate-300/90">
                    #{activeTrackingOrder.number} ·{" "}
                    {formatStorePrice(activeTrackingOrder.total_paise || 0)}
                  </p>
                </div>

                <button
                  type="button"
                  aria-label="Minimize live order tracking"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTrackingPillMini(true);
                  }}
                  className="grid size-6 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
            )
          ) : null}

          {mobileShowCartBtn ? (
            <button
              type="button"
              data-cart-pill="true"
              onClick={onOpenCartDrawer}
              style={{ backgroundColor: actionColor }}
              className={`pointer-events-auto relative ml-auto flex shrink-0 items-center gap-2.5 rounded-[20px] px-4 py-3 text-white shadow-[0_14px_28px_-6px_rgba(0,0,0,0.34)] transition active:scale-95 cursor-pointer ${
                cartBarBounce ? "sf-cart-drop-catch" : ""
              }`}
            >
              {cartDropRipple > 0 ? (
                <span
                  key={cartDropRipple}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-[20px] border-2 border-white/75 sf-cart-ripple-ring"
                />
              ) : null}
              <ShoppingCart size={20} strokeWidth={2.2} className="shrink-0" />
              <div className="flex flex-col items-start text-left leading-tight">
                <span className="text-[14px] font-bold tracking-[-0.01em] text-white">Cart</span>
                <span className="mt-0.5 text-[11px] font-medium text-white/90">
                  {totalItemsCount} {totalItemsCount === 1 ? "item" : "items"}
                </span>
              </div>
            </button>
          ) : null}
        </div>
      )}

      {/* Floating WhatsApp chat button */}
      {showWhatsapp && floatingWhatsappHref && (
        <a
          href={floatingWhatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Chat on WhatsApp"
          className={`fixed ${whatsappPositionClass} right-4 sm:right-6 z-40 flex h-12 w-12 sm:h-13.5 sm:w-13.5 items-center justify-center rounded-full bg-[#25D366] text-white shadow-[0_8px_25px_rgba(37,211,102,0.45)] hover:shadow-[0_12px_32px_rgba(37,211,102,0.65)] hover:scale-105 active:scale-95 transition-all duration-200 group border-2 border-white/70`}
        >
          <svg
            className="h-6 w-6 sm:h-7 sm:w-7 fill-current"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981z" />
          </svg>
          <span className="pointer-events-none absolute right-full mr-2.5 hidden sm:group-hover:flex items-center whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white shadow-md">
            Chat on WhatsApp
          </span>
        </a>
      )}

      {/* Delivery Pincode Status Strip */}
      {viewMode === "catalog" &&
        !orderConfirmed &&
        (pincodeChecking || (displayPincodeStatus && pincodeValid !== null)) && (
          <div className="mx-auto max-w-[1280px] px-4 pb-3 flex flex-wrap items-center gap-2">
            <div
              role="status"
              className={`inline-flex flex-wrap items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                pincodeChecking
                  ? "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  : pincodeValid
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
              }`}
            >
              {pincodeChecking ? (
                <RefreshCw size={13} className="animate-spin shrink-0" />
              ) : pincodeValid ? (
                <CheckCircle2 size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertCircle size={13} className="shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <span>{pincodeChecking ? "Checking delivery availability..." : displayPincodeStatus}</span>
              {!pincodeChecking && pincodeValid === false ? (
                <button
                  type="button"
                  disabled={detectingLocation}
                  onClick={onDetectLiveLocation}
                  className="ml-1 inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2 py-0.5 text-[11px] font-bold text-rose-700 transition hover:bg-rose-50 cursor-pointer disabled:opacity-60"
                >
                  <Compass
                    size={11}
                    className={detectingLocation ? "animate-spin shrink-0" : "shrink-0"}
                  />
                  <span>{detectingLocation ? "Locating..." : "Use current location"}</span>
                </button>
              ) : null}
              {!pincodeChecking ? (
                <button
                  type="button"
                  aria-label="Dismiss delivery status"
                  onClick={onDismissPincodeStatus}
                  className="ml-1 opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X size={12} />
                </button>
              ) : null}
            </div>

            {!pincodeChecking && pincodeValid === true && pincodeClosedNotice ? (
              <div
                role="status"
                className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800"
              >
                <Clock size={13} className="shrink-0 text-amber-600" />
                <span>{pincodeClosedNotice}</span>
                {hasDeliverySlotsFlag && totalItemsCount > 0 ? (
                  <button
                    type="button"
                    onClick={onOpenScheduleSlot}
                    className="ml-1 rounded-lg border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-bold text-amber-900 transition hover:bg-amber-100 cursor-pointer"
                  >
                    Schedule a Slot
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
    </>
  );
}
