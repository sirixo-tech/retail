"use client";

import { formatInr } from "@selfx/types";
import { Button, DEFAULT_BRAND_CONFIG } from "@selfx/ui";
import { Barcode, Languages, Loader2, Printer, Trash2, Wand2, X } from "lucide-react";
import Link from "next/link";
import { renderCode128Svg } from "../../lib/barcode-utils";
import { productBarcodeValue, randomCode } from "./products-helpers";
import {
  TRANSLATION_LANGUAGES,
  type BulkTranslateResult,
  type CategoryRow,
  type Item,
} from "./products-types";

export type ProductsQuickCreateModalProps = {
  quickModal: null | "category" | "subcategory" | "brand" | "unit";
  parents: CategoryRow[];
  prodCategoryId: string;
  setProdCategoryId: (id: string) => void;
  setProdSubCategoryId: (id: string) => void;
  setProdBrandId: (id: string) => void;
  setProdUnitId: (id: string) => void;
  onSend: (
    path: string,
    body: Record<string, unknown>,
    method?: "POST" | "PATCH",
  ) => Promise<unknown>;
  onClose: () => void;
};

export function ProductsQuickCreateModal({
  quickModal,
  parents,
  prodCategoryId,
  setProdCategoryId,
  setProdSubCategoryId,
  setProdBrandId,
  setProdUnitId,
  onSend,
  onClose,
}: ProductsQuickCreateModalProps) {
  if (!quickModal) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-[16px] border border-line bg-surface p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
          <h3 className="text-[15px] font-semibold capitalize text-ink">
            Quick Create {quickModal === "subcategory" ? "Sub Category" : quickModal}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-muted hover:bg-bg hover:text-ink"
          >
            <X size={17} />
          </button>
        </div>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            if (quickModal === "category") {
              void onSend("/api/v1/catalog/own/categories", {
                name: data.get("name"),
                code: data.get("code") || randomCode("CAT"),
                parent_id: null,
              }).then((res) => {
                if (res && typeof res === "object" && "id" in res && res.id) {
                  setProdCategoryId(String(res.id));
                }
                onClose();
              });
            } else if (quickModal === "subcategory") {
              void onSend("/api/v1/catalog/own/categories", {
                name: data.get("name"),
                code: data.get("code") || randomCode("SUB"),
                parent_id: data.get("parent_id") || prodCategoryId || parents[0]?.id,
              }).then((res) => {
                if (res && typeof res === "object" && "id" in res && res.id) {
                  setProdSubCategoryId(String(res.id));
                }
                onClose();
              });
            } else if (quickModal === "brand") {
              void onSend("/api/v1/catalog/own/brands", {
                name: data.get("name"),
                code: data.get("code") || randomCode("BRD"),
                description: data.get("description") || null,
              }).then((res) => {
                if (res && typeof res === "object" && "id" in res && res.id) {
                  setProdBrandId(String(res.id));
                }
                onClose();
              });
            } else if (quickModal === "unit") {
              void onSend("/api/v1/catalog/own/units", {
                name: data.get("name"),
                short_name: data.get("short_name"),
                operator: "*",
                operation_value: 1,
              }).then((res) => {
                if (res && typeof res === "object" && "id" in res && res.id) {
                  setProdUnitId(String(res.id));
                }
                onClose();
              });
            }
          }}
        >
          {quickModal === "subcategory" ? (
            <label className="block text-[13px] font-semibold text-ink">
              Parent Category <span className="text-rose-500">*</span>
              <select
                name="parent_id"
                required
                defaultValue={prodCategoryId || parents[0]?.id || ""}
                className="mt-1.5 h-10 w-full rounded-[8px] border border-line bg-bg px-3 text-sm font-normal"
              >
                {parents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="block text-[13px] font-semibold text-ink">
            Name <span className="text-rose-500">*</span>
            <input
              name="name"
              required
              placeholder={`Enter ${quickModal} name`}
              className="mt-1.5 h-10 w-full rounded-[8px] border border-line bg-bg px-3 text-sm font-normal"
            />
          </label>

          {quickModal === "unit" ? (
            <label className="block text-[13px] font-semibold text-ink">
              Short Name (Symbol) <span className="text-rose-500">*</span>
              <input
                name="short_name"
                required
                placeholder="e.g. pc, kg, box"
                className="mt-1.5 h-10 w-full rounded-[8px] border border-line bg-bg px-3 text-sm font-normal"
              />
            </label>
          ) : (
            <label className="block text-[13px] font-semibold text-ink">
              Code
              <input
                name="code"
                defaultValue={randomCode(quickModal.slice(0, 3).toUpperCase())}
                className="num mt-1.5 h-10 w-full rounded-[8px] border border-line bg-bg px-3 text-sm font-normal"
              />
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Save &amp; Select
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export type ProductsPrintLabelModalProps = {
  item: Item | null;
  storeName: string;
  brandAppName?: string;
  labelSize: "50x25" | "38x25" | "100x50" | "a4_24";
  setLabelSize: (size: "50x25" | "38x25" | "100x50" | "a4_24") => void;
  labelCopies: number;
  setLabelCopies: (copies: number) => void;
  labelShowStore: boolean;
  setLabelShowStore: (show: boolean) => void;
  labelShowPrice: boolean;
  setLabelShowPrice: (show: boolean) => void;
  labelPrintingBusy: boolean;
  onQueueThermal: () => void;
  onPrintQuick: () => void;
  onClose: () => void;
};

export function ProductsPrintLabelModal({
  item,
  storeName,
  brandAppName,
  labelSize,
  setLabelSize,
  labelCopies,
  setLabelCopies,
  labelShowStore,
  setLabelShowStore,
  labelShowPrice,
  setLabelShowPrice,
  labelPrintingBusy,
  onQueueThermal,
  onPrintQuick,
  onClose,
}: ProductsPrintLabelModalProps) {
  if (!item) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-emerald-50 text-emerald-700">
              <Barcode size={16} />
            </span>
            <div>
              <h3 className="text-[14.5px] font-semibold text-ink">Print Barcode Label</h3>
              <p className="text-[11px] text-muted truncate max-w-[260px]">{item.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-muted hover:bg-bg hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center">
            {labelShowStore ? (
              <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                {storeName || brandAppName || DEFAULT_BRAND_CONFIG.app_name}
              </p>
            ) : null}
            <p className="mt-1 line-clamp-1 text-sm font-semibold text-slate-900">{item.name}</p>
            <div id="quick-label-svg-box" className="my-2 flex w-48 items-center justify-center">
              {renderCode128Svg(productBarcodeValue(item), 160, 42)}
            </div>
            <p className="font-mono text-xs font-semibold tracking-[0.2em] text-slate-700">
              {productBarcodeValue(item)}
            </p>
            {labelShowPrice && item.selling_price_paise != null ? (
              <p className="mt-1 text-sm font-bold text-slate-900 num">
                MRP {formatInr(item.selling_price_paise)}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-muted">Label Size</span>
              <select
                value={labelSize}
                onChange={(e) =>
                  setLabelSize(e.target.value as "50x25" | "38x25" | "100x50" | "a4_24")
                }
                className="h-9 w-full rounded-lg border border-line bg-bg px-2.5 font-medium text-ink"
              >
                <option value="50x25">50 × 25 mm</option>
                <option value="38x25">38 × 25 mm</option>
                <option value="100x50">100 × 50 mm</option>
                <option value="a4_24">A4 (24-up)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-semibold text-muted">Copies</span>
              <input
                type="number"
                min={1}
                max={50}
                value={labelCopies}
                onChange={(e) =>
                  setLabelCopies(Math.min(50, Math.max(1, Number(e.target.value || 1))))
                }
                className="num h-9 w-full rounded-lg border border-line bg-bg px-2.5 font-semibold text-ink"
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5 text-xs">
            <label className="flex items-center gap-2 font-medium text-ink">
              <input
                type="checkbox"
                checked={labelShowStore}
                onChange={(e) => setLabelShowStore(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Show Store Name
            </label>
            <label className="flex items-center gap-2 font-medium text-ink">
              <input
                type="checkbox"
                checked={labelShowPrice}
                onChange={(e) => setLabelShowPrice(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Show Price
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
            <Link
              href="/products/labels"
              className="text-xs font-semibold text-accent hover:underline"
            >
              Open Barcodes &amp; Labels Studio &rarr;
            </Link>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={labelPrintingBusy}
                onClick={onQueueThermal}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-bg disabled:opacity-50"
              >
                {labelPrintingBusy ? <Loader2 size={13} className="animate-spin" /> : null}
                Queue Thermal
              </button>
              <button
                type="button"
                onClick={onPrintQuick}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Printer size={14} />
                Print Label
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export type ProductsTranslateModalProps = {
  item: Item | null;
  originalDescription: string;
  translateLang: string;
  onLanguageChange: (lang: string) => void;
  translatedName: string;
  setTranslatedName: (val: string) => void;
  translatedDesc: string;
  setTranslatedDesc: (val: string) => void;
  aiTranslating: boolean;
  savingTranslation: boolean;
  onRunAiTranslate: () => void;
  onSaveTranslation: () => void;
  onClose: () => void;
};

export function ProductsTranslateModal({
  item,
  originalDescription,
  translateLang,
  onLanguageChange,
  translatedName,
  setTranslatedName,
  translatedDesc,
  setTranslatedDesc,
  aiTranslating,
  savingTranslation,
  onRunAiTranslate,
  onSaveTranslation,
  onClose,
}: ProductsTranslateModalProps) {
  if (!item) return null;

  const langLabel =
    TRANSLATION_LANGUAGES.find((l) => l.code === translateLang)?.label ?? translateLang;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-accent-soft text-accent">
              <Languages size={16} />
            </span>
            <h3 className="text-[15px] font-semibold text-ink">Smart Product Translation</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex size-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-ink">Target Language</label>
            <select
              value={translateLang}
              onChange={(e) => onLanguageChange(e.target.value)}
              className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink focus:border-accent focus:outline-none"
            >
              {TRANSLATION_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl border border-line bg-bg/70 px-4 py-3">
            <p className="text-[11px] font-medium text-muted">Original Context</p>
            <p className="mt-1 text-sm font-semibold text-ink">{item.name}</p>
            {originalDescription ? (
              <p className="mt-1 text-xs text-muted line-clamp-2">{originalDescription}</p>
            ) : null}
          </div>

          <div className="rounded-xl border border-accent/20 bg-accent-soft/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-accent">
                Translation ({langLabel})
              </span>
              <button
                type="button"
                disabled={aiTranslating}
                onClick={onRunAiTranslate}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:bg-bg disabled:opacity-60"
              >
                {aiTranslating ? (
                  <Loader2 size={13} className="animate-spin text-accent" />
                ) : (
                  <Wand2 size={13} className="text-accent" />
                )}
                {aiTranslating ? "Translating..." : "AI Translate"}
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-accent">Name</label>
              <input
                type="text"
                value={translatedName}
                onChange={(e) => setTranslatedName(e.target.value)}
                placeholder={`Enter ${langLabel} name...`}
                className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-accent">Description</label>
              <textarea
                rows={3}
                value={translatedDesc}
                onChange={(e) => setTranslatedDesc(e.target.value)}
                placeholder={`Enter ${langLabel} description...`}
                className="w-full rounded-lg border border-line bg-surface p-2.5 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-faint">
              AI translation uses Super Admin&apos;s active AI provider.
            </p>
            <button
              type="button"
              disabled={savingTranslation || !translatedName.trim()}
              onClick={onSaveTranslation}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
            >
              {savingTranslation ? <Loader2 size={13} className="animate-spin" /> : null}
              Apply &amp; Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export type ProductsBulkTranslateModalProps = {
  open: boolean;
  itemsCount: number;
  bulkTranslateLang: string;
  onChangeLang: (lang: string) => void;
  bulkOverwrite: boolean;
  setBulkOverwrite: (overwrite: boolean) => void;
  bulkTranslating: boolean;
  bulkResult: BulkTranslateResult | null;
  onRunBulkTranslate: () => void;
  onClose: () => void;
};

export function ProductsBulkTranslateModal({
  open,
  itemsCount,
  bulkTranslateLang,
  onChangeLang,
  bulkOverwrite,
  setBulkOverwrite,
  bulkTranslating,
  bulkResult,
  onRunBulkTranslate,
  onClose,
}: ProductsBulkTranslateModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-accent-soft text-accent">
              <Languages size={16} />
            </span>
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Translate All Items</h3>
              <p className="text-[11px] text-muted">
                Bulk AI product localization ({itemsCount} catalog items)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-muted hover:bg-bg hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-ink">Target Language</label>
            <select
              value={bulkTranslateLang}
              onChange={(e) => onChangeLang(e.target.value)}
              className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm font-medium text-ink focus:border-accent focus:outline-none"
            >
              {TRANSLATION_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2.5 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5 text-xs font-medium text-ink">
            <input
              type="checkbox"
              checked={bulkOverwrite}
              onChange={(e) => setBulkOverwrite(e.target.checked)}
              className="h-4 w-4 rounded"
            />
            <span>Overwrite existing translations for this language</span>
          </label>

          {bulkResult ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs text-emerald-800 space-y-1">
              <p className="font-semibold">Bulk translation completed</p>
              <p>
                Translated: <b>{bulkResult.translated_count}</b> · Skipped:{" "}
                <b>{bulkResult.skipped_count}</b> · Total: <b>{bulkResult.total_count}</b>
                {bulkResult.provider ? ` · Provider: ${bulkResult.provider}` : ""}
              </p>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
            <Button type="button" variant="secondary" onClick={onClose}>
              Close
            </Button>
            <button
              type="button"
              disabled={bulkTranslating || itemsCount === 0}
              onClick={onRunBulkTranslate}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
            >
              {bulkTranslating ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Wand2 size={13} />
              )}
              {bulkTranslating ? "Translating catalog..." : "Translate all items"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export type ProductsDeleteModalProps = {
  item: Item | null;
  onCancel: () => void;
  onConfirmDelete: (itemId: string) => void;
};

export function ProductsDeleteModal({
  item,
  onCancel,
  onConfirmDelete,
}: ProductsDeleteModalProps) {
  if (!item) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-600">
            <Trash2 size={16} />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-ink">Delete product?</h3>
            <p className="mt-1 text-xs text-muted">
              Are you sure you want to remove <b>{item.name}</b>?
            </p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <button
            type="button"
            onClick={() => onConfirmDelete(item.id)}
            className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
          >
            Delete Product
          </button>
        </div>
      </div>
    </div>
  );
}
