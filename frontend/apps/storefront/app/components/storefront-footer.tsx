"use client";

import { useBrandConfig } from "@selfx/ui";
import { CheckCircle2, Mail, MessageSquare, Phone, Store } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { tStorefront } from "../lib/storefront-i18n";

export interface StorefrontSocialLinks {
  instagram?: string;
  facebook?: string;
  twitterX?: string;
  twitter?: string;
  youtube?: string;
  linkedin?: string;
  pinterest?: string;
  whatsappChannel?: string;
  whatsapp?: string;
  telegram?: string;
}

function normalizeExternalUrl(raw?: string, kind?: "whatsapp" | "default"): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (kind === "whatsapp") {
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length >= 7 && !trimmed.includes(".")) {
      return `https://wa.me/${digits}`;
    }
  }
  return `https://${trimmed}`;
}

interface SocialItem {
  id: string;
  label: string;
  href: string;
  iconBg: string;
  iconColor: string;
  svg: ReactNode;
}

export function buildConfiguredSocialLinks(social?: StorefrontSocialLinks | null): SocialItem[] {
  if (!social || typeof social !== "object") return [];
  const items: SocialItem[] = [];

  const ig = normalizeExternalUrl(social.instagram);
  if (ig) {
    items.push({
      id: "instagram",
      label: "Instagram",
      href: ig,
      iconBg: "#fdf2f8",
      iconColor: "#db2777",
      svg: (
        <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
          <path d="M7.8 2h8.4C19.4 2 22 4.6 22 7.8v8.4a5.8 5.8 0 0 1-5.8 5.8H7.8C4.6 22 2 19.4 2 16.2V7.8A5.8 5.8 0 0 1 7.8 2m-.2 2A3.6 3.6 0 0 0 4 7.6v8.8C4 18.39 5.61 20 7.6 20h8.8a3.6 3.6 0 0 0 3.6-3.6V7.6C20 5.61 18.39 4 16.4 4H7.6m9.65 1.5a1.25 1.25 0 0 1 1.25 1.25A1.25 1.25 0 0 1 17.25 8 1.25 1.25 0 0 1 16 6.75a1.25 1.25 0 0 1 1.25-1.25M12 7a5 5 0 0 1 5 5 5 5 0 0 1-5 5 5 5 0 0 1-5-5 5 5 0 0 1 5-5m0 2a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3Z" />
        </svg>
      ),
    });
  }

  const fb = normalizeExternalUrl(social.facebook);
  if (fb) {
    items.push({
      id: "facebook",
      label: "Facebook",
      href: fb,
      iconBg: "#eff6ff",
      iconColor: "#1877f2",
      svg: (
        <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
          <path d="M12 2.04c-5.5 0-10 4.49-10 10.02 0 5 3.66 9.15 8.44 9.9v-7H7.9v-2.9h2.54V9.85c0-2.51 1.49-3.89 3.78-3.89 1.09 0 2.23.19 2.23.19v2.47h-1.26c-1.24 0-1.63.77-1.63 1.56v1.88h2.78l-.45 2.9h-2.33v7a10 10 0 0 0 8.44-9.9c0-5.53-4.5-10.02-10-10.02Z" />
        </svg>
      ),
    });
  }

  const x = normalizeExternalUrl(social.twitterX || social.twitter);
  if (x) {
    items.push({
      id: "twitterX",
      label: "X (Twitter)",
      href: x,
      iconBg: "#f1f5f9",
      iconColor: "#0f172a",
      svg: (
        <svg viewBox="0 0 24 24" className="size-3.5 fill-current" aria-hidden="true">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      ),
    });
  }

  const yt = normalizeExternalUrl(social.youtube);
  if (yt) {
    items.push({
      id: "youtube",
      label: "YouTube",
      href: yt,
      iconBg: "#fef2f2",
      iconColor: "#dc2626",
      svg: (
        <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
          <path d="M10 15l5.19-3L10 9v6m11.56-7.83c.13.47.22 1.1.28 1.9.07.8.1 1.49.1 2.09L22 12c0 2.19-.16 3.8-.44 4.83-.25.9-.83 1.48-1.73 1.73-.47.13-1.33.22-2.65.28-1.3.07-2.49.1-3.59.1L12 19c-4.19 0-6.8-.16-7.83-.44-.9-.25-1.48-.83-1.73-1.73-.13-.47-.22-1.1-.28-1.9-.07-.8-.1-1.49-.1-2.09L2 12c0-2.19.16-3.8.44-4.83.25-.9.83-1.48 1.73-1.73.47-.13 1.33-.22 2.65-.28 1.3-.07 2.49-.1 3.59-.1L12 5c4.19 0 6.8.16 7.83.44.9.25 1.48.83 1.73 1.73Z" />
        </svg>
      ),
    });
  }

  const li = normalizeExternalUrl(social.linkedin);
  if (li) {
    items.push({
      id: "linkedin",
      label: "LinkedIn",
      href: li,
      iconBg: "#eff6ff",
      iconColor: "#0a66c2",
      svg: (
        <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
          <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77Z" />
        </svg>
      ),
    });
  }

  const pin = normalizeExternalUrl(social.pinterest);
  if (pin) {
    items.push({
      id: "pinterest",
      label: "Pinterest",
      href: pin,
      iconBg: "#fef2f2",
      iconColor: "#e60023",
      svg: (
        <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
          <path d="M9.04 21.54c.96.29 1.93.46 2.96.46a10 10 0 0 0 10-10A10 10 0 0 0 12 2 10 10 0 0 0 2 12c0 4.25 2.67 7.9 6.44 9.34-.09-.78-.18-2.07 0-2.96l1.15-4.94s-.29-.58-.29-1.5c0-1.38.86-2.41 1.84-2.41.86 0 1.26.63 1.26 1.44 0 .86-.57 2.09-.86 3.27-.17.98.52 1.84 1.52 1.84 1.78 0 3.16-1.9 3.16-4.58 0-2.4-1.72-4.04-4.19-4.04-2.82 0-4.48 2.1-4.48 4.31 0 .86.28 1.73.74 2.3.09.06.09.14.06.29l-.29 1.09c0 .17-.11.23-.28.11-1.28-.56-2.02-2.38-2.02-3.85 0-3.16 2.24-6.03 6.56-6.03 3.44 0 6.12 2.47 6.12 5.75 0 3.44-2.13 6.2-5.18 6.2-.97 0-1.92-.52-2.26-1.13l-.67 2.37c-.23.86-.86 2.01-1.29 2.7z" />
        </svg>
      ),
    });
  }

  const wa = normalizeExternalUrl(social.whatsappChannel || social.whatsapp, "whatsapp");
  if (wa) {
    items.push({
      id: "whatsappChannel",
      label: "WhatsApp",
      href: wa,
      iconBg: "#ecfdf5",
      iconColor: "#16a34a",
      svg: (
        <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
          <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2m5.81 14.02c-.24.68-1.42 1.3-1.95 1.39-.5.08-1.13.11-1.82-.11-.42-.14-.96-.31-1.65-.61-2.91-1.26-4.81-4.19-4.96-4.38-.15-.2-1.19-1.58-1.19-3.02 0-1.44.75-2.14 1.02-2.43.27-.29.59-.37.78-.37h.56c.18 0 .42-.07.66.5.24.59.83 2.02.9 2.17.07.15.12.32.02.52-.1.2-.15.32-.29.49-.15.17-.31.38-.44.51-.15.15-.3.31-.13.61.17.3.77 1.27 1.65 2.06 1.13 1.01 2.09 1.32 2.39 1.47.3.15.47.12.64-.08.17-.2.74-.86.94-1.15.2-.29.39-.24.66-.14.27.1 1.71.81 2 .95.3.15.5.22.57.34.07.12.07.7-.17 1.38Z" />
        </svg>
      ),
    });
  }

  const tg = normalizeExternalUrl(social.telegram);
  if (tg) {
    items.push({
      id: "telegram",
      label: "Telegram",
      href: tg,
      iconBg: "#f0f9ff",
      iconColor: "#0284c7",
      svg: (
        <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
          <path d="M9.78 18.65l.28-4.23 7.68-6.92c.34-.31-.07-.46-.52-.19L7.74 13.3 3.64 12c-.88-.25-.89-.86.2-1.3l15.97-6.16c.73-.33 1.43.18 1.15 1.3l-2.72 12.81c-.19.91-.74 1.13-1.5.71L12.6 16.3l-1.99 1.93c-.23.23-.42.42-.83.42z" />
        </svg>
      ),
    });
  }

  return items;
}

