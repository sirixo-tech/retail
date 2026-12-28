/**
 * Shared IST (Asia/Kolkata) date/time formatting and parsing utilities.
 *
 * Backend persists timestamps in canonical UTC and emits ISO-8601 strings.
 * Any legacy offset-less `"YYYY-MM-DD HH:mm:ss"` string is normalized to UTC (`Z`)
 * before converting to `Asia/Kolkata` so Indian timestamps are NEVER shifted by -5h30m.
 */

export const DEFAULT_IST_TIMEZONE = "Asia/Kolkata";
export const DEFAULT_IST_LOCALE = "en-IN";

const NAIVE_SQL_TS_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Safely parse any backend timestamp string, epoch ms, or Date into a valid Date object.
 * Offset-less SQL/ISO timestamp strings (e.g. `"2026-12-27 09:36:40"`) are interpreted as UTC.
 */
export function parseServerDate(value?: string | number | Date | null): Date | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "number") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const raw = String(value).trim();
  if (!raw) return null;

  // Date-only values represent a calendar date in IST (e.g. "2026-12-27")
  if (DATE_ONLY_RE.test(raw)) {
    const d = new Date(`${raw}T00:00:00+05:30`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Naive DB timestamp without timezone offset -> append Z (canonical UTC)
  if (NAIVE_SQL_TS_RE.test(raw)) {
    const normalized = `${raw.replace(" ", "T")}Z`;
    const d = new Date(normalized);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Returns today's calendar date (`YYYY-MM-DD`) in IST (`Asia/Kolkata`) — never UTC!
 * Prevents midnight–05:29 AM IST off-by-one-day bugs caused by `new Date().toISOString().slice(0, 10)`.
 */
export function todayDateIST(reference: Date = new Date(), timeZone: string = DEFAULT_IST_TIMEZONE): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(reference);
  } catch {
    // Fallback offset (+05:30)
    const istMs = reference.getTime() + 330 * 60_000;
    return new Date(istMs).toISOString().slice(0, 10);
  }
}

/**
 * Shift `todayDateIST()` by `offsetDays` (e.g. `-7` for 7 days ago, `+1` for tomorrow) in IST.
 */
export function offsetDateIST(offsetDays: number, reference: Date = new Date(), timeZone: string = DEFAULT_IST_TIMEZONE): string {
  const shifted = new Date(reference.getTime() + offsetDays * 86_400_000);
  return todayDateIST(shifted, timeZone);
}

/**
 * Returns current `YYYY-MM` month string in IST (`Asia/Kolkata`).
 */
export function currentMonthIST(reference: Date = new Date(), timeZone: string = DEFAULT_IST_TIMEZONE): string {
  return todayDateIST(reference, timeZone).slice(0, 7);
}

/**
 * Format date + time in IST (`27 Dec 2026, 03:06 pm`).
 */
export function formatDateTimeIST(
  value?: string | number | Date | null,
  options?: Intl.DateTimeFormatOptions & { fallback?: string; timeZone?: string; showTzSuffix?: boolean },
): string {
  const d = parseServerDate(value);
  if (!d) return options?.fallback ?? "—";
  const tz = options?.timeZone || DEFAULT_IST_TIMEZONE;
  const { fallback: _f, timeZone: _tz, showTzSuffix, ...intlOpts } = options ?? {};
  try {
    const formatted = new Intl.DateTimeFormat(DEFAULT_IST_LOCALE, {
      timeZone: tz,
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      ...intlOpts,
    }).format(d);
    return showTzSuffix ? `${formatted} IST` : formatted;
  } catch {
    return d.toLocaleString(DEFAULT_IST_LOCALE);
  }
}

/**
 * Format date only in IST (`27 Dec 2026`).
 */
export function formatDateIST(
  value?: string | number | Date | null,
  options?: Intl.DateTimeFormatOptions & { fallback?: string; timeZone?: string },
): string {
  const d = parseServerDate(value);
  if (!d) return options?.fallback ?? "—";
  const tz = options?.timeZone || DEFAULT_IST_TIMEZONE;
  const { fallback: _f, timeZone: _tz, ...intlOpts } = options ?? {};
  try {
    return new Intl.DateTimeFormat(DEFAULT_IST_LOCALE, {
      timeZone: tz,
      day: "2-digit",
      month: "short",
      year: "numeric",
      ...intlOpts,
    }).format(d);
  } catch {
    return d.toLocaleDateString(DEFAULT_IST_LOCALE);
  }
}

/**
 * Format time only in IST (`03:06 pm`).
 */
export function formatTimeIST(
  value?: string | number | Date | null,
  options?: Intl.DateTimeFormatOptions & { fallback?: string; timeZone?: string; showTzSuffix?: boolean },
): string {
  const d = parseServerDate(value);
  if (!d) return options?.fallback ?? "—";
  const tz = options?.timeZone || DEFAULT_IST_TIMEZONE;
  const { fallback: _f, timeZone: _tz, showTzSuffix, ...intlOpts } = options ?? {};
  try {
    const formatted = new Intl.DateTimeFormat(DEFAULT_IST_LOCALE, {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      ...intlOpts,
    }).format(d);
    return showTzSuffix ? `${formatted} IST` : formatted;
  } catch {
    return d.toLocaleTimeString(DEFAULT_IST_LOCALE);
  }
}

/**
 * Format relative elapsed time (`Just now`, `4m ago`, `2h ago`, or IST date if >= 24h).
 */
export function formatRelativeIST(value?: string | number | Date | null, fallback = "—"): string {
  const d = parseServerDate(value);
  if (!d) return fallback;
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 0) return formatDateTimeIST(d);
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return formatDateTimeIST(d);
}
