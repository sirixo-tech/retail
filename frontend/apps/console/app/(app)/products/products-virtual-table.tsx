"use client";

import { formatInr } from "@selfx/types";
import { InfoTooltip, PaginationBar } from "@selfx/ui";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Ban,
  Barcode,
  Copy,
  Edit3,
  Eye,
  Languages,
  MoreHorizontal,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRef, type Dispatch, type SetStateAction } from "react";
import type { Item } from "./products-types";

const VIRTUALIZE_ROW_THRESHOLD = 40;

export type ProductsVirtualTableProps = {
  paginatedShown: Item[];
  totalShown: number;
  safeProductsPage: number;
  productsPerPage: number;
  setProductsPerPage: (perPage: number) => void;
  setProductsPage: (page: number) => void;
  openActionMenuId: string | null;
  setOpenActionMenuId: Dispatch<SetStateAction<string | null>>;
  onToggleAvailability: (item: Item) => void;
  onPatchProduct: (itemId: string, body: Record<string, unknown>) => void;
  onPrintLabel: (item: Item) => void;
  onEditProduct: (item: Item) => void;
  onTranslateProduct: (item: Item) => void;
  onDuplicateProduct: (item: Item) => void;
  onRequestDeleteProduct: (item: Item) => void;
};

export function ProductsVirtualTable({
  paginatedShown,
  totalShown,
  safeProductsPage,
  productsPerPage,
  setProductsPerPage,
  setProductsPage,
  openActionMenuId,
  setOpenActionMenuId,
  onToggleAvailability,
  onPatchProduct,
  onPrintLabel,
  onEditProduct,
  onTranslateProduct,
  onDuplicateProduct,
  onRequestDeleteProduct,
}: ProductsVirtualTableProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const shouldVirtualize = paginatedShown.length > VIRTUALIZE_ROW_THRESHOLD;

  const rowVirtualizer = useVirtualizer({
    count: shouldVirtualize ? paginatedShown.length : 0,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 68,
    overscan: 8,
  });

  const virtualItems = shouldVirtualize ? rowVirtualizer.getVirtualItems() : [];
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? rowVirtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end
      : 0;

  const renderRow = (item: Item, virtualIndex?: number) => {
    const qty = Number(item.on_hand || 0);
    const reorder = Number(item.reorder_point || 0);
    const isLow = qty <= reorder && reorder > 0;
    const isAvail = item.is_available !== false;

    return (
      <tr
        key={item.id}
        data-index={virtualIndex}
        ref={virtualIndex !== undefined ? rowVirtualizer.measureElement : undefined}
        className="transition hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
      >
        <td className="px-5 py-3.5">
          <div className="flex items-center gap-3">
            {item.image ? (
              <img
                src={item.image}
                alt={item.name}
                className="h-10 w-10 shrink-0 rounded-[8px] border border-line object-cover"
              />
            ) : (
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[8px] bg-indigo-50 font-semibold text-indigo-600">
                {item.name.slice(0, 2).toUpperCase()}
              </span>
            )}
            <div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <p className="font-semibold text-ink">{item.name}</p>
                {item.variant_label ? (
                  <span className="inline-flex items-center rounded-md border border-accent/25 bg-accent-soft px-1.5 py-0.2 text-[10px] font-semibold text-accent">
                    Pack: {item.variant_label}
                  </span>
                ) : null}
                {(typeof item.is_returnable === "boolean"
                  ? !item.is_returnable
                  : (item.details as Record<string, unknown> | null)?.is_returnable === false) ? (
                  <span className="inline-flex items-center gap-0.5 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
                    <Ban size={10} />
                    Non-Returnable
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-muted">
                {item.unit_short ? `Unit: ${item.unit_short}` : "Standard item"}
                {item.gst_bps ? ` · GST ${(item.gst_bps / 100).toFixed(0)}%` : ""}
              </p>
            </div>
          </div>
        </td>
        <td className="num py-3.5 pr-4 font-mono font-semibold text-slate-700 dark:text-slate-300">
          {item.sku}
        </td>
        <td className="py-3.5 pr-4">
          <span className="font-medium text-ink">{item.category ?? "—"}</span>
          {item.sub_category ? (
            <span className="block text-[11px] text-muted">↳ {item.sub_category}</span>
          ) : null}
        </td>
        <td className="py-3.5 pr-4 text-muted">{item.brand ?? "—"}</td>
        <td className="num py-3.5 pr-4 text-muted">{formatInr(item.cost_paise ?? 0)}</td>
        <td className="num py-3.5 pr-4 font-semibold text-ink">
          <div>
            {item.selling_price_paise == null ? "—" : formatInr(item.selling_price_paise)}
          </div>
          {item.mrp_paise != null &&
          item.selling_price_paise != null &&
          item.mrp_paise > item.selling_price_paise ? (
            <div className="mt-0.5 flex items-center gap-1.5">
              <span className="text-[11px] font-normal text-muted line-through">
                {formatInr(item.mrp_paise)}
              </span>
              <span className="rounded-full bg-emerald-50 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                {Math.round(
                  ((item.mrp_paise - item.selling_price_paise) / item.mrp_paise) * 100,
                )}
                % OFF
              </span>
            </div>
          ) : null}
        </td>
        <td className="py-3.5 pr-4">
          <span
            className={`num inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${
              qty <= 0
                ? "bg-rose-50 text-rose-700"
                : isLow
                  ? "bg-amber-50 text-amber-700"
                  : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {qty} {item.unit_short ?? ""}
          </span>
        </td>
        <td className="py-3.5 pr-4">
          <div className="inline-flex items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={isAvail}
              aria-label={`Toggle availability for ${item.name}`}
              title={
                isAvail
                  ? "Controls availability across Online Store, POS & Kiosk — click to mark Unavailable"
                  : "Controls availability across Online Store, POS & Kiosk — click to mark Available"
              }
              onClick={() => onToggleAvailability(item)}
              className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                isAvail ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-600"
              }`}
            >
              <span
                className={`inline-block size-4 rounded-full bg-white shadow-xs transition-transform ${
                  isAvail
                    ? "translate-x-5 rtl:-translate-x-5"
                    : "translate-x-0.5 rtl:-translate-x-0.5"
                }`}
              />
            </button>
          </div>
        </td>
        <td className="py-3.5 pr-4">
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(item.fashion_enabled)}
            title={
              item.fashion_enabled
                ? "Fashion Mode ON — visible in Fashion Store"
                : "Fashion Mode OFF — click to enable"
            }
            onClick={() =>
              onPatchProduct(item.id, { fashion_enabled: !item.fashion_enabled })
            }
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition ${
              item.fashion_enabled
                ? "border-orange-200 bg-orange-50 text-[#ea580c] hover:bg-orange-100"
                : "border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                item.fashion_enabled ? "bg-[#ea580c]" : "bg-slate-400"
              }`}
            />
            {item.fashion_enabled ? "ON" : "OFF"}
          </button>
        </td>
        <td className="py-3.5 pr-4">
          <span
            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${
              item.status === "inactive"
                ? "bg-slate-100 text-slate-600"
                : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {item.status ?? "active"}
          </span>
        </td>
        <td className="px-5 py-3.5 text-right">
          <div className="relative inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setOpenActionMenuId(null);
                onPrintLabel(item);
              }}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100"
              title="Print label"
              aria-label={`Print label for ${item.name}`}
            >
              <Barcode size={14} />
            </button>
            <Link
              href={`/products/${item.id}`}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-slate-600 transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent"
              title="View Product Details"
              aria-label={`View ${item.name}`}
            >
              <Eye size={14} />
            </Link>
            <button
              type="button"
              onClick={() => onEditProduct(item)}
              className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-slate-600 transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent"
              title="Edit Product (Full Page)"
              aria-label={`Edit ${item.name}`}
            >
              <Edit3 size={14} />
            </button>
            <button
              type="button"
              onClick={() =>
                setOpenActionMenuId((prev) => (prev === item.id ? null : item.id))
              }
              className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-slate-600 transition hover:bg-bg hover:text-ink"
              title="More actions"
              aria-label={`More actions for ${item.name}`}
            >
              <MoreHorizontal size={14} />
            </button>

            {openActionMenuId === item.id ? (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setOpenActionMenuId(null)}
                />
                <div className="absolute end-0 top-9 z-30 w-40 rounded-xl border border-line bg-surface p-1 text-start shadow-xl">
                  <button
                    type="button"
                    onClick={() => onTranslateProduct(item)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium text-ink transition hover:bg-accent-soft hover:text-accent"
                  >
                    <Languages size={14} className="text-blue-600" />
                    <span>Translate</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDuplicateProduct(item)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium text-ink transition hover:bg-accent-soft hover:text-accent"
                  >
                    <Copy size={14} className="text-accent" />
                    <span>Duplicate</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenActionMenuId(null);
                      onRequestDeleteProduct(item);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium text-rose-600 transition hover:bg-rose-50"
                  >
                    <Trash2 size={14} />
                    <span>Delete</span>
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <section className="rounded-[16px] border border-line bg-surface shadow-[0_2px_8px_rgba(15,23,42,0.03)]">
      <div
        ref={scrollContainerRef}
        className={shouldVirtualize ? "max-h-[72vh] overflow-auto" : "overflow-x-auto"}
      >
        <table className="w-full text-left text-[13px]">
          <thead
            className={
              shouldVirtualize
                ? "sticky top-0 z-10 bg-surface shadow-[0_1px_0_var(--color-line)]"
                : undefined
            }
          >
            <tr className="border-b border-line bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:bg-slate-900/60 dark:text-slate-400">
              <th className="px-5 py-3.5">Product</th>
              <th className="py-3.5 pr-4">Code (SKU)</th>
              <th className="py-3.5 pr-4">Category</th>
              <th className="py-3.5 pr-4">Brand</th>
              <th className="py-3.5 pr-4">Cost</th>
              <th className="py-3.5 pr-4">Retail Price</th>
              <th className="py-3.5 pr-4">Quantity</th>
              <th
                className="py-3.5 pr-4"
                title="Controls availability across Online Store, POS & Kiosk"
              >
                <span className="inline-flex items-center">
                  Available
                  <InfoTooltip
                    side="bottom"
                    title="Channel Availability"
                    content="Controls availability across Online Store, POS & Kiosk"
                    className="normal-case tracking-normal"
                  />
                </span>
              </th>
              <th className="py-3.5 pr-4">Fashion Mode</th>
              <th className="py-3.5 pr-4">Status</th>
              <th className="px-5 py-3.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shouldVirtualize ? (
              <>
                {paddingTop > 0 ? (
                  <tr aria-hidden="true">
                    <td colSpan={11} style={{ height: `${paddingTop}px`, padding: 0, border: 0 }} />
                  </tr>
                ) : null}
                {virtualItems.map((virtualRow) => {
                  const item = paginatedShown[virtualRow.index];
                  return item ? renderRow(item, virtualRow.index) : null;
                })}
                {paddingBottom > 0 ? (
                  <tr aria-hidden="true">
                    <td
                      colSpan={11}
                      style={{ height: `${paddingBottom}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                ) : null}
              </>
            ) : (
              paginatedShown.map((item) => renderRow(item))
            )}
            {totalShown === 0 ? (
              <tr>
                <td className="px-5 py-12 text-center text-muted" colSpan={11}>
                  No matching products found. Click &ldquo;Create Product&rdquo; to add one.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {totalShown > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3.5">
          <div className="flex items-center gap-2 text-[12.5px] text-muted">
            <span>Rows per page</span>
            <select
              aria-label="Products per page"
              value={productsPerPage}
              onChange={(e) => setProductsPerPage(Number(e.target.value))}
              className="h-8 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
          <PaginationBar
            page={safeProductsPage}
            perPage={productsPerPage}
            total={totalShown}
            onPageChange={setProductsPage}
            className="border-t-0 pt-0 flex-1 justify-end sm:justify-between"
          />
        </div>
      ) : null}
    </section>
  );
}
