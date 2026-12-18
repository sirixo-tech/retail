"use client";

import { AlertCircle } from "lucide-react";
import { type ThemePalette } from "../../lib/storefront-client";

interface StorefrontPaymentFailedProps {
  palette: ThemePalette;
  variant?: "failed" | "cancelled";
  reason?: string | null;
  orderNumber?: string | null;
  onGoToCart: () => void;
}

/**
 * Full-screen Payment Cancelled / Payment Failed recovery screen modeled closely on Reference Image 6,
 * styled strictly with the active storefront theme's primary CTA while preserving the shopper's cart.
 */
export function StorefrontPaymentFailed({
  palette,
  variant = "failed",
  reason,
  orderNumber,
  onGoToCart,
}: StorefrontPaymentFailedProps) {
  const isCancelled = variant === "cancelled";

  return (
    <div
      className="fixed inset-0 z-[130] flex flex-col items-center justify-center px-6 py-10 sf-sheet-in"
      style={{ backgroundColor: palette.surface, color: palette.text }}
      role="alert"
    >
      <div className="flex w-full max-w-md flex-col items-center text-center">
        {/* Crimson exclamation mark inside soft halo ring (Reference Image 6) */}
        <div className="mb-6 flex size-24 items-center justify-center rounded-full bg-rose-100">
          <div className="flex size-14 items-center justify-center rounded-full bg-rose-600 text-white shadow-sm">
            <AlertCircle className="size-8 stroke-[2.5]" />
          </div>
        </div>

        <h1 className="text-[22px] font-bold tracking-tight" style={{ color: palette.text }}>
          {isCancelled ? "Payment Cancelled" : "Payment Failed"}
        </h1>
        <p className="mt-2 text-[14px] leading-relaxed" style={{ color: palette.muted }}>
          If any amount was deducted, it will be refunded within 5-7 days.
        </p>

        {reason ? (
          <div
            className="mt-4 w-full rounded-xl border px-3.5 py-2.5 text-[12.5px]"
            style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.muted }}
          >
            {reason}
            {orderNumber ? <span className="ml-1 font-mono opacity-80">({orderNumber})</span> : null}
          </div>
        ) : null}

        <button
          type="button"
          onClick={onGoToCart}
          className="mt-7 inline-flex h-12 w-full max-w-sm items-center justify-center rounded-xl px-6 text-[14.5px] font-bold shadow-sm transition hover:opacity-95 active:scale-[0.99] cursor-pointer"
          style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
        >
          Go to cart
        </button>

        <p className="mt-3 text-[12px]" style={{ color: palette.muted }}>
          Your cart items are safely saved so you can retry or pick another payment method.
        </p>
      </div>
    </div>
  );
}
