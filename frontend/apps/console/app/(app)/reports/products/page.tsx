"use client";

import { formatInr } from "@selfx/types";
import { DollarSign, Hash, LayoutGrid, Tag } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KpiTile,
  ReportDataTable,
  ReportShell,
  SimpleBarChart,
  useReportContext,
} from "../components/report-shell";
import type { ReportExportPayload } from "../report-export";

export default function ProductsReportPage() {
  const ctx = useReportContext();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/reports/v2/products?${ctx.queryString}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load Products report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading Products report.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis ?? {};

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const rows: string[][] = (data.rows ?? []).map((r: any) => [
      String(r.sku ?? "—"),
      String(r.name ?? "—"),
      String(r.category_name ?? "—"),
      `${r.qty_sold ?? 0} pc`,
      formatInr(r.revenue_paise ?? 0),
      `${r.margin_pct ?? 0}%`,
      String(r.on_hand ?? 0),
      `${r.sell_through_pct ?? 0}%`,
      `${r.share_pct ?? 0}%`,
    ]);
    if (rows.length > 0) {
      rows.push(["Total", "", "", String(k.units_sold ?? 0), formatInr(k.revenue_paise ?? 0), "", "", "", "100%"]);
    }
    return {
      kpis: [
        { label: "Products", value: String(k.total_products ?? 0) },
        { label: "Products sold", value: String(k.products_sold ?? 0) },
        { label: "Units sold", value: String(k.units_sold ?? 0) },
        { label: "Revenue", value: formatInr(k.revenue_paise ?? 0) },
      ],
      sections: [
        {
          heading: "Products Report",
          headers: [
            "Code",
            "Product Name",
            "Category",
            "Total Sales",
            "Total Amount",
            "Margin %",
            "On Hand",
            "Sell-Through",
            "Share",
          ],
          rows,
        },
      ],
    };
  }, [data, k]);

  return (
    <ReportShell
      title="Products report"
      breadcrumb="Products report"
      slug="products-report"
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      exportPayload={exportPayload}
    >
      {/* 4 KPI Tiles (Image 14) */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="Products" value={String(k.total_products ?? 0)} icon={<LayoutGrid className="h-5 w-5" />} tone="violet" />
        <KpiTile label="Products sold" value={String(k.products_sold ?? 0)} icon={<Tag className="h-5 w-5" />} tone="blue" />
        <KpiTile label="Units sold" value={String(k.units_sold ?? 0)} icon={<Hash className="h-5 w-5" />} tone="amber" />
        <KpiTile label="Revenue" value={formatInr(k.revenue_paise ?? 0)} icon={<DollarSign className="h-5 w-5" />} tone="emerald" />
      </div>

      {/* Top 10 Products by Revenue Bar Chart (Image 14) */}
      <SimpleBarChart
        title="Top 10 products by revenue"
        items={(data?.top_10 ?? []).map((p: any) => ({
          label: p.name,
          value: Number(p.revenue_paise ?? 0),
        }))}
      />

      <ReportDataTable
        columns={[
          { key: "sku", label: "Code", render: (r) => <span className="font-mono font-semibold">{r.sku}</span> },
          { key: "name", label: "Product Name", render: (r) => <span className="font-semibold">{r.name}</span> },
          { key: "category_name", label: "Category" },
          { key: "qty_sold", label: "Total Sales", align: "right", render: (r) => `${r.qty_sold} pc` },
          { key: "revenue_paise", label: "Total Amount", align: "right", render: (r) => <span className="font-bold text-emerald-600">{formatInr(r.revenue_paise)}</span> },
          { key: "margin_pct", label: "Margin %", align: "right", render: (r) => `${r.margin_pct}%` },
          { key: "on_hand", label: "On Hand", align: "right" },
          { key: "sell_through_pct", label: "Sell-Through", align: "right", render: (r) => `${r.sell_through_pct}%` },
          {
            key: "share_pct",
            label: "Share",
            render: (r) => (
              <div className="flex items-center gap-2 min-w-[90px]">
                <span className="num w-9 text-[11px] font-semibold">{r.share_pct}%</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-muted">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, r.share_pct)}%` }} />
                </div>
              </div>
            ),
          },
        ]}
        rows={data?.rows ?? []}
        footerRow={
          <tr>
            <td colSpan={4} className="px-4 py-3 text-ink">Total</td>
            <td className="num px-4 py-3 text-right text-ink">{formatInr(k.revenue_paise ?? 0)}</td>
            <td colSpan={4} />
          </tr>
        }
      />
    </ReportShell>
  );
}
