"use client";

import React from "react";

/**
 * Custom editorial duotone illustrations for Section 2 (Floating Stats Bar)
 * styled cleanly with crisp ink strokes and restrained brand accent fills.
 */
export function EditorialStatIllustration({
  name,
  accent = "#ea580c",
}: {
  name: string;
  accent?: string;
}) {
  if (name === "map") {
    // Location Pin (Image 2 center icon)
    return (
      <svg viewBox="0 0 48 48" className="h-11 w-11 shrink-0" fill="none" aria-hidden="true">
        <ellipse cx="24" cy="43" rx="10" ry="2.5" fill="#e2e8f0" />
        <path
          d="M24 6C16.268 6 10 12.268 10 20C10 29.8 22.1 40.2 23.4 41.3C23.75 41.6 24.25 41.6 24.6 41.3C25.9 40.2 38 29.8 38 20C38 12.268 31.732 6 24 6Z"
          fill={accent}
          stroke="#1e293b"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <circle cx="24" cy="20" r="5.5" fill="#ffffff" stroke="#1e293b" strokeWidth="1.8" />
      </svg>
    );
  }

  if (name === "bag") {
    // Folded Retail Parcel / Order Bag (Image 2 right icon)
    return (
      <svg viewBox="0 0 48 48" className="h-11 w-11 shrink-0" fill="none" aria-hidden="true">
        <ellipse cx="24" cy="43" rx="13" ry="2.2" fill="#e2e8f0" />
        {/* Main bag body */}
        <path
          d="M13 13H35L38 40H10L13 13Z"
          fill="#ffffff"
          stroke="#1e293b"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        {/* Side fold depth */}
        <path
          d="M35 13L38 40L32 37L31 13H35Z"
          fill="#f1f5f9"
          stroke="#1e293b"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        {/* Top folded flap */}
        <path
          d="M14.5 9H33.5L35 13H13L14.5 9Z"
          fill="#f8fafc"
          stroke="#1e293b"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        {/* Accent seal sticker */}
        <rect
          x="21"
          y="10.5"
          width="6"
          height="7"
          rx="1.5"
          fill={accent}
          stroke="#1e293b"
          strokeWidth="1.5"
        />
      </svg>
    );
  }

  // Retail Storefront with Striped Awning (Image 2 left icon)
  return (
    <svg viewBox="0 0 48 48" className="h-11 w-11 shrink-0" fill="none" aria-hidden="true">
      <ellipse cx="24" cy="43" rx="15" ry="2.2" fill="#e2e8f0" />
      {/* Building base */}
      <rect
        x="10"
        y="21"
        width="28"
        height="19"
        rx="2"
        fill="#ffffff"
        stroke="#1e293b"
        strokeWidth="1.8"
      />
      {/* Store door */}
      <rect
        x="15"
        y="28"
        width="8"
        height="12"
        rx="1.2"
        fill="#f8fafc"
        stroke="#1e293b"
        strokeWidth="1.6"
      />
      {/* Store window */}
      <rect
        x="26"
        y="27"
        width="8"
        height="7"
        rx="1.2"
        fill="#f1f5f9"
        stroke="#1e293b"
        strokeWidth="1.6"
      />
      {/* Awning roof */}
      <path
        d="M8 18L11.5 10H36.5L40 18H8Z"
        fill={accent}
        stroke="#1e293b"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      {/* Awning stripes & scallops */}
      <path d="M16 10L14.5 18M24 10V18M32 10L33.5 18" stroke="#ffffff" strokeWidth="1.6" />
      <path
        d="M8 18C8 20.5 10 22 12 22C14 22 16 20.5 16 18C16 20.5 18 22 20 22C22 22 24 20.5 24 18C24 20.5 26 22 28 22C30 22 32 20.5 32 18C32 20.5 34 22 36 22C38 22 40 20.5 40 18"
        fill={accent}
        stroke="#1e293b"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Rich custom editorial illustrations for Section 3 (8 Feature Tiles + Center Phone Preview)
 * matching the crisp tactile icon style of Reference Image 3, tailored to retail operations.
 */
export function ShowcaseFeatureIllustration({
  name,
  accent = "#ea580c",
  size = "md",
}: {
  name: string;
  accent?: string;
  size?: "md" | "lg";
}) {
  const cls = size === "lg" ? "h-20 w-20 shrink-0" : "h-14 w-14 shrink-0";

  switch (name) {
    case "pos":
      // Offline POS Terminal with Thermal Receipt & Live Green Ready Dot
      return (
        <svg viewBox="0 0 64 64" className={cls} fill="none" aria-hidden="true">
          <ellipse cx="32" cy="56" rx="18" ry="3.5" fill="#e2e8f0" />
          {/* Receipt paper */}
          <path
            d="M22 10H42V26H22V10Z"
            fill="#ffffff"
            stroke="#334155"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M26 15H38M26 19H34" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" />
          {/* Terminal body */}
          <rect
            x="14"
            y="24"
            width="36"
            height="28"
            rx="6"
            fill="#1e293b"
          />
          {/* Screen */}
          <rect x="19" y="29" width="26" height="12" rx="2.5" fill="#f8fafc" />
          <path d="M23 35H34" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="40" cy="35" r="2.2" fill="#16a34a" />
          {/* Keypad dots */}
          <circle cx="22" cy="46" r="1.6" fill="#94a3b8" />
          <circle cx="28" cy="46" r="1.6" fill="#94a3b8" />
          <circle cx="34" cy="46" r="1.6" fill="#94a3b8" />
          <rect x="39" y="44.2" width="6" height="3.6" rx="1.5" fill={accent} />
        </svg>
      );

    case "warehouse":
      // 3D Isometric Warehouse Hub & Stacked Boxes
      return (
        <svg viewBox="0 0 64 64" className={cls} fill="none" aria-hidden="true">
          <ellipse cx="32" cy="56" rx="20" ry="3.5" fill="#e2e8f0" />
          {/* Isometric warehouse cube */}
          <path d="M32 10L52 21V45L32 54L12 45V21L32 10Z" fill="#f8fafc" stroke="#334155" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M32 10L52 21L32 31L12 21L32 10Z" fill="#e2e8f0" stroke="#334155" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M32 31V54L52 45V21L32 31Z" fill="#f1f5f9" stroke="#334155" strokeWidth="1.6" strokeLinejoin="round" />
          {/* Stacked orange parcel box inside bay */}
          <path d="M23 36L32 31.5L41 36V46L32 50.5L23 46V36Z" fill={accent} fillOpacity="0.92" stroke="#1e293b" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M23 36L32 40.5L41 36M32 40.5V50.5" stroke="#ffffff" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      );

    case "gst":
      // GST & Tally Ledger Invoice with Verified Green Shield
      return (
        <svg viewBox="0 0 64 64" className={cls} fill="none" aria-hidden="true">
          <ellipse cx="30" cy="56" rx="16" ry="3" fill="#e2e8f0" />
          {/* Document sheet */}
          <rect x="14" y="10" width="30" height="40" rx="5" fill="#ffffff" stroke="#334155" strokeWidth="1.8" />
          <rect x="20" y="17" width="14" height="4" rx="1.5" fill={accent} />
          <path d="M20 26H38M20 32H36M20 38H30" stroke="#cbd5e1" strokeWidth="2.2" strokeLinecap="round" />
          {/* Verified green badge */}
          <circle cx="44" cy="42" r="10" fill="#16a34a" stroke="#ffffff" strokeWidth="2.5" />
          <path d="M40 42L43 45L48.5 39" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case "loyalty":
      // Customer Loyalty & Store Wallet Rewards Card
      return (
        <svg viewBox="0 0 64 64" className={cls} fill="none" aria-hidden="true">
          <ellipse cx="32" cy="56" rx="17" ry="3" fill="#e2e8f0" />
          {/* Rewards card */}
          <rect x="13" y="14" width="38" height="34" rx="6" fill={accent} stroke="#1e293b" strokeWidth="1.8" />
          <rect x="13" y="21" width="38" height="6" fill="#1e293b" opacity="0.2" />
          {/* Star emblem */}
          <rect x="20" y="31" width="16" height="10" rx="2.5" fill="#ffffff" />
          <path d="M23.5 36H32.5" stroke="#334155" strokeWidth="1.8" strokeLinecap="round" />
          {/* Gold reward badge */}
          <circle cx="45" cy="44" r="8" fill="#f59e0b" stroke="#ffffff" strokeWidth="2.2" />
          <path
            d="M45 39.8L46.4 42.6L49.5 43L47.2 45.1L47.8 48.2L45 46.7L42.2 48.2L42.8 45.1L40.5 43L43.6 42.6L45 39.8Z"
            fill="#ffffff"
          />
        </svg>
      );

    case "storefront":
      // Omnichannel Online Storefront Awning & Bag
      return (
        <svg viewBox="0 0 64 64" className={cls} fill="none" aria-hidden="true">
          <ellipse cx="32" cy="56" rx="18" ry="3" fill="#e2e8f0" />
          {/* Browser / storefront card */}
          <rect x="12" y="14" width="40" height="36" rx="6" fill="#ffffff" stroke="#334155" strokeWidth="1.8" />
          {/* Awning top bar */}
          <path d="M12 20C12 16.686 14.686 14 18 14H46C49.314 14 52 16.686 52 20V25H12V20Z" fill={accent} />
          <circle cx="18" cy="19.5" r="1.6" fill="#ffffff" />
          <circle cx="23.5" cy="19.5" r="1.6" fill="#ffffff" opacity="0.7" />
          {/* Mini product cards inside */}
          <rect x="17" y="30" width="13" height="14" rx="3" fill="#f1f5f9" stroke="#cbd5e1" strokeWidth="1.2" />
          <rect x="34" y="30" width="13" height="14" rx="3" fill="#f1f5f9" stroke="#cbd5e1" strokeWidth="1.2" />
          <circle cx="23.5" cy="36" r="3" fill={accent} opacity="0.85" />
          <circle cx="40.5" cy="36" r="3" fill="#16a34a" opacity="0.85" />
        </svg>
      );

    case "delivery":
      // Driver PWA Delivery Scooter & Live Route Pin
      return (
        <svg viewBox="0 0 64 64" className={cls} fill="none" aria-hidden="true">
          <ellipse cx="32" cy="55" rx="20" ry="3" fill="#e2e8f0" />
          {/* Delivery box on rack */}
          <rect x="12" y="24" width="15" height="13" rx="3" fill={accent} stroke="#1e293b" strokeWidth="1.7" />
          {/* Scooter body */}
          <path
            d="M15 39H36L42 25H48L45 39H49C51.5 39 53 41 53 43.5V45H14V41C14 39.9 14.4 39 15 39Z"
            fill="#1e293b"
          />
          {/* Wheels */}
          <circle cx="20" cy="46" r="5.5" fill="#ffffff" stroke="#1e293b" strokeWidth="2.4" />
          <circle cx="46" cy="46" r="5.5" fill="#ffffff" stroke="#1e293b" strokeWidth="2.4" />
          {/* Live GPS Pin above */}
          <circle cx="44" cy="15" r="6" fill="#16a34a" stroke="#ffffff" strokeWidth="2" />
          <circle cx="44" cy="15" r="2" fill="#ffffff" />
        </svg>
      );

    case "hrm":
      // HRM & Shifts Calendar + Clock (Inspired by Image 3's crisp Calendar+Clock)
      return (
        <svg viewBox="0 0 64 64" className={cls} fill="none" aria-hidden="true">
          <ellipse cx="32" cy="56" rx="18" ry="3" fill="#e2e8f0" />
          {/* Calendar base */}
          <rect x="14" y="14" width="36" height="36" rx="6" fill="#ffffff" stroke="#334155" strokeWidth="1.8" />
          <path d="M14 20C14 16.686 16.686 14 20 14H44C47.314 14 50 16.686 50 20V25H14V20Z" fill={accent} />
          {/* Rings */}
          <rect x="22" y="10" width="3.5" height="8" rx="1.75" fill="#334155" />
          <rect x="38.5" y="10" width="3.5" height="8" rx="1.75" fill="#334155" />
          {/* Grid squares */}
          <rect x="20" y="30" width="5" height="4" rx="1" fill="#e2e8f0" />
          <rect x="29.5" y="30" width="5" height="4" rx="1" fill="#e2e8f0" />
          <rect x="39" y="30" width="5" height="4" rx="1" fill="#e2e8f0" />
          <rect x="20" y="38" width="5" height="4" rx="1" fill="#e2e8f0" />
          <rect x="29.5" y="38" width="5" height="4" rx="1" fill={accent} opacity="0.3" />
          {/* Shift clock badge */}
          <circle cx="19" cy="44" r="9.5" fill="#ffffff" stroke={accent} strokeWidth="2.4" />
          <path d="M19 39.5V44L22.5 46" stroke="#1e293b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case "procurement":
    default:
      // Supplier PO Clipboard & Price Tag
      return (
        <svg viewBox="0 0 64 64" className={cls} fill="none" aria-hidden="true">
          <ellipse cx="32" cy="56" rx="17" ry="3" fill="#e2e8f0" />
          {/* Clipboard */}
          <rect x="15" y="13" width="32" height="39" rx="5" fill="#ffffff" stroke="#334155" strokeWidth="1.8" />
          <rect x="24" y="9" width="14" height="7" rx="2.5" fill="#1e293b" />
          <path d="M22 24H40M22 31H38M22 38H32" stroke="#cbd5e1" strokeWidth="2.2" strokeLinecap="round" />
          {/* Accent tag badge */}
          <path
            d="M36 33H46L52 40L44 48L36 40V33Z"
            fill="#2563eb"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="41.5" cy="38.5" r="1.6" fill="#ffffff" />
        </svg>
      );
  }
}
