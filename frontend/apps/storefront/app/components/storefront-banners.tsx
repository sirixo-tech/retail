"use client";

import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export type StorefrontBannerTextPosition =
  | "top_left"
  | "center_left"
  | "bottom_left"
  | "center"
  | "bottom_center"
  | "bottom_right";

export interface StorefrontBannerInput {
  id: string;
  badge?: string;
  badgeText?: string;
  title?: string;
  subtitle?: string;
  ctaLabel?: string;
  ctaText?: string;
  ctaHref?: string;
  ctaLink?: string;
  ctaStyle?: "solid" | "outline" | "pill_light" | "pill_dark";
  placement?: string;
  animation?: "none" | "fade_up" | "slide_left" | "zoom_in" | "ken_burns";
  align?: "left" | "center" | "right";
  textPosition?: StorefrontBannerTextPosition;
  overlayOpacity?: number;
  bgType?: "image" | "color";
  bgColor?: string;
  bgGradient?: string;
  textColor?: string;
  imageUrl?: string;
  startsAt?: string;
  endsAt?: string;
  enabled?: boolean;
}

export interface NormalizedBanner {
  id: string;
  badge?: string;
  title: string;
  subtitle?: string;
  ctaLabel?: string;
  ctaHref?: string;
  ctaStyle: "solid" | "outline" | "pill_light" | "pill_dark";
  placement: string;
  animation: "none" | "fade_up" | "slide_left" | "zoom_in" | "ken_burns";
  align: "left" | "center" | "right";
  textPosition?: StorefrontBannerTextPosition;
  overlayOpacity: number;
  bgType?: "image" | "color";
  bgColor?: string;
  bgGradient?: string;
  textColor?: string;
  imageUrl?: string;
}

export type BannerThemeVariant = "default" | "technova" | "freshmart" | "littlejoy";

const THEME_FALLBACK_PALETTES: Record<
  BannerThemeVariant,
  { bg: string; text: string; accent: string; badgeBg: string; badgeText: string }[]
> = {
  default: [
    { bg: "linear-gradient(135deg, #fff4ec 0%, #fef1e8 55%, #ffffff 100%)", text: "#7c2d12", accent: "#c84a0a", badgeBg: "rgba(255,255,255,0.85)", badgeText: "#c84a0a" },
    { bg: "linear-gradient(135deg, #dcfce7 0%, #ecfdf5 55%, #f0fdf4 100%)", text: "#14532d", accent: "#15803d", badgeBg: "rgba(255,255,255,0.85)", badgeText: "#15803d" },
    { bg: "linear-gradient(135deg, #fef3c7 0%, #fffbeb 55%, #ffffff 100%)", text: "#78350f", accent: "#b45309", badgeBg: "rgba(255,255,255,0.85)", badgeText: "#b45309" },
    { bg: "linear-gradient(135deg, #ffedd5 0%, #fff7ed 55%, #ffffff 100%)", text: "#9a3412", accent: "#f26b21", badgeBg: "rgba(255,255,255,0.85)", badgeText: "#c84a0a" },
  ],
  technova: [
    { bg: "linear-gradient(135deg, #0f172a 0%, #1e293b 65%, #1d4ed8 100%)", text: "#ffffff", accent: "#3b82f6", badgeBg: "rgba(59,130,246,0.28)", badgeText: "#bfdbfe" },
    { bg: "linear-gradient(135deg, #eff6ff 0%, #dbeafe 60%, #ffffff 100%)", text: "#0f172a", accent: "#2563eb", badgeBg: "rgba(37,99,235,0.12)", badgeText: "#1d4ed8" },
    { bg: "linear-gradient(135deg, #111827 0%, #1e1b4b 70%, #2563eb 100%)", text: "#ffffff", accent: "#60a5fa", badgeBg: "rgba(255,255,255,0.16)", badgeText: "#ffffff" },
  ],
  freshmart: [
    { bg: "linear-gradient(135deg, #14532d 0%, #166534 60%, #15803d 100%)", text: "#ffffff", accent: "#f97316", badgeBg: "#f97316", badgeText: "#ffffff" },
    { bg: "linear-gradient(135deg, #ecfdf5 0%, #d1fae5 60%, #ffffff 100%)", text: "#14532d", accent: "#16a34a", badgeBg: "rgba(22,163,74,0.14)", badgeText: "#15803d" },
    { bg: "linear-gradient(135deg, #fff7ed 0%, #ffedd5 60%, #ffffff 100%)", text: "#7c2d12", accent: "#ea580c", badgeBg: "rgba(234,88,12,0.14)", badgeText: "#c2410c" },
  ],
  littlejoy: [
    { bg: "linear-gradient(135deg, #fce7f3 0%, #fdf2f8 55%, #f3e8ff 100%)", text: "#1e1b4b", accent: "#7c5cfa", badgeBg: "rgba(124,92,250,0.14)", badgeText: "#6d4aff" },
    { bg: "linear-gradient(135deg, #fef3c7 0%, #fffbeb 55%, #fce7f3 100%)", text: "#1e1b4b", accent: "#ec4899", badgeBg: "rgba(236,72,153,0.14)", badgeText: "#db2777" },
    { bg: "linear-gradient(135deg, #e0f2fe 0%, #eff6ff 55%, #efe7ff 100%)", text: "#1e1b4b", accent: "#6d4aff", badgeBg: "rgba(109,74,255,0.14)", badgeText: "#5b38f0" },
  ],
};

