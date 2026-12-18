"use client";

import { cn } from "@selfx/ui";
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

  return (
    <div className="relative overflow-hidden rounded-[20px] border border-line bg-surface p-6 shadow-[0_2px_10px_rgba(20,18,43,0.04)]">
      {/* Subtle animated gradient accent top strip */}
      <div
        className={cn(
          "absolute inset-x-0 top-0 h-1 transition-all duration-700",
          cancelled
            ? "bg-rose-500"
            : currentStepIndex >= steps.length
              ? "bg-gradient-to-r from-[#6D28D9] via-violet-500 to-emerald-500"
              : "bg-gradient-to-r from-[#6D28D9] via-violet-500 to-indigo-400",
        )}
      />

      {/* Live Status Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className={cn(
              "relative mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]",
              cancelled
                ? "bg-[#FFE4E6] text-[#9F1239] dark:bg-rose-950/60 dark:text-rose-300"
                : currentStepIndex >= steps.length
                  ? "bg-[#D1FAE5] text-[#065F46] dark:bg-emerald-950/60 dark:text-emerald-300"
                  : "bg-[#F1EAFE] text-[#6D28D9] dark:bg-violet-950/60 dark:text-violet-300",
            )}
          >
            {!cancelled && currentStepIndex < steps.length ? (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-[12px] bg-[#6D28D9]/20 opacity-60 [animation-duration:2.6s]" />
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
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F1EAFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#5B21B6] dark:bg-violet-950/60 dark:text-violet-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#6D28D9] animate-pulse" />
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
                <Clock className="h-3.5 w-3.5 text-[#6D28D9] dark:text-violet-400" />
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
          <div className="absolute left-5 right-5 top-5 hidden h-[3px] rounded-full bg-[#E8E6F3] dark:bg-slate-800 sm:block" />
          {/* Animated Fill Rail */}
          <div
            className="absolute left-5 top-5 hidden h-[3px] rounded-full bg-gradient-to-r from-[#6D28D9] to-violet-500 transition-all duration-700 ease-out sm:block"
            style={{ width: mounted ? `calc((100% - 40px) * ${fillPct / 100})` : "0%" }}
          />

          <ol className="relative grid grid-cols-1 gap-4 sm:grid-cols-none sm:flex sm:items-start sm:justify-between">
            {steps.map((step, idx) => {
              const isCompleted = !cancelled && idx < currentStepIndex;
              const isCurrent = !cancelled && idx === currentStepIndex;
              const isFuture = cancelled || idx > currentStepIndex;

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
                      <span className="absolute inline-flex h-12 w-12 animate-ping rounded-full bg-[#6D28D9]/25 [animation-duration:2.2s]" />
                    ) : null}
                    <span
                      className={cn(
                        "relative z-10 flex h-10 w-10 items-center justify-center rounded-full border-2 transition-all duration-500",
                        isCompleted
                          ? "border-[#6D28D9] bg-[#6D28D9] text-white shadow-[0_4px_12px_rgba(109,40,217,0.3)]"
                          : isCurrent
                            ? "border-[#6D28D9] bg-[#F1EAFE] text-[#6D28D9] ring-4 ring-[#6D28D9]/15 dark:bg-violet-950 dark:text-violet-300"
                            : "border-line bg-surface text-muted dark:bg-slate-900",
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
                      <p className="mt-0.5 text-[11px] font-semibold text-[#6D28D9] dark:text-violet-400">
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

      <ol className="relative space-y-4 border-l-2 border-[#E8E6F3] pl-5 dark:border-slate-800">
        {ordered.map((log, idx) => {
          const isLatest = idx === 0;
          return (
            <li key={log.id} className="relative">
              <span
                className={cn(
                  "absolute -left-[27px] top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2",
                  isLatest
                    ? "border-[#6D28D9] bg-[#6D28D9] ring-4 ring-[#6D28D9]/15"
                    : "border-[#6D28D9]/50 bg-surface dark:bg-slate-900",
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
