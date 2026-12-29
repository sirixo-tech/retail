"use client";

import {
  Button,
  DateRangePicker,
  FilterAdvancedPanel,
  FilterControlsRow,
  FilterPanel,
  FilterSearchRow,
  FilterSegmentedTabs,
  FilterSummaryBar,
  Modal,
  PageHeader,
  PaginationBar,
  StatusBadge,
  getStatusStyle,
  notify,
} from "@selfx/ui";
import { formatDateIST, formatDateTimeIST, formatInr, formatRelativeIST, parseServerDate } from "@selfx/types";
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpDown,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Eye,
  Filter,
  Globe,
  LayoutGrid,
  List,
  MapPin,
  Monitor,
  Navigation,
  Package,
  Phone,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Truck,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRealtimeTopic } from "../../lib/use-realtime-sse";
import { useSmartPoll } from "../../lib/use-smart-poll";
import { ReceiptData, ReceiptModal } from "../../../components/receipt-modal";
import { CancelOrderModal, type CancelOrderTarget } from "../../../components/cancel-order-modal";
import {
  ReassignLocationModal,
  RoutingDecisionModal,
  getRoutingSummary,
  type RoutingDecisionLog,
} from "../../../components/routing-decision-modal";
import { plainToken } from "../../lib/plain-token";
import { TokenMark } from "../../lib/token-mark";

type OrderRow = {
  id: string;
  number: string;
  token_number?: number | null;
  token_display?: string | null;
  display_token?: string | null;
  status: string;
  fulfillment: string;
  customer_name: string;
  customer_phone?: string | null;
  customer_email?: string | null;
  store_id?: string | null;
  store_name?: string;
  allocated_store_id?: string | null;
  allocated_store_name?: string | null;
  routing_decision_log?: RoutingDecisionLog | string | null;
  total_paise: number;
  subtotal_paise?: number;
  discount_paise?: number;
  delivery_fee_paise?: number;
  cgst_paise?: number;
  sgst_paise?: number;
  paid_paise?: number;
  due_paise?: number;
  payment_method?: string;
  payment_status?: string;
  upi_utr?: string | null;
  payment_submethod?: string | null;
  items_count?: number;
  lines_summary?: string;
  sale_id?: string | null;
  channel?: "counter" | "online" | string;
  created_at?: string;
  pickup_qr?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  live_location_url?: string | null;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  landmark?: string | null;
  order_notes?: string | null;
  otp_required?: boolean | null;
  has_delivery_otp?: boolean | null;
  lines?: {
    name: string;
    qty: number;
    unit_price_paise: number;
    total_paise: number;
  }[];
};

const nextStatus: Record<string, string[]> = {
  placed: ["accepted", "rejected"],
  accepted: ["packing", "cancelled"],
  packing: ["ready", "cancelled"],
  partner_assigned: ["packing", "ready", "out_for_delivery", "cancelled"],
  ready: ["out_for_delivery", "ready_for_pickup", "cancelled"],
  out_for_delivery: ["arrived", "delivered", "delivery_failed"],
  arrived: ["delivered", "delivery_failed"],
  ready_for_pickup: ["picked_up"],
  delivery_failed: ["ready", "cancelled"],
};

function getOrderQuickAction(order: OrderRow): { label: string; to: string; tone?: "emerald" | "accent" | "amber" } | null {
  if (order.channel === "counter") return null;
  const st = (order.status || "").toLowerCase();
  const isPickup = (order.fulfillment || "").toLowerCase() === "pickup";
  if (st === "placed") return { label: "Accept order", to: "accepted", tone: "emerald" };
  if (st === "accepted") return { label: "Start packing", to: "packing", tone: "accent" };
  if (st === "packing") {
    return isPickup
      ? { label: "Ready for pickup", to: "ready_for_pickup", tone: "accent" }
      : { label: "Mark ready", to: "ready", tone: "accent" };
  }
  if (st === "ready") {
    return isPickup
      ? { label: "Confirm pickup", to: "picked_up", tone: "emerald" }
      : { label: "Dispatch order", to: "out_for_delivery", tone: "accent" };
  }
  if (st === "partner_assigned") return { label: "Out for delivery", to: "out_for_delivery", tone: "accent" };
  if (st === "ready_for_pickup") return { label: "Confirm pickup", to: "picked_up", tone: "emerald" };
  if (st === "out_for_delivery" || st === "arrived") {
    return { label: "Mark delivered", to: "delivered", tone: "emerald" };
  }
  return null;
}

function channelLook(order: OrderRow) {
  if (order.channel === "kiosk") {
    return { label: "Kiosk", Icon: ShoppingBag, bar: "bg-amber-500", chip: "border-amber-200 bg-amber-50 text-amber-800", wash: "bg-amber-50/80" };
  }
  if (order.channel === "counter") {
    return { label: "POS Counter", Icon: Monitor, bar: "bg-indigo-600", chip: "border-indigo-200 bg-indigo-50 text-indigo-700", wash: "bg-indigo-50/80" };
  }
  if (order.fulfillment === "pickup") {
    return { label: "Online pickup", Icon: ShoppingBag, bar: "bg-sky-500", chip: "border-sky-200 bg-sky-50 text-sky-800", wash: "bg-sky-50/80" };
  }
  return { label: "Online delivery", Icon: Truck, bar: "bg-emerald-600", chip: "border-emerald-200 bg-emerald-50 text-emerald-800", wash: "bg-emerald-50/70" };
}

function timeAgo(iso?: string) {
  if (!iso) return "";
  return formatRelativeIST(iso, "");
}

function cardAccent(status: string) {
  const def = getStatusStyle(status);
  const tokenMap: Record<string, "violet" | "sky" | "emerald" | "rose" | "slate" | "orange"> = {
    amber: "orange",
    blue: "violet",
    indigo: "violet",
    violet: "violet",
    teal: "sky",
    sky: "sky",
    emerald: "emerald",
    rose: "rose",
    slate: "slate",
  };
  return { bar: def.strip, pill: def.pill, token: tokenMap[def.color] ?? "slate" };
}

function statusBadgeStyle(status: string) {
  return getStatusStyle(status).pill;
}

function paymentStatusStyle(status?: string | null): { label: string; pill: string; text: string } {
  const s = (status || "unpaid").toLowerCase();
  const mapped = s === "captured" ? "paid" : s === "due" ? "unpaid" : s;
  const def = getStatusStyle(mapped);
  const label =
    s === "paid" || s === "captured"
      ? "Paid"
      : s === "refunded"
        ? "Refunded"
        : s === "voided"
          ? "Voided"
          : s === "partial"
            ? "Partial"
            : "Payment Pending";
  const text =
    def.color === "emerald"
      ? "text-emerald-700 dark:text-emerald-400"
      : def.color === "rose"
        ? "text-rose-600 dark:text-rose-400"
        : def.color === "violet"
          ? "text-violet-700 dark:text-violet-400"
          : "text-amber-700 dark:text-amber-400";
  return { label, pill: def.pill, text };
}

const ORDERS_PER_PAGE = 50;

type OrderReturnLineRow = {
  id: string;
  store_item_id: string;
  name_snapshot: string;
  qty_requested: number | string;
  qty_approved?: number | string | null;
  qty_restocked?: number | string | null;
  qty_damaged?: number | string | null;
  unit_price_paise: number;
  line_refund_paise: number;
};

