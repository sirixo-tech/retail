"use client";

import type { CSSProperties } from "react";
import React from "react";

interface LineIconProps {
  size?: number;
  strokeColor: string;
  className?: string;
}

export type TazaPastelTone = "butter" | "mint" | "blush" | "linen";

const TAZA_PASTEL_TOKENS: Record<
  TazaPastelTone,
  { lightBg: string; darkBg: string }
> = {
  butter: {
    lightBg: "#FEF7DB",
    darkBg: "rgba(254, 247, 219, 0.12)",
  },
  mint: {
    lightBg: "#E6F6EE",
    darkBg: "rgba(230, 246, 238, 0.12)",
  },
  blush: {
    lightBg: "#FDECE4",
    darkBg: "rgba(253, 236, 228, 0.12)",
  },
  linen: {
    lightBg: "#EFECE6",
    darkBg: "rgba(239, 236, 230, 0.10)",
  },
};

const TAZA_FALLBACK_ORDER: TazaPastelTone[] = [
  "butter",
  "mint",
  "blush",
  "linen",
];

function resolveCategoryKey(name: string): string {
  const n = name.toLowerCase().trim();
  if (!n || n === "all" || n === "all categories") return "all";
  if (
    n.includes("fruit") ||
    n.includes("veg") ||
    n.includes("fresh") ||
    n.includes("produce") ||
    n.includes("organic") ||
    n.includes("salad")
  ) {
    return "produce";
  }
  if (
    n.includes("bakery") ||
    n.includes("bread") ||
    n.includes("cake") ||
    n.includes("bun") ||
    n.includes("pastry") ||
    n.includes("croissant")
  ) {
    return "bakery";
  }
  if (
    n.includes("dairy") ||
    n.includes("milk") ||
    n.includes("egg") ||
    n.includes("curd") ||
    n.includes("paneer") ||
    n.includes("cheese") ||
    n.includes("butter") ||
    n.includes("yogurt")
  ) {
    return "dairy";
  }
  if (
    n.includes("oil") ||
    n.includes("masala") ||
    n.includes("spice") ||
    n.includes("ghee") ||
    n.includes("sauce") ||
    n.includes("pickle") ||
    n.includes("condiment")
  ) {
    return "oil_masala";
  }
  if (
    n.includes("atta") ||
    n.includes("rice") ||
    n.includes("grain") ||
    n.includes("wheat") ||
    n.includes("dal") ||
    n.includes("pulse") ||
    n.includes("flour") ||
    n.includes("staple") ||
    n.includes("grocery") ||
    n.includes("dry fruit")
  ) {
    return "grains";
  }
  if (
    n.includes("tea") ||
    n.includes("coffee") ||
    n.includes("cafe") ||
    n.includes("brew") ||
    n.includes("roast")
  ) {
    return "tea_coffee";
  }
  if (
    n.includes("cold") ||
    n.includes("cool") ||
    n.includes("drink") ||
    n.includes("drik") ||
    n.includes("juice") ||
    n.includes("soda") ||
    n.includes("cola") ||
    n.includes("beverage") ||
    n.includes("water") ||
    n.includes("shake")
  ) {
    return "cold_drinks";
  }
  if (
    n.includes("biscuit") ||
    n.includes("snack") ||
    n.includes("cookie") ||
    n.includes("chip") ||
    n.includes("sweet") ||
    n.includes("chocolate") ||
    n.includes("munch") ||
    n.includes("namkeen") ||
    n.includes("candy")
  ) {
    return "snacks";
  }
  if (
    n.includes("oral") ||
    n.includes("tooth") ||
    n.includes("dental") ||
    n.includes("mouthwash")
  ) {
    return "oral_care";
  }
  if (
    n.includes("hair") ||
    n.includes("shampoo") ||
    n.includes("conditioner") ||
    n.includes("salon")
  ) {
    return "hair_care";
  }
  if (
    n.includes("bath") ||
    n.includes("body") ||
    n.includes("soap") ||
    n.includes("shower") ||
    n.includes("wash")
  ) {
    return "bath_body";
  }
  if (
    n.includes("skin") ||
    n.includes("personal") ||
    n.includes("beauty") ||
    n.includes("cosmetic") ||
    n.includes("makeup") ||
    n.includes("groom") ||
    n.includes("perfume") ||
    n.includes("lotion") ||
    n.includes("cream")
  ) {
    return "skin_care";
  }
  if (
    n.includes("tissue") ||
    n.includes("foil") ||
    n.includes("paper") ||
    n.includes("wrap") ||
    n.includes("napkin") ||
    n.includes("stationery") ||
    n.includes("book")
  ) {
    return "tissues_foil";
  }
  if (
    n.includes("pet") ||
    n.includes("dog") ||
    n.includes("cat") ||
    n.includes("puppy")
  ) {
    return "pet_care";
  }
  if (
    n.includes("pharma") ||
    n.includes("health") ||
    n.includes("med") ||
    n.includes("wellness") ||
    n.includes("vitamin") ||
    n.includes("first aid")
  ) {
    return "pharmacy";
  }
  if (
    n.includes("elec") ||
    n.includes("mobile") ||
    n.includes("gadget") ||
    n.includes("phone") ||
    n.includes("audio") ||
    n.includes("tech") ||
    n.includes("appliance") ||
    n.includes("laptop")
  ) {
    return "electronics";
  }
  if (
    n.includes("fashion") ||
    n.includes("apparel") ||
    n.includes("cloth") ||
    n.includes("outerwear") ||
    n.includes("shirt") ||
    n.includes("wear") ||
    n.includes("garment") ||
    n.includes("footwear") ||
    n.includes("shoe")
  ) {
    return "fashion";
  }
  if (
    n.includes("baby") ||
    n.includes("kid") ||
    n.includes("toy") ||
    n.includes("diaper") ||
    n.includes("infant")
  ) {
    return "baby_kids";
  }
  if (
    n.includes("home") ||
    n.includes("clean") ||
    n.includes("detergent") ||
    n.includes("laundry") ||
    n.includes("household") ||
    n.includes("decor") ||
    n.includes("living")
  ) {
    return "home_cleaners";
  }
  if (
    n.includes("food") ||
    n.includes("meal") ||
    n.includes("kitchen") ||
    n.includes("frozen") ||
    n.includes("meat") ||
    n.includes("noodle") ||
    n.includes("pasta") ||
    n.includes("instant")
  ) {
    return "food_kitchen";
  }
  return "general";
}

