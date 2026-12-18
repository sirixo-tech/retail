"use client";

import {
  Button,
  Chart,
  ErrorStateBanner,
  InfoTooltip,
  StatusBadge,
  notify,
} from "@selfx/ui";
import type { EChartsCoreOption } from "echarts";
import {
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Eye,
  IndianRupee,
  Mail,
  Megaphone,
  MessageSquare,
  MousePointerClick,
  Play,
  Plus,
  RefreshCw,
  Send,
  Settings,
  ShoppingBag,
  Smartphone,
  Tag,
  Users,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatDateTime,
  formatInrFromPaise,
  mapCampaignStatusBadge,
  MarketingApiError,
  marketingFetch,
  type CampaignDispatchResult,
  type MarketingChannel,
  type MarketingOverviewResponse,
} from "./marketing-api";
import { MarketingNav } from "./marketing-nav";
import { CampaignRecipientsDrawer } from "./recipients-drawer";

const CHANNEL_META: Record<
  MarketingChannel,
  { label: string; href: string; icon: typeof Smartphone; badgeClass: string }
> = {
  whatsapp: {
    label: "WhatsApp",
    href: "/integrations/whatsapp",
    icon: Smartphone,
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
  },
  sms: {
    label: "SMS (DLT)",
    href: "/integrations/sms",
    icon: MessageSquare,
    badgeClass:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300",
  },
  email: {
    label: "Email (SMTP)",
    href: "/integrations/email",
    icon: Mail,
    badgeClass:
      "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900/50 dark:bg-violet-950/40 dark:text-violet-300",
  },
};

