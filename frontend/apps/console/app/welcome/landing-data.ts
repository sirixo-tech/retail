import { DEFAULT_BRAND_CONFIG } from "@selfx/ui";
import type { LucideIcon } from "lucide-react";
import {
  Bot,
  BrainCircuit,
  Building2,
  CreditCard,
  FileSpreadsheet,
  Layers,
  MapPin,
  Pill,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  Truck,
  Wand2,
} from "lucide-react";

const BRAND_NAME = DEFAULT_BRAND_CONFIG.app_name;
const BRAND_SHORT = DEFAULT_BRAND_CONFIG.short_name;
const BRAND_LEGAL = DEFAULT_BRAND_CONFIG.legal_name;
const BRAND_CITY = DEFAULT_BRAND_CONFIG.default_city;

const LEGACY_LANDING_ASSETS: Record<string, string> = {
  "/landing/card-basket.png": "/landing/card-basket.webp",
  "/landing/card-bowl.png": "/landing/card-bowl.webp",
  "/landing/card-plate.png": "/landing/card-plate.webp",
  "/landing/hero-grocery-bag.png": "/landing/hero-grocery-bag.webp",
  "/landing/hero-sushi-platter.png": "/landing/hero-sushi-platter.webp",
  "/landing-hero-bg.jpg": "/landing-hero-bg.webp",
  "/landing-hero-retail-left.jpg": "/landing-hero-retail-left.webp",
  "/landing-hero-retail-right.jpg": "/landing-hero-retail-right.webp",
};

export function normalizeLandingAssetUrl(url: string | undefined | null, fallback: string): string {
  const trimmed = url?.trim();
  if (!trimmed) return fallback;
  return LEGACY_LANDING_ASSETS[trimmed] ?? trimmed;
}

export type PlanTargetKind = "single_store" | "organization";
export type BillingCycle = "monthly" | "annual";
export type LandingThemeId = "orange" | "violet" | "emerald" | "blue" | "rose" | "slate";

export interface LandingThemeTokens {
  id: LandingThemeId;
  name: string;
  description: string;
  primary: string;
  primaryHover: string;
  borderAccent: string;
  badgeText: string;
  badgeBg: string;
  darkBg: string;
  darkCard: string;
  darkFeatured: string;
  darkCallout: string;
  stageBg: string;
  stageCard: string;
  lightTint: string;
  lightBadgeBg: string;
  lightBadgeText: string;
}

export const LANDING_THEME_PRESETS: Record<LandingThemeId, LandingThemeTokens> = {
  orange: {
    id: "orange",
    name: "Signature Orange (Default)",
    description: "Signature retail orange paired with warm obsidian carbon and espresso dark surfaces.",
    primary: "#ea580c",
    primaryHover: "#c2410c",
    borderAccent: "#f97316",
    badgeText: "#fdba74",
    badgeBg: "#361f10",
    darkBg: "#120e0b",
    darkCard: "#1b1511",
    darkFeatured: "#241b15",
    darkCallout: "#2a2019",
    stageBg: "#21150d",
    stageCard: "#160e08",
    lightTint: "#ffedd5",
    lightBadgeBg: "#ffedd5",
    lightBadgeText: "#c2410c",
  },
  violet: {
    id: "violet",
    name: "Royal Violet",
    description: "Deep indigo stage paired with crisp royal purple accents.",
    primary: "#673de6",
    primaryHover: "#5025d1",
    borderAccent: "#7b66ff",
    badgeText: "#bcbdff",
    badgeBg: "#251b4a",
    darkBg: "#0b0914",
    darkCard: "#13111c",
    darkFeatured: "#1a1726",
    darkCallout: "#211d30",
    stageBg: "#191233",
    stageCard: "#100c22",
    lightTint: "#e6e8ff",
    lightBadgeBg: "#e6e8ff",
    lightBadgeText: "#471ea7",
  },
  emerald: {
    id: "emerald",
    name: "Emerald Retail",
    description: "Fresh forest carbon paired with high-trust retail emerald.",
    primary: "#059669",
    primaryHover: "#047857",
    borderAccent: "#10b981",
    badgeText: "#6ee7b7",
    badgeBg: "#063324",
    darkBg: "#0a100d",
    darkCard: "#111a16",
    darkFeatured: "#16221c",
    darkCallout: "#1c2b24",
    stageBg: "#0f2419",
    stageCard: "#0a1811",
    lightTint: "#d1fae5",
    lightBadgeBg: "#d1fae5",
    lightBadgeText: "#065f46",
  },
  blue: {
    id: "blue",
    name: "Enterprise Cobalt",
    description: "Deep midnight slate with enterprise cobalt blue highlights.",
    primary: "#2563eb",
    primaryHover: "#1d4ed8",
    borderAccent: "#3b82f6",
    badgeText: "#93c5fd",
    badgeBg: "#172554",
    darkBg: "#090d16",
    darkCard: "#111827",
    darkFeatured: "#172033",
    darkCallout: "#1e293b",
    stageBg: "#101e38",
    stageCard: "#0b1528",
    lightTint: "#dbeafe",
    lightBadgeBg: "#dbeafe",
    lightBadgeText: "#1e40af",
  },
  rose: {
    id: "rose",
    name: "Crimson Commerce",
    description: "Warm burgundy-charcoal paired with bold crimson accents.",
    primary: "#e11d48",
    primaryHover: "#be123c",
    borderAccent: "#f43f5e",
    badgeText: "#fda4af",
    badgeBg: "#3b101b",
    darkBg: "#120a0c",
    darkCard: "#1c1114",
    darkFeatured: "#25161a",
    darkCallout: "#2e1b20",
    stageBg: "#291218",
    stageCard: "#1a0b0f",
    lightTint: "#ffe4e6",
    lightBadgeBg: "#ffe4e6",
    lightBadgeText: "#9f1239",
  },
  slate: {
    id: "slate",
    name: "Graphite Monochrome",
    description: "Architectural dark graphite with neutral slate accents.",
    primary: "#475569",
    primaryHover: "#334155",
    borderAccent: "#64748b",
    badgeText: "#cbd5e1",
    badgeBg: "#1e293b",
    darkBg: "#0b0d12",
    darkCard: "#12161f",
    darkFeatured: "#181d29",
    darkCallout: "#1e2433",
    stageBg: "#161b26",
    stageCard: "#0f131c",
    lightTint: "#f1f5f9",
    lightBadgeBg: "#f1f5f9",
    lightBadgeText: "#1e293b",
  },
};

export interface ApiPlanPrice {
  cycle: "monthly" | "annual";
  amount_paise: number;
  compare_at_paise: number | null;
  trial_days: number;
}

export interface ApiPlanLimit {
  key: string;
  name: string;
  value: number;
}

export interface ApiPlanFeature {
  key: string;
  name: string;
  value: number;
  enabled: boolean;
}

export interface ApiPlan {
  id: string;
  code: string;
  name: string;
  description: string;
  target_kind: PlanTargetKind;
  status: string;
  prices: ApiPlanPrice[];
  limits: ApiPlanLimit[];
  features: ApiPlanFeature[];
}

