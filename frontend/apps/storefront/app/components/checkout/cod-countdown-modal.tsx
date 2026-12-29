"use client";

import { useEffect, useRef, useState } from "react";
import { Banknote, MapPin, ShieldCheck, X } from "lucide-react";
import { type ThemePalette } from "../../lib/storefront-client";

export interface CodCountdownModalProps {
  open: boolean;
  palette?: ThemePalette;
  storeName?: string | null;
  formattedTotal: string;
  addressLabel?: string | null;
  addressPreview: string;
  itemCount?: number;
  /** Countdown window in ms before automatically placing the COD order (default: 5000ms). */
  durationMs?: number;
  onCancel: () => void;
  onComplete: () => void;
}

const DEFAULT_DURATION_MS = 5000;
const RING_RADIUS = 46;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * 5-second cancelable Cash on Delivery countdown confirmation modal.
 * Opens strictly BEFORE POST /checkout so tapping Cancel prevents any order from being created.
 */
export function CodCountdownModal({
  open,
  palette,
  storeName,
  formattedTotal,
  addressLabel,
  addressPreview,
  itemCount,
  durationMs = DEFAULT_DURATION_MS,
  onCancel,
  onComplete,
}: CodCountdownModalProps) {
  const [remainingMs, setRemainingMs] = useState<number>(durationMs);
  const settledRef = useRef<boolean>(false);
  const onCancelRef = useRef(onCancel);
  const onCompleteRef = useRef(onComplete);
  const cancelActionRef = useRef<(() => void) | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  onCancelRef.current = onCancel;
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (!open) {
      settledRef.current = false;
      cancelActionRef.current = null;
      setRemainingMs(durationMs);
      return;
    }

    let active = true;
    settledRef.current = false;
    setRemainingMs(durationMs);

    const startedAt = performance.now();
    let rafId: number | null = null;
    let fallbackTimer: number | null = null;

    const clearScheduled = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const finish = () => {
      if (!active || settledRef.current) return;
      settledRef.current = true;
      clearScheduled();
      setRemainingMs(0);
      onCompleteRef.current();
    };

    const cancelNow = () => {
      if (!active || settledRef.current) return;
      settledRef.current = true;
      clearScheduled();
      onCancelRef.current();
    };

    cancelActionRef.current = cancelNow;

    const tick = (now: number) => {
      if (!active || settledRef.current) return;
      const elapsed = Math.max(0, now - startedAt);
      const nextRemaining = Math.max(0, durationMs - elapsed);
      setRemainingMs(nextRemaining);
      if (nextRemaining <= 0) {
        finish();
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    // Safety timer guarantees completion fires even if a backgrounded tab throttles rAF
    fallbackTimer = window.setTimeout(finish, durationMs + 30);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelNow();
      }
    };

    const onPopState = () => {
      cancelNow();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("popstate", onPopState);

    const focusTimer = window.setTimeout(() => {
      if (active) cancelBtnRef.current?.focus();
    }, 40);

    return () => {
      active = false;
      cancelActionRef.current = null;
      clearScheduled();
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("popstate", onPopState);
    };
  }, [open, durationMs]);

  if (!open) return null;

  const progress = durationMs > 0 ? Math.max(0, Math.min(1, remainingMs / durationMs)) : 0;
  const secondsLeft = Math.max(1, Math.ceil(remainingMs / 1000));
  const dashOffset = RING_CIRCUMFERENCE * (1 - progress);
  const progressPct = Math.round(progress * 100);

  const surfaceBg = palette?.surface || "var(--sf-surface)";
  const canvasBg = palette?.canvas || "var(--sf-bg)";
  const borderCol = palette?.border || "var(--sf-border)";
  const textCol = palette?.text || "var(--sf-text)";
  const mutedCol = palette?.muted || "var(--sf-text-muted)";
  const primaryCol = palette?.primary || "var(--sf-primary)";
  const primarySoft = palette?.primarySoft || "var(--sf-surface-muted)";
  const successCol = palette?.success || "var(--sf-secondary)";
  const successSoft = palette?.successSoft || "var(--sf-secondary-soft)";
  const isDark = Boolean(palette?.isDark);

  const handleCancelClick = () => {
    if (cancelActionRef.current) {
      cancelActionRef.current();
    } else if (!settledRef.current) {
      settledRef.current = true;
      onCancelRef.current();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[145] flex items-center justify-center bg-black/60 p-4"
      onClick={handleCancelClick}
      role="presentation"
    >
      <div
        className="w-full max-w-sm rounded-3xl border p-6 shadow-2xl sf-sheet-in"
        style={{
          backgroundColor: surfaceBg,
          borderColor: borderCol,
          color: textCol,
        }}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cod-countdown-modal-title"
        aria-describedby="cod-countdown-modal-desc"
      >
        {/* Top Row: COD Pill + Close */}
        <div className="flex items-center justify-between gap-2">
          <div
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-bold"
            style={{ backgroundColor: successSoft, color: successCol }}
          >
            <Banknote className="size-3.5 shrink-0" />
            <span>Cash on Delivery</span>
          </div>
          <button
            type="button"
            onClick={handleCancelClick}
            aria-label="Cancel Cash on Delivery order"
            className="flex size-8 items-center justify-center rounded-xl transition hover:opacity-80 cursor-pointer"
            style={{ backgroundColor: canvasBg, color: mutedCol }}
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Animated Circular SVG Countdown Ring + Numeric Counter */}
        <div className="relative mx-auto my-5 flex size-28 items-center justify-center">
          <div
            className="absolute inset-2 rounded-full"
            style={{ backgroundColor: primarySoft }}
            aria-hidden="true"
          />
          <svg
            className="relative size-28 -rotate-90"
            viewBox="0 0 112 112"
            aria-hidden="true"
          >
            <circle
              cx="56"
              cy="56"
              r={RING_RADIUS}
              fill="none"
              strokeWidth="7"
              style={{ stroke: borderCol }}
            />
            <circle
              cx="56"
              cy="56"
              r={RING_RADIUS}
              fill="none"
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={dashOffset}
              style={{ stroke: primaryCol }}
            />
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span
              className="text-[36px] font-extrabold leading-none tabular-nums tracking-tight"
              style={{ color: textCol }}
            >
              {secondsLeft}
            </span>
            <span
              className="mt-1 text-[10px] font-bold uppercase tracking-wider"
              style={{ color: mutedCol }}
            >
              {secondsLeft === 1 ? "sec" : "secs"}
            </span>
          </div>
        </div>

        {/* Screen-reader second-by-second announcement */}
        <span className="sr-only" role="status" aria-live="polite">
          Placing Cash on Delivery order in {secondsLeft} {secondsLeft === 1 ? "second" : "seconds"}.
        </span>

        {/* Heading & Helper Copy */}
        <div className="text-center">
          <h2
            id="cod-countdown-modal-title"
            className="text-[17.5px] font-extrabold tracking-tight"
            style={{ color: textCol }}
          >
            Placing Cash on Delivery Order...
          </h2>
          <p
            id="cod-countdown-modal-desc"
            className="mt-1.5 text-[12.5px] leading-relaxed"
            style={{ color: mutedCol }}
          >
            Tap Cancel within 5 seconds if you changed your mind
          </p>
        </div>

        {/* Smooth Horizontal Progress Bar */}
        <div className="mt-4">
          <div
            className="h-2 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: borderCol }}
            role="progressbar"
            aria-label="Order confirmation countdown"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPct}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${(progress * 100).toFixed(2)}%`,
                backgroundColor: primaryCol,
              }}
            />
          </div>
        </div>

        {/* Order Total + Delivery Address Preview */}
        <div
          className="mt-4 space-y-2.5 rounded-2xl border p-3.5"
          style={{ backgroundColor: canvasBg, borderColor: borderCol }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold" style={{ color: mutedCol }}>
                Order Total
              </div>
              {storeName || (typeof itemCount === "number" && itemCount > 0) ? (
                <div className="truncate text-[11px]" style={{ color: mutedCol }}>
                  {[
                    storeName || null,
                    typeof itemCount === "number" && itemCount > 0
                      ? `${itemCount} ${itemCount === 1 ? "item" : "items"}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              ) : null}
            </div>
            <span
              className="shrink-0 text-[16px] font-extrabold tabular-nums"
              style={{ color: textCol }}
            >
              {formattedTotal}
            </span>
          </div>

          {addressPreview.trim() ? (
            <div
              className="flex items-start gap-2.5 border-t pt-2.5"
              style={{ borderColor: borderCol }}
            >
              <MapPin
                className="mt-0.5 size-4 shrink-0"
                style={{ color: primaryCol }}
              />
              <div className="min-w-0 flex-1">
                <div
                  className="text-[11.5px] font-bold"
                  style={{ color: textCol }}
                >
                  {addressLabel?.trim() || "Delivery Address"}
                </div>
                <p
                  className="mt-0.5 line-clamp-2 text-[12px] leading-snug"
                  style={{ color: mutedCol }}
                >
                  {addressPreview.trim()}
                </p>
              </div>
            </div>
          ) : null}
        </div>

        {/* Prominent Cancel Order Button */}
        <button
          ref={cancelBtnRef}
          type="button"
          onClick={handleCancelClick}
          className={`mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-xl border text-[14px] font-extrabold transition active:scale-[0.99] cursor-pointer ${
            isDark
              ? "border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
              : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
          }`}
        >
          <X className="size-4 stroke-[2.5]" />
          <span>Cancel Order</span>
        </button>

        {/* Quiet Trust Footer */}
        <div
          className="mt-3 flex items-center justify-center gap-1.5 text-[11px]"
          style={{ color: mutedCol }}
        >
          <ShieldCheck className="size-3.5 shrink-0" style={{ color: successCol }} />
          <span>No order is placed until the countdown finishes</span>
        </div>
      </div>
    </div>
  );
}
