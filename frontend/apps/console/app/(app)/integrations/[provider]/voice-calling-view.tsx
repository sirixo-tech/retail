"use client";

import { notify } from "@selfx/ui";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Link2,
  Mic,
  Phone,
  PhoneCall,
  Radio,
  Save,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

export type VoiceProviderKey = "exotel" | "knowlarity" | "twilio";

interface VoiceCallingConfig {
  enabled: boolean;
  provider: VoiceProviderKey;
  brand_caller_id: string;
  grace_window_minutes: number;
  record_calls: boolean;
  webhook_token: string;
  webhook_token_configured: boolean;
  exotel: {
    account_sid: string;
    api_key: string;
    api_token: string;
    subdomain: string;
    exophone: string;
  };
  knowlarity: {
    sr_api_key: string;
    auth_token: string;
    sr_number: string;
  };
  twilio: {
    account_sid: string;
    auth_token: string;
    caller_id: string;
  };
}

const DEFAULT_CONFIG: VoiceCallingConfig = {
  enabled: false,
  provider: "exotel",
  brand_caller_id: "Store Delivery Partner",
  grace_window_minutes: 15,
  record_calls: false,
  webhook_token: "",
  webhook_token_configured: false,
  exotel: {
    account_sid: "",
    api_key: "",
    api_token: "",
    subdomain: "api.in.exotel.com",
    exophone: "",
  },
  knowlarity: {
    sr_api_key: "",
    auth_token: "",
    sr_number: "",
  },
  twilio: {
    account_sid: "",
    auth_token: "",
    caller_id: "",
  },
};

type VoiceFieldDef = {
  key: string;
  label: string;
  placeholder: string;
  helper: string;
  secret?: boolean;
};

type VoiceProviderDef = {
  key: VoiceProviderKey;
  name: string;
  badge: string;
  recommended?: boolean;
  subtitle: string;
  fields: VoiceFieldDef[];
};

