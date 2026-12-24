"use client";

import {
  BellOff,
  Calendar,
  CalendarOff,
  CheckCircle2,
  Clock,
  Loader2,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Repeat,
  Trash2,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelStoreSubscription,
  fetchGlobalShopperSubscriptions,
  fetchStoreSubscriptions,
  formatPaise,
  pauseStoreSubscription,
  resumeStoreSubscription,
  skipStoreSubscriptionDate,
  SUBSCRIPTION_FREQUENCY_LABELS,
  updateStoreSubscription,
  type StorefrontSubscription,
  type SubscriptionFrequency,
  type ThemePalette,
} from "../lib/storefront-client";
import type { StorefrontCurrencyMeta } from "../lib/storefront-i18n";
import { WalletTopupStrip } from "./wallet-topup-strip";

export interface MySubscriptionsPanelProps {
  storeSlug: string;
  palette: ThemePalette;
  currency?: string | Partial<StorefrontCurrencyMeta>;
  walletBalancePaise?: number;
  onWalletBalanceChange?: (newBalancePaise: number) => void;
  showWalletTopup?: boolean;
  compact?: boolean;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function getTomorrowIsoDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getDatePlusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function MySubscriptionsPanel({
  storeSlug,
  palette,
  currency = "₹",
  walletBalancePaise = 0,
  onWalletBalanceChange,
  showWalletTopup = true,
  compact = false,
}: MySubscriptionsPanelProps) {
  const [subscriptions, setSubscriptions] = useState<StorefrontSubscription[]>([]);
  const [localWalletPaise, setLocalWalletPaise] = useState<number>(walletBalancePaise);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pauseFormId, setPauseFormId] = useState<string | null>(null);
  const [pauseFrom, setPauseFrom] = useState<string>(getTomorrowIsoDate);
  const [pauseUntil, setPauseUntil] = useState<string>(() => getDatePlusDays(7));
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [showTopupBox, setShowTopupBox] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const onWalletBalanceChangeRef = useRef(onWalletBalanceChange);
  onWalletBalanceChangeRef.current = onWalletBalanceChange;

  useEffect(() => {
    setLocalWalletPaise(walletBalancePaise);
  }, [walletBalancePaise]);

  const loadSubscriptions = useCallback(async () => {
    setLoading(true);
    try {
      if (storeSlug.trim()) {
        const res = await fetchStoreSubscriptions(storeSlug);
        if (res) {
          setSubscriptions(res.subscriptions);
          setLocalWalletPaise(res.wallet_balance_paise);
          onWalletBalanceChangeRef.current?.(res.wallet_balance_paise);
          return;
        }
      }
      const globalSubs = await fetchGlobalShopperSubscriptions();
      setSubscriptions(globalSubs);
    } finally {
      setLoading(false);
    }
  }, [storeSlug]);

  useEffect(() => {
    void loadSubscriptions();
  }, [loadSubscriptions]);

  const tomorrowIso = getTomorrowIsoDate();

  const resolveSlugForSub = (sub: StorefrontSubscription) =>
    (sub.store_slug?.trim() || storeSlug.trim());

