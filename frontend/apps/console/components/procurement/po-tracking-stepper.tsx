"use client";

import { cn, getStatusStyle, type StatusColorKey } from "@selfx/ui";
import {
  Check,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileText,
  PackageCheck,
  ShoppingBag,
  Truck,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

const STAGE_THEME: Record<
  StatusColorKey,
  {
    strip: string;
    iconBox: string;
    ping: string;
    livePill: string;
    liveDot: string;
    rail: string;
    completedCircle: string;
    currentCircle: string;
    currentText: string;
    timelineDot: string;
  }
> = {
  amber: {
    strip: "bg-gradient-to-r from-amber-500 to-orange-500",
    iconBox: "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
    ping: "bg-amber-500/25",
    livePill: "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200",
    liveDot: "bg-amber-500",
    rail: "bg-gradient-to-r from-amber-500 to-orange-500",
    completedCircle: "border-amber-600 bg-amber-600 text-white shadow-sm",
    currentCircle: "border-amber-500 bg-amber-50 text-amber-700 ring-4 ring-amber-500/15 dark:bg-amber-950 dark:text-amber-300",
    currentText: "text-amber-700 dark:text-amber-400",
    timelineDot: "border-amber-500 bg-amber-500 ring-4 ring-amber-500/15",
  },
  blue: {
    strip: "bg-gradient-to-r from-blue-600 to-sky-500",
    iconBox: "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300",
    ping: "bg-blue-500/25",
    livePill: "bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200",
    liveDot: "bg-blue-600",
    rail: "bg-gradient-to-r from-blue-600 to-sky-500",
    completedCircle: "border-blue-600 bg-blue-600 text-white shadow-sm",
    currentCircle: "border-blue-600 bg-blue-50 text-blue-700 ring-4 ring-blue-500/15 dark:bg-blue-950 dark:text-blue-300",
    currentText: "text-blue-700 dark:text-blue-400",
    timelineDot: "border-blue-600 bg-blue-600 ring-4 ring-blue-500/15",
  },
  indigo: {
    strip: "bg-gradient-to-r from-indigo-600 to-blue-500",
    iconBox: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
    ping: "bg-indigo-500/25",
    livePill: "bg-indigo-50 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200",
    liveDot: "bg-indigo-600",
    rail: "bg-gradient-to-r from-indigo-600 to-blue-500",
    completedCircle: "border-indigo-600 bg-indigo-600 text-white shadow-sm",
    currentCircle: "border-indigo-600 bg-indigo-50 text-indigo-700 ring-4 ring-indigo-500/15 dark:bg-indigo-950 dark:text-indigo-300",
    currentText: "text-indigo-700 dark:text-indigo-400",
    timelineDot: "border-indigo-600 bg-indigo-600 ring-4 ring-indigo-500/15",
  },
  violet: {
    strip: "bg-gradient-to-r from-violet-600 to-indigo-500",
    iconBox: "bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
    ping: "bg-violet-500/25",
    livePill: "bg-violet-50 text-violet-800 dark:bg-violet-950/60 dark:text-violet-200",
    liveDot: "bg-violet-600",
    rail: "bg-gradient-to-r from-violet-600 to-indigo-500",
    completedCircle: "border-violet-600 bg-violet-600 text-white shadow-sm",
    currentCircle: "border-violet-600 bg-violet-50 text-violet-700 ring-4 ring-violet-500/15 dark:bg-violet-950 dark:text-violet-300",
    currentText: "text-violet-700 dark:text-violet-400",
    timelineDot: "border-violet-600 bg-violet-600 ring-4 ring-violet-500/15",
  },
  sky: {
    strip: "bg-gradient-to-r from-sky-500 to-cyan-500",
    iconBox: "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300",
    ping: "bg-sky-500/25",
    livePill: "bg-sky-50 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200",
    liveDot: "bg-sky-500",
    rail: "bg-gradient-to-r from-sky-500 to-cyan-500",
    completedCircle: "border-sky-600 bg-sky-600 text-white shadow-sm",
    currentCircle: "border-sky-500 bg-sky-50 text-sky-700 ring-4 ring-sky-500/15 dark:bg-sky-950 dark:text-sky-300",
    currentText: "text-sky-700 dark:text-sky-400",
    timelineDot: "border-sky-500 bg-sky-500 ring-4 ring-sky-500/15",
  },
  teal: {
    strip: "bg-gradient-to-r from-teal-600 to-emerald-500",
    iconBox: "bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300",
    ping: "bg-teal-500/25",
    livePill: "bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-200",
    liveDot: "bg-teal-600",
    rail: "bg-gradient-to-r from-teal-600 to-emerald-500",
    completedCircle: "border-teal-600 bg-teal-600 text-white shadow-sm",
    currentCircle: "border-teal-600 bg-teal-50 text-teal-700 ring-4 ring-teal-500/15 dark:bg-teal-950 dark:text-teal-300",
    currentText: "text-teal-700 dark:text-teal-400",
    timelineDot: "border-teal-600 bg-teal-600 ring-4 ring-teal-500/15",
  },
  emerald: {
    strip: "bg-gradient-to-r from-emerald-600 to-teal-500",
    iconBox: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    ping: "bg-emerald-500/25",
    livePill: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200",
    liveDot: "bg-emerald-600",
    rail: "bg-gradient-to-r from-emerald-600 to-teal-500",
    completedCircle: "border-emerald-600 bg-emerald-600 text-white shadow-sm",
    currentCircle: "border-emerald-600 bg-emerald-50 text-emerald-700 ring-4 ring-emerald-500/15 dark:bg-emerald-950 dark:text-emerald-300",
    currentText: "text-emerald-700 dark:text-emerald-400",
    timelineDot: "border-emerald-600 bg-emerald-600 ring-4 ring-emerald-500/15",
  },
  rose: {
    strip: "bg-rose-600",
    iconBox: "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
    ping: "bg-rose-500/25",
    livePill: "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200",
    liveDot: "bg-rose-600",
    rail: "bg-rose-600",
    completedCircle: "border-rose-600 bg-rose-600 text-white shadow-sm",
    currentCircle: "border-rose-600 bg-rose-50 text-rose-700 ring-4 ring-rose-500/15 dark:bg-rose-950 dark:text-rose-300",
    currentText: "text-rose-700 dark:text-rose-400",
    timelineDot: "border-rose-600 bg-rose-600 ring-4 ring-rose-500/15",
  },
  slate: {
    strip: "bg-slate-500",
    iconBox: "bg-slate-100 text-slate-700 dark:bg-zinc-900 dark:text-zinc-300",
    ping: "bg-slate-500/25",
    livePill: "bg-slate-100 text-slate-700 dark:bg-zinc-900 dark:text-zinc-300",
    liveDot: "bg-slate-500",
    rail: "bg-slate-500",
    completedCircle: "border-slate-600 bg-slate-600 text-white shadow-sm",
    currentCircle: "border-slate-500 bg-slate-100 text-slate-700 ring-4 ring-slate-500/15 dark:bg-zinc-800 dark:text-zinc-200",
    currentText: "text-slate-700 dark:text-zinc-300",
    timelineDot: "border-slate-500 bg-slate-500 ring-4 ring-slate-500/15",
  },
};

function resolveStepColor(keyOrIcon: string): StatusColorKey {
  const k = keyOrIcon.toLowerCase();
  if (k.includes("cancel") || k.includes("reject")) return "rose";
  if (k.includes("receive") || k.includes("clear") || k.includes("paid")) return "emerald";
  if (k.includes("deliver") || k.includes("dispatch") || k.includes("transit")) return "teal";
  if (k.includes("confirm") || k.includes("order")) return "blue";
  if (k.includes("quote")) return "violet";
  if (k.includes("request") || k.includes("new") || k.includes("pending")) return "amber";
  return getStatusStyle(k).color;
}

export interface TrackingStep {
  key: string;
  label: string;
  sublabel?: string;
  icon: "requested" | "quoted" | "ordered" | "dispatched" | "received" | "new" | "confirmed" | "delivered";
}

export interface StatusLogEntry {
  id: string;
  from_stage?: string | null;
  to_stage: string;
  actor_role?: string | null;
  note?: string | null;
  created_at: string;
}

const STEP_ICONS: Record<TrackingStep["icon"], ReactNode> = {
  requested: <ShoppingBag className="h-4 w-4" />,
  new: <ShoppingBag className="h-4 w-4" />,
  quoted: <FileText className="h-4 w-4" />,
  ordered: <FileCheck2 className="h-4 w-4" />,
  confirmed: <FileCheck2 className="h-4 w-4" />,
  dispatched: <Truck className="h-4 w-4" />,
  delivered: <PackageCheck className="h-4 w-4" />,
  received: <PackageCheck className="h-4 w-4" />,
};

export function PoTrackingStepper({
  steps,
  currentStepIndex, // 0-based index of the active step; >= steps.length means all completed
  cancelled = false,
  headline,
  subheadline,
  etaLabel,
  trackingRef,
  vehicleNo,
}: {
  steps: TrackingStep[];
  currentStepIndex: number;
  cancelled?: boolean;
  headline: string;
  subheadline?: string | null;
  etaLabel?: string | null;
  trackingRef?: string | null;
  vehicleNo?: string | null;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setMounted(true), 60);
    return () => window.clearTimeout(t);
  }, []);

  const clampedIndex = Math.max(0, Math.min(currentStepIndex, steps.length - 1));
  const fillPct = cancelled
    ? 0
    : steps.length <= 1
      ? 100
      : currentStepIndex >= steps.length
        ? 100
        : (clampedIndex / (steps.length - 1)) * 100;

  const activeStageKey = cancelled
    ? "cancelled"
    : currentStepIndex >= steps.length
      ? "received"
      : steps[clampedIndex]?.key || steps[clampedIndex]?.icon || "requested";
  const theme = STAGE_THEME[resolveStepColor(activeStageKey)];

  return (
    <div className="relative overflow-hidden rounded-[20px] border border-line bg-surface p-6 shadow-[0_2px_10px_rgba(20,18,43,0.04)]">
      {/* Subtle animated gradient accent top strip */}
      <div className={cn("absolute inset-x-0 top-0 h-1 transition-all duration-700", theme.strip)} />

      {/* Live Status Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className={cn("relative mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]", theme.iconBox)}>
            {!cancelled && currentStepIndex < steps.length ? (
              <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-[12px] opacity-60 [animation-duration:2.6s]", theme.ping)} />
            ) : null}
            {currentStepIndex >= steps.length ? (
              <CheckCircle2 className="relative h-5 w-5" />
            ) : (
              <span className="relative">{STEP_ICONS[steps[clampedIndex]?.icon ?? "requested"]}</span>
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[16px] font-bold tracking-tight text-ink">{headline}</h2>
              {!cancelled && currentStepIndex < steps.length ? (
                <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold", theme.livePill)}>
                  <span className={cn("h-1.5 w-1.5 rounded-full animate-pulse", theme.liveDot)} />
                  Live Tracking
                </span>
              ) : null}
            </div>
            {subheadline ? <p className="mt-0.5 text-[13px] text-muted">{subheadline}</p> : null}
          </div>
        </div>

        {/* Logistics Chips (ETA / Tracking / Vehicle) */}
        {(etaLabel || trackingRef || vehicleNo) ? (
          <div className="flex flex-wrap items-center gap-2">
            {etaLabel ? (
              <span className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-surface-muted/70 px-3 py-1.5 text-[12px] font-semibold text-ink">
                <Clock className={cn("h-3.5 w-3.5", theme.currentText)} />
                ETA: {etaLabel}
              </span>
            ) : null}
            {trackingRef ? (
              <span className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-surface-muted/70 px-3 py-1.5 font-mono text-[12px] font-semibold text-ink">
                <Truck className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                {trackingRef}
              </span>
            ) : null}
            {vehicleNo ? (
              <span className="inline-flex items-center rounded-[10px] border border-line bg-surface-muted/70 px-3 py-1.5 font-mono text-[12px] font-semibold text-muted">
                {vehicleNo}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Animated Stepper Track */}
      <div className="mt-7 px-1 sm:px-3">
        <div className="relative">
          {/* Background Rail */}
          <div className="absolute left-5 right-5 top-5 hidden h-[3px] rounded-full bg-line sm:block" />
          {/* Animated Fill Rail */}
          <div
            className={cn("absolute left-5 top-5 hidden h-[3px] rounded-full transition-all duration-700 ease-out sm:block", theme.rail)}
            style={{ width: mounted ? `calc((100% - 40px) * ${fillPct / 100})` : "0%" }}
          />

          <ol className="relative grid grid-cols-1 gap-4 sm:grid-cols-none sm:flex sm:items-start sm:justify-between">
            {steps.map((step, idx) => {
              const isCompleted = !cancelled && idx < currentStepIndex;
              const isCurrent = !cancelled && idx === currentStepIndex;
              const isFuture = cancelled || idx > currentStepIndex;
              const stepTheme = STAGE_THEME[resolveStepColor(step.key || step.icon)];

              return (
                <li
                  key={step.key}
                  className={cn(
                    "flex items-center gap-3.5 transition-all duration-500 sm:flex-1 sm:flex-col sm:items-center sm:text-center",
                    mounted ? "translate-y-0 opacity-100" : "translate-y-1.5 opacity-0",
                  )}
                  style={{ transitionDelay: `${idx * 70}ms` }}
                >
                  <div className="relative flex items-center justify-center">
                    {isCurrent ? (
                      <span className={cn("absolute inline-flex h-12 w-12 animate-ping rounded-full [animation-duration:2.2s]", stepTheme.ping)} />
                    ) : null}
                    <span
                      className={cn(
                        "relative z-10 flex h-10 w-10 items-center justify-center rounded-full border-2 transition-all duration-500",
                        isCompleted
                          ? theme.completedCircle
                          : isCurrent
                            ? stepTheme.currentCircle
                            : "border-line bg-surface text-muted",
                      )}
                    >
                      {isCompleted ? <Check className="h-4 w-4 stroke-[2.75]" /> : STEP_ICONS[step.icon]}
                    </span>
                  </div>

                  <div className="min-w-0 sm:mt-2.5">
                    <p
                      className={cn(
                        "text-[13px] font-semibold leading-tight",
                        isCompleted || isCurrent ? "text-ink" : "text-muted",
                      )}
                    >
                      {step.label}
                    </p>
                    {step.sublabel ? (
                      <p className="mt-0.5 text-[11.5px] text-muted">{step.sublabel}</p>
                    ) : isCurrent ? (
                      <p className={cn("mt-0.5 text-[11px] font-semibold", stepTheme.currentText)}>
                        In progress
                      </p>
                    ) : isCompleted ? (
                      <p className="mt-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        Completed
                      </p>
                    ) : isFuture ? (
                      <p className="mt-0.5 text-[11px] text-muted/70">Pending</p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </div>
  );
}

function formatStageLabel(stage: string): string {
  const map: Record<string, string> = {
    po_created: "PO Created / Quote Requested",
    quotation_sent: "Quotation Sent",
    quotation_accepted: "Quotation Accepted",
    order_confirmed: "Order Confirmed",
    delivery_date_set: "Delivery Date Scheduled",
    order_delivered: "Delivered by Supplier",
    payment_clearance: "GRN Accepted & Payment Clearance",
    cancelled: "Cancelled",
  };
  return map[stage] || stage.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function PoActivityTimeline({ logs }: { logs: StatusLogEntry[] }) {
  if (!logs.length) {
    return (
      <div className="rounded-[18px] border border-line bg-surface p-5">
        <h3 className="text-[14px] font-bold text-ink">Order Tracking History</h3>
        <p className="mt-2 text-[13px] text-muted">
          No status transitions logged yet. Updates will appear here in real time as the order progresses.
        </p>
      </div>
    );
  }

  const ordered = [...logs].reverse();

  return (
    <div className="rounded-[18px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
      <div className="flex items-center justify-between gap-2 pb-4">
        <h3 className="text-[15px] font-bold text-ink">Order Tracking History</h3>
        <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[11.5px] font-semibold text-muted">
          {logs.length} event{logs.length === 1 ? "" : "s"}
        </span>
      </div>

      <ol className="relative space-y-4 border-l-2 border-line pl-5">
        {ordered.map((log, idx) => {
          const isLatest = idx === 0;
          const logTheme = STAGE_THEME[resolveStepColor(log.to_stage)];
          return (
            <li key={log.id} className="relative">
              <span
                className={cn(
                  "absolute -left-[27px] top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2",
                  isLatest
                    ? logTheme.timelineDot
                    : "border-line bg-surface",
                )}
              />
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[13.5px] font-semibold text-ink">
                  {formatStageLabel(log.to_stage)}
                </p>
                <time className="text-[11.5px] font-medium text-muted">
                  {new Date(log.created_at).toLocaleString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
              </div>
              {log.note ? <p className="mt-0.5 text-[12.5px] text-muted">{log.note}</p> : null}
              {log.actor_role ? (
                <span className="mt-1 inline-block rounded-md bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  {log.actor_role}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
