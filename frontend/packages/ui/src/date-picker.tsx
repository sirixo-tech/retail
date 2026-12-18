"use client";

import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "./cn";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function toIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseIso(iso?: string | null): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function formatPretty(iso?: string | null): string {
  const d = parseIso(iso);
  if (!d) return "";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function buildMonthGrid(year: number, month: number): Array<{ iso: string; day: number; inMonth: boolean }> {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

  for (let i = firstDay - 1; i >= 0; i--) {
    const d = new Date(year, month - 1, prevDays - i);
    cells.push({ iso: toIso(d), day: d.getDate(), inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, month, day);
    cells.push({ iso: toIso(d), day, inMonth: true });
  }
  while (cells.length % 7 !== 0 || cells.length < 42) {
    const nextDay = cells.length - firstDay - daysInMonth + 1;
    const d = new Date(year, month + 1, nextDay);
    cells.push({ iso: toIso(d), day: d.getDate(), inMonth: false });
  }
  return cells;
}

export function DatePicker({
  value,
  onChange,
  placeholder = "Select date",
  className,
  triggerClassName,
  allowClear = true,
}: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
  className?: string;
  triggerClassName?: string;
  allowClear?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const initial = parseIso(value) ?? new Date();
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());
  const todayIso = useMemo(() => toIso(new Date()), []);
  const yearOptions = useMemo(() => {
    const base = new Date().getFullYear();
    return Array.from({ length: 16 }, (_, i) => base - 5 + i);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (
        popoverRef.current?.contains(e.target as Node) ||
        triggerRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function openPopover() {
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const popH = 356;
      const popW = 304;
      const top = rect.bottom + 8 + popH > window.innerHeight ? Math.max(12, rect.top - popH - 8) : rect.bottom + 8;
      const left = rect.left + popW > window.innerWidth ? Math.max(12, window.innerWidth - popW - 12) : rect.left;
      setPos({ top, left });
    }
    const d = parseIso(value) ?? new Date();
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setOpen((v) => !v);
  }

  function shiftMonth(delta: number) {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  }

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  return (
    <div className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPopover}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 text-[12.5px] shadow-2xs transition hover:border-accent/50 focus:border-accent cursor-pointer",
          value ? "font-medium text-ink" : "text-muted",
          triggerClassName,
        )}
      >
        <span className="flex items-center gap-2 truncate">
          <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="truncate">{value ? formatPretty(value) : placeholder}</span>
        </span>
        {value && allowClear ? (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear date"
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
            className="rounded-full p-0.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
          >
            <X className="h-3 w-3" />
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          ref={popoverRef}
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-[90] w-[304px] rounded-2xl border border-line bg-surface p-3.5 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between gap-1.5">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-muted shadow-2xs transition hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-1">
              <select
                aria-label="Month"
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="h-7 rounded-lg border border-line bg-bg px-1.5 text-[12px] font-semibold text-ink outline-none focus:border-accent cursor-pointer"
              >
                {MONTHS.map((m, idx) => (
                  <option key={m} value={idx}>
                    {m.slice(0, 3)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Year"
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="h-7 rounded-lg border border-line bg-bg px-1.5 font-mono text-[12px] font-semibold text-ink outline-none focus:border-accent cursor-pointer"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-muted shadow-2xs transition hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mb-1.5 grid grid-cols-7 text-center text-[10.5px] font-semibold uppercase tracking-wide text-muted">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-1">{w}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const isSelected = cell.iso === value;
              const isToday = cell.iso === todayIso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => {
                    onChange(cell.iso);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex h-8 w-full items-center justify-center rounded-xl text-[12px] font-medium transition cursor-pointer",
                    !cell.inMonth && "text-muted/40",
                    cell.inMonth && !isSelected && "text-ink hover:bg-accent-soft hover:text-accent-strong",
                    isToday && !isSelected && "ring-1 ring-accent/50 font-semibold text-accent",
                    isSelected && "bg-accent-btn font-semibold text-accent-ink shadow-xs",
                  )}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
            <button
              type="button"
              onClick={() => {
                onChange(todayIso);
                setOpen(false);
              }}
              className="rounded-lg px-2 py-1 text-[11.5px] font-semibold text-accent hover:bg-accent-soft cursor-pointer"
            >
              Today
            </button>
            {allowClear ? (
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
                className="rounded-lg px-2 py-1 text-[11.5px] font-semibold text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DateRangePicker({
  from,
  to,
  onChange,
  placeholder = "Select date range",
  className,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [hoverIso, setHoverIso] = useState<string | null>(null);

  const initial = parseIso(from) ?? new Date();
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());
  const todayIso = useMemo(() => toIso(new Date()), []);

  useEffect(() => {
    setDraftFrom(from);
    setDraftTo(to);
  }, [from, to]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (
        popoverRef.current?.contains(e.target as Node) ||
        triggerRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  function openPopover() {
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const popH = 380;
      const popW = 440;
      const top = rect.bottom + 8 + popH > window.innerHeight ? Math.max(12, rect.top - popH - 8) : rect.bottom + 8;
      const left = rect.left + popW > window.innerWidth ? Math.max(12, window.innerWidth - popW - 12) : rect.left;
      setPos({ top, left });
    }
    const d = parseIso(from) ?? new Date();
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setDraftFrom(from);
    setDraftTo(to);
    setOpen((v) => !v);
  }

  function shiftMonth(delta: number) {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  }

  function applyPreset(preset: "today" | "yesterday" | "7d" | "30d" | "this_month" | "last_month") {
    const now = new Date();
    let a = new Date(now);
    let b = new Date(now);
    if (preset === "yesterday") {
      a.setDate(now.getDate() - 1);
      b = new Date(a);
    } else if (preset === "7d") {
      a.setDate(now.getDate() - 6);
    } else if (preset === "30d") {
      a.setDate(now.getDate() - 29);
    } else if (preset === "this_month") {
      a = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (preset === "last_month") {
      a = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      b = new Date(now.getFullYear(), now.getMonth(), 0);
    }
    const next = { from: toIso(a), to: toIso(b) };
    setDraftFrom(next.from);
    setDraftTo(next.to);
    onChange(next);
    setOpen(false);
  }

  function pickDay(iso: string) {
    if (!draftFrom || (draftFrom && draftTo)) {
      setDraftFrom(iso);
      setDraftTo("");
    } else if (iso < draftFrom) {
      setDraftTo(draftFrom);
      setDraftFrom(iso);
    } else {
      setDraftTo(iso);
    }
  }

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const rangeEnd = draftTo || (draftFrom && hoverIso && hoverIso >= draftFrom ? hoverIso : "");

  const label =
    from && to
      ? from === to
        ? formatPretty(from)
        : `${formatPretty(from)} – ${formatPretty(to)}`
      : from
        ? `From ${formatPretty(from)}`
        : placeholder;

  return (
    <div className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={openPopover}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 text-[12.5px] transition hover:border-accent/50 focus:border-accent cursor-pointer",
          from || to ? "font-medium text-ink" : "text-muted",
        )}
      >
        <span className="flex items-center gap-2 truncate">
          <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="truncate">{label}</span>
        </span>
        {from || to ? (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onChange({ from: "", to: "" });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.stopPropagation();
                onChange({ from: "", to: "" });
              }
            }}
            className="rounded-full p-0.5 text-muted hover:bg-surface-2 hover:text-ink"
          >
            <X className="h-3 w-3" />
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          ref={popoverRef}
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-[70] flex w-[436px] max-w-[95vw] overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
        >
          {/* Presets Sidebar */}
          <div className="w-[132px] shrink-0 border-r border-line bg-surface-2/40 p-2.5 space-y-1">
            <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted">Quick Range</p>
            {(
              [
                ["today", "Today"],
                ["yesterday", "Yesterday"],
                ["7d", "Last 7 days"],
                ["30d", "Last 30 days"],
                ["this_month", "This month"],
                ["last_month", "Last month"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => applyPreset(k)}
                className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-ink hover:bg-accent/10 hover:text-accent transition cursor-pointer"
              >
                {lbl}
              </button>
            ))}
          </div>

          {/* Calendar Grid */}
          <div className="flex-1 p-3.5">
            <div className="mb-3 flex items-center justify-between">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:bg-surface-2 hover:text-ink cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-[13px] font-bold text-ink">
                {MONTHS[viewMonth]} {viewYear}
              </span>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:bg-surface-2 hover:text-ink cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-1.5 grid grid-cols-7 text-center text-[10.5px] font-semibold uppercase tracking-wide text-muted">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1">{w}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5">
              {cells.map((cell) => {
                const isStart = Boolean(draftFrom && cell.iso === draftFrom);
                const isEnd = Boolean(rangeEnd && cell.iso === rangeEnd);
                const inRange = Boolean(draftFrom && rangeEnd && cell.iso > draftFrom && cell.iso < rangeEnd);
                const isToday = cell.iso === todayIso;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onMouseEnter={() => setHoverIso(cell.iso)}
                    onMouseLeave={() => setHoverIso(null)}
                    onClick={() => pickDay(cell.iso)}
                    className={cn(
                      "flex h-8 w-full items-center justify-center text-[12px] font-medium transition cursor-pointer",
                      !cell.inMonth && "text-muted/35",
                      cell.inMonth && !isStart && !isEnd && !inRange && "rounded-lg text-ink hover:bg-accent/10 hover:text-accent",
                      inRange && "bg-accent/12 text-accent font-semibold",
                      isToday && !isStart && !isEnd && "ring-1 ring-accent/50 rounded-lg font-bold text-accent",
                      (isStart || isEnd) && "rounded-lg bg-accent font-bold text-accent-ink shadow-xs",
                    )}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
              <button
                type="button"
                onClick={() => {
                  setDraftFrom("");
                  setDraftTo("");
                  onChange({ from: "", to: "" });
                  setOpen(false);
                }}
                className="text-[11.5px] font-semibold text-muted hover:text-ink cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  onChange({ from: draftFrom, to: draftTo || draftFrom });
                  setOpen(false);
                }}
                className="h-7.5 rounded-lg bg-accent px-3.5 text-[12px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
