"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, DatePicker, PageHeader, StatusBadge, TimePicker, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  CalendarOff,
  Check,
  Clock,
  Edit2,
  Eye,
  Info,
  Plus,
  Save,
  Timer,
  Trash2,
  Truck,
  Users,
  X,
  Zap,
} from "lucide-react";

interface DeliveryTimeSlot {
  id: string;
  tenant_id: string;
  store_id: string;
  fulfillment_type: "delivery" | "pickup" | "both";
  label: string;
  day_of_week: number | null;
  start_time: string;
  end_time: string;
  max_orders: number;
  cutoff_minutes: number;
  min_lead_minutes: number;
  is_active: boolean;
  sort_order: number;
}

interface DeliverySlotException {
  id: string;
  tenant_id: string;
  store_id: string;
  slot_id: string | null;
  exception_date: string;
  action: "close" | "override_capacity";
  override_max_orders: number | null;
  reason: string | null;
}

const DAYS = [
  { val: 0, short: "Sun", full: "Sunday" },
  { val: 1, short: "Mon", full: "Monday" },
  { val: 2, short: "Tue", full: "Tuesday" },
  { val: 3, short: "Wed", full: "Wednesday" },
  { val: 4, short: "Thu", full: "Thursday" },
  { val: 5, short: "Fri", full: "Friday" },
  { val: 6, short: "Sat", full: "Saturday" },
];

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("XSRF-TOKEN="));
  return match ? decodeURIComponent(match.split("=")[1] || "") : "";
}

function formatTime12(timeStr: string): string {
  if (!timeStr) return "";
  const parts = timeStr.split(":");
  let h = parseInt(parts[0] || "0", 10);
  const m = parts[1] || "00";
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12;
  h = h ? h : 12;
  return `${h}:${m} ${ampm}`;
}

