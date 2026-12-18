"use client";

import { cn } from "@selfx/ui";

export function PoNextStepButton({
  label,
  variant = "primary",
  size = "card",
  disabled = false,
  onClick,
  className,
}: {
  label: string;
  variant?: "primary" | "soft" | "secondary";
  size?: "card" | "row";
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}) {
  const styles =
    variant === "primary"
      ? "border border-transparent bg-[#6D28D9] text-white shadow-[0_4px_12px_rgba(109,40,217,0.25)] hover:bg-[#5B21B6]"
      : variant === "soft"
        ? "border border-transparent bg-[#F1EAFE] text-[#5B21B6] hover:bg-[#E5D5FC] dark:bg-violet-950/60 dark:text-violet-200 dark:hover:bg-violet-900/70"
        : "border border-line bg-surface text-ink hover:bg-surface-muted dark:hover:bg-slate-800";

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center rounded-[12px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/40 disabled:cursor-not-allowed disabled:opacity-50",
        size === "card" ? "min-h-[42px] w-full px-4 py-2 text-[13.5px]" : "min-h-[40px] whitespace-nowrap px-4 py-2 text-[13px]",
        styles,
        className,
      )}
    >
      {label}
    </button>
  );
}