  const handleSkipTomorrow = async (sub: StorefrontSubscription) => {
    const targetSlug = resolveSlugForSub(sub);
    if (!targetSlug) return;
    setBusyId(sub.id);
    setNotice(null);
    try {
      await skipStoreSubscriptionDate(targetSlug, sub.id, tomorrowIso, "Skipped via Storefront");
      setNotice({ ok: true, text: `Skipped tomorrow's delivery (${tomorrowIso}) for ${sub.item_name || "item"}.` });
      await loadSubscriptions();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "Could not skip tomorrow." });
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateQty = async (sub: StorefrontSubscription, nextQty: number) => {
    const targetSlug = resolveSlugForSub(sub);
    if (!targetSlug || nextQty < 1 || nextQty > 20) return;
    setBusyId(sub.id);
    setNotice(null);
    try {
      const updated = await updateStoreSubscription(targetSlug, sub.id, { qty: nextQty });
      setSubscriptions((prev) =>
        prev.map((row) => (row.id === sub.id ? { ...row, qty: updated.qty } : row)),
      );
      setNotice({ ok: true, text: `Updated quantity to ${updated.qty}× for ${sub.item_name || "subscription"}.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "Could not update quantity." });
    } finally {
      setBusyId(null);
    }
  };

  const handlePause = async (sub: StorefrontSubscription) => {
    const targetSlug = resolveSlugForSub(sub);
    if (!targetSlug) return;
    setBusyId(sub.id);
    setNotice(null);
    try {
      const updated = await pauseStoreSubscription(targetSlug, sub.id, {
        paused_from: pauseFrom || tomorrowIso,
        paused_until: pauseUntil || undefined,
      });
      setSubscriptions((prev) =>
        prev.map((row) => (row.id === sub.id ? { ...row, ...updated } : row)),
      );
      setPauseFormId(null);
      setNotice({
        ok: true,
        text: `Paused ${sub.item_name || "subscription"}${pauseUntil ? ` until ${pauseUntil}` : ""}.`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "Could not pause subscription." });
    } finally {
      setBusyId(null);
    }
  };

  const handleResume = async (sub: StorefrontSubscription) => {
    const targetSlug = resolveSlugForSub(sub);
    if (!targetSlug) return;
    setBusyId(sub.id);
    setNotice(null);
    try {
      const updated = await resumeStoreSubscription(targetSlug, sub.id);
      setSubscriptions((prev) =>
        prev.map((row) => (row.id === sub.id ? { ...row, ...updated } : row)),
      );
      setNotice({ ok: true, text: `Resumed ${sub.item_name || "subscription"}!` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "Could not resume subscription." });
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (sub: StorefrontSubscription) => {
    const targetSlug = resolveSlugForSub(sub);
    if (!targetSlug) return;
    setBusyId(sub.id);
    setNotice(null);
    try {
      await cancelStoreSubscription(targetSlug, sub.id);
      setSubscriptions((prev) =>
        prev.map((row) => (row.id === sub.id ? { ...row, status: "cancelled" } : row)),
      );
      setConfirmCancelId(null);
      setNotice({ ok: true, text: `Cancelled subscription for ${sub.item_name || "item"}.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : "Could not cancel subscription." });
    } finally {
      setBusyId(null);
    }
  };

  const activeOrPausedCount = subscriptions.filter((s) => s.status !== "cancelled").length;

