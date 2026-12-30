"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Barcode,
  Building2,
  ChevronRight,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  Info,
  Lock,
  Mail,
  MapPin,
  RefreshCw,
  Send,
  ShieldCheck,
  Store,
  Truck,
  User,
  Phone,
  ShoppingBag,
  Check,
  CheckCircle2,
  Monitor,
  Tablet,
  KeyRound,
  Wifi,
} from "lucide-react";
import Link from "next/link";
import { useState, useEffect, useRef, type FormEvent } from "react";
import { GoogleSignInButton, notify, useBrandConfig } from "@selfx/ui";
import {
  sendFirebaseOtp,
  humanizeFirebaseError,
  type FirebaseConfirmationResult,
} from "../lib/firebase-phone";
import styles from "./login.module.css";

type TerminalOption = {
  id: string;
  terminal_id?: string;
  branch_id?: string;
  store_id?: string;
  name: string;
  code: string;
  kind?: "pos" | "kiosk" | string;
  status?: string;
  is_paired?: boolean;
  has_pin?: boolean;
};

type BranchOption = {
  id: string;
  branch_id?: string;
  store_id?: string;
  name: string;
  code: string;
  public_slug?: string;
  city?: string;
  address?: string;
  is_default?: boolean;
  terminals?: TerminalOption[];
};

function resolveSuperAdminHomeUrl(): string {
  const configuredAdminUrl = (process.env.NEXT_PUBLIC_ADMIN_URL || "").trim().replace(/\/+$/, "");
  if (configuredAdminUrl) {
    return `${configuredAdminUrl}/`;
  }
  const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  if (isLocal) {
    return `${window.location.protocol}//${window.location.hostname}:3001/superadmin/`;
  }
  return "/superadmin/";
}

function computePasswordStrength(password: string): {
  score: number;
  label: string;
  barColor: string;
  textColor: string;
} {
  if (!password) {
    return { score: 0, label: "", barColor: "#e5e7eb", textColor: "#6f6258" };
  }
  let score = 0;
  if (password.length >= 8) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password) || password.length >= 12) score += 1;
  if (score <= 1) return { score: 1, label: "Weak", barColor: "#ef4444", textColor: "#dc2626" };
  if (score === 2) return { score: 2, label: "Fair", barColor: "#f59e0b", textColor: "#d97706" };
  if (score === 3) return { score: 3, label: "Good", barColor: "#3b82f6", textColor: "#2563eb" };
  return { score: 4, label: "Strong", barColor: "#10b981", textColor: "#059669" };
}

