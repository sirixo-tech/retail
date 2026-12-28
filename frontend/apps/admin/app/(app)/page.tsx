"use client";

import { formatDateIST } from "@selfx/types";
import {
  Chart,
  formatCurrency,
  usePlatformLocalization,
  type CurrencyConfig,
} from "@selfx/ui";
import type { EChartsCoreOption } from "echarts";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Coins,
  CreditCard,
  Languages,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Link2,
  PieChart,
  Plus,
  Receipt,
  Settings,
  Store,
  Timer,
  TrendingDown,
  TrendingUp,
  UserPlus,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";

type StoreAccount = {
  id: string;
  name: string;
  slug: string;
  kind?: string;
  status: string;
  plan?: string | null;
  plan_code?: string | null;
  plan_cycle?: string | null;
  created_at?: string | null;
};

type PlanRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  target_kind?: string;
  subscribers_count?: number;
};

type SubscriptionRow = {
  id: string;
  tenant_id?: string;
  tenant?: string;
  tenant_slug?: string;
  plan?: string;
  plan_code?: string;
  status: string;
  amount_paise?: number;
  cycle?: string | null;
  current_period_start?: string | null;
  current_period_end?: string | null;
  trial_ends_at?: string | null;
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

type OverviewInvoice = {
  id: string;
  number: string;
  tenant_id?: string | null;
  tenant_name?: string | null;
  tenant_slug?: string | null;
  plan_name?: string | null;
  plan_code?: string | null;
  plan_cycle?: string | null;
  title?: string | null;
  payment_link_id?: string | null;
  status: string;
  currency?: string | null;
  total_paise: number;
  refunded_paise?: number;
  tax_paise?: number;
  gateway?: string | null;
  payment_gateway?: string | null;
  paid_at?: string | null;
  issued_at?: string | null;
  created_at?: string | null;
};

type OverviewUtr = {
  id: string;
  status?: string | null;
  amount_paise?: number;
  tenant_name?: string | null;
  created_at?: string | null;
};

type PaymentsOverviewPayload = {
  stats?: {
    total_collected_paise?: number;
    total_invoices?: number;
    paid_invoices?: number;
    pending_invoices?: number;
    pending_utrs_count?: number;
    pending_utrs_paise?: number;
    active_subscriptions?: number;
    trial_subscriptions?: number;
    mrr_paise?: number;
  };
  analytics?: {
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
  invoices?: OverviewInvoice[];
  utrs?: OverviewUtr[];
};

type HealthCheck = {
  ok: boolean;
  driver?: string;
};

type HealthPayload = {
  status: string;
  checks?: {
    database?: HealthCheck;
    redis?: HealthCheck;
    typesense?: HealthCheck;
    storage?: HealthCheck;
    queue?: HealthCheck;
  };
};

type LogStats = {
  total: number;
  unresolved: number;
  critical: number;
  last_24h: number;
  resolved: number;
};

type LogsPayload = {
  stats?: LogStats;
  summary?: LogStats;
};

type BackupItem = {
  filename: string;
  size_bytes: number;
  size_formatted: string;
  created_at: string;
  checksum: string;
};

type BackupsPayload = {
  backups: BackupItem[];
  total_count: number;
  database_driver?: string;
  auto_retention_days?: number;
};

type QueueStatusPayload = {
  driver?: string;
  status?: string;
  pending_jobs?: number;
  failed_jobs?: number;
};

type SupportSummary = {
  total: number;
  open_queue: number;
  escalated_customer: number;
  tenant_direct: number;
  urgent_open: number;
  resolved: number;
};

type SupportPayload = {
  summary?: SupportSummary;
};

const GATEWAY_LABELS: Record<string, string> = {
  razorpay: "Razorpay",
  stripe: "Stripe",
  phonepe: "PhonePe",
  paytm: "Paytm",
  payu: "PayU",
  paypal: "PayPal",
  paystack: "Paystack",
  flutterwave: "Flutterwave",
  mollie: "Mollie",
  dodopayments: "DodoPayments",
  bank_transfer: "Bank Transfer",
  manual_bank: "Manual Bank",
  manual: "Manual",
};

const PLAN_BAR_TONES = [
  "bg-accent",
  "bg-emerald-500",
  "bg-sky-500",
  "bg-amber-500",
];

const GATEWAY_BAR_TONES = [
  "bg-sky-500",
  "bg-accent",
  "bg-emerald-500",
  "bg-amber-500",
];

function humanGateway(gw?: string | null): string {
  if (!gw) return "—";
  const key = gw.trim().toLowerCase();
  return GATEWAY_LABELS[key] ?? gw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function humanCycle(cycle?: string | null): string {
  if (!cycle) return "";
  const c = cycle.trim().toLowerCase();
  if (c === "annual" || c === "yearly") return "Yearly";
  if (c === "quarterly") return "Quarterly";
  if (c === "monthly") return "Monthly";
  return c.charAt(0).toUpperCase() + c.slice(1);
}

function getInitials(name?: string | null): string {
  const clean = (name ?? "").trim();
  if (!clean) return "ST";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function formatRelativeTime(value?: string | null): string {
  if (!value) return "—";
  const ts = new Date(value).getTime();
  if (!Number.isFinite(ts)) return "—";
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 0) {
    const absMin = Math.round(Math.abs(diffSec) / 60);
    if (absMin < 60) return `in ${absMin}m`;
    const absHr = Math.round(absMin / 60);
    if (absHr < 24) return `in ${absHr}h`;
    return `in ${Math.round(absHr / 24)}d`;
  }
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo ago`;
  return `${Math.floor(diffMonths / 12)}y ago`;
}

function colorWithAlpha(cssColor: string, alpha: number): string {
  const raw = cssColor.trim();
  if (raw.startsWith("#")) {
    const hex = raw.slice(1);
    const full =
      hex.length === 3
        ? hex
            .split("")
            .map((ch) => ch + ch)
            .join("")
        : hex.slice(0, 6);
    if (full.length === 6) {
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    }
  }
  const rgbMatch = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${alpha})`;
  }
  return `rgba(242, 107, 33, ${alpha})`;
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
      emerald: "rgb(16, 185, 129)",
      rose: "rgb(244, 63, 94)",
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
    emerald: isDark ? "rgb(52, 211, 153)" : "rgb(16, 185, 129)",
    rose: isDark ? "rgb(251, 113, 133)" : "rgb(244, 63, 94)",
  };
}

function monthKeyFromDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function buildEmpty12Months(): MonthlyRevenueBucket[] {
  const now = new Date();
  const buckets: MonthlyRevenueBucket[] = [];
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
    buckets.push({
      key: monthKeyFromDate(dt),
      label: dt.toLocaleDateString("en-US", { month: "short", year: "numeric" }),
      revenue_paise: 0,
      tax_paise: 0,
      count: 0,
    });
  }
  return buckets;
}

function PaymentStatusPill({ status }: { status?: string | null }) {
  const s = (status ?? "").toLowerCase();
  if (s === "paid") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
        <span className="size-1.5 rounded-full bg-emerald-500" />
        Paid
      </span>
    );
  }
  if (s === "open" || s === "pending") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
        <span className="size-1.5 rounded-full bg-amber-500" />
        {s === "open" ? "Open" : "Pending"}
      </span>
    );
  }
  if (s === "refunded") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300">
        <span className="size-1.5 rounded-full bg-sky-500" />
        Refunded
      </span>
    );
  }
  if (s === "past_due" || s === "void" || s === "voided" || s === "failed" || s === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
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
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-semibold capitalize text-muted">
      <span className="size-1.5 rounded-full bg-slate-400" />
      {s || "Unknown"}
    </span>
  );
}

