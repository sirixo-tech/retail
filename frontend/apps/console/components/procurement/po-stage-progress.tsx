"use client";

import { cn, getStatusStyle } from "@selfx/ui";
import { RETAILER_PROGRESS_STEPS } from "./po-status";

export function PoStageProgress({
  completedSteps,
  stage,
  variant = "full",
}: {
  completedSteps: number; // 0..5
  stage?: string;
  variant?: "full" | "compact";
}) {
  const clamped = Math.max(0, Math.min(5, completedSteps));
  const stageDef = stage ? getStatusStyle(stage) : null;
  const fillBg = stageDef ? stageDef.dot : "bg-accent";

  if (variant === "compact") {
    return (
      <div
        className="inline-flex items-center gap-1"
        role="img"
        aria-label={`Progress: ${clamped} of 5 steps completed`}
      >
        {RETAILER_PROGRESS_STEPS.map((step, i) => {
          const filled = i < clamped;
          return (
            <span
              key={step}
              title={step}
              className={cn(
                "h-1.5 w-3.5 rounded-full transition-colors",
                filled ? fillBg : "bg-line",
              )}
            />
          );
        })}
      </div>
    );
  }

  return (
    <div
      className="w-full"
      role="img"
      aria-label={`Order progress: ${clamped} of 5 steps completed`}
    >
      <div className="relative flex items-center justify-between">
        {/* Background track */}
        <div className="absolute left-1.5 right-1.5 top-1/2 h-[2px] -translate-y-1/2 bg-line" />
        {/* Filled progress track */}
        {clamped > 1 ? (
          <div
            className={cn("absolute left-1.5 top-1/2 h-[2px] -translate-y-1/2 transition-all", fillBg)}
            style={{ width: `calc(${((clamped - 1) / 4) * 100}% - 12px)` }}
          />
        ) : null}

        {RETAILER_PROGRESS_STEPS.map((step, i) => {
          const filled = i < clamped;
          return (
            <span
              key={step}
              className={cn(
                "relative z-10 size-2.5 rounded-full transition-colors",
                filled
                  ? cn(fillBg, "ring-2 ring-surface")
                  : "bg-line",
              )}
            />
          );
        })}
      </div>

      <div className="mt-2 grid grid-cols-5 text-[11px] font-medium text-muted">
        {RETAILER_PROGRESS_STEPS.map((step, i) => (
          <span
            key={step}
            className={cn(
              i === 0 ? "text-left" : i === 4 ? "text-right" : "text-center",
              i < clamped ? "text-ink font-medium" : "text-muted",
            )}
          >
            {step}
          </span>
        ))}
      </div>
    </div>
  );
}
