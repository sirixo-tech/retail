"use client";

import { formatInr } from "@selfx/types";
import { BarChart3, CreditCard, DollarSign, Wallet } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  KpiTile,
  ReportDataTable,
  ReportShell,
  SimpleBarChart,
  SimpleDonutChart,
  useReportContext,
} from "../../components/report-shell";
import type { ReportExportPayload } from "../../report-export";

const LABELS: Record<string, { title: string; party: string; doc: string; linkPrefix?: string }> = {
  purchases: { title: "Purchases", party: "Supplier", doc: "Purchase", linkPrefix: "/purchases/" },
  sales: { title: "Sales", party: "Customer", doc: "Sale" },
  "sales-return": { title: "Sales Return", party: "Customer", doc: "Return" },
  "purchases-return": { title: "Purchases Return", party: "Supplier", doc: "Return" },
};

export default function PaymentReportPage() {
  const params = useParams<{ type: string }>();
  const type = LABELS[params?.type ?? ""] ? params.type : "sales";
  const cfg = LABELS[type];
  const ctx = useReportContext();
  const [paymentMode, setPaymentMode] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams(ctx.queryString);
      if (paymentMode) qs.set("payment_mode", paymentMode);
      const res = await fetch(`/api/v1/reports/v2/payments/${type}?${qs.toString()}`, {
        credentials: "include",
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        setError(b?.error?.message ?? "Failed to load payment report.");
        return;
      }
      setData(b.data);
    } catch {
      setError("Network error while loading payment report.");
    } finally {
      setLoading(false);
    }
  }, [ctx.queryString, paymentMode, type]);

  useEffect(() => {
    void load();
  }, [load]);

  const kpis = data?.kpis ?? {};
  const rows: any[] = data?.rows ?? [];

  const exportPayload = useMemo<Partial<ReportExportPayload> | null>(() => {
    if (!data) return null;
    const tableRows: string[][] = rows.map((r: any) => [
      r.paid_date ? new Date(r.paid_date).toLocaleDateString("en-IN") : "—",
      String(r.reference ?? "—"),
      String(r.document_number ?? "—"),
      String(r.party_name ?? "—"),
      String(r.paid_by ?? "—").replace(/_/g, " "),
      String(r.account ?? "—"),
      formatInr(r.amount_paise ?? 0),
      String(r.added_by ?? "—"),
    ]);
    if (tableRows.length > 0) {
      tableRows.push(["Total", "", "", "", "", "", formatInr(kpis.total_amount_paise ?? 0), ""]);
    }
    return {
      filterSummary: paymentMode ? [`Payment Mode: ${paymentMode}`] : undefined,
      kpis: [
        { label: "Payments", value: String(kpis.payments_count ?? 0) },
        { label: "Amount", value: formatInr(kpis.total_amount_paise ?? 0) },
        { label: "Avg payment", value: formatInr(kpis.avg_payment_paise ?? 0) },
        {
          label: "Paid by",
          value: String(kpis.top_paid_by ?? "—").replace(/_/g, " ").toUpperCase(),
        },
      ],
      sections: [
        {
          heading: `${cfg.title} Payments`,
          headers: ["Date", "Reference", cfg.doc, cfg.party, "Paid by", "Account", "Amount", "Added By"],
          rows: tableRows,
        },
      ],
    };
  }, [data, rows, kpis, cfg, paymentMode]);

  return (
    <ReportShell
      title={cfg.title}
      breadcrumb={`Payments / ${cfg.title}`}
      slug={`payments-${type}`}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
      ctx={ctx}
      exportPayload={exportPayload}
      extraFilters={
        <select
          value={paymentMode}
          onChange={(e) => setPaymentMode(e.target.value)}
          className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
        >
          <option value="">All Payment Modes</option>
          <option value="cash">Cash</option>
          <option value="upi">UPI</option>
          <option value="card">Card</option>
          <option value="bank_transfer">Bank Transfer</option>
          <option value="cheque">Cheque</option>
        </select>
      }
    >
      {/* 4 KPI Tiles (Images 3–6) */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile label="Payments" value={String(kpis.payments_count ?? 0)} icon={<Wallet className="h-5 w-5" />} tone="violet" />
        <KpiTile label="Amount" value={formatInr(kpis.total_amount_paise ?? 0)} icon={<DollarSign className="h-5 w-5" />} tone="emerald" />
        <KpiTile label="Avg payment" value={formatInr(kpis.avg_payment_paise ?? 0)} icon={<BarChart3 className="h-5 w-5" />} tone="blue" />
        <KpiTile
          label="Paid by"
          value={String(kpis.top_paid_by ?? "—").replace(/_/g, " ").toUpperCase()}
          sub={type === "purchases" && kpis.pending_due_paise > 0 ? `Pending due: ${formatInr(kpis.pending_due_paise)}` : undefined}
          icon={<CreditCard className="h-5 w-5" />}
          tone="amber"
        />
      </div>

      {/* Paid by Donut + Payments Over Time (Images 3–6) */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <SimpleDonutChart
            title="Paid by"
            items={(data?.by_mode ?? []).map((m: any) => ({
              label: String(m.mode).replace(/_/g, " "),
              value: Number(m.amount_paise ?? 0),
            }))}
          />
        </div>
        <div className="lg:col-span-7">
          <SimpleBarChart
            title="Payments over time"
            items={(data?.over_time ?? []).map((d: any) => ({
              label: String(d.date),
              value: Number(d.amount_paise ?? 0),
            }))}
          />
        </div>
      </div>

      {/* Detailed Payment Table */}
      <ReportDataTable
        columns={[
          { key: "paid_date", label: "Date", render: (r) => new Date(r.paid_date).toLocaleDateString("en-IN") },
          { key: "reference", label: "Reference", render: (r) => <span className="font-mono font-semibold">{r.reference}</span> },
          {
            key: "document_number",
            label: cfg.doc,
            render: (r) =>
              cfg.linkPrefix && r.document_id ? (
                <Link href={`${cfg.linkPrefix}${r.document_id}`} className="font-semibold text-accent hover:underline">
                  {r.document_number}
                </Link>
              ) : (
                <span className="font-medium">{r.document_number}</span>
              ),
          },
          { key: "party_name", label: cfg.party },
          {
            key: "paid_by",
            label: "Paid by",
            render: (r) => (
              <span className="inline-flex rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-semibold capitalize text-ink">
                {String(r.paid_by ?? "—").replace(/_/g, " ")}
              </span>
            ),
          },
          { key: "account", label: "Account" },
          { key: "amount_paise", label: "Amount", align: "right", render: (r) => <span className="font-bold">{formatInr(r.amount_paise ?? 0)}</span> },
          { key: "added_by", label: "Added By" },
        ]}
        rows={rows}
        footerRow={
          <tr>
            <td colSpan={6} className="px-4 py-3 text-ink">Total</td>
            <td className="num px-4 py-3 text-right text-ink">{formatInr(kpis.total_amount_paise ?? 0)}</td>
            <td />
          </tr>
        }
      />
    </ReportShell>
  );
}