function resolvePastelTone(name: string): TazaPastelTone {
  const key = resolveCategoryKey(name);
  switch (key) {
    case "oil_masala":
    case "bakery":
    case "dairy":
    case "grains":
    case "tissues_foil":
      return "butter";
    case "produce":
    case "tea_coffee":
    case "oral_care":
    case "pharmacy":
      return "mint";
    case "cold_drinks":
    case "skin_care":
    case "bath_body":
    case "pet_care":
    case "snacks":
    case "fashion":
    case "food_kitchen":
      return "blush";
    case "all":
    case "home_cleaners":
    case "hair_care":
    case "electronics":
    case "baby_kids":
      return "linen";
    default: {
      const normalized = name.toLowerCase().trim();
      if (!normalized || normalized === "general") return "linen";
      let hash = 0;
      for (let i = 0; i < normalized.length; i += 1) {
        hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
      }
      return TAZA_FALLBACK_ORDER[hash % TAZA_FALLBACK_ORDER.length];
    }
  }
}

/**
 * Returns Taza 4-pastel rounded-square tile styling (Butter, Mint, Blush, Linen)
 * with subtle warm border and deep espresso / warm alabaster stroke ink.
 */
export function getTazaCategoryTileStyle(
  name: string,
  darkMode: boolean,
): CSSProperties {
  const tone = resolvePastelTone(name);
  const token = TAZA_PASTEL_TOKENS[tone];
  return {
    backgroundColor: darkMode ? token.darkBg : token.lightBg,
    borderColor: darkMode
      ? "rgba(255, 255, 255, 0.08)"
      : "rgba(31, 23, 18, 0.06)",
    color: darkMode ? "#F5EFE8" : "#1F1712",
  };
}

/**
 * Unified Taza 24x24 1.75px espresso line-art category fallback icons used
 * whenever category images are disabled or unavailable.
 */
