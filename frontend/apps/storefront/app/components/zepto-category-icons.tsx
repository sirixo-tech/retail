"use client";

import React from "react";

interface IconProps {
  size?: number;
  className?: string;
}

/**
 * Rich, multi-tone Zepto-style SVG category illustrations used when category
 * images are disabled or unavailable.
 */
export function ZeptoCategoryIcon({
  name,
  size = 48,
  className = "",
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  const n = name.toLowerCase();

  if (n.includes("fruit") || n.includes("veg") || n.includes("fresh") || n.includes("produce")) {
    return <FreshProduceIcon size={size} className={className} />;
  }
  if (n.includes("dairy") || n.includes("milk") || n.includes("bread") || n.includes("egg")) {
    return <DairyBreadIcon size={size} className={className} />;
  }
  if (n.includes("tea") || n.includes("coffee") || n.includes("cafe")) {
    return <CoffeeCafeIcon size={size} className={className} />;
  }
  if (n.includes("cool") || n.includes("cold") || n.includes("drik") || n.includes("soda") || n.includes("cola")) {
    return <CoolDrinksCanIcon size={size} className={className} />;
  }
  if (n.includes("beverage")) {
    return <BeveragesIcon size={size} className={className} />;
  }
  if (n.includes("drink") || n.includes("juice") || n.includes("water")) {
    return <DrinksBottleIcon size={size} className={className} />;
  }
  if (n.includes("snack") || n.includes("biscuit") || n.includes("sweet") || n.includes("chocolate") || n.includes("munch")) {
    return <SnacksIcon size={size} className={className} />;
  }
  if (n.includes("rice") || n.includes("atta") || n.includes("wheat") || n.includes("dal") || n.includes("masala") || n.includes("grain") || n.includes("grocery")) {
    return <StaplesIcon size={size} className={className} />;
  }
  if (n.includes("fashion") || n.includes("apparel") || n.includes("cloth") || n.includes("outerwear") || n.includes("shirt") || n.includes("wear")) {
    return <FashionIcon size={size} className={className} />;
  }
  if (n.includes("elec") || n.includes("mobile") || n.includes("gadget") || n.includes("phone")) {
    return <ElectronicsIcon size={size} className={className} />;
  }
  if (n.includes("pharma") || n.includes("health") || n.includes("med")) {
    return <PharmacyIcon size={size} className={className} />;
  }
  if (n.includes("kid") || n.includes("toy") || n.includes("baby")) {
    return <ToysBabyIcon size={size} className={className} />;
  }
  if (n.includes("home") || n.includes("clean") || n.includes("care") || n.includes("beauty")) {
    return <HomeCareIcon size={size} className={className} />;
  }
  if (n.includes("food") || n.includes("meal") || n.includes("kitchen") || n.includes("bakery")) {
    return <FoodKitchenIcon size={size} className={className} />;
  }
  return <GeneralBasketIcon size={size} className={className} />;
}

function GeneralBasketIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#FEF1E8" />
      <path d="M22 26L27 16H37L42 26" stroke="#C84A0A" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="14" y="25" width="36" height="8" rx="4" fill="#F26B21" />
      <path d="M17 33H47L44 48C43.6 50.2 41.7 51.8 39.5 51.8H24.5C22.3 51.8 20.4 50.2 20 48L17 33Z" fill="#C84A0A" />
      <rect x="24" y="38" width="3.5" height="9" rx="1.75" fill="#FED7AA" />
      <rect x="30.25" y="38" width="3.5" height="9" rx="1.75" fill="#FED7AA" />
      <rect x="36.5" y="38" width="3.5" height="9" rx="1.75" fill="#FED7AA" />
      <circle cx="45" cy="21" r="5" fill="#16A34A" />
      <path d="M43 21H47M45 19V23" stroke="white" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function FreshProduceIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#DCFCE7" />
      <path d="M33 21C33 17 36 14 40 14C40 18 37 21 33 21Z" fill="#16A34A" />
      <path d="M31 22C24 22 19 27.5 19 35C19 43 24.5 49 31 49C32.5 49 33.5 48.5 34.5 48.5C35.5 48.5 36.5 49 38 49C44.5 49 49 43 49 35C49 27.5 44 22 37 22C35 22 33 23 31 22Z" fill="#EF4444" />
      <ellipse cx="26" cy="31" rx="3" ry="5.5" transform="rotate(-15 26 31)" fill="#FCA5A5" opacity="0.7" />
      <path d="M32 16V23" stroke="#78350F" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="20" cy="43" r="7" fill="#22C55E" />
      <path d="M17 42C19 40 21 40 23 42" stroke="#BBF7D0" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function BeveragesIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#E0F2FE" />
      <path d="M37 13L33 24" stroke="#F43F5E" strokeWidth="3" strokeLinecap="round" />
      <path d="M37 13L43 12" stroke="#F43F5E" strokeWidth="3" strokeLinecap="round" />
      <path d="M21 24H43L40 49C39.8 50.7 38.4 52 36.7 52H27.3C25.6 52 24.2 50.7 24 49L21 24Z" fill="#38BDF8" />
      <path d="M22 30H42L40 49C39.8 50.7 38.4 52 36.7 52H27.3C25.6 52 24.2 50.7 24 49L22 30Z" fill="#0284C7" />
      <rect x="19" y="21" width="26" height="4.5" rx="2.25" fill="#BAE6FD" />
      <circle cx="28" cy="38" r="2.2" fill="#E0F2FE" />
      <circle cx="35" cy="43" r="1.8" fill="#E0F2FE" />
      <circle cx="34" cy="35" r="1.5" fill="#E0F2FE" />
    </svg>
  );
}

function CoolDrinksCanIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#FEE2E2" />
      <path d="M24 16H40L43 21V46C43 48.8 40.8 51 38 51H26C23.2 51 21 48.8 21 46V21L24 16Z" fill="#EF4444" />
      <rect x="21" y="26" width="22" height="14" fill="#DC2626" />
      <path d="M27 36L37 29" stroke="#FEE2E2" strokeWidth="3" strokeLinecap="round" />
      <circle cx="28" cy="30" r="2" fill="#FEF08A" />
      <circle cx="36" cy="36" r="1.8" fill="#FEF08A" />
      <rect x="25" y="13" width="14" height="3.5" rx="1.75" fill="#94A3B8" />
    </svg>
  );
}

function DrinksBottleIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#FEF3C7" />
      <rect x="27" y="12" width="10" height="5" rx="2" fill="#EA580C" />
      <path d="M28 17H36V22L42 29V47C42 49.5 40 51.5 37.5 51.5H26.5C24 51.5 22 49.5 22 47V29L28 22V17Z" fill="#F97316" />
      <rect x="22" y="31" width="20" height="12" fill="#FFEDD5" />
      <circle cx="32" cy="37" r="4" fill="#EA580C" />
    </svg>
  );
}

function CoffeeCafeIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#FEF3C7" />
      <path d="M25 18C25 16 26.5 14.5 26.5 12.5" stroke="#D97706" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M32 18C32 16 33.5 14.5 33.5 12.5" stroke="#D97706" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M19 25H41V39C41 44.5 36.5 49 31 49H29C23.5 49 19 44.5 19 39V25Z" fill="#78350F" />
      <path d="M41 28H44.5C46.7 28 48.5 29.8 48.5 32V34.5C48.5 36.7 46.7 38.5 44.5 38.5H41" stroke="#78350F" strokeWidth="3" />
      <ellipse cx="30" cy="25" rx="11" ry="3" fill="#D97706" />
      <rect x="16" y="49" width="28" height="3.5" rx="1.75" fill="#B45309" />
    </svg>
  );
}

function DairyBreadIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#EFF6FF" />
      <path d="M19 24L24 16H36L41 24V50H19V24Z" fill="#FFFFFF" stroke="#3B82F6" strokeWidth="2.2" />
      <rect x="19" y="31" width="22" height="12" fill="#3B82F6" />
      <circle cx="30" cy="37" r="3.5" fill="white" />
      <ellipse cx="42" cy="44" rx="8" ry="6" fill="#FDE68A" stroke="#D97706" strokeWidth="2" />
    </svg>
  );
}

function SnacksIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#FFF1F2" />
      <rect x="18" y="17" width="22" height="30" rx="4" fill="#F43F5E" />
      <rect x="21" y="22" width="16" height="16" rx="2" fill="#FFE4E6" />
      <circle cx="29" cy="30" r="5" fill="#F59E0B" />
      <circle cx="43" cy="41" r="8" fill="#D97706" />
      <circle cx="41" cy="39" r="1.3" fill="#451A03" />
      <circle cx="45" cy="42" r="1.3" fill="#451A03" />
      <circle cx="40" cy="43" r="1.1" fill="#451A03" />
    </svg>
  );
}

function StaplesIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#FEF9C3" />
      <path d="M23 20C23 17.5 25 16 27.5 16H36.5C39 16 41 17.5 41 20L45 45C45.5 48 43.2 50.5 40.2 50.5H23.8C20.8 50.5 18.5 48 19 45L23 20Z" fill="#D97706" />
      <rect x="24" y="28" width="16" height="12" rx="3" fill="#FEF3C7" />
      <circle cx="32" cy="34" r="3" fill="#16A34A" />
      <path d="M25 20H39" stroke="#92400E" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

function FashionIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#FCE7F3" />
      <path d="M23 18L13 24L17 32L22 29V49H42V29L47 32L51 24L41 18L36 22C34 23.5 30 23.5 28 22L23 18Z" fill="#DB2777" />
      <path d="M27 18C28.5 21 35.5 21 37 18" stroke="#FCE7F3" strokeWidth="2.5" strokeLinecap="round" />
      <rect x="26" y="29" width="12" height="14" rx="2" fill="#F472B6" opacity="0.45" />
    </svg>
  );
}

function ElectronicsIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#EEF2FF" />
      <rect x="21" y="13" width="22" height="38" rx="4.5" fill="#312E81" />
      <rect x="23.5" y="17" width="17" height="29" rx="2" fill="#818CF8" />
      <circle cx="32" cy="48.5" r="1.4" fill="#C7D2FE" />
      <path d="M28 26L32 22L36 26M29 33H35" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PharmacyIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#ECFDF5" />
      <rect x="23" y="14" width="18" height="6" rx="2" fill="#059669" />
      <rect x="20" y="20" width="24" height="30" rx="5" fill="#10B981" />
      <rect x="26" y="27" width="12" height="16" rx="2" fill="white" />
      <path d="M32 31V39M28 35H36" stroke="#EF4444" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

function ToysBabyIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#F3E8FF" />
      <rect x="17" y="30" width="14" height="14" rx="3" fill="#8B5CF6" />
      <rect x="33" y="30" width="14" height="14" rx="3" fill="#EC4899" />
      <rect x="25" y="16" width="14" height="14" rx="3" fill="#F59E0B" />
      <circle cx="32" cy="23" r="2.5" fill="white" />
    </svg>
  );
}

function HomeCareIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#E0E7FF" />
      <path d="M16 32L32 17L48 32" stroke="#4F46E5" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 30V48H43V30" fill="#6366F1" />
      <rect x="28" y="36" width="8" height="12" rx="1.5" fill="#E0E7FF" />
    </svg>
  );
}

function FoodKitchenIcon({ size = 48, className = "" }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className}>
      <circle cx="32" cy="32" r="28" fill="#FFEDD5" />
      <circle cx="32" cy="34" r="15" fill="#FFFFFF" stroke="#EA580C" strokeWidth="2.5" />
      <circle cx="32" cy="34" r="10" fill="#FDBA74" />
      <circle cx="29" cy="32" r="2" fill="#DC2626" />
      <circle cx="35" cy="35" r="2" fill="#16A34A" />
      <circle cx="31" cy="38" r="1.8" fill="#D97706" />
    </svg>
  );
}
