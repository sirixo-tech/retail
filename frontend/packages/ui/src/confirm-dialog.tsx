"use client";

import { AlertTriangle, MessageSquare } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Modal } from "./modal";

export type ConfirmDialogOptions = {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "warning" | "primary";
};

export type PromptDialogOptions = {
  title?: string;
  message: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  required?: boolean;
};

type PendingDialog =
  | ({ kind: "confirm" } & ConfirmDialogOptions & { resolve: (confirmed: boolean) => void })
  | ({ kind: "prompt" } & PromptDialogOptions & { resolve: (value: string | null) => void });

const CONFIRM_EVENT = "selfx-confirm-dialog";

/**
 * Accessible, themed replacement for browser-native `window.confirm()`.
 * Works anywhere inside Console and Admin (mounted automatically by `GlobalToastHost`).
 */
export function confirmAction(input: string | ConfirmDialogOptions): Promise<boolean> {
  const options: ConfirmDialogOptions =
    typeof input === "string"
      ? { title: "Please confirm", message: input, confirmLabel: "Confirm", cancelLabel: "Cancel", tone: "danger" }
      : {
          title: input.title ?? "Please confirm",
          message: input.message,
          confirmLabel: input.confirmLabel ?? "Confirm",
          cancelLabel: input.cancelLabel ?? "Cancel",
          tone: input.tone ?? "danger",
        };

  if (typeof window === "undefined") {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    const handled = window.dispatchEvent(
      new CustomEvent<PendingDialog>(CONFIRM_EVENT, {
        cancelable: true,
        detail: { kind: "confirm", ...options, resolve },
      }),
    );
    if (handled) {
      resolve(false);
    }
  });
}

/**
 * Accessible, themed replacement for browser-native `window.prompt()`.
 * Returns `null` when cancelled, or the entered string when confirmed.
 */
export function promptAction(input: string | PromptDialogOptions): Promise<string | null> {
  const options: PromptDialogOptions =
    typeof input === "string"
      ? { title: "Enter details", message: input, confirmLabel: "Submit", cancelLabel: "Cancel", required: false }
      : {
          title: input.title ?? "Enter details",
          message: input.message,
          placeholder: input.placeholder ?? "",
          defaultValue: input.defaultValue ?? "",
          confirmLabel: input.confirmLabel ?? "Submit",
          cancelLabel: input.cancelLabel ?? "Cancel",
          required: input.required ?? false,
        };

  if (typeof window === "undefined") {
    return Promise.resolve(null);
  }

  return new Promise<string | null>((resolve) => {
    const handled = window.dispatchEvent(
      new CustomEvent<PendingDialog>(CONFIRM_EVENT, {
        cancelable: true,
        detail: { kind: "prompt", ...options, resolve },
      }),
    );
    if (handled) {
      resolve(null);
    }
  });
}

export function useConfirmDialog() {
  return confirmAction;
}

export function ConfirmDialog({
  open,
  title = "Please confirm",
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "danger",
  onConfirm,
  onCancel,
}: ConfirmDialogOptions & {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const confirmClasses =
    tone === "danger"
      ? "bg-rose-600 text-white hover:bg-rose-700"
      : tone === "warning"
        ? "bg-amber-600 text-white hover:bg-amber-700"
        : "bg-accent text-white hover:opacity-95";

  return (
    <Modal open={open} onClose={onCancel} title={title} size="sm">
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
              tone === "danger"
                ? "border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/50 dark:text-rose-400"
                : tone === "warning"
                  ? "border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-900/50 dark:bg-amber-950/50 dark:text-amber-400"
                  : "border-accent/25 bg-accent-soft text-accent"
            }`}
          >
            <AlertTriangle size={18} />
          </div>
          <p className="text-[13.5px] leading-relaxed text-ink whitespace-pre-line">{message}</p>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-line bg-surface px-4 py-2 text-[13px] font-semibold text-ink transition hover:bg-surface-2 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            autoFocus
            className={`rounded-xl px-4 py-2 text-[13px] font-semibold shadow-sm transition cursor-pointer ${confirmClasses}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Mounted automatically inside `GlobalToastHost` at each app root. */
export function GlobalConfirmHost() {
  const [queue, setQueue] = useState<PendingDialog[]>([]);
  const [promptInput, setPromptInput] = useState("");

  useEffect(() => {
    function handleRequest(event: Event) {
      const custom = event as CustomEvent<PendingDialog>;
      if (!custom.detail || typeof custom.detail.resolve !== "function") return;
      event.preventDefault();
      setQueue((prev) => [...prev, custom.detail]);
    }
    window.addEventListener(CONFIRM_EVENT, handleRequest);
    return () => window.removeEventListener(CONFIRM_EVENT, handleRequest);
  }, []);

  const current = queue[0] ?? null;

  useEffect(() => {
    if (current?.kind === "prompt") {
      setPromptInput(current.defaultValue ?? "");
    }
  }, [current]);

  const finishConfirm = useCallback((accepted: boolean) => {
    setQueue((prev) => {
      const [head, ...rest] = prev;
      if (head && head.kind === "confirm") head.resolve(accepted);
      return rest;
    });
  }, []);

  const finishPrompt = useCallback((value: string | null) => {
    setQueue((prev) => {
      const [head, ...rest] = prev;
      if (head && head.kind === "prompt") head.resolve(value);
      return rest;
    });
  }, []);

  if (!current) return null;

  if (current.kind === "prompt") {
    const canSubmit = !current.required || promptInput.trim().length > 0;
    return (
      <Modal open onClose={() => finishPrompt(null)} title={current.title ?? "Enter details"} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSubmit) return;
            finishPrompt(promptInput);
          }}
          className="space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
              <MessageSquare size={17} />
            </div>
            <p className="text-[13.5px] leading-relaxed text-ink">{current.message}</p>
          </div>
          <input
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={current.placeholder ?? ""}
            autoFocus
            className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[13.5px] text-ink outline-none focus:border-accent"
          />
          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => finishPrompt(null)}
              className="rounded-xl border border-line bg-surface px-4 py-2 text-[13px] font-semibold text-ink transition hover:bg-surface-2 cursor-pointer"
            >
              {current.cancelLabel ?? "Cancel"}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="rounded-xl bg-accent px-4 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {current.confirmLabel ?? "Submit"}
            </button>
          </div>
        </form>
      </Modal>
    );
  }

  return (
    <ConfirmDialog
      open
      title={current.title}
      message={current.message}
      confirmLabel={current.confirmLabel}
      cancelLabel={current.cancelLabel}
      tone={current.tone}
      onConfirm={() => finishConfirm(true)}
      onCancel={() => finishConfirm(false)}
    />
  );
}
