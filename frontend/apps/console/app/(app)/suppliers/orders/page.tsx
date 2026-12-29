"use client";

import { DatePicker, DateRangePicker, cn, notify } from "@selfx/ui";
import {
  AlertCircle,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FilePlus2,
  FileText,
  Package,
  PackageCheck,
  QrCode,
  RefreshCw,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useRealtimeTopic } from "@/app/lib/use-realtime-sse";
import { IconActionButton, type IconActionTone } from "@/components/procurement/icon-action-button";
import { PoActionsMenu, type PoActionGroup } from "@/components/procurement/po-actions-menu";
import { PoNextStepButton } from "@/components/procurement/po-next-step-button";
import { PoTableSkeleton, SupplierPipelineSkeleton } from "@/components/procurement/po-skeletons";
import { PoStageTabs } from "@/components/procurement/po-stage-tabs";
import {
  SUPPLIER_PIPELINE_COLUMNS,
  TONE_CLASSES,
  getSupplierNextSteps,
  getSupplierStageMeta,
  isQuotationAccepted,
  resolveSupplierColumn,
  type SupplierNextStepId,
  type SupplierPipelineColumn,
} from "@/components/procurement/po-status";
import { PoStatusPill } from "@/components/procurement/po-status-pill";
import { PoViewToggle, type PoViewMode } from "@/components/procurement/po-view-toggle";
import { DeliveryQrModal } from "./delivery-qr-modal";

type OrderLine = {
  id: string;
  store_item_id: string;
  item_name?: string;
  product_name?: string;
  sku?: string;
  qty: number;
  cost_paise: number;
  subtotal_paise: number;
};

type SupplierOrder = {
  id: string;
  number: string;
  order_reference?: string | null;
  status: string;
  quotation_status: string;
  supplier_stage: string;
  lifecycle_stage?: string | null;
  store_name?: string | null;
  supplier_name?: string | null;
  total_paise: number;
  paid_paise: number;
  due_paise: number;
  payment_status: string;
  supplier_delivery_date?: string | null;
  tracking_number?: string | null;
  delivery_qr_token?: string | null;
  created_at: string;
  lines: OrderLine[];
  quotations: Array<{ id: string; quote_number: string; status: string; total_paise: number }>;
};

const VIEW_STORAGE_KEY = "selfx:view:supplier-orders";
const LIST_PAGE_SIZE = 20;

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: (paise || 0) % 100 === 0 ? 0 : 2,
  }).format((paise || 0) / 100);

