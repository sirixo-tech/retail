"use client";

import { formatInr } from "@selfx/types";
import { Check, ChevronDown, Package, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { StoreItemOpt } from "./price-lists-types";

interface ProductComboboxProps {
  items: StoreItemOpt[];
  value: string;
  onChange: (item: StoreItemOpt | null) => void;
  placeholder?: string;
  disabled?: boolean;
  emptyMessage?: string;
  id?: string;
}

export function ProductCombobox({
  items,
  value,
  onChange,
  placeholder = "Search product by name, SKU, or barcode...",
  disabled = false,
  emptyMessage = "No matching products found.",
  id,
}: ProductComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIndex, setHighlightIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedItem = useMemo(
    () => items.find((it) => it.id === value) ?? null,
    [items, value],
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 60);
    const results: StoreItemOpt[] = [];
    for (const it of items) {
      const barcode = String(it.barcode ?? it.details?.barcode ?? it.plu_code ?? "").toLowerCase();
      const hay = `${it.name} ${it.sku} ${barcode} ${it.category ?? ""} ${it.brand ?? ""}`.toLowerCase();
      if (hay.includes(q)) {
        results.push(it);
        if (results.length >= 60) break;
      }
    }
    return results;
  }, [items, query]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  function openAndFocus() {
    if (disabled) return;
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 10);
  }

  function handleSelect(it: StoreItemOpt) {
    onChange(it);
    setQuery("");
    setOpen(false);
  }

  return (
    <div ref={containerRef} className="relative">
      <div
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={id ? `${id}-listbox` : undefined}
        onClick={() => {
          if (!disabled && !open) openAndFocus();
        }}
        className={`flex h-9 w-full items-center gap-2 rounded-xl border px-2.5 text-xs transition ${
          disabled
            ? "cursor-not-allowed border-line bg-surface-muted/70 text-ink-3 opacity-70"
            : open
              ? "border-accent bg-surface ring-2 ring-accent/15"
              : "cursor-pointer border-line bg-surface hover:border-accent/50"
        }`}
      >
        <Search size={13} className="shrink-0 text-ink-3" />
        {open ? (
          <input
            ref={inputRef}
            id={id}
            type="text"
            value={query}
            disabled={disabled}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setHighlightIndex((i) => Math.min(filteredItems.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHighlightIndex((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && filteredItems[highlightIndex]) {
                e.preventDefault();
                handleSelect(filteredItems[highlightIndex]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
              }
            }}
            placeholder={placeholder}
            className="h-full w-full min-w-0 bg-transparent text-xs text-ink outline-none placeholder:text-ink-3"
          />
        ) : (
          <button
            type="button"
            id={id}
            disabled={disabled}
            onClick={openAndFocus}
            className="flex h-full min-w-0 flex-1 items-center justify-between gap-2 text-left outline-none"
          >
            {selectedItem ? (
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                <span className="truncate font-semibold text-ink">{selectedItem.name}</span>
                <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                  {selectedItem.sku}
                </span>
              </span>
            ) : (
              <span className="truncate text-ink-3">{placeholder}</span>
            )}
          </button>
        )}

        {selectedItem && !disabled ? (
          <button
            type="button"
            aria-label="Clear selected product"
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
              setQuery("");
            }}
            className="shrink-0 rounded-md p-0.5 text-ink-3 hover:bg-surface-muted hover:text-ink"
          >
            <X size={13} />
          </button>
        ) : (
          <ChevronDown
            size={13}
            className={`shrink-0 text-ink-3 transition-transform ${open ? "rotate-180" : ""}`}
          />
        )}
      </div>

      {open && !disabled ? (
        <div
          id={id ? `${id}-listbox` : undefined}
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-72 overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-xl"
        >
          {filteredItems.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-3 py-6 text-center text-xs text-ink-3">
              <Package size={16} className="opacity-60" />
              <span>{emptyMessage}</span>
            </div>
          ) : (
            filteredItems.map((it, idx) => {
              const isSelected = it.id === value;
              const isHighlighted = idx === highlightIndex;
              const baseSelling = Number(it.selling_price_paise ?? 0);
              const cost = Number(it.cost_paise ?? 0);
              const barcode = it.barcode ?? it.details?.barcode ?? null;
              return (
                <button
                  key={it.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(it);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition ${
                    isSelected
                      ? "bg-accent-soft/70 text-ink"
                      : isHighlighted
                        ? "bg-surface-muted text-ink"
                        : "text-ink hover:bg-surface-muted/70"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-ink">{it.name}</span>
                      {isSelected ? <Check size={12} className="shrink-0 text-accent" /> : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-3">
                      <span className="font-mono text-ink-2">{it.sku}</span>
                      {barcode ? <span className="font-mono">· {barcode}</span> : null}
                      {it.category ? (
                        <span className="rounded bg-bg px-1.5 py-0.5 text-[10px] text-ink-2">
                          {it.category}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="text-xs font-semibold text-ink">
                      {baseSelling > 0 ? formatInr(baseSelling) : "—"}
                    </div>
                    <div className="text-[10px] text-ink-3">
                      {cost > 0 ? `Cost ${formatInr(cost)}` : "No cost set"}
                    </div>
                  </div>
                </button>
              );
            })
          )}
          {items.length > 60 && !query.trim() ? (
            <div className="border-t border-line px-2.5 pt-1.5 pb-1 text-center text-[10.5px] text-ink-3">
              Showing first 60 of {items.length} products — type to filter all SKUs
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
