"use client";

import { Building2, CheckCircle2, FolderOpen, LayoutGrid, Search, Store, Tag, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

const AVATAR_PALETTE = [
  "bg-emerald-500 text-white",
  "bg-amber-500 text-white",
  "bg-sky-500 text-white",
  "bg-pink-500 text-white",
  "bg-blue-500 text-white",
  "bg-teal-500 text-white",
  "bg-rose-500 text-white",
  "bg-violet-600 text-white",
  "bg-green-500 text-white",
  "bg-orange-500 text-white",
];

function avatarColor(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) % AVATAR_PALETTE.length;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

export interface PickerDrawerOption {
  value: string;
  label: string;
  badge?: string;
}

export function PosPickerDrawer({
  open,
  kind,
  options,
  richOptions,
  value,
  showAllOption = true,
  footerLink,
  onSelect,
  onClose,
}: {
  open: boolean;
  kind: "category" | "brand" | "branch";
  options?: string[];
  richOptions?: PickerDrawerOption[];
  value: string;
  showAllOption?: boolean;
  footerLink?: { href: string; label: string };
  onSelect: (next: string) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setSearch("");
      return;
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const normalizedOptions = useMemo<PickerDrawerOption[]>(() => {
    if (richOptions) return richOptions;
    return (options ?? []).map((o) => ({ value: o, label: o }));
  }, [options, richOptions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return normalizedOptions;
    return normalizedOptions.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.badge ? o.badge.toLowerCase().includes(q) : false),
    );
  }, [normalizedOptions, search]);

  if (!open) return null;

  const title =
    kind === "category" ? "Category" : kind === "brand" ? "Brand" : "Branch";
  const allLabel =
    kind === "category"
      ? "All Categories"
      : kind === "brand"
        ? "All Brands"
        : "All Branches";
  const count = normalizedOptions.length;
  const countLabel =
    kind === "category"
      ? `${count} ${count === 1 ? "category" : "categories"}`
      : kind === "brand"
        ? `${count} ${count === 1 ? "brand" : "brands"}`
        : `${count} ${count === 1 ? "branch" : "branches"}`;
  const searchPlaceholder =
    kind === "category"
      ? "Search Categories"
      : kind === "brand"
        ? "Search Brands"
        : "Search Branches";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Select ${title}`}
      className="fixed inset-0 z-50 flex bg-slate-950/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[340px] flex-col overflow-hidden bg-surface shadow-2xl"
      >
        {/* Gradient Header */}
        <div className="flex items-center justify-between bg-gradient-to-r from-[#6D28D9] via-[#7C3AED] to-[#A78BFA] px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 backdrop-blur-xs">
              {kind === "category" ? (
                <FolderOpen className="h-5 w-5" />
              ) : kind === "brand" ? (
                <Tag className="h-5 w-5" />
              ) : (
                <Store className="h-5 w-5" />
              )}
            </span>
            <div>
              <h2 className="text-[17px] font-bold leading-tight">{title}</h2>
              <p className="text-[12px] text-white/80">{countLabel}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label={`Close ${title} drawer`}
            onClick={onClose}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search Field */}
        <div className="border-b border-line p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              ref={inputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="h-11 w-full rounded-[12px] border border-line bg-surface pr-3.5 pl-10 text-[13.5px] text-ink outline-none transition focus:border-[#6D28D9] focus:ring-2 focus:ring-[#6D28D9]/15"
            />
          </div>
        </div>

        {/* Scrollable List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {showAllOption ? (
            <button
              type="button"
              onClick={() => {
                onSelect("all");
                onClose();
              }}
              className={`flex min-h-[48px] w-full cursor-pointer items-center justify-between rounded-[14px] border px-3.5 py-2.5 text-left transition ${
                value === "all"
                  ? "border-[#6D28D9]/40 bg-[#F1EAFE]/70 text-[#5B21B6] dark:bg-violet-950/50 dark:text-violet-200"
                  : "border-transparent text-ink hover:bg-surface-muted"
              }`}
            >
              <span className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F1EAFE] text-[#6D28D9] dark:bg-violet-950/60 dark:text-violet-300">
                  <LayoutGrid className="h-4 w-4" />
                </span>
                <span className="text-[14px] font-semibold">{allLabel}</span>
              </span>
              {value === "all" ? (
                <CheckCircle2 className="h-4 w-4 text-[#6D28D9] dark:text-violet-300" />
              ) : null}
            </button>
          ) : null}

          {filtered.map((item) => {
            const active = value === item.value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => {
                  onSelect(item.value);
                  onClose();
                }}
                className={`flex min-h-[48px] w-full cursor-pointer items-center justify-between rounded-[14px] border px-3.5 py-2.5 text-left transition ${
                  active
                    ? "border-[#6D28D9]/40 bg-[#F1EAFE]/70 text-[#5B21B6] dark:bg-violet-950/50 dark:text-violet-200"
                    : "border-transparent text-ink hover:bg-surface-muted"
                }`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[13px] font-bold shadow-2xs ${avatarColor(item.label)}`}
                  >
                    {item.label.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-medium">{item.label}</span>
                    {item.badge ? (
                      <span className="mt-0.5 inline-block rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted">
                        {item.badge}
                      </span>
                    ) : null}
                  </span>
                </span>
                {active ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#6D28D9] dark:text-violet-300" />
                ) : null}
              </button>
            );
          })}

          {filtered.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-muted">
              No matching {kind === "category" ? "categories" : kind === "brand" ? "brands" : "branches"}.
            </p>
          ) : null}
        </div>

        {footerLink ? (
          <div className="border-t border-line p-3">
            <a
              href={footerLink.href}
              className="flex items-center justify-center gap-2 rounded-xl border border-line bg-surface-muted/50 px-3 py-2.5 text-xs font-semibold text-ink transition hover:border-[#6D28D9]/40 hover:text-[#6D28D9]"
            >
              <Building2 className="h-3.5 w-3.5" />
              {footerLink.label}
            </a>
          </div>
        ) : null}
      </div>
    </div>
  );
}
