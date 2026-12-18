"use client";

import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export interface CalendarDateRange {
  from: string; // YYYY-MM-DD or ""
  to: string;   // YYYY-MM-DD or ""
}

export interface CalendarDateRangePickerProps {
  value: CalendarDateRange;
  onChange: (next: CalendarDateRange) => void;
  placeholder?: string;
  className?: string;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function toIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDisplay(iso: string): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function buildPreset(id: string): CalendarDateRange {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = toIso(today);
  if (id === "today") return { from: end, to: end };
  if (id === "yesterday") {
    const y = new Date(today);
    y.setDate(y.getDate() - 1);
    const iso = toIso(y);
    return { from: iso, to: iso };
  }
  if (id === "7d") {
    const s = new Date(today);
    s.setDate(s.getDate() - 6);
    return { from: toIso(s), to: end };
  }
  if (id === "30d") {
    const s = new Date(today);
    s.setDate(s.getDate() - 29);
    return { from: toIso(s), to: end };
  }
  if (id === "this_month") {
    const s = new Date(today.getFullYear(), today.getMonth(), 1);
    return { from: toIso(s), to: end };
  }
  if (id === "last_month") {
    const s = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const e = new Date(today.getFullYear(), today.getMonth(), 0);
    return { from: toIso(s), to: toIso(e) };
  }
  return { from: "", to: "" };
}

function getMonthGrid(year: number, month: number): (string | null)[] {
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  return cells;
}

export function CalendarDateRangePicker({
  value,
  onChange,
  placeholder = "Select date range",
  className = "",
}: CalendarDateRangePickerProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<CalendarDateRange>(value);
  const [hovered, setHovered] = useState<string>("");
  const now = new Date();
  const [baseYear, setBaseYear] = useState(now.getFullYear());
  const [baseMonth, setBaseMonth] = useState(now.getMonth());
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraft(value);
  }, [value.from, value.to]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const leftMonth = { year: baseYear, month: baseMonth };
  const rightMonth = useMemo(() => {
    const m = baseMonth + 1;
    return m > 11 ? { year: baseYear + 1, month: 0 } : { year: baseYear, month: m };
  }, [baseYear, baseMonth]);

  function stepMonth(delta: number) {
    const d = new Date(baseYear, baseMonth + delta, 1);
    setBaseYear(d.getFullYear());
    setBaseMonth(d.getMonth());
  }

  function handleDayClick(iso: string) {
    if (!draft.from || (draft.from && draft.to)) {
      setDraft({ from: iso, to: "" });
    } else if (iso < draft.from) {
      setDraft({ from: iso, to: draft.from });
    } else {
      setDraft({ from: draft.from, to: iso });
    }
  }

  const label = value.from
    ? value.to && value.to !== value.from
      ? `${formatDisplay(value.from)} – ${formatDisplay(value.to)}`
      : formatDisplay(value.from)
    : placeholder;

  const effectiveTo = draft.to || (draft.from && hovered && hovered >= draft.from ? hovered : "");

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9.5 w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink transition hover:border-accent/50 cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 truncate">
          <Calendar size={14} className="shrink-0 text-muted" />
          <span className={value.from ? "text-ink" : "text-faint"}>{label}</span>
        </span>
        {value.from ? (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear date range"
            onClick={(e) => {
              e.stopPropagation();
              onChange({ from: "", to: "" });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.stopPropagation();
                onChange({ from: "", to: "" });
              }
            }}
            className="rounded p-0.5 text-muted hover:bg-surface-muted hover:text-ink"
          >
            <X size={13} />
          </span>
        ) : null}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl sm:flex-row">
          {/* Presets rail */}
          <div className="flex flex-row flex-wrap gap-1 border-b border-line bg-surface-muted/40 p-2.5 sm:w-36 sm:flex-col sm:border-b-0 sm:border-r">
            {[
              { id: "today", label: "Today" },
              { id: "yesterday", label: "Yesterday" },
              { id: "7d", label: "Last 7 days" },
              { id: "30d", label: "Last 30 days" },
              { id: "this_month", label: "This month" },
              { id: "last_month", label: "Last month" },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  const range = buildPreset(p.id);
                  setDraft(range);
                  onChange(range);
                  setOpen(false);
                }}
                className="rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-ink transition hover:bg-surface hover:text-accent-strong cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Two-month calendar body */}
          <div className="p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                aria-label="Previous month"
                className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:text-ink cursor-pointer"
              >
                <ChevronLeft size={14} />
              </button>
              <div className="flex items-center gap-8 text-[13px] font-semibold text-ink">
                <span>
                  {MONTHS[leftMonth.month]} {leftMonth.year}
                </span>
                <span className="hidden md:inline">
                  {MONTHS[rightMonth.month]} {rightMonth.year}
                </span>
              </div>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                aria-label="Next month"
                className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:text-ink cursor-pointer"
              >
                <ChevronRight size={14} />
              </button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {[leftMonth, rightMonth].map((m, idx) => {
                const cells = getMonthGrid(m.year, m.month);
                return (
                  <div key={`${m.year}-${m.month}`} className={idx === 1 ? "hidden md:block" : ""}>
                    <div className="mb-1 grid grid-cols-7 text-center text-[10.5px] font-semibold text-muted">
                      {WEEKDAYS.map((w) => (
                        <span key={w} className="py-1">
                          {w}
                        </span>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-y-0.5 text-center text-[12px]">
                      {cells.map((iso, ci) => {
                        if (!iso) return <span key={`e-${ci}`} />;
                        const isStart = draft.from === iso;
                        const isEnd = draft.to === iso;
                        const inRange = Boolean(
                          draft.from && effectiveTo && iso > draft.from && iso < effectiveTo,
                        );
                        return (
                          <button
                            key={iso}
                            type="button"
                            onMouseEnter={() => setHovered(iso)}
                            onMouseLeave={() => setHovered("")}
                            onClick={() => handleDayClick(iso)}
                            className={`h-8 w-8 rounded-lg font-medium tabular-nums transition cursor-pointer ${
                              isStart || isEnd
                                ? "bg-accent font-semibold text-accent-ink shadow-2xs"
                                : inRange
                                  ? "bg-accent-soft text-accent-strong rounded-none"
                                  : "text-ink hover:bg-surface-muted"
                            }`}
                          >
                            {Number(iso.slice(8))}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-line pt-2.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDraft({ from: "", to: "" });
                  onChange({ from: "", to: "" });
                  setOpen(false);
                }}
                className="font-medium text-muted hover:text-ink cursor-pointer"
              >
                Clear
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg border border-line px-3 py-1.5 font-medium text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const finalRange = draft.from
                      ? { from: draft.from, to: draft.to || draft.from }
                      : { from: "", to: "" };
                    onChange(finalRange);
                    setOpen(false);
                  }}
                  className="rounded-lg bg-accent px-3.5 py-1.5 font-semibold text-accent-ink cursor-pointer"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