type OrderReturnRow = {
  id: string;
  rma_number: string;
  order_id: string;
  order_number: string;
  requester_name: string;
  requester_phone?: string | null;
  status: string;
  reason_code: string;
  customer_notes?: string | null;
  refund_method: string;
  refund_status: string;
  refund_amount_paise: number;
  store_name?: string | null;
  created_at: string;
  lines?: OrderReturnLineRow[];
};

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [timeline, setTimeline] = useState<{ orderNumber: string; events: string[] } | null>(null);
  const [, setStoreId] = useState<string | null>(null);
  const [storeName, setStoreName] = useState<string>("Main Store");

  // Filters
  const [channelTab, setChannelTab] = useState<"all" | "counter" | "online">("all");
  const [layout, setLayout] = useState<"cards" | "list">("cards");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [datePreset, setDatePreset] = useState<"all" | "today" | "yesterday" | "last7" | "last30" | "thisMonth" | "custom">("all");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [paymentMethodFilter, setPaymentMethodFilter] = useState("all");
  const [paymentStatusFilter, setPaymentStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "amount_desc" | "amount_asc">("newest");
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Receipt modal
  const [selectedReceipt, setSelectedReceipt] = useState<ReceiptData | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CancelOrderTarget | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [deliveryOtpTarget, setDeliveryOtpTarget] = useState<{ id: string; number?: string } | null>(null);
  const [deliveryOtpCode, setDeliveryOtpCode] = useState("");
  const [deliveryOtpSubmitting, setDeliveryOtpSubmitting] = useState(false);
  const [routingLogOrder, setRoutingLogOrder] = useState<OrderRow | null>(null);
  const [reassignOrder, setReassignOrder] = useState<OrderRow | null>(null);

  async function confirmCancelOrder(payload: { reason: string | null; comments: string | null; refund: boolean }) {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      const token = decodeURIComponent(
        document.cookie
          .split("; ")
          .find((row) => row.startsWith("XSRF-TOKEN="))
          ?.slice("XSRF-TOKEN=".length) ?? "",
      );
      const res = await fetch(`/api/v1/orders/${cancelTarget.id}/cancel`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        notify.error(body?.error?.message ?? "Failed to cancel order.");
        return;
      }
      notify.success(
        payload.refund
          ? `Order ${cancelTarget.number} cancelled and marked refunded.`
          : `Order ${cancelTarget.number} cancelled.`,
      );
      setCancelTarget(null);
      await load();
    } finally {
      setCancelBusy(false);
    }
  }
  const [selectedOrderMeta, setSelectedOrderMeta] = useState<OrderRow | null>(null);
  const [loadingReceipt, setLoadingReceipt] = useState(false);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [selectedDetailOrder, setSelectedDetailOrder] = useState<OrderRow | null>(null);
  const [showReturnsView, setShowReturnsView] = useState(false);
  const [orderReturns, setOrderReturns] = useState<OrderReturnRow[]>([]);
  const [returnBusyId, setReturnBusyId] = useState<string | null>(null);
  const [inspectTarget, setInspectTarget] = useState<OrderReturnRow | null>(null);
  const [inspectQtys, setInspectQtys] = useState<Record<string, { restock: string; damaged: string }>>({});
  const [inspectRefundMethod, setInspectRefundMethod] = useState<
    "original_gateway" | "upi" | "cash" | "bank_transfer"
  >("original_gateway");
  const [inspectRefundRef, setInspectRefundRef] = useState("");
  const [inspectRefundAmountRupees, setInspectRefundAmountRupees] = useState("");
  const [inspectNotes, setInspectNotes] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);

  useEffect(() => {
    void (async () => {
      try {
        const me = await fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } });
        if (me.ok) {
          const body = (await me.json()) as { data?: { store?: { id: string; name?: string } } };
          setStoreId(body.data?.store?.id ?? null);
          if (body.data?.store?.name) setStoreName(body.data.store.name);
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  const load = useCallback(async (targetPage = page) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [response, returnsRes] = await Promise.all([
        fetch(`/api/v1/orders?page=${targetPage}&per_page=${ORDERS_PER_PAGE}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/order-returns", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);
      if (response.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (response.status === 403) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: { code?: string; message?: string };
          message?: string;
        };
        if (body.error?.code === "auth.password_change_required") {
          window.location.reload();
          return;
        }
        if (body.error?.code === "tenant.suspended") {
          setLoadError(
            body.error?.message ||
              body.message ||
              "This store account is currently suspended. Contact your administrator to restore access.",
          );
          return;
        }
        setLoadError(
          body.error?.message ||
            body.message ||
            "You don't have permission to view orders. Contact your store owner if you need access.",
        );
        return;
      }
      if (response.ok) {
        const body = (await response.json().catch(() => null)) as {
          data?: OrderRow[];
          meta?: { total?: number; pagination?: { total?: number } };
        } | null;
        const rows = Array.isArray(body?.data) ? body.data : [];
        setOrders(rows);
        const apiTotal = body?.meta?.total ?? body?.meta?.pagination?.total;
        setTotalOrders(typeof apiTotal === "number" ? apiTotal : rows.length);
      } else {
        setLoadError("Could not load orders right now. Please try refreshing.");
      }
      if (returnsRes && returnsRes.ok) {
        const rBody = (await returnsRes.json().catch(() => ({}))) as {
          data?: OrderReturnRow[] | { items?: OrderReturnRow[]; returns?: OrderReturnRow[] };
        };
        const list = Array.isArray(rBody.data)
          ? rBody.data
          : Array.isArray(rBody.data?.items)
            ? rBody.data.items
            : Array.isArray(rBody.data?.returns)
              ? rBody.data.returns
              : [];
        setOrderReturns(list);
      }
    } catch {
      setLoadError("Network error while loading orders. Check your connection and retry.");
    } finally {
      setLoading(false);
    }
  }, [page]);

  async function handleReviewReturn(returnId: string, action: "approve" | "reject") {
    const token = decodeURIComponent(
      document.cookie
        .split("; ")
        .find((row) => row.startsWith("XSRF-TOKEN="))
        ?.slice("XSRF-TOKEN=".length) ?? "",
    );
    setReturnBusyId(returnId);
    try {
      const res = await fetch(`/api/v1/order-returns/${returnId}/review`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        notify.success(`Return request ${action === "approve" ? "approved" : "rejected"}.`);
        await load();
      } else {
        const err = (await res.json()) as { error?: { message?: string } };
        notify.error(err.error?.message ?? "Could not update return status.");
      }
    } finally {
      setReturnBusyId(null);
    }
  }

  function openInspectModal(ret: OrderReturnRow) {
    setInspectTarget(ret);
    const map: Record<string, { restock: string; damaged: string }> = {};
    for (const ln of ret.lines ?? []) {
      map[ln.id] = {
        restock: String(Number(ln.qty_approved ?? ln.qty_requested)),
        damaged: "0",
      };
    }
    setInspectQtys(map);
    const rawMethod = (ret.refund_method || "original_gateway").toLowerCase();
    const method: "original_gateway" | "upi" | "cash" | "bank_transfer" =
      rawMethod === "upi" || rawMethod === "cash" || rawMethod === "bank_transfer" || rawMethod === "original_gateway"
        ? rawMethod
        : "original_gateway";
    setInspectRefundMethod(method);
    setInspectRefundAmountRupees((ret.refund_amount_paise / 100).toFixed(2));
    setInspectRefundRef("");
    setInspectNotes("");
  }

  async function handleSubmitInspectRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!inspectTarget) return;
    const token = decodeURIComponent(
      document.cookie
        .split("; ")
        .find((row) => row.startsWith("XSRF-TOKEN="))
        ?.slice("XSRF-TOKEN=".length) ?? "",
    );
    setReturnBusyId(inspectTarget.id);
    try {
      const linesPayload = (inspectTarget.lines ?? []).map((ln) => {
        const q = inspectQtys[ln.id] ?? { restock: String(ln.qty_requested), damaged: "0" };
        const restock = Math.max(0, Number(q.restock) || 0);
        const damaged = Math.max(0, Number(q.damaged) || 0);
        return {
          line_id: ln.id,
          qty_restocked: restock,
          qty_damaged: damaged,
          disposition: damaged > 0 && restock <= 0 ? "damaged" : "saleable",
        };
      });
      const res = await fetch(`/api/v1/order-returns/${inspectTarget.id}/inspect-refund`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
        body: JSON.stringify({
          refund_method: inspectRefundMethod,
          refund_reference: inspectRefundRef.trim() || null,
          refund_amount_paise: Math.max(0, Math.round((parseFloat(inspectRefundAmountRupees) || 0) * 100)),
          notes: inspectNotes.trim() || null,
          lines: linesPayload,
        }),
      });
      if (res.ok) {
        notify.success(`Refund processed for ${inspectTarget.rma_number}. Stock and credit notes updated.`);
        setInspectTarget(null);
        await load();
      } else {
        const err = (await res.json()) as { error?: { message?: string } };
        notify.error(err.error?.message ?? "Could not finalize return & refund.");
      }
    } finally {
      setReturnBusyId(null);
    }
  }

  useSmartPoll(
    async () => {
      await load();
    },
    10_000,
    { immediate: true },
  );

  useRealtimeTopic(
    ["order.created", "order.updated", "delivery.updated"],
    () => {
      void load();
    },
    { debounceMs: 250 },
  );

  useEffect(() => {
    const onNew = () => void load();
    window.addEventListener("selfx-new-order", onNew);
    let bc: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      bc = new BroadcastChannel("selfx_orders_sync");
      bc.onmessage = () => void load();
    }
    return () => {
      window.removeEventListener("selfx-new-order", onNew);
      bc?.close();
    };
  }, [load]);

  async function move(id: string, to: string, providedOtp?: string): Promise<boolean> {
    if (to === "delivered" && providedOtp === undefined) {
      const targetOrder = orders.find((o) => o.id === id);
      if (targetOrder?.otp_required !== false) {
        setDeliveryOtpTarget({ id, number: targetOrder?.number });
        setDeliveryOtpCode("");
        return false;
      }
    }
    const token = decodeURIComponent(
      document.cookie
        .split("; ")
        .find((row) => row.startsWith("XSRF-TOKEN="))
        ?.slice("XSRF-TOKEN=".length) ?? "",
    );
    const response = await fetch(`/api/v1/orders/${id}/transitions`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
      body: JSON.stringify({ to, ...(providedOtp !== undefined ? { otp: providedOtp } : {}) }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      data?: { delivery_otp_sent?: boolean; number?: string; sale_id?: string | null };
      error?: { message?: string };
    };
    if (!response.ok) {
      notify.error(body.error?.message ?? "That status change was not saved.");
      return false;
    }
    if (body.data?.sale_id) {
      notify.success(`Invoice generated for ${body.data.number ?? "this order"}.`);
    } else if (to === "out_for_delivery") {
      if (body.data?.delivery_otp_sent) {
        notify.success("Delivery code sent by SMS.");
      } else {
        notify.warning("Delivery code was not sent. SMS is not configured.");
      }
    } else {
      notify.success(`Order updated to "${to.replaceAll("_", " ")}".`);
    }
    await load();
    return true;
  }

  async function confirmDeliveryOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deliveryOtpTarget) return;
    const cleanOtp = deliveryOtpCode.trim();
    if (!cleanOtp) {
      notify.error("Enter the customer delivery OTP code.");
      return;
    }
    setDeliveryOtpSubmitting(true);
    try {
      const ok = await move(deliveryOtpTarget.id, "delivered", cleanOtp);
      if (ok) {
        setDeliveryOtpTarget(null);
        setDeliveryOtpCode("");
      }
    } finally {
      setDeliveryOtpSubmitting(false);
    }
  }

  async function openTimeline(order: OrderRow) {
    const response = await fetch(`/api/v1/orders/${order.id}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return;
    const body = (await response.json()) as { data: { timeline: { to_status: string }[] } };
    setTimeline({
      orderNumber: order.number,
      events: body.data.timeline.map((event) => event.to_status),
    });
  }

  async function openReceipt(order: OrderRow) {
    const saleId = order.channel === "counter" ? order.id : order.sale_id;
    if (!saleId) return;
    setSelectedOrderMeta(order);
    setReceiptModalOpen(true);
    setLoadingReceipt(true);
    try {
      const response = await fetch(`/api/v1/sales/${saleId}/receipt`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (response.ok) {
        const body = (await response.json()) as { data: ReceiptData };
        setSelectedReceipt({
          ...body.data,
          order_type: order.channel === "counter" ? "In-Store" : `Online · ${order.fulfillment || "Delivery"}`,
        });
      }
    } finally {
      setLoadingReceipt(false);
    }
  }

  const stats = useMemo(() => {
    const posOrders = orders.filter((o) => o.channel === "counter");
    const onlineOrders = orders.filter((o) => o.channel !== "counter");
    const totalRevenue = orders.reduce((sum, o) => sum + (o.total_paise || 0), 0);
    return {
      totalCount: orders.length,
      posCount: posOrders.length,
      onlineCount: onlineOrders.length,
      totalRevenue,
    };
  }, [orders]);

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (channelTab !== "all") count++;
    if (statusFilter !== "all") count++;
    if (datePreset !== "all") count++;
    if (paymentMethodFilter !== "all") count++;
    if (paymentStatusFilter !== "all") count++;
    if (searchQuery.trim()) count++;
    if (sortBy !== "newest") count++;
    return count;
  }, [channelTab, statusFilter, datePreset, paymentMethodFilter, paymentStatusFilter, searchQuery, sortBy]);

  function resetAllFilters() {
    setChannelTab("all");
    setStatusFilter("all");
    setDatePreset("all");
    setCustomStartDate("");
    setCustomEndDate("");
    setPaymentMethodFilter("all");
    setPaymentStatusFilter("all");
    setSearchQuery("");
    setSortBy("newest");
  }

  const filteredOrders = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const endOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, -1);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const list = orders.filter((o) => {
      const isPos = o.channel === "counter";
      if (channelTab === "counter" && !isPos) return false;
      if (channelTab === "online" && isPos) return false;
      if (statusFilter !== "all" && o.status.toLowerCase() !== statusFilter.toLowerCase()) return false;

      // Date filtering
      if (datePreset !== "all") {
        if (!o.created_at) return false;
        const d = new Date(o.created_at);
        if (datePreset === "today" && d < startOfToday) return false;
        if (datePreset === "yesterday" && (d < startOfYesterday || d > endOfYesterday)) return false;
        if (datePreset === "last7" && d < sevenDaysAgo) return false;
        if (datePreset === "last30" && d < thirtyDaysAgo) return false;
        if (datePreset === "thisMonth" && d < startOfMonth) return false;
        if (datePreset === "custom") {
          if (customStartDate) {
            const start = new Date(customStartDate);
            start.setHours(0, 0, 0, 0);
            if (d < start) return false;
          }
          if (customEndDate) {
            const end = new Date(customEndDate);
            end.setHours(23, 59, 59, 999);
            if (d > end) return false;
          }
        }
      }

      // Payment method filtering
      if (paymentMethodFilter !== "all") {
        const method = (o.payment_method ?? "").toLowerCase();
        if (paymentMethodFilter === "cash" && !method.includes("cash")) return false;
        if (paymentMethodFilter === "upi" && !method.includes("upi")) return false;
        if (paymentMethodFilter === "card" && !method.includes("card")) return false;
      }

      // Payment status filtering
      if (paymentStatusFilter !== "all") {
        const paid = o.paid_paise ?? o.total_paise;
        const due = o.due_paise ?? Math.max(0, o.total_paise - paid);
        const isPaid = due === 0;
        if (paymentStatusFilter === "paid" && !isPaid) return false;
        if (paymentStatusFilter === "due" && isPaid) return false;
      }

      // Search query filtering
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchNumber = o.number.toLowerCase().includes(q);
        const matchCustomer = o.customer_name.toLowerCase().includes(q);
        const matchPhone = (o.customer_phone ?? "").toLowerCase().includes(q);
        const matchLines = (o.lines_summary ?? "").toLowerCase().includes(q);
        const matchMethod = (o.payment_method ?? "").toLowerCase().includes(q);
        if (!matchNumber && !matchCustomer && !matchPhone && !matchLines && !matchMethod) return false;
      }

      return true;
    });

    // Sorting
    return list.sort((a, b) => {
      if (sortBy === "oldest") {
        return (new Date(a.created_at ?? 0).getTime()) - (new Date(b.created_at ?? 0).getTime());
      }
      if (sortBy === "amount_desc") {
        return (b.total_paise || 0) - (a.total_paise || 0);
      }
      if (sortBy === "amount_asc") {
        return (a.total_paise || 0) - (b.total_paise || 0);
      }
      // default: newest
      return (new Date(b.created_at ?? 0).getTime()) - (new Date(a.created_at ?? 0).getTime());
    });
  }, [orders, channelTab, statusFilter, datePreset, customStartDate, customEndDate, paymentMethodFilter, paymentStatusFilter, searchQuery, sortBy]);

  const activeReturnByOrderId = useMemo(() => {
    const priority: Record<string, number> = {
      requested: 5,
      pending: 5,
      approved: 4,
      inspected: 3,
      refunded: 2,
      closed: 2,
      completed: 2,
      replaced: 2,
      rejected: 1,
      cancelled: 1,
    };
    const map = new Map<string, OrderReturnRow>();
    for (const r of orderReturns) {
      if (!r.order_id) continue;
      const prev = map.get(r.order_id);
      if (!prev) {
        map.set(r.order_id, r);
        continue;
      }
      const nextScore = priority[(r.status || "").toLowerCase()] ?? 0;
      const prevScore = priority[(prev.status || "").toLowerCase()] ?? 0;
      if (nextScore > prevScore) {
        map.set(r.order_id, r);
      }
    }
    return map;
  }, [orderReturns]);

  function returnPillMeta(status: string): { label: string; cls: string } {
    const s = (status || "").toLowerCase();
    if (s === "requested" || s === "pending") {
      return {
        label: "Return Pending",
        cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200",
      };
    }
    if (s === "approved" || s === "inspected") {
      return {
        label: s === "inspected" ? "Return Inspected" : "Return Approved",
        cls: "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-200",
      };
    }
    if (s === "refunded" || s === "closed" || s === "completed" || s === "replaced") {
      return {
        label: s === "replaced" ? "Replaced" : "Refunded",
        cls: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200",
      };
    }
    return {
      label: "Return Rejected",
      cls: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200",
    };
  }

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="Orders & POS Bills"
        description="Unified command center for both POS counter sales and online customer orders."
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={showReturnsView ? "primary" : "secondary"}
              size="sm"
              onClick={() => setShowReturnsView((prev) => !prev)}
            >
              <RotateCcw size={14} className="mr-1.5" />
              Returns &amp; Refunds ({orderReturns.filter((r) => r.status === "requested" || r.status === "approved").length})
            </Button>
            <Link
              href="/returns"
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3 text-[12px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
            >
              <span>Open Returns &amp; Refunds</span>
              <ArrowRight size={13} />
            </Link>
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw size={14} className={`mr-1.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Link
              href="/pos"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-accent px-3.5 text-[13px] font-semibold text-white shadow-sm transition hover:opacity-95"
            >
              <Monitor size={15} />
              New POS Sale
            </Link>
          </div>
        }
      />

      {loadError ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          <AlertCircle size={16} className="shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {timeline ? (
        <div className="flex items-center justify-between rounded-[10px] border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm text-indigo-950">
          <div>
            <span className="font-semibold">Timeline for {timeline.orderNumber}: </span>
            <span>{timeline.events.join(" → ")}</span>
          </div>
          <button type="button" onClick={() => setTimeline(null)} className="text-xs font-semibold text-indigo-700">
            Close
          </button>
        </div>
      ) : null}

      {/* Channel Tabs & Image-4 Filter Panel */}
      <FilterPanel className="mb-4">
        <FilterSummaryBar
          contextPill={
            <>
              <Store className="h-3.5 w-3.5 text-accent" />
              <span>{storeName || "All Stores"}</span>
            </>
          }
          metrics={[
            { value: filteredOrders.length, label: filteredOrders.length === 1 ? "order" : "orders" },
            {
              value: formatInr(filteredOrders.reduce((s, o) => s + (o.total_paise || 0), 0)),
              label: "revenue",
            },
          ]}
          hasActiveFilters={activeFiltersCount > 0}
          onReset={resetAllFilters}
          right={
            <div className="inline-flex rounded-xl border border-line bg-bg p-0.5">
              <button
                type="button"
                onClick={() => setLayout("cards")}
                className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold ${layout === "cards" ? "bg-surface text-ink shadow-xs" : "text-ink-3"}`}
              >
                <LayoutGrid size={12} /> Cards
              </button>
              <button
                type="button"
                onClick={() => setLayout("list")}
                className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold ${layout === "list" ? "bg-surface text-ink shadow-xs" : "text-ink-3"}`}
              >
                <List size={12} /> List
              </button>
            </div>
          }
        />

        <FilterSearchRow
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Order #, token, customer name, phone, or items..."
        />

        <FilterSegmentedTabs
          value={statusFilter}
          onChange={setStatusFilter}
          tabs={[
            { id: "all", label: "All", count: orders.length },
            { id: "completed", label: "Completed (POS)" },
            { id: "awaiting_payment", label: "Awaiting Payment" },
            { id: "placed", label: "Placed" },
            { id: "accepted", label: "Accepted" },
            { id: "packing", label: "Packing" },
            { id: "ready", label: "Ready" },
            { id: "partner_assigned", label: "Rider Assigned" },
            { id: "out_for_delivery", label: "Dispatched" },
            { id: "arrived", label: "Rider Arrived" },
            { id: "delivered", label: "Delivered" },
            { id: "picked_up", label: "Picked Up" },
            { id: "delivery_failed", label: "Delivery Failed" },
            { id: "cancelled", label: "Cancelled" },
            { id: "rejected", label: "Rejected" },
            { id: "expired", label: "Expired" },
          ]}
        />

        <FilterControlsRow
          activeChip={channelTab}
          onChipChange={(id) => setChannelTab(id as typeof channelTab)}
          chips={[
            { id: "all", label: "All Channels", count: stats.totalCount },
            { id: "counter", label: "POS Counter", count: stats.posCount },
            { id: "online", label: "Online Store", count: stats.onlineCount },
          ]}
          controls={
            <>
              <div className="flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5">
                <Calendar size={12} className="shrink-0 text-ink-3" />
                <select
                  value={datePreset}
                  onChange={(e) => setDatePreset(e.target.value as typeof datePreset)}
                  className="bg-transparent text-xs font-semibold text-ink focus:outline-none cursor-pointer"
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="yesterday">Yesterday</option>
                  <option value="last7">Last 7 Days</option>
                  <option value="last30">Last 30 Days</option>
                  <option value="thisMonth">This Month</option>
                  <option value="custom">Custom Range...</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => setPaymentStatusFilter((prev) => (prev === "due" ? "all" : "due"))}
                className={`inline-flex h-8 items-center rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                  paymentStatusFilter === "due"
                    ? "border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    : "border-line bg-surface text-ink-2 hover:text-ink"
                }`}
              >
                Unpaid / Due
              </button>
            </>
          }
          advancedOpen={showAdvancedFilters || datePreset === "custom"}
          onToggleAdvanced={() => setShowAdvancedFilters((prev) => !prev)}
          advancedCount={
            (paymentMethodFilter !== "all" ? 1 : 0) +
            (paymentStatusFilter !== "all" ? 1 : 0) +
            (sortBy !== "newest" ? 1 : 0) +
            (datePreset === "custom" ? 1 : 0)
          }
        />

        {(showAdvancedFilters || datePreset === "custom") ? (
          <FilterAdvancedPanel
            title="Advanced filters"
            subtitle="Payment method, payment status, sort order, and custom dates."
            quickActions={
              <>
                <button
                  type="button"
                  onClick={() => {
                    setDatePreset("today");
                    setPaymentStatusFilter("due");
                  }}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-2 hover:text-ink"
                >
                  Unpaid today
                </button>
                <button
                  type="button"
                  onClick={() => setDatePreset("today")}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-2 hover:text-ink"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setDatePreset("last7")}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-2 hover:text-ink"
                >
                  Last 7 days
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter("packing")}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-2 hover:text-ink"
                >
                  Packing in warehouse
                </button>
              </>
            }
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-ink-3">Payment Method</span>
                <select
                  value={paymentMethodFilter}
                  onChange={(e) => setPaymentMethodFilter(e.target.value)}
                  className="h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink outline-none focus:border-accent"
                >
                  <option value="all">All Payment Methods</option>
                  <option value="cash">Cash Only</option>
                  <option value="upi">UPI / QR Code</option>
                  <option value="card">Card (POS Terminal)</option>
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-ink-3">Payment Status</span>
                <select
                  value={paymentStatusFilter}
                  onChange={(e) => setPaymentStatusFilter(e.target.value)}
                  className="h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink outline-none focus:border-accent"
                >
                  <option value="all">All Payment Statuses</option>
                  <option value="paid">Paid Full</option>
                  <option value="due">Payment Due / Partial</option>
                </select>
              </div>

              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-ink-3">Sort By</span>
                <div className="flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5">
                  <ArrowUpDown size={12} className="text-ink-3" />
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                    className="w-full bg-transparent text-xs font-semibold text-ink outline-none"
                  >
                    <option value="newest">Newest First</option>
                    <option value="oldest">Oldest First</option>
                    <option value="amount_desc">Amount: High to Low</option>
                    <option value="amount_asc">Amount: Low to High</option>
                  </select>
                </div>
              </div>

              {datePreset === "custom" ? (
                <div className="sm:col-span-2 lg:col-span-3 space-y-1">
                  <span className="text-[11px] font-semibold text-ink-3">Custom Date Range</span>
                  <DateRangePicker
                    from={customStartDate}
                    to={customEndDate}
                    onChange={({ from, to }) => {
                      setCustomStartDate(from);
                      setCustomEndDate(to);
                    }}
                    placeholder="Select custom date range"
                  />
                </div>
              ) : null}
            </div>
          </FilterAdvancedPanel>
        ) : null}
      </FilterPanel>

      <section className="rounded-[16px] border border-line bg-surface p-4 sm:p-5 shadow-[0_2px_8px_rgba(15,23,42,0.03)]">
        {showReturnsView ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
              <div>
                <h3 className="text-[15px] font-semibold text-ink">Online Order Returns &amp; Refunds (RMA)</h3>
                <p className="text-[12px] text-muted">
                  Approve return pickups, split returned stock into Saleable or Damaged buckets, and issue refunds.
                </p>
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => setShowReturnsView(false)}>
                <ArrowLeft size={14} className="mr-1.5" />
                Back to Orders
              </Button>
            </div>

            {orderReturns.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line py-14 text-center text-sm text-muted">
                No online order return requests yet. Customers can request returns from their order tracking or Customer Portal.
              </div>
            ) : (
              <div className="space-y-3">
                {orderReturns.map((ret) => {
                  const busy = returnBusyId === ret.id;
                  return (
                    <div key={ret.id} className="rounded-2xl border border-line bg-bg/40 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[13px] font-bold text-ink">{ret.rma_number}</span>
                            <span className="text-xs text-muted">Order #{ret.order_number}</span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                                ret.status === "refunded"
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : ret.status === "rejected"
                                    ? "bg-rose-50 text-rose-700 border border-rose-200"
                                    : ret.status === "approved"
                                      ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                      : "bg-amber-50 text-amber-800 border border-amber-200"
                              }`}
                            >
                              {ret.status}
                            </span>
                            <span className="rounded-md bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-2 border border-line">
                              Reason: {ret.reason_code.replaceAll("_", " ")}
                            </span>
                          </div>
                          <p className="text-xs text-muted mt-1">
                            {ret.requester_name} {ret.requester_phone ? `· ${ret.requester_phone}` : ""} · Preferred refund:{" "}
                            <span className="font-semibold uppercase">{ret.refund_method.replaceAll("_", " ")}</span> ·{" "}
                            <span className="font-semibold text-ink">{formatInr(ret.refund_amount_paise)}</span>
                          </p>
                          {ret.customer_notes ? (
                            <p className="mt-1 text-xs text-slate-600 italic">&ldquo;{ret.customer_notes}&rdquo;</p>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {ret.status === "requested" ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => void handleReviewReturn(ret.id, "approve")}
                              >
                                <Check size={13} className="mr-1" />
                                Approve Pickup
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => void handleReviewReturn(ret.id, "reject")}
                              >
                                Reject
                              </Button>
                            </>
                          ) : null}
                          {ret.status === "requested" || ret.status === "approved" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="primary"
                              disabled={busy}
                              onClick={() => openInspectModal(ret)}
                            >
                              Inspect &amp; Refund
                            </Button>
                          ) : (
                            <span className="text-xs font-semibold text-emerald-700">
                              Refund: {ret.refund_status.toUpperCase()}
                            </span>
                          )}
                        </div>
                      </div>

                      {ret.lines && ret.lines.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {ret.lines.map((ln) => (
                            <div key={ln.id} className="rounded-xl border border-line bg-surface px-3 py-2 text-xs flex justify-between gap-2">
                              <span className="font-medium text-ink truncate">{ln.name_snapshot}</span>
                              <span className="text-muted shrink-0">
                                Qty {ln.qty_requested} · {formatInr(ln.line_refund_paise)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line py-16 text-center text-sm text-muted">
            No matching orders found. Complete a sale on the POS screen or adjust your filters.
          </div>
        ) : layout === "list" ? (
          <div className="overflow-hidden rounded-2xl border border-line bg-surface">
            {filteredOrders.map((order) => {
              const isPos = order.channel === "counter";
              const paid = order.paid_paise ?? order.total_paise;
              const due = order.due_paise ?? Math.max(0, order.total_paise - paid);
              const payStatus = order.payment_status ?? (due > 0 ? "due" : "paid");
              const hasReceipt = isPos || Boolean(order.sale_id);
              const look = channelLook(order);
              const ChannelIcon = look.Icon;
              const orderRma = activeReturnByOrderId.get(order.id);
              const orderRmaMeta = orderRma ? returnPillMeta(orderRma.status) : null;
              const routing = !isPos ? getRoutingSummary(order) : null;
              const isReassignable =
                !isPos &&
                !["cancelled", "rejected", "voided", "expired", "delivered", "picked_up", "completed"].includes(
                  (order.status || "").toLowerCase(),
                );
              const isDeliveryFailed = (order.status || "").toLowerCase() === "delivery_failed";
              const quickAction = getOrderQuickAction(order);
              return (
                <div key={`${order.channel ?? "ord"}-${order.id}`} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 last:border-0">
                  <span className={`h-10 w-1 rounded-full ${look.bar}`} />
                  <div className="min-w-[148px]">
                    <div className="flex items-center gap-2">
                      <TokenMark token={plainToken(order.token_number, order.token_display || order.display_token)} tone={cardAccent(order.status).token} />
                      <button type="button" onClick={() => { window.location.href = `/orders/${order.id}`; }} className="num text-[13px] font-semibold text-accent hover:underline">{order.number}</button>
                    </div>
                    <p className="text-[11px] text-muted">{timeAgo(order.created_at)}</p>
                  </div>
                  <div className="min-w-[160px] flex-1">
                    <p className="truncate text-[13px] font-semibold text-ink">{order.customer_name || "Walk-in customer"}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-semibold ${look.chip}`}><ChannelIcon size={10} />{look.label}</span>
                      {!isPos && (routing?.hasLog || order.allocated_store_name) ? (
                        <button
                          type="button"
                          onClick={() => setRoutingLogOrder(order)}
                          title="Why this location? View routing decision"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
                        >
                          {routing?.locationRole === "warehouse" ? <Warehouse size={10} /> : <Store size={10} />}
                          <span className="max-w-[140px] truncate">
                            {routing?.locationName || order.allocated_store_name || order.store_name || storeName}
                          </span>
                          {routing?.distanceLabel ? (
                            <span className="font-mono opacity-90">· {routing.distanceLabel}</span>
                          ) : null}
                        </button>
                      ) : (
                        <span className="truncate">{order.store_name ?? storeName}</span>
                      )}
                    </div>
                  </div>
                  <p className="hidden max-w-[220px] truncate text-[12px] text-muted lg:block">{order.lines_summary || `${order.items_count ?? 0} items`}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={order.status} />
                    {orderRma && orderRmaMeta ? (
                      <Link
                        href={`/returns?rma=${encodeURIComponent(orderRma.id)}`}
                        title={`${orderRma.rma_number} · ${orderRmaMeta.label}`}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold transition hover:opacity-90 ${orderRmaMeta.cls}`}
                      >
                        <RotateCcw size={10} />
                        <span>{orderRmaMeta.label}</span>
                      </Link>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p className="num text-[14px] font-semibold text-ink">{formatInr(order.total_paise)}</p>
                    <p className={`text-[10px] font-semibold uppercase ${paymentStatusStyle(payStatus).text}`}>
                      {paymentStatusStyle(payStatus).label}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isPos ? (
                      <button
                        type="button"
                        onClick={() => setRoutingLogOrder(order)}
                        title="Why this location?"
                        aria-label={`Why this location for ${order.number}`}
                        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-accent/25 bg-accent-soft px-2 text-[11.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
                      >
                        <Route size={12.5} />
                        <span className="hidden xl:inline">Why?</span>
                      </button>
                    ) : null}
                    {isReassignable ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setReassignOrder(order)}
                          title="Reassign fulfillment location"
                          aria-label="Reassign fulfillment location"
                          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent"
                        >
                          <ArrowLeftRight size={12} />
                          <span>Reassign</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void fetch(`/api/v1/orders/${order.id}/reserve`, {
                              method: "POST",
                              credentials: "include",
                              headers: {
                                Accept: "application/json",
                                "X-XSRF-TOKEN": decodeURIComponent(
                                  document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "",
                                ),
                              },
                            }).then(async (res) => {
                              const body = await res.json();
                              if (res.ok) {
                                notify.success("Stock reserved (on-hand unchanged).");
                              } else {
                                notify.error(body?.error?.message ?? "Could not reserve stock.");
                              }
                            })
                          }
                          className="h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted"
                        >
                          Reserve stock
                        </button>
                      </>
                    ) : null}
                    {isDeliveryFailed ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void move(order.id, "ready")}
                          className="h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg bg-amber-600 px-2.5 text-[11.5px] font-semibold text-white transition hover:bg-amber-700"
                        >
                          Re-dispatch (Back to Ready)
                        </button>
                        <Link
                          href={`/orders/${order.id}#rider-assignment`}
                          className="inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted"
                        >
                          Re-assign Rider
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            setCancelTarget({
                              id: order.id,
                              number: order.number,
                              total_paise: order.total_paise,
                              payment_status: payStatus,
                            })
                          }
                          className="h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11.5px] font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
                        >
                          Cancel &amp; Refund
                        </button>
                      </>
                    ) : quickAction ? (
                      <button
                        type="button"
                        onClick={() => void move(order.id, quickAction.to)}
                        className={`h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-3 text-[12px] font-semibold text-white transition ${
                          quickAction.tone === "emerald"
                            ? "bg-emerald-600 hover:bg-emerald-700"
                            : "bg-accent text-accent-ink hover:opacity-95"
                        }`}
                      >
                        {quickAction.label}
                      </button>
                    ) : null}
                    {!isDeliveryFailed && !["cancelled", "rejected", "voided", "expired", "delivered", "picked_up"].includes(order.status) ? (
                      <button
                        type="button"
                        onClick={() =>
                          setCancelTarget({
                            id: order.id,
                            number: order.number,
                            total_paise: order.total_paise,
                            payment_status: payStatus,
                          })
                        }
                        title="Cancel order"
                        aria-label="Cancel order"
                        className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 transition hover:bg-rose-100 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300"
                      >
                        <X size={14} />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => { window.location.href = `/orders/${order.id}`; }}
                      title="View order"
                      aria-label={`View ${order.number}`}
                      className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line text-indigo-600 transition hover:bg-surface-muted"
                    >
                      <Eye size={14} />
                    </button>
                    {hasReceipt ? (
                      <button
                        type="button"
                        onClick={() => void openReceipt(order)}
                        title="Print receipt"
                        aria-label={`Print receipt for ${order.number}`}
                        className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-emerald-200 text-emerald-700 transition hover:bg-emerald-50"
                      >
                        <Printer size={14} />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredOrders.map((order) => {
              const isPos = order.channel === "counter";
              const paid = order.paid_paise ?? order.total_paise;
              const due = order.due_paise ?? Math.max(0, order.total_paise - paid);
              const payStatus = order.payment_status ?? (due > 0 ? "due" : "paid");
              const hasReceipt = isPos || Boolean(order.sale_id);
              const look = channelLook(order);
              const ChannelIcon = look.Icon;
              const accent = cardAccent(order.status);
              const token = plainToken(order.token_number, order.token_display || order.display_token);
              const itemLines = (order.lines && order.lines.length > 0)
                ? order.lines.map((line) => ({ name: line.name, qty: line.qty }))
                : (order.lines_summary || "").split(",").map((part) => part.trim()).filter(Boolean).map((part) => ({ name: part, qty: null as number | null }));
              const paidFull = payStatus === "paid" || payStatus === "captured";
              const when = order.created_at
                ? formatDateTimeIST(order.created_at)
                : "";
              const orderRma = activeReturnByOrderId.get(order.id);
              const orderRmaMeta = orderRma ? returnPillMeta(orderRma.status) : null;
              const routing = !isPos ? getRoutingSummary(order) : null;
              const isReassignable =
                !isPos &&
                !["cancelled", "rejected", "voided", "expired", "delivered", "picked_up", "completed"].includes(
                  (order.status || "").toLowerCase(),
                );
              const isDeliveryFailed = (order.status || "").toLowerCase() === "delivery_failed";
              const quickAction = getOrderQuickAction(order);

              return (
                <article key={`${order.channel ?? "ord"}-${order.id}`} className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_10px_28px_rgba(15,23,42,0.05)]">
                  <div className={`h-1 ${accent.bar}`} />
                  <div className="flex items-start justify-between gap-2 px-3.5 pt-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <TokenMark token={token} tone={accent.token} />
                        <button type="button" onClick={() => { window.location.href = `/orders/${order.id}`; }} className="num truncate text-[13.5px] font-semibold text-accent hover:underline">
                          {order.number}
                        </button>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-muted">
                        {when} · {timeAgo(order.created_at)} · {order.store_name ?? storeName}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <StatusBadge status={order.status} />
                      {orderRma && orderRmaMeta ? (
                        <Link
                          href={`/returns?rma=${encodeURIComponent(orderRma.id)}`}
                          title={`${orderRma.rma_number} · ${orderRmaMeta.label}`}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition hover:opacity-90 ${orderRmaMeta.cls}`}
                        >
                          <RotateCcw size={9} />
                          <span>{orderRmaMeta.label}</span>
                        </Link>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-1 px-3.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold text-ink">
                      {order.customer_name || "Walk-in"}
                    </span>
                    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${look.chip}`}>
                      <ChannelIcon size={10} />
                      {look.label}
                    </span>
                    {!isPos && (routing?.hasLog || order.allocated_store_name) ? (
                      <button
                        type="button"
                        onClick={() => setRoutingLogOrder(order)}
                        title="Why this location? View routing decision"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
                      >
                        {routing?.locationRole === "warehouse" ? <Warehouse size={10} /> : <Store size={10} />}
                        <span className="max-w-[130px] truncate">
                          {routing?.locationName || order.allocated_store_name}
                        </span>
                        {routing?.distanceLabel ? (
                          <span className="font-mono">· {routing.distanceLabel}</span>
                        ) : null}
                      </button>
                    ) : null}
                    <span className="inline-flex items-center rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold capitalize text-muted">
                      {(order.payment_method ?? (isPos ? "cash" : "online")).replaceAll("_", " ")}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                      {order.items_count ?? itemLines.length} {Number(order.items_count ?? itemLines.length) === 1 ? "item" : "items"}
                    </span>
                  </div>

                  <p className="mt-2 line-clamp-2 min-h-[2.25rem] px-3.5 text-[12.5px] leading-snug text-ink-2">
                    {itemLines.length === 0
                      ? (isPos ? "Counter sale" : "Online order")
                      : itemLines.slice(0, 3).map((line) => `${line.qty != null ? `${line.qty}× ` : ""}${line.name}`).join(" · ")}
                  </p>

                  <div className="mt-auto flex items-end justify-between gap-3 px-3.5 pt-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Total</p>
                      <p className="num text-[18px] font-semibold leading-none text-ink">{formatInr(order.total_paise)}</p>
                    </div>
                    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${paymentStatusStyle(payStatus).pill}`}>
                      {paymentStatusStyle(payStatus).label}
                    </span>
                  </div>

                  {isDeliveryFailed ? (
                    <div className="mt-3 space-y-1.5 px-3.5 pb-3.5">
                      <button
                        type="button"
                        onClick={() => void move(order.id, "ready")}
                        className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3 text-[12px] font-semibold text-white transition hover:bg-amber-700"
                      >
                        <RotateCcw size={13} />
                        Re-dispatch (Back to Ready)
                      </button>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Link
                          href={`/orders/${order.id}#rider-assignment`}
                          className="inline-flex h-8.5 items-center justify-center rounded-xl border border-line bg-bg px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted"
                        >
                          Re-assign Rider
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            setCancelTarget({
                              id: order.id,
                              number: order.number,
                              total_paise: order.total_paise,
                              payment_status: payStatus,
                            })
                          }
                          className="inline-flex h-8.5 cursor-pointer items-center justify-center rounded-xl border border-rose-200 bg-rose-50 px-2.5 text-[11.5px] font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
                        >
                          Cancel &amp; Refund
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 flex flex-nowrap items-center gap-1.5 px-3.5 pb-3.5">
                      {quickAction ? (
                        <button
                          type="button"
                          onClick={() => void move(order.id, quickAction.to)}
                          className={`inline-flex h-9 flex-1 min-w-[112px] cursor-pointer items-center justify-center whitespace-nowrap rounded-xl px-3.5 text-[12.5px] font-semibold transition ${
                            quickAction.tone === "emerald"
                              ? "bg-emerald-600 text-white hover:bg-emerald-700"
                              : "bg-accent text-accent-ink hover:opacity-95"
                          }`}
                        >
                          {quickAction.label}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => { window.location.href = `/orders/${order.id}`; }}
                        className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-line bg-bg px-3 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted ${
                          quickAction ? "shrink-0" : "flex-1"
                        }`}
                      >
                        View
                      </button>
                      {!isPos ? (
                        <button
                          type="button"
                          onClick={() => setRoutingLogOrder(order)}
                          title="Why this location?"
                          aria-label={`Why this location for ${order.number}`}
                          className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent transition hover:bg-accent hover:text-accent-ink"
                        >
                          <Route size={14} />
                        </button>
                      ) : null}
                      {isReassignable ? (
                        <button
                          type="button"
                          onClick={() => setReassignOrder(order)}
                          title="Reassign fulfillment location"
                          aria-label="Reassign fulfillment location"
                          className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-ink transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent"
                        >
                          <ArrowLeftRight size={14} />
                        </button>
                      ) : null}
                      {!["cancelled", "rejected", "voided", "expired", "delivered", "picked_up"].includes(order.status) ? (
                        <button
                          type="button"
                          onClick={() =>
                            setCancelTarget({
                              id: order.id,
                              number: order.number,
                              total_paise: order.total_paise,
                              payment_status: payStatus,
                            })
                          }
                          title="Cancel order"
                          aria-label="Cancel order"
                          className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-rose-200 bg-rose-50/70 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25"
                        >
                          <X size={15} />
                        </button>
                      ) : null}
                      {hasReceipt ? (
                        <button
                          type="button"
                          onClick={() => void openReceipt(order)}
                          title="Print receipt"
                          aria-label={`Print receipt for ${order.number}`}
                          className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:text-ink"
                        >
                          <Printer size={15} />
                        </button>
                      ) : null}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {!showReturnsView && !loading && totalOrders > ORDERS_PER_PAGE ? (
          <div className="mt-4 border-t border-line pt-4">
            <PaginationBar
              page={page}
              perPage={ORDERS_PER_PAGE}
              total={totalOrders}
              onPageChange={(nextPage) => {
                setPage(nextPage);
                void load(nextPage);
              }}
            />
          </div>
        ) : null}
      </section>

      {/* Top-Right Notification Toasts matching Image 3 */}

      {/* POS / Order Receipt Modal matching Image 3 */}
      <ReceiptModal
        isOpen={receiptModalOpen}
        onClose={() => {
          setReceiptModalOpen(false);
          setSelectedReceipt(null);
          setSelectedOrderMeta(null);
        }}
        data={selectedReceipt}
        loading={loadingReceipt}
        orderType={
          selectedOrderMeta?.channel === "counter"
            ? "Dine in"
            : `Online · ${selectedOrderMeta?.fulfillment || "Delivery"}`
        }
      />

      {/* Comprehensive Order / Sale Detail Modal */}
      <Modal
        open={Boolean(selectedDetailOrder)}
        onClose={() => setSelectedDetailOrder(null)}
        title={selectedDetailOrder?.channel === "counter" ? "Sale Detail" : "Order Detail"}
        eyebrow={selectedDetailOrder?.channel === "counter" ? "POS COUNTER SALE" : "ONLINE ORDER"}
        description={
          selectedDetailOrder
            ? `${selectedDetailOrder.number} · ${selectedDetailOrder.customer_name || "Walk-in Customer"}`
            : undefined
        }
        icon={<Package size={16} />}
        headerBadge={selectedDetailOrder?.number}
        headerAction={
          selectedDetailOrder ? (
            <button
              type="button"
              onClick={() => void openReceipt(selectedDetailOrder)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-white/25 bg-white/15 px-3 text-xs font-semibold text-white transition hover:bg-white/25"
            >
              <Printer size={13} />
              <span>Print</span>
            </button>
          ) : undefined
        }
        tone="info"
        size="xl"
      >
        {selectedDetailOrder ? (() => {
          const detailStyle = getStatusStyle(selectedDetailOrder.status);
          const detailPayMeta = paymentStatusStyle(selectedDetailOrder.payment_status ?? "paid");
          return (
            <div className="space-y-6">
              {/* Emblem & Top Metadata Row */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div
                  className={`flex h-12 w-12 items-center justify-center rounded-2xl text-white font-semibold text-lg shadow-sm ${detailStyle.strip}`}
                >
                  <Package size={22} />
                </div>

                <div className="text-right space-y-1.5">
                  <div className="flex justify-end">
                    <span className={`inline-block rounded-md px-3 py-1 text-xs font-semibold uppercase tracking-wider text-white shadow-2xs ${detailStyle.strip}`}>
                      {selectedDetailOrder.number}
                    </span>
                  </div>
                  <div className="flex items-center justify-end gap-2 text-xs text-muted">
                    <span className="font-medium text-muted">Date</span>
                    <span className="font-semibold text-ink">
                      {selectedDetailOrder.created_at
                        ? new Date(selectedDetailOrder.created_at).toLocaleString("en-IN", {
                            year: "numeric",
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "N/A"}
                    </span>
                  </div>
                  <div className="flex items-center justify-end gap-2 text-xs">
                    <span className="font-medium text-muted">Status</span>
                    <StatusBadge status={selectedDetailOrder.status} />
                  </div>
                  <div className="flex items-center justify-end gap-2 text-xs">
                    <span className="font-medium text-muted">Payment Status</span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${detailPayMeta.pill}`}
                    >
                      {detailPayMeta.label}
                    </span>
                  </div>
                </div>
              </div>

              {/* Side-by-side 2 Boxes: CUSTOMER and COMPANY */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-line bg-bg/50 p-4 space-y-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    CUSTOMER
                  </span>
                  <h4 className="text-sm font-semibold text-ink">
                    {selectedDetailOrder.customer_name}
                  </h4>
                  {selectedDetailOrder.customer_phone ? (
                    <p className="text-xs text-muted flex items-center gap-1.5">
                      <Phone size={12} className="text-muted" />
                      <span>Phone: {selectedDetailOrder.customer_phone}</span>
                    </p>
                  ) : null}
                  {selectedDetailOrder.channel !== "counter" && selectedDetailOrder.address ? (
                    <div className="pt-1 text-xs text-muted space-y-1">
                      <p className="flex items-start gap-1 text-ink-2">
                        <MapPin size={12} className="text-accent shrink-0 mt-0.5" />
                        <span>
                          {selectedDetailOrder.address}
                          {selectedDetailOrder.landmark ? ` (Near ${selectedDetailOrder.landmark})` : ""}
                          {selectedDetailOrder.pincode ? ` - ${selectedDetailOrder.pincode}` : ""}
                        </span>
                      </p>
                      {selectedDetailOrder.live_location_url || (selectedDetailOrder.latitude && selectedDetailOrder.longitude) ? (
                        <a
                          href={
                            selectedDetailOrder.live_location_url ||
                            `https://www.google.com/maps?q=${selectedDetailOrder.latitude},${selectedDetailOrder.longitude}`
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline pt-0.5"
                        >
                          <Navigation size={11} />
                          <span>Live GPS Navigation Map</span>
                          <ExternalLink size={10} />
                        </a>
                      ) : null}
                    </div>
                  ) : selectedDetailOrder.channel === "counter" ? (
                    <p className="text-xs text-muted">Walk-in Customer · POS Counter Sale</p>
                  ) : null}
                </div>

                <div className="rounded-xl border border-line bg-bg/50 p-4 space-y-1 text-xs text-muted">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted block mb-1">
                    COMPANY
                  </span>
                  <h4 className="text-sm font-semibold text-ink">
                    {selectedDetailOrder.store_name || storeName}
                  </h4>
                  <p>Channel: {selectedDetailOrder.channel === "counter" ? "POS Counter Terminal" : `Online Store (${selectedDetailOrder.fulfillment})`}</p>
                  <p className="flex items-center gap-1.5 flex-wrap">
                    Payment: <span className="font-semibold text-ink">{(selectedDetailOrder.payment_method ?? "cash").replaceAll("_", " ").toUpperCase()}</span>
                    {selectedDetailOrder.upi_utr ? (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 text-[11px] font-mono font-semibold text-amber-800 border border-amber-300 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                        UTR: {selectedDetailOrder.upi_utr}
                      </span>
                    ) : null}
                  </p>
                </div>
              </div>

              {/* Product Items Table */}
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <tr>
                      <th className="py-3 px-4">Product Name</th>
                      <th className="py-3 px-4 text-right">Price</th>
                      <th className="py-3 px-4 text-center">Quantity</th>
                      <th className="py-3 px-4 text-right">Discount</th>
                      <th className="py-3 px-4 text-right">Tax %</th>
                      <th className="py-3 px-4 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {selectedDetailOrder.lines && selectedDetailOrder.lines.length > 0 ? (
                      selectedDetailOrder.lines.map((line, idx) => (
                        <tr key={idx} className="hover:bg-bg/40">
                          <td className="py-3 px-4 font-semibold text-ink">{line.name}</td>
                          <td className="num py-3 px-4 text-right font-medium text-ink-2">
                            {formatInr(line.unit_price_paise)}
                          </td>
                          <td className="num py-3 px-4 text-center font-medium text-ink-2">
                            {line.qty} {line.qty === 1 ? "pc" : "pcs"}
                          </td>
                          <td className="num py-3 px-4 text-right text-muted">{formatInr(0)}</td>
                          <td className="num py-3 px-4 text-right text-muted">5.00%</td>
                          <td className="num py-3 px-4 text-right font-semibold text-ink">
                            {formatInr(line.total_paise)}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td className="py-3 px-4 font-semibold text-ink">
                          {selectedDetailOrder.lines_summary || "Order Items"}
                        </td>
                        <td className="num py-3 px-4 text-right font-medium text-ink-2">
                          {formatInr(selectedDetailOrder.subtotal_paise ?? selectedDetailOrder.total_paise)}
                        </td>
                        <td className="num py-3 px-4 text-center font-medium text-ink-2">
                          {selectedDetailOrder.items_count ?? 1}
                        </td>
                        <td className="num py-3 px-4 text-right text-muted">
                          {formatInr(selectedDetailOrder.discount_paise ?? 0)}
                        </td>
                        <td className="num py-3 px-4 text-right text-muted">
                          {formatInr((selectedDetailOrder.cgst_paise ?? 0) + (selectedDetailOrder.sgst_paise ?? 0))}
                        </td>
                        <td className="num py-3 px-4 text-right font-semibold text-ink">
                          {formatInr(selectedDetailOrder.total_paise)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Bottom Financial Summary */}
              <div className="flex flex-col sm:flex-row items-start justify-between gap-6 pt-2">
                <div className="flex-1 space-y-2">
                  {selectedDetailOrder.order_notes ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                      <span className="font-semibold block mb-0.5">Special Instructions / Notes:</span>
                      <p>{selectedDetailOrder.order_notes}</p>
                    </div>
                  ) : null}
                  {selectedDetailOrder.pickup_qr ? (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs text-indigo-900 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-indigo-200">
                      <span className="font-semibold block mb-0.5">Pickup Verification Code:</span>
                      <span className="font-mono font-semibold tracking-wider">{selectedDetailOrder.pickup_qr}</span>
                    </div>
                  ) : null}
                </div>

                <div className="w-full sm:w-72 space-y-2 text-xs">
                  <div className="flex justify-between text-muted">
                    <span>Subtotal:</span>
                    <span className="num font-semibold text-ink">
                      {formatInr(selectedDetailOrder.subtotal_paise ?? selectedDetailOrder.total_paise)}
                    </span>
                  </div>
                  {((selectedDetailOrder.cgst_paise ?? 0) + (selectedDetailOrder.sgst_paise ?? 0)) > 0 ? (
                    <div className="flex justify-between text-muted">
                      <span>Order Tax:</span>
                      <span className="num font-semibold text-ink">
                        {formatInr((selectedDetailOrder.cgst_paise ?? 0) + (selectedDetailOrder.sgst_paise ?? 0))}
                      </span>
                    </div>
                  ) : null}
                  {(selectedDetailOrder.delivery_fee_paise ?? 0) > 0 ? (
                    <div className="flex justify-between text-muted">
                      <span>Delivery / Shipping:</span>
                      <span className="num font-semibold text-ink">
                        {formatInr(selectedDetailOrder.delivery_fee_paise ?? 0)}
                      </span>
                    </div>
                  ) : null}
                  {(selectedDetailOrder.discount_paise ?? 0) > 0 ? (
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                      <span>Discount:</span>
                      <span className="num font-semibold">
                        -{formatInr(selectedDetailOrder.discount_paise ?? 0)}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex justify-between border-t border-line pt-2 text-sm font-semibold text-ink">
                    <span>Total:</span>
                    <span className="num text-base font-semibold text-ink">
                      {formatInr(selectedDetailOrder.total_paise)}
                    </span>
                  </div>
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400 pt-1 font-semibold">
                    <span>Paid:</span>
                    <span className="num font-semibold">
                      {formatInr(selectedDetailOrder.paid_paise ?? selectedDetailOrder.total_paise)}
                    </span>
                  </div>
                  {(selectedDetailOrder.due_paise ?? 0) > 0 ? (
                    <div className="flex justify-between text-rose-600 dark:text-rose-400 font-semibold">
                      <span>Due:</span>
                      <span className="num font-semibold">
                        {formatInr(selectedDetailOrder.due_paise ?? 0)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex justify-between text-muted">
                      <span>Due:</span>
                      <span className="num font-medium">₹0.00</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })() : null}
      </Modal>

      <RoutingDecisionModal
        open={Boolean(routingLogOrder)}
        onClose={() => setRoutingLogOrder(null)}
        order={routingLogOrder}
        canReassign={Boolean(
          routingLogOrder &&
            routingLogOrder.channel !== "counter" &&
            !["cancelled", "rejected", "voided", "delivered", "picked_up", "completed"].includes(
              (routingLogOrder.status || "").toLowerCase(),
            ),
        )}
        onRequestReassign={() => {
          if (routingLogOrder) setReassignOrder(routingLogOrder);
        }}
      />

      <ReassignLocationModal
        open={Boolean(reassignOrder)}
        onClose={() => setReassignOrder(null)}
        order={reassignOrder}
        onReassigned={async () => {
          await load();
        }}
      />

      <CancelOrderModal
        target={cancelTarget}
        busy={cancelBusy}
        onClose={() => setCancelTarget(null)}
        onConfirm={confirmCancelOrder}
      />

      <Modal
        open={Boolean(inspectTarget)}
        onClose={() => {
          if (returnBusyId !== inspectTarget?.id) setInspectTarget(null);
        }}
        title={inspectTarget ? `Inspect & Refund ${inspectTarget.rma_number}` : "Inspect & Refund"}
        eyebrow="RETURN INSPECTION"
        description={
          inspectTarget
            ? `Order #${inspectTarget.order_number} · Allocate returned units to Saleable stock or Damaged bucket`
            : undefined
        }
        icon={<RotateCcw size={16} />}
        tone="warning"
        size="lg"
      >
        {inspectTarget ? (
          <form onSubmit={(e) => void handleSubmitInspectRefund(e)} className="space-y-4">
            <div className="max-h-60 overflow-y-auto space-y-2.5 pr-1">
              {(inspectTarget.lines ?? []).map((ln) => {
                const val = inspectQtys[ln.id] ?? { restock: String(ln.qty_requested), damaged: "0" };
                return (
                  <div key={ln.id} className="rounded-xl border border-line bg-bg/50 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-ink">
                      <span>{ln.name_snapshot}</span>
                      <span className="text-muted">Requested: {ln.qty_requested}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Restock (Saleable Qty)
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={val.restock}
                          onChange={(e) =>
                            setInspectQtys((cur) => ({
                              ...cur,
                              [ln.id]: { ...val, restock: e.target.value },
                            }))
                          }
                          className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink"
                        />
                      </label>
                      <label className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        Damaged / Write-off Qty
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={val.damaged}
                          onChange={(e) =>
                            setInspectQtys((cur) => ({
                              ...cur,
                              [ln.id]: { ...val, damaged: e.target.value },
                            }))
                          }
                          className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-ink">
                Refund Method
                <select
                  value={inspectRefundMethod}
                  onChange={(e) =>
                    setInspectRefundMethod(
                      e.target.value as "original_gateway" | "upi" | "cash" | "bank_transfer",
                    )
                  }
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink"
                >
                  <option value="original_gateway">Original Online Gateway (Auto Refund)</option>
                  <option value="upi">Manual UPI Payout</option>
                  <option value="bank_transfer">Bank Transfer / NEFT</option>
                  <option value="cash">Cash Counter Refund</option>
                </select>
              </label>

              <label className="text-xs font-semibold text-ink">
                Refund Amount (₹)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={inspectRefundAmountRupees}
                  onChange={(e) => setInspectRefundAmountRupees(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-ink">
                UTR / Refund Reference (Optional)
                <input
                  type="text"
                  value={inspectRefundRef}
                  onChange={(e) => setInspectRefundRef(e.target.value)}
                  placeholder="e.g. RFD_982134"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
                />
              </label>
              <label className="text-xs font-semibold text-ink">
                Inspection Notes
                <input
                  type="text"
                  value={inspectNotes}
                  onChange={(e) => setInspectNotes(e.target.value)}
                  placeholder="Seal intact / damaged pack..."
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <Button type="button" variant="secondary" size="sm" onClick={() => setInspectTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={returnBusyId === inspectTarget.id}>
                {returnBusyId === inspectTarget.id ? "Processing..." : "Finalize Restock & Refund"}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(deliveryOtpTarget)}
        onClose={() => {
          if (deliveryOtpSubmitting) return;
          setDeliveryOtpTarget(null);
          setDeliveryOtpCode("");
        }}
        title="Confirm Customer Delivery OTP"
        eyebrow="DELIVERY VERIFICATION"
        icon={<CheckCircle2 size={16} />}
        tone="success"
        description={
          deliveryOtpTarget?.number
            ? `Enter the delivery verification OTP provided by the customer for order ${deliveryOtpTarget.number}.`
            : "Enter the delivery verification OTP provided by the customer to mark this order delivered."
        }
        size="sm"
      >
        <form onSubmit={(e) => void confirmDeliveryOtp(e)} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-ink">Customer Delivery OTP</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              value={deliveryOtpCode}
              onChange={(e) => setDeliveryOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="Enter delivery OTP code"
              className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-center font-mono text-base font-semibold tracking-widest text-ink outline-none focus:border-accent"
            />
          </label>
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={deliveryOtpSubmitting}
              onClick={() => {
                setDeliveryOtpTarget(null);
                setDeliveryOtpCode("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={deliveryOtpSubmitting || deliveryOtpCode.trim().length === 0}
            >
              {deliveryOtpSubmitting ? "Verifying..." : "Verify & Deliver"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