export interface LandingPlanPrice {
  monthlyDisplay: string;
  totalDisplay: string;
  compareAtDisplay: string | null;
  savingsBadge: string | null;
  trialDays: number;
  subLabel: string;
  amountPaise: number;
}

export interface LandingPlan {
  id: string;
  code: string;
  name: string;
  description: string;
  targetKind: PlanTargetKind;
  featured: boolean;
  highlightNote: string;
  offerText: string | null;
  features: string[];
  monthly: LandingPlanPrice;
  annual: LandingPlanPrice;
}

export interface ExpandingPanelItem {
  id: string;
  tag: string;
  title: string;
  description: string;
  metric: string;
  href: string;
  icon?: LucideIcon;
  highlights: string[];
}

export interface VerticalItem {
  id: string;
  name: string;
  tagline: string;
  description: string;
  icon?: LucideIcon;
  highlights: string[];
}

export interface TestimonialItem {
  id: string;
  quote: string;
  author: string;
  role: string;
  storeName: string;
  city: string;
  metric: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

export interface FooterColumn {
  title: string;
  links: { label: string; href: string; external?: boolean }[];
}

export interface BentoCardItem {
  eyebrow: string;
  title: string;
  description: string;
  footerMeta: string;
  ctaLabel: string;
  ctaHref: string;
  external?: boolean;
}

export interface ChecklistStepItem {
  num: string;
  title: string;
  detail: string;
}

export interface LandingCmsConfig {
  enabled: boolean;
  theme: LandingThemeId;
  logo_url: string;
  seo: {
    page_title: string;
    meta_description: string;
  };
  navigation: {
    top_bar_text: string;
    top_bar_cta: string;
    live_store_label: string;
    login_label: string;
    trial_cta_label: string;
    links: { label: string; href: string }[];
  };
  hero: {
    badge: string;
    tech_badge: string;
    headline: string;
    headline_accent: string;
    subtitle: string;
    bg_image_url?: string;
    scroll_label?: string;
    store_placeholder: string;
    location_placeholder?: string;
    default_location?: string;
    launch_btn_label: string;
    search_hint: string;
    left_image_url: string;
    right_image_url: string;
    primary_cta_label: string;
    secondary_cta_label: string;
    login_cta_label: string;
    trust_items: string[];
    benchmarks: { value: string; label: string }[];
    cards?: {
      id: string;
      title: string;
      subtitle: string;
      badge: string;
      link: string;
      image: string;
    }[];
  };
  editorial?: {
    heading: string;
    subtitle: string;
    left_image_url: string;
    right_image_url: string;
    stats: { value: string; label: string; icon: string }[];
  };
  showcase?: {
    heading: string;
    subtitle: string;
    items: {
      id: string;
      label: string;
      title: string;
      description: string;
      metric: string;
      icon: string;
      bullets: string[];
    }[];
  };
  enterprise?: {
    brand_label: string;
    tier_title: string;
    subtitle: string;
    benefits_heading: string;
    benefits: { title: string; description: string; icon: string }[];
  };
  download_cta?: {
    heading: string;
    subtitle: string;
    primary_cta_label: string;
    primary_cta_href: string;
    secondary_cta_label: string;
    secondary_cta_href: string;
    qr_caption: string;
    qr_target_path: string;
  };
  pricing: {
    heading: string;
    single_store_label: string;
    org_label: string;
    monthly_label: string;
    annual_label: string;
    savings_badge: string;
    trust_items: string[];
  };
  pillars_section: {
    heading: string;
    subtitle: string;
    items: ExpandingPanelItem[];
  };
  workflows_section: {
    heading: string;
    subtitle: string;
    pos_badge: string;
    pos_heading: string;
    pos_description: string;
    pos_bullets: string[];
    pos_primary_cta: string;
    pos_secondary_cta: string;
    bento_cards: BentoCardItem[];
    delivery_badge: string;
    delivery_heading: string;
    delivery_description: string;
    delivery_bullets: string[];
    delivery_cta: string;
    stock_badge: string;
    stock_heading: string;
    stock_description: string;
    stock_bullets: string[];
  };
  governance_section: {
    badge: string;
    heading: string;
    description: string;
    cta_label: string;
    items: ExpandingPanelItem[];
  };
  solutions_section: {
    heading: string;
    subtitle: string;
    cta_label: string;
    items: VerticalItem[];
  };
  testimonials_section: {
    heading: string;
    subtitle: string;
    cta_label: string;
    items: TestimonialItem[];
  };
  faq_section: {
    heading: string;
    items: FaqItem[];
  };
  footer_cta: {
    cta_heading: string;
    cta_subtitle: string;
    primary_cta_label: string;
    secondary_cta_label: string;
    checklist_title: string;
    checklist_badge: string;
    checklist_steps: ChecklistStepItem[];
    brand_title: string;
    brand_subtitle: string;
    badges: string[];
    copyright_text: string;
    columns: FooterColumn[];
  };
}

function formatInrFromPaise(paise: number): string {
  const rupees = paise / 100;
  const hasDecimals = Math.round(paise) % 100 !== 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  }).format(rupees);
}

function formatLimitLabel(key: string, value: number): string | null {
  const v = value < 0 ? "Unlimited" : value.toLocaleString("en-IN");
  switch (key) {
    case "limit.stores":
      return value < 0 ? "Unlimited store branches" : `${v} ${value === 1 ? "store branch" : "store branches"}`;
    case "limit.counters":
      return `${v} POS billing ${value === 1 ? "counter" : "counters"}`;
    case "limit.products":
      return `${v} active catalog SKUs`;
    case "limit.orders_per_month":
      return value < 0 ? "Unlimited monthly bills & orders" : `${v} bills & orders / month`;
    case "limit.staff":
      return `${v} staff accounts & RBAC roles`;
    case "limit.ai_credits_per_month":
      return value > 0 ? `${v} AI catalog & assistant credits / mo` : null;
    case "limit.sms_per_month":
      return value > 0 ? `${v} SMS & OTP alerts / mo` : null;
    default:
      return null;
  }
}

const FEATURE_LABELS: Record<string, string> = {
  "module.pos": "Counter POS & barcode billing",
  "module.offline_pos": "Offline IndexedDB billing queue",
  "module.inventory": "FIFO batches & stock transfers",
  "module.storefront": "Live synced online storefront",
  "module.delivery": "Delivery map & Driver App PWA",
  "module.khata": "Customer Khata credit ledger",
  "module.loyalty": "Customer loyalty & rewards",
  "module.reports_advanced": "11 live retail & GST reports",
  "module.accounting_export": "GSTR-1, GSTR-3B & Tally export",
  "module.multi_store": "Multi-branch organization governance",
  "module.price_lists": "Wholesale & multi-tier price lists",
  "module.ai_product_create": "AI catalog product extraction",
  "module.ai_reports": "AI conversational store reports",
  "module.ai_assistant": "Online store AI shopping assistant",
  "module.custom_domain": "Custom storefront domain",
  "module.api_keys": "REST API keys & webhooks",
};

