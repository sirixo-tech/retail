"use client";

import { useEffect, useRef, useState } from "react";
import { GoogleSignInButton } from "@selfx/ui";
import {
  ArrowRight,
  MapPin,
  Navigation,
  Phone,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { sendFirebaseOtp, type FirebaseConfirmationResult } from "../../lib/firebase-phone";
import {
  writeCustomerSession,
  type GuestDeliveryDetails,
  type StorefrontAddress,
  type StorefrontCustomer,
  type ThemePalette,
} from "../../lib/storefront-client";

interface StorefrontAuthGateModalProps {
  open: boolean;
  storeSlug: string;
  storeName: string;
  palette: ThemePalette;
  phoneSignInEnabled: boolean;
  guestCheckoutEnabled: boolean;
  initialMode?: "login" | "guest";
  initialGuest?: Partial<GuestDeliveryDetails>;
  onClose: () => void;
  onAuthenticated: (data: {
    token: string;
    customer: StorefrontCustomer;
    addresses: StorefrontAddress[];
  }) => void;
  onGuestReady: (guest: GuestDeliveryDetails) => void;
  onPickGuestMap?: (
    onPicked: (picked: {
      address: string;
      landmark?: string;
      pincode?: string;
      city?: string;
      latitude?: number | null;
      longitude?: number | null;
    }) => void,
  ) => void;
}

/**
 * Compact Auth & Guest Checkout Gate opened cleanly right from Cart
 * (completely eliminates the legacy full-page intermediate form from Reference Image 6).
 */
export function StorefrontAuthGateModal({
  open,
  storeSlug,
  storeName,
  palette,
  phoneSignInEnabled,
  guestCheckoutEnabled,
  initialMode = "login",
  initialGuest,
  onClose,
  onAuthenticated,
  onGuestReady,
  onPickGuestMap,
}: StorefrontAuthGateModalProps) {
  const [mode, setMode] = useState<"login" | "guest">(
    !phoneSignInEnabled && guestCheckoutEnabled ? "guest" : initialMode,
  );

  // OTP Login state
  const [phone, setPhone] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firebaseSessionRef = useRef<FirebaseConfirmationResult | null>(null);

  // Guest details state
  const [gName, setGName] = useState(initialGuest?.name || "");
  const [gPhone, setGPhone] = useState(initialGuest?.phone || "");
  const [gEmail, setGEmail] = useState(initialGuest?.email || "");
  const [gAddress, setGAddress] = useState(initialGuest?.address || "");
  const [gLandmark, setGLandmark] = useState(initialGuest?.landmark || "");
  const [gCity, setGCity] = useState(initialGuest?.city || "");
  const [gPincode, setGPincode] = useState(initialGuest?.pincode || "");
  const [gLat, setGLat] = useState<number | null>(initialGuest?.latitude ?? null);
  const [gLng, setGLng] = useState<number | null>(initialGuest?.longitude ?? null);
  const [locatingGuestGps, setLocatingGuestGps] = useState(false);

  useEffect(() => {
    if (open) {
      setError(null);
      setMode(!phoneSignInEnabled && guestCheckoutEnabled ? "guest" : initialMode);
      if (initialGuest) {
        if (initialGuest.name && !gName) setGName(initialGuest.name);
        if (initialGuest.phone && !gPhone) setGPhone(initialGuest.phone);
        if (initialGuest.email && !gEmail) setGEmail(initialGuest.email);
        if (initialGuest.address && !gAddress) setGAddress(initialGuest.address);
        if (initialGuest.landmark && !gLandmark) setGLandmark(initialGuest.landmark);
        if (initialGuest.city && !gCity) setGCity(initialGuest.city);
        if (initialGuest.pincode && !gPincode) setGPincode(initialGuest.pincode);
        if (
          typeof initialGuest.latitude === "number" &&
          Number.isFinite(initialGuest.latitude) &&
          typeof initialGuest.longitude === "number" &&
          Number.isFinite(initialGuest.longitude) &&
          (gLat === null || gLng === null)
        ) {
          setGLat(initialGuest.latitude);
          setGLng(initialGuest.longitude);
        }
      }
    }
  }, [open, initialMode, phoneSignInEnabled, guestCheckoutEnabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDetectGuestGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Location services are unavailable in this browser.");
      return;
    }
    setLocatingGuestGps(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        setGLat(nextLat);
        setGLng(nextLng);
        try {
          const res = await fetch(
            `/api/v1/public/maps/reverse-geocode?lat=${encodeURIComponent(nextLat)}&lng=${encodeURIComponent(nextLng)}`,
            { headers: { Accept: "application/json" } },
          );
          if (res.ok) {
            const json = (await res.json().catch(() => null)) as {
              data?: {
                provider?: string;
                formatted_address?: string | null;
                area?: string | null;
                city?: string | null;
                pincode?: string | null;
              };
            } | null;
            const d = json?.data;
            if (d && d.provider && d.provider !== "none") {
              if (d.formatted_address) setGAddress((prev) => prev || d.formatted_address || "");
              if (d.area) setGLandmark((prev) => prev || d.area || "");
              if (d.city) setGCity((prev) => prev || d.city || "");
              if (d.pincode) setGPincode((prev) => prev || String(d.pincode).replace(/\D/g, "").slice(0, 6));
            }
          }
        } catch {
          // GPS coordinates still captured even when reverse-geocode is unavailable
        } finally {
          setLocatingGuestGps(false);
        }
      },
      () => {
        setLocatingGuestGps(false);
        setError("Could not detect current GPS location. Please allow location access or enter your address.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  if (!open) return null;

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phone.replace(/\D/g, "").slice(-10);
    if (digits.length !== 10) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }
    setOtpBusy(true);
    setError(null);
    setDevOtpHint(null);
    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(storeSlug)}/otp`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ phone: digits }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error?.message || "Could not send OTP right now.");
      }

      if (body?.data?.status === "firebase" && body?.data?.firebase) {
        firebaseSessionRef.current?.clear();
        firebaseSessionRef.current = await sendFirebaseOtp(
          body.data.firebase,
          digits,
          "sf-auth-gate-recaptcha",
        );
      } else if (body?.data?.dev_otp) {
        setDevOtpHint(String(body.data.dev_otp));
      }
      setOtpSent(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not send OTP.");
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phone.replace(/\D/g, "").slice(-10);
    const code = otpCode.replace(/\D/g, "").trim();
    if (code.length !== 6) {
      setError("Please enter the 6-digit verification code.");
      return;
    }
    setOtpBusy(true);
    setError(null);
    try {
      let payload: Record<string, unknown> = { phone: digits, code };
      if (firebaseSessionRef.current) {
        const confirmed = await firebaseSessionRef.current.confirm(code);
        payload = { phone: digits, id_token: confirmed.idToken };
      }

      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(storeSlug)}/otp/verify`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.data?.customer_session_token) {
        throw new Error(body?.error?.message || "Invalid verification code.");
      }

      const d = body.data;
      const customer: StorefrontCustomer = d.customer || {
        id: String(d.customer_id || ""),
        name: String(d.customer_name || "Customer"),
        phone: String(d.phone || digits),
        email: String(d.email || ""),
        loyalty_points: Number(d.loyalty_points || 0),
      };
      const addresses: StorefrontAddress[] = Array.isArray(d.addresses) ? d.addresses : [];
      const token = String(d.customer_session_token);

      writeCustomerSession({ token, customer, addresses, slug: storeSlug });
      onAuthenticated({ token, customer, addresses });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setOtpBusy(false);
    }
  };

  const handleGuestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = gPhone.replace(/\D/g, "").slice(-10);
    if (!gName.trim()) {
      setError("Please enter your full name.");
      return;
    }
    if (digits.length !== 10) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }
    if (!gAddress.trim()) {
      setError("Please enter your delivery address.");
      return;
    }
    setError(null);
    onGuestReady({
      name: gName.trim(),
      phone: digits,
      email: gEmail.trim(),
      address: gAddress.trim(),
      landmark: gLandmark.trim(),
      city: gCity.trim(),
      pincode: gPincode.trim(),
      latitude: gLat,
      longitude: gLng,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[115] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div
        className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border shadow-2xl"
        style={{ backgroundColor: palette.surface, borderColor: palette.border, color: palette.text }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: palette.border }}
        >
          <div>
            <h2 className="text-[16px] font-bold" style={{ color: palette.text }}>
              {mode === "login" ? `Sign in to ${storeName}` : "Guest Delivery Details"}
            </h2>
            <p className="mt-0.5 text-[12px]" style={{ color: palette.muted }}>
              {mode === "login"
                ? "Save your addresses, track orders & earn loyalty points."
                : "Enter your delivery details to continue straight to payment."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-8 items-center justify-center rounded-xl transition hover:opacity-80 cursor-pointer"
            style={{ backgroundColor: palette.canvas, color: palette.text }}
            aria-label="Close"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Mode switcher ONLY when both Sign In & Guest Checkout are enabled */}
        {phoneSignInEnabled && guestCheckoutEnabled ? (
          <div className="px-5 pt-4">
            <div
              className="grid grid-cols-2 gap-1 rounded-xl p-1"
              style={{ backgroundColor: palette.canvas }}
            >
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className="flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-bold transition cursor-pointer"
                style={{
                  backgroundColor: mode === "login" ? palette.surface : "transparent",
                  color: mode === "login" ? palette.primary : palette.muted,
                }}
              >
                <UserCheck className="size-3.5" />
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("guest");
                  setError(null);
                }}
                className="flex h-9 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-bold transition cursor-pointer"
                style={{
                  backgroundColor: mode === "guest" ? palette.surface : "transparent",
                  color: mode === "guest" ? palette.primary : palette.muted,
                }}
              >
                <ArrowRight className="size-3.5" />
                Continue as Guest
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-medium text-rose-700">
              {error}
            </div>
          ) : null}

          <div id="sf-auth-gate-recaptcha" />

          {mode === "login" ? (
            <div className="space-y-4">
              {!otpSent ? (
                <form onSubmit={handleRequestOtp} className="space-y-3.5">
                  <div>
                    <label className="mb-1.5 block text-[12.5px] font-semibold" style={{ color: palette.text }}>
                      Mobile Number
                    </label>
                    <div
                      className="flex h-11 items-center overflow-hidden rounded-xl border"
                      style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                    >
                      <span
                        className="flex h-full items-center gap-1 border-r px-3 text-[13px] font-semibold"
                        style={{ borderColor: palette.border, color: palette.muted }}
                      >
                        <Phone className="size-3.5" /> +91
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        autoFocus
                        value={phone}
                        onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                        placeholder="Enter 10-digit mobile number"
                        className="h-full w-full bg-transparent px-3 text-[14px] font-semibold outline-none"
                        style={{ color: palette.text }}
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={otpBusy || phone.replace(/\D/g, "").length < 10}
                    className="flex h-11 w-full items-center justify-center rounded-xl text-[14px] font-bold shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    {otpBusy ? "Sending OTP..." : "Send OTP"}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-3.5">
                  <div
                    className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-[12.5px]"
                    style={{ backgroundColor: palette.canvas }}
                  >
                    <span>
                      Code sent to <strong>+91 {phone}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpSent(false);
                        setOtpCode("");
                      }}
                      className="font-bold hover:underline cursor-pointer"
                      style={{ color: palette.primary }}
                    >
                      Change
                    </button>
                  </div>

                  {devOtpHint ? (
                    <div
                      className="rounded-xl px-3.5 py-2 text-[12px] font-semibold"
                      style={{ backgroundColor: palette.successSoft, color: palette.success }}
                    >
                      Dev / Test OTP: <span className="font-mono tracking-widest">{devOtpHint}</span>
                    </div>
                  ) : null}

                  <div>
                    <label className="mb-1.5 block text-[12.5px] font-semibold" style={{ color: palette.text }}>
                      Enter 6-Digit OTP
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="••••••"
                      className="h-12 w-full rounded-xl border px-4 text-center font-mono text-[20px] font-bold tracking-[0.35em] outline-none"
                      style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={otpBusy || otpCode.length !== 6}
                    className="flex h-11 w-full items-center justify-center rounded-xl text-[14px] font-bold shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    {otpBusy ? "Verifying..." : "Verify & Continue"}
                  </button>
                </form>
              )}

              {/* Google One-Tap / Sign-In (renders automatically ONLY when enabled in Super Admin Google Login) */}
              <div className="pt-1">
                <GoogleSignInButton
                  scope="customer"
                  storeSlug={storeSlug}
                  enableOneTap={false}
                  onSuccess={(resData) => {
                    const token = String(resData?.customer_session_token || "");
                    if (!token) return;
                    const customer: StorefrontCustomer = (resData?.customer as StorefrontCustomer) || {
                      id: String(resData?.customer_id || ""),
                      name: String(resData?.customer_name || resData?.name || "Customer"),
                      phone: String(resData?.phone || ""),
                      email: String(resData?.email || ""),
                      loyalty_points: Number(resData?.loyalty_points || 0),
                      google_linked: true,
                    };
                    const addresses: StorefrontAddress[] = Array.isArray(resData?.addresses)
                      ? (resData.addresses as StorefrontAddress[])
                      : [];
                    writeCustomerSession({ token, customer, addresses, slug: storeSlug });
                    onAuthenticated({ token, customer, addresses });
                    onClose();
                  }}
                />
              </div>

              {guestCheckoutEnabled ? (
                <button
                  type="button"
                  onClick={() => setMode("guest")}
                  className="w-full py-1.5 text-center text-[12.5px] font-semibold hover:underline cursor-pointer"
                  style={{ color: palette.muted }}
                >
                  Skip login &amp; continue as Guest →
                </button>
              ) : (
                <div className="flex items-center justify-center gap-1.5 pt-1 text-[11.5px]" style={{ color: palette.muted }}>
                  <ShieldCheck className="size-3.5" style={{ color: palette.success }} />
                  <span>Sign-in is required by {storeName} to place an order.</span>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleGuestSubmit} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={locatingGuestGps}
                  onClick={handleDetectGuestGps}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-[12px] font-semibold transition hover:opacity-90 cursor-pointer disabled:opacity-60"
                  style={{
                    borderColor: gLat !== null && gLng !== null ? palette.success : palette.primary,
                    backgroundColor: gLat !== null && gLng !== null ? `${palette.success}14` : palette.primarySoft,
                    color: gLat !== null && gLng !== null ? palette.success : palette.primary,
                  }}
                >
                  <MapPin className="size-4 shrink-0" />
                  {locatingGuestGps
                    ? "Detecting GPS..."
                    : gLat !== null && gLng !== null
                      ? "Current GPS Pinned"
                      : "Use current GPS"}
                </button>
                {onPickGuestMap ? (
                  <button
                    type="button"
                    onClick={() =>
                      onPickGuestMap((picked) => {
                        if (picked.address) setGAddress(picked.address);
                        if (picked.landmark) setGLandmark(picked.landmark);
                        if (picked.pincode) setGPincode(picked.pincode);
                        if (picked.city) setGCity(picked.city);
                        if (picked.latitude !== undefined) setGLat(picked.latitude);
                        if (picked.longitude !== undefined) setGLng(picked.longitude);
                      })
                    }
                    className="flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-[12px] font-semibold transition hover:opacity-90 cursor-pointer"
                    style={{
                      borderColor: palette.primary,
                      backgroundColor: palette.primarySoft,
                      color: palette.primary,
                    }}
                  >
                    <Navigation className="size-4 shrink-0" />
                    Pin on map
                  </button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={gName}
                    onChange={(e) => setGName(e.target.value)}
                    placeholder="Your full name"
                    className="h-10 w-full rounded-xl border px-3.5 text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    Mobile Number *
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    value={gPhone}
                    onChange={(e) => setGPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                    placeholder="10-digit mobile"
                    className="h-10 w-full rounded-xl border px-3.5 font-mono text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                  Email <span className="font-normal opacity-70">(Optional, for invoice &amp; updates)</span>
                </label>
                <input
                  type="email"
                  value={gEmail}
                  onChange={(e) => setGEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="h-10 w-full rounded-xl border px-3.5 text-[13px] outline-none"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                  Full Delivery Address *
                </label>
                <textarea
                  rows={2}
                  required
                  value={gAddress}
                  onChange={(e) => setGAddress(e.target.value)}
                  placeholder="House/Flat No., Street, Area"
                  className="w-full rounded-xl border px-3.5 py-2 text-[13px] outline-none"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    Landmark
                  </label>
                  <input
                    type="text"
                    value={gLandmark}
                    onChange={(e) => setGLandmark(e.target.value)}
                    placeholder="Optional"
                    className="h-10 w-full rounded-xl border px-3.5 text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    PIN Code
                  </label>
                  <input
                    type="text"
                    value={gPincode}
                    onChange={(e) => setGPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="560038"
                    className="h-10 w-full rounded-xl border px-3.5 font-mono text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
              </div>

              <button
                type="submit"
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-bold shadow-xs transition hover:opacity-95 cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                <MapPin className="size-4" />
                Save &amp; Proceed to Payment
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
