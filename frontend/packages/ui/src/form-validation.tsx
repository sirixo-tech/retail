"use client";

import { AlertCircle } from "lucide-react";
import { notify } from "./toast";

export type FieldErrors = Record<string, string>;

/**
 * Renders a crisp inline validation error directly beneath a form field (A8 standard).
 */
export function FieldError({ message, id }: { message?: string | null; id?: string }) {
  if (!message) return null;
  return (
    <p
      id={id}
      role="alert"
      className="mt-1 flex items-center gap-1 text-[11.5px] font-medium text-rose-600 dark:text-rose-400"
    >
      <AlertCircle className="size-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

/**
 * Focuses the first invalid input/select/textarea by `name` or `id` attribute
 * and fires a unified top-right error toast (A8 standard).
 */
export function focusFirstInvalidField(errors: FieldErrors, toastFallback?: string): void {
  const keys = Object.keys(errors).filter((k) => Boolean(errors[k]));
  if (keys.length === 0) return;

  const firstKey = keys[0];
  const firstMsg = errors[firstKey] || toastFallback || "Please fill in all required fields.";
  notify.error(firstMsg);

  if (typeof document !== "undefined") {
    const el =
      document.querySelector<HTMLElement>(`[name="${CSS.escape(firstKey)}"]`) ??
      document.getElementById(firstKey) ??
      document.querySelector<HTMLElement>(`[data-field="${CSS.escape(firstKey)}"]`);
    if (el) {
      el.focus({ preventScroll: false });
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
}

/**
 * Maps Laravel 422 validation error responses (`{ error: { details: { field: [msg] } } }` or `{ errors: { field: [msg] } }`)
 * into a flat `FieldErrors` dictionary and fires a toast.
 */
export function mapServerValidationErrors(err: unknown, fallback = "Please review the highlighted fields."): FieldErrors {
  const out: FieldErrors = {};
  if (err && typeof err === "object") {
    const e = err as {
      error?: { message?: string; details?: Record<string, string[] | string> };
      errors?: Record<string, string[] | string>;
      message?: string;
    };
    const raw = e.error?.details ?? e.errors;
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        out[k] = Array.isArray(v) ? String(v[0] ?? "") : String(v ?? "");
      }
    }
    if (Object.keys(out).length > 0) {
      focusFirstInvalidField(out, e.error?.message || fallback);
    } else {
      notify.error(e.error?.message || e.message || fallback);
    }
  } else {
    notify.error(fallback);
  }
  return out;
}
