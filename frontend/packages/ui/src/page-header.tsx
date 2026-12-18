import type { ReactNode } from "react";

export type PageHeaderChip = {
  label: string;
  tone?: "neutral" | "ok" | "success" | "warn" | "bad" | "danger" | "accent" | "info";
};

const CHIP_TONES: Record<NonNullable<PageHeaderChip["tone"]>, string> = {
  neutral: "border-line bg-surface text-muted",
  ok: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
  success: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
  warn: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300",
  bad: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300",
  danger: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300",
  accent: "border-accent/25 bg-accent/10 text-accent",
  info: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-300",
};

export function PageHeader({
  icon,
  title,
  description,
  chips,
  actions,
  aside,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  chips?: PageHeaderChip[];
  actions?: ReactNode;
  aside?: ReactNode;
}) {
  const rightSlot = actions ?? aside;
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-1 items-start gap-3.5">
        {icon ? (
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            {icon}
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
            {title}
          </h1>
          {description ? (
            <p className="mt-0.5 text-sm text-muted">{description}</p>
          ) : null}
          {chips && chips.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {chips.map((c, idx) => (
                <span
                  key={`${c.label}-${idx}`}
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    CHIP_TONES[c.tone ?? "neutral"]
                  }`}
                >
                  {c.label}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {rightSlot ? <div className="flex shrink-0 flex-wrap items-center gap-2">{rightSlot}</div> : null}
    </div>
  );
}
