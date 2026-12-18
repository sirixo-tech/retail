"use client";

import { cn } from "@selfx/ui";
import { LayoutGrid, List } from "lucide-react";

export type PoViewMode = "cards" | "list";

export function PoViewToggle({
  value,
  onChange,
}: {
  value: PoViewMode;
  onChange: (next: PoViewMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Switch layout view"
      className="inline-flex h-10 items-center rounded-[12px] border border-line bg-surface p-1 shadow-2xs"
    >
      <button
        type="button"
        role="radio"
        aria-checked={value === "cards"}
        onClick={() => onChange("cards")}
        className={cn(
          "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/40",
          value === "cards"
            ? "bg-[#6D28D9] text-white shadow-2xs"
            : "text-muted hover:text-ink",
        )}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        <span>Cards</span>
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={value === "list"}
        onClick={() => onChange("list")}
        className={cn(
          "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[9px] px-3 text-[13px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/40",
          value === "list"
            ? "bg-[#6D28D9] text-white shadow-2xs"
            : "text-muted hover:text-ink",
        )}
      >
        <List className="h-3.5 w-3.5" />
        <span>List</span>
      </button>
    </div>
  );
}
