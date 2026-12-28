import { formatInr } from "@selfx/types";

export interface ActivityDiffRow {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
  change_type: "added" | "changed" | "removed";
}

export interface ActivityRow {
  id: string;
  actor_id?: string | null;
  actor_name: string;
  actor_email?: string | null;
  actor_role?: string | null;
  store_id?: string | null;
  store_name?: string | null;
  request_id?: string | null;
  channel?: string | null;
  module: string;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  entity_label?: string | null;
  before_values?: Record<string, unknown> | null;
  after_values?: Record<string, unknown> | null;
  changed_fields_count?: number;
  status: string;
  severity: string;
  ip_address?: string | null;
  user_agent?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

export interface ActivityDetail {
  id: string;
  action: string;
  module: string;
  entity_type?: string | null;
  entity_id?: string | null;
  entity_label?: string | null;
  status: string;
  severity: string;
  actor: {
    id?: string | null;
    name: string;
    email?: string | null;
    role?: string | null;
  };
  store?: {
    id: string;
    name?: string | null;
  } | null;
  channel?: string | null;
  request_id?: string | null;
  ip_address?: string | null;
  user_agent?: string | null;
  created_at: string;
  before_values?: Record<string, unknown> | null;
  after_values?: Record<string, unknown> | null;
  diff_rows: ActivityDiffRow[];
  metadata?: Record<string, unknown> | null;
  related_events: ActivityRow[];
}

const ACRONYMS = new Set([
  "pos",
  "hrm",
  "gst",
  "gstin",
  "otp",
  "qr",
  "sku",
  "grn",
  "po",
  "pin",
  "api",
  "sms",
  "upi",
  "ip",
  "cod",
  "rma",
  "mrp",
  "hsn",
  "id",
  "url",
  "ssl",
  "tls",
  "ai",
  "csv",
  "pdf",
  "ist",
  "utc",
  "b2b",
  "b2c",
  "sds",
]);

function titleCaseSegment(segment: string): string {
  const spaced = segment
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!spaced) return "";
  return spaced
    .split(" ")
    .map((word) => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return word.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

/**
 * Convert raw audit action code (e.g. `settings.updated`, `hrm.attendance_settings_updated`)
 * into a clean readable headline.
 */
export function humanizeAction(action: string): string {
  if (!action) return "Activity Event";
  const parts = action.split(".").filter(Boolean);
  if (parts.length <= 1) {
    return titleCaseSegment(action);
  }
  const head = titleCaseSegment(parts[0]);
  const rest = parts.slice(1).map(titleCaseSegment).filter(Boolean).join(" › ");
  return rest ? `${head}: ${rest}` : head;
}

export function humanizeModule(mod?: string | null): string {
  if (!mod) return "General";
  return titleCaseSegment(mod);
}

export function humanizeChannel(channel?: string | null): string {
  if (!channel) return "Web Console";
  const c = channel.toLowerCase();
  if (c === "pos" || c === "pos_app") return "POS";
  if (c === "console" || c === "web") return "Web Console";
  if (c === "storefront") return "Online Store";
  if (c === "driver" || c === "driver_app") return "Driver App";
  if (c === "qr" || c === "staff_qr") return "Staff QR";
  if (c === "api") return "API";
  if (c === "system" || c === "cron" || c === "cli") return "System";
  return titleCaseSegment(channel);
}

export function severityBadgeProps(severity?: string | null): { status: string; label: string } {
  const s = String(severity ?? "info").toLowerCase();
  if (s === "critical" || s === "error") {
    return { status: "critical", label: s === "error" ? "Error" : "Critical" };
  }
  if (s === "warning" || s === "warn") {
    return { status: "low", label: "Warning" };
  }
  return { status: "standby", label: "Info" };
}

export function activityStatusBadgeProps(status?: string | null): { status: string; label: string } {
  const s = String(status ?? "success").toLowerCase();
  if (s === "success") return { status: "completed", label: "Success" };
  if (s === "pending_approval") return { status: "pending_approval", label: "Pending Approval" };
  if (s === "approved") return { status: "approved", label: "Approved" };
  if (s === "rejected") return { status: "rejected", label: "Rejected" };
  if (s === "denied") return { status: "failed", label: "Denied" };
  if (s === "failed" || s === "error") return { status: "failed", label: s === "error" ? "Error" : "Failed" };
  return { status: s, label: titleCaseSegment(s) };
}

/**
 * Resolve a deep-link inside the Tenant Console for an audited entity when applicable.
 */
export function resolveEntityHref(
  entityType?: string | null,
  entityId?: string | null,
  module?: string | null,
): { href: string; label: string } | null {
  const t = String(entityType ?? "").toLowerCase();
  const m = String(module ?? "").toLowerCase();

  if ((t === "order" || t === "orders") && entityId) {
    return { href: `/orders/${entityId}`, label: "Open Order" };
  }
  if (t === "order" || m === "orders") {
    return { href: "/orders", label: "View Orders" };
  }
  if (t === "return" || t === "order_return" || t === "rma") {
    return { href: "/returns", label: "View Returns" };
  }
  if (t === "staff" || t === "user" || t === "role" || m === "staff") {
    return { href: "/staff", label: "Open Staff Directory" };
  }
  if (t === "employee" || t === "attendance" || t === "payroll" || t === "leave" || t === "shift" || m === "hrm") {
    if (t === "attendance") return { href: "/hrm/attendance", label: "Open Attendance" };
    if (t === "payroll") return { href: "/hrm/payroll", label: "Open Payroll" };
    if (t === "leave") return { href: "/hrm/leave-request", label: "Open Leave Requests" };
    if (t === "shift") return { href: "/hrm/office-shift", label: "Open Shifts" };
    return { href: "/hrm/employees", label: "Open HRM Employees" };
  }
  if (t === "settings" || t === "tenant_settings" || t === "store_settings" || t === "gateway" || m === "settings") {
    return { href: "/settings", label: "Open Settings" };
  }
  if (t === "product" || t === "item" || t === "store_item" || m === "catalog") {
    return { href: "/products", label: "Open Products" };
  }
  if (t === "purchase" || t === "purchase_order" || m === "purchases") {
    return { href: "/purchases", label: "Open Purchases" };
  }
  if (t === "customer" || m === "customers") {
    return { href: "/customers", label: "Open Customers" };
  }
  if (t === "coupon") {
    return { href: "/online-store/coupons", label: "Open Coupons" };
  }
  if (t === "promotion") {
    return { href: "/online-store/promotions", label: "Open Promotions" };
  }
  if (t === "gift_card") {
    return { href: "/online-store/gift-cards", label: "Open Gift Cards" };
  }
  if (t === "store" || t === "branch" || t === "warehouse") {
    return { href: "/branches", label: "Open Branches" };
  }
  if (t === "support_ticket" || t === "ticket" || m === "support") {
    return { href: "/support", label: "Open Support" };
  }
  if (t === "terminal" || m === "pos") {
    return { href: "/pos-terminals", label: "Open POS Terminals" };
  }
  if (m === "inventory") {
    return { href: "/stock", label: "Open Inventory" };
  }
  if (m === "delivery") {
    return { href: "/fleet", label: "Open Fleet" };
  }
  return null;
}

/**
 * Format a field value cleanly for the Visual Field-by-Field Diff Table.
 */
export function formatDiffValue(field: string, value: unknown): {
  text: string;
  kind: "empty" | "redacted" | "boolean" | "number" | "json" | "text";
  boolVal?: boolean;
} {
  if (value === null || value === undefined || value === "") {
    return { text: "—", kind: "empty" };
  }
  if (value === "[REDACTED]") {
    return { text: "[REDACTED]", kind: "redacted" };
  }
  if (typeof value === "boolean") {
    return { text: value ? "Enabled" : "Disabled", kind: "boolean", boolVal: value };
  }
  if (typeof value === "number") {
    const lower = field.toLowerCase();
    if (lower.endsWith("_paise") || lower.includes("paise")) {
      return { text: formatInr(value), kind: "number" };
    }
    if (lower.endsWith("_bps")) {
      return { text: `${(value / 100).toFixed(2)}%`, kind: "number" };
    }
    return { text: new Intl.NumberFormat("en-IN").format(value), kind: "number" };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return { text: "[] (empty)", kind: "empty" };
    const allPrimitive = value.every((v) => v === null || ["string", "number", "boolean"].includes(typeof v));
    if (allPrimitive && value.length <= 8) {
      return { text: value.map((v) => String(v)).join(", "), kind: "text" };
    }
    return { text: JSON.stringify(value, null, 2), kind: "json" };
  }
  if (typeof value === "object") {
    return { text: JSON.stringify(value, null, 2), kind: "json" };
  }
  return { text: String(value), kind: "text" };
}
