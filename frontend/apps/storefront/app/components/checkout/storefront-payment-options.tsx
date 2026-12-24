"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  Building2,
  Check,
  CreditCard,
  Gift,
  Lock,
  ShieldCheck,
  Smartphone,
  Wallet,
} from "lucide-react";
import {
  formatPaise,
  type PaymentMethodKey,
  type ThemePalette,
} from "../../lib/storefront-client";

interface StorefrontPaymentOptionsProps {
  palette: ThemePalette;
  storeName: string;
  itemCount: number;
  totalPaise: number;
  currencySymbol?: string;
  deliveryEtaLabel: string;
  addressLabel: string;
  addressFull: string;
  enabledGateways: PaymentMethodKey[];
  walletTenderEnabled?: boolean;
  walletBalancePaise?: number;
  giftCardCode?: string | null;
  giftCardDiscountPaise?: number;
  isCustomerAuthenticated?: boolean;
  submitting: boolean;
  errorMessage?: string | null;
  onBack: () => void;
  onCancelPayment?: () => void;
  onPay: (method: PaymentMethodKey) => void;
}

const PREPAID_META: Record<
  Exclude<PaymentMethodKey, "cod" | "wallet">,
  {
    title: string;
    subtitle: string;
    ctaLabel: string;
    icon: "upi" | "card" | "wallet";
  }
> = {
  razorpay: {
    title: "Razorpay (UPI, Cards, Netbanking)",
    subtitle: "Pay instantly via GPay, PhonePe, Paytm UPI, Credit/Debit Cards or Netbanking.",
    ctaLabel: "Razorpay",
    icon: "card",
  },
  phonepe: {
    title: "PhonePe (UPI & Wallets)",
    subtitle: "Fast, secure checkout with PhonePe UPI, BHIM, or cards.",
    ctaLabel: "PhonePe",
    icon: "upi",
  },
  paytm: {
    title: "Paytm (UPI, Wallet & Cards)",
    subtitle: "Pay with Paytm UPI, Paytm Wallet, Debit/Credit Cards or Netbanking.",
    ctaLabel: "Paytm",
    icon: "wallet",
  },
  stripe: {
    title: "Credit & Debit Cards (Stripe)",
    subtitle: "International & domestic Visa, Mastercard, RuPay and Amex cards.",
    ctaLabel: "Card",
    icon: "card",
  },
};

/**
 * Payment Options screen modeled directly on Reference Image 5,
 * strictly rendering ONLY the store's enabled & configured gateways in the active theme colors,
 * with a mandatory "Cancel payment?" validation dialog when backing out (for ALL payment types).
 */
