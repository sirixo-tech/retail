"use client";

import { formatInr } from "@selfx/types";
import { useBrandConfig } from "@selfx/ui";
import {
  ArrowRight,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe,
  LayoutGrid,
  MapPin,
  MessageCircle,
  Moon,
  Navigation,
  Search,
  Share2,
  ShoppingBag,
  Store,
  Sun,
  X,
} from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

type OrgLocationPill = {
  id: string;
  name: string;
  slug: string;
  type: string;
  stores_count: number;
};

type OrgBanner = {
  id: string;
  title: string;
  subtitle?: string | null;
  image_url: string;
  cta_label?: string | null;
  cta_url?: string | null;
  target_store_slug?: string | null;
  target_store_name?: string | null;
};

type MemberStore = {
  id: string;
  store_id?: string;
  name: string;
  merchant_name?: string;
  slug: string;
  public_slug: string;
  active_storefront_url?: string | null;
  access_method?: string;
  outlets_count: number;
  items_count: number;
  category: string;
  location_id?: string | null;
  root_location_id?: string | null;
  area_name?: string;
  placement_label?: string;
  location: string;
  city?: string;
  logo_url?: string | null;
  banner_url?: string | null;
  open_now: boolean;
  status_reason?: string;
  next_open_label?: string | null;
};

type OrgInfo = {
  id: string;
  name: string;
  legal_name?: string | null;
  org_type?: string;
  slug: string;
  tagline?: string;
  description?: string;
  banner_title?: string;
  banner_subtitle?: string;
  announcement_text?: string | null;
  logo_url?: string | null;
  banner_url?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  address?: string | null;
  city?: string | null;
  directions_url?: string | null;
  social_links?: Record<string, string>;
  white_label?: boolean;
  powered_by_visible?: boolean;
  branding?: {
    primary_color?: string;
    accent_color?: string;
    theme_mode?: string;
  };
};

type CatalogItem = {
  id: string;
  name: string;
  sku: string;
  price_paise: number;
  mrp_paise: number;
  store_id: string;
  store_name: string;
  store_slug: string;
  image_url?: string | null;
  in_stock: boolean;
};

function storeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || "ST";
}

function buildStoreHref(store: MemberStore, orgSlug: string): string {
  const fallback = `/store/${encodeURIComponent(store.public_slug || store.slug)}?from_org=${encodeURIComponent(orgSlug)}`;
  if (typeof window === "undefined") return fallback;
  const host = window.location.hostname;
  const isLocal = host === "localhost" || host === "127.0.0.1";
  if (!isLocal && store.active_storefront_url && store.access_method && store.access_method !== "subfolder") {
    return store.active_storefront_url;
  }
  return fallback;
}

