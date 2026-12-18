"use client";

import {
  Button,
  ErrorStateBanner,
  InfoTooltip,
  StatusBadge,
  TimePicker,
  notify,
} from "@selfx/ui";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Mail,
  MessageCircle,
  MessageSquare,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  Tag,
  Wifi,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  formatCouponDiscount,
  formatDateTime,
  MARKETING_VARIABLES,
  MarketingApiError,
  marketingFetch,
  type ChannelStatusMap,
  type ChannelTestConnectionResult,
  type MarketingAutomation,
  type MarketingChannel,
  type MarketingGuardrails,
  type MarketingSettingsResponse,
  type StoreCoupon,
} from "../marketing-api";
import { MarketingNav } from "../marketing-nav";

const DEFAULT_GUARDRAILS: MarketingGuardrails = {
  quiet_hours_enabled: false,
  quiet_hours_start: "21:00",
  quiet_hours_end: "09:00",
  daily_cap_per_customer: 3,
  auto_append_optout: true,
  track_clicks: true,
  attribution_window_days: 7,
};

const AUTOMATION_HELPER: Record<string, string> = {
  welcome_new_customer:
    "Automatically greets shoppers registered at POS or your online store in the last 48 hours.",
  winback_30d:
    "Re-engages past buyers who have not placed an order within your configured inactivity window.",
  post_purchase_thank_you:
    "Sends a thank-you note with reward points and store link after an order is completed or delivered.",
};

