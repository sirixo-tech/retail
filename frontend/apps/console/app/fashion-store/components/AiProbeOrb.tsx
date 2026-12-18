"use client";

import { motion } from "framer-motion";
import React from "react";

/**
 * Custom Animated AI Probe Sphere built purely with solid translucent vector rings.
 * Uses orbital scan nodes matching the reference imagery cleanly.
 */
export function AiProbeOrb({
  size = "md",
  tone = "opal",
  pulse = true,
}: {
  size?: "sm" | "md" | "lg" | "xl";
  tone?: "amber" | "opal";
  pulse?: boolean;
}) {
  const dims =
    size === "xl"
      ? "h-28 w-28"
      : size === "lg"
        ? "h-16 w-16"
        : size === "md"
          ? "h-11 w-11"
          : "h-9 w-9";

  const isAmber = tone === "amber";

  return (
    <div className={`relative inline-flex shrink-0 items-center justify-center ${dims}`}>
      {pulse && (
        <motion.span
          animate={{ scale: [1, 1.18, 1], opacity: [0.35, 0.12, 0.35] }}
          transition={{ repeat: Infinity, duration: 2.2, ease: "easeInOut" }}
          className={`absolute inset-0 rounded-full border-2 ${
            isAmber ? "border-[#ea580c]" : "border-[#f472b6]"
          }`}
        />
      )}

      <motion.svg
        viewBox="0 0 100 100"
        className="h-full w-full"
        animate={{ rotate: 360 }}
        transition={{ repeat: Infinity, duration: 14, ease: "linear" }}
      >
        {/* Solid Sphere Core */}
        <circle
          cx="50"
          cy="50"
          r="44"
          fill={isAmber ? "#ea580c" : "#f9a8d4"}
          fillOpacity={isAmber ? 1 : 0.35}
        />
        <circle
          cx="50"
          cy="50"
          r="35"
          fill={isAmber ? "#fb923c" : "#c4b5fd"}
          fillOpacity={isAmber ? 0.85 : 0.42}
        />
        <circle
          cx="44"
          cy="42"
          r="22"
          fill={isAmber ? "#fed7aa" : "#ffffff"}
          fillOpacity={isAmber ? 0.55 : 0.72}
        />

        {/* Glossy Highlight Arcs */}
        <path
          d="M 24 34 A 30 30 0 0 1 64 20"
          fill="none"
          stroke="#ffffff"
          strokeWidth="4"
          strokeLinecap="round"
          strokeOpacity="0.85"
        />
        <circle cx="72" cy="30" r="3.5" fill="#ffffff" fillOpacity="0.9" />
        <circle
          cx="34"
          cy="72"
          r="2.5"
          fill={isAmber ? "#fff7ed" : "#67e8f9"}
          fillOpacity="0.9"
        />

        {/* Orbital Wireframe Ellipse */}
        <ellipse
          cx="50"
          cy="50"
          rx="42"
          ry="18"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.8"
          strokeOpacity="0.7"
          transform="rotate(-24 50 50)"
        />
      </motion.svg>
    </div>
  );
}

/**
 * Clean 4-point node emblem for dark "Try On AI" pill button.
 */
export function FourPointEmblem({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 2L14.3 9.7L22 12L14.3 14.3L12 22L9.7 14.3L2 12L9.7 9.7L12 2Z" />
    </svg>
  );
}

/**
 * Apparel hanger emblem matching "Add to wardrobe" button & Wardrobe dock icon in References 2 & 3.
 */
export function HangerIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M12 7a2 2 0 1 0-2-2c0 .6.3 1.1.8 1.5L12 7.5V9" />
      <path d="M12 9 3.5 14.8A1.5 1.5 0 0 0 4.3 17.5h15.4a1.5 1.5 0 0 0 .8-2.7L12 9Z" />
    </svg>
  );
}

/**
 * Dimensional Illustrated Apparel Category Icons matching Reference Image 1 (clean layered vector shading, no CSS gradients).
 */
