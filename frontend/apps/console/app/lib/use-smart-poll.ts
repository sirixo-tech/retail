"use client";

import { useEffect, useRef } from "react";

export interface UseSmartPollOptions {
  enabled?: boolean;
  immediate?: boolean;
  /** Maximum backoff delay in ms when consecutive polls fail (defaults to 60s). */
  maxIntervalMs?: number;
}

/**
 * Polls an async callback while automatically:
 * - Pausing when the browser tab is hidden (`document.visibilityState !== "visible"`)
 * - Firing one catch-up tick when the tab returns to visibility
 * - Preventing overlapping in-flight requests
 * - Applying exponential backoff + jitter on consecutive errors (throwing or returning `false`)
 * - Aborting the active request cleanly on unmount/re-bind
 */
export function useSmartPoll(
  callback: (signal: AbortSignal) => Promise<void | boolean> | void | boolean,
  intervalMs: number,
  options: UseSmartPollOptions = {},
): void {
  const { enabled = true, immediate = true, maxIntervalMs = 60_000 } = options;
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled) return;

    const baseInterval = Math.max(1000, intervalMs);
    const maxDelay = Math.max(baseInterval, maxIntervalMs);

    let cancelled = false;
    let inFlight = false;
    let consecutiveErrors = 0;
    let timer: number | null = null;
    let activeController: AbortController | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const nextDelay = () => {
      if (consecutiveErrors <= 0) return baseInterval;
      const exp = Math.min(maxDelay, baseInterval * Math.pow(2, Math.min(consecutiveErrors, 5)));
      const jitter = exp * (0.85 + Math.random() * 0.3);
      return Math.min(maxDelay, Math.round(jitter));
    };

    const scheduleNext = () => {
      if (cancelled) return;
      clearTimer();
      timer = window.setTimeout(() => {
        void run();
      }, nextDelay());
    };

    const run = async () => {
      if (cancelled || inFlight) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        scheduleNext();
        return;
      }

      clearTimer();
      inFlight = true;
      const controller = new AbortController();
      activeController = controller;
      let failed = false;

      try {
        const result = await callbackRef.current(controller.signal);
        if (result === false) {
          failed = true;
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          failed = true;
        }
      } finally {
        if (activeController === controller) {
          activeController = null;
        }
        inFlight = false;
        if (!cancelled) {
          consecutiveErrors = failed ? Math.min(consecutiveErrors + 1, 6) : 0;
          scheduleNext();
        }
      }
    };

    if (immediate) {
      void run();
    } else {
      scheduleNext();
    }

    const onVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        consecutiveErrors = 0;
        void run();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      activeController?.abort();
    };
  }, [enabled, immediate, intervalMs, maxIntervalMs]);
}
