"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Bike,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Download,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  Package,
  Phone,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingBag,
  Star,
  X,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { PrintableStorefrontOrder } from "../../lib/invoice-actions";
import {
  formatDriverVehicle,
  getOrderStatusMeta,
  isOrderFinished,
  normalizeOrderStatus,
} from "../lib/order-status";
import {
  authHeaders,
  canOrderRequestReturn,
  getReturnStatusMeta,
  mergeOrderReturns,
  type StorefrontReturnPolicy,
  type StorefrontReturnRecord,
  type ThemePalette,
} from "../lib/storefront-client";

export interface SavedOrderFeedback {
  id?: string;
  rating: number;
  tags: string[];
  comment?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface StorefrontOrdersPageProps {
  slug: string;
  storeName: string;
  palette: ThemePalette;
  darkMode: boolean;
  isSignedIn: boolean;
  phoneSignInEnabled?: boolean;
  customerPhone?: string;
  customerName?: string;
  customerEmail?: string;
  customerGstin?: string;
  orders: any[];
  loadingOrders: boolean;
  customerReturns: StorefrontReturnRecord[];
  returnPolicy: StorefrontReturnPolicy;
  downloadingInvoiceKey: string | null;
  formatPrice: (paise: number) => string;
  resolveLineImage: (line: {
    store_item_id?: string;
    name?: string;
    image_url?: string | null;
    image?: string | null;
  }) => string | null;
  onBack: () => void;
  onRefresh: () => void;
  onOpenSignIn: () => void;
  onReorder: (order: any) => void;
  onDownloadInvoicePdf: (
    orderIdOrNumber: string,
    displayNumber: string,
    opts?: { token?: string | null; phone?: string | null },
  ) => void;
  onPrintReceipt: (order: PrintableStorefrontOrder) => void;
  onRequestReturn: (order: any) => void;
  onViewReturn: (returnId: string) => void;
  onCancelOrder: (order: any) => Promise<void>;
  onFeedbackSaved?: (orderIdOrNumber: string, feedback: SavedOrderFeedback) => void;
}

type OrdersFilterTab = "all" | "active" | "delivered" | "returns_cancelled";

const QUICK_FEEDBACK_TAGS = [
  "On time",
  "Fresh items",
  "Polite rider",
  "Neat packing",
] as const;

const PROGRESS_STAGES = [
  { key: "placed", label: "Placed" },
  { key: "packed", label: "Packed" },
  { key: "on_the_way", label: "On the way" },
  { key: "delivered", label: "Delivered" },
] as const;

function getProgressStageIndex(statusRaw?: string | null): number {
  const s = normalizeOrderStatus(statusRaw);
  if (["delivered", "completed", "picked_up"].includes(s)) return 3;
  if (["out_for_delivery", "dispatched", "arrived"].includes(s)) return 2;
  if (["packing", "partner_assigned", "ready", "ready_for_pickup"].includes(s)) return 1;
  return 0;
}

function isDeliveredStatus(statusRaw?: string | null): boolean {
  const s = normalizeOrderStatus(statusRaw);
  return s === "delivered" || s === "completed" || s === "picked_up";
}

function isCancelledStatus(statusRaw?: string | null): boolean {
  const s = normalizeOrderStatus(statusRaw);
  return s === "cancelled" || s === "rejected" || s === "voided";
}

function canCancelOrder(ord: any): boolean {
  const s = normalizeOrderStatus(ord?.status);
  const pay = String(ord?.payment_status || "").toLowerCase();
  return s === "awaiting_payment" && pay !== "captured" && pay !== "paid";
}

function formatPaymentMethodLabel(method?: string | null): string {
  const m = String(method || "cod").trim().toLowerCase();
  if (m === "cod" || m === "cash") return "COD";
  if (m === "wallet" || m === "store_wallet") return "Store Wallet";
  if (m === "upi" || m === "phonepe" || m === "gpay" || m === "paytm") return "UPI";
  if (m === "razorpay" || m === "stripe" || m === "card" || m === "online") return "Online";
  if (m === "khata" || m === "credit") return "Store Credit";
  return m.replace(/_/g, " ").toUpperCase();
}

function formatOrderDate(raw?: string | null): string {
  if (!raw) return "Recent";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "Recent";
  return d.toLocaleDateString("en-IN", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildTrackHref(ord: any): string {
  const num = encodeURIComponent(String(ord?.number || ord?.id || ""));
  if (ord?.tracking_token) {
    return `/track?order=${num}&token=${encodeURIComponent(String(ord.tracking_token))}`;
  }
  return `/track?order=${num}`;
}

export function StorefrontOrdersPage({
  slug,
  storeName,
  palette,
  darkMode,
  isSignedIn,
  phoneSignInEnabled = true,
  customerPhone = "",
  customerName = "",
  customerEmail = "",
  customerGstin = "",
  orders,
  loadingOrders,
  customerReturns,
  returnPolicy,
  downloadingInvoiceKey,
  formatPrice,
  resolveLineImage,
  onBack,
  onRefresh,
  onOpenSignIn,
  onReorder,
  onDownloadInvoicePdf,
  onPrintReceipt,
  onRequestReturn,
  onViewReturn,
  onCancelOrder,
  onFeedbackSaved,
}: StorefrontOrdersPageProps) {
  const [activeTab, setActiveTab] = useState<OrdersFilterTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  // Inline cancellation confirmation state (in-card custom confirm bar)
  const [confirmCancelKey, setConfirmCancelKey] = useState<string | null>(null);
  const [cancellingKey, setCancellingKey] = useState<string | null>(null);

  // Inline delivery feedback state per order
  const [ratingDrafts, setRatingDrafts] = useState<
    Record<string, { rating: number; tags: string[]; comment: string; editing?: boolean }>
  >({});
  const [hoverStarByOrder, setHoverStarByOrder] = useState<Record<string, number>>({});
  const [savedFeedbackByOrder, setSavedFeedbackByOrder] = useState<
    Record<string, SavedOrderFeedback>
  >({});
  const [submittingFeedbackKey, setSubmittingFeedbackKey] = useState<string | null>(null);
  const [feedbackErrorByOrder, setFeedbackErrorByOrder] = useState<Record<string, string>>({});
  const [feedbackSuccessByOrder, setFeedbackSuccessByOrder] = useState<Record<string, boolean>>({});

  const returnsEnabled = returnPolicy?.enabled === true;
  const canvasBg = darkMode ? "#0E1015" : "#F8F9FC";
  const thumbBgClass = darkMode ? "bg-[#232836] border-white/10" : "bg-[#EAE6DF] border-black/5";

  const toggleExpanded = (orderKey: string) => {
    setExpandedOrderIds((prev) => ({ ...prev, [orderKey]: !prev[orderKey] }));
  };

  // Pre-compute counts across segments
  const counts = useMemo(() => {
    let active = 0;
    let delivered = 0;
    let returnsCancelled = 0;
    for (const ord of orders) {
      const finished = isOrderFinished(ord?.status);
      if (!finished) active++;
      if (isDeliveredStatus(ord?.status)) delivered++;
      const ordReturns = mergeOrderReturns(ord, customerReturns);
      if (isCancelledStatus(ord?.status) || ordReturns.length > 0) {
        returnsCancelled++;
      }
    }
    return {
      all: orders.length,
      active,
      delivered,
      returns_cancelled: returnsCancelled,
    };
  }, [orders, customerReturns]);

  // Apply search + status segment filter
  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((ord) => {
      const ordReturns = mergeOrderReturns(ord, customerReturns);
      if (activeTab === "active" && isOrderFinished(ord?.status)) return false;
      if (activeTab === "delivered" && !isDeliveredStatus(ord?.status)) return false;
      if (
        activeTab === "returns_cancelled" &&
        !isCancelledStatus(ord?.status) &&
        ordReturns.length === 0
      ) {
        return false;
      }
      if (!q) return true;
      const numMatch = String(ord?.number || "").toLowerCase().includes(q.replace(/^#/, ""));
      const lineMatch = Array.isArray(ord?.lines)
        ? ord.lines.some((ln: any) => String(ln?.name || "").toLowerCase().includes(q))
        : false;
      return numMatch || lineMatch;
    });
  }, [orders, customerReturns, activeTab, searchQuery]);

  const activeSpotlightOrders = useMemo(() => {
    if (activeTab === "delivered" || activeTab === "returns_cancelled") return [];
    return filteredOrders.filter((ord) => !isOrderFinished(ord?.status));
  }, [filteredOrders, activeTab]);

  const pastGridOrders = useMemo(() => {
    if (activeTab === "active") return [];
    if (activeTab === "all") {
      return filteredOrders.filter((ord) => isOrderFinished(ord?.status));
    }
    return filteredOrders;
  }, [filteredOrders, activeTab]);

  const getExistingFeedback = (ord: any): SavedOrderFeedback | null => {
    const key = String(ord?.id || ord?.number || "");
    if (savedFeedbackByOrder[key]) return savedFeedbackByOrder[key];
    const fromApi = ord?.delivery_rating;
    if (fromApi && typeof fromApi === "object" && Number(fromApi.rating) > 0) {
      return {
        id: fromApi.id,
        rating: Number(fromApi.rating),
        tags: Array.isArray(fromApi.tags) ? fromApi.tags : [],
        comment: typeof fromApi.comment === "string" ? fromApi.comment : null,
        created_at: fromApi.created_at ?? null,
        updated_at: fromApi.updated_at ?? null,
      };
    }
    return null;
  };

  const handleSubmitFeedback = async (ord: any) => {
    const orderKey = String(ord?.id || ord?.number || "");
    const orderRef = String(ord?.id || ord?.number || "");
    const draft = ratingDrafts[orderKey];
    const stars = Number(draft?.rating || 0);
    if (!slug || !orderRef || stars < 1 || stars > 5) return;

    setSubmittingFeedbackKey(orderKey);
    setFeedbackErrorByOrder((prev) => ({ ...prev, [orderKey]: "" }));
    try {
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderRef)}/feedback`,
        {
          method: "POST",
          credentials: "include",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            rating: stars,
            tags: draft?.tags || [],
            comment: (draft?.comment || "").trim() || null,
          }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          body?.error?.message ||
          body?.message ||
          "Could not save your rating right now. Please try again.";
        setFeedbackErrorByOrder((prev) => ({ ...prev, [orderKey]: String(msg) }));
        return;
      }

      const savedData: SavedOrderFeedback = {
        id: body?.data?.id,
        rating: Number(body?.data?.rating ?? stars),
        tags: Array.isArray(body?.data?.tags) ? body.data.tags : draft?.tags || [],
        comment:
          typeof body?.data?.comment === "string"
            ? body.data.comment
            : (draft?.comment || "").trim() || null,
        created_at: body?.data?.created_at ?? null,
        updated_at: body?.data?.updated_at ?? null,
      };

      setSavedFeedbackByOrder((prev) => ({ ...prev, [orderKey]: savedData }));
      setRatingDrafts((prev) => {
        const next = { ...prev };
        delete next[orderKey];
        return next;
      });
      setFeedbackSuccessByOrder((prev) => ({ ...prev, [orderKey]: true }));
      window.setTimeout(() => {
        setFeedbackSuccessByOrder((prev) => ({ ...prev, [orderKey]: false }));
      }, 2600);
      onFeedbackSaved?.(orderKey, savedData);
    } catch {
      setFeedbackErrorByOrder((prev) => ({
        ...prev,
        [orderKey]: "Network error while submitting feedback. Please retry.",
      }));
    } finally {
      setSubmittingFeedbackKey((prev) => (prev === orderKey ? null : prev));
    }
  };

  const handleConfirmCancel = async (ord: any) => {
    const orderKey = String(ord?.id || ord?.number || "");
    setCancellingKey(orderKey);
    try {
      await onCancelOrder(ord);
    } finally {
      setCancellingKey((prev) => (prev === orderKey ? null : prev));
      setConfirmCancelKey((prev) => (prev === orderKey ? null : prev));
    }
  };

  const renderThumbStrip = (ord: any) => {
    const lines: any[] = Array.isArray(ord?.lines) ? ord.lines : [];
    const shownLines = lines.slice(0, 3);
    const overflowCount = Math.max(0, lines.length - 3);
    const totalUnits = lines.reduce((sum, l) => sum + (Number(l?.qty) || 1), 0);
    const titleSummary = lines
      .map((l) => `${Number(l?.qty) || 1}× ${l?.name || "Item"}`)
      .join(", ");

    return (
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-1.5 shrink-0">
          {shownLines.length > 0 ? (
            shownLines.map((ln, idx) => {
              const imgKey = `${ord.id || ord.number}-${ln.id || ln.store_item_id || idx}`;
              const imgUrl = !brokenImages[imgKey] ? resolveLineImage(ln) : null;
              return (
                <div
                  key={imgKey}
                  className={`flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border ${thumbBgClass}`}
                >
                  {imgUrl ? (
                    <img
                      src={imgUrl}
                      alt={ln?.name || "Order item"}
                      onError={() =>
                        setBrokenImages((prev) => ({ ...prev, [imgKey]: true }))
                      }
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Package
                      size={16}
                      className={darkMode ? "text-slate-400" : "text-slate-500"}
                    />
                  )}
                </div>
              );
            })
          ) : (
            <div
              className={`flex size-10 shrink-0 items-center justify-center rounded-xl border ${thumbBgClass}`}
            >
              <ShoppingBag size={16} style={{ color: palette.primary }} />
            </div>
          )}
          {overflowCount > 0 ? (
            <div
              className={`flex size-10 shrink-0 items-center justify-center rounded-xl border text-[11px] font-bold tabular-nums ${
                darkMode
                  ? "border-[#2A303C] bg-[#1F242E] text-slate-300"
                  : "border-slate-200 bg-slate-100 text-slate-600"
              }`}
            >
              +{overflowCount}
            </div>
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          <p
            className="text-[13px] font-semibold truncate leading-snug"
            style={{ color: palette.text }}
          >
            {titleSummary || `${storeName} Order`}
          </p>
          <p className="mt-0.5 text-[11.5px] font-medium truncate" style={{ color: palette.muted }}>
            {totalUnits} {totalUnits === 1 ? "item" : "items"} ·{" "}
            {ord?.fulfillment === "delivery" ? "Delivery" : "Pickup"}
          </p>
        </div>
      </div>
    );
  };

  const renderOrderBreakdown = (ord: any) => {
    const lines: any[] = Array.isArray(ord?.lines) ? ord.lines : [];
    const subtotalPaise = Number(ord?.subtotal_paise ?? 0);
    const taxPaise = Number(ord?.tax_paise ?? 0);
    const deliveryFeePaise = Number(ord?.delivery_fee_paise ?? 0);
    const packagingFeePaise = Number(ord?.packaging_fee_paise ?? 0);
    const tipPaise = Number(ord?.tip_paise ?? 0);
    const discountPaise = Number(ord?.discount_paise ?? 0);
    const totalPaise = Number(ord?.total_paise ?? 0);
    const addressParts = [ord?.address, ord?.landmark, ord?.pincode]
      .map((s) => String(s || "").trim())
      .filter(Boolean);

    return (
      <div
        className="rounded-2xl border p-3.5 space-y-3 text-xs sf-sheet-in"
        style={{
          backgroundColor: palette.surfaceAlt,
          borderColor: palette.border,
        }}
      >
        {/* Itemized Lines */}
        {lines.length > 0 ? (
          <div className="space-y-2">
            <div
              className="text-[10.5px] font-bold uppercase tracking-wider"
              style={{ color: palette.muted }}
            >
              Items ({lines.length})
            </div>
            <ul className="space-y-1.5">
              {lines.map((ln, idx) => (
                <li
                  key={`${ln.id || ln.store_item_id || idx}`}
                  className="flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[10.5px] font-extrabold tabular-nums shrink-0"
                      style={{
                        backgroundColor: palette.surface,
                        color: palette.primary,
                      }}
                    >
                      {Number(ln?.qty) || 1}×
                    </span>
                    <span
                      className="font-semibold leading-snug"
                      style={{ color: palette.text }}
                    >
                      {ln?.name || "Item"}
                    </span>
                  </div>
                  <span
                    className="font-bold tabular-nums shrink-0"
                    style={{ color: palette.text }}
                  >
                    {formatPrice(
                      Number(
                        ln?.line_total_paise ??
                          Math.round((Number(ln?.qty) || 1) * Number(ln?.unit_price_paise || 0)),
                      ),
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Bill Summary */}
        <div
          className="border-t pt-2.5 space-y-1.5"
          style={{ borderColor: palette.border }}
        >
          <div className="flex items-center justify-between">
            <span style={{ color: palette.muted }}>Item Subtotal</span>
            <span className="font-semibold tabular-nums" style={{ color: palette.text }}>
              {formatPrice(subtotalPaise)}
            </span>
          </div>
          {taxPaise > 0 ? (
            <div className="flex items-center justify-between">
              <span style={{ color: palette.muted }}>Taxes &amp; GST</span>
              <span className="font-semibold tabular-nums" style={{ color: palette.text }}>
                {formatPrice(taxPaise)}
              </span>
            </div>
          ) : null}
          {packagingFeePaise > 0 ? (
            <div className="flex items-center justify-between">
              <span style={{ color: palette.muted }}>Packaging Fee</span>
              <span className="font-semibold tabular-nums" style={{ color: palette.text }}>
                {formatPrice(packagingFeePaise)}
              </span>
            </div>
          ) : null}
          <div className="flex items-center justify-between">
            <span style={{ color: palette.muted }}>Delivery Fee</span>
            <span
              className="font-semibold tabular-nums"
              style={{ color: deliveryFeePaise === 0 ? palette.success : palette.text }}
            >
              {deliveryFeePaise > 0 ? formatPrice(deliveryFeePaise) : "FREE"}
            </span>
          </div>
          {tipPaise > 0 ? (
            <div className="flex items-center justify-between">
              <span style={{ color: palette.muted }}>Rider Tip</span>
              <span className="font-semibold tabular-nums" style={{ color: palette.text }}>
                {formatPrice(tipPaise)}
              </span>
            </div>
          ) : null}
          {discountPaise > 0 ? (
            <div className="flex items-center justify-between">
              <span style={{ color: palette.success }}>
                Discount{ord?.coupon_code ? ` (${ord.coupon_code})` : ""}
              </span>
              <span className="font-bold tabular-nums" style={{ color: palette.success }}>
                −{formatPrice(discountPaise)}
              </span>
            </div>
          ) : null}
          <div
            className="flex items-center justify-between border-t pt-2 text-[13px] font-extrabold"
            style={{ borderColor: palette.border, color: palette.text }}
          >
            <span>Grand Total</span>
            <span className="tabular-nums">{formatPrice(totalPaise)}</span>
          </div>
        </div>

        {/* Delivery Address */}
        {addressParts.length > 0 ? (
          <div
            className="border-t pt-2.5 flex items-start gap-2"
            style={{ borderColor: palette.border }}
          >
            <MapPin
              size={14}
              className="mt-0.5 shrink-0"
              style={{ color: palette.primary }}
            />
            <div className="min-w-0">
              <div
                className="text-[10.5px] font-bold uppercase tracking-wider"
                style={{ color: palette.muted }}
              >
                Delivery Address
              </div>
              <p className="mt-0.5 leading-relaxed" style={{ color: palette.text }}>
                {addressParts.join(", ")}
              </p>
              {ord?.delivery_slot ? (
                <p className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
                  Slot: {ord.delivery_slot}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const renderInlineCancelControl = (ord: any) => {
    if (!canCancelOrder(ord)) return null;
    const orderKey = String(ord?.id || ord?.number || "");
    const isConfirming = confirmCancelKey === orderKey;
    const isBusy = cancellingKey === orderKey;

    if (isConfirming) {
      return (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
            darkMode
              ? "border-rose-900/60 bg-rose-950/40 text-rose-200"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <span className="font-semibold">Cancel unpaid order #{ord.number}?</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleConfirmCancel(ord)}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-rose-700 active:scale-[0.97] disabled:opacity-60 cursor-pointer"
            >
              {isBusy ? <Loader2 size={11} className="animate-spin" /> : null}
              <span>Confirm Cancel</span>
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmCancelKey(null)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                darkMode
                  ? "border-slate-700 bg-slate-900 text-slate-200"
                  : "border-slate-200 bg-white text-slate-700"
              }`}
            >
              Keep
            </button>
          </div>
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => setConfirmCancelKey(orderKey)}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition active:scale-[0.97] cursor-pointer ${
          darkMode
            ? "border-rose-900/60 bg-rose-950/35 text-rose-300 hover:bg-rose-950/60"
            : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
        }`}
      >
        <XCircle size={13} />
        <span>Cancel Order</span>
      </button>
    );
  };

  const renderDeliveryRatingBlock = (ord: any) => {
    if (!isDeliveredStatus(ord?.status)) return null;
    const orderKey = String(ord?.id || ord?.number || "");
    const existing = getExistingFeedback(ord);
    const draft = ratingDrafts[orderKey];
    const isEditing = !existing || Boolean(draft?.editing);
    const hoveredStar = hoverStarByOrder[orderKey] ?? 0;
    const selectedStars = draft?.rating ?? existing?.rating ?? 0;
    const selectedTags = draft?.tags ?? existing?.tags ?? [];
    const commentText = draft?.comment ?? existing?.comment ?? "";
    const isSubmitting = submittingFeedbackKey === orderKey;
    const errorMsg = feedbackErrorByOrder[orderKey];
    const justSaved = Boolean(feedbackSuccessByOrder[orderKey]);

    if (!isEditing && existing) {
      return (
        <div
          className="rounded-2xl border px-3.5 py-3 space-y-2"
          style={{
            backgroundColor: palette.surfaceAlt,
            borderColor: palette.border,
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="text-[11.5px] font-bold"
                style={{ color: palette.text }}
              >
                Your Delivery Rating
              </span>
              <div className="flex items-center gap-0.5" aria-label={`Rated ${existing.rating} out of 5`}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <Star
                    key={star}
                    size={13.5}
                    className={
                      star <= existing.rating
                        ? "fill-amber-400 text-amber-400"
                        : darkMode
                          ? "text-slate-600"
                          : "text-slate-300"
                    }
                  />
                ))}
              </div>
              <span
                className="text-[11px] font-extrabold tabular-nums"
                style={{ color: palette.primary }}
              >
                {existing.rating}/5
              </span>
              {justSaved ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold"
                  style={{
                    backgroundColor: palette.successSoft,
                    color: palette.success,
                  }}
                >
                  <Check size={10} />
                  Saved
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() =>
                setRatingDrafts((prev) => ({
                  ...prev,
                  [orderKey]: {
                    rating: existing.rating,
                    tags: [...existing.tags],
                    comment: existing.comment || "",
                    editing: true,
                  },
                }))
              }
              className="text-[11px] font-bold hover:underline cursor-pointer"
              style={{ color: palette.primary }}
            >
              Edit
            </button>
          </div>
          {existing.tags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {existing.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold"
                  style={{
                    backgroundColor: palette.primarySoft,
                    borderColor: `color-mix(in srgb, ${palette.primary} 30%, ${palette.border})`,
                    color: palette.primary,
                  }}
                >
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
          {existing.comment ? (
            <p className="text-[11.5px] italic" style={{ color: palette.muted }}>
              &ldquo;{existing.comment}&rdquo;
            </p>
          ) : null}
        </div>
      );
    }

    return (
      <div
        className="rounded-2xl border px-3.5 py-3 space-y-2.5"
        style={{
          backgroundColor: palette.surfaceAlt,
          borderColor: palette.border,
        }}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[12px] font-bold" style={{ color: palette.text }}>
            Rate your delivery
          </span>
          <div
            className="flex items-center gap-1"
            onMouseLeave={() =>
              setHoverStarByOrder((prev) => ({ ...prev, [orderKey]: 0 }))
            }
          >
            {[1, 2, 3, 4, 5].map((star) => {
              const filled = star <= (hoveredStar || selectedStars);
              return (
                <button
                  key={star}
                  type="button"
                  onMouseEnter={() =>
                    setHoverStarByOrder((prev) => ({ ...prev, [orderKey]: star }))
                  }
                  onClick={() =>
                    setRatingDrafts((prev) => ({
                      ...prev,
                      [orderKey]: {
                        rating: star,
                        tags: prev[orderKey]?.tags ?? existing?.tags ?? [],
                        comment: prev[orderKey]?.comment ?? existing?.comment ?? "",
                        editing: true,
                      },
                    }))
                  }
                  aria-label={`Rate delivery ${star} star${star > 1 ? "s" : ""}`}
                  className="p-0.5 transition hover:scale-115 active:scale-90 cursor-pointer"
                >
                  <Star
                    size={19}
                    className={
                      filled
                        ? "fill-amber-400 text-amber-400"
                        : darkMode
                          ? "text-slate-600 hover:text-amber-300"
                          : "text-slate-300 hover:text-amber-400"
                    }
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick Feedback Tags + Optional Comment + Submit (visible once a star is picked) */}
        {selectedStars > 0 ? (
          <div className="space-y-2.5 pt-0.5 sf-sheet-in">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_FEEDBACK_TAGS.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      const nextTags = active
                        ? selectedTags.filter((t) => t !== tag)
                        : [...selectedTags, tag];
                      setRatingDrafts((prev) => ({
                        ...prev,
                        [orderKey]: {
                          rating: selectedStars,
                          tags: nextTags,
                          comment: prev[orderKey]?.comment ?? existing?.comment ?? "",
                          editing: true,
                        },
                      }));
                    }}
                    className="rounded-full border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 cursor-pointer"
                    style={
                      active
                        ? {
                            backgroundColor: palette.primarySoft,
                            borderColor: palette.primary,
                            color: palette.primary,
                          }
                        : {
                            backgroundColor: palette.surface,
                            borderColor: palette.border,
                            color: palette.muted,
                          }
                    }
                  >
                    {tag}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={240}
                value={commentText}
                onChange={(e) =>
                  setRatingDrafts((prev) => ({
                    ...prev,
                    [orderKey]: {
                      rating: selectedStars,
                      tags: prev[orderKey]?.tags ?? selectedTags,
                      comment: e.target.value,
                      editing: true,
                    },
                  }))
                }
                placeholder="Add a short delivery note (optional)…"
                className="h-9 flex-1 rounded-xl border px-3 text-xs outline-none transition"
                style={{
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  color: palette.text,
                }}
              />
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSubmitFeedback(ord)}
                style={{
                  backgroundColor: palette.primary,
                  color: palette.primaryInk,
                }}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold shadow-xs transition hover:opacity-95 active:scale-[0.97] disabled:opacity-60 cursor-pointer"
              >
                {isSubmitting ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                <span>Submit</span>
              </button>
            </div>

            {errorMsg ? (
              <p className="text-[11px] font-semibold text-rose-500">{errorMsg}</p>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div
      className="min-h-screen pb-24 transition-colors"
      style={{ backgroundColor: canvasBg, color: palette.text }}
    >
      {/* STICKY FULL-WIDTH HEADER */}
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: darkMode ? "rgba(23, 26, 33, 0.92)" : "rgba(255, 255, 255, 0.94)",
          borderColor: palette.border,
        }}
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-3.5 space-y-3">
          {/* Row 1: Back, Title + Count, Inline Search (desktop), Refresh */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onBack}
                aria-label="Back to store"
                className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border shadow-2xs transition hover:opacity-85 active:scale-95"
                style={{
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  color: palette.text,
                }}
              >
                <ArrowLeft size={18} strokeWidth={2.3} />
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1
                    className="truncate text-[19px] sm:text-[22px] font-extrabold tracking-tight"
                    style={{ color: palette.text }}
                  >
                    Your Orders
                  </h1>
                  {isSignedIn ? (
                    <span
                      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums"
                      style={{
                        backgroundColor: palette.primarySoft,
                        color: palette.primary,
                      }}
                    >
                      {orders.length}
                    </span>
                  ) : null}
                </div>
                <p
                  className="text-[11.5px] font-medium truncate"
                  style={{ color: palette.muted }}
                >
                  {storeName}
                  {isSignedIn && counts.active > 0
                    ? ` · ${counts.active} active ${counts.active === 1 ? "order" : "orders"}`
                    : ""}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Desktop inline search */}
              {isSignedIn && orders.length > 0 ? (
                <div className="relative hidden md:block w-64 lg:w-72">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: palette.muted }}
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search #order or item…"
                    aria-label="Search orders"
                    className="h-9.5 w-full rounded-full border pl-9 pr-8 text-xs font-medium outline-none transition"
                    style={{
                      backgroundColor: palette.surfaceAlt,
                      borderColor: palette.border,
                      color: palette.text,
                    }}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 hover:opacity-75 cursor-pointer"
                      style={{ color: palette.muted }}
                    >
                      <X size={13} />
                    </button>
                  ) : null}
                </div>
              ) : null}

              {isSignedIn ? (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loadingOrders}
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition hover:opacity-85 active:scale-95 disabled:opacity-60 cursor-pointer"
                  style={{
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                    color: palette.text,
                  }}
                >
                  <RefreshCw size={13.5} className={loadingOrders ? "animate-spin" : ""} />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Mobile inline search */}
          {isSignedIn && orders.length > 0 ? (
            <div className="relative md:hidden">
              <Search
                size={14}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                style={{ color: palette.muted }}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by #order number or item name…"
                aria-label="Search orders"
                className="h-9.5 w-full rounded-full border pl-9 pr-8 text-xs font-medium outline-none"
                style={{
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                  color: palette.text,
                }}
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 cursor-pointer"
                  style={{ color: palette.muted }}
                >
                  <X size={13} />
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Segmented Status Filter Pills */}
          {isSignedIn ? (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-none">
              {(
                [
                  { id: "all", label: "All Orders", count: counts.all },
                  { id: "active", label: "Active", count: counts.active, liveDot: counts.active > 0 },
                  { id: "delivered", label: "Delivered", count: counts.delivered },
                  {
                    id: "returns_cancelled",
                    label: "Returns & Cancelled",
                    count: counts.returns_cancelled,
                  },
                ] as Array<{ id: OrdersFilterTab; label: string; count: number; liveDot?: boolean }>
              ).map((pill) => {
                const isActive = activeTab === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setActiveTab(pill.id)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition active:scale-[0.97] cursor-pointer"
                    style={
                      isActive
                        ? {
                            backgroundColor: palette.primary,
                            borderColor: palette.primary,
                            color: palette.primaryInk,
                          }
                        : {
                            backgroundColor: palette.surface,
                            borderColor: palette.border,
                            color: palette.muted,
                          }
                    }
                  >
                    {pill.liveDot ? (
                      <span className="relative flex size-2">
                        <span
                          className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                          style={{ backgroundColor: isActive ? palette.primaryInk : palette.success }}
                        />
                        <span
                          className="relative inline-flex size-2 rounded-full"
                          style={{ backgroundColor: isActive ? palette.primaryInk : palette.success }}
                        />
                      </span>
                    ) : null}
                    <span>{pill.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10.5px] tabular-nums ${
                        isActive ? "bg-black/15" : "opacity-75"
                      }`}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </header>