export default function LoginPage() {
  const brand = useBrandConfig();
  const brandLogoSrc = brand.logo_dark_url || brand.logo_light_url || "/logo.png";
  const brandInitial = (brand.short_name?.[0] || brand.app_name?.[0] || "R").toUpperCase();
  const setError = (msg: string | null) => {
    if (msg) notify.error(msg);
  };
  const [authView, setAuthView] = useState<"login" | "forgot" | "reset">("login");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotSubmitting, setForgotSubmitting] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [resetEmail, setResetEmail] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [emailValue, setEmailValue] = useState("");
  const [passwordValue, setPasswordValue] = useState("");
  const [keepSignedIn, setKeepSignedIn] = useState(false);
  const [showDirectSlug, setShowDirectSlug] = useState(false);
  const [slugValue, setSlugValue] = useState("");
  const [branchIdValue, setBranchIdValue] = useState("");
  const [twoFactor, setTwoFactor] = useState(false);
  const [authCode, setAuthCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [showcaseSlide, setShowcaseSlide] = useState<number>(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setShowcaseSlide((prev) => (prev + 1) % 3);
    }, 4000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    // Invalidate any stale service worker caches on login mount
    if (typeof window !== "undefined" && "caches" in window) {
      caches.keys().then((keys) => {
        keys.forEach((key) => {
          if (key !== "selfx-pos-v3") {
            caches.delete(key);
          } else {
            caches.open(key).then((cache) => cache.delete("/login"));
          }
        });
      });
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "platform_required") {
      setError("Platform administrator sign-in required. Sign in with a Super Admin account to access Platform Admin.");
      return;
    }

    let active = true;
    fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } })
      .then(async (r) => {
        if (active && r.ok) {
          const payload = (await r.json().catch(() => null)) as {
            data?: {
              kind?: string;
              role?: string;
              permissions?: string[];
              is_supplier?: boolean;
              is_franchisee?: boolean;
              franchise_access_policy?: { store_console_enabled?: boolean };
            };
          } | null;
          if (payload?.data?.kind === "platform") {
            window.location.replace(resolveSuperAdminHomeUrl());
            return;
          }
          const isMainOwner =
            Boolean(payload?.data?.permissions?.includes("*")) ||
            String(payload?.data?.role ?? "").toLowerCase() === "owner";
          if (!isMainOwner && payload?.data?.is_supplier) {
            window.location.replace("/suppliers/dashboard");
            return;
          }
          if (payload?.data?.is_franchisee && payload?.data?.franchise_access_policy?.store_console_enabled === false) {
            window.location.replace("/franchise-portal");
            return;
          }
          window.location.replace("/");
          return;
        }
        if (active && r.status === 403) {
          const pRes = await fetch("/api/v1/auth/platform/me", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null);
          if (active && pRes && pRes.ok) {
            const pPayload = (await pRes.json().catch(() => null)) as { data?: { kind?: string } } | null;
            if (pPayload?.data?.kind === "platform") {
              window.location.replace(resolveSuperAdminHomeUrl());
            }
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Step 2 & Step 3 State for Branch (branch_id) & Terminal (terminal_id + PIN) Selection
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const [activeBranchForTerminals, setActiveBranchForTerminals] = useState<BranchOption | null>(null);
  const [terminals, setTerminals] = useState<TerminalOption[]>([]);
  const [selectedTerminal, setSelectedTerminal] = useState<TerminalOption | null>(null);
  const [terminalPinInput, setTerminalPinInput] = useState("");
  const [switchingBranch, setSwitchingBranch] = useState(false);
  const [userName, setUserName] = useState<string | null>(null);
  const [activeStoreIdDisplay, setActiveStoreIdDisplay] = useState<string | null>(null);

  // Tab Mode & Registration State
  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [regSuccess, setRegSuccessState] = useState<string | null>(null);
  const [regHeldSummary, setRegHeldSummary] = useState<{
    message: string;
    verificationRequired: boolean;
    approvalRequired: boolean;
    email?: string;
  } | null>(null);
  const [registrationDisabledNotice, setRegistrationDisabledNotice] = useState<string | null>(null);
  const setRegSuccess = (msg: string | null) => {
    setRegSuccessState(msg);
    if (msg) notify.success(msg);
  };
  const [businessName, setBusinessName] = useState("");
  const [regSlug, setRegSlug] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [storeType, setStoreType] = useState("Supermarket & Grocery");
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [methods, setMethods] = useState({
    email_password: true,
    phone_otp: true,
    allow_registration: true,
    require_email_verification: false,
    require_admin_approval: false,
  });
  const [landingEnabled, setLandingEnabled] = useState(true);
  const [signMethod, setSignMethod] = useState<"email" | "phone">("email");
  const [loginPhone, setLoginPhone] = useState("");
  const [loginOtp, setLoginOtp] = useState("");
  const [loginOtpSent, setLoginOtpSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [regOtp, setRegOtp] = useState("");

  // Firebase Phone Auth refs & states
  const staffFirebaseConfirmation = useRef<FirebaseConfirmationResult | null>(null);
  const regFirebaseConfirmation = useRef<FirebaseConfirmationResult | null>(null);
  const [regFirebaseToken, setRegFirebaseToken] = useState<string | null>(null);
  const [regOtpSent, setRegOtpSent] = useState(false);
  const [regOtpSending, setRegOtpSending] = useState(false);
  const [regOtpVerified, setRegOtpVerified] = useState(false);

  useEffect(() => {
    const verifyToken = new URLSearchParams(window.location.search).get("verify");
    if (!verifyToken) return;
    void (async () => {
      await fetch("/api/v1/platform/plans", { credentials: "include" });
      const csrf = decodeURIComponent(
        document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "",
      );
      return fetch("/api/v1/auth/email/verify", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf },
        body: JSON.stringify({ token: verifyToken }),
      });
    })()
      .then((response) => response.json().then((body) => ({ ok: response.ok, body })))
      .then(({ ok, body }) => {
        if (ok) {
          setRegSuccess(body?.data?.message ?? "Email confirmed. You can sign in.");
          setMode("signin");
        } else {
          setError(body?.error?.message ?? "This verification link is no longer valid.");
        }
        window.history.replaceState({}, "", "/login");
      })
      .catch(() => setError("Could not confirm that email."));
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const id = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendCooldown]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedView = params.get("view");
    const requestedEmail = params.get("email")?.trim() ?? "";
    const requestedToken = params.get("token")?.trim() ?? "";
    if (requestedView === "forgot") {
      setAuthView("forgot");
      if (requestedEmail) setForgotEmail(requestedEmail);
    } else if (requestedView === "reset") {
      setAuthView("reset");
      if (requestedEmail) setResetEmail(requestedEmail);
      if (requestedToken) setResetToken(requestedToken);
    }

    const requestedMode = params.get("mode");
    const requestedRegister = requestedMode === "register";
    const requestedStore = params.get("store")?.trim();
    if (requestedStore) {
      handleBusinessNameChange(requestedStore);
    }

    fetch("/api/v1/public/auth/methods", {
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          body: {
            data?: {
              email_password?: boolean;
              phone_otp?: boolean;
              allow_registration?: boolean;
              require_email_verification?: boolean;
              require_admin_approval?: boolean;
            };
          } | null,
        ) => {
          if (!body?.data) {
            if (requestedRegister) setMode("register");
            return;
          }
          const emailOn = body.data.email_password !== false;
          const phoneOn = body.data.phone_otp !== false;
          const allowRegistration = body.data.allow_registration !== false;
          const requireEmailVerification = body.data.require_email_verification === true;
          const requireAdminApproval = body.data.require_admin_approval === true;
          setMethods({
            email_password: emailOn,
            phone_otp: phoneOn,
            allow_registration: allowRegistration,
            require_email_verification: requireEmailVerification,
            require_admin_approval: requireAdminApproval,
          });
          if (!emailOn && phoneOn) {
            setSignMethod("phone");
          } else if (emailOn && !phoneOn) {
            setSignMethod("email");
          }
          if (!allowRegistration) {
            setMode("signin");
            if (requestedRegister) {
              setRegistrationDisabledNotice(
                "Self-registration is currently turned off by your platform administrator. Sign in with an existing account or contact support for access.",
              );
            }
          } else {
            setRegistrationDisabledNotice(null);
            if (requestedRegister) {
              setMode("register");
            }
          }
        },
      )
      .catch(() => {
        if (requestedRegister) setMode("register");
      });

    fetch("/api/v1/public/landing-cms", { cache: "no-store", headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { data?: { landing_cms?: { enabled?: boolean } } } | null) => {
        if (body?.data?.landing_cms) {
          setLandingEnabled(body.data.landing_cms.enabled !== false);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!methods.allow_registration && mode === "register") {
      setMode("signin");
    }
    if (!methods.email_password && methods.phone_otp && signMethod !== "phone") {
      setSignMethod("phone");
    } else if (methods.email_password && !methods.phone_otp && signMethod !== "email") {
      setSignMethod("email");
    }
  }, [methods.allow_registration, methods.email_password, methods.phone_otp, mode, signMethod]);

  function handleBusinessNameChange(name: string) {
    setBusinessName(name);
    const generatedSlug = name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 30);
    setRegSlug(generatedSlug);
  }

  async function sendRegCode() {
    if (!methods.phone_otp) return;
    const rawDigits = phone.replace(/\D/g, "");
    if (rawDigits.length < 10) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }
    setError(null);
    setRegOtpSending(true);
    setDevCode(null);
    try {
      const response = await fetch("/api/v1/auth/phone/request", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ phone, purpose: "register" }),
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body?.error?.message ?? "The code could not be sent.");
        return;
      }
      if (body?.data?.status === "firebase" && body.data.firebase?.active) {
        try {
          regFirebaseConfirmation.current = await sendFirebaseOtp(
            body.data.firebase,
            phone,
            "reg-recaptcha"
          );
          setRegOtpSent(true);
          setRegSuccess("OTP code dispatched to your phone via Google Firebase. Please enter it below.");
          return;
        } catch (fbErr: any) {
          setError(humanizeFirebaseError(fbErr));
          return;
        }
      }
      setRegOtpSent(true);
      setDevCode(body?.data?.code ?? null);
      setRegSuccess("Enter the verification code sent to your mobile.");
    } catch {
      setError("Unable to send verification code. Please check your connection.");
    } finally {
      setRegOtpSending(false);
    }
  }

  async function verifyRegCode() {
    const clean = regOtp.trim();
    if (!clean) {
      setError("Please enter the 6-digit verification code.");
      return;
    }
    setError(null);
    setRegSubmitting(true);
    try {
      if (regFirebaseConfirmation.current) {
        try {
          const res = await regFirebaseConfirmation.current.confirm(clean);
          setRegFirebaseToken(res.idToken);
          // Pre-verify with backend to store in DB
          await fetch("/api/v1/auth/phone/firebase", {
            method: "POST",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({ id_token: res.idToken, purpose: "register" }),
          });
          setRegOtpVerified(true);
          setRegSuccess("Mobile number verified successfully with Firebase!");
        } catch (fbErr: any) {
          setError(humanizeFirebaseError(fbErr));
          return;
        }
      } else {
        const response = await fetch("/api/v1/auth/phone/verify", {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ phone, code: clean, purpose: "register" }),
        });
        const body = await response.json();
        if (!response.ok) {
          setError(body?.error?.message ?? "That code is not valid.");
          return;
        }
        setRegOtpVerified(true);
        setRegSuccess("Mobile number verified successfully!");
      }
    } catch {
      setError("Unable to verify code.");
    } finally {
      setRegSubmitting(false);
    }
  }

  async function onRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!methods.allow_registration) {
      setMode("signin");
      setRegistrationDisabledNotice(
        "Self-registration is currently turned off by your platform administrator. Sign in with an existing account or contact support for access.",
      );
      return;
    }
    setError(null);
    setRegSuccess(null);
    setRegHeldSummary(null);
    setRegSubmitting(true);

    try {
      await fetch("/api/v1/platform/plans", { credentials: "include" });
      const token = decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith("XSRF-TOKEN="))
          ?.slice("XSRF-TOKEN=".length) ?? "",
      );

      const response = await fetch("/api/v1/auth/register-tenant", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({
          business_name: businessName,
          slug: regSlug || undefined,
          owner_name: ownerName,
          email: regEmail,
          phone: phone || undefined,
          otp: methods.phone_otp ? (regOtp || undefined) : undefined,
          firebase_id_token: methods.phone_otp ? (regFirebaseToken || undefined) : undefined,
          password: regPassword,
          store_type: storeType,
        }),
      });

      const body = await response.json();
      if (!response.ok) {
        setError(body?.error?.message ?? "Registration failed. Please check your details.");
        return;
      }

      const verificationRequired = Boolean(body?.data?.verification_required);
      const approvalRequired = Boolean(body?.data?.approval_required);
      const held = verificationRequired || approvalRequired;
      const successMessage = body?.data?.message ?? "Store workspace created successfully.";
      setRegSuccess(successMessage);
      if (held) {
        setRegHeldSummary({
          message: successMessage,
          verificationRequired,
          approvalRequired,
          email: regEmail.trim() || undefined,
        });
        setRegPassword("");
      } else {
        setTimeout(() => {
          window.location.href = "/";
        }, 900);
      }
    } catch {
      setError("Unable to connect to registration server. Please try again.");
    } finally {
      setRegSubmitting(false);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      await fetch("/api/v1/platform/plans", { credentials: "include" });
      const token = decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith("XSRF-TOKEN="))
          ?.slice("XSRF-TOKEN=".length) ?? "",
      );

      const response = await fetch("/api/v1/auth/staff/login", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({
          identifier: emailValue.trim(),
          email: emailValue.trim(),
          password: passwordValue,
          store_id: slugValue ? slugValue.trim() : undefined,
          branch_id: branchIdValue ? branchIdValue.trim() : undefined,
          slug: slugValue ? slugValue.trim() : undefined,
          remember_me: keepSignedIn,
        }),
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        setError(
          errBody?.error?.message ??
            "Those details do not match any active account. Please check your email/mobile number and password.",
        );
        return;
      }

      const body = (await response.json()) as {
        data?: {
          kind?: string;
          name?: string;
          store_id?: string;
          branch_id?: string;
          require_branch_selection?: boolean;
          is_supplier?: boolean;
          is_franchisee?: boolean;
          franchise_access_policy?: {
            store_console_enabled?: boolean;
            pos_enabled?: boolean;
            online_store_enabled?: boolean;
          };
          branches?: BranchOption[];
          stores?: BranchOption[];
          terminals?: TerminalOption[];
          permissions?: string[];
          role?: string;
          profile?: {
            name?: string;
            kind?: string;
            role?: string;
            permissions?: string[];
            is_supplier?: boolean;
            is_franchisee?: boolean;
            franchise_access_policy?: { store_console_enabled?: boolean };
            branches?: BranchOption[];
            stores?: BranchOption[];
          };
        };
      };

      if (body.data && "two_factor" in body.data && (body.data as { two_factor?: boolean }).two_factor) {
        setTwoFactor(true);
        return;
      }

      const userKind = body.data?.kind || body.data?.profile?.kind;
      if (userKind === "platform") {
        window.location.href = resolveSuperAdminHomeUrl();
        return;
      }

      const perms: string[] = body.data?.permissions ?? body.data?.profile?.permissions ?? [];
      const isMainOwner = perms.includes("*") || String(body.data?.role ?? body.data?.profile?.role ?? "").toLowerCase() === "owner";
      const isSupplierUser = !isMainOwner && Boolean(body.data?.is_supplier ?? body.data?.profile?.is_supplier);
      if (isSupplierUser) {
        window.location.href = "/suppliers/dashboard";
        return;
      }
      const isFranchiseeUser = !isMainOwner && Boolean(body.data?.is_franchisee ?? body.data?.profile?.is_franchisee);
      const franchiseConsoleAllowed =
        (body.data?.franchise_access_policy?.store_console_enabled ??
          body.data?.profile?.franchise_access_policy?.store_console_enabled) !== false;
      if (isFranchiseeUser && !franchiseConsoleAllowed) {
        window.location.href = "/franchise-portal";
        return;
      }

      const returnedBranches =
        body.data?.branches ??
        body.data?.stores ??
        body.data?.profile?.branches ??
        body.data?.profile?.stores ??
        [];

      if (returnedBranches.length > 0) {
        setBranches(returnedBranches);
        setUserName(body.data?.name ?? body.data?.profile?.name ?? "Retailer");
        setActiveStoreIdDisplay(body.data?.store_id ?? returnedBranches[0]?.store_id ?? null);
        return;
      }

      window.location.href = "/";
    } catch {
      setError("Unable to connect to login server. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSelectBranch(branch: BranchOption) {
    setSelectedBranchId(branch.id);
    setSwitchingBranch(true);
    setError(null);

    try {
      const token = decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith("XSRF-TOKEN="))
          ?.slice("XSRF-TOKEN=".length) ?? "",
      );

      const res = await fetch("/api/v1/auth/select-branch", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({
          store_id: branch.store_id ?? branch.id,
          branch_id: branch.branch_id ?? branch.id,
        }),
      });

      const body = (await res.json()) as { data?: { terminals?: TerminalOption[] } };
      const branchTerminals = body.data?.terminals ?? branch.terminals ?? [];
      setActiveBranchForTerminals(branch);
      setTerminals(branchTerminals);
      setSelectedTerminal(null);
      setTerminalPinInput("");
    } catch {
      setActiveBranchForTerminals(branch);
      setTerminals(branch.terminals ?? []);
    } finally {
      setSwitchingBranch(false);
    }
  }

  async function handleSelectTerminal(terminal: TerminalOption, pin?: string) {
    if (terminal.has_pin && !pin) {
      setSelectedTerminal(terminal);
      setTerminalPinInput("");
      setError(null);
      return;
    }

    setSwitchingBranch(true);
    setError(null);
    try {
      const token = decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith("XSRF-TOKEN="))
          ?.slice("XSRF-TOKEN=".length) ?? "",
      );

      const res = await fetch("/api/v1/auth/select-terminal", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({
          terminal_id: terminal.id,
          pin: pin || undefined,
        }),
      });

      const body = await res.json();
      if (!res.ok) {
        setError(body?.error?.message ?? "Invalid terminal PIN.");
        return;
      }

      if (terminal.kind === "kiosk") {
        setError("Kiosk terminals run on the dedicated Self-Ordering Kiosk App. Pair the device from Console → Kiosks.");
      } else {
        window.location.href = "/pos";
      }
    } catch {
      setError("Could not verify terminal.");
    } finally {
      setSwitchingBranch(false);
    }
  }

  async function sendLoginCode(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    setDevCode(null);
    try {
      const response = await fetch("/api/v1/auth/phone/request", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ phone: loginPhone, purpose: "staff", slug: slugValue || undefined }),
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body?.error?.message ?? "The code could not be sent.");
        return;
      }
      if (body?.data?.status === "firebase" && body.data.firebase?.active) {
        try {
          staffFirebaseConfirmation.current = await sendFirebaseOtp(
            body.data.firebase,
            loginPhone,
            "staff-recaptcha"
          );
          setLoginOtpSent(true);
          return;
        } catch (fbErr: any) {
          setError(humanizeFirebaseError(fbErr));
          return;
        }
      }
      setLoginOtpSent(true);
      setDevCode(body?.data?.code ?? null);
    } catch {
      setError("Unable to connect to the login server.");
    } finally {
      setLoading(false);
    }
  }

  async function verifyLoginCode(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let body: any = null;
      if (staffFirebaseConfirmation.current) {
        let idToken = "";
        try {
          const res = await staffFirebaseConfirmation.current.confirm(loginOtp);
          idToken = res.idToken;
        } catch (fbErr: any) {
          setError(humanizeFirebaseError(fbErr));
          return;
        }
        const response = await fetch("/api/v1/auth/phone/firebase", {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            id_token: idToken,
            purpose: "staff",
            store_id: slugValue ? slugValue.trim() : undefined,
            branch_id: branchIdValue ? branchIdValue.trim() : undefined,
            slug: slugValue ? slugValue.trim() : undefined,
            remember_me: keepSignedIn,
          }),
        });
        body = await response.json();
        if (!response.ok) {
          setError(body?.error?.message ?? "Firebase authentication failed on the server.");
          return;
        }
      } else {
        const response = await fetch("/api/v1/auth/phone/verify", {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            phone: loginPhone,
            code: loginOtp,
            purpose: "staff",
            store_id: slugValue ? slugValue.trim() : undefined,
            branch_id: branchIdValue ? branchIdValue.trim() : undefined,
            slug: slugValue ? slugValue.trim() : undefined,
            remember_me: keepSignedIn,
          }),
        });
        body = await response.json();
        if (!response.ok) {
          setError(body?.error?.message ?? "That code is not valid.");
          return;
        }
      }

      const userKind = body?.data?.kind || body?.data?.profile?.kind;
      if (userKind === "platform") {
        window.location.href = resolveSuperAdminHomeUrl();
        return;
      }
      const otpPerms: string[] = body?.data?.permissions ?? body?.data?.profile?.permissions ?? [];
      const otpOwner = otpPerms.includes("*") || String(body?.data?.role ?? body?.data?.profile?.role ?? "").toLowerCase() === "owner";
      if (!otpOwner && Boolean(body?.data?.is_supplier ?? body?.data?.profile?.is_supplier)) {
        window.location.href = "/suppliers/dashboard";
        return;
      }

      const returnedBranches = body.data?.branches ?? body.data?.stores ?? body.data?.profile?.branches ?? [];
      if (returnedBranches.length > 0) {
        setBranches(returnedBranches);
        setUserName(body.data?.name ?? body.data?.profile?.name ?? "Retailer");
        setActiveStoreIdDisplay(body.data?.store_id ?? returnedBranches[0]?.store_id ?? null);
        return;
      }
      window.location.href = "/";
    } catch {
      setError("Unable to connect to the login server.");
    } finally {
      setLoading(false);
    }
  }

  async function submitSecondFactor(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const token = decodeURIComponent(document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "");
      const response = await fetch("/api/v1/auth/staff/two-factor/challenge", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
        body: JSON.stringify(
          useRecovery
            ? { recovery_code: authCode, remember_me: keepSignedIn }
            : { code: authCode, remember_me: keepSignedIn },
        ),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error?.message || "That code is not valid.");
        return;
      }
      const userKind = body?.data?.kind || body?.data?.profile?.kind;
      if (userKind === "platform") {
        window.location.href = resolveSuperAdminHomeUrl();
        return;
      }
      if (Boolean(body?.data?.is_supplier ?? body?.data?.profile?.is_supplier)) {
        window.location.href = "/suppliers/dashboard";
        return;
      }
      window.location.href = "/";
    } catch {
      setError("Unable to check that code.");
    } finally {
      setLoading(false);
    }
  }

  async function sendResetLinkRequest(targetEmail: string) {
    const cleanEmail = targetEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setForgotError("Enter a valid registered email address.");
      return;
    }
    setForgotSubmitting(true);
    setForgotError(null);
    try {
      await fetch("/api/v1/platform/plans", { credentials: "include" }).catch(() => {});
      const token = decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith("XSRF-TOKEN="))
          ?.slice("XSRF-TOKEN=".length) ?? "",
      );
      const response = await fetch("/api/v1/auth/forgot-password", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(token ? { "X-XSRF-TOKEN": token } : {}),
        },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: { message?: string };
        error?: { message?: string };
        message?: string;
      } | null;
      if (!response.ok) {
        const msg = body?.error?.message ?? body?.message ?? "Unable to send reset link right now.";
        setForgotError(msg);
        notify.error(msg);
        return;
      }
      setForgotEmail(cleanEmail);
      setForgotSent(true);
      setResendCooldown(60);
      notify.success(body?.data?.message ?? "If an account exists for that email, a reset link has been sent.");
    } catch {
      const msg = "Unable to connect to the server. Please try again.";
      setForgotError(msg);
      notify.error(msg);
    } finally {
      setForgotSubmitting(false);
    }
  }

  async function handleForgotSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await sendResetLinkRequest(forgotEmail);
  }

  async function handleResetSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResetError(null);
    const cleanEmail = resetEmail.trim().toLowerCase();
    const cleanToken = resetToken.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setResetError("Enter the email address for your account.");
      return;
    }
    if (!cleanToken) {
      setResetError("Enter the password reset token from your email.");
      return;
    }
    if (resetPassword.length < 8) {
      setResetError("Password must be at least 8 characters long.");
      return;
    }
    if (resetPassword !== resetConfirm) {
      setResetError("Passwords do not match.");
      return;
    }
    setResetSubmitting(true);
    try {
      await fetch("/api/v1/platform/plans", { credentials: "include" }).catch(() => {});
      const csrfToken = decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith("XSRF-TOKEN="))
          ?.slice("XSRF-TOKEN=".length) ?? "",
      );
      const response = await fetch("/api/v1/auth/reset-password", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(csrfToken ? { "X-XSRF-TOKEN": csrfToken } : {}),
        },
        body: JSON.stringify({
          email: cleanEmail,
          token: cleanToken,
          password: resetPassword,
          password_confirmation: resetConfirm,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: { message?: string };
        error?: { message?: string };
        message?: string;
      } | null;
      if (!response.ok) {
        const msg = body?.error?.message ?? body?.message ?? "This reset token is invalid or has expired.";
        setResetError(msg);
        notify.error(msg);
        return;
      }
      notify.success(body?.data?.message ?? "Password updated! Sign in with your new credentials.");
      setEmailValue(cleanEmail);
      setPasswordValue("");
      setResetPassword("");
      setResetConfirm("");
      setResetToken("");
      setResetError(null);
      setMode("signin");
      setSignMethod(methods.email_password ? "email" : "phone");
      setAuthView("login");
      if (typeof window !== "undefined") {
        window.history.replaceState({}, "", "/login");
      }
    } catch {
      const msg = "Unable to connect to the server. Please try again.";
      setResetError(msg);
      notify.error(msg);
    } finally {
      setResetSubmitting(false);
    }
  }

  const resetStrength = computePasswordStrength(resetPassword);

  if (twoFactor) {
    return (
      <main className="grid min-h-screen place-items-center bg-bg px-4">
        <form onSubmit={submitSecondFactor} className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-surface p-6">
          <h1 className="text-lg font-semibold text-ink">Authenticator code</h1>
          <p className="text-xs text-muted">{useRecovery ? "Enter one unused recovery code." : "Enter the 6-digit code from your authenticator app."}</p>
          <input value={authCode} onChange={(event) => setAuthCode(event.target.value)} className="h-11 w-full rounded-xl border border-line px-3 text-sm" />
          <button type="submit" disabled={loading} className="h-11 w-full rounded-xl bg-accent text-sm font-semibold text-white">{loading ? "Checking..." : "Continue"}</button>
          <button type="button" onClick={() => { setUseRecovery((value) => !value); setAuthCode(""); }} className="text-xs font-semibold text-muted">{useRecovery ? "Use an authenticator code" : "Use a recovery code"}</button>
        </form>
      </main>
    );
  }

  const showcaseItems = [
    { id: 0, code: "01", label: "Counter POS", statValue: "< 35ms", statLabel: "Barcode Scan Speed" },
    { id: 1, code: "02", label: "FIFO & GST", statValue: "GSTR + Tally", statLabel: "FIFO batches with one-click exports" },
    { id: 2, code: "03", label: "Live Delivery", statValue: "Live", statLabel: "Real-time Driver App dispatch" },
  ] as const;
  const activeShowcase = showcaseItems[showcaseSlide] ?? showcaseItems[0];

  return (
    <main className={styles.shell}>
      {/* Left Hero Panel */}
      <section className={styles.hero} aria-label={`${brand.app_name} platform overview`}>
        <div className={styles.heroCircles} aria-hidden="true">
          <div className={styles.heroCircle1} />
          <div className={styles.heroCircle2} />
          <div className={styles.heroCircle3} />
        </div>

        {/* Top: Platform Brand Logo */}
        <div className={styles.heroTop}>
          {landingEnabled ? (
            <Link href="/welcome" className={styles.brandLink} aria-label={brand.app_name}>
              <img src={brandLogoSrc} alt={brand.app_name} className={styles.brandLogo} />
            </Link>
          ) : (
            <div className={styles.brandLink} aria-label={brand.app_name}>
              <img src={brandLogoSrc} alt={brand.app_name} className={styles.brandLogo} />
            </div>
          )}
        </div>

        {/* Middle: Status Badge + Headline + Description + Feature Tabs */}
        <div className={styles.heroMiddle}>
          <span className={styles.statusBadge}>
            <span className={styles.statusDot} aria-hidden="true" />
            Cloud &amp; Offline POS Operational
          </span>

          <h2 className={styles.heroHeadline}>
            Store &amp; POS <span className={styles.heroHeadlineAccent}>Management</span> Console
          </h2>

          <p className={styles.heroDescription}>
            High-speed counter billing, FIFO batch inventory, GSTR &amp; Tally exports, live online storefront, and Driver App delivery dispatch.
          </p>

          <div className={styles.featurePanel}>
            <div className={styles.featureTabs} role="tablist" aria-label="Platform capabilities">
              {showcaseItems.map((tab) => {
                const active = showcaseSlide === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setShowcaseSlide(tab.id)}
                    className={`${styles.featureTab} ${active ? styles.featureTabActive : ""}`}
                  >
                    <span className={styles.featureTabIndex}>{tab.code}</span>
                    <span className={styles.featureTabLabel}>{tab.label}</span>
                    <span className={styles.featureTabProgressTrack} aria-hidden="true">
                      {active ? <span key={`prog-${showcaseSlide}`} className={styles.featureTabProgressFill} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className={styles.statRow} role="tabpanel">
              <span className={styles.statValue}>{activeShowcase.statValue}</span>
              <span className={styles.statLabel}>{activeShowcase.statLabel}</span>
            </div>
          </div>
        </div>

        {/* Bottom: Footer */}
        <footer className={styles.heroFooter}>
          <span>© {new Date().getFullYear()} {brand.legal_name}. All rights reserved.</span>
          {landingEnabled ? (
            <Link href="/welcome" className={styles.heroFooterLink}>
              Explore Platform Overview →
            </Link>
          ) : null}
        </footer>
      </section>

      {/* Right White Panel & Card (Light Mode Only) */}
      <section className={styles.rightPanel}>
        <div className={styles.card}>
          {/* Top Tilted Orange Brand Badge */}
          <div className={styles.logoBadge} aria-hidden="true">
            {brandInitial}
          </div>

          {/* Step 3: Terminal Selection (POS Counter / Kiosk / Console) + PIN Verification */}
          {activeBranchForTerminals ? (
            <div className="space-y-4">
              <div>
                <h1 className={styles.cardHeading} style={{ marginTop: 0 }}>Select Terminal</h1>
                <p className={styles.cardHelper}>
                  Branch <strong style={{ color: "#1c1410" }}>{activeBranchForTerminals.name}</strong>{" "}
                  <span style={{ fontFamily: "var(--font-login-mono), monospace", fontSize: "11px" }}>
                    (Branch ID: {(activeBranchForTerminals.branch_id ?? activeBranchForTerminals.id).slice(0, 12)}…)
                  </span>
                </p>
              </div>

              {selectedTerminal ? (
                <div className="space-y-3 rounded-3xl border border-[#ebe5df] bg-[#faf8f6] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <KeyRound size={16} style={{ color: "#ea5b1e" }} />
                      <span className={styles.label}>
                        Enter PIN for {selectedTerminal.name} ({selectedTerminal.code})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTerminal(null);
                        setError(null);
                      }}
                      className={styles.optionalToggle}
                    >
                      Change terminal
                    </button>
                  </div>
                  <div className={styles.inputWrap}>
                    <Lock className={styles.inputIcon} />
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={terminalPinInput}
                      onChange={(e) => setTerminalPinInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="4-digit Terminal PIN"
                      className={styles.input}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={switchingBranch || terminalPinInput.length !== 4}
                    onClick={() => void handleSelectTerminal(selectedTerminal, terminalPinInput)}
                    className={styles.primaryBtn}
                  >
                    {switchingBranch ? "Verifying PIN..." : "Unlock & Launch Terminal"}
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                  <button
                    type="button"
                    onClick={() => {
                      window.location.href = "/";
                    }}
                    className="w-full text-left rounded-2xl border border-[#ebe5df] bg-[#faf8f6] p-3.5 hover:border-[#ea5b1e] hover:bg-white flex items-center justify-between transition cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex size-9 items-center justify-center rounded-xl bg-white border border-[#ebe5df] text-[#1c1410]">
                        <Store size={16} />
                      </div>
                      <div>
                        <div className="text-[13px] font-bold text-[#1c1410]">Store Management Console</div>
                        <div className="text-[12px] text-[#6f6258]">Inventory, purchases, reports &amp; settings</div>
                      </div>
                    </div>
                    <ChevronRight size={16} className="text-[#6f6258]" />
                  </button>

                  {terminals.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      disabled={switchingBranch}
                      onClick={() => void handleSelectTerminal(t)}
                      className="w-full text-left rounded-2xl border border-[#ebe5df] bg-[#faf8f6] p-3.5 hover:border-[#ea5b1e] hover:bg-white flex items-center justify-between transition cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0 pr-2">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white border border-[#ebe5df] text-[#ea5b1e]">
                          {t.kind === "kiosk" ? <Tablet size={16} /> : <Monitor size={16} />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-bold text-[#1c1410] truncate">{t.name}</span>
                            <span className="rounded bg-white border border-[#ebe5df] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#6f6258]">
                              {t.code}
                            </span>
                            <span className="rounded bg-white border border-[#ebe5df] px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-[#6f6258]">
                              {t.kind === "kiosk" ? "Kiosk" : "POS"}
                            </span>
                            {t.has_pin ? (
                              <span className="inline-flex items-center gap-0.5 rounded bg-orange-50 px-1.5 py-0.5 text-[9.5px] font-bold text-[#ea5b1e]">
                                <Lock size={9} /> PIN
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] text-[#6f6258] truncate">
                            Terminal ID: {(t.terminal_id ?? t.id).slice(0, 14)}…
                          </div>
                        </div>
                      </div>
                      <ChevronRight size={16} className="text-[#6f6258] shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              <div className="pt-3 border-t border-[#ebe5df] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setActiveBranchForTerminals(null);
                    setSelectedTerminal(null);
                    setError(null);
                  }}
                  className={styles.optionalToggle}
                >
                  ← Back to branches
                </button>
                <a href="/" className={styles.bottomLink} style={{ fontSize: "13px" }}>
                  Open Dashboard →
                </a>
              </div>
            </div>
          ) : branches.length > 0 ? (
            <div className="space-y-5">
              <div>
                <h1 className={styles.cardHeading} style={{ marginTop: 0 }}>Select Branch</h1>
                <p className={styles.cardHelper}>
                  {userName ? `Welcome, ${userName}. ` : ""}Select a registered branch to pick your POS or Kiosk terminal:
                </p>
                {activeStoreIdDisplay ? (
                  <div className="mt-1.5 font-mono text-[11px] text-[#6f6258]">
                    Store ID: {activeStoreIdDisplay}
                  </div>
                ) : null}
              </div>

              <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                {branches.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    disabled={switchingBranch}
                    onClick={() => void handleSelectBranch(b)}
                    className={`w-full text-left rounded-2xl border p-3.5 transition-all cursor-pointer flex items-center justify-between ${
                      selectedBranchId === b.id
                        ? "border-[#ea5b1e] bg-orange-50/50"
                        : "border-[#ebe5df] bg-[#faf8f6] hover:border-[#ea5b1e] hover:bg-white"
                    }`}
                  >
                    <div className="min-w-0 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-bold text-[#1c1410] truncate">{b.name}</span>
                        {b.is_default ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                            Default
                          </span>
                        ) : null}
                        <span className="rounded bg-white border border-[#ebe5df] px-1.5 py-0.5 font-mono text-[10px] text-[#6f6258]">
                          {b.code}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[10.5px] text-[#6f6258] truncate">
                        Branch ID: {(b.branch_id ?? b.id).slice(0, 18)}…
                      </div>
                      {b.address || b.city ? (
                        <div className="mt-0.5 flex items-center gap-1 text-[11.5px] text-[#6f6258] truncate">
                          <MapPin size={11} className="shrink-0" />
                          <span>{[b.address, b.city].filter(Boolean).join(", ")}</span>
                        </div>
                      ) : null}
                    </div>

                    <div className="shrink-0">
                      {switchingBranch && selectedBranchId === b.id ? (
                        <RefreshCw size={15} className="animate-spin text-[#ea5b1e]" />
                      ) : (
                        <ChevronRight size={16} className="text-[#6f6258]" />
                      )}
                    </div>
                  </button>
                ))}
              </div>

              <div className="pt-3 border-t border-[#ebe5df] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setBranches([]);
                    setSelectedBranchId(null);
                  }}
                  className={styles.optionalToggle}
                >
                  ← Back to credentials
                </button>
                <a href="/" className={styles.bottomLink} style={{ fontSize: "13px" }}>
                  Continue to Console →
                </a>
              </div>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              {authView === "forgot" ? (
                <motion.div
                  key="auth-forgot"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAuthView("login");
                      setForgotError(null);
                      if (typeof window !== "undefined") {
                        window.history.replaceState({}, "", "/login");
                      }
                    }}
                    className={`${styles.optionalToggle} inline-flex items-center gap-1.5`}
                  >
                    <ArrowLeft size={14} />
                    <span>Back to Sign In</span>
                  </button>

                  <h1 className={styles.cardHeading}>Reset your password</h1>
                  <p className={styles.cardHelper}>
                    Enter your registered work email and we&apos;ll send a secure 30-minute reset link.
                  </p>

                  {forgotSent ? (
                    <div className="mt-5 space-y-4">
                      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 space-y-2">
                        <div className="flex items-start gap-2.5">
                          <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" />
                          <div className="space-y-1">
                            <p className="text-[13.5px] font-bold text-[#1c1410]">Reset link sent!</p>
                            <p className="text-[12px] leading-relaxed text-[#6f6258]">
                              If an account matches{" "}
                              <strong className="text-[#1c1410]">{forgotEmail}</strong>, check your inbox or spam folder for your password reset link.
                            </p>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setResetEmail(forgotEmail);
                          setResetError(null);
                          setAuthView("reset");
                        }}
                        className={styles.primaryBtn}
                      >
                        <KeyRound size={16} />
                        <span>I have a reset code / token</span>
                      </button>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          disabled={forgotSubmitting || resendCooldown > 0}
                          onClick={() => void sendResetLinkRequest(forgotEmail)}
                          className={`${styles.showHideBtn} disabled:opacity-50 disabled:cursor-not-allowed`}
                        >
                          {forgotSubmitting
                            ? "Resending..."
                            : resendCooldown > 0
                              ? `Resend link in ${resendCooldown}s`
                              : "Resend reset link"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setForgotSent(false);
                            setForgotError(null);
                          }}
                          className={styles.optionalToggle}
                        >
                          Use different email
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form onSubmit={handleForgotSubmit} className="mt-5 space-y-3.5">
                      <div className={styles.fieldGroup}>
                        <label className={styles.label} htmlFor="forgot-email-inline">
                          Work Email Address
                        </label>
                        <div className={styles.inputWrap}>
                          <Mail className={styles.inputIcon} />
                          <input
                            id="forgot-email-inline"
                            type="email"
                            autoComplete="email"
                            required
                            value={forgotEmail}
                            onChange={(e) => {
                              setForgotEmail(e.target.value);
                              if (forgotError) setForgotError(null);
                            }}
                            placeholder="owner@store.com"
                            className={styles.input}
                          />
                        </div>
                      </div>

                      {forgotError ? (
                        <div role="alert" className={styles.errorBanner} style={{ marginTop: 0 }}>
                          {forgotError}
                        </div>
                      ) : null}

                      <div className="pt-1">
                        <button
                          type="submit"
                          disabled={forgotSubmitting}
                          className={styles.primaryBtn}
                        >
                          {forgotSubmitting ? (
                            <>
                              <RefreshCw size={16} className="animate-spin" />
                              <span>Sending reset link...</span>
                            </>
                          ) : (
                            <>
                              <Send size={15} />
                              <span>Send Reset Link</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className={styles.bottomLinkWrap}>
                        <button
                          type="button"
                          onClick={() => {
                            if (forgotEmail.trim()) setResetEmail(forgotEmail.trim());
                            setResetError(null);
                            setAuthView("reset");
                          }}
                          className={styles.bottomLink}
                        >
                          Already have a reset code / token? Enter it here →
                        </button>
                      </div>
                    </form>
                  )}
                </motion.div>
              ) : authView === "reset" ? (
                <motion.div
                  key="auth-reset"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAuthView("login");
                      setResetError(null);
                      if (typeof window !== "undefined") {
                        window.history.replaceState({}, "", "/login");
                      }
                    }}
                    className={`${styles.optionalToggle} inline-flex items-center gap-1.5`}
                  >
                    <ArrowLeft size={14} />
                    <span>Back to Sign In</span>
                  </button>

                  <h1 className={styles.cardHeading}>Set a new password</h1>
                  <p className={styles.cardHelper}>
                    Updating your password signs out all other active sessions and API tokens.
                  </p>

                  <form onSubmit={handleResetSubmit} className="mt-4 space-y-3">
                    <div className={styles.fieldGroup}>
                      <label className={styles.label} htmlFor="reset-email-inline">
                        Email Address
                      </label>
                      <div className={styles.inputWrap}>
                        <Mail className={styles.inputIcon} />
                        <input
                          id="reset-email-inline"
                          type="email"
                          autoComplete="email"
                          required
                          value={resetEmail}
                          onChange={(e) => {
                            setResetEmail(e.target.value);
                            if (resetError) setResetError(null);
                          }}
                          placeholder="owner@store.com"
                          className={styles.input}
                        />
                      </div>
                    </div>

                    <div className={styles.fieldGroup}>
                      <label className={styles.label} htmlFor="reset-token-inline">
                        Reset Token / Code
                      </label>
                      <div className={styles.inputWrap}>
                        <KeyRound className={styles.inputIcon} />
                        <input
                          id="reset-token-inline"
                          type="text"
                          required
                          value={resetToken}
                          onChange={(e) => {
                            setResetToken(e.target.value);
                            if (resetError) setResetError(null);
                          }}
                          placeholder="Paste token from reset email"
                          className={styles.input}
                          style={{ fontFamily: "var(--font-login-mono), monospace", fontSize: "12.5px" }}
                        />
                      </div>
                    </div>

                    <div className={styles.fieldGroup}>
                      <div className={styles.labelRow}>
                        <label className={styles.label} htmlFor="reset-password-inline">
                          New Password
                        </label>
                        {resetStrength.label ? (
                          <span style={{ fontSize: "11px", fontWeight: 700, color: resetStrength.textColor }}>
                            {resetStrength.label}
                          </span>
                        ) : null}
                      </div>
                      <div className={styles.inputWrap}>
                        <Lock className={styles.inputIcon} />
                        <input
                          id="reset-password-inline"
                          type={showResetPassword ? "text" : "password"}
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={resetPassword}
                          onChange={(e) => {
                            setResetPassword(e.target.value);
                            if (resetError) setResetError(null);
                          }}
                          placeholder="At least 8 characters"
                          className={styles.input}
                        />
                        <button
                          type="button"
                          aria-label={showResetPassword ? "Hide new password" : "Show new password"}
                          onClick={() => setShowResetPassword((prev) => !prev)}
                          className="shrink-0 text-[#6f6258] hover:text-[#1c1410] cursor-pointer"
                        >
                          {showResetPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                      {resetPassword ? (
                        <div className="mt-1 grid grid-cols-4 gap-1" aria-label="Password strength">
                          {[1, 2, 3, 4].map((segment) => (
                            <span
                              key={segment}
                              className="h-1.5 rounded-full transition-colors duration-200"
                              style={{
                                backgroundColor:
                                  segment <= resetStrength.score ? resetStrength.barColor : "#ebe5df",
                              }}
                            />
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className={styles.fieldGroup}>
                      <label className={styles.label} htmlFor="reset-confirm-inline">
                        Confirm New Password
                      </label>
                      <div className={styles.inputWrap}>
                        <ShieldCheck className={styles.inputIcon} />
                        <input
                          id="reset-confirm-inline"
                          type={showResetConfirm ? "text" : "password"}
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={resetConfirm}
                          onChange={(e) => {
                            setResetConfirm(e.target.value);
                            if (resetError) setResetError(null);
                          }}
                          placeholder="Re-enter your new password"
                          className={styles.input}
                        />
                        <button
                          type="button"
                          aria-label={showResetConfirm ? "Hide confirmation password" : "Show confirmation password"}
                          onClick={() => setShowResetConfirm((prev) => !prev)}
                          className="shrink-0 text-[#6f6258] hover:text-[#1c1410] cursor-pointer"
                        >
                          {showResetConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>

                    {resetError ? (
                      <div role="alert" className={styles.errorBanner} style={{ marginTop: 0 }}>
                        {resetError}
                      </div>
                    ) : null}

                    <div className="pt-1">
                      <button
                        type="submit"
                        disabled={resetSubmitting}
                        className={styles.primaryBtn}
                      >
                        {resetSubmitting ? (
                          <>
                            <RefreshCw size={16} className="animate-spin" />
                            <span>Updating password...</span>
                          </>
                        ) : (
                          <>
                            <span>Update Password</span>
                            <ArrowRight size={17} />
                          </>
                        )}
                      </button>
                    </div>

                    <div className={styles.bottomLinkWrap}>
                      <button
                        type="button"
                        onClick={() => {
                          if (resetEmail.trim()) setForgotEmail(resetEmail.trim());
                          setForgotSent(false);
                          setForgotError(null);
                          setAuthView("forgot");
                        }}
                        className={styles.bottomLink}
                      >
                        Need a new reset link? Request one →
                      </button>
                    </div>
                  </form>
                </motion.div>
              ) : (
                <motion.div
                  key="auth-login"
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 16 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                >
                  {/* Top Tabs: Sign In / Create Account (only shown when self-registration is enabled) */}
                  {methods.allow_registration ? (
                    <div className={styles.segmented} role="tablist" aria-label="Authentication mode">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === "signin"}
                        onClick={() => {
                          setMode("signin");
                          setError(null);
                          setRegSuccess(null);
                          setRegHeldSummary(null);
                        }}
                        className={`${styles.segmentedBtn} ${mode === "signin" ? styles.segmentedBtnActive : ""}`}
                      >
                        Sign In
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={mode === "register"}
                        onClick={() => {
                          setMode("register");
                          setError(null);
                          setRegSuccess(null);
                          setRegHeldSummary(null);
                          setRegistrationDisabledNotice(null);
                        }}
                        className={`${styles.segmentedBtn} ${mode === "register" ? styles.segmentedBtnActive : ""}`}
                      >
                        Create Account
                      </button>
                    </div>
                  ) : null}

              {mode === "signin" || !methods.allow_registration ? (
                <div>
                  <h1 className={styles.cardHeading}>Sign in to store</h1>
                  <p className={styles.cardHelper}>
                    Enter your staff credentials. Your registered store &amp; branch will load automatically.
                  </p>

                  {registrationDisabledNotice ? (
                    <div role="status" className={styles.infoBanner}>
                      <Info size={15} className="mt-0.5 shrink-0" />
                      <span>{registrationDisabledNotice}</span>
                    </div>
                  ) : null}

                  {regSuccess ? (
                    <div role="status" aria-live="polite" className={styles.successBanner}>
                      <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
                      <span>{regSuccess}</span>
                    </div>
                  ) : null}

                  {/* Email / Mobile Toggle */}
                  {methods.email_password && methods.phone_otp ? (
                    <div className={styles.segmented} style={{ marginTop: "16px" }} role="tablist" aria-label="Sign in method">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={signMethod === "email"}
                        onClick={() => setSignMethod("email")}
                        className={`${styles.segmentedBtn} ${signMethod === "email" ? styles.segmentedBtnActive : ""}`}
                      >
                        Email
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={signMethod === "phone"}
                        onClick={() => setSignMethod("phone")}
                        className={`${styles.segmentedBtn} ${signMethod === "phone" ? styles.segmentedBtnActive : ""}`}
                      >
                        Mobile
                      </button>
                    </div>
                  ) : null}

                  {signMethod === "phone" && methods.phone_otp ? (
                    <form onSubmit={loginOtpSent ? verifyLoginCode : sendLoginCode} className="mt-4 space-y-3">
                      <div className={styles.fieldGroup}>
                        <label className={styles.label} htmlFor="login-phone">
                          Mobile number
                        </label>
                        <div className={styles.inputWrap}>
                          <Phone className={styles.inputIcon} />
                          <input
                            id="login-phone"
                            value={loginPhone}
                            onChange={(e) => setLoginPhone(e.target.value)}
                            autoComplete="off"
                            inputMode="tel"
                            className={styles.input}
                            placeholder="e.g. 9876543210"
                          />
                        </div>
                      </div>

                      {/* reCAPTCHA Container for Firebase Phone Auth */}
                      <div id="staff-recaptcha" className="my-1" />

                      {loginOtpSent ? (
                        <div className="space-y-2">
                          <div className={styles.fieldGroup}>
                            <label className={styles.label} htmlFor="login-otp">
                              Verification Code
                            </label>
                            <div className={styles.inputWrap}>
                              <Lock className={styles.inputIcon} />
                              <input
                                id="login-otp"
                                value={loginOtp}
                                onChange={(e) => setLoginOtp(e.target.value)}
                                autoComplete="one-time-code"
                                inputMode="numeric"
                                maxLength={6}
                                className={styles.input}
                                placeholder="Enter 6-digit code"
                              />
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-xs text-[#6f6258]">
                            <span>Code sent to {loginPhone}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setLoginOtpSent(false);
                                setLoginOtp("");
                              }}
                              className={styles.showHideBtn}
                            >
                              Change number / Resend
                            </button>
                          </div>
                        </div>
                      ) : null}

                      {devCode ? (
                        <p className="text-xs text-[#6f6258]">
                          SMS is not connected on this machine. The code is {devCode}.
                        </p>
                      ) : null}

                      <label className={styles.rememberRow} htmlFor="keep-signed-in-phone">
                        <input
                          id="keep-signed-in-phone"
                          type="checkbox"
                          checked={keepSignedIn}
                          onChange={(e) => setKeepSignedIn(e.target.checked)}
                          className={styles.rememberInput}
                        />
                        <span className={styles.rememberBox} aria-hidden="true">
                          {keepSignedIn ? <Check size={12} strokeWidth={3} /> : null}
                        </span>
                        <span className={styles.rememberLabel}>Keep me signed in on this device</span>
                      </label>

                      <button
                        type="submit"
                        disabled={loading || (loginOtpSent ? loginOtp.trim().length < 6 : loginPhone.replace(/\D/g, "").length < 10)}
                        className={styles.primaryBtn}
                      >
                        {loading ? (
                          <>
                            <RefreshCw size={16} className="animate-spin" />
                            Please wait...
                          </>
                        ) : loginOtpSent ? (
                          <>
                            Verify &amp; Sign In
                            <ArrowRight size={17} />
                          </>
                        ) : (
                          <>
                            Send 6-Digit Code
                            <ArrowRight size={17} />
                          </>
                        )}
                      </button>
                    </form>
                  ) : methods.email_password ? (
                    <form onSubmit={onSubmit} className="mt-4 space-y-3">
                      <div className={styles.fieldGroup}>
                        <label className={styles.label} htmlFor="email">
                          Email or Mobile Number
                        </label>
                        <div className={styles.inputWrap}>
                          <Mail className={styles.inputIcon} />
                          <input
                            id="email"
                            name="email"
                            type="text"
                            autoComplete="username"
                            required
                            value={emailValue}
                            onChange={(e) => setEmailValue(e.target.value)}
                            placeholder="you@store.com or 9876543210"
                            className={styles.input}
                          />
                        </div>
                      </div>

                      <div className={styles.fieldGroup}>
                        <div className={styles.labelRow}>
                          <label className={styles.label} htmlFor="password">
                            Password
                          </label>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                if (emailValue.includes("@")) {
                                  setForgotEmail(emailValue.trim());
                                }
                                setForgotSent(false);
                                setForgotError(null);
                                setAuthView("forgot");
                              }}
                              className="text-xs font-semibold text-[#ea5b1e] hover:underline cursor-pointer"
                            >
                              Forgot password?
                            </button>
                            <button
                              type="button"
                              aria-pressed={showPassword}
                              aria-label={showPassword ? "Hide password" : "Show password"}
                              onClick={() => setShowPassword(!showPassword)}
                              className={styles.showHideBtn}
                            >
                              {showPassword ? "Hide" : "Show"}
                            </button>
                          </div>
                        </div>
                        <div className={styles.inputWrap}>
                          <Lock className={styles.inputIcon} />
                          <input
                            id="password"
                            name="password"
                            type={showPassword ? "text" : "password"}
                            required
                            value={passwordValue}
                            onChange={(e) => setPasswordValue(e.target.value)}
                            placeholder="Enter your password"
                            className={styles.input}
                          />
                        </div>
                      </div>

                      {/* Optional Store ID & Branch ID Override */}
                      <div>
                        {!showDirectSlug ? (
                          <button
                            type="button"
                            onClick={() => setShowDirectSlug(true)}
                            className={styles.optionalToggle}
                          >
                            + Specify Store ID or Branch ID (Optional)
                          </button>
                        ) : (
                          <div className="space-y-2.5 pt-1">
                            <div className={styles.labelRow}>
                              <label className={styles.label} htmlFor="slug">
                                Store ID &amp; Branch ID (Optional)
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowDirectSlug(false);
                                  setSlugValue("");
                                  setBranchIdValue("");
                                }}
                                className={styles.optionalToggle}
                              >
                                Clear
                              </button>
                            </div>
                            <div className="grid grid-cols-2 gap-2.5">
                              <div className={styles.inputWrap}>
                                <Store className={styles.inputIcon} />
                                <input
                                  id="slug"
                                  name="store_id"
                                  value={slugValue}
                                  onChange={(e) => setSlugValue(e.target.value)}
                                  placeholder="Store ID"
                                  className={styles.input}
                                />
                              </div>
                              <div className={styles.inputWrap}>
                                <Store className={styles.inputIcon} />
                                <input
                                  id="branch_id"
                                  name="branch_id"
                                  value={branchIdValue}
                                  onChange={(e) => setBranchIdValue(e.target.value)}
                                  placeholder="Branch ID"
                                  className={styles.input}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      <label className={styles.rememberRow} htmlFor="keep-signed-in-email">
                        <input
                          id="keep-signed-in-email"
                          type="checkbox"
                          checked={keepSignedIn}
                          onChange={(e) => setKeepSignedIn(e.target.checked)}
                          className={styles.rememberInput}
                        />
                        <span className={styles.rememberBox} aria-hidden="true">
                          {keepSignedIn ? <Check size={12} strokeWidth={3} /> : null}
                        </span>
                        <span className={styles.rememberLabel}>Keep me signed in on this device</span>
                      </label>

                      <div className="pt-1">
                        <button
                          type="submit"
                          disabled={loading}
                          className={styles.primaryBtn}
                        >
                          {loading ? (
                            <>
                              <RefreshCw size={16} className="animate-spin" />
                              Verifying credentials...
                            </>
                          ) : (
                            <>
                              Sign in to console
                              <ArrowRight size={17} />
                            </>
                          )}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div role="status" className={styles.infoBanner}>
                      <Info size={15} className="mt-0.5 shrink-0" />
                      <span>
                        Email password and mobile OTP sign-in are currently disabled by your platform administrator.
                      </span>
                    </div>
                  )}

                  <GoogleSignInButton
                    scope="staff"
                    rememberMe={keepSignedIn}
                    className="mt-3"
                    onSuccess={(payload) => {
                      if (payload?.two_factor) {
                        setTwoFactor(true);
                        return;
                      }
                      const userKind = payload?.kind || payload?.profile?.kind;
                      if (userKind === "platform") {
                        window.location.href = resolveSuperAdminHomeUrl();
                        return;
                      }
                      const perms: string[] = payload?.permissions ?? payload?.profile?.permissions ?? [];
                      const isMainOwner =
                        perms.includes("*") ||
                        String(payload?.role ?? payload?.profile?.role ?? "").toLowerCase() === "owner";
                      if (!isMainOwner && Boolean(payload?.is_supplier ?? payload?.profile?.is_supplier)) {
                        window.location.href = "/suppliers/dashboard";
                        return;
                      }
                      const isFranchiseeUser =
                        !isMainOwner && Boolean(payload?.is_franchisee ?? payload?.profile?.is_franchisee);
                      const franchiseConsoleAllowed =
                        (payload?.franchise_access_policy?.store_console_enabled ??
                          payload?.profile?.franchise_access_policy?.store_console_enabled) !== false;
                      if (isFranchiseeUser && !franchiseConsoleAllowed) {
                        window.location.href = "/franchise-portal";
                        return;
                      }
                      const returnedBranches =
                        payload?.branches ??
                        payload?.stores ??
                        payload?.profile?.branches ??
                        payload?.profile?.stores ??
                        [];
                      if (returnedBranches.length > 0) {
                        setBranches(returnedBranches);
                        setUserName(payload?.name ?? payload?.profile?.name ?? "Retailer");
                        setActiveStoreIdDisplay(payload?.store_id ?? returnedBranches[0]?.store_id ?? null);
                        return;
                      }
                      window.location.replace("/");
                    }}
                  />

                  {methods.allow_registration ? (
                    <div className={styles.bottomLinkWrap}>
                      <button
                        type="button"
                        onClick={() => {
                          setMode("register");
                          setRegSuccess(null);
                          setRegHeldSummary(null);
                          setRegistrationDisabledNotice(null);
                        }}
                        className={styles.bottomLink}
                      >
                        Don&apos;t have a workspace? Create your store account →
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                /* Create Account / Registration Flow (existing fields & handlers preserved) */
                <div>
                  <h1 className={styles.cardHeading}>Create store account</h1>
                  <p className={styles.cardHelper}>
                    Launch your retail merchant workspace, registers, and inventory in seconds.
                  </p>

                  {regHeldSummary ? (
                    <div className="mt-4 space-y-4">
                      <div role="status" aria-live="polite" className={styles.successBanner} style={{ marginTop: 0 }}>
                        <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
                        <div className="space-y-1">
                          <p className="font-bold">
                            {regHeldSummary.verificationRequired && regHeldSummary.approvalRequired
                              ? "Email verification & admin approval required"
                              : regHeldSummary.verificationRequired
                                ? "Check your inbox to verify your email"
                                : "Workspace submitted for admin approval"}
                          </p>
                          <p className="font-medium">{regHeldSummary.message}</p>
                          {regHeldSummary.email ? (
                            <p className="text-[11px] opacity-85">Account email: {regHeldSummary.email}</p>
                          ) : null}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (regHeldSummary.email) setEmailValue(regHeldSummary.email);
                          setMode("signin");
                        }}
                        className={styles.primaryBtn}
                      >
                        <span>Back to Sign In</span>
                        <ArrowRight size={17} />
                      </button>
                    </div>
                  ) : (
                    <>
                      {methods.require_email_verification || methods.require_admin_approval ? (
                        <div role="status" className={styles.infoBanner}>
                          <Info size={15} className="mt-0.5 shrink-0" />
                          <span>
                            {methods.require_email_verification && methods.require_admin_approval
                              ? "New store accounts require email confirmation and Super Admin approval before first sign-in."
                              : methods.require_email_verification
                                ? "You will need to confirm your work email address before your first sign-in."
                                : "New store accounts require Super Admin approval before your first sign-in."}
                          </span>
                        </div>
                      ) : null}

                      {regSuccess ? (
                        <div role="status" aria-live="polite" className={styles.successBanner}>
                          <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
                          <span>{regSuccess}</span>
                        </div>
                      ) : null}

                      <form onSubmit={onRegister} className="mt-5 space-y-3.5">
                    <div className={styles.fieldGroup}>
                      <label className={styles.label} htmlFor="reg-business">
                        Business / Store Name *
                      </label>
                      <div className={styles.inputWrap}>
                        <Store className={styles.inputIcon} />
                        <input
                          id="reg-business"
                          type="text"
                          required
                          value={businessName}
                          onChange={(e) => handleBusinessNameChange(e.target.value)}
                          placeholder="e.g. Apex Hypermarket"
                          className={styles.input}
                        />
                      </div>
                    </div>

                    <div className={styles.fieldGroup}>
                      <label className={styles.label} htmlFor="reg-slug">
                        Store Subdomain Address
                      </label>
                      <div className={styles.subdomainWrap}>
                        <input
                          id="reg-slug"
                          type="text"
                          required
                          value={regSlug}
                          onChange={(e) => setRegSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                          placeholder="apex-hypermarket"
                          className={styles.input}
                          style={{ fontFamily: "var(--font-login-mono), monospace", fontSize: "13px" }}
                        />
                        <span className={styles.subdomainSuffix}>
                          .{brand.storefront_domain || brand.domain || "retail.sirixo.com"}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className={styles.fieldGroup}>
                        <label className={styles.label} htmlFor="reg-owner">
                          Owner Full Name *
                        </label>
                        <div className={styles.inputWrap}>
                          <User className={styles.inputIcon} />
                          <input
                            id="reg-owner"
                            type="text"
                            required
                            value={ownerName}
                            onChange={(e) => setOwnerName(e.target.value)}
                            placeholder="e.g. Ananya Shah"
                            className={styles.input}
                          />
                        </div>
                      </div>

                      <div className={styles.fieldGroup}>
                        <label className={styles.label} htmlFor="reg-phone">
                          Phone Number
                        </label>
                        <div className={styles.inputWrap}>
                          <Phone className={styles.inputIcon} />
                          <input
                            id="reg-phone"
                            type="tel"
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            placeholder="+91 98765 43210"
                            className={styles.input}
                          />
                        </div>
                      </div>
                    </div>

                    {methods.phone_otp ? (
                      <div className="space-y-2">
                        <div id="reg-recaptcha" className="my-1" />

                        {regOtpVerified ? (
                          <div className={styles.successBanner} style={{ marginTop: 0 }}>
                            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                            <span>Phone verified (+91 {phone.replace(/\D/g, "").slice(-10)})</span>
                          </div>
                        ) : !regOtpSent ? (
                          <button
                            type="button"
                            disabled={regOtpSending || phone.replace(/\D/g, "").length < 10}
                            onClick={() => void sendRegCode()}
                            className={styles.showHideBtn}
                          >
                            {regOtpSending ? "Sending verification code..." : "Send code to this number"}
                          </button>
                        ) : (
                          <div className="space-y-2">
                            <div className="flex gap-2">
                              <div className={styles.inputWrap} style={{ flex: 1, height: "46px" }}>
                                <input
                                  value={regOtp}
                                  onChange={(e) => setRegOtp(e.target.value)}
                                  inputMode="numeric"
                                  maxLength={6}
                                  placeholder="6-digit code"
                                  className={styles.input}
                                />
                              </div>
                              <button
                                type="button"
                                disabled={regSubmitting || regOtp.trim().length < 6}
                                onClick={() => void verifyRegCode()}
                                className={styles.primaryBtn}
                                style={{ width: "auto", height: "46px", padding: "0 18px", fontSize: "13px" }}
                              >
                                {regSubmitting ? "Verifying..." : "Verify"}
                              </button>
                            </div>
                            <div className="flex items-center justify-between text-xs text-[#6f6258]">
                              <span>Code expires in 10 minutes</span>
                              <button
                                type="button"
                                disabled={regOtpSending}
                                onClick={() => void sendRegCode()}
                                className={styles.showHideBtn}
                              >
                                Resend code
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : null}

                    <div className={styles.fieldGroup}>
                      <label className={styles.label} htmlFor="reg-email">
                        Work Email Address *
                      </label>
                      <div className={styles.inputWrap}>
                        <Mail className={styles.inputIcon} />
                        <input
                          id="reg-email"
                          type="email"
                          required
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          placeholder="owner@store.com"
                          className={styles.input}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className={styles.fieldGroup}>
                        <label className={styles.label} htmlFor="reg-password">
                          Account Password *
                        </label>
                        <div className={styles.inputWrap}>
                          <Lock className={styles.inputIcon} />
                          <input
                            id="reg-password"
                            type="password"
                            required
                            minLength={8}
                            value={regPassword}
                            onChange={(e) => setRegPassword(e.target.value)}
                            placeholder="Min 8 characters"
                            className={styles.input}
                          />
                        </div>
                      </div>

                      <div className={styles.fieldGroup}>
                        <label className={styles.label} htmlFor="reg-sector">
                          Retail Sector
                        </label>
                        <select
                          id="reg-sector"
                          value={storeType}
                          onChange={(e) => setStoreType(e.target.value)}
                          className={styles.selectInput}
                        >
                          <option value="Supermarket & Grocery">Supermarket &amp; Grocery</option>
                          <option value="Apparel & Fashion">Apparel &amp; Fashion</option>
                          <option value="Electronics & Mobile">Electronics &amp; Mobile</option>
                          <option value="Pharmacy & Health">Pharmacy &amp; Health</option>
                          <option value="General Retail">General Retail</option>
                        </select>
                      </div>
                    </div>

                    <div className="pt-1">
                      <button
                        type="submit"
                        disabled={regSubmitting}
                        className={styles.primaryBtn}
                      >
                        {regSubmitting ? (
                          <>
                            <RefreshCw size={16} className="animate-spin" />
                            Provisioning store workspace...
                          </>
                        ) : (
                          <>
                            Create Store Account
                            <ArrowRight size={17} />
                          </>
                        )}
                      </button>
                    </div>

                    <div className={styles.bottomLinkWrap}>
                      <button
                        type="button"
                        onClick={() => setMode("signin")}
                        className={styles.bottomLink}
                      >
                        Already have an account? Sign in →
                      </button>
                    </div>
                  </form>
                    </>
                  )}
                </div>
              )}
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>
      </section>
    </main>
  );
}