export default function MarketingSettingsPage() {
  const [channels, setChannels] = useState<ChannelStatusMap | null>(null);
  const [guardrails, setGuardrails] = useState<MarketingGuardrails>(DEFAULT_GUARDRAILS);
  const [automations, setAutomations] = useState<MarketingAutomation[]>([]);
  const [coupons, setCoupons] = useState<StoreCoupon[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  const [testingChannel, setTestingChannel] = useState<MarketingChannel | null>(null);
  const [savingGuardrails, setSavingGuardrails] = useState(false);
  const [savingAutoKey, setSavingAutoKey] = useState<string | null>(null);
  const [runningAutomations, setRunningAutomations] = useState(false);

  const loadSettings = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const [settingsRes, couponsRes] = await Promise.all([
        marketingFetch<MarketingSettingsResponse>("/api/v1/marketing/settings"),
        marketingFetch<StoreCoupon[]>("/api/v1/coupons").catch(() => ({
          data: [] as StoreCoupon[],
        })),
      ]);

      setChannels(settingsRes.data.channels ?? null);
      if (settingsRes.data.guardrails) {
        setGuardrails({ ...DEFAULT_GUARDRAILS, ...settingsRes.data.guardrails });
      }
      setAutomations(
        Array.isArray(settingsRes.data.automations)
          ? settingsRes.data.automations.map((a) => ({
              ...a,
              is_enabled: Boolean(a.is_enabled),
            }))
          : [],
      );
      setCoupons(Array.isArray(couponsRes.data) ? couponsRes.data : []);
    } catch (err) {
      setLoadError({
        message:
          err instanceof MarketingApiError
            ? err.message
            : "Could not load marketing settings.",
        code: err instanceof MarketingApiError ? err.code : undefined,
        requestId: err instanceof MarketingApiError ? err.requestId : undefined,
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings(false);
  }, [loadSettings]);

  async function handleTestConnection(channel: MarketingChannel) {
    setTestingChannel(channel);
    try {
      const res = await marketingFetch<ChannelTestConnectionResult>(
        "/api/v1/marketing/settings/test-connection",
        {
          method: "POST",
          body: JSON.stringify({ channel }),
        },
      );
      if (res.data.connected) {
        notify.success(res.data.message);
      } else {
        notify.warning(res.data.message);
      }
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError
          ? err.message
          : `Failed to test ${channel} connection.`,
      );
    } finally {
      setTestingChannel(null);
    }
  }

  async function handleSaveGuardrails(e: React.FormEvent) {
    e.preventDefault();
    setSavingGuardrails(true);
    try {
      const res = await marketingFetch<{
        guardrails: MarketingGuardrails;
        channels: ChannelStatusMap;
      }>("/api/v1/marketing/settings", {
        method: "PUT",
        body: JSON.stringify({
          quiet_hours_enabled: guardrails.quiet_hours_enabled,
          quiet_hours_start: guardrails.quiet_hours_start || "21:00",
          quiet_hours_end: guardrails.quiet_hours_end || "09:00",
          daily_cap_per_customer: Math.min(
            50,
            Math.max(1, Number(guardrails.daily_cap_per_customer) || 1),
          ),
          auto_append_optout: guardrails.auto_append_optout,
          track_clicks: guardrails.track_clicks,
          attribution_window_days: Math.min(
            30,
            Math.max(1, Number(guardrails.attribution_window_days) || 7),
          ),
        }),
      });
      if (res.data.guardrails) setGuardrails(res.data.guardrails);
      if (res.data.channels) setChannels(res.data.channels);
      notify.success("Marketing guardrails and attribution settings saved.");
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError
          ? err.message
          : "Failed to save marketing guardrails.",
      );
    } finally {
      setSavingGuardrails(false);
    }
  }

  function updateLocalAutomation(
    triggerKey: string,
    patch: Partial<MarketingAutomation>,
  ) {
    setAutomations((prev) =>
      prev.map((a) => (a.trigger_key === triggerKey ? { ...a, ...patch } : a)),
    );
  }

  async function handleSaveAutomation(auto: MarketingAutomation) {
    if (!auto.message_body.trim()) {
      notify.error("Automation message body cannot be empty.");
      return;
    }
    setSavingAutoKey(auto.trigger_key);
    try {
      const selectedCoupon = coupons.find((c) => c.id === auto.coupon_id);
      const res = await marketingFetch<MarketingAutomation>(
        `/api/v1/marketing/automations/${auto.trigger_key}`,
        {
          method: "PUT",
          body: JSON.stringify({
            is_enabled: Boolean(auto.is_enabled),
            channel: auto.channel,
            delay_hours: Math.min(168, Math.max(0, Number(auto.delay_hours) || 0)),
            inactivity_days: Math.min(
              365,
              Math.max(7, Number(auto.inactivity_days) || 30),
            ),
            coupon_id: auto.coupon_id || null,
            coupon_code: selectedCoupon?.code || auto.coupon_code || null,
            subject: auto.subject || null,
            message_body: auto.message_body,
          }),
        },
      );
      setAutomations((prev) =>
        prev.map((a) =>
          a.trigger_key === auto.trigger_key
            ? { ...res.data, is_enabled: Boolean(res.data.is_enabled) }
            : a,
        ),
      );
      notify.success(`Saved "${auto.name}" lifecycle flow.`);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError
          ? err.message
          : `Failed to save "${auto.name}".`,
      );
    } finally {
      setSavingAutoKey(null);
    }
  }

  async function handleRunAutomationsNow() {
    setRunningAutomations(true);
    try {
      const res = await marketingFetch<{ evaluated: number; sent: number }>(
        "/api/v1/marketing/automations/run",
        { method: "POST" },
      );
      notify.success(
        `Automations run complete: evaluated ${res.data.evaluated} shoppers, sent ${res.data.sent} message${res.data.sent === 1 ? "" : "s"}.`,
      );
      void loadSettings(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError
          ? err.message
          : "Failed to run lifecycle automations.",
      );
    } finally {
      setRunningAutomations(false);
    }
  }

  const channelCards = [
    {
      id: "whatsapp" as const,
      title: "WhatsApp Business",
      description:
        "Powers WhatsApp promotional broadcasts, customer offers, and automated lifecycle messages.",
      icon: MessageCircle,
      iconTone:
        "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400",
      href: "/integrations/whatsapp",
    },
    {
      id: "sms" as const,
      title: "SMS Gateway (TRAI DLT)",
      description:
        "Powers commercial SMS blasts using your TRAI DLT Entity ID, 6-char sender header, and approved template IDs.",
      icon: MessageSquare,
      iconTone:
        "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400",
      href: "/integrations/sms",
    },
    {
      id: "email" as const,
      title: "Email (SMTP / Transactional)",
      description:
        "Powers HTML newsletters, product launches, and automated customer win-back emails.",
      icon: Mail,
      iconTone:
        "bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400",
      href: "/integrations/email",
    },
  ];

  return (
    <div className="space-y-8 pb-12">
      <MarketingNav
        title="Marketing Settings & Automations"
        subtitle="Verify channel readiness, enforce shopper frequency caps & quiet hours, and automate lifecycle journeys."
        actionButton={
          <Button
            variant="secondary"
            size="md"
            onClick={() => void loadSettings(true)}
            disabled={refreshing}
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            <span>Refresh Status</span>
          </Button>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load marketing settings"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadSettings(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* SECTION 1: Connected Messaging Channels */}
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-ink">1. Connected Messaging Channels</h2>
          <p className="text-xs text-muted">
            Campaigns and automations automatically dispatch through your configured store integrations.
          </p>
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          {channelCards.map((card) => {
            const Icon = card.icon;
            const st = channels?.[card.id];
            const ready = Boolean(st?.configured);
            const isTesting = testingChannel === card.id;

            return (
              <div
                key={card.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-6 shadow-2xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className={`grid size-11 place-items-center rounded-xl ${card.iconTone}`}
                    >
                      <Icon className="h-5 w-5" />
                    </span>
                    {loading ? (
                      <StatusBadge status="pending" label="Checking" />
                    ) : ready ? (
                      <StatusBadge status="live" label="Connected" />
                    ) : (
                      <StatusBadge status="needs_setup" label="Not Configured" />
                    )}
                  </div>

                  <h3 className="mt-4 text-base font-bold text-ink">{card.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    {card.description}
                  </p>

                  {ready && st?.sender ? (
                    <div className="mt-3.5 rounded-xl border border-line bg-bg px-3 py-2 text-xs text-muted">
                      Active sender:{" "}
                      <span className="font-mono font-semibold text-ink">{st.sender}</span>
                    </div>
                  ) : null}

                  {!loading && !ready ? (
                    <div className="mt-3.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                      {st?.missing_reason ??
                        "Connect this channel under Integrations to dispatch campaigns."}
                    </div>
                  ) : null}
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleTestConnection(card.id)}
                    disabled={isTesting}
                    className="flex-1"
                  >
                    {isTesting ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wifi className="h-3.5 w-3.5" />
                    )}
                    <span>{isTesting ? "Testing…" : "Test Connection"}</span>
                  </Button>
                  <Link href={card.href} className="flex-1 cursor-pointer">
                    <Button variant="primary" size="sm" className="w-full">
                      <span>{ready ? "Manage" : "Configure"}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 2: Marketing Guardrails & Attribution */}
      <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-accent-soft p-2.5 text-accent">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink">
                2. Marketing Guardrails &amp; Attribution
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Protect customer experience with quiet hours, daily messaging caps, opt-out compliance, and revenue attribution windows.
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSaveGuardrails} className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Quiet Hours Card */}
            <div className="space-y-4 rounded-2xl border border-line bg-bg p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Clock className="h-4 w-4 text-accent" />
                    <h3 className="text-sm font-bold text-ink">Quiet Hours (DND Window)</h3>
                    <InfoTooltip
                      title="Quiet Hours"
                      content="Prevent promotional broadcasts from disturbing customers during late night or early morning hours."
                    />
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    Pause automated promotional outreach between start and end times.
                  </p>
                </div>
                <label className="relative inline-flex cursor-pointer items-center">
                  <input
                    type="checkbox"
                    checked={guardrails.quiet_hours_enabled}
                    onChange={(e) =>
                      setGuardrails((g) => ({ ...g, quiet_hours_enabled: e.target.checked }))
                    }
                    className="peer sr-only"
                  />
                  <span className="h-6 w-11 rounded-full bg-surface-muted transition peer-checked:bg-accent-btn after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow-xs after:transition-all peer-checked:after:translate-x-5" />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-muted">
                    Quiet Hours Start
                  </label>
                  <TimePicker
                    value={guardrails.quiet_hours_start}
                    onChange={(val) =>
                      setGuardrails((g) => ({ ...g, quiet_hours_start: val }))
                    }
                    placeholder="9:00 PM"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-muted">
                    Quiet Hours End
                  </label>
                  <TimePicker
                    value={guardrails.quiet_hours_end}
                    onChange={(val) =>
                      setGuardrails((g) => ({ ...g, quiet_hours_end: val }))
                    }
                    placeholder="9:00 AM"
                  />
                </div>
              </div>
            </div>

            {/* Caps & Attribution Window Card */}
            <div className="space-y-4 rounded-2xl border border-line bg-bg p-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="flex items-center text-xs font-semibold text-ink">
                    Daily Cap Per Customer
                    <InfoTooltip
                      title="Frequency Cap"
                      content="Maximum marketing messages any single shopper can receive per day (1–50). Extra recipients are skipped automatically."
                    />
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={guardrails.daily_cap_per_customer}
                    onChange={(e) =>
                      setGuardrails((g) => ({
                        ...g,
                        daily_cap_per_customer: Number(e.target.value) || 1,
                      }))
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-semibold text-ink focus:border-accent focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-muted">1 to 50 messages / day</p>
                </div>

                <div>
                  <label className="flex items-center text-xs font-semibold text-ink">
                    Attribution Window (Days)
                    <InfoTooltip
                      title="Order Attribution Window"
                      content="Orders placed within this many days of receiving or clicking a campaign count as attributed conversions (1–30 days)."
                    />
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={guardrails.attribution_window_days}
                    onChange={(e) =>
                      setGuardrails((g) => ({
                        ...g,
                        attribution_window_days: Number(e.target.value) || 7,
                      }))
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-semibold text-ink focus:border-accent focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-muted">1 to 30 days post-send</p>
                </div>
              </div>

              <div className="space-y-3 border-t border-line pt-4">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <span className="flex items-center text-xs font-bold text-ink">
                      Auto-append Opt-out Footer
                      <InfoTooltip
                        title="Opt-out Compliance"
                        content="Appends 'Reply STOP to opt out.' to SMS and WhatsApp promotional broadcasts when not already present."
                      />
                    </span>
                    <span className="text-[11px] text-muted">
                      Helps maintain high WhatsApp quality ratings and DLT compliance.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={guardrails.auto_append_optout}
                    onChange={(e) =>
                      setGuardrails((g) => ({ ...g, auto_append_optout: e.target.checked }))
                    }
                    className="h-4 w-4 cursor-pointer accent-accent"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <span className="flex items-center text-xs font-bold text-ink">
                      Track Storefront Link Clicks
                      <InfoTooltip
                        title="Click Tracking"
                        content="Replaces {{store_url}} with a safe, store-owned tracking redirect so CTR and conversion rates appear in Analytics."
                      />
                    </span>
                    <span className="text-[11px] text-muted">
                      Records verified shopper clicks and UTM attribution parameters.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={guardrails.track_clicks}
                    onChange={(e) =>
                      setGuardrails((g) => ({ ...g, track_clicks: e.target.checked }))
                    }
                    className="h-4 w-4 cursor-pointer accent-accent"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="flex justify-end border-t border-line pt-4">
            <Button type="submit" variant="primary" size="md" disabled={savingGuardrails}>
              {savingGuardrails ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              <span>Save Guardrails</span>
            </Button>
          </div>
        </form>
      </section>

      {/* SECTION 3: Automated Lifecycle Flows */}
      <section id="automations" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="rounded-xl bg-accent-soft p-2.5 text-accent">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink">
                3. Automated Lifecycle Flows
              </h2>
              <p className="text-xs text-muted">
                Enable always-on retail journeys with optional coupon incentives. Each customer is deduplicated automatically.
              </p>
            </div>
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={() => void handleRunAutomationsNow()}
            disabled={runningAutomations}
          >
            {runningAutomations ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            <span>{runningAutomations ? "Running Flows…" : "Run Automations Now"}</span>
          </Button>
        </div>

        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-52 animate-pulse rounded-2xl border border-line bg-surface"
              />
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            {automations.map((auto) => {
              const isSaving = savingAutoKey === auto.trigger_key;
              const isWinback = auto.trigger_key === "winback_30d";
              const helper =
                AUTOMATION_HELPER[auto.trigger_key] ||
                "Automated customer retention trigger.";

              return (
                <div
                  key={auto.id}
                  className="rounded-2xl border border-line bg-surface p-6 shadow-2xs"
                >
                  {/* Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                    <div className="flex items-start gap-3">
                      <div className="rounded-xl bg-accent-soft p-2.5 text-accent">
                        <Zap className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-ink">{auto.name}</h3>
                          <StatusBadge
                            status={auto.is_enabled ? "active" : "off"}
                            label={auto.is_enabled ? "Enabled" : "Paused"}
                          />
                        </div>
                        <p className="mt-0.5 text-xs text-muted">{helper}</p>
                        <p className="mt-1 text-[11px] text-faint">
                          {auto.sent_count.toLocaleString("en-IN")} messages sent · Last run:{" "}
                          {formatDateTime(auto.last_run_at)}
                        </p>
                      </div>
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-2.5">
                      <span className="text-xs font-semibold text-muted">
                        {auto.is_enabled ? "Active" : "Disabled"}
                      </span>
                      <span className="relative inline-flex items-center">
                        <input
                          type="checkbox"
                          checked={Boolean(auto.is_enabled)}
                          onChange={(e) =>
                            updateLocalAutomation(auto.trigger_key, {
                              is_enabled: e.target.checked,
                            })
                          }
                          className="peer sr-only"
                        />
                        <span className="h-6 w-11 rounded-full bg-surface-muted transition peer-checked:bg-accent-btn after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow-xs after:transition-all peer-checked:after:translate-x-5" />
                      </span>
                    </label>
                  </div>

                  {/* Controls */}
                  <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                        Channel
                      </label>
                      <select
                        value={auto.channel}
                        onChange={(e) =>
                          updateLocalAutomation(auto.trigger_key, {
                            channel: e.target.value as MarketingChannel,
                          })
                        }
                        className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="whatsapp">WhatsApp</option>
                        <option value="sms">SMS (DLT)</option>
                        <option value="email">Email (SMTP)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                        {isWinback ? "Inactivity Threshold (Days)" : "Send Delay (Hours)"}
                      </label>
                      {isWinback ? (
                        <input
                          type="number"
                          min={7}
                          max={365}
                          value={auto.inactivity_days}
                          onChange={(e) =>
                            updateLocalAutomation(auto.trigger_key, {
                              inactivity_days: Number(e.target.value) || 30,
                            })
                          }
                          className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-semibold text-ink focus:border-accent focus:outline-none"
                        />
                      ) : (
                        <input
                          type="number"
                          min={0}
                          max={168}
                          value={auto.delay_hours}
                          onChange={(e) =>
                            updateLocalAutomation(auto.trigger_key, {
                              delay_hours: Number(e.target.value) || 0,
                            })
                          }
                          className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-semibold text-ink focus:border-accent focus:outline-none"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                        Attach Coupon (Optional)
                      </label>
                      <select
                        value={auto.coupon_id || ""}
                        onChange={(e) => {
                          const id = e.target.value;
                          const matched = coupons.find((c) => c.id === id);
                          updateLocalAutomation(auto.trigger_key, {
                            coupon_id: id || null,
                            coupon_code: matched?.code || null,
                          });
                        }}
                        className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="">— No coupon —</option>
                        {coupons
                          .filter((cp) => cp.status === "active" || cp.id === auto.coupon_id)
                          .map((cp) => (
                            <option key={cp.id} value={cp.id}>
                              {cp.code} · {formatCouponDiscount(cp)}
                              {cp.status !== "active" ? ` (${cp.status})` : ""}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  {auto.channel === "email" ? (
                    <div className="mt-4">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                        Email Subject Line
                      </label>
                      <input
                        type="text"
                        value={auto.subject || ""}
                        onChange={(e) =>
                          updateLocalAutomation(auto.trigger_key, { subject: e.target.value })
                        }
                        placeholder="e.g. Welcome to {{store_name}}!"
                        className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                      />
                    </div>
                  ) : null}

                  <div className="mt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                        Message Template
                      </label>
                      {auto.coupon_code ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-accent/25 bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-accent">
                          <Tag className="h-3 w-3" />
                          {auto.coupon_code}
                        </span>
                      ) : null}
                    </div>
                    <textarea
                      rows={3}
                      value={auto.message_body}
                      onChange={(e) =>
                        updateLocalAutomation(auto.trigger_key, {
                          message_body: e.target.value,
                        })
                      }
                      className="mt-1.5 w-full rounded-xl border border-line bg-bg p-3 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                    />
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-faint">Variables:</span>
                        {MARKETING_VARIABLES.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() =>
                              updateLocalAutomation(auto.trigger_key, {
                                message_body: auto.message_body
                                  ? `${auto.message_body} ${tag}`
                                  : tag,
                              })
                            }
                            className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-muted transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent"
                          >
                            {tag}
                          </button>
                        ))}
                      </div>

                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleSaveAutomation(auto)}
                        disabled={isSaving}
                      >
                        {isSaving ? (
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        <span>{isSaving ? "Saving…" : "Save Flow"}</span>
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