const VOICE_PROVIDERS: VoiceProviderDef[] = [
  {
    key: "exotel",
    name: "Exotel",
    badge: "India #1 · Recommended",
    recommended: true,
    subtitle:
      "Truecaller Verified Business Caller ID ready. Enterprise Click-to-Call voice masking for retail & hyperlocal deliveries.",
    fields: [
      {
        key: "account_sid",
        label: "Account SID",
        placeholder: "e.g. yourstore1",
        helper: "Exotel Account SID from My Account → API Settings",
      },
      {
        key: "api_key",
        label: "API Key",
        placeholder: "Enter Exotel API key",
        helper: "API Key generated in your Exotel Developer Console",
      },
      {
        key: "api_token",
        label: "API Token",
        secret: true,
        placeholder: "••••••••••••••••••••••••••••••••",
        helper: "Encrypted at rest. Leave unchanged to retain an already saved token.",
      },
      {
        key: "subdomain",
        label: "API Subdomain",
        placeholder: "api.in.exotel.com",
        helper: "Use api.in.exotel.com (Mumbai cluster) or api.exotel.com (Singapore)",
      },
      {
        key: "exophone",
        label: "ExoPhone / Virtual Caller ID",
        placeholder: "e.g. 08047180000 or +918047180000",
        helper: "Virtual DID shown to both customer & delivery partner during bridged calls",
      },
    ],
  },
  {
    key: "knowlarity",
    name: "Knowlarity",
    badge: "India Enterprise",
    subtitle:
      "SuperReceptionist (SR) Click-to-Call bridge and virtual DID pool for high-volume delivery fleets.",
    fields: [
      {
        key: "sr_api_key",
        label: "SR API Key",
        secret: true,
        placeholder: "••••••••••••••••••••••••••••••••",
        helper: "x-api-key header value from Knowlarity SR portal",
      },
      {
        key: "auth_token",
        label: "Auth Token",
        secret: true,
        placeholder: "••••••••••••••••••••••••••••••••",
        helper: "Authorization token for Knowlarity Click-to-Call API",
      },
      {
        key: "sr_number",
        label: "SR Virtual Number",
        placeholder: "e.g. +918045680000",
        helper: "Allocated SuperReceptionist virtual number (Caller ID)",
      },
    ],
  },
  {
    key: "twilio",
    name: "Twilio Voice",
    badge: "Global",
    subtitle:
      "Programmable TwiML Click-to-Call voice bridge with global PSTN reach and optional call recording.",
    fields: [
      {
        key: "account_sid",
        label: "Account SID",
        placeholder: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        helper: "Found on your Twilio Console home dashboard",
      },
      {
        key: "auth_token",
        label: "Auth Token",
        secret: true,
        placeholder: "••••••••••••••••••••••••••••••••",
        helper: "Encrypted at rest. Leave unchanged to retain saved secret.",
      },
      {
        key: "caller_id",
        label: "Caller ID Number",
        placeholder: "+14155550100",
        helper: "Voice-capable Twilio phone number in E.164 format",
      },
    ],
  },
];

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function normalizeVoiceConfig(raw: unknown): VoiceCallingConfig {
  if (!raw || typeof raw !== "object") return DEFAULT_CONFIG;
  const obj = raw as Record<string, any>;
  const src = obj.voice_calling && typeof obj.voice_calling === "object" ? obj.voice_calling : obj;
  const provMap = src.providers && typeof src.providers === "object" ? src.providers : {};
  const rawExotel = { ...(provMap.exotel || {}), ...(src.exotel || {}) };
  const rawKnow = { ...(provMap.knowlarity || {}), ...(src.knowlarity || {}) };
  const rawTwilio = { ...(provMap.twilio || {}), ...(src.twilio || {}) };

  const rawProvider = String(src.provider || "exotel").toLowerCase();
  const provider: VoiceProviderKey =
    rawProvider === "knowlarity" ? "knowlarity" : rawProvider === "twilio" ? "twilio" : "exotel";

  const grace = Number(src.grace_window_minutes ?? src.grace_minutes ?? 15);
  const webhookConfigured = Boolean(
    src.webhook_token_configured || (typeof src.webhook_token === "string" && src.webhook_token.length > 0),
  );

  return {
    enabled: Boolean(src.enabled),
    provider,
    brand_caller_id: String(src.brand_caller_id || DEFAULT_CONFIG.brand_caller_id),
    grace_window_minutes: Number.isFinite(grace) && grace >= 0 ? Math.min(240, Math.round(grace)) : 15,
    record_calls: Boolean(src.record_calls ?? src.recording_enabled ?? false),
    webhook_token:
      typeof src.webhook_token === "string" && src.webhook_token.length > 0
        ? src.webhook_token
        : webhookConfigured
          ? "••••••••"
          : "",
    webhook_token_configured: webhookConfigured,
    exotel: {
      account_sid: String(rawExotel.account_sid ?? ""),
      api_key: String(rawExotel.api_key ?? ""),
      api_token: String(rawExotel.api_token ?? ""),
      subdomain: String(rawExotel.subdomain || "api.in.exotel.com"),
      exophone: String(rawExotel.exophone ?? rawExotel.caller_id ?? rawExotel.virtual_number ?? ""),
    },
    knowlarity: {
      sr_api_key: String(rawKnow.sr_api_key ?? rawKnow.api_key ?? ""),
      auth_token: String(rawKnow.auth_token ?? ""),
      sr_number: String(rawKnow.sr_number ?? rawKnow.virtual_number ?? rawKnow.caller_id ?? ""),
    },
    twilio: {
      account_sid: String(rawTwilio.account_sid ?? ""),
      auth_token: String(rawTwilio.auth_token ?? ""),
      caller_id: String(rawTwilio.caller_id ?? rawTwilio.from ?? rawTwilio.virtual_number ?? ""),
    },
  };
}

