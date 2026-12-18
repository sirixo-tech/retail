"use client";

import { Eye, EyeOff, FlaskConical, Radio, Settings2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "./cn";

export interface ProviderToggleRow {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}

export interface ProviderCardProps {
  name: string;
  description: string;
  logo?: ReactNode;
  enabled: boolean;
  onToggleEnabled: (next: boolean) => void;
  secondaryToggle?: {
    label: string;
    checked: boolean;
    onChange: (next: boolean) => void;
  };
  modeBadge?: "LIVE" | "TEST" | null;
  statusText: string;
  statusSubtext?: string;
  isReady?: boolean;
  onSetup: () => void;
  setupLabel?: string;
  className?: string;
}

/**
 * Shared integration/payment provider card matching Image 6.
 */
export function ProviderCard({
  name,
  description,
  logo,
  enabled,
  onToggleEnabled,
  secondaryToggle,
  modeBadge,
  statusText,
  statusSubtext,
  isReady = false,
  onSetup,
  setupLabel = "Set up",
  className,
}: ProviderCardProps) {
  return (
    <div
      className={cn(
        "flex flex-col justify-between rounded-2xl border bg-surface p-4 transition-all",
        enabled && isReady
          ? "border-emerald-400/80 ring-1 ring-emerald-500/15 dark:border-emerald-600/70"
          : "border-dashed border-line hover:border-accent/40",
        className
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-bg p-1.5">
              {logo}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="truncate text-[14px] font-semibold text-ink">{name}</h3>
                {modeBadge && (
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                      modeBadge === "LIVE"
                        ? "bg-emerald-600 text-white"
                        : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    )}
                  >
                    {modeBadge}
                  </span>
                )}
              </div>
              <p className="truncate text-[12px] text-muted">{description}</p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={`Toggle ${name}`}
            onClick={() => onToggleEnabled(!enabled)}
            className={cn(
              "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer",
              enabled ? "bg-emerald-600" : "bg-slate-200 dark:bg-zinc-700"
            )}
          >
            <span
              className={cn(
                "inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform",
                enabled ? "translate-x-5.5" : "translate-x-1"
              )}
            />
          </button>
        </div>

        {secondaryToggle && (
          <div className="mt-3.5 flex items-center justify-between border-t border-line/60 pt-3">
            <span className="text-[12px] text-muted">{secondaryToggle.label}</span>
            <button
              type="button"
              role="switch"
              aria-checked={secondaryToggle.checked}
              aria-label={secondaryToggle.label}
              onClick={() => secondaryToggle.onChange(!secondaryToggle.checked)}
              className={cn(
                "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer",
                secondaryToggle.checked ? "bg-accent" : "bg-slate-200 dark:bg-zinc-700"
              )}
            >
              <span
                className={cn(
                  "inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform",
                  secondaryToggle.checked ? "translate-x-4.5" : "translate-x-1"
                )}
              />
            </button>
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/60 pt-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                enabled && isReady ? "bg-emerald-500" : "bg-slate-400"
              )}
            />
            <span className={enabled && isReady ? "text-emerald-700 dark:text-emerald-300" : "text-muted"}>
              {statusText}
            </span>
          </div>
          {statusSubtext && <p className="truncate text-[11px] text-faint">{statusSubtext}</p>}
        </div>

        <button
          type="button"
          onClick={onSetup}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink transition hover:border-accent/60 hover:bg-surface-muted cursor-pointer"
        >
          <Settings2 className="h-3.5 w-3.5 text-muted" />
          <span>{setupLabel}</span>
        </button>
      </div>
    </div>
  );
}

export interface ProviderFieldSpec {
  key: string;
  label: string;
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  secret?: boolean;
  helper?: string;
}

/**
 * Shared provider setup modal matching Image 7 (Availability, Test/Live Environment, Account Details with masked secrets).
 */
export function ProviderSetupModal({
  open,
  onClose,
  title,
  subtitle,
  logo,
  availability = [],
  environment,
  onEnvironmentChange,
  fields = [],
  extraContent,
  onSave,
  saving = false,
  saveLabel = "Save",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  logo?: ReactNode;
  availability?: ProviderToggleRow[];
  environment?: "test" | "live" | null;
  onEnvironmentChange?: (env: "test" | "live") => void;
  fields?: ProviderFieldSpec[];
  extraContent?: ReactNode;
  onSave: () => void;
  saving?: boolean;
  saveLabel?: string;
}) {
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  if (!open) return null;

  const filledCount = fields.filter((f) => String(f.value ?? "").trim() !== "").length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            {logo && (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-bg p-1.5">
                {logo}
              </div>
            )}
            <div className="min-w-0">
              <h2 className="truncate text-[16px] font-semibold text-ink">{title}</h2>
              {subtitle && <p className="truncate text-[12px] text-muted">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {availability.length > 0 && (
            <div>
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Availability
              </div>
              <div className="divide-y divide-line rounded-xl border border-line bg-bg/50">
                {availability.map((row, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-3 px-3.5 py-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-ink">{row.label}</div>
                      {row.description && (
                        <div className="text-[11.5px] text-muted">{row.description}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      role="switch"
                      disabled={row.disabled}
                      aria-checked={row.checked}
                      onClick={() => row.onChange(!row.checked)}
                      className={cn(
                        "relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50",
                        row.checked ? "bg-accent" : "bg-slate-200 dark:bg-zinc-700"
                      )}
                    >
                      <span
                        className={cn(
                          "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                          row.checked ? "translate-x-5" : "translate-x-1"
                        )}
                      />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {environment && onEnvironmentChange && (
            <div>
              <div className="mb-1 text-[13px] font-semibold text-ink">Environment</div>
              <p className="mb-2.5 text-[11.5px] text-muted">
                Start with Test while verifying flows. Switch to Live for production traffic.
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    {
                      id: "test" as const,
                      title: "Test",
                      desc: "Sandbox keys — safe for testing.",
                      icon: <FlaskConical className="h-4 w-4" />,
                    },
                    {
                      id: "live" as const,
                      title: "Live",
                      desc: "Production keys — real transactions.",
                      icon: <Radio className="h-4 w-4" />,
                    },
                  ] as const
                ).map((opt) => {
                  const active = environment === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onEnvironmentChange(opt.id)}
                      className={cn(
                        "flex items-start gap-2.5 rounded-xl border p-3 text-left transition cursor-pointer",
                        active
                          ? "border-accent bg-accent-soft/60"
                          : "border-line bg-surface hover:border-accent/40"
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                          active ? "bg-accent text-accent-ink" : "bg-surface-muted text-muted"
                        )}
                      >
                        {opt.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-ink">{opt.title}</div>
                        <div className="text-[11px] text-muted leading-snug">{opt.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {fields.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink">Account details</span>
                <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-medium text-muted">
                  {filledCount} / {fields.length} filled
                </span>
              </div>
              <div className="space-y-3">
                {fields.map((field) => {
                  const isSecret = Boolean(field.secret);
                  const isVisible = Boolean(revealed[field.key]);
                  return (
                    <div key={field.key}>
                      <label className="mb-1 block text-[12px] font-medium text-ink">
                        {field.label}
                      </label>
                      <div className="relative">
                        <input
                          type={isSecret && !isVisible ? "password" : "text"}
                          value={field.value}
                          onChange={(e) => field.onChange(e.target.value)}
                          placeholder={field.placeholder ?? (isSecret ? "Leave blank to keep current value" : "")}
                          className="h-9 w-full rounded-xl border border-line bg-bg px-3 pr-9 text-[12.5px] text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                        />
                        {isSecret && (
                          <button
                            type="button"
                            onClick={() =>
                              setRevealed((prev) => ({ ...prev, [field.key]: !prev[field.key] }))
                            }
                            aria-label={isVisible ? "Hide secret" : "Show secret"}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                          >
                            {isVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        )}
                      </div>
                      {field.helper && <p className="mt-1 text-[11px] text-muted">{field.helper}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {extraContent}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-line bg-bg/40 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-line bg-surface px-4 py-2 text-[12.5px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onSave}
            className="rounded-xl bg-accent px-5 py-2 text-[12.5px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            {saving ? "Saving..." : saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