function SocialIconsStrip({
  items,
  align = "left",
}: {
  items: SocialItem[];
  align?: "left" | "center";
}) {
  if (items.length === 0) return null;
  return (
    <div
      className={`flex flex-wrap items-center gap-2 ${
        align === "center" ? "justify-center" : "justify-start"
      }`}
    >
      {items.map((item) => (
        <a
          key={item.id}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={item.label}
          title={item.label}
          style={{ backgroundColor: item.iconBg, color: item.iconColor }}
          className="grid size-9 place-items-center rounded-full shadow-2xs ring-1 ring-black/10 transition hover:scale-105"
        >
          {item.svg}
        </a>
      ))}
    </div>
  );
}

export interface StorefrontFooterProps {
  onlineSettings?: Record<string, any> | null;
  brandConfig?: { powered_by_visible?: boolean | null; app_name?: string | null } | null;
  themeVariant: "default" | "technova" | "freshmart" | "littlejoy";
  displayStoreName: string;
  logoUrl?: string;
  brandPrimaryColor: string;
  storeAddress?: string;
  hours?: string | null;
  darkMode: boolean;
  containerWidthClass?: string;
  selectedLanguage?: string;
  newsletterEmail: string;
  setNewsletterEmail: (v: string) => void;
  onSubscribeNewsletter: () => void;
  newsletterSubscribed: boolean;
  onOpenSupport: () => void;
  onOpenPolicy: (kind: "refund" | "privacy" | "terms") => void;
}