function isColorDark(hex?: string | null): boolean {
  if (!hex) return false;
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(clean)) return false;
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  // Relative luminance heuristic
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq < 145;
}

function parseDateBound(raw: string | undefined, endOfDay: boolean): number | null {
  if (!raw || !raw.trim()) return null;
  const s = raw.trim();
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(isDateOnly ? `${s}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}` : s);
  const t = d.getTime();
  return Number.isFinite(t) ? t : null;
}

export function filterActiveBanners(
  rawBanners: StorefrontBannerInput[] | undefined | null,
  placement?: string,
): NormalizedBanner[] {
  if (!Array.isArray(rawBanners) || rawBanners.length === 0) return [];
  const now = Date.now();
  return rawBanners
    .filter((b) => {
      if (!b || b.enabled === false) return false;
      const startMs = parseDateBound(b.startsAt, false);
      if (startMs !== null && now < startMs) return false;
      const endMs = parseDateBound(b.endsAt, true);
      if (endMs !== null && now > endMs) return false;
      if (placement) {
        const bPlace = b.placement || "home_top";
        if (bPlace !== placement) return false;
      } else if (b.placement === "popup") {
        return false;
      }
      return Boolean(
        (b.title && b.title.trim()) ||
          (b.subtitle && b.subtitle.trim()) ||
          (b.imageUrl && b.imageUrl.trim()),
      );
    })
    .map((b, idx) => ({
      id: b.id || `banner-${idx}`,
      badge: (b.badge || b.badgeText || "").trim() || undefined,
      title: (b.title || "").trim(),
      subtitle: (b.subtitle || "").trim() || undefined,
      ctaLabel: (b.ctaLabel || b.ctaText || "").trim() || undefined,
      ctaHref: (b.ctaHref || b.ctaLink || "").trim() || undefined,
      ctaStyle: b.ctaStyle || "pill_dark",
      placement: b.placement || "home_top",
      animation: b.animation || "none",
      align: b.align || "left",
      textPosition: b.textPosition || undefined,
      overlayOpacity: typeof b.overlayOpacity === "number" ? Math.max(0, Math.min(85, b.overlayOpacity)) : 45,
      bgType: b.bgType === "image" || b.bgType === "color" ? b.bgType : undefined,
      bgColor: b.bgColor?.trim() || undefined,
      bgGradient: b.bgGradient?.trim() || undefined,
      textColor: b.textColor?.trim() || undefined,
      imageUrl: b.imageUrl?.trim() || undefined,
    }));
}

export interface StorefrontBannersProps {
  onlineSettings?: Record<string, any> | null;
  banners?: StorefrontBannerInput[] | null;
  showBanners?: boolean;
  themeVariant?: BannerThemeVariant;
  brandPrimaryColor?: string;
  cornerRadiusClass?: string;
  placement?: string;
  bannerLayout?: string;
  onCtaClick?: (href: string) => void;
}