export function VoiceCallingIntegrationView() {
  const [config, setConfig] = useState<VoiceCallingConfig>(DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [testCallerPhone, setTestCallerPhone] = useState("");
  const [testCalleePhone, setTestCalleePhone] = useState("");
  const [testingCall, setTestingCall] = useState(false);
  const [origin, setOrigin] = useState("");
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const selectedProvider =
    VOICE_PROVIDERS.find((p) => p.key === config.provider) ?? VOICE_PROVIDERS[0];

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/integrations/voice-calling", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = await res.json().catch(() => null);
        setConfig(normalizeVoiceConfig(body?.data ?? body));
      } else {
        setConfig(DEFAULT_CONFIG);
      }
    } catch {
      setConfig(DEFAULT_CONFIG);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  function updateProviderField(provider: VoiceProviderKey, field: string, value: string) {
    setConfig((prev) => ({
      ...prev,
      [provider]: {
        ...prev[provider],
        [field]: value,
      },
    }));
  }

  function toggleSecret(key: string) {
    setShowSecrets((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const webhookCallbackUrl = `${origin}/api/v1/webhooks/telephony/${config.provider}`;

  function copyWebhookUrl() {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(webhookCallbackUrl);
    setCopiedWebhook(true);
    notify.success("Webhook callback URL copied.");
    setTimeout(() => setCopiedWebhook(false), 1800);
  }

  async function handleSave() {
    setSaving(true);
    try {
      const exotelPayload = {
        account_sid: config.exotel.account_sid.trim(),
        api_key: config.exotel.api_key.trim(),
        api_token: config.exotel.api_token.trim(),
        subdomain: config.exotel.subdomain.trim() || "api.in.exotel.com",
        exophone: config.exotel.exophone.trim(),
        caller_id: config.exotel.exophone.trim(),
      };
      const knowlarityPayload = {
        sr_api_key: config.knowlarity.sr_api_key.trim(),
        auth_token: config.knowlarity.auth_token.trim(),
        sr_number: config.knowlarity.sr_number.trim(),
        virtual_number: config.knowlarity.sr_number.trim(),
      };
      const twilioPayload = {
        account_sid: config.twilio.account_sid.trim(),
        auth_token: config.twilio.auth_token.trim(),
        caller_id: config.twilio.caller_id.trim(),
      };

      const payload: Record<string, unknown> = {
        enabled: config.enabled,
        provider: config.provider,
        brand_caller_id: config.brand_caller_id.trim() || "Store Delivery Partner",
        grace_window_minutes: Math.max(
          0,
          Math.min(240, Number(config.grace_window_minutes) || 0),
        ),
        record_calls: config.record_calls,
        exotel: exotelPayload,
        knowlarity: knowlarityPayload,
        twilio: twilioPayload,
        providers: {
          exotel: exotelPayload,
          knowlarity: knowlarityPayload,
          twilio: twilioPayload,
        },
      };

      const trimmedWebhookToken = config.webhook_token.trim();
      if (trimmedWebhookToken && !trimmedWebhookToken.includes("••")) {
        payload.webhook_token = trimmedWebhookToken;
      }

      const res = await fetch("/api/v1/integrations/voice-calling", {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(
          body?.error?.message || body?.message || "Could not save Masked Delivery Calling settings.",
        );
        return;
      }
      if (body?.data) {
        setConfig(normalizeVoiceConfig(body.data));
      }
      notify.success("Masked & Branded Delivery Calling settings saved.");
    } catch {
      notify.error("Could not save Masked Delivery Calling settings.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestMaskedCall() {
    const caller = testCallerPhone.trim();
    const callee = testCalleePhone.trim();
    if (!caller || !callee) {
      notify.error("Enter both Caller (Driver) and Callee (Customer) test phone numbers.");
      return;
    }
    setTestingCall(true);
    try {
      const res = await fetch("/api/v1/integrations/voice-calling/test", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          provider: config.provider,
          caller_phone: caller,
          callee_phone: callee,
          from_phone: caller,
          to_phone: callee,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(
          body?.error?.message ||
            body?.message ||
            "Failed to initiate test masked call. Verify provider credentials and save first.",
        );
        return;
      }
      notify.success(
        body?.data?.message ||
          body?.data?.detail ||
          `Test masked call initiated via ${selectedProvider.name}. Answer the incoming call from ${config.brand_caller_id || "your virtual number"}.`,
      );
    } catch {
      notify.error("Failed to initiate test masked call.");
    } finally {
      setTestingCall(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-5xl space-y-4">
        <div className="h-12 w-80 animate-pulse rounded-xl bg-surface-muted/70" />
        <div className="h-96 animate-pulse rounded-2xl border border-line bg-surface p-6" />
      </div>
    );
  }

  const activeProviderValues = config[config.provider] as Record<string, string>;
  const webhookSecretVisible = Boolean(showSecrets.webhook_token);

  return (
    <div className="max-w-5xl space-y-6 pb-12">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <Link
            href="/integrations"
            aria-label="Back to Integrations"
            className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
            <PhoneCall className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-ink">Masked &amp; Branded Delivery Calling</h1>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              Connect your store&apos;s Exotel, Knowlarity, or Twilio account to bridge delivery calls through a branded virtual number with zero personal phone exposure.
            </p>
          </div>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
            config.enabled
              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
              : "border-line bg-surface-muted text-muted"
          }`}
        >
          <span
            className={`size-2 rounded-full ${
              config.enabled ? "bg-emerald-500" : "bg-slate-400"
            }`}
          />
          {config.enabled ? `Connected · ${selectedProvider.name}` : "Inactive"}
        </span>
      </div>

      {/* Main Configuration Card */}
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-6">
        {/* Master Enable Switch + Save */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={config.enabled}
              aria-label="Enable Masked Delivery Calling"
              onClick={() => setConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                config.enabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
              }`}
            >
              <span
                className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  config.enabled ? "translate-x-5.5" : "translate-x-0.5"
                }`}
              />
            </button>
            <div>
              <div className="text-[13.5px] font-semibold text-ink">
                Enable Masked Delivery Calling
              </div>
              <p className="text-[12px] text-muted">
                Route driver and shopper calls through your configured cloud telephony bridge.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex h-9.5 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
          >
            <Save className="size-3.5" />
            <span>{saving ? "Saving..." : "Save Voice Settings"}</span>
          </button>
        </div>

        {/* Truecaller Verified Business Caller ID & TRAI CNAP Guide */}
        <div className="flex items-start gap-3 rounded-xl border border-sky-200/80 bg-sky-50/75 px-4 py-3 text-xs text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-100">
          <Info className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" />
          <div className="space-y-0.5 leading-relaxed">
            <p className="font-semibold">
              Truecaller Verified Business Caller ID &amp; TRAI CNAP Guide
            </p>
            <p className="text-sky-900/85 dark:text-sky-200/85">
              Register your virtual number with <strong>Truecaller for Business</strong> (via your telephony provider KYC, typically 2–3 business days) and enable telecom <strong>TRAI CNAP</strong> so customer smartphones display your verified brand name and logo instead of an unrecognized landline.
            </p>
          </div>
        </div>

        {/* Cloud Telephony Provider Selector */}
        <div className="space-y-2.5">
          <div className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
            Cloud Telephony Provider
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {VOICE_PROVIDERS.map((prov) => {
              const isSelected = config.provider === prov.key;
              return (
                <button
                  key={prov.key}
                  type="button"
                  onClick={() => setConfig((prev) => ({ ...prev, provider: prov.key }))}
                  className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition cursor-pointer ${
                    isSelected
                      ? "border-2 border-accent bg-accent-soft/35 shadow-2xs"
                      : "border-line bg-surface hover:bg-surface-muted/55"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-ink">{prov.name}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          prov.recommended
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "bg-surface-muted text-muted"
                        }`}
                      >
                        {isSelected ? <Check className="size-3" /> : null}
                        {prov.badge}
                      </span>
                    </div>
                    <p className="text-[12px] leading-relaxed text-muted">{prov.subtitle}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Policy Controls */}
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              <ShieldCheck className="size-3.5 text-emerald-600" />
              <span>Brand Caller ID Display Name</span>
            </label>
            <input
              type="text"
              value={config.brand_caller_id}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, brand_caller_id: e.target.value }))
              }
              placeholder="e.g. Acme Store Delivery"
              className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent"
            />
            <p className="text-[11.5px] text-muted">
              Shown in customer &amp; rider in-app call prompts and business caller ID onboarding.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
              <Clock className="size-3.5 text-amber-600" />
              <span>Post-Delivery Grace Window (minutes)</span>
            </label>
            <input
              type="number"
              min={0}
              max={240}
              value={config.grace_window_minutes}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  grace_window_minutes: Math.max(0, Math.min(240, Number(e.target.value) || 0)),
                }))
              }
              className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
            />
            <p className="text-[11.5px] text-muted">
              Automatically expires masked call sessions this many minutes after delivery (0–240 min).
            </p>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-line bg-surface-muted/40 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                  <Mic className="size-3.5 text-accent" />
                  <span>Record Calls for Safety/Disputes</span>
                </div>
                <p className="text-[11.5px] text-muted">
                  Store encrypted recording references on order call audit logs for support review.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={config.record_calls}
                aria-label="Record calls for safety and disputes"
                onClick={() =>
                  setConfig((prev) => ({ ...prev, record_calls: !prev.record_calls }))
                }
                className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  config.record_calls ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    config.record_calls ? "translate-x-5.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

        {/* Selected Provider Credentials + Webhook */}
        <div className="space-y-4 rounded-2xl border border-line bg-surface-muted/30 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">
                {selectedProvider.name} API Credentials
              </h2>
              <p className="text-xs text-muted">
                Secrets are encrypted at rest before saving. Leave masked fields unchanged to preserve existing credentials.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-muted">
              <Radio className="size-3 text-emerald-500" />
              <span>Provider: {selectedProvider.name}</span>
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {selectedProvider.fields.map((field) => {
              const secretKey = `voice_${selectedProvider.key}_${field.key}`;
              const isSecret = Boolean(field.secret);
              const isVisible = Boolean(showSecrets[secretKey]);
              return (
                <div key={field.key} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[13px] font-medium text-ink">{field.label}</label>
                    {isSecret ? (
                      <button
                        type="button"
                        onClick={() => toggleSecret(secretKey)}
                        className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] font-medium text-muted hover:text-ink"
                      >
                        {isVisible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                        <span>{isVisible ? "Mask" : "Reveal"}</span>
                      </button>
                    ) : null}
                  </div>
                  <input
                    type={isSecret && !isVisible ? "password" : "text"}
                    value={activeProviderValues[field.key] ?? ""}
                    onChange={(e) =>
                      updateProviderField(selectedProvider.key, field.key, e.target.value)
                    }
                    placeholder={field.placeholder}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent"
                  />
                  <p className="text-[11.5px] text-muted">{field.helper}</p>
                </div>
              );
            })}

            {/* Optional Webhook Verification Token */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                  <KeyRound className="size-3.5 text-muted" />
                  <span>Webhook Verification Token (optional)</span>
                </label>
                <button
                  type="button"
                  onClick={() => toggleSecret("webhook_token")}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] font-medium text-muted hover:text-ink"
                >
                  {webhookSecretVisible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  <span>{webhookSecretVisible ? "Mask" : "Reveal"}</span>
                </button>
              </div>
              <input
                type={webhookSecretVisible ? "text" : "password"}
                value={config.webhook_token}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, webhook_token: e.target.value }))
                }
                placeholder="Shared secret token for webhook callbacks"
                className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent"
              />
              <p className="text-[11.5px] text-muted">
                {config.webhook_token_configured
                  ? "A webhook token is saved. Enter a new value only if you want to rotate it."
                  : "Optional shared token sent by your telephony provider to authenticate status callbacks."}
              </p>
            </div>
          </div>

          {/* Copyable Provider Webhook Callback URL */}
          <div className="space-y-1.5 border-t border-line/70 pt-4">
            <label className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
              <Link2 className="size-3.5 text-muted" />
              <span>Provider Webhook Callback URL</span>
            </label>
            <div className="flex items-center overflow-hidden rounded-xl border border-line bg-surface">
              <code className="min-w-0 flex-1 truncate px-3.5 py-2.5 font-mono text-[12.5px] text-ink">
                {webhookCallbackUrl}
              </code>
              <button
                type="button"
                onClick={copyWebhookUrl}
                className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 border-l border-line bg-surface-muted/45 px-3.5 text-[12px] font-medium text-ink transition hover:bg-surface-muted"
              >
                {copiedWebhook ? (
                  <Check className="size-3.5 text-emerald-600" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                <span>{copiedWebhook ? "Copied" : "Copy"}</span>
              </button>
            </div>
            <p className="text-[11.5px] text-muted">
              Paste this endpoint in your {selectedProvider.name} call status &amp; passthrough webhook settings to record call status logs.
            </p>
          </div>
        </div>
      </section>

      {/* Diagnostic Card: Test Masked Click-to-Call Bridge */}
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
        <div>
          <h2 className="text-[14.5px] font-semibold text-ink">
            Test Masked Click-to-Call Bridge
          </h2>
          <p className="mt-0.5 text-xs text-muted">
            Rings Phone 1 first via your virtual number, then bridges Phone 2 once answered — verifying end-to-end number privacy.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted">
              Phone 1 (Caller / Driver Test Number)
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">
                <Smartphone className="size-4" />
              </span>
              <input
                type="text"
                value={testCallerPhone}
                onChange={(e) => setTestCallerPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted">
              Phone 2 (Callee / Customer Test Number)
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">
                <Phone className="size-4" />
              </span>
              <input
                type="text"
                value={testCalleePhone}
                onChange={(e) => setTestCalleePhone(e.target.value)}
                placeholder="+91 98765 00001"
                className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={testingCall || !testCallerPhone.trim() || !testCalleePhone.trim()}
            onClick={() => void handleTestMaskedCall()}
            className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-[13px] font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PhoneCall className="size-3.5" />
            <span>{testingCall ? "Bridging Call..." : "Send Test Masked Call"}</span>
          </button>
        </div>
      </section>

      {/* Helpful Footer Link */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-3.5 shadow-2xs">
        <p className="text-[12.5px] text-muted">
          Control whether shoppers and riders use masked calling per store on live order tracking.
        </p>
        <Link
          href="/online-store?tab=delivery"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-accent hover:underline"
        >
          <span>Manage store-level delivery call preferences in Online Store → Delivery &amp; Drivers</span>
          <ArrowRight className="size-3.5" />
        </Link>
      </div>
    </div>
  );
}
