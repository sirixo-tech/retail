"use client";

import QRCode from "qrcode";
import { confirmAction, notify as globalNotify } from "@selfx/ui";
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileText,
  HelpCircle,
  Home,
  IndianRupee,
  KeyRound,
  Layers,
  Mail,
  MapPin,
  Package,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  TrendingUp,
  UserX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  formatPortalInr,
  formattedToday,
  greetingHeadline,
  PortalKpiGrid,
  PortalProfileCard,
  PortalRightNowCard,
  PortalTwelveMonthChart,
  UnifiedPortalShell,
} from "../../components/unified-portal-shell";

const TOKEN_KEY = "selfx_customer_portal_token";
let memoryCustomerPortalToken = "";

function readCustomerPortalToken(): string {
  if (memoryCustomerPortalToken) return memoryCustomerPortalToken;
  if (typeof window === "undefined") return "";
  try {
    const sessionTok = window.sessionStorage.getItem(TOKEN_KEY) || "";
    if (sessionTok) {
      memoryCustomerPortalToken = sessionTok;
      return sessionTok;
    }
    const legacyTok = window.localStorage.getItem(TOKEN_KEY) || "";
    if (legacyTok) {
      memoryCustomerPortalToken = legacyTok;
      window.sessionStorage.setItem(TOKEN_KEY, legacyTok);
      window.localStorage.removeItem(TOKEN_KEY);
      return legacyTok;
    }
  } catch {
    // ignore storage access errors
  }
  return "";
}

function writeCustomerPortalToken(tok: string): void {
  memoryCustomerPortalToken = tok;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    if (tok) window.sessionStorage.setItem(TOKEN_KEY, tok);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage access errors
  }
}

type TabId =
  | "home"
  | "invoices"
  | "payments"
  | "statement"
  | "orders"
  | "returns"
  | "loyalty"
  | "addresses"
  | "help"
  | "profile";

type SwitchAccountTarget = {
  customer_id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_slug?: string | null;
  email?: string | null;
  phone_e164?: string | null;
};

type LoyaltyLedgerItem = {
  id: string;
  direction: string;
  points: number;
  balance_after?: number | null;
  note?: string | null;
  reference?: string | null;
  sale_number?: string | null;
  created_at: string;
};

type SavedAddress = {
  id: string;
  label?: string | null;
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  is_default?: boolean;
};

type DeletionBlockers = {
  khata_balance_paise: number;
  wallet_balance_paise: number;
  open_orders_count: number;
  open_returns_count: number;
  pending_utrs_count: number;
  can_delete: boolean;
};

type DeletionRequestRecord = {
  id: string;
  status: string;
  reason?: string | null;
  requested_at?: string | null;
  created_at?: string | null;
  reviewed_at?: string | null;
  review_notes?: string | null;
};

type RefundMethodOption = {
  value: string;
  label: string;
};

const ALL_REFUND_METHODS: RefundMethodOption[] = [
  { value: "original_gateway", label: "Original Payment Mode" },
  { value: "store_wallet", label: "Store Wallet" },
  { value: "store_credit_khata", label: "Store Credit / Khata" },
  { value: "upi", label: "UPI Refund" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "cash", label: "Cash at Store" },
];

function normalizeBlockers(raw?: Partial<DeletionBlockers> | null): DeletionBlockers {
  const khata = Number(raw?.khata_balance_paise ?? 0);
  const wallet = Number(raw?.wallet_balance_paise ?? 0);
  const openOrders = Number(raw?.open_orders_count ?? 0);
  const openReturns = Number(raw?.open_returns_count ?? 0);
  const pendingUtrs = Number(raw?.pending_utrs_count ?? 0);
  const computed = khata === 0 && wallet === 0 && openOrders === 0 && openReturns === 0 && pendingUtrs === 0;
  return {
    khata_balance_paise: khata,
    wallet_balance_paise: wallet,
    open_orders_count: openOrders,
    open_returns_count: openReturns,
    pending_utrs_count: pendingUtrs,
    can_delete: typeof raw?.can_delete === "boolean" ? raw.can_delete && computed : computed,
  };
}

function getOrderLineKey(line: any, index: number): string {
  return String(line?.id || line?.order_line_id || `${line?.store_item_id || "line"}-${index}`);
}

