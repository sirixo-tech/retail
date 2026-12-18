"use client";

import { cn } from "@selfx/ui";
import { TONE_CLASSES, type PoStatusTone } from "./po-status";

export function PoStatusPill({
  label,
  tone,
  className,
}: {
  label: string;
  tone: PoStatusTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-semibold leading-none",
        TONE_CLASSES[tone],
        className,
      )}
    >
      {label}
    </span>
  );
}