export default function OrganizationStorefrontPage() {
  const brand = useBrandConfig();
  const params = useParams();
  const slug = String(params?.slug || "");

  const [org, setOrg] = useState<OrgInfo | null>(null);
  const [locations, setLocations] = useState<OrgLocationPill[]>([]);
  const [banners, setBanners] = useState<OrgBanner[]>([]);
  const [memberStores, setMemberStores] = useState<MemberStore[]>([]);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [selectedLocId, setSelectedLocId] = useState<string>("all");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [darkMode, setDarkMode] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [bannerIdx, setBannerIdx] = useState(0);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const openShelfRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    async function loadHub() {
      setLoading(true);
      setErrorMessage(null);
      try {
        const res = await fetch(`/api/v1/public/organizations/${encodeURIComponent(slug)}`, {
          headers: { Accept: "application/json" },
        });
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          if (active) {
            setErrorMessage(err?.error?.message || "This organization directory is unavailable.");
            setLoading(false);
          }
          return;
        }
        const json = await res.json();
        const data = json?.data;
        if (!active || !data?.organization) return;

        setOrg(data.organization);
        setLocations(data.locations ?? []);
        setBanners(data.banners ?? []);
        setMemberStores(data.member_stores ?? []);

        const prefTheme = data.organization?.branding?.theme_mode;
        if (prefTheme === "dark") setDarkMode(true);
        else if (prefTheme === "system" && typeof window !== "undefined") {
          setDarkMode(window.matchMedia("(prefers-color-scheme: dark)").matches);
        }

        // Load cross-store catalog for instant product search
        const itemsRes = await fetch(`/api/v1/public/organizations/${encodeURIComponent(slug)}/items`, {
          headers: { Accept: "application/json" },
        }).catch(() => null);
        if (active && itemsRes?.ok) {
          const itemsJson = await itemsRes.json().catch(() => null);
          if (Array.isArray(itemsJson?.data)) {
            setItems(itemsJson.data);
          }
        }
      } catch {
        if (active) setErrorMessage("Could not connect to the organization directory.");
      } finally {
        if (active) setLoading(false);
      }
    }
    if (slug) void loadHub();
    return () => {
      active = false;
    };
  }, [slug]);

  // Press `/` to focus search cleanly (matching Image 10!)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Auto-rotate promo banners
  useEffect(() => {
    if (banners.length <= 1) return;
    const t = setInterval(() => setBannerIdx((i) => (i + 1) % banners.length), 6000);
    return () => clearInterval(t);
  }, [banners.length]);

  const primaryColor = org?.branding?.primary_color || "#F26B21";
  const accentGreen = org?.branding?.accent_color || "#16A34A";

  const openNowStores = useMemo(() => memberStores.filter((s) => s.open_now), [memberStores]);

  const filteredStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memberStores.filter((st) => {
      if (onlyOpen && !st.open_now) return false;
      if (selectedLocId !== "all") {
        if (st.root_location_id !== selectedLocId && st.location_id !== selectedLocId) {
          return false;
        }
      }
      if (q) {
        const hay = `${st.name} ${st.category} ${st.placement_label ?? ""} ${st.area_name ?? ""} ${st.city ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [memberStores, onlyOpen, selectedLocId, searchQuery]);

  const matchingProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    return items
      .filter((it) => `${it.name} ${it.sku} ${it.store_name}`.toLowerCase().includes(q))
      .slice(0, 12);
  }, [items, searchQuery]);

  async function handleShare() {
    const shareUrl = typeof window !== "undefined" ? window.location.href : "";
    if (navigator.share && org) {
      try {
        await navigator.share({ title: org.name, text: org.tagline || `Explore stores at ${org.name}`, url: shareUrl });
        return;
      } catch {
        // fall through to copy
      }
    }
    if (navigator.clipboard && shareUrl) {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 1800);
    }
  }

  function scrollShelf(dir: -1 | 1) {
    if (!openShelfRef.current) return;
    openShelfRef.current.scrollBy({ left: dir * 320, behavior: "smooth" });
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-8 sm:px-8">
        <div className="mx-auto max-w-6xl space-y-5 animate-pulse">
          <div className="h-56 rounded-3xl bg-slate-200" />
          <div className="h-12 rounded-2xl bg-slate-200" />
          <div className="flex gap-2">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-10 w-36 rounded-full bg-slate-200" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-72 rounded-3xl bg-slate-200" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (errorMessage || !org) {
    return (
      <div className="grid min-h-screen place-items-center bg-slate-50 p-6 text-center">
        <div className="max-w-md rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-orange-50 text-orange-600">
            <Building2 className="h-7 w-7" />
          </span>
          <h1 className="mt-4 text-lg font-bold text-slate-900">Directory Unavailable</h1>
          <p className="mt-1.5 text-sm text-slate-600">{errorMessage || "Organization not found."}</p>
        </div>
      </div>
    );
  }

  const whatsappRaw = org.social_links?.whatsapp || org.contact_phone || "";
  const whatsappHref = whatsappRaw
    ? whatsappRaw.startsWith("http")
      ? whatsappRaw
      : `https://wa.me/${whatsappRaw.replace(/[^\d]/g, "")}`
    : null;

  const surfaceBg = darkMode ? "bg-[#0B0F17] text-slate-100" : "bg-[#F8FAFC] text-slate-900";
  const cardBg = darkMode ? "bg-[#131926] border-slate-800" : "bg-white border-slate-200/80";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const pillIdle = darkMode
    ? "border-slate-800 bg-[#131926] text-slate-200 hover:border-slate-700"
    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300";

  return (
    <div className={`min-h-screen transition-colors ${surfaceBg}`}>
      {/* Optional Announcement Ribbon */}
      {org.announcement_text ? (
        <div
          className="px-4 py-2 text-center text-xs font-semibold text-white"
          style={{ backgroundColor: primaryColor }}
        >
          {org.announcement_text}
        </div>
      ) : null}

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Architectural Hero Banner (Image 10) */}
        <section className="relative overflow-hidden rounded-[26px] shadow-md">
          <div className="relative min-h-[210px] sm:min-h-[240px]">
            {org.banner_url ? (
              <img
                src={org.banner_url}
                alt={org.name}
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <div
                className="absolute inset-0"
                style={{
                  background: `linear-gradient(125deg, #0F172A 0%, #1E293B 55%, ${primaryColor}55 100%)`,
                }}
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/55 to-black/25" />

            <div className="relative flex min-h-[210px] flex-col justify-between p-6 sm:min-h-[240px] sm:flex-row sm:items-end sm:p-8">
              <div className="max-w-xl">
                <div className="flex items-center gap-3">
                  {org.logo_url ? (
                    <img
                      src={org.logo_url}
                      alt={org.name}
                      className="h-12 w-12 rounded-2xl border border-white/25 bg-white object-contain p-1 shadow-sm"
                    />
                  ) : null}
                  <div>
                    <p className="text-2xl font-extrabold leading-tight tracking-tight text-white sm:text-3xl">
                      Welcome to
                    </p>
                    <h1
                      className="text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl"
                      style={{ color: primaryColor }}
                    >
                      {org.name}
                    </h1>
                  </div>
                </div>

                {org.powered_by_visible !== false && brand.powered_by_visible ? (
                  <p className="mt-1.5 text-xs font-medium text-white/80">
                    Powered by {brand.short_name}
                  </p>
                ) : null}

                {/* Accent underline flourish matching Image 10 */}
                <div
                  className="mt-2 h-1 w-24 rounded-full"
                  style={{ backgroundColor: primaryColor }}
                />

                {org.address ? (
                  <p className="mt-3.5 flex items-center gap-1.5 text-xs font-medium text-white/90 sm:text-sm">
                    <MapPin className="h-4 w-4 shrink-0" style={{ color: primaryColor }} />
                    <span>{org.address}</span>
                  </p>
                ) : org.tagline ? (
                  <p className="mt-3 text-xs text-white/85 sm:text-sm">{org.tagline}</p>
                ) : null}
              </div>

              {/* Top-Right Floating Controls (Directions + Share + Theme Toggle) */}
              <div className="mt-4 flex items-center gap-2 sm:mt-0 sm:self-start">
                {org.directions_url ? (
                  <a
                    href={org.directions_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full px-4 text-xs font-bold text-white shadow-sm transition hover:opacity-95"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    Directions
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => void handleShare()}
                  title={copiedShare ? "Link copied!" : "Share directory"}
                  className="grid size-10 cursor-pointer place-items-center rounded-full bg-white text-slate-800 shadow-sm transition hover:scale-105"
                >
                  <Share2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  title="Switch light or dark theme"
                  className="grid size-10 cursor-pointer place-items-center rounded-full bg-white/90 text-slate-800 shadow-sm backdrop-blur-xs transition hover:scale-105"
                >
                  {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Promo Banners Carousel (when active banners exist) */}
        {banners.length > 0 ? (
          <section className="relative overflow-hidden rounded-2xl border shadow-2xs" style={{ borderColor: darkMode ? "#1E293B" : "#E2E8F0" }}>
            {(() => {
              const activeBanner = banners[bannerIdx % banners.length]!;
              const destHref = activeBanner.target_store_slug
                ? `/store/${encodeURIComponent(activeBanner.target_store_slug)}?from_org=${encodeURIComponent(org.slug)}`
                : activeBanner.cta_url || undefined;
              return (
                <div className="relative flex min-h-[130px] items-center justify-between overflow-hidden p-5 sm:min-h-[155px] sm:px-7">
                  <img
                    src={activeBanner.image_url}
                    alt={activeBanner.title}
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/50 to-transparent" />
                  <div className="relative z-10 max-w-lg text-white">
                    <h2 className="text-lg font-extrabold sm:text-xl">{activeBanner.title}</h2>
                    {activeBanner.subtitle ? (
                      <p className="mt-1 text-xs text-white/85 sm:text-sm">{activeBanner.subtitle}</p>
                    ) : null}
                    {destHref ? (
                      <a
                        href={destHref}
                        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold text-white shadow transition hover:opacity-95"
                        style={{ backgroundColor: primaryColor }}
                      >
                        {activeBanner.cta_label || "Shop now"}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </a>
                    ) : null}
                  </div>
                  {banners.length > 1 ? (
                    <div className="relative z-10 flex items-center gap-1.5 self-end">
                      {banners.map((b, idx) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setBannerIdx(idx)}
                          aria-label={`Banner ${idx + 1}`}
                          className={`h-2 cursor-pointer rounded-full transition-all ${
                            idx === bannerIdx % banners.length ? "w-6 bg-white" : "w-2 bg-white/45"
                          }`}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })()}
          </section>
        ) : null}

        {/* Search Bar + Open Now Pill (Image 10) */}
        <section className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className={`relative flex-1 rounded-full border shadow-2xs transition ${cardBg}`}>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: primaryColor }} />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search stores or products..."
              className="h-12 w-full rounded-full bg-transparent pl-11 pr-14 text-sm outline-none placeholder:text-slate-400"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-slate-200/70 text-slate-600 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd className={`pointer-events-none absolute right-4 top-1/2 hidden -translate-y-1/2 rounded-md border px-2 py-0.5 font-mono text-[11px] sm:inline-block ${darkMode ? "border-slate-700 bg-slate-800 text-slate-400" : "border-slate-200 bg-slate-50 text-slate-400"}`}>
                /
              </kbd>
            )}
          </div>

          <button
            type="button"
            onClick={() => setOnlyOpen((v) => !v)}
            className={`inline-flex h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full border px-4 text-xs font-bold shadow-2xs transition ${
              onlyOpen
                ? "border-emerald-500 bg-emerald-600 text-white"
                : cardBg
            }`}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: onlyOpen ? "#FFFFFF" : accentGreen }}
            />
            <span>Open now</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                onlyOpen ? "bg-white/20 text-white" : darkMode ? "bg-slate-800 text-slate-200" : "bg-slate-100 text-slate-700"
              }`}
            >
              {openNowStores.length}
            </span>
          </button>
        </section>

        {/* Horizontal Location / Area Filter Pills (Image 10) */}
        <section className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedLocId("all")}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-xs font-bold transition ${
              selectedLocId === "all" ? "border-transparent text-white shadow-sm" : pillIdle
            }`}
            style={selectedLocId === "all" ? { backgroundColor: primaryColor } : undefined}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>All Locations</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                selectedLocId === "all" ? "bg-white/25 text-white" : darkMode ? "bg-slate-800 text-slate-300" : "bg-slate-100 text-slate-600"
              }`}
            >
              {memberStores.length}
            </span>
          </button>

          {locations.map((loc) => {
            const active = selectedLocId === loc.id;
            return (
              <button
                key={loc.id}
                type="button"
                onClick={() => setSelectedLocId(loc.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition ${
                  active ? "border-transparent text-white shadow-sm" : pillIdle
                }`}
                style={active ? { backgroundColor: primaryColor } : undefined}
              >
                <MapPin className="h-3.5 w-3.5" style={!active ? { color: primaryColor } : undefined} />
                <span>{loc.name}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                    active ? "bg-white/25 text-white" : darkMode ? "bg-slate-800 text-slate-300" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {loc.stores_count}
                </span>
              </button>
            );
          })}
        </section>

        {/* Cross-Store Product Search Results (shown cleanly when searching) */}
        {matchingProducts.length > 0 ? (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-extrabold">Matching Products ({matchingProducts.length})</h2>
                <p className={`text-xs ${mutedText}`}>Live catalog matches across participating stores</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
              {matchingProducts.map((it) => (
                <a
                  key={it.id}
                  href={`/store/${encodeURIComponent(it.store_slug)}?from_org=${encodeURIComponent(org.slug)}`}
                  className={`group flex flex-col justify-between overflow-hidden rounded-2xl border p-3 transition hover:shadow-md ${cardBg}`}
                >
                  <div>
                    <div className={`relative aspect-square overflow-hidden rounded-xl ${darkMode ? "bg-slate-900" : "bg-slate-50"}`}>
                      {it.image_url ? (
                        <img src={it.image_url} alt={it.name} className="h-full w-full object-contain p-2 transition group-hover:scale-105" />
                      ) : (
                        <div className="grid h-full w-full place-items-center text-slate-400">
                          <ShoppingBag className="h-7 w-7" />
                        </div>
                      )}
                      {!it.in_stock ? (
                        <span className="absolute right-2 top-2 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                          Out of stock
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-2.5 line-clamp-2 text-xs font-bold leading-snug">{it.name}</p>
                    <p className={`mt-0.5 truncate text-[11px] ${mutedText}`}>{it.store_name}</p>
                  </div>
                  <div className="mt-2.5 flex items-baseline justify-between">
                    <span className="text-sm font-extrabold tabular-nums" style={{ color: primaryColor }}>
                      {formatInr(it.price_paise)}
                    </span>
                    {it.mrp_paise > it.price_paise ? (
                      <span className={`text-[11px] line-through ${mutedText}`}>{formatInr(it.mrp_paise)}</span>
                    ) : null}
                  </div>
                </a>
              ))}
            </div>
          </section>
        ) : null}

        {/* "Open now" Horizontal Carousel Shelf (Image 10) — shown when unfiltered */}
        {!searchQuery && selectedLocId === "all" && !onlyOpen && openNowStores.length > 0 ? (
          <section className="space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold tracking-tight">Open now</h2>
                <p className={`text-xs ${mutedText}`}>Taking orders right this minute</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollShelf(-1)}
                  aria-label="Scroll left"
                  className={`grid size-9 cursor-pointer place-items-center rounded-full border transition hover:shadow-xs ${cardBg}`}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollShelf(1)}
                  aria-label="Scroll right"
                  className={`grid size-9 cursor-pointer place-items-center rounded-full border transition hover:shadow-xs ${cardBg}`}
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div
              ref={openShelfRef}
              className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2"
            >
              {openNowStores.map((st) => (
                <StoreDirectoryCard
                  key={`shelf-${st.store_id || st.id}`}
                  store={st}
                  orgSlug={org.slug}
                  primaryColor={primaryColor}
                  accentGreen={accentGreen}
                  darkMode={darkMode}
                  cardClass="w-[260px] shrink-0 snap-start sm:w-[270px]"
                />
              ))}
            </div>
          </section>
        ) : null}

        {/* All Participating Stores Grid */}
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight">
                {selectedLocId === "all"
                  ? "All stores"
                  : locations.find((l) => l.id === selectedLocId)?.name || "Stores"}
              </h2>
              <p className={`text-xs ${mutedText}`}>
                {filteredStores.length} participating retail store{filteredStores.length === 1 ? "" : "s"}
              </p>
            </div>
          </div>

          {filteredStores.length === 0 ? (
            <div className={`rounded-3xl border border-dashed p-12 text-center ${cardBg}`}>
              <Store className="mx-auto h-9 w-9 text-slate-400" />
              <p className="mt-2.5 text-sm font-bold">No stores match your filter</p>
              <p className={`mt-1 text-xs ${mutedText}`}>Try clearing the search or choosing All Locations.</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSelectedLocId("all");
                  setOnlyOpen(false);
                }}
                className="mt-4 inline-flex cursor-pointer items-center rounded-full px-4 py-2 text-xs font-bold text-white"
                style={{ backgroundColor: primaryColor }}
              >
                Show all stores
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {filteredStores.map((st) => (
                <StoreDirectoryCard
                  key={st.store_id || st.id}
                  store={st}
                  orgSlug={org.slug}
                  primaryColor={primaryColor}
                  accentGreen={accentGreen}
                  darkMode={darkMode}
                />
              ))}
            </div>
          )}
        </section>

        {/* Clean Retail Footer */}
        <footer className={`mt-10 flex flex-wrap items-center justify-between gap-4 border-t pt-6 pb-10 text-xs ${darkMode ? "border-slate-800 text-slate-400" : "border-slate-200 text-slate-500"}`}>
          <div>
            <p className={`font-bold ${darkMode ? "text-slate-200" : "text-slate-800"}`}>{org.legal_name || org.name}</p>
            <p className="mt-0.5">
              {org.contact_email || ""}
              {org.contact_email && org.contact_phone ? " · " : ""}
              {org.contact_phone || ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {org.social_links?.website ? (
              <a href={org.social_links.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                <Globe className="h-3.5 w-3.5" />
                Website
              </a>
            ) : null}
            {org.social_links?.instagram ? (
              <a href={org.social_links.instagram} target="_blank" rel="noreferrer" className="hover:underline">
                Instagram
              </a>
            ) : null}
            {org.social_links?.facebook ? (
              <a href={org.social_links.facebook} target="_blank" rel="noreferrer" className="hover:underline">
                Facebook
              </a>
            ) : null}
            {org.powered_by_visible !== false && brand.powered_by_visible ? (
              <span className="font-medium">
                Powered by {brand.app_name}
              </span>
            ) : null}
          </div>
        </footer>
      </main>

      {/* Optional Floating WhatsApp Support Pill (Image 10 bottom right) */}
      {whatsappHref ? (
        <a
          href={whatsappHref}
          target="_blank"
          rel="noreferrer"
          className="fixed bottom-5 right-5 z-40 inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:scale-105"
          style={{ backgroundColor: accentGreen }}
        >
          <MessageCircle className="h-4 w-4" />
          Ask us
        </a>
      ) : null}
    </div>
  );
}

