export type PoStatusTone = "amber" | "purple" | "blue" | "teal" | "green" | "red" | "neutral";

export type RetailerStageKey =
  | "quote_requested"
  | "quote_received"
  | "ordered"
  | "dispatched"
  | "delivered_grn"
  | "received"
  | "cancelled";

export type SupplierPipelineColumn = "new" | "quoted" | "confirmed" | "delivered";

export interface PoLike {
  status?: string | null;
  quotation_status?: string | null;
  supplier_stage?: string | null;
  lifecycle_stage?: string | null;
  payment_status?: string | null;
  supplier_delivery_date?: string | null;
  expected_delivery_date?: string | null;
  delivery_qr_token?: string | null;
  latest_quotation_number?: string | null;
  latest_quotation_id?: string | null;
  latest_quotation_status?: string | null;
  quotations?: Array<{ id: string; quote_number: string; status: string; total_paise?: number }>;
}

export const RETAILER_PROGRESS_STEPS = [
  "Requested",
  "Quoted",
  "Ordered",
  "Dispatched",
  "Received",
] as const;

export const SUPPLIER_PIPELINE_COLUMNS: {
  key: SupplierPipelineColumn;
  label: string;
  badgeTone: PoStatusTone;
}[] = [
  { key: "new", label: "New", badgeTone: "amber" },
  { key: "quoted", label: "Quoted", badgeTone: "blue" },
  { key: "confirmed", label: "Confirmed", badgeTone: "purple" },
  { key: "delivered", label: "Delivered", badgeTone: "green" },
];

export const TONE_CLASSES: Record<PoStatusTone, string> = {
  amber:
    "border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200",
  purple:
    "border border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/60 dark:text-violet-200",
  blue:
    "border border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-200",
  teal:
    "border border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-800/70 dark:bg-teal-950/60 dark:text-teal-200",
  green:
    "border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200",
  red:
    "border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200",
  neutral:
    "border border-line bg-surface-muted text-muted",
};

/**
 * Normalize a PO's mixed legacy + lifecycle fields into a single canonical Retailer stage.
 */
export function resolveRetailerStage(po: PoLike): RetailerStageKey {
  const ls = (po.lifecycle_stage || "").toLowerCase();
  const st = (po.status || "").toLowerCase();
  const qs = (po.quotation_status || "").toLowerCase();
  const ss = (po.supplier_stage || "").toLowerCase();

  if (ls === "cancelled" || st === "cancelled") return "cancelled";
  if (ls === "payment_clearance" || st === "received" || st === "fully_received" || st === "closed") {
    return "received";
  }
  if (ls === "order_delivered" || ss === "delivered" || st === "partially_received") {
    return "delivered_grn";
  }
  if (ls === "delivery_date_set" || ss === "dispatched" || st === "sent") {
    return "dispatched";
  }
  if (ls === "order_confirmed" || ls === "quotation_accepted" || ss === "accepted" || ss === "preparing" || st === "approved" || st === "ordered" || qs === "accepted") {
    return "ordered";
  }
  if (ls === "quotation_sent" || qs === "submitted" || ss === "quoted") {
    return "quote_received";
  }
  return "quote_requested";
}

export function getRetailerStatusMeta(po: PoLike): {
  stage: RetailerStageKey;
  label: string;
  tone: PoStatusTone;
  progressCount: number; // 1..5
  banner: string | null;
} {
  const stage = resolveRetailerStage(po);
  const quoteNo = po.latest_quotation_number || po.quotations?.[0]?.quote_number || null;
  const etaRaw = po.supplier_delivery_date || po.expected_delivery_date || null;
  const etaFormatted = etaRaw
    ? new Date(etaRaw + (etaRaw.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
      })
    : null;

  switch (stage) {
    case "quote_requested":
      return {
        stage,
        label: (po.quotation_status || "").toLowerCase() === "requested" ? "Quote Requested" : "Pending",
        tone: "amber",
        progressCount: 1,
        banner: "Waiting for supplier quotation",
      };
    case "quote_received":
      return {
        stage,
        label: "Quote Received",
        tone: "purple",
        progressCount: 2,
        banner: quoteNo
          ? `Quotation ${quoteNo} is ready to accept`
          : "Supplier quotation is ready to review",
      };
    case "ordered":
      return {
        stage,
        label: "Ordered",
        tone: "blue",
        progressCount: 3,
        banner: etaFormatted ? `Delivery expected ${etaFormatted}` : null,
      };
    case "dispatched":
      return {
        stage,
        label: "Dispatched",
        tone: "blue",
        progressCount: 4,
        banner: po.delivery_qr_token
          ? "Delivery arrived. Scan supplier QR to open GRN"
          : etaFormatted
            ? `In transit — expected ${etaFormatted}`
            : "Order dispatched by supplier",
      };
    case "delivered_grn":
      return {
        stage,
        label: "Delivered",
        tone: "blue",
        progressCount: 4,
        banner: "Delivery arrived. Scan supplier QR to open GRN",
      };
    case "received":
      return {
        stage,
        label: "Received",
        tone: "green",
        progressCount: 5,
        banner: null,
      };
    case "cancelled":
      return {
        stage,
        label: "Cancelled",
        tone: "red",
        progressCount: 0,
        banner: null,
      };
  }
}

export type RetailerNextStepId =
  | "nudge_supplier"
  | "review_quotation"
  | "track_order"
  | "review_grn"
  | "view_grn";

