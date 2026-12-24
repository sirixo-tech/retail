"use client";

import {
  ArrowDownLeft,
  ArrowUpRight,
  Compass,
  CreditCard,
  MapPin,
  Receipt,
  RefreshCw,
  Repeat,
  RotateCcw,
  Tag,
  Wallet,
  X,
} from "lucide-react";
import { MySubscriptionsPanel } from "./components/my-subscriptions-panel";
import { WalletTopupStrip } from "./components/wallet-topup-strip";
import type { StorefrontCurrencyMeta } from "./lib/storefront-i18n";
import {
  formatPaise,
  formatReturnReasonLabel,
  getReturnStatusMeta,
  getThemePalette,
  RETURN_REFUND_METHOD_LABELS,
  RETURN_REQUEST_TYPE_LABELS,
  type PaymentMethodKey,
  type StorefrontCoupon,
  type StorefrontReturnPolicy,
  type StorefrontReturnRecord,
  type StorefrontWalletTransaction,
} from "./lib/storefront-client";
import type { SavedCustomerAddress } from "./live-shop-types";

type UnifiedPalette = ReturnType<typeof getThemePalette>;

export type LiveShopProfileEditModalProps = {
  open: boolean;
  unifiedPalette: UnifiedPalette;
  name: string;
  setName: (val: string) => void;
  email: string;
  setEmail: (val: string) => void;
  phone: string;
  onSave: () => void;
  onClose: () => void;
};