const PRIORITY_LIMIT_KEYS = [
  "limit.stores",
  "limit.counters",
  "limit.products",
  "limit.orders_per_month",
  "limit.staff",
  "limit.ai_credits_per_month",
];

const PRIORITY_FEATURE_KEYS = [
  "module.offline_pos",
  "module.inventory",
  "module.storefront",
  "module.delivery",
  "module.khata",
  "module.accounting_export",
  "module.multi_store",
  "module.ai_product_create",
  "module.custom_domain",
];

function computePriceView(
  price: ApiPlanPrice | undefined,
  cycle: BillingCycle,
  monthlyRefPaise: number,
): LandingPlanPrice {
  const paise = price?.amount_paise ?? (cycle === "annual" ? monthlyRefPaise * 10 : monthlyRefPaise);
  const trialDays = price?.trial_days ?? 0;

  if (paise === 0) {
    return {
      monthlyDisplay: "₹0",
      totalDisplay: "₹0",
      compareAtDisplay: null,
      savingsBadge: "Free forever",
      trialDays: 0,
      subLabel: "No credit card required. Built for new single-counter stores.",
      amountPaise: 0,
    };
  }

  if (cycle === "annual") {
    const monthlyEquivalentPaise = Math.round(paise / 12);
    const comparePaise =
      price?.compare_at_paise && price.compare_at_paise > paise
        ? price.compare_at_paise
        : monthlyRefPaise > 0 && monthlyRefPaise * 12 > paise
          ? monthlyRefPaise * 12
          : null;
    const pct = comparePaise ? Math.round(((comparePaise - paise) / comparePaise) * 100) : null;
    return {
      monthlyDisplay: formatInrFromPaise(monthlyEquivalentPaise),
      totalDisplay: formatInrFromPaise(paise),
      compareAtDisplay: comparePaise ? formatInrFromPaise(Math.round(comparePaise / 12)) : null,
      savingsBadge: pct && pct > 0 ? `Save ${pct}%` : null,
      trialDays,
      subLabel: `${formatInrFromPaise(paise)} billed annually. Effective ${formatInrFromPaise(monthlyEquivalentPaise)}/mo.`,
      amountPaise: paise,
    };
  }

  const comparePaise = price?.compare_at_paise && price.compare_at_paise > paise ? price.compare_at_paise : null;
  const pct = comparePaise ? Math.round(((comparePaise - paise) / comparePaise) * 100) : null;
  return {
    monthlyDisplay: formatInrFromPaise(paise),
    totalDisplay: formatInrFromPaise(paise),
    compareAtDisplay: comparePaise ? formatInrFromPaise(comparePaise) : null,
    savingsBadge: pct && pct > 0 ? `Save ${pct}%` : null,
    trialDays,
    subLabel:
      trialDays > 0
        ? `Includes ${trialDays}-day free trial. Cancel or upgrade anytime.`
        : "Billed monthly. Cancel or upgrade anytime.",
    amountPaise: paise,
  };
}

export const FALLBACK_PLANS: LandingPlan[] = [
  {
    id: "starter",
    code: "starter",
    name: "Starter",
    description: "Essential POS billing and catalog management for single-counter shops.",
    targetKind: "single_store",
    featured: false,
    highlightNote: "Ideal for neighborhood kirana and boutique counters digitizing billing.",
    offerText: null,
    features: [
      "1 store branch & 1 POS billing counter",
      "100 active catalog SKUs",
      "300 bills & orders / month",
      "2 staff accounts & RBAC roles",
      "Counter POS & barcode billing",
      "Live synced online storefront",
      "FIFO batches & stock transfers",
    ],
    monthly: {
      monthlyDisplay: "₹0",
      totalDisplay: "₹0",
      compareAtDisplay: null,
      savingsBadge: "Free tier",
      trialDays: 0,
      subLabel: "Free forever for getting started with single-counter retail.",
      amountPaise: 0,
    },
    annual: {
      monthlyDisplay: "₹0",
      totalDisplay: "₹0",
      compareAtDisplay: null,
      savingsBadge: "Free tier",
      trialDays: 0,
      subLabel: "Free forever for getting started with single-counter retail.",
      amountPaise: 0,
    },
  },
  {
    id: "professional",
    code: "professional",
    name: "Professional",
    description: "Complete offline-first POS, delivery tracking, Khata credit ledger, and live storefront.",
    targetKind: "single_store",
    featured: true,
    highlightNote: "Most chosen by growing supermarkets, fashion outlets, and high-footfall retail stores.",
    offerText: "14-day free trial included + 5,000 SKUs & Offline Queue",
    features: [
      "1 store branch & 3 POS billing counters",
      "5,000 active catalog SKUs",
      "Unlimited monthly bills & orders",
      "10 staff accounts & RBAC roles",
      "Offline IndexedDB billing queue",
      "Delivery map & Driver App PWA",
      "Customer Khata credit ledger & loyalty",
      "11 live retail & GST reports",
    ],
    monthly: {
      monthlyDisplay: "₹1,499",
      totalDisplay: "₹1,499",
      compareAtDisplay: null,
      savingsBadge: "Most Popular",
      trialDays: 14,
      subLabel: "Includes 14-day free trial. Cancel or upgrade anytime.",
      amountPaise: 149900,
    },
    annual: {
      monthlyDisplay: "₹1,274",
      totalDisplay: "₹15,289.80",
      compareAtDisplay: "₹1,499",
      savingsBadge: "Save 15%",
      trialDays: 14,
      subLabel: "₹15,289.80 billed annually. Save 15% over monthly billing.",
      amountPaise: 1528980,
    },
  },
  {
    id: "business",
    code: "business",
    name: "Business",
    description: "High-volume store suite with AI catalog automation, Tally accounting export, and custom domain.",
    targetKind: "single_store",
    featured: false,
    highlightNote: "Built for flagship outlets needing AI tools, GST/Tally exports, and 10 counters.",
    offerText: "2,500 AI credits/mo + Tally Prime export + Custom domain",
    features: [
      "10 POS billing counters & 25 staff",
      "Unlimited active catalog SKUs",
      "Unlimited monthly bills & orders",
      "2,500 AI catalog & assistant credits / mo",
      "GSTR-1, GSTR-3B & Tally export",
      "AI catalog product extraction & reports",
      "Custom storefront domain & API keys",
      "Android, iOS & Desktop apps",
    ],
    monthly: {
      monthlyDisplay: "₹2,999",
      totalDisplay: "₹2,999",
      compareAtDisplay: null,
      savingsBadge: "AI + Tally",
      trialDays: 14,
      subLabel: "Includes 14-day free trial. Cancel or upgrade anytime.",
      amountPaise: 299900,
    },
    annual: {
      monthlyDisplay: "₹2,499",
      totalDisplay: "₹29,990",
      compareAtDisplay: "₹2,999",
      savingsBadge: "Save 17%",
      trialDays: 14,
      subLabel: "₹29,990 billed annually. Save 17% over monthly billing.",
      amountPaise: 2999000,
    },
  },
  {
    id: "org-starter",
    code: "org-starter",
    name: "Organization Starter",
    description: "Centralized multi-branch console for regional retail groups managing up to 10 stores.",
    targetKind: "organization",
    featured: false,
    highlightNote: "Govern branch stores, permissions, and pooled catalog ops from one HQ console.",
    offerText: "Up to 10 stores + 20 POS counters + 14-day free trial",
    features: [
      "10 store branches & 20 POS counters",
      "Unlimited active catalog SKUs",
      "Unlimited monthly bills & orders",
      "50 staff accounts & 44 RBAC permissions",
      "Multi-branch organization governance",
      "Offline IndexedDB billing queue",
      "Delivery map & Driver App PWA",
    ],
    monthly: {
      monthlyDisplay: "₹3,499",
      totalDisplay: "₹3,499",
      compareAtDisplay: null,
      savingsBadge: "Multi-Branch",
      trialDays: 14,
      subLabel: "Includes 14-day free trial across your initial branches.",
      amountPaise: 349900,
    },
    annual: {
      monthlyDisplay: "₹2,916",
      totalDisplay: "₹34,990",
      compareAtDisplay: "₹3,499",
      savingsBadge: "Save 17%",
      trialDays: 14,
      subLabel: "₹34,990 billed annually. Save 17% over monthly billing.",
      amountPaise: 3499000,
    },
  },
  {
    id: "enterprise",
    code: "enterprise",
    name: "Organization Enterprise",
    description: "Full-scale chain infrastructure with unlimited staff, AI automation, Tally exports, and webhooks.",
    targetKind: "organization",
    featured: true,
    highlightNote: "Designed for retail chains, mall directories, and high-throughput multi-city operations.",
    offerText: "Up to 25 stores + Unlimited counters & staff + 5,000 AI credits",
    features: [
      "25 store branches & unlimited counters",
      "Unlimited SKUs, bills & staff accounts",
      "5,000 AI catalog & assistant credits / mo",
      "GSTR-1, GSTR-3B & Tally export",
      "Multi-branch organization governance",
      "AI catalog extraction & AI store reports",
      "REST API keys & real-time webhooks",
      "Central price locks & store visibility",
    ],
    monthly: {
      monthlyDisplay: "₹4,999",
      totalDisplay: "₹4,999",
      compareAtDisplay: null,
      savingsBadge: "Recommended",
      trialDays: 14,
      subLabel: "Includes 14-day free trial for multi-branch rollouts.",
      amountPaise: 499900,
    },
    annual: {
      monthlyDisplay: "₹4,249",
      totalDisplay: "₹50,989.80",
      compareAtDisplay: "₹4,999",
      savingsBadge: "Save 15%",
      trialDays: 14,
      subLabel: "₹50,989.80 billed annually. Save 15% over monthly billing.",
      amountPaise: 5098980,
    },
  },
];

