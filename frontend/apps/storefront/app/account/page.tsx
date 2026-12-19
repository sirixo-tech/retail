"use client";

import { GoogleSignInButton } from "@selfx/ui";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Award,
  Ban,
  Bike,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Crown,
  Download,
  Edit3,
  HelpCircle,
  Info,
  KeyRound,
  LogOut,
  MapPin,
  MessageSquare,
  Minus,
  Moon,
  Package,
  Phone,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Repeat,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Sun,
  Tag,
  Trash2,
  Truck,
  User,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StorefrontAddressSheet } from "../components/checkout/storefront-address-sheet";
import { DeliveryLocationModal } from "../components/delivery-location-modal";
import {
  resolveStorefrontFaqs,
  StorefrontSupportModal,
} from "../components/storefront-support-modal";
import {
  buildStorefrontInvoicePdfUrl,
  downloadStorefrontInvoicePdf,
  printStorefrontOrderReceipt,
  type PrintableStoreInfo,
} from "../../lib/invoice-actions";
import { sendFirebaseOtp, type FirebaseConfirmationResult } from "../lib/firebase-phone";
import { formatDriverVehicle, getOrderStatusMeta, isOrderFinished } from "../lib/order-status";
import { useSmartPoll } from "../lib/use-smart-poll";
import {
  authHeaders,
  canOrderRequestReturn,
  fetchCustomerLoyalty,
  fetchCustomerMe,
  fetchCustomerReturns,
  fetchCustomerWallet,
  fetchPublicCoupons,
  formatPaise,
  formatReturnReasonLabel,
  getEligibleReturnLinesForOrder,
  getReturnLineStatus,
  getReturnStatusMeta,
  getThemePalette,
  joinCustomerLoyalty,
  logoutStorefrontCustomer,
  mergeOrderReturns,
  normalizeLoyaltyProfile,
  normalizeReturnPolicy,
  normalizeReturnReasons,
  readActiveStoreSlug,
  readCustomerSession,
  readStoreCart,
  RETURN_REFUND_METHOD_LABELS,
  RETURN_REQUEST_TYPE_LABELS,
  saveActiveStoreSlug,
  submitOrderReturnRequest,
  uploadReturnEvidence,
  writeCustomerSession,
  writeStoreCart,
  type PaymentMethodKey,
  type StorefrontAddress,
  type StorefrontCoupon,
  type StorefrontCustomer,
  type StorefrontLoyaltyProfile,
  type StorefrontOrderRecord,
  type StorefrontReturnPolicy,
  type StorefrontReturnRecord,
  type StorefrontThemeVariant,
  type StorefrontWalletTransaction,
} from "../lib/storefront-client";
import {
  DEFAULT_STOREFRONT_CURRENCY,
  resolveStorefrontCurrency,
  type StorefrontCurrencyMeta,
} from "../lib/storefront-i18n";

function resolveThemeVariant(raw?: string | null): StorefrontThemeVariant {
  const lower = String(raw || "").toLowerCase();
  if (lower.includes("electropulse") || lower.includes("technova") || lower.includes("electronics")) return "technova";
  if (lower.includes("wonderkids") || lower.includes("littlejoy") || lower.includes("kids")) return "littlejoy";
  if (lower.includes("verdantmart") || lower.includes("freshmart") || lower.includes("organic")) return "freshmart";
  return "default";
}

const GATEWAY_LABELS: Record<PaymentMethodKey, { title: string; subtitle: string; badge: string }> = {
  razorpay: { title: "Razorpay (UPI, Cards & Netbanking)", subtitle: "Instant UPI, Cards, Wallets & Banks", badge: "RZP" },
  phonepe: { title: "PhonePe (UPI & Wallets)", subtitle: "Fast PhonePe UPI & BHIM checkout", badge: "UPI" },
  paytm: { title: "Paytm (UPI, Wallet & Cards)", subtitle: "Paytm UPI, Wallet, Cards & Banks", badge: "PTM" },
  stripe: { title: "Credit & Debit Cards (Stripe)", subtitle: "Visa, Mastercard, RuPay & Amex", badge: "CARD" },
  wallet: { title: "Store Wallet", subtitle: "Pay instantly using your available Store Wallet balance", badge: "WLT" },
  cod: { title: "Cash on Delivery", subtitle: "Pay cash at doorstep upon delivery", badge: "COD" },
};

