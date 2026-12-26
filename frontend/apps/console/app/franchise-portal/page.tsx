"use client";

import { PortalOtpLoginBox } from "../components/portal-otp-login-box";
import { notify, useBrandConfig } from "@selfx/ui";
import QRCode from "qrcode";
import {
  Award,
  Boxes,
  Check,
  CreditCard,
  ExternalLink,
  FileCheck2,
  Home,
  KeyRound,
  MapPin,
  Monitor,
  Package,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShoppingBag,
  Store,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { PinMap } from "../../components/pin-map";
import {
  formatInrFromPaise,
  getXsrfToken,
  type FranchiseMaintenanceRow,
  type FranchisePaymentRow,
  type FranchisePlan,
  type FranchiseProof,
  type FranchiseSummary,
} from "../(app)/branches/franchise-types";
import {
  formattedToday,
  greetingHeadline,
  PortalKpiGrid,
  PortalProfileCard,
  PortalRightNowCard,
  PortalTwelveMonthChart,
  UnifiedPortalShell,
} from "../../components/unified-portal-shell";

type PortalInventoryItem = {
  id: string;
  sku: string;
  name: string;
  category: string;
  on_hand: number;
  reorder_point: number;
  selling_price_paise: number;
  mrp_paise: number;
  cost_paise: number;
  status: string;
  online_visible: boolean;
};

type PortalOrderItem = {
  id: string;
  number: string;
  channel: string;
  status: string;
  total_paise: number;
  customer_name: string;
  created_at: string;
};

type PortalPayload = {
  portal_token?: string;
  is_impersonating: boolean;
  access_policy: {
    portal_mandatory: boolean;
    store_console_enabled: boolean;
    pos_enabled: boolean;
    online_store_enabled: boolean;
  };
  parent_brand: {
    id?: string;
    name: string;
    slug?: string;
    email?: string;
    phone?: string;
    logo_url?: string;
    active_gateways: { provider: string; mode: string; upi_vpa?: string | null }[];
  };
  store: {
    id: string;
    name: string;
    code: string;
    public_slug?: string;
    address_line?: string | null;
    city?: string | null;
    state_code?: string | null;
    pincode?: string | null;
    gstin?: string | null;
    timezone?: string;
    status: string;
    storefront_path: string;
    terminals: { id: string; name: string; code: string; status: string }[];
  } | null;
  franchise: FranchiseSummary & { plan?: FranchisePlan | null };
  kpis: {
    today_sales_paise: number;
    month_sales_paise: number;
    total_orders: number;
    items_count: number;
    low_stock_count: number;
    stock_value_paise: number;
    estimated_royalty_paise: number;
    pending_due_paise: number;
    paid_total_paise: number;
    open_maintenance_count: number;
  };
  inventory: PortalInventoryItem[];
  recent_orders: PortalOrderItem[];
  payments: FranchisePaymentRow[];
  available_plans: FranchisePlan[];
  maintenance_logs: FranchiseMaintenanceRow[];
};

type InitiatedGatewaySession = {
  payment_id: string;
  invoice_number: string;
  amount_paise: number;
  gateway_configured: boolean;
  provider: string;
  transaction_id: string;
  qr_string?: string | null;
  vpa?: string | null;
  payee_name?: string;
  message?: string | null;
};

const FRANCHISE_TOKEN_KEY = "selfx_franchise_portal_token";
let memoryFranchiseToken = "";

function readPortalToken(): string {
  if (memoryFranchiseToken) return memoryFranchiseToken;
  if (typeof window === "undefined") return "";
  try {
    const sessionTok = window.sessionStorage.getItem(FRANCHISE_TOKEN_KEY) ?? "";
    if (sessionTok) {
      memoryFranchiseToken = sessionTok;
      return sessionTok;
    }
    // Migrate and scrub any legacy plaintext token stored in localStorage
    const legacyTok = window.localStorage.getItem(FRANCHISE_TOKEN_KEY) ?? "";
    if (legacyTok) {
      memoryFranchiseToken = legacyTok;
      window.sessionStorage.setItem(FRANCHISE_TOKEN_KEY, legacyTok);
      window.localStorage.removeItem(FRANCHISE_TOKEN_KEY);
      return legacyTok;
    }
    return "";
  } catch {
    return "";
  }
}

function writePortalToken(token: string) {
  memoryFranchiseToken = token;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(FRANCHISE_TOKEN_KEY);
    if (token) window.sessionStorage.setItem(FRANCHISE_TOKEN_KEY, token);
    else window.sessionStorage.removeItem(FRANCHISE_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

function FranchisePortalInner() {
  const params = useSearchParams();
  const franchiseIdParam = params.get("franchise_id") || "";
  const ftokenParam = params.get("ftoken") || "";

  useEffect(() => {
    if (ftokenParam) {
      writePortalToken(ftokenParam);
      if (typeof window !== "undefined") {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("ftoken");
        window.history.replaceState({}, document.title, `${cleanUrl.pathname}${cleanUrl.search}`);
      }
    }
  }, [ftokenParam]);

  const brand = useBrandConfig();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [portal, setPortal] = useState<PortalPayload | null>(null);
  const [tab, setTab] = useState<"home" | "payments" | "stock" | "orders" | "maintenance" | "map" | "profile">("home");

  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [authMethod, setAuthMethod] = useState<"password" | "otp">("password");
  const [franchiseAuthCfg, setFranchiseAuthCfg] = useState({
    email_password: true,
    mobile_otp: true,
  });

  useEffect(() => {
    fetch("/api/v1/public/portals/auth-config", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          body: {
            data?: {
              portal_auth?: {
                franchise?: {
                  email_password?: boolean;
                  mobile_otp?: boolean;
                };
              };
            };
          } | null,
        ) => {
          const f = body?.data?.portal_auth?.franchise;
          if (!f) return;
          const next = {
            email_password: f.email_password !== false,
            mobile_otp: f.mobile_otp !== false,
          };
          setFranchiseAuthCfg(next);
          if (!next.email_password && next.mobile_otp) setAuthMethod("otp");
          else if (!next.mobile_otp && next.email_password) setAuthMethod("password");
        },
      )
      .catch(() => {});
  }, []);

  const [stockSearch, setStockSearch] = useState("");
  const [editingStockId, setEditingStockId] = useState<string | null>(null);
  const [editingStockQty, setEditingStockQty] = useState("");
  const [editingReorderQty, setEditingReorderQty] = useState("");

  const [payingInvoice, setPayingInvoice] = useState<FranchisePaymentRow | null>(null);
  const [gatewaySession, setGatewaySession] = useState<InitiatedGatewaySession | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [gwReferenceInput, setGwReferenceInput] = useState("");
  const [manualUtrInput, setManualUtrInput] = useState("");
  const [initiatingPay, setInitiatingPay] = useState(false);
  const [completingPay, setCompletingPay] = useState(false);

  const [showNewMnt, setShowNewMnt] = useState(false);
  const [mntCategory, setMntCategory] = useState("equipment");
  const [mntPriority, setMntPriority] = useState("medium");
  const [mntTitle, setMntTitle] = useState("");
  const [mntDesc, setMntDesc] = useState("");
  const [submittingMnt, setSubmittingMnt] = useState(false);

  const [phoneInput, setPhoneInput] = useState("");
  const [latInput, setLatInput] = useState("");
  const [lngInput, setLngInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  function showNotice(text: string, tone: "ok" | "err" = "ok") {
    if (tone === "err") notify.error(text);
    else notify.success(text);
  }

  const loadDashboard = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const token = ftokenParam || readPortalToken();
      const qs = franchiseIdParam ? `?franchise_id=${encodeURIComponent(franchiseIdParam)}` : "";
      const headers: Record<string, string> = { Accept: "application/json" };
      if (token) headers["X-Franchise-Token"] = token;
      const res = await fetch(`/api/v1/franchise-portal/dashboard${qs}`, {
        credentials: "include",
        headers,
      });
      if (!res.ok) {
        if (res.status === 401 && !franchiseIdParam) writePortalToken("");
        setPortal(null);
        return;
      }
      const body = (await res.json()) as { data?: PortalPayload };
      if (body.data) {
        if (body.data.portal_token) writePortalToken(body.data.portal_token);
        setPortal(body.data);
        setPhoneInput(body.data.franchise.owner_phone || "");
        setLatInput(body.data.franchise.latitude != null ? String(body.data.franchise.latitude) : "");
        setLngInput(body.data.franchise.longitude != null ? String(body.data.franchise.longitude) : "");
      }
    } finally {
      setCheckingAuth(false);
    }
  }, [franchiseIdParam, ftokenParam]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  async function handlePortalLogin(e: FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    try {
      await fetch("/api/v1/platform/plans", { credentials: "include" }).catch(() => null);
      const res = await fetch("/api/v1/franchise-portal/login", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
        },
        body: JSON.stringify({ email: loginEmail.trim(), password: loginPassword }),
      });
      const body = (await res.json().catch(() => ({}))) as { data?: PortalPayload; error?: { message?: string } };
      if (!res.ok || !body.data) {
        notify.error(body?.error?.message ?? "Invalid franchise partner credentials.");
        return;
      }
      if (body.data.portal_token) writePortalToken(body.data.portal_token);
      setPortal(body.data);
      setPhoneInput(body.data.franchise.owner_phone || "");
      setLatInput(body.data.franchise.latitude != null ? String(body.data.franchise.latitude) : "");
      setLngInput(body.data.franchise.longitude != null ? String(body.data.franchise.longitude) : "");
    } catch {
      notify.error("Could not sign in to Franchise Portal.");
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    const token = readPortalToken();
    try {
      const headers: Record<string, string> = { Accept: "application/json", "X-XSRF-TOKEN": getXsrfToken() };
      if (token) headers["X-Franchise-Token"] = token;
      await fetch("/api/v1/franchise-portal/logout", { method: "POST", credentials: "include", headers });
    } finally {
      writePortalToken("");
      setPortal(null);
      setLoginPassword("");
    }
  }

  async function handleExitImpersonation() {
    const token = readPortalToken();
    const headers: Record<string, string> = { Accept: "application/json", "X-XSRF-TOKEN": getXsrfToken() };
    if (token) headers["X-Franchise-Token"] = token;
    const res = await fetch("/api/v1/franchises/stop-impersonation", { method: "POST", credentials: "include", headers });
    writePortalToken("");
    if (res.ok) window.location.href = "/branches";
  }

  async function handleOpenPayModal(invoice: FranchisePaymentRow) {
    setPayingInvoice(invoice);
    setGatewaySession(null);
    setQrDataUrl(null);
    setGwReferenceInput("");
    setManualUtrInput("");
    setInitiatingPay(true);
    try {
      const token = readPortalToken();
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getXsrfToken(),
      };
      if (token) headers["X-Franchise-Token"] = token;
      const res = await fetch(`/api/v1/franchise-portal/payments/${invoice.id}/initiate`, {
        method: "POST",
        credentials: "include",
        headers,
        body: "{}",
      });
      const body = (await res.json()) as { data?: InitiatedGatewaySession };
      if (res.ok && body.data) {
        setGatewaySession(body.data);
        setGwReferenceInput(body.data.transaction_id || "");
        if (body.data.qr_string && (body.data.qr_string.startsWith("upi://") || body.data.provider === "phonepe" || body.data.provider === "upi")) {
          const dataUri = await QRCode.toDataURL(body.data.qr_string, { width: 220, margin: 1 }).catch(() => null);
          setQrDataUrl(dataUri);
        }
      }
    } finally {
      setInitiatingPay(false);
    }
  }

  async function handleCompletePayment(mode: "gateway" | "manual_utr") {
    if (!payingInvoice || completingPay) return;
    if (mode === "manual_utr" && !manualUtrInput.trim()) {
      showNotice("Enter your 12-digit UTR / Bank transaction number.", "err");
      return;
    }
    setCompletingPay(true);
    try {
      const token = readPortalToken();
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getXsrfToken(),
      };
      if (token) headers["X-Franchise-Token"] = token;
      const res = await fetch(`/api/v1/franchise-portal/payments/${payingInvoice.id}/complete`, {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify(
          mode === "manual_utr"
            ? { provider: "manual_utr", payment_method: "manual_utr", gateway_reference: manualUtrInput.trim() }
            : {
                provider: gatewaySession?.provider || "store_owner_gateway",
                payment_method: gatewaySession?.qr_string ? "upi_qr" : "online_gateway",
                gateway_reference: gwReferenceInput.trim() || gatewaySession?.transaction_id || null,
              },
        ),
      });
      const b = await res.json().catch(() => null);
      if (res.ok) {
        setPayingInvoice(null);
        showNotice(
          mode === "manual_utr"
            ? `UTR submitted for ${payingInvoice.invoice_number}. Marked Pending Verification.`
            : `Invoice ${payingInvoice.invoice_number} paid successfully.`
        );
        await loadDashboard();
      } else {
        showNotice(b?.error?.message || "Could not complete payment verification.", "err");
      }
    } finally {
      setCompletingPay(false);
    }
  }

  async function handleAdjustStock(item: PortalInventoryItem) {
    const token = readPortalToken();
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": getXsrfToken(),
    };
    if (token) headers["X-Franchise-Token"] = token;
    const res = await fetch("/api/v1/franchise-portal/stock-adjust", {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({
        store_item_id: item.id,
        on_hand: Number(editingStockQty) || 0,
        reorder_point: Number(editingReorderQty) || item.reorder_point,
      }),
    });
    if (res.ok) {
      setEditingStockId(null);
      showNotice(`Stock updated for ${item.name}.`);
      await loadDashboard();
    } else {
      showNotice("Failed updating stock.", "err");
    }
  }

  async function handleSubmitMaintenance(e: FormEvent) {
    e.preventDefault();
    if (!mntTitle.trim()) return;
    setSubmittingMnt(true);
    try {
      const token = readPortalToken();
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getXsrfToken(),
      };
      if (token) headers["X-Franchise-Token"] = token;
      const res = await fetch("/api/v1/franchise-portal/maintenance", {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({ category: mntCategory, priority: mntPriority, title: mntTitle.trim(), description: mntDesc.trim() }),
      });
      if (res.ok) {
        setShowNewMnt(false);
        setMntTitle("");
        setMntDesc("");
        showNotice("Maintenance ticket sent to brand operations team.");
        await loadDashboard();
      }
    } finally {
      setSubmittingMnt(false);
    }
  }

  async function handleSavePortalProfile(updatedProofs?: FranchiseProof[]) {
    setSavingProfile(true);
    try {
      const token = readPortalToken();
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getXsrfToken(),
      };
      if (token) headers["X-Franchise-Token"] = token;
      const res = await fetch("/api/v1/franchise-portal/profile", {
        method: "PUT",
        credentials: "include",
        headers,
        body: JSON.stringify({
          owner_phone: phoneInput || null,
          latitude: latInput ? Number(latInput) : null,
          longitude: lngInput ? Number(lngInput) : null,
          proofs: updatedProofs ?? portal?.franchise.proofs,
          new_password: newPasswordInput.trim().length >= 6 ? newPasswordInput.trim() : undefined,
        }),
      });
      if (res.ok) {
        setNewPasswordInput("");
        showNotice("Franchise partner profile saved.");
        await loadDashboard();
      }
    } finally {
      setSavingProfile(false);
    }
  }

  function handleProofUpload(key: string, file: File | null) {
    if (!file || !portal) return;
    if (file.size > 1_800_000) {
      showNotice("Attachment must be under 1.8 MB.", "err");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      const updated = (portal.franchise.proofs ?? []).map((p) =>
        p.key === key ? { ...p, file_data: dataUrl, file_name: file.name, updated_at: new Date().toISOString() } : p,
      );
      void handleSavePortalProfile(updated);
    };
    reader.readAsDataURL(file);
  }

  const filteredInventory = useMemo(() => {
    if (!portal) return [];
    if (!stockSearch.trim()) return portal.inventory;
    const q = stockSearch.toLowerCase().trim();
    return portal.inventory.filter(
      (i) => i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q) || i.category.toLowerCase().includes(q),
    );
  }, [portal, stockSearch]);

  const monthlyChart = useMemo(() => {
    const map: Record<string, { label: string; primary: number; secondary: number }> = {};
    const now = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      map[k] = { label: d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" }), primary: 0, secondary: 0 };
    }
    for (const inv of portal?.payments ?? []) {
      const d = new Date((inv as any).created_at || inv.due_date || new Date());
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (map[k]) {
        map[k].primary += Math.round((inv.total_paise || 0) / 100);
        if (inv.status === "paid") map[k].secondary += Math.round((inv.total_paise || 0) / 100);
      }
    }
    return Object.values(map);
  }, [portal]);

  if (checkingAuth) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f8f9fa]">
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600">
          <RefreshCw size={16} className="animate-spin text-[#ea580c]" />
          Loading Franchise Partner Portal...
        </div>
      </main>
    );
  }

  if (!portal) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f8f9fa] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm space-y-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <img src={brand.logo_light_url || "/logo.png"} alt={brand.app_name} className="h-9 w-auto object-contain" />
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#ea580c] border border-orange-200">
              <Award size={11} /> Franchise Portal
            </span>
          </div>
          <div>
            <h1 className="text-[20px] font-semibold text-ink">Franchise Partner Sign In</h1>
            <p className="mt-1 text-[13px] text-muted">
              {franchiseAuthCfg.email_password && franchiseAuthCfg.mobile_otp
                ? "Sign in with your Email & Password or Mobile + OTP."
                : franchiseAuthCfg.email_password
                  ? "Sign in with your franchise Email & Password."
                  : franchiseAuthCfg.mobile_otp
                    ? "Sign in with your registered Mobile Number + OTP."
                    : "Franchise Portal sign-in is currently disabled."}
            </p>
          </div>
          {!franchiseAuthCfg.email_password && !franchiseAuthCfg.mobile_otp ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-[13px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
              All login methods for the Franchise Partner Portal are currently disabled by the brand administrator. Please contact your franchisor for access.
            </div>
          ) : (
            <>
              {franchiseAuthCfg.email_password && franchiseAuthCfg.mobile_otp ? (
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1">
                  <button
                    type="button"
                    onClick={() => setAuthMethod("password")}
                    className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                      authMethod === "password" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    Email &amp; Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMethod("otp")}
                    className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                      authMethod === "otp" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    Mobile + OTP
                  </button>
                </div>
              ) : null}
              {authMethod === "otp" && franchiseAuthCfg.mobile_otp ? (
                <PortalOtpLoginBox
                  portal="franchise"
                  accentClass="bg-accent-btn hover:opacity-95 text-accent-ink"
                  onAuthenticated={(data) => {
                    writePortalToken(data.token);
                    void loadDashboard();
                  }}
                />
              ) : (
                <form onSubmit={handlePortalLogin} className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Franchise Email</label>
                    <input
                      type="email"
                      required
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="partner@franchise.in"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Password</label>
                    <input
                      type="password"
                      required
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="••••••••"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loggingIn}
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent-btn text-[13.5px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer disabled:opacity-60"
                  >
                    {loggingIn ? <RefreshCw size={14} className="animate-spin" /> : <KeyRound size={14} />}
                    {loggingIn ? "Signing in..." : "Enter Franchise Portal"}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </main>
    );
  }

  const fr = portal.franchise;
  const st = portal.store;
  const hasFrCoords =
    typeof fr.latitude === "number" &&
    Number.isFinite(fr.latitude) &&
    typeof fr.longitude === "number" &&
    Number.isFinite(fr.longitude);
  const tabLabels = {
    home: "Home",
    payments: "Invoices & Royalty Payments",
    stock: "Outlet Inventory",
    orders: "Recent Store Orders",
    maintenance: "Maintenance & Tickets",
    map: "Outlet Location & Proof Map",
    profile: "Profile & KYC Documents",
  };

  return (
    <UnifiedPortalShell
      accent="orange"
      brandName={portal.parent_brand.name || brand.app_name}
      brandLogo={portal.parent_brand.logo_url}
      portalEyebrow="FRANCHISE PORTAL"
      activeTab={tab}
      activeLabel={tabLabels[tab]}
      onSelectTab={(id) => setTab(id as any)}
      userName={fr.owner_name || st?.name || "Franchise Partner"}
      userSubtitle={`${fr.franchise_code} · ${st?.name || "Outlet"}`}
      userRoleBadge={fr.plan?.name || "Franchise Partner"}
      searchQuery={stockSearch}
      onSearchChange={setStockSearch}
      searchPlaceholder="Search outlet SKUs..."
      onLogout={() => void handleLogout()}
      headerActions={
        <div className="flex items-center gap-2">
          {portal.access_policy.pos_enabled && (
            <a href="/pos" className="hidden sm:inline-flex h-8 items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-2.5 text-[11.5px] font-semibold text-[#ea580c]">
              <Monitor className="h-3.5 w-3.5" /> Open POS
            </a>
          )}
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="h-8 w-8 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      }
      navGroups={[
        { items: [{ id: "home", label: "Home", icon: <Home className="h-4 w-4" /> }] },
        {
          heading: "BILLING",
          items: [{ id: "payments", label: "Royalty & Payments", icon: <CreditCard className="h-4 w-4" />, badge: portal.payments.filter((p) => p.status !== "paid").length }],
        },
        {
          heading: "OPERATIONS",
          items: [
            { id: "stock", label: "Outlet Inventory", icon: <Boxes className="h-4 w-4" />, badge: portal.kpis.low_stock_count },
            { id: "orders", label: "Orders", icon: <ShoppingBag className="h-4 w-4" />, badge: portal.recent_orders.length },
            { id: "map", label: "Outlet Location", icon: <MapPin className="h-4 w-4" /> },
          ],
        },
        {
          heading: "SUPPORT",
          items: [{ id: "maintenance", label: "Maintenance Tickets", icon: <Wrench className="h-4 w-4" />, badge: portal.kpis.open_maintenance_count }],
        },
      ]}
      banner={
        portal.is_impersonating ? (
          <div className="rounded-xl bg-[#120e0b] px-4 py-2 text-white flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
            <span className="flex items-center gap-2"><ShieldAlert size={14} className="text-[#f97316]" /> Impersonating {fr.owner_name} ({fr.franchise_code})</span>
            <button type="button" onClick={() => void handleExitImpersonation()} className="rounded-lg bg-[#ea580c] px-3 py-1 text-[11.5px] font-semibold cursor-pointer">
              Exit Impersonation
            </button>
          </div>
        ) : undefined
      }
    >
      {tab === "home" && (
        <div className="space-y-5">
          <div>
            <h2 className="text-[18px] font-bold text-slate-900">{greetingHeadline(fr.owner_name)}</h2>
            <p className="text-[12px] text-slate-500 mt-0.5">{formattedToday()}</p>
          </div>

          <PortalKpiGrid
            tiles={[
              {
                label: "Amount Due to Brand",
                value: formatInrFromPaise(portal.kpis.pending_due_paise),
                sublabel: portal.kpis.pending_due_paise > 0 ? "Payable via Gateway / UTR" : "All fees cleared",
                icon: <CreditCard className="h-5 w-5" />,
                iconBg: "bg-orange-50 text-[#ea580c]",
              },
              {
                label: "Month Outlet Sales",
                value: formatInrFromPaise(portal.kpis.month_sales_paise),
                sublabel: `Today: ${formatInrFromPaise(portal.kpis.today_sales_paise)}`,
                icon: <ShoppingBag className="h-5 w-5" />,
                iconBg: "bg-blue-50 text-blue-600",
              },
              {
                label: "Paid to Brand",
                value: formatInrFromPaise(portal.kpis.paid_total_paise),
                sublabel: `Est. Royalty: ${formatInrFromPaise(portal.kpis.estimated_royalty_paise)}`,
                icon: <Check className="h-5 w-5" />,
                iconBg: "bg-emerald-50 text-emerald-600",
              },
              {
                label: "Outlet Inventory Value",
                value: formatInrFromPaise(portal.kpis.stock_value_paise),
                sublabel: `${portal.kpis.items_count} SKUs (${portal.kpis.low_stock_count} low)`,
                icon: <Package className="h-5 w-5" />,
                iconBg: "bg-amber-50 text-amber-600",
              },
            ]}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8">
              <PortalTwelveMonthChart
                accent="orange"
                title="Franchise Billing & Fees, last 12 months"
                subtitle="Billed fees & royalties vs settled payments"
                headlineTotal={formatInrFromPaise(portal.kpis.paid_total_paise + portal.kpis.pending_due_paise)}
                headlineSub={`${portal.payments.length} invoices`}
                primaryLabel="Invoiced"
                secondaryLabel="Settled"
                points={monthlyChart}
                footerText={`Total Orders: ${portal.kpis.total_orders}`}
              />
            </div>

            <div className="lg:col-span-4">
              <PortalRightNowCard
                items={[
                  { label: "Unpaid invoices", value: portal.payments.filter((p) => p.status !== "paid").length, icon: <CreditCard className="h-3.5 w-3.5" />, onClick: () => setTab("payments") },
                  { label: "Low stock items", value: portal.kpis.low_stock_count, icon: <Boxes className="h-3.5 w-3.5" />, onClick: () => setTab("stock") },
                  { label: "Recent orders", value: portal.recent_orders.length, icon: <ShoppingBag className="h-3.5 w-3.5" />, onClick: () => setTab("orders") },
                  { label: "Open maintenance tickets", value: portal.kpis.open_maintenance_count, icon: <Wrench className="h-3.5 w-3.5" />, onClick: () => setTab("maintenance") },
                ]}
                footerLeftLabel="Outlet Code"
                footerLeftValue={fr.franchise_code}
                footerRightLabel="Total Settled"
                footerRightValue={formatInrFromPaise(portal.kpis.paid_total_paise)}
                footerRightSub={fr.plan?.name || "Active Franchise"}
              />
            </div>
          </div>
        </div>
      )}

      {tab === "payments" && (
        <div className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h3 className="text-[15px] font-bold text-slate-900">Franchise Royalties, Setup & Fee Invoices</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">Fee / Plan</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {portal.payments.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-3 font-mono font-semibold">{inv.invoice_number}</td>
                    <td className="px-4 py-3"><div className="font-semibold">{inv.title}</div><div className="text-[11px] text-slate-400 capitalize">{inv.type.replace(/_/g, " ")}</div></td>
                    <td className="px-4 py-3 text-slate-500">{inv.due_date || "—"}</td>
                    <td className="px-4 py-3 font-mono font-bold">{formatInrFromPaise(inv.total_paise)}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                        inv.status === "paid"
                          ? "bg-emerald-50 text-emerald-700"
                          : inv.status === "pending_verification"
                          ? "bg-amber-50 text-amber-700"
                          : "bg-orange-50 text-[#ea580c]"
                      }`}>
                        {String(inv.status).replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {inv.status !== "paid" ? (
                        <button type="button" onClick={() => void handleOpenPayModal(inv)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#ea580c] px-3 text-[12px] font-semibold text-white hover:bg-[#c2410c] cursor-pointer">
                          <QrCode size={13} /> {inv.status === "pending_verification" ? "Update UTR / Pay" : "Pay via Gateway"}
                        </button>
                      ) : (
                        <span className="font-mono text-[11.5px] text-slate-400">Ref: {inv.gateway_reference || "Settled"}</span>
                      )}
                    </td>
                  </tr>
                ))}
                {portal.payments.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">No invoices generated yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "stock" && (
        <div className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-[15px] font-bold">Outlet Stock Ledger ({filteredInventory.length})</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10.5px]">
                <tr>
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">On Hand</th>
                  <th className="px-4 py-3">Reorder Pt</th>
                  <th className="px-4 py-3">Selling Price</th>
                  <th className="px-4 py-3 text-right">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredInventory.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3 font-mono text-slate-500">{item.sku}</td>
                    <td className="px-4 py-3 font-semibold">{item.name}</td>
                    <td className="px-4 py-3">
                      {editingStockId === item.id ? (
                        <input type="number" value={editingStockQty} onChange={(e) => setEditingStockQty(e.target.value)} className="w-20 h-8 rounded-lg border border-slate-200 px-2" />
                      ) : (
                        <span className={item.on_hand <= item.reorder_point ? "font-bold text-[#ea580c]" : "font-semibold"}>{item.on_hand}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {editingStockId === item.id ? (
                        <input type="number" value={editingReorderQty} onChange={(e) => setEditingReorderQty(e.target.value)} className="w-20 h-8 rounded-lg border border-slate-200 px-2" />
                      ) : item.reorder_point}
                    </td>
                    <td className="px-4 py-3 font-mono">{formatInrFromPaise(item.selling_price_paise)}</td>
                    <td className="px-4 py-3 text-right">
                      {editingStockId === item.id ? (
                        <div className="inline-flex gap-1.5">
                          <button type="button" onClick={() => void handleAdjustStock(item)} className="rounded-lg bg-[#ea580c] px-2.5 py-1 text-[11.5px] font-semibold text-white cursor-pointer">Save</button>
                          <button type="button" onClick={() => setEditingStockId(null)} className="rounded-lg border px-2.5 py-1 text-[11.5px] cursor-pointer">Cancel</button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => { setEditingStockId(item.id); setEditingStockQty(String(item.on_hand)); setEditingReorderQty(String(item.reorder_point)); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer">
                          <Pencil size={12} /> Adjust
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "orders" && (
        <div className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100"><h3 className="text-[15px] font-bold">Recent Outlet Orders</h3></div>
          <table className="w-full text-left text-[12.5px]">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[10.5px]">
              <tr><th className="px-4 py-3">Order #</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Channel</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Total</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {portal.recent_orders.map((o) => (
                <tr key={o.id}>
                  <td className="px-4 py-3 font-mono font-semibold">{o.number}</td>
                  <td className="px-4 py-3">{o.customer_name}</td>
                  <td className="px-4 py-3 capitalize">{o.channel}</td>
                  <td className="px-4 py-3 capitalize">{o.status}</td>
                  <td className="px-4 py-3 text-right font-mono font-bold">{formatInrFromPaise(o.total_paise)}</td>
                </tr>
              ))}
              {portal.recent_orders.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No recent orders recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === "maintenance" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[15.5px] font-bold text-slate-900">Outlet Maintenance & Brand Support</h3>
            <button type="button" onClick={() => setShowNewMnt((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-4 text-[12.5px] font-semibold text-white cursor-pointer">
              <Plus size={14} /> New Maintenance Ticket
            </button>
          </div>
          {showNewMnt && (
            <form onSubmit={handleSubmitMaintenance} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <select value={mntCategory} onChange={(e) => setMntCategory(e.target.value)} className="h-10 rounded-xl border border-slate-200 px-3 text-[13px]">
                  <option value="equipment">Store Equipment</option>
                  <option value="pos_hardware">POS Hardware / Printer</option>
                  <option value="branding">Signage & Branding</option>
                  <option value="software">Software / Billing</option>
                </select>
                <select value={mntPriority} onChange={(e) => setMntPriority(e.target.value)} className="h-10 rounded-xl border border-slate-200 px-3 text-[13px]">
                  <option value="low">Low Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="high">High Priority</option>
                </select>
              </div>
              <input required value={mntTitle} onChange={(e) => setMntTitle(e.target.value)} placeholder="Ticket title" className="h-10 w-full rounded-xl border border-slate-200 px-3 text-[13px]" />
              <textarea rows={3} value={mntDesc} onChange={(e) => setMntDesc(e.target.value)} placeholder="Describe issue..." className="w-full rounded-xl border border-slate-200 p-3 text-[13px]" />
              <button type="submit" disabled={submittingMnt} className="rounded-xl bg-[#ea580c] px-4 py-2 text-[12.5px] font-semibold text-white cursor-pointer">Submit Request</button>
            </form>
          )}
          <div className="space-y-2.5">
            {portal.maintenance_logs.map((m) => (
              <div key={m.id} className="rounded-2xl border border-slate-200 bg-white p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-slate-900 text-[13.5px]">{m.ticket_number} · {m.title}</div>
                  <div className="text-[12px] text-slate-500">{m.description}</div>
                </div>
                <span className="rounded-full bg-orange-50 text-[#ea580c] px-2.5 py-0.5 text-[11px] font-semibold capitalize">{m.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "map" && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-bold">{st?.name} · Store Location</h3>
              <p className="text-[12.5px] text-slate-500">{st?.address_line || "—"} {st?.city ? `, ${st.city}` : ""}</p>
            </div>
            {st?.storefront_path && (
              <a href={st.storefront_path} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-[12px] font-semibold text-[#ea580c]">
                Storefront <ExternalLink size={12} />
              </a>
            )}
          </div>
          {hasFrCoords && fr.latitude != null && fr.longitude != null ? (
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <PinMap lat={fr.latitude} lng={fr.longitude} className="w-full h-72" />
            </div>
          ) : (
            <div className="rounded-xl bg-slate-50 p-8 text-center text-slate-400">
              Coordinates not set. Update Latitude/Longitude in Profile.
            </div>
          )}
        </div>
      )}

      {tab === "profile" && (
        <PortalProfileCard
          accent="orange"
          name={fr.owner_name}
          subtitle={`${fr.franchise_code} · ${fr.owner_email}`}
          fields={[
            { label: "FRANCHISE CODE", value: fr.franchise_code },
            { label: "OUTLET", value: st?.name || "—" },
            { label: "PLAN", value: fr.plan?.name || "—" },
            { label: "PHONE", value: fr.owner_phone || "—" },
          ]}
          rightSlot={
            <div className="space-y-4">
              <h3 className="text-[15px] font-bold text-slate-900">Outlet Settings & KYC Proofs</h3>
              <div className="grid grid-cols-2 gap-3">
                <input value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} placeholder="Owner phone" className="h-9 rounded-xl border border-slate-200 px-3 text-[12.5px]" />
                <input type="password" value={newPasswordInput} onChange={(e) => setNewPasswordInput(e.target.value)} placeholder="New password (optional)" className="h-9 rounded-xl border border-slate-200 px-3 text-[12.5px]" />
                <input value={latInput} onChange={(e) => setLatInput(e.target.value)} placeholder="Latitude" className="h-9 rounded-xl border border-slate-200 px-3 text-[12.5px]" />
                <input value={lngInput} onChange={(e) => setLngInput(e.target.value)} placeholder="Longitude" className="h-9 rounded-xl border border-slate-200 px-3 text-[12.5px]" />
              </div>
              <button type="button" disabled={savingProfile} onClick={() => void handleSavePortalProfile()} className="rounded-xl bg-[#ea580c] px-4 py-2 text-[12.5px] font-semibold text-white cursor-pointer">
                {savingProfile ? "Saving..." : "Save Profile"}
              </button>
              <div className="border-t border-slate-100 pt-3 space-y-2">
                {(fr.proofs ?? []).map((p) => (
                  <label key={p.key} className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-[12px] cursor-pointer">
                    <span className="flex items-center gap-2 font-medium"><FileCheck2 size={14} className="text-[#ea580c]" /> {p.label || p.key} {p.file_name ? `(${p.file_name})` : ""}</span>
                    <span className="inline-flex items-center gap-1 text-[#ea580c] font-semibold"><Upload size={12} /> Upload<input type="file" className="hidden" onChange={(e) => handleProofUpload(p.key, e.target.files?.[0] ?? null)} /></span>
                  </label>
                ))}
              </div>
            </div>
          }
        />
      )}

      {payingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-[16px] font-bold">Pay Franchise Invoice</h3>
                <p className="text-[12px] text-slate-500">{payingInvoice.invoice_number} · {payingInvoice.title}</p>
              </div>
              <button type="button" onClick={() => setPayingInvoice(null)} className="cursor-pointer"><X size={18} /></button>
            </div>
            <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-4 text-center">
              <div className="text-[11px] font-semibold uppercase text-slate-500">Payable to {portal.parent_brand.name}</div>
              <div className="mt-1 text-[24px] font-bold text-[#ea580c]">{formatInrFromPaise(payingInvoice.total_paise)}</div>
            </div>
            {initiatingPay ? (
              <div className="py-8 text-center text-[13px] text-slate-500">Connecting payment gateway...</div>
            ) : (
              <div className="space-y-4">
                {qrDataUrl && (
                  <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <img src={qrDataUrl} alt="Gateway QR" className="h-44 w-44 rounded-lg border bg-white p-2" />
                    {gatewaySession?.vpa && <div className="font-mono text-[11.5px] text-slate-500">VPA: {gatewaySession.vpa}</div>}
                  </div>
                )}
                <div className="space-y-2">
                  <label className="block text-[12px] font-semibold text-slate-700">Gateway Transaction Ref</label>
                  <div className="flex gap-2">
                    <input value={gwReferenceInput} onChange={(e) => setGwReferenceInput(e.target.value)} className="flex-1 h-9 rounded-xl border border-slate-200 px-3 font-mono text-[12.5px]" />
                    <button type="button" disabled={completingPay} onClick={() => void handleCompletePayment("gateway")} className="rounded-xl bg-[#ea580c] px-3.5 text-[12px] font-semibold text-white cursor-pointer">
                      Verify Gateway
                    </button>
                  </div>
                </div>
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <label className="block text-[12px] font-semibold text-slate-700">Or submit Manual Bank / UPI UTR (Pending Verification)</label>
                  <div className="flex gap-2">
                    <input value={manualUtrInput} onChange={(e) => setManualUtrInput(e.target.value)} placeholder="12-digit UTR / IMPS Ref" className="flex-1 h-9 rounded-xl border border-slate-200 px-3 font-mono text-[12.5px]" />
                    <button type="button" disabled={completingPay} onClick={() => void handleCompletePayment("manual_utr")} className="rounded-xl border border-orange-200 bg-orange-50 px-3 text-[12px] font-semibold text-[#ea580c] cursor-pointer">
                      Submit UTR
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </UnifiedPortalShell>
  );
}

export default function FranchisePortalPage() {
  return (
    <Suspense fallback={<main className="grid min-h-screen place-items-center bg-[#f8f9fa]" />}>
      <FranchisePortalInner />
    </Suspense>
  );
}