export function mapApiPlansToLanding(apiPlans: ApiPlan[]): LandingPlan[] {
  if (!Array.isArray(apiPlans) || apiPlans.length === 0) {
    return FALLBACK_PLANS;
  }

  return apiPlans.map((plan) => {
    const monthlyRow = plan.prices.find((p) => p.cycle === "monthly");
    const annualRow = plan.prices.find((p) => p.cycle === "annual");
    const monthlyRef = monthlyRow?.amount_paise ?? 0;

    const monthly = computePriceView(monthlyRow, "monthly", monthlyRef);
    const annual = computePriceView(annualRow, "annual", monthlyRef);

    const limitBullets: string[] = [];
    for (const key of PRIORITY_LIMIT_KEYS) {
      const hit = plan.limits.find((l) => l.key === key);
      if (!hit) continue;
      const label = formatLimitLabel(hit.key, hit.value);
      if (label) limitBullets.push(label);
    }

    const featureBullets: string[] = [];
    for (const key of PRIORITY_FEATURE_KEYS) {
      const hit = plan.features.find((f) => f.key === key && f.enabled);
      if (!hit) continue;
      featureBullets.push(FEATURE_LABELS[key] ?? hit.name);
    }

    const combined = [...limitBullets, ...featureBullets].slice(0, 8);
    const fallback = FALLBACK_PLANS.find((f) => f.code === plan.code);
    const featured = plan.code === "professional" || plan.code === "enterprise";
    const maxTrial = Math.max(monthly.trialDays, annual.trialDays);

    return {
      id: plan.id,
      code: plan.code,
      name: plan.name,
      description: plan.description || fallback?.description || "Retail platform plan",
      targetKind: plan.target_kind === "organization" ? "organization" : "single_store",
      featured,
      highlightNote:
        fallback?.highlightNote ??
        (featured
          ? "Complete operational stack for fast-growing retail teams."
          : "Flexible foundation tailored to your store footprint."),
      offerText:
        maxTrial > 0
          ? `${maxTrial}-day free trial included with full onboarding`
          : fallback?.offerText ?? null,
      features: combined.length > 0 ? combined : (fallback?.features ?? []),
      monthly,
      annual,
    };
  });
}

export const CORE_PILLARS: ExpandingPanelItem[] = [
  {
    id: "pos",
    tag: "COUNTER POS",
    title: "Fast checkout that works offline",
    description:
      "Scan EAN/GTIN barcodes in milliseconds, hold and recall bills, split Cash, UPI QR, Card, and Khata, and print 58mm/80mm ESC/POS receipts without waiting on Wi-Fi.",
    metric: "< 35ms scan",
    href: "#workflow-sell",
    icon: ShoppingBag,
    highlights: ["IndexedDB offline queue", "Keyboard shortcuts F2/F4/F8", "Shift float & Z-reports"],
  },
  {
    id: "commerce",
    tag: "ONLINE STORE & DELIVERY",
    title: "Live web storefront & Driver PWA",
    description:
      "Every online order deducts from live branch stock. Dispatch couriers with GPS route tracking via the Driver App PWA and monitor active drop-offs on your store delivery map.",
    metric: "Real-time stock sync",
    href: "#workflow-fulfill",
    icon: Truck,
    highlights: ["Custom banners & coupons", "Radius & slot rules", "Live customer order tracking"],
  },
  {
    id: "inventory",
    tag: "INVENTORY & GST",
    title: "FIFO batches, GRN & Tally export",
    description:
      "Track batch expiry dates, supplier purchase invoices, inter-godown transfers, HSN GST slabs, and export vouchers directly to Tally Prime and GSTR-1/3B.",
    metric: "11 live reports",
    href: "#workflow-fulfill",
    icon: FileSpreadsheet,
    highlights: ["Automated FIFO deduction", "Thermal & A4 barcode labels", "Scheduled daily PDF digest"],
  },
  {
    id: "orgs",
    tag: "MULTI-BRANCH ORGS",
    title: "Organization control across stores",
    description:
      "Manage standalone shops or multi-branch organizations with central price locks, directory placement, permission ceilings, and 44 granular staff permissions.",
    metric: "44 RBAC controls",
    href: "#workflow-manage",
    icon: Building2,
    highlights: ["Central org dashboard", "Branch-scoped terminals", "Audit-logged impersonation"],
  },
];