export function getRetailerNextStep(po: PoLike): {
  id: RetailerNextStepId;
  label: string;
  compactLabel: string;
  variant: "primary" | "soft" | "secondary";
} {
  const stage = resolveRetailerStage(po);
  switch (stage) {
    case "quote_requested":
      return { id: "nudge_supplier", label: "Nudge supplier", compactLabel: "Nudge supplier", variant: "secondary" };
    case "quote_received":
      return { id: "review_quotation", label: "Review quotation", compactLabel: "Review quote", variant: "primary" };
    case "ordered":
      return { id: "track_order", label: "Track order", compactLabel: "Track order", variant: "soft" };
    case "dispatched":
    case "delivered_grn":
      return { id: "review_grn", label: "Review GRN / Receive", compactLabel: "Review GRN", variant: "primary" };
    case "received":
    case "cancelled":
    default:
      return { id: "view_grn", label: "View GRN", compactLabel: "View GRN", variant: "secondary" };
  }
}

export function getPaymentStatusMeta(paymentStatus?: string | null): {
  label: string;
  tone: PoStatusTone;
} {
  const p = (paymentStatus || "unpaid").toLowerCase();
  if (p === "paid") return { label: "Paid", tone: "green" };
  if (p === "partial") return { label: "Partial", tone: "amber" };
  return { label: "Unpaid", tone: "red" };
}

/**
 * Normalize a PO into one of the 4 Supplier Pipeline Columns: New, Quoted, Confirmed, Delivered.
 */
export function resolveSupplierColumn(po: PoLike): SupplierPipelineColumn {
  const ls = (po.lifecycle_stage || "").toLowerCase();
  const ss = (po.supplier_stage || "").toLowerCase();
  const st = (po.status || "").toLowerCase();
  const qs = (po.quotation_status || "").toLowerCase();

  if (
    ls === "order_delivered" ||
    ls === "payment_clearance" ||
    ss === "delivered" ||
    st === "received" ||
    st === "fully_received" ||
    st === "closed"
  ) {
    return "delivered";
  }
  if (
    ls === "order_confirmed" ||
    ls === "delivery_date_set" ||
    ss === "preparing" ||
    ss === "dispatched" ||
    (ss === "accepted" && qs !== "accepted")
  ) {
    return "confirmed";
  }
  if (
    ls === "quotation_sent" ||
    ls === "quotation_accepted" ||
    ss === "quoted" ||
    qs === "submitted" ||
    qs === "accepted" ||
    (po.quotations && po.quotations.length > 0)
  ) {
    return "quoted";
  }
  return "new";
}

export function isQuotationAccepted(po: PoLike): boolean {
  const ls = (po.lifecycle_stage || "").toLowerCase();
  const qs = (po.quotation_status || "").toLowerCase();
  const latestQ = po.quotations?.[0]?.status?.toLowerCase() || "";
  return ls === "quotation_accepted" || qs === "accepted" || latestQ === "accepted" || latestQ === "selected";
}

export function getSupplierStageMeta(po: PoLike): {
  column: SupplierPipelineColumn;
  label: string;
  tone: PoStatusTone;
  note: string | null;
  quoteBadge: { label: string; tone: PoStatusTone } | null;
} {
  const column = resolveSupplierColumn(po);
  const latestQ = po.quotations?.[0];
  const accepted = isQuotationAccepted(po);

  let quoteBadge: { label: string; tone: PoStatusTone } | null = null;
  if (latestQ) {
    const qst = (latestQ.status || "sent").toLowerCase();
    if (qst === "accepted" || qst === "selected" || accepted) {
      quoteBadge = { label: `${latestQ.quote_number} accepted`, tone: "green" };
    } else {
      quoteBadge = { label: `${latestQ.quote_number} sent`, tone: "purple" };
    }
  }

  switch (column) {
    case "new":
      return { column, label: "New", tone: "amber", note: null, quoteBadge };
    case "quoted":
      return {
        column,
        label: "Quoted",
        tone: "blue",
        note: accepted ? null : "Waiting for retailer to accept",
        quoteBadge,
      };
    case "confirmed":
      return {
        column,
        label: "Confirmed",
        tone: "purple",
        note: po.supplier_delivery_date ? `Delivery date: ${po.supplier_delivery_date}` : null,
        quoteBadge,
      };
    case "delivered":
      return {
        column,
        label: "Delivered",
        tone: "green",
        note: po.delivery_qr_token ? "Show QR for retailer to scan" : null,
        quoteBadge,
      };
  }
}

export type SupplierNextStepId =
  | "create_quotation"
  | "view_quotation"
  | "confirm_order"
  | "set_delivery_date"
  | "mark_delivered"
  | "show_delivery_qr"
  | "view_detail";

export function getSupplierNextSteps(
  po: PoLike,
  opts: { deliveryQrEnabled: boolean; canCreateQuotation: boolean },
): Array<{
  id: SupplierNextStepId;
  label: string;
  variant: "primary" | "soft" | "secondary";
}> {
  const column = resolveSupplierColumn(po);
  const accepted = isQuotationAccepted(po);

  if (column === "new") {
    return opts.canCreateQuotation
      ? [{ id: "create_quotation", label: "Create quotation", variant: "primary" }]
      : [{ id: "view_detail", label: "View details", variant: "secondary" }];
  }
  if (column === "quoted") {
    if (accepted) {
      return [{ id: "confirm_order", label: "Confirm order", variant: "primary" }];
    }
    return [{ id: "view_quotation", label: "View quotation", variant: "secondary" }];
  }
  if (column === "confirmed") {
    return [
      { id: "set_delivery_date", label: "Set delivery date", variant: "soft" },
      { id: "mark_delivered", label: "Mark delivered", variant: "primary" },
    ];
  }
  // delivered
  if (opts.deliveryQrEnabled && po.delivery_qr_token) {
    return [{ id: "show_delivery_qr", label: "Show delivery QR", variant: "soft" }];
  }
  return [{ id: "view_detail", label: "View details", variant: "secondary" }];
}