export function StorefrontPaymentOptions({
  palette,
  storeName,
  itemCount,
  totalPaise,
  currencySymbol = "₹",
  deliveryEtaLabel,
  addressLabel,
  addressFull,
  enabledGateways,
  walletTenderEnabled = false,
  walletBalancePaise = 0,
  giftCardCode = null,
  giftCardDiscountPaise = 0,
  isCustomerAuthenticated = false,
  submitting,
  errorMessage,
  onBack,
  onCancelPayment,
  onPay,
}: StorefrontPaymentOptionsProps) {
  const prepaidGateways = useMemo(
    () =>
      enabledGateways.filter(
        (g): g is Exclude<PaymentMethodKey, "cod" | "wallet"> =>
          g === "razorpay" || g === "phonepe" || g === "paytm" || g === "stripe",
      ),
    [enabledGateways],
  );
  const hasCod = enabledGateways.includes("cod");
  const safeWalletBalance = Math.max(0, Math.round(Number(walletBalancePaise) || 0));
  const showWalletOption = Boolean(
    walletTenderEnabled && isCustomerAuthenticated && safeWalletBalance > 0,
  );
  const canPayWithWallet = showWalletOption && safeWalletBalance >= totalPaise;
  const walletShortfallPaise = Math.max(0, totalPaise - safeWalletBalance);

  const selectableGateways = useMemo<PaymentMethodKey[]>(() => {
    const list: PaymentMethodKey[] = [...prepaidGateways];
    if (canPayWithWallet) list.push("wallet");
    if (hasCod) list.push("cod");
    return list;
  }, [prepaidGateways, canPayWithWallet, hasCod]);

  const defaultMethod: PaymentMethodKey | null =
    prepaidGateways[0] ?? (canPayWithWallet ? "wallet" : hasCod ? "cod" : null);

  const [selected, setSelected] = useState<PaymentMethodKey | null>(defaultMethod);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  useEffect(() => {
    if (!selected || !selectableGateways.includes(selected)) {
      setSelected(defaultMethod);
    }
  }, [selectableGateways, selected, defaultMethod]);

  // Intercept browser Back gesture/button on Payment Options to ask "Cancel payment?"
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.history.pushState({ sfPaymentOptionsGuard: true }, "");
    const handlePop = () => {
      window.history.pushState({ sfPaymentOptionsGuard: true }, "");
      setCancelConfirmOpen(true);
    };
    window.addEventListener("popstate", handlePop);
    return () => {
      window.removeEventListener("popstate", handlePop);
    };
  }, []);

  const formattedTotal = formatPaise(totalPaise, currencySymbol);

  const renderGatewayIcon = (kind: "upi" | "card" | "wallet") => {
    if (kind === "upi") return <Smartphone className="size-4" style={{ color: palette.primary }} />;
    if (kind === "wallet") return <Wallet className="size-4" style={{ color: palette.primary }} />;
    return <CreditCard className="size-4" style={{ color: palette.primary }} />;
  };

  const handleConfirmLeave = () => {
    setCancelConfirmOpen(false);
    if (onCancelPayment) {
      onCancelPayment();
    } else {
      onBack();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[105] flex flex-col overflow-y-auto sf-sheet-in"
      style={{ backgroundColor: palette.canvas, color: palette.text }}
    >
      {/* Top sticky header (Reference Image 5) */}
      <header
        className="sticky top-0 z-10 border-b"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={() => setCancelConfirmOpen(true)}
            disabled={submitting}
            className="flex size-9 items-center justify-center rounded-xl transition hover:opacity-80 cursor-pointer"
            style={{ backgroundColor: palette.canvas, color: palette.text }}
            aria-label="Back to cart"
          >
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-[16px] font-bold leading-tight" style={{ color: palette.text }}>
              Payment Options
            </h1>
            <p className="text-[12.5px] font-medium" style={{ color: palette.muted }}>
              {itemCount} {itemCount === 1 ? "item" : "items"}. Total: {formattedTotal}
            </p>
          </div>
          <div
            className="ml-auto hidden items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold sm:flex"
            style={{ backgroundColor: palette.successSoft, color: palette.success }}
          >
            <Lock className="size-3.5" />
            <span>100% Secure</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 pb-12 pt-4 sm:px-6">
        {/* Route Summary Card: Store -> Delivery Address with vertical connector (Reference Image 5) */}
        <div
          className="rounded-2xl border p-4 shadow-2xs"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <div className="flex items-start gap-3">
            {/* Vertical connector icon */}
            <div className="flex flex-col items-center pt-1">
              <span
                className="size-2.5 rounded-full border-2"
                style={{ borderColor: palette.primary, backgroundColor: palette.surface }}
              />
              <span
                className="my-1 h-5 w-0.5 rounded-full"
                style={{ backgroundColor: palette.primary }}
              />
              <span
                className="size-2.5 rounded-full"
                style={{ backgroundColor: palette.primary }}
              />
            </div>

            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                <span className="font-bold" style={{ color: palette.text }}>
                  {storeName}
                </span>
                <span style={{ color: palette.muted }}>|</span>
                <span style={{ color: palette.muted }}>{deliveryEtaLabel}</span>
              </div>
              <div className="truncate text-[13px]" style={{ color: palette.muted }}>
                <span className="font-bold" style={{ color: palette.text }}>
                  {addressLabel}
                </span>
                {addressFull ? (
                  <>
                    <span className="mx-1.5">|</span>
                    <span>{addressFull}</span>
                  </>
                ) : null}
              </div>
            </div>
          </div>
          <div
            className="mt-3 border-t pt-2.5 text-[12px] font-semibold"
            style={{ borderColor: palette.border, color: palette.text }}
          >
            {deliveryEtaLabel}
          </div>
        </div>

        {/* Inline Error */}
        {errorMessage ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700">
            {errorMessage}
          </div>
        ) : null}

        {/* Gift Card Applied Banner + Instant Zero-Payable Checkout */}
        {giftCardDiscountPaise > 0 ? (
          <div
            className="rounded-2xl border p-4 space-y-3 shadow-2xs"
            style={{
              backgroundColor: palette.successSoft,
              borderColor: palette.success,
              color: palette.success,
            }}
          >
            <div className="flex items-center justify-between gap-2 text-[13px] font-bold">
              <div className="flex items-center gap-2 min-w-0">
                <Gift className="size-4.5 shrink-0" />
                <span className="truncate">
                  Gift Card{giftCardCode ? ` (${giftCardCode})` : ""} applied
                </span>
              </div>
              <span className="shrink-0 tabular-nums font-extrabold">
                -{formatPaise(giftCardDiscountPaise, currencySymbol)}
              </span>
            </div>
            {totalPaise === 0 ? (
              <div className="space-y-2.5">
                <p className="text-[12px] font-medium opacity-90">
                  Your gift card covers 100% of this order! No additional payment is needed.
                </p>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => onPay(hasCod ? "cod" : defaultMethod ?? "cod")}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-extrabold text-white shadow-xs transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
                  style={{ backgroundColor: palette.success }}
                >
                  {submitting ? "Completing order..." : `Complete Order (${formattedTotal} Payable)`}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Empty state if store has ZERO enabled gateways */}
        {enabledGateways.length === 0 && !showWalletOption ? (
          <div
            className="rounded-2xl border p-8 text-center"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <Building2 className="mx-auto mb-3 size-8 opacity-40" />
            <h2 className="text-[15px] font-bold" style={{ color: palette.text }}>
              No payment methods enabled
            </h2>
            <p className="mt-1 text-[13px]" style={{ color: palette.muted }}>
              This store hasn&apos;t turned on any online or cash payment methods yet. Please contact the store.
            </p>
          </div>
        ) : null}

        {/* Store Wallet Section (Shown when store enables wallet_tender_enabled and authenticated customer has balance) */}
        {showWalletOption ? (
          <section className="space-y-2.5">
            <h2 className="text-[13.5px] font-bold" style={{ color: palette.text }}>
              Store Wallet
            </h2>
            <div
              className={`rounded-2xl border p-4 shadow-2xs transition ${
                canPayWithWallet ? "" : "opacity-65"
              }`}
              style={{
                backgroundColor: palette.surface,
                borderColor: selected === "wallet" ? palette.primary : palette.border,
              }}
            >
              <button
                type="button"
                disabled={!canPayWithWallet}
                onClick={() => {
                  if (canPayWithWallet) setSelected("wallet");
                }}
                className={`flex w-full items-center justify-between gap-3 text-left ${
                  canPayWithWallet ? "cursor-pointer" : "cursor-not-allowed"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="flex size-10 shrink-0 items-center justify-center rounded-xl border"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.primarySoft,
                    }}
                  >
                    <Wallet className="size-5" style={{ color: palette.primary }} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-bold" style={{ color: palette.text }}>
                        Store Wallet
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
                        style={{
                          backgroundColor: canPayWithWallet ? palette.successSoft : palette.primarySoft,
                          color: canPayWithWallet ? palette.success : palette.muted,
                        }}
                      >
                        Available: {formatPaise(safeWalletBalance, currencySymbol)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[12px]" style={{ color: palette.muted }}>
                      {canPayWithWallet
                        ? "Pay instantly from your store wallet balance with zero extra fees."
                        : `Insufficient balance — need ${formatPaise(walletShortfallPaise, currencySymbol)} more to cover ${formattedTotal}.`}
                    </div>
                  </div>
                </div>

                <span
                  className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition"
                  style={{
                    borderColor: selected === "wallet" ? palette.primary : palette.border,
                    backgroundColor: selected === "wallet" ? palette.primary : "transparent",
                  }}
                >
                  {selected === "wallet" ? <Check className="size-3 text-white stroke-[3]" /> : null}
                </span>
              </button>

              {selected === "wallet" && canPayWithWallet ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => onPay("wallet")}
                  className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-bold shadow-xs transition hover:opacity-95 disabled:opacity-60 cursor-pointer tabular-nums"
                  style={{
                    backgroundColor: palette.primary,
                    color: palette.primaryInk,
                  }}
                >
                  {submitting
                    ? "Debiting Store Wallet..."
                    : `Pay ${formattedTotal} via Store Wallet`}
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Online Prepaid Gateways Section */}
        {prepaidGateways.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-[13.5px] font-bold" style={{ color: palette.text }}>
              Instant Online Payment
            </h2>
            <div className="space-y-2.5">
              {prepaidGateways.map((gw) => {
                const meta = PREPAID_META[gw];
                const isSelected = selected === gw;
                return (
                  <div
                    key={gw}
                    className="rounded-2xl border p-4 shadow-2xs transition"
                    style={{
                      backgroundColor: palette.surface,
                      borderColor: isSelected ? palette.primary : palette.border,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setSelected(gw)}
                      className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="flex size-10 shrink-0 items-center justify-center rounded-xl border"
                          style={{
                            borderColor: palette.border,
                            backgroundColor: palette.primarySoft,
                          }}
                        >
                          {renderGatewayIcon(meta.icon)}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[14px] font-bold" style={{ color: palette.text }}>
                            {meta.title}
                          </div>
                          <div className="mt-0.5 text-[12px]" style={{ color: palette.muted }}>
                            {meta.subtitle}
                          </div>
                        </div>
                      </div>

                      <span
                        className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition"
                        style={{
                          borderColor: isSelected ? palette.primary : palette.border,
                          backgroundColor: isSelected ? palette.primary : "transparent",
                        }}
                      >
                        {isSelected ? <Check className="size-3 text-white stroke-[3]" /> : null}
                      </span>
                    </button>

                    {isSelected ? (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => onPay(gw)}
                        className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-bold shadow-xs transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
                        style={{
                          backgroundColor: palette.primary,
                          color: palette.primaryInk,
                        }}
                      >
                        {submitting
                          ? "Connecting securely..."
                          : `Pay ${formattedTotal} via ${meta.ctaLabel}`}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Cash on Delivery Section (Only rendered if COD is enabled for this store) */}
        {hasCod ? (
          <section className="space-y-2.5">
            <h2 className="text-[13.5px] font-bold" style={{ color: palette.text }}>
              {prepaidGateways.length > 0 ? "Pay on Delivery" : "Preferred Payment"}
            </h2>
            <div
              className="rounded-2xl border p-4 shadow-2xs transition"
              style={{
                backgroundColor: palette.surface,
                borderColor: selected === "cod" ? palette.primary : palette.border,
              }}
            >
              <button
                type="button"
                onClick={() => setSelected("cod")}
                className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="flex size-10 shrink-0 items-center justify-center rounded-xl border"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.successSoft,
                    }}
                  >
                    <Banknote className="size-5" style={{ color: palette.success }} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[14px] font-bold" style={{ color: palette.text }}>
                      Cash/Pay on Delivery
                    </div>
                    <div className="mt-0.5 text-[12px]" style={{ color: palette.muted }}>
                      Pay cash at the time of delivery.
                    </div>
                  </div>
                </div>

                <span
                  className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition"
                  style={{
                    borderColor: selected === "cod" ? palette.primary : palette.border,
                    backgroundColor: selected === "cod" ? palette.primary : "transparent",
                  }}
                >
                  {selected === "cod" ? <Check className="size-3 text-white stroke-[3]" /> : null}
                </span>
              </button>

              {selected === "cod" ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => onPay("cod")}
                  className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-bold shadow-xs transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
                  style={{
                    backgroundColor: palette.primary,
                    color: palette.primaryInk,
                  }}
                >
                  {submitting ? "Placing your order..." : `Pay ${formattedTotal} with Cash`}
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Trust strip */}
        <div
          className="flex items-center justify-center gap-2 pt-2 text-[11.5px]"
          style={{ color: palette.muted }}
        >
          <ShieldCheck className="size-4" style={{ color: palette.success }} />
          <span>Payments are verified end-to-end. Stock is reserved cleanly during checkout.</span>
        </div>
      </main>

      {/* Mandatory Cancel / Back Validation Dialog (ALL Payment Types, ALL Themes) */}
      {cancelConfirmOpen ? (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/55 p-4">
          <div
            className="w-full max-w-sm rounded-2xl border p-5 shadow-2xl space-y-4 sf-sheet-in"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-payment-modal-title"
          >
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
                <AlertTriangle className="size-5" />
              </div>
              <div>
                <h2
                  id="cancel-payment-modal-title"
                  className="text-[15.5px] font-bold"
                  style={{ color: palette.text }}
                >
                  Cancel payment?
                </h2>
                <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: palette.muted }}>
                  Your order of <strong>{formattedTotal}</strong> is ready to complete. Do you want to continue paying or cancel this payment?
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCancelConfirmOpen(false)}
                className="flex h-11 w-full items-center justify-center rounded-xl text-[13.5px] font-bold shadow-xs transition hover:opacity-95 cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                Continue to Pay
              </button>
              <button
                type="button"
                onClick={handleConfirmLeave}
                className="flex h-10 w-full items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-[13px] font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
              >
                Yes, Cancel Payment
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
