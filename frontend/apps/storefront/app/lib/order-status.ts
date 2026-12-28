export type OrderStatusTone = "amber" | "sky" | "indigo" | "emerald" | "rose" | "slate";

export const ORDER_PROGRESS_STEPS = [
  { key: "placed", label: "Placed" },
  { key: "confirmed", label: "Confirmed" },
  { key: "packing", label: "Packing" },
  { key: "on_the_way", label: "On the way" },
  { key: "delivered", label: "Delivered" },
] as const;

export interface OrderStatusMeta {
  key: string;
  heroTitle: string;
  shortLabel: string;
  subtitle: string;
  tone: OrderStatusTone;
  badgeClass: string;
  /**
   * Unified 5-step progress index matching user_app & Storefront 1:1:
   * -1 = terminal negative (cancelled / rejected / voided / delivery_failed / expired)
   *  0 = Placed (awaiting_payment / placed)
   *  1 = Confirmed (accepted / confirmed)
   *  2 = Packing (packing / partner_assigned / ready / ready_for_pickup)
   *  3 = On the way (out_for_delivery / dispatched / arrived)
   *  4 = Delivered (delivered / completed / picked_up)
   */
  stepIndex: number;
  isTerminal: boolean;
  isNegative: boolean;
  isRiderActive: boolean;
}

export function normalizeOrderStatus(
  raw?: string | null,
  deliveryStatus?: string | null,
): string {
  const s = String(raw || "").trim().toLowerCase();
  const ds = String(deliveryStatus || "").trim().toLowerCase();
  if (s === "delivery_failed" || ds === "failed" || ds === "delivery_failed") {
    return "delivery_failed";
  }
  return s || "placed";
}

export function isOrderFinished(
  raw?: string | null,
  deliveryStatus?: string | null,
): boolean {
  const s = normalizeOrderStatus(raw, deliveryStatus);
  return (
    s === "delivered" ||
    s === "picked_up" ||
    s === "completed" ||
    s === "cancelled" ||
    s === "rejected" ||
    s === "voided" ||
    s === "delivery_failed" ||
    s === "expired"
  );
}

export function getOrderProgressStepIndex(
  raw?: string | null,
  deliveryStatus?: string | null,
): number {
  return getOrderStatusMeta(raw, deliveryStatus).stepIndex;
}

