"use client";

import {
  Button,
  Chart,
  DateRangePicker,
  ErrorStateBanner,
  InfoTooltip,
  StatusBadge,
  notify,
} from "@selfx/ui";
import type { EChartsCoreOption } from "echarts";
import {
  AlertCircle,
  BarChart3,
  Download,
  Eye,
  IndianRupee,
  Mail,
  MessageSquare,
  MousePointerClick,
  RefreshCw,
  Send,
  ShoppingBag,
  Smartphone,
  Tag,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatDateTime,
  formatInrFromPaise,
  mapCampaignStatusBadge,
  MarketingApiError,
  marketingFetch,
  toIsoDate,
  type MarketingAnalyticsResponse,
  type MarketingChannel,
} from "../marketing-api";
import { MarketingNav } from "../marketing-nav";
import { CampaignRecipientsDrawer } from "../recipients-drawer";

function defaultRange(): { from: string; to: string } {
  const end = new Date();
  const start = new Date();
  start.setDate(end.getDate() - 29);
  return { from: toIsoDate(start), to: toIsoDate(end) };
}

function csvEscape(value: string | number | null | undefined): string {
  const s = String(value ?? "");
  if (/[",\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

const CHANNEL_BADGE: Record<
  MarketingChannel,
  { label: string; icon: typeof Smartphone; cls: string }
> = {
  whatsapp: {
    label: "WhatsApp",
    icon: Smartphone,
    cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300",
  },
  sms: {
    label: "SMS",
    icon: MessageSquare,
    cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300",
  },
  email: {
    label: "Email",
    icon: Mail,
    cls: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900/50 dark:bg-violet-950/40 dark:text-violet-300",
  },
};

export default function MarketingAnalyticsPage() {
  const initial = useMemo(() => defaultRange(), []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [channel, setChannel] = useState<"all" | MarketingChannel>("all");

  const [analytics, setAnalytics] = useState<MarketingAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  const [drawerCampaign, setDrawerCampaign] = useState<{ id: string; name: string } | null>(null);

  const loadAnalytics = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams();
        if (from) params.set("from", from);
        if (to) params.set("to", to);
        if (channel !== "all") params.set("channel", channel);

        const res = await marketingFetch<MarketingAnalyticsResponse>(
          `/api/v1/marketing/analytics?${params.toString()}`,
        );
        setAnalytics(res.data);
      } catch (err) {
        setLoadError({
          message:
            err instanceof MarketingApiError
              ? err.message
              : "Could not load marketing analytics.",
          code: err instanceof MarketingApiError ? err.code : undefined,
          requestId: err instanceof MarketingApiError ? err.requestId : undefined,
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [from, to, channel],
  );

  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  const summary = analytics?.summary ?? {
    campaigns_count: 0,
    total_sent: 0,
    total_failed: 0,
    delivery_rate_pct: 0,
    total_clicks: 0,
    avg_ctr_pct: 0,
    total_conversions: 0,
    conversion_rate_pct: 0,
    total_revenue_paise: 0,
  };

  const trend = analytics?.trend ?? [];
  const channels = analytics?.channels ?? [];
  const campaigns = analytics?.campaigns ?? [];

  const hasTrendActivity = trend.some(
    (t) => t.sent > 0 || t.clicks > 0 || t.conversions > 0,
  );
  const hasChannelActivity = channels.some(
    (c) => c.sent > 0 || c.clicks > 0 || c.conversions > 0 || c.revenue_paise > 0,
  );

  // Chart 1: Daily Sends, Clicks & Conversions Trend
  const trendChartOption = useMemo<EChartsCoreOption>(() => {
    return {
      color: ["#6D28D9", "#0EA5E9", "#10B981"],
      tooltip: {
        trigger: "axis",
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
        data: trend.map((t) => t.date),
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
          name: "Messages Sent",
          type: "bar",
          barMaxWidth: 20,
          itemStyle: { borderRadius: [5, 5, 0, 0], opacity: 0.85 },
          data: trend.map((t) => t.sent),
        },
        {
          name: "Clicks",
          type: "line",
          smooth: true,
          symbolSize: 6,
          lineStyle: { width: 2.5 },
          data: trend.map((t) => t.clicks),
        },
        {
          name: "Conversions",
          type: "line",
          smooth: true,
          symbolSize: 6,
          lineStyle: { width: 2.5 },
          data: trend.map((t) => t.conversions),
        },
      ],
    };
  }, [trend]);

  // Chart 2: Channel Revenue & Engagement Breakdown
  const channelChartOption = useMemo<EChartsCoreOption>(() => {
    return {
      color: ["#10B981", "#6D28D9", "#0EA5E9"],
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
      grid: { left: 54, right: 50, top: 38, bottom: 28 },
      xAxis: {
        type: "category",
        data: channels.map((c) => c.channel),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748B", fontSize: 11 },
      },
      yAxis: [
        {
          type: "value",
          name: "Revenue (₹)",
          nameTextStyle: { color: "#64748B", fontSize: 10 },
          min: 0,
          axisLabel: { color: "#64748B", fontSize: 11 },
          splitLine: { lineStyle: { color: "rgba(148, 163, 184, 0.22)", type: "dashed" } },
        },
        {
          type: "value",
          name: "Engagement",
          nameTextStyle: { color: "#64748B", fontSize: 10 },
          min: 0,
          minInterval: 1,
          axisLabel: { color: "#64748B", fontSize: 11 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Revenue (₹)",
          type: "bar",
          yAxisIndex: 0,
          barMaxWidth: 28,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: channels.map((c) => Number(((c.revenue_paise || 0) / 100).toFixed(2))),
        },
        {
          name: "Sent",
          type: "bar",
          yAxisIndex: 1,
          barMaxWidth: 18,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: channels.map((c) => c.sent),
        },
        {
          name: "Clicks",
          type: "bar",
          yAxisIndex: 1,
          barMaxWidth: 18,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: channels.map((c) => c.clicks),
        },
      ],
    };
  }, [channels]);

  function handleExportCsv() {
    if (campaigns.length === 0) {
      notify.warning("No dispatched campaigns in this date range to export.");
      return;
    }

    const header = [
      "Campaign Name",
      "Channel",
      "Status",
      "Segment",
      "Coupon",
      "Sent",
      "Failed",
      "Delivery %",
      "Clicks",
      "CTR %",
      "Conversions",
      "Conv %",
      "Attributed Revenue (INR)",
      "Sent At",
    ].join(",");

    const rows = campaigns.map((c) =>
      [
        csvEscape(c.name),
        csvEscape(c.channel),
        csvEscape(c.status),
        csvEscape(c.target_segment),
        csvEscape(c.coupon_code || ""),
        c.sent_count,
        c.failed_count,
        c.delivery_rate_pct,
        c.clicks,
        c.ctr_pct,
        c.conversions,
        c.conversion_rate_pct,
        ((c.revenue_paise || 0) / 100).toFixed(2),
        csvEscape(c.sent_at || ""),
      ].join(","),
    );

    const blob = new Blob([[header, ...rows].join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `marketing-analytics-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success("Marketing analytics CSV exported.");
  }

  return (
    <div className="space-y-6 pb-12">
      <MarketingNav
        title="Marketing Analytics & Attribution"
        subtitle="Measure delivery performance, click-through engagement, coupon redemptions, and attributed store sales."
        actionButton={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={() => void loadAnalytics(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
            <Button variant="primary" size="md" onClick={handleExportCsv}>
              <Download className="h-4 w-4" />
              <span>Export CSV</span>
            </Button>
          </div>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load marketing analytics"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadAnalytics(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* Top Filter Toolbar: DateRangePicker + Channel Filter Tabs */}
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker
            from={from}
            to={to}
            onChange={(next) => {
              if (next.from) setFrom(next.from);
              if (next.to) setTo(next.to);
            }}
            placeholder="Select analytics date range"
          />

          <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
            {(
              [
                { id: "all", label: "All Channels" },
                { id: "whatsapp", label: "WhatsApp" },
                { id: "sms", label: "SMS" },
                { id: "email", label: "Email" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChannel(tab.id)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  channel === tab.id
                    ? "bg-accent-btn text-accent-ink shadow-2xs"
                    : "text-muted hover:bg-surface-muted hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <span className="text-xs font-medium text-muted">
          {summary.campaigns_count} campaign{summary.campaigns_count === 1 ? "" : "s"} in range
        </span>
      </div>

      {/* 5 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {/* 1. Messages Sent & Delivery % */}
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
            {loading ? "—" : summary.total_sent.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            {summary.delivery_rate_pct.toFixed(1)}% delivery rate
          </p>
        </div>

        {/* 2. Clicks & Avg CTR % */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Clicks &amp; CTR
            </span>
            <div className="rounded-xl bg-blue-50 p-2 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
              <MousePointerClick className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : summary.total_clicks.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs font-medium text-blue-600 dark:text-blue-400">
            {summary.avg_ctr_pct.toFixed(1)}% avg CTR
          </p>
        </div>

        {/* 3. Orders Converted & Conv % */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Orders Converted
            </span>
            <div className="rounded-xl bg-emerald-50 p-2 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <ShoppingBag className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : summary.total_conversions.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            {summary.conversion_rate_pct.toFixed(1)}% conversion rate
          </p>
        </div>

        {/* 4. Attributed Revenue */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="flex items-center text-[11px] font-semibold uppercase tracking-wider text-muted">
              Attributed Revenue
              <InfoTooltip
                title="Sales Attribution"
                content="Total revenue from completed orders linked via campaign coupons or tracked store links."
              />
            </span>
            <div className="rounded-xl bg-emerald-50 p-2 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <IndianRupee className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : formatInrFromPaise(summary.total_revenue_paise)}
          </p>
          <p className="mt-1 text-xs text-muted">
            Across {summary.campaigns_count} campaigns
          </p>
        </div>

        {/* 5. Failed */}
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Failed Messages
            </span>
            <div className="rounded-xl bg-rose-50 p-2 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
              <AlertCircle className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-ink">
            {loading ? "—" : summary.total_failed.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs font-medium text-muted">
            {summary.total_failed === 0 ? "No delivery failures" : "Review logs below"}
          </p>
        </div>
      </div>

      {/* 2 ECharts 6 Visualizations */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Chart 1: Daily Trend */}
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          <div className="mb-3">
            <h2 className="text-base font-bold text-ink">
              Daily Sends, Clicks &amp; Conversions
            </h2>
            <p className="text-xs text-muted">
              Day-by-day broadcast engagement from {from} to {to}.
            </p>
          </div>
          <div className="relative">
            <Chart option={trendChartOption} height={280} />
            {!loading && !hasTrendActivity ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="rounded-xl border border-line bg-surface/95 px-4 py-2.5 text-center shadow-sm">
                  <p className="text-xs font-semibold text-ink">No recipient events in range</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Expand the date range or dispatch a campaign to see daily trends.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Chart 2: Channel Revenue & Engagement */}
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          <div className="mb-3">
            <h2 className="text-base font-bold text-ink">
              Channel Revenue &amp; Engagement Breakdown
            </h2>
            <p className="text-xs text-muted">
              Compare attributed sales (₹), sends, and clicks across WhatsApp, SMS, and Email.
            </p>
          </div>
          <div className="relative">
            <Chart option={channelChartOption} height={280} />
            {!loading && !hasChannelActivity ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="rounded-xl border border-line bg-surface/95 px-4 py-2.5 text-center shadow-sm">
                  <p className="text-xs font-semibold text-ink">No channel performance yet</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Channel breakdown populates once campaigns are dispatched.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Detailed Campaign Attribution Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-ink">Campaign Attribution Breakdown</h2>
            <p className="text-xs text-muted">
              Click any campaign row or &ldquo;Recipients&rdquo; button to inspect per-shopper delivery and conversion logs.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-bg text-[10.5px] font-semibold uppercase tracking-wider text-muted">
              <tr>
                <th className="px-5 py-3.5">Campaign</th>
                <th className="px-4 py-3.5">Segment</th>
                <th className="px-4 py-3.5">Coupon</th>
                <th className="px-4 py-3.5 text-right">Sent</th>
                <th className="px-4 py-3.5 text-right">Failed</th>
                <th className="px-4 py-3.5 text-right">Delivery %</th>
                <th className="px-4 py-3.5 text-right">Clicks</th>
                <th className="px-4 py-3.5 text-right">CTR</th>
                <th className="px-4 py-3.5 text-right">Conv.</th>
                <th className="px-4 py-3.5 text-right">Revenue</th>
                <th className="px-5 py-3.5 text-right">Recipients</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {campaigns.length > 0 ? (
                campaigns.map((c) => {
                  const ch = CHANNEL_BADGE[c.channel] ?? CHANNEL_BADGE.whatsapp;
                  const ChIcon = ch.icon;
                  const statusDef = mapCampaignStatusBadge(c.status);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => setDrawerCampaign({ id: c.id, name: c.name })}
                      className="cursor-pointer transition hover:bg-surface-muted/50"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex flex-col gap-1">
                          <span className="text-sm font-bold text-ink">{c.name}</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${ch.cls}`}
                            >
                              <ChIcon className="h-3 w-3" />
                              {ch.label}
                            </span>
                            <StatusBadge status={statusDef.status} label={statusDef.label} />
                            <span className="text-[11px] text-faint">
                              {formatDateTime(c.sent_at)}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-medium text-ink">{c.target_segment}</td>
                      <td className="px-4 py-3.5">
                        {c.coupon_code ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-accent/25 bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent">
                            <Tag className="h-3 w-3" />
                            {c.coupon_code}
                          </span>
                        ) : (
                          <span className="text-faint">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold text-ink">
                        {c.sent_count.toLocaleString("en-IN")}
                      </td>
                      <td className="px-4 py-3.5 text-right font-medium text-rose-600 dark:text-rose-400">
                        {c.failed_count.toLocaleString("en-IN")}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                        {c.delivery_rate_pct.toFixed(1)}%
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold text-blue-600 dark:text-blue-400">
                        {c.clicks.toLocaleString("en-IN")}
                      </td>
                      <td className="px-4 py-3.5 text-right text-muted">
                        {c.ctr_pct.toFixed(1)}%
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold text-emerald-600 dark:text-emerald-400">
                        {c.conversions.toLocaleString("en-IN")}
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold text-ink">
                        {formatInrFromPaise(c.revenue_paise)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDrawerCampaign({ id: c.id, name: c.name });
                          }}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>Logs</span>
                        </Button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={11} className="px-6 py-12 text-center">
                    <BarChart3 className="mx-auto h-9 w-9 text-faint" />
                    <p className="mt-2 text-sm font-semibold text-ink">
                      {loading
                        ? "Loading analytics data..."
                        : "No dispatched campaigns in this date range"}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      Choose a wider date range or send a campaign to inspect delivery &amp; sales attribution.
                    </p>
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
