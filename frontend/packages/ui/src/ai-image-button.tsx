"use client";

import { ImagePlus, Loader2 } from "lucide-react";
import { cn } from "./cn";

export type AiImageEntity = "product" | "category" | "subcategory" | "brand";

const ENTITY_STYLES: Record<AiImageEntity, string> = {
  product:
    "border-teal-300 bg-teal-50 text-teal-800 hover:bg-teal-100 dark:border-teal-700/70 dark:bg-teal-950/60 dark:text-teal-200 dark:hover:bg-teal-900/60",
  category:
    "border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-700/70 dark:bg-sky-950/60 dark:text-sky-200 dark:hover:bg-sky-900/60",
  subcategory:
    "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-900/60",
  brand:
    "border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:border-rose-700/70 dark:bg-rose-950/60 dark:text-rose-200 dark:hover:bg-rose-900/60",
};

/**
 * Distinct per-entity AI image generation button with a dedicated non-sparkles icon (Part E3).
 */
export function AiImageButton({
  entity,
  label = "Generate Image",
  badge,
  loading = false,
  disabled = false,
  onClick,
  className,
}: {
  entity: AiImageEntity;
  label?: string;
  badge?: string;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12px] font-semibold transition cursor-pointer disabled:opacity-50",
        ENTITY_STYLES[entity],
        className
      )}
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
      ) : (
        <ImagePlus className="h-3.5 w-3.5 shrink-0" />
      )}
      <span>{label}</span>
      {badge && (
        <span className="ml-0.5 rounded-md bg-black/10 px-1.5 py-0.5 text-[10px] font-semibold dark:bg-white/10">
          {badge}
        </span>
      )}
    </button>
  );
}
