"use client";

import { DEFAULT_BRAND_CONFIG, confirmAction, notify, useBrandConfig } from "@selfx/ui";
import {
  Check,
  ExternalLink,
  Globe,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, resolveConsolePath, warmCsrf } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

const BRAND_NAME = DEFAULT_BRAND_CONFIG.app_name;
const BRAND_SHORT = DEFAULT_BRAND_CONFIG.short_name;
const BRAND_LEGAL = DEFAULT_BRAND_CONFIG.legal_name;
const BRAND_CITY = DEFAULT_BRAND_CONFIG.default_city;

type LandingThemeId = "orange" | "rose" | "slate" | "emerald" | "blue" | "violet";

interface ThemeOption {
  id: LandingThemeId;
  name: string;
  description: string;
  primary: string;
}

const THEME_OPTIONS: ThemeOption[] = [
  {
    id: "orange",
    name: "Signature Orange (Default)",
    description: "Clean editorial white & obsidian paired with signature orange accent.",
    primary: "#ea580c",
  },
  {
    id: "rose",
    name: "Editorial Crimson",
    description: "Crisp white & black canvas paired with refined crimson headings.",
    primary: "#e11d48",
  },
  {
    id: "slate",
    name: "Graphite Monochrome",
    description: "Pure architectural monochrome using deep charcoal slate.",
    primary: "#334155",
  },
  {
    id: "emerald",
    name: "Forest Emerald",
    description: "Neutral editorial surfaces paired with deep retail emerald.",
    primary: "#059669",
  },
  {
    id: "blue",
    name: "Enterprise Cobalt",
    description: "Crisp neutral surfaces paired with corporate cobalt blue.",
    primary: "#2563eb",
  },
  {
    id: "violet",
    name: "Deep Indigo",
    description: "Neutral white & obsidian paired with restrained indigo.",
    primary: "#673de6",
  },
];