export function LiveShopProfileEditModal({
  open,
  unifiedPalette,
  name,
  setName,
  email,
  setEmail,
  phone,
  onSave,
  onClose,
}: LiveShopProfileEditModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div
        className="w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-4"
        style={{
          backgroundColor: unifiedPalette.surface,
          borderColor: unifiedPalette.border,
          color: unifiedPalette.text,
        }}
      >
        <div
          className="flex items-center justify-between border-b pb-3"
          style={{ borderColor: unifiedPalette.border }}
        >
          <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
            Edit Customer Profile
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 cursor-pointer hover:opacity-80"
            style={{ color: unifiedPalette.muted }}
          >
            <X size={16} />
          </button>
        </div>
        <div className="space-y-3">
          <div>
            <label
              className="block text-xs font-semibold mb-1"
              style={{ color: unifiedPalette.text }}
            >
              Full Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Priya Sharma"
              className="h-10 w-full rounded-xl border px-3 text-xs outline-none"
              style={{
                backgroundColor: unifiedPalette.canvas,
                borderColor: unifiedPalette.border,
                color: unifiedPalette.text,
              }}
            />
          </div>
          <div>
            <label
              className="block text-xs font-semibold mb-1"
              style={{ color: unifiedPalette.text }}
            >
              Email Address
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. priya@example.com"
              className="h-10 w-full rounded-xl border px-3 text-xs outline-none"
              style={{
                backgroundColor: unifiedPalette.canvas,
                borderColor: unifiedPalette.border,
                color: unifiedPalette.text,
              }}
            />
            <p className="mt-1 text-[11px]" style={{ color: unifiedPalette.muted }}>
              Order invoices and live status updates will be sent to this email.
            </p>
          </div>
          <div>
            <label
              className="block text-xs font-semibold mb-1"
              style={{ color: unifiedPalette.text }}
            >
              Mobile Number (Verified)
            </label>
            <input
              type="text"
              disabled
              value={`+91 ${phone}`}
              className="h-10 w-full rounded-xl border px-3 text-xs font-mono opacity-75"
              style={{
                backgroundColor: unifiedPalette.surfaceAlt,
                borderColor: unifiedPalette.border,
                color: unifiedPalette.muted,
              }}
            />
          </div>
        </div>
        <div
          className="flex items-center justify-end gap-2 border-t pt-3"
          style={{ borderColor: unifiedPalette.border }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-xl border px-3.5 text-xs font-bold cursor-pointer"
            style={{
              borderColor: unifiedPalette.border,
              backgroundColor: unifiedPalette.canvas,
              color: unifiedPalette.text,
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSave}
            style={{
              backgroundColor: unifiedPalette.primary,
              color: unifiedPalette.primaryInk,
            }}
            className="h-8 rounded-xl px-4 text-xs font-bold shadow-xs hover:opacity-95 cursor-pointer"
          >
            Save Details
          </button>
        </div>
      </div>
    </div>
  );
}

export type LiveShopSavedAddressesModalProps = {
  open: boolean;
  unifiedPalette: UnifiedPalette;
  detectingLocation: boolean;
  savedAddresses: SavedCustomerAddress[];
  onDetectGps: () => void;
  onClose: () => void;
};

export function LiveShopSavedAddressesModal({
  open,
  unifiedPalette,
  detectingLocation,
  savedAddresses,
  onDetectGps,
  onClose,
}: LiveShopSavedAddressesModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div
        className="w-full max-w-lg rounded-2xl border p-5 shadow-2xl space-y-4 max-h-[85vh] flex flex-col"
        style={{
          backgroundColor: unifiedPalette.surface,
          borderColor: unifiedPalette.border,
          color: unifiedPalette.text,
        }}
      >
        <div
          className="flex items-center justify-between border-b pb-3 shrink-0"
          style={{ borderColor: unifiedPalette.border }}
        >
          <div className="flex items-center gap-2">
            <MapPin size={18} style={{ color: unifiedPalette.primary }} />
            <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
              Saved Delivery Addresses
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 cursor-pointer hover:opacity-80"
            style={{ color: unifiedPalette.muted }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          <button
            type="button"
            disabled={detectingLocation}
            onClick={onDetectGps}
            className="w-full flex items-center justify-center gap-2 rounded-xl border p-3 text-xs font-bold transition cursor-pointer hover:opacity-90"
            style={{
              backgroundColor: unifiedPalette.primarySoft,
              borderColor: unifiedPalette.primary,
              color: unifiedPalette.primary,
            }}
          >
            <Compass size={16} className={detectingLocation ? "animate-spin" : ""} />
            <span>
              {detectingLocation ? "Detecting GPS Coordinates..." : "Use Current GPS Location"}
            </span>
          </button>

          {savedAddresses.length === 0 ? (
            <div className="text-center py-6 text-xs" style={{ color: unifiedPalette.muted }}>
              No saved addresses yet. Save an address during checkout or add one below.
            </div>
          ) : (
            savedAddresses.map((addr) => (
              <div
                key={addr.id}
                className="rounded-xl border p-3.5 space-y-1.5"
                style={{
                  backgroundColor: unifiedPalette.canvas,
                  borderColor: unifiedPalette.border,
                }}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                    style={{
                      backgroundColor: unifiedPalette.surface,
                      borderColor: unifiedPalette.border,
                      color: unifiedPalette.text,
                    }}
                  >
                    {addr.label}
                  </span>
                  {addr.isDefault && (
                    <span
                      className="text-[10px] font-bold"
                      style={{ color: unifiedPalette.success }}
                    >
                      Default
                    </span>
                  )}
                </div>
                <div className="text-xs font-semibold" style={{ color: unifiedPalette.text }}>
                  {addr.address}
                </div>
                {addr.landmark && (
                  <div className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                    Landmark: {addr.landmark}
                  </div>
                )}
                <div className="text-[11px] font-mono" style={{ color: unifiedPalette.muted }}>
                  PIN: {addr.pincode}
                </div>
              </div>
            ))
          )}
        </div>

        <div
          className="flex justify-end pt-2 border-t shrink-0"
          style={{ borderColor: unifiedPalette.border }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-xl px-4 text-xs font-bold cursor-pointer hover:opacity-95"
            style={{
              backgroundColor: unifiedPalette.primary,
              color: unifiedPalette.primaryInk,
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export type LiveShopCouponsModalProps = {
  open: boolean;
  unifiedPalette: UnifiedPalette;
  publicCoupons: StorefrontCoupon[];
  currencySymbol: string;
  onApplyCoupon: (code: string) => void;
  onClose: () => void;
};

export function LiveShopCouponsModal({
  open,
  unifiedPalette,
  publicCoupons,
  currencySymbol,
  onApplyCoupon,
  onClose,
}: LiveShopCouponsModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div
        className="w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-4"
        style={{
          backgroundColor: unifiedPalette.surface,
          borderColor: unifiedPalette.border,
          color: unifiedPalette.text,
        }}
      >
        <div
          className="flex items-center justify-between border-b pb-3"
          style={{ borderColor: unifiedPalette.border }}
        >
          <div className="flex items-center gap-2">
            <Tag size={18} style={{ color: unifiedPalette.primary }} />
            <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
              Store Promotional Coupons
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 cursor-pointer hover:opacity-80"
            style={{ color: unifiedPalette.muted }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-2.5 max-h-[60vh] overflow-y-auto">
          {publicCoupons.length === 0 ? (
            <div
              className="rounded-xl border border-dashed p-6 text-center text-xs"
              style={{ borderColor: unifiedPalette.border, color: unifiedPalette.muted }}
            >
              No active promotional coupons available right now. Check back soon!
            </div>
          ) : (
            publicCoupons.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between rounded-xl border border-dashed p-3"
                style={{
                  backgroundColor: unifiedPalette.primarySoft,
                  borderColor: unifiedPalette.primary,
                }}
              >
                <div className="min-w-0 pr-2">
                  <span
                    className="font-mono text-xs font-bold tracking-wider"
                    style={{ color: unifiedPalette.primary }}
                  >
                    {c.code}
                  </span>
                  <p
                    className="text-[11px] font-medium mt-0.5"
                    style={{ color: unifiedPalette.text }}
                  >
                    {c.description ||
                      (c.kind === "percent"
                        ? `${c.value}% off on your order`
                        : `Flat ${currencySymbol}${c.value} off on your order`)}
                  </p>
                  {c.min_order_rupees > 0 ? (
                    <span className="text-[10px]" style={{ color: unifiedPalette.muted }}>
                      Min. order {currencySymbol}
                      {c.min_order_rupees}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => onApplyCoupon(c.code)}
                  style={{
                    backgroundColor: unifiedPalette.primary,
                    color: unifiedPalette.primaryInk,
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold shadow-2xs hover:opacity-95 cursor-pointer"
                >
                  <span>Apply</span>
                </button>
              </div>
            ))
          )}
        </div>

        <div
          className="flex justify-end pt-2 border-t"
          style={{ borderColor: unifiedPalette.border }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-xl border px-4 text-xs font-bold cursor-pointer"
            style={{
              borderColor: unifiedPalette.border,
              backgroundColor: unifiedPalette.canvas,
              color: unifiedPalette.text,
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export type LiveShopPaymentModesModalProps = {
  open: boolean;
  unifiedPalette: UnifiedPalette;
  enabledRealGateways: PaymentMethodKey[];
  onClose: () => void;
};

export function LiveShopPaymentModesModal({
  open,
  unifiedPalette,
  enabledRealGateways,
  onClose,
}: LiveShopPaymentModesModalProps) {
  if (!open) return null;

  const meta: Record<PaymentMethodKey, { badge: string; title: string; desc: string }> = {
    razorpay: {
      badge: "RZP",
      title: "Razorpay (UPI, Cards & Netbanking)",
      desc: "Instant UPI, Visa/Mastercard/RuPay cards, wallets & banks",
    },
    phonepe: {
      badge: "UPI",
      title: "PhonePe (UPI & Wallets)",
      desc: "Fast PhonePe UPI, BHIM, and linked cards",
    },
    paytm: {
      badge: "PTM",
      title: "Paytm (UPI, Wallet & Cards)",
      desc: "Paytm UPI, Wallet, Netbanking and Cards",
    },
    stripe: {
      badge: "Card",
      title: "Credit & Debit Cards (Stripe)",
      desc: "Domestic & international cards with 3DS protection",
    },
    wallet: {
      badge: "Wallet",
      title: "Store Wallet",
      desc: "Pay instantly from your Store Wallet balance",
    },
    cod: {
      badge: "COD",
      title: "Cash on Delivery",
      desc: "Pay in cash at your doorstep when your order arrives",
    },
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div
        className="w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-4"
        style={{
          backgroundColor: unifiedPalette.surface,
          borderColor: unifiedPalette.border,
          color: unifiedPalette.text,
        }}
      >
        <div
          className="flex items-center justify-between border-b pb-3"
          style={{ borderColor: unifiedPalette.border }}
        >
          <div className="flex items-center gap-2">
            <CreditCard size={18} style={{ color: unifiedPalette.primary }} />
            <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
              Supported Payment Methods
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 cursor-pointer hover:opacity-80"
            style={{ color: unifiedPalette.muted }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-2 text-xs">
          {enabledRealGateways.length === 0 ? (
            <div
              className="rounded-xl border border-dashed p-5 text-center"
              style={{ borderColor: unifiedPalette.border, color: unifiedPalette.muted }}
            >
              No payment gateways are currently enabled for this store.
            </div>
          ) : (
            enabledRealGateways.map((gw) => {
              const m = meta[gw];
              return (
                <div
                  key={gw}
                  className="flex items-center gap-3 rounded-xl border p-3"
                  style={{
                    backgroundColor: unifiedPalette.canvas,
                    borderColor: unifiedPalette.border,
                  }}
                >
                  <div
                    className="flex h-9 w-11 shrink-0 items-center justify-center rounded-lg font-bold"
                    style={{
                      backgroundColor: unifiedPalette.primarySoft,
                      color: unifiedPalette.primary,
                    }}
                  >
                    {m.badge}
                  </div>
                  <div>
                    <div className="font-bold" style={{ color: unifiedPalette.text }}>
                      {m.title}
                    </div>
                    <div className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                      {m.desc}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div
          className="flex justify-end pt-2 border-t"
          style={{ borderColor: unifiedPalette.border }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-xl px-4 text-xs font-bold cursor-pointer hover:opacity-95"
            style={{
              backgroundColor: unifiedPalette.primary,
              color: unifiedPalette.primaryInk,
            }}
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
}

export type LiveShopReturnsModalProps = {
  open: boolean;
  unifiedPalette: UnifiedPalette;
  displayStoreName: string;
  loadingReturns: boolean;
  customerReturns: StorefrontReturnRecord[];
  highlightedReturnId: string | null;
  resolvedCurrency: StorefrontCurrencyMeta;
  returnPolicy: StorefrontReturnPolicy;
  onRefresh: () => void;
  onClose: () => void;
};

export function LiveShopReturnsModal({
  open,
  unifiedPalette,
  displayStoreName,
  loadingReturns,
  customerReturns,
  highlightedReturnId,
  resolvedCurrency,
  returnPolicy,
  onRefresh,
  onClose,
}: LiveShopReturnsModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div
        className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: unifiedPalette.surface,
          borderColor: unifiedPalette.border,
          color: unifiedPalette.text,
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4 shrink-0"
          style={{ borderColor: unifiedPalette.border }}
        >
          <div className="flex items-center gap-2">
            <Receipt size={18} style={{ color: unifiedPalette.primary }} />
            <div>
              <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
                My Returns &amp; Refunds
              </h3>
              <p className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                Live status updates from {displayStoreName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
              style={{ color: unifiedPalette.primary }}
              aria-label="Refresh returns"
            >
              <RefreshCw size={15} className={loadingReturns ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
              style={{ color: unifiedPalette.muted }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
          {loadingReturns && customerReturns.length === 0 ? (
            <div className="py-10 text-center" style={{ color: unifiedPalette.muted }}>
              Loading your return &amp; refund requests...
            </div>
          ) : customerReturns.length === 0 ? (
            <div
              className="rounded-2xl border border-dashed p-6 text-center space-y-2"
              style={{ borderColor: unifiedPalette.border, backgroundColor: unifiedPalette.canvas }}
            >
              <RotateCcw
                size={26}
                className="mx-auto opacity-45"
                style={{ color: unifiedPalette.muted }}
              />
              <div className="font-bold" style={{ color: unifiedPalette.text }}>
                No return or refund requests yet
              </div>
              <p className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                Eligible delivered orders show a Return / Refund button under Past Orders.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {customerReturns.map((ret) => {
                const statusMeta = getReturnStatusMeta(ret.status, unifiedPalette.isDark);
                const statusLower = String(ret.status || "").toLowerCase();
                const rmaCode = ret.rma_number || ret.return_number || ret.id.slice(0, 8);
                const reqTypeLabel =
                  RETURN_REQUEST_TYPE_LABELS[String(ret.request_type || "return_refund")] ||
                  "Return & Refund";
                const methodLabel = ret.refund_method
                  ? RETURN_REFUND_METHOD_LABELS[ret.refund_method] ||
                    ret.refund_method.replace(/_/g, " ")
                  : null;
                const isHighlighted = highlightedReturnId === ret.id;

                return (
                  <div
                    key={ret.id}
                    className="rounded-2xl border p-4 space-y-3"
                    style={{
                      backgroundColor: unifiedPalette.canvas,
                      borderColor: isHighlighted ? unifiedPalette.primary : unifiedPalette.border,
                    }}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="font-mono font-extrabold text-xs"
                            style={{ color: unifiedPalette.text }}
                          >
                            {rmaCode}
                          </span>
                          {ret.order_number && (
                            <span
                              className="text-[11px] font-semibold"
                              style={{ color: unifiedPalette.muted }}
                            >
                              · Order #{ret.order_number}
                            </span>
                          )}
                          <span
                            className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
                            style={{
                              backgroundColor: unifiedPalette.surface,
                              borderColor: unifiedPalette.border,
                              color: unifiedPalette.muted,
                            }}
                          >
                            {reqTypeLabel}
                          </span>
                        </div>
                        <div className="text-[10.5px]" style={{ color: unifiedPalette.muted }}>
                          Requested{" "}
                          {new Date(ret.created_at).toLocaleString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </div>

                      <div className="text-right space-y-0.5">
                        <span
                          className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold"
                          style={{
                            backgroundColor: statusMeta.bg,
                            borderColor: statusMeta.border,
                            color: statusMeta.text,
                          }}
                        >
                          {statusMeta.label}
                        </span>
                        {statusLower === "requested" && (
                          <div
                            className="text-[10px] font-semibold"
                            style={{ color: statusMeta.text }}
                          >
                            Waiting for store approval
                          </div>
                        )}
                      </div>
                    </div>

                    {statusLower === "rejected" && ret.review_notes && (
                      <div
                        className="rounded-xl border p-2.5 text-[11px]"
                        style={{
                          backgroundColor: statusMeta.bg,
                          borderColor: statusMeta.border,
                          color: statusMeta.text,
                        }}
                      >
                        <div className="font-bold">Store Review Note:</div>
                        <div className="mt-0.5">{ret.review_notes}</div>
                      </div>
                    )}

                    {(statusLower === "refunded" ||
                      statusLower === "closed" ||
                      statusLower === "completed") && (
                      <div
                        className="rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        style={{
                          backgroundColor: statusMeta.bg,
                          borderColor: statusMeta.border,
                          color: statusMeta.text,
                        }}
                      >
                        <div>
                          <span className="font-bold">
                            Refunded {formatPaise(ret.refund_amount_paise, resolvedCurrency)}
                          </span>
                          {methodLabel ? <span> via {methodLabel}</span> : null}
                        </div>
                        {ret.refund_reference && (
                          <span className="font-mono text-[10.5px] font-bold">
                            Ref: {ret.refund_reference}
                          </span>
                        )}
                      </div>
                    )}

                    {Array.isArray(ret.lines) && ret.lines.length > 0 && (
                      <div
                        className="rounded-xl border p-2.5 space-y-1 text-[11px]"
                        style={{
                          backgroundColor: unifiedPalette.surface,
                          borderColor: unifiedPalette.border,
                        }}
                      >
                        {ret.lines.map((ln) => (
                          <div key={ln.id} className="flex items-center justify-between gap-2">
                            <span className="truncate" style={{ color: unifiedPalette.text }}>
                              {ln.qty_requested}× {ln.name_snapshot}
                            </span>
                            <span
                              className="font-mono font-bold shrink-0"
                              style={{ color: unifiedPalette.text }}
                            >
                              {formatPaise(ln.line_refund_paise, resolvedCurrency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1 text-[11px]">
                      <div>
                        <span style={{ color: unifiedPalette.muted }}>Reason: </span>
                        <span className="font-semibold" style={{ color: unifiedPalette.text }}>
                          {formatReturnReasonLabel(
                            ret.reason_code || ret.reason,
                            returnPolicy.reasons,
                          )}
                        </span>
                      </div>
                      {ret.customer_notes && (
                        <p style={{ color: unifiedPalette.muted }}>
                          &ldquo;{ret.customer_notes}&rdquo;
                        </p>
                      )}
                      {statusLower !== "rejected" && ret.review_notes && (
                        <p style={{ color: unifiedPalette.muted }}>
                          <strong style={{ color: unifiedPalette.text }}>Store Note:</strong>{" "}
                          {ret.review_notes}
                        </p>
                      )}
                    </div>

                    {Array.isArray(ret.evidence_urls) && ret.evidence_urls.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {ret.evidence_urls.map((url, idx) => (
                          <a
                            key={`${url}-${idx}`}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="block h-14 w-14 rounded-lg border overflow-hidden hover:opacity-90"
                            style={{ borderColor: unifiedPalette.border }}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={url}
                              alt={`Return photo ${idx + 1}`}
                              className="h-full w-full object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    )}

                    {statusLower !== "refunded" &&
                      statusLower !== "closed" &&
                      statusLower !== "completed" && (
                        <div
                          className="flex items-center justify-between border-t pt-2 text-[11px]"
                          style={{
                            borderColor: unifiedPalette.border,
                            color: unifiedPalette.muted,
                          }}
                        >
                          <span>{methodLabel ? `Preferred: ${methodLabel}` : reqTypeLabel}</span>
                          {ret.refund_amount_paise > 0 && (
                            <span
                              className="font-mono font-bold"
                              style={{ color: unifiedPalette.text }}
                            >
                              Est. {formatPaise(ret.refund_amount_paise, resolvedCurrency)}
                            </span>
                          )}
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}

          <div
            className="rounded-xl border p-3.5 space-y-1.5"
            style={{
              backgroundColor: unifiedPalette.primarySoft,
              borderColor: unifiedPalette.primary,
            }}
          >
            <div className="font-bold" style={{ color: unifiedPalette.primary }}>
              {displayStoreName} Return Policy ({returnPolicy.returnWindowDays}-Day Window)
            </div>
            <p className="text-[11px]" style={{ color: unifiedPalette.text }}>
              {returnPolicy.policyNotice ||
                `Eligible items can be requested for return within ${returnPolicy.returnWindowDays} day(s) of delivery. All requests are reviewed by our store team before approval and refund.`}
            </p>
            {returnPolicy.nonReturnableNote && (
              <p className="text-[10.5px]" style={{ color: unifiedPalette.muted }}>
                Note: {returnPolicy.nonReturnableNote}
              </p>
            )}
          </div>
        </div>

        <div
          className="flex justify-end px-5 py-3 border-t shrink-0"
          style={{ borderColor: unifiedPalette.border }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-xl px-4 text-xs font-bold cursor-pointer hover:opacity-95"
            style={{
              backgroundColor: unifiedPalette.primary,
              color: unifiedPalette.primaryInk,
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export type LiveShopWalletModalProps = {
  open: boolean;
  storeSlug?: string;
  unifiedPalette: UnifiedPalette;
  displayStoreName: string;
  loadingWallet: boolean;
  walletBalancePaise: number;
  walletTransactions: StorefrontWalletTransaction[];
  resolvedCurrency: StorefrontCurrencyMeta;
  onRefresh: () => void;
  onBalanceUpdated?: (newBalancePaise: number) => void;
  onClose: () => void;
};

export function LiveShopWalletModal({
  open,
  storeSlug = "",
  unifiedPalette,
  displayStoreName,
  loadingWallet,
  walletBalancePaise,
  walletTransactions,
  resolvedCurrency,
  onRefresh,
  onBalanceUpdated,
  onClose,
}: LiveShopWalletModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div
        className="w-full max-w-md max-h-[85vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: unifiedPalette.surface,
          borderColor: unifiedPalette.border,
          color: unifiedPalette.text,
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4 shrink-0"
          style={{ borderColor: unifiedPalette.border }}
        >
          <div className="flex items-center gap-2">
            <Wallet size={18} style={{ color: unifiedPalette.primary }} />
            <div>
              <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
                Store Wallet &amp; Credit
              </h3>
              <p className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                {displayStoreName} store credit ledger
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
              style={{ color: unifiedPalette.primary }}
              aria-label="Refresh wallet"
            >
              <RefreshCw size={15} className={loadingWallet ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
              style={{ color: unifiedPalette.muted }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div
            className="rounded-2xl border p-4 space-y-1"
            style={{
              backgroundColor: unifiedPalette.primarySoft,
              borderColor: unifiedPalette.primary,
            }}
          >
            <div
              className="text-[11px] font-bold uppercase tracking-wider"
              style={{ color: unifiedPalette.primary }}
            >
              Available Store Credit Balance
            </div>
            <div
              className="font-mono text-2xl font-extrabold"
              style={{ color: unifiedPalette.text }}
            >
              {formatPaise(walletBalancePaise, resolvedCurrency)}
            </div>
            <p className="text-[11px]" style={{ color: unifiedPalette.muted }}>
              Use your Store Wallet for instant checkout &amp; automatic daily subscription deliveries.
            </p>
          </div>

          {storeSlug ? (
            <WalletTopupStrip
              storeSlug={storeSlug}
              palette={unifiedPalette}
              currency={resolvedCurrency}
              compact={true}
              onBalanceUpdated={(newBal) => {
                onBalanceUpdated?.(newBal);
                onRefresh();
              }}
            />
          ) : null}

          <div className="space-y-2">
            <div
              className="text-[11px] font-bold uppercase tracking-wider"
              style={{ color: unifiedPalette.muted }}
            >
              Transaction History
            </div>

            {loadingWallet && walletTransactions.length === 0 ? (
              <div className="py-8 text-center text-xs" style={{ color: unifiedPalette.muted }}>
                Loading wallet transactions...
              </div>
            ) : walletTransactions.length === 0 ? (
              <div
                className="rounded-xl border border-dashed p-6 text-center text-xs"
                style={{ borderColor: unifiedPalette.border, color: unifiedPalette.muted }}
              >
                No wallet transactions yet. Refunds credited to Store Wallet will appear here.
              </div>
            ) : (
              <div
                className="rounded-xl border divide-y overflow-hidden"
                style={{
                  backgroundColor: unifiedPalette.canvas,
                  borderColor: unifiedPalette.border,
                }}
              >
                {walletTransactions.map((tx) => {
                  const isCredit = String(tx.direction || "").toLowerCase() === "credit";
                  return (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between gap-3 p-3 text-xs"
                      style={{ borderColor: unifiedPalette.border }}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg"
                          style={{
                            backgroundColor: isCredit
                              ? unifiedPalette.successSoft
                              : unifiedPalette.isDark
                                ? "#33121B"
                                : "#FFE4E6",
                            color: isCredit ? unifiedPalette.success : "#e11d48",
                          }}
                        >
                          {isCredit ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}
                        </div>
                        <div className="min-w-0">
                          <div
                            className="font-bold truncate"
                            style={{ color: unifiedPalette.text }}
                          >
                            {tx.note ||
                              (tx.source
                                ? tx.source
                                    .replace(/_/g, " ")
                                    .replace(/\b\w/g, (c) => c.toUpperCase())
                                : isCredit
                                  ? "Store Credit Added"
                                  : "Store Credit Used")}
                          </div>
                          <div
                            className="text-[10.5px] flex flex-wrap items-center gap-1.5"
                            style={{ color: unifiedPalette.muted }}
                          >
                            {tx.reference && (
                              <span className="font-mono font-semibold">{tx.reference}</span>
                            )}
                            <span>
                              {new Date(tx.created_at).toLocaleString("en-IN", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono font-extrabold ${!isCredit ? "text-rose-500" : ""}`}
                          style={isCredit ? { color: unifiedPalette.success } : undefined}
                        >
                          {isCredit ? "+" : "−"}
                          {formatPaise(tx.amount_paise, resolvedCurrency)}
                        </div>
                        <div
                          className="text-[10px] font-mono"
                          style={{ color: unifiedPalette.muted }}
                        >
                          Bal {formatPaise(tx.balance_after_paise, resolvedCurrency)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div
          className="flex justify-end px-5 py-3 border-t shrink-0"
          style={{ borderColor: unifiedPalette.border }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-xl px-4 text-xs font-bold cursor-pointer hover:opacity-95"
            style={{
              backgroundColor: unifiedPalette.primary,
              color: unifiedPalette.primaryInk,
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export type LiveShopSubscriptionsModalProps = {
  open: boolean;
  storeSlug: string;
  unifiedPalette: UnifiedPalette;
  displayStoreName: string;
  walletBalancePaise: number;
  resolvedCurrency: StorefrontCurrencyMeta;
  onWalletBalanceChange: (newBalancePaise: number) => void;
  onClose: () => void;
};

export function LiveShopSubscriptionsModal({
  open,
  storeSlug,
  unifiedPalette,
  displayStoreName,
  walletBalancePaise,
  resolvedCurrency,
  onWalletBalanceChange,
  onClose,
}: LiveShopSubscriptionsModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div
        className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: unifiedPalette.surface,
          borderColor: unifiedPalette.border,
          color: unifiedPalette.text,
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4 shrink-0"
          style={{ borderColor: unifiedPalette.border }}
        >
          <div className="flex items-center gap-2">
            <Repeat size={18} style={{ color: unifiedPalette.primary }} />
            <div>
              <h3 className="text-sm font-bold" style={{ color: unifiedPalette.text }}>
                My Subscriptions
              </h3>
              <p className="text-[11px]" style={{ color: unifiedPalette.muted }}>
                Daily essentials &amp; morning deliveries at {displayStoreName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
            style={{ color: unifiedPalette.muted }}
            aria-label="Close subscriptions"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <MySubscriptionsPanel
            storeSlug={storeSlug}
            palette={unifiedPalette}
            currency={resolvedCurrency}
            walletBalancePaise={walletBalancePaise}
            onWalletBalanceChange={onWalletBalanceChange}
            compact={true}
          />
        </div>

        <div
          className="flex justify-end px-5 py-3 border-t shrink-0"
          style={{ borderColor: unifiedPalette.border }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-xl px-4 text-xs font-bold cursor-pointer hover:opacity-95"
            style={{
              backgroundColor: unifiedPalette.primary,
              color: unifiedPalette.primaryInk,
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
