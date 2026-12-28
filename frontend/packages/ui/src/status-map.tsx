"use client";

import type { ReactNode } from "react";
import { cn } from "./cn";

export type StatusColorKey =
  | "amber"
  | "blue"
  | "indigo"
  | "violet"
  | "sky"
  | "teal"
  | "emerald"
  | "rose"
  | "slate";

export interface StatusStyleDef {
  label: string;
  color: StatusColorKey;
  /** Pill classes (light + dark WCAG AA >= 4.5:1) */
  pill: string;
  /** Dot color */
  dot: string;
  /** Top/left status strip color (uses inline hex-free Tailwind semantic color, never hijacked by --accent) */
  strip: string;
  /** Border color for cards */
  border: string;
  /** Action button tone */
  button: string;
}

const PALETTE: Record<StatusColorKey, Omit<StatusStyleDef, "label" | "color">> = {
  amber: {
    pill: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800/70",
    dot: "bg-amber-500",
    strip: "bg-amber-500",
    border: "border-amber-300 dark:border-amber-700/70",
    button: "bg-amber-600 hover:bg-amber-700 text-white",
  },
  blue: {
    pill: "bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-800/70",
    dot: "bg-blue-500",
    strip: "bg-blue-600",
    border: "border-blue-300 dark:border-blue-700/70",
    button: "bg-blue-600 hover:bg-blue-700 text-white",
  },
  indigo: {
    pill: "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-800/70",
    dot: "bg-indigo-500",
    strip: "bg-indigo-600",
    border: "border-indigo-300 dark:border-indigo-700/70",
    button: "bg-indigo-600 hover:bg-indigo-700 text-white",
  },
  violet: {
    pill: "bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/60 dark:text-violet-200 dark:border-violet-800/70",
    dot: "bg-violet-500",
    strip: "bg-violet-600",
    border: "border-violet-300 dark:border-violet-700/70",
    button: "bg-violet-600 hover:bg-violet-700 text-white",
  },
  sky: {
    pill: "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800/70",
    dot: "bg-sky-500",
    strip: "bg-sky-500",
    border: "border-sky-300 dark:border-sky-700/70",
    button: "bg-sky-600 hover:bg-sky-700 text-white",
  },
  teal: {
    pill: "bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-200 dark:border-teal-800/70",
    dot: "bg-teal-500",
    strip: "bg-teal-600",
    border: "border-teal-300 dark:border-teal-700/70",
    button: "bg-teal-600 hover:bg-teal-700 text-white",
  },
  emerald: {
    pill: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800/70",
    dot: "bg-emerald-500",
    strip: "bg-emerald-600",
    border: "border-emerald-300 dark:border-emerald-700/70",
    button: "bg-emerald-600 hover:bg-emerald-700 text-white",
  },
  rose: {
    pill: "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800/70",
    dot: "bg-rose-500",
    strip: "bg-rose-600",
    border: "border-rose-300 dark:border-rose-700/70",
    button: "bg-rose-600 hover:bg-rose-700 text-white",
  },
  slate: {
    pill: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-700",
    dot: "bg-slate-400",
    strip: "bg-slate-400 dark:bg-zinc-600",
    border: "border-slate-300 dark:border-zinc-700",
    button: "bg-slate-700 hover:bg-slate-800 text-white",
  },
};

