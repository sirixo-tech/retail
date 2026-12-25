"use client";

import { formatInr } from "@selfx/types";
import { DEFAULT_BRAND_CONFIG, Modal, StatusBadge, StatusStrip, notify } from "@selfx/ui";
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  CreditCard,
  Crown,
  Download,
  FileText,
  Globe,
  HelpCircle,
  Infinity as InfinityIcon,
  Layers,
  Monitor,
  Package,
  Receipt,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Store,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { UNLIMITED_CREDITS_THRESHOLD, isUnlimitedAiCredits, safeParseJson } from "@/lib/ai-helpers";

type Subscription = {
  plan: string;
  plan_code: string;
  status: string;
  cycle: string;
  amount_paise: number;
  current_period_end: string | null;
  trial_starts_at?: string | null;
  trial_ends_at?: string | null;
  trial_days_remaining?: number;
  is_trial?: boolean;
  is_trial_expired?: boolean;
  available_gateways?: string[];
};

type BillingContext = {
  tenant_kind: "single_store" | "organization";
  billing_mode: "organization_pays" | "vendor_pays" | "hybrid";
  organization_id?: string | null;
  organization_name?: string | null;
  covered_by_organization?: boolean;
};

type CheckoutSession = {
  reference_id?: string;
  invoice_id?: string;
  invoice_number?: string;
  order_id?: string;
  gateway_order_id?: string | null;
  client_secret?: string | null;
  amount_paise: number;
  subtotal_paise: number;
  gst_paise?: number;
  tax_paise?: number;
  currency: string;
  gateway: string;
  gateway_key?: string | null;
  key_id?: string | null;
  plan_code: string;
  plan_name: string;
  cycle: string;
};

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if ((window as unknown as { Razorpay?: unknown }).Razorpay) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean((window as unknown as { Razorpay?: unknown }).Razorpay)), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean((window as unknown as { Razorpay?: unknown }).Razorpay));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

type Meter = {
  key: string;
  label: string;
  used: number;
  limit: number;
  unlimited?: boolean;
  resets_on?: string | null;
};

type RawAiCreditsUsage = {
  key?: string;
  label?: string;
  used?: number;
  credits_used?: number;
  limit?: number;
  allowance?: number;
  monthly_limit?: number;
  remaining?: number;
  credits_left?: number;
  unlimited?: boolean;
  resets_on?: string | null;
};

type Invoice = {
  id: string;
  number: string;
  total_paise: number;
  status: string;
  specimen: boolean;
  issued_at?: string | null;
};

type PlatformPlan = {
  code: string;
  name: string;
  target_kind?: "single_store" | "organization";
  description?: string | null;
  status: string;
  trial_days?: number;
  prices: { cycle: string; amount_paise: number }[];
  limits: { key: string; name: string; value: number }[];
  features: { key: string; name: string; enabled: boolean }[];
};

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function getMeterMeta(key: string) {
  const k = key.toLowerCase();
  if (k.includes("product")) {
    return {
      icon: Package,
      color: "text-blue-600",
      bg: "bg-blue-50",
      border: "border-blue-100",
      bar: "bg-blue-600",
    };
  }
  if (k.includes("staff") || k.includes("user")) {
    return {
      icon: Users,
      color: "text-violet-600",
      bg: "bg-violet-50",
      border: "border-violet-100",
      bar: "bg-violet-600",
    };
  }
  if (k.includes("store") || k.includes("branch")) {
    return {
      icon: Store,
      color: "text-emerald-600",
      bg: "bg-emerald-50",
      border: "border-emerald-100",
      bar: "bg-emerald-600",
    };
  }
  if (k.includes("counter") || k.includes("terminal") || k.includes("pos")) {
    return {
      icon: Monitor,
      color: "text-amber-600",
      bg: "bg-amber-50",
      border: "border-amber-100",
      bar: "bg-amber-600",
    };
  }
  if (k.includes("order")) {
    return {
      icon: ShoppingBag,
      color: "text-indigo-600",
      bg: "bg-indigo-50",
      border: "border-indigo-100",
      bar: "bg-indigo-600",
    };
  }
  if (k.includes("ai")) {
    return {
      icon: Cpu,
      color: "text-fuchsia-600",
      bg: "bg-fuchsia-50",
      border: "border-fuchsia-100",
      bar: "bg-fuchsia-600",
    };
  }
  return {
    icon: Layers,
    color: "text-slate-600",
    bg: "bg-slate-100",
    border: "border-slate-200",
    bar: "bg-slate-700",
  };
}