export const AI_GOVERNANCE_PANELS: ExpandingPanelItem[] = [
  {
    id: "ai-catalog",
    tag: "AI CATALOG UPLOAD",
    title: "Turn supplier sheets or photos into SKUs",
    description:
      "Upload supplier invoices or product photos and let AI extract item names, HSN codes, MRP, tax rates, and categories straight into your review queue.",
    metric: "10x faster onboarding",
    href: "/login?mode=register",
    icon: Wand2,
    highlights: ["HSN & GST inference", "Batch CSV normalization"],
  },
  {
    id: "ai-bulk",
    tag: "AI BULK ACTIONS",
    title: "Update pricing and rules in plain English",
    description:
      "Preview bulk price revisions, margin floors, or tax-slab updates across hundreds of SKUs before committing atomic database updates.",
    metric: "Safe preview diffs",
    href: "/login?mode=register",
    icon: BrainCircuit,
    highlights: ["Margin guardrails", "Rollback-safe batches"],
  },
  {
    id: "ai-assistant",
    tag: "AI STORE ASSISTANT",
    title: "Built-in co-pilot for staff & shoppers",
    description:
      "Ask natural-language questions on store revenue, dead stock, or margin drops in the console—while shoppers get an in-storefront assistant.",
    metric: "Live ledger grounded",
    href: "/login?mode=register",
    icon: Bot,
    highlights: ["Zero manual SQL", "Per-plan AI quotas"],
  },
  {
    id: "rbac",
    tag: "44-PERMISSION RBAC",
    title: "Granular access per role, branch & terminal",
    description:
      "Control who sees cost prices, voids POS bills, opens cash drawers, edits online store settings, or logs into the Driver Delivery PWA.",
    metric: "10 security groups",
    href: "/login",
    icon: ShieldCheck,
    highlights: ["Terminal PIN lock", "Delivery-scoped staff login"],
  },
  {
    id: "org-hub",
    tag: "ORGANIZATION HUB",
    title: "Unified governance for multi-store groups",
    description:
      "Monitor store health across branches, manage member stores and directory placement, lock catalog selling prices, and track consolidated orders.",
    metric: "Up to 25+ branches",
    href: "/login",
    icon: Layers,
    highlights: ["Store-level permission ceilings", "Consolidated P&L"],
  },
];

export const RETAIL_FORMATS: VerticalItem[] = [
  {
    id: "grocery",
    name: "Supermarkets & Kirana",
    tagline: "High-speed queues & weight-scale SKUs",
    description:
      "Process peak weekend baskets without lag. Manage loose staples, FMCG barcode variants, expiry alerts, and hyperlocal home delivery.",
    icon: ShoppingBag,
    highlights: ["Sub-35ms barcode scan", "Hold/Recall multiple carts", "Khata monthly settlements"],
  },
  {
    id: "fashion",
    name: "Fashion & Apparel",
    tagline: "Size/color matrix & virtual try-on",
    description:
      "Sell across rack and screen with size/color matrices, seasonal lookbooks, dedicated fashion storefront templates, and AI Virtual Try-On.",
    icon: Shirt,
    highlights: ["Brand & size variants", "Custom fashion storefront", "Try-On integration"],
  },
  {
    id: "pharmacy",
    name: "Pharmacy & Wellness",
    tagline: "Batch & expiry precision on every strip",
    description:
      "Enforce FIFO deduction by expiry date, catch near-expiry stock early, and print compliant customer invoices with batch details.",
    icon: Pill,
    highlights: ["Batch & expiry tracking", "Strip vs box conversions", "Supplier return notes"],
  },
  {
    id: "electronics",
    name: "Electronics & Hardware",
    tagline: "High-value items, GST slabs & credit",
    description:
      "Generate full A4 GST invoices alongside 80mm counter slips, manage distributor GRNs, and track wholesale vs retail price lists.",
    icon: CreditCard,
    highlights: ["Wholesale & retail tiers", "Multi-tender split pay", "Vendor ledger balances"],
  },
  {
    id: "chains",
    name: "Multi-Branch Chains & Malls",
    tagline: "Central headquarters with local agility",
    description:
      "Onboard member stores under your organization, lock approved selling prices across categories, and compare branch sales in real time.",
    icon: Building2,
    highlights: ["Branch KPI comparison", "Org directory storefront", "Scoped staff access"],
  },
  {
    id: "d2c",
    name: "Hyperlocal & Omnichannel",
    tagline: "One inventory across counter, web & rider",
    description:
      "Publish collections, promo banners, coupons, and shipping zones in minutes, then route riders with the built-in Driver App PWA.",
    icon: MapPin,
    highlights: ["Delivery radius verification", "Online + POS unified queue", "Instant tracking pills"],
  },
];

export const MERCHANT_STORIES: TestimonialItem[] = [
  {
    id: "arjun",
    quote:
      "During evening rush hours our fiber connection used to drop twice a week. With offline POS, cashiers never pause checkout—every bill syncs cleanly the second internet returns.",
    author: "Arjun Reddy",
    role: "Managing Partner",
    storeName: "FreshBasket Supermarket",
    city: "Hyderabad",
    metric: "40% faster peak checkout",
  },
  {
    id: "meera",
    quote:
      "Having our physical store stock, fashion lookbook storefront, and GSTR-1 Tally exports under one login eliminated three separate spreadsheets we used to reconcile every Sunday.",
    author: "Meera Nair",
    role: "Founder",
    storeName: "Loom & Thread Apparel",
    city: "Kochi",
    metric: "100% live stock accuracy",
  },
  {
    id: "karthik",
    quote:
      "Moving our four neighborhood branches onto Organization mode gave our central buyer price-lock governance while giving every branch manager live delivery map visibility and Driver PWA logins.",
    author: "Karthik Sharma",
    role: "Operations Director",
    storeName: "CityMed & Daily Needs",
    city: "Bengaluru",
    metric: "4 branches governed centrally",
  },
];

