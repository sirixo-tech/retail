"use client";

import { DatePicker, notify } from "@selfx/ui";
import { Plus, RefreshCw, Store, Trash2, Warehouse } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import {
  WarehouseOnlyGuardrailBanner,
  type OpeningStockLocation,
} from "./opening-stock-card";
import { computeExpiryFromShelfLife, randomCode } from "./products-helpers";
import type { VariantDraft } from "./products-types";

export interface ProductStudioVariantsMatrixProps {
  variants: VariantDraft[];
  setVariants: Dispatch<SetStateAction<VariantDraft[]>>;
  variantInputName: string;
  setVariantInputName: (name: string) => void;
  onAddVariantRow: (rawName: string) => boolean;
  onGenerateFashionVariants: () => void;
  fashionModeEnabled: boolean;
  hasFashionDimensions: boolean;
  prodCost: string;
  prodPrice: string;
  prodMrp: string;
  effectiveStockLocations: OpeningStockLocation[];
  isSingleStoreOnly: boolean;
  trackExpiry: boolean;
  unitShort: string;
  shelfLifeValue?: string;
  shelfLifeUnit?: string;
  isEditMode?: boolean;
}

const VARIANT_QUICK_PRESETS = [
  "250g",
  "500g",
  "1 kg",
  "2 kg",
  "5 kg",
  "10 kg",
  "S",
  "M",
  "L",
  "XL",
  "XXL",
] as const;