export function StorefrontBanners({
  onlineSettings,
  banners: explicitBanners,
  showBanners: explicitShowBanners,
  themeVariant = "default",
  brandPrimaryColor = "#f26b21",
  cornerRadiusClass,
  placement,
  bannerLayout: explicitBannerLayout,
  onCtaClick,
}: StorefrontBannersProps) {
  const themeConfig = (onlineSettings?.themeConfig ?? {}) as Record<string, any>;
  const showFlag =
    explicitShowBanners !== undefined
      ? explicitShowBanners
      : themeConfig.showBanners !== false;

  const rawList = (explicitBanners ?? onlineSettings?.banners ?? []) as StorefrontBannerInput[];
  const activeBanners = useMemo(
    () => filterActiveBanners(rawList, placement),
    [rawList, placement],
  );

  // Normalize layout mode & legacy aliases
  const rawLayout = String(explicitBannerLayout || themeConfig.bannerLayout || "carousel").toLowerCase();
  const resolvedLayout: "carousel" | "static" =
    rawLayout === "carousel" || rawLayout === "full_carousel"
      ? "carousel"
      : rawLayout === "static" || rawLayout === "bento_grid" || rawLayout === "split_cards"
        ? "static"
        : "carousel";

  const resolvedStaticLayout: "single" | "grid_2" | "bento" = (() => {
    const explicit = String(themeConfig.bannerStaticLayout || "").toLowerCase();
    if (explicit === "single" || explicit === "grid_2" || explicit === "bento") {
      return explicit;
    }
    if (rawLayout === "split_cards") return "grid_2";
    if (rawLayout === "bento_grid") return "bento";
    return activeBanners.length >= 3 ? "bento" : activeBanners.length === 2 ? "grid_2" : "single";
  })();

  const scrollCountRaw = Number(themeConfig.bannerScrollCount ?? 1);
  const scrollCount = Math.max(1, Math.min(3, Number.isFinite(scrollCountRaw) ? Math.round(scrollCountRaw) : 1));
  const autoPlaySecondsRaw =
    themeConfig.bannerAutoPlaySeconds !== undefined ? Number(themeConfig.bannerAutoPlaySeconds) : 5;
  const autoPlaySeconds = Number.isFinite(autoPlaySecondsRaw) ? Math.max(0, autoPlaySecondsRaw) : 5;
  const bannerHeight: "compact" | "medium" | "tall" =
    themeConfig.bannerHeight === "compact" || themeConfig.bannerHeight === "tall"
      ? themeConfig.bannerHeight
      : "medium";
  const bannerAutoPlay = themeConfig.bannerAutoPlay !== false;
  const bannerShowArrows = themeConfig.bannerShowArrows !== false;
  const bannerShowDots = themeConfig.bannerShowDots !== false;

  const [slideIdx, setSlideIdx] = useState(0);

  useEffect(() => {
    setSlideIdx(0);
  }, [activeBanners.length, scrollCount, resolvedLayout]);

  const maxSlideStart = Math.max(0, activeBanners.length - Math.min(scrollCount, activeBanners.length));
  const totalPages = resolvedLayout === "carousel" ? (scrollCount === 1 ? activeBanners.length : maxSlideStart + 1) : 1;

  useEffect(() => {
    if (
      !showFlag ||
      resolvedLayout !== "carousel" ||
      totalPages <= 1 ||
      !bannerAutoPlay ||
      autoPlaySeconds <= 0
    ) {
      return;
    }
    const timer = setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % totalPages);
    }, autoPlaySeconds * 1000);
    return () => clearInterval(timer);
  }, [showFlag, resolvedLayout, totalPages, bannerAutoPlay, autoPlaySeconds]);

  // Explicitly hide when showBanners === false or zero active banners
  if (!showFlag || activeBanners.length === 0) return null;

  const palettes = THEME_FALLBACK_PALETTES[themeVariant] || THEME_FALLBACK_PALETTES.default;
  const cardRadius =
    cornerRadiusClass ||
    (themeVariant === "littlejoy" ? "rounded-[28px]" : "rounded-2xl");

  const themeAccent =
    themeVariant === "technova"
      ? "#2563eb"
      : themeVariant === "freshmart"
        ? "#16a34a"
        : themeVariant === "littlejoy"
          ? "#7c5cfa"
          : brandPrimaryColor;

  function renderCard(b: NormalizedBanner, idx: number, tall = true, mobileBleed = false) {
    const fallbackPalette = palettes[idx % palettes.length];
    const hasImage = b.bgType !== "color" && Boolean(b.imageUrl);
    const hasExplicitBg = !hasImage && Boolean(b.bgGradient || b.bgColor);
    const resolvedBg = !hasImage && b.bgGradient
      ? b.bgGradient
      : b.bgColor
        ? b.bgColor
        : fallbackPalette.bg;
    const bgIsDark = hasImage
      ? b.textColor
        ? !isColorDark(b.textColor)
        : true
      : hasExplicitBg
        ? b.bgColor
          ? isColorDark(b.bgColor)
          : b.textColor
            ? !isColorDark(b.textColor)
            : true
        : isColorDark(fallbackPalette.text) === false && fallbackPalette.text === "#ffffff";
    const resolvedText = hasImage
      ? b.textColor || "#ffffff"
      : b.textColor || (hasExplicitBg ? (bgIsDark ? "#ffffff" : "#0f172a") : fallbackPalette.text);

    const animClass =
      b.animation === "fade_up"
        ? "sf-banner-fade-up"
        : b.animation === "slide_left"
          ? "sf-banner-slide-left"
          : b.animation === "zoom_in"
            ? "sf-banner-zoom-in"
            : "";

    const verticalAlignClass =
      b.textPosition === "top_left"
        ? "items-start"
        : b.textPosition === "bottom_left" ||
            b.textPosition === "bottom_center" ||
            b.textPosition === "bottom_right"
          ? "items-end"
          : "items-center";

    const alignClasses =
      b.textPosition === "center" || b.textPosition === "bottom_center"
        ? "mx-auto text-center items-center"
        : b.textPosition === "bottom_right"
          ? "ml-auto text-right items-end"
          : b.textPosition === "top_left" ||
              b.textPosition === "center_left" ||
              b.textPosition === "bottom_left"
            ? "text-left items-start"
            : b.align === "center"
              ? "mx-auto text-center items-center"
              : b.align === "right"
                ? "ml-auto text-right items-end"
                : "text-left items-start";

    const heightClasses = tall
      ? bannerHeight === "compact"
        ? "min-h-[148px] sm:min-h-[184px]"
        : bannerHeight === "tall"
          ? "min-h-[240px] sm:min-h-[340px]"
          : "min-h-[190px] sm:min-h-[245px]"
      : bannerHeight === "compact"
        ? "min-h-[112px]"
        : bannerHeight === "tall"
          ? "min-h-[168px]"
          : "min-h-[126px]";

    const overlayAlpha = b.overlayOpacity / 100;
    const strongAlpha = Math.min(0.85, overlayAlpha + 0.18);
    const scrimBg =
      b.textPosition === "top_left"
        ? `linear-gradient(180deg, rgba(10,12,18,${strongAlpha.toFixed(2)}) 0%, rgba(10,12,18,${overlayAlpha.toFixed(2)}) 55%, rgba(10,12,18,0.12) 100%)`
        : b.textPosition === "bottom_left" ||
            b.textPosition === "bottom_center" ||
            b.textPosition === "bottom_right"
          ? `linear-gradient(0deg, rgba(10,12,18,${strongAlpha.toFixed(2)}) 0%, rgba(10,12,18,${overlayAlpha.toFixed(2)}) 55%, rgba(10,12,18,0.12) 100%)`
          : b.textPosition === "center" || (!b.textPosition && b.align === "center")
            ? `rgba(10, 12, 18, ${overlayAlpha.toFixed(2)})`
            : !b.textPosition && b.align === "right"
              ? `linear-gradient(270deg, rgba(10,12,18,${strongAlpha.toFixed(2)}) 0%, rgba(10,12,18,${overlayAlpha.toFixed(2)}) 55%, rgba(10,12,18,0.12) 100%)`
              : `linear-gradient(90deg, rgba(10,12,18,${strongAlpha.toFixed(2)}) 0%, rgba(10,12,18,${overlayAlpha.toFixed(2)}) 55%, rgba(10,12,18,0.12) 100%)`;

    const ctaClasses = (() => {
      const shape = "rounded-full";
      switch (b.ctaStyle) {
        case "pill_light":
          return bgIsDark
            ? `${shape} bg-white text-slate-950 hover:bg-slate-100 shadow-sm`
            : `${shape} bg-slate-950 text-white hover:bg-slate-800 shadow-sm`;
        case "solid":
          return `${shape} text-white shadow-sm hover:opacity-95`;
        case "outline":
          return `${shape} border border-current/40 bg-white/15 backdrop-blur-xs hover:bg-white/25`;
        case "pill_dark":
        default:
          return bgIsDark
            ? `${shape} bg-white text-slate-950 hover:bg-slate-100 shadow-sm`
            : `${shape} bg-slate-950 text-white hover:bg-slate-800 shadow-sm`;
      }
    })();

    const ctaHref = b.ctaHref || "#catalog";
    const isExternal = /^https?:\/\//i.test(ctaHref);

    return (
      <div
        key={b.id}
        className={`group relative overflow-hidden flex ${verticalAlignClass} ${
          mobileBleed ? "rounded-b-2xl border-0" : `${cardRadius} border border-black/8 shadow-2xs`
        } ${heightClasses} ${animClass}`}
        style={{
          background: resolvedBg,
          color: resolvedText,
        }}
      >
        {/* Subtle decorative orbs only when using fallback theme palette */}
        {!hasImage && !hasExplicitBg ? (
          <>
            <div
              className="pointer-events-none absolute -right-12 -top-12 size-48 rounded-full opacity-20 blur-2xl"
              style={{ backgroundColor: themeAccent }}
            />
            <div
              className="pointer-events-none absolute right-8 -bottom-12 size-36 rounded-full opacity-15 blur-xl"
              style={{ backgroundColor: fallbackPalette.accent }}
            />
          </>
        ) : null}

        {hasImage ? (
          <>
            <img
              src={b.imageUrl}
              alt={b.title || "Store banner"}
              className={`absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.03] ${
                b.animation === "ken_burns" ? "animate-[pulse_7s_ease-in-out_infinite]" : ""
              }`}
            />
            <div className="absolute inset-0" style={{ background: scrimBg }} />
          </>
        ) : null}

        <div className={`relative z-10 flex flex-col max-w-[86%] sm:max-w-[72%] p-5 sm:p-8 ${alignClasses}`}>
          {b.badge ? (
            <span
              className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wider"
              style={{
                backgroundColor: bgIsDark ? "rgba(255,255,255,0.2)" : fallbackPalette.badgeBg,
                color: bgIsDark ? "#ffffff" : fallbackPalette.badgeText,
              }}
            >
              {b.badge}
            </span>
          ) : null}

          {b.title ? (
            <h3
              className={`sf-display mt-1.5 font-black tracking-tight leading-[1.12] ${
                tall ? "text-[21px] sm:text-[32px]" : "text-[16px] sm:text-[19px]"
              }`}
            >
              {b.title}
            </h3>
          ) : null}

          {b.subtitle ? (
            <p
              className={`mt-1.5 font-medium opacity-85 line-clamp-2 ${
                tall ? "text-[12.5px] sm:text-[14.5px]" : "text-[12px]"
              }`}
            >
              {b.subtitle}
            </p>
          ) : null}

          {b.ctaLabel ? (
            <a
              href={ctaHref}
              target={isExternal ? "_blank" : undefined}
              rel={isExternal ? "noopener noreferrer" : undefined}
              onClick={(e) => {
                if (!isExternal && onCtaClick) {
                  e.preventDefault();
                  onCtaClick(ctaHref);
                }
              }}
              style={b.ctaStyle === "solid" ? { backgroundColor: themeAccent } : undefined}
              className={`mt-4 inline-flex items-center gap-1.5 px-4.5 py-2 text-[12.5px] font-bold transition ${ctaClasses}`}
            >
              <span>{b.ctaLabel}</span>
              <ArrowRight size={14} />
            </a>
          ) : null}
        </div>
      </div>
    );
  }

  const visibleCountDesktop = Math.min(scrollCount, activeBanners.length);
  const carouselVisibleItems =
    resolvedLayout === "carousel"
      ? Array.from({ length: visibleCountDesktop }, (_, offset) => {
          const i = (slideIdx + offset) % activeBanners.length;
          return { banner: activeBanners[i], origIdx: i };
        })
      : [];

  return (
    <section aria-label="Promotional banners" className="space-y-3">
      {/* Mobile view: Smooth horizontal snap carousel or stacked single */}
      <div className="md:hidden">
        {resolvedLayout === "static" && resolvedStaticLayout === "single" ? (
          renderCard(activeBanners[0], 0, true, false)
        ) : (
          <div className="relative">
            <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 no-scrollbar">
              {activeBanners.map((b, idx) => (
                <div key={b.id} className="w-full shrink-0 snap-center">
                  {renderCard(b, idx, true, false)}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Desktop view */}
      <div className="hidden md:block space-y-3">
        {resolvedLayout === "carousel" ? (
          <div className="relative">
            <div
              className={`grid gap-4 ${
                visibleCountDesktop === 3
                  ? "grid-cols-3"
                  : visibleCountDesktop === 2
                    ? "grid-cols-2"
                    : "grid-cols-1"
              }`}
            >
              {carouselVisibleItems.map(({ banner, origIdx }) =>
                renderCard(banner, origIdx, visibleCountDesktop === 1, false),
              )}
            </div>

            {totalPages > 1 ? (
              <>
                {bannerShowArrows ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setSlideIdx((i) => (i - 1 + totalPages) % totalPages)}
                      aria-label="Previous banner"
                      className="absolute left-3 top-1/2 -translate-y-1/2 z-20 grid size-9 place-items-center rounded-full border border-slate-200/80 bg-white/95 text-slate-800 shadow-md hover:bg-white transition cursor-pointer"
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSlideIdx((i) => (i + 1) % totalPages)}
                      aria-label="Next banner"
                      className="absolute right-3 top-1/2 -translate-y-1/2 z-20 grid size-9 place-items-center rounded-full border border-slate-200/80 bg-white/95 text-slate-800 shadow-md hover:bg-white transition cursor-pointer"
                    >
                      <ChevronRight size={18} />
                    </button>
                  </>
                ) : null}
                {bannerShowDots ? (
                  <div className="mt-2.5 flex items-center justify-center gap-1.5">
                    {Array.from({ length: totalPages }, (_, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setSlideIdx(i)}
                        aria-label={`Banner slide ${i + 1}`}
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          slideIdx === i ? "w-6" : "w-1.5 bg-slate-300 dark:bg-slate-600"
                        }`}
                        style={slideIdx === i ? { backgroundColor: themeAccent } : undefined}
                      />
                    ))}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : resolvedStaticLayout === "single" ? (
          renderCard(activeBanners[0], 0, true, false)
        ) : resolvedStaticLayout === "grid_2" ? (
          <div className={`grid gap-4 ${activeBanners.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
            {activeBanners.slice(0, 4).map((b, idx) => renderCard(b, idx, true, false))}
          </div>
        ) : (
          /* Bento layout */
          <>
            <div className="grid grid-cols-12 gap-4 items-stretch">
              <div className={activeBanners.length > 1 ? "col-span-8" : "col-span-12"}>
                {renderCard(activeBanners[0], 0, true, false)}
              </div>
              {activeBanners.length > 1 ? (
                <div className="col-span-4 flex flex-col gap-4 justify-between">
                  {renderCard(activeBanners[1], 1, false, false)}
                  {activeBanners[2] ? renderCard(activeBanners[2], 2, false, false) : null}
                </div>
              ) : null}
            </div>
            {activeBanners.length > 3 ? (
              <div className="grid grid-cols-4 gap-4">
                {activeBanners.slice(3, 7).map((b, idx) => renderCard(b, idx + 3, false, false))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
