"use client";

import { SmsSettingsPanel } from "../sms-settings-panel";
import { GatewaysPanel } from "../components/gateways-panel";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Copy,
  Cpu,
  CreditCard,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderTree,
  Globe,
  HardDrive,
  Languages,
  Layers,
  Mail,
  MessageSquare,
  Package,
  Palette,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Send,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Smartphone,
  Store,
  Terminal,
  Trash2,
  Type,
  Upload,
  UserCheck,
  UserCircle,
  Users,
  X,
  XCircle,
  RotateCcw,
  Image as ImageIcon,
} from "lucide-react";
import Link from "next/link";
import { notFound, useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  formatDateTimeIST,
  formatRelativeIST,
  formatTimeIST,
  parseServerDate,
  todayDateIST,
} from "@selfx/types";
import {
  DEFAULT_BRAND_CONFIG,
  ErrorStateBanner,
  Modal,
  SettingsToggleRow,
  StatusBadge,
  TimePicker,
  countryCodeToFlagEmoji,
  notify,
  resolveBrandOrigin,
  usePlatformLocalization,
} from "@selfx/ui";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminPageHeader, AdminSaveBar, AdminStatTile } from "../admin-ui";

type LogEntry = {
  id: string;
  level: string;
  source: string;
  action: string;
  message: string;
  actor_kind: string;
  actor_id: string | null;
  ip: string | null;
  status: string;
  created_at: string;
};

type GatewayConfig = {
  enabled: boolean;
  mode?: string;
  currency?: string;
  [key: string]: any;
};

type FirebasePhoneAuthStatus = {
  enabled: boolean;
  ready: boolean;
  web_config_configured: boolean;
  source: string;
  project_id: string;
  auth_domain: string;
  has_api_key: boolean;
  has_app_id: boolean;
  has_messaging_sender_id: boolean;
};

type UserAppUiStyle = "classic" | "liquid_glass";
type UserAppFontPreset = "inter" | "plus_jakarta" | "dm_sans" | "sf_pro_system";

type UserAppAppearanceSettings = {
  ui_style: UserAppUiStyle;
  font_preset: UserAppFontPreset;
  allow_user_override: boolean;
};

type PlatformSettingsData = {
  branding: {
    logo_url: string;
    favicon_url: string;
  };
  user_app_appearance: UserAppAppearanceSettings;
  general: {
    platform_name: string;
    support_email: string;
    support_phone: string;
    default_currency: string;
    default_timezone: string;
    trial_days: number;
    grace_period_days: number;
    maintenance_mode: boolean;
    maintenance_message?: string;
    maintenance_until?: string;
    allow_self_registration: boolean;
    franchise_store_access_enabled?: boolean;
    copyright_text?: string;
    date_format?: string;
    time_format?: string;
    week_starts?: string;
  };
  profile: {
    name: string;
    email: string;
    phone: string;
    designation: string;
    role: string;
  };
  languages: {
    default_language: string;
    supported_languages: string[];
    enable_multilingual_storefront: boolean;
    auto_translate_catalog: boolean;
    currency: string;
    number_format: string;
  };
  pwa: {
    name: string;
    short_name: string;
    theme_color: string;
    background_color: string;
    display_mode: string;
    start_url: string;
    logo_url: string;
    offline_caching: boolean;
  };
  storage: {
    driver: "local" | "s3" | "spaces";
    s3_bucket: string;
    s3_region: string;
    s3_key: string;
    s3_secret: string;
    spaces_endpoint: string;
    spaces_bucket: string;
    spaces_region: string;
    spaces_key: string;
    spaces_secret: string;
    cleanup_unused_age_days: number;
    cleanup_folders: string[];
  };
  security: {
    enforce_2fa: boolean;
    session_timeout_minutes: number;
    max_login_attempts: number;
    lockout_duration_minutes: number;
    require_strong_password: boolean;
    force_single_session: boolean;
    driver_token_lifetime_minutes: number | null;
  };
  mail: {
    driver: string;
    host: string;
    port: number;
    username: string;
    password?: string;
    encryption: string;
    from_address: string;
    from_name: string;
    reply_to?: string;
  };
  sms: {
    provider: string;
    sender_id: string;
    api_key: string;
    dlt_entity_id: string;
    enabled: boolean;
    webhook_url?: string;
  };
  sms_providers: Record<string, Record<string, string | boolean>>;
  auth: { firebase_phone_auth_enabled: boolean };
  auth_methods: { email_password: boolean; phone_otp: boolean };
  signup: {
    require_email_verification: boolean;
    require_admin_approval: boolean;
    email_admin_on_signup: boolean;
  };
  maps: { api_key: string; server_api_key?: string };
  whatsapp: {
    provider: string;
    phone_number_id: string;
    business_account_id: string;
    access_token: string;
    enabled: boolean;
    verify_token?: string;
  };
  gateways: Record<string, GatewayConfig>;
  email_templates: {
    key: string;
    name: string;
    trigger?: string;
    subject: string;
    body: string;
    active: boolean;
  }[];
  sms_templates: {
    key: string;
    name: string;
    dlt_template_id: string;
    content: string;
    active: boolean;
  }[];
};

export default function SectionPage() {
  const params = useParams<{ section: string }>();
  const section = params?.section ?? "";

  if (section === "backups") return <BackupsSection />;
  if (section === "queue-monitoring") return <QueueMonitoringSection />;
  if (section === "how-it-works") return <HowItWorksSection />;
  if (section === "impersonation-logs") return <ImpersonationLogsSection />;
  if (
    section === "general-settings" ||
    section === "email-templates" ||
    section === "sms-templates" ||
    section === "mail-settings" ||
    section === "sms-settings" ||
    section === "gateways" ||
    section === "whatsapp-settings" ||
    section === "templates"
  ) {
    return <SettingsAndTemplatesSection mode={section} />;
  }

  notFound();
}

/* ============================================================================
 * 2. HOW IT WORKS (/how-it-works) — Matching Image 5
 * ========================================================================== */
