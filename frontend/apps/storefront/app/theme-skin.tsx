export type StorefrontThemeVariant = "default" | "technova" | "littlejoy" | "freshmart";

export type StorefrontSkin = {
  variant: StorefrontThemeVariant;
  css: string;
  fontFamily?: string;
  displayFontFamily?: string;
  primary: string;
  page: string;
};

/**
 * Deterministic 4-theme resolver. Any removed ("fashion"/"atelier") or unknown theme
 * safely falls back to "default" (Counter).
 */
export function resolveStorefrontTheme(settings: any): StorefrontThemeVariant {
  const raw = String(settings?.basics?.storeTheme || settings?.themeConfig?.activeTheme || "").toLowerCase();
  if (raw.includes("electropulse") || raw.includes("technova") || raw.includes("electronics") || raw.includes("gadget") || raw.includes("appliances")) {
    return "technova";
  }
  if (raw.includes("wonderkids") || raw.includes("littlejoy") || raw.includes("kids") || raw.includes("toy") || raw.includes("gifts")) {
    return "littlejoy";
  }
  if (raw.includes("verdantmart") || raw.includes("freshmart") || raw.includes("organic") || raw.includes("daily supermarket") || raw.includes("daily needs")) {
    return "freshmart";
  }
  return "default";
}

export function storefrontSkin(settings: any): StorefrontSkin {
  const variant = resolveStorefrontTheme(settings);
  const saved = String(settings?.basics?.primaryColor || settings?.branding?.primaryColor || "").trim();
  const validSaved = saved && /^#[0-9a-f]{3,8}$/i.test(saved) ? saved : "";
  const customPage = String(settings?.appearance?.pageBackground || "").trim();

  if (variant === "default") {
    const staleOtherThemePresets = new Set(["#15803d", "#16a34a", "#0c831f", "#2563eb", "#6d5acd", "#7c5cfa"]);
    const cleanDefaultPrimary =
      validSaved && !staleOtherThemePresets.has(validSaved.toLowerCase()) ? validSaved : "#f26b21";
    return {
      variant,
      css: "",
      fontFamily: "var(--font-dm-sans), var(--font-jakarta), sans-serif",
      displayFontFamily: "var(--font-dm-sans), var(--font-jakarta), sans-serif",
      primary: cleanDefaultPrimary,
      page: customPage || "#f8f9fc",
    };
  }

  const fallback = variant === "technova" ? "#2563eb" : variant === "littlejoy" ? "#7c5cfa" : "#16a34a";
  const page = customPage || (variant === "technova" ? "#f8fafc" : variant === "littlejoy" ? "#fffaf6" : "#f4faf6");
  const primary = validSaved || fallback;

  const font =
    variant === "littlejoy"
      ? "var(--font-nunito), Nunito, ui-sans-serif, sans-serif"
      : "var(--font-jakarta), 'Plus Jakarta Sans', ui-sans-serif, sans-serif";

  const displayFont =
    variant === "littlejoy"
      ? "var(--font-fredoka), Fredoka, var(--font-nunito), sans-serif"
      : variant === "technova"
        ? "var(--font-outfit), 'Space Grotesk', sans-serif"
        : "var(--font-jakarta), 'Plus Jakarta Sans', sans-serif";

  return {
    variant,
    fontFamily: font,
    displayFontFamily: displayFont,
    primary,
    page,
    css: `
      [data-sf-theme="${variant}"] .bg-orange-600,
      [data-sf-theme="${variant}"] .bg-orange-700,
      [data-sf-theme="${variant}"] .hover\\:bg-orange-700:hover,
      [data-sf-theme="${variant}"] .hover\\:bg-orange-600:hover,
      [data-sf-theme="${variant}"] .bg-\\[\\#f97316\\],
      [data-sf-theme="${variant}"] .bg-\\[\\#16a34a\\],
      [data-sf-theme="${variant}"] .hover\\:bg-green-700:hover {
        background-color: ${primary} !important;
      }
      [data-sf-theme="${variant}"] .text-orange-600,
      [data-sf-theme="${variant}"] .text-orange-700,
      [data-sf-theme="${variant}"] .text-orange-800,
      [data-sf-theme="${variant}"] .text-orange-500,
      [data-sf-theme="${variant}"] .text-\\[\\#16a34a\\] {
        color: ${primary} !important;
      }
      [data-sf-theme="${variant}"] .bg-orange-50,
      [data-sf-theme="${variant}"] .bg-orange-50\\/50,
      [data-sf-theme="${variant}"] .bg-orange-50\\/60,
      [data-sf-theme="${variant}"] .bg-orange-50\\/70,
      [data-sf-theme="${variant}"] .bg-orange-100,
      [data-sf-theme="${variant}"] .bg-\\[\\#fffcf7\\] {
        background-color: color-mix(in srgb, ${primary} 10%, white) !important;
      }
      [data-sf-theme="${variant}"] .border-orange-100,
      [data-sf-theme="${variant}"] .border-orange-200,
      [data-sf-theme="${variant}"] .border-orange-200\\/60,
      [data-sf-theme="${variant}"] .border-orange-200\\/80,
      [data-sf-theme="${variant}"] .border-orange-300,
      [data-sf-theme="${variant}"] .border-dashed.border-orange-200,
      [data-sf-theme="${variant}"] .border-dashed.border-orange-300 {
        border-color: color-mix(in srgb, ${primary} 28%, white) !important;
      }
    `,
  };
}
