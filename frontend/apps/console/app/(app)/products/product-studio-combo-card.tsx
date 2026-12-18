"use client";

import { formatInr } from "@selfx/types";
import { notify } from "@selfx/ui";
import { Boxes, Loader2, Minus, Plus, Search, Trash2, X } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { computeMaxBuildableCombos, normalizeProductType } from "./products-helpers";
import type { ComboComponentDraft, Item } from "./products-types";

export interface ProductStudioComboCardProps {
  comboComponents: ComboComponentDraft[];
  setComboComponents: Dispatch<SetStateAction<ComboComponentDraft[]>>;
  comboSearchQuery: string;
  setComboSearchQuery: (q: string) => void;
  comboSearchResults: Item[];
  comboSearching: boolean;
  onAddComponent: (item: Item) => void;
  sellingPricePaise: number;
  onApplyBundleCost: (costRs: string) => void;
}

export function ProductStudioComboCard({
  comboComponents,
  setComboComponents,
  comboSearchQuery,
  setComboSearchQuery,
  comboSearchResults,
  comboSearching,
  onAddComponent,
  sellingPricePaise,
  onApplyBundleCost,
}: ProductStudioComboCardProps) {
  const totalBundleCostPaise = comboComponents.reduce(
    (sum, c) => sum + Math.round((c.cost_paise ?? 0) * c.qty),
    0,
  );
  const totalComponentRetailPaise = comboComponents.reduce(
    (sum, c) => sum + Math.round((c.selling_price_paise ?? 0) * c.qty),
    0,
  );
  const maxBuildable = computeMaxBuildableCombos(comboComponents);
  const addedIds = new Set(comboComponents.map((c) => c.store_item_id));
  const shopperSavingsPaise =
    sellingPricePaise > 0 && totalComponentRetailPaise > sellingPricePaise
      ? totalComponentRetailPaise - sellingPricePaise
      : 0;
  const sellingBelowCost =
    sellingPricePaise > 0 &&
    totalBundleCostPaise > 0 &&
    sellingPricePaise < totalBundleCostPaise;

  function stepComponentQty(storeItemId: string, delta: number) {
    setComboComponents((prev) =>
      prev.map((row) => {
        if (row.store_item_id !== storeItemId) return row;
        const nextQty = Math.max(1, Number((row.qty + delta).toFixed(3)));
        return { ...row, qty: nextQty };
      }),
    );
  }

  return (
    <div className="space-y-4">
      {/* Section Sub-Header with Max Buildable Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[13.5px] font-semibold text-ink">Bundle Items</h3>
          <p className="text-[11.5px] text-ink-2">
            Pick existing store products and set exact pack quantities. Component stock deducts automatically on every sale.
          </p>
        </div>
        {comboComponents.length > 0 ? (
          maxBuildable !== null ? (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                maxBuildable > 0
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                  : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300"
              }`}
            >
              Max buildable: {maxBuildable} {maxBuildable === 1 ? "pack" : "packs"}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-ink-2">
              Untracked component stock
            </span>
          )
        ) : null}
      </div>

      {/* Live Search Input */}
      <div className="relative">
        <Search
          size={15}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3"
        />
        <input
          value={comboSearchQuery}
          onChange={(e) => setComboSearchQuery(e.target.value)}
          placeholder="Search store products by name, SKU, or barcode to pack into this bundle..."
          className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-9 text-xs text-ink outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
        />
        {comboSearching ? (
          <Loader2
            size={14}
            className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-accent"
          />
        ) : comboSearchQuery ? (
          <button
            type="button"
            onClick={() => setComboSearchQuery("")}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-3 hover:text-ink"
          >
            <X size={14} />
          </button>
        ) : null}
      </div>

      {/* Search Candidate Results */}
      <div className="max-h-56 overflow-y-auto rounded-xl border border-line bg-bg/50 divide-y divide-line">
        {comboSearchResults.length === 0 ? (
          <div className="p-4 text-center text-xs text-ink-3">
            {comboSearching
              ? "Searching store products..."
              : "No matching products found. Try another product name, SKU, or barcode."}
          </div>
        ) : (
          comboSearchResults.map((it) => {
            const liveQty = Number(it.on_hand || 0);
            const reorderLvl = Number(it.reorder_point ?? 0);
            const isService = normalizeProductType(it) === "Service";
            const isUntracked = !isService && it.track_stock === false;
            const isLowStock =
              !isService &&
              !isUntracked &&
              liveQty > 0 &&
              reorderLvl > 0 &&
              liveQty <= reorderLvl;
            const isAdded = addedIds.has(it.id);

            const stockBadgeClass = isService
              ? "border border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-300"
              : isUntracked
                ? "border border-line bg-surface-muted text-ink-2"
                : liveQty <= 0
                  ? "border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300"
                  : isLowStock
                    ? "border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300"
                    : "border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300";

            const stockBadgeLabel = isService
              ? "Service"
              : isUntracked
                ? "Untracked"
                : liveQty <= 0
                  ? "0 out of stock"
                  : `${liveQty} ${it.unit_short || "in stock"}`;

            return (
              <div
                key={it.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs transition hover:bg-surface"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink">{it.name}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-2 tabular-nums">
                    <span className="font-mono">{it.sku}</span>
                    <span>·</span>
                    <span>Cost: {formatInr(it.cost_paise ?? 0)}</span>
                    {it.selling_price_paise != null ? (
                      <>
                        <span>·</span>
                        <span>Price: {formatInr(it.selling_price_paise)}</span>
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${stockBadgeClass}`}
                  >
                    {stockBadgeLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => onAddComponent(it)}
                    className={`inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[11.5px] font-semibold transition ${
                      isAdded
                        ? "border border-accent/30 bg-accent-soft text-accent hover:opacity-90"
                        : "bg-accent text-accent-ink hover:opacity-95"
                    }`}
                  >
                    <Plus size={12} />
                    {isAdded ? "+1 More" : "Add"}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Bundle Items Table */}
      {comboComponents.length > 0 ? (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-line bg-surface-muted/70 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                  <th className="px-3 py-2">Product</th>
                  <th className="px-2.5 py-2">Qty in Pack</th>
                  <th className="px-2.5 py-2">Live Stock</th>
                  <th className="px-2.5 py-2">Unit Cost</th>
                  <th className="px-2.5 py-2">Line Cost</th>
                  <th className="px-2.5 py-2 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {comboComponents.map((c) => {
                  const onHand = Number(c.on_hand ?? 0);
                  const isUntracked = !c.is_service && c.track_stock === false;
                  const buildableFromRow =
                    c.is_service || c.track_stock === false
                      ? null
                      : c.qty > 0
                        ? Math.floor(Math.max(0, onHand) / c.qty)
                        : 0;
                  const lineCostPaise = Math.round((c.cost_paise ?? 0) * c.qty);

                  return (
                    <tr key={c.store_item_id} className="hover:bg-bg/40">
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-ink">{c.name}</p>
                        <p className="font-mono text-[11px] text-ink-3">{c.sku}</p>
                      </td>
                      <td className="px-2.5 py-2.5">
                        <div className="inline-flex items-center overflow-hidden rounded-lg border border-line bg-bg">
                          <button
                            type="button"
                            disabled={c.qty <= 1}
                            onClick={() => stepComponentQty(c.store_item_id, -1)}
                            aria-label={`Decrease quantity of ${c.name}`}
                            className="grid size-8 place-items-center text-ink-2 transition hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Minus size={12} />
                          </button>
                          <input
                            type="number"
                            step="any"
                            min="0.01"
                            value={c.qty}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setComboComponents((prev) =>
                                prev.map((row) =>
                                  row.store_item_id === c.store_item_id
                                    ? { ...row, qty: Number.isFinite(val) && val > 0 ? val : 0 }
                                    : row,
                                ),
                              );
                            }}
                            aria-label={`Quantity of ${c.name}`}
                            className="num h-8 w-14 border-x border-line bg-surface px-1.5 text-center text-xs font-semibold text-ink outline-none focus:border-accent"
                          />
                          <button
                            type="button"
                            onClick={() => stepComponentQty(c.store_item_id, 1)}
                            aria-label={`Increase quantity of ${c.name}`}
                            className="grid size-8 place-items-center text-ink-2 transition hover:bg-surface hover:text-ink"
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                      </td>
                      <td className="px-2.5 py-2.5 tabular-nums">
                        {c.is_service ? (
                          <span className="inline-flex rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10.5px] font-semibold text-blue-700 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-300">
                            Service
                          </span>
                        ) : isUntracked ? (
                          <span className="inline-flex rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold text-ink-2">
                            Untracked
                          </span>
                        ) : (
                          <div>
                            <span
                              className={`font-semibold ${
                                onHand <= 0
                                  ? "text-rose-600 dark:text-rose-400"
                                  : onHand >= c.qty
                                    ? "text-emerald-700 dark:text-emerald-300"
                                    : "text-amber-700 dark:text-amber-300"
                              }`}
                            >
                              {onHand <= 0 ? "0 out of stock" : `${onHand} ${c.unit_short || "in stock"}`}
                            </span>
                            {buildableFromRow !== null ? (
                              <span className="block text-[10.5px] text-ink-3">
                                Makes {buildableFromRow} {buildableFromRow === 1 ? "pack" : "packs"}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="num px-2.5 py-2.5 text-ink-2">
                        {formatInr(c.cost_paise ?? 0)}
                      </td>
                      <td className="num px-2.5 py-2.5 font-semibold text-ink">
                        {formatInr(lineCostPaise)}
                      </td>
                      <td className="px-2.5 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setComboComponents((prev) =>
                              prev.filter((row) => row.store_item_id !== c.store_item_id),
                            )
                          }
                          className="rounded p-1 text-ink-3 hover:text-rose-600 cursor-pointer"
                          title="Remove from bundle"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Live Bundle Cost vs. Selling Price Comparison Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/70 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 tabular-nums">
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-3">
                  Bundle Cost
                </span>
                <span className="text-sm font-semibold text-ink">
                  {formatInr(totalBundleCostPaise)}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-3">
                  Items Retail Value
                </span>
                <span className="text-sm font-semibold text-ink-2">
                  {formatInr(totalComponentRetailPaise)}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-3">
                  Bundle Selling Price
                </span>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-sm font-semibold ${
                      sellingBelowCost
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-ink"
                    }`}
                  >
                    {sellingPricePaise > 0 ? formatInr(sellingPricePaise) : "Not set"}
                  </span>
                  {sellingBelowCost ? (
                    <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                      Below cost
                    </span>
                  ) : shopperSavingsPaise > 0 ? (
                    <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      Save {formatInr(shopperSavingsPaise)}
                    </span>
                  ) : null}
                </div>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-3">
                  Max Buildable
                </span>
                <span
                  className={`text-sm font-semibold ${
                    maxBuildable === null
                      ? "text-ink-2"
                      : maxBuildable > 0
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  {maxBuildable === null
                    ? "Untracked"
                    : `${maxBuildable} ${maxBuildable === 1 ? "pack" : "packs"}`}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onApplyBundleCost((totalBundleCostPaise / 100).toFixed(2));
                notify("Applied bundle cost to Purchase Cost.", "ok");
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-accent/30 bg-accent-soft px-3 text-[11.5px] font-semibold text-accent transition hover:opacity-90"
            >
              <Boxes size={13} />
              Use Bundle Cost
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-line bg-bg/40 p-4 text-center text-xs text-ink-2">
          No items added to this bundle yet. Search and pick store products above (e.g. 1× Shampoo + 1× Conditioner).
        </div>
      )}
    </div>
  );
}
