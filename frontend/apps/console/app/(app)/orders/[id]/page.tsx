"use client";

import { Button, DatePicker, Modal, getStatusStyle, notify, type StatusColorKey } from "@selfx/ui";
import { formatDateTimeIST, formatInr, formatTimeIST, parseServerDate } from "@selfx/types";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Ban,
  Bike,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  ListChecks,
  Mail,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PackageCheck,
  Phone,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  Route,
  ShieldCheck,
  Store,
  Truck,
  User,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CancelOrderModal } from "../../../../components/cancel-order-modal";
import { PinMap, readPin } from "../../../../components/pin-map";
import {
  ReassignLocationModal,
  RoutingDecisionModal,
  getRoutingSummary,
  type RoutingDecisionLog,
} from "../../../../components/routing-decision-modal";
import { useRealtimeTopic } from "../../../lib/use-realtime-sse";
import { useSmartPoll } from "../../../lib/use-smart-poll";

type OrderLine = {
  id: string;
  store_item_id?: string | null;
  name: string;
  sku?: string | null;
  qty: number;
  unit_price_paise: number;
  total_paise: number;
  gst_bps?: number;
  hsn?: string | null;
  image_url?: string | null;
  department_id?: string | null;
  department_name?: string | null;
  counter_name?: string | null;
  department_code?: string | null;
};

type RiderOption = {
  id: string;
  display_name: string;
  vehicle?: string | null;
  vehicle_type?: string | null;
  vehicle_number?: string | null;
  driver_vehicle_type?: string | null;
  driver_vehicle_number?: string | null;
};

type DriverDirectoryRow = {
  id: string;
  name?: string;
  phone?: string;
  vehicle?: string | null;
  vehicle_type?: string | null;
  vehicle_number?: string | null;
  driver_vehicle_type?: string | null;
  driver_vehicle_number?: string | null;
};

type OrderReturnLine = {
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

type OrderReturnSummary = {
  id: string;
  rma_number: string;
  order_id: string;
  order_number?: string | null;
  status: string;
  request_type?: string | null;
  reason_code: string;
  customer_notes?: string | null;
  review_notes?: string | null;
  evidence_urls?: string[] | string | null;
  refund_method?: string | null;
  refund_status?: string | null;
  refund_amount_paise: number;
  refund_reference?: string | null;
  created_at?: string | null;
  reviewed_at?: string | null;
  inspected_at?: string | null;
  refunded_at?: string | null;
  lines?: OrderReturnLine[];
};

type MaskedCallLog = {
  id: string;
  provider?: string | null;
  direction?: string | null;
  caller_role?: string | null;
  callee_role?: string | null;
  status?: string | null;
  duration_seconds?: number | null;
  started_at?: string | null;
  ended_at?: string | null;
  created_at?: string | null;
};

type OrderDetail = {
  id: string;
  number: string;
  receipt_number?: string | null;
  token_number?: number | null;
  token_display?: string | null;
  status: string;
  packing_status?: string | null;
  channel?: string | null;
  fulfillment?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_email?: string | null;
  customer_auth_mode?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  payment_submethod?: string | null;
  upi_utr?: string | null;
  subtotal_paise: number;
  discount_paise?: number;
  delivery_fee_paise?: number;
  cgst_paise?: number;
  sgst_paise?: number;
  is_split_order?: boolean;
  fulfillments?: Array<{
    id: string;
    fulfillment_number?: string | null;
    leg_index?: number;
    store_id: string;
    store_name?: string | null;
    store_code?: string | null;
    status: string;
    packing_status?: string | null;
    subtotal_paise?: number;
  }>;
  igst_paise?: number;
  round_off_paise?: number;
  total_paise: number;
  sale_id?: string | null;
  eway_bill_no?: string | null;
  eway_bill_valid_until?: string | null;
  eway_bill_threshold_paise?: number | null;
  transporter_id?: string | null;
  transporter_name?: string | null;
  transport_mode?: string | null;
  approx_distance_km?: number | null;
  store_id?: string | null;
  allocated_store_id?: string | null;
  allocated_store_name?: string | null;
  routing_decision_log?: RoutingDecisionLog | string | null;
  pickup_qr?: string | null;
  order_notes?: string | null;
  delivery_status?: string | null;
  delivery_staff_id?: string | null;
  delivery_staff_name?: string | null;
  delivery_staff_phone?: string | null;
  delivery_staff_vehicle?: string | null;
  delivery_staff_vehicle_type?: string | null;
  delivery_staff_vehicle_number?: string | null;
  delivery_driver?: {
    name?: string | null;
    phone?: string | null;
    vehicle?: string | null;
    vehicle_type?: string | null;
    vehicle_number?: string | null;
  } | null;
  has_delivery_otp?: boolean;
  otp_required?: boolean | null;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  landmark?: string | null;
  delivery_slot?: string | null;
  delivery_promise_mode?: string | null;
  estimated_delivery_start_date?: string | null;
  estimated_delivery_date?: string | null;
  estimated_delivery_label?: string | null;
  estimated_delivery_note?: string | null;
  estimated_delivery_updated_at?: string | null;
  coupon_code?: string | null;
  address_snapshot?: Record<string, unknown> | null;
  latitude?: number | null;
  longitude?: number | null;
  live_location_url?: string | null;
  cancel_reason?: string | null;
  cancel_comments?: string | null;
  cancelled_at?: string | null;
  refund_method?: string | null;
  refunded_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  lines: OrderLine[];
  returns?: OrderReturnSummary[];
  store?: {
    name?: string | null;
    city?: string | null;
    address_line?: string | null;
    phone?: string | null;
    email?: string | null;
    gstin?: string | null;
    eway_bill_threshold_paise?: number | null;
  } | null;
};

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  return formatDateTimeIST(iso, { fallback: iso });
}

function formatTimeShort(iso?: string | null): string {
  if (!iso) return "";
  return formatTimeIST(iso, { fallback: "" });
}

