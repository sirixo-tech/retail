"use client";

import {
  BellOff,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Minus,
  Plus,
  Repeat,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  createStoreSubscription,
  readActiveStoreSlug,
  readCustomerSession,
  SUBSCRIPTION_FREQUENCY_LABELS,
  SUBSCRIPTION_MORNING_SLOTS,
  type StorefrontAddress,
  type StorefrontSubscription,
  type SubscriptionFrequency,
} from "../lib/storefront-client";

export interface SubscriptionDrawerProduct {
  id: string;
  name: string;
  image?: string | null;
  image_url?: string | null;
  unit_short?: string | null;
  selling_price_paise: number | null;
  subscription_discount_bps?: number | null;
  subscription_frequencies?: string[] | null;
}

export interface SubscriptionDrawerModalProps {
  open: boolean;
  storeSlug?: string;
  product: SubscriptionDrawerProduct;
  brandPrimaryColor: string;
  darkMode?: boolean;
  isSignedIn?: boolean;
  addresses?: StorefrontAddress[];
  formatPrice: (paise: number) => string;
  onRequestSignIn?: () => void;
  onCreated?: (subscription: StorefrontSubscription) => void;
  onClose: () => void;
}

const DEFAULT_FREQUENCIES: SubscriptionFrequency[] = [
  "daily",
  "alternate_days",
  "weekdays",
  "weekends",
  "custom_days",
];

const WEEKDAYS: Array<{ value: number; short: string }> = [
  { value: 1, short: "Mon" },
  { value: 2, short: "Tue" },
  { value: 3, short: "Wed" },
  { value: 4, short: "Thu" },
  { value: 5, short: "Fri" },
  { value: 6, short: "Sat" },
  { value: 0, short: "Sun" },
];

function getTomorrowIsoDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function SubscriptionDrawerModal({
  open,
  storeSlug,
  product,
  brandPrimaryColor,
  darkMode = false,
  isSignedIn,
  addresses = [],
  formatPrice,
  onRequestSignIn,
  onCreated,
  onClose,
}: SubscriptionDrawerModalProps) {
  const effectiveSlug = useMemo(
    () => storeSlug?.trim() || readActiveStoreSlug("").trim(),
    [storeSlug],
  );
  const primary = brandPrimaryColor?.trim() || "#f26b21";

  const availableFrequencies = useMemo<SubscriptionFrequency[]>(() => {
    const raw = Array.isArray(product.subscription_frequencies)
      ? product.subscription_frequencies
      : [];
    const valid = raw.filter((f): f is SubscriptionFrequency =>
      (Object.keys(SUBSCRIPTION_FREQUENCY_LABELS) as string[]).includes(f),
    );
    return valid.length > 0 ? valid : DEFAULT_FREQUENCIES;
  }, [product.subscription_frequencies]);

  const [frequency, setFrequency] = useState<SubscriptionFrequency>(
    availableFrequencies[0] ?? "daily",
  );
  const [customDays, setCustomDays] = useState<number[]>([1, 3, 5]);
  const [qty, setQty] = useState<number>(1);
  const [deliverySlot, setDeliverySlot] = useState<string>(SUBSCRIPTION_MORNING_SLOTS[1]);
  const [startDate, setStartDate] = useState<string>(getTomorrowIsoDate);
  const [noRingDrop, setNoRingDrop] = useState<boolean>(true);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [createdSub, setCreatedSub] = useState<StorefrontSubscription | null>(null);

  const session = readCustomerSession();
  const resolvedAddresses = addresses.length > 0 ? addresses : session?.addresses ?? [];
  const hasCustomerSession = Boolean(isSignedIn || session?.token);

  useEffect(() => {
    if (!open) return;
    setFrequency(availableFrequencies[0] ?? "daily");
    setQty(1);
    setDeliverySlot(SUBSCRIPTION_MORNING_SLOTS[1]);
    setStartDate(getTomorrowIsoDate());
    setNoRingDrop(true);
    setError(null);
    setCreatedSub(null);
    const def = resolvedAddresses.find((a) => a.is_default) || resolvedAddresses[0];
    setSelectedAddressId(def?.id || "");
  }, [open, product.id, availableFrequencies]);

  if (!open) return null;

  const baseUnitPaise = Math.max(0, Number(product.selling_price_paise ?? 0));
  const discountBps = Math.max(0, Number(product.subscription_discount_bps ?? 0));
  const discountPct = discountBps > 0 ? +(discountBps / 100).toFixed(discountBps % 100 === 0 ? 0 : 1) : 0;
  const subUnitPaise =
    discountBps > 0
      ? Math.max(0, Math.round((baseUnitPaise * (10000 - Math.min(10000, discountBps))) / 10000))
      : baseUnitPaise;
  const perDeliveryPaise = subUnitPaise * qty;
  const thumbUrl = product.image || product.image_url || null;

  const toggleCustomDay = (dayVal: number) => {
    setCustomDays((prev) => {
      if (prev.includes(dayVal)) {
        return prev.length > 1 ? prev.filter((d) => d !== dayVal) : prev;
      }
      return [...prev, dayVal].sort((a, b) => a - b);
    });
  };

  const handleConfirm = async () => {
    if (!effectiveSlug) {
      setError("Store could not be identified. Please reload and try again.");
      return;
    }
    if (!hasCustomerSession) {
      setError("Please sign in to start a morning delivery subscription.");
      onRequestSignIn?.();
      return;
    }
    if (frequency === "custom_days" && customDays.length === 0) {
      setError("Please select at least one delivery day.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const chosenAddr = resolvedAddresses.find((a) => a.id === selectedAddressId) || null;
      const created = await createStoreSubscription(effectiveSlug, {
        store_item_id: product.id,
        qty,
        frequency,
        custom_days: frequency === "custom_days" ? customDays : undefined,
        delivery_slot: deliverySlot,
        no_ring_doorstep_drop: noRingDrop,
        start_date: startDate || getTomorrowIsoDate(),
        address_id: chosenAddr?.id || undefined,
        address_snapshot: chosenAddr
          ? {
              label: chosenAddr.label,
              full_address: chosenAddr.full_address,
              pincode: chosenAddr.pincode,
            }
          : undefined,
        notes: notes.trim() || undefined,
      });
      setCreatedSub(created);
      onCreated?.(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create subscription.");
    } finally {
      setSubmitting(false);
    }
  };

  const panelBg = darkMode ? "bg-[#151923] border-[#2A303C] text-slate-100" : "bg-white border-slate-200 text-slate-900";
  const cardBg = darkMode ? "bg-[#1C212E] border-[#2A303C]" : "bg-slate-50 border-slate-200/80";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const softAccentBg = darkMode
    ? `color-mix(in srgb, ${primary} 20%, #151923)`
    : `color-mix(in srgb, ${primary} 10%, #ffffff)`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Subscribe to ${product.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-[2px]"
    >
      <div
        className={`flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border shadow-2xl ${panelBg}`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between border-b px-5 py-4 shrink-0 ${
            darkMode ? "border-[#2A303C]" : "border-slate-200/80"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-xl"
              style={{ backgroundColor: softAccentBg, color: primary }}
            >
              <Repeat size={17} />
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-extrabold tracking-tight truncate">
                Subscribe &amp; Save
              </h2>
              <p className={`text-[11px] truncate ${mutedText}`}>
                Fresh morning doorstep delivery · Skip or pause anytime
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close subscription drawer"
            className={`grid size-8 shrink-0 place-items-center rounded-xl cursor-pointer transition ${
              darkMode ? "bg-[#1F2430] text-slate-300 hover:text-white" : "bg-slate-100 text-slate-600 hover:text-slate-900"
            }`}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Product Summary Card */}
          <div className={`flex items-center gap-3 rounded-2xl border p-3 ${cardBg}`}>
            {thumbUrl ? (
              <img
                src={thumbUrl}
                alt={product.name}
                className="size-13 shrink-0 rounded-xl object-contain bg-white p-1 border border-slate-200/60"
              />
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-bold leading-snug line-clamp-2">{product.name}</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-1.5">
                <span className="text-[14px] font-extrabold tabular-nums" style={{ color: primary }}>
                  {formatPrice(subUnitPaise)}
                </span>
                {discountBps > 0 && baseUnitPaise > subUnitPaise ? (
                  <>
                    <span className="text-[11.5px] line-through opacity-60 tabular-nums">
                      {formatPrice(baseUnitPaise)}
                    </span>
                    <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400">
                      Save {discountPct}%
                    </span>
                  </>
                ) : null}
                {product.unit_short ? (
                  <span className={`text-[11px] ${mutedText}`}>· {product.unit_short}</span>
                ) : null}
              </div>
            </div>
          </div>

          {createdSub ? (
            <div
              className={`rounded-2xl border p-5 text-center space-y-3 ${
                darkMode
                  ? "border-emerald-800/70 bg-emerald-950/35"
                  : "border-emerald-200 bg-emerald-50/70"
              }`}
            >
              <CheckCircle2 size={36} className="mx-auto text-emerald-500" />
              <div className="space-y-1">
                <h3 className="text-[16px] font-extrabold">Subscription Active!</h3>
                <p className={`text-[12.5px] ${mutedText}`}>
                  {createdSub.qty}× {product.name} scheduled{" "}
                  <strong className={darkMode ? "text-white" : "text-slate-900"}>
                    {SUBSCRIPTION_FREQUENCY_LABELS[createdSub.frequency as SubscriptionFrequency] ||
                      createdSub.frequency}
                  </strong>{" "}
                  ({createdSub.delivery_slot}).
                </p>
                {createdSub.next_delivery_date ? (
                  <div className="pt-1 text-[12px] font-bold text-emerald-600 dark:text-emerald-400">
                    Next Delivery: {createdSub.next_delivery_date}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-col sm:flex-row gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (typeof window !== "undefined") {
                      window.location.href = `/account?store=${encodeURIComponent(effectiveSlug)}#subscriptions`;
                    }
                  }}
                  style={{ backgroundColor: primary }}
                  className="flex-1 h-10 rounded-xl text-[12.5px] font-bold text-white cursor-pointer hover:opacity-95"
                >
                  Manage Subscriptions
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className={`flex-1 h-10 rounded-xl border text-[12.5px] font-bold cursor-pointer ${
                    darkMode
                      ? "border-[#2A303C] bg-[#151923] text-slate-200"
                      : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  Continue Shopping
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Frequency Selector */}
              <div className="space-y-2">
                <label className="flex items-center gap-1.5 text-[12px] font-extrabold">
                  <CalendarClock size={14} style={{ color: primary }} />
                  <span>Delivery Frequency</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {availableFrequencies.map((freq) => {
                    const active = frequency === freq;
                    return (
                      <button
                        key={freq}
                        type="button"
                        onClick={() => setFrequency(freq)}
                        style={
                          active
                            ? {
                                borderColor: primary,
                                backgroundColor: softAccentBg,
                                color: primary,
                              }
                            : undefined
                        }
                        className={`rounded-xl border px-3 py-2 text-left text-[12px] font-bold transition cursor-pointer ${
                          active
                            ? "border-[1.5px]"
                            : darkMode
                              ? "border-[#2A303C] bg-[#1C212E] text-slate-200 hover:border-slate-600"
                              : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                        }`}
                      >
                        {SUBSCRIPTION_FREQUENCY_LABELS[freq]}
                      </button>
                    );
                  })}
                </div>

                {frequency === "custom_days" ? (
                  <div className="pt-1 space-y-1.5">
                    <div className={`text-[11px] font-semibold ${mutedText}`}>
                      Select delivery days
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {WEEKDAYS.map((d) => {
                        const checked = customDays.includes(d.value);
                        return (
                          <button
                            key={d.value}
                            type="button"
                            onClick={() => toggleCustomDay(d.value)}
                            style={
                              checked
                                ? { backgroundColor: primary, borderColor: primary, color: "#fff" }
                                : undefined
                            }
                            className={`h-8 min-w-[42px] rounded-lg border px-2 text-[11.5px] font-bold transition cursor-pointer ${
                              checked
                                ? ""
                                : darkMode
                                  ? "border-[#2A303C] bg-[#1C212E] text-slate-300"
                                  : "border-slate-200 bg-white text-slate-700"
                            }`}
                          >
                            {d.short}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Qty & Start Date Row */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[12px] font-extrabold block">Qty per Delivery</label>
                  <div
                    className={`inline-flex h-10 w-full items-center justify-between rounded-xl border px-2 ${cardBg}`}
                  >
                    <button
                      type="button"
                      disabled={qty <= 1}
                      onClick={() => setQty((q) => Math.max(1, q - 1))}
                      aria-label="Decrease subscription quantity"
                      className="grid size-7 place-items-center rounded-lg transition hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 cursor-pointer"
                    >
                      <Minus size={14} />
                    </button>
                    <span className="text-[14px] font-extrabold tabular-nums">{qty}</span>
                    <button
                      type="button"
                      disabled={qty >= 20}
                      onClick={() => setQty((q) => Math.min(20, q + 1))}
                      aria-label="Increase subscription quantity"
                      style={{ color: primary }}
                      className="grid size-7 place-items-center rounded-lg transition hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-35 cursor-pointer"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-1 text-[12px] font-extrabold">
                    <Calendar size={13} style={{ color: primary }} />
                    <span>Start Date</span>
                  </label>
                  <input
                    type="date"
                    min={getTomorrowIsoDate()}
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className={`h-10 w-full rounded-xl border px-2.5 text-[12px] font-semibold outline-none ${cardBg}`}
                  />
                </div>
              </div>

              {/* Morning Delivery Slot */}
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-[12px] font-extrabold">
                  <Clock size={13.5} style={{ color: primary }} />
                  <span>Morning Delivery Slot</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {SUBSCRIPTION_MORNING_SLOTS.map((slot) => {
                    const active = deliverySlot === slot;
                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => setDeliverySlot(slot)}
                        style={
                          active
                            ? {
                                borderColor: primary,
                                backgroundColor: softAccentBg,
                                color: primary,
                              }
                            : undefined
                        }
                        className={`rounded-xl border px-3 py-2 text-[12px] font-bold tabular-nums transition cursor-pointer ${
                          active
                            ? "border-[1.5px]"
                            : darkMode
                              ? "border-[#2A303C] bg-[#1C212E] text-slate-300"
                              : "border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        {slot} AM
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* No-Ring Doorstep Drop Toggle */}
              <div className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 ${cardBg}`}>
                <div className="flex items-start gap-2.5 min-w-0">
                  <BellOff size={16} style={{ color: primary }} className="mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-bold">No-Ring Doorstep Drop</div>
                    <p className={`text-[11px] leading-snug ${mutedText}`}>
                      Quietly drop at your doorstep without ringing the morning doorbell.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={noRingDrop}
                  onClick={() => setNoRingDrop((v) => !v)}
                  style={{ backgroundColor: noRingDrop ? primary : darkMode ? "#2A303C" : "#CBD5E1" }}
                  className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition"
                >
                  <span
                    className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition ${
                      noRingDrop ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              {/* Saved Address Selector (when signed in with saved addresses) */}
              {resolvedAddresses.length > 0 ? (
                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[12px] font-extrabold">
                    <MapPin size={13.5} style={{ color: primary }} />
                    <span>Delivery Address</span>
                  </label>
                  <select
                    value={selectedAddressId}
                    onChange={(e) => setSelectedAddressId(e.target.value)}
                    className={`h-10 w-full rounded-xl border px-3 text-[12px] font-semibold outline-none ${cardBg}`}
                  >
                    {resolvedAddresses.map((addr) => (
                      <option key={addr.id} value={addr.id}>
                        {addr.label}: {addr.full_address}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {/* Optional Drop Note */}
              <div className="space-y-1">
                <label className={`text-[11.5px] font-bold ${mutedText}`}>
                  Drop-off Note <span className="font-normal opacity-75">(optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={255}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Place inside milk bag on gate hook"
                  className={`h-9 w-full rounded-xl border px-3 text-[12px] outline-none ${cardBg}`}
                />
              </div>

              {error ? (
                <div
                  className={`rounded-xl border px-3 py-2 text-[12px] font-semibold ${
                    darkMode
                      ? "border-rose-800/70 bg-rose-950/50 text-rose-300"
                      : "border-rose-200 bg-rose-50 text-rose-700"
                  }`}
                >
                  {error}
                </div>
              ) : null}
            </>
          )}
        </div>

        {/* Footer CTA */}
        {!createdSub ? (
          <div
            className={`border-t px-5 py-3.5 shrink-0 flex items-center justify-between gap-3 ${
              darkMode ? "border-[#2A303C] bg-[#151923]" : "border-slate-200/80 bg-white"
            }`}
          >
            <div>
              <div className={`text-[10.5px] font-semibold uppercase tracking-wide ${mutedText}`}>
                Per Delivery
              </div>
              <div className="text-[17px] font-extrabold tabular-nums leading-tight">
                {formatPrice(perDeliveryPaise)}
              </div>
            </div>

            {hasCustomerSession ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirm()}
                style={{ backgroundColor: primary }}
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl px-4 text-[13.5px] font-extrabold text-white shadow-sm transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Starting...</span>
                  </>
                ) : (
                  <>
                    <Repeat size={15} />
                    <span>Confirm Subscription</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  if (onRequestSignIn) {
                    onRequestSignIn();
                  } else if (typeof window !== "undefined") {
                    window.location.href = `/account?store=${encodeURIComponent(effectiveSlug)}`;
                  }
                }}
                style={{ backgroundColor: primary }}
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-2xl px-4 text-[13.5px] font-extrabold text-white shadow-sm transition hover:opacity-95 cursor-pointer"
              >
                <span>Sign In to Subscribe</span>
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