export function ZeptoCategoryIcon({
  name,
  size = 24,
  darkMode = false,
  color,
  className = "",
}: {
  name: string;
  size?: number;
  darkMode?: boolean;
  color?: string;
  className?: string;
}) {
  const strokeColor = color ?? (darkMode ? "#F5EFE8" : "#1F1712");
  const key = resolveCategoryKey(name);

  switch (key) {
    case "all":
      return <AllCategoriesIcon size={size} strokeColor={strokeColor} className={className} />;
    case "produce":
      return <FruitsVegIcon size={size} strokeColor={strokeColor} className={className} />;
    case "dairy":
      return <DairyEggsIcon size={size} strokeColor={strokeColor} className={className} />;
    case "bakery":
      return <BakeryBreadIcon size={size} strokeColor={strokeColor} className={className} />;
    case "grains":
      return <AttaRiceIcon size={size} strokeColor={strokeColor} className={className} />;
    case "oil_masala":
      return <OilMasalaIcon size={size} strokeColor={strokeColor} className={className} />;
    case "tea_coffee":
      return <TeaCoffeeIcon size={size} strokeColor={strokeColor} className={className} />;
    case "cold_drinks":
      return <ColdDrinksIcon size={size} strokeColor={strokeColor} className={className} />;
    case "snacks":
      return <BiscuitsSnacksIcon size={size} strokeColor={strokeColor} className={className} />;
    case "skin_care":
      return <SkinPersonalCareIcon size={size} strokeColor={strokeColor} className={className} />;
    case "bath_body":
      return <BathBodyIcon size={size} strokeColor={strokeColor} className={className} />;
    case "hair_care":
      return <HairCareIcon size={size} strokeColor={strokeColor} className={className} />;
    case "oral_care":
      return <OralCareIcon size={size} strokeColor={strokeColor} className={className} />;
    case "home_cleaners":
      return <HomeCleanersIcon size={size} strokeColor={strokeColor} className={className} />;
    case "tissues_foil":
      return <TissuesFoilIcon size={size} strokeColor={strokeColor} className={className} />;
    case "pet_care":
      return <PetCareIcon size={size} strokeColor={strokeColor} className={className} />;
    case "electronics":
      return <ElectronicsIcon size={size} strokeColor={strokeColor} className={className} />;
    case "fashion":
      return <FashionApparelIcon size={size} strokeColor={strokeColor} className={className} />;
    case "pharmacy":
      return <PharmacyHealthIcon size={size} strokeColor={strokeColor} className={className} />;
    case "baby_kids":
      return <BabyKidsIcon size={size} strokeColor={strokeColor} className={className} />;
    case "food_kitchen":
      return <FoodKitchenIcon size={size} strokeColor={strokeColor} className={className} />;
    default:
      return <GeneralBasketIcon size={size} strokeColor={strokeColor} className={className} />;
  }
}

function SvgFrame({
  size = 24,
  strokeColor,
  className = "",
  children,
}: LineIconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={strokeColor}
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/* 1. All Categories — 2x2 rounded grid */
function AllCategoriesIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
    </SvgFrame>
  );
}

/* 2. Fruits & Vegetables — crisp leafy apple */
function FruitsVegIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M12 7.5c-3.5 0-6 2.5-6 6.2 0 3.7 2.2 6.8 4.4 6.8.7 0 1.2-.3 1.6-.3s.9.3 1.6.3c2.2 0 4.4-3.1 4.4-6.8 0-3.7-2.5-6.2-6-6.2Z" />
      <path d="M12 7.5V4.2" />
      <path d="M12.2 5.4c1.3-1.8 3.6-2 4.8-1.4-.3 1.8-1.8 3-4.3 2.8" />
    </SvgFrame>
  );
}

/* 3. Dairy & Eggs — milk carton + egg */
function DairyEggsIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M5.5 9.5L7.5 6V3.75h5V6l2 3.5v10.75a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V9.5Z" />
      <path d="M5.5 9.5h9" />
      <path d="M7.5 6h5" />
      <path d="M17.2 13.8c1.6 0 2.8 2.2 2.8 4.3a2.8 2.8 0 0 1-5.6 0c0-2.1 1.2-4.3 2.8-4.3Z" />
    </SvgFrame>
  );
}

/* 4. Bakery & Bread — artisan sliced loaf */
function BakeryBreadIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M5 10.2C5 7.4 8.1 5.5 12 5.5s7 1.9 7 4.7c0 1-.5 1.8-1.3 2.3v6.25a1.5 1.5 0 0 1-1.5 1.5H7.8a1.5 1.5 0 0 1-1.5-1.5V12.5C5.5 12 5 11.2 5 10.2Z" />
      <path d="M9.2 9.5l1.3 2.2" />
      <path d="M13.5 9.5l1.3 2.2" />
    </SvgFrame>
  );
}

