"use client";

import { ArrowLeft, Compass, Home, SearchX } from "lucide-react";
import type { ReactNode } from "react";
import { DEFAULT_BRAND_CONFIG } from "./brand";

export interface NotFoundQuickLink {
  label: string;
  description: string;
  href: string;
  icon?: ReactNode;
}

export interface NotFoundViewProps {
  portalLabel?: string;
  title?: string;
  description?: string;
  homeHref?: string;
  homeLabel?: string;
  quickLinks?: NotFoundQuickLink[];
  accent?: "orange" | "violet";
}

export function NotFoundView({
  portalLabel = DEFAULT_BRAND_CONFIG.app_name,
  title = "We couldn’t find that page",
  description = "The link may have moved, expired, or been mistyped. Use the shortcuts below to jump straight back into your workspace.",
  homeHref = "/",
  homeLabel = "Back to Dashboard",
  quickLinks = [],
  accent = "violet",
}: NotFoundViewProps) {
  return (
    <div
      data-accent={accent}
      className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-bg px-4 py-12 text-ink"
    >
      {/* Subtle token-backed ambient mesh */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-36 left-1/2 h-96 w-[38rem] -translate-x-1/2 rounded-full bg-accent/12 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 right-1/4 h-80 w-80 rounded-full bg-accent/8 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-2xl">
        <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-xl">
          {/* Top Accent Ribbon */}
          <div className="h-1.5 w-full bg-gradient-to-r from-accent via-accent-strong to-accent/60" />

          <div className="px-6 py-10 sm:px-10 sm:py-12 text-center">
            {/* Portal Pill */}
            <div className="inline-flex items-center gap-2 rounded-full border border-accent/25 bg-accent-soft px-3.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-strong">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
              <span>{portalLabel}</span>
            </div>

            {/* Hero 404 Emblem */}
            <div className="relative mx-auto mt-6 flex items-center justify-center">
              <span
                aria-hidden="true"
                className="select-none text-[104px] sm:text-[132px] font-extrabold leading-none tracking-tighter text-ink/[0.06] dark:text-ink/[0.08]"
              >
                404
              </span>
              <div className="absolute flex items-center justify-center">
                <div className="flex h-16 w-16 sm:h-20 sm:w-20 items-center justify-center rounded-2xl border border-accent/25 bg-accent-soft text-accent shadow-md">
                  <SearchX className="h-8 w-8 sm:h-10 sm:w-10" strokeWidth={1.8} />
                </div>
              </div>
            </div>

            {/* Copy */}
            <div className="mt-4 space-y-2.5">
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-accent">
                Error 404 · Page Not Found
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                {title}
              </h1>
              <p className="mx-auto max-w-md text-sm leading-relaxed text-muted">
                {description}
              </p>
            </div>

            {/* Primary & Secondary Actions */}
            <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-2.5">
              <a
                href={homeHref}
                className="inline-flex h-9 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-transparent bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
              >
                <Home className="h-4 w-4" />
                <span>{homeLabel}</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== "undefined" && window.history.length > 1) {
                    window.history.back();
                  } else if (typeof window !== "undefined") {
                    window.location.href = homeHref;
                  }
                }}
                className="inline-flex h-9 w-full sm:w-auto cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
              >
                <ArrowLeft className="h-4 w-4 text-muted" />
                <span>Go Back</span>
              </button>
            </div>

            {/* Optional Quick Shortcuts */}
            {quickLinks.length > 0 ? (
              <div className="mt-9 border-t border-line/80 pt-7 text-left">
                <p className="mb-3.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
                  <Compass className="h-3.5 w-3.5 text-accent" />
                  <span>Quick Destinations</span>
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {quickLinks.map((link) => (
                    <a
                      key={link.href}
                      href={link.href}
                      className="group flex flex-col gap-1 rounded-2xl border border-line bg-bg/60 p-3.5 transition hover:border-accent/40 hover:bg-accent-soft/40"
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold text-ink group-hover:text-accent-strong">
                        {link.icon ? <span className="text-accent">{link.icon}</span> : null}
                        <span className="truncate">{link.label}</span>
                      </div>
                      <p className="text-[11px] leading-snug text-muted line-clamp-2">
                        {link.description}
                      </p>
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
