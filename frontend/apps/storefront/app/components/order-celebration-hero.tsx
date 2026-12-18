"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Copy,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type CSSProperties } from "react";

export interface OrderCelebrationHeroProps {
  brandPrimaryColor: string;
  darkMode?: boolean;
  storeName: string;
  storeAddress?: string | null;
  orderNumber: string;
  tokenNumber?: string | number | null;
  deliveryOtp?: string | null;
  estimatedDeliveryLabel?: string | null;
  trackHref: string;
  onContinueShopping: () => void;
  onBackToStore: () => void;
  onRefreshStatus?: () => void;
  refreshingStatus?: boolean;
  subtitle?: string;
}

interface ConfettiPiece {
  id: number;
  tx: number;
  ty: number;
  rot: number;
  delay: number;
  duration: number;
  width: number;
  height: number;
  radius: string;
  color: string;
  shape: "ribbon" | "pill" | "dot" | "diamond";
}

const CONFETTI_COUNT = 36;

function buildConfettiPieces(primaryColor: string): ConfettiPiece[] {
  const palette = [
    primaryColor || "#f26b21",
    "#10b981",
    "#f59e0b",
    "#0ea5e9",
    "#f43f5e",
  ];

  const pieces: ConfettiPiece[] = [];
  for (let i = 0; i < CONFETTI_COUNT; i++) {
    // Deterministic radial-upward fountain distribution
    const t = i / CONFETTI_COUNT;
    const angleDeg = -168 + t * 156 + ((i * 29) % 17) - 8;
    const angleRad = (angleDeg * Math.PI) / 180;
    const spread = 82 + ((i * 37) % 108);
    const tx = Math.round(Math.cos(angleRad) * spread);
    const ty = Math.round(Math.sin(angleRad) * (spread * 0.88) - 18);
    const rot = ((i % 2 === 0 ? 1 : -1) * (180 + ((i * 53) % 320)));
    const delay = (i % 7) * 28;
    const duration = 1250 + ((i * 89) % 620);
    const shapeIdx = i % 4;
    const shape: ConfettiPiece["shape"] =
      shapeIdx === 0
        ? "ribbon"
        : shapeIdx === 1
          ? "pill"
          : shapeIdx === 2
            ? "dot"
            : "diamond";

    const width = shape === "ribbon" ? 6 : shape === "pill" ? 10 : shape === "dot" ? 6 : 7;
    const height = shape === "ribbon" ? 14 : shape === "pill" ? 5 : shape === "dot" ? 6 : 7;
    const radius =
      shape === "dot" ? "9999px" : shape === "pill" ? "9999px" : shape === "diamond" ? "2px" : "2.5px";

    pieces.push({
      id: i,
      tx,
      ty,
      rot,
      delay,
      duration,
      width,
      height,
      radius,
      color: palette[i % palette.length],
      shape,
    });
  }
  return pieces;
}