/* 5. Atta & Rice / Grains — wheat stalk & grain sack */
function AttaRiceIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M8.5 5.25h7l-1 2.25H9.5l-1-2.25Z" />
      <path d="M9.5 7.5c-2.6 1.5-4.2 4.6-4.2 8.2 0 2.4 1.6 4.05 4 4.05h5.4c2.4 0 4-1.65 4-4.05 0-3.6-1.6-6.7-4.2-8.2" />
      <path d="M12 11v5.5" />
      <path d="M12 13.5c-1.3-.3-2.1-1-2.2-2.1 1.2.1 2 .8 2.2 2.1Z" />
      <path d="M12 14.5c1.3-.3 2.1-1 2.2-2.1-1.2.1-2 .8-2.2 2.1Z" />
    </SvgFrame>
  );
}

/* 6. Oil & Masala — cooking oil bottle with droplet */
function OilMasalaIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M10 3.5h4v2.5h-4V3.5Z" />
      <path d="M10.2 6v2.2L7 11.4v7.35a1.75 1.75 0 0 0 1.75 1.75h6.5A1.75 1.75 0 0 0 17 18.75V11.4L13.8 8.2V6" />
      <path d="M12 12.2c1.2 1.4 1.9 2.3 1.9 3.3a1.9 1.9 0 0 1-3.8 0c0-1 .7-1.9 1.9-3.3Z" />
    </SvgFrame>
  );
}

/* 7. Tea & Coffee — steaming cup on saucer */
function TeaCoffeeIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M5 10h10.5v5.2a4.5 4.5 0 0 1-4.5 4.5H9.5A4.5 4.5 0 0 1 5 15.2V10Z" />
      <path d="M15.5 11.2h1.8a2.2 2.2 0 0 1 0 4.4h-1.8" />
      <path d="M4 20.25h13" />
      <path d="M8.5 6.8c0-.9.8-1.4.8-2.3" />
      <path d="M12 6.8c0-.9.8-1.4.8-2.3" />
    </SvgFrame>
  );
}

/* 8. Cold Drinks & Juices — chilled glass with straw */
function ColdDrinksIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M14.5 3.5L13 8.5" />
      <path d="M14.5 3.5h3" />
      <path d="M6.5 8.5h11l-1.35 10.6a1.75 1.75 0 0 1-1.74 1.55H9.59a1.75 1.75 0 0 1-1.74-1.55L6.5 8.5Z" />
      <path d="M5.5 8.5h13" />
      <path d="M7.3 13.2h9.4" />
    </SvgFrame>
  );
}

/* 9. Biscuits & Snacks — crisp cookie with bite & chips */
function BiscuitsSnacksIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5 3.2 3.2 0 0 1-3.1-2.5 3.2 3.2 0 0 1-2.9-2.9A3.2 3.2 0 0 1 12 3.5Z" />
      <path d="M8.5 10.5h.01" />
      <path d="M10.5 15h.01" />
      <path d="M14.5 14h.01" />
      <path d="M8.2 14.5h.01" />
    </SvgFrame>
  );
}

/* 10. Skin & Personal Care — serum dropper bottle */
function SkinPersonalCareIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M10.5 3.5h3v3h-3v-3Z" />
      <path d="M9 6.5h6v2.2H9V6.5Z" />
      <rect x="7" y="8.7" width="10" height="11.8" rx="2.5" />
      <path d="M12 12.2c1.1 1.25 1.7 2.05 1.7 2.9a1.7 1.7 0 0 1-3.4 0c0-.85.6-1.65 1.7-2.9Z" />
    </SvgFrame>
  );
}

/* 11. Bath & Body — pump soap dispenser */
function BathBodyIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M10 4.5h6.5a1.5 1.5 0 0 1 1.5 1.5v1" />
      <path d="M12 4.5v3.7" />
      <path d="M9.5 8.2h5" />
      <rect x="7" y="9.8" width="10" height="10.7" rx="2.4" />
      <path d="M9.5 14.5h5" />
    </SvgFrame>
  );
}

/* 12. Hair Care — shampoo bottle + comb */
function HairCareIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <rect x="5.2" y="7.5" width="7.2" height="13" rx="2" />
      <path d="M7.3 7.5V4.8a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v2.7" />
      <path d="M16.5 4.2v16.1" />
      <path d="M16.5 6.2h2.8M16.5 9.2h2.8M16.5 12.2h2.8M16.5 15.2h2.8M16.5 18.2h2.8" />
    </SvgFrame>
  );
}

/* 13. Oral Care — clean toothbrush */
function OralCareIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M5.5 18.5L15.8 8.2a2 2 0 0 1 2.8 0l.4.4" />
      <path d="M12.2 7.5l2.4 2.4" />
      <path d="M14.2 5.5l2.4 2.4" />
      <path d="M16.2 3.8l2.2 2.2" />
      <path d="M7.5 16.5l1.5 1.5" />
    </SvgFrame>
  );
}

