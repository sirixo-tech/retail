"use client";

import { AlertTriangle, Home, RefreshCw, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { DEFAULT_BRAND_CONFIG } from "./brand";

export interface ErrorViewProps {
  portalLabel?: string;
  title?: string;
  description?: string;
  errorDigest?: string;
  onRetry?: () => void;
  retryLabel?: string;
  homeHref?: string;
  homeLabel?: string;
  accent?: "orange" | "violet";
  compact?: boolean;
}

export function ErrorView({
  portalLabel = DEFAULT_BRAND_CONFIG.app_name,
  title = "Something went wrong",
  description = "An unexpected error occurred while rendering this view. Try again or return to the main dashboard.",
  errorDigest,
  onRetry,
  retryLabel = "Try Again",
  homeHref = "/",
  homeLabel = "Back to Home",
  accent = "violet",
  compact = false,
}: ErrorViewProps) {
  return (
    <div
      data-accent={accent}
      role="alert"
      className={
        compact
          ? "flex w-full items-center justify-center rounded-2xl border border-line bg-surface p-6 text-ink"
          : "relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-bg px-4 py-12 text-ink"
      }
    >
      {!compact ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-36 left-1/2 h-96 w-[38rem] -translate-x-1/2 rounded-full bg-danger/10 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-40 right-1/4 h-80 w-80 rounded-full bg-accent/8 blur-3xl"
          />
        </>
      ) : null}

      <div className={compact ? "w-full max-w-lg text-center" : "relative z-10 w-full max-w-xl"}>
        <div
          className={
            compact
              ? ""
              : "overflow-hidden rounded-3xl border border-line bg-surface shadow-xl"
          }
        >
          {!compact ? (
            <div className="h-1.5 w-full bg-gradient-to-r from-danger via-accent to-accent-strong" />
          ) : null}

          <div className={compact ? "space-y-4" : "px-6 py-10 sm:px-10 sm:py-12 text-center"}>
            <div className="inline-flex items-center gap-2 rounded-full border border-danger/25 bg-danger-soft px-3.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-danger">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-danger" />
              <span>{portalLabel}</span>
            </div>

            <div className="mx-auto mt-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-danger/25 bg-danger-soft text-danger shadow-sm">
              <AlertTriangle className="h-8 w-8" strokeWidth={1.8} />
            </div>

            <div className="mt-5 space-y-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-ink">
                {title}
              </h1>
              <p className="mx-auto max-w-md text-sm leading-relaxed text-muted">
                {description}
              </p>
              {errorDigest ? (
                <p className="pt-1 font-mono text-[11px] text-faint">
                  Reference ID: {errorDigest}
                </p>
              ) : null}
            </div>

            <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-2.5">
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex h-10 w-full sm:w-auto cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-transparent bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>{retryLabel}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== "undefined") {
                    window.location.reload();
                  }
                }}
                className="inline-flex h-10 w-full sm:w-auto cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
              >
                <RotateCcw className="h-4 w-4 text-muted" />
                <span>Reload Page</span>
              </button>
              {homeHref ? (
                <a
                  href={homeHref}
                  className="inline-flex h-10 w-full sm:w-auto cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-muted transition hover:bg-surface-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
                >
                  <Home className="h-4 w-4" />
                  <span>{homeLabel}</span>
                </a>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface ErrorBoundaryProps {
  children: ReactNode;
  portalLabel?: string;
  title?: string;
  description?: string;
  homeHref?: string;
  homeLabel?: string;
  accent?: "orange" | "violet";
  compact?: boolean;
  fallback?: ReactNode | ((args: { error: Error; reset: () => void }) => ReactNode);
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error) {
      if (typeof this.props.fallback === "function") {
        return this.props.fallback({ error, reset: this.reset });
      }
      if (this.props.fallback) {
        return this.props.fallback;
      }
      return (
        <ErrorView
          portalLabel={this.props.portalLabel}
          title={this.props.title}
          description={this.props.description}
          homeHref={this.props.homeHref}
          homeLabel={this.props.homeLabel}
          accent={this.props.accent}
          compact={this.props.compact ?? true}
          onRetry={this.reset}
        />
      );
    }
    return this.props.children;
  }
}
