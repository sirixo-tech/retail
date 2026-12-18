"use client";

import { HelpCircle, Info } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "./cn";

export interface InfoTooltipProps {
  /** Short, clear explanation shown on hover / keyboard focus */
  content: ReactNode;
  /** Optional bold heading inside the tooltip */
  title?: string;
  /** Visual trigger icon style: subtle info (i) or help (?) */
  variant?: "info" | "help";
  /** Preferred placement relative to the trigger */
  side?: "top" | "bottom";
  /** Optional custom trigger element instead of the small icon */
  children?: ReactNode;
  className?: string;
}

/**
 * Industry-standard, accessible hover + keyboard-focus tooltip for explaining
 * retail/ERP fields (Product Unit, Sale Unit, Purchase Unit, MRP, HSN, GST, etc.)
 * and action buttons without cluttering the UI.
 */
export function InfoTooltip({
  content,
  title,
  variant = "info",
  side = "top",
  children,
  className,
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const Icon = variant === "help" ? HelpCircle : Info;

  return (
    <span
      className={cn("relative inline-flex items-center align-middle", className)}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {children ? (
        <span
          tabIndex={0}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          className="inline-flex items-center"
        >
          {children}
        </span>
      ) : (
        <button
          type="button"
          tabIndex={0}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          aria-label={title ? `Info: ${title}` : "More information"}
          className="ml-1 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-faint transition hover:bg-surface-muted hover:text-accent focus:outline-none focus:ring-2 focus:ring-accent/30 cursor-help"
        >
          <Icon size={12.5} strokeWidth={2.1} />
        </button>
      )}

      {open ? (
        <span
          role="tooltip"
          className={cn(
            "pointer-events-none absolute left-1/2 z-[80] w-64 -translate-x-1/2 rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2.5 text-left text-[11.5px] font-normal leading-relaxed text-slate-100 shadow-xl dark:border-slate-700 dark:bg-slate-800",
            side === "top" ? "bottom-full mb-2" : "top-full mt-2",
          )}
        >
          {title ? (
            <span className="mb-0.5 block text-[11.5px] font-semibold text-white">
              {title}
            </span>
          ) : null}
          <span className="block text-slate-200">{content}</span>
          <span
            aria-hidden="true"
            className={cn(
              "absolute left-1/2 size-2 -translate-x-1/2 rotate-45 border-slate-700/80 bg-slate-900 dark:border-slate-700 dark:bg-slate-800",
              side === "top"
                ? "-bottom-1 border-b border-r"
                : "-top-1 border-l border-t",
            )}
          />
        </span>
      ) : null}
    </span>
  );
}