function subtractMinutesLabel(timeStr: string, mins: number): string {
  if (!timeStr) return "";
  const [hh, mm] = timeStr.split(":").map((x) => parseInt(x, 10) || 0);
  const total = ((hh * 60 + mm - mins) % 1440 + 1440) % 1440;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return formatTime12(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
}

function timeToMinutes(timeStr: string): number {
  const [h, m] = (timeStr || "00:00").split(":").map((x) => parseInt(x, 10) || 0);
  return h * 60 + m;
}

function addBusinessDaysPreview(minDays: number, maxDays: number, excludeWeekends: boolean): string {
  const stepDays = (count: number) => {
    const d = new Date();
    let added = 0;
    while (added < count) {
      d.setDate(d.getDate() + 1);
      if (excludeWeekends && (d.getDay() === 0 || d.getDay() === 6)) continue;
      added++;
    }
    return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  };
  const a = stepDays(Math.max(1, minDays));
  const b = stepDays(Math.max(minDays, maxDays));
  return a === b ? `Est. Delivery: ${a}` : `Est. Delivery: ${a} – ${b}`;
}

export default function OnlineStoreDeliverySlotsPage() {
  const [loading, setLoading] = useState(true);
  const [deliverySlots, setDeliverySlots] = useState<DeliveryTimeSlot[]>([]);
  const [slotExceptions, setSlotExceptions] = useState<DeliverySlotException[]>([]);

  // Delivery Promise state
  const [promiseMode, setPromiseMode] = useState<"minutes" | "days">("minutes");
  const [promiseMinMinutes, setPromiseMinMinutes] = useState(15);
  const [promiseMaxMinutes, setPromiseMaxMinutes] = useState(30);
  const [promiseMinDays, setPromiseMinDays] = useState(2);
  const [promiseMaxDays, setPromiseMaxDays] = useState(4);
  const [promiseCutoffHour, setPromiseCutoffHour] = useState(18);
  const [promiseExcludeWeekends, setPromiseExcludeWeekends] = useState(false);
  const [promiseBadgeLabel, setPromiseBadgeLabel] = useState("Express Delivery");
  const [savingPromise, setSavingPromise] = useState(false);

  // Day filter for slot cards
  const [dayFilter, setDayFilter] = useState<"all" | "everyday" | number>("all");

  // Modal editor state for creating/editing a delivery slot
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState<DeliveryTimeSlot | null>(null);
  const [savingSlot, setSavingSlot] = useState(false);
  const [togglingSlotId, setTogglingSlotId] = useState<string | null>(null);

  const [dLabel, setDLabel] = useState("");
  const [dDayOfWeek, setDDayOfWeek] = useState<string>("");
  const [dStartTime, setDStartTime] = useState("09:00");
  const [dEndTime, setDEndTime] = useState("11:00");
  const [dMaxOrders, setDMaxOrders] = useState(25);
  const [dCutoffMins, setDCutoffMins] = useState(30);
  const [dMinLeadMins, setDMinLeadMins] = useState(30);
  const [dSortOrder, setDSortOrder] = useState(0);
  const [dIsActive, setDIsActive] = useState(true);

  // Holiday / capacity exception form
  const [exDate, setExDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [exSlotId, setExSlotId] = useState<string>("");
  const [exAction, setExAction] = useState<"close" | "override_capacity">("close");
  const [exOverrideMax, setExOverrideMax] = useState(10);
  const [exReason, setExReason] = useState("");
  const [savingException, setSavingException] = useState(false);

  // Styled delete confirmation
  const [confirmDelete, setConfirmDelete] = useState<DeliveryTimeSlot | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/delivery-time-slots", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || "Failed to load delivery slots.");
      }
      const json = await res.json();
      setDeliverySlots(Array.isArray(json.data?.slots) ? json.data.slots : []);
      setSlotExceptions(Array.isArray(json.data?.exceptions) ? json.data.exceptions : []);
      const dp = json.data?.delivery_promise;
      if (dp && typeof dp === "object") {
        setPromiseMode(dp.mode === "days" ? "days" : "minutes");
        setPromiseMinMinutes(Number(dp.min_minutes ?? 20));
        setPromiseMaxMinutes(Number(dp.max_minutes ?? 35));
        setPromiseMinDays(Number(dp.min_days ?? 2));
        setPromiseMaxDays(Number(dp.max_days ?? 4));
        setPromiseCutoffHour(Number(dp.cutoff_hour ?? 18));
        setPromiseExcludeWeekends(Boolean(dp.exclude_weekends));
        setPromiseBadgeLabel(
          String(dp.badge_label || (dp.mode === "days" ? "Standard Delivery" : "Express Delivery")),
        );
      }
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to load delivery slots.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function openCreateModal() {
    setEditingSlot(null);
    setDLabel("");
    setDDayOfWeek("");
    setDStartTime("09:00");
    setDEndTime("11:00");
    setDMaxOrders(25);
    setDCutoffMins(30);
    setDMinLeadMins(30);
    setDSortOrder(deliverySlots.length);
    setDIsActive(true);
    setSlotModalOpen(true);
  }

  function openEditModal(slot: DeliveryTimeSlot) {
    setEditingSlot(slot);
    setDLabel(slot.label);
    setDDayOfWeek(slot.day_of_week === null ? "" : String(slot.day_of_week));
    setDStartTime(slot.start_time);
    setDEndTime(slot.end_time);
    setDMaxOrders(slot.max_orders);
    setDCutoffMins(slot.cutoff_minutes);
    setDMinLeadMins(slot.min_lead_minutes);
    setDSortOrder(slot.sort_order ?? 0);
    setDIsActive(slot.is_active);
    setSlotModalOpen(true);
  }

  async function handleSavePromise() {
    setSavingPromise(true);
    try {
      const res = await fetch("/api/v1/delivery-time-slots/promise", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          mode: promiseMode,
          min_minutes: Number(promiseMinMinutes) || 15,
          max_minutes: Math.max(Number(promiseMinMinutes) || 15, Number(promiseMaxMinutes) || 30),
          min_days: Number(promiseMinDays) || 2,
          max_days: Math.max(Number(promiseMinDays) || 2, Number(promiseMaxDays) || 4),
          cutoff_hour: Number(promiseCutoffHour) || 18,
          exclude_weekends: promiseExcludeWeekends,
          badge_label:
            promiseBadgeLabel.trim() ||
            (promiseMode === "minutes" ? "Express Delivery" : "Standard Delivery"),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || "Failed to save delivery promise.");
      }
      notify.success("Delivery promise saved & synced live to Online Storefront.");
      await loadData();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to save delivery promise.");
    } finally {
      setSavingPromise(false);
    }
  }

  async function handleSaveSlot() {
    if (!dLabel.trim()) {
      notify.error("Give this slot a clear name (e.g. Morning Slot).");
      return;
    }
    if (!dStartTime || !dEndTime) {
      notify.error("Start and end time are required.");
      return;
    }
    if (timeToMinutes(dEndTime) <= timeToMinutes(dStartTime)) {
      notify.error("End time must be after start time.");
      return;
    }
    setSavingSlot(true);
    try {
      const url = editingSlot
        ? `/api/v1/delivery-time-slots/${editingSlot.id}`
        : "/api/v1/delivery-time-slots";
      const method = editingSlot ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          label: dLabel.trim(),
          fulfillment_type: "delivery",
          day_of_week: dDayOfWeek === "" ? null : Number(dDayOfWeek),
          start_time: dStartTime,
          end_time: dEndTime,
          max_orders: Math.max(1, Number(dMaxOrders) || 20),
          cutoff_minutes: Math.max(0, Number(dCutoffMins) || 0),
          min_lead_minutes: Math.max(0, Number(dMinLeadMins) || 0),
          sort_order: Number(dSortOrder) || 0,
          is_active: dIsActive,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || "Failed to save delivery slot.");
      }
      notify.success(editingSlot ? "Delivery slot updated." : "Delivery slot created.");
      setSlotModalOpen(false);
      setEditingSlot(null);
      await loadData();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to save delivery slot.");
    } finally {
      setSavingSlot(false);
    }
  }

  async function handleToggleSlotActive(slot: DeliveryTimeSlot) {
    setTogglingSlotId(slot.id);
    try {
      const res = await fetch(`/api/v1/delivery-time-slots/${slot.id}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          label: slot.label,
          fulfillment_type: "delivery",
          day_of_week: slot.day_of_week,
          start_time: slot.start_time,
          end_time: slot.end_time,
          max_orders: slot.max_orders,
          cutoff_minutes: slot.cutoff_minutes,
          min_lead_minutes: slot.min_lead_minutes,
          sort_order: slot.sort_order,
          is_active: !slot.is_active,
        }),
      });
      if (!res.ok) throw new Error("Failed to toggle slot.");
      notify.success(!slot.is_active ? `"${slot.label}" is now live.` : `"${slot.label}" paused.`);
      await loadData();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to update slot.");
    } finally {
      setTogglingSlotId(null);
    }
  }

  async function handleDeleteSlot() {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/delivery-time-slots/${confirmDelete.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
      });
      if (!res.ok) throw new Error("Failed to delete slot.");
      notify.success("Delivery slot removed.");
      setConfirmDelete(null);
      await loadData();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to delete slot.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleAddException() {
    if (!exDate) {
      notify.error("Select a date for this rule.");
      return;
    }
    setSavingException(true);
    try {
      const res = await fetch("/api/v1/delivery-time-slots/exceptions", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          exception_date: exDate,
          slot_id: exSlotId || null,
          action: exAction,
          override_max_orders: exAction === "override_capacity" ? exOverrideMax : null,
          reason: exReason.trim() || null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || "Failed to add date rule.");
      }
      notify.success("Holiday / capacity rule added.");
      setExReason("");
      setExSlotId("");
      await loadData();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to add date rule.");
    } finally {
      setSavingException(false);
    }
  }

  async function handleDeleteException(id: string) {
    try {
      const res = await fetch(`/api/v1/delivery-time-slots/exceptions/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
      });
      if (!res.ok) throw new Error("Failed to delete rule.");
      notify.success("Date rule removed.");
      await loadData();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to remove rule.");
    }
  }

  const activeSlotsCount = useMemo(
    () => deliverySlots.filter((s) => s.is_active).length,
    [deliverySlots],
  );

  const filteredSlots = useMemo(() => {
    if (dayFilter === "all") return deliverySlots;
    if (dayFilter === "everyday") return deliverySlots.filter((s) => s.day_of_week === null);
    return deliverySlots.filter((s) => s.day_of_week === null || s.day_of_week === dayFilter);
  }, [deliverySlots, dayFilter]);

  const liveCheckoutPreview = useMemo(() => {
    if (promiseMode === "minutes") {
      const minM = Math.max(5, Number(promiseMinMinutes) || 15);
      const maxM = Math.max(minM, Number(promiseMaxMinutes) || 30);
      return minM === maxM ? `Delivering in ${minM} mins` : `Delivering in ${minM}–${maxM} mins`;
    }
    return addBusinessDaysPreview(promiseMinDays, promiseMaxDays, promiseExcludeWeekends);
  }, [promiseMode, promiseMinMinutes, promiseMaxMinutes, promiseMinDays, promiseMaxDays, promiseExcludeWeekends]);

  const timelineMinStart = 6 * 60; // 6 AM
  const timelineMaxEnd = 24 * 60; // Midnight
  const timelineSpan = timelineMaxEnd - timelineMinStart;

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        icon={<CalendarClock className="h-5 w-5" />}
        title="Delivery Slots & Promise"
        description="Configure your storefront delivery ETA (minutes or days), scheduled checkout windows, and holiday closures."
        chips={[
          {
            label:
              promiseMode === "minutes"
                ? `Express: ${promiseMinMinutes}–${promiseMaxMinutes} mins`
                : `Standard: ${promiseMinDays}–${promiseMaxDays} days`,
            tone: "accent",
          },
          {
            label: `${activeSlotsCount} active ${activeSlotsCount === 1 ? "slot" : "slots"}`,
            tone: activeSlotsCount > 0 ? "success" : "neutral",
          },
          ...(slotExceptions.length > 0
            ? [{ label: `${slotExceptions.length} date ${slotExceptions.length === 1 ? "rule" : "rules"}`, tone: "warn" as const }]
            : []),
        ]}
        actions={
          <Button variant="primary" onClick={() => openCreateModal()}>
            <Plus className="size-4" />
            Add Delivery Slot
          </Button>
        }
      />

      {/* ================================================================= */}
      {/* SECTION 1: DELIVERY PROMISE MODE (EXPRESS MINUTES vs DAYS)        */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-line bg-surface shadow-2xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-accent/10 text-accent">
              <Truck className="size-5" />
            </div>
            <div>
              <h2 className="text-[15.5px] font-bold text-ink">1. Default Delivery Promise</h2>
              <p className="text-[12.5px] text-muted">
                Choose whether your store promises quick delivery in minutes or scheduled delivery in days.
              </p>
            </div>
          </div>

          <Button variant="primary" size="sm" disabled={savingPromise} onClick={() => void handleSavePromise()}>
            <Save className="size-3.5" />
            {savingPromise ? "Saving…" : "Save Promise"}
          </Button>
        </div>

        <div className="p-5 space-y-5">
          {/* 2-Card Mode Selector (Warm Amber Secondary Accent) */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setPromiseMode("minutes");
                if (promiseBadgeLabel === "Standard Delivery") setPromiseBadgeLabel("Express Delivery");
              }}
              className={`group flex items-start gap-3.5 rounded-2xl border-2 p-4 text-left transition cursor-pointer ${
                promiseMode === "minutes"
                  ? "border-amber-500 bg-amber-50/75 dark:border-amber-500 dark:bg-amber-950/25"
                  : "border-line bg-surface hover:border-amber-300 dark:hover:border-amber-700"
              }`}
            >
              <div
                className={`mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl transition ${
                  promiseMode === "minutes"
                    ? "bg-amber-500 text-white shadow-2xs"
                    : "bg-surface-muted text-ink/80"
                }`}
              >
                <Zap className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-bold text-ink">Quick Commerce (Minutes)</span>
                  {promiseMode === "minutes" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-0.5 text-[10.5px] font-bold text-white">
                      <Check className="size-3" /> Active
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-muted">
                  Ideal for hyperlocal grocery, pharmacy, and instant retail promising delivery in 10–60 minutes.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setPromiseMode("days");
                if (promiseBadgeLabel === "Express Delivery") setPromiseBadgeLabel("Standard Delivery");
              }}
              className={`group flex items-start gap-3.5 rounded-2xl border-2 p-4 text-left transition cursor-pointer ${
                promiseMode === "days"
                  ? "border-amber-500 bg-amber-50/75 dark:border-amber-500 dark:bg-amber-950/25"
                  : "border-line bg-surface hover:border-amber-300 dark:hover:border-amber-700"
              }`}
            >
              <div
                className={`mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl transition ${
                  promiseMode === "days"
                    ? "bg-amber-500 text-white shadow-2xs"
                    : "bg-surface-muted text-ink/80"
                }`}
              >
                <Calendar className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-bold text-ink">Estimated Delivery Date (Days)</span>
                  {promiseMode === "days" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-0.5 text-[10.5px] font-bold text-white">
                      <Check className="size-3" /> Active
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-muted">
                  Ideal for apparel, electronics, and courier shipping. Customers receive an estimated date you can also adjust per order.
                </p>
              </div>
            </button>
          </div>

          {/* Mode-Specific Inputs */}
          {promiseMode === "minutes" ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                  Minimum Minutes
                </label>
                <input
                  type="number"
                  min={5}
                  max={720}
                  value={promiseMinMinutes}
                  onChange={(e) => setPromiseMinMinutes(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                  Maximum Minutes
                </label>
                <input
                  type="number"
                  min={5}
                  max={720}
                  value={promiseMaxMinutes}
                  onChange={(e) => setPromiseMaxMinutes(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                  Storefront Badge Text
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={promiseBadgeLabel}
                  onChange={(e) => setPromiseBadgeLabel(e.target.value)}
                  placeholder="Express Delivery"
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-accent"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                  Min Delivery Days
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={promiseMinDays}
                  onChange={(e) => setPromiseMinDays(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                  Max Delivery Days
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={promiseMaxDays}
                  onChange={(e) => setPromiseMaxDays(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                  Same-Day Dispatch Cutoff (Hr)
                </label>
                <select
                  value={promiseCutoffHour}
                  onChange={(e) => setPromiseCutoffHour(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink outline-none focus:border-accent cursor-pointer"
                >
                  {Array.from({ length: 16 }, (_, idx) => idx + 8).map((hr) => (
                    <option key={hr} value={hr}>
                      {formatTime12(`${String(hr).padStart(2, "0")}:00`)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                  Storefront Badge Text
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={promiseBadgeLabel}
                  onChange={(e) => setPromiseBadgeLabel(e.target.value)}
                  placeholder="Standard Delivery"
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-accent"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <label className="inline-flex items-center gap-2.5 text-[13px] font-medium text-ink/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={promiseExcludeWeekends}
                    onChange={(e) => setPromiseExcludeWeekends(e.target.checked)}
                    className="size-4 rounded border-line accent-accent cursor-pointer"
                  />
                  <span>Skip Saturdays &amp; Sundays when calculating estimated delivery dates</span>
                </label>
              </div>
            </div>
          )}

          {/* Live Customer Preview Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted/70 px-4 py-3">
            <div className="flex items-center gap-2.5 text-[12.5px] text-ink/80">
              <Eye className="size-4 text-accent shrink-0" />
              <span className="font-semibold">Live Storefront Cart Preview:</span>
            </div>
            <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-1.5 shadow-2xs">
              <Clock className="size-4 text-accent" />
              <span className="text-[13px] font-bold text-ink">{liveCheckoutPreview}</span>
              <span className="rounded-md bg-accent/10 px-2 py-0.5 text-[11px] font-bold text-accent">
                {promiseBadgeLabel || (promiseMode === "minutes" ? "Express Delivery" : "Standard Delivery")}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* SECTION 2: SCHEDULED DELIVERY TIME WINDOWS                        */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-line bg-surface shadow-2xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-accent/10 text-accent">
              <CalendarClock className="size-5" />
            </div>
            <div>
              <h2 className="text-[15.5px] font-bold text-ink">2. Scheduled Delivery Time Windows</h2>
              <p className="text-[12.5px] text-muted">
                Let customers schedule their delivery for a specific time window right from the Cart Items card.
              </p>
            </div>
          </div>

          <Button variant="primary" size="sm" onClick={() => openCreateModal()}>
            <Plus className="size-3.5" />
            New Time Slot
          </Button>
        </div>

        <div className="p-5 space-y-5">
          {/* Clear How-It-Works Info Strip (Warm Amber Secondary Accent) */}
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-[12.5px] text-ink/85 dark:border-amber-800/70 dark:bg-amber-950/25">
            <Info className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <strong className="text-ink">How storefront scheduling works:</strong> When you have at least{" "}
              <strong className="text-ink">1 active slot</strong> below, a{" "}
              <strong className="text-ink">Schedule</strong> button automatically appears on the customer&apos;s Cart Items card,
              letting shoppers switch between <em>Instant Delivery</em> and any open time slot. Pause or delete all slots to offer instant delivery only.
            </div>
          </div>

          {/* Visual 24-Hour Day Coverage Timeline */}
          {deliverySlots.length > 0 ? (
            <div className="rounded-xl border border-line bg-surface-muted/60 p-4 space-y-2.5">
              <div className="flex items-center justify-between text-[11.5px] font-semibold text-muted">
                <span>Daily Delivery Coverage (6 AM – 12 AM)</span>
                <span className="text-ink/80">{activeSlotsCount} active window{activeSlotsCount === 1 ? "" : "s"}</span>
              </div>
              <div className="relative h-8 w-full overflow-hidden rounded-lg border border-line bg-surface">
                {[6, 9, 12, 15, 18, 21].map((hr) => {
                  const left = (((hr * 60) - timelineMinStart) / timelineSpan) * 100;
                  return (
                    <div
                      key={hr}
                      style={{ left: `${left}%` }}
                      className="absolute inset-y-0 border-l border-dashed border-line/80"
                    />
                  );
                })}
                {filteredSlots.map((slot) => {
                  const s = Math.max(timelineMinStart, timeToMinutes(slot.start_time));
                  const e = Math.min(timelineMaxEnd, timeToMinutes(slot.end_time));
                  if (e <= s) return null;
                  const left = ((s - timelineMinStart) / timelineSpan) * 100;
                  const width = Math.max(2, ((e - s) / timelineSpan) * 100);
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => openEditModal(slot)}
                      title={`${slot.label}: ${formatTime12(slot.start_time)} – ${formatTime12(slot.end_time)} (${slot.max_orders} orders)`}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      className={`absolute top-1 bottom-1 flex items-center justify-center overflow-hidden rounded-md px-1.5 text-[10px] font-bold transition hover:brightness-95 cursor-pointer ${
                        slot.is_active
                          ? "bg-accent text-white shadow-2xs"
                          : "bg-surface-muted text-muted border border-line"
                      }`}
                    >
                      <span className="truncate">{slot.label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-between text-[10.5px] font-medium text-muted">
                <span>6 AM</span>
                <span>9 AM</span>
                <span>12 PM</span>
                <span>3 PM</span>
                <span>6 PM</span>
                <span>9 PM</span>
                <span>12 AM</span>
              </div>
            </div>
          ) : null}

          {/* Day Filter Bar */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `All (${deliverySlots.length})` },
                { id: "everyday", label: "Every Day" },
                ...DAYS.map((d) => ({ id: d.val, label: d.short })),
              ] as { id: "all" | "everyday" | number; label: string }[]
            ).map((tab) => {
              const active = dayFilter === tab.id;
              return (
                <button
                  key={String(tab.id)}
                  type="button"
                  onClick={() => setDayFilter(tab.id)}
                  className={`rounded-xl border px-3 py-1.5 text-[12px] font-semibold transition cursor-pointer ${
                    active
                      ? "border-accent bg-accent text-white shadow-2xs"
                      : "border-line bg-surface text-ink/80 hover:bg-surface-muted"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Slot Cards Grid */}
          {loading ? (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-40 animate-pulse rounded-2xl border border-line bg-surface-muted/60" />
              ))}
            </div>
          ) : filteredSlots.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface-muted/40 px-6 py-12 text-center space-y-3">
              <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-accent/10 text-accent">
                <CalendarClock className="size-6" />
              </div>
              <div>
                <h3 className="text-[15px] font-bold text-ink">No scheduled delivery slots yet</h3>
                <p className="mt-1 text-[12.5px] text-muted max-w-md mx-auto">
                  Create a custom delivery window so shoppers can schedule deliveries in advance.
                </p>
              </div>
              <Button variant="primary" size="sm" onClick={() => openCreateModal()}>
                <Plus className="size-4" />
                Create First Slot
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
              {filteredSlots.map((slot) => {
                const dayLabel =
                  slot.day_of_week === null
                    ? "Every Day"
                    : DAYS.find((d) => d.val === slot.day_of_week)?.full || "Specific Day";
                const closesAt = subtractMinutesLabel(
                  slot.start_time,
                  Math.max(slot.cutoff_minutes, slot.min_lead_minutes),
                );
                return (
                  <div
                    key={slot.id}
                    className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                      slot.is_active
                        ? "border-line bg-surface hover:border-accent/40 shadow-2xs"
                        : "border-dashed border-line bg-surface-muted/50 opacity-80"
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[14.5px] font-bold text-ink">
                              {slot.label}
                            </span>
                          </div>
                          <div className="mt-1 inline-flex items-center gap-1.5 text-[13px] font-bold text-accent tabular-nums">
                            <Clock className="size-3.5" />
                            <span>
                              {formatTime12(slot.start_time)} – {formatTime12(slot.end_time)}
                            </span>
                          </div>
                        </div>

                        <StatusBadge status={slot.is_active ? "active" : "inactive"} />
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-0.5 font-semibold text-ink/80">
                          <Calendar className="size-3 text-muted" />
                          {dayLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-0.5 font-semibold text-ink/80 tabular-nums">
                          <Users className="size-3 text-muted" />
                          Max {slot.max_orders} orders
                        </span>
                      </div>

                      <div className="rounded-xl bg-surface-muted/80 px-3 py-2 text-[11.5px] text-muted flex items-center gap-1.5">
                        <Timer className="size-3.5 shrink-0 text-ink/80" />
                        <span>
                          Bookings close at <strong className="text-ink">{closesAt}</strong> ({Math.max(slot.cutoff_minutes, slot.min_lead_minutes)}m prior)
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                      <button
                        type="button"
                        disabled={togglingSlotId === slot.id}
                        onClick={() => void handleToggleSlotActive(slot)}
                        className="inline-flex items-center gap-2 text-[12px] font-semibold text-ink/80 hover:text-ink cursor-pointer disabled:opacity-50"
                      >
                        <span
                          className={`relative inline-flex h-5 w-9 items-center rounded-full p-0.5 transition ${
                            slot.is_active ? "bg-accent" : "bg-line"
                          }`}
                        >
                          <span
                            className={`inline-block size-4 rounded-full bg-white shadow-2xs transition ${
                              slot.is_active ? "translate-x-4" : "translate-x-0"
                            }`}
                          />
                        </span>
                        <span>{slot.is_active ? "Active" : "Paused"}</span>
                      </button>

                      <div className="flex items-center gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => openEditModal(slot)}>
                          <Edit2 className="size-3.5" />
                          Edit
                        </Button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(slot)}
                          aria-label={`Delete ${slot.label}`}
                          className="grid size-8 place-items-center rounded-xl border border-line text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* ================================================================= */}
      {/* SECTION 3: HOLIDAY CLOSURES & CAPACITY OVERRIDES                  */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-line bg-surface shadow-2xs overflow-hidden">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <div className="grid size-10 place-items-center rounded-xl bg-amber-500/10 text-amber-600">
            <CalendarOff className="size-5" />
          </div>
          <div>
            <h2 className="text-[15.5px] font-bold text-ink">3. Holiday Closures &amp; Capacity Overrides</h2>
            <p className="text-[12.5px] text-muted">
              Close delivery on specific holidays or temporarily adjust order capacity for festival peak days.
            </p>
          </div>
        </div>

        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-end">
            <div className="md:col-span-3">
              <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">Date</label>
              <DatePicker value={exDate} onChange={setExDate} />
            </div>

            <div className="md:col-span-3">
              <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">Applies To</label>
              <select
                value={exSlotId}
                onChange={(e) => setExSlotId(e.target.value)}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent cursor-pointer"
              >
                <option value="">All delivery slots (full day)</option>
                {deliverySlots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({formatTime12(s.start_time)})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">Action</label>
              <select
                value={exAction}
                onChange={(e) => setExAction(e.target.value as "close" | "override_capacity")}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent cursor-pointer"
              >
                <option value="close">Close for holiday</option>
                <option value="override_capacity">Override capacity</option>
              </select>
            </div>

            {exAction === "override_capacity" ? (
              <div className="md:col-span-1">
                <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">Max</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={exOverrideMax}
                  onChange={(e) => setExOverrideMax(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-2.5 text-[13px] font-semibold text-ink outline-none focus:border-accent"
                />
              </div>
            ) : null}

            <div className={exAction === "override_capacity" ? "md:col-span-2" : "md:col-span-3"}>
              <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">Reason (optional)</label>
              <input
                type="text"
                maxLength={120}
                value={exReason}
                onChange={(e) => setExReason(e.target.value)}
                placeholder="e.g. Diwali Holiday"
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
              />
            </div>

            <div className="md:col-span-1 flex justify-end">
              <Button variant="primary" size="sm" disabled={savingException} onClick={() => void handleAddException()}>
                <Plus className="size-4" />
                Add
              </Button>
            </div>
          </div>

          {slotExceptions.length === 0 ? (
            <p className="text-[12.5px] text-muted">
              No upcoming holiday closures or capacity overrides configured.
            </p>
          ) : (
            <div className="divide-y divide-line rounded-xl border border-line overflow-hidden">
              {slotExceptions.map((ex) => {
                const targetSlot = ex.slot_id
                  ? deliverySlots.find((s) => s.id === ex.slot_id)?.label || "Specific slot"
                  : "All delivery slots";
                return (
                  <div
                    key={ex.id}
                    className="flex flex-wrap items-center justify-between gap-3 bg-surface px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center gap-3 min-w-0">
                      <span className="rounded-lg bg-surface-muted px-2.5 py-1 font-mono text-[12.5px] font-bold text-ink">
                        {ex.exception_date}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          ex.action === "close"
                            ? "bg-rose-500/10 text-rose-600"
                            : "bg-amber-500/10 text-amber-700"
                        }`}
                      >
                        {ex.action === "close" ? "Closed" : `Capacity: ${ex.override_max_orders ?? 0}`}
                      </span>
                      <span className="text-[13px] font-semibold text-ink/80">{targetSlot}</span>
                      {ex.reason ? (
                        <span className="text-[12.5px] text-muted">· {ex.reason}</span>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleDeleteException(ex.id)}
                      aria-label="Remove rule"
                      className="grid size-8 place-items-center rounded-xl border border-line text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* ================================================================= */}
      {/* CREATE / EDIT DELIVERY SLOT MODAL                                 */}
      {/* ================================================================= */}
      {slotModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="grid size-9 place-items-center rounded-xl bg-accent/10 text-accent">
                  <CalendarClock className="size-4.5" />
                </div>
                <div>
                  <h3 className="text-[15px] font-bold text-ink">
                    {editingSlot ? "Edit Delivery Slot" : "Add Delivery Slot"}
                  </h3>
                  <p className="text-[12px] text-muted">
                    Appears in the storefront Cart Schedule picker
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSlotModalOpen(false)}
                className="grid size-8 place-items-center rounded-xl text-muted hover:bg-surface-muted cursor-pointer"
                aria-label="Close"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                    Slot Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={dLabel}
                    onChange={(e) => setDLabel(e.target.value)}
                    placeholder="e.g. Morning Delivery, Evening Express"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-accent"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                    Start Time <span className="text-rose-500">*</span>
                  </label>
                  <TimePicker value={dStartTime} onChange={setDStartTime} />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                    End Time <span className="text-rose-500">*</span>
                  </label>
                  <TimePicker value={dEndTime} onChange={setDEndTime} />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                    Applies On
                  </label>
                  <select
                    value={dDayOfWeek}
                    onChange={(e) => setDDayOfWeek(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-accent cursor-pointer"
                  >
                    <option value="">Every Day</option>
                    {DAYS.map((d) => (
                      <option key={d.val} value={String(d.val)}>
                        {d.full} only
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                    Max Orders Per Slot
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={dMaxOrders}
                    onChange={(e) => setDMaxOrders(Number(e.target.value))}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink outline-none focus:border-accent"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                    Booking Cutoff (mins before start)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={720}
                    value={dCutoffMins}
                    onChange={(e) => setDCutoffMins(Number(e.target.value))}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink outline-none focus:border-accent"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-ink/80">
                    Min Lead Time (mins)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={720}
                    value={dMinLeadMins}
                    onChange={(e) => setDMinLeadMins(Number(e.target.value))}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* Plain-English Live Rule Preview */}
              <div className="rounded-xl border border-line bg-surface-muted/70 p-3.5 text-[12.5px] text-ink/80">
                <strong className="text-ink">Live Rule Preview:</strong>{" "}
                Shoppers can book up to <strong className="text-ink">{dMaxOrders || 20} orders</strong> for{" "}
                <strong className="text-ink">
                  {formatTime12(dStartTime)} – {formatTime12(dEndTime)}
                </strong>{" "}
                ({dDayOfWeek === "" ? "every day" : `on ${DAYS.find((d) => String(d.val) === dDayOfWeek)?.full}`}) until{" "}
                <strong className="text-ink">
                  {subtractMinutesLabel(dStartTime, Math.max(dCutoffMins, dMinLeadMins))}
                </strong>.
              </div>

              <label className="inline-flex items-center gap-2.5 text-[13px] font-semibold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={dIsActive}
                  onChange={(e) => setDIsActive(e.target.checked)}
                  className="size-4 rounded border-line accent-accent cursor-pointer"
                />
                <span>Slot is active and bookable by customers</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-line bg-surface-muted/50 px-5 py-3.5">
              <Button variant="secondary" onClick={() => setSlotModalOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={savingSlot} onClick={() => void handleSaveSlot()}>
                <Save className="size-4" />
                {savingSlot ? "Saving…" : editingSlot ? "Save Changes" : "Create Slot"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* DELETE CONFIRMATION MODAL                                         */}
      {/* ================================================================= */}
      {confirmDelete ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-rose-500/10 text-rose-600">
                <AlertTriangle className="size-5" />
              </div>
              <div>
                <h3 className="text-[15px] font-bold text-ink">Delete delivery slot?</h3>
                <p className="mt-1 text-[12.5px] text-muted">
                  Remove <strong className="text-ink">{confirmDelete.label}</strong> ({formatTime12(confirmDelete.start_time)} – {formatTime12(confirmDelete.end_time)})? Existing orders already scheduled for this slot remain unaffected.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(null)}>
                Cancel
              </Button>
              <Button variant="danger" size="sm" disabled={deleting} onClick={() => void handleDeleteSlot()}>
                {deleting ? "Deleting…" : "Delete Slot"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
