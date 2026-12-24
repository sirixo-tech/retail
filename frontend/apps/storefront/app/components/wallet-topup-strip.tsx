"use client";

import { CheckCircle2, Loader2, PlusCircle, ShieldCheck, Wallet } from "lucide-react";
import { useState } from "react";
import {
  formatPaise,
  initiateWalletTopup,
  verifyWalletTopup,
  type ThemePalette,
  type WalletTopupIntent,
} from "../lib/storefront-client";
import type { StorefrontCurrencyMeta } from "../lib/storefront-i18n";

export interface WalletTopupStripProps {
  storeSlug: string;
  palette: ThemePalette;
  currency?: string | Partial<StorefrontCurrencyMeta>;
  onBalanceUpdated?: (newBalancePaise: number, creditedPaise: number) => void;
  compact?: boolean;
}

const PRESET_TOPUP_PAISE = [50000, 100000, 200000] as const;

export function WalletTopupStrip({
  storeSlug,
  palette,
  currency = "₹",
  onBalanceUpdated,
  compact = false,
}: WalletTopupStripProps) {
  const [selectedPaise, setSelectedPaise] = useState<number>(50000);
  const [provider, setProvider] = useState<"upi" | "razorpay">("upi");
  const [initiating, setInitiating] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [pendingIntent, setPendingIntent] = useState<WalletTopupIntent | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const handleStartTopup = async (amountPaise: number) => {
    if (!storeSlug.trim() || initiating || verifying) return;
    setSelectedPaise(amountPaise);
    setInitiating(true);
    setFeedback(null);
    setPendingIntent(null);
    try {
      const intent = await initiateWalletTopup(storeSlug, amountPaise, provider);
      setPendingIntent(intent);
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Could not start wallet top-up.",
      });
    } finally {
      setInitiating(false);
    }
  };

  const handleConfirmVerify = async () => {
    if (!storeSlug.trim() || !pendingIntent || verifying) return;
    setVerifying(true);
    setFeedback(null);
    try {
      const paymentId = `pay_${pendingIntent.provider}_${Date.now().toString(36).toUpperCase()}`;
      const res = await verifyWalletTopup(storeSlug, {
        intent_id: pendingIntent.intent_id,
        gateway_payment_id: paymentId,
      });
      const credited = res.credited_paise ?? pendingIntent.amount_paise;
      setPendingIntent(null);
      setFeedback({
        ok: true,
        text: `${formatPaise(credited, currency)} added to your Store Wallet! New balance: ${formatPaise(res.balance_paise, currency)}.`,
      });
      onBalanceUpdated?.(res.balance_paise, credited);
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "Could not verify wallet top-up.",
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      className={`rounded-2xl border ${compact ? "p-3 space-y-2.5" : "p-4 space-y-3"}`}
      style={{
        backgroundColor: palette.canvas,
        borderColor: palette.border,
        color: palette.text,
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PlusCircle className="size-4 shrink-0" style={{ color: palette.primary }} />
          <div>
            <div className="text-xs font-extrabold">Add Money to Wallet</div>
            <div className="text-[10.5px]" style={{ color: palette.muted }}>
              Instant top-up for auto-debit subscriptions &amp; 1-tap checkout
            </div>
          </div>
        </div>
        <div className="inline-flex rounded-lg border p-0.5 text-[10.5px] font-bold" style={{ borderColor: palette.border, backgroundColor: palette.surface }}>
          {(["upi", "razorpay"] as const).map((p) => {
            const active = provider === p;
            return (
              <button
                key={p}
                type="button"
                onClick={() => setProvider(p)}
                className="rounded-md px-2 py-0.5 uppercase transition cursor-pointer"
                style={
                  active
                    ? { backgroundColor: palette.primary, color: palette.primaryInk }
                    : { color: palette.muted }
                }
              >
                {p}
              </button>
            );
          })}
        </div>
      </div>

      {/* Quick Preset Top-Up Buttons: ₹500, ₹1,000, ₹2,000 */}
      <div className="grid grid-cols-3 gap-2">
        {PRESET_TOPUP_PAISE.map((amtPaise) => {
          const isSelected = selectedPaise === amtPaise;
          return (
            <button
              key={amtPaise}
              type="button"
              disabled={initiating || verifying}
              onClick={() => void handleStartTopup(amtPaise)}
              className="flex h-10 items-center justify-center gap-1 rounded-xl border text-xs font-extrabold tabular-nums transition hover:opacity-90 active:scale-[0.98] disabled:opacity-60 cursor-pointer"
              style={{
                borderColor: isSelected ? palette.primary : palette.border,
                backgroundColor: isSelected ? palette.primarySoft : palette.surface,
                color: isSelected ? palette.primary : palette.text,
              }}
            >
              {initiating && isSelected ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <span>+{formatPaise(amtPaise, currency)}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Pending Verification Confirmation Box */}
      {pendingIntent ? (
        <div
          className="rounded-xl border p-3 space-y-2.5 text-xs"
          style={{
            borderColor: palette.primary,
            backgroundColor: palette.surface,
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-bold">
              <Wallet className="size-3.5" style={{ color: palette.primary }} />
              <span>Confirm {formatPaise(pendingIntent.amount_paise, currency)} Top-Up</span>
            </div>
            <span
              className="rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold"
              style={{ backgroundColor: palette.canvas, color: palette.muted }}
            >
              {pendingIntent.gateway_order_id}
            </span>
          </div>
          <p className="text-[11px]" style={{ color: palette.muted }}>
            Authorise instant credit via {pendingIntent.provider.toUpperCase()} to fund upcoming morning deliveries.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={verifying}
              onClick={() => void handleConfirmVerify()}
              className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-extrabold shadow-2xs transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
            >
              {verifying ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>Verifying...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="size-3.5" />
                  <span>Complete {formatPaise(pendingIntent.amount_paise, currency)} Top-Up</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={verifying}
              onClick={() => setPendingIntent(null)}
              className="h-9 rounded-xl border px-3 text-xs font-bold cursor-pointer"
              style={{ borderColor: palette.border, color: palette.muted }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {/* Feedback Banner */}
      {feedback ? (
        <div
          className="flex items-start gap-2 rounded-xl border px-3 py-2 text-[11.5px] font-semibold"
          style={
            feedback.ok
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
          {feedback.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> : null}
          <span>{feedback.text}</span>
        </div>
      ) : null}
    </div>
  );
}
