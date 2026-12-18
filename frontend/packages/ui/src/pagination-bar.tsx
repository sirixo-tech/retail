"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

export interface PaginationBarProps {
  page: number;
  perPage: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  className?: string;
}

export function PaginationBar({
  page,
  perPage,
  total,
  onPageChange,
  className = "",
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, perPage)));
  const current = Math.min(Math.max(1, page), totalPages);
  const start = total === 0 ? 0 : (current - 1) * perPage + 1;
  const end = Math.min(total, current * perPage);

  // Build compact page number list with ellipses
  const pages: (number | "...")[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (current > 3) pages.push("...");
    for (let i = Math.max(2, current - 1); i <= Math.min(totalPages - 1, current + 1); i++) {
      pages.push(i);
    }
    if (current < totalPages - 2) pages.push("...");
    pages.push(totalPages);
  }

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-[13px] ${className}`}
    >
      <p className="text-muted tabular-nums">
        {total === 0 ? "Showing 0 results" : `Showing ${start}–${end} of ${total}`}
      </p>

      <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-2xs">
        <button
          type="button"
          disabled={current <= 1}
          onClick={() => onPageChange(current - 1)}
          className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12.5px] font-medium text-muted transition hover:bg-surface-muted hover:text-ink disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronLeft className="size-3.5" />
          <span>Previous</span>
        </button>

        {pages.map((p, idx) =>
          p === "..." ? (
            <span key={`e-${idx}`} className="px-2 text-xs text-faint">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p)}
              aria-current={p === current ? "page" : undefined}
              className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-[12.5px] font-semibold tabular-nums transition cursor-pointer ${
                p === current
                  ? "bg-accent text-accent-ink shadow-2xs"
                  : "text-ink/80 hover:bg-surface-muted hover:text-ink"
              }`}
            >
              {p}
            </button>
          ),
        )}

        <button
          type="button"
          disabled={current >= totalPages}
          onClick={() => onPageChange(current + 1)}
          className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12.5px] font-medium text-muted transition hover:bg-surface-muted hover:text-ink disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
        >
          <span>Next</span>
          <ChevronRight className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
