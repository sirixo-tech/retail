"use client";

import { HeaderKpiChips, notify, resolveBrandOrigin, useBrandConfig } from "@selfx/ui";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Power,
  Radio,
  RefreshCw,
  Save,
  Settings,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, extractApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

interface GatewayFieldSpec {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
  multiline?: boolean;
}

interface GatewayMeta {
  id: string;
  name: string;
  logo: string;
  desc: string;
  currencies: string[];
  fields: GatewayFieldSpec[];
  steps: string[];
  docUrl: string;
  comingSoon?: boolean;
}

const GATEWAYS: GatewayMeta[] = [
  {
    id: "stripe",
    name: "Stripe",
    logo: "/superadmin/logos/stripe.png",
    desc: "Global card checkout, 3D Secure, Apple Pay, Google Pay, and recurring subscription mandates.",
    currencies: ["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"],
    fields: [
      { key: "publishable_key", label: "Publishable Key", placeholder: "pk_live_51RetailPlatform..." },
      { key: "secret_key", label: "Secret Key", placeholder: "sk_live_51RetailPlatformSecret...", secret: true },
      { key: "webhook_secret", label: "Webhook Signing Secret", placeholder: "whsec_stripe_platform...", secret: true },
    ],
    steps: [
      "Log in to Stripe Dashboard > Developers > API keys.",
      "Copy Publishable Key and Secret Key for either Test or Live mode.",
      "Under Developers > Webhooks, add the Webhook URL shown below.",
      "Subscribe to payment_intent.succeeded and invoice.payment_succeeded events.",
    ],
    docUrl: "https://stripe.com/docs/api",
  },
  {
    id: "razorpay",
    name: "Razorpay",
    logo: "/superadmin/logos/razorpay.png",
    desc: "India standard UPI, Netbanking, Cards, Wallets, and recurring e-mandates with instant webhooks.",
    currencies: ["INR", "USD", "EUR", "GBP", "AED", "SGD"],
    fields: [
      { key: "key_id", label: "Key ID", placeholder: "rzp_live_Platform01" },
      { key: "key_secret", label: "Key Secret", placeholder: "Razorpay Key Secret...", secret: true },
      { key: "webhook_secret", label: "Webhook Secret", placeholder: "whsec_rzp_platform", secret: true },
    ],
    steps: [
      "Open Razorpay Dashboard > Settings > API Keys.",
      "Generate your Key ID and Key Secret.",
      "Navigate to Settings > Webhooks, add the Webhook URL shown below.",
      "Enable events: order.paid, payment.captured, invoice.paid.",
    ],
    docUrl: "https://razorpay.com/docs/api",
  },
  {
    id: "phonepe",
    name: "PhonePe",
    logo: "/superadmin/logos/phonepe.svg",
    desc: "Direct UPI intent, dynamic QR, cards, and netbanking for high-conversion retail checkouts in India.",
    currencies: ["INR"],
    fields: [
      { key: "merchant_id", label: "Merchant ID (MID)", placeholder: "Enter Merchant ID" },
      { key: "salt_key", label: "Salt Key", placeholder: "PhonePe Production Salt Key...", secret: true },
      { key: "salt_index", label: "Salt Index", placeholder: "1" },
      { key: "provider_id", label: "Provider ID (X-PROVIDER-ID)", placeholder: "Enter Provider ID" },
      { key: "store_id", label: "Store ID (UPI DQR)", placeholder: "STORE01" },
      { key: "terminal_id", label: "Terminal ID (UPI DQR)", placeholder: "TERM01" },
      { key: "upi_vpa", label: "UPI ID (optional fallback)", placeholder: "Enter UPI ID (optional)" },
    ],
    steps: [
      "Log in to PhonePe Merchant portal and access API Credentials.",
      "Copy your Merchant ID and Salt Key, along with the Salt Key Index.",
      "Add the S2S Webhook Callback URL in the Webhooks Configuration tab.",
      "Perform a test payment using the test UPI VPA provided by PhonePe.",
    ],
    docUrl: "https://developer.phonepe.com/docs",
  },
  {
    id: "paytm",
    name: "Paytm",
    logo: "/superadmin/logos/paytm.svg",
    desc: "Paytm All-In-One payment gateway, wallet, postpaid, and dynamic UPI QR soundbox integration.",
    currencies: ["INR"],
    fields: [
      { key: "mid", label: "Merchant ID (MID)", placeholder: "SELFXR98172635" },
      { key: "merchant_key", label: "Merchant Key", placeholder: "Paytm Production Merchant Key...", secret: true },
      { key: "website", label: "Website Parameter", placeholder: "DEFAULT" },
    ],
    steps: [
      "Go to Paytm Merchant Dashboard > API Keys.",
      "Locate your Production MID and Merchant Key.",
      "Set Website Name to 'DEFAULT' for live production or 'WEBSTAGING' for test.",
      "Configure the Webhook URL for server-to-server transaction notification.",
    ],
    docUrl: "https://developer.paytm.com/docs",
  },
  {
    id: "payu",
    name: "PayU",
    logo: "/superadmin/logos/payu.svg",
    desc: "Enterprise payment suite with 100+ payment options, EMI, and international card processing.",
    currencies: ["INR"],
    comingSoon: true,
    fields: [
      { key: "merchant_key", label: "Merchant Key", placeholder: "PAYU_SELFX_KEY" },
      { key: "merchant_salt", label: "Merchant Salt", placeholder: "payu_salt_live_...", secret: true },
    ],
    steps: [
      "Sign in to PayU Dashboard > Integration Details.",
      "Retrieve Merchant Key and Merchant Salt.",
      "Set up the response and Webhook URL on your PayU profile.",
      "Run a test checkout with the test credentials.",
    ],
    docUrl: "https://devguide.payu.in",
  },
  {
    id: "paypal",
    name: "PayPal",
    logo: "/superadmin/logos/paypal.svg",
    desc: "Global cross-border digital payments with PayPal wallet balances and international credit cards.",
    currencies: ["USD", "EUR", "GBP", "AUD", "CAD", "SGD"],
    comingSoon: true,
    fields: [
      { key: "client_id", label: "Client ID", placeholder: "AY_SELFX_PAYPAL_CLIENT" },
      { key: "client_secret", label: "Client Secret", placeholder: "PayPal Secret...", secret: true },
    ],
    steps: [
      "Go to PayPal Developer Portal > Dashboard > Apps & Credentials.",
      "Create an App and copy the Client ID and Client Secret.",
      "Add Webhook URL below and select All Events.",
      "Switch from Sandbox to Live when your business account is verified.",
    ],
    docUrl: "https://developer.paypal.com",
  },
  {
    id: "paystack",
    name: "Paystack",
    logo: "/superadmin/logos/paystack.svg",
    desc: "Modern payments across Africa (Nigeria, Ghana, Kenya, South Africa) with local cards and mobile money.",
    currencies: ["NGN", "GHS", "KES", "ZAR", "USD"],
    comingSoon: true,
    fields: [
      { key: "public_key", label: "Public Key", placeholder: "pk_live_paystack_selfx" },
      { key: "secret_key", label: "Secret Key", placeholder: "sk_live_paystack_selfx...", secret: true },
    ],
    steps: [
      "Log in to Paystack Dashboard > Settings > API Keys & Webhooks.",
      "Copy your Live Public Key and Secret Key.",
      "Set the Live Webhook URL to the link below.",
      "Ensure your Paystack account is activated and ready for settlement.",
    ],
    docUrl: "https://paystack.com/docs",
  },
  {
    id: "flutterwave",
    name: "Flutterwave",
    logo: "/superadmin/logos/flutterwave.svg",
    desc: "Pan-African and global multi-currency checkout, mobile money, and cross-border bank settlements.",
    currencies: ["USD", "NGN", "KES", "GHS", "ZAR", "EUR", "GBP"],
    comingSoon: true,
    fields: [
      { key: "public_key", label: "Public Key", placeholder: "FLWPUBK-selfx-live" },
      { key: "secret_key", label: "Secret Key", placeholder: "FLWSECK-selfx-live...", secret: true },
      { key: "encryption_key", label: "Encryption Key", placeholder: "flw_enc_key_98a...", secret: true },
    ],
    steps: [
      "Navigate to Flutterwave Dashboard > Settings > API Keys.",
      "Copy Public Key, Secret Key, and 3DES Encryption Key.",
      "Under Webhooks, paste the Webhook URL and set your secret hash.",
      "Verify live payout settings in your bank remittance preferences.",
    ],
    docUrl: "https://developer.flutterwave.com",
  },
  {
    id: "mollie",
    name: "Mollie",
    logo: "/superadmin/logos/mollie.svg",
    desc: "European localized payment processing: iDEAL, Bancontact, SEPA Direct Debit, and cards.",
    currencies: ["EUR", "GBP", "USD"],
    comingSoon: true,
    fields: [
      { key: "api_key", label: "Live / Test API Key", placeholder: "live_mollie_selfx_platform...", secret: true },
    ],
    steps: [
      "Access Mollie Dashboard > Developers > API Keys.",
      "Copy the Live API key for production or Test API key for testing.",
      "Webhook endpoints are passed automatically on payment creation.",
      "Enable desired payment methods in your Mollie profile.",
    ],
    docUrl: "https://docs.mollie.com",
  },
  {
    id: "dodopayments",
    name: "Dodo Payments",
    logo: "/superadmin/logos/dodopayments.svg",
    desc: "Modern merchant-of-record payments built for digital platforms and automated subscription billing.",
    currencies: ["USD", "EUR", "GBP", "INR"],
    comingSoon: true,
    fields: [
      { key: "api_key", label: "API Key", placeholder: "dodo_live_selfx_key...", secret: true },
      { key: "webhook_secret", label: "Webhook Secret", placeholder: "whsec_dodo_platform...", secret: true },
    ],
    steps: [
      "Sign in to Dodo Payments Console > Developer Settings.",
      "Generate a Production API Key with full billing permissions.",
      "Register the Webhook URL for subscription status notifications.",
      "Save your Webhook Secret for signature validation.",
    ],
    docUrl: "https://dodopayments.com/docs",
  },
  {
    id: "bank_transfer",
    name: "Direct Bank Transfer",
    logo: "/superadmin/logos/bank.svg",
    desc: "Direct offline NEFT / RTGS / IMPS wire transfers with manual UTR submission and reconciliation.",
    currencies: ["INR", "USD", "EUR", "GBP", "AED"],
    fields: [
      { key: "bank_name", label: "Bank Name", placeholder: "HDFC Bank Ltd" },
      { key: "account_name", label: "Beneficiary Name", placeholder: "Acme Retail Technologies Pvt Ltd" },
      { key: "account_number", label: "Account Number", placeholder: "50200087654321" },
      { key: "ifsc", label: "IFSC / Routing Code", placeholder: "HDFC0000240" },
      { key: "instructions", label: "Remittance Instructions", placeholder: "Include Store Subdomain in transfer remarks...", multiline: true },
    ],
    steps: [
      "Fill in your platform's official corporate bank account details.",
      "Stores will be presented with these bank details on manual invoice settlement.",
      "When a tenant pays via NEFT/RTGS, they submit the 16-character UTR number.",
      "Super Admin reviews and approves the UTR under Billing > Pending Payments.",
    ],
    docUrl: "#",
  },
];