function StoreDirectoryCard({
  store,
  orgSlug,
  primaryColor,
  accentGreen,
  darkMode,
  cardClass = "",
}: {
  store: MemberStore;
  orgSlug: string;
  primaryColor: string;
  accentGreen: string;
  darkMode: boolean;
  cardClass?: string;
}) {
  const href = buildStoreHref(store, orgSlug);

  return (
    <article
      className={`group flex flex-col justify-between overflow-hidden rounded-3xl border shadow-2xs transition hover:-translate-y-0.5 hover:shadow-md ${
        darkMode ? "border-slate-800 bg-[#131926]" : "border-slate-200/80 bg-white"
      } ${cardClass}`}
    >
      <div>
        {/* Soft Warm Showcase Header (Image 10) */}
        <div
          className="relative flex h-40 items-center justify-center overflow-hidden p-5"
          style={{
            background: darkMode
              ? `linear-gradient(145deg, ${primaryColor}22 0%, #1E293B 100%)`
              : `linear-gradient(145deg, ${primaryColor}16 0%, #FFF7ED 55%, #FCE7F3 100%)`,
          }}
        >
          {/* Live Open / Closed Pill */}
          <span
            className={`absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold shadow-2xs ${
              store.open_now
                ? "bg-white/95 text-emerald-700"
                : "bg-slate-900/80 text-white"
            }`}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: store.open_now ? accentGreen : "#94A3B8" }}
            />
            {store.open_now ? "Open" : "Closed"}
          </span>

          {/* Centered Brand Logo / Monogram */}
          {store.logo_url ? (
            <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-2xl bg-white p-2 shadow-sm transition group-hover:scale-105">
              <img src={store.logo_url} alt={store.name} className="h-full w-full object-contain" />
            </div>
          ) : (
            <div
              className="grid size-16 place-items-center rounded-full bg-white text-lg font-extrabold shadow-sm transition group-hover:scale-105"
              style={{ color: primaryColor }}
            >
              {storeInitials(store.name)}
            </div>
          )}
        </div>

        {/* Store Details */}
        <div className="p-4">
          <h3 className="truncate text-sm font-extrabold">{store.name}</h3>
          <p className={`mt-1 flex items-start gap-1.5 text-xs ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="line-clamp-2">{store.placement_label || store.location || store.city || "Main Hub"}</span>
          </p>
          <div className={`mt-2 flex flex-wrap items-center gap-2 text-[11px] ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
            <span className={`rounded-full px-2 py-0.5 font-semibold ${darkMode ? "bg-slate-800 text-slate-300" : "bg-slate-100 text-slate-700"}`}>
              {store.category || "Retail Store"}
            </span>
            {store.items_count > 0 ? <span>{store.items_count} products</span> : null}
          </div>
          {!store.open_now && store.next_open_label ? (
            <p className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              <Clock className="h-3 w-3" />
              {store.next_open_label}
            </p>
          ) : null}
        </div>
      </div>

      {/* Shop Now CTA (Image 10) */}
      <div className="px-4 pb-4">
        <a
          href={href}
          className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full text-xs font-bold text-white shadow-xs transition hover:opacity-95"
          style={{ backgroundColor: primaryColor }}
        >
          Shop now
          <ArrowRight className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
