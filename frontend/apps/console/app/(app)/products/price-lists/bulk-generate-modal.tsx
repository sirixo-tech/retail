"use client";

import { formatInr } from "@selfx/types";
import { Button, Modal, notify } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  Loader2,
  Percent,
  SlidersHorizontal,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  formatSignedPct,
  readXsrf,
  type BrandOpt,
  type BulkGenerateApplyResult,
  type BulkGeneratePreviewResult,
  type BulkGenerateRounding,
  type BulkGenerateRuleType,
  type BulkGenerateScope,
  type CategoryOpt,
  type PriceListRow,
  type StoreOpt,
} from "./price-lists-types";

interface BulkGenerateModalProps {
  open: boolean;
  onClose: () => void;
  priceList: PriceListRow | null;
  stores: StoreOpt[];
  activeStoreId: string;
  categories: CategoryOpt[];
  brands: BrandOpt[];
  onApplied: () => Promise<void> | void;
}

const RULE_OPTIONS: Array<{
  value: BulkGenerateRuleType;
  label: string;
  desc: string;
  defaultPct: string;
}> = [
  {
    value: "discount_pct",
    label: "% Discount off Base Price",
    desc: "Reduce regular store price by a percentage",
    defaultPct: "10",
  },
  {
    value: "markup_pct",
    label: "% Markup over Base Price",
    desc: "Add a percentage above regular store price",
    defaultPct: "5",
  },
  {
    value: "cost_markup_pct",
    label: "% Margin over Cost",
    desc: "Cost-plus pricing calculated from unit cost",
    defaultPct: "15",
  },
  {
    value: "clone_base",
    label: "Clone Base Prices",
    desc: "Copy current base store prices as a starting grid",
    defaultPct: "0",
  },
];

const ROUNDING_OPTIONS: Array<{ value: BulkGenerateRounding; label: string; example: string }> = [
  { value: "nearest_1", label: "Nearest ₹1", example: "₹74.00" },
  { value: "nearest_50p", label: "Nearest ₹0.50", example: "₹74.50" },
  { value: "ending_99", label: "Ending in .99", example: "₹74.99" },
  { value: "exact", label: "Exact", example: "₹74.32" },
];

