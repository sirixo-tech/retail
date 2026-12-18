"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";

export interface ErrorStateBannerProps {
  title?: string;
  message: string;
  code?: string;
  requestId?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}

export function ErrorStateBanner({
  title = "Something went wrong",
  message,
  code,
  requestId,
  onRetry,
  retrying = false,
  className = "",
}: ErrorStateBannerProps) {
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3.5 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200 ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-rose-400" />
        <div className="min-w-0 space-y-0.5">
          <p className="text-[13px] font-semibold">{title}</p>
          <p className="text-[12.5px] opacity-90 break-words">{message}</p>
          {(code || requestId) && (
            <p className="pt-0.5 font-mono text-[11px] opacity-75">
              {code ? `Code: ${code}` : ""}
              {code && requestId ? " · " : ""}
              {requestId ? `Request ID: ${requestId}` : ""}
            </p>
          )}
        </div>
      </div>

      {onRetry ? (
        <button
          type="button"
          disabled={retrying}
          onClick={onRetry}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200 dark:hover:bg-rose-900/70 cursor-pointer"
        >
          <RefreshCw className={`size-3.5 ${retrying ? "animate-spin" : ""}`} />
          <span>{retrying ? "Retrying..." : "Retry"}</span>
        </button>
      ) : null}
    </div>
  );
}