function StoreStatusPill({ status }: { status?: string | null }) {
  const s = (status ?? "").toLowerCase();
  if (s === "active") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
        <span className="size-1.5 rounded-full bg-emerald-500" />
        Active
      </span>
    );
  }
  if (s === "trial" || s === "trialing") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300">
        <span className="size-1.5 rounded-full bg-sky-500" />
        Trial
      </span>
    );
  }
  if (s === "suspended" || s === "cancelled" || s === "canceled") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
        <span className="size-1.5 rounded-full bg-rose-500" />
        {s === "suspended" ? "Suspended" : "Cancelled"}
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold capitalize text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
      <span className="size-1.5 rounded-full bg-amber-500" />
      {s || "Pending"}
    </span>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const { default_currency: defaultCurrency, currencies } = usePlatformLocalization();

  const [adminName, setAdminName] = useState("Platform");
  const [stores, setStores] = useState<StoreAccount[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [paymentsOverview, setPaymentsOverview] = useState<PaymentsOverviewPayload | null>(null);
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [logStats, setLogStats] = useState<LogStats | null>(null);
  const [backupsData, setBackupsData] = useState<BackupsPayload | null>(null);
  const [queueStatus, setQueueStatus] = useState<QueueStatusPayload | null>(null);
  const [supportSummary, setSupportSummary] = useState<SupportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [themeRevision, setThemeRevision] = useState(0);

  const resolveCurrency = useCallback(
    (code?: string | null): CurrencyConfig => {
      if (!code) return defaultCurrency;
      const upper = code.toUpperCase();
      return currencies.find((c) => c.code.toUpperCase() === upper) ?? { ...defaultCurrency, code: upper };
    },
    [currencies, defaultCurrency],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const [
          meRes,
          storesRes,
          subsRes,
          plansRes,
          payRes,
          healthRes,
          logsRes,
          backupsRes,
          queueRes,
          supportRes,
        ] = await Promise.allSettled([
          api<{ data?: { name?: string } }>("/api/v1/auth/platform/me"),
          api<{ data?: StoreAccount[] }>("/api/v1/platform/tenants"),
          api<{ data?: SubscriptionRow[] }>("/api/v1/platform/subscriptions"),
          api<{ data?: PlanRow[] }>("/api/v1/platform/plans"),
          api<{ data?: PaymentsOverviewPayload }>("/api/v1/platform/payments-overview"),
          fetch("/api/v1/platform/health", {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).then((r) => (r.status !== 401 && r.status !== 403 ? r.json() : null)),
          api<{ data?: LogsPayload }>("/api/v1/platform/logs"),
          api<{ data?: BackupsPayload }>("/api/v1/platform/backups"),
          api<{ data?: QueueStatusPayload }>("/api/v1/platform/queue-status"),
          api<{ data?: SupportPayload }>("/api/v1/platform/support/tickets"),
        ]);

        if (!active) return;

        if (meRes.status === "fulfilled" && meRes.value?.data?.name) {
          setAdminName(meRes.value.data.name.split(" ")[0] || "Platform");
        }
        if (storesRes.status === "fulfilled" && Array.isArray(storesRes.value?.data)) {
          setStores(storesRes.value.data);
        }
        if (subsRes.status === "fulfilled" && Array.isArray(subsRes.value?.data)) {
          setSubscriptions(subsRes.value.data);
        }
        if (plansRes.status === "fulfilled" && Array.isArray(plansRes.value?.data)) {
          setPlans(plansRes.value.data);
        }
        if (payRes.status === "fulfilled" && payRes.value?.data) {
          setPaymentsOverview(payRes.value.data);
        }
        if (healthRes.status === "fulfilled" && healthRes.value?.data) {
          setHealth(healthRes.value.data as HealthPayload);
        }
        if (logsRes.status === "fulfilled" && logsRes.value?.data) {
          const stats = logsRes.value.data.stats ?? logsRes.value.data.summary ?? null;
          if (stats) setLogStats(stats);
        }
        if (backupsRes.status === "fulfilled" && backupsRes.value?.data) {
          setBackupsData(backupsRes.value.data);
        }
        if (queueRes.status === "fulfilled" && queueRes.value?.data) {
          setQueueStatus(queueRes.value.data);
        }
        if (supportRes.status === "fulfilled" && supportRes.value?.data?.summary) {
          setSupportSummary(supportRes.value.data.summary);
        }
      } catch (err) {
        console.error("Dashboard telemetry load error:", err);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  // Re-render ECharts smoothly when dark/light mode or Super Admin accent palette changes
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

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  }, []);

  const currentDateLabel = useMemo(() => {
    return formatDateIST(new Date(), {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  }, []);

  // Core KPIs
  const totalStoresCount = stores.length;
  const activeStoresCount = useMemo(
    () => stores.filter((s) => (s.status || "").toLowerCase() === "active").length,
    [stores],
  );
  const pendingStores = useMemo(
    () => stores.filter((s) => /pending|review|submitted/i.test(s.status || "")),
    [stores],
  );
  const activePlansCount = useMemo(
    () => plans.filter((p) => (p.status || "").toLowerCase() === "active").length || plans.length,
    [plans],
  );

  const onTrialCount = useMemo(() => {
    const trialStoreIds = new Set<string>();
    stores.forEach((s) => {
      const st = (s.status || "").toLowerCase();
      if (st === "trial" || st === "trialing") trialStoreIds.add(s.id);
    });
    subscriptions.forEach((sub) => {
      const st = (sub.status || "").toLowerCase();
      if (st === "trial" || st === "trialing") trialStoreIds.add(sub.tenant_id || sub.id);
    });
    return trialStoreIds.size;
  }, [stores, subscriptions]);

  const newSignups7d = useMemo(() => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return stores.filter((s) => {
      if (!s.created_at) return false;
      const ms = new Date(s.created_at).getTime();
      return Number.isFinite(ms) && ms >= weekAgo;
    }).length;
  }, [stores]);

  const totalRevenuePaise = useMemo(() => {
    const analyticsRev = paymentsOverview?.analytics?.total_revenue_paise;
    if (typeof analyticsRev === "number") return analyticsRev;
    const collected = paymentsOverview?.stats?.total_collected_paise;
    if (typeof collected === "number") return collected;
    return 0;
  }, [paymentsOverview]);

  const paidTransactionsCount =
    paymentsOverview?.analytics?.status_counts?.paid ??
    paymentsOverview?.stats?.paid_invoices ??
    0;

  // Row 2 Left: Revenue trend (Last 12 months)
  const revenue12Months = useMemo<MonthlyRevenueBucket[]>(() => {
    const list = paymentsOverview?.analytics?.revenue_last_12_months;
    if (Array.isArray(list) && list.length > 0) return list;
    return buildEmpty12Months();
  }, [paymentsOverview]);

  const revenueSummary = useMemo(() => {
    const total12 = revenue12Months.reduce((acc, b) => acc + Number(b.revenue_paise ?? 0), 0);
    const half = Math.floor(revenue12Months.length / 2);
    const prior6 = revenue12Months
      .slice(0, half)
      .reduce((acc, b) => acc + Number(b.revenue_paise ?? 0), 0);
    const recent6 = revenue12Months
      .slice(half)
      .reduce((acc, b) => acc + Number(b.revenue_paise ?? 0), 0);
    const avgMonthly = Math.round(total12 / Math.max(1, revenue12Months.length));

    let deltaPct: number | null = null;
    let deltaKind: "up" | "down" | "new" | "flat" = "flat";
    if (prior6 > 0) {
      deltaPct = ((recent6 - prior6) / prior6) * 100;
      deltaKind = deltaPct >= 0 ? "up" : "down";
    } else if (recent6 > 0) {
      deltaKind = "new";
    }

    return { total12, avgMonthly, deltaPct, deltaKind };
  }, [revenue12Months]);

  const revenueTrendOption = useMemo<EChartsCoreOption>(() => {
    void themeRevision;
    const t = readChartTheme();
    const labels = revenue12Months.map((b) => b.label.replace(/\s+\d{4}$/, ""));
    const fullLabels = revenue12Months.map((b) => b.label);
    const values = revenue12Months.map((b) => Number(b.revenue_paise ?? 0) / 100);

    return {
      animationDuration: 420,
      grid: { top: 18, right: 16, bottom: 26, left: 14, containLabel: true },
      tooltip: {
        trigger: "axis",
        backgroundColor: t.surface,
        borderColor: t.line,
        borderWidth: 1,
        textStyle: { color: t.ink, fontSize: 12 },
        axisPointer: {
          type: "line",
          lineStyle: { color: t.accent, width: 1, type: "dashed" },
        },
        formatter: (params: unknown) => {
          const items = Array.isArray(params) ? params : [params];
          const first = items[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? 0;
          const bucket = revenue12Months[idx];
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
        boundaryGap: false,
        data: labels,
        axisLine: { lineStyle: { color: t.line } },
        axisTick: { show: false },
        axisLabel: { color: t.muted, fontSize: 11 },
      },
      yAxis: {
        type: "value",
        splitNumber: 4,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: t.line, type: "dashed" } },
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
          type: "line",
          smooth: 0.35,
          showSymbol: true,
          symbol: "circle",
          symbolSize: 6,
          data: values,
          lineStyle: { width: 2.5, color: t.accent },
          itemStyle: { color: t.accent, borderColor: t.surface, borderWidth: 1.5 },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: colorWithAlpha(t.accent, t.isDark ? 0.3 : 0.22) },
                { offset: 1, color: colorWithAlpha(t.accent, 0.01) },
              ],
            },
          },
        },
      ],
    };
  }, [revenue12Months, defaultCurrency, themeRevision]);

  // Row 2 Right: Subscription status & billing cycle breakdown
  const subscriptionMetrics = useMemo(() => {
    const total = subscriptions.length;
    const activeSubs = subscriptions.filter((s) => (s.status || "").toLowerCase() === "active");
    const trialSubs = subscriptions.filter((s) => {
      const st = (s.status || "").toLowerCase();
      return st === "trial" || st === "trialing";
    });
    const suspendedSubs = subscriptions.filter(
      (s) => (s.status || "").toLowerCase() === "suspended",
    );
    const cancelledSubs = subscriptions.filter((s) => {
      const st = (s.status || "").toLowerCase();
      return st === "cancelled" || st === "canceled";
    });
    const otherCount = Math.max(
      0,
      total - activeSubs.length - trialSubs.length - suspendedSubs.length - cancelledSubs.length,
    );

    const activePaidSubs = activeSubs.filter((s) => Number(s.amount_paise ?? 0) > 0);
    const activePaidMonthlyEqPaise = activePaidSubs.reduce((sum, s) => {
      const amt = Number(s.amount_paise ?? 0);
      const c = (s.cycle || "monthly").toLowerCase();
      if (c === "annual" || c === "yearly") return sum + Math.round(amt / 12);
      if (c === "quarterly") return sum + Math.round(amt / 3);
      return sum + amt;
    }, 0);

    const arpuPaise =
      activePaidSubs.length > 0
        ? Math.round(activePaidMonthlyEqPaise / activePaidSubs.length)
        : 0;

    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const churned30d = subscriptions.filter((s) => {
      const st = (s.status || "").toLowerCase();
      if (st !== "cancelled" && st !== "canceled" && st !== "suspended") return false;
      const refDate = s.current_period_end || s.current_period_start;
      if (!refDate) return true;
      const ms = new Date(refDate).getTime();
      return Number.isFinite(ms) && ms >= thirtyDaysAgo;
    }).length;
    const churn30dPct = total > 0 ? (churned30d / total) * 100 : 0;

    const yearlyPaid = activePaidSubs.filter((s) => {
      const c = (s.cycle || "").toLowerCase();
      return c === "annual" || c === "yearly";
    }).length;
    const monthlyPaid = activePaidSubs.length - yearlyPaid;

    const pct = (count: number) => (total > 0 ? Math.round((count / total) * 100) : 0);

    return {
      total,
      activeCount: activeSubs.length,
      trialCount: trialSubs.length,
      suspendedCount: suspendedSubs.length,
      cancelledCount: cancelledSubs.length,
      otherCount,
      activePaidCount: activePaidSubs.length,
      arpuPaise,
      churn30dPct,
      monthlyPaid,
      yearlyPaid,
      activePct: pct(activeSubs.length),
      trialPct: pct(trialSubs.length),
      suspendedPct: pct(suspendedSubs.length),
      cancelledPct: pct(cancelledSubs.length),
    };
  }, [subscriptions]);

  // Row 3 Left: Needs attention
  const pendingUtrsCount = useMemo(() => {
    const statCount = paymentsOverview?.stats?.pending_utrs_count;
    if (typeof statCount === "number") return statCount;
    return (paymentsOverview?.utrs ?? []).filter(
      (u) => (u.status || "pending").toLowerCase() === "pending",
    ).length;
  }, [paymentsOverview]);

  const trialsEndingSoon = useMemo(() => {
    const now = Date.now();
    const sevenDaysAhead = now + 7 * 24 * 60 * 60 * 1000;
    return subscriptions.filter((s) => {
      const st = (s.status || "").toLowerCase();
      if (st !== "trial" && st !== "trialing") return false;
      if (!s.trial_ends_at) return false;
      const ms = new Date(s.trial_ends_at).getTime();
      return Number.isFinite(ms) && ms >= now && ms <= sevenDaysAhead;
    });
  }, [subscriptions]);

  const unresolvedErrorsCount = logStats?.unresolved ?? 0;
  const criticalErrorsCount = logStats?.critical ?? 0;
  const openSupportTicketsCount = supportSummary?.open_queue ?? 0;
  const urgentSupportTicketsCount = supportSummary?.urgent_open ?? 0;

  const attentionRows = useMemo(() => {
    const rows: Array<{
      key: string;
      href: string;
      title: string;
      subtitle: string;
      count: number;
      barClass: string;
      badgeClass: string;
      icon: typeof AlertTriangle;
      iconClass: string;
    }> = [];

    if (unresolvedErrorsCount > 0) {
      rows.push({
        key: "errors",
        href: "/health",
        title: "Unresolved errors",
        subtitle:
          criticalErrorsCount > 0
            ? `${criticalErrorsCount} critical logged`
            : "Review platform error logs",
        count: unresolvedErrorsCount,
        barClass: "bg-rose-500",
        badgeClass:
          "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300",
        icon: AlertCircle,
        iconClass: "text-rose-600 dark:text-rose-400",
      });
    }

    if (pendingUtrsCount > 0) {
      rows.push({
        key: "utrs",
        href: "/pending-payments",
        title: "Pending payment reviews",
        subtitle: "Bank UTR transfers awaiting verification",
        count: pendingUtrsCount,
        barClass: "bg-amber-500",
        badgeClass:
          "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300",
        icon: CreditCard,
        iconClass: "text-amber-600 dark:text-amber-400",
      });
    }

    if (openSupportTicketsCount > 0) {
      rows.push({
        key: "support",
        href: "/support",
        title: "Open support tickets",
        subtitle:
          urgentSupportTicketsCount > 0
            ? `${urgentSupportTicketsCount} high-priority / urgent`
            : "Platform support queue",
        count: openSupportTicketsCount,
        barClass: urgentSupportTicketsCount > 0 ? "bg-rose-500" : "bg-sky-500",
        badgeClass:
          urgentSupportTicketsCount > 0
            ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300"
            : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300",
        icon: LifeBuoy,
        iconClass:
          urgentSupportTicketsCount > 0
            ? "text-rose-600 dark:text-rose-400"
            : "text-sky-600 dark:text-sky-400",
      });
    }

    if (pendingStores.length > 0) {
      rows.push({
        key: "approvals",
        href: "/tenants",
        title: "Stores awaiting approval",
        subtitle: "Onboarding submissions ready for review",
        count: pendingStores.length,
        barClass: "bg-amber-500",
        badgeClass:
          "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300",
        icon: Clock,
        iconClass: "text-amber-600 dark:text-amber-400",
      });
    }

    if (trialsEndingSoon.length > 0) {
      rows.push({
        key: "trials",
        href: "/subscriptions",
        title: "Trials ending in 7 days",
        subtitle: "Follow up before access expires",
        count: trialsEndingSoon.length,
        barClass: "bg-accent",
        badgeClass: "border-accent/25 bg-accent-soft text-accent-strong",
        icon: Timer,
        iconClass: "text-accent",
      });
    }

    return rows;
  }, [
    unresolvedErrorsCount,
    criticalErrorsCount,
    pendingUtrsCount,
    openSupportTicketsCount,
    urgentSupportTicketsCount,
    pendingStores.length,
    trialsEndingSoon.length,
  ]);

  const totalAttentionItems = useMemo(
    () => attentionRows.reduce((sum, r) => sum + r.count, 0),
    [attentionRows],
  );

  // Row 3 Right: New vs churned (Last 6 months)
  const newVsChurnedBuckets = useMemo(() => {
    const now = new Date();
    const buckets: Array<{ key: string; label: string; fullLabel: string; added: number; churned: number }> = [];
    const byKey = new Map<string, { key: string; label: string; fullLabel: string; added: number; churned: number }>();

    for (let i = 5; i >= 0; i--) {
      const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = monthKeyFromDate(dt);
      const item = {
        key,
        label: dt.toLocaleDateString("en-US", { month: "short" }),
        fullLabel: dt.toLocaleDateString("en-US", { month: "short", year: "numeric" }),
        added: 0,
        churned: 0,
      };
      buckets.push(item);
      byKey.set(key, item);
    }

    const storeCreatedMap = new Map<string, string>();
    stores.forEach((s) => {
      if (s.created_at) {
        storeCreatedMap.set(s.id, s.created_at);
        const dt = new Date(s.created_at);
        if (!Number.isNaN(dt.getTime())) {
          const bucket = byKey.get(monthKeyFromDate(dt));
          if (bucket) bucket.added += 1;
        }
      }
    });

    const churnedStoreIds = new Set<string>();
    subscriptions.forEach((sub) => {
      const st = (sub.status || "").toLowerCase();
      if (st !== "suspended" && st !== "cancelled" && st !== "canceled") return;
      const storeKey = sub.tenant_id || sub.id;
      churnedStoreIds.add(storeKey);
      const refRaw = sub.current_period_end || sub.current_period_start || storeCreatedMap.get(storeKey);
      if (!refRaw) return;
      const dt = new Date(refRaw);
      if (!Number.isNaN(dt.getTime())) {
        const bucket = byKey.get(monthKeyFromDate(dt));
        if (bucket) bucket.churned += 1;
      }
    });

    stores.forEach((s) => {
      const st = (s.status || "").toLowerCase();
      if (st !== "suspended" && st !== "cancelled" && st !== "canceled") return;
      if (churnedStoreIds.has(s.id)) return;
      if (!s.created_at) return;
      const dt = new Date(s.created_at);
      if (!Number.isNaN(dt.getTime())) {
        const bucket = byKey.get(monthKeyFromDate(dt));
        if (bucket) bucket.churned += 1;
      }
    });

    return buckets;
  }, [stores, subscriptions]);

  const totalNew6m = useMemo(
    () => newVsChurnedBuckets.reduce((sum, b) => sum + b.added, 0),
    [newVsChurnedBuckets],
  );
  const totalChurned6m = useMemo(
    () => newVsChurnedBuckets.reduce((sum, b) => sum + b.churned, 0),
    [newVsChurnedBuckets],
  );

  const newVsChurnedOption = useMemo<EChartsCoreOption>(() => {
    void themeRevision;
    const t = readChartTheme();
    return {
      animationDuration: 420,
      grid: { top: 18, right: 16, bottom: 26, left: 12, containLabel: true },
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
        textStyle: { color: t.ink, fontSize: 12 },
        formatter: (params: unknown) => {
          const items = Array.isArray(params) ? params : [params];
          const first = items[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? 0;
          const b = newVsChurnedBuckets[idx];
          if (!b) return "";
          return [
            `<div style="font-weight:600;margin-bottom:4px;">${b.fullLabel}</div>`,
            `<div>New stores: <strong>${b.added}</strong></div>`,
            `<div>Churned / Suspended: <strong>${b.churned}</strong></div>`,
          ].join("");
        },
      },
      xAxis: {
        type: "category",
        data: newVsChurnedBuckets.map((b) => b.label),
        axisLine: { lineStyle: { color: t.line } },
        axisTick: { show: false },
        axisLabel: { color: t.muted, fontSize: 11 },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
        splitNumber: 4,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: t.line, type: "dashed" } },
        axisLabel: { color: t.muted, fontSize: 11 },
      },
      series: [
        {
          name: "New stores",
          type: "bar",
          barMaxWidth: 22,
          barGap: "24%",
          data: newVsChurnedBuckets.map((b) => b.added),
          itemStyle: { color: t.emerald, borderRadius: [6, 6, 0, 0] },
        },
        {
          name: "Churned",
          type: "bar",
          barMaxWidth: 22,
          data: newVsChurnedBuckets.map((b) => b.churned),
          itemStyle: { color: t.rose, borderRadius: [6, 6, 0, 0] },
        },
      ],
    };
  }, [newVsChurnedBuckets, themeRevision]);

  // Row 4 Left: Revenue by plan + By gateway
  const revenueByPlan = useMemo(() => {
    const invoices = paymentsOverview?.invoices ?? [];
    const paid = invoices.filter((inv) => (inv.status || "").toLowerCase() === "paid");
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;

    const paid30d = paid.filter((inv) => {
      const ts = inv.paid_at || inv.issued_at || inv.created_at;
      if (!ts) return false;
      const ms = new Date(ts).getTime();
      return Number.isFinite(ms) && ms >= thirtyDaysAgo;
    });

    const source = paid30d.length > 0 ? paid30d : paid;
    const periodLabel = paid30d.length > 0 ? "Last 30 days" : "All-time paid";

    const totals = new Map<string, { name: string; amount_paise: number; count: number }>();
    source.forEach((inv) => {
      const label = (
        inv.plan_name ||
        (inv.payment_link_id ? "Payment links" : inv.title || "Subscription")
      ).trim();
      const net = Math.max(0, Number(inv.total_paise ?? 0) - Number(inv.refunded_paise ?? 0));
      const existing = totals.get(label) ?? { name: label, amount_paise: 0, count: 0 };
      existing.amount_paise += net;
      existing.count += 1;
      totals.set(label, existing);
    });

    const sorted = Array.from(totals.values())
      .sort((a, b) => b.amount_paise - a.amount_paise)
      .slice(0, 4);
    const maxAmount = Math.max(1, ...sorted.map((r) => r.amount_paise));
    const totalAmount = sorted.reduce((sum, r) => sum + r.amount_paise, 0);

    return {
      periodLabel,
      rows: sorted.map((r) => ({
        ...r,
        barPct: Math.max(r.amount_paise > 0 ? 6 : 0, Math.round((r.amount_paise / maxAmount) * 100)),
        sharePct: totalAmount > 0 ? (r.amount_paise / totalAmount) * 100 : 0,
      })),
    };
  }, [paymentsOverview]);

  const byGateway = useMemo<GatewayBreakdownRow[]>(
    () => (paymentsOverview?.analytics?.by_gateway ?? []).slice(0, 4),
    [paymentsOverview],
  );

  // Row 4 Right: System health (6 real rows)
  const systemHealth = useMemo(() => {
    const latestBackup = backupsData?.backups?.[0] ?? null;
    const latestBackupAgeDays = latestBackup?.created_at
      ? (Date.now() - new Date(latestBackup.created_at).getTime()) / (24 * 60 * 60 * 1000)
      : null;

    const failedJobs = queueStatus?.failed_jobs ?? 0;
    const pendingJobs = queueStatus?.pending_jobs ?? 0;
    const queueDriver = queueStatus?.driver ?? health?.checks?.queue?.driver ?? "database";

    const dbCheck = health?.checks?.database;
    const dbOk = dbCheck ? dbCheck.ok : true;
    const dbDriver = dbCheck?.driver || backupsData?.database_driver || "connected";

    const storageOk = health?.checks?.storage ? health.checks.storage.ok : true;
    const redisCheck = health?.checks?.redis;
    const redisOk = redisCheck ? redisCheck.ok : true;
    const queueCheckOk = health?.checks?.queue ? health.checks.queue.ok : true;

    type RowState = "ok" | "warn" | "error";

    const backupState: RowState = !backupsData
      ? "ok"
      : !latestBackup
        ? "warn"
        : latestBackupAgeDays !== null && latestBackupAgeDays > 7
          ? "warn"
          : "ok";

    const queueFailState: RowState = failedJobs > 0 ? "error" : "ok";
    const errorsState: RowState =
      criticalErrorsCount > 0 ? "error" : unresolvedErrorsCount > 0 ? "warn" : "ok";
    const dbState: RowState = dbOk ? "ok" : "error";
    const storageCacheState: RowState = !storageOk
      ? "error"
      : redisCheck && !redisOk
        ? "warn"
        : "ok";
    const queueDriverState: RowState = !queueCheckOk
      ? "error"
      : pendingJobs > 50
        ? "warn"
        : "ok";

    const rows: Array<{
      key: string;
      href: string;
      label: string;
      detail: string;
      value: string;
      state: RowState;
    }> = [
      {
        key: "backup",
        href: "/backups",
        label: "Last backup",
        detail: latestBackup
          ? `${backupsData?.total_count ?? 1} snapshot${(backupsData?.total_count ?? 1) === 1 ? "" : "s"} · ${latestBackup.size_formatted}`
          : "No database snapshot captured yet",
        value: latestBackup ? formatRelativeTime(latestBackup.created_at) : backupsData ? "Never" : "—",
        state: backupState,
      },
      {
        key: "queue-failures",
        href: "/queue-monitoring",
        label: "Queue failures",
        detail: failedJobs === 0 ? "No failed background jobs" : "Requires inspection or retry",
        value: queueStatus ? `${failedJobs} failed` : "—",
        state: queueFailState,
      },
      {
        key: "errors",
        href: "/health",
        label: "Unresolved errors",
        detail:
          criticalErrorsCount > 0
            ? `${criticalErrorsCount} critical · ${logStats?.last_24h ?? 0} events in 24h`
            : `${logStats?.last_24h ?? 0} events logged in 24h`,
        value: logStats ? `${unresolvedErrorsCount} open` : "—",
        state: errorsState,
      },
      {
        key: "database",
        href: "/health",
        label: "Database",
        detail: `Engine: ${dbDriver}`,
        value: health ? (dbOk ? "Connected" : "Degraded") : "—",
        state: dbState,
      },
      {
        key: "storage-cache",
        href: "/health",
        label: "Storage & Cache",
        detail: health
          ? `Storage ${storageOk ? "OK" : "Error"} · Cache ${redisCheck ? (redisOk ? "OK" : "Degraded") : "Local"}`
          : "Checking disk and cache adapters",
        value: health
          ? storageOk && (!redisCheck || redisOk)
            ? "OK"
            : "Degraded"
          : "—",
        state: storageCacheState,
      },
      {
        key: "queue-driver",
        href: "/queue-monitoring",
        label: "Queue driver",
        detail: `${pendingJobs} pending job${pendingJobs === 1 ? "" : "s"}`,
        value: queueDriver,
        state: queueDriverState,
      },
    ];

    const hasError = rows.some((r) => r.state === "error") || (health && health.status !== "ok");
    const hasWarn = rows.some((r) => r.state === "warn");

    return {
      rows,
      isHealthy: !hasError && !hasWarn,
      hasError,
    };
  }, [backupsData, queueStatus, health, logStats, criticalErrorsCount, unresolvedErrorsCount]);

  // Row 5: Recent payments & Recent sign-ups
  const recentPayments = useMemo(
    () => (paymentsOverview?.invoices ?? []).slice(0, 6),
    [paymentsOverview],
  );

  const recentSignups = useMemo(
    () =>
      [...stores]
        .sort((a, b) => {
          const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
          const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
          return tb - ta;
        })
        .slice(0, 6),
    [stores],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {/* 1. Hero Greeting Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <LayoutDashboard size={22} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
              {greeting}, {adminName}
            </h1>
            <p className="mt-0.5 text-[14px] text-muted">
              Stores, plans, trials, subscription revenue, and platform health at a glance.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[12px] font-medium text-muted shadow-2xs">
                <Calendar size={13} className="text-muted" />
                {currentDateLabel}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[12px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                <span className="size-1.5 rounded-full bg-emerald-500" />
                {loading ? "—" : activeStoresCount} active {activeStoresCount === 1 ? "store" : "stores"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <Link
            href="/general-settings"
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[13.5px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <Settings size={15} className="text-muted" />
            <span>Platform settings</span>
          </Link>
          <Link
            href="/tenants/new"
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent-btn px-4 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
          >
            <Plus size={15} />
            <span>Add store</span>
          </Link>
        </div>
      </header>

      {/* 2. Top 6 KPI Summary Cards (3x2 Grid) */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent">
              <Store size={16} />
            </span>
            <span className="text-[13.5px] font-medium text-muted">Stores</span>
          </div>
          <p className="num mt-4 text-[28px] font-semibold leading-none tracking-tight text-ink">
            {loading ? "—" : totalStoresCount.toLocaleString()}
          </p>
          <div className="mt-3 flex items-center justify-between text-[12.5px]">
            <span className="text-muted">{loading ? "—" : activeStoresCount} active</span>
            <Link href="/tenants" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              <span>View all</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300">
              <Clock size={16} />
            </span>
            <span className="text-[13.5px] font-medium text-muted">Pending approval</span>
          </div>
          <p className="num mt-4 text-[28px] font-semibold leading-none tracking-tight text-ink">
            {loading ? "—" : pendingStores.length}
          </p>
          <div className="mt-3 flex items-center justify-between text-[12.5px]">
            <span className="text-muted">Awaiting review</span>
            <Link href="/tenants" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              <span>Review</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
              <Layers size={16} />
            </span>
            <span className="text-[13.5px] font-medium text-muted">Active plans</span>
          </div>
          <p className="num mt-4 text-[28px] font-semibold leading-none tracking-tight text-ink">
            {loading ? "—" : activePlansCount}
          </p>
          <div className="mt-3 flex items-center justify-between text-[12.5px]">
            <span className="text-muted">Subscription tiers</span>
            <Link href="/plans" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              <span>Manage</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
              <Timer size={16} />
            </span>
            <span className="text-[13.5px] font-medium text-muted">On trial</span>
          </div>
          <p className="num mt-4 text-[28px] font-semibold leading-none tracking-tight text-ink">
            {loading ? "—" : onTrialCount}
          </p>
          <div className="mt-3 flex items-center justify-between text-[12.5px]">
            <span className="text-muted">Active trials</span>
            <Link href="/subscriptions" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              <span>Trials</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
              <UserPlus size={16} />
            </span>
            <span className="text-[13.5px] font-medium text-muted">New signups (7d)</span>
          </div>
          <p className="num mt-4 text-[28px] font-semibold leading-none tracking-tight text-ink">
            {loading ? "—" : newSignups7d}
          </p>
          <div className="mt-3 flex items-center justify-between text-[12.5px]">
            <span className="text-muted">Last 7 days</span>
            <Link href="/tenants" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              <span>Stores</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </article>

        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
              <Receipt size={16} />
            </span>
            <span className="text-[13.5px] font-medium text-muted">Total revenue</span>
          </div>
          <p className="num mt-4 text-[26px] font-semibold leading-none tracking-tight text-ink">
            {loading ? "—" : formatCurrency(totalRevenuePaise, defaultCurrency)}
          </p>
          <div className="mt-3 flex items-center justify-between text-[12.5px]">
            <span className="text-muted">
              {loading ? "—" : `${paidTransactionsCount} paid ${paidTransactionsCount === 1 ? "invoice" : "invoices"}`}
            </span>
            <Link href="/payments-overview" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              <span>Payments</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </article>
      </section>

      {/* 3. Row 2: Revenue trend (8 cols) + Subscription status (4 cols) */}
      <section className="grid gap-5 lg:grid-cols-12">
        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-8">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[15.5px] font-semibold text-ink">Revenue trend</h2>
                <p className="text-[12.5px] text-muted">
                  Last 12 months · Settled billing volume ({defaultCurrency.code})
                </p>
              </div>
              <Link
                href="/payments-overview"
                className="inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-accent hover:underline"
              >
                <span>Payments overview</span>
                <ChevronRight size={14} />
              </Link>
            </div>

            {/* Headline KPI Strip */}
            <div className="mt-4 grid gap-3 rounded-xl border border-line bg-bg/60 p-3.5 sm:grid-cols-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Last 12 months
                </p>
                <p className="num mt-1 text-[18px] font-semibold text-ink">
                  {loading ? "—" : formatCurrency(revenueSummary.total12, defaultCurrency)}
                </p>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  vs prior period
                </p>
                <div className="mt-1 flex items-center gap-1.5">
                  {loading ? (
                    <span className="num text-[18px] font-semibold text-ink">—</span>
                  ) : revenueSummary.deltaKind === "up" && revenueSummary.deltaPct !== null ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[12px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                      <TrendingUp size={12} />+{revenueSummary.deltaPct.toFixed(1)}%
                    </span>
                  ) : revenueSummary.deltaKind === "down" && revenueSummary.deltaPct !== null ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[12px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
                      <TrendingDown size={12} />
                      {revenueSummary.deltaPct.toFixed(1)}%
                    </span>
                  ) : revenueSummary.deltaKind === "new" ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[12px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                      <TrendingUp size={12} />
                      New activity
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-line bg-surface px-2.5 py-0.5 text-[12px] font-semibold text-muted">
                      0.0%
                    </span>
                  )}
                  <span className="text-[11px] text-faint">6m vs prior 6m</span>
                </div>
              </div>

              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Monthly average
                </p>
                <p className="num mt-1 text-[18px] font-semibold text-ink">
                  {loading ? "—" : formatCurrency(revenueSummary.avgMonthly, defaultCurrency)}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4">
            {loading && !paymentsOverview ? (
              <div className="grid h-[230px] place-items-center text-[13px] text-muted">
                Loading revenue trend...
              </div>
            ) : (
              <Chart option={revenueTrendOption} height={230} />
            )}
          </div>
        </article>

        {/* Subscription status */}
        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[15.5px] font-semibold text-ink">Subscription status</h2>
                <p className="text-[12.5px] text-muted">
                  By status, {loading ? "—" : subscriptionMetrics.total} total
                </p>
              </div>
              <Link
                href="/subscriptions"
                className="inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-accent hover:underline"
              >
                <span>View all</span>
                <ChevronRight size={14} />
              </Link>
            </div>

            {/* Top 3 Metrics */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-line bg-bg/60 px-2.5 py-2">
                <p className="text-[10.5px] font-semibold text-muted">Active paid</p>
                <p className="num mt-1 text-[16px] font-semibold text-ink">
                  {loading ? "—" : subscriptionMetrics.activePaidCount}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg/60 px-2.5 py-2">
                <p className="text-[10.5px] font-semibold text-muted">ARPU</p>
                <p className="num mt-1 truncate text-[15px] font-semibold text-ink">
                  {loading ? "—" : formatCurrency(subscriptionMetrics.arpuPaise, defaultCurrency)}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg/60 px-2.5 py-2">
                <p className="text-[10.5px] font-semibold text-muted">30d churn</p>
                <p className="num mt-1 text-[16px] font-semibold text-ink">
                  {loading ? "—" : `${subscriptionMetrics.churn30dPct.toFixed(1)}%`}
                </p>
              </div>
            </div>

            {/* Proportional Segmented Bar */}
            <div className="space-y-2.5">
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
                {subscriptionMetrics.total > 0 ? (
                  <>
                    {subscriptionMetrics.activeCount > 0 ? (
                      <div
                        className="h-full bg-emerald-500 transition-all duration-500"
                        style={{
                          width: `${(subscriptionMetrics.activeCount / subscriptionMetrics.total) * 100}%`,
                        }}
                      />
                    ) : null}
                    {subscriptionMetrics.trialCount > 0 ? (
                      <div
                        className="h-full bg-sky-500 transition-all duration-500"
                        style={{
                          width: `${(subscriptionMetrics.trialCount / subscriptionMetrics.total) * 100}%`,
                        }}
                      />
                    ) : null}
                    {subscriptionMetrics.suspendedCount > 0 ? (
                      <div
                        className="h-full bg-rose-500 transition-all duration-500"
                        style={{
                          width: `${(subscriptionMetrics.suspendedCount / subscriptionMetrics.total) * 100}%`,
                        }}
                      />
                    ) : null}
                    {subscriptionMetrics.cancelledCount + subscriptionMetrics.otherCount > 0 ? (
                      <div
                        className="h-full bg-amber-400 transition-all duration-500"
                        style={{
                          width: `${((subscriptionMetrics.cancelledCount + subscriptionMetrics.otherCount) / subscriptionMetrics.total) * 100}%`,
                        }}
                      />
                    ) : null}
                  </>
                ) : null}
              </div>

              <div className="space-y-1.5 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-medium text-ink">
                    <span className="size-2 rounded-full bg-emerald-500" />
                    Active
                  </span>
                  <span className="num text-muted">
                    <strong className="font-semibold text-ink">{subscriptionMetrics.activeCount}</strong>{" "}
                    ({subscriptionMetrics.activePct}%)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-medium text-ink">
                    <span className="size-2 rounded-full bg-sky-500" />
                    Trial
                  </span>
                  <span className="num text-muted">
                    <strong className="font-semibold text-ink">{subscriptionMetrics.trialCount}</strong>{" "}
                    ({subscriptionMetrics.trialPct}%)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-medium text-ink">
                    <span className="size-2 rounded-full bg-rose-500" />
                    Suspended
                  </span>
                  <span className="num text-muted">
                    <strong className="font-semibold text-ink">{subscriptionMetrics.suspendedCount}</strong>{" "}
                    ({subscriptionMetrics.suspendedPct}%)
                  </span>
                </div>
                {subscriptionMetrics.cancelledCount > 0 ? (
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 font-medium text-ink">
                      <span className="size-2 rounded-full bg-amber-400" />
                      Cancelled
                    </span>
                    <span className="num text-muted">
                      <strong className="font-semibold text-ink">{subscriptionMetrics.cancelledCount}</strong>{" "}
                      ({subscriptionMetrics.cancelledPct}%)
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* Billing cycle of active paid plans */}
          <div className="mt-5 border-t border-line pt-4 space-y-3">
            <p className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
              Billing cycle of active paid plans
            </p>
            <div className="space-y-2.5">
              {[
                {
                  label: "Monthly",
                  count: subscriptionMetrics.monthlyPaid,
                  barClass: "bg-accent",
                },
                {
                  label: "Yearly",
                  count: subscriptionMetrics.yearlyPaid,
                  barClass: "bg-emerald-500",
                },
              ].map((row) => {
                const denom = Math.max(1, subscriptionMetrics.activePaidCount);
                const pct = subscriptionMetrics.activePaidCount > 0 ? Math.round((row.count / denom) * 100) : 0;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-[12.5px]">
                      <span className="font-medium text-ink">{row.label}</span>
                      <span className="num text-muted">
                        <strong className="font-semibold text-ink">{row.count}</strong> · {pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${row.barClass}`}
                        style={{ width: `${row.count > 0 ? Math.max(6, pct) : 0}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </article>
      </section>

      {/* 4. Row 3: Needs attention (4 cols) + New vs churned (8 cols) */}
      <section className="grid gap-5 lg:grid-cols-12">
        <article className="flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">Needs attention</h2>
              <p className="text-[12.5px] text-muted">Waiting on you</p>
            </div>
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${
                totalAttentionItems === 0
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                  : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300"
              }`}
            >
              {loading
                ? "Checking..."
                : totalAttentionItems === 0
                  ? "All clear"
                  : `${totalAttentionItems} ${totalAttentionItems === 1 ? "item" : "items"}`}
            </span>
          </div>

          <div className="mt-4 flex flex-1 flex-col justify-center">
            {attentionRows.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-4 py-8 text-center dark:border-emerald-800/60 dark:bg-emerald-950/35">
                <span className="grid size-10 place-items-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-900/60 dark:text-emerald-300">
                  <CheckCircle2 size={20} />
                </span>
                <p className="mt-3 text-[13.5px] font-semibold text-ink">
                  All clear — nothing waiting on you
                </p>
                <p className="mt-1 text-[12px] text-muted">
                  No unresolved errors, pending payment reviews, open tickets, or approvals.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {attentionRows.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.key}
                      href={item.href}
                      className="group flex items-center gap-3 rounded-xl border border-line bg-bg/50 p-3 transition hover:border-accent/40 hover:bg-surface-muted/60"
                    >
                      <span className={`w-1 self-stretch shrink-0 rounded-full ${item.barClass}`} />
                      <Icon size={16} className={`shrink-0 ${item.iconClass}`} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-ink">{item.title}</p>
                        <p className="truncate text-[11.5px] text-muted">{item.subtitle}</p>
                      </div>
                      <span
                        className={`num shrink-0 rounded-full border px-2 py-0.5 text-[11.5px] font-semibold ${item.badgeClass}`}
                      >
                        {item.count}
                      </span>
                      <ChevronRight
                        size={14}
                        className="shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-ink"
                      />
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </article>

        {/* New vs churned */}
        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">New vs churned</h2>
              <p className="text-[12.5px] text-muted">
                Last 6 months · Store sign-ups compared with suspended or cancelled accounts
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                <span className="size-2 rounded-full bg-emerald-500" />
                +{totalNew6m} new
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
                <span className="size-2 rounded-full bg-rose-500" />
                {totalChurned6m} churned
              </span>
            </div>
          </div>

          <div className="mt-3">
            {loading && stores.length === 0 ? (
              <div className="grid h-[235px] place-items-center text-[13px] text-muted">
                Loading store acquisition chart...
              </div>
            ) : (
              <Chart option={newVsChurnedOption} height={235} />
            )}
          </div>
        </article>
      </section>

      {/* 5. Row 4: Revenue by plan & By gateway (5 cols) + System health (7 cols) */}
      <section className="grid gap-5 lg:grid-cols-12">
        <article className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-5 space-y-5">
          {/* Revenue by plan */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15.5px] font-semibold text-ink">Revenue by plan</h2>
                <p className="text-[12px] text-muted">{revenueByPlan.periodLabel}</p>
              </div>
              <Link
                href="/plans"
                className="inline-flex items-center gap-0.5 text-[12px] font-semibold text-accent hover:underline"
              >
                <span>Plans</span>
                <ChevronRight size={13} />
              </Link>
            </div>

            {revenueByPlan.rows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-5 text-center text-[12.5px] text-muted">
                No settled plan revenue recorded yet.
              </div>
            ) : (
              <div className="space-y-3">
                {revenueByPlan.rows.map((row, idx) => (
                  <div key={row.name} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-[13px]">
                      <div className="min-w-0">
                        <span className="truncate font-semibold text-ink">{row.name}</span>
                        <span className="ml-1.5 text-[11.5px] text-muted">
                          ({row.count} {row.count === 1 ? "inv" : "invs"})
                        </span>
                      </div>
                      <span className="num shrink-0 font-semibold text-ink">
                        {formatCurrency(row.amount_paise, defaultCurrency)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${PLAN_BAR_TONES[idx % PLAN_BAR_TONES.length]}`}
                        style={{ width: `${row.barPct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* By gateway */}
          <div className="border-t border-line pt-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[14px] font-semibold text-ink">By gateway</h3>
                <p className="text-[12px] text-muted">Share of settled payment volume</p>
              </div>
              <CreditCard size={15} className="text-muted" />
            </div>

            {byGateway.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-4 text-center text-[12.5px] text-muted">
                No settled gateway volume yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {byGateway.map((gw, idx) => {
                  const pct = Math.max(0, Math.min(100, Number(gw.share_pct ?? 0)));
                  return (
                    <div key={gw.gateway} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                        <span className="truncate font-medium text-ink">
                          {gw.label || humanGateway(gw.gateway)}
                          <span className="ml-1.5 text-[11.5px] text-muted">
                            {pct.toFixed(1)}%
                          </span>
                        </span>
                        <span className="num shrink-0 font-semibold text-ink">
                          {formatCurrency(gw.amount_paise, defaultCurrency)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${GATEWAY_BAR_TONES[idx % GATEWAY_BAR_TONES.length]}`}
                          style={{ width: `${pct > 0 ? Math.max(4, pct) : 0}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </article>

        {/* System health */}
        <article className="flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15.5px] font-semibold text-ink">System health</h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    systemHealth.isHealthy
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : systemHealth.hasError
                        ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300"
                        : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300"
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      systemHealth.isHealthy
                        ? "bg-emerald-500"
                        : systemHealth.hasError
                          ? "bg-rose-500"
                          : "bg-amber-500"
                    }`}
                  />
                  {loading ? "Checking" : systemHealth.isHealthy ? "Healthy" : "Attention"}
                </span>
              </div>
              <p className="mt-0.5 text-[12.5px] text-muted">
                Live platform services, backups, error logs, and background queues.
              </p>
            </div>

            <Link
              href="/health"
              className="inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-accent hover:underline"
            >
              <span>View all</span>
              <ChevronRight size={14} />
            </Link>
          </div>

          <div className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-bg/40">
            {systemHealth.rows.map((row) => {
              const StatusIcon =
                row.state === "ok"
                  ? CheckCircle2
                  : row.state === "warn"
                    ? AlertTriangle
                    : XCircle;
              const statusCircleClass =
                row.state === "ok"
                  ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300"
                  : row.state === "warn"
                    ? "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300"
                    : "bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300";
              const valueClass =
                row.state === "ok"
                  ? "text-emerald-700 dark:text-emerald-300"
                  : row.state === "warn"
                    ? "text-amber-700 dark:text-amber-300"
                    : "text-rose-700 dark:text-rose-300";

              return (
                <Link
                  key={row.key}
                  href={row.href}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-surface-muted/60"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`grid size-8 shrink-0 place-items-center rounded-full ${statusCircleClass}`}
                    >
                      <StatusIcon size={15} />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold text-ink">{row.label}</p>
                      <p className="truncate text-[11.5px] text-muted">{row.detail}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`num text-[12.5px] font-semibold capitalize ${valueClass}`}>
                      {loading ? "—" : row.value}
                    </span>
                    <ChevronRight size={14} className="text-faint" />
                  </div>
                </Link>
              );
            })}
          </div>
        </article>
      </section>

      {/* 6. Row 5: Recent payments (8 cols) + Recent sign-ups (4 cols) */}
      <section className="grid gap-5 lg:grid-cols-12">
        <article className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs lg:col-span-8">
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">Recent payments</h2>
              <p className="text-[12.5px] text-muted">
                Latest subscription renewals and payment link settlements.
              </p>
            </div>
            <Link
              href="/transactions"
              className="inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-semibold text-accent hover:underline"
            >
              <span>All transactions</span>
              <ChevronRight size={14} />
            </Link>
          </div>

          {loading && !paymentsOverview ? (
            <div className="grid h-48 place-items-center text-[13px] text-muted">
              Loading recent payments...
            </div>
          ) : recentPayments.length === 0 ? (
            <div className="grid h-48 place-items-center px-5 text-center text-[13px] text-muted">
              No payment transactions recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-5 py-2.5">Store</th>
                    <th className="px-3 py-2.5">Plan · cycle</th>
                    <th className="px-3 py-2.5">Gateway</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Time</th>
                    <th className="px-5 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {recentPayments.map((inv) => {
                    const rowCurrency = resolveCurrency(inv.currency);
                    const storeName = inv.tenant_name || "Store";
                    const cycleText = humanCycle(inv.plan_cycle);
                    const planText =
                      inv.plan_name ||
                      inv.title ||
                      (inv.payment_link_id ? "Payment Link" : "Subscription");
                    const planWithCycle = cycleText ? `${planText} · ${cycleText}` : planText;
                    const ts = inv.paid_at || inv.issued_at || inv.created_at;

                    return (
                      <tr
                        key={inv.id}
                        onClick={() => router.push(`/transactions/${inv.id}`)}
                        className="cursor-pointer transition hover:bg-surface-muted/45"
                      >
                        <td className="px-5 py-3">
                          <Link
                            href={`/transactions/${inv.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center gap-2.5"
                          >
                            <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-accent-soft text-[11.5px] font-semibold text-accent-strong">
                              {getInitials(storeName)}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-ink hover:text-accent">
                                {storeName}
                              </p>
                              <p className="truncate font-mono text-[11px] text-muted">
                                {inv.number}
                              </p>
                            </div>
                          </Link>
                        </td>
                        <td className="px-3 py-3 text-[12.5px] text-ink">{planWithCycle}</td>
                        <td className="px-3 py-3 text-[12.5px] text-muted">
                          {humanGateway(inv.gateway || inv.payment_gateway)}
                        </td>
                        <td className="px-3 py-3">
                          <PaymentStatusPill status={inv.status} />
                        </td>
                        <td className="num px-3 py-3 text-[12px] text-muted whitespace-nowrap">
                          {formatRelativeTime(ts)}
                        </td>
                        <td className="num px-5 py-3 text-right font-semibold text-ink whitespace-nowrap">
                          {formatCurrency(inv.total_paise, rowCurrency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </article>

        {/* Recent sign-ups */}
        <article className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs lg:col-span-4">
          <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-4">
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">Recent sign-ups</h2>
              <p className="text-[12.5px] text-muted">Newest onboarded stores</p>
            </div>
            <Link
              href="/tenants"
              className="inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-semibold text-accent hover:underline"
            >
              <span>View all stores</span>
              <ChevronRight size={14} />
            </Link>
          </div>

          {loading && stores.length === 0 ? (
            <div className="grid h-48 place-items-center text-[13px] text-muted">
              Loading recent sign-ups...
            </div>
          ) : recentSignups.length === 0 ? (
            <div className="grid h-48 place-items-center px-5 text-center text-[13px] text-muted">
              No store sign-ups recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-line">
              {recentSignups.map((store) => (
                <Link
                  key={store.id}
                  href={`/tenants/${store.id}`}
                  className="flex items-center justify-between gap-3 px-5 py-3 transition hover:bg-surface-muted/45"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-accent-soft text-[11.5px] font-semibold text-accent-strong">
                      {getInitials(store.name)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold text-ink">
                        {store.name}
                      </p>
                      <p className="truncate text-[11.5px] text-muted">
                        {store.slug}
                        {store.plan ? ` · ${store.plan}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <StoreStatusPill status={store.status} />
                    <span className="num text-[11px] text-faint">
                      {formatRelativeTime(store.created_at)}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </article>
      </section>

      {/* 7. Quick Access 3x2 Tiles */}
      <section className="space-y-3">
        <h2 className="text-[14px] font-semibold text-ink">Quick access</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              href: "/tenants",
              label: "Stores",
              hint: "Manage store accounts & approvals",
              icon: Store,
              badge: "bg-accent-soft text-accent",
            },
            {
              href: "/plans",
              label: "Plans",
              hint: "Pricing tiers, limits & entitlements",
              icon: Layers,
              badge: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300",
            },
            {
              href: "/payment-links",
              label: "Payment links",
              hint: "Shareable checkout links for stores",
              icon: Link2,
              badge: "bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300",
            },
            {
              href: "/payments-overview",
              label: "Payments overview",
              hint: "Revenue analytics & gateway breakdown",
              icon: PieChart,
              badge: "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300",
            },
            {
              href: "/currencies",
              label: "Currencies",
              hint: "Default currency & formatting rules",
              icon: Coins,
              badge: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300",
            },
            {
              href: "/languages",
              label: "Languages",
              hint: "Platform locales & translation packs",
              icon: Languages,
              badge: "bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300",
            },
          ].map((tile) => {
            const Icon = tile.icon;
            return (
              <Link
                key={tile.href}
                href={tile.href}
                className="group flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-2xs transition hover:border-accent/40 hover:bg-surface-muted/40"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${tile.badge}`}>
                    <Icon size={17} />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold text-ink">{tile.label}</p>
                    <p className="truncate text-[11.5px] text-muted">{tile.hint}</p>
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  className="shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-ink"
                />
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