  return (
    <div className="space-y-3.5">
      {/* Header + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Repeat className="size-4" style={{ color: palette.primary }} />
          <h3 className="text-sm font-extrabold tracking-tight" style={{ color: palette.text }}>
            My Subscriptions
          </h3>
          {activeOrPausedCount > 0 ? (
            <span
              className="rounded-full px-2 py-0.5 text-[10.5px] font-bold"
              style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
            >
              {activeOrPausedCount} active
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void loadSubscriptions()}
          className="inline-flex items-center gap-1 text-[11.5px] font-bold hover:underline cursor-pointer"
          style={{ color: palette.primary }}
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Wallet Auto-Debit Balance Strip + 1-Tap Top-Up Toggle */}
      {showWalletTopup && storeSlug ? (
        <div className="space-y-2.5">
          <div
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-3"
            style={{
              backgroundColor: palette.primarySoft,
              borderColor: palette.primary,
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Wallet className="size-4.5 shrink-0" style={{ color: palette.primary }} />
              <div className="min-w-0">
                <div className="text-[10.5px] font-bold uppercase tracking-wide" style={{ color: palette.primary }}>
                  Subscription Auto-Debit Wallet
                </div>
                <div className="font-mono text-base font-extrabold" style={{ color: palette.text }}>
                  {formatPaise(localWalletPaise, currency)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowTopupBox((v) => !v)}
              className="h-8.5 rounded-xl px-3.5 text-xs font-extrabold shadow-2xs transition hover:opacity-95 cursor-pointer"
              style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
            >
              {showTopupBox ? "Hide Top-Up" : "+ Add Money"}
            </button>
          </div>

          {showTopupBox ? (
            <WalletTopupStrip
              storeSlug={storeSlug}
              palette={palette}
              currency={currency}
              compact={compact}
              onBalanceUpdated={(newBal) => {
                setLocalWalletPaise(newBal);
                onWalletBalanceChange?.(newBal);
              }}
            />
          ) : null}
        </div>
      ) : null}

      {/* Inline Status Notice */}
      {notice ? (
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold"
          style={
            notice.ok
              ? {
                  backgroundColor: palette.successSoft,
                  borderColor: palette.success,
                  color: palette.success,
                }
              : {
                  backgroundColor: palette.isDark ? "#2A1014" : "#FFF1F2",
                  borderColor: palette.isDark ? "#7F1D1D" : "#FECDD3",
                  color: palette.isDark ? "#FDA4AF" : "#BE123C",
                }
          }
        >
          {notice.ok ? <CheckCircle2 className="size-4 shrink-0" /> : null}
          <span>{notice.text}</span>
        </div>
      ) : null}

      {/* Subscription Cards */}
      {loading && subscriptions.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs" style={{ color: palette.muted }}>
          <Loader2 className="size-4 animate-spin" />
          <span>Loading your recurring deliveries…</span>
        </div>
      ) : subscriptions.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed p-6 text-center space-y-1.5"
          style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
        >
          <Repeat className="mx-auto size-6 opacity-45" style={{ color: palette.muted }} />
          <div className="text-xs font-bold" style={{ color: palette.text }}>
            No active daily subscriptions yet
          </div>
          <p className="text-[11px]" style={{ color: palette.muted }}>
            Look for the &ldquo;Subscribe &amp; Save&rdquo; button on milk, bread, eggs &amp; daily essentials to schedule morning doorstep drops.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {subscriptions.map((sub) => {
            const isBusy = busyId === sub.id;
            const isActive = sub.status === "active";
            const isPaused = sub.status === "paused";
            const isCancelled = sub.status === "cancelled";
            const skips = Array.isArray(sub.upcoming_skips) ? sub.upcoming_skips : [];
            const skippedTomorrow = skips.some((sk) => sk.skip_date === tomorrowIso);
            const freqLabel =
              SUBSCRIPTION_FREQUENCY_LABELS[sub.frequency as SubscriptionFrequency] || sub.frequency;
            const customDayNames =
              sub.frequency === "custom_days" && Array.isArray(sub.custom_days)
                ? sub.custom_days.map((d) => DAY_NAMES[d] || "").filter(Boolean).join(", ")
                : "";
            const discPct =
              sub.discount_bps > 0
                ? +(sub.discount_bps / 100).toFixed(sub.discount_bps % 100 === 0 ? 0 : 1)
                : 0;
            const unitPaise = sub.unit_price_snapshot_paise ?? 0;
            const discountedUnitPaise =
              sub.discount_bps > 0
                ? Math.round((unitPaise * (10000 - Math.min(10000, sub.discount_bps))) / 10000)
                : unitPaise;

            return (
              <div
                key={sub.id}
                className="rounded-2xl border p-3.5 sm:p-4 space-y-3"
                style={{
                  backgroundColor: palette.canvas,
                  borderColor: isActive ? palette.border : palette.border,
                  opacity: isCancelled ? 0.65 : 1,
                }}
              >
                {/* Top Row: Item + Status Pill */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13.5px] font-extrabold leading-snug" style={{ color: palette.text }}>
                        {sub.item_name || sub.item_sku || "Subscribed Item"}
                      </span>
                      {discPct > 0 ? (
                        <span
                          className="rounded-md px-1.5 py-0.5 text-[10px] font-extrabold"
                          style={{ backgroundColor: palette.successSoft, color: palette.success }}
                        >
                          {discPct}% OFF
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]" style={{ color: palette.muted }}>
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Repeat className="size-3" style={{ color: palette.primary }} />
                        <span>{customDayNames ? `${freqLabel} (${customDayNames})` : freqLabel}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-3" />
                        <span>{sub.delivery_slot}</span>
                      </span>
                      {sub.no_ring_doorstep_drop ? (
                        <span className="inline-flex items-center gap-1">
                          <BellOff className="size-3" />
                          <span>No-Ring Drop</span>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <span
                    className="shrink-0 rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide"
                    style={
                      isActive
                        ? {
                            backgroundColor: palette.successSoft,
                            borderColor: palette.success,
                            color: palette.success,
                          }
                        : isPaused
                          ? {
                              backgroundColor: palette.isDark ? "#2D210B" : "#FEF3C7",
                              borderColor: palette.isDark ? "#5C4212" : "#FDE68A",
                              color: palette.isDark ? "#FCD34D" : "#92400E",
                            }
                          : {
                              backgroundColor: palette.surfaceAlt,
                              borderColor: palette.border,
                              color: palette.muted,
                            }
                    }
                  >
                    {sub.status}
                  </span>
                </div>

                {/* Delivery Schedule + Price + Qty Stepper */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-xs"
                  style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                >
                  <div className="space-y-0.5">
                    {isPaused ? (
                      <div className="text-[11.5px] font-bold" style={{ color: palette.isDark ? "#FCD34D" : "#92400E" }}>
                        Paused {sub.paused_from ? `from ${sub.paused_from}` : ""}
                        {sub.paused_until ? ` until ${sub.paused_until}` : ""}
                      </div>
                    ) : sub.next_delivery_date && isActive ? (
                      <div className="flex items-center gap-1 text-[11.5px] font-bold" style={{ color: palette.text }}>
                        <Calendar className="size-3.5" style={{ color: palette.primary }} />
                        <span>Next drop: {sub.next_delivery_date}</span>
                      </div>
                    ) : null}
                    {unitPaise > 0 ? (
                      <div className="text-[11px] font-semibold tabular-nums" style={{ color: palette.muted }}>
                        {formatPaise(discountedUnitPaise * sub.qty, currency)} / delivery ({formatPaise(discountedUnitPaise, currency)} ea)
                      </div>
                    ) : null}
                  </div>

                  {/* Qty Stepper (for active or paused subscriptions) */}
                  {!isCancelled ? (
                    <div
                      className="inline-flex h-8 items-center gap-1 rounded-lg border px-1"
                      style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                    >
                      <button
                        type="button"
                        disabled={isBusy || sub.qty <= 1}
                        onClick={() => void handleUpdateQty(sub, Math.max(1, sub.qty - 1))}
                        aria-label="Decrease quantity"
                        className="grid size-6 place-items-center rounded-md disabled:opacity-35 cursor-pointer"
                        style={{ color: palette.text }}
                      >
                        <Minus className="size-3" />
                      </button>
                      <span className="min-w-[24px] text-center text-xs font-extrabold tabular-nums">
                        {sub.qty}
                      </span>
                      <button
                        type="button"
                        disabled={isBusy || sub.qty >= 20}
                        onClick={() => void handleUpdateQty(sub, Math.min(20, sub.qty + 1))}
                        aria-label="Increase quantity"
                        className="grid size-6 place-items-center rounded-md disabled:opacity-35 cursor-pointer"
                        style={{ color: palette.primary }}
                      >
                        <Plus className="size-3" />
                      </button>
                    </div>
                  ) : null}
                </div>

                {/* Upcoming Skipped Dates Chips */}
                {skips.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    <span className="font-bold" style={{ color: palette.muted }}>
                      Skipped dates:
                    </span>
                    {skips.map((sk) => (
                      <span
                        key={sk.skip_date}
                        className="rounded-full border px-2 py-0.5 font-mono font-bold"
                        style={{
                          borderColor: palette.border,
                          backgroundColor: palette.surface,
                          color: palette.muted,
                        }}
                      >
                        {sk.skip_date}
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* Action Buttons */}
                {!isCancelled ? (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {isActive ? (
                      <button
                        type="button"
                        disabled={isBusy || skippedTomorrow}
                        onClick={() => void handleSkipTomorrow(sub)}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border px-3 text-[11.5px] font-bold transition hover:opacity-90 disabled:opacity-55 cursor-pointer"
                        style={{
                          borderColor: skippedTomorrow ? palette.border : palette.primary,
                          backgroundColor: skippedTomorrow ? palette.surfaceAlt : palette.primarySoft,
                          color: skippedTomorrow ? palette.muted : palette.primary,
                        }}
                      >
                        {isBusy ? <Loader2 className="size-3.5 animate-spin" /> : <CalendarOff className="size-3.5" />}
                        <span>{skippedTomorrow ? "Tomorrow Skipped" : "Skip Tomorrow"}</span>
                      </button>
                    ) : null}

                    {isActive ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setPauseFormId((cur) => (cur === sub.id ? null : sub.id));
                          setPauseFrom(tomorrowIso);
                          setPauseUntil(getDatePlusDays(7));
                        }}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border px-3 text-[11.5px] font-bold transition hover:opacity-90 cursor-pointer"
                        style={{
                          borderColor: palette.border,
                          backgroundColor: palette.surface,
                          color: palette.text,
                        }}
                      >
                        <PauseCircle className="size-3.5" />
                        <span>Pause / Vacation</span>
                      </button>
                    ) : isPaused ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResume(sub)}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-xl px-3 text-[11.5px] font-bold shadow-2xs transition hover:opacity-95 cursor-pointer"
                        style={{ backgroundColor: palette.success, color: "#fff" }}
                      >
                        {isBusy ? <Loader2 className="size-3.5 animate-spin" /> : <PlayCircle className="size-3.5" />}
                        <span>Resume Delivery</span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmCancelId((cur) => (cur === sub.id ? null : sub.id))}
                      className="ml-auto inline-flex h-8.5 items-center gap-1 rounded-xl border border-rose-200/80 px-2.5 text-[11.5px] font-bold text-rose-600 transition hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <Trash2 className="size-3.5" />
                      <span>Cancel</span>
                    </button>
                  </div>
                ) : null}

                {/* Inline Pause / Vacation Date Range Form */}
                {pauseFormId === sub.id ? (
                  <div
                    className="rounded-xl border p-3 space-y-2.5 text-xs"
                    style={{ backgroundColor: palette.surface, borderColor: palette.primary }}
                  >
                    <div className="font-bold">Set Vacation / Pause Dates</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10.5px] font-semibold mb-1" style={{ color: palette.muted }}>
                          Pause From
                        </label>
                        <input
                          type="date"
                          min={tomorrowIso}
                          value={pauseFrom}
                          onChange={(e) => setPauseFrom(e.target.value)}
                          className="h-8.5 w-full rounded-lg border px-2 text-[11.5px] font-semibold"
                          style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold mb-1" style={{ color: palette.muted }}>
                          Resume After (Optional)
                        </label>
                        <input
                          type="date"
                          min={pauseFrom || tomorrowIso}
                          value={pauseUntil}
                          onChange={(e) => setPauseUntil(e.target.value)}
                          className="h-8.5 w-full rounded-lg border px-2 text-[11.5px] font-semibold"
                          style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPauseFormId(null)}
                        className="h-8 rounded-lg border px-3 text-[11.5px] font-bold cursor-pointer"
                        style={{ borderColor: palette.border, color: palette.muted }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handlePause(sub)}
                        className="h-8 rounded-lg px-3.5 text-[11.5px] font-bold cursor-pointer"
                        style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                      >
                        {isBusy ? "Pausing…" : "Confirm Pause"}
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Inline Cancel Confirmation */}
                {confirmCancelId === sub.id ? (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs"
                    style={{
                      borderColor: palette.isDark ? "#7F1D1D" : "#FECDD3",
                      backgroundColor: palette.isDark ? "#2A1014" : "#FFF1F2",
                    }}
                  >
                    <span className="font-semibold text-rose-700 dark:text-rose-300">
                      Stop all future deliveries for this item?
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmCancelId(null)}
                        className="h-7.5 rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer"
                        style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.text }}
                      >
                        Keep
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleCancel(sub)}
                        className="h-7.5 rounded-lg bg-rose-600 px-3 text-[11px] font-bold text-white cursor-pointer"
                      >
                        {isBusy ? "Cancelling…" : "Yes, Cancel"}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
