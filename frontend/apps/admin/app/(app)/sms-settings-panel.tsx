"use client";

import { notify } from "@selfx/ui";
import {
  Check,
  Eye,
  EyeOff,
  Globe,
  PhoneCall,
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
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { AdminSaveBar, AdminStatTile } from "./admin-ui";
import { MaskedCallingSettingsSection } from "./masked-calling-settings-section";
import {
  sendFirebaseOtp,
  humanizeFirebaseError,
  type FirebaseConfirmationResult,
} from "../lib/firebase-phone";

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
    placeholder: string;
    helper?: string;
  }[];
};

const CARDS: ProviderCardDef[] = [
  {
    key: "twilio",
    name: "Twilio SMS",
    logo: "/superadmin/brands/twilio.svg",
    category: "Global Telephony",
    badge: "Tier-1 Carrier",
    blurb: "Enterprise-grade international SMS routing with global carrier deliverability and real-time delivery status across 180+ countries.",
    fields: [
      { key: "account_sid", label: "Account SID", placeholder: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", helper: "Found on your Twilio console dashboard" },
      { key: "auth_token", label: "Auth Token", secret: true, placeholder: "••••••••••••••••••••••••••••••••", helper: "Kept encrypted; leave blank to preserve saved secret" },
      { key: "from", label: "Sender Phone Number or Header", placeholder: "+14155550100 or SELFXR", helper: "E.164 phone number or registered alphanumeric sender ID" },
    ],
  },
  {
    key: "msg91",
    name: "MSG91",
    logo: "/superadmin/brands/msg91.svg",
    category: "India DLT Enterprise",
    badge: "TRAI Compliant",
    blurb: "High-throughput Indian telecommunication gateway with full TRAI DLT distributed ledger compliance for transactional and OTP routes.",
    fields: [
      { key: "auth_key", label: "Auth Key", secret: true, placeholder: "••••••••••••••••••••••••", helper: "API auth key from MSG91 developer console" },
      { key: "sender_id", label: "Sender ID (Approved Header)", placeholder: "SELFXR", helper: "6-character registered header approved on DLT portal" },
      { key: "template_id", label: "DLT Template ID", placeholder: "1207161829402948291", helper: "Template must contain {#var#} or VAR1 placeholder" },
      { key: "dlt_entity_id", label: "Principal Entity ID (PE ID)", placeholder: "1701159283746192837", helper: "19-digit entity registration number from telecom operator" },
    ],
  },
  {
    key: "fast2sms",
    name: "Fast2SMS",
    logo: "/superadmin/brands/fast2sms.svg",
    category: "Indian Fast Gateway",
    badge: "Quick & DLT",
    blurb: "Dual-mode Indian SMS gateway supporting direct OTP dispatch via Quick Route and operator-cleared DLT template routing.",
    fields: [
      { key: "api_key", label: "API Authorization Key", secret: true, placeholder: "••••••••••••••••••••••••", helper: "Authorization token from Fast2SMS panel" },
      { key: "sender_id", label: "Sender ID (DLT Header)", placeholder: "FSTSMS", helper: "Optional for Quick Route; required for DLT template route" },
      { key: "template_id", label: "DLT Content Template ID", placeholder: "Required when route is dlt", helper: "Numeric template ID registered on telecom DLT" },
      { key: "route", label: "Route Selection", placeholder: "q (Quick OTP) or dlt (DLT Template)", helper: "Use 'q' for rapid OTP or 'dlt' for registered templates" },
    ],
  },
  {
    key: "sns",
    name: "Amazon SNS",
    logo: "/superadmin/brands/amazon.svg",
    category: "AWS Cloud Infrastructure",
    badge: "High Throughput",
    blurb: "Scalable cloud messaging via Amazon Simple Notification Service utilizing AWS Signature Version 4 signing and IAM role credentials.",
    fields: [
      { key: "access_key", label: "AWS Access Key ID", secret: true, placeholder: "AKIAIOSFODNN7EXAMPLE", helper: "IAM access key with sns:Publish permissions" },
      { key: "secret", label: "AWS Secret Access Key", secret: true, placeholder: "••••••••••••••••••••••••••••••••••••••••", helper: "AWS IAM secret key" },
      { key: "region", label: "AWS Region", placeholder: "ap-south-1", helper: "Target AWS region where your SMS quota is allocated" },
      { key: "sender_id", label: "Sender ID (Alphanumeric)", placeholder: "SELFXR", helper: "Supported in select AWS regions for transactional messages" },
    ],
  },
  {
    key: "firebase",
    name: "Firebase Phone Auth",
    logo: "/superadmin/brands/firebase.svg",
    category: "Google Identity",
    badge: "Client-Side SDK",
    blurb: "Customer phone verification handled directly by Google Firebase with built-in invisible reCAPTCHA and global quota management.",
    fields: [
      { key: "api_key", label: "Web API Key", placeholder: "AIzaSy...", helper: "Web API key from Firebase Project Settings" },
      { key: "auth_domain", label: "Auth Domain", placeholder: "your-project.firebaseapp.com", helper: "Authorized domain configured in Firebase Authentication" },
      { key: "project_id", label: "Firebase Project ID", placeholder: "your-project-id", helper: "Google Cloud Project Identifier" },
      { key: "app_id", label: "App ID", placeholder: "1:1234567890:web:abcdef123456", helper: "Unique web application identifier" },
      { key: "messaging_sender_id", label: "Cloud Messaging Sender ID", placeholder: "1234567890", helper: "Sender number used for FCM background push" },
    ],
  },
  {
    key: "log",
    name: "Local Sandbox",
    logo: "/superadmin/brands/log.svg",
    category: "Development & Testing",
    badge: "Zero Cost",
    blurb: "Mock SMS dispatcher that writes outgoing verification codes directly to the Laravel application log. Ideal for staging and local development.",
    fields: [],
  },
];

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
  const [firebaseTestOtp, setFirebaseTestOtp] = useState("");
  const [firebaseTestSent, setFirebaseTestSent] = useState(false);
  const [firebaseConfirming, setFirebaseConfirming] = useState(false);
  const [panelTab, setPanelTab] = useState<"all" | "sms" | "voice">("all");
  const [voiceStatus, setVoiceStatus] = useState<{ enabled: boolean; providerName: string }>({
    enabled: false,
    providerName: "Exotel",
  });
  const handleVoiceStatusChange = useCallback(
    (status: { enabled: boolean; providerName: string }) => {
      setVoiceStatus(status);
    },
    [],
  );
  const testFirebaseConfirmation = useRef<FirebaseConfirmationResult | null>(null);

  const enabledCount = CARDS.filter((card) => providers[card.key]?.enabled).length;
  const activeCard = CARDS.find((card) => providers[card.key]?.active && providers[card.key]?.enabled);
  const activeModalConfig = CARDS.find((card) => card.key === configModalKey);

  // Close modal on Escape key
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
    const chosen = CARDS.find((card) => card.key === key)!;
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
    if (!phone.trim()) return;
    setTesting(true);
    try {
      const res = await api<{ data?: { status?: string; detail?: string } }>("/api/v1/platform/sms/test", {
        method: "POST",
        body: JSON.stringify({ phone }),
      });
      notify.success(res.data?.detail ?? `Test message accepted by ${activeCard?.name ?? "gateway"}.`);
    } catch (err) {
      const message = (err as { error?: { message?: string } })?.error?.message ?? "Failed to transmit test SMS via active gateway.";
      notify.error(message);
    } finally {
      setTesting(false);
    }
  }

  async function dispatchLiveFirebaseTest() {
    const raw = phone.replace(/\D/g, "");
    if (raw.length < 10) {
      notify.error("Please enter a valid 10-digit mobile number.");
      return;
    }
    setTesting(true);
    setFirebaseTestSent(false);
    try {
      const fbConfig = (providers.firebase || {}) as any;
      if (!fbConfig.api_key || !fbConfig.auth_domain || !fbConfig.project_id || !fbConfig.app_id) {
        notify.error("Firebase credentials are incomplete. Please configure Web API Key, Auth Domain, Project ID, and App ID first.");
        return;
      }
      testFirebaseConfirmation.current = await sendFirebaseOtp(
        fbConfig,
        phone,
        "superadmin-recaptcha"
      );
      setFirebaseTestSent(true);
      notify.success(`Live Firebase SMS OTP dispatched to ${phone}! Enter the 6-digit code received on your phone to complete verification.`);
    } catch (err: any) {
      notify.error(humanizeFirebaseError(err));
    } finally {
      setTesting(false);
    }
  }

  async function verifyLiveFirebaseTest() {
    if (!firebaseTestOtp.trim() || !testFirebaseConfirmation.current) return;
    setFirebaseConfirming(true);
    try {
      await testFirebaseConfirmation.current.confirm(firebaseTestOtp.trim());
      notify.success("Phone Auth Verified! The SMS code sent by Google Firebase was successfully verified on this browser.");
      setFirebaseTestSent(false);
      setFirebaseTestOtp("");
    } catch (err: any) {
      notify.error(humanizeFirebaseError(err));
    } finally {
      setFirebaseConfirming(false);
    }
  }

  return (
    <div className="space-y-6 pb-16">
      {/* Compact status bar & Save action (page title is rendered once by parent AdminPageHeader — A9 fix) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink">
            {enabledCount} of {CARDS.length} providers enabled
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
          <button
            type="button"
            onClick={() => setPanelTab((cur) => (cur === "voice" ? "all" : "voice"))}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition cursor-pointer ${
              voiceStatus.enabled
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-line bg-surface text-muted hover:bg-surface-muted"
            }`}
          >
            <PhoneCall className="size-3" />
            <span>
              Masked Calling: {voiceStatus.enabled ? voiceStatus.providerName : "Off"}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-line bg-surface-muted/60 p-0.5 text-xs font-semibold">
            {(
              [
                { id: "all", label: "All" },
                { id: "sms", label: "SMS Gateways" },
                { id: "voice", label: "Masked Calling" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPanelTab(tab.id)}
                className={`rounded-lg px-2.5 py-1.5 transition cursor-pointer ${
                  panelTab === tab.id
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {panelTab !== "voice" ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveSettings(settings, "SMS & Auth settings")}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Saving..." : "Save SMS Settings"}
            </button>
          ) : null}
        </div>
      </div>

      {panelTab !== "voice" ? (
        <>

      {/* Top Telemetry & Compliance Stat Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <AdminStatTile
          icon={Radio}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Active gateway"
          value={activeCard?.name ?? "None"}
          hint={activeCard ? "Live dispatch ready" : "Select an active provider below"}
        />
        <AdminStatTile
          icon={Server}
          iconClass="bg-indigo-50 text-indigo-600"
          label="Enabled providers"
          value={`${enabledCount} / ${CARDS.length}`}
          hint={enabledCount > 1 ? "Hot failover capable" : "Single carrier active"}
        />
        <AdminStatTile
          icon={Globe}
          iconClass="bg-amber-50 text-amber-600"
          label="Telecom compliance"
          value={settings.sms.dlt_entity_id ? "DLT Ready" : "Standard"}
          hint={settings.sms.dlt_entity_id ? `PE ID: ${settings.sms.dlt_entity_id}` : "International / Local route"}
        />
      </div>

      {/* Gateway Providers Header */}
      <div>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Telephony & SMS Providers</h2>
            <p className="text-xs text-slate-500">
              Select your default outbound delivery carrier and supply API keys or DLT parameters. Only one provider serves as the active gateway at any given time.
            </p>
          </div>
          <span className="text-xs text-slate-500">
            Active Carrier: <strong className="text-slate-800">{activeCard?.name ?? "None"}</strong>
          </span>
        </div>
      </div>

      {/* Provider Cards Grid matching Image 6 — preserves all 6 carriers & Firebase → Push Notifications */}
      <div className="grid gap-4 lg:grid-cols-3">
        {CARDS.map((card) => {
          const row = providers[card.key] ?? {};
          const isEnabled = Boolean(row.enabled);
          const isActive = Boolean(row.active && isEnabled);
          const hasCreds =
            card.fields.length === 0 ||
            card.fields.some((f) => Boolean(String(row[f.key] ?? "").trim()));
          const needsSetup = isEnabled && !hasCreds && card.key !== "firebase";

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
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-white p-1.5 shadow-2xs">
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
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      isEnabled ? "bg-emerald-600" : "bg-slate-200 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                        isEnabled ? "translate-x-5.5" : "translate-x-0.5"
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
                        <span className="size-1.5 rounded-full bg-slate-400" /> Off
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">Turn on to use this provider.</p>
                    </>
                  ) : needsSetup ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                        <span className="size-1.5 rounded-full bg-amber-500" /> Needs setup
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">Add credentials to finish.</p>
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <span className="size-1.5 rounded-full bg-emerald-500" /> {isActive ? "Active" : "Standby"}
                      </span>
                      <p className="mt-0.5 truncate text-[11px] text-faint">
                        {isActive ? "Used for customer OTP & alerts." : "Ready — click Set default."}
                      </p>
                    </>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {!isActive && isEnabled && (
                    <button
                      type="button"
                      onClick={() => setActive(card.key)}
                      className="inline-flex h-8.5 items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                    >
                      <Star className="size-3 text-accent" />
                      <span>Default</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (card.key === "firebase") {
                        window.location.href = "/superadmin/push-notifications";
                        return;
                      }
                      setConfigModalKey(card.key);
                    }}
                    className={`inline-flex h-8.5 items-center gap-1.5 rounded-xl px-3 text-[12.5px] font-semibold transition cursor-pointer ${
                      needsSetup
                        ? "bg-accent text-accent-ink shadow-2xs hover:opacity-95"
                        : "border border-line bg-surface text-ink hover:bg-surface-muted"
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>
                      {card.key === "firebase" ? "Firebase" : card.fields.length > 0 ? "Set up" : "Details"}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive SMS Dispatch Simulator & Test Console */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-[15.5px] font-semibold text-slate-900">Live gateway test &amp; diagnostics</h3>
            <p className="text-[13px] text-slate-500">
              Transmit a live test SMS to verify routing, API credentials, sender IDs, and carrier delivery via {activeCard?.name ?? "the active provider"}.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[12px] font-medium text-slate-700">
            <Radio className="h-3.5 w-3.5 text-emerald-500" /> Carrier route: {activeCard?.name ?? "None"}
          </span>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
              <Smartphone className="h-4 w-4" />
            </span>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 9392353177 or +91 98765 43210"
              className="h-10 w-full rounded-xl border border-slate-200 pl-10 pr-3 text-[13.5px] text-slate-900 placeholder:text-slate-400 focus:border-accent focus:outline-hidden"
            />
          </div>

          {activeCard?.key === "firebase" ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={testing}
                onClick={() => void sendTest()}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
              >
                <Server className="h-4 w-4 text-slate-500" />
                {testing ? "Validating..." : "Verify API key"}
              </button>
              <button
                type="button"
                disabled={testing || phone.trim() === ""}
                onClick={() => void dispatchLiveFirebaseTest()}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 text-[13px] font-semibold text-white transition disabled:opacity-50 cursor-pointer shadow-xs"
              >
                <Send className="h-3.5 w-3.5" />
                {testing ? "Dispatching SMS..." : "Dispatch live Firebase SMS"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={testing || phone.trim() === ""}
              onClick={() => void sendTest()}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink transition hover:opacity-95 disabled:opacity-50 cursor-pointer shadow-xs"
            >
              <Send className="h-3.5 w-3.5" />
              {testing ? "Transmitting SMS..." : "Dispatch test SMS"}
            </button>
          )}
        </div>

        {/* SuperAdmin reCAPTCHA Container for Firebase Test */}
        <div id="superadmin-recaptcha" className="my-1.5" />

        {firebaseTestSent && (
          <div className="mt-3 flex items-center gap-2.5 p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl">
            <span className="text-[13px] font-medium text-emerald-900">Enter SMS Code:</span>
            <input
              type="text"
              value={firebaseTestOtp}
              onChange={(e) => setFirebaseTestOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              maxLength={6}
              placeholder="6-digit code"
              className="h-9 w-36 rounded-xl border border-emerald-300 bg-white px-3 font-mono text-[13px] font-semibold text-slate-900 outline-none focus:border-emerald-600"
            />
            <button
              type="button"
              disabled={firebaseConfirming || firebaseTestOtp.length < 6}
              onClick={() => void verifyLiveFirebaseTest()}
              className="inline-flex h-9 items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 text-[13px] font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              {firebaseConfirming ? "Checking..." : "Confirm code"}
            </button>
          </div>
        )}

        <div className="mt-3 flex items-center gap-2 text-[12px] text-slate-400">
          <Terminal className="h-3.5 w-3.5" />
          <span>Test payload uses verified template: &quot;Your verification OTP is: 123456. Valid for 10 minutes.&quot;</span>
        </div>
      </div>
        </>
      ) : null}

      {panelTab !== "sms" ? (
        <MaskedCallingSettingsSection onStatusChange={handleVoiceStatusChange} />
      ) : null}

      {/* CONFIGURATION MODAL POPUP */}
      {configModalKey && activeModalConfig && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs transition-opacity animate-in fade-in duration-150"
          onClick={() => setConfigModalKey(null)}
        >
          <div
            className="relative w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden transition-all animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-slate-100 p-5 bg-slate-50/60">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-16 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white p-2 shadow-2xs">
                  <img
                    src={activeModalConfig.logo}
                    alt={activeModalConfig.name}
                    className="max-h-7 max-w-full object-contain"
                  />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[15.5px] font-semibold text-slate-900">{activeModalConfig.name} configuration</h3>
                    <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[11px] font-semibold text-slate-700 uppercase tracking-wider">
                      {activeModalConfig.badge}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] text-slate-500">
                    {activeModalConfig.category} &bull; Manage credentials &amp; headers
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setConfigModalKey(null)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition cursor-pointer"
                aria-label="Close configuration modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="max-h-[60vh] overflow-y-auto p-5 space-y-4">
              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 text-[13px] leading-relaxed text-slate-600">
                {activeModalConfig.blurb}
              </div>

              {activeModalConfig.fields.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-8 text-center">
                  <Terminal className="mx-auto h-8 w-8 text-slate-400" />
                  <h4 className="mt-2 text-[13.5px] font-semibold text-slate-800">Zero configuration required</h4>
                  <p className="mt-1 text-[12.5px] text-slate-500 max-w-xs mx-auto">
                    The local sandbox writes all outgoing verification codes directly to <code className="bg-slate-200/80 px-1.5 py-0.5 rounded text-[11.5px] text-slate-800">storage/logs/laravel.log</code>. No external API keys needed.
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
                          <label className="text-[13px] font-medium text-slate-700">
                            {field.label}
                          </label>
                          {field.secret && (
                            <button
                              type="button"
                              onClick={() => toggleSecret(inputKey)}
                              className="flex items-center gap-1 text-[12px] font-medium text-slate-500 hover:text-slate-800 transition cursor-pointer"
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
                            className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[13.5px] text-slate-900 placeholder:text-slate-400 focus:border-accent focus:outline-hidden transition"
                          />
                        </div>
                        {field.helper && (
                          <p className="text-[12px] text-slate-400 leading-tight">{field.helper}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/50 px-5 py-3.5">
              <span className="text-[12px] text-slate-500">
                Credentials update automatically. Remember to save settings.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfigModalKey(null)}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 transition cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {panelTab !== "voice" ? (
        <AdminSaveBar
          icon={Smartphone}
          title="SMS & DLT configuration"
          subtitle="Saves active carrier selection, DLT IDs, and API credentials"
          saving={saving}
          onClick={() => void saveSettings(settings, "SMS & Auth settings")}
        />
      ) : null}
    </div>
  );
}
