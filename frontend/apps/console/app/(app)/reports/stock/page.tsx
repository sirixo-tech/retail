"use client";

import { formatInr } from "@selfx/types";
import { AlertTriangle, Boxes, Package, Wallet } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KpiTile,
  ReportDataTable,
  ReportShell,
  useReportContext,
} from "../components/report-shell";
import type { ReportExportPayload } from "../report-export";

const TREEMAP_COLORS = [
  "bg-indigo-500",
  "bg-amber-500",
  "bg-violet-600",
  "bg-emerald-500",
  "bg-cyan-500",
  "bg-pink-500",
  "bg-sky-500",
  "bg-rose-500",
];

export default function StockReportPage() {
  const ctx = useReportContext();
  const [stockStatus, setStockStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams(ctx.queryString);
      if (stockStatus !== "all") qs.set("stock_status", stockStatus);
      const res = await fetch(`/api/v1/reports/v2/stock?${qs.toString()}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load Stock Report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading Stock Report.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString, stockStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis ?? {};
  const totalCount = Math.max(1, Number(k.total_products ?? 1));
  const healthyPct = Math.round(((k.healthy_count ?? 0) / totalCount) * 100);
  const lowPct = Math.round(((k.low_stock_count ?? 0) / totalCount) * 100);
  const outPct = Math.round(((k.out_of_stock_count ?? 0) / totalCount) * 100);

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const filters = [`Stock Health: ${stockStatus}`];
    if (ctx.locationType !== "all") filters.push(`Location Type: ${ctx.locationType}`);
    return {
      filterSummary: filters,
      kpis: [
        { label: "Total Units On Hand", value: Number(k.total_units ?? 0).toLocaleString("en-IN") },
        { label: "Cost Valuation", value: formatInr(k.cost_valuation_paise ?? 0) },
        { label: "Retail Valuation", value: formatInr(k.retail_valuation_paise ?? 0) },
        { label: "Low Stock SKUs", value: String(k.low_stock_count ?? 0) },
        { label: "Out of Stock SKUs", value: String(k.out_of_stock_count ?? 0) },
      ],
      sections: [
        {
          heading: "Stock Report",
          headers: [
            "Code",
            "Product Name",
            "Category",
            "Location",
            "Opening",
            "Received",
            "Sold",
            "Closing Qty",
            "Cost Value",
            "Retail Value",
          ],
          rows: (data.rows ?? []).map((r: any) => [
            String(r.sku ?? "—"),
            String(r.name ?? "—"),
            String(r.category_name ?? "—"),
            `${r.location_name ?? "—"} (${r.location_role ?? "store"})`,
            String(r.opening_qty ?? 0),
            String(r.received_qty ?? 0),
            String(r.sold_qty ?? 0),
            `${r.on_hand ?? 0} ${r.unit ?? ""}`.trim(),
            formatInr(r.cost_valuation_paise ?? 0),
            formatInr(r.retail_valuation_paise ?? 0),
          ]),
        },
      ],
    };
  }, [data, k, stockStatus, ctx.locationType]);

  return (
    <ReportShell
      title="Stock Report"
      breadcrumb="Stock Report"
      slug="stock-report"
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      showLocationType
      exportPayload={exportPayload}
      extraFilters={
        <select
          value={stockStatus}
          onChange={(e) => setStockStatus(e.target.value)}
          className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
        >
          <option value="all">All Stock Health</option>
          <option value="healthy">Healthy</option>
          <option value="low_stock">Low Stock</option>
          <option value="out_of_stock">Out of Stock</option>
          <option value="negative">Negative</option>
        </select>
      }
    >
      {/* Top Health Strip (Image 13) */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="num text-2xl font-bold text-ink">{Number(k.total_units ?? 0).toLocaleString("en-IN")}</span>
            <span className="text-xs font-medium text-muted">units on hand</span>
          </div>
          <span className="text-xs font-semibold text-muted">{k.total_products ?? 0} Products</span>
        </div>
        <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div className="bg-emerald-500" style={{ width: `${healthyPct}%` }} />
          <div className="bg-amber-400" style={{ width: `${lowPct}%` }} />
          <div className="bg-rose-500" style={{ width: `${outPct}%` }} />
        </div>
        <div className="mt-3 flex flex-wrap gap-5 text-xs">
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-emerald-500" /> Healthy <strong>{k.healthy_count ?? 0}</strong></span>
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-amber-400" /> Low stock <strong>{k.low_stock_count ?? 0}</strong></span>
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-rose-500" /> Out of stock <strong>{k.out_of_stock_count ?? 0}</strong></span>
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-red-800" /> Negative <strong>{k.negative_count ?? 0}</strong></span>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="Cost Valuation" value={formatInr(k.cost_valuation_paise ?? 0)} icon={<Wallet className="h-5 w-5" />} tone="violet" />
        <KpiTile label="Retail Valuation" value={formatInr(k.retail_valuation_paise ?? 0)} icon={<Boxes className="h-5 w-5" />} tone="emerald" />
        <KpiTile label="Low Stock SKUs" value={String(k.low_stock_count ?? 0)} icon={<AlertTriangle className="h-5 w-5" />} tone="amber" />
        <KpiTile label="Out of Stock SKUs" value={String(k.out_of_stock_count ?? 0)} icon={<Package className="h-5 w-5" />} tone="rose" />
      </div>

      {/* Watchlist + Units by Category Treemap (Image 13) */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-5">
          <h3 className="text-sm font-bold text-ink">Low stock watchlist</h3>
          {(data?.watchlist ?? []).length === 0 ? (
            <p className="py-12 text-center text-xs text-muted">All products are above their alert levels.</p>
          ) : (
            <div className="mt-3 max-h-60 space-y-2 overflow-y-auto">
              {(data?.watchlist ?? []).map((w: any) => (
                <div key={w.id} className="flex items-center justify-between rounded-xl border border-line bg-bg/40 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">{w.name}</p>
                    <p className="text-[11px] text-muted">{w.location_name} · Reorder: {w.reorder_point}</p>
                  </div>
                  <span className={`num rounded-md px-2 py-0.5 text-xs font-bold ${w.on_hand <= 0 ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}`}>
                    {w.on_hand}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-7">
          <h3 className="text-sm font-bold text-ink">Units by category</h3>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {(data?.units_by_category ?? []).slice(0, 8).map((c: any, idx: number) => (
              <div
                key={c.category}
                className={`flex flex-col justify-between rounded-xl p-3 text-white ${TREEMAP_COLORS[idx % TREEMAP_COLORS.length]}`}
              >
                <span className="truncate text-xs font-semibold">{c.category}</span>
                <span className="num mt-3 text-lg font-bold">{Number(c.units).toLocaleString("en-IN")}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <ReportDataTable
        columns={[
          { key: "sku", label: "Code", render: (r) => <span className="font-mono font-semibold">{r.sku}</span> },
          { key: "name", label: "Product Name", render: (r) => <span className="font-semibold">{r.name}</span> },
          { key: "category_name", label: "Category" },
          { key: "location_name", label: "Location", render: (r) => <span>{r.location_name} <span className="text-[10px] uppercase text-muted">({r.location_role})</span></span> },
          { key: "opening_qty", label: "Opening", align: "right" },
          { key: "received_qty", label: "Received", align: "right" },
          { key: "sold_qty", label: "Sold", align: "right" },
          {
            key: "on_hand",
            label: "Closing Qty",
            align: "right",
            render: (r) => (
              <span className="inline-flex rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[11px] font-bold">
                {r.on_hand} {r.unit}
              </span>
            ),
          },
          { key: "cost_valuation_paise", label: "Cost Value", align: "right", render: (r) => formatInr(r.cost_valuation_paise) },
          { key: "retail_valuation_paise", label: "Retail Value", align: "right", render: (r) => formatInr(r.retail_valuation_paise) },
        ]}
        rows={data?.rows ?? []}
      />
    </ReportShell>
  );
}
