"use client";

import { Button, PageHeader } from "@selfx/ui";
import { formatInr } from "@selfx/types";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  List,
  Package,
  PackageCheck,
  Phone,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Store,
  User,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "../../../components/pos-toast";
import { escHtml } from "../../../components/receipt-modal";
import { checkAgentStatus } from "../../lib/print-transport";

type ReturnRequestType = "return_refund" | "refund_only" | "replacement";
type RefundMethodValue =
  | "original_gateway"
  | "store_wallet"
  | "store_credit_khata"
  | "upi"
  | "bank_transfer"
  | "cash";

type ReturnLineItem = {
  id: string;
  store_item_id: string;
  name_snapshot: string;
  sku?: string | null;
  qty_requested: number | string;
  qty_approved?: number | string | null;
  qty_restocked?: number | string | null;
  qty_damaged?: number | string | null;
  disposition?: string | null;
  unit_price_paise: number;
  line_refund_paise: number;
};

type OrderReturnRecord = {
  id: string;
  rma_number: string;
  order_id: string;
  order_number: string;
  sale_id?: string | null;
  store_id?: string | null;
  store_name?: string | null;
  customer_id?: string | null;
  requester_name: string;
  requester_phone?: string | null;
  requester_email?: string | null;
  status: string;
  request_type?: ReturnRequestType | string | null;
  reason_code: string;
  customer_notes?: string | null;
  review_notes?: string | null;
  evidence_urls?: string[] | string | null;
  refund_method: string;
  refund_status: string;
  refund_amount_paise: number;
  refund_reference?: string | null;
  credit_note_id?: string | null;
  credit_note_number?: string | null;
  order_payment_method?: string | null;
  order_payment_status?: string | null;
  order_total_paise?: number | null;
  order_status?: string | null;
  order_delivered_at?: string | null;
  return_window_days?: number | null;
  within_return_window?: boolean | null;
  reviewed_by?: string | null;
  reviewer_name?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  inspected_by?: string | null;
  inspector_name?: string | null;
  inspected_by_name?: string | null;
  inspected_at?: string | null;
  restocked_at?: string | null;
  refunded_at?: string | null;
  created_at: string;
  updated_at?: string | null;
  lines?: ReturnLineItem[];
};

type ReturnsPolicySummary = {
  enabled: boolean;
  returnWindowDays: number;
  autoRestockOnApprove: boolean;
  allowedRequestTypes?: string[];
  allowedRefundMethods?: string[];
};

type ReturnsKpis = {
  total?: number;
  requested?: number;
  approved?: number;
  rejected?: number;
  refunded?: number;
  pending_review?: number;
  approved_awaiting_inspection?: number;
  refunded_completed?: number;
  total_refunded_paise?: number;
  pending_refund_paise?: number;
  return_rate_pct?: number;
};

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function parseEvidenceUrls(raw?: string[] | string | null): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((u) => String(u).trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((u) => String(u).trim()).filter(Boolean);
      }
    } catch {
      if (trimmed.startsWith("http") || trimmed.startsWith("/") || trimmed.startsWith("data:")) {
        return [trimmed];
      }
    }
  }
  return [];
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatRequestType(type?: string | null): { label: string; cls: string } {
  const key = (type || "return_refund").toLowerCase();
  if (key === "refund_only") {
    return {
      label: "Refund Only",
      cls: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200",
    };
  }
  if (key === "replacement") {
    return {
      label: "Replacement",
      cls: "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/60 dark:text-violet-200",
    };
  }
  return {
    label: "Return & Refund",
    cls: "border-accent/25 bg-accent-soft text-accent",
  };
}

function formatRefundMethod(method?: string | null): string {
  const key = (method || "").toLowerCase();
  switch (key) {
    case "original_gateway":
      return "Original Payment Gateway";
    case "store_wallet":
    case "store_credit_khata":
    case "store_credit":
      return "Store Credit / Wallet";
    case "upi":
      return "Manual UPI";
    case "bank_transfer":
      return "Bank Transfer";
    case "cash":
      return "Cash";
    default:
      return key ? key.replaceAll("_", " ") : "—";
  }
}

