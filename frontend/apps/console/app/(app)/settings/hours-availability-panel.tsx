"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { TimePicker, notify } from "@selfx/ui";
import {
  CalendarCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Globe,
  Info,
  Loader2,
  MessageSquare,
  Monitor,
  Moon,
  PauseCircle,
  Plus,
  Power,
  PowerOff,
  Save,
  Smartphone,
  Store,
  Trash2,
  Zap,
} from "lucide-react";

type ShiftWindow = { open: string; close: string };
type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
type WeeklySchedule = Record<DayKey, { enabled: boolean; shifts: ShiftWindow[] }>;

const DAYS: { key: DayKey; label: string; short: string }[] = [
  { key: "mon", label: "Monday", short: "Mon" },
  { key: "tue", label: "Tuesday", short: "Tue" },
  { key: "wed", label: "Wednesday", short: "Wed" },
  { key: "thu", label: "Thursday", short: "Thu" },
  { key: "fri", label: "Friday", short: "Fri" },
  { key: "sat", label: "Saturday", short: "Sat" },
  { key: "sun", label: "Sunday", short: "Sun" },
];

const TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
];

const DEFAULT_OUTSIDE_MSG = "Store is closed for now — browse our catalog and check back when we reopen.";
const DEFAULT_MANUAL_MSG = "We are temporarily closed for online and kiosk orders. Please check back shortly.";

function buildDefaultSchedule(): WeeklySchedule {
  return {
    mon: { enabled: true, shifts: [{ open: "09:00", close: "21:00" }] },
    tue: { enabled: true, shifts: [{ open: "09:00", close: "21:00" }] },
    wed: { enabled: true, shifts: [{ open: "09:00", close: "21:00" }] },
    thu: { enabled: true, shifts: [{ open: "09:00", close: "21:00" }] },
    fri: { enabled: true, shifts: [{ open: "09:00", close: "21:00" }] },
    sat: { enabled: true, shifts: [{ open: "09:00", close: "21:00" }] },
    sun: { enabled: true, shifts: [{ open: "09:00", close: "21:00" }] },
  };
}

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

type HoursPayload = {
  is_open?: boolean;
  enforce_weekly_schedule?: boolean;
  allow_scheduled_orders_when_closed?: boolean;
  timezone?: string;
  weekly_schedule?: Partial<WeeklySchedule>;
  outside_hours_message?: string | null;
  manually_closed_message?: string | null;
  open?: string | null;
  close?: string | null;
  open_now?: boolean;
};

