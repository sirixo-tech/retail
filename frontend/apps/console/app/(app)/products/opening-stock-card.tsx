"use client";

import { AlertTriangle, Store, Warehouse } from "lucide-react";

export interface OpeningStockLocation {
  id: string;
  name: string;
  kind: "store" | "warehouse";
  is_default?: boolean;
  accepts_online_orders?: boolean;
  code?: string | null;
}

export interface OpeningStockCardProps {
  locations: OpeningStockLocation[];
  quantities: Record<string, string>;
  onChange: (locationId: string, qty: string) => void;
  unitLabel?: string;
  /** When true, omits the outer section card & header for clean embedding inside an expandable drawer. */
  embedded?: boolean;
}

export function WarehouseOnlyGuardrailBanner({
  totalWarehouseQty,
  unitLabel = "units",
}: {
  totalWarehouseQty: number;
  unitLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-xl border border-amber-300/80 bg-amber-50 px-3.5 py-3 text-[12.5px] leading-relaxed text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-100"
    >
      <AlertTriangle
        size={16}
        className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
      />
      <div className="space-y-0.5">
        <p className="font-semibold">
          Warehouse-only opening stock ({totalWarehouseQty} {unitLabel})
        </p>
        <p className="text-[12px] text-amber-900/90 dark:text-amber-200/90">
          Retail Store POS stock will start at 0. Units placed only in a Warehouse
          are stored in Warehouse Inventory — transfer units to a Retail Store (or
          Quick Restock) to sell on POS.
        </p>
      </div>
    </div>
  );
}

/**
 * Atomic Opening Stock Card:
 * Shows active Retail Stores ("POS Ready") and Warehouses ("Warehouse · Transfer for POS")
 * with a Warehouse-only POS guardrail banner.
 */
export function OpeningStockCard({
  locations,
  quantities,
  onChange,
  unitLabel = "units",
  embedded = false,
}: OpeningStockCardProps) {
  let totalRetailStoreQty = 0;
  let totalWarehouseQty = 0;
  for (const loc of locations) {
    const qty = Number(quantities[loc.id] ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (loc.kind === "warehouse") {
      totalWarehouseQty += qty;
    } else {
      totalRetailStoreQty += qty;
    }
  }
  const showWarehouseOnlyWarning =
    totalWarehouseQty > 0 && totalRetailStoreQty === 0;

  const content = (
    <>
      {!embedded ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
          <div>
            <h3 className="text-[15px] font-semibold text-ink">Opening Stock</h3>
            <p className="mt-0.5 text-xs text-ink-2">
              Allocate initial quantities across your Retail Stores and Warehouses.
              Stock posts atomically when you save this product and stays in sync
              with <code className="font-mono text-ink">/products/opening</code>.
            </p>
          </div>
          {(totalRetailStoreQty > 0 || totalWarehouseQty > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
              {totalRetailStoreQty > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                  POS Ready: {totalRetailStoreQty} {unitLabel}
                </span>
              )}
              {totalWarehouseQty > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                  Warehouse: {totalWarehouseQty} {unitLabel}
                </span>
              )}
            </div>
          )}
        </div>
      ) : null}

      {locations.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-bg/60 p-4 text-xs text-ink-2">
          No active Retail Stores or Warehouses found yet.
        </div>
      ) : (
        <div className={`grid gap-3 ${embedded ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3"}`}>
          {locations.map((loc) => {
            const isWh = loc.kind === "warehouse";
            const Icon = isWh ? Warehouse : Store;
            const val = quantities[loc.id] ?? "";
            const hasVal = val !== "" && Number(val) > 0;
            return (
              <div
                key={loc.id}
                className={`rounded-xl border p-3.5 transition ${
                  hasVal
                    ? isWh
                      ? "border-amber-400/80 bg-amber-50/35 dark:border-amber-600/70 dark:bg-amber-950/25"
                      : "border-emerald-400/80 bg-emerald-50/35 dark:border-emerald-600/70 dark:bg-emerald-950/25"
                    : "border-line bg-surface hover:border-accent/40"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className={`grid size-8 shrink-0 place-items-center rounded-lg ${
                      isWh
                        ? "bg-amber-100/80 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
                        : "bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                    }`}
                  >
                    <Icon size={15} />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <p
                        className="truncate text-[13px] font-semibold text-ink"
                        title={loc.name}
                      >
                        {loc.name}
                      </p>
                      {!isWh && loc.is_default ? (
                        <span className="shrink-0 rounded bg-bg px-1.5 py-0.5 text-[10px] font-medium text-ink-3 border border-line">
                          Primary
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {isWh ? (
                        <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                          Warehouse · Transfer for POS
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                          POS Ready
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="relative mt-2.5">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={val}
                    onChange={(e) => onChange(loc.id, e.target.value)}
                    placeholder="0"
                    aria-label={`Opening stock for ${loc.name}`}
                    className="h-9.5 w-full rounded-xl border border-line bg-bg pl-3 pr-14 text-sm font-medium tabular-nums text-ink outline-none focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-ink-3">
                    {unitLabel}
                  </span>
                </div>

                <p className="mt-1.5 text-[11px] leading-snug text-ink-3">
                  {isWh
                    ? loc.accepts_online_orders
                      ? "Warehouse inventory (online-enabled). Transfer to a Retail Store for Counter POS."
                      : "Stored in Warehouse inventory. Transfer to a Retail Store to sell at Counter POS."
                    : "Immediately sellable on Counter POS & Storefront."}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {showWarehouseOnlyWarning ? (
        <WarehouseOnlyGuardrailBanner
          totalWarehouseQty={totalWarehouseQty}
          unitLabel={unitLabel}
        />
      ) : null}
    </>
  );

  if (embedded) {
    return <div className="space-y-3">{content}</div>;
  }

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
      {content}
    </section>
  );
}
