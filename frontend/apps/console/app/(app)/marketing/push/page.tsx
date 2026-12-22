"use client";

import { Button, ErrorStateBanner, StatusBadge, notify } from "@selfx/ui";
import {
  Bell,
  CheckCircle2,
  Clock,
  Globe,
  Image as ImageIcon,
  Info,
  Link2,
  Loader2,
  RefreshCw,
  Send,
  Smartphone,
  Store,
  Truck,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  formatDateTime,
  MarketingApiError,
  marketingFetch,
} from "../marketing-api";
import { MarketingNav } from "../marketing-nav";

type PushAudience = "customers" | "drivers" | "staff" | "all";

type DeepLinkPreset = "none" | "home" | "offers" | "orders" | "cart" | "custom";

interface PushStatsResponse {
  firebase_ready?: boolean;
  configured?: boolean;
  project_id?: string | null;
  customer_devices?: number;
  customers?: number;
  rider_devices?: number;
  driver_devices?: number;
  drivers?: number;
  riders?: number;
  pos_devices?: number;
  store_devices?: number;
  store_app_devices?: number;
  staff_devices?: number;
  staff?: number;
  total_active_devices?: number;
  total_devices?: number;
  active_devices?: number;
  by_app?: {
    customer?: number;
    customers?: number;
    driver?: number;
    drivers?: number;
    rider?: number;
    riders?: number;
    pos?: number;
    staff?: number;
    store?: number;
  };
}

interface PushCampaignRow {
  id: string;
  title: string;
  body: string;
  audience?: string | null;
  target_audience?: string | null;
  target_topic?: string | null;
  image_url?: string | null;
  deep_link?: string | null;
  target_count?: number;
  sent_count?: number;
  failed_count?: number;
  status?: string;
  sent_at?: string | null;
  created_at?: string | null;
}

interface PushCampaignsEnvelope {
  campaigns?: PushCampaignRow[];
  items?: PushCampaignRow[];
}

const AUDIENCE_OPTIONS: Array<{
  id: PushAudience;
  label: string;
  description: string;
  icon: typeof Users;
}> = [
  {
    id: "customers",
    label: "All Store Customers",
    description: "Shoppers with the Customer App or storefront push enabled",
    icon: Smartphone,
  },
  {
    id: "drivers",
    label: "Delivery Riders",
    description: "Active delivery partners signed into the Driver App",
    icon: Truck,
  },
  {
    id: "staff",
    label: "Store App / Staff",
    description: "Store managers, packers & POS terminals",
    icon: Store,
  },
  {
    id: "all",
    label: "Everyone",
    description: "All registered customer, rider & store app devices",
    icon: Globe,
  },
];

const DEEP_LINK_PRESETS: Array<{
  id: DeepLinkPreset;
  label: string;
  path: string;
}> = [
  { id: "none", label: "None (Open App)", path: "" },
  { id: "home", label: "Home", path: "/" },
  { id: "offers", label: "Offers / Popular", path: "/offers" },
  { id: "orders", label: "Orders", path: "/orders" },
  { id: "cart", label: "Cart", path: "/cart" },
  { id: "custom", label: "Custom Path", path: "" },
];

function audienceLabel(raw?: string | null): string {
  const key = (raw || "all").toLowerCase().trim();
  if (key === "customers" || key === "customer" || key === "all_customers" || key === "promotions") {
    return "All Store Customers";
  }
  if (key === "drivers" || key === "driver" || key === "riders" || key === "rider" || key === "driver_orders") {
    return "Delivery Riders";
  }
  if (key === "staff" || key === "pos" || key === "store" || key === "store_app" || key === "store_staff") {
    return "Store App / Staff";
  }
  if (key === "all" || key === "everyone") {
    return "Everyone";
  }
  return raw || "Everyone";
}

function mapPushStatusBadge(raw?: string | null): { status: string; label: string } {
  const key = (raw || "queued").toLowerCase().trim();
  if (key === "sent" || key === "delivered" || key === "completed") {
    return { status: "delivered", label: "Sent" };
  }
  if (key === "partial") {
    return { status: "partial", label: "Partial" };
  }
  if (key === "queued" || key === "pending" || key === "processing") {
    return { status: "pending", label: "Queued" };
  }
  if (key === "not_configured" || key === "skipped") {
    return { status: "needs_setup", label: "Pending FCM" };
  }
  if (key === "failed") {
    return { status: "failed", label: "Failed" };
  }
  return { status: "draft", label: raw || "Queued" };
}