export function HoursAvailabilityPanel({ storeId }: { storeId: string | null }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [isOpen, setIsOpen] = useState(true);
  const [enforceWeekly, setEnforceWeekly] = useState(false);
  const [allowScheduledWhenClosed, setAllowScheduledWhenClosed] = useState(false);
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [weeklySchedule, setWeeklySchedule] = useState<WeeklySchedule>(buildDefaultSchedule);
  const [outsideMsg, setOutsideMsg] = useState("");
  const [manualMsg, setManualMsg] = useState("");
  const [messageTab, setMessageTab] = useState<"outside" | "manual">("outside");
  const [savedSnapshot, setSavedSnapshot] = useState("");

  const serializeState = useCallback(
    (s: {
      isOpen: boolean;
      enforceWeekly: boolean;
      allowScheduledWhenClosed: boolean;
      timezone: string;
      weeklySchedule: WeeklySchedule;
      outsideMsg: string;
      manualMsg: string;
    }) => JSON.stringify(s),
    [],
  );

  const applyServerPayload = useCallback(
    (data: HoursPayload | null | undefined) => {
      const defaults = buildDefaultSchedule();
      const mergedSchedule: WeeklySchedule = { ...defaults };
      if (data?.weekly_schedule) {
        for (const day of DAYS) {
          const entry = data.weekly_schedule[day.key];
          if (entry && Array.isArray(entry.shifts)) {
            mergedSchedule[day.key] = {
              enabled: Boolean(entry.enabled),
              shifts: entry.shifts.length > 0 ? entry.shifts.map((sh) => ({ open: sh.open, close: sh.close })) : [{ open: "09:00", close: "21:00" }],
            };
          }
        }
      } else if (data?.open && data?.close) {
        for (const day of DAYS) {
          mergedSchedule[day.key] = {
            enabled: true,
            shifts: [{ open: data.open, close: data.close }],
          };
        }
      }

      const nextIsOpen = data?.is_open ?? true;
      const nextEnforce = data?.enforce_weekly_schedule ?? false;
      const nextAllowScheduled = Boolean(data?.allow_scheduled_orders_when_closed ?? false);
      const nextTz = data?.timezone || "Asia/Kolkata";
      const nextOutside = data?.outside_hours_message ?? "";
      const nextManual = data?.manually_closed_message ?? "";

      setIsOpen(nextIsOpen);
      setEnforceWeekly(nextEnforce);
      setAllowScheduledWhenClosed(nextAllowScheduled);
      setTimezone(nextTz);
      setWeeklySchedule(mergedSchedule);
      setOutsideMsg(nextOutside);
      setManualMsg(nextManual);
      setSavedSnapshot(
        serializeState({
          isOpen: nextIsOpen,
          enforceWeekly: nextEnforce,
          allowScheduledWhenClosed: nextAllowScheduled,
          timezone: nextTz,
          weeklySchedule: mergedSchedule,
          outsideMsg: nextOutside,
          manualMsg: nextManual,
        }),
      );
    },
    [serializeState],
  );

  useEffect(() => {
    if (!storeId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetch(`/api/v1/stores/${storeId}/hours`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: HoursPayload } | null) => {
        if (!cancelled && body?.data) {
          applyServerPayload(body.data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    const onExternalUpdate = (e: Event) => {
      const detail = (e as CustomEvent<HoursPayload>).detail;
      if (detail) {
        applyServerPayload(detail);
      }
    };
    window.addEventListener("selfx-hours-changed", onExternalUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener("selfx-hours-changed", onExternalUpdate);
    };
  }, [storeId, applyServerPayload]);

  const currentSnapshot = useMemo(
    () =>
      serializeState({
        isOpen,
        enforceWeekly,
        allowScheduledWhenClosed,
        timezone,
        weeklySchedule,
        outsideMsg,
        manualMsg,
      }),
    [isOpen, enforceWeekly, allowScheduledWhenClosed, timezone, weeklySchedule, outsideMsg, manualMsg, serializeState],
  );

  const hasChanges = savedSnapshot !== "" && currentSnapshot !== savedSnapshot;

  const scheduleError = useMemo(() => {
    if (!enforceWeekly) return null;
    for (const day of DAYS) {
      const cfg = weeklySchedule[day.key];
      if (!cfg.enabled) continue;
      if (cfg.shifts.length === 0) {
        return `${day.label}: add at least one shift or turn off this day.`;
      }
      for (const sh of cfg.shifts) {
        if (!sh.open || !sh.close || sh.open >= sh.close) {
          return `${day.label}: closing time must be after opening time (${sh.open || "--:--"} - ${sh.close || "--:--"}).`;
        }
      }
    }
    return null;
  }, [enforceWeekly, weeklySchedule]);

  const handleSave = useCallback(
    async (e?: FormEvent) => {
      if (e) e.preventDefault();
      if (!storeId || saving) return;
      if (scheduleError) {
        notify(scheduleError, "error");
        return;
      }

      setSaving(true);
      try {
        const res = await fetch(`/api/v1/stores/${storeId}/hours`, {
          method: "PUT",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrfToken(),
          },
          body: JSON.stringify({
            is_open: isOpen,
            enforce_weekly_schedule: enforceWeekly,
            allow_scheduled_orders_when_closed: allowScheduledWhenClosed,
            timezone,
            weekly_schedule: weeklySchedule,
            outside_hours_message: outsideMsg.trim() || null,
            manually_closed_message: manualMsg.trim() || null,
          }),
        });
        const body = (await res.json().catch(() => null)) as { data?: HoursPayload; error?: { message?: string } } | null;
        if (!res.ok || !body?.data) {
          notify(body?.error?.message || "Failed to save hours & availability.", "error");
          return;
        }
        applyServerPayload(body.data);
        window.dispatchEvent(new CustomEvent("selfx-hours-changed", { detail: body.data }));
        notify("Hours & availability settings saved.", "ok");
      } catch {
        notify("Network error saving hours & availability.", "error");
      } finally {
        setSaving(false);
      }
    },
    [
      storeId,
      saving,
      scheduleError,
      isOpen,
      enforceWeekly,
      allowScheduledWhenClosed,
      timezone,
      weeklySchedule,
      outsideMsg,
      manualMsg,
      applyServerPayload,
    ],
  );

  // Ctrl+S / Cmd+S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (hasChanges && !saving) {
          void handleSave();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hasChanges, saving, handleSave]);

  function toggleDay(dayKey: DayKey) {
    setWeeklySchedule((prev) => ({
      ...prev,
      [dayKey]: {
        ...prev[dayKey],
        enabled: !prev[dayKey].enabled,
      },
    }));
  }

  function updateShift(dayKey: DayKey, idx: number, field: "open" | "close", val: string) {
    setWeeklySchedule((prev) => {
      const nextShifts = prev[dayKey].shifts.map((s, i) => (i === idx ? { ...s, [field]: val } : s));
      return {
        ...prev,
        [dayKey]: { ...prev[dayKey], shifts: nextShifts },
      };
    });
  }

  function addShift(dayKey: DayKey) {
    setWeeklySchedule((prev) => {
      const existing = prev[dayKey].shifts;
      const lastClose = existing[existing.length - 1]?.close || "14:00";
      const startHour = Math.min(22, Number(lastClose.split(":")[0]) + 1);
      const nextOpen = `${String(startHour).padStart(2, "0")}:00`;
      const nextClose = `${String(Math.min(23, startHour + 4)).padStart(2, "0")}:00`;
      return {
        ...prev,
        [dayKey]: {
          enabled: true,
          shifts: [...existing, { open: nextOpen, close: nextClose }],
        },
      };
    });
  }

  function removeShift(dayKey: DayKey, idx: number) {
    setWeeklySchedule((prev) => {
      const remaining = prev[dayKey].shifts.filter((_, i) => i !== idx);
      return {
        ...prev,
        [dayKey]: {
          ...prev[dayKey],
          shifts: remaining.length > 0 ? remaining : [{ open: "09:00", close: "21:00" }],
        },
      };
    });
  }

  function copyMondayToAll() {
    setWeeklySchedule((prev) => {
      const mon = prev.mon;
      const clonedShifts = mon.shifts.map((s) => ({ ...s }));
      const next = { ...prev };
      for (const day of DAYS) {
        if (day.key === "mon") continue;
        next[day.key] = { enabled: mon.enabled, shifts: clonedShifts.map((s) => ({ ...s })) };
      }
      return next;
    });
    notify("Copied Monday schedule to all days.", "ok");
  }

  function applySevenToTenAllDays() {
    setWeeklySchedule({
      mon: { enabled: true, shifts: [{ open: "07:00", close: "22:00" }] },
      tue: { enabled: true, shifts: [{ open: "07:00", close: "22:00" }] },
      wed: { enabled: true, shifts: [{ open: "07:00", close: "22:00" }] },
      thu: { enabled: true, shifts: [{ open: "07:00", close: "22:00" }] },
      fri: { enabled: true, shifts: [{ open: "07:00", close: "22:00" }] },
      sat: { enabled: true, shifts: [{ open: "07:00", close: "22:00" }] },
      sun: { enabled: true, shifts: [{ open: "07:00", close: "22:00" }] },
    });
    setEnforceWeekly(true);
    notify("Applied 7:00 AM – 10:00 PM for all days. Edit any day freely before saving.", "ok");
  }

  const activeMessageValue = messageTab === "outside" ? outsideMsg : manualMsg;
  const activeDefaultMessage = messageTab === "outside" ? DEFAULT_OUTSIDE_MSG : DEFAULT_MANUAL_MSG;
  const previewText = activeMessageValue.trim() || activeDefaultMessage;

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-32 animate-pulse rounded-2xl border border-line bg-surface" />
        <div className="h-44 animate-pulse rounded-2xl border border-line bg-surface" />
        <div className="h-56 animate-pulse rounded-2xl border border-line bg-surface" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-5 pb-20">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Hours &amp; availability</h1>
        <p className="mt-1 text-[14px] text-ink-3">
          Control when customers can order online and on kiosk. POS stays available for staff.
        </p>
        <p className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
          <Info className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span>
            Controls this Retail Store&apos;s operational hours. Individual Dark Store / Warehouse hours are set under{" "}
            <Link href="/inventory/warehouses" className="font-semibold text-accent hover:underline">
              Inventory &rarr; Warehouses
            </Link>
            .
          </span>
        </p>
      </div>

      {/* Card 1: Customer Ordering Status */}
      <section
        className={`relative overflow-hidden rounded-2xl border border-line bg-surface shadow-xs transition-colors ${
          isOpen ? "border-s-4 border-s-emerald-600" : "border-s-4 border-s-rose-600"
        }`}
      >
        <div className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-xs transition-colors ${
                  isOpen ? "bg-emerald-600" : "bg-rose-600"
                }`}
              >
                {isOpen ? <Power className="h-5 w-5" /> : <PowerOff className="h-5 w-5" />}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[13.5px] font-semibold ${
                      isOpen
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${isOpen ? "bg-emerald-500" : "bg-rose-500"}`} />
                    {isOpen ? "Open" : "Closed"}
                  </span>
                </div>
                <h2 className="mt-1 text-base font-semibold text-ink">Customer ordering</h2>
                <p className="mt-0.5 text-[14px] text-ink-2">
                  {isOpen
                    ? "Online storefront and kiosk are taking orders."
                    : "Online storefront and kiosk ordering are manually paused."}
                </p>
              </div>
            </div>

            {/* Segmented Open / Closed Switch */}
            <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
              <button
                type="button"
                onClick={() => setIsOpen(true)}
                className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg px-3.5 text-[14px] font-semibold transition cursor-pointer ${
                  isOpen
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "text-ink-2 hover:bg-surface hover:text-ink"
                }`}
              >
                <Power className="h-3.5 w-3.5" />
                Open
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg px-3.5 text-[14px] font-semibold transition cursor-pointer ${
                  !isOpen
                    ? "bg-rose-600 text-white shadow-xs"
                    : "text-ink-2 hover:bg-surface hover:text-ink"
                }`}
              >
                <PowerOff className="h-3.5 w-3.5" />
                Closed
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[13.5px] font-semibold ${
                  isOpen
                    ? "border-emerald-200/80 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300"
                    : "border-rose-200/80 bg-rose-50/70 text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
                }`}
              >
                <Store className="h-3 w-3" />
                Online storefront {!isOpen ? "(paused)" : ""}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[13.5px] font-semibold ${
                  isOpen
                    ? "border-emerald-200/80 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300"
                    : "border-rose-200/80 bg-rose-50/70 text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300"
                }`}
              >
                <Smartphone className="h-3 w-3" />
                Kiosk {!isOpen ? "(paused)" : ""}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[13.5px] font-semibold text-ink">
                <Monitor className="h-3 w-3 text-emerald-600" />
                POS (always available)
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-[13.5px] text-ink-3">
              Staff POS ordering is never blocked by these settings.
            </span>
          </div>
        </div>
      </section>

      {/* Card 2: Weekly Shifts */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-bg text-ink-2">
              <Clock className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[14.5px] font-semibold text-ink">Weekly shifts</h2>
              <p className="text-[14px] text-ink-3">
                Optional schedule with multiple shifts per day — for example morning and evening.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={applySevenToTenAllDays}
              className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3 text-[13px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink cursor-pointer"
            >
              <Zap className="h-3.5 w-3.5" />
              7:00 AM – 10:00 PM (All Days)
            </button>
            {enforceWeekly ? (
              <>
                <div className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-bg px-2.5 py-1 text-[14px] text-ink">
                  <Globe className="h-3.5 w-3.5 text-ink-3" />
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="bg-transparent text-[14px] font-semibold text-ink outline-none cursor-pointer"
                  >
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={copyMondayToAll}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 text-[13px] font-semibold text-ink-2 transition hover:bg-bg hover:text-ink cursor-pointer"
                >
                  <Copy className="h-3 w-3" />
                  Copy Mon to all
                </button>
              </>
            ) : null}
          </div>
        </div>

        {/* Toggle Card: Enforce weekly schedule */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 px-4 py-3.5">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
              <CalendarClock className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[14px] font-semibold text-ink">Enforce weekly schedule</p>
              <p className="mt-0.5 text-[14px] text-ink-3">
                When on, customers can only order during the shifts below (while the store is also open above).
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enforceWeekly}
            onClick={() => setEnforceWeekly((v) => !v)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
              enforceWeekly ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform mt-0.5 ${
                enforceWeekly ? "translate-x-5.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>

        {/* Toggle Card: Allow scheduled pre-orders while closed */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 px-4 py-3.5">
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
              <CalendarCheck className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[14px] font-semibold text-ink">Allow scheduled pre-orders while closed</p>
              <p className="mt-0.5 text-[13.5px] text-ink-3">
                When OFF, all online checkout is blocked outside operational hours. Turn ON if customers may pre-order for a future delivery slot while closed.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={allowScheduledWhenClosed}
            aria-label="Allow scheduled pre-orders while closed"
            onClick={() => setAllowScheduledWhenClosed((v) => !v)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
              allowScheduledWhenClosed ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform mt-0.5 ${
                allowScheduledWhenClosed ? "translate-x-5.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>

        {!enforceWeekly ? (
          <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-bg/40 px-4 py-3 text-[14px] text-ink-2">
            <Clock className="h-3.5 w-3.5 text-ink-3 shrink-0" />
            <span>Weekly shifts are off. Customers can order any time the store is set to Open above.</span>
          </div>
        ) : (
          <div className="divide-y divide-line rounded-xl border border-line bg-bg/20">
            {DAYS.map((day) => {
              const cfg = weeklySchedule[day.key];
              return (
                <div
                  key={day.key}
                  className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex items-center gap-3 pt-1 sm:w-40 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={cfg.enabled}
                      onClick={() => toggleDay(day.key)}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${
                        cfg.enabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`pointer-events-none mt-0.5 inline-block h-4 w-4 rounded-full bg-white shadow-2xs transition-transform ${
                          cfg.enabled ? "translate-x-4.5" : "translate-x-0.5"
                        }`}
                      />
                    </button>
                    <span className={`text-[14px] font-semibold ${cfg.enabled ? "text-ink" : "text-ink-3"}`}>
                      {day.label}
                    </span>
                  </div>

                  {!cfg.enabled ? (
                    <div className="flex flex-1 items-center py-1 text-[14px] italic text-ink-3">
                      Closed all day
                    </div>
                  ) : (
                    <div className="flex flex-1 flex-col gap-2">
                      {cfg.shifts.map((sh, sIdx) => (
                        <div key={sIdx} className="flex flex-wrap items-center gap-2">
                          <TimePicker
                            value={sh.open}
                            onChange={(hhmm) => updateShift(day.key, sIdx, "open", hhmm)}
                            placeholder="Open"
                            className="w-36"
                            triggerClassName="h-8.5 rounded-lg px-2.5 text-[13px]"
                          />
                          <span className="text-[14px] text-ink-3">to</span>
                          <TimePicker
                            value={sh.close}
                            onChange={(hhmm) => updateShift(day.key, sIdx, "close", hhmm)}
                            placeholder="Close"
                            className="w-36"
                            triggerClassName="h-8.5 rounded-lg px-2.5 text-[13px]"
                          />
                          {cfg.shifts.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => removeShift(day.key, sIdx)}
                              aria-label="Remove shift"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 hover:border-rose-300 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                          {sIdx === cfg.shifts.length - 1 ? (
                            <button
                              type="button"
                              onClick={() => addShift(day.key)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-line bg-surface px-2.5 text-[13.5px] font-semibold text-accent hover:border-accent/50 hover:bg-accent/5 cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                              Add shift
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Card 3: Customer Messages */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-bg text-ink-2">
            <MessageSquare className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[14.5px] font-semibold text-ink">Customer messages</h2>
            <p className="text-[14px] text-ink-3">
              What customers see on the storefront and kiosk when they can&apos;t order.
            </p>
          </div>
        </div>

        {/* Message Type Segmented Tabs */}
        <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
          <button
            type="button"
            onClick={() => setMessageTab("outside")}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[14px] font-semibold transition cursor-pointer ${
              messageTab === "outside"
                ? "bg-surface text-ink shadow-xs ring-1 ring-line/80"
                : "text-ink-3 hover:text-ink"
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            Outside hours
          </button>
          <button
            type="button"
            onClick={() => setMessageTab("manual")}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[14px] font-semibold transition cursor-pointer ${
              messageTab === "manual"
                ? "bg-surface text-ink shadow-xs ring-1 ring-line/80"
                : "text-ink-3 hover:text-ink"
            }`}
          >
            <PauseCircle className="h-3.5 w-3.5" />
            Manually closed
          </button>
        </div>

        {messageTab === "outside" && !enforceWeekly ? (
          <div className="flex items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-[14px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            <Info className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>Weekly shifts are off, so this message isn&apos;t shown yet. Turn on the schedule above to use it.</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-8 space-y-1.5">
            <div className="flex items-center justify-between text-[14px]">
              <label htmlFor="closed-msg-input" className="font-semibold text-ink">
                Closed message
              </label>
              <span className="font-mono text-[13.5px] text-ink-3">{activeMessageValue.length}/500</span>
            </div>
            <textarea
              id="closed-msg-input"
              rows={4}
              maxLength={500}
              value={activeMessageValue}
              onChange={(e) => {
                if (messageTab === "outside") setOutsideMsg(e.target.value);
                else setManualMsg(e.target.value);
              }}
              placeholder={activeDefaultMessage}
              className="w-full resize-none rounded-xl border border-line bg-bg/40 p-3 text-[14px] leading-relaxed text-ink outline-none transition placeholder:text-ink-3 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
            />
            <p className="text-[13.5px] text-ink-3">
              Optional. Leave empty to use the default message.{" "}
              {messageTab === "outside" ? "Customers also see when you open next." : "Shown whenever ordering is paused manually."}
            </p>
          </div>

          {/* Live Customer Preview */}
          <div className="lg:col-span-4 space-y-1.5">
            <p className="text-[13.5px] font-semibold uppercase tracking-wider text-ink-3">Customer Preview</p>
            <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
              <div className="flex items-center gap-1.5 border-b border-line bg-bg/60 px-3 py-2">
                <span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                <span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                <span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
              </div>
              <div className="p-3">
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-3 space-y-1.5 dark:border-amber-900/50 dark:bg-amber-950/30">
                  <div className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300">
                      <Moon className="h-3 w-3" />
                    </span>
                    <span>Closed right now</span>
                  </div>
                  <p className="text-[14px] italic leading-relaxed text-ink-2">
                    {previewText}
                  </p>
                  {messageTab === "outside" ? (
                    <div className="flex items-center gap-1 border-t border-amber-200/70 pt-1.5 text-[13.5px] text-ink-3 dark:border-amber-900/40">
                      <Clock className="h-3 w-3 shrink-0" />
                      <span>Next opening time is added automatically</span>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Sticky Bottom Save Action Bar (100% Light & Dark Mode Safe) */}
      <div className="sticky bottom-4 z-20 mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface/95 px-5 py-3.5 shadow-lg backdrop-blur-md">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
            <Clock className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[13.5px] font-semibold text-ink">Hours &amp; availability</p>
            <div
              className={`flex items-center gap-1.5 text-[12px] ${
                hasChanges
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-emerald-600 dark:text-emerald-400"
              }`}
            >
              {hasChanges ? <Clock className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              <span>
                {saving
                  ? "Saving schedule..."
                  : hasChanges
                    ? "You have unsaved changes"
                    : "Saves changes across your store workspace"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden rounded-lg border border-line bg-bg px-2 py-1 font-mono text-[12px] text-ink-3 sm:inline">
            ⌘S to save
          </span>
          <button
            type="submit"
            disabled={saving || !hasChanges || Boolean(scheduleError)}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-white shadow-xs transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span>{saving ? "Saving..." : "Save Settings"}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
