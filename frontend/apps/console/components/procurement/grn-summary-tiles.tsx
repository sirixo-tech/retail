"use client";

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);

export function GrnSummaryTiles({
  orderedUnits,
  goodUnits,
  exceptionUnits,
  goodValuePaise,
}: {
  orderedUnits: number;
  goodUnits: number;
  exceptionUnits: number;
  goodValuePaise: number;
}) {
  const ratio = orderedUnits > 0 ? Math.min(100, Math.round((goodUnits / orderedUnits) * 100)) : 0;

  return (
    <div
      aria-live="polite"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      {/* Ordered units */}
      <div className="rounded-[20px] border border-line bg-surface px-5 py-4 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
        <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
          Ordered units
        </p>
        <p className="num mt-2 text-[26px] font-bold leading-none tracking-tight text-ink">
          {orderedUnits}
        </p>
      </div>

      {/* Good units receiving (with thin progress bar) */}
      <div className="rounded-[20px] border border-line bg-surface px-5 py-4 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
        <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
          Good units receiving
        </p>
        <p className="num mt-2 text-[26px] font-bold leading-none tracking-tight text-[#047857] dark:text-emerald-400">
          {goodUnits}
        </p>
        <div
          role="progressbar"
          aria-valuenow={ratio}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Good units received percentage"
          className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#D1FAE5] dark:bg-emerald-950/60"
        >
          <div
            className="h-full rounded-full bg-[#047857] transition-all duration-300 dark:bg-emerald-400"
            style={{ width: `${ratio}%` }}
          />
        </div>
      </div>

      {/* Damaged / exception units */}
      <div className="rounded-[20px] border border-line bg-surface px-5 py-4 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
        <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
          Damaged / exception units
        </p>
        <p className="num mt-2 text-[26px] font-bold leading-none tracking-tight text-[#B45309] dark:text-amber-400">
          {exceptionUnits}
        </p>
      </div>

      {/* Payable stock value */}
      <div className="rounded-[20px] border border-line bg-surface px-5 py-4 shadow-[0_1px_2px_rgba(20,18,43,0.03)]">
        <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
          Payable stock value
        </p>
        <p className="num mt-2 text-[26px] font-bold leading-none tracking-tight text-ink">
          {inr(goodValuePaise)}
        </p>
      </div>
    </div>
  );
}