const inrFull = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function formatTableDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-IN");
}

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export default function SupplierPurchaseOrdersPage() {
  const router = useRouter();

  const [orders, setOrders] = useState<SupplierOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isLockedSupplier, setIsLockedSupplier] = useState(false);
  const [deliveryQrEnabled, setDeliveryQrEnabled] = useState(true);

  // Hydrate filters from URL (List View ONLY)
  const [hydrated, setHydrated] = useState(false);

  // Filter state (synced with URL query params)
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [quoteFilter, setQuoteFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [busyId, setBusyId] = useState<string | null>(null);

  // Delivery date / dispatch modal
  const [dispatchPo, setDispatchPo] = useState<SupplierOrder | null>(null);
  const [trackingNo, setTrackingNo] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");

  // QR modal
  const [qrModal, setQrModal] = useState<{ poNumber: string; token: string } | null>(null);

  // Hydrate filters from URL
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("stage")) setStageFilter(params.get("stage") || "");
    if (params.get("location")) setLocationFilter(params.get("location") || "");
    if (params.get("quote")) setQuoteFilter(params.get("quote") || "");
    if (params.get("payment")) setPaymentFilter(params.get("payment") || "");
    if (params.get("q")) setSearch(params.get("q") || "");
    if (params.get("from")) setDateFrom(params.get("from") || "");
    if (params.get("to")) setDateTo(params.get("to") || "");
    setHydrated(true);
  }, []);

  // Sync URL when filters change
  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (stageFilter) params.set("stage", stageFilter);
    if (locationFilter) params.set("location", locationFilter);
    if (quoteFilter) params.set("quote", quoteFilter);
    if (paymentFilter) params.set("payment", paymentFilter);
    if (search.trim()) params.set("q", search.trim());
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);
    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }, [hydrated, stageFilter, locationFilter, quoteFilter, paymentFilter, search, dateFrom, dateTo]);

  useEffect(() => {
    setPage(1);
  }, [stageFilter, locationFilter, quoteFilter, paymentFilter, search, dateFrom, dateTo]);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setErrorMsg(null);
    }
    try {
      const res = await fetch("/api/v1/supplier-workspace/orders", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || body?.message || "Failed to load purchase orders.");
      }
      const json = await res.json();
      setIsLockedSupplier(Boolean(json?.data?.is_locked_supplier));
      setDeliveryQrEnabled(
        typeof json?.data?.delivery_qr_enabled === "boolean" ? json.data.delivery_qr_enabled : true,
      );
      setOrders(json?.data?.orders ?? []);
    } catch (err: any) {
      if (!silent) {
        setErrorMsg(err?.message || "Could not load supplier purchase orders.");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useRealtimeTopic(
    ["po.updated", "quotation.updated", "damage.updated"],
    () => {
      void load(true);
    },
    { debounceMs: 250 },
  );

  async function advanceStage(
    poId: string,
    stage: string,
    extra?: { tracking_number?: string; vehicle_number?: string; supplier_delivery_date?: string },
  ) {
    setBusyId(poId);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/supplier-workspace/orders/${poId}/stage`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({ stage, ...extra }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`Purchase order updated to ${stage.replace(/_/g, " ")}.`);
        if (
          deliveryQrEnabled &&
          body?.data?.delivery_qr_token &&
          (stage === "delivered" || stage === "order_delivered")
        ) {
          setQrModal({
            poNumber: String(body.data.number ?? poId),
            token: String(body.data.delivery_qr_token),
          });
        }
        await load();
      } else {
        notify.error(body?.error?.message || body?.message || "Stage update rejected.");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function submitDispatch(e: FormEvent) {
    e.preventDefault();
    if (!dispatchPo) return;
    if (!deliveryDate) {
      notify.error("Please select a delivery date.");
      return;
    }
    setBusyId(dispatchPo.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/supplier-workspace/orders/${dispatchPo.id}/delivery-date`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({
          delivery_date: deliveryDate,
          tracking_number: trackingNo.trim() || undefined,
          vehicle_number: vehicleNo.trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        notify.success(`Delivery date updated to ${deliveryDate}. Retailer notified.`);
        await load();
      } else {
        notify.error(body?.error?.message || body?.message || "Could not update delivery date.");
      }
    } finally {
      setBusyId(null);
      setDispatchPo(null);
      setTrackingNo("");
      setVehicleNo("");
      setDeliveryDate("");
    }
  }

  function openDeliveryDateModal(po: SupplierOrder) {
    setDispatchPo(po);
    setTrackingNo(po.tracking_number || "");
    setVehicleNo("");
    setDeliveryDate(po.supplier_delivery_date || "");
  }

  function handleNextStep(po: SupplierOrder, stepId: SupplierNextStepId) {
    switch (stepId) {
      case "create_quotation":
        router.push(`/suppliers/quotations/new?po_id=${po.id}`);
        return;
      case "view_quotation":
        if (po.quotations?.[0]?.id) {
          router.push(`/suppliers/quotations/${po.quotations[0].id}`);
        } else {
          router.push(`/suppliers/quotations?po_id=${po.id}`);
        }
        return;
      case "confirm_order":
        void advanceStage(po.id, "order_confirmed");
        return;
      case "set_delivery_date":
        openDeliveryDateModal(po);
        return;
      case "mark_delivered":
        void advanceStage(po.id, "delivered");
        return;
      case "show_delivery_qr":
        if (po.delivery_qr_token) {
          setQrModal({ poNumber: po.number, token: po.delivery_qr_token });
        }
        return;
      case "view_detail":
      default:
        router.push(`/suppliers/orders/${po.id}`);
        return;
    }
  }

  function buildActionGroups(po: SupplierOrder): PoActionGroup[] {
    const col = resolveSupplierColumn(po);
    const isBusy = busyId === po.id;
    return [
      {
        heading: "ORDER",
        items: [
          {
            id: "detail",
            label: "View purchase detail",
            icon: <Eye className="h-3.5 w-3.5" />,
            highlighted: true,
            href: `/suppliers/orders/${po.id}`,
          },
          {
            id: "quote",
            label: "Create quotation",
            icon: <FilePlus2 className="h-3.5 w-3.5" />,
            href: `/suppliers/quotations/new?po_id=${po.id}`,
            hidden: !isLockedSupplier,
          },
          {
            id: "confirm",
            label: "Confirm order",
            icon: <CheckCircle2 className="h-3.5 w-3.5" />,
            disabled: isBusy || col === "confirmed" || col === "delivered",
            onClick: () => void advanceStage(po.id, "order_confirmed"),
          },
        ],
      },
      {
        heading: "DELIVERY",
        items: [
          {
            id: "delivery_date",
            label: "Set / update delivery date",
            icon: <CalendarClock className="h-3.5 w-3.5" />,
            disabled: isBusy || col === "delivered",
            onClick: () => openDeliveryDateModal(po),
          },
          {
            id: "mark_delivered",
            label: "Mark delivered",
            icon: <PackageCheck className="h-3.5 w-3.5" />,
            disabled: isBusy || col === "delivered",
            onClick: () => void advanceStage(po.id, "delivered"),
          },
          {
            id: "show_qr",
            label: "Show delivery QR",
            icon: <QrCode className="h-3.5 w-3.5" />,
            hidden: !deliveryQrEnabled || !po.delivery_qr_token,
            onClick: () => {
              if (po.delivery_qr_token) {
                setQrModal({ poNumber: po.number, token: po.delivery_qr_token });
              }
            },
          },
        ],
      },
      {
        heading: "SHARE",
        items: [
          {
            id: "pdf",
            label: "Download PDF",
            icon: <Download className="h-3.5 w-3.5" />,
            href: `/api/v1/purchases/${po.id}/pdf`,
            external: true,
          },
        ],
      },
    ];
  }

  // Filter options
  const locationOptions = useMemo(() => {
    const names = new Set<string>();
    orders.forEach((o) => {
      if (o.store_name) names.add(o.store_name);
    });
    return Array.from(names).sort();
  }, [orders]);

  // Base filtered orders (excluding stage filter so KPI tiles stay contextual)
  const baseFilteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((po) => {
      const day = po.created_at.slice(0, 10);
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      if (locationFilter && (po.store_name || "") !== locationFilter) return false;
      if (quoteFilter && (po.quotation_status || "none") !== quoteFilter) return false;
      if (paymentFilter && (po.payment_status || "unpaid") !== paymentFilter) return false;
      if (q) {
        const hay = `${po.number} ${po.order_reference || ""} ${po.store_name || ""} ${po.quotations?.[0]?.quote_number || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, dateFrom, dateTo, locationFilter, quoteFilter, paymentFilter, search]);

  // Final filtered orders including stage filter
  const filteredOrders = useMemo(() => {
    if (!stageFilter) return baseFilteredOrders;
    return baseFilteredOrders.filter((po) => {
      const col = resolveSupplierColumn(po);
      if (stageFilter === "new" || stageFilter === "quoted" || stageFilter === "confirmed" || stageFilter === "delivered") {
        return col === stageFilter;
      }
      return (po.supplier_stage || "").toLowerCase() === stageFilter;
    });
  }, [baseFilteredOrders, stageFilter]);

  // Pipeline column buckets
  const columnsMap = useMemo(() => {
    const map: Record<SupplierPipelineColumn, SupplierOrder[]> = {
      new: [],
      quoted: [],
      confirmed: [],
      delivered: [],
    };
    for (const po of filteredOrders) {
      map[resolveSupplierColumn(po)].push(po);
    }
    return map;
  }, [filteredOrders]);

  // KPI counts across all non-stage-filtered orders
  const kpi = useMemo(() => {
    const counts: Record<SupplierPipelineColumn, number> = {
      new: 0,
      quoted: 0,
      confirmed: 0,
      delivered: 0,
    };
    for (const po of baseFilteredOrders) {
      counts[resolveSupplierColumn(po)] += 1;
    }
    return counts;
  }, [baseFilteredOrders]);

  // Pagination for List View
  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / LIST_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedOrders = useMemo(() => {
    const start = (safePage - 1) * LIST_PAGE_SIZE;
    return filteredOrders.slice(start, start + LIST_PAGE_SIZE);
  }, [filteredOrders, safePage]);

  const hasActiveFilters = Boolean(
    dateFrom || dateTo || locationFilter || stageFilter || quoteFilter || paymentFilter || search.trim(),
  );

  function resetFilters() {
    setDateFrom("");
    setDateTo("");
    setLocationFilter("");
    setStageFilter("");
    setQuoteFilter("");
    setPaymentFilter("");
    setSearch("");
  }

  function renderSupplierCard(po: SupplierOrder, column: SupplierPipelineColumn) {
    const meta = getSupplierStageMeta(po);
    const accepted = isQuotationAccepted(po);
    const steps = getSupplierNextSteps(po, {
      deliveryQrEnabled,
      canCreateQuotation: isLockedSupplier,
    });
    const isBusy = busyId === po.id;
    const itemCount = po.lines?.length ?? 0;

    return (
      <article
        key={po.id}
        className="flex flex-col justify-between rounded-[18px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] transition hover:border-accent/35 hover:shadow-[0_8px_24px_rgba(20,18,43,0.06)]"
      >
        <div className="space-y-3">
          {/* Row 1: PO Ref + Right badge or date */}
          <div className="flex items-center justify-between gap-2">
            <Link
              href={`/suppliers/orders/${po.id}`}
              className="truncate text-left text-[15px] font-bold tracking-tight text-accent hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              {po.number}
            </Link>

            {column === "quoted" ? (
              accepted ? (
                <PoStatusPill label="Accepted" tone="green" />
              ) : meta.quoteBadge ? (
                <PoStatusPill label={meta.quoteBadge.label} tone={meta.quoteBadge.tone} />
              ) : (
                <span className="shrink-0 text-[12.5px] font-medium text-muted">
                  {formatShortDate(po.created_at)}
                </span>
              )
            ) : column === "delivered" ? (
              <PoStatusPill label="Delivered" tone="green" />
            ) : (
              <span className="shrink-0 text-[12.5px] font-medium text-muted">
                {formatShortDate(po.created_at)}
              </span>
            )}
          </div>

          {/* Row 2: Deliver to + item count */}
          <p className="truncate text-[13px] text-muted">
            Deliver to{" "}
            <span className="font-semibold text-ink">{po.store_name || "Default Warehouse"}</span>
            {" · "}
            <span>
              {itemCount} item{itemCount === 1 ? "" : "s"}
            </span>
          </p>

          {/* Row 3: Total */}
          <div className="pt-0.5">
            <div className="text-[11.5px] font-medium text-muted">Total</div>
            <div className="num text-[20px] font-bold leading-snug tracking-tight text-ink">
              {inr(po.total_paise)}
            </div>
          </div>

          {/* Row 4: Optional soft-purple status note */}
          {meta.note ? (
            <div className="rounded-[10px] bg-accent-soft px-3 py-2 text-[12.5px] font-medium text-accent">
              {meta.note}
            </div>
          ) : null}
        </div>

        {/* Footer: Next Step button(s) + overflow menu */}
        <div className="mt-4 flex items-center gap-2 border-t border-line/70 pt-3.5">
          {steps.length === 2 ? (
            <div className="grid flex-1 grid-cols-2 gap-2">
              {steps.map((step) => (
                <PoNextStepButton
                  key={step.id}
                  label={step.label}
                  variant={step.variant}
                  size="card"
                  disabled={isBusy}
                  onClick={() => handleNextStep(po, step.id)}
                  className="px-2.5 text-[12.5px] leading-tight"
                />
              ))}
            </div>
          ) : (
            <PoNextStepButton
              label={steps[0].label}
              variant={steps[0].id === "show_delivery_qr" ? "primary" : steps[0].variant}
              size="card"
              disabled={isBusy}
              onClick={() => handleNextStep(po, steps[0].id)}
              className="flex-1"
            />
          )}
          <PoActionsMenu
            groups={buildActionGroups(po)}
            triggerLabel={`More actions for ${po.number}`}
            align="right"
          />
        </div>
      </article>
    );
  }

  return (
    <div className="space-y-6 pb-14">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-accent-soft text-accent">
            <ShoppingBag className="h-5 w-5" />
          </span>
          <div>
            <p className="text-[12px] font-medium text-muted">Suppliers / Purchase Orders</p>
            <h1 className="text-[28px] font-bold leading-tight tracking-tight text-ink">
              Purchase Orders
            </h1>
            <p className="mt-0.5 text-[14px] text-muted">
              Quote incoming retailer purchase orders, confirm delivery dates, and hand off deliveries via QR.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            <RefreshCw className={cn("h-4 w-4 text-muted", loading && "animate-spin")} />
            <span>Refresh</span>
          </button>
          {isLockedSupplier ? (
            <Link
              href="/suppliers/quotations/new"
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
            >
              <FileText className="h-4 w-4" />
              <span>Create Quotation</span>
            </Link>
          ) : null}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-[18px] border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <label htmlFor="supplier-po-search" className="sr-only">
              Search purchase orders
            </label>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              id="supplier-po-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO number, store, or quote..."
              className="h-10 w-full rounded-[12px] border border-line bg-surface pl-10 pr-3 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div>
            <DateRangePicker
              from={dateFrom}
              to={dateTo}
              onChange={({ from, to }) => {
                setDateFrom(from);
                setDateTo(to);
              }}
              placeholder="Date range"
            />
          </div>

          <select
            aria-label="Filter by delivery location"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            className="h-10 w-full rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-accent"
          >
            <option value="">All Locations</option>
            {locationOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by stage"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="h-10 w-full rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-accent"
          >
            <option value="">All Stages</option>
            <option value="new">New</option>
            <option value="quoted">Quoted</option>
            <option value="confirmed">Confirmed</option>
            <option value="delivered">Delivered</option>
          </select>

          <div className="flex items-center gap-2">
            <select
              aria-label="Filter by quotation status"
              value={quoteFilter}
              onChange={(e) => setQuoteFilter(e.target.value)}
              className="h-10 w-full rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-accent"
            >
              <option value="">All Quotes</option>
              <option value="requested">Requested</option>
              <option value="submitted">Submitted</option>
              <option value="accepted">Accepted</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by payment status"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="h-10 rounded-[12px] border border-line bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-accent"
            >
              <option value="">All Payments</option>
              <option value="paid">Paid</option>
              <option value="partial">Partial</option>
              <option value="unpaid">Unpaid</option>
            </select>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-10 cursor-pointer items-center rounded-[12px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                Reset filters
              </button>
            ) : null}
          </div>

          <span className="text-[12.5px] font-medium text-muted">
            Showing <strong className="text-ink">{filteredOrders.length}</strong> of{" "}
            <strong className="text-ink">{orders.length}</strong> orders
          </span>
        </div>
      </div>

      {/* Error State or LIST VIEW ONLY (Image 9 aesthetics — actions on RIGHT) */}
      {errorMsg ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-line bg-surface px-6 py-12 text-center">
          <AlertCircle className="h-8 w-8 text-rose-600 dark:text-rose-400" />
          <h2 className="mt-3 text-[16px] font-bold text-ink">Unable to load purchase orders</h2>
          <p className="mt-1 max-w-md text-[13.5px] text-muted">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-4 inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95"
          >
            <RefreshCw className="h-4 w-4" />
            Try again
          </button>
        </div>
      ) : (
        /* LIST VIEW TABLE ONLY (Zero Card/Kanban View — Primary Actions + ⋮ Menu on RIGHT) */
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-[13px]">
              <thead className="sticky top-0 z-10 border-b border-line bg-surface-muted/80 backdrop-blur-xs">
                <tr className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                  <th className="px-4 py-3.5">PO #</th>
                  <th className="px-4 py-3.5">Delivery Location</th>
                  <th className="px-4 py-3.5">Items</th>
                  <th className="px-4 py-3.5 text-right">Total</th>
                  <th className="px-4 py-3.5">Stage</th>
                  <th className="px-4 py-3.5">Quotation</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <PoTableSkeleton columns={7} rows={6} />
                ) : pagedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-16 text-center text-muted">
                      <Package className="mx-auto mb-2.5 h-9 w-9 text-muted/40" />
                      <div className="text-[14px] font-semibold text-ink">No purchase orders found</div>
                      <div className="mt-1 text-[13px] text-muted">
                        {hasActiveFilters
                          ? "Try adjusting or resetting your filters."
                          : "Incoming retailer purchase orders will appear here."}
                      </div>
                    </td>
                  </tr>
                ) : (
                  pagedOrders.map((po) => {
                    const meta = getSupplierStageMeta(po);
                    const steps = getSupplierNextSteps(po, {
                      deliveryQrEnabled,
                      canCreateQuotation: isLockedSupplier,
                    });
                    const isBusy = busyId === po.id;
                    const itemCount = po.lines?.length ?? 0;
                    const latestQ = po.quotations?.[0];

                    return (
                      <tr
                        key={po.id}
                        className="transition hover:bg-surface-muted/40"
                      >
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <Link
                            href={`/suppliers/orders/${po.id}`}
                            className="font-bold text-accent hover:underline"
                          >
                            {po.number}
                          </Link>
                          <div className="text-[11px] text-muted">
                            {formatTableDate(po.created_at)}
                            {po.order_reference ? ` · ${po.order_reference}` : ""}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-medium text-ink">
                          {po.store_name || "Default Warehouse"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-muted">
                          {itemCount} item{itemCount === 1 ? "" : "s"}
                        </td>
                        <td className="num whitespace-nowrap px-4 py-3.5 text-right font-bold text-ink">
                          {inr(po.total_paise)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <PoStatusPill label={meta.label} tone={meta.tone} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          {meta.quoteBadge && latestQ ? (
                            <Link
                              href={`/suppliers/quotations/${latestQ.id}`}
                              className="inline-flex rounded-full"
                            >
                              <PoStatusPill
                                label={meta.quoteBadge.label}
                                tone={meta.quoteBadge.tone}
                                className="hover:opacity-90"
                              />
                            </Link>
                          ) : (
                            <span className="text-[12.5px] font-semibold text-amber-700 dark:text-amber-300">
                              Awaiting quote
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <IconActionButton
                              label={`View ${po.number}`}
                              tone="sky"
                              href={`/suppliers/orders/${po.id}`}
                              icon={<Eye className="h-3.5 w-3.5" />}
                            />
                            {steps
                              .filter((step) => step.id !== "view_detail")
                              .map((step) => {
                                const stepConfig: Record<
                                  Exclude<SupplierNextStepId, "view_detail">,
                                  { label: string; tone: IconActionTone; icon: ReactNode }
                                > = {
                                  create_quotation: {
                                    label: "Submit Quote",
                                    tone: "accent",
                                    icon: <FileText className="h-3.5 w-3.5" />,
                                  },
                                  view_quotation: {
                                    label: "View Quotation",
                                    tone: "indigo",
                                    icon: <FileText className="h-3.5 w-3.5" />,
                                  },
                                  confirm_order: {
                                    label: "Accept / Confirm Order",
                                    tone: "emerald",
                                    icon: <CheckCircle2 className="h-3.5 w-3.5" />,
                                  },
                                  set_delivery_date: {
                                    label: "Confirm Delivery Date",
                                    tone: "indigo",
                                    icon: <CalendarCheck className="h-3.5 w-3.5" />,
                                  },
                                  mark_delivered: {
                                    label: "Mark Delivered",
                                    tone: "emerald",
                                    icon: <PackageCheck className="h-3.5 w-3.5" />,
                                  },
                                  show_delivery_qr: {
                                    label: "Delivery QR",
                                    tone: "accent",
                                    icon: <QrCode className="h-3.5 w-3.5" />,
                                  },
                                };
                                const cfg = stepConfig[step.id as Exclude<SupplierNextStepId, "view_detail">];
                                return (
                                  <IconActionButton
                                    key={step.id}
                                    label={cfg.label}
                                    tone={cfg.tone}
                                    disabled={isBusy}
                                    icon={cfg.icon}
                                    onClick={() => handleNextStep(po, step.id)}
                                  />
                                );
                              })}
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

          {/* Pagination */}
          {!loading && filteredOrders.length > LIST_PAGE_SIZE ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-[13px] text-muted">
              <span>
                Page <strong className="text-ink">{safePage}</strong> of{" "}
                <strong className="text-ink">{totalPages}</strong> ({filteredOrders.length} orders)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-[12px] border border-line bg-surface px-3 font-semibold text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-[12px] border border-line bg-surface px-3 font-semibold text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Set / Update Delivery Date Modal */}
      {dispatchPo ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={() => setDispatchPo(null)}
        >
          <form
            onSubmit={submitDispatch}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-[18px] border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-[16px] font-bold text-ink">
                Set Delivery Date — {dispatchPo.number}
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setDispatchPo(null)}
                className="inline-flex size-9 cursor-pointer items-center justify-center rounded-[10px] text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="block text-[12.5px] font-semibold text-ink">
              Expected Delivery Date
              <div className="mt-1.5">
                <DatePicker
                  value={deliveryDate}
                  onChange={(v) => setDeliveryDate(v)}
                  placeholder="Select delivery date"
                />
              </div>
            </div>
            <label className="block text-[12.5px] font-semibold text-ink">
              Tracking / Waybill Reference
              <input
                value={trackingNo}
                onChange={(e) => setTrackingNo(e.target.value)}
                placeholder="TRK-00981"
                className="mt-1.5 h-10 w-full rounded-[12px] border border-line bg-surface px-3 text-[13.5px] text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-[12.5px] font-semibold text-ink">
              Vehicle Number (Optional)
              <input
                value={vehicleNo}
                onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                placeholder="KA-01-AB-1234"
                className="mt-1.5 h-10 w-full rounded-[12px] border border-line bg-surface px-3 font-mono text-[13.5px] text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDispatchPo(null)}
                className="inline-flex h-10 cursor-pointer items-center rounded-[12px] border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === dispatchPo.id}
                className="inline-flex h-10 cursor-pointer items-center rounded-[12px] bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
              >
                {busyId === dispatchPo.id ? "Updating..." : "Save Delivery Date"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Delivery QR Modal */}
      <DeliveryQrModal
        poNumber={qrModal?.poNumber ?? ""}
        token={qrModal?.token ?? null}
        onClose={() => setQrModal(null)}
      />
    </div>
  );
}
