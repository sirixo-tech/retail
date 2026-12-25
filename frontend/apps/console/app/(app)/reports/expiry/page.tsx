"use client";

import { formatInr } from "@selfx/types";
import { AlertOctagon, Clock, Package, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KpiTile,
  ReportDataTable,
  ReportShell,
  SimpleDonutChart,
  useReportContext,
} from "../components/report-shell";
import type { ReportExportPayload } from "../report-export";

const BUCKETS = [
  ["all", "All Batches"],
  ["expired", "Expired"],
  ["0_7", "0–7 Days"],
  ["8_30", "8–30 Days"],
  ["31_60", "31–60 Days"],
  ["61_90", "61–90 Days"],
] as const;

export default function ExpiryReportPage() {
  const ctx = useReportContext();
  const [bucket, setBucket] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams(ctx.queryString);
      if (bucket !== "all") qs.set("bucket", bucket);
      const res = await fetch(`/api/v1/reports/v2/expiry?${qs.toString()}`, { credentials: "include" });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load Expiry report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading Expiry report.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString, bucket]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis ?? {};
  const bucketMap = data?.buckets ?? {};

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const bucketLabel = BUCKETS.find(([bKey]) => bKey === bucket)?.[1] ?? bucket;
    return {
      filterSummary: [`Expiry Bucket: ${bucketLabel}`],
      kpis: [
        { label: "Active Batches", value: String(k.total_batches ?? 0) },
        { label: "Expired Batches", value: String(k.expired_count ?? 0) },
        { label: "Expiring ≤ 30 Days", value: String(k.expiring_30d_count ?? 0) },
        { label: "Value at Risk (≤30d)", value: formatInr(k.value_at_risk_paise ?? 0) },
      ],
      sections: [
        {
          heading: `Batch Expiry Register (${bucketLabel})`,
          headers: ["SKU", "Product", "Batch #", "Location", "Expiry Date", "Days Left", "Qty", "Value at Risk"],
          rows: (data.rows ?? []).map((r: any) => [
            String(r.sku ?? "—"),
            String(r.product_name ?? "—"),
            String(r.batch_number ?? "—"),
            String(r.location_name ?? "—"),
            String(r.expiry_date ?? "—"),
            r.days_left < 0 ? `Expired (${Math.abs(r.days_left)}d)` : `${r.days_left}d`,
            String(r.qty_remaining ?? 0),
            formatInr(r.value_paise ?? 0),
          ]),
        },
      ],
    };
  }, [data, k, bucket]);

  return (
    <ReportShell
      title="Expiry Report"
      breadcrumb="Expiry Report"
      slug="expiry-report"
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      showDateFilter={false}
      exportPayload={exportPayload}
    >
      {/* Bucket Tabs (Image 15 Style) */}
      <div className="flex flex-wrap gap-2 border-b border-line pb-2">
        {BUCKETS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setBucket(key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
              bucket === key ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="Active Batches" value={String(k.total_batches ?? 0)} icon={<Package className="h-5 w-5" />} tone="violet" />
        <KpiTile label="Expired Batches" value={String(k.expired_count ?? 0)} icon={<AlertOctagon className="h-5 w-5" />} tone="rose" />
        <KpiTile label="Expiring ≤ 30 Days" value={String(k.expiring_30d_count ?? 0)} icon={<Clock className="h-5 w-5" />} tone="amber" />
        <KpiTile label="Value at Risk (≤30d)" value={formatInr(k.value_at_risk_paise ?? 0)} icon={<ShieldAlert className="h-5 w-5" />} tone="rose" />
      </div>

      <SimpleDonutChart
        title="Stock Value by Expiry Bucket"
        items={Object.values(bucketMap).map((b: any) => ({
          label: b.label,
          value: Number(b.value_paise ?? 0),
        }))}
      />

      <ReportDataTable
        columns={[
          { key: "sku", label: "SKU", render: (r) => <span className="font-mono font-semibold">{r.sku}</span> },
          { key: "product_name", label: "Product", render: (r) => <span className="font-semibold">{r.product_name}</span> },
          { key: "batch_number", label: "Batch #", render: (r) => <span className="font-mono">{r.batch_number}</span> },
          { key: "location_name", label: "Location" },
          { key: "expiry_date", label: "Expiry Date" },
          {
            key: "days_left",
            label: "Days Left",
            align: "right",
            render: (r) => (
              <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ${r.days_left < 0 ? "bg-rose-100 text-rose-700" : r.days_left <= 30 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"}`}>
                {r.days_left < 0 ? `Expired (${Math.abs(r.days_left)}d)` : `${r.days_left}d`}
              </span>
            ),
          },
          { key: "qty_remaining", label: "Qty", align: "right" },
          { key: "value_paise", label: "Value at Risk", align: "right", render: (r) => <span className="font-bold">{formatInr(r.value_paise)}</span> },
        ]}
        rows={data?.rows ?? []}
      />
    </ReportShell>
  );
}