export function ProductStudioVariantsMatrix({
  variants,
  setVariants,
  variantInputName,
  setVariantInputName,
  onAddVariantRow,
  onGenerateFashionVariants,
  fashionModeEnabled,
  hasFashionDimensions,
  prodCost,
  prodPrice,
  prodMrp,
  effectiveStockLocations,
  isSingleStoreOnly,
  trackExpiry,
  unitShort,
  shelfLifeValue,
  shelfLifeUnit,
  isEditMode = false,
}: ProductStudioVariantsMatrixProps) {
  let variantTotalRetailQty = 0;
  let variantTotalWarehouseQty = 0;
  for (const v of variants) {
    for (const loc of effectiveStockLocations) {
      const q = Number(v.qty_by_loc[loc.id] ?? 0);
      if (!Number.isFinite(q) || q <= 0) continue;
      if (loc.kind === "warehouse") variantTotalWarehouseQty += q;
      else variantTotalRetailQty += q;
    }
  }
  const showVariantWhGuardrail =
    variantTotalWarehouseQty > 0 && variantTotalRetailQty === 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[13.5px] font-semibold text-ink">
              {isEditMode ? "Add New Sibling Variants" : "Variants & Opening Stock Matrix"}
            </h3>
            {variants.length > 0 ? (
              <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent tabular-nums">
                {variants.length} {variants.length === 1 ? "Variant" : "Variants"}
              </span>
            ) : null}
            {variantTotalRetailQty > 0 ? (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 tabular-nums dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                POS: {variantTotalRetailQty} {unitShort}
              </span>
            ) : null}
            {variantTotalWarehouseQty > 0 ? (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 tabular-nums dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                Warehouse: {variantTotalWarehouseQty} {unitShort}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-[11.5px] text-ink-2">
            Each variant saves with its own SKU, barcode, pricing, and Store / Warehouse opening stock in one step.
          </p>
        </div>

        {variants.length > 0 && (prodCost || prodPrice) ? (
          <button
            type="button"
            onClick={() => {
              setVariants((prev) =>
                prev.map((v) => ({
                  ...v,
                  cost: prodCost || v.cost,
                  price: prodPrice || v.price,
                  mrp: prodMrp || prodPrice || v.mrp,
                })),
              );
              notify("Applied default pricing to all variants.", "ok");
            }}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-[11.5px] font-semibold text-ink transition hover:border-accent/40 hover:bg-surface"
          >
            Apply Base Prices to All
          </button>
        ) : null}
      </div>

      {/* Quick-Add Preset Chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">
          Quick Add:
        </span>
        {VARIANT_QUICK_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              onAddVariantRow(preset);
            }}
            className="rounded-full border border-accent/25 bg-accent-soft/70 px-2.5 py-0.5 text-[11px] font-semibold text-accent transition hover:bg-accent-soft cursor-pointer"
          >
            + {preset}
          </button>
        ))}
        {fashionModeEnabled && hasFashionDimensions ? (
          <button
            type="button"
            onClick={onGenerateFashionVariants}
            className="rounded-full border border-orange-300 bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-orange-700 transition hover:bg-orange-100 cursor-pointer dark:border-orange-700/70 dark:bg-orange-950/50 dark:text-orange-300"
          >
            + Generate Sizes × Colors
          </button>
        ) : null}
      </div>

      {/* Custom Variant Input Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={variantInputName}
          onChange={(e) => setVariantInputName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (onAddVariantRow(variantInputName)) {
                setVariantInputName("");
              }
            }
          }}
          placeholder="Add variant size, weight, or color (e.g. 500g, 1 kg, Black / Large)..."
          className="h-9.5 min-w-[200px] flex-1 rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
        />
        <button
          type="button"
          onClick={() => {
            if (onAddVariantRow(variantInputName)) {
              setVariantInputName("");
            }
          }}
          className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
        >
          <Plus size={14} />
          <span>Add Variant</span>
        </button>
      </div>

      {/* Variant × Location Matrix Table */}
      {variants.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted/70 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                <th className="px-3 py-2.5 whitespace-nowrap">Variant</th>
                <th className="px-2.5 py-2.5 whitespace-nowrap">SKU</th>
                <th className="px-2.5 py-2.5 whitespace-nowrap">Barcode</th>
                <th className="px-2 py-2.5 whitespace-nowrap">Cost (₹)</th>
                <th className="px-2 py-2.5 whitespace-nowrap">Selling (₹)</th>
                <th className="px-2 py-2.5 whitespace-nowrap">MRP (₹)</th>
                {isSingleStoreOnly ? (
                  <th className="px-2.5 py-2.5 whitespace-nowrap">Opening Qty</th>
                ) : (
                  effectiveStockLocations.map((loc) => {
                    const isWh = loc.kind === "warehouse";
                    return (
                      <th
                        key={loc.id}
                        className="px-2 py-2 whitespace-nowrap align-top"
                        title={
                          isWh
                            ? `${loc.name} — Warehouse (Transfer for POS)`
                            : `${loc.name} — Retail Store (POS Ready)`
                        }
                      >
                        <div className="flex flex-col items-start gap-0.5 max-w-[110px]">
                          <span className="truncate w-full normal-case font-semibold text-ink text-[11px]">
                            {loc.name}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.2 text-[9.5px] font-semibold normal-case ${
                              isWh
                                ? "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
                                : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                            }`}
                          >
                            {isWh ? <Warehouse size={9} /> : <Store size={9} />}
                            {isWh ? "WH" : "POS"}
                          </span>
                        </div>
                      </th>
                    );
                  })
                )}
                {trackExpiry ? (
                  <>
                    <th className="px-2 py-2.5 whitespace-nowrap">Batch #</th>
                    <th className="px-2 py-2.5 whitespace-nowrap">Mfg Date</th>
                    <th className="px-2 py-2.5 whitespace-nowrap">Expiry</th>
                  </>
                ) : null}
                <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {variants.map((v, idx) => {
                const vPriceNum = Number(v.price || prodPrice || 0);
                const mrpInvalid = v.mrp.trim() !== "" && Number(v.mrp) < vPriceNum;
                return (
                  <tr key={v.id} className="hover:bg-bg/50">
                    <td className="px-3 py-2 align-top">
                      <input
                        value={v.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVariants((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, name: val } : item)),
                          );
                        }}
                        placeholder="Variant name"
                        className="h-8 w-28 rounded-lg border border-line bg-bg px-2 text-xs font-medium text-ink focus:border-accent focus:bg-surface focus:outline-none"
                      />
                      {v.attributes && Object.keys(v.attributes).length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {Object.entries(v.attributes).map(([k, val]) => (
                            <span
                              key={k}
                              className="rounded bg-surface-muted px-1.5 py-0.2 text-[10px] text-ink-2"
                            >
                              {k}: {val}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-2.5 py-2 align-top">
                      <div className="flex items-center gap-1">
                        <input
                          value={v.sku}
                          onChange={(e) => {
                            const val = e.target.value;
                            setVariants((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, sku: val } : item)),
                            );
                          }}
                          placeholder="SKU"
                          className="h-8 w-26 rounded-lg border border-line bg-bg px-2 font-mono text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setVariants((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, sku: randomCode("VAR") } : item,
                              ),
                            );
                          }}
                          title="Generate new SKU"
                          className="rounded p-1 text-ink-3 hover:text-ink cursor-pointer"
                        >
                          <RefreshCw size={12} />
                        </button>
                      </div>
                    </td>
                    <td className="px-2.5 py-2 align-top">
                      <input
                        value={v.barcode}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVariants((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, barcode: val } : item)),
                          );
                        }}
                        placeholder="EAN / UPC"
                        aria-label={`Barcode for ${v.name}`}
                        className="num h-8 w-26 rounded-lg border border-line bg-bg px-2 font-mono text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-2 align-top">
                      <input
                        type="number"
                        step="0.01"
                        value={v.cost}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVariants((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, cost: val } : item)),
                          );
                        }}
                        placeholder={prodCost || "0.00"}
                        className="num h-8 w-20 rounded-lg border border-line bg-bg px-2 text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-2 align-top">
                      <input
                        type="number"
                        step="0.01"
                        value={v.price}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVariants((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, price: val, mrp: item.mrp || val } : item,
                            ),
                          );
                        }}
                        placeholder={prodPrice || "0.00"}
                        className="num h-8 w-20 rounded-lg border border-line bg-bg px-2 text-xs font-semibold text-ink focus:border-accent focus:bg-surface focus:outline-none"
                      />
                    </td>
                    <td className="px-2 py-2 align-top">
                      <input
                        type="number"
                        step="0.01"
                        value={v.mrp}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVariants((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, mrp: val } : item)),
                          );
                        }}
                        placeholder={prodMrp || prodPrice || "0.00"}
                        className={`num h-8 w-20 rounded-lg border bg-bg px-2 text-xs text-ink focus:bg-surface focus:outline-none ${
                          mrpInvalid ? "border-rose-500" : "border-line focus:border-accent"
                        }`}
                      />
                    </td>
                    {effectiveStockLocations.map((loc) => (
                      <td key={loc.id} className="px-2 py-2 align-top">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={v.qty_by_loc[loc.id] ?? ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            setVariants((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      qty_by_loc: { ...item.qty_by_loc, [loc.id]: val },
                                    }
                                  : item,
                              ),
                            );
                          }}
                          placeholder="0"
                          aria-label={`Opening stock for ${v.name} at ${loc.name}`}
                          className="num h-8 w-16 rounded-lg border border-line bg-bg px-2 text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
                        />
                      </td>
                    ))}
                    {trackExpiry ? (
                      <>
                        <td className="px-2 py-2 align-top">
                          <input
                            value={v.batch_number}
                            onChange={(e) => {
                              const val = e.target.value;
                              setVariants((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, batch_number: val } : item,
                                ),
                              );
                            }}
                            placeholder="BT-01"
                            aria-label={`Batch number for ${v.name}`}
                            className="h-8 w-22 rounded-lg border border-line bg-bg px-2 text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <DatePicker
                            value={v.manufacturing_date}
                            onChange={(iso) => {
                              const autoExp = computeExpiryFromShelfLife(
                                iso,
                                shelfLifeValue,
                                shelfLifeUnit,
                              );
                              setVariants((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? {
                                        ...item,
                                        manufacturing_date: iso,
                                        expiry_date: autoExp || item.expiry_date,
                                      }
                                    : item,
                                ),
                              );
                            }}
                            placeholder="MFG"
                            triggerClassName="h-8 min-w-[122px] rounded-lg border-line bg-bg text-xs font-normal"
                          />
                        </td>
                        <td className="px-2 py-2 align-top">
                          <DatePicker
                            value={v.expiry_date}
                            onChange={(iso) =>
                              setVariants((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, expiry_date: iso } : item,
                                ),
                              )
                            }
                            placeholder="Expiry"
                            triggerClassName="h-8 min-w-[122px] rounded-lg border-line bg-bg text-xs font-normal"
                          />
                        </td>
                      </>
                    ) : null}
                    <td className="px-2.5 py-2 align-top text-right">
                      <button
                        type="button"
                        onClick={() => setVariants((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded p-1 text-ink-3 hover:text-rose-600 cursor-pointer"
                        title="Delete variant"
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
      ) : (
        <div className="rounded-xl border border-dashed border-line bg-bg/50 p-4 text-center">
          <p className="text-xs font-medium text-ink">
            Add at least one variant to build your Variant × Location Matrix.
          </p>
          <p className="mt-0.5 text-[11px] text-ink-3">
            Click any Quick Add chip above (e.g. 500g, 1 kg, M, L) or type a custom variant name.
          </p>
        </div>
      )}

      {showVariantWhGuardrail ? (
        <WarehouseOnlyGuardrailBanner
          totalWarehouseQty={variantTotalWarehouseQty}
          unitLabel={unitShort}
        />
      ) : null}
    </div>
  );
}