export function BulkGenerateModal({
  open,
  onClose,
  priceList,
  stores,
  activeStoreId,
  categories,
  brands,
  onApplied,
}: BulkGenerateModalProps) {
  const [targetStoreId, setTargetStoreId] = useState<string>("");
  const [scope, setScope] = useState<BulkGenerateScope>("all");
  const [categoryId, setCategoryId] = useState<string>("");
  const [brandId, setBrandId] = useState<string>("");
  const [ruleType, setRuleType] = useState<BulkGenerateRuleType>("discount_pct");
  const [percent, setPercent] = useState<string>("10");
  const [minQty, setMinQty] = useState<string>("1");
  const [rounding, setRounding] = useState<BulkGenerateRounding>("nearest_1");

  const [previewLoading, setPreviewLoading] = useState(false);
  const [applyLoading, setApplyLoading] = useState(false);
  const [previewData, setPreviewData] = useState<BulkGeneratePreviewResult | null>(null);
  const [previewSignature, setPreviewSignature] = useState<string>("");

  useEffect(() => {
    if (!open) return;
    const resolvedStore =
      activeStoreId && activeStoreId !== "all" ? activeStoreId : stores[0]?.id ?? "";
    setTargetStoreId(resolvedStore);
    setPreviewData(null);
    setPreviewSignature("");
  }, [open, activeStoreId, stores]);

  const currentSignature = useMemo(
    () =>
      JSON.stringify({
        targetStoreId,
        scope,
        categoryId,
        brandId,
        ruleType,
        percent,
        minQty,
        rounding,
      }),
    [targetStoreId, scope, categoryId, brandId, ruleType, percent, minQty, rounding],
  );

  const isPreviewStale = Boolean(previewData && previewSignature !== currentSignature);

  const orderedCategories = useMemo(() => {
    const parents = categories.filter((c) => !c.parent_id);
    const byParent = new Map<string, CategoryOpt[]>();
    for (const c of categories) {
      if (c.parent_id) {
        const list = byParent.get(c.parent_id) ?? [];
        list.push(c);
        byParent.set(c.parent_id, list);
      }
    }
    const result: Array<{ id: string; label: string; count?: number }> = [];
    for (const p of parents) {
      result.push({ id: p.id, label: p.name, count: p.products_count });
      for (const child of byParent.get(p.id) ?? []) {
        result.push({ id: child.id, label: `${p.name} › ${child.name}`, count: child.products_count });
      }
    }
    const seen = new Set(result.map((r) => r.id));
    for (const c of categories) {
      if (!seen.has(c.id)) {
        result.push({ id: c.id, label: c.name, count: c.products_count });
      }
    }
    return result;
  }, [categories]);

  function validateInputs(): string | null {
    if (!priceList) return "Select a rate card first.";
    if (!targetStoreId) return "Select a target store first.";
    if (scope === "category" && !categoryId) return "Choose a category to target.";
    if (scope === "brand" && !brandId) return "Choose a brand to target.";
    const qtyNum = Number(minQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) return "Min Qty must be greater than 0.";
    if (ruleType !== "clone_base") {
      const pctNum = Number(percent);
      if (!Number.isFinite(pctNum) || pctNum < 0 || pctNum > 500) {
        return "Enter a valid percentage between 0 and 500.";
      }
    }
    return null;
  }

  function buildPayload(preview: boolean) {
    return {
      store_id: targetStoreId,
      scope,
      ...(scope === "category" ? { category_id: categoryId } : {}),
      ...(scope === "brand" ? { brand_id: brandId } : {}),
      rule_type: ruleType,
      percent: ruleType === "clone_base" ? 0 : Number(percent || 0),
      min_qty: Number(minQty || 1),
      rounding,
      preview,
    };
  }

  async function handlePreview() {
    const err = validateInputs();
    if (err) {
      notify.error(err);
      return;
    }
    if (!priceList) return;
    setPreviewLoading(true);
    try {
      const res = await fetch(`/api/v1/price-lists/${priceList.id}/bulk-generate`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify(buildPayload(true)),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: BulkGeneratePreviewResult;
        error?: { message?: string };
      };
      if (!res.ok) {
        notify.error(body.error?.message || "Could not preview bulk pricing rule.");
        return;
      }
      setPreviewData(
        body.data ?? {
          total_matched: 0,
          skipped_count: 0,
          below_cost_count: 0,
          sample: [],
        },
      );
      setPreviewSignature(currentSignature);
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleApply() {
    const err = validateInputs();
    if (err) {
      notify.error(err);
      return;
    }
    if (!priceList) return;
    setApplyLoading(true);
    try {
      const res = await fetch(`/api/v1/price-lists/${priceList.id}/bulk-generate`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify(buildPayload(false)),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: BulkGenerateApplyResult;
        error?: { message?: string };
      };
      if (!res.ok) {
        notify.error(body.error?.message || "Could not apply bulk generated prices.");
        return;
      }
      const applied = body.data?.applied ?? 0;
      const skipped = body.data?.skipped_count ?? 0;
      const belowCost = body.data?.below_cost_count ?? 0;
      notify(
        `Generated ${applied} SKU rate(s)${skipped ? ` (${skipped} skipped)` : ""}${
          belowCost ? ` · ${belowCost} below cost` : ""
        }.`,
        belowCost > 0 ? "warn" : "ok",
      );
      await onApplied();
      onClose();
    } finally {
      setApplyLoading(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={priceList ? `Bulk Generate Rates — ${priceList.name}` : "Bulk Generate Rates"}
      description="Auto-calculate SKU rates across your catalog using a percentage rule, preview impact, then apply in one click."
      icon={<Wand2 size={18} />}
      tone="brand"
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11.5px] text-ink-3">
            {previewData && !isPreviewStale ? (
              <span>
                Ready to update <strong className="text-ink">{previewData.total_matched}</strong> SKU
                tier(s) at Min Qty ≥ <strong className="text-ink">{minQty}</strong>.
              </span>
            ) : (
              <span>Preview before applying to verify margins &amp; rounding.</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={previewLoading || applyLoading}
              onClick={() => void handlePreview()}
            >
              {previewLoading ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />}
              {previewData ? "Refresh Preview" : "Preview Impact"}
            </Button>
            {previewData && !isPreviewStale && previewData.total_matched > 0 ? (
              <Button
                size="sm"
                disabled={applyLoading || previewLoading}
                onClick={() => void handleApply()}
              >
                {applyLoading ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={13} />
                )}
                Apply to {previewData.total_matched} SKU{previewData.total_matched === 1 ? "" : "s"}
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Target Store (shown when multi-store or All Stores selected) */}
        {stores.length > 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5">
            <span className="text-xs font-semibold text-ink">Target Store</span>
            <select
              value={targetStoreId}
              onChange={(e) => setTargetStoreId(e.target.value)}
              aria-label="Target store for bulk generate"
              className="h-8.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {/* Step 1: Product Scope */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink">1. Product Scope</span>
            <span className="text-[11px] text-ink-3">Choose which store SKUs to price</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { value: "all", label: "All Store Products" },
                { value: "category", label: "Specific Category" },
                { value: "brand", label: "Specific Brand" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setScope(opt.value)}
                className={`h-9 rounded-xl border px-3 text-xs font-semibold transition ${
                  scope === opt.value
                    ? "border-accent bg-accent-soft text-accent ring-1 ring-accent/25"
                    : "border-line bg-bg/60 text-ink-2 hover:border-accent/40 hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {scope === "category" ? (
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              aria-label="Choose category"
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
            >
              <option value="">Select category ({orderedCategories.length} available)...</option>
              {orderedCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                  {c.count != null ? ` (${c.count})` : ""}
                </option>
              ))}
            </select>
          ) : null}

          {scope === "brand" ? (
            <select
              value={brandId}
              onChange={(e) => setBrandId(e.target.value)}
              aria-label="Choose brand"
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
            >
              <option value="">Select brand ({brands.length} available)...</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.products_count != null ? ` (${b.products_count})` : ""}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {/* Step 2: Pricing Formula */}
        <div className="space-y-2">
          <span className="text-xs font-semibold text-ink">2. Pricing Formula</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {RULE_OPTIONS.map((opt) => {
              const active = ruleType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setRuleType(opt.value);
                    if (opt.value === "clone_base") {
                      setPercent("0");
                    } else if (percent === "0" || !percent) {
                      setPercent(opt.defaultPct);
                    }
                  }}
                  className={`rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-accent bg-accent-soft/50 ring-1 ring-accent/25"
                      : "border-line bg-bg/50 hover:border-accent/40 hover:bg-surface"
                  }`}
                >
                  <p className="text-xs font-semibold text-ink">{opt.label}</p>
                  <p className="mt-0.5 text-[11px] text-ink-3">{opt.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 3: Parameters & Rounding */}
        <div className="grid gap-3 rounded-xl border border-line bg-bg/50 p-3.5 sm:grid-cols-3">
          <div>
            <label className="block text-[11px] font-semibold text-ink">
              {ruleType === "discount_pct"
                ? "Discount (%)"
                : ruleType === "cost_markup_pct"
                  ? "Margin over Cost (%)"
                  : ruleType === "markup_pct"
                    ? "Markup (%)"
                    : "Percentage"}
              <div className="relative mt-1">
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="500"
                  disabled={ruleType === "clone_base"}
                  value={percent}
                  onChange={(e) => setPercent(e.target.value)}
                  className="num h-9 w-full rounded-lg border border-line bg-surface pl-3 pr-7 text-xs font-semibold text-ink outline-none focus:border-accent disabled:opacity-50"
                />
                <Percent
                  size={12}
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3"
                />
              </div>
            </label>
            {ruleType !== "clone_base" ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {["5", "10", "15", "20"].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPercent(p)}
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      percent === p
                        ? "bg-accent text-accent-ink"
                        : "bg-surface text-ink-2 hover:bg-surface-muted"
                    }`}
                  >
                    {p}%
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-ink">
              Min Qty Tier ≥
              <input
                type="number"
                step="any"
                min="0.001"
                value={minQty}
                onChange={(e) => setMinQty(e.target.value)}
                className="num mt-1 h-9 w-full rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {["1", "6", "12", "24"].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setMinQty(q)}
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition ${
                    minQty === q
                      ? "bg-accent text-accent-ink"
                      : "bg-surface text-ink-2 hover:bg-surface-muted"
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-ink">
              Price Rounding
              <select
                value={rounding}
                onChange={(e) => setRounding(e.target.value as BulkGenerateRounding)}
                className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                {ROUNDING_OPTIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label} ({r.example})
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-1.5 text-[10.5px] text-ink-3">
              MRP automatically stays ≥ generated rate.
            </p>
          </div>
        </div>

        {/* Preview Results */}
        {previewData ? (
          <div className="space-y-3 rounded-xl border border-line bg-bg/40 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <SlidersHorizontal size={13} className="text-accent" />
                Impact Preview
              </div>
              {isPreviewStale ? (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
                  Rule changed — click Refresh Preview
                </span>
              ) : null}
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-line bg-surface px-3 py-2">
                <div className="text-[10.5px] font-medium text-ink-3">Matched SKUs</div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums text-ink">
                  {previewData.total_matched}
                </div>
              </div>
              <div className="rounded-xl border border-line bg-surface px-3 py-2">
                <div className="text-[10.5px] font-medium text-ink-3">Skipped</div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums text-ink-2">
                  {previewData.skipped_count}
                </div>
              </div>
              <div
                className={`rounded-xl border px-3 py-2 ${
                  previewData.below_cost_count > 0
                    ? "border-rose-200 bg-rose-50/70 dark:border-rose-800/70 dark:bg-rose-950/40"
                    : "border-line bg-surface"
                }`}
              >
                <div className="text-[10.5px] font-medium text-ink-3">Below-Cost Warnings</div>
                <div
                  className={`mt-0.5 flex items-center gap-1.5 text-lg font-semibold tabular-nums ${
                    previewData.below_cost_count > 0
                      ? "text-rose-600 dark:text-rose-300"
                      : "text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  {previewData.below_cost_count > 0 ? <AlertTriangle size={15} /> : null}
                  {previewData.below_cost_count}
                </div>
              </div>
            </div>

            {previewData.sample.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-line bg-surface">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-surface-muted/70 text-[10px] font-semibold uppercase tracking-wider text-ink-2">
                    <tr>
                      <th className="px-3 py-2">Product / SKU</th>
                      <th className="px-3 py-2 text-right">Base → New Rate</th>
                      <th className="px-3 py-2 text-right">Impact &amp; Margin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {previewData.sample.map((row) => (
                      <tr key={row.store_item_id}>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-ink">{row.item_name}</div>
                          <div className="font-mono text-[10.5px] text-ink-3">{row.sku}</div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          <span className="text-ink-3">{formatInr(row.base_selling_paise)}</span>
                          <ArrowRight size={11} className="mx-1 inline text-ink-3" />
                          <span className="font-semibold text-ink">
                            {formatInr(row.generated_selling_paise)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {row.delta_pct != null ? (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                                  row.delta_pct < 0
                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                    : row.delta_pct > 0
                                      ? "bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300"
                                      : "bg-surface-muted text-ink-2"
                                }`}
                              >
                                {formatSignedPct(row.delta_pct)}
                              </span>
                            ) : null}
                            {row.below_cost ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                                <AlertTriangle size={10} />
                                Below Cost
                              </span>
                            ) : row.margin_pct != null ? (
                              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-medium tabular-nums text-ink-2">
                                Margin {row.margin_pct.toFixed(1)}%
                              </span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-line bg-surface p-4 text-center text-xs text-ink-3">
                No products matched this scope and rule.
              </div>
            )}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