export default function CustomerPortalPage() {
  const [hydrated, setHydrated] = useState(false);
  const [token, setToken] = useState("");
  const [tab, setTab] = useState<TabId>("home");
  const [searchQuery, setSearchQuery] = useState("");

  // Auth config & Login state (strictly Mobile + OTP and Email + Password)
  const [storeSlug, setStoreSlug] = useState("");
  const [authMethod, setAuthMethod] = useState<"otp" | "password">("otp");
  const [customerAuthCfg, setCustomerAuthCfg] = useState({
    email_password: true,
    mobile_otp: true,
  });
  const [phoneInput, setPhoneInput] = useState("");
  const [otpInput, setOtpInput] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Dashboard payload & non-401 error state
  const [loading, setLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [data, setData] = useState<any | null>(null);

  // Store Switcher SEC-08 Verification Modal
  const [switchTarget, setSwitchTarget] = useState<SwitchAccountTarget | null>(null);
  const [switchMode, setSwitchMode] = useState<"otp" | "password">("otp");
  const [switchOtpSent, setSwitchOtpSent] = useState(false);
  const [switchDevOtpHint, setSwitchDevOtpHint] = useState<string | null>(null);
  const [switchOtp, setSwitchOtp] = useState("");
  const [switchPassword, setSwitchPassword] = useState("");
  const [showSwitchPwd, setShowSwitchPwd] = useState(false);
  const [switchBusy, setSwitchBusy] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  // Payment flow state
  const [payAmountRupees, setPayAmountRupees] = useState("");
  const [paySession, setPaySession] = useState<any | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [utrInput, setUtrInput] = useState("");
  const [payBusy, setPayBusy] = useState(false);

  // Receipt modal
  const [receiptData, setReceiptData] = useState<any | null>(null);

  // Return request modal
  const [returnOrder, setReturnOrder] = useState<any | null>(null);
  const [returnReason, setReturnReason] = useState("damaged_item");
  const [returnRefundMethod, setReturnRefundMethod] = useState("store_credit_khata");
  const [returnNotes, setReturnNotes] = useState("");
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, number>>({});
  const [returnBusy, setReturnBusy] = useState(false);

  // Support ticket state + customer reply state
  const [ticketCategory, setTicketCategory] = useState("order_issue");
  const [ticketOrderNum, setTicketOrderNum] = useState("");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketDesc, setTicketDesc] = useState("");
  const [ticketBusy, setTicketBusy] = useState(false);
  const [replyTextMap, setReplyTextMap] = useState<Record<string, string>>({});
  const [replyBusyId, setReplyBusyId] = useState<string | null>(null);

  // Loyalty Ledger state
  const [loyaltyLoading, setLoyaltyLoading] = useState(false);
  const [loyaltyPoints, setLoyaltyPoints] = useState<number | null>(null);
  const [loyaltyEntries, setLoyaltyEntries] = useState<LoyaltyLedgerItem[]>([]);

  // Saved Addresses state
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [addrLabel, setAddrLabel] = useState("Home");
  const [addrLine1, setAddrLine1] = useState("");
  const [addrLine2, setAddrLine2] = useState("");
  const [addrCity, setAddrCity] = useState("");
  const [addrState, setAddrState] = useState("");
  const [addrPincode, setAddrPincode] = useState("");
  const [addrBusy, setAddrBusy] = useState(false);
  const [addrDeletingId, setAddrDeletingId] = useState<string | null>(null);

  // Profile edit state
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editGstin, setEditGstin] = useState("");
  const [editPortalPassword, setEditPortalPassword] = useState("");
  const [showProfilePwd, setShowProfilePwd] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);

  // Profile Danger Zone: Account Deletion Request state
  const [deletionLoading, setDeletionLoading] = useState(false);
  const [deletionRequest, setDeletionRequest] = useState<DeletionRequestRecord | null>(null);
  const [deletionBlockers, setDeletionBlockers] = useState<DeletionBlockers | null>(null);
  const [deletionReason, setDeletionReason] = useState("");
  const [deletionBusy, setDeletionBusy] = useState(false);

  // Single global top-right toast (no duplicate local banner)
  const notify = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    if (kind === "err") globalNotify.error(text);
    else globalNotify.success(text);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setToken(readCustomerPortalToken());
      const params = new URLSearchParams(window.location.search);
      const slug = (params.get("store_slug") || "").trim();
      setStoreSlug(slug);
      const qs = slug ? `?store_slug=${encodeURIComponent(slug)}` : "";
      fetch(`/api/v1/public/portals/auth-config${qs}`, {
        headers: { Accept: "application/json" },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then(
          (
            body: {
              data?: {
                portal_auth?: {
                  customer?: {
                    email_password?: boolean;
                    mobile_otp?: boolean;
                  };
                };
              };
            } | null,
          ) => {
            const c = body?.data?.portal_auth?.customer;
            if (!c) return;
            const next = {
              email_password: c.email_password !== false,
              mobile_otp: c.mobile_otp !== false,
            };
            setCustomerAuthCfg(next);
            if (!next.mobile_otp && next.email_password) {
              setAuthMethod("password");
            } else if (next.mobile_otp && !next.email_password) {
              setAuthMethod("otp");
            }
          },
        )
        .catch(() => undefined);
    }
    setHydrated(true);
  }, []);

  const loadDashboard = useCallback(
    async (tok: string) => {
      if (!tok) return;
      setLoading(true);
      setDashboardError(null);
      try {
        const res = await fetch("/api/v1/customer-portal/dashboard", {
          credentials: "include",
          headers: {
            Accept: "application/json",
            "X-Customer-Portal-Token": tok,
          },
        });
        if (res.status === 401) {
          writeCustomerPortalToken("");
          setToken("");
          setData(null);
          setDashboardError(null);
          return;
        }
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.data) {
          const errMsg =
            body?.error?.message ||
            body?.message ||
            (res.status === 429
              ? "Too many requests right now. Please wait a moment and retry."
              : `Unable to load Customer Portal (HTTP ${res.status}).`);
          setDashboardError(errMsg);
          notify(errMsg, "err");
          return;
        }

        const d = body.data;
        setData(d);
        setDashboardError(null);
        setEditName(d.customer?.name || "");
        setEditEmail(d.customer?.email || "");
        setEditGstin(d.customer?.gstin || "");
        if ((d.customer?.khata_balance_paise ?? 0) > 0) {
          setPayAmountRupees(((d.customer.khata_balance_paise || 0) / 100).toFixed(2));
        } else {
          setPayAmountRupees("");
        }
      } catch {
        const errMsg = "Network error while loading Customer Portal. Please check your connection and retry.";
        setDashboardError(errMsg);
        notify(errMsg, "err");
      } finally {
        setLoading(false);
      }
    },
    [notify],
  );

  const loadLoyalty = useCallback(
    async (tok: string) => {
      if (!tok) return;
      setLoyaltyLoading(true);
      try {
        const res = await fetch("/api/v1/customer-portal/loyalty", {
          credentials: "include",
          headers: { Accept: "application/json", "X-Customer-Portal-Token": tok },
        });
        if (res.status === 401) return;
        const body = await res.json().catch(() => null);
        if (res.ok && body?.data) {
          const payload = body.data;
          const pts = payload.points ?? payload.loyalty_points ?? payload.balance ?? null;
          if (typeof pts === "number") setLoyaltyPoints(pts);
          const list = Array.isArray(payload.entries)
            ? payload.entries
            : Array.isArray(payload.ledger)
              ? payload.ledger
              : Array.isArray(payload.transactions)
                ? payload.transactions
                : Array.isArray(payload)
                  ? payload
                  : [];
          setLoyaltyEntries(list);
        }
      } catch {
        notify("Could not load loyalty points ledger.", "err");
      } finally {
        setLoyaltyLoading(false);
      }
    },
    [notify],
  );

  const loadAddresses = useCallback(
    async (tok: string) => {
      if (!tok) return;
      setAddressesLoading(true);
      try {
        const res = await fetch("/api/v1/customer-portal/addresses", {
          credentials: "include",
          headers: { Accept: "application/json", "X-Customer-Portal-Token": tok },
        });
        if (res.status === 401) return;
        const body = await res.json().catch(() => null);
        if (res.ok && body?.data) {
          const list = Array.isArray(body.data)
            ? body.data
            : Array.isArray(body.data.addresses)
              ? body.data.addresses
              : [];
          setAddresses(list);
        }
      } catch {
        notify("Could not load saved addresses.", "err");
      } finally {
        setAddressesLoading(false);
      }
    },
    [notify],
  );

  const loadDeletionStatus = useCallback(
    async (tok: string) => {
      if (!tok) return;
      setDeletionLoading(true);
      try {
        const res = await fetch("/api/v1/customer-portal/deletion-request", {
          credentials: "include",
          headers: { Accept: "application/json", "X-Customer-Portal-Token": tok },
        });
        if (res.status === 401) return;
        const body = await res.json().catch(() => null);
        if (res.ok && body?.data) {
          setDeletionRequest(body.data.request ?? null);
          setDeletionBlockers(normalizeBlockers(body.data.blockers));
        }
      } catch {
        // fail gracefully; profile remains usable
      } finally {
        setDeletionLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (token) {
      void loadDashboard(token);
    }
  }, [token, loadDashboard]);

  useEffect(() => {
    if (!token || !data) return;
    if (tab === "loyalty") void loadLoyalty(token);
    if (tab === "addresses") void loadAddresses(token);
    if (tab === "profile") void loadDeletionStatus(token);
  }, [tab, token, data, loadLoyalty, loadAddresses, loadDeletionStatus]);

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/v1/customer-portal/request-otp", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneInput.trim(), store_slug: storeSlug || undefined }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAuthError(body?.error?.message || body?.message || "Could not send verification OTP.");
        return;
      }
      setOtpSent(true);
      setDevOtpHint(body?.data?.dev_otp || null);
      notify("OTP sent to your mobile number.");
    } catch {
      setAuthError("Network error requesting OTP.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/v1/customer-portal/verify-otp", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneInput.trim(), otp: otpInput.trim(), store_slug: storeSlug || undefined }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAuthError(body?.error?.message || body?.message || "Invalid OTP code.");
        return;
      }
      const nextToken = String(body?.data?.token || "");
      writeCustomerPortalToken(nextToken);
      setToken(nextToken);
      setOtpInput("");
    } catch {
      setAuthError("Network error verifying OTP.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleEmailPasswordLogin(e: FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/v1/customer-portal/login", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailInput.trim(),
          password: passwordInput,
          store_slug: storeSlug || undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAuthError(body?.error?.message || body?.message || "Invalid email or password.");
        return;
      }
      const nextToken = String(body?.data?.token || "");
      if (!nextToken) {
        setAuthError("Sign-in succeeded without a session token. Please try again.");
        return;
      }
      writeCustomerPortalToken(nextToken);
      setToken(nextToken);
      setPasswordInput("");
    } catch {
      setAuthError("Network error while signing in.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    try {
      if (token) {
        await fetch("/api/v1/customer-portal/logout", {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "X-Customer-Portal-Token": token },
        }).catch(() => null);
      }
    } finally {
      writeCustomerPortalToken("");
      setToken("");
      setData(null);
      setDashboardError(null);
      setOtpSent(false);
      setDevOtpHint(null);
      setPaySession(null);
      setQrUrl(null);
      setSwitchTarget(null);
      setLoyaltyEntries([]);
      setAddresses([]);
      setDeletionRequest(null);
      setDeletionBlockers(null);
    }
  }

  // SEC-08 Store Switcher: open inline verification modal
  function openSwitchStoreModal(targetTenantId: string) {
    if (!targetTenantId || targetTenantId === data?.tenant?.id) return;
    const found = (data?.accounts || []).find((a: any) => String(a.tenant_id) === targetTenantId);
    if (!found) return;
    setSwitchTarget({
      customer_id: String(found.customer_id || ""),
      tenant_id: String(found.tenant_id),
      tenant_name: String(found.tenant_name || "Selected Store"),
      tenant_slug: found.tenant_slug ?? null,
      email: found.email ?? data?.customer?.email ?? null,
      phone_e164: found.phone_e164 ?? data?.customer?.phone_e164 ?? null,
    });
    setSwitchMode("otp");
    setSwitchOtpSent(false);
    setSwitchDevOtpHint(null);
    setSwitchOtp("");
    setSwitchPassword("");
    setSwitchError(null);
  }

  async function handleRequestSwitchOtp() {
    if (!switchTarget) return;
    const phone = (switchTarget.phone_e164 || data?.customer?.phone_e164 || "").trim();
    if (!phone) {
      setSwitchError("No mobile number on file for OTP verification. Use store password instead.");
      return;
    }
    setSwitchBusy(true);
    setSwitchError(null);
    try {
      const res = await fetch("/api/v1/customer-portal/request-otp", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          phone,
          tenant_id: switchTarget.tenant_id,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = body?.error?.message || body?.message || "Could not send store verification OTP.";
        setSwitchError(msg);
        notify(msg, "err");
        return;
      }
      setSwitchOtpSent(true);
      setSwitchDevOtpHint(body?.data?.dev_otp || null);
      notify(`Verification OTP sent for ${switchTarget.tenant_name}.`);
    } catch {
      const msg = "Network error while requesting verification OTP.";
      setSwitchError(msg);
      notify(msg, "err");
    } finally {
      setSwitchBusy(false);
    }
  }

  async function handleSwitchStore(e: FormEvent) {
    e.preventDefault();
    if (!token || !switchTarget) return;
    const payload: Record<string, string> = { tenant_id: switchTarget.tenant_id };
    if (switchMode === "otp") {
      if (!switchOtp.trim()) {
        setSwitchError("Enter the 6-digit verification code sent for this store.");
        return;
      }
      payload.otp = switchOtp.trim();
    } else {
      if (!switchPassword) {
        setSwitchError("Enter your portal password for this store.");
        return;
      }
      payload.password = switchPassword;
    }

    setSwitchBusy(true);
    setSwitchError(null);
    try {
      const res = await fetch("/api/v1/customer-portal/switch-account", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.data?.token) {
        const msg =
          body?.error?.message ||
          body?.message ||
          "Verification failed. Check your OTP or password for this store.";
        setSwitchError(msg);
        notify(msg, "err");
        return;
      }
      const nextTok = String(body.data.token);
      const nextStoreName = switchTarget.tenant_name;
      writeCustomerPortalToken(nextTok);
      setSwitchTarget(null);
      setSwitchOtp("");
      setSwitchPassword("");
      setPaySession(null);
      setQrUrl(null);
      setLoyaltyEntries([]);
      setAddresses([]);
      setDeletionRequest(null);
      setDeletionBlockers(null);
      setToken(nextTok);
      notify(`Switched to ${nextStoreName}.`);
    } catch {
      const msg = "Network error while switching store account.";
      setSwitchError(msg);
      notify(msg, "err");
    } finally {
      setSwitchBusy(false);
    }
  }

  async function handleOpenReceipt(saleId: string) {
    try {
      const res = await fetch(`/api/v1/customer-portal/invoices/${saleId}/receipt`, {
        credentials: "include",
        headers: { Accept: "application/json", "X-Customer-Portal-Token": token },
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.data) {
        setReceiptData(body.data);
      } else {
        notify(body?.error?.message || "Could not load invoice receipt.", "err");
      }
    } catch {
      notify("Network error loading invoice receipt.", "err");
    }
  }

  async function handleInitiatePay(e: FormEvent) {
    e.preventDefault();
    const paise = Math.round((Number(payAmountRupees) || 0) * 100);
    if (paise < 100) {
      notify("Minimum Khata payment is ₹1.00.", "err");
      return;
    }
    setPayBusy(true);
    try {
      const res = await fetch("/api/v1/customer-portal/payments/initiate", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify({ amount_paise: paise }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.data) {
        notify(body?.error?.message || body?.message || "Could not start payment.", "err");
        return;
      }
      const sess = body.data;
      setPaySession(sess);
      if (sess.qr_string) {
        const uri = await QRCode.toDataURL(sess.qr_string, { width: 210, margin: 1 }).catch(() => null);
        setQrUrl(uri);
      } else {
        setQrUrl(null);
      }
    } catch {
      notify("Network error initiating payment.", "err");
    } finally {
      setPayBusy(false);
    }
  }

  async function handleVerifyPayment(mode: "gateway" | "manual_utr") {
    if (!paySession?.payment_id) return;
    if (mode === "manual_utr" && !utrInput.trim()) {
      notify("Please enter your 12-digit UPI UTR / bank reference number.", "err");
      return;
    }
    setPayBusy(true);
    try {
      const res = await fetch(`/api/v1/customer-portal/payments/${paySession.payment_id}/verify`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify({
          payment_method: mode === "manual_utr" ? "manual_utr" : "upi_qr",
          reference: mode === "manual_utr" ? utrInput.trim() : paySession.transaction_id,
          provider: paySession.provider,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify(body?.error?.message || body?.message || "Payment verification failed.", "err");
        return;
      }
      notify(
        body?.data?.status === "verified"
          ? "Payment settled! Khata balance updated immediately."
          : "UTR submitted! Store cashier will confirm shortly.",
      );
      setPaySession(null);
      setQrUrl(null);
      setUtrInput("");
      await loadDashboard(token);
    } catch {
      notify("Network error verifying payment.", "err");
    } finally {
      setPayBusy(false);
    }
  }

  // Return policy helpers
  const returnsPolicy = useMemo(() => {
    const raw =
      data?.returns_policy ??
      data?.return_policy ??
      data?.store?.returns_policy ??
      data?.store?.returns ??
      null;
    if (!raw || typeof raw !== "object") {
      return {
        enabled: true,
        returnWindowDays: 7,
        eligibleOrderStatuses: ["delivered", "picked_up", "completed", "ready"],
        allowedRefundMethods: null as string[] | null,
        requireCustomerNote: false,
        policyNotice: null as string | null,
      };
    }
    return {
      enabled: raw.enabled !== false,
      returnWindowDays: Number(raw.returnWindowDays ?? raw.return_window_days ?? 7) || 7,
      eligibleOrderStatuses: Array.isArray(raw.eligibleOrderStatuses ?? raw.eligible_order_statuses)
        ? (raw.eligibleOrderStatuses ?? raw.eligible_order_statuses).map((s: any) => String(s).toLowerCase())
        : ["delivered", "picked_up", "completed"],
      allowedRefundMethods: Array.isArray(raw.allowedRefundMethods ?? raw.allowed_refund_methods)
        ? (raw.allowedRefundMethods ?? raw.allowed_refund_methods).map((m: any) => String(m).toLowerCase())
        : null,
      requireCustomerNote: Boolean(raw.requireCustomerNote ?? raw.require_customer_note ?? false),
      policyNotice: raw.policyNotice ?? raw.policy_notice ?? null,
    };
  }, [data]);

  function getEligibleRefundMethods(order: any): RefundMethodOption[] {
    const payMethod = String(order?.payment_method || "cod").toLowerCase();
    const isCodOrOffline = ["cod", "pay_at_store", "cash", ""].includes(payMethod);
    let methods = ALL_REFUND_METHODS.filter((m) => !(isCodOrOffline && m.value === "original_gateway"));
    if (Array.isArray(returnsPolicy.allowedRefundMethods) && returnsPolicy.allowedRefundMethods.length > 0) {
      const allowedSet = new Set(returnsPolicy.allowedRefundMethods);
      const filtered = methods.filter(
        (m) =>
          allowedSet.has(m.value) ||
          (m.value === "store_credit_khata" && allowedSet.has("store_wallet")) ||
          (m.value === "store_wallet" && allowedSet.has("store_credit_khata")),
      );
      if (filtered.length > 0) methods = filtered;
    }
    return methods;
  }

  function evaluateOrderReturnStatus(ord: any): { canReturn: boolean; reason: string | null } {
    if (!returnsPolicy.enabled) {
      return { canReturn: false, reason: "Returns disabled by store" };
    }
    const status = String(ord?.status || "").toLowerCase();
    if (!returnsPolicy.eligibleOrderStatuses.includes(status)) {
      return { canReturn: false, reason: null };
    }
    if (ord?.return_eligible === false || ord?.within_return_window === false) {
      return { canReturn: false, reason: ord?.return_ineligible_reason || "Return window closed" };
    }
    const baseDate = ord?.delivered_at || ord?.completed_at || ord?.updated_at || ord?.created_at;
    if (baseDate && returnsPolicy.returnWindowDays > 0) {
      const baseMs = new Date(baseDate).getTime();
      if (!Number.isNaN(baseMs)) {
        const expiresMs = baseMs + returnsPolicy.returnWindowDays * 24 * 60 * 60 * 1000;
        if (Date.now() > expiresMs) {
          return {
            canReturn: false,
            reason: `Return window (${returnsPolicy.returnWindowDays}d) expired`,
          };
        }
      }
    }
    const lines = Array.isArray(ord?.lines) ? ord.lines : [];
    if (lines.length > 0 && lines.every((l: any) => l?.is_returnable === false)) {
      return { canReturn: false, reason: "Items are non-returnable" };
    }
    return { canReturn: true, reason: null };
  }

  function openReturnModal(ord: any) {
    const map: Record<string, number> = {};
    (ord.lines || []).forEach((l: any, idx: number) => {
      const key = getOrderLineKey(l, idx);
      const returnable = l?.is_returnable !== false;
      const maxQty = l?.returnable_qty != null ? Number(l.returnable_qty) : Number(l.qty || 1);
      map[key] = returnable && maxQty > 0 ? maxQty : 0;
    });
    const eligibleMethods = getEligibleRefundMethods(ord);
    setReturnRefundMethod(eligibleMethods[0]?.value || "store_credit_khata");
    setReturnQtyMap(map);
    setReturnNotes("");
    setReturnOrder(ord);
  }

  async function handleSubmitReturn(e: FormEvent) {
    e.preventDefault();
    if (!returnOrder) return;
    const lines = (returnOrder.lines || [])
      .map((l: any, idx: number) => {
        if (l?.is_returnable === false) return null;
        const key = getOrderLineKey(l, idx);
        const qty = Number(returnQtyMap[key] ?? 0);
        if (qty <= 0) return null;
        return {
          ...(l.id ? { order_line_id: l.id } : l.order_line_id ? { order_line_id: l.order_line_id } : {}),
          store_item_id: l.store_item_id,
          qty,
        };
      })
      .filter(Boolean);

    if (lines.length === 0) {
      notify("Select at least one returnable item quantity to return.", "err");
      return;
    }
    if (returnsPolicy.requireCustomerNote && !returnNotes.trim()) {
      notify("Please add a short note describing the reason for your return.", "err");
      return;
    }

    setReturnBusy(true);
    try {
      const res = await fetch(`/api/v1/customer-portal/orders/${returnOrder.id}/return`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify({
          reason_code: returnReason,
          refund_method: returnRefundMethod,
          customer_notes: returnNotes.trim() || null,
          lines,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify(body?.error?.message || body?.message || "Could not submit return request.", "err");
        return;
      }
      notify(`Return ${body?.data?.return?.rma_number || "request"} submitted.`);
      setReturnOrder(null);
      setReturnNotes("");
      setTab("returns");
      await loadDashboard(token);
    } catch {
      notify("Network error submitting return request.", "err");
    } finally {
      setReturnBusy(false);
    }
  }

  async function handleCreateTicket(e: FormEvent) {
    e.preventDefault();
    setTicketBusy(true);
    try {
      const res = await fetch("/api/v1/customer-portal/support/tickets", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify({
          category: ticketCategory,
          order_number: ticketOrderNum.trim() || null,
          subject: ticketSubject.trim(),
          description: ticketDesc.trim(),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify(body?.error?.message || body?.message || "Failed to create support ticket.", "err");
        return;
      }
      notify(`Support ticket ${body?.data?.ticket_number || ""} submitted.`);
      setTicketSubject("");
      setTicketDesc("");
      setTicketOrderNum("");
      await loadDashboard(token);
    } catch {
      notify("Network error creating support ticket.", "err");
    } finally {
      setTicketBusy(false);
    }
  }

  async function handleReplyTicket(ticketId: string) {
    const message = (replyTextMap[ticketId] || "").trim();
    if (!message) {
      notify("Please enter a reply message.", "err");
      return;
    }
    setReplyBusyId(ticketId);
    try {
      const res = await fetch(`/api/v1/customer-portal/support/tickets/${ticketId}/reply`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify({ message }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify(body?.error?.message || body?.message || "Could not send ticket reply.", "err");
        return;
      }
      notify("Reply sent to store support.");
      setReplyTextMap((prev) => ({ ...prev, [ticketId]: "" }));
      await loadDashboard(token);
    } catch {
      notify("Network error sending reply.", "err");
    } finally {
      setReplyBusyId(null);
    }
  }

  async function handleAddAddress(e: FormEvent) {
    e.preventDefault();
    if (!addrLine1.trim()) {
      notify("Please enter your street address.", "err");
      return;
    }
    setAddrBusy(true);
    try {
      const res = await fetch("/api/v1/customer-portal/addresses", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify({
          label: addrLabel.trim() || "Home",
          line1: addrLine1.trim(),
          line2: addrLine2.trim() || null,
          city: addrCity.trim() || null,
          state: addrState.trim() || null,
          pincode: addrPincode.trim() || null,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify(body?.error?.message || body?.message || "Could not save address.", "err");
        return;
      }
      notify("Delivery address saved.");
      setAddrLine1("");
      setAddrLine2("");
      setAddrCity("");
      setAddrState("");
      setAddrPincode("");
      await loadAddresses(token);
    } catch {
      notify("Network error saving delivery address.", "err");
    } finally {
      setAddrBusy(false);
    }
  }

  async function handleDeleteAddress(address: SavedAddress) {
    const confirmed = await confirmAction({
      title: "Delete Saved Address?",
      message: `Remove "${address.line1}" from your saved delivery addresses?`,
      confirmLabel: "Delete Address",
      tone: "danger",
    });
    if (!confirmed) return;

    setAddrDeletingId(address.id);
    try {
      const res = await fetch(`/api/v1/customer-portal/addresses/${address.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-Customer-Portal-Token": token,
        },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify(body?.error?.message || body?.message || "Could not delete address.", "err");
        return;
      }
      notify("Saved address removed.");
      await loadAddresses(token);
    } catch {
      notify("Network error removing saved address.", "err");
    } finally {
      setAddrDeletingId(null);
    }
  }

  async function handleUpdateProfile(e: FormEvent) {
    e.preventDefault();
    const trimmedPwd = editPortalPassword.trim();
    if (trimmedPwd && trimmedPwd.length < 6) {
      notify("Portal password must be at least 6 characters.", "err");
      return;
    }
    setProfileBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name: editName.trim(),
        email: editEmail.trim() || null,
        gstin: editGstin.trim() || null,
      };
      if (trimmedPwd) {
        payload.portal_password = trimmedPwd;
        payload.new_password = trimmedPwd;
      }
      const res = await fetch("/api/v1/customer-portal/profile", {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        setEditPortalPassword("");
        notify(trimmedPwd ? "Profile and portal login password updated." : "Profile updated.");
        await loadDashboard(token);
      } else {
        notify(body?.error?.message || body?.message || "Could not update profile.", "err");
      }
    } catch {
      notify("Network error updating profile.", "err");
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleSubmitDeletionRequest(e: FormEvent) {
    e.preventDefault();
    if (deletionBlockers && !deletionBlockers.can_delete) {
      notify("Please resolve all pending account balances or open orders before requesting deletion.", "err");
      return;
    }

    const confirmed = await confirmAction({
      title: "Request Permanent Account Deletion?",
      message:
        "Once approved by the store, your personal data (name, mobile, email, saved addresses, and active portal sessions) will be permanently erased. Statutory GST tax invoices and financial ledgers are retained in anonymized form.\n\nYou can cancel this request anytime while it is pending review.",
      confirmLabel: "Submit Deletion Request",
      tone: "danger",
    });
    if (!confirmed) return;

    setDeletionBusy(true);
    try {
      const res = await fetch("/api/v1/customer-portal/deletion-request", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Customer-Portal-Token": token,
        },
        body: JSON.stringify({
          reason: deletionReason.trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify(body?.error?.message || body?.message || "Could not submit deletion request.", "err");
        return;
      }
      notify("Account deletion request submitted for store review.");
      setDeletionReason("");
      await loadDeletionStatus(token);
    } catch {
      notify("Network error submitting deletion request.", "err");
    } finally {
      setDeletionBusy(false);
    }
  }

  async function handleCancelDeletionRequest() {
    const confirmed = await confirmAction({
      title: "Cancel Deletion Request?",
      message: "Withdraw your pending account deletion request and keep your customer account active?",
      confirmLabel: "Withdraw Request",
      tone: "primary",
    });
    if (!confirmed) return;

    setDeletionBusy(true);
    try {
      const res = await fetch("/api/v1/customer-portal/deletion-request", {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-Customer-Portal-Token": token,
        },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify(body?.error?.message || body?.message || "Could not withdraw deletion request.", "err");
        return;
      }
      notify("Account deletion request withdrawn.");
      await loadDeletionStatus(token);
    } catch {
      notify("Network error cancelling deletion request.", "err");
    } finally {
      setDeletionBusy(false);
    }
  }

  function exportStatementCsv() {
    const entries: any[] = data?.khata_entries || [];
    const header = "Date,Direction,Method,Reference,Note,Amount (INR),Balance After (INR)\n";
    const rows = entries
      .map((e) =>
        [
          `"${new Date(e.created_at).toLocaleString("en-IN").replace(/"/g, '""')}"`,
          e.direction,
          e.payment_method || "",
          e.reference || e.sale_number || "",
          `"${String(e.note || "").replace(/"/g, '""')}"`,
          ((e.amount_paise || 0) / 100).toFixed(2),
          e.balance_after_paise != null ? ((e.balance_after_paise || 0) / 100).toFixed(2) : "",
        ].join(","),
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `khata-statement-${data?.customer?.name || "customer"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Global search filtering across ALL tabs
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredInvoices = useMemo(() => {
    const list: any[] = data?.invoices || [];
    if (!normalizedQuery) return list;
    return list.filter(
      (i) =>
        String(i.number || "").toLowerCase().includes(normalizedQuery) ||
        String(i.status || "").toLowerCase().includes(normalizedQuery) ||
        (Array.isArray(i.payment_methods) &&
          i.payment_methods.some((m: string) => String(m).toLowerCase().includes(normalizedQuery))),
    );
  }, [data, normalizedQuery]);

  const filteredPortalPayments = useMemo(() => {
    const list: any[] = data?.portal_payments || [];
    if (!normalizedQuery) return list;
    return list.filter(
      (p) =>
        String(p.payment_method || "").toLowerCase().includes(normalizedQuery) ||
        String(p.reference || p.utr_reference || "").toLowerCase().includes(normalizedQuery) ||
        String(p.status || "").toLowerCase().includes(normalizedQuery) ||
        String(p.note || "").toLowerCase().includes(normalizedQuery),
    );
  }, [data, normalizedQuery]);

  const filteredKhataEntries = useMemo(() => {
    const list: any[] = data?.khata_entries || [];
    if (!normalizedQuery) return list;
    return list.filter(
      (ke) =>
        String(ke.direction || "").toLowerCase().includes(normalizedQuery) ||
        String(ke.payment_method || "").toLowerCase().includes(normalizedQuery) ||
        String(ke.source || "").toLowerCase().includes(normalizedQuery) ||
        String(ke.sale_number || "").toLowerCase().includes(normalizedQuery) ||
        String(ke.reference || "").toLowerCase().includes(normalizedQuery) ||
        String(ke.note || "").toLowerCase().includes(normalizedQuery),
    );
  }, [data, normalizedQuery]);

  const filteredOrders = useMemo(() => {
    const list: any[] = data?.orders || [];
    if (!normalizedQuery) return list;
    return list.filter(
      (o) =>
        String(o.number || "").toLowerCase().includes(normalizedQuery) ||
        String(o.status || "").toLowerCase().includes(normalizedQuery) ||
        String(o.fulfillment || "").toLowerCase().includes(normalizedQuery) ||
        (Array.isArray(o.lines) &&
          o.lines.some((l: any) => String(l.name_snapshot || l.name || "").toLowerCase().includes(normalizedQuery))),
    );
  }, [data, normalizedQuery]);

  const filteredReturns = useMemo(() => {
    const list: any[] = data?.returns || [];
    if (!normalizedQuery) return list;
    return list.filter(
      (r) =>
        String(r.rma_number || "").toLowerCase().includes(normalizedQuery) ||
        String(r.reason_code || "").toLowerCase().includes(normalizedQuery) ||
        String(r.status || "").toLowerCase().includes(normalizedQuery) ||
        String(r.refund_method || "").toLowerCase().includes(normalizedQuery) ||
        String(r.refund_status || "").toLowerCase().includes(normalizedQuery),
    );
  }, [data, normalizedQuery]);

  const filteredTickets = useMemo(() => {
    const list: any[] = data?.tickets || [];
    if (!normalizedQuery) return list;
    return list.filter(
      (t) =>
        String(t.ticket_number || "").toLowerCase().includes(normalizedQuery) ||
        String(t.subject || "").toLowerCase().includes(normalizedQuery) ||
        String(t.description || "").toLowerCase().includes(normalizedQuery) ||
        String(t.status || "").toLowerCase().includes(normalizedQuery) ||
        String(t.order_number || "").toLowerCase().includes(normalizedQuery) ||
        (Array.isArray(t.messages) &&
          t.messages.some((m: any) => String(m.body || "").toLowerCase().includes(normalizedQuery))),
    );
  }, [data, normalizedQuery]);

  const filteredLoyaltyEntries = useMemo(() => {
    if (!normalizedQuery) return loyaltyEntries;
    return loyaltyEntries.filter(
      (l) =>
        String(l.direction || "").toLowerCase().includes(normalizedQuery) ||
        String(l.note || "").toLowerCase().includes(normalizedQuery) ||
        String(l.reference || l.sale_number || "").toLowerCase().includes(normalizedQuery),
    );
  }, [loyaltyEntries, normalizedQuery]);

  const filteredAddresses = useMemo(() => {
    if (!normalizedQuery) return addresses;
    return addresses.filter(
      (a) =>
        String(a.label || "").toLowerCase().includes(normalizedQuery) ||
        String(a.line1 || "").toLowerCase().includes(normalizedQuery) ||
        String(a.line2 || "").toLowerCase().includes(normalizedQuery) ||
        String(a.city || "").toLowerCase().includes(normalizedQuery) ||
        String(a.pincode || "").toLowerCase().includes(normalizedQuery),
    );
  }, [addresses, normalizedQuery]);

  if (!hydrated) {
    return <div className="min-h-screen bg-bg" />;
  }

  // Signed-in token present, loading initial dashboard
  if (token && !data && loading) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center p-4">
        <div className="rounded-3xl border border-line bg-surface px-8 py-7 text-center shadow-lg space-y-3">
          <RefreshCw className="mx-auto h-6 w-6 animate-spin text-[#ea580c] dark:text-orange-400" />
          <div className="text-[14px] font-semibold text-ink">Loading your Customer Portal...</div>
          <p className="text-[12px] text-muted">Fetching invoices, Khata ledger, and orders.</p>
        </div>
      </div>
    );
  }

  // Non-401 dashboard error: show crisp Retry screen instead of silently bouncing to Sign In
  if (token && !data && dashboardError) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-7 shadow-xl text-center space-y-4">
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-400">
            <AlertCircle className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-[18px] font-semibold text-ink">Couldn&apos;t load your portal</h1>
            <p className="text-[13px] text-muted">{dashboardError}</p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => void loadDashboard(token)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] px-4 text-[13px] font-semibold text-white cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Customer Portal Sign-In Screen (strictly Mobile + OTP and/or Email + Password)
  if (!token || !data) {
    const bothEnabled = customerAuthCfg.mobile_otp && customerAuthCfg.email_password;
    const bothDisabled = !customerAuthCfg.mobile_otp && !customerAuthCfg.email_password;

    return (
      <div className="min-h-screen bg-bg flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-7 shadow-xl space-y-6">
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-2xl bg-[#ea580c] text-white font-bold text-lg shadow-sm">
              S
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#ea580c] dark:text-orange-400">
                Walk-in &amp; Store Customer Portal
              </div>
              <h1 className="text-xl font-semibold text-ink">Customer Sign In</h1>
            </div>
          </div>

          <p className="text-[13px] text-muted">
            Access your POS bills, Khata credit ledger, instant UPI dues settlement, online orders, and return requests.
          </p>

          {bothDisabled ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[13px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
              Customer Portal sign-in is currently disabled by the store. Please contact the store team if you need access to your invoices or Khata statement.
            </div>
          ) : (
            <>
              {bothEnabled ? (
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMethod("otp");
                      setAuthError(null);
                    }}
                    className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                      authMethod === "otp" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    Mobile + OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMethod("password");
                      setAuthError(null);
                    }}
                    className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                      authMethod === "password" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    Email &amp; Password
                  </button>
                </div>
              ) : null}

              {authError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] text-rose-700 flex items-start gap-2 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              {authMethod === "password" && customerAuthCfg.email_password ? (
                <form onSubmit={handleEmailPasswordLogin} className="space-y-4">
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1.5">
                      Registered Email Address
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={emailInput}
                        onChange={(e) => {
                          setEmailInput(e.target.value);
                          if (authError) setAuthError(null);
                        }}
                        placeholder="you@company.com"
                        className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-10 pr-3 text-[13.5px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface focus:ring-2 focus:ring-orange-100 dark:focus:ring-orange-950/60"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1.5">
                      Portal Password
                    </label>
                    <div className="relative">
                      <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
                      <input
                        type={showLoginPwd ? "text" : "password"}
                        required
                        autoComplete="current-password"
                        value={passwordInput}
                        onChange={(e) => {
                          setPasswordInput(e.target.value);
                          if (authError) setAuthError(null);
                        }}
                        placeholder="Enter your portal password"
                        className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-10 pr-10 text-[13.5px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface focus:ring-2 focus:ring-orange-100 dark:focus:ring-orange-950/60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPwd((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                        aria-label={showLoginPwd ? "Hide password" : "Show password"}
                      >
                        {showLoginPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full h-11 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white font-semibold text-[13.5px] transition disabled:opacity-60 cursor-pointer"
                  >
                    {authBusy ? "Signing in..." : "Sign In to Customer Portal"}
                  </button>
                </form>
              ) : !otpSent ? (
                <form onSubmit={handleRequestOtp} className="space-y-4">
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1.5">
                      Registered Mobile Number
                    </label>
                    <div className="relative">
                      <Phone className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
                      <input
                        type="tel"
                        inputMode="tel"
                        required
                        value={phoneInput}
                        onChange={(e) => {
                          setPhoneInput(e.target.value);
                          if (authError) setAuthError(null);
                        }}
                        placeholder="e.g. 9876543210 or +919876543210"
                        className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-10 pr-3 text-[13.5px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface focus:ring-2 focus:ring-orange-100 dark:focus:ring-orange-950/60"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full h-11 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white font-semibold text-[13.5px] transition disabled:opacity-60 cursor-pointer"
                  >
                    {authBusy ? "Sending OTP..." : "Send Verification OTP"}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  {devOtpHint && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                      Development OTP preview code:{" "}
                      <strong className="font-mono text-sm tracking-widest">{devOtpHint}</strong>
                    </div>
                  )}
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1.5">
                      6-Digit Verification Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="Enter 6-digit OTP"
                      className="h-11 w-full rounded-xl border border-line bg-bg/60 px-3.5 text-center font-mono text-lg tracking-widest text-ink outline-none focus:border-[#ea580c] focus:bg-surface focus:ring-2 focus:ring-orange-100 dark:focus:ring-orange-950/60"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setOtpSent(false);
                        setOtpInput("");
                        setAuthError(null);
                      }}
                      className="h-11 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                    >
                      Change Number
                    </button>
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="flex-1 h-11 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white font-semibold text-[13.5px] transition disabled:opacity-60 cursor-pointer"
                    >
                      {authBusy ? "Verifying..." : "Verify & Open Portal"}
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  const cust = data.customer;
  const kpis = data.kpis || {};
  const chartPoints = (data.monthly_chart || []).map((m: any) => ({
    label: m.label,
    primary: Math.round((m.invoiced_paise || 0) / 100),
    secondary: Math.round((m.paid_paise || 0) / 100),
  }));

  const storeHasDigitalPayConfigured =
    data?.payment_config?.has_gateway === true ||
    Boolean(data?.payment_config?.upi_vpa) ||
    Boolean(data?.store?.upi_vpa) ||
    data?.store?.has_online_gateway === true ||
    data?.payment_config === undefined;

  const tabTitles: Record<TabId, string> = {
    home: "Home",
    invoices: "Invoices",
    payments: "Payments",
    statement: "Statement",
    orders: "Online Orders",
    returns: "Returns & Refunds",
    loyalty: "Loyalty Points",
    addresses: "Saved Addresses",
    help: "Help & Support",
    profile: "Profile",
  };

  const activeBlockers = deletionBlockers ?? normalizeBlockers({ khata_balance_paise: cust?.khata_balance_paise ?? 0 });
  const eligibleRefundMethods = returnOrder ? getEligibleRefundMethods(returnOrder) : [];

  return (
    <>
      {/* Clean print stylesheet hiding shell/modal chrome during receipt or statement print */}
      <style>{`
        @media print {
          body { background: #ffffff !important; color: #0f172a !important; }
          .portal-print-sheet {
            position: static !important;
            max-height: none !important;
            overflow: visible !important;
            box-shadow: none !important;
            border: none !important;
            width: 100% !important;
            max-width: 100% !important;
            background: #ffffff !important;
            color: #0f172a !important;
          }
        }
      `}</style>

      <UnifiedPortalShell
        accent="orange"
        brandName={data.tenant?.name || data.store?.name || "Retail Store"}
        brandLogo={data.store?.logo_url || null}
        portalEyebrow="CLIENT PORTAL"
        activeTab={tab}
        activeLabel={tabTitles[tab]}
        onSelectTab={(id) => setTab(id as TabId)}
        userName={cust?.name || "Customer"}
        userSubtitle={cust?.phone_e164 || cust?.email}
        userRoleBadge="Walk-in Customer"
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search bills, orders, ledger, returns, tickets..."
        printHideAll={Boolean(receiptData)}
        headerActions={
          <div className="flex items-center gap-2">
            {Array.isArray(data.accounts) && data.accounts.length > 1 && (
              <select
                value={data.tenant?.id || ""}
                onChange={(e) => openSwitchStoreModal(e.target.value)}
                aria-label="Switch store account"
                className="h-8 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink outline-none focus:border-[#ea580c]"
              >
                {data.accounts.map((acc: any) => (
                  <option key={acc.customer_id} value={acc.tenant_id}>
                    {acc.tenant_name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => void loadDashboard(token)}
              className="h-8 w-8 rounded-lg border border-line bg-surface flex items-center justify-center text-muted hover:text-ink hover:bg-surface-muted cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        }
        onLogout={() => void handleLogout()}
        navGroups={[
          {
            items: [{ id: "home", label: "Home", icon: <Home className="h-4 w-4" /> }],
          },
          {
            heading: "BILLING",
            items: [
              { id: "invoices", label: "Invoices", icon: <FileText className="h-4 w-4" />, badge: filteredInvoices.length },
              { id: "payments", label: "Payments", icon: <CreditCard className="h-4 w-4" /> },
              { id: "statement", label: "Statement", icon: <Layers className="h-4 w-4" /> },
            ],
          },
          {
            heading: "SERVICES",
            items: [
              { id: "orders", label: "Online Orders", icon: <ShoppingBag className="h-4 w-4" />, badge: data.right_now?.active_orders || 0 },
              { id: "returns", label: "Returns & Refunds", icon: <RotateCcw className="h-4 w-4" />, badge: data.right_now?.pending_returns || 0 },
              { id: "loyalty", label: "Loyalty Points", icon: <Award className="h-4 w-4" />, badge: loyaltyPoints ?? cust?.loyalty_points ?? 0 },
              { id: "addresses", label: "Saved Addresses", icon: <MapPin className="h-4 w-4" /> },
            ],
          },
          {
            heading: "SUPPORT",
            items: [{ id: "help", label: "Help", icon: <HelpCircle className="h-4 w-4" />, badge: data.right_now?.open_tickets || 0 }],
          },
        ]}
      >
        {tab === "home" && (
          <div className="space-y-5">
            <div>
              <h2 className="text-[18px] font-bold text-ink">{greetingHeadline(cust?.name)}</h2>
              <p className="text-[12px] text-muted mt-0.5">{formattedToday()}</p>
            </div>

            <PortalKpiGrid
              tiles={[
                {
                  label: "Amount Due (Khata)",
                  value: formatPortalInr(kpis.amount_due_paise),
                  sublabel: (kpis.amount_due_paise || 0) > 0 ? "Payable via UPI / Bank UTR" : "Nothing outstanding",
                  icon: <IndianRupee className="h-5 w-5" />,
                  iconBg: "bg-orange-50 text-[#ea580c] dark:bg-orange-950/40 dark:text-orange-400",
                },
                {
                  label: "Invoiced this month",
                  value: formatPortalInr(kpis.invoiced_this_month_paise),
                  sublabel: new Date().toLocaleDateString("en-IN", { month: "long", year: "numeric" }),
                  icon: <FileText className="h-5 w-5" />,
                  iconBg: "bg-blue-50 text-blue-600 dark:bg-blue-950/40 dark:text-blue-400",
                },
                {
                  label: "Paid this month",
                  value: formatPortalInr(kpis.paid_this_month_paise),
                  sublabel: kpis.credit_limit_paise ? `Credit limit ${formatPortalInr(kpis.credit_limit_paise)}` : "POS + Khata collections",
                  icon: <TrendingUp className="h-5 w-5" />,
                  iconBg: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400",
                },
                {
                  label: "Total Invoices",
                  value: String(kpis.total_invoices ?? 0),
                  sublabel: `average ${formatPortalInr(kpis.avg_invoice_paise)}`,
                  icon: <Package className="h-5 w-5" />,
                  iconBg: "bg-green-50 text-green-600 dark:bg-green-950/40 dark:text-green-400",
                },
              ]}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8">
                <PortalTwelveMonthChart
                  accent="orange"
                  title="Invoiced, last 12 months"
                  subtitle="Invoiced against what was paid"
                  headlineTotal={formatPortalInr(kpis.total_invoiced_12m_paise)}
                  headlineSub={`${kpis.loyalty_points || 0} loyalty pts earned`}
                  primaryLabel="Invoiced"
                  secondaryLabel="Paid"
                  points={chartPoints}
                  footerText={`Total Invoices: ${kpis.total_invoices ?? 0} · Due: ${formatPortalInr(kpis.amount_due_paise)}`}
                />
              </div>

              <div className="lg:col-span-4">
                <PortalRightNowCard
                  items={[
                    {
                      label: "Khata invoices",
                      value: data.right_now?.unpaid_invoices ?? 0,
                      icon: <FileText className="h-3.5 w-3.5" />,
                      onClick: () => setTab("invoices"),
                    },
                    {
                      label: "Active online orders",
                      value: data.right_now?.active_orders ?? 0,
                      icon: <ShoppingBag className="h-3.5 w-3.5" />,
                      onClick: () => setTab("orders"),
                    },
                    {
                      label: "Pending returns",
                      value: data.right_now?.pending_returns ?? 0,
                      icon: <RotateCcw className="h-3.5 w-3.5" />,
                      onClick: () => setTab("returns"),
                    },
                    {
                      label: "Open support tickets",
                      value: data.right_now?.open_tickets ?? 0,
                      icon: <HelpCircle className="h-3.5 w-3.5" />,
                      onClick: () => setTab("help"),
                    },
                  ]}
                  footerLeftLabel="Khata Credit Limit"
                  footerLeftValue={
                    kpis.credit_limit_paise === 0
                      ? "Blocked (₹0)"
                      : kpis.credit_limit_paise
                        ? formatPortalInr(kpis.credit_limit_paise)
                        : "No cap"
                  }
                  footerRightLabel="Last payment"
                  footerRightValue={formatPortalInr(kpis.last_payment_paise)}
                  footerRightSub={kpis.last_payment_date ? new Date(kpis.last_payment_date).toLocaleDateString("en-IN") : "No payment yet"}
                />
              </div>
            </div>

            {(cust?.khata_balance_paise ?? 0) > 0 && (
              <div className="rounded-2xl border border-orange-200 bg-orange-50/70 p-4 flex flex-wrap items-center justify-between gap-3 dark:border-orange-900/50 dark:bg-orange-950/30">
                <div>
                  <div className="text-[13.5px] font-bold text-ink">
                    Outstanding Khata Balance: {formatPortalInr(cust.khata_balance_paise)}
                  </div>
                  <div className="text-[12px] text-muted">
                    Pay via Store UPI QR or submit your bank/UPI UTR reference to settle dues.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab("payments")}
                  className="rounded-xl bg-[#ea580c] hover:bg-[#c2410c] px-4 py-2 text-[12.5px] font-semibold text-white cursor-pointer"
                >
                  Pay Khata Due Now
                </button>
              </div>
            )}
          </div>
        )}

        {tab === "invoices" && (
          <div className="rounded-2xl border border-line bg-surface overflow-hidden">
            <div className="px-5 py-4 border-b border-line flex items-center justify-between">
              <h3 className="text-[15px] font-bold text-ink">POS &amp; Store Invoices ({filteredInvoices.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="bg-surface-muted/60 text-muted uppercase text-[10.5px] tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Bill #</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Total</th>
                    <th className="px-4 py-3">Paid Now</th>
                    <th className="px-4 py-3">On Khata</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredInvoices.map((inv: any) => (
                    <tr key={inv.id} className="hover:bg-surface-muted/35">
                      <td className="px-4 py-3 font-semibold text-ink">{inv.number}</td>
                      <td className="px-4 py-3 text-muted">{new Date(inv.created_at).toLocaleString("en-IN")}</td>
                      <td className="px-4 py-3 font-semibold text-ink tabular-nums">{formatPortalInr(inv.total_paise)}</td>
                      <td className="px-4 py-3 text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">{formatPortalInr(inv.paid_paise)}</td>
                      <td className="px-4 py-3 text-[#ea580c] dark:text-orange-400 font-medium tabular-nums">{formatPortalInr(inv.khata_charged_paise)}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold capitalize text-ink">{inv.status}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void handleOpenReceipt(inv.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                        >
                          <Printer className="h-3.5 w-3.5 text-muted" /> View Bill
                        </button>
                      </td>
                    </tr>
                  ))}
                  {filteredInvoices.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-muted">No invoices found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "payments" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 rounded-2xl border border-line bg-surface p-5 space-y-4">
              <div>
                <h3 className="text-[15px] font-bold text-ink">Settle Khata Dues</h3>
                <p className="text-[12px] text-muted mt-0.5">
                  Current Khata Balance:{" "}
                  <strong className="text-[#ea580c] dark:text-orange-400">{formatPortalInr(cust?.khata_balance_paise)}</strong>
                </p>
              </div>

              {(cust?.khata_balance_paise ?? 0) <= 0 ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-[12.5px] text-emerald-800 flex items-center gap-2 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" /> Zero dues outstanding on your Khata account!
                </div>
              ) : !paySession ? (
                <form onSubmit={handleInitiatePay} className="space-y-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1">Amount to Pay (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      max={(cust.khata_balance_paise / 100).toFixed(2)}
                      value={payAmountRupees}
                      onChange={(e) => setPayAmountRupees(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13.5px] font-semibold text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                    />
                  </div>
                  {!storeHasDigitalPayConfigured && (
                    <div className="rounded-xl border border-line bg-surface-muted/50 p-3 text-[12px] text-muted">
                      Online QR payment is not configured for this store. Start a payment reference below to transfer via bank/UPI and submit your UTR number for verification.
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={payBusy}
                    className="w-full h-10 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white text-[13px] font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {payBusy
                      ? "Preparing payment..."
                      : storeHasDigitalPayConfigured
                        ? "Generate UPI QR / Pay Dues"
                        : "Start Bank / UTR Payment"}
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-line bg-surface-muted/50 p-4 text-center space-y-2.5">
                    <div className="text-[12px] font-semibold text-muted">
                      Paying{" "}
                      <span className="text-[#ea580c] dark:text-orange-400 font-bold">
                        {formatPortalInr(paySession.amount_paise)}
                      </span>{" "}
                      to <span className="text-ink">{paySession.payee_name}</span>
                    </div>

                    {qrUrl ? (
                      <img src={qrUrl} alt="UPI QR" className="mx-auto rounded-xl border border-line bg-white p-2" />
                    ) : !paySession.gateway_configured && !paySession.vpa ? (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-left text-[12px] text-amber-900 space-y-1 dark:border-amber-900/50 dark:bg-amber-950/35 dark:text-amber-200">
                        <div className="font-semibold flex items-center gap-1.5">
                          <Building2 className="h-3.5 w-3.5 shrink-0" /> Manual Bank / UPI Transfer Instructions
                        </div>
                        <p className="text-[11.5px] opacity-90">
                          This store accepts direct bank transfer or in-store UPI settlement. Complete your transfer of{" "}
                          <strong>{formatPortalInr(paySession.amount_paise)}</strong> to{" "}
                          <strong>{paySession.payee_name}</strong>
                          {data.store?.support_phone ? ` (Contact: ${data.store.support_phone})` : ""} and submit your 12-digit UTR / bank reference below.
                        </p>
                      </div>
                    ) : null}

                    {paySession.vpa && (
                      <div className="text-[11.5px] font-mono text-ink">UPI ID: {paySession.vpa}</div>
                    )}
                    <div className="text-[11px] font-mono text-muted">Ref: {paySession.transaction_id}</div>
                  </div>

                  {paySession.gateway_configured ? (
                    <button
                      type="button"
                      disabled={payBusy}
                      onClick={() => void handleVerifyPayment("gateway")}
                      className="w-full h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {payBusy ? "Checking..." : "I Have Completed Gateway / QR Payment"}
                    </button>
                  ) : null}

                  <div className="border-t border-line pt-3 space-y-2">
                    <label className="block text-[11.5px] font-semibold text-muted">
                      {paySession.gateway_configured
                        ? "Paid via external UPI app? Submit UTR / Bank Ref:"
                        : "Enter your 12-digit UPI UTR / Bank Transfer Reference:"}
                    </label>
                    <div className="flex gap-2">
                      <input
                        value={utrInput}
                        onChange={(e) => setUtrInput(e.target.value)}
                        placeholder="12-digit UTR / Ref number"
                        className="flex-1 h-9 rounded-xl border border-line bg-bg/60 px-3 text-[12.5px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                      />
                      <button
                        type="button"
                        disabled={payBusy}
                        onClick={() => void handleVerifyPayment("manual_utr")}
                        className="h-9 rounded-xl border border-orange-200 bg-orange-50 px-3 text-[12px] font-semibold text-[#ea580c] hover:bg-orange-100 cursor-pointer disabled:opacity-60 dark:border-orange-900/60 dark:bg-orange-950/40 dark:text-orange-300 dark:hover:bg-orange-950/70"
                      >
                        Submit UTR
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={payBusy}
                    onClick={() => {
                      setPaySession(null);
                      setQrUrl(null);
                      setUtrInput("");
                    }}
                    className="w-full h-9 rounded-xl border border-line bg-surface text-[12.5px] font-semibold text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                  >
                    Cancel / Change Amount
                  </button>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 rounded-2xl border border-line bg-surface overflow-hidden">
              <div className="px-5 py-4 border-b border-line">
                <h3 className="text-[15px] font-bold text-ink">
                  Portal Payment Submissions &amp; Settlements ({filteredPortalPayments.length})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="bg-surface-muted/60 text-muted uppercase text-[10.5px]">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Method</th>
                      <th className="px-4 py-3">Reference</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {filteredPortalPayments.map((p: any) => (
                      <tr key={p.id}>
                        <td className="px-4 py-3 text-muted">{new Date(p.created_at).toLocaleString("en-IN")}</td>
                        <td className="px-4 py-3 uppercase text-[11px] font-semibold text-ink">{p.payment_method}</td>
                        <td className="px-4 py-3 font-mono text-[11.5px] text-ink">{p.utr_reference || p.reference || "—"}</td>
                        <td className="px-4 py-3 font-bold text-ink tabular-nums">{formatPortalInr(p.amount_paise)}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                              p.status === "verified"
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                                : p.status === "pending_verification"
                                  ? "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                                  : p.status === "rejected"
                                    ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                                    : "bg-surface-muted text-muted"
                            }`}
                          >
                            {String(p.status || "").replaceAll("_", " ")}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {filteredPortalPayments.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-muted">No portal payments recorded yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === "statement" && (
          <div className="portal-print-sheet rounded-2xl border border-line bg-surface overflow-hidden">
            <div className="px-5 py-4 border-b border-line flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-bold text-ink">
                  Khata Ledger Statement ({filteredKhataEntries.length})
                </h3>
                <p className="text-[12px] text-muted">
                  {data.tenant?.name || data.store?.name} · {cust?.name} ({cust?.phone_e164}) · Closing balance:{" "}
                  <strong className="text-ink">{formatPortalInr(cust?.khata_balance_paise)}</strong>
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={exportStatementCsv}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-muted" /> CSV
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] px-3 py-1.5 text-[12px] font-semibold text-white cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="bg-surface-muted/60 text-muted uppercase text-[10.5px]">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Entry</th>
                    <th className="px-4 py-3">Method / Source</th>
                    <th className="px-4 py-3">Reference / Bill</th>
                    <th className="px-4 py-3">Note</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3 text-right">Balance After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredKhataEntries.map((ke: any) => (
                    <tr key={ke.id}>
                      <td className="px-4 py-3 text-muted">{new Date(ke.created_at).toLocaleString("en-IN")}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            ke.direction === "charge"
                              ? "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                              : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                          }`}
                        >
                          {ke.direction === "charge" ? "Debit (+Due)" : "Payment (-Due)"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-muted">{ke.payment_method || "—"} · {ke.source || "pos"}</td>
                      <td className="px-4 py-3 font-mono text-[11.5px] text-ink">{ke.sale_number || ke.reference || "—"}</td>
                      <td className="px-4 py-3 text-muted">{ke.note || "—"}</td>
                      <td className={`px-4 py-3 text-right font-bold tabular-nums ${ke.direction === "charge" ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                        {ke.direction === "charge" ? "+" : "-"}
                        {formatPortalInr(ke.amount_paise)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-ink tabular-nums">
                        {ke.balance_after_paise != null ? formatPortalInr(ke.balance_after_paise) : "—"}
                      </td>
                    </tr>
                  ))}
                  {filteredKhataEntries.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-muted">No Khata entries found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "orders" && (
          <div className="space-y-4">
            {filteredOrders.map((ord: any) => {
              const retStatus = evaluateOrderReturnStatus(ord);
              return (
                <div key={ord.id} className="rounded-2xl border border-line bg-surface p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-ink">{ord.number}</span>
                      <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#ea580c] capitalize dark:bg-orange-950/40 dark:text-orange-300">
                        {ord.status}
                      </span>
                      <span className="text-[11.5px] text-muted">{ord.fulfillment}</span>
                      {ord.payment_method ? (
                        <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-semibold uppercase text-muted">
                          {String(ord.payment_method).replaceAll("_", " ")}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[12px] text-muted">
                      {new Date(ord.created_at).toLocaleString("en-IN")} · {(ord.lines || []).length} item(s) ·{" "}
                      <strong className="text-ink">{formatPortalInr(ord.total_paise)}</strong>
                    </div>
                  </div>

                  {retStatus.canReturn ? (
                    <button
                      type="button"
                      onClick={() => openReturnModal(ord)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2 text-[12.5px] font-semibold text-[#ea580c] hover:bg-orange-100 cursor-pointer dark:border-orange-900/60 dark:bg-orange-950/40 dark:text-orange-300 dark:hover:bg-orange-950/70"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Request Return / Refund
                    </button>
                  ) : retStatus.reason ? (
                    <span className="inline-flex items-center rounded-lg border border-line bg-surface-muted/60 px-2.5 py-1 text-[11.5px] font-medium text-muted">
                      {retStatus.reason}
                    </span>
                  ) : null}
                </div>
              );
            })}
            {filteredOrders.length === 0 && (
              <div className="rounded-2xl border border-line bg-surface p-10 text-center text-muted">
                No online orders found.
              </div>
            )}
          </div>
        )}

        {tab === "returns" && (
          <div className="rounded-2xl border border-line bg-surface overflow-hidden">
            <div className="px-5 py-4 border-b border-line">
              <h3 className="text-[15px] font-bold text-ink">Return &amp; Refund Requests ({filteredReturns.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12.5px]">
                <thead className="bg-surface-muted/60 text-muted uppercase text-[10.5px]">
                  <tr>
                    <th className="px-4 py-3">RMA #</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Return Status</th>
                    <th className="px-4 py-3">Refund Method</th>
                    <th className="px-4 py-3">Refund Amount</th>
                    <th className="px-4 py-3">Refund Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredReturns.map((r: any) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-bold text-ink">{r.rma_number}</td>
                      <td className="px-4 py-3 capitalize text-ink">{String(r.reason_code || "").replace(/_/g, " ")}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-orange-50 text-[#ea580c] px-2.5 py-0.5 text-[11px] font-semibold capitalize dark:bg-orange-950/40 dark:text-orange-300">
                          {r.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 capitalize text-muted">{String(r.refund_method || "").replace(/_/g, " ")}</td>
                      <td className="px-4 py-3 font-semibold text-ink tabular-nums">{formatPortalInr(r.refund_amount_paise)}</td>
                      <td className="px-4 py-3 capitalize font-medium text-ink">{r.refund_status}</td>
                    </tr>
                  ))}
                  {filteredReturns.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted">No return requests found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "loyalty" && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-line bg-surface p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-[#ea580c] dark:bg-orange-950/40 dark:text-orange-400">
                  <Award className="h-6 w-6" />
                </div>
                <div>
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                    Available Loyalty Points
                  </div>
                  <div className="text-2xl font-bold text-ink tabular-nums">
                    {(loyaltyPoints ?? cust?.loyalty_points ?? 0).toLocaleString()} <span className="text-sm font-medium text-muted">pts</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadLoyalty(token)}
                disabled={loyaltyLoading}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-muted ${loyaltyLoading ? "animate-spin" : ""}`} />
                Refresh Points
              </button>
            </div>

            <div className="rounded-2xl border border-line bg-surface overflow-hidden">
              <div className="px-5 py-4 border-b border-line">
                <h3 className="text-[15px] font-bold text-ink">Loyalty Points Ledger ({filteredLoyaltyEntries.length})</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="bg-surface-muted/60 text-muted uppercase text-[10.5px]">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Activity</th>
                      <th className="px-4 py-3">Reference / Note</th>
                      <th className="px-4 py-3 text-right">Points</th>
                      <th className="px-4 py-3 text-right">Balance After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {loyaltyLoading ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-muted">Loading loyalty ledger...</td>
                      </tr>
                    ) : filteredLoyaltyEntries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-muted">No loyalty point transactions yet.</td>
                      </tr>
                    ) : (
                      filteredLoyaltyEntries.map((entry) => {
                        const isCredit =
                          ["earn", "bonus", "refund", "credit"].includes(String(entry.direction || "").toLowerCase()) ||
                          (entry.direction === "adjust" && entry.points > 0);
                        return (
                          <tr key={entry.id}>
                            <td className="px-4 py-3 text-muted">{new Date(entry.created_at).toLocaleString("en-IN")}</td>
                            <td className="px-4 py-3">
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                                  isCredit
                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                                    : "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                                }`}
                              >
                                {String(entry.direction || "activity").replaceAll("_", " ")}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-muted">
                              {entry.sale_number || entry.reference ? (
                                <span className="font-mono text-[11.5px] text-ink mr-2">
                                  {entry.sale_number || entry.reference}
                                </span>
                              ) : null}
                              {entry.note || "—"}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-bold tabular-nums ${
                                isCredit ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {isCredit ? "+" : "-"}
                              {Math.abs(entry.points)} pts
                            </td>
                            <td className="px-4 py-3 text-right font-semibold text-ink tabular-nums">
                              {entry.balance_after != null ? `${entry.balance_after} pts` : "—"}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === "addresses" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form onSubmit={handleAddAddress} className="lg:col-span-5 rounded-2xl border border-line bg-surface p-5 space-y-3.5 h-fit">
              <h3 className="text-[15px] font-bold text-ink">Add Delivery Address</h3>
              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">Label</label>
                <input
                  value={addrLabel}
                  onChange={(e) => setAddrLabel(e.target.value)}
                  placeholder="Home, Office, etc."
                  className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">Address Line 1 *</label>
                <input
                  required
                  value={addrLine1}
                  onChange={(e) => setAddrLine1(e.target.value)}
                  placeholder="House / Flat No., Building, Street"
                  className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">Address Line 2 / Landmark</label>
                <input
                  value={addrLine2}
                  onChange={(e) => setAddrLine2(e.target.value)}
                  placeholder="Area, Locality (optional)"
                  className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-ink mb-1">City</label>
                  <input
                    value={addrCity}
                    onChange={(e) => setAddrCity(e.target.value)}
                    placeholder="City"
                    className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-ink mb-1">PIN Code</label>
                  <input
                    value={addrPincode}
                    onChange={(e) => setAddrPincode(e.target.value)}
                    placeholder="6-digit PIN"
                    className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">State (optional)</label>
                <input
                  value={addrState}
                  onChange={(e) => setAddrState(e.target.value)}
                  placeholder="State"
                  className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                />
              </div>
              <button
                type="submit"
                disabled={addrBusy}
                className="inline-flex w-full h-10 items-center justify-center gap-1.5 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white text-[13px] font-semibold cursor-pointer disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                {addrBusy ? "Saving..." : "Save Delivery Address"}
              </button>
            </form>

            <div className="lg:col-span-7 space-y-3">
              {addressesLoading ? (
                <div className="rounded-2xl border border-line bg-surface p-10 text-center text-muted">
                  Loading saved addresses...
                </div>
              ) : filteredAddresses.length === 0 ? (
                <div className="rounded-2xl border border-line bg-surface p-10 text-center text-muted">
                  No saved delivery addresses yet. Add one on the left for faster checkout.
                </div>
              ) : (
                filteredAddresses.map((addr) => (
                  <div
                    key={addr.id}
                    className="rounded-2xl border border-line bg-surface p-4 flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-[#ea580c] dark:bg-orange-950/40 dark:text-orange-400">
                        <MapPin className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-bold text-ink">{addr.label || "Delivery Address"}</span>
                          {addr.is_default ? (
                            <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                              Default
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[13px] text-ink">{addr.line1}</div>
                        {addr.line2 || addr.landmark ? (
                          <div className="text-[12px] text-muted">{[addr.line2, addr.landmark].filter(Boolean).join(", ")}</div>
                        ) : null}
                        <div className="text-[12px] text-muted">
                          {[addr.city, addr.state, addr.pincode].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={addrDeletingId === addr.id}
                      onClick={() => void handleDeleteAddress(addr)}
                      aria-label="Delete address"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 cursor-pointer disabled:opacity-50 dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-950/70"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === "help" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form onSubmit={handleCreateTicket} className="lg:col-span-5 rounded-2xl border border-line bg-surface p-5 space-y-3.5 h-fit">
              <h3 className="text-[15px] font-bold text-ink">Raise a Store Support Ticket</h3>
              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">Issue Category</label>
                <select
                  value={ticketCategory}
                  onChange={(e) => setTicketCategory(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                >
                  {(data.support_categories || []).map((c: any) => (
                    <option key={c.key} value={c.key}>{c.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">Bill / Order # (optional)</label>
                <input
                  value={ticketOrderNum}
                  onChange={(e) => setTicketOrderNum(e.target.value)}
                  placeholder="e.g. ORD-00012 or INV-0004"
                  className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">Subject</label>
                <input
                  required
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  placeholder="Brief summary of the issue"
                  className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">Details</label>
                <textarea
                  required
                  rows={4}
                  value={ticketDesc}
                  onChange={(e) => setTicketDesc(e.target.value)}
                  placeholder="Describe what happened..."
                  className="w-full rounded-xl border border-line bg-bg/60 p-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                />
              </div>
              <button
                type="submit"
                disabled={ticketBusy}
                className="w-full h-10 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white text-[13px] font-semibold cursor-pointer disabled:opacity-60"
              >
                {ticketBusy ? "Submitting..." : "Submit Ticket"}
              </button>
            </form>

            <div className="lg:col-span-7 space-y-3">
              {filteredTickets.map((t: any) => {
                const isClosed = ["resolved", "closed"].includes(String(t.status || "").toLowerCase());
                const replyBusy = replyBusyId === t.id;
                return (
                  <div key={t.id} className="rounded-2xl border border-line bg-surface p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-ink text-[13.5px]">
                        {t.ticket_number} · {t.subject}
                      </div>
                      <span className="rounded-full bg-orange-50 text-[#ea580c] px-2.5 py-0.5 text-[11px] font-semibold capitalize dark:bg-orange-950/40 dark:text-orange-300">
                        {t.status}
                      </span>
                    </div>
                    <p className="text-[12.5px] text-muted">{t.description}</p>
                    {Array.isArray(t.messages) && t.messages.length > 1 && (
                      <div className="mt-2 border-t border-line pt-2.5 space-y-1.5">
                        {t.messages.slice(1).map((m: any) => (
                          <div key={m.id} className="rounded-xl bg-surface-muted/60 px-3 py-2 text-[12px] text-ink">
                            <div className="flex items-center justify-between gap-2 mb-0.5">
                              <strong className="text-ink">{m.sender_name || (m.sender_type === "customer" ? "You" : "Store Support")}</strong>
                              {m.created_at ? (
                                <span className="text-[10.5px] text-muted">
                                  {new Date(m.created_at).toLocaleString("en-IN")}
                                </span>
                              ) : null}
                            </div>
                            <p className="text-muted">{m.body}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Customer Reply Box on open tickets */}
                    {!isClosed ? (
                      <div className="border-t border-line pt-2.5 flex gap-2">
                        <input
                          value={replyTextMap[t.id] || ""}
                          onChange={(e) => setReplyTextMap((prev) => ({ ...prev, [t.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void handleReplyTicket(t.id);
                            }
                          }}
                          placeholder="Write a reply to store support..."
                          className="flex-1 h-9 rounded-xl border border-line bg-bg/60 px-3 text-[12.5px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                        />
                        <button
                          type="button"
                          disabled={replyBusy}
                          onClick={() => void handleReplyTicket(t.id)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] px-3.5 text-[12px] font-semibold text-white cursor-pointer disabled:opacity-60"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {replyBusy ? "Sending..." : "Reply"}
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {filteredTickets.length === 0 && (
                <div className="rounded-2xl border border-line bg-surface p-10 text-center text-muted">
                  No support tickets found.
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "profile" && (
          <div className="space-y-6">
            <PortalProfileCard
              accent="orange"
              name={cust?.name || "Customer"}
              subtitle={cust?.phone_e164 || cust?.email}
              fields={[
                { label: "MOBILE NUMBER", value: cust?.phone_e164 || "—" },
                { label: "EMAIL", value: cust?.email || "Not added" },
                { label: "STORE", value: data.tenant?.name || data.store?.name || "—" },
                { label: "GSTIN", value: cust?.gstin || "—" },
                { label: "KHATA BALANCE", value: formatPortalInr(cust?.khata_balance_paise) },
                { label: "LOYALTY POINTS", value: String(loyaltyPoints ?? cust?.loyalty_points ?? 0) },
              ]}
              rightSlot={
                <form onSubmit={handleUpdateProfile} className="space-y-3.5">
                  <h3 className="text-[15px] font-bold text-ink">Update Contact Details</h3>
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1">Full Name</label>
                    <input
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1">Email</label>
                    <input
                      type="email"
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1">GSTIN (optional)</label>
                    <input
                      value={editGstin}
                      onChange={(e) => setEditGstin(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                    />
                  </div>
                  <div className="border-t border-line pt-3">
                    <label className="block text-[12px] font-semibold text-ink mb-1">
                      Portal Login Password <span className="font-normal text-muted">(optional)</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showProfilePwd ? "text" : "password"}
                        minLength={6}
                        autoComplete="new-password"
                        value={editPortalPassword}
                        onChange={(e) => setEditPortalPassword(e.target.value)}
                        placeholder="Set or change password (min 6 chars)"
                        className="h-10 w-full rounded-xl border border-line bg-bg/60 pl-3 pr-10 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                      />
                      <button
                        type="button"
                        onClick={() => setShowProfilePwd((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                        aria-label={showProfilePwd ? "Hide password" : "Show password"}
                      >
                        {showProfilePwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      Set a password to sign in using Email &amp; Password in addition to Mobile + OTP.
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={profileBusy}
                    className="rounded-xl bg-[#ea580c] hover:bg-[#c2410c] px-4 py-2 text-[13px] font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    {profileBusy ? "Saving..." : "Save Profile"}
                  </button>
                </form>
              }
            />

            {/* Danger Zone: Account Deletion Request */}
            <div className="rounded-2xl border border-rose-200 bg-surface p-6 space-y-4 dark:border-rose-900/60">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-400">
                    <UserX className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-[15px] font-bold text-ink">Danger Zone — Account Deletion</h3>
                    <p className="text-[12.5px] text-muted mt-0.5 max-w-2xl">
                      Request permanent erasure of your personal data (name, mobile number, email, saved addresses, and active portal sessions). Statutory GST tax invoices and financial ledgers are safely preserved in anonymized form.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadDeletionStatus(token)}
                  disabled={deletionLoading}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-muted hover:text-ink cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${deletionLoading ? "animate-spin" : ""}`} />
                  Recheck Eligibility
                </button>
              </div>

              {/* Live Pre-Check Blocker Pills */}
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums ${
                    activeBlockers.khata_balance_paise === 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300"
                      : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300"
                  }`}
                >
                  {activeBlockers.khata_balance_paise === 0
                    ? "Khata ₹0 ✓"
                    : `Khata ${formatPortalInr(activeBlockers.khata_balance_paise)} Due ✗`}
                </span>
                <span
                  className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums ${
                    activeBlockers.wallet_balance_paise === 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300"
                      : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300"
                  }`}
                >
                  {activeBlockers.wallet_balance_paise === 0
                    ? "Wallet ₹0 ✓"
                    : `Wallet ${formatPortalInr(activeBlockers.wallet_balance_paise)} ✗`}
                </span>
                <span
                  className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums ${
                    activeBlockers.open_orders_count === 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300"
                      : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300"
                  }`}
                >
                  {activeBlockers.open_orders_count === 0
                    ? "0 Open Orders ✓"
                    : `${activeBlockers.open_orders_count} Open Order(s) ✗`}
                </span>
                <span
                  className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums ${
                    activeBlockers.open_returns_count === 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300"
                      : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300"
                  }`}
                >
                  {activeBlockers.open_returns_count === 0
                    ? "0 Open Returns ✓"
                    : `${activeBlockers.open_returns_count} Open Return(s) ✗`}
                </span>
                <span
                  className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold tabular-nums ${
                    activeBlockers.pending_utrs_count === 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/35 dark:text-emerald-300"
                      : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/35 dark:text-rose-300"
                  }`}
                >
                  {activeBlockers.pending_utrs_count === 0
                    ? "0 Pending UTRs ✓"
                    : `${activeBlockers.pending_utrs_count} Pending UTR(s) ✗`}
                </span>
              </div>

              {deletionRequest?.status === "pending" ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex flex-wrap items-center justify-between gap-3 dark:border-amber-900/50 dark:bg-amber-950/30">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        <Clock className="h-3 w-3" /> Deletion Request Pending
                      </span>
                      {(deletionRequest.requested_at || deletionRequest.created_at) ? (
                        <span className="text-[11.5px] text-muted">
                          Submitted {new Date((deletionRequest.requested_at || deletionRequest.created_at)!).toLocaleString("en-IN")}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[12.5px] text-ink">
                      Your request is awaiting review by the store team. You can cancel anytime before it is approved.
                    </p>
                    {deletionRequest.reason ? (
                      <p className="text-[12px] text-muted">Reason: {deletionRequest.reason}</p>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    disabled={deletionBusy}
                    onClick={() => void handleCancelDeletionRequest()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
                  >
                    {deletionBusy ? "Cancelling..." : "Cancel Deletion Request"}
                  </button>
                </div>
              ) : !activeBlockers.can_delete ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5 dark:border-amber-900/50 dark:bg-amber-950/30">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                    <div className="space-y-1 text-[12.5px] text-ink">
                      {activeBlockers.khata_balance_paise > 0 ? (
                        <p>
                          Please clear your{" "}
                          <strong>{formatPortalInr(activeBlockers.khata_balance_paise)}</strong> Khata balance before requesting deletion.
                        </p>
                      ) : null}
                      {activeBlockers.wallet_balance_paise !== 0 ? (
                        <p>
                          Your store wallet balance ({formatPortalInr(activeBlockers.wallet_balance_paise)}) must be ₹0.00 before requesting deletion.
                        </p>
                      ) : null}
                      {activeBlockers.open_orders_count > 0 ? (
                        <p>
                          You have <strong>{activeBlockers.open_orders_count}</strong> open online order(s) that must be delivered or cancelled first.
                        </p>
                      ) : null}
                      {activeBlockers.open_returns_count > 0 ? (
                        <p>
                          You have <strong>{activeBlockers.open_returns_count}</strong> open return request(s) currently in progress.
                        </p>
                      ) : null}
                      {activeBlockers.pending_utrs_count > 0 ? (
                        <p>
                          You have <strong>{activeBlockers.pending_utrs_count}</strong> UTR payment submission(s) awaiting store verification.
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pl-6">
                    {activeBlockers.khata_balance_paise > 0 ? (
                      <button
                        type="button"
                        onClick={() => setTab("payments")}
                        className="rounded-lg bg-[#ea580c] hover:bg-[#c2410c] px-3 py-1.5 text-[12px] font-semibold text-white cursor-pointer"
                      >
                        Settle Khata Balance
                      </button>
                    ) : null}
                    {activeBlockers.open_orders_count > 0 ? (
                      <button
                        type="button"
                        onClick={() => setTab("orders")}
                        className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                      >
                        View Open Orders
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmitDeletionRequest} className="space-y-3">
                  {deletionRequest?.status === "rejected" ? (
                    <div className="rounded-xl border border-line bg-surface-muted/50 p-3 text-[12px] text-muted">
                      Previous deletion request was rejected
                      {deletionRequest.review_notes ? `: "${deletionRequest.review_notes}"` : "."} You may submit a new request below.
                    </div>
                  ) : null}
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1">
                      Reason for leaving <span className="font-normal text-muted">(optional)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={deletionReason}
                      onChange={(e) => setDeletionReason(e.target.value)}
                      placeholder="Let the store know why you want your account deleted..."
                      className="w-full rounded-xl border border-line bg-bg/60 p-3 text-[13px] text-ink outline-none focus:border-rose-500 focus:bg-surface"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={deletionBusy}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 text-[13px] font-semibold text-white cursor-pointer disabled:opacity-60"
                  >
                    <ShieldAlert className="h-4 w-4" />
                    {deletionBusy ? "Submitting..." : "Request Account Deletion"}
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        {/* Store Switcher Verification Modal (SEC-08 Compliant) */}
        {switchTarget && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
            <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-line pb-3">
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#ea580c] dark:text-orange-400">
                    Store Switch Verification
                  </div>
                  <h3 className="text-base font-bold text-ink">
                    Verify Account for {switchTarget.tenant_name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSwitchTarget(null)}
                  className="rounded-lg p-1 text-muted hover:text-ink cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-[12.5px] text-muted">
                For your security, switching to another store requires verifying a store-specific OTP or password.
              </p>

              <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1">
                <button
                  type="button"
                  onClick={() => {
                    setSwitchMode("otp");
                    setSwitchError(null);
                  }}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                    switchMode === "otp" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  Store OTP
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSwitchMode("password");
                    setSwitchError(null);
                  }}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                    switchMode === "password" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  Store Password
                </button>
              </div>

              {switchError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 flex items-start gap-2 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{switchError}</span>
                </div>
              )}

              <form onSubmit={handleSwitchStore} className="space-y-3.5">
                {switchMode === "otp" ? (
                  <>
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted/50 px-3 py-2.5 text-[12px]">
                      <span className="text-muted truncate">
                        Mobile: <strong className="text-ink">{switchTarget.phone_e164 || cust?.phone_e164 || "—"}</strong>
                      </span>
                      <button
                        type="button"
                        disabled={switchBusy}
                        onClick={() => void handleRequestSwitchOtp()}
                        className="shrink-0 rounded-lg bg-orange-50 border border-orange-200 px-2.5 py-1 text-[11.5px] font-semibold text-[#ea580c] hover:bg-orange-100 cursor-pointer dark:border-orange-900/60 dark:bg-orange-950/40 dark:text-orange-300"
                      >
                        {switchOtpSent ? "Resend OTP" : "Send OTP"}
                      </button>
                    </div>
                    {switchDevOtpHint && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                        Dev OTP: <strong className="font-mono tracking-widest">{switchDevOtpHint}</strong>
                      </div>
                    )}
                    <div>
                      <label className="block text-[12px] font-semibold text-ink mb-1">6-Digit OTP</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={switchOtp}
                        onChange={(e) => setSwitchOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="Enter 6-digit OTP"
                        className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-center font-mono text-base tracking-widest text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <label className="block text-[12px] font-semibold text-ink mb-1">
                      Portal Password for {switchTarget.tenant_name}
                    </label>
                    <div className="relative">
                      <input
                        type={showSwitchPwd ? "text" : "password"}
                        required
                        value={switchPassword}
                        onChange={(e) => setSwitchPassword(e.target.value)}
                        placeholder="Enter your password for this store"
                        className="h-10 w-full rounded-xl border border-line bg-bg/60 pl-3 pr-10 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSwitchPwd((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                      >
                        {showSwitchPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSwitchTarget(null)}
                    className="h-9 rounded-xl border border-line bg-surface px-4 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={switchBusy}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] px-4 text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-60"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {switchBusy ? "Verifying..." : "Verify & Switch Store"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Order Return Request Modal */}
        {returnOrder && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
            <form
              onSubmit={handleSubmitReturn}
              className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-line pb-3">
                <div>
                  <h3 className="text-base font-bold text-ink">Return Items — {returnOrder.number}</h3>
                  {returnsPolicy.policyNotice ? (
                    <p className="text-[11.5px] text-muted mt-0.5">{returnsPolicy.policyNotice}</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setReturnOrder(null)}
                  className="rounded-lg p-1 text-muted hover:text-ink cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2">
                {(returnOrder.lines || []).map((l: any, idx: number) => {
                  const lineKey = getOrderLineKey(l, idx);
                  const isReturnable = l?.is_returnable !== false;
                  const maxQty = l?.returnable_qty != null ? Number(l.returnable_qty) : Number(l.qty || 1);
                  return (
                    <div
                      key={lineKey}
                      className={`flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2.5 ${
                        isReturnable ? "bg-surface" : "bg-surface-muted/50 opacity-75"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[12.5px] font-semibold text-ink truncate">
                            {l.name_snapshot || l.name}
                          </span>
                          {!isReturnable ? (
                            <span className="shrink-0 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                              Non-returnable
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-muted">
                          Ordered: {l.qty} × {formatPortalInr(l.unit_price_paise)}
                          {l.variant_label ? ` · ${l.variant_label}` : ""}
                        </div>
                      </div>
                      <input
                        type="number"
                        min="0"
                        max={isReturnable ? maxQty : 0}
                        step="1"
                        disabled={!isReturnable || maxQty <= 0}
                        value={isReturnable ? (returnQtyMap[lineKey] ?? 0) : 0}
                        onChange={(e) => {
                          const clamped = Math.max(0, Math.min(maxQty, Number(e.target.value) || 0));
                          setReturnQtyMap((prev) => ({ ...prev, [lineKey]: clamped }));
                        }}
                        className="w-20 h-9 rounded-lg border border-line bg-bg/60 px-2 text-center text-[13px] text-ink disabled:opacity-50"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-ink mb-1">Reason</label>
                  <select
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                  >
                    <option value="damaged_item">Damaged / Broken</option>
                    <option value="wrong_item">Wrong Item Delivered</option>
                    <option value="expired_or_stale">Quality / Expiry Issue</option>
                    <option value="size_fit_issue">Size / Fit Mismatch</option>
                    <option value="no_longer_needed">Other Reason</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-ink mb-1">Refund To</label>
                  <select
                    value={returnRefundMethod}
                    onChange={(e) => setReturnRefundMethod(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                  >
                    {eligibleRefundMethods.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-ink mb-1">
                  Notes {returnsPolicy.requireCustomerNote ? "*" : "(optional)"}
                </label>
                <textarea
                  rows={2}
                  required={returnsPolicy.requireCustomerNote}
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  placeholder="Any extra context for store team..."
                  className="w-full rounded-xl border border-line bg-bg/60 p-2.5 text-[13px] text-ink outline-none focus:border-[#ea580c] focus:bg-surface"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReturnOrder(null)}
                  className="rounded-xl border border-line bg-surface px-4 py-2 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={returnBusy}
                  className="rounded-xl bg-[#ea580c] hover:bg-[#c2410c] px-4 py-2 text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {returnBusy ? "Submitting..." : "Submit Return Request"}
                </button>
              </div>
            </form>
          </div>
        )}
      </UnifiedPortalShell>

      {/* Printable Receipt Modal rendered outside UnifiedPortalShell so @media print prints ONLY the receipt */}
      {receiptData && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 print:static print:inset-auto print:bg-white print:p-0">
          <div className="portal-print-sheet w-full max-w-lg rounded-2xl border border-line bg-surface p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 className="text-base font-bold text-ink">Invoice {receiptData.number}</h3>
                <p className="text-[12px] text-muted">
                  {receiptData.store?.name}
                  {receiptData.created_at ? ` · ${new Date(receiptData.created_at).toLocaleString("en-IN")}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptData(null)}
                className="rounded-lg p-1 text-muted hover:text-ink cursor-pointer print:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-line text-[12.5px]">
              {(receiptData.lines || []).map((l: any) => (
                <div key={l.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-ink">{l.description_snapshot}</div>
                    <div className="text-[11px] text-muted">{l.qty} × {formatPortalInr(l.unit_price_paise)}</div>
                  </div>
                  <div className="font-semibold text-ink tabular-nums">{formatPortalInr(l.line_total_paise)}</div>
                </div>
              ))}
            </div>
            <div className="border-t border-line pt-3 flex items-center justify-between text-[14px] font-bold text-ink">
              <span>Grand Total</span>
              <span className="tabular-nums">{formatPortalInr(receiptData.total_paise)}</span>
            </div>
            <div className="flex justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => setReceiptData(null)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-xl bg-[#ea580c] hover:bg-[#c2410c] px-4 py-2 text-[12.5px] font-semibold text-white cursor-pointer"
              >
                Print Receipt
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
