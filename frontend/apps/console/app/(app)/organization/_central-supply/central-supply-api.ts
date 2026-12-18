"use client";

export interface OrgDepartment {
  id: string;
  name: string;
  counter_name: string | null;
  zone: string | null;
  code: string | null;
  is_active: boolean;
}

export interface OrgWarehouse {
  id: string;
  name: string;
  code: string;
  city: string | null;
  state_code: string | null;
  gstin: string | null;
  address_line: string | null;
  pincode: string | null;
  accepts_online_orders: boolean;
  status: string;
  sku_count: number;
  enrolled_stores_count?: number;
  enrolled_store_names?: string[];
  open_indents_count?: number;
  direct_orders_count?: number;
  departments: OrgDepartment[];
}

export interface OrgCatalogItem {
  id: string;
  org_warehouse_id: string;
  canonical_sku: string;
  name: string;
  hsn_code: string | null;
  gst_bps: number;
  cost_paise: number;
  wholesale_price_paise: number;
  mrp_paise: number;
  org_department_id: string | null;
  on_hand: number;
  reserved: number;
}

export interface MemberEnrollmentRow {
  member_tenant_id: string;
  member_business_name: string;
  member_store_id: string;
  member_store_name: string;
  member_store_code: string;
  member_city: string | null;
  member_state_code: string | null;
  member_gstin: string | null;
  enrollment_mode: "own_only" | "org_replenishment" | "org_online_fulfillment" | "both";
  org_warehouse_id: string | null;
  pricing_mode: "at_cost" | "cost_plus_markup" | "wholesale_price";
  markup_bps: number;
  auto_approve_indents: boolean;
  gst_regime: {
    classification: "delivery_challan" | "distinct_person_igst" | "inter_entity_b2b";
    label: string;
    tax_mode: string;
    interstate: boolean;
  };
}

export interface OrgIndentLine {
  id: string;
  sku: string;
  name_snapshot: string;
  requested_qty: number;
  dispatched_qty: number;
  received_qty: number;
  unit_transfer_price_paise: number;
  tax_paise: number;
  line_total_paise: number;
}

export interface OrgIndent {
  id: string;
  indent_number: string;
  status: string;
  supply_classification: string;
  document_number: string | null;
  eway_bill_no: string | null;
  subtotal_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  total_paise: number;
  member_store_name: string;
  org_warehouse_name: string;
  org_warehouse_id?: string;
  notes: string | null;
  created_at: string;
  lines: OrgIndentLine[];
}

export interface DirectOnlineOrder {
  id: string;
  number: string;
  store_id?: string;
  allocated_store_id?: string;
  customer_name: string | null;
  status: string;
  total_paise: number;
  org_supply_settlement_type: string | null;
  org_settlement_invoice_no: string | null;
  org_settlement_total_paise: number | null;
  created_at: string;
}

export interface CentralSupplyOverview {
  central_supply_enabled: boolean;
  stats: {
    warehouses: number;
    departments: number;
    catalog_skus: number;
    total_member_stores: number;
    enrolled_member_stores: number;
    independent_member_stores: number;
    open_indents: number;
    direct_online_orders: number;
  };
  warehouses: OrgWarehouse[];
  catalog: OrgCatalogItem[];
  member_stores: MemberEnrollmentRow[];
  indents: OrgIndent[];
  direct_online_orders: DirectOnlineOrder[];
}

export const INDIAN_STATES: Array<{ code: string; name: string }> = [
  { code: "AP", name: "Andhra Pradesh" },
  { code: "AR", name: "Arunachal Pradesh" },
  { code: "AS", name: "Assam" },
  { code: "BR", name: "Bihar" },
  { code: "CG", name: "Chhattisgarh" },
  { code: "CH", name: "Chandigarh" },
  { code: "DL", name: "Delhi" },
  { code: "GA", name: "Goa" },
  { code: "GJ", name: "Gujarat" },
  { code: "HP", name: "Himachal Pradesh" },
  { code: "HR", name: "Haryana" },
  { code: "JH", name: "Jharkhand" },
  { code: "JK", name: "Jammu & Kashmir" },
  { code: "KA", name: "Karnataka" },
  { code: "KL", name: "Kerala" },
  { code: "LA", name: "Ladakh" },
  { code: "MH", name: "Maharashtra" },
  { code: "ML", name: "Meghalaya" },
  { code: "MN", name: "Manipur" },
  { code: "MP", name: "Madhya Pradesh" },
  { code: "MZ", name: "Mizoram" },
  { code: "NL", name: "Nagaland" },
  { code: "OD", name: "Odisha" },
  { code: "PB", name: "Punjab" },
  { code: "PY", name: "Puducherry" },
  { code: "RJ", name: "Rajasthan" },
  { code: "SK", name: "Sikkim" },
  { code: "TN", name: "Tamil Nadu" },
  { code: "TR", name: "Tripura" },
  { code: "TS", name: "Telangana" },
  { code: "UK", name: "Uttarakhand" },
  { code: "UP", name: "Uttar Pradesh" },
  { code: "WB", name: "West Bengal" },
];

export function stateNameForCode(code: string | null | undefined): string {
  if (!code) return "";
  const hit = INDIAN_STATES.find((s) => s.code === code.toUpperCase());
  return hit ? `${hit.name} (${hit.code})` : code;
}

export function formatInr(paise: number | null | undefined): string {
  const v = Number(paise ?? 0) / 100;
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function extractApiError(json: Record<string, unknown> | null, status: number): string {
  if (!json) return `Request failed (${status})`;
  const errObj = json.error as Record<string, unknown> | undefined;
  const details = (errObj?.details ?? json.errors) as Record<string, unknown> | undefined;
  if (details && typeof details === "object") {
    const firstField = Object.values(details).find(Boolean);
    if (Array.isArray(firstField) && firstField.length > 0) {
      return String(firstField[0]);
    }
    if (typeof firstField === "string") {
      return firstField;
    }
  }
  if (typeof errObj?.message === "string" && errObj.message) return errObj.message;
  if (typeof json.message === "string" && json.message) return json.message;
  return `Request failed (${status})`;
}

export async function centralSupplyFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (method !== "GET" && method !== "HEAD") {
    headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
    headers["X-XSRF-TOKEN"] = xsrfToken();
  }
  const res = await fetch(url, { credentials: "include", ...init, headers });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    throw new Error(extractApiError(json, res.status));
  }
  return (json?.data ?? null) as T;
}