export default function MarketingDashboardPage() {
  const [data, setData] = useState<MarketingOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);
  const [chartMode, setChartMode] = useState<"stacked" | "grouped">("stacked");
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [drawerCampaign, setDrawerCampaign] = useState<{ id: string; name: string } | null>(null);

  const fetchOverview = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const res = await marketingFetch<MarketingOverviewResponse>("/api/v1/marketing/overview");
      setData(res.data);
    } catch (err) {
      const msg =
        err instanceof MarketingApiError
          ? err.message
          : "Unable to load marketing overview metrics.";
      setLoadError({
        message: msg,
        code: err instanceof MarketingApiError ? err.code : undefined,
        requestId: err instanceof MarketingApiError ? err.requestId : undefined,
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchOverview(false);
  }, [fetchOverview]);

  async function dispatchNow(campaignId: string, campaignName: string) {
    setDispatchingId(campaignId);
    try {
      const res = await marketingFetch<CampaignDispatchResult>(
        `/api/v1/marketing/campaigns/${campaignId}/dispatch`,
        { method: "POST" },
      );
      const sentCount = res.data.sent_count ?? 0;
      const failedCount = res.data.failed_count ?? 0;
      if (failedCount > 0) {
        notify.warning(
          `"${campaignName}" partially sent: ${sentCount} delivered, ${failedCount} failed.`,
        );
      } else {
        notify.success(`"${campaignName}" dispatched to ${sentCount} shoppers.`);
      }
      void fetchOverview(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError
          ? err.message
          : "Campaign dispatch failed. Verify your channel integration.",
      );
    } finally {
      setDispatchingId(null);
    }
  }

  const stats = data?.stats ?? {
    total_campaigns: 0,
    total_messages_sent: 0,
    total_emails_sent: 0,
    total_whatsapp_sent: 0,
    total_sms_sent: 0,
    failed_messages: 0,
    delivery_rate_pct: 0,
    total_clicks: 0,
    total_conversions: 0,
    attributed_revenue_paise: 0,
    total_audience_reach: 0,
    online_customers_count: 0,
  };

  const totalAttempted = stats.total_messages_sent + stats.failed_messages;
  const ctrPct =
    stats.total_messages_sent > 0
      ? ((stats.total_clicks / stats.total_messages_sent) * 100).toFixed(1)
      : "0.0";
  const convPct =
    stats.total_messages_sent > 0
      ? ((stats.total_conversions / stats.total_messages_sent) * 100).toFixed(1)
      : "0.0";

  const chartMonths = data?.chart_data ?? [];
  const hasMonthlyVolume = chartMonths.some(
    (m) => (m.whatsapp || 0) + (m.email || 0) + (m.sms || 0) > 0,
  );

  const monthlyChartOption = useMemo<EChartsCoreOption>(() => {
    const isStacked = chartMode === "stacked";
    const labels = chartMonths.map((m) => m.month);
    const barRadius = isStacked ? [0, 0, 0, 0] : [6, 6, 0, 0];

    return {
      color: ["#10B981", "#7C3AED", "#F59E0B"],
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: "#0F172A",
        borderWidth: 0,
        textStyle: { color: "#F8FAFC", fontSize: 12 },
      },
      legend: {
        top: 0,
        right: 0,
        icon: "circle",
        itemWidth: 9,
        itemHeight: 9,
        textStyle: { color: "#64748B", fontSize: 12 },
      },
      grid: { left: 44, right: 16, top: 38, bottom: 28 },
      xAxis: {
        type: "category",
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748B", fontSize: 11 },
      },
      yAxis: {
        type: "value",
        min: 0,
        minInterval: 1,
        axisLabel: { color: "#64748B", fontSize: 11 },
        splitLine: { lineStyle: { color: "rgba(148, 163, 184, 0.22)", type: "dashed" } },
      },
      series: [
        {
          name: "WhatsApp",
          type: "bar",
          stack: isStacked ? "messages" : undefined,
          barMaxWidth: isStacked ? 36 : 16,
          itemStyle: { borderRadius: barRadius },
          data: chartMonths.map((m) => m.whatsapp || 0),
        },
        {
          name: "Email",
          type: "bar",
          stack: isStacked ? "messages" : undefined,
          barMaxWidth: isStacked ? 36 : 16,
          itemStyle: { borderRadius: barRadius },
          data: chartMonths.map((m) => m.email || 0),
        },
        {
          name: "SMS",
          type: "bar",
          stack: isStacked ? "messages" : undefined,
          barMaxWidth: isStacked ? 36 : 16,
          itemStyle: { borderRadius: isStacked ? [6, 6, 0, 0] : [6, 6, 0, 0] },
          data: chartMonths.map((m) => m.sms || 0),
        },
      ],
    };
  }, [chartMonths, chartMode]);

  const channelEntries: MarketingChannel[] = ["whatsapp", "sms", "email"];
  const automations = data?.automations ?? [];
  const enabledAutomationsCount = automations.filter((a) => Boolean(a.is_enabled)).length;

  return (
    <div className="space-y-6 pb-12">
      <MarketingNav
        title="Marketing Overview"
        subtitle="Real-time delivery health, multi-channel reach, click attribution, and lifecycle automations."
        actionButton={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={() => void fetchOverview(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
            <Link href="/marketing/campaigns?new=true" className="cursor-pointer">
              <Button variant="primary" size="md">
                <Plus className="h-4 w-4" />
                <span>New Campaign</span>
              </Button>
            </Link>
          </div>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load marketing metrics"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void fetchOverview(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* Channel Health Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-3.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-faint">
            Channel Readiness:
          </span>
          {channelEntries.map((chKey) => {
            const meta = CHANNEL_META[chKey];
            const Icon = meta.icon;
            const status = data?.channels?.[chKey];
            const ready = Boolean(status?.configured);
            return (
              <Link
                key={chKey}
                href={meta.href}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-bg px-3 py-1.5 text-xs transition hover:border-accent/50 hover:bg-surface-muted"
                title={status?.missing_reason || `${meta.label} configured`}
              >
                <Icon className="h-3.5 w-3.5 text-muted" />
                <span className="font-semibold text-ink">{meta.label}</span>
                {loading ? (
                  <span className="text-[11px] text-faint">Checking…</span>
                ) : (
                  <StatusBadge
                    status={ready ? "live" : "needs_setup"}
                    label={ready ? "Connected" : "Setup needed"}
                  />
                )}
              </Link>
            );
          })}
        </div>
        <Link
          href="/marketing/settings"
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>Guardrails &amp; Channels</span>
        </Link>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {/* Messages Sent & True Delivery Rate */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Messages Sent
            </span>
            <div className="rounded-xl bg-accent-soft p-2 text-accent">
              <Send className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : stats.total_messages_sent.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs font-medium text-muted">
            {totalAttempted > 0 ? (
              <span
                className={
                  stats.delivery_rate_pct >= 90
                    ? "text-emerald-600 dark:text-emerald-400"
                    : stats.delivery_rate_pct >= 70
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-rose-600 dark:text-rose-400"
                }
              >
                {stats.delivery_rate_pct.toFixed(1)}% delivery rate
              </span>
            ) : (
              "No dispatches yet"
            )}
          </p>
        </div>

        {/* Clicks & CTR */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Link Clicks
            </span>
            <div className="rounded-xl bg-blue-50 p-2 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
              <MousePointerClick className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : stats.total_clicks.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs font-medium text-muted">{ctrPct}% click-through rate</p>
        </div>

        {/* Orders Converted */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Conversions
            </span>
            <div className="rounded-xl bg-emerald-50 p-2 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <ShoppingBag className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : stats.total_conversions.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs font-medium text-muted">{convPct}% conversion rate</p>
        </div>

        {/* Attributed Revenue */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center text-[11px] font-semibold uppercase tracking-wider text-muted">
              Attributed Sales
              <InfoTooltip
                title="Revenue Attribution"
                content="Orders attributed via campaign coupons or tracked store links within your attribution window."
              />
            </span>
            <div className="rounded-xl bg-emerald-50 p-2 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <IndianRupee className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : formatInrFromPaise(stats.attributed_revenue_paise)}
          </p>
          <p className="mt-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            Online &amp; POS orders
          </p>
        </div>

        {/* Audience Reach */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Audience Reach
            </span>
            <div className="rounded-xl bg-violet-50 p-2 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400">
              <Users className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : stats.total_audience_reach.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs text-muted">
            {stats.online_customers_count.toLocaleString("en-IN")} online buyers
          </p>
        </div>

        {/* Failed Messages (Honest Health) */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Failed Deliveries
            </span>
            <div className="rounded-xl bg-rose-50 p-2 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
              <AlertCircle className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : stats.failed_messages.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs font-medium">
            {totalAttempted === 0 ? (
              <span className="text-muted">{stats.total_campaigns} campaigns created</span>
            ) : stats.failed_messages === 0 ? (
              <span className="text-emerald-600 dark:text-emerald-400">
                100% delivered ({stats.total_campaigns} campaigns)
              </span>
            ) : (
              <span className="text-rose-600 dark:text-rose-400">
                {((stats.failed_messages / totalAttempted) * 100).toFixed(1)}% failure rate
              </span>
            )}
          </p>
        </div>
      </div>

      {/* 6-Month ECharts Chart & Channel Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-ink">6-Month Message Delivery Volume</h2>
              <p className="mt-0.5 text-xs text-muted">
                Actual sent volume grouped by dispatch month across WhatsApp, Email, and SMS.
              </p>
            </div>
            <div className="inline-flex items-center rounded-xl border border-line bg-bg p-1">
              {(["stacked", "grouped"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setChartMode(mode)}
                  className={`cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold capitalize transition ${
                    chartMode === mode
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="relative mt-4">
            <Chart option={monthlyChartOption} height={270} />
            {!loading && !hasMonthlyVolume ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="rounded-xl border border-line bg-surface/95 px-4 py-2.5 text-center shadow-sm">
                  <p className="text-xs font-semibold text-ink">No sent broadcasts in the last 6 months</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Dispatch a campaign to populate monthly delivery trends.
                  </p>
                </div>
              </div>
            ) : null}
          </div>

          {/* Real channel counters footer */}
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4">
            <div className="rounded-xl border border-line bg-bg px-3.5 py-2.5">
              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                WhatsApp Sent
              </span>
              <p className="mt-0.5 text-lg font-bold text-ink">
                {stats.total_whatsapp_sent.toLocaleString("en-IN")}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-bg px-3.5 py-2.5">
              <span className="text-[11px] font-semibold text-violet-600 dark:text-violet-400">
                Email Sent
              </span>
              <p className="mt-0.5 text-lg font-bold text-ink">
                {stats.total_emails_sent.toLocaleString("en-IN")}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-bg px-3.5 py-2.5">
              <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                SMS Sent
              </span>
              <p className="mt-0.5 text-lg font-bold text-ink">
                {stats.total_sms_sent.toLocaleString("en-IN")}
              </p>
            </div>
          </div>
        </div>

        {/* Campaign Status & Audience Reach Card */}
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-ink">Campaign Pipeline</h2>
              <StatusBadge status="active" label="Live Sync" />
            </div>
            <p className="mt-1 text-xs text-muted">
              Active shopper base synced across your POS counters and online storefront.
            </p>

            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-line bg-bg p-3.5">
                <span className="text-[11px] font-semibold text-muted">Sent</span>
                <p className="mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400">
                  {data?.campaigns_by_status.sent ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg p-3.5">
                <span className="text-[11px] font-semibold text-muted">Scheduled</span>
                <p className="mt-1 text-xl font-bold text-sky-600 dark:text-sky-400">
                  {data?.campaigns_by_status.scheduled ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg p-3.5">
                <span className="text-[11px] font-semibold text-muted">Drafts</span>
                <p className="mt-1 text-xl font-bold text-ink">
                  {data?.campaigns_by_status.draft ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg p-3.5">
                <span className="text-[11px] font-semibold text-muted">Failed</span>
                <p className="mt-1 text-xl font-bold text-rose-600 dark:text-rose-400">
                  {data?.campaigns_by_status.failed ?? 0}
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-3">
              <div className="rounded-xl border border-line bg-bg p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-muted">Online Store Share</span>
                  <span className="font-bold text-ink">
                    {stats.online_customers_count.toLocaleString("en-IN")} /{" "}
                    {stats.total_audience_reach.toLocaleString("en-IN")}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-2 rounded-full bg-accent transition-all"
                    style={{
                      width: `${
                        stats.total_audience_reach > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (stats.online_customers_count / stats.total_audience_reach) * 100,
                              ),
                            )
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-2 border-t border-line pt-4">
            <Link href="/marketing/segments" className="w-full cursor-pointer">
              <Button variant="secondary" size="md" className="w-full">
                <Users className="h-4 w-4" />
                <span>Manage Target Segments</span>
              </Button>
            </Link>
            <Link href="/marketing/reports" className="w-full cursor-pointer">
              <Button variant="ghost" size="sm" className="w-full">
                <BarChart3 className="h-4 w-4" />
                <span>Open Full Attribution Analytics</span>
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Quick Lifecycle Automations Summary Cards */}
      <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-accent" />
              <h2 className="text-base font-bold text-ink">Automated Lifecycle Flows</h2>
              <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                {enabledAutomationsCount} / {automations.length} Active
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Always-on customer retention journeys triggered by new signups, completed orders, and shopper inactivity.
            </p>
          </div>
          <Link
            href="/marketing/settings#automations"
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:underline"
          >
            <span>Configure Automations</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {automations.length > 0 ? (
            automations.map((auto) => {
              const chMeta = CHANNEL_META[auto.channel] ?? CHANNEL_META.whatsapp;
              const ChIcon = chMeta.icon;
              return (
                <Link
                  key={auto.id}
                  href="/marketing/settings#automations"
                  className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-line bg-bg p-4 transition hover:border-accent/50 hover:bg-surface-muted/40"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="rounded-xl bg-accent-soft p-2 text-accent">
                          <Zap className="h-4 w-4" />
                        </div>
                        <h3 className="text-sm font-bold text-ink group-hover:text-accent">
                          {auto.name}
                        </h3>
                      </div>
                      <StatusBadge
                        status={auto.is_enabled ? "active" : "off"}
                        label={auto.is_enabled ? "Active" : "Paused"}
                      />
                    </div>
                    <p className="mt-2.5 line-clamp-2 text-xs text-muted">{auto.message_body}</p>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[11px]">
                    <span className="inline-flex items-center gap-1 font-semibold text-muted">
                      <ChIcon className="h-3.5 w-3.5" />
                      {chMeta.label}
                    </span>
                    <div className="flex items-center gap-2">
                      {auto.coupon_code ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-accent">
                          <Tag className="h-3 w-3" />
                          {auto.coupon_code}
                        </span>
                      ) : null}
                      <span className="font-semibold text-ink">
                        {auto.sent_count.toLocaleString("en-IN")} sent
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })
          ) : (
            <div className="col-span-3 rounded-xl border border-dashed border-line bg-bg p-6 text-center text-xs text-muted">
              {loading
                ? "Loading automated lifecycle flows..."
                : "Set up Welcome, Win-Back, and Post-Purchase flows in Marketing Settings."}
            </div>
          )}
        </div>
      </div>

      {/* Recent Campaigns Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-ink">Recent Marketing Campaigns</h2>
            <p className="mt-0.5 text-xs text-muted">
              Latest broadcasts with coupon tags, live recipient counts, and instant dispatch.
            </p>
          </div>
          <Link
            href="/marketing/campaigns"
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:underline"
          >
            <span>View All Campaigns</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line bg-bg text-[11px] font-semibold uppercase tracking-wider text-muted">
              <tr>
                <th className="px-6 py-3.5">Campaign</th>
                <th className="px-6 py-3.5">Channel</th>
                <th className="px-6 py-3.5">Segment</th>
                <th className="px-6 py-3.5">Recipients</th>
                <th className="px-6 py-3.5">Status</th>
                <th className="px-6 py-3.5">Sent / Scheduled</th>
                <th className="px-6 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data?.recent_campaigns && data.recent_campaigns.length > 0 ? (
                data.recent_campaigns.map((camp) => {
                  const chMeta = CHANNEL_META[camp.channel] ?? CHANNEL_META.whatsapp;
                  const ChIcon = chMeta.icon;
                  const statusDef = mapCampaignStatusBadge(camp.status);
                  const canDispatch = camp.status !== "sent" && camp.status !== "partial";
                  const isBusy = dispatchingId === camp.id;

                  return (
                    <tr key={camp.id} className="transition hover:bg-surface-muted/50">
                      <td className="px-6 py-4">
                        <p className="font-semibold text-ink">{camp.name}</p>
                        {camp.coupon_code ? (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-accent/25 bg-accent-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-accent">
                            <Tag className="h-3 w-3" />
                            {camp.coupon_code}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${chMeta.badgeClass}`}
                        >
                          <ChIcon className="h-3 w-3" />
                          {chMeta.label}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-xs font-medium text-ink">
                        {camp.target_segment}
                      </td>
                      <td className="px-6 py-4 text-xs font-semibold text-ink">
                        {camp.sent_count > 0 ? (
                          <span>
                            {camp.sent_count.toLocaleString("en-IN")} sent
                            {camp.failed_count > 0 ? (
                              <span className="ml-1 font-normal text-rose-600 dark:text-rose-400">
                                ({camp.failed_count} failed)
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span className="text-muted">
                            {camp.target_count.toLocaleString("en-IN")} target
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <StatusBadge status={statusDef.status} label={statusDef.label} />
                      </td>
                      <td className="px-6 py-4 text-xs text-muted">
                        {camp.sent_at
                          ? formatDateTime(camp.sent_at)
                          : camp.scheduled_at
                            ? `Scheduled ${formatDateTime(camp.scheduled_at)}`
                            : "Draft"}
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          {canDispatch ? (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => void dispatchNow(camp.id, camp.name)}
                              disabled={isBusy}
                            >
                              {isBusy ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Play className="h-3.5 w-3.5" />
                              )}
                              <span>Dispatch</span>
                            </Button>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                setDrawerCampaign({ id: camp.id, name: camp.name })
                              }
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>Logs</span>
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <Megaphone className="mx-auto h-8 w-8 text-faint" />
                    <p className="mt-2 text-sm font-semibold text-ink">
                      {loading ? "Loading campaigns..." : "No campaigns created yet"}
                    </p>
                    {!loading ? (
                      <Link
                        href="/marketing/campaigns?new=true"
                        className="mt-3 inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:underline"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Create your first retail campaign</span>
                      </Link>
                    ) : null}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CampaignRecipientsDrawer
        campaignId={drawerCampaign?.id ?? null}
        campaignName={drawerCampaign?.name}
        onClose={() => setDrawerCampaign(null)}
      />
    </div>
  );
}
