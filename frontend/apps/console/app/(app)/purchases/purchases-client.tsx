"use client";

import { formatDateIST, todayDateIST } from "@selfx/types";
import { confirmAction, DateRangePicker, notify } from "@selfx/ui";
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  Mail,
  MessageCircle,
  PackageCheck,
  Pencil,
  Plus,
  QrCode,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Users,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRealtimeTopic } from "@/app/lib/use-realtime-sse";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import { BarcodeQrScannerModal } from "../../../components/barcode-qr-scanner-modal";
import { IconActionButton } from "../../../components/procurement/icon-action-button";
import { PoActionsMenu, type PoActionGroup } from "../../../components/procurement/po-actions-menu";
import { PoActivityDrawer } from "../../../components/procurement/po-activity-drawer";
import { PoQuickReceiveModal } from "../../../components/procurement/po-quick-receive-modal";
import { PoTableSkeleton } from "../../../components/procurement/po-skeletons";
import { PoStageProgress } from "../../../components/procurement/po-stage-progress";
import { type StageTabItem } from "../../../components/procurement/po-stage-tabs";
import {
  getPaymentStatusMeta,
  getRetailerStatusMeta,
  resolveRetailerStage,
} from "../../../components/procurement/po-status";
import { PoStatusPill } from "../../../components/procurement/po-status-pill";
import { GrnQrPopupModal, type GrnQrPayload } from "./grn-qr-popup-modal";

type PurchaseRow = {
  id: string;
  number: string;
  order_reference?: string | null;
  supplier_id: string;
  supplier_name?: string;
  store_id: string;
  store_name?: string;
  status: string;
  quotation_status?: string;
  supplier_stage?: string;
  lifecycle_stage?: string;
  expected_delivery_date?: string | null;
  supplier_delivery_date?: string | null;
  delivery_qr_token?: string | null;
  latest_quotation_id?: string | null;
  latest_quotation_number?: string | null;
  latest_quotation_status?: string | null;
  total_paise: number;
  paid_paise: number;
  due_paise: number;
  payment_status: string;
  notes?: string | null;
  created_at: string;
};

type SupplierOption = { id: string; name: string };
type LocationOption = { id: string; name: string };

type RfqSupplierRow = {
  id: string;
  rfq_id: string;
  supplier_id: string;
  supplier_name?: string | null;
  supplier_email?: string | null;
  status: string;
  sent_at?: string | null;
};

type RfqRow = {
  id: string;
  rfq_number: string;
  title?: string | null;
  status: string;
  store_id?: string | null;
  store_name?: string | null;
  expected_delivery_date?: string | null;
  response_deadline?: string | null;
  notes?: string | null;
  created_at: string;
  lines?: Array<{
    store_item_id?: string | null;
    item_name?: string | null;
    qty?: number;
    estimated_unit_cost_paise?: number;
  }>;
  suppliers?: RfqSupplierRow[];
};

