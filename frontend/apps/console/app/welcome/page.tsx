"use client";

import { useBrandConfig } from "@selfx/ui";
import {
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ExternalLink,
  Globe,
  MapPin,
  Menu,
  Phone,
  Search,
  ShieldCheck,
  Truck,
  X,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import {
  DEFAULT_LANDING_CMS,
  FALLBACK_PLANS,
  LANDING_THEME_PRESETS,
  mapApiPlansToLanding,
  mergeLandingCms,
  normalizeLandingAssetUrl,
  type ApiPlan,
  type BillingCycle,
  type LandingCmsConfig,
  type LandingPlan,
  type PlanTargetKind,
} from "./landing-data";
import {
  EditorialStatIllustration,
  ShowcaseFeatureIllustration,
} from "./landing-illustrations";

interface DirectoryStore {
  id: string;
  name: string;
  public_slug: string;
  city?: string | null;
  address_line?: string | null;
  logo_url?: string | null;
  items_count?: number;
}

const POPULAR_CITIES = [
  "Bengaluru",
  "Gurgaon",
  "Hyderabad",
  "Delhi NCR",
  "Mumbai",
  "Pune",
  "Chennai",
  "Kolkata",
  "Ahmedabad",
  "Jaipur",
  "Chandigarh",
  "Kochi",
];

interface PublicDownloadLink {
  platform: string;
  url?: string | null;
  store_url?: string | null;
  enabled?: boolean;
}

interface PublicAppItem {
  key: string;
  name: string;
  is_active?: boolean;
  platforms?: string[];
  download_links?: PublicDownloadLink[];
  sort_order?: number;
}

interface ResolvedBadgeLink {
  href: string;
  isExternal: boolean;
  isDirectDownload: boolean;
}

function sanitizePublicAppUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) return null;
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.toString();
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function resolvePlatformBadgeLink(
  apps: PublicAppItem[],
  targetPlatform: "ios" | "android",
): ResolvedBadgeLink {
  const activeApps = apps
    .filter((a) => a.is_active !== false)
    .slice()
    .sort((a, b) => {
      const rank = (app: PublicAppItem) => {
        const k = `${app.key || ""} ${app.name || ""}`.toLowerCase();
        if (/shopper|customer|user|consumer/.test(k)) return 0;
        if (/mobile|android|ios/.test(k)) return 1;
        return 2;
      };
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return (a.sort_order ?? 999) - (b.sort_order ?? 999);
    });

  let directFallback: string | null = null;

  for (const app of activeApps) {
    const enabledPlatforms = Array.isArray(app.platforms) ? app.platforms : [];
    const links = Array.isArray(app.download_links) ? app.download_links : [];
    for (const link of links) {
      if (link.platform !== targetPlatform) continue;
      if (link.enabled === false) continue;
      if (enabledPlatforms.length > 0 && !enabledPlatforms.includes(targetPlatform)) continue;

      const safeStoreUrl = sanitizePublicAppUrl(link.store_url);
      if (safeStoreUrl) {
        return {
          href: safeStoreUrl,
          isExternal: /^https?:\/\//i.test(safeStoreUrl),
          isDirectDownload: false,
        };
      }

      if (!directFallback) {
        const safeDirectUrl = sanitizePublicAppUrl(link.url);
        if (safeDirectUrl) {
          directFallback = safeDirectUrl;
        }
      }
    }
  }

  if (directFallback) {
    return {
      href: directFallback,
      isExternal: /^https?:\/\//i.test(directFallback),
      isDirectDownload: true,
    };
  }

  return {
    href: "/apps",
    isExternal: false,
    isDirectDownload: false,
  };
}

