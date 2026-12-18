"use client";

import {
  Button,
  DEFAULT_BRAND_CONFIG,
  formatCurrency,
  notify,
  type BrandConfig,
  type CurrencyConfig,
} from "@selfx/ui";
import {
  AlertTriangle,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  FileText,
  Landmark,
  Loader2,
  Lock,
  Mail,
  Printer,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wallet,
} from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

type PublicLink = {
  id: string;
  token: string;
  code: string;
  title: string;
  description?: string | null;
  amount_paise: number;
  currency: string;
  formatted_amount?: string;
  status: "active" | "paid" | "expired" | "cancelled" | string;
  expires_at?: string | null;
  paid_at?: string | null;
  payment_gateway?: string | null;
  payment_reference?: string | null;
  invoice_id?: string | null;
  invoice_number?: string | null;
  created_at?: string | null;
};

type PublicGateway = {
  provider: string;
  label: string;
  mode?: string;
  key_id?: string;
  publishable_key?: string;
  bank_name?: string | null;
  account_name?: string | null;
  account_number?: string | null;
  ifsc?: string | null;
  branch?: string | null;
  upi_id?: string | null;
  instructions?: string | null;
};

type PublicPayload = {
  link: PublicLink;
  currency?: CurrencyConfig;
  formatted_amount?: string;
  tenant?: {
    name: string;
    legal_name?: string | null;
    slug?: string | null;
    email?: string | null;
  } | null;
  branding?: Partial<BrandConfig> | null;
  invoice?: {
    id: string;
    number: string;
    status: string;
    total_paise: number;
    currency?: string;
    paid_at?: string | null;
    payment_gateway?: string | null;
    payment_reference?: string | null;
  } | null;
  pending_utr?: {
    id: string;
    utr: string;
    status: string;
    amount_paise: number;
    created_at?: string | null;
  } | null;
  gateways?: PublicGateway[];
  available_gateways?: string[];
  bank_transfer?: PublicGateway | null;
};

type InitiateResponse = {
  reference_id: string;
  gateway: string;
  gateway_order_id?: string | null;
  client_secret?: string | null;
  key_id?: string | null;
  publishable_key?: string | null;
  mode?: string;
  amount_paise: number;
  currency: string;
  payment_link_code: string;
  title: string;
};

type RazorpaySuccessResponse = {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_signature: string;
};

type RazorpayInstance = {
  open: () => void;
  on: (event: string, handler: (err: { error?: { description?: string } }) => void) => void;
};

type StripeCardElement = {
  mount: (el: HTMLElement) => void;
  unmount: () => void;
  destroy: () => void;
};

type StripeInstance = {
  elements: () => {
    create: (type: "card", opts?: Record<string, unknown>) => StripeCardElement;
  };
  confirmCardPayment: (
    clientSecret: string,
    data: {
      payment_method: {
        card: StripeCardElement;
        billing_details?: { name?: string; email?: string };
      };
    },
  ) => Promise<{
    error?: { message?: string };
    paymentIntent?: { id: string; status: string };
  }>;
};

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
    Stripe?: (publishableKey: string) => StripeInstance;
  }
}

const GATEWAY_LABELS: Record<string, string> = {
  razorpay: "Razorpay",
  stripe: "Stripe",
  phonepe: "PhonePe",
  paytm: "Paytm",
  bank_transfer: "Bank Transfer / UPI",
  manual_bank: "Bank Transfer",
  manual: "Manual",
};

function humanGateway(gw?: string | null): string {
  if (!gw) return "Online Payment";
  const k = gw.trim().toLowerCase();
  return GATEWAY_LABELS[k] ?? gw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtDateTime(val?: string | null): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function resolveLogoUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("data:")) {
    return trimmed;
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function formatExpiryCountdown(expiresAt?: string | null, nowMs?: number): string | null {
  if (!expiresAt) return null;
  const target = new Date(expiresAt).getTime();
  if (Number.isNaN(target)) return null;
  const diff = target - (nowMs ?? Date.now());
  if (diff <= 0) return "Expired";
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 7) {
    return `Valid until ${fmtDateTime(expiresAt)}`;
  }
  if (days >= 1) {
    const remH = hours % 24;
    return `Expires in ${days}d ${remH}h`;
  }
  if (hours >= 1) {
    const remM = mins % 60;
    return `Expires in ${hours}h ${remM}m`;
  }
  return `Expires in ${Math.max(1, mins)}m`;
}

function loadExternalScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === "true") {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), {
        once: true,
      });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

async function publicApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: "omit",
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: Record<string, unknown> | null = null;
  if (text) {
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = null;
    }
  }
  if (!res.ok) {
    const errObj = body?.error as { message?: string } | undefined;
    const msg =
      errObj?.message ||
      (typeof body?.message === "string" ? body.message : null) ||
      `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return body as T;
}

export default function PublicPaymentLinkCheckoutPage() {
  const params = useParams();
  const token = String(params?.token ?? "");

  const [payload, setPayload] = useState<PublicPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [selectedProvider, setSelectedProvider] = useState<string>("");
  const [processing, setProcessing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Stripe Elements session state
  const [stripeSession, setStripeSession] = useState<InitiateResponse | null>(null);
  const [stripeReady, setStripeReady] = useState(false);
  const stripeMountRef = useRef<HTMLDivElement>(null);
  const stripeInstanceRef = useRef<StripeInstance | null>(null);
  const stripeCardRef = useRef<StripeCardElement | null>(null);

  // Bank Transfer UTR submission state
  const [utrInput, setUtrInput] = useState("");
  const [utrNotes, setUtrNotes] = useState("");
  const [submittingUtr, setSubmittingUtr] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await publicApi<{ data?: PublicPayload }>(
        `/api/v1/public/payment-links/${encodeURIComponent(token)}`,
      );
      const data = res?.data ?? null;
      setPayload(data);
      const gws = data?.gateways ?? [];
      setSelectedProvider((prev) => {
        if (prev && gws.some((g) => g.provider === prev)) return prev;
        return gws[0]?.provider ?? "";
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "This payment link could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  // Tick expiry countdown every 30s when active
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  // Mount Stripe Card Element whenever a Stripe session is created
  useEffect(() => {
    if (!stripeSession || stripeSession.gateway !== "stripe" || !stripeSession.publishable_key) {
      return;
    }
    let cancelled = false;
    setStripeReady(false);

    void loadExternalScript("https://js.stripe.com/v3/")
      .then(() => {
        if (cancelled || !window.Stripe || !stripeMountRef.current) return;
        const stripe = window.Stripe(stripeSession.publishable_key!);
        const elements = stripe.elements();
        const cs = getComputedStyle(document.documentElement);
        const inkColor = cs.getPropertyValue("--ink").trim() || "rgb(15, 23, 42)";
        const faintColor = cs.getPropertyValue("--faint").trim() || "rgb(100, 116, 139)";
        const card = elements.create("card", {
          hidePostalCode: true,
          style: {
            base: {
              fontSize: "15px",
              color: inkColor,
              "::placeholder": { color: faintColor },
            },
          },
        });
        card.mount(stripeMountRef.current);
        stripeInstanceRef.current = stripe;
        stripeCardRef.current = card;
        setStripeReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          notify.error("Could not load Stripe checkout library. Please check your connection.");
        }
      });

    return () => {
      cancelled = true;
      try {
        stripeCardRef.current?.unmount();
        stripeCardRef.current?.destroy();
      } catch {
        // ignore cleanup errors
      }
      stripeCardRef.current = null;
      stripeInstanceRef.current = null;
    };
  }, [stripeSession]);

  // Reset Stripe session if user switches payment method
  useEffect(() => {
    if (selectedProvider !== "stripe") {
      setStripeSession(null);
      setStripeReady(false);
    }
  }, [selectedProvider]);

  const link = payload?.link ?? null;
  const tenant = payload?.tenant ?? null;
  const branding = payload?.branding ?? null;
  const invoice = payload?.invoice ?? null;
  const pendingUtr = payload?.pending_utr ?? null;
  const gateways = useMemo(() => payload?.gateways ?? [], [payload?.gateways]);
  const currency = payload?.currency;
  const brandName = branding?.app_name || tenant?.name || DEFAULT_BRAND_CONFIG.app_name;
  const logoUrl = resolveLogoUrl(branding?.logo_light_url || branding?.logo_dark_url);
  const supportEmail = branding?.support_email || null;

  const formattedAmount = useMemo(() => {
    if (!link) return "";
    return formatCurrency(link.amount_paise, currency ?? { code: link.currency || "INR" });
  }, [link, currency]);

  const activeGateway = useMemo(
    () => gateways.find((g) => g.provider === selectedProvider) ?? null,
    [gateways, selectedProvider],
  );

  const expiryText = useMemo(
    () => formatExpiryCountdown(link?.expires_at, nowMs),
    [link?.expires_at, nowMs],
  );

  async function copyField(key: string, value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      notify.success(`${label} copied.`);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      notify.error("Could not copy to clipboard.");
    }
  }

  async function handleRazorpayPay() {
    if (!link) return;
    setProcessing(true);
    try {
      const initRes = await publicApi<{ data?: InitiateResponse }>(
        `/api/v1/public/payment-links/${encodeURIComponent(token)}/initiate`,
        {
          method: "POST",
          body: JSON.stringify({ gateway: "razorpay" }),
        },
      );
      const init = initRes?.data;
      if (!init?.key_id || !init.gateway_order_id) {
        throw new Error("Razorpay checkout session could not be initialized.");
      }

      await loadExternalScript("https://checkout.razorpay.com/v1/checkout.js");
      if (!window.Razorpay) {
        throw new Error("Razorpay checkout script failed to initialize.");
      }

      await new Promise<void>((resolve, reject) => {
        const rzp = new window.Razorpay!({
          key: init.key_id,
          amount: init.amount_paise,
          currency: init.currency || link.currency || "INR",
          name: brandName,
          description: `${link.title} (${link.code})`,
          order_id: init.gateway_order_id,
          prefill: {
            name: tenant?.name || "",
            email: tenant?.email || "",
          },
          notes: {
            payment_link_code: link.code,
          },
          modal: {
            ondismiss: () => {
              setProcessing(false);
              resolve();
            },
          },
          handler: async (response: RazorpaySuccessResponse) => {
            try {
              await publicApi(
                `/api/v1/public/payment-links/${encodeURIComponent(token)}/confirm`,
                {
                  method: "POST",
                  body: JSON.stringify({
                    reference_id: init.reference_id,
                    payment_id: response.razorpay_payment_id,
                    signature: response.razorpay_signature,
                  }),
                },
              );
              notify.success("Payment verified and recorded! Generating receipt...");
              await load();
              resolve();
            } catch (confirmErr) {
              reject(confirmErr);
            }
          },
        });

        rzp.on("payment.failed", (evt) => {
          reject(new Error(evt?.error?.description || "Payment was declined by Razorpay."));
        });

        rzp.open();
      });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not complete Razorpay payment.");
    } finally {
      setProcessing(false);
    }
  }

  async function handleStripeInit() {
    if (!link) return;
    setProcessing(true);
    try {
      const initRes = await publicApi<{ data?: InitiateResponse }>(
        `/api/v1/public/payment-links/${encodeURIComponent(token)}/initiate`,
        {
          method: "POST",
          body: JSON.stringify({ gateway: "stripe" }),
        },
      );
      const init = initRes?.data;
      if (!init?.client_secret || !init.publishable_key) {
        throw new Error("Stripe payment session could not be initialized.");
      }
      setStripeSession(init);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not initialize Stripe checkout.");
    } finally {
      setProcessing(false);
    }
  }

  async function handleStripeConfirm(e: FormEvent) {
    e.preventDefault();
    if (!stripeSession?.client_secret || !stripeInstanceRef.current || !stripeCardRef.current) {
      notify.error("Card input is still loading. Please wait a moment.");
      return;
    }
    setProcessing(true);
    try {
      const result = await stripeInstanceRef.current.confirmCardPayment(
        stripeSession.client_secret,
        {
          payment_method: {
            card: stripeCardRef.current,
            billing_details: {
              name: tenant?.name || undefined,
              email: tenant?.email || undefined,
            },
          },
        },
      );
      if (result.error) {
        throw new Error(result.error.message || "Card payment failed.");
      }
      if (!result.paymentIntent || result.paymentIntent.status !== "succeeded") {
        throw new Error("Payment did not succeed. Please try again.");
      }

      await publicApi(`/api/v1/public/payment-links/${encodeURIComponent(token)}/confirm`, {
        method: "POST",
        body: JSON.stringify({
          reference_id: stripeSession.reference_id,
          payment_id: result.paymentIntent.id,
          signature: stripeSession.client_secret,
        }),
      });
      notify.success("Payment confirmed! Generating your receipt...");
      setStripeSession(null);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Stripe payment confirmation failed.");
    } finally {
      setProcessing(false);
    }
  }

  async function handleGenericGatewayInit(provider: string) {
    setProcessing(true);
    try {
      const initRes = await publicApi<{ data?: InitiateResponse }>(
        `/api/v1/public/payment-links/${encodeURIComponent(token)}/initiate`,
        {
          method: "POST",
          body: JSON.stringify({ gateway: provider }),
        },
      );
      const ref = initRes?.data?.reference_id;
      notify.info(
        `Payment session ${ref || ""} created for ${humanGateway(provider)}. Complete the checkout prompt or choose another available method.`,
      );
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : `Could not start ${humanGateway(provider)} checkout.`,
      );
    } finally {
      setProcessing(false);
    }
  }

  async function handleUtrSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = utrInput.trim();
    if (cleaned.length < 4) {
      notify.error("Please enter a valid UTR or transaction reference (at least 4 characters).");
      return;
    }
    setSubmittingUtr(true);
    try {
      await publicApi(`/api/v1/public/payment-links/${encodeURIComponent(token)}/submit-utr`, {
        method: "POST",
        body: JSON.stringify({
          utr: cleaned,
          notes: utrNotes.trim() || undefined,
        }),
      });
      notify.success("Bank transfer reference submitted for verification!");
      setUtrInput("");
      setUtrNotes("");
      await load();
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : "Could not submit bank transfer reference.",
      );
    } finally {
      setSubmittingUtr(false);
    }
  }

  const statusLower = (link?.status ?? "").toLowerCase();
  const bankDetails =
    activeGateway?.provider === "bank_transfer" ? activeGateway : payload?.bank_transfer ?? null;

  return (
    <div className="min-h-screen bg-bg px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-xl space-y-5">
        {/* Brand Header */}
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt={brandName}
                className="h-9 max-w-[140px] object-contain"
              />
            ) : (
              <div className="grid size-10 place-items-center rounded-2xl bg-accent text-[14px] font-semibold text-accent-ink shadow-xs">
                {brandName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div>
              <p className="text-[15px] font-semibold leading-tight text-ink">{brandName}</p>
              <p className="text-[11.5px] text-muted">Hosted Payment Checkout</p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11.5px] font-medium text-muted shadow-2xs">
            <Lock className="size-3 text-emerald-600" />
            Secure Link
          </span>
        </header>

        {/* Loading State */}
        {loading && !payload ? (
          <div className="rounded-3xl border border-line bg-surface p-10 text-center shadow-sm space-y-3">
            <Loader2 className="mx-auto size-7 animate-spin text-accent" />
            <p className="text-[14px] font-medium text-muted">Loading payment request...</p>
          </div>
        ) : loadError && !payload ? (
          /* Not Found / Network Error */
          <div className="rounded-3xl border border-line bg-surface p-8 text-center shadow-sm space-y-4">
            <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
              <AlertTriangle className="size-6" />
            </div>
            <div>
              <h1 className="text-[18px] font-semibold text-ink">Payment link unavailable</h1>
              <p className="mt-1 text-[13.5px] text-muted">{loadError}</p>
            </div>
            <div className="flex justify-center gap-2 pt-1">
              <Button variant="secondary" onClick={() => void load()}>
                <RefreshCw className="size-3.5" />
                Try Again
              </Button>
            </div>
          </div>
        ) : link ? (
          /* Main Checkout Card */
          <main className="overflow-hidden rounded-3xl border border-line bg-surface shadow-sm">
            {/* Top Summary Band */}
            <div className="border-b border-line bg-surface-muted/45 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 font-mono text-[12px] font-semibold text-accent">
                  {link.code}
                </span>

                {statusLower === "active" && expiryText ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11.5px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
                    <Clock className="size-3" />
                    {expiryText}
                  </span>
                ) : statusLower === "paid" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
                    <CheckCircle2 className="size-3.5" />
                    Paid
                  </span>
                ) : statusLower === "expired" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
                    <Clock className="size-3.5" />
                    Expired
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
                    <Ban className="size-3.5" />
                    Cancelled
                  </span>
                )}
              </div>

              <div className="space-y-1">
                {tenant?.name ? (
                  <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-muted">
                    <Building2 className="size-3.5 text-faint" />
                    <span>Billed to {tenant.name}</span>
                  </p>
                ) : null}
                <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-ink">
                  {link.title}
                </h1>
                {link.description ? (
                  <p className="text-[13.5px] leading-relaxed text-muted">{link.description}</p>
                ) : null}
              </div>

              <div className="flex items-baseline justify-between rounded-2xl border border-line bg-surface px-4 py-3.5">
                <span className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                  {statusLower === "paid" ? "Amount Paid" : "Amount Due"}
                </span>
                <span className="num text-[26px] font-semibold tracking-tight text-ink">
                  {formattedAmount}
                </span>
              </div>
            </div>

            {/* Body based on status */}
            <div className="p-6 space-y-5">
              {/* PAID RECEIPT STATE */}
              {statusLower === "paid" ? (
                <div className="space-y-5">
                  <div className="flex items-start gap-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/75 p-4 dark:border-emerald-800/70 dark:bg-emerald-950/40">
                    <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white shadow-xs">
                      <CheckCircle2 className="size-5" />
                    </div>
                    <div>
                      <h2 className="text-[15.5px] font-semibold text-emerald-950 dark:text-emerald-100">
                        Payment Received
                      </h2>
                      <p className="mt-0.5 text-[13px] text-emerald-800/90 dark:text-emerald-200/90">
                        Thank you! Your payment has been verified and recorded automatically.
                      </p>
                    </div>
                  </div>

                  <dl className="divide-y divide-line rounded-2xl border border-line bg-bg/60 text-[13px]">
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <dt className="text-muted">Invoice Number</dt>
                      <dd className="font-mono font-semibold text-accent">
                        {invoice?.number || link.invoice_number || "Issued"}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <dt className="text-muted">Paid On</dt>
                      <dd className="num font-medium text-ink">
                        {fmtDateTime(link.paid_at || invoice?.paid_at)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <dt className="text-muted">Payment Method</dt>
                      <dd className="font-medium text-ink">
                        {humanGateway(link.payment_gateway || invoice?.payment_gateway)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-4 py-3">
                      <dt className="text-muted">Reference ID</dt>
                      <dd className="max-w-[240px] truncate font-mono text-[12.5px] font-medium text-ink">
                        {link.payment_reference || invoice?.payment_reference || "—"}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex justify-end print:hidden">
                    <Button variant="secondary" onClick={() => window.print()}>
                      <Printer className="size-3.5" />
                      Print Receipt
                    </Button>
                  </div>
                </div>
              ) : statusLower === "expired" || statusLower === "cancelled" ? (
                /* EXPIRED / CANCELLED STATE */
                <div className="space-y-4">
                  <div
                    className={`flex items-start gap-3.5 rounded-2xl border p-4 ${
                      statusLower === "expired"
                        ? "border-amber-200 bg-amber-50/75 dark:border-amber-800/70 dark:bg-amber-950/40"
                        : "border-rose-200 bg-rose-50/75 dark:border-rose-800/70 dark:bg-rose-950/40"
                    }`}
                  >
                    <div
                      className={`grid size-10 shrink-0 place-items-center rounded-xl text-white ${
                        statusLower === "expired" ? "bg-amber-600" : "bg-rose-600"
                      }`}
                    >
                      {statusLower === "expired" ? (
                        <Clock className="size-5" />
                      ) : (
                        <Ban className="size-5" />
                      )}
                    </div>
                    <div>
                      <h2 className="text-[15.5px] font-semibold text-ink">
                        {statusLower === "expired"
                          ? "This payment link has expired"
                          : "This payment link has been cancelled"}
                      </h2>
                      <p className="mt-1 text-[13px] leading-relaxed text-muted">
                        {statusLower === "expired"
                          ? `The validity window for ${link.code} ended${link.expires_at ? ` on ${fmtDateTime(link.expires_at)}` : ""}. Please contact ${brandName} support to request a fresh payment link.`
                          : `This payment request (${link.code}) is no longer active. Please reach out to ${brandName} support if you still need to complete payment.`}
                      </p>
                    </div>
                  </div>

                  {supportEmail ? (
                    <a
                      href={`mailto:${supportEmail}?subject=${encodeURIComponent(`Request fresh payment link for ${link.code}`)}`}
                      className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-bg text-[13.5px] font-semibold text-ink transition hover:bg-surface-muted"
                    >
                      <Mail className="size-4 text-accent" />
                      Contact Support ({supportEmail})
                    </a>
                  ) : null}
                </div>
              ) : (
                /* ACTIVE CHECKOUT STATE */
                <div className="space-y-5">
                  {/* Pending UTR Verification Banner */}
                  {pendingUtr ? (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 dark:border-amber-800/70 dark:bg-amber-950/40 space-y-2">
                      <div className="flex items-start gap-3">
                        <Clock className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-300" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[14px] font-semibold text-amber-950 dark:text-amber-100">
                            Bank Transfer Submitted — Pending Verification
                          </p>
                          <p className="mt-0.5 text-[12.5px] text-amber-900/85 dark:text-amber-200/85">
                            Reference{" "}
                            <span className="font-mono font-semibold">{pendingUtr.utr}</span> was
                            received on {fmtDateTime(pendingUtr.created_at)}. Once verified by the
                            billing team, your receipt will appear here automatically.
                          </p>
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <Button variant="secondary" size="sm" onClick={() => void load()}>
                          <RefreshCw className="size-3.5" />
                          Check Status
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {gateways.length === 0 ? (
                    <div className="rounded-2xl border border-line bg-bg p-5 text-center space-y-2">
                      <Wallet className="mx-auto size-6 text-muted" />
                      <p className="text-[14px] font-semibold text-ink">
                        No online payment methods enabled yet
                      </p>
                      <p className="text-[12.5px] text-muted">
                        Please contact {supportEmail || `${brandName} support`} to enable a payment
                        gateway or bank transfer instructions.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Gateway Selector */}
                      <div className="space-y-2.5">
                        <p className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                          Choose Payment Method
                        </p>
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          {gateways.map((gw) => {
                            const selected = gw.provider === selectedProvider;
                            const isBank = gw.provider === "bank_transfer";
                            const isUpiApp =
                              gw.provider === "phonepe" || gw.provider === "paytm";

                            return (
                              <button
                                key={gw.provider}
                                type="button"
                                onClick={() => setSelectedProvider(gw.provider)}
                                className={`flex cursor-pointer items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                                  selected
                                    ? "border-accent bg-accent-soft/70 shadow-2xs"
                                    : "border-line bg-surface hover:border-accent/40 hover:bg-surface-muted/40"
                                }`}
                              >
                                <span
                                  className={`grid size-9 shrink-0 place-items-center rounded-xl ${
                                    selected
                                      ? "bg-accent text-accent-ink"
                                      : "bg-surface-muted text-muted"
                                  }`}
                                >
                                  {isBank ? (
                                    <Landmark className="size-4" />
                                  ) : isUpiApp ? (
                                    <Smartphone className="size-4" />
                                  ) : (
                                    <CreditCard className="size-4" />
                                  )}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[13.5px] font-semibold text-ink">
                                    {gw.label}
                                  </p>
                                  <p className="text-[11.5px] text-muted">
                                    {isBank
                                      ? "NEFT / IMPS / UPI UTR"
                                      : gw.provider === "razorpay"
                                        ? "Cards, UPI, Netbanking"
                                        : gw.provider === "stripe"
                                          ? "Credit & Debit Cards"
                                          : "Instant online checkout"}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Selected Gateway Action Panel */}
                      {selectedProvider === "razorpay" ? (
                        <div className="rounded-2xl border border-line bg-bg/70 p-4 space-y-3.5">
                          <div className="flex items-center gap-2 text-[12.5px] text-muted">
                            <ShieldCheck className="size-4 text-emerald-600" />
                            <span>
                              Pay instantly via UPI, Credit/Debit Card, or Netbanking with Razorpay.
                            </span>
                          </div>
                          <Button
                            size="lg"
                            className="w-full"
                            disabled={processing}
                            onClick={() => void handleRazorpayPay()}
                          >
                            {processing ? (
                              <>
                                <Loader2 className="size-4 animate-spin" />
                                Opening Razorpay...
                              </>
                            ) : (
                              <>
                                <CreditCard className="size-4" />
                                Pay {formattedAmount} with Razorpay
                              </>
                            )}
                          </Button>
                        </div>
                      ) : selectedProvider === "stripe" ? (
                        <div className="rounded-2xl border border-line bg-bg/70 p-4 space-y-4">
                          {!stripeSession ? (
                            <>
                              <div className="flex items-center gap-2 text-[12.5px] text-muted">
                                <ShieldCheck className="size-4 text-emerald-600" />
                                <span>
                                  Secure international &amp; domestic card checkout powered by Stripe.
                                </span>
                              </div>
                              <Button
                                size="lg"
                                className="w-full"
                                disabled={processing}
                                onClick={() => void handleStripeInit()}
                              >
                                {processing ? (
                                  <>
                                    <Loader2 className="size-4 animate-spin" />
                                    Preparing Card Checkout...
                                  </>
                                ) : (
                                  <>
                                    <CreditCard className="size-4" />
                                    Continue with Stripe ({formattedAmount})
                                  </>
                                )}
                              </Button>
                            </>
                          ) : (
                            <form onSubmit={(e) => void handleStripeConfirm(e)} className="space-y-4">
                              <div>
                                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                                  Card Details
                                </label>
                                <div
                                  ref={stripeMountRef}
                                  className="min-h-[44px] rounded-xl border border-line bg-surface px-3.5 py-3"
                                />
                              </div>
                              <Button
                                type="submit"
                                size="lg"
                                className="w-full"
                                disabled={processing || !stripeReady}
                              >
                                {processing ? (
                                  <>
                                    <Loader2 className="size-4 animate-spin" />
                                    Confirming Payment...
                                  </>
                                ) : (
                                  <>
                                    <Lock className="size-4" />
                                    Pay {formattedAmount}
                                  </>
                                )}
                              </Button>
                            </form>
                          )}
                        </div>
                      ) : selectedProvider === "bank_transfer" && bankDetails ? (
                        <div className="space-y-4">
                          {/* Platform Bank & UPI Details */}
                          <div className="rounded-2xl border border-line bg-bg/70 p-4 space-y-3">
                            <div className="flex items-center gap-2">
                              <Landmark className="size-4 text-accent" />
                              <h2 className="text-[14px] font-semibold text-ink">
                                Bank Transfer &amp; UPI Details
                              </h2>
                            </div>

                            <div className="divide-y divide-line rounded-xl border border-line bg-surface text-[12.5px]">
                              {bankDetails.account_name ? (
                                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                                  <span className="text-muted">Account Name</span>
                                  <span className="flex items-center gap-1.5 font-semibold text-ink">
                                    {bankDetails.account_name}
                                    <button
                                      type="button"
                                      aria-label="Copy account name"
                                      onClick={() =>
                                        void copyField(
                                          "acc_name",
                                          bankDetails.account_name!,
                                          "Account name",
                                        )
                                      }
                                      className="cursor-pointer rounded p-1 text-muted hover:bg-surface-muted hover:text-ink"
                                    >
                                      {copiedKey === "acc_name" ? (
                                        <Check className="size-3.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="size-3.5" />
                                      )}
                                    </button>
                                  </span>
                                </div>
                              ) : null}

                              {bankDetails.account_number ? (
                                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                                  <span className="text-muted">Account Number</span>
                                  <span className="flex items-center gap-1.5 font-mono font-semibold text-ink">
                                    {bankDetails.account_number}
                                    <button
                                      type="button"
                                      aria-label="Copy account number"
                                      onClick={() =>
                                        void copyField(
                                          "acc_num",
                                          bankDetails.account_number!,
                                          "Account number",
                                        )
                                      }
                                      className="cursor-pointer rounded p-1 text-muted hover:bg-surface-muted hover:text-ink"
                                    >
                                      {copiedKey === "acc_num" ? (
                                        <Check className="size-3.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="size-3.5" />
                                      )}
                                    </button>
                                  </span>
                                </div>
                              ) : null}

                              {bankDetails.ifsc ? (
                                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                                  <span className="text-muted">IFSC Code</span>
                                  <span className="flex items-center gap-1.5 font-mono font-semibold text-ink">
                                    {bankDetails.ifsc}
                                    <button
                                      type="button"
                                      aria-label="Copy IFSC code"
                                      onClick={() =>
                                        void copyField("ifsc", bankDetails.ifsc!, "IFSC code")
                                      }
                                      className="cursor-pointer rounded p-1 text-muted hover:bg-surface-muted hover:text-ink"
                                    >
                                      {copiedKey === "ifsc" ? (
                                        <Check className="size-3.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="size-3.5" />
                                      )}
                                    </button>
                                  </span>
                                </div>
                              ) : null}

                              {bankDetails.bank_name ? (
                                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                                  <span className="text-muted">Bank</span>
                                  <span className="font-medium text-ink">
                                    {bankDetails.bank_name}
                                    {bankDetails.branch ? ` (${bankDetails.branch})` : ""}
                                  </span>
                                </div>
                              ) : null}

                              {bankDetails.upi_id ? (
                                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                                  <span className="text-muted">UPI ID</span>
                                  <span className="flex items-center gap-1.5 font-mono font-semibold text-accent">
                                    {bankDetails.upi_id}
                                    <button
                                      type="button"
                                      aria-label="Copy UPI ID"
                                      onClick={() =>
                                        void copyField("upi", bankDetails.upi_id!, "UPI ID")
                                      }
                                      className="cursor-pointer rounded p-1 text-muted hover:bg-surface-muted hover:text-ink"
                                    >
                                      {copiedKey === "upi" ? (
                                        <Check className="size-3.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="size-3.5" />
                                      )}
                                    </button>
                                  </span>
                                </div>
                              ) : null}
                            </div>

                            {bankDetails.instructions ? (
                              <p className="rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[12.5px] leading-relaxed text-muted">
                                {bankDetails.instructions}
                              </p>
                            ) : null}
                          </div>

                          {/* Submit UTR / Payment Reference Form */}
                          <form
                            onSubmit={(e) => void handleUtrSubmit(e)}
                            className="rounded-2xl border border-line bg-surface p-4 space-y-3.5"
                          >
                            <div className="flex items-center gap-2">
                              <FileText className="size-4 text-accent" />
                              <h3 className="text-[14px] font-semibold text-ink">
                                Submit UTR / Payment Reference
                              </h3>
                            </div>
                            <p className="text-[12.5px] text-muted">
                              After transferring <strong className="text-ink">{formattedAmount}</strong>,
                              enter your bank UTR or UPI transaction ID below so our billing team
                              can verify and issue your invoice.
                            </p>

                            <div>
                              <label
                                htmlFor="pub-utr"
                                className="mb-1.5 block text-[12.5px] font-semibold text-ink"
                              >
                                UTR / Transaction Reference <span className="text-rose-500">*</span>
                              </label>
                              <input
                                id="pub-utr"
                                type="text"
                                required
                                minLength={4}
                                maxLength={60}
                                value={utrInput}
                                onChange={(e) => setUtrInput(e.target.value)}
                                placeholder="e.g. 421598765432 or NEFT20261215..."
                                className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
                              />
                            </div>

                            <div>
                              <label
                                htmlFor="pub-notes"
                                className="mb-1.5 block text-[12.5px] font-semibold text-ink"
                              >
                                Notes (optional)
                              </label>
                              <input
                                id="pub-notes"
                                type="text"
                                maxLength={500}
                                value={utrNotes}
                                onChange={(e) => setUtrNotes(e.target.value)}
                                placeholder="Sender bank name or transfer remarks"
                                className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-[13px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
                              />
                            </div>

                            <Button
                              type="submit"
                              size="lg"
                              className="w-full"
                              disabled={submittingUtr || utrInput.trim().length < 4}
                            >
                              {submittingUtr ? (
                                <>
                                  <Loader2 className="size-4 animate-spin" />
                                  Submitting Reference...
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="size-4" />
                                  Submit UTR for Verification
                                </>
                              )}
                            </Button>
                          </form>
                        </div>
                      ) : activeGateway ? (
                        <div className="rounded-2xl border border-line bg-bg/70 p-4 space-y-3.5">
                          <div className="flex items-center gap-2 text-[12.5px] text-muted">
                            <ShieldCheck className="size-4 text-emerald-600" />
                            <span>
                              Proceed securely with {activeGateway.label} to pay {formattedAmount}.
                            </span>
                          </div>
                          <Button
                            size="lg"
                            className="w-full"
                            disabled={processing}
                            onClick={() => void handleGenericGatewayInit(activeGateway.provider)}
                          >
                            {processing ? (
                              <>
                                <Loader2 className="size-4 animate-spin" />
                                Starting {activeGateway.label}...
                              </>
                            ) : (
                              <>Pay {formattedAmount} with {activeGateway.label}</>
                            )}
                          </Button>
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              )}
            </div>
          </main>
        ) : null}

        {/* Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-2 px-2 text-[12px] text-faint">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 text-emerald-600" />
            Secured checkout by {brandName}
          </span>
          {supportEmail ? (
            <a href={`mailto:${supportEmail}`} className="transition hover:text-ink">
              Need help? {supportEmail}
            </a>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
