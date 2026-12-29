"use client";

import {
  ArrowRight,
  BadgePercent,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  FileBarChart,
  FileText,
  FolderTree,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Languages,
  LayoutDashboard,
  Lightbulb,
  List,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Package,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Plus,
  Scale,
  Search,
  Settings2,
  ShoppingBag,
  Smartphone,
  Tags,
  Truck,
  Upload,
  UserRound,
  Users,
  Webhook,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "./cn";
import { toUiLanguageOptions, usePlatformLocalization } from "./localization";
import { translateNavLabel, type UiLanguageOption } from "./nav-i18n";
import { UnsavedChangesProvider } from "./unsaved-changes";

export type NavBadgeTone = "brand" | "danger" | "amber" | "neutral";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  target?: string;
  external?: boolean;
  badge?: number | string;
  badgeTone?: NavBadgeTone;
  children?: {
    href: string;
    label: string;
    target?: string;
    icon?: LucideIcon;
    badge?: number | string;
    badgeTone?: NavBadgeTone;
  }[];
};
export type NavGroup = { label: string; items: NavItem[] };

function formatNavBadge(badge?: number | string): string | null {
  if (badge === undefined || badge === null || badge === "") return null;
  if (typeof badge === "number") {
    if (!Number.isFinite(badge) || badge <= 0) return null;
    return badge > 99 ? "99+" : String(Math.floor(badge));
  }
  const trimmed = badge.trim();
  if (!trimmed || trimmed === "0") return null;
  const asNum = Number(trimmed);
  if (Number.isFinite(asNum) && String(asNum) === trimmed) {
    if (asNum <= 0) return null;
    return asNum > 99 ? "99+" : String(Math.floor(asNum));
  }
  return trimmed;
}

function navBadgeToneClass(tone: NavBadgeTone = "brand"): string {
  switch (tone) {
    case "danger":
      return "bg-danger text-white";
    case "amber":
      return "bg-amber-500 text-white";
    case "neutral":
      return "border border-line bg-surface-muted text-muted";
    case "brand":
    default:
      return "bg-accent text-accent-ink";
  }
}

export type AccentPalette =
  | "green"
  | "orange"
  | "emerald"
  | "violet"
  | "blue"
  | "indigo"
  | "teal"
  | "cyan"
  | "rose"
  | "red"
  | "amber"
  | "slate";

export type SidebarLayout = "default" | "large" | "flat" | "dark";

const ACCENT_OPTIONS: { id: AccentPalette; label: string; hex: string }[] = [
  { id: "violet", label: "Royal Violet", hex: "#6d28d9" },
  { id: "blue", label: "Enterprise Blue", hex: "#2563eb" },
  { id: "emerald", label: "Emerald Green", hex: "#10b981" },
  { id: "rose", label: "Magenta Rose", hex: "#e11d48" },
  { id: "orange", label: "Warm Orange", hex: "#f26b21" },
  { id: "red", label: "Vivid Red", hex: "#ef4444" },
  { id: "cyan", label: "Sky Cyan", hex: "#06b6d4" },
  { id: "slate", label: "Midnight Slate", hex: "#111827" },
];

const SIDEBAR_LAYOUT_OPTIONS: { id: SidebarLayout; label: string }[] = [
  { id: "default", label: "Default" },
  { id: "large", label: "Large" },
  { id: "flat", label: "Flat" },
  { id: "dark", label: "Dark" },
];

function normalizeAccent(accent: AccentPalette): AccentPalette {
  return accent === "green" ? "emerald" : accent;
}

function getAccentHex(accent: AccentPalette): string {
  const norm = normalizeAccent(accent);
  const found = ACCENT_OPTIONS.find((o) => o.id === norm);
  if (found) return found.hex;
  if (norm === "indigo") return "#4f46e5";
  if (norm === "teal") return "#0d9488";
  if (norm === "amber") return "#d97706";
  return "#6d28d9";
}

function isValidHexColor(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(hex);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyCustomAccentCss(hex: string, theme: "light" | "dark") {
  if (typeof document === "undefined" || !isValidHexColor(hex)) return;
  const root = document.documentElement;
  root.style.setProperty("--accent", hex);
  root.style.setProperty("--accent-soft", hexToRgba(hex, theme === "dark" ? 0.2 : 0.12));
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  root.style.setProperty("--accent-ink", lum > 0.72 ? "#0f172a" : "#ffffff");
}

function clearCustomAccentCss() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.removeProperty("--accent");
  root.style.removeProperty("--accent-soft");
  root.style.removeProperty("--accent-ink");
}

function gmtLabel(date: Date) {
  const mins = -date.getTimezoneOffset();
  const sign = mins >= 0 ? "+" : "-";
  const abs = Math.abs(mins);
  return `GMT${sign}${String(Math.floor(abs / 60))}:${String(abs % 60).padStart(2, "0")}`;
}

function childIcon(label: string): LucideIcon {
  const name = label.toLowerCase();
  if (/(create|add|new)/.test(name)) return Plus;
  if (/import|upload/.test(name)) return Upload;
  if (/setting/.test(name)) return Settings2;
  if (/order/.test(name)) return ShoppingBag;
  if (/coupon|discount|offer/.test(name)) return BadgePercent;
  if (/categor|sub /.test(name)) return FolderTree;
  if (/brand|tag/.test(name)) return Tags;
  if (/unit/.test(name)) return Scale;
  if (/price|ledger|purchase/.test(name)) return FileText;
  if (/stock|opening|inventory/.test(name)) return Package;
  if (/banner|image|collection/.test(name)) return ImageIcon;
  if (/message/.test(name)) return MessageSquare;
  if (/subscriber|customer|staff|partner|supplier/.test(name)) return Users;
  if (/invite|code|otp/.test(name)) return KeyRound;
  if (/ship|deliver/.test(name)) return Truck;
  if (/tax|gst/.test(name)) return Percent;
  if (/report|sales|profit|audit|margin/.test(name)) return FileBarChart;
  if (/sms|whatsapp|email|campaign|segment/.test(name)) return Mail;
  if (/webhook/.test(name)) return Webhook;
  if (/dashboard|overview/.test(name)) return LayoutDashboard;
  if (/visit|storefront|store/.test(name)) return Globe;
  if (/pwa|driver|app|kiosk|terminal/.test(name)) return Smartphone;
  if (/time|slot|shift/.test(name)) return Clock;
  if (/all |list/.test(name)) return List;
  return FileText;
}