export const PLATFORM_FAQS: FaqItem[] = [
  {
    q: "How does Offline-First POS billing keep working during internet outages?",
    a: "Every POS terminal caches your store catalog, tax rates, and customer list in browser IndexedDB. Bills created offline are queued locally with receipts printed immediately over USB or LAN thermal printers, and automatically reconciled to the backend once connectivity resumes.",
  },
  {
    q: "Do online orders and walk-in POS bills share the same live inventory?",
    a: "Yes. Both Counter POS and your Online Storefront read and reserve stock against the same branch ledger in PostgreSQL/SQLite. When the last unit sells at the counter, it updates availability online immediately.",
  },
  {
    q: "How does the Driver App PWA and Delivery Map work for local deliveries?",
    a: "Staff created with delivery permissions can log directly into the Driver App PWA using their staff email and password. Store managers track active delivery pins on the Online Store Delivery Map while riders receive assigned orders, customer contact details, and turn-by-turn map links.",
  },
  {
    q: "Which thermal printers and invoice formats are supported out of the box?",
    a: `${BRAND_SHORT} supports 58mm (2-inch), 80mm (3-inch) ESC/POS thermal receipts, and A4 GST tax invoices via WebUSB, network LAN printers, or standard browser print. Receipts include your store logo, GSTIN, HSN codes, itemized tax breakdowns, and dynamic UPI QR codes.`,
  },
  {
    q: "Can we export accounting data to Tally Prime and file GST returns easily?",
    a: "Yes. Business and Organization plans include HSN-wise and tax-slab-wise (0%, 5%, 12%, 18%, 28%) GSTR-1 and GSTR-3B summaries alongside 1-click exports in Tally Prime voucher, Excel, CSV, and PDF formats.",
  },
  {
    q: "How do Single Store plans differ from Organization plans?",
    a: "Single Store plans (Starter, Professional, Business) power an independent retail outlet with 1 to 10 POS counters. Organization plans add the multi-branch HQ console for governing multiple member stores, central price locks, directory storefronts, and pooled reporting.",
  },
  {
    q: "Is there a free trial, and how do plan limits work?",
    a: "Our Starter tier is free forever for single-counter shops. All paid tiers (Professional, Business, Organization Starter, and Organization Enterprise) include a 14-day free trial set by platform billing settings, with monthly or discounted annual cycles.",
  },
  {
    q: "Where do store owners, cashiers, and organization managers log in?",
    a: "All store owners, cashiers, managers, and organization admins sign in at the unified /login portal. After authentication, staff choose their assigned branch and either open the Management Console, a PIN-protected POS counter, or Customer Kiosk.",
  },
];

export const FOOTER_COLUMNS: FooterColumn[] = [
  {
    title: "Platform",
    links: [
      { label: "Pricing & Plans", href: "#pricing" },
      { label: "Counter POS & Offline Queue", href: "#workflow-sell" },
      { label: "FIFO Inventory & Batches", href: "#workflow-fulfill" },
      { label: "GST & Tally Exports", href: "#workflow-fulfill" },
      { label: "AI Catalog & Assistant", href: "#workflow-manage" },
    ],
  },
  {
    title: "Commerce",
    links: [
      { label: "Live Online Storefront", href: "/store", external: true },
      { label: "Fashion Store & Try-On", href: "#workflow-sell" },
      { label: "Delivery Map & Zones", href: "#workflow-fulfill" },
      { label: "Driver App PWA", href: "/driver-app", external: true },
      { label: "Customer Khata & Loyalty", href: "#platform" },
    ],
  },
  {
    title: "Governance",
    links: [
      { label: "Multi-Branch Organizations", href: "#workflow-manage" },
      { label: "44-Permission Staff RBAC", href: "#workflow-manage" },
      { label: "Hours & Store Availability", href: "#platform" },
      { label: "Central Price Locks", href: "#workflow-manage" },
      { label: "Retail Formats", href: "#solutions" },
    ],
  },
  {
    title: "Portals",
    links: [
      { label: "Log in to Console", href: "/login" },
      { label: "Create Store Account", href: "/login?mode=register" },
      { label: "POS Terminal Access", href: "/login" },
      { label: "Driver Delivery PWA", href: "/driver-app", external: true },
      { label: "Track Online Order", href: "/track", external: true },
    ],
  },
  {
    title: "Support",
    links: [
      { label: "Platform FAQs", href: "#faq" },
      { label: "Thermal Printer Setup", href: "#faq" },
      { label: "Offline Sync Architecture", href: "#faq" },
      { label: "Security & 2FA", href: "#workflow-manage" },
      { label: "Contact Onboarding", href: "/login?mode=register" },
    ],
  },
];

