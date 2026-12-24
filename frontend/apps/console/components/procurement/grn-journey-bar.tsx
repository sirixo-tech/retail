"use client";

import { cn, getStatusStyle, type StatusColorKey } from "@selfx/ui";
import { Check } from "lucide-react";
import { GRN_JOURNEY_STEPS } from "./grn-helpers";

const JOURNEY_STYLE: Record<
  StatusColorKey,
  {
    completedCircle: string;
    currentCircle: string;
    currentLabel: string;
    connector: string;
  }
> = {
  amber: {
    completedCircle: "bg-amber-600 text-white",
    currentCircle: "bg-amber-50 text-amber-700 ring-2 ring-amber-500/25 dark:bg-amber-950/70 dark:text-amber-300",
    currentLabel: "text-amber-700 dark:text-amber-300",
    connector: "bg-amber-500/70",
  },
  blue: {
    completedCircle: "bg-blue-600 text-white",
    currentCircle: "bg-blue-50 text-blue-700 ring-2 ring-blue-500/25 dark:bg-blue-950/70 dark:text-blue-300",
    currentLabel: "text-blue-700 dark:text-blue-300",
    connector: "bg-blue-500/70",
  },
  indigo: {
    completedCircle: "bg-indigo-600 text-white",
    currentCircle: "bg-indigo-50 text-indigo-700 ring-2 ring-indigo-500/25 dark:bg-indigo-950/70 dark:text-indigo-300",
    currentLabel: "text-indigo-700 dark:text-indigo-300",
    connector: "bg-indigo-500/70",
  },
  violet: {
    completedCircle: "bg-violet-600 text-white",
    currentCircle: "bg-violet-50 text-violet-700 ring-2 ring-violet-500/25 dark:bg-violet-950/70 dark:text-violet-300",
    currentLabel: "text-violet-700 dark:text-violet-300",
    connector: "bg-violet-500/70",
  },
  sky: {
    completedCircle: "bg-sky-600 text-white",
    currentCircle: "bg-sky-50 text-sky-700 ring-2 ring-sky-500/25 dark:bg-sky-950/70 dark:text-sky-300",
    currentLabel: "text-sky-700 dark:text-sky-300",
    connector: "bg-sky-500/70",
  },
  teal: {
    completedCircle: "bg-teal-600 text-white",
    currentCircle: "bg-teal-50 text-teal-700 ring-2 ring-teal-500/25 dark:bg-teal-950/70 dark:text-teal-300",
    currentLabel: "text-teal-700 dark:text-teal-300",
    connector: "bg-teal-500/70",
  },
  emerald: {
    completedCircle: "bg-emerald-600 text-white",
    currentCircle: "bg-emerald-50 text-emerald-700 ring-2 ring-emerald-500/25 dark:bg-emerald-950/70 dark:text-emerald-300",
    currentLabel: "text-emerald-700 dark:text-emerald-300",
    connector: "bg-emerald-500/70",
  },
  rose: {
    completedCircle: "bg-rose-600 text-white",
    currentCircle: "bg-rose-50 text-rose-700 ring-2 ring-rose-500/25 dark:bg-rose-950/70 dark:text-rose-300",
    currentLabel: "text-rose-700 dark:text-rose-300",
    connector: "bg-rose-500/70",
  },
  slate: {
    completedCircle: "bg-slate-600 text-white",
    currentCircle: "bg-slate-100 text-slate-700 ring-2 ring-slate-500/25 dark:bg-zinc-800 dark:text-zinc-200",
    currentLabel: "text-slate-700 dark:text-zinc-300",
    connector: "bg-slate-400/70",
  },
};

export function GrnJourneyBar({ activeStepIndex }: { activeStepIndex: number }) {
  const activeStep = GRN_JOURNEY_STEPS[Math.max(0, Math.min(activeStepIndex, GRN_JOURNEY_STEPS.length - 1))];
  const activeTheme = JOURNEY_STYLE[getStatusStyle(activeStep?.key ?? "order_delivered").color];

  return (
    <nav
      aria-label="Order journey progress"
      className="overflow-x-auto rounded-[20px] border border-line bg-surface px-5 py-4 shadow-[0_1px_2px_rgba(20,18,43,0.03)] no-scrollbar"
    >
      <ol className="flex min-w-[780px] items-center justify-between gap-2">
        {GRN_JOURNEY_STEPS.map((step, idx) => {
          const isCompleted = idx < activeStepIndex;
          const isCurrent = idx === activeStepIndex;
          const stepTheme = JOURNEY_STYLE[getStatusStyle(step.key).color];

          return (
            <li key={step.key} className="flex flex-1 items-center last:flex-none">
              <div className="flex items-center gap-2">
                <span
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold transition",
                    isCompleted
                      ? activeTheme.completedCircle
                      : isCurrent
                        ? stepTheme.currentCircle
                        : "bg-surface-muted text-muted dark:bg-slate-800 dark:text-slate-400",
                  )}
                >
                  {isCompleted ? <Check className="h-3.5 w-3.5 stroke-[2.75]" /> : idx + 1}
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap text-[12.5px] font-semibold",
                    isCurrent
                      ? stepTheme.currentLabel
                      : isCompleted
                        ? "text-ink"
                        : "text-muted",
                  )}
                >
                  {step.label}
                </span>
              </div>

              {idx < GRN_JOURNEY_STEPS.length - 1 ? (
                <div
                  aria-hidden="true"
                  className={cn(
                    "mx-3 h-[2px] flex-1 rounded-full transition-colors",
                    idx < activeStepIndex ? activeTheme.connector : "bg-line",
                  )}
                />
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
