export interface StorefrontAppearanceSettings {
  pageBackground?: string;
  brandColorWash?: "none" | "subtle" | "balanced" | "vivid";
  surfaceStyle?: "clean" | "tinted" | "high-contrast";
  contentWidth?: "compact" | "standard" | "wide" | "full";
  topBarStyle?: "light" | "dark" | "branded" | "glass";
  cornerStyle?: "sharp" | "rounded" | "soft" | "pill";
  menuCardsStyle?: "flat" | "bordered" | "elevated" | "glass";
  headerShadow?: "none" | "subtle" | "elevated" | boolean;
  headingScale?: "compact" | "default" | "large";
  imageAspectRatio?: "square" | "portrait" | "landscape";
  imageFit?: "cover" | "contain";
  cardPadding?: "compact" | "comfortable" | "spacious";
  categoryNavStyle?: "pills" | "underline" | "cards";
  addButtonStyle?: "solid" | "outline" | "soft" | "pill";
  showSearchBar?: boolean;
  showSortDropdown?: boolean;
  showStoreStatusBadge?: boolean;
  enableDarkModeToggle?: boolean;
  searchPlaceholderTerms?: string;
  searchPlaceholderTransition?: "fade" | "slide" | "typewriter";
}

export interface ResolvedAppearanceClasses {
  containerWidthClass: string;
  cardRadiusClass: string;
  mediaRadiusClass: string;
  inputRadiusClass: string;
  buttonRadiusClass: string;
  cardStyleClass: string;
  surfaceCardBgClass: string;
  headerShadowClass: string;
  imageAspectClass: string;
  imageFitClass: string;
  topBarStyle: "light" | "dark" | "branded" | "glass";
  showSearchBar: boolean;
  showSortDropdown: boolean;
  showStoreStatusBadge: boolean;
  enableDarkModeToggle: boolean;
  hasCustomPageBackground: boolean;
}

export function resolveContentWidthClass(contentWidth?: string | null): string {
  switch (contentWidth) {
    case "compact":
      return "max-w-[1120px]";
    case "wide":
    case "full":
      return "max-w-[1440px]";
    case "standard":
    default:
      return "max-w-[1280px]";
  }
}

export function resolveImageAspectClass(ratio?: string | null): string {
  if (ratio === "portrait") return "aspect-[4/5]";
  if (ratio === "landscape") return "aspect-[4/3]";
  return "aspect-square";
}

export function resolveAppearanceClasses(
  appearance: StorefrontAppearanceSettings | undefined | null,
  branding: { borderRadiusStyle?: string; cardShadowStyle?: string; headerBackground?: string } | undefined | null,
  darkMode: boolean,
): ResolvedAppearanceClasses {
  const a = appearance ?? {};
  const containerWidthClass = resolveContentWidthClass(a.contentWidth);

  const rawCorner = a.cornerStyle || branding?.borderRadiusStyle || "rounded";
  const corner = rawCorner === "sharp" ? "sharp" : rawCorner === "pill" ? "pill" : "rounded";

  const cardRadiusClass =
    corner === "sharp" ? "rounded-md" : corner === "pill" ? "rounded-3xl" : "rounded-2xl";
  const mediaRadiusClass =
    corner === "sharp" ? "rounded-md" : corner === "pill" ? "rounded-[24px]" : "rounded-[16px]";
  const inputRadiusClass =
    corner === "sharp" ? "rounded-md" : corner === "pill" ? "rounded-full" : "rounded-xl";
  const buttonRadiusClass =
    a.addButtonStyle === "pill" || corner === "pill"
      ? "rounded-full"
      : corner === "sharp"
        ? "rounded-md"
        : "rounded-xl";

  const surfaceStyle = a.surfaceStyle || "clean";
  const surfaceCardBgClass = darkMode
    ? surfaceStyle === "high-contrast"
      ? "bg-[#11151d] border-[#384152]"
      : surfaceStyle === "tinted"
        ? "bg-[#191d26] border-[#2A303C]"
        : "bg-[#171A21] border-[#2A303C]"
    : surfaceStyle === "high-contrast"
      ? "bg-white border-slate-300"
      : surfaceStyle === "tinted"
        ? "bg-slate-50/90 border-slate-200/80"
        : "bg-white border-slate-200/80";

  const cardStyleChoice = a.menuCardsStyle || branding?.cardShadowStyle || "bordered";
  const cardStyleClass =
    cardStyleChoice === "flat"
      ? darkMode
        ? "shadow-none border border-transparent bg-[#171A21]"
        : "shadow-none border border-transparent bg-white/95"
      : cardStyleChoice === "elevated"
        ? darkMode
          ? "shadow-lg border border-[#2A303C] bg-[#171A21] hover:shadow-xl"
          : "shadow-md border border-slate-100 bg-white hover:shadow-xl"
        : cardStyleChoice === "glass"
          ? darkMode
            ? "shadow-sm border border-white/10 bg-[#171A21]/80 backdrop-blur-md"
            : "shadow-sm border border-white/70 bg-white/80 backdrop-blur-md"
          : `shadow-2xs border ${surfaceCardBgClass} hover:shadow-md`;

  const headerShadowClass =
    a.headerShadow === "none" || a.headerShadow === false
      ? "shadow-none"
      : a.headerShadow === "elevated"
        ? "shadow-lg"
        : "shadow-xs";

  const imageAspectClass = resolveImageAspectClass(a.imageAspectRatio);
  const imageFitClass = a.imageFit === "contain" ? "object-contain p-2" : "object-cover";

  const topBarStyle: "light" | "dark" | "branded" | "glass" =
    a.topBarStyle ||
    (branding?.headerBackground === "Dark Slate" ? "dark" : "light");

  const hasCustomPageBackground = Boolean(
    !darkMode &&
      ((a.pageBackground && a.pageBackground.trim() !== "") ||
        (a.brandColorWash && a.brandColorWash !== "none")),
  );

  return {
    containerWidthClass,
    cardRadiusClass,
    mediaRadiusClass,
    inputRadiusClass,
    buttonRadiusClass,
    cardStyleClass,
    surfaceCardBgClass,
    headerShadowClass,
    imageAspectClass,
    imageFitClass,
    topBarStyle,
    showSearchBar: a.showSearchBar !== false,
    showSortDropdown: a.showSortDropdown !== false,
    showStoreStatusBadge: false,
    enableDarkModeToggle: a.enableDarkModeToggle !== false,
    hasCustomPageBackground,
  };
}