export function getOrderStatusMeta(
  raw?: string | null,
  deliveryStatus?: string | null,
): OrderStatusMeta {
  const s = normalizeOrderStatus(raw, deliveryStatus);
  switch (s) {
    case "awaiting_payment":
      return {
        key: "awaiting_payment",
        heroTitle: "Awaiting Payment",
        shortLabel: "Awaiting Payment",
        subtitle: "Complete payment to confirm your order with the store",
        tone: "amber",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200/80",
        stepIndex: 0,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
    case "placed":
      return {
        key: "placed",
        heroTitle: "Order Placed — Waiting for Store Confirmation",
        shortLabel: "Order Placed",
        subtitle: "Your order has been sent to the store for confirmation",
        tone: "amber",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200/80",
        stepIndex: 0,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
    case "accepted":
    case "confirmed":
      return {
        key: "accepted",
        heroTitle: "Order Confirmed",
        shortLabel: "Order Confirmed",
        subtitle: "The store accepted your order and is getting it ready",
        tone: "sky",
        badgeClass: "bg-sky-50 text-sky-700 border-sky-200/80",
        stepIndex: 1,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
    case "packing":
      return {
        key: "packing",
        heroTitle: "Packing Your Order",
        shortLabel: "Packing",
        subtitle: "Store staff are picking and packing your items",
        tone: "indigo",
        badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
        stepIndex: 2,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
    case "partner_assigned":
      return {
        key: "partner_assigned",
        heroTitle: "Delivery Partner Assigned",
        shortLabel: "Partner Assigned",
        subtitle: "A delivery partner has been assigned to pick up your order",
        tone: "indigo",
        badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
        stepIndex: 2,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
    case "ready":
      return {
        key: "ready",
        heroTitle: "Ready for Dispatch",
        shortLabel: "Ready for Dispatch",
        subtitle: "Your packed order is ready for pickup and dispatch",
        tone: "sky",
        badgeClass: "bg-sky-50 text-sky-700 border-sky-200/80",
        stepIndex: 2,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
    case "ready_for_pickup":
      return {
        key: "ready_for_pickup",
        heroTitle: "Ready for Store Pickup",
        shortLabel: "Ready for Pickup",
        subtitle: "Your order is packed and waiting at the store pickup counter",
        tone: "sky",
        badgeClass: "bg-sky-50 text-sky-700 border-sky-200/80",
        stepIndex: 2,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
    case "out_for_delivery":
    case "dispatched":
      return {
        key: "out_for_delivery",
        heroTitle: "Out for Delivery",
        shortLabel: "Out for Delivery",
        subtitle: "Your delivery partner is on the way to your location",
        tone: "sky",
        badgeClass: "bg-blue-50 text-blue-700 border-blue-200/80",
        stepIndex: 3,
        isTerminal: false,
        isNegative: false,
        isRiderActive: true,
      };
    case "arrived":
      return {
        key: "arrived",
        heroTitle: "Rider Arrived at Your Location",
        shortLabel: "Rider Arrived",
        subtitle: "Your delivery partner has reached your drop-off location",
        tone: "emerald",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
        stepIndex: 3,
        isTerminal: false,
        isNegative: false,
        isRiderActive: true,
      };
    case "picked_up":
      return {
        key: "picked_up",
        heroTitle: "Order Picked Up",
        shortLabel: "Picked Up",
        subtitle: "Collected at the store — thank you for shopping with us",
        tone: "emerald",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
        stepIndex: 4,
        isTerminal: true,
        isNegative: false,
        isRiderActive: false,
      };
    case "delivered":
    case "completed":
      return {
        key: "delivered",
        heroTitle: "Delivered",
        shortLabel: "Delivered",
        subtitle: "Delivered safely — thank you for shopping with us",
        tone: "emerald",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
        stepIndex: 4,
        isTerminal: true,
        isNegative: false,
        isRiderActive: false,
      };
    case "delivery_failed":
      return {
        key: "delivery_failed",
        heroTitle: "Delivery Failed",
        shortLabel: "Delivery Failed",
        subtitle: "We couldn't complete delivery for this order. Please contact store support for redelivery or refund.",
        tone: "rose",
        badgeClass: "bg-rose-50 text-rose-700 border-rose-200/80",
        stepIndex: -1,
        isTerminal: true,
        isNegative: true,
        isRiderActive: false,
      };
    case "expired":
      return {
        key: "expired",
        heroTitle: "Order Expired",
        shortLabel: "Expired",
        subtitle: "This order expired before payment or store confirmation could be completed.",
        tone: "rose",
        badgeClass: "bg-rose-50 text-rose-700 border-rose-200/80",
        stepIndex: -1,
        isTerminal: true,
        isNegative: true,
        isRiderActive: false,
      };
    case "cancelled":
      return {
        key: "cancelled",
        heroTitle: "Order Cancelled",
        shortLabel: "Cancelled",
        subtitle: "This order has been cancelled",
        tone: "rose",
        badgeClass: "bg-rose-50 text-rose-700 border-rose-200/80",
        stepIndex: -1,
        isTerminal: true,
        isNegative: true,
        isRiderActive: false,
      };
    case "rejected":
      return {
        key: "rejected",
        heroTitle: "Order Declined",
        shortLabel: "Declined",
        subtitle: "The store was unable to accept this order",
        tone: "rose",
        badgeClass: "bg-rose-50 text-rose-700 border-rose-200/80",
        stepIndex: -1,
        isTerminal: true,
        isNegative: true,
        isRiderActive: false,
      };
    case "voided":
      return {
        key: "voided",
        heroTitle: "Order Voided",
        shortLabel: "Voided",
        subtitle: "This order has been voided",
        tone: "slate",
        badgeClass: "bg-slate-100 text-slate-700 border-slate-300/80",
        stepIndex: -1,
        isTerminal: true,
        isNegative: true,
        isRiderActive: false,
      };
    default:
      return {
        key: s || "processing",
        heroTitle: s
          ? s.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase())
          : "Order Update",
        shortLabel: s
          ? s.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase())
          : "Order Update",
        subtitle: "Your order is being processed by the store",
        tone: "slate",
        badgeClass: "bg-slate-100 text-slate-700 border-slate-200/80",
        stepIndex: 0,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
  }
}

export function formatVehicleTypeLabel(raw?: string | null): string {
  const v = String(raw || "").trim();
  if (!v) return "";
  const lower = v.toLowerCase();
  if (lower === "bike" || lower === "motorcycle" || lower === "motorbike" || lower === "two_wheeler") return "Motorcycle";
  if (lower === "scooter" || lower === "scooty") return "Scooter";
  if (lower === "e_bike" || lower === "ebike" || lower === "ev" || lower === "ev_scooter") return "EV Scooter";
  if (lower === "cycle" || lower === "bicycle") return "Bicycle";
  if (lower === "auto" || lower === "rickshaw" || lower === "three_wheeler") return "Auto";
  if (lower === "car" || lower === "hatchback" || lower === "sedan") return "Car";
  if (lower === "van" || lower === "mini_truck" || lower === "tempo") return "Delivery Van";
  return v
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatDriverVehicle(
  vehicleType?: string | null,
  vehicleNumber?: string | null,
): string | null {
  const typeLabel = formatVehicleTypeLabel(vehicleType);
  const numLabel = String(vehicleNumber || "").trim().toUpperCase();
  if (typeLabel && numLabel) return `${typeLabel} · ${numLabel}`;
  if (numLabel) return numLabel;
  if (typeLabel) return typeLabel;
  return null;
}
