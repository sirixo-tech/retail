"use client";

import { formatInr } from "@selfx/types";
import { Button, Chart, PageHeader, StatusBadge, notify } from "@selfx/ui";
import type { EChartsCoreOption } from "echarts";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  LayoutDashboard,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  Truck,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRealtimeTopic } from "@/app/lib/use-realtime-sse";

interface SupplierDashboardPayload {
  is_locked_supplier: boolean;
  supplier: {
    id: string;
    name: string;
    supplier_code?: string;
    email?: string | null;
    phone?: string | null;
    status?: string;
    onboarding_status?: string;
    gstin?: string | null;
    pan?: string | null;
    msme_number?: string | null;
    fssai_number?: string | null;
    kyc_document_ref?: string | null;
    payment_terms?: string | null;
    lead_time_days?: number | null;
    bank_account_number?: string | null;
    bank_ifsc?: string | null;
    upi_id?: string | null;
    bank_configured?: boolean;
    kyc_complete?: boolean;
    missing_kyc_fields?: string[];
    has_login?: boolean;
  } | null;
  kpis: {
    total_orders: number;
    quote_requested: number;
    accepted_preparing: number;
    dispatched: number;
    delivered: number;
    total_billed_paise: number;
    total_paid_paise: number;
    total_due_paise: number;
    quotations_total: number;
    quotations_sent: number;
    quotations_accepted: number;
    quotations_pending: number;
    quotations_rejected: number;
    quote_win_rate_pct: number;
    avg_lead_time_days: number | null;
    on_time_rate_pct: number | null;
    total_suppliers: number;
    active_suppliers: number;
    portal_enabled_suppliers: number;
    kyc_verified_count: number;
    kyc_incomplete_count: number;
  };
  monthly_order_trend: Array<{
    month_key: string;
    month: string;
    orders: number;
    billed_paise: number;
    paid_paise: number;
  }>;
  order_status_breakdown: Array<{ label: string; count: number }>;
  quotation_status_breakdown: Array<{ key: string; label: string; count: number }>;
  kyc_overview: Array<{
    id: string;
    name: string;
    supplier_code: string;
    status: string;
    onboarding_status: string;
    gstin: string | null;
    bank_configured: boolean;
    has_login: boolean;
    kyc_complete: boolean;
    missing_fields: string[];
    orders_count: number;
    total_spend_paise: number;
    pending_due_paise: number;
  }>;
  recent_orders: Array<{
    id: string;
    number: string;
    status: string;
    supplier_stage: string;
    total_paise: number;
    paid_paise: number;
    due_paise: number;
    payment_status: string;
    store_name?: string | null;
    supplier_name?: string | null;
    created_at: string;
  }>;
  recent_quotations: Array<{
    id: string;
    quote_number: string;
    purchase_order_id?: string | null;
    po_number?: string | null;
    status: string;
    total_paise: number;
    supplier_name?: string | null;
    created_at: string;
  }>;
}

