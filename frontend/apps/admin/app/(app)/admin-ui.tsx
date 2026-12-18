"use client";

import type { LucideIcon } from "lucide-react";
import { ArrowLeft, CheckCircle2, Info, Save } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function AdminPageHeader({
  icon: Icon,
  iconClass = "bg-accent text-accent-ink",
  title,
  subtitle,
  pills,
  actions,
  backLink,
}: {
  icon: LucideIcon;
  iconClass?: string;
  title: string;
  subtitle?: string;
  pills?: ReactNode;
  actions?: ReactNode;
  backLink?: { href: string; label: string };
}) {
  return (
    <div className="space-y-2.5">
      {backLink ? (
        <Link
          href={backLink.href}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition hover:text-ink"
        >
          <ArrowLeft className="size-3.5" />
          <span>{backLink.label}</span>
        </Link>
      ) : null}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div
            className={`grid size-12 shrink-0 place-items-center rounded-2xl shadow-sm ${iconClass}`}
          >
            <Icon className="size-6" strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
              {title}
            </h1>
            {subtitle ? (
              <p className="mt-0.5 max-w-2xl text-[13.5px] text-muted">{subtitle}</p>
            ) : null}
            {pills ? <div className="mt-3 flex flex-wrap items-center gap-2">{pills}</div> : null}
          </div>
        </div>

        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2.5 sm:justify-end">
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function AdminStatTile({
  icon: Icon,
  iconClass = "bg-accent-soft text-accent",
  label,
  value,
  hint,
  href,
}: {
  icon: LucideIcon;
  iconClass?: string;
  label: string;
  value: string | number;
  hint?: string;
  href?: string;
}) {
  // Compact inline KPI chip (Part C3 — Image 5)
  const inner = (
    <article
      title={hint}
      className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2 shadow-2xs transition hover:border-accent/40"
    >
      <div className={`grid size-7 shrink-0 place-items-center rounded-lg ${iconClass}`}>
        <Icon className="size-3.5" strokeWidth={2} />
      </div>
      <div className="min-w-0 flex items-baseline gap-1.5">
        <span className="num text-[14px] font-semibold leading-none text-ink">{value}</span>
        <span className="truncate text-[12px] font-medium text-muted">{label}</span>
      </div>
    </article>
  );

  return href ? (
    <Link href={href} className="block">
      {inner}
    </Link>
  ) : (
    inner
  );
}

export function AdminNoticeBanner({
  tone = "indigo",
  icon: Icon = Info,
  title,
  description,
  action,
}: {
  tone?: "indigo" | "amber" | "emerald" | "rose";
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  const styles: Record<string, { box: string; icon: string; title: string; desc: string }> = {
    indigo: {
      box: "border-indigo-200/80 bg-indigo-50/70",
      icon: "text-indigo-600",
      title: "text-indigo-950",
      desc: "text-indigo-900/75",
    },
    amber: {
      box: "border-amber-200/90 bg-amber-50/80",
      icon: "text-amber-600",
      title: "text-amber-950",
      desc: "text-amber-900/80",
    },
    emerald: {
      box: "border-emerald-200/80 bg-emerald-50/75",
      icon: "text-emerald-600",
      title: "text-emerald-950",
      desc: "text-emerald-900/75",
    },
    rose: {
      box: "border-rose-200/80 bg-rose-50/75",
      icon: "text-rose-600",
      title: "text-rose-950",
      desc: "text-rose-900/75",
    },
  };
  const s = styles[tone] ?? styles.indigo;

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-3.5 ${s.box}`}>
      <div className="flex items-start gap-3">
        <Icon className={`mt-0.5 size-4 shrink-0 ${s.icon}`} />
        <div>
          <p className={`text-[13.5px] font-semibold ${s.title}`}>{title}</p>
          {description ? <p className={`mt-0.5 text-[13px] ${s.desc}`}>{description}</p> : null}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function AdminSectionCard({
  id,
  icon: Icon,
  iconClass = "bg-bg text-muted border border-line",
  title,
  subtitle,
  badge,
  action,
  children,
  className = "",
}: {
  id?: string;
  icon?: LucideIcon;
  iconClass?: string;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={`rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="flex items-center gap-3">
          {Icon ? (
            <div className={`grid size-9 shrink-0 place-items-center rounded-xl ${iconClass}`}>
              <Icon className="size-4" strokeWidth={1.9} />
            </div>
          ) : null}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15.5px] font-semibold text-ink">{title}</h2>
              {badge}
            </div>
            {subtitle ? <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p> : null}
          </div>
        </div>
        {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function AdminToggleRow({
  icon: Icon,
  iconClass = "bg-accent-soft text-accent",
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  icon?: LucideIcon;
  iconClass?: string;
  title: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-4 transition ${
        disabled ? "opacity-55 cursor-not-allowed" : "cursor-pointer hover:border-accent/40"
      }`}
    >
      <div className="flex items-center gap-3.5 min-w-0">
        {Icon ? (
          <div className={`grid size-10 shrink-0 place-items-center rounded-xl ${iconClass}`}>
            <Icon className="size-5" />
          </div>
        ) : null}
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-ink">{title}</div>
          {description ? <p className="mt-0.5 text-[12.5px] text-muted">{description}</p> : null}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) onChange(!checked);
        }}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed ${
          checked ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
        }`}
      >
        <span
          className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
            checked ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

export function AdminSaveBar({
  icon: Icon,
  title,
  subtitle = "Saves changes across platform configuration",
  saving = false,
  disabled = false,
  dirty = false,
  label = "Save Settings",
  onClick,
  submit = false,
}: {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  saving?: boolean;
  disabled?: boolean;
  dirty?: boolean;
  label?: string;
  onClick?: () => void;
  submit?: boolean;
}) {
  return (
    <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 px-5 py-3 shadow-lg backdrop-blur-md">
      <div className="flex items-center gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
          <Icon className="size-4" />
        </div>
        <div>
          <div className="text-[13.5px] font-semibold text-ink">{title}</div>
          <div className="flex items-center gap-1.5 text-[12px] text-ok">
            <CheckCircle2 className="size-3.5" />
            <span>
              {saving ? "Saving changes..." : dirty ? "Unsaved changes — ready to save" : subtitle}
            </span>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className="hidden items-center gap-1.5 text-[12px] text-faint sm:inline-flex">
          <kbd className="rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted">
            ⌘S
          </kbd>
          <span>to save</span>
        </span>
        <button
          type={submit ? "submit" : "button"}
          onClick={onClick}
          disabled={saving || disabled}
          className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-sm transition hover:opacity-95 disabled:opacity-60"
        >
          <Save className="size-4" />
          <span>{saving ? "Saving..." : label}</span>
        </button>
      </div>
    </div>
  );
}
