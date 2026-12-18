"use client";

import type { ReactNode } from "react";
import { cn } from "./cn";

export interface HeaderKpiChip {
  label: string;
  value?: string | number;
  icon?: ReactNode;
  tone?: "neutral" | "ok" | "warn" | "danger" | "info" | "accent";
}

const TONE_CLASSES: Record<NonNullable<HeaderKpiChip["tone"]>, string> = {
  neutral: "border-line bg-surface text-ink",
  ok: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200",
  warn: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200",
  danger: "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200",
  info: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-200",
  accent: "border-accent/30 bg-accent-soft text-accent",
};

/**
 * Compact inline header KPI chips (matches Image 5).
 * Placed directly beneath page description instead of large KPI stat cards.
 */
export function HeaderKpiChips({
  chips,
  className,
}: {
  chips: HeaderKpiChip[];
  className?: string;
}) {
  if (!chips.length) return null;
  return (
    <div className={cn("mt-2.5 flex flex-wrap items-center gap-2", className)}>
      {chips.map((chip, idx) => (
        <span
          key={`${chip.label}-${idx}`}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium leading-4",
            TONE_CLASSES[chip.tone ?? "neutral"]
          )}
        >
          {chip.icon && <span className="shrink-0 opacity-80">{chip.icon}</span>}
          {chip.value !== undefined && <span className="font-semibold">{chip.value}</span>}
          <span>{chip.label}</span>
        </span>
      ))}
    </div>
  );
}