function rfqStatusMeta(status: string): { label: string; tone: "green" | "amber" | "purple" | "blue" | "neutral" } {
  const s = (status || "draft").toLowerCase();
  if (s === "awarded" || s === "converted") return { label: "Awarded", tone: "green" };
  if (s === "sent" || s === "open") return { label: "Sent to Suppliers", tone: "purple" };
  if (s === "closed" || s === "cancelled") return { label: "Closed", tone: "neutral" };
  return { label: "Draft", tone: "amber" };
}

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format((paise || 0) / 100);

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function AllPurchasesContent() {
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<"orders" | "rfqs">(() =>
    searchParams.get("tab") === "rfqs" ? "rfqs" : "orders",
  );
  const [allRows, setAllRows] = useState<PurchaseRow[]>([]);
  const [rfqs, setRfqs] = useState<RfqRow[]>([]);
  const [rfqsLoading, setRfqsLoading] = useState(false);
  const [sendingRfqId, setSendingRfqId] = useState<string | null>(null);
  const [rfqSearch, setRfqSearch] = useState("");
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters initialized from URL query params
  const [stageTab, setStageTab] = useState<string>(() => searchParams.get("stage") || "all");
  const [dateFrom, setDateFrom] = useState(() => searchParams.get("from") || "");
  const [dateTo, setDateTo] = useState(() => searchParams.get("to") || "");
  const [supplierFilter, setSupplierFilter] = useState(() => searchParams.get("supplier") || "");
  const [storeFilter, setStoreFilter] = useState(() => searchParams.get("store") || "");
  const [paymentFilter, setPaymentFilter] = useState(() => searchParams.get("payment") || "");
  const [search, setSearch] = useState(() => searchParams.get("q") || "");

  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Action & modal states
  const [busyId, setBusyId] = useState<string | null>(null);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [grnPopup, setGrnPopup] = useState<GrnQrPayload | null>(null);
  const [activityPo, setActivityPo] = useState<PurchaseRow | null>(null);
  const [receivePo, setReceivePo] = useState<PurchaseRow | null>(null);

  // Payment modal
  const [payPo, setPayPo] = useState<PurchaseRow | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState<"cash" | "upi" | "bank_transfer" | "cheque" | "card">("upi");
  const [payRef, setPayRef] = useState("");
  const [paying, setPaying] = useState(false);

  // Sync filters to URL query params without full reload
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (activeTab === "rfqs") params.set("tab", "rfqs");
    if (stageTab !== "all") params.set("stage", stageTab);
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);
    if (supplierFilter) params.set("supplier", supplierFilter);
    if (storeFilter) params.set("store", storeFilter);
    if (paymentFilter) params.set("payment", paymentFilter);
    if (search.trim()) params.set("q", search.trim());
    const qs = params.toString();
    const target = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", target);
  }, [activeTab, stageTab, dateFrom, dateTo, supplierFilter, storeFilter, paymentFilter, search]);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setRfqsLoading(true);
      setLoadError(null);
    }
    try {
      const [poRes, rfqRes] = await Promise.all([
        fetch("/api/v1/purchases", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/procurement/rfqs", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);
      if (!poRes.ok) {
        if (!silent) {
          setLoadError("Could not load purchase orders. Please try again.");
          setAllRows([]);
        }
      } else {
        const json = await poRes.json();
        const list: PurchaseRow[] = json?.data?.purchases ?? [];
        setAllRows(list);
      }

      if (rfqRes && rfqRes.ok) {
        const rfqJson = await rfqRes.json().catch(() => null);
        const rfqList: RfqRow[] = Array.isArray(rfqJson?.data)
          ? rfqJson.data
          : Array.isArray(rfqJson?.data?.rfqs)
            ? rfqJson.data.rfqs
            : [];
        setRfqs(rfqList);
      }
    } catch {
      if (!silent) {
        setLoadError("Network error while loading purchase orders.");
      }
    } finally {
      if (!silent) {
        setLoading(false);
        setRfqsLoading(false);
      }
    }
  }, []);

  const load = useCallback(() => loadData(false), [loadData]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useRealtimeTopic(
    ["po.updated", "quotation.updated"],
    () => {
      void loadData(true);
    },
    { debounceMs: 250 },
  );

  async function sendRfq(rfq: RfqRow) {
    setSendingRfqId(rfq.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/procurement/rfqs/${encodeURIComponent(rfq.id)}/send`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`RFQ ${rfq.rfq_number} sent to invited suppliers.`);
        void loadData(true);
      } else {
        notify.error(json?.error?.message || json?.message || "Could not send RFQ.");
      }
    } catch {
      notify.error("Network error while sending RFQ.");
    } finally {
      setSendingRfqId(null);
    }
  }

  const filteredRfqs = useMemo(() => {
    const q = rfqSearch.trim().toLowerCase();
    if (!q) return rfqs;
    return rfqs.filter((r) => {
      const supNames = (r.suppliers ?? []).map((s) => s.supplier_name || "").join(" ");
      return `${r.rfq_number} ${r.title ?? ""} ${r.store_name ?? ""} ${supNames}`.toLowerCase().includes(q);
    });
  }, [rfqs, rfqSearch]);

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/suppliers", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/v1/procurement/delivery-locations", {
        credentials: "include",
        headers: { Accept: "application/json" },
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ])
      .then(([s, deliv, w]) => {
        setSuppliers(Array.isArray(s?.data) ? s.data : s?.data?.suppliers ?? []);
        const delivList: LocationOption[] = Array.isArray(deliv?.data?.locations)
          ? deliv.data.locations
          : Array.isArray(deliv?.data)
            ? deliv.data
            : [];
        const whList: LocationOption[] = Array.isArray(w?.data?.warehouses)
          ? w.data.warehouses
          : Array.isArray(w?.data)
            ? w.data
            : w?.data?.stores ?? [];
        setLocations(delivList.length > 0 ? delivList : whList);
      })
      .catch(() => {});
  }, []);

  // Base filtered rows (excluding stage tab, so stage tab counts reflect current search/date/supplier/store filters)
  const baseFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((po) => {
      if (supplierFilter && po.supplier_id !== supplierFilter) return false;
      if (storeFilter && po.store_id !== storeFilter) return false;
      if (paymentFilter && (po.payment_status || "unpaid").toLowerCase() !== paymentFilter) return false;
      if (dateFrom && po.created_at.slice(0, 10) < dateFrom) return false;
      if (dateTo && po.created_at.slice(0, 10) > dateTo) return false;
      if (q) {
        const hay = `${po.number} ${po.order_reference ?? ""} ${po.supplier_name ?? ""} ${po.store_name ?? ""} ${po.latest_quotation_number ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, supplierFilter, storeFilter, paymentFilter, dateFrom, dateTo, search]);

  // Stage tab counts
  const stageTabs: StageTabItem[] = useMemo(() => {
    const counts = {
      all: baseFiltered.length,
      quote_requested: 0,
      quote_received: 0,
      ordered: 0,
      dispatched: 0,
      delivered_grn: 0,
      paid: 0,
      cancelled: 0,
    };
    for (const po of baseFiltered) {
      const stage = resolveRetailerStage(po);
      if (stage === "quote_requested") counts.quote_requested++;
      else if (stage === "quote_received") counts.quote_received++;
      else if (stage === "ordered") counts.ordered++;
      else if (stage === "dispatched") counts.dispatched++;
      else if (stage === "delivered_grn" || stage === "received") counts.delivered_grn++;
      else if (stage === "cancelled") counts.cancelled++;
      if ((po.payment_status || "").toLowerCase() === "paid") counts.paid++;
    }
    return [
      { id: "all", label: "All", count: counts.all },
      { id: "quote_requested", label: "Quote Requested", count: counts.quote_requested },
      { id: "quote_received", label: "Quote Received", count: counts.quote_received },
      { id: "ordered", label: "Ordered", count: counts.ordered },
      { id: "dispatched", label: "Dispatched", count: counts.dispatched },
      { id: "delivered_grn", label: "Delivered / GRN", count: counts.delivered_grn },
      { id: "paid", label: "Paid", count: counts.paid },
      { id: "cancelled", label: "Cancelled", count: counts.cancelled },
    ];
  }, [baseFiltered]);

  // Rows after applying Stage Tab
  const visibleRows = useMemo(() => {
    if (stageTab === "all") return baseFiltered;
    if (stageTab === "paid") {
      return baseFiltered.filter((po) => (po.payment_status || "").toLowerCase() === "paid");
    }
    if (stageTab === "delivered_grn") {
      return baseFiltered.filter((po) => {
        const s = resolveRetailerStage(po);
        return s === "delivered_grn" || s === "received";
      });
    }
    return baseFiltered.filter((po) => resolveRetailerStage(po) === stageTab);
  }, [baseFiltered, stageTab]);

  // Reset page when filters change
  useEffect(() => {
    setPage(1);
  }, [stageTab, supplierFilter, storeFilter, paymentFilter, dateFrom, dateTo, search]);

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const paginatedRows = useMemo(
    () => visibleRows.slice((page - 1) * pageSize, page * pageSize),
    [visibleRows, page, pageSize],
  );

  async function handleDeliveryQrScanned(token: string) {
    setQrScannerOpen(false);
    const res = await fetch(`/api/v1/purchases/grn-by-qr/${encodeURIComponent(token.trim())}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.data) {
      notify.error(body?.error?.message || "Invalid or expired delivery QR code.");
      return;
    }
    setGrnPopup(body.data);
  }

  async function notifyPo(po: PurchaseRow, channel: "whatsapp" | "email" | "sms") {
    setBusyId(po.id);
    try {
      const res = await fetch(`/api/v1/purchases/${po.id}/notify`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({ channel }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(
          `${channel.toUpperCase()} notification sent to ${po.supplier_name || "supplier"} for ${po.number}.`,
        );
      } else {
        notify.error(
          body?.error?.message || body?.message || `Could not send ${channel} notification. Check Integrations.`,
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  async function deletePo(po: PurchaseRow) {
    const confirmed = await confirmAction({
      title: "Delete purchase order?",
      message: `Delete purchase order ${po.number}? This action cannot be undone.`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    setBusyId(po.id);
    try {
      const res = await fetch(`/api/v1/purchases/${po.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrf() },
      });
      if (res.ok) {
        notify.success(`Purchase order ${po.number} deleted.`);
        await load();
      } else {
        const j = await res.json().catch(() => null);
        notify.error(j?.error?.message || "Could not delete purchase order.");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function submitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payPo) return;
    const paise = Math.round((Number(payAmount) || 0) * 100);
    if (paise <= 0) return;
    setPaying(true);
    try {
      const res = await fetch(`/api/v1/purchases/${payPo.id}/payment`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({
          amount_paise: paise,
          payment_method: payMode,
          note: payRef.trim() || undefined,
        }),
      });
      if (res.ok) {
        notify.success(`Payment of ${inr(paise)} recorded for ${payPo.number}.`);
        setPayPo(null);
        setPayAmount("");
        setPayRef("");
        await load();
      } else {
        const j = await res.json().catch(() => null);
        notify.error(j?.error?.message || j?.message || "Could not record payment.");
      }
    } finally {
      setPaying(false);
    }
  }

  function exportExcel() {
    const header = ["Date", "Reference", "Supplier", "Location", "Status", "Total (INR)", "Paid (INR)", "Due (INR)", "Payment"];
    const csvRows = [
      header.join(","),
      ...visibleRows.map((po) => {
        const meta = getRetailerStatusMeta(po);
        return [
          `"${formatDateIST(po.created_at)}"`,
          `"${po.number}"`,
          `"${(po.supplier_name || "").replace(/"/g, '""')}"`,
          `"${(po.store_name || "").replace(/"/g, '""')}"`,
          `"${meta.label}"`,
          ((po.total_paise || 0) / 100).toFixed(2),
          ((po.paid_paise || 0) / 100).toFixed(2),
          ((po.due_paise || 0) / 100).toFixed(2),
          `"${po.payment_status}"`,
        ].join(",");
      }),
    ];
    const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `purchases-${todayDateIST()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function cancelPo(po: PurchaseRow) {
    const confirmed = await confirmAction({
      title: "Cancel purchase order?",
      message: `Cancel purchase order ${po.number}? Suppliers will no longer be able to fulfill this PO.`,
      confirmLabel: "Cancel PO",
      tone: "danger",
    });
    if (!confirmed) return;
    setBusyId(po.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/purchases/${po.id}/status`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({
          status: "cancelled",
          reason: "Cancelled by operator",
        }),
      });
      if (res.ok) {
        notify.success(`Purchase order ${po.number} cancelled.`);
        await load();
      } else {
        const j = await res.json().catch(() => null);
        notify.error(j?.error?.message || j?.message || "Could not cancel purchase order.");
      }
    } finally {
      setBusyId(null);
    }
  }

  function buildActionGroups(po: PurchaseRow): PoActionGroup[] {
    const stage = resolveRetailerStage(po);
    const canEdit = stage === "quote_requested" || stage === "quote_received";
    const canReceiveGrn = stage !== "cancelled" && stage !== "received";

    return [
      {
        heading: "Order",
        items: [
          {
            id: "detail",
            label: "Purchase detail",
            icon: <Eye className="h-3.5 w-3.5" />,
            href: `/purchases/${po.id}`,
            highlighted: true,
          },
          {
            id: "edit",
            label: "Edit purchase",
            icon: <Pencil className="h-3.5 w-3.5" />,
            href: `/purchases/${po.id}/edit`,
            hidden: !canEdit,
          },
          {
            id: "grn",
            label: "Full GRN (batch / expiry)",
            icon: <PackageCheck className="h-3.5 w-3.5" />,
            href: `/purchases/${po.id}/receive`,
            hidden: !canReceiveGrn,
          },
          {
            id: "duplicate",
            label: "Duplicate PO",
            icon: <Copy className="h-3.5 w-3.5" />,
            href: `/purchases/create?duplicate=${po.id}`,
          },
          {
            id: "return",
            label: "Log Damage / Return",
            icon: <RotateCcw className="h-3.5 w-3.5" />,
            href: `/inventory/damages?po_id=${po.id}`,
          },
          {
            id: "quotes",
            label: "View quotations",
            icon: <ReceiptText className="h-3.5 w-3.5" />,
            href: `/suppliers/quotations?po_id=${po.id}`,
          },
          {
            id: "payment",
            label: "Record payment",
            icon: <Wallet className="h-3.5 w-3.5" />,
            hidden: !(po.due_paise > 0),
            onClick: () => {
              setPayPo(po);
              setPayAmount(((po.due_paise || 0) / 100).toFixed(2));
            },
          },
        ],
      },
      {
        heading: "Share & Print",
        items: [
          {
            id: "pdf",
            label: "Print / Download PDF",
            icon: <Download className="h-3.5 w-3.5" />,
            href: `/api/v1/purchases/${po.id}/pdf`,
            external: true,
          },
          {
            id: "wa",
            label: "Send via WhatsApp",
            icon: <MessageCircle className="h-3.5 w-3.5" />,
            onClick: () => void notifyPo(po, "whatsapp"),
          },
          {
            id: "email",
            label: "Send via Email",
            icon: <Mail className="h-3.5 w-3.5" />,
            onClick: () => void notifyPo(po, "email"),
          },
        ],
      },
      {
        heading: "Danger",
        items: [
          {
            id: "delete",
            label: "Delete purchase",
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onClick: () => void deletePo(po),
          },
        ],
      },
    ];
  }

  const hasFilters = Boolean(dateFrom || dateTo || supplierFilter || storeFilter || paymentFilter || search || stageTab !== "all");
  const openPosCount = allRows.filter((p) => !["closed", "completed", "cancelled", "fully_received"].includes((p.status || "").toLowerCase())).length;
  const openValuePaise = allRows
    .filter((p) => {
      const st = (p.status || "").toLowerCase();
      const pay = (p.payment_status || "").toLowerCase();
      if (["closed", "completed", "cancelled"].includes(st)) return false;
      if (pay === "paid") return false;
      return true;
    })
    .reduce((acc, p) => acc + Number(p.due_paise ?? p.total_paise ?? 0), 0);
  const overdueCount = allRows.filter((p) => {
    const st = (p.status || "").toLowerCase();
    if (["closed", "completed", "cancelled", "received", "fully_received"].includes(st)) return false;
    const dt = (p as { expected_delivery_date?: string | null; supplier_delivery_date?: string | null }).supplier_delivery_date ||
      (p as { expected_delivery_date?: string | null }).expected_delivery_date;
    return Boolean(dt && new Date(dt).getTime() < Date.now());
  }).length;

  return (
    <div className="space-y-5 pb-12">
      {/* Header matching Image 9 */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[24px] sm:text-[26px] font-semibold tracking-tight text-ink">Purchase Orders</h1>
          <p className="mt-0.5 text-[13.5px] text-muted">
            Draft, order, receive stock via GRN, and settle payables against registered suppliers.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300">
              {openPosCount} open
            </span>
            {overdueCount > 0 ? (
              <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                {overdueCount} overdue
              </span>
            ) : null}
            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
              Open value {inr(openValuePaise)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <InventoryFeatureGuideButton pageKey="purchase-orders" />
          <button
            type="button"
            onClick={exportExcel}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setQrScannerOpen(true)}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-accent/25 bg-accent-soft px-3.5 text-[13px] font-semibold text-accent transition hover:opacity-90"
          >
            <QrCode className="h-4 w-4" />
            Scan Delivery QR
          </button>
          <Link
            href={activeTab === "rfqs" ? "/purchases/create?mode=rfq" : "/purchases/create"}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
          >
            <Plus className="h-4 w-4" />
            {activeTab === "rfqs" ? "New Multi-Supplier RFQ" : "New Purchase Order"}
          </Link>
        </div>
      </div>

      {/* Purchase Orders | RFQs Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-2 shadow-2xs">
        <div role="tablist" aria-label="Procurement views" className="inline-flex items-center gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "orders"}
            onClick={() => setActiveTab("orders")}
            className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition ${
              activeTab === "orders"
                ? "bg-accent text-accent-ink shadow-2xs"
                : "text-muted hover:bg-surface-muted hover:text-ink"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Purchase Orders</span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${
                activeTab === "orders" ? "bg-white/20 text-accent-ink" : "bg-surface-muted text-muted"
              }`}
            >
              {allRows.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "rfqs"}
            onClick={() => setActiveTab("rfqs")}
            className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl px-3.5 text-[13px] font-semibold transition ${
              activeTab === "rfqs"
                ? "bg-accent text-accent-ink shadow-2xs"
                : "text-muted hover:bg-surface-muted hover:text-ink"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>RFQs</span>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${
                activeTab === "rfqs" ? "bg-white/20 text-accent-ink" : "bg-surface-muted text-muted"
              }`}
            >
              {rfqs.length}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 pr-1">
          <Link
            href="/suppliers/quotations?tab=rfqs"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-bg px-3 py-1.5 text-[12px] font-semibold text-accent transition hover:border-accent"
          >
            <ReceiptText className="h-3.5 w-3.5" />
            Supplier Quotations
            <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {activeTab === "rfqs" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-line bg-surface p-4 shadow-2xs">
            <div className="relative min-w-[240px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                value={rfqSearch}
                onChange={(e) => setRfqSearch(e.target.value)}
                placeholder="Search RFQ #, title, warehouse, or invited supplier..."
                aria-label="Search RFQs"
                className="h-10 w-full rounded-[12px] border border-line bg-surface pl-10 pr-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/purchases/create?mode=rfq"
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3.5 text-[12.5px] font-semibold text-accent transition hover:opacity-90"
              >
                <Plus className="h-4 w-4" />
                Request Multi-Supplier Quotes
              </Link>
              <button
                type="button"
                aria-label="Refresh RFQs"
                onClick={() => void load()}
                className="inline-flex size-10 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
              >
                <RefreshCw className={`h-4 w-4 ${rfqsLoading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left">
                <thead className="border-b border-line bg-surface-muted/70 text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                  <tr>
                    <th className="px-4 py-3.5">RFQ # / Title</th>
                    <th className="px-4 py-3.5">Delivery Location</th>
                    <th className="px-4 py-3.5">Items</th>
                    <th className="px-4 py-3.5">Invited Suppliers</th>
                    <th className="px-4 py-3.5">Responses</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-4 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-[13px]">
                  {rfqsLoading && rfqs.length === 0 ? (
                    <PoTableSkeleton columns={7} rows={4} />
                  ) : filteredRfqs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-14 text-center">
                        <Users className="mx-auto mb-2.5 h-8 w-8 text-muted/60" />
                        <p className="text-[14px] font-semibold text-ink">No multi-supplier RFQs yet</p>
                        <p className="mt-1 text-[12.5px] text-muted">
                          Invite 2 or more suppliers to submit competitive quotations and award the lowest landed cost.
                        </p>
                        <Link
                          href="/purchases/create?mode=rfq"
                          className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95"
                        >
                          <Plus className="h-4 w-4" />
                          Create Multi-Supplier RFQ
                        </Link>
                      </td>
                    </tr>
                  ) : (
                    filteredRfqs.map((rfq) => {
                      const invited = rfq.suppliers ?? [];
                      const quotedCount = invited.filter((s) =>
                        ["quoted", "awarded", "accepted", "selected"].includes((s.status || "").toLowerCase()),
                      ).length;
                      const rMeta = rfqStatusMeta(rfq.status);
                      const lineCount = rfq.lines?.length ?? 0;
                      const isSending = sendingRfqId === rfq.id;
                      const isAwarded = (rfq.status || "").toLowerCase() === "awarded";

                      return (
                        <tr key={rfq.id} className="transition-colors hover:bg-surface-muted/40">
                          <td className="px-4 py-3.5">
                            <div className="font-bold text-accent">{rfq.rfq_number}</div>
                            {rfq.title ? (
                              <div className="max-w-[260px] truncate text-[12.5px] font-medium text-ink">
                                {rfq.title}
                              </div>
                            ) : null}
                            <div className="text-[11px] text-muted">
                              {new Date(rfq.created_at).toLocaleDateString("en-IN")}
                              {rfq.expected_delivery_date ? ` · Req by ${rfq.expected_delivery_date.slice(0, 10)}` : ""}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-ink">{rfq.store_name || "—"}</td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-muted tabular-nums">
                            {lineCount} item{lineCount === 1 ? "" : "s"}
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex flex-wrap gap-1.5">
                              {invited.length === 0 ? (
                                <span className="text-xs text-muted">None</span>
                              ) : (
                                invited.map((sup) => {
                                  const st = (sup.status || "invited").toLowerCase();
                                  const chipCls =
                                    st === "awarded"
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                                      : st === "quoted"
                                        ? "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300"
                                        : "border-line bg-bg text-ink";
                                  return (
                                    <span
                                      key={sup.id}
                                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${chipCls}`}
                                    >
                                      <span>{sup.supplier_name || "Supplier"}</span>
                                      <span className="text-[10px] opacity-75 capitalize">({st})</span>
                                    </span>
                                  );
                                })
                              )}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            <span
                              className={`inline-flex items-center rounded-lg px-2 py-0.5 text-[12px] font-bold tabular-nums ${
                                quotedCount > 0
                                  ? "bg-ok-soft text-ok"
                                  : "bg-surface-muted text-muted"
                              }`}
                            >
                              {quotedCount} / {invited.length} quoted
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5">
                            <PoStatusPill label={rMeta.label} tone={rMeta.tone} />
                          </td>
                          <td className="whitespace-nowrap px-4 py-3.5 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              {!isAwarded ? (
                                <button
                                  type="button"
                                  disabled={isSending}
                                  onClick={() => void sendRfq(rfq)}
                                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-[12px] font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                                >
                                  <Send className="h-3.5 w-3.5" />
                                  {isSending
                                    ? "Sending..."
                                    : (rfq.status || "").toLowerCase() === "draft"
                                      ? "Send RFQ"
                                      : "Remind"}
                                </button>
                              ) : null}
                              <Link
                                href={`/suppliers/quotations?tab=rfqs&rfq_id=${encodeURIComponent(rfq.id)}`}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft px-2.5 text-[12px] font-semibold text-accent transition hover:opacity-90"
                              >
                                <ReceiptText className="h-3.5 w-3.5" />
                                Quotes
                              </Link>
                            </div>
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
      ) : (
        <>
          {/* Filter Bar (with Stage dropdown replacing pill tabs) */}
          <div className="rounded-[18px] border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO number, supplier, or reference..."
              aria-label="Search purchase orders"
              className="h-10 w-full rounded-[12px] border border-line bg-surface pl-10 pr-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <select
            aria-label="Filter by order stage"
            value={stageTab}
            onChange={(e) => setStageTab(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
          >
            {stageTabs.map((tab) => (
              <option key={tab.id} value={tab.id}>
                {tab.id === "all" ? `All Stages (${tab.count})` : `${tab.label} (${tab.count})`}
              </option>
            ))}
          </select>

          <div className="w-full sm:w-52">
            <DateRangePicker
              from={dateFrom}
              to={dateTo}
              onChange={({ from, to }) => {
                setDateFrom(from);
                setDateTo(to);
              }}
              placeholder="Select date range"
            />
          </div>

          <select
            aria-label="Filter by supplier"
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="">All Suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by warehouse or store"
            value={storeFilter}
            onChange={(e) => setStoreFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="">All Locations</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by payment status"
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
          >
            <option value="">Payment Status</option>
            <option value="paid">Paid</option>
            <option value="partial">Partial</option>
            <option value="unpaid">Unpaid</option>
          </select>

          {hasFilters ? (
            <button
              type="button"
              onClick={() => {
                setStageTab("all");
                setDateFrom("");
                setDateTo("");
                setSupplierFilter("");
                setStoreFilter("");
                setPaymentFilter("");
                setSearch("");
              }}
              className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-[12px] border border-line bg-surface px-3 text-[13px] font-semibold text-muted hover:bg-surface-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" /> Reset
            </button>
          ) : null}

          <button
            type="button"
            aria-label="Refresh purchase orders"
            onClick={() => void load()}
            className="inline-flex size-10 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Error State */}
      {loadError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center dark:border-rose-900/60 dark:bg-rose-950/40">
          <p className="text-[14px] font-semibold text-rose-700 dark:text-rose-300">{loadError}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-3 inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink"
          >
            Retry
          </button>
        </div>
      ) : (
        /* LIST VIEW ONLY (Image 9 layout — primary actions + dropdown on RIGHT) */
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] border-collapse text-left">
              <thead className="sticky top-0 z-10 border-b border-line bg-surface-muted/70 text-[11px] font-bold uppercase tracking-[0.06em] text-muted backdrop-blur-xs">
                <tr>
                  <th className="px-4 py-3.5">PO #</th>
                  <th className="px-4 py-3.5">Supplier</th>
                  <th className="px-4 py-3.5">Warehouse</th>
                  <th className="px-4 py-3.5 text-right">Total</th>
                  <th className="px-4 py-3.5 text-right">Due</th>
                  <th className="px-4 py-3.5">Progress</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5">Payment</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {loading ? (
                  <PoTableSkeleton columns={9} rows={6} />
                ) : paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-6 py-14 text-center text-[14px] text-muted">
                      No purchase orders match your filters.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((po) => {
                    const meta = getRetailerStatusMeta(po);
                    const payMeta = getPaymentStatusMeta(po.payment_status);
                    const stage = meta.stage;
                    const isTerminal = stage === "received" || stage === "cancelled";
                    const canReceive = !isTerminal;
                    const canCancel = !isTerminal && (po.paid_paise || 0) <= 0;
                    const isBusy = busyId === po.id;
                    return (
                      <tr
                        key={po.id}
                        className="transition-colors hover:bg-surface-muted/40"
                      >
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <Link
                            href={`/purchases/${po.id}`}
                            className="font-bold text-accent hover:underline"
                          >
                            {po.number}
                          </Link>
                          <div className="text-[11px] text-muted">
                            {new Date(po.created_at).toLocaleDateString("en-IN")}
                            {po.order_reference ? ` · ${po.order_reference}` : ""}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-semibold text-ink">{po.supplier_name || "—"}</td>
                        <td className="px-4 py-3.5 text-muted">{po.store_name || "—"}</td>
                        <td className="num whitespace-nowrap px-4 py-3.5 text-right font-bold text-ink">
                          {inr(po.total_paise)}
                        </td>
                        <td
                          className={`num whitespace-nowrap px-4 py-3.5 text-right font-bold ${
                            po.due_paise > 0 ? "text-rose-600 dark:text-rose-400" : "text-muted"
                          }`}
                        >
                          {inr(po.due_paise)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <PoStageProgress completedSteps={meta.progressCount} stage={meta.stage} variant="compact" />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <PoStatusPill label={meta.label} tone={meta.tone} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <PoStatusPill label={payMeta.label} tone={payMeta.tone} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <IconActionButton
                              label={`View ${po.number}`}
                              tone="sky"
                              href={`/purchases/${po.id}`}
                              icon={<Eye className="h-3.5 w-3.5" />}
                            />
                            <IconActionButton
                              label="Activity timeline"
                              tone="indigo"
                              onClick={() => setActivityPo(po)}
                              icon={<History className="h-3.5 w-3.5" />}
                            />
                            {canReceive ? (
                              <IconActionButton
                                label="Receive"
                                tone="emerald"
                                disabled={isBusy}
                                onClick={() => setReceivePo(po)}
                                icon={<Download className="h-3.5 w-3.5" />}
                              />
                            ) : null}
                            {!isTerminal ? (
                              <IconActionButton
                                label="Send / Nudge Supplier"
                                tone="amber"
                                disabled={isBusy}
                                onClick={() => void notifyPo(po, "whatsapp")}
                                icon={<Send className="h-3.5 w-3.5" />}
                              />
                            ) : null}
                            {canCancel ? (
                              <IconActionButton
                                label="Cancel PO"
                                tone="rose"
                                disabled={isBusy}
                                onClick={() => void cancelPo(po)}
                                icon={<Ban className="h-3.5 w-3.5" />}
                              />
                            ) : null}
                            <PoActionsMenu
                              groups={buildActionGroups(po)}
                              triggerLabel={`More actions for ${po.number}`}
                              align="right"
                              buttonClassName="size-8 rounded-lg"
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {!loading && visibleRows.length > pageSize ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-4 py-3 text-[13px]">
          <span className="text-muted">
            Showing <strong className="text-ink">{(page - 1) * pageSize + 1}</strong>–
            <strong className="text-ink">{Math.min(page * pageSize, visibleRows.length)}</strong> of{" "}
            <strong className="text-ink">{visibleRows.length}</strong> orders
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-[12px] border border-line bg-surface px-3 font-semibold text-ink hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronLeft className="h-4 w-4" /> Prev
            </button>
            <span className="px-2 font-semibold text-ink">
              Page {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-[12px] border border-line bg-surface px-3 font-semibold text-ink hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
            >
              Next <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}
        </>
      )}

      {/* Delivery QR Scanner & GRN Pop-up */}
      <BarcodeQrScannerModal
        open={qrScannerOpen}
        title="Scan Supplier Delivery QR"
        placeholder="Scan QR code or paste GRN-... token & press Enter"
        onDetected={(code) => void handleDeliveryQrScanned(code)}
        onClose={() => setQrScannerOpen(false)}
      />
      <GrnQrPopupModal
        payload={grnPopup}
        onClose={() => setGrnPopup(null)}
        onAccepted={() => {
          notify.success("GRN accepted! Purchase order moved to Payment Clearance.");
          void load();
        }}
      />

      {/* PO Activity Timeline Drawer */}
      <PoActivityDrawer po={activityPo} onClose={() => setActivityPo(null)} />

      {/* Quick Receive Stock Modal (Image 7 aesthetic in Console Purple) */}
      <PoQuickReceiveModal
        po={receivePo}
        onClose={() => setReceivePo(null)}
        onReceived={() => {
          void load();
        }}
      />

      {/* Create Payment Modal */}
      {payPo ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={() => setPayPo(null)}
        >
          <form
            onSubmit={submitPayment}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-[18px] border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h2 className="text-[16px] font-bold text-ink">Record Supplier Payment</h2>
                <p className="text-[12.5px] text-muted">
                  {payPo.number} · Due: <strong className="text-danger">{inr(payPo.due_paise)}</strong>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close payment dialog"
                onClick={() => setPayPo(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="block text-[12.5px] font-semibold text-ink">
              Amount (₹)
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="num mt-1.5 h-10 w-full rounded-[12px] border border-line bg-bg px-3 text-[14px] text-ink outline-none focus:border-accent"
              />
            </label>

            <label className="block text-[12.5px] font-semibold text-ink">
              Payment Mode
              <select
                value={payMode}
                onChange={(e) => setPayMode(e.target.value as any)}
                className="mt-1.5 h-10 w-full rounded-[12px] border border-line bg-bg px-3 text-[13.5px] text-ink outline-none focus:border-accent"
              >
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank Transfer (NEFT / IMPS / RTGS)</option>
                <option value="cash">Cash</option>
                <option value="cheque">Cheque</option>
                <option value="card">Card</option>
              </select>
            </label>

            <label className="block text-[12.5px] font-semibold text-ink">
              Reference / Note (optional)
              <input
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="UTR / Cheque # / Note"
                className="mt-1.5 h-10 w-full rounded-[12px] border border-line bg-bg px-3 text-[13.5px] text-ink outline-none focus:border-accent"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayPo(null)}
                className="h-10 cursor-pointer rounded-[12px] border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={paying}
                className="h-10 cursor-pointer rounded-[12px] bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
              >
                {paying ? "Saving..." : "Record Payment"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

    </div>
  );
}

export default function AllPurchasesPage() {
  return (
    <Suspense fallback={<div className="p-6"><PoTableSkeleton columns={9} rows={6} /></div>}>
      <AllPurchasesContent />
    </Suspense>
  );
}
