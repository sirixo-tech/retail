"use client";

import { ArrowRight, CheckCircle2, KeyRound, Phone } from "lucide-react";
import { useState, type FormEvent } from "react";

interface PortalOtpLoginBoxProps {
  portal: "franchise" | "supplier" | "customer" | "driver";
  storeSlug?: string;
  accentClass?: string;
  onAuthenticated: (payload: {
    token: string;
    portal: string;
    account?: Record<string, unknown>;
    supplier_id?: string;
  }) => void;
}

export function PortalOtpLoginBox({
  portal,
  storeSlug,
  accentClass = "bg-accent-btn hover:opacity-95 text-accent-ink",
  onAuthenticated,
}: PortalOtpLoginBoxProps) {
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"request" | "verify">("request");
  const [masked, setMasked] = useState("");
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRequest(e: FormEvent) {
    e.preventDefault();
    const cleaned = phone.trim();
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length < 10) {
      setError("Enter a valid 10-digit registered mobile number.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/public/portals/otp/request", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          portal,
          identifier: cleaned,
          phone: cleaned,
          store_slug: storeSlug || undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message || body?.message || "Could not send SMS verification code.");
        return;
      }
      setMasked(body?.data?.masked_identifier || body?.data?.masked_phone || cleaned);
      setDevOtpHint(body?.data?.dev_otp || null);
      setStep("verify");
    } catch {
      setError("Network error while requesting OTP.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    const cleaned = phone.trim();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/public/portals/otp/verify", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          portal,
          identifier: cleaned,
          phone: cleaned,
          otp: otp.trim(),
          store_slug: storeSlug || undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message || body?.message || "Invalid verification code.");
        return;
      }
      if (body?.data?.token) {
        onAuthenticated(body.data);
      }
    } catch {
      setError("Network error while verifying OTP.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      {step === "request" ? (
        <form onSubmit={handleRequest} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-ink">
              Registered Mobile Number
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">
                <Phone className="size-4" />
              </span>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="9876543210"
                className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-10 pr-3.5 text-sm text-ink placeholder:text-muted outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15 cursor-text"
              />
            </div>
            <p className="mt-1.5 text-[11px] text-muted">
              We&apos;ll send a 6-digit SMS OTP to your registered mobile number.
            </p>
          </div>
          <button
            type="submit"
            disabled={busy}
            className={`inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${accentClass}`}
          >
            {busy ? "Sending OTP..." : "Send 6-Digit SMS OTP"}
            <ArrowRight className="size-4" />
          </button>
        </form>
      ) : (
        <form onSubmit={handleVerify} className="space-y-3.5">
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
              SMS OTP sent to {masked}
            </span>
            <button
              type="button"
              onClick={() => {
                setStep("request");
                setOtp("");
                setError(null);
              }}
              className="font-semibold underline cursor-pointer"
            >
              Change
            </button>
          </div>
          {devOtpHint && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
              Local Dev OTP: <strong className="font-mono tracking-wider">{devOtpHint}</strong>
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-ink">
              Enter 6-Digit Verification Code
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={otp}
                onChange={(e) => {
                  setOtp(e.target.value.replace(/\D/g, "").slice(0, 6));
                  if (error) setError(null);
                }}
                placeholder="000000"
                className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-10 pr-3.5 font-mono text-base tracking-[0.25em] text-ink placeholder:text-muted outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15 cursor-text"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy || otp.trim().length < 6}
            className={`inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white shadow-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${accentClass}`}
          >
            {busy ? "Verifying..." : "Verify & Sign In"}
            <ArrowRight className="size-4" />
          </button>
        </form>
      )}
    </div>
  );
}
