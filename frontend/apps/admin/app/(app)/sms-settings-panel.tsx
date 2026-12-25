"use client";

import { SettingsToggleRow, notify } from "@selfx/ui";
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Info,
  Radio,
  Save,
  Send,
  Server,
  SlidersHorizontal,
  Smartphone,
  Star,
  Terminal,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { AdminSaveBar, AdminStatTile } from "./admin-ui";

type Provider = Record<string, string | boolean>;

type Settings = {
  sms: {
    provider: string;
    sender_id: string;
    api_key: string;
    dlt_entity_id: string;
    enabled: boolean;
    webhook_url?: string;
  };
  sms_providers: Record<string, Provider>;
  auth_methods: { email_password: boolean; phone_otp: boolean };
  auth?: { firebase_phone_auth_enabled: boolean };
};

type ProviderCardDef = {
  key: string;
  name: string;
  logo: string;
  category: string;
  badge: string;
  blurb: string;
  fields: {
    key: string;
    label: string;
    secret?: boolean;
    required?: boolean;
    placeholder: string;
    helper?: string;
  }[];
};

const CARDS: ProviderCardDef[] = [
  {
    key: "msg91",
    name: "MSG91",
    logo: "/superadmin/brands/msg91.svg",
    category: "India DLT Enterprise",
    badge: "TRAI Compliant",
    blurb: "High-throughput Indian telecommunication gateway (v5 Flow API) with full TRAI DLT compliance for platform OTPs and transactional routes.",
    fields: [
      { key: "auth_key", label: "Auth Key", secret: true, required: true, placeholder: "••••••••••••••••••••••••", helper: "API auth key from MSG91 developer console" },
      { key: "sender_id", label: "Sender ID (Approved Header)", required: true, placeholder: "SELFXR", helper: "6-character registered header approved on DLT portal" },
      { key: "template_id", label: "DLT Template ID", required: true, placeholder: "1207161829402948291", helper: "Template must contain {#var#} or VAR1 placeholder" },
      { key: "dlt_entity_id", label: "Principal Entity ID (PE ID)", placeholder: "1701159283746192837", helper: "19-digit entity registration number from telecom operator" },
    ],
  },
  {
    key: "fast2sms",
    name: "Fast2SMS",
    logo: "/superadmin/brands/fast2sms.svg",
    category: "Indian Fast Gateway",
    badge: "Quick & DLT",
    blurb: "Dual-mode Indian SMS gateway supporting direct OTP dispatch via Quick Route and operator-cleared TRAI DLT template routing.",
    fields: [
      { key: "api_key", label: "API Authorization Key", secret: true, required: true, placeholder: "••••••••••••••••••••••••", helper: "Authorization token from Fast2SMS panel" },
      { key: "route", label: "Route Selection", placeholder: "q (Quick OTP) or dlt (DLT Template)", helper: "Use 'q' for rapid OTP or 'dlt' for registered DLT templates" },
      { key: "sender_id", label: "Sender ID (DLT Header)", placeholder: "FSTSMS", helper: "Optional for Quick Route; required when route is dlt" },
      { key: "template_id", label: "DLT Content Template ID", placeholder: "Required when route is dlt", helper: "Numeric template ID registered on telecom DLT" },
      { key: "dlt_entity_id", label: "Principal Entity ID (PE ID)", placeholder: "Optional for Quick Route", helper: "19-digit TRAI DLT Entity ID (sent on dlt route)" },
    ],
  },
  {
    key: "twilio",
    name: "Twilio SMS",
    logo: "/superadmin/brands/twilio.svg",
    category: "Global Telephony",
    badge: "Tier-1 Carrier",
    blurb: "Enterprise-grade international SMS routing with global carrier deliverability and real-time delivery status across 180+ countries.",
    fields: [
      { key: "account_sid", label: "Account SID", required: true, placeholder: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", helper: "Found on your Twilio console dashboard" },
      { key: "auth_token", label: "Auth Token", secret: true, required: true, placeholder: "••••••••••••••••••••••••••••••••", helper: "Kept encrypted; leave blank to preserve saved secret" },
      { key: "from", label: "Sender Phone Number or Header", required: true, placeholder: "+14155550100 or SELFXR", helper: "E.164 phone number or registered alphanumeric sender ID" },
    ],
  },
  {
    key: "sns",
    name: "Amazon SNS",
    logo: "/superadmin/brands/amazon.svg",
    category: "AWS Cloud Infrastructure",
    badge: "High Throughput",
    blurb: "Scalable cloud messaging via Amazon Simple Notification Service utilizing AWS Signature Version 4 signing and Transactional SMS routing.",
    fields: [
      { key: "access_key", label: "AWS Access Key ID", secret: true, required: true, placeholder: "AKIAIOSFODNN7EXAMPLE", helper: "IAM access key with sns:Publish permissions" },
      { key: "secret", label: "AWS Secret Access Key", secret: true, required: true, placeholder: "••••••••••••••••••••••••••••••••••••••••", helper: "AWS IAM secret key" },
      { key: "region", label: "AWS Region", required: true, placeholder: "ap-south-1", helper: "Target AWS region where your SMS quota is allocated" },
      { key: "sender_id", label: "Sender ID (Alphanumeric)", placeholder: "SELFXR", helper: "Supported in select AWS regions for transactional messages" },
      { key: "dlt_entity_id", label: "DLT Entity ID (India, Optional)", placeholder: "1701159283746192837", helper: "Sent as AWS.MM.SMS.EntityId for TRAI DLT compliance" },
      { key: "template_id", label: "DLT Template ID (India, Optional)", placeholder: "1207161829402948291", helper: "Sent as AWS.MM.SMS.TemplateId for TRAI DLT compliance" },
    ],
  },
  {
    key: "log",
    name: "Log (Dev/Testing)",
    logo: "/superadmin/brands/log.svg",
    category: "Development & Testing",
    badge: "Local Only",
    blurb: "Sandbox SMS dispatcher that masks and writes outgoing verification codes directly to the Laravel application log. Active only in local/testing environments.",
    fields: [],
  },
];

function providerCredentialsReady(card: ProviderCardDef, row: Provider): boolean {
  if (card.key === "log") {
    return true;
  }
  if (card.key === "fast2sms") {
    const hasKey = Boolean(String(row.api_key ?? "").trim());
    const route = String(row.route ?? "q").trim().toLowerCase();
    if (route === "dlt") {
      return hasKey && Boolean(String(row.sender_id ?? "").trim()) && Boolean(String(row.template_id ?? "").trim());
    }
    return hasKey;
  }
  const requiredFields = card.fields.filter((f) => f.required);
  if (requiredFields.length === 0) {
    return true;
  }
  return requiredFields.every((f) => Boolean(String(row[f.key] ?? "").trim()));
}

export function SmsSettingsPanel({
  settings,
  setSettings,
  saveSettings,
  saving,
}: {
  settings: Settings;
  setSettings: (next: Settings) => void;
  saveSettings: (next: Settings, label: string) => Promise<void>;
  saving: boolean;
}) {
  const providers = settings.sms_providers || {};
  const [configModalKey, setConfigModalKey] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [testing, setTesting] = useState(false);
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});

  const enabledCount = CARDS.filter((card) => Boolean(providers[card.key]?.enabled)).length;
  const activeCard = CARDS.find((card) => Boolean(providers[card.key]?.active && providers[card.key]?.enabled));
  const activeModalConfig = CARDS.find((card) => card.key === configModalKey);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setConfigModalKey(null);
      }
    }
    if (configModalKey) {
      window.addEventListener("keydown", handleKeyDown);
      return () => window.removeEventListener("keydown", handleKeyDown);
    }
  }, [configModalKey]);

  function patch(key: string, values: Provider) {
    setSettings({
      ...settings,
      sms_providers: { ...providers, [key]: { ...(providers[key] || {}), ...values } },
    });
  }

  function toggleSecret(fieldKey: string) {
    setShowSecrets((prev) => ({ ...prev, [fieldKey]: !prev[fieldKey] }));
  }

  function setActive(key: string) {
    const next: Record<string, Provider> = {};
    for (const card of CARDS) {
      next[card.key] = {
        ...(providers[card.key] || {}),
        active: card.key === key,
        enabled: card.key === key ? true : Boolean(providers[card.key]?.enabled),
      };
    }
    const chosen = CARDS.find((card) => card.key === key);
    if (!chosen) return;
    const row = next[key];
    setSettings({
      ...settings,
      sms_providers: next,
      sms: {
        ...settings.sms,
        provider: chosen.name,
        enabled: true,
        sender_id: String(row.sender_id ?? settings.sms.sender_id ?? ""),
        dlt_entity_id: String(row.dlt_entity_id ?? settings.sms.dlt_entity_id ?? ""),
        api_key: String(row.auth_key ?? row.api_key ?? row.auth_token ?? ""),
      },
    });
  }

  async function sendTest() {
    if (!phone.trim() || !activeCard) return;
    setTesting(true);
    try {
      const res = await api<{ data?: { status?: string; detail?: string } }>("/api/v1/platform/sms/test", {
        method: "POST",
        body: JSON.stringify({ phone }),
      });
      notify.success(res.data?.detail ?? `Test message accepted by ${activeCard.name}.`);
    } catch (err) {
      const message =
        (err as { error?: { message?: string } })?.error?.message ??
        "Failed to transmit test SMS via active gateway.";
      notify.error(message);
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-6 pb-16">
      {/* Scope & Architecture Callout */}
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-muted/60 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Info className="h-4 w-4" />
          </span>
          <div className="text-xs leading-relaxed text-muted">
            <p className="font-semibold text-ink">Platform Transactional SMS Scope</p>
            <p className="mt-0.5">
              Super Admin SMS powers OTP and transactional SMS between Super Admin and Tenants (onboarding, 2FA, billing &amp; platform alerts), and serves as fallback when a store has not connected its own SMS gateway. For Firebase Phone Auth (Storefront OTP), configure it under Authentication.
            </p>
          </div>
        </div>
        <Link
          href="/general-settings?tab=security"
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
        >
          <span>Authentication Settings</span>
          <ExternalLink className="h-3.5 w-3.5 text-muted" />
        </Link>
      </div>

      {/* Compact status bar & Save action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink">
            {enabledCount} of {CARDS.length} carriers enabled
          </span>
          <span
            className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium ${
              activeCard
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
            }`}
          >
            {activeCard ? `Active SMS: ${activeCard.name}` : "No active SMS gateway"}
          </span>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void saveSettings(settings, "SMS gateway settings")}
          className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? "Saving..." : "Save SMS Settings"}
        </button>
      </div>

      {/* Top Telemetry & Compliance Stat Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <AdminStatTile
          icon={Radio}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Active gateway"
          value={activeCard?.name ?? "None"}
          hint={activeCard ? "Live dispatch ready" : "Select an active carrier below"}
        />
        <AdminStatTile
          icon={Server}
          iconClass="bg-accent-soft text-accent"
          label="Enabled carriers"
          value={`${enabledCount} / ${CARDS.length}`}
          hint={enabledCount > 1 ? "Standby carrier configured" : "Single carrier active"}
        />
        <AdminStatTile
          icon={Globe}
          iconClass="bg-amber-50 text-amber-600"
          label="Telecom compliance"
          value={settings.sms.dlt_entity_id ? "DLT Ready" : "Standard"}
          hint={settings.sms.dlt_entity_id ? `PE ID: ${settings.sms.dlt_entity_id}` : "International / Quick route"}
        />
      </div>

      {/* Gateway Providers Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">Transactional SMS &amp; DLT Carriers</h2>
          <p className="text-xs text-muted">
            Select your default server-side SMS carrier and configure API keys or TRAI DLT parameters. Only one transactional carrier is active at a time.
          </p>
        </div>
        <span className="text-xs text-muted">
          Active Carrier: <strong className="text-ink">{activeCard?.name ?? "None"}</strong>
        </span>
      </div>

      {/* Transactional Provider Cards Grid (MSG91, Fast2SMS, Twilio, Amazon SNS, Log) */}
      <div className="grid gap-4 lg:grid-cols-3">
        {CARDS.map((card) => {
          const row = providers[card.key] ?? {};
          const isEnabled = Boolean(row.enabled);
          const isActive = Boolean(row.active && isEnabled);
          const hasCreds = providerCredentialsReady(card, row);
          const needsSetup = isEnabled && !hasCreds;

          const cardBorder = !isEnabled
            ? "border border-dashed border-line bg-surface"
            : needsSetup
              ? "border-2 border-amber-300/90 bg-surface dark:border-amber-700/80"
              : "border-2 border-emerald-300/90 bg-surface dark:border-emerald-700/80";

          return (
            <div
              key={card.key}
              className={`flex flex-col justify-between rounded-2xl p-4 shadow-2xs transition-all ${cardBorder}`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface p-1.5 shadow-2xs">
                      <img
                        src={card.logo}
                        alt={card.name}
                        className="max-h-7 max-w-full object-contain"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-[14.5px] font-semibold text-ink">{card.name}</h3>
                        {isActive && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                            <Star className="size-2.5 fill-current" /> ACTIVE
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-muted">
                        {card.blurb}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEnabled}
                    onClick={() =>
                      patch(card.key, {
                        enabled: !isEnabled,
                        active: isEnabled ? false : Boolean(row.active),
                      })
                    }
                    aria-label={`Enable ${card.name}`}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                      isEnabled
                        ? "border-accent bg-accent"
                        : "border-line-strong bg-surface-muted"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`inline-block size-4.5 transform rounded-full bg-surface shadow-xs transition-transform ${
                        isEnabled ? "translate-x-5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/70 pt-3">
                <div className="min-w-0">
                  {!isEnabled ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-muted">
                        <span className="size-1.5 rounded-full bg-faint" /> Off
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">Turn on to use this carrier.</p>
                    </>
                  ) : needsSetup ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                        <span className="size-1.5 rounded-full bg-amber-500" /> Needs setup
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">Add required credentials to finish.</p>
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <span className="size-1.5 rounded-full bg-emerald-500" /> {isActive ? "Active" : "Standby"}
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">
                        {isActive ? "Active for Platform ↔ Tenant OTP & fallback." : "Ready — click Set default."}
                      </p>
                    </>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {!isActive && isEnabled && (
                    <button
                      type="button"
                      onClick={() => setActive(card.key)}
                      className="inline-flex h-8.5 cursor-pointer items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink hover:bg-surface-muted"
                    >
                      <Star className="size-3 text-accent" />
                      <span>Default</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfigModalKey(card.key)}
                    className={`inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-[12.5px] font-semibold transition ${
                      needsSetup
                        ? "bg-accent text-accent-ink shadow-2xs hover:opacity-95"
                        : "border border-line bg-surface text-ink hover:bg-surface-muted"
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>{card.fields.length > 0 ? "Set up" : "Details"}</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive SMS Dispatch Simulator & Test Console */}
      <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-[15.5px] font-semibold text-ink">Live gateway test &amp; diagnostics</h3>
            <p className="text-[13px] text-muted">
              Transmit a live test SMS to verify routing, API credentials, sender IDs, and carrier delivery via {activeCard?.name ?? "the active carrier"}.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-muted px-3 py-1 text-[12px] font-medium text-ink">
            <Radio className="h-3.5 w-3.5 text-emerald-500" /> Carrier route: {activeCard?.name ?? "None"}
          </span>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint">
              <Smartphone className="h-4 w-4" />
            </span>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 9876543210 or +91 98765 43210"
              className="h-10 w-full rounded-xl border border-line bg-surface pl-10 pr-3 text-[13.5px] text-ink placeholder:text-faint focus:border-accent focus:outline-hidden"
            />
          </div>

          <button
            type="button"
            disabled={testing || phone.trim() === "" || !activeCard}
            onClick={() => void sendTest()}
            className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {testing ? "Transmitting SMS..." : "Dispatch test SMS"}
          </button>
        </div>

        <div className="mt-3 flex items-center gap-2 text-[12px] text-faint">
          <Terminal className="h-3.5 w-3.5 shrink-0" />
          <span>
            {activeCard
              ? 'Save your carrier changes before testing. Test payload: "Your verification OTP is: 123456. Valid for 10 minutes."'
              : "Enable a transactional SMS carrier above, set it as Default, and save settings before dispatching a test SMS."}
          </span>
        </div>
      </div>

      {/* CONFIGURATION MODAL POPUP */}
      {configModalKey && activeModalConfig && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs transition-opacity animate-in fade-in duration-150"
          onClick={() => setConfigModalKey(null)}
        >
          <div
            className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl transition-all animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-line bg-surface-muted/60 p-5">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-16 shrink-0 items-center justify-center rounded-xl border border-line bg-surface p-2 shadow-2xs">
                  <img
                    src={activeModalConfig.logo}
                    alt={activeModalConfig.name}
                    className="max-h-7 max-w-full object-contain"
                  />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[15.5px] font-semibold text-ink">{activeModalConfig.name} configuration</h3>
                    <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                      {activeModalConfig.badge}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    {activeModalConfig.category} &bull; Manage credentials &amp; DLT headers
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setConfigModalKey(null)}
                className="cursor-pointer rounded-xl p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
                aria-label="Close configuration modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="max-h-[60vh] space-y-4 overflow-y-auto p-5">
              <div className="rounded-xl border border-line bg-surface-muted/60 p-3.5 text-[13px] leading-relaxed text-muted">
                {activeModalConfig.blurb}
              </div>

              <div className="space-y-2.5">
                <SettingsToggleRow
                  compact
                  title={`Enable ${activeModalConfig.name}`}
                  description="Allow this carrier to be selected as the platform SMS gateway."
                  checked={Boolean(providers[activeModalConfig.key]?.enabled)}
                  onChange={(checked) =>
                    patch(activeModalConfig.key, {
                      enabled: checked,
                      active: checked ? Boolean(providers[activeModalConfig.key]?.active) : false,
                    })
                  }
                />
                <SettingsToggleRow
                  compact
                  title="Use as active default gateway"
                  description="Route all Platform ↔ Tenant OTPs and fallback store SMS through this carrier."
                  checked={Boolean(
                    providers[activeModalConfig.key]?.enabled && providers[activeModalConfig.key]?.active,
                  )}
                  onChange={(checked) => {
                    if (checked) {
                      setActive(activeModalConfig.key);
                    } else {
                      patch(activeModalConfig.key, { active: false });
                    }
                  }}
                />
              </div>

              {activeModalConfig.fields.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-surface-muted/50 p-6 text-center">
                  <Terminal className="mx-auto h-8 w-8 text-faint" />
                  <h4 className="mt-2 text-[13.5px] font-semibold text-ink">Zero configuration required</h4>
                  <p className="mx-auto mt-1 max-w-xs text-[12.5px] text-muted">
                    Writes masked verification messages directly to{" "}
                    <code className="rounded bg-surface-muted px-1.5 py-0.5 text-[11.5px] text-ink">
                      storage/logs/laravel.log
                    </code>
                    . Automatically blocked in production environments.
                  </p>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {activeModalConfig.fields.map((field) => {
                    const inputKey = `${activeModalConfig.key}_${field.key}`;
                    const isSecret = Boolean(field.secret);
                    const isVisible = Boolean(showSecrets[inputKey]);
                    const row = providers[activeModalConfig.key] ?? {};

                    return (
                      <div key={field.key} className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[13px] font-medium text-ink">
                            {field.label}
                            {field.required ? <span className="ml-0.5 text-rose-600">*</span> : null}
                          </label>
                          {field.secret && (
                            <button
                              type="button"
                              onClick={() => toggleSecret(inputKey)}
                              className="flex cursor-pointer items-center gap-1 text-[12px] font-medium text-muted transition hover:text-ink"
                            >
                              {isVisible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              <span>{isVisible ? "Mask" : "Reveal"}</span>
                            </button>
                          )}
                        </div>

                        <div className="relative">
                          <input
                            type={isSecret && !isVisible ? "password" : "text"}
                            value={String(row[field.key] ?? "")}
                            placeholder={field.placeholder}
                            onChange={(e) => patch(activeModalConfig.key, { [field.key]: e.target.value })}
                            className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink placeholder:text-faint transition focus:border-accent focus:outline-hidden"
                          />
                        </div>
                        {field.helper && (
                          <p className="text-[12px] leading-tight text-faint">{field.helper}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t border-line bg-surface-muted/50 px-5 py-3.5">
              <span className="text-[12px] text-muted">
                Credentials update locally. Click Save SMS Settings to persist.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfigModalKey(null)}
                  className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <AdminSaveBar
        icon={Smartphone}
        title="SMS & DLT configuration"
        subtitle="Saves active transactional carrier selection, DLT IDs, and API credentials"
        saving={saving}
        onClick={() => void saveSettings(settings, "SMS gateway settings")}
      />
    </div>
  );
}
