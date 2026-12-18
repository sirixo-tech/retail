"use client";

import {
  Button,
  Chart,
  ErrorStateBanner,
  formatCurrency,
  usePlatformLocalization,
  type CurrencyConfig,
} from "@selfx/ui";
import type { EChartsCoreOption } from "echarts";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  PieChart,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  TrendingUp,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, extractApiError } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

type OverviewInvoice = {
  id: string;
  number: string;
  tenant_id?: string | null;
  tenant_name?: string | null;
  tenant_slug?: string | null;
  plan_name?: string | null;
  title?: string | null;
  payment_link_id?: string | null;
  status: string;
  currency?: string | null;
  total_paise: number;
  gateway?: string | null;
  payment_gateway?: string | null;
  issued_at?: string | null;
  paid_at?: string | null;
  created_at?: string | null;
};

type MonthlyRevenueBucket = {
  key: string;
  label: string;
  revenue_paise: number;
  tax_paise: number;
  count: number;
};

type GatewayBreakdownRow = {
  gateway: string;
  label: string;
  amount_paise: number;
  count: number;
  share_pct: number;
};

type PaymentsAnalytics = {
  total_revenue_paise: number;
  monthly_revenue_paise: number;
  total_transactions: number;
  total_tax_paise: number;
  status_counts: {
    paid: number;
    pending: number;
    failed: number;
    refunded: number;
    void: number;
  };
  revenue_last_12_months: MonthlyRevenueBucket[];
  by_gateway: GatewayBreakdownRow[];
};

type PaymentsOverviewPayload = {
  invoices?: OverviewInvoice[];
  analytics?: PaymentsAnalytics;
  stats?: {
    total_collected_paise?: number;
    total_invoices?: number;
    paid_invoices?: number;
    pending_invoices?: number;
  };
};

const GATEWAY_LABELS: Record<string, string> = {
  razorpay: "Razorpay",
  stripe: "Stripe",
  phonepe: "PhonePe",
  paytm: "Paytm",
  payu: "PayU",
  paypal: "PayPal",
  bank_transfer: "Bank Transfer / UTR",
  manual_bank: "Manual Bank",
  manual: "Manual",
};

const BAR_COLORS = [
  "bg-accent",
  "bg-sky-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-indigo-500",
];

function humanGateway(gw?: string | null): string {
  if (!gw) return "—";
  const key = gw.trim().toLowerCase();
  return GATEWAY_LABELS[key] ?? gw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtDate(val?: string | null): string {
  if (!val) return "—";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function PaymentStatusPill({ status }: { status?: string | null }) {
  const s = (status ?? "").toLowerCase();
  if (s === "paid") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
        <span className="size-1.5 rounded-full bg-emerald-500" />
        Paid
      </span>
    );
  }
  if (s === "open" || s === "pending") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11.5px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
        <span className="size-1.5 rounded-full bg-amber-500" />
        {s === "open" ? "Open" : "Pending"}
      </span>
    );
  }
  if (s === "refunded") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11.5px] font-medium text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200">
        <span className="size-1.5 rounded-full bg-sky-500" />
        Refunded
      </span>
    );
  }
  if (s === "past_due" || s === "void" || s === "voided" || s === "failed" || s === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11.5px] font-medium text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
        <span className="size-1.5 rounded-full bg-rose-500" />
        {s === "past_due"
          ? "Past Due"
          : s === "failed"
            ? "Failed"
            : s === "cancelled"
              ? "Cancelled"
              : "Void"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11.5px] font-medium capitalize text-muted">
      <span className="size-1.5 rounded-full bg-slate-400" />
      {s || "Unknown"}
    </span>
  );
}

function readChartTheme() {
  if (typeof window === "undefined") {
    return {
      isDark: false,
      accent: "rgb(242, 107, 33)",
      ink: "rgb(15, 23, 42)",
      muted: "rgb(100, 116, 139)",
      line: "rgb(226, 232, 240)",
      surface: "rgb(255, 255, 255)",
    };
  }
  const el = document.documentElement;
  const styles = getComputedStyle(el);
  const isDark = el.dataset.theme === "dark" || el.classList.contains("dark");
  const get = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  return {
    isDark,
    accent: get("--accent", "rgb(242, 107, 33)"),
    ink: get("--ink", isDark ? "rgb(248, 250, 252)" : "rgb(15, 23, 42)"),
    muted: get("--muted", isDark ? "rgb(161, 161, 170)" : "rgb(100, 116, 139)"),
    line: get("--line", isDark ? "rgb(34, 34, 34)" : "rgb(230, 232, 239)"),
    surface: get("--surface", isDark ? "rgb(10, 10, 10)" : "rgb(255, 255, 255)"),
  };
}