function HowItWorksSection() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const faqs = [
    {
      q: "How does multi-store store isolation work on our platform?",
      a: "Every merchant organization is provisioned as an isolated Store with one or more Stores. All inventory items, stock batches, POS sales, customers, loyalty wallets, and staff roles are scoped strictly to that tenant and store.",
    },
    {
      q: "How do Counter POS sales and Online Storefront orders share inventory?",
      a: "Both Counter POS and the store's Online Storefront deduct from the same real-time Store Item and Stock Batch ledger using FIFO batch allocation. When an item is sold at the counter or checked out online, stock updates immediately.",
    },
    {
      q: "What happens when a Super Admin edits a Plan's limits or features?",
      a: "Plan changes in the Super Admin Plans page apply immediately across the platform. Any feature flag toggled on or off (such as Online Storefront, Loyalty Rewards, or WhatsApp Alerts) is reflected on the store's next API request without redeployment.",
    },
    {
      q: "How does Store Impersonation work for technical support?",
      a: "From the Stores detail page, a Super Admin can click Impersonate to generate a short-lived, audited support token into the Merchant Console. Every impersonation start and stop action is recorded in Impersonation Logs.",
    },
    {
      q: "How do Payment Gateways work for tenants vs. platform subscriptions?",
      a: "Stores configure their own store checkout gateways (Razorpay, Stripe, PhonePe, Paytm, UPI, Cash) in the Store Console for customer orders, while Super Admin configures platform-level gateways and Legal Entity GST details for SaaS subscription invoices.",
    },
    {
      q: "How does the Global Master Catalog help retail stores onboard faster?",
      a: "Super Admins maintain verified FMCG & retail products with barcodes (GTIN/EAN), HSN codes, GST tax classes, and reference MRPs in the Global Catalog. Stores can import products from the master catalog into their store in one click.",
    },
  ];

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <AdminPageHeader
        icon={BookOpen}
        iconClass="bg-indigo-600 text-white"
        title="How the platform works"
        subtitle="Architectural guide to tenant onboarding, Counter POS & thermal billing, Online Storefront fulfilment, and SaaS subscription governance."
      />

      {/* 3 Core Architecture Pillar Cards */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <ShoppingBag className="h-4 w-4" />
              </span>
              <h2 className="text-sm font-semibold text-slate-900">Counter POS &amp; Shift Engine</h2>
            </div>
            <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
              Real-Time + Offline
            </span>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-500">
            High-speed barcode scanning, quick keys, hold bills, split tender payments (Cash, UPI, Card, Wallet), cashier shift X/Z readings, and 80mm/58mm thermal receipt printing.
          </p>
          <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              FIFO batch stock deduction &amp; expiry tracking
            </li>
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              GST tax calculation (CGST / SGST / IGST / Cess)
            </li>
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Returns, exchanges, and void audit trails
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <Globe className="h-4 w-4" />
              </span>
              <h2 className="text-sm font-semibold text-slate-900">Online Storefront &amp; Delivery</h2>
            </div>
            <span className="rounded-md bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
              Live Sync
            </span>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-500">
            Every store gets an instant online storefront synced directly with its live inventory, categories, MRP discounts, customer OTP login, and PIN-code delivery zones.
          </p>
          <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Zero mock data — 100% live store catalog &amp; pricing
            </li>
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Customer mobile OTP verification &amp; order tracking
            </li>
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Unified pick-list &amp; dispatch transitions in Console
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                <Layers className="h-4 w-4" />
              </span>
              <h2 className="text-sm font-semibold text-slate-900">SaaS Plans &amp; Control Plane</h2>
            </div>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
              Super Admin
            </span>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-slate-500">
            Centralized governance over tenant provisioning, Starter/Professional/Enterprise plans, dynamic feature flags, usage quotas, and GST subscription invoicing.
          </p>
          <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              23 toggleable platform modules &amp; 8 resource quotas
            </li>
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Per-store feature overrides &amp; instant suspension
            </li>
            <li className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              Audited support impersonation &amp; health monitoring
            </li>
          </ul>
        </div>
      </div>

      {/* Workflow 1: Store Onboarding & Provisioning */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent">
            <Store className="h-4 w-4" />
          </span>
          <h2 className="text-[15.5px] font-semibold text-slate-900">
            1. Store onboarding &amp; store provisioning flow
          </h2>
        </div>
        <div className="mt-5 space-y-4">
          {[
            {
              step: "1",
              title: "Primary Store Creation",
              desc: "Super Admin creates a new tenant from the Stores page with a store name, unique slug (e.g. flagship-01), owner email, password, and subscription plan (Starter, Professional, or Enterprise).",
            },
            {
              step: "2",
              title: "Automated Provisioning Pipeline",
              desc: "The platform provisions the store organization, default store, owner staff account, default roles (Owner, Manager, Cashier, Inventory Clerk), tax slabs, and subscription record.",
            },
            {
              step: "3",
              title: "Catalog & Opening Stock Setup",
              desc: "The merchant signs into the Store Console (/login), creates categories, brands, and units, or imports products from CSV / Global Master Catalog with opening batch stock and barcodes.",
            },
            {
              step: "4",
              title: "Printer, Receipt & Gateway Configuration",
              desc: "The merchant configures their 80mm/58mm thermal printer layout, store hours, and enables payment gateways (Razorpay, Stripe, PhonePe, Paytm, or UPI).",
            },
            {
              step: "5",
              title: "Staff & Role Permission Assignment",
              desc: "The merchant invites cashiers and store managers in the Staff & Roles page and configures granular module permissions per role.",
            },
          ].map((item) => (
            <div key={item.step} className="flex items-start gap-3.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-[11.5px] font-semibold text-accent-ink">
                {item.step}
              </span>
              <div>
                <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Workflow 2 & 3 Side-by-Side */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-2">
            <Printer className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              2. Counter POS &amp; Shift Lifecycle
            </h2>
          </div>
          <div className="mt-5 space-y-4">
            {[
              {
                step: "1",
                title: "Open Cashier Shift",
                desc: "Cashier opens a shift with opening cash float. All cash movements, sales, and returns are tied to the active shift.",
              },
              {
                step: "2",
                title: "Scan Barcodes & Build Cart",
                desc: "Items are scanned via barcode or tapped from Quick Keys. Promotional coupons, line discounts, and GST are calculated automatically.",
              },
              {
                step: "3",
                title: "Collect Tender & Print Thermal Receipt",
                desc: "Cashier collects Cash, UPI, Card, or Store Wallet tender. Stock is deducted via FIFO and a thermal receipt is generated.",
              },
              {
                step: "4",
                title: "Close Shift & Z-Report Reconciliation",
                desc: "At end of day, cashier enters counted drawer cash. The system calculates expected vs. actual cash variance and generates the Z-Report.",
              },
            ].map((item) => (
              <div key={item.step} className="flex items-start gap-3.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-[11px] font-semibold text-white">
                  {item.step}
                </span>
                <div>
                  <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              3. Online Storefront &amp; Order Fulfilment
            </h2>
          </div>
          <div className="mt-5 space-y-4">
            {[
              {
                step: "1",
                title: "Live Store Discovery",
                desc: "Customers visit the store URL (?store=slug). The storefront resolves the store's real store profile, categories, banners, and in-stock items.",
              },
              {
                step: "2",
                title: "Cart, Mobile OTP & Address Selection",
                desc: "Shoppers add items to cart, verify their mobile number via OTP, apply store coupons, and choose Home Delivery or Store Pickup.",
              },
              {
                step: "3",
                title: "Online Checkout & Stock Reservation",
                desc: "Order is placed via online gateway or Cash on Delivery. Inventory is deducted immediately and an order number is issued.",
              },
              {
                step: "4",
                title: "Console Pick-List & Dispatch Transitions",
                desc: "Store staff view the incoming order in Console Orders, pack items using the Pick-List, and transition status from Confirmed → Packed → Out for Delivery → Delivered.",
              },
            ].map((item) => (
              <div key={item.step} className="flex items-start gap-3.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-semibold text-white">
                  {item.step}
                </span>
                <div>
                  <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Key Capabilities Grid */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-sm font-semibold text-slate-900">Platform Capabilities Overview</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: Users,
              title: "Granular Role & Staff RBAC",
              desc: "Stores create custom roles and assign module-level permissions for POS, Inventory, Purchases, Reports, and Settings.",
            },
            {
              icon: Package,
              title: "Batch Inventory & Purchases",
              desc: "Full GRN purchase receiving, supplier ledger, purchase returns, stock counts, inter-store transfers, and low-stock/expiry alerts.",
            },
            {
              icon: CreditCard,
              title: "Customer CRM, Wallet & Loyalty",
              desc: "Track customer purchase history, manage loyalty rewards and store wallet balances, and segment high-value buyers.",
            },
            {
              icon: Activity,
              title: "10+ Retail & GST Reports",
              desc: "Sales summary, product velocity, gross profit & margin, GST tax breakdown, shift Z-reports, and stock valuation.",
            },
          ].map((cap) => {
            const Icon = cap.icon;
            return (
              <div key={cap.title} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <Icon className="h-4 w-4 text-slate-700" />
                <div className="mt-2.5 text-xs font-semibold text-slate-900">{cap.title}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{cap.desc}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Status Lifecycle */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-sm font-semibold text-slate-900">
          Subscription &amp; Store Status Lifecycle
        </h2>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-semibold">
          <span className="rounded-lg bg-blue-50 px-3 py-1.5 text-blue-700">Trialing</span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
          <span className="rounded-lg bg-emerald-50 px-3 py-1.5 text-emerald-700">Active</span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
          <span className="rounded-lg bg-amber-50 px-3 py-1.5 text-amber-700">Past Due</span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
          <span className="rounded-lg bg-orange-50 px-3 py-1.5 text-orange-700">Grace Period</span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
          <span className="rounded-lg bg-rose-50 px-3 py-1.5 text-rose-700">Suspended</span>
        </div>
        <div className="mt-4 grid gap-3 text-xs text-slate-600 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <span className="font-semibold text-slate-900">Trialing:</span> New store on a trial period with full access to their selected plan features.
          </div>
          <div>
            <span className="font-semibold text-slate-900">Active:</span> Subscription invoice paid or UTR verified; all plan modules and quotas unlocked.
          </div>
          <div>
            <span className="font-semibold text-slate-900">Suspended:</span> Super Admin or billing expiry has paused store access until reactivated.
          </div>
        </div>
      </div>

      {/* Expandable FAQ */}
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-sm font-semibold text-slate-900">Frequently Asked Questions</h2>
        <div className="mt-4 divide-y divide-slate-100">
          {faqs.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="py-3">
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between text-left text-xs font-semibold text-slate-900"
                >
                  <span>{item.q}</span>
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  )}
                </button>
                {isOpen ? (
                  <p className="mt-2 text-xs leading-relaxed text-slate-500">{item.a}</p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* Quick Actions Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="text-xs font-semibold text-slate-900">Quick Actions</div>
        <div className="mt-3 flex flex-wrap gap-2">
          {[
            { href: "/tenants", label: "View Stores" },
            { href: "/plans", label: "Manage Plans" },
            { href: "/subscriptions", label: "Subscriptions" },
            { href: "/staff", label: "Platform Staff" },
            { href: "/payments-overview", label: "Payments Overview" },
            { href: "/catalog", label: "Global Catalog" },
            { href: "/health", label: "Logs & System Health" },
          ].map((act) => (
            <Link
              key={act.href}
              href={act.href}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              {act.label}
              <ArrowRight className="h-3 w-3 text-slate-400" />
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 5. IMPERSONATION LOGS (/impersonation-logs)
 * ========================================================================== */
function ImpersonationLogsSection() {
  const [logs, setLogs] = useState<{
    id: string;
    admin_email?: string;
    tenant_name?: string;
    user_email?: string | null;
    status?: string;
    created_at?: string;
    used_at?: string | null;
    stopped_at?: string | null;
  }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "completed" | "issued">("all");

  async function loadLogs() {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data: { impersonation_logs: typeof logs } }>("/api/v1/platform/logs");
      setLogs(res.data?.impersonation_logs ?? []);
    } catch (err: unknown) {
      setError(extractApiError(err, "The impersonation log could not be loaded."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLogs();
  }, []);

  function when(value?: string | null) {
    return formatDateTimeIST(value, { showTzSuffix: true });
  }

  function resolveSessionState(log: (typeof logs)[number]): "active" | "completed" | "issued" {
    const raw = (log.status || "").toLowerCase();
    if (log.stopped_at || raw === "stopped" || raw === "ended" || raw === "completed") {
      return "completed";
    }
    if (raw === "active" || (log.used_at && !log.stopped_at)) {
      return "active";
    }
    return "issued";
  }

  function computeDuration(usedAt?: string | null, stoppedAt?: string | null): string {
    if (!usedAt) return "Not entered";
    const startMs = parseServerDate(usedAt)?.getTime() ?? Number.NaN;
    if (Number.isNaN(startMs)) return "—";
    const endMs = stoppedAt ? (parseServerDate(stoppedAt)?.getTime() ?? Date.now()) : Date.now();
    const diffSec = Math.max(0, Math.floor((endMs - startMs) / 1000));
    const mins = Math.floor(diffSec / 60);
    const hrs = Math.floor(mins / 60);
    if (hrs > 0) return `${hrs}h ${mins % 60}m`;
    if (mins > 0) return `${mins}m ${diffSec % 60}s`;
    return `${diffSec}s`;
  }

  const activeCount = logs.filter((l) => resolveSessionState(l) === "active").length;
  const completedCount = logs.filter((l) => resolveSessionState(l) === "completed").length;
  const storesAssistedCount = new Set(logs.map((l) => l.tenant_name).filter(Boolean)).size;

  const filteredLogs = logs.filter((log) => {
    const state = resolveSessionState(log);
    if (statusFilter !== "all" && state !== statusFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      (log.tenant_name || "").toLowerCase().includes(q) ||
      (log.admin_email || "").toLowerCase().includes(q) ||
      (log.user_email || "").toLowerCase().includes(q)
    );
  });

  function exportCsv() {
    const header = ["Store", "Administrator", "Owner", "Issued", "Entered", "Exited", "Status"];
    const rows = filteredLogs.map((l) => [
      l.tenant_name ?? "",
      l.admin_email ?? "",
      l.user_email ?? "",
      when(l.created_at),
      when(l.used_at),
      when(l.stopped_at),
      l.status ?? resolveSessionState(l),
    ]);
    const csv = [header, ...rows]
      .map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `impersonation-logs-${todayDateIST()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success("Impersonation logs exported as CSV.");
  }

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <AdminPageHeader
        icon={UserCheck}
        iconClass="bg-indigo-600 text-white"
        title="Impersonation audit logs"
        subtitle="Immutable trace of every super-admin support impersonation token issued, entered, and exited across stores."
        pills={
          <>
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
              {logs.length} total sessions
            </span>
            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
              {activeCount} active
            </span>
          </>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={filteredLogs.length === 0}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13.5px] font-semibold text-accent-ink shadow-sm hover:opacity-95 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Export CSV
            </button>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load impersonation logs"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void loadLogs()}
          retrying={loading}
        />
      ) : null}

      {/* 4 KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AdminStatTile
          icon={ShieldCheck}
          iconClass="bg-orange-50 text-accent"
          label="Total sessions"
          value={logs.length}
          hint="All audited support tokens"
        />
        <AdminStatTile
          icon={Activity}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Active now"
          value={activeCount}
          hint="Open support sessions live"
        />
        <AdminStatTile
          icon={CheckCircle2}
          iconClass="bg-slate-100 text-slate-600"
          label="Completed sessions"
          value={completedCount}
          hint="Cleanly exited by admin"
        />
        <AdminStatTile
          icon={Store}
          iconClass="bg-sky-50 text-sky-600"
          label="Stores assisted"
          value={storesAssistedCount}
          hint="Distinct tenant storefronts"
        />
      </div>

      {/* Audit Table Container with Filter Toolbar */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search store, admin email, or owner..."
              className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-[13px] text-slate-900 outline-none focus:border-accent"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50/90 p-1">
            {(
              [
                { id: "all", label: `All (${logs.length})` },
                { id: "active", label: `Active (${activeCount})` },
                { id: "completed", label: `Completed (${completedCount})` },
                {
                  id: "issued",
                  label: `Issued (${logs.filter((l) => resolveSessionState(l) === "issued").length})`,
                },
              ] as const
            ).map((pill) => {
              const active = statusFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`rounded-xl px-3.5 py-1.5 text-[12.5px] transition ${
                    active
                      ? "bg-white font-semibold text-slate-900 shadow-2xs"
                      : "font-medium text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[11.5px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3.5">Store</th>
                <th className="px-4 py-3.5">Administrator</th>
                <th className="px-4 py-3.5">Owner</th>
                <th className="px-4 py-3.5">Issued</th>
                <th className="px-4 py-3.5">Entered</th>
                <th className="px-4 py-3.5">Exited</th>
                <th className="px-4 py-3.5">Duration</th>
                <th className="px-5 py-3.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.map((log) => {
                const state = resolveSessionState(log);
                const storeInitial = (log.tenant_name || "S").slice(0, 1).toUpperCase();
                return (
                  <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-[12px] font-semibold text-accent">
                          {storeInitial}
                        </span>
                        <span className="font-semibold text-slate-900">{log.tenant_name || "Unknown store"}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                        {log.admin_email || "—"}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-slate-600">{log.user_email ?? "—"}</td>
                    <td className="num px-4 py-3.5 text-slate-500">{when(log.created_at)}</td>
                    <td className="num px-4 py-3.5 text-slate-500">{when(log.used_at)}</td>
                    <td className="num px-4 py-3.5 text-slate-500">{when(log.stopped_at)}</td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700">
                        <Clock className="h-3 w-3 text-slate-400" />
                        {computeDuration(log.used_at, log.stopped_at)}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                          state === "active"
                            ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                            : state === "completed"
                              ? "border border-slate-200 bg-slate-100 text-slate-700"
                              : "border border-amber-200 bg-amber-50 text-amber-800"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            state === "active"
                              ? "bg-emerald-500"
                              : state === "completed"
                                ? "bg-slate-400"
                                : "bg-amber-500"
                          }`}
                        />
                        {log.status || state}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {filteredLogs.length === 0 && !error ? (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-xs text-slate-400">
                    {logs.length === 0
                      ? "No impersonation sessions recorded yet."
                      : "No impersonation sessions match your search or status filter."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 6. SETTINGS & TEMPLATES (General, Email/SMS Templates, Mail, SMS, Gateways, WhatsApp)
 * ========================================================================== */
const DEFAULT_USER_APP_APPEARANCE: UserAppAppearanceSettings = {
  ui_style: "classic",
  font_preset: "inter",
  allow_user_override: true,
};

function sanitizeUserAppAppearance(
  raw?: Partial<UserAppAppearanceSettings> | null,
): UserAppAppearanceSettings {
  const uiStyle: UserAppUiStyle =
    raw?.ui_style === "liquid_glass" ? "liquid_glass" : "classic";
  const fontPreset: UserAppFontPreset =
    raw?.font_preset === "plus_jakarta" ||
    raw?.font_preset === "dm_sans" ||
    raw?.font_preset === "sf_pro_system"
      ? raw.font_preset
      : "inter";
  const allowUserOverride =
    typeof raw?.allow_user_override === "boolean"
      ? raw.allow_user_override
      : true;
  return {
    ui_style: uiStyle,
    font_preset: fontPreset,
    allow_user_override: allowUserOverride,
  };
}

const DEFAULT_PLATFORM_SETTINGS: PlatformSettingsData = {
  branding: {
    logo_url: "/logo.png",
    favicon_url: "/favicon.png",
  },
  user_app_appearance: { ...DEFAULT_USER_APP_APPEARANCE },
  general: {
    platform_name: DEFAULT_BRAND_CONFIG.app_name,
    support_email: DEFAULT_BRAND_CONFIG.support_email,
    support_phone: "",
    default_currency: "INR",
    default_timezone: "Asia/Kolkata",
    trial_days: 14,
    grace_period_days: 7,
    maintenance_mode: false,
    maintenance_message: `${DEFAULT_BRAND_CONFIG.app_name} is undergoing scheduled infrastructure upgrades. Services will resume shortly.`,
    maintenance_until: "",
    allow_self_registration: true,
    date_format: "DD/MM/YYYY",
    time_format: "12h",
    week_starts: "monday",
    copyright_text: `© ${new Date().getFullYear()} ${DEFAULT_BRAND_CONFIG.legal_name}. All rights reserved.`,
  },
  profile: {
    name: "",
    email: "",
    phone: "",
    designation: "",
    role: "",
  },
  languages: {
    default_language: "en",
    supported_languages: ["en"],
    enable_multilingual_storefront: true,
    auto_translate_catalog: true,
    currency: "INR",
    number_format: "en-IN",
  },
  pwa: {
    name: DEFAULT_BRAND_CONFIG.app_name,
    short_name: DEFAULT_BRAND_CONFIG.short_name,
    theme_color: "#0f172a",
    background_color: "#ffffff",
    display_mode: "standalone",
    start_url: "/",
    logo_url: DEFAULT_BRAND_CONFIG.favicon_url || "/favicon.png",
    offline_caching: true,
  },
  storage: {
    driver: "local",
    s3_bucket: "retail-media-production",
    s3_region: "ap-south-1",
    s3_key: "",
    s3_secret: "",
    spaces_endpoint: "blr1.digitaloceanspaces.com",
    spaces_bucket: "retail-cloud-assets",
    spaces_region: "blr1",
    spaces_key: "",
    spaces_secret: "",
    cleanup_unused_age_days: 7,
    cleanup_folders: ["AI generated", "Catalog items", "Categories", "Variants", "Modifier options", "Store logos & covers", "Organization logos", "POS media", "App downloads"],
  },
  security: {
    enforce_2fa: false,
    session_timeout_minutes: 120,
    max_login_attempts: 5,
    lockout_duration_minutes: 15,
    require_strong_password: true,
    force_single_session: false,
    driver_token_lifetime_minutes: null,
  },
  mail: {
    driver: "smtp",
    host: "",
    port: 587,
    username: "",
    password: "",
    encryption: "tls",
    from_address: "",
    from_name: DEFAULT_BRAND_CONFIG.app_name,
    reply_to: "",
  },
  sms: {
    provider: "",
    sender_id: "",
    api_key: "",
    dlt_entity_id: "",
    enabled: false,
    webhook_url: "",
  },
  sms_providers: {
    log: { enabled: false, active: false },
    twilio: { enabled: false, active: false, account_sid: "", auth_token: "", from: "" },
    msg91: { enabled: false, active: false, auth_key: "", sender_id: "", template_id: "", dlt_entity_id: "", route: "4" },
    fast2sms: { enabled: false, active: false, api_key: "", sender_id: "", template_id: "", dlt_entity_id: "", route: "q" },
    sns: { enabled: false, active: false, access_key: "", secret: "", region: "ap-south-1", sender_id: "", dlt_entity_id: "", template_id: "" },
  },
  auth: { firebase_phone_auth_enabled: false },
  auth_methods: { email_password: true, phone_otp: true },
  signup: {
    require_email_verification: false,
    require_admin_approval: false,
    email_admin_on_signup: false,
  },
  maps: { api_key: "", server_api_key: "" },
  whatsapp: {
    provider: "Meta Cloud API",
    phone_number_id: "",
    business_account_id: "",
    access_token: "",
    enabled: false,
    verify_token: "",
  },
  gateways: {
    stripe: { enabled: false, publishable_key: "", secret_key: "", webhook_secret: "", mode: "test", currency: "INR" },
    razorpay: { enabled: false, key_id: "", key_secret: "", webhook_secret: "", mode: "test", currency: "INR" },
    phonepe: { enabled: false, merchant_id: "", salt_key: "", salt_index: "1", mode: "test", currency: "INR" },
    paytm: { enabled: false, mid: "", merchant_key: "", website: "DEFAULT", mode: "test", currency: "INR" },
    payu: { enabled: false, merchant_key: "", merchant_salt: "", mode: "test", currency: "INR" },
    paypal: { enabled: false, client_id: "", client_secret: "", mode: "test", currency: "USD" },
    paystack: { enabled: false, public_key: "", secret_key: "", mode: "test", currency: "NGN" },
    flutterwave: { enabled: false, public_key: "", secret_key: "", encryption_key: "", mode: "test", currency: "USD" },
    mollie: { enabled: false, api_key: "", mode: "test", currency: "EUR" },
    dodopayments: { enabled: false, api_key: "", webhook_secret: "", mode: "test", currency: "USD" },
    bank_transfer: { enabled: false, bank_name: "", account_name: "", account_number: "", ifsc: "", mode: "test", currency: "INR", instructions: "" },
  },
  email_templates: [
    {
      key: "tenant_welcome",
      name: "Store Onboarding & Provisioned Credentials",
      trigger: "Event: tenant.created",
      subject: "Welcome to {{platform_name}} — Your store {{tenant_name}} is live",
      body: "Hello {{owner_name}},\n\nYour retail workspace ({{tenant_name}}) has been provisioned.\nLogin URL: {{console_url}}\nUsername: {{owner_email}}\n\nThank you,\n{{platform_name}} Team",
      active: true,
    },
    {
      key: "subscription_invoice",
      name: "GST Subscription Tax Invoice Issued",
      trigger: "Event: invoice.generated",
      subject: "Tax Invoice {{invoice_number}} for {{tenant_name}}",
      body: "Hello {{owner_name}},\n\nYour GST subscription invoice {{invoice_number}} for {{amount}} has been generated.\nDue Date: {{due_date}}\n\nThank you,\n{{platform_name}} Billing",
      active: true,
    },
    {
      key: "subscription_renewal_reminder",
      name: "Subscription Renewal Reminder (T-7 Days)",
      trigger: "Event: subscription.renewing",
      subject: "Action Required: {{tenant_name}} subscription renews on {{renewal_date}}",
      body: "Hello {{owner_name}},\n\nYour {{plan_name}} plan for {{tenant_name}} is scheduled for renewal on {{renewal_date}}.\n\nThank you,\n{{platform_name}} Billing",
      active: true,
    },
    {
      key: "payment_success",
      name: "Subscription Payment Confirmation",
      trigger: "Event: payment.received",
      subject: "Payment Confirmation for Invoice {{invoice_number}}",
      body: "Hello {{owner_name}},\n\nWe have successfully received payment of {{amount}} for invoice {{invoice_number}}.\n\nYour subscription is now active through {{renewal_date}}.\n\nThank you,\n{{platform_name}} Billing",
      active: true,
    },
    {
      key: "trial_expiring",
      name: "Trial Period Expiration Alert (T-3 Days)",
      trigger: "Event: trial.expiring",
      subject: "Your {{platform_name}} free trial ends soon for {{tenant_name}}",
      body: "Hello {{owner_name}},\n\nYour 14-day free trial for {{tenant_name}} will conclude on {{due_date}}.\n\nUpgrade to Pro or Enterprise at {{console_url}}/billing to ensure uninterrupted POS billing and cloud syncing.\n\nThank you,\n{{platform_name}} Team",
      active: true,
    },
    {
      key: "impersonation_notice",
      name: "Security Alert: Support Session Initiated",
      trigger: "Event: impersonation.started",
      subject: "Security Notice: Support session initiated on {{tenant_name}}",
      body: "Hello {{owner_name}},\n\nA platform support administrator ({{admin_email}}) started a time-boxed support session on {{tenant_name}} for reason: {{reason}}.\n\nThank you,\n{{platform_name}} Security Operations",
      active: true,
    },
  ],
  sms_templates: [
    {
      key: "otp_delivery",
      name: "Order Delivery Verification OTP",
      dlt_template_id: "1207168900011223344",
      content: "Your delivery verification code for order {{#var#}} at {{#var#}} is {{#var#}}. Do not share this code. - SELFXR",
      active: true,
    },
    {
      key: "pos_ebill",
      name: "POS Digital Receipt Link",
      dlt_template_id: "1207168900055667788",
      content: "Thank you for shopping at {{#var#}}! Your bill {{#var#}} for Rs. {{#var#}} is ready: {{#var#}} - SELFXR",
      active: true,
    },
  ],
};

function normalizePlatformSettings(raw?: Partial<PlatformSettingsData> | null): PlatformSettingsData {
  return {
    branding: { ...DEFAULT_PLATFORM_SETTINGS.branding, ...(raw?.branding ?? {}) },
    user_app_appearance: sanitizeUserAppAppearance(raw?.user_app_appearance),
    general: { ...DEFAULT_PLATFORM_SETTINGS.general, ...(raw?.general ?? {}) },
    profile: { ...DEFAULT_PLATFORM_SETTINGS.profile, ...(raw?.profile ?? {}) },
    languages: {
      ...DEFAULT_PLATFORM_SETTINGS.languages,
      ...(raw?.languages ?? {}),
      supported_languages: Array.isArray(raw?.languages?.supported_languages)
        ? raw.languages.supported_languages
        : DEFAULT_PLATFORM_SETTINGS.languages.supported_languages,
    },
    pwa: { ...DEFAULT_PLATFORM_SETTINGS.pwa, ...(raw?.pwa ?? {}) },
    storage: {
      ...DEFAULT_PLATFORM_SETTINGS.storage,
      ...(raw?.storage ?? {}),
      cleanup_folders: Array.isArray(raw?.storage?.cleanup_folders)
        ? raw.storage.cleanup_folders
        : DEFAULT_PLATFORM_SETTINGS.storage.cleanup_folders,
    },
    security: { ...DEFAULT_PLATFORM_SETTINGS.security, ...(raw?.security ?? {}) },
    mail: { ...DEFAULT_PLATFORM_SETTINGS.mail, ...(raw?.mail ?? {}) },
    sms: { ...DEFAULT_PLATFORM_SETTINGS.sms, ...(raw?.sms ?? {}) },
    sms_providers: { ...DEFAULT_PLATFORM_SETTINGS.sms_providers, ...(raw?.sms_providers ?? {}) },
    auth: { ...DEFAULT_PLATFORM_SETTINGS.auth, ...(raw?.auth ?? {}) },
    auth_methods: { ...DEFAULT_PLATFORM_SETTINGS.auth_methods, ...(raw?.auth_methods ?? {}) },
    signup: { ...DEFAULT_PLATFORM_SETTINGS.signup, ...(raw?.signup ?? {}) },
    maps: { ...DEFAULT_PLATFORM_SETTINGS.maps, ...(raw?.maps ?? {}) },
    whatsapp: { ...DEFAULT_PLATFORM_SETTINGS.whatsapp, ...(raw?.whatsapp ?? {}) },
    gateways: {
      ...DEFAULT_PLATFORM_SETTINGS.gateways,
      ...(raw?.gateways ?? {}),
    },
    email_templates:
      Array.isArray(raw?.email_templates) && raw.email_templates.length > 0
        ? raw.email_templates
        : DEFAULT_PLATFORM_SETTINGS.email_templates,
    sms_templates:
      Array.isArray(raw?.sms_templates) && raw.sms_templates.length > 0
        ? raw.sms_templates
        : DEFAULT_PLATFORM_SETTINGS.sms_templates,
  };
}

function SettingsAndTemplatesSection({ mode }: { mode: string }) {
  const { currencies: platformCurrencies, languages: platformLanguages } = usePlatformLocalization();
  const [settings, setSettings] = useState<PlatformSettingsData>(DEFAULT_PLATFORM_SETTINGS);
  const [saving, setSaving] = useState(false);

  // Gateway state
  const [activeGateway, setActiveGateway] = useState<string>("stripe");
  const [showSecret, setShowSecret] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Email Templates state
  const [editingTemplate, setEditingTemplate] = useState<{
    key: string;
    name: string;
    trigger?: string;
    subject: string;
    body: string;
    active: boolean;
  } | null>(null);
  const [previewTemplate, setPreviewTemplate] = useState<{
    key: string;
    name: string;
    trigger?: string;
    subject: string;
    body: string;
    active: boolean;
  } | null>(null);
  const [testSendingKey, setTestSendingKey] = useState<string | null>(null);
  const [emailCategoryTab, setEmailCategoryTab] = useState<"all" | "customer" | "company" | "tenant">("all");
  const [emailTestModal, setEmailTestModal] = useState<{
    template: { key: string; name: string };
    to: string;
    loading: boolean;
  } | null>(null);

  async function handleSendTestEmailTemplate() {
    if (!emailTestModal || !emailTestModal.to) return;
    const recipient = emailTestModal.to;
    setEmailTestModal((prev) => prev ? { ...prev, loading: true } : null);
    try {
      const res = await fetch("/api/v1/platform/email-templates/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          template_key: emailTestModal.template.key,
          to: recipient,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error(data?.message || data?.error?.message || "Failed to dispatch test email.");
      } else {
        notify.success(`Live test email dispatched successfully to ${recipient}!`);
      }
      setEmailTestModal((prev) => prev ? { ...prev, loading: false } : null);
    } catch (e: any) {
      notify.error(e?.message || "Network error while sending test email.");
      setEmailTestModal((prev) => prev ? { ...prev, loading: false } : null);
    }
  }

  // Mail settings state
  const [testMailRecipient, setTestMailRecipient] = useState<string>("");
  const [testingMail, setTestingMail] = useState(false);
  const [showMailPass, setShowMailPass] = useState(false);

  // SMS & WhatsApp state
  const [activeSmsProvider, setActiveSmsProvider] = useState<string>("msg91");
  const [testSmsPhone, setTestSmsPhone] = useState<string>("+919876543210");
  const [testingSms, setTestingSms] = useState(false);

  // Unified Mail + Email Templates and SMS + DLT Templates sub-views
  const [mailSectionView, setMailSectionView] = useState<"combined" | "settings" | "templates">("combined");
  const [smsSectionView, setSmsSectionView] = useState<"combined" | "settings" | "templates">("combined");
  const [smsTemplateSearch, setSmsTemplateSearch] = useState("");

  const [activeWaProvider, setActiveWaProvider] = useState<string>("meta");
  const [testWaPhone, setTestWaPhone] = useState<string>("+919876543210");
  const [testingWa, setTestingWa] = useState(false);

  // General Settings Categorized Navigation & Tab state
  const [generalTab, setGeneralTab] = useState<
    "general" | "date_time" | "languages" | "maintenance" | "theme" | "security" | "storage"
  >("general");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tabParam = new URLSearchParams(window.location.search).get("tab");
    if (
      tabParam === "general" ||
      tabParam === "date_time" ||
      tabParam === "languages" ||
      tabParam === "maintenance" ||
      tabParam === "theme" ||
      tabParam === "security" ||
      tabParam === "storage"
    ) {
      setGeneralTab(tabParam);
    }
  }, []);

  // Profile Password Reset state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPass, setShowCurrentPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  // Storage Cleanup state (Image 1 features)
  const [scanningStorage, setScanningStorage] = useState(false);
  const [scanResult, setScanResult] = useState<{
    scannedFiles: number;
    unusedFiles: number;
    reclaimableBytes: string;
    completedAt: string;
  } | null>(null);
  const [deletingStorage, setDeletingStorage] = useState(false);

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!currentPassword) {
      notify.error("Please enter your current Super Admin password.");
      return;
    }
    if (newPassword.length < 8) {
      notify.error("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      notify.error("New password and confirmation password do not match.");
      return;
    }
    setChangingPassword(true);
    try {
      await warmCsrf();
      await api("/api/v1/auth/password", {
        method: "POST",
        body: JSON.stringify({
          current_password: currentPassword,
          password: newPassword,
        }),
      });
      notify.success("Super Admin password updated successfully.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: any) {
      notify.error(
        err?.data?.message || err?.message || "Failed to update password. Please check your current password.",
      );
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleScanUnusedFiles() {
    setScanningStorage(true);
    setScanResult(null);
    try {
      const res = await api<{
        data: {
          scannedFiles: number;
          unusedFiles: number;
          reclaimableBytes: string;
          reclaimableBytesRaw: number;
          completedAt: string;
        };
      }>("/api/v1/platform/storage/scan", {
        method: "POST",
      });
      setScanResult(res.data);
    } catch (err: any) {
      notify.error(err?.message || "Storage scan failed.");
    } finally {
      setScanningStorage(false);
    }
  }

  async function handleDeleteUnusedFiles() {
    if (!scanResult || scanResult.unusedFiles === 0) {
      notify.warning("Run a scan first to identify unused files eligible for deletion.");
      return;
    }
    setDeletingStorage(true);
    try {
      const res = await api<{
        data: {
          purgedCount: number;
          reclaimedBytes: string;
          message: string;
        };
      }>("/api/v1/platform/storage/purge", {
        method: "POST",
      });
      setScanResult(null);
      notify.success(res.data.message || `Storage cleanup complete: ${res.data.reclaimedBytes} reclaimed.`);
    } catch (err: any) {
      notify.error(err?.message || "Storage cleanup failed.");
    } finally {
      setDeletingStorage(false);
    }
  }

  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [firebaseAuthStatus, setFirebaseAuthStatus] = useState<FirebasePhoneAuthStatus | null>(null);

  const loadPlatformSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsLoadError(null);
    try {
      const res = await api<{
        data: Partial<PlatformSettingsData> & {
          config?: Partial<PlatformSettingsData>;
          firebase_phone_auth_status?: FirebasePhoneAuthStatus;
        };
      }>("/api/v1/platform/settings");
      const payload = res.data?.general ? res.data : (res.data?.config ?? res.data);
      setSettings(normalizePlatformSettings(payload));
      setFirebaseAuthStatus(res.data?.firebase_phone_auth_status ?? null);
    } catch (err: unknown) {
      const msg = extractApiError(
        err,
        "Unable to load live platform settings from the server.",
      ).message;
      setSettingsLoadError(msg);
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlatformSettings();
  }, [loadPlatformSettings]);

  const [logoUploading, setLogoUploading] = useState(false);
  const [faviconUploading, setFaviconUploading] = useState(false);

  async function handleUploadAsset(file: File, type: "logo" | "favicon") {
    const isLogo = type === "logo";
    if (isLogo) setLogoUploading(true);
    else setFaviconUploading(true);

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("type", type);

      const csrfToken = decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith("XSRF-TOKEN="))
          ?.slice("XSRF-TOKEN=".length) ?? "",
      );

      const res = await fetch("/api/v1/platform/branding/upload", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": csrfToken,
        },
        body: formData,
      });

      const body = (await res.json().catch(() => ({}))) as {
        data?: { url?: string };
        error?: { message?: string };
        message?: string;
      };

      if (!res.ok) {
        const errMsg =
          body?.error?.message ||
          body?.message ||
          `Failed to upload ${isLogo ? "logo" : "favicon"} (HTTP ${res.status}).`;
        notify.error(errMsg);
        return;
      }

      const uploadedUrl = body.data?.url;
      if (!uploadedUrl) {
        notify.error(`Server did not return a valid ${isLogo ? "logo" : "favicon"} URL.`);
        return;
      }

      updateAssetUrl(type, uploadedUrl);
      notify.success(`${isLogo ? "Logo" : "Favicon"} uploaded and applied successfully!`);
    } catch (err: unknown) {
      notify.error(
        extractApiError(err, `Failed to upload ${isLogo ? "logo" : "favicon"}. Please try again.`).message,
      );
    } finally {
      if (isLogo) setLogoUploading(false);
      else setFaviconUploading(false);
    }
  }

  function updateAssetUrl(type: "logo" | "favicon", url: string) {
    if (type === "logo") {
      setSettings((prev) => ({
        ...prev,
        branding: { ...prev.branding, logo_url: url },
        general: { ...prev.general, logo_url: url },
      }));
      window.localStorage.setItem("selfx.logo", url);
      window.dispatchEvent(new CustomEvent("selfx-logo-changed", { detail: url }));
    } else {
      setSettings((prev) => ({
        ...prev,
        branding: { ...prev.branding, favicon_url: url },
        general: { ...prev.general, favicon_url: url },
      }));
      window.localStorage.setItem("selfx.favicon", url);
      const existingFavicon = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
      if (existingFavicon) {
        existingFavicon.href = url;
      }
    }
  }

  function resetAsset(type: "logo" | "favicon") {
    const defaultUrl = type === "logo" ? "/logo.png" : "/favicon.png";
    updateAssetUrl(type, defaultUrl);
    notify.success(`Reset ${type} to system default asset.`);
  }

  async function saveSettings(updated: PlatformSettingsData, label: string) {
    if (settingsLoadError) {
      notify.error("Cannot save until live platform settings have loaded. Click Retry first.");
      return;
    }
    setSaving(true);
    try {
      await warmCsrf();
      const res = await api<{
        data: Partial<PlatformSettingsData> & {
          config?: Partial<PlatformSettingsData>;
          firebase_phone_auth_status?: FirebasePhoneAuthStatus;
        };
      }>("/api/v1/platform/settings", {
        method: "PUT",
        body: JSON.stringify({ settings: updated, config: updated }),
      });
      const payload = res.data?.general ? res.data : (res.data?.config ?? updated);
      const normalized = normalizePlatformSettings(payload);
      setSettings(normalized);
      if (res.data?.firebase_phone_auth_status) {
        setFirebaseAuthStatus(res.data.firebase_phone_auth_status);
      }

      if (normalized.branding?.logo_url) {
        window.localStorage.setItem("selfx.logo", normalized.branding.logo_url);
        window.dispatchEvent(new CustomEvent("selfx-logo-changed", { detail: normalized.branding.logo_url }));
      }
      if (normalized.branding?.favicon_url) {
        window.localStorage.setItem("selfx.favicon", normalized.branding.favicon_url);
        const link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
        if (link) link.href = normalized.branding.favicon_url;
      }

      notify.success(`${label} saved successfully.`);
    } catch (err: unknown) {
      notify.error(extractApiError(err, `Failed to save ${label}.`).message);
    } finally {
      setSaving(false);
    }
  }

  const saveDisabled = saving || Boolean(settingsLoadError) || settingsLoading;

  return (
    <div className="space-y-5">
      {settingsLoadError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div>
              <p className="font-semibold">Failed to load live platform settings</p>
              <p className="mt-0.5 text-xs text-rose-700">
                {settingsLoadError} Saving is disabled so default values cannot overwrite live configuration.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={settingsLoading}
            onClick={() => void loadPlatformSettings()}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${settingsLoading ? "animate-spin" : ""}`} />
            <span>{settingsLoading ? "Retrying..." : "Retry"}</span>
          </button>
        </div>
      ) : null}
      {mode === "general-settings" ? (
        <div className="space-y-6 pb-8">
          <AdminPageHeader
            icon={Settings}
            iconClass="bg-indigo-600 text-white"
            title="General platform settings"
            subtitle="Configure global SaaS identity, dates, localization, maintenance mode, theme accents, and login security."
          />

          <div className="flex flex-col items-start gap-6 lg:flex-row">
            <div className="w-full shrink-0 lg:w-60">
              <div className="sticky top-16 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs">
                <p className="px-2.5 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Sections</p>
                <nav className="space-y-1">
                  {[
                    { id: "general", label: "General", icon: Sliders, tone: "bg-orange-50 text-accent" },
                    { id: "date_time", label: "Date & time", icon: Clock, tone: "bg-sky-50 text-sky-600" },
                    { id: "languages", label: "Language & region", icon: Globe, tone: "bg-violet-50 text-violet-600" },
                    { id: "maintenance", label: "Maintenance", icon: AlertTriangle, tone: "bg-amber-50 text-amber-600" },
                    { id: "theme", label: "Theme & branding", icon: Palette, tone: "bg-rose-50 text-rose-500" },
                    { id: "security", label: "Login security", icon: ShieldCheck, tone: "bg-indigo-50 text-indigo-600" },
                    { id: "storage", label: "Storage cleanup", icon: HardDrive, tone: "bg-teal-50 text-teal-600" },
                  ].map((tab) => {
                    const Icon = tab.icon;
                    const active = generalTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setGeneralTab(tab.id as typeof generalTab)}
                        className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13.5px] transition ${
                          active ? "bg-accent-soft font-semibold text-accent" : "font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                        }`}
                      >
                        <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${active ? "bg-accent text-accent-ink" : tab.tone}`}>
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="truncate">{tab.label}</span>
                      </button>
                    );
                  })}
                  <Link
                    href="/landing-cms"
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13.5px] font-medium text-slate-600 transition hover:bg-accent-soft hover:text-accent"
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                      <Globe className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate">Landing page CMS</span>
                  </Link>
                </nav>
              </div>
            </div>

            {/* Right Column: Active Tab Content */}
            <div className="min-w-0 flex-1 w-full space-y-6">
              {/* Top Card Container */}
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-6 py-4">
                  <div className="flex items-center gap-3.5">
                    <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                      {generalTab === "general" && <Sliders className="h-5 w-5" />}
                      {generalTab === "date_time" && <Clock className="h-5 w-5" />}
                      {generalTab === "languages" && <Globe className="h-5 w-5" />}
                      {generalTab === "maintenance" && <AlertTriangle className="h-5 w-5" />}
                      {generalTab === "theme" && <Palette className="h-5 w-5" />}
                      {generalTab === "security" && <ShieldCheck className="h-5 w-5" />}
                      {generalTab === "storage" && <HardDrive className="h-5 w-5" />}
                    </div>
                    <div>
                      <h2 className="text-[16px] font-semibold text-slate-900">
                        {generalTab === "general" && "General Settings"}
                        {generalTab === "date_time" && "Timezone Configuration"}
                        {generalTab === "languages" && "Language & Regional Localization"}
                        {generalTab === "maintenance" && "Platform Maintenance Mode"}
                        {generalTab === "theme" && "Theme & Visual Customizer"}
                        {generalTab === "security" && "Platform Login Security"}
                        {generalTab === "storage" && "Storage Cleanup"}
                      </h2>
                      <p className="text-[13px] text-slate-500">
                        {generalTab === "general" && "Configure global SaaS identity, support contact details, and trial lifecycle."}
                        {generalTab === "date_time" && "Manage the platform default IANA timezone used across logs and scheduling."}
                        {generalTab === "languages" && "Configure platform language defaults, localization, and currency formatting."}
                        {generalTab === "maintenance" && "Control platform availability, 503 maintenance screens, and scheduled downtime."}
                        {generalTab === "theme" && "Choose platform color accents, dark mode settings, and system branding."}
                        {generalTab === "security" && "Enforce 2FA, session timeout limits, merchant registration policies, and password strength."}
                        {generalTab === "storage" && "Scan and reclaim orphaned media uploads on the configured storage disk."}
                      </p>
                    </div>
                  </div>
                </div>

              {/* TAB 1: GENERAL */}
              {generalTab === "general" ? (
                <div className="space-y-4 bg-bg/50 p-5">
                  <div className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Platform Name
                      <input
                        value={settings.general.platform_name}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, platform_name: e.target.value },
                          })
                        }
                        className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      Support Email
                      <input
                        value={settings.general.support_email}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, support_email: e.target.value },
                          })
                        }
                        className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      Support Phone Number
                      <input
                        value={settings.general.support_phone}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, support_phone: e.target.value },
                          })
                        }
                        className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      />
                    </label>
                    <div className="block text-xs font-semibold text-ink">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="general-default-currency">Default Currency</label>
                        <Link
                          href="/currencies"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent-strong hover:underline"
                        >
                          Manage currencies →
                        </Link>
                      </div>
                      <select
                        id="general-default-currency"
                        value={settings.general.default_currency}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, default_currency: e.target.value },
                          })
                        }
                        className="mt-1.5 h-9 w-full cursor-pointer rounded-lg border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        {!platformCurrencies.some(
                          (c) => c.code.toUpperCase() === (settings.general.default_currency || "").toUpperCase(),
                        ) && settings.general.default_currency ? (
                          <option value={settings.general.default_currency}>
                            {settings.general.default_currency}
                          </option>
                        ) : null}
                        {platformCurrencies.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.code} — {c.name} ({c.symbol})
                            {c.is_default ? " · Platform default" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Default Trial Duration (Days)
                      <input
                        type="number"
                        value={settings.general.trial_days}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, trial_days: Number(e.target.value) },
                          })
                        }
                        className="num mt-1.5 h-9 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      Billing Grace Period (Days)
                      <input
                        type="number"
                        value={settings.general.grace_period_days}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, grace_period_days: Number(e.target.value) },
                          })
                        }
                        className="num mt-1.5 h-9 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      />
                    </label>
                  </div>

                  <div className="pt-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Platform Copyright Footer
                      <input
                        value={settings.general.copyright_text ?? ""}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, copyright_text: e.target.value },
                          })
                        }
                        placeholder={`© ${new Date().getFullYear()} ${DEFAULT_BRAND_CONFIG.legal_name}. All rights reserved.`}
                        className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      />
                    </label>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900">Google Maps</h4>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        One key for every store. Stores cannot set their own key. Restrict the browser key by HTTP referrer in Google Cloud.
                      </p>
                    </div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Maps JavaScript API key
                      <input
                        value={settings.maps?.api_key ?? ""}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            maps: { ...settings.maps, api_key: e.target.value.trim() },
                          })
                        }
                        placeholder="AIza..."
                        className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:outline-none focus:border-accent"
                      />
                    </label>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Server / Places API Key (optional)
                        <input
                          value={settings.maps?.server_api_key ?? ""}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              maps: { ...settings.maps, server_api_key: e.target.value.trim() },
                            })
                          }
                          placeholder="AIza... (optional)"
                          className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-slate-900 focus:outline-none focus:border-accent"
                        />
                      </label>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                        If the primary browser key above is HTTP-referrer restricted, place a server-side key here (with Places, Geocoding &amp; Directions APIs enabled) to power mobile and backend Places search &amp; Directions. Leave blank to reuse the primary key.
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* TAB 3: DATE & TIME */}
              {generalTab === "date_time" ? (
                <div className="px-5 pt-5 pb-5 space-y-5">
                  <div className="max-w-md">
                    <label className="block text-xs font-semibold text-slate-700">
                      Default Platform Timezone (IANA)
                      <select
                        value={settings.general.default_timezone}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, default_timezone: e.target.value },
                          })
                        }
                        className="mt-1.5 h-9 w-full rounded-lg border border-line bg-surface px-3 text-xs text-ink focus:outline-none focus:border-accent"
                      >
                        <option value="Asia/Kolkata">Asia/Kolkata (IST — UTC+05:30)</option>
                        <option value="UTC">UTC (Coordinated Universal Time)</option>
                        <option value="Asia/Dubai">Asia/Dubai (GST — UTC+04:00)</option>
                        <option value="Asia/Singapore">Asia/Singapore (SGT — UTC+08:00)</option>
                        <option value="Europe/London">Europe/London (GMT/BST — UTC+00:00)</option>
                        <option value="America/New_York">America/New_York (EST/EDT — UTC-05:00)</option>
                        <option value="Australia/Sydney">Australia/Sydney (AEST — UTC+10:00)</option>
                      </select>
                    </label>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-slate-500" />
                      <span className="text-xs font-semibold text-slate-900">Current Server Sample</span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-slate-600">
                      {formatDateTimeIST(new Date(), { timeZone: settings.general.default_timezone || "Asia/Kolkata" })} ({settings.general.default_timezone})
                    </p>
                  </div>
                </div>
              ) : null}

              {/* TAB 4: LANGUAGE & REGION */}
              {generalTab === "languages" ? (
                <div className="px-5 pt-5 pb-5 space-y-5">
                  {/* Centralized Localization Management Banner */}
                  <div className="rounded-2xl border border-sky-200/80 bg-sky-50/70 p-4 dark:border-sky-800/60 dark:bg-sky-950/35">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-600 text-white shadow-2xs">
                          <Languages className="size-4" />
                        </div>
                        <div>
                          <h4 className="text-[13px] font-semibold text-ink">
                            Centralized Platform Localization
                          </h4>
                          <p className="mt-0.5 text-[12px] text-muted">
                            Install languages from the catalog, configure RTL direction, edit custom translations, and format platform currencies from one place.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href="/languages"
                          className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-3.5 text-[12px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover"
                        >
                          <Languages className="size-3.5" />
                          <span>Manage installed languages, RTL, and custom translations →</span>
                        </Link>
                        <Link
                          href="/currencies"
                          className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-ink transition hover:bg-surface-muted"
                        >
                          <Coins className="size-3.5 text-emerald-600" />
                          <span>Currencies →</span>
                        </Link>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-ink">
                      Primary Platform Language
                      <select
                        value={settings.languages.default_language}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            languages: { ...settings.languages, default_language: e.target.value },
                          })
                        }
                        className="mt-1.5 h-9 w-full cursor-pointer rounded-lg border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        {!platformLanguages.some(
                          (l) => l.code.toLowerCase() === (settings.languages.default_language || "").toLowerCase(),
                        ) && settings.languages.default_language ? (
                          <option value={settings.languages.default_language}>
                            {settings.languages.default_language.toUpperCase()}
                          </option>
                        ) : null}
                        {platformLanguages.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {countryCodeToFlagEmoji(lang.flag)} {lang.name}
                            {lang.native_name && lang.native_name !== lang.name ? ` (${lang.native_name})` : ""}
                            {lang.is_default ? " — Platform Default" : ""}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block text-xs font-semibold text-ink">
                      Number &amp; Price Formatting Standard
                      <select
                        value={settings.languages.number_format}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            languages: { ...settings.languages, number_format: e.target.value },
                          })
                        }
                        className="mt-1.5 h-9 w-full cursor-pointer rounded-lg border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="en-IN">Indian Standard (Lakhs &amp; Crores — ₹ 1,50,000.00)</option>
                        <option value="en-US">International Standard (Millions &amp; Billions — $ 150,000.00)</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 pt-2">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">Multilingual Storefronts</h4>
                          <p className="mt-0.5 text-[11px] text-slate-500">Allow shoppers to toggle between supported regional languages.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              languages: { ...settings.languages, enable_multilingual_storefront: !settings.languages.enable_multilingual_storefront },
                            })
                          }
                          className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            settings.languages.enable_multilingual_storefront ? "bg-accent" : "bg-slate-200"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              settings.languages.enable_multilingual_storefront ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">Auto AI Catalog Translation</h4>
                          <p className="mt-0.5 text-[11px] text-slate-500">Automatically translate item titles and descriptions on catalog import.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              languages: { ...settings.languages, auto_translate_catalog: !settings.languages.auto_translate_catalog },
                            })
                          }
                          className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            settings.languages.auto_translate_catalog ? "bg-accent" : "bg-slate-200"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              settings.languages.auto_translate_catalog ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* TAB 5: MAINTENANCE MODE */}
              {generalTab === "maintenance" ? (
                <div className="px-5 pt-5 pb-5 space-y-5">
                  <div
                    className={`rounded-xl border p-5 transition ${
                      settings.general.maintenance_mode
                        ? "border-amber-300 bg-amber-50/60 shadow-sm"
                        : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Maintenance Mode Switch
                          </h3>
                          {settings.general.maintenance_mode ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-600 animate-pulse" />
                              MAINTENANCE ACTIVE (503)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                              PLATFORM OPERATIONAL
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-500 max-w-2xl">
                          When enabled, all tenant consoles, customer storefronts, and POS sync endpoints return a 503 Maintenance screen.
                          <strong className="text-slate-800"> The Super Admin platform remains 100% active</strong> so you can conduct updates, backups, and database migrations.
                        </p>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-xs font-semibold text-slate-700">
                          {settings.general.maintenance_mode ? "Maintenance Enabled" : "Maintenance Disabled"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              general: { ...settings.general, maintenance_mode: !settings.general.maintenance_mode },
                            })
                          }
                          className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            settings.general.maintenance_mode ? "bg-amber-600" : "bg-slate-200"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              settings.general.maintenance_mode ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {settings.general.maintenance_mode ? (
                      <div className="mt-4 grid gap-3 sm:grid-cols-2 border-t border-amber-200/70 pt-4">
                        <div>
                          <label className="block text-xs font-semibold text-amber-900">
                            Maintenance Notice (Displayed to Stores &amp; Shoppers)
                          </label>
                          <input
                            value={settings.general.maintenance_message ?? ""}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                general: { ...settings.general, maintenance_message: e.target.value },
                              })
                            }
                            placeholder={`${DEFAULT_BRAND_CONFIG.app_name} is undergoing scheduled infrastructure upgrades. Services will resume shortly.`}
                            className="mt-1 h-9 w-full rounded-lg border border-amber-300 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:border-amber-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-amber-900">
                            Expected Completion (ISO or datetime string)
                          </label>
                          <input
                            value={settings.general.maintenance_until ?? ""}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                general: { ...settings.general, maintenance_until: e.target.value },
                              })
                            }
                            placeholder="e.g. 2026-10-21 02:00:00 UTC"
                            className="mt-1 h-9 w-full rounded-lg border border-amber-300 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:border-amber-500"
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* TAB 6: THEME & BRANDING */}
              {generalTab === "theme" ? (
                <div className="px-5 pt-5 pb-5 space-y-8">
                  {/* SECTION 1: PLATFORM BRAND ASSETS (LOGO & FAVICON) */}
                  <div className="space-y-5">
                    <div className="border-b border-slate-200/80 pb-3">
                      <div className="flex items-center gap-2">
                        <ImageIcon className="h-4 w-4 text-accent" />
                        <h3 className="text-sm font-semibold text-slate-900">
                          Platform Brand Assets (Logo &amp; Favicon)
                        </h3>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Configure the primary corporate logo and browser tab favicon for the platform. Changes are applied platform-wide across Super Admin, Store Console, and Storefronts.
                      </p>
                    </div>

                    {/* CARD 1: MAIN PLATFORM BRAND LOGO */}
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">Main Platform Brand Logo</h4>
                          <p className="text-[11px] text-slate-500">
                            Primary horizontal brand identity displayed in navigation sidebars, login headers, and invoices.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => resetAsset("logo")}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset to Default Logo
                        </button>
                      </div>

                      {/* Dual Surface Previews */}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                            Preview on Light Surface
                          </span>
                          <div className="flex h-24 items-center justify-center rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
                            <img
                              src={settings.branding?.logo_url || "/logo.png"}
                              alt="Logo Preview Light"
                              className="max-h-16 w-auto max-w-full object-contain"
                            />
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                            Preview on Dark Surface
                          </span>
                          <div className="flex h-24 items-center justify-center rounded-xl border border-slate-800 bg-[#0f172a] p-3 shadow-xs">
                            <img
                              src={settings.branding?.logo_url || "/logo.png"}
                              alt="Logo Preview Dark"
                              className="max-h-16 w-auto max-w-full object-contain"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Controls: Upload & URL */}
                      <div className="grid gap-4 sm:grid-cols-2 pt-1 border-t border-slate-100">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Upload New Logo File
                          </label>
                          <div className="mt-1.5">
                            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 h-9 px-3 text-xs font-semibold text-slate-700 transition hover:border-[#f95721] hover:bg-orange-50/30 hover:text-accent">
                              <Upload className="h-3.5 w-3.5" />
                              <span>{logoUploading ? "Uploading Logo..." : "Choose Logo File (.png, .jpg, .svg, .webp)"}</span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/svg+xml,image/webp"
                                disabled={logoUploading}
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) void handleUploadAsset(file, "logo");
                                }}
                                className="hidden"
                              />
                            </label>
                          </div>
                          <p className="mt-1 text-[10.5px] text-slate-400">
                            Recommended: High-resolution transparent PNG or SVG, min width 400px.
                          </p>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Or Specify Logo URL
                          </label>
                          <input
                            value={settings.branding?.logo_url || ""}
                            onChange={(e) => updateAssetUrl("logo", e.target.value)}
                            placeholder="/logo.png or https://cdn..."
                            className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:border-accent font-mono"
                          />
                          <p className="mt-1 text-[10.5px] text-slate-400">
                            Local path (/logo.png) or HTTPS CDN address.
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* CARD 2: PLATFORM FAVICON & BROWSER TAB ICON */}
                    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">Platform Favicon &amp; Tab Icon</h4>
                          <p className="text-[11px] text-slate-500">
                            Square icon displayed on browser tabs, bookmarks bar, and PWA shortcuts.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => resetAsset("favicon")}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset to Default Favicon
                        </button>
                      </div>

                      {/* Live Browser Tab Simulation + Multi-Resolution Preview */}
                      <div className="grid gap-3 sm:grid-cols-2">
                        {/* Browser Tab Mockup */}
                        <div className="space-y-1.5">
                          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                            Live Browser Tab Simulation
                          </span>
                          <div className="rounded-xl border border-slate-200 bg-slate-100 p-2.5 shadow-2xs h-24 flex flex-col justify-between">
                            <div className="flex items-center gap-1.5 px-1">
                              <div className="size-2 rounded-full bg-rose-400" />
                              <div className="size-2 rounded-full bg-amber-400" />
                              <div className="size-2 rounded-full bg-emerald-400" />
                            </div>
                            <div className="inline-flex items-center gap-2 rounded-t-lg bg-white px-3 py-1.5 border-t border-x border-slate-200 text-xs font-semibold text-slate-800 shadow-2xs max-w-[230px]">
                              <img
                                src={settings.branding?.favicon_url || "/favicon.png"}
                                alt="Tab Favicon"
                                className="size-4 shrink-0 object-contain"
                              />
                              <span className="truncate text-[11.5px] font-semibold text-slate-700">{settings.general.platform_name || DEFAULT_BRAND_CONFIG.short_name} Admin • Platform</span>
                              <span className="text-[10px] text-slate-400 hover:text-slate-600 ml-auto">✕</span>
                            </div>
                          </div>
                        </div>

                        {/* Resolution Display Boxes */}
                        <div className="space-y-1.5">
                          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                            Multi-Resolution Previews
                          </span>
                          <div className="flex items-center justify-around rounded-xl border border-slate-200 bg-slate-50/70 p-3 h-24">
                            <div className="flex flex-col items-center gap-1">
                              <div className="flex size-11 items-center justify-center rounded-lg border border-slate-200 bg-white p-1 shadow-2xs">
                                <img
                                  src={settings.branding?.favicon_url || "/favicon.png"}
                                  alt="64px Favicon"
                                  className="size-8 object-contain"
                                />
                              </div>
                              <span className="text-[10px] font-semibold text-slate-500">64px Retina</span>
                            </div>
                            <div className="flex flex-col items-center gap-1">
                              <div className="flex size-9 items-center justify-center rounded-lg border border-slate-200 bg-white p-1 shadow-2xs">
                                <img
                                  src={settings.branding?.favicon_url || "/favicon.png"}
                                  alt="32px Favicon"
                                  className="size-5 object-contain"
                                />
                              </div>
                              <span className="text-[10px] font-semibold text-slate-500">32px Tab</span>
                            </div>
                            <div className="flex flex-col items-center gap-1">
                              <div className="flex size-7 items-center justify-center rounded-lg border border-slate-200 bg-white p-0.5 shadow-2xs">
                                <img
                                  src={settings.branding?.favicon_url || "/favicon.png"}
                                  alt="16px Favicon"
                                  className="size-3.5 object-contain"
                                />
                              </div>
                              <span className="text-[10px] font-semibold text-slate-500">16px Icon</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Controls: Upload & URL */}
                      <div className="grid gap-4 sm:grid-cols-2 pt-1 border-t border-slate-100">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Upload New Favicon File
                          </label>
                          <div className="mt-1.5">
                            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 h-9 px-3 text-xs font-semibold text-slate-700 transition hover:border-[#f95721] hover:bg-orange-50/30 hover:text-accent">
                              <Upload className="h-3.5 w-3.5" />
                              <span>{faviconUploading ? "Uploading Favicon..." : "Choose Favicon File (.ico, .png, .svg)"}</span>
                              <input
                                type="file"
                                accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/svg+xml,image/jpeg"
                                disabled={faviconUploading}
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) void handleUploadAsset(file, "favicon");
                                }}
                                className="hidden"
                              />
                            </label>
                          </div>
                          <p className="mt-1 text-[10.5px] text-slate-400">
                            Square 1:1 format recommended (32×32 or 64×64 PNG/ICO).
                          </p>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700">
                            Or Specify Favicon URL
                          </label>
                          <input
                            value={settings.branding?.favicon_url || ""}
                            onChange={(e) => updateAssetUrl("favicon", e.target.value)}
                            placeholder="/favicon.png or https://cdn..."
                            className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:border-accent font-mono"
                          />
                          <p className="mt-1 text-[10.5px] text-slate-400">
                            Local path (/favicon.png) or HTTPS CDN address.
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Save Branding Button */}
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={saveDisabled}
                        onClick={() => void saveSettings(settings, "Branding settings")}
                        className="inline-flex h-9.5 items-center gap-2 rounded-xl bg-slate-900 px-5 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{saving ? "Saving Changes..." : "Save Branding Settings"}</span>
                      </button>
                    </div>
                  </div>

                  {/* SECTION 1B: CUSTOMER APP (user_app) UI STYLE & TYPOGRAPHY */}
                  <div className="border-t border-slate-200/80 pt-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <Smartphone className="h-4 w-4 text-accent" />
                          <h3 className="text-sm font-semibold text-slate-900">
                            Customer App (user_app) UI Style &amp; Typography
                          </h3>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          Control the default surface language, glassmorphism chrome, and font preset delivered to the Flutter Customer Shopping App.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                          Style:{" "}
                          <span className="text-accent">
                            {settings.user_app_appearance.ui_style === "liquid_glass"
                              ? "iOS Liquid Glass"
                              : "Classic Crisp White"}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                          Font:{" "}
                          <span className="text-slate-900">
                            {settings.user_app_appearance.font_preset === "plus_jakarta"
                              ? "Plus Jakarta Sans"
                              : settings.user_app_appearance.font_preset === "dm_sans"
                                ? "DM Sans"
                                : settings.user_app_appearance.font_preset === "sf_pro_system"
                                  ? "Native System"
                                  : "Inter"}
                          </span>
                        </span>
                      </div>
                    </div>

                    {/* UI Style Visual Selector (2 Interactive Preview Cards) */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-semibold text-slate-800">App Surface Style</h4>
                        <span className="text-[11px] text-slate-500">
                          Applied across Customer App home, search, cart &amp; bottom navigation
                        </span>
                      </div>

                      <div className="grid gap-4 md:grid-cols-2">
                        {/* Preview Card 1: Classic Crisp White (Default) */}
                        {(() => {
                          const selected = settings.user_app_appearance.ui_style === "classic";
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                setSettings((prev) => ({
                                  ...prev,
                                  user_app_appearance: {
                                    ...prev.user_app_appearance,
                                    ui_style: "classic",
                                  },
                                }))
                              }
                              className={`group flex flex-col rounded-2xl border p-4 text-left transition cursor-pointer ${
                                selected
                                  ? "border-accent bg-accent-soft/20 ring-2 ring-accent/20 shadow-sm"
                                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                              }`}
                            >
                              {/* Miniature Classic Mobile UI Preview */}
                              <div className="relative mb-3.5 overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                                {/* Status + Header */}
                                <div className="flex items-center justify-between text-[9.5px] font-semibold text-slate-400">
                                  <span>9:41</span>
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] text-slate-600">
                                    Indiranagar · 12 min
                                  </span>
                                </div>
                                {/* Crisp solid search input */}
                                <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                                  <Search className="h-3 w-3 text-slate-400" />
                                  <span className="text-[10px] text-slate-400">Search groceries, milk, bread…</span>
                                </div>
                                {/* Sharp Product Cards Grid */}
                                <div className="mt-2.5 grid grid-cols-3 gap-2">
                                  {[
                                    { title: "Fresh Milk", price: "₹34" },
                                    { title: "Sourdough", price: "₹120" },
                                    { title: "Avocado", price: "₹89" },
                                  ].map((item) => (
                                    <div
                                      key={item.title}
                                      className="rounded-lg border border-slate-200 bg-white p-2 shadow-2xs"
                                    >
                                      <div className="h-7 rounded-md bg-slate-100" />
                                      <div className="mt-1.5 truncate text-[9.5px] font-semibold text-slate-800">
                                        {item.title}
                                      </div>
                                      <div className="text-[9px] font-bold text-slate-900">{item.price}</div>
                                    </div>
                                  ))}
                                </div>
                                {/* Solid Classic Bottom Bar */}
                                <div className="mt-2.5 flex items-center justify-around border-t border-slate-200 bg-white pt-2 text-[9px] font-semibold text-slate-500">
                                  <span className="text-accent">Home</span>
                                  <span>Categories</span>
                                  <span>Cart</span>
                                  <span>Profile</span>
                                </div>
                              </div>

                              {/* Title + Description */}
                              <div className="flex items-start justify-between gap-2">
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-bold text-slate-900">
                                      Classic Crisp White
                                    </span>
                                    <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                      Default
                                    </span>
                                  </div>
                                  <p className="text-[11.5px] leading-relaxed text-slate-500">
                                    Pure white canvas with sharp cards, solid navigation bars, and maximum daylight contrast.
                                  </p>
                                </div>
                                <span
                                  className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition ${
                                    selected
                                      ? "border-accent bg-accent text-accent-ink"
                                      : "border-slate-300 bg-white text-transparent"
                                  }`}
                                >
                                  <Check className="h-3 w-3" />
                                </span>
                              </div>
                            </button>
                          );
                        })()}

                        {/* Preview Card 2: iOS Liquid Glass */}
                        {(() => {
                          const selected = settings.user_app_appearance.ui_style === "liquid_glass";
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                setSettings((prev) => ({
                                  ...prev,
                                  user_app_appearance: {
                                    ...prev.user_app_appearance,
                                    ui_style: "liquid_glass",
                                  },
                                }))
                              }
                              className={`group flex flex-col rounded-2xl border p-4 text-left transition cursor-pointer ${
                                selected
                                  ? "border-accent bg-accent-soft/20 ring-2 ring-accent/20 shadow-sm"
                                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                              }`}
                            >
                              {/* Miniature iOS Liquid Glass Mobile UI Preview */}
                              <div className="relative mb-3.5 overflow-hidden rounded-xl border border-sky-200/70 bg-gradient-to-br from-sky-50/70 via-white to-indigo-50/70 p-3 shadow-2xs">
                                {/* Soft ambient specular glow behind glass layers */}
                                <div
                                  aria-hidden="true"
                                  className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-sky-200/50 blur-xl"
                                />
                                <div
                                  aria-hidden="true"
                                  className="pointer-events-none absolute -left-6 bottom-2 h-16 w-20 rounded-full bg-indigo-200/45 blur-xl"
                                />

                                <div className="relative space-y-2.5">
                                  <div className="flex items-center justify-between text-[9.5px] font-semibold text-slate-500">
                                    <span>9:41</span>
                                    <span className="rounded-full border border-white/80 bg-white/70 px-2 py-0.5 text-[9px] text-slate-700 shadow-2xs backdrop-blur-md">
                                      Indiranagar · 12 min
                                    </span>
                                  </div>
                                  {/* Frosted Glass Search Pill with specular highlight */}
                                  <div className="flex items-center gap-2 rounded-full border border-white/90 bg-white/70 px-3 py-1.5 shadow-sm ring-1 ring-slate-200/50 backdrop-blur-md">
                                    <Search className="h-3 w-3 text-slate-500" />
                                    <span className="text-[10px] text-slate-500">Search groceries, milk, bread…</span>
                                  </div>
                                  {/* Soft Floating Product Cards */}
                                  <div className="grid grid-cols-3 gap-2">
                                    {[
                                      { title: "Fresh Milk", price: "₹34" },
                                      { title: "Sourdough", price: "₹120" },
                                      { title: "Avocado", price: "₹89" },
                                    ].map((item) => (
                                      <div
                                        key={item.title}
                                        className="rounded-xl border border-white/85 bg-white/75 p-2 shadow-xs ring-1 ring-slate-200/40 backdrop-blur-md"
                                      >
                                        <div className="h-7 rounded-lg bg-gradient-to-br from-slate-100 to-sky-50" />
                                        <div className="mt-1.5 truncate text-[9.5px] font-semibold text-slate-800">
                                          {item.title}
                                        </div>
                                        <div className="text-[9px] font-bold text-slate-900">{item.price}</div>
                                      </div>
                                    ))}
                                  </div>
                                  {/* Floating Translucent Liquid Glass Pill Dock */}
                                  <div className="mx-auto flex items-center justify-around rounded-full border border-white/90 bg-white/75 px-3 py-1.5 text-[9px] font-semibold text-slate-600 shadow-md ring-1 ring-slate-200/60 backdrop-blur-lg">
                                    <span className="rounded-full bg-accent/15 px-2 py-0.5 text-accent">Home</span>
                                    <span>Browse</span>
                                    <span>Cart</span>
                                    <span>Profile</span>
                                  </div>
                                </div>
                              </div>

                              {/* Title + Description */}
                              <div className="flex items-start justify-between gap-2">
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-bold text-slate-900">
                                      iOS Liquid Glass
                                    </span>
                                    <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                                      Frosted Glass
                                    </span>
                                  </div>
                                  <p className="text-[11.5px] leading-relaxed text-slate-500">
                                    Frosted translucent floating navigation bar, glass search pill, specular highlights, and blurred sheets over pure white canvas.
                                  </p>
                                </div>
                                <span
                                  className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition ${
                                    selected
                                      ? "border-accent bg-accent text-accent-ink"
                                      : "border-slate-300 bg-white text-transparent"
                                  }`}
                                >
                                  <Check className="h-3 w-3" />
                                </span>
                              </div>
                            </button>
                          );
                        })()}
                      </div>
                    </div>

                    {/* Typography Preset Selector */}
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-1.5">
                        <Type className="h-3.5 w-3.5 text-slate-500" />
                        <h4 className="text-xs font-semibold text-slate-800">Typography Preset</h4>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {(
                          [
                            {
                              id: "inter" as const,
                              label: "Inter",
                              badge: "Default",
                              traits: "Geometric · Tabular INR",
                              note: "Balanced retail clarity & ultra-crisp pricing numerals.",
                            },
                            {
                              id: "plus_jakarta" as const,
                              label: "Plus Jakarta Sans",
                              badge: "Friendly",
                              traits: "Modern Rounded",
                              note: "Warm consumer headings with clean grocery legibility.",
                            },
                            {
                              id: "dm_sans" as const,
                              label: "DM Sans",
                              badge: "Editorial",
                              traits: "Airy & Minimal",
                              note: "Contemporary geometric proportions for premium brands.",
                            },
                            {
                              id: "sf_pro_system" as const,
                              label: "Native System",
                              badge: "Zero-Load",
                              traits: "SF Pro / Roboto",
                              note: "Uses native iOS SF Pro & Android Roboto system fonts.",
                            },
                          ] as const
                        ).map((preset) => {
                          const active = settings.user_app_appearance.font_preset === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() =>
                                setSettings((prev) => ({
                                  ...prev,
                                  user_app_appearance: {
                                    ...prev.user_app_appearance,
                                    font_preset: preset.id,
                                  },
                                }))
                              }
                              className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition cursor-pointer ${
                                active
                                  ? "border-accent bg-accent-soft/20 ring-2 ring-accent/20 shadow-xs"
                                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                              }`}
                            >
                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-lg font-bold tracking-tight text-slate-900">Aa</span>
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                      active
                                        ? "bg-accent text-accent-ink"
                                        : "border border-slate-200 bg-slate-50 text-slate-600"
                                    }`}
                                  >
                                    {preset.badge}
                                  </span>
                                </div>
                                <div>
                                  <div className="text-xs font-bold text-slate-900">{preset.label}</div>
                                  <div className="text-[10.5px] font-medium text-accent">{preset.traits}</div>
                                </div>
                                <p className="text-[11px] leading-relaxed text-slate-500">{preset.note}</p>
                              </div>
                              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] tabular-nums text-slate-600">
                                <span>₹249.00 · 500 g</span>
                                {active ? <Check className="h-3.5 w-3.5 text-accent" /> : null}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Shopper Local Override Toggle */}
                    <SettingsToggleRow
                      title="Allow shopper appearance override"
                      description="Allow shoppers to switch Liquid Glass ON/OFF locally in the Customer App Profile → Appearance settings."
                      checked={settings.user_app_appearance.allow_user_override}
                      onChange={(checked) =>
                        setSettings((prev) => ({
                          ...prev,
                          user_app_appearance: {
                            ...prev.user_app_appearance,
                            allow_user_override: checked,
                          },
                        }))
                      }
                    />

                    {/* Save Customer App Appearance Button */}
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <p className="text-[11.5px] text-slate-500">
                        Delivered via <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px]">/api/v1/brand</code> &amp; customer bootstrap config.
                      </p>
                      <button
                        type="button"
                        disabled={saveDisabled}
                        onClick={() => void saveSettings(settings, "Customer App appearance settings")}
                        className="inline-flex h-9.5 items-center gap-2 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{saving ? "Saving..." : "Save Customer App Theme"}</span>
                      </button>
                    </div>
                  </div>

                  {/* SECTION 2: THEME MODE */}
                  <div className="border-t border-slate-200/80 pt-6 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-900">Super Admin Theme Mode</h3>
                    <p className="text-xs text-slate-500">
                      Switch between Light and Dark interface modes.
                    </p>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          document.documentElement.dataset.theme = "light";
                          window.localStorage.setItem("selfx.theme", "light");
                        }}
                        className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        Light Mode
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          document.documentElement.dataset.theme = "dark";
                          window.localStorage.setItem("selfx.theme", "dark");
                        }}
                        className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                      >
                        Dark Mode
                      </button>
                    </div>
                  </div>

                  {/* SECTION 3: COLOR ACCENT PALETTE */}
                  <div className="border-t border-slate-200/80 pt-6 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-900">Brand Color Accent Palette</h3>
                    <p className="text-xs text-slate-500">
                      Choose your preferred accent color for buttons, indicators, and active navigation pills.
                    </p>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
                      {[
                        { id: "violet", label: "Royal Violet", swatch: "#7c3aed" },
                        { id: "blue", label: "Enterprise Blue", swatch: "#2563eb" },
                        { id: "emerald", label: "Emerald Retail", swatch: "#059669" },
                        { id: "indigo", label: "Deep Indigo", swatch: "#4f46e5" },
                        { id: "teal", label: "Ocean Teal", swatch: "#0d9488" },
                        { id: "rose", label: "Crimson Rose", swatch: "#e11d48" },
                        { id: "amber", label: "Warm Amber", swatch: "#d97706" },
                        { id: "slate", label: "Graphite Slate", swatch: "#334155" },
                      ].map((acc) => (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => {
                            document.documentElement.dataset.accent = acc.id;
                            window.localStorage.setItem("selfx.accent", acc.id);
                            notify.success(`Applied ${acc.label} accent theme.`);
                          }}
                          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <span
                            className="h-3.5 w-3.5 shrink-0 rounded-full"
                            style={{ backgroundColor: acc.swatch }}
                          />
                          <span className="truncate">{acc.label.split(" ")[1]}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* SECTION 4: PUBLIC LANDING PAGE THEME & CMS (/welcome) */}
                  <div className="border-t border-slate-200/80 pt-6 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900">
                          Public Landing Page Theme (/welcome)
                        </h3>
                        <p className="text-xs text-slate-500">
                          Choose the brand color theme and dark background palette for the public marketing landing page. Signature Orange is the default.
                        </p>
                      </div>
                      <Link
                        href="/landing-cms"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-3 text-xs font-semibold text-[#ea580c] transition hover:bg-orange-100"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        Open Full Landing Page CMS →
                      </Link>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {[
                        { id: "orange", label: "Signature Orange (Default)", primary: "#ea580c", dark: "#120e0b", stage: "#21150d" },
                        { id: "violet", label: "Royal Violet", primary: "#673de6", dark: "#0b0914", stage: "#191233" },
                        { id: "emerald", label: "Emerald Retail", primary: "#059669", dark: "#0a100d", stage: "#0f2419" },
                        { id: "blue", label: "Enterprise Cobalt", primary: "#2563eb", dark: "#090d16", stage: "#101e38" },
                        { id: "rose", label: "Crimson Commerce", primary: "#e11d48", dark: "#120a0c", stage: "#291218" },
                        { id: "slate", label: "Graphite Monochrome", primary: "#475569", dark: "#0b0d12", stage: "#161b26" },
                      ].map((lp) => (
                        <button
                          key={lp.id}
                          type="button"
                          onClick={() => {
                            void (async () => {
                              try {
                                await warmCsrf();
                                const cur = await api<{ data?: { landing_cms?: Record<string, unknown> } }>("/api/v1/public/landing-cms");
                                const nextCms = { ...(cur.data?.landing_cms ?? {}), theme: lp.id };
                                await api("/api/v1/platform/landing-cms", {
                                  method: "PUT",
                                  body: JSON.stringify({ landing_cms: nextCms }),
                                });
                                notify.success(`Landing page theme updated to ${lp.label}.`);
                              } catch {
                                notify.error("Could not update landing page theme.");
                              }
                            })();
                          }}
                          className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-[#ea580c] hover:bg-orange-50/30"
                        >
                          <div className="flex items-center gap-2.5">
                            <div className="flex items-center -space-x-1">
                              <span
                                className="h-4 w-4 rounded-full border border-white"
                                style={{ backgroundColor: lp.primary }}
                              />
                              <span
                                className="h-4 w-4 rounded-full border border-white"
                                style={{ backgroundColor: lp.dark }}
                              />
                              <span
                                className="h-4 w-4 rounded-full border border-white"
                                style={{ backgroundColor: lp.stage }}
                              />
                            </div>
                            <span className="text-xs font-semibold text-slate-800">{lp.label}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* TAB 7: LOGIN SECURITY */}
              {generalTab === "security" ? (
                <div className="px-5 pt-5 pb-5 space-y-5">
                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="flex items-start gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600">
                        <UserCircle className="h-5 w-5" />
                      </span>
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">Sign-up</h2>
                        <p className="mt-0.5 text-xs text-slate-500">Whether new stores can register on their own.</p>
                      </div>
                    </div>

                    <div className="mt-5">
                      <p className="text-xs font-semibold text-slate-900">How owners sign in and sign up</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">Applies to the website, POS app and kiosk app.</p>
                      <div className="mt-3 grid gap-3 lg:grid-cols-3">
                        {([
                          {
                            id: "both",
                            title: "Email or mobile",
                            body: "One field accepts an email (with password) or a mobile number (with SMS code).",
                          },
                          {
                            id: "email",
                            title: "Email only",
                            body: "Email and password. Mobile sign-in and SMS codes are turned off.",
                          },
                          {
                            id: "phone",
                            title: "Mobile only",
                            body: "Mobile number with SMS code. Staff without a phone can still use email if you switch back.",
                          },
                        ] as const).map((option) => {
                          const selected =
                            option.id === "both"
                              ? settings.auth_methods.email_password && settings.auth_methods.phone_otp
                              : option.id === "email"
                                ? settings.auth_methods.email_password && !settings.auth_methods.phone_otp
                                : !settings.auth_methods.email_password && settings.auth_methods.phone_otp;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              onClick={() =>
                                setSettings({
                                  ...settings,
                                  auth_methods: {
                                    email_password: option.id !== "phone",
                                    phone_otp: option.id !== "email",
                                  },
                                })
                              }
                              className={`rounded-xl border p-3 text-left ${selected ? "border-[#7c6bf2] bg-[#f7f5ff] ring-1 ring-[#7c6bf2]" : "border-slate-200 bg-white hover:bg-slate-50"}`}
                            >
                              <span className="flex items-start gap-2">
                                <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border ${selected ? "border-[#7c6bf2]" : "border-slate-300"}`}>
                                  {selected ? <span className="h-2 w-2 rounded-full bg-[#7c6bf2]" /> : null}
                                </span>
                                <span>
                                  <span className="block text-xs font-semibold text-slate-900">{option.title}</span>
                                  <span className="mt-1 block text-[11px] leading-4 text-slate-500">{option.body}</span>
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="mt-4 space-y-2.5">
                      <SettingsToggleRow
                        title="Allow Merchant Self-Registration"
                        description="Allow new retail businesses to sign up and create their own workspace from the public registration page."
                        checked={Boolean(settings.general.allow_self_registration)}
                        onChange={(checked) =>
                          setSettings({
                            ...settings,
                            general: { ...settings.general, allow_self_registration: checked },
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Require Email Verification on Signup"
                        description="Hold newly registered merchant accounts until the owner verifies their email address via verification link."
                        checked={Boolean(settings.signup.require_email_verification)}
                        onChange={(checked) =>
                          setSettings({
                            ...settings,
                            signup: { ...settings.signup, require_email_verification: checked },
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Require Super Admin Approval"
                        description="Place new merchant registrations in a pending review queue until manually approved by a Super Admin."
                        checked={Boolean(settings.signup.require_admin_approval)}
                        onChange={(checked) =>
                          setSettings({
                            ...settings,
                            signup: { ...settings.signup, require_admin_approval: checked },
                          })
                        }
                      />
                      <SettingsToggleRow
                        title="Notify Super Admin on New Signup"
                        description="Send an instant email alert to the platform support inbox whenever a new merchant registers."
                        checked={Boolean(settings.signup.email_admin_on_signup)}
                        onChange={(checked) =>
                          setSettings({
                            ...settings,
                            signup: { ...settings.signup, email_admin_on_signup: checked },
                          })
                        }
                      />
                    </div>
                  </div>

                  {/* Firebase Phone Auth (Customer OTP) — Unified with Push Notifications (FCM) */}
                  <div className="rounded-xl border border-line bg-surface p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
                          <Smartphone className="h-5 w-5" />
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-sm font-semibold text-ink">Firebase Phone Auth (Customer OTP)</h2>
                            {firebaseAuthStatus?.web_config_configured ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                Firebase Web Config Ready
                                {firebaseAuthStatus.project_id ? ` · ${firebaseAuthStatus.project_id}` : ""}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                                <AlertTriangle className="h-3 w-3" />
                                Web Config Not Configured
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-muted">
                            Decoupled from Super Admin SMS Gateways so platform DLT SMS (MSG91 / Fast2SMS / Twilio / SNS) always stays independent and operational.
                          </p>
                        </div>
                      </div>

                      <Link
                        href="/push-notifications"
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                      >
                        <span>Configure in Push Notifications</span>
                        <ExternalLink className="h-3.5 w-3.5 text-muted" />
                      </Link>
                    </div>

                    <SettingsToggleRow
                      title="Enable Firebase Phone Auth"
                      description="Allow web storefronts to verify customer phone numbers via Firebase Authentication. Shares Firebase Web Config with Push Notifications (FCM); mobile apps & POS automatically fall back to DLT SMS."
                      checked={Boolean(settings.auth.firebase_phone_auth_enabled)}
                      onChange={(checked) =>
                        setSettings({
                          ...settings,
                          auth: { ...settings.auth, firebase_phone_auth_enabled: checked },
                        })
                      }
                    />

                    {settings.auth.firebase_phone_auth_enabled && !firebaseAuthStatus?.web_config_configured ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                          <span>
                            Firebase Web Config (Web API Key, Auth Domain, Project ID, and App ID) is missing in Push Notifications. Storefront OTPs will stay on DLT SMS until those fields are saved.
                          </span>
                        </div>
                        <Link
                          href="/push-notifications"
                          className="inline-flex shrink-0 items-center gap-1 font-semibold text-amber-900 underline underline-offset-2 hover:opacity-80"
                        >
                          <span>Open /superadmin/push-notifications</span>
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </div>
                    ) : null}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">Enforce Mandatory 2FA</h4>
                          <p className="mt-0.5 text-[11px] text-slate-500">Require TOTP two-factor authentication for all platform super admins.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              security: { ...settings.security, enforce_2fa: !settings.security.enforce_2fa },
                            })
                          }
                          className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            settings.security.enforce_2fa ? "bg-accent" : "bg-slate-200"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              settings.security.enforce_2fa ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">Require Strong Password Policy</h4>
                          <p className="mt-0.5 text-[11px] text-slate-500">Require min. 8 chars with uppercase, lowercase, numbers &amp; symbols.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              security: { ...settings.security, require_strong_password: !settings.security.require_strong_password },
                            })
                          }
                          className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            settings.security.require_strong_password ? "bg-accent" : "bg-slate-200"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              settings.security.require_strong_password ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900">Force Single Active Session</h4>
                          <p className="mt-0.5 text-[11px] text-slate-500">Automatically invalidate prior sessions when logging in from a new device.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSettings({
                              ...settings,
                              security: { ...settings.security, force_single_session: !settings.security.force_single_session },
                            })
                          }
                          className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            settings.security.force_single_session ? "bg-accent" : "bg-slate-200"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              settings.security.force_single_session ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    <label className="block text-xs font-semibold text-slate-700 rounded-xl border border-slate-200 bg-white p-4">
                      Driver token lifetime (minutes)
                      <p className="mt-0.5 text-[11px] text-slate-500 font-normal">Leave blank until you choose how long a driver sign-in stays valid.</p>
                      <input
                        type="number"
                        min={1}
                        placeholder="Not set"
                        value={settings.security.driver_token_lifetime_minutes ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          setSettings({
                            ...settings,
                            security: {
                              ...settings.security,
                              driver_token_lifetime_minutes: raw === "" ? null : Number(raw),
                            },
                          });
                        }}
                        className="mt-2 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      />
                    </label>

                    <label className="block text-xs font-semibold text-slate-700 rounded-xl border border-slate-200 bg-white p-4">
                      Idle Session Timeout
                      <p className="mt-0.5 text-[11px] text-slate-500 font-normal">Auto-logout admin users after specified period of inactivity.</p>
                      <select
                        value={settings.security.session_timeout_minutes}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            security: { ...settings.security, session_timeout_minutes: Number(e.target.value) },
                          })
                        }
                        className="mt-2 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      >
                        <option value="15">15 minutes</option>
                        <option value="30">30 minutes</option>
                        <option value="60">1 hour (60 minutes)</option>
                        <option value="120">2 hours (120 minutes)</option>
                        <option value="240">4 hours (240 minutes)</option>
                      </select>
                    </label>

                    <label className="block text-xs font-semibold text-slate-700 rounded-xl border border-slate-200 bg-white p-4">
                      Max Failed Login Attempts
                      <p className="mt-0.5 text-[11px] text-slate-500 font-normal">Attempts allowed before brute-force account lockout triggers.</p>
                      <select
                        value={settings.security.max_login_attempts}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            security: { ...settings.security, max_login_attempts: Number(e.target.value) },
                          })
                        }
                        className="mt-2 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      >
                        <option value="3">3 failed attempts</option>
                        <option value="5">5 failed attempts (Recommended)</option>
                        <option value="10">10 failed attempts</option>
                      </select>
                    </label>

                    <label className="block text-xs font-semibold text-slate-700 rounded-xl border border-slate-200 bg-white p-4">
                      Lockout Duration
                      <p className="mt-0.5 text-[11px] text-slate-500 font-normal">Duration an IP/account remains locked after failed attempts.</p>
                      <select
                        value={settings.security.lockout_duration_minutes}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            security: { ...settings.security, lockout_duration_minutes: Number(e.target.value) },
                          })
                        }
                        className="mt-2 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 focus:outline-none focus:border-accent"
                      >
                        <option value="5">5 minutes</option>
                        <option value="15">15 minutes (Standard)</option>
                        <option value="30">30 minutes</option>
                        <option value="60">60 minutes</option>
                      </select>
                    </label>
                  </div>
                </div>
              ) : null}

              {/* TAB 8: STORAGE CLEANUP (Filesystem driver is configured via server .env) */}
              {generalTab === "storage" ? (
                <div className="px-5 pt-5 pb-5 space-y-5">
                  <div className="rounded-xl border border-line bg-surface-muted/40 p-4 text-xs text-muted">
                    <span className="font-semibold text-ink">Filesystem storage driver</span> (Local disk, AWS S3, or Spaces) is configured strictly via server environment variables (<code className="font-mono text-ink">FILESYSTEM_DISK</code>) for security. Use the tool below to scan and purge unreferenced media files.
                  </div>

                  {/* Unused File Cleanup Card */}
                  <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 p-5">
                    <div className="flex items-start gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100">
                        <FolderTree className="h-4 w-4" />
                      </div>
                      <div>
                        <h4 className="text-[13.5px] font-semibold text-slate-900">Unused file cleanup</h4>
                        <p className="mt-1 text-[12.5px] text-slate-600 leading-relaxed max-w-3xl">
                          Find uploaded images and app files on the storage disk that are no longer referenced. Only files unused for at least 7 days are eligible, so recent uploads or accidental deletes are not removed immediately. Platform branding files are never removed.
                        </p>
                        <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11.5px] font-medium text-emerald-700 border border-emerald-200/60">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span>Files newer than your selected age are never deleted—even if unused.</span>
                        </div>
                      </div>
                    </div>

                    {/* Minimum Unused Age Selector */}
                    <div className="mt-5 border-t border-slate-200/70 pt-4">
                      <label className="block text-[13px] font-semibold text-slate-700">
                        Minimum unused age
                      </label>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {[7, 14, 30, 60, 90].map((days) => {
                          const active = settings.storage.cleanup_unused_age_days === days;
                          return (
                            <button
                              key={days}
                              type="button"
                              onClick={() =>
                                setSettings({
                                  ...settings,
                                  storage: { ...settings.storage, cleanup_unused_age_days: days },
                                })
                              }
                              className={`rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                                active
                                  ? "bg-accent text-accent-ink shadow-xs"
                                  : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              {days} days
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-1.5 text-[12px] text-slate-400">
                        Safer default: only delete files that have been unused for at least a week.
                      </p>
                    </div>

                    {/* Folders to Scan Tags */}
                    <div className="mt-5 border-t border-slate-200/70 pt-4">
                      <div className="flex items-center justify-between">
                        <label className="block text-[13px] font-semibold text-slate-700">
                          Folders to scan
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const all = [
                              "AI generated",
                              "Catalog items",
                              "Categories",
                              "Variants",
                              "Modifier options",
                              "Store logos & covers",
                              "Organization logos",
                              "POS media",
                              "App downloads",
                            ];
                            const current = settings.storage.cleanup_folders;
                            const isAll = current.length === all.length;
                            setSettings({
                              ...settings,
                              storage: { ...settings.storage, cleanup_folders: isAll ? [] : all },
                            });
                          }}
                          className="text-[12px] font-semibold text-accent hover:underline"
                        >
                          {settings.storage.cleanup_folders.length === 9 ? "Deselect all" : "All folders"}
                        </button>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {[
                          "AI generated",
                          "Catalog items",
                          "Categories",
                          "Variants",
                          "Modifier options",
                          "Store logos & covers",
                          "Organization logos",
                          "POS media",
                          "App downloads",
                        ].map((folder) => {
                          const active = settings.storage.cleanup_folders.includes(folder);
                          return (
                            <button
                              key={folder}
                              type="button"
                              onClick={() => {
                                const current = settings.storage.cleanup_folders;
                                const next = active
                                  ? current.filter((f) => f !== folder)
                                  : [...current, folder];
                                setSettings({
                                  ...settings,
                                  storage: { ...settings.storage, cleanup_folders: next },
                                });
                              }}
                              className={`rounded-xl px-3.5 py-1.5 text-[12.5px] font-medium transition ${
                                active
                                  ? "bg-accent text-accent-ink shadow-xs"
                                  : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              {folder}
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-1.5 text-[12px] text-slate-400">
                        Select folders to limit the scan, or leave none selected to scan every media folder (except protected platform files).
                      </p>
                    </div>

                    {/* Scan & Delete Feedback Box */}
                    {scanResult ? (
                      <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="h-4 w-4 text-indigo-600" />
                            <span className="text-[13px] font-semibold text-indigo-900">Storage Scan Complete</span>
                          </div>
                          <span className="text-[11.5px] text-indigo-600 font-mono">{scanResult.completedAt}</span>
                        </div>
                        <div className="mt-2.5 grid grid-cols-3 gap-3 text-center">
                          <div className="rounded-xl bg-white p-3 border border-indigo-100">
                            <p className="text-[11px] text-slate-500 font-semibold uppercase">Files Scanned</p>
                            <p className="mt-0.5 text-[15px] font-semibold text-slate-900">{scanResult.scannedFiles.toLocaleString()}</p>
                          </div>
                          <div className="rounded-xl bg-white p-3 border border-indigo-100">
                            <p className="text-[11px] text-slate-500 font-semibold uppercase">Unused Candidates</p>
                            <p className="mt-0.5 text-[15px] font-semibold text-amber-600">{scanResult.unusedFiles}</p>
                          </div>
                          <div className="rounded-xl bg-white p-3 border border-indigo-100">
                            <p className="text-[11px] text-slate-500 font-semibold uppercase">Reclaimable Space</p>
                            <p className="mt-0.5 text-[15px] font-semibold text-emerald-600">{scanResult.reclaimableBytes}</p>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {/* Action Buttons (Orange Scan & Red Delete, matching Image 1) */}
                    <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-200/70 pt-4">
                      <button
                        type="button"
                        disabled={scanningStorage}
                        onClick={handleScanUnusedFiles}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-50 transition"
                      >
                        <Search className={`h-3.5 w-3.5 ${scanningStorage ? "animate-spin" : ""}`} />
                        <span>{scanningStorage ? "Scanning Disk..." : "Scan for unused files"}</span>
                      </button>

                      <button
                        type="button"
                        disabled={deletingStorage || !scanResult || scanResult.unusedFiles === 0}
                        onClick={handleDeleteUnusedFiles}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-500 px-4 text-xs font-semibold text-white shadow-sm hover:bg-rose-600 disabled:opacity-40 transition"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>{deletingStorage ? "Deleting..." : "Delete unused files"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
              </div>
              <AdminSaveBar
                icon={Settings}
                title="Platform settings"
                subtitle="Save to apply changes across the global SaaS console."
                saving={saving}
                disabled={Boolean(settingsLoadError) || settingsLoading}
                onClick={() => void saveSettings(settings, "Platform settings")}
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* ====================================================================
       * 1. PAYMENT GATEWAYS (mode === "gateways") - Image 3 & 4 Redesign
       * ==================================================================== */}
      {mode === "gateways" ? (
        <GatewaysPanel
          settings={settings}
          setSettings={setSettings}
          saveSettings={saveSettings}
          saving={saveDisabled}
        />
      ) : null}

      {/* ====================================================================
       * 2 & 3 UNIFIED: MAIL SETTINGS + EMAIL TEMPLATES
       * ==================================================================== */}
      {mode === "mail-settings" || mode === "email-templates" || mode === "templates" ? (
        <div className="space-y-6 pb-8">
          <AdminPageHeader
            icon={Mail}
            iconClass="bg-indigo-600 text-white"
            title="Mail settings & email templates"
            subtitle="Configure outbound SMTP delivery servers and customize transactional email templates from one workspace."
            pills={
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Driver: {settings.mail.driver.toUpperCase()}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
                  {settings.email_templates.length} templates
                </span>
              </>
            }
          />

          <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50/90 p-1">
            {[
              { id: "combined" as const, label: "Combined view" },
              { id: "settings" as const, label: "01 · Outbound SMTP mail settings" },
              { id: "templates" as const, label: "02 · Email templates" },
            ].map((viewTab) => {
              const active = mailSectionView === viewTab.id;
              return (
                <button
                  key={viewTab.id}
                  type="button"
                  onClick={() => setMailSectionView(viewTab.id)}
                  className={`cursor-pointer rounded-xl px-4 py-2 text-[13px] transition ${
                    active
                      ? "bg-white font-semibold text-slate-900 shadow-2xs"
                      : "font-medium text-slate-600 hover:text-slate-900"
                  }`}
                  >
                    {viewTab.label}
                  </button>
                );
              })}
            </div>

          {/* SECTION 01: OUTBOUND SMTP & MAIL SERVER SETTINGS */}
          {mailSectionView === "combined" || mailSectionView === "settings" ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                    <Server className="h-5 w-5" />
                  </div>
                  <div>
                    <span className="inline-block rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-accent">
                      Section 01 · Mail Server Transport
                    </span>
                    <h2 className="mt-1 text-base font-semibold text-slate-900">
                      SMTP &amp; Outbound Mail Settings
                    </h2>
                    <p className="text-[13px] text-slate-500">
                      Configure your outbound transactional mailer for sending billing invoices, credentials, and alerts.
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Driver: {settings.mail.driver.toUpperCase()}
                </span>
              </div>

              <div className="grid gap-6 lg:grid-cols-3">
                {/* Form Column (2 cols) */}
                <div className="space-y-6 lg:col-span-2">
                  {/* Presets Bar */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Quick SMTP Presets
                    </h3>
                    <p className="text-xs text-slate-500">
                      Click any service below to auto-populate host, port, and recommended TLS/SSL encryption parameters.
                    </p>

                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 pt-1">
                      {[
                        { name: "Postmark", host: "smtp.postmarkapp.com", port: 587, enc: "tls", logo: "/superadmin/brands/postmark.svg" },
                        { name: "SendGrid", host: "smtp.sendgrid.net", port: 587, enc: "tls", logo: "/superadmin/brands/sendgrid.png" },
                        { name: "AWS SES", host: "email-smtp.us-east-1.amazonaws.com", port: 587, enc: "tls", logo: "/superadmin/brands/amazon.svg" },
                        { name: "Google Workspace", host: "smtp.gmail.com", port: 587, enc: "tls", logo: "/superadmin/brands/google.svg" },
                        { name: "Microsoft 365", host: "smtp.office365.com", port: 587, enc: "tls", logo: "/superadmin/brands/microsoft.svg" },
                        { name: "Mailgun", host: "smtp.mailgun.org", port: 587, enc: "tls", logo: "/superadmin/brands/mailgun.svg" },
                      ].map((pr) => (
                        <button
                          key={pr.name}
                          type="button"
                          onClick={() => {
                            setSettings({
                              ...settings,
                              mail: {
                                ...settings.mail,
                                host: pr.host,
                                port: pr.port,
                                encryption: pr.enc,
                              },
                            });
                            notify.info(`Loaded ${pr.name} server settings.`);
                          }}
                          className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2.5 text-left transition hover:border-accent"
                        >
                          <img
                            src={pr.logo}
                            alt={pr.name}
                            className="h-5 w-10 shrink-0 object-contain"
                            onError={(e) => {
                              (e.currentTarget as HTMLElement).style.display = "none";
                            }}
                          />
                          <span>
                            <span className="block text-xs font-semibold text-slate-800">{pr.name}</span>
                            <span className="mt-0.5 block truncate font-mono text-[10px] text-slate-400">{pr.host}:{pr.port}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* SMTP Credentials & Connection Card */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                    <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">
                      Server Connection Credentials
                    </h3>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          Mail Driver
                        </label>
                        <select
                          value={settings.mail.driver}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              mail: { ...settings.mail, driver: e.target.value },
                            })
                          }
                          className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                        >
                          <option value="smtp">SMTP (Standard Protocol)</option>
                          <option value="postmark">Postmark API</option>
                          <option value="ses">Amazon SES</option>
                          <option value="sendgrid">SendGrid</option>
                          <option value="mailgun">Mailgun</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          SMTP Host
                        </label>
                        <input
                          value={settings.mail.host}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              mail: { ...settings.mail, host: e.target.value },
                            })
                          }
                          placeholder="e.g. smtp.postmarkapp.com"
                          className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          SMTP Port
                        </label>
                        <input
                          type="number"
                          value={settings.mail.port}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              mail: { ...settings.mail, port: Number(e.target.value) },
                            })
                          }
                          placeholder="587"
                          className="num mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Encryption Mode
                        </label>
                        <div className="flex items-center gap-2">
                          {["tls", "ssl", "none"].map((enc) => (
                            <button
                              key={enc}
                              type="button"
                              onClick={() =>
                                setSettings({
                                  ...settings,
                                  mail: { ...settings.mail, encryption: enc },
                                })
                              }
                              className={`h-10 flex-1 rounded-xl border text-xs font-semibold uppercase transition ${
                                settings.mail.encryption === enc
                                  ? "border-accent bg-accent-soft text-accent"
                                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                              }`}
                            >
                              {enc}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          SMTP Username / API User
                        </label>
                        <input
                          value={settings.mail.username}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              mail: { ...settings.mail, username: e.target.value },
                            })
                          }
                          placeholder="e.g. mailer@your-domain.com"
                          className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          SMTP Password / Secret
                        </label>
                        <div className="relative mt-1">
                          <input
                            type={showMailPass ? "text" : "password"}
                            value={settings.mail.password ?? ""}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                mail: { ...settings.mail, password: e.target.value },
                              })
                            }
                            placeholder="••••••••••••••••"
                            className="h-10 w-full rounded-xl border border-slate-200 px-3 pr-10 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowMailPass(!showMailPass)}
                            className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600"
                          >
                            {showMailPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Sender Identity Card */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                    <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">
                      Sender Identity
                    </h3>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          From Display Name
                        </label>
                        <input
                          value={settings.mail.from_name}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              mail: { ...settings.mail, from_name: e.target.value },
                            })
                          }
                          placeholder="e.g. Retail Cloud"
                          className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          From Email Address
                        </label>
                        <input
                          type="email"
                          value={settings.mail.from_address}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              mail: { ...settings.mail, from_address: e.target.value },
                            })
                          }
                          placeholder="e.g. no-reply@your-domain.com"
                          className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-slate-700">
                          Reply-To Email Address
                        </label>
                        <input
                          type="email"
                          value={settings.mail.reply_to ?? ""}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              mail: { ...settings.mail, reply_to: e.target.value },
                            })
                          }
                          placeholder="e.g. support@your-domain.com"
                          className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        disabled={saveDisabled}
                        onClick={() => void saveSettings(settings, "Mail server settings")}
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer shadow-xs"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>Save Mail Settings</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right Column: Send Test Email & Summary */}
                <div className="space-y-6">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-5 space-y-4">
                    <div className="flex items-center gap-2 border-b border-slate-200/80 pb-3">
                      <Send className="h-4 w-4 text-accent" />
                      <h3 className="text-sm font-semibold text-slate-900">
                        Send Test Email
                      </h3>
                    </div>

                    <p className="text-xs text-slate-500">
                      Verify that your SMTP host credentials, TLS handshake, and sender identity are functioning correctly.
                    </p>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Recipient Email Address
                      </label>
                      <input
                        type="email"
                        value={testMailRecipient}
                        onChange={(e) => setTestMailRecipient(e.target.value)}
                        placeholder="e.g. admin@your-domain.com"
                        className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={testingMail || !testMailRecipient}
                      onClick={() => {
                        setTestingMail(true);
                        void api<{ data?: { sent?: boolean } }>("/api/v1/platform/mail/test", {
                          method: "POST",
                          body: JSON.stringify({ to: testMailRecipient }),
                        })
                          .then(() => notify.success(`The mail server accepted a test for ${testMailRecipient}.`))
                          .catch((err: { error?: { message?: string } }) => {
                            notify.error(err?.error?.message ?? "The mail server did not accept the test.");
                          })
                          .finally(() => setTestingMail(false));
                      }}
                      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer shadow-xs"
                    >
                      <Send className={`h-3.5 w-3.5 ${testingMail ? "animate-pulse" : ""}`} />
                      <span>{testingMail ? "Dispatching..." : "Send Test Email"}</span>
                    </button>
                  </div>

                  {/* Status Summary Card */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-900">
                      Mail Health Summary
                    </h3>
                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">Protocol</span>
                        <span className="font-semibold text-slate-800 font-mono">
                          {settings.mail.driver.toUpperCase()}
                        </span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">Active Host</span>
                        <span className="font-semibold text-slate-800 font-mono truncate max-w-[140px]">
                          {settings.mail.host}
                        </span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-500 font-medium">Port / Security</span>
                        <span className="font-semibold text-slate-800 font-mono">
                          {settings.mail.port} ({settings.mail.encryption.toUpperCase()})
                        </span>
                      </div>
                      <div className="flex justify-between py-1">
                        <span className="text-slate-500 font-medium">From</span>
                        <span className="font-semibold text-slate-800 truncate max-w-[140px]">
                          {settings.mail.from_address}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Visual Differentiation Divider between Mail Settings & Email Templates */}
          {mailSectionView === "combined" ? (
            <div className="relative flex items-center py-1">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="mx-3 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                <Mail className="h-3 w-3 text-[#4f46e5]" />
                Section 02 · Transactional Email Templates
              </span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>
          ) : null}

          {/* SECTION 02: TRANSACTIONAL EMAIL NOTIFICATION TEMPLATES */}
          {mailSectionView === "combined" || mailSectionView === "templates" ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eef2ff] text-[#4f46e5]">
                    <Mail className="h-5 w-5" />
                  </div>
                  <div>
                    <span className="inline-block rounded-md bg-[#eef2ff] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#4f46e5]">
                      Section 02 · Email Notification Content
                    </span>
                    <h2 className="mt-1 text-base font-bold text-slate-900">
                      Email Notification Templates
                    </h2>
                    <p className="text-xs text-slate-500">
                      Centrally manage and customize transactional emails sent to storefront customers, platform headquarters, and tenant merchants.
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef2ff] px-3 py-1 text-xs font-semibold text-[#4f46e5] border border-slate-200">
                  <Mail className="h-3.5 w-3.5" />
                  {settings.email_templates.length} Templates Configured
                </span>
              </div>

              <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 px-4 py-3 text-xs text-indigo-900">
                <strong>Storefront Customer Emails:</strong> Customer order confirmation, preparation, dispatch, invoice receipt, and cancellation emails are now enabled/disabled and customized per store under <strong>Store Console → Online Store → Settings → Notifications</strong>, while still delivering via the Super Admin SMTP server above.
              </div>

              {/* Category Filter Tabs */}
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
                {[
                  {
                    id: "all" as const,
                    label: "All Platform Templates",
                    count: settings.email_templates.filter((t) => !t.key.startsWith("customer_")).length,
                  },
                  {
                    id: "company" as const,
                    label: "Platform & Company Alerts",
                    count: settings.email_templates.filter((t) => t.key.startsWith("company_")).length,
                  },
                  {
                    id: "tenant" as const,
                    label: "Store SaaS & Billing",
                    count: settings.email_templates.filter(
                      (t) => !t.key.startsWith("customer_") && !t.key.startsWith("company_")
                    ).length,
                  },
                ].map((tab) => {
                  const active = emailCategoryTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setEmailCategoryTab(tab.id)}
                      className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                        active
                          ? "bg-accent text-accent-ink shadow-xs"
                          : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-mono font-semibold ${
                          active ? "bg-white/20 text-accent-ink" : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* 2-Column Template Grid */}
              <div className="grid gap-4 md:grid-cols-2">
                {settings.email_templates
                  .filter((tpl) => {
                    if (tpl.key.startsWith("customer_")) return false;
                    if (emailCategoryTab === "company") return tpl.key.startsWith("company_");
                    if (emailCategoryTab === "tenant")
                      return !tpl.key.startsWith("company_");
                    return true;
                  })
                  .map((tpl) => {
                    const globalIdx = settings.email_templates.findIndex((t) => t.key === tpl.key);
                    const isCustomer = tpl.key.startsWith("customer_");
                    const isCompany = tpl.key.startsWith("company_");

                    return (
                      <div
                        key={tpl.key}
                        className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs transition hover:shadow-md"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-3">
                              <div
                                className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 ${
                                  isCustomer
                                    ? "bg-purple-100 text-purple-700"
                                    : isCompany
                                    ? "bg-amber-100 text-amber-700"
                                    : "bg-blue-100 text-blue-700"
                                }`}
                              >
                                {isCustomer ? (
                                  <ShoppingBag className="h-5 w-5" />
                                ) : isCompany ? (
                                  <AlertCircle className="h-5 w-5" />
                                ) : tpl.key.includes("invoice") ? (
                                  <FileText className="h-5 w-5" />
                                ) : tpl.key.includes("impersonation") ? (
                                  <ShieldCheck className="h-5 w-5" />
                                ) : (
                                  <Mail className="h-5 w-5" />
                                )}
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                                      isCustomer
                                        ? "bg-purple-50 text-purple-700 border border-purple-200"
                                        : isCompany
                                        ? "bg-amber-50 text-amber-800 border border-amber-200"
                                        : "bg-blue-50 text-blue-700 border border-blue-200"
                                    }`}
                                  >
                                    {isCustomer
                                      ? "Storefront Customer"
                                      : isCompany
                                      ? "Platform HQ Alert"
                                      : "Store Workspace"}
                                  </span>
                                </div>
                                <h3 className="text-sm font-bold text-slate-900 leading-snug mt-1">
                                  {tpl.name}
                                </h3>
                                <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-[10px] font-mono font-medium text-slate-600 mt-1">
                                  {tpl.trigger ?? `Event: ${tpl.key}`}
                                </span>
                              </div>
                            </div>

                          </div>

                          <SettingsToggleRow
                            compact
                            title={`Enable ${tpl.name} Email`}
                            description={`Automatically dispatch this email template whenever ${tpl.trigger ?? tpl.key} occurs across the platform.`}
                            badge={
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  tpl.active
                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                    : "bg-surface-muted text-muted"
                                }`}
                              >
                                {tpl.active ? "Active" : "Disabled"}
                              </span>
                            }
                            checked={Boolean(tpl.active)}
                            onChange={(checked) => {
                              const next = [...settings.email_templates];
                              if (globalIdx !== -1) {
                                next[globalIdx] = { ...tpl, active: checked };
                                setSettings({ ...settings, email_templates: next });
                              }
                            }}
                          />

                          <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs">
                            <span className="text-[11px] font-semibold text-slate-400 block uppercase tracking-wider">
                              Subject Line Preview
                            </span>
                            <p className="mt-0.5 text-xs font-semibold text-slate-800 line-clamp-1">
                              {tpl.subject}
                            </p>
                          </div>
                        </div>

                        {/* Actions Bar */}
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                          <span className="text-[11px] text-slate-400 font-mono">
                            key: {tpl.key}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewTemplate(tpl)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <Eye className="h-3 w-3" />
                              <span>Preview</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingTemplate(tpl)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEmailTestModal({
                                  template: { key: tpl.key, name: tpl.name },
                                  to: settings.mail.from_address || DEFAULT_BRAND_CONFIG.support_email,
                                  loading: false,
                                })
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-2.5 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer shadow-xs"
                            >
                              <Send className="h-3 w-3" />
                              <span>Send Test</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  disabled={saveDisabled}
                  onClick={() => void saveSettings(settings, "Email templates")}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 shadow-xs cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>Save Email Templates</span>
                </button>
              </div>

              {/* Bottom Available Variables Container */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/40 p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Available Dynamic System Variables
                    </h3>
                    <p className="text-xs text-slate-500">
                      Click any variable merge tag below to copy it for use in your email subjects and body templates.
                    </p>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 pt-1">
                  {[
                    { tag: "{{platform_name}}", label: "Platform Brand Name" },
                    { tag: "{{store_name}}", label: "Storefront Name" },
                    { tag: "{{tenant_name}}", label: "Merchant Company Name" },
                    { tag: "{{console_url}}", label: "Merchant Console URL" },
                    { tag: "{{store_url}}", label: "Online Storefront URL" },
                    { tag: "{{store_phone}}", label: "Store Contact Phone" },
                    { tag: "{{store_email}}", label: "Store Contact Email" },
                    { tag: "{{customer_name}}", label: "Customer Full Name" },
                    { tag: "{{customer_phone}}", label: "Customer Mobile Number" },
                    { tag: "{{order_number}}", label: "Order Number (#ORD-XXXX)" },
                    { tag: "{{total_amount}}", label: "Total Paid (Rs. X,XXX)" },
                    { tag: "{{item_count}}", label: "Number of Items" },
                    { tag: "{{fulfillment_type}}", label: "Delivery or Pickup" },
                    { tag: "{{shipping_address}}", label: "Customer Delivery Address" },
                    { tag: "{{pickup_otp}}", label: "6-Digit Delivery/Pickup OTP" },
                    { tag: "{{order_status_title}}", label: "Order Status Headline" },
                    { tag: "{{order_status_message}}", label: "Order Status Message" },
                    { tag: "{{tracking_url}}", label: "Live Order Tracking URL" },
                    { tag: "{{invoice_url}}", label: "Digital Tax Invoice URL" },
                    { tag: "{{loyalty_points}}", label: "Loyalty Points Credited" },
                    { tag: "{{cancellation_reason}}", label: "Order Cancellation Reason" },
                    { tag: "{{refund_status}}", label: "Refund Gateway Status" },
                    { tag: "{{owner_name}}", label: "Store Owner Full Name" },
                    { tag: "{{owner_email}}", label: "Store Login Email" },
                    { tag: "{{invoice_number}}", label: "GST Tax Invoice Number" },
                    { tag: "{{amount}}", label: "Invoice Amount" },
                    { tag: "{{due_date}}", label: "Invoice Due Date" },
                    { tag: "{{plan_name}}", label: "SaaS Subscription Tier" },
                    { tag: "{{renewal_date}}", label: "Next Billing Renewal Date" },
                    { tag: "{{registered_at}}", label: "Merchant Registration Timestamp" },
                    { tag: "{{admin_tenant_url}}", label: "Super Admin Store Detail URL" },
                  ].map((v) => (
                    <button
                      key={v.tag}
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(v.tag);
                        setCopiedKey(v.tag);
                        setTimeout(() => setCopiedKey(null), 2000);
                      }}
                      className="flex items-center justify-between rounded-xl border border-slate-200/70 bg-white px-3 py-2 text-left hover:bg-slate-50 transition cursor-pointer"
                    >
                      <div className="truncate pr-2">
                        <span className="font-mono text-xs font-semibold text-accent block">
                          {v.tag}
                        </span>
                        <span className="text-[11px] text-slate-500 block truncate">
                          {v.label}
                        </span>
                      </div>
                      <span className="text-slate-400">
                        {copiedKey === v.tag ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {/* Test Email Dispatch Modal */}
          {emailTestModal ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
              <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <Send className="h-5 w-5 text-accent" />
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Send Live Test Email
                      </h2>
                      <p className="text-xs text-slate-500">
                        Template: <span className="font-semibold">{emailTestModal.template.name}</span>
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEmailTestModal(null)}
                    className="rounded-lg p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Recipient Email Address
                    </label>
                    <input
                      type="email"
                      value={emailTestModal.to}
                      onChange={(e) =>
                        setEmailTestModal({ ...emailTestModal, to: e.target.value })
                      }
                      placeholder="your.email@example.com"
                      className="h-10 w-full rounded-xl border border-slate-200 px-3.5 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                    />
                    <p className="mt-1 text-xs text-slate-400">
                      We will inject verified mock data into the placeholders and dispatch via your configured SMTP host.
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setEmailTestModal(null)}
                    className="h-9 rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={emailTestModal.loading || !emailTestModal.to}
                    onClick={() => void handleSendTestEmailTemplate()}
                    className="h-9 inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer shadow-xs"
                  >
                    {emailTestModal.loading ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        <span>Sending...</span>
                      </>
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5" />
                        <span>Send Live Email</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Edit Template Modal */}
          {editingTemplate ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
              <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Edit Email Template: {editingTemplate.name}
                    </h2>
                    <p className="text-xs text-slate-500 font-mono">
                      key: {editingTemplate.key}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingTemplate(null)}
                    className="rounded-lg p-1 text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Subject Line
                    </label>
                    <input
                      value={editingTemplate.subject}
                      onChange={(e) =>
                        setEditingTemplate({ ...editingTemplate, subject: e.target.value })
                      }
                      className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Template Body (Markdown / Text)
                      </label>
                      <span className="text-xs text-slate-400">
                        Supports merge tags like {`{{owner_name}}`}
                      </span>
                    </div>
                    <textarea
                      rows={8}
                      value={editingTemplate.body}
                      onChange={(e) =>
                        setEditingTemplate({ ...editingTemplate, body: e.target.value })
                      }
                      className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs text-slate-900 focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setEditingTemplate(null)}
                    className="h-9 rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = settings.email_templates.map((t) =>
                        t.key === editingTemplate.key ? editingTemplate : t
                      );
                      setSettings({ ...settings, email_templates: next });
                      setEditingTemplate(null);
                      notify.success(`Updated template ${editingTemplate.name}.`);
                    }}
                    className="h-9 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                  >
                    Apply Changes
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Preview Email Modal */}
          {previewTemplate ? (() => {
            const activePlatformName = settings.general.platform_name || DEFAULT_BRAND_CONFIG.app_name;
            const sampleVars: Record<string, string> = {
              platform_name: activePlatformName,
              store_name: "Annapurna Supermarket",
              tenant_name: "Annapurna Supermarket",
              customer_name: "Priya Sharma",
              owner_name: "Priya Sharma",
              owner_email: "priya@annapurna.store",
              owner_phone: "+91 98765 43210",
              customer_phone: "+91 98765 43210",
              console_url: resolveBrandOrigin(),
              order_number: "ON-000004",
              invoice_number: "INV-000142",
              amount: "₹4,999.00",
              total_amount: "₹135.00",
              due_date: "2026-11-05",
              plan_name: "Pro Retail",
              renewal_date: "2026-11-01",
              admin_email: settings.general.support_email || DEFAULT_BRAND_CONFIG.support_email,
              reason: "Routine compliance verification",
              cancellation_reason: "Customer requested alternative item",
              refund_status: "Processed (Credited in 3-5 days)",
              fulfillment_type: "Home Delivery",
              shipping_address: "12 MG Road, Indiranagar, Bengaluru - 560038",
              payment_method: "UPI (PhonePe)",
              loyalty_points: "14 Points",
              pickup_otp: "482910",
              order_status_title: "Dispatched & On The Way",
              order_status_message: "Your order #ON-000004 has been dispatched with our delivery partner and will reach you shortly.",
              item_count: "3",
              registered_at: "2026-10-30 14:00 IST",
              payment_gateway: "Razorpay Cloud",
              store_phone: "+91 80 4123 4567",
              store_email: "orders@annapurna.store",
            };

            const interpolatedSubject = previewTemplate.subject.replace(/\{\{\s*([a-zA-Z0-9_\-]+)\s*\}\}/g, (_, k) => sampleVars[k] ?? `{{${k}}}`);
            const interpolatedBody = previewTemplate.body.replace(/\{\{\s*([a-zA-Z0-9_\-]+)\s*\}\}/g, (_, k) => sampleVars[k] ?? `{{${k}}}`);

            const lines = interpolatedBody.split("\n").map(l => l.trim()).filter(Boolean);
            const cleanParagraphs: string[] = [];
            const kvRows: { key: string; value: string }[] = [];
            const signOffs: string[] = [];
            let otp: string | null = null;

            const kvRegex = /^(Fulfillment|Delivery Address|Shipping Address|Order Number|Total Amount|Total Paid|Payment Method|Loyalty Points|Loyalty Points Earned|Reason|Refund Status|Due Date|Due \/ Expiry Date|Expiry Date|Next Renewal Date|Renewal Date|Invoice Number|Login URL|Username|Selected Plan|Merchant|Owner Name|Owner Contact|Registered At|Next Billing Renewal Date|Store|Amount|Amount Received|Amount Paid|Workspace|Support Admin|Upgrade URL|Cancellation Reason):\s*(.+)$/i;
            const otpRegex = /^(Verification OTP|Delivery Code|OTP|Pickup OTP):\s*([0-9A-Za-z\s\-]+)$/i;
            const signOffRegex = /^(Thank you[,.]?$|Warm regards[,.]?$|Sincerely[,.]?$|Best regards[,.]?$|Regards[,.]?$|.+ Team$|Customer Care$|Platform Operations$|Platform Finance$|Platform Security Operations$|.+ Billing$)/i;

            lines.forEach(l => {
              const otpMatch = l.match(otpRegex);
              const kvMatch = l.match(kvRegex);
              if (otpMatch) {
                otp = otpMatch[2].trim();
              } else if (kvMatch) {
                kvRows.push({ key: kvMatch[1].trim(), value: kvMatch[2].trim() });
              } else if (signOffRegex.test(l)) {
                signOffs.push(l);
              } else {
                cleanParagraphs.push(l);
              }
            });

            const refId = interpolatedSubject.match(/(#(?:ON|ORD|INV|SFX)-[A-Za-z0-9\-]+)/i)?.[1] || "#ON-000004";

            return (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
                <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 my-8">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-lg bg-orange-100 flex items-center justify-center text-orange-600">
                        <Mail className="h-4 w-4" />
                      </div>
                      <div>
                        <h2 className="text-base font-bold text-slate-900">
                          Email Simulation Preview
                        </h2>
                        <p className="text-xs text-slate-500">Live preview of outbound HTML template with orange brand theme</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewTemplate(null)}
                      className="rounded-lg p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>

                  {/* Mail Envelope Header */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-1 text-slate-600 font-sans">
                    <div className="flex justify-between">
                      <span><strong className="text-slate-800">From:</strong> {activePlatformName} &lt;{settings.mail.from_address}&gt;</span>
                      <span className="text-[11px] text-slate-400 font-mono">Today, 14:30</span>
                    </div>
                    <div>
                      <strong className="text-slate-800">To:</strong> Priya Sharma &lt;priya@annapurna.store&gt;
                    </div>
                    <div>
                      <strong className="text-slate-800">Subject:</strong>{" "}
                      <span className="font-semibold text-slate-900">{interpolatedSubject}</span>
                    </div>
                  </div>

                  {/* HTML Email Canvas */}
                  <div className="rounded-2xl border border-accent/25 bg-slate-50/60 p-4 sm:p-6 overflow-hidden">
                    <div className="max-w-xl mx-auto rounded-2xl bg-white border border-accent/25 shadow-lg overflow-hidden">
                      <div className="bg-accent p-5 sm:p-6 text-accent-ink flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="h-10 w-10 rounded-xl bg-white flex items-center justify-center shadow-md font-semibold text-xl text-accent">
                            A
                          </div>
                          <div>
                            <div className="font-semibold text-base leading-tight text-accent-ink tracking-tight">Annapurna Supermarket</div>
                            <div className="text-[11px] text-accent-ink/90 font-medium">Enterprise Retail Platform • {activePlatformName}</div>
                          </div>
                        </div>
                        <span className="px-3 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-white/20 border border-white/30 text-accent-ink">
                          Verified
                        </span>
                      </div>

                      <div className="p-6 space-y-4">
                        <h3 className="text-lg font-semibold text-slate-900 tracking-tight leading-snug">
                          {interpolatedSubject}
                        </h3>

                        <div className="flex items-center justify-between bg-accent-soft border border-accent/20 rounded-xl px-4 py-2.5 text-xs">
                          <span className="font-semibold text-accent flex items-center gap-2">
                            <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
                            Official Telemetry
                          </span>
                          <span className="font-mono font-semibold text-accent">{refId}</span>
                        </div>

                        <div className="space-y-2 text-[13px] leading-relaxed text-slate-700">
                          {cleanParagraphs.map((p, idx) => (
                            <p key={idx} className={idx === 0 ? "font-semibold text-slate-900 text-sm" : ""}>
                              {p}
                            </p>
                          ))}
                        </div>

                        {kvRows.length > 0 && (
                          <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 space-y-2">
                            {kvRows.map((row, idx) => {
                              const isAmount = /(Amount|Paid|Total|Price|Fee)/i.test(row.key);
                              return (
                                <div key={idx} className={`flex items-start justify-between text-xs py-1.5 ${idx !== kvRows.length - 1 ? 'border-b border-slate-100' : ''}`}>
                                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{row.key}</span>
                                  <span className={`text-right font-semibold ${isAmount ? 'text-accent text-sm' : 'text-slate-900'}`}>
                                    {row.value}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {otp && (
                          <div className="bg-accent-soft/80 border-2 border-dashed border-accent/50 rounded-xl p-4 text-center space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-widest text-accent">
                              Delivery / Collection Verification Code
                            </div>
                            <div className="font-mono text-2xl font-semibold tracking-[0.3em] text-accent">
                              {otp}
                            </div>
                            <div className="text-[11px] text-accent">
                              Share this one-time code only with the delivery partner upon arrival
                            </div>
                          </div>
                        )}

                        <div className="text-center pt-2">
                          <button
                            type="button"
                            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-accent text-accent-ink font-semibold text-xs shadow-sm hover:opacity-95 transition"
                          >
                            <span>View Order Telemetry</span>
                            <span>&rarr;</span>
                          </button>
                        </div>

                        {signOffs.length > 0 && (
                          <div className="pt-2 text-xs text-slate-500 space-y-0.5">
                            {signOffs.map((s, idx) => (
                              <p key={idx}>{s}</p>
                            ))}
                          </div>
                        )}

                        <div className="rounded-xl border border-accent/20 bg-accent-soft/40 p-3 flex items-start gap-2.5 text-xs text-slate-800">
                          <span className="text-sm">💬</span>
                          <div>
                            <strong className="font-semibold text-slate-900">Need assistance?</strong>
                            <p className="text-[11px] text-slate-600 leading-snug">
                              Track real-time status online or reply to this email for customer support.
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="bg-slate-50 border-t border-slate-100 p-4 text-center text-[11px] text-slate-400 space-y-1">
                        <p>Sent securely by <strong className="font-semibold text-slate-600">{activePlatformName}</strong> on behalf of <strong className="font-semibold text-slate-600">Annapurna Supermarket</strong>.</p>
                        <p>&copy; {new Date().getFullYear()} {activePlatformName}. Enterprise Retail Cloud Infrastructure.</p>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-between items-center pt-2">
                    <span className="text-xs text-slate-500">
                      Supports SMTP providers (SendGrid, Mailgun, Amazon SES, Postmark, Resend, Custom SMTP)
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewTemplate(null)}
                      className="h-9 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Close Preview
                    </button>
                  </div>
                </div>
              </div>
            );
          })() : null}
        </div>
      ) : null}

      {/* ====================================================================
       * 4 & 6 UNIFIED: SMS GATEWAY SETTINGS + DLT SMS TEMPLATES
       * ==================================================================== */}
      {mode === "sms-settings" || mode === "sms-templates" ? (
        <div className="space-y-6 pb-8">
          <AdminPageHeader
            icon={MessageSquare}
            iconClass="bg-accent text-accent-ink"
            title="SMS settings"
            subtitle="Configure telephony carrier credentials alongside TRAI DLT-registered SMS templates from one workspace."
            pills={
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {settings.sms.dlt_entity_id ? "DLT entity linked" : "Standard carrier route"}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
                  {settings.sms_templates.filter((t) => t.active).length} active templates
                </span>
              </>
            }
          />

          <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50/90 p-1">
            {[
              { id: "combined" as const, label: "Combined view" },
              { id: "settings" as const, label: "01 · SMS gateway & carrier settings" },
              { id: "templates" as const, label: "02 · DLT SMS templates" },
            ].map((viewTab) => {
              const active = smsSectionView === viewTab.id;
              return (
                <button
                  key={viewTab.id}
                  type="button"
                  onClick={() => setSmsSectionView(viewTab.id)}
                  className={`cursor-pointer rounded-xl px-4 py-2 text-[13px] transition ${
                    active
                      ? "bg-white font-semibold text-slate-900 shadow-2xs"
                      : "font-medium text-slate-600 hover:text-slate-900"
                  }`}
                  >
                    {viewTab.label}
                  </button>
                );
              })}
            </div>

          {/* SECTION 01: TELEPHONY & SMS GATEWAY SETTINGS */}
          {smsSectionView === "combined" || smsSectionView === "settings" ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eef2ff] text-[#4f46e5]">
                    <Smartphone className="h-5 w-5" />
                  </div>
                  <div>
                    <span className="inline-block rounded-md bg-[#eef2ff] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#4f46e5]">
                      Section 01 · Carrier Providers &amp; Diagnostics
                    </span>
                    <h2 className="mt-1 text-base font-bold text-slate-900">
                      Telephony &amp; SMS Gateway Configuration
                    </h2>
                    <p className="text-xs text-slate-500">
                      Manage carrier credentials, failover providers, DLT sender headers, and run live test dispatches.
                    </p>
                  </div>
                </div>
              </div>

              <SmsSettingsPanel
                settings={settings}
                setSettings={(next) => setSettings(next as PlatformSettingsData)}
                saveSettings={(next, label) => saveSettings(next as PlatformSettingsData, label)}
                saving={saveDisabled}
              />
            </div>
          ) : null}

          {/* Visual Differentiation Divider between SMS Gateway & DLT Templates */}
          {smsSectionView === "combined" ? (
            <div className="relative flex items-center py-1">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="mx-3 inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1 text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                <MessageSquare className="h-3 w-3 text-accent" />
                Section 02 · DLT Registered SMS Templates
              </span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>
          ) : null}

          {/* SECTION 02: DLT REGISTERED SMS TEMPLATES */}
          {smsSectionView === "combined" || smsSectionView === "templates" ? (
            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <div>
                    <span className="inline-block rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-accent">
                      Section 02 · TRAI DLT Content &amp; Variables
                    </span>
                    <h2 className="mt-1 text-base font-semibold text-slate-900">
                      SMS Templates (DLT)
                    </h2>
                    <p className="text-[13px] text-slate-500">
                      Manage DLT-registered SMS templates for customer OTPs, digital receipts, and subscription alerts.
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  DLT Variable Compliance Active
                </span>
              </div>

              {/* Search + Add Template Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative w-full sm:w-80">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={smsTemplateSearch}
                    onChange={(e) => setSmsTemplateSearch(e.target.value)}
                    placeholder="Search template name, key, or DLT ID..."
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-[13px] text-slate-900 outline-none focus:border-accent focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const key = `custom_sms_${settings.sms_templates.length + 1}`;
                    setSettings({
                      ...settings,
                      sms_templates: [
                        ...settings.sms_templates,
                        {
                          key,
                          name: "New DLT SMS Template",
                          dlt_template_id: "",
                          content: `Your ${DEFAULT_BRAND_CONFIG.short_name} update for {{#var#}}: {{#var#}}.`,
                          active: true,
                        },
                      ],
                    });
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5 text-accent" />
                  Add SMS Template
                </button>
              </div>

              {/* 2-Column DLT Template Cards */}
              <div className="grid gap-4 md:grid-cols-2">
                {settings.sms_templates
                  .map((tpl, idx) => ({ tpl, idx }))
                  .filter(({ tpl }) => {
                    const q = smsTemplateSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      tpl.name.toLowerCase().includes(q) ||
                      tpl.key.toLowerCase().includes(q) ||
                      tpl.dlt_template_id.toLowerCase().includes(q) ||
                      tpl.content.toLowerCase().includes(q)
                    );
                  })
                  .map(({ tpl, idx }) => {
                    const varMatches = tpl.content.match(/\{\{#?var#?\}\}/gi) || [];
                    return (
                      <div
                        key={`${tpl.key}_${idx}`}
                        className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <span className="inline-block rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                              key: {tpl.key}
                            </span>
                            <input
                              type="text"
                              value={tpl.name}
                              onChange={(e) => {
                                const next = [...settings.sms_templates];
                                next[idx] = { ...tpl, name: e.target.value };
                                setSettings({ ...settings, sms_templates: next });
                              }}
                              className="block w-full rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-sm font-semibold text-slate-900 hover:border-slate-200 focus:border-accent focus:bg-white focus:outline-none"
                            />
                          </div>
                        </div>

                        <SettingsToggleRow
                          compact
                          title={`Enable ${tpl.name || tpl.key} DLT SMS`}
                          description={`Dispatch this TRAI DLT-registered SMS template when ${tpl.key} is triggered.`}
                          badge={
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                tpl.active
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  : "bg-surface-muted text-muted"
                              }`}
                            >
                              {tpl.active ? "Active" : "Paused"}
                            </span>
                          }
                          checked={Boolean(tpl.active)}
                          onChange={(checked) => {
                            const next = [...settings.sms_templates];
                            next[idx] = { ...tpl, active: checked };
                            setSettings({ ...settings, sms_templates: next });
                          }}
                        />

                        <div className="space-y-3">
                          <label className="block text-xs font-semibold text-slate-700">
                            DLT Template ID
                            <input
                              value={tpl.dlt_template_id}
                              onChange={(e) => {
                                const next = [...settings.sms_templates];
                                next[idx] = { ...tpl, dlt_template_id: e.target.value };
                                setSettings({ ...settings, sms_templates: next });
                              }}
                              placeholder="e.g. 1207168900011223344"
                              className="num mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 font-mono text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                            />
                          </label>

                          <label className="block text-xs font-semibold text-slate-700">
                            <div className="flex items-center justify-between">
                              <span>SMS Content</span>
                              <span className="font-mono text-[11px] font-medium text-slate-400">
                                {tpl.content.length} chars · {varMatches.length} variable{varMatches.length === 1 ? "" : "s"}
                              </span>
                            </div>
                            <textarea
                              rows={3}
                              value={tpl.content}
                              onChange={(e) => {
                                const next = [...settings.sms_templates];
                                next[idx] = { ...tpl, content: e.target.value };
                                setSettings({ ...settings, sms_templates: next });
                              }}
                              className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-[13px] leading-relaxed text-slate-900 focus:border-accent focus:outline-none"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <p className="text-xs text-slate-500">
                  Approved DLT placeholders follow <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">{`{{#var#}}`}</code> format.
                </p>
                <button
                  type="button"
                  disabled={saveDisabled}
                  onClick={() => void saveSettings(settings, "SMS templates")}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>Save SMS Templates</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* ====================================================================
       * 5. WHATSAPP SETTINGS (mode === "whatsapp-settings")
       * ==================================================================== */}
      {mode === "whatsapp-settings" ? (
        <div className="space-y-6 pb-8">
          <AdminPageHeader
            icon={MessageSquare}
            iconClass="bg-emerald-600 text-white"
            title="WhatsApp Business Cloud API"
            subtitle="Connect official Meta WhatsApp Cloud API credentials for automated digital POS receipts and customer loyalty messages."
            pills={
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                  settings.whatsapp.enabled && settings.whatsapp.access_token
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {settings.whatsapp.enabled && settings.whatsapp.access_token
                  ? "WhatsApp credentials saved"
                  : "WhatsApp not connected"}
              </span>
            }
          />

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-3">
                  Meta WABA Credentials
                </h2>

                <SettingsToggleRow
                  title="Enable WhatsApp Integration"
                  description="Activate official Meta WhatsApp Cloud API delivery for platform notifications, digital receipts, and alerts."
                  badge={
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        settings.whatsapp.enabled
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "bg-surface-muted text-muted"
                      }`}
                    >
                      {settings.whatsapp.enabled ? "Enabled" : "Disabled"}
                    </span>
                  }
                  checked={Boolean(settings.whatsapp.enabled)}
                  onChange={(checked) =>
                    setSettings({
                      ...settings,
                      whatsapp: { ...settings.whatsapp, enabled: checked },
                    })
                  }
                />

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      WhatsApp Phone Number ID
                    </label>
                    <input
                      value={settings.whatsapp.phone_number_id}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          whatsapp: { ...settings.whatsapp, phone_number_id: e.target.value },
                        })
                      }
                      placeholder="e.g. 109823471293841"
                      className="num mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      WhatsApp Business Account ID (WABA ID)
                    </label>
                    <input
                      value={settings.whatsapp.business_account_id}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          whatsapp: { ...settings.whatsapp, business_account_id: e.target.value },
                        })
                      }
                      placeholder="e.g. 998127364518273"
                      className="num mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Permanent System User Access Token
                    </label>
                    <input
                      type="password"
                      value={settings.whatsapp.access_token}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          whatsapp: { ...settings.whatsapp, access_token: e.target.value },
                        })
                      }
                      placeholder="EAAGm0PX4ZCpsBA..."
                      className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] font-mono text-slate-900 focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Webhook Callback URL
                    </label>
                    <input
                      readOnly
                      value={`${typeof window !== "undefined" ? window.location.origin : resolveBrandOrigin(DEFAULT_BRAND_CONFIG)}/api/v1/webhooks/whatsapp`}
                      className="mt-1 h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-[13px] font-mono text-slate-700"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Webhook Verify Token
                    </label>
                    <input
                      value={settings.whatsapp.verify_token ?? "selfx_wa_verify_prod_token"}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          whatsapp: { ...settings.whatsapp, verify_token: e.target.value },
                        })
                      }
                      className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] font-mono text-slate-900 focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={saveDisabled}
                    onClick={() => void saveSettings(settings, "WhatsApp API settings")}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer shadow-xs"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>Save WhatsApp Settings</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Test WhatsApp Box */}
            <div className="space-y-6">
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs space-y-4">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                  <MessageSquare className="h-4 w-4 text-emerald-600" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Send Test WhatsApp Message
                  </h3>
                </div>

                <p className="text-xs text-slate-500">
                  Send a test template message to confirm that your Phone Number ID and Access Token are authorized on Meta Business Manager.
                </p>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Recipient Phone Number (With Country Code)
                  </label>
                  <input
                    type="tel"
                    value={testWaPhone}
                    onChange={(e) => setTestWaPhone(e.target.value)}
                    placeholder="+919876543210"
                    className="mt-1 h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px] text-slate-900 focus:border-accent focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  disabled={testingWa || !testWaPhone}
                  onClick={async () => {
                    setTestingWa(true);
                    try {
                      const res = await api<{ data: { message: string } }>("/api/v1/platform/whatsapp/test", {
                        method: "POST",
                        body: JSON.stringify({ phone: testWaPhone }),
                      });
                      notify.success(res.data.message);
                    } catch (err: any) {
                      notify.error(err?.message || "WhatsApp dispatch test failed.");
                    } finally {
                      setTestingWa(false);
                    }
                  }}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Send className={`h-3.5 w-3.5 ${testingWa ? "animate-pulse" : ""}`} />
                  <span>{testingWa ? "Dispatching..." : "Send WhatsApp Test"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ============================================================================
 * 7. DATABASE BACKUPS & DISASTER RECOVERY (/backups)
 * ========================================================================== */
type BackupItem = {
  filename: string;
  engine?: string;
  compatible?: boolean;
  is_safety_backup?: boolean;
  size_bytes: number;
  size_human?: string;
  size_formatted?: string;
  created_at: string;
  checksum?: string | null;
  checksum_verified?: boolean;
};

type BackupScheduleConfig = {
  time_ist: string;
  retention_days: number;
  enabled: boolean;
  updated_at?: string | null;
};

type BackupsResponse = {
  backups: BackupItem[];
  total_count: number;
  database_driver: string;
  auto_retention_days?: number;
  retention_days?: number;
  schedule_time_ist?: string;
  schedule_enabled?: boolean;
  backup_disk?: string;
  rpo_hours?: number;
  last_backup_at?: string | null;
  sla_healthy?: boolean;
  schedule?: BackupScheduleConfig;
};

type BackupVerifyResult = {
  filename: string;
  engine: string;
  verified: boolean;
  checksum: string;
  checksum_match: boolean | null;
  sidecar_present: boolean;
  integrity_ok: boolean;
  table_count: number;
  details: string;
  verified_at: string;
};

function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function formatDbEngineLabel(driver?: string | null): string {
  const d = (driver || "").trim().toLowerCase();
  if (d === "pgsql" || d === "postgres" || d === "postgresql") return "PostgreSQL 16";
  if (d === "sqlite") return "SQLite";
  if (d === "mysql") return "MySQL";
  return driver ? driver.toUpperCase() : "Unknown";
}

function BackupsSection() {
  const [data, setData] = useState<BackupsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupItem | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<BackupItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);
  const [verifyingName, setVerifyingName] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, BackupVerifyResult>>({});
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [backupSearch, setBackupSearch] = useState("");
  const [copiedChecksum, setCopiedChecksum] = useState<string | null>(null);

  // Schedule & retention state
  const [scheduleTimeIst, setScheduleTimeIst] = useState("02:30");
  const [retentionDays, setRetentionDays] = useState(30);
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [scheduleUpdatedAt, setScheduleUpdatedAt] = useState<string | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);

  const loadBackups = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [backupsRes, scheduleRes] = await Promise.all([
        api<{ data: BackupsResponse }>("/api/v1/platform/backups"),
        api<{ data: BackupScheduleConfig }>("/api/v1/platform/backups/schedule").catch(() => null),
      ]);
      const payload = backupsRes.data;
      setData(payload);
      const sched = scheduleRes?.data ?? payload?.schedule;
      if (sched) {
        if (sched.time_ist) setScheduleTimeIst(sched.time_ist);
        if (typeof sched.retention_days === "number") setRetentionDays(sched.retention_days);
        if (typeof sched.enabled === "boolean") setScheduleEnabled(sched.enabled);
        setScheduleUpdatedAt(sched.updated_at ?? null);
      } else {
        if (payload?.schedule_time_ist) setScheduleTimeIst(payload.schedule_time_ist);
        if (payload?.retention_days ?? payload?.auto_retention_days) {
          setRetentionDays(payload.retention_days ?? payload.auto_retention_days ?? 30);
        }
        if (typeof payload?.schedule_enabled === "boolean") setScheduleEnabled(payload.schedule_enabled);
      }
    } catch (e: unknown) {
      setLoadError(extractApiError(e, "Failed to load platform backups."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  async function handleCreateBackup() {
    setBackingUp(true);
    try {
      await warmCsrf();
      const res = await api<{ data: { message: string } }>("/api/v1/platform/backups", {
        method: "POST",
      });
      notify.success(res.data?.message || "Database snapshot created successfully.");
      await loadBackups();
    } catch (e: unknown) {
      notify.error(extractApiError(e, "Failed to create database snapshot.").message);
    } finally {
      setBackingUp(false);
    }
  }

  async function handleSaveSchedule(e: FormEvent) {
    e.preventDefault();
    const clampedRetention = Math.max(1, Math.min(365, Math.round(Number(retentionDays) || 30)));
    setSavingSchedule(true);
    try {
      await warmCsrf();
      const res = await api<{ data: BackupScheduleConfig }>("/api/v1/platform/backups/schedule", {
        method: "PUT",
        body: JSON.stringify({
          time_ist: scheduleTimeIst || "02:30",
          retention_days: clampedRetention,
          enabled: scheduleEnabled,
        }),
      });
      if (res.data) {
        setScheduleTimeIst(res.data.time_ist);
        setRetentionDays(res.data.retention_days);
        setScheduleEnabled(res.data.enabled);
        setScheduleUpdatedAt(res.data.updated_at ?? null);
      }
      notify.success("Backup schedule and retention policy saved.");
      await loadBackups();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Failed to update backup schedule.").message);
    } finally {
      setSavingSchedule(false);
    }
  }

  async function handleVerifyBackup(b: BackupItem) {
    setVerifyingName(b.filename);
    try {
      await warmCsrf();
      const res = await api<{ data: BackupVerifyResult }>(
        `/api/v1/platform/backups/${encodeURIComponent(b.filename)}/verify`,
        { method: "POST" },
      );
      if (res.data) {
        const result = res.data;
        setVerifyResults((prev) => ({ ...prev, [b.filename]: result }));
        setData((prev) =>
          prev
            ? {
                ...prev,
                backups: prev.backups.map((item) =>
                  item.filename === b.filename
                    ? { ...item, checksum: result.checksum || item.checksum, checksum_verified: result.verified }
                    : item,
                ),
              }
            : prev,
        );
        if (result.verified) {
          notify.success(`Verified ${b.filename}: ${result.table_count} table(s) validated.`);
        } else {
          notify.error(`Verification failed for ${b.filename}: ${result.details}`);
        }
      }
    } catch (err: unknown) {
      notify.error(extractApiError(err, `Failed to verify ${b.filename}.`).message);
    } finally {
      setVerifyingName(null);
    }
  }

  async function handleDownloadBackup(b: BackupItem) {
    setDownloadingName(b.filename);
    try {
      const response = await fetch(
        `/api/v1/platform/backups/download/${encodeURIComponent(b.filename)}`,
        {
          method: "GET",
          credentials: "include",
          headers: { Accept: "application/octet-stream, application/json" },
        },
      );
      if (!response.ok) {
        let msg = `Download failed with status ${response.status}.`;
        try {
          const errJson = (await response.json()) as { error?: { message?: string }; message?: string };
          msg = errJson?.error?.message || errJson?.message || msg;
        } catch {
          // ignore non-JSON body
        }
        throw new Error(msg);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = b.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify.success(`Downloaded ${b.filename}.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to download snapshot.";
      notify.error(msg);
    } finally {
      setDownloadingName(null);
    }
  }

  async function handleDeleteBackup() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await warmCsrf();
      const qs = deleteTarget.is_safety_backup ? "?confirm_safety_delete=true" : "";
      await api(`/api/v1/platform/backups/${encodeURIComponent(deleteTarget.filename)}${qs}`, {
        method: "DELETE",
      });
      notify.success(`Deleted snapshot ${deleteTarget.filename}.`);
      setDeleteTarget(null);
      await loadBackups();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Failed to delete snapshot.").message);
    } finally {
      setDeleting(false);
    }
  }

  async function handleRestore() {
    if (!restoreTarget || confirmText !== "RESTORE") return;
    setRestoring(true);
    try {
      await warmCsrf();
      await api("/api/v1/platform/backups/restore", {
        method: "POST",
        body: JSON.stringify({ filename: restoreTarget.filename }),
      });
      notify.success(`Database successfully restored from snapshot ${restoreTarget.filename}.`);
      setRestoreTarget(null);
      setConfirmText("");
      await loadBackups();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Database restore failed.").message);
    } finally {
      setRestoring(false);
    }
  }

  const backups = data?.backups ?? [];
  const latestFilename = backups.find((b) => !b.is_safety_backup)?.filename ?? backups[0]?.filename;
  const totalBytes = backups.reduce((sum, b) => sum + (Number(b.size_bytes) || 0), 0);
  const activeEngineLabel = formatDbEngineLabel(data?.database_driver);
  const rpoHours = data?.rpo_hours ?? 26;
  const slaHealthy = Boolean(data?.sla_healthy);
  const hasLastBackup = Boolean(data?.last_backup_at);

  const filteredBackups = backups.filter((b) => {
    const q = backupSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (b.filename || "").toLowerCase().includes(q) ||
      (b.checksum || "").toLowerCase().includes(q) ||
      (b.engine || "").toLowerCase().includes(q)
    );
  });

  function copyChecksum(checksum: string) {
    if (!checksum) return;
    void navigator.clipboard.writeText(checksum);
    setCopiedChecksum(checksum);
    setTimeout(() => setCopiedChecksum(null), 2000);
  }

  return (
    <div className="space-y-6 pb-8">
      {/* Honest KPI & SLA Header */}
      <AdminPageHeader
        icon={Database}
        iconClass="bg-indigo-600 text-white"
        title="Database backups & disaster recovery"
        subtitle="Point-in-time database snapshots with SHA-256 verification, IST daily scheduling, engine compatibility guards, and safe rollback."
        pills={
          <>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                slaHealthy
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : hasLastBackup
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${
                  slaHealthy ? "bg-emerald-500" : hasLastBackup ? "bg-rose-500" : "bg-amber-500"
                }`}
              />
              {slaHealthy
                ? `SLA Healthy · RPO ≤ ${rpoHours}h`
                : hasLastBackup
                  ? `SLA Breach · RPO > ${rpoHours}h`
                  : `No Backup Recorded · RPO ${rpoHours}h`}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
              <HardDrive className="h-3.5 w-3.5 text-slate-500" />
              {activeEngineLabel}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
              <CalendarClock className="h-3.5 w-3.5 text-accent" />
              {scheduleEnabled
                ? `${scheduleTimeIst} IST daily · ${retentionDays}d retention`
                : `Schedule paused · ${retentionDays}d retention`}
            </span>
          </>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadBackups()}
              disabled={loading}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              disabled={backingUp}
              onClick={() => void handleCreateBackup()}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13.5px] font-semibold text-accent-ink shadow-sm hover:opacity-95 disabled:opacity-50"
            >
              <Database className="h-4 w-4" />
              <span>{backingUp ? "Capturing snapshot..." : "Create snapshot"}</span>
            </button>
          </>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load platform backups"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadBackups()}
          retrying={loading}
        />
      ) : null}

      {/* 4 Honest Telemetry KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AdminStatTile
          icon={Clock}
          iconClass={slaHealthy ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600"}
          label="Last backup (IST)"
          value={data?.last_backup_at ? formatRelativeIST(data.last_backup_at) : "Never"}
          hint={
            data?.last_backup_at
              ? formatDateTimeIST(data.last_backup_at, { showTzSuffix: true })
              : "No db_backup_* snapshot captured yet"
          }
        />
        <AdminStatTile
          icon={ShieldCheck}
          iconClass={slaHealthy ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"}
          label={`RPO SLA (${rpoHours}h)`}
          value={slaHealthy ? "Healthy" : hasLastBackup ? "Overdue" : "Pending"}
          hint={
            data?.last_backup_at
              ? `Latest archive: ${formatDateTimeIST(data.last_backup_at, { showTzSuffix: true })}`
              : `Target recovery point objective: ≤ ${rpoHours} hours`
          }
        />
        <AdminStatTile
          icon={Server}
          iconClass="bg-indigo-50 text-indigo-600"
          label="Active DB engine"
          value={activeEngineLabel}
          hint={`Storage disk: ${(data?.backup_disk ?? "local").toUpperCase()}`}
        />
        <AdminStatTile
          icon={HardDrive}
          iconClass="bg-orange-50 text-accent"
          label={`Storage (${data?.total_count ?? 0} files)`}
          value={formatBytesHuman(totalBytes)}
          hint={`${data?.total_count ?? 0} snapshot archive(s) on ${data?.backup_disk ?? "local"} disk`}
        />
      </div>

      {/* Backup Schedule & Retention Configuration Card */}
      <form
        onSubmit={(e) => void handleSaveSchedule(e)}
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <CalendarClock className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Automated Backup Schedule &amp; Retention</h2>
              <p className="text-xs text-slate-500">
                Runs daily via Laravel scheduler in Asia/Kolkata (IST) and automatically prunes archives past retention.
              </p>
            </div>
          </div>
          {scheduleUpdatedAt ? (
            <span className="text-[11px] text-slate-400">
              Updated {formatDateTimeIST(scheduleUpdatedAt, { showTzSuffix: true })}
            </span>
          ) : null}
        </div>

        <div className="grid gap-4 md:grid-cols-3 items-end">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Daily Backup Time (IST)
            </label>
            <TimePicker
              value={scheduleTimeIst}
              onChange={(hhmm) => setScheduleTimeIst(hhmm)}
              placeholder="Select IST time"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Retention Period (Days)
              <input
                type="number"
                min={1}
                max={365}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Number(e.target.value))}
                className="mt-1.5 h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-900 outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSchedule}
              className="inline-flex h-10 w-full md:w-auto cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingSchedule ? "Saving Schedule..." : "Save Schedule"}</span>
            </button>
          </div>
        </div>

        <SettingsToggleRow
          title="Enable Automated Daily Snapshots"
          description={`Automatically run db:backup at ${scheduleTimeIst} IST every day and prune archives older than ${retentionDays} day(s).`}
          checked={scheduleEnabled}
          onChange={setScheduleEnabled}
        />
      </form>

      {/* Snapshots Archive Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-bold text-slate-900">Database Snapshots Archive</h2>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
              {filteredBackups.length} archive{filteredBackups.length === 1 ? "" : "s"}
            </span>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={backupSearch}
              onChange={(e) => setBackupSearch(e.target.value)}
              placeholder="Search filename, engine, checksum..."
              className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-[13px] text-slate-900 outline-none focus:border-accent focus:bg-white"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="px-5 py-3">Snapshot &amp; Engine</th>
                <th className="px-4 py-3">Size</th>
                <th className="px-4 py-3">Created (IST)</th>
                <th className="px-4 py-3">SHA-256 Checksum</th>
                <th className="px-4 py-3">Integrity</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredBackups.map((b) => {
                const isLatest = b.filename === latestFilename;
                const safeChecksum = b.checksum || "";
                const compatible = b.compatible !== false;
                const verifyInfo = verifyResults[b.filename];
                const isVerifying = verifyingName === b.filename;
                const isDownloading = downloadingName === b.filename;
                const sizeLabel = b.size_human || b.size_formatted || formatBytesHuman(b.size_bytes);
                return (
                  <tr key={b.filename} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                            compatible ? "bg-slate-100 text-slate-600" : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          <HardDrive className="h-4 w-4" />
                        </span>
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold text-slate-900">{b.filename}</span>
                            {isLatest ? (
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                Latest
                              </span>
                            ) : null}
                            {b.is_safety_backup ? (
                              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                                Pre-Restore Safety
                              </span>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {formatDbEngineLabel(b.engine)}
                            </span>
                            {!compatible ? (
                              <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                Engine mismatch ({formatDbEngineLabel(b.engine)} ≠ {activeEngineLabel})
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="num px-4 py-3.5 font-semibold text-slate-700 whitespace-nowrap">
                      {sizeLabel}
                    </td>

                    <td className="num px-4 py-3.5 text-slate-600 whitespace-nowrap">
                      {formatDateTimeIST(b.created_at, { showTzSuffix: true })}
                    </td>

                    <td className="px-4 py-3.5">
                      {safeChecksum ? (
                        <button
                          type="button"
                          onClick={() => copyChecksum(safeChecksum)}
                          title={safeChecksum}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-600 hover:bg-slate-100"
                        >
                          <span>{safeChecksum.slice(0, 16)}…</span>
                          {copiedChecksum === safeChecksum ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      ) : (
                        <span
                          title="Archives larger than 50 MB defer SHA-256 hashing until Verify is run."
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 font-mono text-[11px] text-amber-800"
                        >
                          Pending (&gt;50 MB)
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3.5">
                      {verifyInfo ? (
                        <div className="space-y-0.5">
                          <span
                            title={verifyInfo.details}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              verifyInfo.verified
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : "border-rose-200 bg-rose-50 text-rose-700"
                            }`}
                          >
                            {verifyInfo.verified ? (
                              <ShieldCheck className="h-3 w-3" />
                            ) : (
                              <AlertTriangle className="h-3 w-3" />
                            )}
                            {verifyInfo.verified
                              ? `Verified · ${verifyInfo.table_count} tables`
                              : "Integrity Failed"}
                          </span>
                          <p className="max-w-[200px] truncate text-[10.5px] text-slate-500" title={verifyInfo.details}>
                            {verifyInfo.details}
                          </p>
                        </div>
                      ) : b.checksum_verified ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          <ShieldCheck className="h-3 w-3" />
                          SHA-256 Ready
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                          <AlertCircle className="h-3 w-3" />
                          Unverified
                        </span>
                      )}
                    </td>

                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={isVerifying}
                          onClick={() => void handleVerifyBackup(b)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <ShieldCheck className={`h-3.5 w-3.5 text-emerald-600 ${isVerifying ? "animate-pulse" : ""}`} />
                          <span>{isVerifying ? "Verifying..." : "Verify"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => void handleDownloadBackup(b)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Download className={`h-3.5 w-3.5 ${isDownloading ? "animate-bounce" : ""}`} />
                          <span>{isDownloading ? "Downloading..." : "Download"}</span>
                        </button>
                        <button
                          type="button"
                          disabled={!compatible}
                          title={
                            compatible
                              ? "Restore database to this snapshot"
                              : `Cannot restore ${formatDbEngineLabel(b.engine)} snapshot onto ${activeEngineLabel}`
                          }
                          onClick={() => setRestoreTarget(b)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(b)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredBackups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-xs text-slate-400">
                    {backups.length === 0
                      ? 'No database snapshots captured yet. Click "Create snapshot" above to capture the first backup.'
                      : "No database snapshots match your search query."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {/* Guarded Restore Confirmation Modal */}
      <Modal
        open={Boolean(restoreTarget)}
        onClose={() => {
          if (!restoring) {
            setRestoreTarget(null);
            setConfirmText("");
          }
        }}
        title="Confirm Database Rollback"
        description="Destructive point-in-time recovery operation"
        tone="danger"
        icon={<AlertTriangle className="h-5 w-5" />}
        size="md"
        footer={
          <>
            <button
              type="button"
              disabled={restoring}
              onClick={() => {
                setRestoreTarget(null);
                setConfirmText("");
              }}
              className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={confirmText !== "RESTORE" || restoring}
              onClick={() => void handleRestore()}
              className="h-9 cursor-pointer rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {restoring ? "Restoring Database..." : "Proceed with Restore"}
            </button>
          </>
        }
      >
        {restoreTarget ? (
          <div className="space-y-4 text-xs">
            <p className="text-muted leading-relaxed">
              You are about to restore the live{" "}
              <strong className="text-ink">{activeEngineLabel}</strong> database to snapshot{" "}
              <strong className="font-mono text-ink">{restoreTarget.filename}</strong>.
            </p>
            <div className="rounded-xl border border-rose-200 bg-rose-50/75 p-3 text-rose-800 space-y-1">
              <p className="font-semibold">All writes after this point will be replaced</p>
              <p>
                Every order, invoice, payment, and stock change created after{" "}
                <strong>{formatDateTimeIST(restoreTarget.created_at, { showTzSuffix: true })}</strong> will be overwritten.
              </p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 p-3 text-emerald-800 space-y-1">
              <p className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-3.5 w-3.5" />
                Automatic Pre-Restore Safety Snapshot
              </p>
              <p>
                Before restoring, the server automatically captures a{" "}
                <code className="rounded bg-emerald-100 px-1 py-0.5 font-mono text-[11px]">
                  pre_restore_safety_*.dump
                </code>{" "}
                safety archive of the current live database so you can roll forward if needed.
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink">
                Type <span className="font-mono text-rose-600">RESTORE</span> to confirm:
                <input
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="RESTORE"
                  className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-rose-500"
                />
              </label>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Delete Snapshot Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title="Delete Backup Snapshot"
        description={deleteTarget?.filename}
        tone="danger"
        icon={<Trash2 className="h-5 w-5" />}
        size="sm"
        footer={
          <>
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleDeleteBackup()}
              className="h-9 cursor-pointer rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {deleting ? "Deleting..." : "Delete Snapshot"}
            </button>
          </>
        }
      >
        {deleteTarget ? (
          <div className="space-y-3 text-xs text-muted">
            <p>
              Permanently remove archive{" "}
              <strong className="font-mono text-ink">{deleteTarget.filename}</strong> (
              {deleteTarget.size_human || deleteTarget.size_formatted || formatBytesHuman(deleteTarget.size_bytes)}) and its SHA-256 sidecar?
            </p>
            {deleteTarget.is_safety_backup ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
                <p className="font-semibold">Protected Pre-Restore Safety Backup</p>
                <p className="mt-0.5">
                  This archive was automatically created prior to a rollback. Deleting it removes your emergency rollback point.
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

/* ============================================================================
 * 8. BACKGROUND QUEUE ARCHITECTURE & MONITORING (/queue-monitoring)
 * ========================================================================== */
type QueueChannelMetric = {
  queue: string;
  pending: number;
  reserved: number;
  delayed: number;
  total: number;
  failed: number;
  oldest_pending_age_seconds: number | null;
};

type FailedJobItem = {
  id: string | number;
  uuid: string;
  queue: string;
  connection?: string;
  job_class?: string;
  summary?: string;
  short_error: string;
  exception_full?: string;
  payload_pretty?: string;
  failed_at: string;
};

type JobBatchItem = {
  id: string;
  name: string;
  total_jobs: number;
  pending_jobs: number;
  failed_jobs: number;
  progress_percent: number;
  created_at?: string | null;
  finished_at?: string | null;
  cancelled_at?: string | null;
};

type JobBatchesSummary = {
  total: number;
  active: number;
  failed: number;
  recent: JobBatchItem[];
};

type ScheduledTaskItem = {
  command: string;
  cadence: string;
  schedule_ist: string;
  queue: string;
  description: string;
};

type QueueStatus = {
  connection?: string;
  driver: string;
  status: string;
  worker_status?: "healthy" | "degraded" | "idle" | "offline" | string;
  worker_status_reason?: string;
  last_heartbeat_at?: string | null;
  oldest_job_age_seconds?: number | null;
  pending_jobs: number;
  ready_jobs?: number;
  reserved_jobs?: number;
  delayed_jobs?: number;
  failed_jobs: number;
  queues?: QueueChannelMetric[];
  recent_failed: FailedJobItem[];
  job_batches?: JobBatchesSummary;
  scheduled_tasks?: ScheduledTaskItem[];
  redis_error?: string | null;
  recommended_worker: string;
  supervisor_conf_path: string;
  systemd_service_path: string;
  checked_at?: string;
};

const RECOMMENDED_WORKER_CMD =
  "php /var/www/retail/backend/artisan queue:work --queue=notifications,default --sleep=3 --tries=3 --timeout=90";

const SUPERVISOR_CONF_TEMPLATE = `[program:selfx-queue-worker]
process_name=%(program_name)s_%(process_num)02d
command=php /var/www/retail/backend/artisan queue:work --queue=notifications,default --sleep=3 --tries=3 --timeout=90
autostart=true
autorestart=true
numprocs=4
redirect_stderr=true
stdout_logfile=/var/log/supervisor/selfx-queue.log`;

const SYSTEMD_SERVICE_TEMPLATE = `[Unit]
Description=Retail Platform Background Job Worker
After=network.target

[Service]
Type=simple
User=www-data
Restart=always
ExecStart=/usr/bin/php /var/www/retail/backend/artisan queue:work --queue=notifications,default --sleep=3 --tries=3 --timeout=90
StandardOutput=journal

[Install]
WantedBy=multi-user.target`;

function formatAgeSeconds(sec?: number | null): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—";
  if (sec < 60) return `${Math.max(0, Math.round(sec))}s`;
  const mins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (mins < 60) return `${mins}m ${remSec}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function shortJobClassName(jobClass?: string): string {
  if (!jobClass) return "UnknownJob";
  const parts = jobClass.split("\\");
  return parts[parts.length - 1] || jobClass;
}

function QueueMonitoringSection() {
  const [status, setStatus] = useState<QueueStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [actionInProgress, setActionInProgress] = useState(false);
  const [busyJobUuid, setBusyJobUuid] = useState<string | null>(null);
  const [jobSearch, setJobSearch] = useState("");
  const [queueFilter, setQueueFilter] = useState("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [inspectJob, setInspectJob] = useState<FailedJobItem | null>(null);
  const [deleteJobTarget, setDeleteJobTarget] = useState<FailedJobItem | null>(null);
  const [flushModalOpen, setFlushModalOpen] = useState(false);

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const res = await api<{ data: QueueStatus }>("/api/v1/platform/queue-status");
      setStatus(res.data);
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Failed to load queue monitoring telemetry."));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void loadStatus(true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadStatus]);

  async function handleRetryAll() {
    setActionInProgress(true);
    try {
      await warmCsrf();
      const res = await api<{ data: { message: string } }>("/api/v1/platform/queue/retry-all", {
        method: "POST",
      });
      notify.success(res.data?.message || "All failed jobs queued for retry.");
      await loadStatus();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Failed to re-queue failed jobs.").message);
    } finally {
      setActionInProgress(false);
    }
  }

  async function handleFlushConfirmed() {
    setActionInProgress(true);
    try {
      await warmCsrf();
      const res = await api<{ data: { message: string } }>("/api/v1/platform/queue/flush", {
        method: "POST",
      });
      notify.success(res.data?.message || "Failed jobs queue flushed.");
      setFlushModalOpen(false);
      setInspectJob(null);
      await loadStatus();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Failed to flush failed jobs queue.").message);
    } finally {
      setActionInProgress(false);
    }
  }

  async function handleRetryOne(job: FailedJobItem) {
    const idKey = job.uuid || String(job.id);
    setBusyJobUuid(idKey);
    try {
      await warmCsrf();
      const res = await api<{ data: { message: string } }>(
        `/api/v1/platform/queue/failed/${encodeURIComponent(idKey)}/retry`,
        { method: "POST" },
      );
      notify.success(res.data?.message || `Job ${shortJobClassName(job.job_class)} queued for retry.`);
      if (inspectJob?.uuid === job.uuid) setInspectJob(null);
      await loadStatus();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Failed to retry job.").message);
    } finally {
      setBusyJobUuid(null);
    }
  }

  async function handleDeleteOneConfirmed() {
    if (!deleteJobTarget) return;
    const idKey = deleteJobTarget.uuid || String(deleteJobTarget.id);
    setBusyJobUuid(idKey);
    try {
      await warmCsrf();
      const res = await api<{ data: { message: string } }>(
        `/api/v1/platform/queue/failed/${encodeURIComponent(idKey)}`,
        { method: "DELETE" },
      );
      notify.success(res.data?.message || "Failed job deleted.");
      if (inspectJob?.uuid === deleteJobTarget.uuid) setInspectJob(null);
      setDeleteJobTarget(null);
      await loadStatus();
    } catch (err: unknown) {
      notify.error(extractApiError(err, "Failed to delete failed job.").message);
    } finally {
      setBusyJobUuid(null);
    }
  }

  function copySnippet(key: string, value: string) {
    void navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  const workerState = (status?.worker_status ?? status?.status ?? "idle").toLowerCase();
  const workerBadgeStyles: Record<string, { pill: string; dot: string; label: string; banner: string; icon: string }> = {
    healthy: {
      pill: "border-emerald-200 bg-emerald-50 text-emerald-700",
      dot: "bg-emerald-500",
      label: "Healthy",
      banner: "border-emerald-200 bg-emerald-50/70 text-emerald-900",
      icon: "bg-emerald-50 text-emerald-600",
    },
    degraded: {
      pill: "border-amber-200 bg-amber-50 text-amber-800",
      dot: "bg-amber-500",
      label: "Degraded",
      banner: "border-amber-200 bg-amber-50/75 text-amber-900",
      icon: "bg-amber-50 text-amber-600",
    },
    offline: {
      pill: "border-rose-200 bg-rose-50 text-rose-700",
      dot: "bg-rose-500",
      label: "Offline",
      banner: "border-rose-200 bg-rose-50/75 text-rose-900",
      icon: "bg-rose-50 text-rose-600",
    },
    idle: {
      pill: "border-slate-200 bg-slate-100 text-slate-700",
      dot: "bg-slate-400",
      label: "Idle",
      banner: "border-slate-200 bg-slate-50 text-slate-800",
      icon: "bg-slate-100 text-slate-600",
    },
  };
  const ws = workerBadgeStyles[workerState] ?? workerBadgeStyles.idle;

  const realQueues = status?.queues ?? [];
  const failedList = status?.recent_failed ?? [];
  const queueFilterOptions = Array.from(
    new Set([...realQueues.map((q) => q.queue), ...failedList.map((j) => j.queue)]),
  );

  const filteredFailed = failedList.filter((j) => {
    if (queueFilter !== "all" && j.queue !== queueFilter) return false;
    const q = jobSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(j.id).toLowerCase().includes(q) ||
      (j.uuid || "").toLowerCase().includes(q) ||
      (j.job_class || "").toLowerCase().includes(q) ||
      (j.queue || "").toLowerCase().includes(q) ||
      (j.summary || j.short_error || "").toLowerCase().includes(q)
    );
  });

  const batches = status?.job_batches ?? { total: 0, active: 0, failed: 0, recent: [] };
  const scheduledTasks = status?.scheduled_tasks ?? [];
  const workerCli = status?.recommended_worker || RECOMMENDED_WORKER_CMD;

  return (
    <div className="space-y-6 pb-8">
      {/* Honest Worker Health Header */}
      <AdminPageHeader
        icon={Cpu}
        iconClass="bg-indigo-600 text-white"
        title="Queue & background workers"
        subtitle="Real-time worker heartbeat telemetry, live queue depths, dead-letter inspection, batch progress, and IST scheduled jobs."
        pills={
          <>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${ws.pill}`}>
              <span className={`size-1.5 rounded-full ${ws.dot}`} />
              Worker: {ws.label}
            </span>
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
              Driver: {(status?.driver ?? "database").toUpperCase()}
            </span>
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
              {status?.pending_jobs ?? 0} pending · {status?.failed_jobs ?? 0} failed
            </span>
            {status?.checked_at ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-500">
                <Clock className="h-3 w-3" />
                Checked {formatTimeIST(status.checked_at, { showTzSuffix: true })}
              </span>
            ) : null}
          </>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-[13px] font-semibold transition ${
                autoRefresh
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Activity className={`h-4 w-4 ${autoRefresh ? "animate-pulse text-emerald-600" : "text-slate-500"}`} />
              <span>{autoRefresh ? "Auto-Refresh 15s: ON" : "Auto-Refresh 15s"}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loading}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            {status && status.failed_jobs > 0 ? (
              <>
                <button
                  type="button"
                  disabled={actionInProgress}
                  onClick={() => void handleRetryAll()}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-sm hover:opacity-95 disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>Retry all failed</span>
                </button>
                <button
                  type="button"
                  disabled={actionInProgress}
                  onClick={() => setFlushModalOpen(true)}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-[13px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Flush all failed</span>
                </button>
              </>
            ) : null}
          </>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load queue telemetry"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadStatus()}
          retrying={loading}
        />
      ) : null}

      {/* Honest Worker Health Reason & Redis Error Callout */}
      {status?.worker_status_reason ? (
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${ws.banner}`}>
          <div className="flex items-start gap-2.5">
            {workerState === "healthy" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : workerState === "offline" ? (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            )}
            <div>
              <p className="font-semibold">
                Worker Health: {ws.label}
              </p>
              <p className="mt-0.5 opacity-90">{status.worker_status_reason}</p>
            </div>
          </div>
          <div className="text-[11px] font-medium opacity-80">
            Last Heartbeat:{" "}
            <strong className="font-mono">
              {status.last_heartbeat_at
                ? formatDateTimeIST(status.last_heartbeat_at, { showTzSuffix: true })
                : "Not observed"}
            </strong>
          </div>
        </div>
      ) : null}

      {/* 4 Honest Telemetry Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AdminStatTile
          icon={Activity}
          iconClass={ws.icon}
          label="Worker health"
          value={ws.label}
          hint={
            status?.last_heartbeat_at
              ? `Heartbeat: ${formatDateTimeIST(status.last_heartbeat_at, { showTzSuffix: true })}`
              : "No recent worker heartbeat"
          }
        />
        <AdminStatTile
          icon={Server}
          iconClass="bg-indigo-50 text-indigo-600"
          label={`Driver (${status?.connection ?? "default"})`}
          value={(status?.driver ?? "database").toUpperCase()}
          hint="Active Laravel queue transport"
        />
        <AdminStatTile
          icon={Clock}
          iconClass={(status?.oldest_job_age_seconds ?? 0) >= 60 ? "bg-amber-50 text-amber-600" : "bg-slate-100 text-slate-600"}
          label={`Oldest age: ${formatAgeSeconds(status?.oldest_job_age_seconds)}`}
          value={status?.pending_jobs ?? 0}
          hint={`Ready: ${status?.ready_jobs ?? 0} · Reserved: ${status?.reserved_jobs ?? 0} · Delayed: ${status?.delayed_jobs ?? 0}`}
        />
        <AdminStatTile
          icon={AlertCircle}
          iconClass={status?.failed_jobs ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-600"}
          label="Failed jobs"
          value={status?.failed_jobs ?? 0}
          hint="Dead-letter queue exceptions"
        />
      </div>

      {/* Real Queue Pipelines Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Active Queue Pipelines</h2>
            <p className="text-xs text-slate-500">
              Live depths directly inspected from the active {(status?.driver ?? "database").toUpperCase()} broker.
            </p>
          </div>
          <div className="flex items-center gap-2 max-w-full">
            <code className="truncate rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-700 max-w-md">
              {workerCli}
            </code>
            <button
              type="button"
              onClick={() => copySnippet("worker_cli", workerCli)}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copiedKey === "worker_cli" ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy CLI</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {realQueues.map((q) => {
            const hasFailures = q.failed > 0;
            const hasLag = (q.oldest_pending_age_seconds ?? 0) >= 60;
            return (
              <div
                key={q.queue}
                className="rounded-xl border border-slate-200/80 bg-slate-50/55 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-bold text-slate-900">{q.queue}</div>
                    <div className="text-[11px] text-slate-500">
                      {q.queue === "notifications"
                        ? "Push, SMS, WhatsApp & Email Dispatch"
                        : q.queue === "default"
                          ? "Core Jobs, Webhooks, Stock & Billing"
                          : "Custom Worker Queue"}
                    </div>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                      hasFailures
                        ? "border-rose-200 bg-rose-50 text-rose-700"
                        : hasLag
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        hasFailures ? "bg-rose-500" : hasLag ? "bg-amber-500" : "bg-emerald-500"
                      }`}
                    />
                    {hasFailures ? `${q.failed} failed` : hasLag ? "Lagging" : "Clear"}
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="rounded-lg border border-slate-200/70 bg-white px-2 py-1.5">
                    <div className="text-[10px] font-medium text-slate-400">Pending</div>
                    <div className="num text-xs font-bold text-slate-900">{q.pending}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200/70 bg-white px-2 py-1.5">
                    <div className="text-[10px] font-medium text-slate-400">Reserved</div>
                    <div className="num text-xs font-bold text-sky-700">{q.reserved}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200/70 bg-white px-2 py-1.5">
                    <div className="text-[10px] font-medium text-slate-400">Delayed</div>
                    <div className="num text-xs font-bold text-amber-700">{q.delayed}</div>
                  </div>
                  <div className="rounded-lg border border-slate-200/70 bg-white px-2 py-1.5">
                    <div className="text-[10px] font-medium text-slate-400">Failed</div>
                    <div className={`num text-xs font-bold ${q.failed > 0 ? "text-rose-600" : "text-slate-700"}`}>
                      {q.failed}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Oldest pending age</span>
                  <span className="font-mono font-semibold text-slate-700">
                    {formatAgeSeconds(q.oldest_pending_age_seconds)}
                  </span>
                </div>
              </div>
            );
          })}
          {realQueues.length === 0 && !loading ? (
            <div className="col-span-full rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400">
              No active queue metrics returned by backend.
            </div>
          ) : null}
        </div>
      </div>

      {/* Failed Jobs Inspector Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Failed Jobs Inspector &amp; Dead-Letter Queue</h2>
            <p className="text-[11px] text-slate-500">
              Inspect full stack traces &amp; scrubbed payloads, retry individual jobs, or remove unrecoverable failures.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-60">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={jobSearch}
                onChange={(e) => setJobSearch(e.target.value)}
                placeholder="Search class, UUID, queue, error..."
                className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-[13px] text-slate-900 outline-none focus:border-accent focus:bg-white"
              />
            </div>
            <select
              value={queueFilter}
              onChange={(e) => setQueueFilter(e.target.value)}
              className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-700 outline-none focus:border-accent"
            >
              <option value="all">All queues</option>
              {queueFilterOptions.map((q) => (
                <option key={q} value={q}>
                  {q}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="px-5 py-3">Job Class &amp; UUID</th>
                <th className="px-4 py-3">Queue</th>
                <th className="px-4 py-3">Failed At (IST)</th>
                <th className="px-4 py-3">Error Summary</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredFailed.map((j) => {
                const jobKey = j.uuid || String(j.id);
                const busy = busyJobUuid === jobKey;
                return (
                  <tr key={jobKey} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="font-mono font-semibold text-slate-900" title={j.job_class}>
                        {shortJobClassName(j.job_class)}
                      </div>
                      <div className="font-mono text-[10.5px] text-slate-400">{jobKey}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                        {j.queue}
                      </span>
                    </td>
                    <td className="num px-4 py-3.5 text-slate-600 whitespace-nowrap">
                      {formatDateTimeIST(j.failed_at, { showTzSuffix: true })}
                    </td>
                    <td
                      className="px-4 py-3.5 font-mono text-[11px] text-rose-600 max-w-sm truncate"
                      title={j.summary || j.short_error}
                    >
                      {j.summary || j.short_error}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectJob(j)}
                          className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3 w-3" />
                          <span>Inspect</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRetryOne(j)}
                          className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                        >
                          <RotateCcw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
                          <span>Retry</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setDeleteJobTarget(j)}
                          className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredFailed.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center text-xs text-slate-400">
                    <CheckCircle2 className="mx-auto mb-1.5 h-6 w-6 text-emerald-500" />
                    All asynchronous workers are clear. 0 failed jobs match your current view.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {/* Job Batches & Scheduled IST Maintenance Tasks */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Job Batches Panel */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Job Batches</h2>
              <p className="text-xs text-slate-500">Tracked Laravel batch pipelines and completion progress.</p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold">
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-slate-700">
                {batches.total} total
              </span>
              <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-sky-700">
                {batches.active} active
              </span>
              <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-rose-700">
                {batches.failed} failed
              </span>
            </div>
          </div>

          {batches.recent.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400">
              No job batches recorded yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {batches.recent.map((b) => (
                <div key={b.id} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 truncate">{b.name || b.id}</span>
                    <StatusBadge
                      status={
                        b.cancelled_at
                          ? "cancelled"
                          : b.failed_jobs > 0
                            ? "failed"
                            : b.finished_at
                              ? "completed"
                              : "processing"
                      }
                    />
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={`h-full rounded-full ${
                        b.failed_jobs > 0 ? "bg-rose-500" : "bg-accent"
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, b.progress_percent))}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      {b.progress_percent}% · {b.total_jobs - b.pending_jobs}/{b.total_jobs} jobs
                      {b.failed_jobs > 0 ? ` · ${b.failed_jobs} failed` : ""}
                    </span>
                    <span>
                      {b.created_at ? formatDateTimeIST(b.created_at, { showTzSuffix: true }) : "—"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Scheduled IST Maintenance Tasks Panel */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Scheduled IST Tasks</h2>
              <p className="text-xs text-slate-500">Recurring platform cron schedules executed in Asia/Kolkata (IST).</p>
            </div>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
              {scheduledTasks.length} jobs
            </span>
          </div>

          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {scheduledTasks.map((t) => (
              <div
                key={t.command}
                className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-900">{t.command}</span>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700">
                      {t.cadence}
                    </span>
                    <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                      {t.queue}
                    </span>
                  </div>
                </div>
                <p className="text-[11.5px] text-slate-500">{t.description}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Production Daemon Service Templates */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-bold text-slate-900">Production Daemon Service Templates</h2>
        </div>
        <p className="mt-0.5 text-xs text-slate-500">
          Dedicated queue workers prioritize <code className="font-mono">notifications</code> ahead of{" "}
          <code className="font-mono">default</code> without blocking HTTP threads.
        </p>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-slate-900 truncate">
                  {status?.supervisor_conf_path || "deploy/supervisor-queue.conf"}
                </span>
                <span className="rounded bg-slate-200/80 px-2 py-0.5 text-[10px] text-slate-700">Supervisor</span>
              </div>
              <button
                type="button"
                onClick={() => copySnippet("supervisor", SUPERVISOR_CONF_TEMPLATE)}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copiedKey === "supervisor" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy Config</span>
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-700 leading-relaxed">
              {SUPERVISOR_CONF_TEMPLATE}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-slate-900 truncate">
                  {status?.systemd_service_path || "deploy/selfx-queue.service"}
                </span>
                <span className="rounded bg-slate-200/80 px-2 py-0.5 text-[10px] text-slate-700">Systemd</span>
              </div>
              <button
                type="button"
                onClick={() => copySnippet("systemd", SYSTEMD_SERVICE_TEMPLATE)}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copiedKey === "systemd" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy Config</span>
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-700 leading-relaxed">
              {SYSTEMD_SERVICE_TEMPLATE}
            </pre>
          </div>
        </div>
      </div>

      {/* Inspect Failed Job Modal */}
      <Modal
        open={Boolean(inspectJob)}
        onClose={() => setInspectJob(null)}
        title={inspectJob ? shortJobClassName(inspectJob.job_class) : "Inspect Failed Job"}
        description={
          inspectJob
            ? `Queue: ${inspectJob.queue} · UUID: ${inspectJob.uuid || inspectJob.id} · Failed ${formatDateTimeIST(inspectJob.failed_at, { showTzSuffix: true })}`
            : undefined
        }
        tone="danger"
        icon={<AlertCircle className="h-5 w-5" />}
        size="xl"
        footer={
          inspectJob ? (
            <>
              <button
                type="button"
                onClick={() => setInspectJob(null)}
                className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted"
              >
                Close
              </button>
              <button
                type="button"
                disabled={busyJobUuid === (inspectJob.uuid || String(inspectJob.id))}
                onClick={() => setDeleteJobTarget(inspectJob)}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete Job</span>
              </button>
              <button
                type="button"
                disabled={busyJobUuid === (inspectJob.uuid || String(inspectJob.id))}
                onClick={() => void handleRetryOne(inspectJob)}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Retry Job Now</span>
              </button>
            </>
          ) : null
        }
      >
        {inspectJob ? (
          <div className="space-y-4 text-xs">
            <div className="grid gap-3 sm:grid-cols-3 rounded-xl border border-line bg-surface-muted/40 p-3">
              <div>
                <div className="text-[10.5px] font-semibold uppercase text-muted">Full Job Class</div>
                <div className="mt-0.5 break-all font-mono text-[11px] font-semibold text-ink">
                  {inspectJob.job_class || "UnknownJob"}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase text-muted">Connection / Queue</div>
                <div className="mt-0.5 font-mono text-[11px] font-semibold text-ink">
                  {inspectJob.connection || status?.connection || "default"} / {inspectJob.queue}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase text-muted">Failed At (IST)</div>
                <div className="mt-0.5 font-mono text-[11px] font-semibold text-ink">
                  {formatDateTimeIST(inspectJob.failed_at, { showTzSuffix: true })}
                </div>
              </div>
            </div>

            {/* Exception Stacktrace */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-ink">Full Exception Stacktrace</h3>
                <button
                  type="button"
                  onClick={() =>
                    copySnippet("inspect_exc", inspectJob.exception_full || inspectJob.short_error || "")
                  }
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                >
                  {copiedKey === "inspect_exc" ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy Trace</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-72 overflow-auto rounded-xl border border-rose-200/80 bg-rose-50/40 p-3 font-mono text-[11px] leading-relaxed text-rose-900 whitespace-pre-wrap break-words">
                {inspectJob.exception_full || inspectJob.short_error || "No stacktrace captured."}
              </pre>
            </div>

            {/* Scrubbed Payload JSON */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-ink">Scrubbed Job Payload (JSON)</h3>
                <button
                  type="button"
                  onClick={() => copySnippet("inspect_payload", inspectJob.payload_pretty || "{}")}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                >
                  {copiedKey === "inspect_payload" ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy Payload</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-64 overflow-auto rounded-xl border border-line bg-surface-muted/50 p-3 font-mono text-[11px] leading-relaxed text-ink">
                {inspectJob.payload_pretty || "{}"}
              </pre>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Single Failed Job Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteJobTarget)}
        onClose={() => {
          if (!busyJobUuid) setDeleteJobTarget(null);
        }}
        title="Delete Failed Job"
        description={deleteJobTarget ? shortJobClassName(deleteJobTarget.job_class) : undefined}
        tone="danger"
        icon={<Trash2 className="h-5 w-5" />}
        size="sm"
        footer={
          <>
            <button
              type="button"
              disabled={Boolean(busyJobUuid)}
              onClick={() => setDeleteJobTarget(null)}
              className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={Boolean(busyJobUuid)}
              onClick={() => void handleDeleteOneConfirmed()}
              className="h-9 cursor-pointer rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {busyJobUuid ? "Deleting..." : "Delete Failed Job"}
            </button>
          </>
        }
      >
        {deleteJobTarget ? (
          <p className="text-xs text-muted leading-relaxed">
            Permanently remove failed job{" "}
            <strong className="font-mono text-ink">{deleteJobTarget.uuid || deleteJobTarget.id}</strong> from the{" "}
            <strong className="font-mono text-ink">{deleteJobTarget.queue}</strong> dead-letter log? This action cannot be undone.
          </p>
        ) : null}
      </Modal>

      {/* Mandatory Confirmation Modal before Flush All Failed */}
      <Modal
        open={flushModalOpen}
        onClose={() => {
          if (!actionInProgress) setFlushModalOpen(false);
        }}
        title="Flush All Failed Jobs"
        description="Permanent dead-letter queue purge"
        tone="danger"
        icon={<ShieldAlert className="h-5 w-5" />}
        size="sm"
        footer={
          <>
            <button
              type="button"
              disabled={actionInProgress}
              onClick={() => setFlushModalOpen(false)}
              className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={actionInProgress}
              onClick={() => void handleFlushConfirmed()}
              className="h-9 cursor-pointer rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {actionInProgress ? "Flushing..." : `Flush ${status?.failed_jobs ?? 0} Failed Job(s)`}
            </button>
          </>
        }
      >
        <div className="space-y-2.5 text-xs text-muted">
          <p>
            Are you sure you want to permanently delete all{" "}
            <strong className="text-ink">{status?.failed_jobs ?? 0} failed job(s)</strong> across all queues?
          </p>
          <p className="rounded-xl border border-rose-200 bg-rose-50/75 p-3 font-medium text-rose-800">
            Flushed dead-letter entries and their exception traces cannot be recovered or retried afterward.
          </p>
        </div>
      </Modal>
    </div>
  );
}
