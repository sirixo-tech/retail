"use client";

import {
  ArrowLeft,
  Bike,
  Navigation,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  FileText,
  Heart,
  Loader2,
  MapPin,
  MessageSquare,
  Moon,
  MoreVertical,
  Package,
  Phone,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Store,
  Sun,
  Truck,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { formatTimeIST, parseServerDate } from "@selfx/types";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildStorefrontInvoicePdfUrl,
  downloadStorefrontInvoicePdf,
  resolveOrderTaxBreakdown,
} from "../../lib/invoice-actions";
import { useSmartPoll } from "../lib/use-smart-poll";
import {
  authHeaders,
  getReturnStatusMeta,
  initiateMaskedDriverCall,
  makeIdempotencyKey,
} from "../lib/storefront-client";
import {
  DEFAULT_STOREFRONT_CURRENCY,
  formatStorefrontCardPrice,
  resolveStorefrontCurrency,
  type StorefrontCurrencyMeta,
} from "../lib/storefront-i18n";
import { formatDriverVehicle, getOrderStatusMeta, isOrderFinished } from "../lib/order-status";
import { storefrontSkin } from "../theme-skin";
import { LiveOrderMap } from "../components/live-order-map";
import { DeliveryChatModal } from "./delivery-chat-modal";

type OrderLine = {
  id?: string;
  store_item_id: string;
  name: string;
  qty: number;
  unit_price_paise: number;
  total_paise: number;
  pick_result?: string | null;
  substitution_decision?: string | null;
};

type TimelineEvent = {
  from_status?: string;
  to_status: string;
  created_at: string;
};

type OrderData = {
  id: string | null;
  verified?: boolean;
  number: string;
  invoice_number?: string | null;
  token_number?: number | null;
  token_display?: string | null;
  tracking_token?: string | null;
  status: string;
  fulfillment: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_email?: string | null;
  customer_gstin?: string | null;
  buyer_gstin?: string | null;
  gstin?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  live_location_url?: string | null;
  delivery_staff_name?: string | null;
  delivery_staff_phone?: string | null;
  masked_calling_enabled?: boolean | null;
  can_call_driver?: boolean | null;
  brand_caller_id?: string | null;
  delivery_vehicle_type?: string | null;
  delivery_vehicle_number?: string | null;
  driver_lat?: number | null;
  driver_lng?: number | null;
  delivery_status?: string | null;
  address_snapshot?: {
    name?: string;
    phone?: string;
    email?: string;
    gstin?: string;
    line1?: string;
    line2?: string;
    city?: string;
    state?: string;
    pincode?: string;
    address?: string;
    delivery_slot?: string;
    customer_auth_mode?: string;
    tax_paise?: number;
    cgst_paise?: number;
    sgst_paise?: number;
    igst_paise?: number;
    cgst_pct?: number;
    sgst_pct?: number;
    igst_pct?: number;
    tax_inclusive?: boolean;
  } | string | null;
  subtotal_paise?: number | null;
  delivery_fee_paise?: number | null;
  packaging_fee_paise?: number | null;
  tip_paise?: number | null;
  discount_paise?: number | null;
  delivery_otp?: string | null;
  delivery_otp_hint?: string | null;
  tax_paise?: number | null;
  cgst_paise?: number | null;
  sgst_paise?: number | null;
  igst_paise?: number | null;
  cgst_pct?: number | null;
  sgst_pct?: number | null;
  igst_pct?: number | null;
  tax_inclusive?: boolean | null;
  coupon_code?: string | null;
  total_paise?: number | null;
  payment_status?: string | null;
  payment_method?: string | null;
  pickup_qr?: string | null;
  qr_validated_at?: string | null;
  delivery_promise_mode?: string | null;
  estimated_delivery_start_date?: string | null;
  estimated_delivery_date?: string | null;
  estimated_delivery_label?: string | null;
  estimated_delivery_note?: string | null;
  created_at: string;
  store: {
    name: string;
    slug: string;
    legal_name?: string | null;
    gstin?: string | null;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    city?: string | null;
    pincode?: string | null;
    lat?: number | null;
    lng?: number | null;
    google_maps_api_key?: string | null;
    show_live_map?: boolean | null;
  };
  lines: OrderLine[];
  timeline: TimelineEvent[];
};

function RouteBackdrop() {
  return (
    <div className="relative h-[360px] w-full overflow-hidden bg-[#f0f3f6] text-[var(--track)]">
      <svg className="h-full w-full" viewBox="0 0 400 360" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <rect width="400" height="360" fill="#f0f3f6" />
        <g fill="#e7ebef">
          <polygon points="20,80 90,60 120,130 50,150" />
          <polygon points="140,50 200,30 220,90 160,110" />
          <polygon points="240,40 310,20 330,80 260,100" />
          <polygon points="30,170 100,150 120,220 50,240" />
          <polygon points="35,260 110,240 130,310 60,330" />
          <polygon points="220,130 290,110 320,190 250,210" />
          <polygon points="210,230 280,210 300,280 230,300" />
        </g>
        <g stroke="#ffffff" strokeWidth="14" strokeLinecap="round" fill="none">
          <path d="M -20,120 L 420,50" />
          <path d="M -20,200 L 420,130" />
          <path d="M -20,290 L 420,220" />
          <path d="M 80,-20 L 150,380" />
          <path d="M 190,-20 L 260,380" />
          <path d="M 310,-20 L 370,380" />
        </g>
        <path d="M 120,275 C 105,210 115,165 200,155 C 205,100 195,85 270,75" fill="none" stroke="currentColor" strokeWidth="5.5" strokeLinecap="round" />
      </svg>
      <div className="absolute left-[30%] top-[76%] flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--track)]/20">
        <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--track)] text-white">
          <Navigation size={12} className="rotate-45 fill-white stroke-none" />
        </div>
      </div>
      <div className="absolute left-1/2 top-[43%] flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-slate-100 bg-white text-slate-800 shadow-xl">
        <Bike size={18} />
      </div>
      <div className="absolute left-[68%] top-[21%] flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-[var(--track)] bg-white">
        <div className="h-3 w-3 rounded-full bg-[var(--track)]" />
      </div>
    </div>
  );
}

function formatArrivalTime(createdAtString?: string, slot?: string): string {
  if (slot && slot.trim()) {
    return slot.trim();
  }
  if (!createdAtString) return "";
  try {
    const d = parseServerDate(createdAtString);
    if (!d) return "";
    const eta = new Date(d.getTime() + 35 * 60_000);
    const formatted = formatTimeIST(eta, { fallback: "" });
    return formatted ? `at ${formatted}` : "";
  } catch {
    return "";
  }
}