      {/* MAIN CONTENT CONTAINER */}
      <main className="mx-auto max-w-6xl px-4 sm:px-6 pt-5 sm:pt-6 space-y-6">
        {/* 1. SIGNED-OUT STATE */}
        {!isSignedIn ? (
          <div
            className="mx-auto max-w-md rounded-3xl border p-7 sm:p-9 text-center shadow-xs space-y-4 sf-card-stagger"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.border,
            }}
          >
            <div
              className="mx-auto grid size-16 place-items-center rounded-2xl shadow-xs"
              style={{
                backgroundColor: palette.primarySoft,
                color: palette.primary,
              }}
            >
              <Lock size={28} />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-extrabold tracking-tight" style={{ color: palette.text }}>
                Sign in to view your orders
              </h2>
              <p className="text-xs sm:text-[13px] leading-relaxed" style={{ color: palette.muted }}>
                Track live deliveries, download GST tax invoices, rate your delivery partner, and reorder favourites in 1 tap.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
              {phoneSignInEnabled ? (
                <button
                  type="button"
                  onClick={onOpenSignIn}
                  style={{
                    backgroundColor: palette.primary,
                    color: palette.primaryInk,
                  }}
                  className="inline-flex h-11 w-full sm:w-auto items-center justify-center gap-2 rounded-2xl px-6 text-xs font-extrabold uppercase tracking-wider shadow-sm transition hover:opacity-95 active:scale-[0.97] cursor-pointer"
                >
                  <Phone size={14} />
                  <span>Sign In with Mobile OTP</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={onBack}
                className="inline-flex h-11 w-full sm:w-auto items-center justify-center gap-1.5 rounded-2xl border px-5 text-xs font-bold transition hover:opacity-85 active:scale-[0.97] cursor-pointer"
                style={{
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                  color: palette.text,
                }}
              >
                <span>Back to Store</span>
              </button>
            </div>
          </div>
        ) : loadingOrders && orders.length === 0 ? (
          /* 2. INITIAL LOADING SKELETON */
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-3xl border p-5 space-y-4 animate-pulse"
                style={{
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                }}
              >
                <div className="flex justify-between">
                  <div className="h-5 w-32 rounded-full bg-slate-200 dark:bg-slate-800" />
                  <div className="h-5 w-20 rounded-full bg-slate-200 dark:bg-slate-800" />
                </div>
                <div className="flex items-center gap-3">
                  <div className="size-12 rounded-xl bg-slate-200 dark:bg-slate-800" />
                  <div className="size-12 rounded-xl bg-slate-200 dark:bg-slate-800" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-800" />
                  </div>
                </div>
                <div className="h-10 w-full rounded-xl bg-slate-200 dark:bg-slate-800" />
              </div>
            ))}
          </div>
        ) : orders.length === 0 ? (
          /* 3. EMPTY ORDERS STATE */
          <div
            className="mx-auto max-w-md rounded-3xl border p-8 sm:p-10 text-center shadow-xs space-y-4 sf-card-stagger"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.border,
            }}
          >
            <div
              className="mx-auto grid size-16 place-items-center rounded-2xl"
              style={{
                backgroundColor: palette.primarySoft,
                color: palette.primary,
              }}
            >
              <ShoppingBag size={28} />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold tracking-tight" style={{ color: palette.text }}>
                No orders yet
              </h2>
              <p className="text-xs sm:text-[13px] leading-relaxed" style={{ color: palette.muted }}>
                You haven&apos;t placed an order with {storeName} yet. Start exploring fresh picks and great deals!
              </p>
            </div>
            <button
              type="button"
              onClick={onBack}
              style={{
                backgroundColor: palette.primary,
                color: palette.primaryInk,
              }}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl px-6 text-xs font-extrabold uppercase tracking-wider shadow-sm transition hover:opacity-95 active:scale-[0.97] cursor-pointer"
            >
              <span>Explore Products</span>
            </button>
          </div>
        ) : filteredOrders.length === 0 ? (
          /* 4. NO MATCHING FILTER/SEARCH STATE */
          <div
            className="mx-auto max-w-md rounded-3xl border border-dashed p-8 text-center space-y-3 sf-card-stagger"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.border,
            }}
          >
            <Search size={26} className="mx-auto opacity-45" style={{ color: palette.muted }} />
            <div className="text-sm font-bold" style={{ color: palette.text }}>
              No orders match your filter
            </div>
            <p className="text-xs" style={{ color: palette.muted }}>
              Try clearing your search or switching to another status tab.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setActiveTab("all");
              }}
              style={{
                backgroundColor: palette.primarySoft,
                color: palette.primary,
              }}
              className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-bold transition hover:opacity-90 active:scale-[0.97] cursor-pointer"
            >
              Show All Orders
            </button>
          </div>
        ) : (
          <>
            {/* ============================================================ */}
            {/* ACTIVE ORDER HERO SPOTLIGHT CARDS                            */}
            {/* ============================================================ */}
            {activeSpotlightOrders.length > 0 ? (
              <section className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="relative flex size-2.5">
                      <span
                        className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                        style={{ backgroundColor: palette.primary }}
                      />
                      <span
                        className="relative inline-flex size-2.5 rounded-full"
                        style={{ backgroundColor: palette.primary }}
                      />
                    </span>
                    <h2
                      className="text-xs font-extrabold uppercase tracking-[0.09em]"
                      style={{ color: palette.text }}
                    >
                      Live &amp; Active Orders ({activeSpotlightOrders.length})
                    </h2>
                  </div>
                </div>

                <div className="space-y-4">
                  {activeSpotlightOrders.map((ord, idx) => {
                    const orderKey = String(ord?.id || ord?.number || idx);
                    const ordMeta = getOrderStatusMeta(ord?.status);
                    const stageIdx = getProgressStageIndex(ord?.status);
                    const ordVehicle = formatDriverVehicle(
                      ord?.delivery_vehicle_type,
                      ord?.delivery_vehicle_number,
                    );
                    const etaLabel = String(
                      ord?.estimated_delivery_label || ord?.delivery_slot || "",
                    ).trim();
                    const isExpanded = Boolean(expandedOrderIds[orderKey]);
                    const isDownloading = downloadingInvoiceKey === (ord.id || ord.number);

                    return (
                      <article
                        key={orderKey}
                        style={{
                          backgroundColor: palette.surface,
                          borderColor: palette.border,
                          animationDelay: `${Math.min(idx * 45, 200)}ms`,
                        }}
                        className="sf-card-stagger rounded-2xl border p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:shadow-sm space-y-3"
                      >
                        {/* Row 1: Compact Status Pill + Order Total */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span
                              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                              style={{
                                backgroundColor: palette.primarySoft,
                                color: palette.primary,
                              }}
                            >
                              <span className="size-1.5 rounded-full bg-current animate-pulse" />
                              <span>{ordMeta.shortLabel}</span>
                            </span>

                            {etaLabel ? (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-medium"
                                style={{ color: palette.muted }}
                              >
                                <Clock size={11} className="shrink-0 opacity-75" />
                                <span className="truncate">{etaLabel}</span>
                              </span>
                            ) : null}

                            {ord?.delivery_otp ? (
                              <span
                                className="inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold tracking-[0.04em]"
                                style={{
                                  backgroundColor: palette.successSoft,
                                  color: palette.success,
                                }}
                              >
                                OTP {ord.delivery_otp}
                              </span>
                            ) : null}
                          </div>

                          <span
                            className="shrink-0 text-[16px] font-extrabold leading-tight tabular-nums"
                            style={{ color: palette.text }}
                          >
                            {formatPrice(Number(ord?.total_paise || 0))}
                          </span>
                        </div>

                        {/* Row 2: Slim 4-Segment Progress Bar + Order Ref */}
                        <div className="space-y-1.5">
                          <div
                            className="grid grid-cols-4 gap-1.5"
                            role="progressbar"
                            aria-valuemin={1}
                            aria-valuemax={4}
                            aria-valuenow={stageIdx + 1}
                            aria-label={`Order status: ${PROGRESS_STAGES[stageIdx]?.label || ordMeta.shortLabel}`}
                          >
                            {PROGRESS_STAGES.map((stage, idxStage) => {
                              const active = idxStage <= stageIdx;
                              return (
                                <span
                                  key={stage.key}
                                  className="h-1.5 rounded-full transition-colors duration-300"
                                  style={{
                                    backgroundColor: active ? palette.primary : palette.border,
                                  }}
                                />
                              );
                            })}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="truncate font-medium" style={{ color: palette.muted }}>
                              <span className="font-mono font-semibold" style={{ color: palette.text }}>
                                #{ord.number}
                              </span>{" "}
                              · {formatOrderDate(ord.created_at)}
                            </span>

                            {ord?.delivery_staff_name ? (
                              <span
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                                style={{
                                  backgroundColor: palette.surfaceAlt,
                                  color: palette.text,
                                }}
                              >
                                <Bike size={11} style={{ color: palette.primary }} />
                                <span className="truncate max-w-[140px]">
                                  {ord.delivery_staff_name}
                                  {ordVehicle ? ` · ${ordVehicle}` : ""}
                                </span>
                              </span>
                            ) : (
                              <span
                                className="text-[10.5px] font-semibold uppercase tracking-[0.04em]"
                                style={{ color: palette.primary }}
                              >
                                {PROGRESS_STAGES[stageIdx]?.label || ordMeta.shortLabel}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Row 3: Compact Item Thumbnails & Summary */}
                        {renderThumbStrip(ord)}

                        {/* Expandable Breakdown */}
                        {isExpanded ? renderOrderBreakdown(ord) : null}

                        {/* Row 4: Clean Single-Line Action Bar */}
                        <div
                          className="flex items-center gap-2 border-t pt-3"
                          style={{ borderColor: palette.border }}
                        >
                          <Link
                            href={buildTrackHref(ord)}
                            style={{
                              backgroundColor: palette.primary,
                              color: palette.primaryInk,
                            }}
                            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-xs font-bold transition hover:opacity-95 active:scale-[0.97]"
                          >
                            <Navigation size={13} />
                            <span>Track Order</span>
                          </Link>

                          <button
                            type="button"
                            disabled={isDownloading}
                            onClick={() =>
                              onDownloadInvoicePdf(ord.id || ord.number, ord.number, {
                                token: ord.tracking_token,
                                phone: ord.customer_phone || customerPhone,
                              })
                            }
                            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition hover:opacity-85 active:scale-[0.97] disabled:opacity-60 cursor-pointer"
                            style={{
                              backgroundColor: palette.surface,
                              borderColor: palette.border,
                              color: palette.text,
                            }}
                          >
                            {isDownloading ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Download size={13} />
                            )}
                            <span>Invoice</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              onPrintReceipt({
                                ...ord,
                                customer_name: ord.customer_name || customerName || "Customer",
                                customer_phone: ord.customer_phone || customerPhone || null,
                                customer_email: ord.customer_email || customerEmail || null,
                                customer_gstin:
                                  ord.customer_gstin ||
                                  ord.buyer_gstin ||
                                  ord.gstin ||
                                  customerGstin ||
                                  null,
                              })
                            }
                            aria-label="Print receipt"
                            title="Print receipt"
                            className="grid size-9 shrink-0 place-items-center rounded-xl border transition hover:opacity-85 active:scale-95 cursor-pointer"
                            style={{
                              backgroundColor: palette.surface,
                              borderColor: palette.border,
                              color: palette.text,
                            }}
                          >
                            <Printer size={13.5} />
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleExpanded(orderKey)}
                            aria-label={isExpanded ? "Hide order details" : "Show order details"}
                            title={isExpanded ? "Hide details" : "Bill & items"}
                            className="ml-auto inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2 text-xs font-semibold transition hover:opacity-80 cursor-pointer"
                            style={{ color: palette.muted }}
                          >
                            <span className="hidden sm:inline">
                              {isExpanded ? "Less" : "Details"}
                            </span>
                            <ChevronDown
                              size={15}
                              className={`transition-transform duration-200 ${
                                isExpanded ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                        </div>

                        {/* Cancellable Unpaid Order Control (inline custom confirmation bar) */}
                        {renderInlineCancelControl(ord)}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}

            {/* ============================================================ */}
            {/* PAST ORDERS CARDS (1-COL MOBILE / 2-COL DESKTOP GRID)        */}
            {/* ============================================================ */}
            {pastGridOrders.length > 0 ? (
              <section className="space-y-3.5">
                {activeTab === "all" && activeSpotlightOrders.length > 0 ? (
                  <h2
                    className="text-xs font-extrabold uppercase tracking-[0.09em]"
                    style={{ color: palette.muted }}
                  >
                    Past Orders ({pastGridOrders.length})
                  </h2>
                ) : null}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                  {pastGridOrders.map((ord, idx) => {
                    const orderKey = String(ord?.id || ord?.number || idx);
                    const ordMeta = getOrderStatusMeta(ord?.status);
                    const ordReturns = mergeOrderReturns(ord, customerReturns);
                    const canReturnOrder = canOrderRequestReturn(
                      ord,
                      returnPolicy,
                      customerReturns,
                    );
                    const isExpanded = Boolean(expandedOrderIds[orderKey]);
                    const isDownloading = downloadingInvoiceKey === (ord.id || ord.number);
                    const isDelivered = isDeliveredStatus(ord?.status);
                    const isCancelled = isCancelledStatus(ord?.status);

                    return (
                      <article
                        key={orderKey}
                        style={{
                          backgroundColor: palette.surface,
                          borderColor: palette.border,
                          animationDelay: `${Math.min(idx * 45, 240)}ms`,
                        }}
                        className="sf-card-stagger rounded-2xl border p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:shadow-sm space-y-3"
                      >
                        {/* Row 1: Compact Status Pill + Order Ref & Date + Bold Total */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isDelivered ? (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                    darkMode
                                      ? "bg-emerald-950/60 text-emerald-300"
                                      : "bg-emerald-50 text-emerald-700"
                                  }`}
                                >
                                  <CheckCircle2 size={11.5} />
                                  <span>{ordMeta.shortLabel}</span>
                                </span>
                              ) : isCancelled ? (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                    darkMode
                                      ? "bg-rose-950/60 text-rose-300"
                                      : "bg-rose-50 text-rose-700"
                                  }`}
                                >
                                  <XCircle size={11.5} />
                                  <span>{ordMeta.shortLabel}</span>
                                </span>
                              ) : (
                                <span
                                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${ordMeta.badgeClass}`}
                                >
                                  {ordMeta.shortLabel}
                                </span>
                              )}

                              <span className="text-[11px] font-medium" style={{ color: palette.muted }}>
                                {formatPaymentMethodLabel(ord?.payment_method)}
                              </span>
                            </div>

                            <p
                              className="text-[11px] font-medium truncate"
                              style={{ color: palette.muted }}
                            >
                              <span className="font-mono font-semibold" style={{ color: palette.text }}>
                                #{ord.number}
                              </span>{" "}
                              · {formatOrderDate(ord?.created_at)}
                            </p>
                          </div>

                          <div className="text-right shrink-0">
                            <div
                              className="text-[16px] font-extrabold leading-tight tabular-nums"
                              style={{ color: palette.text }}
                            >
                              {formatPrice(Number(ord?.total_paise || 0))}
                            </div>
                            {Number(ord?.refunded_paise || 0) > 0 ? (
                              <span className="text-[10.5px] font-bold text-emerald-600 dark:text-emerald-400">
                                Refunded {formatPrice(Number(ord.refunded_paise))}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {/* Live Return / RMA Pills */}
                        {returnsEnabled && ordReturns.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {ordReturns.map((r) => {
                              const meta = getReturnStatusMeta(r.status, darkMode);
                              const code = r.rma_number || r.return_number || "Return";
                              const isRefunded = ["refunded", "closed", "completed"].includes(
                                String(r.status || "").toLowerCase(),
                              );
                              return (
                                <button
                                  key={r.id}
                                  type="button"
                                  onClick={() => onViewReturn(r.id)}
                                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold transition hover:opacity-90 active:scale-95 cursor-pointer"
                                  style={{
                                    backgroundColor: meta.bg,
                                    borderColor: meta.border,
                                    color: meta.text,
                                  }}
                                >
                                  <RotateCcw size={10.5} />
                                  <span>
                                    {code} · {meta.label}
                                    {isRefunded && r.refund_amount_paise > 0
                                      ? ` (${formatPrice(r.refund_amount_paise)})`
                                      : ""}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ) : null}

                        {/* Item Thumbnails & Summary */}
                        {renderThumbStrip(ord)}

                        {/* Expandable Order Breakdown */}
                        {isExpanded ? renderOrderBreakdown(ord) : null}

                        {/* Interactive Inline Delivery Rating (Delivered Orders Only) */}
                        {renderDeliveryRatingBlock(ord)}

                        {/* Clean Single-Line Action Bar */}
                        <div
                          className="flex flex-wrap items-center gap-2 border-t pt-3"
                          style={{ borderColor: palette.border }}
                        >
                          <button
                            type="button"
                            onClick={() => onReorder(ord)}
                            style={{
                              backgroundColor: palette.primarySoft,
                              color: palette.primary,
                            }}
                            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold transition hover:opacity-90 active:scale-[0.97] cursor-pointer"
                          >
                            <RefreshCw size={12.5} />
                            <span>Reorder</span>
                          </button>

                          <button
                            type="button"
                            disabled={isDownloading}
                            onClick={() =>
                              onDownloadInvoicePdf(ord.id || ord.number, ord.number, {
                                token: ord.tracking_token,
                                phone: ord.customer_phone || customerPhone,
                              })
                            }
                            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition hover:opacity-85 active:scale-[0.97] disabled:opacity-60 cursor-pointer"
                            style={{
                              backgroundColor: palette.surface,
                              borderColor: palette.border,
                              color: palette.text,
                            }}
                          >
                            {isDownloading ? (
                              <Loader2 size={12.5} className="animate-spin" />
                            ) : (
                              <Download size={12.5} />
                            )}
                            <span>Invoice</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              onPrintReceipt({
                                ...ord,
                                customer_name: ord.customer_name || customerName || "Customer",
                                customer_phone: ord.customer_phone || customerPhone || null,
                                customer_email: ord.customer_email || customerEmail || null,
                                customer_gstin:
                                  ord.customer_gstin ||
                                  ord.buyer_gstin ||
                                  ord.gstin ||
                                  customerGstin ||
                                  null,
                              })
                            }
                            aria-label="Print receipt"
                            title="Print receipt"
                            className="grid size-9 shrink-0 place-items-center rounded-xl border transition hover:opacity-85 active:scale-95 cursor-pointer"
                            style={{
                              backgroundColor: palette.surface,
                              borderColor: palette.border,
                              color: palette.text,
                            }}
                          >
                            <Printer size={13.5} />
                          </button>

                          {canReturnOrder ? (
                            <button
                              type="button"
                              onClick={() => onRequestReturn(ord)}
                              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition hover:opacity-85 active:scale-[0.97] cursor-pointer"
                              style={{
                                backgroundColor: palette.surface,
                                borderColor: palette.border,
                                color: palette.text,
                              }}
                            >
                              <RotateCcw size={12.5} />
                              <span>Return</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => toggleExpanded(orderKey)}
                            aria-label={isExpanded ? "Hide order details" : "Show order details"}
                            title={isExpanded ? "Hide details" : "Bill & items"}
                            className="ml-auto inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2 text-xs font-semibold transition hover:opacity-80 cursor-pointer"
                            style={{ color: palette.muted }}
                          >
                            <span className="hidden sm:inline">
                              {isExpanded ? "Less" : "Details"}
                            </span>
                            <ChevronDown
                              size={15}
                              className={`transition-transform duration-200 ${
                                isExpanded ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                        </div>

                        {renderInlineCancelControl(ord)}
                      </article>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </>
        )}
      </main>
    </div>
  );
}
