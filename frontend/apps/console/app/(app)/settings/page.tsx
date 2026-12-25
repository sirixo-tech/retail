"use client";

import {
  Button,
  HeaderKpiChips,
  InfoTooltip,
  PageHeader,
  StickySettingsSaveBar,
  confirmAction,
  notify,
  usePlatformLocalization,
} from "@selfx/ui";
import {
  ArrowRight,
  Banknote,
  Bell,
  Building2,
  Calculator,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Flame,
  FlaskConical,
  Gift,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Monitor,
  Palette,
  Percent,
  Printer,
  QrCode,
  Radio,
  Save,
  Scale,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Smartphone,
  Star,
  Store,
  Tag,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { OperatingProfilePanel } from "./operating-profile-panel";
import { PortalAuthSettingsPanel } from "./portal-auth-settings";
import { SupplierNotificationsPanel } from "./supplier-notifications-panel";
import { OrganizationSettingsWorkspace } from "../../../components/organization-settings-workspace";
import {
  type WeighingScaleConfig,
  defaultWeighingScaleConfig,
  getEan13PluLength,
  getPrimaryPrefix,
  loadWeighingScaleConfig,
  normalizeWeighingScaleConfig,
  saveWeighingScaleConfig,
} from "../../lib/weighing-scale";

import { HoursAvailabilityPanel } from "./hours-availability-panel";
import { INDIAN_GST_STATES, formatGstStateLabel } from "../../lib/indian-gst-states";

export type GatewayRow = {
  provider: string;
  status: string;
  mode: string;
  has_credentials: boolean;
  key_id?: string | null;
  config?: Record<string, unknown>;
};

type GatewayMeta = {
  provider: string;
  title: string;
  subtitle: string;
  badgeText: string;
  badgeBg: string;
  badgeColor: string;
  isPrepaid: boolean;
  modeLabel: string;
  fields: {
    name: string;
    label: string;
    placeholder: string;
    type?: "text" | "password" | "select" | "number";
    options?: string[];
    required?: boolean;
    helper?: string;
  }[];
  toggles: {
    name: string;
    label: string;
    defaultChecked: boolean;
  }[];
};

const GATEWAY_CATALOG: GatewayMeta[] = [
  {
    provider: "phonepe",
    title: "PhonePe",
    subtitle: "Dynamic UPI QR payments & UPI Intent checkout.",
    badgeText: "पे",
    badgeBg: "#5f259f",
    badgeColor: "#ffffff",
    isPrepaid: true,
    modeLabel: "Dynamic UPI & PG",
    fields: [
      {
        name: "key_id",
        label: "Merchant ID",
        placeholder: "Enter Merchant ID (MID)",
        required: true,
        helper: "Issued in your PhonePe Business Dashboard under Developer Settings.",
      },
      {
        name: "key_secret",
        label: "Salt key",
        placeholder: "Enter PhonePe Salt Key",
        type: "password",
        required: true,
        helper: "Encrypted with AES-256 before storage.",
      },
      {
        name: "salt_index",
        label: "Salt index",
        placeholder: "1",
        type: "number",
      },
      {
        name: "provider_id",
        label: "Provider ID (X-PROVIDER-ID)",
        placeholder: "Enter Provider ID (e.g. from PhonePe POS onboarding)",
        helper: "Required for PhonePe Mercury Dynamic UPI QR POS terminals.",
      },
      {
        name: "store_id",
        label: "Store ID (UPI DQR)",
        placeholder: "STORE01",
        helper: "Optional. PhonePe POS works with Merchant ID, salt key, salt index, and Provider ID. Add a Store ID only if PhonePe gave you one.",
      },
      {
        name: "terminal_id",
        label: "Terminal ID (UPI DQR)",
        placeholder: "TERM01",
        helper: "Optional. Leave blank unless PhonePe gave you a separate terminal id.",
      },
      {
        name: "upi_vpa",
        label: "UPI ID (optional fallback)",
        placeholder: "e.g. merchant@ybl",
        helper: "Optional fallback VPA if DQR service is unreachable.",
      },
      {
        name: "callback_url",
        label: "Webhook Callback URL",
        placeholder: "https://api.yourstore.com/api/v1/public/webhooks/phonepe",
      },
    ],
    toggles: [
      { name: "dynamic_qr", label: "Generate Dynamic UPI QR on POS & Online Checkout", defaultChecked: true },
      { name: "upi_intent", label: "Enable Mobile UPI Intent Flow (PhonePe / GPay / Paytm)", defaultChecked: true },
      { name: "auto_verify", label: "Auto-poll payment status every 3 seconds", defaultChecked: true },
    ],
  },
  {
    provider: "paytm",
    title: "Paytm",
    subtitle: "Dynamic UPI QR, Paytm Wallet, Postpaid & Cards.",
    badgeText: "paytm",
    badgeBg: "#002970",
    badgeColor: "#00baf2",
    isPrepaid: true,
    modeLabel: "UPI QR & Wallet",
    fields: [
      {
        name: "key_id",
        label: "Paytm Merchant ID (MID)",
        placeholder: "e.g.DIY12386817555501617",
        required: true,
      },
      {
        name: "key_secret",
        label: "Merchant Key",
        placeholder: "Enter 16/32-character Paytm Merchant Key",
        type: "password",
        required: true,
      },
      {
        name: "website",
        label: "Website Name",
        placeholder: "WEBSTAGING or DEFAULT",
        type: "select",
        options: ["WEBSTAGING", "DEFAULT", "APPSTAGING"],
      },
      {
        name: "industry_type",
        label: "Industry Type ID",
        placeholder: "Retail",
        type: "select",
        options: ["Retail", "Grocery", "ECommerce", "FoodAndBeverages"],
      },
      {
        name: "channel_id",
        label: "Channel ID",
        placeholder: "WEB",
        type: "select",
        options: ["WEB", "WAP", "POS"],
      },
      {
        name: "pos_tid",
        label: "Paytm Soundbox / EDC Terminal ID",
        placeholder: "PTM-SB-001",
      },
    ],
    toggles: [
      { name: "dynamic_qr", label: "Enable Dynamic QR Code on Checkout & Thermal Receipt", defaultChecked: true },
    ],
  },
  {
    provider: "razorpay",
    title: "Razorpay",
    subtitle: "Cards, UPI, Netbanking, Wallets & Pay Later.",
    badgeText: "RZP",
    badgeBg: "#072654",
    badgeColor: "#3395ff",
    isPrepaid: true,
    modeLabel: "Full-Stack Payment Gateway",
    fields: [
      {
        name: "key_id",
        label: "Razorpay Key ID",
        placeholder: "rzp_test_...",
        required: true,
        helper: "Starts with rzp_test_ for sandbox or rzp_live_ for production.",
      },
      {
        name: "key_secret",
        label: "Razorpay Key Secret",
        placeholder: "Enter Key Secret",
        type: "password",
        required: true,
      },
      {
        name: "webhook_secret",
        label: "Webhook Signing Secret",
        placeholder: "whsec_...",
        type: "password",
      },
      {
        name: "merchant_label",
        label: "Checkout Brand Name",
        placeholder: "Your store name",
      },
      {
        name: "theme_color",
        label: "Checkout Theme Color",
        placeholder: "#6366f1",
      },
      {
        name: "settlement_speed",
        label: "Settlement Mode",
        placeholder: "Standard T+2",
        type: "select",
        options: ["Standard (T+2)", "Instant Settlement", "Same-Day Settlement"],
      },
    ],
    toggles: [
      { name: "accept_upi", label: "Enable UPI & BharatQR on Razorpay Checkout", defaultChecked: true },
      { name: "accept_cards", label: "Enable Credit / Debit Cards & EMI", defaultChecked: true },
    ],
  },
  {
    provider: "stripe",
    title: "Stripe",
    subtitle: "Domestic & International Cards, Apple Pay, Google Pay & Link.",
    badgeText: "S",
    badgeBg: "#635bff",
    badgeColor: "#ffffff",
    isPrepaid: true,
    modeLabel: "Global Cards & Wallets",
    fields: [
      {
        name: "key_id",
        label: "Publishable Key",
        placeholder: "pk_test_51...",
        required: true,
      },
      {
        name: "key_secret",
        label: "Secret Key",
        placeholder: "sk_test_51...",
        type: "password",
        required: true,
      },
      {
        name: "webhook_secret",
        label: "Webhook Endpoint Secret",
        placeholder: "whsec_...",
        type: "password",
      },
      {
        name: "currency",
        label: "Settlement Currency",
        placeholder: "INR",
        type: "select",
        options: ["INR (₹)", "USD ($)", "EUR (€)", "GBP (£)", "AED (د.إ)"],
      },
      {
        name: "statement_descriptor",
        label: "Bank Statement Descriptor",
        placeholder: "ANNAPURNA STORE",
      },
      {
        name: "capture_method",
        label: "Capture Strategy",
        placeholder: "Automatic",
        type: "select",
        options: ["Automatic", "Manual (Authorize first)"],
      },
    ],
    toggles: [
      { name: "stripe_link", label: "Enable Stripe Link 1-click autofill", defaultChecked: true },
    ],
  },
  {
    provider: "cod",
    title: "Cash on Delivery (COD)",
    subtitle: "Collect cash or doorstep UPI when the delivery partner hands over the order.",
    badgeText: "₹",
    badgeBg: "#059669",
    badgeColor: "#ffffff",
    isPrepaid: false,
    modeLabel: "Doorstep Collection",
    fields: [
      {
        name: "min_order_rupees",
        label: "Minimum Order Amount for COD (₹)",
        placeholder: "99",
        type: "number",
      },
      {
        name: "max_order_rupees",
        label: "Maximum Order Amount for COD (₹)",
        placeholder: "5000",
        type: "number",
      },
      {
        name: "cod_fee_rupees",
        label: "COD Handling Fee (₹)",
        placeholder: "0",
        type: "number",
      },
      {
        name: "instructions",
        label: "Customer Checkout Instructions",
        placeholder: "Please keep exact change or scan rider UPI QR on delivery.",
      },
    ],
    toggles: [
      { name: "allow_doorstep_upi", label: "Allow customer to scan rider's UPI QR at doorstep", defaultChecked: true },
      { name: "require_otp", label: "Require delivery OTP verification before handover", defaultChecked: true },
    ],
  },
];

type TenantSettings = {
  businessName: string;
  tradeName: string;
  gstin: string;
  pan: string;
  cin: string;
  fssai: string;
  drugLicense: string;
  supportEmail: string;
  supportPhone: string;
  registeredAddress: string;
  stateCode: string;
  currency: string;
  timezone: string;
  fiscalYearStart: string;
  orderPrefix: string;
  invoicePrefix: string;
  posBillPrefix: string;
  onlineOrderPrefix: string;
  creditNotePrefix: string;
  purchaseOrderPrefix: string;
  defaultGstPercent: string;
  taxCalculationMethod: "Exclusive" | "Inclusive";
  isCompositionDealer: boolean;
  reverseChargeDefault: boolean;
  roundToRupee: boolean;
  enableEinvoice: boolean;
  ewayBillThresholdRupees: string;
  themeMode?: "light" | "dark";
  themeAccent?: string;
  supplierDeliveryQrEnabled: boolean;
  loyaltyEarnPer100: string;
  loyaltyPointValueRupees: string;
  minRedeemPoints: string;
  requirePinForVoid: boolean;
  requirePinForDiscount: boolean;
  maxCashierDiscountPercent: string;
  autoLockMinutes: string;
  whatsappEnabled: boolean;
  whatsappSenderNumber: string;
  smsDltEntityId: string;
  smsSenderHeader: string;
  emailReceiptsEnabled: boolean;
  lowStockEmailAlerts: boolean;
  logoUrl: string;
  darkLogoUrl: string;
  logoWidthPx: number;
  showStoreNameWithLogo: boolean;
};

const defaultTenantSettings: TenantSettings = {
  businessName: "",
  tradeName: "",
  gstin: "",
  pan: "",
  cin: "",
  fssai: "",
  drugLicense: "",
  supportEmail: "",
  supportPhone: "",
  registeredAddress: "",
  stateCode: "29 - Karnataka",
  currency: "INR (₹)",
  timezone: "Asia/Kolkata (IST +05:30)",
  fiscalYearStart: "April 1",
  orderPrefix: "ORD",
  invoicePrefix: "INV-",
  posBillPrefix: "POS-",
  onlineOrderPrefix: "ORD-",
  creditNotePrefix: "CN-",
  purchaseOrderPrefix: "PO-",
  defaultGstPercent: "5",
  taxCalculationMethod: "Inclusive",
  isCompositionDealer: false,
  reverseChargeDefault: false,
  roundToRupee: true,
  enableEinvoice: false,
  ewayBillThresholdRupees: "50000",
  themeMode: "light",
  themeAccent: "orange",
  supplierDeliveryQrEnabled: true,
  loyaltyEarnPer100: "2",
  loyaltyPointValueRupees: "1",
  minRedeemPoints: "25",
  requirePinForVoid: true,
  requirePinForDiscount: false,
  maxCashierDiscountPercent: "15",
  autoLockMinutes: "30",
  whatsappEnabled: true,
  whatsappSenderNumber: "",
  smsDltEntityId: "",
  smsSenderHeader: "",
  emailReceiptsEnabled: true,
  lowStockEmailAlerts: true,
  logoUrl: "",
  darkLogoUrl: "",
  logoWidthPx: 40,
  showStoreNameWithLogo: true,
};

function token() {
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((rowItem) => rowItem.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function GatewayBrandLogo({ provider, size = "md", className = "" }: { provider: string; size?: "md" | "sm"; className?: string }) {
  const boxClass = className || (
    size === "sm"
      ? "flex h-9 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-white p-1 shadow-2xs overflow-hidden"
      : "flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-2xs overflow-hidden"
  );

  if (provider === "phonepe") {
    return (
      <div className={boxClass}>
        <img
          src="/logos/phonepe.svg"
          alt="PhonePe"
          className={size === "sm" ? "h-5 w-auto max-w-full object-contain" : "h-7 w-auto max-w-full object-contain"}
        />
      </div>
    );
  }

  if (provider === "paytm") {
    return (
      <div className={boxClass}>
        <img
          src="/logos/paytm.svg"
          alt="Paytm"
          className={size === "sm" ? "h-3.5 w-auto max-w-full object-contain" : "h-5 w-auto max-w-full object-contain"}
        />
      </div>
    );
  }

  if (provider === "razorpay") {
    return (
      <div className={boxClass}>
        <img
          src="/logos/razorpay.png"
          alt="Razorpay"
          className={size === "sm" ? "h-3.5 w-auto max-w-full object-contain" : "h-5 w-auto max-w-full object-contain"}
        />
      </div>
    );
  }

  if (provider === "stripe") {
    return (
      <div className={boxClass}>
        <img
          src="/logos/stripe.png"
          alt="Stripe"
          className={size === "sm" ? "h-3.5 w-auto max-w-full object-contain" : "h-5 w-auto max-w-full object-contain"}
        />
      </div>
    );
  }

  if (provider === "cod") {
    return (
      <div className={`${boxClass} bg-emerald-50/80 border-emerald-200/60`}>
        <Banknote className={size === "sm" ? "h-4.5 w-4.5 text-emerald-600" : "h-6 w-6 text-emerald-600"} />
      </div>
    );
  }

  return (
    <div className={`${boxClass} bg-blue-50/80 border-blue-200/60`}>
      <Store className={size === "sm" ? "h-4.5 w-4.5 text-blue-600" : "h-6 w-6 text-blue-600"} />
    </div>
  );
}

/**
 * Concept 1: Payment Studio + Live Checkout Simulator
 * Categorized provider cards + Slide-Over Configuration Drawer + Interactive Live Checkout Preview.
 * Zero backend/API changes — preserves 100% of existing credentials, encryption, webhooks & POS rules.
 */
export function PaymentGatewaysSection({
  rows: externalRows,
  gatewayConfigs: externalConfigs,
  onToggle: externalToggle,
  onSaveSetup: externalSaveSetup,
  hideHeader = false,
}: {
  rows?: GatewayRow[];
  gatewayConfigs?: Record<string, Record<string, unknown>>;
  onToggle?: (provider: string, currentStatus: string) => Promise<void>;
  onSaveSetup?: (
    provider: string,
    isPrepaid: boolean,
    keyId: string,
    keySecret: string,
    config: Record<string, unknown>,
  ) => Promise<boolean>;
  hideHeader?: boolean;
} = {}) {
  const [internalRows, setInternalRows] = useState<GatewayRow[]>([]);
  const [internalConfigs, setInternalConfigs] = useState<Record<string, Record<string, unknown>>>({});
  const [drawerProvider, setDrawerProvider] = useState<string | null>(null);
  const [drawerEnvMode, setDrawerEnvMode] = useState<"live" | "test">("live");
  const [savingSetup, setSavingSetup] = useState(false);
  const [showSecretMap, setShowSecretMap] = useState<Record<string, boolean>>({});
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [simChannel, setSimChannel] = useState<"storefront" | "pos">("storefront");
  const [simSelectedMethod, setSimSelectedMethod] = useState<string>("");

  const setSaveSuccessNotice = useCallback((msg: string | null) => {
    if (msg) notify(msg, "ok");
  }, []);

  const loadInternal = useCallback(async () => {
    if (externalRows) return;
    const response = await fetch("/api/v1/gateways", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (response.ok) {
      const body = (await response.json()) as { data: GatewayRow[] };
      setInternalRows(body.data ?? []);
    }
  }, [externalRows]);

  useEffect(() => {
    void loadInternal();
  }, [loadInternal]);

  useEffect(() => {
    if (!drawerProvider) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerProvider(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerProvider]);

  const rows = externalRows ?? internalRows;
  const gatewayConfigs = externalConfigs ?? internalConfigs;

  const onToggle = async (provider: string, currentStatus: string) => {
    if (externalToggle) {
      await externalToggle(provider, currentStatus);
      return;
    }
    await fetch(`/api/v1/gateways/${provider}`, {
      method: "PUT",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify({ status: currentStatus === "active" ? "disabled" : "active" }),
    });
    await loadInternal();
  };

  const onSaveSetup = async (
    provider: string,
    isPrepaid: boolean,
    keyId: string,
    keySecret: string,
    config: Record<string, unknown>,
  ) => {
    if (externalSaveSetup) {
      return externalSaveSetup(provider, isPrepaid, keyId, keySecret, config);
    }
    setInternalConfigs((prev) => ({ ...prev, [provider]: config }));
    if (isPrepaid && keyId.trim()) {
      const res = await fetch(`/api/v1/gateways/${provider}/credentials`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          key_id: keyId,
          key_secret: keySecret.trim() || null,
          mode: config.gateway_mode === "test" ? "test" : "live",
          config,
        }),
      });
      await loadInternal();
      return res.ok;
    }
    await fetch(`/api/v1/gateways/${provider}`, {
      method: "PATCH",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify({ status: "active", config }),
    });
    await loadInternal();
    return true;
  };

  const digitalGateways = useMemo(() => GATEWAY_CATALOG.filter((g) => g.isPrepaid), []);
  const offlineGateways = useMemo(() => GATEWAY_CATALOG.filter((g) => !g.isPrepaid), []);

  const stats = useMemo(() => {
    const total = GATEWAY_CATALOG.length;
    const turnedOn = GATEWAY_CATALOG.filter((g) => {
      const r = rows.find((item) => item.provider === g.provider);
      return r?.status === "active";
    }).length;
    const readyAtCheckout = GATEWAY_CATALOG.filter((g) => {
      const r = rows.find((item) => item.provider === g.provider);
      return r?.status === "active" && (!g.isPrepaid || r.has_credentials);
    }).length;
    const liveDigital = digitalGateways.filter((g) => {
      const r = rows.find((item) => item.provider === g.provider);
      return r?.status === "active" && r.has_credentials && r.mode !== "test";
    }).length;
    const offlineOn = offlineGateways.filter((g) => {
      const r = rows.find((item) => item.provider === g.provider);
      return r?.status === "active";
    }).length;
    return { total, turnedOn, readyAtCheckout, liveDigital, offlineOn };
  }, [rows, digitalGateways, offlineGateways]);

  const activeSimGateways = useMemo(() => {
    return GATEWAY_CATALOG.filter((g) => {
      const r = rows.find((item) => item.provider === g.provider);
      if (r?.status !== "active") return false;
      if (simChannel === "pos" && g.provider === "cod") return false;
      return true;
    });
  }, [rows, simChannel]);

  useEffect(() => {
    if (activeSimGateways.length > 0 && !activeSimGateways.some((g) => g.provider === simSelectedMethod)) {
      setSimSelectedMethod(activeSimGateways[0].provider);
    }
  }, [activeSimGateways, simSelectedMethod]);

  function openDrawer(provider: string) {
    const r = rows.find((item) => item.provider === provider);
    setDrawerEnvMode(r?.mode === "test" ? "test" : "live");
    setShowSecretMap({});
    setCopiedWebhook(false);
    setDrawerProvider(provider);
  }

  const currentMeta = useMemo(
    () => (drawerProvider ? GATEWAY_CATALOG.find((g) => g.provider === drawerProvider) ?? null : null),
    [drawerProvider],
  );
  const currentRow = currentMeta ? rows.find((r) => r.provider === currentMeta.provider) : undefined;
  const isCurrentActive = currentRow?.status === "active";
  const hasCurrentKeys = Boolean(currentRow?.has_credentials);
  const currentSavedCfg = currentMeta
    ? { ...(currentRow?.config ?? {}), ...(gatewayConfigs[currentMeta.provider] ?? {}) }
    : {};

  const webhookUrl = currentMeta
    ? typeof window !== "undefined"
      ? `${window.location.origin}/api/v1/public/webhooks/${currentMeta.provider}`
      : `https://api.yourstore.com/api/v1/public/webhooks/${currentMeta.provider}`
    : "";

  function copyWebhook() {
    if (webhookUrl && typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2000);
    }
  }

  const PROVIDER_TAGS: Record<string, string[]> = {
    phonepe: ["Dynamic UPI QR", "UPI Intent", "POS Mercury"],
    paytm: ["UPI QR", "Wallet & Postpaid", "Soundbox"],
    razorpay: ["UPI & BharatQR", "Cards", "Netbanking"],
    stripe: ["Global Cards", "Apple / Google Pay", "Link"],
    cod: ["Doorstep Cash", "Rider UPI QR"],
  };

  return (
    <div className="space-y-6">
      {/* Top Header + Compact KPI Chips */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {!hideHeader ? (
            <>
              <h2 className="text-[17px] font-semibold tracking-tight text-ink">
                Payment Studio (POS &amp; Online Store)
              </h2>
              <p className="mt-0.5 text-[12.5px] text-muted">
                Enable digital gateways, configure encrypted API keys, and preview your live checkout experience.
              </p>
            </>
          ) : null}
          <HeaderKpiChips
            className={hideHeader ? "mt-0" : "mt-2.5"}
            chips={[
              { label: `of ${stats.total} active`, value: stats.turnedOn, icon: <CreditCard size={12} /> },
              { label: "ready at checkout", value: stats.readyAtCheckout, tone: stats.readyAtCheckout > 0 ? "ok" : "warn", icon: <CheckCircle2 size={12} /> },
              { label: "live digital", value: stats.liveDigital, tone: stats.liveDigital > 0 ? "info" : "neutral", icon: <Radio size={12} /> },
              { label: "counter / COD", value: stats.offlineOn, tone: "neutral", icon: <Banknote size={12} /> },
            ]}
          />
        </div>

        <a
          href="/store"
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
        >
          <ExternalLink size={13} className="text-muted" />
          Open Live Storefront
        </a>
      </div>

      {/* 2-Column Payment Studio Layout: Left = Categorized Cards (8 cols), Right = Live Checkout Simulator (4 cols) */}
      <div className="grid gap-6 xl:grid-cols-12">
        {/* LEFT COLUMN: Categorized Provider Cards */}
        <div className="space-y-6 xl:col-span-8">
          {/* Section A: Digital & Online Payment Gateways */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                  Digital &amp; Online Gateways ({digitalGateways.length})
                </span>
                <InfoTooltip
                  title="Digital Payment Gateways"
                  content="Encrypted UPI QR, card, and wallet gateways used for instant online checkout and POS dynamic QR billing."
                />
              </div>
              <span className="text-[11.5px] text-muted">AES-256 encrypted keys</span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {digitalGateways.map((gw) => {
                const row = rows.find((r) => r.provider === gw.provider);
                const isEnabled = row?.status === "active";
                const hasKeys = Boolean(row?.has_credentials);
                const isTest = row?.mode === "test";
                const isReady = isEnabled && hasKeys;
                const needsKeys = isEnabled && !hasKeys;
                const tags = PROVIDER_TAGS[gw.provider] ?? ["UPI / QR", "Cards"];

                return (
                  <article
                    key={gw.provider}
                    className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl border bg-surface p-5 transition-all ${
                      isReady
                        ? "border-emerald-300 shadow-xs dark:border-emerald-800/70"
                        : needsKeys
                          ? "border-amber-300 shadow-xs dark:border-amber-800/70"
                          : "border-dashed border-line hover:border-accent/40 hover:shadow-2xs"
                    }`}
                  >
                    {/* Top semantic accent bar */}
                    <div
                      className={`absolute inset-x-0 top-0 h-1 transition ${
                        isReady
                          ? "bg-emerald-500"
                          : needsKeys
                            ? "bg-amber-500"
                            : "bg-transparent group-hover:bg-accent/30"
                      }`}
                    />

                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <GatewayBrandLogo provider={gw.provider} size="md" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-[14.5px] font-semibold text-ink">{gw.title}</h3>
                              {isEnabled ? (
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider ${
                                    isTest
                                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                                      : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  }`}
                                >
                                  {isTest ? "TEST" : "LIVE"}
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-0.5 text-[11.5px] text-muted line-clamp-1">
                              {gw.modeLabel || gw.subtitle}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          aria-label={`Toggle ${gw.title}`}
                          onClick={() => void onToggle(gw.provider, isEnabled ? "active" : "disabled")}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                            isEnabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                          }`}
                        >
                          <span
                            className={`inline-block size-4.5 transform rounded-full bg-white shadow transition-transform ${
                              isEnabled ? "translate-x-5.5" : "translate-x-0.5"
                            }`}
                          />
                        </button>
                      </div>

                      {/* Capability chips */}
                      <div className="mt-3.5 flex flex-wrap gap-1.5">
                        {tags.map((t) => (
                          <span
                            key={t}
                            className="rounded-md border border-line bg-surface-muted/60 px-2 py-0.5 text-[10.5px] font-medium text-muted"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Footer status + Configure CTA */}
                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3.5">
                      <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
                        {isReady ? (
                          <>
                            <span className="size-2 rounded-full bg-emerald-500" />
                            <span className="text-emerald-700 dark:text-emerald-400">Keys saved · Ready</span>
                          </>
                        ) : needsKeys ? (
                          <>
                            <span className="size-2 rounded-full bg-amber-500" />
                            <span className="text-amber-700 dark:text-amber-400">Needs API keys</span>
                          </>
                        ) : hasKeys ? (
                          <>
                            <span className="size-2 rounded-full bg-slate-400" />
                            <span className="text-muted">Off · Keys saved</span>
                          </>
                        ) : (
                          <>
                            <span className="size-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                            <span className="text-muted">Not configured</span>
                          </>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => openDrawer(gw.provider)}
                        className="inline-flex h-8 items-center gap-1 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-ink transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent-strong cursor-pointer"
                      >
                        <span>Configure</span>
                        <ArrowRight size={12} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Section B: Counter & Cash Collection */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                Counter &amp; Cash Collection ({offlineGateways.length})
              </span>
              <InfoTooltip
                title="Offline & Counter Methods"
                content="No API keys required. Toggle on to let customers pay in cash on delivery or settle at your retail store counter during pickup."
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {offlineGateways.map((gw) => {
                const row = rows.find((r) => r.provider === gw.provider);
                const isEnabled = row?.status === "active";
                const tags = PROVIDER_TAGS[gw.provider] ?? ["Offline Collection"];

                return (
                  <article
                    key={gw.provider}
                    className={`group relative flex flex-col justify-between overflow-hidden rounded-2xl border bg-surface p-5 transition ${
                      isEnabled
                        ? "border-emerald-300 shadow-xs dark:border-emerald-800/70"
                        : "border-dashed border-line hover:border-accent/40 hover:shadow-2xs"
                    }`}
                  >
                    <div
                      className={`absolute inset-x-0 top-0 h-1 transition ${
                        isEnabled ? "bg-emerald-500" : "bg-transparent group-hover:bg-accent/30"
                      }`}
                    />
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <GatewayBrandLogo provider={gw.provider} size="md" />
                        <div className="min-w-0">
                          <h3 className="text-[14px] font-semibold text-ink">{gw.title}</h3>
                          <p className="mt-0.5 text-[11.5px] text-muted">{gw.modeLabel || gw.subtitle}</p>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={isEnabled}
                        aria-label={`Toggle ${gw.title}`}
                        onClick={() => void onToggle(gw.provider, isEnabled ? "active" : "disabled")}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          isEnabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                        }`}
                      >
                        <span
                          className={`inline-block size-4.5 transform rounded-full bg-white shadow transition-transform ${
                            isEnabled ? "translate-x-5.5" : "translate-x-0.5"
                          }`}
                        />
                      </button>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                      <div className="flex flex-wrap gap-1.5">
                        {tags.map((t) => (
                          <span
                            key={t}
                            className="rounded-md border border-line bg-surface-muted/60 px-2 py-0.5 text-[10.5px] font-medium text-muted"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => openDrawer(gw.provider)}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-ink transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent-strong cursor-pointer"
                      >
                        <span>Rules</span>
                        <ArrowRight size={12} />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN (4 cols): Sticky Interactive Live Checkout Simulator */}
        <div className="xl:col-span-4 xl:sticky xl:top-6 xl:h-fit">
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
            {/* Simulator Header */}
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent-strong">
                  <Smartphone size={14} />
                </span>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-[13px] font-semibold text-ink">Live Checkout Preview</h3>
                    <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  </div>
                </div>
              </div>

              {/* Channel Toggle: Storefront vs POS */}
              <div className="inline-flex rounded-lg border border-line bg-surface-muted/60 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setSimChannel("storefront")}
                  className={`rounded-md px-2 py-1 transition cursor-pointer ${
                    simChannel === "storefront" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  Online
                </button>
                <button
                  type="button"
                  onClick={() => setSimChannel("pos")}
                  className={`rounded-md px-2 py-1 transition cursor-pointer ${
                    simChannel === "pos" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  POS
                </button>
              </div>
            </div>

            {/* Simulated Checkout Screen */}
            <div className="bg-surface-muted/35 p-4">
              <div className="rounded-2xl border border-line bg-surface p-4 shadow-xs space-y-4">
                {/* Mini Order Summary */}
                <div className="flex items-center justify-between border-b border-line pb-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      {simChannel === "pos" ? "POS Counter Bill" : "Storefront Checkout"}
                    </p>
                    <p className="text-[12px] text-muted">3 retail items · GST incl.</p>
                  </div>
                  <div className="text-right">
                    <p className="num text-[17px] font-semibold text-ink">₹1,240.00</p>
                  </div>
                </div>

                {/* Live Enabled Payment Options */}
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Select payment method
                  </p>
                  {activeSimGateways.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-line bg-surface-muted/40 px-3.5 py-6 text-center">
                      <CreditCard size={20} className="mx-auto text-muted opacity-60" />
                      <p className="mt-2 text-[12.5px] font-semibold text-ink">No payment methods active</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Toggle on any gateway or COD on the left to preview checkout.
                      </p>
                    </div>
                  ) : (
                    activeSimGateways.map((gw) => {
                      const row = rows.find((r) => r.provider === gw.provider);
                      const selected = simSelectedMethod === gw.provider;
                      const needsKeys = gw.isPrepaid && !row?.has_credentials;
                      return (
                        <button
                          key={gw.provider}
                          type="button"
                          onClick={() => setSimSelectedMethod(gw.provider)}
                          className={`flex w-full items-center justify-between gap-2.5 rounded-xl border p-2.5 text-left transition cursor-pointer ${
                            selected
                              ? "border-accent bg-accent-soft/40 ring-1 ring-accent/25"
                              : "border-line bg-surface hover:bg-surface-muted/40"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <GatewayBrandLogo provider={gw.provider} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate text-[12.5px] font-semibold text-ink">{gw.title}</p>
                              <p className="truncate text-[10.5px] text-muted">
                                {needsKeys
                                  ? "Add API keys to go live"
                                  : gw.isPrepaid
                                    ? "Instant UPI / Card"
                                    : "Pay on collection"}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`grid size-4 shrink-0 place-items-center rounded-full border ${
                              selected ? "border-accent bg-accent" : "border-line"
                            }`}
                          >
                            {selected ? <span className="size-1.5 rounded-full bg-white" /> : null}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Simulated Pay CTA */}
                <button
                  type="button"
                  disabled={activeSimGateways.length === 0}
                  onClick={() => {
                    const target = activeSimGateways.find((g) => g.provider === simSelectedMethod);
                    if (target) openDrawer(target.provider);
                  }}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent-btn text-[12.5px] font-semibold text-white shadow-xs transition hover:opacity-95 disabled:opacity-40 cursor-pointer"
                >
                  <Lock size={13} />
                  <span>
                    {simChannel === "pos" ? "Generate QR / Charge ₹1,240.00" : "Pay ₹1,240.00"}
                  </span>
                </button>
              </div>
              <p className="mt-2.5 text-center text-[11px] text-muted">
                Live preview updates automatically as you toggle methods on or off.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* SLIDE-OVER CONFIGURATION DRAWER (Opens on Configure click — preserves 100% of fields & APIs) */}
      {currentMeta ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gateway-drawer-title"
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]"
          onClick={() => setDrawerProvider(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-xl flex-col border-l border-line bg-surface shadow-2xl"
          >
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
              <div className="flex items-center gap-3">
                <GatewayBrandLogo provider={currentMeta.provider} size="md" />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 id="gateway-drawer-title" className="text-[16.5px] font-semibold text-ink">
                      {currentMeta.title}
                    </h2>
                    {isCurrentActive ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <CheckCircle2 size={10} />
                        Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                        Disabled
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[12px] text-muted">{currentMeta.subtitle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerProvider(null)}
                aria-label="Close gateway settings"
                className="inline-flex size-8 items-center justify-center rounded-full bg-surface-muted/70 text-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Drawer Scrollable Body + Form */}
            <form
              key={`${currentMeta.provider}-${currentRow?.key_id ?? "new"}-${hasCurrentKeys ? "saved" : "empty"}`}
              onSubmit={async (e) => {
                e.preventDefault();
                setSavingSetup(true);
                setSaveSuccessNotice(null);
                const formData = new FormData(e.currentTarget);
                const keyId = String(formData.get("key_id") ?? "").trim();
                const keySecret = String(formData.get("key_secret") ?? "").trim();
                const extraConfig: Record<string, unknown> = {};

                currentMeta.fields.forEach((f) => {
                  if (f.name !== "key_id" && f.name !== "key_secret") {
                    extraConfig[f.name] = String(formData.get(f.name) ?? "");
                  }
                });
                currentMeta.toggles.forEach((t) => {
                  extraConfig[t.name] = formData.get(t.name) === "on";
                });
                if (currentMeta.isPrepaid) {
                  extraConfig.gateway_mode = drawerEnvMode;
                }

                try {
                  const ok = await onSaveSetup(
                    currentMeta.provider,
                    currentMeta.isPrepaid,
                    keyId,
                    keySecret,
                    extraConfig,
                  );
                  if (ok) {
                    setSaveSuccessNotice(`${currentMeta.title} configuration updated successfully.`);
                    setDrawerProvider(null);
                  }
                } finally {
                  setSavingSetup(false);
                }
              }}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
                {/* Availability Toggle Row */}
                <div className="flex items-center justify-between rounded-xl border border-line bg-surface-muted/30 px-4 py-3">
                  <div>
                    <p className="text-[13px] font-semibold text-ink">Enable {currentMeta.title}</p>
                    <p className="text-[11.5px] text-muted">
                      Show this payment method to customers on checkout &amp; POS
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isCurrentActive}
                    onClick={() => void onToggle(currentMeta.provider, isCurrentActive ? "active" : "disabled")}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      isCurrentActive ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-4.5 transform rounded-full bg-white shadow transition-transform ${
                        isCurrentActive ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>

                {/* Visual Environment Selector Cards (Test vs Live) */}
                {currentMeta.isPrepaid ? (
                  <div className="space-y-2.5">
                    <div>
                      <p className="text-[13px] font-semibold text-ink">Environment</p>
                      <p className="text-[11.5px] text-muted">
                        Use Test sandbox keys while verifying checkout, then switch to Live for real customer charges.
                      </p>
                    </div>
                    <input type="hidden" name="gateway_mode" value={drawerEnvMode} />
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() => setDrawerEnvMode("test")}
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition cursor-pointer ${
                          drawerEnvMode === "test"
                            ? "border-amber-400 bg-amber-50/70 ring-1 ring-amber-400/30 dark:border-amber-700 dark:bg-amber-950/35"
                            : "border-line bg-surface hover:bg-surface-muted/40"
                        }`}
                      >
                        <span
                          className={`grid size-8 shrink-0 place-items-center rounded-lg ${
                            drawerEnvMode === "test"
                              ? "bg-amber-500 text-white"
                              : "bg-surface-muted text-muted"
                          }`}
                        >
                          <FlaskConical size={15} />
                        </span>
                        <div>
                          <p className="text-[13px] font-semibold text-ink">Test</p>
                          <p className="mt-0.5 text-[11px] text-muted">Sandbox keys — safe for testing</p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDrawerEnvMode("live")}
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition cursor-pointer ${
                          drawerEnvMode === "live"
                            ? "border-emerald-400 bg-emerald-50/70 ring-1 ring-emerald-400/30 dark:border-emerald-700 dark:bg-emerald-950/35"
                            : "border-line bg-surface hover:bg-surface-muted/40"
                        }`}
                      >
                        <span
                          className={`grid size-8 shrink-0 place-items-center rounded-lg ${
                            drawerEnvMode === "live"
                              ? "bg-emerald-600 text-white"
                              : "bg-surface-muted text-muted"
                          }`}
                        >
                          <Radio size={15} />
                        </span>
                        <div>
                          <p className="text-[13px] font-semibold text-ink">Live</p>
                          <p className="mt-0.5 text-[11px] text-muted">Production keys — real charges</p>
                        </div>
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* API Credentials & Parameters */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-muted">
                      <KeyRound size={13} />
                      {currentMeta.isPrepaid ? "API Credentials & Parameters" : "Collection Settings"}
                    </span>
                    {currentMeta.isPrepaid ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-muted">
                        <Lock size={10} /> AES-256 Encrypted
                      </span>
                    ) : null}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    {currentMeta.fields.map((field) => {
                      const secretAlreadySaved = field.name === "key_secret" && hasCurrentKeys;
                      const defaultVal =
                        field.name === "key_secret"
                          ? ""
                          : field.name === "key_id"
                            ? String(currentRow?.key_id ?? currentSavedCfg.key_id ?? "")
                            : String(currentSavedCfg[field.name] ?? "");
                      const isSecret =
                        field.type === "password" ||
                        field.name === "key_secret" ||
                        field.name === "webhook_secret";
                      const showSecret = Boolean(showSecretMap[field.name]);

                      return (
                        <div
                          key={`${currentMeta.provider}-${field.name}`}
                          className={
                            field.name === "callback_url" ||
                            field.name === "webhook_url" ||
                            field.name === "instructions" ||
                            field.name === "pickup_instructions"
                              ? "sm:col-span-2"
                              : ""
                          }
                        >
                          <label className="block text-[12px] font-semibold text-ink">
                            {field.label} {field.required ? <span className="text-rose-500">*</span> : null}
                          </label>
                          <div className="relative mt-1.5">
                            {field.type === "select" ? (
                              <select
                                name={field.name}
                                defaultValue={defaultVal || field.options?.[0]}
                                className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[12.5px] font-medium text-ink focus:border-accent focus:bg-surface focus:outline-none"
                              >
                                {field.options?.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <div className="flex h-10 items-center rounded-xl border border-line bg-bg px-3 focus-within:border-accent focus-within:bg-surface">
                                <input
                                  name={field.name}
                                  type={isSecret ? (showSecret ? "text" : "password") : field.type ?? "text"}
                                  required={Boolean(field.required) && !secretAlreadySaved}
                                  minLength={field.name === "key_secret" && !secretAlreadySaved ? 8 : undefined}
                                  defaultValue={defaultVal}
                                  placeholder={
                                    secretAlreadySaved
                                      ? "Leave blank to keep current value"
                                      : field.placeholder
                                  }
                                  autoComplete="off"
                                  className="h-full w-full bg-transparent text-[12.5px] font-medium text-ink outline-none placeholder:text-faint"
                                />
                                {isSecret ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShowSecretMap((prev) => ({ ...prev, [field.name]: !prev[field.name] }))
                                    }
                                    className="ml-1.5 text-muted hover:text-ink cursor-pointer"
                                    aria-label="Toggle secret visibility"
                                  >
                                    {showSecret ? <EyeOff size={15} /> : <Eye size={15} />}
                                  </button>
                                ) : null}
                              </div>
                            )}
                          </div>
                          {field.helper ? (
                            <p className="mt-1 text-[11px] text-muted">{field.helper}</p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Checkout Capabilities & Feature Toggles */}
                {currentMeta.toggles.length > 0 ? (
                  <div className="rounded-xl border border-line bg-surface-muted/25 p-4 space-y-2.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Checkout Capabilities &amp; Rules
                    </div>
                    <div className="space-y-2">
                      {currentMeta.toggles.map((t) => {
                        const checked =
                          currentSavedCfg[t.name] !== undefined
                            ? Boolean(currentSavedCfg[t.name])
                            : t.defaultChecked;

                        return (
                          <label
                            key={t.name}
                            className="flex items-center gap-2.5 text-[12.5px] font-medium text-ink cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              name={t.name}
                              defaultChecked={checked}
                              className="h-4 w-4 rounded border-line accent-accent cursor-pointer"
                            />
                            <span>{t.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Webhook Notification URL (for prepaid gateways) */}
                {currentMeta.isPrepaid ? (
                  <div className="rounded-xl border border-line bg-surface-muted/30 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-ink">Webhook Notification URL</span>
                      <button
                        type="button"
                        onClick={copyWebhook}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                      >
                        <Copy size={11} />
                        {copiedWebhook ? "Copied!" : "Copy"}
                      </button>
                    </div>
                    <div className="rounded-lg border border-line bg-surface p-2.5 font-mono text-[11px] text-muted break-all select-all">
                      {webhookUrl}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Sticky Drawer Footer */}
              <div className="flex items-center justify-end gap-2.5 border-t border-line bg-surface px-6 py-4">
                <button
                  type="button"
                  onClick={() => setDrawerProvider(null)}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSetup}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent-btn px-5 text-[13px] font-semibold text-white shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  <Check size={14} />
                  {savingSetup ? "Saving..." : `Save ${currentMeta.title}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export type PosSoundTone = "beep" | "click" | "chime" | "pop";

export type ConsolePosSettings = {
  quickAdd: boolean;
  tapSound: boolean;
  soundTone: PosSoundTone;
  soundVolume: number;
  tapCardToAdd: boolean;
  holdSales: boolean;
  points: boolean;
  enableDiscount: boolean;
  allowOversell: boolean;
  showImages: boolean;
  showStock: boolean;
  showSku: boolean;
  showCategories: boolean;
  showBrands: boolean;
  defaultPayMethod: "cash" | "upi" | "card";
  gridColumns: 3 | 4 | 5;
  pageSize: number;
  keyboardShortcuts: boolean;
  cartPosition: "right" | "left";
  themeMode: "light" | "dark";
  weighingScale?: WeighingScaleConfig;
};

export const defaultConsolePosSettings: ConsolePosSettings = {
  quickAdd: true,
  tapSound: true,
  soundTone: "beep",
  soundVolume: 0.7,
  tapCardToAdd: true,
  holdSales: true,
  points: true,
  enableDiscount: true,
  allowOversell: false,
  showImages: true,
  showStock: true,
  showSku: true,
  showCategories: true,
  showBrands: true,
  defaultPayMethod: "cash",
  gridColumns: 4,
  pageSize: 12,
  keyboardShortcuts: true,
  cartPosition: "right",
  themeMode: "light",
  weighingScale: defaultWeighingScaleConfig,
};

export type TenantSettingsSectionId =
  | "regional"
  | "ordering"
  | "pos"
  | "taxes"
  | "receipt"
  | "loyalty"
  | "hours"
  | "gateways"
  | "api"
  | "security";

function normalizeSettingsSection(raw?: string | null): TenantSettingsSectionId {
  const key = String(raw ?? "").trim().toLowerCase();
  if (!key || key === "business" || key === "general" || key === "theme" || key === "profile") {
    return "regional";
  }
  if (
    key === "regional" ||
    key === "ordering" ||
    key === "pos" ||
    key === "taxes" ||
    key === "receipt" ||
    key === "loyalty" ||
    key === "hours" ||
    key === "gateways" ||
    key === "api" ||
    key === "security"
  ) {
    return key;
  }
  return "regional";
}

export type LoyaltyProgramSettings = {
  enabled: boolean;
  posEnabled: boolean;
  onlineEnabled: boolean;
  earnRupeesPerPoint: number;
  minOrderToEarnRupees: number;
  welcomeBonusPoints: number;
  firstOrderBonusPoints: number;
  excludeDiscountedItems: boolean;
  redeemPaisePerPoint: number;
  minRedeemPoints: number;
  maxRedeemPercent: number;
  maxRedeemRupeesCap: number;
  expiryMonths: number;
  tiers: {
    id: string;
    name: string;
    minLifetimePoints: number;
    multiplier: number;
    perkDescription: string;
  }[];
};

export const defaultLoyaltyProgram: LoyaltyProgramSettings = {
  enabled: true,
  posEnabled: true,
  onlineEnabled: true,
  earnRupeesPerPoint: 100,
  minOrderToEarnRupees: 100,
  welcomeBonusPoints: 25,
  firstOrderBonusPoints: 50,
  excludeDiscountedItems: false,
  redeemPaisePerPoint: 100,
  minRedeemPoints: 25,
  maxRedeemPercent: 50,
  maxRedeemRupeesCap: 500,
  expiryMonths: 12,
  tiers: [
    { id: "bronze", name: "Bronze Member", minLifetimePoints: 0, multiplier: 1.0, perkDescription: "Base 1x reward points accrual on all eligible POS & Online bills" },
    { id: "silver", name: "Silver Tier", minLifetimePoints: 250, multiplier: 1.25, perkDescription: "1.25x accelerated point earning + priority festival coupon access" },
    { id: "gold", name: "Gold Tier", minLifetimePoints: 750, multiplier: 1.5, perkDescription: "1.5x point earning + priority doorstep slot reservation" },
    { id: "platinum", name: "Platinum VIP", minLifetimePoints: 2000, multiplier: 2.0, perkDescription: "2x double reward points + dedicated VIP support & free express delivery" },
  ],
};

const SECTION_META: Record<
  TenantSettingsSectionId,
  { title: string; subtitle: string; label: string }
> = {
  regional: {
    label: "Business & Regional",
    title: "Business Profile, Regional & Brand",
    subtitle: "Legal business identity for tax invoices & POS receipts, regional defaults, store logos, and workspace brand accent colour.",
  },
  ordering: {
    label: "Ordering",
    title: "Online Ordering, Routing & Fulfillment",
    subtitle: "Configure online order fulfillment routing, multi-node split checkout, kiosk display sync, and supplier delivery QR verification.",
  },
  pos: {
    label: "POS & Terminal",
    title: "POS Counter & Terminal Settings",
    subtitle: "Manage shift enforcement, receipt printing, Web POS supervisor lock PIN, weighing scale labels, and popular items channels.",
  },
  receipt: {
    label: "Invoicing & Prefixes",
    title: "Invoicing & Order Prefixes",
    subtitle: "Customize sequential invoice numbering, token formats, and document prefixes across channels.",
  },
  taxes: {
    label: "Taxes & GST",
    title: "Taxes, GSTIN & Statutory Compliance",
    subtitle: "Manage GSTIN, PAN, FSSAI, Drug License, default GST slabs, inclusive/exclusive pricing, and e-Way bill rules.",
  },
  loyalty: {
    label: "Loyalty",
    title: "Loyalty Points & Customer Rewards Program",
    subtitle: "Configure omnichannel points earning rules, redemption caps, and rupee valuation across POS and Online Storefront.",
  },
  hours: {
    label: "Hours",
    title: "Hours & availability",
    subtitle: "Control when customers can order online and on kiosk. POS stays available for staff.",
  },
  gateways: {
    label: "Payment Gateways",
    title: "Payment Gateways (POS & Online Store)",
    subtitle: "Configure UPI QR codes, card machines, counter billing terminals, and online checkout payment gateways.",
  },
  api: {
    label: "Alerts & Channels",
    title: "Messaging Channels & Digital Receipts",
    subtitle: "Configure WhatsApp Business sender, TRAI DLT SMS header, and automated low-stock email digests.",
  },
  security: {
    label: "Security & PIN",
    title: "Security, Cashier PIN & Access Policies",
    subtitle: "Enforce supervisor PIN approvals for bill voids and discounts, and configure register auto-lock timers.",
  },
};

const THEME_PALETTES = [
  { id: "orange", label: "Signature Orange", desc: "Warm signature brand accent", hex: "#f97316" },
  { id: "violet", label: "Royal Violet", desc: "Modern SaaS & Retail ERP", hex: "#6c47ff" },
  { id: "blue", label: "Enterprise Blue", desc: "Classic corporate & financial", hex: "#2563eb" },
  { id: "emerald", label: "Emerald Green", desc: "Supermarket & grocery fresh", hex: "#059669" },
  { id: "indigo", label: "Deep Indigo", desc: "High-contrast executive", hex: "#4f46e5" },
  { id: "teal", label: "Ocean Teal", desc: "Pharmacy & healthcare retail", hex: "#0d9488" },
  { id: "rose", label: "Crimson Rose", desc: "Fashion, lifestyle & boutique", hex: "#e11d48" },
  { id: "slate", label: "Graphite Slate", desc: "Minimal monochrome hardware", hex: "#334155" },
] as const;

export function SettingsWorkspace({
  section = "regional",
  embedded = false,
}: {
  section?: TenantSettingsSectionId;
  embedded?: boolean;
}) {
  const { currencies: platformCurrencies } = usePlatformLocalization();
  const activePlatformCurrencies = useMemo(
    () => platformCurrencies.filter((c) => c.is_active !== false),
    [platformCurrencies],
  );
  const [activeTab, setActiveTab] = useState<TenantSettingsSectionId>(() =>
    normalizeSettingsSection(section),
  );
  useEffect(() => {
    setActiveTab(normalizeSettingsSection(section));
  }, [section]);
  useEffect(() => {
    if (embedded || typeof window === "undefined") return;
    const tabParam = new URLSearchParams(window.location.search).get("tab");
    if (!tabParam) return;
    const normalized = normalizeSettingsSection(tabParam);
    setActiveTab(normalized);
    const nextUrl = normalized === "regional" ? "/settings" : `/settings/${normalized}`;
    window.history.replaceState(null, "", nextUrl);
  }, [embedded]);
  const activeSection: TenantSettingsSectionId = embedded
    ? normalizeSettingsSection(section)
    : activeTab;
  const selectTab = (tab: TenantSettingsSectionId) => {
    const normalized = normalizeSettingsSection(tab);
    setActiveTab(normalized);
    if (!embedded && typeof window !== "undefined") {
      const nextUrl = normalized === "regional" ? "/settings" : `/settings/${normalized}`;
      window.history.replaceState(null, "", nextUrl);
    }
  };
  const [rows, setRows] = useState<GatewayRow[]>([]);
  const [gatewayConfigs, setGatewayConfigs] = useState<Record<string, Record<string, unknown>>>({});
  const [notice, setNoticeRaw] = useState<{ text: string; tone: "ok" | "bad" } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const setNotice = useCallback((val: { text: string; tone: "ok" | "bad" } | null) => {
    setNoticeRaw(val);
    if (val) notify(val.text, val.tone === "bad" ? "error" : "ok");
  }, []);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeSlug, setStoreSlug] = useState<string | null>(null);
  const [storeLocationRole, setStoreLocationRole] = useState<"store" | "warehouse">("store");
  const [storeDisplayCfg, setStoreDisplayCfg] = useState<{
    show_kiosk_pickup: boolean;
    show_pos_orders: boolean;
  }>({
    show_kiosk_pickup: false,
    show_pos_orders: false,
  });
  const [savingStoreDisplay, setSavingStoreDisplay] = useState(false);
  const [savingOrg, setSavingOrg] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [isOrganization, setIsOrganization] = useState(false);
  const [orgSlug, setOrgSlug] = useState<string | null>(null);
  const [orgTab, setOrgTab] = useState<"storefront" | "branding" | "billing">("storefront");
  const [orgSettings, setOrgSettings] = useState<{
    name: string;
    slug: string;
    billing_mode: "organization_pays" | "vendor_pays" | "hybrid";
    storefront: {
      enabled: boolean;
      name: string;
      tagline: string;
      description: string;
      announcement_text: string;
      banner_title: string;
      banner_subtitle: string;
      contact_email: string;
      contact_phone: string;
      address: string;
      city: string;
      seo_title: string;
      seo_description: string;
      social_links: { instagram: string; facebook: string; website: string };
      store_visibility: Record<string, boolean>;
      store_order: string[];
    };
    branding: {
      logo_url: string;
      storefront_logo_url: string;
      cover_image_url: string;
      primary_color: string;
      secondary_color: string;
      accent_color: string;
      theme_mode: "light" | "dark";
    };
    stores: {
      id: string;
      name: string;
      slug: string;
      public_slug: string;
      city: string | null;
      status: string;
      billing_mode: string;
    }[];
  }>({
    name: "",
    slug: "",
    billing_mode: "organization_pays",
    storefront: {
      enabled: true,
      name: "",
      tagline: "",
      description: "",
      announcement_text: "",
      banner_title: "",
      banner_subtitle: "",
      contact_email: "",
      contact_phone: "",
      address: "",
      city: "",
      seo_title: "",
      seo_description: "",
      social_links: { instagram: "", facebook: "", website: "" },
      store_visibility: {},
      store_order: [],
    },
    branding: {
      logo_url: "",
      storefront_logo_url: "",
      cover_image_url: "",
      primary_color: "#111827",
      secondary_color: "#4F46E5",
      accent_color: "#10B981",
      theme_mode: "light",
    },
    stores: [],
  });
  const [tenantCfg, setTenantCfg] = useState<TenantSettings>(defaultTenantSettings);
  const [showTrackingLiveMap, setShowTrackingLiveMap] = useState<boolean>(true);
  const [franchiseModuleEnabled, setFranchiseModuleEnabled] = useState<boolean>(true);
  const saveOperatingProfile = useRef<() => Promise<boolean>>(async () => true);
  const savePortalAuth = useRef<() => Promise<boolean>>(async () => true);
  const saveSupplierNotifications = useRef<() => Promise<boolean>>(async () => true);
  const registerOperatingProfileSave = useCallback((save: () => Promise<boolean>) => {
    saveOperatingProfile.current = save;
  }, []);
  const registerPortalAuthSave = useCallback((save: () => Promise<boolean>) => {
    savePortalAuth.current = save;
  }, []);
  const registerSupplierNotificationsSave = useCallback((save: () => Promise<boolean>) => {
    saveSupplierNotifications.current = save;
  }, []);
  const [loyaltyCfg, setLoyaltyCfg] = useState<LoyaltyProgramSettings>(defaultLoyaltyProgram);
  const [onlineStoreSettingsRaw, setOnlineStoreSettingsRaw] = useState<Record<string, unknown>>({});
  const [popularItemsCfg, setPopularItemsCfg] = useState({
    show_in_storefront: true,
    show_in_pos: true,
    show_in_kiosk: true,
    title: "Popular right now",
    subtitle: "Most ordered here this month",
  });
  const [loyaltyMetrics, setLoyaltyMetrics] = useState<{
    enrolledMembers: number;
    activePointsBalance: number;
    vipMembers: number;
  }>({ enrolledMembers: 0, activePointsBalance: 0, vipMembers: 0 });
  const [simBillAmount, setSimBillAmount] = useState<number>(1000);

  // Full POS Counter Settings (100% synced with POS popup)
  const [posCfg, setPosCfg] = useState<ConsolePosSettings>(defaultConsolePosSettings);
  const [storeLogoUrl, setStoreLogoUrl] = useState<string | null>(null);
  const [copiedPublicLink, setCopiedPublicLink] = useState<string | null>(null);
  const [navSearch, setNavSearch] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const updatePosCfg = (patch: Partial<ConsolePosSettings>) => {
    setPosCfg((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem("selfx-pos-settings-v2", JSON.stringify(next));
        if (next.weighingScale) {
          saveWeighingScaleConfig(next.weighingScale);
        }
      } catch {
        // ignore
      }
      return next;
    });
  };

  const scaleCfg = normalizeWeighingScaleConfig(posCfg.weighingScale);
  const updateScaleCfg = (patch: Partial<WeighingScaleConfig>) => {
    const merged = normalizeWeighingScaleConfig({ ...scaleCfg, ...patch });
    updatePosCfg({ weighingScale: merged });
  };

  // Brand Accent state (Light/Dark display mode lives in the top navbar toggle)
  const [currentAccent, setCurrentAccent] = useState<string>("orange");
  // Web POS Supervisor / Lock PIN local draft & confirm state (strictly 4 digits)
  const [webPosPinDraft, setWebPosPinDraft] = useState("");
  const [webPosPinConfirm, setWebPosPinConfirm] = useState("");
  const [showWebPosPin, setShowWebPosPin] = useState(false);
  const [clearingWebPosPin, setClearingWebPosPin] = useState(false);

  useEffect(() => {
    if (typeof document !== "undefined") {
      setCurrentAccent(window.localStorage.getItem("selfx-accent") || document.documentElement.dataset.accent || "orange");
      try {
        const storedPos = JSON.parse(localStorage.getItem("selfx-pos-settings-v2") ?? "{}");
        const storedScale = loadWeighingScaleConfig();
        if (storedPos && typeof storedPos === "object") {
          const safePay =
            storedPos.defaultPayMethod === "upi" || storedPos.defaultPayMethod === "card"
              ? storedPos.defaultPayMethod
              : "cash";
          setPosCfg((prev) => ({
            ...prev,
            ...storedPos,
            defaultPayMethod: safePay,
            allowOversell: false,
            tapSound: storedPos.tapSound ?? true,
            weighingScale: normalizeWeighingScaleConfig(storedPos.weighingScale ?? storedScale),
          }));
        } else {
          setPosCfg((prev) => ({ ...prev, weighingScale: storedScale }));
        }
        const savedLogo = window.localStorage.getItem("selfx.logo");
        if (savedLogo) setStoreLogoUrl(savedLogo);
      } catch {
        // ignore
      }
    }
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    const me = await fetch("/api/v1/auth/staff/me", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (me.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (me.status === 403) {
      const errBody = (await me.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      const msg =
        errBody?.error?.message ??
        errBody?.message ??
        "You don't have permission to view store settings. Contact your store owner if you need access.";
      setLoadError(msg);
      notify.error(msg);
      return;
    }
    if (!me.ok) return;
    const meBody = (await me.json()) as {
      data?: {
        email?: string;
        tenant?: { name?: string; slug?: string; kind?: string };
        store?: { id: string; name?: string; slug?: string; location_role?: string | null };
        business_modules?: Record<string, boolean> | null;
      };
    };

    if (meBody.data?.business_modules && typeof meBody.data.business_modules === "object") {
      setFranchiseModuleEnabled(meBody.data.business_modules.franchise !== false);
    } else {
      setFranchiseModuleEnabled(true);
    }

    if (meBody.data?.tenant?.kind === "organization") {
      setIsOrganization(true);
      setOrgSlug(meBody.data.tenant.slug ?? null);
      const orgRes = await fetch("/api/v1/organization/settings", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (orgRes.ok) {
        const orgData = ((await orgRes.json()) as { data?: typeof orgSettings }).data;
        if (orgData) {
          setOrgSettings((prev) => ({
            ...prev,
            ...orgData,
            storefront: {
              ...prev.storefront,
              ...(orgData.storefront ?? {}),
              social_links: {
                ...prev.storefront.social_links,
                ...(orgData.storefront?.social_links ?? {}),
              },
            },
            branding: {
              ...prev.branding,
              ...(orgData.branding ?? {}),
            },
            stores: orgData.stores ?? [],
          }));
        }
      }
      return;
    }

    const response = await fetch("/api/v1/gateways", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (response.ok) {
      setRows(((await response.json()) as { data: GatewayRow[] }).data);
    }
    const id = meBody.data?.store?.id;
    if (!id) return;
    setStoreId(id);
    setStoreSlug(meBody.data?.store?.slug ?? meBody.data?.tenant?.slug ?? null);
    const rawRole = meBody.data?.store?.location_role;
    setStoreLocationRole(rawRole === "warehouse" || rawRole === "dark_store" ? "warehouse" : "store");

    void fetch("/api/v1/auth/me", { credentials: "include", headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((mBody) => {
        if (mBody?.data?.logo_url) setStoreLogoUrl(mBody.data.logo_url);
      })
      .catch(() => {});

    const [receipt, custRes, storesRes] = await Promise.all([
      fetch(`/api/v1/stores/${id}/receipt`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      }),
      fetch("/api/v1/customers", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }),
      fetch("/api/v1/stores", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }).catch(() => null),
    ]);

    type StoreTaxColumns = {
      id?: string;
      gstin?: string | null;
      state_code?: string | null;
      gst_pricing_mode?: string | null;
      default_gst_bps?: number | null;
      eway_bill_threshold_paise?: number | null;
      enable_einvoice?: boolean | null;
      is_composition_dealer?: boolean | null;
      round_to_rupee?: boolean | null;
      reverse_charge_default?: boolean | null;
      pan_number?: string | null;
      cin_number?: string | null;
      fssai_number?: string | null;
      drug_license_number?: string | null;
    };

    let activeStoreRow: StoreTaxColumns | null = null;
    if (storesRes && storesRes.ok) {
      try {
        const sBody = (await storesRes.json()) as {
          data?: { stores?: StoreTaxColumns[] } | StoreTaxColumns[];
        };
        const rows = Array.isArray(sBody?.data)
          ? sBody.data
          : Array.isArray(sBody?.data?.stores)
            ? sBody.data.stores
            : [];
        activeStoreRow = rows.find((s) => s.id === id) ?? null;
      } catch {
        // ignore
      }
    }

    if (custRes.ok) {
      try {
        const cBody = (await custRes.json()) as { data?: { id: string; loyalty_points?: number }[] };
        const list = cBody.data ?? [];
        const enrolled = list.length;
        const totalPts = list.reduce((sum, c) => sum + (Number(c.loyalty_points) || 0), 0);
        const vips = list.filter((c) => (Number(c.loyalty_points) || 0) >= 250).length;
        setLoyaltyMetrics({ enrolledMembers: enrolled, activePointsBalance: totalPts, vipMembers: vips });
      } catch {
        // ignore
      }
    }

    if (receipt.ok) {
      const rBody = (await receipt.json()) as {
        data: {
          order_prefix?: string;
          localization?: {
            currency_code?: string | null;
          } | null;
          pos_settings?: Record<string, unknown>;
          online_store_settings?: Record<string, unknown>;
          popular_items_settings?: {
            show_in_storefront?: boolean;
            show_in_pos?: boolean;
            show_in_kiosk?: boolean;
            title?: string;
            subtitle?: string;
          };
          tenant_settings?: Partial<TenantSettings>;
          store_profile?: StoreTaxColumns & { logo_url?: string };
          store?: StoreTaxColumns;
          store_tax?: StoreTaxColumns;
          gateway_configs?: Record<string, Record<string, unknown>>;
          store_display?: {
            show_kiosk_pickup?: boolean;
            show_pos_orders?: boolean;
          } | null;
        };
      };
      setStoreDisplayCfg({
        show_kiosk_pickup: Boolean(rBody.data.store_display?.show_kiosk_pickup ?? false),
        show_pos_orders: Boolean(rBody.data.store_display?.show_pos_orders ?? false),
      });
      if (rBody.data.popular_items_settings) {
        setPopularItemsCfg({
          show_in_storefront: rBody.data.popular_items_settings.show_in_storefront !== false,
          show_in_pos: rBody.data.popular_items_settings.show_in_pos !== false,
          show_in_kiosk: rBody.data.popular_items_settings.show_in_kiosk !== false,
          title: rBody.data.popular_items_settings.title || "Popular right now",
          subtitle: rBody.data.popular_items_settings.subtitle || "Most ordered here this month",
        });
      }
      if (rBody.data.online_store_settings) {
        setOnlineStoreSettingsRaw(rBody.data.online_store_settings);
        const savedLoyalty = rBody.data.online_store_settings.loyalty as Partial<LoyaltyProgramSettings> | undefined;
        if (savedLoyalty && typeof savedLoyalty === "object") {
          setLoyaltyCfg((prev) => ({
            ...prev,
            ...savedLoyalty,
            tiers: Array.isArray(savedLoyalty.tiers) && savedLoyalty.tiers.length > 0 ? savedLoyalty.tiers : prev.tiers,
          }));
        }
      }
      const pickDefined = (...sources: Array<StoreTaxColumns | null | undefined>): StoreTaxColumns => {
        const merged: StoreTaxColumns = {};
        for (const src of sources) {
          if (!src || typeof src !== "object") continue;
          for (const [k, v] of Object.entries(src)) {
            if (v !== undefined && v !== null && v !== "") {
              (merged as Record<string, unknown>)[k] = v;
            }
          }
        }
        return merged;
      };
      const typedStore = pickDefined(
        meBody.data?.store as StoreTaxColumns | undefined,
        rBody.data.store_profile,
        activeStoreRow,
        rBody.data.store,
        rBody.data.store_tax,
      );
      const rTenant = (rBody.data.tenant_settings ?? {}) as Partial<TenantSettings>;

      setTenantCfg((prev) => ({
        ...prev,
        ...rTenant,
        gstin: typedStore.gstin || rTenant.gstin || prev.gstin,
        pan: typedStore.pan_number || rTenant.pan || prev.pan,
        cin: typedStore.cin_number || rTenant.cin || prev.cin,
        fssai: typedStore.fssai_number || rTenant.fssai || prev.fssai,
        drugLicense: typedStore.drug_license_number || rTenant.drugLicense || prev.drugLicense,
        stateCode: formatGstStateLabel(
          typedStore.state_code ?? rTenant.stateCode ?? prev.stateCode,
          prev.stateCode,
        ),
        taxCalculationMethod: typedStore.gst_pricing_mode
          ? String(typedStore.gst_pricing_mode).toLowerCase() === "exclusive"
            ? "Exclusive"
            : "Inclusive"
          : rTenant.taxCalculationMethod || prev.taxCalculationMethod,
        defaultGstPercent:
          typeof typedStore.default_gst_bps === "number" && Number.isFinite(typedStore.default_gst_bps)
            ? String(Number((typedStore.default_gst_bps / 100).toFixed(2)))
            : rTenant.defaultGstPercent ?? prev.defaultGstPercent,
        ewayBillThresholdRupees:
          typeof typedStore.eway_bill_threshold_paise === "number" &&
          Number.isFinite(typedStore.eway_bill_threshold_paise)
            ? String(Math.round(typedStore.eway_bill_threshold_paise / 100))
            : rTenant.ewayBillThresholdRupees ?? prev.ewayBillThresholdRupees,
        enableEinvoice:
          typeof typedStore.enable_einvoice === "boolean"
            ? typedStore.enable_einvoice
            : rTenant.enableEinvoice ?? prev.enableEinvoice,
        isCompositionDealer:
          typeof typedStore.is_composition_dealer === "boolean"
            ? typedStore.is_composition_dealer
            : rTenant.isCompositionDealer ?? prev.isCompositionDealer,
        roundToRupee:
          typeof typedStore.round_to_rupee === "boolean"
            ? typedStore.round_to_rupee
            : rTenant.roundToRupee ?? prev.roundToRupee,
        reverseChargeDefault:
          typeof typedStore.reverse_charge_default === "boolean"
            ? typedStore.reverse_charge_default
            : rTenant.reverseChargeDefault ?? prev.reverseChargeDefault,
        currency:
          rBody.data.localization?.currency_code ||
          rTenant.currency ||
          prev.currency,
        orderPrefix:
          rBody.data.order_prefix ||
          rTenant.orderPrefix ||
          prev.orderPrefix ||
          "ORD",
        businessName:
          rTenant.businessName ||
          meBody.data?.tenant?.name ||
          meBody.data?.store?.name ||
          prev.businessName,
        tradeName:
          rTenant.tradeName ||
          meBody.data?.store?.name ||
          meBody.data?.tenant?.name ||
          prev.tradeName,
        supportEmail:
          rTenant.supportEmail ||
          meBody.data?.email ||
          prev.supportEmail,
        logoUrl:
          rTenant.logoUrl ||
          rBody.data.store_profile?.logo_url ||
          prev.logoUrl,
        darkLogoUrl:
          rTenant.darkLogoUrl ||
          prev.darkLogoUrl,
        logoWidthPx:
          Number(rTenant.logoWidthPx) ||
          prev.logoWidthPx ||
          40,
        showStoreNameWithLogo:
          rTenant.showStoreNameWithLogo ??
          prev.showStoreNameWithLogo,
      }));
      const rTs = rBody.data.tenant_settings as Partial<TenantSettings> | undefined;
      if (rTs?.logoUrl) setStoreLogoUrl(rTs.logoUrl);
      if (rBody.data.gateway_configs) {
        setGatewayConfigs(rBody.data.gateway_configs);
      }
      if (rBody.data.pos_settings) {
        const ps = rBody.data.pos_settings as Partial<ConsolePosSettings> & { defaultPayMethod?: string };
        setPosCfg((prev) => {
          const mergedScale = normalizeWeighingScaleConfig(ps.weighingScale ?? prev.weighingScale);
          const rawDefaultPay = ps.defaultPayMethod ?? prev.defaultPayMethod;
          const safeDefaultPay: "cash" | "upi" | "card" =
            rawDefaultPay === "upi" || rawDefaultPay === "card" ? rawDefaultPay : "cash";
          const merged: ConsolePosSettings = {
            ...prev,
            ...ps,
            defaultPayMethod: safeDefaultPay,
            allowOversell: false,
            tapSound: ps.tapSound ?? prev.tapSound ?? true,
            weighingScale: mergedScale,
          };
          try {
            localStorage.setItem("selfx-pos-settings-v2", JSON.stringify(merged));
            saveWeighingScaleConfig(mergedScale);
          } catch {
            // ignore
          }
          return merged;
        });
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleGateway(provider: string, currentStatus: string) {
    const response = await fetch(`/api/v1/gateways/${provider}`, {
      method: "PATCH",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify({ status: currentStatus === "active" ? "disabled" : "active" }),
    });
    const body = (await response.json()) as { data?: GatewayRow[]; error?: { message: string } };
    if (!response.ok) {
      setNotice({
        text: body.error?.message ?? "Click 'Set up' and save your credentials before turning this gateway on.",
        tone: "bad",
      });
      return;
    }
    setRows(body.data ?? []);
    setNotice({
      text: `${provider.toUpperCase()} gateway ${currentStatus === "active" ? "turned off" : "enabled for checkout"}.`,
      tone: "ok",
    });
  }

  async function saveGatewaySetup(
    provider: string,
    isPrepaid: boolean,
    keyId: string,
    keySecret: string,
    config: Record<string, unknown>,
  ): Promise<boolean> {
    if (isPrepaid) {
      if (!keyId.trim()) {
        setNotice({ text: "Enter the merchant id or key id.", tone: "bad" });
        return false;
      }
      const response = await fetch(`/api/v1/gateways/${provider}/credentials`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          key_id: keyId,
          key_secret: keySecret.trim() || null,
          mode: config.gateway_mode === "test" ? "test" : "live",
          config,
        }),
      });
      const body = (await response.json()) as { data?: GatewayRow[]; error?: { message: string } };
      if (!response.ok) {
        setNotice({ text: body.error?.message ?? "Could not save gateway keys.", tone: "bad" });
        return false;
      }
      setRows(body.data ?? []);
      setGatewayConfigs((prev) => ({ ...prev, [provider]: config }));
      setNotice({
        text: `${provider.toUpperCase()} credentials & configuration saved. Toggle the switch to accept payments.`,
        tone: "ok",
      });
      return true;
    }

    const nextGw = { ...gatewayConfigs, [provider]: config };
    setGatewayConfigs(nextGw);
    const patchRes = await fetch(`/api/v1/gateways/${provider}`, {
      method: "PATCH",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify({ status: "active", config }),
    });
    if (patchRes.ok) {
      const pBody = (await patchRes.json()) as { data?: GatewayRow[] };
      if (pBody.data) setRows(pBody.data);
    }
    setNotice({ text: `${provider.replace("_", " ").toUpperCase()} rules & credentials saved.`, tone: "ok" });
    return true;
  }

  async function handleToggleStoreDisplayFlag(flag: "show_kiosk_pickup" | "show_pos_orders") {
    const prevCfg = storeDisplayCfg;
    const nextVal = !prevCfg[flag];
    const nextCfg = { ...prevCfg, [flag]: nextVal };
    setStoreDisplayCfg(nextCfg);
    if (!storeId) return;

    setSavingStoreDisplay(true);
    try {
      const res = await fetch(`/api/v1/stores/${storeId}/receipt`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          store_display: nextCfg,
        }),
      });
      if (!res.ok) {
        setStoreDisplayCfg(prevCfg);
        const errBody = await res.json().catch(() => null);
        notify.error(
          errBody?.error?.message ??
            errBody?.message ??
            "Could not update Store Display setting.",
        );
        return;
      }
      if (flag === "show_kiosk_pickup") {
        notify.ok(
          nextVal
            ? "Kiosk pickup orders will now appear on Store Display."
            : "Kiosk pickup orders hidden from Store Display.",
        );
      } else {
        notify.ok(
          nextVal
            ? "POS counter orders will now appear on Store Display."
            : "POS counter orders hidden from Store Display.",
        );
      }
    } catch {
      setStoreDisplayCfg(prevCfg);
      notify.error("Network error while updating Store Display setting.");
    } finally {
      setSavingStoreDisplay(false);
    }
  }

  async function handleClearWebPosPin() {
    if (!storeId || clearingWebPosPin) return;
    const confirmed = await confirmAction({
      title: "Clear Web POS Supervisor PIN?",
      message:
        "This removes the shared 4-digit Web POS lock PIN for this store. Native POS App terminals are unaffected and keep their own device PINs.",
      confirmLabel: "Clear PIN",
      cancelLabel: "Keep PIN",
      tone: "danger",
    });
    if (!confirmed) return;

    setClearingWebPosPin(true);
    try {
      const res = await fetch(`/api/v1/stores/${storeId}/receipt`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          pos_settings: {
            clear_supervisor_pin: true,
            has_supervisor_pin: false,
            has_pos_pin: false,
          },
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        notify.error(errBody?.error?.message ?? errBody?.message ?? "Could not clear Web POS PIN.");
        return;
      }
      setPosCfg((prev) => {
        const next = { ...prev } as Record<string, unknown>;
        next.has_supervisor_pin = false;
        next.has_pos_pin = false;
        delete next.posSupervisorPin;
        try {
          localStorage.setItem("selfx-pos-settings-v2", JSON.stringify(next));
        } catch {
          // ignore
        }
        return next as ConsolePosSettings;
      });
      setWebPosPinDraft("");
      setWebPosPinConfirm("");
      setShowWebPosPin(false);
      notify.success("Web POS Supervisor PIN cleared.");
    } catch {
      notify.error("Network error while clearing Web POS PIN.");
    } finally {
      setClearingWebPosPin(false);
    }
  }

  async function saveTenantSettings(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!storeId) return;

    const settingNewPin = webPosPinDraft.length > 0 || webPosPinConfirm.length > 0;
    if (settingNewPin) {
      if (!/^\d{4}$/.test(webPosPinDraft)) {
        notify.error("Web POS Supervisor PIN must be exactly 4 digits.");
        return;
      }
      if (webPosPinDraft !== webPosPinConfirm) {
        notify.error("Web POS Supervisor PIN and Confirm PIN must match.");
        return;
      }
    }

    setSavingSettings(true);
    try {
      const posPatchRecord: Record<string, unknown> = { ...posCfg, weighingScale: scaleCfg };
      delete posPatchRecord.posSupervisorPin;
      delete posPatchRecord.clear_supervisor_pin;
      saveWeighingScaleConfig(scaleCfg);
      try {
        const existing = JSON.parse(localStorage.getItem("selfx-pos-settings-v2") ?? "{}");
        const localCopy = { ...existing, ...posPatchRecord };
        delete localCopy.posSupervisorPin;
        localStorage.setItem("selfx-pos-settings-v2", JSON.stringify(localCopy));
      } catch {
        // ignore
      }
      if (settingNewPin) {
        posPatchRecord.posSupervisorPin = webPosPinDraft;
      }

      const nextOnlineStore = {
        ...onlineStoreSettingsRaw,
        loyalty: loyaltyCfg,
        popularItems: {
          showInStorefront: popularItemsCfg.show_in_storefront,
          showInPos: popularItemsCfg.show_in_pos,
          showInKiosk: popularItemsCfg.show_in_kiosk,
          title: popularItemsCfg.title,
          subtitle: popularItemsCfg.subtitle,
        },
      };
      setOnlineStoreSettingsRaw(nextOnlineStore);

      const syncedTenantCfg: TenantSettings = {
        ...tenantCfg,
        loyaltyEarnPer100: String(Math.max(1, Math.round(100 / Math.max(1, loyaltyCfg.earnRupeesPerPoint)))),
        loyaltyPointValueRupees: String((loyaltyCfg.redeemPaisePerPoint / 100).toFixed(2)),
        minRedeemPoints: String(loyaltyCfg.minRedeemPoints),
      };
      setTenantCfg(syncedTenantCfg);

      const profileOk = await saveOperatingProfile.current();
      const portalOk = await savePortalAuth.current();
      const supplierNotifOk = await saveSupplierNotifications.current();
      const res = await fetch(`/api/v1/stores/${storeId}/receipt`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          order_prefix: syncedTenantCfg.orderPrefix || "ORD",
          tenant_settings: syncedTenantCfg,
          pos_settings: posPatchRecord,
          online_store_settings: nextOnlineStore,
          popular_items_settings: popularItemsCfg,
          store_display: {
            show_kiosk_pickup: storeDisplayCfg.show_kiosk_pickup,
            show_pos_orders: storeDisplayCfg.show_pos_orders,
          },
        }),
      });
      if (res.ok) {
        setSettingsDirty(false);
        if (settingNewPin) {
          setPosCfg((prev) => {
            const next = {
              ...prev,
              has_supervisor_pin: true,
              has_pos_pin: true,
            } as Record<string, unknown>;
            delete next.posSupervisorPin;
            try {
              localStorage.setItem("selfx-pos-settings-v2", JSON.stringify(next));
            } catch {
              // ignore
            }
            return next as ConsolePosSettings;
          });
          setWebPosPinDraft("");
          setWebPosPinConfirm("");
          setShowWebPosPin(false);
        }
        try {
          if (syncedTenantCfg.logoUrl) {
            window.localStorage.setItem("selfx.logo", syncedTenantCfg.logoUrl);
          } else {
            window.localStorage.removeItem("selfx.logo");
          }
          if (syncedTenantCfg.darkLogoUrl) {
            window.localStorage.setItem("selfx.logo_dark", syncedTenantCfg.darkLogoUrl);
          } else {
            window.localStorage.removeItem("selfx.logo_dark");
          }
          window.localStorage.setItem("selfx.logo_width_px", String(syncedTenantCfg.logoWidthPx || 40));
          window.localStorage.setItem("selfx.logo_show_name", syncedTenantCfg.showStoreNameWithLogo ? "1" : "0");
          window.dispatchEvent(
            new CustomEvent("selfx-logo-changed", {
              detail: {
                logoUrl: syncedTenantCfg.logoUrl,
                darkLogoUrl: syncedTenantCfg.darkLogoUrl,
                logoWidthPx: syncedTenantCfg.logoWidthPx || 40,
                showStoreNameWithLogo: syncedTenantCfg.showStoreNameWithLogo,
              },
            }),
          );
        } catch {
          // ignore
        }
      }
      if (!portalOk) {
        notify.error("Could not save Portal Access & Login Methods settings.");
      }
      setNotice(
        res.ok && profileOk && portalOk && supplierNotifOk
          ? { text: "Settings saved & synced across your store workspace.", tone: "ok" }
          : !portalOk && res.ok && profileOk
            ? { text: "Store settings saved, but Portal Access & Login Methods failed to save.", tone: "bad" }
            : { text: "Could not save settings.", tone: "bad" },
      );
    } finally {
      setSavingSettings(false);
    }
  }

  async function saveOrganizationSettings(e: FormEvent) {
    e.preventDefault();
    setSavingOrg(true);
    try {
      const res = await fetch("/api/v1/organization/settings", {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          name: orgSettings.name,
          billing_mode: orgSettings.billing_mode,
          storefront: orgSettings.storefront,
          branding: orgSettings.branding,
        }),
      });
      if (res.ok) setSettingsDirty(false);
      setNotice(
        res.ok
          ? { text: "Organization storefront, brand identity & billing mode saved.", tone: "ok" }
          : { text: "Could not save organization settings.", tone: "bad" },
      );
    } finally {
      setSavingOrg(false);
    }
  }

  if (isOrganization && String(activeSection) !== "account" && String(activeSection) !== "security") {
    return <OrganizationSettingsWorkspace />;
  }

  if (false && isOrganization) {
    const publicOrgHref = `/org/${encodeURIComponent(orgSettings.slug || orgSlug || "campus")}`;
    const orgSections: {
      id: "storefront" | "branding" | "billing";
      label: string;
      title: string;
      description: string;
      icon: typeof Globe;
      tone: string;
    }[] = [
      {
        id: "storefront",
        label: "Storefront directory",
        title: "Storefront directory & listings",
        description: `Configure how your organization directory hub presents participating member stores at ${publicOrgHref}.`,
        icon: Globe,
        tone: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300",
      },
      {
        id: "branding",
        label: "Brand identity",
        title: "Brand identity & visual theme",
        description: "Customize logos, cover banner, and brand palette displayed on the organization storefront.",
        icon: Palette,
        tone: "bg-rose-50 text-rose-500 dark:bg-rose-950/50 dark:text-rose-300",
      },
      {
        id: "billing",
        label: "Billing & coverage",
        title: "Organization billing mode & coverage",
        description: "Choose whether the parent organization pays centrally, each store pays independently, or hybrid.",
        icon: CreditCard,
        tone: "bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300",
      },
    ];
    const currentOrgSec = orgSections.find((s) => s.id === orgTab) ?? orgSections[0]!;
    const CurrentOrgIcon = currentOrgSec.icon;

    return (
      <div className="space-y-6 pb-12">
        {/* Top Page Header (matches /superadmin/general-settings) */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center gap-3.5">
            <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-indigo-600 text-white shadow-xs">
              <Settings size={20} />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-ink">
                Organization settings
              </h1>
              <p className="mt-0.5 text-[13px] text-muted">
                Configure organization storefront directory, brand palette, billing coverage, and public display boards.
              </p>
            </div>
          </div>
          <a
            href={publicOrgHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-bg shadow-2xs transition"
          >
            <ExternalLink size={14} className="text-muted" />
            <span>Preview Organization Storefront</span>
          </a>
        </div>

        <div className="flex flex-col items-start gap-6 lg:flex-row">
          {/* Left Sticky Sections Rail */}
          <div className="w-full shrink-0 lg:w-60">
            <div className="sticky top-16 rounded-2xl border border-line bg-surface p-3 shadow-2xs">
              <p className="px-2.5 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                Sections
              </p>
              <nav className="space-y-1">
                {orgSections.map((tab) => {
                  const Icon = tab.icon;
                  const active = orgTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setOrgTab(tab.id)}
                      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13.5px] transition ${
                        active
                          ? "bg-accent-soft font-semibold text-accent"
                          : "font-medium text-muted hover:bg-bg hover:text-ink"
                      }`}
                    >
                      <span
                        className={`grid size-7 shrink-0 place-items-center rounded-lg ${
                          active ? "bg-accent text-accent-ink" : tab.tone
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>

          {/* Right Panel */}
          <div className="min-w-0 flex-1 w-full">
            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-4">
                <div className="flex items-center gap-3.5">
                  <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                    <CurrentOrgIcon className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-[16px] font-semibold text-ink">{currentOrgSec.title}</h2>
                    <p className="text-[13px] text-muted">{currentOrgSec.description}</p>
                  </div>
                </div>
                {orgTab === "storefront" ? (
                  <label className="inline-flex items-center gap-2 rounded-xl border border-line bg-bg px-3.5 py-2 text-[13px] font-semibold text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={orgSettings.storefront.enabled}
                      onChange={(e) =>
                        setOrgSettings((p) => ({
                          ...p,
                          storefront: { ...p.storefront, enabled: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded accent-[var(--accent)]"
                    />
                    <span>Directory Enabled</span>
                  </label>
                ) : null}
              </div>

              <form
                id="org-settings-inline-form"
                onSubmit={(e) => void saveOrganizationSettings(e)}
                onChange={() => setSettingsDirty(true)}
                className="space-y-4 bg-bg/40 p-5"
              >
                  {orgTab === "storefront" && (
                    <>
                      <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-3">
                        <label className="block text-[13px] font-semibold text-ink">
                          Organization Legal Name
                          <input
                            value={orgSettings.name}
                            onChange={(e) => setOrgSettings((p) => ({ ...p, name: e.target.value }))}
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-[13px] font-semibold text-ink">
                          Public Storefront Title
                          <input
                            value={orgSettings.storefront.name}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, name: e.target.value },
                              }))
                            }
                            placeholder="e.g. TechPark Food Court & Retail Hub"
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-[13px] font-semibold text-ink">
                          Storefront Tagline
                          <input
                            value={orgSettings.storefront.tagline}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, tagline: e.target.value },
                              }))
                            }
                            placeholder="Order from all campus stores in one place"
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>

                        <label className="block text-[13px] font-semibold text-ink sm:col-span-3">
                          Announcement / Promo Ticker Text
                          <input
                            value={orgSettings.storefront.announcement_text}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, announcement_text: e.target.value },
                              }))
                            }
                            placeholder="e.g. Instant counter pickup & live order tokens across all participating outlets!"
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>

                        <label className="block text-[13px] font-semibold text-ink">
                          Hero Banner Heading
                          <input
                            value={orgSettings.storefront.banner_title}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, banner_title: e.target.value },
                              }))
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-[13px] font-semibold text-ink sm:col-span-2">
                          Hero Banner Subtitle
                          <input
                            value={orgSettings.storefront.banner_subtitle}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, banner_subtitle: e.target.value },
                              }))
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>

                        <label className="block text-[13px] font-semibold text-ink sm:col-span-3">
                          Organization Description
                          <textarea
                            rows={2}
                            value={orgSettings.storefront.description}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, description: e.target.value },
                              }))
                            }
                            className="mt-1.5 w-full rounded-xl border border-line bg-surface p-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>

                        <label className="block text-[13px] font-semibold text-ink">
                          Contact Email
                          <input
                            type="email"
                            value={orgSettings.storefront.contact_email}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, contact_email: e.target.value },
                              }))
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-[13px] font-semibold text-ink">
                          Contact Phone
                          <input
                            value={orgSettings.storefront.contact_phone}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, contact_phone: e.target.value },
                              }))
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-[13px] font-semibold text-ink">
                          City / Organization Location
                          <input
                            value={orgSettings.storefront.city}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                storefront: { ...p.storefront, city: e.target.value },
                              }))
                            }
                            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>

                      <div className="rounded-2xl border border-line bg-surface p-5 space-y-3">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                          Participating Stores Visibility ({orgSettings.stores.length})
                        </h3>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {orgSettings.stores.map((st) => {
                            const isVisible = orgSettings.storefront.store_visibility?.[st.id] ?? true;
                            return (
                              <label
                                key={st.id}
                                className={`flex items-center justify-between rounded-xl border p-3.5 text-[13px] transition cursor-pointer ${
                                  isVisible
                                    ? "border-accent/40 bg-accent-soft/20"
                                    : "border-line bg-bg/60"
                                }`}
                              >
                                <div className="min-w-0 pr-3">
                                  <div className="font-semibold text-ink truncate">{st.name}</div>
                                  <div className="text-xs text-muted font-mono truncate">/store/{st.public_slug}</div>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={isVisible}
                                  onChange={(e) =>
                                    setOrgSettings((p) => ({
                                      ...p,
                                      storefront: {
                                        ...p.storefront,
                                        store_visibility: {
                                          ...(p.storefront.store_visibility ?? {}),
                                          [st.id]: e.target.checked,
                                        },
                                      },
                                    }))
                                  }
                                  className="h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}

                  {orgTab === "branding" && (
                    <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-3">
                      <label className="block text-[13px] font-semibold text-ink">
                        Organization Logo URL
                        <input
                          value={orgSettings.branding.logo_url}
                          onChange={(e) =>
                            setOrgSettings((p) => ({
                              ...p,
                              branding: { ...p.branding, logo_url: e.target.value },
                            }))
                          }
                          placeholder="https://..."
                          className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                        />
                      </label>
                      <label className="block text-[13px] font-semibold text-ink">
                        Storefront Header Logo URL
                        <input
                          value={orgSettings.branding.storefront_logo_url}
                          onChange={(e) =>
                            setOrgSettings((p) => ({
                              ...p,
                              branding: { ...p.branding, storefront_logo_url: e.target.value },
                            }))
                          }
                          placeholder="https://..."
                          className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                        />
                      </label>
                      <label className="block text-[13px] font-semibold text-ink">
                        Hero Cover Banner Image URL
                        <input
                          value={orgSettings.branding.cover_image_url}
                          onChange={(e) =>
                            setOrgSettings((p) => ({
                              ...p,
                              branding: { ...p.branding, cover_image_url: e.target.value },
                            }))
                          }
                          placeholder="https://..."
                          className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                        />
                      </label>

                      <label className="block text-[13px] font-semibold text-ink">
                        Primary Brand Color
                        <div className="mt-1.5 flex items-center gap-2">
                          <input
                            type="color"
                            value={orgSettings.branding.primary_color || "#111827"}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                branding: { ...p.branding, primary_color: e.target.value },
                              }))
                            }
                            className="h-10 w-12 rounded-xl border border-line p-1 cursor-pointer bg-surface"
                          />
                          <input
                            value={orgSettings.branding.primary_color}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                branding: { ...p.branding, primary_color: e.target.value },
                              }))
                            }
                            className="h-10 flex-1 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-mono text-ink outline-none focus:border-accent"
                          />
                        </div>
                      </label>

                      <label className="block text-[13px] font-semibold text-ink">
                        Secondary Brand Color
                        <div className="mt-1.5 flex items-center gap-2">
                          <input
                            type="color"
                            value={orgSettings.branding.secondary_color || "#4F46E5"}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                branding: { ...p.branding, secondary_color: e.target.value },
                              }))
                            }
                            className="h-10 w-12 rounded-xl border border-line p-1 cursor-pointer bg-surface"
                          />
                          <input
                            value={orgSettings.branding.secondary_color}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                branding: { ...p.branding, secondary_color: e.target.value },
                              }))
                            }
                            className="h-10 flex-1 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-mono text-ink outline-none focus:border-accent"
                          />
                        </div>
                      </label>

                      <label className="block text-[13px] font-semibold text-ink">
                        Accent Highlight Color
                        <div className="mt-1.5 flex items-center gap-2">
                          <input
                            type="color"
                            value={orgSettings.branding.accent_color || "#10B981"}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                branding: { ...p.branding, accent_color: e.target.value },
                              }))
                            }
                            className="h-10 w-12 rounded-xl border border-line p-1 cursor-pointer bg-surface"
                          />
                          <input
                            value={orgSettings.branding.accent_color}
                            onChange={(e) =>
                              setOrgSettings((p) => ({
                                ...p,
                                branding: { ...p.branding, accent_color: e.target.value },
                              }))
                            }
                            className="h-10 flex-1 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-mono text-ink outline-none focus:border-accent"
                          />
                        </div>
                      </label>
                    </div>
                  )}

                  {orgTab === "billing" && (
                    <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-3">
                      {[
                        {
                          id: "organization_pays",
                          title: "Organization Pays (Centralized)",
                          desc: "All member stores inherit your Organization Plan entitlements. Member stores are not billed separately.",
                        },
                        {
                          id: "vendor_pays",
                          title: "Vendor Pays (Independent)",
                          desc: "Each member store subscribes to and pays for its own Store Plan independently.",
                        },
                        {
                          id: "hybrid",
                          title: "Hybrid Coverage",
                          desc: "Core organization plan features are inherited by member stores, while stores can purchase individual add-on upgrades.",
                        },
                      ].map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() =>
                            setOrgSettings((p) => ({
                              ...p,
                              billing_mode: mode.id as typeof p.billing_mode,
                            }))
                          }
                          className={`rounded-2xl border p-4 text-left transition cursor-pointer ${
                            orgSettings.billing_mode === mode.id
                              ? "border-accent bg-accent-soft/40 ring-1 ring-accent/30"
                              : "border-line bg-surface hover:border-slate-300"
                          }`}
                        >
                          <div className="text-[13.5px] font-semibold text-ink">{mode.title}</div>
                          <p className="mt-1.5 text-xs text-muted leading-relaxed">{mode.desc}</p>
                        </button>
                      ))}
                    </div>
                  )}

                  <StickySettingsSaveBar
                    title="Organization Settings"
                    icon={<Building2 size={16} />}
                    saving={savingOrg}
                    isDirty={settingsDirty}
                    cleanLabel="Organization settings synced"
                    saveLabel="Save Settings"
                    formId="org-settings-inline-form"
                    unsavedGuardLabel="Organization settings"
                  />
                </form>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const meta = SECTION_META[activeSection];

  if (activeSection === "hours") {
    return <HoursAvailabilityPanel storeId={storeId} />;
  }

  if (activeSection === "gateways") {
    return (
      <div className="space-y-5 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center gap-3.5">
            <span className="grid size-11 place-items-center rounded-xl bg-accent text-white shadow-2xs">
              <CreditCard size={20} />
            </span>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-ink">{meta.title}</h1>
              <p className="mt-0.5 text-xs text-ink-3">{meta.subtitle}</p>
            </div>
          </div>
          <a
            href={storeSlug ? `/store/${encodeURIComponent(storeSlug)}` : "/store"}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
          >
            <ExternalLink size={14} className="text-accent" />
            Live preview
          </a>
        </div>
        <PaymentGatewaysSection
          rows={rows}
          gatewayConfigs={gatewayConfigs}
          onToggle={toggleGateway}
          onSaveSetup={saveGatewaySetup}
          hideHeader
        />
      </div>
    );
  }

  if (activeSection === "loyalty") {
    return (
      <div className="space-y-5 pb-12">
        <form
          id="loyalty-settings-form"
          onSubmit={(e) => void saveTenantSettings(e)}
          onChange={() => setSettingsDirty(true)}
          className="space-y-6"
        >
          {/* Executive Live Program Telemetry Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs transition hover:border-violet-200 dark:border-slate-800 dark:bg-slate-900">
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-600 to-indigo-600" />
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Program Earning Rate
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-bold ${
                    loyaltyCfg.enabled
                      ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border border-amber-200 bg-amber-50 text-amber-700"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      loyaltyCfg.enabled ? "animate-pulse bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {loyaltyCfg.enabled ? "Active" : "Paused"}
                </span>
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  1 Pt / ₹{loyaltyCfg.earnRupeesPerPoint}
                </span>
                <span className="text-xs font-semibold text-slate-400">spent</span>
              </div>
              <div className="mt-2 flex items-center gap-1.5 text-[11.5px] font-medium text-violet-700 dark:text-violet-400">
                <Coins className="h-3.5 w-3.5" />
                <span>1 Point = ₹{(loyaltyCfg.redeemPaisePerPoint / 100).toFixed(2)} redemption value</span>
              </div>
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs transition hover:border-blue-200 dark:border-slate-800 dark:bg-slate-900">
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-blue-500 to-cyan-500" />
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Enrolled Members
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 border border-blue-100">
                  <Users className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2.5 text-2xl font-extrabold tracking-tight text-slate-900 num dark:text-white">
                {loyaltyMetrics.enrolledMembers.toLocaleString("en-IN")}
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-slate-500">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                <span>Verified POS &amp; Online Storefront profiles</span>
              </div>
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs transition hover:border-indigo-200 dark:border-slate-800 dark:bg-slate-900">
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-indigo-500 to-violet-500" />
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Active Points Liability
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100">
                  <Star className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2.5 text-2xl font-extrabold tracking-tight text-indigo-600 num dark:text-indigo-400">
                {loyaltyMetrics.activePointsBalance.toLocaleString("en-IN")}{" "}
                <span className="text-sm font-bold text-indigo-400">pts</span>
              </div>
              <div className="mt-1.5 text-[11.5px] font-medium text-slate-500">
                Redeemable value:{" "}
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  ₹
                  {((loyaltyMetrics.activePointsBalance * loyaltyCfg.redeemPaisePerPoint) / 100).toLocaleString(
                    "en-IN",
                    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                  )}
                </span>
              </div>
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-amber-200">
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-amber-400 to-orange-500" />
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-3">
                  High-Retention Members
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-100 dark:border-amber-900/50 dark:bg-amber-950/50 dark:text-amber-300">
                  <Star className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2.5 text-2xl font-extrabold tracking-tight text-amber-600 num">
                {loyaltyMetrics.vipMembers.toLocaleString("en-IN")}
              </div>
              <div className="mt-1.5 text-[11.5px] text-ink-3">
                Members holding 250+ loyalty points
              </div>
            </div>
          </div>

          {/* Master Program Switch & Channel Controls */}
          <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xs dark:border-slate-800 dark:bg-slate-900">
            {/* Top Master Bar */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-slate-50/90 via-white to-violet-50/40 px-6 py-5 dark:border-slate-800 dark:from-slate-900 dark:to-slate-900">
              <div className="flex items-center gap-3.5">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-sm shadow-violet-500/20">
                  <Zap size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                      Omnichannel Loyalty &amp; Rewards Engine
                    </h2>
                    <span className="rounded-md bg-violet-50 border border-violet-200/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-violet-700">
                      Real-Time Ledger Sync
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Synchronized across POS Counter Billing and Online Storefront Checkout using customer mobile number
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setLoyaltyCfg((p) => ({ ...p, enabled: !p.enabled }));
                    setSettingsDirty(true);
                  }}
                  className={`inline-flex h-10 items-center gap-3 rounded-xl border px-4 text-xs font-bold transition cursor-pointer ${
                    loyaltyCfg.enabled
                      ? "border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <span>{loyaltyCfg.enabled ? "Program Enabled" : "Enable Loyalty Program"}</span>
                  <span
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      loyaltyCfg.enabled ? "bg-emerald-600" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                        loyaltyCfg.enabled ? "translate-x-4" : "translate-x-1"
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>

            <div className="p-6 space-y-7">
              {/* 3 Channel & Safeguard Switch Cards */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div
                  onClick={() => setLoyaltyCfg((p) => ({ ...p, posEnabled: !p.posEnabled }))}
                  className={`group flex items-start justify-between gap-3.5 rounded-2xl border p-4 transition cursor-pointer ${
                    loyaltyCfg.posEnabled
                      ? "border-violet-200/90 bg-violet-50/25 shadow-2xs dark:border-violet-900/60 dark:bg-violet-950/20"
                      : "border-slate-200/80 bg-slate-50/40 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-800/40"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                        loyaltyCfg.posEnabled
                          ? "border-violet-200 bg-violet-100/80 text-violet-700"
                          : "border-slate-200 bg-white text-slate-400"
                      }`}
                    >
                      <Monitor className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        POS Counter Terminal Accrual &amp; Burn
                      </div>
                      <div className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Cashiers can view live customer balance and redeem points on counter bills
                      </div>
                    </div>
                  </div>
                  <span
                    className={`mt-1 relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      loyaltyCfg.posEnabled ? "bg-violet-600" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                        loyaltyCfg.posEnabled ? "translate-x-4" : "translate-x-1"
                      }`}
                    />
                  </span>
                </div>

                <div
                  onClick={() => setLoyaltyCfg((p) => ({ ...p, onlineEnabled: !p.onlineEnabled }))}
                  className={`group flex items-start justify-between gap-3.5 rounded-2xl border p-4 transition cursor-pointer ${
                    loyaltyCfg.onlineEnabled
                      ? "border-violet-200/90 bg-violet-50/25 shadow-2xs dark:border-violet-900/60 dark:bg-violet-950/20"
                      : "border-slate-200/80 bg-slate-50/40 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-800/40"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                        loyaltyCfg.onlineEnabled
                          ? "border-violet-200 bg-violet-100/80 text-violet-700"
                          : "border-slate-200 bg-white text-slate-400"
                      }`}
                    >
                      <ShoppingBag className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        Online Storefront Self-Redemption
                      </div>
                      <div className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Signed-in shoppers can apply their available loyalty points during checkout
                      </div>
                    </div>
                  </div>
                  <span
                    className={`mt-1 relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      loyaltyCfg.onlineEnabled ? "bg-violet-600" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                        loyaltyCfg.onlineEnabled ? "translate-x-4" : "translate-x-1"
                      }`}
                    />
                  </span>
                </div>

                <div
                  onClick={() => setLoyaltyCfg((p) => ({ ...p, excludeDiscountedItems: !p.excludeDiscountedItems }))}
                  className={`group flex items-start justify-between gap-3.5 rounded-2xl border p-4 transition cursor-pointer ${
                    loyaltyCfg.excludeDiscountedItems
                      ? "border-amber-200/90 bg-amber-50/30 shadow-2xs dark:border-amber-900/60 dark:bg-amber-950/20"
                      : "border-slate-200/80 bg-slate-50/40 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-800/40"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                        loyaltyCfg.excludeDiscountedItems
                          ? "border-amber-200 bg-amber-100/80 text-amber-700"
                          : "border-slate-200 bg-white text-slate-400"
                      }`}
                    >
                      <Tag className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        Exclude Promo-Discounted Orders
                      </div>
                      <div className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Prevent double-discounting when a promotional coupon code is already applied
                      </div>
                    </div>
                  </div>
                  <span
                    className={`mt-1 relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      loyaltyCfg.excludeDiscountedItems ? "bg-amber-600" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                        loyaltyCfg.excludeDiscountedItems ? "translate-x-4" : "translate-x-1"
                      }`}
                    />
                  </span>
                </div>
              </div>

              {/* Side-by-Side Earning Rules vs Redemption Rules */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {/* Left Card: Accrual / Earning Rules */}
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5 space-y-5 dark:border-slate-800 dark:bg-slate-800/30">
                  <div className="flex items-center justify-between border-b border-slate-200/70 pb-3.5 dark:border-slate-800">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200/70">
                        <TrendingUp className="h-4 w-4" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          1. Points Accrual (Earning) Rules
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Define how customers earn reward points on completed purchases
                        </p>
                      </div>
                    </div>
                    <span className="rounded-lg bg-emerald-50 border border-emerald-200/70 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                      {Math.max(1, Math.round((100 / Math.max(1, loyaltyCfg.earnRupeesPerPoint)) * (loyaltyCfg.redeemPaisePerPoint / 100)))}% Base Return
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <label className="block text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                        Spend Required per 1 Point
                      </label>
                      <div className="relative mt-2">
                        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-xs font-bold text-slate-400">
                          ₹
                        </span>
                        <input
                          type="number"
                          min={1}
                          value={loyaltyCfg.earnRupeesPerPoint}
                          onChange={(e) =>
                            setLoyaltyCfg((p) => ({
                              ...p,
                              earnRupeesPerPoint: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                          className="num h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-7 pr-14 text-sm font-bold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center rounded-md bg-slate-100 px-2 my-1.5 text-[10px] font-semibold text-slate-500">
                          = 1 Pt
                        </span>
                      </div>
                      <span className="mt-1.5 block text-[11px] text-slate-500">
                        Every ₹{loyaltyCfg.earnRupeesPerPoint} spent awards 1 Loyalty Point
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <label className="block text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                        Minimum Order Value to Earn
                      </label>
                      <div className="relative mt-2">
                        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-xs font-bold text-slate-400">
                          ₹
                        </span>
                        <input
                          type="number"
                          min={0}
                          value={loyaltyCfg.minOrderToEarnRupees}
                          onChange={(e) =>
                            setLoyaltyCfg((p) => ({
                              ...p,
                              minOrderToEarnRupees: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="num h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-7 pr-16 text-sm font-bold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center rounded-md bg-slate-100 px-2 my-1.5 text-[10px] font-semibold text-slate-500">
                          Min Bill
                        </span>
                      </div>
                      <span className="mt-1.5 block text-[11px] text-slate-500">
                        Invoices below ₹{loyaltyCfg.minOrderToEarnRupees} do not accrue points
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <label className="block text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                        New Member Welcome Bonus
                      </label>
                      <div className="relative mt-2">
                        <input
                          type="number"
                          min={0}
                          value={loyaltyCfg.welcomeBonusPoints}
                          onChange={(e) =>
                            setLoyaltyCfg((p) => ({
                              ...p,
                              welcomeBonusPoints: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="num h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-3 pr-14 text-sm font-bold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center rounded-md bg-emerald-50 px-2 my-1.5 text-[10px] font-bold text-emerald-700">
                          +Pts
                        </span>
                      </div>
                      <span className="mt-1.5 block text-[11px] text-slate-500">
                        Credited on first verified customer enrollment
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <label className="block text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                        First Online Order Bonus
                      </label>
                      <div className="relative mt-2">
                        <input
                          type="number"
                          min={0}
                          value={loyaltyCfg.firstOrderBonusPoints}
                          onChange={(e) =>
                            setLoyaltyCfg((p) => ({
                              ...p,
                              firstOrderBonusPoints: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="num h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-3 pr-14 text-sm font-bold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center rounded-md bg-emerald-50 px-2 my-1.5 text-[10px] font-bold text-emerald-700">
                          +Pts
                        </span>
                      </div>
                      <span className="mt-1.5 block text-[11px] text-slate-500">
                        Extra reward for first web storefront order
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right Card: Redemption & Valuation Rules */}
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-5 space-y-5 dark:border-slate-800 dark:bg-slate-800/30">
                  <div className="flex items-center justify-between border-b border-slate-200/70 pb-3.5 dark:border-slate-800">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200/70">
                        <Gift className="h-4 w-4" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          2. Points Redemption &amp; Valuation Rules
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Control point-to-rupee conversion and bill discount ceilings
                        </p>
                      </div>
                    </div>
                    <span className="rounded-lg bg-indigo-50 border border-indigo-200/70 px-2.5 py-1 text-[11px] font-bold text-indigo-700">
                      1 Pt = ₹{(loyaltyCfg.redeemPaisePerPoint / 100).toFixed(2)}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <label className="block text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                        Redemption Value per 1 Point
                      </label>
                      <div className="relative mt-2">
                        <input
                          type="number"
                          min={1}
                          value={loyaltyCfg.redeemPaisePerPoint}
                          onChange={(e) =>
                            setLoyaltyCfg((p) => ({
                              ...p,
                              redeemPaisePerPoint: Math.max(1, Number(e.target.value) || 100),
                            }))
                          }
                          className="num h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-3 pr-16 text-sm font-bold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center rounded-md bg-indigo-50 px-2 my-1.5 text-[10px] font-bold text-indigo-700">
                          Paise
                        </span>
                      </div>
                      <span className="mt-1.5 block text-[11px] text-slate-500">
                        100 paise = ₹1.00 discount (Currently ₹{(loyaltyCfg.redeemPaisePerPoint / 100).toFixed(2)}/pt)
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <label className="block text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                        Minimum Balance to Redeem
                      </label>
                      <div className="relative mt-2">
                        <input
                          type="number"
                          min={1}
                          value={loyaltyCfg.minRedeemPoints}
                          onChange={(e) =>
                            setLoyaltyCfg((p) => ({
                              ...p,
                              minRedeemPoints: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                          className="num h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-3 pr-14 text-sm font-bold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center rounded-md bg-slate-100 px-2 my-1.5 text-[10px] font-semibold text-slate-600">
                          Pts
                        </span>
                      </div>
                      <span className="mt-1.5 block text-[11px] text-slate-500">
                        Requires at least {loyaltyCfg.minRedeemPoints} pts to unlock redemption
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <label className="block text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                        Max Bill Payable via Points
                      </label>
                      <div className="relative mt-2">
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={loyaltyCfg.maxRedeemPercent}
                          onChange={(e) =>
                            setLoyaltyCfg((p) => ({
                              ...p,
                              maxRedeemPercent: Math.min(100, Math.max(1, Number(e.target.value) || 50)),
                            }))
                          }
                          className="num h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-3 pr-12 text-sm font-bold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center rounded-md bg-slate-100 px-2 my-1.5 text-[10px] font-bold text-slate-600">
                          %
                        </span>
                      </div>
                      <span className="mt-1.5 block text-[11px] text-slate-500">
                        Up to {loyaltyCfg.maxRedeemPercent}% of cart subtotal payable with points
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
                      <label className="block text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                        Max Discount Cap per Bill
                      </label>
                      <div className="relative mt-2">
                        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-xs font-bold text-slate-400">
                          ₹
                        </span>
                        <input
                          type="number"
                          min={10}
                          value={loyaltyCfg.maxRedeemRupeesCap}
                          onChange={(e) =>
                            setLoyaltyCfg((p) => ({
                              ...p,
                              maxRedeemRupeesCap: Math.max(10, Number(e.target.value) || 500),
                            }))
                          }
                          className="num h-10 w-full rounded-xl border border-slate-200 bg-slate-50/50 pl-7 pr-14 text-sm font-bold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center rounded-md bg-slate-100 px-2 my-1.5 text-[10px] font-semibold text-slate-600">
                          Max Cap
                        </span>
                      </div>
                      <span className="mt-1.5 block text-[11px] text-slate-500">
                        Maximum ₹{loyaltyCfg.maxRedeemRupeesCap} loyalty discount per invoice
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 3: Interactive Live Rewards Simulator */}
              <div className="rounded-2xl border border-violet-200/80 bg-gradient-to-r from-violet-50/60 via-indigo-50/40 to-slate-50/60 p-5 shadow-2xs dark:border-violet-900/50 dark:from-slate-900 dark:to-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-violet-600 shadow-2xs border border-violet-100">
                      <Calculator className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold uppercase tracking-wider text-violet-800 dark:text-violet-300">
                          Interactive Bill Accrual &amp; Redemption Simulator
                        </span>
                        <span className="rounded-md bg-white/80 border border-violet-200/70 px-2 py-0.5 text-[10px] font-bold text-violet-700">
                          Live Preview
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        Test how your configured rules apply to a sample customer bill of{" "}
                        <span className="font-extrabold text-slate-900 dark:text-white">
                          ₹{simBillAmount.toLocaleString("en-IN")}
                        </span>
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {[250, 500, 1000, 2500, 5000].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setSimBillAmount(preset)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
                              simBillAmount === preset
                                ? "bg-violet-600 text-white shadow-2xs"
                                : "bg-white/90 text-slate-600 border border-slate-200/80 hover:border-violet-300 hover:text-violet-700"
                            }`}
                          >
                            ₹{preset.toLocaleString("en-IN")}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="rounded-xl bg-white/90 border border-violet-200/70 p-2.5 shadow-2xs">
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Custom Bill (₹)
                      </label>
                      <input
                        type="number"
                        min={50}
                        step={50}
                        value={simBillAmount}
                        onChange={(e) => setSimBillAmount(Math.max(0, Number(e.target.value) || 0))}
                        className="num mt-1 h-8 w-28 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 text-xs font-extrabold text-slate-900 focus:border-violet-500 focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div className="rounded-xl bg-surface border border-emerald-200/80 dark:border-emerald-900/50 px-4 py-2.5 shadow-2xs min-w-[140px]">
                      <span className="text-ink-3 block text-[10px] font-bold uppercase tracking-wider">
                        Base Points Earned
                      </span>
                      <span className="mt-0.5 block text-base font-extrabold text-emerald-600 num">
                        +
                        {simBillAmount >= loyaltyCfg.minOrderToEarnRupees
                          ? Math.floor(simBillAmount / Math.max(1, loyaltyCfg.earnRupeesPerPoint))
                          : 0}{" "}
                        pts
                      </span>
                      <span className="text-[10px] font-medium text-ink-3">
                        1 pt per ₹{loyaltyCfg.earnRupeesPerPoint} spent
                      </span>
                    </div>

                    <div className="rounded-xl bg-white border border-indigo-200/80 px-4 py-2.5 shadow-2xs min-w-[165px]">
                      <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider">
                        Max Redeemable Discount
                      </span>
                      <span className="mt-0.5 block text-base font-extrabold text-indigo-600 num">
                        ₹
                        {Math.min(
                          loyaltyCfg.maxRedeemRupeesCap,
                          Math.floor((simBillAmount * loyaltyCfg.maxRedeemPercent) / 100),
                        )}{" "}
                        <span className="text-xs font-bold text-indigo-400">
                          (
                          {Math.floor(
                            (Math.min(
                              loyaltyCfg.maxRedeemRupeesCap,
                              Math.floor((simBillAmount * loyaltyCfg.maxRedeemPercent) / 100),
                            ) *
                              100) /
                              Math.max(1, loyaltyCfg.redeemPaisePerPoint),
                          )}{" "}
                          pts)
                        </span>
                      </span>
                      <span className="text-[10px] font-medium text-slate-500">
                        Capped at {loyaltyCfg.maxRedeemPercent}% or ₹{loyaltyCfg.maxRedeemRupeesCap}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <StickySettingsSaveBar
            title="Loyalty & Rewards Program"
            icon={<Gift size={16} />}
            saving={savingSettings}
            isDirty={settingsDirty}
            cleanLabel="Synced across POS & Online Storefront"
            saveLabel="Save Loyalty Settings"
            formId="loyalty-settings-form"
            unsavedGuardLabel="Loyalty program settings"
          />
        </form>
      </div>
    );
  }

  const SINGLE_PAGE_SECTIONS: {
    id: TenantSettingsSectionId;
    label: string;
    title: string;
    subtitle: string;
    icon: typeof Store;
    activeIconBg: string;
    idleIconBg: string;
  }[] = [
    {
      id: "regional",
      label: "Business & Regional",
      title: SECTION_META.regional.title,
      subtitle: SECTION_META.regional.subtitle,
      icon: Globe,
      activeIconBg: "bg-emerald-500 text-white",
      idleIconBg: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300",
    },
    {
      id: "ordering",
      label: "Ordering",
      title: SECTION_META.ordering.title,
      subtitle: SECTION_META.ordering.subtitle,
      icon: ShoppingBag,
      activeIconBg: "bg-violet-600 text-white",
      idleIconBg: "bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300",
    },
    {
      id: "pos",
      label: "POS & Terminal",
      title: SECTION_META.pos.title,
      subtitle: SECTION_META.pos.subtitle,
      icon: Monitor,
      activeIconBg: "bg-amber-500 text-white",
      idleIconBg: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300",
    },
    {
      id: "receipt",
      label: "Invoicing & Prefixes",
      title: SECTION_META.receipt.title,
      subtitle: SECTION_META.receipt.subtitle,
      icon: FileText,
      activeIconBg: "bg-blue-600 text-white",
      idleIconBg: "bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300",
    },
    {
      id: "taxes",
      label: "Taxes & GST",
      title: SECTION_META.taxes.title,
      subtitle: SECTION_META.taxes.subtitle,
      icon: Percent,
      activeIconBg: "bg-purple-600 text-white",
      idleIconBg: "bg-purple-50 text-purple-600 dark:bg-purple-950/50 dark:text-purple-300",
    },
    {
      id: "api",
      label: "Alerts & Channels",
      title: SECTION_META.api.title,
      subtitle: SECTION_META.api.subtitle,
      icon: Bell,
      activeIconBg: "bg-rose-500 text-white",
      idleIconBg: "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300",
    },
    {
      id: "security",
      label: "Security & PIN",
      title: SECTION_META.security.title,
      subtitle: SECTION_META.security.subtitle,
      icon: ShieldCheck,
      activeIconBg: "bg-indigo-600 text-white",
      idleIconBg: "bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300",
    },
  ];

  const activeNavMeta =
    SINGLE_PAGE_SECTIONS.find((s) => s.id === activeSection) ?? SINGLE_PAGE_SECTIONS[0];
  const ActiveSectionIcon = activeNavMeta.icon;
  const filteredNavSections = SINGLE_PAGE_SECTIONS.filter((sec) =>
    navSearch.trim() ? sec.label.toLowerCase().includes(navSearch.trim().toLowerCase()) : true,
  );

  return (
    <div className="space-y-6 pb-14">
      {/* Top Header Card */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div className="flex items-start gap-3.5">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-white shadow-sm">
            <Sliders size={20} />
          </span>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">Store settings</h1>
            <p className="mt-0.5 text-[13.5px] text-ink-3">
              Configure business identity, online ordering &amp; routing, POS, invoicing, taxes, and security. Online storefront links live in Online Store → Settings.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full border border-line bg-surface px-3 py-0.5 text-xs font-medium text-ink-2">
                {tenantCfg.tradeName || tenantCfg.businessName || "Main Store"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                <span className="size-1.5 rounded-full bg-emerald-500" />
                Active (live)
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                <Check size={12} />
                {savingSettings ? "Saving..." : "Up to date"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {loadError ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          <Lock size={16} className="shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {/* 2-Column Single-Page Settings Workspace */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[248px_1fr]">
        {/* Left Navigation Card */}
        <aside className="space-y-3 rounded-2xl border border-line bg-surface p-3 shadow-2xs lg:sticky lg:top-16">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
            <input
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder="Find a setting"
              className="h-9 w-full rounded-xl border border-line bg-bg pl-8 pr-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent focus:bg-surface"
            />
          </div>

          <div>
            <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-ink-3">
              SECTIONS
            </div>
            <nav className="mt-1 space-y-1">
              {filteredNavSections.map((sec) => {
                const Icon = sec.icon;
                const isSelected = activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => selectTab(sec.id)}
                    className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13.5px] transition ${
                      isSelected
                        ? "bg-accent-soft font-semibold text-accent"
                        : "font-medium text-ink-2 hover:bg-bg hover:text-ink"
                    }`}
                  >
                    <span
                      className={`grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${
                        isSelected ? "bg-accent text-accent-ink" : sec.idleIconBg
                      }`}
                    >
                      <Icon size={14} strokeWidth={2} />
                    </span>
                    <span className="truncate">{sec.label}</span>
                  </button>
                );
              })}
              {filteredNavSections.length === 0 ? (
                <p className="px-2.5 py-3 text-xs text-ink-3">No matching section</p>
              ) : null}
            </nav>
          </div>

          <div className="border-t border-line pt-2.5">
            <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-ink-3">
              RELATED SETTINGS
            </div>
            <div className="mt-1 space-y-0.5">
              <Link
                href="/settings/hours"
                className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-ink-2 hover:bg-bg hover:text-ink"
              >
                <Clock size={14} className="text-ink-3" />
                <span>Hours &amp; availability</span>
              </Link>
              <Link
                href="/online-store"
                className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-ink-2 hover:bg-bg hover:text-ink"
              >
                <Store size={14} className="text-ink-3" />
                <span>Online store &amp; links</span>
              </Link>
              <Link
                href="/settings/account"
                className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-ink-2 hover:bg-bg hover:text-ink"
              >
                <ShieldCheck size={14} className="text-ink-3" />
                <span>Account profile</span>
              </Link>
            </div>
          </div>
        </aside>

        {/* Right Workspace Column */}
        <form
          id="tenant-settings-form"
          onSubmit={(e) => void saveTenantSettings(e)}
          onChange={() => setSettingsDirty(true)}
          className="min-w-0 space-y-5"
        >
          {/* Active Section Banner Header */}
          <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface px-6 py-4 shadow-2xs">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink shadow-2xs">
              <ActiveSectionIcon size={18} />
            </span>
            <div>
              <h2 className="text-[16px] font-semibold text-ink">{activeNavMeta.title}</h2>
              <p className="mt-0.5 text-[13px] text-ink-3">{activeNavMeta.subtitle}</p>
            </div>
          </div>

          {/* SECTION 1: BUSINESS & REGIONAL (regional) */}
          {activeSection === "regional" ? (
            <div className="space-y-5">
              <div className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="flex items-start gap-3 border-b border-line pb-4">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink-2">
                    <Building2 size={16} />
                  </span>
                  <div>
                    <h3 className="text-[15.5px] font-semibold text-ink">Business details</h3>
                    <p className="mt-0.5 text-[13px] text-ink-3">
                      Legal entity details displayed on tax invoices and POS counter receipts. Online storefront links &amp; branding live in Online Store → Settings.
                    </p>
                  </div>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="block text-[13.5px] font-semibold text-ink-2">
                    Trade / Brand name *
                    <input
                      value={tenantCfg.tradeName}
                      onChange={(e) => setTenantCfg({ ...tenantCfg, tradeName: e.target.value })}
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-[13.5px] font-semibold text-ink-2">
                    Legal business name *
                    <input
                      value={tenantCfg.businessName}
                      onChange={(e) => setTenantCfg({ ...tenantCfg, businessName: e.target.value })}
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-[13.5px] font-semibold text-ink-2">
                    Support email
                    <input
                      type="email"
                      value={tenantCfg.supportEmail}
                      onChange={(e) => setTenantCfg({ ...tenantCfg, supportEmail: e.target.value })}
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-[13.5px] font-semibold text-ink-2">
                    Customer care phone
                    <input
                      value={tenantCfg.supportPhone}
                      onChange={(e) => setTenantCfg({ ...tenantCfg, supportPhone: e.target.value })}
                      className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-[13.5px] font-semibold text-ink-2 sm:col-span-2">
                    Registered street address
                    <input
                      value={tenantCfg.registeredAddress}
                      onChange={(e) => setTenantCfg({ ...tenantCfg, registeredAddress: e.target.value })}
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>

                {/* Governance: Owner Approval for Deletion */}
                <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/60 p-4">
                  <div>
                    <p className="text-[13.5px] font-semibold text-ink">Require owner approval for deletion</p>
                    <p className="mt-0.5 text-[12px] text-ink-3">
                      When enabled, non-owner staff requests to delete a warehouse or branch are queued for owner approval instead of deleting immediately.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean((tenantCfg as any).requireOwnerApprovalForDeletion)}
                    onClick={() =>
                      setTenantCfg({
                        ...tenantCfg,
                        requireOwnerApprovalForDeletion: !Boolean((tenantCfg as any).requireOwnerApprovalForDeletion),
                      } as any)
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      Boolean((tenantCfg as any).requireOwnerApprovalForDeletion) ? "bg-accent" : "bg-line"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-surface shadow-xs transition-transform ${
                        Boolean((tenantCfg as any).requireOwnerApprovalForDeletion) ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="block text-[13.5px] font-semibold text-ink-2">
                    Place of supply (GST State Code)
                    <select
                      value={formatGstStateLabel(tenantCfg.stateCode)}
                      onChange={(e) => setTenantCfg({ ...tenantCfg, stateCode: e.target.value })}
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    >
                      {INDIAN_GST_STATES.map((st) => (
                        <option key={st.code} value={st.label}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="block text-[13.5px] font-semibold text-ink">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="settings-base-currency">Base currency</label>
                      <Link
                        href="/settings/localization"
                        className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] font-semibold text-accent hover:underline"
                      >
                        Languages &amp; Currency
                        <ArrowRight size={12} />
                      </Link>
                    </div>
                    {(() => {
                      const rawCur = String(tenantCfg.currency || "").trim();
                      const rawUpper = rawCur.toUpperCase();
                      const matched = activePlatformCurrencies.find((c) => {
                        const codeUpper = c.code.toUpperCase();
                        const formatted = `${c.code} (${c.symbol})`.toUpperCase();
                        return (
                          rawUpper === codeUpper ||
                          rawUpper === formatted ||
                          rawUpper.startsWith(`${codeUpper} `) ||
                          rawUpper.startsWith(`${codeUpper}(`) ||
                          rawUpper.includes(`(${codeUpper})`) ||
                          (c.symbol && rawCur.includes(c.symbol))
                        );
                      });
                      const selectValue = matched
                        ? `${matched.code} (${matched.symbol})`
                        : activePlatformCurrencies[0]
                          ? `${activePlatformCurrencies[0].code} (${activePlatformCurrencies[0].symbol})`
                          : rawCur || "INR (₹)";
                      return (
                        <select
                          id="settings-base-currency"
                          value={selectValue}
                          onChange={(e) => setTenantCfg({ ...tenantCfg, currency: e.target.value })}
                          className="mt-1.5 h-11 w-full cursor-pointer rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                        >
                          {activePlatformCurrencies.map((c) => (
                            <option key={c.code} value={`${c.code} (${c.symbol})`}>
                              {c.code} ({c.symbol}) — {c.name}
                            </option>
                          ))}
                        </select>
                      );
                    })()}
                  </div>
                  <label className="block text-[13.5px] font-semibold text-ink-2">
                    Store timezone
                    <select
                      value={tenantCfg.timezone}
                      onChange={(e) => setTenantCfg({ ...tenantCfg, timezone: e.target.value })}
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    >
                      <option value="Asia/Kolkata (IST +05:30)">Asia/Kolkata (IST +05:30)</option>
                      <option value="Asia/Dubai (GST +04:00)">Asia/Dubai (GST +04:00)</option>
                      <option value="UTC">UTC</option>
                    </select>
                  </label>
                  <label className="block text-[13.5px] font-semibold text-ink-2">
                    Financial year start
                    <select
                      value={tenantCfg.fiscalYearStart}
                      onChange={(e) => setTenantCfg({ ...tenantCfg, fiscalYearStart: e.target.value })}
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    >
                      <option value="April 1">April 1 (India FY)</option>
                      <option value="January 1">January 1 (Calendar Year)</option>
                    </select>
                  </label>
                </div>
              </div>

              {/* Visual identity card */}
              <div className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="flex items-start gap-3 border-b border-line pb-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                    <ImageIcon size={18} />
                  </span>
                  <div>
                    <h3 className="text-[15.5px] font-semibold text-ink">Visual identity</h3>
                    <p className="mt-0.5 text-[13px] text-ink-3">
                      Store logo and sizing across left navigation, POS header, Store Display (SDS), and Token Display.
                    </p>
                  </div>
                </div>

                <div className="grid gap-5 md:grid-cols-2">
                  {/* Store logo (Light theme) */}
                  <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[14px] font-semibold text-ink">Store logo (Light theme)</div>
                        <p className="mt-0.5 text-[12.5px] text-ink-3">
                          PNG, JPG, WebP, or SVG shown in light mode across sidebar, POS, SDS, and Token Board.
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                        LIGHT MODE
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex h-16 w-32 shrink-0 items-center justify-center rounded-xl border border-dashed border-line bg-white p-2">
                        {tenantCfg.logoUrl || storeLogoUrl ? (
                          <img
                            src={tenantCfg.logoUrl || storeLogoUrl || ""}
                            alt="Store Light Logo"
                            className="max-h-12 max-w-full object-contain"
                          />
                        ) : (
                          <Store size={20} className="text-slate-300" />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-soft px-3.5 text-[13px] font-semibold text-accent hover:opacity-90">
                          <span>Choose File</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            onChange={async (event) => {
                              const file = event.target.files?.[0];
                              event.target.value = "";
                              if (!file) return;
                              const form = new FormData();
                              form.append("logo", file);
                              form.append("slot", "light");
                              const res = await fetch("/api/v1/auth/logo", {
                                method: "POST",
                                credentials: "include",
                                headers: { Accept: "application/json", "X-XSRF-TOKEN": token() },
                                body: form,
                              });
                              const body = await res.json().catch(() => ({}));
                              const nextUrl = body?.data?.url;
                              if (res.ok && nextUrl) {
                                setStoreLogoUrl(nextUrl);
                                setTenantCfg((prev) => ({ ...prev, logoUrl: nextUrl }));
                                try {
                                  window.localStorage.setItem("selfx.logo", nextUrl);
                                  window.dispatchEvent(
                                    new CustomEvent("selfx-logo-changed", {
                                      detail: {
                                        logoUrl: nextUrl,
                                        darkLogoUrl: tenantCfg.darkLogoUrl,
                                        logoWidthPx: tenantCfg.logoWidthPx || 40,
                                        showStoreNameWithLogo: tenantCfg.showStoreNameWithLogo,
                                      },
                                    }),
                                  );
                                } catch {}
                                setNotice({ text: "Light theme logo uploaded & synced across all displays.", tone: "ok" });
                              } else {
                                setNotice({ text: body?.error?.message || "Could not upload light logo.", tone: "bad" });
                              }
                            }}
                          />
                        </label>
                        {tenantCfg.logoUrl || storeLogoUrl ? (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await fetch("/api/v1/auth/logo", {
                                method: "POST",
                                credentials: "include",
                                headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token() },
                                body: JSON.stringify({ slot: "light", clear: true }),
                              });
                              if (res.ok) {
                                setStoreLogoUrl(null);
                                setTenantCfg((prev) => ({ ...prev, logoUrl: "" }));
                                try {
                                  window.localStorage.removeItem("selfx.logo");
                                  window.dispatchEvent(new CustomEvent("selfx-logo-changed", { detail: { logoUrl: "" } }));
                                } catch {}
                                setNotice({ text: "Light logo removed.", tone: "ok" });
                              }
                            }}
                            className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink-2 hover:bg-bg cursor-pointer"
                          >
                            Remove
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Store logo (Dark theme) */}
                  <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[14px] font-semibold text-ink">Store logo (Dark theme)</div>
                        <p className="mt-0.5 text-[12.5px] text-ink-3">
                          PNG, JPG, WebP, or SVG shown when POS, Store Display, or Token TV is in dark mode.
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-900 px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-white dark:border dark:border-line">
                        DARK MODE
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex h-16 w-32 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-[#0f172a] p-2">
                        {tenantCfg.darkLogoUrl ? (
                          <img
                            src={tenantCfg.darkLogoUrl}
                            alt="Store Dark Logo"
                            className="max-h-12 max-w-full object-contain"
                          />
                        ) : (
                          <Store size={20} className="text-slate-600" />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-soft px-3.5 text-[13px] font-semibold text-accent hover:opacity-90">
                          <span>Choose File</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            className="hidden"
                            onChange={async (event) => {
                              const file = event.target.files?.[0];
                              event.target.value = "";
                              if (!file) return;
                              const form = new FormData();
                              form.append("logo", file);
                              form.append("slot", "dark");
                              const res = await fetch("/api/v1/auth/logo", {
                                method: "POST",
                                credentials: "include",
                                headers: { Accept: "application/json", "X-XSRF-TOKEN": token() },
                                body: form,
                              });
                              const body = await res.json().catch(() => ({}));
                              const nextUrl = body?.data?.url;
                              if (res.ok && nextUrl) {
                                setTenantCfg((prev) => ({ ...prev, darkLogoUrl: nextUrl }));
                                try {
                                  window.localStorage.setItem("selfx.logo_dark", nextUrl);
                                  window.dispatchEvent(
                                    new CustomEvent("selfx-logo-changed", {
                                      detail: {
                                        logoUrl: tenantCfg.logoUrl || storeLogoUrl || "",
                                        darkLogoUrl: nextUrl,
                                        logoWidthPx: tenantCfg.logoWidthPx || 40,
                                        showStoreNameWithLogo: tenantCfg.showStoreNameWithLogo,
                                      },
                                    }),
                                  );
                                } catch {}
                                setNotice({ text: "Dark theme logo uploaded & synced across all displays.", tone: "ok" });
                              } else {
                                setNotice({ text: body?.error?.message || "Could not upload dark logo.", tone: "bad" });
                              }
                            }}
                          />
                        </label>
                        {tenantCfg.darkLogoUrl ? (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await fetch("/api/v1/auth/logo", {
                                method: "POST",
                                credentials: "include",
                                headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token() },
                                body: JSON.stringify({ slot: "dark", clear: true }),
                              });
                              if (res.ok) {
                                setTenantCfg((prev) => ({ ...prev, darkLogoUrl: "" }));
                                try {
                                  window.localStorage.removeItem("selfx.logo_dark");
                                  window.dispatchEvent(new CustomEvent("selfx-logo-changed", { detail: { darkLogoUrl: "" } }));
                                } catch {}
                                setNotice({ text: "Dark logo removed.", tone: "ok" });
                              }
                            }}
                            className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink-2 hover:bg-bg cursor-pointer"
                          >
                            Remove
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Width & Store Name Visibility */}
                <div className="grid items-start gap-5 sm:grid-cols-2">
                  <div>
                    <label className="block text-[13.5px] font-semibold text-ink">Logo width (px)</label>
                    <p className="mt-0.5 text-[12.5px] text-ink-3">
                      Maximum display width in pixels (24–360). Height scales automatically to match your logo.
                    </p>
                    <input
                      type="number"
                      min={24}
                      max={360}
                      value={tenantCfg.logoWidthPx}
                      onChange={(e) =>
                        setTenantCfg((prev) => ({
                          ...prev,
                          logoWidthPx: Math.max(24, Math.min(360, Number(e.target.value) || 40)),
                        }))
                      }
                      className="mt-2 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-semibold text-ink outline-none focus:border-accent"
                    />
                  </div>

                  <div className="pt-1">
                    <div className="text-[13.5px] font-semibold text-ink">Show store name next to logo</div>
                    <label className="mt-2.5 flex cursor-pointer items-center gap-2.5 text-[13.5px] text-ink-2">
                      <input
                        type="checkbox"
                        checked={tenantCfg.showStoreNameWithLogo}
                        onChange={(e) =>
                          setTenantCfg((prev) => ({ ...prev, showStoreNameWithLogo: e.target.checked }))
                        }
                        className="size-4 rounded accent-[var(--accent)]"
                      />
                      <span>When off, only the logo appears in navigation and headers.</span>
                    </label>
                  </div>
                </div>

                {/* Dual-Mode Preview */}
                <div className="space-y-3 rounded-2xl border border-dashed border-line bg-bg/50 p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">PREVIEW</div>
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">LIGHT MODE</span>
                      <div className="mt-2.5 flex items-center gap-2.5">
                        {tenantCfg.logoUrl || storeLogoUrl ? (
                          <img
                            src={tenantCfg.logoUrl || storeLogoUrl || ""}
                            alt="Light preview"
                            style={{ maxWidth: `${Math.min(180, tenantCfg.logoWidthPx || 40)}px` }}
                            className="h-9 w-auto rounded-lg object-contain"
                          />
                        ) : (
                          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-[13px] font-semibold text-accent-ink">
                            {(tenantCfg.tradeName || tenantCfg.businessName || "S").slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        {tenantCfg.showStoreNameWithLogo ? (
                          <span className="truncate text-[14.5px] font-semibold text-slate-900">
                            {tenantCfg.tradeName || tenantCfg.businessName || "Your Store"}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-4 text-white">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">DARK MODE</span>
                      <div className="mt-2.5 flex items-center gap-2.5">
                        {tenantCfg.darkLogoUrl || tenantCfg.logoUrl || storeLogoUrl ? (
                          <img
                            src={tenantCfg.darkLogoUrl || tenantCfg.logoUrl || storeLogoUrl || ""}
                            alt="Dark preview"
                            style={{ maxWidth: `${Math.min(180, tenantCfg.logoWidthPx || 40)}px` }}
                            className="h-9 w-auto rounded-lg object-contain"
                          />
                        ) : (
                          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-[13px] font-semibold text-accent-ink">
                            {(tenantCfg.tradeName || tenantCfg.businessName || "S").slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        {tenantCfg.showStoreNameWithLogo ? (
                          <span className="truncate text-[14.5px] font-semibold text-white">
                            {tenantCfg.tradeName || tenantCfg.businessName || "Your Store"}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Brand Accent Colour (moved from removed Theme tab) */}
              <div className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="flex items-start gap-3 border-b border-line pb-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                    <Palette size={18} />
                  </span>
                  <div>
                    <h3 className="text-[15.5px] font-semibold text-ink">Brand accent colour</h3>
                    <p className="mt-0.5 text-[13px] text-ink-3">
                      Primary accent colour used for active navigation, buttons, badges, and highlights across your console.
                    </p>
                  </div>
                </div>
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                  {THEME_PALETTES.map((pal) => {
                    const active = currentAccent === pal.id;
                    return (
                      <button
                        key={pal.id}
                        type="button"
                        onClick={() => {
                          document.documentElement.dataset.accent = pal.id;
                          document.documentElement.style.removeProperty("--accent");
                          document.documentElement.style.removeProperty("--accent-soft");
                          window.localStorage.removeItem("selfx-console-custom-color");
                          window.localStorage.setItem("selfx-console-accent", pal.id);
                          window.localStorage.setItem("selfx-accent", pal.id);
                          setCurrentAccent(pal.id);
                          setTenantCfg((prev) => ({ ...prev, themeAccent: pal.id }));
                          document.querySelectorAll("[data-accent]").forEach((el) => {
                            el.setAttribute("data-accent", pal.id);
                          });
                          setNotice({ text: `Applied ${pal.label} accent palette. Click Save Settings to persist.`, tone: "ok" });
                        }}
                        className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 text-left transition ${
                          active
                            ? "border-accent bg-accent-soft/60 ring-1 ring-accent/25"
                            : "border-line bg-surface hover:border-accent/40 hover:bg-bg/50"
                        }`}
                      >
                        <span
                          className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl text-white shadow-2xs"
                          style={{ backgroundColor: pal.hex }}
                        >
                          {active ? <Check size={15} strokeWidth={2.5} /> : null}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold text-ink">{pal.label}</div>
                          <div className="mt-0.5 text-[12px] text-ink-3">{pal.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {/* SECTION 2: ORDERING (ordering) */}
          {activeSection === "ordering" ? (
            <div className="space-y-5">
              {/* 1 & 2: Online Order Fulfillment Routing + Multi-Node Split-Order Checkout */}
              <OperatingProfilePanel
                registerSave={registerOperatingProfileSave}
                showTrackingLiveMap={showTrackingLiveMap}
                onShowTrackingLiveMapLoaded={setShowTrackingLiveMap}
              />

              {/* 3: Include Kiosk Pickup Orders on Store Display */}
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                      <Monitor size={18} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[14.5px] font-semibold text-ink">
                          Include Kiosk Pickup Orders on Store Display
                        </h3>
                        {storeLocationRole === "warehouse" ? (
                          <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                            Warehouse Active · Online Only
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-ink-3">
                        Retail Store locations only. When enabled, self-service kiosk pickup orders appear alongside online orders on this store&apos;s Store Display (/store-display). Warehouses always show routed Online Orders only.
                      </p>
                      <div className="mt-2">
                        <Link
                          href={storeId ? `/store-display?store_id=${storeId}` : "/store-display"}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-semibold text-accent hover:underline"
                        >
                          Open Store Display
                          <ExternalLink size={12} />
                        </Link>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5 self-end sm:self-center">
                    <span className="text-[12px] font-medium text-ink-3">
                      {savingStoreDisplay
                        ? "Saving..."
                        : storeDisplayCfg.show_kiosk_pickup
                          ? "Enabled"
                          : "Off"}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={storeDisplayCfg.show_kiosk_pickup}
                      aria-label="Include Kiosk Pickup Orders on Store Display"
                      disabled={savingStoreDisplay}
                      onClick={() => void handleToggleStoreDisplayFlag("show_kiosk_pickup")}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        storeDisplayCfg.show_kiosk_pickup ? "bg-accent" : "bg-line"
                      }`}
                    >
                      <span
                        className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
                          storeDisplayCfg.show_kiosk_pickup ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>

              {/* 3B: Store Display — Include POS Counter Orders (Retail Stores only) */}
              <div className="rounded-xl border border-line bg-surface p-4 shadow-2xs">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                      <ShoppingBag size={18} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[14.5px] font-semibold text-ink">
                          Include POS Counter Orders on Store Display
                        </h3>
                        {storeLocationRole === "warehouse" ? (
                          <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                            Warehouse Active · Online Only
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-ink-3">
                        Retail Store locations only. When enabled, billed POS counter orders appear on this store&apos;s Store Display Kanban (/store-display) so packers and counter staff can track preparation and pickup handoff.
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5 self-end sm:self-center">
                    <span className="text-[12px] font-medium text-ink-3">
                      {savingStoreDisplay
                        ? "Saving..."
                        : storeDisplayCfg.show_pos_orders
                          ? "Enabled"
                          : "Off"}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={storeDisplayCfg.show_pos_orders}
                      aria-label="Include POS Counter Orders on Store Display"
                      disabled={savingStoreDisplay}
                      onClick={() => void handleToggleStoreDisplayFlag("show_pos_orders")}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        storeDisplayCfg.show_pos_orders ? "bg-accent" : "bg-line"
                      }`}
                    >
                      <span
                        className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
                          storeDisplayCfg.show_pos_orders ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>

              {/* 4: Supplier Delivery QR Verification (Full-width horizontal row) */}
              <div className="flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-surface p-4 shadow-2xs">
                <div className="flex min-w-0 items-center gap-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                    <QrCode size={18} />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-[14.5px] font-semibold text-ink">
                      Supplier Delivery QR Verification
                    </h3>
                    <p className="mt-0.5 text-[12.5px] text-ink-3">
                      Show a delivery QR code to suppliers when marking a PO delivered so staff can scan it to open and print the GRN instantly.
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  <span className="text-[12px] font-medium text-ink-3">
                    {tenantCfg.supplierDeliveryQrEnabled ? "On" : "Off"}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={tenantCfg.supplierDeliveryQrEnabled}
                    aria-label="Supplier Delivery QR Verification"
                    onClick={() =>
                      setTenantCfg({
                        ...tenantCfg,
                        supplierDeliveryQrEnabled: !tenantCfg.supplierDeliveryQrEnabled,
                      })
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
                      tenantCfg.supplierDeliveryQrEnabled ? "bg-accent" : "bg-line"
                    }`}
                  >
                    <span
                      className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
                        tenantCfg.supplierDeliveryQrEnabled ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* 5: Show Live Map on Order Tracking Page (Full-width horizontal row) */}
              <div className="flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-surface p-4 shadow-2xs">
                <div className="flex min-w-0 items-center gap-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                    <MapPin size={18} />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-[14.5px] font-semibold text-ink">
                      Show Live Map on Order Tracking Page
                    </h3>
                    <p className="mt-0.5 text-[12.5px] text-ink-3">
                      Display the interactive delivery route map on customer order tracking links. Turn off for a simpler status-only tracking page.
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  <span className="text-[12px] font-medium text-ink-3">
                    {showTrackingLiveMap ? "On" : "Off"}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showTrackingLiveMap}
                    aria-label="Show Live Map on Order Tracking Page"
                    onClick={() => setShowTrackingLiveMap((v) => !v)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
                      showTrackingLiveMap ? "bg-accent" : "bg-line"
                    }`}
                  >
                    <span
                      className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
                        showTrackingLiveMap ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* SECTION 3: POS & TERMINAL (pos) */}
          {activeSection === "pos" ? (
            <div className="space-y-5">
              {/* 3.0 POS & shifts + Receipt printing */}
              <div className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                    <Shield size={18} />
                  </span>
                  <div>
                    <h3 className="text-[15.5px] font-semibold text-ink">POS &amp; shifts</h3>
                    <p className="mt-0.5 text-[13px] text-ink-3">
                      Shift enforcement and checkout receipt printing behavior on the point of sale.
                    </p>
                  </div>
                </div>

                {/* Row 1: Require open shift for POS */}
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-bg/40 p-4">
                  <div className="flex items-start gap-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300">
                      <Shield size={18} />
                    </span>
                    <div>
                      <div className="text-[14.5px] font-semibold text-ink">Require open shift for POS</div>
                      <p className="mt-0.5 text-[13px] text-ink-3">
                        When enabled, staff cannot add orders or charge on the POS until a shift is opened for the current branch. Guest online ordering is not affected.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={(posCfg as any).requireOpenShift !== false}
                    onClick={() => updatePosCfg({ requireOpenShift: (posCfg as any).requireOpenShift === false } as any)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      (posCfg as any).requireOpenShift !== false ? "bg-accent" : "bg-line"
                    }`}
                  >
                    <span
                      className={`inline-block size-4 rounded-full bg-surface shadow-xs transition-transform ${
                        (posCfg as any).requireOpenShift !== false ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                {/* Row 2: Receipt printing (After checkout) */}
                <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
                  <div className="flex items-start gap-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300">
                      <Printer size={18} />
                    </span>
                    <div>
                      <div className="text-[14.5px] font-semibold text-ink">Receipt printing</div>
                      <p className="mt-0.5 text-[13px] text-ink-3">
                        Browser print opens the system dialog. Thermal (silent) sends receipts to your configured receipt printer via Print Agent — no dialog.
                      </p>
                    </div>
                  </div>
                  <label className="block pl-0 text-[13px] font-semibold text-ink-2 sm:pl-13">
                    After checkout
                    <select
                      value={(posCfg as any).receiptPrintMode ?? "preview"}
                      onChange={(e) => updatePosCfg({ receiptPrintMode: e.target.value } as any)}
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                    >
                      <option value="browser_direct">Print directly (browser print dialog)</option>
                      <option value="preview">Show receipt preview first</option>
                      <option value="silent_thermal">Silent thermal print (Print Agent)</option>
                    </select>
                  </label>

                  {/* Consolidated Receipt & Printing Cross-Link */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/25 bg-accent-soft/40 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink">
                        <Printer size={16} />
                      </span>
                      <div>
                        <p className="text-[13px] font-semibold text-ink">
                          Receipt layout, paper width, GST breakup &amp; auto-print rules
                        </p>
                        <p className="text-[12px] text-ink-3">
                          Managed centrally in Receipt &amp; Printing Setup so POS, Kiosk, and Online slips stay in sync.
                        </p>
                      </div>
                    </div>
                    <Link
                      href="/printer-setup"
                      className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-3.5 text-[12.5px] font-semibold text-white transition hover:bg-accent-hover"
                    >
                      Open Receipt &amp; Printing
                      <ArrowRight size={13} />
                    </Link>
                  </div>
                </div>
              </div>

              {/* 3.1 Redesigned Web POS Supervisor Lock Card */}
              {(() => {
                const hasWebPosPin = Boolean(
                  (posCfg as Record<string, unknown>).has_supervisor_pin ??
                    (posCfg as Record<string, unknown>).has_pos_pin,
                );
                const pinLengthValid = /^\d{4}$/.test(webPosPinDraft);
                const pinMismatch =
                  webPosPinConfirm.length > 0 && webPosPinDraft !== webPosPinConfirm;
                const pinMatched = pinLengthValid && webPosPinDraft === webPosPinConfirm;

                return (
                  <div className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                    {/* Header Row */}
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                      <div className="flex items-start gap-3.5">
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                          <Lock size={18} />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-[15.5px] font-semibold text-ink">
                              Web POS Supervisor Lock
                            </h3>
                            <span className="inline-flex items-center rounded-full border border-accent/30 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                              Web POS Only
                            </span>
                            {hasWebPosPin ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                <span className="size-1.5 rounded-full bg-emerald-500" />
                                PIN Active
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
                                <span className="size-1.5 rounded-full bg-amber-500" />
                                Not Configured
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
                            Browser Web POS uses this 4-digit supervisor PIN. Native POS App terminals manage their own device PIN under{" "}
                            <Link
                              href="/pos-terminals"
                              className="font-semibold text-accent hover:underline"
                            >
                              POS Terminals
                            </Link>
                            .
                          </p>
                        </div>
                      </div>

                      {hasWebPosPin ? (
                        <button
                          type="button"
                          disabled={clearingWebPosPin || savingSettings}
                          onClick={() => void handleClearWebPosPin()}
                          className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/75 px-3.5 text-[12.5px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300 dark:hover:bg-rose-950/60"
                        >
                          {clearingWebPosPin ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Trash2 size={14} />
                          )}
                          <span>{clearingWebPosPin ? "Clearing..." : "Clear PIN"}</span>
                        </button>
                      ) : null}
                    </div>

                    {/* Masked 4-Digit PIN + Confirm PIN Inputs */}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="web-pos-pin-input"
                          className="block text-[13px] font-semibold text-ink-2"
                        >
                          {hasWebPosPin ? "New 4-Digit PIN" : "4-Digit Supervisor PIN"}
                        </label>
                        <div className="relative mt-1.5">
                          <input
                            id="web-pos-pin-input"
                            type={showWebPosPin ? "text" : "password"}
                            inputMode="numeric"
                            autoComplete="new-password"
                            maxLength={4}
                            value={webPosPinDraft}
                            onChange={(e) =>
                              setWebPosPinDraft(e.target.value.replace(/\D/g, "").slice(0, 4))
                            }
                            placeholder={hasWebPosPin ? "•••• (enter 4 digits to rotate)" : "Enter 4-digit PIN"}
                            className="num h-11 w-full rounded-xl border border-line bg-bg/50 pl-3.5 pr-11 font-mono text-[15px] tracking-[0.25em] text-ink placeholder:font-sans placeholder:text-[13px] placeholder:tracking-normal placeholder:text-ink-3 outline-none transition focus:border-accent focus:bg-surface"
                          />
                          <button
                            type="button"
                            onClick={() => setShowWebPosPin((v) => !v)}
                            aria-label={showWebPosPin ? "Hide PIN" : "Show PIN"}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-ink-3 transition hover:bg-bg hover:text-ink"
                          >
                            {showWebPosPin ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                        <p className="mt-1.5 text-[11.5px] text-ink-3">
                          Strictly 4 digits (0–9). Stored hashed on the server and never shown in plain text.
                        </p>
                      </div>

                      <div>
                        <label
                          htmlFor="web-pos-pin-confirm"
                          className="block text-[13px] font-semibold text-ink-2"
                        >
                          Confirm 4-Digit PIN
                        </label>
                        <div className="relative mt-1.5">
                          <input
                            id="web-pos-pin-confirm"
                            type={showWebPosPin ? "text" : "password"}
                            inputMode="numeric"
                            autoComplete="new-password"
                            maxLength={4}
                            value={webPosPinConfirm}
                            onChange={(e) =>
                              setWebPosPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 4))
                            }
                            placeholder="Re-enter 4-digit PIN"
                            className={`num h-11 w-full rounded-xl border bg-bg/50 pl-3.5 pr-11 font-mono text-[15px] tracking-[0.25em] text-ink placeholder:font-sans placeholder:text-[13px] placeholder:tracking-normal placeholder:text-ink-3 outline-none transition focus:bg-surface ${
                              pinMismatch
                                ? "border-rose-400 focus:border-rose-500"
                                : pinMatched
                                  ? "border-emerald-400 focus:border-emerald-500"
                                  : "border-line focus:border-accent"
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowWebPosPin((v) => !v)}
                            aria-label={showWebPosPin ? "Hide confirm PIN" : "Show confirm PIN"}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-ink-3 transition hover:bg-bg hover:text-ink"
                          >
                            {showWebPosPin ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                        <p className="mt-1.5 text-[11.5px]">
                          {pinMismatch ? (
                            <span className="font-medium text-rose-600 dark:text-rose-400">
                              PINs do not match.
                            </span>
                          ) : pinMatched ? (
                            <span className="font-medium text-emerald-600 dark:text-emerald-400">
                              4-digit PIN matched — click Save Settings below to activate.
                            </span>
                          ) : webPosPinDraft.length > 0 && !pinLengthValid ? (
                            <span className="font-medium text-amber-600 dark:text-amber-400">
                              Enter all 4 digits ({webPosPinDraft.length}/4).
                            </span>
                          ) : (
                            <span className="text-ink-3">
                              Leave blank to keep your existing PIN unchanged.
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    {/* Compact 2x2 Protected Actions Grid */}
                    <div className="space-y-2.5 rounded-2xl border border-line bg-bg/40 p-4">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">
                        What this Web POS Lock protects
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {(
                          [
                            {
                              title: "Lock Register Screen",
                              desc: "Unlock browser register after manual lock or inactivity timeout",
                              icon: Lock,
                            },
                            {
                              title: "Void / Cancel Bill",
                              desc: "Approve cancelling or voiding completed counter bills",
                              icon: Shield,
                            },
                            {
                              title: "Manual Discount Override",
                              desc: "Authorize cashier cart discounts within store limits",
                              icon: Percent,
                            },
                            {
                              title: "Cash Drawer Open",
                              desc: "Protect no-sale drawer kicks and cash drop audits",
                              icon: Banknote,
                            },
                          ] as const
                        ).map((item) => {
                          const ItemIcon = item.icon;
                          return (
                            <div
                              key={item.title}
                              className="flex items-start gap-2.5 rounded-xl border border-line bg-surface px-3 py-2.5"
                            >
                              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                                <ItemIcon size={14} />
                              </span>
                              <div className="min-w-0">
                                <div className="text-[12.5px] font-semibold text-ink">
                                  {item.title}
                                </div>
                                <div className="text-[11.5px] leading-snug text-ink-3">
                                  {item.desc}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 3E. Weighing Scale & Variable-Weight Labels */}
              <div className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
                      <Scale size={18} />
                    </span>
                    <div>
                      <h3 className="text-[15.5px] font-semibold text-ink">
                        Enable weighing scale &amp; labels
                      </h3>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-ink-3">
                        Shows the weighing station and scale connection in the POS. Works with Essae, TVS, CAS &amp; COM/USB scales. Manual weight entry works even when off.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={scaleCfg.enabled}
                    onClick={() => updateScaleCfg({ enabled: !scaleCfg.enabled })}
                    className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${
                      scaleCfg.enabled ? "bg-accent" : "bg-line"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 size-5 rounded-full bg-surface shadow transition ${
                        scaleCfg.enabled ? "left-5.5" : "left-0.5"
                      }`}
                    />
                  </button>
                </div>

                {(() => {
                  const primaryPrefix = getPrimaryPrefix(
                    scaleCfg.barcodePrefix,
                    scaleCfg.barcodeType === "ean13" ? "20" : "1",
                  );
                  const eanPluLen = getEan13PluLength(primaryPrefix);
                  const effPluLen = scaleCfg.barcodeType === "ean13" ? eanPluLen : scaleCfg.pluDigits;
                  const effValLen = scaleCfg.barcodeType === "ean13" ? 5 : scaleCfg.valueDigits;
                  const totalDigits =
                    scaleCfg.barcodeType === "ean13"
                      ? 13
                      : primaryPrefix.length + effPluLen + effValLen;

                  return (
                    <div className={`space-y-5 border-t border-line pt-5 ${scaleCfg.enabled ? "" : "opacity-60"}`}>
                      <div className="block">
                        <label className="block text-[13.5px] font-semibold text-ink-2">
                          Label barcode type
                          <select
                            value={scaleCfg.barcodeType}
                            onChange={(e) => {
                              const nextType = e.target.value as "custom" | "ean13";
                              updateScaleCfg({ barcodeType: nextType });
                            }}
                            className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-medium text-ink outline-none focus:border-accent"
                          >
                            <option value="custom">Custom length (no check digit, e.g. 11-digit scale labels)</option>
                            <option value="ean13">EAN-13 (13 digits with check digit)</option>
                          </select>
                        </label>
                        <p className="mt-1.5 text-[12.5px] text-ink-3">
                          Match the barcode your scale prints. Choose custom when the number under the bars is not 13 digits.
                        </p>
                      </div>

                      {scaleCfg.barcodeType === "custom" ? (
                        <div className="grid gap-4 sm:grid-cols-2">
                          <label className="block text-[13.5px] font-semibold text-ink-2">
                            PLU (item code) digits
                            <select
                              value={scaleCfg.pluDigits}
                              onChange={(e) => updateScaleCfg({ pluDigits: Number(e.target.value) as 4 | 5 | 6 })}
                              className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-medium text-ink outline-none focus:border-accent"
                            >
                              <option value={4}>4</option>
                              <option value={5}>5</option>
                              <option value={6}>6</option>
                            </select>
                          </label>
                          <label className="block text-[13.5px] font-semibold text-ink-2">
                            Weight / price digits
                            <select
                              value={scaleCfg.valueDigits}
                              onChange={(e) => updateScaleCfg({ valueDigits: Number(e.target.value) as 4 | 5 | 6 })}
                              className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-medium text-ink outline-none focus:border-accent"
                            >
                              <option value={4}>4</option>
                              <option value={5}>5</option>
                              <option value={6}>6</option>
                            </select>
                          </label>
                        </div>
                      ) : null}

                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label className="block text-[13.5px] font-semibold text-ink-2">
                            Barcode prefix
                            <input
                              value={scaleCfg.barcodePrefix}
                              onChange={(e) =>
                                updateScaleCfg({ barcodePrefix: e.target.value.replace(/[^\d,\s]/g, "").slice(0, 12) })
                              }
                              placeholder={scaleCfg.barcodeType === "ean13" ? "20" : "1"}
                              className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-medium text-ink outline-none focus:border-accent"
                            />
                          </label>
                          <p className="mt-1.5 text-[12.5px] text-ink-3">
                            {scaleCfg.barcodeType === "ean13"
                              ? `1–2 digits that mark scale labels (usually 20–29). Leaves ${eanPluLen} digits for the PLU code.`
                              : "1–2 leading digits every scale label starts with (e.g. 1 for 10014202510)."}
                          </p>
                        </div>
                        <div>
                          <label className="block text-[13.5px] font-semibold text-ink-2">
                            Barcode carries
                            <select
                              value={scaleCfg.barcodeCarries}
                              onChange={(e) =>
                                updateScaleCfg({ barcodeCarries: e.target.value as "weight_grams" | "price" })
                              }
                              className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-medium text-ink outline-none focus:border-accent"
                            >
                              <option value="weight_grams">Weight in grams (recommended)</option>
                              <option value="price">Total price (paise / cents)</option>
                            </select>
                          </label>
                          <p className="mt-1.5 text-[12.5px] text-ink-3">
                            Weight lets the POS recalculate the price from the current rate. Price is limited to 5 digits.
                          </p>
                        </div>
                      </div>

                      {/* LABEL BARCODE FORMAT LIVE PREVIEW CARD */}
                      <div className="rounded-2xl border border-line bg-bg/60 p-4">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-3">
                          <span className="font-mono text-ink-3">|||</span>
                          <span>LABEL BARCODE FORMAT</span>
                        </div>
                        <div className="mt-2 font-mono text-lg font-semibold tracking-wide">
                          <span className="text-ink">{primaryPrefix}</span>
                          <span className="text-emerald-600 dark:text-emerald-400">{"P".repeat(effPluLen)}</span>
                          <span className="text-accent">{"V".repeat(effValLen)}</span>
                          {scaleCfg.barcodeType === "ean13" ? (
                            <span className="text-ink-2">C</span>
                          ) : null}
                        </div>
                        <p className="mt-1.5 text-[12.5px] text-ink-3">
                          {scaleCfg.barcodeType === "ean13"
                            ? `Prefix + ${effPluLen}-digit PLU (P) + 5-digit value (V) + check digit (C) = 13 digits.`
                            : `Prefix + ${effPluLen}-digit PLU (P) + ${effValLen}-digit value (V) = ${totalDigits} digits. Labels print as Code 128.`}
                        </p>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block text-[13.5px] font-semibold text-ink-2">
                          Label width (mm)
                          <input
                            type="number"
                            min={20}
                            max={150}
                            value={scaleCfg.labelWidthMm}
                            onChange={(e) =>
                              updateScaleCfg({ labelWidthMm: Math.max(20, Math.min(150, Number(e.target.value) || 50)) })
                            }
                            className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-medium text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="block text-[13.5px] font-semibold text-ink-2">
                          Label height (mm)
                          <input
                            type="number"
                            min={15}
                            max={150}
                            value={scaleCfg.labelHeightMm}
                            onChange={(e) =>
                              updateScaleCfg({ labelHeightMm: Math.max(15, Math.min(150, Number(e.target.value) || 38)) })
                            }
                            className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-medium text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>

                      <div className="space-y-3">
                        {(
                          [
                            {
                              key: "showStoreName" as const,
                              title: "Show store name on label",
                              subtitle: "",
                              icon: Tag,
                            },
                            {
                              key: "showPackedDateTime" as const,
                              title: "Show packed date & time on label",
                              subtitle: "",
                              icon: Calendar,
                            },
                            {
                              key: "autoPrintStable" as const,
                              title: "Auto-print when weight is stable",
                              subtitle: "Prints a label as soon as the scale reports a stable weight for the selected item.",
                              icon: Printer,
                            },
                          ] as const
                        ).map((row) => {
                          const RowIcon = row.icon;
                          const checked = Boolean(scaleCfg[row.key]);
                          return (
                            <div
                              key={row.key}
                              className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-bg/40 px-4 py-3.5"
                            >
                              <div className="flex items-center gap-3.5">
                                <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink-2">
                                  <RowIcon size={16} />
                                </span>
                                <div>
                                  <div className="text-[14px] font-semibold text-ink">{row.title}</div>
                                  {row.subtitle ? (
                                    <p className="mt-0.5 text-[12.5px] text-ink-3">{row.subtitle}</p>
                                  ) : null}
                                </div>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={checked}
                                onClick={() => updateScaleCfg({ [row.key]: !checked })}
                                className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${
                                  checked ? "bg-accent" : "bg-line"
                                }`}
                              >
                                <span
                                  className={`absolute top-0.5 size-5 rounded-full bg-surface shadow transition ${
                                    checked ? "left-5.5" : "left-0.5"
                                  }`}
                                />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* 3E-B. Popular Items Display Channels (POS / Storefront / Kiosk) */}
              <div className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
                  <div>
                    <h3 className="flex items-center gap-2 text-[15.5px] font-semibold text-ink">
                      <Flame size={17} className="text-emerald-600 dark:text-emerald-400" />
                      Popular Items Display Channels
                    </h3>
                    <p className="mt-0.5 text-[13px] text-ink-3">
                      Turn Popular Items ON or OFF independently across POS Register, Online Storefront, and Self-Ordering Kiosk.
                    </p>
                  </div>
                  <Link
                    href="/products"
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-[12px] font-semibold text-ink-2 hover:bg-surface-muted hover:text-ink"
                  >
                    Mark Popular Products →
                  </Link>
                </div>
                <div className="grid gap-3.5 sm:grid-cols-3">
                  {[
                    {
                      key: "show_in_storefront" as const,
                      label: "Online Storefront",
                      desc: 'Render the "Popular right now" horizontal showcase at the top of your shop.',
                    },
                    {
                      key: "show_in_pos" as const,
                      label: "POS Register",
                      desc: "Show the Popular quick-filter tab and highlight badge for counter cashiers.",
                    },
                    {
                      key: "show_in_kiosk" as const,
                      label: "Self-Ordering Kiosk",
                      desc: 'Feature "Popular right now" picks at the top of kiosk touchscreens.',
                    },
                  ].map((ch) => {
                    const checked = popularItemsCfg[ch.key];
                    return (
                      <div
                        key={ch.key}
                        className={`flex items-start justify-between gap-3 rounded-xl border p-4 transition ${
                          checked
                            ? "border-emerald-200 bg-emerald-50/40 dark:border-emerald-800/70 dark:bg-emerald-950/25"
                            : "border-line bg-bg/40"
                        }`}
                      >
                        <div>
                          <div className="text-[13.5px] font-semibold text-ink">{ch.label}</div>
                          <div className="mt-0.5 text-[12px] leading-snug text-ink-3">{ch.desc}</div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          onClick={() =>
                            setPopularItemsCfg((prev) => ({ ...prev, [ch.key]: !prev[ch.key] }))
                          }
                          className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                            checked ? "bg-emerald-600" : "bg-line"
                          }`}
                        >
                          <span
                            className={`inline-block size-4 transform rounded-full bg-surface shadow transition ${
                              checked ? "translate-x-6" : "translate-x-1"
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {/* SECTION 4: INVOICING & PREFIXES (receipt) */}
          {activeSection === "receipt" ? (
            <div className="space-y-6 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
              <div className="space-y-4 rounded-2xl border border-line bg-bg/60 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[13px] font-semibold uppercase tracking-wider text-accent">
                      Unified tenant order prefix &amp; daily token system
                    </h3>
                    <p className="mt-0.5 text-[13px] text-ink-3">
                      Applied centrally across POS Counter Sales, Online Storefront Orders, and Self-Ordering Kiosks.
                    </p>
                  </div>
                  <div className="rounded-xl border border-line bg-surface px-3.5 py-2 font-mono text-[13px]">
                    <span className="text-ink-3">Preview: </span>
                    <span className="font-semibold text-accent">
                      {(tenantCfg.orderPrefix || "ORD").replace(/-+$/, "").toUpperCase()}-
                      {new Date().toISOString().slice(0, 10).replace(/-/g, "")}-00001
                    </span>
                    <span className="ml-2 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      TOKEN #001
                    </span>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <label className="block text-[13.5px] font-semibold text-ink-2">
                    Primary store order prefix (1–12 alphanumeric)
                    <input
                      maxLength={12}
                      value={tenantCfg.orderPrefix}
                      onChange={(e) =>
                        setTenantCfg({
                          ...tenantCfg,
                          orderPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""),
                        })
                      }
                      placeholder="ORD, SM, RET"
                      className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[15px] font-semibold uppercase text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <div className="flex items-center text-[13px] text-ink-3 sm:col-span-2">
                    Every order receives an atomic daily resetting token number (001, 002...) per store business date, printed on receipts and shown on Store Display.
                  </div>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-5">
                <label className="block text-[13px] font-semibold text-ink-2">
                  POS bill prefix
                  <input
                    value={tenantCfg.posBillPrefix}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, posBillPrefix: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-semibold text-ink-2">
                  Tax invoice prefix
                  <input
                    value={tenantCfg.invoicePrefix}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, invoicePrefix: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-semibold text-ink-2">
                  Online order prefix
                  <input
                    value={tenantCfg.onlineOrderPrefix}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, onlineOrderPrefix: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-semibold text-ink-2">
                  Credit note prefix
                  <input
                    value={tenantCfg.creditNotePrefix}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, creditNotePrefix: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13px] font-semibold text-ink-2">
                  Purchase order prefix
                  <input
                    value={tenantCfg.purchaseOrderPrefix}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, purchaseOrderPrefix: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="border-t border-line pt-5">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted/40 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-ink">Receipt Footer &amp; Header Copy</p>
                    <p className="text-[11.5px] text-ink-3">Edit thank-you note &amp; return policy in Printer Setup.</p>
                  </div>
                  <Link
                    href="/printer-setup"
                    className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft px-3 text-[12px] font-semibold text-accent-strong transition hover:opacity-90"
                  >
                    <Printer size={13} />
                    Printer Setup
                  </Link>
                </div>
              </div>
            </div>
          ) : null}

          {/* SECTION 5: TAXES & GST (taxes) */}
          {activeSection === "taxes" ? (
            <div className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
              <div className="grid gap-5 sm:grid-cols-3">
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  GSTIN (15-Digit)
                  <input
                    value={tenantCfg.gstin}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, gstin: e.target.value.toUpperCase() })}
                    placeholder="29AAAAA0000A1Z5"
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] uppercase text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  PAN number
                  <input
                    value={tenantCfg.pan}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, pan: e.target.value.toUpperCase() })}
                    placeholder="AAAAA0000A"
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] uppercase text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  CIN / registration number
                  <input
                    value={tenantCfg.cin}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, cin: e.target.value.toUpperCase() })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] uppercase text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  FSSAI food license no.
                  <input
                    value={tenantCfg.fssai}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, fssai: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  Drug license no. (Pharmacy)
                  <input
                    value={tenantCfg.drugLicense}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, drugLicense: e.target.value })}
                    placeholder="DL-20B / 21B"
                    className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  Default GST slab for new products (%)
                  <select
                    value={tenantCfg.defaultGstPercent}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, defaultGstPercent: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  >
                    <option value="0">0% (Exempt / Unbranded Staples)</option>
                    <option value="5">5% (Packaged Grocery &amp; Essentials)</option>
                    <option value="12">12% (Processed Foods &amp; Apparel)</option>
                    <option value="18">18% (FMCG, Personal Care &amp; Electronics)</option>
                    <option value="28">28% (Luxury &amp; Aerated Beverages)</option>
                  </select>
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  Tax calculation mode
                  <select
                    value={tenantCfg.taxCalculationMethod}
                    onChange={(e) =>
                      setTenantCfg({
                        ...tenantCfg,
                        taxCalculationMethod: e.target.value as "Inclusive" | "Exclusive",
                      })
                    }
                    className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  >
                    <option value="Inclusive">MRP is GST Inclusive (Retail Standard)</option>
                    <option value="Exclusive">Add GST on Top of Base Price (B2B Wholesale)</option>
                  </select>
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  e-Way Bill mandatory threshold (₹)
                  <input
                    type="number"
                    value={tenantCfg.ewayBillThresholdRupees}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, ewayBillThresholdRupees: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  Place of Supply (GST State Code)
                  <select
                    value={formatGstStateLabel(tenantCfg.stateCode)}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, stateCode: e.target.value })}
                    className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  >
                    {INDIAN_GST_STATES.map((st) => (
                      <option key={st.code} value={st.label}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex cursor-pointer items-center gap-3 self-end rounded-xl border border-line bg-bg/40 px-4 py-3 text-[13.5px] font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={tenantCfg.enableEinvoice}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, enableEinvoice: e.target.checked })}
                    className="size-4 rounded accent-[var(--accent)]"
                  />
                  <span>Enable B2B IRN e-Invoicing QR Code</span>
                </label>
                <label className="flex cursor-pointer items-center gap-3 self-end rounded-xl border border-line bg-bg/40 px-4 py-3 text-[13.5px] font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={tenantCfg.isCompositionDealer}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, isCompositionDealer: e.target.checked })}
                    className="size-4 rounded accent-[var(--accent)]"
                  />
                  <span>Composition Scheme Dealer (Bill of Supply, 0% GST)</span>
                </label>
                <label className="flex cursor-pointer items-center gap-3 self-end rounded-xl border border-line bg-bg/40 px-4 py-3 text-[13.5px] font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={tenantCfg.roundToRupee}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, roundToRupee: e.target.checked })}
                    className="size-4 rounded accent-[var(--accent)]"
                  />
                  <span>Round Final Invoice Total to Nearest Rupee</span>
                </label>
                <label className="flex cursor-pointer items-center gap-3 self-end rounded-xl border border-line bg-bg/40 px-4 py-3 text-[13.5px] font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={tenantCfg.reverseChargeDefault}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, reverseChargeDefault: e.target.checked })}
                    className="size-4 rounded accent-[var(--accent)]"
                  />
                  <span>Enable Reverse Charge Mechanism (RCM) Flag</span>
                </label>
                <div className="flex items-center justify-between gap-3 self-end rounded-xl border border-line bg-surface-muted/40 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-ink">Statutory IDs on Receipts</p>
                    <p className="text-[11.5px] text-ink-3">Toggle GSTIN, FSSAI &amp; DL blocks in Printer Setup.</p>
                  </div>
                  <Link
                    href="/printer-setup"
                    className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft px-3 text-[12px] font-semibold text-accent-strong transition hover:opacity-90"
                  >
                    <Printer size={13} />
                    Configure
                  </Link>
                </div>
              </div>
            </div>
          ) : null}

          {/* SECTION 7: ALERTS & MESSAGING CHANNELS (api) */}
          {activeSection === "api" ? (
            <SupplierNotificationsPanel
              whatsappEnabled={tenantCfg.whatsappEnabled}
              lowStockEmailAlerts={tenantCfg.lowStockEmailAlerts}
              emailReceiptsEnabled={tenantCfg.emailReceiptsEnabled}
              onToggleWhatsappInvoice={(v) => setTenantCfg({ ...tenantCfg, whatsappEnabled: v })}
              onToggleLowStockDigest={(v) => setTenantCfg({ ...tenantCfg, lowStockEmailAlerts: v })}
              onToggleEmailReceipts={(v) => setTenantCfg({ ...tenantCfg, emailReceiptsEnabled: v })}
              registerSave={registerSupplierNotificationsSave}
            />
          ) : null}

          {/* SECTION 8: SECURITY & PIN (security) */}
          {activeSection === "security" ? (
            <div className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-bg/40 p-4">
                  <div>
                    <div className="text-[14px] font-semibold text-ink">
                      Require supervisor / cashier PIN to void/cancel a completed bill
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-ink-3">
                      Prompts for the Web POS PIN (configured in POS Settings) before voiding or cancelling any completed bill, enforced server-side.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={tenantCfg.requirePinForVoid}
                    onClick={() => setTenantCfg({ ...tenantCfg, requirePinForVoid: !tenantCfg.requirePinForVoid })}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      tenantCfg.requirePinForVoid ? "bg-accent" : "bg-line"
                    }`}
                  >
                    <span
                      className={`inline-block size-4 rounded-full bg-surface shadow-xs transition-transform ${
                        tenantCfg.requirePinForVoid ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-bg/40 p-4">
                  <div>
                    <div className="text-[14px] font-semibold text-ink">
                      Require supervisor PIN for manual bill discounts
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-ink-3">
                      Prompts for the Web POS PIN whenever a manual discount is entered on POS. Discounts can never exceed the maximum limit below.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={tenantCfg.requirePinForDiscount}
                    onClick={() => setTenantCfg({ ...tenantCfg, requirePinForDiscount: !tenantCfg.requirePinForDiscount })}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      tenantCfg.requirePinForDiscount ? "bg-accent" : "bg-line"
                    }`}
                  >
                    <span
                      className={`inline-block size-4 rounded-full bg-surface shadow-xs transition-transform ${
                        tenantCfg.requirePinForDiscount ? "translate-x-6" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  Maximum manual discount allowed on POS (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={tenantCfg.maxCashierDiscountPercent}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, maxCashierDiscountPercent: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                  <span className="mt-1 block text-[11.5px] font-normal text-ink-3">
                    Hard cap enforced on both POS client and server (cannot be overridden by PIN).
                  </span>
                </label>
                <label className="block text-[13.5px] font-semibold text-ink-2">
                  Auto-lock POS terminal after inactivity (Minutes)
                  <input
                    type="number"
                    min={0}
                    max={480}
                    value={tenantCfg.autoLockMinutes}
                    onChange={(e) => setTenantCfg({ ...tenantCfg, autoLockMinutes: e.target.value })}
                    className="num mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                  />
                  <span className="mt-1 block text-[11.5px] font-normal text-ink-3">
                    Set to 0 to disable. Unlocking requires the same Web POS PIN used for voiding bills.
                  </span>
                </label>
              </div>
              <div className="pt-2">
                <PortalAuthSettingsPanel
                  registerSave={registerPortalAuthSave}
                  franchiseEnabled={franchiseModuleEnabled}
                />
              </div>
            </div>
          ) : null}

          <StickySettingsSaveBar
            title={activeNavMeta.title}
            icon={<ActiveSectionIcon size={16} />}
            saving={savingSettings}
            isDirty={settingsDirty}
            cleanLabel="Saves changes across your store workspace"
            saveLabel="Save Settings"
            formId="tenant-settings-form"
            unsavedGuardLabel="Store settings"
          />
        </form>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return <SettingsWorkspace section="regional" />;
}