export function OrderCelebrationHero({
  brandPrimaryColor,
  darkMode = false,
  storeName,
  storeAddress,
  orderNumber,
  tokenNumber,
  deliveryOtp,
  estimatedDeliveryLabel,
  trackHref,
  onContinueShopping,
  onBackToStore,
  onRefreshStatus,
  refreshingStatus = false,
  subtitle,
}: OrderCelebrationHeroProps) {
  const [confettiVisible, setConfettiVisible] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const primary = brandPrimaryColor?.trim() || "#f26b21";
  const confettiPieces = useMemo(() => buildConfettiPieces(primary), [primary]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const prefersReduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setConfettiVisible(false);
      return;
    }
    setConfettiVisible(true);
    const cleanupTimer = window.setTimeout(() => {
      setConfettiVisible(false);
    }, 2400);
    return () => window.clearTimeout(cleanupTimer);
  }, [orderNumber]);

  const tokenDisplay = useMemo(() => {
    if (tokenNumber !== null && tokenNumber !== undefined && String(tokenNumber).trim() !== "") {
      return String(tokenNumber).trim();
    }
    const match = String(orderNumber || "").match(/(\d+)$/);
    return match?.[1]?.slice(-3).replace(/^0+/, "") || "1";
  }, [tokenNumber, orderNumber]);

  const handleCopyOrderId = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(orderNumber).catch(() => null);
    }
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1800);
  };

  const softTint = darkMode
    ? `color-mix(in srgb, ${primary} 18%, #151923)`
    : `color-mix(in srgb, ${primary} 10%, #ffffff)`;
  const borderTint = darkMode
    ? `color-mix(in srgb, ${primary} 32%, #2a303c)`
    : `color-mix(in srgb, ${primary} 24%, #e2e8f0)`;

  return (
    <div
      className={`relative overflow-hidden rounded-[28px] border shadow-[0_18px_46px_-22px_rgba(15,23,42,0.22)] ${
        darkMode
          ? "border-[#2A303C] bg-[#151923] text-[#F3F5F8]"
          : "border-slate-200/85 bg-white text-slate-900"
      }`}
    >
      <style>{`
        @keyframes sfCelebratePop {
          0% { transform: scale(0.45); opacity: 0; }
          62% { transform: scale(1.1); opacity: 1; }
          82% { transform: scale(0.96); }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes sfCelebrateRing {
          0% { stroke-dashoffset: 226; opacity: 0.35; }
          100% { stroke-dashoffset: 0; opacity: 1; }
        }
        @keyframes sfCelebrateCheck {
          0% { stroke-dashoffset: 56; opacity: 0; }
          20% { opacity: 1; }
          100% { stroke-dashoffset: 0; opacity: 1; }
        }
        @keyframes sfCelebrateSonar {
          0% { transform: scale(0.88); opacity: 0.55; }
          100% { transform: scale(1.88); opacity: 0; }
        }
        @keyframes sfConfettiLaunch {
          0% {
            transform: translate3d(0, 0, 0) scale(0.4) rotate(0deg);
            opacity: 0;
          }
          14% {
            opacity: 1;
          }
          58% {
            transform: translate3d(var(--tx), var(--ty), 0) scale(1) rotate(calc(var(--rot) * 0.65));
            opacity: 1;
          }
          100% {
            transform: translate3d(calc(var(--tx) * 1.18), calc(var(--ty) + 64px), 0) scale(0.75) rotate(var(--rot));
            opacity: 0;
          }
        }
        .sf-celebrate-badge {
          animation: sfCelebratePop 620ms cubic-bezier(0.22, 1.28, 0.36, 1) both;
          will-change: transform, opacity;
        }
        .sf-celebrate-ring {
          stroke-dasharray: 226;
          stroke-dashoffset: 0;
          animation: sfCelebrateRing 680ms cubic-bezier(0.22, 1, 0.36, 1) 80ms both;
        }
        .sf-celebrate-check {
          stroke-dasharray: 56;
          stroke-dashoffset: 0;
          animation: sfCelebrateCheck 440ms cubic-bezier(0.22, 1, 0.36, 1) 360ms both;
        }
        .sf-celebrate-sonar-1 {
          animation: sfCelebrateSonar 1550ms cubic-bezier(0.16, 1, 0.3, 1) 180ms infinite;
          will-change: transform, opacity;
        }
        .sf-celebrate-sonar-2 {
          animation: sfCelebrateSonar 1550ms cubic-bezier(0.16, 1, 0.3, 1) 660ms infinite;
          will-change: transform, opacity;
        }
        .sf-confetti-piece {
          animation: sfConfettiLaunch var(--dur) cubic-bezier(0.16, 1, 0.3, 1) var(--delay) both;
          will-change: transform, opacity;
        }
        @media (prefers-reduced-motion: reduce) {
          .sf-celebrate-badge,
          .sf-celebrate-ring,
          .sf-celebrate-check,
          .sf-celebrate-sonar-1,
          .sf-celebrate-sonar-2,
          .sf-confetti-piece {
            animation: none !important;
          }
        }
      `}</style>

      {/* Top Bar inside Confirmation Card: Back to Store + Store Badge + Refresh */}
      <div
        className={`relative z-20 flex items-center justify-between gap-2 border-b px-4 py-3 sm:px-5 ${
          darkMode ? "border-[#2A303C]/80 bg-[#171B26]/90" : "border-slate-100 bg-slate-50/70"
        }`}
      >
        <button
          type="button"
          onClick={onBackToStore}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition active:scale-95 cursor-pointer ${
            darkMode
              ? "border-[#2A303C] bg-[#1F2430] text-slate-100 hover:bg-[#272D3C]"
              : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50 shadow-2xs"
          }`}
        >
          <ArrowLeft size={14} className="shrink-0" />
          <span>Back to Store</span>
        </button>

        <div className="flex items-center gap-2 min-w-0">
          {onRefreshStatus ? (
            <button
              type="button"
              onClick={onRefreshStatus}
              disabled={refreshingStatus}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition disabled:opacity-60 ${
                darkMode
                  ? "border-[#2A303C] bg-[#1F2430] text-slate-300 hover:bg-[#272D3C]"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              <RefreshCw size={11.5} className={refreshingStatus ? "animate-spin" : ""} />
              <span>Refresh</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Subtle top radial glow backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-12 h-52"
        style={{
          background: `radial-gradient(ellipse 68% 60% at 50% 28%, color-mix(in srgb, ${primary} ${darkMode ? "24%" : "16%"}, transparent), transparent 74%)`,
        }}
      />

      {/* Celebration Center Stage */}
      <div className="relative z-10 px-5 pt-7 pb-6 sm:px-7 space-y-5 text-center">
        {/* Animated Tick Badge + Sonar Ripples + Confetti Fountain */}
        <div className="relative mx-auto flex h-24 w-24 items-center justify-center">
          {/* Confetti Ribbon Burst Layer */}
          {confettiVisible ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible"
            >
              {confettiPieces.map((p) => (
                <span
                  key={p.id}
                  className="sf-confetti-piece absolute block"
                  style={
                    {
                      width: `${p.width}px`,
                      height: `${p.height}px`,
                      borderRadius: p.radius,
                      backgroundColor: p.color,
                      ["--tx" as string]: `${p.tx}px`,
                      ["--ty" as string]: `${p.ty}px`,
                      ["--rot" as string]: `${p.rot}deg`,
                      ["--delay" as string]: `${p.delay}ms`,
                      ["--dur" as string]: `${p.duration}ms`,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
          ) : null}

          {/* Expanding Sonar Pulse Ripples */}
          <span
            aria-hidden="true"
            className="sf-celebrate-sonar-1 pointer-events-none absolute inset-1.5 rounded-full border-2"
            style={{ borderColor: `color-mix(in srgb, ${primary} 55%, transparent)` }}
          />
          <span
            aria-hidden="true"
            className="sf-celebrate-sonar-2 pointer-events-none absolute inset-1.5 rounded-full border-2"
            style={{ borderColor: `color-mix(in srgb, ${primary} 40%, transparent)` }}
          />

          {/* Glossy Theme-Colored Radial Badge + Animated SVG Ring & Checkmark */}
          <div
            className="sf-celebrate-badge relative flex size-20 items-center justify-center rounded-full shadow-[0_14px_30px_-8px_rgba(15,23,42,0.35)]"
            style={{
              background: `radial-gradient(circle at 32% 24%, color-mix(in srgb, ${primary} 78%, #ffffff), ${primary} 62%, color-mix(in srgb, ${primary} 82%, #000000))`,
              boxShadow: `0 14px 32px -8px color-mix(in srgb, ${primary} 58%, transparent)`,
            }}
          >
            {/* Top specular sheen */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-3 top-1.5 h-4 rounded-full bg-white/25 blur-[2px]"
            />
            <svg
              viewBox="0 0 80 80"
              className="h-20 w-20"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="40"
                cy="40"
                r="36"
                stroke="rgba(255,255,255,0.35)"
                strokeWidth="2.5"
                className="sf-celebrate-ring"
                transform="rotate(-90 40 40)"
              />
              <path
                d="M25 41.5L35.2 51.5L55.5 29.5"
                stroke="#FFFFFF"
                strokeWidth="5.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="sf-celebrate-check"
              />
            </svg>
          </div>
        </div>

        {/* Crisp Title & Store Subtitle */}
        <div className="space-y-1.5">
          <h2
            className={`text-[24px] sm:text-[26px] font-extrabold tracking-tight leading-tight ${
              darkMode ? "text-white" : "text-slate-900"
            }`}
          >
            Order Confirmed!
          </h2>
          <p
            className={`mx-auto max-w-xs text-[13.5px] leading-relaxed ${
              darkMode ? "text-slate-400" : "text-slate-500"
            }`}
          >
            {subtitle || (
              <>
                Placed with{" "}
                <span className={`font-bold ${darkMode ? "text-slate-200" : "text-slate-800"}`}>
                  {storeName}
                </span>
                {storeAddress ? ` · ${storeAddress.split(",")[0]}` : ""}. We&apos;ll notify you as
                your order progresses.
              </>
            )}
          </p>
          {estimatedDeliveryLabel ? (
            <div className="pt-1 flex justify-center">
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-bold"
                style={{
                  backgroundColor: softTint,
                  borderColor: borderTint,
                  color: primary,
                }}
              >
                <Clock size={12.5} className="shrink-0" />
                <span>{estimatedDeliveryLabel}</span>
              </span>
            </div>
          ) : null}
        </div>

        {/* Elevated Token & Order ID + Delivery OTP Card */}
        <div className="space-y-2.5 text-left">
          <div
            className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 ${
              darkMode
                ? "border-[#2A303C] bg-[#1C212E]"
                : "border-slate-200/80 bg-slate-50/85"
            }`}
          >
            <div className="pr-2 shrink-0">
              <p
                className={`text-[10.5px] font-bold uppercase tracking-wider ${
                  darkMode ? "text-slate-400" : "text-slate-400"
                }`}
              >
                Your Token
              </p>
              <p
                style={{ color: primary }}
                className="mt-0.5 text-[26px] font-extrabold leading-none tabular-nums"
              >
                #{tokenDisplay}
              </p>
            </div>

            <div
              className={`h-10 w-px shrink-0 ${darkMode ? "bg-[#2A303C]" : "bg-slate-200"}`}
            />

            <div className="min-w-0 flex-1">
              <p
                className={`text-[10.5px] font-bold uppercase tracking-wider ${
                  darkMode ? "text-slate-400" : "text-slate-400"
                }`}
              >
                Order ID
              </p>
              <p
                className={`mt-0.5 truncate font-mono text-[13px] font-bold ${
                  darkMode ? "text-slate-100" : "text-slate-900"
                }`}
              >
                {orderNumber}
              </p>
            </div>

            <button
              type="button"
              onClick={handleCopyOrderId}
              title={copiedId ? "Copied!" : "Copy Order ID"}
              aria-label="Copy Order ID"
              className={`inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border transition active:scale-95 ${
                darkMode
                  ? "border-[#2A303C] bg-[#151923] text-slate-300 hover:bg-[#232938]"
                  : "border-slate-200 bg-white text-slate-600 shadow-2xs hover:bg-slate-50"
              }`}
            >
              {copiedId ? (
                <Check size={14} style={{ color: primary }} />
              ) : (
                <Copy size={14} />
              )}
            </button>
          </div>

          {deliveryOtp ? (
            <div
              className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${
                darkMode
                  ? "border-[#2A303C] bg-[#1C212E]/70"
                  : "border-slate-200/80 bg-white"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="flex size-8 shrink-0 items-center justify-center rounded-xl"
                  style={{ backgroundColor: softTint, color: primary }}
                >
                  <ShieldCheck size={16} />
                </div>
                <div className="min-w-0">
                  <p
                    className={`text-[12.5px] font-bold leading-tight ${
                      darkMode ? "text-slate-100" : "text-slate-800"
                    }`}
                  >
                    Delivery OTP
                  </p>
                  <p
                    className={`text-[11.5px] truncate ${
                      darkMode ? "text-slate-400" : "text-slate-500"
                    }`}
                  >
                    Share with rider on arrival
                  </p>
                </div>
              </div>
              <span
                className={`rounded-xl border px-3 py-1 font-mono text-[15px] font-extrabold tracking-[0.2em] ${
                  darkMode
                    ? "border-[#2A303C] bg-[#151923] text-white"
                    : "border-slate-200 bg-slate-50 text-slate-900"
                }`}
              >
                {deliveryOtp}
              </span>
            </div>
          ) : null}
        </div>

        {/* Immediately Visible Primary CTAs Right Above the Fold */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <Link
            href={trackHref}
            style={{
              backgroundColor: primary,
              boxShadow: `0 10px 24px -8px color-mix(in srgb, ${primary} 62%, transparent)`,
            }}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl px-4 text-[14px] font-bold text-white transition hover:opacity-95 active:scale-[0.98]"
          >
            <span>Track Live Order</span>
            <ArrowRight size={16} className="shrink-0" />
          </Link>

          <button
            type="button"
            onClick={onContinueShopping}
            className={`inline-flex h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl border px-4 text-[14px] font-bold transition active:scale-[0.98] ${
              darkMode
                ? "border-[#2A303C] bg-[#1C212E] text-slate-100 hover:bg-[#252B3B]"
                : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
            }`}
          >
            <ShoppingBag size={15} className="shrink-0" />
            <span>Continue Shopping</span>
          </button>
        </div>
      </div>
    </div>
  );
}
