"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "./cn";

export type ModalTone = "brand" | "info" | "success" | "warning" | "danger";
export type ModalVariant = "gradient" | "plain";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  headerAction?: ReactNode;
  headerBadge?: ReactNode;
  tone?: ModalTone;
  variant?: ModalVariant;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl" | "full";
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showCloseButton?: boolean;
  closeLabel?: string;
  ariaLabel?: string;
  className?: string;
  bodyClassName?: string;
}

const SIZE_CLASSES: Record<NonNullable<ModalProps["size"]>, string> = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
  full: "max-w-6xl",
};

const GRADIENT_TONE_CLASSES: Record<ModalTone, string> = {
  brand: "bg-gradient-to-r from-accent via-accent to-accent-strong text-accent-ink",
  info: "bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600 text-white",
  success: "bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-500 text-white",
  warning: "bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-white",
  danger: "bg-gradient-to-r from-rose-600 via-red-600 to-rose-500 text-white",
};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

/**
 * Canonical accessible modal dialog primitive for SelfX Web portals.
 * Enforces role="dialog", aria-modal="true", Escape-to-close, Tab focus trap,
 * automatic focus restoration, and the signature POS colored-gradient header.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  eyebrow,
  icon,
  headerAction,
  headerBadge,
  tone = "brand",
  variant = "gradient",
  children,
  footer,
  size = "md",
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  closeLabel = "Close dialog",
  ariaLabel,
  className,
  bodyClassName,
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = window.requestAnimationFrame(() => {
      const container = dialogRef.current;
      if (!container) return;
      const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      const target = focusables[0] ?? container;
      target.focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && closeOnEscape) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key === "Tab") {
        const container = dialogRef.current;
        if (!container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);

        if (focusables.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }

        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.cancelAnimationFrame(focusTimer);
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      if (previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, [open, closeOnEscape]);

  if (!open) return null;

  const hasHeader = Boolean(
    title || description || eyebrow || icon || headerAction || headerBadge || showCloseButton,
  );
  const isGradient = variant === "gradient";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        aria-label={!title ? ariaLabel || "Dialog" : undefined}
        tabIndex={-1}
        className={cn(
          "flex max-h-[90vh] w-full flex-col overflow-hidden rounded-3xl border border-line/80 bg-surface text-ink shadow-2xl outline-none",
          SIZE_CLASSES[size],
          className,
        )}
      >
        {hasHeader ? (
          isGradient ? (
            <div
              className={cn(
                "flex items-center justify-between gap-3 px-5 py-4",
                GRADIENT_TONE_CLASSES[tone],
              )}
            >
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                {icon ? (
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/15 text-white backdrop-blur-xs">
                    {icon}
                  </div>
                ) : null}
                <div className="min-w-0 flex-1">
                  {eyebrow ? (
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/80">
                      {eyebrow}
                    </p>
                  ) : null}
                  {title || headerBadge ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {title ? (
                        <h2
                          id={titleId}
                          className="text-[17px] font-bold leading-tight tracking-tight text-white"
                        >
                          {title}
                        </h2>
                      ) : null}
                      {headerBadge ? <span className="shrink-0">{headerBadge}</span> : null}
                    </div>
                  ) : null}
                  {description ? (
                    <p id={descriptionId} className="mt-0.5 text-[12px] leading-snug text-white/85">
                      {description}
                    </p>
                  ) : null}
                </div>
              </div>

              {headerAction || showCloseButton ? (
                <div className="flex shrink-0 items-center gap-2">
                  {headerAction}
                  {showCloseButton ? (
                    <button
                      type="button"
                      onClick={onClose}
                      aria-label={closeLabel}
                      title={closeLabel}
                      className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {icon ? (
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted text-accent">
                    {icon}
                  </div>
                ) : null}
                <div className="min-w-0 flex-1">
                  {eyebrow ? (
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
                      {eyebrow}
                    </p>
                  ) : null}
                  {title || headerBadge ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {title ? (
                        <h2 id={titleId} className="text-base font-semibold tracking-tight text-ink">
                          {title}
                        </h2>
                      ) : null}
                      {headerBadge ? <span className="shrink-0">{headerBadge}</span> : null}
                    </div>
                  ) : null}
                  {description ? (
                    <p id={descriptionId} className="mt-1 text-xs leading-relaxed text-muted">
                      {description}
                    </p>
                  ) : null}
                </div>
              </div>
              {headerAction || showCloseButton ? (
                <div className="flex shrink-0 items-center gap-2">
                  {headerAction}
                  {showCloseButton ? (
                    <button
                      type="button"
                      onClick={onClose}
                      aria-label={closeLabel}
                      title={closeLabel}
                      className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        ) : null}

        <div className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-4", bodyClassName)}>
          {children}
        </div>

        {footer ? (
          <div className="flex items-center justify-end gap-2.5 border-t border-line bg-surface-muted/40 px-5 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
