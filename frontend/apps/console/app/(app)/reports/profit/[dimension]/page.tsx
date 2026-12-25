"use client";

import { formatInr } from "@selfx/types";
import { DollarSign, Hash, Percent, TrendingUp } from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KpiTile,
  ReportDataTable,
  ReportShell,
  SimpleBarChart,
  useReportContext,
} from "../../components/report-shell";
import type { ReportExportPayload } from "../../report-export";

const DIM_META: Record<string, { title: string; colLabel: string }> = {
  category: { title: "Profit by Category", colLabel: "Category" },
  product: { title: "Profit by Product", colLabel: "Product" },
  unit: { title: "Profit by Unit", colLabel: "Unit" },
};

export default function ProfitDimensionReportPage() {
  const params = useParams<{ dimension: string }>();
  const dim = DIM_META[params?.dimension ?? ""] ? params.dimension : "category";
  const cfg = DIM_META[dim];
  const ctx = useReportContext();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/reports/v2/profit/${dim}?${ctx.queryString}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load profit report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading profit report.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString, dim]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis ?? {};

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const tableRows: string[][] = (data.rows ?? []).map((r: any) => [
      String(r.label ?? "—"),
      String(r.qty_sold ?? 0),
      formatInr(r.revenue_paise ?? 0),
      formatInr(r.cost_paise ?? 0),
      formatInr(r.profit_paise ?? 0),
      `${r.margin_pct ?? 0}%`,
      `${r.share_pct ?? 0}%`,
    ]);
    if (tableRows.length > 0) {
      tableRows.push([
        "Total",
        String(k.qty_sold ?? 0),
        formatInr(k.revenue_paise ?? 0),
        formatInr(k.cost_paise ?? 0),
        formatInr(k.profit_paise ?? 0),
        `${k.margin_pct ?? 0}%`,
        "100%",
      ]);
    }
    return {
      kpis: [
        { label: "Net Revenue", value: formatInr(k.revenue_paise ?? 0) },
        { label: "Total Cost (COGS)", value: formatInr(k.cost_paise ?? 0) },
        { label: "Gross Profit", value: formatInr(k.profit_paise ?? 0) },
        { label: "Gross Margin", value: `${k.margin_pct ?? 0}% (${k.qty_sold ?? 0} units sold)` },
      ],
      sections: [
        {
          heading: cfg.title,
          headers: [cfg.colLabel, "Quantity", "Revenue", "COGS", "Gross Profit", "Margin %", "Rev Share"],
          rows: tableRows,
        },
      ],
    };
  }, [data, k, cfg]);

  return (
    <ReportShell
      title={cfg.title}
      breadcrumb={cfg.title}
      slug={`profit-by-${dim}`}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      exportPayload={exportPayload}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="Net Revenue" value={formatInr(k.revenue_paise ?? 0)} icon={<DollarSign className="h-5 w-5" />} tone="violet" />
        <KpiTile label="Total Cost (COGS)" value={formatInr(k.cost_paise ?? 0)} icon={<Hash className="h-5 w-5" />} tone="amber" />
        <KpiTile label="Gross Profit" value={formatInr(k.profit_paise ?? 0)} icon={<TrendingUp className="h-5 w-5" />} tone={(k.profit_paise ?? 0) >= 0 ? "emerald" : "rose"} />
        <KpiTile label="Gross Margin" value={`${k.margin_pct ?? 0}%`} sub={`${k.qty_sold ?? 0} units sold`} icon={<Percent className="h-5 w-5" />} tone="blue" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SimpleBarChart
          title={`Top 10 ${cfg.colLabel}s by Profit`}
          horizontal
          items={(data?.top_10 ?? []).map((r: any) => ({ label: r.label, value: Number(r.profit_paise ?? 0) }))}
        />
        <SimpleBarChart
          title={`Bottom 10 ${cfg.colLabel}s by Profit`}
          horizontal
          items={(data?.bottom_10 ?? []).map((r: any) => ({ label: r.label, value: Number(r.profit_paise ?? 0) }))}
        />
      </div>

      <ReportDataTable
        columns={[
          { key: "label", label: cfg.colLabel, render: (r) => <span className="font-semibold">{r.label}</span> },
          { key: "qty_sold", label: "Quantity", align: "right" },
          { key: "revenue_paise", label: "Revenue", align: "right", render: (r) => formatInr(r.revenue_paise) },
          { key: "cost_paise", label: "COGS", align: "right", render: (r) => formatInr(r.cost_paise) },
          {
            key: "profit_paise",
            label: "Gross Profit",
            align: "right",
            render: (r) => (
              <span className={`font-bold ${r.profit_paise >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                {formatInr(r.profit_paise)}
              </span>
            ),
          },
          { key: "margin_pct", label: "Margin %", align: "right", render: (r) => `${r.margin_pct}%` },
          { key: "share_pct", label: "Rev Share", align: "right", render: (r) => `${r.share_pct}%` },
        ]}
        rows={data?.rows ?? []}
        footerRow={
          <tr>
            <td className="px-4 py-3 text-ink">Total</td>
            <td className="num px-4 py-3 text-right text-ink">{k.qty_sold ?? 0}</td>
            <td className="num px-4 py-3 text-right text-ink">{formatInr(k.revenue_paise ?? 0)}</td>
            <td className="num px-4 py-3 text-right text-ink">{formatInr(k.cost_paise ?? 0)}</td>
            <td className="num px-4 py-3 text-right text-emerald-600">{formatInr(k.profit_paise ?? 0)}</td>
            <td className="num px-4 py-3 text-right text-ink">{k.margin_pct ?? 0}%</td>
            <td className="num px-4 py-3 text-right text-ink">100%</td>
          </tr>
        }
      />
    </ReportShell>
  );
}