export default function BillingPage() {
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [billingContext, setBillingContext] = useState<BillingContext | null>(null);
  const [usage, setUsage] = useState<Meter[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [plans, setPlans] = useState<PlatformPlan[]>([]);
  const [selectedCycle, setSelectedCycle] = useState<"monthly" | "annual">("monthly");
  const [availableGateways, setAvailableGateways] = useState<string[]>([]);
  const [selectedGateway, setSelectedGateway] = useState<string>("");
  const [switchingCode, setSwitchingCode] = useState<string | null>(null);
  const [checkoutSession, setCheckoutSession] = useState<CheckoutSession | null>(null);
  const [checkoutUtr, setCheckoutUtr] = useState("");
  const [utrModalInvoice, setUtrModalInvoice] = useState<Invoice | null>(null);
  const [utrValue, setUtrValue] = useState("");
  const [isIssuingInvoice, setIsIssuingInvoice] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function load() {
    setLoadError(null);
    const headers = { Accept: "application/json" };
    const [billingRes, subRes, metersRes, billsRes, plansRes, aiStatusRes] = await Promise.all([
      fetch("/api/v1/billing", { credentials: "include", headers }),
      fetch("/api/v1/billing/subscription", { credentials: "include", headers }),
      fetch("/api/v1/billing/usage", { credentials: "include", headers }),
      fetch("/api/v1/billing/invoices", { credentials: "include", headers }),
      fetch("/api/v1/platform/plans", { credentials: "include", headers }),
      fetch("/api/v1/ai/status", { credentials: "include", headers }).catch(() => null),
    ]);

    if (subRes.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (subRes.status === 403) {
      const errBody = (await subRes.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      setLoadError(
        errBody?.error?.message ??
          errBody?.message ??
          "You don't have permission to view billing and subscription details. Contact your store owner if you need access.",
      );
      return;
    }

    if (billingRes.ok) {
      const bData = ((await billingRes.json()) as {
        data?: {
          subscription?: {
            status?: string;
            billing_cycle?: string;
            amount_paise?: number;
            current_period_end?: string | null;
            trial_starts_at?: string | null;
            trial_ends_at?: string | null;
            trial_days_remaining?: number;
            is_trial?: boolean;
            is_trial_expired?: boolean;
            plan?: { code?: string; name?: string };
          };
          billing_context?: BillingContext;
          available_gateways?: string[];
          gateways?: string[];
        };
      }).data;
      if (bData?.billing_context) {
        setBillingContext(bData.billing_context);
      }
      const bGateways = bData?.available_gateways ?? bData?.gateways;
      if (Array.isArray(bGateways) && bGateways.length > 0) {
        const onlineGateways = bGateways.filter((g) => g !== "bank_transfer");
        setAvailableGateways(onlineGateways);
        setSelectedGateway((prev) =>
          prev && onlineGateways.includes(prev) ? prev : (onlineGateways[0] ?? ""),
        );
      }
      if (bData?.subscription) {
        setSubscription((prev) => ({
          plan: bData.subscription?.plan?.name ?? prev?.plan ?? "Starter",
          plan_code: bData.subscription?.plan?.code ?? prev?.plan_code ?? "starter",
          status: bData.subscription?.status ?? prev?.status ?? "active",
          cycle: bData.subscription?.billing_cycle ?? prev?.cycle ?? "monthly",
          amount_paise: bData.subscription?.amount_paise ?? prev?.amount_paise ?? 0,
          current_period_end: bData.subscription?.current_period_end ?? prev?.current_period_end ?? null,
          trial_starts_at: bData.subscription?.trial_starts_at ?? null,
          trial_ends_at: bData.subscription?.trial_ends_at ?? null,
          trial_days_remaining: bData.subscription?.trial_days_remaining ?? 0,
          is_trial: bData.subscription?.is_trial ?? false,
          is_trial_expired: bData.subscription?.is_trial_expired ?? false,
        }));
      }
    }

    if (subRes.ok) {
      const subData = ((await subRes.json()) as { data: Subscription }).data;
      setSubscription((prev) => ({
        ...prev,
        ...subData,
        trial_starts_at: prev?.trial_starts_at ?? subData.trial_starts_at,
        trial_ends_at: prev?.trial_ends_at ?? subData.trial_ends_at,
        trial_days_remaining: prev?.trial_days_remaining ?? subData.trial_days_remaining,
        is_trial: prev?.is_trial ?? subData.is_trial,
        is_trial_expired: prev?.is_trial_expired ?? subData.is_trial_expired,
      }));
      if (Array.isArray(subData?.available_gateways)) {
        const onlineGateways = subData.available_gateways.filter((g) => g !== "bank_transfer");
        setAvailableGateways(onlineGateways);
        setSelectedGateway((prev) =>
          prev && onlineGateways.includes(prev) ? prev : (onlineGateways[0] ?? ""),
        );
      }
      if (subData?.cycle === "annual" || subData?.cycle === "yearly") setSelectedCycle("annual");
    }

    if (metersRes.ok) {
      const metersJson = await safeParseJson<{
        data?:
          | Meter[]
          | {
              meters?: Meter[];
              items?: Meter[];
              ai_credits?: RawAiCreditsUsage | null;
              [k: string]: unknown;
            };
        ai_credits?: RawAiCreditsUsage | null;
      }>(metersRes);
      const rawData = metersJson?.data;
      const baseMeters: Meter[] = [];
      let rawAiCredits: RawAiCreditsUsage | null = metersJson?.ai_credits ?? null;

      if (Array.isArray(rawData)) {
        for (const m of rawData) {
          if (m && typeof m === "object") {
            const unlimited =
              Boolean(m.unlimited) ||
              m.limit < 0 ||
              m.limit >= UNLIMITED_CREDITS_THRESHOLD;
            baseMeters.push({ ...m, unlimited });
          }
        }
      } else if (rawData && typeof rawData === "object") {
        if (rawData.ai_credits && typeof rawData.ai_credits === "object") {
          rawAiCredits = rawData.ai_credits;
        }
        const candidateList = Array.isArray(rawData.meters)
          ? rawData.meters
          : Array.isArray(rawData.items)
            ? rawData.items
            : Object.entries(rawData)
                .filter(
                  ([k, v]) =>
                    k !== "ai_credits" &&
                    v !== null &&
                    typeof v === "object" &&
                    "used" in (v as Record<string, unknown>),
                )
                .map(([k, v]) => ({ key: k, ...(v as Record<string, unknown>) }) as Meter);
        for (const m of candidateList) {
          const unlimited =
            Boolean(m.unlimited) ||
            m.limit < 0 ||
            m.limit >= UNLIMITED_CREDITS_THRESHOLD;
          baseMeters.push({ ...m, unlimited });
        }
      }

      const hasAiMeter = baseMeters.some((m) => m.key.toLowerCase().includes("ai"));
      if (!hasAiMeter && rawAiCredits) {
        const rawLimit = Number(
          rawAiCredits.limit ?? rawAiCredits.allowance ?? rawAiCredits.monthly_limit ?? 0,
        );
        const unlimited = isUnlimitedAiCredits(
          rawAiCredits.credits_left ?? rawAiCredits.remaining ?? rawLimit,
          rawAiCredits.unlimited === true || rawLimit < 0 || rawLimit >= UNLIMITED_CREDITS_THRESHOLD,
        );
        const usedVal = Number(rawAiCredits.used ?? rawAiCredits.credits_used ?? 0);
        baseMeters.push({
          key: rawAiCredits.key || "ai_credits",
          label: rawAiCredits.label || "Monthly AI Credits",
          used: Number.isFinite(usedVal) ? Math.max(0, usedVal) : 0,
          limit: unlimited ? -1 : Number.isFinite(rawLimit) ? Math.max(0, rawLimit) : 0,
          unlimited,
          resets_on: typeof rawAiCredits.resets_on === "string" ? rawAiCredits.resets_on : null,
        });
      } else if (!hasAiMeter && aiStatusRes?.ok) {
        const aiJson = await safeParseJson<{
          data?: {
            credits_left?: number | null;
            credits_used?: number | null;
            monthly_limit?: number | null;
            unlimited?: boolean;
            resets_on?: string | null;
          };
        }>(aiStatusRes);
        const d = aiJson?.data;
        if (d && (typeof d.credits_left === "number" || d.unlimited === true)) {
          const unlimited = isUnlimitedAiCredits(d.credits_left, d.unlimited);
          const monthlyLimit =
            typeof d.monthly_limit === "number"
              ? d.monthly_limit
              : typeof d.credits_used === "number" && typeof d.credits_left === "number"
                ? d.credits_used + d.credits_left
                : typeof d.credits_left === "number"
                  ? d.credits_left
                  : 0;
          const used =
            typeof d.credits_used === "number"
              ? d.credits_used
              : unlimited
                ? 0
                : Math.max(0, monthlyLimit - (d.credits_left ?? 0));
          baseMeters.push({
            key: "ai_credits",
            label: "Monthly AI Credits",
            used,
            limit: unlimited ? -1 : monthlyLimit,
            unlimited,
            resets_on: typeof d.resets_on === "string" ? d.resets_on : null,
          });
        }
      }

      setUsage(baseMeters);
    }
    if (billsRes.ok) setInvoices(((await billsRes.json()) as { data: Invoice[] }).data);
    if (plansRes.ok) setPlans(((await plansRes.json()) as { data: PlatformPlan[] }).data);
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleChangePlan(planCode: string, pricePaise: number) {
    setSwitchingCode(planCode);
    try {
      // Paid plans require verified checkout initiation
      if (pricePaise > 0) {
        const chosenGw = selectedGateway || availableGateways[0] || undefined;
        const initRes = await fetch("/api/v1/billing/initiate-checkout", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": getCsrfToken(),
          },
          body: JSON.stringify({
            plan_code: planCode,
            cycle: selectedCycle,
            ...(chosenGw ? { gateway: chosenGw } : {}),
          }),
        });
        const initBody = (await initRes.json()) as {
          data?: CheckoutSession;
          error?: { message: string };
        };
        if (!initRes.ok || !initBody.data) {
          notify.error(initBody.error?.message ?? "Could not initiate subscription payment checkout.");
          return;
        }

        const session = initBody.data;
        const gatewayKey = session.key_id ?? session.gateway_key ?? "";
        const gatewayOrderId = session.gateway_order_id ?? session.order_id ?? "";
        const referenceId = session.reference_id ?? session.invoice_id ?? "";

        // Dynamically load Razorpay SDK before invoking Razorpay modal
        if (
          session.gateway === "razorpay" &&
          gatewayKey &&
          !gatewayKey.includes("placeholder") &&
          gatewayOrderId
        ) {
          const loaded = await loadRazorpayScript();
          const Rzp = loaded
            ? (window as unknown as { Razorpay?: new (opts: Record<string, unknown>) => { open: () => void } }).Razorpay
            : undefined;
          if (Rzp) {
            const rzp = new Rzp({
              key: gatewayKey,
              amount: session.amount_paise,
              currency: session.currency || "INR",
              name: DEFAULT_BRAND_CONFIG.app_name,
              description: `${session.plan_name} (${session.cycle}) Subscription`,
              order_id: gatewayOrderId,
              handler: async (response: {
                razorpay_payment_id: string;
                razorpay_order_id: string;
                razorpay_signature: string;
              }) => {
                await confirmGatewayCheckout(
                  referenceId,
                  response.razorpay_payment_id,
                  response.razorpay_order_id,
                  response.razorpay_signature,
                );
              },
            });
            rzp.open();
            return;
          }
        }

        // Open verified payment checkout modal (supports UTR / Gateway verification)
        setCheckoutSession(session);
        setCheckoutUtr("");
        await load();
        return;
      }

      const response = await fetch("/api/v1/billing/change-plan", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          plan_code: planCode,
          cycle: selectedCycle,
        }),
      });
      const body = (await response.json()) as {
        data?: { plan: string; cycle: string };
        error?: { message: string };
      };
      if (!response.ok) {
        notify.error(body.error?.message ?? "Could not switch plan.");
        return;
      }
      notify.success(`Switched subscription to ${body.data?.plan} (${body.data?.cycle}).`);
      await load();
    } finally {
      setSwitchingCode(null);
    }
  }

  async function confirmGatewayCheckout(
    referenceId: string,
    paymentId: string,
    orderId: string,
    signature: string
  ) {
    const res = await fetch("/api/v1/billing/confirm-checkout", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getCsrfToken(),
      },
      body: JSON.stringify({
        reference_id: referenceId,
        invoice_id: referenceId,
        payment_id: paymentId,
        order_id: orderId,
        signature,
      }),
    });
    const body = (await res.json()) as {
      data?: { plan_name?: string; status?: string };
      error?: { message: string };
    };
    if (!res.ok) {
      notify.error(body.error?.message ?? "Payment signature verification failed.");
      return;
    }
    setCheckoutSession(null);
    notify.success(`Verified payment & activated ${body.data?.plan_name ?? "subscription"}!`);
    await load();
  }

  async function submitCheckoutUtr(e: FormEvent) {
    e.preventDefault();
    if (!checkoutSession || !checkoutUtr.trim()) return;
    const amountPaise = Math.max(1, Math.round(Number(checkoutSession.amount_paise) || 0));
    const response = await fetch("/api/v1/billing/utr", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getCsrfToken(),
      },
      body: JSON.stringify({
        invoice_id: checkoutSession.invoice_id,
        amount_paise: amountPaise,
        utr: checkoutUtr.trim(),
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    if (response.ok) {
      notify.success(
        `Submitted UTR ${checkoutUtr.trim()} for ${checkoutSession.plan_name} (${checkoutSession.cycle}) — pending billing verification.`
      );
      setCheckoutSession(null);
      setCheckoutUtr("");
      await load();
    } else {
      notify.error(body.error?.message ?? "Could not submit UTR reference for billing verification.");
    }
  }

  async function issueInvoice() {
    setIsIssuingInvoice(true);
    try {
      const response = await fetch("/api/v1/billing/invoices", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
      });
      const body = (await response.json()) as {
        data?: { number: string };
        error?: { message: string };
      };
      if (response.ok) {
        notify.success(`Issued GST Invoice ${body.data?.number}.`);
        await load();
      } else {
        notify.error(body.error?.message ?? "Could not issue invoice.");
      }
    } finally {
      setIsIssuingInvoice(false);
    }
  }

  async function submitUtr(e: FormEvent) {
    e.preventDefault();
    if (!utrModalInvoice) return;
    const cleanUtr = utrValue.trim();
    if (!cleanUtr) {
      notify.error("Please enter your bank UTR or transaction reference.");
      return;
    }
    const amountPaise = Math.max(1, Math.round(Number(utrModalInvoice.total_paise) || 0));
    const response = await fetch("/api/v1/billing/utr", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getCsrfToken(),
      },
      body: JSON.stringify({
        invoice_id: utrModalInvoice.id,
        amount_paise: amountPaise,
        utr: cleanUtr,
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    if (response.ok) {
      notify.success(
        `Submitted UTR ${cleanUtr} for invoice ${utrModalInvoice.number} — pending billing verification.`
      );
      setUtrModalInvoice(null);
      setUtrValue("");
      await load();
    } else {
      notify.error(body.error?.message ?? "Could not record UTR reference.");
    }
  }

  async function downloadPdf(id: string, number: string) {
    const response = await fetch(`/api/v1/billing/invoices/${id}/pdf`, {
      credentials: "include",
    });
    if (!response.ok) return;
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${number}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6 pb-12">
      {/* =====================================================================
          PAGE HEADER
         ===================================================================== */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-ink">
              Billing, Plans &amp; Quotas
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
              <ShieldCheck size={12} />
              Enterprise Billing
            </span>
          </div>
          <p className="mt-1 text-[13px] text-muted">
            Manage your subscription tier, monitor resource usage limits, and download GST invoices.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void issueInvoice()}
          disabled={isIssuingInvoice}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
        >
          <Receipt size={14} className={isIssuingInvoice ? "animate-spin" : ""} />
          <span>{isIssuingInvoice ? "Generating..." : "Generate Current Period Invoice"}</span>
        </button>
      </div>

      {loadError ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          <AlertCircle size={16} className="shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {/* =====================================================================
          ORGANIZATION BILLING MODE & TRIAL STATUS BANNERS
         ===================================================================== */}
      {billingContext?.covered_by_organization ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-indigo-950 shadow-2xs">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shrink-0">
              <Building2 size={18} />
            </div>
            <div>
              <div className="font-bold text-slate-900">
                Covered by Organization Plan: {billingContext.organization_name || "Parent Organization"}
              </div>
              <div className="text-slate-600 mt-0.5">
                Billing Mode:{" "}
                <strong className="uppercase font-mono text-indigo-700">
                  {billingContext.billing_mode === "organization_pays"
                    ? "Organization Pays (100% Covered)"
                    : "Hybrid (Core Covered by Org · Add-on Upgrades Available)"}
                </strong>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {billingContext?.tenant_kind === "organization" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-950 shadow-2xs">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shrink-0">
              <Building2 size={18} />
            </div>
            <div>
              <div className="font-bold text-slate-900">
                Organization Multi-Store Subscription Workspace
              </div>
              <div className="text-slate-600 mt-0.5">
                Active Billing Mode:{" "}
                <strong className="uppercase font-mono text-emerald-700">
                  {billingContext.billing_mode || "organization_pays"}
                </strong>{" "}
                · You can configure member store billing rules in{" "}
                <a href="/settings" className="underline font-semibold text-emerald-800">
                  Storefront &amp; Branding Settings
                </a>
                .
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {subscription?.is_trial || subscription?.is_trial_expired ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 text-xs shadow-2xs ${
            subscription.is_trial_expired
              ? "border-rose-200 bg-rose-50 text-rose-950"
              : "border-amber-200 bg-amber-50/80 text-amber-950"
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-xl text-white shrink-0 ${
                subscription.is_trial_expired ? "bg-rose-600" : "bg-amber-600"
              }`}
            >
              <Clock size={18} />
            </div>
            <div>
              <div className="font-bold text-ink">
                {subscription.is_trial_expired
                  ? "Free Trial Period Has Expired"
                  : `Trial Version Active — ${subscription.trial_days_remaining ?? 0} Day(s) Remaining`}
              </div>
              <div className="text-muted mt-0.5">
                {subscription.trial_starts_at
                  ? `Started: ${new Date(subscription.trial_starts_at).toLocaleDateString("en-IN")} · `
                  : ""}
                {subscription.trial_ends_at
                  ? `Expires: ${new Date(subscription.trial_ends_at).toLocaleDateString("en-IN")}`
                  : ""}
                {" — Select a plan below and complete payment verification to activate uninterrupted access."}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          CURRENT ACTIVE PLAN CARD & RESOURCE USAGE METERS
         ===================================================================== */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Active Plan Shield Card */}
        <div className="relative overflow-hidden rounded-2xl border border-line bg-surface lg:col-span-5 flex flex-col justify-between shadow-2xs">
          <StatusStrip status={subscription?.status ?? "active"} />
          <div className="relative flex flex-1 flex-col justify-between p-6">
            {/* Subtle decorative background gradient */}
            <div className="pointer-events-none absolute -top-16 -right-16 h-44 w-44 rounded-full bg-gradient-to-br from-accent/15 to-indigo-500/10 blur-2xl" />

            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Current Active Plan
                </span>
                <StatusBadge
                  status={subscription?.status ?? "active"}
                  pulse={(subscription?.status ?? "active").toLowerCase() === "active"}
                />
              </div>

              <div className="mt-4 flex items-baseline justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight text-ink">
                    {subscription?.plan ?? "Starter"}
                  </h2>
                  <span className="inline-block mt-0.5 text-xs font-medium text-muted">
                    Tier Code: <span className="font-mono font-semibold text-ink-2">{subscription?.plan_code ?? "starter"}</span>
                  </span>
                </div>
                <div className="text-right">
                  <div className="num text-3xl font-semibold text-ink">
                    {formatInr(subscription?.amount_paise ?? 0)}
                  </div>
                  <span className="text-[11px] font-medium text-muted capitalize">
                    / {subscription?.cycle ?? "monthly"} billing
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-6 space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-line bg-bg/60 p-3 text-xs shadow-2xs">
                <div className="flex items-center gap-2 text-muted">
                  <Calendar size={14} className="text-muted" />
                  <span>Current period ends:</span>
                </div>
                <span className="font-mono font-bold text-ink">
                  {subscription?.current_period_end
                    ? new Date(subscription.current_period_end).toLocaleDateString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })
                    : "Auto-renewing"}
                </span>
              </div>

              <div className="flex items-center justify-between px-1 text-[11px] text-muted">
                <span>Automatic prorated renewals</span>
                <span className="font-medium text-ink">18% GST invoice included</span>
              </div>
            </div>
          </div>
        </div>

        {/* Resource Usage Grid */}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 lg:col-span-7">
          {usage.map((meter) => {
            const meta = getMeterMeta(meter.key);
            const Icon = meta.icon;
            const unlimited =
              Boolean(meter.unlimited) ||
              meter.limit < 0 ||
              meter.limit >= UNLIMITED_CREDITS_THRESHOLD;
            const pct = unlimited
              ? 0
              : Math.min(100, Math.round((meter.used / Math.max(1, meter.limit)) * 100));

            return (
              <div
                key={meter.key}
                className="flex flex-col justify-between rounded-xl border border-line bg-surface p-4 shadow-2xs transition hover:border-accent/40"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted">
                      {meter.label}
                    </span>
                    <div className={`flex h-7 w-7 items-center justify-center rounded-lg ${meta.bg} ${meta.color} border ${meta.border}`}>
                      <Icon size={14} />
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-baseline gap-1.5">
                    <span className="num text-2xl font-bold text-ink">
                      {meter.used.toLocaleString("en-IN")}
                    </span>
                    <span className="text-xs font-semibold text-muted">
                      / {unlimited ? "Unlimited" : meter.limit.toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>

                <div className="mt-4">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    {unlimited ? (
                      <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-indigo-500 w-full opacity-60" />
                    ) : (
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          pct > 85 ? "bg-rose-500" : pct > 65 ? "bg-amber-500" : meta.bar
                        }`}
                        style={{ width: `${meter.used <= 0 ? 0 : Math.max(4, pct)}%` }}
                      />
                    )}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] font-medium text-muted">
                    <span>
                      {unlimited
                        ? "Unlimited quota on plan"
                        : `${pct}% of quota used`}
                    </span>
                    {!unlimited ? (
                      <span className="text-muted font-mono text-[10px]">
                        {Math.max(0, meter.limit - meter.used).toLocaleString("en-IN")} left
                        {meter.resets_on ? ` · resets ${meter.resets_on}` : ""}
                      </span>
                    ) : (
                      <span className="text-emerald-600 dark:text-emerald-400 font-bold text-[10px]">
                        Unlimited
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* =====================================================================
          AVAILABLE PLATFORM PLANS SUITE & SWITCHER
         ===================================================================== */}
      {(() => {
        const normCycle = (c?: string) => (c === "yearly" ? "annual" : c);
        const currentKind = billingContext?.tenant_kind ?? "single_store";
        const matchedKindPlans = plans.filter(
          (plan) => (plan.target_kind ?? "single_store") === currentKind,
        );
        const visiblePlans = matchedKindPlans.length > 0 ? matchedKindPlans : plans;

        return (
          <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-ink">Available Platform Plans</h2>
                  <span className="rounded-full bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-muted border border-line">
                    {visiblePlans.length} Tiers
                  </span>
                </div>
                <p className="mt-0.5 text-[13px] text-muted">
                  Upgrade or switch your subscription tier at any time. Limits and features update immediately.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {availableGateways.length > 1 ? (
                  <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1 shadow-2xs">
                    <span className="px-2 text-[11px] font-semibold text-muted">Pay via:</span>
                    {availableGateways.map((gw) => (
                      <button
                        key={gw}
                        type="button"
                        onClick={() => setSelectedGateway(gw)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize transition cursor-pointer ${
                          selectedGateway === gw
                            ? "bg-accent text-accent-ink shadow-xs"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        {gw}
                      </button>
                    ))}
                  </div>
                ) : null}

                {/* Billing Cycle Toggle */}
                <div className="inline-flex rounded-xl border border-line bg-bg p-1 shadow-2xs">
                <button
                  type="button"
                  onClick={() => setSelectedCycle("monthly")}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    selectedCycle === "monthly"
                      ? "bg-accent text-accent-ink shadow-xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  Monthly Billing
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedCycle("annual")}
                  className={`relative flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    selectedCycle === "annual"
                      ? "bg-accent text-accent-ink shadow-xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <span>Annual Billing</span>
                  <span className="rounded-full bg-emerald-100 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-800">
                    Save 16%
                  </span>
                </button>
              </div>
              </div>
            </div>

            {/* Plan Cards Grid */}
            <div className={`mt-6 grid gap-6 ${visiblePlans.length === 2 ? "xl:grid-cols-2" : "xl:grid-cols-3"}`}>
              {visiblePlans.map((plan) => {
                const isCurrent =
                  subscription?.plan_code === plan.code && normCycle(subscription?.cycle) === selectedCycle;
                const pricePaise =
                  plan.prices.find((p) => normCycle(p.cycle) === selectedCycle)?.amount_paise ??
                  plan.prices[0]?.amount_paise ??
                  0;
                const enabledFeatures = (plan.features ?? []).filter((f) => f.enabled);
                const isEnterprise = plan.code.toLowerCase().includes("enterprise");
                const isProfessional = plan.code.toLowerCase().includes("pro");
                const coveredByOrgLocked =
                  Boolean(billingContext?.covered_by_organization) &&
                  billingContext?.billing_mode === "organization_pays";

                return (
                  <div
                    key={plan.code}
                    className={`relative flex flex-col justify-between rounded-2xl border p-6 transition-all duration-200 ${
                      isCurrent
                        ? "border-accent bg-accent-soft/20 ring-1 ring-accent/30 shadow-sm"
                        : isEnterprise
                          ? "border-accent/40 bg-surface hover:border-accent hover:shadow-md"
                          : "border-line bg-surface hover:border-slate-300 hover:shadow-md"
                    }`}
                  >
                    {/* Current Plan Badge */}
                    {isCurrent ? (
                      <div className="absolute -top-3 left-6">
                        <span className="inline-flex items-center gap-1 rounded-full bg-accent px-3 py-0.5 text-[11px] font-semibold text-accent-ink shadow-xs">
                          <Check size={11} strokeWidth={2.5} />
                          Current Active Plan
                        </span>
                      </div>
                    ) : isEnterprise ? (
                      <div className="absolute -top-3 left-6">
                        <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-3 py-0.5 text-[11px] font-semibold text-accent border border-accent/20 shadow-xs">
                          <Crown size={10} />
                          Recommended Tier
                        </span>
                      </div>
                    ) : null}

                    <div>
                      {/* Plan Name & Tagline */}
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-lg font-semibold text-ink">{plan.name}</h3>
                            <span className="rounded-md bg-bg px-2 py-0.5 text-[10px] font-semibold uppercase text-muted border border-line">
                              {plan.target_kind === "organization" ? "Organization Plan" : "Store Plan"}
                            </span>
                          </div>
                          <p className="text-xs text-muted mt-1">
                            {plan.description ||
                              (isEnterprise
                                ? "For multi-outlet retail chains & hypermarkets"
                                : isProfessional
                                  ? "For expanding retail businesses"
                                  : "For single-counter boutique stores")}
                          </p>
                        </div>
                      </div>

                      {/* Price Header */}
                      <div className="mt-4 flex items-baseline gap-1.5 border-b border-line pb-4">
                        <span className="num text-3xl font-semibold text-ink">
                          {formatInr(pricePaise)}
                        </span>
                        <span className="text-xs font-semibold text-muted capitalize">
                          / {selectedCycle}
                        </span>
                      </div>

                      {/* Plan Quotas Section */}
                      <div className="mt-5">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                          Plan Quotas &amp; Capacities
                        </span>
                        <ul className="mt-2.5 space-y-2 text-[13px]">
                          {plan.limits.slice(0, 5).map((lim) => (
                            <li key={lim.key} className="flex items-center justify-between">
                              <span className="text-muted font-medium">{lim.name}</span>
                              <span className="num font-semibold text-ink">
                                {lim.value < 0 ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                                    <InfinityIcon size={13} />
                                    Unlimited
                                  </span>
                                ) : (
                                  lim.value.toLocaleString("en-IN")
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      {/* Included Modules Section */}
                      <div className="mt-5 border-t border-line pt-4">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                            Included Platform Modules
                          </span>
                          <span className="text-[11px] font-semibold text-muted">
                            {enabledFeatures.length} Active
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {enabledFeatures.slice(0, 8).map((f) => (
                            <span
                              key={f.key}
                              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink shadow-2xs"
                            >
                              <Check size={10} className="text-emerald-600" />
                              <span>{f.name}</span>
                            </span>
                          ))}
                          {enabledFeatures.length > 8 ? (
                            <span className="inline-flex items-center rounded-lg bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-muted border border-line">
                              +{enabledFeatures.length - 8} more features
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* Switch Plan Button */}
                    <div className="mt-6 border-t border-line pt-4">
                      <button
                        type="button"
                        disabled={isCurrent || switchingCode === plan.code || coveredByOrgLocked}
                        onClick={() => void handleChangePlan(plan.code, pricePaise)}
                        className={`inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl text-[13px] font-semibold transition shadow-2xs ${
                          isCurrent || coveredByOrgLocked
                            ? "border border-line bg-bg text-muted cursor-default"
                            : "bg-accent text-accent-ink hover:opacity-95 cursor-pointer shadow-xs"
                        }`}
                      >
                        {coveredByOrgLocked ? (
                          <span>Managed by Parent Organization</span>
                        ) : isCurrent ? (
                          <>
                            <Check size={14} strokeWidth={2.5} />
                            <span>Active Plan</span>
                          </>
                        ) : switchingCode === plan.code ? (
                          <>
                            <RotateCcw size={14} className="animate-spin" />
                            <span>Initiating Checkout...</span>
                          </>
                        ) : pricePaise > 0 ? (
                          <>
                            <CreditCard size={13} />
                            <span>Pay &amp; Upgrade to {plan.name}</span>
                            <ArrowRight size={13} />
                          </>
                        ) : (
                          <>
                            <span>Switch to {plan.name}</span>
                            <ArrowRight size={13} />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* =====================================================================
          GST SUBSCRIPTION INVOICES TABLE
         ===================================================================== */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-bg/50 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-ink">GST Subscription Invoices</h2>
              <span className="rounded-full bg-bg px-2 py-0.5 text-[10px] font-bold text-muted">
                {invoices.length} Invoices
              </span>
            </div>
            <p className="text-xs text-muted">
              Download tax invoices or submit UTR payment reference for open bills.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void issueInvoice()}
            disabled={isIssuingInvoice}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-bg"
          >
            <Receipt size={13} className="text-muted" />
            <span>Generate Invoice</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-bg/60 text-[10px] font-bold uppercase tracking-wider text-muted">
                <th className="px-6 py-3.5">Invoice Number</th>
                <th className="px-6 py-3.5">Invoice Type</th>
                <th className="px-6 py-3.5">Status</th>
                <th className="px-6 py-3.5">Total (Incl. 18% GST)</th>
                <th className="px-6 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {invoices.map((invoice) => (
                <tr key={invoice.id} className="hover:bg-bg/60 transition">
                  <td className="px-6 py-3.5">
                    <div className="flex items-center gap-2">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface-muted text-muted">
                        <FileText size={13} />
                      </div>
                      <span className="font-mono font-bold text-ink">{invoice.number}</span>
                    </div>
                  </td>

                  <td className="px-6 py-3.5">
                    {invoice.specimen ? (
                      <span className="inline-flex items-center rounded-md bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-muted">
                        Specimen Bill
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300">
                        GST Tax Invoice
                      </span>
                    )}
                  </td>

                  <td className="px-6 py-3.5">
                    <StatusBadge
                      status={invoice.status === "void" ? "voided" : invoice.status}
                    />
                  </td>

                  <td className="px-6 py-3.5 num font-bold text-ink text-sm">
                    {formatInr(invoice.total_paise)}
                  </td>

                  <td className="px-6 py-3.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      {invoice.status !== "paid" && invoice.status !== "void" && invoice.status !== "voided" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setUtrModalInvoice(invoice);
                            setUtrValue("");
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-95 transition cursor-pointer shadow-2xs"
                        >
                          <CreditCard size={12} />
                          <span>Record UTR</span>
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => void downloadPdf(invoice.id, invoice.number)}
                        title="Download GST PDF Invoice"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-surface-muted transition cursor-pointer"
                      >
                        <Download size={13} className="text-muted" />
                        <span>PDF</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-14 text-center">
                    <div className="flex h-12 w-12 mx-auto items-center justify-center rounded-2xl bg-surface-muted text-muted">
                      <Receipt size={24} />
                    </div>
                    <p className="mt-3 text-sm font-semibold text-ink">No GST Invoices Generated</p>
                    <p className="text-xs text-muted max-w-sm mx-auto mt-1">
                      No subscription tax invoices have been issued yet. Click &ldquo;Generate Current Period Invoice&rdquo; above to create your store&apos;s invoice.
                    </p>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      {/* =====================================================================
          RECORD BANK TRANSFER UTR MODAL
         ===================================================================== */}
      <Modal
        open={Boolean(utrModalInvoice)}
        onClose={() => setUtrModalInvoice(null)}
        title="Record Bank Transfer UTR"
        eyebrow="INVOICE SETTLEMENT"
        description={utrModalInvoice ? `Invoice: ${utrModalInvoice.number}` : undefined}
        icon={<CreditCard size={16} />}
        headerBadge={utrModalInvoice?.number}
        tone="info"
        size="sm"
      >
        {utrModalInvoice ? (
          <form onSubmit={submitUtr} className="space-y-4">
            <div className="rounded-xl border border-line bg-bg/60 p-3 text-xs text-muted">
              <span className="font-semibold text-ink">Payment Verification Note:</span>
              <p className="mt-0.5">
                Enter the 12-digit transaction reference (UTR) provided by your bank app (UPI, NEFT, IMPS, RTGS) after transferring{" "}
                <strong className="text-ink font-bold">{formatInr(utrModalInvoice.total_paise)}</strong>.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink">
                12-Digit Bank UTR / Reference Number
              </label>
              <input
                required
                minLength={6}
                value={utrValue}
                onChange={(e) => setUtrValue(e.target.value)}
                placeholder="e.g. 412389012345"
                className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setUtrModalInvoice(null)}
                className="h-10 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-10 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 transition cursor-pointer"
              >
                Submit UTR for Verification
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* =====================================================================
          SUBSCRIPTION PAYMENT CHECKOUT & VERIFICATION MODAL
         ===================================================================== */}
      <Modal
        open={Boolean(checkoutSession)}
        onClose={() => setCheckoutSession(null)}
        title="Subscription Payment Checkout"
        eyebrow="PLAN UPGRADE"
        description={
          checkoutSession
            ? `Order ${checkoutSession.gateway_order_id ?? checkoutSession.order_id ?? checkoutSession.reference_id} · Ref ${checkoutSession.invoice_number ?? checkoutSession.reference_id}`
            : undefined
        }
        icon={<CreditCard size={16} />}
        headerBadge={checkoutSession?.plan_name}
        tone="brand"
        size="md"
      >
        {checkoutSession ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-line bg-bg/60 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink">
                  {checkoutSession.plan_name} ({checkoutSession.cycle} billing)
                </span>
                <span className="num font-semibold text-ink">
                  {formatInr(checkoutSession.subtotal_paise)}
                </span>
              </div>
              <div className="flex items-center justify-between text-muted">
                <span>GST (18% IGST/CGST+SGST)</span>
                <span className="num font-medium text-ink">
                  {formatInr(checkoutSession.gst_paise ?? checkoutSession.tax_paise ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-2 text-sm font-semibold text-ink">
                <span>Total Payable</span>
                <span className="num text-accent">
                  {formatInr(checkoutSession.amount_paise)}
                </span>
              </div>
            </div>

            <form onSubmit={submitCheckoutUtr} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Enter UPI / NEFT / Gateway Transaction UTR Reference (Min 6 chars) *
                </label>
                <input
                  required
                  minLength={6}
                  value={checkoutUtr}
                  onChange={(e) => setCheckoutUtr(e.target.value)}
                  placeholder="e.g. 412398765432 or pay_RzpLiveRef01"
                  className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink focus:border-accent focus:outline-none"
                />
                <p className="mt-1 text-xs text-muted">
                  Your UTR reference will be queued for Super Admin billing verification. Your plan activates once approved.
                </p>
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setCheckoutSession(null)}
                  className="h-10 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 transition cursor-pointer"
                >
                  <ShieldCheck size={14} />
                  <span>Submit UTR for Verification</span>
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
