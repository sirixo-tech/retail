"use client";

import { DatePicker, cn } from "@selfx/ui";
import { Minus, Plus } from "lucide-react";
import {
  computeGrnExpiryDate,
  getGrnLineBadge,
  type GrnExceptionType,
  type GrnLineDraft,
} from "./grn-helpers";
import { PoStatusPill } from "./po-status-pill";

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);

export function GrnLineCard({
  line,
  index,
  onChange,
}: {
  line: GrnLineDraft;
  index: number;
  onChange: (idx: number, patch: Partial<GrnLineDraft>) => void;
}) {
  const badge = getGrnLineBadge(line);
  const baseId = `grn-line-${line.id}`;

  return (
    <article className="rounded-[16px] border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(20,18,43,0.02)] transition hover:border-[#6D28D9]/30 sm:p-5">
      {/* Card Header: Product name, SKU + unit price, derived badge + received count */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 pb-3.5">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-bold text-ink">{line.name}</h3>
          <p className="mt-0.5 text-[12.5px] text-muted">
            SKU {line.sku || "—"} &middot; <span className="num">{inr(line.cost_paise)}</span> / unit
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <PoStatusPill label={badge.label} tone={badge.tone} />
          <span className="num text-[12.5px] font-semibold text-muted">
            {line.received_qty} of {line.ordered_qty} received
          </span>
        </div>
      </div>

      {/* Primary Fields Row (2 cols on mobile, 4 on sm, 7 on lg) */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {/* Ordered (read-only) */}
        <div>
          <label
            htmlFor={`${baseId}-ordered`}
            className="block text-[11px] font-bold uppercase tracking-[0.06em] text-muted"
          >
            Ordered
          </label>
          <input
            id={`${baseId}-ordered`}
            type="text"
            readOnly
            tabIndex={-1}
            value={line.ordered_qty}
            className="num mt-1.5 h-11 w-full rounded-[12px] border border-line bg-surface-muted/70 px-3.5 text-[14px] font-semibold text-muted outline-none dark:bg-slate-800/60"
          />
        </div>

        {/* Good Qty with − / + stepper */}
        <div>
          <label
            htmlFor={`${baseId}-good`}
            className="block text-[11px] font-bold uppercase tracking-[0.06em] text-muted"
          >
            Good qty
          </label>
          <div className="mt-1.5 flex h-11 items-center overflow-hidden rounded-[12px] border border-line bg-surface focus-within:border-[#6D28D9] focus-within:ring-2 focus-within:ring-[#6D28D9]/15">
            <button
              type="button"
              aria-label={`Decrease good quantity for ${line.name}`}
              onClick={() => onChange(index, { received_qty: Math.max(0, line.received_qty - 1) })}
              className="inline-flex h-full w-10 shrink-0 cursor-pointer items-center justify-center text-[#6D28D9] transition hover:bg-[#F1EAFE] focus:outline-none focus-visible:bg-[#F1EAFE] dark:text-violet-400 dark:hover:bg-violet-950/50"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <input
              id={`${baseId}-good`}
              type="number"
              min="0"
              step="1"
              value={line.received_qty}
              onChange={(e) =>
                onChange(index, { received_qty: Math.max(0, Number(e.target.value) || 0) })
              }
              className="num h-full w-full min-w-0 bg-transparent text-center text-[14px] font-bold text-ink outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <button
              type="button"
              aria-label={`Increase good quantity for ${line.name}`}
              onClick={() => onChange(index, { received_qty: line.received_qty + 1 })}
              className="inline-flex h-full w-10 shrink-0 cursor-pointer items-center justify-center text-[#6D28D9] transition hover:bg-[#F1EAFE] focus:outline-none focus-visible:bg-[#F1EAFE] dark:text-violet-400 dark:hover:bg-violet-950/50"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Exception select */}
        <div>
          <label
            htmlFor={`${baseId}-exception`}
            className="block text-[11px] font-bold uppercase tracking-[0.06em] text-muted"
          >
            Exception
          </label>
          <select
            id={`${baseId}-exception`}
            value={line.exception}
            onChange={(e) =>
              onChange(index, {
                exception: e.target.value as GrnExceptionType,
                exception_qty: e.target.value ? Math.max(1, line.exception_qty || 1) : 0,
              })
            }
            className="mt-1.5 h-11 w-full rounded-[12px] border border-line bg-surface px-3 text-[13.5px] font-medium text-ink outline-none transition focus:border-[#6D28D9] focus:ring-2 focus:ring-[#6D28D9]/15"
          >
            <option value="">None (Clean)</option>
            <option value="damaged">Damaged</option>
            <option value="short">Short</option>
            <option value="excess">Excess</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        {/* Exception Qty */}
        <div>
          <label
            htmlFor={`${baseId}-exception-qty`}
            className="block text-[11px] font-bold uppercase tracking-[0.06em] text-muted"
          >
            Exception qty
          </label>
          <input
            id={`${baseId}-exception-qty`}
            type="number"
            min="0"
            step="1"
            disabled={!line.exception}
            value={line.exception ? line.exception_qty : 0}
            onChange={(e) =>
              onChange(index, { exception_qty: Math.max(0, Number(e.target.value) || 0) })
            }
            className={cn(
              "num mt-1.5 h-11 w-full rounded-[12px] border border-line px-3.5 text-[14px] font-semibold outline-none transition focus:border-[#6D28D9] focus:ring-2 focus:ring-[#6D28D9]/15",
              line.exception
                ? "bg-surface text-ink"
                : "cursor-not-allowed bg-surface-muted/70 text-muted opacity-65 dark:bg-slate-800/60",
            )}
          />
        </div>

        {/* Batch # */}
        <div>
          <label
            htmlFor={`${baseId}-batch`}
            className="block text-[11px] font-bold uppercase tracking-[0.06em] text-muted"
          >
            Batch #
          </label>
          <input
            id={`${baseId}-batch`}
            type="text"
            value={line.batch_number}
            onChange={(e) => onChange(index, { batch_number: e.target.value })}
            placeholder="BATCH-01"
            className="mt-1.5 h-11 w-full rounded-[12px] border border-line bg-surface px-3.5 font-mono text-[13px] font-medium text-ink outline-none transition focus:border-[#6D28D9] focus:ring-2 focus:ring-[#6D28D9]/15"
          />
        </div>

        {/* Date of Mfg (auto-computes Expiry if product has Shelf Life) */}
        <div>
          <label
            htmlFor={`${baseId}-mfg`}
            className="block text-[11px] font-bold uppercase tracking-[0.06em] text-muted"
          >
            Date of Mfg
          </label>
          <div className="mt-1.5 [&>div>button]:h-11 [&>div>button]:rounded-[12px]">
            <DatePicker
              value={line.manufacturing_date || ""}
              onChange={(v) => {
                const autoExp = computeGrnExpiryDate(
                  v,
                  line.shelf_life_value,
                  line.shelf_life_unit,
                );
                onChange(index, {
                  manufacturing_date: v,
                  ...(autoExp ? { expires_on: autoExp } : {}),
                });
              }}
              placeholder="Mfg date"
            />
          </div>
        </div>

        {/* Expiry Date (shared DatePicker) */}
        <div>
          <label
            htmlFor={`${baseId}-expiry`}
            className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.06em] text-muted"
          >
            <span>Expiry date</span>
            {line.shelf_life_value ? (
              <span className="text-[9.5px] font-semibold normal-case text-emerald-600 dark:text-emerald-400">
                +{line.shelf_life_value}{" "}
                {(line.shelf_life_unit || "days").slice(0, 1)}
              </span>
            ) : null}
          </label>
          <div className="mt-1.5 [&>div>button]:h-11 [&>div>button]:rounded-[12px]">
            <DatePicker
              value={line.expires_on}
              onChange={(v) => onChange(index, { expires_on: v })}
              placeholder="Select date"
            />
          </div>
        </div>
      </div>

      {/* Inspector Note (full-width second row) */}
      <div className="mt-3.5">
        <label
          htmlFor={`${baseId}-note`}
          className="block text-[11px] font-bold uppercase tracking-[0.06em] text-muted"
        >
          Inspector note
        </label>
        <input
          id={`${baseId}-note`}
          type="text"
          value={line.notes}
          onChange={(e) => onChange(index, { notes: e.target.value })}
          placeholder="Seal / packaging note"
          className="mt-1.5 h-11 w-full rounded-[12px] border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-[#6D28D9] focus:ring-2 focus:ring-[#6D28D9]/15"
        />
      </div>
    </article>
  );
}
