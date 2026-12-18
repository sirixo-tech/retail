"use client";

import type { ReactNode } from "react";
import { ChevronDown, ChevronUp, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { cn } from "./cn";

export function FilterPanel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-line bg-surface p-3.5 sm:p-4 shadow-xs space-y-3",
        className,
      )}
    >
      {children}
    </section>
  );
}

export interface FilterSummaryMetric {
  label: string;
  value: string | number;
  highlight?: boolean;
}

export function FilterSummaryBar({
  contextPill,
  metrics,
  right,
  onReset,
  hasActiveFilters,
  className,
}: {
  contextPill?: ReactNode;
  metrics?: FilterSummaryMetric[];
  right?: ReactNode;
  onReset?: () => void;
  hasActiveFilters?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-2.5", className)}>
      <div className="flex flex-wrap items-center gap-2.5 text-xs text-ink-2">
        {contextPill ? (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-3 py-1 font-semibold text-ink">
            {contextPill}
          </div>
        ) : null}
        {metrics && metrics.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {metrics.map((metric) => (
              <span key={metric.label} className="inline-flex items-baseline gap-1">
                <span
                  className={cn(
                    "font-bold tabular-nums",
                    metric.highlight ? "text-accent" : "text-ink",
                  )}
                >
                  {metric.value}
                </span>
                <span className="text-ink-3">{metric.label}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {hasActiveFilters && onReset ? (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-1 text-[11px] font-semibold text-ink-2 transition hover:border-accent/40 hover:text-ink"
          >
            <RotateCcw className="h-3 w-3" />
            Reset filters
          </button>
        ) : null}
        {right}
      </div>
    </div>
  );
}

export function FilterSearchRow({
  value,
  onChange,
  placeholder = "Search...",
  right,
  onSubmit,
  submitLabel,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  right?: ReactNode;
  onSubmit?: () => void;
  submitLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <div className="relative flex min-w-[220px] flex-1 items-center rounded-xl border border-line bg-bg/60 transition focus-within:border-accent focus-within:bg-surface focus-within:ring-2 focus-within:ring-accent/15">
        <Search className="pointer-events-none ms-3 h-4 w-4 shrink-0 text-ink-3" />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onSubmit) {
              e.preventDefault();
              onSubmit();
            }
          }}
          placeholder={placeholder}
          className="h-9.5 w-full bg-transparent px-2.5 text-sm text-ink outline-none placeholder:text-ink-3"
        />
        {value ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Clear search"
            className="me-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-3 transition hover:bg-line/50 hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>
      {submitLabel && onSubmit ? (
        <button
          type="button"
          onClick={onSubmit}
          className="inline-flex h-9.5 items-center justify-center rounded-xl border border-line bg-bg px-3.5 text-xs font-semibold text-ink transition hover:border-accent/40 hover:bg-surface"
        >
          {submitLabel}
        </button>
      ) : null}
      {right ? <div className="flex flex-wrap items-center gap-2">{right}</div> : null}
    </div>
  );
}

export interface FilterTabOption {
  id: string;
  label: string;
  count?: number;
}

export function FilterSegmentedTabs({
  tabs,
  value,
  onChange,
  right,
  className,
}: {
  tabs: FilterTabOption[];
  value: string;
  onChange: (nextId: string) => void;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-2", className)}>
      <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-line/70 bg-bg p-1">
        {tabs.map((tab) => {
          const active = tab.id === value;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChange(tab.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition",
                active
                  ? "bg-surface font-semibold text-ink shadow-xs ring-1 ring-line/80"
                  : "text-ink-3 hover:bg-surface/60 hover:text-ink",
              )}
            >
              <span>{tab.label}</span>
              {typeof tab.count === "number" ? (
                <span
                  className={cn(
                    "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums",
                    active ? "bg-accent/15 text-accent" : "bg-line/70 text-ink-2",
                  )}
                >
                  {tab.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {right ? <div className="flex flex-wrap items-center gap-2">{right}</div> : null}
    </div>
  );
}

export interface FilterChipOption {
  id: string;
  label: string;
  count?: number;
}

export function FilterControlsRow({
  chips,
  activeChip,
  onChipChange,
  controls,
  advancedOpen,
  onToggleAdvanced,
  advancedCount = 0,
  advancedLabel = "Advanced",
  className,
}: {
  chips?: FilterChipOption[];
  activeChip?: string;
  onChipChange?: (id: string) => void;
  controls?: ReactNode;
  advancedOpen?: boolean;
  onToggleAdvanced?: () => void;
  advancedCount?: number;
  advancedLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-2.5", className)}>
      {chips && chips.length > 0 && onChipChange ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => {
            const active = chip.id === activeChip;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => onChipChange(chip.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition",
                  active
                    ? "bg-ink text-surface shadow-xs"
                    : "border border-line bg-bg text-ink-2 hover:border-ink-3/50 hover:bg-surface hover:text-ink",
                )}
              >
                <span>{chip.label}</span>
                {typeof chip.count === "number" ? (
                  <span
                    className={cn(
                      "rounded-full px-1 text-[10px] font-bold tabular-nums",
                      active ? "bg-surface/20 text-surface" : "bg-line text-ink-2",
                    )}
                  >
                    {chip.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">{controls}</div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {chips && chips.length > 0 ? controls : null}
        {onToggleAdvanced ? (
          <button
            type="button"
            onClick={onToggleAdvanced}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition",
              advancedOpen || advancedCount > 0
                ? "border-accent/40 bg-accent/10 text-accent"
                : "border-line bg-surface text-ink-2 hover:border-ink-3/40 hover:text-ink",
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{advancedLabel}</span>
            {advancedCount > 0 ? (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-ink">
                {advancedCount}
              </span>
            ) : null}
            {advancedOpen ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function FilterAdvancedPanel({
  title = "Advanced filters",
  subtitle,
  right,
  children,
  quickActions,
  className,
}: {
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
  quickActions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-line bg-bg/60 p-3.5 sm:p-4 space-y-3",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-ink">{title}</p>
          {subtitle ? <p className="mt-0.5 text-[11px] text-ink-3">{subtitle}</p> : null}
        </div>
        {right}
      </div>
      <div>{children}</div>
      {quickActions ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
          {quickActions}
        </div>
      ) : null}
    </div>
  );
}
