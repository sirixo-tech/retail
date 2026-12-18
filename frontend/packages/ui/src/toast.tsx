"use client";

import { AlertCircle, AlertTriangle, Check, Info, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { GlobalConfirmHost } from "./confirm-dialog";
import { fetchPlatformLocalization } from "./localization";

export type ToastTone = "ok" | "success" | "error" | "bad" | "warning" | "warn" | "info";

export type ToastItem = {
  id: string;
  message: string;
  tone?: ToastTone;
  createdAt: number;
  durationMs: number;
};

const MAX_STACK = 5;
const DEDUPE_WINDOW_MS = 350;

declare global {
  interface Window {
    __selfxGlobalToastHostCount?: number;
  }
}

/** Global notifier helper callable anywhere in client components (A8 unified toast system) */
export function notify(message: string, tone: ToastTone = "ok", durationMs = 4500) {
  const trimmed = typeof message === "string" ? message.trim() : "";
  if (!trimmed) return;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("selfx-notify", {
        detail: { message: trimmed, tone, durationMs },
      }),
    );
  }
}

notify.ok = (message: string, durationMs = 4500) => notify(message, "ok", durationMs);
notify.success = (message: string, durationMs = 4500) => notify(message, "ok", durationMs);
notify.error = (message: string, durationMs = 5500) => notify(message, "error", durationMs);
notify.bad = (message: string, durationMs = 5500) => notify(message, "error", durationMs);
notify.warn = (message: string, durationMs = 5000) => notify(message, "warning", durationMs);
notify.warning = (message: string, durationMs = 5000) => notify(message, "warning", durationMs);
notify.info = (message: string, durationMs = 4500) => notify(message, "info", durationMs);