export const DEFAULT_LANDING_CMS: LandingCmsConfig = {
  enabled: true,
  theme: "orange",
  logo_url: DEFAULT_BRAND_CONFIG.logo_light_url || "/logo.png",
  seo: {
    page_title: `${BRAND_NAME} — Cloud POS, Inventory & Online Storefront Platform`,
    meta_description:
      "Unified retail operating platform combining offline-first Counter POS, multi-branch FIFO inventory, GST & Tally accounting, hyperlocal online storefronts, and Driver PWA delivery dispatch.",
  },
  navigation: {
    top_bar_text:
      "14-day free trial on paid plans · Offline-First Counter POS + Live Online Storefront + Driver Delivery PWA",
    top_bar_cta: "See plans",
    live_store_label: "Live Store",
    login_label: "Log in",
    trial_cta_label: "Start free trial",
    links: [
      { label: "How it works", href: "#how-it-works" },
      { label: `Why ${BRAND_SHORT}`, href: "#why-platform" },
      { label: "Pricing", href: "#pricing" },
      { label: "Platform", href: "#platform" },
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
    launch_btn_label: "Search",
    search_hint: "Search by retail store, brand, or organization name",
    left_image_url: "/landing-hero-retail-left.webp",
    right_image_url: "/landing-hero-retail-right.webp",
    primary_cta_label: "Start free trial",
    secondary_cta_label: "Log in to Console",
    login_cta_label: "Log in to Console",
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
        subtitle: "CENTRALIZED DISPATCH & STORE DISPLAY",
        badge: "DEPARTMENT ROUTING & INVENTORY",
        link: "/warehouses",
        image: "/landing/card-plate.webp",
      },
    ],
    trust_items: [
      "14-day free trial on paid plans",
      "Offline IndexedDB billing queue",
      "58mm, 80mm & A4 GST receipts",
    ],
    benchmarks: [
      { value: "< 35ms", label: "Barcode scan-to-cart response" },
      { value: "44", label: "Granular RBAC staff permissions" },
      { value: "100%", label: "Offline counter continuity" },
      { value: "GSTR + Tally", label: "Automated ledger & voucher exports" },
    ],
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
          "Scan EAN/GTIN barcodes in milliseconds, split Cash/UPI/Card/Khata tenders, and keep billing even during internet outages.",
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
        id: "khata",
        label: "Khata Ledger",
        title: "Customer CRM & Khata Credit",
        description:
          "Extend controlled credit limits at the POS counter and let walk-in customers track statements and settle dues via the Customer Portal.",
        metric: "Credit Limits · OTP Portal",
        icon: "khata",
        bullets: ["Walk-in & registered profiles", "Partial & full repayments", "Loyalty points engine"],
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
        description: "Isolated web portals for Suppliers, Franchises, Staff, and Walk-In Khata Customers.",
        icon: "shield",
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
  pricing: {
    heading: "Choose the right plan for your retail scale",
    single_store_label: "Single Store",
    org_label: "Organizations",
    monthly_label: "Monthly billing",
    annual_label: "Annual billing",
    savings_badge: "Save up to 17% yearly",
    trust_items: [
      "Instant store setup",
      "14-day trial on paid plans",
      "Upgrade or switch cycles anytime",
    ],
  },
  pillars_section: {
    heading: "One unified stack across every counter and channel",
    subtitle:
      `Select or hover over any pillar to inspect how ${BRAND_SHORT} keeps billing, inventory, accounting, and delivery synchronized.`,
    items: CORE_PILLARS.map(({ icon: _icon, ...rest }) => rest),
  },
  workflows_section: {
    heading: "Tools for every retail workflow",
    subtitle:
      "Move faster at the counter, ship online orders cleanly, and close daily GST books without switching systems.",
    pos_badge: "COUNTER POS & CHECKOUT",
    pos_heading: "You scan. Cashiers check out faster—online or off.",
    pos_description:
      "Built for high-footfall retail counters. Ring up EAN/GTIN barcodes in milliseconds, hold and recall multiple shopper baskets, accept split Cash, UPI QR, Card, or Khata tenders, and auto-sync offline queues when Wi-Fi returns.",
    pos_bullets: [
      "Cashier shift opening float, cash drops, and blind Z-report closing",
      "Direct 58mm, 80mm ESC/POS thermal and A4 tax invoice printing",
      "Customer Kiosk & live secondary Customer Facing Display support",
    ],
    pos_primary_cta: "Start Counter POS trial",
    pos_secondary_cta: "Sign in to terminal",
    bento_cards: [
      {
        eyebrow: "OMNICHANNEL WEB STORE",
        title: "Hyperlocal Online Storefront",
        description:
          "Customize storefront themes, banners, collections, promo codes, shipping rules, and pending/registered customer workflows without duplicating stock counts.",
        footerMeta: "Razorpay · PhonePe · Stripe · COD",
        ctaLabel: "Open Live Store",
        ctaHref: "/store",
        external: true,
      },
      {
        eyebrow: "APPAREL & BOUTIQUE COMMERCE",
        title: "Fashion Store & AI Virtual Try-On",
        description:
          "Run dedicated fashion storefront themes with lookbook styling, size matrices, bespoke availability controls, and integrated AI Virtual Try-On for shoppers.",
        footerMeta: "Size Matrix · Lookbooks · Try-On",
        ctaLabel: "Configure in Console",
        ctaHref: "/login",
        external: false,
      },
    ],
    delivery_badge: "LAST-MILE FULFILLMENT",
    delivery_heading: "Live delivery map & Driver App PWA built in.",
    delivery_description:
      "See every pending and out-for-delivery online order plotted cleanly on your branch Delivery Map. Staff with delivery permissions authenticate directly into the mobile Driver PWA for instant notifications, customer routes, and live order tracking.",
    delivery_bullets: [
      "Delivery-permission gated staff authentication on the Driver PWA",
      "Configure branch map pins, delivery radius (km), and store operating hours",
      "Customer live tracking pill with status progression and route ETA",
    ],
    delivery_cta: "Open Driver App PWA",
    stock_badge: "STOCK & TAX ACCOUNTING",
    stock_heading: "Keep FIFO stock accurate and GST books reconciled.",
    stock_description:
      "Receive supplier GRN invoices, manage godown stock transfers, print Code-128 thermal price tags, and generate real-time CGST, SGST, and IGST summaries exported directly for Tally Prime.",
    stock_bullets: [
      "FIFO batch expiry deduction prevents dead-stock write-offs",
      "11 live retail reports plus Top-Header Day Ledger summary",
      "Customer Khata credit limits and supplier payment tracking",
    ],
  },
  governance_section: {
    badge: "AI & Enterprise Governance",
    heading: "Built-in AI tools and multi-store control.",
    description:
      "Automate tedious catalog entry and bulk pricing updates with preview-safe AI tools while enforcing strict role permissions across every counter, branch, and organization store.",
    cta_label: "Open Store Console",
    items: AI_GOVERNANCE_PANELS.map(({ icon: _icon, ...rest }) => rest),
  },
  solutions_section: {
    heading: "Built for every modern retail format",
    subtitle:
      "Configure billing shortcuts, inventory rules, tax slabs, and storefront appearance around the way your store operates.",
    cta_label: "Start free trial",
    items: RETAIL_FORMATS.map(({ icon: _icon, ...rest }) => rest),
  },
  testimonials_section: {
    heading: "Trusted by store operators who cannot afford downtime",
    subtitle:
      "Real operational workflows across single stores, fashion boutiques, and multi-branch groups.",
    cta_label: "Log in to Console",
    items: MERCHANT_STORIES,
  },
  faq_section: {
    heading: `${BRAND_SHORT} platform FAQs`,
    items: PLATFORM_FAQS,
  },
  footer_cta: {
    cta_heading: "Your retail operations, unified. Ready today.",
    cta_subtitle:
      "Start your 14-day free trial or sign in to configure counters, branches, online store themes, GST settings, and Driver App access.",
    primary_cta_label: "Start free trial",
    secondary_cta_label: "Log in to Console",
    checklist_title: "Store Launch Readiness",
    checklist_badge: "14-Day Trial Included",
    checklist_steps: [
      {
        num: "01",
        title: "Register store & configure branches",
        detail: "Set store hours, tax GSTIN, delivery zones, and invite counter or delivery staff.",
      },
      {
        num: "02",
        title: "Import catalog or scan barcodes",
        detail: "Sync from global FMCG master catalog, CSV/GRN invoices, or AI product upload.",
      },
      {
        num: "03",
        title: "Sell across POS, Web Store & Driver PWA",
        detail: "Bill walk-in shoppers offline, fulfill online orders, and track riders live.",
      },
    ],
    brand_title: `${BRAND_NAME} Platform`,
    brand_subtitle: "Cloud POS, Inventory, GST Accounting & Omnichannel Storefront",
    badges: ["GST Ready", "Tally Prime", "UPI & Razorpay", "58mm / 80mm ESC/POS"],
    copyright_text: `© ${new Date().getFullYear()} ${BRAND_LEGAL}. All rights reserved.`,
    columns: FOOTER_COLUMNS,
  },
};

