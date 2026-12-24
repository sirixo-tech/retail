export type GrnExceptionType = "" | "damaged" | "short" | "excess" | "rejected";

export type GrnLineDraft = {
  id: string;
  store_item_id: string;
  name: string;
  sku?: string | null;
  ordered_qty: number;
  cost_paise: number;
  received_qty: number;
  exception: GrnExceptionType;
  exception_qty: number;
  batch_number: string;
  manufacturing_date?: string;
  expires_on: string;
  shelf_life_value?: number | null;
  shelf_life_unit?: string | null;
  notes: string;
};

export function computeGrnExpiryDate(
  mfgDate: string | undefined,
  shelfLifeValue: number | null | undefined,
  shelfLifeUnit: string | null | undefined,
): string {
  const clean = (mfgDate || "").trim();
  const val = Number(shelfLifeValue);
  if (!clean || !/^\d{4}-\d{2}-\d{2}/.test(clean) || !Number.isFinite(val) || val <= 0) {
    return "";
  }
  const [y, m, d] = clean.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return "";
  const unit = (shelfLifeUnit || "days").toLowerCase();
  const n = Math.round(val);
  if (unit === "years" || unit === "year") dt.setUTCFullYear(dt.getUTCFullYear() + n);
  else if (unit === "months" || unit === "month") dt.setUTCMonth(dt.getUTCMonth() + n);
  else if (unit === "weeks" || unit === "week") dt.setUTCDate(dt.getUTCDate() + n * 7);
  else dt.setUTCDate(dt.getUTCDate() + n);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export type GrnPurchaseMeta = {
  id: string;
  store_id?: string | null;
  number: string;
  status: string;
  lifecycle_stage?: string | null;
  quotation_status?: string | null;
  supplier_stage?: string | null;
  payment_status?: string | null;
  supplier_name?: string | null;
  store_name?: string | null;
  total_paise: number;
  created_at: string;
};

export type GrnSubmitPayload = {
  client_uuid: string;
  lines: Array<{
    line_id: string;
    store_item_id: string;
    received_qty: number;
    exception: GrnExceptionType | undefined;
    exception_qty: number | undefined;
    batch_number: string | undefined;
    manufacturing_date?: string | undefined;
    expires_on: string | undefined;
    notes: string | undefined;
  }>;
};

/**
 * Produces the exact byte-for-byte payload sent to POST /api/v1/purchases/{id}/goods-receipts.
 */
export function buildGrnSubmitPayload(
  lines: GrnLineDraft[],
  challanNote: string,
  clientUuid: string,
): GrnSubmitPayload {
  return {
    client_uuid: clientUuid,
    lines: lines.map((l) => ({
      line_id: l.id,
      store_item_id: l.store_item_id,
      received_qty: l.received_qty,
      exception: l.exception || undefined,
      exception_qty: l.exception ? l.exception_qty : undefined,
      batch_number: l.batch_number.trim() || undefined,
      manufacturing_date: l.manufacturing_date?.trim() || undefined,
      expires_on: l.expires_on || undefined,
      notes: (l.notes || challanNote).trim() || undefined,
    })),
  };
}

export function getGrnLineBadge(line: Pick<GrnLineDraft, "ordered_qty" | "received_qty" | "exception" | "exception_qty">): {
  label: string;
  tone: "green" | "amber" | "red";
} {
  const exQty = line.exception ? Number(line.exception_qty || 0) : 0;
  if (line.received_qty === line.ordered_qty && exQty === 0 && !line.exception) {
    return { label: "Matches order", tone: "green" };
  }
  if (line.exception && exQty > 0) {
    const labelMap: Record<Exclude<GrnExceptionType, "">, string> = {
      damaged: "damaged",
      short: "short",
      excess: "excess",
      rejected: "rejected",
    };
    return {
      label: `${exQty} ${labelMap[line.exception]}`,
      tone: line.exception === "rejected" || line.exception === "damaged" ? "red" : "amber",
    };
  }
  const diff = line.received_qty - line.ordered_qty;
  if (diff < 0) {
    return { label: `${Math.abs(diff)} short`, tone: "amber" };
  }
  if (diff > 0) {
    return { label: `${diff} excess`, tone: "amber" };
  }
  return { label: "Exception flagged", tone: "amber" };
}

export const GRN_JOURNEY_STEPS = [
  { key: "po_created", label: "PO created" },
  { key: "quotation_accepted", label: "Quotation accepted" },
  { key: "order_confirmed", label: "Order confirmed" },
  { key: "dispatched", label: "Dispatched" },
  { key: "delivered", label: "Delivered" },
  { key: "grn_verification", label: "GRN verification" },
  { key: "payment", label: "Payment" },
] as const;

/**
 * Returns the 0-based active index into GRN_JOURNEY_STEPS (0..6, or 7 if all completed),
 * derived strictly from existing fields on GET /api/v1/purchases/{id}.
 */
export function deriveGrnJourneyStep(po: Pick<GrnPurchaseMeta, "lifecycle_stage" | "status" | "quotation_status" | "supplier_stage" | "payment_status">): number {
  const ls = (po.lifecycle_stage || "").toLowerCase();
  const st = (po.status || "").toLowerCase();
  const ps = (po.payment_status || "").toLowerCase();

  if ((ls === "payment_clearance" || st === "fully_received" || st === "received" || st === "closed") && ps === "paid") {
    return 7;
  }
  if (ls === "payment_clearance" || st === "fully_received" || st === "received" || st === "closed") {
    return 6; // Payment pending
  }
  // On the Review GRN & Receive screen, once delivered / dispatched / ordered, step 5 ("GRN verification") is the active inspection step
  if (ls === "order_delivered" || (po.supplier_stage || "").toLowerCase() === "delivered" || st === "partially_received") {
    return 5;
  }
  if (ls === "delivery_date_set" || (po.supplier_stage || "").toLowerCase() === "dispatched" || st === "sent") {
    return 5;
  }
  if (ls === "order_confirmed" || st === "approved" || st === "ordered") {
    return 5;
  }
  if (ls === "quotation_accepted" || (po.quotation_status || "").toLowerCase() === "accepted") {
    return 2;
  }
  if (ls === "quotation_sent" || (po.quotation_status || "").toLowerCase() === "submitted") {
    return 1;
  }
  return 5; // Default on GRN page: actively performing GRN verification
}

export function getGrnHeaderStatus(po: Pick<GrnPurchaseMeta, "lifecycle_stage" | "status" | "payment_status">): {
  label: string;
  tone: "amber" | "green" | "blue" | "red";
} {
  const ls = (po.lifecycle_stage || "").toLowerCase();
  const st = (po.status || "").toLowerCase();
  if (ls === "cancelled" || st === "cancelled") {
    return { label: "Cancelled", tone: "red" };
  }
  if (ls === "payment_clearance" || st === "fully_received" || st === "received" || st === "closed") {
    return { label: "GRN verified", tone: "green" };
  }
  if (st === "partially_received") {
    return { label: "Partially received", tone: "blue" };
  }
  return { label: "Awaiting verification", tone: "amber" };
}
