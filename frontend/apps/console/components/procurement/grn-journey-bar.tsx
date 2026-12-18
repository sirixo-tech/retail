"use client";

import { cn } from "@selfx/ui";
import { Check } from "lucide-react";
import { GRN_JOURNEY_STEPS } from "./grn-helpers";

export function GrnJourneyBar({ activeStepIndex }: { activeStepIndex: number }) {
  return (
    <nav
      aria-label="Order journey progress"
      className="overflow-x-auto rounded-[20px] border border-line bg-surface px-5 py-4 shadow-[0_1px_2px_rgba(20,18,43,0.03)] no-scrollbar"
    >
      <ol className="flex min-w-[780px] items-center justify-between gap-2">
        {GRN_JOURNEY_STEPS.map((step, idx) => {
          const isCompleted = idx < activeStepIndex;
          const isCurrent = idx === activeStepIndex;

          return (
            <li key={step.key} className="flex flex-1 items-center last:flex-none">
              <div className="flex items-center gap-2">
                <span
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold transition",
                    isCompleted
                      ? "bg-[#6D28D9] text-white"
                      : isCurrent
                        ? "bg-[#D1FAE5] text-[#047857] ring-2 ring-[#047857]/25 dark:bg-emerald-950/70 dark:text-emerald-300"
                        : "bg-surface-muted text-muted dark:bg-slate-800 dark:text-slate-400",
                  )}
                >
                  {isCompleted ? <Check className="h-3.5 w-3.5 stroke-[2.75]" /> : idx + 1}
                </span>
                <span
                  className={cn(
                    "whitespace-nowrap text-[12.5px] font-semibold",
                    isCurrent
                      ? "text-[#047857] dark:text-emerald-400"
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
                    idx < activeStepIndex
                      ? "bg-[#6D28D9]/70 dark:bg-violet-500/70"
                      : "bg-[#E8E6F3] dark:bg-slate-800",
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
