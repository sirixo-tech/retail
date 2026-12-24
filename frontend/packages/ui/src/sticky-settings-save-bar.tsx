"use client";

import { CheckCircle2, Loader2, RotateCcw, Save } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "./cn";
import { useUnsavedChanges } from "./unsaved-changes";

export interface StickySettingsSaveBarProps {
  /** Optional heading shown on the left side of the bar (e.g., "Store Settings"). */
  title?: ReactNode;
  /** Optional icon displayed inside a tinted accent tile on the left. */
  icon?: ReactNode;
  /** Optional badge rendered beside the title. */
  badge?: ReactNode;
  /** Whether a save request is currently in flight. */
  saving?: boolean;
  /** Tracks dirty state for indicator styling, Discard visibility, and unsaved navigation guard. */
  isDirty?: boolean;
  /** Label shown when `isDirty` is true. */
  dirtyLabel?: string;
  /** Label shown when `isDirty` is false or omitted. */
  cleanLabel?: string;
  /** Label shown while `saving` is true. */
  savingLabel?: string;
  /** Primary save button label. */
  saveLabel?: string;
  /** Secondary discard button label (shown when `onDiscard` is provided). */
  discardLabel?: string;
  /** HTML form id to submit when clicking Save or pressing Cmd/Ctrl+S. */
  formId?: string;
  /** Click / shortcut save handler (used when `formId` is not set, or alongside it). */
  onSave?: () => void;
  /** Optional handler to discard unsaved edits. */
  onDiscard?: () => void;
  /** Disables the save button and Cmd/Ctrl+S trigger. */
  disabled?: boolean;
  /** Wires Cmd+S / Ctrl+S keyboard shortcut to save. Defaults to true. */
  enableShortcut?: boolean;
  /**
   * When provided, automatically registers `useUnsavedChanges(Boolean(isDirty), unsavedGuardLabel)`
   * so navigating away while dirty prompts the Leave Without Saving modal.
   */
  unsavedGuardLabel?: string;
  /** Optional extra actions rendered before the Save button. */
  extraActions?: ReactNode;
  className?: string;
}

function UnsavedGuardBridge({ active, label }: { active: boolean; label: string }) {
  useUnsavedChanges(active, label);
  return null;
}

export function StickySettingsSaveBar({
  title,
  icon,
  badge,
  saving = false,
  isDirty,
  dirtyLabel = "You have unsaved changes",
  cleanLabel = "All changes saved",
  savingLabel = "Saving changes...",
  saveLabel = "Save Settings",
  discardLabel = "Discard",
  formId,
  onSave,
  onDiscard,
  disabled = false,
  enableShortcut = true,
  unsavedGuardLabel,
  extraActions,
  className,
}: StickySettingsSaveBarProps) {
  const latestRef = useRef({ onSave, formId, disabled, saving });
  latestRef.current = { onSave, formId, disabled, saving };

  useEffect(() => {
    if (!enableShortcut) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        const { onSave: saveFn, formId: targetFormId, disabled: isDisabled, saving: isSaving } = latestRef.current;
        if (isDisabled || isSaving) return;
        if (saveFn) {
          saveFn();
          return;
        }
        if (targetFormId) {
          const formEl = document.getElementById(targetFormId) as HTMLFormElement | null;
          if (formEl) {
            if (typeof formEl.requestSubmit === "function") {
              formEl.requestSubmit();
            } else {
              formEl.submit();
            }
          }
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enableShortcut]);

  const showDiscard = Boolean(onDiscard) && (isDirty === undefined || isDirty);
  const isDisabled = Boolean(disabled || saving);

  return (
    <>
      {unsavedGuardLabel ? (
        <UnsavedGuardBridge active={Boolean(isDirty)} label={unsavedGuardLabel} />
      ) : null}

      <div
        className={cn(
          "sticky bottom-4 z-20 mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface/95 px-5 py-3.5 shadow-lg backdrop-blur-md",
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          {icon ? (
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
              {icon}
            </span>
          ) : null}

          <div className="min-w-0">
            {title || badge ? (
              <div className="flex flex-wrap items-center gap-2">
                {title ? <div className="text-[13.5px] font-semibold text-ink">{title}</div> : null}
                {badge ? <span className="shrink-0">{badge}</span> : null}
              </div>
            ) : null}

            <div
              className={cn(
                "flex items-center gap-1.5 text-[12px] font-medium",
                saving
                  ? "text-muted"
                  : isDirty
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400",
              )}
            >
              {saving ? (
                <Loader2 size={13} className="shrink-0 animate-spin" />
              ) : isDirty ? (
                <span className="size-2 shrink-0 rounded-full bg-amber-500" />
              ) : (
                <CheckCircle2 size={13} className="shrink-0" />
              )}
              <span>{saving ? savingLabel : isDirty ? dirtyLabel : cleanLabel}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {enableShortcut ? (
            <span className="hidden text-[12px] text-muted sm:inline">⌘S to save</span>
          ) : null}

          {extraActions}

          {showDiscard ? (
            <button
              type="button"
              onClick={onDiscard}
              disabled={saving}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink transition hover:bg-surface-muted disabled:pointer-events-none disabled:opacity-50"
            >
              <RotateCcw size={14} />
              <span>{discardLabel}</span>
            </button>
          ) : null}

          <button
            type={formId ? "submit" : "button"}
            form={formId}
            onClick={formId ? undefined : onSave}
            disabled={isDisabled}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-50"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            <span>{saving ? "Saving..." : saveLabel}</span>
          </button>
        </div>
      </div>
    </>
  );
}