function AppleBadge({ brandName, link }: { brandName: string; link: ResolvedBadgeLink }) {
  return (
    <a
      href={link.href}
      {...(link.isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...(link.isDirectDownload ? { download: true } : {})}
      className="inline-flex items-center gap-2.5 rounded-xl bg-black px-4 py-2 text-white hover:bg-slate-900 transition-colors shadow-sm cursor-pointer"
      title={`Download ${brandName} on Apple App Store`}
    >
      <svg className="h-6 w-6 fill-current shrink-0" viewBox="0 0 24 24">
        <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.61-.75 1.04-1.8 0.92-2.87-.93.04-2.02.63-2.65 1.38-.56.65-.99 1.71-.85 2.74 1.03.08 2.03-.54 2.58-1.25z" />
      </svg>
      <div className="text-left leading-tight">
        <span className="block text-[9.5px] font-medium text-slate-300 uppercase tracking-wider">
          {link.isDirectDownload ? "Direct download" : "Download on the"}
        </span>
        <span className="block text-sm font-bold tracking-tight text-white">
          {link.isDirectDownload ? "iOS App" : "App Store"}
        </span>
      </div>
    </a>
  );
}

function GooglePlayBadge({ brandName, link }: { brandName: string; link: ResolvedBadgeLink }) {
  return (
    <a
      href={link.href}
      {...(link.isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...(link.isDirectDownload ? { download: true } : {})}
      className="inline-flex items-center gap-2.5 rounded-xl bg-black px-4 py-2 text-white hover:bg-slate-900 transition-colors shadow-sm cursor-pointer"
      title={`Get ${brandName} on Google Play`}
    >
      <svg className="h-6 w-6 shrink-0" viewBox="0 0 24 24">
        <path fill="#4285F4" d="M3.6 2.4c-.4.4-.6 1-.6 1.7v15.8c0 .7.2 1.3.6 1.7l8.4-8.8L3.6 2.4z" />
        <path fill="#34A853" d="M15.4 14.6l-3.4-3.4 3.4-3.4 3.8 2.2c1.1.6 1.1 1.7 0 2.3l-3.8 2.3z" />
        <path fill="#FBBC05" d="M3.6 2.4l11.8 6.8-3.4 3.4-8.4-10.2z" />
        <path fill="#EA4335" d="M3.6 21.6l8.4-8.8 3.4 3.4L3.6 23c-.4-.4-.6-1-.6-1.4z" />
      </svg>
      <div className="text-left leading-tight">
        <span className="block text-[9.5px] font-medium text-slate-300 uppercase tracking-wider">
          {link.isDirectDownload ? "DOWNLOAD APK" : "GET IT ON"}
        </span>
        <span className="block text-sm font-bold tracking-tight text-white">
          {link.isDirectDownload ? "Android App" : "Google Play"}
        </span>
      </div>
    </a>
  );
}

function SocialLinkedin() {
  return (
    <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
      <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 8.76a1.64 1.64 0 1 0 0-3.28 1.64 1.64 0 0 0 0 3.28m1.37 9.74v-8.37H5.09v8.37h2.74z" />
    </svg>
  );
}

function SocialInstagram() {
  return (
    <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
      <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
    </svg>
  );
}

function SocialFacebook() {
  return (
    <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
      <path d="M9 8H6v4h3v12h5V12h3.642L18 8h-4V6.333C14 5.374 14.5 5 15.688 5H18V0h-3.808C10.596 0 9 1.583 9 4.615V8z" />
    </svg>
  );
}

function SocialTwitter() {
  return (
    <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function SocialYoutube() {
  return (
    <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24">
      <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
    </svg>
  );
}

function EnterpriseIcon({ name }: { name: string }) {
  const cls = "h-5 w-5 text-[#d4b483] stroke-[1.75]";
  if (name === "shield") return <ShieldCheck className={cls} />;
  if (name === "truck") return <Truck className={cls} />;
  return <Building2 className={cls} />;
}

export default function EnterpriseLandingPage() {
  const brand = useBrandConfig();
  const brandShort = brand.short_name || brand.app_name;
  const brandInitial = (brandShort[0] || "R").toUpperCase();
  const [cms, setCms] = useState<LandingCmsConfig>(DEFAULT_LANDING_CMS);
  const [cmsChecked, setCmsChecked] = useState<boolean>(false);
  const [previewMode, setPreviewMode] = useState<boolean>(false);
  const [scrolled, setScrolled] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  // Live directory search
  const [stores, setStores] = useState<DirectoryStore[]>([]);
  const [storeQuery, setStoreQuery] = useState<string>("");
  const [locationQuery, setLocationQuery] = useState<string>(brand.default_city || "");
  const [cityPickerOpen, setCityPickerOpen] = useState<boolean>(false);
  const [citiesModalOpen, setCitiesModalOpen] = useState<boolean>(false);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const searchRef = useRef<HTMLDivElement | null>(null);
  const locationRef = useRef<HTMLDivElement | null>(null);

  // Showcase active feature
  const [activeShowcaseIdx, setActiveShowcaseIdx] = useState<number>(0);

  // Pricing & FAQ
  const [plans, setPlans] = useState<LandingPlan[]>(FALLBACK_PLANS);
  const [targetKind, setTargetKind] = useState<PlanTargetKind>("single_store");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("annual");
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // QR code data URL
  const [qrDataUrl, setQrDataUrl] = useState<string>("");

  // Live public apps for download badges
  const [publicApps, setPublicApps] = useState<PublicAppItem[]>([]);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/public/apps", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: { apps?: PublicAppItem[] } } | null) => {
        if (active && Array.isArray(body?.data?.apps)) {
          setPublicApps(body.data.apps);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const iosBadgeLink = useMemo(
    () => resolvePlatformBadgeLink(publicApps, "ios"),
    [publicApps],
  );
  const androidBadgeLink = useMemo(
    () => resolvePlatformBadgeLink(publicApps, "android"),
    [publicApps],
  );

  // Hydrate Landing Page CMS from Super Admin
  useEffect(() => {
    let active = true;
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const isPreview = params?.get("preview") === "1";
    if (isPreview) setPreviewMode(true);

    fetch("/api/v1/public/landing-cms", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: { landing_cms?: Partial<LandingCmsConfig>; branding?: { logo_url?: string } } } | null) => {
        if (!active) return;
        if (!body?.data) {
          setCmsChecked(true);
          return;
        }
        const incoming = body.data.landing_cms ?? {};
        const merged = mergeLandingCms({
          ...incoming,
          logo_url: incoming.logo_url || body.data.branding?.logo_url || brand.logo_light_url || "/logo.png",
        });
        if (merged.enabled === false && !isPreview) {
          window.location.replace("/login");
          return;
        }
        setCms(merged);
        if (merged.seo.page_title) {
          document.title = merged.seo.page_title;
        }
        setCmsChecked(true);
      })
      .catch(() => {
        if (active) setCmsChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Real-time store search by name OR location
  useEffect(() => {
    let active = true;
    const q = storeQuery.trim();
    const city = locationQuery.split(",")[0].trim();

    const timer = setTimeout(() => {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (city) params.set("city", city);

      fetch(`/api/v1/public/stores?${params.toString()}`, {
        headers: { Accept: "application/json" },
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { data?: DirectoryStore[] } | null) => {
          if (active && Array.isArray(body?.data)) {
            setStores(body.data);
          }
        })
        .catch(() => {});
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [storeQuery, locationQuery]);

  // Load live pricing plans
  useEffect(() => {
    let active = true;
    fetch("/api/v1/platform/plans", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: ApiPlan[] } | null) => {
        if (!active || !Array.isArray(body?.data) || body.data.length === 0) return;
        setPlans(mapApiPlansToLanding(body.data));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Scroll listener for minimal header transition
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Close store search & location dropdown on outside click
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (locationRef.current && !locationRef.current.contains(e.target as Node)) {
        setCityPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  // Generate crisp QR code for Section 5
  const qrTargetPath = cms.download_cta?.qr_target_path || "/global/store";
  useEffect(() => {
    if (typeof window === "undefined") return;
    const fullUrl = qrTargetPath.startsWith("http")
      ? qrTargetPath
      : `${window.location.origin}${qrTargetPath.startsWith("/") ? qrTargetPath : `/${qrTargetPath}`}`;
    QRCode.toDataURL(fullUrl, {
      width: 240,
      margin: 1,
      color: { dark: "#111827", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [qrTargetPath]);

  const themeTokens = LANDING_THEME_PRESETS[cms.theme] ?? LANDING_THEME_PRESETS.orange;
  const accent = themeTokens.primary;

  const themeStyle = useMemo(
    () =>
      ({
        "--lp-primary": themeTokens.primary,
        "--lp-primary-hover": themeTokens.primaryHover,
      }) as CSSProperties,
    [themeTokens],
  );

  const editorial = cms.editorial ?? DEFAULT_LANDING_CMS.editorial!;
  const showcase = cms.showcase ?? DEFAULT_LANDING_CMS.showcase!;
  const enterprise = cms.enterprise ?? DEFAULT_LANDING_CMS.enterprise!;
  const downloadCta = cms.download_cta ?? DEFAULT_LANDING_CMS.download_cta!;

  const showcaseItems = showcase.items.length > 0 ? showcase.items : DEFAULT_LANDING_CMS.showcase!.items;
  const activeFeature = showcaseItems[activeShowcaseIdx] ?? showcaseItems[0];
  const leftCards = showcaseItems.slice(0, 4);
  const rightCards = showcaseItems.slice(4, 8);

  const visiblePlans = useMemo(
    () => plans.filter((p) => p.targetKind === targetKind),
    [plans, targetKind],
  );

  const filteredStores = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    const city = locationQuery.split(",")[0].trim().toLowerCase();

    return stores
      .filter((s) => {
        const matchName = !q || s.name.toLowerCase().includes(q) || s.public_slug.toLowerCase().includes(q);
        const matchCity = !city || (s.city ?? "").toLowerCase().includes(city) || (s.address_line ?? "").toLowerCase().includes(city);
        if (q && city) return (matchName && matchCity) || matchName || matchCity;
        if (q) return matchName;
        if (city) return matchCity;
        return true;
      })
      .slice(0, 8);
  }, [stores, storeQuery, locationQuery]);

  const handleStoreSearch = (e: FormEvent) => {
    e.preventDefault();
    if (filteredStores.length > 0 && storeQuery.trim()) {
      window.location.href = `/store/${filteredStores[0].public_slug}`;
    } else {
      window.location.href = "/global/store";
    }
  };

  if (!cmsChecked) {
    return <div className="min-h-screen bg-[#0a0a0c]" />;
  }

  return (
    <div style={themeStyle} className="min-h-screen bg-white text-slate-900 antialiased selection:bg-slate-900 selection:text-white">
      {previewMode && (
        <div className="fixed bottom-4 right-4 z-50 rounded-full bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-lg border border-white/15">
          Super Admin CMS Preview Mode
        </div>
      )}

      {/* Minimal Top Header (Over Orange Hero Background - Image 1) */}
      <header
        className={`fixed inset-x-0 top-0 z-40 transition-colors duration-200 ${
          scrolled
            ? "bg-white border-b border-slate-200 text-slate-900 shadow-xs"
            : "bg-transparent text-white"
        }`}
      >
        <div className="mx-auto flex h-18 max-w-7xl items-center justify-between px-4 sm:px-8">
          <Link href="/welcome" className="flex items-center gap-2.5 group" aria-label={brand.app_name}>
            <div className={`flex h-10 w-10 items-center justify-center rounded-2xl shadow-sm transition-transform group-hover:scale-105 ${
              scrolled ? "bg-[#fc8019] text-white" : "bg-white text-[#fc8019]"
            }`}>
              <span className="text-xl font-black">{brandInitial}</span>
            </div>
            <span className={`text-2xl font-black tracking-tight ${
              scrolled ? "text-slate-900" : "text-white"
            }`}>
              {brandShort}
            </span>
          </Link>

          <nav className="hidden lg:flex items-center gap-8 text-[14px] font-semibold">
            <a
              href="#enterprise"
              className={`transition-colors hover:opacity-80 ${
                scrolled ? "text-slate-700" : "text-white"
              }`}
            >
              {brandShort} Corporate
            </a>
            <Link
              href="/login?mode=register"
              className={`transition-colors hover:opacity-80 ${
                scrolled ? "text-slate-700" : "text-white"
              }`}
            >
              Partner with us
            </Link>
            <Link
              href="/franchise-portal"
              className={`transition-colors hover:opacity-80 ${
                scrolled ? "text-slate-700" : "text-white"
              }`}
            >
              Franchise Portal
            </Link>
          </nav>

          <div className="hidden sm:flex items-center gap-3">
            <a
              href="#download-app"
              className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-bold transition-all hover:bg-white/15 ${
                scrolled
                  ? "border-slate-300 text-slate-800 hover:bg-slate-100"
                  : "border-white/40 text-white hover:border-white"
              }`}
            >
              <span>Get the App</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <Link
              href="/login"
              className="rounded-full bg-slate-950 hover:bg-slate-900 px-5 py-2.5 text-xs font-bold text-white shadow-sm transition-all hover:scale-[1.02] active:scale-95"
            >
              Sign in
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className={`sm:hidden rounded-lg p-2 ${
              scrolled ? "text-slate-800 hover:bg-slate-100" : "text-white hover:bg-white/10"
            }`}
            aria-label="Toggle menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="sm:hidden border-t border-slate-200 bg-white px-5 py-4 text-slate-900 shadow-xl">
            <div className="flex flex-col gap-3 text-sm font-semibold">
              <a
                href="#enterprise"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1.5 text-slate-700 hover:text-[#fc8019]"
              >
                {brandShort} Corporate
              </a>
              <Link
                href="/login?mode=register"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1.5 text-slate-700 hover:text-[#fc8019]"
              >
                Partner with us
              </Link>
              <Link
                href="/franchise-portal"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1.5 text-slate-700 hover:text-[#fc8019]"
              >
                Franchise Portal
              </Link>
              <a
                href="/global/store"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1.5 text-slate-700 hover:text-[#fc8019]"
              >
                Live Store Directory
              </a>
              <div className="mt-2 flex flex-col gap-2 border-t border-slate-100 pt-3">
                <Link
                  href="/login"
                  className="rounded-full bg-slate-950 px-4 py-2.5 text-center font-bold text-white"
                >
                  Sign in
                </Link>
                <a
                  href="#download-app"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-full border border-slate-300 px-4 py-2 text-center font-bold text-slate-800"
                >
                  Get the App ↗
                </a>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* ===================================================================== */}
      {/* SECTION 1: VIVID RETAIL HERO WITH DUAL SEARCH (Image 1 Exact)         */}
      {/* ===================================================================== */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#ff5200] via-[#fc8019] to-[#ea580c] pt-28 sm:pt-36 pb-20 sm:pb-32 text-white">
        {/* Top-Left Corner Fresh Grocery Bag Visual (Image 1 Reference) */}
        <div className="pointer-events-none absolute -left-10 sm:-left-12 -top-10 sm:-top-14 w-44 sm:w-64 md:w-80 lg:w-[360px] z-10 select-none drop-shadow-2xl transform -rotate-12">
          <Image
            src="/landing/hero-grocery-bag.webp"
            alt="Fresh grocery bag overflowing with produce"
            width={1024}
            height={1024}
            priority
            sizes="(max-width: 640px) 176px, (max-width: 768px) 256px, (max-width: 1024px) 320px, 360px"
            className="h-auto w-full object-contain"
          />
        </div>

        {/* Top-Right Corner Gourmet Platter Visual (Image 1 Reference) */}
        <div className="pointer-events-none absolute -right-10 sm:-right-12 -top-10 sm:-top-14 w-44 sm:w-64 md:w-80 lg:w-[360px] z-10 select-none drop-shadow-2xl transform rotate-12">
          <Image
            src="/landing/hero-sushi-platter.webp"
            alt="Gourmet dish platter with chopsticks"
            width={1024}
            height={1024}
            priority
            sizes="(max-width: 640px) 176px, (max-width: 768px) 256px, (max-width: 1024px) 320px, 360px"
            className="h-auto w-full object-contain"
          />
        </div>

        {/* Subtle Ambient Radial Glows */}
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(255,255,255,0.18)_0%,_transparent_65%)]" />

        <div className="relative z-20 mx-auto max-w-7xl px-4 sm:px-8 text-center">
          {/* Main Headline (Bold, Friendly, Rounded Typography - Image 1) */}
          <h1 className="mx-auto max-w-4xl text-3xl sm:text-5xl lg:text-[52px] font-black tracking-tight text-white leading-[1.15] drop-shadow-sm">
            {cms.hero.headline && cms.hero.headline !== "India's #1" ? (
              <>
                {cms.hero.headline}
                {cms.hero.headline_accent && <span className="block mt-1 text-white/95">{cms.hero.headline_accent}</span>}
              </>
            ) : (
              <>Order food &amp; groceries. Discover best local stores on {brandShort}.</>
            )}
          </h1>

          {/* DUAL PILL SEARCH BAR (Location Selector on Left | Store Search on Right - Image 1) */}
          <div className="mx-auto mt-8 sm:mt-10 w-full max-w-3xl">
            <div className="relative flex flex-col sm:flex-row items-stretch sm:items-center rounded-2xl sm:rounded-full bg-white p-2 sm:p-2.5 shadow-[0_16px_45px_rgba(0,0,0,0.22)]">
              {/* Left Segment: Delivery Location */}
              <div ref={locationRef} className="relative flex items-center gap-2.5 px-3.5 py-2.5 sm:py-2 sm:w-[42%] border-b sm:border-b-0 sm:border-r border-slate-200">
                <MapPin className="h-5 w-5 text-[#fc8019] shrink-0" />
                <div className="min-w-0 flex-1 text-left">
                  <input
                    type="text"
                    value={locationQuery}
                    onChange={(e) => setLocationQuery(e.target.value)}
                    onFocus={() => setCityPickerOpen(true)}
                    placeholder="Enter delivery location"
                    className="w-full bg-transparent text-sm font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none truncate"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setCityPickerOpen(!cityPickerOpen)}
                  className="p-1 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                  aria-label="Select delivery city"
                >
                  <ChevronDown className="h-4 w-4 shrink-0" />
                </button>

                {/* Popular Cities Dropdown */}
                {cityPickerOpen && (
                  <div className="absolute left-0 top-full mt-2 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white text-left text-slate-900 shadow-2xl z-30">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Popular Delivery Cities
                    </div>
                    <div className="max-h-56 overflow-y-auto py-1">
                      {POPULAR_CITIES.map((city) => (
                        <button
                          key={city}
                          type="button"
                          onClick={() => {
                            setLocationQuery(city);
                            setCityPickerOpen(false);
                          }}
                          className="w-full px-4 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-orange-50 hover:text-[#fc8019] transition flex items-center justify-between"
                        >
                          <span>{city}</span>
                          <span className="text-[10px] text-slate-400 font-normal">Active</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right Segment: Search for store / item */}
              <div ref={searchRef} className="relative flex flex-1 items-center gap-2.5 px-3.5 py-2.5 sm:py-2">
                <input
                  type="text"
                  value={storeQuery}
                  onFocus={() => setSearchOpen(true)}
                  onChange={(e) => setStoreQuery(e.target.value)}
                  placeholder="Search for store, item, grocery or category..."
                  className="w-full bg-transparent text-sm font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleStoreSearch(e);
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={handleStoreSearch}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#fc8019] hover:bg-[#ea580c] text-white transition-colors cursor-pointer shadow-xs"
                  aria-label="Search stores"
                >
                  <Search className="h-4 w-4" />
                </button>

                {/* Live Real-Time Store Search Dropdown */}
                {searchOpen && (
                  <div className="absolute left-0 right-0 top-full mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white text-left text-slate-900 shadow-2xl z-30">
                    <div className="flex items-center justify-between px-4 py-2.5 bg-slate-50 border-b border-slate-100">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        {storeQuery.trim()
                          ? `Stores matching "${storeQuery}"`
                          : locationQuery.trim()
                          ? `Online Stores in ${locationQuery.split(",")[0]}`
                          : "Active Retail Stores"}
                      </span>
                      <span className="text-[11px] font-bold text-[#fc8019]">
                        {filteredStores.length} found
                      </span>
                    </div>

                    {filteredStores.length > 0 ? (
                      <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                        {filteredStores.map((st) => (
                          <a
                            key={st.id}
                            href={`/store/${st.public_slug}`}
                            className="group flex items-center justify-between px-4 py-3 hover:bg-orange-50/70 transition"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-[#fc8019] font-bold text-sm shadow-xs group-hover:scale-105 transition-transform">
                                {st.logo_url ? (
                                  <img src={st.logo_url} alt={st.name} className="h-full w-full rounded-xl object-cover" />
                                ) : (
                                  (st.name?.[0] || "S").toUpperCase()
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="font-bold text-slate-900 truncate group-hover:text-[#fc8019] transition-colors">
                                    {st.name}
                                  </p>
                                  <span className="inline-flex items-center rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                    Live
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500">
                                  <span className="flex items-center gap-0.5 text-slate-600 font-medium truncate">
                                    <MapPin className="h-3 w-3 text-[#fc8019] shrink-0" />
                                    {st.city || "Neighborhood Supermarket"}
                                  </span>
                                  <span>·</span>
                                  <span className="font-mono text-slate-400">/store/{st.public_slug}</span>
                                  {typeof st.items_count === "number" && st.items_count > 0 && (
                                    <>
                                      <span>·</span>
                                      <span className="text-slate-500 font-semibold">{st.items_count} items</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 group-hover:bg-[#fc8019] group-hover:text-white transition shadow-xs ml-3">
                              <ArrowRight className="h-4 w-4" />
                            </span>
                          </a>
                        ))}
                      </div>
                    ) : (
                      <div className="p-5 text-center">
                        <p className="text-xs font-semibold text-slate-700">No stores found matching your location or search query.</p>
                        <p className="text-[11px] text-slate-400 mt-1">Try typing &quot;s-mart&quot;, &quot;tirupati&quot;, or select another city from the left.</p>
                      </div>
                    )}
                    <div className="bg-slate-50 px-4 py-2.5 flex items-center justify-between border-t border-slate-100 text-xs">
                      <span className="text-slate-500 font-medium">Browse neighborhood retail &amp; supermarkets</span>
                      <a
                        href="/global/store"
                        className="font-bold text-[#fc8019] hover:underline"
                      >
                        View All Stores &rarr;
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 2: EDITORIAL MISSION & STATS PILL (Reference Image 2)         */}
      {/* ===================================================================== */}
      <section
        id="editorial"
        className="relative overflow-hidden bg-white py-24 sm:py-36"
      >
        {/* Subtle fine contour line accents matching Image 2 */}
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full opacity-50"
          viewBox="0 0 1440 700"
          fill="none"
          preserveAspectRatio="none"
        >
          <path
            d="M-60 120 C 180 60, 220 340, 80 480 C -20 580, 120 660, 260 620"
            stroke="#e2e8f0"
            strokeWidth="1.2"
          />
          <path
            d="M1500 90 C 1220 40, 1180 280, 1340 420 C 1440 500, 1280 640, 1140 610"
            stroke="#e2e8f0"
            strokeWidth="1.2"
          />
        </svg>

        <div className="relative z-10 mx-auto max-w-6xl px-4 sm:px-6">
          <div className="relative flex flex-col items-center text-center">
            {/* Left & Right subtle framed real retail imagery on desktop */}
            <div className="pointer-events-none hidden lg:block absolute -left-4 top-1/2 -translate-y-1/2 w-52">
              <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-[0_18px_45px_rgba(15,23,42,0.08)] -rotate-2">
                {(() => {
                  const leftSrc = normalizeLandingAssetUrl(editorial.left_image_url, "/landing/card-basket.webp");
                  return (
                    <Image
                      src={leftSrc}
                      alt="Supermarket aisles and fresh produce"
                      width={900}
                      height={675}
                      sizes="208px"
                      unoptimized={/^https?:\/\//i.test(leftSrc)}
                      className="h-36 w-full rounded-xl object-contain bg-slate-50 p-2"
                    />
                  );
                })()}
              </div>
            </div>

            <div className="pointer-events-none hidden lg:block absolute -right-4 top-6 w-52">
              <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-[0_18px_45px_rgba(15,23,42,0.08)] rotate-2">
                {(() => {
                  const rightSrc = normalizeLandingAssetUrl(editorial.right_image_url, "/landing/card-bowl.webp");
                  return (
                    <Image
                      src={rightSrc}
                      alt="Modern retail store checkout"
                      width={900}
                      height={675}
                      sizes="208px"
                      unoptimized={/^https?:\/\//i.test(rightSrc)}
                      className="h-36 w-full rounded-xl object-contain bg-slate-50 p-2"
                    />
                  );
                })()}
              </div>
            </div>

            <h2
              className="max-w-lg text-4xl sm:text-5xl font-bold tracking-tight leading-[1.12]"
              style={{ color: accent }}
            >
              {editorial.heading}
            </h2>

            <p className="mt-5 max-w-lg text-base sm:text-lg text-slate-500 leading-relaxed">
              {editorial.subtitle}
            </p>
          </div>

          {/* Floating Centered 3-Column Stats Bar */}
          <div className="mx-auto mt-16 sm:mt-20 max-w-3xl rounded-3xl border border-slate-200/80 bg-white px-6 py-7 shadow-[0_14px_44px_rgba(15,23,42,0.06)]">
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-slate-200">
              {editorial.stats.map((stat, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-center gap-4 px-4"
                >
                  <div className="text-left">
                    <div className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                      {stat.value}
                    </div>
                    <div className="text-sm text-slate-500">{stat.label}</div>
                  </div>
                  <EditorialStatIllustration name={stat.icon} accent={accent} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 3: INTERACTIVE FEATURE SHOWCASE (Reference Image 3)           */}
      {/* ===================================================================== */}
      <section
        id="platform"
        className="overflow-hidden bg-gradient-to-b from-[#fff7f5] via-[#fafafb] to-white pt-24 sm:pt-32 pb-0 border-t border-slate-100"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2
              className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.12]"
              style={{ color: accent }}
            >
              {showcase.heading}
            </h2>
            <p className="mt-4 text-base sm:text-lg text-slate-500 leading-relaxed">
              {showcase.subtitle}
            </p>
          </div>

          {/* Left 2x2 Staggered Cards | Center Bottom-Cropped iPhone | Right 2x2 Staggered Cards */}
          <div className="mt-14 sm:mt-16 grid grid-cols-1 items-end gap-8 lg:grid-cols-12">
            {/* Left 4 Feature Tiles */}
            <div className="grid grid-cols-2 gap-4 sm:gap-5 pb-4 lg:pb-14 lg:col-span-4">
              {leftCards.map((item, idx) => {
                const isActive = activeShowcaseIdx === idx;
                const stagger = idx % 2 === 0 ? "sm:translate-y-4" : "sm:-translate-y-2";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveShowcaseIdx(idx)}
                    className={`group flex flex-col items-center justify-center rounded-[22px] border bg-white px-4 py-5 text-center transition-all duration-200 ${stagger} ${
                      isActive
                        ? "border-slate-900 shadow-[0_14px_34px_rgba(15,23,42,0.10)] -translate-y-1"
                        : "border-slate-200/70 shadow-[0_10px_28px_rgba(15,23,42,0.05)] hover:border-slate-300 hover:shadow-[0_14px_32px_rgba(15,23,42,0.08)]"
                    }`}
                  >
                    <div className="mb-3 flex items-center justify-center">
                      <ShowcaseFeatureIllustration name={item.icon} accent={accent} />
                    </div>
                    <span className="text-[13px] font-semibold text-slate-800 leading-snug">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Center Sleek Bottom-Cropped iPhone Frame (Exact Reference Image 3 UI) */}
            <div className="flex justify-center lg:col-span-4">
              <div className="relative w-full max-w-[296px] rounded-t-[46px] border-[8px] border-b-0 border-[#1c1f26] bg-white px-5 pt-3 pb-14 shadow-[0_-8px_40px_rgba(15,23,42,0.10)] ring-1 ring-slate-300/80">
                {/* Side hardware button accents */}
                <span className="pointer-events-none absolute -left-[10px] top-20 h-8 w-[3px] rounded-l bg-slate-400" />
                <span className="pointer-events-none absolute -left-[10px] top-32 h-12 w-[3px] rounded-l bg-slate-400" />
                <span className="pointer-events-none absolute -right-[10px] top-24 h-14 w-[3px] rounded-r bg-slate-400" />

                {/* Authentic Top Notch */}
                <div className="mx-auto mb-10 flex h-6 w-32 items-center justify-center rounded-b-2xl bg-[#1c1f26]">
                  <span className="h-1.5 w-12 rounded-full bg-slate-700/80" />
                </div>

                {/* Single Centered Elevated Feature Card inside Phone Screen */}
                <div className="mx-auto max-w-[216px] rounded-3xl border border-slate-100 bg-white px-5 py-7 text-center shadow-[0_16px_42px_rgba(15,23,42,0.09)]">
                  <div className="mx-auto mb-4 flex items-center justify-center">
                    <ShowcaseFeatureIllustration
                      name={activeFeature.icon}
                      accent={accent}
                      size="lg"
                    />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 leading-snug">
                    {activeFeature.title}
                  </h3>
                  <p className="mt-1.5 text-[11px] font-medium text-slate-500">
                    {activeFeature.metric}
                  </p>
                </div>

                {/* Subtle bottom fade into section base */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-white via-white/80 to-transparent" />
              </div>
            </div>

            {/* Right 4 Feature Tiles */}
            <div className="grid grid-cols-2 gap-4 sm:gap-5 pb-4 lg:pb-14 lg:col-span-4">
              {rightCards.map((item, offset) => {
                const idx = offset + 4;
                const isActive = activeShowcaseIdx === idx;
                const stagger = offset % 2 === 0 ? "sm:-translate-y-2" : "sm:translate-y-4";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveShowcaseIdx(idx)}
                    className={`group flex flex-col items-center justify-center rounded-[22px] border bg-white px-4 py-5 text-center transition-all duration-200 ${stagger} ${
                      isActive
                        ? "border-slate-900 shadow-[0_14px_34px_rgba(15,23,42,0.10)] -translate-y-1"
                        : "border-slate-200/70 shadow-[0_10px_28px_rgba(15,23,42,0.05)] hover:border-slate-300 hover:shadow-[0_14px_32px_rgba(15,23,42,0.08)]"
                    }`}
                  >
                    <div className="mb-3 flex items-center justify-center">
                      <ShowcaseFeatureIllustration name={item.icon} accent={accent} />
                    </div>
                    <span className="text-[13px] font-semibold text-slate-800 leading-snug">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 4: DARK ENTERPRISE BAND WITH CURVED ARCHES (Reference Image 4)*/}
      {/* ===================================================================== */}
      <section className="relative bg-[#0a0a0c] text-white">
        {/* Top subtle curve transition from white */}
        <div className="w-full overflow-hidden leading-none bg-white">
          <svg
            viewBox="0 0 1440 72"
            fill="none"
            preserveAspectRatio="none"
            className="block h-10 sm:h-16 w-full"
          >
            <path
              d="M0 0 Q720 96 1440 0 L1440 72 L0 72 Z"
              fill="#0a0a0c"
            />
          </svg>
        </div>

        <div className="mx-auto max-w-4xl px-4 py-20 sm:px-6 sm:py-28 text-center">
          <div className="text-xl sm:text-2xl font-extrabold italic tracking-tight text-white">
            {enterprise.brand_label || brandShort}
          </div>

          <h2 className="mt-1 text-5xl sm:text-7xl font-extrabold tracking-tight text-[#d4b483]">
            {enterprise.tier_title || "ENTERPRISE"}
          </h2>

          <p className="mx-auto mt-4 max-w-md text-sm sm:text-base text-[#b8a586] leading-relaxed">
            {enterprise.subtitle}
          </p>

          <div className="mt-10 flex items-center justify-center gap-3 text-xs font-semibold uppercase tracking-[0.22em] text-white/80">
            <span className="h-px w-8 bg-white/20" />
            <span>{enterprise.benefits_heading || "ENTERPRISE CAPABILITIES"}</span>
            <span className="h-px w-8 bg-white/20" />
          </div>

          <div className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-2 text-left max-w-2xl mx-auto">
            {enterprise.benefits.map((b, i) => (
              <div key={i} className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#d4b483]/30 bg-white/[0.04]">
                  <EnterpriseIcon name={b.icon} />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-white">{b.title}</h3>
                  <p className="mt-1 text-sm text-[#b8a586]/90 leading-relaxed">
                    {b.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom subtle curve transition back to white */}
        <div className="w-full overflow-hidden leading-none bg-white">
          <svg
            viewBox="0 0 1440 72"
            fill="none"
            preserveAspectRatio="none"
            className="block h-10 sm:h-16 w-full"
          >
            <path
              d="M0 72 Q720 -24 1440 72 L1440 0 L0 0 Z"
              fill="#0a0a0c"
            />
          </svg>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* PRICING SECTION (Clean Editorial Cards — Live from Super Admin Plans) */}
      {/* ===================================================================== */}
      <section id="pricing" className="bg-white py-20 sm:py-28">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
              {cms.pricing.heading}
            </h2>

            {/* Clean Toggle Controls */}
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setTargetKind("single_store")}
                  className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                    targetKind === "single_store"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {cms.pricing.single_store_label}
                </button>
                <button
                  type="button"
                  onClick={() => setTargetKind("organization")}
                  className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
                    targetKind === "organization"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {cms.pricing.org_label}
                </button>
              </div>

              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setBillingCycle("monthly")}
                  className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    billingCycle === "monthly"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {cms.pricing.monthly_label}
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle("annual")}
                  className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
                    billingCycle === "annual"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {cms.pricing.annual_label}
                </button>
              </div>
            </div>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
            {visiblePlans.map((plan) => {
              const price = billingCycle === "annual" ? plan.annual : plan.monthly;
              return (
                <div
                  key={plan.id}
                  className={`flex flex-col justify-between rounded-2xl border p-7 ${
                    plan.featured
                      ? "border-slate-900 bg-white shadow-md"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-lg font-bold text-slate-900">{plan.name}</h3>
                      {plan.featured && (
                        <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                          Recommended
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-sm text-slate-500">{plan.description}</p>

                    <div className="mt-6 flex items-baseline gap-1.5">
                      <span className="text-3xl font-bold tracking-tight text-slate-900">
                        {price.monthlyDisplay}
                      </span>
                      {price.amountPaise > 0 && (
                        <span className="text-sm text-slate-500">/mo</span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{price.subLabel}</p>

                    <ul className="mt-6 space-y-2.5 border-t border-slate-100 pt-5">
                      {plan.features.slice(0, 7).map((feat, fi) => (
                        <li key={fi} className="flex items-start gap-2.5 text-sm text-slate-700">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-slate-900" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <Link
                    href={`/login?mode=register&plan=${encodeURIComponent(plan.code)}&cycle=${billingCycle}`}
                    className={`mt-8 block w-full rounded-xl px-4 py-3 text-center text-sm font-semibold transition-colors ${
                      plan.featured
                        ? "bg-slate-900 text-white hover:bg-slate-800"
                        : "border border-slate-300 bg-white text-slate-900 hover:bg-slate-50"
                    }`}
                  >
                    {price.trialDays > 0 ? `Start ${price.trialDays}-day free trial` : "Get started"}
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* FAQ SECTION (Clean Minimal Accordion)                                 */}
      {/* ===================================================================== */}
      <section id="faq" className="border-t border-slate-100 bg-white py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2 className="text-center text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {cms.faq_section.heading}
          </h2>
          <div className="mt-10 divide-y divide-slate-200 border-y border-slate-200">
            {cms.faq_section.items.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={idx} className="py-4">
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 text-left"
                  >
                    <span className="text-sm sm:text-base font-semibold text-slate-900">
                      {item.q}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <p className="mt-3 text-sm leading-relaxed text-slate-600">{item.a}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 5: LAUNCH & QR CARD (Reference Image 5 Top)                   */}
      {/* ===================================================================== */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <div className="overflow-hidden rounded-[32px] border border-slate-200/80 bg-[#f8f9fb] px-7 py-10 sm:px-14 sm:py-14 shadow-[0_12px_40px_rgba(15,23,42,0.04)]">
            <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-12">
              <div className="md:col-span-7">
                <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-950">
                  {downloadCta.heading}
                </h2>
                <p className="mt-3 max-w-md text-base text-slate-600 leading-relaxed">
                  {downloadCta.subtitle}
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-3">
                  <Link
                    href={downloadCta.primary_cta_href || "/login?mode=register"}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
                  >
                    {downloadCta.primary_cta_label || "Start free trial"}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    href={downloadCta.secondary_cta_href || "/global/store"}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50"
                  >
                    {downloadCta.secondary_cta_label || "Browse Live Stores"}
                  </Link>
                </div>
              </div>

              {/* Clean Bottom-Cropped iPhone Frame with Scannable QR Code (Reference Image 5) */}
              <div className="flex justify-center md:col-span-5 md:justify-end">
                <div className="relative -mb-10 sm:-mb-14 w-64 rounded-t-[40px] border-[7px] border-b-0 border-[#1c1f26] bg-white px-5 pt-6 pb-8 text-center shadow-[0_-6px_30px_rgba(15,23,42,0.08)] ring-1 ring-slate-300/80">
                  <span className="pointer-events-none absolute -left-[9px] top-16 h-7 w-[3px] rounded-l bg-slate-400" />
                  <span className="pointer-events-none absolute -right-[9px] top-20 h-11 w-[3px] rounded-r bg-slate-400" />
                  <p className="text-xs font-medium text-slate-600 leading-snug">
                    {downloadCta.qr_caption || "Scan the QR code to preview the live storefront"}
                  </p>
                  <div className="mt-4 flex items-center justify-center rounded-2xl border border-slate-100 bg-white p-2.5 shadow-xs">
                    {qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={`Scan QR code to open ${brandShort}`}
                        className="h-44 w-44 object-contain"
                      />
                    ) : (
                      <div className="h-44 w-44 rounded-lg bg-slate-100" />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* SECTION 6: ELEGANT LIGHT GRAY FOOTER WITH APP DOWNLOAD (Image 2 Exact)*/}
      {/* ===================================================================== */}
      <footer id="footer" className="bg-[#f0f2f5] text-slate-800 border-t border-slate-200/80">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-8 sm:py-20">
          {/* Main 5-Column Grid */}
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:grid-cols-5">
            {/* Column 1: Brand & Copyright */}
            <div className="col-span-2 sm:col-span-1">
              <Link href="/welcome" className="flex items-center gap-2 group" aria-label={brand.app_name}>
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fc8019] text-white font-black text-lg shadow-sm">
                  {brandInitial}
                </div>
                <span className="text-2xl font-black tracking-tight text-slate-900">
                  {brandShort}
                </span>
              </Link>
              <p className="mt-3.5 text-xs text-slate-500 font-medium">
                © {new Date().getFullYear()} {brand.legal_name}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                All rights reserved worldwide.
              </p>
            </div>

            {/* Column 2: Company */}
            <div>
              <h3 className="text-sm font-bold text-slate-900">Company</h3>
              <ul className="mt-4 space-y-2.5 text-xs font-semibold text-slate-600">
                <li>
                  <a href="#about" className="hover:text-[#fc8019] transition-colors">
                    About Us
                  </a>
                </li>
                <li>
                  <a href="#enterprise" className="hover:text-[#fc8019] transition-colors">
                    {brandShort} Corporate
                  </a>
                </li>
                <li>
                  <Link href="/franchise-portal" className="hover:text-[#fc8019] transition-colors">
                    Franchise Portal
                  </Link>
                </li>
                <li>
                  <a href="#careers" className="hover:text-[#fc8019] transition-colors">
                    Careers
                  </a>
                </li>
                <li>
                  <a href="#team" className="hover:text-[#fc8019] transition-colors">
                    Team
                  </a>
                </li>
                <li>
                  <a href="#prime" className="hover:text-[#fc8019] transition-colors">
                    {brandShort} One
                  </a>
                </li>
                <li>
                  <a href="/global/store" className="hover:text-[#fc8019] transition-colors">
                    {brandShort} Quick Mart
                  </a>
                </li>
              </ul>
            </div>

            {/* Column 3: Contact us & Legal */}
            <div>
              <h3 className="text-sm font-bold text-slate-900">Contact us</h3>
              <ul className="mt-4 space-y-2.5 text-xs font-semibold text-slate-600">
                <li>
                  <Link href="/support" className="hover:text-[#fc8019] transition-colors">
                    Help &amp; Support
                  </Link>
                </li>
                <li>
                  <Link href="/login?mode=register" className="hover:text-[#fc8019] transition-colors">
                    Partner With Us
                  </Link>
                </li>
                <li>
                  <Link href="/driver-app" className="hover:text-[#fc8019] transition-colors">
                    Ride With Us
                  </Link>
                </li>
              </ul>

              <h4 className="mt-7 text-sm font-bold text-slate-900">Legal</h4>
              <ul className="mt-3.5 space-y-2.5 text-xs font-semibold text-slate-600">
                <li>
                  <a href="#terms" className="hover:text-[#fc8019] transition-colors">
                    Terms &amp; Conditions
                  </a>
                </li>
                <li>
                  <a href="#cookies" className="hover:text-[#fc8019] transition-colors">
                    Cookie Policy
                  </a>
                </li>
                <li>
                  <a href="#privacy" className="hover:text-[#fc8019] transition-colors">
                    Privacy Policy
                  </a>
                </li>
                <li>
                  <a href="#compliance" className="hover:text-[#fc8019] transition-colors">
                    Security &amp; GST
                  </a>
                </li>
              </ul>
            </div>

            {/* Column 4: Available in: */}
            <div>
              <h3 className="text-sm font-bold text-slate-900">Available in:</h3>
              <ul className="mt-4 space-y-2.5 text-xs font-semibold text-slate-600">
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setLocationQuery("Bengaluru, Karnataka");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="hover:text-[#fc8019] transition-colors text-left cursor-pointer"
                  >
                    Bengaluru
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setLocationQuery("Gurgaon, Haryana");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="hover:text-[#fc8019] transition-colors text-left cursor-pointer"
                  >
                    Gurgaon
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setLocationQuery("Hyderabad, Telangana");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="hover:text-[#fc8019] transition-colors text-left cursor-pointer"
                  >
                    Hyderabad
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setLocationQuery("Delhi NCR");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="hover:text-[#fc8019] transition-colors text-left cursor-pointer"
                  >
                    Delhi
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setLocationQuery("Mumbai, Maharashtra");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="hover:text-[#fc8019] transition-colors text-left cursor-pointer"
                  >
                    Mumbai
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setLocationQuery("Pune, Maharashtra");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="hover:text-[#fc8019] transition-colors text-left cursor-pointer"
                  >
                    Pune
                  </button>
                </li>
              </ul>

              {/* 685+ cities pill button */}
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => setCitiesModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-700 shadow-xs hover:border-[#fc8019] hover:text-[#fc8019] transition cursor-pointer"
                >
                  <span>685+ cities</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Column 5: Life at Brand & Social Links */}
            <div>
              <h3 className="text-sm font-bold text-slate-900">Life at {brandShort}</h3>
              <ul className="mt-4 space-y-2.5 text-xs font-semibold text-slate-600">
                <li>
                  <a href="#explore" className="hover:text-[#fc8019] transition-colors">
                    Explore With {brandShort}
                  </a>
                </li>
                <li>
                  <a href="#news" className="hover:text-[#fc8019] transition-colors">
                    {brandShort} News
                  </a>
                </li>
                <li>
                  <a href="#insights" className="hover:text-[#fc8019] transition-colors">
                    Retail Trends
                  </a>
                </li>
              </ul>

              <h4 className="mt-7 text-sm font-bold text-slate-900">Social Links</h4>
              <div className="mt-3.5 flex items-center gap-3 text-slate-700">
                <a
                  href="https://linkedin.com"
                  target="_blank"
                  rel="noreferrer"
                  aria-label="LinkedIn"
                  className="hover:text-[#fc8019] transition-colors"
                >
                  <SocialLinkedin />
                </a>
                <a
                  href="https://instagram.com"
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Instagram"
                  className="hover:text-[#fc8019] transition-colors"
                >
                  <SocialInstagram />
                </a>
                <a
                  href="https://facebook.com"
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Facebook"
                  className="hover:text-[#fc8019] transition-colors"
                >
                  <SocialFacebook />
                </a>
                <a
                  href="https://youtube.com"
                  target="_blank"
                  rel="noreferrer"
                  aria-label="YouTube"
                  className="hover:text-[#fc8019] transition-colors"
                >
                  <SocialYoutube />
                </a>
                <a
                  href="https://twitter.com"
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Twitter"
                  className="hover:text-[#fc8019] transition-colors"
                >
                  <SocialTwitter />
                </a>
              </div>
            </div>
          </div>

          {/* Full-Width Divider Line (Image 2) */}
          <div className="my-10 border-t border-slate-300/80" />

          {/* Bottom App Download Callout Bar (Image 2 Exact) */}
          <div id="download-app" className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-800">
              For better experience, download the {brandShort} app now
            </h2>

            <div className="flex flex-wrap items-center gap-3">
              <AppleBadge brandName={brandShort} link={iosBadgeLink} />
              <GooglePlayBadge brandName={brandShort} link={androidBadgeLink} />
              <a
                href="/apps"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 shadow-xs transition-colors hover:border-slate-400 hover:bg-slate-50 cursor-pointer"
              >
                <span>All Apps &amp; Desktop POS</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>

        {/* Cities Directory Modal */}
        {citiesModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
            <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Explore 685+ Cities</h3>
                  <p className="text-xs text-slate-500">{brandShort} hyperlocal retail &amp; quick fulfillment is live across India</p>
                </div>
                <button
                  type="button"
                  onClick={() => setCitiesModalOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto py-1">
                {POPULAR_CITIES.concat([
                  "Noida",
                  "Ghaziabad",
                  "Faridabad",
                  "Navi Mumbai",
                  "Thane",
                  "Surat",
                  "Vadodara",
                  "Indore",
                  "Bhopal",
                  "Nagpur",
                  "Visakhapatnam",
                  "Coimbatore",
                  "Mysore",
                  "Mangalore",
                  "Lucknow",
                ]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setLocationQuery(c);
                      setCitiesModalOpen(false);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:border-[#fc8019] hover:bg-orange-50 hover:text-[#fc8019] transition cursor-pointer"
                  >
                    {c}
                  </button>
                ))}
              </div>

              <div className="mt-5 pt-3 border-t border-slate-100 flex justify-end">
                <button
                  type="button"
                  onClick={() => setCitiesModalOpen(false)}
                  className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </footer>
    </div>
  );
}