export default function MarketingPushNotificationsPage() {
  const [stats, setStats] = useState<PushStatsResponse | null>(null);
  const [campaigns, setCampaigns] = useState<PushCampaignRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  // Composer form state
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<PushAudience>("customers");
  const [imageUrl, setImageUrl] = useState("");
  const [deepLinkPreset, setDeepLinkPreset] = useState<DeepLinkPreset>("home");
  const [customDeepLink, setCustomDeepLink] = useState("");
  const [sending, setSending] = useState(false);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const [statsRes, campaignsRes] = await Promise.all([
        marketingFetch<PushStatsResponse>("/api/v1/marketing/push/stats"),
        marketingFetch<PushCampaignRow[] | PushCampaignsEnvelope>("/api/v1/marketing/push/campaigns"),
      ]);
      setStats(statsRes.data ?? null);
      const rawCampaigns = campaignsRes.data;
      if (Array.isArray(rawCampaigns)) {
        setCampaigns(rawCampaigns);
      } else if (rawCampaigns && Array.isArray(rawCampaigns.campaigns)) {
        setCampaigns(rawCampaigns.campaigns);
      } else if (rawCampaigns && Array.isArray(rawCampaigns.items)) {
        setCampaigns(rawCampaigns.items);
      } else {
        setCampaigns([]);
      }
    } catch (err) {
      const msg =
        err instanceof MarketingApiError
          ? err.message
          : "Unable to load push notification device stats and broadcast history.";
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
    void loadData(false);
  }, [loadData]);

  const counts = useMemo(() => {
    const customers = Number(
      stats?.customer_devices ??
        stats?.customers ??
        stats?.by_app?.customer ??
        stats?.by_app?.customers ??
        0,
    );
    const riders = Number(
      stats?.rider_devices ??
        stats?.driver_devices ??
        stats?.riders ??
        stats?.drivers ??
        stats?.by_app?.driver ??
        stats?.by_app?.drivers ??
        stats?.by_app?.rider ??
        stats?.by_app?.riders ??
        0,
    );
    const storeApp = Number(
      stats?.store_app_devices ??
        stats?.pos_devices ??
        stats?.store_devices ??
        stats?.staff_devices ??
        stats?.staff ??
        stats?.by_app?.pos ??
        stats?.by_app?.staff ??
        stats?.by_app?.store ??
        0,
    );
    const total = Number(
      stats?.total_active_devices ??
        stats?.total_devices ??
        stats?.active_devices ??
        customers + riders + storeApp,
    );
    return { customers, riders, storeApp, total };
  }, [stats]);

  const firebaseReady = useMemo(() => {
    if (!stats) return true;
    if (typeof stats.firebase_ready === "boolean") return stats.firebase_ready;
    if (typeof stats.configured === "boolean") return stats.configured;
    return true;
  }, [stats]);

  const resolvedDeepLink = useMemo(() => {
    if (deepLinkPreset === "none") return "";
    if (deepLinkPreset === "custom") return customDeepLink.trim();
    return DEEP_LINK_PRESETS.find((p) => p.id === deepLinkPreset)?.path ?? "";
  }, [deepLinkPreset, customDeepLink]);

  const audienceDeviceCount = useCallback(
    (aud: PushAudience): number => {
      if (aud === "customers") return counts.customers;
      if (aud === "drivers") return counts.riders;
      if (aud === "staff") return counts.storeApp;
      return counts.total;
    },
    [counts],
  );

  async function handleSendBroadcast(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending) return;

    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (!cleanTitle) {
      notify.error("Please enter a notification title.");
      return;
    }
    if (!cleanBody) {
      notify.error("Please enter a notification message.");
      return;
    }

    const trimmedImg = imageUrl.trim();
    if (trimmedImg && !/^https?:\/\//i.test(trimmedImg)) {
      notify.error("Optional image URL must start with http:// or https://");
      return;
    }

    setSending(true);
    try {
      const res = await marketingFetch<PushCampaignRow & { message?: string }>(
        "/api/v1/marketing/push/campaigns",
        {
          method: "POST",
          body: JSON.stringify({
            title: cleanTitle,
            body: cleanBody,
            audience,
            target_audience: audience,
            image_url: trimmedImg || null,
            deep_link: resolvedDeepLink || null,
          }),
        },
      );
      const sentCount = Number(res.data?.sent_count ?? 0);
      const targetCount = Number(res.data?.target_count ?? audienceDeviceCount(audience));
      if (!firebaseReady) {
        notify.success(
          res.data?.message ||
            "Push broadcast saved. Connect Firebase in Super Admin → Push Notifications to dispatch live alerts.",
        );
      } else if (sentCount > 0) {
        notify.success(`Push notification sent to ${sentCount} device${sentCount === 1 ? "" : "s"}.`);
      } else {
        notify.success(
          res.data?.message ||
            `Push broadcast queued for ${targetCount} device${targetCount === 1 ? "" : "s"}.`,
        );
      }
      setTitle("");
      setBody("");
      setImageUrl("");
      setCustomDeepLink("");
      setDeepLinkPreset("home");
      await loadData(true);
    } catch (err) {
      const msg =
        err instanceof MarketingApiError
          ? err.message
          : "Could not send push notification broadcast.";
      notify.error(msg);
    } finally {
      setSending(false);
    }
  }

  const canSend = title.trim().length > 0 && body.trim().length > 0 && !sending;

  return (
    <div className="space-y-6 pb-12">
      <MarketingNav
        title="Push Notifications"
        subtitle="Send instant mobile push alerts to your store customers, delivery riders, and store staff apps."
        actionButton={
          <div className="flex items-center gap-2">
            {!loading && stats ? (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                  firebaseReady
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    firebaseReady ? "bg-emerald-500" : "bg-amber-500"
                  }`}
                />
                {firebaseReady ? "Firebase FCM Connected" : "Firebase Setup Pending"}
              </span>
            ) : null}
            <Button
              variant="secondary"
              size="md"
              onClick={() => void loadData(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
          </div>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load push notifications workspace"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadData(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* Non-blocking Firebase Status Banner */}
      {!loading && stats && !firebaseReady ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3.5 text-[13px] text-amber-900 shadow-2xs dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-0.5 leading-relaxed">
            <p className="font-semibold">Firebase Cloud Messaging is not connected yet</p>
            <p className="text-[12.5px] opacity-90">
              Your platform administrator can upload the Firebase Service Account JSON anytime under{" "}
              <span className="font-semibold">Super Admin &rarr; Push Notifications</span>. Once connected, broadcasts and automatic order updates will deliver immediately to registered devices.
            </p>
          </div>
        </div>
      ) : null}

      {/* 4 Compact KPI Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            label: "Registered Customer Devices",
            value: counts.customers,
            hint: "Customer App & Web Push",
            icon: Smartphone,
            tone: "bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300",
          },
          {
            label: "Delivery Rider Devices",
            value: counts.riders,
            hint: "Driver App live dispatch",
            icon: Truck,
            tone: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
          },
          {
            label: "Store App Devices",
            value: counts.storeApp,
            hint: "POS & Dark Store alerts",
            icon: Store,
            tone: "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300",
          },
          {
            label: "Total Active Devices",
            value: counts.total,
            hint: "All reachable devices",
            icon: Bell,
            tone: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs"
            >
              <div className="min-w-0">
                <p className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">
                  {kpi.label}
                </p>
                <p className="num mt-1.5 text-2xl font-semibold tracking-tight text-ink">
                  {loading ? "—" : kpi.value.toLocaleString("en-IN")}
                </p>
                <p className="mt-0.5 text-[11.5px] text-faint">{kpi.hint}</p>
              </div>
              <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${kpi.tone}`}>
                <Icon className="h-5 w-5" />
              </span>
            </div>
          );
        })}
      </div>

      {/* Broadcast Composer + Live Notification Preview */}
      <div className="grid gap-6 lg:grid-cols-12">
        <form
          onSubmit={(e) => void handleSendBroadcast(e)}
          className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs lg:col-span-8"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-4">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                <Send className="h-4.5 w-4.5" />
              </span>
              <div>
                <h2 className="text-[15.5px] font-semibold text-ink">Compose Push Broadcast</h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Deliver instant promotions, flash sales, or operational updates straight to mobile lock screens.
                </p>
              </div>
            </div>
          </div>

          {/* Target Audience Pills */}
          <div className="space-y-2">
            <span className="block text-[12.5px] font-semibold text-ink">Target Audience</span>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {AUDIENCE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = audience === opt.id;
                const devCount = audienceDeviceCount(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAudience(opt.id)}
                    className={`flex cursor-pointer items-start justify-between gap-2.5 rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-accent bg-accent-soft/50 ring-1 ring-accent/25"
                        : "border-line bg-bg/40 hover:border-accent/40 hover:bg-surface-muted/40"
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${
                          active
                            ? "bg-accent text-accent-ink"
                            : "border border-line bg-surface text-muted"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-ink">{opt.label}</p>
                        <p className="mt-0.5 text-[11px] leading-snug text-muted">
                          {opt.description}
                        </p>
                      </div>
                    </div>
                    <span className="num shrink-0 rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink">
                      {loading ? "…" : devCount.toLocaleString("en-IN")}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Title */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="push-title" className="text-[12.5px] font-semibold text-ink">
                Notification Title <span className="text-rose-500">*</span>
              </label>
              <span className="num font-mono text-[11px] text-faint">{title.length}/120</span>
            </div>
            <input
              id="push-title"
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Fresh Weekend Offers — Flat 20% Off Groceries!"
              className="h-10.5 w-full rounded-xl border border-line bg-bg/50 px-3.5 text-[13.5px] text-ink outline-none transition placeholder:text-faint focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
            />
          </div>

          {/* Message Body */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="push-body" className="text-[12.5px] font-semibold text-ink">
                Message Body <span className="text-rose-500">*</span>
              </label>
              <span className="num font-mono text-[11px] text-faint">{body.length}/500</span>
            </div>
            <textarea
              id="push-body"
              required
              rows={3}
              maxLength={500}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Order fresh produce and essentials delivered in minutes. Use code FRESH20 at checkout."
              className="w-full resize-none rounded-xl border border-line bg-bg/50 p-3.5 text-[13.5px] leading-relaxed text-ink outline-none transition placeholder:text-faint focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
            />
          </div>

          {/* Optional Image URL & Deep Link */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="push-image-url"
                className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink"
              >
                <ImageIcon className="h-3.5 w-3.5 text-muted" />
                <span>Banner Image URL</span>
                <span className="font-normal text-faint">(Optional)</span>
              </label>
              <input
                id="push-image-url"
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://cdn.example.com/offer-banner.jpg"
                className="h-10 w-full rounded-xl border border-line bg-bg/50 px-3 text-[13px] text-ink outline-none transition placeholder:text-faint focus:border-accent focus:bg-surface"
              />
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                <Link2 className="h-3.5 w-3.5 text-muted" />
                <span>Deep Link Destination</span>
                <span className="font-normal text-faint">(Optional)</span>
              </label>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {DEEP_LINK_PRESETS.map((preset) => {
                  const selected = deepLinkPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setDeepLinkPreset(preset.id)}
                      className={`inline-flex h-8 cursor-pointer items-center rounded-lg border px-2.5 text-[11.5px] font-semibold transition ${
                        selected
                          ? "border-accent bg-accent-soft text-accent"
                          : "border-line bg-bg/50 text-muted hover:text-ink"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              {deepLinkPreset === "custom" ? (
                <input
                  type="text"
                  value={customDeepLink}
                  onChange={(e) => setCustomDeepLink(e.target.value)}
                  placeholder="/products/organic-fruits"
                  className="mt-2 h-9.5 w-full rounded-xl border border-line bg-bg/50 px-3 font-mono text-[12.5px] text-ink outline-none focus:border-accent focus:bg-surface"
                />
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-[12px] text-muted">
              Target:{" "}
              <strong className="text-ink">
                {AUDIENCE_OPTIONS.find((o) => o.id === audience)?.label}
              </strong>{" "}
              ({audienceDeviceCount(audience).toLocaleString("en-IN")} active device
              {audienceDeviceCount(audience) === 1 ? "" : "s"})
              {resolvedDeepLink ? (
                <>
                  {" "}
                  &middot; Opens{" "}
                  <code className="rounded bg-bg px-1.5 py-0.5 font-mono text-[11px] text-ink">
                    {resolvedDeepLink}
                  </code>
                </>
              ) : null}
            </p>
            <Button type="submit" variant="primary" size="md" disabled={!canSend}>
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span>{sending ? "Sending..." : "Send Push Notification"}</span>
            </Button>
          </div>
        </form>

        {/* Live Lock-Screen Preview */}
        <aside className="lg:col-span-4">
          <div className="sticky top-6 space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[14px] font-semibold text-ink">Device Preview</h3>
                <p className="text-[11.5px] text-muted">How this alert appears on mobile</p>
              </div>
              <Bell className="h-4 w-4 text-muted" />
            </div>

            <div className="rounded-2xl border border-line bg-bg/70 p-4">
              <div className="rounded-xl border border-line bg-surface p-3.5 shadow-sm">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                    <span className="grid size-5 place-items-center rounded-md bg-accent text-accent-ink">
                      <Bell className="h-3 w-3" />
                    </span>
                    Store Alert
                  </span>
                  <span>now</span>
                </div>
                <p className="mt-2 text-[13px] font-semibold leading-snug text-ink">
                  {title.trim() || "Your push notification title"}
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-muted">
                  {body.trim() ||
                    "Write a crisp message to see how it renders on customer, rider, or store devices."}
                </p>
                {imageUrl.trim() && /^https?:\/\//i.test(imageUrl.trim()) ? (
                  <div className="mt-2.5 overflow-hidden rounded-lg border border-line bg-surface-muted">
                    <img
                      src={imageUrl.trim()}
                      alt="Notification preview"
                      className="h-28 w-full object-cover"
                    />
                  </div>
                ) : null}
                {resolvedDeepLink ? (
                  <div className="mt-2.5 flex items-center gap-1 border-t border-line pt-2 text-[11px] text-accent">
                    <Link2 className="h-3 w-3 shrink-0" />
                    <span className="truncate font-mono">{resolvedDeepLink}</span>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="space-y-2 border-t border-line pt-3 text-[12px] text-muted">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>Tenant-scoped — reaches only your store&apos;s devices</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span>Invalid / uninstalled tokens are cleaned up automatically</span>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Recent Push Broadcasts History Table */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Recent Push Broadcasts</h2>
            <p className="text-[12px] text-muted">
              Delivery history and device reach for push notifications sent from this store.
            </p>
          </div>
          <span className="num rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11.5px] font-semibold text-ink">
            {campaigns.length} {campaigns.length === 1 ? "broadcast" : "broadcasts"}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-5 py-3">Broadcast</th>
                <th className="py-3 pr-4">Audience</th>
                <th className="py-3 pr-4">Sent / Failed</th>
                <th className="py-3 pr-4">Status</th>
                <th className="px-5 py-3 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-muted">
                    Loading broadcast history...
                  </td>
                </tr>
              ) : campaigns.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center text-muted">
                    No push broadcasts sent yet. Compose your first notification above.
                  </td>
                </tr>
              ) : (
                campaigns.map((c) => {
                  const badge = mapPushStatusBadge(c.status);
                  const sent = Number(c.sent_count ?? 0);
                  const failed = Number(c.failed_count ?? 0);
                  const aud = audienceLabel(c.audience ?? c.target_audience ?? c.target_topic);
                  return (
                    <tr key={c.id} className="transition hover:bg-bg/60">
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-ink">{c.title}</p>
                        <p className="mt-0.5 max-w-md truncate text-[12px] text-muted">{c.body}</p>
                        {c.deep_link ? (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-bg px-1.5 py-0.5 font-mono text-[10.5px] text-accent">
                            <Link2 className="h-2.5 w-2.5" />
                            {c.deep_link}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3.5 pr-4">
                        <span className="inline-flex items-center rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11.5px] font-semibold text-ink">
                          {aud}
                        </span>
                      </td>
                      <td className="num py-3.5 pr-4">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                          {sent.toLocaleString("en-IN")} sent
                        </span>
                        <span className="mx-1.5 text-faint">/</span>
                        <span
                          className={
                            failed > 0
                              ? "font-semibold text-rose-600 dark:text-rose-400"
                              : "text-muted"
                          }
                        >
                          {failed.toLocaleString("en-IN")} failed
                        </span>
                      </td>
                      <td className="py-3.5 pr-4">
                        <StatusBadge status={badge.status} label={badge.label} />
                      </td>
                      <td className="num px-5 py-3.5 text-right text-[12px] text-muted">
                        {formatDateTime(c.sent_at ?? c.created_at)}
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