function isGatewayReady(gw: GatewayMeta, cfg: Record<string, any> | undefined): boolean {
  if (!cfg) return false;
  const requiredFields = gw.fields.filter((f) => !f.label.toLowerCase().includes("optional"));
  if (requiredFields.length === 0) return true;
  return requiredFields.some((f) => Boolean(String(cfg[f.key] ?? "").trim()));
}

export function GatewaysPanel({
  settings,
  setSettings,
  saveSettings,
  saving,
}: {
  settings: any;
  setSettings: (next: any) => void;
  saveSettings: (next: any, label: string) => Promise<void>;
  saving: boolean;
}) {
  const brand = useBrandConfig();
  const [modalGwId, setModalGwId] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [testingGwId, setTestingGwId] = useState<string | null>(null);

  useEffect(() => {
    if (!modalGwId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalGwId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalGwId]);

  const gatewaysMap: Record<string, any> = settings?.gateways ?? {};
  const supportedGateways = GATEWAYS.filter((g) => !g.comingSoon);
  const enabledCount = supportedGateways.filter((g) => Boolean(gatewaysMap[g.id]?.enabled)).length;
  const readyCount = supportedGateways.filter(
    (g) => Boolean(gatewaysMap[g.id]?.enabled) && isGatewayReady(g, gatewaysMap[g.id]),
  ).length;
  const liveCount = supportedGateways.filter(
    (g) => Boolean(gatewaysMap[g.id]?.enabled) && gatewaysMap[g.id]?.mode === "live",
  ).length;

  function patchGateway(gwId: string, patch: Record<string, any>) {
    const meta = GATEWAYS.find((g) => g.id === gwId);
    if (meta?.comingSoon) return;
    const prevCfg = gatewaysMap[gwId] ?? { enabled: false, mode: "test" };
    setSettings({
      ...settings,
      gateways: {
        ...gatewaysMap,
        [gwId]: { ...prevCfg, ...patch },
      },
    });
  }

  function copyValue(key: string, val: string) {
    if (!val) return;
    void navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  const activeModalGw = GATEWAYS.find((g) => g.id === modalGwId && !g.comingSoon) ?? null;
  const activeModalCfg = activeModalGw ? (gatewaysMap[activeModalGw.id] ?? { enabled: false, mode: "test" }) : null;
  const activeWebhookUrl = activeModalGw
    ? `${resolveBrandOrigin(brand) || "https://retail.sirixo.com"}/api/v1/public/webhooks/billing/${activeModalGw.id}`
    : "";

  return (
    <div className="space-y-6 pb-10">
      {/* Page Header matching Image 4 */}
      <AdminPageHeader
        icon={CreditCard}
        iconClass="bg-emerald-600 text-white"
        title="Payment methods"
        subtitle="Choose which payment gateways your platform uses for SaaS subscription billing and payment links."
        pills={
          <HeaderKpiChips
            chips={[
              { label: `of ${supportedGateways.length} on`, value: enabledCount, icon: <Power size={12} /> },
              { label: "ready", value: readyCount, tone: "ok", icon: <CheckCircle2 size={12} /> },
              { label: "live", value: liveCount, tone: "ok", icon: <Radio size={12} /> },
            ]}
          />
        }
      />

      {/* 3-Column Provider Card Grid matching Image 4 */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {GATEWAYS.map((gw) => {
          const isComingSoon = Boolean(gw.comingSoon);
          const cfg = gatewaysMap[gw.id] ?? { enabled: false, mode: "test" };
          const enabled = !isComingSoon && Boolean(cfg.enabled);
          const ready = !isComingSoon && isGatewayReady(gw, cfg);
          const isLive = enabled && cfg.mode === "live";
          const needsSetup = enabled && !ready;

          const cardBorder = isComingSoon
            ? "border border-dashed border-line bg-surface-muted/40 opacity-80"
            : !enabled
              ? "border border-dashed border-line bg-surface"
              : needsSetup
                ? "border-2 border-amber-300/90 bg-surface dark:border-amber-700/80"
                : "border-2 border-emerald-300/90 bg-surface dark:border-emerald-700/80";

          return (
            <article
              key={gw.id}
              data-coming-soon={isComingSoon ? "true" : undefined}
              className={`flex flex-col justify-between rounded-2xl p-4 shadow-2xs transition ${cardBorder}`}
            >
              <div>
                {/* Top row: Brand tile + Title + Status pill + Master toggle */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-white p-1.5 shadow-2xs ${
                        isComingSoon ? "grayscale opacity-75" : ""
                      }`}
                    >
                      <img src={gw.logo} alt={gw.name} className="max-h-7 max-w-full object-contain" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-[14.5px] font-semibold text-ink">{gw.name}</h3>
                        {isComingSoon ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                            <Clock size={10} />
                            Coming Soon
                          </span>
                        ) : (
                          enabled && (
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                isLive
                                  ? "bg-emerald-600 text-white"
                                  : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                              }`}
                            >
                              {isLive ? "LIVE" : "TEST"}
                            </span>
                          )
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-muted">
                        {gw.desc}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    disabled={isComingSoon}
                    aria-disabled={isComingSoon}
                    aria-checked={enabled}
                    aria-label={isComingSoon ? `${gw.name} coming soon` : `Toggle ${gw.name}`}
                    onClick={() => {
                      if (!isComingSoon) {
                        patchGateway(gw.id, { enabled: !enabled });
                      }
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      isComingSoon
                        ? "cursor-not-allowed bg-surface-muted opacity-50"
                        : enabled
                          ? "cursor-pointer bg-emerald-600"
                          : "cursor-pointer bg-slate-200 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                        enabled ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>

                {/* Settlement currency hint */}
                <div className="mt-3 flex items-center justify-between text-[12px] text-muted">
                  <span>Settlement currency</span>
                  <span className="font-mono font-semibold text-ink">
                    {cfg.currency || gw.currencies[0]}
                  </span>
                </div>
              </div>

              {/* Footer: Status indicator + Set up button */}
              <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/70 pt-3">
                <div className="min-w-0">
                  {isComingSoon ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-muted">
                        <Clock size={10.5} />
                        Coming Soon
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">Not yet available for live checkout.</p>
                    </>
                  ) : !enabled ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-muted">
                        <span className="size-1.5 rounded-full bg-slate-400" />
                        Off
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">Turn on to use this provider.</p>
                    </>
                  ) : needsSetup ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                        <span className="size-1.5 rounded-full bg-amber-500" />
                        Needs setup
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">Add credentials to finish.</p>
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <span className="size-1.5 rounded-full bg-emerald-500" />
                        Ready
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">Ready for checkout.</p>
                    </>
                  )}
                </div>

                {isComingSoon ? (
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="inline-flex h-8.5 shrink-0 cursor-not-allowed items-center gap-1.5 rounded-xl border border-line bg-surface-muted px-3 text-[12.5px] font-semibold text-muted opacity-70"
                  >
                    <Clock size={13.5} />
                    <span>Coming Soon</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setGuideOpen(false);
                      setModalGwId(gw.id);
                    }}
                    className={`inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-[12.5px] font-semibold transition ${
                      needsSetup
                        ? "bg-accent text-accent-ink shadow-2xs hover:opacity-95"
                        : "border border-line bg-surface text-ink hover:bg-surface-muted"
                    }`}
                  >
                    <Settings size={13.5} />
                    <span>Set up</span>
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Setup Modal matching Image 5 — preserves 100% of existing gateway options */}
      {activeModalGw && activeModalCfg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setModalGwId(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-white p-1.5">
                  <img src={activeModalGw.logo} alt={activeModalGw.name} className="max-h-6 max-w-full object-contain" />
                </div>
                <div>
                  <h2 className="text-[15.5px] font-semibold text-ink">{activeModalGw.name}</h2>
                  <p className="text-[12px] text-muted">{activeModalGw.desc}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalGwId(null)}
                aria-label="Close setup modal"
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {/* Availability Section */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Availability</p>
                <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3.5">
                  <div>
                    <p className="text-[13px] font-semibold text-ink">Turn on</p>
                    <p className="text-[11.5px] text-muted">
                      Allow SaaS subscription billing and platform payment links to use this gateway.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(activeModalCfg.enabled)}
                    onClick={() => patchGateway(activeModalGw.id, { enabled: !activeModalCfg.enabled })}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      activeModalCfg.enabled ? "bg-accent" : "bg-slate-200 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                        activeModalCfg.enabled ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Environment Radio Cards */}
              <div className="space-y-2">
                <div>
                  <p className="text-[13px] font-semibold text-ink">Environment</p>
                  <p className="text-[11.5px] text-muted">
                    Start with Test while you try things. Switch to Live when you are ready to charge real money.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => patchGateway(activeModalGw.id, { mode: "test" })}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition cursor-pointer ${
                      activeModalCfg.mode !== "live"
                        ? "border-accent bg-accent-soft/70"
                        : "border-line bg-surface hover:bg-surface-muted/40"
                    }`}
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink">
                      <FlaskConical size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-ink">Test</span>
                        <span
                          className={`size-3.5 rounded-full border-2 ${
                            activeModalCfg.mode !== "live"
                              ? "border-accent bg-accent"
                              : "border-line bg-surface"
                          }`}
                        />
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted">Sandbox keys — safe for trying the flow.</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => patchGateway(activeModalGw.id, { mode: "live" })}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition cursor-pointer ${
                      activeModalCfg.mode === "live"
                        ? "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30"
                        : "border-line bg-surface hover:bg-surface-muted/40"
                    }`}
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-600 text-white">
                      <Radio size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-ink">Live</span>
                        <span
                          className={`size-3.5 rounded-full border-2 ${
                            activeModalCfg.mode === "live"
                              ? "border-emerald-600 bg-emerald-600"
                              : "border-line bg-surface"
                          }`}
                        />
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted">Production keys — real charges.</p>
                    </div>
                  </button>
                </div>
              </div>

              {/* Settlement Currency */}
              <div>
                <label className="block text-[12.5px] font-semibold text-ink">
                  Primary Settlement Currency
                </label>
                <select
                  value={activeModalCfg.currency ?? activeModalGw.currencies[0]}
                  onChange={(e) => patchGateway(activeModalGw.id, { currency: e.target.value })}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
                >
                  {activeModalGw.currencies.map((c) => (
                    <option key={c} value={c}>
                      {c} — {c === "INR" ? "Indian Rupee (₹)" : c === "USD" ? "US Dollar ($)" : c === "EUR" ? "Euro (€)" : c === "GBP" ? "British Pound (£)" : c}
                    </option>
                  ))}
                </select>
              </div>

              {/* Account Details with X / Y filled counter */}
              {(() => {
                const filledCount = activeModalGw.fields.filter((f) => Boolean(String(activeModalCfg[f.key] ?? "").trim())).length;
                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                        <KeyRound size={14} className="text-muted" />
                        <span>Account details</span>
                      </div>
                      <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-muted tabular-nums">
                        {filledCount} / {activeModalGw.fields.length} filled
                      </span>
                    </div>
                    <p className="text-[11.5px] text-muted">
                      Copy these from your payment provider dashboard. Secret fields can stay blank to keep what is already saved.
                    </p>

                    <div className="space-y-3">
                      {activeModalGw.fields.map((f) => {
                        const val = String(activeModalCfg[f.key] ?? "");
                        const secretKey = `${activeModalGw.id}_${f.key}`;
                        const revealed = Boolean(showSecret[secretKey]);
                        return (
                          <div key={f.key}>
                            <label className="block text-[12px] font-medium text-ink">{f.label}</label>
                            {f.multiline ? (
                              <textarea
                                rows={3}
                                value={val}
                                onChange={(e) => patchGateway(activeModalGw.id, { [f.key]: e.target.value })}
                                placeholder={f.placeholder}
                                className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-[12.5px] text-ink outline-none focus:border-accent"
                              />
                            ) : (
                              <div className="relative mt-1">
                                <input
                                  type={f.secret && !revealed ? "password" : "text"}
                                  value={val}
                                  onChange={(e) => patchGateway(activeModalGw.id, { [f.key]: e.target.value })}
                                  placeholder={f.secret ? "Leave blank to keep current value" : f.placeholder}
                                  className="h-10 w-full rounded-xl border border-line bg-bg pl-3 pr-16 font-mono text-[12.5px] text-ink outline-none focus:border-accent"
                                />
                                <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => copyValue(secretKey, val)}
                                    title="Copy value"
                                    className="rounded p-1 text-muted hover:text-ink cursor-pointer"
                                  >
                                    {copiedKey === secretKey ? (
                                      <Check size={13.5} className="text-emerald-600" />
                                    ) : (
                                      <Copy size={13.5} />
                                    )}
                                  </button>
                                  {f.secret && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setShowSecret((prev) => ({ ...prev, [secretKey]: !prev[secretKey] }))
                                      }
                                      title={revealed ? "Hide secret" : "Reveal secret"}
                                      className="rounded p-1 text-muted hover:text-ink cursor-pointer"
                                    >
                                      {revealed ? <EyeOff size={13.5} /> : <Eye size={13.5} />}
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Webhook Callback URL */}
              <div className="space-y-1.5 rounded-xl border border-line bg-surface-muted/40 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Webhook Callback URL
                  </span>
                  {activeModalGw.docUrl !== "#" && (
                    <a
                      href={activeModalGw.docUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-accent-strong hover:underline"
                    >
                      Docs <ExternalLink size={11} />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-xs">
                  <span className="truncate font-mono text-[11.5px] text-ink flex-1">{activeWebhookUrl}</span>
                  <button
                    type="button"
                    onClick={() => copyValue(`wh_${activeModalGw.id}`, activeWebhookUrl)}
                    className="shrink-0 rounded p-1 text-muted hover:text-ink cursor-pointer"
                    title="Copy Webhook URL"
                  >
                    {copiedKey === `wh_${activeModalGw.id}` ? (
                      <CheckCircle2 size={14} className="text-emerald-600" />
                    ) : (
                      <Copy size={14} />
                    )}
                  </button>
                </div>
              </div>

              {/* Collapsible Setup Guide + Test Connection */}
              <div className="rounded-xl border border-line bg-surface">
                <button
                  type="button"
                  onClick={() => setGuideOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[12.5px] font-semibold text-ink cursor-pointer"
                >
                  <span>Setup Guide ({activeModalGw.steps.length} steps)</span>
                  <ChevronDown size={14} className={`text-muted transition-transform ${guideOpen ? "rotate-180" : ""}`} />
                </button>
                {guideOpen && (
                  <div className="border-t border-line px-3.5 py-3 space-y-2">
                    {activeModalGw.steps.map((st, idx) => (
                      <div key={idx} className="flex items-start gap-2 text-[12px] text-muted">
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[10.5px] font-semibold text-ink">
                          {idx + 1}
                        </span>
                        <span className="pt-0.5">{st}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <button
                  type="button"
                  disabled={testingGwId === activeModalGw.id}
                  onClick={async () => {
                    const id = activeModalGw.id;
                    setTestingGwId(id);
                    try {
                      const res = await api<{ data?: { message?: string }; message?: string }>(
                        `/api/v1/platform/gateways/${id}/test`,
                        { method: "POST" },
                      );
                      notify.success(res.data?.message || res.message || `${activeModalGw.name} connection verified.`);
                    } catch (err: unknown) {
                      notify.error(extractApiError(err, "Gateway test failed. Verify credentials.").message);
                    } finally {
                      setTestingGwId(null);
                    }
                  }}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface-muted/60 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw size={13.5} className={testingGwId === activeModalGw.id ? "animate-spin" : ""} />
                  <span>{testingGwId === activeModalGw.id ? "Testing Connection..." : "Test Gateway Connection"}</span>
                </button>
              </div>
            </div>

            {/* Sticky Modal Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-line bg-surface px-5 py-3.5">
              <button
                type="button"
                onClick={() => setModalGwId(null)}
                className="h-10 flex-1 rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  await saveSettings(settings, `${activeModalGw.name} configuration`);
                  setModalGwId(null);
                }}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                <Save size={14} />
                <span>{saving ? "Saving..." : "Save gateway"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