const STATUS_ALIASES: Record<string, { label: string; color: StatusColorKey }> = {
  // Orders
  placed: { label: "Placed", color: "amber" },
  pending: { label: "Pending", color: "amber" },
  pending_approval: { label: "Pending Approval", color: "amber" },
  awaiting_payment: { label: "Awaiting Payment", color: "amber" },
  accepted: { label: "Accepted", color: "blue" },
  confirmed: { label: "Confirmed", color: "blue" },
  preparing: { label: "Preparing", color: "indigo" },
  packing: { label: "Packing", color: "indigo" },
  ready: { label: "Ready", color: "teal" },
  ready_for_pickup: { label: "Ready for Pickup", color: "teal" },
  partner_assigned: { label: "Rider Assigned", color: "violet" },
  assigned: { label: "Assigned", color: "violet" },
  unassigned: { label: "Unassigned", color: "amber" },
  arrived: { label: "Rider Arrived", color: "teal" },
  out_for_delivery: { label: "Out for Delivery", color: "sky" },
  delivered: { label: "Delivered", color: "emerald" },
  picked_up: { label: "Picked Up", color: "emerald" },
  completed: { label: "Completed", color: "emerald" },
  cancelled: { label: "Cancelled", color: "rose" },
  rejected: { label: "Rejected", color: "rose" },
  voided: { label: "Voided", color: "rose" },
  refunded: { label: "Refunded", color: "rose" },
  failed: { label: "Failed", color: "rose" },
  delivery_failed: { label: "Delivery Failed", color: "rose" },
  inspected: { label: "Inspected", color: "indigo" },
  processing: { label: "Processing", color: "sky" },

  // Payments & Subscriptions
  paid: { label: "Paid", color: "emerald" },
  unpaid: { label: "Unpaid", color: "amber" },
  partial: { label: "Partial", color: "violet" },
  trial: { label: "Trial", color: "sky" },
  past_due: { label: "Past Due", color: "rose" },

  // Purchases & Supplier Lifecycle
  po_created: { label: "PO Created", color: "slate" },
  quote_requested: { label: "Quote Requested", color: "amber" },
  quotation_sent: { label: "Quote Received", color: "violet" },
  quote_received: { label: "Quote Received", color: "violet" },
  quotation_accepted: { label: "Quote Accepted", color: "blue" },
  ordered: { label: "Ordered", color: "blue" },
  order_confirmed: { label: "Order Confirmed", color: "indigo" },
  dispatched: { label: "Dispatched", color: "teal" },
  delivery_date_set: { label: "Delivery Scheduled", color: "sky" },
  order_delivered: { label: "Delivered (GRN Pending)", color: "teal" },
  payment_clearance: { label: "Payment Clearance", color: "emerald" },
  partially_received: { label: "Partially Received", color: "amber" },
  fully_received: { label: "Fully Received", color: "emerald" },
  received: { label: "Received", color: "emerald" },
  posted: { label: "Posted", color: "emerald" },

  // Stock & Expiry
  in_stock: { label: "In stock", color: "emerald" },
  healthy: { label: "In stock", color: "emerald" },
  low: { label: "Low", color: "amber" },
  low_stock: { label: "Low", color: "amber" },
  out_of_stock: { label: "Out of stock", color: "rose" },
  oos: { label: "Out of stock", color: "rose" },
  expired: { label: "Expired", color: "rose" },
  recalled: { label: "Recalled", color: "rose" },
  critical: { label: "Critical", color: "rose" },
  expiring_soon: { label: "Expiring Soon", color: "amber" },

  // Inter-Branch Transfers & Fleet
  draft: { label: "Draft", color: "slate" },
  requested: { label: "Requested", color: "amber" },
  approved: { label: "Approved", color: "blue" },
  picking: { label: "Picking", color: "indigo" },
  in_transit: { label: "In Transit", color: "sky" },
  delayed: { label: "Delayed", color: "amber" },
  on_hold: { label: "On Hold", color: "amber" },
  maintenance: { label: "Maintenance", color: "amber" },
  idle: { label: "Idle", color: "slate" },
  discrepancy_open: { label: "Discrepancy Open", color: "rose" },
  closed: { label: "Closed", color: "emerald" },

  // Support Tickets
  in_progress: { label: "In Progress", color: "blue" },
  waiting_customer: { label: "Waiting on Customer", color: "amber" },
  escalated: { label: "Escalated", color: "rose" },
  resolved: { label: "Resolved", color: "emerald" },

  // Gift Cards, Coupons & Promotions
  depleted: { label: "Depleted", color: "slate" },
  paused: { label: "Paused", color: "amber" },
  scheduled: { label: "Scheduled", color: "sky" },
  cap_reached: { label: "Cap Reached", color: "amber" },

  // HRM, Staff & Attendance
  present: { label: "Present", color: "emerald" },
  late: { label: "Late", color: "amber" },
  half_day: { label: "Half Day", color: "amber" },
  absent: { label: "Absent", color: "rose" },
  on_leave: { label: "On Leave", color: "sky" },
  terminated: { label: "Terminated", color: "rose" },
  disabled: { label: "Disabled", color: "rose" },
  pending_role: { label: "Pending Role", color: "amber" },

  // Tenants / Gateways / General
  active: { label: "Active", color: "emerald" },
  ready_live: { label: "Live", color: "emerald" },
  live: { label: "Live", color: "emerald" },
  needs_setup: { label: "Needs Setup", color: "amber" },
  standby: { label: "Standby", color: "sky" },
  provisioning: { label: "Provisioning", color: "sky" },
  suspended: { label: "Suspended", color: "rose" },
  removed: { label: "Removed", color: "slate" },
  inactive: { label: "Inactive", color: "slate" },
  off: { label: "Off", color: "slate" },
  not_configured: { label: "Not Configured", color: "slate" },
  open: { label: "Open", color: "emerald" },
};

export function getStatusStyle(status?: string | null, customLabel?: string): StatusStyleDef {
  const key = String(status ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const match = STATUS_ALIASES[key] ?? {
    label: customLabel || (status ? String(status).replace(/[_-]+/g, " ") : "Unknown"),
    color: "slate" as StatusColorKey,
  };
  return {
    label: customLabel ?? match.label,
    color: match.color,
    ...PALETTE[match.color],
  };
}

export function StatusBadge({
  status,
  label,
  pulse = false,
  className,
  children,
}: {
  status?: string | null;
  label?: string;
  pulse?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const def = getStatusStyle(status, label);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium capitalize leading-5 whitespace-nowrap",
        def.pill,
        className
      )}
    >
      <span className="relative flex h-1.5 w-1.5 shrink-0">
        {pulse && (
          <span
            className={cn(
              "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75",
              def.dot
            )}
          />
        )}
        <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", def.dot)} />
      </span>
      {children ?? def.label}
    </span>
  );
}

export function StatusStrip({
  status,
  animated = false,
  className,
}: {
  status?: string | null;
  animated?: boolean;
  className?: string;
}) {
  const def = getStatusStyle(status);
  return (
    <div
      className={cn(
        "h-1.5 w-full rounded-t-inherit transition-colors duration-300",
        def.strip,
        animated && "animate-pulse",
        className
      )}
      aria-hidden="true"
    />
  );
}