export default function SupplierDashboardPage() {
  const [data, setData] = useState<SupplierDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [kycFilter, setKycFilter] = useState<"all" | "verified" | "incomplete">("all");

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/v1/supplier-workspace/dashboard", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        if (!silent) notify.error("Could not load supplier dashboard.");
        return;
      }
      const json = (await res.json()) as { data?: SupplierDashboardPayload };
      setData(json.data ?? null);
    } catch {
      if (!silent) notify.error("Network error while loading supplier dashboard.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useRealtimeTopic(
    ["po.updated", "quotation.updated", "damage.updated"],
    () => {
      void load(true);
    },
    { debounceMs: 250 },
  );

  const trendOption: EChartsCoreOption = useMemo(() => {
    const rows = data?.monthly_order_trend ?? [];
    return {
      color: ["#7c3aed", "#10b981", "#f59e0b"],
      tooltip: { trigger: "axis" },
      legend: { bottom: 0, textStyle: { fontSize: 11, color: "#64748b" } },
      grid: { left: 14, right: 16, top: 18, bottom: 36, containLabel: true },
      xAxis: {
        type: "category",
        data: rows.map((r) => r.month),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748b", fontSize: 11 },
      },
      yAxis: [
        {
          type: "value",
          splitLine: { lineStyle: { color: "#e2e8f0", type: "dashed" } },
          axisLabel: {
            color: "#64748b",
            fontSize: 11,
            formatter: (v: number) => (v >= 1000 ? `₹${(v / 1000).toFixed(0)}k` : `₹${v}`),
          },
        },
        {
          type: "value",
          splitLine: { show: false },
          axisLabel: { color: "#64748b", fontSize: 11 },
        },
      ],
      series: [
        {
          name: "Billed (₹)",
          type: "bar",
          barMaxWidth: 24,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => Math.round(r.billed_paise / 100)),
        },
        {
          name: "Paid (₹)",
          type: "bar",
          barMaxWidth: 24,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: rows.map((r) => Math.round(r.paid_paise / 100)),
        },
        {
          name: "Orders",
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          data: rows.map((r) => r.orders),
        },
      ],
    };
  }, [data]);

  const orderDonutOption: EChartsCoreOption = useMemo(() => {
    const items = (data?.order_status_breakdown ?? []).filter((x) => x.count > 0);
    return {
      color: ["#f59e0b", "#0ea5e9", "#7c3aed", "#6366f1", "#10b981"],
      tooltip: { trigger: "item", formatter: "{b}: <strong>{c} POs</strong> ({d}%)" },
      legend: { bottom: 0, icon: "circle", itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11, color: "#64748b" } },
      series: [
        {
          name: "Order Stages",
          type: "pie",
          radius: ["54%", "78%"],
          center: ["50%", "43%"],
          itemStyle: { borderRadius: 8, borderColor: "#ffffff", borderWidth: 2 },
          label: { show: false },
          data: items.map((i) => ({ name: i.label, value: i.count })),
        },
      ],
    };
  }, [data]);

  const quoteDonutOption: EChartsCoreOption = useMemo(() => {
    const items = (data?.quotation_status_breakdown ?? []).filter((x) => x.count > 0);
    return {
      color: ["#0ea5e9", "#10b981", "#f59e0b", "#ef4444"],
      tooltip: { trigger: "item", formatter: "{b}: <strong>{c}</strong> ({d}%)" },
      legend: { bottom: 0, icon: "circle", itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11, color: "#64748b" } },
      series: [
        {
          name: "Quotations",
          type: "pie",
          radius: ["54%", "78%"],
          center: ["50%", "43%"],
          itemStyle: { borderRadius: 8, borderColor: "#ffffff", borderWidth: 2 },
          label: { show: false },
          data: items.map((i) => ({ name: i.label, value: i.count })),
        },
      ],
    };
  }, [data]);

  const kycRows = useMemo(() => {
    const rows = data?.kyc_overview ?? [];
    if (kycFilter === "verified") return rows.filter((r) => r.kyc_complete);
    if (kycFilter === "incomplete") return rows.filter((r) => !r.kyc_complete);
    return rows;
  }, [data, kycFilter]);

  const kpis = data?.kpis;
  const isSupplierUser = Boolean(data?.is_locked_supplier);

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<LayoutDashboard className="h-5 w-5" />}
        title={isSupplierUser ? `${data?.supplier?.name || "Supplier"} — Dashboard` : "Supplier Dashboard"}
        description={
          isSupplierUser
            ? "Track incoming retailer purchase orders, submitted quotations, delivery milestones, settlements, and your KYC readiness."
            : "Live overview of supplier purchase orders, quotation win rates, payment settlements, and vendor KYC compliance."
        }
        chips={
          kpis
            ? [
                { label: `${kpis.total_orders} orders`, tone: "neutral" },
                { label: `${kpis.quotations_total} quotations`, tone: "info" },
                { label: `${kpis.kyc_verified_count} KYC verified`, tone: "ok" },
                ...(kpis.kyc_incomplete_count > 0
                  ? [{ label: `${kpis.kyc_incomplete_count} KYC incomplete`, tone: "warn" as const }]
                  : []),
              ]
            : []
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => void load()}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            {isSupplierUser ? (
              <Link
                href="/suppliers/quotations/new"
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Plus className="h-4 w-4" />
                Create Quotation
              </Link>
            ) : (
              <Link
                href="/purchases/create"
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Plus className="h-4 w-4" />
                New Purchase Order
              </Link>
            )}
          </div>
        }
      />

      {/* Retailer Supplier Workspace Tabs */}
      {!isSupplierUser ? (
        <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-line bg-surface p-2 shadow-2xs">
          <Link
            href="/inventory/suppliers"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <Building2 className="h-3.5 w-3.5" />
            Directory
          </Link>
          <span className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-2xs">
            <LayoutDashboard className="h-3.5 w-3.5" />
            Supplier Dashboard
          </span>
          <Link
            href="/suppliers/orders"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            Supplier Orders
          </Link>
          <Link
            href="/suppliers/quotations"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <FileText className="h-3.5 w-3.5" />
            Quotations
          </Link>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="rounded-2xl border border-line bg-surface p-16 text-center text-xs text-muted">
          Loading supplier analytics...
        </div>
      ) : !kpis ? (
        <div className="rounded-2xl border border-line bg-surface p-16 text-center text-xs text-muted">
          No supplier workspace data available yet.
        </div>
      ) : (
        <>
          {/* KPI Grid */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              icon={ShoppingBag}
              tone="accent"
              label="Total Purchase Orders"
              value={String(kpis.total_orders)}
              sub={`${kpis.quote_requested} awaiting quote · ${kpis.dispatched} dispatched`}
            />
            <StatTile
              icon={Wallet}
              tone="emerald"
              label="Total Billed / Paid"
              value={formatInr(kpis.total_billed_paise)}
              sub={`Paid ${formatInr(kpis.total_paid_paise)}`}
            />
            <StatTile
              icon={AlertTriangle}
              tone={kpis.total_due_paise > 0 ? "amber" : "emerald"}
              label="Outstanding Payable"
              value={formatInr(kpis.total_due_paise)}
              sub={kpis.total_due_paise > 0 ? "Pending settlement" : "All settled"}
            />
            <StatTile
              icon={TrendingUp}
              tone="sky"
              label="Quotation Win Rate"
              value={`${kpis.quote_win_rate_pct}%`}
              sub={`${kpis.quotations_accepted} accepted of ${kpis.quotations_total} quotes`}
            />
          </div>

          {/* Secondary Performance Strip */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-2xs">
              <div>
                <p className="text-xs font-semibold text-muted">On-Time Delivery Rate</p>
                <p className="mt-1 text-lg font-bold tabular-nums text-ink">
                  {kpis.on_time_rate_pct !== null ? `${kpis.on_time_rate_pct}%` : "No deliveries yet"}
                </p>
              </div>
              <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
                <Truck className="h-5 w-5" />
              </span>
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-2xs">
              <div>
                <p className="text-xs font-semibold text-muted">Avg Quoted Lead Time</p>
                <p className="mt-1 text-lg font-bold tabular-nums text-ink">
                  {kpis.avg_lead_time_days !== null ? `${kpis.avg_lead_time_days} days` : "—"}
                </p>
              </div>
              <span className="grid size-10 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
                <Clock className="h-5 w-5" />
              </span>
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-2xs">
              <div>
                <p className="text-xs font-semibold text-muted">KYC &amp; Portal Compliance</p>
                <p className="mt-1 text-lg font-bold tabular-nums text-ink">
                  {kpis.kyc_verified_count} / {kpis.total_suppliers} verified
                </p>
              </div>
              <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent">
                <ShieldCheck className="h-5 w-5" />
              </span>
            </div>
          </div>

          {/* 3 Charts Row */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-6 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <h3 className="text-sm font-semibold text-ink">6-Month Order Volume &amp; Settlements</h3>
              <p className="text-xs text-muted">Monthly purchase order billing versus paid settlements and order count.</p>
              <div className="mt-3">
                <Chart option={trendOption} height={260} />
              </div>
            </div>
            <div className="lg:col-span-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <h3 className="text-sm font-semibold text-ink">Order Fulfillment Mix</h3>
              <p className="text-xs text-muted">Active POs by supplier stage.</p>
              <div className="mt-3">
                {data.order_status_breakdown.some((x) => x.count > 0) ? (
                  <Chart option={orderDonutOption} height={260} />
                ) : (
                  <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-line bg-bg text-xs text-muted">
                    No purchase orders yet.
                  </div>
                )}
              </div>
            </div>
            <div className="lg:col-span-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <h3 className="text-sm font-semibold text-ink">Quotations Status</h3>
              <p className="text-xs text-muted">Breakdown of all supplier quotes.</p>
              <div className="mt-3">
                {kpis.quotations_total > 0 ? (
                  <Chart option={quoteDonutOption} height={260} />
                ) : (
                  <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-line bg-bg text-xs text-muted">
                    No quotations submitted yet.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* QUOTATIONS & KYC COMPLIANCE SECTION (Real Data!) */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-2xl border border-line bg-surface shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5">
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    {isSupplierUser ? "My KYC & Settlement Profile" : "Supplier KYC & Compliance Readiness"}
                  </h3>
                  <p className="text-xs text-muted">
                    GSTIN, bank/UPI settlement details, and Supplier Portal login status.
                  </p>
                </div>
                {!isSupplierUser ? (
                  <div className="inline-flex rounded-xl border border-line bg-bg p-0.5 text-[11px] font-semibold">
                    {(["all", "verified", "incomplete"] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setKycFilter(f)}
                        className={`cursor-pointer rounded-lg px-2.5 py-1 capitalize transition ${
                          kycFilter === f ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {isSupplierUser && data.supplier ? (
                <div className="p-4 space-y-3 text-xs">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-line bg-bg p-3">
                      <p className="text-[11px] text-muted">GSTIN</p>
                      <p className="mt-0.5 font-mono font-semibold text-ink">{data.supplier.gstin || "Not provided"}</p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg p-3">
                      <p className="text-[11px] text-muted">PAN / KYC Reference</p>
                      <p className="mt-0.5 font-mono font-semibold text-ink">
                        {data.supplier.pan || data.supplier.kyc_document_ref || "Not provided"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg p-3">
                      <p className="text-[11px] text-muted">Bank / UPI Settlement</p>
                      <p className="mt-0.5 font-semibold text-ink">
                        {data.supplier.bank_configured ? "Configured" : "Pending bank/UPI details"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg p-3">
                      <p className="text-[11px] text-muted">Payment Terms</p>
                      <p className="mt-0.5 font-semibold text-ink">{data.supplier.payment_terms || "Standard"}</p>
                    </div>
                  </div>
                  {data.supplier.missing_kyc_fields && data.supplier.missing_kyc_fields.length > 0 ? (
                    <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-300">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        Missing KYC items: <strong>{data.supplier.missing_kyc_fields.join(", ")}</strong>. Share with the store manager to enable instant bank payouts.
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>Your GSTIN &amp; bank payout KYC details are complete and verified.</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[540px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                        <th className="px-4 py-2.5">Supplier</th>
                        <th className="px-4 py-2.5">KYC Status</th>
                        <th className="px-4 py-2.5">Missing Details</th>
                        <th className="px-4 py-2.5 text-right">Spend / Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {kycRows.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-muted">
                            No suppliers match this KYC filter.
                          </td>
                        </tr>
                      ) : (
                        kycRows.slice(0, 10).map((s) => (
                          <tr key={s.id} className="hover:bg-surface-muted/35">
                            <td className="px-4 py-2.5">
                              <Link href={`/suppliers/${s.id}`} className="font-semibold text-ink hover:text-accent">
                                {s.name}
                              </Link>
                              <p className="font-mono text-[10.5px] text-muted">
                                {s.gstin || s.supplier_code || "No GSTIN"} · {s.has_login ? "Portal ON" : "No Login"}
                              </p>
                            </td>
                            <td className="px-4 py-2.5">
                              {s.kyc_complete ? (
                                <StatusBadge status="verified">Verified</StatusBadge>
                              ) : (
                                <StatusBadge status="pending">Incomplete</StatusBadge>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-muted">
                              {s.missing_fields.length > 0 ? s.missing_fields.join(", ") : "All complete"}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums">
                              <p className="font-semibold text-ink">{formatInr(s.total_spend_paise)}</p>
                              {s.pending_due_paise > 0 ? (
                                <p className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400">
                                  Due {formatInr(s.pending_due_paise)}
                                </p>
                              ) : null}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Recent Quotations Panel */}
            <div className="lg:col-span-5 rounded-2xl border border-line bg-surface shadow-2xs">
              <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Recent Quotations</h3>
                  <p className="text-xs text-muted">Latest supplier price proposals &amp; approvals.</p>
                </div>
                <Link
                  href="/suppliers/quotations"
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:underline"
                >
                  All quotes <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <div className="divide-y divide-line">
                {data.recent_quotations.length === 0 ? (
                  <div className="p-8 text-center text-xs text-muted">
                    No quotations submitted yet.
                  </div>
                ) : (
                  data.recent_quotations.slice(0, 6).map((q) => (
                    <Link
                      key={q.id}
                      href={`/suppliers/quotations/${q.id}`}
                      className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-surface-muted/35"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink">
                          {q.quote_number} {q.po_number ? <span className="text-muted">· {q.po_number}</span> : null}
                        </p>
                        <p className="truncate text-[11px] text-muted">
                          {q.supplier_name || "Supplier"} · {new Date(q.created_at).toLocaleDateString("en-IN")}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-xs font-bold tabular-nums text-ink">{formatInr(q.total_paise)}</p>
                        <span className="text-[10.5px] font-semibold capitalize text-muted">{q.status}</span>
                      </div>
                    </Link>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Recent Purchase Orders Table */}
          <div className="rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
              <h3 className="text-sm font-semibold text-ink">Recent Purchase Orders</h3>
              <Link
                href={isSupplierUser ? "/suppliers/orders" : "/inventory/purchase-orders"}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:underline"
              >
                View all orders <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-4 py-2.5">PO #</th>
                    <th className="px-4 py-2.5">Supplier</th>
                    <th className="px-4 py-2.5">Warehouse</th>
                    <th className="px-4 py-2.5">Stage</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                    <th className="px-4 py-2.5 text-right">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.recent_orders.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-muted">
                        No purchase orders recorded yet.
                      </td>
                    </tr>
                  ) : (
                    data.recent_orders.slice(0, 8).map((po) => (
                      <tr key={po.id} className="hover:bg-surface-muted/35">
                        <td className="px-4 py-2.5">
                          <Link
                            href={isSupplierUser ? `/suppliers/orders/${po.id}` : `/purchases/${po.id}`}
                            className="font-bold text-accent hover:underline"
                          >
                            {po.number}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 font-medium text-ink">{po.supplier_name || "—"}</td>
                        <td className="px-4 py-2.5 text-muted">{po.store_name || "—"}</td>
                        <td className="px-4 py-2.5">
                          <StatusBadge
                            status={
                              po.supplier_stage === "delivered"
                                ? "delivered"
                                : po.supplier_stage === "dispatched"
                                  ? "in_transit"
                                  : "pending"
                            }
                          >
                            {(po.supplier_stage || po.status || "new").replace(/_/g, " ")}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">
                          {formatInr(po.total_paise)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                          {formatInr(po.due_paise)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function StatTile({
  icon: Icon,
  tone,
  label,
  value,
  sub,
}: {
  icon: typeof Wallet;
  tone: "accent" | "emerald" | "amber" | "sky";
  label: string;
  value: string;
  sub?: string;
}) {
  const cls = {
    accent: "bg-accent-soft text-accent",
    emerald: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300",
    amber: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300",
    sky: "bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300",
  }[tone];

  return (
    <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
      <div className="flex items-center gap-2.5">
        <span className={`grid size-8 shrink-0 place-items-center rounded-xl ${cls}`}>
          <Icon className="h-4 w-4" />
        </span>
        <span className="text-xs font-semibold text-muted">{label}</span>
      </div>
      <p className="mt-2.5 text-xl font-bold tracking-tight tabular-nums text-ink">{value}</p>
      {sub ? <p className="mt-0.5 text-[11px] text-muted">{sub}</p> : null}
    </div>
  );
}