const DEFAULT_CMS = {
  enabled: true,
  theme: "orange" as LandingThemeId,
  logo_url: DEFAULT_BRAND_CONFIG.logo_light_url || "/logo.png",
  seo: {
    page_title: `${BRAND_NAME} — Cloud POS, Inventory & Online Storefront Platform`,
    meta_description:
      "Unified retail operating platform combining offline-first Counter POS, multi-branch warehouse inventory, GST accounting, hyperlocal online storefronts, and Driver PWA dispatch.",
  },
  navigation: {
    top_bar_text: "",
    top_bar_cta: "See plans",
    live_store_label: "Live Store",
    login_label: "Log in",
    trial_cta_label: "Start free trial",
    links: [
      { label: "Platform", href: "#platform" },
      { label: "Pricing", href: "#pricing" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  hero: {
    badge: "Unified Cloud POS, Inventory & Commerce",
    tech_badge: `${BRAND_NAME.toUpperCase()} CLOUD`,
    headline: "Discover Local Stores & Supermarkets. Order Online, Pickup or Scan & Pay.",
    headline_accent: "",
    subtitle:
      "Run offline-first counter POS, multi-branch warehouses & dark stores, GST accounting, and online storefronts from one unified retail platform.",
    bg_image_url: "/landing-hero-bg.webp",
    scroll_label: "Scroll down",
    store_placeholder: "Search retail stores, brands, or enter your store name",
    location_placeholder: "Enter delivery location or city",
    default_location: BRAND_CITY,
    cards: [
      {
        id: "card_1",
        title: "HYPERLOCAL ONLINE STORE",
        subtitle: "INSTANT STOREFRONT & DELIVERY",
        badge: "15-MIN QUICK COMMERCE",
        link: "/store/s-mart",
        image: "/landing/card-bowl.webp",
      },
      {
        id: "card_2",
        title: "COUNTER POS & BILLING",
        subtitle: "OFFLINE-FIRST COUNTER CHECKOUT",
        badge: "FAST BARCODE & DUAL CFD",
        link: "/pos",
        image: "/landing/card-basket.webp",
      },
      {
        id: "card_3",
        title: "WAREHOUSE & DARK STORE",
        subtitle: "CENTRALIZED DISPATCH & FULFILLMENT",
        badge: "DEPARTMENT ROUTING & INVENTORY",
        link: "/warehouses",
        image: "/landing/card-plate.webp",
      },
    ],
    launch_btn_label: "Search",
    search_hint: "Search by retail store, brand, or organization name",
    left_image_url: "/landing-hero-retail-left.webp",
    right_image_url: "/landing-hero-retail-right.webp",
    primary_cta_label: "Start free trial",
    secondary_cta_label: "Log in to Console",
    login_cta_label: "Log in to Console",
    trust_items: ["14-day free trial", "Offline POS queue", "58mm & 80mm ESC/POS"],
    benchmarks: [{ value: "< 35ms", label: "Scan speed" }],
  },
  editorial: {
    heading: "Better retail for more stores",
    subtitle:
      "Built for supermarkets, dark stores, and multi-branch chains — uniting counter billing, warehouse stock, and hyperlocal delivery.",
    left_image_url: "/landing-hero-retail-left.webp",
    right_image_url: "/landing-hero-retail-right.webp",
    stats: [
      { value: "18+", label: "integrated modules", icon: "store" },
      { value: "< 35ms", label: "offline POS scan", icon: "map" },
      { value: "100%", label: "real-time stock sync", icon: "bag" },
    ],
  },
  showcase: {
    heading: `What's waiting for you on ${BRAND_SHORT}?`,
    subtitle:
      "Our platform is engineered with operational tools that help retail teams sell faster and manage stock with complete accuracy.",
    items: [
      {
        id: "pos",
        label: "Offline POS",
        title: "Offline-First Counter POS",
        description:
          "Scan EAN/GTIN barcodes in milliseconds, split Cash/UPI/Card/Wallet tenders, and keep billing even during internet outages.",
        metric: "< 35ms scan · IndexedDB queue",
        icon: "pos",
        bullets: ["58mm & 80mm ESC/POS receipts", "Hold & recall baskets", "Shift float & Z-close"],
      },
      {
        id: "warehouse",
        label: "3D Warehouse",
        title: "Warehouse & 6-Stage Transfers",
        description:
          "Map in-house and outsourced hubs with zones, aisles, racks, bins, and strict in-transit transfer verification before stock credits.",
        metric: "Zones · Bins · 3D Floor View",
        icon: "warehouse",
        bullets: ["FEFO & FIFO batch picking", "Department routing", "Condition buckets"],
      },
      {
        id: "gst",
        label: "GST & Tally",
        title: "GST Accounting & BI Reports",
        description:
          "Generate GSTR-1, HSN tax summaries, CGST/SGST/IGST ledgers, P&L statements, and Tally Prime exports with zero manual reconciliation.",
        metric: "GSTR-1 · HSN · Tally XML",
        icon: "gst",
        bullets: ["Automated tax slabs", "Daily Z-report ledger", "Margin & shrinkage analytics"],
      },
      {
        id: "loyalty",
        label: "Loyalty & CRM",
        title: "Customer CRM, Wallet & Loyalty",
        description:
          "Reward repeat shoppers with tiered loyalty points, store wallet credits, personalized coupons, and OTP-verified customer accounts.",
        metric: "Points · Tiers · Store Wallet",
        icon: "loyalty",
        bullets: ["Walk-in & registered profiles", "Store wallet credits", "Loyalty points engine"],
      },
      {
        id: "storefront",
        label: "Online Store",
        title: "Omnichannel Web Storefront",
        description:
          "Launch a live online storefront synced directly to store stock with Counter, VerdantMart, WonderKids, and ElectroPulse themes.",
        metric: "Live Stock · Multi-Theme",
        icon: "storefront",
        bullets: ["Pincode & radius rules", "UPI, Cards & COD checkout", "Live order tracking"],
      },
      {
        id: "delivery",
        label: "Driver PWA",
        title: "In-House Driver PWA & 3PL",
        description:
          "Assign online orders to delivery staff with live route navigation, OTP Proof of Delivery, and real-time dispatch maps.",
        metric: "OTP POD · Live GPS Map",
        icon: "delivery",
        bullets: ["Delivery-scoped staff login", "Order-wise picking board", "Customer ETA updates"],
      },
      {
        id: "hrm",
        label: "HRM & Payroll",
        title: "HRM, Shifts & Staff Portal",
        description:
          "Manage employee profiles, shifts, attendance clock-ins, leave approvals, and monthly payroll with an isolated Staff Self-Service Portal.",
        metric: "Attendance · Leaves · Payroll",
        icon: "hrm",
        bullets: ["44 granular RBAC permissions", "Shift scheduling", "Payslip generation"],
      },
      {
        id: "procurement",
        label: "Supplier POs",
        title: "Procurement & Supplier Portal",
        description:
          "Create purchase requisitions, issue POs, log partial GRN discrepancies, process purchase returns, and collaborate via the Supplier Portal.",
        metric: "PR · PO · GRN · Returns",
        icon: "procurement",
        bullets: ["Supplier payables ledger", "Debit notes & returns", "Replenishment alerts"],
      },
    ],
  },
  enterprise: {
    brand_label: BRAND_SHORT,
    tier_title: "ENTERPRISE",
    subtitle: "Built for Supermarkets, Quick Commerce & Multi-Branch Chains",
    benefits_heading: "ENTERPRISE CAPABILITIES",
    benefits: [
      {
        title: "Multi-Branch & Warehouse Sync",
        description: "Govern unlimited outlets, legal entities, and 6-stage in-transit transfers from one HQ console.",
        icon: "building",
      },
      {
        title: "Dedicated Partner Portals",
        description: "Isolated web portals for Suppliers, Franchises, Staff, and Registered Customers.",
        icon: "shield",
      },
    ],
  },
  pricing: {
    heading: "Choose the right plan for your retail scale",
    single_store_label: "Single Store",
    org_label: "Organizations",
    monthly_label: "Monthly billing",
    annual_label: "Annual billing",
    savings_badge: "Save up to 17% yearly",
    trust_items: ["Instant store setup", "14-day trial on paid plans", "Upgrade anytime"],
  },
  faq_section: {
    heading: `${BRAND_SHORT} platform FAQs`,
    items: [
      {
        q: "How does Offline-First POS billing keep working during internet outages?",
        a: "Every POS terminal caches your store catalog, tax rates, and customer list in browser IndexedDB. Bills created offline are queued locally with receipts printed immediately over USB or LAN thermal printers, and automatically reconciled to the backend once connectivity resumes.",
      },
      {
        q: "Do online orders and walk-in POS bills share the same live inventory?",
        a: "Yes. Both Counter POS and your Online Storefront read and reserve stock against the same branch ledger. When the last unit sells at the counter, it updates availability online immediately.",
      },
      {
        q: "How does the Driver App PWA and Delivery Map work for local deliveries?",
        a: "Staff created with delivery permissions can log directly into the Driver App PWA using their staff email and password. Store managers track active delivery pins while riders receive assigned orders, customer routes, and OTP verification.",
      },
      {
        q: "Which thermal printers and invoice formats are supported out of the box?",
        a: `${BRAND_SHORT} supports 58mm, 80mm ESC/POS thermal receipts, and A4 GST tax invoices via WebUSB, network LAN printers, or standard browser print.`,
      },
    ],
  },
  download_cta: {
    heading: "Launch your store now",
    subtitle: `Experience seamless counter billing, warehouse control, and live online ordering on ${BRAND_SHORT}.`,
    primary_cta_label: "Start free trial",
    primary_cta_href: "/login?mode=register",
    secondary_cta_label: "Browse Live Stores",
    secondary_cta_href: "/global/store",
    qr_caption: "Scan to preview the live storefront",
    qr_target_path: "/global/store",
  },
  footer_cta: {
    cta_heading: "Launch your store now",
    cta_subtitle: "Start your 14-day free trial or sign in to configure your branches.",
    primary_cta_label: "Start free trial",
    secondary_cta_label: "Log in to Console",
    checklist_title: "Store Launch Readiness",
    checklist_badge: "14-Day Trial",
    checklist_steps: [],
    brand_title: `${BRAND_NAME} Platform`,
    brand_subtitle: "Cloud POS, Inventory, GST Accounting & Omnichannel Storefront",
    badges: ["GST Ready", "Tally Prime", "UPI & Razorpay", "58mm / 80mm ESC/POS"],
    copyright_text: `© ${new Date().getFullYear()} ${BRAND_LEGAL}. All rights reserved.`,
    columns: [
      {
        title: "Platform",
        links: [
          { label: "Pricing & Plans", href: "#pricing" },
          { label: "Offline POS", href: "#platform" },
          { label: "3D Warehouse", href: "#platform" },
          { label: "GST & Reports", href: "#platform" },
        ],
      },
      {
        title: "For Retailers",
        links: [
          { label: "Live Online Store", href: "/global/store", external: true },
          { label: "Start Free Trial", href: "/login?mode=register" },
          { label: "Log in to Console", href: "/login" },
          { label: "Order Tracking", href: "/track", external: true },
        ],
      },
      {
        title: "Portals",
        links: [
          { label: "Driver App PWA", href: "/driver-app", external: true },
          { label: "Customer Portal", href: "/customer-portal", external: true },
          { label: "Franchise Portal", href: "/franchise-portal", external: true },
        ],
      },
      {
        title: "Resources",
        links: [
          { label: "Platform FAQs", href: "#faq" },
          { label: "Thermal Printing", href: "#faq" },
          { label: "Offline Sync", href: "#faq" },
        ],
      },
      {
        title: "Company",
        links: [
          { label: BRAND_NAME, href: "/welcome" },
          { label: "Contact Onboarding", href: "/login?mode=register" },
        ],
      },
    ],
  },
};

type CmsData = typeof DEFAULT_CMS;

const TABS = [
  { id: "general", label: "Theme & SEO" },
  { id: "hero", label: "1. Hero Banner" },
  { id: "editorial", label: "2. Mission & Stats" },
  { id: "showcase", label: "3. Feature Showcase" },
  { id: "enterprise", label: "4. Enterprise Band" },
  { id: "pricing_faq", label: "5. Pricing & FAQ" },
  { id: "launch_footer", label: "6. Launch QR & Footer" },
] as const;

export type TabId = (typeof TABS)[number]["id"];

const inputCls =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none";
const labelCls = "mb-1 block text-xs font-semibold text-slate-700";

export function LandingCmsEditor({ sectionId }: { sectionId?: TabId }) {
  const brand = useBrandConfig();
  const [cms, setCms] = useState<CmsData>(DEFAULT_CMS);
  const [activeTab, setActiveTab] = useState<TabId>(sectionId ?? "general");
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    void api<{ data?: { landing_cms?: Partial<CmsData> } }>("/api/v1/public/landing-cms")
      .then((res) => {
        const stored = res.data?.landing_cms;
        if (!stored || typeof stored !== "object") return;
        setCms((prev) => ({
          ...prev,
          ...stored,
          enabled: stored.enabled !== false,
          theme: (stored.theme as LandingThemeId) || prev.theme,
          logo_url: stored.logo_url || prev.logo_url,
          seo: { ...prev.seo, ...(stored.seo ?? {}) },
          navigation: {
            ...prev.navigation,
            ...(stored.navigation ?? {}),
            links:
              Array.isArray(stored.navigation?.links) && stored.navigation.links.length > 0
                ? stored.navigation.links
                : prev.navigation.links,
          },
          hero: {
            ...prev.hero,
            ...(stored.hero ?? {}),
            cards:
              Array.isArray(stored.hero?.cards) && stored.hero.cards.length > 0
                ? stored.hero.cards
                : prev.hero.cards,
          },
          editorial: {
            ...prev.editorial,
            ...(stored.editorial ?? {}),
            stats:
              Array.isArray(stored.editorial?.stats) && stored.editorial.stats.length > 0
                ? stored.editorial.stats
                : prev.editorial.stats,
          },
          showcase: {
            ...prev.showcase,
            ...(stored.showcase ?? {}),
            items:
              Array.isArray(stored.showcase?.items) && stored.showcase.items.length > 0
                ? stored.showcase.items
                : prev.showcase.items,
          },
          enterprise: {
            ...prev.enterprise,
            ...(stored.enterprise ?? {}),
            benefits:
              Array.isArray(stored.enterprise?.benefits) && stored.enterprise.benefits.length > 0
                ? stored.enterprise.benefits
                : prev.enterprise.benefits,
          },
          pricing: { ...prev.pricing, ...(stored.pricing ?? {}) },
          faq_section: {
            ...prev.faq_section,
            ...(stored.faq_section ?? {}),
            items:
              Array.isArray(stored.faq_section?.items) && stored.faq_section.items.length > 0
                ? stored.faq_section.items
                : prev.faq_section.items,
          },
          download_cta: { ...prev.download_cta, ...(stored.download_cta ?? {}) },
          footer_cta: {
            ...prev.footer_cta,
            ...(stored.footer_cta ?? {}),
            columns:
              Array.isArray(stored.footer_cta?.columns) && stored.footer_cta.columns.length > 0
                ? stored.footer_cta.columns
                : prev.footer_cta.columns,
            badges:
              Array.isArray(stored.footer_cta?.badges) && stored.footer_cta.badges.length > 0
                ? stored.footer_cta.badges
                : prev.footer_cta.badges,
          },
        }));
      })
      .catch(() => {});
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      await warmCsrf();
      await api("/api/v1/platform/landing-cms", {
        method: "PUT",
        body: JSON.stringify({ landing_cms: cms }),
      });
      notify.success("Landing page CMS saved and published.");
    } catch {
      notify.error("Failed to save CMS settings. Please retry.");
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    const confirmed = await confirmAction({
      title: "Reset landing page content?",
      message: "Reset all landing page content to the clean editorial defaults?",
      confirmLabel: "Reset",
      tone: "warning",
    });
    if (confirmed) {
      setCms(DEFAULT_CMS);
      notify.info("Defaults restored. Click Publish Changes to save.");
    }
  }

  const [previewUrl, setPreviewUrl] = useState("/welcome?preview=1");

  useEffect(() => {
    setPreviewUrl(resolveConsolePath("/welcome?preview=1"));
  }, []);

  return (
    <div className="space-y-6 pb-16">
      <AdminPageHeader
        icon={Globe}
        title="Landing Page CMS"
        subtitle={`Manage every section of the public ${brand.short_name} editorial landing page.`}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={previewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Preview Live
            </a>
            <button
              type="button"
              onClick={() => void handleReset()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Defaults
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Publishing..." : "Publish Changes"}
            </button>
          </div>
        }
      />

      {/* Clean Horizontal Section Tabs (hidden in dedicated single-section editor) */}
      {!sectionId && (<div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-surface p-1.5">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === tab.id
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>)}

      {/* TAB 1: THEME, VISIBILITY & SEO */}
      {activeTab === "general" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Landing Page Visibility</h3>
                  <p className="text-xs text-slate-500">
                    When disabled, visitors at /welcome are redirected straight to /login.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCms((c) => ({ ...c, enabled: !c.enabled }))}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    cms.enabled ? "bg-slate-900" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      cms.enabled ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <h3 className="text-sm font-bold text-slate-900">Heading Accent Color</h3>
              <p className="text-xs text-slate-500">
                Clean editorial white & obsidian layout with one restrained accent for section headings.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {THEME_OPTIONS.map((t) => {
                  const selected = cms.theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setCms((c) => ({ ...c, theme: t.id }))}
                      className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                        selected ? "border-slate-900 bg-slate-50" : "border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <span
                        className="mt-0.5 h-5 w-5 shrink-0 rounded-full border border-black/10"
                        style={{ backgroundColor: t.primary }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">{t.name}</span>
                          {selected && <Check className="h-3.5 w-3.5 text-slate-900" />}
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500">{t.description}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <h3 className="text-sm font-bold text-slate-900">SEO & Branding</h3>
              <div>
                <label className={labelCls}>Brand Logo URL</label>
                <input
                  className={inputCls}
                  value={cms.logo_url}
                  onChange={(e) => setCms((c) => ({ ...c, logo_url: e.target.value }))}
                />
              </div>
              <div>
                <label className={labelCls}>Browser Page Title</label>
                <input
                  className={inputCls}
                  value={cms.seo.page_title}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, seo: { ...c.seo, page_title: e.target.value } }))
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Meta Description</label>
                <textarea
                  rows={3}
                  className={inputCls}
                  value={cms.seo.meta_description}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, seo: { ...c.seo, meta_description: e.target.value } }))
                  }
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <h3 className="text-sm font-bold text-slate-900">Header Button Labels</h3>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className={labelCls}>Store Link</label>
                  <input
                    className={inputCls}
                    value={cms.navigation.live_store_label}
                    onChange={(e) =>
                      setCms((c) => ({
                        ...c,
                        navigation: { ...c.navigation, live_store_label: e.target.value },
                      }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Login</label>
                  <input
                    className={inputCls}
                    value={cms.navigation.login_label}
                    onChange={(e) =>
                      setCms((c) => ({
                        ...c,
                        navigation: { ...c.navigation, login_label: e.target.value },
                      }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Primary CTA</label>
                  <input
                    className={inputCls}
                    value={cms.navigation.trial_cta_label}
                    onChange={(e) =>
                      setCms((c) => ({
                        ...c,
                        navigation: { ...c.navigation, trial_cta_label: e.target.value },
                      }))
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: HERO BANNER */}
      {activeTab === "hero" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <h3 className="text-sm font-bold text-slate-900">Section 1 · Full-Bleed Editorial Hero</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className={labelCls}>Headline Line 1</label>
              <input
                className={inputCls}
                value={cms.hero.headline}
                onChange={(e) => setCms((c) => ({ ...c, hero: { ...c.hero, headline: e.target.value } }))}
              />
            </div>
            <div>
              <label className={labelCls}>Headline Line 2</label>
              <input
                className={inputCls}
                value={cms.hero.headline_accent}
                onChange={(e) =>
                  setCms((c) => ({ ...c, hero: { ...c.hero, headline_accent: e.target.value } }))
                }
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>Hero Subtitle</label>
              <textarea
                rows={2}
                className={inputCls}
                value={cms.hero.subtitle}
                onChange={(e) => setCms((c) => ({ ...c, hero: { ...c.hero, subtitle: e.target.value } }))}
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>Background Retail Photo URL</label>
              <input
                className={inputCls}
                value={cms.hero.bg_image_url}
                onChange={(e) =>
                  setCms((c) => ({ ...c, hero: { ...c.hero, bg_image_url: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Primary CTA Button</label>
              <input
                className={inputCls}
                value={cms.hero.primary_cta_label}
                onChange={(e) =>
                  setCms((c) => ({ ...c, hero: { ...c.hero, primary_cta_label: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Secondary Login Button</label>
              <input
                className={inputCls}
                value={cms.hero.login_cta_label}
                onChange={(e) =>
                  setCms((c) => ({ ...c, hero: { ...c.hero, login_cta_label: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Default Delivery Location</label>
              <input
                className={inputCls}
                value={cms.hero.default_location || ""}
                placeholder="e.g. Mumbai / Bengaluru"
                onChange={(e) =>
                  setCms((c) => ({ ...c, hero: { ...c.hero, default_location: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Delivery Location Placeholder</label>
              <input
                className={inputCls}
                value={cms.hero.location_placeholder || "Enter delivery location"}
                onChange={(e) =>
                  setCms((c) => ({ ...c, hero: { ...c.hero, location_placeholder: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Store Search Placeholder</label>
              <input
                className={inputCls}
                value={cms.hero.store_placeholder}
                onChange={(e) =>
                  setCms((c) => ({ ...c, hero: { ...c.hero, store_placeholder: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Scroll Cue Label</label>
              <input
                className={inputCls}
                value={cms.hero.scroll_label}
                onChange={(e) =>
                  setCms((c) => ({ ...c, hero: { ...c.hero, scroll_label: e.target.value } }))
                }
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
              Hero Section · 3 Promo Feature Cards (Image 1 Layout)
            </h4>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {(cms.hero.cards && cms.hero.cards.length === 3 ? cms.hero.cards : DEFAULT_CMS.hero.cards).map((card, idx) => (
                <div key={card.id || idx} className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-[#fc8019] uppercase">Card {idx + 1}</span>
                    <span className="text-[11px] font-mono text-slate-400">{card.id}</span>
                  </div>
                  <div>
                    <label className={labelCls}>Card Title</label>
                    <input
                      className={inputCls}
                      value={card.title}
                      onChange={(e) => {
                        const nextCards = [...(cms.hero.cards || DEFAULT_CMS.hero.cards)];
                        nextCards[idx] = { ...nextCards[idx], title: e.target.value };
                        setCms((c) => ({ ...c, hero: { ...c.hero, cards: nextCards } }));
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Card Subtitle</label>
                    <input
                      className={inputCls}
                      value={card.subtitle}
                      onChange={(e) => {
                        const nextCards = [...(cms.hero.cards || DEFAULT_CMS.hero.cards)];
                        nextCards[idx] = { ...nextCards[idx], subtitle: e.target.value };
                        setCms((c) => ({ ...c, hero: { ...c.hero, cards: nextCards } }));
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Perk / Discount Badge</label>
                    <input
                      className={inputCls}
                      value={card.badge}
                      onChange={(e) => {
                        const nextCards = [...(cms.hero.cards || DEFAULT_CMS.hero.cards)];
                        nextCards[idx] = { ...nextCards[idx], badge: e.target.value };
                        setCms((c) => ({ ...c, hero: { ...c.hero, cards: nextCards } }));
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Target Route / Link</label>
                    <input
                      className={inputCls}
                      value={card.link}
                      onChange={(e) => {
                        const nextCards = [...(cms.hero.cards || DEFAULT_CMS.hero.cards)];
                        nextCards[idx] = { ...nextCards[idx], link: e.target.value };
                        setCms((c) => ({ ...c, hero: { ...c.hero, cards: nextCards } }));
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Image URL</label>
                    <input
                      className={inputCls}
                      value={card.image}
                      onChange={(e) => {
                        const nextCards = [...(cms.hero.cards || DEFAULT_CMS.hero.cards)];
                        nextCards[idx] = { ...nextCards[idx], image: e.target.value };
                        setCms((c) => ({ ...c, hero: { ...c.hero, cards: nextCards } }));
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EDITORIAL MISSION & STATS */}
      {activeTab === "editorial" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
          <h3 className="text-sm font-bold text-slate-900">Section 2 · Editorial Mission & Floating Stats Pill</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className={labelCls}>Section Heading</label>
              <input
                className={inputCls}
                value={cms.editorial.heading}
                onChange={(e) =>
                  setCms((c) => ({ ...c, editorial: { ...c.editorial, heading: e.target.value } }))
                }
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>Section Subtitle</label>
              <textarea
                rows={2}
                className={inputCls}
                value={cms.editorial.subtitle}
                onChange={(e) =>
                  setCms((c) => ({ ...c, editorial: { ...c.editorial, subtitle: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Left Framed Retail Photo URL</label>
              <input
                className={inputCls}
                value={cms.editorial.left_image_url}
                onChange={(e) =>
                  setCms((c) => ({ ...c, editorial: { ...c.editorial, left_image_url: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Right Framed Retail Photo URL</label>
              <input
                className={inputCls}
                value={cms.editorial.right_image_url}
                onChange={(e) =>
                  setCms((c) => ({ ...c, editorial: { ...c.editorial, right_image_url: e.target.value } }))
                }
              />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-5">
            <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
              3-Column Floating Metrics Bar
            </h4>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {cms.editorial.stats.map((st, idx) => (
                <div key={idx} className="rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
                  <div>
                    <label className={labelCls}>Metric Value</label>
                    <input
                      className={inputCls}
                      value={st.value}
                      onChange={(e) => {
                        const next = [...cms.editorial.stats];
                        next[idx] = { ...next[idx], value: e.target.value };
                        setCms((c) => ({ ...c, editorial: { ...c.editorial, stats: next } }));
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Metric Label</label>
                    <input
                      className={inputCls}
                      value={st.label}
                      onChange={(e) => {
                        const next = [...cms.editorial.stats];
                        next[idx] = { ...next[idx], label: e.target.value };
                        setCms((c) => ({ ...c, editorial: { ...c.editorial, stats: next } }));
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: INTERACTIVE FEATURE SHOWCASE */}
      {activeTab === "showcase" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
          <h3 className="text-sm font-bold text-slate-900">Section 3 · Interactive Feature Showcase (8 Cards + Device Preview)</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className={labelCls}>Section Heading</label>
              <input
                className={inputCls}
                value={cms.showcase.heading}
                onChange={(e) =>
                  setCms((c) => ({ ...c, showcase: { ...c.showcase, heading: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Section Subtitle</label>
              <input
                className={inputCls}
                value={cms.showcase.subtitle}
                onChange={(e) =>
                  setCms((c) => ({ ...c, showcase: { ...c.showcase, subtitle: e.target.value } }))
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {cms.showcase.items.map((item, idx) => (
              <div key={item.id + idx} className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/40">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">
                    Card #{idx + 1} ({idx < 4 ? "Left Grid" : "Right Grid"})
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Tile Label</label>
                    <input
                      className={inputCls}
                      value={item.label}
                      onChange={(e) => {
                        const next = [...cms.showcase.items];
                        next[idx] = { ...next[idx], label: e.target.value };
                        setCms((c) => ({ ...c, showcase: { ...c.showcase, items: next } }));
                      }}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Preview Metric</label>
                    <input
                      className={inputCls}
                      value={item.metric}
                      onChange={(e) => {
                        const next = [...cms.showcase.items];
                        next[idx] = { ...next[idx], metric: e.target.value };
                        setCms((c) => ({ ...c, showcase: { ...c.showcase, items: next } }));
                      }}
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Device Preview Title</label>
                  <input
                    className={inputCls}
                    value={item.title}
                    onChange={(e) => {
                      const next = [...cms.showcase.items];
                      next[idx] = { ...next[idx], title: e.target.value };
                      setCms((c) => ({ ...c, showcase: { ...c.showcase, items: next } }));
                    }}
                  />
                </div>
                <div>
                  <label className={labelCls}>Description</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={item.description}
                    onChange={(e) => {
                      const next = [...cms.showcase.items];
                      next[idx] = { ...next[idx], description: e.target.value };
                      setCms((c) => ({ ...c, showcase: { ...c.showcase, items: next } }));
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: DARK ENTERPRISE BAND */}
      {activeTab === "enterprise" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <h3 className="text-sm font-bold text-slate-900">Section 4 · Dark Curved Enterprise Band</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className={labelCls}>Brand Wordmark</label>
              <input
                className={inputCls}
                value={cms.enterprise.brand_label}
                onChange={(e) =>
                  setCms((c) => ({ ...c, enterprise: { ...c.enterprise, brand_label: e.target.value } }))
                }
              />
            </div>
            <div>
              <label className={labelCls}>Display Tier Title</label>
              <input
                className={inputCls}
                value={cms.enterprise.tier_title}
                onChange={(e) =>
                  setCms((c) => ({ ...c, enterprise: { ...c.enterprise, tier_title: e.target.value } }))
                }
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>Subtitle</label>
              <input
                className={inputCls}
                value={cms.enterprise.subtitle}
                onChange={(e) =>
                  setCms((c) => ({ ...c, enterprise: { ...c.enterprise, subtitle: e.target.value } }))
                }
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>Capabilities Sub-Header</label>
              <input
                className={inputCls}
                value={cms.enterprise.benefits_heading}
                onChange={(e) =>
                  setCms((c) => ({
                    ...c,
                    enterprise: { ...c.enterprise, benefits_heading: e.target.value },
                  }))
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 pt-2">
            {cms.enterprise.benefits.map((b, idx) => (
              <div key={idx} className="rounded-lg border border-slate-200 p-4 space-y-3 bg-slate-50/50">
                <div>
                  <label className={labelCls}>Capability #{idx + 1} Title</label>
                  <input
                    className={inputCls}
                    value={b.title}
                    onChange={(e) => {
                      const next = [...cms.enterprise.benefits];
                      next[idx] = { ...next[idx], title: e.target.value };
                      setCms((c) => ({ ...c, enterprise: { ...c.enterprise, benefits: next } }));
                    }}
                  />
                </div>
                <div>
                  <label className={labelCls}>Description</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={b.description}
                    onChange={(e) => {
                      const next = [...cms.enterprise.benefits];
                      next[idx] = { ...next[idx], description: e.target.value };
                      setCms((c) => ({ ...c, enterprise: { ...c.enterprise, benefits: next } }));
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 6: PRICING & FAQ */}
      {activeTab === "pricing_faq" && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Pricing Section Labels</h3>
            <p className="text-xs text-slate-500">
              Plan prices & limits are pulled automatically from Super Admin → Plans & Pricing.
            </p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="md:col-span-3">
                <label className={labelCls}>Pricing Heading</label>
                <input
                  className={inputCls}
                  value={cms.pricing.heading}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, pricing: { ...c.pricing, heading: e.target.value } }))
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Single Store Tab</label>
                <input
                  className={inputCls}
                  value={cms.pricing.single_store_label}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, pricing: { ...c.pricing, single_store_label: e.target.value } }))
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Organization Tab</label>
                <input
                  className={inputCls}
                  value={cms.pricing.org_label}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, pricing: { ...c.pricing, org_label: e.target.value } }))
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Annual Label</label>
                <input
                  className={inputCls}
                  value={cms.pricing.annual_label}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, pricing: { ...c.pricing, annual_label: e.target.value } }))
                  }
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Platform FAQs</h3>
              <button
                type="button"
                onClick={() =>
                  setCms((c) => ({
                    ...c,
                    faq_section: {
                      ...c.faq_section,
                      items: [...c.faq_section.items, { q: "New question", a: "Answer details." }],
                    },
                  }))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add FAQ
              </button>
            </div>
            <div>
              <label className={labelCls}>FAQ Heading</label>
              <input
                className={inputCls}
                value={cms.faq_section.heading}
                onChange={(e) =>
                  setCms((c) => ({ ...c, faq_section: { ...c.faq_section, heading: e.target.value } }))
                }
              />
            </div>
            <div className="space-y-3">
              {cms.faq_section.items.map((faq, idx) => (
                <div key={idx} className="rounded-lg border border-slate-200 p-4 space-y-2.5 bg-slate-50/40">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-500">FAQ #{idx + 1}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setCms((c) => ({
                          ...c,
                          faq_section: {
                            ...c.faq_section,
                            items: c.faq_section.items.filter((_, i) => i !== idx),
                          },
                        }))
                      }
                      className="text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <input
                    className={inputCls}
                    value={faq.q}
                    onChange={(e) => {
                      const next = [...cms.faq_section.items];
                      next[idx] = { ...next[idx], q: e.target.value };
                      setCms((c) => ({ ...c, faq_section: { ...c.faq_section, items: next } }));
                    }}
                  />
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={faq.a}
                    onChange={(e) => {
                      const next = [...cms.faq_section.items];
                      next[idx] = { ...next[idx], a: e.target.value };
                      setCms((c) => ({ ...c, faq_section: { ...c.faq_section, items: next } }));
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: LAUNCH QR CARD & FOOTER */}
      {activeTab === "launch_footer" && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Section 5 · Launch & QR Code Card</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className={labelCls}>Card Heading</label>
                <input
                  className={inputCls}
                  value={cms.download_cta.heading}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, download_cta: { ...c.download_cta, heading: e.target.value } }))
                  }
                />
              </div>
              <div>
                <label className={labelCls}>QR Target URL / Path</label>
                <input
                  className={inputCls}
                  value={cms.download_cta.qr_target_path}
                  onChange={(e) =>
                    setCms((c) => ({
                      ...c,
                      download_cta: { ...c.download_cta, qr_target_path: e.target.value },
                    }))
                  }
                />
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>Card Subtitle</label>
                <textarea
                  rows={2}
                  className={inputCls}
                  value={cms.download_cta.subtitle}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, download_cta: { ...c.download_cta, subtitle: e.target.value } }))
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Primary CTA Label</label>
                <input
                  className={inputCls}
                  value={cms.download_cta.primary_cta_label}
                  onChange={(e) =>
                    setCms((c) => ({
                      ...c,
                      download_cta: { ...c.download_cta, primary_cta_label: e.target.value },
                    }))
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Secondary CTA Label</label>
                <input
                  className={inputCls}
                  value={cms.download_cta.secondary_cta_label}
                  onChange={(e) =>
                    setCms((c) => ({
                      ...c,
                      download_cta: { ...c.download_cta, secondary_cta_label: e.target.value },
                    }))
                  }
                />
              </div>
              <div className="md:col-span-2">
                <label className={labelCls}>QR Phone Frame Caption</label>
                <input
                  className={inputCls}
                  value={cms.download_cta.qr_caption}
                  onChange={(e) =>
                    setCms((c) => ({ ...c, download_cta: { ...c.download_cta, qr_caption: e.target.value } }))
                  }
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Section 6 · Black Editorial Footer</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className={labelCls}>Footer Brand Tagline</label>
                <input
                  className={inputCls}
                  value={cms.footer_cta.brand_subtitle}
                  onChange={(e) =>
                    setCms((c) => ({
                      ...c,
                      footer_cta: { ...c.footer_cta, brand_subtitle: e.target.value },
                    }))
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Copyright Line</label>
                <input
                  className={inputCls}
                  value={cms.footer_cta.copyright_text}
                  onChange={(e) =>
                    setCms((c) => ({
                      ...c,
                      footer_cta: { ...c.footer_cta, copyright_text: e.target.value },
                    }))
                  }
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
