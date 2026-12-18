"use client";

import { Button, Chart, StatusBadge, notify } from "@selfx/ui";
import { formatInr } from "@selfx/types";
import type { EChartsCoreOption } from "echarts";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CreditCard,
  ExternalLink,
  EyeOff,
  Image as ImageIcon,
  MapPin,
  Receipt,
  RefreshCw,
  Settings,
  ShoppingBag,
  Store,
  Tablet,
  TrendingUp,
  UserCheck,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

export interface OrgOverviewData {
  organization: {
    id: string;
    name: string;
    slug: string;
    status?: string;
    org_type?: string;
    logo_url?: string | null;
    email: string;
    phone?: string;
    billing_mode?: string;
    access_method?: string;
    active_storefront_url?: string;
    plan_name: string;
    plan_code: string;
    max_outlets: number;
    active_outlets: number;
  };
  kpis: {
    stores: number;
    locations: number;
    today_orders: number;
    today_revenue_paise: number;
    yesterday_orders?: number;
    yesterday_revenue_paise?: number;
    listed_stores?: number;
    hidden_stores?: number;
    busy_stores_today?: number;
    registered_guests: number;
  };
  daily_trend?: {
    date: string;
    revenue_paise: number;
    orders: number;
  }[];
  area_revenue?: {
    area: string;
    revenue_paise: number;
  }[];
  vendors_by_area: {
    area: string;
    count: number;
    stores?: string[];
  }[];
  unassigned_stores_count?: number;
  member_stores: {
    id: string;
    name: string;
    slug?: string;
    public_slug?: string;
    active_storefront_url?: string;
    city?: string | null;
    area?: string | null;
    status: string;
    listed?: boolean;
    email?: string;
    locations_count?: number;
    today_orders?: number;
    today_revenue_paise?: number;
    week_revenue_paise?: number;
  }[];
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return "OR";
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function formatSignedDelta(today: number, yesterday?: number): string {
  if (yesterday === undefined) return "Today live total";
  const diff = today - yesterday;
  if (diff > 0) return `+${diff} vs yesterday`;
  if (diff < 0) return `${diff} vs yesterday`;
  return "Same as yesterday";
}

function formatSignedInrDelta(todayPaise: number, yesterdayPaise?: number): string {
  if (yesterdayPaise === undefined) return "Gross revenue today";
  const diff = todayPaise - yesterdayPaise;
  if (diff > 0) return `+${formatInr(diff)} vs yesterday`;
  if (diff < 0) return `-${formatInr(Math.abs(diff))} vs yesterday`;
  return "Same as yesterday";
}

export function OrganizationDashboard({
  data,
  error,
  loading,
  onRefresh,
}: {
  data: OrgOverviewData | null;
  error?: string | null;
  loading?: boolean;
  onRefresh?: () => void;
}) {
  const [impersonatingId, setImpersonatingId] = useState<string | null>(null);

  const trendOption = useMemo<EChartsCoreOption>(() => {
    const days = data?.daily_trend ?? [];
    return {
      color: ["#7C3AED", "#10B981"],
      tooltip: {
        trigger: "axis",
        backgroundColor: "#0F172A",
        borderWidth: 0,
        textStyle: { color: "#F8FAFC", fontSize: 12 },
      },
      legend: {
        bottom: 0,
        icon: "circle",
        itemWidth: 9,
        itemHeight: 9,
        textStyle: { color: "#64748B", fontSize: 12 },
      },
      grid: { left: 56, right: 44, top: 20, bottom: 38 },
      xAxis: {
        type: "category",
        data: days.map((d) =>
          new Date(`${d.date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        ),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748B", fontSize: 11 },
      },
      yAxis: [
        {
          type: "value",
          name: "Revenue (₹)",
          nameTextStyle: { color: "#94A3B8", fontSize: 11 },
          axisLabel: { color: "#64748B", fontSize: 11 },
          splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
        },
        {
          type: "value",
          name: "Orders",
          nameTextStyle: { color: "#94A3B8", fontSize: 11 },
          axisLabel: { color: "#64748B", fontSize: 11 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Revenue (₹)",
          type: "bar",
          barMaxWidth: 24,
          itemStyle: { borderRadius: [6, 6, 0, 0] },
          data: days.map((d) => Number((d.revenue_paise / 100).toFixed(2))),
        },
        {
          name: "Orders",
          type: "line",
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 7,
          lineStyle: { width: 2.5 },
          data: days.map((d) => d.orders),
        },
      ],
    };
  }, [data?.daily_trend]);

  const areaDonutOption = useMemo<EChartsCoreOption>(() => {
    const rows = (data?.area_revenue ?? []).filter((r) => r.revenue_paise > 0);
    const fallback = (data?.vendors_by_area ?? []).map((a) => ({
      name: a.area,
      value: a.count,
    }));
    const useRevenue = rows.length > 0;
    return {
      color: ["#7C3AED", "#0EA5E9", "#10B981", "#F59E0B", "#EC4899", "#6366F1"],
      tooltip: {
        trigger: "item",
        backgroundColor: "#0F172A",
        borderWidth: 0,
        textStyle: { color: "#F8FAFC", fontSize: 12 },
        formatter: useRevenue ? "{b}: ₹{c} ({d}%)" : "{b}: {c} stores ({d}%)",
      },
      legend: {
        bottom: 0,
        icon: "circle",
        itemWidth: 9,
        itemHeight: 9,
        textStyle: { color: "#64748B", fontSize: 11 },
      },
      series: [
        {
          type: "pie",
          radius: ["52%", "76%"],
          center: ["50%", "44%"],
          avoidLabelOverlap: true,
          itemStyle: { borderRadius: 6, borderColor: "#FFFFFF", borderWidth: 2 },
          label: { show: false },
          data: useRevenue
            ? rows.map((r) => ({ name: r.area, value: Number((r.revenue_paise / 100).toFixed(2)) }))
            : fallback,
        },
      ],
    };
  }, [data?.area_revenue, data?.vendors_by_area]);

  async function openMemberConsole(memberId: string, memberName: string) {
    setImpersonatingId(memberId);
    try {
      const res = await fetch(`/api/v1/organization/members/${memberId}/impersonate`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": xsrfToken() },
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data?.ticket) {
        throw new Error(json?.error?.message || `Unable to open ${memberName} console.`);
      }
      const acceptRes = await fetch("/api/v1/auth/impersonation/accept", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({ ticket: json.data.ticket }),
      });
      if (!acceptRes.ok) {
        throw new Error("Could not switch into the member store session.");
      }
      window.location.href = "/";
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to open store console.");
    } finally {
      setImpersonatingId(null);
    }
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center dark:border-rose-900/60 dark:bg-rose-950/30">
        <AlertTriangle className="mx-auto h-7 w-7 text-rose-600 dark:text-rose-400" />
        <h2 className="mt-2 text-base font-semibold text-ink">Unable to load Organization Dashboard</h2>
        <p className="mt-1 text-sm text-muted">{error}</p>
        {onRefresh ? (
          <div className="mt-4">
            <Button variant="primary" onClick={onRefresh} className="cursor-pointer">
              <RefreshCw className="h-4 w-4" />
              Retry
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-5 pb-8 animate-pulse">
        <div className="h-32 rounded-2xl border border-line bg-surface" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-2xl border border-line bg-surface" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="h-72 rounded-2xl border border-line bg-surface lg:col-span-2" />
          <div className="h-72 rounded-2xl border border-line bg-surface" />
        </div>
      </div>
    );
  }

  const org = data.organization;
  const kpis = data.kpis;
  const memberStores = data.member_stores ?? [];
  const totalStores = kpis.stores || memberStores.length;
  const listedStores =
    kpis.listed_stores ?? memberStores.filter((s) => s.listed ?? s.status === "active").length;
  const hiddenStores = kpis.hidden_stores ?? Math.max(0, totalStores - listedStores);
  const busyStores =
    kpis.busy_stores_today ?? memberStores.filter((s) => (s.today_orders ?? 0) > 0).length;
  const unassignedCount = data.unassigned_stores_count ?? 0;

  const orgDirectoryHref = `/org/${encodeURIComponent(org.slug)}`;
  const todayFormatted = new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date());

  const topStoresToday = [...memberStores]
    .sort((a, b) => (b.today_revenue_paise ?? 0) - (a.today_revenue_paise ?? 0) || (b.week_revenue_paise ?? 0) - (a.week_revenue_paise ?? 0))
    .slice(0, 6);

  const quietStores = memberStores.filter((s) => (s.today_orders ?? 0) === 0).slice(0, 5);

  const alerts: { label: string; detail: string; href: string; cta: string }[] = [];
  if (unassignedCount > 0) {
    alerts.push({
      label: `${unassignedCount} store${unassignedCount === 1 ? "" : "s"} unplaced`,
      detail: "Assign every store to a complex, block, or floor so shoppers can filter by area on your directory.",
      href: "/organization/stores",
      cta: "Assign locations",
    });
  }
  if (hiddenStores > 0) {
    alerts.push({
      label: `${hiddenStores} store${hiddenStores === 1 ? "" : "s"} hidden from directory`,
      detail: "Review store listing visibility before launching promotions.",
      href: "/organization/stores",
      cta: "Review visibility",
    });
  }
  if (org.max_outlets > 0 && totalStores >= org.max_outlets) {
    alerts.push({
      label: `Plan capacity reached (${totalStores}/${org.max_outlets} stores)`,
      detail: "Upgrade your organization plan to onboard additional member stores.",
      href: "/billing",
      cta: "Upgrade plan",
    });
  }

  return (
    <div className="space-y-6 pb-10">
      {/* Executive Header Card */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <div className="grid size-13 shrink-0 place-items-center overflow-hidden rounded-2xl border border-accent/20 bg-accent-soft text-base font-bold text-accent">
              {org.logo_url ? (
                <img src={org.logo_url} alt={org.name} className="h-full w-full object-cover" />
              ) : (
                getInitials(org.name)
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-bold tracking-tight text-ink">
                  {getGreeting()}, {org.name}
                </h1>
                <StatusBadge status={org.status || "active"} />
                <span className="inline-flex items-center gap-1 rounded-full border border-accent/20 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                  <Building2 className="h-3 w-3" />
                  {org.org_type || "Retail Hub"}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted">
                {todayFormatted} · {org.plan_name || "Organization Plan"} ·{" "}
                {org.max_outlets > 0 ? `${totalStores} of ${org.max_outlets} stores used` : `${totalStores} member stores`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRefresh ? (
              <Button variant="secondary" size="sm" onClick={onRefresh} disabled={loading} className="cursor-pointer">
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                Refresh
              </Button>
            ) : null}
            <Link href="/organization/stores">
              <Button variant="primary" size="sm" className="cursor-pointer">
                <Store className="h-3.5 w-3.5" />
                Manage stores
              </Button>
            </Link>
            <a
              href={orgDirectoryHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-ink transition hover:border-accent/40"
            >
              <ExternalLink className="h-3.5 w-3.5 text-muted" />
              Open directory
            </a>
          </div>
        </div>
      </div>

      {/* Attention Strip */}
      {alerts.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {alerts.map((al) => (
            <div
              key={al.label}
              className="flex items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/25"
            >
              <div className="flex items-start gap-3">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-ink">{al.label}</p>
                  <p className="mt-0.5 text-xs text-muted">{al.detail}</p>
                </div>
              </div>
              <Link
                href={al.href}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-surface px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 dark:border-amber-800 dark:text-amber-200"
              >
                {al.cta}
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          ))}
        </div>
      ) : null}

      {/* KPI Strip (Dashboard KPI cards kept prominent & crystal clear) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Today Revenue</span>
            <span className="grid size-9 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
              <TrendingUp className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-bold tabular-nums text-ink">{formatInr(kpis.today_revenue_paise)}</p>
          <p className="mt-1 text-xs text-muted">
            {formatSignedInrDelta(kpis.today_revenue_paise, kpis.yesterday_revenue_paise)}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Today Orders</span>
            <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent">
              <Receipt className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-bold tabular-nums text-ink">{kpis.today_orders.toLocaleString("en-IN")}</p>
          <p className="mt-1 text-xs text-muted">
            {formatSignedDelta(kpis.today_orders, kpis.yesterday_orders)} · {busyStores} active store{busyStores === 1 ? "" : "s"}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Member Stores</span>
            <span className="grid size-9 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400">
              <Store className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-bold tabular-nums text-ink">
            {totalStores}
            {org.max_outlets > 0 ? <span className="text-sm font-medium text-muted"> / {org.max_outlets}</span> : null}
          </p>
          <p className="mt-1 text-xs text-muted">
            {listedStores} listed · {hiddenStores} hidden · {kpis.locations} location{kpis.locations === 1 ? "" : "s"}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Shoppers Reached</span>
            <span className="grid size-9 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
              <Users className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-bold tabular-nums text-ink">
            {(kpis.registered_guests ?? 0).toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-xs text-muted">Combined customers across all member stores</p>
        </div>
      </div>

      {/* ECharts Analytics Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">7-Day Cross-Store Revenue & Orders</h2>
              <p className="text-xs text-muted">Aggregated live sales across all active member stores</p>
            </div>
            <Link
              href="/organization/reports"
              className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:underline"
            >
              Full reports
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <Chart option={trendOption} height={260} />
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">Performance by Area</h2>
              <p className="text-xs text-muted">7-day revenue share across complexes & floors</p>
            </div>
            <Link
              href="/organization/locations"
              className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:underline"
            >
              Locations
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {(data.area_revenue?.some((r) => r.revenue_paise > 0) || (data.vendors_by_area?.length ?? 0) > 0) ? (
            <Chart option={areaDonutOption} height={260} />
          ) : (
            <div className="grid h-[260px] place-items-center text-center">
              <div>
                <MapPin className="mx-auto h-7 w-7 text-muted/60" />
                <p className="mt-2 text-xs font-medium text-ink">No area activity yet</p>
                <p className="mt-0.5 text-xs text-muted">Add complexes or floors and assign stores to compare zones.</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Store Activity + Quick Actions Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-ink">Member Store Leaderboard</h2>
              <p className="text-xs text-muted">Jump directly into any store console or governance panel</p>
            </div>
            <Link href="/organization/stores" className="text-xs font-semibold text-accent hover:underline">
              View all ({totalStores})
            </Link>
          </div>

          {topStoresToday.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line p-8 text-center">
              <Store className="mx-auto h-7 w-7 text-muted/60" />
              <p className="mt-2 text-sm font-semibold text-ink">No member stores onboarded yet</p>
              <p className="mt-1 text-xs text-muted">Create your first retail member store to activate your organization directory.</p>
              <Link href="/organization/stores" className="mt-4 inline-block">
                <Button variant="primary" size="sm" className="cursor-pointer">
                  Add first store
                </Button>
              </Link>
            </div>
          ) : (
            <div className="divide-y divide-line">
              {topStoresToday.map((st) => (
                <div key={st.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-xs font-bold text-ink">
                      {getInitials(st.name)}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold text-ink">{st.name}</p>
                        {st.listed === false ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted">
                            <EyeOff className="h-2.5 w-2.5" />
                            Hidden
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-xs text-muted">
                        {st.area || st.city || "Unplaced"} · {st.today_orders ?? 0} order{(st.today_orders ?? 0) === 1 ? "" : "s"} today
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="mr-2 text-right">
                      <p className="text-sm font-bold tabular-nums text-ink">{formatInr(st.today_revenue_paise ?? 0)}</p>
                      <p className="text-[11px] text-muted">7d: {formatInr(st.week_revenue_paise ?? 0)}</p>
                    </div>
                    <button
                      type="button"
                      disabled={impersonatingId === st.id}
                      onClick={() => void openMemberConsole(st.id, st.name)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-xs font-semibold text-ink transition hover:border-accent/40 disabled:opacity-60"
                    >
                      <UserCheck className="h-3.5 w-3.5 text-accent" />
                      {impersonatingId === st.id ? "Opening..." : "Console"}
                    </button>
                    <Link
                      href={`/organization/stores?manage=${encodeURIComponent(st.id)}`}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-accent-soft px-2.5 text-xs font-semibold text-accent transition hover:bg-accent hover:text-white"
                    >
                      Manage
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Quick Workspace Shortcuts + Quiet Stores */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h2 className="text-sm font-semibold text-ink">Organization Workspace</h2>
            <p className="mt-0.5 text-xs text-muted">Quick access to every retail hub module</p>
            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              {[
                { href: "/organization/stores", label: "Member stores", icon: Store },
                { href: "/organization/locations", label: "Locations tree", icon: MapPin },
                { href: "/organization/kiosk", label: "Hub kiosk", icon: Tablet },
                { href: "/organization/banners", label: "Promo banners", icon: ImageIcon },
                { href: "/organization/reports", label: "6-Tab reports", icon: BarChart3 },
                { href: "/billing", label: "Billing & plan", icon: CreditCard },
                { href: "/organization/team", label: "HQ team", icon: Users },
                { href: "/settings", label: "Domains & brand", icon: Settings },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-bg/70 px-3 py-2.5 text-xs font-semibold text-ink transition hover:border-accent/40 hover:bg-accent-soft/40"
                >
                  <item.icon className="h-3.5 w-3.5 text-accent" />
                  <span className="truncate">{item.label}</span>
                </Link>
              ))}
            </div>
          </div>

          {quietStores.length > 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-ink">Quiet Stores Today</h2>
                <span className="rounded-full bg-bg px-2 py-0.5 text-[11px] font-semibold text-muted">
                  {quietStores.length}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted">Zero orders recorded so far today</p>
              <div className="mt-3 space-y-2">
                {quietStores.map((st) => (
                  <div key={st.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-ink">{st.name}</span>
                    <span className="shrink-0 text-muted">{st.area || st.city || "Unplaced"}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
