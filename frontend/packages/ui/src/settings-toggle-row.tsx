"use client";

import * as React from "react";
import { cn } from "./cn";

export interface SettingsToggleRowProps {
  /** Primary option title shown on the left. */
  title: React.ReactNode;
  /** Concise plain-English explanation shown directly under the title. */
  description?: React.ReactNode;
  /** Controlled switch state. */
  checked: boolean;
  /** Change handler called with the next boolean state. */
  onChange: (checked: boolean) => void;
  /** Optional disabled state. */
  disabled?: boolean;
  /** Optional compact badge/tag displayed inline beside the title. */
  badge?: React.ReactNode;
  /** Optional accessible id for labels/tests. */
  id?: string;
  /** Optional compact density for modal/drawer settings lists. */
  compact?: boolean;
  /** Optional extra classes on the outer row container. */
  className?: string;
}

/**
 * Standard full-width settings toggle row (UI/UX Requirement A):
 * Title + short description on the left, accessible on/off switch on the right.
 * Strictly uses semantic theme tokens (zero raw hex colors).
 */
export function SettingsToggleRow({
  title,
  description,
  checked,
  onChange,
  disabled = false,
  badge,
  id,
  compact = false,
  className,
}: SettingsToggleRowProps) {
  const generatedId = React.useId();
  const switchId = id ?? generatedId;

  return (
    <div
      className={cn(
        "flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-surface transition-colors",
        compact ? "px-3.5 py-2.5" : "px-4 py-3.5",
        disabled ? "opacity-60" : "hover:border-line-strong",
        className,
      )}
    >
      <label
        htmlFor={switchId}
        className={cn(
          "min-w-0 flex-1 select-none",
          disabled ? "cursor-not-allowed" : "cursor-pointer",
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-ink">{title}</span>
          {badge}
        </div>
        {description ? (
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>
        ) : null}
      </label>

      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => {
          if (!disabled) onChange(!checked);
        }}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
          disabled ? "cursor-not-allowed" : "cursor-pointer",
          checked
            ? "border-accent bg-accent"
            : "border-line-strong bg-surface-muted",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none inline-block h-4.5 w-4.5 rounded-full bg-surface shadow-sm transition-transform",
            checked ? "translate-x-5" : "translate-x-0.5",
          )}
        />
      </button>
    </div>
  );
}
