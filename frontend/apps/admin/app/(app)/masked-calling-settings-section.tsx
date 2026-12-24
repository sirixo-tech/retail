"use client";

import { notify } from "@selfx/ui";
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  Info,
  Mic,
  Phone,
  PhoneCall,
  Radio,
  Save,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, extractApiError } from "../lib/api";

export type VoiceProviderKey = "exotel" | "knowlarity" | "twilio";

export interface MaskedCallingConfig {
  enabled: boolean;
  provider: VoiceProviderKey;
  brand_caller_id: string;
  grace_window_minutes: number;
  record_calls: boolean;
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

const DEFAULT_CONFIG: MaskedCallingConfig = {
  enabled: false,
  provider: "exotel",
  brand_caller_id: "SelfX Delivery Partner",
  grace_window_minutes: 15,
  record_calls: false,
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
      "Truecaller Verified Business Caller ID ready. Industry standard for Swiggy, Zomato, Blinkit & Zepto click-to-call masking.",
    fields: [
      {
        key: "account_sid",
        label: "Account SID",
        placeholder: "e.g. selfxretail1",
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
        helper: "Encrypted at rest. Leave blank to retain an already saved token.",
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
      "SuperReceptionist (SR) Click-to-Call bridge & virtual DID pool for high-volume Indian retail & quick-commerce fleets.",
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
      "Programmable TwiML Click-to-Call voice bridge with global PSTN reach and optional call recording across 180+ countries.",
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
        helper: "Encrypted at rest. Leave blank to retain saved secret.",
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

function normalizeVoiceConfig(raw: any): MaskedCallingConfig {
  if (!raw || typeof raw !== "object") return DEFAULT_CONFIG;
  const src = raw.voice_calling && typeof raw.voice_calling === "object" ? raw.voice_calling : raw;
  const provMap = src.providers && typeof src.providers === "object" ? src.providers : {};
  const rawExotel = { ...(provMap.exotel || {}), ...(src.exotel || {}) };
  const rawKnow = { ...(provMap.knowlarity || {}), ...(src.knowlarity || {}) };
  const rawTwilio = { ...(provMap.twilio || {}), ...(src.twilio || {}) };

  const rawProvider = String(src.provider || "exotel").toLowerCase();
  const provider: VoiceProviderKey =
    rawProvider === "knowlarity" ? "knowlarity" : rawProvider === "twilio" ? "twilio" : "exotel";

  const grace = Number(src.grace_window_minutes ?? src.grace_minutes ?? 15);

  return {
    enabled: Boolean(src.enabled),
    provider,
    brand_caller_id: String(src.brand_caller_id || DEFAULT_CONFIG.brand_caller_id),
    grace_window_minutes: Number.isFinite(grace) && grace >= 0 ? Math.round(grace) : 15,
    record_calls: Boolean(src.record_calls ?? src.recording_enabled ?? false),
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

export function MaskedCallingSettingsSection({
  onStatusChange,
}: {
  onStatusChange?: (status: { enabled: boolean; providerName: string }) => void;
}) {
  const [config, setConfig] = useState<MaskedCallingConfig>(DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [testCallerPhone, setTestCallerPhone] = useState("");
  const [testCalleePhone, setTestCalleePhone] = useState("");
  const [testingCall, setTestingCall] = useState(false);

  const selectedProvider =
    VOICE_PROVIDERS.find((p) => p.key === config.provider) ?? VOICE_PROVIDERS[0];

  useEffect(() => {
    onStatusChange?.({
      enabled: config.enabled,
      providerName: selectedProvider.name,
    });
  }, [config.enabled, selectedProvider.name, onStatusChange]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void api<{ data?: unknown }>("/api/v1/platform/settings/voice-calling")
      .then((res) => {
        if (!active) return;
        setConfig(normalizeVoiceConfig(res?.data ?? res));
      })
      .catch(() => {
        // Gracefully default if backend endpoint is not yet live
        if (active) setConfig(DEFAULT_CONFIG);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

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

      const payload = {
        enabled: config.enabled,
        provider: config.provider,
        brand_caller_id: config.brand_caller_id.trim() || "SelfX Delivery Partner",
        grace_window_minutes: Math.max(
          0,
          Math.min(240, Number(config.grace_window_minutes) || 15),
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

      const res = await api<{ data?: unknown }>("/api/v1/platform/settings/voice-calling", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      if (res?.data) {
        setConfig(normalizeVoiceConfig(res.data));
      }
      notify.success("Masked & Branded Delivery Calling settings saved.");
    } catch (err) {
      const { message } = extractApiError(
        err,
        "Could not save Masked Delivery Calling settings.",
      );
      notify.error(message);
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
      const res = await api<{ data?: { message?: string; detail?: string; status?: string } }>(
        "/api/v1/platform/settings/voice-calling/test",
        {
          method: "POST",
          body: JSON.stringify({
            provider: config.provider,
            caller_phone: caller,
            callee_phone: callee,
            from_phone: caller,
            to_phone: callee,
          }),
        },
      );
      notify.success(
        res?.data?.message ||
          res?.data?.detail ||
          `Test masked call initiated via ${selectedProvider.name}. Answer the incoming call from ${config.brand_caller_id || "your ExoPhone"}.`,
      );
    } catch (err) {
      const { message } = extractApiError(
        err,
        "Failed to initiate test masked call. Verify provider credentials and save first.",
      );
      notify.error(message);
    } finally {
      setTestingCall(false);
    }
  }

  const activeProviderValues = config[config.provider] as Record<string, string>;

  return (
    <section
      id="masked-delivery-calling"
      className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5"
    >
      {/* Header + Global Enable Switch + Save */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
            <PhoneCall className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">
                Masked &amp; Branded Delivery Calling (Blinkit / Zepto Style)
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  config.enabled
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-line bg-surface-muted text-muted"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    config.enabled ? "bg-emerald-500" : "bg-slate-400"
                  }`}
                />
                {config.enabled ? `Enabled · ${selectedProvider.name}` : "Disabled"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Protect customer &amp; rider personal phone numbers with Click-to-Call bridging via your company virtual number (ExoPhone / DID).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2 rounded-xl border border-line bg-surface-muted/60 px-3 py-1.5">
            <span className="text-xs font-medium text-ink">Enable globally</span>
            <button
              type="button"
              role="switch"
              aria-checked={config.enabled}
              aria-label="Enable Masked Delivery Calling globally"
              onClick={() => setConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                config.enabled ? "bg-emerald-600" : "bg-slate-200 dark:bg-slate-700"
              }`}
            >
              <span
                className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  config.enabled ? "translate-x-5.5" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>

          <button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleSave()}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
          >
            <Save className="size-3.5" />
            <span>{saving ? "Saving..." : "Save Voice Settings"}</span>
          </button>
        </div>
      </div>

      {/* Truecaller Verified Business Caller ID & TRAI CNAP Guide */}
      <div className="flex items-start gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-200">
        <Info className="mt-0.5 size-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
        <div className="space-y-0.5 leading-relaxed">
          <p className="font-semibold">
            Truecaller Verified Business Caller ID &amp; TRAI CNAP Guide
          </p>
          <p className="text-indigo-900/85 dark:text-indigo-200/85">
            Register your Exotel/Knowlarity ExoPhone with <strong>Truecaller for Business</strong> (via Exotel KYC, ~2–3 business days) and enable telecom <strong>TRAI CNAP</strong> so customer smartphones flash your verified brand logo, badge, and display name instead of an unknown landline.
          </p>
        </div>
      </div>

      {/* Provider Selector Cards */}
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-muted">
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
                    ? "border-2 border-accent bg-accent-soft/40 shadow-2xs"
                    : "border-line bg-surface hover:bg-surface-muted/60"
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

      {/* Brand Caller ID + Policy Controls */}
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
            placeholder="e.g. SelfX Delivery Partner"
            className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink placeholder:text-faint focus:border-accent focus:outline-hidden"
          />
          <p className="text-[11.5px] text-muted">
            Shown in customer &amp; rider in-app connecting sheets and Truecaller onboarding.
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
            className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink focus:border-accent focus:outline-hidden"
          />
          <p className="text-[11.5px] text-muted">
            Auto-expires virtual call sessions this many minutes after delivery (default: 15 min).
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
                Store encrypted recording URLs on Console order audit logs (never shared with shoppers).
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
                config.record_calls ? "bg-emerald-600" : "bg-slate-200 dark:bg-slate-700"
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

      {/* Selected Provider Credentials */}
      <div className="rounded-2xl border border-line bg-surface-muted/35 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold text-ink">
              {selectedProvider.name} API Credentials
            </h3>
            <p className="text-xs text-muted">
              Secrets are encrypted at rest before saving. Leave secret fields unchanged to preserve existing credentials.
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
                      className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted hover:text-ink cursor-pointer"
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
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-hidden"
                />
                <p className="text-[11.5px] text-muted">{field.helper}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Send Test Masked Call Diagnostics */}
      <div className="rounded-2xl border border-line bg-surface p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold text-ink">
              Test Masked Click-to-Call Bridge
            </h3>
            <p className="text-xs text-muted">
              Rings Phone 1 first via your virtual ExoPhone/DID, then bridges Phone 2 once answered — verifying zero personal number exposure.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted">
              Phone 1 (Caller / Driver Test Number)
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-faint">
                <Smartphone className="size-4" />
              </span>
              <input
                type="text"
                value={testCallerPhone}
                onChange={(e) => setTestCallerPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-hidden"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[12px] font-medium text-muted">
              Phone 2 (Callee / Customer Test Number)
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-faint">
                <Phone className="size-4" />
              </span>
              <input
                type="text"
                value={testCalleePhone}
                onChange={(e) => setTestCalleePhone(e.target.value)}
                placeholder="+91 98765 00001"
                className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink placeholder:text-faint focus:border-accent focus:outline-hidden"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={testingCall || !testCallerPhone.trim() || !testCalleePhone.trim()}
            onClick={() => void handleTestMaskedCall()}
            className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-[13px] font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
          >
            <PhoneCall className="size-3.5" />
            <span>{testingCall ? "Bridging Call..." : "Send Test Masked Call"}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