function getReturnStatusPill(status?: string | null): { label: string; cls: string; dot: string } {
  const key = (status || "").toLowerCase();
  if (key === "requested" || key === "pending" || key === "pending_review") {
    return {
      label: "Pending Review",
      cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200",
      dot: "bg-amber-500",
    };
  }
  if (key === "approved") {
    return {
      label: "Approved",
      cls: "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-200",
      dot: "bg-indigo-500",
    };
  }
  if (key === "inspected") {
    return {
      label: "Inspected",
      cls: "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/60 dark:text-violet-200",
      dot: "bg-violet-500",
    };
  }
  if (key === "refunded" || key === "closed" || key === "completed" || key === "replaced") {
    return {
      label: key === "replaced" ? "Replaced" : key === "closed" ? "Closed" : "Refunded",
      cls: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200",
      dot: "bg-emerald-500",
    };
  }
  if (key === "rejected" || key === "cancelled") {
    return {
      label: key === "cancelled" ? "Cancelled" : "Rejected",
      cls: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200",
      dot: "bg-rose-500",
    };
  }
  return {
    label: key ? key.replaceAll("_", " ") : "Unknown",
    cls: "border-line bg-bg text-muted",
    dot: "bg-muted",
  };
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (!Number.isFinite(diffSec)) return "";
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function getReturnCardAccent(status: string): {
  bar: string;
  emblemBg: string;
  emblemText: string;
  quoteBorder: string;
  ring: string;
} {
  const key = (status || "").toLowerCase();
  if (key === "requested" || key === "pending") {
    return {
      bar: "bg-gradient-to-r from-amber-500 via-orange-500 to-rose-400",
      emblemBg: "bg-amber-100/90 dark:bg-amber-950/70",
      emblemText: "text-amber-700 dark:text-amber-300",
      quoteBorder: "border-amber-400/80 dark:border-amber-500/70",
      ring: "hover:border-amber-300/90 dark:hover:border-amber-700/80",
    };
  }
  if (key === "approved") {
    return {
      bar: "bg-gradient-to-r from-teal-500 via-cyan-500 to-indigo-500",
      emblemBg: "bg-teal-100/85 dark:bg-teal-950/70",
      emblemText: "text-teal-700 dark:text-teal-300",
      quoteBorder: "border-teal-400/80 dark:border-teal-500/70",
      ring: "hover:border-teal-300/90 dark:hover:border-teal-700/80",
    };
  }
  if (key === "inspected") {
    return {
      bar: "bg-gradient-to-r from-violet-500 via-purple-500 to-fuchsia-500",
      emblemBg: "bg-violet-100/85 dark:bg-violet-950/70",
      emblemText: "text-violet-700 dark:text-violet-300",
      quoteBorder: "border-violet-400/80 dark:border-violet-500/70",
      ring: "hover:border-violet-300/90 dark:hover:border-violet-700/80",
    };
  }
  if (key === "refunded" || key === "closed" || key === "completed" || key === "replaced") {
    return {
      bar: "bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500",
      emblemBg: "bg-emerald-100/85 dark:bg-emerald-950/70",
      emblemText: "text-emerald-700 dark:text-emerald-300",
      quoteBorder: "border-emerald-400/80 dark:border-emerald-500/70",
      ring: "hover:border-emerald-300/90 dark:hover:border-emerald-700/80",
    };
  }
  if (key === "rejected" || key === "cancelled") {
    return {
      bar: "bg-gradient-to-r from-rose-500 via-red-500 to-pink-500",
      emblemBg: "bg-rose-100/85 dark:bg-rose-950/70",
      emblemText: "text-rose-700 dark:text-rose-300",
      quoteBorder: "border-rose-400/80 dark:border-rose-500/70",
      ring: "hover:border-rose-300/90 dark:hover:border-rose-700/80",
    };
  }
  return {
    bar: "bg-gradient-to-r from-slate-400 to-slate-500",
    emblemBg: "bg-bg",
    emblemText: "text-muted",
    quoteBorder: "border-line",
    ring: "hover:border-accent/40",
  };
}

function getRefundStatusChip(status?: string | null): { label: string; cls: string } {
  const key = (status || "pending").toLowerCase();
  if (key === "refunded" || key === "completed") {
    return {
      label: "Refunded",
      cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300",
    };
  }
  if (key === "processing") {
    return {
      label: "Processing",
      cls: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300",
    };
  }
  if (key === "failed") {
    return {
      label: "Refund Failed",
      cls: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300",
    };
  }
  if (key === "none") {
    return {
      label: "No Refund",
      cls: "border-line bg-bg text-muted",
    };
  }
  return {
    label: "Refund Pending",
    cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300",
  };
}

function isCodPayment(paymentMethod?: string | null): boolean {
  const pm = (paymentMethod || "").toLowerCase();
  return pm === "cod" || pm === "cash" || pm === "pay_at_store" || pm === "cash_on_delivery";
}

function normalizeRefundSelectValue(method?: string | null, isCod?: boolean): RefundMethodValue {
  const key = (method || "").toLowerCase();
  if (key === "original_gateway" && !isCod) return "original_gateway";
  if (key === "store_wallet") return "store_wallet";
  if (key === "store_credit_khata" || key === "store_credit") return "store_wallet";
  if (key === "upi") return "upi";
  if (key === "bank_transfer") return "bank_transfer";
  if (key === "cash") return "cash";
  return isCod ? "upi" : "original_gateway";
}

export default function ReturnsManagerPage() {
  const { showToast } = useToast();

  const [returnsList, setReturnsList] = useState<OrderReturnRecord[]>([]);
  const [allReturnsSnapshot, setAllReturnsSnapshot] = useState<OrderReturnRecord[]>([]);
  const [serverKpis, setServerKpis] = useState<ReturnsKpis | null>(null);
  const [deliveredOrdersCount, setDeliveredOrdersCount] = useState<number>(0);
  const [policy, setPolicy] = useState<ReturnsPolicySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // View mode (Card view default, matching Orders) + Filters
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "requested" | "approved" | "inspected" | "refunded" | "rejected"
  >("all");
  const [requestTypeFilter, setRequestTypeFilter] = useState<"all" | ReturnRequestType>("all");
  const [refundMethodFilter, setRefundMethodFilter] = useState<"all" | RefundMethodValue>("all");
  const [onlyWithPhotos, setOnlyWithPhotos] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Drawer & detail state
  const [activeReturn, setActiveReturn] = useState<OrderReturnRecord | null>(null);
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [printingReturnId, setPrintingReturnId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const actionSectionRef = useRef<HTMLDivElement | null>(null);

  // Review state (when status === 'requested')
  const [reviewRefundMethod, setReviewRefundMethod] = useState<RefundMethodValue>("original_gateway");
  const [reviewNotes, setReviewNotes] = useState("");
  const [rejectNoteError, setRejectNoteError] = useState<string | null>(null);

  // Inspection & Refund state (when status === 'approved' || status === 'inspected')
  const [inspectQtys, setInspectQtys] = useState<Record<string, { restock: string; damaged: string }>>({});
  const [inspectRefundMethod, setInspectRefundMethod] = useState<RefundMethodValue>("original_gateway");
  const [inspectRefundRef, setInspectRefundRef] = useState("");
  const [inspectNotes, setInspectNotes] = useState("");
  const [manualRefundOverrideRupees, setManualRefundOverrideRupees] = useState<string | null>(null);

  // Lightbox state for evidence photos
  const [lightbox, setLightbox] = useState<{ urls: string[]; index: number } | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  // Load store returns policy & delivered orders count once on mount
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [meRes, ordersRes] = await Promise.all([
          fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/orders", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
        ]);
        if (!active) return;

        if (ordersRes && ordersRes.ok) {
          const oBody = (await ordersRes.json().catch(() => null)) as { data?: Array<{ status?: string }> } | null;
          const rows = Array.isArray(oBody?.data) ? oBody.data : [];
          const delivered = rows.filter((o) =>
            ["delivered", "completed", "picked_up"].includes((o.status || "").toLowerCase()),
          ).length;
          setDeliveredOrdersCount(delivered);
        }

        if (meRes.ok) {
          const meBody = (await meRes.json().catch(() => null)) as {
            data?: { store?: { id?: string } };
          } | null;
          const sid = meBody?.data?.store?.id;
          if (sid) {
            setActiveStoreId(sid);
            const receiptRes = await fetch(`/api/v1/stores/${encodeURIComponent(sid)}/receipt`, {
              credentials: "include",
              headers: { Accept: "application/json" },
            }).catch(() => null);
            if (active && receiptRes && receiptRes.ok) {
              const rBody = (await receiptRes.json().catch(() => null)) as {
                data?: {
                  online_store_settings?: {
                    returns?: Partial<ReturnsPolicySummary>;
                  };
                };
              } | null;
              const r = rBody?.data?.online_store_settings?.returns;
              setPolicy((prev) => ({
                enabled: r?.enabled === true,
                returnWindowDays: Number(r?.returnWindowDays ?? prev?.returnWindowDays ?? 7) || 7,
                autoRestockOnApprove: r?.autoRestockOnApprove !== false,
                allowedRequestTypes: r?.allowedRequestTypes ?? prev?.allowedRequestTypes,
                allowedRefundMethods: r?.allowedRefundMethods ?? prev?.allowedRefundMethods,
              }));
            }
          }
        }
      } catch {
        // non-blocking
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const loadReturns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (requestTypeFilter !== "all") qs.set("request_type", requestTypeFilter);
      if (debouncedSearch) {
        qs.set("search", debouncedSearch);
        qs.set("q", debouncedSearch);
      }

      const [filteredRes, unfilteredRes] = await Promise.all([
        fetch(`/api/v1/order-returns${qs.toString() ? `?${qs.toString()}` : ""}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        statusFilter !== "all" || requestTypeFilter !== "all" || debouncedSearch
          ? fetch("/api/v1/order-returns", {
              credentials: "include",
              headers: { Accept: "application/json" },
            }).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (filteredRes.status === 401) {
        window.location.href = "/login";
        return;
      }

      const body = (await filteredRes.json().catch(() => null)) as {
        data?:
          | OrderReturnRecord[]
          | {
              items?: OrderReturnRecord[];
              returns?: OrderReturnRecord[];
              kpis?: ReturnsKpis;
              summary?: ReturnsKpis;
              policy?: Partial<ReturnsPolicySummary>;
            };
        meta?: { kpis?: ReturnsKpis; summary?: ReturnsKpis };
        error?: { message?: string };
      } | null;

      if (!filteredRes.ok) {
        setError(body?.error?.message || "Failed to load return requests.");
        return;
      }

      const extractList = (payload: typeof body): OrderReturnRecord[] => {
        if (!payload?.data) return [];
        if (Array.isArray(payload.data)) return payload.data;
        if (Array.isArray(payload.data.items)) return payload.data.items;
        if (Array.isArray(payload.data.returns)) return payload.data.returns;
        return [];
      };

      const rows = extractList(body);
      setReturnsList(rows);

      if (body?.data && !Array.isArray(body.data)) {
        const k = body.data.kpis ?? body.data.summary ?? body.meta?.kpis ?? body.meta?.summary ?? null;
        if (k) setServerKpis(k);
        if (body.data.policy) {
          setPolicy((prev) => ({
            enabled: body.data && !Array.isArray(body.data) && typeof body.data.policy?.enabled === "boolean"
              ? body.data.policy.enabled
              : prev?.enabled ?? false,
            returnWindowDays: Number(
              (body.data && !Array.isArray(body.data) ? body.data.policy?.returnWindowDays : undefined) ??
                prev?.returnWindowDays ??
                7,
            ),
            autoRestockOnApprove:
              (body.data && !Array.isArray(body.data) ? body.data.policy?.autoRestockOnApprove : undefined) ??
              prev?.autoRestockOnApprove ??
              true,
          }));
        }
      }

      if (unfilteredRes && unfilteredRes.ok) {
        const allBody = (await unfilteredRes.json().catch(() => null)) as typeof body;
        setAllReturnsSnapshot(extractList(allBody));
      } else {
        setAllReturnsSnapshot(rows);
      }
    } catch {
      setError("Network error while loading returns.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, requestTypeFilter, debouncedSearch]);

  useEffect(() => {
    void loadReturns();
  }, [loadReturns]);

  const hydrateDrawerForm = useCallback(
    (ret: OrderReturnRecord) => {
      const cod = isCodPayment(ret.order_payment_method);
      const preferredMethod = normalizeRefundSelectValue(ret.refund_method, cod);
      setReviewRefundMethod(preferredMethod);
      setReviewNotes(ret.review_notes || "");
      setRejectNoteError(null);

      const reqType = (ret.request_type || "return_refund").toLowerCase();
      const autoRestock = policy?.autoRestockOnApprove !== false;
      const lineMap: Record<string, { restock: string; damaged: string }> = {};
      for (const ln of ret.lines ?? []) {
        const baseQty = Number(ln.qty_approved ?? ln.qty_requested ?? 0);
        if (reqType === "refund_only") {
          lineMap[ln.id] = { restock: "0", damaged: "0" };
        } else if (autoRestock) {
          lineMap[ln.id] = { restock: String(baseQty), damaged: "0" };
        } else {
          lineMap[ln.id] = { restock: "0", damaged: "0" };
        }
      }
      setInspectQtys(lineMap);
      setInspectRefundMethod(preferredMethod);
      setInspectRefundRef(ret.refund_reference || "");
      setInspectNotes("");
      setManualRefundOverrideRupees(null);
    },
    [policy?.autoRestockOnApprove],
  );

  const openReturnDrawer = useCallback(
    async (ret: OrderReturnRecord, focus: "view" | "action" = "view") => {
      setActiveReturn(ret);
      hydrateDrawerForm(ret);
      setDetailLoading(true);
      if (focus === "action") {
        window.setTimeout(() => {
          actionSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 120);
      }
      try {
        const res = await fetch(`/api/v1/order-returns/${encodeURIComponent(ret.id)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as {
            data?:
              | OrderReturnRecord
              | {
                  return?: OrderReturnRecord;
                  lines?: ReturnLineItem[];
                  policy?: Partial<ReturnsPolicySummary>;
                  within_return_window?: boolean | null;
                  return_window_days?: number | null;
                };
          } | null;
          if (body?.data) {
            const hasEnvelope = "return" in body.data && Boolean(body.data.return);
            const returnObj = hasEnvelope
              ? (body.data as { return: OrderReturnRecord }).return
              : (body.data as OrderReturnRecord);
            const envelope = hasEnvelope
              ? (body.data as {
                  lines?: ReturnLineItem[];
                  policy?: Partial<ReturnsPolicySummary>;
                  within_return_window?: boolean | null;
                  return_window_days?: number | null;
                })
              : null;

            const resolvedWithin =
              typeof returnObj.within_return_window === "boolean"
                ? returnObj.within_return_window
                : typeof envelope?.within_return_window === "boolean"
                  ? envelope.within_return_window
                  : ret.within_return_window ?? null;
            const rawWindow =
              returnObj.return_window_days ??
              envelope?.return_window_days ??
              ret.return_window_days ??
              null;
            const resolvedWindowDays =
              rawWindow != null && Number.isFinite(Number(rawWindow)) && Number(rawWindow) > 0
                ? Math.round(Number(rawWindow))
                : null;

            if (envelope?.policy) {
              const ep = envelope.policy;
              setPolicy((prev) => ({
                enabled: typeof ep.enabled === "boolean" ? ep.enabled : prev?.enabled ?? false,
                returnWindowDays:
                  Number(ep.returnWindowDays ?? prev?.returnWindowDays ?? 7) || 7,
                autoRestockOnApprove:
                  ep.autoRestockOnApprove ?? prev?.autoRestockOnApprove ?? true,
                allowedRequestTypes: ep.allowedRequestTypes ?? prev?.allowedRequestTypes,
                allowedRefundMethods: ep.allowedRefundMethods ?? prev?.allowedRefundMethods,
              }));
            }

            const detailed: OrderReturnRecord = {
              ...ret,
              ...returnObj,
              lines: envelope?.lines ?? returnObj.lines ?? ret.lines,
              within_return_window: resolvedWithin,
              return_window_days: resolvedWindowDays,
            };
            setActiveReturn(detailed);
            hydrateDrawerForm(detailed);
            if (focus === "action") {
              window.setTimeout(() => {
                actionSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
              }, 80);
            }
          }
        }
      } catch {
        // Fallback smoothly to list snapshot
      } finally {
        setDetailLoading(false);
      }
    },
    [hydrateDrawerForm],
  );

  // Deep-link support: /returns?rma=<id>
  useEffect(() => {
    if (typeof window === "undefined" || allReturnsSnapshot.length === 0 || activeReturn) return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get("rma") || params.get("return");
    if (!targetId) return;
    const match = allReturnsSnapshot.find((r) => r.id === targetId || r.rma_number === targetId);
    if (match) {
      void openReturnDrawer(match);
    }
  }, [allReturnsSnapshot, activeReturn, openReturnDrawer]);

  // Client-side guard filter (ensures UI filters work cleanly across all fields)
  const visibleReturns = useMemo(() => {
    return returnsList.filter((r) => {
      const st = (r.status || "").toLowerCase();
      if (statusFilter === "requested" && st !== "requested" && st !== "pending") return false;
      if (statusFilter === "approved" && st !== "approved") return false;
      if (statusFilter === "inspected" && st !== "inspected") return false;
      if (statusFilter === "refunded" && !["refunded", "closed", "completed", "replaced"].includes(st)) return false;
      if (statusFilter === "rejected" && st !== "rejected" && st !== "cancelled") return false;

      const rt = (r.request_type || "return_refund").toLowerCase();
      if (requestTypeFilter !== "all" && rt !== requestTypeFilter) return false;

      if (refundMethodFilter !== "all") {
        const rm = (r.refund_method || "").toLowerCase();
        if (refundMethodFilter === "store_wallet") {
          if (rm !== "store_wallet" && rm !== "store_credit_khata" && rm !== "store_credit") return false;
        } else if (rm !== refundMethodFilter) {
          return false;
        }
      }

      if (onlyWithPhotos && parseEvidenceUrls(r.evidence_urls).length === 0) return false;

      if (debouncedSearch) {
        const q = debouncedSearch.toLowerCase();
        const hit =
          (r.rma_number || "").toLowerCase().includes(q) ||
          (r.order_number || "").toLowerCase().includes(q) ||
          (r.requester_name || "").toLowerCase().includes(q) ||
          (r.requester_phone || "").toLowerCase().includes(q) ||
          (r.reason_code || "").toLowerCase().includes(q) ||
          (r.customer_notes || "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [returnsList, statusFilter, requestTypeFilter, refundMethodFilter, onlyWithPhotos, debouncedSearch]);

  // Compute filter tab counts from server summary or full snapshot
  const statusCounts = useMemo(() => {
    const src = allReturnsSnapshot.length > 0 ? allReturnsSnapshot : returnsList;
    return {
      total: serverKpis?.total ?? src.length,
      pending:
        serverKpis?.requested ??
        serverKpis?.pending_review ??
        src.filter((r) => ["requested", "pending"].includes((r.status || "").toLowerCase())).length,
      approved:
        serverKpis?.approved ??
        src.filter((r) => (r.status || "").toLowerCase() === "approved").length,
      inspected: src.filter((r) => (r.status || "").toLowerCase() === "inspected").length,
      refunded:
        serverKpis?.refunded ??
        serverKpis?.refunded_completed ??
        src.filter((r) =>
          ["refunded", "closed", "completed", "replaced"].includes((r.status || "").toLowerCase()),
        ).length,
      rejected:
        serverKpis?.rejected ??
        src.filter((r) => ["rejected", "cancelled"].includes((r.status || "").toLowerCase())).length,
    };
  }, [allReturnsSnapshot, returnsList, serverKpis]);

  const hasActiveFilters =
    statusFilter !== "all" ||
    requestTypeFilter !== "all" ||
    refundMethodFilter !== "all" ||
    onlyWithPhotos ||
    debouncedSearch !== "";

  const resetAllFilters = () => {
    setStatusFilter("all");
    setRequestTypeFilter("all");
    setRefundMethodFilter("all");
    setOnlyWithPhotos(false);
    setSearchQuery("");
  };

  function openCreditNoteThermalPopup(ret: OrderReturnRecord) {
    const popup = window.open("", "_blank", "width=380,height=640");
    if (!popup) {
      showToast("Allow popups to print the Credit Note.", "warning");
      return;
    }
    const lineRows = (ret.lines ?? [])
      .map((ln) => {
        const qty = Number(ln.qty_approved ?? ln.qty_requested ?? 0);
        return `<tr>
          <td style="padding:4px 0;vertical-align:top;">
            <div style="font-weight:600;">${escHtml(qty)}× ${escHtml(ln.name_snapshot)}</div>
            ${ln.sku ? `<div style="font-size:10px;color:#475569;">SKU: ${escHtml(ln.sku)}</div>` : ""}
          </td>
          <td style="text-align:right;padding:4px 0;vertical-align:top;font-variant-numeric:tabular-nums;font-weight:600;">
            ${escHtml(formatInr(ln.line_refund_paise || Math.round(qty * Number(ln.unit_price_paise || 0))))}
          </td>
        </tr>`;
      })
      .join("");
    popup.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Credit Note - ${escHtml(ret.credit_note_number || ret.rma_number)}</title>
  <style>
    @page { size: 80mm auto; margin: 3mm; }
    body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; width: 76mm; margin: 0 auto; color: #0f172a; font-size: 11.5px; line-height: 1.4; }
    .center { text-align: center; }
    .dashed { border-top: 1px dashed #64748b; margin: 7px 0; }
    .row { display: flex; justify-content: space-between; margin: 3px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
  </style>
</head>
<body>
  <div class="center" style="border:1.5px solid #0f172a;padding:4px;font-weight:700;font-size:12px;margin-bottom:6px;">
    RETURN / CREDIT NOTE
  </div>
  <div class="center">
    <div style="font-size:14px;font-weight:700;">${escHtml(ret.store_name || "Retail Store")}</div>
    <div style="font-size:11px;margin-top:2px;">RMA #: <strong>${escHtml(ret.rma_number)}</strong></div>
    ${ret.credit_note_number ? `<div style="font-size:11px;">Credit Note #: <strong>${escHtml(ret.credit_note_number)}</strong></div>` : ""}
    <div style="font-size:10.5px;color:#475569;">Order #: ${escHtml(ret.order_number)}</div>
    <div style="font-size:10.5px;color:#475569;">Date: ${escHtml(formatDateTime(ret.refunded_at || ret.inspected_at || ret.created_at))}</div>
  </div>
  <div class="dashed"></div>
  <div style="font-size:11px;">
    <div>Customer: <strong>${escHtml(ret.requester_name || "Customer")}</strong></div>
    ${ret.requester_phone ? `<div>Phone: ${escHtml(ret.requester_phone)}</div>` : ""}
    <div>Reason: ${escHtml((ret.reason_code || "Return").replaceAll("_", " "))}</div>
  </div>
  ${lineRows ? `<div class="dashed"></div><table>${lineRows}</table>` : ""}
  <div class="dashed"></div>
  <div class="row" style="font-size:13.5px;font-weight:700;">
    <span>REFUND TOTAL</span>
    <span>${escHtml(formatInr(ret.refund_amount_paise))}</span>
  </div>
  <div class="row" style="font-size:10.5px;color:#475569;">
    <span>Settlement Method</span>
    <span>${escHtml(formatRefundMethod(ret.refund_method))}</span>
  </div>
  ${ret.refund_reference ? `<div class="row" style="font-size:10.5px;color:#475569;"><span>Reference</span><span>${escHtml(ret.refund_reference)}</span></div>` : ""}
  <div class="dashed"></div>
  <div class="center" style="font-size:10px;color:#475569;margin-top:10px;">
    Customer Signature: ___________________
  </div>
  <script>window.onload=function(){window.focus();window.print();};</script>
</body>
</html>`);
    popup.document.close();
  }

  async function handlePrintCreditNote(ret: OrderReturnRecord) {
    setPrintingReturnId(ret.id);
    try {
      const sid = ret.store_id || activeStoreId;
      const agentUp = await checkAgentStatus();
      if (agentUp && sid) {
        try {
          const res = await fetch(
            `/api/v1/stores/${encodeURIComponent(sid)}/returns/${encodeURIComponent(ret.id)}/print`,
            {
              method: "POST",
              credentials: "include",
              headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                "X-XSRF-TOKEN": readXsrfToken(),
              },
            },
          );
          if (res.ok) {
            showToast(`Credit Note for ${ret.rma_number} sent to thermal printer.`, "ok");
            return;
          }
        } catch {
          // Fall through to browser thermal print fallback
        }
      }
      openCreditNoteThermalPopup(ret);
    } finally {
      setPrintingReturnId(null);
    }
  }

  // Live computed refund total inside inspection drawer
  const computedInspectRefundPaise = useMemo(() => {
    if (!activeReturn) return 0;
    const reqType = (activeReturn.request_type || "return_refund").toLowerCase();
    if (reqType === "replacement") return 0;
    if (reqType === "refund_only") {
      return Number(activeReturn.refund_amount_paise || 0);
    }
    const lines = activeReturn.lines ?? [];
    if (lines.length === 0) return Number(activeReturn.refund_amount_paise || 0);
    const total = lines.reduce((acc, ln) => {
      const q = inspectQtys[ln.id] ?? { restock: "0", damaged: "0" };
      const qty = Math.max(0, Number(q.restock) || 0) + Math.max(0, Number(q.damaged) || 0);
      return acc + Math.round(qty * Number(ln.unit_price_paise || 0));
    }, 0);
    return total;
  }, [activeReturn, inspectQtys]);

  const effectiveRefundPaise = useMemo(() => {
    if (manualRefundOverrideRupees !== null && manualRefundOverrideRupees.trim() !== "") {
      const parsed = parseFloat(manualRefundOverrideRupees);
      if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed * 100);
    }
    return computedInspectRefundPaise;
  }, [manualRefundOverrideRupees, computedInspectRefundPaise]);

  async function handleReviewDecision(action: "approve" | "reject") {
    if (!activeReturn) return;
    if (action === "reject" && !reviewNotes.trim()) {
      setRejectNoteError("Please enter a rejection reason — customers will see this in their order history.");
      showToast("Enter a rejection reason before rejecting the request.", "warning");
      return;
    }
    setRejectNoteError(null);
    setActionBusy(true);
    try {
      const res = await fetch(`/api/v1/order-returns/${encodeURIComponent(activeReturn.id)}/review`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({
          action,
          review_notes: reviewNotes.trim() || null,
          refund_method: reviewRefundMethod,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: OrderReturnRecord;
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        showToast(body?.error?.message || "Could not update return status.", "error");
        return;
      }

      showToast(
        action === "approve"
          ? `${activeReturn.rma_number} approved. Ready for inspection & settlement.`
          : `${activeReturn.rma_number} rejected and customer notified.`,
        "ok",
      );

      await loadReturns();
      if (action === "approve") {
        const updated: OrderReturnRecord = {
          ...activeReturn,
          ...(body?.data ?? {}),
          status: body?.data?.status || "approved",
          review_notes: reviewNotes.trim() || activeReturn.review_notes,
          refund_method: reviewRefundMethod,
          reviewed_at: body?.data?.reviewed_at || new Date().toISOString(),
        };
        setActiveReturn(updated);
        hydrateDrawerForm(updated);
      } else {
        setActiveReturn(null);
      }
    } catch {
      showToast("Network error while submitting review decision.", "error");
    } finally {
      setActionBusy(false);
    }
  }

  async function handleInspectAndRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!activeReturn) return;
    setActionBusy(true);
    try {
      const reqType = (activeReturn.request_type || "return_refund").toLowerCase();
      const linesPayload = (activeReturn.lines ?? []).map((ln) => {
        const q = inspectQtys[ln.id] ?? { restock: "0", damaged: "0" };
        const restock = Math.max(0, Number(q.restock) || 0);
        const damaged = Math.max(0, Number(q.damaged) || 0);
        return {
          line_id: ln.id,
          qty_restocked: restock,
          qty_damaged: damaged,
          disposition: damaged > 0 && restock <= 0 ? "damaged" : "saleable",
        };
      });

      const sendInspect = async (methodToSend: RefundMethodValue | "none") =>
        fetch(`/api/v1/order-returns/${encodeURIComponent(activeReturn.id)}/inspect-refund`, {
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
            refund_amount_paise: reqType === "replacement" ? 0 : effectiveRefundPaise,
            notes: inspectNotes.trim() || null,
            lines: linesPayload,
          }),
        });

      let res = await sendInspect(reqType === "replacement" ? "none" : inspectRefundMethod);
      // Graceful fallback if store_wallet maps to store_credit_khata on backend
      if (res.status === 422 && reqType !== "replacement" && inspectRefundMethod === "store_wallet") {
        res = await sendInspect("store_credit_khata");
      }

      const body = (await res.json().catch(() => null)) as {
        data?: { return?: OrderReturnRecord; lines?: ReturnLineItem[] } | OrderReturnRecord;
        error?: { message?: string };
      } | null;

      if (!res.ok) {
        showToast(body?.error?.message || "Failed to finalize inspection & refund.", "error");
        return;
      }

      showToast(
        reqType === "replacement"
          ? `Replacement completed for ${activeReturn.rma_number}. Inventory updated.`
          : `Refund of ${formatInr(effectiveRefundPaise)} issued for ${activeReturn.rma_number}. Stock and ledger updated.`,
        "ok",
      );

      await loadReturns();
      setActiveReturn(null);
    } catch {
      showToast("Network error while finalizing return.", "error");
    } finally {
      setActionBusy(false);
    }
  }

  const activeEvidence = useMemo(
    () => parseEvidenceUrls(activeReturn?.evidence_urls),
    [activeReturn?.evidence_urls],
  );

  const activeIsCod = isCodPayment(activeReturn?.order_payment_method);
  const activeReqType = (activeReturn?.request_type || "return_refund").toLowerCase();
  const activeStatus = (activeReturn?.status || "").toLowerCase();

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={<RotateCcw className="size-5" />}
        title="Returns & Refunds"
        description="Review customer return requests, inspect returned goods, and issue verified refunds."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/online-store/settings?tab=returns"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <Settings className="size-3.5 text-accent" />
              <span>Return Policy Rules</span>
            </Link>
            <Button type="button" variant="secondary" size="md" onClick={() => void loadReturns()}>
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
          </div>
        }
      />

      {/* Policy OFF Informational Banner */}
      {policy && policy.enabled === false ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50/80 px-5 py-4 text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300">
              <Info className="size-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold">
                Online Returns &amp; Refunds is currently OFF for storefront customers
              </p>
              <p className="mt-0.5 text-[12.5px] opacity-85">
                Customers cannot submit new online return requests while disabled. You can still review and settle any existing RMAs below, or enable customer returns in Online Store settings.
              </p>
            </div>
          </div>
          <Link
            href="/online-store/settings?tab=returns"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
          >
            <span>Enable in Policy Settings</span>
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
      ) : null}

      {/* Filter Bar + View Switcher (No KPI cards, matching Orders layout) */}
      <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Status Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: "All", count: statusCounts.total },
                { id: "requested", label: "Pending Review", count: statusCounts.pending },
                { id: "approved", label: "Approved", count: statusCounts.approved },
                { id: "inspected", label: "Inspected", count: statusCounts.inspected },
                { id: "refunded", label: "Refunded", count: statusCounts.refunded },
                { id: "rejected", label: "Rejected", count: statusCounts.rejected },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-semibold transition ${
                    active
                      ? "border-accent bg-accent text-accent-ink shadow-xs"
                      : "border-line bg-bg/60 text-muted hover:text-ink"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold ${
                      active ? "bg-white/20 text-accent-ink" : "bg-surface text-muted"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Cards / Table Segmented Switcher (Card View Default) */}
          <div className="inline-flex items-center rounded-xl border border-line bg-bg p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold transition ${
                viewMode === "cards"
                  ? "bg-surface text-accent shadow-2xs"
                  : "text-muted hover:text-ink"
              }`}
            >
              <LayoutGrid className="size-3.5" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold transition ${
                viewMode === "table"
                  ? "bg-surface text-accent shadow-2xs"
                  : "text-muted hover:text-ink"
              }`}
            >
              <List className="size-3.5" />
              <span>List</span>
            </button>
          </div>
        </div>

        {/* Secondary Filters Row: Search + Request Type + Refund Method + Evidence Chip + Reset */}
        <div className="flex flex-wrap items-center gap-2.5 border-t border-line/70 pt-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search RMA #, Order #, Customer, Phone, Reason..."
              className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-8 text-[12.5px] text-ink outline-none focus:border-accent"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-muted hover:text-ink"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <select
            aria-label="Filter by request type"
            value={requestTypeFilter}
            onChange={(e) => setRequestTypeFilter(e.target.value as typeof requestTypeFilter)}
            className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-3 text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
          >
            <option value="all">All Request Types</option>
            <option value="return_refund">Return &amp; Refund</option>
            <option value="refund_only">Refund Only</option>
            <option value="replacement">Replacement</option>
          </select>

          <select
            aria-label="Filter by refund method"
            value={refundMethodFilter}
            onChange={(e) => setRefundMethodFilter(e.target.value as typeof refundMethodFilter)}
            className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-3 text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
          >
            <option value="all">All Refund Methods</option>
            <option value="original_gateway">Original Gateway</option>
            <option value="store_wallet">Store Credit / Wallet</option>
            <option value="upi">Manual UPI</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="cash">Cash</option>
          </select>

          <button
            type="button"
            onClick={() => setOnlyWithPhotos((v) => !v)}
            className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-semibold transition ${
              onlyWithPhotos
                ? "border-teal-300 bg-teal-50 text-teal-800 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-200"
                : "border-line bg-bg text-muted hover:text-ink"
            }`}
          >
            <Camera className="size-3.5" />
            <span>With Photos</span>
          </button>

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-muted transition hover:text-ink"
            >
              <X className="size-3.5" />
              <span>Reset</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Error State */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <div className="flex items-center gap-2.5 text-[13px] font-medium">
            <AlertCircle className="size-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadReturns()}>
            Retry
          </Button>
        </div>
      ) : null}

      {/* Loading / Empty / Default Card View / List View */}
      {loading && returnsList.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-64 animate-pulse rounded-2xl border border-line bg-surface" />
          ))}
        </div>
      ) : visibleReturns.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface px-6 py-16 text-center">
          <div className="grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent">
            <RotateCcw className="size-6" />
          </div>
          <h3 className="mt-4 text-[15px] font-semibold text-ink">No return requests found</h3>
          <p className="mt-1 max-w-md text-[13px] text-muted">
            {hasActiveFilters
              ? "Try adjusting your status, type, refund method, or search filters to view other return requests."
              : "When customers submit return, refund, or replacement requests on delivered orders, they will appear here for your approval."}
          </p>
          {hasActiveFilters ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="mt-4"
              onClick={resetAllFilters}
            >
              Reset Filters
            </Button>
          ) : null}
        </div>
      ) : viewMode === "cards" ? (
        /* DEFAULT CARD VIEW — Sleek, Scannable Returns & Refunds Cards */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visibleReturns.map((ret) => {
            const st = getReturnStatusPill(ret.status);
            const rt = formatRequestType(ret.request_type);
            const accent = getReturnCardAccent(ret.status);
            const refStatus = getRefundStatusChip(ret.refund_status);
            const photos = parseEvidenceUrls(ret.evidence_urls);
            const totalQty = (ret.lines ?? []).reduce((s, l) => s + Number(l.qty_requested || 0), 0);
            const stLower = (ret.status || "").toLowerCase();
            const isPendingReview = stLower === "requested" || stLower === "pending";
            const isNeedsInspect = stLower === "approved" || stLower === "inspected";
            const isReplacement = (ret.request_type || "").toLowerCase() === "replacement";
            const relTime = formatRelativeTime(ret.created_at);
            const itemsSummary =
              ret.lines && ret.lines.length > 0
                ? ret.lines
                    .slice(0, 2)
                    .map((ln) => `${ln.qty_requested}× ${ln.name_snapshot}`)
                    .join(", ") + (ret.lines.length > 2 ? ` +${ret.lines.length - 2} more` : "")
                : `${totalQty || 1} item`;

            return (
              <article
                key={ret.id}
                className={`group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs transition hover:shadow-md ${accent.ring}`}
              >
                {/* Top Status Gradient Strip */}
                <div className={`h-1 w-full ${accent.bar}`} />

                <div className="flex flex-1 flex-col p-4">
                  {/* Row 1: RMA Emblem + Title + Status Pill */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`grid size-9 shrink-0 place-items-center rounded-xl ${accent.emblemBg} ${accent.emblemText}`}
                      >
                        {isReplacement ? (
                          <RefreshCw className="size-4" />
                        ) : (ret.request_type || "").toLowerCase() === "refund_only" ? (
                          <Wallet className="size-4" />
                        ) : (
                          <RotateCcw className="size-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => void openReturnDrawer(ret, "view")}
                          className="num block truncate cursor-pointer font-mono text-[14px] font-bold leading-tight text-ink transition hover:text-accent"
                        >
                          {ret.rma_number}
                        </button>
                        <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted">
                          <Link
                            href={`/orders/${encodeURIComponent(ret.order_id)}`}
                            className="inline-flex shrink-0 items-center gap-0.5 font-mono font-semibold text-accent hover:underline"
                          >
                            <span>{ret.order_number}</span>
                            <ExternalLink className="size-2.5 opacity-75" />
                          </Link>
                          <span className="text-line">•</span>
                          <span className="truncate whitespace-nowrap">
                            {relTime || formatShortDate(ret.created_at)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${st.cls}`}
                    >
                      <span className={`size-1.5 rounded-full ${st.dot}`} />
                      {st.label}
                    </span>
                  </div>

                  {/* Row 2: Clean Customer + Phone Line */}
                  <div className="mt-3.5 flex items-center justify-between gap-2 text-[12.5px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <User className="size-3.5 shrink-0 text-muted" />
                      <span className="truncate font-semibold text-ink">
                        {ret.requester_name || "Customer"}
                      </span>
                      {ret.requester_phone ? (
                        <span className="shrink-0 text-[11.5px] text-muted">
                          · {ret.requester_phone}
                        </span>
                      ) : null}
                    </div>
                    {photos.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setLightbox({ urls: photos, index: 0 })}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10.5px] font-semibold text-teal-800 transition hover:bg-teal-100 dark:border-teal-800/70 dark:bg-teal-950/60 dark:text-teal-200"
                      >
                        <Camera className="size-2.5" />
                        <span>{photos.length}</span>
                      </button>
                    ) : null}
                  </div>

                  {/* Row 3: Request Type Pill + Window Flag + Concise Item Summary */}
                  <div className="mt-2 flex items-center gap-2 text-[12.5px]">
                    <span
                      className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${rt.cls}`}
                    >
                      {rt.label}
                    </span>
                    {ret.within_return_window === false ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
                        <Clock className="size-2.5" />
                        Outside {ret.return_window_days ?? policy?.returnWindowDays ?? 7}d
                      </span>
                    ) : null}
                    <span className="truncate font-medium text-ink" title={itemsSummary}>
                      {itemsSummary}
                    </span>
                  </div>

                  {/* Row 4: Clean Left-Accented Reason & Note Strip (no heavy box-in-box) */}
                  <div className={`mt-3 rounded-r-xl border-l-2 bg-bg/60 py-2 pl-3 pr-2.5 ${accent.quoteBorder}`}>
                    <p className="truncate text-[12px] font-semibold capitalize text-ink">
                      {(ret.reason_code || "Return requested").replaceAll("_", " ")}
                    </p>
                    {ret.customer_notes ? (
                      <p className="mt-0.5 line-clamp-1 text-[11.5px] text-muted">
                        &ldquo;{ret.customer_notes}&rdquo;
                      </p>
                    ) : ret.review_notes ? (
                      <p className="mt-0.5 line-clamp-1 text-[11.5px] text-muted">
                        Note: {ret.review_notes}
                      </p>
                    ) : null}
                  </div>

                  {/* Row 5: Clean Hairline Financial Summary */}
                  <div className="mt-auto pt-3.5">
                    <div className="flex items-end justify-between gap-3 border-t border-line/80 pt-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="num text-[18px] font-bold leading-none text-ink">
                            {isReplacement ? "Replacement" : formatInr(ret.refund_amount_paise)}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] font-medium text-muted">
                          {refStatus.label}
                          {ret.order_payment_method
                            ? ` · Paid ${ret.order_payment_method.replaceAll("_", " ").toUpperCase()}`
                            : ""}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="inline-flex items-center gap-1 rounded-lg bg-bg px-2 py-1 text-[11px] font-semibold text-ink">
                          <Wallet className="size-3 text-muted" />
                          <span>{formatRefundMethod(ret.refund_method)}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Row 6: Balanced View + Print Credit Note + Review / Inspect Actions */}
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void openReturnDrawer(ret, "view")}
                      className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink transition hover:bg-bg"
                    >
                      <Eye className="size-3.5 text-muted" />
                      <span>View</span>
                    </button>
                    <button
                      type="button"
                      disabled={printingReturnId === ret.id}
                      onClick={() => void handlePrintCreditNote(ret)}
                      title="Print Credit Note"
                      aria-label="Print Credit Note"
                      className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
                    >
                      <Printer className="size-3.5 text-accent" />
                      <span className="hidden sm:inline">Print Credit Note</span>
                    </button>

                    {isPendingReview ? (
                      <button
                        type="button"
                        onClick={() => void openReturnDrawer(ret, "action")}
                        className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[12.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                      >
                        <ShieldCheck className="size-3.5" />
                        <span>Review</span>
                      </button>
                    ) : isNeedsInspect ? (
                      <button
                        type="button"
                        onClick={() => void openReturnDrawer(ret, "action")}
                        className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-teal-600 px-3 text-[12.5px] font-semibold text-white shadow-xs transition hover:bg-teal-700"
                      >
                        <PackageCheck className="size-3.5" />
                        <span>{isReplacement ? "Complete" : "Inspect & Refund"}</span>
                      </button>
                    ) : (
                      <Link
                        href={`/orders/${encodeURIComponent(ret.order_id)}`}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-accent transition hover:bg-accent-soft/40"
                      >
                        <span>View Order</span>
                        <ArrowRight className="size-3.5" />
                      </Link>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* LIST / TABLE VIEW */
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-[13px]">
              <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3">RMA # &amp; Date</th>
                  <th className="px-4 py-3">Order #</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Items</th>
                  <th className="px-4 py-3">Type &amp; Reason</th>
                  <th className="px-4 py-3 text-right">Refund Amount &amp; Method</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visibleReturns.map((ret) => {
                  const st = getReturnStatusPill(ret.status);
                  const rt = formatRequestType(ret.request_type);
                  const photos = parseEvidenceUrls(ret.evidence_urls);
                  const lineCount = ret.lines?.length ?? 0;
                  const totalQty = (ret.lines ?? []).reduce((s, l) => s + Number(l.qty_requested || 0), 0);
                  const stLower = (ret.status || "").toLowerCase();

                  return (
                    <tr
                      key={ret.id}
                      className="transition hover:bg-bg/45"
                    >
                      <td className="px-4 py-3.5 align-top">
                        <button
                          type="button"
                          onClick={() => void openReturnDrawer(ret, "view")}
                          className="cursor-pointer font-mono text-[13px] font-semibold text-accent hover:underline"
                        >
                          {ret.rma_number}
                        </button>
                        <div className="mt-0.5 text-[11.5px] text-muted">{formatShortDate(ret.created_at)}</div>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <Link
                          href={`/orders/${encodeURIComponent(ret.order_id)}`}
                          className="inline-flex items-center gap-1 font-mono text-[12.5px] font-semibold text-ink hover:text-accent hover:underline"
                        >
                          <span>{ret.order_number}</span>
                          <ExternalLink className="size-3 opacity-60" />
                        </Link>
                        {ret.store_name ? (
                          <div className="mt-0.5 text-[11.5px] text-muted">{ret.store_name}</div>
                        ) : null}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <div className="font-semibold text-ink">{ret.requester_name || "Customer"}</div>
                        {ret.requester_phone ? (
                          <div className="mt-0.5 text-[11.5px] text-muted">{ret.requester_phone}</div>
                        ) : null}
                      </td>

                      <td className="px-4 py-3.5 align-top max-w-[200px]">
                        <div className="font-medium text-ink truncate">
                          {ret.lines && ret.lines.length > 0
                            ? ret.lines[0].name_snapshot +
                              (ret.lines.length > 1 ? ` +${ret.lines.length - 1} more` : "")
                            : "—"}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-muted">
                          {lineCount} {lineCount === 1 ? "line" : "lines"} · Qty {totalQty}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top max-w-[230px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${rt.cls}`}
                          >
                            {rt.label}
                          </span>
                          {photos.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => setLightbox({ urls: photos, index: 0 })}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10.5px] font-semibold text-teal-800 dark:border-teal-800/70 dark:bg-teal-950/60 dark:text-teal-200"
                            >
                              <Camera className="size-3" />
                              {photos.length}
                            </button>
                          ) : null}
                        </div>
                        <div className="mt-1 truncate text-[12px] text-muted capitalize">
                          {(ret.reason_code || "Return requested").replaceAll("_", " ")}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top text-right">
                        <div className="num font-semibold text-ink">
                          {(ret.request_type || "").toLowerCase() === "replacement"
                            ? "Replacement"
                            : formatInr(ret.refund_amount_paise)}
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-muted">
                          {formatRefundMethod(ret.refund_method)}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold whitespace-nowrap ${st.cls}`}
                        >
                          <span className={`size-1.5 rounded-full ${st.dot}`} />
                          {st.label}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 align-top text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={printingReturnId === ret.id}
                            onClick={() => void handlePrintCreditNote(ret)}
                          >
                            <Printer className="size-3.5" />
                            <span>Print Credit Note</span>
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => void openReturnDrawer(ret, "view")}
                          >
                            <Eye className="size-3.5" />
                            <span>View</span>
                          </Button>
                          {stLower === "requested" || stLower === "pending" ? (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={() => void openReturnDrawer(ret, "action")}
                            >
                              Review
                            </Button>
                          ) : stLower === "approved" || stLower === "inspected" ? (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={() => void openReturnDrawer(ret, "action")}
                            >
                              {(ret.request_type || "").toLowerCase() === "replacement"
                                ? "Complete"
                                : "Inspect & Refund"}
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Review & Inspect/Refund Slide-Over Drawer */}
      {activeReturn ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget && !actionBusy) setActiveReturn(null);
          }}
        >
          <aside className="flex h-full w-full max-w-2xl flex-col border-l border-line bg-surface shadow-2xl">
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[16px] font-bold text-ink">
                    {activeReturn.rma_number}
                  </span>
                  {(() => {
                    const st = getReturnStatusPill(activeReturn.status);
                    return (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${st.cls}`}
                      >
                        <span className={`size-1.5 rounded-full ${st.dot}`} />
                        {st.label}
                      </span>
                    );
                  })()}
                  {(() => {
                    const rt = formatRequestType(activeReturn.request_type);
                    return (
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${rt.cls}`}
                      >
                        {rt.label}
                      </span>
                    );
                  })()}
                  {(() => {
                    const rawDays = activeReturn.return_window_days ?? policy?.returnWindowDays ?? null;
                    const windowDays =
                      rawDays != null && Number.isFinite(Number(rawDays)) && Number(rawDays) > 0
                        ? Math.round(Number(rawDays))
                        : null;
                    if (typeof activeReturn.within_return_window === "boolean") {
                      return (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                            activeReturn.within_return_window
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300"
                          }`}
                        >
                          <Clock className="size-3" />
                          {activeReturn.within_return_window
                            ? windowDays
                              ? `Within ${windowDays}d return window`
                              : "Within return window"
                            : windowDays
                              ? `Outside ${windowDays}d return window`
                              : "Outside return window"}
                        </span>
                      );
                    }
                    if (windowDays != null) {
                      return (
                        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-medium text-muted tabular-nums">
                          <Clock className="size-3" />
                          {windowDays}-day return window
                        </span>
                      );
                    }
                    return null;
                  })()}
                </div>
                <p className="text-[12.5px] text-muted">
                  Requested {formatDateTime(activeReturn.created_at)}
                  {activeReturn.store_name ? ` · ${activeReturn.store_name}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={printingReturnId === activeReturn.id}
                  onClick={() => void handlePrintCreditNote(activeReturn)}
                  className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
                >
                  <Printer className="size-3.5 text-accent" />
                  <span>Print Credit Note</span>
                </button>
                <button
                  type="button"
                  aria-label="Close return drawer"
                  disabled={actionBusy}
                  onClick={() => setActiveReturn(null)}
                  className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-xl border border-line bg-bg text-muted transition hover:text-ink"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            {/* Drawer Scroll Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {detailLoading ? (
                <div className="flex items-center gap-2 rounded-xl border border-line bg-bg/50 px-3.5 py-2 text-[12px] text-muted">
                  <RefreshCw className="size-3.5 animate-spin text-accent" />
                  <span>Syncing latest RMA details...</span>
                </div>
              ) : null}

              {/* Order & Customer Snapshot */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-bg/50 p-4 space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Order Snapshot
                  </span>
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      href={`/orders/${encodeURIComponent(activeReturn.order_id)}`}
                      className="inline-flex items-center gap-1 font-mono text-[14px] font-bold text-accent hover:underline"
                    >
                      <span>{activeReturn.order_number}</span>
                      <ExternalLink className="size-3.5" />
                    </Link>
                    {activeReturn.order_total_paise != null ? (
                      <span className="num text-[13px] font-semibold text-ink">
                        {formatInr(activeReturn.order_total_paise)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[12px] text-muted">
                    <span className="inline-flex items-center gap-1">
                      <CreditCard className="size-3.5" />
                      <strong className="uppercase text-ink">
                        {(activeReturn.order_payment_method || "online").replaceAll("_", " ")}
                      </strong>
                    </span>
                    {activeReturn.order_payment_status ? (
                      <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium capitalize text-ink">
                        {activeReturn.order_payment_status.replaceAll("_", " ")}
                      </span>
                    ) : null}
                  </div>
                  {(activeReturn.order_delivered_at ||
                    (activeReturn.return_window_days != null && activeReturn.return_window_days > 0)) ? (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11.5px] text-muted tabular-nums">
                      <Clock className="size-3 shrink-0" />
                      {activeReturn.order_delivered_at ? (
                        <span>Delivered {formatShortDate(activeReturn.order_delivered_at)}</span>
                      ) : null}
                      {activeReturn.order_delivered_at &&
                      activeReturn.return_window_days != null &&
                      activeReturn.return_window_days > 0 ? (
                        <span>·</span>
                      ) : null}
                      {activeReturn.return_window_days != null && activeReturn.return_window_days > 0 ? (
                        <span>{Math.round(activeReturn.return_window_days)}-day return window</span>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="rounded-xl border border-line bg-bg/50 p-4 space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Customer
                  </span>
                  <div className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
                    <User className="size-3.5 text-accent" />
                    <span>{activeReturn.requester_name || "Customer"}</span>
                  </div>
                  {activeReturn.requester_phone ? (
                    <a
                      href={`tel:${activeReturn.requester_phone}`}
                      className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted hover:text-accent"
                    >
                      <Phone className="size-3.5" />
                      <span>{activeReturn.requester_phone}</span>
                    </a>
                  ) : null}
                  <div className="text-[12px] text-muted">
                    Preferred settlement:{" "}
                    <strong className="text-ink">{formatRefundMethod(activeReturn.refund_method)}</strong>
                  </div>
                </div>
              </div>

              {/* Reason & Customer Notes */}
              <div className="rounded-xl border border-line bg-bg/40 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Customer Return Reason
                  </span>
                  <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11.5px] font-semibold capitalize text-ink">
                    {(activeReturn.reason_code || "Other").replaceAll("_", " ")}
                  </span>
                </div>
                {activeReturn.customer_notes ? (
                  <p className="rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[13px] leading-relaxed text-ink">
                    &ldquo;{activeReturn.customer_notes}&rdquo;
                  </p>
                ) : (
                  <p className="text-[12.5px] text-muted">No additional note provided by the customer.</p>
                )}
              </div>

              {/* Evidence Photo Gallery */}
              {activeEvidence.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                      <ImageIcon className="size-4 text-accent" />
                      <span>Customer Photo Evidence ({activeEvidence.length})</span>
                    </h4>
                    <span className="text-[11.5px] text-muted">Click any photo to inspect full size</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                    {activeEvidence.map((url, idx) => (
                      <button
                        key={`${url}-${idx}`}
                        type="button"
                        onClick={() => setLightbox({ urls: activeEvidence, index: idx })}
                        className="group relative aspect-square overflow-hidden rounded-xl border border-line bg-bg cursor-pointer"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={url}
                          alt={`Return evidence ${idx + 1}`}
                          className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                        />
                        <span className="absolute inset-0 flex items-center justify-center bg-slate-950/0 text-white opacity-0 transition group-hover:bg-slate-950/35 group-hover:opacity-100">
                          <Eye className="size-5" />
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Itemized Return Lines Table */}
              <div className="space-y-2">
                <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                  <Package className="size-4 text-accent" />
                  <span>Returned Items ({activeReturn.lines?.length ?? 0})</span>
                </h4>
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left text-[12.5px]">
                    <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      <tr>
                        <th className="px-3.5 py-2.5">Item</th>
                        <th className="px-3 py-2.5 text-center">Req Qty</th>
                        <th className="px-3 py-2.5 text-right">Unit Price</th>
                        <th className="px-3.5 py-2.5 text-right">Line Refund</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(activeReturn.lines ?? []).map((ln) => (
                        <tr key={ln.id}>
                          <td className="px-3.5 py-2.5">
                            <div className="font-semibold text-ink">{ln.name_snapshot}</div>
                            {Number(ln.qty_restocked || 0) > 0 || Number(ln.qty_damaged || 0) > 0 ? (
                              <div className="mt-0.5 text-[11px] text-muted">
                                Restocked: {ln.qty_restocked ?? 0} · Damaged: {ln.qty_damaged ?? 0}
                              </div>
                            ) : null}
                          </td>
                          <td className="num px-3 py-2.5 text-center font-medium text-ink">
                            {ln.qty_requested}
                          </td>
                          <td className="num px-3 py-2.5 text-right text-muted">
                            {formatInr(ln.unit_price_paise)}
                          </td>
                          <td className="num px-3.5 py-2.5 text-right font-semibold text-ink">
                            {formatInr(ln.line_refund_paise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* STAGE 1: REVIEW PANEL (when status === 'requested') */}
              {(activeStatus === "requested" || activeStatus === "pending") ? (
                <div
                  ref={actionSectionRef}
                  className="rounded-2xl border-2 border-amber-300/80 bg-amber-50/35 p-5 dark:border-amber-700/70 dark:bg-amber-950/20 space-y-4"
                >
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-300" />
                    <div>
                      <h4 className="text-[14px] font-semibold text-ink">Review Return Request</h4>
                      <p className="text-[12px] text-muted">
                        Approve to accept this return for inspection/settlement, or reject with a clear explanation visible to the customer.
                      </p>
                    </div>
                  </div>

                  {activeReqType !== "replacement" ? (
                    <div>
                      <label htmlFor="review-refund-method" className="block text-[12px] font-semibold text-ink">
                        Refund Settlement Method (Optional Override)
                      </label>
                      <select
                        id="review-refund-method"
                        value={reviewRefundMethod}
                        onChange={(e) => setReviewRefundMethod(e.target.value as RefundMethodValue)}
                        className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink outline-none focus:border-accent"
                      >
                        <option value="original_gateway" disabled={activeIsCod}>
                          Original Payment Gateway {activeIsCod ? "(Unavailable for COD orders)" : ""}
                        </option>
                        <option value="store_wallet">Store Credit / Wallet</option>
                        <option value="upi">Manual UPI</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="cash">Cash</option>
                      </select>
                    </div>
                  ) : null}

                  <div>
                    <label htmlFor="review-decision-notes" className="block text-[12px] font-semibold text-ink">
                      Review / Decision Notes
                    </label>
                    <textarea
                      id="review-decision-notes"
                      rows={3}
                      value={reviewNotes}
                      onChange={(e) => {
                        setReviewNotes(e.target.value);
                        if (rejectNoteError) setRejectNoteError(null);
                      }}
                      placeholder="Add pickup instructions for approval, or explain clearly why this request is rejected..."
                      className={`mt-1.5 w-full rounded-xl border bg-surface px-3 py-2.5 text-[13px] text-ink outline-none focus:border-accent ${
                        rejectNoteError ? "border-rose-400" : "border-line"
                      }`}
                    />
                    <p className="mt-1 text-[11.5px] text-muted">
                      Required when rejecting. Customer will see this rejection reason in their order history.
                    </p>
                    {rejectNoteError ? (
                      <p className="mt-1 text-[12px] font-medium text-rose-600 dark:text-rose-400">
                        {rejectNoteError}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleReviewDecision("reject")}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-300 bg-surface px-4 text-[13px] font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/50"
                    >
                      <Ban className="size-4" />
                      <span>Reject Request</span>
                    </button>
                    <Button
                      type="button"
                      variant="primary"
                      size="lg"
                      disabled={actionBusy}
                      onClick={() => void handleReviewDecision("approve")}
                    >
                      <Check className="size-4" />
                      <span>{actionBusy ? "Processing..." : "Approve Return Request"}</span>
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* STAGE 2: INSPECT & REFUND PANEL (when status === 'approved' || status === 'inspected') */}
              {(activeStatus === "approved" || activeStatus === "inspected") ? (
                <div ref={actionSectionRef}>
                <form
                  onSubmit={(e) => void handleInspectAndRefund(e)}
                  className="rounded-2xl border-2 border-accent/30 bg-accent-soft/25 p-5 space-y-4"
                >
                  <div className="flex items-start gap-2.5">
                    <PackageCheck className="mt-0.5 size-5 shrink-0 text-accent" />
                    <div>
                      <h4 className="text-[14px] font-semibold text-ink">
                        {activeReqType === "replacement"
                          ? "Inspect Returned Goods & Complete Replacement"
                          : "Inspect Returned Goods & Issue Refund"}
                      </h4>
                      <p className="text-[12px] text-muted">
                        {activeReqType === "refund_only"
                          ? "Refund Only request — restock quantities default to 0 since no physical item pickup is required."
                          : "Split received quantities between saleable inventory restock and damaged/write-off buckets before issuing settlement."}
                      </p>
                    </div>
                  </div>

                  {/* Per-line Inspection Controls */}
                  <div className="space-y-2.5">
                    {(activeReturn.lines ?? []).map((ln) => {
                      const val = inspectQtys[ln.id] ?? { restock: "0", damaged: "0" };
                      return (
                        <div
                          key={ln.id}
                          className="rounded-xl border border-line bg-surface p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-[12.5px]">
                            <span className="font-semibold text-ink">{ln.name_snapshot}</span>
                            <span className="text-[11.5px] text-muted">
                              Approved Qty: <strong className="text-ink">{ln.qty_approved ?? ln.qty_requested}</strong> ·{" "}
                              {formatInr(ln.unit_price_paise)} each
                            </span>
                          </div>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <label className="block text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                              Restock to Inventory (Saleable qty)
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
                                className="num mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-semibold text-ink outline-none focus:border-accent"
                              />
                            </label>
                            <label className="block text-[11.5px] font-semibold text-amber-700 dark:text-amber-300">
                              Damaged / Write-off qty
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
                                className="num mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-semibold text-ink outline-none focus:border-accent"
                              />
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Refund Method & Reference */}
                  {activeReqType !== "replacement" ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="inspect-refund-method" className="block text-[12px] font-semibold text-ink">
                          Refund Settlement Method
                        </label>
                        <select
                          id="inspect-refund-method"
                          value={inspectRefundMethod}
                          onChange={(e) => setInspectRefundMethod(e.target.value as RefundMethodValue)}
                          className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
                        >
                          <option value="original_gateway" disabled={activeIsCod}>
                            Original Payment Gateway {activeIsCod ? "(Disabled for COD)" : ""}
                          </option>
                          <option value="store_wallet">Store Credit / Wallet</option>
                          <option value="upi">Manual UPI</option>
                          <option value="bank_transfer">Bank Transfer</option>
                          <option value="cash">Cash</option>
                        </select>
                        {activeIsCod ? (
                          <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                            COD order detected — Original Payment Gateway is disabled.
                          </p>
                        ) : null}
                      </div>

                      <div>
                        <label htmlFor="inspect-refund-ref" className="block text-[12px] font-semibold text-ink">
                          Refund Transaction Reference (Optional)
                        </label>
                        <input
                          id="inspect-refund-ref"
                          type="text"
                          value={inspectRefundRef}
                          onChange={(e) => setInspectRefundRef(e.target.value)}
                          placeholder="e.g. UTR / Gateway Refund ID"
                          className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none focus:border-accent"
                        />
                      </div>
                    </div>
                  ) : null}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="inspect-notes" className="block text-[12px] font-semibold text-ink">
                        Inspection / Settlement Notes (Optional)
                      </label>
                      <input
                        id="inspect-notes"
                        type="text"
                        value={inspectNotes}
                        onChange={(e) => setInspectNotes(e.target.value)}
                        placeholder="Seal verified, outer carton crushed..."
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none focus:border-accent"
                      />
                    </div>

                    {activeReqType !== "replacement" ? (
                      <div>
                        <label htmlFor="inspect-amount-override" className="block text-[12px] font-semibold text-ink">
                          Refund Amount (₹)
                        </label>
                        <input
                          id="inspect-amount-override"
                          type="number"
                          min="0"
                          step="0.01"
                          value={
                            manualRefundOverrideRupees !== null
                              ? manualRefundOverrideRupees
                              : (computedInspectRefundPaise / 100).toFixed(2)
                          }
                          onChange={(e) => setManualRefundOverrideRupees(e.target.value)}
                          className="num mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink outline-none focus:border-accent"
                        />
                      </div>
                    ) : null}
                  </div>

                  {/* Live Refund Total Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                        {activeReqType === "replacement" ? "Resolution Total" : "Live Refund Total"}
                      </span>
                      <div className="num text-[20px] font-bold text-ink">
                        {activeReqType === "replacement" ? "₹0.00 (Replacement)" : formatInr(effectiveRefundPaise)}
                      </div>
                    </div>
                    <Button type="submit" variant="primary" size="lg" disabled={actionBusy}>
                      <CheckCircle2 className="size-4" />
                      <span>
                        {actionBusy
                          ? "Processing..."
                          : activeReqType === "replacement"
                            ? "Complete Replacement"
                            : "Inspect & Issue Refund"}
                      </span>
                    </Button>
                  </div>
                </form>
                </div>
              ) : null}

              {/* Finalized Summary Card (Refunded / Rejected) */}
              {(activeStatus === "refunded" ||
                activeStatus === "closed" ||
                activeStatus === "completed" ||
                activeStatus === "replaced" ||
                activeStatus === "rejected") ? (
                <div
                  className={`rounded-2xl border p-4 space-y-2 ${
                    activeStatus === "rejected"
                      ? "border-rose-200 bg-rose-50/60 dark:border-rose-800/70 dark:bg-rose-950/35"
                      : "border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/70 dark:bg-emerald-950/35"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13.5px] font-semibold text-ink">
                      {activeStatus === "rejected" ? "Return Request Rejected" : "Settlement Completed"}
                    </span>
                    {activeStatus !== "rejected" ? (
                      <span className="num text-[15px] font-bold text-emerald-700 dark:text-emerald-300">
                        {formatInr(activeReturn.refund_amount_paise)}
                      </span>
                    ) : null}
                  </div>
                  {activeReturn.review_notes ? (
                    <p className="text-[12.5px] text-ink">
                      <span className="font-semibold">Notes:</span> {activeReturn.review_notes}
                    </p>
                  ) : null}
                  {activeStatus !== "rejected" ? (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
                      <span>
                        Method: <strong className="text-ink">{formatRefundMethod(activeReturn.refund_method)}</strong>
                      </span>
                      {activeReturn.refund_reference ? (
                        <span>
                          Ref: <strong className="font-mono text-ink">{activeReturn.refund_reference}</strong>
                        </span>
                      ) : null}
                      {activeReturn.credit_note_number ? (
                        <span>
                          Credit Note: <strong className="font-mono text-ink">{activeReturn.credit_note_number}</strong>
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Audit Timeline */}
              <div className="rounded-xl border border-line bg-bg/40 p-4 space-y-3">
                <h4 className="flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-wider text-muted">
                  <FileText className="size-3.5 text-accent" />
                  <span>Audit Timeline</span>
                </h4>
                <ol className="space-y-3 border-l-2 border-line pl-4 text-[12.5px]">
                  <li className="relative">
                    <span className="absolute -left-[21px] top-1 size-2.5 rounded-full bg-accent" />
                    <div className="font-semibold text-ink">Return Requested</div>
                    <div className="text-muted">
                      {formatDateTime(activeReturn.created_at)} by {activeReturn.requester_name}
                    </div>
                  </li>
                  <li className="relative">
                    <span
                      className={`absolute -left-[21px] top-1 size-2.5 rounded-full ${
                        activeStatus !== "requested" && activeStatus !== "pending"
                          ? activeStatus === "rejected"
                            ? "bg-rose-500"
                            : "bg-indigo-500"
                          : "bg-line"
                      }`}
                    />
                    <div className="font-semibold text-ink">
                      {activeStatus === "rejected" ? "Request Rejected" : "Staff Review & Approval"}
                    </div>
                    <div className="text-muted">
                      {activeStatus === "requested" || activeStatus === "pending"
                        ? "Awaiting store approval"
                        : `${formatDateTime(activeReturn.reviewed_at || activeReturn.updated_at)}${
                            activeReturn.reviewer_name || activeReturn.reviewed_by_name
                              ? ` · ${activeReturn.reviewer_name || activeReturn.reviewed_by_name}`
                              : ""
                          }`}
                    </div>
                  </li>
                  {activeStatus !== "rejected" ? (
                    <>
                      <li className="relative">
                        <span
                          className={`absolute -left-[21px] top-1 size-2.5 rounded-full ${
                            activeReturn.inspected_at ||
                            ["inspected", "refunded", "closed", "completed", "replaced"].includes(activeStatus)
                              ? "bg-violet-500"
                              : "bg-line"
                          }`}
                        />
                        <div className="font-semibold text-ink">Goods Inspection &amp; Stock Disposition</div>
                        <div className="text-muted">
                          {activeReturn.inspected_at
                            ? `${formatDateTime(activeReturn.inspected_at)}${
                                activeReturn.inspector_name || activeReturn.inspected_by_name
                                  ? ` · ${activeReturn.inspector_name || activeReturn.inspected_by_name}`
                                  : ""
                              }`
                            : "Pending inspection"}
                        </div>
                      </li>
                      <li className="relative">
                        <span
                          className={`absolute -left-[21px] top-1 size-2.5 rounded-full ${
                            activeReturn.refunded_at ||
                            ["refunded", "closed", "completed", "replaced"].includes(activeStatus)
                              ? "bg-emerald-500"
                              : "bg-line"
                          }`}
                        />
                        <div className="font-semibold text-ink">
                          {activeReqType === "replacement" ? "Replacement Fulfilled" : "Refund Settled"}
                        </div>
                        <div className="text-muted">
                          {activeReturn.refunded_at
                            ? `${formatDateTime(activeReturn.refunded_at)} · ${formatRefundMethod(activeReturn.refund_method)}`
                            : "Pending settlement"}
                        </div>
                      </li>
                    </>
                  ) : null}
                </ol>
              </div>
            </div>
          </aside>
        </div>
      ) : null}

      {/* Evidence Photo Lightbox */}
      {lightbox ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightbox(null);
          }}
        >
          <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col items-center gap-3">
            <div className="flex w-full items-center justify-between text-white">
              <span className="text-[13px] font-semibold">
                Evidence Photo {lightbox.index + 1} of {lightbox.urls.length}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={lightbox.urls[lightbox.index]}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/15 px-3 text-[12px] font-semibold text-white hover:bg-white/25"
                >
                  <span>Open Original</span>
                  <ExternalLink className="size-3.5" />
                </a>
                <button
                  type="button"
                  aria-label="Close photo preview"
                  onClick={() => setLightbox(null)}
                  className="grid size-8 cursor-pointer place-items-center rounded-lg bg-white/15 text-white hover:bg-white/25"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            <div className="relative flex w-full items-center justify-center">
              {lightbox.urls.length > 1 ? (
                <button
                  type="button"
                  aria-label="Previous photo"
                  onClick={() =>
                    setLightbox((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index - 1 + prev.urls.length) % prev.urls.length,
                          }
                        : null,
                    )
                  }
                  className="absolute left-2 z-10 grid size-10 cursor-pointer place-items-center rounded-full bg-slate-900/70 text-white hover:bg-slate-900"
                >
                  <ChevronLeft className="size-5" />
                </button>
              ) : null}

              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightbox.urls[lightbox.index]}
                alt={`Evidence preview ${lightbox.index + 1}`}
                className="max-h-[78vh] w-auto max-w-full rounded-2xl border border-white/15 object-contain shadow-2xl"
              />

              {lightbox.urls.length > 1 ? (
                <button
                  type="button"
                  aria-label="Next photo"
                  onClick={() =>
                    setLightbox((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index + 1) % prev.urls.length,
                          }
                        : null,
                    )
                  }
                  className="absolute right-2 z-10 grid size-10 cursor-pointer place-items-center rounded-full bg-slate-900/70 text-white hover:bg-slate-900"
                >
                  <ChevronRight className="size-5" />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
