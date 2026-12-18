"use client";

import { cn } from "@selfx/ui";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type IconActionTone =
  | "sky"
  | "emerald"
  | "indigo"
  | "accent"
  | "amber"
  | "rose"
  | "neutral";

const TONE_CLASS: Record<IconActionTone, string> = {
  sky: "border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/75",
  emerald:
    "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/75",
  indigo:
    "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/75",
  accent:
    "border-accent/30 bg-accent-soft text-accent hover:bg-accent/15 dark:border-accent/40 dark:bg-accent-soft/40 dark:hover:bg-accent/25",
  amber:
    "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/75",
  rose: "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/75",
  neutral:
    "border-line bg-surface text-muted hover:border-accent/40 hover:bg-surface-muted hover:text-ink",
};

export interface IconActionButtonProps {
  label: string;
  icon: ReactNode;
  tone?: IconActionTone;
  href?: string;
  external?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}

/**
 * Crisp size-8 color-tinted square icon button with a dark portal hover tooltip
 * (never clipped by table overflow containers) matching the Console inventory
 * table & card action standard.
 */
export function IconActionButton({
  label,
  icon,
  tone = "neutral",
  href,
  external = false,
  onClick,
  disabled = false,
  className,
}: IconActionButtonProps) {
  const triggerRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placement: "top" | "bottom" }>({
    top: 0,
    left: 0,
    placement: "top",
  });

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const placement: "top" | "bottom" = rect.top < 44 ? "bottom" : "top";
    const centerX = rect.left + rect.width / 2;
    const clampedX = Math.max(60, Math.min(window.innerWidth - 60, centerX));
    setCoords({
      top: placement === "top" ? rect.top - 8 : rect.bottom + 8,
      left: clampedX,
      placement,
    });
  }, []);

  const show = useCallback(() => {
    if (disabled) return;
    updatePosition();
    setOpen(true);
  }, [disabled, updatePosition]);

  const hide = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onScroll = () => setOpen(false);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  const baseCls = cn(
    "inline-flex size-8 shrink-0 items-center justify-center rounded-lg border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40",
    disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer",
    TONE_CLASS[tone],
    className,
  );

  const tooltip =
    open && typeof document !== "undefined"
      ? createPortal(
          <span
            role="tooltip"
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              transform:
                coords.placement === "top" ? "translate(-50%, -100%)" : "translate(-50%, 0)",
            }}
            className="pointer-events-none z-[120] whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1 text-[11.5px] font-semibold leading-tight text-white shadow-lg dark:border dark:border-slate-700 dark:bg-slate-800"
          >
            {label}
            <span
              aria-hidden="true"
              className={cn(
                "absolute left-1/2 size-1.5 -translate-x-1/2 rotate-45 bg-slate-900 dark:bg-slate-800",
                coords.placement === "top"
                  ? "-bottom-[3px] dark:border-b dark:border-r dark:border-slate-700"
                  : "-top-[3px] dark:border-l dark:border-t dark:border-slate-700",
              )}
            />
          </span>,
          document.body,
        )
      : null;

  if (href && !disabled) {
    if (external) {
      return (
        <>
          <a
            ref={(node) => {
              triggerRef.current = node;
            }}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={label}
            onMouseEnter={show}
            onMouseLeave={hide}
            onFocus={show}
            onBlur={hide}
            onClick={hide}
            className={baseCls}
          >
            {icon}
          </a>
          {tooltip}
        </>
      );
    }

    return (
      <>
        <Link
          ref={(node) => {
            triggerRef.current = node;
          }}
          href={href}
          aria-label={label}
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
          onClick={hide}
          className={baseCls}
        >
          {icon}
        </Link>
        {tooltip}
      </>
    );
  }

  return (
    <>
      <button
        ref={(node) => {
          triggerRef.current = node;
        }}
        type="button"
        aria-label={label}
        disabled={disabled}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => {
          e.stopPropagation();
          hide();
          onClick?.();
        }}
        className={baseCls}
      >
        {icon}
      </button>
      {tooltip}
    </>
  );
}
