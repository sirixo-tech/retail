"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import Link from "next/link";

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: (paise || 0) % 100 === 0 ? 0 : 2,
  }).format((paise || 0) / 100);

export function GrnReceiptSummary({
  poNumber,
  storeName,
  inspectedCount,
  totalLineCount,
  orderedUnits,
  goodUnits,
  exceptionUnits,
  goodValuePaise,
  submitting,
}: {
  poNumber: string;
  storeName?: string | null;
  inspectedCount: number;
  totalLineCount: number;
  orderedUnits: number;
  goodUnits: number;
  exceptionUnits: number;
  goodValuePaise: number;
  submitting: boolean;
}) {
  const location = storeName || "inventory";

  return (
    <aside className="space-y-4 xl:sticky xl:top-6">
      {/* Receipt Summary Card */}
      <div
        aria-live="polite"
        className="rounded-[20px] border border-line bg-surface p-5 shadow-[0_2px_8px_rgba(20,18,43,0.04)]"
      >
        <h2 className="text-[16px] font-bold tracking-tight text-ink">Receipt summary</h2>

        <dl className="mt-4 space-y-2.5 text-[13.5px]">
          <div className="flex items-center justify-between">
            <dt className="text-muted">Items inspected</dt>
            <dd className="num font-semibold text-ink">
              {inspectedCount} of {totalLineCount}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-muted">Ordered units</dt>
            <dd className="num font-semibold text-ink">{orderedUnits}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-muted">Good units</dt>
            <dd className="num font-bold text-[#047857] dark:text-emerald-400">{goodUnits}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-muted">Damaged / rejected</dt>
            <dd className="num font-semibold text-ink">{exceptionUnits}</dd>
          </div>
        </dl>

        <div className="mt-4 flex items-baseline justify-between border-t border-line pt-4">
          <span className="text-[13.5px] font-medium text-muted">Payable stock value</span>
          <span className="num text-[22px] font-bold tracking-tight text-ink">
            {inr(goodValuePaise)}
          </span>
        </div>

        {/* Green stock addition notice */}
        <div className="mt-4 rounded-[12px] border border-[#047857]/20 bg-[#D1FAE5]/65 px-3.5 py-2.5 text-center text-[13px] font-semibold text-[#047857] dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300">
          +{goodUnits} units will be added to <strong className="font-bold">{location}</strong> stock
        </div>

        {/* Full-width primary submit button sharing exact form handler & submitting state */}
        <button
          type="submit"
          disabled={submitting}
          className="mt-4 inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-[#047857] px-4 text-[14px] font-semibold text-white shadow-[0_4px_12px_rgba(4,120,87,0.25)] transition hover:bg-[#065F46] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#047857]/40 disabled:cursor-not-allowed disabled:opacity-55"
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>{submitting ? "Posting GRN..." : "Verify GRN & add stock"}</span>
        </button>
      </div>

      {/* Compact Amber GRN & Damages Policy Card */}
      <div className="rounded-[20px] border border-[#B45309]/25 bg-[#FEF3C7]/65 p-5 text-[13px] leading-relaxed text-[#78350F] dark:border-amber-800/50 dark:bg-amber-950/35 dark:text-amber-200">
        <div className="flex items-center gap-2 text-[13.5px] font-bold text-[#92400E] dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#B45309] dark:text-amber-400" />
          <span>GRN &amp; damages policy</span>
        </div>
        <p className="mt-2">
          Good units immediately increment stock at{" "}
          <strong>{storeName || "the target location"}</strong>. Any damaged or rejected units can
          be returned or replaced via{" "}
          <Link
            href="/purchases/damages"
            className="font-bold underline decoration-[#B45309]/50 underline-offset-2 hover:text-[#B45309] dark:hover:text-amber-100"
          >
            Purchases &rarr; Damages
          </Link>{" "}
          to generate a Supplier Debit Note before settlement.
        </p>
        <p className="mt-2.5 text-[12px] font-semibold text-[#047857] dark:text-emerald-400">
          Ready to post GRN for {poNumber}
        </p>
      </div>
    </aside>
  );
}