/* 14. Home Needs & Cleaners — spray cleaner bottle */
function HomeCleanersIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M10.5 4.5h5.5l1.5 1.5v1.5h-7v-3Z" />
      <path d="M15.5 7.5l1 2.5" />
      <path d="M10.5 7.5v2.3l-2.6 2.8a2 2 0 0 0-.55 1.38V18.8a1.7 1.7 0 0 0 1.7 1.7h5.9a1.7 1.7 0 0 0 1.7-1.7v-4.2a2.8 2.8 0 0 0-.82-1.98L13.5 10.3V7.5" />
      <path d="M6.5 5.5H5" />
      <path d="M6.8 3.8L5.5 3.2" />
    </SvgFrame>
  );
}

/* 15. Tissues & Foil — tissue box with pulled sheet */
function TissuesFoilIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <rect x="3.8" y="10.5" width="16.4" height="9.2" rx="2" />
      <path d="M8.5 13.2h7" />
      <path d="M9.5 10.5c0-2.8 1.2-5.2 2.7-5.8 1.4-.5 2.4.7 2.8 2.2.4 1.3.4 2.5.4 3.6" />
    </SvgFrame>
  );
}

/* 16. Pet Care — clean paw print */
function PetCareIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <circle cx="7.2" cy="9.2" r="1.6" />
      <circle cx="11.2" cy="6.8" r="1.6" />
      <circle cx="15.4" cy="7.5" r="1.6" />
      <circle cx="17.8" cy="11.1" r="1.5" />
      <path d="M11.8 11.4c-2.5 0-4.6 2.3-4.6 4.7 0 1.8 1.3 2.9 3 2.9.8 0 1.4-.2 1.8-.2s1 .2 1.8.2c1.7 0 3-1.1 3-2.9 0-2.4-2.1-4.7-5-4.7Z" />
    </SvgFrame>
  );
}

/* 17. Electronics — smartphone */
function ElectronicsIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <rect x="6.5" y="3.2" width="11" height="17.6" rx="2.4" />
      <path d="M10.5 6h3" />
      <path d="M12 17.5h.01" />
    </SvgFrame>
  );
}

/* 18. Fashion & Apparel — t-shirt */
function FashionApparelIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M8.5 4.8L4 7.5l1.9 3.6L8 10v9.5h8V10l2.1 1.1L20 7.5l-4.5-2.7a3.8 3.8 0 0 1-7 0Z" />
    </SvgFrame>
  );
}

/* 19. Pharmacy & Health — medical cross kit */
function PharmacyHealthIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <rect x="3.8" y="6.8" width="16.4" height="13" rx="2.4" />
      <path d="M9 6.8V5.3a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.3v1.5" />
      <path d="M12 10.4v5.8" />
      <path d="M9.1 13.3h5.8" />
    </SvgFrame>
  );
}

/* 20. Baby & Kids — baby bottle */
function BabyKidsIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M10.8 3.6c0-.6.54-1.1 1.2-1.1s1.2.5 1.2 1.1v1.7h-2.4V3.6Z" />
      <path d="M8.8 5.3h6.4v2.4H8.8V5.3Z" />
      <rect x="7.8" y="7.7" width="8.4" height="12.6" rx="2.2" />
      <path d="M10.5 11.5h2.5M10.5 14.5h2M10.5 17.5h2.5" />
    </SvgFrame>
  );
}

/* 21. Food & Kitchen — hot bowl with lid */
function FoodKitchenIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M4 13.5h16a7.5 7.5 0 0 1-16 0Z" />
      <path d="M8.5 20.2h7" />
      <path d="M6.2 13.5a5.8 5.8 0 0 1 11.6 0" />
      <path d="M12 5.2v2.3" />
    </SvgFrame>
  );
}

/* 22. General / Default — shopping basket */
function GeneralBasketIcon(props: LineIconProps) {
  return (
    <SvgFrame {...props}>
      <path d="M5 10h14l-1.35 8.1a2 2 0 0 1-1.97 1.65H8.32a2 2 0 0 1-1.97-1.65L5 10Z" />
      <path d="M8.5 10l2.2-5" />
      <path d="M15.5 10l-2.2-5" />
      <path d="M3.8 10h16.4" />
      <path d="M9.5 13.8v2.7M12 13.8v2.7M14.5 13.8v2.7" />
    </SvgFrame>
  );
}