function formatDurationMinutes(startIso?: string | null, endIso?: string | null): string {
  if (!startIso) return "—";
  const start = parseServerDate(startIso)?.getTime() ?? NaN;
  const end = endIso ? (parseServerDate(endIso)?.getTime() ?? NaN) : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return "—";
  const mins = Math.max(1, Math.round((end - start) / 60000));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h ${rem}m`;
}

const ORDER_ACCENT_BY_COLOR: Record<
  StatusColorKey,
  {
    tokenTile: string;
    kpiText: string;
    stepCurrent: string;
    stepDone: string;
    stepLine: string;
  }
> = {
  amber: {
    tokenTile: "bg-amber-500 text-white",
    kpiText: "text-amber-600 dark:text-amber-400",
    stepCurrent: "border-amber-500 bg-amber-500 text-white shadow-xs ring-4 ring-amber-500/20",
    stepDone: "border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
    stepLine: "bg-amber-500",
  },
  blue: {
    tokenTile: "bg-blue-600 text-white",
    kpiText: "text-blue-600 dark:text-blue-400",
    stepCurrent: "border-blue-600 bg-blue-600 text-white shadow-xs ring-4 ring-blue-500/20",
    stepDone: "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300",
    stepLine: "bg-blue-500",
  },
  indigo: {
    tokenTile: "bg-indigo-600 text-white",
    kpiText: "text-indigo-600 dark:text-indigo-400",
    stepCurrent: "border-indigo-600 bg-indigo-600 text-white shadow-xs ring-4 ring-indigo-500/20",
    stepDone: "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
    stepLine: "bg-indigo-500",
  },
  violet: {
    tokenTile: "bg-violet-600 text-white",
    kpiText: "text-violet-600 dark:text-violet-400",
    stepCurrent: "border-violet-600 bg-violet-600 text-white shadow-xs ring-4 ring-violet-500/20",
    stepDone: "border-violet-500 bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
    stepLine: "bg-violet-500",
  },
  sky: {
    tokenTile: "bg-sky-500 text-white",
    kpiText: "text-sky-600 dark:text-sky-400",
    stepCurrent: "border-sky-500 bg-sky-500 text-white shadow-xs ring-4 ring-sky-500/20",
    stepDone: "border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
    stepLine: "bg-sky-500",
  },
  teal: {
    tokenTile: "bg-teal-600 text-white",
    kpiText: "text-teal-600 dark:text-teal-400",
    stepCurrent: "border-teal-600 bg-teal-600 text-white shadow-xs ring-4 ring-teal-500/20",
    stepDone: "border-teal-500 bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300",
    stepLine: "bg-teal-500",
  },
  emerald: {
    tokenTile: "bg-emerald-600 text-white",
    kpiText: "text-emerald-600 dark:text-emerald-400",
    stepCurrent: "border-emerald-600 bg-emerald-600 text-white shadow-xs ring-4 ring-emerald-500/20",
    stepDone: "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    stepLine: "bg-emerald-500",
  },
  rose: {
    tokenTile: "bg-rose-600 text-white",
    kpiText: "text-rose-600 dark:text-rose-400",
    stepCurrent: "border-rose-600 bg-rose-600 text-white shadow-xs ring-4 ring-rose-500/20",
    stepDone: "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
    stepLine: "bg-rose-500",
  },
  slate: {
    tokenTile: "bg-slate-600 text-white",
    kpiText: "text-slate-600 dark:text-slate-300",
    stepCurrent: "border-slate-600 bg-slate-600 text-white shadow-xs ring-4 ring-slate-500/20",
    stepDone: "border-slate-500 bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200",
    stepLine: "bg-slate-500",
  },
};

function statusPillMeta(status: string): { label: string; cls: string } {
  const s = (status || "").toLowerCase();
  const def = getStatusStyle(s);
  return {
    label: s === "placed" ? "Pending" : s === "accepted" ? "Confirmed" : def.label,
    cls: def.pill,
  };
}

function paymentStatusMeta(status?: string | null): { label: string; cls: string } {
  const s = (status || "unpaid").toLowerCase();
  const def = getStatusStyle(s === "captured" ? "paid" : s);
  return {
    label: s === "paid" || s === "captured" ? "Paid" : s === "refunded" ? "Refunded" : "Payment Pending",
    cls: def.pill,
  };
}

function parseReturnEvidence(raw?: string[] | string | null): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((u) => String(u).trim()).filter(Boolean);
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map((u) => String(u).trim()).filter(Boolean);
    } catch {
      if (trimmed.startsWith("http") || trimmed.startsWith("/") || trimmed.startsWith("data:")) {
        return [trimmed];
      }
    }
  }
  return [];
}

function returnStatusBadgeMeta(status?: string | null): { label: string; cls: string } {
  const s = (status || "").toLowerCase();
  if (s === "requested" || s === "pending") {
    return {
      label: "Pending Review",
      cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200",
    };
  }
  if (s === "approved" || s === "inspected") {
    return {
      label: s === "inspected" ? "Inspected" : "Approved",
      cls: "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-200",
    };
  }
  if (s === "refunded" || s === "closed" || s === "completed" || s === "replaced") {
    return {
      label: s === "replaced" ? "Replaced" : "Refunded",
      cls: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200",
    };
  }
  if (s === "rejected" || s === "cancelled") {
    return {
      label: s === "cancelled" ? "Cancelled" : "Rejected",
      cls: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200",
    };
  }
  return {
    label: s ? s.replaceAll("_", " ") : "Unknown",
    cls: "border-line bg-bg text-muted",
  };
}

function returnRequestTypeLabel(type?: string | null): string {
  const key = (type || "return_refund").toLowerCase();
  if (key === "refund_only") return "Refund Only";
  if (key === "replacement") return "Replacement";
  return "Return & Refund";
}

function formatReturnMethodLabel(method?: string | null): string {
  const key = (method || "").toLowerCase();
  if (key === "original_gateway") return "Original Payment Gateway";
  if (key === "store_credit_khata" || key === "store_credit") {
    return "Store Credit";
  }
  if (key === "upi") return "Manual UPI";
  if (key === "bank_transfer") return "Bank Transfer";
  if (key === "cash") return "Cash";
  return key ? key.replaceAll("_", " ") : "—";
}

function formatCallDirectionLabel(log: MaskedCallLog): string {
  const caller = String(log.caller_role || "").toLowerCase();
  const callee = String(log.callee_role || "").toLowerCase();
  if (caller === "driver" || callee === "customer") return "Driver → Customer";
  if (caller === "customer" || callee === "driver") return "Customer → Driver";
  const dir = String(log.direction || "").toLowerCase();
  if (dir.includes("driver_to_customer") || dir === "outbound_driver") return "Driver → Customer";
  if (dir.includes("customer_to_driver") || dir === "inbound_customer" || dir === "inbound") return "Customer → Driver";
  return "Masked Call";
}

function formatCallDuration(seconds?: number | null): string {
  const sec = Number(seconds ?? 0);
  if (!Number.isFinite(sec) || sec <= 0) return "—";
  if (sec < 60) return `${Math.round(sec)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function callStatusPill(status?: string | null): { label: string; cls: string } {
  const key = String(status || "initiated").toLowerCase();
  if (key === "completed" || key === "answered") {
    return {
      label: key === "answered" ? "Answered" : "Completed",
      cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300",
    };
  }
  if (key === "in_progress" || key === "ringing" || key === "bridging" || key === "initiated" || key === "queued") {
    return {
      label: key.replaceAll("_", " "),
      cls: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300",
    };
  }
  if (key === "failed" || key === "busy" || key === "no_answer" || key === "canceled" || key === "cancelled") {
    return {
      label: key.replaceAll("_", " "),
      cls: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300",
    };
  }
  return {
    label: key.replaceAll("_", " "),
    cls: "border-line bg-bg text-muted",
  };
}

function isCodOrderPayment(method?: string | null): boolean {
  const m = (method || "").toLowerCase();
  return m === "cod" || m === "cash" || m === "pay_at_store" || m === "cash_on_delivery";
}

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const orderId = params?.id ?? "";

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [riders, setRiders] = useState<RiderOption[]>([]);
  const [driverDirectory, setDriverDirectory] = useState<DriverDirectoryRow[]>([]);
  const [selectedRiderId, setSelectedRiderId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [routingModalOpen, setRoutingModalOpen] = useState(false);
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [pendingTransitionTarget, setPendingTransitionTarget] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<"receipt" | "pickslip">("receipt");
  const [estDateInput, setEstDateInput] = useState("");
  const [estNoteInput, setEstNoteInput] = useState("");
  const [estNotifyCustomer, setEstNotifyCustomer] = useState(true);
  const [savingEstDate, setSavingEstDate] = useState(false);

  // Order Returns & Refunds state
  const [fallbackReturns, setFallbackReturns] = useState<OrderReturnSummary[]>([]);
  const [callLogs, setCallLogs] = useState<MaskedCallLog[]>([]);
  const [returnBusyId, setReturnBusyId] = useState<string | null>(null);
  const [rejectModalTarget, setRejectModalTarget] = useState<OrderReturnSummary | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState("");
  const [inspectModalTarget, setInspectModalTarget] = useState<OrderReturnSummary | null>(null);
  const [inspectLineQtys, setInspectLineQtys] = useState<Record<string, { restock: string; damaged: string }>>({});
  const [inspectRefundMethod, setInspectRefundMethod] = useState<
    "original_gateway" | "upi" | "bank_transfer" | "cash"
  >("original_gateway");
  const [inspectRefundRef, setInspectRefundRef] = useState("");
  const [inspectNotes, setInspectNotes] = useState("");
  const [inspectAmountRupees, setInspectAmountRupees] = useState("");
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

  // B2B / High-Value E-Way Bill Modal state
  const [ewbModalOpen, setEwbModalOpen] = useState(false);
  const [ewbNo, setEwbNo] = useState("");
  const [ewbValidUntil, setEwbValidUntil] = useState("");
  const [ewbTransporterId, setEwbTransporterId] = useState("");
  const [ewbTransporterName, setEwbTransporterName] = useState("");
  const [ewbMode, setEwbMode] = useState("road");
  const [ewbDistanceKm, setEwbDistanceKm] = useState("");
  const [savingEwb, setSavingEwb] = useState(false);

  const loadOrder = useCallback(async (silent = false, signal?: AbortSignal) => {
    if (!orderId) return;
    if (!silent) setLoading(true);
    try {
      const [orderRes, ridersRes, driversRes, returnsRes, callLogsRes] = await Promise.all([
        fetch(`/api/v1/orders/${encodeURIComponent(orderId)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal,
        }),
        fetch("/api/v1/delivery/orders?fulfillment=all", {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal,
        }).catch(() => null),
        fetch("/api/v1/delivery/drivers", {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal,
        }).catch(() => null),
        fetch(`/api/v1/order-returns?order_id=${encodeURIComponent(orderId)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal,
        }).catch(() => null),
        fetch(`/api/v1/orders/${encodeURIComponent(orderId)}/call-logs`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal,
        }).catch(() => null),
      ]);

      if (orderRes.ok) {
        const body = (await orderRes.json()) as { data?: OrderDetail };
        if (body.data) {
          setOrder(body.data);
          if (!silent) {
            setSelectedRiderId(body.data.delivery_staff_id ?? "");
            setEstDateInput(body.data.estimated_delivery_date ?? "");
            setEstNoteInput(body.data.estimated_delivery_note ?? "");
          }
        }
      }

      if (returnsRes && returnsRes.ok) {
        const retBody = (await returnsRes.json().catch(() => null)) as {
          data?: OrderReturnSummary[] | { items?: OrderReturnSummary[]; returns?: OrderReturnSummary[] };
        } | null;
        const rows = Array.isArray(retBody?.data)
          ? retBody.data
          : Array.isArray(retBody?.data?.items)
            ? retBody.data.items
            : Array.isArray(retBody?.data?.returns)
              ? retBody.data.returns
              : [];
        setFallbackReturns(rows);
      }

      if (ridersRes && ridersRes.ok) {
        const rBody = (await ridersRes.json()) as {
          data?: { available_riders?: RiderOption[] };
        };
        setRiders(rBody.data?.available_riders ?? []);
      }

      if (driversRes && driversRes.ok) {
        const dBody = (await driversRes.json()) as {
          data?: { drivers?: DriverDirectoryRow[] };
        };
        setDriverDirectory(dBody.data?.drivers ?? []);
      }

      if (callLogsRes && callLogsRes.ok) {
        const cBody = (await callLogsRes.json().catch(() => null)) as {
          data?: MaskedCallLog[] | { logs?: MaskedCallLog[]; call_logs?: MaskedCallLog[]; items?: MaskedCallLog[] };
        } | null;
        const rows = Array.isArray(cBody?.data)
          ? cBody.data
          : Array.isArray(cBody?.data?.logs)
            ? cBody.data.logs
            : Array.isArray(cBody?.data?.call_logs)
              ? cBody.data.call_logs
              : Array.isArray(cBody?.data?.items)
                ? cBody.data.items
                : [];
        setCallLogs(rows);
      } else if (callLogsRes && callLogsRes.status === 404) {
        setCallLogs([]);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void loadOrder(false);
  }, [loadOrder]);

  // 10-second live auto-refresh polling (paused while mutating or editing modals)
  const orderLiveRefreshEnabled =
    Boolean(orderId) &&
    !busy &&
    !cancelModalOpen &&
    !routingModalOpen &&
    !reassignModalOpen &&
    !otpModalOpen &&
    !savingEstDate &&
    !rejectModalTarget &&
    !inspectModalTarget &&
    !returnBusyId;

  useSmartPoll(
    async (signal) => {
      await loadOrder(true, signal);
    },
    10_000,
    {
      immediate: false,
      enabled: orderLiveRefreshEnabled,
    },
  );

  useRealtimeTopic(
    ["order.created", "order.updated", "delivery.updated"],
    (event) => {
      const eventOrderId = String(event.data?.order_id ?? event.data?.id ?? "");
      if (eventOrderId && orderId && eventOrderId !== orderId) return;
      void loadOrder(true);
    },
    {
      enabled: orderLiveRefreshEnabled,
      debounceMs: 250,
    },
  );

  const orderReturns = useMemo<OrderReturnSummary[]>(() => {
    if (Array.isArray(order?.returns) && order.returns.length > 0) {
      return order.returns;
    }
    return fallbackReturns;
  }, [order?.returns, fallbackReturns]);

  async function handleApproveReturn(rma: OrderReturnSummary) {
    setReturnBusyId(rma.id);
    try {
      const res = await fetch(`/api/v1/order-returns/${encodeURIComponent(rma.id)}/review`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({ action: "approve" }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        notify.error(body?.error?.message ?? "Could not approve return request.");
        return;
      }
      notify.success(`${rma.rma_number} approved. Ready for inspection & refund.`);
      await loadOrder(true);
    } finally {
      setReturnBusyId(null);
    }
  }

  async function handleConfirmRejectReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!rejectModalTarget) return;
    if (!rejectReasonInput.trim()) {
      notify.warning("Enter a rejection reason — customers will see this in their order history.");
      return;
    }
    setReturnBusyId(rejectModalTarget.id);
    try {
      const res = await fetch(`/api/v1/order-returns/${encodeURIComponent(rejectModalTarget.id)}/review`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          action: "reject",
          review_notes: rejectReasonInput.trim(),
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        notify.error(body?.error?.message ?? "Could not reject return request.");
        return;
      }
      notify.success(`${rejectModalTarget.rma_number} rejected.`);
      setRejectModalTarget(null);
      setRejectReasonInput("");
      await loadOrder(true);
    } finally {
      setReturnBusyId(null);
    }
  }

  function openInspectReturnModal(rma: OrderReturnSummary) {
    setInspectModalTarget(rma);
    const reqType = (rma.request_type || "return_refund").toLowerCase();
    const map: Record<string, { restock: string; damaged: string }> = {};
    for (const ln of rma.lines ?? []) {
      map[ln.id] =
        reqType === "refund_only"
          ? { restock: "0", damaged: "0" }
          : { restock: String(Number(ln.qty_approved ?? ln.qty_requested ?? 0)), damaged: "0" };
    }
    setInspectLineQtys(map);
    const cod = isCodOrderPayment(order?.payment_method);
    const rawMethod = (rma.refund_method || "").toLowerCase();
    if (rawMethod === "original_gateway" && !cod) {
      setInspectRefundMethod("original_gateway");
    } else if (rawMethod === "upi" || rawMethod === "bank_transfer" || rawMethod === "cash") {
      setInspectRefundMethod(rawMethod);
    } else {
      setInspectRefundMethod(cod ? "upi" : "original_gateway");
    }
    setInspectAmountRupees(((rma.refund_amount_paise || 0) / 100).toFixed(2));
    setInspectRefundRef(rma.refund_reference || "");
    setInspectNotes("");
  }

  async function handleInspectRefundSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!inspectModalTarget) return;
    setReturnBusyId(inspectModalTarget.id);
    try {
      const reqType = (inspectModalTarget.request_type || "return_refund").toLowerCase();
      const linesPayload = (inspectModalTarget.lines ?? []).map((ln) => {
        const q = inspectLineQtys[ln.id] ?? { restock: "0", damaged: "0" };
        const restock = Math.max(0, Number(q.restock) || 0);
        const damaged = Math.max(0, Number(q.damaged) || 0);
        return {
          line_id: ln.id,
          qty_restocked: restock,
          qty_damaged: damaged,
          disposition: damaged > 0 && restock <= 0 ? "damaged" : "saleable",
        };
      });
      const amountPaise =
        reqType === "replacement"
          ? 0
          : Math.max(0, Math.round((parseFloat(inspectAmountRupees) || 0) * 100));

      const postInspect = async (methodToSend: typeof inspectRefundMethod | "none") =>
        fetch(`/api/v1/order-returns/${encodeURIComponent(inspectModalTarget.id)}/inspect-refund`, {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": readXsrfToken(),
          },
          body: JSON.stringify({
            refund_method: reqType === "replacement" ? "none" : methodToSend,
            refund_reference: inspectRefundRef.trim() || null,
            refund_amount_paise: amountPaise,
            notes: inspectNotes.trim() || null,
            lines: linesPayload,
          }),
        });

      const res = await postInspect(reqType === "replacement" ? "none" : inspectRefundMethod);

      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        notify.error(body?.error?.message ?? "Failed to finalize inspection & refund.");
        return;
      }
      notify.success(
        reqType === "replacement"
          ? `Replacement completed for ${inspectModalTarget.rma_number}.`
          : `Refund processed for ${inspectModalTarget.rma_number}. Inventory and credit notes updated.`,
      );
      setInspectModalTarget(null);
      await loadOrder(true);
    } finally {
      setReturnBusyId(null);
    }
  }

  const pin = useMemo(() => {
    if (!order) return null;
    const snapLat = typeof order.address_snapshot?.latitude === "number" ? order.address_snapshot.latitude : null;
    const snapLng = typeof order.address_snapshot?.longitude === "number" ? order.address_snapshot.longitude : null;
    return readPin(order.latitude ?? snapLat, order.longitude ?? snapLng, order.live_location_url);
  }, [order]);

  const mapsUrl = useMemo(() => {
    if (!order) return null;
    if (order.live_location_url) return order.live_location_url;
    if (pin) return `https://www.google.com/maps?q=${pin.lat},${pin.lng}`;
    const fullAddr = [order.address, order.landmark, order.city, order.pincode].filter(Boolean).join(", ");
    if (fullAddr) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}`;
    }
    return null;
  }, [order, pin]);

  const runTransition = async (to: string, otp?: string) => {
    if (!order || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/orders/${encodeURIComponent(order.id)}/transitions`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify(otp ? { to, otp } : { to }),
      });
      const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        notify.error(json?.error?.message || "Could not advance order status.");
        return;
      }
      setOtpModalOpen(false);
      setOtpInput("");
      setPendingTransitionTarget(null);
      notify.success(`Order moved to "${to.replace(/_/g, " ")}".`);
      await loadOrder();
    } catch {
      notify.error("Network error updating order status.");
    } finally {
      setBusy(false);
    }
  };

  const handleAssignRider = async () => {
    if (!order || !selectedRiderId || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/delivery/orders/${encodeURIComponent(order.id)}/assign`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({ staff_id: selectedRiderId }),
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { staff_name?: string };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        notify.error(json?.error?.message || "Could not assign delivery rider.");
        return;
      }
      notify.success(`Assigned rider: ${json?.data?.staff_name || "Updated"}.`);
      await loadOrder();
    } catch {
      notify.error("Network error assigning rider.");
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOrder = async (payload: { reason: string | null; comments: string | null; refund: boolean }) => {
    if (!order || busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/orders/${encodeURIComponent(order.id)}/cancel`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        notify.error(json?.error?.message || "Could not cancel this order.");
        return;
      }
      setCancelModalOpen(false);
      notify.success(payload.refund ? "Order cancelled and marked refunded." : "Order cancelled.");
      await loadOrder();
    } catch {
      notify.error("Network error cancelling order.");
    } finally {
      setBusy(false);
    }
  };

  const triggerPrint = (mode: "receipt" | "pickslip") => {
    setPrintMode(mode);
    window.setTimeout(() => window.print(), 60);
  };

  if (loading) {
    return (
      <div className="space-y-4 py-4">
        <div className="h-5 w-32 animate-pulse rounded bg-bg" />
        <div className="h-44 animate-pulse rounded-2xl border border-line bg-surface" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="h-72 animate-pulse rounded-2xl border border-line bg-surface lg:col-span-2" />
          <div className="h-72 animate-pulse rounded-2xl border border-line bg-surface" />
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-8 text-center space-y-3">
        <p className="text-base font-semibold text-ink">Order not found</p>
        <p className="text-[14px] text-muted">The requested order could not be loaded for this store.</p>
        <Link
          href="/orders"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[14px] font-semibold text-accent-ink"
        >
          <ArrowLeft size={14} />
          Back to orders
        </Link>
      </div>
    );
  }

  const stLower = (order.status || "").toLowerCase();
  const isCancelled = stLower === "cancelled" || stLower === "rejected" || stLower === "voided" || stLower === "expired";
  const isDeliveryFailed = stLower === "delivery_failed";
  const isCompleted = stLower === "delivered" || stLower === "picked_up" || stLower === "completed";
  const isPickup = order.fulfillment === "pickup";
  const isDelivery = order.fulfillment === "delivery";
  const isOnlineOrder = (order.channel || "").toLowerCase() !== "counter";
  const canReassignLocation = isOnlineOrder && !isCancelled && !isCompleted;
  const routingSummary = getRoutingSummary(order);
  const fulfilledByName =
    order.allocated_store_name ||
    routingSummary.locationName ||
    order.store?.name ||
    "Main Branch";
  const totalQty = order.lines.reduce((s, l) => s + Number(l.qty || 0), 0);
  const tokenNum =
    order.token_number ??
    order.token_display ??
    (order.number.match(/(\d+)$/)?.[1]?.slice(-3).replace(/^0+/, "") || "1");

  const statusStyle = getStatusStyle(order.status);
  const statusAccent = ORDER_ACCENT_BY_COLOR[statusStyle.color] ?? ORDER_ACCENT_BY_COLOR.slate;
  const statusMeta = statusPillMeta(order.status);
  const payMeta = paymentStatusMeta(order.payment_status);
  const fulfillmentLabel = (order.fulfillment || "counter").trim();
  const channelLabel = (order.channel || "online").trim();
  const showChannelBadge = channelLabel.toLowerCase() !== fulfillmentLabel.toLowerCase();

  // 5-Step Progress Computation (Image 10)
  const stepIndex = isCompleted
    ? 4
    : ["ready", "ready_for_pickup", "out_for_delivery", "arrived"].includes(stLower)
      ? 3
      : stLower === "packing" || order.packing_status === "packing"
        ? 2
        : ["accepted", "confirmed", "partner_assigned"].includes(stLower)
          ? 1
          : 0;

  const progressSteps = [
    { label: "Pending", time: formatTimeShort(order.created_at), icon: Clock },
    { label: "Confirmed", time: "", icon: CheckCircle2 },
    { label: "Preparing", time: "", icon: ClipboardList },
    { label: isPickup ? "Ready" : "Ready / Out", time: "", icon: isPickup ? BellIconFallback : Truck },
    { label: isPickup ? "Picked up" : "Delivered", time: "", icon: Check },
  ];

  // Next Action & Secondary Actions Computation (prevents 409 deadlock when rider is assigned;
  // CRIT-12: blocks accepting/packing unpaid awaiting_payment orders until online payment captures)
  const isAwaitingPayment = !isCancelled && !isCompleted && stLower === "awaiting_payment";
  let nextAction: { label: string; to: string; hint: string; needsOtp?: boolean } | null = null;
  let secondaryActions: { label: string; to: string }[] = [];
  if (!isCancelled && !isCompleted && !isAwaitingPayment) {
    if (stLower === "placed" || stLower === "pending") {
      nextAction = {
        label: "Accept order",
        to: "accepted",
        hint: "New order waiting for your review. Store Display will start preparing.",
      };
    } else if (stLower === "accepted" || stLower === "confirmed") {
      nextAction = {
        label: "Start packing",
        to: "packing",
        hint: "Move this order to active packing & preparation.",
      };
    } else if (stLower === "partner_assigned") {
      const alreadyPacked = order.packing_status === "completed";
      if (alreadyPacked) {
        nextAction = {
          label: "Out for delivery",
          to: "out_for_delivery",
          hint: "Rider is assigned and items are packed. Dispatch now or update packing stage below.",
        };
        secondaryActions = [
          { label: "Start packing", to: "packing" },
          { label: "Mark ready", to: "ready" },
        ];
      } else {
        nextAction = {
          label: "Mark ready for dispatch",
          to: "ready",
          hint: "Rider is assigned. Start packing, mark ready, or dispatch straight to Out for Delivery.",
        };
        secondaryActions = [
          { label: "Start packing", to: "packing" },
          { label: "Out for delivery", to: "out_for_delivery" },
        ];
      }
    } else if (stLower === "packing") {
      nextAction = {
        label: isPickup ? "Mark ready for pickup" : "Mark ready for dispatch",
        to: isPickup ? "ready_for_pickup" : "ready",
        hint: "Signal that all items are packed and ready.",
      };
    } else if (stLower === "ready" && isDelivery) {
      nextAction = {
        label: "Dispatch for delivery",
        to: "out_for_delivery",
        hint: "Mark order as out for delivery with rider.",
      };
    } else if (stLower === "delivery_failed") {
      nextAction = {
        label: "Re-dispatch (Back to Ready)",
        to: "ready",
        hint: "Previous delivery attempt failed. Re-queue to Ready, assign another rider, or cancel and refund.",
      };
    } else if (
      stLower === "ready_for_pickup" ||
      stLower === "out_for_delivery" ||
      stLower === "arrived" ||
      stLower === "ready"
    ) {
      const requiresOtp = isDelivery && order.otp_required !== false && Boolean(order.has_delivery_otp);
      nextAction = {
        label: isPickup ? "Confirm customer pickup" : "Mark delivered",
        to: isPickup ? "picked_up" : "delivered",
        hint: requiresOtp
          ? "Requires customer's 6-digit delivery OTP to complete handoff."
          : "Complete final order handoff.",
        needsOtp: requiresOtp,
      };
    }
  }

  // Resolve assigned rider's vehicle type & registration plate
  const matchedDriver =
    driverDirectory.find((d) => d.id === order.delivery_staff_id) ??
    riders.find((r) => r.id === order.delivery_staff_id);
  const assignedVehicleType = (
    order.delivery_staff_vehicle_type ||
    order.delivery_driver?.vehicle_type ||
    order.delivery_staff_vehicle ||
    order.delivery_driver?.vehicle ||
    matchedDriver?.vehicle_type ||
    matchedDriver?.driver_vehicle_type ||
    matchedDriver?.vehicle ||
    ""
  ).trim();
  const assignedVehicleNumber = (
    order.delivery_staff_vehicle_number ||
    order.delivery_driver?.vehicle_number ||
    matchedDriver?.vehicle_number ||
    matchedDriver?.driver_vehicle_number ||
    ""
  ).trim();

  const fullAddress = [order.address, order.landmark ? `Near ${order.landmark}` : null, order.city, order.pincode]
    .filter(Boolean)
    .join(", ");
  const rawPhoneDigits = (order.customer_phone || "").replace(/\D/g, "");
  const whatsappUrl =
    rawPhoneDigits.length >= 10
      ? `https://wa.me/${rawPhoneDigits.length === 10 ? `91${rawPhoneDigits}` : rawPhoneDigits}`
      : null;

  const initials = (order.customer_name || "C")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <>
      <div className="space-y-5 print:hidden">
        {/* Top Back Link */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/orders"
            className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-muted transition hover:text-ink"
          >
            <ArrowLeft size={14} />
            <span>Back to orders</span>
          </Link>

          <button
            type="button"
            onClick={() => void loadOrder()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[14px] font-semibold text-ink hover:bg-bg"
          >
            <RefreshCw size={12} />
            <span>Refresh</span>
          </button>
        </div>

        {/* HERO ORDER HEADER CARD (Image 10) */}
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className={`h-1.5 w-full ${statusStyle.strip}`} />

          {/* Title & Top Actions Row */}
          <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className={`flex shrink-0 flex-col items-center justify-center rounded-2xl px-3.5 py-2 shadow-xs ${statusAccent.tokenTile}`}>
                <span className="text-[14px] font-semibold uppercase tracking-widest opacity-85">Token</span>
                <span className="text-xl font-semibold leading-tight">{tokenNum}</span>
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-2 py-0.5 text-[13.5px] font-semibold capitalize text-ink">
                    {fulfillmentLabel}
                  </span>
                  {showChannelBadge ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-2 py-0.5 text-[13.5px] font-semibold capitalize text-muted">
                      {channelLabel}
                    </span>
                  ) : null}
                  {order.delivery_slot && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[13.5px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                      <Clock size={10} />
                      {order.delivery_slot}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-mono text-lg sm:text-xl font-semibold tracking-tight text-ink">
                    {order.number}
                  </h1>
                  <button
                    type="button"
                    disabled={!order.sale_id}
                    title={order.sale_id ? "File e-invoice" : "Turn on Enable B2B IRN e-Invoicing QR Code in Taxes & GST."}
                    onClick={() => {
                      if (!order.sale_id || !order.store_id) return;
                      void fetch(`/api/v1/stores/${order.store_id}/sales/${order.sale_id}/e-invoice/regenerate`, {
                        method: "POST",
                        credentials: "include",
                        headers: { Accept: "application/json", "X-XSRF-TOKEN": decodeURIComponent(document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "") },
                      }).then(async (res) => {
                        const body = await res.json().catch(() => null);
                        if (res.ok && body?.data?.irn) {
                          notify.success(`E-invoice filed. IRN: ${body.data.irn}`);
                        } else {
                          notify.error(body?.error?.message || "E-invoice was not filed. IRP credentials are not set.");
                        }
                      });
                    }}
                    className="h-8 rounded-lg border border-line px-2 text-[12px] font-semibold disabled:opacity-50"
                  >
                    File e-invoice
                  </button>
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[13.5px] font-semibold capitalize ${statusMeta.cls}`}>
                    <span className="size-1.5 rounded-full bg-current" />
                    {statusMeta.label}
                  </span>
                  <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[13.5px] font-semibold ${payMeta.cls}`}>
                    {payMeta.label}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[14px] text-muted">
                  <span className="inline-flex items-center gap-1">
                    <Clock size={12} />
                    {formatDateTime(order.created_at)}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={12} />
                    {fulfilledByName}
                  </span>
                  {isOnlineOrder && routingSummary.distanceLabel ? (
                    <button
                      type="button"
                      onClick={() => setRoutingModalOpen(true)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 font-mono text-[11.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
                    >
                      <Navigation size={10.5} />
                      <span>{routingSummary.distanceLabel}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Print & SDS Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => triggerPrint("receipt")}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13.5px] font-semibold text-ink hover:bg-bg"
              >
                <Printer size={14} />
                <span>Reprint receipt</span>
              </button>
              <button
                type="button"
                onClick={() => triggerPrint("pickslip")}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13.5px] font-semibold text-ink hover:bg-bg"
              >
                <Receipt size={14} />
                <span>Print Pick Slip</span>
              </button>
              {order.sale_id ? (
                <a
                  href={`/api/v1/sales/${encodeURIComponent(order.sale_id)}/invoice-pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13.5px] font-semibold text-ink hover:bg-bg"
                >
                  <FileText size={14} className="text-accent" />
                  <span>Tax Invoice PDF</span>
                </a>
              ) : null}
              {order.sale_id &&
              (order.total_paise >=
                (order.store?.eway_bill_threshold_paise ?? order.eway_bill_threshold_paise ?? 5000000) ||
                order.eway_bill_no) ? (
                <>
                  <a
                    href={`/api/v1/sales/${encodeURIComponent(order.sale_id)}/eway-bill.json`}
                    download
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-[13px] font-semibold text-indigo-800 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300"
                  >
                    <FileCode2 size={14} />
                    <span>Download NIC E-Way Bill JSON</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setEwbNo(order.eway_bill_no || "");
                      setEwbValidUntil(
                        order.eway_bill_valid_until
                          ? String(order.eway_bill_valid_until).slice(0, 10)
                          : "",
                      );
                      setEwbTransporterId(order.transporter_id || "");
                      setEwbTransporterName(order.transporter_name || "");
                      setEwbMode(order.transport_mode || "road");
                      setEwbDistanceKm(
                        order.approx_distance_km != null ? String(order.approx_distance_km) : "",
                      );
                      setEwbModalOpen(true);
                    }}
                    className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-[13px] font-semibold ${
                      order.eway_bill_no
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200"
                    }`}
                  >
                    <ShieldCheck size={14} />
                    <span>
                      {order.eway_bill_no
                        ? `EWB: ${order.eway_bill_no}`
                        : "E-Way Bill Required"}
                    </span>
                  </button>
                </>
              ) : null}
              <a
                href="/store-display"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13.5px] font-semibold text-accent hover:bg-accent-soft"
              >
                <span>Open in SDS</span>
                <ExternalLink size={13} />
              </a>
            </div>
          </div>

          {/* 4-Column KPI Row */}
          <div className="grid grid-cols-2 border-t border-line/80 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line/80 bg-bg/40">
            <div className="px-5 py-3">
              <p className="text-[14px] font-semibold uppercase tracking-wider text-muted">Total</p>
              <p className="mt-0.5 text-base font-semibold text-ink">{formatInr(order.total_paise)}</p>
              <p className="text-[13.5px] capitalize text-muted">
                {payMeta.label} · {(order.payment_method || "cash").replace(/_/g, " ")}
              </p>
            </div>
            <div className="px-5 py-3">
              <p className="text-[14px] font-semibold uppercase tracking-wider text-muted">Items</p>
              <p className="mt-0.5 text-base font-semibold text-ink">{totalQty}</p>
              <p className="text-[13.5px] text-muted">{order.lines.length} line items</p>
            </div>
            <div className="px-5 py-3">
              <p className="text-[14px] font-semibold uppercase tracking-wider text-muted">Customer</p>
              <p className="mt-0.5 truncate text-[14.5px] font-semibold text-ink">
                {order.customer_name || "Walk-in Customer"}
              </p>
              <p className="text-[13.5px] text-muted">{order.customer_phone || "Counter guest"}</p>
            </div>
            <div className="px-5 py-3">
              <p className="text-[14px] font-semibold uppercase tracking-wider text-muted">Time Taken</p>
              <p className={`mt-0.5 text-base font-semibold ${statusAccent.kpiText}`}>
                {formatDurationMinutes(order.created_at, isCompleted || isCancelled ? order.updated_at : null)}
              </p>
              <p className="text-[13.5px] text-muted">
                {isCompleted ? "Completed" : isCancelled ? "Cancelled" : "Still in progress"}
              </p>
            </div>
          </div>

          {/* Stepper OR Cancellation Banner */}
          <div className="border-t border-line/80 px-5 py-4">
            {isCancelled ? (
              <div className="flex flex-wrap items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200">
                <Ban size={18} className="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-[14px] font-semibold">
                    Order Cancelled {order.cancelled_at ? `· ${formatDateTime(order.cancelled_at)}` : ""}
                  </p>
                  {order.cancel_reason && (
                    <p className="text-[14px]">
                      <span className="font-semibold">Reason:</span> {order.cancel_reason}
                    </p>
                  )}
                  {order.cancel_comments && (
                    <p className="text-[14px] text-rose-700 dark:text-rose-300">{order.cancel_comments}</p>
                  )}
                  {order.refund_method && (
                    <p className="text-[13.5px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                      Refund: {order.refund_method.replace(/_/g, " ")}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-5 gap-2">
                {progressSteps.map((st, idx) => {
                  const done = idx <= stepIndex;
                  const current = idx === stepIndex;
                  const Icon = st.icon;
                  return (
                    <div key={st.label} className="relative flex flex-col items-center text-center">
                      {idx < progressSteps.length - 1 && (
                        <div
                          className={`absolute top-4 left-[56%] right-[-44%] h-[2px] ${
                            idx < stepIndex ? statusAccent.stepLine : "bg-line"
                          }`}
                        />
                      )}
                      <div
                        className={`relative z-10 flex size-8 items-center justify-center rounded-full border-2 transition ${
                          current
                            ? statusAccent.stepCurrent
                            : done
                              ? statusAccent.stepDone
                              : "border-line bg-surface text-muted"
                        }`}
                      >
                        <Icon size={14} />
                      </div>
                      <p className={`mt-1.5 text-[13.5px] font-semibold ${done ? "text-ink" : "text-muted"}`}>
                        {st.label}
                      </p>
                      {st.time && <p className="text-[14px] text-muted">{st.time}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* MAIN 2-COLUMN WORKSPACE (Image 10) */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 items-start">
          {/* LEFT COLUMN (2 cols): Order Items + Delivery Logistics */}
          <div className="space-y-5 lg:col-span-2">
            {/* Order Items Card */}
            <div className="rounded-2xl border border-line bg-surface shadow-2xs overflow-hidden">
              <div className="flex items-center justify-between border-b border-line/80 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Package size={16} className="text-accent" />
                  <h2 className="text-[14.5px] font-semibold text-ink">Order items</h2>
                </div>
                <span className="rounded-full bg-bg px-2.5 py-0.5 text-[14px] font-semibold text-muted">
                  {order.lines.length}
                </span>
              </div>

              <div className="divide-y divide-line/70 px-5">
                {order.lines.map((line) => (
                  <div key={line.id} className="flex items-center justify-between gap-3 py-3.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-bg overflow-visible">
                        {line.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={line.image_url}
                            alt={line.name}
                            className="h-full w-full rounded-xl object-cover"
                          />
                        ) : (
                          <Package size={18} className="text-muted" />
                        )}
                        <span className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-surface shadow-2xs">
                          {line.qty}
                        </span>
                      </div>

                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-[13.5px] font-semibold text-ink">{line.name}</p>
                        <div className="flex flex-wrap items-center gap-2 text-[13.5px] text-muted">
                          <span>
                            {line.qty} × {formatInr(line.unit_price_paise)}
                          </span>
                          {line.sku && <span className="font-mono">SKU: {line.sku}</span>}
                          {line.department_name && (
                            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[14px] font-semibold text-accent">
                              {line.department_name}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <p className="shrink-0 text-[13.5px] font-semibold text-ink">
                      {formatInr(line.total_paise)}
                    </p>
                  </div>
                ))}
              </div>

              {/* Financial Summary */}
              <div className="border-t border-line/80 bg-bg/35 px-5 py-4 space-y-1.5 text-[14px]">
                <div className="flex justify-between text-muted">
                  <span>Subtotal</span>
                  <span className="font-semibold text-ink">{formatInr(order.subtotal_paise)}</span>
                </div>
                {(order.discount_paise ?? 0) > 0 && (
                  <div className="flex justify-between text-emerald-700 font-semibold">
                    <span>Discount</span>
                    <span>-{formatInr(order.discount_paise ?? 0)}</span>
                  </div>
                )}
                {(order.delivery_fee_paise ?? 0) > 0 && (
                  <div className="flex justify-between text-muted">
                    <span>Delivery fee</span>
                    <span className="font-semibold text-ink">{formatInr(order.delivery_fee_paise ?? 0)}</span>
                  </div>
                )}
                {(order.cgst_paise ?? 0) > 0 && (
                  <div className="flex justify-between text-muted">
                    <span>CGST</span>
                    <span>{formatInr(order.cgst_paise ?? 0)}</span>
                  </div>
                )}
                {(order.sgst_paise ?? 0) > 0 && (
                  <div className="flex justify-between text-muted">
                    <span>SGST</span>
                    <span>{formatInr(order.sgst_paise ?? 0)}</span>
                  </div>
                )}
                {(order.igst_paise ?? 0) > 0 && (
                  <div className="flex justify-between text-muted">
                    <span>IGST</span>
                    <span>{formatInr(order.igst_paise ?? 0)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-line/80 pt-2.5 text-[14.5px] font-semibold text-ink">
                  <span>TOTAL</span>
                  <span className="text-base">{formatInr(order.total_paise)}</span>
                </div>

                {order.order_notes && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[14px] text-amber-900">
                    <span className="font-semibold">Customer Note:</span> {order.order_notes}
                  </div>
                )}
              </div>
            </div>

            {/* RETURNS & REFUNDS SECTION CARD */}
            {(orderReturns.length > 0 || isCompleted) && (
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 pb-3">
                  <div className="flex items-center gap-2">
                    <RotateCcw size={16} className="text-accent" />
                    <h2 className="text-[14.5px] font-semibold text-ink">Returns &amp; Refunds</h2>
                    <span className="rounded-full bg-bg px-2 py-0.5 text-[12px] font-semibold text-muted">
                      {orderReturns.length}
                    </span>
                  </div>
                  <Link
                    href="/returns"
                    className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent hover:underline"
                  >
                    <span>Manage in Returns</span>
                    <ArrowRight size={13} />
                  </Link>
                </div>

                {orderReturns.length === 0 ? (
                  <p className="text-[13px] text-muted">
                    No return or refund requests have been submitted for this order.
                  </p>
                ) : (
                  <div className="space-y-3.5">
                    {orderReturns.map((rma) => {
                      const stMeta = returnStatusBadgeMeta(rma.status);
                      const stLower = (rma.status || "").toLowerCase();
                      const reqType = (rma.request_type || "return_refund").toLowerCase();
                      const evidenceUrls = parseReturnEvidence(rma.evidence_urls);
                      const isRowBusy = returnBusyId === rma.id;

                      return (
                        <div
                          key={rma.id}
                          className="rounded-xl border border-line bg-bg/45 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[13.5px] font-bold text-ink">
                                  {rma.rma_number}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${stMeta.cls}`}
                                >
                                  {stMeta.label}
                                </span>
                                <span className="inline-flex items-center rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                                  {returnRequestTypeLabel(rma.request_type)}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                                <span className="capitalize">
                                  Reason: <strong className="text-ink">{(rma.reason_code || "Other").replaceAll("_", " ")}</strong>
                                </span>
                                {rma.created_at ? <span>Requested {formatDateTime(rma.created_at)}</span> : null}
                              </div>
                            </div>

                            <div className="text-right">
                              <div className="num text-[15px] font-bold text-ink">
                                {reqType === "replacement" ? "Replacement" : formatInr(rma.refund_amount_paise)}
                              </div>
                              <div className="text-[11.5px] text-muted">
                                {formatReturnMethodLabel(rma.refund_method)}
                                {rma.refund_reference ? ` · ${rma.refund_reference}` : ""}
                              </div>
                            </div>
                          </div>

                          {rma.customer_notes ? (
                            <p className="rounded-lg border border-line bg-surface px-3 py-2 text-[12.5px] text-ink">
                              <span className="font-semibold text-muted">Customer note: </span>
                              &ldquo;{rma.customer_notes}&rdquo;
                            </p>
                          ) : null}

                          {rma.review_notes ? (
                            <p className="rounded-lg border border-line bg-surface px-3 py-2 text-[12.5px] text-ink">
                              <span className="font-semibold text-muted">Review note: </span>
                              {rma.review_notes}
                            </p>
                          ) : null}

                          {evidenceUrls.length > 0 ? (
                            <div className="space-y-1.5">
                              <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-muted">
                                <Camera size={12} />
                                Evidence Photos ({evidenceUrls.length})
                              </span>
                              <div className="flex flex-wrap gap-2">
                                {evidenceUrls.map((url, idx) => (
                                  <button
                                    key={`${url}-${idx}`}
                                    type="button"
                                    onClick={() => setPreviewPhotoUrl(url)}
                                    className="group relative size-14 overflow-hidden rounded-lg border border-line bg-surface cursor-pointer"
                                    title="Inspect evidence photo"
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={url}
                                      alt={`Return evidence ${idx + 1}`}
                                      className="h-full w-full object-cover transition group-hover:scale-105"
                                    />
                                    <span className="absolute inset-0 flex items-center justify-center bg-slate-950/0 text-white opacity-0 transition group-hover:bg-slate-950/35 group-hover:opacity-100">
                                      <Eye size={14} />
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : null}

                          {rma.lines && rma.lines.length > 0 ? (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {rma.lines.map((ln) => (
                                <div
                                  key={ln.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[12px]"
                                >
                                  <span className="truncate font-medium text-ink">{ln.name_snapshot}</span>
                                  <span className="num shrink-0 text-muted">
                                    Qty {ln.qty_requested} · {formatInr(ln.line_refund_paise)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : null}

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
                            <div className="flex flex-wrap items-center gap-2">
                              {stLower === "requested" || stLower === "pending" ? (
                                <>
                                  <Button
                                    type="button"
                                    variant="primary"
                                    size="sm"
                                    disabled={isRowBusy}
                                    onClick={() => void handleApproveReturn(rma)}
                                  >
                                    <Check size={13} />
                                    <span>{isRowBusy ? "Approving..." : "Approve"}</span>
                                  </Button>
                                  <button
                                    type="button"
                                    disabled={isRowBusy}
                                    onClick={() => {
                                      setRejectModalTarget(rma);
                                      setRejectReasonInput("");
                                    }}
                                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-rose-300 bg-surface px-3 text-[12px] font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/50"
                                  >
                                    <Ban size={13} />
                                    <span>Reject</span>
                                  </button>
                                </>
                              ) : null}

                              {stLower === "approved" || stLower === "inspected" ? (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  disabled={isRowBusy}
                                  onClick={() => openInspectReturnModal(rma)}
                                >
                                  <PackageCheck size={13} />
                                  <span>
                                    {reqType === "replacement" ? "Complete Replacement" : "Inspect & Refund"}
                                  </span>
                                </Button>
                              ) : null}
                            </div>

                            <Link
                              href={`/returns?rma=${encodeURIComponent(rma.id)}`}
                              className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline"
                            >
                              <span>Manage in Returns</span>
                              <ArrowRight size={12} />
                            </Link>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* COMPREHENSIVE DELIVERY LOGISTICS CARD (Step 5 Requirement) */}
            {(isDelivery || isPickup || order.address || pin || order.delivery_staff_id) && (
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 pb-3">
                  <div className="flex items-center gap-2">
                    <Truck size={16} className="text-accent" />
                    <h2 className="text-[14.5px] font-semibold text-ink">Delivery Logistics &amp; Handoff</h2>
                  </div>
                  <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-[13.5px] font-semibold capitalize text-ink">
                    {(order.delivery_status || (isPickup ? "counter pickup" : "unassigned")).replace(/_/g, " ")}
                  </span>
                </div>

                {/* Logistics Detail Grid */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-[14px]">
                  <div className="rounded-xl border border-line bg-bg/50 p-3.5 space-y-2">
                    <p className="text-[14px] font-semibold uppercase tracking-wider text-muted">
                      {isPickup ? "Store Pickup & Verification" : "Shipping Destination"}
                    </p>
                    <p className="text-[14px] font-semibold leading-relaxed text-ink">
                      {fullAddress || order.store?.address_line || "Store counter"}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-0.5 text-[13.5px] text-muted">
                      {order.city && <span>City: <strong className="text-ink">{order.city}</strong></span>}
                      {order.pincode && <span>PIN: <strong className="font-mono text-ink">{order.pincode}</strong></span>}
                      {order.landmark && <span>Landmark: <strong className="text-ink">{order.landmark}</strong></span>}
                    </div>
                    {pin && (
                      <p className="font-mono text-[13.5px] text-muted">
                        GPS: {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
                      </p>
                    )}
                    {mapsUrl && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent hover:underline"
                      >
                        <MapPin size={12} />
                        <span>Open in Maps</span>
                        <ExternalLink size={11} />
                      </a>
                    )}
                  </div>

                  {/* Verification + Dispatch Meta */}
                  <div className="rounded-xl border border-line bg-bg/50 p-3.5 space-y-2.5">
                    <p className="text-[14px] font-semibold uppercase tracking-wider text-muted">
                      Channel &amp; Handoff Controls
                    </p>
                    <div className="space-y-1.5 text-[13.5px]">
                      <div className="flex items-center justify-between">
                        <span className="text-muted">Fulfillment type</span>
                        <span className="font-semibold capitalize text-ink">{order.fulfillment || "counter"}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted">Auth mode</span>
                        <span className="font-semibold capitalize text-ink">
                          {order.customer_auth_mode === "signed_in" ? "OTP Verified" : "Guest Checkout"}
                        </span>
                      </div>
                      {order.delivery_slot && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted">Requested slot</span>
                          <span className="font-semibold text-ink">{order.delivery_slot}</span>
                        </div>
                      )}
                      {order.pickup_qr && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted flex items-center gap-1">
                            <QrCode size={12} /> Pickup token
                          </span>
                          <span className="font-mono font-semibold text-ink">{order.pickup_qr}</span>
                        </div>
                      )}
                      {isDelivery && (
                        <div className="flex items-center justify-between">
                          <span className="text-muted flex items-center gap-1">
                            <ShieldCheck size={12} /> Delivery OTP
                          </span>
                          <span className="font-semibold text-ink">
                            {order.has_delivery_otp ? "Active on delivery" : "Standard confirmation"}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Store Owner Estimated Delivery Date Update Card */}
                {isDelivery && !isCancelled && (
                  <div className="rounded-xl border border-line bg-bg/40 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Calendar size={15} className="text-accent" />
                        <span className="text-[14px] font-semibold text-ink">Estimated Delivery Date</span>
                      </div>
                      {order.estimated_delivery_label ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[12px] font-semibold text-emerald-700">
                          {order.estimated_delivery_label}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[12.5px] text-muted">
                      After verifying this order, you can set or update the estimated delivery date. The updated date is immediately shown in the customer&apos;s order tracking &amp; profile.
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Delivery Date</label>
                        <DatePicker
                          value={estDateInput}
                          onChange={setEstDateInput}
                          placeholder="Pick estimated delivery date"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Dispatch / Courier Note (Optional)</label>
                        <input
                          type="text"
                          value={estNoteInput}
                          onChange={(e) => setEstNoteInput(e.target.value)}
                          placeholder="e.g. Dispatched via courier, expected before 6 PM"
                          className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-ink cursor-pointer">
                        <input
                          type="checkbox"
                          checked={estNotifyCustomer}
                          onChange={(e) => setEstNotifyCustomer(e.target.checked)}
                          className="h-4 w-4 rounded accent-[var(--accent)]"
                        />
                        <span>Send SMS update to customer</span>
                      </label>
                      <button
                        type="button"
                        disabled={savingEstDate || !estDateInput}
                        onClick={async () => {
                          if (!order || !estDateInput) return;
                          setSavingEstDate(true);
                          try {
                            const res = await fetch(`/api/v1/orders/${encodeURIComponent(order.id)}/estimated-delivery`, {
                              method: "PATCH",
                              credentials: "include",
                              headers: {
                                Accept: "application/json",
                                "Content-Type": "application/json",
                                "X-XSRF-TOKEN": readXsrfToken(),
                              },
                              body: JSON.stringify({
                                estimated_delivery_date: estDateInput,
                                estimated_delivery_note: estNoteInput.trim() || null,
                                notify_customer: estNotifyCustomer,
                              }),
                            });
                            if (!res.ok) {
                              const err = await res.json().catch(() => ({}));
                              throw new Error(err?.error?.message || "Failed to update estimated delivery date.");
                            }
                            notify.success("Estimated delivery date updated and synced to customer.");
                            await loadOrder();
                          } catch (e: unknown) {
                            notify.error(e instanceof Error ? e.message : "Failed to update estimated delivery date.");
                          } finally {
                            setSavingEstDate(false);
                          }
                        }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[12.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                      >
                        {savingEstDate ? "Updating..." : "Update Delivery Date"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Rider Assignment Section (for delivery orders) */}
                {isDelivery && !isCancelled && (
                  <div id="rider-assignment" className="rounded-xl border border-line bg-bg/40 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Bike size={15} className="text-accent" />
                        <span className="text-[14px] font-semibold text-ink">Delivery Rider</span>
                      </div>
                      {order.delivery_staff_name ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[13px] font-semibold text-emerald-700">
                            {order.delivery_staff_name}
                            {order.delivery_staff_phone ? ` · ${order.delivery_staff_phone}` : ""}
                          </span>
                          {assignedVehicleType ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[12px] font-semibold text-indigo-700">
                              <Bike size={12} />
                              {assignedVehicleType}
                            </span>
                          ) : null}
                          {assignedVehicleNumber ? (
                            <span className="inline-flex items-center rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[12px] font-semibold text-ink">
                              {assignedVehicleNumber}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[13.5px] font-semibold text-amber-800">
                          No rider assigned
                        </span>
                      )}
                    </div>

                    {riders.length > 0 && !isCompleted && (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selectedRiderId}
                          onChange={(e) => setSelectedRiderId(e.target.value)}
                          className="h-9 flex-1 min-w-[180px] rounded-xl border border-line bg-surface px-3 text-[14px] font-semibold text-ink outline-none focus:border-accent"
                        >
                          <option value="">Select staff rider...</option>
                          {riders.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.display_name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!selectedRiderId || busy}
                          onClick={() => void handleAssignRider()}
                          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[14px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-45"
                        >
                          {order.delivery_staff_id ? "Reassign Rider" : "Assign Rider"}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Map Pin Preview */}
                {pin && (
                  <div className="overflow-hidden rounded-xl border border-line">
                    <PinMap lat={pin.lat} lng={pin.lng} className="h-44 w-full" />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT COLUMN (Image 10): Order Progress, Customer, Payment */}
          <div className="space-y-5">
            {/* Order Progress Action Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ListChecks size={16} className="text-accent" />
                  <h2 className="text-[14.5px] font-semibold text-ink">Order progress</h2>
                </div>
                <span className={`rounded-full border px-2.5 py-0.5 text-[13.5px] font-semibold capitalize ${statusMeta.cls}`}>
                  {statusMeta.label}
                </span>
              </div>

              {isCancelled ? (
                <p className="text-[14px] text-muted">
                  This order has been cancelled and closed. Inventory and reporting reflect the cancellation state.
                </p>
              ) : isCompleted ? (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[14px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200">
                  <CheckCircle2 size={16} className="shrink-0" />
                  <span>Order fulfilled and completed.</span>
                </div>
              ) : isAwaitingPayment ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-left text-[13.5px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div>
                      <p className="font-semibold">Awaiting payment capture</p>
                      <p className="mt-0.5 text-[13px] opacity-90">
                        Online payment has not been captured yet. Accept and packing actions stay locked until payment completes.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled
                      title="Awaiting payment capture"
                      className="flex h-10 w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-[13.5px] font-semibold text-muted opacity-60"
                    >
                      <span>Accept order</span>
                    </button>
                    <button
                      type="button"
                      disabled
                      title="Awaiting payment capture"
                      className="flex h-10 w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-[13.5px] font-semibold text-muted opacity-60"
                    >
                      <span>Start packing</span>
                    </button>
                  </div>
                </div>
              ) : isDeliveryFailed ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-left text-[13.5px] text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
                    <div>
                      <p className="font-semibold">Delivery attempt failed</p>
                      <p className="mt-0.5 text-[12.5px] opacity-90">
                        Re-dispatch back to Ready, assign a different rider, or cancel and refund the customer.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runTransition("ready")}
                    className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-600 text-[14px] font-semibold text-white shadow-xs transition hover:bg-amber-700 disabled:opacity-50"
                  >
                    <RotateCcw size={15} />
                    <span>Re-dispatch (Back to Ready)</span>
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        document.getElementById("rider-assignment")?.scrollIntoView({ behavior: "smooth", block: "center" });
                      }}
                      className="h-9.5 cursor-pointer rounded-xl border border-line bg-bg px-3 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted"
                    >
                      Re-assign Rider
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setCancelModalOpen(true)}
                      className="h-9.5 cursor-pointer rounded-xl border border-rose-200 bg-rose-50 px-3 text-[12.5px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
                    >
                      Cancel &amp; Refund
                    </button>
                  </div>
                </div>
              ) : nextAction ? (
                <div className="space-y-3 text-center">
                  <p className="text-[14px] leading-relaxed text-muted">{nextAction.hint}</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (nextAction?.needsOtp) {
                        setPendingTransitionTarget(nextAction.to);
                        setOtpModalOpen(true);
                      } else if (nextAction) {
                        void runTransition(nextAction.to);
                      }
                    }}
                    className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent text-[14.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
                  >
                    <span>{nextAction.label}</span>
                    <ArrowRight size={15} />
                  </button>
                  {secondaryActions.length > 0 ? (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {secondaryActions.map((act) => (
                        <button
                          key={act.to}
                          type="button"
                          disabled={busy}
                          onClick={() => void runTransition(act.to)}
                          className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-3 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
                        >
                          {act.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <p className="text-[13.5px] text-muted">
                    Store Display &amp; customer tracking stay in sync automatically (live 10s sync).
                  </p>
                </div>
              ) : null}

              {!isCancelled && !isCompleted && (
                <div className="border-t border-line/80 pt-3 text-center">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setCancelModalOpen(true)}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[14px] font-semibold text-rose-600 hover:text-rose-700 hover:underline disabled:opacity-50"
                  >
                    <AlertTriangle size={13} />
                    <span>Cancel order</span>
                  </button>
                </div>
              )}
            </div>

            {/* Fulfillment & Routing Card */}
            {isOnlineOrder && (
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Route size={16} className="text-accent" />
                    <h2 className="text-[14.5px] font-semibold text-ink">Fulfillment &amp; Routing</h2>
                  </div>
                  {routingSummary.distanceLabel ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
                      <Navigation size={11} />
                      {routingSummary.distanceLabel}
                    </span>
                  ) : null}
                </div>

                <div className="rounded-xl border border-line bg-bg/50 p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-accent/25 bg-accent-soft text-accent">
                        {routingSummary.locationRole === "warehouse" ? (
                          <Warehouse size={15} />
                        ) : (
                          <Store size={15} />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                          Allocated Location
                        </div>
                        <div className="truncate text-[13.5px] font-semibold text-ink">
                          {fulfilledByName}
                        </div>
                      </div>
                    </div>
                    {routingSummary.locationRole ? (
                      <span className="shrink-0 rounded-md border border-line bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                        {routingSummary.locationRole === "warehouse" ? "Warehouse" : "Retail Store"}
                      </span>
                    ) : null}
                  </div>

                  {order.store?.name && order.store.name !== fulfilledByName ? (
                    <p className="text-[12px] text-muted">
                      Ordered via storefront: <strong className="text-ink">{order.store.name}</strong>
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11.5px]">
                    <span className="inline-flex items-center rounded-md border border-accent/25 bg-accent-soft px-2 py-0.5 font-semibold text-accent">
                      {routingSummary.modeLabel || "Store Routing"}
                    </span>
                    {routingSummary.preferenceLabel ? (
                      <span className="inline-flex items-center rounded-md border border-line bg-surface px-2 py-0.5 font-medium text-muted">
                        {routingSummary.preferenceLabel}
                      </span>
                    ) : null}
                    {routingSummary.reassignments.length > 0 ? (
                      <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                        Reassigned ×{routingSummary.reassignments.length}
                      </span>
                    ) : null}
                  </div>
                </div>

                {order.is_split_order && Array.isArray(order.fulfillments) && order.fulfillments.length > 1 ? (
                  <div className="rounded-xl border border-line bg-bg/50 p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                      <span>Split Fulfillment Legs ({order.fulfillments.length})</span>
                      <span className="rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10.5px] text-accent">
                        Multi-Branch
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {order.fulfillments.map((leg, idx) => (
                        <div
                          key={leg.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-line/80 bg-surface px-2.5 py-2 text-[12.5px]"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">
                              Leg {leg.leg_index ?? idx + 1}: {leg.store_name || leg.store_code || leg.store_id}
                            </p>
                            {leg.fulfillment_number ? (
                              <p className="font-mono text-[11px] text-muted">{leg.fulfillment_number}</p>
                            ) : null}
                          </div>
                          <span className="shrink-0 rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-semibold capitalize text-ink">
                            {(leg.status || "placed").replace(/_/g, " ")}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className={`grid gap-2 ${canReassignLocation ? "grid-cols-2" : "grid-cols-1"}`}>
                  <button
                    type="button"
                    onClick={() => setRoutingModalOpen(true)}
                    className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3 text-[12.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
                  >
                    <Route size={13.5} />
                    <span>Why This Location?</span>
                  </button>
                  {canReassignLocation ? (
                    <button
                      type="button"
                      onClick={() => setReassignModalOpen(true)}
                      className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink transition hover:border-accent/50 hover:bg-surface-muted"
                    >
                      <ArrowLeftRight size={13.5} />
                      <span>Reassign Location</span>
                    </button>
                  ) : null}
                </div>
              </div>
            )}

            {/* Customer Card (Image 10) */}
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-2">
                <User size={16} className="text-accent" />
                <h2 className="text-[14.5px] font-semibold text-ink">Customer</h2>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-bg border border-line text-[14px] font-semibold text-ink">
                  {initials || "C"}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[14.5px] font-semibold text-ink">
                    {order.customer_name || "Online Customer"}
                  </p>
                  {order.customer_email && (
                    <p className="truncate text-[14px] text-muted">{order.customer_email}</p>
                  )}
                </div>
              </div>

              <div className="space-y-2.5 border-t border-line/70 pt-3 text-[14px]">
                {order.customer_phone && (
                  <div className="flex items-center justify-between gap-2">
                    <a
                      href={`tel:${order.customer_phone}`}
                      className="flex items-center gap-2 font-semibold text-ink hover:text-accent"
                    >
                      <Phone size={13} className="text-muted" />
                      <span>{order.customer_phone}</span>
                    </a>
                    {whatsappUrl && (
                      <a
                        href={whatsappUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[13.5px] font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        <MessageCircle size={11} />
                        <span>WhatsApp</span>
                      </a>
                    )}
                  </div>
                )}

                {order.customer_email && (
                  <a
                    href={`mailto:${order.customer_email}`}
                    className="flex items-center gap-2 text-ink hover:text-accent break-all"
                  >
                    <Mail size={13} className="shrink-0 text-muted" />
                    <span>{order.customer_email}</span>
                  </a>
                )}

                {fullAddress && (
                  <div className="flex items-start gap-2 pt-0.5">
                    <MapPin size={13} className="mt-0.5 shrink-0 text-muted" />
                    <div className="min-w-0 space-y-1">
                      <p className="leading-relaxed text-ink">{fullAddress}</p>
                      {mapsUrl && (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
                        >
                          <span>Open in Maps</span>
                          <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Payment Card (Image 10) */}
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3.5">
              <div className="flex items-center gap-2">
                <CreditCard size={16} className="text-accent" />
                <h2 className="text-[14.5px] font-semibold text-ink">Payment</h2>
              </div>

              <div className="flex items-baseline justify-between border-b border-line/70 pb-3">
                <span className="text-[13.5px] font-semibold uppercase tracking-wider text-muted">
                  Order Total
                </span>
                <span className="text-lg font-semibold text-ink">{formatInr(order.total_paise)}</span>
              </div>

              <div className="space-y-2 text-[14px]">
                <div className="flex items-center justify-between">
                  <span className="text-muted">Method</span>
                  <span className="font-semibold uppercase text-ink">
                    {(order.payment_method || "cash").replace(/_/g, " ")}
                    {order.payment_submethod ? ` · ${order.payment_submethod}` : ""}
                  </span>
                </div>
                {order.upi_utr && (
                  <div className="flex items-center justify-between">
                    <span className="text-muted">UPI UTR</span>
                    <span className="font-mono font-semibold text-ink">{order.upi_utr}</span>
                  </div>
                )}
              </div>

              <div className={`flex items-center justify-center rounded-xl border px-3 py-2 text-[14px] font-semibold ${payMeta.cls}`}>
                {payMeta.label}
              </div>
            </div>

            {/* Compact Masked Delivery Call Logs Card (Hidden when empty/404) */}
            {callLogs.length > 0 ? (
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Phone size={15} className="text-accent" />
                    <h2 className="text-[14.5px] font-semibold text-ink">Delivery Call Logs</h2>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <ShieldCheck size={11} />
                    Masked
                  </span>
                </div>
                <p className="text-[11.5px] text-muted">
                  Routed via company delivery line — personal mobile numbers are protected.
                </p>
                <div className="divide-y divide-line/70 rounded-xl border border-line bg-bg/50">
                  {callLogs.map((log) => {
                    const pill = callStatusPill(log.status);
                    return (
                      <div key={log.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-[12px]">
                        <div className="min-w-0">
                          <div className="font-semibold text-ink">
                            {formatCallDirectionLabel(log)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted">
                            {formatDateTime(log.started_at || log.created_at)}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold capitalize ${pill.cls}`}
                          >
                            {pill.label}
                          </span>
                          <span className="num text-[11px] font-medium text-muted">
                            {formatCallDuration(log.duration_seconds)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Routing Decision ("Why This Location?") & Reassign Location Modals */}
      <RoutingDecisionModal
        open={routingModalOpen}
        onClose={() => setRoutingModalOpen(false)}
        order={order}
        canReassign={canReassignLocation}
        onRequestReassign={() => setReassignModalOpen(true)}
      />

      <ReassignLocationModal
        open={reassignModalOpen}
        onClose={() => setReassignModalOpen(false)}
        order={order}
        onReassigned={async () => {
          await loadOrder(false);
        }}
      />

      {/* Cancellation Modal (No window.prompt/alert) */}
      <CancelOrderModal
        target={
          cancelModalOpen
            ? {
                id: order.id,
                number: order.number,
                total_paise: order.total_paise,
                payment_status: order.payment_status,
              }
            : null
        }
        busy={busy}
        onClose={() => {
          if (!busy) setCancelModalOpen(false);
        }}
        onConfirm={handleCancelOrder}
      />

      {/* Reject Return Reason Modal */}
      <Modal
        open={Boolean(rejectModalTarget)}
        onClose={() => {
          if (!returnBusyId) setRejectModalTarget(null);
        }}
        closeOnBackdrop={!returnBusyId}
        closeOnEscape={!returnBusyId}
        title={rejectModalTarget ? `Reject ${rejectModalTarget.rma_number}` : "Reject Return"}
        eyebrow="RETURN REVIEW"
        description="Enter a clear rejection reason. Customer will see this rejection reason in their order history."
        icon={<Ban size={16} />}
        tone="danger"
        size="sm"
      >
        {rejectModalTarget ? (
          <form onSubmit={(e) => void handleConfirmRejectReturn(e)} className="space-y-4">
            <textarea
              rows={3}
              required
              autoFocus
              value={rejectReasonInput}
              onChange={(e) => setRejectReasonInput(e.target.value)}
              placeholder="e.g. Product seal was broken and outside the 7-day return window..."
              className="w-full rounded-xl border border-line bg-bg px-3 py-2.5 text-[13px] text-ink outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-line">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={Boolean(returnBusyId)}
                onClick={() => setRejectModalTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                disabled={Boolean(returnBusyId) || !rejectReasonInput.trim()}
              >
                {returnBusyId ? "Rejecting..." : "Confirm Rejection"}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Inspect & Refund Return Modal */}
      <Modal
        open={Boolean(inspectModalTarget)}
        onClose={() => {
          if (!returnBusyId) setInspectModalTarget(null);
        }}
        closeOnBackdrop={!returnBusyId}
        closeOnEscape={!returnBusyId}
        title={
          inspectModalTarget
            ? (inspectModalTarget.request_type || "").toLowerCase() === "replacement"
              ? `Complete Replacement ${inspectModalTarget.rma_number}`
              : `Inspect & Refund ${inspectModalTarget.rma_number}`
            : "Inspect & Refund Return"
        }
        eyebrow="RETURN INSPECTION"
        description={`Order #${order.number} · Allocate returned items to Saleable restock or Damaged bucket`}
        icon={<RotateCcw size={16} />}
        tone="warning"
        size="lg"
      >
        {inspectModalTarget ? (
          <form onSubmit={(e) => void handleInspectRefundSubmit(e)} className="space-y-4">
            <div className="max-h-60 overflow-y-auto space-y-2.5 pr-1">
              {(inspectModalTarget.lines ?? []).map((ln) => {
                const val = inspectLineQtys[ln.id] ?? { restock: "0", damaged: "0" };
                return (
                  <div key={ln.id} className="rounded-xl border border-line bg-bg/50 p-3 space-y-2">
                    <div className="flex items-center justify-between text-[12.5px] font-semibold text-ink">
                      <span>{ln.name_snapshot}</span>
                      <span className="text-[11.5px] text-muted">
                        Approved: {ln.qty_approved ?? ln.qty_requested}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Restock (Saleable Qty)
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={val.restock}
                          onChange={(e) =>
                            setInspectLineQtys((cur) => ({
                              ...cur,
                              [ln.id]: { ...val, restock: e.target.value },
                            }))
                          }
                          className="num mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] font-semibold text-ink"
                        />
                      </label>
                      <label className="text-[11.5px] font-semibold text-amber-700 dark:text-amber-300">
                        Damaged / Write-off Qty
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={val.damaged}
                          onChange={(e) =>
                            setInspectLineQtys((cur) => ({
                              ...cur,
                              [ln.id]: { ...val, damaged: e.target.value },
                            }))
                          }
                          className="num mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-[12.5px] font-semibold text-ink"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>

            {(inspectModalTarget.request_type || "").toLowerCase() !== "replacement" ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-[12px] font-semibold text-ink">
                  Refund Settlement Method
                  <select
                    value={inspectRefundMethod}
                    onChange={(e) =>
                      setInspectRefundMethod(e.target.value as typeof inspectRefundMethod)
                    }
                    className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-[12.5px] font-semibold text-ink"
                  >
                    <option value="original_gateway" disabled={isCodOrderPayment(order.payment_method)}>
                      Original Payment Gateway {isCodOrderPayment(order.payment_method) ? "(Disabled for COD)" : ""}
                    </option>
                    <option value="upi">Manual UPI</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="cash">Cash</option>
                  </select>
                </label>
                <label className="text-[12px] font-semibold text-ink">
                  Refund Amount (₹)
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={inspectAmountRupees}
                    onChange={(e) => setInspectAmountRupees(e.target.value)}
                    className="num mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[12.5px] font-semibold text-ink"
                  />
                </label>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-[12px] font-semibold text-ink">
                Refund Transaction Ref (Optional)
                <input
                  type="text"
                  value={inspectRefundRef}
                  onChange={(e) => setInspectRefundRef(e.target.value)}
                  placeholder="e.g. UTR / Gateway Refund ID"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[12.5px] text-ink"
                />
              </label>
              <label className="text-[12px] font-semibold text-ink">
                Inspection Notes (Optional)
                <input
                  type="text"
                  value={inspectNotes}
                  onChange={(e) => setInspectNotes(e.target.value)}
                  placeholder="Seal intact / damaged outer pack..."
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[12.5px] text-ink"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={Boolean(returnBusyId)}
                onClick={() => setInspectModalTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={Boolean(returnBusyId)}>
                {returnBusyId
                  ? "Processing..."
                  : (inspectModalTarget.request_type || "").toLowerCase() === "replacement"
                    ? "Complete Replacement"
                    : "Inspect & Issue Refund"}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Evidence Photo Lightbox */}
      {previewPhotoUrl ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
          onClick={() => setPreviewPhotoUrl(null)}
        >
          <div className="relative max-h-[88vh] max-w-3xl">
            <button
              type="button"
              aria-label="Close photo preview"
              onClick={() => setPreviewPhotoUrl(null)}
              className="absolute -top-10 right-0 grid size-8 cursor-pointer place-items-center rounded-lg bg-white/15 text-white hover:bg-white/25"
            >
              <X size={16} />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewPhotoUrl}
              alt="Return evidence preview"
              className="max-h-[82vh] w-auto max-w-full rounded-2xl border border-white/15 object-contain shadow-2xl"
            />
          </div>
        </div>
      ) : null}

      {/* Delivery OTP Verification Modal (No window.prompt) */}
      <Modal
        open={Boolean(otpModalOpen && pendingTransitionTarget)}
        onClose={() => setOtpModalOpen(false)}
        title="Enter Customer Delivery OTP"
        eyebrow="DELIVERY VERIFICATION"
        description={`Ask the customer for their 6-digit delivery OTP to mark ${order.number} as delivered.`}
        icon={<ShieldCheck size={16} />}
        tone="success"
        size="sm"
      >
        {pendingTransitionTarget ? (
          <div className="space-y-4">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otpInput}
              onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="6-digit OTP"
              autoFocus
              className="h-11 w-full rounded-xl border border-line bg-bg px-4 text-center font-mono text-lg font-semibold tracking-[0.4em] text-ink outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setOtpModalOpen(false)}
                className="h-9 cursor-pointer rounded-xl border border-line px-4 text-[14px] font-semibold text-ink hover:bg-bg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={otpInput.trim().length < 4 || busy}
                onClick={() => void runTransition(pendingTransitionTarget, otpInput.trim())}
                className="h-9 cursor-pointer rounded-xl bg-emerald-600 px-4 text-[14px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
              >
                Verify &amp; Deliver
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* B2B / High-Value Invoice NIC E-Way Bill Modal */}
      <Modal
        open={ewbModalOpen}
        onClose={() => {
          if (!savingEwb) setEwbModalOpen(false);
        }}
        title="NIC E-Way Bill Details"
        eyebrow="GST E-WAY BILL (≥ ₹50,000)"
        description={`Save the 12-digit EWB No. and transporter details for invoice ${order.number}.`}
        icon={<ShieldCheck size={16} />}
        headerBadge={formatInr(order.total_paise)}
        tone="info"
        size="md"
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              12-Digit E-Way Bill No.
              <input
                value={ewbNo}
                onChange={(e) => setEwbNo(e.target.value.replace(/\s+/g, "").slice(0, 40))}
                placeholder="e.g. 181000012345"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="text-xs font-semibold text-ink">
              <span className="mb-1 block">Valid Until</span>
              <DatePicker
                value={ewbValidUntil}
                onChange={setEwbValidUntil}
                placeholder="Select validity date"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Transporter Name
              <input
                value={ewbTransporterName}
                onChange={(e) => setEwbTransporterName(e.target.value)}
                placeholder="e.g. BlueDart / Self Fleet"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Transporter ID / GSTIN
              <input
                value={ewbTransporterId}
                onChange={(e) => setEwbTransporterId(e.target.value.toUpperCase())}
                placeholder="15-char GSTIN (Optional)"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Transport Mode
              <select
                value={ewbMode}
                onChange={(e) => setEwbMode(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              >
                <option value="road">Road (1)</option>
                <option value="rail">Rail (2)</option>
                <option value="air">Air (3)</option>
                <option value="ship">Ship (4)</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Approx Distance (km)
              <input
                type="number"
                min="1"
                max="5000"
                value={ewbDistanceKm}
                onChange={(e) => setEwbDistanceKm(e.target.value)}
                placeholder="e.g. 50"
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
            {order.sale_id ? (
              <a
                href={`/api/v1/sales/${encodeURIComponent(order.sale_id)}/eway-bill.json`}
                download
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
              >
                <Download size={13} /> Download NIC JSON
              </a>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={savingEwb}
                onClick={() => setEwbModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={savingEwb || !order.sale_id}
                onClick={async () => {
                  if (!order.sale_id) return;
                  setSavingEwb(true);
                  try {
                    const csrf = decodeURIComponent(
                      document.cookie
                        .split("; ")
                        .find((row) => row.startsWith("XSRF-TOKEN="))
                        ?.slice("XSRF-TOKEN=".length) ?? "",
                    );
                    const res = await fetch(
                      `/api/v1/sales/${encodeURIComponent(order.sale_id)}/eway-bill`,
                      {
                        method: "PATCH",
                        credentials: "include",
                        headers: {
                          "Content-Type": "application/json",
                          Accept: "application/json",
                          "X-XSRF-TOKEN": csrf,
                        },
                        body: JSON.stringify({
                          eway_bill_no: ewbNo.trim() || null,
                          eway_bill_valid_until: ewbValidUntil || null,
                          transporter_id: ewbTransporterId.trim() || null,
                          transporter_name: ewbTransporterName.trim() || null,
                          transport_mode: ewbMode || "road",
                          approx_distance_km: ewbDistanceKm.trim()
                            ? Number(ewbDistanceKm)
                            : null,
                        }),
                      },
                    );
                    const body = await res.json().catch(() => null);
                    if (!res.ok) {
                      notify.error(
                        body?.error?.message || "Could not save E-Way Bill details.",
                      );
                      return;
                    }
                    notify.success("E-Way Bill saved on invoice.");
                    setOrder((prev) =>
                      prev
                        ? {
                            ...prev,
                            eway_bill_no: ewbNo.trim() || null,
                            eway_bill_valid_until: ewbValidUntil || null,
                            transporter_id: ewbTransporterId.trim() || null,
                            transporter_name: ewbTransporterName.trim() || null,
                            transport_mode: ewbMode || "road",
                            approx_distance_km: ewbDistanceKm.trim()
                              ? Number(ewbDistanceKm)
                              : null,
                          }
                        : prev,
                    );
                    setEwbModalOpen(false);
                  } finally {
                    setSavingEwb(false);
                  }
                }}
              >
                {savingEwb ? "Saving..." : "Save E-Way Bill"}
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Printable Thermal Receipt / Pick Slip Sheet */}
      <div className="hidden print:block p-6 text-[14px] text-black font-mono">
        <div className="text-center border-b border-dashed border-black pb-3 mb-3">
          <p className="text-base font-semibold">{order.store?.name || "Store Receipt"}</p>
          <p className="text-[14px]">{printMode === "pickslip" ? "WAREHOUSE PICK SLIP" : "ORDER RECEIPT"}</p>
          <p className="mt-1 font-semibold">
            Token #{tokenNum} · {order.number}
          </p>
          <p>{formatDateTime(order.created_at)}</p>
        </div>
        <div className="mb-3 space-y-0.5">
          <p>Customer: {order.customer_name || "Guest"}</p>
          {order.customer_phone && <p>Phone: {order.customer_phone}</p>}
          {fullAddress && <p>Address: {fullAddress}</p>}
        </div>
        <table className="w-full border-t border-b border-dashed border-black py-2 mb-3">
          <thead>
            <tr className="text-left">
              <th className="py-1">Item</th>
              <th className="py-1 text-right">Qty</th>
              {printMode === "receipt" && <th className="py-1 text-right">Amt</th>}
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.id}>
                <td className="py-1">
                  {l.name}
                  {l.department_name ? ` [${l.department_name}]` : ""}
                </td>
                <td className="py-1 text-right">{l.qty}</td>
                {printMode === "receipt" && <td className="py-1 text-right">{formatInr(l.total_paise)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {printMode === "receipt" && (
          <div className="text-right font-semibold text-[14.5px]">
            TOTAL: {formatInr(order.total_paise)} ({payMeta.label})
          </div>
        )}
      </div>
    </>
  );
}

function BellIconFallback({ size = 14 }: { size?: number }) {
  return <Store size={size} />;
}
