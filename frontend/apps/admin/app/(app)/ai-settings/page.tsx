"use client";

import { ErrorStateBanner, StickySettingsSaveBar, notify } from "@selfx/ui";
import { useEffect, useState } from "react";
import { api, extractApiError } from "../../lib/api";
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  KeyRound,
  RefreshCw,
  ScanText,
  Sliders,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { AnthropicLogo, GeminiLogo, GroqLogo, OpenAiLogo } from "../../lib/brand-logos";

interface AiSettingsResponse {
  ai_enabled?: boolean;
  guest_chat_enabled?: boolean;
  storefront_ai_enabled?: boolean;
  voice_agent_enabled?: boolean;
  support_ai_enabled?: boolean;
  admin_ai_enabled?: boolean;
  active_provider: string;
  is_ready?: boolean;
  gemini_api_key: string;
  openai_api_key: string;
  anthropic_api_key: string;
  groq_api_key: string;
  gemini_model: string;
  openai_model: string;
  anthropic_model: string;
  groq_model: string;
  vision_model?: string;
  image_model?: string;
  credits_per_store?: number;
}

const SECTION_LINKS = [
  { id: "ai-enable", label: "Enable" },
  { id: "ai-provider", label: "Provider" },
  { id: "ai-key", label: "API key" },
  { id: "ai-models", label: "Models" },
  { id: "ai-credits", label: "Credits" },
  { id: "ai-other", label: "Other keys" },
];