export default function TrackPage() {
  const [number, setNumber] = useState("");
  const [phone, setPhone] = useState("");
  const [trackingToken, setTrackingToken] = useState("");
  const [order, setOrder] = useState<OrderData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [showDetailsAccordion, setShowDetailsAccordion] = useState(true);
  const [chatModalOpen, setChatModalOpen] = useState(false);
  const [skinSettings, setSkinSettings] = useState<any>(null);
  const [storeMeta, setStoreMeta] = useState<{
    legalName?: string | null;
    gstin?: string | null;
    address?: string | null;
    city?: string | null;
    pincode?: string | null;
    phone?: string | null;
    email?: string | null;
    currencySymbol?: string;
    currency?: StorefrontCurrencyMeta;
  } | null>(null);
  const formatOrderMoney = (paise: number) =>
    formatStorefrontCardPrice(paise, storeMeta?.currency ?? DEFAULT_STOREFRONT_CURRENCY);
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [subUuidByLine, setSubUuidByLine] = useState<Record<string, string>>({});
  const [orderReturns, setOrderReturns] = useState<any[]>([]);
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returnReason, setReturnReason] = useState("damaged_item");
  const [returnMethod, setReturnMethod] = useState("original_gateway");
  const [returnNotes, setReturnNotes] = useState("");
  const [returnLineQtys, setReturnLineQtys] = useState<Record<string, number>>({});
  const [submittingReturn, setSubmittingReturn] = useState(false);
  const [returnNotice, setReturnNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [callingDriver, setCallingDriver] = useState(false);
  const [maskedCallModal, setMaskedCallModal] = useState<{
    mode: "masked_bridge" | "virtual_number" | "error";
    brandCallerId: string;
    virtualNumber?: string | null;
    message: string;
  } | null>(null);

  const didInitialTrackRef = useRef(false);
  const trackCooldownUntilRef = useRef(0);

  // Auto-fill from URL parameters on mount (StrictMode-safe + instant prefetch hydration)
  useEffect(() => {
    if (typeof window === "undefined" || didInitialTrackRef.current) return;
    didInitialTrackRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const ordParam = (params.get("order") || params.get("number") || "").trim();
    const phoneParam = (params.get("phone") || "").trim();
    const tokenParam = (params.get("token") || params.get("tracking_token") || "").trim();

    const readCachedOrderMeta = (targetNum: string): { phone: string; trackingToken: string } => {
      if (!targetNum) return { phone: "", trackingToken: "" };
      for (const raw of [
        window.sessionStorage.getItem("selfx_track_prefetch"),
        window.localStorage.getItem("selfx_guest_active_order"),
        window.localStorage.getItem("selfx_last_placed_order"),
      ]) {
        if (!raw) continue;
        try {
          const cached = JSON.parse(raw) as {
            number?: string;
            phone?: string;
            customer_phone?: string;
            tracking_token?: string;
          };
          if (cached?.number === targetNum) {
            return {
              phone: (cached.phone || cached.customer_phone || "").trim(),
              trackingToken: (cached.tracking_token || "").trim(),
            };
          }
        } catch {
          // ignore malformed cache
        }
      }
      return { phone: "", trackingToken: "" };
    };

    const tryHydratePrefetch = (targetNum: string) => {
      if (!targetNum) return;
      for (const raw of [
        window.sessionStorage.getItem("selfx_track_prefetch"),
        window.localStorage.getItem("selfx_guest_active_order"),
      ]) {
        if (!raw) continue;
        try {
          const cached = JSON.parse(raw) as Partial<OrderData> & { number?: string };
          if (cached?.number && cached.number === targetNum && Array.isArray(cached.lines) && cached.store?.name) {
            setOrder(cached as OrderData);
            return;
          }
        } catch {
          // ignore malformed cache
        }
      }
    };

    if (ordParam) {
      const cachedMeta = readCachedOrderMeta(ordParam);
      const resolvedPhone = phoneParam || cachedMeta.phone;
      const resolvedToken = tokenParam || cachedMeta.trackingToken;
      setNumber(ordParam);
      if (resolvedPhone) setPhone(resolvedPhone);
      if (resolvedToken) setTrackingToken(resolvedToken);
      tryHydratePrefetch(ordParam);
      void fetchTrack(ordParam, resolvedPhone, false, resolvedToken);
    } else {
      const lastOrder =
        window.localStorage.getItem("selfx_guest_active_order") ||
        window.localStorage.getItem("selfx_last_placed_order");
      if (lastOrder) {
        try {
          const parsed = JSON.parse(lastOrder) as {
            number?: string;
            phone?: string;
            customer_phone?: string;
            tracking_token?: string;
          };
          if (parsed.number) {
            setNumber(parsed.number);
            const ph = parsed.phone || parsed.customer_phone || "";
            if (ph) setPhone(ph);
            if (parsed.tracking_token) setTrackingToken(parsed.tracking_token);
            tryHydratePrefetch(parsed.number);
            void fetchTrack(parsed.number, ph, false, parsed.tracking_token || "");
          }
        } catch {
          // ignore
        }
      }
    }
  }, []);

  useEffect(() => {
    const slug =
      order?.store?.slug ||
      (typeof window !== "undefined" ? window.localStorage.getItem("selfx_active_store_slug_v1") : "") ||
      "";
    if (!slug) return;
    let cancelled = false;
    void fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled) return;
        const d = json?.data ?? null;
        const os = d?.online_store_settings ?? null;
        const ts = d?.tenant_settings ?? null;
        setSkinSettings(os);
        if (d) {
          const resolvedCurrency = resolveStorefrontCurrency(d);
          setStoreMeta({
            legalName: ts?.legalName || ts?.tradeName || null,
            gstin: ts?.gstin || null,
            address: d.address_line || ts?.registeredAddress || os?.contact?.storeAddress || null,
            city: d.city || os?.contact?.city || null,
            pincode: d.pincode || os?.contact?.pincode || os?.contact?.postalCode || null,
            phone: os?.contact?.supportPhone || ts?.supportPhone || d.phone || null,
            email: os?.contact?.supportEmail || ts?.supportEmail || null,
            currencySymbol: resolvedCurrency.symbol || resolvedCurrency.code || "₹",
            currency: resolvedCurrency,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [order?.store?.slug]);

  async function fetchTrack(
    num: string,
    ph: string,
    silent = false,
    tok = trackingToken,
    retryAttempt = 0,
  ) {
    if (!num.trim()) {
      if (!silent) setError("Please enter your Order Number.");
      return;
    }
    if (silent && Date.now() < trackCooldownUntilRef.current) {
      return;
    }
    if (!silent) setLoading(true);
    if (!silent) setError(null);

    try {
      const res = await fetch("/api/v1/public/orders/track", {
        method: "POST",
        credentials: "include",
        headers: authHeaders({
          "Content-Type": "application/json",
          ...(tok ? { "X-Order-Tracking-Token": tok } : {}),
        }),
        body: JSON.stringify({
          number: num.trim(),
          phone: ph.trim() || undefined,
          tracking_token: tok || undefined,
        }),
      });

      if (!res.ok) {
        if (res.status === 429) {
          const retryAfterSec = Number(res.headers.get("Retry-After") || 0);
          const delayMs =
            Number.isFinite(retryAfterSec) && retryAfterSec > 0
              ? Math.min(retryAfterSec * 1000, 10_000)
              : retryAttempt === 0
                ? 2500
                : 5000;
          trackCooldownUntilRef.current = Date.now() + Math.max(delayMs, 15_000);
          if (!silent && retryAttempt < 2) {
            window.setTimeout(() => {
              void fetchTrack(num, ph, false, tok, retryAttempt + 1);
            }, delayMs);
            return;
          }
          if (!silent) {
            setError("Too many live refreshes right now. Please wait a few seconds and try again.");
          }
          return;
        }

        const errJson = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        if (!silent) {
          setError(
            res.status === 404
              ? "No order found matching this Order Number. Please double-check."
              : errJson?.error?.message || "Unable to load order details right now. Please try again.",
          );
          if (res.status === 404) {
            setOrder(null);
          }
        }
        return;
      }

      const json = (await res.json()) as { data: OrderData };
      setOrder(json.data);
      setError(null);
      setShowSearchModal(false);
    } catch {
      if (!silent) setError("Failed to connect to the store server. Please try again.");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  const activeTrackingToken = (trackingToken || order?.tracking_token || "").trim();
  const isOrderActive = Boolean(order && !isOrderFinished(order.status, order.delivery_status));
  const [sseConnected, setSseConnected] = useState(false);
  const [sseFallbackForToken, setSseFallbackForToken] = useState<string | null>(null);
  const sseFallbackActive =
    Boolean(activeTrackingToken) && sseFallbackForToken === activeTrackingToken;

  const fetchTrackRef = useRef(fetchTrack);
  fetchTrackRef.current = fetchTrack;
  const liveTrackTargetRef = useRef<{ number: string; phone: string; token: string }>({
    number: "",
    phone: "",
    token: "",
  });
  liveTrackTargetRef.current = {
    number: order?.number || number,
    phone: phone || order?.customer_phone || "",
    token: activeTrackingToken,
  };

  // Wave 2: Live SSE order & delivery status updates via EventSource when tracking an active order
  useEffect(() => {
    if (
      !isOrderActive ||
      !activeTrackingToken ||
      sseFallbackActive ||
      typeof window === "undefined" ||
      typeof window.EventSource === "undefined"
    ) {
      setSseConnected(false);
      return;
    }

    let disposed = false;
    let refreshInFlight = false;
    let refreshQueued = false;
    let hasOpened = false;
    let consecutiveErrors = 0;

    const streamUrl = `/api/v1/public/orders/${encodeURIComponent(activeTrackingToken)}/stream`;
    let es: EventSource | null = null;

    const triggerQuietRefresh = () => {
      if (disposed) return;
      const target = liveTrackTargetRef.current;
      if (!target.number.trim()) return;
      if (refreshInFlight) {
        refreshQueued = true;
        return;
      }
      refreshInFlight = true;
      void fetchTrackRef
        .current(target.number, target.phone, true, target.token)
        .finally(() => {
          refreshInFlight = false;
          if (!disposed && refreshQueued) {
            refreshQueued = false;
            triggerQuietRefresh();
          }
        });
    };

    const onLiveUpdateEvent = () => {
      if (disposed) return;
      consecutiveErrors = 0;
      triggerQuietRefresh();
    };

    const closeSource = () => {
      if (!es) return;
      es.removeEventListener("order.updated", onLiveUpdateEvent);
      es.removeEventListener("delivery.updated", onLiveUpdateEvent);
      es.removeEventListener("fallback", onFallbackEvent);
      es.close();
      es = null;
    };

    const fallbackToPoll = () => {
      if (disposed) return;
      disposed = true;
      closeSource();
      setSseConnected(false);
      setSseFallbackForToken(activeTrackingToken);
    };

    const onFallbackEvent = () => {
      fallbackToPoll();
    };

    try {
      es = new EventSource(streamUrl);
    } catch {
      setSseConnected(false);
      setSseFallbackForToken(activeTrackingToken);
      return;
    }

    es.onopen = () => {
      if (disposed) return;
      hasOpened = true;
      consecutiveErrors = 0;
      setSseConnected(true);
    };

    es.addEventListener("order.updated", onLiveUpdateEvent);
    es.addEventListener("delivery.updated", onLiveUpdateEvent);
    es.addEventListener("fallback", onFallbackEvent);

    es.onmessage = (event) => {
      if (disposed || !event.data) return;
      try {
        const parsed = JSON.parse(String(event.data)) as { type?: string; event?: string } | null;
        const evtType = String(parsed?.event || parsed?.type || "").trim().toLowerCase();
        if (evtType === "fallback") {
          fallbackToPoll();
        } else if (evtType === "order.updated" || evtType === "delivery.updated") {
          onLiveUpdateEvent();
        }
      } catch {
        // Ignore non-JSON heartbeat frames
      }
    };

    es.onerror = () => {
      if (disposed) return;
      consecutiveErrors += 1;
      if (!es || es.readyState === EventSource.CLOSED || !hasOpened || consecutiveErrors >= 2) {
        fallbackToPoll();
        return;
      }
      setSseConnected(false);
    };

    return () => {
      disposed = true;
      closeSource();
      setSseConnected(false);
    };
  }, [isOrderActive, activeTrackingToken, sseFallbackActive]);

  // Live polling every 20s fallback when SSE is unavailable/errored (relaxed 60s safety heartbeat while SSE is connected)
  useSmartPoll(
    async () => {
      if (!order || isOrderFinished(order.status, order.delivery_status)) return;
      await fetchTrack(order.number, phone || order.customer_phone || "", true, activeTrackingToken);
    },
    sseConnected ? 60_000 : 20_000,
    { enabled: isOrderActive, immediate: false },
  );

  // Fetch existing order return (RMA) requests
  useEffect(() => {
    if (!order?.store?.slug || !order?.number) return;
    let cancelled = false;
    const tok = trackingToken || order.tracking_token || "";
    const qs = new URLSearchParams({ order_number: order.number });
    if (tok) qs.set("tracking_token", tok);
    void fetch(
      `/api/v1/public/stores/${encodeURIComponent(order.store.slug)}/returns?${qs.toString()}`,
      {
        credentials: "include",
        headers: authHeaders({
          Accept: "application/json",
          ...(tok ? { "X-Order-Tracking-Token": tok } : {}),
        }),
      },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && Array.isArray(json?.data)) {
          setOrderReturns(json.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [order?.store?.slug, order?.number, order?.tracking_token, trackingToken]);

  function openReturnModal() {
    if (!order) return;
    const map: Record<string, number> = {};
    for (const ln of order.lines || []) {
      map[ln.store_item_id] = ln.qty;
    }
    setReturnLineQtys(map);
    setReturnNotice(null);
    setReturnModalOpen(true);
  }

  async function handleSubmitOrderReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!order?.store?.slug) return;
    const lines = (order.lines || [])
      .map((ln) => ({
        store_item_id: ln.store_item_id,
        qty: Math.min(ln.qty, Math.max(0, Number(returnLineQtys[ln.store_item_id] ?? 0))),
      }))
      .filter((l) => l.qty > 0);
    if (lines.length === 0) {
      setReturnNotice({ ok: false, text: "Select at least one item quantity to return." });
      return;
    }
    setSubmittingReturn(true);
    setReturnNotice(null);
    const tok = trackingToken || order.tracking_token || "";
    try {
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(order.store.slug)}/orders/${encodeURIComponent(order.number)}/returns`,
        {
          method: "POST",
          credentials: "include",
          headers: authHeaders({
            Accept: "application/json",
            "Content-Type": "application/json",
            "Idempotency-Key": makeIdempotencyKey("ret"),
            ...(tok ? { "X-Order-Tracking-Token": tok } : {}),
          }),
          body: JSON.stringify({
            phone: (phone || order.customer_phone || "").trim() || undefined,
            tracking_token: tok || undefined,
            reason_code: returnReason,
            refund_method: returnMethod,
            customer_notes: returnNotes.trim() || undefined,
            lines,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReturnNotice({ ok: false, text: json?.error?.message || "Could not submit return request." });
        return;
      }
      setReturnNotice({
        ok: true,
        text: `Return ${json?.data?.return?.rma_number || "request"} submitted! Store review is underway.`,
      });
      setReturnModalOpen(false);
      setReturnNotes("");
      const listQs = new URLSearchParams({ order_number: order.number });
      if (tok) listQs.set("tracking_token", tok);
      const listRes = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(order.store.slug)}/returns?${listQs.toString()}`,
        {
          credentials: "include",
          headers: authHeaders({
            Accept: "application/json",
            ...(tok ? { "X-Order-Tracking-Token": tok } : {}),
          }),
        },
      );
      if (listRes.ok) {
        const listJson = await listRes.json();
        if (Array.isArray(listJson?.data)) setOrderReturns(listJson.data);
      }
    } catch {
      setReturnNotice({ ok: false, text: "Network error submitting return request." });
    } finally {
      setSubmittingReturn(false);
    }
  }

  function copyOrderNumber() {
    if (!order) return;
    void navigator.clipboard.writeText(order.number);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const orderStatusMeta = useMemo(
    () => getOrderStatusMeta(order?.status, order?.delivery_status),
    [order?.status, order?.delivery_status],
  );

  // Unified 5-step progress mapping across Storefront & user_app:
  // Negative (-1): cancelled / rejected / voided / delivery_failed / expired
  // Step 0: Placed (awaiting_payment / placed)
  // Step 1: Confirmed (accepted / confirmed)
  // Step 2: Packing (packing / partner_assigned / ready / ready_for_pickup)
  // Step 3: On the way (out_for_delivery / dispatched / arrived)
  // Step 4: Delivered (delivered / completed / picked_up)
  const stepStatus = useMemo(() => {
    if (!order) {
      return {
        stepIndex: 0,
        isWaiting: true,
        isNegative: false,
        isProcessing: false,
        heroTitle: "Track an order",
      };
    }
    return {
      stepIndex: orderStatusMeta.stepIndex,
      isWaiting: orderStatusMeta.stepIndex === 0,
      isNegative: orderStatusMeta.isNegative,
      isProcessing: !orderStatusMeta.isTerminal && orderStatusMeta.stepIndex > 0,
      heroTitle: orderStatusMeta.heroTitle,
    };
  }, [order, orderStatusMeta]);

  const deliverySlot = useMemo(() => {
    if (!order?.address_snapshot) return null;
    if (typeof order.address_snapshot === "object" && order.address_snapshot.delivery_slot) {
      return order.address_snapshot.delivery_slot;
    }
    return null;
  }, [order]);

  const arrivingText = useMemo(() => {
    if (orderStatusMeta.isNegative) {
      return orderStatusMeta.subtitle;
    }
    if (orderStatusMeta.key === "delivered") {
      return "Delivered safely";
    }
    if (orderStatusMeta.key === "arrived") {
      return "Your delivery partner is at your drop-off location";
    }
    if (orderStatusMeta.key === "awaiting_payment") {
      return orderStatusMeta.subtitle;
    }
    if (order?.estimated_delivery_label && order.estimated_delivery_label.trim()) {
      return order.estimated_delivery_label.trim();
    }
    if (orderStatusMeta.key === "placed") {
      return orderStatusMeta.subtitle;
    }
    const arrival = formatArrivalTime(order?.created_at, deliverySlot || undefined);
    return arrival ? `Arriving ${arrival}` : "Delivery date updates once the store confirms dispatch";
  }, [order, deliverySlot, orderStatusMeta]);

  // HIGH-07: Never fabricate a deterministic 4-digit OTP from order_id; display only the real server-issued delivery OTP.
  const verificationCode = useMemo(() => {
    if (!order || order.verified === false) return "";
    return String(order.delivery_otp_hint || order.delivery_otp || "").trim();
  }, [order]);

  // Delivery rider assignment resolution (reflecting real assigned delivery staff from delivery orders)
  const hasAssignedDriver = Boolean(
    order?.delivery_staff_name && order.delivery_staff_name.trim().length > 0 && order.delivery_staff_name.trim().toLowerCase() !== "unassigned"
  );
  const driverName = hasAssignedDriver
    ? order!.delivery_staff_name!.trim()
    : order?.fulfillment === "pickup"
    ? "Store Pickup Counter"
    : "Assigning Delivery Partner...";
  const driverSubtitle = hasAssignedDriver
    ? "Assigned delivery partner"
    : order?.fulfillment === "pickup"
    ? "Staff preparing your items at counter"
    : "Store is preparing items for dispatch";
  const driverVehicleBadge = formatDriverVehicle(
    order?.delivery_vehicle_type,
    order?.delivery_vehicle_number,
  );
  const orderFinished = Boolean(order && isOrderFinished(order.status, order.delivery_status));
  const maskedCallingEnabled = Boolean(order?.masked_calling_enabled);
  const canCallDriver = Boolean(order?.can_call_driver) && !orderFinished;
  const brandCallerId = order?.brand_caller_id?.trim() || "Company Delivery Line";
  const assignedDriverPhone = orderFinished ? "" : order?.delivery_staff_phone?.trim() || "";
  const useMaskedCallFlow =
    !orderFinished && (maskedCallingEnabled || (canCallDriver && !assignedDriverPhone));
  const driverPhone = useMaskedCallFlow ? "" : assignedDriverPhone || order?.store?.phone || "";
  const cleanPhone = driverPhone.replace(/\D/g, "");

  const handleCallDriver = async () => {
    if (!order?.id || callingDriver) return;
    setCallingDriver(true);
    try {
      const cleanCustomerPhone =
        phone.trim() ||
        (order.customer_phone && !order.customer_phone.includes("*")
          ? order.customer_phone.trim()
          : "");
      const res = await initiateMaskedDriverCall(order.id, {
        tracking_token: trackingToken.trim() || order.tracking_token || undefined,
        phone: cleanCustomerPhone || undefined,
      });
      if (!res.ok) {
        setMaskedCallModal({
          mode: "error",
          brandCallerId,
          message: res.message,
        });
        return;
      }
      const resolvedBrand = res.data.brand_caller_id?.trim() || brandCallerId;
      if (res.data.mode === "virtual_number" && res.data.virtual_number) {
        const dialNum = res.data.virtual_number.replace(/[^\d+]/g, "");
        setMaskedCallModal({
          mode: "virtual_number",
          brandCallerId: resolvedBrand,
          virtualNumber: res.data.virtual_number,
          message:
            res.data.message ||
            `Dial the protected ${resolvedBrand} number below to speak with your delivery partner.`,
        });
        if (dialNum && typeof window !== "undefined") {
          window.location.href = `tel:${dialNum}`;
        }
        return;
      }
      if (res.data.mode === "direct") {
        const directTarget = (res.data.fallback_phone || assignedDriverPhone || "").replace(/[^\d+]/g, "");
        if (directTarget && typeof window !== "undefined") {
          window.location.href = `tel:${directTarget}`;
          return;
        }
      }
      setMaskedCallModal({
        mode: "masked_bridge",
        brandCallerId: resolvedBrand,
        message:
          res.data.message ||
          `Connecting via Company Delivery Line — answer the incoming call from ${resolvedBrand} to speak with your delivery partner.`,
      });
    } finally {
      setCallingDriver(false);
    }
  };

  const handleGoBack = () => {
    if (typeof window !== "undefined") {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        const storeSlug = order?.store?.slug || window.localStorage.getItem("selfx_active_store_slug_v1") || "";
        window.location.href = storeSlug ? `/store/${encodeURIComponent(storeSlug)}` : "/";
      }
    }
  };

  const skin = storefrontSkin(skinSettings);
  const showLiveMap =
    typeof order?.store?.show_live_map === "boolean"
      ? order.store.show_live_map
      : skinSettings?.delivery?.showLiveMap !== false &&
        skinSettings?.tracking?.showLiveMap !== false;
  const hasRealMap = Boolean(
    showLiveMap &&
      order?.store?.google_maps_api_key &&
      typeof order.store.lat === "number" &&
      typeof order.store.lng === "number",
  );
  const addressLine = typeof order?.address_snapshot === "string"
    ? order.address_snapshot
    : [
        order?.address_snapshot?.address,
        order?.address_snapshot?.line1,
        order?.address_snapshot?.line2,
        order?.address_snapshot?.city,
        order?.address_snapshot?.pincode,
      ].filter(Boolean).join(", ");
  const taxBreakdown = useMemo(
    () =>
      resolveOrderTaxBreakdown(
        order && typeof order.total_paise === "number"
          ? {
              ...order,
              subtotal_paise: order.subtotal_paise ?? 0,
              delivery_fee_paise: order.delivery_fee_paise ?? 0,
              discount_paise: order.discount_paise ?? 0,
              total_paise: order.total_paise,
            }
          : null,
      ),
    [order],
  );
  const buyerGstin = useMemo(() => {
    if (!order) return "";
    const snapGstin =
      order.address_snapshot && typeof order.address_snapshot === "object"
        ? order.address_snapshot.gstin
        : null;
    return String(order.buyer_gstin || order.customer_gstin || order.gstin || snapGstin || "")
      .trim()
      .toUpperCase();
  }, [order]);

  const handleDownloadInvoicePdf = async () => {
    if (!order) return;
    const targetSlug =
      order.store?.slug ||
      (typeof window !== "undefined" ? window.localStorage.getItem("selfx_active_store_slug_v1") : "") ||
      "";
    if (!targetSlug) {
      setInvoiceError("Store information is missing for this order.");
      return;
    }
    setDownloadingInvoice(true);
    setInvoiceError(null);
    try {
      const cleanPhoneParam =
        phone.trim() ||
        (order.customer_phone && !order.customer_phone.includes("*") ? order.customer_phone.trim() : "");
      const url = buildStorefrontInvoicePdfUrl(targetSlug, order.id || order.number, {
        token: trackingToken.trim() || order.tracking_token || undefined,
        phone: cleanPhoneParam || undefined,
      });
      const res = await downloadStorefrontInvoicePdf(
        url,
        `Tax-Invoice-${order.invoice_number || order.number}.pdf`,
      );
      if (!res.ok) {
        setInvoiceError(res.error || "Could not download tax invoice PDF.");
      }
    } finally {
      setDownloadingInvoice(false);
    }
  };

  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("selfx_storefront_dark_mode") === "1") {
        setDarkMode(true);
      }
    } catch {}
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem("selfx_storefront_dark_mode", darkMode ? "1" : "0");
    } catch {}
    document.documentElement.dataset.storefrontTheme = darkMode ? "dark" : "light";
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  // Main UI
  return (
    <div
      data-sf-theme={skin.variant === "default" ? undefined : skin.variant}
      data-storefront-theme={darkMode ? "dark" : "light"}
      className={`track-page min-h-screen transition-colors ${
        darkMode ? "bg-[#0b1120] text-slate-100" : "text-slate-900"
      }`}
      style={{
        background: darkMode ? "#0b1120" : skin.page,
        fontFamily: skin.fontFamily,
        ["--track" as string]: skin.primary,
        ["--track-tint-base" as string]: darkMode ? "#111827" : "#ffffff",
      }}
    >
      <style>{`
        ${skin.css || ""}
        .track-page .bg-\\[\\#22c55e\\],
        .track-page .bg-\\[\\#16a34a\\],
        .track-page .bg-\\[\\#10b981\\],
        .track-page .hover\\:bg-green-700:hover { background-color: var(--track) !important; }
        .track-page .text-\\[\\#16a34a\\],
        .track-page .text-\\[\\#22c55e\\],
        .track-page .group-hover\\:text-\\[\\#16a34a\\]:hover { color: var(--track) !important; }
        .track-page .border-\\[\\#16a34a\\],
        .track-page .focus\\:border-\\[\\#16a34a\\]:focus { border-color: var(--track) !important; }
        .track-page .bg-\\[\\#ecfdf5\\] { background-color: color-mix(in srgb, var(--track) 12%, var(--track-tint-base, white)) !important; }
        .track-page .text-emerald-600,
        .track-page .text-emerald-800 { color: var(--track) !important; }
        .track-page .bg-emerald-50,
        .track-page .bg-emerald-50\\/90 { background-color: color-mix(in srgb, var(--track) 10%, var(--track-tint-base, white)) !important; }
        .track-page .border-emerald-200,
        .track-page .border-emerald-200\\/80 { border-color: color-mix(in srgb, var(--track) 28%, var(--track-tint-base, white)) !important; }
        .track-page .ring-emerald-100,
        .track-page .ring-emerald-200 { --tw-ring-color: color-mix(in srgb, var(--track) 28%, var(--track-tint-base, white)) !important; }
        .track-page .bg-emerald-400,
        .track-page .bg-emerald-500 { background-color: var(--track) !important; }
      `}</style>
      <div
        className={`relative mx-auto min-h-screen w-full ${
          showLiveMap
            ? "max-w-xl bg-white dark:bg-[#0b1120] shadow-2xl lg:max-w-6xl lg:bg-transparent lg:shadow-none"
            : "max-w-3xl bg-transparent"
        }`}
      >
        {/* ==================================================================== */}
        {/* 1. TOP HEADER (Floating over map when enabled; clean sticky bar when map hidden) */}
        {/* ==================================================================== */}
        <header
          className={
            showLiveMap
              ? "absolute inset-x-0 top-0 z-30 lg:sticky lg:border-b lg:border-slate-200 lg:dark:border-slate-800 lg:bg-white lg:dark:bg-[#111827]"
              : "sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md"
          }
        >
          <div
            className={`mx-auto flex h-16 items-center justify-between px-4 ${
              showLiveMap ? "max-w-xl lg:max-w-6xl lg:px-6" : "max-w-3xl sm:px-6"
            }`}
          >
          {/* Back Button */}
          <button
            type="button"
            onClick={handleGoBack}
            aria-label="Back to store"
            className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100 transition active:scale-95 cursor-pointer ${
              showLiveMap ? "shadow-md lg:shadow-2xs" : "shadow-2xs hover:bg-slate-50 dark:hover:bg-slate-800"
            }`}
          >
            <ArrowLeft size={19} className="stroke-[2.5]" />
          </button>

          {/* Centered Title */}
          <div
            className={`flex min-w-0 items-center gap-2 ${
              showLiveMap
                ? "rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-4 py-2 shadow-md lg:rounded-none lg:border-0 lg:bg-transparent lg:px-0 lg:py-0 lg:shadow-none"
                : "px-2"
            }`}
          >
            <div className={`min-w-0 text-center ${showLiveMap ? "lg:text-left" : ""}`}>
              <h1 className="truncate text-sm font-bold tracking-tight sm:text-base text-slate-900 dark:text-white">
                Tracking Order
              </h1>
              {order?.number ? (
                <p
                  className={`${
                    showLiveMap ? "hidden lg:block" : "block"
                  } truncate text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-400`}
                >
                  {order.number}
                </p>
              ) : null}
            </div>
            {skinSettings?.appearance?.enableDarkModeToggle !== false ? (
              <button
                type="button"
                onClick={() => setDarkMode(!darkMode)}
                aria-label="Toggle theme"
                className="ml-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/5 dark:bg-white/10 transition cursor-pointer"
              >
                {darkMode ? <Sun size={13} className="text-amber-300" /> : <Moon size={13} />}
              </button>
            ) : null}
          </div>

          {/* Options Menu Button (Three Dots) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMenu((prev) => !prev)}
              aria-label="Order options"
              className={`flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-full bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition active:scale-95 cursor-pointer ${
                showLiveMap ? "shadow-md lg:shadow-2xs" : "shadow-2xs"
              }`}
            >
              <MoreVertical size={19} className="stroke-[2.5]" />
            </button>

            {/* Dropdown Menu */}
            {showMenu && (
              <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-[#151923] p-2 shadow-xl z-50 animate-in fade-in zoom-in-95 duration-150">
                {order && (
                  <button
                    type="button"
                    disabled={downloadingInvoice}
                    onClick={() => {
                      setShowMenu(false);
                      void handleDownloadInvoicePdf();
                    }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left cursor-pointer disabled:opacity-60"
                  >
                    <Download size={15} className="text-slate-500 dark:text-slate-400" />
                    <span>{downloadingInvoice ? "Downloading Invoice…" : "Download Tax Invoice (PDF)"}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    copyOrderNumber();
                    setShowMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  <Copy size={15} className="text-slate-500 dark:text-slate-400" />
                  <span>{copied ? "Copied!" : "Copy Order ID"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowSearchModal(true);
                    setShowMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  <Search size={15} className="text-slate-500 dark:text-slate-400" />
                  <span>Lookup Another Order</span>
                </button>
                {order?.store?.phone && (
                  <a
                    href={`tel:${order.store.phone}`}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left cursor-pointer"
                  >
                    <Phone size={15} className="text-slate-500 dark:text-slate-400" />
                    <span>Call Store Support</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (navigator.share && order) {
                      void navigator.share({
                        title: `Track Order ${order.number}`,
                        url: window.location.href,
                      });
                    } else {
                      copyOrderNumber();
                    }
                    setShowMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  <Share2 size={15} className="text-slate-500 dark:text-slate-400" />
                  <span>Share Tracking</span>
                </button>
              </div>
            )}
          </div>
          </div>
        </header>

        {/* ==================================================================== */}
        {/* 2. OPTIONAL LIVE MAP OR STATIC ROUTE BACKDROP (Hidden cleanly when showLiveMap === false) */}
        {/* ==================================================================== */}
        <main
          className={
            showLiveMap
              ? `lg:mx-auto lg:grid lg:max-w-6xl lg:gap-6 lg:px-6 lg:py-6 ${
                  hasRealMap ? "lg:grid-cols-[minmax(0,1.15fr)_minmax(360px,460px)]" : ""
                }`
              : "mx-auto max-w-3xl px-4 py-5 sm:px-6 sm:py-7"
          }
        >
        {showLiveMap ? (
          <div className={hasRealMap ? "overflow-hidden lg:sticky lg:top-24 lg:h-[calc(100vh-7.5rem)] lg:rounded-3xl" : "lg:hidden"}>
            {hasRealMap && order ? (
              <LiveOrderMap
                storeLat={order.store.lat as number}
                storeLng={order.store.lng as number}
                storeName={order.store.name}
                storeAddress={order.store.address}
                customerLat={order.latitude}
                customerLng={order.longitude}
                customerAddress={addressLine || undefined}
                driverLat={order.driver_lat}
                driverLng={order.driver_lng}
                orderNumber={order.number}
                orderStatus={order.status}
                fulfillment={order.fulfillment}
                deliveryStaffName={order.delivery_staff_name}
                deliveryStaffPhone={useMaskedCallFlow || orderFinished ? null : order.delivery_staff_phone}
                maskedCallingEnabled={maskedCallingEnabled}
                canCallDriver={canCallDriver}
                brandCallerId={brandCallerId}
                callingDriver={callingDriver}
                onCallDriver={useMaskedCallFlow || canCallDriver ? () => void handleCallDriver() : undefined}
                deliveryVehicleType={order.delivery_vehicle_type}
                deliveryVehicleNumber={order.delivery_vehicle_number}
                googleMapsApiKey={order.store.google_maps_api_key}
                liveLocationUrl={order.live_location_url}
                brandPrimaryColor={skin.primary}
                heightClass="h-[360px] lg:h-full"
                hideHeader={true}
                showDetails={false}
              />
            ) : (
              <RouteBackdrop />
            )}
          </div>
        ) : null}

        {/* ==================================================================== */}
        {/* 3. TRACKING CARD / SHEET (Split with map when enabled; centered full-focus when map hidden) */}
        {/* ==================================================================== */}
        <section
          className={
            showLiveMap
              ? `relative z-20 -mt-8 space-y-6 rounded-t-[34px] bg-white dark:bg-[#111827] px-5 pb-12 pt-6 shadow-[0_-12px_32px_rgba(0,0,0,0.08)] lg:mt-0 lg:rounded-3xl lg:border lg:border-black/5 dark:lg:border-slate-800 lg:px-7 lg:py-6 lg:shadow-sm ${
                  hasRealMap ? "" : "lg:grid lg:grid-cols-2 lg:gap-x-10 lg:space-y-0"
                }`
              : "relative z-20 space-y-6 rounded-3xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#111827] px-5 py-6 sm:px-8 sm:py-8 shadow-sm"
          }
        >
          {showLiveMap ? (
            <div className="mx-auto h-1 w-12 rounded-full bg-slate-200 dark:bg-slate-700 lg:hidden" />
          ) : null}
          {!order ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void fetchTrack(number, phone);
              }}
              className="mx-auto max-w-md space-y-3 lg:col-span-2"
            >
              <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">Track an order</h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">Enter the order number from your receipt or confirmation.</p>
              <input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Order number" className="h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 text-sm outline-none focus:border-[var(--track)]" />
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone, if the store asked for it" className="h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white px-3 text-sm outline-none focus:border-[var(--track)]" />
              {error ? <p className="text-xs font-semibold text-rose-600">{error}</p> : null}
              <button type="submit" disabled={loading} className="h-11 rounded-full bg-[var(--track)] px-5 text-sm font-bold text-white disabled:opacity-50">{loading ? "Looking up…" : "Track order"}</button>
            </form>
          ) : null}
          {order ? (<>

          {/* ROW 1: status + quick invoice & print actions */}
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  className={`text-xl sm:text-2xl font-black tracking-tight leading-tight ${
                    stepStatus.isNegative ? "text-rose-700 dark:text-rose-400" : "text-slate-900 dark:text-white"
                  }`}
                >
                  {stepStatus.heroTitle}
                </h2>
                <p
                  className={`mt-0.5 text-xs sm:text-sm font-semibold ${
                    stepStatus.isNegative
                      ? "text-rose-600 dark:text-rose-400"
                      : stepStatus.isWaiting
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-emerald-700 dark:text-emerald-400"
                  }`}
                >
                  {arrivingText}
                </p>
                {order?.estimated_delivery_note && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Note from store: {order.estimated_delivery_note}
                  </p>
                )}
              </div>

              {verificationCode && !stepStatus.isNegative ? (
              <div className="text-right shrink-0">
                <span className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white block leading-tight font-mono">
                  {verificationCode}
                </span>
                <span className="text-xs font-semibold text-slate-400 block">
                  Your code
                </span>
              </div>
              ) : null}
            </div>

            {/* Invoice PDF Download Strip */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={downloadingInvoice}
                onClick={() => void handleDownloadInvoicePdf()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#16a34a] px-3.5 text-xs font-bold text-white shadow-2xs transition hover:opacity-95 active:scale-[0.98] cursor-pointer disabled:opacity-60"
              >
                <Download size={14} />
                <span>{downloadingInvoice ? "Downloading…" : "Download Tax Invoice (PDF)"}</span>
              </button>
            </div>

            {invoiceError && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                <span>{invoiceError}</span>
                <button
                  type="button"
                  onClick={() => setInvoiceError(null)}
                  aria-label="Dismiss invoice error"
                  className="shrink-0 text-rose-500 hover:text-rose-700 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            )}
          </div>

          {/* ROW 2: UNIFIED 5-STEP TIMELINE STEPPER (OR CLEAR RED STATUS CARD FOR DELIVERY_FAILED/EXPIRED/CANCELLED) */}
          {stepStatus.isNegative ? (
            <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/90 dark:bg-rose-950/40 px-4 py-4 space-y-3">
              <div className="flex items-start gap-2.5 text-rose-800 dark:text-rose-200">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-100 dark:bg-rose-900/60 text-rose-600 dark:text-rose-300">
                  <X size={15} className="stroke-[2.6]" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-extrabold leading-snug">{orderStatusMeta.heroTitle}</p>
                  <p className="text-xs font-medium text-rose-700/90 dark:text-rose-300/90 leading-relaxed">
                    {orderStatusMeta.subtitle}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-9">
                {order?.store?.phone ? (
                  <a
                    href={`tel:${order.store.phone}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-bold text-white shadow-2xs transition hover:bg-rose-700"
                  >
                    <Phone size={13} />
                    <span>Contact Store Support</span>
                  </a>
                ) : null}
                {order?.store?.email ? (
                  <a
                    href={`mailto:${order.store.email}?subject=${encodeURIComponent(`Help with Order #${order.number}`)}`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-rose-950/50 px-3 text-xs font-bold text-rose-700 dark:text-rose-200 transition hover:bg-rose-50"
                  >
                    <span>Email Support</span>
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={handleGoBack}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-rose-950/50 px-3 text-xs font-bold text-rose-700 dark:text-rose-200 transition hover:bg-rose-50 cursor-pointer"
                >
                  <span>Back to Store</span>
                </button>
              </div>
            </div>
          ) : (
          <div className="py-1">
            <div className="relative flex items-center justify-between">
              {/* Horizontal Connecting Track Line */}
              <div className="absolute left-6 right-6 top-4 -z-0 h-1 bg-slate-100 dark:bg-slate-800 rounded-full" />
              <div
                className="absolute left-6 top-4 -z-0 h-1 bg-[#22c55e] rounded-full transition-all duration-500"
                style={{
                  width: `${Math.max(
                    0,
                    Math.min(100, (Math.max(0, stepStatus.stepIndex) / 4) * 100)
                  )}%`,
                }}
              />

              {/* STEP 0: Placed */}
              <div className="relative z-10 flex flex-col items-center text-center">
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full shadow-xs transition ${
                    stepStatus.stepIndex >= 1
                      ? "bg-[#22c55e] text-white"
                      : "bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 ring-4 ring-amber-50 dark:ring-amber-950/30"
                  }`}
                >
                  {stepStatus.stepIndex >= 1 ? (
                    <Check size={18} className="stroke-[3]" />
                  ) : (
                    <Clock size={16} />
                  )}
                </div>
                <span className="mt-2 text-[10.5px] sm:text-xs font-bold text-slate-800 dark:text-slate-200">
                  Placed
                </span>
              </div>

              {/* STEP 1: Confirmed */}
              <div className="relative z-10 flex flex-col items-center text-center">
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full shadow-xs transition ${
                    stepStatus.stepIndex > 1
                      ? "bg-[#22c55e] text-white"
                      : stepStatus.stepIndex === 1
                      ? "bg-[#22c55e] text-white ring-4 ring-emerald-100"
                      : "bg-[#f1f5f9] dark:bg-slate-800 text-[#94a3b8] dark:text-slate-500"
                  }`}
                >
                  {stepStatus.stepIndex >= 1 ? (
                    <Check size={18} className="stroke-[3]" />
                  ) : (
                    <Clock size={16} />
                  )}
                </div>
                <span className="mt-2 text-[10.5px] sm:text-xs font-bold text-slate-800 dark:text-slate-200">
                  Confirmed
                </span>
              </div>

              {/* STEP 2: Packing */}
              <div className="relative z-10 flex flex-col items-center text-center">
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full shadow-xs transition ${
                    stepStatus.stepIndex > 2
                      ? "bg-[#22c55e] text-white"
                      : stepStatus.stepIndex === 2
                      ? "bg-[#22c55e] text-white ring-4 ring-emerald-100"
                      : "bg-[#f1f5f9] dark:bg-slate-800 text-[#94a3b8] dark:text-slate-500"
                  }`}
                >
                  {stepStatus.stepIndex > 2 ? (
                    <Check size={18} className="stroke-[3]" />
                  ) : stepStatus.stepIndex === 2 ? (
                    <Loader2 size={18} className="animate-spin stroke-[2.5]" />
                  ) : (
                    <Package size={16} className="stroke-[2.2]" />
                  )}
                </div>
                <span className="mt-2 text-[10.5px] sm:text-xs font-bold text-slate-800 dark:text-slate-200">
                  Packing
                </span>
              </div>

              {/* STEP 3: On the way */}
              <div className="relative z-10 flex flex-col items-center text-center">
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full shadow-xs transition ${
                    stepStatus.stepIndex > 3
                      ? "bg-[#22c55e] text-white"
                      : stepStatus.stepIndex === 3
                      ? "bg-[#22c55e] text-white ring-4 ring-emerald-100"
                      : "bg-[#f1f5f9] dark:bg-slate-800 text-[#94a3b8] dark:text-slate-500"
                  }`}
                >
                  {stepStatus.stepIndex > 3 ? (
                    <Check size={18} className="stroke-[3]" />
                  ) : (
                    <Bike size={17} className="stroke-[2.2]" />
                  )}
                </div>
                <span className="mt-2 text-[10.5px] sm:text-xs font-bold text-slate-800 dark:text-slate-200">
                  {orderStatusMeta.key === "arrived" ? "Arrived" : "On the way"}
                </span>
              </div>

              {/* STEP 4: Delivered */}
              <div className="relative z-10 flex flex-col items-center text-center">
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full shadow-xs transition ${
                    stepStatus.stepIndex >= 4
                      ? "bg-[#22c55e] text-white"
                      : "bg-[#f1f5f9] dark:bg-slate-800 text-[#94a3b8] dark:text-slate-500"
                  }`}
                >
                  {stepStatus.stepIndex >= 4 ? (
                    <Check size={18} className="stroke-[3]" />
                  ) : (
                    <Truck size={17} className="stroke-[2.2]" />
                  )}
                </div>
                <span className="mt-2 text-[10.5px] sm:text-xs font-bold text-slate-800 dark:text-slate-200">
                  {orderStatusMeta.key === "picked_up" ? "Picked up" : "Delivered"}
                </span>
              </div>
            </div>
          </div>
          )}

          {/* ROW 3: DELIVERY SHOPPER CARD (REAL ASSIGNED RIDER + VEHICLE + PHONE) */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 p-3 sm:p-3.5 shadow-2xs">
            <div className="flex items-center gap-3 min-w-0">
              {/* Circular Avatar of Assigned Rider or Dispatch Status */}
              <div className="relative h-12 w-12 rounded-full overflow-hidden shrink-0 border-2 border-white dark:border-slate-700 shadow-xs bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                {hasAssignedDriver ? (
                  <div className="flex h-full w-full items-center justify-center bg-[#16a34a] text-white font-black text-sm uppercase">
                    {driverName.slice(0, 2).toUpperCase()}
                  </div>
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    <Bike size={20} className="text-slate-500 dark:text-slate-300 animate-pulse" />
                  </div>
                )}
              </div>

              {/* Shopper Details + Vehicle Pill + Visible Phone */}
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white truncate leading-snug">
                  {driverName}
                </h3>
                <p className="truncate text-xs text-slate-600 dark:text-slate-400">{driverSubtitle}</p>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {driverVehicleBadge ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-0.5 text-[10.5px] font-bold text-slate-800 dark:text-slate-200 shadow-2xs">
                      <Bike size={11} className="text-[#16a34a] shrink-0" />
                      <span>{driverVehicleBadge}</span>
                    </span>
                  ) : null}
                  {useMaskedCallFlow ? (
                    <button
                      type="button"
                      disabled={callingDriver}
                      onClick={() => void handleCallDriver()}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 transition cursor-pointer"
                    >
                      <ShieldCheck size={11} className="shrink-0" />
                      <span>{callingDriver ? "Connecting…" : brandCallerId}</span>
                    </button>
                  ) : assignedDriverPhone ? (
                    <a
                      href={`tel:${assignedDriverPhone.replace(/\D/g, "")}`}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-mono font-bold text-emerald-800 hover:bg-emerald-100 transition"
                    >
                      <Phone size={10} className="shrink-0" />
                      <span>{assignedDriverPhone}</span>
                    </a>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Right Action Icons (Green Circular Chat & Call Buttons) */}
            <div className="flex items-center gap-2 shrink-0">
              {/* In-App Direct Courier Messaging (Image 2 Match) */}
              <button
                type="button"
                onClick={() => setChatModalOpen(true)}
                aria-label={hasAssignedDriver ? `Message ${driverName}` : "Message delivery partner"}
                title={hasAssignedDriver ? `Message ${driverName}` : "Message delivery partner"}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ecfdf5] hover:opacity-90 border border-emerald-200/80 text-[#16a34a] shadow-2xs transition active:scale-95 cursor-pointer"
              >
                <MessageSquare size={17} className="stroke-[2.2]" />
              </button>

              {/* Phone Call (Masked Bridge / Virtual Number when protected; fallback to direct/store only when unmasked) */}
              {useMaskedCallFlow || canCallDriver ? (
                <button
                  type="button"
                  disabled={callingDriver}
                  onClick={() => void handleCallDriver()}
                  aria-label="Call Delivery Partner"
                  title={`Call Delivery Partner via ${brandCallerId}`}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ecfdf5] hover:opacity-90 border border-emerald-200/80 text-[#16a34a] shadow-2xs transition active:scale-95 disabled:opacity-60 cursor-pointer"
                >
                  {callingDriver ? (
                    <Loader2 size={17} className="animate-spin" />
                  ) : (
                    <Phone size={17} className="stroke-[2.2]" />
                  )}
                </button>
              ) : cleanPhone || order?.store?.phone ? (
                <a
                  href={`tel:${cleanPhone || order?.store?.phone || ""}`}
                  aria-label={hasAssignedDriver && assignedDriverPhone ? "Call assigned rider" : "Call store support"}
                  title={hasAssignedDriver && assignedDriverPhone ? `Call ${driverName}` : "Call store support"}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ecfdf5] hover:opacity-90 border border-emerald-200/80 text-[#16a34a] shadow-2xs transition active:scale-95 cursor-pointer"
                >
                  <Phone size={17} className="stroke-[2.2]" />
                </a>
              ) : null}
            </div>
          </div>

            {actionToast && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-2 text-xs font-semibold text-emerald-800 flex items-center justify-between animate-in fade-in slide-in-from-top-1 duration-150">
                <span>{actionToast}</span>
                <button
                  type="button"
                  onClick={() => setActionToast(null)}
                  className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                  aria-label="Dismiss notice"
                >
                  <X size={13} />
                </button>
              </div>
            )}

          {/* ==================================================================== */}
          {/* 4. FULL ORDER DETAILS (ITEMS, BILL, ADDRESS, QR HANDOVER CODE)       */}
          {/* ==================================================================== */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4">
            {/* Accordion Toggle */}
            <button
              type="button"
              onClick={() => setShowDetailsAccordion((prev) => !prev)}
              className="w-full flex items-center justify-between py-1 text-left cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <ShoppingBag size={16} className="text-[#16a34a]" />
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white group-hover:text-[#16a34a] transition">
                  Order Details &amp; Summary ({order?.lines?.length ?? 0} items)
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>{showDetailsAccordion ? "Hide" : "View"}</span>
                {showDetailsAccordion ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </div>
            </button>

            {showDetailsAccordion && (
              <div className="space-y-4 animate-in fade-in duration-200">
                {order?.verified === false && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 dark:border-amber-800/70 dark:bg-amber-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 text-xs text-amber-900 dark:text-amber-100">
                      <p className="font-bold">Verify your phone number to unlock full order details</p>
                      <p className="text-amber-800/80 dark:text-amber-200/80">
                        For your privacy, purchased items, delivery address, invoice, and live map require verification.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowSearchModal(true)}
                      className="rounded-xl bg-amber-600 hover:bg-amber-700 px-3.5 py-2 text-xs font-bold text-white transition cursor-pointer"
                    >
                      Verify phone
                    </button>
                  </div>
                )}

                {/* Itemized Lines */}
                <div className="rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/70 p-3.5 divide-y divide-slate-100 dark:divide-slate-800">
                  {(order?.lines ?? []).map((line, idx) => {
                    const handleSubstitution = async (accept: boolean) => {
                      if (!order?.id || !line.id) return;
                      const key = `${line.id}:${accept ? "accept" : "remove"}`;
                      const uuid = subUuidByLine[key] ?? crypto.randomUUID();
                      if (!subUuidByLine[key]) {
                        setSubUuidByLine((prev) => ({ ...prev, [key]: uuid }));
                      }
                      const tok = trackingToken || order.tracking_token || "";
                      const res = await fetch(`/api/v1/public/orders/${order.id}/substitution`, {
                        method: "POST",
                        credentials: "include",
                        headers: authHeaders({
                          Accept: "application/json",
                          "Content-Type": "application/json",
                          ...(tok ? { "X-Order-Tracking-Token": tok } : {}),
                        }),
                        body: JSON.stringify({
                          line_id: line.id,
                          accept,
                          phone: phone || order.customer_phone || undefined,
                          tracking_token: tok || undefined,
                          client_uuid: uuid,
                        }),
                      });
                      const body = await res.json().catch(() => null);
                      if (!res.ok) {
                        setActionToast(body?.error?.message ?? "Could not update substitution decision.");
                        return;
                      }
                      setActionToast(accept ? "Replacement item accepted." : "Line removed and bill recalculated.");
                      void fetchTrack(order.number, phone || order.customer_phone || "", true);
                    };

                    return (
                      <div
                        key={`${line.store_item_id}-${idx}`}
                        className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 pr-3">
                          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200 text-[11px] shrink-0">
                            {line.qty}×
                          </span>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">{line.name}</p>
                            <p className="text-[10px] text-slate-400">
                              {formatOrderMoney(line.unit_price_paise)} / unit
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 dark:text-white shrink-0">
                            {line.pick_result === "unavailable" ||
                            line.pick_result === "damaged" ||
                            line.substitution_decision === "removed"
                              ? formatOrderMoney(0)
                              : formatOrderMoney(line.total_paise)}
                          </span>

                          {(line.pick_result === "unavailable" || line.pick_result === "damaged") && (
                            <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                              Unavailable · Removed from bill
                            </span>
                          )}

                          {line.pick_result === "substituted" && line.id && order?.id ? (
                            line.substitution_decision === "accepted" ? (
                              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                Substitute accepted
                              </span>
                            ) : line.substitution_decision === "removed" ? (
                              <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                Line removed
                              </span>
                            ) : (
                              <span className="flex gap-1.5">
                                <button
                                  type="button"
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-emerald-700"
                                  onClick={() => void handleSubstitution(true)}
                                >
                                  Accept substitute
                                </button>
                                <button
                                  type="button"
                                  className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[10.5px] font-semibold text-rose-700 hover:bg-rose-100"
                                  onClick={() => void handleSubstitution(false)}
                                >
                                  Remove line
                                </button>
                              </span>
                            )
                          ) : null}
                        </div>
                      </div>
                    );
                  })}

                  {(!order?.lines || order.lines.length === 0) && (
                    <div className="py-2 text-center text-xs text-slate-400">
                      No items were recorded on this order.
                    </div>
                  )}
                </div>

                {/* Bill Breakdown */}
                <div className="rounded-2xl border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-2 text-xs">
                  {/* Invoice Metadata Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                    <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-bold">
                      <FileText size={13} className="text-[#16a34a] shrink-0" />
                      <span>{order?.invoice_number ? "Tax Invoice #" : "Invoice / Order #"}</span>
                      <span className="font-mono text-slate-900 dark:text-white">
                        {order?.invoice_number || order?.number}
                      </span>
                    </div>
                    <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700 dark:text-slate-300">
                      {String(order?.payment_method || "cod").replace(/_/g, " ")} · {order?.payment_status || "unpaid"}
                    </span>
                  </div>
                  {buyerGstin && (
                    <div className="flex justify-between text-slate-500 dark:text-slate-400">
                      <span>Buyer GSTIN</span>
                      <span className="font-mono font-bold text-slate-800 dark:text-slate-100">{buyerGstin}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-500 dark:text-slate-400">
                    <span>Items Subtotal</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {formatOrderMoney(order?.subtotal_paise ?? 0)}
                    </span>
                  </div>
                  {(order?.packaging_fee_paise ?? 0) > 0 && (
                    <div className="flex justify-between text-slate-500 dark:text-slate-400">
                      <span>Packaging Fee</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {formatOrderMoney(order?.packaging_fee_paise ?? 0)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-500 dark:text-slate-400">
                    <span>Delivery Partner Fee</span>
                    <span
                      className={
                        order?.delivery_fee_paise === 0
                          ? "font-bold text-emerald-600"
                          : "font-semibold text-slate-700 dark:text-slate-200"
                      }
                    >
                      {order?.delivery_fee_paise === 0 ? "FREE" : formatOrderMoney(order?.delivery_fee_paise ?? 0)}
                    </span>
                  </div>
                  {(order?.tip_paise ?? 0) > 0 && (
                    <div className="flex justify-between text-emerald-600 font-medium">
                      <span>Delivery Tip</span>
                      <span>{formatOrderMoney(order?.tip_paise ?? 0)}</span>
                    </div>
                  )}
                  {(order?.discount_paise ?? 0) > 0 && (
                    <div className="flex justify-between text-emerald-600 font-medium">
                      <span>
                        Discount Applied{order?.coupon_code ? ` (${order.coupon_code})` : ""}
                      </span>
                      <span>-{formatOrderMoney(order?.discount_paise ?? 0)}</span>
                    </div>
                  )}

                  {/* GST / Tax Breakdown */}
                  {taxBreakdown.taxPaise > 0 ? (
                    <div className="border-t border-dashed border-slate-100 pt-2 space-y-1.5">
                      {taxBreakdown.isInterstate && taxBreakdown.igstPaise > 0 ? (
                        <div className="flex justify-between text-slate-500">
                          <span>
                            IGST{taxBreakdown.igstPct ? ` (${taxBreakdown.igstPct}%)` : ""}
                            {taxBreakdown.taxInclusive ? " (incl.)" : ""}
                          </span>
                          <span className="font-semibold text-slate-700">
                            {formatOrderMoney(taxBreakdown.igstPaise)}
                          </span>
                        </div>
                      ) : (
                        <>
                          {taxBreakdown.cgstPaise > 0 && (
                            <div className="flex justify-between text-slate-500">
                              <span>
                                CGST{taxBreakdown.cgstPct ? ` (${taxBreakdown.cgstPct}%)` : ""}
                                {taxBreakdown.taxInclusive ? " (incl.)" : ""}
                              </span>
                              <span className="font-semibold text-slate-700">
                                {formatOrderMoney(taxBreakdown.cgstPaise)}
                              </span>
                            </div>
                          )}
                          {taxBreakdown.sgstPaise > 0 && (
                            <div className="flex justify-between text-slate-500">
                              <span>
                                SGST{taxBreakdown.sgstPct ? ` (${taxBreakdown.sgstPct}%)` : ""}
                                {taxBreakdown.taxInclusive ? " (incl.)" : ""}
                              </span>
                              <span className="font-semibold text-slate-700">
                                {formatOrderMoney(taxBreakdown.sgstPaise)}
                              </span>
                            </div>
                          )}
                        </>
                      )}
                      <div className="flex justify-between text-slate-600 font-semibold">
                        <span>
                          Total GST / Tax{taxBreakdown.taxInclusive ? " (incl. in prices)" : ""}
                        </span>
                        <span className="text-slate-800">{formatOrderMoney(taxBreakdown.taxPaise)}</span>
                      </div>
                    </div>
                  ) : typeof order?.tax_paise === "number" ? (
                    <div className="flex justify-between text-slate-500">
                      <span>GST / Tax</span>
                      <span className="font-semibold text-slate-700">{formatOrderMoney(0)}</span>
                    </div>
                  ) : null}

                  <div className="border-t border-slate-100 dark:border-slate-800 pt-2 flex justify-between text-sm font-black text-slate-900 dark:text-white">
                    <span>Total Paid</span>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {formatOrderMoney(order?.total_paise ?? 0)}
                    </span>
                  </div>
                </div>

                {/* Delivery Address & Time Slot */}
                <div className="rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/70 p-4 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                    <MapPin size={14} className="text-[#16a34a]" />
                    <span>Delivery Location</span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <p className="font-bold text-slate-900 dark:text-white">{order?.customer_name || "Customer"}</p>
                    <p>{order?.customer_phone}</p>
                    <p className="mt-1 text-slate-500 dark:text-slate-400">
                      {addressLine || "No delivery address on this order"}
                    </p>
                    {deliverySlot && (
                      <span className="mt-2 inline-flex items-center gap-1 rounded-md bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 px-2 py-0.5 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                        <Clock size={11} /> Slot: {deliverySlot}
                      </span>
                    )}
                  </div>
                </div>

                {/* Store Support Strip */}
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                      <Store size={16} />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate block">
                        {order?.store?.name || "Retail Store"}
                      </span>
                      {order?.store?.address ? (
                      <span className="text-[10px] text-slate-400 block truncate">
                        {order.store.address}
                      </span>
                      ) : null}
                    </div>
                  </div>
                  {order?.store?.phone && (
                    <a
                      href={`tel:${order.store.phone}`}
                      className="shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition"
                    >
                      Call Store
                    </a>
                  )}
                </div>

                {/* Order Return & Refund Request Card */}
                {(["delivered", "picked_up", "completed", "ready"].includes(String(order?.status || "").toLowerCase()) ||
                  orderReturns.length > 0) && (
                  <div className="rounded-2xl border border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-slate-900 dark:text-white block">Returns &amp; Refunds</span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Need to return an item or request a refund?
                        </span>
                      </div>
                      {["delivered", "picked_up", "completed", "ready"].includes(
                        String(order?.status || "").toLowerCase(),
                      ) && (
                        <button
                          type="button"
                          onClick={openReturnModal}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-bold text-orange-700 hover:bg-orange-100 transition cursor-pointer"
                        >
                          <RotateCcw size={13} />
                          <span>Request Return / Refund</span>
                        </button>
                      )}
                    </div>

                    {returnNotice && (
                      <div
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                          returnNotice.ok
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : "border-rose-200 bg-rose-50 text-rose-700"
                        }`}
                      >
                        {returnNotice.text}
                      </div>
                    )}

                    {orderReturns.length > 0 && (
                      <div className="space-y-1.5">
                        {orderReturns.map((ret: any) => {
                          const rMeta = getReturnStatusMeta(ret.status, darkMode, ret.refund_status);
                          return (
                            <div
                              key={ret.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 px-3 py-2 text-xs"
                            >
                              <span className="font-mono font-bold text-slate-800 dark:text-slate-100">{ret.rma_number}</span>
                              <span className="text-slate-600 dark:text-slate-300">{String(ret.reason_code || "").replaceAll("_", " ")}</span>
                              <span
                                className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
                                style={{ backgroundColor: rMeta.bg, borderColor: rMeta.border, color: rMeta.text }}
                              >
                                {rMeta.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live Status Refresh Strip */}
          <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1">
            <span className="inline-flex items-center gap-1.5">
              {orderFinished ? (
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    orderStatusMeta.isNegative ? "bg-rose-500" : "bg-emerald-500"
                  }`}
                />
              ) : (
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
              )}
              <span>
                {orderFinished
                  ? `Final status · ${orderStatusMeta.shortLabel}`
                  : "Live tracking · auto-updating every 20s"}
              </span>
            </span>

            <button
              type="button"
              onClick={() => void fetchTrack(order?.number || number, phone)}
              className="inline-flex items-center gap-1 font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
              <span>Refresh</span>
            </button>
          </div>
          </>) : null}
        </section>
        </main>

        {/* ==================================================================== */}
        {/* 5. SEARCH / LOOKUP ANOTHER ORDER MODAL                              */}
        {/* ==================================================================== */}
        {showSearchModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 animate-in fade-in duration-150">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold text-slate-900">
                  Track Another Order
                </h3>
                <button
                  type="button"
                  onClick={() => setShowSearchModal(false)}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X size={18} />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void fetchTrack(number, phone);
                }}
                className="space-y-3"
              >
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Order Number
                  </label>
                  <div className="relative">
                    <Search size={15} className="absolute left-3 top-3 text-slate-400" />
                    <input
                      type="text"
                      value={number}
                      onChange={(e) => setNumber(e.target.value)}
                      placeholder="e.g. ORD-20261028-001"
                      className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 pl-9 pr-3 text-xs font-semibold outline-none focus:border-[#16a34a] focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    Phone Number (Optional)
                  </label>
                  <div className="relative">
                    <Phone size={15} className="absolute left-3 top-3 text-slate-400" />
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="10-digit mobile"
                      className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 pl-9 pr-3 text-xs font-semibold outline-none focus:border-[#16a34a] focus:bg-white"
                    />
                  </div>
                </div>

                {error && (
                  <p className="text-xs font-semibold text-rose-600 bg-rose-50 p-2 rounded-lg border border-rose-200">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-full bg-[#16a34a] hover:bg-green-700 text-white font-extrabold text-xs shadow-md transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {loading && <Loader2 size={15} className="animate-spin" />}
                  <span>Locate Order</span>
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Return & Refund Request Modal */}
        {returnModalOpen && order && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
            <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">Request Return / Refund</h3>
                  <p className="text-xs text-slate-500">Order #{order.number}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setReturnModalOpen(false)}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={(e) => void handleSubmitOrderReturn(e)} className="space-y-3.5">
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  <div className="text-xs font-bold text-slate-700">Select items &amp; quantities to return:</div>
                  {(order.lines || []).map((ln) => (
                    <div
                      key={ln.store_item_id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    >
                      <span className="font-semibold text-slate-800 truncate">{ln.name}</span>
                      <input
                        type="number"
                        min={0}
                        max={ln.qty}
                        step="1"
                        value={returnLineQtys[ln.store_item_id] ?? 0}
                        onChange={(e) =>
                          setReturnLineQtys((cur) => ({
                            ...cur,
                            [ln.store_item_id]: Math.max(0, Math.min(ln.qty, Number(e.target.value) || 0)),
                          }))
                        }
                        className="h-8 w-16 rounded-lg border border-slate-200 px-2 text-center font-bold text-slate-900"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="text-xs font-bold text-slate-700">
                    Reason
                    <select
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      className="mt-1 h-9.5 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900"
                    >
                      <option value="damaged_item">Damaged / Broken</option>
                      <option value="wrong_item">Wrong Item Delivered</option>
                      <option value="expired_or_stale">Expired / Stale</option>
                      <option value="size_fit_issue">Size / Fit Issue</option>
                      <option value="missing_parts">Missing Parts</option>
                      <option value="changed_mind">Changed Mind</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    Refund Preference
                    <select
                      value={returnMethod}
                      onChange={(e) => setReturnMethod(e.target.value)}
                      className="mt-1 h-9.5 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900"
                    >
                      <option value="original_gateway">Original Payment Mode</option>
                      <option value="upi">UPI Refund</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="cash">Cash Refund</option>
                    </select>
                  </label>
                </div>

                <label className="block text-xs font-bold text-slate-700">
                  Additional Details
                  <textarea
                    rows={2}
                    value={returnNotes}
                    onChange={(e) => setReturnNotes(e.target.value)}
                    placeholder="Share condition or pickup notes..."
                    className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-xs text-slate-900"
                  />
                </label>

                {returnNotice && !returnNotice.ok && (
                  <p className="text-xs font-semibold text-rose-600">{returnNotice.text}</p>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setReturnModalOpen(false)}
                    className="h-9.5 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-600 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReturn}
                    className="h-9.5 rounded-xl bg-orange-600 px-4 text-xs font-bold text-white hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
                  >
                    {submittingReturn ? "Submitting..." : "Submit Return"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* In-App Delivery Partner Chat Bottom Sheet Modal (Image 2) */}
        <DeliveryChatModal
          isOpen={chatModalOpen}
          onClose={() => setChatModalOpen(false)}
          driverName={driverName}
          driverPhone={useMaskedCallFlow || orderFinished ? "" : cleanPhone}
          maskedCallingEnabled={maskedCallingEnabled}
          canCallDriver={canCallDriver}
          brandCallerId={brandCallerId}
          callingDriver={callingDriver}
          onCallDriver={useMaskedCallFlow || canCallDriver ? () => void handleCallDriver() : undefined}
          storeName={order?.store?.name || "Store"}
          storeSlug={order?.store?.slug || null}
          destinationAddress={addressLine || ""}
          orderNumber={order?.number || ""}
          orderId={order?.id || null}
          trackingToken={trackingToken || order?.tracking_token || null}
        />

        {/* Masked / Branded Delivery Calling Connecting Sheet */}
        {maskedCallModal ? (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-3 sm:items-center sm:p-4"
            onClick={() => setMaskedCallModal(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Company Delivery Line"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                      maskedCallModal.mode === "error"
                        ? "bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300"
                        : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                    }`}
                  >
                    {maskedCallModal.mode === "error" ? (
                      <Phone size={20} />
                    ) : (
                      <ShieldCheck size={20} />
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {maskedCallModal.mode === "error"
                        ? "Unable to Connect Call"
                        : maskedCallModal.mode === "virtual_number"
                          ? "Protected Delivery Line Ready"
                          : "Connecting via Company Delivery Line"}
                    </h3>
                    <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      {maskedCallModal.brandCallerId} · Numbers stay private
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMaskedCallModal(null)}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>

              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {maskedCallModal.mode === "masked_bridge"
                  ? `Connecting via Company Delivery Line — answer the incoming call from ${maskedCallModal.brandCallerId} to speak with your delivery partner.`
                  : maskedCallModal.message}
              </p>

              {maskedCallModal.mode === "masked_bridge" &&
              maskedCallModal.message &&
              !maskedCallModal.message.includes("Connecting via Company Delivery Line") ? (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/40 px-3 py-2 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                  {maskedCallModal.message}
                </div>
              ) : null}

              {maskedCallModal.mode === "virtual_number" && maskedCallModal.virtualNumber ? (
                <a
                  href={`tel:${maskedCallModal.virtualNumber.replace(/[^\d+]/g, "")}`}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-xs font-extrabold text-white shadow-xs hover:bg-emerald-700 transition"
                >
                  <Phone size={15} />
                  <span>Dial {maskedCallModal.virtualNumber}</span>
                </a>
              ) : null}

              <button
                type="button"
                onClick={() => setMaskedCallModal(null)}
                className="flex h-10 w-full items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