function useToastEngine(isGlobalHost: boolean) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const lastFiredRef = useRef<{ key: string; at: number } | null>(null);

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushLocal = useCallback((message: string, tone: ToastTone = "ok", durationMs = 4500) => {
    const trimmed = message.trim();
    if (!trimmed) return "";

    const now = Date.now();
    const dedupeKey = `${tone}::${trimmed}`;
    if (lastFiredRef.current && lastFiredRef.current.key === dedupeKey && now - lastFiredRef.current.at < DEDUPE_WINDOW_MS) {
      return "";
    }
    lastFiredRef.current = { key: dedupeKey, at: now };

    const id = `${now}-${Math.random().toString(36).slice(2, 7)}`;
    const item: ToastItem = {
      id,
      message: trimmed,
      tone,
      createdAt: now,
      durationMs,
    };

    setToasts((prev) => {
      const next = [...prev, item];
      if (next.length > MAX_STACK) {
        const evicted = next.slice(0, next.length - MAX_STACK);
        for (const old of evicted) {
          const t = timersRef.current.get(old.id);
          if (t) {
            clearTimeout(t);
            timersRef.current.delete(old.id);
          }
        }
        return next.slice(-MAX_STACK);
      }
      return next;
    });

    if (durationMs > 0) {
      const handle = setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((current) => current.filter((t) => t.id !== id));
      }, durationMs);
      timersRef.current.set(id, handle);
    }
    return id;
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastTone = "ok", durationMs = 4500) => {
      if (!isGlobalHost && typeof window !== "undefined" && (window.__selfxGlobalToastHostCount ?? 0) > 0) {
        notify(message, tone, durationMs);
        return "";
      }
      return pushLocal(message, tone, durationMs);
    },
    [isGlobalHost, pushLocal],
  );

  useEffect(() => {
    if (isGlobalHost && typeof window !== "undefined") {
      window.__selfxGlobalToastHostCount = (window.__selfxGlobalToastHostCount ?? 0) + 1;
    }

    function handleNotify(event: Event) {
      // If a global host is mounted, local useToast() instances stay silent to prevent duplicate overlays.
      if (!isGlobalHost && typeof window !== "undefined" && (window.__selfxGlobalToastHostCount ?? 0) > 0) {
        return;
      }
      const custom = event as CustomEvent<{ message: string; tone?: ToastTone; durationMs?: number }>;
      if (custom.detail?.message) {
        pushLocal(custom.detail.message, custom.detail.tone ?? "ok", custom.detail.durationMs ?? 4500);
      }
    }

    window.addEventListener("selfx-notify", handleNotify);
    const timers = timersRef.current;
    return () => {
      window.removeEventListener("selfx-notify", handleNotify);
      if (isGlobalHost && typeof window !== "undefined") {
        window.__selfxGlobalToastHostCount = Math.max(0, (window.__selfxGlobalToastHostCount ?? 1) - 1);
      }
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, [isGlobalHost, pushLocal]);

  return { toasts, showToast, dismissToast };
}

export function useToast() {
  return useToastEngine(false);
}

/** Mount ONCE at each app's root layout so every route renders a single top-right notification stack & confirm modal host. */
export function GlobalToastHost() {
  const { toasts, dismissToast } = useToastEngine(true);

  useEffect(() => {
    void fetchPlatformLocalization("/api/v1", false);
  }, []);

  return (
    <>
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <GlobalConfirmHost />
    </>
  );
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed top-5 right-5 z-[9999] flex flex-col gap-2.5 max-w-[400px] w-full px-4 sm:px-0"
    >
      {toasts.map((toast) => {
        const isError = toast.tone === "error" || toast.tone === "bad";
        const isWarn = toast.tone === "warning" || toast.tone === "warn";
        const isInfo = toast.tone === "info";

        return (
          <div
            key={toast.id}
            role={isError ? "alert" : "status"}
            className={`pointer-events-auto relative flex items-center gap-3 overflow-hidden rounded-[14px] border bg-surface px-4 py-3.5 shadow-[0_12px_28px_-6px_rgba(0,0,0,0.14),0_8px_10px_-6px_rgba(0,0,0,0.06)] transition-all duration-200 animate-in fade-in slide-in-from-top-3 ${
              isError
                ? "border-rose-200 dark:border-rose-800/80"
                : isWarn
                  ? "border-amber-200 dark:border-amber-800/80"
                  : isInfo
                    ? "border-sky-200 dark:border-sky-800/80"
                    : "border-emerald-200/90 dark:border-emerald-800/80"
            }`}
          >
            <span
              className={`absolute inset-x-0 bottom-0 h-[3px] origin-left ${
                isError
                  ? "bg-rose-500"
                  : isWarn
                    ? "bg-amber-500"
                    : isInfo
                      ? "bg-sky-500"
                      : "bg-emerald-500"
              }`}
              style={{ animation: `selfx-toast-life ${toast.durationMs}ms linear forwards` }}
            />

            <div
              className={`flex size-6 shrink-0 items-center justify-center rounded-full border ${
                isError
                  ? "border-rose-300 bg-rose-50 text-rose-600 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                  : isWarn
                    ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : isInfo
                      ? "border-sky-300 bg-sky-50 text-sky-600 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                      : "border-emerald-300 bg-emerald-50 text-emerald-600 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
              }`}
            >
              {isError ? (
                <AlertCircle size={13} strokeWidth={2.5} />
              ) : isWarn ? (
                <AlertTriangle size={13} strokeWidth={2.5} />
              ) : isInfo ? (
                <Info size={13} strokeWidth={2.5} />
              ) : (
                <Check size={13} strokeWidth={2.5} />
              )}
            </div>

            <p className="flex-1 text-[13px] font-semibold text-ink leading-snug">
              {toast.message}
            </p>

            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="flex size-5 shrink-0 items-center justify-center rounded-full bg-ink/85 text-surface transition hover:bg-ink ml-1 cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X size={11} strokeWidth={2.5} />
            </button>
          </div>
        );
      })}
      <style>{`@keyframes selfx-toast-life { from { transform: scaleX(1); } to { transform: scaleX(0); } }`}</style>
    </div>
  );
}