export default function PaymentsOverviewPage() {
  const { default_currency: defaultCurrency, currencies } = usePlatformLocalization();

  const [data, setData] = useState<PaymentsOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [themeRevision, setThemeRevision] = useState(0);

  const resolveCurrency = useCallback(
    (code?: string | null): CurrencyConfig => {
      if (!code) return defaultCurrency;
      const upper = code.toUpperCase();
      return currencies.find((c) => c.code.toUpperCase() === upper) ?? { ...defaultCurrency, code: upper };
    },
    [currencies, defaultCurrency],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data?: PaymentsOverviewPayload }>("/api/v1/platform/payments-overview");
      setData(res?.data ?? {});
    } catch (err) {
      setError(extractApiError(err, "Failed to load payments analytics."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep Apache ECharts synced whenever light/dark theme or portal accent changes
  useEffect(() => {
    if (typeof window === "undefined") return;
    const observer = new MutationObserver(() => {
      setThemeRevision((n) => n + 1);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent", "class", "style"],
    });
    return () => observer.disconnect();
  }, []);

  const analytics: PaymentsAnalytics = useMemo(() => {
    if (data?.analytics) return data.analytics;
    return {
      total_revenue_paise: data?.stats?.total_collected_paise ?? 0,
      monthly_revenue_paise: 0,
      total_transactions: data?.stats?.total_invoices ?? (data?.invoices?.length ?? 0),
      total_tax_paise: 0,
      status_counts: {
        paid: data?.stats?.paid_invoices ?? 0,
        pending: data?.stats?.pending_invoices ?? 0,
        failed: 0,
        refunded: 0,
        void: 0,
      },
      revenue_last_12_months: [],
      by_gateway: [],
    };
  }, [data]);

  const recentInvoices = useMemo(() => (data?.invoices ?? []).slice(0, 10), [data?.invoices]);

  const failedVoidCount =
    Number(analytics.status_counts?.failed ?? 0) + Number(analytics.status_counts?.void ?? 0);

  const chartOption: EChartsCoreOption = useMemo(() => {
    // Depend on themeRevision so ECharts redraws smoothly on dark/light switch
    void themeRevision;
    const t = readChartTheme();
    const seriesData = analytics.revenue_last_12_months ?? [];
    const labels = seriesData.map((m) => m.label.replace(/\s+\d{4}$/, ""));
    const fullLabels = seriesData.map((m) => m.label);
    const values = seriesData.map((m) => Number(m.revenue_paise ?? 0) / 100);

    return {
      animationDuration: 450,
      grid: {
        top: 20,
        right: 16,
        bottom: 28,
        left: 16,
        containLabel: true,
      },
      tooltip: {
        trigger: "axis",
        axisPointer: {
          type: "shadow",
          shadowStyle: {
            color: t.isDark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.04)",
          },
        },
        backgroundColor: t.surface,
        borderColor: t.line,
        borderWidth: 1,
        textStyle: {
          color: t.ink,
          fontSize: 12,
        },
        formatter: (params: unknown) => {
          const items = Array.isArray(params) ? params : [params];
          const first = items[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? 0;
          const bucket = seriesData[idx];
          if (!bucket) return "";
          const revStr = formatCurrency(bucket.revenue_paise, defaultCurrency);
          const taxStr = formatCurrency(bucket.tax_paise, defaultCurrency);
          return [
            `<div style="font-weight:600;margin-bottom:4px;">${fullLabels[idx] || bucket.label}</div>`,
            `<div>Revenue: <strong>${revStr}</strong></div>`,
            `<div style="opacity:0.75;">Tax: ${taxStr} · ${bucket.count} ${bucket.count === 1 ? "payment" : "payments"}</div>`,
          ].join("");
        },
      },
      xAxis: {
        type: "category",
        data: labels,
        axisLine: { lineStyle: { color: t.line } },
        axisTick: { show: false },
        axisLabel: {
          color: t.muted,
          fontSize: 11,
        },
      },
      yAxis: {
        type: "value",
        splitNumber: 4,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: {
          lineStyle: {
            color: t.line,
            type: "dashed",
          },
        },
        axisLabel: {
          color: t.muted,
          fontSize: 11,
          formatter: (val: number) => {
            if (val === 0) return `${defaultCurrency.symbol}0`;
            if (val >= 100000) return `${defaultCurrency.symbol}${(val / 1000).toFixed(0)}k`;
            if (val >= 1000) return `${defaultCurrency.symbol}${(val / 1000).toFixed(1)}k`;
            return `${defaultCurrency.symbol}${val}`;
          },
        },
      },
      series: [
        {
          name: "Revenue",
          type: "bar",
          data: values,
          barMaxWidth: 28,
          itemStyle: {
            color: t.accent,
            borderRadius: [8, 8, 2, 2],
          },
          emphasis: {
            itemStyle: {
              opacity: 0.9,
            },
          },
        },
      ],
    };
  }, [analytics.revenue_last_12_months, defaultCurrency, themeRevision]);

  const twelveMonthTotalPaise = useMemo(
    () =>
      (analytics.revenue_last_12_months ?? []).reduce(
        (acc, b) => acc + Number(b.revenue_paise ?? 0),
        0,
      ),
    [analytics.revenue_last_12_months],
  );

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        icon={PieChart}
        iconClass="bg-accent text-accent-ink"
        title="Payments Overview"
        subtitle="Revenue, transactions, and payment analytics."
        actions={
          <>
            <Link
              href="/payment-links/new"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-3.5 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
            >
              <Plus className="size-4" />
              New Payment Link
            </Link>
            <Link
              href="/transactions"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              Transactions
            </Link>
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load payments overview"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      ) : null}

      {/* Row 1 — 4 Executive KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              TOTAL REVENUE
            </span>
            <span className="grid size-9 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
              <TrendingUp className="size-4" />
            </span>
          </div>
          <p className="num mt-3 text-[24px] font-semibold tracking-tight text-ink">
            {formatCurrency(analytics.total_revenue_paise, defaultCurrency)}
          </p>
          <p className="mt-1 text-[12px] text-muted">Net collected across all paid invoices</p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              MONTHLY REVENUE
            </span>
            <span className="grid size-9 place-items-center rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-300">
              <CalendarDays className="size-4" />
            </span>
          </div>
          <p className="num mt-3 text-[24px] font-semibold tracking-tight text-ink">
            {formatCurrency(analytics.monthly_revenue_paise, defaultCurrency)}
          </p>
          <p className="mt-1 text-[12px] text-muted">Collected in the current billing month</p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              TOTAL TRANSACTIONS
            </span>
            <span className="grid size-9 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
              <Activity className="size-4" />
            </span>
          </div>
          <p className="num mt-3 text-[24px] font-semibold tracking-tight text-ink">
            {analytics.total_transactions.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-[12px] text-muted">Subscriptions and payment links combined</p>
        </article>

        <article className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              TOTAL TAX
            </span>
            <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent-strong">
              <Receipt className="size-4" />
            </span>
          </div>
          <p className="num mt-3 text-[24px] font-semibold tracking-tight text-ink">
            {formatCurrency(analytics.total_tax_paise, defaultCurrency)}
          </p>
          <p className="mt-1 text-[12px] text-muted">GST collected on settled invoices</p>
        </article>
      </div>

      {/* Row 2 — 4 Status Breakdown Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href="/transactions?status=paid"
          className="group flex cursor-pointer items-center justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs transition hover:border-emerald-300 dark:hover:border-emerald-800"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="size-5" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">PAID</p>
              <p className="num mt-0.5 text-[20px] font-semibold text-ink">
                {analytics.status_counts?.paid ?? 0}
              </p>
            </div>
          </div>
          <ArrowRight className="size-4 text-faint transition group-hover:translate-x-0.5 group-hover:text-emerald-600" />
        </Link>

        <Link
          href="/transactions?status=pending"
          className="group flex cursor-pointer items-center justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs transition hover:border-amber-300 dark:hover:border-amber-800"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
              <Clock className="size-5" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                PENDING
              </p>
              <p className="num mt-0.5 text-[20px] font-semibold text-ink">
                {analytics.status_counts?.pending ?? 0}
              </p>
            </div>
          </div>
          <ArrowRight className="size-4 text-faint transition group-hover:translate-x-0.5 group-hover:text-amber-600" />
        </Link>

        <Link
          href="/transactions?status=void"
          className="group flex cursor-pointer items-center justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs transition hover:border-rose-300 dark:hover:border-rose-800"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
              <XCircle className="size-5" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                FAILED / VOID
              </p>
              <p className="num mt-0.5 text-[20px] font-semibold text-ink">{failedVoidCount}</p>
            </div>
          </div>
          <ArrowRight className="size-4 text-faint transition group-hover:translate-x-0.5 group-hover:text-rose-600" />
        </Link>

        <Link
          href="/transactions?status=refunded"
          className="group flex cursor-pointer items-center justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs transition hover:border-sky-300 dark:hover:border-sky-800"
        >
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
              <RotateCcw className="size-5" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                REFUNDED
              </p>
              <p className="num mt-0.5 text-[20px] font-semibold text-ink">
                {analytics.status_counts?.refunded ?? 0}
              </p>
            </div>
          </div>
          <ArrowRight className="size-4 text-faint transition group-hover:translate-x-0.5 group-hover:text-sky-600" />
        </Link>
      </div>

      {/* Row 3 — 2-Column Analytics Bento */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Revenue (Last 12 Months) ECharts Bar Chart */}
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">Revenue (Last 12 Months)</h2>
              <p className="text-[12.5px] text-muted">
                Monthly settled billing volume in {defaultCurrency.code}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-bg px-3 py-1.5 text-right">
              <span className="block text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                12-Month Total
              </span>
              <span className="num text-[14px] font-semibold text-ink">
                {formatCurrency(twelveMonthTotalPaise, defaultCurrency)}
              </span>
            </div>
          </div>

          {loading && !data ? (
            <div className="grid h-[290px] place-items-center text-[13px] text-muted">
              Loading revenue chart...
            </div>
          ) : (
            <Chart option={chartOption} height={290} />
          )}
        </section>

        {/* Right: By Gateway Breakdown */}
        <section className="flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-4">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">By Gateway</h2>
              <p className="text-[12.5px] text-muted">Settled revenue share by payment method</p>
            </div>
            <CreditCard className="size-4 text-muted" />
          </div>

          {loading && !data ? (
            <div className="grid flex-1 place-items-center text-[13px] text-muted">
              Loading gateway mix...
            </div>
          ) : (analytics.by_gateway ?? []).length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-line bg-bg/60 p-6 text-center">
              <CreditCard className="size-6 text-faint" />
              <p className="mt-2 text-[13px] font-semibold text-ink">No settled payments yet</p>
              <p className="mt-0.5 text-[12px] text-muted">
                Gateway distribution appears here once stores settle invoices or payment links.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {analytics.by_gateway.map((row, idx) => {
                const pct = Math.max(0, Math.min(100, Number(row.share_pct ?? 0)));
                const barTone = BAR_COLORS[idx % BAR_COLORS.length];
                return (
                  <div key={row.gateway} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-ink">
                          {row.label || humanGateway(row.gateway)}
                        </p>
                        <p className="text-[11.5px] text-muted">
                          {row.count} {row.count === 1 ? "txn" : "txns"} · {pct.toFixed(1)}%
                        </p>
                      </div>
                      <span className="num shrink-0 text-[13.5px] font-semibold text-ink">
                        {formatCurrency(row.amount_paise, defaultCurrency)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${barTone}`}
                        style={{ width: `${Math.max(pct, pct > 0 ? 4 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Row 4 — Recent Payments Card */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[15.5px] font-semibold text-ink">Recent Payments</h2>
            <p className="text-[12.5px] text-muted">
              Latest subscription renewals and custom payment link transactions
            </p>
          </div>
          <Link
            href="/transactions"
            className="inline-flex cursor-pointer items-center gap-1 text-[13px] font-semibold text-accent transition hover:underline"
          >
            View all
            <ArrowRight className="size-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-5 py-3">Invoice #</th>
                <th className="px-4 py-3">Store</th>
                <th className="px-4 py-3">Plan / Purpose</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Gateway</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-5 py-3 text-right">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading && !data ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-[13px] text-muted">
                    Loading recent payments...
                  </td>
                </tr>
              ) : recentInvoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-[13px] text-muted">
                    No payment transactions recorded yet.
                  </td>
                </tr>
              ) : (
                recentInvoices.map((inv) => {
                  const rowCurrency = resolveCurrency(inv.currency);
                  const purpose =
                    inv.plan_name ||
                    inv.title ||
                    (inv.payment_link_id ? "Payment Link" : "Subscription");

                  return (
                    <tr key={inv.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-5 py-3">
                        <Link
                          href={`/transactions/${inv.id}`}
                          className="font-mono text-[12.5px] font-semibold text-accent hover:underline"
                        >
                          {inv.number}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink">{inv.tenant_name || "Store"}</div>
                        {inv.tenant_slug ? (
                          <div className="text-[11.5px] text-muted">{inv.tenant_slug}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-ink">
                        <span>{purpose}</span>
                        {inv.payment_link_id ? (
                          <span className="ml-2 inline-flex items-center rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10.5px] font-medium text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200">
                            Link
                          </span>
                        ) : null}
                      </td>
                      <td className="num px-4 py-3 text-right font-semibold text-ink">
                        {formatCurrency(inv.total_paise, rowCurrency)}
                      </td>
                      <td className="px-4 py-3 text-[12.5px] text-muted">
                        {humanGateway(inv.gateway || inv.payment_gateway)}
                      </td>
                      <td className="px-4 py-3">
                        <PaymentStatusPill status={inv.status} />
                      </td>
                      <td className="num px-5 py-3 text-right text-[12px] text-muted">
                        {fmtDate(inv.paid_at || inv.issued_at || inv.created_at)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