export default function AccountPage() {
  const [storeSlug, setStoreSlug] = useState<string>("");
  const [storeName, setStoreName] = useState<string>("Online Store");
  const [storeLegalName, setStoreLegalName] = useState<string>("");
  const [storeAddress, setStoreAddress] = useState<string>("");
  const [storeCity, setStoreCity] = useState<string>("");
  const [storePincode, setStorePincode] = useState<string>("");
  const [storeGstin, setStoreGstin] = useState<string>("");
  const [storeSupportEmail, setStoreSupportEmail] = useState<string>("");
  const [storeSupportPhone, setStoreSupportPhone] = useState<string>("");
  const [storeWhatsapp, setStoreWhatsapp] = useState<string>("");
  const [storeLat, setStoreLat] = useState<number | null>(null);
  const [storeLng, setStoreLng] = useState<number | null>(null);
  const [googleMapsApiKey, setGoogleMapsApiKey] = useState<string | null>(null);
  const [currencyMeta, setCurrencyMeta] = useState<StorefrontCurrencyMeta>(DEFAULT_STOREFRONT_CURRENCY);
  const [currencySymbol, setCurrencySymbol] = useState<string>("₹");
  const [themeVariant, setThemeVariant] = useState<StorefrontThemeVariant>("default");
  const [customPrimary, setCustomPrimary] = useState<string>("");
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [enabledGateways, setEnabledGateways] = useState<PaymentMethodKey[]>([]);
  const [phoneSignInEnabled, setPhoneSignInEnabled] = useState<boolean>(true);
  const [onlineSettings, setOnlineSettings] = useState<any>(null);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [cartCount, setCartCount] = useState<number>(0);

  const [booting, setBooting] = useState<boolean>(true);
  const [customer, setCustomer] = useState<StorefrontCustomer | null>(null);
  const [addresses, setAddresses] = useState<StorefrontAddress[]>([]);
  const [orders, setOrders] = useState<StorefrontOrderRecord[]>([]);
  const [coupons, setCoupons] = useState<StorefrontCoupon[]>([]);
  const [loadingOrders, setLoadingOrders] = useState<boolean>(false);
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // OTP Auth form state
  const [phoneInput, setPhoneInput] = useState<string>("");
  const [otpSent, setOtpSent] = useState<boolean>(false);
  const [otpCode, setOtpCode] = useState<string>("");
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [resendTimer, setResendTimer] = useState<number>(0);
  const firebaseSessionRef = useRef<FirebaseConfirmationResult | null>(null);

  // Profile Edit state
  const [editProfileOpen, setEditProfileOpen] = useState<boolean>(false);
  const [editName, setEditName] = useState<string>("");
  const [editEmail, setEditEmail] = useState<string>("");
  const [editGstin, setEditGstin] = useState<string>("");
  const [savingProfile, setSavingProfile] = useState<boolean>(false);

  // Modals / Sheets
  const [addressSheetOpen, setAddressSheetOpen] = useState<boolean>(false);
  const [mapModalOpen, setMapModalOpen] = useState<boolean>(false);
  const pendingMapCbRef = useRef<
    | ((picked: {
        address: string;
        landmark?: string;
        pincode?: string;
        city?: string;
        latitude?: number | null;
        longitude?: number | null;
      }) => void)
    | null
  >(null);
  const [couponsModalOpen, setCouponsModalOpen] = useState<boolean>(false);
  const [paymentsModalOpen, setPaymentsModalOpen] = useState<boolean>(false);
  const [supportModalOpen, setSupportModalOpen] = useState<boolean>(false);
  const [walletModalOpen, setWalletModalOpen] = useState<boolean>(false);
  const [refundsModalOpen, setRefundsModalOpen] = useState<boolean>(false);
  const [highlightedReturnId, setHighlightedReturnId] = useState<string | null>(null);

  // Loyalty, Wallet & Returns state
  const [loyaltyProfile, setLoyaltyProfile] = useState<StorefrontLoyaltyProfile | null>(null);
  const [loyaltyExpanded, setLoyaltyExpanded] = useState<boolean>(false);
  const [joiningLoyalty, setJoiningLoyalty] = useState<boolean>(false);
  const [walletBalancePaise, setWalletBalancePaise] = useState<number>(0);
  const [walletTransactions, setWalletTransactions] = useState<StorefrontWalletTransaction[]>([]);
  const [loadingWallet, setLoadingWallet] = useState<boolean>(false);
  const [customerReturns, setCustomerReturns] = useState<StorefrontReturnRecord[]>([]);
  const [loadingReturns, setLoadingReturns] = useState<boolean>(false);
  const [returnPolicyFromMe, setReturnPolicyFromMe] = useState<StorefrontReturnPolicy | null>(null);

  // Return Request modal state
  const [returnOrderModal, setReturnOrderModal] = useState<StorefrontOrderRecord | null>(null);
  const [returnRequestType, setReturnRequestType] = useState<string>("return_refund");
  const [returnReason, setReturnReason] = useState<string>("damaged_item");
  const [returnRefundMethod, setReturnRefundMethod] = useState<string>("original_gateway");
  const [returnNotes, setReturnNotes] = useState<string>("");
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [returnEvidenceUrls, setReturnEvidenceUrls] = useState<string[]>([]);
  const [uploadingEvidence, setUploadingEvidence] = useState<boolean>(false);
  const [submittingReturn, setSubmittingReturn] = useState<boolean>(false);
  const [returnFeedback, setReturnFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Account Deletion Request state (#14)
  const [deletionRequest, setDeletionRequest] = useState<{
    id: string;
    status: string;
    reason?: string | null;
    requested_at?: string | null;
    review_notes?: string | null;
  } | null>(null);
  const [deletionBlockers, setDeletionBlockers] = useState<{
    khata_balance_paise: number;
    wallet_balance_paise: number;
    open_orders_count: number;
    open_returns_count: number;
    pending_utrs_count: number;
    can_delete: boolean;
  } | null>(null);
  const [loadingDeletion, setLoadingDeletion] = useState<boolean>(false);
  const [deletionModalOpen, setDeletionModalOpen] = useState<boolean>(false);
  const [deletionReason, setDeletionReason] = useState<string>("");
  const [submittingDeletion, setSubmittingDeletion] = useState<boolean>(false);

  useEffect(() => {
    try {
      setDarkMode(window.localStorage.getItem("selfx_storefront_dark_mode") === "1");
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem("selfx_storefront_dark_mode", darkMode ? "1" : "0");
    } catch {
      // ignore
    }
    document.documentElement.dataset.storefrontTheme = darkMode ? "dark" : "light";
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  useEffect(() => {
    if (resendTimer <= 0) return;
    const t = window.setInterval(() => setResendTimer((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(t);
  }, [resendTimer]);

  const palette = useMemo(() => {
    const base = getThemePalette(themeVariant, darkMode);
    if (customPrimary && /^#[0-9a-f]{3,8}$/i.test(customPrimary)) {
      return { ...base, primary: customPrimary };
    }
    return base;
  }, [themeVariant, darkMode, customPrimary]);

  const returnPolicy = useMemo(
    () => normalizeReturnPolicy(returnPolicyFromMe ?? onlineSettings?.returns),
    [returnPolicyFromMe, onlineSettings?.returns],
  );
  const returnsEnabled = returnPolicy.enabled === true;

  const openReturnsCount = useMemo(
    () =>
      customerReturns.filter(
        (r) =>
          !["refunded", "closed", "completed", "rejected", "declined", "cancelled"].includes(
            String(r.status || "").toLowerCase(),
          ),
      ).length,
    [customerReturns],
  );

  const effectiveLoyaltyProfile = useMemo<StorefrontLoyaltyProfile | null>(() => {
    if (loyaltyProfile) return loyaltyProfile;
    if (onlineSettings?.loyalty?.enabled === true && onlineSettings?.loyalty?.onlineEnabled !== false) {
      return normalizeLoyaltyProfile(
        { enabled: true, enrolled: (customer?.loyalty_points || 0) > 0, points: customer?.loyalty_points || 0 },
        onlineSettings.loyalty,
        storeName,
      );
    }
    return null;
  }, [loyaltyProfile, onlineSettings?.loyalty, customer?.loyalty_points, storeName]);

  const loadOrders = useCallback(async (slug: string) => {
    if (!slug) return;
    setLoadingOrders(true);
    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/customer/orders`, {
        credentials: "include",
        headers: authHeaders(),
      });
      if (res.ok) {
        const body = await res.json();
        setOrders(Array.isArray(body?.data?.orders) ? body.data.orders : []);
      }
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  const loadLoyalty = useCallback(
    async (slug: string, fallbackProgram?: any, sName?: string) => {
      if (!slug) return;
      const prof = await fetchCustomerLoyalty(slug, fallbackProgram ?? onlineSettings?.loyalty, sName ?? storeName);
      if (prof) {
        setLoyaltyProfile(prof);
        if (typeof prof.wallet_balance_paise === "number") {
          setWalletBalancePaise(prof.wallet_balance_paise);
        }
      }
    },
    [onlineSettings?.loyalty, storeName],
  );

  const loadWallet = useCallback(async (slug: string) => {
    if (!slug) return;
    setLoadingWallet(true);
    try {
      const res = await fetchCustomerWallet(slug);
      if (res) {
        setWalletBalancePaise(res.wallet_balance_paise);
        setWalletTransactions(res.transactions);
      }
    } finally {
      setLoadingWallet(false);
    }
  }, []);

  const loadReturns = useCallback(async (slug: string, phone?: string) => {
    if (!slug) return;
    setLoadingReturns(true);
    try {
      const list = await fetchCustomerReturns(slug, phone);
      setCustomerReturns(list);
    } finally {
      setLoadingReturns(false);
    }
  }, []);

  const loadDeletionRequest = useCallback(async (slug: string) => {
    if (!slug) return;
    setLoadingDeletion(true);
    try {
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(slug)}/customer/deletion-request`,
        {
          credentials: "include",
          headers: authHeaders(),
        },
      );
      if (res.ok) {
        const body = await res.json().catch(() => null);
        setDeletionRequest(body?.data?.request ?? null);
        setDeletionBlockers(body?.data?.blockers ?? null);
      }
    } catch {
      // ignore optional fetch failure
    } finally {
      setLoadingDeletion(false);
    }
  }, []);

  useEffect(() => {
    if (customer && storeSlug) {
      void loadDeletionRequest(storeSlug);
    } else {
      setDeletionRequest(null);
      setDeletionBlockers(null);
    }
  }, [customer, storeSlug, loadDeletionRequest]);

  const handleRequestAccountDeletion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeSlug || submittingDeletion) return;
    setSubmittingDeletion(true);
    try {
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(storeSlug)}/customer/deletion-request`,
        {
          method: "POST",
          credentials: "include",
          headers: { ...authHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({ reason: deletionReason.trim() || null }),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setStatusNotice(body?.error?.message || "Could not submit account deletion request.");
        return;
      }
      setDeletionRequest(body?.data?.request ?? null);
      setDeletionBlockers(body?.data?.blockers ?? deletionBlockers);
      setDeletionModalOpen(false);
      setDeletionReason("");
      setStatusNotice("Account deletion request submitted. The store will review and process it shortly.");
    } catch {
      setStatusNotice("Network error while submitting deletion request.");
    } finally {
      setSubmittingDeletion(false);
    }
  };

  const handleCancelDeletionRequest = async () => {
    if (!storeSlug || submittingDeletion) return;
    setSubmittingDeletion(true);
    try {
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(storeSlug)}/customer/deletion-request`,
        {
          method: "DELETE",
          credentials: "include",
          headers: authHeaders(),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setStatusNotice(body?.error?.message || "Could not withdraw deletion request.");
        return;
      }
      setDeletionRequest(null);
      setStatusNotice("Account deletion request withdrawn.");
    } catch {
      setStatusNotice("Network error while withdrawing deletion request.");
    } finally {
      setSubmittingDeletion(false);
    }
  };

  const handleJoinLoyalty = async () => {
    if (!storeSlug || joiningLoyalty) return;
    setJoiningLoyalty(true);
    try {
      const res = await joinCustomerLoyalty(storeSlug, onlineSettings?.loyalty, storeName);
      setLoyaltyProfile(res.profile);
      setCustomer((prev) => (prev ? { ...prev, loyalty_points: res.profile.points } : prev));
      setStatusNotice(res.message);
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : "Could not join the loyalty program right now.");
    } finally {
      setJoiningLoyalty(false);
    }
  };

  const storeInvoiceInfo = useMemo<PrintableStoreInfo>(
    () => ({
      name: storeName,
      legalName: storeLegalName || null,
      address: storeAddress || null,
      city: storeCity || null,
      pincode: storePincode || null,
      phone: storeSupportPhone || null,
      email: storeSupportEmail || null,
      gstin: storeGstin || null,
      currencySymbol,
      primaryColor: palette.primary,
    }),
    [
      storeName,
      storeLegalName,
      storeAddress,
      storeCity,
      storePincode,
      storeSupportPhone,
      storeSupportEmail,
      storeGstin,
      currencySymbol,
      palette.primary,
    ],
  );

  const handleDownloadInvoicePdf = async (ord: StorefrontOrderRecord) => {
    if (!storeSlug) {
      setStatusNotice("Unable to download tax invoice right now.");
      return;
    }
    const orderKey = ord.id || ord.number;
    setDownloadingInvoiceId(orderKey);
    try {
      const url = buildStorefrontInvoicePdfUrl(storeSlug, orderKey, {
        token: ord.tracking_token,
        phone: ord.customer_phone || customer?.phone,
      });
      const res = await downloadStorefrontInvoicePdf(url, `Tax-Invoice-${ord.number}.pdf`);
      if (!res.ok) {
        setStatusNotice(res.error || "Could not download tax invoice PDF.");
      }
    } finally {
      setDownloadingInvoiceId((prev) => (prev === orderKey ? null : prev));
    }
  };

  const handlePrintOrderReceipt = (ord: StorefrontOrderRecord) => {
    const res = printStorefrontOrderReceipt(
      {
        ...ord,
        customer_name: ord.customer_name || customer?.name || "Customer",
        customer_phone: ord.customer_phone || customer?.phone || null,
        customer_email: ord.customer_email || customer?.email || null,
        customer_gstin: ord.customer_gstin || ord.buyer_gstin || ord.gstin || customer?.gstin || null,
      },
      storeInvoiceInfo,
    );
    if (!res.ok) {
      setStatusNotice(res.error || "Could not open printable receipt.");
    }
  };

  const openReturnModal = (ord: StorefrontOrderRecord) => {
    const { lineStatusByItemId } = getEligibleReturnLinesForOrder(ord, customerReturns, returnPolicy);
    const initial: Record<string, number> = {};
    for (const l of ord.lines || []) {
      const sid = String(l.store_item_id || l.id || "");
      if (!sid) continue;
      const st = lineStatusByItemId[sid] ?? getReturnLineStatus(l, ord, returnPolicy);
      initial[sid] = st.eligible ? st.remainingQty : 0;
    }
    const isCodOrder = ["cod", "cash", "pay_at_store"].includes(String(ord.payment_method || "").toLowerCase());
    const allowedMethods = returnPolicy.allowedRefundMethods.filter((m) => !(isCodOrder && m === "original_gateway"));
    const reasonOptions = normalizeReturnReasons(returnPolicy.reasons);
    setReturnQtys(initial);
    setReturnRequestType(returnPolicy.allowedRequestTypes[0] || "return_refund");
    setReturnRefundMethod(allowedMethods[0] || "store_credit_khata");
    setReturnReason(reasonOptions[0]?.code || "damaged_item");
    setReturnNotes("");
    setReturnEvidenceUrls([]);
    setReturnFeedback(null);
    setReturnOrderModal(ord);
  };

  const hydrate = useCallback(async () => {
    setBooting(true);
    try {
      const params = new URLSearchParams(window.location.search);
      let activeSlug = params.get("store")?.trim() || readActiveStoreSlug("");
      if (!activeSlug) {
        const listRes = await fetch("/api/v1/public/stores", { cache: "no-store" }).catch(() => null);
        if (listRes?.ok) {
          const listBody = await listRes.json();
          activeSlug = listBody?.data?.[0]?.public_slug || "";
        }
      }
      if (!activeSlug) {
        setBooting(false);
        return;
      }
      saveActiveStoreSlug(activeSlug);
      setStoreSlug(activeSlug);

      const cartObj = readStoreCart(activeSlug);
      setCartCount(Object.values(cartObj).reduce((s, n) => s + n, 0));

      let loadedSettings: any = null;
      let loadedStoreName = "Online Store";
      const storeRes = await fetch(`/api/v1/public/stores/${encodeURIComponent(activeSlug)}`, { cache: "no-store" });
      if (storeRes.ok) {
        const sBody = await storeRes.json();
        const d = sBody?.data || {};
        const os = d.online_store_settings || {};
        const ts = d.tenant_settings || {};
        loadedSettings = os;
        loadedStoreName = os?.basics?.storeName || d.name || "Online Store";
        setOnlineSettings(os);
        setStoreName(loadedStoreName);
        setStoreLegalName(String(ts?.legalName || ts?.tradeName || ""));
        setStoreAddress(String(d.address_line || ts?.registeredAddress || os?.contact?.storeAddress || ""));
        setStoreCity(String(d.city || os?.contact?.city || ""));
        setStorePincode(String(d.pincode || os?.contact?.pincode || os?.contact?.postalCode || ""));
        setStoreGstin(String(ts?.gstin || ""));
        setStoreSupportEmail(String(os?.contact?.supportEmail || ts?.supportEmail || ""));
        setStoreSupportPhone(String(os?.contact?.supportPhone || ts?.supportPhone || d.phone || ""));
        setStoreWhatsapp(String(os?.contact?.whatsappNumber || os?.contact?.supportPhone || ""));
        setStoreLat(d.lat ?? null);
        setStoreLng(d.lng ?? null);
        setGoogleMapsApiKey(os?.contact?.googleMapsApiKey || null);
        setPhoneSignInEnabled(os?.basics?.phoneSignIn !== false);
        const variant = resolveThemeVariant(os?.basics?.storeTheme || os?.themeConfig?.activeTheme);
        setThemeVariant(variant);
        const savedColor = String(os?.basics?.primaryColor || os?.branding?.primaryColor || "").trim();
        if (/^#[0-9a-f]{3,8}$/i.test(savedColor)) setCustomPrimary(savedColor);
        const resolvedCurrency = resolveStorefrontCurrency(d);
        setCurrencyMeta(resolvedCurrency);
        setCurrencySymbol(resolvedCurrency.symbol || resolvedCurrency.code || "₹");

        const rawActive: string[] = Array.isArray(d.active_payment_gateways)
          ? d.active_payment_gateways.map((g: any) => (typeof g === "string" ? g : g?.provider)).filter(Boolean)
          : [];
        const allowed: PaymentMethodKey[] = ["razorpay", "phonepe", "paytm", "stripe", "cod"];
        const gwStatuses = d.payment_gateways_status || {};
        setEnabledGateways(allowed.filter((g) => gwStatuses[g] === "active" || rawActive.includes(g)));
      }

      const [meData, couponList] = await Promise.all([
        fetchCustomerMe(activeSlug),
        fetchPublicCoupons(activeSlug),
      ]);
      setCoupons(couponList);

      if (meData?.customer) {
        setCustomer(meData.customer);
        setAddresses(meData.addresses || []);
        setEditName(meData.customer.name || "");
        setEditEmail(meData.customer.email || "");
        setEditGstin(meData.customer.gstin || "");
        const normLoy = normalizeLoyaltyProfile(meData.loyalty, loadedSettings?.loyalty, loadedStoreName);
        if (normLoy) setLoyaltyProfile(normLoy);
        const wBal = Number(meData.wallet_balance_paise ?? meData.loyalty?.wallet_balance_paise ?? 0);
        if (Number.isFinite(wBal)) setWalletBalancePaise(Math.max(0, wBal));
        if (meData.returns_policy) setReturnPolicyFromMe(meData.returns_policy);
        void loadOrders(activeSlug);
        void loadLoyalty(activeSlug, loadedSettings?.loyalty, loadedStoreName);
        void loadWallet(activeSlug);
        void loadReturns(activeSlug, meData.customer.phone);
      } else {
        setCustomer(null);
        setAddresses([]);
        setOrders([]);
        setLoyaltyProfile(null);
        setWalletBalancePaise(0);
        setWalletTransactions([]);
        setCustomerReturns([]);
      }
    } finally {
      setBooting(false);
    }
  }, [loadOrders, loadLoyalty, loadWallet, loadReturns]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const hasActiveOrders = useMemo(
    () => orders.some((o) => !isOrderFinished(o.status)),
    [orders],
  );

  // Auto-poll every 15s while customer has active orders (pauses when tab hidden)
  useSmartPoll(
    async () => {
      if (!storeSlug || !customer || !hasActiveOrders) return;
      await loadOrders(storeSlug);
    },
    15_000,
    { enabled: Boolean(storeSlug && customer && hasActiveOrders), immediate: false },
  );

  const storeFaqs = useMemo(
    () => resolveStorefrontFaqs(onlineSettings?.helpFaqs, onlineSettings?.contact?.generalInquiries),
    [onlineSettings?.helpFaqs, onlineSettings?.contact?.generalInquiries],
  );
  const enableDarkModeToggle = onlineSettings?.appearance?.enableDarkModeToggle !== false;

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phoneInput.replace(/\D/g, "").slice(-10);
    if (digits.length !== 10) {
      setAuthError("Please enter a valid 10-digit mobile number.");
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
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
        setAuthError(body?.error?.message || body?.message || "Could not send verification code.");
        return;
      }
      if (body?.data?.status === "firebase" && body?.data?.firebase?.active) {
        firebaseSessionRef.current = await sendFirebaseOtp(body.data.firebase, digits, "account-recaptcha-container");
      }
      if (body?.data?.dev_otp) setDevOtpHint(String(body.data.dev_otp));
      setOtpSent(true);
      setResendTimer(30);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Failed to send OTP.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phoneInput.replace(/\D/g, "").slice(-10);
    const code = otpCode.replace(/\D/g, "").slice(0, 6);
    if (code.length !== 6) {
      setAuthError("Please enter the 6-digit OTP code.");
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      let idToken: string | undefined;
      if (firebaseSessionRef.current) {
        const fbRes = await firebaseSessionRef.current.confirm(code);
        idToken = fbRes.idToken;
      }
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(storeSlug)}/otp/verify`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(idToken ? { phone: digits, id_token: idToken } : { phone: digits, code }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthError(body?.error?.message || body?.message || "Invalid or expired OTP code.");
        return;
      }
      const token = String(body?.data?.customer_session_token || "");
      const authCust: StorefrontCustomer = body?.data?.customer || {
        id: body?.data?.customer_id || "",
        name: body?.data?.customer_name || "",
        phone: digits,
        email: body?.data?.email || "",
        gstin: body?.data?.gstin || "",
        loyalty_points: Number(body?.data?.loyalty_points || 0),
        google_linked: false,
      };
      const authAddrs: StorefrontAddress[] = Array.isArray(body?.data?.addresses) ? body.data.addresses : [];
      if (token) writeCustomerSession({ token, customer: authCust, addresses: authAddrs, slug: storeSlug });
      setCustomer(authCust);
      setAddresses(authAddrs);
      setEditName(authCust.name || "");
      setEditEmail(authCust.email || "");
      setEditGstin(authCust.gstin || "");
      setOtpSent(false);
      setOtpCode("");
      void loadOrders(storeSlug);
      void loadLoyalty(storeSlug);
      void loadWallet(storeSlug);
      void loadReturns(storeSlug, authCust.phone);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "OTP verification failed.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeSlug || !customer) return;
    setSavingProfile(true);
    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(storeSlug)}/customer/profile`, {
        method: "PUT",
        credentials: "include",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: editName.trim(),
          email: editEmail.trim(),
          gstin: editGstin.trim().toUpperCase(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusNotice(body?.error?.message || "Could not update profile.");
        return;
      }
      if (body?.data?.customer) {
        setCustomer(body.data.customer);
        const cur = readCustomerSession();
        if (cur) writeCustomerSession({ ...cur, customer: body.data.customer });
      }
      setEditProfileOpen(false);
      setStatusNotice("Profile updated successfully.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleReorder = (ord: StorefrontOrderRecord) => {
    if (!storeSlug || !Array.isArray(ord.lines) || ord.lines.length === 0) return;
    setReorderingId(ord.id);
    const current = readStoreCart(storeSlug);
    let added = 0;
    for (const line of ord.lines) {
      if (line.store_item_id && line.qty > 0) {
        current[line.store_item_id] = (current[line.store_item_id] || 0) + Math.max(1, Math.round(line.qty));
        added += Math.max(1, Math.round(line.qty));
      }
    }
    writeStoreCart(storeSlug, current);
    setCartCount(Object.values(current).reduce((s, n) => s + n, 0));
    setReorderingId(null);
    if (added > 0 && typeof window !== "undefined") {
      window.location.href = `/cart?store=${encodeURIComponent(storeSlug)}`;
    }
  };

  const handleSignOut = async () => {
    if (storeSlug) await logoutStorefrontCustomer(storeSlug);
    setCustomer(null);
    setAddresses([]);
    setOrders([]);
    setLoyaltyProfile(null);
    setLoyaltyExpanded(false);
    setWalletBalancePaise(0);
    setWalletTransactions([]);
    setCustomerReturns([]);
    setReturnPolicyFromMe(null);
    setWalletModalOpen(false);
    setRefundsModalOpen(false);
    setReturnOrderModal(null);
    setStatusNotice("You have signed out.");
  };

  const whatsappDigits = storeWhatsapp.replace(/\D/g, "");

  return (
    <div className="min-h-screen" style={{ backgroundColor: palette.canvas, color: palette.text }}>
      {/* Top Header */}
      <header
        className="sticky top-0 z-30 border-b"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-4">
          <Link
            href={storeSlug ? `/store/${encodeURIComponent(storeSlug)}` : "/"}
            className="inline-flex items-center gap-2 text-sm font-bold hover:opacity-80"
          >
            <ArrowLeft className="size-4" />
            <span>{storeName}</span>
          </Link>

          <div className="flex items-center gap-2">
            {enableDarkModeToggle ? (
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="grid size-9 place-items-center rounded-xl border cursor-pointer"
                style={{ borderColor: palette.border }}
                aria-label="Toggle dark mode"
              >
                {darkMode ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </button>
            ) : null}
            <Link
              href={storeSlug ? `/cart?store=${encodeURIComponent(storeSlug)}` : "/cart"}
              className="relative inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold"
              style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
            >
              <ShoppingCart className="size-4" />
              <span>Cart ({cartCount})</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-6 space-y-5">
        {statusNotice && (
          <div
            className="flex items-center justify-between rounded-2xl border px-4 py-3 text-xs font-semibold"
            style={{ backgroundColor: palette.primarySoft, borderColor: palette.primary, color: palette.primary }}
          >
            <span>{statusNotice}</span>
            <button type="button" onClick={() => setStatusNotice(null)} className="cursor-pointer">
              <X className="size-4" />
            </button>
          </div>
        )}

        {booting ? (
          <div className="py-16 text-center text-sm" style={{ color: palette.muted }}>
            Loading your account…
          </div>
        ) : !customer ? (
          /* Signed-Out View: Real Phone OTP + Google Sign-In */
          <div
            className="mx-auto max-w-md rounded-3xl border p-6 shadow-sm space-y-5"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <div className="text-center space-y-2">
              <div
                className="mx-auto flex size-14 items-center justify-center rounded-2xl"
                style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
              >
                <User className="size-7" />
              </div>
              <h1 className="text-xl font-bold">Sign in to {storeName}</h1>
              <p className="text-xs leading-relaxed" style={{ color: palette.muted }}>
                View your saved addresses, past orders (including linked guest orders), delivery dates, and rewards.
              </p>
            </div>

            {authError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {authError}
              </div>
            )}

            {phoneSignInEnabled && (
              !otpSent ? (
                <form onSubmit={handleRequestOtp} className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold">Mobile Number</label>
                    <div
                      className="flex items-center rounded-xl border px-3"
                      style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                    >
                      <span className="pr-2 text-sm font-semibold" style={{ color: palette.muted }}>
                        +91
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={phoneInput}
                        onChange={(e) => setPhoneInput(e.target.value.replace(/\D/g, "").slice(0, 10))}
                        placeholder="10-digit mobile number"
                        className="h-11 w-full bg-transparent text-sm outline-none"
                        required
                      />
                    </div>
                  </div>
                  <div id="account-recaptcha-container" />
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold shadow-sm transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    <Phone className="size-4" />
                    <span>{authBusy ? "Sending OTP…" : "Send OTP"}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-3">
                  <div className="flex items-center justify-between text-xs" style={{ color: palette.muted }}>
                    <span>Code sent to +91 {phoneInput}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpSent(false);
                        setOtpCode("");
                      }}
                      className="font-bold cursor-pointer"
                      style={{ color: palette.primary }}
                    >
                      Change
                    </button>
                  </div>
                  {devOtpHint && (
                    <div
                      className="rounded-xl px-3 py-2 text-xs font-semibold"
                      style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
                    >
                      Test OTP: <span className="font-mono">{devOtpHint}</span>
                    </div>
                  )}
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="Enter 6-digit OTP"
                    className="h-12 w-full rounded-xl border px-4 text-center font-mono text-lg font-bold tracking-[0.4em] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                    required
                  />
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold shadow-sm transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    <KeyRound className="size-4" />
                    <span>{authBusy ? "Verifying…" : "Verify & Sign In"}</span>
                  </button>
                  {resendTimer > 0 && (
                    <p className="text-center text-xs" style={{ color: palette.muted }}>
                      Resend OTP in {resendTimer}s
                    </p>
                  )}
                </form>
              )
            )}

            <div className="pt-1">
              <GoogleSignInButton
                scope="customer"
                storeSlug={storeSlug}
                enableOneTap={false}
                onSuccess={(payload: any) => {
                  const token = String(payload?.customer_session_token || "");
                  const authCust: StorefrontCustomer = payload?.customer || {
                    id: payload?.customer_id || "",
                    name: payload?.customer_name || payload?.name || "Customer",
                    phone: payload?.phone || "",
                    email: payload?.email || "",
                    gstin: payload?.gstin || "",
                    loyalty_points: Number(payload?.loyalty_points || 0),
                    google_linked: true,
                  };
                  const authAddrs: StorefrontAddress[] = Array.isArray(payload?.addresses) ? payload.addresses : [];
                  if (token) writeCustomerSession({ token, customer: authCust, addresses: authAddrs, slug: storeSlug });
                  setCustomer(authCust);
                  setAddresses(authAddrs);
                  setEditName(authCust.name || "");
                  setEditEmail(authCust.email || "");
                  setEditGstin(authCust.gstin || "");
                  void loadOrders(storeSlug);
                  void loadLoyalty(storeSlug);
                  void loadWallet(storeSlug);
                  void loadReturns(storeSlug, authCust.phone);
                }}
              />
            </div>

            <div className="flex items-center justify-center gap-1.5 text-[11px]" style={{ color: palette.muted }}>
              <ShieldCheck className="size-3.5" style={{ color: palette.success }} />
              <span>Your past guest orders on the same phone link automatically</span>
            </div>
          </div>
        ) : (
          /* Signed-In Full Profile Dashboard */
          <>
            {/* Profile Hero Card */}
            <section
              className="rounded-3xl border p-5 sm:p-6 shadow-xs"
              style={{ backgroundColor: palette.surface, borderColor: palette.border }}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div
                    className="flex size-14 shrink-0 items-center justify-center rounded-2xl text-xl font-bold"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    {(customer.name || customer.email || "C").slice(0, 1).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-lg font-bold">{customer.name || "Verified Customer"}</h1>
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: palette.successSoft, color: palette.success }}
                      >
                        <CheckCircle2 className="size-3" /> Verified
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: palette.muted }}>
                      {customer.phone && <span>+91 {customer.phone}</span>}
                      {customer.email && <span>{customer.email}</span>}
                      {customer.gstin && <span className="font-mono">GSTIN: {customer.gstin}</span>}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditProfileOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer"
                    style={{ borderColor: palette.border }}
                  >
                    <Edit3 className="size-3.5" />
                    <span>Edit Profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer hover:opacity-90"
                    style={{
                      backgroundColor: palette.isDark ? "#33121B" : "#FFF1F2",
                      borderColor: palette.isDark ? "#7F1D1D" : "#FECDD3",
                      color: palette.isDark ? "#FDA4AF" : "#BE123C",
                    }}
                  >
                    <LogOut className="size-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>

              {/* Quick Profile Action Tiles */}
              <div className={`mt-5 grid grid-cols-2 gap-3 ${returnsEnabled ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
                <button
                  type="button"
                  onClick={() => setAddressSheetOpen(true)}
                  className="flex flex-col items-start rounded-2xl border p-3.5 text-left transition hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                >
                  <MapPin className="size-5" style={{ color: palette.primary }} />
                  <div className="mt-2 text-xs font-bold">Saved Addresses</div>
                  <div className="text-[11px]" style={{ color: palette.muted }}>
                    {addresses.length} saved
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setWalletModalOpen(true);
                    void loadWallet(storeSlug);
                  }}
                  className="flex flex-col items-start rounded-2xl border p-3.5 text-left transition hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                >
                  <Wallet className="size-5" style={{ color: palette.primary }} />
                  <div className="mt-2 text-xs font-bold">Store Wallet</div>
                  <div
                    className="text-[11px] font-semibold"
                    style={{ color: walletBalancePaise > 0 ? palette.success : palette.muted }}
                  >
                    {formatPaise(walletBalancePaise, currencyMeta)} balance
                  </div>
                </button>

                {returnsEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      setHighlightedReturnId(null);
                      setRefundsModalOpen(true);
                      void loadReturns(storeSlug, customer?.phone);
                    }}
                    className="relative flex flex-col items-start rounded-2xl border p-3.5 text-left transition hover:opacity-90 cursor-pointer"
                    style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                  >
                    {openReturnsCount > 0 && (
                      <span
                        className="absolute right-2.5 top-2.5 min-w-5 h-5 rounded-full px-1.5 flex items-center justify-center text-[10px] font-extrabold"
                        style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                      >
                        {openReturnsCount}
                      </span>
                    )}
                    <RotateCcw className="size-5" style={{ color: palette.primary }} />
                    <div className="mt-2 text-xs font-bold">My Refunds</div>
                    <div className="text-[11px]" style={{ color: palette.muted }}>
                      {customerReturns.length} request{customerReturns.length === 1 ? "" : "s"}
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setCouponsModalOpen(true)}
                  className="flex flex-col items-start rounded-2xl border p-3.5 text-left transition hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                >
                  <Tag className="size-5" style={{ color: palette.primary }} />
                  <div className="mt-2 text-xs font-bold">Store Coupons</div>
                  <div className="text-[11px]" style={{ color: palette.muted }}>
                    {coupons.length} active
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPaymentsModalOpen(true)}
                  className="flex flex-col items-start rounded-2xl border p-3.5 text-left transition hover:opacity-90 cursor-pointer"
                  style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                >
                  <CreditCard className="size-5" style={{ color: palette.primary }} />
                  <div className="mt-2 text-xs font-bold">Payment Options</div>
                  <div className="text-[11px]" style={{ color: palette.muted }}>
                    {enabledGateways.length} enabled
                  </div>
                </button>
              </div>
            </section>

            {/* Live Loyalty Program Card (Hidden completely when store disabled Loyalty) */}
            {effectiveLoyaltyProfile?.enabled ? (
              !effectiveLoyaltyProfile.enrolled ? (
                <section
                  className="rounded-3xl border p-5 sm:p-6 shadow-xs space-y-4"
                  style={{ backgroundColor: palette.surface, borderColor: palette.primary }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Crown className="size-4" style={{ color: palette.primary }} />
                        <h2 className="text-base font-extrabold" style={{ color: palette.primary }}>
                          Join {effectiveLoyaltyProfile.program.programName}
                        </h2>
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                          style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
                        >
                          Free Membership
                        </span>
                      </div>
                      <p className="mt-1 text-xs" style={{ color: palette.muted }}>
                        Earn reward points on every purchase at {storeName} and redeem them for instant savings at checkout.
                      </p>
                    </div>

                    {effectiveLoyaltyProfile.program.welcomeBonusPoints > 0 && (
                      <div
                        className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold"
                        style={{
                          backgroundColor: palette.successSoft,
                          borderColor: palette.success,
                          color: palette.success,
                        }}
                      >
                        <Award className="size-4" />
                        <span>Get +{effectiveLoyaltyProfile.program.welcomeBonusPoints} pts on signup!</span>
                      </div>
                    )}
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                    <div
                      className="rounded-2xl border p-3"
                      style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                    >
                      <div className="font-bold">
                        Earn 1 pt / {currencySymbol}
                        {effectiveLoyaltyProfile.program.earnRupeesPerPoint}
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: palette.muted }}>
                        On qualifying orders
                      </div>
                    </div>
                    <div
                      className="rounded-2xl border p-3"
                      style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                    >
                      <div className="font-bold">
                        1 pt = {formatPaise(effectiveLoyaltyProfile.program.redeemPaisePerPoint, currencyMeta)}
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: palette.muted }}>
                        Instant checkout value
                      </div>
                    </div>
                    {effectiveLoyaltyProfile.program.firstOrderBonusPoints > 0 && (
                      <div
                        className="rounded-2xl border p-3"
                        style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                      >
                        <div className="font-bold">
                          +{effectiveLoyaltyProfile.program.firstOrderBonusPoints} pts Bonus
                        </div>
                        <div className="text-[11px] mt-0.5" style={{ color: palette.muted }}>
                          On your first order
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={joiningLoyalty}
                    onClick={() => void handleJoinLoyalty()}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl px-5 text-xs font-extrabold shadow-sm transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    <Award className="size-4" />
                    <span>
                      {joiningLoyalty ? "Enrolling…" : `Join ${effectiveLoyaltyProfile.program.programName}`}
                    </span>
                  </button>
                </section>
              ) : (
                <section
                  className="rounded-3xl border shadow-xs overflow-hidden"
                  style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                >
                  <button
                    type="button"
                    onClick={() => setLoyaltyExpanded((v) => !v)}
                    className="w-full p-5 sm:p-6 text-left cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Award className="size-5" style={{ color: palette.primary }} />
                        <h2 className="text-base font-extrabold" style={{ color: palette.primary }}>
                          {effectiveLoyaltyProfile.program.programName}
                        </h2>
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                          style={{ backgroundColor: palette.successSoft, color: palette.success }}
                        >
                          MEMBER
                        </span>
                      </div>
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold" style={{ color: palette.primary }}>
                        <span>{loyaltyExpanded ? "Hide Details" : "Rules & History"}</span>
                        <ChevronDown
                          className={`size-4 transition-transform ${loyaltyExpanded ? "rotate-180" : ""}`}
                        />
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-baseline gap-3">
                      <span className="text-2xl font-extrabold">
                        {effectiveLoyaltyProfile.points.toLocaleString("en-IN")} pts
                      </span>
                      <span
                        className="rounded-lg px-2.5 py-0.5 text-xs font-bold"
                        style={{ backgroundColor: palette.successSoft, color: palette.success }}
                      >
                        Worth {formatPaise(effectiveLoyaltyProfile.cash_value_paise, currencyMeta)}
                      </span>
                    </div>

                    <p className="mt-1.5 text-xs" style={{ color: palette.muted }}>
                      Earn 1 pt per {currencySymbol}
                      {effectiveLoyaltyProfile.program.earnRupeesPerPoint} spent · Redeem directly at checkout.
                    </p>
                  </button>

                  {loyaltyExpanded && (
                    <div
                      className="border-t p-5 sm:p-6 space-y-5 text-xs"
                      style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                    >
                      {/* Program Rules Summary */}
                      <div className="space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                          Program Rules
                        </div>
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 text-xs">
                          <div
                            className="rounded-xl border p-3"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            <div className="text-[11px]" style={{ color: palette.muted }}>Earn Rate</div>
                            <div className="font-bold mt-0.5">
                              1 pt per {currencySymbol}
                              {effectiveLoyaltyProfile.program.earnRupeesPerPoint}
                            </div>
                          </div>
                          <div
                            className="rounded-xl border p-3"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            <div className="text-[11px]" style={{ color: palette.muted }}>Point Value</div>
                            <div className="font-bold mt-0.5">
                              1 pt = {formatPaise(effectiveLoyaltyProfile.program.redeemPaisePerPoint, currencyMeta)}
                            </div>
                          </div>
                          <div
                            className="rounded-xl border p-3"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            <div className="text-[11px]" style={{ color: palette.muted }}>Min. Order to Earn</div>
                            <div className="font-bold mt-0.5">
                              {effectiveLoyaltyProfile.program.minOrderToEarnRupees > 0
                                ? `${currencySymbol}${effectiveLoyaltyProfile.program.minOrderToEarnRupees}`
                                : "No minimum"}
                            </div>
                          </div>
                          <div
                            className="rounded-xl border p-3"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            <div className="text-[11px]" style={{ color: palette.muted }}>Min. Redeem</div>
                            <div className="font-bold mt-0.5">
                              {effectiveLoyaltyProfile.program.minRedeemPoints > 0
                                ? `${effectiveLoyaltyProfile.program.minRedeemPoints} pts`
                                : "No minimum"}
                            </div>
                          </div>
                          <div
                            className="rounded-xl border p-3"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            <div className="text-[11px]" style={{ color: palette.muted }}>Max Redeem Cap</div>
                            <div className="font-bold mt-0.5">
                              Up to {effectiveLoyaltyProfile.program.maxRedeemPercent}%
                              {effectiveLoyaltyProfile.program.maxRedeemRupeesPerOrder > 0
                                ? ` (max ${currencySymbol}${effectiveLoyaltyProfile.program.maxRedeemRupeesPerOrder})`
                                : ""}
                            </div>
                          </div>
                          <div
                            className="rounded-xl border p-3"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            <div className="text-[11px]" style={{ color: palette.muted }}>Points Expiry</div>
                            <div className="font-bold mt-0.5">
                              {effectiveLoyaltyProfile.program.expiryMonths > 0
                                ? `${effectiveLoyaltyProfile.program.expiryMonths} months`
                                : "Never expires"}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Recent Points Activity */}
                      <div className="space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                          Recent Points Activity
                        </div>
                        {effectiveLoyaltyProfile.history.length === 0 ? (
                          <div
                            className="rounded-xl border border-dashed p-4 text-center text-xs"
                            style={{ borderColor: palette.border, color: palette.muted }}
                          >
                            No points activity yet. Place an order to start earning rewards!
                          </div>
                        ) : (
                          <div
                            className="rounded-2xl border divide-y overflow-hidden"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            {effectiveLoyaltyProfile.history.slice(0, 12).map((entry) => {
                              const dir = String(entry.direction || "").toLowerCase();
                              const isDebit = dir === "redeem" || dir === "expire" || dir === "debit" || entry.points < 0;
                              const absPts = Math.abs(Number(entry.points || 0));
                              return (
                                <div
                                  key={entry.id}
                                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                                  style={{ borderColor: palette.border }}
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate">
                                      {entry.note || (isDebit ? "Points redeemed" : "Points earned")}
                                    </div>
                                    <div className="text-[11px]" style={{ color: palette.muted }}>
                                      {new Date(entry.created_at).toLocaleString("en-IN", {
                                        day: "numeric",
                                        month: "short",
                                        year: "numeric",
                                        hour: "2-digit",
                                        minute: "2-digit",
                                      })}
                                      {entry.channel ? ` · ${entry.channel.toUpperCase()}` : ""}
                                    </div>
                                  </div>
                                  <span
                                    className={`font-mono font-extrabold shrink-0 ${isDebit ? "text-rose-500" : ""}`}
                                    style={!isDebit ? { color: palette.success } : undefined}
                                  >
                                    {isDebit ? `−${absPts}` : `+${absPts}`} pts
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )
            ) : null}

            {/* Saved Addresses Preview Strip */}
            <section
              className="rounded-3xl border p-5 shadow-xs space-y-3"
              style={{ backgroundColor: palette.surface, borderColor: palette.border }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <MapPin className="size-4" style={{ color: palette.primary }} />
                  <span>Saved Delivery Addresses</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setAddressSheetOpen(true)}
                  className="text-xs font-bold cursor-pointer"
                  style={{ color: palette.primary }}
                >
                  Manage ({addresses.length})
                </button>
              </div>

              {addresses.length === 0 ? (
                <div
                  className="rounded-2xl border border-dashed p-4 text-xs flex items-center justify-between"
                  style={{ borderColor: palette.border, color: palette.muted }}
                >
                  <span>Save your home or office address for one-tap checkout.</span>
                  <button
                    type="button"
                    onClick={() => setAddressSheetOpen(true)}
                    className="rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    Add Address
                  </button>
                </div>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {addresses.slice(0, 4).map((addr) => (
                    <div
                      key={addr.id}
                      className="rounded-2xl border p-3 text-xs space-y-1"
                      style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold">{addr.label}</span>
                        {addr.is_default && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                            style={{ backgroundColor: palette.successSoft, color: palette.success }}
                          >
                            Default
                          </span>
                        )}
                      </div>
                      <p className="line-clamp-2" style={{ color: palette.muted }}>
                        {addr.full_address}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Order History with Estimated Delivery Dates */}
            <section
              className="rounded-3xl border p-5 shadow-xs space-y-4"
              style={{ backgroundColor: palette.surface, borderColor: palette.border }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <Package className="size-4" style={{ color: palette.primary }} />
                  <span>My Orders ({orders.length})</span>
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    void loadOrders(storeSlug);
                    void loadReturns(storeSlug, customer?.phone);
                  }}
                  disabled={loadingOrders}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
                  style={{ color: palette.primary }}
                >
                  <RefreshCw className={`size-3.5 ${loadingOrders ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {loadingOrders && orders.length === 0 ? (
                <div className="py-8 text-center text-xs" style={{ color: palette.muted }}>
                  Loading your orders…
                </div>
              ) : orders.length === 0 ? (
                <div
                  className="rounded-2xl border border-dashed py-10 text-center space-y-2"
                  style={{ borderColor: palette.border }}
                >
                  <ShoppingBag className="mx-auto size-8 opacity-40" />
                  <p className="text-sm font-semibold">No orders placed yet</p>
                  <Link
                    href={storeSlug ? `/store/${encodeURIComponent(storeSlug)}` : "/"}
                    className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-bold"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    Start Shopping
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  {orders.map((ord) => {
                    const statusMeta = getOrderStatusMeta(ord.status);
                    const driverVehicle = formatDriverVehicle(
                      ord.delivery_vehicle_type,
                      ord.delivery_vehicle_number,
                    );
                    const hasDriver = Boolean(
                      ord.delivery_staff_name &&
                        ord.delivery_staff_name.trim().length > 0 &&
                        ord.delivery_staff_name.trim().toLowerCase() !== "unassigned",
                    );
                    const ordReturns = mergeOrderReturns(ord, customerReturns);
                    const canReturnOrder = canOrderRequestReturn(ord, returnPolicy, customerReturns);

                    return (
                    <div
                      key={ord.id}
                      className="rounded-2xl border p-4 space-y-3"
                      style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold">{ord.number}</span>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.shortLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
                            {new Date(ord.created_at).toLocaleString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}{" "}
                            · {ord.payment_method.toUpperCase()} ({ord.payment_status})
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-base font-bold">
                            {formatPaise(ord.total_paise, currencyMeta)}
                          </div>
                          <div className="text-[11px]" style={{ color: palette.muted }}>
                            {ord.lines.reduce((s, l) => s + l.qty, 0)} item(s)
                          </div>
                        </div>
                      </div>

                      {/* Assigned Driver + Vehicle Pill */}
                      {(hasDriver || driverVehicle) && (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <Bike className="size-4 shrink-0" style={{ color: palette.primary }} />
                            <span className="font-bold truncate">
                              {hasDriver ? ord.delivery_staff_name : "Delivery Partner"}
                            </span>
                            {driverVehicle ? (
                              <span
                                className="rounded-full border px-2 py-0.5 text-[10.5px] font-bold"
                                style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                              >
                                {driverVehicle}
                              </span>
                            ) : null}
                          </div>
                          {ord.delivery_staff_phone ? (
                            <a
                              href={`tel:${ord.delivery_staff_phone.replace(/\D/g, "")}`}
                              className="inline-flex items-center gap-1 font-mono text-[11px] font-bold"
                              style={{ color: palette.primary }}
                            >
                              <Phone className="size-3" />
                              <span>{ord.delivery_staff_phone}</span>
                            </a>
                          ) : null}
                        </div>
                      )}

                      {/* Delivery Promise / Updated Estimated Delivery Date Banner */}
                      {ord.estimated_delivery_label && !statusMeta.isNegative && (
                        <div
                          className="flex items-start gap-2 rounded-xl border px-3 py-2 text-xs"
                          style={{
                            backgroundColor: palette.successSoft,
                            borderColor: palette.success,
                            color: palette.success,
                          }}
                        >
                          <Truck className="mt-0.5 size-4 shrink-0" />
                          <div>
                            <div className="font-bold">{ord.estimated_delivery_label}</div>
                            {ord.estimated_delivery_note && (
                              <div className="text-[11px] opacity-90">{ord.estimated_delivery_note}</div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Line preview */}
                      <div className="text-xs space-y-1">
                        {ord.lines.slice(0, 3).map((l) => (
                          <div key={l.id} className="flex justify-between">
                            <span className="truncate pr-2">
                              {l.qty} × {l.name}
                            </span>
                            <span className="font-semibold shrink-0">
                              {formatPaise(l.line_total_paise, currencyMeta)}
                            </span>
                          </div>
                        ))}
                        {ord.lines.length > 3 && (
                          <div className="text-[11px]" style={{ color: palette.muted }}>
                            +{ord.lines.length - 3} more item(s)
                          </div>
                        )}
                      </div>

                      {/* Live RMA Status Pills (clickable to view full details in Refunds modal) */}
                      {returnsEnabled && ordReturns.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {ordReturns.map((r) => {
                            const meta = getReturnStatusMeta(r.status, palette.isDark);
                            const code = r.rma_number || r.return_number || "Return";
                            const isRefunded = ["refunded", "closed", "completed"].includes(
                              String(r.status || "").toLowerCase(),
                            );
                            return (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => {
                                  setHighlightedReturnId(r.id);
                                  setRefundsModalOpen(true);
                                  void loadReturns(storeSlug, customer?.phone);
                                }}
                                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold cursor-pointer transition hover:opacity-90"
                                style={{
                                  backgroundColor: meta.bg,
                                  borderColor: meta.border,
                                  color: meta.text,
                                }}
                              >
                                <RotateCcw className="size-3" />
                                <span>
                                  {code} · {meta.label}
                                  {isRefunded && r.refund_amount_paise > 0
                                    ? ` ${formatPaise(r.refund_amount_paise, currencyMeta)}`
                                    : ""}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Actions */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Link
                          href={
                            ord.tracking_token
                              ? `/track?number=${encodeURIComponent(ord.number)}&token=${encodeURIComponent(ord.tracking_token)}`
                              : `/track?number=${encodeURIComponent(ord.number)}`
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-bold"
                          style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                        >
                          <Clock className="size-3.5" />
                          <span>Track Order</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleReorder(ord)}
                          disabled={reorderingId === ord.id}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer"
                          style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                        >
                          <Repeat className="size-3.5" />
                          <span>Reorder</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadInvoicePdf(ord)}
                          disabled={downloadingInvoiceId === (ord.id || ord.number)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer transition hover:opacity-90 disabled:opacity-60"
                          style={{
                            borderColor: palette.primary,
                            backgroundColor: palette.primarySoft,
                            color: palette.primary,
                          }}
                        >
                          <Download className="size-3.5" />
                          <span>
                            {downloadingInvoiceId === (ord.id || ord.number)
                              ? "Downloading…"
                              : "Tax Invoice (PDF)"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrintOrderReceipt(ord)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer transition hover:opacity-90"
                          style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                        >
                          <Printer className="size-3.5" />
                          <span>Print</span>
                        </button>
                        {canReturnOrder && (
                          <button
                            type="button"
                            onClick={() => openReturnModal(ord)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold cursor-pointer transition hover:opacity-90"
                            style={{
                              borderColor: palette.primary,
                              backgroundColor: palette.primarySoft,
                              color: palette.primary,
                            }}
                          >
                            <RotateCcw className="size-3.5" />
                            <span>Return / Refund</span>
                          </button>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Dynamic Storefront Help & FAQs + Support Footer Card */}
            <section
              className="rounded-3xl border p-5 shadow-xs space-y-4"
              style={{ backgroundColor: palette.surface, borderColor: palette.border }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <HelpCircle className="size-5" style={{ color: palette.primary }} />
                  <div>
                    <h2 className="text-sm font-bold">Help &amp; Frequently Asked Questions</h2>
                    <div className="text-[11px]" style={{ color: palette.muted }}>
                      Instant answers &amp; {storeName} support
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSupportModalOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    <HelpCircle className="size-3.5" />
                    <span>Help &amp; Tickets</span>
                  </button>
                  {storeSupportPhone && (
                    <a
                      href={`tel:${storeSupportPhone}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold"
                      style={{ borderColor: palette.border }}
                    >
                      <Phone className="size-3.5" />
                      <span>Call</span>
                    </a>
                  )}
                  {whatsappDigits && (
                    <a
                      href={`https://wa.me/${whatsappDigits}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white"
                    >
                      <MessageSquare className="size-3.5" />
                      <span>WhatsApp</span>
                    </a>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {storeFaqs.slice(0, 5).map((faq, idx) => {
                  const key = faq.id || `acc-faq-${idx}`;
                  const expanded = openFaqId === key;
                  return (
                    <div
                      key={key}
                      className="overflow-hidden rounded-2xl border"
                      style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(expanded ? null : key)}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs font-bold cursor-pointer"
                      >
                        <span>{faq.question}</span>
                        <ChevronDown
                          className={`size-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
                          style={{ color: palette.muted }}
                        />
                      </button>
                      {expanded ? (
                        <div
                          className="border-t px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-line"
                          style={{ borderColor: palette.border, color: palette.muted }}
                        >
                          {faq.answer}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Account Privacy & Deletion Request (#14) */}
            <section
              className="rounded-3xl border p-5 shadow-xs space-y-3"
              style={{ backgroundColor: palette.surface, borderColor: palette.border }}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-sm font-bold flex items-center gap-2 text-rose-600 dark:text-rose-400">
                    <Trash2 className="size-4" />
                    <span>Privacy &amp; Account Deletion</span>
                  </h2>
                  <p className="text-xs leading-relaxed" style={{ color: palette.muted }}>
                    Request permanent deletion of your profile, saved addresses, and personal data from{" "}
                    {storeName}. Tax invoices required by law are anonymized once approved.
                  </p>
                </div>
                {deletionRequest?.status === "pending" ? (
                  <button
                    type="button"
                    disabled={submittingDeletion}
                    onClick={() => void handleCancelDeletionRequest()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold cursor-pointer disabled:opacity-60"
                    style={{ borderColor: palette.border }}
                  >
                    <X className="size-3.5" />
                    <span>{submittingDeletion ? "Cancelling…" : "Withdraw Request"}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={loadingDeletion}
                    onClick={() => setDeletionModalOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300 cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="size-3.5" />
                    <span>Request Account Deletion</span>
                  </button>
                )}
              </div>

              {deletionRequest?.status === "pending" ? (
                <div className="rounded-2xl border border-amber-300/80 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="font-bold">Deletion request pending store review</div>
                  <div className="mt-0.5 opacity-90">
                    Submitted{" "}
                    {deletionRequest.requested_at
                      ? new Date(deletionRequest.requested_at).toLocaleDateString("en-IN")
                      : "recently"}
                    {deletionRequest.reason ? ` · Reason: ${deletionRequest.reason}` : ""}. You can
                    withdraw this request anytime before approval.
                  </div>
                </div>
              ) : null}

              {deletionBlockers && !deletionBlockers.can_delete ? (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {deletionBlockers.khata_balance_paise > 0 ? (
                    <span className="rounded-full border border-rose-300/70 bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                      Settle Khata due ({formatPaise(deletionBlockers.khata_balance_paise, currencyMeta)}) first
                    </span>
                  ) : null}
                  {deletionBlockers.wallet_balance_paise > 0 ? (
                    <span className="rounded-full border border-amber-300/70 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                      Wallet balance {formatPaise(deletionBlockers.wallet_balance_paise, currencyMeta)} remaining
                    </span>
                  ) : null}
                  {deletionBlockers.open_orders_count > 0 ? (
                    <span className="rounded-full border border-amber-300/70 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                      {deletionBlockers.open_orders_count} active order(s) in progress
                    </span>
                  ) : null}
                  {deletionBlockers.open_returns_count > 0 ? (
                    <span className="rounded-full border border-amber-300/70 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                      {deletionBlockers.open_returns_count} open return(s)
                    </span>
                  ) : null}
                </div>
              ) : null}
            </section>
          </>
        )}
      </main>

      {/* Account Deletion Request Modal */}
      {deletionModalOpen && customer ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <form
            onSubmit={handleRequestAccountDeletion}
            className="w-full max-w-md rounded-2xl border p-5 shadow-xl space-y-4"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-rose-600 dark:text-rose-400 flex items-center gap-2">
                <Trash2 className="size-4" />
                <span>Request Account Deletion</span>
              </h3>
              <button type="button" onClick={() => setDeletionModalOpen(false)} className="cursor-pointer">
                <X className="size-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: palette.muted }}>
              Once {storeName} approves your request, your profile, saved addresses, wishlist, and active
              sessions will be permanently deleted. This action cannot be undone.
            </p>
            {deletionBlockers && !deletionBlockers.can_delete ? (
              <div className="rounded-xl border border-rose-300/80 bg-rose-50/80 p-3 text-xs text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200">
                Please clear any pending Khata dues, wallet balance, or active orders/returns before
                approval can be completed.
              </div>
            ) : null}
            <div className="space-y-1 text-xs">
              <label className="block font-semibold">Reason (Optional)</label>
              <textarea
                rows={3}
                value={deletionReason}
                onChange={(e) => setDeletionReason(e.target.value)}
                placeholder="Tell us why you want to delete your account..."
                className="w-full rounded-xl border px-3 py-2 outline-none"
                style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletionModalOpen(false)}
                className="h-9 rounded-xl border px-4 text-xs font-semibold cursor-pointer"
                style={{ borderColor: palette.border }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingDeletion || (deletionBlockers !== null && !deletionBlockers.can_delete)}
                className="h-9 rounded-xl bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {submittingDeletion ? "Submitting…" : "Submit Deletion Request"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Edit Profile Modal */}
      {editProfileOpen && customer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-md rounded-2xl border p-5 shadow-xl space-y-4"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Edit Profile</h3>
              <button type="button" onClick={() => setEditProfileOpen(false)} className="cursor-pointer">
                <X className="size-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold">Full Name</label>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="h-10 w-full rounded-xl border px-3 outline-none"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">Email</label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="h-10 w-full rounded-xl border px-3 outline-none"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold">GSTIN (Optional — for GST invoices)</label>
                <input
                  value={editGstin}
                  onChange={(e) => setEditGstin(e.target.value.toUpperCase().slice(0, 15))}
                  placeholder="15-character GSTIN"
                  className="h-10 w-full rounded-xl border px-3 font-mono uppercase outline-none"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="h-9 rounded-xl border px-4 text-xs font-semibold cursor-pointer"
                style={{ borderColor: palette.border }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="h-9 rounded-xl px-4 text-xs font-bold cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                {savingProfile ? "Saving…" : "Save Profile"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Store Coupons Modal (Real DB coupons only) */}
      {couponsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div
            className="w-full max-w-md rounded-2xl border p-5 shadow-xl space-y-4"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Tag className="size-4" style={{ color: palette.primary }} />
                <span>Available Store Coupons</span>
              </h3>
              <button type="button" onClick={() => setCouponsModalOpen(false)} className="cursor-pointer">
                <X className="size-4" />
              </button>
            </div>
            {coupons.length === 0 ? (
              <p className="py-6 text-center text-xs" style={{ color: palette.muted }}>
                No active coupons right now.
              </p>
            ) : (
              <div className="space-y-2.5">
                {coupons.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-dashed p-3 text-xs"
                    style={{ borderColor: palette.primary, backgroundColor: palette.primarySoft }}
                  >
                    <div className="font-mono font-bold" style={{ color: palette.primary }}>
                      {c.code}
                    </div>
                    <div className="mt-0.5 font-medium">
                      {c.description ||
                        (c.kind === "percent"
                          ? `${c.value}% off your order`
                          : `Flat ${currencySymbol}${c.value} off your order`)}
                    </div>
                    {c.min_order_rupees > 0 && (
                      <div className="text-[11px]" style={{ color: palette.muted }}>
                        Min. order {currencySymbol}{c.min_order_rupees}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Payment Modes Modal (Strictly Enabled Gateways Only) */}
      {paymentsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div
            className="w-full max-w-md rounded-2xl border p-5 shadow-xl space-y-4"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <CreditCard className="size-4" style={{ color: palette.primary }} />
                <span>Enabled Payment Methods</span>
              </h3>
              <button type="button" onClick={() => setPaymentsModalOpen(false)} className="cursor-pointer">
                <X className="size-4" />
              </button>
            </div>
            {enabledGateways.length === 0 ? (
              <p className="py-6 text-center text-xs" style={{ color: palette.muted }}>
                No payment gateways are currently active.
              </p>
            ) : (
              <div className="space-y-2">
                {enabledGateways.map((gw) => {
                  const m = GATEWAY_LABELS[gw];
                  return (
                    <div
                      key={gw}
                      className="flex items-center gap-3 rounded-xl border p-3 text-xs"
                      style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                    >
                      <span
                        className="grid size-9 shrink-0 place-items-center rounded-lg font-bold"
                        style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
                      >
                        {m.badge}
                      </span>
                      <div>
                        <div className="font-bold">{m.title}</div>
                        <div className="text-[11px]" style={{ color: palette.muted }}>
                          {m.subtitle}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Real Store Wallet Modal */}
      {walletModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div
            className="w-full max-w-md max-h-[85vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
            style={{ backgroundColor: palette.surface, borderColor: palette.border, color: palette.text }}
          >
            <div
              className="flex items-center justify-between border-b px-5 py-4 shrink-0"
              style={{ borderColor: palette.border }}
            >
              <div className="flex items-center gap-2">
                <Wallet className="size-4" style={{ color: palette.primary }} />
                <div>
                  <h3 className="text-sm font-bold">Store Wallet &amp; Credit</h3>
                  <p className="text-[11px]" style={{ color: palette.muted }}>
                    {storeName} store credit balance &amp; history
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void loadWallet(storeSlug)}
                  className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
                  style={{ color: palette.primary }}
                  aria-label="Refresh wallet"
                >
                  <RefreshCw className={`size-4 ${loadingWallet ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setWalletModalOpen(false)}
                  className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
                  style={{ color: palette.muted }}
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div
                className="rounded-2xl border p-4 space-y-1"
                style={{ backgroundColor: palette.primarySoft, borderColor: palette.primary }}
              >
                <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.primary }}>
                  Available Store Credit Balance
                </div>
                <div className="font-mono text-2xl font-extrabold">
                  {formatPaise(walletBalancePaise, currencyMeta)}
                </div>
                <p className="text-[11px]" style={{ color: palette.muted }}>
                  Approved return refunds credited to Store Wallet appear here automatically.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                  Transaction History
                </div>
                {loadingWallet && walletTransactions.length === 0 ? (
                  <div className="py-8 text-center text-xs" style={{ color: palette.muted }}>
                    Loading wallet transactions…
                  </div>
                ) : walletTransactions.length === 0 ? (
                  <div
                    className="rounded-xl border border-dashed p-6 text-center text-xs"
                    style={{ borderColor: palette.border, color: palette.muted }}
                  >
                    No wallet transactions yet. Refunds credited to Store Wallet will appear here.
                  </div>
                ) : (
                  <div
                    className="rounded-xl border divide-y overflow-hidden"
                    style={{ backgroundColor: palette.canvas, borderColor: palette.border }}
                  >
                    {walletTransactions.map((tx) => {
                      const isCredit = String(tx.direction || "").toLowerCase() === "credit";
                      return (
                        <div
                          key={tx.id}
                          className="flex items-center justify-between gap-3 p-3 text-xs"
                          style={{ borderColor: palette.border }}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div
                              className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg"
                              style={{
                                backgroundColor: isCredit
                                  ? palette.successSoft
                                  : palette.isDark
                                    ? "#33121B"
                                    : "#FFE4E6",
                                color: isCredit ? palette.success : "#e11d48",
                              }}
                            >
                              {isCredit ? <ArrowDownLeft className="size-3.5" /> : <ArrowUpRight className="size-3.5" />}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold truncate">
                                {tx.note ||
                                  (tx.source
                                    ? tx.source.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
                                    : isCredit
                                      ? "Store Credit Added"
                                      : "Store Credit Used")}
                              </div>
                              <div className="text-[10.5px] flex flex-wrap items-center gap-1.5" style={{ color: palette.muted }}>
                                {tx.reference && <span className="font-mono font-semibold">{tx.reference}</span>}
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
                              style={isCredit ? { color: palette.success } : undefined}
                            >
                              {isCredit ? "+" : "−"}
                              {formatPaise(tx.amount_paise, currencyMeta)}
                            </div>
                            <div className="text-[10px] font-mono" style={{ color: palette.muted }}>
                              Bal {formatPaise(tx.balance_after_paise, currencyMeta)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end px-5 py-3 border-t shrink-0" style={{ borderColor: palette.border }}>
              <button
                type="button"
                onClick={() => setWalletModalOpen(false)}
                className="h-8 rounded-xl px-4 text-xs font-bold cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Real My Returns & Refunds Modal */}
      {refundsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div
            className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
            style={{ backgroundColor: palette.surface, borderColor: palette.border, color: palette.text }}
          >
            <div
              className="flex items-center justify-between border-b px-5 py-4 shrink-0"
              style={{ borderColor: palette.border }}
            >
              <div className="flex items-center gap-2">
                <Receipt className="size-4" style={{ color: palette.primary }} />
                <div>
                  <h3 className="text-sm font-bold">My Returns &amp; Refunds</h3>
                  <p className="text-[11px]" style={{ color: palette.muted }}>
                    Live status updates from {storeName}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void loadReturns(storeSlug, customer?.phone)}
                  className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
                  style={{ color: palette.primary }}
                  aria-label="Refresh returns"
                >
                  <RefreshCw className={`size-4 ${loadingReturns ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setRefundsModalOpen(false)}
                  className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
                  style={{ color: palette.muted }}
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
              {loadingReturns && customerReturns.length === 0 ? (
                <div className="py-10 text-center" style={{ color: palette.muted }}>
                  Loading your return &amp; refund requests…
                </div>
              ) : customerReturns.length === 0 ? (
                <div
                  className="rounded-2xl border border-dashed p-6 text-center space-y-2"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                >
                  <RotateCcw className="mx-auto size-6 opacity-45" style={{ color: palette.muted }} />
                  <div className="font-bold">No return or refund requests yet</div>
                  <p className="text-[11px]" style={{ color: palette.muted }}>
                    Eligible orders show a Return / Refund button under My Orders.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {customerReturns.map((ret) => {
                    const statusMeta = getReturnStatusMeta(ret.status, palette.isDark);
                    const statusLower = String(ret.status || "").toLowerCase();
                    const rmaCode = ret.rma_number || ret.return_number || ret.id.slice(0, 8);
                    const reqTypeLabel =
                      RETURN_REQUEST_TYPE_LABELS[String(ret.request_type || "return_refund")] || "Return & Refund";
                    const methodLabel = ret.refund_method
                      ? RETURN_REFUND_METHOD_LABELS[ret.refund_method] || ret.refund_method.replace(/_/g, " ")
                      : null;
                    const isHighlighted = highlightedReturnId === ret.id;

                    return (
                      <div
                        key={ret.id}
                        className="rounded-2xl border p-4 space-y-3"
                        style={{
                          backgroundColor: palette.canvas,
                          borderColor: isHighlighted ? palette.primary : palette.border,
                        }}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-extrabold text-xs">{rmaCode}</span>
                              {ret.order_number && (
                                <span className="text-[11px] font-semibold" style={{ color: palette.muted }}>
                                  · Order #{ret.order_number}
                                </span>
                              )}
                              <span
                                className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                style={{ backgroundColor: palette.surface, borderColor: palette.border, color: palette.muted }}
                              >
                                {reqTypeLabel}
                              </span>
                            </div>
                            <div className="text-[10.5px]" style={{ color: palette.muted }}>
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
                              style={{ backgroundColor: statusMeta.bg, borderColor: statusMeta.border, color: statusMeta.text }}
                            >
                              {statusMeta.label}
                            </span>
                            {statusLower === "requested" && (
                              <div className="text-[10px] font-semibold" style={{ color: statusMeta.text }}>
                                Waiting for store approval
                              </div>
                            )}
                          </div>
                        </div>

                        {statusLower === "rejected" && ret.review_notes && (
                          <div
                            className="rounded-xl border p-2.5 text-[11px]"
                            style={{ backgroundColor: statusMeta.bg, borderColor: statusMeta.border, color: statusMeta.text }}
                          >
                            <div className="font-bold">Store Review Note:</div>
                            <div className="mt-0.5">{ret.review_notes}</div>
                          </div>
                        )}

                        {(statusLower === "refunded" || statusLower === "closed" || statusLower === "completed") && (
                          <div
                            className="rounded-xl border p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                            style={{ backgroundColor: statusMeta.bg, borderColor: statusMeta.border, color: statusMeta.text }}
                          >
                            <div>
                              <span className="font-bold">
                                Refunded {formatPaise(ret.refund_amount_paise, currencyMeta)}
                              </span>
                              {methodLabel ? <span> via {methodLabel}</span> : null}
                            </div>
                            {ret.refund_reference && (
                              <span className="font-mono text-[10.5px] font-bold">Ref: {ret.refund_reference}</span>
                            )}
                          </div>
                        )}

                        {Array.isArray(ret.lines) && ret.lines.length > 0 && (
                          <div
                            className="rounded-xl border p-2.5 space-y-1 text-[11px]"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            {ret.lines.map((ln) => (
                              <div key={ln.id} className="flex items-center justify-between gap-2">
                                <span className="truncate">
                                  {ln.qty_requested}× {ln.name_snapshot}
                                </span>
                                <span className="font-mono font-bold shrink-0">
                                  {formatPaise(ln.line_refund_paise, currencyMeta)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="space-y-1 text-[11px]">
                          <div>
                            <span style={{ color: palette.muted }}>Reason: </span>
                            <span className="font-semibold">
                              {formatReturnReasonLabel(ret.reason_code || ret.reason, returnPolicy.reasons)}
                            </span>
                          </div>
                          {ret.customer_notes && <p style={{ color: palette.muted }}>&ldquo;{ret.customer_notes}&rdquo;</p>}
                          {statusLower !== "rejected" && ret.review_notes && (
                            <p style={{ color: palette.muted }}>
                              <strong style={{ color: palette.text }}>Store Note:</strong> {ret.review_notes}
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
                                style={{ borderColor: palette.border }}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={url} alt={`Return photo ${idx + 1}`} className="h-full w-full object-cover" />
                              </a>
                            ))}
                          </div>
                        )}

                        {statusLower !== "refunded" && statusLower !== "closed" && statusLower !== "completed" && (
                          <div
                            className="flex items-center justify-between border-t pt-2 text-[11px]"
                            style={{ borderColor: palette.border, color: palette.muted }}
                          >
                            <span>{methodLabel ? `Preferred: ${methodLabel}` : reqTypeLabel}</span>
                            {ret.refund_amount_paise > 0 && (
                              <span className="font-mono font-bold" style={{ color: palette.text }}>
                                Est. {formatPaise(ret.refund_amount_paise, currencyMeta)}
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
                style={{ backgroundColor: palette.primarySoft, borderColor: palette.primary }}
              >
                <div className="font-bold" style={{ color: palette.primary }}>
                  {storeName} Return Policy ({returnPolicy.returnWindowDays}-Day Window)
                </div>
                <p className="text-[11px]">
                  {returnPolicy.policyNotice ||
                    `Eligible items can be requested for return within ${returnPolicy.returnWindowDays} day(s) of delivery. All requests are reviewed by our store team before approval and refund.`}
                </p>
                {returnPolicy.nonReturnableNote && (
                  <p className="text-[10.5px]" style={{ color: palette.muted }}>
                    Note: {returnPolicy.nonReturnableNote}
                  </p>
                )}
              </div>
            </div>

            <div className="flex justify-end px-5 py-3 border-t shrink-0" style={{ borderColor: palette.border }}>
              <button
                type="button"
                onClick={() => setRefundsModalOpen(false)}
                className="h-8 rounded-xl px-4 text-xs font-bold cursor-pointer"
                style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Request Return / Refund Modal */}
      {returnOrderModal && (() => {
        const isCodOrder = ["cod", "cash", "pay_at_store"].includes(
          String(returnOrderModal.payment_method || "").toLowerCase(),
        );
        const allowedRefundMethods = returnPolicy.allowedRefundMethods.filter(
          (m) => !(isCodOrder && m === "original_gateway"),
        );
        const effectiveRefundMethods =
          allowedRefundMethods.length > 0 ? allowedRefundMethods : ["store_credit_khata", "upi"];
        const reasonOptions = normalizeReturnReasons(returnPolicy.reasons);
        const { lineStatusByItemId } = getEligibleReturnLinesForOrder(
          returnOrderModal,
          customerReturns,
          returnPolicy,
        );

        const estimatedRefundPaise = Math.min(
          Number(returnOrderModal.total_paise || 0),
          (returnOrderModal.lines || []).reduce((sum, ln) => {
            const sid = String(ln.store_item_id || ln.id || "");
            const st = sid ? (lineStatusByItemId[sid] ?? getReturnLineStatus(ln, returnOrderModal, returnPolicy)) : null;
            if (!sid || !st || !st.eligible) return sum;
            const q = Math.min(st.remainingQty, Math.max(0, Number(returnQtys[sid] ?? 0)));
            return sum + Math.round(q * Number(ln.unit_price_paise || 0));
          }, 0),
        );

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
            <div
              className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden"
              style={{ backgroundColor: palette.surface, borderColor: palette.border, color: palette.text }}
            >
              <div
                className="flex items-center justify-between border-b px-5 py-4 shrink-0"
                style={{ borderColor: palette.border }}
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className="grid size-8 place-items-center rounded-xl"
                    style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
                  >
                    <RotateCcw className="size-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold">Request Return / Refund</h3>
                    <p className="text-[11px]" style={{ color: palette.muted }}>
                      Order #{returnOrderModal.number} · {returnPolicy.returnWindowDays}-day return policy
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReturnOrderModal(null)}
                  className="rounded-lg p-1.5 cursor-pointer hover:opacity-80"
                  style={{ color: palette.muted }}
                >
                  <X className="size-4" />
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const selectedLines = (returnOrderModal.lines || [])
                    .map((l) => {
                      const sid = String(l.store_item_id || l.id || "");
                      const st = sid ? (lineStatusByItemId[sid] ?? getReturnLineStatus(l, returnOrderModal, returnPolicy)) : null;
                      const maxRem = st?.eligible ? st.remainingQty : 0;
                      return {
                        store_item_id: sid,
                        qty: Math.min(maxRem, Math.max(0, Number(returnQtys[sid] ?? 0))),
                      };
                    })
                    .filter((l) => l.store_item_id && l.qty > 0);
                  if (selectedLines.length === 0) {
                    setReturnFeedback({ ok: false, text: "Select at least one returnable item quantity." });
                    return;
                  }
                  if (returnPolicy.requireCustomerNote && !returnNotes.trim()) {
                    setReturnFeedback({ ok: false, text: "Please provide a brief explanation note for this request." });
                    return;
                  }
                  if (returnPolicy.requirePhotoEvidence && returnEvidenceUrls.length === 0) {
                    setReturnFeedback({ ok: false, text: "Please upload at least one photo as evidence." });
                    return;
                  }

                  setSubmittingReturn(true);
                  setReturnFeedback(null);
                  try {
                    const effectiveMethod =
                      returnRequestType === "replacement"
                        ? undefined
                        : effectiveRefundMethods.includes(returnRefundMethod)
                          ? returnRefundMethod
                          : effectiveRefundMethods[0];
                    const res = await submitOrderReturnRequest(storeSlug, returnOrderModal.number || returnOrderModal.id, {
                      phone: (customer?.phone || returnOrderModal.customer_phone || "").trim() || undefined,
                      request_type: returnRequestType,
                      reason_code: returnReason,
                      refund_method: effectiveMethod,
                      customer_notes: returnNotes.trim() || undefined,
                      evidence_urls: returnEvidenceUrls.length > 0 ? returnEvidenceUrls : undefined,
                      lines: selectedLines,
                    });
                    const rmaLabel = res.return.rma_number || res.return.return_number || "request";
                    setReturnOrderModal(null);
                    setStatusNotice(`Return request ${rmaLabel} submitted for store review`);
                    void loadOrders(storeSlug);
                    void loadReturns(storeSlug, customer?.phone);
                  } catch (err) {
                    setReturnFeedback({
                      ok: false,
                      text: err instanceof Error ? err.message : "Could not submit return request.",
                    });
                  } finally {
                    setSubmittingReturn(false);
                  }
                }}
                className="flex-1 overflow-y-auto p-5 space-y-4"
              >
                {/* 1. Select Items & Quantities */}
                <div className="space-y-2">
                  <div className="text-xs font-bold">1. Select Items &amp; Quantities</div>
                  <div className="max-h-44 overflow-y-auto space-y-2 pr-0.5">
                    {(returnOrderModal.lines || []).map((ln, idx) => {
                      const sid = String(ln.store_item_id || ln.id || `line-${idx}`);
                      const lineStatus = lineStatusByItemId[sid] ?? getReturnLineStatus(ln, returnOrderModal, returnPolicy);
                      const isReturnable = lineStatus.isReturnable;
                      const isWindowExpired = lineStatus.windowExpired;
                      const maxQty = lineStatus.eligible ? lineStatus.remainingQty : 0;
                      const curQty = lineStatus.eligible ? Math.min(maxQty, Math.max(0, Number(returnQtys[sid] ?? 0))) : 0;
                      const disabled = !lineStatus.eligible || maxQty <= 0;

                      return (
                        <div
                          key={sid}
                          className="flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-xs"
                          style={{
                            backgroundColor: palette.canvas,
                            borderColor: curQty > 0 ? palette.primary : palette.border,
                            opacity: disabled ? 0.72 : 1,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={!disabled && curQty > 0}
                            disabled={disabled}
                            onChange={(e) => {
                              if (disabled) return;
                              setReturnQtys((cur) => ({ ...cur, [sid]: e.target.checked ? maxQty : 0 }));
                            }}
                            aria-label={`Select ${ln.name} for return`}
                            className="size-4 shrink-0 rounded disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                            style={{ accentColor: palette.primary }}
                          />

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold truncate">{ln.name}</span>
                              {!isReturnable && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                  style={{
                                    backgroundColor: palette.isDark ? "#33121B" : "#FFF1F2",
                                    borderColor: palette.isDark ? "#7F1D1D" : "#FECDD3",
                                    color: palette.isDark ? "#FDA4AF" : "#BE123C",
                                  }}
                                >
                                  <Ban className="size-2.5" /> Not eligible for return / refund
                                </span>
                              )}
                              {isReturnable && isWindowExpired && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                  style={{
                                    backgroundColor: palette.isDark ? "#2D210B" : "#FEF3C7",
                                    borderColor: palette.isDark ? "#5C4212" : "#FDE68A",
                                    color: palette.isDark ? "#FCD34D" : "#92400E",
                                  }}
                                >
                                  <Clock className="size-2.5" /> Return window expired ({lineStatus.effectiveWindowDays}d)
                                </span>
                              )}
                              {isReturnable && !isWindowExpired && maxQty <= 0 && (
                                <span
                                  className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                                  style={{ backgroundColor: palette.surfaceAlt, color: palette.muted }}
                                >
                                  Already Requested
                                </span>
                              )}
                              {lineStatus.eligible && lineStatus.hasCustomWindow && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                  style={{
                                    backgroundColor: palette.isDark ? "#0F291A" : "#ECFDF5",
                                    borderColor: palette.isDark ? "#166534" : "#A7F3D0",
                                    color: palette.isDark ? "#4ADE80" : "#047857",
                                  }}
                                >
                                  <RotateCcw className="size-2.5" /> {lineStatus.effectiveWindowDays}d return window
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] mt-0.5" style={{ color: palette.muted }}>
                              {formatPaise(ln.unit_price_paise || 0, currencyMeta)} each · Ordered {ln.qty}
                              {curQty > 0 ? ` · Refund ${formatPaise(curQty * (ln.unit_price_paise || 0), currencyMeta)}` : ""}
                            </div>
                          </div>

                          <div
                            className="inline-flex items-center rounded-lg border shrink-0"
                            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
                          >
                            <button
                              type="button"
                              disabled={disabled || curQty <= 0}
                              onClick={() => setReturnQtys((cur) => ({ ...cur, [sid]: Math.max(0, curQty - 1) }))}
                              className="grid size-7 place-items-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              aria-label="Decrease return quantity"
                            >
                              <Minus className="size-3" />
                            </button>
                            <span className="w-7 text-center font-mono text-xs font-bold">{curQty}</span>
                            <button
                              type="button"
                              disabled={disabled || curQty >= maxQty}
                              onClick={() => setReturnQtys((cur) => ({ ...cur, [sid]: Math.min(maxQty, curQty + 1) }))}
                              className="grid size-7 place-items-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              aria-label="Increase return quantity"
                            >
                              <Plus className="size-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Request Type */}
                <div className="space-y-1.5">
                  <div className="text-xs font-bold">2. Request Type</div>
                  <div className="grid grid-cols-3 gap-2">
                    {returnPolicy.allowedRequestTypes.map((rt) => {
                      const active = returnRequestType === rt;
                      return (
                        <button
                          key={rt}
                          type="button"
                          onClick={() => setReturnRequestType(rt)}
                          className="rounded-xl border px-2.5 py-2 text-[11px] font-bold transition cursor-pointer text-center"
                          style={
                            active
                              ? { backgroundColor: palette.primary, borderColor: palette.primary, color: palette.primaryInk }
                              : { backgroundColor: palette.canvas, borderColor: palette.border, color: palette.text }
                          }
                        >
                          {RETURN_REQUEST_TYPE_LABELS[rt] || rt.replace(/_/g, " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Reason & Refund Method */}
                <div className={`grid gap-2.5 ${returnRequestType === "replacement" ? "grid-cols-1" : "grid-cols-2"}`}>
                  <label className="text-xs font-bold block">
                    Reason
                    <select
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      className="mt-1 h-9 w-full rounded-xl border px-2.5 text-xs font-medium outline-none"
                      style={{ backgroundColor: palette.canvas, borderColor: palette.border, color: palette.text }}
                    >
                      {reasonOptions.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  {returnRequestType !== "replacement" && (
                    <label className="text-xs font-bold block">
                      Refund Method
                      <select
                        value={
                          effectiveRefundMethods.includes(returnRefundMethod)
                            ? returnRefundMethod
                            : effectiveRefundMethods[0]
                        }
                        onChange={(e) => setReturnRefundMethod(e.target.value)}
                        className="mt-1 h-9 w-full rounded-xl border px-2.5 text-xs font-medium outline-none"
                        style={{ backgroundColor: palette.canvas, borderColor: palette.border, color: palette.text }}
                      >
                        {effectiveRefundMethods.map((m) => (
                          <option key={m} value={m}>
                            {RETURN_REFUND_METHOD_LABELS[m] || m.replace(/_/g, " ")}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {/* 4. Explanation Note */}
                <label className="text-xs font-bold block">
                  <span>Explanation Note </span>
                  <span
                    className="font-semibold text-[10.5px]"
                    style={{ color: returnPolicy.requireCustomerNote ? "#e11d48" : palette.muted }}
                  >
                    {returnPolicy.requireCustomerNote ? "(Required)" : "(Optional)"}
                  </span>
                  <textarea
                    rows={2}
                    required={returnPolicy.requireCustomerNote}
                    value={returnNotes}
                    onChange={(e) => setReturnNotes(e.target.value)}
                    placeholder="Describe the item condition or issue clearly…"
                    className="mt-1 w-full rounded-xl border p-2.5 text-xs font-normal outline-none"
                    style={{ backgroundColor: palette.canvas, borderColor: palette.border, color: palette.text }}
                  />
                </label>

                {/* 5. Photo Evidence Upload */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>
                      Photo Evidence{" "}
                      <span
                        className="font-semibold text-[10.5px]"
                        style={{ color: returnPolicy.requirePhotoEvidence ? "#e11d48" : palette.muted }}
                      >
                        {returnPolicy.requirePhotoEvidence ? "(Required)" : "(Optional, up to 5)"}
                      </span>
                    </span>
                    {returnEvidenceUrls.length < 5 && (
                      <label
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold cursor-pointer hover:opacity-90"
                        style={{ backgroundColor: palette.primarySoft, borderColor: palette.primary, color: palette.primary }}
                      >
                        <Camera className="size-3.5" />
                        <span>{uploadingEvidence ? "Uploading…" : "Upload Photo"}</span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          disabled={uploadingEvidence}
                          className="hidden"
                          onChange={async (e) => {
                            const files = Array.from(e.target.files || []).slice(
                              0,
                              Math.max(0, 5 - returnEvidenceUrls.length),
                            );
                            e.target.value = "";
                            if (files.length === 0) return;
                            setUploadingEvidence(true);
                            setReturnFeedback(null);
                            try {
                              const uploaded: string[] = [];
                              for (const file of files) {
                                const res = await uploadReturnEvidence(storeSlug, file);
                                if (res.url) uploaded.push(res.url);
                              }
                              if (uploaded.length > 0) {
                                setReturnEvidenceUrls((prev) => [...prev, ...uploaded].slice(0, 5));
                              }
                            } catch (err) {
                              setReturnFeedback({
                                ok: false,
                                text: err instanceof Error ? err.message : "Could not upload photo.",
                              });
                            } finally {
                              setUploadingEvidence(false);
                            }
                          }}
                        />
                      </label>
                    )}
                  </div>

                  {returnEvidenceUrls.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {returnEvidenceUrls.map((url, idx) => (
                        <div
                          key={`${url}-${idx}`}
                          className="relative h-16 w-16 rounded-xl border overflow-hidden"
                          style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt={`Evidence ${idx + 1}`} className="h-full w-full object-cover" />
                          <button
                            type="button"
                            onClick={() => setReturnEvidenceUrls((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-black/75 text-white cursor-pointer"
                            aria-label="Remove photo"
                          >
                            <X className="size-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Estimated Refund Box & Store Review Notice */}
                <div
                  className="rounded-xl border p-3 space-y-1.5"
                  style={{ backgroundColor: palette.primarySoft, borderColor: palette.primary }}
                >
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>{returnRequestType === "replacement" ? "Request Summary" : "Estimated Refund Amount"}</span>
                    <span className="font-mono text-sm font-extrabold" style={{ color: palette.primary }}>
                      {returnRequestType === "replacement"
                        ? "Item Replacement"
                        : formatPaise(estimatedRefundPaise, currencyMeta)}
                    </span>
                  </div>
                  <p className="text-[11px] flex items-start gap-1.5" style={{ color: palette.muted }}>
                    <Info className="mt-0.5 size-3.5 shrink-0" style={{ color: palette.primary }} />
                    <span>Your request will be reviewed by the store before approval &amp; refund.</span>
                  </p>
                  {returnPolicy.policyNotice && (
                    <p className="text-[10.5px]" style={{ color: palette.muted }}>
                      {returnPolicy.policyNotice}
                    </p>
                  )}
                </div>

                {returnFeedback && (
                  <p
                    className="rounded-xl border px-3 py-2 text-xs font-semibold"
                    style={
                      returnFeedback.ok
                        ? {
                            backgroundColor: palette.successSoft,
                            borderColor: palette.success,
                            color: palette.success,
                          }
                        : {
                            backgroundColor: palette.isDark ? "#33121B" : "#FFF1F2",
                            borderColor: palette.isDark ? "#7F1D1D" : "#FECDD3",
                            color: palette.isDark ? "#FDA4AF" : "#BE123C",
                          }
                    }
                  >
                    {returnFeedback.text}
                  </p>
                )}

                <div className="flex justify-end gap-2 border-t pt-3" style={{ borderColor: palette.border }}>
                  <button
                    type="button"
                    onClick={() => setReturnOrderModal(null)}
                    className="h-9 rounded-xl border px-4 text-xs font-semibold cursor-pointer"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReturn || uploadingEvidence}
                    className="h-9 rounded-xl px-4 text-xs font-bold disabled:opacity-50 cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    {submittingReturn ? "Submitting…" : "Submit for Store Review"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* DB-Backed Saved Addresses Sheet */}
      <StorefrontAddressSheet
        open={addressSheetOpen}
        storeSlug={storeSlug}
        palette={palette}
        addresses={addresses}
        selectedAddressId={addresses.find((a) => a.is_default)?.id || addresses[0]?.id || null}
        customerDefaultName={customer?.name || ""}
        customerDefaultPhone={customer?.phone || ""}
        onClose={() => setAddressSheetOpen(false)}
        onSelect={() => setAddressSheetOpen(false)}
        onAddressesChange={(nextAddrs) => {
          setAddresses(nextAddrs);
          const cur = readCustomerSession();
          if (cur) writeCustomerSession({ ...cur, addresses: nextAddrs });
        }}
        onPickOnMap={(cb) => {
          pendingMapCbRef.current = cb;
          setMapModalOpen(true);
        }}
      />

      <DeliveryLocationModal
        open={mapModalOpen}
        onClose={() => {
          pendingMapCbRef.current = null;
          setMapModalOpen(false);
        }}
        brandPrimaryColor={palette.primary}
        googleMapsApiKey={googleMapsApiKey}
        initialAddress=""
        initialLandmark=""
        initialPincode=""
        initialLat={storeLat}
        initialLng={storeLng}
        storeLat={storeLat}
        storeLng={storeLng}
        initialLabel="Home"
        savedAddresses={[]}
        selectedAddressId={null}
        onSelectSavedAddress={() => {}}
        onConfirmLocation={(res) => {
          if (pendingMapCbRef.current) {
            const cb = pendingMapCbRef.current;
            pendingMapCbRef.current = null;
            cb({
              address: res.address,
              landmark: res.landmark,
              pincode: res.pincode,
              latitude: res.latitude,
              longitude: res.longitude,
            });
          }
        }}
      />
      <StorefrontSupportModal
        isOpen={supportModalOpen}
        onClose={() => setSupportModalOpen(false)}
        slug={storeSlug}
        storeName={storeName}
        primaryColor={palette.primary}
        palette={palette}
        customerName={customer?.name || ""}
        customerPhone={customer?.phone || ""}
        customerEmail={customer?.email || ""}
        recentOrderNumbers={orders.map((o) => o.number).filter(Boolean)}
        helpFaqs={onlineSettings?.helpFaqs}
        generalInquiries={onlineSettings?.contact?.generalInquiries}
      />
    </div>
  );
}