function storageKeys(prefix: string) {
  const p = prefix ? `selfx-${prefix}` : "selfx";
  return {
    theme: `${p}-theme`,
    accent: `${p}-accent`,
    customColor: `${p}-custom-color`,
    sidebarLayout: `${p}-sidebar-v2`,
    sidebarOpen: `${p}-sidebar-open`,
    rtl: `${p}-rtl`,
    lang: `${p}-lang`,
  };
}

function readStoredTheme(key: string): "light" | "dark" {
  if (typeof document === "undefined") return "light";
  try {
    const stored = window.localStorage.getItem(key);
    const target: "light" | "dark" =
      stored === "dark" || stored === "light"
        ? stored
        : document.documentElement.dataset.theme === "dark"
          ? "dark"
          : "light";
    document.documentElement.dataset.theme = target;
    document.documentElement.classList.toggle("dark", target === "dark");
    return target;
  } catch {
    return "light";
  }
}

function readStoredAccent(key: string, fallback: AccentPalette): AccentPalette {
  const normalized = normalizeAccent(fallback);
  if (typeof document === "undefined") return normalized;
  try {
    const stored = window.localStorage.getItem(key) as AccentPalette | null;
    if (stored) {
      const normStored = normalizeAccent(stored);
      document.documentElement.dataset.accent = normStored;
      return normStored;
    }
  } catch {}
  document.documentElement.dataset.accent = normalized;
  return normalized;
}

