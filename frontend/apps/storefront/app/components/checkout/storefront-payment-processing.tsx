"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ShieldCheck, ShoppingBag } from "lucide-react";
import { type ThemePalette } from "../../lib/storefront-client";

interface StorefrontPaymentProcessingProps {
  palette: ThemePalette;
  storeName: string;
  storeLogoUrl?: string | null;
  providerLabel?: string;
  subtitleOverride?: string | null;
  qrDataUrl?: string | null;
  onCancelPayment?: () => void;
  cancelling?: boolean;
}

/**
 * Full-screen animated Payment Processing view modeled closely on Reference Image 5,
 * adapted strictly to the active storefront theme tokens (plain solid surface, zero catalog overlap),
 * with a clean cancel/back validation dialog before cancelling any payment.
 */
export function StorefrontPaymentProcessing({
  palette,
  storeName,
  storeLogoUrl,
  providerLabel,
  subtitleOverride,
  qrDataUrl,
  onCancelPayment,
  cancelling = false,
}: StorefrontPaymentProcessingProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [showCancelLink, setShowCancelLink] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  const isCod = (providerLabel || "").toUpperCase() === "COD";

  const steps = isCod
    ? [
        "Confirming your order securely",
        "Reserving stock with the store",
        "Finalizing your delivery details",
      ]
    : [
        "Connecting with your bank",
        providerLabel ? `Verifying with ${providerLabel}` : "Verifying payment status",
        "Confirming your order securely",
      ];

  useEffect(() => {
    const t = window.setInterval(() => {
      setStepIdx((prev) => (prev + 1) % steps.length);
    }, 2600);
    const escapeTimer = window.setTimeout(() => {
      setShowCancelLink(true);
    }, isCod ? 6000 : 2500);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(escapeTimer);
    };
  }, [steps.length, isCod]);

  // Intercept browser Back button while processing to show the Cancel Payment validation modal
  useEffect(() => {
    if (!onCancelPayment || typeof window === "undefined") return;
    window.history.pushState({ sfPaymentProcessingGuard: true }, "");
    const handlePop = () => {
      window.history.pushState({ sfPaymentProcessingGuard: true }, "");
      setConfirmCancelOpen(true);
    };
    window.addEventListener("popstate", handlePop);
    return () => {
      window.removeEventListener("popstate", handlePop);
    };
  }, [onCancelPayment]);

  return (
    <div
      className="fixed inset-0 z-[125] flex flex-col items-center justify-between px-6 py-10 sf-sheet-in"
      style={{ backgroundColor: palette.surface, color: palette.text }}
      role="status"
      aria-live="polite"
    >
      {/* Top quiet security line */}
      <div className="flex items-center gap-2 text-xs font-medium" style={{ color: palette.muted }}>
        <ShieldCheck className="size-4" style={{ color: palette.success }} />
        <span>256-bit Encrypted Checkout · {storeName}</span>
      </div>

      {/* Center focal animation (Reference Image 5) */}
      <div className="flex max-w-md flex-col items-center text-center">
        <div className="relative mb-6 flex size-24 items-center justify-center">
          {/* Outer soft animated pulse halo */}
          <span
            className="absolute inset-0 animate-ping rounded-full opacity-20"
            style={{ backgroundColor: palette.primary }}
          />
          {/* Orbital rotating ring */}
          <span
            className="absolute -inset-1 animate-spin rounded-full border-[3px] border-transparent"
            style={{
              borderTopColor: palette.primary,
              borderRightColor: palette.accent,
              animationDuration: "1.15s",
            }}
          />
          {/* Solid themed circular emblem matching Reference Image 5 */}
          <div
            className="relative flex size-20 items-center justify-center rounded-full shadow-md"
            style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
          >
            {storeLogoUrl ? (
              <div className="flex size-14 items-center justify-center overflow-hidden rounded-2xl bg-white p-1.5 shadow-2xs">
                <img src={storeLogoUrl} alt={storeName} className="size-full object-contain" />
              </div>
            ) : (
              <div
                className="flex size-12 items-center justify-center rounded-2xl"
                style={{ backgroundColor: "rgba(255,255,255,0.18)" }}
              >
                <ShoppingBag className="size-7" />
              </div>
            )}
          </div>
        </div>

        <h1 className="text-[20px] font-bold tracking-tight" style={{ color: palette.text }}>
          Payment Processing..
        </h1>
        <p className="mt-1.5 text-[14px] font-medium" style={{ color: palette.muted }}>
          {subtitleOverride || steps[stepIdx]}
        </p>

        {/* Animated three-dot progress wave */}
        <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
          {[0, 1, 2].map((dot) => (
            <span
              key={dot}
              className="size-2 animate-bounce rounded-full"
              style={{
                backgroundColor: palette.primary,
                animationDelay: `${dot * 160}ms`,
              }}
            />
          ))}
        </div>

        {/* Optional true UPI QR (only for PhonePe Mercury DQR) */}
        {qrDataUrl ? (
          <div
            className="mt-6 rounded-2xl border p-4 shadow-sm"
            style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
          >
            <img
              src={qrDataUrl}
              alt="Scan UPI QR to pay"
              className="mx-auto size-48 rounded-xl bg-white p-2"
            />
            <p className="mt-2.5 text-xs font-medium" style={{ color: palette.muted }}>
              Scan with PhonePe, GPay, Paytm or any UPI app to complete payment
            </p>
          </div>
        ) : null}

        {showCancelLink && onCancelPayment ? (
          <button
            type="button"
            disabled={cancelling}
            onClick={() => setConfirmCancelOpen(true)}
            className="mt-7 rounded-xl border px-4 py-2 text-xs font-semibold transition hover:opacity-85 disabled:opacity-50 cursor-pointer"
            style={{ borderColor: palette.border, color: palette.muted }}
          >
            {cancelling ? "Cancelling payment..." : "Cancel payment"}
          </button>
        ) : null}
      </div>

      {/* Bottom mandatory note matching Reference Image 5 verbatim */}
      <p className="max-w-lg text-center text-[12px]" style={{ color: palette.muted }}>
        <strong style={{ color: palette.text }}>Note</strong> - Please do not close the app or press the back button till the transaction is complete
      </p>

      {/* Cancel Payment Confirmation Modal */}
      {confirmCancelOpen && onCancelPayment ? (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/55 p-4">
          <div
            className="w-full max-w-sm rounded-2xl border p-5 shadow-2xl space-y-4 sf-sheet-in"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-processing-title"
          >
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
                <AlertTriangle className="size-5" />
              </div>
              <div>
                <h2 id="cancel-processing-title" className="text-[15.5px] font-bold" style={{ color: palette.text }}>
                  Cancel payment?
                </h2>
                <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: palette.muted }}>
                  Your transaction is currently being verified. Do you want to keep waiting or cancel this payment?
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmCancelOpen(false)}
                className="flex h-11 w-full items-center justify-center rounded-xl text-[13.5px] font-bold shadow-xs transition hover:opacity-95 cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                Continue Payment
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => {
                  setConfirmCancelOpen(false);
                  onCancelPayment();
                }}
                className="flex h-10 w-full items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-[13px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
              >
                {cancelling ? "Cancelling..." : "Yes, Cancel Payment"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
