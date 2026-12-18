"use client";

/**
 * A8 Unified Toast Re-export + Order Announcement Deduplication Helper.
 * Delegates all Toast UI & hooks to the single `@selfx/ui` toast system.
 */
export {
  ToastContainer,
  useToast,
  notify,
  type ToastItem,
  type ToastTone,
} from "@selfx/ui";

const ANNOUNCED_STORAGE_KEY = "selfx_announced_orders_v1";

/**
 * Prevents duplicate new-order notifications/sounds across tabs & polling ticks (B2 dedup).
 */
export function claimOrderAnnouncement(orderId: string): boolean {
  if (typeof window === "undefined" || !orderId) return true;
  try {
    const raw = window.sessionStorage.getItem(ANNOUNCED_STORAGE_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    if (list.includes(orderId)) return false;
    const next = [...list.slice(-199), orderId];
    window.sessionStorage.setItem(ANNOUNCED_STORAGE_KEY, JSON.stringify(next));
    return true;
  } catch {
    return true;
  }
}