function SidebarMiniPreview({
  mode,
  accentHex,
}: {
  mode: SidebarLayout;
  accentHex: string;
}) {
  if (mode === "default") {
    return (
      <div className="flex h-11 w-full overflow-hidden rounded-lg border border-slate-200/80 bg-slate-100">
        <div className="h-full w-6 shrink-0" style={{ backgroundColor: accentHex }} />
        <div className="flex-1 p-1.5">
          <div className="h-1.5 w-8 rounded-full bg-slate-200" />
          <div className="mt-1 h-1.5 w-5 rounded-full bg-slate-200/80" />
        </div>
      </div>
    );
  }
  if (mode === "large") {
    return (
      <div className="flex h-11 w-full overflow-hidden rounded-lg border border-slate-200/80 bg-slate-100">
        <div className="h-full w-3.5 shrink-0" style={{ backgroundColor: accentHex }} />
        <div
          className="h-full w-5 shrink-0 opacity-30"
          style={{ backgroundColor: accentHex }}
        />
        <div className="flex-1 p-1.5">
          <div className="h-1.5 w-7 rounded-full bg-slate-200" />
          <div className="mt-1 h-1.5 w-4 rounded-full bg-slate-200/80" />
        </div>
      </div>
    );
  }
  if (mode === "flat") {
    return (
      <div className="flex h-11 w-full overflow-hidden rounded-lg border border-slate-200/80 bg-slate-100">
        <div className="flex h-full w-7 shrink-0 flex-col justify-center gap-1 border-e border-slate-200/80 bg-white px-1.5">
          <span className="h-1 w-full rounded-full" style={{ backgroundColor: accentHex }} />
          <span className="h-1 w-3 rounded-full opacity-55" style={{ backgroundColor: accentHex }} />
          <span className="h-1 w-3.5 rounded-full opacity-55" style={{ backgroundColor: accentHex }} />
        </div>
        <div className="flex-1 p-1.5">
          <div className="h-1.5 w-7 rounded-full bg-slate-200" />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-11 w-full overflow-hidden rounded-lg border border-slate-200/80 bg-slate-100">
      <div className="h-full w-6 shrink-0 bg-slate-900" />
      <div className="flex-1 p-1.5">
        <div className="h-1.5 w-8 rounded-full bg-slate-200" />
        <div className="mt-1 h-1.5 w-5 rounded-full bg-slate-200/80" />
      </div>
    </div>
  );
}

export function AppShell({
  product,
  logoUrl,
  darkLogoUrl,
  logoWidthPx,
  showStoreNameWithLogo = true,
  groups,
  user,
  pathname,
  accent = "violet",
  storageKeyPrefix = "console",
  showGroupHeaders = false,
  showChildCounts = false,
  showSidebarLogout = false,
  showSidebarClock = true,
  children,
  actions,
  notificationsSlot,
  onLogout,
  profileHref,
  locationSlot,
  manageLanguagesHref,
  manageLanguagesLabel = "Manage languages",
  renderLink,
}: {
  product: string;
  logoUrl?: string;
  darkLogoUrl?: string;
  logoWidthPx?: number;
  showStoreNameWithLogo?: boolean;
  groups: NavGroup[];
  user: { name: string; role: string };
  pathname: string;
  accent?: AccentPalette;
  storageKeyPrefix?: string;
  showGroupHeaders?: boolean;
  showChildCounts?: boolean;
  showSidebarLogout?: boolean;
  showSidebarClock?: boolean;
  children: ReactNode;
  actions?: ReactNode;
  notificationsSlot?: ReactNode;
  onLogout?: () => void | Promise<void>;
  profileHref?: string;
  locationSlot?: ReactNode;
  manageLanguagesHref?: string;
  manageLanguagesLabel?: string;
  renderLink?: (props: {
    href: string;
    target?: string;
    rel?: string;
    className?: string;
    title?: string;
    "aria-label"?: string;
    onClick?: () => void;
    children: ReactNode;
  }) => ReactNode;
}) {
  const keys = storageKeys(storageKeyPrefix);
  const localization = usePlatformLocalization();
  const managedLanguages: UiLanguageOption[] = useMemo(
    () => toUiLanguageOptions(localization.languages),
    [localization.languages],
  );
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [activeAccent, setActiveAccent] = useState<AccentPalette>(() => normalizeAccent(accent));
  const [customColor, setCustomColor] = useState<string>("");
  const [sidebarLayout, setSidebarLayout] = useState<SidebarLayout>("large");
  const [rtlEnabled, setRtlEnabled] = useState(false);
  const [lang, setLang] = useState("en");
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [langSearch, setLangSearch] = useState("");
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({});
  const [railFlyout, setRailFlyout] = useState<null | { href: string; top: number; left: number }>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [now, setNow] = useState<Date | null>(null);

  const activeLangOption = useMemo(
    () =>
      managedLanguages.find((l) => l.code === lang) ??
      managedLanguages.find((l) => l.code === localization.default_language?.code) ??
      managedLanguages[0],
    [managedLanguages, lang, localization.default_language?.code],
  );

  const filteredHeaderLanguages = useMemo(() => {
    const q = langSearch.trim().toLowerCase();
    if (!q) return managedLanguages;
    return managedLanguages.filter(
      (l) =>
        l.label.toLowerCase().includes(q) ||
        l.nativeLabel.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q),
    );
  }, [managedLanguages, langSearch]);

  function tNav(label: string): string {
    return translateNavLabel(label, lang, activeLangOption?.translations);
  }

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  const isDarkSidebar = sidebarLayout === "dark";
  const effectiveLogoUrl =
    ((theme === "dark" || isDarkSidebar) && darkLogoUrl ? darkLogoUrl : logoUrl) || darkLogoUrl;

  useEffect(() => {
    setLogoFailed(false);
  }, [effectiveLogoUrl]);
  const displayAccentHex = isValidHexColor(customColor)
    ? customColor
    : getAccentHex(activeAccent);

  const SINGLE_PAGE_SETTINGS_PATHS = new Set([
    "/settings",
    "/settings/regional",
    "/settings/pos",
    "/settings/taxes",
    "/settings/receipt",
    "/settings/theme",
    "/settings/api",
    "/settings/security",
  ]);

  const bestActiveHref = useMemo(() => {
    const allHrefs: string[] = [];
    for (const g of groups) {
      for (const item of g.items) {
        if (item.children && item.children.length > 0) {
          for (const child of item.children) {
            allHrefs.push(child.href);
          }
        } else {
          allHrefs.push(item.href);
        }
      }
    }

    let winner: string | null = null;
    let bestScore = -1;
    for (const href of allHrefs) {
      if (!href || href.startsWith("http")) continue;
      const clean = href.split("?")[0];
      let score = -1;
      if (clean === "/") {
        if (pathname === "/") score = 10001;
      } else if (clean === "/settings" && SINGLE_PAGE_SETTINGS_PATHS.has(pathname)) {
        score = pathname === "/settings" ? 10000 + clean.length : clean.length;
      } else if (
        clean.endsWith("/mail-settings") &&
        (pathname.endsWith("/email-templates") || pathname.endsWith("/templates"))
      ) {
        score = 5000 + clean.length;
      } else if (clean.endsWith("/sms-settings") && pathname.endsWith("/sms-templates")) {
        score = 5000 + clean.length;
      } else if (pathname === clean) {
        score = 10000 + clean.length;
      } else if (pathname.startsWith(clean + "/")) {
        score = clean.length;
      }
      if (score > bestScore) {
        bestScore = score;
        winner = href;
      }
    }
    return winner;
  }, [groups, pathname]);

  function isChildRouteMatch(_currentPath: string, childHref: string): boolean {
    return bestActiveHref !== null && childHref === bestActiveHref;
  }

  useEffect(() => {
    try {
      const storedOpen = window.localStorage.getItem(keys.sidebarOpen);
      if (storedOpen !== null) {
        setSidebarOpen(storedOpen === "true");
      }
      const storedLayout = window.localStorage.getItem(keys.sidebarLayout) as SidebarLayout | null;
      if (storedLayout && ["default", "large", "flat", "dark"].includes(storedLayout)) {
        setSidebarLayout(storedLayout);
        document.documentElement.dataset.sidebar = storedLayout;
      } else {
        setSidebarLayout("large");
        document.documentElement.dataset.sidebar = "large";
      }
      const storedRtl = window.localStorage.getItem(keys.rtl);
      const nextRtl = storedRtl === "true";
      setRtlEnabled(nextRtl);
      document.documentElement.dir = nextRtl ? "rtl" : "ltr";

      const storedLang = window.localStorage.getItem(keys.lang);
      if (storedLang) {
        setLang(storedLang);
        document.documentElement.lang = storedLang;
      }
    } catch {}
  }, [keys.sidebarOpen, keys.sidebarLayout, keys.rtl, keys.lang]);

  // Keep active language strictly synced to Super Admin's active languages
  useEffect(() => {
    if (!localization.loaded || managedLanguages.length === 0) return;
    if (!managedLanguages.some((l) => l.code === lang)) {
      const fallback = localization.default_language?.code || managedLanguages[0].code;
      setLang(fallback);
      document.documentElement.lang = fallback;
      try {
        window.localStorage.setItem(keys.lang, fallback);
      } catch {}
    }
  }, [localization.loaded, localization.default_language?.code, managedLanguages, lang, keys.lang]);

  function handleToggleSidebar(next?: boolean) {
    setSidebarOpen((prev) => {
      const val = next !== undefined ? next : !prev;
      try {
        window.localStorage.setItem(keys.sidebarOpen, String(val));
      } catch {}
      return val;
    });
  }

  useEffect(() => {
    const loadedTheme = readStoredTheme(keys.theme);
    const loadedAccent = readStoredAccent(keys.accent, accent);
    setTheme(loadedTheme);
    setActiveAccent(loadedAccent);
    try {
      const storedCustom = window.localStorage.getItem(keys.customColor) || "";
      if (isValidHexColor(storedCustom)) {
        setCustomColor(storedCustom);
        applyCustomAccentCss(storedCustom, loadedTheme);
      } else {
        setCustomColor("");
        clearCustomAccentCss();
      }
    } catch {}
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, [accent, keys.theme, keys.accent, keys.customColor]);

  useEffect(() => {
    const activeParents: Record<string, boolean> = {};
    for (const group of groups) {
      for (const item of group.items) {
        if (
          item.children &&
          (pathname === item.href ||
            pathname.startsWith(item.href + "/") ||
            item.children.some((c) => isChildRouteMatch(pathname, c.href)))
        ) {
          activeParents[item.href] = true;
        }
      }
    }
    setOpenMenus((prev) => {
      for (const k of Object.keys(activeParents)) {
        if (!prev[k]) {
          return { ...prev, ...activeParents };
        }
      }
      return prev;
    });
  }, [pathname, groups]);

  function renderNavLink(props: {
    href: string;
    target?: string;
    rel?: string;
    className?: string;
    title?: string;
    "aria-label"?: string;
    onClick?: () => void;
    children: ReactNode;
  }) {
    const isExternal = props.href.startsWith("http") || props.target === "_blank";
    if (!isExternal && renderLink) {
      return renderLink(props);
    }
    return (
      <a
        href={props.href}
        target={props.target}
        rel={props.rel}
        className={props.className}
        title={props.title}
        aria-label={props["aria-label"]}
        onClick={props.onClick}
      >
        {props.children}
      </a>
    );
  }

  function applyTheme(next: "light" | "dark") {
    document.documentElement.dataset.theme = next;
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      window.localStorage.setItem(keys.theme, next);
    } catch {}
    setTheme(next);
    if (isValidHexColor(customColor)) {
      applyCustomAccentCss(customColor, next);
    }
  }

  function toggleTheme() {
    applyTheme(theme === "dark" ? "light" : "dark");
  }

  function applyAccent(next: AccentPalette) {
    const normalized = normalizeAccent(next);
    clearCustomAccentCss();
    setCustomColor("");
    try {
      window.localStorage.removeItem(keys.customColor);
      window.localStorage.setItem(keys.accent, normalized);
    } catch {}
    document.documentElement.dataset.accent = normalized;
    setActiveAccent(normalized);
  }

  function applyCustomHex(hex: string) {
    if (!isValidHexColor(hex)) return;
    setCustomColor(hex);
    try {
      window.localStorage.setItem(keys.customColor, hex);
    } catch {}
    applyCustomAccentCss(hex, theme);
  }

  function resetAppearanceAccent() {
    applyAccent(accent);
  }

  function applySidebarLayout(next: SidebarLayout) {
    setSidebarLayout(next);
    document.documentElement.dataset.sidebar = next;
    try {
      window.localStorage.setItem(keys.sidebarLayout, next);
    } catch {}
  }

  function applyRtl(next: boolean) {
    setRtlEnabled(next);
    document.documentElement.dir = next ? "rtl" : "ltr";
    try {
      window.localStorage.setItem(keys.rtl, String(next));
    } catch {}
  }

  function applyLanguage(code: string) {
    setLang(code);
    document.documentElement.lang = code;
    try {
      window.localStorage.setItem(keys.lang, code);
    } catch {}
    const selectedLang = managedLanguages.find((l) => l.code === code);
    const shouldBeRtl = Boolean(selectedLang?.rtl);
    if (shouldBeRtl !== rtlEnabled) {
      applyRtl(shouldBeRtl);
    }
    setLangMenuOpen(false);
    setLangSearch("");
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("selfx-lang-changed", {
          detail: { code, rtl: shouldBeRtl },
        }),
      );
    }
  }

  function toggleMenu(href: string) {
    setOpenMenus((prev) => ({ ...prev, [href]: !prev[href] }));
  }

  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
  }, [effectiveLogoUrl]);

  const gridColsClass = sidebarOpen
    ? sidebarLayout === "large"
      ? "grid-cols-1 lg:grid-cols-[264px_1fr]"
      : "grid-cols-1 lg:grid-cols-[244px_1fr]"
    : "grid-cols-1 lg:grid-cols-[72px_1fr]";

  const navRowHeight = sidebarLayout === "large" ? "h-10" : "h-8.5";
  const navTextSize = sidebarLayout === "large" ? "text-[13.5px]" : "text-[12.5px]";
  const childTextSize = sidebarLayout === "large" ? "text-[13px]" : "text-[12px]";
  const navIconSize = 17;

  return (
    <UnsavedChangesProvider>
    <div
      className="min-h-screen bg-bg text-ink transition-colors duration-150"
      data-accent={activeAccent}
    >
      {/* Mobile Navigation Backdrop */}
      {mobileNavOpen ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-slate-900/45 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}

      <div className={cn("grid min-h-screen transition-[grid-template-columns] duration-200 ease-in-out", gridColsClass)}>
        <aside
          className={cn(
            "selfx-sidebar flex flex-col border-e border-line bg-surface transition-transform duration-200 overflow-hidden",
            "fixed inset-y-0 start-0 z-50 h-dvh w-[264px] max-w-[85vw] rounded-none shadow-2xl",
            "lg:sticky lg:top-0 lg:z-auto lg:m-0 lg:h-screen lg:w-full lg:max-w-none lg:shadow-none",
            mobileNavOpen
              ? "translate-x-0 opacity-100"
              : "-translate-x-full rtl:translate-x-full opacity-0 pointer-events-none lg:translate-x-0 lg:rtl:translate-x-0 lg:opacity-100 lg:pointer-events-auto",
          )}
        >
          <div className="shrink-0">
            <div
              className={cn(
                "flex border-b border-line/60",
                sidebarOpen
                  ? "h-14 items-center justify-between gap-2.5 px-3.5"
                  : "flex-col items-center gap-2 px-2 py-2.5",
              )}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {effectiveLogoUrl && !logoFailed ? (
                  renderNavLink({
                    href: "/",
                    className: "flex min-w-0 items-center gap-2.5",
                    title: product,
                    children: (
                      <>
                        <img
                          src={effectiveLogoUrl}
                          alt={product}
                          onError={() => setLogoFailed(true)}
                          style={{
                            maxWidth: sidebarOpen ? `${Math.max(104, Math.min(180, logoWidthPx || 136))}px` : "36px",
                          }}
                          className="h-9 w-auto shrink-0 rounded-lg object-contain"
                        />
                        {sidebarOpen && showStoreNameWithLogo !== false ? (
                          <span className="selfx-sidebar-brand truncate text-[15.5px] font-semibold tracking-tight text-ink">
                            {product}
                          </span>
                        ) : null}
                      </>
                    ),
                  })
                ) : (
                  <>
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-sm font-semibold text-accent-ink shadow-2xs">
                      {product.slice(0, 1).toUpperCase() || "S"}
                    </span>
                    {sidebarOpen ? (
                      <span className="selfx-sidebar-brand truncate text-[15.5px] font-semibold tracking-tight text-ink">
                        {product}
                      </span>
                    ) : null}
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleToggleSidebar()}
                title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
                aria-label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
                className="selfx-nav-muted inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-ink"
              >
                {sidebarOpen ? (
                  <PanelLeftClose size={16} strokeWidth={1.75} />
                ) : (
                  <PanelLeftOpen size={16} strokeWidth={1.75} />
                )}
              </button>
            </div>
            {sidebarOpen && locationSlot ? <div className="px-3 pt-3 pb-1.5">{locationSlot}</div> : null}
          </div>

          <nav className="flex-1 overflow-y-auto px-2.5 py-2">
            {groups.map((group, groupIdx) => {
              const groupLabel = tNav(group.label);
              return (
                <div key={group.label || `group-${groupIdx}`} className="last:mb-0">
                  {showGroupHeaders && sidebarOpen && group.label ? (
                    <p
                      className={cn(
                        "selfx-nav-muted px-3 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted/80",
                        groupIdx > 0 ? "pt-4" : "pt-1.5",
                      )}
                    >
                      {groupLabel}
                    </p>
                  ) : groupIdx > 0 ? (
                    <div className="mt-2" />
                  ) : null}
                  <ul className="space-y-0.5">
                    {group.items.map((item) => {
                      const hasChildren = Boolean(item.children?.length);
                      const childActive =
                        hasChildren &&
                        item.children!.some(
                          (c) => pathname === c.href || isChildRouteMatch(pathname, c.href),
                        );
                      const isRootHref =
                        Boolean(item.exact) || item.href === "/" || item.href === "/superadmin";
                      const directActive =
                        !hasChildren &&
                        (isRootHref
                          ? pathname === item.href
                          : pathname === item.href || pathname.startsWith(item.href + "/"));
                      const isExpanded = Boolean(openMenus[item.href]);
                      const Icon = item.icon;
                      const translatedItemLabel = tNav(item.label);
                      const itemBadgeText = formatNavBadge(item.badge);
                      const collapsedItemTitle = itemBadgeText
                        ? `${translatedItemLabel} (${itemBadgeText})`
                        : translatedItemLabel;

                      if (hasChildren) {
                        const expandedWrapper =
                          isExpanded && sidebarOpen && sidebarLayout !== "flat";
                        return (
                          <li
                            key={item.href}
                            className={cn(
                              "transition-colors",
                              expandedWrapper
                                ? "selfx-nav-sub rounded-xl bg-slate-50/75 py-1 dark:bg-white/[0.03]"
                                : "",
                            )}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                if (!sidebarOpen) {
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const isRtl = document.documentElement.dir === "rtl";
                                  setRailFlyout((prev) =>
                                    prev?.href === item.href
                                      ? null
                                      : {
                                          href: item.href,
                                          top: Math.min(rect.top, window.innerHeight - 240),
                                          left: isRtl
                                            ? Math.max(8, rect.left - 232)
                                            : rect.right + 10,
                                        },
                                  );
                                  return;
                                }
                                toggleMenu(item.href);
                              }}
                              title={!sidebarOpen ? collapsedItemTitle : undefined}
                              aria-label={!sidebarOpen ? collapsedItemTitle : undefined}
                              className={cn(
                                "selfx-nav-row relative flex cursor-pointer items-center rounded-xl transition-colors",
                                navRowHeight,
                                navTextSize,
                                sidebarOpen
                                  ? "w-full gap-2.5 px-2.5 text-start"
                                  : "mx-auto w-10 justify-center px-0",
                                childActive
                                  ? "font-semibold text-accent-strong"
                                  : isExpanded
                                    ? "font-medium text-ink"
                                    : "selfx-nav-label font-normal text-ink/85 hover:bg-bg hover:text-ink",
                                !sidebarOpen && (childActive || railFlyout?.href === item.href)
                                  ? "bg-accent-soft text-accent-strong"
                                  : "",
                              )}
                            >
                              <Icon
                                size={navIconSize}
                                strokeWidth={1.75}
                                className={cn(
                                  "shrink-0 transition-colors",
                                  childActive
                                    ? "text-accent"
                                    : "selfx-nav-muted text-ink/70",
                                )}
                              />
                              {sidebarOpen ? (
                                <>
                                  <span className="flex-1 truncate">{translatedItemLabel}</span>
                                  {itemBadgeText ? (
                                    <span
                                      className={cn(
                                        "inline-flex h-[18px] min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none tabular-nums",
                                        navBadgeToneClass(item.badgeTone),
                                      )}
                                    >
                                      {itemBadgeText}
                                    </span>
                                  ) : showChildCounts && item.children && item.children.length > 0 ? (
                                    <span className="rounded-md bg-bg px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
                                      {item.children.length}
                                    </span>
                                  ) : null}
                                  <ChevronDown
                                    size={14}
                                    strokeWidth={1.75}
                                    className={cn(
                                      "shrink-0 transition-transform duration-200",
                                      isExpanded ? "rotate-180" : "",
                                      childActive || isExpanded
                                        ? "text-accent"
                                        : "selfx-nav-muted text-faint",
                                    )}
                                  />
                                </>
                              ) : itemBadgeText ? (
                                <span
                                  className={cn(
                                    "absolute -end-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9.5px] font-bold leading-none tabular-nums ring-2 ring-surface",
                                    navBadgeToneClass(item.badgeTone),
                                  )}
                                >
                                  {itemBadgeText}
                                </span>
                              ) : null}
                            </button>
                            {sidebarOpen && isExpanded ? (
                              <ul className="mt-0.5 space-y-0.5 px-1.5 pb-0.5">
                                {item.children!.map((child) => {
                                  const isChildCurrent =
                                    pathname === child.href || isChildRouteMatch(pathname, child.href);
                                  const isExternal = child.href.startsWith("http") || child.target === "_blank";
                                  const ChildIcon = child.icon ?? childIcon(child.label);
                                  const translatedChildLabel = tNav(child.label);
                                  const childBadgeText = formatNavBadge(child.badge);
                                  return (
                                    <li key={child.href + child.label}>
                                      {renderNavLink({
                                        href: child.href,
                                        target: isExternal ? "_blank" : undefined,
                                        rel: isExternal ? "noopener noreferrer" : undefined,
                                        className: cn(
                                          "selfx-nav-row relative flex items-center gap-2.5 ps-4 pe-2.5 transition-colors",
                                          sidebarLayout === "large" ? "h-9" : "h-8.5",
                                          childTextSize,
                                          sidebarLayout === "flat" ? "rounded-md" : "rounded-xl",
                                          isChildCurrent
                                            ? "bg-accent-soft font-semibold text-accent-strong"
                                            : "selfx-nav-label font-normal text-ink/80 hover:bg-bg/80 hover:text-ink",
                                        ),
                                        children: (
                                          <>
                                            {isChildCurrent ? (
                                              <span
                                                aria-hidden="true"
                                                className="absolute start-1 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent"
                                              />
                                            ) : null}
                                            <ChildIcon
                                              size={15}
                                              strokeWidth={1.75}
                                              className={cn(
                                                "shrink-0 transition-colors",
                                                isChildCurrent
                                                  ? "text-accent"
                                                  : "selfx-nav-muted text-ink/60",
                                              )}
                                            />
                                            <span className="min-w-0 flex-1 truncate">{translatedChildLabel}</span>
                                            {childBadgeText ? (
                                              <span
                                                className={cn(
                                                  "ms-auto inline-flex h-[18px] min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none tabular-nums",
                                                  navBadgeToneClass(child.badgeTone),
                                                )}
                                              >
                                                {childBadgeText}
                                              </span>
                                            ) : null}
                                            {isExternal ? (
                                              <ExternalLink
                                                size={12}
                                                strokeWidth={1.75}
                                                className={cn(
                                                  "shrink-0 text-faint",
                                                  !childBadgeText && "ms-auto",
                                                )}
                                              />
                                            ) : null}
                                          </>
                                        ),
                                      })}
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : null}
                          </li>
                        );
                      }

                      const isDirectExternal = Boolean(
                        item.external || item.target === "_blank" || item.href.startsWith("http"),
                      );
                      return (
                        <li key={item.href}>
                          {renderNavLink({
                            href: item.href,
                            target: isDirectExternal ? "_blank" : undefined,
                            rel: isDirectExternal ? "noopener noreferrer" : undefined,
                            title: !sidebarOpen ? collapsedItemTitle : undefined,
                            "aria-label": !sidebarOpen ? collapsedItemTitle : undefined,
                            className: cn(
                              "selfx-nav-row relative flex items-center transition-colors",
                              navRowHeight,
                              navTextSize,
                              sidebarLayout === "flat" ? "rounded-md" : "rounded-xl",
                              sidebarOpen ? "gap-2.5 px-2.5" : "mx-auto w-10 justify-center px-0",
                              directActive
                                ? "bg-accent-soft font-semibold text-accent-strong"
                                : "selfx-nav-label font-normal text-ink/85 hover:bg-bg hover:text-ink",
                            ),
                            children: (
                              <>
                                {directActive && sidebarOpen ? (
                                  <span
                                    aria-hidden="true"
                                    className="absolute start-0.5 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent"
                                  />
                                ) : null}
                                <Icon
                                  size={navIconSize}
                                  strokeWidth={1.75}
                                  className={cn(
                                    "shrink-0 transition-colors",
                                    directActive
                                      ? "text-accent"
                                      : "selfx-nav-muted text-ink/70",
                                  )}
                                />
                                {sidebarOpen ? (
                                  <>
                                    <span className="min-w-0 flex-1 truncate">{translatedItemLabel}</span>
                                    {itemBadgeText ? (
                                      <span
                                        className={cn(
                                          "ms-auto inline-flex h-[18px] min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none tabular-nums",
                                          navBadgeToneClass(item.badgeTone),
                                        )}
                                      >
                                        {itemBadgeText}
                                      </span>
                                    ) : null}
                                    {isDirectExternal ? (
                                      <ExternalLink
                                        size={12}
                                        strokeWidth={1.75}
                                        className={cn(
                                          "shrink-0 text-faint",
                                          !itemBadgeText && "ms-auto",
                                        )}
                                      />
                                    ) : null}
                                  </>
                                ) : itemBadgeText ? (
                                  <span
                                    className={cn(
                                      "absolute -end-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9.5px] font-bold leading-none tabular-nums ring-2 ring-surface",
                                      navBadgeToneClass(item.badgeTone),
                                    )}
                                  >
                                    {itemBadgeText}
                                  </span>
                                ) : null}
                              </>
                            ),
                          })}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </nav>

          {showSidebarClock || (showSidebarLogout && onLogout) ? (
            <div className="shrink-0 p-3 space-y-2 border-t border-line/60">
              {showSidebarClock ? (
                sidebarOpen ? (
                  <div className="selfx-sidebar-footer-card rounded-2xl border border-line bg-bg px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                        <span className="size-1.5 rounded-full bg-emerald-500" />
                        {now ? now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—"}
                      </p>
                      <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent-strong">
                        {now ? gmtLabel(now) : ""}
                      </span>
                    </div>
                    <p className="selfx-nav-muted mt-0.5 truncate ps-3 text-[11px] text-muted">
                      {now ? Intl.DateTimeFormat().resolvedOptions().timeZone : ""}
                    </p>
                    <p className="selfx-nav-muted mt-1.5 truncate text-[11px] font-medium uppercase tracking-wide text-muted">
                      {user.name} · {user.role}
                    </p>
                  </div>
                ) : (
                  <p className="selfx-nav-label text-center text-[10px] font-semibold leading-tight tabular-nums text-ink">
                    {now ? now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—"}
                  </p>
                )
              ) : null}
              {showSidebarLogout && onLogout ? (
                <button
                  type="button"
                  onClick={() => void onLogout()}
                  title={!sidebarOpen ? tNav("Log out") : undefined}
                  className={cn(
                    "selfx-nav-row selfx-nav-label flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-[12.5px] font-medium text-ink/80 transition-colors hover:border-line hover:bg-bg hover:text-ink",
                    !sidebarOpen && "justify-center px-0",
                  )}
                >
                  <LogOut size={16} strokeWidth={1.75} className="selfx-nav-muted shrink-0 text-muted" />
                  {sidebarOpen ? <span>{tNav("Log out")}</span> : null}
                </button>
              ) : null}
            </div>
          ) : null}
        </aside>

        {railFlyout && !sidebarOpen ? (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setRailFlyout(null)} />
            <div
              className="fixed z-40 w-56 rounded-2xl border border-line bg-surface p-2 shadow-xl"
              style={{ top: railFlyout.top, left: railFlyout.left }}
            >
              <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
                {tNav(
                  groups.flatMap((group) => group.items).find((item) => item.href === railFlyout.href)?.label || "",
                )}
              </p>
              <ul className="space-y-0.5">
                {groups
                  .flatMap((group) => group.items)
                  .find((item) => item.href === railFlyout.href)
                  ?.children?.map((child) => {
                    const isChildCurrent = pathname === child.href || isChildRouteMatch(pathname, child.href);
                    const isExternal = child.href.startsWith("http") || child.target === "_blank";
                    const ChildIcon = child.icon ?? childIcon(child.label);
                    const flyoutBadgeText = formatNavBadge(child.badge);
                    return (
                      <li key={child.href + child.label}>
                        {renderNavLink({
                          href: child.href,
                          target: isExternal ? "_blank" : undefined,
                          rel: isExternal ? "noopener noreferrer" : undefined,
                          onClick: () => setRailFlyout(null),
                          className: cn(
                            "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[12px]",
                            isChildCurrent ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-bg",
                          ),
                          children: (
                            <>
                              <ChildIcon size={15} strokeWidth={1.75} className={isChildCurrent ? "shrink-0 text-accent" : "shrink-0 text-muted"} />
                              <span className="min-w-0 flex-1 truncate">{tNav(child.label)}</span>
                              {flyoutBadgeText ? (
                                <span
                                  className={cn(
                                    "ms-auto inline-flex h-[18px] min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none tabular-nums",
                                    navBadgeToneClass(child.badgeTone),
                                  )}
                                >
                                  {flyoutBadgeText}
                                </span>
                              ) : null}
                              {isExternal ? (
                                <ExternalLink size={12} strokeWidth={1.75} className={cn("shrink-0 text-faint", !flyoutBadgeText && "ms-auto")} />
                              ) : null}
                            </>
                          ),
                        })}
                      </li>
                    );
                  })}
              </ul>
            </div>
          </>
        ) : null}

        <div className="min-w-0 flex flex-col">
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-line bg-surface px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSidebarOpen(true);
                  setMobileNavOpen((prev) => !prev);
                }}
                aria-label="Open navigation menu"
                aria-expanded={mobileNavOpen}
                className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink lg:hidden"
              >
                {mobileNavOpen ? <X size={20} strokeWidth={1.75} /> : <Menu size={20} strokeWidth={1.75} />}
              </button>
              <span className="truncate text-sm font-bold tracking-tight text-ink lg:hidden">
                {product}
              </span>
            </div>

            <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-2">
              {actions}

              {/* Direct Dark / Light Mode Toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                title={theme === "dark" ? "Light Mode" : "Dark Mode"}
                aria-label={theme === "dark" ? "Light Mode" : "Dark Mode"}
                className="group relative inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink"
              >
                <Lightbulb
                  size={19}
                  strokeWidth={1.75}
                  className={theme === "dark" ? "text-amber-400" : ""}
                />
                <span className="pointer-events-none absolute -bottom-8 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[10.5px] font-semibold text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100">
                  {theme === "dark" ? "Light Mode" : "Dark Mode"}
                </span>
              </button>

              {/* Appearance / Theme Drawer Trigger */}
              <button
                type="button"
                onClick={() => setSettingsDrawerOpen(true)}
                title={tNav("Appearance")}
                aria-label={tNav("Appearance")}
                className="group relative inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink"
              >
                <Palette size={19} strokeWidth={1.75} />
                <span className="pointer-events-none absolute -bottom-8 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[10.5px] font-semibold text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100">
                  {tNav("Appearance")}
                </span>
              </button>

              {/* Top Header Language Switcher (shows ONLY Super Admin active languages) */}
              {managedLanguages.length > 0 ? (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setLangMenuOpen((open) => !open);
                      setAccountMenuOpen(false);
                    }}
                    title={tNav("Language")}
                    aria-label={tNav("Language")}
                    aria-haspopup="menu"
                    aria-expanded={langMenuOpen}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium text-ink/85 transition-colors hover:bg-surface-muted hover:text-ink"
                  >
                    <span className="text-[18px] leading-none">{activeLangOption?.flag || "🌐"}</span>
                    <span className="uppercase tracking-wide">{(activeLangOption?.code || lang).slice(0, 5)}</span>
                  </button>

                  {langMenuOpen ? (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => {
                          setLangMenuOpen(false);
                          setLangSearch("");
                        }}
                      />
                      <div className="absolute end-0 top-11 z-40 w-72 overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
                        <div className="border-b border-line bg-bg/60 px-3.5 py-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <Languages size={15} strokeWidth={1.75} className="text-accent" />
                              <span className="text-[13px] font-semibold text-ink">{tNav("Language")}</span>
                            </div>
                            <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-muted tabular-nums">
                              {managedLanguages.length}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11.5px] text-muted">Choose the dashboard language</p>
                          <div className="relative mt-2.5">
                            <Search
                              size={13}
                              strokeWidth={1.75}
                              className="pointer-events-none absolute top-1/2 start-2.5 -translate-y-1/2 text-faint"
                            />
                            <input
                              type="text"
                              data-ignore-dirty="true"
                              value={langSearch}
                              onChange={(e) => setLangSearch(e.target.value)}
                              placeholder="Search languages..."
                              className="h-8 w-full rounded-xl border border-line bg-surface ps-8 pe-3 text-[12px] text-ink placeholder:text-faint outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                            />
                          </div>
                        </div>

                        <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                          {filteredHeaderLanguages.length === 0 ? (
                            <p className="py-6 text-center text-[12px] text-muted">No matching languages</p>
                          ) : (
                            filteredHeaderLanguages.map((option) => {
                              const isSelected = option.code === (activeLangOption?.code || lang);
                              return (
                                <button
                                  key={option.code}
                                  type="button"
                                  onClick={() => applyLanguage(option.code)}
                                  className={cn(
                                    "flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-start transition",
                                    isSelected
                                      ? "bg-accent-soft/80 text-accent-strong"
                                      : "text-ink hover:bg-bg",
                                  )}
                                >
                                  <span className="flex min-w-0 items-center gap-2.5">
                                    <span className="text-[18px] leading-none">{option.flag}</span>
                                    <span className="min-w-0">
                                      <span className="block truncate text-[12.5px] font-semibold">
                                        {option.nativeLabel}
                                      </span>
                                      {option.nativeLabel !== option.label ? (
                                        <span className="block truncate text-[11px] text-muted">
                                          {option.label}
                                        </span>
                                      ) : null}
                                    </span>
                                  </span>
                                  <span className="flex shrink-0 items-center gap-1.5">
                                    {option.rtl ? (
                                      <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-muted">
                                        RTL
                                      </span>
                                    ) : null}
                                    {isSelected ? (
                                      <span className="grid size-5 place-items-center rounded-full bg-accent text-accent-ink">
                                        <Check size={11} strokeWidth={2.75} />
                                      </span>
                                    ) : (
                                      <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-muted">
                                        {option.code}
                                      </span>
                                    )}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>

                        {manageLanguagesHref ? (
                          <div className="border-t border-line bg-bg/50 p-2">
                            {renderNavLink({
                              href: manageLanguagesHref,
                              onClick: () => {
                                setLangMenuOpen(false);
                                setLangSearch("");
                              },
                              className:
                                "flex items-center justify-between rounded-xl px-2.5 py-2 text-[12px] font-semibold text-accent transition hover:bg-accent-soft/60",
                              children: (
                                <>
                                  <span>{manageLanguagesLabel}</span>
                                  <ArrowRight size={13} strokeWidth={1.75} />
                                </>
                              ),
                            })}
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}

              {notificationsSlot}

              <div className="relative ms-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen((open) => !open);
                    setLangMenuOpen(false);
                  }}
                  className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full ps-1 pe-2 text-ink transition-colors hover:bg-surface-muted"
                  aria-haspopup="menu"
                  aria-expanded={accountMenuOpen}
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/15 text-accent ring-2 ring-accent/25">
                    <UserRound size={16} strokeWidth={1.75} />
                  </span>
                  <span className="hidden max-w-[130px] truncate text-[13.5px] font-medium text-ink sm:inline">
                    {user.name}
                  </span>
                  <ChevronDown
                    size={14}
                    strokeWidth={1.75}
                    className={cn("text-muted/80 transition-transform", accountMenuOpen ? "rotate-180" : "")}
                  />
                </button>
                {accountMenuOpen ? (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setAccountMenuOpen(false)} />
                    <div className="absolute end-0 top-11 z-40 w-56 space-y-1 overflow-hidden rounded-2xl border border-line bg-surface p-2 shadow-xl">
                      {profileHref
                        ? renderNavLink({
                            href: profileHref,
                            className: "flex h-11 items-center gap-3 rounded-xl px-3 text-[14px] font-medium text-ink hover:bg-bg",
                            onClick: () => setAccountMenuOpen(false),
                            children: (
                              <>
                                <UserRound size={18} strokeWidth={1.75} className="shrink-0 text-accent" /> {tNav("Profile")}
                              </>
                            ),
                          })
                        : null}
                      <button
                        type="button"
                        onClick={() => void onLogout?.()}
                        className="flex h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-start text-[14px] font-medium text-ink hover:bg-bg"
                      >
                        <LogOut size={18} strokeWidth={1.75} className="shrink-0 text-muted" /> {tNav("Log out")}
                      </button>
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          </header>
          <main className="flex-1 min-w-0 overflow-x-clip px-3.5 pt-4 pb-10 sm:px-5 sm:pt-5 lg:px-6">{children}</main>
        </div>
      </div>

      {/* Image 1 Slide-Over Theme & Preferences Settings Drawer */}
      {settingsDrawerOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px] transition-opacity"
            onClick={() => setSettingsDrawerOpen(false)}
          />
          <aside className="relative z-10 flex h-full w-full max-w-[300px] flex-col border-s border-line bg-surface shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-line px-5 py-4">
              <button
                type="button"
                onClick={() => setSettingsDrawerOpen(false)}
                className="inline-flex size-7 items-center justify-center rounded-lg text-muted transition hover:bg-bg hover:text-ink"
                aria-label="Close Settings"
              >
                <X size={16} />
              </button>
              <h2 className="text-[15px] font-semibold text-ink">{tNav("Settings")}</h2>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* Sidebar Layout */}
              <div>
                <h3 className="text-[12.5px] font-semibold text-ink">
                  {tNav("Sidebar Layout")}
                </h3>
                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  {SIDEBAR_LAYOUT_OPTIONS.map((opt) => {
                    const selected = sidebarLayout === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => applySidebarLayout(opt.id)}
                        className={cn(
                          "group flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border p-2 transition",
                          selected
                            ? "border-2 border-accent bg-accent-soft/40 shadow-2xs"
                            : "border-line bg-surface hover:border-muted/60",
                        )}
                      >
                        <SidebarMiniPreview mode={opt.id} accentHex={displayAccentHex} />
                        <span
                          className={cn(
                            "text-[11px] font-medium",
                            selected ? "text-accent font-semibold" : "text-muted",
                          )}
                        >
                          {tNav(opt.label)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Primary Color */}
              <div>
                <h3 className="text-[12.5px] font-semibold text-ink">
                  {tNav("Primary Color")}
                </h3>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {ACCENT_OPTIONS.map((opt) => {
                    const selected = !customColor && activeAccent === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.label}
                        onClick={() => applyAccent(opt.id)}
                        className={cn(
                          "relative flex size-8 cursor-pointer items-center justify-center rounded-lg border transition",
                          selected
                            ? "border-ink/40 ring-2 ring-accent/35 scale-105"
                            : "border-black/10 hover:scale-105",
                        )}
                        style={{ backgroundColor: opt.hex }}
                      >
                        {selected ? <Check size={14} className="text-white drop-shadow-xs" strokeWidth={2.75} /> : null}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-muted">{tNav("Custom:")}</span>
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="color"
                        value={displayAccentHex}
                        onChange={(e) => applyCustomHex(e.target.value)}
                        aria-label="Custom Primary Color"
                        className="h-6 w-8 cursor-pointer rounded border border-line bg-transparent p-0"
                      />
                      <span className="font-mono text-[11px] text-ink/80 uppercase">
                        {displayAccentHex}
                      </span>
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={resetAppearanceAccent}
                    className="cursor-pointer text-[11.5px] font-semibold text-accent hover:underline"
                  >
                    {tNav("Reset")}
                  </button>
                </div>
              </div>

              {/* Dark Mode & Enable RTL Toggles */}
              <div className="space-y-3 border-t border-line pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-ink">
                    {tNav("Dark Mode")}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={theme === "dark"}
                    onClick={toggleTheme}
                    className={cn(
                      "relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors",
                      theme === "dark" ? "bg-accent" : "bg-slate-200 dark:bg-slate-700",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block size-4 rounded-full bg-white shadow-xs transition-transform",
                        theme === "dark" ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5",
                      )}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-ink">
                    {tNav("Enable RTL")}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={rtlEnabled}
                    onClick={() => applyRtl(!rtlEnabled)}
                    className={cn(
                      "relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors",
                      rtlEnabled ? "bg-accent" : "bg-slate-200 dark:bg-slate-700",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block size-4 rounded-full bg-white shadow-xs transition-transform",
                        rtlEnabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0.5 rtl:-translate-x-0.5",
                      )}
                    />
                  </button>
                </div>
              </div>

              {/* Language (managed strictly from Super Admin) */}
              <div className="border-t border-line pt-4">
                <h3 className="text-[12.5px] font-semibold text-ink">
                  {tNav("Language")}
                </h3>
                <div className="mt-2.5 max-h-60 space-y-1 overflow-y-auto pe-1">
                  {managedLanguages.map((l) => {
                    const selected = lang === l.code;
                    return (
                      <button
                        key={l.code}
                        type="button"
                        onClick={() => applyLanguage(l.code)}
                        className={cn(
                          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-start text-[12.5px] transition",
                          selected
                            ? "bg-accent-soft font-semibold text-accent"
                            : "text-ink/85 hover:bg-bg hover:text-ink",
                        )}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <span className="text-base leading-none">{l.flag}</span>
                          <span className="truncate">{l.nativeLabel}</span>
                        </span>
                        {l.code !== "en" ? (
                          <span className="text-[10.5px] text-faint">{l.label}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </aside>
        </div>
      ) : null}
    </div>
    </UnsavedChangesProvider>
  );
}
