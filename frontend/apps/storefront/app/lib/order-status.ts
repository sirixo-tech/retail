export type OrderStatusTone = "amber" | "sky" | "indigo" | "emerald" | "rose" | "slate";

export interface OrderStatusMeta {
  key: string;
  heroTitle: string;
  shortLabel: string;
  subtitle: string;
  tone: OrderStatusTone;
  badgeClass: string;
  stepIndex: number; // -1 for cancelled/rejected/voided; 0 awaiting/placed; 1 accepted; 2 packing; 3 partner_assigned/ready; 4 out_for_delivery/arrived; 5 delivered
  isTerminal: boolean;
  isNegative: boolean;
  isRiderActive: boolean;
}

export function normalizeOrderStatus(raw?: string | null): string {
  return String(raw || "placed").trim().toLowerCase();
}

export function isOrderFinished(raw?: string | null): boolean {
  const s = normalizeOrderStatus(raw);
  return (
    s === "delivered" ||
    s === "picked_up" ||
    s === "completed" ||
    s === "cancelled" ||
    s === "rejected" ||
    s === "voided"
  );
}

export function getOrderStatusMeta(raw?: string | null): OrderStatusMeta {
  const s = normalizeOrderStatus(raw);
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
        stepIndex: 3,
        isTerminal: false,
        isNegative: false,
        isRiderActive: false,
      };
    case "ready":
    case "ready_for_pickup":
      return {
        key: "ready",
        heroTitle: "Ready for Dispatch",
        shortLabel: "Ready for Dispatch",
        subtitle: "Your packed order is ready for pickup and dispatch",
        tone: "sky",
        badgeClass: "bg-sky-50 text-sky-700 border-sky-200/80",
        stepIndex: 3,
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
        stepIndex: 4,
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
        stepIndex: 4,
        isTerminal: false,
        isNegative: false,
        isRiderActive: true,
      };
    case "delivered":
    case "completed":
    case "picked_up":
      return {
        key: "delivered",
        heroTitle: "Delivered",
        shortLabel: "Delivered",
        subtitle: "Delivered safely — thank you for shopping with us",
        tone: "emerald",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
        stepIndex: 5,
        isTerminal: true,
        isNegative: false,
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
        key: s || "placed",
        heroTitle: "Order Placed — Waiting for Store Confirmation",
        shortLabel: s ? s.replace(/_/g, " ") : "Order Placed",
        subtitle: "Your order is being processed by the store",
        tone: "amber",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200/80",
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
