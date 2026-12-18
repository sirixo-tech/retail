"use client";

import { Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight, Clock, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "./cn";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildMonthGrid(year: number, month: number): Array<{ iso: string; day: number; inMonth: boolean }> {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

  for (let i = firstDay - 1; i >= 0; i--) {
    const d = new Date(year, month - 1, prevDays - i);
    cells.push({ iso: toIsoDate(d), day: d.getDate(), inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, month, day);
    cells.push({ iso: toIsoDate(d), day, inMonth: true });
  }
  while (cells.length % 7 !== 0 || cells.length < 42) {
    const nextDay = cells.length - firstDay - daysInMonth + 1;
    const d = new Date(year, month + 1, nextDay);
    cells.push({ iso: toIsoDate(d), day: d.getDate(), inMonth: false });
  }
  return cells;
}

const TIME_SLOTS_30M: Array<{ value: string; label: string }> = Array.from({ length: 48 }, (_, i) => {
  const h24 = Math.floor(i / 2);
  const m = (i % 2) * 30;
  const ampm = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    value: `${pad(h24)}:${pad(m)}`,
    label: `${h12}:${pad(m)} ${ampm}`,
  };
});

export function formatTime12h(hhmm?: string | null): string {
  if (!hhmm || !/^\d{2}:\d{2}/.test(hhmm)) return "";
  const [hStr, mStr] = hhmm.split(":");
  const h24 = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h24) || Number.isNaN(m)) return "";
  const ampm = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad(m)} ${ampm}`;
}

export function parseTypedTime(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const m24 = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (m24) return `${pad(Number(m24[1]))}:${m24[2]}`;
  const m12 = s.match(/^(1[0-2]|0?[1-9]):([0-5]\d)\s*(am|pm)$/);
  if (m12) {
    let h = Number(m12[1]);
    if (m12[3] === "pm" && h !== 12) h += 12;
    if (m12[3] === "am" && h === 12) h = 0;
    return `${pad(h)}:${m12[2]}`;
  }
  return null;
}

function TimeSelectDropdown({
  value,
  onChange,
  placeholder = "Select time",
}: {
  value: string;
  onChange: (hhmm: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const filtered = useMemo(() => {
    const q = typed.trim().toLowerCase();
    if (!q) return TIME_SLOTS_30M;
    return TIME_SLOTS_30M.filter(
      (s) => s.label.toLowerCase().includes(q) || s.value.includes(q)
    );
  }, [typed]);

  return (
    <div ref={boxRef} className="relative flex-1 min-w-[120px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-full items-center justify-between gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12px] text-ink hover:border-accent/60 cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <Clock className="h-3.5 w-3.5 text-muted shrink-0" />
          <span className={value ? "text-ink font-medium" : "text-muted"}>
            {value ? formatTime12h(value) : placeholder}
          </span>
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-muted shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 top-10 z-50 w-48 rounded-xl border border-line bg-surface p-2 shadow-xl">
          <input
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const parsed = parseTypedTime(typed);
                if (parsed) {
                  onChange(parsed);
                  setTyped("");
                  setOpen(false);
                }
              }
            }}
            placeholder="Type a time, e.g. 6:45 PM"
            className="mb-1.5 h-8 w-full rounded-lg border border-accent/60 bg-bg px-2.5 text-[12px] text-ink placeholder:text-muted focus:outline-none"
            autoFocus
          />
          <div className="max-h-48 overflow-y-auto space-y-0.5">
            {filtered.map((slot) => (
              <button
                key={slot.value}
                type="button"
                onClick={() => {
                  onChange(slot.value);
                  setTyped("");
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[12px] transition cursor-pointer",
                  value === slot.value
                    ? "bg-accent-soft text-accent font-medium"
                    : "text-ink hover:bg-surface-muted"
                )}
              >
                <span>{slot.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Single custom Date + Time picker (`YYYY-MM-DDTHH:mm` value format).
 * Replaces legacy `<input type="datetime-local">` across the platform.
 */
export function DateTimePicker({
  value,
  onChange,
  placeholder = "Select date & time",
  allowClear = true,
  className,
}: {
  value: string;
  onChange: (isoDateTime: string) => void;
  placeholder?: string;
  allowClear?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [datePart, timePart] = useMemo(() => {
    if (!value) return ["", ""];
    const [d, t] = value.split("T");
    return [d || "", (t || "").slice(0, 5)];
  }, [value]);

  const initial = datePart && /^\d{4}-\d{2}-\d{2}$/.test(datePart)
    ? new Date(Number(datePart.slice(0, 4)), Number(datePart.slice(5, 7)) - 1, Number(datePart.slice(8, 10)))
    : new Date();

  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());
  const [draftDate, setDraftDate] = useState(datePart);
  const [draftTime, setDraftTime] = useState(timePart || "09:00");
  const todayIso = useMemo(() => toIsoDate(new Date()), []);

  useEffect(() => {
    setDraftDate(datePart);
    setDraftTime(timePart || "09:00");
  }, [datePart, timePart]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const displayLabel = useMemo(() => {
    if (!datePart) return "";
    const d = new Date(Number(datePart.slice(0, 4)), Number(datePart.slice(5, 7)) - 1, Number(datePart.slice(8, 10)));
    const prettyDate = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    return timePart ? `${prettyDate}, ${formatTime12h(timePart)}` : prettyDate;
  }, [datePart, timePart]);

  function apply() {
    if (!draftDate) return;
    onChange(`${draftDate}T${draftTime || "00:00"}`);
    setOpen(false);
  }

  return (
    <div ref={wrapRef} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink transition hover:border-accent/60 focus:border-accent cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 truncate">
          <CalendarIcon className="h-3.5 w-3.5 text-muted shrink-0" />
          <span className={displayLabel ? "text-ink font-medium" : "text-muted"}>
            {displayLabel || placeholder}
          </span>
        </span>
        {allowClear && value ? (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear date and time"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                onChange("");
              }
            }}
            className="rounded p-0.5 text-muted hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </span>
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-muted shrink-0" />
        )}
      </button>

      {open && (
        <div className="absolute left-0 top-10 z-50 w-[308px] rounded-2xl border border-line bg-surface p-3 shadow-2xl">
          <div className="mb-2.5 flex items-center gap-2">
            <TimeSelectDropdown value={draftTime} onChange={setDraftTime} />
          </div>

          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                const prev = new Date(viewYear, viewMonth - 1, 1);
                setViewYear(prev.getFullYear());
                setViewMonth(prev.getMonth());
              }}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:text-ink cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-[12.5px] font-semibold text-ink">
              {MONTHS[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              onClick={() => {
                const next = new Date(viewYear, viewMonth + 1, 1);
                setViewYear(next.getFullYear());
                setViewMonth(next.getMonth());
              }}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:text-ink cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-0.5 text-center text-[11px] font-medium text-muted mb-1">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1">{w}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const selected = draftDate === cell.iso;
              const isToday = todayIso === cell.iso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => setDraftDate(cell.iso)}
                  className={cn(
                    "h-8 rounded-lg text-[12px] transition cursor-pointer",
                    !cell.inMonth && "text-faint opacity-50",
                    cell.inMonth && !selected && "text-ink hover:bg-surface-muted",
                    isToday && !selected && "ring-1 ring-accent/50 font-semibold",
                    selected && "bg-accent text-accent-ink font-semibold"
                  )}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
            <span className="text-[11px] text-muted">
              {draftDate ? `${draftDate} · ${formatTime12h(draftTime)}` : "Pick a date"}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!draftDate}
                onClick={apply}
                className="rounded-lg bg-accent px-3 py-1 text-[11.5px] font-semibold text-accent-ink disabled:opacity-40 cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export type DateTimeRangePreset = "today" | "yesterday" | "7d" | "30d" | "this_month" | "last_month" | "custom";

export interface DateTimeRangeValue {
  preset: DateTimeRangePreset;
  fromDate: string; // YYYY-MM-DD
  fromTime: string; // HH:mm
  toDate: string;   // YYYY-MM-DD
  toTime: string;   // HH:mm
}

export function resolveDateTimePreset(preset: Exclude<DateTimeRangePreset, "custom">): DateTimeRangeValue {
  const now = new Date();
  const today = toIsoDate(now);
  if (preset === "today") {
    return { preset, fromDate: today, fromTime: "00:00", toDate: today, toTime: "23:59" };
  }
  if (preset === "yesterday") {
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const iso = toIsoDate(y);
    return { preset, fromDate: iso, fromTime: "00:00", toDate: iso, toTime: "23:59" };
  }
  if (preset === "7d") {
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    return { preset, fromDate: toIsoDate(s), fromTime: "00:00", toDate: today, toTime: "23:59" };
  }
  if (preset === "30d") {
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    return { preset, fromDate: toIsoDate(s), fromTime: "00:00", toDate: today, toTime: "23:59" };
  }
  if (preset === "this_month") {
    const s = new Date(now.getFullYear(), now.getMonth(), 1);
    return { preset, fromDate: toIsoDate(s), fromTime: "00:00", toDate: today, toTime: "23:59" };
  }
  const s = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const e = new Date(now.getFullYear(), now.getMonth(), 0);
  return { preset: "last_month", fromDate: toIsoDate(s), fromTime: "00:00", toDate: toIsoDate(e), toTime: "23:59" };
}

/**
 * Shared Date & Time Range Picker with Period Presets (matches Image 11 & 12).
 * Used across POS Reports Modal and every Reports page platform-wide.
 */
export function DateTimeRangePicker({
  value,
  onChange,
  showPresets = true,
  className,
}: {
  value: DateTimeRangeValue;
  onChange: (next: DateTimeRangeValue) => void;
  showPresets?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [draftFromDate, setDraftFromDate] = useState(value.fromDate);
  const [draftFromTime, setDraftFromTime] = useState(value.fromTime || "00:00");
  const [draftToDate, setDraftToDate] = useState(value.toDate);
  const [draftToTime, setDraftToTime] = useState(value.toTime || "23:59");
  const [pickingEnd, setPickingEnd] = useState(false);

  const init = value.fromDate ? new Date(value.fromDate + "T00:00:00") : new Date();
  const [viewYear, setViewYear] = useState(init.getFullYear());
  const [viewMonth, setViewMonth] = useState(init.getMonth());

  useEffect(() => {
    setDraftFromDate(value.fromDate);
    setDraftFromTime(value.fromTime || "00:00");
    setDraftToDate(value.toDate);
    setDraftToTime(value.toTime || "23:59");
  }, [value.fromDate, value.fromTime, value.toDate, value.toTime]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const presets: Array<{ id: Exclude<DateTimeRangePreset, "custom">; label: string }> = [
    { id: "today", label: "Today" },
    { id: "yesterday", label: "Yesterday" },
    { id: "7d", label: "Last 7 days" },
    { id: "30d", label: "Last 30 days" },
    { id: "this_month", label: "This month" },
    { id: "last_month", label: "Last month" },
  ];

  function handleDayClick(iso: string) {
    if (!pickingEnd || !draftFromDate || iso < draftFromDate) {
      setDraftFromDate(iso);
      setDraftToDate(iso);
      setPickingEnd(true);
    } else {
      setDraftToDate(iso);
      setPickingEnd(false);
    }
  }

  function applyCustom() {
    if (!draftFromDate) return;
    onChange({
      preset: "custom",
      fromDate: draftFromDate,
      fromTime: draftFromTime || "00:00",
      toDate: draftToDate || draftFromDate,
      toTime: draftToTime || "23:59",
    });
    setOpen(false);
  }

  return (
    <div ref={wrapRef} className={cn("relative flex flex-wrap items-center gap-1.5", className)}>
      {showPresets &&
        presets.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => {
              onChange(resolveDateTimePreset(p.id));
              setOpen(false);
            }}
            className={cn(
              "rounded-full border px-3 py-1.5 text-[12px] font-medium transition cursor-pointer",
              value.preset === p.id
                ? "border-ink bg-ink text-surface"
                : "border-line bg-surface text-muted hover:border-accent/50 hover:text-ink"
            )}
          >
            {p.label}
          </button>
        ))}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition cursor-pointer",
          value.preset === "custom" || open
            ? "border-accent bg-accent-soft text-accent"
            : "border-line bg-surface text-ink hover:border-accent/50"
        )}
      >
        <CalendarIcon className="h-3.5 w-3.5" />
        <span>Custom range</span>
        <ChevronDown className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div className="absolute left-0 top-11 z-50 w-[340px] rounded-2xl border border-line bg-surface p-3.5 shadow-2xl">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 mb-2">
            <div className="rounded-lg border border-line bg-bg px-2.5 py-1.5 text-[11.5px] text-ink">
              <div className="text-[10px] text-muted">From date &amp; time</div>
              <div className="font-medium truncate">
                {draftFromDate || "Pick start"} {draftFromTime ? formatTime12h(draftFromTime) : ""}
              </div>
            </div>
            <span className="text-muted text-xs">→</span>
            <div className="rounded-lg border border-line bg-bg px-2.5 py-1.5 text-[11.5px] text-ink">
              <div className="text-[10px] text-muted">To date &amp; time</div>
              <div className="font-medium truncate">
                {draftToDate || "Pick end"} {draftToTime ? formatTime12h(draftToTime) : ""}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 mb-3">
            <TimeSelectDropdown value={draftFromTime} onChange={setDraftFromTime} placeholder="Start time" />
            <span className="text-muted text-xs">→</span>
            <TimeSelectDropdown value={draftToTime} onChange={setDraftToTime} placeholder="End time" />
          </div>

          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                const prev = new Date(viewYear, viewMonth - 1, 1);
                setViewYear(prev.getFullYear());
                setViewMonth(prev.getMonth());
              }}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:text-ink cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-[12.5px] font-semibold text-ink">
              {MONTHS[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              onClick={() => {
                const next = new Date(viewYear, viewMonth + 1, 1);
                setViewYear(next.getFullYear());
                setViewMonth(next.getMonth());
              }}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:text-ink cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-0.5 text-center text-[11px] font-medium text-muted mb-1">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1">{w}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const isStart = cell.iso === draftFromDate;
              const isEnd = cell.iso === draftToDate;
              const inRange =
                Boolean(draftFromDate && draftToDate) &&
                cell.iso > draftFromDate &&
                cell.iso < draftToDate;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => handleDayClick(cell.iso)}
                  className={cn(
                    "h-8 rounded-lg text-[12px] transition cursor-pointer",
                    !cell.inMonth && "text-faint opacity-45",
                    cell.inMonth && !isStart && !isEnd && !inRange && "text-ink hover:bg-surface-muted",
                    inRange && "bg-accent-soft text-accent",
                    (isStart || isEnd) && "bg-accent text-accent-ink font-semibold"
                  )}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
            <span className="text-[11px] text-muted">
              {pickingEnd ? "Pick an end date" : "Pick a start date"}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-line px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-ink cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!draftFromDate}
                onClick={applyCustom}
                className="rounded-lg bg-accent px-3 py-1 text-[11.5px] font-semibold text-accent-ink disabled:opacity-40 cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const QUICK_TIMES: Array<{ value: string; label: string }> = [
  { value: "08:00", label: "8:00 AM" },
  { value: "09:00", label: "9:00 AM" },
  { value: "12:00", label: "12:00 PM" },
  { value: "17:00", label: "5:00 PM" },
  { value: "21:00", label: "9:00 PM" },
];

export function TimePicker({
  value,
  onChange,
  placeholder = "Select time",
  className,
  triggerClassName,
}: {
  value: string;
  onChange: (hhmm: string) => void;
  placeholder?: string;
  className?: string;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 240 });

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (
        popoverRef.current?.contains(e.target as Node) ||
        triggerRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function openPopover() {
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const popH = 310;
      const popW = Math.max(240, rect.width);
      const top =
        rect.bottom + 8 + popH > window.innerHeight
          ? Math.max(12, rect.top - popH - 8)
          : rect.bottom + 8;
      const left =
        rect.left + popW > window.innerWidth
          ? Math.max(12, window.innerWidth - popW - 12)
          : rect.left;
      setPos({ top, left, width: popW });
    }
    setOpen((v) => !v);
  }

  const filtered = useMemo(() => {
    const q = typed.trim().toLowerCase();
    if (!q) return TIME_SLOTS_30M;
    return TIME_SLOTS_30M.filter(
      (s) => s.label.toLowerCase().includes(q) || s.value.includes(q),
    );
  }, [typed]);

  return (
    <div className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPopover}
        className={cn(
          "flex h-10 w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 text-[12.5px] shadow-2xs transition hover:border-accent/50 focus:border-accent cursor-pointer",
          value ? "font-medium text-ink" : "text-muted",
          triggerClassName,
        )}
      >
        <span className="inline-flex items-center gap-2 truncate">
          <Clock className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="truncate font-mono">
            {value ? formatTime12h(value) : placeholder}
          </span>
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
      </button>

      {open ? (
        <div
          ref={popoverRef}
          style={{ top: pos.top, left: pos.left, width: pos.width }}
          className="fixed z-[90] rounded-2xl border border-line bg-surface p-3 shadow-2xl space-y-2.5"
        >
          <input
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const parsed = parseTypedTime(typed);
                if (parsed) {
                  onChange(parsed);
                  setTyped("");
                  setOpen(false);
                }
              }
            }}
            placeholder="Type time, e.g. 9:15 AM"
            className="h-8.5 w-full rounded-xl border border-line bg-bg px-3 text-[12px] text-ink placeholder:text-muted outline-none focus:border-accent"
            autoFocus
          />

          <div className="flex flex-wrap gap-1">
            {QUICK_TIMES.map((q) => (
              <button
                key={q.value}
                type="button"
                onClick={() => {
                  onChange(q.value);
                  setTyped("");
                  setOpen(false);
                }}
                className={cn(
                  "rounded-lg border px-2 py-1 text-[10.5px] font-semibold transition cursor-pointer",
                  value === q.value
                    ? "border-accent bg-accent-soft text-accent-strong"
                    : "border-line bg-bg text-muted hover:border-accent/40 hover:text-ink",
                )}
              >
                {q.label}
              </button>
            ))}
          </div>

          <div className="max-h-48 overflow-y-auto space-y-0.5 border-t border-line pt-2">
            {filtered.map((slot) => (
              <button
                key={slot.value}
                type="button"
                onClick={() => {
                  onChange(slot.value);
                  setTyped("");
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-[12px] transition cursor-pointer",
                  value === slot.value
                    ? "bg-accent-btn font-semibold text-accent-ink shadow-2xs"
                    : "text-ink hover:bg-surface-muted",
                )}
              >
                <span className="font-mono">{slot.label}</span>
                <span className={cn("font-mono text-[10.5px]", value === slot.value ? "text-accent-ink/80" : "text-muted")}>
                  {slot.value}
                </span>
              </button>
            ))}
            {filtered.length === 0 ? (
              <p className="px-2 py-3 text-center text-[11.5px] text-muted">
                Press Enter to apply custom time (e.g. 6:45 PM)
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