export function StorefrontFooter({
  onlineSettings,
  brandConfig,
  themeVariant,
  displayStoreName,
  logoUrl,
  brandPrimaryColor,
  storeAddress,
  hours,
  darkMode,
  containerWidthClass = "max-w-[1280px]",
  selectedLanguage = "en",
  newsletterEmail,
  setNewsletterEmail,
  onSubscribeNewsletter,
  newsletterSubscribed,
  onOpenSupport,
  onOpenPolicy,
}: StorefrontFooterProps) {
  const globalBrand = useBrandConfig();
  const tf = (onlineSettings?.topbarFooter ?? {}) as Record<string, any>;
  // Strictly hide footer across ALL 4 themes when showFooter === false
  if (tf.showFooter === false) return null;

  const whiteLabelPoweredByHidden =
    brandConfig?.powered_by_visible === false ||
    (onlineSettings as any)?.brand_config?.powered_by_visible === false ||
    globalBrand.powered_by_visible === false;
  const showPoweredBy = !whiteLabelPoweredByHidden && tf.showPoweredBy !== false;

  const contact = (onlineSettings?.contact ?? {}) as Record<string, any>;
  const socialRaw = (onlineSettings?.social ?? onlineSettings?.socialLinks ?? null) as StorefrontSocialLinks | null;
  const configuredSocials = buildConfiguredSocialLinks(socialRaw);

  const customBg = typeof tf.footerBgColor === "string" && tf.footerBgColor.trim() ? tf.footerBgColor.trim() : "";
  const customText = typeof tf.footerTextColor === "string" && tf.footerTextColor.trim() ? tf.footerTextColor.trim() : "";

  // Theme-aware defaults if merchant hasn't explicitly overridden footer colors (or left blank/default #ffffff on dark/themed sites)
  const isDefaultWhite = customBg.toLowerCase() === "#ffffff" || !customBg;
  const resolvedBg = (() => {
    if (customBg && !isDefaultWhite) return customBg;
    if (darkMode) return "#111622";
    if (themeVariant === "technova") return "#0f172a";
    if (themeVariant === "freshmart") return "#14532d";
    if (themeVariant === "littlejoy") return "#7c5cfa";
    return customBg || "#f8f9fc";
  })();

  const resolvedText = (() => {
    if (customText && customBg && !isDefaultWhite) return customText;
    if (darkMode) return "#cbd5e1";
    if (themeVariant === "technova") return "#cbd5e1";
    if (themeVariant === "freshmart") return "#d1fae5";
    if (themeVariant === "littlejoy") return "#f3e8ff";
    return customText || "#475569";
  })();

  const footerLayout: "columns" | "centered" | "minimal" =
    tf.footerLayout === "centered" || tf.footerLayout === "minimal" ? tf.footerLayout : "columns";

  const aboutText =
    String(tf.footerAboutText || "").trim() ||
    String(onlineSettings?.branding?.brandTagline || "").trim() ||
    "Daily retail essentials delivered straight to your doorstep from our local store inventory.";

  const openingHours = String(contact.openingHoursText || hours || "").trim();
  const supportPhone = String(contact.supportPhone || "").trim();
  const supportEmail = String(contact.supportEmail || "").trim();
  const addressText = String(contact.storeAddress || storeAddress || "").trim();

  const paymentBadges = String(
    tf.paymentBadgesText || "UPI, Visa / MasterCard, Razorpay, Cash on Delivery",
  )
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean);

  const showWavyTop = themeVariant === "littlejoy" && !darkMode && resolvedBg.toLowerCase() === "#7c5cfa";

  return (
    <div className="mt-14">
      {showWavyTop ? (
        <svg viewBox="0 0 1440 54" className="block w-full h-9 sm:h-12" preserveAspectRatio="none" aria-hidden="true">
          <path
            d="M0,28 C360,64 720,-8 1080,28 C1260,46 1380,34 1440,22 L1440,54 L0,54 Z"
            fill={resolvedBg}
          />
        </svg>
      ) : null}

      <footer
        data-sf-footer="true"
        className={`${showWavyTop ? "" : "border-t border-black/10 dark:border-white/10"} transition-colors`}
        style={{ backgroundColor: resolvedBg, color: resolvedText }}
      >
        <div className={`mx-auto ${containerWidthClass} px-4 sm:px-6 py-10`}>
          {footerLayout === "centered" ? (
            /* CENTERED LAYOUT */
            <div className="text-center space-y-6">
              <div className="flex flex-col items-center gap-2">
                {logoUrl ? (
                  <img src={logoUrl} alt={displayStoreName} className="h-9 w-auto max-w-[140px] object-contain" />
                ) : (
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-white shadow-2xs"
                    style={{ backgroundColor: brandPrimaryColor }}
                  >
                    <Store size={19} />
                  </div>
                )}
                <span className="font-bold text-base tracking-tight">{displayStoreName}</span>
              </div>

              <p className="text-xs max-w-lg mx-auto opacity-85 leading-relaxed">{aboutText}</p>

              {tf.showStoreTimingsInFooter !== false && openingHours ? (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-current/20 px-3 py-1 text-xs opacity-90">
                  <span className="font-semibold">Store Timings:</span>
                  <span>{openingHours}</span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs">
                {tf.showPhoneInFooter !== false && supportPhone ? (
                  <a href={`tel:${supportPhone}`} className="hover:underline font-medium inline-flex items-center gap-1">
                    <Phone size={13} className="opacity-75" />
                    <span>{supportPhone}</span>
                  </a>
                ) : null}
                {tf.showEmailInFooter !== false && supportEmail ? (
                  <a href={`mailto:${supportEmail}`} className="hover:underline font-medium inline-flex items-center gap-1">
                    <Mail size={13} className="opacity-75" />
                    <span>{supportEmail}</span>
                  </a>
                ) : null}
                {tf.showAddressInFooter !== false && addressText ? (
                  <span className="opacity-85">{addressText}</span>
                ) : null}
                {tf.showInquiryInFooter !== false ? (
                  <button
                    type="button"
                    onClick={onOpenSupport}
                    className="hover:underline font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <MessageSquare size={13} className="opacity-75" />
                    <span>{tStorefront(selectedLanguage, "helpCenter")}</span>
                  </button>
                ) : null}
                {tf.showOrderTrackingLink !== false ? (
                  <Link href="/track" className="hover:underline font-semibold">
                    {tStorefront(selectedLanguage, "trackOrder")} →
                  </Link>
                ) : null}
                <button type="button" onClick={() => onOpenPolicy("refund")} className="hover:underline opacity-85 hover:opacity-100 cursor-pointer">
                  Refund Policy
                </button>
                <button type="button" onClick={() => onOpenPolicy("privacy")} className="hover:underline opacity-85 hover:opacity-100 cursor-pointer">
                  Privacy Policy
                </button>
                <button type="button" onClick={() => onOpenPolicy("terms")} className="hover:underline opacity-85 hover:opacity-100 cursor-pointer">
                  Terms of Service
                </button>
              </div>

              <SocialIconsStrip items={configuredSocials} align="center" />

              {tf.showNewsletterInFooter !== false ? (
                <div className="pt-1 max-w-sm mx-auto">
                  <div className="text-xs font-semibold mb-1.5">
                    {tf.newsletterHeadline || "Subscribe for Exclusive Store Offers"}
                  </div>
                  {newsletterSubscribed ? (
                    <div className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-3 py-2 text-xs font-semibold text-emerald-500">
                      <CheckCircle2 size={14} className="shrink-0" />
                      <span>{tStorefront(selectedLanguage, "subscribed")}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <input
                        type="email"
                        value={newsletterEmail}
                        onChange={(e) => setNewsletterEmail(e.target.value)}
                        placeholder="Enter your email"
                        className="h-9 flex-1 rounded-xl border border-current/20 bg-white/95 px-3 text-xs text-slate-900 outline-none focus:bg-white"
                      />
                      <button
                        type="button"
                        onClick={onSubscribeNewsletter}
                        style={{ backgroundColor: brandPrimaryColor }}
                        className="h-9 rounded-xl px-3.5 text-xs font-semibold text-white hover:opacity-95 transition shrink-0 cursor-pointer"
                      >
                        {tStorefront(selectedLanguage, "subscribe")}
                      </button>
                    </div>
                  )}
                </div>
              ) : null}

              {tf.showPaymentIconsInFooter !== false && paymentBadges.length > 0 ? (
                <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                  {paymentBadges.map((badge) => (
                    <span
                      key={badge}
                      className="rounded-lg border border-current/20 bg-current/5 px-2.5 py-1 text-[11px] font-medium"
                    >
                      {badge}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : footerLayout === "minimal" ? (
            /* MINIMAL LAYOUT */
            <div className="space-y-5">
              <div className="flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {logoUrl ? (
                    <img src={logoUrl} alt={displayStoreName} className="h-8 w-auto max-w-[120px] object-contain" />
                  ) : (
                    <div
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-white shadow-2xs"
                      style={{ backgroundColor: brandPrimaryColor }}
                    >
                      <Store size={16} />
                    </div>
                  )}
                  <div>
                    <div className="font-bold text-sm tracking-tight">{displayStoreName}</div>
                    <p className="text-[11px] opacity-80 line-clamp-1">{aboutText}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
                  {tf.showPhoneInFooter !== false && supportPhone ? (
                    <a href={`tel:${supportPhone}`} className="hover:underline font-medium">
                      {supportPhone}
                    </a>
                  ) : null}
                  {tf.showEmailInFooter !== false && supportEmail ? (
                    <a href={`mailto:${supportEmail}`} className="hover:underline font-medium">
                      {supportEmail}
                    </a>
                  ) : null}
                  {tf.showOrderTrackingLink !== false ? (
                    <Link href="/track" className="hover:underline font-semibold">
                      {tStorefront(selectedLanguage, "trackOrder")}
                    </Link>
                  ) : null}
                  {tf.showInquiryInFooter !== false ? (
                    <button type="button" onClick={onOpenSupport} className="hover:underline font-medium cursor-pointer">
                      {tStorefront(selectedLanguage, "helpCenter")}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => onOpenPolicy("refund")} className="hover:underline opacity-85 cursor-pointer">
                    Refund Policy
                  </button>
                  <button type="button" onClick={() => onOpenPolicy("privacy")} className="hover:underline opacity-85 cursor-pointer">
                    Privacy
                  </button>
                  <button type="button" onClick={() => onOpenPolicy("terms")} className="hover:underline opacity-85 cursor-pointer">
                    Terms
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-current/15">
                <SocialIconsStrip items={configuredSocials} align="left" />

                {tf.showPaymentIconsInFooter !== false && paymentBadges.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-center sm:justify-end gap-1.5">
                    {paymentBadges.map((badge) => (
                      <span
                        key={badge}
                        className="rounded-md border border-current/20 bg-current/5 px-2 py-0.5 text-[10px] font-medium"
                      >
                        {badge}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            /* COLUMNS LAYOUT (Default) */
            <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
              <div className="md:col-span-2 space-y-3">
                <div className="flex items-center gap-2.5">
                  {logoUrl ? (
                    <img src={logoUrl} alt={displayStoreName} className="h-8 w-auto max-w-[130px] object-contain" />
                  ) : (
                    <div
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-white shadow-2xs"
                      style={{ backgroundColor: brandPrimaryColor }}
                    >
                      <Store size={16} />
                    </div>
                  )}
                  <span className="font-bold text-sm tracking-tight">{displayStoreName}</span>
                </div>
                <p className="text-xs opacity-85 leading-relaxed max-w-md">{aboutText}</p>
                {tf.showStoreTimingsInFooter !== false && openingHours ? (
                  <p className="text-xs opacity-85">
                    <span className="font-semibold">Opening Hours:</span> {openingHours}
                  </p>
                ) : null}

                <SocialIconsStrip items={configuredSocials} align="left" />

                {tf.showNewsletterInFooter !== false ? (
                  <div className="pt-2 max-w-sm">
                    <div className="text-xs font-semibold mb-1.5">
                      {tf.newsletterHeadline || "Subscribe for Exclusive Store Offers"}
                    </div>
                    {newsletterSubscribed ? (
                      <div className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-3 py-2 text-xs font-semibold text-emerald-500">
                        <CheckCircle2 size={14} className="shrink-0" />
                        <span>{tStorefront(selectedLanguage, "subscribed")}</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <input
                          type="email"
                          value={newsletterEmail}
                          onChange={(e) => setNewsletterEmail(e.target.value)}
                          placeholder="Enter your email address"
                          className="h-9 flex-1 rounded-xl border border-current/20 bg-white/95 px-3 text-xs text-slate-900 outline-none focus:bg-white"
                        />
                        <button
                          type="button"
                          onClick={onSubscribeNewsletter}
                          style={{ backgroundColor: brandPrimaryColor }}
                          className="h-9 rounded-xl px-3.5 text-xs font-semibold text-white hover:opacity-95 transition shrink-0 cursor-pointer"
                        >
                          {tStorefront(selectedLanguage, "subscribe")}
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider mb-3">
                  {tf.supportSectionTitle || "Customer Support"}
                </h4>
                <ul className="space-y-2 text-xs opacity-85">
                  {tf.showPhoneInFooter !== false && supportPhone ? (
                    <li>
                      Phone:{" "}
                      <a href={`tel:${supportPhone}`} className="hover:underline font-medium">
                        {supportPhone}
                      </a>
                    </li>
                  ) : null}
                  {tf.showEmailInFooter !== false && supportEmail ? (
                    <li>
                      Email:{" "}
                      <a href={`mailto:${supportEmail}`} className="hover:underline font-medium">
                        {supportEmail}
                      </a>
                    </li>
                  ) : null}
                  {tf.showAddressInFooter !== false && addressText ? (
                    <li>
                      Address: <span>{addressText}</span>
                    </li>
                  ) : null}
                  {tf.showInquiryInFooter !== false ? (
                    <li>
                      <button
                        type="button"
                        onClick={onOpenSupport}
                        className="hover:underline font-semibold cursor-pointer"
                      >
                        {tStorefront(selectedLanguage, "helpCenter")} &amp; FAQs
                      </button>
                    </li>
                  ) : null}
                  {tf.showOrderTrackingLink !== false ? (
                    <li>
                      <Link href="/track" className="hover:underline font-semibold">
                        {tStorefront(selectedLanguage, "trackOrder")} →
                      </Link>
                    </li>
                  ) : null}
                </ul>
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider mb-3">
                  {tf.policiesSectionTitle || "Policies & Legal"}
                </h4>
                <ul className="space-y-2 text-xs opacity-85 mb-3">
                  <li>
                    <button type="button" onClick={() => onOpenPolicy("refund")} className="hover:underline text-left cursor-pointer">
                      Refund &amp; Cancellation Policy
                    </button>
                  </li>
                  <li>
                    <button type="button" onClick={() => onOpenPolicy("privacy")} className="hover:underline text-left cursor-pointer">
                      Privacy Policy
                    </button>
                  </li>
                  <li>
                    <button type="button" onClick={() => onOpenPolicy("terms")} className="hover:underline text-left cursor-pointer">
                      Terms &amp; Conditions
                    </button>
                  </li>
                </ul>

                {tf.showPaymentIconsInFooter !== false && paymentBadges.length > 0 ? (
                  <div className="mt-4 flex flex-wrap items-center gap-1.5">
                    {paymentBadges.map((badge) => (
                      <span
                        key={badge}
                        className="rounded border border-current/20 bg-current/5 px-2 py-0.5 text-[10px] font-semibold"
                      >
                        {badge}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {/* Bottom Copyright & Powered-by line */}
          <div className="mt-8 pt-6 border-t border-current/15 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs opacity-80">
            <p>
              {tf.footerCopyrightText ||
                `© ${new Date().getFullYear()} ${displayStoreName}. All rights reserved.`}
            </p>
            {showPoweredBy ? (
              <p className="text-[11px]">
                {tf.poweredByText || "Powered by Selfx Retail Enterprise Engine"}
              </p>
            ) : null}
          </div>
        </div>
      </footer>
    </div>
  );
}