export function FashionCategoryArt({ name }: { name: string }) {
  const key = name.toLowerCase();
  if (key.includes("dress")) {
    return (
      <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
        {/* Shadow & Skirt Base */}
        <path
          d="M23 11L27 12L32 20L37 12L41 11L43 22L38 28L51 53C42 56 22 56 13 53L26 28L21 22L23 11Z"
          fill="#0d9488"
        />
        {/* Skirt & Bodice Highlights */}
        <path
          d="M24 12L27 12.5L32 21L37 12.5L40 12L41 22L36.5 28L47 51.5C39 54 25 54 17 51.5L27.5 28L23 22L24 12Z"
          fill="#2dd4bf"
        />
        {/* Pleat Depth Folds */}
        <path d="M32 30L25 53" stroke="#0f766e" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
        <path d="M32 30L39 53" stroke="#0f766e" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
        <path d="M32 30L32 54" stroke="#5eead4" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
        {/* Waist Belt Sash */}
        <rect x="25.5" y="26.5" width="13" height="3.2" rx="1.6" fill="#0f766e" />
        <rect x="26.5" y="27" width="11" height="1.5" rx="0.75" fill="#99f6e4" opacity="0.7" />
      </svg>
    );
  }
  if (key.includes("blazer") || key.includes("trench")) {
    return (
      <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
        {/* Sleeves & Coat Body */}
        <path
          d="M20 12L26 9H38L44 12L54 34L48 37L44 26V54H20V26L16 37L10 34L20 12Z"
          fill="#d4a74a"
        />
        <path
          d="M21 13L26.5 10.5H37.5L43 13L51 33L47 35L42.5 24V52.5H21.5V24L17 35L13 33L21 13Z"
          fill="#eab956"
        />
        {/* Notched Collar & Lapels */}
        <path d="M26.5 10.5L32 23L24 21L26.5 10.5Z" fill="#ca8a04" />
        <path d="M37.5 10.5L32 23L40 21L37.5 10.5Z" fill="#ca8a04" />
        {/* Double-Breasted Center Placket & Buttons */}
        <line x1="32" y1="22" x2="32" y2="52" stroke="#a16207" strokeWidth="1.4" />
        <circle cx="28.5" cy="26" r="1.4" fill="#451a03" />
        <circle cx="35.5" cy="26" r="1.4" fill="#451a03" />
        <circle cx="28.5" cy="39" r="1.4" fill="#451a03" />
        <circle cx="35.5" cy="39" r="1.4" fill="#451a03" />
        {/* Belted Waist */}
        <rect x="21" y="31" width="22" height="3.6" rx="1.4" fill="#a16207" />
        <rect x="29.5" y="30.6" width="5" height="4.4" rx="1" fill="#fde047" stroke="#78350f" strokeWidth="1" />
      </svg>
    );
  }
  if (key.includes("knit") || key.includes("scarf")) {
    return (
      <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
        {/* Back Scarf Tail */}
        <path d="M24 26H35V51H24V26Z" fill="#b91c1c" />
        {/* Knitted Neck Ring */}
        <ellipse cx="32" cy="18" rx="11" ry="8" fill="#dc2626" />
        <ellipse cx="32" cy="17.5" rx="8.5" ry="5.2" fill="#ef4444" />
        <ellipse cx="32" cy="17" rx="5.5" ry="2.8" fill="#991b1b" />
        {/* Front Knot & Drape */}
        <path d="M28 21C32 20 38 22 39 27V53H28V21Z" fill="#ef4444" />
        <path d="M26 20C30 19 36 22 35 28L25 27C24 23 25 21 26 20Z" fill="#b91c1c" />
        {/* Rib Texture Lines */}
        <line x1="30" y1="30" x2="37" y2="30" stroke="#fca5a5" strokeWidth="1.2" opacity="0.6" />
        <line x1="30" y1="36" x2="37" y2="36" stroke="#fca5a5" strokeWidth="1.2" opacity="0.6" />
        <line x1="30" y1="42" x2="37" y2="42" stroke="#fca5a5" strokeWidth="1.2" opacity="0.6" />
        {/* Fringe Tassels */}
        <path d="M25 51V55M29 53V57M32 53V57M35 53V57M38 53V57" stroke="#991b1b" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (key.includes("outer")) {
    return (
      <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
        {/* Back Glove Silhouette */}
        <path
          d="M27 16C27 13 31 13 31 16V26H33V14C33 11 37 11 37 14V26H39V16C39 13 43 13 43 16V28H45V20C45 17.5 48.5 17.5 48.5 20V38C48.5 45 43 49 36 49H30C25 49 23 44 23 39L19 33C17.5 31 20 28 22.5 30L27 34V16Z"
          fill="#059669"
        />
        {/* Front Glove Bright */}
        <path
          d="M25 18C25 15 29 15 29 18V29H31V15C31 12.5 35 12.5 35 15V29H37V17C37 14.5 41 14.5 41 17V30H43V22C43 19.5 46.5 19.5 46.5 22V41C46.5 47 41.5 51 35 51H29C23.5 51 21 46 21 41L16.5 35C15 33 17.5 30 20 32L25 36V18Z"
          fill="#10b981"
        />
        {/* Highlight Fingers */}
        <rect x="26.2" y="18" width="1.8" height="10" rx="0.9" fill="#6ee7b7" opacity="0.7" />
        <rect x="32.2" y="16" width="1.8" height="12" rx="0.9" fill="#6ee7b7" opacity="0.7" />
        <rect x="38.2" y="18" width="1.8" height="11" rx="0.9" fill="#6ee7b7" opacity="0.7" />
        {/* Ribbed Cuff Band */}
        <rect x="22.5" y="45" width="23" height="6.5" rx="2.5" fill="#047857" />
        <line x1="27" y1="45.5" x2="27" y2="51" stroke="#34d399" strokeWidth="1.2" opacity="0.6" />
        <line x1="33" y1="45.5" x2="33" y2="51" stroke="#34d399" strokeWidth="1.2" opacity="0.6" />
        <line x1="39" y1="45.5" x2="39" y2="51" stroke="#34d399" strokeWidth="1.2" opacity="0.6" />
      </svg>
    );
  }
  if (key.includes("jacket")) {
    return (
      <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
        <path
          d="M21 12L28 10H36L43 12L53 33L47 36L43 24V51H21V24L17 36L11 33L21 12Z"
          fill="#27272a"
        />
        <path d="M26 11L32 23L38 11H26Z" fill="#52525b" />
        <line x1="32" y1="22" x2="32" y2="51" stroke="#e4e4e7" strokeWidth="1.8" />
        <rect x="21" y="47" width="22" height="4" fill="#18181b" />
      </svg>
    );
  }
  if (key.includes("shoe")) {
    return (
      <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
        <path d="M18 16H34V34L50 39C53 40 54 44 52 46H16V16H18Z" fill="#27272a" />
        <path d="M16 46H52V50H30V48H22V50H16V46Z" fill="#09090b" />
        <rect x="22" y="21" width="6" height="10" rx="2" fill="#52525b" />
        <path d="M35 35C41 37 46 39 50 42" stroke="#71717a" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (key.includes("casual")) {
    return (
      <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
        <path d="M21 12L26 10C28 14 36 14 38 10L43 12L53 24L47 29L43 23V52H21V23L17 29L11 24L21 12Z" fill="#f97316" />
        <path d="M26 10C28 15 36 15 38 10" fill="none" stroke="#c2410c" strokeWidth="2.4" strokeLinecap="round" />
        <rect x="26" y="26" width="12" height="2" rx="1" fill="#fed7aa" opacity="0.8" />
      </svg>
    );
  }
  if (key.includes("accessor")) {
    return (
      <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
        <path d="M23 26V21C23 16 27 13 32 13C37 13 41 16 41 21V26" fill="none" stroke="#52525b" strokeWidth="3" />
        <rect x="14" y="25" width="36" height="26" rx="6" fill="#18181b" />
        <path d="M14 30C14 27 17 25 20 25H44C47 25 50 27 50 30V36L32 41L14 36V30Z" fill="#27272a" />
        <rect x="29" y="37" width="6" height="5" rx="1.2" fill="#facc15" />
      </svg>
    );
  }
  // Default Trousers / Denim Jeans
  return (
    <svg viewBox="0 0 64 64" className="h-10 w-10" aria-hidden>
      {/* Denim Jeans Base */}
      <path d="M18 11H46L50 53H38L32 30L26 53H14L18 11Z" fill="#1d4ed8" />
      <path d="M19 12H45L48.5 51.5H39L32 28L25 51.5H15.5L19 12Z" fill="#3b82f6" />
      {/* Waistband & Brass Button */}
      <rect x="18" y="11" width="28" height="5" rx="1" fill="#1e40af" />
      <circle cx="32" cy="13.5" r="1.5" fill="#facc15" />
      {/* Pockets & Fly Stitching */}
      <path d="M19 17C22 17 24 19 25 22" fill="none" stroke="#93c5fd" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M45 17C42 17 40 19 39 22" fill="none" stroke="#93c5fd" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="32" y1="16" x2="32" y2="27" stroke="#93c5fd" strokeWidth="1.3" />
      {/* Rolled Ankle Cuffs */}
      <rect x="14" y="49" width="12" height="4" rx="1" fill="#93c5fd" />
      <rect x="38" y="49" width="12" height="4" rx="1" fill="#93c5fd" />
    </svg>
  );
}
