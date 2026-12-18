"use client";

import { cn } from "@selfx/ui";
import { useRef } from "react";

export interface StageTabItem {
  id: string;
  label: string;
  count: number;
}

export function PoStageTabs({
  tabs,
  activeId,
  onChange,
  ariaLabel = "Filter by stage",
}: {
  tabs: StageTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);

  function handleKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const nextIdx =
      e.key === "ArrowRight" ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
    onChange(tabs[nextIdx].id);
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[nextIdx]?.focus();
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar"
    >
      {tabs.map((tab, idx) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              "inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-4 text-[13px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/40",
              active
                ? "border-[#6D28D9] bg-[#6D28D9] text-white shadow-2xs"
                : "border-line bg-surface text-ink hover:border-[#6D28D9]/40 hover:bg-[#F1EAFE]/50 dark:hover:bg-violet-950/30",
            )}
          >
            <span>{tab.label}</span>
            <span
              className={cn(
                "num inline-flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold",
                active
                  ? "bg-white/20 text-white"
                  : "bg-surface-muted text-muted dark:bg-slate-800 dark:text-slate-300",
              )}
            >
              {tab.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