export function mergeLandingCms(partial?: Partial<LandingCmsConfig> | null): LandingCmsConfig {
  if (!partial || typeof partial !== "object") return DEFAULT_LANDING_CMS;
  const rawTheme = (partial.theme as LandingThemeId) || DEFAULT_LANDING_CMS.theme;
  const validTheme: LandingThemeId = rawTheme in LANDING_THEME_PRESETS ? rawTheme : "orange";

  const mergedHeroCards = (
    Array.isArray(partial.hero?.cards) && partial.hero.cards.length > 0
      ? partial.hero.cards
      : (DEFAULT_LANDING_CMS.hero.cards ?? [])
  ).map((card, idx) => ({
    ...card,
    image: normalizeLandingAssetUrl(
      card.image,
      DEFAULT_LANDING_CMS.hero.cards?.[idx]?.image ?? "/landing/card-basket.webp",
    ),
  }));

  return {
    enabled: partial.enabled !== false,
    theme: validTheme,
    logo_url: partial.logo_url || DEFAULT_LANDING_CMS.logo_url,
    seo: {
      ...DEFAULT_LANDING_CMS.seo,
      ...(partial.seo ?? {}),
    },
    navigation: {
      ...DEFAULT_LANDING_CMS.navigation,
      ...(partial.navigation ?? {}),
      links: Array.isArray(partial.navigation?.links) && partial.navigation.links.length > 0
        ? partial.navigation.links
        : DEFAULT_LANDING_CMS.navigation.links,
    },
    hero: {
      ...DEFAULT_LANDING_CMS.hero,
      ...(partial.hero ?? {}),
      bg_image_url: normalizeLandingAssetUrl(
        partial.hero?.bg_image_url,
        DEFAULT_LANDING_CMS.hero.bg_image_url ?? "/landing-hero-bg.webp",
      ),
      left_image_url: normalizeLandingAssetUrl(
        partial.hero?.left_image_url,
        DEFAULT_LANDING_CMS.hero.left_image_url,
      ),
      right_image_url: normalizeLandingAssetUrl(
        partial.hero?.right_image_url,
        DEFAULT_LANDING_CMS.hero.right_image_url,
      ),
      cards: mergedHeroCards,
      trust_items: Array.isArray(partial.hero?.trust_items) && partial.hero.trust_items.length > 0
        ? partial.hero.trust_items
        : DEFAULT_LANDING_CMS.hero.trust_items,
      benchmarks: Array.isArray(partial.hero?.benchmarks) && partial.hero.benchmarks.length > 0
        ? partial.hero.benchmarks
        : DEFAULT_LANDING_CMS.hero.benchmarks,
    },
    editorial: {
      ...DEFAULT_LANDING_CMS.editorial!,
      ...(partial.editorial ?? {}),
      left_image_url: normalizeLandingAssetUrl(
        partial.editorial?.left_image_url,
        DEFAULT_LANDING_CMS.editorial!.left_image_url,
      ),
      right_image_url: normalizeLandingAssetUrl(
        partial.editorial?.right_image_url,
        DEFAULT_LANDING_CMS.editorial!.right_image_url,
      ),
      stats: Array.isArray(partial.editorial?.stats) && partial.editorial.stats.length > 0
        ? partial.editorial.stats
        : DEFAULT_LANDING_CMS.editorial!.stats,
    },
    showcase: {
      ...DEFAULT_LANDING_CMS.showcase!,
      ...(partial.showcase ?? {}),
      items: Array.isArray(partial.showcase?.items) && partial.showcase.items.length > 0
        ? partial.showcase.items
        : DEFAULT_LANDING_CMS.showcase!.items,
    },
    enterprise: {
      ...DEFAULT_LANDING_CMS.enterprise!,
      ...(partial.enterprise ?? {}),
      benefits: Array.isArray(partial.enterprise?.benefits) && partial.enterprise.benefits.length > 0
        ? partial.enterprise.benefits
        : DEFAULT_LANDING_CMS.enterprise!.benefits,
    },
    download_cta: {
      ...DEFAULT_LANDING_CMS.download_cta!,
      ...(partial.download_cta ?? {}),
    },
    pricing: {
      ...DEFAULT_LANDING_CMS.pricing,
      ...(partial.pricing ?? {}),
      trust_items: Array.isArray(partial.pricing?.trust_items) && partial.pricing.trust_items.length > 0
        ? partial.pricing.trust_items
        : DEFAULT_LANDING_CMS.pricing.trust_items,
    },
    pillars_section: {
      ...DEFAULT_LANDING_CMS.pillars_section,
      ...(partial.pillars_section ?? {}),
      items: Array.isArray(partial.pillars_section?.items) && partial.pillars_section.items.length > 0
        ? partial.pillars_section.items
        : DEFAULT_LANDING_CMS.pillars_section.items,
    },
    workflows_section: {
      ...DEFAULT_LANDING_CMS.workflows_section,
      ...(partial.workflows_section ?? {}),
      pos_bullets: Array.isArray(partial.workflows_section?.pos_bullets) && partial.workflows_section.pos_bullets.length > 0
        ? partial.workflows_section.pos_bullets
        : DEFAULT_LANDING_CMS.workflows_section.pos_bullets,
      bento_cards: Array.isArray(partial.workflows_section?.bento_cards) && partial.workflows_section.bento_cards.length > 0
        ? partial.workflows_section.bento_cards
        : DEFAULT_LANDING_CMS.workflows_section.bento_cards,
      delivery_bullets: Array.isArray(partial.workflows_section?.delivery_bullets) && partial.workflows_section.delivery_bullets.length > 0
        ? partial.workflows_section.delivery_bullets
        : DEFAULT_LANDING_CMS.workflows_section.delivery_bullets,
      stock_bullets: Array.isArray(partial.workflows_section?.stock_bullets) && partial.workflows_section.stock_bullets.length > 0
        ? partial.workflows_section.stock_bullets
        : DEFAULT_LANDING_CMS.workflows_section.stock_bullets,
    },
    governance_section: {
      ...DEFAULT_LANDING_CMS.governance_section,
      ...(partial.governance_section ?? {}),
      items: Array.isArray(partial.governance_section?.items) && partial.governance_section.items.length > 0
        ? partial.governance_section.items
        : DEFAULT_LANDING_CMS.governance_section.items,
    },
    solutions_section: {
      ...DEFAULT_LANDING_CMS.solutions_section,
      ...(partial.solutions_section ?? {}),
      items: Array.isArray(partial.solutions_section?.items) && partial.solutions_section.items.length > 0
        ? partial.solutions_section.items
        : DEFAULT_LANDING_CMS.solutions_section.items,
    },
    testimonials_section: {
      ...DEFAULT_LANDING_CMS.testimonials_section,
      ...(partial.testimonials_section ?? {}),
      items: Array.isArray(partial.testimonials_section?.items) && partial.testimonials_section.items.length > 0
        ? partial.testimonials_section.items
        : DEFAULT_LANDING_CMS.testimonials_section.items,
    },
    faq_section: {
      ...DEFAULT_LANDING_CMS.faq_section,
      ...(partial.faq_section ?? {}),
      items: Array.isArray(partial.faq_section?.items) && partial.faq_section.items.length > 0
        ? partial.faq_section.items
        : DEFAULT_LANDING_CMS.faq_section.items,
    },
    footer_cta: {
      ...DEFAULT_LANDING_CMS.footer_cta,
      ...(partial.footer_cta ?? {}),
      checklist_steps: Array.isArray(partial.footer_cta?.checklist_steps) && partial.footer_cta.checklist_steps.length > 0
        ? partial.footer_cta.checklist_steps
        : DEFAULT_LANDING_CMS.footer_cta.checklist_steps,
      badges: Array.isArray(partial.footer_cta?.badges) && partial.footer_cta.badges.length > 0
        ? partial.footer_cta.badges
        : DEFAULT_LANDING_CMS.footer_cta.badges,
      columns: Array.isArray(partial.footer_cta?.columns) && partial.footer_cta.columns.length > 0
        ? partial.footer_cta.columns
        : DEFAULT_LANDING_CMS.footer_cta.columns,
    },
  };
}