export default function AiSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [aiEnabled, setAiEnabled] = useState(true);
  const [guestChatEnabled, setGuestChatEnabled] = useState(true);
  const [storefrontAiEnabled, setStorefrontAiEnabled] = useState(true);
  const [voiceAgentEnabled, setVoiceAgentEnabled] = useState(true);
  const [supportAiEnabled, setSupportAiEnabled] = useState(true);
  const [adminAiEnabled, setAdminAiEnabled] = useState(true);
  const [activeProvider, setActiveProvider] = useState<string>("gemini");

  const [geminiKey, setGeminiKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [groqKey, setGroqKey] = useState("");

  const [geminiModel, setGeminiModel] = useState("gemini-1.5-flash");
  const [openaiModel, setOpenaiModel] = useState("gpt-4o-mini");
  const [anthropicModel, setAnthropicModel] = useState("claude-3-5-sonnet-20241022");
  const [groqModel, setGroqModel] = useState("llama-3.3-70b-versatile");
  const [visionModel, setVisionModel] = useState("gemini-1.5-flash");
  const [imageModel, setImageModel] = useState("imagen-3.0-generate-002");

  const [creditsPerStore, setCreditsPerStore] = useState(200);

  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const [showOtherKeys, setShowOtherKeys] = useState(false);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [activeNav, setActiveNav] = useState("ai-enable");
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");

  function serializeFormState(state: {
    aiEnabled: boolean;
    guestChatEnabled: boolean;
    storefrontAiEnabled: boolean;
    voiceAgentEnabled: boolean;
    supportAiEnabled: boolean;
    adminAiEnabled: boolean;
    activeProvider: string;
    geminiKey: string;
    openaiKey: string;
    anthropicKey: string;
    groqKey: string;
    geminiModel: string;
    openaiModel: string;
    anthropicModel: string;
    groqModel: string;
    visionModel: string;
    imageModel: string;
    creditsPerStore: number;
  }) {
    return JSON.stringify(state);
  }

  async function loadSettings() {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<{ data: AiSettingsResponse }>("/api/v1/platform/ai/settings");
      const d = res.data;
      const next = {
        aiEnabled: d.ai_enabled ?? true,
        guestChatEnabled: d.guest_chat_enabled ?? true,
        storefrontAiEnabled: d.storefront_ai_enabled ?? true,
        voiceAgentEnabled: d.voice_agent_enabled ?? true,
        supportAiEnabled: d.support_ai_enabled ?? true,
        adminAiEnabled: d.admin_ai_enabled ?? true,
        activeProvider: d.active_provider || "gemini",
        geminiKey: d.gemini_api_key || "",
        openaiKey: d.openai_api_key || "",
        anthropicKey: d.anthropic_api_key || "",
        groqKey: d.groq_api_key || "",
        geminiModel: d.gemini_model || "gemini-1.5-flash",
        openaiModel: d.openai_model || "gpt-4o-mini",
        anthropicModel: d.anthropic_model || "claude-3-5-sonnet-20241022",
        groqModel: d.groq_model || "llama-3.3-70b-versatile",
        visionModel: d.vision_model || "gemini-1.5-flash",
        imageModel: d.image_model || "imagen-3.0-generate-002",
        creditsPerStore: d.credits_per_store ?? 200,
      };
      setAiEnabled(next.aiEnabled);
      setGuestChatEnabled(next.guestChatEnabled);
      setStorefrontAiEnabled(next.storefrontAiEnabled);
      setVoiceAgentEnabled(next.voiceAgentEnabled);
      setSupportAiEnabled(next.supportAiEnabled);
      setAdminAiEnabled(next.adminAiEnabled);
      setActiveProvider(next.activeProvider);
      setGeminiKey(next.geminiKey);
      setOpenaiKey(next.openaiKey);
      setAnthropicKey(next.anthropicKey);
      setGroqKey(next.groqKey);
      setGeminiModel(next.geminiModel);
      setOpenaiModel(next.openaiModel);
      setAnthropicModel(next.anthropicModel);
      setGroqModel(next.groqModel);
      setVisionModel(next.visionModel);
      setImageModel(next.imageModel);
      setCreditsPerStore(next.creditsPerStore);
      setIsReady(Boolean(d.is_ready));
      setSavedSnapshot(serializeFormState(next));
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Failed to load AI platform settings."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  const currentSnapshot = serializeFormState({
    aiEnabled,
    guestChatEnabled,
    storefrontAiEnabled,
    voiceAgentEnabled,
    supportAiEnabled,
    adminAiEnabled,
    activeProvider,
    geminiKey,
    openaiKey,
    anthropicKey,
    groqKey,
    geminiModel,
    openaiModel,
    anthropicModel,
    groqModel,
    visionModel,
    imageModel,
    creditsPerStore,
  });
  const isDirty = Boolean(savedSnapshot && currentSnapshot !== savedSnapshot);

  async function handleSave() {
    setSaving(true);
    try {
      await api("/api/v1/platform/ai/settings", {
        method: "PUT",
        body: JSON.stringify({
          ai_enabled: aiEnabled,
          guest_chat_enabled: guestChatEnabled,
          storefront_ai_enabled: storefrontAiEnabled,
          voice_agent_enabled: voiceAgentEnabled,
          support_ai_enabled: supportAiEnabled,
          admin_ai_enabled: adminAiEnabled,
          active_provider: activeProvider,
          gemini_api_key: geminiKey,
          openai_api_key: openaiKey,
          anthropic_api_key: anthropicKey,
          groq_api_key: groqKey,
          gemini_model: geminiModel,
          openai_model: openaiModel,
          anthropic_model: anthropicModel,
          groq_model: groqModel,
          vision_model: visionModel,
          image_model: imageModel,
          credits_per_store: creditsPerStore,
        }),
      });
      notify.success("AI setup and model routing saved.");
      await loadSettings();
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Failed to save AI settings");
    } finally {
      setSaving(false);
    }
  }

  async function testConnection(providerId: string, model: string, keyVal: string) {
    setTestingProvider(providerId);
    try {
      const res = await api<{ data: { success: boolean; message: string; latency_ms: number } }>(
        "/api/v1/platform/ai/test",
        {
          method: "POST",
          body: JSON.stringify({ provider: providerId, api_key: keyVal, model }),
        },
      );
      const latency = res.data.latency_ms ? ` (${res.data.latency_ms}ms)` : "";
      notify.success(`${res.data.message || "Connection verified."}${latency}`);
    } catch (err: any) {
      notify.error(err?.error?.message ?? "Connection handshake failed.");
    } finally {
      setTestingProvider(null);
    }
  }

  const activeKeyVal =
    activeProvider === "gemini"
      ? geminiKey
      : activeProvider === "openai"
        ? openaiKey
        : activeProvider === "anthropic"
          ? anthropicKey
          : groqKey;

  const setActiveKeyVal = (val: string) => {
    if (activeProvider === "gemini") setGeminiKey(val);
    else if (activeProvider === "openai") setOpenaiKey(val);
    else if (activeProvider === "anthropic") setAnthropicKey(val);
    else if (activeProvider === "groq") setGroqKey(val);
  };

  const activeModelVal =
    activeProvider === "gemini"
      ? geminiModel
      : activeProvider === "openai"
        ? openaiModel
        : activeProvider === "anthropic"
          ? anthropicModel
          : groqModel;

  const providerDisplayName =
    activeProvider === "gemini"
      ? "Google Gemini"
      : activeProvider === "openai"
        ? "OpenAI"
        : activeProvider === "anthropic"
          ? "Anthropic (Claude)"
          : "Groq";

  const hasActiveKey = Boolean(activeKeyVal.trim());
  const readyStepsCount = [aiEnabled, Boolean(activeProvider), hasActiveKey].filter(Boolean).length;

  const PROVIDERS = [
    {
      id: "gemini",
      name: "Google Gemini",
      sub: "Recommended for most stores",
      desc: "Customer chat, catalog copy, invoice photo reading, and studio images.",
      logo: <GeminiLogo className="h-5 w-5" />,
      hasKey: Boolean(geminiKey.trim()),
      features: ["Chat & copy", "Photo reading", "Image generation"],
    },
    {
      id: "openai",
      name: "OpenAI",
      sub: "Popular worldwide",
      desc: "ChatGPT for catalog text and GPT Image / DALL-E for product photography.",
      logo: <OpenAiLogo className="h-5 w-5" />,
      hasKey: Boolean(openaiKey.trim()),
      features: ["Chat & copy", "Photo reading", "Image generation"],
    },
    {
      id: "anthropic",
      name: "Anthropic (Claude)",
      sub: "Strong writing quality",
      desc: "Claude models for nuanced product descriptions and attribute extraction.",
      logo: <AnthropicLogo className="h-5 w-5" />,
      hasKey: Boolean(anthropicKey.trim()),
      features: ["Chat & copy", "Photo reading", "Structured JSON"],
    },
    {
      id: "groq",
      name: "Groq",
      sub: "Ultra-fast inference",
      desc: "Low-latency Llama models for rapid bulk product processing and Q&A.",
      logo: <GroqLogo className="h-5 w-5" />,
      hasKey: Boolean(groqKey.trim()),
      features: ["High throughput", "Catalog tagging", "Instant chat"],
    },
  ];

  const jumpTo = (id: string) => {
    setActiveNav(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-20">
      {/* Header (Image 13) */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[#6c47ff] text-white shadow-sm">
            <Bot size={22} />
          </div>
          <div className="space-y-2">
            <div>
              <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">AI setup</h1>
              <p className="mt-0.5 text-[14px] text-muted">
                Turn on smart features for every store: catalog writing, translations, OCR uploads, and customer chat.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[12px] font-semibold ${
                  aiEnabled && isReady
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-line bg-surface text-muted"
                }`}
              >
                <span className={`size-1.5 rounded-full ${aiEnabled ? "bg-emerald-500" : "bg-slate-400"}`} />
                {aiEnabled ? "On" : "Off"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-0.5 text-[12px] font-semibold text-ink">
                <Cpu size={12} className="text-muted" />
                {providerDisplayName}
              </span>
              <span
                className={`inline-flex items-center rounded-full border px-3 py-0.5 text-[12px] font-semibold ${
                  hasActiveKey
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-amber-200 bg-amber-50 text-amber-800"
                }`}
              >
                {hasActiveKey ? "API key connected" : "Needs API key"}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadSettings()}
            disabled={loading}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => void testConnection(activeProvider, activeModelVal, activeKeyVal)}
            disabled={testingProvider === activeProvider || !activeKeyVal}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
          >
            <Zap size={14} className="text-amber-500" />
            <span>Test connection</span>
          </button>
        </div>
      </div>

      {!hasActiveKey && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/75 px-4 py-3 text-[13.5px] font-medium text-amber-900">
          <AlertCircle size={17} className="shrink-0 text-amber-600" />
          <span>Choose a provider and add your API key below to finish AI setup across all stores.</span>
        </div>
      )}

      {loadError && (
        <ErrorStateBanner
          title="Could not load AI platform settings"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadSettings()}
          retrying={loading}
        />
      )}

      {/* Finish AI setup 3-step checklist card (Image 13) */}
      <div className="rounded-2xl border border-amber-200/80 bg-amber-50/35 p-4 space-y-3">
        <div className="flex items-center justify-between text-[13px]">
          <span className="font-semibold text-ink">Finish AI setup</span>
          <span className="font-medium text-muted">{readyStepsCount} of 3 ready</span>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-3">
          {[
            { num: 1, label: "Turn AI on", done: aiEnabled },
            { num: 2, label: "Choose a provider", done: Boolean(activeProvider) },
            { num: 3, label: "Add an API key", done: hasActiveKey },
          ].map((step) => (
            <div
              key={step.num}
              className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2.5"
            >
              {step.done ? (
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
                  <Check size={13} />
                </span>
              ) : (
                <span className="grid size-6 shrink-0 place-items-center rounded-full border border-line bg-bg text-[12px] font-semibold text-muted">
                  {step.num}
                </span>
              )}
              <span className="text-[13px] font-medium text-ink">{step.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Main Content + Right Sticky "ON THIS PAGE" Nav (Image 13) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_200px] items-start">
        <div className="space-y-5">
          {/* 1. Turn features on or off */}
          <section id="ai-enable" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                <Sliders size={16} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Turn features on or off</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  When off, no store can use AI uploads, translations, or customer chat — even if a key is saved.
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/45 px-4 py-3.5">
                <div>
                  <p className="text-[14px] font-semibold text-ink">Enable AI for all retail stores</p>
                  <p className="mt-0.5 text-[13px] text-muted">
                    Allows stores to generate copy, translate catalogs, and extract invoices with AI.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={aiEnabled}
                  onClick={() => setAiEnabled((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    aiEnabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform ${
                      aiEnabled ? "translate-x-5.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/45 px-4 py-3.5">
                <div>
                  <p className="text-[14px] font-semibold text-ink">Enable guest AI chat (master switch)</p>
                  <p className="mt-0.5 text-[13px] text-muted">
                    Allows shoppers to ask product questions on public storefronts when enabled by the store.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={guestChatEnabled}
                  onClick={() => setGuestChatEnabled((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    guestChatEnabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform ${
                      guestChatEnabled ? "translate-x-5.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {[
                {
                  label: "Storefront Shopping Assistant",
                  desc: "Floating shopper concierge with product recommendations and cart actions.",
                  checked: storefrontAiEnabled,
                  toggle: () => setStorefrontAiEnabled((v) => !v),
                },
                {
                  label: "Storefront Top Voice AI Agent",
                  desc: "Hands-free dark frosted voice bar on public online stores & search mic.",
                  checked: voiceAgentEnabled,
                  toggle: () => setVoiceAgentEnabled((v) => !v),
                },
                {
                  label: "3-Tier Support AI Copilot",
                  desc: "Instant shopper AI support + Reply/Summarize/Triage copilots for Store & Super Admin.",
                  checked: supportAiEnabled,
                  toggle: () => setSupportAiEnabled((v) => !v),
                },
                {
                  label: "Super Admin Platform AI Copilot",
                  desc: "Floating telemetry & operations assistant in Super Admin console.",
                  checked: adminAiEnabled,
                  toggle: () => setAdminAiEnabled((v) => !v),
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/45 px-4 py-3.5"
                >
                  <div>
                    <p className="text-[14px] font-semibold text-ink">{item.label}</p>
                    <p className="mt-0.5 text-[13px] text-muted">{item.desc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.checked}
                    onClick={item.toggle}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      item.checked ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform ${
                        item.checked ? "translate-x-5.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* 2. Choose your AI service */}
          <section id="ai-provider" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                <Cpu size={16} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Choose your AI service</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  Pick which cloud AI company provides the intelligence. Only one is active at a time.
                </p>
              </div>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-2">
              {PROVIDERS.map((prov) => {
                const selected = activeProvider === prov.id;
                return (
                  <button
                    key={prov.id}
                    type="button"
                    onClick={() => setActiveProvider(prov.id)}
                    className={`flex cursor-pointer flex-col justify-between rounded-2xl border p-4 text-left transition ${
                      selected
                        ? "border-accent bg-accent-soft/45 ring-1 ring-accent/25"
                        : "border-line bg-surface hover:border-slate-300"
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`size-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                              selected ? "border-accent" : "border-slate-300"
                            }`}
                          >
                            {selected ? <span className="size-2 rounded-full bg-accent" /> : null}
                          </span>
                          <span className="shrink-0">{prov.logo}</span>
                          <div>
                            <p className="text-[14px] font-semibold text-ink leading-tight">{prov.name}</p>
                            <p className="text-[11.5px] font-medium text-accent mt-0.5">{prov.sub}</p>
                          </div>
                        </div>
                      </div>
                      <p className="text-[13px] leading-relaxed text-muted">{prov.desc}</p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {prov.features.map((feat) => (
                          <span
                            key={feat}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700"
                          >
                            <Check size={10} />
                            {feat}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="mt-3.5 border-t border-line/70 pt-2.5 text-[12px] font-semibold">
                      {prov.hasKey ? (
                        <span className="text-emerald-700">✓ API key saved</span>
                      ) : (
                        <span className="text-amber-700">○ Needs API key</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Connect your account (API key) */}
          <section id="ai-key" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                <KeyRound size={16} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">
                  Connect your account — {providerDisplayName}
                </h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  This platform does not mark up usage. You pay {providerDisplayName} directly at their standard rates.
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <label className="block space-y-1.5">
                <span className="text-[13.5px] font-semibold text-ink">API key</span>
                <div className="relative flex items-center">
                  <input
                    type={showKey[activeProvider] ? "text" : "password"}
                    value={activeKeyVal}
                    onChange={(e) => setActiveKeyVal(e.target.value)}
                    placeholder={`Paste your secret key from ${providerDisplayName}`}
                    className="h-11 w-full rounded-xl border border-line bg-surface pl-3.5 pr-11 font-mono text-[13.5px] text-ink outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => ({ ...prev, [activeProvider]: !prev[activeProvider] }))}
                    className="absolute right-3 cursor-pointer text-muted hover:text-ink"
                  >
                    {showKey[activeProvider] ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 px-4 py-3">
                <p className="text-[12.5px] text-muted">
                  Sends a lightweight test request to verify key permissions.
                </p>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void testConnection(activeProvider, activeModelVal, activeKeyVal)}
                    disabled={testingProvider === activeProvider || !activeKeyVal}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
                  >
                    {testingProvider === activeProvider ? (
                      <RefreshCw size={13} className="animate-spin" />
                    ) : (
                      <Zap size={13} className="text-amber-500" />
                    )}
                    <span>Test connection</span>
                  </button>
                  <a
                    href={
                      activeProvider === "gemini"
                        ? "https://aistudio.google.com/app/apikey"
                        : activeProvider === "openai"
                          ? "https://platform.openai.com/api-keys"
                          : activeProvider === "anthropic"
                            ? "https://console.anthropic.com/settings/keys"
                            : "https://console.groq.com/keys"
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent hover:underline"
                  >
                    <span>Create key</span>
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>
            </div>
          </section>

          {/* 4. Models (Image 13) */}
          <section id="ai-models" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                <ScanText size={16} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Models</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  Choose which models power writing, OCR photo reading, and studio product artwork.
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Currently active</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-line bg-bg/50 px-3.5 py-3">
                  <p className="flex items-center gap-1.5 text-[12px] text-muted">
                    <FileText size={12} />
                    <span>Writing &amp; chat</span>
                  </p>
                  <p className="mt-1 truncate font-mono text-[13px] font-semibold text-ink">{activeModelVal}</p>
                </div>
                <div className="rounded-xl border border-line bg-bg/50 px-3.5 py-3">
                  <p className="flex items-center gap-1.5 text-[12px] text-muted">
                    <ScanText size={12} />
                    <span>Reading invoices</span>
                  </p>
                  <p className="mt-1 truncate font-mono text-[13px] font-semibold text-ink">{visionModel}</p>
                </div>
                <div className="rounded-xl border border-line bg-bg/50 px-3.5 py-3">
                  <p className="flex items-center gap-1.5 text-[12px] text-muted">
                    <ImageIcon size={12} />
                    <span>Creating artwork</span>
                  </p>
                  <p className="mt-1 truncate font-mono text-[13px] font-semibold text-ink">{imageModel}</p>
                </div>
              </div>

              <div className="grid gap-3 pt-2 sm:grid-cols-3">
                <label className="space-y-1.5 block">
                  <span className="text-[13px] font-semibold text-ink">Writing &amp; chat</span>
                  {activeProvider === "gemini" && (
                    <select
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                    >
                      <option value="gemini-1.5-flash">gemini-1.5-flash</option>
                      <option value="gemini-2.0-flash">gemini-2.0-flash</option>
                      <option value="gemini-1.5-pro">gemini-1.5-pro</option>
                    </select>
                  )}
                  {activeProvider === "openai" && (
                    <select
                      value={openaiModel}
                      onChange={(e) => setOpenaiModel(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                    >
                      <option value="gpt-4o-mini">gpt-4o-mini</option>
                      <option value="gpt-4o">gpt-4o</option>
                    </select>
                  )}
                  {activeProvider === "anthropic" && (
                    <select
                      value={anthropicModel}
                      onChange={(e) => setAnthropicModel(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                    >
                      <option value="claude-3-5-sonnet-20241022">claude-3-5-sonnet</option>
                      <option value="claude-3-5-haiku-20241022">claude-3-5-haiku</option>
                    </select>
                  )}
                  {activeProvider === "groq" && (
                    <select
                      value={groqModel}
                      onChange={(e) => setGroqModel(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                    >
                      <option value="llama-3.3-70b-versatile">llama-3.3-70b-versatile</option>
                      <option value="mixtral-8x7b-32768">mixtral-8x7b-32768</option>
                    </select>
                  )}
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-[13px] font-semibold text-ink">Reading photos</span>
                  <select
                    value={visionModel}
                    onChange={(e) => setVisionModel(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  >
                    <option value="gemini-1.5-flash">gemini-1.5-flash</option>
                    <option value="gemini-2.0-flash">gemini-2.0-flash</option>
                    <option value="gpt-4o">gpt-4o (Vision)</option>
                  </select>
                </label>

                <label className="space-y-1.5 block">
                  <span className="text-[13px] font-semibold text-ink">Creating images</span>
                  <select
                    value={imageModel}
                    onChange={(e) => setImageModel(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  >
                    <option value="imagen-3.0-generate-002">Google Imagen 3</option>
                    <option value="dall-e-3">OpenAI DALL-E 3</option>
                  </select>
                </label>
              </div>
            </div>
          </section>

          {/* 5. Credit limits */}
          <section id="ai-credits" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                <Cpu size={16} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Credit limits</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  Monthly credit allowance per store before pausing optional AI actions. Set 0 for unlimited.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 px-4 py-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[14px] font-semibold text-ink">Monthly allowance per store</p>
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      creditsPerStore === 0
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : "bg-surface-muted text-muted"
                    }`}
                  >
                    {creditsPerStore === 0 ? "0 = Unlimited" : `${creditsPerStore.toLocaleString("en-IN")} / mo`}
                  </span>
                </div>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Enter <strong className="font-semibold text-ink">0 = Unlimited</strong> (no monthly store cap), or manage per-tier allowances inside{" "}
                  <Link href="/plans" className="font-semibold text-accent hover:underline">
                    Subscription Plans
                  </Link>
                  .
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={creditsPerStore}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    setCreditsPerStore(Number.isFinite(parsed) && parsed >= 0 ? parsed : 0);
                  }}
                  className="h-10 w-28 rounded-xl border border-line bg-surface px-3 text-center font-mono text-[14px] font-semibold text-ink outline-none focus:border-accent"
                />
                <span className="text-[13px] text-muted">
                  {creditsPerStore === 0 ? "unlimited" : "credits"}
                </span>
              </div>
            </div>
          </section>

          {/* 6. Other provider keys */}
          <section id="ai-other" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
            <button
              type="button"
              onClick={() => setShowOtherKeys((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 text-left"
            >
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                  <KeyRound size={16} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">Other provider keys</h2>
                  <p className="mt-0.5 text-[13px] text-muted">
                    Store standby keys so you can switch providers immediately without re-entering credentials.
                  </p>
                </div>
              </div>
              <span className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-bg px-3 text-[12px] font-semibold text-ink">
                {showOtherKeys ? "Hide keys" : "Show keys"}
                {showOtherKeys ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </span>
            </button>

            {showOtherKeys && (
              <div className="mt-4 space-y-3 border-t border-line pt-4">
                {activeProvider !== "gemini" && (
                  <label className="block space-y-1.5">
                    <span className="text-[13px] font-semibold text-ink">Google Gemini API key</span>
                    <input
                      type={showKey["gemini"] ? "text" : "password"}
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      placeholder="AIzaSy..."
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                )}
                {activeProvider !== "openai" && (
                  <label className="block space-y-1.5">
                    <span className="text-[13px] font-semibold text-ink">OpenAI API key</span>
                    <input
                      type={showKey["openai"] ? "text" : "password"}
                      value={openaiKey}
                      onChange={(e) => setOpenaiKey(e.target.value)}
                      placeholder="sk-..."
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                )}
                {activeProvider !== "anthropic" && (
                  <label className="block space-y-1.5">
                    <span className="text-[13px] font-semibold text-ink">Anthropic Claude API key</span>
                    <input
                      type={showKey["anthropic"] ? "text" : "password"}
                      value={anthropicKey}
                      onChange={(e) => setAnthropicKey(e.target.value)}
                      placeholder="sk-ant-..."
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                )}
                {activeProvider !== "groq" && (
                  <label className="block space-y-1.5">
                    <span className="text-[13px] font-semibold text-ink">Groq API key</span>
                    <input
                      type={showKey["groq"] ? "text" : "password"}
                      value={groqKey}
                      onChange={(e) => setGroqKey(e.target.value)}
                      placeholder="gsk_..."
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right Sticky "ON THIS PAGE" Card (Image 13) */}
        <aside className="hidden rounded-2xl border border-line bg-surface p-2.5 shadow-2xs lg:sticky lg:top-16 lg:block">
          <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            On this page
          </p>
          <nav className="mt-1 space-y-0.5">
            {SECTION_LINKS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => jumpTo(s.id)}
                className={`flex w-full cursor-pointer items-center rounded-xl px-3 py-2 text-left text-[13px] transition ${
                  activeNav === s.id
                    ? "bg-accent-soft font-semibold text-accent"
                    : "font-medium text-muted hover:bg-bg hover:text-ink"
                }`}
              >
                {s.label}
              </button>
            ))}
          </nav>
        </aside>
      </div>

      {/* Sticky Bottom Save Bar */}
      <StickySettingsSaveBar
        title="AI setup"
        icon={<Bot size={16} />}
        saving={saving}
        isDirty={isDirty}
        dirtyLabel="You have unsaved AI configuration changes"
        cleanLabel="Ready · Edit keys or models and save"
        savingLabel="Saving AI settings..."
        saveLabel="Save changes"
        onSave={() => void handleSave()}
        onDiscard={() => void loadSettings()}
        enableShortcut
        unsavedGuardLabel="AI setup"
      />
    </div>
  );
}
